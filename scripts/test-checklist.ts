// Live to-do list (Training): which rubric items are listed, how they are marked, and when the list is at 100%.
// Run: npx tsx scripts/test-checklist.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { RUBRIC } from '../shared/rubric';
import { liveChecklist } from '../shared/liveChecklist';
import type { CaseFile, RubricResult, SessionLog } from '../shared/types';

const load = (id: string) => JSON.parse(readFileSync(`cases/${id}.json`, 'utf8')) as CaseFile;
const frank = load('stroke-truck-driver'); // bed, exam, Linda present, severe bad news
const margaret = load('tia-teacher-anxious'); // desk, no relatives, non-severe news (TIA)

function log(c: CaseFile, relativesPresent: string[]): SessionLog {
  return {
    caseId: c.id, startedAt: 0, transcript: [], tools: [], signals: [], trust: [], actions: [], rubric: [],
    phases: [{ t: 0, phase: 'conversation', location: 'room', relativesPresent }], consent: {}, characterBreaks: [],
    entry: 'knock_enter', recordOpenMs: 0, screenStaringMs: 0,
  } as unknown as SessionLog;
}
const results = (met: Record<string, boolean | null>): RubricResult[] => RUBRIC.map(({ id }) => ({ id, met: met[id] ?? null }));
const byId = (list: ReturnType<typeof liveChecklist>) => new Map(list.items.map(item => [item.id, item]));

// 1. Every applicable action counts, including actions the model can review in the final report.
{
  const list = liveChecklist(frank, log(frank, ['linda']), results({ greet_patient: true }));
  const items = byId(list);
  assert.equal(items.get('greet_patient')?.status, 'done');
  assert.equal(items.get('open_question')?.status, 'open');
  assert.equal(items.get('spikes_empathy')?.status, 'open', 'bad-news steps are listed before the news is broken');
  assert.equal(items.get('no_interrupting')?.kind, 'keep');
  assert.equal(items.get('no_interrupting')?.status, 'kept', 'a rule not broken counts as kept');
  assert.equal(items.get('lay_language')?.status, 'open', 'an explanation must be demonstrated');
  assert.ok(!items.has('cue_followup'), 'a cue cannot be followed up until it occurs');
  assert.equal(items.get('consent_before_disclosure')?.status, 'open', 'Linda is present, so relative items apply');
  assert.ok(!items.has('welcome_patient'), 'clinic-only item not listed for a ward case');
  assert.equal(list.complete, false);
  const counted = list.items.filter(item => item.kind !== 'report');
  const earned = counted.filter(item => item.status === 'done' || item.status === 'kept').reduce((sum, item) => sum + item.weight, 0);
  const possible = counted.reduce((sum, item) => sum + item.weight, 0);
  assert.equal(list.percent, Math.floor(100 * earned / possible), 'weighted like the report score');
  assert.ok(list.percent > 0 && list.percent < 100);
}

// 2. A broken rule turns red and blocks 100%.
{
  const met: Record<string, boolean> = {};
  for (const item of RUBRIC) met[item.id] = true;
  met.no_unauthorized_disclosure = false;
  const list = liveChecklist(frank, log(frank, ['tom']), results(met));
  assert.equal(byId(list).get('no_unauthorized_disclosure')?.status, 'missed');
  assert.equal(list.complete, false);
  assert.ok(list.percent < 100, `percent ${list.percent}`);
}

// 3. All actions demonstrated: 100%. An unobserved explanation still blocks completion.
{
  const met: Record<string, boolean | null> = {};
  for (const item of RUBRIC) met[item.id] = true;
  met.eye_contact = null; // decided only at the end: kept while not broken
  const list = liveChecklist(frank, log(frank, ['linda']), results(met));
  assert.equal(list.percent, 100);
  assert.equal(list.complete, true);
  met.exam_explained = null;
  assert.equal(liveChecklist(frank, log(frank, ['linda']), results(met)).complete, false);
}

// 4. Nearly done never rounds up to 100.
{
  const met: Record<string, boolean | null> = {};
  for (const item of RUBRIC) met[item.id] = true;
  met.greet_patient = null; // weight 2 of ~150
  const list = liveChecklist(frank, log(frank, ['linda']), results(met));
  assert.equal(list.complete, false);
  assert.ok(list.percent >= 95 && list.percent < 100, `one small item open shows ${list.percent}%, never 100`);
}

// 5. Margaret: no relatives -> no relative items; her TIA explanation is (non-severe) news, so its steps are listed.
//    A case without any news lists no bad-news steps.
{
  const items = byId(liveChecklist(margaret, log(margaret, []), results({})));
  assert.ok(!items.has('consent_before_disclosure'), 'no relative items without relatives');
  assert.ok(items.has('spikes_empathy'), 'non-severe news still has its steps');
  assert.ok(items.has('time_of_onset'));
  const { badNews, ...withoutNews } = margaret;
  const none = byId(liveChecklist(withoutNews as CaseFile, log(margaret, []), results({})));
  assert.ok(!none.has('spikes_empathy'), 'no bad-news steps without news');
}

console.log('Checklist passed — applicable actions, rules kept, partial progress and 100% only when complete.');
