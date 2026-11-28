import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createTextBackend, type TextAsk } from '../../server/text';
import type { Setting } from '../../shared/types';
import { makePmcCase } from './make-pmc-case';
import { fileLines, filteredPmcPath, isMain, type PmcReport } from './pmc-filter';

const personalities = [
  'anxious and over-explaining',
  'stoic, downplays everything',
  'frightened and quiet',
  'chatty and worried',
  'calm and cooperative',
];

interface SelectionOptions {
  count: number;
  query?: string;
  seed?: number;
}

export async function selectPmcReports(path: string, { count, query, seed }: SelectionOptions): Promise<PmcReport[]> {
  if (!Number.isSafeInteger(count) || count < 1) throw new Error('--count must be a positive integer.');
  const words = query?.toLowerCase().split(/\s+/).filter(Boolean) ?? [];
  const seen = new Set<string>();
  const selected: PmcReport[] = [];
  function random() {
    if (seed === undefined) return Math.random();
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  }

  let lineNumber = 0;
  for await (const line of fileLines(path)) {
    lineNumber++;
    if (!line.trim()) continue;
    const entry = JSON.parse(line) as Partial<PmcReport> | null;
    const pmid = typeof entry?.pmid === 'number' ? String(entry.pmid) : entry?.pmid;
    if (!entry || typeof pmid !== 'string' || !/^\d+$/.test(pmid) || typeof entry.title !== 'string' || !entry.title.trim()
      || typeof entry.text !== 'string' || !entry.text.trim()) {
      throw new Error(`Invalid PMC report on JSONL line ${lineNumber}.`);
    }
    const searchable = `${entry.title}\n${entry.text}`.toLowerCase();
    if (seen.has(pmid) || !words.every(word => searchable.includes(word))) continue;
    seen.add(pmid);
    const report = { ...entry, pmid } as PmcReport;
    if (selected.length < count) {
      selected.push(report);
    } else {
      const index = Math.floor(random() * seen.size);
      if (index < count) selected[index] = report;
    }
  }
  if (selected.length < count) throw new Error(`Requested ${count} reports, but only ${seen.size} distinct PMIDs matched.`);
  for (let i = selected.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [selected[i], selected[j]] = [selected[j], selected[i]];
  }
  return selected;
}

interface BatchRow {
  id: string;
  PMID: string;
  title: string;
  personality: string;
  status: 'ok' | 'failed';
  error?: string;
}

export async function makePmcCases(ask: TextAsk, reports: PmcReport[], casesDir: string,
  options: { personality?: string; setting?: Setting } = {}): Promise<BatchRow[]> {
  const rows: BatchRow[] = [];
  for (const [index, report] of reports.entries()) {
    const personality = options.personality?.trim() || personalities[index % personalities.length];
    const details = { PMID: report.pmid, title: report.title, personality };
    try {
      const caseFile = await makePmcCase(ask, report, casesDir, { personality, setting: options.setting });
      rows.push({ id: caseFile.id, ...details, status: 'ok' });
    } catch (error) {
      rows.push({ id: '—', ...details, status: 'failed', error: error instanceof Error ? error.message : String(error) });
    }
  }
  return rows;
}

async function main() {
  const { values } = parseArgs({ options: {
    count: { type: 'string' }, query: { type: 'string' }, seed: { type: 'string' },
    personality: { type: 'string' }, setting: { type: 'string' },
  } });
  const { count, query, seed, personality, setting } = values;
  if (count === undefined || !/^\d+$/.test(count)) throw new Error('--count must be a positive integer.');
  if (seed !== undefined && (!/^-?\d+$/.test(seed) || !Number.isSafeInteger(Number(seed)))) throw new Error('--seed must be an integer.');
  if (setting !== undefined && setting !== 'bed' && setting !== 'desk') throw new Error('--setting must be bed or desk.');

  await import('dotenv/config');
  const baseUrl = process.env.TEXT_BASE_URL?.trim();
  const key = process.env.TEXT_API_KEY?.trim();
  if (!baseUrl && !key && !process.env.OPENAI_API_KEY?.trim()) throw new Error('Set TEXT_BASE_URL, TEXT_API_KEY or OPENAI_API_KEY.');
  const { ask } = createTextBackend({
    baseUrl: baseUrl || 'https://api.openai.com/v1', key,
    model: process.env.TEXT_MODEL?.trim() || process.env.OPENAI_TEXT_MODEL?.trim() || 'gpt-5.4-mini',
  });

  const reports = await selectPmcReports(filteredPmcPath, { count: Number(count), query, seed: seed === undefined ? undefined : Number(seed) });
  const rows = await makePmcCases(ask, reports, fileURLToPath(new URL('../../cases/', import.meta.url)), { personality, setting });
  console.table(rows, ['id', 'PMID', 'title', 'personality', 'status']);
  for (const row of rows) {
    if (row.status === 'failed') {
      console.error(`PMID ${row.PMID}: ${row.error}`);
      process.exitCode = 1;
    }
  }
}

if (isMain(import.meta.url)) main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
