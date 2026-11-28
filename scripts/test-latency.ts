// Latency settings of the realtime voice session. Run: npx tsx scripts/test-latency.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createOpenAI } from '../server/openai';
import { buildInstructions } from '../shared/patientPrompt';
import type { CaseFile, PatientState } from '../shared/types';

const c = JSON.parse(readFileSync('cases/stroke-truck-driver.json', 'utf8')) as CaseFile;
const state = { trust: 45, allowedFactIds: [], relativePresent: false, withdrawn: false, badNewsDelivered: false,
  phase: 'conversation', location: 'bedside', persona: 'patient', relativesPresent: [], consent: {} } as unknown as PatientState;

async function sessionSent(env: Record<string, string | undefined>) {
  const saved = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  // process.env turns undefined into the string "undefined", so unset keys are deleted instead.
  const apply = (values: Record<string, string | undefined>) => {
    for (const [key, value] of Object.entries(values)) value === undefined ? delete process.env[key] : (process.env[key] = value);
  };
  apply(env);
  let body: FormData | undefined;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, init?: { body?: FormData }) => {
    body = init?.body;
    return new Response('v=0 fake-answer-sdp', { status: 201 });
  }) as typeof fetch;
  try {
    await createOpenAI({ key: 'test', realtimeModel: 'gpt-realtime-2.1', transcribeModel: 'gpt-4o-mini-transcribe' })
      .realtime(c, state, 'v=0 fake-offer-sdp');
  } finally {
    globalThis.fetch = realFetch;
    apply(saved);
  }
  return JSON.parse(String(body?.get('session')));
}

// Defaults: fastest reasoning, and turn detection that answers promptly without cutting into mid-sentence pauses.
const session = await sessionSent({ OPENAI_REALTIME_REASONING: undefined, OPENAI_TURN_EAGERNESS: undefined });
assert.deepEqual(session.reasoning, { effort: 'minimal' }, 'reasoning effort should default to minimal');
assert.equal(session.audio.input.turn_detection.type, 'semantic_vad');
assert.equal(session.audio.input.turn_detection.eagerness, 'medium');

// Both can be tuned from .env without code changes.
const tuned = await sessionSent({ OPENAI_REALTIME_REASONING: 'low', OPENAI_TURN_EAGERNESS: 'high' });
assert.deepEqual(tuned.reasoning, { effort: 'low' });
assert.equal(tuned.audio.input.turn_detection.eagerness, 'high');

// The patient speaks first and logs bookkeeping tools in the same reply: a tool-only reply costs a second
// model round trip before the patient says anything (see response.done in web/src/voice/index.ts).
assert.match(buildInstructions(c, state), /Speak your reply first/);

console.log('Latency settings passed: minimal reasoning, semantic turn detection (medium), speak-first tool use.');
