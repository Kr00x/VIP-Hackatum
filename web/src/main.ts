// Integration entry point. Owned by the main session (not by a lane).
// Wires UI → scene → vision → game → patient connection through the bus.
import { bus } from './bus';
import { createScene } from './scene';
import { createVision } from './vision';
import { createGame } from './game';
import { createIdentity } from './game/identity';
import { mountUI } from './ui';
import { mountLogicLens } from './ui/logicLens';
import { createRealtimeConnection, createTextConnection, type PatientConnection } from './voice';
import type { AppMode, CaseFile, CaseSummary, Health, Report, SessionLog, Setting, TranscriptTurn } from '../../shared/types';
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
let current: { caseFile: CaseFile; mode: AppMode; setting: Setting } | null = null;
let ended = true;
let lastNote = '';
let lastPatientText = '';
let pulseTimer = 0;
let voiceMode = false;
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
  onStart: (o) => void startSession(o),
  onEnd: () => void endSession('user'),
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

function postJson<T>(url: string, body: unknown): Promise<T> {
  return getJson<T>(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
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
  current = { caseFile: o.caseFile, mode: o.mode, setting: o.setting };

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
  ui.showEncounter(o.caseFile, o.mode, o.setting);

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

  await connect(o.caseFile);
}

/** (Re)start the voice/text model as the current persona. Falls back to text when voice fails. */
async function connect(c: CaseFile, withHistory = false) {
  const state = game.getState();
  const opts = withHistory ? { history: witnessed(state.persona ?? 'patient').slice(-24) } : undefined;
  conn = voiceMode ? createRealtimeConnection() : createTextConnection();
  conn.onRemoteAudio = (stream) => scene.attachRemoteAudio(stream);
  try {
    await conn.start(c, state, opts);
  } catch (err: any) {
    console.error('[vip] voice start failed', err);
    if (voiceMode) {
      voiceMode = false;
      bus.emit('error', { message: `Voice failed (${err?.message ?? err}). Switched to text mode.` });
      conn.stop();
      conn = createTextConnection();
      await conn.start(c, game.getState(), opts).catch((e) => bus.emit('error', { message: String(e) }));
    }
  }
}

async function switchPersona(persona: string) {
  if (!current || ended) return;
  scene.setActiveSpeaker(persona);
  const run = (async () => {
    conn?.stop();
    conn = null;
    await connect(current!.caseFile, true);
  })();
  switching = run;
  await run.catch((err) => bus.emit('error', { message: `Could not switch speaker: ${err?.message ?? err}` }));
  if (switching !== run) return;
  switching = null;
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

async function endSession(reason: 'user' | 'error') {
  if (ended || !current) return;
  ended = true;
  identity?.dispose();
  identity = undefined;
  conn?.stop();
  conn = null;
  const log: SessionLog = game.stop();
  bus.emit('session:end', { reason });
  ui.showLoading('Writing your feedback…');
  // Final clinical note for the report's "note vs case file" section (both modes).
  try {
    const revealedFactIds = log.tools.flatMap(({ call }) => call.name === 'reveal_fact' ? [call.args.factId] : []);
    log.note = (await postJson<NoteResponse>('/api/note', { caseId: log.caseId, transcript: log.transcript, revealedFactIds })).note;
  } catch (err) {
    console.warn('[vip] note failed', err);
  }
  let report: Report;
  try {
    report = await getJson<Report>('/api/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(log),
    });
  } catch (err) {
    console.error('[vip] report failed', err);
    report = fallbackReport(log, current.caseFile);
  }
  bus.emit('report:ready', report);
  ui.showReport(report);
}

function fallbackReport(log: SessionLog, c: CaseFile): Report {
  const revealed = new Set(log.tools.filter((x) => x.call.name === 'reveal_fact').map((x) => (x.call.args as any).factId));
  return {
    caseId: c.id,
    generatedBy: 'heuristic',
    score: { total: 0, history: 0, nonverbal: 0, cues: 0, empathy: 0 },
    facts: c.facts.map((f) => ({ id: f.id, text: f.text, critical: !!f.critical, uncovered: revealed.has(f.id) })),
    cues: [],
    nonverbal: [],
    trustCurve: log.trust.map((x) => ({ t: x.t, value: x.value })),
    strengths: [],
    improvements: ['The report service was unavailable – this is a minimal offline report.'],
    diagnosis: c.diagnosis,
  };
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
  if (switching || !conn) pendingNotes.push({ text, respond });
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

bus.on('persona:switch', ({ persona }) => void switchPersona(persona));

bus.on('patient:speaking', ({ speaking }) => scene.setSpeaking(speaking, conn?.kind === 'text' ? lastPatientText : undefined));

bus.on('quiz:open', () => scene.freeze(true));
bus.on('quiz:answer', () => scene.freeze(false));
bus.on('error', ({ message }) => console.warn('[vip]', message));

// ───────────── boot ─────────────

(async () => {
  let health: Health = { openai: false, realtimeModel: '-', textModel: '-' };
  try {
    health = await getJson<Health>('/api/health');
  } catch (err) {
    console.warn('[vip] server not reachable', err);
    bus.emit('error', { message: 'Server not reachable – start it with `npm run dev`.' });
  }
  ui.showStart(health);
})();
