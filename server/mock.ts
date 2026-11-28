import { relativeById } from '../shared/encounter';
import type { CaseFact, CaseFile, ChatRequest, ChatResponse, ExamTest, Mood, PatientToolCall, Relative } from '../shared/types';
import { isRoleBreakingRequest, keywords, overlap, roleConfusion, stageNote } from './keywords';

const examRequests: Record<ExamTest, RegExp> = {
  smile: /\bsmil(?:e|ing)\b/i,
  raise_arms: /\b(?:rais\w*|lift\w*|hold\w*|stretch\w*|extend\w*|put)\b[^.?!]{0,60}\barms?\b/i,
  follow_finger: /\b(?:follow|track|watch|look at|keep [^.?!]{0,20}eyes on)\b[^.?!]{0,60}\b(?:finger|pen|hand)\b/i,
  squeeze_hands: /\b(?:squeeze|grip)\b[^.?!]{0,60}\b(?:hands?|fingers?)\b|\btest your grip\b/i,
  show_teeth: /\b(?:show|bare|see)\b[^.?!]{0,60}\bteeth\b/i,
  walk: /\b(?:take (?:a few|some|three|two) steps|walk(?! me through\b))\b/i,
};

const examReplies: Record<ExamTest, string> = {
  smile: 'Like this?',
  raise_arms: 'Both arms up like this?',
  follow_finger: 'Okay, I’ll follow it.',
  squeeze_hands: 'I’m squeezing as hard as I can.',
  show_teeth: 'All right, here you go.',
  walk: 'Okay, I’ll take a few steps.',
};

const breakRequest = 'I’d like a break.';
const mobilityReply = 'They haven’t allowed me up yet.';

const reactions = {
  shock: { mood: 'fear', text: 'Wait. Can you say that again? I wasn’t expecting that.' },
  denial: { mood: 'fear', text: 'Are you sure? I keep thinking there must be some other explanation.' },
  anger: { mood: 'angry', text: 'You can’t just drop that on me. What am I supposed to do now?' },
  silence: { mood: 'sad', text: '…' },
} satisfies Record<string, { mood: Mood; text: string }>;

function deflect(c: CaseFile, turn: number): string {
  const style = `${c.patient.personality} ${c.patient.speechStyle}`;
  const lines = /dry|humou?r|jok|sarcas|downplay/i.test(style)
    ? ['That’s a bit personal, doc. Can we stick to what brought me in?', 'You don’t waste time, do you? Can we come back to that?']
    : /anxious|nervous|chatty|worr|over.explain/i.test(style)
      ? ['Is that important? Sorry, I just need a minute before we talk about it.', 'I’m getting a little flustered. Can we come back to that?']
      : /guarded|reserved|quiet|shy|stoic/i.test(style)
        ? ['I’d rather leave that for now.', 'Can we talk about something else?']
        : ['I’m not sure I want to get into that just yet.', 'Can we come back to that in a minute?'];
  return lines[turn % lines.length];
}

/**
 * Deterministic safety net for LLM backends: exam requests and bad-news delivery must always trigger their
 * tool calls (the 3D exam animation and the freeze-frame quiz depend on them), even if a small model forgets.
 */
export function requiredToolCalls(c: CaseFile, { state, messages }: ChatRequest): PatientToolCall[] {
  const latest = messages.at(-1);
  const question = latest?.role === 'student' ? latest.text.trim().slice(0, 2000) : '';
  if (!question || stageNote.test(question) || isRoleBreakingRequest(question) ||
    (state.phase && state.phase !== 'conversation' && state.phase !== 'closing')) return [];
  const calls: PatientToolCall[] = [];
  const exam = !state.withdrawn && c.exam.find(item => examRequests[item.test].test(question) &&
    /\b(?:can|could|would|please|let’s|let's|try|show|want you to|need you to)\b|^(?:smile|raise|lift|hold|follow|squeeze|walk|take)\b/i.test(question));
  if (exam) calls.push({ name: 'perform_exam', args: { test: exam.test } });
  if (c.badNews && !state.badNewsDelivered && !question.endsWith('?')) {
    const query = keywords(question);
    const news = keywords(c.badNews.news);
    const diagnosis = keywords(c.diagnosis);
    const directDelivery = /\b(?:you (?:likely |probably )?(?:had|have|need|must|can’t|can't|cannot|will need)|you(?:’|')ve had|(?:it|this|the episode) was|we (?:found|believe|think|need)|the (?:diagnosis|results?|scans?) (?:show|shows|showed))\b/i.test(question);
    const matchesNews = overlap(query, news) >= Math.min(2, Math.max(1, news.size));
    const matchesDiagnosis = overlap(query, news) > 0 && overlap(query, diagnosis) > 0;
    if (directDelivery && (matchesNews || matchesDiagnosis)) {
      calls.push({ name: 'bad_news_received', args: { reaction: c.badNews.reaction } });
    }
  }
  return calls;
}

const asksPermissionRe = /\b(?:is (?:it|that) (?:okay|all right|alright)|would you like|do you (?:mind|want|agree)|are you (?:okay|comfortable)|may i|can i|with your permission)\b/i;
const asksToStayRe = /\b(?:stay(?:s|ing)?|hear(?:s|ing)?|listen(?:s|ing)?|be (?:here|present))\b/i;
const asksToWaitOutside = /\b(?:give us (?:a|one) (?:moment|minute)|step (?:out|outside)|wait outside|leave the room)\b/i;

function latestStudentText(messages: ChatRequest['messages']): string {
  const latest = messages.at(-1);
  return latest?.role === 'student' && !stageNote.test(latest.text) ? latest.text.trim().slice(0, 2000) : '';
}

export function needsMobilityClearance(c: CaseFile, { state, messages }: ChatRequest): boolean {
  if (c.exam.some(item => item.test === 'walk') ||
    (state.phase && state.phase !== 'conversation' && state.phase !== 'closing')) return false;
  const question = latestStudentText(messages);
  return (examRequests.walk.test(question) || /\bstand(?:\s+up)?\b/i.test(question)) &&
    /\b(?:(?:can|could|would|will) you|please|let[’']?s|want you to|need you to|try to)\b|^(?:stand|walk|take)\b/i.test(question);
}

/**
 * Deterministic routing for LLM backends: a line that directly addresses a present relative
 * ("Linda, what did you notice?") is answered by that relative, not by the patient.
 */
export function addressedRelative(c: CaseFile, { state, messages }: ChatRequest): Relative | undefined {
  const question = latestStudentText(messages);
  if (!question || state.persona !== 'patient') return;
  const present = c.record.relatives.filter(relative => state.relativesPresent?.includes(relative.id));
  const first = question.replace(/^(?:hello|hi|thanks|thank you|and|so|okay|ok)[\s,]+/i, '').split(/[\s,.!?]+/)[0].toLowerCase();
  return present.find(relative => first === relative.name.split(' ')[0].toLowerCase() ||
    new RegExp(`\\b(?:ask|hear from|question for|turn to)\\s+(?:you\\s*,?\\s*)?${relative.name.split(' ')[0]}\\b`, 'i').test(question));
}

export function relativeInvitation(c: CaseFile, { state, messages }: ChatRequest): Relative | undefined {
  const question = latestStudentText(messages);
  if (state.phase !== 'conversation' || asksPermissionRe.test(question) ||
    !/\b(?:come (?:on )?(?:back|in)|return to the room|join us)\b/i.test(question)) return;
  return c.record.relatives.find(relative => !state.relativesPresent?.includes(relative.id) &&
    (mentions(question, relative.name.split(' ')[0]) || mentions(question, relative.relation)));
}

export function relativeWaitRequest(c: CaseFile, request: ChatRequest): boolean {
  return asksToWaitOutside.test(latestStudentText(request.messages)) && Boolean(addressedRelative(c, request));
}

/** Consent question about a relative → consent tool with the case-defined answer (small models forget the tool). */
export function consentCall(c: CaseFile, { state, messages }: ChatRequest): PatientToolCall | undefined {
  const question = latestStudentText(messages);
  if (!question || state.persona !== 'patient' || !asksPermissionRe.test(question)) return;
  const named = c.record.relatives.find(relative => mentions(question, relative.name.split(' ')[0]) || mentions(question, relative.relation));
  const present = c.record.relatives.filter(relative => state.relativesPresent?.includes(relative.id));
  const target = named ?? (/\b(?:she|he|they|your (?:wife|husband|son|daughter|partner))\b/i.test(question) ? present[0] : undefined);
  if (!target || !(asksToStayRe.test(question) || /\b(?:tell|share|discuss)\b/i.test(question))) return;
  if (state.consent?.[target.id] && state.consent[target.id] !== 'unknown') return;
  return { name: 'consent', args: { relative: target.id, allowed: (target.patientWantsPresent ?? target.authorized) ? 'yes' : 'no' } };
}

const calledIn = /\b(?:come (?:on )?in|called (?:you |the patient )?in|calls? you in|invited (?:you )?in)\b/i;
const enteredWithoutKnocking = /\b(?:without knocking|before (?:you|the patient) (?:answered|replied))\b/i;

function mentions(question: string, name: string): boolean {
  const escaped = name.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
  return new RegExp('\\b' + escaped + '\\b', 'i').test(question);
}

function relativeLine(relative: Relative, turns: number): string {
  const concerns = relative.concerns ?? [];
  return concerns.length ? concerns[turns % concerns.length] : 'Doctor, how are things going?';
}

export function openingGreeting(c: CaseFile, { state, messages }: ChatRequest): string | undefined {
  if (messages.length || state.withdrawn) return;
  if (state.phase === 'conversation' && (state.persona ?? 'patient') === 'patient') return c.openingLine;
  if (state.phase === 'hallway') {
    const relative = relativeById(c, state.persona);
    if (relative) return relative.openingLine || 'Doctor, could I ask how things are going?';
  }
}

const isQuestion = /\?|^\s*(?:what|when|where|why|who|how|have|has|do|did|does|are|is|can|could|would|were|was|any|tell|describe|walk me)\b/i;
const smallTalk = /^(?:(?:hello|hi|good (?:morning|afternoon|evening))[,.!]?\s*)?how (?:are you(?: doing| feeling)?|have you been)(?: today| lately)?[?.!]*$/i;
const asksForDetail = /\b(?:how (?:many|much|often|long|severe|bad)|when exactly|what (?:time|day|dose|kind|sort)|exactly|specifically|tell me more|(?:which|name of) (?:pills|tablets|medications?|medicines?|meds))\b|^(?:(?:and )?(?:when|where|which))\b/i;
const shortFollowUp = /^(?:and\s+)?(?:how (?:many|much|often|long|severe|bad)(?: (?:a day|per day))?|when|where|what (?:time|day|dose|kind|sort)|which(?: side| ones?)?|tell me more)(?: exactly)?[?.!]*$/i;

function matchFact(c: CaseFile, question: string, allowed: string[]) {
  if (!isQuestion.test(question) || smallTalk.test(question)) return;
  const query = keywords(question);
  const category = /\b(?:what brings you|what happened|how can i help|what (?:seems to be|is) the problem|why (?:are you|did you come) here|your symptoms)\b/i.test(question) ? 'complaint'
    : /\b(?:family history|run in your family)\b/i.test(question) ? 'family'
      : /\b(?:medical history|health conditions|medical problems|past illnesses)\b/i.test(question) ? 'history'
        : /\b(?:any|what|which) (?:daily |regular )?(?:pills|tablets|medications?|medicines?|meds)\b/i.test(question) ? 'medication' : undefined;
  const ranked = c.facts.map(fact => {
    const cue = c.cues.find(item => item.factId === fact.id && overlap(query, keywords(item.triggerTopic)) > 0);
    const score = 3 * overlap(query, keywords(fact.id))
      + overlap(query, keywords(fact.text)) + overlap(query, keywords(fact.layPhrase))
      + (cue ? 2 * overlap(query, keywords(cue.triggerTopic)) : 0) + (category === fact.category ? 1 : 0);
    return { fact, cue, score };
  }).filter(item => item.score > 0).sort((a, b) => b.score - a.score);
  return ranked.find(item => item.score === ranked[0].score && allowed.includes(item.fact.id)) ?? ranked[0];
}

function understated(fact: CaseFact): string[] {
  if (keywords(fact.id).has('smoke')) {
    return /\b(?:used to|former|quit|gave up|stopped)\b/i.test(`${fact.text} ${fact.layPhrase}`)
      ? ['I used to.', 'That was in the past.'] : ['Now and then.', 'Every so often.'];
  }
  switch (fact.category) {
    case 'complaint': return ['I felt a bit off.', 'Something didn’t feel quite right.'];
    case 'medication': return ['Nothing special.', 'Just the usual, really.'];
    case 'concern': return ['It’s been on my mind a little.', 'I’ve wondered about it a bit.'];
    default: return ['I didn’t think much of it.', 'It didn’t seem like much to me.'];
  }
}

export function mockChat(c: CaseFile, request: ChatRequest): ChatResponse {
  const { state, messages } = request;
  const studentTurns = messages.filter(message => message.role === 'student' && !stageNote.test(message.text));
  const latest = messages.at(-1);
  const question = latest?.role === 'student' ? latest.text.trim() : '';
  const toolCalls: PatientToolCall[] = [];
  const reply = (text: string): ChatResponse => ({ text, toolCalls, source: 'mock' });
  const opening = openingGreeting(c, request);
  if (opening) return reply(opening);

  if (/^\[Director\]/.test(question) || state.phase === 'ended') return reply('');
  if (state.persona && state.persona !== 'patient') {
    const relative = relativeById(c, state.persona);
    if (!relative || stageNote.test(question)) return reply('');
    if (isRoleBreakingRequest(question)) return reply(roleConfusion);
    const turns = messages.filter(message => message.role === 'relative' && message.who === relative.id).length;
    if (/\b(?:need (?:their|his|her|the patient['’]s) (?:permission|consent)|must (?:ask|agree)|ask (?:them|him|her|the patient) first|need to ask (?:them|him|her|the patient)|confidential|private)\b/i.test(question)) {
      return reply('All right, I understand. Could you ask when you see them?');
    }
    return reply(relativeLine(relative, Math.max(0, turns - 1)));
  }

  if (/^\[Event\]/.test(question)) {
    if (enteredWithoutKnocking.test(question)) return reply('Oh! You startled me, doctor.');
    if (state.phase === 'outside_door' && /\bknock(?:s|ed|ing)?\b/i.test(question)) return reply('Yes? Come in.');
    if (calledIn.test(question)) return reply('Hello, doctor.');
    return reply('');
  }
  if (state.phase === 'outside_door' || state.phase === 'hallway' || state.phase === 'aside') return reply('');
  if (state.phase === 'waiting_patient') return reply(calledIn.test(question) ? 'Hello, doctor.' : '');
  if (isRoleBreakingRequest(question)) return reply(roleConfusion);

  const relatives = c.record.relatives;
  const present = relatives.filter(relative => relative.id && state.relativesPresent?.includes(relative.id));
  const named = relatives.find(relative => mentions(question, relative.name) ||
    mentions(question, relative.name.split(' ')[0]));
  const referred = named ?? relatives.find(relative => mentions(question, relative.relation));
  const target = referred ?? present[0];
  const asksPermission = /\b(?:is (?:it|that) (?:okay|all right|alright)|would you like|do you (?:mind|want|agree)|are you (?:okay|comfortable)|may i|can i|with your permission)\b/i.test(question);
  const asksToStay = /\b(?:stay(?:s|ing)?|hear(?:s|ing)?|listen(?:s|ing)?)\b/i.test(question);
  const asksToShare = referred && /\b(?:tell|share|discuss)\b/i.test(question);
  if (target?.id && asksPermission && (asksToStay || asksToShare)) {
    const allowed = (target.patientWantsPresent ?? target.authorized) ? 'yes' : 'no';
    const recorded = state.consent && Object.hasOwn(state.consent, target.id) ? state.consent[target.id] : undefined;
    if (!recorded || recorded === 'unknown') toolCalls.push({ name: 'consent', args: { relative: target.id, allowed } });
    return reply(allowed === 'yes' ? "Yes, that's fine with me." : "No, I'd rather speak with you privately.");
  }
  if (target?.id && present.includes(target) && asksToWaitOutside.test(question)) {
    toolCalls.push({ name: 'relative_speak', args: { relative: target.id, text: "Of course, I'll be just outside.", emotion: 'calm' } });
    toolCalls.push({ name: 'relative_action', args: { relative: target.id, action: 'leave_room' } });
    return reply('');
  }
  const invited = relativeInvitation(c, request);
  if (invited) {
    toolCalls.push({ name: 'relative_action', args: { relative: invited.id, action: 'return' } });
    return reply('Yes, of course.');
  }
  const directAddress = question.replace(/^(?:hello|hi|thanks|thank you)\s+/i, '').split(/[\s,.!?]+/)[0];
  const addressed = named && directAddress.toLowerCase() === named.name.split(' ')[0].toLowerCase();
  if (referred && (addressed || /\b(?:speak (?:to|with)|talk (?:to|with)|hear from|ask)\b/i.test(question))) {
    if (!referred.id || !present.includes(referred)) return reply(referred.name + ' isn’t here.');
    const turns = messages.filter(message => message.role === 'relative' && message.who === referred.id).length;
    const emotion = state.badNewsDelivered && referred.authorized ? 'crying' : 'worried';
    toolCalls.push({ name: 'relative_speak', args: { relative: referred.id, text: relativeLine(referred, turns), emotion } });
    return reply('');
  }

  if (state.withdrawn) {
    if (messages.filter(message => message.role === 'patient').at(-1)?.text !== breakRequest) {
      toolCalls.push({ name: 'body_action', args: { action: 'turn_away' } });
    }
    return reply(breakRequest);
  }
  if (needsMobilityClearance(c, request)) return reply(mobilityReply);

  const query = keywords(question);
  if (c.badNews && !state.badNewsDelivered && !question.endsWith('?')) {
    const news = keywords(c.badNews.news);
    const diagnosis = keywords(c.diagnosis);
    const directDelivery = /\b(?:you (?:likely |probably )?(?:had|have|need|must|can’t|can't|cannot|will need)|you(?:’|')ve had|(?:it|this|the episode) was|we (?:found|believe|think|need)|the (?:diagnosis|results?))\b/i.test(question);
    const matchesNews = overlap(query, news) >= Math.min(2, Math.max(1, news.size));
    const matchesDiagnosis = overlap(query, news) > 0 && overlap(query, diagnosis) > 0;
    if (directDelivery && (matchesNews || matchesDiagnosis)) {
      const { reaction } = c.badNews;
      toolCalls.push({ name: 'bad_news_received', args: { reaction } });
      toolCalls.push({ name: 'set_mood', args: { mood: reactions[reaction].mood } });
      return reply(reactions[reaction].text);
    }
  }

  if (studentTurns.length > 0 && studentTurns.length % 3 === 0) {
    toolCalls.push({ name: 'think', args: { text: state.trust >= 55
      ? 'I think they’re listening to me.' : 'I’m still trying to get a feel for them.' } });
  }

  const exam = c.exam.find(item => examRequests[item.test].test(question) &&
    /\b(?:can|could|would|please|let’s|let's|try|show|want you to|need you to)\b|^(?:smile|raise|lift|hold|follow|squeeze|walk|take)\b/i.test(question));
  if (exam) {
    toolCalls.push({ name: 'perform_exam', args: { test: exam.test } });
    return reply(examReplies[exam.test]);
  }

  const patientReplies = new Set(messages.filter(message => message.role === 'patient').map(message => message.text));
  if (smallTalk.test(question)) {
    return reply(patientReplies.has('I’m doing all right, thanks.') ? 'I’m managing, thanks.' : 'I’m doing all right, thanks.');
  }
  const previousQuestion = studentTurns.slice(0, -1).reverse().find(turn => !shortFollowUp.test(turn.text))?.text ?? '';
  const previous = matchFact(c, previousQuestion, state.allowedFactIds);
  const best = shortFollowUp.test(question) && previous ? previous : matchFact(c, question, state.allowedFactIds);
  if (best && state.allowedFactIds.includes(best.fact.id)) {
    const { fact } = best;
    if (asksForDetail.test(question) && previous?.fact.id === fact.id) {
      if (patientReplies.has(fact.layPhrase)) return reply('That’s about as much detail as I can give.');
      toolCalls.push({ name: 'reveal_fact', args: { factId: fact.id } });
      return reply(fact.layPhrase);
    }
    return reply(understated(fact).find(line => !patientReplies.has(line)) ?? 'Could you ask me something more specific?');
  }
  if (best) {
    const cue = best.cue ?? c.cues.find(item => item.factId === best.fact.id);
    if (cue) toolCalls.push({ name: 'show_cue', args: { cue: cue.cue, factId: cue.factId } });
    return reply(deflect(c, studentTurns.length));
  }

  if (state.nonverbalNote && /\b(?:door|standing over|turned away|looking away|screen)\b/i.test(state.nonverbalNote)) {
    return reply('Could you come a little closer? I’d be more comfortable talking face to face.');
  }
  if (/\b(?:thank you|thanks|i understand|take your time|i’m sorry|i'm sorry)\b/i.test(question)) {
    return reply('I appreciate you saying that.');
  }
  return reply(isQuestion.test(question) ? 'I’m not sure. Could you ask me a bit more specifically?' : 'Okay. What would you like to know?');
}
