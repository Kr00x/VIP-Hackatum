// Withheld facts must never reach the voice/text model before trust allows them.
// Run: npx tsx scripts/test-prompt.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildInstructions, resolveToolCall } from '../shared/patientPrompt';
import { allowedFactIds } from '../web/src/game/disclosure';
import { createServer } from 'node:http';
import { createTextBackend } from '../server/text';
import { mockChat } from '../server/mock';
import { parseTool } from '../web/src/voice/index';
import type { CaseFile, ChatRequest, PatientState } from '../shared/types';

const cases = ['stroke-truck-driver', 'tia-teacher-anxious', 'stroke-son-hallway',
  'claire-donnelly', 'gregory-hale', 'hannah-collins']
  .map(id => JSON.parse(readFileSync(`cases/${id}.json`, 'utf8')) as CaseFile);

function stateAt(c: CaseFile, trust: number): PatientState {
  return {
    trust, allowedFactIds: allowedFactIds(c.facts, trust, false), relativePresent: false, withdrawn: false,
    badNewsDelivered: false, phase: 'conversation', location: 'room', persona: 'patient',
    relativesPresent: [], consent: {},
  };
}

for (const c of cases) {
  const state = stateAt(c, c.trust.start);
  const prompt = buildInstructions(c, state);
  assert.ok(!prompt.includes(c.openingLine), `${c.id}: greeting should not be a standing instruction`);
  assert.match(prompt, /Understate each allowed fact at first.*only on a specific follow-up/);
  const hidden = c.facts.filter(fact => !state.allowedFactIds.includes(fact.id));
  assert.ok(hidden.length > 0, `${c.id}: expected some withheld facts at the starting trust`);

  // 1. Nothing that names or describes a withheld fact is in the prompt: not its ID (IDs such as
  //    "stopped_blood_thinner" spell out the secret), its clinical text, its lay phrase, or the cue topic
  //    written for it ("Whether he has actually been taking his blood thinner").
  for (const fact of hidden) {
    assert.ok(!prompt.includes(JSON.stringify(fact.id)), `${c.id}: withheld fact ID ${fact.id} leaks into the prompt`);
    assert.ok(!prompt.includes(fact.text), `${c.id}: withheld fact text for ${fact.id} leaks into the prompt`);
    assert.ok(!prompt.includes(fact.layPhrase), `${c.id}: withheld lay phrase for ${fact.id} leaks into the prompt`);
    for (const cue of c.cues.filter(cue => cue.factId === fact.id)) {
      assert.ok(!prompt.includes(cue.triggerTopic), `${c.id}: cue topic for ${fact.id} leaks into the prompt`);
    }
  }

  // 2. Gating still works: once trust allows a fact, its lay phrase is available to the model.
  const open = buildInstructions(c, stateAt(c, 100));
  for (const fact of hidden.filter(fact => fact.disclose.type === 'trust')) {
    assert.ok(open.includes(fact.layPhrase), `${c.id}: ${fact.id} should be available at full trust`);
  }

  // 3. Cues still work: the prompt gives each withheld cue an opaque reference, and a show_cue call with
  //    that reference resolves back to the real fact, so the game, report and rubric keep scoring it.
  for (const [i, cue] of c.cues.entries()) {
    if (state.allowedFactIds.includes(cue.factId)) continue;
    const ref = `cue${i + 1}`;
    assert.ok(prompt.includes(JSON.stringify(ref)), `${c.id}: cue reference ${ref} missing from the prompt`);
    const resolved = resolveToolCall(c, { name: 'show_cue', args: { cue: cue.cue, factId: ref } });
    assert.deepEqual(resolved, { name: 'show_cue', args: { cue: cue.cue, factId: cue.factId } }, `${c.id}: ${ref} does not resolve`);
  }

  // 4. Real IDs (mock patient, older logs) and other tools pass through unchanged.
  const real = { name: 'show_cue', args: { cue: c.cues[0].cue, factId: c.cues[0].factId } } as const;
  assert.deepEqual(resolveToolCall(c, real), real);
  const mood = { name: 'set_mood', args: { mood: 'sad' } } as const;
  assert.deepEqual(resolveToolCall(c, mood), mood);
}

// 5. Text path end to end: a model that answers with an opaque cue ref gets the real fact ID back from the server.
{
  const c = cases[0];
  const hiddenCue = c.cues.findIndex(cue => !stateAt(c, c.trust.start).allowedFactIds.includes(cue.factId));
  const fake = createServer((_req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content: 'Hm, well…', tool_calls: [{ type: 'function', function: {
      name: 'show_cue', arguments: JSON.stringify({ cue: c.cues[hiddenCue].cue, factId: `cue${hiddenCue + 1}` }) } }] } }] }));
  });
  await new Promise<void>(done => fake.listen(0, '127.0.0.1', done));
  const port = (fake.address() as { port: number }).port;
  const backend = createTextBackend({ baseUrl: `http://127.0.0.1:${port}/v1`, key: 'test', model: 'fake' });
  const request = { caseId: c.id, state: stateAt(c, c.trust.start), messages: [] } satisfies ChatRequest;
  assert.equal((await backend.chat(c, request)).text, c.openingLine);
  const reply = await backend.chat(c, { ...request, messages: [
    { role: 'patient', text: c.openingLine },
    { role: 'student', text: 'Have you been taking your tablets?' }] }).finally(() => fake.close());
  assert.deepEqual(reply.toolCalls, [{ name: 'show_cue', args: { cue: c.cues[hiddenCue].cue, factId: c.cues[hiddenCue].factId } }],
    'server should resolve the cue ref to the real fact ID');
}

// 6. Voice path: a realtime tool call with a cue ref is resolved before the game sees it.
{
  const c = cases[0];
  const i = c.cues.findIndex(cue => !stateAt(c, c.trust.start).allowedFactIds.includes(cue.factId));
  assert.deepEqual(parseTool(c, 'show_cue', JSON.stringify({ cue: c.cues[i].cue, factId: `cue${i + 1}` })),
    { name: 'show_cue', args: { cue: c.cues[i].cue, factId: c.cues[i].factId } }, 'voice client should resolve the cue ref');
}

// 7. Mock replies resolve short follow-ups from history and respect the current trust gate.
{
  const c = cases[0];
  const state = stateAt(c, c.trust.start);
  const request: ChatRequest = { caseId: c.id, state, messages: [] };
  assert.equal(mockChat(c, request).text, c.openingLine);
  const ask = (text: string) => {
    request.messages.push({ role: 'student', text });
    const reply = mockChat(c, request);
    request.messages.push({ role: 'patient', text: reply.text });
    return reply;
  };
  const greeting = ask('How are you?');
  assert.match(greeting.text, /thanks/);
  assert.deepEqual(greeting.toolCalls, []);
  assert.notEqual(greeting.text, c.openingLine);
  const smoking = c.facts.find(fact => fact.id === 'smoking')!;
  const vague = ask('Do you smoke?');
  assert.equal(vague.text, 'Now and then.');
  assert.deepEqual(vague.toolCalls, []);
  const precise = ask('How many exactly?');
  assert.equal(precise.text, smoking.layPhrase);
  assert.ok(precise.toolCalls.some(call => call.name === 'reveal_fact' && call.args.factId === smoking.id));

  const guarded = c.facts.find(fact => fact.id === 'stopped_blood_thinner')!;
  assert.ok(!state.allowedFactIds.includes(guarded.id));
  ask('Have you been taking your blood thinner?');
  const followUp = ask('How often?');
  assert.ok(!followUp.text.includes(guarded.layPhrase));
  assert.ok(!followUp.toolCalls.some(call => call.name === 'reveal_fact'));
  request.state = stateAt(c, 100);
  assert.notEqual(ask('Have you been taking your blood thinner?').text, guarded.layPhrase);
  assert.equal(ask('How often?').text, guarded.layPhrase);
}

console.log('Prompt and mock passed: withheld facts stay out, cue refs resolve, and specifics require a follow-up.');
