import { buildInstructions } from '../../../shared/patientPrompt';
import type {
  CaseFile,
  ChatRequest,
  ChatResponse,
  PatientState,
  PatientToolCall,
  PatientToolName,
  TranscriptTurn,
} from '../../../shared/types';
import { bus } from '../bus';

export interface PatientConnection {
  readonly kind: 'realtime' | 'text';
  start(caseFile: CaseFile, state: PatientState): Promise<void>;
  sendStudentText(text: string): Promise<void>;
  updateState(state: PatientState): void;
  injectNonverbal(note: string, respond: boolean): void;
  stop(): void;
  onRemoteAudio?: (stream: MediaStream) => void;
}

function transcript(speaker: TranscriptTurn['speaker'], text: string): void {
  if (text.trim()) bus.emit('transcript', { t: Date.now(), speaker, text });
}

function reportError(context: string, error: unknown): void {
  const detail = error instanceof Error ? error.message : String(error);
  bus.emit('error', { message: `${context}: ${detail}` });
}

async function post(path: string, body: object, signal: AbortSignal): Promise<Response> {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok) throw new Error(`${path} returned HTTP ${response.status}`);
  return response;
}

type RealtimeEvent = {
  type: string;
  transcript?: string;
  name?: PatientToolName;
  arguments?: string;
  call_id?: string;
  response_id?: string;
  error?: { message?: string };
  response?: {
    id?: string;
    status?: string;
    status_details?: { error?: { message?: string } } | null;
    output?: { type: string; content?: { type: string }[] }[];
  };
};

const patientToolNames: ReadonlySet<PatientToolName> = new Set([
  'set_mood', 'show_cue', 'perform_exam', 'body_action', 'think', 'reveal_fact', 'bad_news_received',
]);

function textItem(role: 'system' | 'user', text: string) {
  return { type: 'message', role, content: [{ type: 'input_text', text }] };
}

function waitForChannel(channel: RTCDataChannel, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  if (channel.readyState === 'open') return Promise.resolve();
  if (channel.readyState !== 'connecting') {
    return Promise.reject(new Error('The Realtime data channel closed during setup'));
  }
  return new Promise((resolve, reject) => {
    function finish(error?: unknown) {
      clearTimeout(timeout);
      channel.removeEventListener('open', opened);
      signal.removeEventListener('abort', aborted);
      if (error) reject(error);
      else resolve();
    }
    const opened = () => finish();
    const aborted = () => finish(signal.reason);
    const timeout = setTimeout(() => finish(new Error('Realtime connection timed out')), 10_000);
    channel.addEventListener('open', opened);
    signal.addEventListener('abort', aborted);
  });
}

interface RealtimeSession {
  caseFile: CaseFile;
  state: PatientState;
  abort: AbortController;
  mic?: MediaStream;
  peer?: RTCPeerConnection;
  channel?: RTCDataChannel;
  ready: boolean;
  studentSpeaking: boolean;
  patientSpeaking: boolean;
  audioResponses: Set<string>;
  toolResponses: Set<string>;
}

export function createRealtimeConnection(): PatientConnection {
  let current: RealtimeSession | undefined;

  function send(session: RealtimeSession, event: object): void {
    if (session.abort.signal.aborted) return;
    if (session.channel?.readyState !== 'open') throw new Error('The Realtime data channel is unavailable');
    session.channel.send(JSON.stringify(event));
  }

  function sendInstructions(session: RealtimeSession): void {
    send(session, {
      type: 'session.update',
      session: { type: 'realtime', instructions: buildInstructions(session.caseFile, session.state) },
    });
  }

  function close(session: RealtimeSession, reason?: Error): void {
    if (current !== session) return;
    current = undefined;
    session.abort.abort(reason);
    session.channel?.close();
    session.peer?.close();
    session.mic?.getTracks().forEach((track) => track.stop());
    if (session.studentSpeaking) bus.emit('student:speaking', { speaking: false });
    if (session.patientSpeaking) bus.emit('patient:speaking', { speaking: false });
  }

  function handleEvent(session: RealtimeSession, event: RealtimeEvent): void {
    switch (event.type) {
      case 'conversation.item.input_audio_transcription.completed':
        transcript('student', event.transcript ?? '');
        break;
      case 'response.output_audio_transcript.done':
        if (event.response_id) session.audioResponses.add(event.response_id);
        transcript('patient', event.transcript ?? '');
        break;
      case 'input_audio_buffer.speech_started':
      case 'input_audio_buffer.speech_stopped':
        session.studentSpeaking = event.type === 'input_audio_buffer.speech_started';
        bus.emit('student:speaking', { speaking: session.studentSpeaking });
        break;
      case 'output_audio_buffer.started':
      case 'output_audio_buffer.stopped':
      case 'output_audio_buffer.cleared':
        session.patientSpeaking = event.type === 'output_audio_buffer.started';
        if (session.patientSpeaking && event.response_id) session.audioResponses.add(event.response_id);
        bus.emit('patient:speaking', { speaking: session.patientSpeaking });
        break;
      case 'response.function_call_arguments.done': {
        if (!event.call_id || !event.name || !patientToolNames.has(event.name)) {
          throw new Error('Invalid patient tool call');
        }
        const args: unknown = JSON.parse(event.arguments ?? '');
        if (!args || typeof args !== 'object' || Array.isArray(args)) {
          throw new Error(`Invalid arguments for ${event.name}`);
        }
        bus.emit('patient:tool', { name: event.name, args } as PatientToolCall);
        send(session, {
          type: 'conversation.item.create',
          item: { type: 'function_call_output', call_id: event.call_id, output: '{"ok":true}' },
        });
        if (event.response_id) session.toolResponses.add(event.response_id);
        break;
      }
      case 'response.done': {
        const response = event.response;
        if (!response) break;
        const hadToolCall = response.id ? session.toolResponses.delete(response.id) : false;
        const audioStarted = response.id ? session.audioResponses.delete(response.id) : false;
        const hadAudio = audioStarted || response.output?.some((item) =>
          item.content?.some(({ type }) => type === 'output_audio' || type === 'audio'),
        );
        if (response.status === 'completed' && hadToolCall && !hadAudio) {
          send(session, { type: 'response.create' });
        }
        if (response.status === 'failed') {
          throw new Error(response.status_details?.error?.message ?? 'Realtime response failed');
        }
        break;
      }
      case 'conversation.item.input_audio_transcription.failed':
      case 'error':
        throw new Error(event.error?.message ?? 'Realtime service error');
    }
  }

  const connection: PatientConnection = {
    kind: 'realtime',
    async start(caseFile, state) {
      connection.stop();
      const session: RealtimeSession = {
        caseFile, state, abort: new AbortController(), ready: false,
        studentSpeaking: false, patientSpeaking: false,
        audioResponses: new Set(), toolResponses: new Set(),
      };
      current = session;
      const signal = session.abort.signal;
      const transportFailed = (message: string) => {
        if (current !== session) return;
        const error = new Error(message);
        close(session, error);
        if (session.ready) reportError('Voice connection failed', error);
      };

      try {
        const mic = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (signal.aborted) {
          mic.getTracks().forEach((track) => track.stop());
          return;
        }
        session.mic = mic;
        const peer = session.peer = new RTCPeerConnection();
        peer.ontrack = ({ track, streams }) => {
          if (current !== session || track.kind !== 'audio') return;
          try {
            connection.onRemoteAudio?.(streams[0] ?? new MediaStream([track]));
          } catch (error) {
            reportError('Could not attach patient audio', error);
          }
        };
        peer.onconnectionstatechange = () => {
          if (peer.connectionState === 'failed') transportFailed('WebRTC peer connection failed');
        };
        mic.getAudioTracks().forEach((track) => peer.addTrack(track, mic));

        const channel = session.channel = peer.createDataChannel('oai');
        channel.onclose = () => transportFailed('The Realtime data channel closed');
        channel.onerror = () => transportFailed('The Realtime data channel failed');
        channel.onmessage = ({ data }) => {
          if (current !== session) return;
          try {
            handleEvent(session, JSON.parse(data) as RealtimeEvent);
          } catch (error) {
            reportError('Realtime event failed', error);
          }
        };
        await peer.setLocalDescription();
        const sdp = peer.localDescription?.sdp;
        if (!sdp) throw new Error('Could not create a WebRTC offer');
        const initialState = session.state;
        const response = await post('/api/realtime/session', { sdp, caseId: caseFile.id, state: initialState }, signal);
        const answer = await response.text();
        signal.throwIfAborted();
        await peer.setRemoteDescription({ type: 'answer', sdp: answer });
        await waitForChannel(channel, signal);
        signal.throwIfAborted();
        if (session.state !== initialState) sendInstructions(session);
        send(session, {
          type: 'response.create',
          response: {
            input: [textItem('system', `Say the patient's opening line in character: ${caseFile.openingLine}`)],
            output_modalities: ['audio'],
          },
        });
        session.ready = true;
      } catch (error) {
        if (signal.aborted && signal.reason?.name === 'AbortError') return;
        const failure = signal.aborted ? signal.reason : error;
        close(session);
        reportError('Could not start voice', failure);
        throw failure;
      }
    },
    async sendStudentText(text) {
      const session = current;
      if (!text.trim()) return;
      try {
        if (!session?.ready) throw new Error('The voice session is unavailable');
        send(session, { type: 'conversation.item.create', item: textItem('user', text) });
        transcript('student', text);
        send(session, { type: 'response.create' });
      } catch (error) {
        reportError('Could not send student text', error);
      }
    },
    updateState(state) {
      const session = current;
      if (!session) return;
      session.state = state;
      if (!session.ready) return;
      try {
        sendInstructions(session);
      } catch (error) {
        reportError('Could not update patient state', error);
      }
    },
    injectNonverbal(note, respond) {
      const session = current;
      if (!session?.ready) return;
      try {
        send(session, { type: 'conversation.item.create', item: textItem('system', `[Nonverbal] ${note}`) });
        if (respond) send(session, { type: 'response.create' });
      } catch (error) {
        reportError('Could not send nonverbal note', error);
      }
    },
    stop() {
      if (current) close(current);
    },
  };
  return connection;
}

interface TextSession {
  caseId: string;
  state: PatientState;
  messages: ChatRequest['messages'];
  abort: AbortController;
  pending: Promise<void>;
  speechTimer?: ReturnType<typeof setTimeout>;
}

export function createTextConnection(): PatientConnection {
  let current: TextSession | undefined;

  function speak(session: TextSession, text: string): void {
    if (current !== session || !text.trim()) return;
    session.messages.push({ role: 'patient', text });
    transcript('patient', text);
    if (current !== session) return;
    clearTimeout(session.speechTimer);
    session.speechTimer = setTimeout(() => {
      session.speechTimer = undefined;
      bus.emit('patient:speaking', { speaking: false });
    }, (text.trim().split(/\s+/).length / 2.5) * 1000);
    bus.emit('patient:speaking', { speaking: true });
  }

  function requestReply(session: TextSession, input: { text: string } | { note: string }): Promise<void> {
    session.pending = session.pending.then(async () => {
      if (current !== session) return;
      try {
        if ('text' in input) {
          session.messages.push({ role: 'student', text: input.text });
          // Typed messages never count as interrupting the patient, so no student:speaking events here.
          transcript('student', input.text);
        }
        // ChatRequest carries nonverbal context in PatientState.
        const state = 'note' in input ? { ...session.state, nonverbalNote: input.note } : session.state;
        const request: ChatRequest = { caseId: session.caseId, state, messages: session.messages };
        const response = await post('/api/chat', request, session.abort.signal);
        const reply: ChatResponse = await response.json();
        if (current !== session) return;
        if (typeof reply.text !== 'string' || !Array.isArray(reply.toolCalls)) {
          throw new Error('Invalid chat response');
        }
        for (const call of reply.toolCalls) {
          if (current !== session) return;
          bus.emit('patient:tool', call);
        }
        speak(session, reply.text);
      } catch (error) {
        if (current === session) reportError('Patient chat failed', error);
      }
    });
    return session.pending;
  }

  const connection: PatientConnection = {
    kind: 'text',
    async start(caseFile, state) {
      connection.stop();
      const session: TextSession = {
        caseId: caseFile.id, state, messages: [], abort: new AbortController(), pending: Promise.resolve(),
      };
      current = session;
      speak(session, caseFile.openingLine);
    },
    async sendStudentText(text) {
      if (!text.trim()) return;
      if (!current) {
        reportError('Could not send student text', 'The text session is unavailable');
        return;
      }
      await requestReply(current, { text });
    },
    updateState(state) {
      if (current) current.state = state;
    },
    injectNonverbal(note, respond) {
      if (!current) return;
      current.state = { ...current.state, nonverbalNote: note };
      if (respond) void requestReply(current, { note });
    },
    stop() {
      const session = current;
      if (!session) return;
      current = undefined;
      session.abort.abort();
      if (session.speechTimer !== undefined) {
        clearTimeout(session.speechTimer);
        bus.emit('patient:speaking', { speaking: false });
      }
    },
  };
  return connection;
}
