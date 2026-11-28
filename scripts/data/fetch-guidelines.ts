import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { GuidelinePassage } from '../../server/guidelines';
import { guidelineSources, type GuidelineSource } from './guideline-sources';

const output = new URL('../../datasets/rag-corpus/', import.meta.url);
const maxWords = 220;
const overlapWords = 30;
const excluded = /^(?:references|notes(?: and references)?|citations|sources|footnotes|bibliography|further reading|external links|see also)(?:\s*\[edit\])?$/i;

export function chunkGuideline(source: GuidelineSource, extract: string): GuidelinePassage[] {
  const passages: GuidelinePassage[] = [];
  const headings: { level: number; title: string }[] = [];
  let lines: string[] = [];

  function flush() {
    const text = lines.join(' ').replace(/\[(?:\d+|citation needed)\]/gi, '').replace(/\s+/g, ' ').trim();
    lines = [];
    if (!text || headings.some(heading => excluded.test(heading.title))) return;
    const section = headings.map(heading => heading.title).join(' / ') || 'Overview';
    const words = text.split(' ');
    const count = Math.max(1, Math.ceil((words.length - overlapWords) / (maxWords - overlapWords)));
    for (let index = 0; index < count; index++) {
      const start = Math.floor(index * (words.length - overlapWords) / count);
      const end = Math.floor((index + 1) * (words.length - overlapWords) / count) + overlapWords;
      passages.push({
        id: `${source.id}:${passages.length + 1}`, sourceId: source.id, title: source.title,
        section, text: words.slice(start, end).join(' '), url: source.url, licence: source.licence,
      });
    }
  }

  for (const line of extract.split(/\r?\n/)) {
    const heading = /^(={2,6})\s*([^=].*?)\s*\1$/.exec(line.trim());
    if (!heading) {
      lines.push(line);
      continue;
    }
    flush();
    const level = heading[1].length;
    while (headings.length && headings[headings.length - 1].level >= level) headings.pop();
    headings.push({ level, title: heading[2].trim() });
  }
  flush();
  return passages;
}

interface JatsNode { tag: string; attrs: string; children: (JatsNode | string)[] }

const jatsDrop = new Set(['fig', 'table-wrap', 'boxed-text', 'fn-group', 'fn', 'ref-list', 'alt-text', 'graphic',
  'media', 'label', 'caption', 'supplementary-material', 'permissions']);
const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeEntities(text: string): string {
  return text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-z]+));/gi, (match, hex, dec, name) =>
    hex ? String.fromCodePoint(parseInt(hex, 16)) : dec ? String.fromCodePoint(Number(dec)) : entities[name] ?? match);
}

function parseJats(xml: string): JatsNode {
  const root: JatsNode = { tag: '#root', attrs: '', children: [] };
  const stack = [root];
  for (const match of xml.matchAll(/<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<(\/?)([\w:-]+)([^>]*?)(\/?)>|([^<]+)/g)) {
    const [, closing, tag, attrs, selfClosing, text] = match;
    const top = stack[stack.length - 1];
    if (text !== undefined) top.children.push(text);
    else if (tag && closing) { if (stack.length > 1) stack.pop(); }
    else if (tag) {
      const node: JatsNode = { tag, attrs, children: [] };
      top.children.push(node);
      if (!selfClosing) stack.push(node);
    }
  }
  return root;
}

function jatsText(node: JatsNode | string): string {
  if (typeof node === 'string') return node;
  return node.children.map(jatsText).join('');
}

function normalizeTitle(title: string): string {
  return decodeEntities(title).replace(/\s+/g, ' ').trim().toLowerCase();
}

/** Plain text from kept JATS sections, in the "== Heading ==" format that chunkGuideline reads. */
export function jatsToExtract(xml: string, sections: string[]): string {
  const wanted = new Set(sections.map(normalizeTitle));
  const found = new Set<string>();
  const out: string[] = [];

  function body(node: JatsNode | string, depth: number): string {
    if (typeof node === 'string') return decodeEntities(node);
    if (jatsDrop.has(node.tag)) return '';
    if (node.tag === 'xref' && /ref-type="(?:fn|bibr|table-fn)"/.test(node.attrs)) return '';
    if (node.tag === 'sec') {
      const title = node.children.find((child): child is JatsNode => typeof child !== 'string' && child.tag === 'title');
      const mark = '='.repeat(Math.min(depth, 6));
      out.push(`${mark} ${decodeEntities(jatsText(title ?? '')).replace(/\s+/g, ' ').trim()} ${mark}`);
      for (const child of node.children) if (child !== title) flushBlock(child, depth + 1);
      return '';
    }
    return node.children.map(child => body(child, depth)).join('');
  }

  function flushBlock(node: JatsNode | string, depth: number) {
    if (typeof node === 'string') return;
    if (node.tag === 'sec') { body(node, depth); return; }
    if (jatsDrop.has(node.tag)) return;
    if (['p', 'list-item', 'title'].includes(node.tag)) {
      const text = body(node, depth).replace(/\s+/g, ' ').trim();
      if (text) out.push(text);
      return;
    }
    for (const child of node.children) flushBlock(child, depth);
  }

  function find(node: JatsNode | string) {
    if (typeof node === 'string' || jatsDrop.has(node.tag)) return;
    if (node.tag === 'sec') {
      const title = node.children.find((child): child is JatsNode => typeof child !== 'string' && child.tag === 'title');
      const key = normalizeTitle(jatsText(title ?? ''));
      if (wanted.has(key)) { found.add(key); body(node, 2); return; }
    }
    node.children.forEach(find);
  }

  find(parseJats(xml));
  const missing = [...wanted].filter(title => !found.has(title));
  if (missing.length) throw new Error(`JATS sections not found: ${missing.join(', ')}`);
  return out.join('\n');
}

async function readJats(source: GuidelineSource) {
  const path = fileURLToPath(new URL(`../../${source.file}`, import.meta.url));
  const xml = await readFile(path, 'utf8');
  const licence = /creativecommons\.org\/licenses\/by\/4\.0/.test(xml);
  if (!licence) throw new Error(`${source.title}: CC BY 4.0 licence statement not found in ${source.file}`);
  return { extract: jatsToExtract(xml, source.sections ?? []), source };
}

interface WikipediaResult {
  error?: { code?: string };
  query?: { pages?: { title: string; extract?: string; fullurl?: string; lastrevid?: number }[] };
}

let nextRequest = 0;

function retryAfter(value: string | null): number {
  if (!value) return 0;
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  return Math.max(0, Date.parse(value) - Date.now()) || 0;
}

async function fetchArticle(source: GuidelineSource) {
  const endpoint = new URL('https://en.wikipedia.org/w/api.php');
  endpoint.search = new URLSearchParams({
    action: 'query', prop: 'extracts|info', inprop: 'url', explaintext: '1', exsectionformat: 'wiki',
    format: 'json', formatversion: '2', redirects: '1', maxlag: '5', titles: source.title,
  }).toString();

  for (let attempt = 0; ; attempt++) {
    await delay(Math.max(0, nextRequest - Date.now()));
    nextRequest = Date.now() + 1000;
    let response: Response | undefined;
    let result: WikipediaResult | undefined;
    let failure: unknown;
    try {
      response = await fetch(endpoint, {
        headers: { 'User-Agent': 'VIP-hackathon-research/1.0', Accept: 'application/json' },
        signal: AbortSignal.timeout(20_000),
      });
      if (response.ok) result = await response.json() as WikipediaResult;
      else await response.body?.cancel();
    } catch (error) {
      failure = error;
    }
    const page = result?.query?.pages?.[0];
    if (page?.extract?.trim()) {
      return {
        extract: page.extract,
        source: { ...source, title: page.title, url: page.fullurl ?? source.url, revisionId: page.lastrevid },
      };
    }
    const status = response?.status;
    const code = result?.error?.code;
    const retryable = failure || status === 429 || (status !== undefined && status >= 500) ||
      code === 'maxlag' || code === 'ratelimited';
    if (!retryable || attempt >= 3) {
      throw new Error(`${source.title}: ${code ?? (status && status !== 200 ? `HTTP ${status}` : 'no extract')}`, { cause: failure });
    }
    nextRequest = Math.max(nextRequest, Date.now() + Math.max(1000 * 2 ** attempt,
      retryAfter(response?.headers.get('Retry-After') ?? null)));
  }
}

async function main() {
  const passages: GuidelinePassage[] = [];
  const sources: (GuidelineSource & { revisionId?: number; fetchedAt: string; chunks: number })[] = [];
  for (const entry of guidelineSources) {
    const { source, extract } = entry.kind === 'jats-file' ? await readJats(entry) : await fetchArticle(entry);
    const chunks = chunkGuideline(source, extract);
    if (!chunks.length) throw new Error(`${source.title}: no usable passages`);
    passages.push(...chunks);
    sources.push({ ...source, fetchedAt: new Date().toISOString(), chunks: chunks.length });
    console.log(`${source.title}: ${chunks.length} passages`);
  }
  const jsonl = passages.map(passage => JSON.stringify(passage)).join('\n') + '\n';
  const manifest = JSON.stringify(sources, null, 2) + '\n';
  const bytes = Buffer.byteLength(jsonl) + Buffer.byteLength(manifest);
  console.log(`Total: ${passages.length} passages, ${bytes} bytes including source metadata`);
  if (bytes >= 3_000_000 || passages.length > 1500) throw new Error('Corpus exceeds its size budget');
  if (passages.length < 300) console.warn('Corpus is below the 300-passage target');
  await mkdir(output, { recursive: true });
  await writeFile(new URL('sources.json', output), manifest);
  await writeFile(new URL('guidelines.jsonl', output), jsonl);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
