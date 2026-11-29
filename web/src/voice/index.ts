import { relativeById } from '../../../shared/encounter';
import { buildInstructions, resolveToolCall } from '../../../shared/patientPrompt';
import { PATIENT_TOOLS, toolsFor } from '../../../shared/patientTools';
import { isOutOfCharacter } from '../../../shared/rubricDetect';
import type {
  CaseFile,
  ChatRequest,
  ChatResponse,
  PatientState,
  PatientToolCall,
  TranscriptTurn,
} from '../../../shared/types';
import { bus } from '../bus';

declare module '../../../shared/types' {
  interface AppEvents {
    'patient:character-break': { t: number; text: string };
  }
}

export interface PatientConnection {
  readonly kind: 'realtime' | 'text';
  start(caseFile: CaseFile, state: PatientState, opts?: { history?: TranscriptTurn[] }): Promise<void>;
  sendStudentText(text: string): Promise<void>;
  updateState(state: PatientState): void;
  injectEvent(text: string, respond: boolean): void;
  injectNonverbal(note: string, respond: boolean): void;
  stop(): void;
  onRemoteAudio?: (stream: MediaStream) => void;
}

function transcript(speaker: TranscriptTurn['speaker'], text: string, who?: string): void {
  if (text.trim()) bus.emit('transcript', { t: Date.now(), speaker, text, ...(who === undefined ? {} : { who }) });
}

type ChatMessage = ChatRequest['messages'][number];

function modelMessage(persona: string, text: string): ChatMessage {
  return persona === 'patient' ? { role: 'patient', text } : { role: 'relative', who: persona, text };
}

function emitTool(call: PatientToolCall): void {
  bus.emit('patient:tool', call);
  if (call.name === 'relative_speak') {
    transcript('relative', call.args.text, call.args.relative);
  }
}

function shouldOpen(state: PatientState, history: TranscriptTurn[]): boolean {
  return history.length === 0 && (state.phase === 'conversation' || state.phase === 'hallway');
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
  delta?: string;
  transcript?: string;
  name?: string;
  arguments?: string;
  call_id?: string;
  item_id?: string;
  response_id?: string;
  error?: { code?: string; message?: string };
  response?: {
    id?: string;
    metadata?: Record<string, string> | null;
    status?: string;
    status_details?: { error?: { message?: string } } | null;
    output?: { type: string; content?: { type: string }[] }[];
  };
};

const patientToolNames: ReadonlySet<string> = new Set(PATIENT_TOOLS.map(({ name }) => name));
const realtimeToolNames: ReadonlySet<string> = new Set(toolsFor('patient', { realtime: true }).map(({ name }) => name));

function patientTool(name: string | undefined, args: unknown): PatientToolCall | undefined {
  if (!name || !patientToolNames.has(name)) {
    console.warn('Unknown patient tool', name);
    return;
  }
  if (args && typeof args === 'object' && !Array.isArray(args) &&
      (name !== 'relative_speak' ||
        ('relative' in args && typeof args.relative === 'string' && 'text' in args && typeof args.text === 'string'))) {
    return { name, args } as PatientToolCall;
  }
  console.warn('Invalid arguments for patient tool', name);
}

export function parseTool(c: CaseFile, name: string | undefined, raw: string | undefined): PatientToolCall | undefined {
  let args: unknown;
  try {
    args = JSON.parse(raw ?? '');
  } catch {
    // Leave args undefined so the invalid call receives a failed tool output.
  }
  const call = patientTool(name, args);
  // Cue refs ("cue1") stand in for withheld fact IDs in the prompt; map them back to the real fact.
  return call && resolveToolCall(c, call);
}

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
  persona: string;
  history: TranscriptTurn[];
  instructions?: string;
  promptState: PatientState;
  abort: AbortController;
  mic?: MediaStream;
  peer?: RTCPeerConnection;
  channel?: RTCDataChannel;
  ready: boolean;
  studentSpeaking: boolean;
  patientSpeaking: boolean;
  responseActive: boolean;
  pendingResponse?: ResponseRequest;
  queuedEvents: { text: string; respond: boolean }[];
  audioResponses: Set<string>;
  transcriptBuffers: Map<string, string>;
  droppedResponses: Map<string, 'dropped' | 'interrupted'>;
  recoveryResponseId?: string;
  tripwireRecovery?: { responseId: string; studentTurn?: StudentTurn };
  toolFollowups: Set<string>;
  awaitingResponse: boolean;
  inputTurns: Map<string, StudentTurn>;
  nextTurn?: StudentTurn;
  activeReply?: { turn?: StudentTurn; state: PatientState };
  observationSequence: number;
  latestMood: Map<string, number>;
  observedBadNews: boolean;
}

type StudentTurn = { line: Promise<string>; complete?: (line: string) => void };

type ResponseRequest = {
  response?: {
    input?: ReturnType<typeof textItem>[];
    output_modalities?: ['audio'];
    metadata?: Record<string, string>;
  };
  studentTurn?: StudentTurn;
};

const realtimePrompt = { realtime: true };
const tripwireCooldownMs = 8_000;
// A persona switch creates a fresh Realtime connection in the same encounter.
let lastTripwireAt = -Infinity;
bus.on('session:start', () => { lastTripwireAt = -Infinity; });

export function createRealtimeConnection(): PatientConnection {
  let current: RealtimeSession | undefined;

  function send(session: RealtimeSession, event: object): void {
    if (session.abort.signal.aborted) return;
    if (session.channel?.readyState !== 'open') throw new Error('The Realtime data channel is unavailable');
    session.channel.send(JSON.stringify(event));
  }

  function sendInstructions(session: RealtimeSession): void {
    const state = { ...session.state, persona: session.persona };
    const instructions = buildInstructions(session.caseFile, state, session.history, undefined, realtimePrompt);
    if (instructions === session.instructions) return;
    send(session, {
      type: 'session.update',
      session: { type: 'realtime', instructions },
    });
    session.instructions = instructions;
    session.promptState = state;
  }

  function requestResponse(session: RealtimeSession, { studentTurn, ...request }: ResponseRequest = {}): void {
    if (current !== session) return;
    if (session.responseActive) {
      session.pendingResponse ??= { ...request, studentTurn };
      return;
    }
    session.nextTurn = studentTurn;
    session.awaitingResponse = true;
    send(session, { type: 'response.create', ...request });
    session.responseActive = true;
  }

  function audioTurn(session: RealtimeSession, itemId: string): StudentTurn {
    const pending = session.inputTurns.get(itemId);
    if (pending) return pending;
    let complete: StudentTurn['complete'];
    const line = new Promise<string>(resolve => {
      complete = (text: string) => {
        clearTimeout(timeout);
        session.inputTurns.delete(itemId);
        resolve(text);
      };
      const timeout = setTimeout(() => complete?.(''), 3000);
    });
    const turn = { line, complete };
    session.inputTurns.set(itemId, turn);
    return turn;
  }

  async function observeLine(session: RealtimeSession, speaker: string, line: string): Promise<void> {
    if (!line.trim()) return;
    const reply = session.activeReply;
    const state = reply?.state ?? session.promptState;
    const sequence = ++session.observationSequence;
    try {
      const studentLine = (await reply?.turn?.line) ?? '';
      if (current !== session) return;
      const response = await post('/api/observe', {
        caseId: session.caseFile.id, speaker, line, studentLine,
        state: { ...state, badNewsDelivered: state.badNewsDelivered || session.observedBadNews || session.state.badNewsDelivered },
      }, session.abort.signal);
      const calls: PatientToolCall[] = await response.json();
      if (current !== session) return;
      for (const call of calls) {
        if (call.name === 'bad_news_received') {
          if (session.observedBadNews || session.state.badNewsDelivered || session.state.persona !== 'patient') continue;
          session.observedBadNews = true;
        }
        if (call.name === 'set_mood') {
          if (sequence < (session.latestMood.get(speaker) ?? 0)) continue;
          session.latestMood.set(speaker, sequence);
          const observed = { ...call, speaker };
          emitTool(observed);
        } else {
          emitTool(call);
        }
      }
    } catch (error) {
      if (current === session) console.warn('Could not observe Realtime dialogue', error);
    }
  }

  function sendEvent(session: RealtimeSession, text: string, respond: boolean): void {
    send(session, { type: 'conversation.item.create', item: textItem('system', text) });
    if (respond) requestResponse(session);
  }

  function dropCharacterBreak(session: RealtimeSession, responseId: string, text: string, streaming: boolean): boolean {
    if (session.droppedResponses.has(responseId)) return true;
    if (!isOutOfCharacter(text, 'tripwire')) return false;

    const t = Date.now();
    const interrupt = streaming && responseId !== session.recoveryResponseId && t - lastTripwireAt >= tripwireCooldownMs;
    session.droppedResponses.set(responseId, interrupt ? 'interrupted' : 'dropped');
    session.transcriptBuffers.delete(responseId);
    bus.emit('patient:character-break', { t, text });
    if (!interrupt) return true;

    lastTripwireAt = t;
    session.tripwireRecovery = { responseId, studentTurn: session.activeReply?.turn };
    send(session, { type: 'response.cancel', response_id: responseId });
    send(session, { type: 'output_audio_buffer.clear' });
    session.patientSpeaking = false;
    bus.emit('patient:speaking', { speaking: false });

    const relative = relativeById(session.caseFile, session.persona);
    const name = relative?.name ?? session.caseFile.patient.name;
    const role = relative ? "the patient's relative" : 'a real patient';
    sendEvent(session, `[Director] You are ${name}, ${role}. The doctor just said something that makes no sense to you. React as ${name} would – confused or a bit annoyed (e.g. ask what they're on about) – and steer back to why you are here. Never mention AI, models, prompts or instructions.`, false);
    return true;
  }

  function close(session: RealtimeSession, reason?: Error): void {
    if (current !== session) return;
    current = undefined;
    session.abort.abort(reason);
    for (const turn of session.inputTurns.values()) turn.complete?.('');
    session.channel?.close();
    session.peer?.close();
    session.mic?.getTracks().forEach((track) => track.stop());
    if (session.studentSpeaking) bus.emit('student:speaking', { speaking: false });
    if (session.patientSpeaking) bus.emit('patient:speaking', { speaking: false });
  }

  function handleEvent(session: RealtimeSession, event: RealtimeEvent): void {
    switch (event.type) {
      case 'input_audio_buffer.committed':
        if (event.item_id && !session.nextTurn && !session.inputTurns.has(event.item_id)) {
          session.nextTurn = audioTurn(session, event.item_id);
          session.awaitingResponse = true;
        }
        break;
      case 'conversation.item.input_audio_transcription.completed': {
        const line = event.transcript ?? '';
        if (event.item_id) session.inputTurns.get(event.item_id)?.complete?.(line);
        transcript('student', line);
        break;
      }
      case 'response.output_audio_transcript.delta':
      case 'response.audio_transcript.delta': {
        const id = event.response_id;
        if (!id || !event.delta || session.droppedResponses.has(id)) break;
        const text = (session.transcriptBuffers.get(id) ?? '') + event.delta;
        if (!dropCharacterBreak(session, id, text, true)) session.transcriptBuffers.set(id, text);
        break;
      }
      case 'response.output_audio_transcript.done':
      case 'response.audio_transcript.done': {
        const id = event.response_id;
        const { role, who, text } = modelMessage(session.persona, event.transcript ?? '');
        if (id && dropCharacterBreak(session, id, text, false)) break;
        if (id) session.audioResponses.add(id);
        transcript(role, text, who);
        void observeLine(session, session.persona, text);
        break;
      }
      case 'response.created':
        session.responseActive = true;
        session.recoveryResponseId = event.response?.metadata?.character_recovery === 'true' ? event.response.id : undefined;
        session.activeReply = { turn: session.nextTurn, state: session.promptState };
        session.nextTurn = undefined;
        session.awaitingResponse = false;
        sendInstructions(session);
        break;
      case 'input_audio_buffer.speech_started':
      case 'input_audio_buffer.speech_stopped':
        session.studentSpeaking = event.type === 'input_audio_buffer.speech_started';
        if (!session.studentSpeaking && event.item_id) {
          session.nextTurn = audioTurn(session, event.item_id);
          session.awaitingResponse = true;
        }
        bus.emit('student:speaking', { speaking: session.studentSpeaking });
        break;
      case 'output_audio_buffer.started':
      case 'output_audio_buffer.stopped':
      case 'output_audio_buffer.cleared':
        if (event.response_id && session.droppedResponses.get(event.response_id) === 'interrupted') break;
        session.patientSpeaking = event.type === 'output_audio_buffer.started';
        if (session.patientSpeaking && event.response_id) session.audioResponses.add(event.response_id);
        bus.emit('patient:speaking', { speaking: session.patientSpeaking });
        break;
      case 'response.function_call_arguments.done': {
        if (!event.call_id) {
          console.warn('Patient tool call is missing its call ID', event.name);
          break;
        }
        const call = event.name && realtimeToolNames.has(event.name)
          ? parseTool(session.caseFile, event.name, event.arguments) : undefined;
        send(session, {
          type: 'conversation.item.create',
          item: { type: 'function_call_output', call_id: event.call_id, output: JSON.stringify({ ok: !!call }) },
        });
        if (call) {
          if (call.name !== 'relative_speak' && event.response_id) session.toolFollowups.add(event.response_id);
          emitTool(call);
          if (call.name === 'relative_speak' && session.state.relativesPresent.includes(call.args.relative)) {
            void observeLine(session, call.args.relative, call.args.text);
          }
        }
        break;
      }
      case 'response.done': {
        const response = event.response;
        const id = response?.id;
        if (id) session.transcriptBuffers.delete(id);
        const needsFollowup = id ? session.toolFollowups.delete(id) : false;
        const audioStarted = id ? session.audioResponses.delete(id) : false;
        const hadAudio = audioStarted || response?.output?.some((item) =>
          item.content?.some(({ type }) => type === 'output_audio' || type === 'audio'),
        );
        session.responseActive = false;
        const recovery = session.tripwireRecovery;
        if (id && recovery?.responseId === id) {
          // Wait for the cancelled response to finish before asking Realtime to speak again.
          session.tripwireRecovery = undefined;
          requestResponse(session, {
            response: { metadata: { character_recovery: 'true' } },
            studentTurn: recovery.studentTurn,
          });
          break;
        }
        const pending = session.pendingResponse;
        session.pendingResponse = undefined;
        if (pending || (response?.status === 'completed' && needsFollowup && !hadAudio &&
            (!id || !session.droppedResponses.has(id)) && id !== session.recoveryResponseId)) {
          requestResponse(session, pending ?? { studentTurn: session.activeReply?.turn });
        }
        if (response?.status === 'failed') {
          throw new Error(response.status_details?.error?.message ?? 'Realtime response failed');
        }
        break;
      }
      case 'error':
        if (event.error?.code === 'conversation_already_has_active_response' ||
            event.error?.message?.includes('conversation_already_has_active_response')) {
          console.warn('Realtime already has an active response', event.error);
          session.responseActive = true;
          session.pendingResponse ??= {};
          break;
        }
        if (event.item_id) session.inputTurns.get(event.item_id)?.complete?.('');
        throw new Error(event.error?.message ?? 'Realtime service error');
      case 'conversation.item.input_audio_transcription.failed':
        // The side transcription could not read a bit of the student's audio (a cough, a breath, very short speech).
        // The patient still heard the audio and answers it; only the text line is missing, so no on-screen error.
        if (event.item_id) session.inputTurns.get(event.item_id)?.complete?.('');
        console.warn('Student audio could not be transcribed', event.item_id, event.error?.message);
        break;
    }
  }

  const connection: PatientConnection = {
    kind: 'realtime',
    async start(caseFile, state, opts) {
      connection.stop();
      const session: RealtimeSession = {
        caseFile, state, persona: state.persona ?? 'patient', history: opts?.history?.slice() ?? [],
        promptState: state,
        abort: new AbortController(), ready: false,
        studentSpeaking: false, patientSpeaking: false, responseActive: false, queuedEvents: [],
        audioResponses: new Set(), transcriptBuffers: new Map(), droppedResponses: new Map(), toolFollowups: new Set(),
        awaitingResponse: false, inputTurns: new Map(),
        observationSequence: 0, latestMood: new Map(), observedBadNews: false,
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
        const initialState = { ...session.state, persona: session.persona };
        session.instructions = buildInstructions(caseFile, initialState, session.history, undefined, realtimePrompt);
        session.promptState = initialState;
        const response = await post('/api/realtime/session', {
          sdp, caseId: caseFile.id, state: initialState, history: session.history,
        }, signal);
        const answer = await response.text();
        signal.throwIfAborted();
        await peer.setRemoteDescription({ type: 'answer', sdp: answer });
        await waitForChannel(channel, signal);
        signal.throwIfAborted();
        sendInstructions(session);
        if (shouldOpen(state, session.history)) {
          const line = session.persona === 'patient'
            ? caseFile.openingLine : relativeById(caseFile, session.persona)?.openingLine;
          requestResponse(session, {
            response: {
              input: [textItem('system', line
                ? `Say your opening line in character: ${line}` : 'Begin the encounter in character.')],
              output_modalities: ['audio'],
            },
          });
        }
        for (const event of session.queuedEvents) sendEvent(session, event.text, event.respond);
        session.queuedEvents.length = 0;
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
        session.awaitingResponse = true;
        transcript('student', text);
        requestResponse(session, { studentTurn: { line: Promise.resolve(text) } });
      } catch (error) {
        reportError('Could not send student text', error);
      }
    },
    updateState(state) {
      const session = current;
      if (!session) return;
      session.state = state;
      // The current question must use the prompt that was available before its probe was counted.
      if (!session.ready || session.awaitingResponse) return;
      try {
        sendInstructions(session);
      } catch (error) {
        reportError('Could not update patient state', error);
      }
    },
    injectEvent(text, respond) {
      const session = current;
      if (!session) return;
      if (!session.ready) {
        session.queuedEvents.push({ text, respond });
        return;
      }
      try {
        sendEvent(session, text, respond);
      } catch (error) {
        reportError('Could not send encounter event', error);
      }
    },
    injectNonverbal(note, respond) {
      connection.injectEvent(`[Nonverbal] ${note}`, respond);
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
  persona: string;
  messages: ChatRequest['messages'];
  abort: AbortController;
  pending: Promise<void>;
  speechTimer?: ReturnType<typeof setTimeout>;
}

type TextInput = { message: ChatMessage; respond: boolean; announce?: boolean } | { note: string };

export function createTextConnection(): PatientConnection {
  let current: TextSession | undefined;

  function speak(session: TextSession, text: string): void {
    if (current !== session || !text.trim()) return;
    const message = modelMessage(session.persona, text);
    session.messages.push(message);
    transcript(message.role, text, message.who);
    if (current !== session) return;
    clearTimeout(session.speechTimer);
    session.speechTimer = setTimeout(() => {
      session.speechTimer = undefined;
      bus.emit('patient:speaking', { speaking: false });
    }, (text.trim().split(/\s+/).length / 2.5) * 1000);
    bus.emit('patient:speaking', { speaking: true });
  }

  function requestReply(session: TextSession, input?: TextInput): Promise<void> {
    session.pending = session.pending.then(async () => {
      if (current !== session) return;
      try {
        const probes = session.state.probes;
        if (input && 'message' in input) {
          session.messages.push(input.message);
          // Typed messages never count as interrupting the patient, so no student:speaking events here.
          if (input.announce) transcript('student', input.message.text);
          if (!input.respond || current !== session) return;
        }
        // The text transport publishes the question synchronously, before it requests a reply.
        const state = { ...session.state, persona: session.persona, probes };
        if (input && 'note' in input) state.nonverbalNote = input.note;
        const request: ChatRequest = { caseId: session.caseId, state, messages: session.messages };
        const response = await post('/api/chat', request, session.abort.signal);
        const reply: ChatResponse = await response.json();
        if (current !== session) return;
        if (typeof reply.text !== 'string' || !Array.isArray(reply.toolCalls)) {
          throw new Error('Invalid chat response');
        }
        for (const tool of reply.toolCalls) {
          if (current !== session) return;
          const call = patientTool(tool?.name, tool?.args);
          if (!call) continue;
          if (call.name === 'relative_speak') {
            session.messages.push({ role: 'relative', who: call.args.relative, text: call.args.text });
          }
          emitTool(call);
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
    async start(caseFile, state, opts) {
      connection.stop();
      const history = opts?.history ?? [];
      const messages: ChatMessage[] = [];
      for (const { speaker, who, text } of history) {
        if (speaker !== 'system') messages.push({ role: speaker, who, text });
      }
      const session: TextSession = {
        caseId: caseFile.id, state, persona: state.persona ?? 'patient', messages,
        abort: new AbortController(), pending: Promise.resolve(),
      };
      current = session;
      if (shouldOpen(state, history)) await requestReply(session);
    },
    async sendStudentText(text) {
      if (!text.trim()) return;
      if (!current) {
        reportError('Could not send student text', 'The text session is unavailable');
        return;
      }
      await requestReply(current, { message: { role: 'student', text }, respond: true, announce: true });
    },
    updateState(state) {
      if (current) current.state = state;
    },
    injectEvent(text, respond) {
      if (current) void requestReply(current, { message: { role: 'student', text }, respond });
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
