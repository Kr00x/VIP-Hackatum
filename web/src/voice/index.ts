import { relativeById } from '../../../shared/encounter';
import { disclosureMode, explicitNews, fallbackProbe, recentDialogue, type DisclosureMode } from '../../../shared/disclosure';
import { CHAT_HISTORY_LIMIT, type ObserverContextLine } from '../../../shared/types';
import { buildInstructions, resolveToolCall } from '../../../shared/patientPrompt';
import { PATIENT_TOOLS, toolsFor } from '../../../shared/patientTools';
import { isOutOfCharacter } from '../../../shared/rubricDetect';
import type {
  CaseFile,
  ChatRequest,
  ChatResponse,
  Health,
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
  finish(): Promise<void>;
  stop(): void;
  onRemoteAudio?: (stream: MediaStream) => void;
}

function transcript(speaker: TranscriptTurn['speaker'], text: string, who?: string, turnId?: string, t = Date.now()): void {
  if (text.trim()) bus.emit('transcript', { t, speaker, text, ...(who && { who }), ...(turnId && { turnId }) });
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
  if (!response.ok) {
    // The server says why in `error` (for example that the OpenAI account has no credits left); show that, not only the status.
    const reason = await Promise.resolve().then(() => response.json())
      .then((body: { error?: unknown }) => (typeof body?.error === 'string' ? `: ${body.error.slice(0, 200)}` : ''), () => '');
    throw new Error(`${path} returned HTTP ${response.status}${reason}`);
  }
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
  error?: { code?: string; message?: string; event_id?: string };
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
  disclosure: DisclosureMode;
  abort: AbortController;
  mic?: MediaStream;
  peer?: RTCPeerConnection;
  channel?: RTCDataChannel;
  ready: boolean;
  studentSpeaking: boolean;
  patientSpeaking: boolean;
  responseActive: boolean;
  pendingResponses: ResponseRequest[];
  sentRequest?: ResponseRequest;
  queuedEvents: { text: string; respond: boolean }[];
  audioResponses: Set<string>;
  transcriptBuffers: Map<string, string>;
  droppedResponses: Map<string, 'dropped' | 'interrupted'>;
  recoveryResponseId?: string;
  tripwireRecovery?: { responseId: string; studentTurn?: StudentTurn };
  toolFollowups: Set<string>;
  awaitingResponse: boolean;
  inputTurns: Map<string, StudentTurn>;
  previousStudentLine: StudentLine;
  lastStudentTurn?: StudentTurn;
  recent: ObserverContextLine[];
  audioTurns: StudentTurn[];
  requestEventId?: string;
  startTimer?: ReturnType<typeof setTimeout>;
  observing: number;
  finishing?: boolean;
  unmuteListener?: () => void;
  mutedInputs: Set<string>;
  activeInputId?: string;
  activeReply?: SpokenReply;
  replies: Map<string, SpokenReply>;
  playingId?: string;
  captionId?: string;
  observationSequence: number;
  latestMood: Map<string, number>;
  observedBadNews: boolean;
}

type StudentLine = { text?: string; ready: Promise<string>; previous?: StudentLine };
type StudentTurn = {
  id: string; line: StudentLine; previous: StudentLine;
  recent: ObserverContextLine[];
  complete?: (line: string) => void; timedOut?: boolean; assessed?: boolean; assessmentComplete?: boolean; superseded?: boolean;
  audible?: boolean;
  pendingProbe?: Extract<PatientToolCall, { name: 'student_probe' }>;
  stoppedAt?: number; stoppedWallTime?: number; latencyMeasured?: boolean; responseStarted?: boolean;
  instructions?: string; promptState?: PatientState;
};
interface SpokenReply {
  turn?: StudentTurn;
  state: PatientState;
  lines: string[];
  relatives: Extract<PatientToolCall, { name: 'relative_speak' }>[];
  completed: boolean;
  played: boolean;
  playbackStarted?: number;
  caption?: string;
}

type ResponseRequest = {
  retried?: boolean;
  response?: {
    instructions?: string;
    input?: ReturnType<typeof textItem>[];
    output_modalities?: ['audio'];
    metadata?: Record<string, string>;
  };
  studentTurn?: StudentTurn;
};

const tripwireCooldownMs = 8_000;
// A persona switch creates a fresh Realtime connection in the same encounter.
let lastTripwireAt = -Infinity;
let microphoneMuted = false;
bus.on('session:start', () => { lastTripwireAt = -Infinity; microphoneMuted = false; });
bus.on('voice:mute', ({ muted }) => { microphoneMuted = muted; });

export function createRealtimeConnection(): PatientConnection {
  let current: RealtimeSession | undefined;

  function send(session: RealtimeSession, event: object): void {
    if (session.abort.signal.aborted) return;
    if (session.channel?.readyState !== 'open') throw new Error('The Realtime data channel is unavailable');
    session.channel.send(JSON.stringify(event));
  }

  function sendInstructions(session: RealtimeSession): void {
    const state = { ...session.state, persona: session.persona };
    const instructions = buildInstructions(session.caseFile, state, session.history, undefined,
      { realtime: true, disclosure: session.disclosure });
    if (instructions === session.instructions) return;
    send(session, {
      type: 'session.update',
      session: { type: 'realtime', instructions },
    });
    session.instructions = instructions;
    session.promptState = state;
  }

  function requestResponse(session: RealtimeSession, { studentTurn, retried, ...request }: ResponseRequest = {}): void {
    if (current !== session) return;
    if (session.responseActive) {
      if (studentTurn || !session.pendingResponses.some(p => !p.studentTurn)) session.pendingResponses.push({ ...request, studentTurn, retried });
      return;
    }
    session.sentRequest = { ...request, studentTurn, retried };
    session.requestEventId = crypto.randomUUID();
    if (studentTurn) {
      studentTurn.instructions ??= session.instructions;
      studentTurn.promptState ??= session.promptState;
      // An action-only reply or recovery still belongs to the same question and disclosure step.
      if (studentTurn.instructions !== session.instructions) {
        request.response = { ...request.response, instructions: studentTurn.instructions };
      }
    }
    session.awaitingResponse = true;
    send(session, { type: 'response.create', event_id: session.requestEventId, response: {
      ...request.response, metadata: { ...request.response?.metadata, client_request_id: session.requestEventId },
    } });
    session.responseActive = true;
    clearTimeout(session.startTimer);
    session.startTimer = setTimeout(() => {
      if (current === session && session.sentRequest) rejectStart(session, 'Realtime did not start the requested response');
    }, 8000);
  }

  function rejectStart(session: RealtimeSession, message: string): void {
    const rejected = session.sentRequest;
    if (!rejected) return;
    clearTimeout(session.startTimer);
    session.responseActive = false;
    session.sentRequest = undefined;
    if (!rejected.retried) requestResponse(session, { ...rejected, retried: true });
    else {
      const reason = new Error(message);
      close(session, reason);
      reportError('Voice connection failed', reason);
    }
  }

  function beginStudentTurn(session: RealtimeSession, id: string, line: StudentLine): StudentTurn {
    const previous = session.previousStudentLine;
    const turn = { id, line, previous, recent: session.recent };
    line.previous = previous;
    session.previousStudentLine = line;
    session.lastStudentTurn = turn;
    // Reserve the spoken position now; ASR may supply its text after a later turn starts.
    session.recent = [...session.recent.slice(-3), { speaker: 'student', get text() { return line.text ?? ''; } }];
    return turn;
  }

  function audioTurn(session: RealtimeSession, itemId: string): StudentTurn {
    const pending = session.inputTurns.get(itemId);
    if (pending) return pending;
    let finish!: (text: string) => void;
    const ready = new Promise<string>(resolve => { finish = resolve; });
    const turn = beginStudentTurn(session, itemId, { ready });
    const timer = setTimeout(() => { turn.timedOut = true; finish(''); }, 6000);
    turn.complete = text => {
      clearTimeout(timer);
      turn.line.text = text;
      finish(text);
    };
    session.inputTurns.set(itemId, turn);
    return turn;
  }

  function publishProbe(turn: StudentTurn, call: Extract<PatientToolCall, { name: 'student_probe' }>, speaker: string) {
    const probe = { ...call, turnId: turn.id, speaker };
    if (turn.audible) emitTool(probe);
    else turn.pendingProbe = probe;
  }

  function observeLine(session: RealtimeSession, reply: SpokenReply, speaker: string, line: string) {
    session.observing++;
    return observe(session, reply, speaker, line).finally(() => { session.observing--; });
  }

  function assessStudentLine(session: RealtimeSession, turn: StudentTurn | undefined): void {
    if (!turn?.line.text || turn.assessed || session.mutedInputs.has(turn.id)) return;
    void observeLine(session, { turn, state: turn.promptState ?? session.promptState, lines: [], relatives: [],
      completed: false, played: false }, session.persona, '');
  }

  function recordExplicitNews(session: RealtimeSession, studentLine: string, turn?: StudentTurn): void {
    if (session.observedBadNews || !explicitNews(session.caseFile, session.state, studentLine)) return;
    session.observedBadNews = true;
    emitTool({ name: 'bad_news_received', args: { reaction: session.caseFile.badNews!.reaction }, turnId: turn?.id });
  }

  async function observe(session: RealtimeSession, reply: SpokenReply, speaker: string, line: string): Promise<void> {
    const state = reply.state;
    const sequence = ++session.observationSequence;
    const turn = reply.turn;
    const studentLine = turn?.line.text ?? await turn?.line.ready ?? '';
    const previousStudentLine = turn?.previous.text ?? (session.finishing ? '' : await turn?.previous.ready) ?? '';
    const recent = recentDialogue(turn?.recent ?? session.recent);
    const studentAssessed = Boolean(turn?.assessed || (session.disclosure === 'observer' && line));
    if (!line && studentAssessed) return;
    if (turn && studentLine && !studentAssessed) turn.assessed = true;
    try {
      if (current !== session || (!line && !studentLine)) return;
      const response = await post('/api/observe', {
        caseId: session.caseFile.id, speaker, line, studentLine, previousStudentLine, earlierStudentLine: turn?.previous.previous?.text, recent, studentAssessed,
        state: { ...state, badNewsDelivered: state.badNewsDelivered || session.observedBadNews || session.state.badNewsDelivered },
      }, AbortSignal.any([session.abort.signal, AbortSignal.timeout(5500)]));
      const calls: PatientToolCall[] = await response.json();
      if (current !== session) return;
      for (const call of calls) {
        if (call.name === 'student_probe') {
          if (reply.turn && !studentAssessed) publishProbe(reply.turn, call, speaker);
          continue;
        }
        if (call.name === 'student_tone') {
          if (!studentAssessed && reply.turn && studentLine.includes(call.args.evidence)) emitTool({ ...call, turnId: reply.turn.id });
          continue;
        }
        if (!line && call.name !== 'bad_news_received') continue;
        if (call.name === 'bad_news_received') {
          if (session.observedBadNews || session.state.badNewsDelivered || session.state.persona !== 'patient') continue;
          session.observedBadNews = true;
          emitTool({ ...call, turnId: turn?.id });
          continue;
        }
        if (call.name === 'set_mood') {
          if (sequence < (session.latestMood.get(speaker) ?? 0)) continue;
          session.latestMood.set(speaker, sequence);
          const observed = { ...call, speaker };
          emitTool(observed);
        } else {
          emitTool(call.name === 'reveal_fact' ? { ...call, speaker } : call);
        }
      }
    } catch (error) {
      if (current !== session) return;
      console.warn('Could not observe Realtime dialogue', error);
      recordExplicitNews(session, studentLine, turn);
      if (reply.turn && session.disclosure === 'observer' && !studentAssessed) {
        const probe = fallbackProbe(session.caseFile, state, studentLine, previousStudentLine, recent);
        if (probe) publishProbe(reply.turn, probe, speaker);
      }
    } finally {
      if (turn && studentLine && !studentAssessed) turn.assessmentComplete = true;
    }
  }

  function acknowledgePlayback(reply?: SpokenReply): void {
    const turn = reply?.turn;
    if (!turn || reply?.playbackStarted === undefined) return;
    turn.audible = true;
    if (turn.pendingProbe) {
      emitTool(turn.pendingProbe);
      turn.pendingProbe = undefined;
    }
  }

  function discardReply(session: RealtimeSession, id: string): void {
    const reply = session.replies.get(id);
    session.replies.delete(id);
    if (reply?.playbackStarted !== undefined && performance.now() - reply.playbackStarted >= 1500) {
      acknowledgePlayback(reply);
      if (reply.caption && !session.droppedResponses.has(id)) {
        const speaker = session.persona === 'patient' ? 'patient' : 'relative';
        bus.emit('transcript', { t: Date.now(), speaker, ...(speaker === 'relative' && { who: session.persona }),
          text: reply.caption.trimEnd() + ' —', interrupted: true });
      }
    }
    updateCaption(session, id, reply, '');
    // The student's words were heard even if the patient's answer was cut off.
    if (reply?.turn && session.disclosure !== 'observer') void observeLine(session, reply, session.persona, '');
  }

  // Generation and WebRTC playback finish independently, in either order.
  function publishReply(session: RealtimeSession, id: string): void {
    const reply = session.replies.get(id);
    if (!reply?.completed || (reply.lines.length > 0 && !reply.played && !(session.finishing && reply.playbackStarted !== undefined))) return;
    if (session.finishing) acknowledgePlayback(reply);
    session.replies.delete(id);
    for (const line of reply.lines) {
      const { role, who } = modelMessage(session.persona, line);
      if (role === 'patient') session.recent = [...session.recent.slice(-3), { speaker: 'patient', text: line }];
      transcript(role, line, who);
      void observeLine(session, reply, session.persona, line);
    }
    for (const relative of reply.relatives) {
      emitTool(relative);
      if (session.state.relativesPresent.includes(relative.args.relative)) {
        void observeLine(session, reply, relative.args.relative, relative.args.text);
      }
    }
  }

  function sendEvent(session: RealtimeSession, text: string, respond: boolean): void {
    send(session, { type: 'conversation.item.create', item: textItem('system', text) });
    // The next automatic reply already has the cue. A second start would compete with VAD.
    if (respond && !session.studentSpeaking && !session.audioTurns.length) requestResponse(session);
  }

  function updateCaption(session: RealtimeSession, id: string, reply: SpokenReply | undefined, text: string): void {
    if (text) {
      if (!reply || reply.playbackStarted === undefined || reply.played || text === reply.caption) return;
      session.captionId = id;
    } else {
      if (session.captionId !== id) return;
      session.captionId = undefined;
    }
    if (reply) reply.caption = text;
    const speaker = session.persona === 'patient' ? 'patient' : 'relative';
    bus.emit('voice:caption', { responseId: id, speaker, ...(speaker === 'relative' && { who: session.persona }), text });
  }

  function latestAudioTurn(session: RealtimeSession): StudentTurn | undefined {
    const waiting = session.audioTurns.splice(0);
    const latest = waiting.pop();
    for (const older of waiting) {
      older.superseded = true;
      assessStudentLine(session, older);
    }
    return latest;
  }

  function dropCharacterBreak(session: RealtimeSession, responseId: string, text: string, streaming: boolean): boolean {
    if (session.droppedResponses.has(responseId)) return true;
    if (!isOutOfCharacter(text, 'tripwire')) return false;

    const t = Date.now();
    const interrupt = streaming && responseId !== session.recoveryResponseId && t - lastTripwireAt >= tripwireCooldownMs;
    session.droppedResponses.set(responseId, interrupt ? 'interrupted' : 'dropped');
    updateCaption(session, responseId, session.replies.get(responseId), '');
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
    if (session.captionId) updateCaption(session, session.captionId, session.replies.get(session.captionId), '');
    const last = session.lastStudentTurn;
    if (session.finishing && last?.line.text && !last.assessmentComplete && !session.mutedInputs.has(last.id)) {
      recordExplicitNews(session, last.line.text, last);
    }
    clearTimeout(session.startTimer);
    session.abort.abort(reason);
    session.unmuteListener?.();
    for (const turn of session.inputTurns.values()) turn.complete?.('');
    session.channel?.close();
    session.peer?.close();
    session.mic?.getTracks().forEach((track) => track.stop());
    if (session.studentSpeaking) bus.emit('student:speaking', { speaking: false });
    if (session.patientSpeaking) bus.emit('patient:speaking', { speaking: false });
    bus.emit('voice:status', { state: 'closed', ...(reason && { detail: reason.message }) });
  }

  function handleEvent(session: RealtimeSession, event: RealtimeEvent): void {
    const inputEvent = /^input_audio_buffer\.(?:speech_started|speech_stopped|committed)$/.test(event.type);
    const finishedBeforeMute = event.type === 'input_audio_buffer.committed' && event.item_id !== undefined &&
      session.inputTurns.get(event.item_id)?.stoppedAt !== undefined;
    if (inputEvent && microphoneMuted && !finishedBeforeMute) {
      if (event.item_id) session.mutedInputs.add(event.item_id);
      return;
    }
    if (event.item_id && session.mutedInputs.has(event.item_id)) return;
    switch (event.type) {
      case 'input_audio_buffer.committed':
        if (event.item_id) {
          const turn = audioTurn(session, event.item_id);
          if (!turn.responseStarted && !turn.superseded && !session.audioTurns.includes(turn)) session.audioTurns.push(turn);
          session.awaitingResponse = true;
        }
        break;
      case 'conversation.item.input_audio_transcription.completed': {
        const line = event.transcript ?? '';
        const turn = event.item_id ? audioTurn(session, event.item_id) : undefined;
        if (turn?.line.text !== undefined) break;
        turn?.complete?.(line);
        transcript('student', line, undefined, event.item_id, turn?.stoppedWallTime);
        if (turn?.timedOut || turn?.superseded || session.finishing) assessStudentLine(session, turn);
        break;
      }
      case 'response.output_audio_transcript.delta':
      case 'response.audio_transcript.delta': {
        const id = event.response_id;
        if (!id || !event.delta || session.droppedResponses.has(id)) break;
        const text = (session.transcriptBuffers.get(id) ?? '') + event.delta;
        if (!dropCharacterBreak(session, id, text, true)) {
          session.transcriptBuffers.set(id, text);
          updateCaption(session, id, session.replies.get(id), text);
        }
        break;
      }
      case 'response.output_audio_transcript.done':
      case 'response.audio_transcript.done': {
        const id = event.response_id;
        const text = event.transcript?.trim();
        if (!id || !text || dropCharacterBreak(session, id, text, false)) break;
        session.audioResponses.add(id);
        session.replies.get(id)?.lines.push(text);
        updateCaption(session, id, session.replies.get(id), text);
        break;
      }
      case 'response.created': {
        session.responseActive = true;
        session.recoveryResponseId = event.response?.metadata?.character_recovery === 'true' ? event.response.id : undefined;
        const manual = session.sentRequest && (event.response?.metadata?.client_request_id === session.requestEventId || !session.audioTurns.length);
        const turn = manual ? session.sentRequest?.studentTurn : latestAudioTurn(session);
        session.activeReply = { turn, state: turn?.promptState ?? session.promptState, lines: [], relatives: [],
          completed: false, played: false };
        if (event.response?.id) session.replies.set(event.response.id, session.activeReply);
        if (turn) {
          turn.responseStarted = true;
          turn.promptState ??= session.promptState;
          turn.instructions ??= session.instructions;
          if (session.disclosure === 'observer') void observeLine(session, session.activeReply, session.persona, '');
        }
        if (manual) {
          clearTimeout(session.startTimer);
          session.sentRequest = undefined;
        }
        session.awaitingResponse = Boolean(session.sentRequest || session.audioTurns.length);
        if (session.disclosure === 'keywords' && !session.awaitingResponse) sendInstructions(session);
        break;
      }
      case 'input_audio_buffer.speech_started':
      case 'input_audio_buffer.speech_stopped': {
        session.studentSpeaking = event.type === 'input_audio_buffer.speech_started';
        session.activeInputId = session.studentSpeaking ? event.item_id : undefined;
        const playing = session.playingId ?? '';
        const patientLine = session.replies.get(playing)?.lines.join(' ') || session.transcriptBuffers.get(playing);
        if (session.studentSpeaking) {
          for (const [id, reply] of session.replies) if (!reply.played) discardReply(session, id);
        }
        if (!session.studentSpeaking && event.item_id) {
          const turn = audioTurn(session, event.item_id);
          turn.stoppedAt ??= performance.now();
          turn.stoppedWallTime ??= Date.now();
          if (!turn.responseStarted && !turn.superseded && !session.audioTurns.includes(turn)) session.audioTurns.push(turn);
          session.awaitingResponse = true;
        }
        bus.emit('student:speaking', { speaking: session.studentSpeaking, turnId: event.item_id, patientLine });
        break;
      }
      case 'output_audio_buffer.started':
      case 'output_audio_buffer.stopped':
      case 'output_audio_buffer.cleared': {
        if (event.response_id && session.droppedResponses.get(event.response_id) === 'interrupted') break;
        const id = event.response_id ?? session.playingId;
        if (event.type === 'output_audio_buffer.started') {
          session.playingId = id;
          if (id) session.audioResponses.add(id);
          const turn = id ? session.replies.get(id)?.turn : undefined;
          const reply = id ? session.replies.get(id) : undefined;
          if (reply) reply.playbackStarted ??= performance.now();
          if (id) {
            updateCaption(session, id, reply, reply?.lines.join(' ') || session.transcriptBuffers.get(id) || '');
            if (session.finishing) publishReply(session, id);
          }
          if (turn?.stoppedAt !== undefined && !turn.latencyMeasured) {
            turn.latencyMeasured = true;
            bus.emit('voice:latency', { ms: Math.round(performance.now() - turn.stoppedAt) });
          }
        } else if (id) {
          if (id === session.playingId) session.playingId = undefined;
          if (event.type === 'output_audio_buffer.cleared') discardReply(session, id);
          else {
            const reply = session.replies.get(id);
            updateCaption(session, id, reply, '');
            if (reply) { reply.played = true; acknowledgePlayback(reply); }
            publishReply(session, id);
          }
        }
        session.patientSpeaking = Boolean(session.playingId);
        bus.emit('patient:speaking', { speaking: session.patientSpeaking });
        break;
      }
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
          if (call.name === 'relative_speak') session.replies.get(event.response_id ?? '')?.relatives.push(call);
          else emitTool(call);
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
        if (id) {
          const reply = session.replies.get(id);
          if (reply && response?.status === 'completed' && !session.droppedResponses.has(id)) {
            reply.completed = true;
            // Adapters without an output buffer report completion without any audio output items.
            if (!response.output && !session.playingId) reply.played = true;
            publishReply(session, id);
          } else discardReply(session, id);
        }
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
        const pending = session.pendingResponses.shift();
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
          clearTimeout(session.startTimer);
          console.warn('Realtime already has an active response', event.error);
          session.responseActive = true;
          if (session.sentRequest) session.pendingResponses.unshift(session.sentRequest);
          else {
            const missed = latestAudioTurn(session);
            if (missed) {
              missed.responseStarted = true; // its delayed commit must not be queued again
              session.pendingResponses.unshift({ studentTurn: missed, retried: true });
            }
          }
          session.sentRequest = undefined;
          break;
        }
        if (session.sentRequest && (!event.error?.event_id || event.error.event_id === session.requestEventId)) {
          rejectStart(session, event.error?.message ?? event.error?.code ?? 'Realtime response could not start');
          break;
        }
        if (!session.sentRequest && !event.error?.event_id && event.error?.code === 'server_error' &&
            !session.responseActive && session.audioTurns.length) {
          requestResponse(session, { studentTurn: session.audioTurns.shift(), retried: true });
          break;
        }
        throw new Error(event.error?.message ?? 'Realtime service error');
      case 'conversation.item.input_audio_transcription.failed':
        if (event.item_id) session.inputTurns.get(event.item_id)?.complete?.('');
        throw new Error(event.error?.message ?? 'Realtime service error');
    }
  }

  const connection: PatientConnection = {
    kind: 'realtime',
    async start(caseFile, state, opts) {
      connection.stop();
      const history = opts?.history?.filter(turn => !turn.interrupted) ?? [];
      const session: RealtimeSession = {
        caseFile, state, persona: state.persona ?? 'patient', history,
        promptState: state, disclosure: 'observer', replies: new Map(), audioTurns: [], observing: 0, mutedInputs: new Set(),
        previousStudentLine: { ready: Promise.resolve([...history].reverse().find(t => t.speaker === 'student')?.text ?? '') },
        recent: recentDialogue(history),
        abort: new AbortController(), ready: false,
        studentSpeaking: false, patientSpeaking: false, responseActive: false, queuedEvents: [],
        audioResponses: new Set(), transcriptBuffers: new Map(), droppedResponses: new Map(), toolFollowups: new Set(),
        awaitingResponse: false, inputTurns: new Map(), pendingResponses: [],
        observationSequence: 0, latestMood: new Map(), observedBadNews: false,
      };
      current = session;
      bus.emit('voice:status', { state: opts?.history?.length ? 'reconnecting' : 'connecting' });
      session.unmuteListener = bus.on('voice:mute', ({ muted }) => {
        session.mic?.getAudioTracks().forEach(track => { track.enabled = !muted; });
        if (!session.ready) return;
        if (muted) {
          if (session.activeInputId) session.mutedInputs.add(session.activeInputId);
          // A finished sentence can still receive its commit and ASR result after muting.
          session.audioTurns = session.audioTurns.filter(input => !session.mutedInputs.has(input.id));
          session.pendingResponses = session.pendingResponses.filter(req => !req.studentTurn || !session.mutedInputs.has(req.studentTurn.id));
        }
        if (muted && session.studentSpeaking) {
          send(session, { type: 'input_audio_buffer.clear' });
          session.studentSpeaking = false;
          bus.emit('student:speaking', { speaking: false });
        }
        bus.emit('voice:status', { state: muted ? 'muted' : 'live' });
      });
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
          if (peer.connectionState === 'failed' || peer.connectionState === 'closed') transportFailed('WebRTC peer connection ' + peer.connectionState);
        };
        mic.getAudioTracks().forEach(track => { track.enabled = !microphoneMuted; peer.addTrack(track, mic); });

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
        session.promptState = initialState;
        const response = await post('/api/realtime/session', {
          sdp, caseId: caseFile.id, state: initialState, history: session.history,
        }, signal);
        session.disclosure = disclosureMode(response.headers.get('X-Patient-Disclosure'));
        session.instructions = buildInstructions(caseFile, initialState, session.history, undefined,
          { realtime: true, disclosure: session.disclosure });
        bus.emit('patient:configuration', { scripted: false, disclosure: session.disclosure });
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
        bus.emit('voice:status', { state: microphoneMuted ? 'muted' : 'live' });
      } catch (error) {
        if (signal.aborted && signal.reason?.name === 'AbortError') return;
        const failure = signal.aborted ? signal.reason : error;
        close(session, failure instanceof Error ? failure : new Error(String(failure)));
        reportError('Could not start voice', failure);
        throw failure;
      }
    },
    async sendStudentText(text) {
      const session = current;
      if (!text.trim() || session?.finishing) return;
      try {
        if (!session?.ready) throw new Error('The voice session is unavailable');
        session.awaitingResponse = true;
        const id = crypto.randomUUID();
        const turn = beginStudentTurn(session, id, { ready: Promise.resolve(text), text });
        transcript('student', text, undefined, id);
        send(session, { type: 'conversation.item.create', item: textItem('user', text) });
        requestResponse(session, { studentTurn: turn });
      } catch (error) {
        reportError('Could not send student text', error);
      }
    },
    updateState(state) {
      const session = current;
      if (!session) return;
      session.state = state;
      // The current question must use the prompt that was available before its probe was counted.
      if (!session.ready || (session.disclosure === 'keywords' && session.awaitingResponse)) return;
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
    async finish() {
      const session = current;
      if (!session) return;
      session.finishing = true;
      session.mic?.getAudioTracks().forEach(track => { track.enabled = false; });
      const deadline = performance.now() + 2500;
      assessStudentLine(session, session.lastStudentTurn);
      for (const id of session.replies.keys()) publishReply(session, id);
      while (current === session && performance.now() < deadline &&
          (session.observing || session.sentRequest || session.pendingResponses.length || session.responseActive ||
          session.replies.size || session.playingId || session.studentSpeaking || session.audioTurns.length ||
          [...session.inputTurns.values()].some(turn => turn.line.text === undefined && !session.mutedInputs.has(turn.id)))) {
        await new Promise<void>(resolve => setTimeout(resolve, Math.min(25, deadline - performance.now())));
      }
      close(session);
    },
    stop() {
      if (current) close(current);
    },
  };
  return connection;
}

interface TextSession {
  caseFile: CaseFile;
  observerProbes: boolean;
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
      const turnId = input && 'message' in input && input.announce ? crypto.randomUUID() : undefined;
      const previousStudentLine = [...session.messages].reverse().find(m => m.role === 'student' && !/^\[(Event|Director)\]/.test(m.text))?.text;
      const recent = recentDialogue(session.messages);
      const priorState = session.state;
      try {
        const probes = session.state.probes;
        if (input && 'message' in input) {
          session.messages.push(input.message);
          // Typed messages never count as interrupting the patient, so no student:speaking events here.
          if (input.announce) transcript('student', input.message.text, undefined, turnId);
          if (!input.respond || current !== session) return;
        }
        // The text transport publishes the question synchronously, before it requests a reply.
        const state = { ...session.state, persona: session.persona, probes };
        if (input && 'note' in input) state.nonverbalNote = input.note;
        const request: ChatRequest = { caseId: session.caseFile.id, state, messages: session.messages.slice(-CHAT_HISTORY_LIMIT) };
        const response = await post('/api/chat', request, session.abort.signal);
        const reply: ChatResponse = await response.json();
        if (current !== session) return;
        if (typeof reply.text !== 'string' || !Array.isArray(reply.toolCalls)) {
          throw new Error('Invalid chat response');
        }
        for (const tool of reply.toolCalls) {
          if (current !== session) return;
          if (tool.name === 'student_tone' || tool.name === 'student_probe') {
            if (turnId) emitTool({ ...tool, turnId });
            continue;
          }
          const call = patientTool(tool?.name, tool?.args);
          if (!call) continue;
          if (call.name === 'relative_speak') {
            session.messages.push({ role: 'relative', who: call.args.relative, text: call.args.text });
          }
          if (call.name === 'reveal_fact' && tool.name === 'reveal_fact' && tool.speaker) call.speaker = tool.speaker;
          emitTool(call.name === 'bad_news_received' && turnId ? { ...call, turnId } : call);
        }
        speak(session, reply.text);
      } catch (error) {
        if (current !== session) return;
        if (turnId && input && 'message' in input && session.observerProbes) {
          const probe = fallbackProbe(session.caseFile, priorState, input.message.text, previousStudentLine, recent);
          if (probe) emitTool({ ...probe, turnId });
        }
        reportError('Patient chat failed', error);
      }
    });
    return session.pending;
  }

  const connection: PatientConnection = {
    kind: 'text',
    async start(caseFile, state, opts) {
      connection.stop();
      const history = opts?.history?.filter(turn => !turn.interrupted) ?? [];
      const messages: ChatMessage[] = [];
      for (const { speaker, who, text } of history) {
        if (speaker !== 'system') messages.push({ role: speaker, who, text });
      }
      const session: TextSession = {
        caseFile, observerProbes: false, state, persona: state.persona ?? 'patient', messages,
        abort: new AbortController(), pending: Promise.resolve(),
      };
      current = session;
      bus.emit('voice:status', { state: 'text' });
      session.pending = fetch('/api/health', { signal: session.abort.signal }).then(async response => {
        if (!response.ok) throw new Error(`/api/health returned HTTP ${response.status}`);
        const health: Health = await response.json();
        session.observerProbes = health.textModel !== 'mock' && disclosureMode(health.disclosure) === 'observer';
        if (current === session) bus.emit('patient:configuration', {
          scripted: health.textModel === 'mock', disclosure: disclosureMode(health.disclosure),
        });
      });
      if (shouldOpen(state, history)) await requestReply(session);
      else await session.pending;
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
    async finish() {
      const session = current;
      if (!session) return;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([session.pending, new Promise<void>(resolve => { timer = setTimeout(resolve, 2500); })]);
      } finally {
        clearTimeout(timer);
        if (current === session) connection.stop();
      }
    },
    stop() {
      const session = current;
      if (!session) return;
      current = undefined;
      session.abort.abort();
      bus.emit('voice:status', { state: 'closed' });
      if (session.speechTimer !== undefined) {
        clearTimeout(session.speechTimer);
        bus.emit('patient:speaking', { speaking: false });
      }
    },
  };
  return connection;
}
