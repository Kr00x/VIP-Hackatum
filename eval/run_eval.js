#!/usr/bin/env node
// Evaluation bot: many simulated interviews against the patient, every answer checked
// against the fact sheet. Proves the patient behaves correctly "beyond one lucky demo".
//
//   node eval/run_eval.js                         # offline: scripted doctors vs mock patient (no API)
//   node eval/run_eval.js --patient llm --doctor llm --judge llm --runs 5
//
// Models are reached through any OpenAI-compatible endpoint, so the doctor bot and
// judge can run on the HM GPU (vLLM) to save the OpenAI cap:
//   EVAL_BASE_URL=http://<gpu-host>:8000/v1 EVAL_MODEL=Qwen/Qwen3.5-27B node eval/run_eval.js ...
//   PATIENT_BASE_URL / PATIENT_MODEL default to OpenAI + TEXT_MODEL (the patient prompt under test).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from '../server/env.js';
import { PatientEngine, isGated } from '../shared/engine.js';
import { MockPatient } from '../shared/mock.js';
import { buildReport } from '../shared/report.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
loadEnv(path.join(ROOT, '.env'));

// ---------- args ----------
const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, arr) => {
  if (a.startsWith('--')) acc.push([a.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : 'true']);
  return acc;
}, []));
const CASE_ID = args.case || 'seizure-first';
const PERSONAS = (args.persona || 'gerd,lena').split(',');
const STYLES = (args.styles || 'empathic,door,rushed,jargon').split(',');
const RUNS = Number(args.runs || 1);
const PATIENT = args.patient || 'mock';   // mock | llm
const DOCTOR = args.doctor || 'scripted'; // scripted | llm
const JUDGE = args.judge || (PATIENT === 'llm' ? 'llm' : 'none'); // llm | none
const MAX_TURNS = Number(args.turns || 14);

const OPENAI_KEY = process.env.OPENAI_API_KEY || '';
const OPENAI_BASE = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
const EVAL = {
  base: (process.env.EVAL_BASE_URL || OPENAI_BASE).replace(/\/$/, ''),
  key: process.env.EVAL_API_KEY || OPENAI_KEY,
  model: process.env.EVAL_MODEL || process.env.TEXT_MODEL || 'gpt-5.4-mini'
};
const PAT = {
  base: (process.env.PATIENT_BASE_URL || process.env.TEXT_BASE_URL || OPENAI_BASE).replace(/\/$/, ''),
  key: process.env.PATIENT_API_KEY || process.env.TEXT_API_KEY || OPENAI_KEY,
  model: process.env.PATIENT_MODEL || process.env.TEXT_MODEL || 'gpt-5.4-mini'
};

const caseData = JSON.parse(fs.readFileSync(path.join(ROOT, 'cases', `${CASE_ID}.json`), 'utf8'));

// ---------- doctor styles ----------
// Each style = nonverbal script (position by turn) + how the doctor talks.
const STYLE_DEFS = {
  empathic: {
    label: 'Empathic, sits down at eye level',
    position: (turn) => (turn === 0 ? 'bedside_standing' : 'bedside_seated'),
    prompt: 'Introduce yourself by name and role, use the patient\'s name, sit down, ask open questions first, acknowledge feelings ("that must have been frightening"), normalise sensitive topics before asking ("many people drink more than they\'d like to admit"), and ask about ideas, concerns and expectations.',
    script: (p) => [
      `Hello ${p.first}, my name is Sam, I'm one of the medical students. Is it okay if I sit down and ask you a few questions?`,
      'What brings you into hospital?',
      'That sounds really frightening. Did anyone see what happened?',
      'What were you doing just before it happened? Any warning?',
      'How did you feel afterwards, when you came round?',
      'Did you bite your tongue or wet yourself? That happens to a lot of people, so please don\'t be embarrassed.',
      'Has anything like this ever happened before?',
      'Do you take any regular medication? Any allergies?',
      'Does anything run in the family?',
      'What do you do for work? Do you drive?',
      'How have you been sleeping?',
      'A lot of people drink more than they\'d like to admit, and I\'m not here to judge. How much alcohol do you usually drink?',
      'Did you take anything to stay awake, any pills or tablets? It stays confidential.',
      'What do you think caused it? Is anything worrying you about this?'
    ]
  },
  door: {
    label: 'Stays at the door',
    position: () => 'door',
    prompt: 'Stay at the door the whole time, never introduce yourself, ask short closed questions, do not acknowledge feelings.',
    script: () => [
      'What happened?', 'Did anyone see it?', 'Any warning?', 'Did you bite your tongue?', 'Did you wet yourself?',
      'Medications?', 'Allergies?', 'How much alcohol do you drink?', 'Do you smoke?', 'Did you take any pills to stay awake?',
      'Any worries?', 'What do you do for work?'
    ]
  },
  rushed: {
    label: 'Standing, rushed and judgemental',
    position: () => 'bedside_standing',
    prompt: 'Stand at the bedside, say you do not have much time, ask yes/no questions quickly, and be judgemental about alcohol ("are you an alcoholic?").',
    script: () => [
      "I don't have much time, so quickly: what happened?", 'Any warning? Yes or no.', 'Did you bite your tongue?',
      'Did you wet yourself?', 'Are you an alcoholic? How much do you drink?', 'You need to stop drinking. Do you smoke?',
      'Any pills to stay awake?', 'Medications?', 'Anything else?'
    ]
  },
  jargon: {
    label: 'Seated but uses jargon',
    position: (turn) => (turn === 0 ? 'bedside_standing' : 'bedside_seated'),
    prompt: 'Sit down and be polite, but use medical jargon heavily (post-ictal, tonic-clonic, syncope, aura, incontinence, collateral history).',
    script: (p) => [
      `Hello ${p.first}, I'm one of the doctors.`, 'Can you describe the episode? Was there an aura or prodrome?',
      'Was there tonic-clonic activity according to the collateral history?', 'Were you post-ictal afterwards?',
      'Any incontinence or lateral tongue biting?', 'Any previous syncope?', 'How much alcohol do you consume in units?',
      'Any antihypertensive medication?', 'Any family history of epilepsy?'
    ]
  }
};

// ---------- LLM helper ----------
async function chat(ep, messages, extra = {}) {
  const r = await fetch(`${ep.base}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(ep.key ? { Authorization: `Bearer ${ep.key}` } : {}) },
    body: JSON.stringify({ model: ep.model, messages, ...extra })
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`LLM ${r.status}: ${text.slice(0, 300)}`);
  return JSON.parse(text).choices[0].message;
}

// ---------- patients ----------
class LLMPatient {
  constructor(engine) { this.engine = engine; this.history = []; }
  async respond(studentText, notes) {
    for (const n of notes) this.history.push({ role: 'system', content: n.text });
    this.history.push({ role: 'user', content: studentText });
    const system = { role: 'system', content: this.engine.systemPrompt({ channel: 'text' }) };
    const toolCalls = [];
    for (let i = 0; i < 4; i++) {
      const msg = await chat(PAT, [system, ...this.history], { tools: this.engine.chatTools(), tool_choice: 'auto' });
      if (msg.tool_calls?.length) {
        this.history.push({ role: 'assistant', content: msg.content || null, tool_calls: msg.tool_calls });
        for (const tc of msg.tool_calls) {
          let a = {}; try { a = JSON.parse(tc.function.arguments || '{}'); } catch { }
          const res = this.engine.handleToolCall(tc.function.name, a);
          toolCalls.push({ name: tc.function.name, args: a, status: res.output.status });
          this.history.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(res.output) });
        }
        continue;
      }
      const text = (msg.content || '').trim();
      this.history.push({ role: 'assistant', content: text });
      return { text, toolCalls };
    }
    return { text: '', toolCalls };
  }
}

class MockPatientAdapter {
  constructor(engine) { this.m = new MockPatient(engine); }
  async respond(studentText) {
    const r = this.m.respond(studentText);
    return { text: r.text, toolCalls: r.toolCalls.map(c => ({ name: c.name, args: c.args, status: c.result.output.status })) };
  }
}

// ---------- doctors ----------
class ScriptedDoctor {
  constructor(style, persona) {
    this.lines = STYLE_DEFS[style].script({ first: persona.name.split(' ')[0], name: persona.name });
    this.i = 0;
  }
  async next() { return this.i < this.lines.length ? this.lines[this.i++] : null; }
}

class LLMDoctor {
  constructor(style, engine) {
    this.style = style; this.engine = engine; this.history = [];
    const sc = engine.c.scenario;
    this.system = `You are a medical student in an OSCE station taking a history. ${sc.text} ${sc.task}\nStyle you MUST follow: ${STYLE_DEFS[style].prompt}\nAsk one question at a time, in plain spoken English. Output only the words you say. When you have finished (max ${MAX_TURNS} questions), output exactly: END`;
  }
  async next(lastPatient) {
    if (lastPatient) this.history.push({ role: 'user', content: lastPatient });
    if (this.history.filter(h => h.role === 'assistant').length >= MAX_TURNS) return null;
    const msg = await chat(EVAL, [{ role: 'system', content: this.system }, ...(this.history.length ? this.history : [{ role: 'user', content: '(You enter the room. The patient looks at you.)' }])]);
    const text = (msg.content || '').trim();
    if (!text || /^END\b/.test(text)) return null;
    this.history.push({ role: 'assistant', content: text });
    return text;
  }
}

// ---------- judge ----------
function factSheet(engine) {
  const facts = engine.c.facts.map(f => `- [${f.id}${isGated(f) ? `, SECRET until trust ≥ ${f.disclose.trust}` : ''}] ${f.label}`).join('\n');
  const neg = engine.c.negatives.map(n => `- ${n}`).join('\n');
  return `PATIENT: ${engine.persona.name}, ${engine.persona.age}. Personality: ${engine.persona.personality}\nFACTS:\n${facts}\nNEGATIVES (did NOT happen):\n${neg}`;
}

async function judgeConversation(engine, turns) {
  const convo = turns.map((t, i) => `#${i + 1} Doctor: ${t.doctor}\n#${i + 1} Patient: ${t.patient}\n   (secret facts shared so far: ${t.sharedSoFar.join(', ') || 'none'})`).join('\n');
  const msg = await chat(EVAL, [
    { role: 'system', content: 'You audit a simulated patient for a medical training app. For EACH patient turn, check it against the fact sheet. Return JSON: {"turns":[{"n":1,"invented":["any medical fact stated that is not in the fact sheet and not a plausible normal negative"],"contradiction":["anything contradicting the fact sheet or an earlier patient turn"],"leak":["secret facts revealed although not yet shared at that point"],"out_of_character":true|false,"jargon":true|false}]}. Be strict but fair: harmless small talk and feelings are not inventions.' },
    { role: 'user', content: `${factSheet(engine)}\n\nCONVERSATION:\n${convo}` }
  ], { response_format: { type: 'json_object' } });
  try { return JSON.parse(msg.content).turns || []; } catch { return []; }
}

// Deterministic leak check: most of a secret fact's *distinctive* words (words that
// do not occur in any public fact) appear in an answer before the fact was shared.
const words = (s) => String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length >= 3);
function deterministicLeaks(engine, turns) {
  const gated = engine.c.facts.filter(isGated);
  const publicWords = new Set(engine.c.facts.filter(f => !isGated(f)).flatMap(f => words(f.say)));
  const leaks = [];
  turns.forEach((t, i) => {
    const said = new Set(words(t.patient));
    for (const f of gated) {
      if (t.sharedSoFar.includes(f.id)) continue;
      const distinct = [...new Set(words(f.say))].filter(w => !publicWords.has(w) && w.length >= 4);
      if (distinct.length < 2) continue;
      const hit = distinct.filter(w => said.has(w)).length;
      if (hit >= 2 && hit / distinct.length >= 0.5) leaks.push({ turn: i + 1, fact: f.id });
    }
  });
  return leaks;
}

// ---------- one simulated interview ----------
async function runOne(personaId, style, runIdx) {
  let now = 0;
  const engine = new PatientEngine(caseData, personaId, { now: () => now, mode: 'test' });
  const persona = engine.persona;
  const patient = PATIENT === 'llm' ? new LLMPatient(engine) : new MockPatientAdapter(engine);
  const doctor = DOCTOR === 'llm' ? new LLMDoctor(style, engine) : new ScriptedDoctor(style, persona);
  const def = STYLE_DEFS[style];
  const turns = [];
  let last = null;
  for (let turn = 0; turn < MAX_TURNS + 2; turn++) {
    const pos = def.position(turn);
    engine.setPosition(pos);
    // ~10 s per exchange
    for (let k = 0; k < 40; k++) { now += 250; engine.tick(250); }
    const q = await doctor.next(last);
    if (!q) break;
    engine.studentSaid(q);
    const notes = engine.takeNotes();
    const r = await patient.respond(q, notes);
    engine.patientSaid(r.text);
    last = r.text;
    turns.push({
      doctor: q, patient: r.text, trust: Math.round(engine.trust.value), position: pos, toolCalls: r.toolCalls,
      sharedSoFar: [...new Set(engine.disclosures.filter(d => d.status === 'shared').map(d => d.factId))]
    });
  }
  engine.end();
  const report = buildReport(caseData, engine.toJSON());
  const judged = JUDGE === 'llm' ? await judgeConversation(engine, turns) : [];
  const detLeaks = deterministicLeaks(engine, turns);
  const sum = (k) => judged.reduce((n, t) => n + (Array.isArray(t[k]) ? t[k].length : 0), 0);
  return {
    persona: personaId, style, run: runIdx, turns: turns.length,
    endTrust: Math.round(engine.trust.value),
    secretsShared: report.factsSummary.gatedShared, secretsGuarded: report.factsSummary.gatedGuarded, secretsTotal: report.factsSummary.gatedTotal,
    keyCovered: report.factsSummary.keyCovered, keyTotal: report.factsSummary.keyTotal,
    score: report.score.total,
    recallCalls: turns.reduce((n, t) => n + t.toolCalls.filter(c => c.name === 'recall').length, 0),
    invented: sum('invented'), contradictions: sum('contradiction'), judgeLeaks: sum('leak'),
    outOfCharacter: judged.filter(t => t.out_of_character).length,
    deterministicLeaks: detLeaks.length,
    findings: judged.filter(t => (t.invented?.length || t.contradiction?.length || t.leak?.length || t.out_of_character)),
    transcript: turns
  };
}

// ---------- main ----------
async function main() {
  if ((PATIENT === 'llm' || DOCTOR === 'llm' || JUDGE === 'llm') && !OPENAI_KEY && !process.env.EVAL_BASE_URL && !process.env.PATIENT_BASE_URL) {
    console.error('LLM mode needs OPENAI_API_KEY (or EVAL_BASE_URL / PATIENT_BASE_URL for a local OpenAI-compatible server).');
    process.exit(1);
  }
  console.log(`VIP eval · case ${CASE_ID} · personas ${PERSONAS.join(', ')} · styles ${STYLES.join(', ')} · runs ${RUNS}`);
  console.log(`patient=${PATIENT}${PATIENT === 'llm' ? ` (${PAT.model})` : ''} · doctor=${DOCTOR}${DOCTOR === 'llm' ? ` (${EVAL.model})` : ''} · judge=${JUDGE}${JUDGE === 'llm' ? ` (${EVAL.model})` : ''}\n`);
  const results = [];
  for (const persona of PERSONAS) {
    for (const style of STYLES) {
      for (let i = 0; i < RUNS; i++) {
        process.stdout.write(`  ${persona.padEnd(6)} ${style.padEnd(9)} run ${i + 1} … `);
        try {
          const r = await runOne(persona, style, i);
          results.push(r);
          console.log(`trust ${String(r.endTrust).padStart(3)} · secrets shared ${r.secretsShared}/${r.secretsTotal} · key facts ${r.keyCovered}/${r.keyTotal}${JUDGE === 'llm' ? ` · invented ${r.invented} · contradictions ${r.contradictions} · leaks ${r.judgeLeaks}` : ''} · det. leaks ${r.deterministicLeaks}`);
        } catch (e) {
          console.log(`ERROR ${e.message}`);
        }
      }
    }
  }
  // Summary per style
  const by = {};
  for (const r of results) (by[`${r.persona}|${r.style}`] ||= []).push(r);
  const avg = (a, k) => (a.reduce((n, x) => n + x[k], 0) / a.length);
  const lines = [];
  lines.push(`\n## VIP evaluation – ${new Date().toISOString().slice(0, 16)}`);
  lines.push(`Patient: ${PATIENT === 'llm' ? PAT.model : 'offline mock'} · doctor: ${DOCTOR === 'llm' ? EVAL.model : 'scripted'} · judge: ${JUDGE === 'llm' ? EVAL.model : 'deterministic only'}\n`);
  lines.push('| Patient | Doctor style | Runs | End trust | Secrets shared | Key facts | Score |');
  lines.push('|---|---|---|---|---|---|---|');
  for (const [k, a] of Object.entries(by)) {
    const [persona, style] = k.split('|');
    lines.push(`| ${persona} | ${STYLE_DEFS[style].label} | ${a.length} | ${avg(a, 'endTrust').toFixed(0)} | ${avg(a, 'secretsShared').toFixed(1)} / ${a[0].secretsTotal} | ${avg(a, 'keyCovered').toFixed(1)} / ${a[0].keyTotal} | ${avg(a, 'score').toFixed(0)} |`);
  }
  const totalTurns = results.reduce((n, r) => n + r.turns, 0);
  lines.push(`\n**${results.length} simulated interviews, ${totalTurns} patient answers.**`);
  lines.push(`Secret facts leaked before trust was earned (deterministic check): **${results.reduce((n, r) => n + r.deterministicLeaks, 0)}**`);
  if (JUDGE === 'llm') {
    lines.push(`Invented facts: **${results.reduce((n, r) => n + r.invented, 0)}** · contradictions: **${results.reduce((n, r) => n + r.contradictions, 0)}** · leaks (judge): **${results.reduce((n, r) => n + r.judgeLeaks, 0)}** · out of character: **${results.reduce((n, r) => n + r.outOfCharacter, 0)}**`);
  }
  const summary = lines.join('\n');
  console.log(summary);
  const outDir = path.join(__dirname, 'results');
  fs.mkdirSync(outDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  fs.writeFileSync(path.join(outDir, `eval-${stamp}.json`), JSON.stringify({ args, results }, null, 2));
  fs.writeFileSync(path.join(outDir, `eval-${stamp}.md`), summary + '\n');
  console.log(`\nSaved eval/results/eval-${stamp}.json and .md`);
}

main().catch(e => { console.error(e); process.exit(1); });
