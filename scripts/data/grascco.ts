// The GraSCCo v1 deposit states CC0 1.0 Universal: https://zenodo.org/records/6539131
import { mkdir, mkdtemp, readdir, readFile, rename, rmdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isMain } from './pmc-filter';

export const grasccoRecordUrl = 'https://zenodo.org/records/6539131';
export const grasccoLicense = 'CC0 1.0 Universal';
const recordApi = 'https://zenodo.org/api/records/6539131';
const grasccoDir = fileURLToPath(new URL('../../data/raw/grascco/', import.meta.url));

export interface GrasccoLetter {
  name: string;
  text: string;
}

export async function listGrascco(dir = grasccoDir): Promise<GrasccoLetter[]> {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const letters: GrasccoLetter[] = [];
  for (const entry of entries) {
    if (!entry.isFile() || entry.name.startsWith('.') || !/\.txt$/i.test(entry.name)) continue;
    if (entry.parentPath.split(/[\\/]/).some(part => part === '__MACOSX' || part.startsWith('.download-'))) continue;
    if (/^(?:readme|licen[cs]e|copying)(?:[._ -]|$)/i.test(entry.name)) continue;
    const text = (await readFile(join(entry.parentPath, entry.name), 'utf8')).trim();
    if (text) letters.push({ name: entry.name, text });
  }
  return letters.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
}

export function printGrasccoDownload() {
  console.log(`No GraSCCo .txt letters found in data/raw/grascco/. Download them from ${grasccoRecordUrl} with:\n` +
    'npx tsx scripts/data/grascco.ts --download');
}

async function download(url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`Zenodo returned HTTP ${response.status} for ${url}.`);
  return response;
}

export async function downloadGrascco(dir = grasccoDir) {
  if ((await listGrascco(dir)).length) return;
  const response = await download(recordApi);
  const record = await response.json() as { files?: { key: string }[] };
  const files = record.files?.map(file => file.key).filter(key => /^[^./\\][^/\\]*\.txt$/i.test(key)) ?? [];
  if (!files.length) throw new Error(`No TXT files listed at ${grasccoRecordUrl}.`);

  await mkdir(dir, { recursive: true });
  const temp = await mkdtemp(join(dir, '.download-'));
  try {
    for (const key of files) {
      const file = await download(`${grasccoRecordUrl}/files/${encodeURIComponent(key)}?download=1`);
      await writeFile(join(temp, key), Buffer.from(await file.arrayBuffer()), { flag: 'wx' });
    }
    await rename(temp, join(dir, 'letters'));
  } catch (error) {
    for (const name of await readdir(temp)) await unlink(join(temp, name));
    await rmdir(temp);
    throw error;
  }
}

async function main() {
  const { values } = parseArgs({ options: { download: { type: 'boolean' } } });
  if (values.download) await downloadGrascco();
  const letters = await listGrascco();
  if (!letters.length) {
    if (values.download) throw new Error(`The files from ${grasccoRecordUrl} did not contain any .txt letters.`);
    printGrasccoDownload();
    return;
  }
  for (const { name } of letters) console.log(name);
}

if (isMain(import.meta.url)) main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
