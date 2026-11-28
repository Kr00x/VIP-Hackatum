// VIP app orchestration: start screen → scenario card → consultation → report.
import { PatientEngine, POSITIONS } from '/shared/engine.js';
import { buildReport, coveragePrompt } from '/shared/report.js';
import { Stage } from './room.js';
import { RealtimeChannel } from './realtime.js';
import { MockChannel, LLMTextChannel } from './textchat.js';
import {
  $, $$, esc, setStatus, renderTrust, renderHints, resetHints, addTranscript, addSystemLine, clearTranscript,
  setSubtitle, showThought, toast, renderChips, renderRecord, showFreeze, renderReport, drawTrustChart
} from './ui.js';

const S = {
  config: null, cases: [], caseData: null, caseId: null, personaId: null,
  mode: 'training', engineKind: 'offline', useCamera: true, autoPosture: true,
  stage: null, engine: null, channel: null, tracker: null,
  tickTimer: null, recordOpen: false, recordOpenSince: 0, running: false,
  signals: {}, devSignals: {}, lastReport: null, micOn: false, staring: { since: 0 }
};
window.VIP = S; // debugging

// ---------------- start screen ----------------
async function initStart() {
  const [config, cases] = await Promise.all([
    fetch('/api/config').then(r => r.json()),
    fetch('/api/cases').then(r => r.json())
  ]);
  S.config = config;
  S.cases = cases;
  const sel = $('#caseSelect');
  sel.innerHTML = cases.map(c => `<option value="${esc(c.id)}">${esc(c.title)}</option>`).join('');
  sel.onchange = () => renderPersonas();
  renderPersonas();

  const eng = $('#engineSeg');
  const btn = (v) => eng.querySelector(`[data-v="${v}"]`);
  if (!config.hasKey) btn('voice').disabled = true;
  if (!config.hasTextLLM) btn('text').disabled = true;
  S.engineKind = config.hasKey ? 'voice' : config.hasTextLLM ? 'text' : 'offline';
  segSelect(eng, S.engineKind, v => { S.engineKind = v; });
  segSelect($('#modeSeg'), S.mode, v => { S.mode = v; });
  if (!config.hasKey) {
    const w = $('#startWarn');
    w.innerHTML = 'No OpenAI key on the server – running the <b>offline patient</b> (keyword-based). Put <code>OPENAI_API_KEY</code> in <code>.env</code> and restart for the AI voice patient.';
    w.classList.remove('hidden');
  }
  const params = new URLSearchParams(location.search);
  if (params.get('engine')) S.engineKind = params.get('engine');
  if (params.get('mode')) S.mode = params.get('mode');
  if (params.get('camera') === '0') $('#camCheck').checked = false;
  segSelect(eng, S.engineKind, v => { S.engineKind = v; });
  segSelect($('#modeSeg'), S.mode, v => { S.mode = v; });
  $('#startBtn').onclick = startSession;
  if (params.get('case')) { sel.value = params.get('case'); renderPersonas(); }
  if (params.get('autostart')) {
    if (params.get('persona')) { S.personaId = params.get('persona'); renderPersonas(); }
    startSession().then(() => params.get('enter') && enterRoom());
  }
}

function segSelect(seg, value, onChange) {
  $$('button', seg).forEach(b => {
    b.classList.toggle('active', b.dataset.v === value);
    b.onclick = () => {
      if (b.disabled) return;
      $$('button', seg).forEach(x => x.classList.toggle('active', x === b));
      onChange(b.dataset.v);
    };
  });
}

function renderPersonas() {
  const c = S.cases.find(x => x.id === $('#caseSelect').value) || S.cases[0];
  if (!c) return;
  S.caseId = c.id;
  if (!c.personas.some(p => p.id === S.personaId)) S.personaId = c.personas[0]?.id;
  $('#personaCards').innerHTML = c.personas.map(p => `
    <button type="button" class="persona ${p.id === S.personaId ? 'active' : ''}" data-id="${esc(p.id)}">
      <b>${esc(p.name)}, ${p.age}</b><span>${esc(p.tagline || '')}</span>
    </button>`).join('');
  $$('#personaCards .persona').forEach(b => b.onclick = () => { S.personaId = b.dataset.id; renderPersonas(); });
}

async function startSession() {
  S.useCamera = $('#camCheck').checked;
  S.autoPosture = $('#postureCheck').checked;
  $('#startModal').classList.add('hidden');
  $('#loading').classList.remove('hidden');
  $('#loadingText').textContent = 'Loading the patient…';
  S.caseData = await fetch(`/api/cases/${S.caseId}`).then(r => r.json());
  const persona = S.caseData.personas.find(p => p.id === S.personaId) || S.caseData.personas[0];
  S.personaId = persona.id;
  if (!S.stage) {
    S.stage = new Stage($('#stage'));
    await S.stage.init({
      persona,
      onProgress: (ev) => {
        if (ev?.lengthComputable) $('#loadingText').textContent = `Loading the patient… ${Math.round(ev.loaded / ev.total * 100)}%`;
      }
    });
  }
  S.stage.setPosition('door', { instant: true });
  $('#loading').classList.add('hidden');
  $('#sessionInfo').innerHTML = `<b>${esc(persona.name)}</b>, ${persona.age} · ${esc(S.caseData.title)}<span class="badge ${S.mode === 'test' ? 'test' : ''}">${S.mode === 'test' ? 'Test' : 'Training'}</span><span class="badge">${{ voice: 'Voice AI', text: 'Text AI', offline: 'Offline' }[S.engineKind]}</span>`;
  const sc = S.caseData.scenario_card;
  $('#scKicker').textContent = `${S.caseData.specialty} · ${S.mode === 'test' ? 'Test mode' : 'Training mode'}`;
  $('#scTitle').textContent = sc.title;
  $('#scText').textContent = sc.text;
  $('#scTask').textContent = sc.task;
  $('#scenarioModal').classList.remove('hidden');
  $('#enterBtn').onclick = enterRoom;
}

// ---------------- consultation ----------------
async function enterRoom() {
  $('#scenarioModal').classList.add('hidden');
  await S.stage.resumeAudio();
  const training = S.mode === 'training';
  $('#trustCard').classList.toggle('hidden', !training);
  $('#hints').classList.toggle('hidden', !training);
  resetHints();
  clearTranscript();
  S.engine = new PatientEngine(S.caseData, S.personaId, { mode: S.mode });
  S.stage.baseMood = 'neutral';
  S.stage.setMood('neutral');
  S.stage.setHeartRate(S.engine.persona.sex === 'F' ? 98 : 86);
  setPosition('door', true);
  $('#recordPanel').innerHTML = renderRecord(S.engine.c.record, S.engine.persona, S.caseData.title);
  $('#recordPanel').onclick = (e) => { if (e.target.closest('[data-close]')) toggleRecord(false); };

  const hooks = {
    onStatus: (t, lvl) => setStatus(t, lvl || ''),
    onStudentText: (text, final) => addTranscript('student', text, final),
    onPatientText: (text, final) => {
      addTranscript('patient', text, final);
      setSubtitle(text, final ? 5000 : 15000);
    },
    onPatientSpeaking: (on) => { S.stage.speaking = on; if (on) { S.stage.stopNodding(); S.stage.lookAtStudent(1200); } },
    onStudentSpeaking: (on) => S.stage.doctorSpeaking(on),
    onEffects: (effects) => handleEffects(effects),
    onLatency: (ms, modelMs) => {
      const l = S.channel.latencies;
      const avg = Math.round(l.reduce((a, b) => a + b, 0) / l.length);
      const el = $('#latency');
      el.textContent = `${ms} ms · avg ${avg}`;
      el.title = modelMs != null ? `Felt delay (you stop talking → patient starts): ${ms} ms\nAI part (turn detected → first audio): ${modelMs} ms` : '';
    }
  };
  const opts = { engine: S.engine, stage: S.stage, caseId: S.caseId, personaId: S.personaId, mode: S.mode, hooks };
  S.channel = S.engineKind === 'voice' ? new RealtimeChannel(opts) : S.engineKind === 'text' ? new LLMTextChannel(opts) : new MockChannel(opts);
  try {
    await S.channel.start();
  } catch (e) {
    console.error(e);
    setStatus(`Could not start ${S.engineKind} mode: ${e.message}. Falling back to the offline patient.`, 'error');
    try { S.channel.stop(); } catch { }
    S.stage.disableHeadAudio();
    S.channel = new MockChannel(opts);
    const failed = S.engineKind;
    S.engineKind = 'offline';
    await S.channel.start();
    setStatus(`${failed === 'voice' ? 'Voice' : 'Text'} AI failed (${e.message}) – using the offline patient`, 'warn');
    addSystemLine(`Could not connect the ${failed} patient: ${e.message}. Switched to the offline patient.`);
  }
  S.micOn = S.engineKind === 'voice';
  updateMicButton();
  $('#textInput').disabled = false;
  $('#sendBtn').disabled = false;
  $('#endBtn').disabled = false;
  $('#recordBtn').disabled = false;
  addSystemLine(`${S.engine.persona.name} is sitting up in bed. You are standing at the door.`);
  S.running = true;
  S.startedAt = performance.now();
  if (S.useCamera) startCamera();
  else $('#camCard').classList.add('hidden');
  let last = performance.now();
  clearInterval(S.tickTimer);
  S.tickTimer = setInterval(() => {
    const now = performance.now();
    tick(now - last);
    last = now;
  }, 250);
  if (S.engineKind !== 'voice') $('#textInput').focus();
}

function tick(dt) {
  const e = S.engine;
  if (!S.running || !e) return;
  updateScreenStaring();
  e.tick(dt);
  const notes = e.takeNotes();
  if (notes.length) S.channel.pushNotes(notes);
  const band = e.trust.band();
  if (S.mode === 'training') {
    renderTrust(e.trust.value, band, e.trust.history);
    renderHints(e.hints());
  }
  // Avatar demeanour follows trust
  const eye = band.id === 'low' ? 0.15 : band.id === 'medium' ? 0.4 : 0.7;
  S.stage.setEyeContact(eye);
  S.stage.setTrust(e.trust.value);
  const wantMood = band.id === 'low' ? (e.persona.sex === 'F' ? 'fear' : 'neutral') : 'neutral';
  if (S.stage.baseMood !== wantMood) { S.stage.baseMood = wantMood; S.stage.setMood(wantMood); }
  const baseHr = e.persona.sex === 'F' ? 92 : 80;
  S.stage.setHeartRate(baseHr + (60 - e.trust.value) * 0.35 + (S.channel.patientSpeaking ? 4 : 0));
  $('#timer').textContent = fmt(e.t());
  if (S.tracker) renderChips({ ...S.signals, ...S.devSignals }, S.tracker.debug);
}

function updateScreenStaring() {
  const e = S.engine;
  const now = performance.now();
  const looking = S.tracker ? (S.signals.eye_contact && !S.signals.looking_away) : false;
  const condition = S.recordOpen && S.channel.patientSpeaking && !looking;
  if (condition) {
    if (!S.staring.since) S.staring.since = now;
    if (now - S.staring.since > 3000) e.setSignal('screen_staring', true);
  } else {
    S.staring.since = 0;
    if (e.signals.screen_staring?.on) e.setSignal('screen_staring', false);
  }
}

function handleEffects(effects) {
  const training = S.mode === 'training';
  for (const fx of effects || []) {
    switch (fx.type) {
      case 'cue': setTimeout(() => S.stage.cue(fx.behaviour), 300); break;
      case 'thought': if (training) showThought(fx.text); break;
      case 'revealed': if (training) toast(`The patient trusted you: ${fx.label}`); break;
      case 'exam': S.stage.exam(fx.action, fx.finding); break;
      case 'mood': S.stage.setMood(fx.mood); setTimeout(() => S.stage.setMood(S.stage.baseMood || 'neutral'), 8000); break;
      case 'bad_news': {
        const m = { shock: 'fear', denial: 'neutral', anger: 'angry', sadness: 'sad', silence: 'sad', relief: 'happy' }[fx.reaction] || 'sad';
        S.stage.setMood(m);
        setTimeout(() => S.stage.setMood(S.stage.baseMood || 'neutral'), 15000);
        break;
      }
      case 'freeze': setTimeout(() => freeze(fx.question), 4500); break;
      default: break;
    }
  }
}

async function freeze(q) {
  S.channel.setMicEnabled?.(false);
  S.stage.stopSpeaking?.();
  const idx = await showFreeze(q);
  S.engine.answerFreeze(idx);
  S.channel.setMicEnabled?.(true);
}

function setPosition(pos, initial = false) {
  if (!POSITIONS[pos]) return;
  if (!initial && S.engine) S.engine.setPosition(pos);
  S.stage.setPosition(pos);
  $$('#posControls .pill').forEach(b => b.classList.toggle('active', b.dataset.pos === pos));
}

function toggleRecord(force) {
  S.recordOpen = force ?? !S.recordOpen;
  $('#recordPanel').classList.toggle('hidden', !S.recordOpen);
  $('#stageWrap').classList.toggle('record-open', S.recordOpen);
  if (S.engine) S.engine.logEvent('record_panel', { open: S.recordOpen });
}

// ---------------- camera ----------------
async function startCamera() {
  $('#camCard').classList.remove('hidden');
  $('#postureAuto').classList.toggle('hidden', !S.autoPosture);
  try {
    const { Tracker } = await import('./tracking.js');
    S.tracker = new Tracker({
      video: $('#camVideo'),
      onStatus: (t) => { $('#camStatus').textContent = t; },
      onSignal: (name, v) => {
        S.signals[name] = v;
        if (['eye_contact', 'looking_away', 'turned_away', 'leaning_in', 'face_present', 'frown', 'far'].includes(name)) S.engine?.setSignal(name, v);
      },
      onEvent: (name, val) => {
        if (name === 'smile' || name === 'nod') S.engine?.nonverbalEvent(name);
        if (name === 'posture' && S.autoPosture && S.engine && S.engine.position !== 'door') {
          setPosition(val === 'seated' ? 'bedside_seated' : 'bedside_standing');
        }
        if (name === 'calibrated') addSystemLine('Camera calibrated – body language is being tracked.');
      }
    });
    await S.tracker.start();
    $('#recalBtn').onclick = () => S.tracker.recalibrate();
  } catch (e) {
    console.error(e);
    $('#camStatus').textContent = `Camera unavailable: ${e.message}. Use the keyboard (1/2/3) and the simulate panel (D).`;
    try { S.tracker?.stop(); } catch { }
    S.tracker = null;
  }
}

// ---------------- input ----------------
function updateMicButton() {
  const b = $('#micBtn');
  b.classList.toggle('on', S.micOn);
  b.classList.toggle('off', !S.micOn);
  b.title = S.micOn ? 'Microphone on (click to mute)' : 'Microphone off (click to talk)';
}

$('#micBtn').onclick = () => {
  if (!S.channel) return;
  S.micOn = !S.micOn;
  if (S.channel.kind === 'voice') S.channel.setMicEnabled(S.micOn);
  else if (!S.channel.enableSpeechInput(S.micOn)) S.micOn = false;
  updateMicButton();
};

$('#inputBar').onsubmit = (ev) => {
  ev.preventDefault();
  const t = $('#textInput').value.trim();
  if (!t || !S.channel) return;
  $('#textInput').value = '';
  S.channel.sendText(t);
};

$$('#posControls .pill').forEach(b => b.onclick = () => S.engine && setPosition(b.dataset.pos));
$('#recordBtn').onclick = () => toggleRecord();
$('#endBtn').onclick = () => endSession();
$('#againBtn').onclick = () => location.reload();
$('#downloadBtn').onclick = () => {
  if (!S.lastReport) return;
  const blob = new Blob([JSON.stringify(S.lastReport, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `vip-session-${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}.json`;
  a.click();
};

// Simulation panel (D) – demo fallback when the webcam is unreliable
$$('#devPanel [data-sig]').forEach(b => b.onclick = () => {
  const k = b.dataset.sig;
  S.devSignals[k] = !S.devSignals[k];
  b.classList.toggle('on', S.devSignals[k]);
  S.signals[k] = S.devSignals[k];
  S.engine?.setSignal(k, S.devSignals[k]);
});
$$('#devPanel [data-ev]').forEach(b => b.onclick = () => S.engine?.nonverbalEvent(b.dataset.ev));

document.addEventListener('keydown', (e) => {
  const typing = e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT';
  if (typing) {
    if (e.key === 'Escape') { e.target.blur(); return; }
    // While typing, positions still work with Alt+1/2/3
    if (!(e.altKey && ['1', '2', '3'].includes(e.key))) return;
    e.preventDefault();
  }
  if (!S.running) return;
  if (e.key === '1') setPosition('door');
  else if (e.key === '2') setPosition('bedside_standing');
  else if (e.key === '3') setPosition('bedside_seated');
  else if (e.key === 'r' || e.key === 'R') toggleRecord();
  else if (e.key === 'd' || e.key === 'D') $('#devPanel').classList.toggle('hidden');
  else if (e.key === 'Escape') toggleRecord(false);
  else if (e.key === 't' || e.key === 'T' || e.key === 'Enter') { e.preventDefault(); $('#textInput').focus(); }
});

// ---------------- end & report ----------------
async function endSession() {
  if (!S.running) return;
  S.running = false;
  clearInterval(S.tickTimer);
  $('#endBtn').disabled = true;
  S.engine.end();
  try { S.channel.stop(); } catch (e) { console.warn(e); }
  try { S.tracker?.stop(); } catch { }
  setStatus('Building feedback…');
  const dump = S.engine.toJSON();
  let llmCovered = null;
  if (S.config.hasTextLLM && S.engineKind !== 'offline' && dump.transcript.length) {
    try {
      const ctrl = new AbortController();
      const to = setTimeout(() => ctrl.abort(), 15000);
      const r = await fetch('/api/llm/chat', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ctrl.signal,
        body: JSON.stringify({ messages: coveragePrompt(S.caseData, dump), response_format: { type: 'json_object' } })
      });
      clearTimeout(to);
      const data = await r.json();
      llmCovered = JSON.parse(data.choices?.[0]?.message?.content || '{}').covered || null;
    } catch (e) { console.warn('coverage check failed', e); }
  }
  const report = buildReport(S.caseData, dump, { llmCovered });
  S.lastReport = { report, session: dump };
  $('#reportBody').innerHTML = renderReport(report, { latencies: S.channel.latencies, llmChecked: Boolean(llmCovered) });
  drawTrustChart($('#trustChart'), report);
  $('#reportModal').classList.remove('hidden');
  setStatus('Session ended', '');
  fetch('/api/sessions', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ caseId: S.caseId, personaId: S.personaId, engine: S.engineKind, report, session: dump })
  }).catch(() => {});
}

function fmt(ms) { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }

initStart().catch(e => { console.error(e); setStatus(`Startup failed: ${e.message}`, 'error'); });
