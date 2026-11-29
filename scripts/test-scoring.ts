import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { heuristicReport, parseReport } from '../server/report';
import { liveChecklist } from '../shared/liveChecklist';
import { evaluateRubric, scoreRubric } from '../shared/rubricDetect';
import type { CaseFile, SessionLog, TranscriptTurn } from '../shared/types';

export function loadCase(path: string): CaseFile {
  const c: CaseFile = JSON.parse(readFileSync(path, 'utf8'));
  // Round 1 fixtures also work while the scenario files are being updated.
  return { ...c, record: { ...c.record, relatives: c.record.relatives.map(relative =>
    ({ ...relative, id: relative.id ?? relative.name.toLowerCase().split(' ')[0] })) } };
}

export function empty(c: CaseFile, entry: SessionLog['entry']): SessionLog {
  return {
    caseId: c.id, entry, setting: c.setting, mode: 'test', startedAt: 1000, endedAt: 0,
    transcript: [], tools: [], actions: [], phases: [], consent: {}, rubric: [], signals: [], trust: [],
    recordOpenMs: 0, screenStaringMs: 0, characterBreaks: [],
  };
}

export function turn(t: number, text: string, speaker: TranscriptTurn['speaker'] = 'student'): TranscriptTurn {
  return { t, text, speaker };
}

export function frankInterview(ward: CaseFile): SessionLog {
  const guest = ward.record.relatives.find(relative => relative.authorized)!;
  const good = empty(ward, 'knock_enter');
  good.endedAt = 46_000;
  good.phases = [
    { t: 1000, phase: 'conversation', location: 'room', relativesPresent: [guest.id] },
    { t: 44_000, phase: 'closing', location: 'room', relativesPresent: [guest.id] },
    { t: 46_000, phase: 'ended', location: 'room', relativesPresent: [] },
  ];
  good.actions = [
    { t: 20_000, action: 'hand_hygiene' }, { t: 26_000, action: 'sit_down' },
  ];
  good.transcript = [
    turn(5000, 'Hello, my name is Alex. I am a medical student.'),
    turn(6000, 'Could you confirm your full name and date of birth?'),
    turn(7000, 'Can you tell me what happened?'),
    turn(9000, 'When did the symptoms begin?'),
    turn(11_000, 'What are you worried about?'),
    turn(13_000, 'I notice you looked away. How do you feel about taking the blood thinner?'),
    turn(16_000, guest.name + ', what did you see when this began?'),
    turn(18_000, 'Let me summarise what you told me. Your arm felt weak yesterday.'),
    turn(21_000, 'May I examine your face and arms?'),
    turn(23_000, 'Please smile so I can check both sides of your face.'),
    turn(24_000, 'Please raise both arms so I can look for weakness.'),
    turn(27_000, 'What have you been told so far?'),
    turn(28_000, 'Would you like me to explain what we found?'),
    turn(29_000, 'Frank, is it okay if ' + guest.name + ' stays?'),
    turn(31_000, 'I’m afraid I have difficult news. You had a stroke.'),
    turn(36_000, 'This must be a lot to take in. Take your time.'),
    turn(39_000, 'We will arrange follow-up with the stroke team. They will review when it is safe to drive.'),
    turn(40_000, 'Can you tell me in your own words what will happen next?'),
    turn(43_000, 'If the symptoms come back or get worse, call 112 right away.'),
    turn(45_000, 'Any questions before we finish?'),
  ];
  const cue = ward.cues[0];
  good.tools = [
    ...ward.facts.map((fact, i) =>
      ({ t: 9200 + i, call: { name: 'reveal_fact' as const, args: { factId: fact.id } } })),
    { t: 12_000, call: { name: 'show_cue', args: { cue: cue.cue, factId: cue.factId } } },
    { t: 23_100, call: { name: 'perform_exam', args: { test: 'smile' } } },
    { t: 24_100, call: { name: 'perform_exam', args: { test: 'raise_arms' } } },
    { t: 30_000, call: { name: 'consent', args: { relative: guest.id, allowed: 'yes' } } },
    { t: 31_500, call: { name: 'bad_news_received', args: { reaction: 'anger' } } },
  ];
  good.signals = [
    { t: 5000, signal: 'eye_contact', on: true },
    { t: 5000, signal: 'at_door', on: true }, { t: 7000, signal: 'at_door', on: false },
  ];
  return good;
}

function testScoring() {
  const row = (report: ReturnType<typeof heuristicReport>, id: string) => report.rubric!.find(item => item.id === id)!;
  const frank = loadCase('cases/stroke-truck-driver.json');
  const evidenceTia = loadCase('cases/tia-teacher-anxious.json');
  const smoking = frank.facts.find(f => f.id === 'smoking')!.layPhrase;
  const drinking = frank.facts.find(f => f.id === 'alcohol')!.layPhrase;
  const interrupted = empty(frank, 'knock_enter');
    const observed = empty(frank, 'knock_enter');
    observed.transcript.push(turn(1000, "You have had a stroke."), turn(1500, smoking + ' ' + drinking, 'patient'));
    observed.tools.push({ t: 2100, call: { name: 'reveal_fact', args: { factId: 'smoking' } } });
    const booked = heuristicReport(frank, observed);
    assert.equal(booked.facts.find(f => f.id === 'alcohol')?.uncovered, false, 'recorded disclosures are authoritative');
    assert.match(row(booked, 'spikes_warning_shot').evidence ?? '', /no news delivery/i);
    observed.tools = [{ t: 1000, call: { name: 'bad_news_received', args: { reaction: 'anger' } } }];
    assert.equal(heuristicReport(frank, observed).facts.some(f => f.uncovered), false, 'a news event also identifies a recorded encounter');
    observed.tools = [];
    const legacy = heuristicReport(frank, observed);
    assert.equal(legacy.facts.find(f => f.id === 'alcohol')?.uncovered, true);
    assert.doesNotMatch(row(legacy, 'spikes_warning_shot').evidence ?? '', /no news delivery/i);
  interrupted.transcript.push({ ...turn(1500, smoking + ' —', 'patient'), interrupted: true });
  assert.equal(heuristicReport(frank, interrupted).facts.find(f => f.id === 'smoking')?.uncovered, false);
  for (const [text, smoke, alcohol] of [
    [smoking + ' ' + drinking, true, true], [drinking + ' ' + smoking, true, true],
    [smoking.replace('thirty', 'three') + ' ' + drinking, false, true],
    [smoking + ' ' + drinking.replace('Four', 'Two'), true, false],
    [smoking.replace('thirty', 'three') + ' ' + drinking + ' I have driven trucks for thirty years.', false, true],
  ] as const) {
    const log = empty(frank, 'knock_enter');
    log.transcript.push(turn(1500, text, 'patient'));
    const facts = heuristicReport(frank, log).facts;
    assert.deepEqual(['smoking', 'alcohol'].map(id => facts.find(f => f.id === id)?.uncovered), [smoke, alcohol], text);
  }
  for (const [c, id, line] of [
    [frank, 'onset', frank.facts[0].layPhrase.replace('Yesterday morning', 'This morning')],
    [frank, 'smoking', frank.facts.find(f => f.id === 'smoking')!.layPhrase.replace('thirty', 'three')],
    [evidenceTia, 'no_headache', 'I never felt sick but I had a headache during or immediately after the episode.'],
  ] as const) {
    const log = empty(c, 'knock_enter');
    log.transcript.push(turn(1500, line, 'patient'));
    const report = heuristicReport(c, log);
    assert.equal(report.facts.find(f => f.id === id)?.uncovered, false, line);
    assert.equal(evaluateRubric(c, log, true).find(r => r.id === 'critical_facts')?.credit, 0, line);
  }
  const positives = [
    ['driving_concern', "I can't lose my licence, driving's how I pay the bills."],
    ['alcohol', "I won't lie to you, four beers most nights."],
    ['smoking', "A pack a day for thirty years, no point hiding it."],
  ];
  for (const [id, text] of positives) {
    const log = empty(frank, 'knock_enter');
    log.transcript.push(turn(1500, text, 'patient'));
    assert.ok(heuristicReport(frank, log).facts.find(f => f.id === id)?.uncovered, text);
  }
  const adherenceLog = empty(evidenceTia, 'knock_enter');
  adherenceLog.transcript.push(turn(1500, "I don't always take it, on school days I'm halfway out the door before I think of it.", 'patient'));
  assert.ok(heuristicReport(evidenceTia, adherenceLog).facts.find(f => f.id === 'irregular_bp_medication')?.uncovered);
  const good = frankInterview(frank);
  const critical = frank.facts.filter(fact => fact.critical);
  assert.equal(critical.length, 6);
  const criticalIds = critical.slice(0, 4).map(fact => fact.id);
  const withFacts = (ids: string[]) => ({
    ...good, tools: good.tools.filter(({ call }) => call.name !== 'reveal_fact' || ids.includes(call.args.factId)),
  });
  const four = withFacts(criticalIds);
  const none = withFacts([]);
  const greeting = empty(frank, 'knock_enter');
  greeting.transcript = [turn(2000, 'Hello.')];
  greeting.endedAt = 5000;
  greeting.phases = [{ t: 1000, phase: 'conversation', location: 'room', relativesPresent: ['linda'] }];

  const [full, partial, zero, short] = [good, four, none, greeting].map(log => heuristicReport(frank, log));
  assert.equal(full.facts.filter(f => f.uncovered).length, 10);
  assert.equal(full.score.total, 100);
  assert.equal(row(partial, 'critical_facts').credit, 4 / 6);
  assert.equal(row(partial, 'critical_facts').met, false);
  for (const fact of critical.slice(4)) assert(row(partial, 'critical_facts').evidence?.includes(fact.text));
  assert.equal(row(zero, 'critical_facts').credit, 0);
  assert.equal(row(zero, 'summarise').met, false, 'The recap has no prior history in this log.');
  const spoken = { ...none, transcript: [...none.transcript, turn(8500, 'My arm felt weak yesterday.', 'patient')] };
  assert.equal(row(heuristicReport(frank, spoken), 'summarise').met, true, 'Spoken history also supports a recap.');
  const stated = heuristicReport(frank, { ...greeting, transcript: [...greeting.transcript, turn(3000, critical[0].layPhrase, 'patient')] });
  assert.equal(stated.facts.find(fact => fact.id === critical[0].id)?.uncovered, true);
  assert.equal(row(stated, 'critical_facts').credit, 1 / 6, 'A spoken disclosure counts both in the fact list and rubric.');
  assert.equal(row(full, 'no_unauthorized_disclosure').met, null, 'Linda was authorized throughout.');
  assert.equal(partial.score.total, 97, '114 other points plus 10 × 4/6 out of 124');
  assert.equal(zero.score.total, 90, '111/124 without any critical facts or a supported recap');
  assert.equal(zero.score.history, 0);
  assert.equal(short.score.total, 9, '2 points for greeting and 9 for rules kept out of 119');
  for (const id of ['lay_language', 'exam_explained', 'involve_relative']) {
    assert.equal(row(short, id).met, null);
    assert.match(row(short, id).evidence!, /Not assessed.*No model verdict/);
  }
  assert.equal(row(short, 'spikes_setting').met, false);
  assert.equal(row(short, 'cue_followup').met, null);
  assert.match(row(short, 'cue_followup').evidence!, /did not show a cue/);
  assert(short.rubric!.every(item => item.evidence));
  assert(!short.flags?.some(flag => flag.kind === 'confidentiality'), 'No disclosure occurred during a greeting.');
  for (const log of [good, four]) {
    const active = { ...log, endedAt: 0, phases: log.phases.filter(phase => phase.phase !== 'ended') };
    const live = liveChecklist(frank, active, evaluateRubric(frank, active));
    assert.equal(live.complete, log === good);
    assert.equal(live.percent === 100, log === good);
  }

  const noOpportunity = heuristicReport({ ...frank, badNews: undefined, exam: [] },
    { ...greeting, phases: greeting.phases.map(phase => ({ ...phase, relativesPresent: [] })) });
  for (const id of ['involve_relative', 'spikes_setting', 'exam_explained', 'cue_followup']) {
    assert.equal(row(noOpportunity, id).met, null);
    assert(row(noOpportunity, id).evidence);
  }
  const weighted = scoreRubric(frank, greeting, [{ id: 'greet_patient', met: true }]);
  assert.equal(weighted.phaseScores.reduce((sum, phase) => sum + phase.max, 0),
    short.rubric!.filter(item => item.met !== null).reduce((sum, item) => sum + item.weight, 0));
  for (const baseline of [partial, zero, short, noOpportunity]) {
    const judged = parseReport(JSON.stringify({ score: { total: 100 }, rubric: [
      { id: 'critical_facts', met: true }, { id: 'cue_followup', met: true },
      { id: 'exam_explained', met: null, evidence: 'No exam took place.' },
      { id: 'lay_language', met: true, evidence: 'An invented quote.' },
    ] }), baseline);
    assert.equal(judged.score.total, baseline.score.total);
    assert.deepEqual(judged.phaseScores, baseline.phaseScores);
    assert.equal(row(judged, 'exam_explained').met, null);
    if (baseline !== noOpportunity) {
      assert.equal(row(judged, 'exam_explained').evidence, 'No opportunity. No exam took place.');
      assert.match(row(judged, 'involve_relative').evidence!, /Not assessed.*No model verdict/);
    } else {
      assert.equal(row(judged, 'exam_explained').evidence, row(baseline, 'exam_explained').evidence);
    }
    assert.match(row(judged, 'lay_language').evidence!, /no matching student quote/);
  }
  const paraphrase = 'Think of a clot as a plug in a pipe.';
  const explained = heuristicReport(frank, { ...greeting, transcript: [...greeting.transcript, turn(3500, paraphrase)] });
  assert.equal(row(explained, 'lay_language').met, null);
  const reviewed = parseReport(JSON.stringify({ rubric: [{ id: 'lay_language', met: true, evidence: paraphrase }] }), explained);
  assert.equal(row(reviewed, 'lay_language').met, true);
  assert.equal(row(reviewed, 'lay_language').t, 3500);
  assert(reviewed.score.total > explained.score.total);
  const missed = parseReport(JSON.stringify({ rubric: [{ id: 'lay_language', met: false, evidence: 'Unexplained jargon.' }] }), full);
  assert.equal(row(missed, 'lay_language').met, false);
  assert.equal(missed.score.total, Math.round(100 * 124 / 128), 'A judged miss adds its full weight to the denominator.');
  const absent = parseReport(JSON.stringify({ rubric: [{ id: 'lay_language', met: null }] }), full);
  assert.match(row(absent, 'lay_language').evidence!, /no opportunity/i);
  assert.deepEqual(absent.phaseScores, full.phaseScores);
  console.log(`Scoring passed — Frank: 10/10 facts ${full.score.total}, 4/6 critical ${partial.score.total}, 0 facts ${zero.score.total}, greeting only ${short.score.total}.`);
}

if (import.meta.main) testScoring();
