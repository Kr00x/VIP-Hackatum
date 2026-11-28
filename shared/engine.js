// PatientEngine – the single source of truth for one simulated consultation.
// Runs in the browser (voice + text mode), in Node (server session config, eval bot)
// and in tests. No DOM, no network.
//
// Key idea: sensitive facts are NOT in the model's prompt. The model must call
// recall(topic). The engine decides – based on the current trust score and the
// case file's disclose rule – whether the patient shares the fact or stays guarded.
// Every decision is logged, which makes the feedback report exact.

import { TrustModel, trustBand, round1 } from './trust.js';
import { analyzeUtterance, phrasingBonus, mentionsAny } from './language.js';

export const POSITIONS = {
  door: { label: 'At the door', note: 'The doctor is standing in the doorway, several metres away from your bed.' },
  bedside_standing: { label: 'Standing at the bedside', note: 'The doctor is standing next to your bed, looking down at you.' },
  bedside_seated: { label: 'Seated at eye level', note: 'The doctor has sat down on the chair next to your bed, at your eye level.' }
};

export const EXAM_ACTIONS = ['smile', 'raise_arms', 'follow_finger', 'squeeze_hands', 'show_tongue'];
export const MOODS = ['neutral', 'happy', 'sad', 'fear', 'angry'];
export const BAD_NEWS_REACTIONS = ['shock', 'denial', 'anger', 'sadness', 'silence', 'relief'];

// Nonverbal effect rates (trust points per second) and limits
const NONVERBAL = {
  door: { rate: -0.8, graceMs: 4000, floor: 12 },
  bedside_standing: { rate: -0.05, graceMs: 20000, floor: 30 },
  bedside_seated: { rate: 0.45, ceiling: 72 },
  eye_contact: { rate: 0.12, ceiling: 78 },
  looking_away: { rate: -0.25, floor: 25 },
  turned_away: { rate: -0.35, floor: 20 },
  screen_staring: { rate: -0.6, floor: 10 },
  leaning_in: { rate: 0.08, ceiling: 75 }
};

const VERBAL = {
  introduction: { delta: 5, once: true, label: 'Introduced yourself' },
  used_name: { delta: 3, cooldownMs: 60000, label: "Used the patient's name" },
  permission: { delta: 3, cooldownMs: 20000, label: 'Asked permission' },
  empathy: { delta: 6, cooldownMs: 8000, label: 'Empathic / normalising statement' },
  cue_response: { delta: 4, cooldownMs: 10000, label: 'Responded to a cue' },
  summary: { delta: 3, cooldownMs: 30000, label: 'Summarised / checked understanding' },
  open_question: { delta: 1, cooldownMs: 15000, label: 'Open question' },
  politeness: { delta: 0.5, cooldownMs: 30000, label: 'Polite' },
  judgemental: { delta: -12, cooldownMs: 0, label: 'Judgemental remark' },
  rushing: { delta: -4, cooldownMs: 10000, label: 'Rushing the patient' },
  premature_reassurance: { delta: -1, cooldownMs: 30000, label: 'Premature reassurance' }
};

function deepMerge(base, over) {
  if (!over) return base;
  const out = Array.isArray(base) ? [...base] : { ...base };
  for (const [k, v] of Object.entries(over)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && base && typeof base[k] === 'object' && !Array.isArray(base[k])) {
      out[k] = deepMerge(base[k], v);
    } else out[k] = v;
  }
  return out;
}

function fillVars(s, vars) {
  return typeof s === 'string' ? s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] ?? m)) : s;
}

export function isGated(fact) {
  return fact && typeof fact.disclose === 'object' && fact.disclose !== null && typeof fact.disclose.trust === 'number';
}

/** Merge a persona's overrides into the case and return a flat, ready-to-use view. */
export function resolveCase(caseData, personaId) {
  const persona = (caseData.personas || []).find(p => p.id === personaId) || caseData.personas?.[0];
  if (!persona) throw new Error(`Case ${caseData.id} has no personas`);
  const vars = { name: persona.name, firstName: persona.name.split(' ')[0], ...(persona.vars || {}) };
  const byId = new Map(caseData.facts.map(f => [f.id, f]));
  for (const [id, over] of Object.entries(persona.facts || {})) {
    byId.set(id, byId.has(id) ? deepMerge(byId.get(id), over) : { id, ...over });
  }
  const remove = new Set(persona.remove_facts || []);
  const facts = [...byId.values()].filter(f => !remove.has(f.id)).map(f => ({
    ...f,
    say: fillVars(f.say, vars),
    guarded: fillVars(f.guarded, vars),
    thought: fillVars(f.thought, vars),
    key: f.key !== false
  }));
  return {
    id: caseData.id,
    title: caseData.title,
    specialty: caseData.specialty,
    scenario: caseData.scenario_card,
    topics: caseData.topics || {},
    negatives: caseData.negatives || [],
    facts,
    exam: deepMerge(caseData.exam || {}, persona.exam || {}),
    record: persona.record || caseData.record || null,
    badNews: caseData.bad_news ? deepMerge(caseData.bad_news, persona.bad_news || {}) : null,
    persona,
    vars
  };
}

export class PatientEngine {
  constructor(caseData, personaId, opts = {}) {
    this.caseData = caseData;
    this.c = resolveCase(caseData, personaId);
    this.persona = this.c.persona;
    this.mode = opts.mode || 'training';
    this.now = opts.now || (() => Date.now());
    this.t0 = this.now();
    this.trust = new TrustModel(this.persona.trust_start ?? 40);
    this.position = opts.position || 'door';
    this.positionSince = 0;
    this.positionLog = [{ t: 0, position: this.position }];
    this.signals = {};          // name -> { on: bool, since: t }
    this.signalLog = [];        // { t, name, on }
    this.log = [];              // all events
    this.transcript = [];       // { t, who: 'student'|'patient', text, interrupted? }
    this.disclosures = [];      // { t, topic, factId, status: 'shared'|'guarded', trust, threshold }
    this.cues = [];             // { t, factId, behaviour, description, reading, addressed, addressedT }
    this.verbalFlags = [];      // { t, code, text, delta }
    this.jargonUsed = [];       // { t, term, lay }
    this.examLog = [];
    this.badNewsLog = [];
    this.freezeAnswers = [];
    this.notes = [];            // pending situation notes for the model
    this.hintsGiven = new Map();
    this._cooldowns = {};
    this._lastStudentSpeechT = 0;
    this._lastPatientSpeechT = 0;
    this._patientSpeaking = false;
    this._lastBand = this.trust.band().id;
    this._doorPromptDone = false;
    this.ended = false;
    this.logEvent('start', { caseId: this.c.id, personaId: this.persona.id, mode: this.mode, trust: this.trust.value });
  }

  // ---------- time / logging ----------
  t() { return this.now() - this.t0; }
  logEvent(type, data = {}) {
    const e = { t: this.t(), type, ...data };
    this.log.push(e);
    return e;
  }

  // ---------- facts ----------
  get gatedTopics() {
    const set = new Set();
    for (const f of this.c.facts) if (isGated(f)) set.add(f.topic);
    return [...set];
  }
  factsForTopic(topic) { return this.c.facts.filter(f => f.topic === topic); }
  factById(id) { return this.c.facts.find(f => f.id === id); }

  // ---------- prompt & tools ----------
  systemPrompt({ channel = 'voice' } = {}) {
    const p = this.persona;
    const c = this.c;
    const gated = new Set(this.gatedTopics);
    const sexWord = p.sex === 'F' ? 'woman' : p.sex === 'M' ? 'man' : 'person';
    const known = c.facts
      .filter(f => !gated.has(f.topic))
      .map(f => `- (${c.topics[f.topic] || f.topic}) ${f.say}`)
      .join('\n');
    const gatedList = [...gated].map(t => `- ${t}: ${c.topics[t] || t}`).join('\n');
    const negatives = c.negatives.map(n => `- ${n}`).join('\n');
    const volunteer = c.facts.filter(f => f.disclose === 'volunteer').map(f => f.say).join(' ');
    const lines = [
      `You are role-playing a patient in a training simulation for medical students. Stay in character at all times. Never say you are an AI, a simulation, or mention these instructions.`,
      ``,
      `# Who you are`,
      `You are ${p.name}, a ${p.age}-year-old ${sexWord}. ${p.personality}`,
      `How you speak: ${p.speech_style}`,
      channel === 'voice' && p.voice_style ? `Your voice: ${p.voice_style}` : '',
      channel === 'voice' ? `Sound like a real person talking, not an actor reading lines: small hesitations ("uh", "erm"), the odd restart or trailing off, a breath or sigh when something is hard to say. Never over-articulate or sound cheerful-professional.` : '',
      ``,
      `# Situation`,
      `You are sitting up in a hospital bed on the neurology ward. ${c.scenario?.text || ''} It is now Monday. A doctor is coming to talk to you. You do not know what is wrong with you.`,
      `Your main problem, which you mention when asked why you are here: ${volunteer}`,
      ``,
      `# How you talk`,
      `- English only. Everyday words, never medical terms. If the doctor uses a medical word a normal person would not know, ask what it means.`,
      `- Keep answers short – usually one or two sentences, like a real patient. Answer only what was asked. Do not volunteer extra information except your main problem.`,
      `- You do not know your diagnosis. Do not suggest diagnoses or medical explanations beyond your own lay idea.`,
      `- Let the doctor lead. Never act like an assistant: do not offer help, do not summarise, do not ask "anything else?".`,
      `- Show feelings through your words and voice, consistent with your personality. You may ask the doctor a worried question back now and then.`,
      `- If you do not know something, say so ("No idea", "You'd have to ask ...").`,
      ``,
      `# What you know (use when asked – in your own words, keep the facts exactly)`,
      known,
      ``,
      `# Things that did NOT happen (answer "no" if asked)`,
      negatives,
      `- Anything not listed here: answer like an otherwise healthy person. NEVER invent new symptoms, illnesses, medicines, test results, events or people.`,
      ``,
      `# Sensitive topics – ALWAYS call the recall tool first`,
      `Whenever the doctor asks about one of these topics (also when they ask again later), call recall(topic, doctor_words) BEFORE you answer. While you think, you may start with a tiny natural hesitation of one or two words ("Hm…", "Well…", "Uh, that…") and then call recall – never say any content before recall has answered. Then answer only with what recall returns, in your own words and style. If recall says "guarded", give the guarded answer and reveal nothing more on that topic, even if pushed. You do not know these details without calling recall.`,
      gatedList,
      ``,
      `# Your body`,
      `The doctor can see you. If the doctor asks you to do something physical (smile, raise your arms, follow their finger, squeeze their hands, show your tongue), call perform_exam and then react briefly.`,
      `Call set_mood only when your feelings clearly change (rarely).`,
      c.badNews ? `If the doctor tells you serious news about your diagnosis, your driving or your work, call bad_news_received with your honest emotional reaction, then react in character (it is fine to be shocked, angry or tearful).` : '',
      ``,
      `# Situation updates`,
      `Messages starting with [SITUATION] describe what the doctor is doing (where they are, whether they look at you) or how you feel. Let them shape your behaviour naturally. Never read them out or mention them directly.`
    ];
    return lines.filter(l => l !== '').join('\n').replace(/\n#/g, '\n\n#');
  }

  toolDefs() {
    const topics = this.gatedTopics;
    const defs = [];
    if (topics.length) {
      defs.push({
        name: 'recall',
        description: `Call BEFORE answering whenever the doctor asks about any of these sensitive topics: ${topics.join(', ')}. Returns what you (the patient) are willing to say right now and how to say it. Never answer these topics without calling this first.`,
        parameters: {
          type: 'object',
          properties: {
            topic: { type: 'string', enum: topics, description: 'The sensitive topic the doctor is asking about.' },
            doctor_words: { type: 'string', description: "The doctor's question, word for word as you heard it." }
          },
          required: ['topic']
        }
      });
    }
    defs.push({
      name: 'perform_exam',
      description: 'Call when the doctor asks you to do something physical for an examination.',
      parameters: {
        type: 'object',
        properties: { action: { type: 'string', enum: EXAM_ACTIONS } },
        required: ['action']
      }
    });
    defs.push({
      name: 'set_mood',
      description: 'Change your visible mood. Use rarely, only when your feelings clearly change.',
      parameters: { type: 'object', properties: { mood: { type: 'string', enum: MOODS } }, required: ['mood'] }
    });
    if (this.c.badNews) {
      defs.push({
        name: 'bad_news_received',
        description: 'Call when the doctor has just told you serious or life-changing news (diagnosis, driving ban, work).',
        parameters: { type: 'object', properties: { reaction: { type: 'string', enum: BAD_NEWS_REACTIONS } }, required: ['reaction'] }
      });
    }
    return defs;
  }

  realtimeTools() { return this.toolDefs().map(d => ({ type: 'function', ...d })); }
  chatTools() { return this.toolDefs().map(d => ({ type: 'function', function: d })); }

  realtimeSessionConfig({ model = 'gpt-realtime-2.1', transcribeModel = 'gpt-realtime-whisper', reasoningEffort = 'minimal', eagerness = 'medium' } = {}) {
    const p = this.persona;
    const cfg = {
      type: 'realtime',
      model,
      instructions: this.systemPrompt({ channel: 'voice' }),
      output_modalities: ['audio'],
      audio: {
        input: {
          transcription: { model: transcribeModel, language: 'en' },
          // eagerness: how long to wait before deciding the doctor has finished. 'low' waits longest
          // (felt like a slow patient); 'medium' is the balanced default; 'high' answers fastest.
          turn_detection: { type: 'semantic_vad', eagerness, create_response: true, interrupt_response: true },
          noise_reduction: { type: 'near_field' }
        },
        output: { voice: p.voice || 'marin', speed: p.speech_speed || 1 }
      },
      tools: this.realtimeTools(),
      tool_choice: 'auto'
    };
    if (/realtime-2/.test(model)) cfg.reasoning = { effort: reasoningEffort };
    return cfg;
  }

  // ---------- tool handling ----------
  /**
   * Execute a tool call from the model.
   * @returns {{ output: object, effects: Array<object> }} output goes back to the model,
   *          effects are for the app (avatar animation, cue, inner voice, freeze-frame).
   */
  handleToolCall(name, args = {}) {
    if (name === 'recall') return this.recall(args.topic, args.doctor_words);
    if (name === 'perform_exam') return this.performExam(args.action);
    if (name === 'set_mood') {
      const mood = MOODS.includes(args.mood) ? args.mood : 'neutral';
      this.logEvent('mood', { mood });
      return { output: { ok: true }, effects: [{ type: 'mood', mood }] };
    }
    if (name === 'bad_news_received') return this.badNewsReceived(args.reaction);
    this.logEvent('unknown_tool', { name });
    return { output: { error: `Unknown tool ${name}` }, effects: [] };
  }

  recall(topic, doctorWords = '') {
    const facts = this.factsForTopic(topic);
    const t = this.t();
    if (!facts.length) {
      this.logEvent('recall', { topic, status: 'nothing' });
      return {
        output: { status: 'nothing', instruction: 'Nothing notable about this topic for you. Answer briefly that it does not apply / no.' },
        effects: []
      };
    }
    const { bonus, why } = phrasingBonus(doctorWords);
    const effective = this.trust.value + bonus;
    const shared = [];
    const guarded = [];
    for (const f of facts) {
      const threshold = isGated(f) ? f.disclose.trust : 0;
      const already = this.disclosures.some(d => d.factId === f.id && d.status === 'shared');
      const ok = already || effective >= threshold;
      const rec = { t, topic, factId: f.id, status: ok ? 'shared' : 'guarded', trust: round1(this.trust.value), effective: round1(effective), threshold, phrasing: why };
      this.disclosures.push(rec);
      (ok ? shared : guarded).push(f);
    }
    const effects = [];
    for (const f of guarded) {
      if (f.cue) {
        const cue = { t, factId: f.id, topic, behaviour: f.cue.behaviour, description: f.cue.description, reading: f.cue.reading, addressed: false };
        this.cues.push(cue);
        effects.push({ type: 'cue', ...cue });
      }
      if (f.thought) effects.push({ type: 'thought', text: this.thoughtFor(f), factId: f.id });
    }
    for (const f of shared) {
      if (isGated(f)) effects.push({ type: 'revealed', factId: f.id, label: f.label });
    }
    this.logEvent('recall', { topic, shared: shared.map(f => f.id), guarded: guarded.map(f => f.id), trust: round1(this.trust.value), bonus });

    let output;
    if (shared.length && !guarded.length) {
      output = {
        status: 'share',
        what_you_say: shared.map(f => f.say),
        how: shared.some(isGated)
          ? 'You decide to be honest. Say it in your own words – reluctantly, a little quieter, maybe with a short pause first.'
          : 'Answer plainly in your own words.'
      };
    } else if (!shared.length) {
      output = {
        status: 'guarded',
        what_you_say: guarded.map(f => f.guarded || 'Deflect – you would rather not talk about that.').slice(0, 1),
        how: 'You are not ready to talk about this with this doctor right now. Deflect briefly in your own words (you may look away or change the subject). Reveal nothing more on this topic now, even if pushed.'
      };
    } else {
      output = {
        status: 'partial',
        what_you_say: shared.map(f => f.say),
        hold_back: 'There is more on this topic you are not ready to share yet – do not hint at the details.',
        how: 'Share only this, in your own words.'
      };
    }
    return { output, effects };
  }

  thoughtFor(fact) {
    const reasons = [];
    if (this.position === 'door') reasons.push("They haven't even come in.");
    else if (this.position === 'bedside_standing' && this.t() - this.positionSince > 15000) reasons.push("Standing over me like that...");
    if (this.signals.turned_away?.on || this.signals.looking_away?.on) reasons.push("They're not even looking at me.");
    if (this.signals.screen_staring?.on) reasons.push('Eyes glued to that screen.');
    const recentJudge = this.verbalFlags.find(v => v.code === 'judgemental' && this.t() - v.t < 60000);
    if (recentJudge) reasons.push('Already judging me.');
    return [reasons[0], fact.thought].filter(Boolean).join(' ');
  }

  performExam(action) {
    const ex = this.c.exam?.[action] || { finding: 'normal', say: 'Okay.' };
    this.examLog.push({ t: this.t(), action, finding: ex.finding });
    this.logEvent('exam', { action, finding: ex.finding });
    return {
      output: { done: true, what_you_say: ex.say || 'Okay.', note: 'You do it. You do not know what the doctor is looking for.' },
      effects: [{ type: 'exam', action, finding: ex.finding }]
    };
  }

  badNewsReceived(reaction) {
    const r = BAD_NEWS_REACTIONS.includes(reaction) ? reaction : 'shock';
    this.badNewsLog.push({ t: this.t(), reaction: r });
    this.logEvent('bad_news', { reaction: r });
    const effects = [{ type: 'bad_news', reaction: r }];
    const q = this.c.badNews?.freeze_question;
    if (q && this.mode === 'training' && this.badNewsLog.length === 1) effects.push({ type: 'freeze', question: q });
    return { output: { ok: true, how: 'React in character to the news. Take your time.' }, effects };
  }

  answerFreeze(index) {
    const q = this.c.badNews?.freeze_question;
    if (!q) return null;
    const correct = index === q.correct;
    this.freezeAnswers.push({ t: this.t(), index, correct });
    this.logEvent('freeze_answer', { index, correct });
    return { correct, explanation: q.explanation, correctIndex: q.correct };
  }

  // ---------- inputs from the app ----------
  studentSaid(text, { interrupted = false } = {}) {
    const t = this.t();
    if (!text || !text.trim()) return null;
    this.transcript.push({ t, who: 'student', text: text.trim(), interrupted });
    this._lastStudentSpeechT = t;
    const p = this.persona;
    const names = [p.name, p.name.split(' ')[0], p.name.split(' ').slice(-1)[0]];
    const a = analyzeUtterance(text, { patientNames: names });
    const deltas = [];
    for (const [code, matched] of Object.entries(a.codes)) {
      const rule = VERBAL[code];
      if (!rule) continue;
      if (rule.once && this.verbalFlags.some(v => v.code === code)) continue;
      const last = this._cooldowns[code] ?? -Infinity;
      if (rule.cooldownMs && t - last < rule.cooldownMs) continue;
      this._cooldowns[code] = t;
      const real = this.trust.apply(rule.delta, rule.label, t, code);
      this.verbalFlags.push({ t, code, text: matched, delta: round1(real) });
      deltas.push({ code, delta: real, label: rule.label });
    }
    for (const j of a.jargon) {
      this.jargonUsed.push({ t, ...j });
      const real = this.trust.apply(-1.5, `Jargon: "${j.term}"`, t, 'jargon');
      deltas.push({ code: 'jargon', delta: real, label: `Jargon "${j.term}"` });
    }
    if (interrupted) {
      const real = this.trust.apply(-2, 'Interrupted the patient', t, 'interrupt');
      deltas.push({ code: 'interrupt', delta: real, label: 'Interrupted the patient' });
    }
    // Cue follow-up: did the student pick up a recent cue?
    for (const cue of this.cues) {
      if (cue.addressed || t - cue.t > 45000) continue;
      const fact = this.factById(cue.factId);
      const pickedUp = a.codes.cue_response || a.codes.empathy || mentionsAny(text, fact?.keywords || []);
      if (pickedUp) {
        cue.addressed = true;
        cue.addressedT = t;
        cue.addressedBy = text.trim();
        const real = this.trust.apply(4, 'Picked up a cue', t, 'cue_picked_up');
        deltas.push({ code: 'cue_picked_up', delta: real, label: 'Picked up a cue' });
      }
    }
    this.logEvent('student_said', { text: text.trim(), codes: Object.keys(a.codes), jargon: a.jargon.map(j => j.term), trust: round1(this.trust.value) });
    this._checkBand();
    return { analysis: a, deltas };
  }

  patientSaid(text) {
    if (!text || !text.trim()) return;
    const t = this.t();
    this.transcript.push({ t, who: 'patient', text: text.trim() });
    this._lastPatientSpeechT = t;
    this.logEvent('patient_said', { text: text.trim() });
  }

  setPatientSpeaking(on) {
    this._patientSpeaking = on;
    if (on) this._lastPatientSpeechT = this.t();
  }

  setPosition(pos) {
    if (!POSITIONS[pos] || pos === this.position) return false;
    const t = this.t();
    this.position = pos;
    this.positionSince = t;
    this.positionLog.push({ t, position: pos });
    this.logEvent('position', { position: pos });
    this.queueNote(POSITIONS[pos].note, { key: 'position' });
    return true;
  }

  setSignal(name, on) {
    const t = this.t();
    const cur = this.signals[name];
    if (cur && cur.on === on) return;
    this.signals[name] = { on, since: t };
    this.signalLog.push({ t, name, on });
    this.logEvent('signal', { name, on });
    if (name === 'turned_away' && on) this.queueNote('The doctor has turned away from you.', { key: 'attention', minGapMs: 20000 });
    if (name === 'screen_staring' && on) this.queueNote('The doctor keeps staring at the computer screen instead of looking at you while you talk.', { key: 'attention', minGapMs: 20000 });
  }

  // Discrete nonverbal events (smile, nod)
  nonverbalEvent(name) {
    const t = this.t();
    const rules = { smile: { delta: 1, cd: 15000, label: 'Smiled' }, nod: { delta: 1, cd: 6000, label: 'Nodded while listening' } };
    const r = rules[name];
    if (!r) return;
    if (name === 'nod' && !(this._patientSpeaking || t - this._lastPatientSpeechT < 3000)) return;
    const last = this._cooldowns[`nv_${name}`] ?? -Infinity;
    if (t - last < r.cd) return;
    this._cooldowns[`nv_${name}`] = t;
    this.trust.apply(r.delta, r.label, t, `nv_${name}`);
    this.logEvent('nonverbal', { name });
  }

  /** Advance continuous effects. Call ~every 250–1000 ms. */
  tick(dtMs) {
    const t = this.t();
    const sinceInPos = t - this.positionSince;
    const pos = NONVERBAL[this.position];
    if (pos && sinceInPos > (pos.graceMs || 0)) {
      this.trust.drift(pos.rate, dtMs, t, { ceiling: pos.ceiling ?? 100, floor: pos.floor ?? 0 });
    }
    for (const [name, s] of Object.entries(this.signals)) {
      if (!s.on) continue;
      const rule = NONVERBAL[name];
      if (!rule) continue;
      if (name === 'looking_away' && !this._patientSpeaking && t - this._lastPatientSpeechT > 2000) continue;
      this.trust.drift(rule.rate, dtMs, t, { ceiling: rule.ceiling ?? 100, floor: rule.floor ?? 0 });
    }
    // Silent at the door: the patient speaks up once.
    if (!this._doorPromptDone && this.position === 'door' && sinceInPos > 10000 &&
        t - this._lastStudentSpeechT > 10000 && this.transcript.length === 0) {
      this._doorPromptDone = true;
      this.queueNote('The doctor has been standing silently in the doorway for a while, looking at you. Say something short to them.', { key: 'door_silence', respond: true });
    }
    this._checkBand();
  }

  _checkBand() {
    const b = this.trust.band().id;
    if (b === this._lastBand) return;
    const up = ['low', 'medium', 'high'].indexOf(b) > ['low', 'medium', 'high'].indexOf(this._lastBand);
    this._lastBand = b;
    this.logEvent('trust_band', { band: b, trust: round1(this.trust.value) });
    const msg = {
      low: 'You feel this doctor is not really interested in you. You are becoming more guarded and give shorter answers.',
      medium: up ? 'You are starting to feel a bit more comfortable with this doctor.' : 'You feel a bit less comfortable with this doctor now.',
      high: 'You feel this doctor genuinely listens and cares. You feel safe enough to be honest.'
    }[b];
    this.queueNote(msg, { key: 'band' });
  }

  queueNote(text, { key = null, minGapMs = 6000, respond = false } = {}) {
    const t = this.t();
    if (key) {
      const last = this._cooldowns[`note_${key}`] ?? -Infinity;
      if (t - last < minGapMs) {
        // replace an unsent note with the same key (only the latest state matters)
        const pending = this.notes.find(n => n.key === key);
        if (pending) { pending.text = `[SITUATION] ${text}`; pending.t = t; }
        return;
      }
      this._cooldowns[`note_${key}`] = t;
      this.notes = this.notes.filter(n => n.key !== key);
    }
    this.notes.push({ t, key, text: `[SITUATION] ${text}`, respond });
  }

  /** Notes to inject into the model's context (and clear them). */
  takeNotes() {
    const n = this.notes;
    this.notes = [];
    for (const x of n) this.logEvent('situation_note', { text: x.text });
    return n;
  }

  // ---------- training hints ----------
  hints() {
    if (this.mode !== 'training') return [];
    const t = this.t();
    const out = [];
    const add = (id, text, level = 'tip') => out.push({ id, text, level });
    const intro = this.verbalFlags.some(v => v.code === 'introduction');
    const studentLines = this.transcript.filter(x => x.who === 'student');
    if (this.position === 'door' && t - this.positionSince > 6000) add('door', 'You are still at the door. Walk over to the bed (press 2).', 'warn');
    if (this.position === 'bedside_standing' && t - this.positionSince > 20000) add('sit', 'Sit down at eye level (press 3) – it builds trust.');
    if (!intro && studentLines.length >= 1 && t > 15000) add('intro', 'Introduce yourself and explain your role.');
    const openCue = this.cues.find(c => !c.addressed && t - c.t > 3500 && t - c.t < 45000);
    if (openCue) add(`cue_${openCue.factId}_${openCue.t}`, `Cue: ${openCue.description}. ${openCue.reading}`, 'cue');
    const lastJ = this.jargonUsed[this.jargonUsed.length - 1];
    if (lastJ && t - lastJ.t < 15000) add(`jargon_${lastJ.t}`, `Avoid jargon: "${lastJ.term}" → "${lastJ.lay}".`, 'warn');
    const lastJudge = [...this.verbalFlags].reverse().find(v => v.code === 'judgemental');
    if (lastJudge && t - lastJudge.t < 20000) add(`judge_${lastJudge.t}`, 'That sounded judgemental – trust dropped. Stay neutral and normalise.', 'warn');
    if (this.signals.screen_staring?.on) add('screen', 'You are staring at the record while the patient talks – look at them.', 'warn');
    if (t > 240000) {
      const missing = this.keyTopicsNotAsked().slice(0, 2);
      if (missing.length) add('missing', `Not yet asked: ${missing.map(m => this.c.topics[m] || m).join('; ')}.`);
    }
    if (t > 360000 && !this.verbalFlags.some(v => v.code.startsWith('ice'))) add('ice', "Ask about the patient's ideas, concerns and expectations.");
    return out;
  }

  keyTopicsNotAsked() {
    const asked = new Set(this.askedTopics());
    const keyTopics = [...new Set(this.c.facts.filter(f => f.key).map(f => f.topic))];
    return keyTopics.filter(tp => !asked.has(tp));
  }

  /** Topics the student has (probably) asked about: recall calls + keyword heuristic. */
  askedTopics() {
    const set = new Set(this.disclosures.map(d => d.topic));
    const studentText = this.transcript.filter(x => x.who === 'student').map(x => x.text.toLowerCase());
    for (const f of this.c.facts) {
      if (f.disclose === 'volunteer') { if (this.transcript.length) set.add(f.topic); continue; }
      if (studentText.some(s => mentionsAny(s, f.keywords || []))) set.add(f.topic);
    }
    return [...set];
  }

  snapshot() {
    return {
      t: this.t(),
      trust: round1(this.trust.value),
      band: this.trust.band(),
      position: this.position,
      signals: Object.fromEntries(Object.entries(this.signals).map(([k, v]) => [k, v.on])),
      revealed: this.disclosures.filter(d => d.status === 'shared').map(d => d.factId)
    };
  }

  end() {
    if (!this.ended) {
      this.ended = true;
      this.logEvent('end', { trust: round1(this.trust.value) });
    }
  }

  /** Serializable dump for saving and for the report. */
  toJSON() {
    return {
      caseId: this.c.id, personaId: this.persona.id, mode: this.mode,
      startedAt: new Date(this.t0).toISOString(), duration: this.t(),
      trustHistory: this.trust.history, trustEvents: this.trust.events,
      positionLog: this.positionLog, signalLog: this.signalLog,
      transcript: this.transcript, disclosures: this.disclosures, cues: this.cues,
      verbalFlags: this.verbalFlags, jargonUsed: this.jargonUsed, examLog: this.examLog,
      badNewsLog: this.badNewsLog, freezeAnswers: this.freezeAnswers, log: this.log
    };
  }
}

export { trustBand };
