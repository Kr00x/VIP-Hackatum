import { startOf } from '../../../shared/encounter';
import type { CaseFile, TranscriptTurn } from '../../../shared/types';
import { bus } from '../bus';

const questions = [
  /\bwho (?:are you|is (?:this|that|she|he))\b/,
  /\bwhat(?:'s| is) your (?:full )?name\b/,
  /\b(?:may|can|could) i ask (?:your (?:full )?name|who you are)\b/,
  /\band you are(?:\s*\?|$)/,
  /\bintroduce yourself\b/,
  /\bhow are you related\b/,
  /\bare you (?:(?:his|her|their) |(?:a |the )?)(?:wife|husband|son|daughter|family(?: member)?|relative)\b/,
  /\b(?:can|could|would) you tell me your (?:full )?name\b/,
  /\bwer (?:sind sie|ist das)\b/,
  /\bwie (?:heißen sie|heissen sie|ist ihr name)\b/,
  /\bsind sie (?:(?:die|der|seine?|ihre?) )?(?:frau|ehefrau|mann|ehemann|sohn|tochter|angehörige[rs]?)\b/,
];
const introduction = /\b(?:i'm|i am|my name is|(?:my )?name's|ich bin|ich heiße|ich heisse|mein name ist)\b/;
const affirmative = /^(?:(?:oh|well|ach)\W+)?(?:yes|yeah|that's me|that's right|correct|ja|genau)\b/;
const relations = [
  ['wife', 'ehefrau', 'frau'],
  ['husband', 'ehemann', 'mann'],
  ['son', 'sohn'],
  ['daughter', 'tochter'],
  ['father', 'dad', 'vater', 'papa'],
  ['mother', 'mom', 'mum', 'mutter', 'mama'],
  ['brother', 'bruder'],
  ['sister', 'schwester'],
  ['relative', 'family', 'family member', 'angehörige', 'angehöriger'],
];

const normalize = (text: string) => text.normalize('NFC').toLowerCase().replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim();
const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const alternatives = (words: string[]) => words.map(escapeRegex).join('|');
const word = (words: string[]) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${alternatives(words)})(?![\\p{L}\\p{N}])`, 'u');
const relationWords = (relation: string) => relations.find(group => group.includes(relation)) ?? [relation];

function patientRelationMention(relation: string, sex: CaseFile['patient']['sex']) {
  const female = sex === 'F';
  const inverse: Record<string, string> = {
    wife: 'husband', husband: 'wife',
    son: female ? 'mother' : 'father', daughter: female ? 'mother' : 'father',
    father: female ? 'daughter' : 'son', mother: female ? 'daughter' : 'son',
    brother: female ? 'sister' : 'brother', sister: female ? 'sister' : 'brother',
  };
  const role = inverse[relationWords(normalize(relation))[0]];
  if (role) return word(relationWords(role).flatMap(name => [`my ${name}`, `mein ${name}`, `meine ${name}`]));
}

function person(id: string, name: string, relation?: string) {
  const parts = normalize(name).split(' ');
  const first = escapeRegex(parts[0]);
  const greeting = '(?:(?:hello|hi|hey|good morning|good afternoon|hallo|guten tag|danke|thanks)[ ,]+)?';
  const addressStart = `(?:^|[.!?]\\s*)${greeting}${first}`;
  const addressEnd = '(?=\\s*(?:[,.!?]|$)| (?:can|could|would|will|please|können|kannst|bitte)\\b)';
  return {
    id,
    firstName: word([parts[0]]),
    name: word([parts[0], parts[parts.length - 1]]),
    relation: relation ? word(relationWords(normalize(relation))) : undefined,
    address: new RegExp(`${addressStart}${addressEnd}|,\\s*${first}(?=\\s*(?:[,.!?]|$))`, 'u'),
  };
}

type SpokenTurn = Pick<TranscriptTurn, 'speaker' | 'who' | 'text'>;

export function createIdentityTracker(caseFile: CaseFile) {
  const patient = person('patient', caseFile.patient.name);
  const relatives = caseFile.record.relatives.map(relative => ({
    ...person(relative.id, relative.name, relative.relation),
    mentionsPatient: patientRelationMention(relative.relation, caseFile.patient.sex),
  }));
  const people = [patient, ...relatives];
  const patientName = normalize(caseFile.patient.name);
  const [first, ...rest] = patientName.split(' ');
  const surname = rest[rest.length - 1] ?? first;
  const titled = `(?:mr|mrs|ms|herr|frau)\\.? ${escapeRegex(surname)}`;
  const patientQuestion = new RegExp(`(?:\\b(?:are you|sind sie) (?:${alternatives([patientName, first])}|${titled})|(?:^|[.!?]\\s*)${titled})(?=\\s*(?:[,.!?]|$))`, 'u');
  const known = new Set<string>();
  const heard = new Set<string>();
  let repliesLeft = 0;
  let confirmingPatient = false;

  function observe(turn: SpokenTurn): string[] {
    const text = normalize(turn.text);
    if (!text || turn.speaker === 'system' || /\[(?:event|director)\]/.test(text)) return [];
    const speaker = turn.speaker === 'patient' ? patient.id : turn.who;
    const relativeSpeaker = turn.speaker === 'relative' ? relatives.find(relative => relative.id === speaker) : undefined;
    if (turn.speaker === 'relative' && !relativeSpeaker) return [];

    const discovered: string[] = [];
    function reveal(id: string) {
      if (known.has(id)) return;
      known.add(id);
      discovered.push(id);
    }

    if (turn.speaker === 'student') {
      for (const person of people) {
        if (heard.has(person.id) && person.address.test(text)) reveal(person.id);
      }
      const namedQuestion = patientQuestion.test(text);
      if (namedQuestion || questions.some(question => question.test(text))) {
        repliesLeft = 2;
        confirmingPatient = namedQuestion || patient.name.test(text);
      }
    } else if (repliesLeft > 0) {
      repliesLeft--;
      for (const person of people) {
        if (person.name.test(text) || person.relation?.test(text)) reveal(person.id);
      }
      if (speaker && introduction.test(text)) reveal(speaker);
      if (speaker === patient.id && confirmingPatient && affirmative.test(text)) reveal(patient.id);
      if (relativeSpeaker?.mentionsPatient?.test(text)) reveal(patient.id);
    }

    for (const person of people) {
      if (person.firstName.test(text)) heard.add(person.id);
    }
    return discovered;
  }

  return { observe, isKnown: (id: string) => known.has(id), known: () => new Set(known) };
}

export function createIdentity(caseFile: CaseFile) {
  const { observe, ...identity } = createIdentityTracker(caseFile);
  let present = startOf(caseFile).relativesPresent;
  const stopPhase = bus.on('encounter:phase', ({ relativesPresent }) => { present = relativesPresent; });
  const stopTranscript = bus.on('transcript', turn => {
    // Voice connections already emit relative_speak as a transcript turn.
    if (turn.speaker === 'relative' && !present.includes(turn.who ?? '')) return;
    for (const id of observe(turn)) bus.emit('identity:known', { id });
  });
  return { ...identity, dispose() { stopTranscript(); stopPhase(); } };
}
