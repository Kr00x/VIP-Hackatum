// Builds the end-of-session feedback report from an engine dump.
// Works on a live engine (engine.toJSON()) or on a saved session file.

import { resolveCase, isGated } from './engine.js';
import { mentionsAny } from './language.js';

const pct = (a, b) => (b > 0 ? Math.round((a / b) * 100) : 0);
const clamp = (x, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, Math.round(x)));
export const fmtTime = (ms) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

function segments(log, endT, key) {
  // log: [{t, [key]: value}] -> durations per value
  const out = {};
  for (let i = 0; i < log.length; i++) {
    const cur = log[i];
    const next = log[i + 1]?.t ?? endT;
    out[cur[key]] = (out[cur[key]] || 0) + Math.max(0, next - cur.t);
  }
  return out;
}

function signalDurations(signalLog, endT) {
  const on = {};
  const total = {};
  for (const s of signalLog) {
    if (s.on && on[s.name] === undefined) on[s.name] = s.t;
    if (!s.on && on[s.name] !== undefined) {
      total[s.name] = (total[s.name] || 0) + (s.t - on[s.name]);
      delete on[s.name];
    }
  }
  for (const [name, t] of Object.entries(on)) total[name] = (total[name] || 0) + (endT - t);
  return total;
}

const STOP = new Set(['that', 'this', 'with', 'have', 'from', 'were', 'what', 'when', 'just', 'like', 'then', 'they', 'there', 'been', 'into', 'about', 'your', 'would', 'could', 'some', 'maybe', 'really', 'honestly', 'sorry', 'still', 'thing', 'things', 'know', 'said', 'didn', 'don', 'it\'s', 'i\'m', 'i\'d']);
function tokens(s) {
  return String(s || '').toLowerCase().replace(/[’']/g, "'").split(/[^a-z0-9']+/).filter(w => w.length >= 4 && !STOP.has(w));
}
/** Did the patient say (most of) this fact? Word-overlap check against each patient turn. */
export function saidByPatient(say, patientLines) {
  const ft = [...new Set(tokens(say))];
  if (ft.length < 2) return false;
  return patientLines.some(l => {
    const lt = new Set(tokens(l.text));
    const hit = ft.filter(w => lt.has(w)).length;
    return hit / ft.length >= 0.45;
  });
}

/**
 * @param {object} caseData   raw case JSON
 * @param {object} dump       engine.toJSON()
 * @param {object} [opts]     { llmCovered: string[] }  fact ids an LLM judged as covered
 */
export function buildReport(caseData, dump, opts = {}) {
  const c = resolveCase(caseData, dump.personaId);
  const endT = dump.duration;
  const studentLines = dump.transcript.filter(x => x.who === 'student');
  const patientLines = dump.transcript.filter(x => x.who === 'patient');
  const llmCovered = new Set(opts.llmCovered || []);

  // ----- facts -----
  const facts = c.facts.map(f => {
    const ds = dump.disclosures.filter(d => d.factId === f.id);
    const shared = ds.find(d => d.status === 'shared');
    const guarded = ds.find(d => d.status === 'guarded');
    const askedByKeyword = f.disclose === 'volunteer'
      ? dump.transcript.length > 0
      : studentLines.some(s => mentionsAny(s.text, f.keywords || [])) || saidByPatient(f.say, patientLines);
    let status;
    if (isGated(f)) {
      if (shared) status = 'shared';
      else if (guarded) status = 'guarded';
      else if (llmCovered.has(f.id)) status = 'shared';
      else status = 'missed';
    } else {
      status = (shared || askedByKeyword || llmCovered.has(f.id)) ? 'covered' : 'missed';
    }
    return {
      id: f.id, topic: f.topic, label: f.label, category: f.category, key: f.key, gated: isGated(f),
      threshold: isGated(f) ? f.disclose.trust : null, status,
      t: (shared || guarded)?.t ?? null,
      guardedAt: guarded ? guarded.trust : null
    };
  });
  const keyFacts = facts.filter(f => f.key);
  const covered = (f) => f.status === 'covered' || f.status === 'shared';
  const keyCovered = keyFacts.filter(covered).length;
  const gated = facts.filter(f => f.gated);

  // ----- communication -----
  const flags = dump.verbalFlags;
  const has = (code) => flags.some(v => v.code === code);
  const count = (code) => flags.filter(v => v.code === code).length;
  const studentText = studentLines.map(s => s.text).join(' ').toLowerCase();
  const ice = {
    ideas: /what do you think|any (ideas|thoughts)/.test(studentText),
    concerns: /worr|concern|afraid|scared|fear/.test(studentText),
    expectations: /hoping|expect|what would you like/.test(studentText)
  };
  const interruptions = studentLines.filter(s => s.interrupted).length;
  const communication = {
    introduced: has('introduction'),
    usedName: has('used_name'),
    empathy: count('empathy'),
    openQuestions: count('open_question'),
    permission: count('permission'),
    summaries: count('summary'),
    judgemental: flags.filter(v => v.code === 'judgemental').map(v => ({ t: v.t, text: v.text })),
    rushing: count('rushing'),
    prematureReassurance: count('premature_reassurance'),
    jargon: dump.jargonUsed,
    interruptions,
    ice
  };

  // ----- nonverbal -----
  const posDur = segments(dump.positionLog, endT, 'position');
  const sig = signalDurations(dump.signalLog, endT);
  const firstLeftDoor = dump.positionLog.find(p => p.position !== 'door')?.t ?? null;
  const firstSat = dump.positionLog.find(p => p.position === 'bedside_seated')?.t ?? null;
  const cameraUsed = dump.signalLog.some(s => s.name === 'face_present' || s.name === 'eye_contact');
  const nonverbal = {
    durations: { door: posDur.door || 0, bedside_standing: posDur.bedside_standing || 0, bedside_seated: posDur.bedside_seated || 0 },
    pctSeated: pct(posDur.bedside_seated || 0, endT),
    firstLeftDoor, firstSat,
    cameraUsed,
    eyeContactPct: cameraUsed ? pct(sig.eye_contact || 0, endT) : null,
    lookingAwayMs: sig.looking_away || 0,
    turnedAwayMs: sig.turned_away || 0,
    screenStaringMs: sig.screen_staring || 0,
    smiles: dump.log.filter(e => e.type === 'nonverbal' && e.name === 'smile').length,
    nods: dump.log.filter(e => e.type === 'nonverbal' && e.name === 'nod').length
  };

  // ----- talk -----
  const words = (arr) => arr.reduce((n, x) => n + x.text.split(/\s+/).filter(Boolean).length, 0);
  const sw = words(studentLines);
  const pw = words(patientLines);
  const talk = { studentWords: sw, patientWords: pw, studentShare: pct(sw, sw + pw), turns: studentLines.length };

  // ----- trust -----
  const hist = dump.trustHistory;
  const vals = hist.map(h => h.v);
  const trust = {
    start: vals[0], end: vals[vals.length - 1], min: Math.min(...vals), max: Math.max(...vals),
    history: hist, events: dump.trustEvents
  };

  // ----- cues -----
  const cues = dump.cues.map(q => ({ ...q, label: c.facts.find(f => f.id === q.factId)?.label }));

  // ----- score -----
  const historyScore = keyFacts.length
    ? (keyFacts.reduce((s, f) => s + (covered(f) ? 1 : f.status === 'guarded' ? 0.4 : 0), 0) / keyFacts.length) * 100
    : 0;
  let comm = 45 + (communication.introduced ? 10 : 0) + (communication.usedName ? 5 : 0) +
    Math.min(3, communication.empathy) * 7 + (ice.ideas ? 5 : 0) + (ice.concerns ? 5 : 0) + (ice.expectations ? 5 : 0) +
    Math.min(2, communication.summaries) * 3 + Math.min(3, communication.openQuestions) * 2 -
    communication.judgemental.length * 15 - Math.min(5, communication.jargon.length) * 3 - interruptions * 3 - communication.rushing * 4;
  let nv = nonverbal.pctSeated * 0.6 + (firstLeftDoor !== null && firstLeftDoor < 15000 ? 20 : firstLeftDoor !== null ? 10 : 0);
  nv += cameraUsed ? (nonverbal.eyeContactPct || 0) * 0.2 : 20 * (nonverbal.pctSeated / 100);
  nv -= Math.min(20, (nonverbal.turnedAwayMs + nonverbal.screenStaringMs) / 1000);
  const cueScore = cues.length ? pct(cues.filter(q => q.addressed).length, cues.length) : 100;
  const parts = {
    history: clamp(historyScore),
    communication: clamp(comm),
    nonverbal: clamp(nv),
    cues: clamp(cueScore)
  };
  const total = clamp(parts.history * 0.4 + parts.communication * 0.25 + parts.nonverbal * 0.2 + parts.cues * 0.15);

  // ----- feedback bullets -----
  const fb = [];
  const good = (text) => fb.push({ type: 'good', text });
  const improve = (text) => fb.push({ type: 'improve', text });
  if (communication.introduced) good('You introduced yourself.'); else improve('Introduce yourself and your role at the start.');
  if (firstSat !== null) good(`You sat down at eye level after ${fmtTime(firstSat)}.`);
  else improve('Sit down at eye level – patients share more when you are not standing over them.');
  if (nonverbal.durations.door > 20000) improve(`You spent ${fmtTime(nonverbal.durations.door)} at the door. Come to the bedside early.`);
  if (communication.empathy >= 2) good(`You showed empathy ${communication.empathy} times.`);
  else improve('Acknowledge feelings more ("That must have been frightening").');
  const sharedSensitive = gated.filter(f => f.status === 'shared');
  const guardedSensitive = gated.filter(f => f.status === 'guarded');
  if (sharedSensitive.length) good(`The patient trusted you with: ${sharedSensitive.map(f => f.label).join('; ')}.`);
  if (guardedSensitive.length) improve(`The patient stayed guarded about: ${guardedSensitive.map(f => f.label).join('; ')}. Build more trust before asking again.`);
  const missedKey = keyFacts.filter(f => f.status === 'missed');
  if (missedKey.length) improve(`Not explored: ${missedKey.map(f => f.label).slice(0, 4).join('; ')}${missedKey.length > 4 ? ' …' : ''}.`);
  const missedCues = cues.filter(q => !q.addressed);
  if (cues.length && !missedCues.length) good('You picked up every cue the patient gave.');
  for (const q of missedCues.slice(0, 3)) improve(`Missed cue: ${q.description}. ${q.reading}`);
  if (communication.jargon.length) improve(`Avoid jargon: ${[...new Set(communication.jargon.map(j => `"${j.term}"`))].join(', ')}.`);
  for (const j of communication.judgemental) improve(`Judgemental remark: "${j.text}". Stay neutral – this closes patients down.`);
  if (!(ice.ideas && ice.concerns && ice.expectations)) improve(`Ask about ideas, concerns and expectations (missing: ${Object.entries(ice).filter(([, v]) => !v).map(([k]) => k).join(', ')}).`);
  if (talk.studentShare > 55) improve(`You did ${talk.studentShare}% of the talking – let the patient talk more.`);
  if (nonverbal.screenStaringMs > 5000) improve(`You looked at the record instead of the patient for ${Math.round(nonverbal.screenStaringMs / 1000)} s while they talked.`);
  for (const a of dump.freezeAnswers) (a.correct ? good : improve)(a.correct ? 'You read the patient\'s emotional reaction correctly.' : 'Re-read the patient\'s emotional reaction – see the explanation.');

  return {
    meta: {
      caseId: c.id, caseTitle: c.title, persona: { id: c.persona.id, name: c.persona.name, age: c.persona.age },
      mode: dump.mode, durationMs: endT, startedAt: dump.startedAt, hiddenNotes: c.persona.hidden_notes || null
    },
    score: { total, parts },
    facts,
    factsSummary: {
      keyTotal: keyFacts.length, keyCovered,
      gatedTotal: gated.length, gatedShared: sharedSensitive.length, gatedGuarded: guardedSensitive.length
    },
    cues, communication, nonverbal, talk, trust,
    exam: dump.examLog, badNews: dump.badNewsLog, freeze: dump.freezeAnswers,
    positionLog: dump.positionLog,
    feedback: fb,
    transcript: dump.transcript
  };
}

/** Prompt for an optional LLM check of which facts were covered (more accurate than keywords). */
export function coveragePrompt(caseData, dump) {
  const c = resolveCase(caseData, dump.personaId);
  const facts = c.facts.map(f => `${f.id}: ${f.label}`).join('\n');
  const transcript = dump.transcript.map(x => `${x.who === 'student' ? 'Doctor' : 'Patient'}: ${x.text}`).join('\n');
  return [
    { role: 'system', content: 'You check a medical history-taking conversation. Return JSON {"covered": [fact ids]} listing the facts that the PATIENT actually stated in the conversation (explicitly or clearly in substance). Do not include facts that were not said.' },
    { role: 'user', content: `FACTS:\n${facts}\n\nCONVERSATION:\n${transcript}` }
  ];
}
