// Latency settings of the realtime voice session. Run: npx tsx scripts/test-latency.ts
import express from 'express';
import { mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createOpenAI, realtimeSession } from '../server/openai';
import { buildInstructions } from '../shared/patientPrompt';
import { toChatTools } from '../shared/patientTools';
import type { CaseFile, ChatResponse, PatientState } from '../shared/types';

const c = JSON.parse(readFileSync('cases/stroke-truck-driver.json', 'utf8')) as CaseFile;
const state = { trust: 45, allowedFactIds: [], relativePresent: false, withdrawn: false, badNewsDelivered: false,
  phase: 'conversation', location: 'room', persona: 'patient', relativesPresent: [], consent: {} } satisfies PatientState;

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

// Exercise server startup without opening a port or making network calls.
const envNames = ['OPENAI_API_KEY', 'TEXT_API_KEY', 'TEXT_MODEL', 'OBSERVER_MODEL', 'JUDGE_MODEL', 'TEXT_BASE_URL'];
const savedEnv = envNames.map(name => process.env[name]);
let localAttempts = 0;
const savedFetch = globalThis.fetch;
const listen = mock.method(express.application, 'listen', () => {});
const routes = mock.method(express.application, 'post');
try {
  for (const name of envNames) delete process.env[name];
  process.env.TEXT_BASE_URL = 'http://localhost:11434/v1';
  process.env.TEXT_MODEL = 'qwen3.5:9b';
  globalThis.fetch = async (url, init) => {
    assert.equal(String(url), 'http://localhost:11434/v1/chat/completions');
    assert.equal(new Headers(init?.headers).has('Authorization'), false);
    if (JSON.parse(String(init?.body)).model === process.env.TEXT_MODEL) localAttempts++;
    return Response.json({ choices: [{ message: { content: 'OK' } }] });
  };
  await import('../server/index');
  assert.ok(localAttempts >= 2, 'anonymous local patient and observer both active');
  const chat = routes.mock.calls.find(call => call.arguments[0] === '/api/chat')?.arguments[1];
  assert.ok(typeof chat === 'function');
  const messages = Array.from({ length: 91 }, (_, i) => ({
    role: i % 2 ? 'patient' : 'student', text: 'Spoken line ' + i,
  }));
  let modelHistory: string[] = [];
  let recent, patientRecent;
  globalThis.fetch = async (_url, init) => {
    const request = JSON.parse(String(init?.body));
    if (request.tools) modelHistory = request.messages.slice(1).map((m: { content: string }) => m.content);
    else {
      const context = JSON.parse(request.messages[1].content);
      if (context.line) patientRecent = context.recent;
      else recent = context.recent;
    }
    const content = request.tools ? 'I am listening.' : JSON.stringify({ askedAbout: [], pressed: false, revealed: [] });
    return Response.json({ choices: [{ message: { content } }] });
  };
  let status = 200;
  const response = { status(value: number) { status = value; return this; }, json() {} };
  await Reflect.apply(chat, undefined, [{ body: { caseId: c.id, state: { ...state, allowedFactIds: ['onset'] }, messages } }, response]);
  assert.equal(status, 200, 'long conversations remain usable');
  assert.deepEqual(modelHistory, messages.slice(-60).map(m => m.text));
  assert.deepEqual(recent, messages.slice(-5, -1).map(m => ({ speaker: m.role, text: m.text })));
  assert.deepEqual(patientRecent, messages.slice(-4).map(m => ({ speaker: m.role, text: m.text })));
  for (const confirmed of [false, true]) {
    const studentLine = confirmed ? 'The disruption in circulation explains what happened to your left side.' : 'You have had a stroke.';
    const spoken = 'Those lorry keys put food on our table.';
    globalThis.fetch = async (_url, init) => {
      const request = JSON.parse(String(init?.body));
      const tool_calls = [{ id: 'self-report', type: 'function', function: { name: 'bad_news_received', arguments: '{"reaction":"anger"}' } }];
      if (request.tools) return Response.json({ choices: [{ message: { content: spoken, tool_calls } }] });
      const context = JSON.parse(request.messages[1].content);
      const verdict = context.line ? { revealed: [{ factId: 'driving_concern', evidence: spoken }] }
        : { newsDelivered: confirmed, newsEvidence: studentLine, askedAbout: [], pressed: false };
      return Response.json({ choices: [{ message: { content: JSON.stringify(verdict) } }] });
    };
    let calls: ChatResponse['toolCalls'] = [];
    await Reflect.apply(chat, undefined, [{ body: { caseId: c.id, state: { ...state, allowedFactIds: ['driving_concern'] },
      messages: [{ role: 'student', text: studentLine }] } }, { json(answer: ChatResponse) { calls = answer.toolCalls; } }]);
    assert.deepEqual(calls.filter(call => call.name === 'reveal_fact').map(call => call.args.factId), ['driving_concern']);
    assert.equal(calls.filter(call => call.name === 'bad_news_received').length, Number(confirmed), 'only the observer can book news in /api/chat');
  }
} finally {
  routes.mock.restore();
  listen.mock.restore();
  globalThis.fetch = savedFetch;
  envNames.forEach((key, i) => { if (savedEnv[i] === undefined) delete process.env[key]; else process.env[key] = savedEnv[i]; });
}

// Defaults favor quick turns and brief responses.
const session = await sessionSent({ OPENAI_REALTIME_REASONING: undefined, OPENAI_TURN_EAGERNESS: undefined, PATIENT_RAG: undefined, OPENAI_NOISE_REDUCTION: undefined });
assert.deepEqual(session.reasoning, { effort: 'minimal' }, 'reasoning effort should default to minimal');
assert.equal(session.audio.input.turn_detection.type, 'semantic_vad');
assert.equal(session.audio.input.turn_detection.eagerness, 'high');
assert.equal(session.max_output_tokens, 500); // audio tokens count too; 300 cut relatives off mid-sentence
const realtime = { realtime: true };
assert.equal(session.instructions, buildInstructions(c, state, undefined, [], realtime));
assert.equal(session.instructions, buildInstructions(c, { ...state, trust: state.trust + 1 }, [], [], realtime),
  'a trust change without any disclosure change should leave the instructions stable');

for (const mode of ['observer', 'meaning', 'keywords']) {
  // Older browser clients requested coordination. Even those offers must get automatic responses.
  const settings = Reflect.apply(realtimeSession, undefined, [c, state, [], 'test', 'test', { PATIENT_DISCLOSURE: mode }, true]);
  assert.equal(settings.audio.input.turn_detection.create_response, true, mode);
}
for (const noise of ['near_field', 'far_field', 'off']) {
  const configured = await sessionSent({ OPENAI_NOISE_REDUCTION: noise });
  assert.deepEqual(configured.audio.input.noise_reduction, noise === 'off' ? null : { type: noise }, noise);
}

// Both can be tuned from .env without code changes.
const tuned = await sessionSent({ OPENAI_REALTIME_REASONING: 'low', OPENAI_TURN_EAGERNESS: 'low' });
assert.deepEqual(tuned.reasoning, { effort: 'low' });
assert.equal(tuned.audio.input.turn_detection.eagerness, 'low');

const relative = realtimeSession(c, { ...state, persona: 'linda' }, [], 'gpt-realtime-2.1', 'gpt-4o-mini-transcribe');
const smoking = { ...state, allowedFactIds: ['smoking'] };
const keywords = realtimeSession(c, smoking, [], 'test', 'test', { PATIENT_DISCLOSURE: 'keywords' });
assert.equal(keywords.instructions, buildInstructions(c, smoking, [], [], { realtime: true, disclosure: 'keywords' }));
assert.notEqual(keywords.instructions, buildInstructions(c, smoking, [], [], { realtime: true, disclosure: 'meaning' }));
assert.equal(session.audio.input.transcription.language, 'en');
assert.deepEqual(session.audio.input.noise_reduction, { type: 'near_field' });
assert.ok(!toChatTools().some(tool => tool.function.name === 'student_probe'));
const actionNames = ['body_action', 'consent', 'perform_exam', 'relative_action', 'relative_speak', 'show_cue'];
for (const persona of [session, relative]) {
  assert.deepEqual(persona.tools.map((tool: { name: string }) => tool.name).sort(), actionNames);
  assert.doesNotMatch(persona.instructions, /\b(?:set_mood|reveal_fact|think|bad_news_received)\b/);
}
for (const name of ['set_mood', 'think']) {
  assert.ok(toChatTools().some(tool => tool.function.name === name));
}
for (const name of ['reveal_fact', 'bad_news_received']) {
  assert.ok(!toChatTools().some(tool => tool.function.name === name), name + ' is booked by the observer');
}

console.log('Latency settings passed: minimal reasoning, high semantic VAD eagerness, 500 output tokens, stable instructions.');
