// Letter -> case: turns a pasted doctor's letter into a validated case in the app's case format.
// The model writes the JSON using an existing case as the template; Kilian's validator (shared/caseValidate.ts)
// is the gate, with one repair attempt that shows the model the validator's message.
import { validateCase } from '../shared/caseValidate';
import { encounterOf } from '../shared/encounter';
import { RUBRIC } from '../shared/rubric';
import type { CaseFile } from '../shared/types';
import type { AskMessage, TextAsk } from './text';

export const MAX_LETTER_CHARS = 8000;

export class CaseGenError extends Error {
  constructor(public status: 400 | 413 | 422, message: string) {
    super(message);
  }
}

export function slugId(name: string, taken: Set<string>): string {
  const base = name.toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, ' ').replace(/[_\s-]+/g, '-')
    .replace(/^-+|-+$/g, '').slice(0, 48) || 'case';
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  return id;
}

function caseMessages(letter: string, example: CaseFile): AskMessage[] {
  return [
    { role: 'system', content: [
      'You turn a doctor\'s letter into a virtual neurology patient for medical students who practise history-taking.',
      'Return ONE JSON object with exactly the same structure, field names and value types as the example case below. Rules:',
      '- Every medical fact must come from the letter. Do not invent diagnoses, results or history the letter does not support.',
      '- facts: 8–12 items. "text" is clinical, "layPhrase" is how this patient would say it. Make 2–3 sensitive facts (alcohol, adherence, fears, family) "disclose": {"type":"trust","min":55–75}; the rest "on_ask".',
      '- cues refer to those sensitive facts; exam must include smile, raise_arms, follow_finger and squeeze_hands with findings that fit the letter.',
      '- Give the patient a distinct personality and speech style that fits the letter. specialty is "neurology"; trust.start between 45 and 50.',
      '- Use setting "bed" with encounter.entry "knock_enter" (ward), or "desk" with "patient_enters" if the letter describes a clinic visit.',
      `- objectives[].rubricIds only from: ${RUBRIC.map(item => item.id).join(', ')}.`,
      '- Keep relatives to those the letter mentions (none is fine). Avatars are replaced by the app; keep the example\'s avatar fields.',
      'Example case:',
      JSON.stringify(example),
    ].join('\n') },
    { role: 'user', content: `Doctor's letter:\n${letter}` },
  ];
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, ''));
  } catch {
    return undefined;
  }
}

// Avatars must be files the app ships: take them from an example of the same body type.
function withAvatars(candidate: unknown, examples: CaseFile[]): unknown {
  if (typeof candidate !== 'object' || candidate === null) return candidate;
  const c = candidate as Partial<CaseFile> & Record<string, unknown>;
  const people = examples.flatMap(example => [example.patient.avatar, ...example.record.relatives.map(r => r.avatar)])
    .filter((avatar): avatar is NonNullable<typeof avatar> => Boolean(avatar));
  const pick = (body: unknown) => people.find(avatar => avatar.body === body) ?? people[0];
  if (c.patient && typeof c.patient === 'object') c.patient = { ...c.patient, avatar: pick(c.patient.sex) };
  if (c.record && typeof c.record === 'object' && Array.isArray(c.record.relatives)) {
    c.record = { ...c.record, relatives: c.record.relatives.map(r =>
      r && typeof r === 'object' && r.avatar ? { ...r, avatar: pick(r.avatar.body) } : r) };
  }
  return c;
}

export async function generateCase(ask: TextAsk, letter: string, examples: CaseFile[], taken: Set<string>): Promise<CaseFile> {
  const text = letter.trim();
  if (!text) throw new CaseGenError(400, 'Paste a doctor\'s letter first.');
  if (text.length > MAX_LETTER_CHARS) throw new CaseGenError(413, `The letter is longer than ${MAX_LETTER_CHARS} characters.`);
  // Template: a plain knock-and-enter ward case (the hallway case would turn every letter into a corridor scene).
  const template = examples.find(example => encounterOf(example).entry === 'knock_enter') ?? examples[0];
  const messages = caseMessages(text, template);
  let reply = await ask(messages, { json: true, timeoutMs: 90_000 });
  let problem = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    const candidate = withAvatars(parseJson(reply), examples) as Record<string, unknown> | undefined;
    if (candidate && typeof candidate === 'object') {
      const patient = candidate.patient as { name?: unknown } | undefined;
      const id = slugId(String(patient?.name ?? candidate.title ?? 'case'), taken);
      candidate.id = id;
      try {
        validateCase(candidate, id);
        return candidate as unknown as CaseFile;
      } catch (error) {
        problem = error instanceof Error ? error.message : String(error);
      }
    } else {
      problem = 'The answer was not a JSON object.';
    }
    if (attempt === 0) {
      reply = await ask([...messages, { role: 'user', content:
        `Your previous answer failed validation: ${problem}\nReturn the complete corrected JSON case.\nPrevious answer:\n${reply.slice(0, 40_000)}` }],
      { json: true, timeoutMs: 90_000 });
    }
  }
  throw new CaseGenError(422, `Could not build a valid case: ${problem}`);
}
