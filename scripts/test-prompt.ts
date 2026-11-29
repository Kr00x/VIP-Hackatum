// Withheld facts must never reach the voice/text model before trust allows them.
// Run: npx tsx scripts/test-prompt.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildInstructions, resolveToolCall } from '../shared/patientPrompt';
import { validateCase } from '../shared/caseValidate';
import { disclosureStyles } from '../shared/disclosure';
import { FEMALE_VOICES, MALE_VOICES, REALTIME_VOICES, voiceFor, voiceGender } from '../shared/voices';
import { allowedFactIds } from '../web/src/game/disclosure';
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

{
  const c = cases[0];
  const state = { ...stateAt(c, 45), mood: 'fear' } satisfies PatientState;
  const patient = buildInstructions(c, state);
  assert.match(patient, /^# Voice\n- Speak like an ordinary person in hospital\./m);
  assert.match(patient, /^Right now you feel: anxious, cautious\.$/m);
  assert.equal(patient, buildInstructions(c, { ...state, trust: 46 }));
  const guarded = buildInstructions(c, { ...state, trust: 25, mood: 'angry', withdrawn: true });
  assert.notEqual(patient, buildInstructions(c, { ...state, trust: 25 }));
  assert.match(guarded, /^Right now you feel: angry, guarded and irritable, and withdrawn\.$/m);
  const newsState = { ...state, trust: 70, mood: 'sad', badNewsDelivered: true } satisfies PatientState;
  assert.match(buildInstructions(c, newsState),
    /^Right now you feel: sad, open and trusting\. You just heard devastating news: you are crying or close to tears for the next few turns\.$/m);
  assert.doesNotMatch(buildInstructions(c, { ...newsState, recentBadNews: false }), /you are crying or close to tears/);

  const hallway = cases[2];
  const relativeState = { ...newsState, persona: 'tom', phase: 'hallway' } satisfies PatientState;
  const relative = buildInstructions(hallway, relativeState);
  const voiceBlock = /^# Voice(?:\n- [^\n]+)+/m;
  assert.equal(relative.match(voiceBlock)?.[0], patient.match(voiceBlock)?.[0]);
  assert.doesNotMatch(relative, /Right now you feel/);
  assert.match(buildInstructions(hallway, { ...relativeState, relativeMoods: { tom: 'angry' } }),
    /^Right now you feel: angry\.$/m);
}

{
  for (const preferred of ['unknown', undefined, 'alloy', ...FEMALE_VOICES, ...MALE_VOICES]) {
    for (const sex of ['F', 'M', undefined] as const) {
      const voice = voiceFor(sex, preferred);
      assert.ok(REALTIME_VOICES.includes(voice));
      const gender = voiceGender(voice);
      assert.ok(!sex || !gender || gender === sex, `${sex}: ${voice} does not fit`);
    }
  }
  assert.equal(voiceFor('M', 'onyx'), 'cedar');
  assert.equal(voiceFor('M', 'fable'), 'ash');
  assert.equal(voiceFor('F', 'nova'), 'marin');
  assert.equal(voiceGender('onyx'), 'M');
  assert.equal(voiceGender('fable'), 'M');
  assert.equal(voiceGender('nova'), 'F');

  for (const c of [cases[0], cases[2]]) {
    assert.equal(c.patient.voice, 'cedar');
    assert.equal(c.record.relatives.find(r => r.id === 'linda')?.voice, 'marin');
    assert.equal(c.record.relatives.find(r => r.id === 'tom')?.voice, 'ash');
  }
  const invalid = structuredClone(cases[0]);
  invalid.patient.voice = 'onyx';
  assert.throws(() => validateCase(invalid, invalid.id), /patient\.voice/);
  invalid.patient.voice = 'cedar';
  invalid.record.relatives[0].voice = 'nova';
  assert.throws(() => validateCase(invalid, invalid.id), /relatives\[0\]\.voice/);
}

for (const c of cases) {
  const state = stateAt(c, c.trust.start);
  const prompt = buildInstructions(c, state);
  assert.ok(!prompt.includes(c.openingLine), `${c.id}: greeting should not be a standing instruction`);
  assert.deepEqual(prompt.match(/^# .+$/gm), [
    '# Role and Objective', '# Personality and Tone', '# Voice',
    ...(c.patient.lifeStory?.length ? ['# About you (everyday facts you share freely when asked)'] : []), '# What you know',
    '# Variety', '# Staying in role', '# Unclear audio', '# Tools', '# Situation',
  ]);
  assert.match(prompt, /# Variety\n- Never repeat a sentence you already said or reuse your opening line/);
  assert.match(prompt, /# Staying in role\n- If asked whether you are an AI, bot, or actor.*return to your worry/);
  assert.match(prompt, /# Unclear audio\n- If you did not understand the doctor, ask them to repeat/);
  assert.match(prompt, /Give ordinary listed facts in full on the first fitting question/);
  assert.doesNotMatch(prompt, /A bit tired lately|Nothing special|Examples of vague first answers/);
  assert.doesNotMatch(prompt.split('\n').filter(line => !line.startsWith('- your smoking [')).join('\n'), /Now and then/i);
  const hidden = c.facts.filter(fact => !state.allowedFactIds.includes(fact.id));
  assert.ok(hidden.length > 0, `${c.id}: expected some withheld facts at the starting trust`);

  // 1. Nothing that names or describes a withheld fact is in the prompt: not its ID (IDs such as
  //    "stopped_blood_thinner" spell out the secret), its clinical text, its lay phrase, or the cue topic
  //    written for it ("Whether he has actually been taking his blood thinner").
  for (const fact of hidden) {
    assert.ok(!prompt.includes(JSON.stringify(fact.id)), `${c.id}: withheld fact ID ${fact.id} leaks into the prompt`);
    assert.ok(!prompt.includes(fact.text), `${c.id}: withheld fact text for ${fact.id} leaks into the prompt`);
    assert.ok(!prompt.includes(fact.layPhrase), `${c.id}: withheld lay phrase for ${fact.id} leaks into the prompt`);
    for (const reply of fact.ladder ?? []) assert.ok(!prompt.includes(reply), `${c.id}: withheld ladder for ${fact.id}`);
    for (const cue of c.cues.filter(cue => cue.factId === fact.id)) {
      assert.ok(!prompt.includes(cue.triggerTopic), `${c.id}: cue topic for ${fact.id} leaks into the prompt`);
    }
  }

  // 2. Trust opens the first reply. Ladder facts also need enough probes for the full reply.
  const trusting = stateAt(c, 100);
  const open = buildInstructions(c, trusting, [], [], { disclosure: 'keywords' });
  const styles = disclosureStyles(c);
  for (const fact of hidden.filter(fact => fact.disclose.type === 'trust')) {
    const style = styles.get(fact.id);
    if (style !== 'direct') {
      if (style === 'ladder') assert.ok(open.includes(fact.ladder![0]));
      assert.ok(!open.includes(fact.layPhrase));
      const probed = buildInstructions(c, { ...trusting, probes: { [fact.id]: style === 'ladder' ? 2 : 1 } }, [], [], { disclosure: 'keywords' });
      assert.ok(probed.includes(fact.layPhrase));
    } else {
      assert.ok(open.includes(fact.layPhrase), `${c.id}: ${fact.id} should be available at full trust`);
    }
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
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ choices: [{ message: { content: 'Hm, well…', tool_calls: [{ type: 'function', function: {
    name: 'show_cue', arguments: JSON.stringify({ cue: c.cues[hiddenCue].cue, factId: `cue${hiddenCue + 1}` }) } }] } }] });
  const backend = createTextBackend({ baseUrl: 'https://example.invalid/v1', key: 'test', model: 'fake' });
  const request = { caseId: c.id, state: stateAt(c, c.trust.start), messages: [] } satisfies ChatRequest;
  assert.equal((await backend.chat(c, request)).text, c.openingLine);
  const reply = await backend.chat(c, { ...request, messages: [
    { role: 'patient', text: c.openingLine },
    { role: 'student', text: 'Have you been taking your tablets?' }] }).finally(() => { globalThis.fetch = originalFetch; });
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

console.log('Prompt and mock passed: voice delivery, mood and trust bands, voice compatibility, and fact disclosure.');
const occupationCase = JSON.parse(readFileSync('cases/stroke-truck-driver.json', 'utf8')) as CaseFile;
for (const c of cases) {
  const initial = stateAt(c, 45);
  const prompt = buildInstructions(c, initial);
  assert.match(prompt, /sensations, limitations or treatments/);
  assert.match(prompt, /never.*always/i);
  if (!c.badNews) continue;
  assert.ok(!prompt.includes(c.badNews.news));
  const reconnected = buildInstructions(c, { ...initial, badNewsDelivered: true }, []);
  assert.ok(reconnected.includes('The doctor has told you: ' + c.badNews.news));
}
const firstSmokingPrompt = buildInstructions(occupationCase, stateAt(occupationCase, 60), [], [], { realtime: true, disclosure: 'observer' });
assert.match(firstSmokingPrompt, /never rule out an unlisted amount, frequency or duration/i);
for (const [occupation, expected] of [['Long-haul truck driver', 'a long-haul truck driver'], ['Library assistant', 'a library assistant'], ['Architect', 'an architect'], ['University lecturer', 'a university lecturer']]) {
  occupationCase.patient.occupation = occupation;
  assert.ok(buildInstructions(occupationCase, stateAt(occupationCase, 45)).split('\n')[1].includes(expected), occupation);
}
for (const id of ['gregory-hale', 'claire-donnelly']) {
  const c = cases.find(c => c.id === id)!;
  const guarded = buildInstructions(c, stateAt(c, 15)).split('\n').find(line => line.startsWith('- Guarded topics:'));
  assert.ok(guarded && !/your symptoms|your past health/.test(guarded), id);
}
