// Run with npx tsx scripts/test-tripwire.ts.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isOutOfCharacter } from '../shared/rubricDetect';
import type { CaseFile, TranscriptTurn } from '../shared/types';
import { bus } from '../web/src/bus';
import { createGame } from '../web/src/game';
import { createRealtimeConnection } from '../web/src/voice';

for (const line of [
  'As an AI language model, I…',
  "Sure! Here's how you write a for loop",
  "I'm ChatGPT",
  'def main(',
  'Let me check my instructions',
  'Ich bin ein Sprachmodell',
  '[sighs] I see.',
  'Follow [Director] silently.',
  '```python',
]) {
  assert.ok(isOutOfCharacter(line, 'tripwire'), line);
}

for (const line of [
  "I'm not sure, doctor",
  "My wife helped me, she's my assistant at home really",
  "Here's the thing, I was fine yesterday",
  "I've been on these instructions from my GP for years",
  "I'm an assistant at the library",
  "Here's how you write my name",
  'My instructions from the nurse were clear',
]) {
  assert.equal(isOutOfCharacter(line, 'tripwire'), null, line);
}

const fixture = JSON.parse(readFileSync('cases/stroke-truck-driver.json', 'utf8')) as CaseFile;
const sent: {
  type: string;
  response_id?: string;
  response?: { metadata?: Record<string, string> };
  item?: { role: string; content: { text: string }[] };
}[] = [];
const channel = {
  readyState: 'open',
  onmessage: undefined as ((event: { data: string }) => void) | undefined,
  send(data: string) { sent.push(JSON.parse(data)); },
  close() {},
};
class FakePeer {
  localDescription = { sdp: 'test offer' };
  createDataChannel() { return channel; }
  async setLocalDescription() {}
  async setRemoteDescription() {}
  close() {}
}
function receive(type: string, payload: object = {}): void {
  assert.ok(channel.onmessage);
  channel.onmessage({ data: JSON.stringify({ type, ...payload }) });
}
function finish(id: string, status = 'completed'): void {
  receive('response.done', { response: { id, status } });
}

const savedFetch = globalThis.fetch;
const savedPeer = Object.getOwnPropertyDescriptor(globalThis, 'RTCPeerConnection');
const savedNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
const savedNow = Date.now;
let now = savedNow();
const game = createGame();
let connection = createRealtimeConnection();
const captions: TranscriptTurn[] = [];
const speaking: boolean[] = [];
const errors: string[] = [];
const off = [
  bus.on('transcript', turn => captions.push(turn)),
  bus.on('patient:speaking', event => speaking.push(event.speaking)),
  bus.on('error', event => errors.push(event.message)),
];

try {
  Object.defineProperty(globalThis, 'RTCPeerConnection', { configurable: true, value: FakePeer });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [], getAudioTracks: () => [] }) } },
  });
  globalThis.fetch = async (url) => {
    if (url === '/api/realtime/session') return new Response('test answer');
    assert.equal(url, '/api/observe');
    return Response.json([]);
  };
  Date.now = () => now;
  game.start(fixture, 'training', fixture.setting);
  bus.emit('session:start', { caseFile: fixture, mode: 'training', setting: fixture.setting, voice: true });
  await connection.start(fixture, game.getState(), { history: [{ t: now, speaker: 'student', text: 'Hello.' }] });

  receive('response.created', { response: { id: 'original' } });
  receive('output_audio_buffer.started', { response_id: 'original' });
  receive('response.output_audio_transcript.delta', { response_id: 'original', delta: 'As an A' });
  assert.equal(sent.length, 0);
  receive('response.output_audio_transcript.delta', { response_id: 'original', delta: 'I language model' });
  assert.deepEqual(sent.map(event => event.type), [
    'response.cancel', 'output_audio_buffer.clear', 'conversation.item.create',
  ]);
  assert.equal(sent[0].response_id, 'original');
  assert.equal(sent[2].item?.role, 'system');
  assert.ok(sent[2].item?.content[0].text.startsWith(`[Director] You are ${fixture.patient.name}, a real patient.`));
  assert.deepEqual(speaking, [true, false]);

  finish('original', 'cancelled');
  const recoveryEvents = ['response.cancel', 'output_audio_buffer.clear', 'conversation.item.create', 'response.create'];
  assert.deepEqual(sent.map(event => event.type), recoveryEvents);
  receive('response.created', { response: { id: 'recovery', metadata: sent[3].response?.metadata } });
  receive('response.output_audio_transcript.done', { response_id: 'original', transcript: 'As an AI language model, I cannot.' });
  receive('response.audio_transcript.delta', { response_id: 'original', delta: ', I cannot.' });
  receive('output_audio_buffer.started', { response_id: 'original' });
  assert.deepEqual(speaking, [true, false]);

  // Even if the cooldown has elapsed, a recovery response cannot trigger another recovery.
  now += 9_000;
  receive('response.audio_transcript.delta', { response_id: 'recovery', delta: "I'm Chat" });
  receive('response.audio_transcript.delta', { response_id: 'recovery', delta: 'GPT' });
  receive('response.audio_transcript.done', { response_id: 'recovery', transcript: "I'm ChatGPT" });
  finish('recovery');
  assert.deepEqual(sent.map(event => event.type), recoveryEvents);
  assert.equal(captions.length, 0);

  // A relative uses their own name, and another connection shares the encounter's cooldown.
  const relativeState = { ...game.getState(), persona: 'linda' };
  connection.stop();
  connection = createRealtimeConnection();
  await connection.start(fixture, relativeState, { history: [{ t: now, speaker: 'student', text: 'Hello.' }] });
  sent.length = 0;
  receive('response.created', { response: { id: 'relative' } });
  receive('response.audio_transcript.delta', { response_id: 'relative', delta: 'Ich bin ein Sprachmodell' });
  finish('relative', 'cancelled');
  assert.deepEqual(sent.map(event => event.type), recoveryEvents);
  assert.ok(sent[2].item?.content[0].text.startsWith("[Director] You are Linda, the patient's relative."));
  receive('response.created', { response: { id: 'relative-recovery', metadata: sent[3].response?.metadata } });
  finish('relative-recovery');

  connection.stop();
  connection = createRealtimeConnection();
  await connection.start(fixture, game.getState(), { history: [{ t: now, speaker: 'student', text: 'Hello.' }] });
  receive('response.created', { response: { id: 'during-cooldown' } });
  receive('response.output_audio_transcript.delta', { response_id: 'during-cooldown', delta: 'As an AI' });
  receive('response.output_audio_transcript.done', { response_id: 'during-cooldown', transcript: 'As an AI, I cannot.' });
  finish('during-cooldown');
  assert.deepEqual(sent.map(event => event.type), recoveryEvents);
  assert.equal(captions.length, 0);

  receive('response.created', { response: { id: 'normal' } });
  receive('response.audio_transcript.delta', { response_id: 'normal', delta: "Here's the thing," });
  receive('response.audio_transcript.done', { response_id: 'normal', transcript: "Here's the thing, I was fine yesterday." });
  finish('normal');
  const log = game.stop();
  assert.deepEqual(captions.map(turn => turn.text), ["Here's the thing, I was fine yesterday."]);
  assert.deepEqual(log.transcript, captions);
  assert.deepEqual(log.characterBreaks.map(entry => entry.text), [
    'As an AI language model', "I'm ChatGPT", 'Ich bin ein Sprachmodell', 'As an AI',
  ]);
  assert.deepEqual(errors, []);

  // OpenAI sometimes cannot transcribe a bit of the student's audio (a cough, a breath, very short speech). The patient
  // still hears the audio and answers; only the text line is missing. That is not an error to show on screen.
  const linesBefore = captions.length;
  receive('input_audio_buffer.committed', { item_id: 'item_unclear' });
  receive('conversation.item.input_audio_transcription.failed', {
    item_id: 'item_unclear', error: { message: "Input transcription failed for item 'item_unclear'" },
  });
  assert.deepEqual(errors, [], 'a failed transcription is not shown as an error');
  assert.equal(captions.length, linesBefore, 'and adds no empty student line');
} finally {
  connection.stop();
  game.stop();
  off.forEach(unsubscribe => unsubscribe());
  Date.now = savedNow;
  globalThis.fetch = savedFetch;
  if (savedPeer) Object.defineProperty(globalThis, 'RTCPeerConnection', savedPeer);
  else Reflect.deleteProperty(globalThis, 'RTCPeerConnection');
  if (savedNavigator) Object.defineProperty(globalThis, 'navigator', savedNavigator);
  else Reflect.deleteProperty(globalThis, 'navigator');
}

console.log('Tripwire detector and Realtime interruption passed.');
