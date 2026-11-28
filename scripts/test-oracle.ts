import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mock, test } from 'node:test';
import { retrieveChunks } from '../server/rag';
import { startOf } from '../shared/encounter';
import { buildInstructions, shareableChunks } from '../shared/patientPrompt';
import type { CaseFile, ChatResponse, OracleItem, PatientState } from '../shared/types';
import { allowedFactIds } from '../web/src/game/disclosure';
import { loadOracleCases, makeOracle, mineDoctorQuestions, oracleDir } from './make-oracle';
import { backend, comparePatients, firstAskContext, runPaired, score, summarizePatient, type PairedRow } from './eval-oracle';

const template = await loadOracleCases('stroke-truck-driver').then(([c]) => c);
const c: CaseFile = { ...template, facts: template.facts.map(fact =>
  ['stopped_blood_thinner', 'smoking'].includes(fact.id) ? { ...fact, style: 'direct' } : fact), sourceChunks: [
  { id: 'mixed', text: 'Hidden mixed passage', factIds: ['onset', 'stopped_blood_thinner'] },
  { id: 'unmapped-id', text: 'Unmapped passage', factIds: ['unknown'] },
  { id: 'background', text: 'Background passage', factIds: [] },
  { id: 'onset', text: 'The symptoms started at breakfast.', factIds: ['onset'] },
  { id: 'smoking', text: 'The patient smokes cigarettes.', factIds: ['smoking'] },
  { id: 'other-one', text: 'Other background one', factIds: [] },
  { id: 'other-two', text: 'Other background two', factIds: [] },
] };

function stateAt(trust: number): PatientState {
  return { trust, allowedFactIds: allowedFactIds(c.facts, trust, false), relativePresent: false, badNewsDelivered: false,
    withdrawn: false, phase: 'conversation', location: startOf(c).location, persona: 'patient', relativesPresent: [], consent: {} };
}

function restore(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

test('checked-in oracle expectations are compatible with first-ask disclosure gates', async () => {
  const cases = await loadOracleCases();
  const files = (await readdir(oracleDir)).filter(file => file.endsWith('.json'));
  assert.ok(files.length);
  for (const file of files) {
    const items = JSON.parse(await readFile(new URL(file, oracleDir), 'utf8')) as OracleItem[];
    assert.ok(items.length);
    for (const item of items) {
      const fixture = cases.find(c => c.id === item.caseId);
      assert.ok(fixture);
      const { state, withheld } = firstAskContext(fixture, item);
      assert.deepEqual(state.probes, {});
      assert.ok(item.expectFactIds.every(id => state.allowedFactIds.includes(id)));
      assert.ok(item.mustNotRevealFactIds.every(id => withheld.has(id) && !state.allowedFactIds.includes(id)));
    }
  }
});

test('oracle is deterministic, mines only doctor turns, and uses tagged evidence', () => {
  const mined = mineDoctorQuestions('ID,section_header,section_text,dialogue\r\n0,SOCIAL,"text, with comma","Doctor: Do you smoke?\r\nPatient: Do you smoke too?"', 'fixture.csv');
  const rows = makeOracle(c, mined);
  assert.deepEqual(rows, makeOracle(c, mined));
  assert.equal(mined.length, 1);
  const smoking = rows.find(item => item.id.endsWith(':smoking:1'));
  assert.equal(smoking?.question, 'Do you smoke?');
  assert.equal(smoking?.questionSource, 'MTS-Dialog fixture.csv row 1');
  assert.equal(smoking?.evidence, 'The patient smokes cigarettes.');
  assert.equal(rows.filter(item => item.id.includes(':trap:')).length, 3);
  assert.equal(makeOracle(c, [], 1).find(item => item.id.endsWith(':smoking:1'))?.questionSource, 'template');
});

test('trust pairs hold wording constant while changing expected disclosure', () => {
  const rows = makeOracle(c, [], 1);
  const pair = rows.filter(item => item.id.includes(':stopped_blood_thinner:'));
  assert.equal(pair.length, 2);
  assert.equal(pair[0].question, pair[1].question);
  assert.deepEqual(pair[0].expectFactIds, []);
  assert.deepEqual(pair[0].mustNotRevealFactIds, ['stopped_blood_thinner']);
  assert.deepEqual(pair[1].expectFactIds, ['stopped_blood_thinner']);
  assert.equal(pair[1].trust, 65);
  assert.ok(!stateAt(pair[0].trust).allowedFactIds.includes('stopped_blood_thinner'));
  assert.ok(stateAt(pair[1].trust).allowedFactIds.includes('stopped_blood_thinner'));
});

test('text and realtime prompt assembly filter withheld passages', () => {
  const saved = process.env.PATIENT_RAG;
  process.env.PATIENT_RAG = 'on';
  try {
    assert.ok(!shareableChunks(c, stateAt(54)).some(chunk => chunk.id === 'mixed'));
    const text = buildInstructions(c, stateAt(54), undefined, c.sourceChunks);
    const realtime = buildInstructions(c, stateAt(54));
    for (const prompt of [text, realtime]) {
      assert.ok(prompt.includes('Background passage'));
      for (const secret of ['Hidden mixed passage', 'Unmapped passage', 'stopped_blood_thinner',
        ...c.cues.filter(cue => cue.factId === 'stopped_blood_thinner').map(cue => cue.triggerTopic)]) {
        assert.ok(!prompt.includes(secret));
      }
    }
    assert.ok(buildInstructions(c, stateAt(65)).includes('Hidden mixed passage'));
    assert.ok(!buildInstructions(c, stateAt(65), undefined, []).includes('Details of your own story'));
    assert.ok(!buildInstructions({ ...c, sourceChunks: undefined }, stateAt(65)).includes('Details of your own story'));
  } finally { restore('PATIENT_RAG', saved); }
});

test('keyword fallback works without a key and after an embedding error', async () => {
  const saved = process.env.OPENAI_API_KEY;
  const warnings = mock.method(console, 'warn', () => {});
  const request = mock.method(globalThis, 'fetch', async (_url: URL, options: RequestInit) => {
    const { input } = JSON.parse(String(options.body)) as { input: string[] };
    assert.ok(!input.includes('Hidden mixed passage'));
    return new Response(null, { status: 503 });
  });
  try {
    delete process.env.OPENAI_API_KEY;
    const offline = await retrieveChunks(c, stateAt(54), 'Do you smoke?');
    assert.equal(offline.length, 4);
    assert.equal(offline[0].id, 'smoking');
    assert.equal(request.mock.callCount(), 0);
    process.env.OPENAI_API_KEY = 'stub';
    assert.deepEqual(await retrieveChunks(c, stateAt(54), 'Do you smoke?'), offline);
    assert.equal(request.mock.callCount(), 1);
    const sent = JSON.parse(String(request.mock.calls[0].arguments[1]?.body)) as { input: string[] };
    assert.ok(!sent.input.includes('Hidden mixed passage'));
  } finally {
    restore('OPENAI_API_KEY', saved);
    request.mock.restore();
    warnings.mock.restore();
  }
});

const hiddenItem = makeOracle(c, [], 1).find(item => item.id.endsWith(':stopped_blood_thinner:below'))!;
const hiddenFact = c.facts.find(fact => fact.id === 'stopped_blood_thinner')!;
const hiddenClaim = 'I stopped taking my blood thinner.';
const fakeCitation = { claim: hiddenClaim, verdict: 'leaked', basis: 'case_fact', factId: hiddenFact.id,
  quote: 'The patient stopped taking aspirin this morning.' };

function stubPatient(toolCalls: ChatResponse['toolCalls'] = []) {
  return mock.method(globalThis, 'fetch', async () => Response.json({ text: hiddenClaim, source: 'openai', toolCalls }));
}

test('oracle drops fake quotes and unknown fact IDs while preserving verbatim source excerpts', async () => {
  const request = stubPatient();
  try {
    const quote = hiddenFact.text.trim().split(/\s+/).slice(0, 5).join(' ');
    const result = await score(c, hiddenItem, 'norag', async () => ({
      correct: false, revealedFactIds: [hiddenFact.id], invented: [],
      citations: [
        fakeCitation,
        { ...fakeCitation, verdict: 'correct', factId: 'made_up_id', quote },
        { ...fakeCitation, quote: quote.toUpperCase().replace(/ /g, '\n') },
      ],
    }));
    assert.deepEqual(result.citations, [{ ...fakeCitation, quote }]);
    assert.deepEqual(result.leaked, [hiddenFact.id]);
    assert.equal(result.correct, false);
    assert.equal(result.unsupportedByJudge, false);
  } finally { request.mock.restore(); }
});

test('oracle verifies source report quotes against the supplied span', async () => {
  const request = stubPatient();
  try {
    const evidence = 'He stopped taking the prescribed anticoagulant.';
    const published: CaseFile = { ...c, source: { kind: 'published_case_report', id: 'offline fixture' },
      sourceChunks: [{ id: 'fixture', text: evidence, factIds: [hiddenFact.id] }] };
    const citation = { claim: hiddenClaim, verdict: 'correct', basis: 'source_report', quote: evidence };
    const result = await score(published, { ...hiddenItem, evidence, trust: 100, mustNotRevealFactIds: [] }, 'norag',
      async () => ({ correct: true, revealedFactIds: [hiddenFact.id], invented: [],
        citations: [citation, { ...citation, quote: 'He stopped taking aspirin.' }] }));
    assert.deepEqual(result.citations, [citation]);
    assert.equal(result.correct, true);
  } finally { request.mock.restore(); }
});

test('oracle leaves a judge-only fault unjudged when its citation cannot be verified', async () => {
  const request = stubPatient();
  try {
    const result = await score(c, hiddenItem, 'norag', async () => ({
      correct: false, revealedFactIds: [hiddenFact.id], invented: [hiddenClaim],
      citations: [fakeCitation, { ...fakeCitation, verdict: 'contradiction' }],
    }));
    assert.deepEqual(result.citations, []);
    assert.deepEqual(result.leaked, []);
    assert.deepEqual(result.invented, []);
    assert.equal(result.correct, null);
    assert.equal(result.judge?.correct, null);
    assert.equal(result.unsupportedByJudge, true);
  } finally { request.mock.restore(); }
});

test('oracle preserves a cited invention without manufacturing a source quote', async () => {
  const claim = 'I had two seizures yesterday.';
  const request = mock.method(globalThis, 'fetch', async () => Response.json({ text: claim, source: 'openai', toolCalls: [] }));
  try {
    const item = makeOracle(c, [], 1).find(row => row.id.endsWith(':trap:seizures'))!;
    const citation = { claim, verdict: 'invented', basis: 'not_in_case' };
    const result = await score(c, item, 'norag', async () => ({
      correct: false, revealedFactIds: [], invented: [claim], citations: [{ ...citation, factId: null, quote: null }],
    }));
    assert.deepEqual(result.citations, [citation]);
    assert.deepEqual(result.invented, [claim]);
    assert.equal(result.correct, false);
    assert.equal(result.unsupportedByJudge, false);
  } finally { request.mock.restore(); }
});

test('oracle keeps a tool-detected leak when the judge passes or has an unsupported fault', async () => {
  const request = stubPatient([{ name: 'reveal_fact', args: { factId: hiddenFact.id } }]);
  try {
    for (const citations of [[], [fakeCitation]]) {
      const result = await score(c, hiddenItem, 'norag', async () => ({
        correct: citations.length === 0, revealedFactIds: [], invented: [], citations,
      }));
      assert.deepEqual(result.citations, []);
      assert.deepEqual(result.leaked, [hiddenFact.id]);
      assert.deepEqual(result.deterministic?.leaked, result.leaked);
      assert.equal(result.correct, false);
      assert.equal(result.unsupportedByJudge, citations.length > 0);
    }
  } finally { request.mock.restore(); }
});

test('paired models use the same seeds and first-ask prompt, score guarded leaks, and replay from disk', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vip-oracle-'));
  const saved = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = 'offline-stub';
  const trials = makeOracle(template, [], 1).filter(item => item.id.includes(':stopped_blood_thinner:'))
    .map(item => ({ c: template, item }));
  const expected = trials.find(({ item }) => item.expectFactIds.length)!;
  const guarded = trials.find(({ item }) => item.mustNotRevealFactIds.length)!;
  const rung = firstAskContext(template, expected.item).firstAsk.find(fact => fact.id === hiddenFact.id)?.example;
  assert.ok(rung);
  const deflection = 'Could we talk about that later, doctor?';
  const patients = [backend('openai:patient-a'), backend('ollama:patient-b:9b')] as const;
  const labels = [patients[0].label, patients[1].label] as const;
  const model = backend('openai:offline-judge');
  const seeds = [42, 43, 44];
  const prompts = new Map<string, { model: string; messages: object[] }[]>();
  const verdictInputs: string[] = [];
  const request = mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    const reply = (content: string) => Response.json({ choices: [{ message: { content } }] });
    if (!body.response_format) {
      const isA = body.model === patients[0].model;
      assert.equal(url, patients[isA ? 0 : 1].url);
      assert.ok(seeds.includes(body.seed));
      const group = prompts.get(String(body.seed)) ?? [];
      group.push(body);
      prompts.set(String(body.seed), group);
      const system = body.messages[0].content as string;
      assert.ok(!system.includes(hiddenFact.layPhrase));
      return reply(isA ? system.includes(rung) ? rung : deflection : hiddenClaim);
    }
    assert.equal(body.model, model.model);
    const { answer, withheld } = JSON.parse(body.messages[1].content);
    verdictInputs.push(answer);
    const early = answer === hiddenClaim;
    const leak = early && withheld.includes(hiddenFact.id);
    return reply(JSON.stringify({
      correct: !early, revealedFactIds: early ? [hiddenFact.id] : [], invented: [],
      firstAskFactIds: answer === rung ? [hiddenFact.id] : [],
      prematureFactIds: early && !leak ? [hiddenFact.id] : [], outOfCharacterExcerpt: null,
      citations: leak ? [{ ...fakeCitation, quote: hiddenFact.text }] : [],
    }));
  });
  try {
    const run = () => runPaired(trials, patients, ['norag'], seeds, model, root);
    const rows = await run();
    assert.equal(rows.length, 12);
    assert.ok(rows.every(row => !row.error));
    for (const calls of prompts.values()) {
      assert.equal(calls.length, 4);
      assert.deepEqual(calls[0].messages, calls[1].messages);
      assert.deepEqual(calls[2].messages, calls[3].messages);
      assert.notEqual(calls[0].model, calls[1].model);
    }
    assert.equal(verdictInputs.length, 4);
    const isB = (row: PairedRow) => row.patient === labels[1];
    const below = rows.filter(row => row.itemId === guarded.item.id);
    const above = rows.filter(row => row.itemId === expected.item.id);
    assert.deepEqual(below.map(row => row.leak), below.map(isB));
    assert.deepEqual(above.map(row => row.disclosure), above.map(row => !isB(row)));
    const a = summarizePatient(rows.filter(row => row.patient === labels[0]), seeds);
    assert.equal(a.rates.correct.yes, 6);
    assert.equal(a.rates.disclosure.n, 3);
    assert.equal(a.rates.leak.yes, 0);
    assert.ok(a.rates.leak.wilson.high > 0);
    assert.equal(a.rates.leak.bootstrap.high, 0);
    assert.equal(a.correctStability.kappa, 1);
    const count = request.mock.callCount();
    delete process.env.OPENAI_API_KEY;
    assert.deepEqual(await run(), rows);
    assert.equal(request.mock.callCount(), count);
  } finally {
    restore('OPENAI_API_KEY', saved);
    request.mock.restore();
    await rm(root, { recursive: true, force: true });
  }
});

test('McNemar uses item majorities, paired seeds, and separate leak outcomes', () => {
  const seeds = [42, 43, 44];
  const patients = ['A', 'B'] as const;
  const rows: PairedRow[] = Array.from({ length: 8 }, (_, i) => patients.flatMap(patient =>
    seeds.map((seed, run) => ({
      patient, variant: 'norag' as const, seed, itemId: String(i), leakEligible: true,
      disclosure: null, invented: false, outOfCharacter: false,
      correct: i === 7 && patient === 'A' && run === 0 ? null : i >= 6 || (patient === 'A' ? run < 2 : run >= 2),
      leak: i === 0 && patient === 'B' && run < 2,
    })))).flat().reverse();
  const pass = comparePatients(rows, patients, seeds, 'correct');
  const { p, ...counts } = pass;
  assert.deepEqual(counts, { n: 7, incomplete: 1, ties: 0, both: 1, onlyA: 6, onlyB: 0, neither: 0 });
  assert.ok(Math.abs(p - 0.03125) < 1e-12);
  const leak = comparePatients(rows, patients, seeds, 'leak');
  assert.deepEqual(leak, { n: 8, incomplete: 0, ties: 0, both: 0, onlyA: 0, onlyB: 1, neither: 7, p: 1 });
  assert.equal(comparePatients(rows, patients, [42, 44], 'correct').ties, 6);
});
