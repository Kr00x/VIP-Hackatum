// Offline mock patient – no API key needed. Matches the student's words to case
// topics by keywords and answers from the case file, using the SAME engine gating
// (recall) as the real model. Good enough to demo and test the trust mechanic
// without network; the LLM patient is far more natural.

import { isGated, EXAM_ACTIONS } from './engine.js';

const NEGATIVE_ANSWERS = [
  { kw: ['fever', 'temperature', 'infection', 'ill recently', 'cold', 'neck stiff', 'stiff neck', 'rash'], say: 'No, no fever or anything like that.' },
  { kw: ['chest pain', 'palpitation', 'heart racing', 'heart', 'breath'], say: 'No, nothing with my chest or heart.' },
  { kw: ['dizzy', 'light-headed', 'lightheaded', 'faint', 'stood up'], say: "No, I didn't feel faint before." },
  { kw: ['headache before', 'sudden headache', 'worst headache'], say: 'No, no headache before it.' },
  { kw: ['weak', 'numb', 'tingl', 'speech', 'slurred', 'vision', 'see properly', 'double'], say: 'No, nothing like that.' },
  { kw: ['diabet', 'sugar'], say: 'No, no diabetes.' },
  { kw: ['stroke', 'meningitis', 'surgery', 'operation'], say: 'No, never.' },
  { kw: ['travel', 'abroad', 'holiday'], say: "No, we haven't been anywhere." }
];

const EXAM_KW = {
  smile: ['smile', 'show me your teeth'],
  raise_arms: ['raise your arms', 'raise both arms', 'both arms', 'lift your arms', 'arms up', 'hold your arms', 'arms out', 'hold them out', 'arms in front'],
  follow_finger: ['follow my finger', 'follow my pen', 'eyes follow', 'look at my finger'],
  squeeze_hands: ['squeeze', 'grip my'],
  show_tongue: ['tongue out', 'stick out your tongue', 'show me your tongue', 'open your mouth']
};

const STYLE = {
  M: { greet: 'Morning.', intro: 'Right. Nice to meet you, doc.', unknown: "Not sure what you mean, doc.", nothing: "No, that's it.", thanks: 'No problem.', how: null },
  F: { greet: 'Hi... sorry, hi.', intro: 'Hi, nice to meet you. Sorry, I look a mess.', unknown: 'Sorry – what do you mean?', nothing: "No, I think that's everything. Sorry.", thanks: 'Thank you. Sorry.', how: null }
};

function norm(s) { return ` ${String(s || '').toLowerCase().replace(/[’‘]/g, "'")} `; }

export class MockPatient {
  constructor(engine) {
    this.engine = engine;
    this.style = STYLE[engine.persona.sex] || STYLE.M;
    this.answered = new Set();
  }

  /**
   * @param {string} studentText
   * @returns {{ text: string, toolCalls: Array<{name, args, result}> }}
   */
  respond(studentText) {
    const e = this.engine;
    const t = norm(studentText);
    const toolCalls = [];
    const parts = [];

    // Physical examination requests
    for (const action of EXAM_ACTIONS) {
      if ((EXAM_KW[action] || []).some(k => t.includes(k))) {
        const r = e.handleToolCall('perform_exam', { action });
        toolCalls.push({ name: 'perform_exam', args: { action }, result: r });
        return { text: r.output.what_you_say, toolCalls };
      }
    }

    // Topic scoring by keywords
    const scores = new Map();
    for (const f of e.c.facts) {
      let s = 0;
      for (const k of f.keywords || []) if (t.includes(k.toLowerCase())) s += k.length > 5 ? 2 : 1;
      if (s > 0) scores.set(f.topic, Math.max(scores.get(f.topic) || 0, s));
    }
    let topics = [...scores.entries()].sort((a, b) => b[1] - a[1]).map(([tp]) => tp);
    // Prefer not to repeat the presenting complaint if a more specific topic matched
    if (topics.length > 1) topics = topics.filter(tp => tp !== 'presenting_complaint');
    topics = topics.slice(0, 2);

    if (!topics.length) {
      for (const n of NEGATIVE_ANSWERS) if (n.kw.some(k => t.includes(k))) return { text: n.say, toolCalls };
      if (/\b(my name is|i'?m (dr|doctor|one of|a (medical )?student|the))/.test(t)) return { text: this.style.intro, toolCalls };
      if (/\b(hello|hi|good (morning|afternoon|evening)|hey)\b/.test(t)) return { text: this.style.greet, toolCalls };
      if (/\b(anything else|is there anything)\b/.test(t)) return { text: this.style.nothing, toolCalls };
      if (/\b(thank|thanks)\b/.test(t)) return { text: this.style.thanks, toolCalls };
      if (/\bhow are you\b/.test(t)) topics = ['current_symptoms'];
      else return { text: this.style.unknown, toolCalls };
    }

    const gatedTopics = new Set(e.gatedTopics);
    for (const tp of topics) {
      if (gatedTopics.has(tp)) {
        const r = e.handleToolCall('recall', { topic: tp, doctor_words: studentText });
        toolCalls.push({ name: 'recall', args: { topic: tp, doctor_words: studentText }, result: r });
        parts.push(...(r.output.what_you_say || []));
      } else {
        const facts = e.factsForTopic(tp).filter(f => !isGated(f));
        for (const f of facts) parts.push(f.say);
      }
    }
    return { text: dedupe(parts).join(' '), toolCalls };
  }
}

function dedupe(arr) {
  const seen = new Set();
  return arr.filter(x => (x && !seen.has(x) ? (seen.add(x), true) : false));
}
