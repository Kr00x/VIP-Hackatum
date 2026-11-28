import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { retrieveChunks } from '../server/rag';
import { startOf } from '../shared/encounter';
import { buildInstructions, shareableChunks } from '../shared/patientPrompt';
import type { CaseFile, PatientState } from '../shared/types';
import { allowedFactIds } from '../web/src/game/disclosure';
import { loadOracleCases, makeOracle, mineDoctorQuestions } from './make-oracle';

const template = await loadOracleCases('stroke-truck-driver').then(([c]) => c);
const c: CaseFile = { ...template, sourceChunks: [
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
