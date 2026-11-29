// Live clinical note: structured history from what the patient (or a relative) said, and its comparison with the
// case file for the report. The model never sees the case file here, so the note cannot contain unsaid facts.
import { relativeById } from '../shared/encounter';
import { NOTE_LABELS, NOTE_SECTIONS, emptyNote, type ClinicalNote, type NoteCheck, type NoteRequest, type NoteResponse, type NoteSection } from '../shared/note';
import type { CaseFact, CaseFile, TranscriptTurn } from '../shared/types';
import { keywords, stageNote } from './keywords';
import type { TextAsk } from './text';

const MAX_TURNS = 60;
const MAX_ITEMS = 8;
const MAX_CHARS = 160;

export function sectionOf(c: CaseFile, fact: CaseFact): NoteSection {
  if (/\b(?:mother|father|mum|mom|dad|parent|brother|sister|family)\b/i.test(`${fact.id} ${fact.text}`) && fact.category !== 'complaint') return 'family';
  switch (fact.category) {
    case 'complaint': return c.facts.find(item => item.category === 'complaint' && item.critical)?.id === fact.id ? 'presenting_complaint' : 'hpi';
    case 'history': return 'past_history';
    case 'medication': return 'medications';
    case 'social': return 'social';
    default: return 'ice';
  }
}

function spokenTurns(transcript: TranscriptTurn[]) {
  return transcript.filter(turn => (turn.speaker === 'patient' || turn.speaker === 'relative') &&
    typeof turn.text === 'string' && !stageNote.test(turn.text));
}

function overlap(a: Set<string>, b: Set<string>): number {
  let n = 0;
  for (const word of a) if (b.has(word)) n++;
  return n;
}

// Same rule as the heuristic report: a statement counts as said when most of its keywords were spoken.
function saidAloud(fact: CaseFact, turns: { words: Set<string> }[]): boolean {
  return [fact.layPhrase, fact.text].map(keywords).some(words => words.size > 0 &&
    turns.some(turn => overlap(turn.words, words) >= Math.min(words.size, Math.max(2, Math.ceil(words.size * 0.6)))));
}

export function noteFromFacts(c: CaseFile, transcript: TranscriptTurn[], revealedFactIds: string[]): ClinicalNote {
  const note = emptyNote();
  const turns = spokenTurns(transcript).map(turn => ({ words: keywords(turn.text) }));
  for (const fact of c.facts) {
    if (revealedFactIds.includes(fact.id) || saidAloud(fact, turns)) note[sectionOf(c, fact)].push(fact.text);
  }
  return note;
}

export function noteMessages(c: CaseFile, transcript: TranscriptTurn[]) {
  const lines = transcript.filter(turn => turn.speaker !== 'system' && typeof turn.text === 'string' && !stageNote.test(turn.text))
    .slice(-MAX_TURNS).map(turn => {
      const who = turn.speaker === 'student' ? 'Doctor' : turn.speaker === 'patient' ? 'Patient'
        : `${relativeById(c, turn.who ?? '')?.name ?? 'Relative'} (${relativeById(c, turn.who ?? '')?.relation ?? 'relative'})`;
      return `${who}: ${turn.text.slice(0, 1000)}`;
    });
  const keys = NOTE_SECTIONS.map(section => `"${section}" (${NOTE_LABELS[section]})`).join(', ');
  return [
    { role: 'system' as const, content: [
      'You are a clinical scribe. Write the history taken so far as a JSON object with exactly these keys, each an array of short clinical phrases (at most 12 words each):',
      keys + '.',
      'Use only what the patient or a relative actually said in the transcript. Never add anything from outside the transcript, never infer a diagnosis, and never record the doctor\'s own suggestions as facts unless the patient confirmed them.',
      'Write in clinical shorthand (e.g. "L arm weakness since yesterday morning"). Use an empty array when nothing was said for a section.',
      'Record each piece of information in exactly ONE section, never the same statement twice. Only clinically useful content counts: skip jokes, small talk, greetings and who brought the patient in. Social history means smoking, alcohol, drugs, work, living situation; ICE means the patient\'s own ideas, worries or expectations stated as such. A section stays empty until the doctor has actually covered it.',
    ].join('\n') },
    { role: 'user' as const, content: lines.length ? lines.join('\n') : '(No conversation yet.)' },
  ];
}

export function parseNote(text: string): ClinicalNote | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, ''));
  } catch {
    return undefined;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const note = emptyNote();
  for (const section of NOTE_SECTIONS) {
    const items = record[section];
    if (items === undefined) continue;
    if (!Array.isArray(items) || !items.every(item => typeof item === 'string')) return undefined;
    note[section] = (items as string[]).map(item => item.trim().slice(0, MAX_CHARS)).filter(Boolean).slice(0, MAX_ITEMS);
  }
  if (!NOTE_SECTIONS.some(section => section in record)) return undefined;
  return note;
}

export async function noteFor(backend: { ask: TextAsk } | undefined, c: CaseFile, req: NoteRequest): Promise<NoteResponse> {
  const fallback = (): NoteResponse => ({ note: noteFromFacts(c, req.transcript, req.revealedFactIds ?? []), source: 'facts' });
  if (!backend) return fallback();
  try {
    const note = parseNote(await backend.ask(noteMessages(c, req.transcript), { json: true, timeoutMs: 15_000 }));
    return note ? { note, source: 'llm' } : fallback();
  } catch (error) {
    console.error('[note] Using facts fallback:', error instanceof Error ? error.message : error);
    return fallback();
  }
}

// Everything in the case file a correct note line could be based on.
function evidence(c: CaseFile): Set<string>[] {
  const record = c.record as unknown as Record<string, unknown>;
  const strings = (value: unknown): string[] => typeof value === 'string' ? [value]
    : Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
  return [
    ...c.facts.flatMap(fact => [fact.text, fact.layPhrase]),
    c.openingLine, c.patient.occupation, ...c.patient.lifeStory ?? [],
    ...strings(record.summary), ...strings(record.history), ...strings(record.medications), ...strings(record.allergies),
    ...c.record.relatives.map(relative => `${relative.name} ${relative.relation}`),
  ].map(keywords).filter(words => words.size > 0);
}

export function compareNote(c: CaseFile, note: ClinicalNote): NoteCheck {
  const lines = NOTE_SECTIONS.flatMap(section => (note[section] ?? []).map(line => ({ section, line, words: keywords(line) })));
  const facts = c.facts.map(fact => {
    const words = new Set([...keywords(fact.text), ...keywords(fact.layPhrase)]);
    const need = Math.min(2, words.size);
    const best = lines.map(item => ({ item, score: overlap(item.words, words) }))
      .sort((a, b) => b.score - a.score)[0];
    const captured = Boolean(best && need > 0 && best.score >= need);
    return { id: fact.id, text: fact.text, section: sectionOf(c, fact), captured, ...(captured ? { line: best.item.line } : {}) };
  });
  const support = evidence(c);
  const unsupported = lines.filter(({ words }) => words.size > 0 &&
    !support.some(item => overlap(words, item) >= Math.min(2, words.size))).map(({ section, line }) => ({ section, line }));
  const coverage = facts.length ? Math.round(facts.filter(fact => fact.captured).length / facts.length * 100) : 0;
  return { facts, unsupported, coverage };
}
