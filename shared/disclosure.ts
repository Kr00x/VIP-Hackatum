import type { CaseFact, CaseFile, ObserverContextLine, PatientState, PatientToolCall } from './types';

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

export function disclosureStyles(c: CaseFile): ReadonlyMap<string, DisclosureStyle> {
  const primary = c.facts.find(fact => fact.category === 'complaint');
  const styles = new Map<string, DisclosureStyle>();
  for (const fact of c.facts) {
    const direct = fact === primary || fact.style === 'direct';
    styles.set(fact.id, direct ? 'direct' : fact.ladder?.length ? 'ladder' : fact.style ?? 'direct');
  }
  if (![...styles.values()].some(style => style !== 'direct')) {
    const typical = c.facts.filter(fact => fact !== primary && fact.style !== 'direct' && typicalHiddenTopic(fact));
    for (const fact of typical.slice(0, 2)) styles.set(fact.id, 'vague');
  }
  return styles;
}

export type DisclosureMode = 'observer' | 'meaning' | 'keywords';
export function disclosureMode(value?: string | null): DisclosureMode {
  return value === 'keywords' || value === 'meaning' ? value : 'observer';
}

export function fullFactAvailable(c: CaseFile, s: PatientState, id: string, mode: DisclosureMode): boolean {
  if (!s.allowedFactIds.includes(id)) return false;
  const style = disclosureStyles(c).get(id);
  if (!style) return false;
  if (mode === 'meaning' || style === 'direct' || s.revealedFactIds?.includes(id)) return true;
  return (s.probes?.[id] ?? 0) >= (mode === 'keywords' && style === 'vague' ? 1 : 2);
}

export function probeCandidates(c: CaseFile, state: PatientState, speaker = state.persona): CaseFact[] {
  const styles = disclosureStyles(c);
  const knows = speaker === 'patient' ? undefined : c.record.relatives.find(r => r.id === speaker)?.knowsFactIds ?? [];
  return c.facts.filter(f => state.allowedFactIds.includes(f.id) && styles.get(f.id) !== 'direct' &&
    !state.revealedFactIds?.includes(f.id) && (!knows || knows.includes(f.id)));
}

/** Four spoken lines before the current question, in conversational order. */
export function recentDialogue(lines: readonly ({ speaker: string; text: string } | { role: string; text: string })[]): ObserverContextLine[] {
  const recent: ObserverContextLine[] = [];
  for (let i = lines.length - 1; i >= 0 && recent.length < 4; i--) {
    const line = lines[i];
    const speaker = 'speaker' in line ? line.speaker : line.role;
    if ((speaker === 'patient' || speaker === 'student') && line.text.trim() &&
        !/^\s*\[(?:Event|Director|Nonverbal)\]/i.test(line.text)) recent.unshift({ speaker, text: line.text });
  }
  return recent;
}

function namedProbeFacts(c: CaseFile, text: string): string[] {
  return probeFacts(c, text.replace(/\b(?:out|outside) for a light\b/gi, 'smoke'));
}

/** A named subject in the new question takes precedence over the topic of a previous turn. */
export function continuedProbeTopic(c: CaseFile, candidates: CaseFact[], studentLine: string, recent: readonly ObserverContextLine[]):
  { factId: string; source: 'named' | 'ladder' } | undefined {
  if (!recent.length || namedProbeFacts(c, studentLine).length) return;
  // “How many?” may continue a topic; “How many chairs do we need?” names its own subject.
  const quantity = /\bhow (?:many|much|often|long)\b\s*(.*)/i.exec(studentLine);
  const continuation = quantity
    ? /^(?:[?.,!]|$|(?:exactly|ago|of (?:those|them|it)|does (?:that|it)|do you get through|would you say|is that|has (?:that|it)|(?:a|per) (?:day|week|month))\b)/i.test(quantity[1])
    : contextualProbe.test(studentLine) || pressure(studentLine) || /\bthese days\?/i.test(studentLine);
  if (!continuation) return;
  for (const entry of [...recent].reverse()) {
    const named = namedProbeFacts(c, entry.text);
    const matched = candidates.filter(f => named.includes(f.id));
    if (matched.length) return matched.length === 1 ? { factId: matched[0].id, source: 'named' } : undefined;
    if (entry.speaker !== 'patient') continue;
    const wording = evidenceText(entry.text);
    const rungs = candidates.filter(f => f.ladder?.some(r => {
      const clause = evidenceText(r).split(/[.!?]/)[0].trim();
      return clause.split(/\s+/).length >= 3 && keywords(clause).size >= 2 && wording.includes(clause);
    }));
    if (rungs.length) return rungs.length === 1 ? { factId: rungs[0].id, source: 'ladder' } : undefined;
  }
}

export function fallbackProbe(c: CaseFile, state: PatientState, studentLine: string, previousLine = '', recent: readonly ObserverContextLine[] = []):
  Extract<PatientToolCall, { name: 'student_probe' }> | undefined {
  const candidates = probeCandidates(c, state);
  const named = namedProbeFacts(c, studentLine);
  const factIds = candidates.filter(f => named.includes(f.id)).map(f => f.id);
  const prior = recent.length ? recent : [{ speaker: 'student' as const, text: previousLine }];
  const continued = !named.length && continuedProbeTopic(c, candidates, studentLine, prior);
  if (continued) factIds.push(continued.factId);
  if (factIds.length > 0 && factIds.length <= 2) return { name: 'student_probe', args: {
    factIds, pressed: pressure(studentLine) || /\byou can level with me\b/i.test(studentLine),
  } };
}

export function allowedFactIds(facts: CaseFact[], trust: number, relativePresent: boolean): string[] {
  return facts.filter(({ disclose }) => {
    switch (disclose.type) {
      case 'on_ask': return true;
      case 'trust': return trust >= disclose.min;
      case 'relative_absent': return !relativePresent;
    }
  }).map(({ id }) => id);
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

const countWords = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const counts = new Map(countWords.map((word, i) => [word, i <= 20 ? i : (i - 18) * 10]));
const evidenceFiller = new Set(('a an the i you he she his him her me my we they their it is was were be at in for of on to from with or and that this ' +
  'during immediately about actually again been being could doctor give have had has just know like maybe much now only really said some then there they thing ' +
  'very want well what when which will with would yeah your take do how if supposed s pretty honest but').split(' '));
const denial = /\b(?:no|not|never|without|denies|denied|absent|none)\b/;
function evidenceText(text: string): string {
  return text.replace(/\b[A-Z][a-z]+ (?=worries|fears)/g, '').toLowerCase().replace(/[’‘]/g, "'")
    .replace(/\b(?:can't|cannot|couldn't|could not) find (?:the |my )?words?\b/g, 'trouble finding words')
    .replace(/\b(?:a few|a couple of) months? (?:ago|back)\b/g, 'several months ago')
    .replace(/\b(?:can't|cannot) drive\b/g, 'lose driving licence')
    .replace(/\b(?:worried|scared|afraid|worries|fears)\b/g, 'fear')
    .replace(/\b(?:dad|daddy)\b/g, 'father')
    .replace(/\b(?:can't|cannot|couldn't) (?:afford to )?lose\b/g, 'fear losing')
    .replace(/\b(?:doesn't|don't|didn't|won't|wouldn't) work(?: right)?\b/g, 'weak')
    .replace(/\b(?:doesn't|don't|didn't) always take\b/g, 'miss doses')
    .replace(/\b(?:can't|cannot) (?:put|bear) weight\b/g, 'weak')
    .replace(/\b(?:can't|cannot) stop thinking\b/g, 'worry')
    .replace(/\blosing\b/g, 'lose')
    .replace(/\b(?:(?:most|every) (?:nights?|evenings?)|nightly)\b/g, 'nightly')
    .replace(/n't\b/g, ' not')
    .replace(/\bone moment (?:i|we|he|she|it|they)\b/g, 'initially')
    .replace(/\bthis (morning|afternoon|evening)\b/g, 'today $1')
    .replace(/\b(?:a |one )pack\b/g, '20 cigarettes')
    .replace(/\b(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)[ -](one|two|three|four|five|six|seven|eight|nine)\b/g,
      (_, tens: string, unit: string) => String(counts.get(tens)! + counts.get(unit)!))
    .replace(/\b[a-z]+\b/g, word => counts.has(word) ? String(counts.get(word)) : word)
    .replace(/\b(year|month|week|day|hour|minute|cigarette|beer)s\b/g, '$1');
}
function evidenceWords(text: string): Set<string> {
  return new Set((text.match(/[a-z]+|\d+(?:\.\d+)?/g) ?? []).filter(w => !evidenceFiller.has(w) && !denial.test(w)));
}
const timeAnchor = /\b(?:yesterday|today|tomorrow|morning|afternoon|evening|tonight|last (?:night|week|month|year)|\d+(?:\.\d+)?(?:\s+(?:year|month|week|day|hour|minute|cigarette|beer))?)\b/g;
const clausesOf = (text: string) => text.split(/[;!?]|(?<!\d)\.|\.(?!\d)|,\s*|\s+(?=without\s+\w+ing\b)|\s+(?:but|although|however|and (?=(?:i|my|he|she|it|they|had|have|got|felt|was|were)\b))\s*/i);

// A bare duration (“been about thirty years”) describes the preceding subject.
// At the start of an answer a time fragment instead introduces the following subject.
const timeWords = new Set(('year month week day hour minute yesterday today tomorrow morning afternoon evening tonight night nightly ' +
  'last next ago since before after around almost roughly approximately back per every most more less earlier later for over').split(' '));
function factAnchors(clauses: string[], versions: string[]): Set<string> {
  const subjectWords = (text: string) => [...evidenceWords(text)].filter(word => !/^\d/.test(word) && !timeWords.has(word));
  const vocabulary = new Set(versions.flatMap(subjectWords));
  const parts = clauses.flatMap(clause => clause.split(/\s+and\s+/));
  const subjects = parts.map(part => {
    const words = subjectWords(part);
    return words.length ? words.some(word => vocabulary.has(word)) : undefined;
  });
  let relevant = subjects.find(subject => subject !== undefined) ?? true;
  const anchors = new Set<string>();
  for (const [i, part] of parts.entries()) {
    relevant = subjects[i] ?? relevant;
    if (relevant) for (const anchor of part.match(timeAnchor) ?? []) anchors.add(anchor);
  }
  return anchors;
}

// Compare like quantities. A date or age mentioned in a quote does not contradict
// a fact which specifies only an amount, and an omitted measurement is not a conflict.
function measurements(text: string): Map<string, Set<string>> {
  const result = new Map<string, Set<string>>();
  for (const anchor of text.replace(/\bnightly\b/g, 'evening').match(timeAnchor) ?? []) {
    const [amount, unit] = anchor.split(' ');
    const duration = unit && /^\d/.test(amount) && /^(?:year|month|week|day|hour|minute)$/.test(unit);
    const dimension = duration ? 'duration' : /^\d/.test(amount) ? unit ?? 'number'
      : /^(?:morning|afternoon|evening|tonight)$/.test(amount) ? 'time of day' : 'relative date';
    const values = result.get(dimension) ?? new Set<string>();
    values.add(anchor);
    result.set(dimension, values);
  }
  return result;
}

function agreesWithMeasurement(value: string, known: Set<string>): boolean {
  if (known.has(value)) return true;
  // Calendar months and years vary in length. Reject a conversion only if the intervals are disjoint.
  const days: Record<string, readonly [number, number]> = {
    year: [365, 366], month: [28, 31], week: [7, 7], day: [1, 1], hour: [1 / 24, 1 / 24], minute: [1 / 1440, 1 / 1440],
  };
  const [count, unit] = value.split(' ');
  if (!days[unit] || !/^\d/.test(count)) return false;
  return [...known].some(other => {
    const [amount, otherUnit] = other.split(' ');
    return otherUnit !== unit && days[otherUnit] &&
      Number(count) * days[unit][0] <= Number(amount) * days[otherUnit][1] &&
      Number(amount) * days[otherUnit][0] <= Number(count) * days[unit][1];
  });
}

function contradictsAbsentFinding(caseText: string, quote: string): boolean {
  if (!caseText.startsWith('no ')) return false;
  const conditions = caseText.replace(/^no (?:history of )?/, '').split(/\b(?:during|after|before|since)\b/)[0]
    .split(/,|\bor\b|\band\b/).map(part => [...evidenceWords(part)]).filter(words => words.length);
  // Keep a coordinated list together ("no hypertension, diabetes or ...").
  const clauses = quote.split(/[.!?;]|,\s*(?=(?:i|my|it|he|she|they)\b)|\s+(?:but|however|and (?=(?:i|my|had|have|felt|was|were)\b))\s*/);
  return clauses.some(clause => conditions.some(words => {
    const tokens: string[] = clause.match(/[a-z]+/g) ?? [];
    if (!words.every(word => tokens.includes(word))) return false;
    const end = Math.max(...words.map(word => tokens.indexOf(word)));
    const before = tokens.slice(0, end + 1).join(' ');
    return !denial.test(before) && !/\b(?:nobody|neither|nothing|free of)\b/.test(before) &&
      !/\b(?:absent|free|not present)\b/.test(tokens.slice(end).join(' '));
  }));
}

/** A confirmed quote needs only literal provenance and a check for contradictions.
 * Without a model verdict, the whole statement must support the fact independently. */
export function spokenFact(fact: CaseFact, line: string, modelEvidence?: string): boolean {
  const versions = [fact.text, fact.layPhrase].map(evidenceText);
  if (modelEvidence !== undefined) {
    if (!modelEvidence.trim() || !line.includes(modelEvidence)) return false;
    const quote = evidenceText(modelEvidence);
    if (versions.includes(quote)) return true;
    const expected = measurements(versions.join(' '));
    for (const [dimension, values] of measurements(quote)) {
      const known = expected.get(dimension);
      if (known && [...values].some(value => !agreesWithMeasurement(value, known))) return false;
    }
    return !contradictsAbsentFinding(versions[0], quote);
  }
  const evidence = evidenceText(line);
  const [action, circumstance] = versions[0].split(/\s+(?:without (?=\w+ing\b)|but could understand\b)/);
  if (circumstance) versions.push(action);
  if (versions.includes(evidence)) return true;
  if (!evidence.trim() || fact.ladder?.some(step => evidenceText(step) === evidence)) return false;
  const spoken = evidenceWords(evidence);
  const clauses = clausesOf(evidence).filter(Boolean);
  const knownAnchors = new Set(versions.flatMap(v => v.match(timeAnchor) ?? []));
  // An untimed finding (e.g. intact speech) makes no quantity claim of its own.
  const anchors = knownAnchors.size ? factAnchors(clauses, versions) : new Set<string>();
  if ([...anchors].some(a => !knownAnchors.has(a))) return false;

  // A direct denial of a single symptom is evidence; a denial elsewhere in the sentence is not.
  const absentFinding = /^no ([a-z]+) (?:during|after|before|since|at)\b/.exec(versions[0])?.[1];
  if (absentFinding) {
    const related = clauses.filter(clause => evidenceWords(clause).has(absentFinding));
    const denied = new RegExp('\\b(?:no|denies|denied|without|(?:not|never)(?: had| have| felt| got| experienced)?)\\s+(?:any |a |an )?' +
      absentFinding + '\\b|\\b' + absentFinding + '\\s+(?:was|is) (?:absent|not present)\\b');
    if (related.length) return related.every(clause => denied.test(clause));
  }
  // Cross-check an admitted dosing lapse and its context against both case phrasings.
  const lapses = /\b(?:miss(?:ing|ed)? doses|irregularly)\b/;
  if (clauses.some(clause => lapses.test(clause)) && !clauses.some(clause => lapses.test(clause) && denial.test(clause)) &&
      lapses.test(versions[0]) && clausesOf(versions[1]).some(clause => {
    const context = evidenceWords(clause);
    return context.size >= 4 && [...context].every(word => spoken.has(word));
  })) return true;

  // Check each finding where it is mentioned, before considering overlap across the answer.
  const references = versions.flatMap(v => clausesOf(v)).map(clause => ({
    words: evidenceWords(clause), negative: denial.test(clause),
  }));
  for (const clause of clauses) {
    const words = evidenceWords(clause);
    const matching = references.map(r => ({ ...r, common: overlap(words, r.words) })).filter(r => r.common > 0);
    // A single incidental word such as “point” or “lie” does not reverse a different finding.
    const strongest = Math.max(0, ...matching.map(r => r.common));
    if ((strongest >= 2 || /\b(?:headache|weak|numb|stroke|beer|cigarette|speech|smok\w*)\b/.test(clause)) && strongest && matching.filter(r => r.common === strongest).every(r => r.negative !== denial.test(clause))) return false;
  }
  return versions.some(version => {
    const words = evidenceWords(version);
    const common = overlap(spoken, words);
    return common >= Math.min(2, words.size) && words.size > 0 && common >= words.size * 0.75 &&
      (version.match(timeAnchor) ?? []).every(a => anchors.has(a));
  });
}

/** Conservative wording check shared by the scripted and observed paths, including observer outages. */
export function explicitNews(c: CaseFile, state: Pick<PatientState, 'persona' | 'badNewsDelivered'>, doctor: string, confirmedQuote?: string): boolean {
  if (!c.badNews || state.persona !== 'patient' || state.badNewsDelivered) return false;
  if (confirmedQuote !== undefined) return !!confirmedQuote.trim() && doctor.includes(confirmedQuote);
  const normalized = (sentence: string) => sentence.toLowerCase().replace(/[’‘]/g, "'").trim();
  const diagnosis = normalized(c.badNews.news.split(/[.!?]/)[0]);
  const diagnosisWords = keywords(c.diagnosis);
  const newsWords = keywords(c.badNews.news);
  return doctor.match(/[^.!?]+[.!?]?/g)?.some(part => {
    if (part.endsWith('?')) return false;
    const sentence = normalized(part.replace(/[.!]$/, ''));
    if (sentence === diagnosis) return true;
    return sentence.split(/[,;:]|\s+(?:but|so|and (?=(?:you|your|it|we)\b))\s+/).some(clause => {
      const line = clause.trim().replace(/\byou (?:must not|mustn't|cannot|can't|shouldn't|will not be able to) drive\b/g, 'you must stop driving');
      if (/\b(?:if|whether|maybe|may|might|possibly|no|never|not|without|wonder|did you)\b|n't\b/.test(line)) return false;
      // A diagnosis is the object of a finding about this patient. A family history or a fear
      // of stroke shares clinical words but is not a statement that the patient had one.
      const finding = /\byou(?:'ve| have)? (?:likely |probably )?(?:had|suffered|experienced|developed)\s+(.+)/.exec(line)
        ?? /\byou have\s+(.+)/.exec(line)
        ?? /\b(?:it|this|what happened to you|(?:the|your) episode) (?:was|is)\s+(.+)/.exec(line)
        ?? /\b(?:your symptoms|the episode) (?:were|was) caused by\s+(.+)/.exec(line)
        ?? /\b(?:tests?|scans?|mri|results?|diagnosis) (?:show(?:s|ed)?|confirm(?:s|ed)?|suggest(?:s|ed)?)\s+(.+)/.exec(line)
        ?? /\bwe (?:found|confirmed|diagnosed)\s+(.+)/.exec(line);
      if (finding) {
        const object = finding[1].split(/\s+(?:like|similar to|just as)\s+/, 1)[0].split(/\s+/).slice(0, 6).join(' ');
        if (/\b(?:father|mother|dad|mum|mom|family|worried|worry|fear|scared|symptoms|signs|risk|history|possible)\b/.test(object)) return false;
        if (overlap(keywords(object), diagnosisWords) || overlap(keywords(object), keywords(diagnosis)) >= 2) return true;
      }
      if (/\byou (?:must|need to|have to) (?:stop|avoid|give up)\b/.test(line)) return overlap(keywords(line), newsWords) >= 2;
      return false;
    });
  }) ?? false;
}
