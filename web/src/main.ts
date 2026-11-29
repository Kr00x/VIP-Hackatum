// Integration entry point. Owned by the main session (not by a lane).
// Wires UI → scene → vision → game → patient connection through the bus.
import { bus } from './bus';
import { createScene } from './scene';
import { createVision } from './vision';
import { createGame } from './game';
import { createIdentity } from './game/identity';
import { mountUI } from './ui';
import { clock, stationSeconds } from './ui/timeLimit';
import { heuristicReport } from '../../server/report';
import { compareNote, noteFromFacts } from '../../server/note';
import { mountLogicLens } from './ui/logicLens';
import { createRealtimeConnection, createTextConnection, type PatientConnection } from './voice';
import type { AppEvents, AppMode, CaseFile, CaseSummary, Health, Report, SessionLog, Setting, TranscriptTurn } from '../../shared/types';
import type { NoteResponse } from '../../shared/note';

const $ = (id: string) => document.getElementById(id)!;

async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(`${url} → ${res.status} ${await res.text().catch(() => '')}`);
  return (await res.json()) as T;
}

const scene = createScene();
const vision = createVision();
const game = createGame();

let conn: PatientConnection | null = null;
let identity: ReturnType<typeof createIdentity> | undefined;
let current: { caseFile: CaseFile; mode: AppMode; setting: Setting; limitSeconds: number } | null = null;
let ended = true;
let lastNote = '';
let lastPatientText = '';
let pulseTimer = 0;
let voiceMode = false;
let voiceState: AppEvents['voice:status']['state'] = 'closed';
bus.on('voice:status', ({ state }) => { voiceState = state; });
let patientEntered = false;
let patientArrived: Promise<void> | null = null;
let history: TranscriptTurn[] = [];
let heardBy: { location: string; relatives: string[] }[] = [];
// Director notes that arrive while the voice model is reconnecting as another persona.
let switching: Promise<void> | null = null;
let pendingNotes: { text: string; respond: boolean }[] = [];

const sceneReady = scene.init($('stage')).catch((err) => {
  console.error('[vip] scene init failed', err);
  bus.emit('error', { message: `3D scene failed to start: ${String(err?.message ?? err)}` });
});

const ui = mountUI($('ui'), {
  listCases: () => getJson<CaseSummary[]>('/api/cases'),
  loadCase: (id) => getJson<CaseFile>(`/api/cases/${encodeURIComponent(id)}`),
  loadHealth: () => getJson<Health>('/api/health', { signal: AbortSignal.timeout(4000) }),
  onStart: (o) => void startSession(o),
  onEnd: reason => void endSession(reason),
  onRecoverVoice: useVoice => {
    if (ended || switching || voiceState !== 'closed') return;
    voiceMode = useVoice;
    void replaceConnection();
  },
  onStudentText: (text) => {
    if (!conn) return;
    conn.sendStudentText(text).catch((err) => bus.emit('error', { message: `Could not send: ${err?.message ?? err}` }));
  },
  getNote: (r) => postJson<NoteResponse>('/api/note', r),
  generateCase: async (letter) => {
    const res = await fetch('/api/cases/generate', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ letter }),
    });
    const body = await res.json().catch(() => ({})) as { id?: string; error?: string };
    if (!res.ok || !body.id) throw new Error(body.error ?? `Could not create the patient (${res.status}).`);
    return { id: body.id };
  },
});
mountLogicLens($('ui'));

function postJson<T>(url: string, body: unknown, signal?: AbortSignal): Promise<T> {
  return getJson<T>(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
}

async function startSession(o: {
  caseFile: CaseFile;
  mode: AppMode;
  setting: Setting;
  voice: boolean;
  visionSource: 'camera' | 'keyboard';
}) {
  ended = false;
  lastNote = '';
  lastPatientText = '';
  window.clearTimeout(pulseTimer);
  voiceMode = o.voice;
  patientEntered = false;
  patientArrived = null;
  history = [];
  heardBy = [];
  switching = null;
  pendingNotes = [];
  const limitSeconds = stationSeconds(o.caseFile, location.search);
  current = { caseFile: o.caseFile, mode: o.mode, setting: o.setting, limitSeconds };

  ui.showLoading('Preparing the room…');
  await sceneReady;
  try {
    await scene.loadCase(o.caseFile, o.setting);
  } catch (err: any) {
    console.error('[vip] loadCase failed', err);
    bus.emit('error', { message: `Avatar failed to load: ${err?.message ?? err}` });
  }

  scene.setHeartRate(restingPulse);
  identity?.dispose();
  identity = createIdentity(o.caseFile);
  ui.showEncounter(o.caseFile, o.mode, o.setting, limitSeconds);

  vision.setSetting(o.setting);
  vision
    .start({ source: o.visionSource, preview: $('vision-preview') })
    .catch(async (err) => {
      console.warn('[vip] camera failed, using keyboard', err);
      bus.emit('error', { message: 'Camera unavailable – keyboard simulation active (keys 1–9).' });
      await vision.start({ source: 'keyboard' }).catch(() => undefined);
    });

  game.start(o.caseFile, o.mode, o.setting);
  bus.emit('session:start', { caseFile: o.caseFile, mode: o.mode, setting: o.setting, voice: o.voice });
  scene.setActiveSpeaker(game.getState().persona ?? 'patient');

  await replaceConnection(false);
}

/** (Re)start the voice/text model as the current persona. Falls back to text when voice fails. */
async function connect(c: CaseFile, withHistory = false) {
  const state = game.getState();
  // The prompt accepts the last 24 witnessed turns. The full encounter stays in the game log.
  const opts = withHistory ? { history: witnessed(state.persona ?? 'patient').slice(-24) } : undefined;
  const connection = voiceMode ? createRealtimeConnection() : createTextConnection();
  conn = connection;
  connection.onRemoteAudio = (stream) => scene.attachRemoteAudio(stream);
  try {
    await connection.start(c, state, opts);
  } catch (err) {
    if (ended || conn !== connection) return;
    connection.stop();
    const detail = err instanceof Error ? err.message : String(err);
    if (voiceMode && !withHistory) {
      voiceMode = false;
      bus.emit('error', { message: `Voice failed (${detail}). Switched to text mode.` });
      await connect(c, true);
    } else bus.emit('voice:status', { state: 'closed', detail });
  }
}

async function replaceConnection(withHistory = true) {
  if (!current || ended) return;
  const run = (async () => {
    conn?.stop();
    conn = null;
    await connect(current!.caseFile, withHistory);
  })();
  switching = run;
  await run;
  if (switching !== run) return;
  switching = null;
  if (ended || voiceState === 'closed') return;
  const notes = pendingNotes;
  pendingNotes = [];
  for (const n of notes) conn?.injectEvent(n.text, n.respond);
}

/** The monitor shows a plausible resting pulse; only a real stressor (the bad news) raises it for a minute. */
const restingPulse = 78;
function stressPulse() {
  scene.setHeartRate(restingPulse + 18);
  window.clearTimeout(pulseTimer);
  pulseTimer = window.setTimeout(() => scene.setHeartRate(restingPulse), 60_000);
}

async function endSession(reason: 'student' | 'time_limit') {
  if (ended || !current) return;
  ended = true;
  vision.stop();
  identity?.dispose();
  identity = undefined;
  // Let the last spoken sentence and its observation arrive (at most 2.5 s, microphone already off) before closing.
  const closing = conn;
  conn = null;
  ui.showLoading('Writing your feedback…');
  await closing?.finish().catch(() => closing.stop());
  const log: SessionLog = game.stop();
  log.endedBy = reason;
  const { caseFile, limitSeconds } = current;
  bus.emit('session:end', { reason: reason === 'student' ? 'user' : reason });
  ui.showLoading('Writing your feedback…');
  const revealedFactIds = log.tools.flatMap(({ call }) => call.name === 'reveal_fact' ? [call.args.factId] : []);
  const deadline = new AbortController();
  const timeout = window.setTimeout(() => deadline.abort(), 20_000);
  let report: Report;
  try {
    try {
      log.note = (await postJson<NoteResponse>('/api/note', {
        caseId: log.caseId, transcript: log.transcript, revealedFactIds,
      }, deadline.signal)).note;
    } catch (err) {
      deadline.signal.throwIfAborted();
      log.note = noteFromFacts(caseFile, log.transcript, revealedFactIds);
      console.warn('[vip] note failed', err);
    }
    report = await postJson<Report>('/api/report', log, deadline.signal);
  } catch (err) {
    if (!deadline.signal.aborted) console.warn('[vip] report failed', err);
    report = heuristicReport(caseFile, log);
    report.noteCheck = compareNote(caseFile, log.note ?? noteFromFacts(caseFile, log.transcript, revealedFactIds));
  } finally {
    window.clearTimeout(timeout);
  }
  bus.emit('report:ready', report);
  ui.showReport(report, { startedAt: log.startedAt, voiceLatencyMs: log.voiceLatencyMs,
    expiredLimit: reason === 'time_limit' ? clock(limitSeconds) : undefined });
}

// ───────────── bus routing ─────────────

bus.on('patient:tool', (call) => {
  const present = (id: string) => (game.getState().relativesPresent ?? []).includes(id);
  if (call.name === 'relative_speak') {
    // Only someone who is actually in the room can be heard.
    if (present(call.args.relative)) void scene.relativeSay(call.args.relative, call.args.text, call.args.emotion);
    return;
  }
  // The game alone decides who is in the room (the scene follows `encounter:phase`), so an uninvited relative
  // can never walk in because the model said so.
  if (call.name === 'relative_action' &&
    (call.args.action === 'leave_room' || call.args.action === 'return' || !present(call.args.relative))) return;
  scene.applyTool(call);
  if (call.name === 'bad_news_received') stressPulse();
});

bus.on('nonverbal:state', (s) => scene.setViewer(s));
bus.on('identity:known', ({ id }) => scene.revealNameTag(id));

bus.on('patient:state', (s) => {
  conn?.updateState(s);
  if (s.nonverbalNote && s.nonverbalNote !== lastNote) {
    lastNote = s.nonverbalNote;
    conn?.injectNonverbal(s.nonverbalNote, true);
  }
});

bus.on('transcript', (turn) => {
  if (turn.speaker === 'patient' || turn.speaker === 'relative') lastPatientText = turn.text;
  if (ended) return;
  const s = game.getState();
  history.push(turn);
  heardBy.push({ location: s.location, relatives: [...(s.relativesPresent ?? [])] });
});

/** Turns the given persona actually witnessed (the patient was not in the hallway / side room). */
function witnessed(persona: string): TranscriptTurn[] {
  return history.filter((_, i) => {
    const w = heardBy[i];
    return persona === 'patient' ? w.location === 'room' : w.relatives.includes(persona);
  });
}

// ───────────── encounter flow (game owns the state) ─────────────

bus.on('student:action', ({ action }) => {
  if (!current || ended) return;
  // The game may already have moved on (its listener runs first), so decide by the action only.
  if (action === 'call_in') {
    if (patientEntered) return;
    patientEntered = true;
    patientArrived = scene.patientEnter().catch((err) => console.warn('[vip] patientEnter', err));
    return;
  }
  void scene.performAction(action).catch((err) => console.warn('[vip] performAction', action, err));
});

bus.on('encounter:phase', ({ phase, location, relativesPresent }) => {
  scene.setPhase(phase, location, relativesPresent);
});

function deliverNote(text: string, respond: boolean) {
  if (!current || ended) return;
  if (switching || !conn || voiceState === 'closed') pendingNotes.push({ text, respond });
  else conn.injectEvent(text, respond);
}

bus.on('director:note', ({ text, respond }) => {
  if (!current || ended) return;
  // The clinic patient greets only after walking in and sitting down (the game emits this note before
  // main's student:action listener starts the walk, so wait one tick for patientArrived).
  if (/\bcalls you in\b/i.test(text)) {
    // Cap the wait: on a slow / throttled GPU the walk can take much longer than its nominal ~5 s.
    const arrivedOrTimeout = () => Promise.race([patientArrived ?? Promise.resolve(), new Promise<void>((r) => setTimeout(r, 7000))]);
    setTimeout(() => void arrivedOrTimeout().then(() => deliverNote(text, respond)), 0);
    return;
  }
  deliverNote(text, respond);
});

bus.on('persona:switch', ({ persona }) => {
  if (ended) return;
  scene.setActiveSpeaker(persona);
  if (voiceState !== 'closed') void replaceConnection();
});

bus.on('patient:speaking', ({ speaking }) => scene.setSpeaking(speaking, conn?.kind === 'text' ? lastPatientText : undefined));

bus.on('quiz:open', () => scene.freeze(true));
bus.on('quiz:answer', () => scene.freeze(false));
bus.on('error', ({ message }) => console.warn('[vip]', message));

// ───────────── boot ─────────────

(async () => {
  // realtimeModel '-' marks "the server never answered"; the start screen then asks again when a scenario is opened.
  let health: Health = { openai: false, realtimeModel: '-', textModel: '-' };
  // `npm run dev` brings Vite up at once, but the server probes its models (up to 5 s) before it listens.
  // A page opened in that gap must not settle for "no voice": wait for the server before showing the start screen.
  const giveUpAt = performance.now() + 12_000;
  for (let attempt = 0; ; attempt++) {
    try {
      health = await getJson<Health>('/api/health', { signal: AbortSignal.timeout(4000) });
      break;
    } catch (err) {
      if (performance.now() >= giveUpAt) {
        console.warn('[vip] server not reachable', err);
        bus.emit('error', { message: 'Server not reachable – start it with `npm run dev`.' });
        break;
      }
      if (attempt === 0) ui.showLoading('Waiting for the server…');
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
  ui.showStart(health);
})();
