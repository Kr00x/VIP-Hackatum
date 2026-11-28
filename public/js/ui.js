// DOM helpers and the feedback report view.
import { fmtTime } from '/shared/report.js';

export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const BAND_COLORS = { low: getVar('--low'), medium: getVar('--mid'), high: getVar('--high') };
function getVar(n) { return getComputedStyle(document.documentElement).getPropertyValue(n).trim() || '#888'; }

export function setStatus(text, level = '') {
  const el = $('#statusLine');
  el.className = `status ${level}`;
  $('#statusText').textContent = text;
}

export function renderTrust(value, band, history) {
  $('#trustFill').style.width = `${Math.max(2, Math.min(100, value))}%`;
  $('#trustFill').style.background = BAND_COLORS[band.id];
  const b = $('#trustBand');
  b.textContent = `${band.label} · ${Math.round(value)}`;
  b.style.color = BAND_COLORS[band.id];
  const c = $('#trustSpark');
  const g = c.getContext('2d');
  const w = c.width, h = c.height;
  g.clearRect(0, 0, w, h);
  const pts = history.slice(-120);
  if (pts.length < 2) return;
  const t0 = pts[0].t, t1 = pts[pts.length - 1].t || 1;
  g.strokeStyle = '#e4ebea'; g.lineWidth = 1;
  for (const y of [40, 65]) { g.beginPath(); g.moveTo(0, h - y / 100 * h); g.lineTo(w, h - y / 100 * h); g.stroke(); }
  g.strokeStyle = BAND_COLORS[band.id]; g.lineWidth = 2; g.beginPath();
  pts.forEach((p, i) => {
    const x = ((p.t - t0) / Math.max(1, t1 - t0)) * w;
    const y = h - (p.v / 100) * h;
    i ? g.lineTo(x, y) : g.moveTo(x, y);
  });
  g.stroke();
}

// Hints are keyed by id: existing ones are updated in place (no re-animation, no
// flashing); new ones fade in; a hint stays at least 8 s and at most 3 are shown.
let shownHints = new Map();
export function renderHints(hints) {
  const el = $('#hints');
  const now = Date.now();
  const active = new Map(hints.map(h => [h.id, h]));
  for (const h of hints) {
    const cur = shownHints.get(h.id);
    if (cur) { cur.text = h.text; cur.level = h.level; cur.lastActive = now; }
    else shownHints.set(h.id, { ...h, at: now, lastActive: now });
  }
  for (const [id, h] of shownHints) {
    if (!active.has(id) && now - h.lastActive > 8000) shownHints.delete(id);
  }
  const visible = [...shownHints.values()].sort((a, b) => b.at - a.at).slice(0, 3);
  const keep = new Set(visible.map(h => h.id));
  for (const node of [...el.children]) if (!keep.has(node.dataset.id)) node.remove();
  visible.forEach((h, i) => {
    let node = el.querySelector(`[data-id="${CSS.escape(h.id)}"]`);
    if (!node) {
      node = document.createElement('div');
      node.dataset.id = h.id;
      node.className = `hint ${h.level}`;
      node.textContent = h.text;
    } else {
      if (node.textContent !== h.text) node.textContent = h.text;
      const cls = `hint ${h.level}`;
      if (node.className !== cls) node.className = cls;
    }
    if (el.children[i] !== node) el.insertBefore(node, el.children[i] || null);
  });
}
export function resetHints() { shownHints = new Map(); $('#hints').innerHTML = ''; }

let partialEl = { student: null, patient: null };
export function addTranscript(who, text, final = true) {
  const el = $('#transcript');
  let m = partialEl[who];
  if (!m) {
    m = document.createElement('div');
    m.className = `msg ${who}`;
    el.appendChild(m);
  }
  m.innerHTML = `<span class="who">${who === 'student' ? 'You' : 'Patient'}</span>${esc(text)}`;
  m.classList.toggle('partial', !final);
  partialEl[who] = final ? null : m;
  el.scrollTop = el.scrollHeight;
}
export function addSystemLine(text) {
  const el = $('#transcript');
  const m = document.createElement('div');
  m.className = 'msg sys';
  m.textContent = text;
  el.appendChild(m);
  el.scrollTop = el.scrollHeight;
}
export function clearTranscript() { $('#transcript').innerHTML = ''; partialEl = { student: null, patient: null }; }

let subTimer;
export function setSubtitle(text, holdMs = 6000) {
  const el = $('#subtitle');
  el.textContent = text;
  el.classList.toggle('show', Boolean(text));
  clearTimeout(subTimer);
  if (text) subTimer = setTimeout(() => el.classList.remove('show'), holdMs);
}

let thoughtTimer;
export function showThought(text) {
  $('#thoughtText').textContent = text;
  $('#thought').classList.remove('hidden');
  clearTimeout(thoughtTimer);
  thoughtTimer = setTimeout(() => $('#thought').classList.add('hidden'), 7000);
}

let toastTimer;
export function toast(text, ms = 3500) {
  const el = $('#toast');
  el.textContent = text;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), ms);
}

const CHIP_DEFS = [
  ['face_present', 'Face', false], ['eye_contact', 'Eye contact', false], ['looking_away', 'Looking away', true],
  ['turned_away', 'Turned away', true], ['leaning_in', 'Leaning in', false], ['posture', 'Posture', false]
];
export function renderChips(signals, debug) {
  const html = CHIP_DEFS.map(([k, label, bad]) => {
    if (k === 'posture') return `<span class="chip ${debug?.posture === 'seated' ? 'on' : ''}">${debug?.posture || '–'}</span>`;
    return `<span class="chip ${bad ? 'bad' : ''} ${signals[k] ? 'on' : ''}">${label}</span>`;
  }).join('') + (debug ? `<span class="chip">yaw ${debug.dyaw ?? debug.yaw}° · ${debug.fps} fps</span>` : '');
  const el = $('#chips');
  if (el.innerHTML !== html) el.innerHTML = html;
}

export function renderRecord(record, persona, caseTitle) {
  if (!record) return '<p>No record available.</p>';
  const rel = (record.relatives || []).map(r => `
    <div class="rel"><b>${esc(r.name)}</b> – ${esc(r.relation)} (${esc(r.relationship)})<br>
    Information may be shared: <span class="auth ${r.authorized ? 'yes' : 'no'}">${r.authorized ? 'yes' : 'no'}</span>
    ${r.notes ? `<br><i>${esc(r.notes)}</i>` : ''}</div>`).join('');
  return `
    <button class="btn tiny ghost close" data-close>✕</button>
    <h3>${esc(persona.name)}, ${persona.age}</h3>
    <div style="color:var(--muted);font-size:13px">${esc(caseTitle)}</div>
    <h4>Admission</h4><p>${esc(record.admission)}</p>
    <h4>Findings</h4><ul>${(record.findings || []).map(f => `<li>${esc(f)}</li>`).join('')}</ul>
    <h4>Medication</h4><ul>${(record.medication || []).map(f => `<li>${esc(f)}</li>`).join('')}</ul>
    <h4>Allergies</h4><p>${esc(record.allergies || '–')}</p>
    <h4>Relatives &amp; confidentiality</h4>${rel || '<p>–</p>'}
    ${(record.notes || []).length ? `<h4>Notes</h4><ul>${record.notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
    <p style="font-size:12px;color:var(--muted);margin-top:16px">Tip: keep looking at the patient while they talk – staring at the record costs trust.</p>`;
}

export function showFreeze(q) {
  return new Promise(resolve => {
    $('#fzQuestion').textContent = q.question;
    $('#fzExplain').classList.add('hidden');
    $('#fzContinue').classList.add('hidden');
    const opts = $('#fzOptions');
    opts.innerHTML = q.options.map((o, i) => `<button data-i="${i}">${esc(o)}</button>`).join('');
    $('#freezeModal').classList.remove('hidden');
    let answered = null;
    opts.onclick = (e) => {
      const b = e.target.closest('button');
      if (!b || answered !== null) return;
      answered = Number(b.dataset.i);
      $$('#fzOptions button').forEach((x, i) => {
        if (i === q.correct) x.classList.add('correct');
        else if (i === answered) x.classList.add('wrong');
      });
      $('#fzExplain').textContent = q.explanation;
      $('#fzExplain').classList.remove('hidden');
      $('#fzContinue').classList.remove('hidden');
    };
    $('#fzContinue').onclick = () => { $('#freezeModal').classList.add('hidden'); resolve(answered); };
  });
}

// ---------- report ----------
export function renderReport(r, extra = {}) {
  const parts = [
    ['history', 'History content'], ['communication', 'Communication'], ['nonverbal', 'Body language'], ['cues', 'Cues picked up']
  ];
  const facts = r.facts;
  const statusLabel = { covered: 'asked', shared: 'shared', guarded: 'held back', missed: 'missed' };
  const nv = r.nonverbal;
  const c = r.communication;
  const lat = extra.latencies?.length ? Math.round(extra.latencies.reduce((a, b) => a + b, 0) / extra.latencies.length) : null;
  return `
  <div class="rep-head">
    <div>
      <div class="scenario-kicker">Feedback · ${r.meta.mode === 'test' ? 'Test' : 'Training'}</div>
      <h2>${esc(r.meta.persona.name)} – ${esc(r.meta.caseTitle)}</h2>
      <div class="meta">Duration ${fmtTime(r.meta.durationMs)} · ${r.talk.turns} questions · you spoke ${r.talk.studentShare}% of the words${lat ? ` · avg. response latency ${lat} ms` : ''}${extra.llmChecked ? ' · facts checked by AI' : ''}</div>
    </div>
    <div class="score-ring"><div class="num">${r.score.total}</div><div class="lbl">score</div></div>
  </div>
  <div class="parts">
    ${parts.map(([k, l]) => `<div class="part"><div class="n">${r.score.parts[k]}</div><div class="l">${l}</div><div class="bar"><div style="width:${r.score.parts[k]}%"></div></div></div>`).join('')}
  </div>
  <div class="rep-grid">
    <div class="rep-sec">
      <h3>Feedback</h3>
      <ul class="fb">${r.feedback.map(f => `<li class="${f.type}">${esc(f.text)}</li>`).join('')}</ul>
      <h3>Trust over time</h3>
      <canvas id="trustChart" width="900" height="320"></canvas>
      <div class="legend"><span><i style="background:#cfe7e1"></i>seated at eye level</span><span><i style="background:#f6e2c6"></i>at the door</span><span><i style="background:#7a5fd0"></i>held back</span><span><i style="background:#2b9348"></i>shared</span></div>
    </div>
    <div class="rep-sec">
      <h3>Facts uncovered · ${r.factsSummary.keyCovered}/${r.factsSummary.keyTotal} key facts</h3>
      <table class="facts">${facts.map(f => `<tr><td>${f.key ? '' : '<span style="color:var(--muted)">(minor)</span> '}${esc(f.label)} ${f.gated ? `<span class="lock" title="needs trust ≥ ${f.threshold}">🔒${f.threshold}</span>` : ''}</td><td><span class="st ${f.status}">${statusLabel[f.status]}</span></td></tr>`).join('')}</table>
      <h3>Cues</h3>
      ${r.cues.length ? `<ul class="fb">${r.cues.map(q => `<li class="${q.addressed ? 'good' : 'improve'}">${fmtTime(q.t)} – ${esc(q.description)}${q.addressed ? ' – picked up' : ` – missed. ${esc(q.reading)}`}</li>`).join('')}</ul>` : '<p style="color:var(--muted);font-size:14px">No cues were triggered.</p>'}
      <h3>Body language &amp; communication</h3>
      <div class="kv">
        <span>Time at the door</span><span>${fmtTime(nv.durations.door)}</span>
        <span>Seated at eye level</span><span>${nv.pctSeated}%</span>
        ${nv.cameraUsed ? `<span>Eye contact (camera)</span><span>${nv.eyeContactPct}%</span><span>Turned away</span><span>${Math.round(nv.turnedAwayMs / 1000)} s</span><span>Smiles · nods</span><span>${nv.smiles} · ${nv.nods}</span>` : ''}
        <span>Staring at the record</span><span>${Math.round(nv.screenStaringMs / 1000)} s</span>
        <span>Introduced yourself</span><span>${c.introduced ? 'yes' : 'no'}</span>
        <span>Empathic statements</span><span>${c.empathy}</span>
        <span>Open questions</span><span>${c.openQuestions}</span>
        <span>Jargon</span><span>${c.jargon.length}</span>
        <span>Interruptions</span><span>${c.interruptions}</span>
        <span>Ideas · concerns · expectations</span><span>${['ideas', 'concerns', 'expectations'].map(k => (c.ice[k] ? '✓' : '–')).join(' ')}</span>
      </div>
    </div>
  </div>
  ${r.meta.hiddenNotes ? `<div class="rep-sec"><h3>What was really going on</h3><div class="hidden-notes">${esc(r.meta.hiddenNotes)}</div></div>` : ''}
  <div class="rep-sec"><h3>Transcript</h3><div class="transcript-rep">${r.transcript.map(x => `<div><span class="${x.who === 'student' ? 's' : 'p'}">${fmtTime(x.t)} ${x.who === 'student' ? 'You' : 'Patient'}:</span> ${esc(x.text)}</div>`).join('') || '<i>No conversation recorded.</i>'}</div></div>`;
}

export function drawTrustChart(canvas, r) {
  const g = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height, P = 30;
  const T = Math.max(1000, r.meta.durationMs);
  const x = (t) => P + (t / T) * (W - P - 10);
  const y = (v) => H - P - (v / 100) * (H - P - 10);
  g.clearRect(0, 0, W, H);
  // position bands
  const pl = r.positionLog || [];
  for (let i = 0; i < pl.length; i++) {
    const a = pl[i], b = pl[i + 1]?.t ?? T;
    const col = a.position === 'bedside_seated' ? '#cfe7e1' : a.position === 'door' ? '#f6e2c6' : null;
    if (col) { g.fillStyle = col; g.fillRect(x(a.t), 10, x(b) - x(a.t), H - P - 10); }
  }
  g.strokeStyle = '#e3e9e8'; g.fillStyle = '#7b8a8e'; g.font = '13px system-ui'; g.lineWidth = 1;
  for (const v of [0, 40, 65, 100]) {
    g.beginPath(); g.moveTo(P, y(v)); g.lineTo(W - 10, y(v)); g.stroke();
    g.fillText(String(v), 4, y(v) + 4);
  }
  for (let t = 0; t <= T; t += 60000) g.fillText(fmtTime(t), x(t) - 12, H - 8);
  g.strokeStyle = '#0f7c72'; g.lineWidth = 3; g.beginPath();
  r.trust.history.forEach((p, i) => (i ? g.lineTo(x(p.t), y(p.v)) : g.moveTo(x(p.t), y(p.v))));
  g.stroke();
  // disclosure markers
  for (const f of r.facts.filter(f => f.gated && f.t !== null)) {
    g.fillStyle = f.status === 'shared' ? '#2b9348' : '#7a5fd0';
    const v = r.trust.history.reduce((acc, p) => (p.t <= f.t ? p.v : acc), r.trust.start);
    g.beginPath(); g.arc(x(f.t), y(v), 6, 0, Math.PI * 2); g.fill();
  }
}
