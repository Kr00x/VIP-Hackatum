import type { CaseFact, CaseFile } from './types';

const stopWords = new Set(`about after again also and any are been before being but can could did does doing for from had has have her here him his how into just like much not now off once only our out over patient said she since some tell than that the their them then there these they thing think this those through too under use very was were what when where whether which while who will with would you your`.split(' '));

const topics = [
  'smoke smokes smoking smoker tobacco cigarette cigarettes rauch* tabak zigarette*',
  'alcohol drink drinks drinking beer beers wine liquor alkohol bier wein trink*',
  'meds medicine medication medications pills tablets prescribed prescription prescriptions medikament* tabletten',
  'anticoagulant anticoagulation thinner thinners warfarin apixaban rivaroxaban blutverdünn*',
  'palpitations racing flutter flutters skipped heartbeat arrhythmia afib fibrillation',
  'weak weakens weakened weakness weakly limp',
  'numb numbness tingling pins',
  'speech speaking speak talking words word speechless',
  'worry worried worries concern concerns afraid fear scared anxious',
  'family relatives mother father mum mom dad parents sister brother',
  'work working job occupation employment',
  'drive drives driving licence license truck trucking',
  'hypertension',
  'onset start started begin began',
  'headache headaches migraine migraines',
  'dizzy dizziness vertigo spinning',
  'stroke strokes tia ministroke',
  'drug drugs meth methamphetamine cannabis cocaine opioid opioids substance substances',
  'duration lasted resolved resolution recovery recovered passed',
  'face facial mouth droop smile',
  'adherence adherent missed forget forgot stopped',
  'dyslipidemia cholesterol lipids',
  'residual residuals lingering remaining',
  'unconscious consciousness fainted faint blackout collapsed',
];
const aliases = new Map(topics.flatMap(topic => {
  const words = topic.split(' ');
  return words.map(word => [word, words[0]] as const);
}));
const topicStems = [...aliases].filter(([word]) => word.endsWith('*')).map(([word, topic]) => [word.slice(0, -1), topic]);

export function keywords(text: string): Set<string> {
  const words = text.toLowerCase()
    .replace(/\b(?:mini[- ]stroke)\b/g, 'ministroke')
    .replace(/\b(?:high blood pressure|blood pressure)\b/g, 'hypertension')
    .replace(/\b(?:af|a-fib)\b/g, 'afib')
    .match(/[\p{L}0-9]+/gu) ?? [];
  return new Set(words.filter(word => (word.length > 2 || /^\d+$/.test(word)) && !stopWords.has(word))
    .map(word => aliases.get(word) ?? topicStems.find(([stem]) => word.startsWith(stem))?.[1] ?? word));
}

export function overlap(a: Set<string>, b: Set<string>): number {
  return [...a].filter(word => b.has(word)).length;
}

const topicNames = new Set(aliases.values());
const honestyAppeal = /\b(?:be honest|honestly|are you sure|i need to know|(?:it )?matters for your|important for your|ehrlich|ganz genau|sind sie sicher)\b|\b(?:really|wirklich|exactly)\s*\?|\b(?:tell me exactly|exactly (?:how|what|when|which)|(?:how|what|when|which)\b[^.!?]*\bexactly)\b/i;
const contextualProbe = /\b(?:how (?:many|much|often|long|bad|severe|recently)|since when|when exactly|what (?:kind|dose|amount)|every (?:day|night)|do you still|did you stop|did you miss|wie (?:viel\w*|oft|lange|schlimm)|seit wann)\b/i;
const rationale = /\b(?:it matters|this matters|it(?:['’]s| is) important|this is important|because|weil|das ist wichtig)\b/i;

export type DisclosureStyle = 'direct' | 'vague' | 'ladder';

const sensitiveTopics: Readonly<Record<string, string>> = {
  smoke: 'your smoking',
  alcohol: 'your drinking',
  drug: 'your drug use',
  anticoagulant: 'your medicines',
  meds: 'your medicines',
  adherence: 'how you take your medicines',
  hypertension: 'your blood pressure',
  dyslipidemia: 'your cholesterol',
  palpitations: 'your heartbeat',
  worry: 'your worries',
};
const symptomTopics: Readonly<Record<string, string>> = {
  onset: 'when it started',
  duration: 'how long it lasted',
  residual: 'how you feel now',
  speech: 'your speech',
  face: 'your face',
  weak: 'your strength',
  numb: 'changes in feeling',
  headache: 'headaches',
  dizzy: 'dizziness',
  unconscious: 'what you remember',
};

function factTopics(fact: CaseFact): string[] {
  return [...keywords(fact.id), ...keywords(fact.askedBy?.join(' ') ?? '')];
}

export function typicalHiddenTopic(fact: CaseFact): boolean {
  return fact.category === 'concern' || factTopics(fact).some(topic => Object.hasOwn(sensitiveTopics, topic));
}

export function disclosureTopic(fact: CaseFact): string {
  for (const topic of factTopics(fact)) {
    if (Object.hasOwn(sensitiveTopics, topic)) return sensitiveTopics[topic];
    if (Object.hasOwn(symptomTopics, topic)) return symptomTopics[topic];
  }
  switch (fact.category) {
    case 'complaint': return 'your symptoms';
    case 'medication': return 'your medicines';
    case 'social': return 'your habits and lifestyle';
    case 'family': return 'your family history';
    case 'concern': return 'your worries';
    case 'exam': return 'how you are getting on physically';
    default: return 'your past health';
  }
}

function stableHash(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
  return hash >>> 0;
}

export function disclosureStyles(c: CaseFile): ReadonlyMap<string, DisclosureStyle> {
  const primary = c.facts.find(fact => fact.category === 'complaint');
  const opening = keywords(c.openingLine);
  const candidates = c.facts.flatMap(fact => {
    if (fact === primary || fact.style === 'direct' ||
        (fact.category === 'complaint' && [...keywords(fact.id)].some(topic => topicNames.has(topic) && opening.has(topic)))) return [];
    const typical = typicalHiddenTopic(fact);
    const priority = fact.style === 'vague' ? 5 : fact.ladder?.length ? 4 :
      fact.critical && typical ? 3 : fact.critical ? 2 : typical ? 1 : 0;
    return [{ fact, priority, hash: stableHash(`${c.id}:${fact.id}`) }];
  }).sort((a, b) => b.priority - a.priority || Number(!!b.fact.critical) - Number(!!a.fact.critical) ||
    b.hash - a.hash || (a.fact.id < b.fact.id ? -1 : 1));
  const budget = Math.max(Number(c.facts.length >= 3), Math.round(c.facts.length * 0.2));
  const hidden = new Set(candidates.slice(0, budget).map(({ fact }) => fact.id));
  return new Map(c.facts.map(fact => [fact.id, hidden.has(fact.id) ? (fact.ladder?.length ? 'ladder' : 'vague') : 'direct']));
}

export function pressure(studentText: string): boolean {
  return honestyAppeal.test(studentText) || /^\s*exactly[.!?\s]*$/i.test(studentText);
}

/** Short follow-ups can inherit the single subject of the previous student turn. */
export function probeFacts(caseFile: CaseFile, studentText: string, previous: readonly string[] = []): string[] {
  const question = studentText.split(rationale, 1)[0];
  const words = question.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const asked = keywords(question);
  const matched = caseFile.facts.filter(fact => {
    if (fact.askedBy?.length) {
      return fact.askedBy.some(stem => {
        const parts = stem.match(/[\p{L}\p{N}]+/gu) ?? [stem];
        return words.some((_, index) =>
          parts.every((part, offset) => words[index + offset]?.startsWith(part)));
      // Same topic in other words: "medicine" asks what "medication" asks.
      }) || fact.askedBy.some(stem => [...keywords(stem)].some(word => topicNames.has(word) && asked.has(word)));
    }
    const fromId = [...keywords(fact.id)];
    const topics = fromId.filter(word => topicNames.has(word));
    const candidates = topics.length ? topics : [...keywords(fact.text)].filter(word => topicNames.has(word));
    return candidates.some(word => asked.has(word)) || fromId.some(word => asked.has(word));
  }).map(fact => fact.id);
  if (matched.length || [...asked].some(word => topicNames.has(word))) return matched;
  return previous.length === 1 && (contextualProbe.test(question) || pressure(question)) ? [...previous] : [];
}

/** Two completed probes unlock the truth. One advances to the most candid interim reply. */
export function rung(fact: CaseFact, probes: number, pressed: boolean): number {
  const length = fact.ladder?.length ?? 0;
  const count = probes + (pressed ? 2 : 0);
  if (!length || count >= 2) return length;
  return count === 1 ? length - 1 : 0;
}
