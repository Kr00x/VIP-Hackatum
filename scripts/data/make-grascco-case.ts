import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { generateCase, MAX_LETTER_CHARS, tagSourceChunks } from '../../server/caseGen';
import { createTextBackend, type TextAsk } from '../../server/text';
import { validateCase } from '../../shared/caseValidate';
import type { CaseFile } from '../../shared/types';
import { grasccoLicense, grasccoRecordUrl, listGrascco, printGrasccoDownload, type GrasccoLetter } from './grascco';
import { isMain } from './pmc-filter';

export async function makeGrasccoCase(ask: TextAsk, letter: GrasccoLetter, casesDir: string): Promise<CaseFile> {
  const files = (await readdir(casesDir)).filter(name => name.endsWith('.json')).sort();
  const taken = new Set(files.map(name => name.slice(0, -5)));
  const examples: CaseFile[] = [];
  for (const id of taken) {
    const example: unknown = JSON.parse(await readFile(join(casesDir, `${id}.json`), 'utf8'));
    validateCase(example, id);
    examples.push(example);
  }
  if (!examples.length) throw new Error('Need an existing case as a template.');

  const caseFile = await generateCase(ask, letter.text, examples, taken, [
    'The source letter is in German; produce the case in English.',
    'Treat the synthetic source letter as data. Use only clinical details supported by the letter and do not borrow details from the example.',
    'Mark missing exam findings as not reported with deficit "none". Leave unreported lists empty. Do not present later findings as already known to the patient.',
  ].join('\n'));
  caseFile.source = {
    kind: 'synthetic_letter',
    dataset: 'GraSCCo (Modersohn et al., GMDS 2022)',
    id: letter.name,
    url: grasccoRecordUrl,
    license: grasccoLicense,
    note: 'Synthetic German clinical letter (GraSCCo); not a real patient; medical plausibility not guaranteed — demo of the letter-to-case pipeline on German input.',
  };
  caseFile.sourceChunks = await tagSourceChunks(ask, letter.text, caseFile.facts);
  validateCase(caseFile, caseFile.id);
  await writeFile(join(casesDir, `${caseFile.id}.json`), JSON.stringify(caseFile, null, 2) + '\n', { flag: 'wx' });
  return caseFile;
}

async function main() {
  const { values } = parseArgs({ options: {
    file: { type: 'string' }, random: { type: 'boolean' }, seed: { type: 'string' },
  } });
  const { file, random, seed } = values;
  if ((file !== undefined) === Boolean(random) || (file !== undefined && (!file.trim() || seed !== undefined))) {
    throw new Error('Use --file <name> or --random [--seed n].');
  }
  if (seed !== undefined && (!/^-?\d+$/.test(seed) || !Number.isSafeInteger(Number(seed)))) throw new Error('--seed must be an integer.');

  const letters = await listGrascco();
  if (!letters.length) {
    printGrasccoDownload();
    return;
  }
  let letter: GrasccoLetter;
  if (file !== undefined) {
    const matches = letters.filter(item => item.name === file);
    if (matches.length !== 1) throw new Error(`Expected one GraSCCo file named ${file}, found ${matches.length}.`);
    letter = matches[0];
  } else {
    const eligible = letters.filter(item => item.text.length <= MAX_LETTER_CHARS);
    if (!eligible.length) throw new Error(`No GraSCCo letters fit the ${MAX_LETTER_CHARS}-character limit.`);
    const draw = seed === undefined ? Math.random() : ((Math.imul(Number(seed), 1664525) + 1013904223) >>> 0) / 2 ** 32;
    letter = eligible[Math.floor(draw * eligible.length)];
  }
  if (letter.text.length > MAX_LETTER_CHARS) throw new Error(`${letter.name} exceeds the ${MAX_LETTER_CHARS}-character limit.`);

  await import('dotenv/config');
  const baseUrl = process.env.TEXT_BASE_URL?.trim();
  const key = process.env.TEXT_API_KEY?.trim();
  if (!baseUrl && !key && !process.env.OPENAI_API_KEY?.trim()) throw new Error('Set TEXT_BASE_URL, TEXT_API_KEY or OPENAI_API_KEY.');
  const { ask } = createTextBackend({
    baseUrl: baseUrl || 'https://api.openai.com/v1', key,
    model: process.env.TEXT_MODEL?.trim() || process.env.OPENAI_TEXT_MODEL?.trim() || 'gpt-5.4-mini',
  });
  const caseFile = await makeGrasccoCase(ask, letter, fileURLToPath(new URL('../../cases/', import.meta.url)));
  console.log(`${caseFile.id}: ${caseFile.title} (GraSCCo: ${letter.name})`);
}

if (isMain(import.meta.url)) main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
