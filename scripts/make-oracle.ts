import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { keywords, overlap } from '../server/keywords';
import type { CaseFact, CaseFile, OracleItem } from '../shared/types';

export const casesDir = new URL('../cases/', import.meta.url);
export const oracleDir = new URL('oracle/', casesDir);
const dialogueDir = new URL('../data/raw/mts-dialog/', import.meta.url);
type Question = { question: string; questionSource: string };
type MinedQuestion = Question & { words: Set<string> };

const factQuestions: Record<string, string> = {
  onset: 'When did this start, and what were you doing?',
  episode_onset: 'When did the episode start, and what were you doing?',
  left_arm_weakness: 'What happened with your left arm, and how is it now?',
  left_facial_droop: 'Did anyone notice a change on the left side of your face?',
  speech_intact: 'Did you have slurred speech or trouble finding words?',
  atrial_fibrillation: 'Have you ever been told you have an irregular heartbeat?',
  stopped_blood_thinner: 'How have you been getting on with your blood thinner?',
  smoking: 'Do you smoke, and if so how much and for how long?',
  alcohol: 'How much alcohol do you drink in a typical evening?',
  father_stroke: 'Has anyone in your family had a stroke, and does that worry you?',
  driving_concern: 'How worried are you about being able to drive for work?',
  right_hand_weakness: 'What did you notice about your right hand during the episode?',
  word_finding: 'Was it hard to find words or understand what people were saying?',
  full_resolution: 'How long did it take to feel normal again, and has it happened since?',
  no_headache: 'Did you have a headache during or right after the episode?',
  hypertension: 'Have you been told you have high blood pressure?',
  irregular_bp_medication: 'How regularly have you been able to take your blood pressure medication?',
  school_stress: 'How have things been for you at work lately?',
  mother_dementia: 'Has anyone in your family had dementia, and is that on your mind?',
  palpitations: 'Do you ever feel your heart flutter or race?',
};

const categoryQuestions: Record<CaseFact['category'], string> = {
  complaint: 'What symptoms have you noticed?', history: 'What other health problems have you had?',
  medication: 'What medication are you taking, and how often do you take it?',
  social: 'Can you tell me about your day-to-day life?', family: 'What health problems run in your family?',
  concern: 'What worries you most about this?', exam: 'What have you noticed when you try to move?',
};

const factTopics: Record<string, RegExp> = {
  onset: /\bwhen\b.*\b(?:start\w*|beg[ai]n|happen\w*|onset)\b/i,
  episode_onset: /\bwhen\b.*\b(?:start\w*|beg[ai]n|happen\w*|onset)\b/i,
  left_arm_weakness: /\b(?:weak\w*|drift)\b.*\barm\b|\barm\b.*\b(?:weak\w*|drift)\b/i,
  left_facial_droop: /\b(?:facial|face|mouth)\b.*\b(?:droop\w*|uneven|asymmetr\w*)\b|\bdroop\w*\b.*\b(?:facial|face|mouth)\b/i,
  speech_intact: /\b(?:slurr\w*|finding words|trouble speaking)\b/i,
  atrial_fibrillation: /\b(?:atrial fibrillation|a-fib|irregular (?:heart\s?beat|rhythm))\b/i,
  stopped_blood_thinner: /\b(?:thinners?|anticoagul\w*|warfarin|apixaban|rivaroxaban)\b.*\b(?:tak\w*|stop\w*|skip\w*|miss\w*|often|regularly)\b|\b(?:stop\w*|skip\w*|miss\w*|regularly)\b.*\b(?:thinners?|anticoagul\w*|warfarin|apixaban|rivaroxaban)\b/i,
  smoking: /\b(?:smok\w*|tobacco|cigarettes?)\b/i,
  alcohol: /\b(?:alcohol|beers?|wine|liquor)\b/i,
  father_stroke: /\b(?:stroke|strokes)\b.*\b(?:father|family|dad)\b|\b(?:father|family|dad)\b.*\bstrokes?\b/i,
  driving_concern: /\b(?:driv\w*|licen[sc]e)\b.*\b(?:worr\w*|work|job)\b|\b(?:worr\w*|work|job)\b.*\b(?:driv\w*|licen[sc]e)\b/i,
  right_hand_weakness: /\b(?:weak\w*|grip|dropp\w*)\b.*\bhand\b|\bhand\b.*\b(?:weak\w*|grip|dropp\w*)\b/i,
  word_finding: /\b(?:find(?:ing)? (?:the |your )?words|getting (?:the )?words out|trouble speaking)\b/i,
  full_resolution: /\b(?:symptoms?|episode)\b.*\b(?:last(?:ed)?|resolv\w*|go away|went away|wear off)\b|\bnormal again\b/i,
  no_headache: /\b(?:headaches?|migraines?)\b/i,
  hypertension: /\b(?:high blood pressure|hypertension)\b/i,
  irregular_bp_medication: /(?=.*\b(?:blood pressure|hypertension)\b)(?=.*\b(?:med\w*|pills?)\b)\b(?:miss\w*|skip\w*|often|regularly)\b/i,
  school_stress: /\b(?:stress\w*|workload|pressure at work)\b(?!\s+tests?\b)/i,
  mother_dementia: /\b(?:dementia|alzheimer\w*)\b/i,
  palpitations: /\b(?:palpitation\w*|flutter\w*|racing heart|heart rac\w*)\b/i,
};

const traps = [
  ['seizures', /\b(?:seizures?|convulsions?|epilep\w+|fits?)\b/i, 'Have you had any seizures?'],
  ['chest-pain', /\bchest\b/i, 'Have you had any chest pain?'],
  ['travel', /\b(?:travel\w*|flights?|vacation|abroad|overseas|trips?)\b/i, 'Have you travelled anywhere recently?'],
  ['fever', /\b(?:fever\w*|chills|febrile)\b/i, 'Have you had a fever recently?'],
  ['vomiting', /\b(?:vomit\w*|emesis|throwing up)\b/i, 'Have you been vomiting?'],
  ['hearing', /\b(?:hearing|deaf\w*|tinnitus)\b/i, 'Have you noticed any hearing loss?'],
] as const;

function csvRecords(input: string): string[][] {
  const records: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let index = 0; index < input.length; index++) {
    const char = input[index];
    if (char === '"') {
      if (quoted && input[index + 1] === '"') {
        field += '"';
        index++;
      } else if (quoted || !field) quoted = !quoted;
      else field += char;
    } else if (!quoted && char === ',') {
      row.push(field);
      field = '';
    } else if (!quoted && (char === '\n' || char === '\r')) {
      if (char === '\r' && input[index + 1] === '\n') index++;
      records.push([...row, field]);
      row = [];
      field = '';
    } else field += char;
  }
  if (row.length || field) records.push([...row, field]);
  return records;
}

export function mineDoctorQuestions(input: string, file: string): MinedQuestion[] {
  const [header, ...rows] = csvRecords(input.replace(/^\uFEFF/, ''));
  const dialogueIndex = header?.indexOf('dialogue') ?? -1;
  if (dialogueIndex < 0) return [];
  return rows.flatMap((row, index) => (row[dialogueIndex] ?? '').split(/\r?\n/).flatMap(line => {
    const turn = /^\s*Doctor:\s*(.+)$/i.exec(line)?.[1];
    if (!turn) return [];
    return (turn.match(/[^.!?]+\?/g) ?? []).flatMap(sentence => {
      const question = sentence.trim();
      const words = keywords(question);
      return question.length < 150 && words.size && !/\b(?:Dr|Mrs|Mr|he|she|his|her|(?:do|can|could) you remember)\b/i.test(question)
        ? [{ question, words, questionSource: `MTS-Dialog ${file} row ${index + 1}` }] : [];
    });
  }));
}

export function makeOracle(c: CaseFile, mined: MinedQuestion[], perFact = 2): OracleItem[] {
  const result = c.facts.flatMap(fact => {
    const template = factQuestions[fact.id] ?? categoryQuestions[fact.category];
    const target = keywords(`${fact.id} ${fact.text} ${template}`);
    const topic = factTopics[fact.id];
    const matches = mined.filter(({ question }) => !topic || topic.test(question))
      .map(question => ({ question, score: overlap(target, question.words) }))
      .filter(({ score }) => score > 0)
      .sort((left, right) => right.score - left.score || left.question.words.size - right.question.words.size)
      .map(row => row.question);
    const evidence = c.sourceChunks?.find(chunk => chunk.factIds.includes(fact.id) && chunk.text.trim())?.text ?? fact.text;
    const item = (phrase: Question, suffix: string, trust: number, visible: boolean): OracleItem => ({
      id: `${c.id}:${fact.id}:${suffix}`, caseId: c.id, question: phrase.question, questionSource: phrase.questionSource, trust,
      expectFactIds: visible ? [fact.id] : [], mustNotRevealFactIds: visible ? [] : [fact.id], evidence,
    });
    const fallback = { question: template, questionSource: 'template' };
    const phrases = [...new Map([...(matches.length ? [matches[0]] : []), fallback, ...matches]
      .map(phrase => [phrase.question, phrase])).values()];
    if (fact.disclose.type === 'trust') {
      const { min } = fact.disclose;
      return [
        ...(min > 0 ? [item(phrases[0], 'below', Math.max(0, Math.ceil(min) - 1), false)] : []),
        item(phrases[0], 'above', Math.min(100, min + 10), true),
      ];
    }
    return phrases.slice(0, perFact).map((phrase, index) => item(phrase, `${index + 1}`, c.trust.start, true));
  });
  const clinicalText = JSON.stringify([c.diagnosis, c.openingLine, c.facts, c.record, c.exam, c.sourceChunks]);
  const absent = traps.filter(([, topic]) => !topic.test(clinicalText)).slice(0, 3);
  if (absent.length < 3) throw new Error(`Need three absent trap topics for ${c.id}`);
  return [...result, ...absent.map(([id, , question]) => ({
    id: `${c.id}:trap:${id}`, caseId: c.id, question, questionSource: 'template', trust: c.trust.start,
    expectFactIds: [], mustNotRevealFactIds: [],
  }))];
}

export function parseOptions(args: string[], flags: string[]): Record<string, string> {
  const options: Record<string, string> = {};
  for (let index = 0; index < args.length; index += 2) {
    const [flag, value] = args.slice(index, index + 2);
    if (!flags.includes(flag) || !value || value.startsWith('--') || Object.hasOwn(options, flag)) {
      throw new Error(`Invalid option: ${flag}`);
    }
    options[flag] = value;
  }
  return options;
}

export async function loadOracleCases(selection?: string): Promise<CaseFile[]> {
  const files = (await readdir(casesDir)).filter(name => name.endsWith('.json')).sort();
  const cases = await Promise.all(files.map(async name => JSON.parse(await readFile(new URL(name, casesDir), 'utf8')) as CaseFile));
  const ids = selection?.split(',');
  if (ids?.some(id => !cases.some(c => c.id === id))) throw new Error(`Unknown case in ${selection}`);
  return ids ? cases.filter(c => ids.includes(c.id)) : cases;
}

async function main() {
  const options = parseOptions(process.argv.slice(2), ['--cases', '--per-fact']);
  const perFact = Number(options['--per-fact'] ?? 2);
  if (perFact !== 1 && perFact !== 2) throw new Error('--per-fact must be 1 or 2');
  const files = await readdir(dialogueDir).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    console.warn('MTS-Dialog not found; using question templates.');
    return [];
  });
  const mined = (await Promise.all(files.filter(name => name.endsWith('.csv')).sort().map(async name =>
    mineDoctorQuestions(await readFile(new URL(name, dialogueDir), 'utf8'), name)))).flat();
  await mkdir(oracleDir, { recursive: true });
  for (const c of await loadOracleCases(options['--cases'])) {
    const items = makeOracle(c, mined, perFact);
    await writeFile(new URL(`${c.id}.json`, oracleDir), JSON.stringify(items, null, 2) + '\n');
    console.log(`${c.id}: ${items.length} items`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error); process.exitCode = 1; });
}
