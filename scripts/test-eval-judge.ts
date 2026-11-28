import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gradeMessages, heuristicReport } from '../server/report';
import { applies } from '../shared/rubricDetect';
import { judgeItems, loadCases, templatePath, templateRows, writeBench, type Gold } from './data/make-judge-bench';
import { compareJudges, evaluateJudge, parseJudge } from './eval-judge';
import { rng } from './lib/stats';

async function main() {
  const dir = await mkdtemp(join(tmpdir(), 'vip-judge-test-'));
  try {
    const rows = templateRows();
    const cases = loadCases();
    assert.ok(rows.length >= 60);
    for (const caseId of cases.keys()) assert.ok(rows.filter(row => row.caseId === caseId).length >= 10);
    for (const item of judgeItems) {
      assert.deepEqual(new Set(rows.map(row => row.gold[item.id])), new Set<Gold>([true, false, null]));
      for (const row of rows) {
        if (row.gold[item.id] !== null) assert.ok(applies(item, cases.get(row.caseId)!, row.log));
      }
    }

    const files = ['first.jsonl', 'second.jsonl', 'different.jsonl'].map(name => join(dir, name));
    writeBench(files[0], rows);
    writeBench(files[1], templateRows());
    writeBench(files[2], templateRows(43));
    const hashes = await Promise.all([...files, templatePath].map(async path =>
      createHash('sha256').update(await readFile(path)).digest('hex')));
    assert.equal(hashes[0], hashes[1], 'same seed must produce the same bytes');
    assert.notEqual(hashes[0], hashes[2], 'different seeds must change the bench');
    assert.equal(hashes[0], hashes[3], 'default bench must match the generator');

    const prompts = new Map(rows.map(row => {
      const c = cases.get(row.caseId)!;
      const baseline = heuristicReport(c, row.log);
      const messages = gradeMessages(c, row.log, baseline);
      assert.equal(JSON.parse(messages[1].content).omitted.transcript, 0, 'gold evidence must fit the real prompt');
      return [messages[1].content, Object.fromEntries(judgeItems.filter(item => applies(item, c, row.log))
        .map(item => [item.id, row.gold[item.id]]))];
    }));
    const next = rng(1066);
    let calls = 0;
    let active = 0;
    let busiest = 0;
    let startOpenAI!: () => void;
    const openAIReady = new Promise<void>(resolve => { startOpenAI = resolve; });
    const mock: typeof fetch = async (_url, init) => {
      calls++;
      active++;
      busiest = Math.max(busiest, active);
      try {
        const { model, messages } = JSON.parse(String(init?.body));
        if (model === 'perfect' && calls <= 3) {
          if (calls === 3) startOpenAI();
          await openAIReady;
        }
        const gold = prompts.get(messages[1].content);
        assert.ok(gold, 'expected the real grading prompt for a known transcript');
        const rubric = Object.entries(gold).map(([id, label]) => ({
          id, met: model === 'perfect' ? label : next() < 0.5,
        }));
        return Response.json({
          choices: [{ message: { content: JSON.stringify({ rubric }) } }],
          usage: { prompt_tokens: 100, completion_tokens: 20 },
        });
      } finally {
        active--;
      }
    };
    const options = { runs: 3, cacheDir: dir, fetch: mock, rates: [2, 5] as [number, number] };
    const perfectJudge = parseJudge('openai:perfect');
    const perfect = await evaluateJudge(perfectJudge, rows, options);
    assert.equal(busiest, 3);
    assert.equal(perfect.metrics.accuracy.estimate, 1);
    assert.equal(perfect.metrics.cohenKappa, 1);
    assert.equal(perfect.metrics.fleissKappa, 1);
    assert.equal(perfect.metrics.identical, 1);
    assert.equal(perfect.metrics.eligibleNullHandling.correctlyNull, 1);
    assert.equal(perfect.metrics.promptTokens, rows.length * 3 * 100);
    assert.ok(Math.abs(perfect.metrics.costUsd! - rows.length * 3 * 0.0003) < 1e-10);
    busiest = 0;
    const coin = await evaluateJudge(parseJudge('ollama:coin'), rows, options);
    assert.equal(busiest, 1);
    assert.ok(Math.abs(coin.metrics.accuracy.estimate - 0.5) < 0.1);
    const binary = coin.clusters.flat().filter(decision => decision.gold !== null);
    const coinAccuracy = binary.filter(decision => decision.vote === decision.gold).length / binary.length;
    assert.ok(Math.abs(coinAccuracy - 0.5) < 0.1, `coin accuracy ${coinAccuracy}`);
    const pair = compareJudges(perfect, coin);
    assert.ok(pair.p < 0.05);
    assert.equal(pair.winner, perfect.label);
    assert.equal(calls, rows.length * 3 * 2);
    const cached = await evaluateJudge(perfectJudge, rows, {
      ...options, fetch: async () => { assert.fail('cache should prevent fetch'); },
    });
    assert.equal(cached.metrics.cachedCalls, rows.length * 3);
    assert.deepEqual(cached.metrics, { ...perfect.metrics, cachedCalls: rows.length * 3 });

    const absent = rows.find(row => row.gold.lay_language === null)!;
    const missing = await evaluateJudge(parseJudge('ollama:missing'), [absent], {
      ...options, runs: 1, fetch: async () => Response.json({ choices: [{ message: { content: '{"rubric":[]}' } }] }),
    });
    assert.equal(missing.clusters[0].find(d => d.item === 'lay_language')?.vote, 'missing');
    assert.equal(missing.metrics.eligibleAccuracy.estimate, 0);
    await assert.rejects(evaluateJudge(perfectJudge, [{ ...absent, generator: 'perfect' }], options), /overlaps a generator/);

    await evaluateJudge(perfectJudge, [absent], {
      ...options, runs: 1,
      guidelines: new Map([[absent.id, { lay_language: ['Use plain language to explain the diagnosis.'] }]]),
      fetch: async (_url, init) => {
        assert.match(JSON.parse(String(init?.body)).messages[0].content, /Use plain language to explain the diagnosis/);
        return Response.json({ choices: [{ message: { content: '{"rubric":[]}' } }] });
      },
    });

    console.log(`Judge benchmark tests passed (${rows.length} transcripts, coin accuracy ${coinAccuracy.toFixed(3)}, McNemar p=${pair.p.toExponential(2)}).`);
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
