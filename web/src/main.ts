// Integration entry point. Owned by the main session (not by a lane).
// Wires UI → scene → vision → game → patient connection through the bus.
import { bus } from './bus';
import { createScene } from './scene';
import { createVision } from './vision';
import { createGame } from './game';
import { mountUI } from './ui';
import { createRealtimeConnection, createTextConnection, type PatientConnection } from './voice';
import type { AppMode, CaseFile, CaseSummary, Health, Report, SessionLog, Setting } from '../../shared/types';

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
let current: { caseFile: CaseFile; mode: AppMode; setting: Setting } | null = null;
let ended = true;
let lastNote = '';
let lastPatientText = '';
let badNewsAt = 0;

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
});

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
  badNewsAt = 0;
  current = { caseFile: o.caseFile, mode: o.mode, setting: o.setting };

  ui.showLoading('Preparing the room…');
  await sceneReady;
  try {
    await scene.loadCase(o.caseFile, o.setting);
  } catch (err: any) {
    console.error('[vip] loadCase failed', err);
    bus.emit('error', { message: `Avatar failed to load: ${err?.message ?? err}` });
  }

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

  conn = o.voice ? createRealtimeConnection() : createTextConnection();
  conn.onRemoteAudio = (stream) => scene.attachRemoteAudio(stream);
  try {
    await conn.start(o.caseFile, game.getState());
  } catch (err: any) {
    console.error('[vip] voice start failed', err);
    if (o.voice) {
      bus.emit('error', { message: `Voice failed (${err?.message ?? err}). Switched to text mode.` });
      conn.stop();
      conn = createTextConnection();
      await conn.start(o.caseFile, game.getState()).catch((e) => bus.emit('error', { message: String(e) }));
    }
  }
}

async function endSession(reason: 'user' | 'patient_left' | 'error') {
  if (ended || !current) return;
  ended = true;
  conn?.stop();
  conn = null;
  const log: SessionLog = game.stop();
  bus.emit('session:end', { reason });
  ui.showLoading('Writing your feedback…');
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
  scene.applyTool(call);
  if (call.name === 'bad_news_received') badNewsAt = Date.now();
  if (call.name === 'body_action' && call.args.action === 'leave_room') {
    setTimeout(() => void endSession('patient_left'), 5000);
  }
});

bus.on('nonverbal:state', (s) => scene.setViewer(s));

bus.on('patient:state', (s) => {
  conn?.updateState(s);
  if (s.nonverbalNote && s.nonverbalNote !== lastNote) {
    lastNote = s.nonverbalNote;
    conn?.injectNonverbal(s.nonverbalNote, true);
  }
});

bus.on('transcript', (turn) => {
  if (turn.speaker === 'patient') lastPatientText = turn.text;
});

bus.on('patient:speaking', ({ speaking }) => scene.setSpeaking(speaking, conn?.kind === 'text' ? lastPatientText : undefined));

bus.on('trust:change', ({ value }) => {
  // Stressed patient → faster heart rate. Bad news adds a spike for ~60 s.
  const spike = badNewsAt && Date.now() - badNewsAt < 60_000 ? 25 : 0;
  scene.setHeartRate(Math.round(68 + (100 - value) * 0.35 + spike));
});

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
