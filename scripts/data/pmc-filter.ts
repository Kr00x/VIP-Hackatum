import { createReadStream, createWriteStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

export const pmcDir = new URL('../../data/raw/pmc-patients/', import.meta.url);
export const filteredPmcPath = fileURLToPath(new URL('neuro-stroke.jsonl', pmcDir));

export interface PmcReport {
  patient_uid: string;
  pmid: string;
  title: string;
  age: number;
  gender: string;
  text: string;
}

export function isMain(url: string): boolean {
  return Boolean(process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === url);
}

export async function* fileLines(path: string): AsyncGenerator<string> {
  const input = createReadStream(path, { encoding: 'utf8' });
  const lines = createInterface({ input, crlfDelay: Infinity });
  let failure: Error | undefined;
  lines.on('error', (error: Error) => { failure = error; lines.close(); });
  try {
    yield* lines;
    if (failure) throw failure;
  } finally {
    lines.close();
    input.destroy();
  }
}

export async function* parseCsv(lines: Iterable<string> | AsyncIterable<string>): AsyncGenerator<string[]> {
  let fields: string[] = [];
  let field = '';
  let state: 'plain' | 'quoted' | 'closed' = 'plain';
  let lineNumber = 0;

  for await (let line of lines) {
    if (++lineNumber === 1) line = line.replace(/^\uFEFF/, '');
    if (state === 'quoted') field += '\n';
    else if (!line) continue;

    for (let index = 0; index < line.length; index++) {
      const char = line[index];
      if (state === 'quoted') {
        if (char !== '"') field += char;
        else if (line[index + 1] === '"') { field += '"'; index++; }
        else state = 'closed';
      } else if (char === ',') {
        fields.push(field);
        field = '';
        state = 'plain';
      } else if (state === 'closed' || (char === '"' && field)) {
        throw new Error(`Malformed CSV quoting on line ${lineNumber}.`);
      } else if (char === '"') state = 'quoted';
      else field += char;
    }

    if (state !== 'quoted') {
      yield [...fields, field];
      fields = [];
      field = '';
      state = 'plain';
    }
  }
  if (state === 'quoted') throw new Error('Unterminated quoted CSV field.');
}

function adultAge(raw: string): number | undefined {
  const ages = Array.from(raw.matchAll(/\[\s*(\d+(?:\.\d+)?)\s*,\s*['"](\w+)['"]\s*\]/g), ([, number, unit]) => {
    if (/^years?$/i.test(unit)) return Number(number);
    if (/^months?$/i.test(unit)) return Number(number) / 12;
    return NaN;
  });
  return ages.length > 0 && ages.every(age => Number.isFinite(age) && age >= 18) ? ages[0] : undefined;
}

function isStrokeOrTia(title: string, text: string): boolean {
  const evidence = `${title}\n${text}`;
  const ischemic = /\b(?:isch(?:ae|e)mic (?:[\w-]+ ){0,2}stroke|transient isch(?:ae|e)mic attacks?|TIAs?|cerebral infarct(?:s|ions?)?)\b/i;
  const other = /\b(?:h(?:ae|e)morrhag\w*|h(?:ae|e)matoma\w*|aneurysm\w*|heat\s*stroke|stroke mimics?)\b/i;
  if (other.test(title) && !ischemic.test(title)) return false;
  if (ischemic.test(evidence)) return true;
  if (other.test(evidence)) return false;
  if (/\bstrokes?\b/i.test(evidence)) return true;
  const focalSigns = [/\bhemiparesis\b/i, /\baphasia\b/i, /\bfacial droop\b/i];
  return /\b(?:acute|sudden|transient)\b/i.test(evidence) && focalSigns.filter(sign => sign.test(evidence)).length >= 2;
}

export async function filterPmc(input: string, output: string) {
  const inputFile = await stat(input, { bigint: true });
  const outputFile = await stat(output, { bigint: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (outputFile && inputFile.dev === outputFile.dev && inputFile.ino === outputFile.ino) {
    throw new Error('Input CSV and output JSONL must be different files.');
  }
  let rowsRead = 0;
  let kept = 0;
  const sampleTitles: string[] = [];

  async function* filteredRows() {
    const columns = ['patient_uid', 'PMID', 'title', 'age', 'gender', 'patient'];
    let header: string[] | undefined;
    let positions: number[] = [];
    for await (const row of parseCsv(fileLines(input))) {
      if (!header) {
        header = row;
        positions = columns.map(column => row.indexOf(column));
        if (positions.includes(-1)) throw new Error(`Expected CSV columns: ${columns.join(', ')}`);
        continue;
      }
      rowsRead++;
      if (row.length !== header.length) throw new Error(`CSV data row ${rowsRead} has the wrong number of fields.`);
      const [patient_uid, pmid, title, rawAge, gender, text] = positions.map(index => row[index].trim());
      const age = adultAge(rawAge);
      if (!patient_uid || !/^\d+$/.test(pmid) || !title || age === undefined || text.length < 600 || text.length > 6000 || !isStrokeOrTia(title, text)) continue;
      kept++;
      if (sampleTitles.length < 5) sampleTitles.push(title);
      const report: PmcReport = { patient_uid, pmid, title, age, gender, text };
      yield `${JSON.stringify(report)}\n`;
    }
    if (!header) throw new Error('Missing CSV header.');
  }

  await pipeline(filteredRows(), createWriteStream(output));
  return { rowsRead, kept, sampleTitles };
}

async function main() {
  const { values } = parseArgs({ options: { in: { type: 'string' }, out: { type: 'string' } } });
  const result = await filterPmc(values.in ?? fileURLToPath(new URL('PMC-Patients.csv', pmcDir)), values.out ?? filteredPmcPath);
  console.log(`Rows read: ${result.rowsRead}; kept: ${result.kept}`);
  for (const title of result.sampleTitles) console.log(`- ${title}`);
}

if (isMain(import.meta.url)) main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
