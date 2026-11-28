import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';

export interface GuidelinePassage {
  id: string;
  sourceId: string;
  title: string;
  section: string;
  text: string;
  url: string;
  licence: string;
}

interface GuidelineCorpus {
  passages: GuidelinePassage[];
  sources: { id: string; topics: string[] }[];
}

const corpusDir = new URL('../datasets/rag-corpus/', import.meta.url);
const cacheDir = new URL('../data/cache/', import.meta.url);
const cacheFile = new URL('guideline-embeddings.json', cacheDir);
const model = 'text-embedding-3-small';
const passageFields = ['id', 'sourceId', 'title', 'section', 'text', 'url', 'licence'] as const;

function isPassage(value: unknown): value is GuidelinePassage {
  return !!value && typeof value === 'object' && passageFields.every(field =>
    typeof (value as Record<string, unknown>)[field] === 'string');
}

async function readOptional(url: URL) {
  return readFile(url, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return '';
    throw error;
  });
}

export async function loadGuidelineCorpus(directory = corpusDir): Promise<GuidelineCorpus> {
  const jsonl = await readOptional(new URL('guidelines.jsonl', directory));
  if (!jsonl.trim()) return { passages: [], sources: [] };
  const passages = jsonl.trim().split(/\r?\n/).filter(line => line.trim())
    .map(line => JSON.parse(line) as unknown);
  if (!passages.every(isPassage)) throw new Error('Invalid guideline passage');
  const metadata = await readOptional(new URL('sources.json', directory));
  const sources = JSON.parse(metadata || '[]') as unknown;
  if (!Array.isArray(sources) || !sources.every(source => source && typeof source.id === 'string' &&
      Array.isArray(source.topics) && source.topics.every((topic: unknown) => typeof topic === 'string'))) {
    throw new Error('Invalid guideline source metadata');
  }
  return { passages, sources };
}

function tokens(text: string) {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

function indexPassage(passage: GuidelinePassage) {
  const input = `${passage.title}\n${passage.section}\n${passage.text}`;
  const words = tokens(input);
  const counts = new Map<string, number>();
  for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1);
  const hash = createHash('sha256').update(`${model}\0${input}`).digest('hex');
  return { passage, input, hash, counts, length: words.length };
}

type IndexedPassage = ReturnType<typeof indexPassage>;

function keywordScores(query: string, rows: IndexedPassage[]) {
  const terms = [...new Set(tokens(query))];
  const averageLength = rows.reduce((sum, row) => sum + row.length, 0) / rows.length || 1;
  const weights = terms.map(term => {
    const frequency = rows.filter(row => row.counts.has(term)).length;
    return Math.log1p((rows.length - frequency + 0.5) / (frequency + 0.5));
  });
  return rows.map(row => terms.reduce((score, term, index) => {
    const hits = row.counts.get(term) ?? 0;
    const normalizer = 1.2 * (0.25 + 0.75 * row.length / averageLength);
    return score + weights[index] * (hits * 2.2) / (hits + normalizer);
  }, 0));
}

function vector(value: unknown): value is number[] {
  return Array.isArray(value) && value.length > 0 && value.every(entry => typeof entry === 'number' && Number.isFinite(entry))
    && value.some(entry => entry !== 0);
}

async function embed(input: string[], key: string) {
  const response = await fetch('https://api.openai.com/v1/embeddings', {
    method: 'POST', signal: AbortSignal.timeout(3500),
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, input }),
  });
  if (!response.ok) throw new Error(`Embeddings returned HTTP ${response.status}`);
  const { data } = await response.json() as { data?: { index: number; embedding: unknown }[] };
  const byIndex = new Map(data?.map(row => [row.index, row.embedding]));
  const vectors = input.map((_, index) => byIndex.get(index));
  if (!vectors.every(vector)) throw new Error('Invalid embedding vectors');
  return vectors;
}

function cosine(left: number[], right: number[]) {
  if (left.length !== right.length) throw new Error('Incompatible embedding vectors');
  const dot = (first: number[], second: number[]) => first.reduce((sum, value, index) => sum + value * second[index], 0);
  return dot(left, right) / Math.sqrt(dot(left, left) * dot(right, right));
}

let storedVectors: Promise<Record<string, number[]>> | undefined;
let pendingWrite = Promise.resolve();

async function corpusVectors(rows: IndexedPassage[], key: string) {
  storedVectors ??= readFile(cacheFile, 'utf8').then(text => {
    const parsed = JSON.parse(text) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, number[]> : {};
  }).catch(() => ({}));
  const stored = await storedVectors;
  const missing = [...new Map(rows.filter(row => !vector(stored[row.hash])).map(row => [row.hash, row])).values()];
  for (let start = 0; start < missing.length; start += 128) {
    const batch = missing.slice(start, start + 128);
    const fresh = await embed(batch.map(row => row.input), key);
    for (const [index, row] of batch.entries()) stored[row.hash] = fresh[index];
  }
  if (missing.length) {
    pendingWrite = pendingWrite.then(async () => {
      await mkdir(cacheDir, { recursive: true });
      const temp = new URL(`guideline-embeddings.${process.pid}.tmp`, cacheDir);
      await writeFile(temp, JSON.stringify(stored));
      await rename(temp, cacheFile);
    }).catch(error => console.warn('Could not save guideline embedding cache:', error));
    await pendingWrite;
  }
  return stored;
}

export function createGuidelineRetriever(
  load: () => Promise<GuidelineCorpus> = loadGuidelineCorpus,
  getKey = () => process.env.OPENAI_API_KEY,
) {
  const buildIndex = async () => {
    const { passages, sources } = await load();
    return { rows: passages.map(indexPassage), topics: new Map(sources.map(source => [source.id, source.topics])) };
  };
  let index: ReturnType<typeof buildIndex> | undefined;
  let vectors: ReturnType<typeof corpusVectors> | undefined;

  return async function retrieveGuidelines(query: string, k = 4, opts?: { topics?: string[] }): Promise<GuidelinePassage[]> {
    if (!query.trim() || !Number.isFinite(k) || k < 1) return [];
    index ??= buildIndex().catch(error => {
      console.warn('Could not load guideline corpus:', error);
      return { rows: [], topics: new Map<string, string[]>() };
    });
    const { rows, topics } = await index;
    const wanted = new Set(opts?.topics);
    const eligible = wanted.size ? rows.filter(row => topics.get(row.passage.sourceId)?.some(topic => wanted.has(topic))) : rows;
    if (!eligible.length) return [];
    const rank = (scores: number[], minimum: number) => eligible.map(({ passage }, index) => ({ passage, score: scores[index] }))
      .filter(row => row.score > minimum).sort((left, right) => right.score - left.score)
      .slice(0, k).map(row => row.passage);

    const key = getKey()?.trim();
    if (key) {
      try {
        const [queryVector] = await embed([query], key);
        vectors ??= corpusVectors(rows, key).catch(error => {
          vectors = undefined;
          throw error;
        });
        const stored = await vectors;
        return rank(eligible.map(row => cosine(queryVector, stored[row.hash])), -Infinity);
      } catch (error) {
        console.warn('Guideline retrieval falling back to keywords:', error);
      }
    }
    return rank(keywordScores(query, eligible), 0);
  };
}

export const retrieveGuidelines = createGuidelineRetriever();
