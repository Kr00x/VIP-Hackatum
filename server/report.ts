import type { CaseFile, NonverbalSignal, Report, SessionLog } from '../shared/types';
import { keywords, overlap } from './keywords';

const cueResponse = /\b(?:worr\w*|scar\w*|afraid|nervous|anxious|upset|uncomfortable|bother\w*|feel\w*|hesitat\w*|look(?:ed|ing)? away|fidget\w*|sigh\w*|take your time|hard to talk)\b/i;
const empathy = /\b(?:i understand|i can see|i hear you|that sounds|must be|sorry|take your time|i’m here|i'm here)\b/i;

const signalChecks: { signal: NonverbalSignal; label: string; good: boolean; detail: string }[] = [
  { signal: 'eye_contact', label: 'Eye contact', good: true, detail: 'You made eye contact.' },
  { signal: 'eye_level', label: 'Eye level', good: true, detail: 'You got down to the patient’s eye level.' },
  { signal: 'at_bedside', label: 'Bedside presence', good: true, detail: 'You approached the bedside.' },
  { signal: 'nod', label: 'Nodding', good: true, detail: 'You nodded during the encounter.' },
  { signal: 'smile', label: 'Smiling', good: true, detail: 'You smiled during the encounter.' },
  { signal: 'leaning_in', label: 'Leaning in', good: true, detail: 'You leaned toward the patient.' },
  { signal: 'turned_away', label: 'Turning away', good: false, detail: 'You turned away from the patient.' },
  { signal: 'arms_crossed', label: 'Crossed arms', good: false, detail: 'You crossed your arms.' },
  { signal: 'at_door', label: 'Standing at the door', good: false, detail: 'You remained at the door during part of the encounter.' },
  { signal: 'standing_over', label: 'Standing over the patient', good: false, detail: 'You stood over the patient.' },
  { signal: 'frown', label: 'Frowning', good: false, detail: 'You frowned during the encounter.' },
];

function rows<T>(value: T[] | undefined): T[] {
  return Array.isArray(value) ? value.filter(row => row != null) : [];
}

export function heuristicReport(c: CaseFile, log?: Partial<SessionLog> | null): Report {
  const transcript = rows(log?.transcript).filter(turn => typeof turn.text === 'string' && Number.isFinite(turn.t));
  const studentTurns = transcript.filter(turn => turn.speaker === 'student').sort((a, b) => a.t - b.t);
  const patientTurns = transcript.filter(turn => turn.speaker === 'patient').map(turn => ({ ...turn, words: keywords(turn.text) }));
  const tools = rows(log?.tools).filter(event => event.call?.args && Number.isFinite(event.t));

  const facts = c.facts.map(fact => {
    const statements = [fact.layPhrase, fact.text].map(keywords);
    const spoken = patientTurns.find(turn => statements.some(words =>
      words.size > 0 && overlap(turn.words, words) >= Math.min(words.size, Math.max(2, Math.ceil(words.size * 0.6)))));
    const called = tools.some(({ call }) => call.name === 'reveal_fact' && call.args.factId === fact.id);
    const evidence = spoken?.text ?? (called ? 'The patient disclosed this fact.' : undefined);
    return { id: fact.id, text: fact.text, critical: fact.critical === true, uncovered: called || Boolean(spoken), evidence };
  });

  const cues = c.cues.map(cue => {
    const shown = tools.filter(({ call }) => call.name === 'show_cue' && call.args.cue === cue.cue &&
      (call.args.factId === cue.factId || (call.args.factId == null && c.cues.filter(item => item.cue === cue.cue).length === 1)));
    const noticed = shown.map(event => studentTurns.filter(turn => turn.t >= event.t).slice(0, 2)
      .find(turn => cueResponse.test(turn.text))).find(Boolean);
    return { id: cue.id, cue: cue.cue, noticed: Boolean(noticed), evidence: noticed?.text };
  });

  const signals = new Set(rows(log?.signals).filter(event => event.on === true).map(event => event.signal));
  const nonverbal: Report['nonverbal'] = signalChecks.filter(check => signals.has(check.signal) &&
    (check.signal !== 'at_bedside' && check.signal !== 'standing_over' || (log?.setting ?? c.setting) === 'bed'))
    .map(check => ({ label: check.label, verdict: check.good ? 'good' : 'bad', detail: check.detail }));
  const screenStaringMs = log?.screenStaringMs;
  if (typeof screenStaringMs === 'number' && Number.isFinite(screenStaringMs) && screenStaringMs > 0) {
    nonverbal.push({ label: 'Record panel', verdict: 'bad', detail: `You looked away while the patient was speaking for ${Math.round(screenStaringMs / 1000)} s with the record open.` });
  }
  if (!nonverbal.length) nonverbal.push({ label: 'Body language', verdict: 'neutral', detail: 'No assessable body-language signals were recorded.' });

  const answer = log?.quiz?.answerIndex;
  const news = c.badNews;
  const quiz = news && typeof answer === 'number' && Number.isInteger(answer) && news.options[answer] !== undefined
    ? { question: news.question, chosen: news.options[answer], correct: news.options[news.correctIndex] ?? '',
        isCorrect: answer === news.correctIndex, explanation: news.explanation }
    : undefined;

  const points = (value: number, possible: number, empty = 100) => possible ? Math.round(100 * value / possible) : empty;
  const history = points(facts.reduce((sum, fact) => sum + (fact.uncovered ? (fact.critical ? 2 : 1) : 0), 0),
    facts.reduce((sum, fact) => sum + (fact.critical ? 2 : 1), 0));
  const nonverbalScore = points(nonverbal.filter(item => item.verdict === 'good').length,
    nonverbal.filter(item => item.verdict !== 'neutral').length, 50);
  const cueScore = points(cues.filter(cue => cue.noticed).length, cues.length);
  const newsDelivered = tools.find(event => event.call.name === 'bad_news_received');
  const empatheticTurns = studentTurns.filter(turn => empathy.test(turn.text));
  const empathyScore = newsDelivered
    ? (empatheticTurns.some(turn => turn.t > newsDelivered.t) ? 100 : empatheticTurns.length ? 50 : 0)
    : Math.min(100, empatheticTurns.length * 50);
  const strengths: string[] = [];
  const improvements: string[] = [];
  if (facts.length && history >= 70) strengths.push('You elicited most of the relevant history.');
  if (cues.some(cue => cue.noticed)) strengths.push('You followed up on the patient’s body language.');
  if (empathyScore) strengths.push('You acknowledged the patient’s feelings.');
  if (facts.some(fact => !fact.uncovered)) improvements.push('Use focused follow-up questions to cover the missed history.');
  if (cues.some(cue => !cue.noticed)) improvements.push('Pause and ask how the patient feels when they hesitate or look away.');
  if (nonverbal.some(item => item.verdict === 'bad')) improvements.push('Face the patient and give them your attention while they speak.');
  if (empathyScore < 100) improvements.push('Acknowledge the patient’s reaction and give them time to respond.');

  return {
    caseId: c.id, generatedBy: 'heuristic',
    score: { total: Math.round(history * 0.4 + nonverbalScore * 0.2 + cueScore * 0.2 + empathyScore * 0.2),
      history, nonverbal: nonverbalScore, cues: cueScore, empathy: empathyScore },
    facts, cues, nonverbal, quiz,
    trustCurve: rows(log?.trust).filter(point => Number.isFinite(point.t) && Number.isFinite(point.value))
      .map(({ t, value }) => ({ t, value })),
    strengths, improvements, diagnosis: c.diagnosis,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function firstJsonObject(text: string): Record<string, unknown> {
  let start = 0;
  let depth = 0;
  let quoted = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (depth === 0) {
      if (char === '{') {
        start = i;
        depth = 1;
      }
    } else if (quoted) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') quoted = false;
    } else if (char === '"') {
      quoted = true;
    } else if (char === '{') {
      depth++;
    } else if (char === '}' && --depth === 0) {
      try {
        return JSON.parse(text.slice(start, i + 1));
      } catch {
        // Keep looking if the surrounding prose contained braces.
      }
    }
  }
  throw new Error('Text backend returned no JSON report object');
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === 'string');
}

function isNonverbalRow(value: unknown): value is Report['nonverbal'][number] {
  return isRecord(value) && typeof value.label === 'string' && typeof value.detail === 'string' &&
    (value.verdict === 'good' || value.verdict === 'bad' || value.verdict === 'neutral');
}

function assessmentRows(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

export function parseReport(text: string, baseline: Report): Report {
  const parsed = firstJsonObject(text);
  const score = { ...baseline.score };
  const scores = ['total', 'history', 'nonverbal', 'cues', 'empathy'] as const;
  if (isRecord(parsed.score)) {
    for (const name of scores) {
      const value = parsed.score[name];
      if (typeof value === 'number' && value >= 0 && value <= 100) score[name] = value;
    }
  }
  const factRows = assessmentRows(parsed.facts);
  const facts = baseline.facts.map(fact => {
    const row = factRows.find(item => item.id === fact.id);
    return {
      ...fact,
      uncovered: typeof row?.uncovered === 'boolean' ? row.uncovered : fact.uncovered,
      evidence: typeof row?.evidence === 'string' ? row.evidence : fact.evidence,
    };
  });
  const cueRows = assessmentRows(parsed.cues);
  const cues = baseline.cues.map(cue => {
    const row = cueRows.find(item => item.id === cue.id);
    return {
      ...cue,
      noticed: typeof row?.noticed === 'boolean' ? row.noticed : cue.noticed,
      evidence: typeof row?.evidence === 'string' ? row.evidence : cue.evidence,
    };
  });
  const nonverbal = Array.isArray(parsed.nonverbal) && parsed.nonverbal.every(isNonverbalRow)
    ? parsed.nonverbal.map(({ label, verdict, detail }) => ({ label, verdict, detail }))
    : baseline.nonverbal;

  return {
    ...baseline, generatedBy: 'llm', score, facts, cues, nonverbal,
    strengths: isStringArray(parsed.strengths) ? parsed.strengths : baseline.strengths,
    improvements: isStringArray(parsed.improvements) ? parsed.improvements : baseline.improvements,
  };
}
