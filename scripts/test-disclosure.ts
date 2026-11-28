import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { validateCase } from '../shared/caseValidate';
import { disclosureStyles, pressure, probeFacts, rung, typicalHiddenTopic } from '../shared/disclosure';
import { buildInstructions, resolveToolCall, shareableChunks } from '../shared/patientPrompt';
import type { CaseFile, PatientState } from '../shared/types';
import { bus } from '../web/src/bus';
import { allowedFactIds } from '../web/src/game/disclosure';
import { createGame } from '../web/src/game/index';

const c = JSON.parse(readFileSync('cases/stroke-truck-driver.json', 'utf8')) as CaseFile;
const smoking = c.facts.find(fact => fact.id === 'smoking')!;
const alcohol = c.facts.find(fact => fact.id === 'alcohol')!;
const bloodThinner = c.facts.find(fact => fact.id === 'stopped_blood_thinner')!;
const [first, second] = smoking.ladder!;
const press = 'Please be honest, exactly how many? It matters for your stroke risk.';

assert.deepEqual(probeFacts(c, 'Do you smoke?'), ['smoking']);
assert.deepEqual(probeFacts(c, 'Rauchen Sie?'), ['smoking']);
assert.deepEqual(probeFacts(c, 'How many a day?', ['smoking']), ['smoking']);
assert.deepEqual(probeFacts(c, press, ['smoking']), ['smoking']);
assert.deepEqual(probeFacts(c, 'How much wine?', ['smoking']), ['alcohol']);
assert.deepEqual(probeFacts(c, 'Do you take your Blutverdünner daily?'), [bloodThinner.id]);
assert.deepEqual(probeFacts(c, 'What is your name?', ['smoking']), []);
for (const wording of [press, 'Are you sure?', 'Really?', 'I need to know.', 'Honestly?', 'This is important for your care.']) {
  assert.ok(pressure(wording), wording);
}
assert.ok(!pressure('Do you smoke?'));
assert.deepEqual([0, 1, 2, 3].map(probes => rung(smoking, probes, false)), [0, 1, 2, 2]);
assert.equal(rung(smoking, 0, true), 2);

const game = createGame();
let latest: PatientState | undefined;
const off = bus.on('patient:state', state => { latest = state; });
const ask = (text: string) => bus.emit('transcript', { speaker: 'student', t: Date.now(), text });
const knowledge = (caseFile: CaseFile, state: PatientState) => buildInstructions(caseFile, state)
  .split('\n\n').find(part => part.startsWith('# What you know'))!;

try {
  game.start(c, 'test', c.setting);
  const zero = knowledge(c, game.getState());
  assert.ok(zero.includes(first) && !zero.includes(second));
  assert.ok(!buildInstructions(c, game.getState()).includes(smoking.layPhrase), 'collateral must also be gated');

  ask('Do you smoke?');
  assert.equal(latest?.probes?.smoking, 1);
  const one = knowledge(c, game.getState());
  assert.ok(!one.includes(first) && one.includes(second) && !one.includes(smoking.layPhrase));

  ask('How many a day?');
  assert.equal(latest?.probes?.smoking, 2);
  const two = knowledge(c, game.getState());
  assert.ok(!two.includes(first) && !two.includes(second) && two.includes(smoking.layPhrase));
  assert.match(two, /only on a specific follow-up .* or if asked again/);

  ask(press);
  assert.equal(latest?.probes?.smoking, 4);
  assert.deepEqual(latest?.probes, { smoking: 4 });
  const before = latest;
  ask('What is your name?');
  ask('How often?');
  ask('That is exactly right.');
  assert.equal(latest, before);
  ask('Rauchen Sie?');
  assert.deepEqual(latest?.probes, { smoking: 5 });
  assert.deepEqual(before?.probes, { smoking: 4 }, 'published state is a snapshot');

  ask('Do you drink beer?');
  ask('How much, honestly?');
  const state = game.getState();
  assert.equal(state.probes?.alcohol, 3);
  assert.ok(!state.allowedFactIds.includes(alcohol.id));
  const guarded = buildInstructions(c, state);
  for (const withheld of [alcohol.text, alcohol.layPhrase, ...alcohol.ladder!]) {
    assert.ok(!guarded.includes(withheld));
  }

  const open = { ...state, trust: 100, allowedFactIds: allowedFactIds(c.facts, 100, true), probes: {} };
  assert.ok(buildInstructions(c, open).includes(bloodThinner.ladder![0]));
  assert.ok(!buildInstructions(c, open).includes(bloodThinner.id));
  const twoMedProbes = { ...open, probes: { [bloodThinner.id]: 2 } };
  assert.ok(buildInstructions(c, twoMedProbes).includes(bloodThinner.layPhrase), 'third specific question can reveal the critical fact');
  const factRef = `fact${c.facts.indexOf(bloodThinner) + 1}`;
  assert.deepEqual(resolveToolCall(c, { name: 'reveal_fact', args: { factId: factRef } }),
    { name: 'reveal_fact', args: { factId: bloodThinner.id } });

  const collateral = { ...open, persona: 'linda', phase: 'aside' } satisfies PatientState;
  assert.ok(buildInstructions(c, collateral).includes(first));
  assert.ok(!buildInstructions(c, collateral).includes(smoking.layPhrase));
  const grounded = { ...c, sourceChunks: [{ id: 'smoking-source', text: smoking.text, factIds: ['smoking'] }] };
  assert.deepEqual(shareableChunks(grounded, open), []);
  assert.ok(!buildInstructions(grounded, open, undefined, grounded.sourceChunks).includes(smoking.text));

  const firstProbes = { [smoking.id]: 1, [bloodThinner.id]: 1 };
  console.log(`\nStroke truck driver, probes 0 (trust 100)\n${knowledge(c, open)}`);
  console.log(`\nStroke truck driver, one probe each on smoking and medication (trust 100)\n${knowledge(c, { ...open, probes: firstProbes })}\n`);

  const plain = structuredClone(c);
  for (const fact of plain.facts) delete fact.ladder;
  assert.equal([...disclosureStyles(plain).values()].filter(style => style === 'vague').length, 2);
  plain.facts.find(fact => fact.id === smoking.id)!.style = 'vague';
  plain.facts.find(fact => fact.id === bloodThinner.id)!.style = 'vague';
  validateCase(plain, plain.id);
  assert.match(knowledge(plain, open), /Vague topics: how you take your medicines, your smoking/);
  for (const fact of [smoking, bloodThinner]) {
    assert.equal(disclosureStyles(plain).get(fact.id), 'vague');
    const before = buildInstructions(plain, open);
    assert.ok(!before.includes(fact.text) && !before.includes(fact.layPhrase));
    assert.ok(buildInstructions(plain, { ...open, probes: firstProbes }).includes(fact.layPhrase));
  }
  console.log(`Stroke truck driver with explicit vague styles, probes 0\n${knowledge(plain, open)}`);
  console.log(`\nStroke truck driver with explicit vague styles, one probe each\n${knowledge(plain, { ...open, probes: firstProbes })}\n`);

  const overrides = structuredClone(c);
  overrides.facts.find(fact => fact.id === smoking.id)!.style = 'direct';
  overrides.facts[0].style = 'vague';
  assert.equal(disclosureStyles(overrides).get(smoking.id), 'direct');
  assert.equal(disclosureStyles(overrides).get(overrides.facts[0].id), 'direct');
  assert.ok(knowledge(overrides, open).includes(smoking.layPhrase));
  assert.ok(!knowledge(overrides, open).includes(first));

  let total = 0;
  let hidden = 0;
  for (const file of readdirSync('cases').filter(file => file.endsWith('.json'))) {
    const example = JSON.parse(readFileSync(`cases/${file}`, 'utf8')) as CaseFile;
    const styles = disclosureStyles(example);
    assert.deepEqual(styles, disclosureStyles(example));
    const state = { ...open, allowedFactIds: example.facts.map(fact => fact.id) };
    const prompt = buildInstructions(example, state);
    const count = [...styles.values()].filter(style => style !== 'direct').length;
    assert.ok(count >= 1 && count <= Math.ceil(example.facts.length * 0.25), example.id);
    assert.equal(styles.get(example.facts.find(fact => fact.category === 'complaint')!.id), 'direct');
    for (const fact of example.facts) {
      if (styles.get(fact.id) === 'direct') {
        assert.ok(prompt.includes(fact.layPhrase), fact.id);
      } else {
        assert.ok(fact.critical || typicalHiddenTopic(fact), fact.id);
        assert.ok(!prompt.includes(fact.layPhrase) && !prompt.includes(fact.text), fact.id);
      }
    }
    assert.equal(styles.get('left_facial_droop') ?? 'direct', 'direct');
    total += example.facts.length;
    hidden += count;
    console.log(`${example.id}: ${(['direct', 'vague', 'ladder'] as const)
      .map(style => `${style}: ${[...styles].filter(([, value]) => value === style).map(([id]) => id).join(', ') || 'none'}`)
      .join(' | ')}`);
  }
  assert.ok(hidden / total >= 0.15 && hidden / total <= 0.25, `${hidden} of ${total} facts are hidden`);
} finally {
  game.stop();
  off();
}

const invalidStyle = structuredClone(c);
Object.assign(invalidStyle.facts[0], { style: 'evasive' });
assert.throws(() => validateCase(invalidStyle, c.id), /\.style/);

for (const ladder of [[], ['I smoke twenty a day.'], ['A pack a day.'], ['x'.repeat(121)]]) {
  const invalid = structuredClone(c);
  invalid.facts.find(fact => fact.id === smoking.id)!.ladder = ladder;
  assert.throws(() => validateCase(invalid, c.id), /\.ladder/);
}

console.log('Disclosure passed: shared probes, pressure, trust, collateral, source grounding, and ladder validation.');
