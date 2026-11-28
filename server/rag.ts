import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { shareableChunks } from '../shared/patientPrompt';
import type { CaseFile, PatientState, SourceChunk } from '../shared/types';
import { keywords, overlap } from './keywords';

const model = 'text-embedding-3-small';
const cacheDir = new URL('../data/cache/', import.meta.url);
const cacheFile = new URL('embeddings.json', cacheDir);
let cache: Promise<Record<string, number[]>> | undefined;
let pendingWrite = Promise.resolve();

function vector(value: unknown): value is number[] {
  return Array.isArray(value) && value.length > 0 && value.every(entry => typeof entry === 'number' && Number.isFinite(entry))
    && value.some(entry => entry !== 0);
}

async function embed(input: string[], key: string): Promise<number[][]> {
  const response = await fetch('https://api.openai.com/v1/embeddings', {
    method: 'POST', signal: AbortSignal.timeout(3500),
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, input }),
  });
  if (!response.ok) throw new Error(`Embeddings returned HTTP ${response.status}`);
  const { data } = await response.json() as { data?: { index: number; embedding: unknown }[] };
  const embeddings = input.map((_, index) => data?.find(row => row.index === index)?.embedding);
  if (!embeddings.every(vector)) throw new Error('Invalid embedding vectors');
  return embeddings;
}

function cosine(left: number[], right: number[]): number {
  if (left.length !== right.length) throw new Error('Incompatible embedding vectors');
  const dot = (a: number[], b: number[]) => a.reduce((sum, value, index) => sum + value * b[index], 0);
  return dot(left, right) / Math.sqrt(dot(left, left) * dot(right, right));
}

export async function retrieveChunks(c: CaseFile, state: PatientState, question: string): Promise<SourceChunk[]> {
  const chunks = shareableChunks(c, state);
  if (!chunks.length || !question.trim()) return [];
  const rank = (scores: number[]) => chunks.map((chunk, index) => ({ chunk, score: scores[index] }))
    .sort((left, right) => right.score - left.score).slice(0, 4).map(row => row.chunk);
  const key = process.env.OPENAI_API_KEY?.trim();
  if (key) {
    try {
      cache ??= readFile(cacheFile, 'utf8').then(text => {
        const parsed = JSON.parse(text) as unknown;
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, number[]> : {};
      }).catch(() => ({}));
      const stored = await cache;
      const hashes = chunks.map(chunk => createHash('sha256').update(`${model}\0${chunk.text}`).digest('hex'));
      const missing = chunks.flatMap((chunk, index) => vector(stored[hashes[index]]) ? [] : [{ chunk, hash: hashes[index] }]);
      const [query, ...fresh] = await embed([question, ...missing.map(row => row.chunk.text)], key);
      const updates = Object.fromEntries(missing.map(({ hash }, index) => [hash, fresh[index]]));
      const ranked = rank(hashes.map(hash => cosine(query, updates[hash] ?? stored[hash])));
      if (missing.length) {
        Object.assign(stored, updates);
        pendingWrite = pendingWrite.then(async () => {
          await mkdir(cacheDir, { recursive: true });
          const temp = new URL(`embeddings.${process.pid}.tmp`, cacheDir);
          await writeFile(temp, JSON.stringify(stored));
          await rename(temp, cacheFile);
        }).catch(error => console.warn('Could not save embedding cache:', error));
        await pendingWrite;
      }
      return ranked;
    } catch (error) {
      console.warn('Patient retrieval falling back to keyword overlap:', error);
    }
  }
  const query = keywords(question);
  return rank(chunks.map(chunk => overlap(query, keywords(chunk.text))));
}
