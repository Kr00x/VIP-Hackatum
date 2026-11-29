import { mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createObserver } from '../server/observe';
import type { CaseFile, PatientState, PatientToolCall } from '../shared/types';
import { bus } from '../web/src/bus';
import { createRealtimeConnection } from '../web/src/voice/index';
import { createGame } from '../web/src/game/index';

const c = JSON.parse(readFileSync('cases/stroke-truck-driver.json', 'utf8')) as CaseFile;
const smoking = c.facts.find(fact => fact.id === 'smoking')!;
const medication = c.facts.find(fact => fact.id === 'stopped_blood_thinner')!;
const state = {
  trust: 45, allowedFactIds: ['smoking'], relativePresent: false, withdrawn: false,
  badNewsDelivered: false, phase: 'conversation', location: 'room', persona: 'patient',
  relativesPresent: [], consent: {},
} satisfies PatientState;
const input = { state, speaker: 'patient', studentLine: 'How much do you smoke?', line: smoking.layPhrase };
const config = { baseUrl: 'https://text.invalid/v1', model: 'test-model', disclosure: 'meaning' as const };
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

  const semantic = createObserver({ ...config, disclosure: 'observer', key: 'test-key' });
  const offline = createObserver({ ...config, disclosure: 'observer' });
  const questions = ['Do you ever pop outside for a light?', 'Would you like me to slow my voice?',
    'How often does that break come around?', 'You can level with me. How much do you get through over a day?'];
  const replies = ['Now and then. Long runs and bad coffee.', 'Yeah, that would help.',
    "A few a day, maybe more. I don’t really count.", 'A pack a day.'];
  const dialogue: { speaker: 'student' | 'patient'; text: string }[] = [];
  let probeCount = 0;
  for (const [i, question] of questions.entries()) {
    const recent = dialogue.slice(-4);
    const observation = { ...input, state: { ...state, trust: 100, allowedFactIds: c.facts.map(f => f.id), probes: { smoking: probeCount } },
      line: '', studentLine: question, previousStudentLine: questions[i-1], recent };
    const ids = i === 1 ? [] : ['smoking'];
    let received;
    let offered: string[] = [];
    globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      const observationData = JSON.parse(body.messages[1].content);
      received = observationData.recent;
      offered = observationData.probeTopics.map((topic: { factId: string }) => topic.factId);
      return Response.json({ choices: [{ message: { content: JSON.stringify({ askedAbout: ids, pressed: i === 3,
        probeEvidence: { smoking: question } }) } }] });
    };
    const expected = ids.length ? [{ name: 'student_probe', args: { factIds: ids, pressed: i === 3 } }] : [];
    assert.deepEqual(await semantic(c, observation), expected);
    assert.deepEqual(received, recent, 'observer receives the four preceding spoken lines in order');
    if (i === 3) {
      assert.deepEqual(offered, ['smoking'], 'unambiguous continuation of the documented smoking rung');
      globalThis.fetch = async () => Response.json({ choices: [{ message: { content: JSON.stringify({
        askedAbout: ['alcohol'], pressed: true, probeEvidence: { alcohol: question },
      }) } }] });
      assert.deepEqual(await semantic(c, observation), [], 'a quoted quantity cannot switch the anchored topic to alcohol');
      assert.deepEqual(await semantic(c, { ...observation, state: { ...observation.state, probes: {} } }), [],
        'the recent patient wording grounds the topic even when no previous count is available');
      const newTopic = 'How often do you drink alcohol?';
      globalThis.fetch = async () => Response.json({ choices: [{ message: { content: JSON.stringify({
        askedAbout: ['alcohol'], pressed: false, probeEvidence: { alcohol: newTopic },
      }) } }] });
      assert.deepEqual(await semantic(c, { ...observation, studentLine: newTopic }),
        [{ name: 'student_probe', args: { factIds: ['alcohol'], pressed: false } }]);
    }
    assert.deepEqual(await offline(c, observation), expected, 'fallback: ' + question);
    if (i === 2) assert.deepEqual(await offline(c, { ...observation, studentLine: 'How many chairs do we need?' }), []);
    if (ids.length) probeCount++;
    dialogue.push({ speaker: 'student', text: question }, { speaker: 'patient', text: replies[i] });
  }
  const kind = 'Take your time.';
  const medicationContext = { ...input, state: { ...state, trust: 100, allowedFactIds: c.facts.map(f => f.id) },
    studentLine: 'What dose?', line: '', recent: [
      { speaker: 'student' as const, text: 'How have things been?' }, { speaker: 'patient' as const, text: 'I wanted to ask about those tablets.' },
      { speaker: 'student' as const, text: 'Shall I close the door?' }, { speaker: 'patient' as const, text: 'Yes please.' },
    ] };
  assert.deepEqual(await offline(c, medicationContext),
    [{ name: 'student_probe', args: { factIds: [medication.id], pressed: false } }], 'a patient may introduce the last guarded topic');
  globalThis.fetch = async () => Response.json({ choices: [{ message: { content: JSON.stringify({
    askedAbout: [], studentTone: { tone: 'empathic', evidence: kind },
  }) } }] });
  assert.deepEqual(await semantic(c, { ...input, studentLine: kind, line: '' }),
    [{ name: 'student_tone', args: { tone: 'empathic', evidence: kind } }], 'missing pressed preserves a quoted tone');

  assert.deepEqual(await fallback(c, { ...input, line: 'A pack a day for 30 years.' }), [revealSmoking]);
  assert.deepEqual(await fallback(c, { ...input, line: 'A few a day, maybe.' }), []);
  assert.deepEqual(await fallback(c, { ...input, line: medication.layPhrase }), []);
  assert.ok((await fallback(c, { ...news, line: '' })).some(call => call.name === 'bad_news_received'),
    'direct delivery survives a missing patient response and unavailable observer');
  assert.equal(requests, 5, 'missing key should skip the text backend');
  globalThis.fetch = async () => Response.json({ choices: [{ message: { content: JSON.stringify({
    newsDelivered: true, newsEvidence: 'Tell me about your job.', studentTone: { tone: 'neutral', evidence: '' },
  }) } }] });
  assert.ok(!(await observer(c, { ...input, line: '', studentLine: 'Tell me about your job.' })).some(call => call.name === 'bad_news_received'));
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
let disclosure = 'keywords';
globalThis.fetch = async (url, init) => {
  if (url === '/api/realtime/session') return new Response('fake-answer', { headers: { 'X-Patient-Disclosure': disclosure } });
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
  event('response.created', { response: { id: 'first-reply' } });
  assert.ok(sent.some(item => item.session?.instructions?.includes(smoking.layPhrase)), 'the next reply can use the specifics');
  audioDone('first-reply', 'Oh, here and there.');
  event('output_audio_buffer.started', { response_id: 'first-reply' });
  event('response.done', { response: { id: 'first-reply', status: 'completed' } });
  assert.equal(observed.length, 0);
  event('output_audio_buffer.stopped', { response_id: 'first-reply' });
  await tick();
  assert.equal(observed[0].studentLine, 'Do you smoke?');
  assert.equal(observed[0].state.probes, undefined);

  event('input_audio_buffer.speech_stopped', { item_id: 'second' });
  event('input_audio_buffer.committed', { item_id: 'second' });
  event('response.created', { response: { id: 'second-reply' } });
  audioDone('second-reply', smoking.layPhrase);
  event('output_audio_buffer.started', { response_id: 'second-reply' });
  event('output_audio_buffer.stopped', { response_id: 'second-reply' });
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
  for (const status of ['cancelled', 'completed']) {
    const id = 'interrupted-' + status;
    event('response.created', { response: { id } });
    event('output_audio_buffer.started', { response_id: id });
    audioDone(id, smoking.layPhrase);
    event('response.done', { response: { id, status } });
    event('input_audio_buffer.speech_started');
    event('output_audio_buffer.cleared', { response_id: id });
    event('output_audio_buffer.stopped', { response_id: id });
  }
  await tick();
  assert.equal(observed.length, 3, 'cancelled or talked-over audio cannot book facts');
  event('response.created', { response: { id: 'action-reply' } });
  event('response.function_call_arguments.done', {
    name: 'perform_exam', call_id: 'exam', response_id: 'action-reply',
    arguments: JSON.stringify({ test: 'smile' }),
  });
  event('response.done', { response: { id: 'action-reply', status: 'completed' } });
  assert.equal(sent.filter(item => item.type === 'response.create').length, 1, 'action-only replies still get a follow-up');

  disclosure = 'meaning';
  sent.length = 0;
  await connection.start(wireCase, wireState, { history: [{ speaker: 'patient', t: 0, text: 'Hello.' }] });
  connection.updateState({ ...wireState, probes: { smoking: 7 } });
  assert.equal(sent.length, 0, 'probe counts alone never send an update in meaning mode');
  const trusted = { ...wireState, trust: 80, allowedFactIds: [smoking.id, medication.id] };
  connection.updateState(trusted);
  connection.updateState(trusted);
  assert.equal(sent.filter(item => item.type === 'session.update').length, 1);
  event('input_audio_buffer.speech_stopped', { item_id: 'barge-in-question' });
  event('conversation.item.input_audio_transcription.completed', { item_id: 'barge-in-question', transcript: 'Take your time.' });
  event('response.created', { response: { id: 'unheard' } });
  audioDone('unheard', smoking.layPhrase);
  event('input_audio_buffer.speech_started');
  event('response.done', { response: { id: 'unheard', status: 'cancelled' } });
  await tick();
  assert.equal(observed.length, 4, 'the interrupted turn can still assess how the student spoke');
  assert.deepEqual([observed[3].studentLine, observed[3].line], ['Take your time.', '']);

  offTranscript();
  disclosure = 'observer';
  const start = async () => {
    await connection.start(c, state, { history: [{ speaker: 'patient', text: 'Hello.', t: 0 }] });
    sent.length = 0;
  };
  const hearing = (id: string, text: string) => event('conversation.item.input_audio_transcription.completed', { item_id: id, transcript: text });
  const stopped = (id: string) => {
    event('input_audio_buffer.speech_stopped', { item_id: id });
    event('input_audio_buffer.committed', { item_id: id });
  };
  type Context = { recent: { speaker: string; text: string }[]; earlierStudentLine?: string; line: string; studentLine: string; previousStudentLine: string; studentAssessed: boolean };
  const outcomes: string[] = [];
  async function check(label: string, fn: () => Promise<void>) {
    try { await fn(); } catch (error) { outcomes.push(label + ': ' + String(error)); }
    finally { connection.stop(); }
  }
  const contexts: Context[] = [];
  globalThis.fetch = async (url, init) => {
    if (url === '/api/realtime/session') return new Response('sdp', { headers: { 'X-Patient-Disclosure': 'observer' } });
    const body: Context = JSON.parse(String(init?.body));
    contexts.push(body);
    return Response.json(body.studentLine && !body.studentAssessed ? [{ name: 'student_probe', args: { factIds: ['smoking'], pressed: false } }] : []);
  };
  await check('automatic turns and response-ID latency', async () => {
    const game = createGame();
    let now = 1000;
    const clock = mock.method(performance, 'now', () => now);
    game.start(c, 'test', c.setting);
    try {
      await start();
      stopped('s1'); hearing('s1', 'Do you smoke?');
      event('response.created', { response: { id: 'first' } });
      now = 1200;
      stopped('s2'); hearing('s2', 'And how many?');
      event('response.created', { response: { id: 'second' } });
      now = 1690;
      event('output_audio_buffer.started', { response_id: 'second' });
      now = 1755;
      event('output_audio_buffer.started', { response_id: 'first' });
      event('output_audio_buffer.started', { response_id: 'second' });
      await tick();
      assert.equal(sent.filter(e => e.type === 'response.create').length, 0, 'server starts microphone responses');
      assert.deepEqual(game.stop().voiceLatencyMs, [490, 755], 'each response uses the matching end of speech once');
    } finally { clock.mock.restore(); game.stop(); }
  });
  await check('retry and reconnect', async () => {
    await start();
    const statuses: string[] = [];
    const off = bus.on('voice:status', e => statuses.push(e.state + ' ' + (e.detail ?? '')));
    const fail = () => event('error', { error: { code: 'server_error', message: 'Cannot start response' } });
    try {
      await connection.sendStudentText('Do you smoke?');
      await tick();
      fail(); await tick();
      assert.equal(sent.filter(e => e.type === 'response.create').length, 2, 'retry once');
      event('response.created', { response: { id: 'retried' } });
      event('response.done', { response: { id: 'retried', status: 'completed' } });
      await connection.sendStudentText('Can you hear me?'); await tick();
      assert.equal(sent.filter(e => e.type === 'response.create').length, 3);
      fail(); fail();
      assert.ok(statuses.some(s => s.startsWith('closed ') && s.includes('Cannot start response')));
      await start();
      await connection.sendStudentText('Hello again'); await tick();
      assert.equal(sent.filter(e => e.type === 'response.create').length, 1);
    } finally { off(); }
  });
  await check('automatic response failed before creation', async () => {
    await start(); stopped('automatic-failure'); hearing('automatic-failure', 'Can you hear me?');
    event('error', { error: { code: 'server_error', message: 'Automatic start failed' } });
    assert.equal(sent.filter(e => e.type === 'response.create').length, 1, 'one explicit recovery of failed automatic start');
    event('response.created', { response: { id: 'recovered' } });
    event('response.done', { response: { id: 'recovered', status: 'completed' } });
    stopped('later'); hearing('later', 'Are you there?');
    event('response.created', { response: { id: 'new-answer' } });
    await tick();
    assert.ok(contexts.some(row => row.studentLine === 'Are you there?'));
  });
  await check('late ASR', async () => {
    await start();
    contexts.length = 0;
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      stopped('late'); await tick();
      event('response.created', { response: { id: 'r-late' } });
      audioDone('r-late', 'I am listening.');
      event('output_audio_buffer.started', { response_id: 'r-late' });
      event('output_audio_buffer.stopped', { response_id: 'r-late' });
      event('response.done', { response: { id: 'r-late', status: 'completed' } });
      mock.timers.tick(6100); await tick();
      assert.ok(contexts.some(call => call.line === 'I am listening.'), 'patient observation completes at deadline');
      hearing('late', 'How many cigarettes exactly?'); hearing('late', 'How many cigarettes exactly?');
      await tick();
      stopped('next'); hearing('next', 'Since when?'); await tick();
      event('response.created', { response: { id: 'r-next' } });
      await tick();
      assert.equal(contexts.filter(q => !q.studentAssessed && q.studentLine === 'How many cigarettes exactly?').length, 1);
      assert.ok(contexts.some(q => q.studentLine === 'Since when?' && q.previousStudentLine === 'How many cigarettes exactly?'));
      assert.deepEqual(contexts.find(q => q.studentLine === 'Since when?' && !q.studentAssessed)?.recent,
        [{ speaker: 'patient', text: 'Hello.' }, { speaker: 'student', text: 'How many cigarettes exactly?' },
          { speaker: 'patient', text: 'I am listening.' }]);
    } finally { mock.timers.reset(); }
  });
  await check('mute after sentence end', async () => {
    await start(); contexts.length = 0;
    stopped('before-mute');
    event('response.created', { response: { id: 'answer' } });
    bus.emit('voice:mute', { muted: true });
    try {
      hearing('before-mute', 'Do you smoke?');
      event('input_audio_buffer.speech_started', { item_id: 'noise' });
      hearing('noise', 'Can anyone hear me?');
      await tick();
      assert.deepEqual(contexts.filter(x => x.studentLine).map(x => x.studentLine), ['Do you smoke?']);
    } finally { bus.emit('voice:mute', { muted: false }); }
  });
  await check('unheard fragments cannot unlock facts', async () => {
    await start();
    const offset = emitted.length;
    for (const [i, line] of ['Do you smoke,', 'I mean cigarettes,', 'these days?'].entries()) {
      const id = 'fragment' + i;
      stopped(id); hearing(id, line); event('response.created', { response: { id } });
      await tick();
      // VAD may have actually started a syllable before the student's next sentence fragment.
      event('output_audio_buffer.started', { response_id: id });
      if (i < 2) {
        event('output_audio_buffer.cleared', { response_id: id });
        event('response.done', { response: { id, status: 'cancelled' } });
      } else {
        event('output_audio_buffer.stopped', { response_id: id });
        event('response.done', { response: { id, status: 'completed' } });
      }
    }
    await tick();
    assert.equal(emitted.slice(offset).filter(call => call.name === 'student_probe').length, 1);
    assert.ok(contexts.some(q => q.studentLine === 'these days?' && q.earlierStudentLine === 'Do you smoke,'));
  });
  await check('session-end drain', async () => {
    await start();
    const recent: string[] = [];
    const off = bus.on('transcript', e => recent.push(e.text));
    try {
      stopped('last-question');
      event('response.created', { response: { id: 'last-response' } });
      const finished = connection.finish();
      hearing('last-question', 'Call 112 if symptoms return. Any questions?');
      event('response.done', { response: { id: 'last-response', status: 'completed' } });
      await finished;
      assert.ok(recent.includes('Call 112 if symptoms return. Any questions?'));
      assert.ok(contexts.some(e => e.studentLine.includes('Call 112')));
    } finally { off(); }
  });
  assert.deepEqual(outcomes, []);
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
