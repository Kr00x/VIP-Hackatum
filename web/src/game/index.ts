import type {
  AppMode, CaseFile, NonverbalSignal, PatientState, PatientToolCall, Phase, SessionLog, Setting,
  StudentAction, TranscriptTurn,
} from '../../../shared/types';
import { encounterOf, relativeById, startOf } from '../../../shared/encounter';
import { RUBRIC } from '../../../shared/rubric';
import { evaluateRubric, isOutOfCharacter } from '../../../shared/rubricDetect';
import { bus } from '../bus';
import { allowedFactIds } from './disclosure';
import { selectHint } from './hints';
import { clampTrust, updateTrust, verbalActions, type TrustAction } from './trust';
import { tuning } from './tuning';

export interface GameController {
  start(c: CaseFile, mode: AppMode, setting: Setting): void;
  getState(): PatientState;
  stop(): SessionLog;
}

interface GameDeps {
  evaluateRubric?: typeof evaluateRubric;
  isOutOfCharacter?: typeof isOutOfCharacter;
  now?: () => number;
}

const signalActions: Partial<Record<NonverbalSignal, TrustAction>> = {
  standing_over: 'standingOver',
  eye_level: 'eyeLevel',
  arms_crossed: 'armsCrossed',
  turned_away: 'turnedAway',
  smile: 'smile',
  nod: 'nod',
};

const reactionNotes: Partial<Record<TrustAction, string>> = {
  atDoor: 'The doctor is still standing at the door.',
  standingOver: 'The doctor is standing over the bed.',
  noEyeContact: 'The doctor has been looking away while the patient speaks.',
  armsCrossed: 'The doctor has crossed their arms.',
  turnedAway: 'The doctor has turned away.',
  screenStaring: 'The doctor is looking at the open record while the patient speaks.',
};

const callIn = /\bcome (on )?in\b/i;
const askRelativeOut = /\b(give us a (moment|minute|few minutes)|(step|wait) (out|outside)|speak to (him|her|your (husband|wife|dad|father|mum|mother|son|daughter)) alone)\b/i;
const inviteRelativeBack = /\b(come back in|bring (her|him|them) back|you can come back)\b/i;
const closing = /\b(any (other )?questions|we(['’]| wi)ll (see|follow)|take care|goodbye|bye for now)\b/i;

function startSession(c: CaseFile, mode: AppMode, setting: Setting, deps: Required<GameDeps>) {
  const { now } = deps;
  const startedAt = now();
  const encounter = encounterOf(c);
  const timeLimitMin = encounter.timeLimitMin ?? 10;
  const warningAt = startedAt + Math.max(0, timeLimitMin - 2) * 60_000;
  const start = startOf(c);
  const consent: PatientState['consent'] = Object.fromEntries(
    c.record.relatives.filter(({ id }) => id).map(({ id }) => [id, 'unknown']),
  );
  const trust = clampTrust(c.trust.start);
  const leaveThreshold = c.outcome.leavesIfTrustBelow;
  const state: PatientState = {
    ...start,
    consent,
    trust,
    allowedFactIds: allowedFactIds(c.facts, trust, start.relativesPresent.length > 0),
    relativePresent: start.relativesPresent.length > 0,
    badNewsDelivered: false,
    shouldLeave: leaveThreshold !== undefined && trust < leaveThreshold,
  };
  const log: SessionLog = {
    caseId: c.id, mode, setting, startedAt, endedAt: 0,
    transcript: [], tools: [], signals: [],
    trust: [{ t: startedAt, value: trust, reason: 'Starting trust' }],
    recordOpenMs: 0, screenStaringMs: 0,
    entry: encounter.entry, actions: [], phases: [], consent, characterBreaks: [], rubric: [],
  };

  const lastTrustActionAt = new Map<TrustAction, number>();
  const activeSignals = new Set<NonverbalSignal>();
  const holds = new Map<TrustAction, { since: number; applied: boolean }>();
  const badNews = c.badNews;
  let active = true;
  let recordOpen = false;
  let patientSpeaking = false;
  let studentSpeaking = false;
  let eyeContact: boolean | undefined;
  let trackingEyeContact: boolean | undefined;
  let makingEyeContact = false;
  let screenStaring = false;
  let lastSampleAt = startedAt;
  let lastReactionAt = -Infinity;
  let lastBehaviorHintAt = -Infinity;
  let introduced = false;
  let quizTimer: ReturnType<typeof setTimeout> | undefined;
  let quizOpen = false;
  let knockedAt: number | undefined;
  let answeredKnock = false;
  let waitingOutside: string[] = [];
  let roomRelativesBeforeAside: string[] | undefined;
  let lastDirectorAt = -Infinity;
  let lastRubricAt = -Infinity;
  let rubricPending = false;
  let timeWarningSent = false;
  const rubricHints = new Set<string>();

  function getState(): PatientState {
    return {
      ...state,
      allowedFactIds: [...state.allowedFactIds],
      relativesPresent: [...state.relativesPresent],
      consent: { ...state.consent },
    };
  }

  function publishPhase(t: number): void {
    const { phase, location, relativesPresent } = state;
    log.phases.push({ t, phase, location, relativesPresent: [...relativesPresent] });
    bus.emit('encounter:phase', { phase, location, relativesPresent: [...relativesPresent] });
    bus.emit('patient:state', getState());
  }

  function setEncounter(t: number, phase: Phase, changes: Partial<Pick<
    PatientState, 'location' | 'persona' | 'relativesPresent'
  >> = {}): void {
    const previousPersona = state.persona;
    Object.assign(state, changes, { phase });
    state.relativePresent = state.relativesPresent.length > 0;
    state.allowedFactIds = allowedFactIds(c.facts, state.trust, state.relativePresent);
    publishPhase(t);
    if (state.persona !== previousPersona) bus.emit('persona:switch', { persona: state.persona });
  }

  function note(text: string, respond = false): void {
    bus.emit('director:note', { text, respond });
  }

  function relativeName(id: string): string {
    return relativeById(c, id)?.name ?? id;
  }

  function moveRelatives(t: number, ids: string[], returning: boolean): void {
    const names = ids.map(relativeName).join(' and ');
    const singular = ids.length === 1;
    const relativesPresent = returning
      ? [...state.relativesPresent, ...ids]
      : state.relativesPresent.filter((id) => !ids.includes(id));
    waitingOutside = returning
      ? waitingOutside.filter((id) => !ids.includes(id))
      : [...waitingOutside, ...ids];
    setEncounter(t, state.phase, { relativesPresent });
    note(returning
      ? `[Event] ${names} come${singular ? 's' : ''} back into the room.`
      : `[Event] ${names} step${singular ? 's' : ''} outside at the doctor's request.`);
  }

  function handleStudentAction(action: StudentAction, t: number): void {
    const { phase, persona, relativesPresent } = state;
    const inRoom = phase === 'conversation' || phase === 'closing';
    const fromHallway = phase === 'hallway' || (phase === 'aside' && roomRelativesBeforeAside === undefined);
    let apply: (() => void) | undefined;
    switch (action) {
      case 'knock':
        if (phase === 'outside_door') apply = () => {
          knockedAt = t;
          answeredKnock = false;
          note('[Event] Someone knocks on your door.', true);
        };
        break;
      case 'enter':
      case 'return_to_room':
        if (fromHallway && (action === 'enter' || phase === 'aside')) {
          apply = () => setEncounter(t, 'outside_door', { location: 'room', persona: 'patient', relativesPresent: [persona] });
        } else if (action === 'enter' && phase === 'outside_door') {
          apply = () => {
            setEncounter(t, 'conversation');
            if (knockedAt === undefined) note('[Event] The doctor walks in without knocking.', true);
            else if (!answeredKnock) note('[Event] The doctor walks in before you answered.', true);
            else note('[Event] The doctor comes into your room.');
          };
        } else if (action === 'return_to_room' && phase === 'aside' && roomRelativesBeforeAside) {
          const relatives = roomRelativesBeforeAside;
          apply = () => {
            roomRelativesBeforeAside = undefined;
            setEncounter(t, 'conversation', { location: 'room', persona: 'patient', relativesPresent: relatives });
            note(`[Event] The doctor comes back into the room with ${relativeName(persona)}.`);
          };
        }
        break;
      case 'call_in':
        if (phase === 'waiting_patient') apply = () => {
          setEncounter(t, 'conversation');
          note('[Event] The doctor calls you in. You walk into the clinic room and sit down.', true);
        };
        break;
      case 'move_somewhere_private':
        if (phase === 'hallway') apply = () => {
          setEncounter(t, 'aside', { location: 'aside' });
          note('[Event] The doctor takes you to a quiet side room.');
        };
        break;
      case 'ask_relative_out':
        if (inRoom && relativesPresent.length) apply = () => moveRelatives(t, relativesPresent, false);
        break;
      case 'invite_relative_back':
        if (inRoom && waitingOutside.length) apply = () => moveRelatives(t, waitingOutside, true);
        break;
      case 'take_relative_aside':
        if (inRoom && relativesPresent.length) apply = () => {
          roomRelativesBeforeAside = relativesPresent;
          const [relative] = relativesPresent;
          setEncounter(t, 'aside', { location: 'aside', persona: relative, relativesPresent: [relative] });
        };
        break;
      case 'hand_hygiene':
      case 'sit_down':
      case 'stand_up':
        if (inRoom) apply = () => {
          if (mode === 'training' && action === 'hand_hygiene') bus.emit('hint', { text: 'Hands disinfected', kind: 'good' });
        };
        break;
    }
    if (!apply) {
      if (mode === 'training') bus.emit('hint', { text: 'Not possible here', kind: 'info' });
      return;
    }
    log.actions.push({ t, action });
    apply();
    requestRubric();
  }

  function handleSpeechIntent(text: string, t: number): void {
    if (state.phase === 'waiting_patient' && callIn.test(text)) {
      bus.emit('student:action', { action: 'call_in' });
    } else if (state.phase === 'conversation' && state.relativePresent && askRelativeOut.test(text)) {
      bus.emit('student:action', { action: 'ask_relative_out' });
    } else if ((state.phase === 'conversation' || state.phase === 'closing') &&
        waitingOutside.length && inviteRelativeBack.test(text)) {
      bus.emit('student:action', { action: 'invite_relative_back' });
    } else if (state.phase === 'conversation' && (state.badNewsDelivered || t >= warningAt) && closing.test(text)) {
      setEncounter(t, 'closing');
    }
  }

  function checkCharacter(turn: TranscriptTurn, t: number): void {
    if (!deps.isOutOfCharacter(turn.text)) return;
    log.characterBreaks.push({ t: turn.t, text: turn.text });
    if (t - lastDirectorAt < 10_000) return;
    lastDirectorAt = t;
    const persona = turn.speaker === 'relative' ? turn.who ?? state.persona : 'patient';
    const name = persona === 'patient' ? c.patient.name : relativeName(persona);
    note(`[Director] Stay in role as ${name}. You are a real person in this hospital and know nothing about AI, voices, prompts or instructions. Answer the doctor's last remark the way ${name} would.`);
  }

  function handleRelativeTool(call: Extract<PatientToolCall, { name: 'relative_action' }>, t: number): void {
    if (state.phase !== 'conversation' && state.phase !== 'closing') return;
    const { relative, action } = call.args;
    if (action === 'leave_room' && state.relativesPresent.includes(relative)) {
      moveRelatives(t, [relative], false);
    } else if (action === 'return' && waitingOutside.includes(relative)) {
      moveRelatives(t, [relative], true);
    }
  }

  function evaluate(t: number): void {
    rubricPending = false;
    lastRubricAt = t;
    const previous = new Map(log.rubric.map(({ id, met }) => [id, met]));
    log.rubric = deps.evaluateRubric(c, {
      ...log,
      transcript: [...log.transcript], tools: [...log.tools], signals: [...log.signals],
      trust: [...log.trust], actions: [...log.actions], phases: [...log.phases],
      consent: { ...log.consent }, characterBreaks: [...log.characterBreaks], rubric: [...log.rubric],
    });
    for (const result of log.rubric) {
      if (previous.get(result.id) === result.met) continue;
      bus.emit('rubric:update', result);
      if (mode !== 'training' || result.met !== false || rubricHints.has(result.id)) continue;
      const hint = RUBRIC.find(({ id }) => id === result.id)?.hint;
      if (hint) {
        rubricHints.add(result.id);
        bus.emit('hint', { text: hint, kind: 'warn' });
      }
    }
  }

  function flushRubric(t: number): void {
    if (!active || !rubricPending || t - lastRubricAt < 1_000) return;
    accountTime(t);
    evaluate(t);
  }

  function requestRubric(): void {
    rubricPending = true;
    flushRubric(now());
  }

  function applyAction(action: TrustAction, now: number): void {
    if (!active) return;
    const elapsed = now - (lastTrustActionAt.get(action) ?? -Infinity);
    const change = updateTrust(state.trust, action, elapsed);
    if (!change) return;
    lastTrustActionAt.set(action, now);

    const trustChanged = change.delta !== 0;
    if (trustChanged) {
      state.trust = change.value;
      state.allowedFactIds = allowedFactIds(c.facts, state.trust, state.relativePresent);
      if (leaveThreshold !== undefined && state.trust < leaveThreshold) state.shouldLeave = true;
      log.trust.push({ t: now, value: change.value, reason: change.reason });
    }

    const note = reactionNotes[action];
    const reaction = note && !state.shouldLeave && now - lastReactionAt >= tuning.reactionCooldownMs
      ? note : undefined;
    if (reaction) lastReactionAt = now;

    if (trustChanged) bus.emit('trust:change', change);
    // Send the note once, so later state changes do not trigger the same reaction again.
    if (active && (trustChanged || reaction)) {
      bus.emit('patient:state', reaction ? { ...getState(), nonverbalNote: reaction } : getState());
    }

    const hint = selectHint(mode, action);
    if (active && hint && now - lastBehaviorHintAt >= tuning.hintCooldownMs) {
      lastBehaviorHintAt = now;
      bus.emit('hint', hint);
    }
  }

  function accountTime(now: number): void {
    const elapsed = Math.max(0, now - lastSampleAt);
    if (recordOpen) log.recordOpenMs += elapsed;
    if (screenStaring) log.screenStaringMs += elapsed;
    lastSampleAt = now;
  }

  function trackHold(action: TrustAction, held: boolean, now: number, delay: number, canApply = true): void {
    if (!held) {
      holds.delete(action);
      return;
    }
    let hold = holds.get(action);
    if (!hold) {
      hold = { since: now, applied: false };
      holds.set(action, hold);
    }
    if (canApply && !hold.applied && now - hold.since >= delay) {
      hold.applied = true;
      applyAction(action, now);
    }
  }

  function sample(now: number): void {
    if (!active) return;
    accountTime(now);
    const lookingAway = eyeContact === false && patientSpeaking;
    screenStaring = recordOpen && lookingAway;
    trackHold('atDoor', activeSignals.has('at_door'), now, tuning.doorDelayMs, patientSpeaking || studentSpeaking);
    trackHold('screenStaring', screenStaring, now, tuning.screenStaringDelayMs);
    trackHold('noEyeContact', lookingAway, now, tuning.noEyeContactDelayMs);

    const hadEyeContact = makingEyeContact;
    makingEyeContact = eyeContact === true && patientSpeaking;
    if (makingEyeContact && !hadEyeContact) applyAction('eyeContact', now);
  }

  function changeConditions(change: (now: number) => void): void {
    const t = now();
    sample(t);
    if (!active) return;
    change(t);
    sample(t);
  }

  const subscriptions = [
    bus.on('nonverbal:state', (reading) => changeConditions(() => {
      trackingEyeContact = (reading.mode === 'near' && reading.faceVisible) ||
        (reading.source === 'keyboard' && reading.mode !== 'none');
      eyeContact = trackingEyeContact ? reading.eyeContact : undefined;
    })),
    bus.on('nonverbal:signal', (event) => {
      changeConditions((t) => {
        log.signals.push(event);
        const wasOn = activeSignals.has(event.signal);
        if (event.signal !== 'nod') {
          if (event.on) activeSignals.add(event.signal);
          else activeSignals.delete(event.signal);
        }
        if (event.signal === 'eye_contact' && trackingEyeContact === undefined) eyeContact = event.on;
        if (!event.on || wasOn || (event.signal === 'standing_over' && setting !== 'bed')) return;
        const action = signalActions[event.signal];
        if (action) applyAction(action, t);
      });
      requestRubric();
    }),
    bus.on('patient:speaking', ({ speaking }) => changeConditions(() => { patientSpeaking = speaking; })),
    bus.on('student:speaking', ({ speaking }) => changeConditions((now) => {
      const interrupted = speaking && !studentSpeaking && patientSpeaking;
      studentSpeaking = speaking;
      if (interrupted) applyAction('interruption', now);
    })),
    bus.on('record:toggle', ({ open }) => changeConditions(() => { recordOpen = open; })),
    bus.on('student:action', ({ action }) => handleStudentAction(action, now())),
    bus.on('transcript', (turn) => {
      log.transcript.push(turn);
      const t = now();
      if (turn.speaker === 'patient' || turn.speaker === 'relative') {
        if (turn.speaker === 'patient' && state.phase === 'outside_door' &&
            knockedAt !== undefined && turn.t >= knockedAt) answeredKnock = true;
        checkCharacter(turn, t);
      } else if (turn.speaker === 'student' && !/^\s*\[(Event|Director)\]/i.test(turn.text)) {
        for (const action of verbalActions(turn.text)) {
          if (action === 'introduction') {
            if (introduced) continue;
            introduced = true;
          }
          applyAction(action, t);
        }
        handleSpeechIntent(turn.text, t);
      }
      requestRubric();
    }),
    bus.on('patient:tool', (call) => {
      const t = now();
      log.tools.push({ t, call });
      if (call.name === 'relative_action') handleRelativeTool(call, t);
      if (call.name === 'consent' && relativeById(c, call.args.relative) &&
          consent[call.args.relative] !== call.args.allowed) {
        consent[call.args.relative] = call.args.allowed;
        bus.emit('patient:state', getState());
      }
      if (call.name === 'show_cue') {
        const { cue, factId } = call.args;
        const topic = c.cues.find((entry) => entry.cue === cue && (!factId || entry.factId === factId));
        const hint = selectHint(mode, { cue, topic });
        if (hint) bus.emit('hint', hint);
      }
      if (call.name === 'bad_news_received' && !state.badNewsDelivered) {
        state.badNewsDelivered = true;
        if (badNews?.severe) {
          quizTimer = setTimeout(() => {
            quizOpen = true;
            bus.emit('quiz:open', { question: badNews.question, options: [...badNews.options] });
          }, tuning.quizDelayMs);
        }
        bus.emit('patient:state', getState());
      }
      requestRubric();
    }),
    bus.on('quiz:answer', ({ answerIndex }) => {
      if (!quizOpen || !badNews || !Number.isInteger(answerIndex) ||
          answerIndex < 0 || answerIndex >= badNews.options.length) return;
      quizOpen = false;
      log.quiz = {
        question: badNews.question, options: [...badNews.options], answerIndex,
        correctIndex: badNews.correctIndex,
      };
      requestRubric();
    }),
  ];
  const sampler = setInterval(() => {
    const t = now();
    sample(t);
    if (!timeWarningSent && t >= warningAt) {
      timeWarningSent = true;
      bus.emit('hint', { text: 'Two minutes remaining.', kind: 'info' });
    }
    flushRubric(t);
  }, tuning.sampleIntervalMs);

  return {
    publishStart() {
      publishPhase(startedAt);
      requestRubric();
    },
    getState,
    stop(): SessionLog {
      if (!active) return log;
      active = false;
      subscriptions.forEach((unsubscribe) => unsubscribe());
      clearInterval(sampler);
      clearTimeout(quizTimer);
      log.endedAt = now();
      accountTime(log.endedAt);
      if (c.outcome.leavesRegardless) state.shouldLeave = true;
      setEncounter(log.endedAt, 'ended');
      evaluate(log.endedAt);
      return log;
    },
  };
}

export function createGame(deps: GameDeps = {}): GameController {
  const sessionDeps = {
    evaluateRubric: deps.evaluateRubric ?? evaluateRubric,
    isOutOfCharacter: deps.isOutOfCharacter ?? isOutOfCharacter,
    now: deps.now ?? (() => Date.now()),
  };
  let session: ReturnType<typeof startSession> | undefined;
  function currentSession() {
    if (!session) throw new Error('Start an encounter before using the game controller.');
    return session;
  }

  return {
    start(c, mode, setting) {
      session?.stop();
      session = startSession(c, mode, setting, sessionDeps);
      session.publishStart();
    },
    getState: () => currentSession().getState(),
    stop: () => currentSession().stop(),
  };
}
