// Lightweight analysis of what the student says: empathy, introductions, jargon,
// judgemental remarks. Deterministic on purpose – it is fast, explainable in the
// report, and works offline. (An LLM can refine the report afterwards.)

const RX = (s) => new RegExp(s, 'i');

export const PATTERNS = {
  introduction: [
    RX("\\b(my name is|my name's)\\b"),
    RX("\\bi'?m (dr|doctor)\\b"), RX("\\bi am (dr|doctor)\\b"),
    RX("\\b(i'?m|i am) (one of the|a|the) (doctors?|medical students?|students?|junior doctors?|physicians?)\\b"),
    RX("\\b(i'?m|i am) (a|the) (\\w+ )?(year )?(medical )?student\\b")
  ],
  permission: [
    RX("\\b(is it ok(ay)?|would it be (ok(ay)?|alright)|do you mind if|may i|can i ask you)\\b"),
    RX("\\bwould you (be happy|like) to\\b")
  ],
  empathy: [
    RX("\\bthat (must|sounds?|seems)( (have been|be))? (really |very |so |quite )?(scary|frightening|difficult|hard|awful|terrible|upsetting|stressful|worrying|embarrassing|tough|a lot)\\b"),
    RX("\\b(i can|i) (imagine|understand|see) (that|how|why|this)\\b"),
    RX("\\b(i'?m|i am) (so |really |very )?sorry (to hear|that|you)\\b"),
    RX("\\b(take your time|no rush|you'?re safe( here)?|it'?s okay to)\\b"),
    RX("\\b(that'?s|it'?s|this is) (completely |totally |perfectly )?(understandable|normal|natural|common)\\b"),
    RX("\\b(a lot of|many|lots of) (people|patients)\\b"),
    RX("\\b(no judge?ment|not here to judge|i won'?t judge|without judging|nobody is judging)\\b"),
    RX("\\b(you seem|you look|you sound) (worried|upset|nervous|scared|anxious|uncomfortable|tense)\\b"),
    RX("\\bhow (are|is) (that|this|all this) (making you feel|affecting you)\\b"),
    RX("\\bstays? (between us|confidential)|\\bconfidential\\b")
  ],
  cue_response: [
    RX("\\byou (hesitated|paused|went quiet|looked away|seem|look|sound)\\b"),
    RX("\\b(is|was) (something|anything) (worrying|bothering|on your mind|troubling)\\b"),
    RX("\\b(i noticed|i see|i sense) (that )?you\\b"),
    RX("\\banything (else )?(you'?re|you are) (worried|concerned) about\\b")
  ],
  open_question: [
    RX("^\\s*(so,?\\s*)?(how|what|tell me|can you tell me|could you tell me|describe|talk me through|walk me through|in your own words)\\b")
  ],
  summary: [
    RX("\\b(so if i understand|let me (just )?summari[sz]e|to summari[sz]e|just to check|is that right|have i got that right|did i get that right)\\b")
  ],
  ice_ideas: [RX("\\bwhat do you think (it was|caused|might|happened|is going on)\\b"), RX("\\b(any )?(ideas|thoughts) (about|on) what\\b")],
  ice_concerns: [RX("\\b(worr|concern|afraid|scared|fear)"), RX("\\banything (that'?s )?(bothering|on your mind)\\b")],
  ice_expectations: [RX("\\b(what (are you )?hoping|what would you like|what do you expect|expectations?|what were you hoping)\\b")],
  judgemental: [
    RX("\\b(alcoholic|addict|junkie|druggie|drunk(ard)?)\\b"),
    RX("\\byou (drink|smoke) (too much|way too much|a lot)\\b"),
    RX("\\byou (need|have|got) to stop (drinking|smoking)\\b"),
    RX("\\b(irresponsible|stupid|silly of you|your own fault|you should have known|why would you)\\b")
  ],
  rushing: [
    RX("\\b(quickly|hurry|i don'?t have (much|a lot of) time|just answer|yes or no|be quick|make it quick)\\b")
  ],
  premature_reassurance: [
    RX("\\b(nothing to worry about|don'?t worry|you'?ll be fine|i'?m sure it'?s nothing|it'?s nothing serious)\\b")
  ],
  politeness: [RX("\\b(please|thank you|thanks)\\b")]
};

// Medical jargon a patient would not understand -> suggested lay alternative
export const JARGON = {
  'post-ictal': 'afterwards / when you came round', 'postictal': 'afterwards / when you came round',
  'tonic-clonic': 'shaking / jerking', 'tonic clonic': 'shaking / jerking', 'syncope': 'fainting',
  'aura': 'warning feeling', 'incontinence': 'wetting yourself', 'incontinent': 'wet yourself',
  'micturition': 'passing urine', 'prodrome': 'warning signs', 'febrile': 'with a fever',
  'convulsion': 'fit', 'focal deficit': 'weakness or numbness', 'neurological deficit': 'weakness or numbness',
  'loc': 'blackout', 'gcs': '(avoid acronyms)', 'etoh': 'alcohol', 'ethanol': 'alcohol',
  'hypertension': 'high blood pressure', 'antihypertensive': 'blood pressure tablets',
  'paraesthesia': 'pins and needles', 'paresthesia': 'pins and needles', 'dysarthria': 'slurred speech',
  'diplopia': 'double vision', 'nystagmus': '(avoid)', 'lateral tongue': 'side of your tongue',
  'collateral history': 'what the person who saw it said', 'ictal': 'during the episode',
  'epileptiform': '(avoid)', 'anticonvulsant': 'seizure medicine', 'antiepileptic': 'seizure medicine',
  'myoclonic': 'jerks', 'cyanosis': 'turning blue', 'cyanotic': 'blue', 'eeg': 'brain-wave test',
  'mri': 'scan', 'ct': 'scan', 'differential': '(avoid)', 'idiopathic': '(avoid)'
};

function anyMatch(list, text) {
  for (const rx of list) {
    const m = text.match(rx);
    if (m) return m[0];
  }
  return null;
}

/**
 * Analyse one student utterance.
 * @param {string} text
 * @param {object} ctx  { patientNames: string[] }
 * @returns {{ codes: Object<string,string>, jargon: Array<{term,lay}>, isQuestion: boolean, isOpen: boolean }}
 */
export function analyzeUtterance(text, ctx = {}) {
  const t = ` ${String(text || '').toLowerCase().replace(/[’‘]/g, "'")} `;
  const codes = {};
  for (const [code, list] of Object.entries(PATTERNS)) {
    const m = anyMatch(list, t);
    if (m) codes[code] = m.trim();
  }
  const names = (ctx.patientNames || []).filter(Boolean).map(n => n.toLowerCase());
  for (const n of names) {
    if (new RegExp(`\\b${escapeRx(n)}\\b`, 'i').test(t)) { codes.used_name = n; break; }
  }
  const jargon = [];
  for (const [term, lay] of Object.entries(JARGON)) {
    const rx = new RegExp(`(^|[^a-z])${escapeRx(term)}([^a-z]|$)`, 'i');
    if (rx.test(t)) jargon.push({ term, lay });
  }
  // drop terms that are part of a longer matched term ("ictal" inside "post-ictal")
  const terms = jargon.map(j => j.term);
  for (let i = jargon.length - 1; i >= 0; i--) {
    if (terms.some(o => o !== jargon[i].term && o.includes(jargon[i].term))) jargon.splice(i, 1);
  }
  const isQuestion = /\?|^\s*(how|what|when|where|why|who|which|do|does|did|are|is|have|has|can|could|would|tell me|describe)\b/i.test(text || '');
  return { codes, jargon, isQuestion, isOpen: Boolean(codes.open_question) };
}

/** Trust bonus that applies to a single recall call, based on how the question was phrased. */
export function phrasingBonus(doctorWords) {
  if (!doctorWords) return { bonus: 0, why: null };
  const a = analyzeUtterance(doctorWords);
  if (a.codes.judgemental) return { bonus: -15, why: 'judgemental phrasing' };
  let bonus = 0; const why = [];
  if (a.codes.empathy) { bonus += 8; why.push('empathic / normalising phrasing'); }
  if (a.codes.permission) { bonus += 3; why.push('asked permission'); }
  if (a.codes.cue_response) { bonus += 4; why.push('picked up a cue'); }
  if (a.codes.rushing) { bonus -= 6; why.push('rushed'); }
  return { bonus: Math.max(-15, Math.min(12, bonus)), why: why.join(', ') || null };
}

export function escapeRx(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

/** Does a student utterance plausibly ask about a fact/topic? (keyword heuristic) */
export function mentionsAny(text, keywords = []) {
  const t = String(text || '').toLowerCase();
  return keywords.some(k => t.includes(k.toLowerCase()));
}
