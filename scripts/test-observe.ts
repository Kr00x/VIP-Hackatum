import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createObserver } from '../server/observe';
import type { CaseFile, PatientState, PatientToolCall } from '../shared/types';
import { bus } from '../web/src/bus';
import { createRealtimeConnection } from '../web/src/voice/index';

const c = JSON.parse(readFileSync('cases/stroke-truck-driver.json', 'utf8')) as CaseFile;
const smoking = c.facts.find(fact => fact.id === 'smoking')!;
const medication = c.facts.find(fact => fact.id === 'stopped_blood_thinner')!;
const state = {
  trust: 45, allowedFactIds: ['smoking'], relativePresent: false, withdrawn: false,
  badNewsDelivered: false, phase: 'conversation', location: 'room', persona: 'patient',
  relativesPresent: [], consent: {},
} satisfies PatientState;
const input = { state, speaker: 'patient', studentLine: 'How much do you smoke?', line: smoking.layPhrase };
const config = { baseUrl: 'https://text.invalid/v1', model: 'test-model' };
const observer = createObserver({ ...config, key: 'test-key' });
const fallback = createObserver(config);
const revealSmoking = { name: 'reveal_fact', args: { factId: smoking.id } };
const originalFetch = globalThis.fetch;
let requests = 0;

try {
  globalThis.fetch = async (url, init) => {
    requests++;
    assert.equal(String(url), 'https://text.invalid/v1/chat/completions');
    const request = JSON.parse(String(init?.body));
    assert.equal(request.model, config.model);
    assert.equal(request.reasoning_effort, 'none');
    assert.deepEqual(request.response_format, { type: 'json_object' });
    const { facts, line, news, studentLine } = JSON.parse(request.messages[1].content);
    assert.deepEqual(facts.map((fact: { id: string }) => fact.id), ['smoking']);
    const output = {
      mood: news && studentLine === news ? 'angry' : 'neutral',
      revealed: [{ factId: 'smoking', evidence: smoking.layPhrase }, { factId: medication.id, evidence: line }],
      newsReaction: studentLine === c.badNews!.news ? 'anger' : null,
      thought: null,
    };
    return Response.json({ choices: [{ message: { content: JSON.stringify(output) } }] });
  };
  assert.deepEqual(await observer(c, input), [revealSmoking, { name: 'set_mood', args: { mood: 'neutral' } }]);
  assert.ok(!(await observer(c, { ...input, line: medication.layPhrase })).some(call => call.name === 'reveal_fact'));
  assert.ok(!(await observer(c, { ...input, line: 'Oh, now and then.' })).some(call => call.name === 'reveal_fact'));
  const news = { ...input, studentLine: c.badNews!.news, line: "Months? You can't just take my job away." };
  assert.deepEqual((await observer(c, news)).filter(call => call.name === 'bad_news_received'),
    [{ name: 'bad_news_received', args: { reaction: 'anger' } }]);
  assert.ok(!(await observer(c, { ...news, state: { ...state, badNewsDelivered: true } }))
    .some(call => call.name === 'bad_news_received'));
  assert.equal(requests, 5);

  assert.deepEqual(await fallback(c, { ...input, line: 'A pack a day for 30 years.' }), [revealSmoking]);
  assert.deepEqual(await fallback(c, { ...input, line: 'A few a day, maybe.' }), []);
  assert.deepEqual(await fallback(c, { ...input, line: medication.layPhrase }), []);
  assert.equal(requests, 5, 'missing key should skip the text backend');
  globalThis.fetch = async () => new Response(null, { status: 503 });
  assert.deepEqual(await observer(c, input), [revealSmoking]);
} finally {
  globalThis.fetch = originalFetch;
}

// Exercise the actual browser adapter with ASR events on both sides of response creation.
const sent: { type: string; session?: { instructions?: string } }[] = [];
const channel = {
  readyState: 'open',
  send: (content: string) => sent.push(JSON.parse(content)),
  close() {},
  onmessage: undefined as ((event: { data: string }) => void) | undefined,
};
class FakePeer {
  localDescription = { sdp: 'fake-offer' };
  createDataChannel() { return channel; }
  async setLocalDescription() {}
  async setRemoteDescription() {}
  close() {}
}
const event = (type: string, fields: object = {}) => channel.onmessage?.({ data: JSON.stringify({ type, ...fields }) });
const audioDone = (id: string, line: string) => event('response.output_audio_transcript.done', { response_id: id, transcript: line });
const globals = Object.getOwnPropertyDescriptors(globalThis);
Object.defineProperty(globalThis, 'RTCPeerConnection', { configurable: true, value: FakePeer });
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
  mediaDevices: { getUserMedia: async () => ({ getAudioTracks: () => [], getTracks: () => [] }) },
} });
const wireCase = structuredClone(c);
const wireSmoking = wireCase.facts.find(fact => fact.id === smoking.id)!;
delete wireSmoking.ladder;
wireSmoking.style = 'vague';
const wireState: PatientState = { ...state, relativesPresent: ['linda'], relativePresent: true };
const observed: { speaker: string; studentLine: string; line: string; state: PatientState }[] = [];
globalThis.fetch = async (url, init) => {
  if (url === '/api/realtime/session') return new Response('fake-answer');
  assert.equal(url, '/api/observe');
  const body = JSON.parse(String(init?.body));
  observed.push(body);
  return Response.json(body.line === smoking.layPhrase ? [revealSmoking] : []);
};
const connection = createRealtimeConnection();
const emitted: PatientToolCall[] = [];
const offTools = bus.on('patient:tool', call => emitted.push(call));
const offTranscript = bus.on('transcript', turn => {
  if (turn.speaker === 'student') connection.updateState({ ...wireState, probes: { smoking: 1 } });
});
const tick = () => new Promise<void>(resolve => setImmediate(resolve));
try {
  await connection.start(wireCase, wireState, { history: [{ speaker: 'patient', t: 0, text: 'Hello.' }] });
  event('input_audio_buffer.speech_stopped', { item_id: 'first' });
  event('input_audio_buffer.committed', { item_id: 'first' });
  event('conversation.item.input_audio_transcription.completed', { item_id: 'first', transcript: 'Do you smoke?' });
  assert.ok(!sent.some(item => item.type === 'session.update'), 'an early ASR event must not unlock the current reply');
  event('response.created');
  assert.ok(sent.some(item => item.session?.instructions?.includes(smoking.layPhrase)), 'the next reply can use the specifics');
  audioDone('first-reply', 'Oh, here and there.');
  event('response.done', { response: { id: 'first-reply', status: 'completed' } });
  await tick();
  assert.equal(observed[0].studentLine, 'Do you smoke?');
  assert.equal(observed[0].state.probes, undefined);

  event('input_audio_buffer.speech_stopped', { item_id: 'second' });
  event('input_audio_buffer.committed', { item_id: 'second' });
  event('response.created');
  audioDone('second-reply', smoking.layPhrase);
  await tick();
  assert.equal(observed.length, 1, 'wait for the matching ASR line in the background');
  event('conversation.item.input_audio_transcription.completed', { item_id: 'second', transcript: 'How much per day?' });
  event('response.function_call_arguments.done', {
    name: 'relative_speak', call_id: 'relative', response_id: 'second-reply',
    arguments: JSON.stringify({ relative: 'linda', text: 'I can tell you what I saw.' }),
  });
  event('response.done', { response: { id: 'second-reply', status: 'completed' } });
  await tick();
  assert.deepEqual(observed.slice(1).map(item => [item.speaker, item.studentLine]),
    [['patient', 'How much per day?'], ['linda', 'How much per day?']]);
  assert.ok(emitted.some(call => call.name === 'reveal_fact' && call.args.factId === smoking.id));
  assert.ok(!sent.some(item => item.type === 'response.create'), 'observation must not ask Realtime to speak again');
  event('response.created');
  event('response.function_call_arguments.done', {
    name: 'perform_exam', call_id: 'exam', response_id: 'action-reply',
    arguments: JSON.stringify({ test: 'smile' }),
  });
  event('response.done', { response: { id: 'action-reply', status: 'completed' } });
  assert.equal(sent.filter(item => item.type === 'response.create').length, 1, 'action-only replies still get a follow-up');
} finally {
  connection.stop();
  offTools();
  offTranscript();
  globalThis.fetch = originalFetch;
  Object.defineProperty(globalThis, 'navigator', globals.navigator);
  if (globals.RTCPeerConnection) Object.defineProperty(globalThis, 'RTCPeerConnection', globals.RTCPeerConnection);
  else Reflect.deleteProperty(globalThis, 'RTCPeerConnection');
}

console.log('Observer passed: spoken evidence, allowed facts, one-time news, fallback, and mocked Realtime events.');
