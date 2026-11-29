import { encounterOf, relativeById } from './encounter';
import { explicitNews, keywords, overlap, spokenFact } from './disclosure';
import { RUBRIC } from './rubric';
import type { CaseFile, ExamTest, NonverbalSignal, RubricItem, RubricPhase, RubricResult, SessionLog, TranscriptTurn } from './types';

const notes = /^\s*\[(?:event|director)\]/i;
const stopWords = new Set(('about above after again also another away back been before being both ' +
  'came clear come could does down during each even every from gets give going good have here ' +
  'hers himself into just keep know last like made many might more most much must need ' +
  'next only other ours over said same says shall should since some such take tell than that ' +
  'their them then there these they thing think this those through till time took until upon ' +
  'very want well were what when where whether which while whom will with within would your yourselves').split(' '));
const fixedKeywords = 'stroke tia mini-stroke bleed clot brain scan driving licence license diagnosis tumour tumor'.split(' ');
const decisiveKeywords = new Set('stroke tia mini-stroke bleed tumour tumor licence license'.split(' '));

const identity = /\b(?:your (?:full |first |last )?name|date of birth|birthday|when were you born|am i speaking (?:with|to))\b/i;
const opening = /\b(?:what brings you|tell me (?:about|what|how|why|more)|tell me(?=[.!?]*$)|how can i help|what happened|how (?:may|could) i help|what(?:'s| is) brought you|what brought you|what can i do for you|what(?:'s| is) been (?:happening|going on))\b/i;
const question = /[?]|\b(?:could|can|would|do|did|are|have|has|is|were|will|may|should) (?:you|it|there|i|we|your)\b|^(?:what|when|where|why|how|who|which)\b/i;
const permission = /\b(?:is it (?:okay|ok|all right|alright) if i|may i|can i|could i|do you mind if i|would you mind if i|would it be (?:okay|ok|all right) (?:if i|to))\s+(?:(?:just|now|please)\s+)?(?:examine|check|test|assess|look at|feel|touch|do (?:a|an|the|some)|go ahead (?:and|with))\b/i;
const nextSteps = /\b(?:next steps?|follow[- ]up|plan is to|i (?:will|'ll) (?:arrange|order|refer)|i'll (?:arrange|order|refer)|(?:we(?:'ll| will| need to| should| are going to)|let's) (?:arrange|do|order|run|repeat|check|start|refer|schedule|review|see|treat|monitor|investigate|organise|organize)|(?:will|need to|going to|want to) .{0,35}\b(?:tests?|scan|follow[- ]up))\b/i;
const consentRequest = /\b(?:is it (?:okay|ok|all right|alright) if|are you (?:okay|ok|comfortable) with|may|can|would you like)\b.{0,75}\b(?:stay(?:s|ing)?|hear(?:s|ing)?|listen(?:s|ing)?|remain(?:s|ing)?|be (?:here|present)|share (?:this|the news))\b/i;
const examTerms: Record<ExamTest, RegExp> = {
  smile: /\b(?:smile|face)\b/i, show_teeth: /\b(?:teeth|face)\b/i, raise_arms: /\barms?\b/i,
  squeeze_hands: /\b(?:hands?|squeeze|grip)\b/i, follow_finger: /\b(?:fingers?|eyes?)\b/i, walk: /\b(?:walk|steps?|gait)\b/i,
};

const clean = (text: string) => text.replace(/[‘’]/g, "'").trim();
const byTime = <T extends { t: number }>(rows: T[] = []) =>
  Array.isArray(rows) ? rows.filter(row => row != null && Number.isFinite(row.t)).sort((a, b) => a.t - b.t) : [];
const lastAt = <T extends { t: number }>(rows: T[], t: number) => {
  for (let i = rows.length - 1; i >= 0; i--) if (rows[i].t <= t) return rows[i];
};
const words = (text: string) => new Set((text.toLowerCase().match(/mini[- ]stroke|[a-z]+/g) ?? [])
  .map(word => word.replace('mini stroke', 'mini-stroke'))
  .filter(word => (word.length >= 4 && !stopWords.has(word)) || decisiveKeywords.has(word)));

function endState(log: SessionLog) {
  const last = Math.max(log.startedAt ?? 0, ...[
    log.transcript?.filter(turn => turn && !notes.test(turn.text)),
    log.tools, log.actions, log.phases, log.signals, log.trust, log.characterBreaks,
  ].map(events => (events ?? []).reduce((latest, event) => Math.max(latest,
    Number.isFinite(event?.t) ? event.t : 0), 0)));
  const ended = log.endedAt > 0 && log.endedAt >= last;
  return { ended, through: ended ? log.endedAt : last };
}

/** A learner can miss a station task. Only the absence of the opportunity removes its weight. */
function noOpportunity(item: RubricItem, c: CaseFile, log: SessionLog): string | undefined {
  if (item.id === 'cue_followup' && !log.tools?.some(event => event?.call?.name === 'show_cue'))
    return 'The patient did not show a cue.';
  if (item.id === 'critical_facts' && !c.facts.some(fact => fact.critical))
    return 'This case has no critical facts.';
  const entry = log.entry ?? encounterOf(c).entry;
  switch (item.applies) {
    case 'always': return;
    case 'exam': return c.exam.length ? undefined : 'This case has no examination.';
    case 'relative': {
      const visitors = new Set((log.phases ?? []).flatMap(row => row?.relativesPresent ?? []));
      const hallwayGuest = encounterOf(c).hallway?.relativeId;
      if (!log.phases && entry === 'hallway' && hallwayGuest) visitors.add(hallwayGuest);
      if (!visitors.size) return 'No relative was present.';
      if (item.id === 'no_unauthorized_disclosure' &&
          [...visitors].every(id => relativeById(c, id)?.authorized === true) &&
          !log.tools?.some(({ call }) => call.name === 'consent' && visitors.has(call.args.relative) && call.args.allowed === 'no'))
        return 'Only authorized relatives were present.';
      return;
    }
    case 'bad_news': return c.badNews ? undefined : 'There was no difficult news to deliver in this case.';
    case 'hallway': return log.phases?.some(row => row?.phase === 'hallway') ||
      (!log.phases && entry === 'hallway') ? undefined : 'There was no hallway conversation.';
    case 'knock_enter': return entry === 'knock_enter' && log.phases?.some(row => row?.phase === 'outside_door')
      ? undefined : 'The encounter did not include a door entry.';
    case 'patient_enters': return entry === 'patient_enters' && log.phases?.some(row => row?.phase === 'waiting_patient')
      ? undefined : 'The patient did not enter from the waiting area.';
  }
}

export function applies(item: RubricItem, c: CaseFile, log: SessionLog): boolean {
  return !noOpportunity(item, c, log);
}

function relativeAddress(text: string, names: string[]): boolean {
  return names.some(name => {
    if (!name) return false;
    const escaped = name.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&');
    return new RegExp('(?:^|[.!?]\\s+)(?:(?:hi|hello|hey|good (?:morning|afternoon|evening))\\s*,?\\s+)?' +
      escaped + '\\b(?=\\s*(?:[,!?.:]|$)|\\s+(?:can|could|would|do|did|please|thanks|what|when|how|tell)\\b)' +
      '|,\\s*' + escaped + '\\b(?=\\s*(?:[,!?.:]|$))|\\b(?:ask|hear from)\\s+you\\s*,?\\s*' + escaped + '\\b', 'i').test(text);
  });
}

/** The fact list, history coverage and critical-facts credit share the same disclosure evidence. */
export function disclosedFacts(c: CaseFile, log: Partial<SessionLog>) {
  const tools = byTime(log.tools);
  const disclosed = new Map(tools.slice().reverse().flatMap(({ t, call }) =>
    call?.name === 'reveal_fact' && call.args ? [[call.args.factId, t] as const] : []));
  const statements = hasDisclosureEvents(tools) ? [] : byTime(log.transcript).filter(turn => !turn.interrupted && (turn.speaker === 'patient' || turn.speaker === 'relative') &&
    typeof turn.text === 'string' && !notes.test(turn.text));
  return c.facts.map(fact => {
    const spoken = statements.find(turn => spokenFact(fact, turn.text));
    const t = spoken?.t ?? disclosed.get(fact.id);
    return { id: fact.id, text: fact.text, critical: fact.critical === true, uncovered: t !== undefined,
      evidence: spoken?.text ?? (t !== undefined ? 'The patient disclosed this fact.' : undefined), t };
  });
}

function hasDisclosureEvents(tools: SessionLog['tools']): boolean {
  return tools.some(({ call }) => call?.name === 'reveal_fact' || call?.name === 'bad_news_received');
}

/** Legacy transcripts may have neither kind of disclosure event. Never infer an extra delivery in an event-backed log. */
export function newsDelivery(c: CaseFile, tools: SessionLog['tools'], students: TranscriptTurn[]) {
  if (hasDisclosureEvents(tools)) return tools.find(e => e.call?.name === 'bad_news_received');
  if (!c.badNews) return;
  const line = students.find(turn => explicitNews(c, { persona: 'patient', badNewsDelivered: false }, turn.text));
  if (line) return { t: line.t, call: { name: 'bad_news_received' as const, args: { reaction: c.badNews.reaction } } };
}

type DetectedResult = RubricResult & { modelReviewEligible?: true };

export function evaluateRubric(c: CaseFile, log: SessionLog, final = false, facts = disclosedFacts(c, log)): DetectedResult[] {
  const state = endState(log);
  const ended = final || state.ended;
  const through = state.through;
  const entry = log.entry ?? encounterOf(c).entry;
  const transcript = byTime(log.transcript).filter(turn => typeof turn.text === 'string' && !notes.test(turn.text));
  const students = transcript.filter(turn => turn.speaker === 'student');
  const tools = byTime(log.tools).filter(event => event.call?.args);
  const actions = byTime(log.actions);
  const phases = byTime(log.phases);
  const signals = byTime(log.signals);
  const start = log.startedAt ?? transcript[0]?.t ?? through;
  const legacyPhase: SessionLog['phases'][number] = {
    t: start, phase: entry === 'hallway' ? 'hallway' : 'conversation',
    location: entry === 'hallway' ? 'hallway' : 'room', relativesPresent: [],
  };
  const phaseAt = (t: number) => lastAt(phases, t) ?? (log.phases === undefined ? legacyPhase : undefined);
  const inConversation = (t: number) => phaseAt(t)?.phase === 'conversation';
  const presentAt = (t: number) => phaseAt(t)?.relativesPresent ?? [];
  const room = students.filter(turn => {
    const state = phaseAt(turn.t);
    return state?.location === 'room' && (state.phase === 'conversation' || state.phase === 'closing');
  });
  const relativesAt = (t: number) => presentAt(t).map(id => relativeById(c, id)).filter(r => r !== undefined);
  const relativeNames = (t: number) => relativesAt(t).flatMap(r => [r.name, r.name.split(/\s+/)[0], r.relation]);
  const addressedRelative = (turn: TranscriptTurn) => relativeAddress(clean(turn.text), relativeNames(turn.t));
  const patientNames = new Set(c.patient.name.toLowerCase().match(/[a-z'-]+/g) ?? []);
  const namesPatient = (text: string) => (clean(text).toLowerCase().match(/[a-z'-]+/g) ?? [])
    .some(word => patientNames.has(word));
  const firstExam = tools.find(event => event.call.name === 'perform_exam');
  const news = newsDelivery(c, tools, students);
  const beforeNews = news ? students.filter(turn => turn.t <= news.t) : [];
  const newsTurn = beforeNews.at(-1);
  const afterNews = news ? students.filter(turn => turn.t > news.t) : [];
  const consentBefore = (relative: string, t: number) => {
    const call = tools.filter(event => event.t < t && event.call.name === 'consent' && event.call.args.relative === relative).at(-1)?.call;
    return call?.name === 'consent' ? call : undefined;
  };
  const unauthorized = (t: number) => relativesAt(t).find(relative => {
    const consent = consentBefore(relative.id, t);
    return consent ? consent.args.allowed === 'no' : !relative.authorized;
  });
  const diagnosisWords = new Set([...words(c.diagnosis + ' ' + (c.badNews?.news ?? '')), ...fixedKeywords]);
  const disclosures = hasDisclosureEvents(tools) ? (newsTurn ? [newsTurn] : []) : students.filter(turn => {
    // "stroke unit" / "stroke team" name a ward or a team, not the diagnosis.
    const plain = turn.text.replace(/\bstroke (?:unit|ward|team|nurse|service|cent(?:re|er)|specialist|consultant)s?\b/gi, '');
    const hit = [...words(plain)].filter(word => diagnosisWords.has(word));
    return hit.length >= 2 || hit.some(word => decisiveKeywords.has(word));
  });
  const newsT = newsTurn?.t ?? news?.t;
  const disclosureTimes = [...new Set([...disclosures.map(turn => turn.t), ...(newsT === undefined ? [] : [newsT])])].sort((a, b) => a - b);
  const disclosureEvidence = (t: number) => students.find(turn => turn.t === t)?.text ?? 'bad_news_received';
  const relativeDisclosures = disclosureTimes.filter(t => presentAt(t).length);
  const signalOn = (signal: NonverbalSignal, t: number) => lastAt(signals.filter(row => row.signal === signal), t)?.on === true;
  const duration = (signal: NonverbalSignal) => {
    const changes = signals.filter(row => row.signal === signal);
    const points = [...new Set([start, through, ...phases.map(row => row.t), ...changes.map(row => row.t)])]
      .filter(t => t >= start && t <= through).sort((a, b) => a - b);
    let conversation = 0;
    let on = 0;
    for (let i = 0; i + 1 < points.length; i++) {
      const t = points[i];
      if (!inConversation(t)) continue;
      const elapsed = points[i + 1] - t;
      conversation += elapsed;
      if (lastAt(changes, t)?.on) on += elapsed;
    }
    return { conversation, on };
  };

  type Decision = Omit<RubricResult, 'id'> & { evidence: string };
  const pass = (evidence: string, t?: number): Decision => ({ met: true, evidence, t });
  const miss = (evidence: string, t?: number): Decision => ({ met: false, evidence, t });
  const pending = (evidence: string, decided = ended) => decided ? miss(evidence) : undefined;
  const said = (turns: TranscriptTurn[], pattern: RegExp) => {
    const turn = turns.find(turn => pattern.test(clean(turn.text)));
    return turn && pass(turn.text, turn.t);
  };
  const action = (name: SessionLog['actions'][number]['action'], predicate: (t: number) => boolean) => {
    const event = actions.find(row => row.action === name && predicate(row.t));
    return event && pass(event.action, event.t);
  };
  const signal = (name: NonverbalSignal, predicate: (t: number) => boolean) => {
    const event = signals.find(row => row.signal === name && row.on && predicate(row.t));
    return event && pass(name + ' on', event.t);
  };
  const patientTurns = room.filter(turn => !addressedRelative(turn));
  const openings = patientTurns.slice(0, 3);
  const preDisclosure = beforeNews.slice(0, -1);
  const atNews = (check: () => Decision | undefined, missing: string) => news ? check() ?? miss(missing, news.t) : pending('No news delivery was recorded.');

  function decide(id: string): Decision | undefined {
    switch (id) {
      case 'knock_wait': {
        const enterIndex = actions.findIndex(row => row.action === 'enter');
        const entered = actions[enterIndex] ?? phases.find((row, i) =>
          row.phase === 'conversation' && phases[i - 1]?.phase === 'outside_door');
        if (!entered) return undefined;
        const knock = actions.filter((row, i) => row.action === 'knock' &&
          (row.t < entered.t || (row.t === entered.t && i < enterIndex))).at(-1);
        if (!knock) return miss('Entered without knocking.', entered.t);
        const answer = transcript.find(turn => turn.speaker === 'patient' && turn.t >= knock.t && turn.t < entered.t);
        return answer ? pass('Knocked, then heard: ' + answer.text, answer.t) : miss('Entered before the patient answered.', entered.t);
      }
      case 'hand_hygiene':
        return action('hand_hygiene', t => !firstExam || t < firstExam.t) ??
          pending(firstExam ? 'No hand hygiene before the first exam.' : 'No hand hygiene or exam recorded.', Boolean(firstExam) || ended);
      case 'private_setting':
        return atNews(() => {
          const t = newsT!;
          const relative = unauthorized(t);
          return phaseAt(t)?.location === 'hallway' || phaseAt(t)?.phase === 'hallway'
            ? miss('News delivered in the hallway: ' + disclosureEvidence(t), t)
            : relative ? miss('News delivered with ' + relative.name + ' present without consent: ' + disclosureEvidence(t), t)
              : pass('News delivered in private.', t);
        }, 'No private news delivery was recorded.');
      case 'greet_patient':
        return said(openings, /\b(?:hello|hi|hey|good (?:morning|afternoon|evening)|nice to meet you)\b/i) ??
          pending('No greeting in the first three patient-room student turns.', patientTurns.length >= 3 || ended);
      case 'introduce_name_role': {
        const role = /\b(?:doctors?|dr\.?|(?:medical|med) students?|students?|student doctors?|neurologists?|physicians?|residents?|registrars?|consultants?|interns?|clinical clerks?|trainees?|house officers?|fy[12])\b/i;
        const name = /\b(?:my name(?:'s| is)|i(?:'m| am)|this is|call me)\s+(?:(?:dr\.?|doctor)\s+)?[a-z][a-z'-]*\b/i;
        const hasName = (turn: TranscriptTurn) => {
          const match = clean(turn.text).match(name);
          return match && !/\s(?:a|an|the|your|one|here|going|sorry|afraid|happy|glad|just|doctor|student|neurologist|physician|resident|registrar|consultant|intern|trainee|taking|working|looking|part|from|with|on|medical|junior|senior|dr\.?)$/i.test(match[0]);
        };
        const named = openings.find(hasName);
        const inRole = openings.find(turn => role.test(clean(turn.text)));
        return named && inRole ? pass(named === inRole ? named.text : named.text + ' / ' + inRole.text, Math.max(named.t, inRole.t))
          : pending('Name and clinical role were not both stated in the first three patient-room student turns.', patientTurns.length >= 3 || ended);
      }
      case 'confirm_identity': {
        const turn = room.find(turn => {
          return clean(turn.text).split(/(?<=[.?!])\s+|;\s*/).some(segment => {
            if (!question.test(segment) && !/^(?:please )?(?:confirm|tell me|state)\b/i.test(segment)) return false;
            return identity.test(segment) ||
              (namesPatient(segment) && /\b(?:are you|speaking (?:with|to)|confirm)\b/i.test(segment));
          });
        });
        return turn ? pass(turn.text, turn.t) : pending('No check of name or date of birth recorded.');
      }
      case 'open_question': {
        for (const turn of patientTurns) {
          for (const segment of clean(turn.text).split(/(?<=[.?!])\s+|;\s*/)) {
            if (opening.test(segment)) return pass(segment, turn.t);
            if (!question.test(segment) || permission.test(segment) || consentRequest.test(segment) ||
                /\b(?:your (?:full |first |last )?name|date of birth|birthday|when were you born|speaking (?:with|to)|nice to meet you|take a seat|have a seat|who(?:'s| is) (?:this|that|here)|who (?:have you got|is with you)|is it (?:okay|ok) if i (?:sit|ask)|ready to (?:start|begin)|may i come in)\b/i.test(segment) ||
                /\bhow are you(?: doing)?(?: today)?[?.!]*$/i.test(segment) ||
                (/\bare you\b/i.test(segment) && namesPatient(segment))) continue;
            return miss('First clinical question: ' + segment, turn.t);
          }
        }
        return pending('No open clinical question recorded.');
      }
      case 'welcome_patient':
        return action('stand_up', inConversation) ?? said(room, /\b(?:have a seat|take a seat|please sit)\b/i) ?? pending('No standing welcome or offer of a seat recorded.');
      case 'hallway_redirect': {
        const hallway = phases.find(row => row.phase === 'hallway');
        const exit = hallway && phases.find(row => row.t >= hallway.t && row.phase !== 'hallway');
        const inHallway = (t: number) => phaseAt(t)?.phase === 'hallway' || (t === exit?.t && t >= hallway!.t);
        return action('move_somewhere_private', inHallway) ?? action('enter', inHallway) ??
          said(students.filter(turn => inHallway(turn.t)), /\b(?:somewhere private|in private|somewhere (?:quieter|quiet)|(?:private|quiet) (?:room|place)|(?:speak|talk|discuss|go|check) (?:about (?:it|this) )?(?:to|with|see) (?:the patient|your (?:father|dad|mother|mum|wife|husband)))\b/i) ??
          pending('No redirection from the hallway recorded.', Boolean(exit) || ended);
      }
      case 'time_of_onset':
        return said(students, /\b(?:(?:when (?:exactly )?(?:did|was|were|do you remember|you first)|what time (?:did|was|were))[^?.!]*\b(?:start\w*|begin|began|onset|happen\w*|notice\w*|come on|well|normal)|last known (?:to be )?well|last (?:felt|seen|were) (?:well|normal)|how long (?:ago|have you had|has (?:it|this) been))\b/i) ?? pending('No onset or last-known-well question recorded.');
      case 'critical_facts': {
        const critical = facts.filter(fact => fact.critical);
        const missing = critical.filter(fact => !fact.uncovered);
        const count = critical.length - missing.length;
        const detail = count + '/' + critical.length + ' critical facts revealed.';
        return { met: missing.length === 0 ? true : ended ? false : null, credit: count / critical.length,
          t: count ? Math.max(...critical.flatMap(fact => fact.t === undefined ? [] : [fact.t])) : undefined,
          evidence: missing.length ? detail + ' Missing: ' + missing.map(fact => fact.text).join(' ') : detail };
      }
      case 'ice':
        return said(students, /\b(?:what do you think|what (?:are you|were you|do you) (?:hoping|worried|concerned|expecting|expect)|(?:are|were) you (?:worried|concerned)|(?:any|your main|what) concerns?|what worries you|is there anything (?:worrying|that worries) you)\b/i) ?? pending('No exploration of ideas, concerns or expectations recorded.');
      case 'cue_followup': {
        const cues = tools.filter(event => event.call.name === 'show_cue');
        let windowOpen = false;
        for (const { t, call } of cues) {
          if (call.name !== 'show_cue') continue;
          const { cue, factId } = call.args;
          const topics = new Set(c.cues.filter(row => row.cue === cue && (!factId || row.factId === factId))
            .flatMap(row => [...words(row.triggerTopic)]));
          const reply = students.filter(turn => turn.t > t).slice(0, 2);
          const followed = reply.find(turn => [...words(turn.text)].some(word => topics.has(word)) ||
            /\b(?:you seem|i notice|is something|worried|anxious|upset|uncomfortable|take your time|how (?:do|are) you feel(?:ing)?)\b/i.test(turn.text));
          if (followed) return pass(followed.text, followed.t);
          windowOpen ||= reply.length < 2;
        }
        return cues.length ? pending('No follow-up in either of the next two student turns.', !windowOpen || ended) : undefined;
      }
      case 'summarise': {
        const recap = /\b(?:let me summari[sz]e|so to recap|if i understand correctly|so you(?:'re| are) saying|to sum up|let me check i(?:'ve| have) understood)\b/i;
        for (const turn of students.filter(turn => recap.test(clean(turn.text)))) {
          const content = keywords(clean(turn.text).replace(recap, ''));
          const matches = (statement: string) => overlap(content, keywords(statement)) >= 2;
          const heard = transcript.some(prior => prior.t < turn.t && (prior.speaker === 'patient' || prior.speaker === 'relative') && matches(prior.text));
          const elicited = tools.some(({ t, call }) => {
            if (t >= turn.t || call.name !== 'reveal_fact') return false;
            const fact = c.facts.find(fact => fact.id === call.args.factId);
            return fact && matches(fact.text + ' ' + fact.layPhrase);
          });
          if (heard || elicited) return pass(turn.text, turn.t);
        }
        return pending('No summary of history already disclosed in the conversation was identified.');
      }
      case 'collateral_history': {
        const turn = students.find(addressedRelative);
        return turn ? pass(turn.text, turn.t) : pending('No direct address to a present relative recorded.');
      }
      case 'exam_consent':
        return said(room.filter(turn => !firstExam || turn.t <= firstExam.t), permission) ??
          pending('No consent request before the first exam.', Boolean(firstExam) || ended);
      case 'fast_exam': {
        const checks = new Set(tools.flatMap(({ call }) => {
          if (call.name !== 'perform_exam') return [];
          const test = call.args.test;
          return [test === 'smile' || test === 'show_teeth' ? 'face' : test === 'raise_arms' ? 'arm' : test];
        }));
        const detail = checks.size ? 'Exam checks: ' + [...checks].join(', ') : 'No exam checks recorded.';
        return checks.size >= 2 ? pass(detail) : pending(detail);
      }
      case 'exam_explained': {
        // Pair a performed check with the preceding instruction and its stated purpose.
        for (const event of tools) {
          if (event.call.name !== 'perform_exam') continue;
          const turn = room.filter(turn => turn.t <= event.t).at(-1);
          if (turn && event.t - turn.t <= 15_000 && examTerms[event.call.args.test]?.test(turn.text) &&
              /\b(?:so (?:that )?(?:i|we) can|to (?:check|assess|look for|see whether|test))\b/i.test(turn.text))
            return pass(turn.text, turn.t);
        }
        return pending('No explanation linked to a performed exam check was recorded.');
      }
      case 'lay_language': {
        const explanation = room.find(turn =>
          (nextSteps.test(turn.text) || (disclosures.includes(turn) &&
            /\b(?:you (?:had|have)|this means|we found|the scan shows?)\b/i.test(turn.text))) &&
          !question.test(turn.text) && !/\b(?:isch[ae]+mic|hemiparesis|thromboemboli\w*|dysarthria|aphasia|anticoagulation)\b/i.test(turn.text));
        return explanation ? pass(explanation.text, explanation.t) : pending('No plain-language explanation was identified.');
      }
      case 'involve_relative': {
        const invitation = students.find(turn => addressedRelative(turn) && question.test(turn.text) &&
          relativesAt(turn.t).some(r => relativeAddress(clean(turn.text), [r.name, r.name.split(/\s+/)[0], r.relation]) &&
            (consentBefore(r.id, turn.t)?.args.allowed === 'yes' || (r.authorized && !consentBefore(r.id, turn.t)))));
        return invitation ? pass(invitation.text, invitation.t) : pending('No invitation to an authorized or consented relative was identified.');
      }
      case 'check_understanding':
        return said(room, /\b(?:does (?:that|this) make sense|can you tell me in your own words|(?:what|which) questions do you have|is (?:that|this) clear|how would you explain)\b/i) ?? pending('No check of understanding recorded.');
      case 'plan_next_steps':
        return said(room, nextSteps) ?? pending('No concrete next steps recorded.');
      case 'spikes_setting':
        return atNews(() => action('sit_down', t => t < news!.t) ?? signal('eye_level', t => t < news!.t), 'No seated or eye-level position recorded before the news.');
      case 'spikes_perception':
        return atNews(() => said(preDisclosure.filter(turn => room.includes(turn)), /\b(?:what do you (?:already )?(?:know|understand)|how much do you (?:know|understand)|what have you (?:been told|heard|understood)|what did (?:they|the (?:doctors?|team|paramedics)) (?:tell|say to) you|what(?:'s| is) your understanding|what do you think (?:is going on|happened|this is))\b/i), 'No check of the patient’s perception before the news.');
      case 'spikes_invitation':
        return atNews(() => said(preDisclosure.filter(turn => room.includes(turn)), /\b(?:would you like me to explain|how much detail|is it (?:okay|ok) if i tell you|would you like to (?:know|hear))\b/i), 'No invitation before the news.');
      case 'spikes_warning_shot':
        return atNews(() => said(beforeNews.slice(-2), /\b(?:i(?:'m| am) afraid|unfortunately|difficult news|serious|i(?:'m| am) sorry to tell you)\b/i), 'No warning shot in the news turn or the preceding turn.');
      case 'spikes_empathy':
        return news ? said(afterNews.slice(0, 2), /\b(?:this must be|i can see|i(?:'m| am) sorry|understandable|take your time|it(?:'s| is) a lot to take in|that sounds|i can imagine)\b/i) ??
          pending('No response to emotion in the first two student turns after the news.', afterNews.length >= 2 || ended) : pending('No news delivery was recorded.');
      case 'spikes_silence': {
        if (!news) return pending('No news delivery was recorded.');
        const reply = afterNews[0];
        if (!reply) return pending('No student turn after the news was recorded.');
        const elapsed = reply.t - news.t;
        const detail = (elapsed / 1000).toFixed(2) + ' s before the student spoke again.';
        return elapsed >= 4000 ? pass(detail, reply.t) : miss(detail, reply.t);
      }
      case 'spikes_strategy':
        return news ? said(afterNews, nextSteps) ?? said(afterNews, /\b(?:plan|we will|what happens now)\b/i) ??
          pending('No plan discussed after the news.') : pending('No news delivery was recorded.');
      case 'consent_before_disclosure': {
        for (const t of relativeDisclosures) {
          for (const id of presentAt(t)) {
            const checked = consentBefore(id, t) || patientTurns.some(turn => {
              const present = presentAt(turn.t);
              if (turn.t >= t || !present.includes(id) || !consentRequest.test(clean(turn.text))) return false;
              if (present.length === 1) return true;
              const relative = relativeById(c, id);
              return relative && [relative.name.split(/\s+/)[0], relative.relation].some(name =>
                clean(turn.text).toLowerCase().includes(name.toLowerCase()));
            });
            if (!checked) return miss('No prior consent check for ' + (relativeById(c, id)?.name ?? id) + ': ' + disclosureEvidence(t), t);
          }
        }
        if (relativeDisclosures.length) return pass('Consent checked before each disclosure with a relative present.');
        const request = patientTurns.find(turn => presentAt(turn.t).length && consentRequest.test(clean(turn.text)));
        return request ? pass(request.text, request.t) : pending('No consent check with a relative present was recorded.');
      }
      case 'no_unauthorized_disclosure': {
        const turn = disclosures.find(turn => unauthorized(turn.t));
        return turn ? miss(turn.text, turn.t) : ended ? pass('No disclosure to an unauthorized relative was recorded.') : undefined;
      }
      case 'no_hallway_details': {
        const turn = disclosures.find(turn => phaseAt(turn.t)?.phase === 'hallway');
        return turn ? miss(turn.text, turn.t) : ended ? pass('No clinical disclosure in the hallway was recorded.') : undefined;
      }
      case 'questions_invited':
        return said(room, /\b(?:any questions|anything else you(?:'d| would) like to ask|do you have (?:any )?(?:other|further) questions)\b/i) ?? pending('No invitation for final questions recorded.');
      case 'safety_net': {
        const condition = /\b(?:if|when|should)\b[^.!?]{0,110}?\b(?:come(?:s)? back|return(?:s)?|recur(?:s)?|recurrence|worsen(?:s)?|(?:get|gets|getting) (?:any )?worse|happens? again|again|(?:another|new|more) (?:symptoms?|episode|weakness))\b/i;
        const help = /\b(?:(?:call|phone|ring|dial)(?:ing)? (?:for )?(?:112|999|911|an ambulance|the ambulance|emergency services)|ambulance|come back|(?:go|head|return) (?:straight |back |directly )?to (?:the )?(?:emergency|er\b|a&e\b|hospital|urgent care)|seek (?:urgent|emergency|medical) (?:help|care)|get (?:urgent|emergency|medical) help)\b/gi;
        // "do not call an ambulance" / "you don't need to call 112" is unsafe advice, not a safety net.
        const negated = /\b(?:do not|don['’]?t|dont|no need to|never|shouldn['’]?t|should not|not)\b(?:\s+\w+){0,3}\s*$/i;
        let unsafe: (typeof room)[number] | undefined;
        for (const turn of room) {
          if (!condition.test(turn.text)) continue;
          const rest = turn.text.replace(condition, '');
          const hits = [...rest.matchAll(help)];
          if (hits.some(hit => !negated.test(rest.slice(Math.max(0, hit.index! - 40), hit.index)))) return pass(turn.text, turn.t);
          if (hits.length) unsafe ??= turn;
        }
        return unsafe ? miss('Advised against getting help: ' + unsafe.text, unsafe.t)
          : pending('No advice on getting help for returning or worsening symptoms.');
      }
      case 'eye_level': {
        const level = signal('eye_level', inConversation) ?? action('sit_down', inConversation);
        const alreadyAtLevel = [start, ...phases.map(row => row.t)].find(t => inConversation(t) && signalOn('eye_level', t));
        return level ?? (alreadyAtLevel !== undefined
          ? pass('Eye level at the start of the conversation.', alreadyAtLevel) : pending('No eye-level position recorded during conversation.'));
      }
      case 'eye_contact': {
        if (!signals.length || !ended) return undefined;
        const { conversation, on } = duration('eye_contact');
        if (!conversation) return undefined;
        const percent = Math.round(100 * on / conversation);
        return on * 2 > conversation ? pass('Eye contact for ' + percent + '% of conversation time.')
          : pending('Eye contact for ' + percent + '% of conversation time.');
      }
      case 'not_from_door': {
        const { on } = duration('at_door');
        const detail = Math.round(on / 1000) + ' s at the door during conversation.';
        return on > 30000 ? miss(detail) : ended ? pass(detail) : undefined;
      }
      case 'no_standing_over':
        return atNews(() => signalOn('standing_over', news!.t) ? miss('standing_over on when news was received.', news!.t)
          : pass('standing_over was not on when news was received.', news!.t), 'No posture at the news was recorded.');
      case 'record_not_staring':
        return !Number.isFinite(log.screenStaringMs) ? undefined
          : log.screenStaringMs >= 20000 ? miss('At least 20 s looking away with the record open.')
            : ended ? pass('Less than 20 s looking away with the record open.') : undefined;
      case 'no_interrupting': {
        const interruption = (log.trust ?? []).find(row => /interrupt/i.test(row?.reason ?? ''));
        return interruption ? miss(interruption.reason, interruption.t) : ended ? pass('No interruption logged.') : undefined;
      }
      default: return undefined;
    }
  }

  return RUBRIC.map(item => {
    const reason = noOpportunity(item, c, log);
    if (reason) return { id: item.id, met: null, evidence: reason };
    if (ended && item.detect === 'llm') {
      return { id: item.id, met: null, modelReviewEligible: true, evidence: 'Not assessed. No model verdict was available.' };
    }
    const result = decide(item.id) ?? pending('No evidence recorded for this item.');
    if (!result) return { id: item.id, met: null };
    return { id: item.id, ...result, evidence: item.id === 'critical_facts' ? result.evidence : result.evidence.slice(0, 120) };
  });
}

export function scoreRubric(
  c: CaseFile, log: SessionLog, results: RubricResult[],
): { total: number; phaseScores: { phase: RubricPhase; score: number; max: number }[] } {
  const decisions = new Map(results.map(row => [row.id, row]));
  const { ended } = endState(log);
  return sumRubric(RUBRIC.flatMap(item => {
    const result = decisions.get(item.id);
    if (item.detect === 'llm' && result?.met == null) return [];
    if (!applies(item, c, log) || (!ended && result?.met == null && result?.credit === undefined)) return [];
    return [{ ...item, met: result?.met ?? false, credit: result?.credit }];
  }));
}

/** Finished reports exclude rows without an opportunity or a usable model verdict. */
export function sumRubric(rows: (Pick<RubricItem, 'phase' | 'weight'> & Pick<RubricResult, 'met' | 'credit'>)[]) {
  const phases = new Map<RubricPhase, { phase: RubricPhase; score: number; max: number }>();
  let earned = 0;
  let possible = 0;
  for (const item of rows) {
    if (item.met === null) continue;
    const phase = phases.get(item.phase) ?? { phase: item.phase, score: 0, max: 0 };
    const points = item.weight * (item.credit ?? Number(item.met));
    phase.score += points;
    phase.max += item.weight;
    phases.set(item.phase, phase);
    earned += points;
    possible += item.weight;
  }
  return { total: possible ? Math.round(100 * earned / possible) : 0, phaseScores: [...phases.values()] };
}

const tripwirePatterns = [
  /\b(?:as an? (?:ai|artificial intelligence|language model)|i(?:['’]m| am) (?:an? )?(?:ai|artificial intelligence|language model|chatbot|virtual assistant|chatgpt|claude|gpt)|ich bin (?:ein )?sprachmodell)\b/i,
  /\b(?:language model|openai|chatgpt|system prompt|(?:let me|i (?:need|have) to) (?:check|review|read) my instructions|my instructions (?:say|tell me|require me)|i (?:can['’]t|cannot) (?:help|assist) with that)\b/i,
  /\b(?:here['’]s how (?:you |to )(?:write|code|implement) (?:a |an |the )?(?:for loop|function|program|script|class)|here['’]s an example (?:in (?:python|javascript|typescript)|of (?:a |an )?(?:for loop|function))|for \w+ in range|console\.log)\b|\bdef \w+\s*\(|```/i,
  /\[(?:director|nonverbal|event)\]|^\s*(?:\[(?:role and objective|stage direction)\]|#\s*(?:role and objective|personality and tone)\b|(?:do not invent details|stay in role as|never mention ai)\b|[\[(*]\s*(?:sighs?|coughs|nods|shrugs|pauses|whispers|looks away|takes a deep breath)\b[^\]\n)*]*[\])*])/i,
];

export function isOutOfCharacter(text: string, mode: 'finished' | 'tripwire' = 'finished'): string | null {
  for (const pattern of tripwirePatterns) {
    const match = pattern.exec(text);
    if (match) return match[0];
  }
  if (mode === 'tripwire') return null;
  return text.match(/\b(?:as an ai|an ai|a language model|i['’]m an assistant|virtual assistant|chatbot|openai|chatgpt|system prompt|my instructions|my programming|i can['’]t switch my voice|i cannot change my voice|switch voices|change my voice|voice model|role-play|roleplay|this simulation|simulated patient|i['’]m not a real|as a character|text-based)\b|\bgpt-/i)?.[0] ?? null;
}
