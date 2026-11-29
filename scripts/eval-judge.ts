import 'dotenv/config';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { gradeWith } from '../server/report';
import { applies } from '../shared/rubricDetect';
import type { CaseFile } from '../shared/types';
import { judgeItems, loadCases, templatePath, type BenchRow, type Gold } from './data/make-judge-bench';
import { bootstrapCI, cohenKappa, fleissKappa, mcnemarExact, pairedCorrectness, pct } from './lib/stats';

type Provider = 'openai' | 'ollama';
type Verdict = Gold | 'missing';
type Guidelines = Record<string, string[]>;
interface Judge {
  provider: Provider;
  model: string;
  baseURL: string;
  apiKey?: string;
  label: string;
}
interface Completion {
  fingerprint: string;
  raw: string;
  latencyMs: number;
}
interface Attempt {
  verdicts: Record<string, Verdict>;
  latencyMs: number;
  cached: boolean;
  promptTokens: number | null;
  completionTokens: number | null;
  costUsd: number | null;
}
interface Decision {
  item: string;
  gold: Gold;
  eligible: boolean;
  runs: Verdict[];
  vote: Verdict;
}
interface EvalOptions {
  runs: number;
  cacheDir: string;
  guidelines?: Map<string, Guidelines>;
  fetch?: typeof fetch;
  rates?: [inputPerMillion: number, outputPerMillion: number];
}

export function parseJudge(spec: string, rag = false): Judge {
  const split = spec.indexOf(':');
  const provider = spec.slice(0, split);
  const model = spec.slice(split + 1).trim();
  if (split < 0 || (provider !== 'openai' && provider !== 'ollama') || !model) {
    throw new Error(`Expected openai:model or ollama:model, got ${spec}`);
  }
  return {
    provider, model, label: `${provider}:${model}${rag ? '+rag' : ''}`,
    baseURL: provider === 'ollama' ? 'http://localhost:11434/v1' : (process.env.TEXT_BASE_URL || 'https://api.openai.com/v1'),
    apiKey: provider === 'ollama' ? 'ollama' : (process.env.TEXT_API_KEY?.trim() || process.env.OPENAI_API_KEY),
  };
}

function validateRows(rows: BenchRow[]) {
  const ids = new Set<string>();
  for (const row of rows) {
    if (!/^[\w.-]+$/.test(row.id) || ids.has(row.id) || row.log?.caseId !== row.caseId ||
        !Array.isArray(row.log.transcript) || !['template', 'llm'].includes(row.mode) ||
        (row.mode === 'llm' && !row.generator?.trim()) ||
        !judgeItems.every(({ id }) => row.gold?.[id] === null || typeof row.gold?.[id] === 'boolean')) {
      throw new Error(`Invalid or duplicate benchmark row ${row.id}`);
    }
    ids.add(row.id);
  }
  if (!rows.length) throw new Error('Benchmark selection is empty');
}

function checkGenerator(judge: Judge, rows: BenchRow[]) {
  const name = (value: string) => value.trim().toLowerCase().replace(/^(?:openai|ollama):/, '');
  const model = name(judge.model);
  if (rows.some(row => row.generator && (name(row.generator) === model ||
    name(row.generator).replace(/-\d{4}-\d{2}-\d{2}$/, '') === model.replace(/-\d{4}-\d{2}-\d{2}$/, '')))) {
    throw new Error(`Judge ${judge.label} overlaps a generator model in the benchmark`);
  }
}

async function optionalText(path: string | URL) {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return undefined;
  }
}

async function cacheJson(path: string, value: unknown) {
  await mkdir(dirname(path), { recursive: true });
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, JSON.stringify(value));
    await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
}

function cacheTransport(path: string, transport: typeof fetch) {
  let completion: Completion | undefined;
  let cached = false;
  const request: typeof fetch = async (url, init) => {
    const fingerprint = createHash('sha256').update(String(url)).update('\0').update(String(init?.body)).digest('hex');
    try {
      const hit = JSON.parse(await readFile(path, 'utf8')) as Completion;
      if (hit.fingerprint === fingerprint && typeof hit.raw === 'string' && Number.isFinite(hit.latencyMs)) {
        completion = hit;
        cached = true;
        return new Response(hit.raw);
      }
    } catch (error) {
      if (!(error instanceof SyntaxError) && (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    for (let attempt = 0; ; attempt++) {
      const started = performance.now();
      try {
        // Each retry gets a fresh deadline, covering both headers and the response body.
        const response = await transport(url, { ...init, signal: AbortSignal.timeout(120_000) });
        const raw = await response.text();
        if (response.ok) {
          completion = { fingerprint, raw, latencyMs: performance.now() - started };
          return new Response(raw);
        }
        if (attempt === 2 || ![408, 429, 500, 502, 503, 504].includes(response.status)) {
          return new Response(null, { status: response.status });
        }
      } catch (error) {
        if (attempt === 2) throw error;
      }
      await sleep(500 * 2 ** attempt);
    }
  };
  return {
    request,
    async finish() {
      if (!completion) throw new Error('Missing successful completion');
      if (!cached) await cacheJson(path, completion);
      return { ...completion, cached };
    },
  };
}

async function gradeOne(judge: Judge, run: number, row: BenchRow, c: CaseFile, options: EvalOptions): Promise<Attempt> {
  const slug = encodeURIComponent(judge.label);
  const cache = cacheTransport(join(options.cacheDir, slug, String(run), row.id + '.json'), options.fetch ?? fetch);
  const { verdicts: reported } = await gradeWith(c, row.log, {
    ...judge, guidelines: options.guidelines?.get(row.id), fetch: cache.request, timeoutMs: 120_000,
  });
  const { raw, latencyMs, cached } = await cache.finish();
  const usage = JSON.parse(raw)?.usage as { prompt_tokens?: number; completion_tokens?: number; cost?: number } | undefined;
  const numeric = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
  const promptTokens = numeric(usage?.prompt_tokens);
  const completionTokens = numeric(usage?.completion_tokens);
  const costUsd = judge.provider === 'ollama' ? null : numeric(usage?.cost) ??
    (options.rates && promptTokens !== null && completionTokens !== null
      ? (promptTokens * options.rates[0] + completionTokens * options.rates[1]) / 1_000_000 : null);
  const verdicts = Object.fromEntries(judgeItems.map((item): [string, Verdict] => {
    if (!applies(item, c, row.log)) return [item.id, null];
    const submitted = reported.get(item.id);
    return [item.id, submitted ? submitted.met : 'missing'];
  }));
  return { verdicts, latencyMs, cached, promptTokens, completionTokens, costUsd };
}

function majority(votes: Verdict[]): Verdict {
  const winner = ([true, false, null] as const).find(label => votes.filter(vote => vote === label).length > votes.length / 2);
  return winner === undefined ? 'missing' : winner;
}

const rate = (n: number, total: number) => total ? n / total : NaN;
const correct = (d: Decision) => d.gold === d.vote;
const accuracy = (ds: Decision[]) => rate(ds.filter(correct).length, ds.length);
function clusteredAccuracy(clusters: Decision[][]) {
  return bootstrapCI(clusters, sample => accuracy(sample.flat()), 2000, 42);
}

function macroF1(decisions: Decision[]) {
  const binary = decisions.filter(d => d.gold !== null);
  const scores = [true, false].map(label => {
    const tp = binary.filter(d => d.gold === label && d.vote === label).length;
    const fp = binary.filter(d => d.gold !== label && d.vote === label).length;
    const fn = binary.filter(d => d.gold === label && d.vote !== label).length;
    return rate(2 * tp, 2 * tp + fp + fn);
  });
  return (scores[0] + scores[1]) / 2;
}

function nullMetrics(decisions: Decision[]) {
  const absent = decisions.filter(d => d.gold === null);
  return {
    n: absent.length, correctlyNull: rate(absent.filter(correct).length, absent.length),
    falseMet: rate(absent.filter(d => d.vote === true).length, absent.length),
  };
}

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
}

export async function evaluateJudge(judge: Judge, rows: BenchRow[], options: EvalOptions) {
  checkGenerator(judge, rows);
  const cases = loadCases();
  const tasks = rows.flatMap((row, index) => {
    const c = cases.get(row.caseId);
    if (!c) throw new Error(`Unknown benchmark case ${row.caseId}`);
    return Array.from({ length: options.runs }, (_, run) => ({ row, index, c, run }));
  });
  const attempts = rows.map(() => Array<Attempt>(options.runs));
  let next = 0;
  let failure: { error: unknown } | undefined;
  await Promise.all(Array.from({ length: judge.provider === 'ollama' ? 1 : 3 }, async () => {
    while (!failure && next < tasks.length) {
      const { row, index, c, run } = tasks[next++];
      try {
        attempts[index][run] = await gradeOne(judge, run + 1, row, c, options);
      } catch (error) {
        failure = { error: new Error(`${judge.label}, run ${run + 1}, ${row.id}: ${String(error)}`) };
      }
    }
  }));
  if (failure) throw failure.error;

  const clusters = rows.map((row, index) => judgeItems.map(item => {
    const runs = attempts[index].map(attempt => attempt.verdicts[item.id]);
    const eligible = applies(item, cases.get(row.caseId)!, row.log);
    return { item: item.id, gold: row.gold[item.id], eligible, runs, vote: majority(runs) };
  }));
  const ds = clusters.flat();
  const eligible = ds.filter(d => d.eligible);
  const allAttempts = attempts.flat();
  const sumAvailable = (key: 'promptTokens' | 'completionTokens' | 'costUsd') =>
    allAttempts.every(a => a[key] !== null) ? allAttempts.reduce((sum, a) => sum + a[key]!, 0) : null;
  const metrics = {
    decisions: ds.length,
    eligibleDecisions: eligible.length,
    accuracy: clusteredAccuracy(clusters),
    eligibleAccuracy: clusteredAccuracy(clusters.map(cluster => cluster.filter(d => d.eligible))),
    macroF1: macroF1(ds),
    cohenKappa: cohenKappa(ds.map(d => String(d.gold)), ds.map(d => String(d.vote))),
    nullHandling: nullMetrics(ds),
    eligibleNullHandling: nullMetrics(eligible),
    perItem: Object.fromEntries(judgeItems.map(({ id }) => {
      const item = ds.filter(d => d.item === id);
      const asked = item.filter(d => d.eligible);
      return [id, { n: item.length, accuracy: accuracy(item), eligibleN: asked.length, eligibleAccuracy: accuracy(asked) }];
    })),
    perRunAccuracy: Array.from({ length: options.runs }, (_, run) => rate(ds.filter(d => d.runs[run] === d.gold).length, ds.length)),
    fleissKappa: fleissKappa(Array.from({ length: options.runs }, (_, run) => eligible.map(d => String(d.runs[run])))),
    identical: options.runs < 2 ? NaN : rate(eligible.filter(d => d.runs.every(v => v === d.runs[0])).length, eligible.length),
    missingVerdicts: eligible.reduce((sum, d) => sum + d.runs.filter(v => v === 'missing').length, 0),
    medianSeconds: median(allAttempts.map(a => a.latencyMs)) / 1000,
    promptTokens: sumAvailable('promptTokens'), completionTokens: sumAvailable('completionTokens'),
    costUsd: sumAvailable('costUsd'), cachedCalls: allAttempts.filter(a => a.cached).length, calls: allAttempts.length,
  };
  return { label: judge.label, clusters, metrics };
}

type Result = Awaited<ReturnType<typeof evaluateJudge>>;

export function compareJudges(a: Result, b: Result) {
  const { onlyA, onlyB, both, neither } = pairedCorrectness(a.clusters.flat().map(correct), b.clusters.flat().map(correct));
  const pairs = a.clusters.map((cluster, i) => ({ a: cluster, b: b.clusters[i] }));
  const difference = bootstrapCI(pairs, sample =>
    accuracy(sample.flatMap(pair => pair.a)) - accuracy(sample.flatMap(pair => pair.b)), 2000, 42);
  const p = mcnemarExact(onlyA, onlyB);
  const winner = p < 0.05 ? difference.low > 0 ? a.label : difference.high < 0 ? b.label : null : null;
  return { a: a.label, b: b.label, onlyA, onlyB, both, neither, p, difference, winner };
}

function parseArgs(argv: string[]) {
  const options = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '--rag') { options.set(flag, 'true'); continue; }
    const value = argv[++i];
    if (!['--judges', '--runs', '--limit', '--bench'].includes(flag) || !value || value.startsWith('--')) {
      throw new Error(`Invalid evaluator argument ${flag}`);
    }
    options.set(flag, value);
  }
  return options;
}

async function retrievePassages(rows: BenchRow[], cases: Map<string, CaseFile>, cacheDir: string) {
  const moduleUrl = new URL('../server/guidelines.ts', import.meta.url);
  const source = await optionalText(moduleUrl);
  if (source === undefined) {
    console.warn('RAG requested but server/guidelines.ts is missing. Running the base judge only.');
    return undefined;
  }
  const { retrieveGuidelines } = await import(moduleUrl.href);
  if (typeof retrieveGuidelines !== 'function') throw new Error('Guideline module must export retrieveGuidelines');
  const corpus = await Promise.all(['guidelines.jsonl', 'sources.json'].map(file =>
    optionalText(new URL('../datasets/rag-corpus/' + file, import.meta.url))));
  const corpusHash = createHash('sha256').update(JSON.stringify([source, corpus, !!process.env.OPENAI_API_KEY?.trim()])).digest('hex');
  const bank = new Map<string, Guidelines>();
  const byQuery = new Map<string, string[]>();
  for (const row of rows) {
    const c = cases.get(row.caseId)!;
    const guidelines: Guidelines = {};
    for (const item of judgeItems.filter(item => applies(item, c, row.log))) {
      const key = `${c.id}/${item.id}`;
      let passages = byQuery.get(key);
      if (!passages) {
        const query = [item.label, item.hint, c.studentTask,
          ...(c.objectives ?? []).filter(o => o.rubricIds.includes(item.id)).map(o => o.text)].join(' ');
        const topics = item.source.split(',').map(topic => topic.trim());
        const hash = createHash('sha256').update(JSON.stringify([corpusHash, query, topics])).digest('hex');
        const path = join(cacheDir, '_guidelines', hash + '.json');
        const saved = await optionalText(path);
        if (saved !== undefined) {
          passages = JSON.parse(saved) as string[];
        } else {
          const hits: { text: string; sourceId?: string }[] = await retrieveGuidelines(query, 2, { topics });
          passages = hits.slice(0, 2).map(({ text, sourceId }) =>
            (sourceId ? `[${sourceId}] ` : '') + text.slice(0, 220));
          await cacheJson(path, passages);
        }
        byQuery.set(key, passages);
      }
      if (passages.length) guidelines[item.id] = passages;
    }
    bank.set(row.id, guidelines);
  }
  if (![...bank.values()].some(guidelines => Object.keys(guidelines).length)) {
    console.warn('Guideline retrieval returned no excerpts. Running the base judge only.');
    return undefined;
  }
  return bank;
}

function parseRates(judge: Judge) {
  const configured = process.env.JUDGE_COST_RATES;
  if (!configured) return undefined;
  const rates: unknown = JSON.parse(configured)[`${judge.provider}:${judge.model}`];
  if (rates === undefined) return undefined;
  if (!Array.isArray(rates) || rates.length !== 2 || rates.some(n => typeof n !== 'number' || !Number.isFinite(n) || n < 0)) {
    throw new Error(`Invalid JUDGE_COST_RATES for ${judge.label}`);
  }
  return rates as [number, number];
}

function markdown(rows: BenchRow[], runs: number, results: Result[], pairs: ReturnType<typeof compareJudges>[]) {
  const interval = (ci: { low: number; high: number }) => `${pct(ci.low)} to ${pct(ci.high)}`;
  const number = (n: number, digits = 3) => Number.isFinite(n) ? n.toFixed(digits) : '–';
  const pValue = (p: number) => p < 0.001 ? p.toExponential(2) : p.toFixed(4);
  const pairText = (p: ReturnType<typeof compareJudges>) => p.winner
    ? `${p.winner} beats ${p.winner === p.a ? p.b : p.a} (p = ${pValue(p.p)}).`
    : `${p.a} vs ${p.b}: no significant difference (p = ${pValue(p.p)}).`;
  const winners = results.filter(r => pairs.filter(p => p.winner === r.label).length === results.length - 1);
  const outcome = results.length < 2 ? 'Only one judge was evaluated.' :
    winners.length === 1 ? `${winners[0].label} beat every other candidate.` :
      'No overall winner met both significance criteria against every other candidate.';
  const best = results.reduce((a, b) => a.metrics.accuracy.estimate >= b.metrics.accuracy.estimate ? a : b);
  const modes = [...new Set(rows.map(row => row.mode))].join(', ');
  const lines = [
    '# Judge benchmark results', '',
    '## Summary', '',
    `- Evaluated ${rows.length} synthetic encounters (${modes}), with ${best.metrics.decisions} labelled decisions and ${runs} runs per judge.`,
    `- The highest observed majority-vote accuracy was ${pct(best.metrics.accuracy.estimate)} for ${best.label}.`,
    `- ${outcome}`,
    '- Template dialogue repeats authored patterns. Generated paraphrases, when used, carry unverified target labels.',
    '- These results describe this synthetic sample and do not establish agreement with clinicians on real encounters.', '',
    '## Agreement with gold', '',
    '| Judge | Accuracy | Transcript bootstrap 95% CI | Eligible accuracy | Macro-F1 | Cohen κ |',
    '| --- | ---: | --- | ---: | ---: | ---: |',
    ...results.map(({ label, metrics: m }) => `| ${label} | ${pct(m.accuracy.estimate)} | ${interval(m.accuracy)} | ${pct(m.eligibleAccuracy.estimate)} | ${number(m.macroF1)} | ${number(m.cohenKappa)} |`),
    '', 'Eligible accuracy covers items presented to the model.', '',
    '## Null handling and repeatability', '',
    '| Judge | Gold null n | Correct null | False met | Eligible gold null n | Eligible correct null | Eligible false met | Fleiss κ | Identical | Missing verdicts |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...results.map(({ label, metrics: m }) => `| ${label} | ${m.nullHandling.n} | ${pct(m.nullHandling.correctlyNull)} | ${pct(m.nullHandling.falseMet)} | ${m.eligibleNullHandling.n} | ${pct(m.eligibleNullHandling.correctlyNull)} | ${pct(m.eligibleNullHandling.falseMet)} | ${number(m.fleissKappa)} | ${pct(m.identical)} | ${m.missingVerdicts} |`),
    '',
    '## Accuracy by item', '',
    '| Judge | Item | Decisions | Accuracy | Eligible decisions | Eligible accuracy |',
    '| --- | --- | ---: | ---: | ---: | ---: |',
    ...results.flatMap(({ label, metrics: m }) => Object.entries(m.perItem).map(([id, item]) =>
      `| ${label} | ${id} | ${item.n} | ${pct(item.accuracy)} | ${item.eligibleN} | ${pct(item.eligibleAccuracy)} |`)),
    '',
    '## Cost and latency', '',
    '| Judge | Median seconds per transcript | Prompt tokens | Completion tokens | Total USD | Cached calls |',
    '| --- | ---: | ---: | ---: | ---: | ---: |',
    ...results.map(({ label, metrics: m }) => `| ${label} | ${number(m.medianSeconds, 2)} | ${m.promptTokens ?? '–'} | ${m.completionTokens ?? '–'} | ${m.costUsd === null ? '–' : number(m.costUsd, 4)} | ${m.cachedCalls}/${m.calls} |`),
    '',
    'Latency is the original successful completion time. Cost covers scored completions including cached calls.',
    '',
    '## Paired comparisons', '',
    '| A | B | A only correct | B only correct | Exact p | Paired 95% CI (A − B) |',
    '| --- | --- | ---: | ---: | ---: | --- |',
    ...pairs.map(p => `| ${p.a} | ${p.b} | ${p.onlyA} | ${p.onlyB} | ${pValue(p.p)} | ${interval(p.difference)} |`),
    '', ...pairs.map(p => '- ' + pairText(p)), '',
  ];
  return lines.join('\n');
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const specs = options.get('--judges')?.split(',').map(spec => spec.trim()) ?? [];
  if (!specs.length) throw new Error('Pass --judges openai:model,ollama:model');
  const runs = Number(options.get('--runs') ?? 3);
  const limit = Number(options.get('--limit') ?? Number.MAX_SAFE_INTEGER);
  if (!Number.isSafeInteger(runs) || runs < 1 || !Number.isSafeInteger(limit) || limit < 1) {
    throw new Error('--runs and --limit must be positive integers');
  }
  const bench = options.get('--bench') ?? templatePath;
  const allRows = (await readFile(bench, 'utf8')).split(/\r?\n/).filter(line => line.trim()).map(line => JSON.parse(line) as BenchRow);
  validateRows(allRows);
  const rows = allRows.slice(0, limit);
  const cases = loadCases();
  for (const row of rows) {
    const c = cases.get(row.caseId);
    if (!c) throw new Error(`Unknown benchmark case ${row.caseId}`);
    for (const item of judgeItems) {
      if (row.gold[item.id] !== null && !applies(item, c, row.log)) {
        throw new Error(`Non-null gold for inapplicable item ${item.id} in ${row.id}`);
      }
    }
  }
  const baseJudges = specs.map(spec => parseJudge(spec.replace(/\+rag$/, ''), spec.endsWith('+rag')));
  if (new Set(baseJudges.map(judge => judge.label)).size !== baseJudges.length) throw new Error('Duplicate judge');
  for (const judge of baseJudges) checkGenerator(judge, allRows);
  const cacheDir = fileURLToPath(new URL('../data/cache/judge/', import.meta.url));
  // `--rag` gives every judge the guideline passages; a `+rag` suffix on one spec (e.g.
  // openai:gpt-5.4-mini,openai:gpt-5.4-mini+rag) runs a paired with/without-RAG comparison of the same model.
  const wantsRag = (spec: string) => options.has('--rag') || spec.endsWith('+rag');
  const guidelines = specs.some(wantsRag) ? await retrievePassages(rows, cases, cacheDir) : undefined;
  const judges = specs.map(spec => parseJudge(spec.replace(/\+rag$/, ''), wantsRag(spec) && !!guidelines));

  const candidates = judges.map(judge => ({ judge, rates: parseRates(judge) }));
  const byLabel = new Map<string, Result>();
  // Judges on one provider run serially so its worker limit holds across candidates.
  await Promise.all((['openai', 'ollama'] as const).map(async provider => {
    for (const { judge, rates } of candidates.filter(entry => entry.judge.provider === provider)) {
      console.log(`Grading ${rows.length} encounters × ${runs} runs with ${judge.label}`);
      byLabel.set(judge.label, await evaluateJudge(judge, rows, {
        runs, cacheDir, guidelines: judge.label.endsWith('+rag') ? guidelines : undefined, rates,
      }));
    }
  }));
  const ordered = judges.map(judge => byLabel.get(judge.label)!);
  const pairs = ordered.flatMap((a, i) => ordered.slice(i + 1).map(b => compareJudges(a, b)));
  const json = {
    bench, runs, encounters: rows.length,
    gold: Object.fromEntries(judgeItems.map(({ id }) => [id, {
      met: rows.filter(row => row.gold[id] === true).length, missed: rows.filter(row => row.gold[id] === false).length,
      absent: rows.filter(row => row.gold[id] === null).length,
    }])),
    judges: ordered.map(({ label, metrics }) => ({ label, ...metrics })), pairs,
  };
  await Promise.all([
    writeFile(new URL('../docs/judge-results.md', import.meta.url), markdown(rows, runs, ordered, pairs)),
    writeFile(new URL('../datasets/judge-bench/results.json', import.meta.url), JSON.stringify(json, null, 2) + '\n'),
  ]);
  console.log('Wrote docs/judge-results.md and datasets/judge-bench/results.json');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error); process.exitCode = 1; });
}
