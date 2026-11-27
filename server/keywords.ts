const stopWords = new Set(`about after again also and any are been before being but can could did does doing for from had has have her here him his how into just like much not now off once only our out over patient said she since some tell than that the their them then there these they thing think this those through too under use very was were what when where whether which while who will with would you your`.split(' '));

const topics = [
  'smoke smokes smoking smoker tobacco cigarette cigarettes',
  'alcohol drink drinks drinking beer beers wine liquor',
  'meds medicine medication medications pills tablets prescribed prescription prescriptions',
  'anticoagulant anticoagulation thinner thinners warfarin apixaban rivaroxaban',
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
];
const aliases = new Map(topics.flatMap(topic => {
  const words = topic.split(' ');
  return words.map(word => [word, words[0]] as const);
}));
export function keywords(text: string): Set<string> {
  const words = text.toLowerCase()
    .replace(/\b(?:mini[- ]stroke)\b/g, 'ministroke')
    .replace(/\b(?:high blood pressure|blood pressure)\b/g, 'hypertension')
    .replace(/\b(?:af|a-fib)\b/g, 'afib')
    .match(/[a-z0-9]+/g) ?? [];
  return new Set(words.filter(word => (word.length > 2 || /^\d+$/.test(word)) && !stopWords.has(word))
    .map(word => aliases.get(word) ?? word));
}

export function overlap(a: Set<string>, b: Set<string>): number {
  return [...a].filter(word => b.has(word)).length;
}
