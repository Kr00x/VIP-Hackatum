import assert from 'node:assert/strict';
import type { CaseFile, CaseSummary, ChatResponse, Health, Report, SessionLog } from '../shared/types';

async function request(path: string, body?: object, expectedStatus = 200): Promise<unknown> {
  const response = await fetch(`http://127.0.0.1:${process.env.PORT || 8787}/api/${path}`, body === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const result: unknown = await response.json();
  assert.equal(response.status, expectedStatus, `Unexpected status for /api/${path}: ${JSON.stringify(result)}`);
  console.log(`${path} (${response.status})`);
  return result;
}

async function main() {
  const health = await request('health') as Health;
  if (!health.openai) {
    const unavailable = await request('tts', { text: 'Hello, doctor.', voice: 'echo' }, 503);
    assert.equal(typeof (unavailable as { error?: string }).error, 'string');
  }
  const cases = await request('cases') as CaseSummary[];
  const c = cases[0];
  const caseId = c?.id ?? 'smoke-case-missing';
  const expectedStatus = c ? 200 : 404;
  // Intentionally omit the phase, location, persona, presence list and consent map.
  const chat = {
    caseId,
    state: { trust: 50, allowedFactIds: [], relativePresent: false, badNewsDelivered: false, withdrawn: false },
    messages: [],
  };
  const result = await request('chat', chat, expectedStatus) as ChatResponse;
  if (c) assert.ok(result.text);
  if (c && health.textModel === 'mock') {
    const legacyState = { ...chat.state, withdrawn: undefined, shouldLeave: true };
    const legacy = await request('chat', { ...chat, state: legacyState }) as ChatResponse;
    assert.deepEqual(legacy, result);
    await request('chat', { ...chat, state: { ...chat.state, withdrawn: 'yes' } }, 400);
  }
  if (health.textModel === 'mock') {
    // Letter -> case needs a text model; without one the route says so instead of failing.
    const refused = await request('cases/generate', { letter: 'Dear colleague, …' }, 503) as { error?: string };
    assert.equal(typeof refused.error, 'string');
  }
  const hallwayCase = cases.find(item => item.id === 'stroke-son-hallway');
  if (hallwayCase && health.textModel === 'mock') {
    const fullCase = await request('cases/' + hallwayCase.id) as CaseFile;
    const relative = fullCase.record.relatives.find(item => item.id === fullCase.encounter?.hallway?.relativeId && item.id)
      ?? fullCase.record.relatives.find(item => item.id);
    assert.ok(relative, 'Expected a relative with an ID for the hallway smoke check');
    const state = { ...chat.state, phase: 'hallway', location: 'hallway', persona: relative.id, relativesPresent: [relative.id], consent: {} };
    const opening = await request('chat', { caseId: fullCase.id, state, messages: [] }) as ChatResponse;
    assert.equal(opening.source, 'mock');
    assert.equal(opening.text, relative.openingLine || relative.concerns?.[0] || 'Doctor, how are things going?');
    const followUp = await request('chat', {
      caseId: fullCase.id, state, messages: [
        { role: 'relative', who: relative.id, text: opening.text },
        { role: 'student', text: 'Can you do the woman?' },
      ],
    }) as ChatResponse;
    assert.match(followUp.text, /not sure what you mean/i);
    assert.deepEqual(followUp.toolCalls, []);
    async function patientTurn(text: string, overrides = {}) {
      return await request('chat', {
        caseId: fullCase.id,
        state: { ...state, phase: 'conversation', location: 'room', persona: 'patient', ...overrides },
        messages: [{ role: 'student', text }],
      }) as ChatResponse;
    }
    const knock = await patientTurn('[Event] Someone knocks on your door.', { phase: 'outside_door' });
    assert.equal(knock.text, 'Yes? Come in.');
    assert.equal((await patientTurn('Could you smile?', { phase: 'outside_door' })).text, '');
    assert.match((await patientTurn('[Event] The doctor walks in without knocking.')).text, /startled/i);
    const consent = await patientTurn(`Is it okay if ${relative.name} stays?`);
    assert.deepEqual(consent.toolCalls, [{
      name: 'consent', args: { relative: relative.id, allowed: (relative.patientWantsPresent ?? relative.authorized) ? 'yes' : 'no' },
    }]);
    const handoff = await patientTurn(`Could I talk to ${relative.name}?`);
    assert.equal(handoff.text, '');
    const relativeSpeech = handoff.toolCalls[0];
    assert.equal(relativeSpeech?.name, 'relative_speak');
    assert.equal(relativeSpeech.args.emotion, 'worried');
    const authorized = fullCase.record.relatives.find(item => item.authorized);
    assert.ok(authorized);
    const afterNews = await patientTurn(`${authorized.name}, how are you feeling?`, {
      badNewsDelivered: true, relativesPresent: [authorized.id],
    });
    const reaction = afterNews.toolCalls[0];
    assert.equal(reaction?.name, 'relative_speak');
    assert.equal(reaction.args.emotion, 'crying');
    const leave = await patientTurn(`${relative.name}, could you give us a moment?`);
    assert.deepEqual(leave.toolCalls.map(call => call.name), ['relative_speak', 'relative_action']);
    const absent = await patientTurn(`Could I talk to ${relative.name}?`, { relativesPresent: [] });
    assert.match(absent.text, /isn’t here/);
    assert.deepEqual(absent.toolCalls, []);
    const invitation = await patientTurn(`${relative.name}, please come in.`, { relativesPresent: [] });
    assert.deepEqual(invitation.toolCalls, [{ name: 'relative_action', args: { relative: relative.id, action: 'return' } }]);
    const gait = await patientTurn('Could you stand up and take a few steps?');
    assert.match(gait.text, /allowed me up yet/i);
    assert.deepEqual(gait.toolCalls, []);
    const withdrawn = await patientTurn('Can you tell me what happened?', { withdrawn: true });
    assert.match(withdrawn.text, /like a break/i);
    assert.deepEqual(withdrawn.toolCalls, [{ name: 'body_action', args: { action: 'turn_away' } }]);
    const stillWithdrawn = await request('chat', {
      caseId: fullCase.id,
      state: { ...state, phase: 'conversation', location: 'room', persona: 'patient', withdrawn: true },
      messages: [{ role: 'patient', text: withdrawn.text }, { role: 'student', text: 'Could you smile?' }],
    }) as ChatResponse;
    assert.match(stillWithdrawn.text, /like a break/i);
    assert.deepEqual(stillWithdrawn.toolCalls, []);
    await request('chat', { caseId: fullCase.id, state: { ...state, persona: 'unknown-relative' }, messages: [] }, 400);
    if (!health.openai) {
      const session = {
        caseId: fullCase.id, sdp: 'smoke offer', state,
        history: [{ t: Date.now(), speaker: 'relative', who: relative.id, text: opening.text }],
      };
      await request('realtime/session', session, 503);
      await request('realtime/session', { ...session, history: [{ ...session.history[0], speaker: 'unknown' }] }, 400);
    }
  }
  const now = Date.now();
  const text = result.text;
  const log: SessionLog = {
    caseId, mode: 'training', setting: c?.setting ?? 'desk', startedAt: now, endedAt: now + 1000,
    transcript: text ? [{ speaker: 'patient', t: now, text }] : [],
    tools: [{ t: now, call: { name: 'think', args: { text: 'I think they’re listening.' } } }],
    signals: [], trust: [{ t: now, value: 50, reason: 'Start' }], recordOpenMs: 0, screenStaringMs: 0,
    entry: c?.setting === 'bed' ? 'knock_enter' : 'patient_enters',
    actions: [], phases: [], consent: {}, characterBreaks: [], rubric: [],
  };
  const report = await request('report', log, expectedStatus) as Report;
  if (c) assert.deepEqual(report.thoughts, [{ t: now, text: 'I think they’re listening.' }]);
  if (c) {
    // Live clinical note: route answers (model or facts fallback), and the report compares a note with the case.
    await request('note', { caseId }, 400);
    const noted = await request('note', { caseId, transcript: [], revealedFactIds: [] }) as { note: Record<string, string[]>; source: string };
    assert.ok(['llm', 'facts'].includes(noted.source));
    assert.ok(Array.isArray(noted.note.medications));
    const withNote = await request('report', { ...log, note: { ...noted.note, past_history: ['Allergic to penicillin'] } }) as Report;
    assert.ok(withNote.noteCheck, 'report should include the note comparison');
    assert.deepEqual(withNote.noteCheck.unsupported, [{ section: 'past_history', line: 'Allergic to penicillin' }]);
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
