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
      newsEvidence: studentLine === c.badNews!.news ? 'You had a stroke.' : '',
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

  const delivered = "I know this isn't what you wanted to hear, but you've had a stroke.";
  // Opus N1/N2: exercise both observer payloads and the same sentences during a model outage.
  const noDelivery = [
    "I know you have been worried about having a stroke like your dad.",
    "So you had weakness in your arm, and your father died of a stroke.",
    "You have some symptoms that can be caused by a stroke, so we will run some tests.",
    "We need to run a scan because you had signs of a stroke.",
    "Thank you Frank. I understand you had a father who died after a stroke. That must be frightening.",
    "You must be scared after what happened to your father with his stroke.",
    "It was your dad who had the stroke.",
    "Okay, so it was yesterday morning over coffee.",
    "We believe you need to have more tests before anyone can talk about a stroke.",
    "I'm going to ask you some questions about stroke. You have time.",
  ];
  const deliveries = [
    "You've had a stroke.",
    "Frank, I'm afraid I have some difficult news. The scan shows you've had a stroke.",
    "I'm sorry to tell you, but you've had a stroke, and that means you won't be able to drive for a few months.",
    "You had a stroke and you shouldn't drive your truck for now.",
    "I know this isn't what you wanted to hear, but you've had a stroke.",
    "You've had a stroke, and it's not your fault.",
    "I won't sugarcoat it: you've had a stroke.",
    "You had a stroke, so you can not drive for at least three months.",
    "You've had a stroke. You can't drive your truck for the next few months.",
    "I don't want to scare you, but the MRI confirmed a stroke.",
    "The tests confirmed that you had a small stroke, so no driving for the time being.",
    "Your symptoms were caused by a stroke.",
    "Unfortunately it was a stroke.",
    "What happened to you was a stroke, caused by a blood clot from your heart.",
    "The scan confirms a stroke.",
    "You will not be able to drive professionally for months.",
    "We think this was a stroke, not just tiredness.",
    "It looks like you've had a stroke, if you have questions please ask.",
  ];
  for (const studentLine of [...noDelivery, ...deliveries]) {
    const confirmed = deliveries.includes(studentLine);
    for (const line of ['', 'That is a lot to take in.']) {
      globalThis.fetch = async () => Response.json({ choices: [{ message: { content: JSON.stringify({
        newsDelivered: confirmed, newsReaction: confirmed ? 'shock' : null, newsEvidence: studentLine, revealed: [],
      }) } }] });
      assert.equal((await observer(c, { ...input, studentLine, line })).some(call => call.name === 'bad_news_received'), confirmed, studentLine);
      assert.equal((await fallback(c, { ...input, studentLine, line })).some(call => call.name === 'bad_news_received'), confirmed, studentLine);
    }
  }
  const paraphrase = 'That vessel blockage is what knocked out the movement on your left, do you follow?';
  for (const line of ['', 'Oh, I see.']) {
    globalThis.fetch = async () => Response.json({ choices: [{ message: { content: JSON.stringify({
      newsDelivered: true, newsReaction: 'shock', newsEvidence: 'That vessel blockage is what knocked out the movement on your left', revealed: [],
    }) } }] });
    assert.ok((await observer(c, { ...input, studentLine: paraphrase, line })).some(call => call.name === 'bad_news_received'),
      'a literal, confirmed paraphrase needs no diagnostic keyword or sentence-ending period');
  }

  // N3: the observer selects facts and quotes. Compare a quantity only inside its own quote.
  const tia = JSON.parse(readFileSync('cases/tia-teacher-anxious.json', 'utf8')) as CaseFile;
  const opening = 'Yesterday morning, over coffee, I was fine one minute and then I could barely hold the mug. ' +
    'Linda said the left side of my mouth went a bit wonky, and my left arm still drifts a little, but I could talk fine. We even argued about coming in.';
  const openingFacts = [
    { factId: 'onset', evidence: 'Yesterday morning, over coffee, I was fine one minute and then I could barely hold the mug' },
    { factId: 'left_arm_weakness', evidence: 'my left arm still drifts a little' },
    { factId: 'left_facial_droop', evidence: 'Linda said the left side of my mouth went a bit wonky' },
    { factId: 'speech_intact', evidence: 'I could talk fine' },
  ];
  async function bookedFacts(caseFile: CaseFile, line: string, revealed: { factId: string; evidence: string }[]) {
    globalThis.fetch = async () => Response.json({ choices: [{ message: { content: JSON.stringify({ revealed }) } }] });
    const calls = await observer(caseFile, { ...input, line, studentAssessed: true,
      state: { ...state, trust: 100, allowedFactIds: caseFile.facts.map(f => f.id) } });
    return calls.flatMap(call => call.name === 'reveal_fact' ? [call.args.factId] : []);
  }
  assert.deepEqual(await bookedFacts(c, opening, openingFacts), openingFacts.map(item => item.factId));
  for (const [caseFile, id, line, quote, accepted] of [
    [c, 'stopped_blood_thinner', 'I stopped taking the blood thinner several months ago.', 'I stopped taking the blood thinner several months ago.', true],
    [c, 'stopped_blood_thinner', 'I stopped taking my blood thinner a few months ago.', 'I stopped taking my blood thinner', true],
    [c, 'stopped_blood_thinner', 'The blood thinner? I stopped taking it a few months back. I felt fine.', 'I stopped taking it a few months back.', true],
    [tia, 'word_finding', 'I couldn’t find the words, even though I understood.', 'I couldn’t find the words', true],
    [c, 'father_stroke', 'My dad died of a stroke when he was sixty-two.', 'My dad died of a stroke when he was sixty-two.', true],
    [c, 'driving_concern', 'I’m worried I can’t drive the truck anymore and lose my job.', 'I’m worried I can’t drive the truck anymore and lose my job.', true],
    [c, 'driving_concern', "I just need to know if this means I'm off the road for good.", "I'm off the road for good", true],
    [c, 'smoking', 'Three years driving. As for cigarettes, a pack a day for thirty years.', 'a pack a day for thirty years', true],
    [c, 'smoking', 'A pack a day for three years. My wife has smoked for thirty years.', 'A pack a day for three years.', false],
    [c, 'smoking', 'A pack a day for thirty months.', 'for thirty months', false],
    [c, 'smoking', 'Thirty years driving. Three years smoking.', 'Three years smoking.', false],
    [c, 'alcohol', 'Two beers a night.', 'Two beers a night.', false],
    [c, 'alcohol', 'Four beers every morning.', 'Four beers every morning.', false],
    [c, 'onset', 'This morning at the table.', 'This morning', false],
    [c, 'speech_intact', 'My speech was slurred.', 'My speech was slurred.', false],
    [c, 'speech_intact', 'Nobody noticed any slurred speech.', 'Nobody noticed any slurred speech.', true],
    [tia, 'no_headache', 'I had a headache.', 'I had a headache.', false],
    [c, 'smoking', smoking.layPhrase, 'an invented quote', false],
  ] as const) {
    assert.deepEqual(await bookedFacts(caseFile, line, [{ factId: id, evidence: quote }]), accepted ? [id] : [], line);
  }
  for (const answer of [
    { newsDelivered: false, newsEvidence: "you've had a stroke" },
    { newsDelivered: true, newsEvidence: 'not a verbatim quote' },
    { newsDelivered: true, newsEvidence: '' },
    { newsDelivered: true, newsEvidence: "you've had a stroke" },
  ]) {
    globalThis.fetch = async () => Response.json({ choices: [{ message: { content: JSON.stringify(answer) } }] });
    const calls = await observer(c, { ...input, studentLine: delivered, line: '' });
    assert.equal(calls.some(call => call.name === 'bad_news_received'), answer.newsDelivered && delivered.includes(answer.newsEvidence) &&
      answer.newsEvidence.length > 0, 'require a positive assessment and a literal diagnosis quote');
  }

  const semantic = createObserver({ ...config, disclosure: 'observer', key: 'test-key' });
  // A malformed, independent probe field does not turn a negative news verdict into a positive one.
  globalThis.fetch = async () => Response.json({ choices: [{ message: { content: JSON.stringify({
    newsDelivered: false, newsEvidence: '', studentTone: { tone: 'neutral', evidence: '' }, pressed: 42,
  }) } }] });
  assert.ok(!(await semantic(c, { ...input, studentLine: 'You have had a stroke.', line: '' }))
    .some(call => call.name === 'bad_news_received'));
  const offline = createObserver({ ...config, disclosure: 'observer' });
  const mother = tia.facts.find(f => f.id === 'mother_dementia')!;
  const cue = tia.cues.find(cue => cue.factId === mother.id)!;
  const teacherState = { ...state, trust: 100, allowedFactIds: tia.facts.map(f => f.id) };
  for (const [prior, question, match] of [
    ['Does this bring back memories of someone who raised you?',
      'Take your time. What was the condition, and do you see yourself in her situation?', true],
    ['Who from your childhood comes to mind after this episode?',
      "It's okay to say it out loud. What do you think might be happening to you as it did to her?", true],
    ['Who from your childhood comes to mind after this episode?', 'Tell me about your class.', false],
  ] as const) {
    const recent = [{ speaker: 'student' as const, text: prior }, { speaker: 'patient' as const, text: mother.ladder![0] }];
    let offered: { factId: string; text: string; triggerTopics?: string[] }[] = [];
    globalThis.fetch = async (_url, init) => {
      const messages = JSON.parse(String(init?.body)).messages;
      offered = JSON.parse(messages[1].content).probeTopics;
      return Response.json({ choices: [{ message: { content: JSON.stringify({
        askedAbout: match ? [mother.id] : [], probeEvidence: match ? { [mother.id]: question } : {}, pressed: false,
      }) } }] });
    };
    const observation = { state: teacherState, speaker: 'patient', studentLine: question, previousStudentLine: prior, recent, line: '' };
    const calls = await semantic(tia, observation);
    const topic = offered.find(entry => entry.factId === mother.id);
    assert.equal(topic?.text, mother.text, 'the observer needs the clinical fact to interpret an indirect question');
    assert.deepEqual(topic?.triggerTopics, [cue.triggerTopic]);
    assert.deepEqual(calls, match ? [{ name: 'student_probe', args: { factIds: [mother.id], pressed: false } }] : []);
    if (match) {
      const locked = { ...teacherState, trust: 45, allowedFactIds: teacherState.allowedFactIds.filter(id => id !== mother.id) };
      assert.deepEqual(await semantic(tia, { ...observation, state: locked }), []);
      assert.ok(!offered.some(entry => entry.factId === mother.id), 'withheld facts and cues are not offered as probe topics');
    }
  }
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
    newsDelivered: false, newsEvidence: 'Tell me about your job.', studentTone: { tone: 'neutral', evidence: '' },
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
    if (body.line === smoking.layPhrase) return Response.json([revealSmoking]);
    if (!body.studentAssessed && /you have had a stroke/i.test(body.studentLine)) {
      return Response.json([{ name: 'bad_news_received', args: { reaction: 'anger' } }]);
    }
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
  await check('mute between sentence end and commit', async () => {
    await start(); contexts.length = 0;
    const lines: string[] = [];
    const off = bus.on('transcript', e => { if (e.speaker === 'student') lines.push(e.text); });
    const news = 'You have had a stroke.';
    try {
      event('input_audio_buffer.speech_started', { item_id: 'said' });
      event('input_audio_buffer.speech_stopped', { item_id: 'said' });
      bus.emit('voice:mute', { muted: true });
      event('input_audio_buffer.committed', { item_id: 'said' });
      hearing('said', news);
      event('response.created', { response: { id: 'answered' } });
      event('input_audio_buffer.committed', { item_id: 'muted-noise' });
      hearing('muted-noise', 'This should be silent.');
      await tick();
      assert.deepEqual(lines, [news]);
      assert.deepEqual(contexts.filter(q => !q.studentAssessed).map(q => q.studentLine), [news]);
    } finally { off(); bus.emit('voice:mute', { muted: false }); }
  });
  await check('finish before typed response starts', async () => {
    await start(); contexts.length = 0;
    const news = "I'm afraid you have had a stroke.";
    const offset = emitted.length;
    await connection.sendStudentText('Are you ready?');
    await connection.sendStudentText(news);
    let closed = false;
    const finished = connection.finish().then(() => { closed = true; });
    try {
      await tick();
      assert.equal(closed, false, 'wait for the sent and queued response starts');
      assert.ok(contexts.some(e => e.studentLine === news), 'assess the last line even without response.created');
      event('response.created', { response: { id: 'first-typed' } });
      event('response.done', { response: { id: 'first-typed', status: 'completed' } });
      event('response.created', { response: { id: 'last-typed' } });
      await tick();
      assert.equal(closed, false, 'wait for the active response to finish');
      event('response.done', { response: { id: 'last-typed', status: 'completed' } });
      await finished;
      assert.equal(contexts.filter(e => e.studentLine === news && !e.studentAssessed).length, 1);
      assert.equal(emitted.slice(offset).filter(c => c.name === 'bad_news_received').length, 1);
    } finally { connection.stop(); await finished; }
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
  await check('finish while final completed answer is playing', async () => {
    await start(); contexts.length = 0;
    const lines: string[] = [], offset = emitted.length;
    const captions: string[] = [];
    const offCaption = bus.on('voice:caption', e => captions.push(e.text));
    const off = bus.on('transcript', e => { if (e.speaker === 'patient') lines.push(e.text); });
    try {
      stopped('spoken'); hearing('spoken', 'How many cigarettes?');
      event('response.created', { response: { id: 'final-playing' } });
      audioDone('final-playing', smoking.layPhrase);
      event('output_audio_buffer.started', { response_id: 'final-playing' });
      event('response.done', { response: { id: 'final-playing', status: 'completed' } });
      const finished = connection.finish();
      await tick();
      assert.deepEqual(lines, [smoking.layPhrase], 'save the final started, completed answer during the closing window');
      event('output_audio_buffer.stopped', { response_id: 'final-playing' });
      await finished;
      assert.equal(emitted.slice(offset).filter(c => c.name === 'reveal_fact').length, 1);
      assert.deepEqual(captions, [smoking.layPhrase, '']);
    } finally { off(); offCaption(); }
  });
  await check('posture during speech and automatic start collision', async () => {
    await start(); contexts.length = 0;
    event('input_audio_buffer.speech_started', { item_id: 'asked' });
    connection.injectNonverbal('The doctor crossed their arms.', true);
    assert.equal(sent.filter(e => e.type === 'response.create').length, 0, 'posture cannot start a reply while the student is speaking');
    stopped('asked'); hearing('asked', 'Do you smoke?');
    event('error', { error: { code: 'conversation_already_has_active_response' } });
    event('response.done', { response: { id: 'occupied', status: 'completed' } });
    assert.equal(sent.filter(e => e.type === 'response.create').length, 1, 'retry the unstarted student response once');
    event('response.created', { response: { id: 'asked-response' } });
    event('response.done', { response: { id: 'asked-response', status: 'completed' } });
    stopped('following'); hearing('following', 'You have had a stroke.');
    event('response.created', { response: { id: 'following-response' } });
    audioDone('following-response', 'A stroke?');
    event('response.done', { response: { id: 'following-response', status: 'completed' } });
    await tick();
    assert.ok(contexts.some(q => q.line === 'A stroke?' && q.studentLine === 'You have had a stroke.'));
  });
  await check('interrupted audible caption is logged without booking', async () => {
    await start(); contexts.length = 0;
    const captions: string[] = [], interrupted: string[] = [], offset = emitted.length;
    let now = 100;
    const clock = mock.method(performance, 'now', () => now);
    const offCaption = bus.on('voice:caption', e => captions.push(e.text));
    const offLine = bus.on('transcript', e => { if (e.interrupted) interrupted.push(e.text); });
    try {
      stopped('before-noise'); hearing('before-noise', 'How much do you smoke?');
      event('response.created', { response: { id: 'audible' } });
      audioDone('audible', smoking.layPhrase);
      assert.deepEqual(captions, []);
      event('output_audio_buffer.started', { response_id: 'audible' });
      assert.deepEqual(captions, [smoking.layPhrase], 'subtitle available during playback');
      event('response.done', { response: { id: 'audible', status: 'completed' } });
      now += 5000;
      event('input_audio_buffer.speech_started', { item_id: 'noise' });
      event('output_audio_buffer.cleared', { response_id: 'audible' });
      stopped('noise'); hearing('noise', 'Mhm.');
      await tick();
      assert.equal(interrupted.length, 1);
      assert.deepEqual(captions, [smoking.layPhrase, '']);
      assert.match(interrupted[0], /—$/);
      assert.ok(!contexts.some(q => q.line.includes('pack')));
      assert.ok(!emitted.slice(offset).some(c => c.name === 'reveal_fact'));
    } finally { offCaption(); offLine(); clock.mock.restore(); }
  });
  await check('coalesced automatic start belongs to the latest spoken question', async () => {
    await start(); contexts.length = 0;
    stopped('older'); stopped('latest');
    hearing('latest', 'You have had a stroke.');
    event('response.created', { response: { id: 'latest-answer' } });
    // A late commit and ASR for the older fragment must not become the next question.
    event('input_audio_buffer.committed', { item_id: 'older' });
    hearing('older', 'That must be frightening.');
    audioDone('latest-answer', 'A stroke?');
    event('response.done', { response: { id: 'latest-answer', status: 'completed' } });
    await tick();
    assert.ok(contexts.some(q => q.studentLine === 'You have had a stroke.' && q.line === 'A stroke?'));
    assert.equal(contexts.filter(q => q.studentLine === 'That must be frightening.' && !q.line).length, 1);
    connection.injectNonverbal('The doctor crossed their arms.', true);
    assert.equal(sent.filter(e => e.type === 'response.create').length, 1, 'no stale audio turn suppresses the next cue');
  });
  await check('final news with stalled observer and response start', async () => {
    await start();
    const savedFetch = globalThis.fetch;
    const news = "I'm afraid you have had a stroke.";
    const offset = emitted.length;
    let now = 100, done = false, assessments = 0;
    const clock = mock.method(performance, 'now', () => now);
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      globalThis.fetch = async (_url, init) => {
        assessments++;
        return new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('closed'))));
      };
      await connection.sendStudentText(news);
      const finished = connection.finish().then(() => { done = true; });
      await tick();
      assert.equal(assessments, 1);
      now += 2499; mock.timers.tick(2499); await tick();
      assert.equal(done, false);
      now++; mock.timers.tick(1); await tick();
      assert.equal(done, true, 'the observer cannot hold the encounter open beyond 2500 ms');
      await finished;
      assert.equal(emitted.slice(offset).filter(c => c.name === 'bad_news_received').length, 1);
    } finally { connection.stop(); mock.timers.reset(); clock.mock.restore(); globalThis.fetch = savedFetch; }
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
