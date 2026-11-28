// Live clinical note: extraction, fallback and comparison with the case file. Run: npx tsx scripts/test-note.ts
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { compareNote, noteFor, noteFromFacts, parseNote } from '../server/note';
import { createTextBackend } from '../server/text';
import { emptyNote, noteItemCount } from '../shared/note';
import type { CaseFile, TranscriptTurn } from '../shared/types';

const stroke = JSON.parse(readFileSync('cases/stroke-truck-driver.json', 'utf8')) as CaseFile;

// parseNote accepts only the full section shape with string arrays.
assert.equal(parseNote('not json'), undefined);
assert.equal(parseNote('{"medications":"x"}'), undefined);
const parsed = parseNote(JSON.stringify({ ...emptyNote(), medications: ['Apixaban, stopped'] }));
assert.deepEqual(parsed?.medications, ['Apixaban, stopped']);

// Fallback: built from revealed facts only, never from the whole case file.
assert.equal(noteItemCount(noteFromFacts(stroke, [], [])), 0, 'nothing said, nothing noted');
const revealed = noteFromFacts(stroke, [], ['stopped_blood_thinner']);
assert.equal(revealed.medications.length, 1, 'a revealed medication fact lands under Medications');
assert.equal(noteItemCount(revealed), 1);

// Fallback also picks up facts the patient said aloud without a reveal_fact call.
const said: TranscriptTurn[] = [{ t: 1, speaker: 'patient', text: 'Four beers most nights. Yeah, pretty much every night, if I’m honest.' }];
assert.equal(noteFromFacts(stroke, said, []).social.length, 1, 'spoken alcohol fact lands under Social history');

// Comparison: captured facts, coverage, and lines the case file does not support.
const note = { ...emptyNote(), medications: ['Stopped his blood thinner a few months ago'], past_history: ['Allergic to penicillin'] };
const check = compareNote(stroke, note);
assert.equal(check.facts.find(f => f.id === 'stopped_blood_thinner')?.captured, true);
assert.equal(check.facts.find(f => f.id === 'alcohol')?.captured, false);
assert.deepEqual(check.unsupported, [{ section: 'past_history', line: 'Allergic to penicillin' }]);
assert.equal(compareNote(stroke, emptyNote()).coverage, 0, 'empty note: 0 % coverage, no crash');
assert.ok(check.coverage > 0 && check.coverage < 100);

// End to end through the text backend: model output is used; garbage falls back to the revealed facts.
async function withFake(reply: string, run: (backend: ReturnType<typeof createTextBackend>) => Promise<void>) {
  const fake = createServer((_req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content: reply } }] }));
  });
  await new Promise<void>(done => fake.listen(0, '127.0.0.1', done));
  try {
    const port = (fake.address() as { port: number }).port;
    await run(createTextBackend({ baseUrl: `http://127.0.0.1:${port}/v1`, key: 'test', model: 'fake' }));
  } finally {
    fake.close();
  }
}
const request = { caseId: stroke.id, transcript: said, revealedFactIds: ['stopped_blood_thinner'] };
await withFake(JSON.stringify({ ...emptyNote(), presenting_complaint: ['Left arm weakness since yesterday'] }), async backend => {
  const result = await noteFor(backend, stroke, request);
  assert.equal(result.source, 'llm');
  assert.deepEqual(result.note.presenting_complaint, ['Left arm weakness since yesterday']);
});
await withFake('I am not JSON', async backend => {
  const result = await noteFor(backend, stroke, request);
  assert.equal(result.source, 'facts');
  assert.equal(result.note.medications.length, 1);
});
assert.equal((await noteFor(undefined, stroke, request)).source, 'facts', 'no text model: fallback');

console.log('Note passed: parse, fallback from revealed/spoken facts, comparison, model and fallback paths.');
