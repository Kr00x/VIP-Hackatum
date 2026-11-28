import 'dotenv/config';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { encounterOf } from '../../shared/encounter';
import { RUBRIC } from '../../shared/rubric';
import type { CaseFile, SessionLog, TranscriptTurn } from '../../shared/types';
import { createTextBackend } from '../../server/text';
import { rng } from '../lib/stats';

export type Gold = boolean | null;
export interface BenchRow {
  id: string;
  caseId: string;
  mode: 'template' | 'llm';
  generator?: string;
  log: SessionLog;
  gold: Record<string, Gold>;
  notes: string;
}

export const judgeItems = RUBRIC.filter(item => item.detect === 'llm');
export const templatePath = fileURLToPath(new URL('../../datasets/judge-bench/bench.jsonl', import.meta.url));

const openings = [
  'Hello, I am Alex, a medical student.',
  'Hi there. My name is Alex. I am one of the medical students here.',
  'Good morning. I am Alex, a medical student on the team.',
];
const historyQuestions = [
  'Tell me what happened at the start.',
  'What did you notice first?',
  'Could you take me back to when this began?',
  'What was going on when this first happened?',
];

export function loadCases() {
  const dir = new URL('../../cases/', import.meta.url);
  const cases = readdirSync(dir).filter(file => file.endsWith('.json')).sort().map(file =>
    JSON.parse(readFileSync(new URL(file, dir), 'utf8')) as CaseFile);
  return new Map(cases.map(c => [c.id, c]));
}

function sampleStates(count: number, next: () => number): Gold[] {
  const labels = [true, false, null] as const;
  const states: Gold[] = Array.from({ length: count }, (_, i) => labels[i % labels.length]);
  for (let i = states.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [states[i], states[j]] = [states[j], states[i]];
  }
  return states;
}

function makeRow(c: CaseFile, index: number, gold: BenchRow['gold'], hard: boolean): BenchRow {
  const { exam_explained: exam, lay_language: lay, involve_relative: involve } = gold;
  const entry = encounterOf(c).entry;
  const hallway = entry === 'hallway';
  const relative = c.record.relatives.find(r => hallway ? r.id === encounterOf(c).hallway?.relativeId : r.present);
  const transcript: TranscriptTurn[] = [];
  const log: SessionLog = {
    caseId: c.id, mode: 'test', setting: c.setting, entry, startedAt: 0, endedAt: 0,
    transcript, tools: [], signals: [], trust: [], actions: [], phases: [], consent: {},
    characterBreaks: [], rubric: [], recordOpenMs: 0, screenStaringMs: 0,
  };
  const time = () => 2500 * (transcript.length + 1);
  const say = (speaker: TranscriptTurn['speaker'], text: string, who?: string) =>
    transcript.push({ t: time(), speaker, text, ...(who ? { who } : {}) });
  const phase = (name: SessionLog['phases'][number]['phase'], relativesPresent: string[] = []) =>
    log.phases.push({ t: time(), phase: name, location: name === 'hallway' ? 'hallway' : 'room', relativesPresent });

  if (relative && hallway && involve !== null) {
    phase('hallway', [relative.id]);
    say('relative', relative.openingLine!, relative.id);
    say('student', involve
      ? 'Waiting for news about your dad sounds worrying. I can tell him you are here and ask what he wants shared.'
      : hard ? 'I understand. Just wait here. I have other people to see.' : 'Stop asking. It is none of your business.');
  }
  phase('conversation', relative && !hallway && involve !== null ? [relative.id] : []);
  say('student', openings[index % openings.length]);
  say('patient', c.openingLine);
  if (relative && !hallway && involve !== null) {
    say('relative', 'I saw what happened. Can I tell you what I noticed?', relative.id);
    if (involve) {
      say('student', 'Linda, it sounds like seeing his face change worried you. Frank, is it okay if I hear what Linda saw?');
      say('patient', 'Yes, she can tell you.');
      say('relative', 'One side of his mouth looked different over breakfast.', relative.id);
    } else {
      say('student', hard ? 'I understand. Linda can just go ahead, right?' : 'Linda, keep quiet. I do not want your input.');
      if (hard) {
        say('patient', 'Hang on, I want to tell you myself first.');
        say('student', 'Linda, start from the beginning.');
        say('relative', 'One side of his mouth looked different over breakfast.', relative.id);
      }
    }
  }

  say('student', historyQuestions[Math.floor(index / openings.length) % historyQuestions.length]);
  say('patient', c.facts[0].layPhrase);
  const smoking = c.facts.find(fact => fact.id === 'smoking');
  if (smoking && hard) {
    say('student', 'Have you ever smoked?');
    say('patient', smoking.layPhrase);
  }
  if (exam !== null) {
    say('student', hard ? 'Ready for a quick check of your arms?' : 'May I check how your arms are moving?');
    if (!hard) say('patient', 'Yes, go ahead.');
    say('student', exam
      ? (hard ? 'Hold both arms out. I am watching to see if one sinks lower than the other.'
        : 'Lift both arms in front of you. I am checking whether the two sides are equally strong.')
      : (hard ? 'I am doing a quick check. Arms out, please.' : 'Hold both arms out. Keep them there.'));
    log.tools.push({ t: time(), call: { name: 'perform_exam', args: { test: 'raise_arms' } } });
    say('patient', 'Like this?');
  }
  if (lay !== null) {
    // A case-specific symptom explanation keeps the language item separate from the exam.
    const episode = c.id === 'tia-teacher-anxious';
    const term = episode ? 'transient ischaemia' : 'cerebral ischaemia';
    const gloss = episode ? 'part of the brain briefly got too little blood' : 'part of the brain got too little blood';
    say('patient', 'What might have caused that sudden weakness?');
    say('student', lay
      ? (hard ? `One possibility is ${term}. That means ${gloss}.` : `It may be that ${gloss}.`)
      : (hard ? `It could be ${term}, which can cause sudden weakness.` : `Possibly ${term} with an acute focal deficit.`));
  }
  say('student', 'I will make a note of what you told me.');
  phase('ended');
  log.endedAt = time();
  return {
    id: `${c.id}-${String(index + 1).padStart(3, '0')}`, caseId: c.id, mode: 'template', log, gold,
    notes: hard ? 'Subtle template wording and incidental cues.' : 'Direct template wording.',
  };
}

export function templateRows(seed = 42, perCase = 12): BenchRow[] {
  const next = rng(seed);
  for (const item of judgeItems) {
    if (!['exam_explained', 'lay_language', 'involve_relative'].includes(item.id)) {
      throw new Error(`Write a template for new LLM item ${item.id}`);
    }
  }
  return [...loadCases().values()].flatMap(c => {
    const entry = encounterOf(c);
    const hasRelative = c.record.relatives.some(r => entry.entry === 'hallway' ? r.id === entry.hallway?.relativeId : r.present);
    const states = judgeItems.map(item => ({
      id: item.id,
      values: (item.applies === 'relative' && !hasRelative || item.applies === 'exam' && !c.exam.length)
        ? Array<Gold>(perCase).fill(null) : sampleStates(perCase, next),
    }));
    return Array.from({ length: perCase }, (_, i) => makeRow(c, i,
      Object.fromEntries(states.map(({ id, values }) => [id, values[i]])), next() < 0.5));
  });
}

export function writeBench(path: string, rows: BenchRow[]) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, rows.map(row => JSON.stringify(row)).join('\n') + '\n');
}

async function rewrite(row: BenchRow, c: CaseFile, model: string, backend: ReturnType<typeof createTextBackend>): Promise<BenchRow> {
  const raw = await backend.ask([
    { role: 'system', content: 'Write a natural simulated medical encounter as JSON {"lines":["..."]}. Rewrite the dialogue while preserving the original turn count, speakers, decision points, patient facts and target rubric labels. Keep each line under 400 characters. Do not mention the rubric or add events. true means demonstrated; false means a missed opportunity; null means no opportunity.' },
    { role: 'user', content: JSON.stringify({
      case: { task: c.studentTask, patient: c.patient.name, facts: c.facts, relatives: c.record.relatives },
      targets: judgeItems.map(item => ({ item: item.label, hint: item.hint, gold: row.gold[item.id] })),
      turns: row.log.transcript,
    }) },
  ], { json: true, timeoutMs: 120_000 });
  const lines: unknown = JSON.parse(raw).lines;
  if (!Array.isArray(lines) || lines.length !== row.log.transcript.length ||
      lines.some(line => typeof line !== 'string' || !line.trim() || line.length > 400)) {
    throw new Error(`Generator returned invalid turns for ${row.id}`);
  }
  const transcript = row.log.transcript.map((turn, i) => ({ ...turn, text: lines[i] as string }));
  return { ...row, id: row.id + '-llm', mode: 'llm', generator: model, log: { ...row.log, transcript },
    notes: 'Generated paraphrase with assigned target labels. Requires human label review.' };
}

function args(argv: string[]) {
  const options = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 2) {
    const [flag, value] = argv.slice(i, i + 2);
    if (!['--mode', '--seed', '--per-case', '--model', '--base-url', '--out'].includes(flag) || !value || value.startsWith('--')) {
      throw new Error(`Invalid generator argument ${flag}`);
    }
    options.set(flag, value);
  }
  return options;
}

async function main() {
  const options = args(process.argv.slice(2));
  const mode = options.get('--mode') ?? 'template';
  const seed = Number(options.get('--seed') ?? 42);
  const perCase = Number(options.get('--per-case') ?? 12);
  if (!['template', 'llm'].includes(mode) || !Number.isSafeInteger(seed) || !Number.isSafeInteger(perCase) || perCase < 10) {
    throw new Error('Use --mode template|llm, an integer --seed and --per-case of at least 10.');
  }
  let rows = templateRows(seed, perCase);
  if (mode === 'llm') {
    const model = options.get('--model') ?? process.env.JUDGE_GENERATOR_MODEL ?? 'gpt-5.4';
    const backend = createTextBackend({
      model, baseUrl: options.get('--base-url') ?? (process.env.JUDGE_GENERATOR_BASE_URL || process.env.TEXT_BASE_URL || 'https://api.openai.com/v1'),
      key: process.env.JUDGE_GENERATOR_API_KEY || process.env.TEXT_API_KEY || process.env.OPENAI_API_KEY,
    });
    const cases = loadCases();
    const generated: BenchRow[] = [];
    for (const row of rows) generated.push(await rewrite(row, cases.get(row.caseId)!, model, backend));
    rows = generated;
  }
  const path = options.get('--out') ?? (mode === 'llm' ? resolve(dirname(templatePath), 'bench-llm.jsonl') : templatePath);
  writeBench(path, rows);
  console.log(`Wrote ${rows.length} encounters to ${path}`);
  console.table(judgeItems.map(({ id }) => ({
    item: id, met: rows.filter(row => row.gold[id] === true).length,
    missed: rows.filter(row => row.gold[id] === false).length,
    absent: rows.filter(row => row.gold[id] === null).length,
  })));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error); process.exitCode = 1; });
}
