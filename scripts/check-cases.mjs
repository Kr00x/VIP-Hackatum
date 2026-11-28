#!/usr/bin/env node
// Validates every case file in /cases (or the files given as arguments).
//   npm run check            node scripts/check-cases.mjs cases/my-case.json
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PatientEngine, resolveCase, isGated, EXAM_ACTIONS } from '../shared/engine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CASES = path.resolve(__dirname, '../cases');
const VOICES = ['alloy', 'ash', 'ballad', 'coral', 'echo', 'sage', 'shimmer', 'verse', 'marin', 'cedar'];
const BEHAVIOURS = ['look_away', 'pause', 'shrug', 'quieter', 'fidget', 'teary', 'tense'];

export function checkCase(c) {
  const errors = [];
  const warnings = [];
  const err = (m) => errors.push(m);
  const warn = (m) => warnings.push(m);
  for (const k of ['id', 'title', 'specialty', 'scenario_card', 'topics', 'facts', 'personas']) if (!c[k]) err(`missing "${k}"`);
  if (c.id && !/^[a-z0-9_-]+$/.test(c.id)) err('id must be lowercase letters, digits, - or _');
  if (!Array.isArray(c.facts) || !c.facts.length) return { errors: [...errors, 'no facts'], warnings };
  if (!Array.isArray(c.personas) || !c.personas.length) return { errors: [...errors, 'no personas'], warnings };
  const ids = new Set();
  for (const f of c.facts) {
    if (!f.id) err('fact without id');
    if (ids.has(f.id)) err(`duplicate fact id ${f.id}`);
    ids.add(f.id);
  }
  if (!c.facts.some(f => f.disclose === 'volunteer')) warn('no fact with disclose "volunteer" (the presenting complaint)');
  for (const p of c.personas) {
    const where = `persona ${p.id}`;
    for (const k of ['id', 'name', 'age', 'sex', 'personality', 'speech_style']) if (p[k] === undefined) err(`${where}: missing "${k}"`);
    if (p.voice && !VOICES.includes(p.voice)) warn(`${where}: voice "${p.voice}" is not a known Realtime voice`);
    if (!p.avatar?.url) warn(`${where}: no avatar.url (defaults to gerd.glb)`);
    else if (!fs.existsSync(path.resolve(__dirname, '../public', p.avatar.url.replace(/^\//, '')))) err(`${where}: avatar file ${p.avatar.url} not found in public/`);
    let r;
    try { r = resolveCase(c, p.id); } catch (e) { err(`${where}: ${e.message}`); continue; }
    for (const f of r.facts) {
      const fw = `${where} / fact ${f.id}`;
      for (const k of ['topic', 'label', 'say', 'category']) if (!f[k]) err(`${fw}: missing "${k}"`);
      if (f.topic && !c.topics[f.topic]) err(`${fw}: topic "${f.topic}" not defined in topics`);
      const okDisclose = f.disclose === 'volunteer' || f.disclose === 'on_ask' || isGated(f);
      if (!okDisclose) err(`${fw}: disclose must be "volunteer", "on_ask" or {"trust": N}`);
      if (isGated(f)) {
        if (f.disclose.trust < 0 || f.disclose.trust > 100) err(`${fw}: trust threshold must be 0–100`);
        if (!f.guarded) err(`${fw}: gated fact needs a "guarded" answer`);
        if (!f.cue) warn(`${fw}: gated fact has no cue (the student gets nothing to pick up)`);
        if (f.cue && !BEHAVIOURS.includes(f.cue.behaviour)) warn(`${fw}: cue behaviour "${f.cue.behaviour}" unknown (${BEHAVIOURS.join(', ')})`);
      }
      if (!f.keywords?.length && f.disclose !== 'volunteer') warn(`${fw}: no keywords (offline mode and coverage heuristics need them)`);
      if (/\{\w+\}/.test(f.say || '')) err(`${fw}: unresolved template variable in "say"`);
    }
    const topics = new Set(r.facts.map(f => f.topic));
    for (const t of topics) {
      const fs_ = r.facts.filter(f => f.topic === t);
      if (fs_.some(isGated) && fs_.some(f => !isGated(f))) warn(`${where}: topic "${t}" mixes gated and public facts – the public ones are only reachable via recall`);
    }
    for (const a of Object.keys(r.exam || {})) if (!EXAM_ACTIONS.includes(a)) warn(`${where}: exam action "${a}" is not supported (${EXAM_ACTIONS.join(', ')})`);
    try {
      const e = new PatientEngine(c, p.id);
      const prompt = e.systemPrompt();
      for (const f of r.facts.filter(isGated)) {
        if (prompt.includes(f.say)) err(`${where}: secret fact ${f.id} leaks into the prompt`);
      }
      if (prompt.length > 16000) warn(`${where}: prompt is long (${prompt.length} chars) – latency/cost`);
    } catch (e) { err(`${where}: engine error ${e.message}`); }
  }
  return { errors, warnings };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const files = process.argv.slice(2).length ? process.argv.slice(2) : fs.readdirSync(CASES).filter(f => f.endsWith('.json')).map(f => path.join(CASES, f));
  let bad = 0;
  for (const file of files) {
    const c = JSON.parse(fs.readFileSync(file, 'utf8'));
    const { errors, warnings } = checkCase(c);
    console.log(`${errors.length ? '✗' : '✓'} ${path.basename(file)} – ${c.title || '?'} (${c.personas?.length || 0} personas, ${c.facts?.length || 0} facts)`);
    for (const e of errors) console.log(`    error: ${e}`);
    for (const w of warnings) console.log(`    warn:  ${w}`);
    if (errors.length) bad++;
  }
  process.exit(bad ? 1 : 0);
}
