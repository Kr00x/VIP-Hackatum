import type {
  AppMode, CaseFile, NonverbalSignal, PatientState, SessionLog, Setting,
} from '../../../shared/types';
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

function startSession(c: CaseFile, mode: AppMode, setting: Setting) {
  const startedAt = Date.now();
  const trust = clampTrust(c.trust.start);
  const leaveThreshold = c.outcome.leavesIfTrustBelow;
  const state: PatientState = {
    trust,
    allowedFactIds: allowedFactIds(c.facts, trust, false),
    relativePresent: false,
    badNewsDelivered: false,
    shouldLeave: leaveThreshold !== undefined && trust < leaveThreshold,
  };
  const log: SessionLog = {
    caseId: c.id, mode, setting, startedAt, endedAt: startedAt,
    transcript: [], tools: [], signals: [],
    trust: [{ t: startedAt, value: trust, reason: 'Starting trust' }],
    recordOpenMs: 0, screenStaringMs: 0,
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

  function getState(): PatientState {
    return { ...state, allowedFactIds: [...state.allowedFactIds] };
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
    const now = Date.now();
    sample(now);
    if (!active) return;
    change(now);
    sample(now);
  }

  const subscriptions = [
    bus.on('nonverbal:state', (reading) => changeConditions(() => {
      trackingEyeContact = (reading.mode === 'near' && reading.faceVisible) ||
        (reading.source === 'keyboard' && reading.mode !== 'none');
      eyeContact = trackingEyeContact ? reading.eyeContact : undefined;
    })),
    bus.on('nonverbal:signal', (event) => changeConditions((now) => {
      log.signals.push(event);
      const wasOn = activeSignals.has(event.signal);
      if (event.signal !== 'nod') {
        if (event.on) activeSignals.add(event.signal);
        else activeSignals.delete(event.signal);
      }
      if (event.signal === 'eye_contact' && trackingEyeContact === undefined) {
        eyeContact = event.on;
      }
      if (!event.on || wasOn || (event.signal === 'standing_over' && setting !== 'bed')) return;
      const action = signalActions[event.signal];
      if (action) applyAction(action, now);
    })),
    bus.on('patient:speaking', ({ speaking }) => changeConditions(() => { patientSpeaking = speaking; })),
    bus.on('student:speaking', ({ speaking }) => changeConditions((now) => {
      const interrupted = speaking && !studentSpeaking && patientSpeaking;
      studentSpeaking = speaking;
      if (interrupted) applyAction('interruption', now);
    })),
    bus.on('record:toggle', ({ open }) => changeConditions(() => { recordOpen = open; })),
    bus.on('transcript', (turn) => {
      log.transcript.push(turn);
      if (turn.speaker !== 'student') return;
      const now = Date.now();
      for (const action of verbalActions(turn.text)) {
        if (action === 'introduction') {
          if (introduced) continue;
          introduced = true;
        }
        applyAction(action, now);
      }
    }),
    bus.on('patient:tool', (call) => {
      log.tools.push({ t: Date.now(), call });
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
    }),
    bus.on('quiz:answer', ({ answerIndex }) => {
      if (!quizOpen || !badNews || !Number.isInteger(answerIndex) ||
          answerIndex < 0 || answerIndex >= badNews.options.length) return;
      quizOpen = false;
      log.quiz = {
        question: badNews.question, options: [...badNews.options], answerIndex,
        correctIndex: badNews.correctIndex,
      };
    }),
  ];
  const sampler = setInterval(() => sample(Date.now()), tuning.sampleIntervalMs);

  return {
    getState,
    stop(): SessionLog {
      if (!active) return log;
      active = false;
      subscriptions.forEach((unsubscribe) => unsubscribe());
      clearInterval(sampler);
      clearTimeout(quizTimer);
      log.endedAt = Date.now();
      accountTime(log.endedAt);
      if (c.outcome.leavesRegardless && !state.shouldLeave) {
        state.shouldLeave = true;
        bus.emit('patient:state', getState());
      }
      return log;
    },
  };
}

export function createGame(): GameController {
  let session: ReturnType<typeof startSession> | undefined;
  function currentSession() {
    if (!session) throw new Error('Start an encounter before using the game controller.');
    return session;
  }

  return {
    start(c, mode, setting) {
      session?.stop();
      session = startSession(c, mode, setting);
      bus.emit('patient:state', session.getState());
    },
    getState: () => currentSession().getState(),
    stop: () => currentSession().stop(),
  };
}
