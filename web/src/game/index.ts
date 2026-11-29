import type {
  AppEvents, AppMode, CaseFile, NonverbalSignal, PatientState, PatientToolCall, Phase, SessionLog, Setting,
  StudentAction, TranscriptTurn,
} from '../../../shared/types';
import { encounterOf, relativeById, startOf } from '../../../shared/encounter';
import { RUBRIC } from '../../../shared/rubric';
import { evaluateRubric, isOutOfCharacter } from '../../../shared/rubricDetect';
import { KEEP_ITEMS, liveChecklist } from '../../../shared/liveChecklist';
import { bus } from '../bus';
import { allowedFactIds, recordProbes } from './disclosure';
import { probeCandidates } from '../../../shared/disclosure';
import { selectHint } from './hints';
import { clampTrust, spokenInterruption, updateTrust, verbalActions, type TrustAction } from './trust';
import { tuning } from './tuning';

/** The freeze-frame multiple-choice pop-up after severe bad news. Off: it broke the flow of the conversation. */
const ENABLE_QUIZ = false;
const BAD_NEWS_REACTION_REPLIES = 3;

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
const askRelativeOut = /\b(give us (?:a (?:moment|minute)|(?:a )?few minutes)|(?:step|wait|waiting) (?:outside|in the (?:hallway|corridor))|step out|could we have (?:a moment|a minute) alone|leave us for (?:a moment|a minute|a few minutes))\b/;
const speakAlone = /\b(?:speak|talk) (?:to|with) (.+?) alone\b/;
const directInvitation = /^(?:(?:please|you can|could you|would you)\s+)?(?:come (?:back |on )?in\b|come back[\s,]*$|join us\b)|^would you like to join us\b/;
const bringInside = /^(?:(?:please|could you|can you|would you)\s+)?bring (.+?) (?:back in|in|back)\s*(?:now|please)?\s*$/;
const closing = /\b(any (other )?questions|we(['’]| wi)ll (see|follow)|take care|goodbye|bye for now)\b/i;

function withPatient(phase: Phase): boolean {
  return phase === 'conversation' || phase === 'closing';
}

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
  const withdrawalThreshold = c.outcome.withdrawsIfTrustBelow;
  const memories = new Map<string, { probes: Record<string, number>; revealedFactIds: string[] }>();
  function memory(persona: string) {
    let value = memories.get(persona);
    if (!value) {
      value = { probes: Object.create(null), revealedFactIds: [] };
      memories.set(persona, value);
    }
    return value;
  }
  const state: PatientState = {
    ...start,
    consent,
    trust,
    allowedFactIds: allowedFactIds(c.facts, trust, start.relativesPresent.length > 0),
    ...memory(start.persona),
    relativePresent: start.relativesPresent.length > 0,
    badNewsDelivered: false,
    withdrawn: false,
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
  let badNewsRepliesRemaining = 0;
  let active = true;
  let recordOpen = false;
  let patientSpeaking = false;
  let studentSpeaking = false;
  let eyeContact: boolean | undefined;
  let trackingEyeContact: boolean | undefined;
  let keyboardSource = false;
  let keyboardGazeChanged = false;
  let keyboardPostureChanged = false;
  const gestureAwards = new Map<TrustAction, number>();
  let makingEyeContact = false;
  let eyeContactAwards = 0;
  let speechStartedAt = 0;
  let screenStaring = false;
  let lastSampleAt = startedAt;
  let lastReactionAt = -Infinity;
  let lastHintAt = -Infinity;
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
  let previousProbes: string[] = [];
  let previousProbePersona = state.persona;
  const rubricHints = new Set<string>();
  const lastMistakeAt = new Map<string, number>();
  let configuration: AppEvents['patient:configuration'] = { scripted: false, disclosure: 'observer' };
  const assessedTurns = new Set<TranscriptTurn>();
  const probedTurns = new Set<TranscriptTurn>();
  const interruptionCandidates = new Map<string, string>();
  let empathyCount = 0;
  const rewardedEmpathy = new Set<string>();
  let muted = false;

  function getState(): PatientState {
    return {
      ...state,
      allowedFactIds: [...state.allowedFactIds],
      revealedFactIds: [...state.revealedFactIds ?? []],
      probes: { ...state.probes },
      relativesPresent: [...state.relativesPresent],
      consent: { ...state.consent },
      ...(state.relativeMoods && { relativeMoods: { ...state.relativeMoods } }),
    };
  }

  function publishPhase(t: number): void {
    const { phase, location, relativesPresent } = state;
    const pose = updateWithdrawal();
    const waiting = waitingOutside.filter((id) => !relativesPresent.includes(id));
    log.phases.push({ t, phase, location, relativesPresent: [...relativesPresent] });
    bus.emit('encounter:phase', { phase, location, relativesPresent: [...relativesPresent], waitingOutside: waiting });
    bus.emit('patient:state', getState());
    if (pose) announceWithdrawal(pose, t);
  }

  function setEncounter(t: number, phase: Phase, changes: Partial<Pick<
    PatientState, 'location' | 'persona' | 'relativesPresent'
  >> = {}): void {
    const previousPersona = state.persona;
    Object.assign(state, changes, { phase });
    Object.assign(state, memory(state.persona));
    state.relativePresent = state.relativesPresent.length > 0;
    state.allowedFactIds = allowedFactIds(c.facts, state.trust, state.relativePresent);
    publishPhase(t);
    if (state.persona !== previousPersona) bus.emit('persona:switch', { persona: state.persona });
  }

  function note(text: string, respond = false): void {
    bus.emit('director:note', { text, respond });
  }

  function emitHint(hint: AppEvents['hint'], t: number, urgent = false): boolean {
    if (!urgent && t - lastHintAt < tuning.hintCooldownMs) return false;
    if (!urgent) lastHintAt = t;
    bus.emit('hint', hint);
    return true;
  }

  function updateWithdrawal(): 'turn_away' | 'face_doctor' | undefined {
    if (!withPatient(state.phase) || withdrawalThreshold === undefined) return;
    if (!state.withdrawn && state.trust < withdrawalThreshold) {
      state.withdrawn = true;
      return 'turn_away';
    }
    if (state.withdrawn && state.trust >= withdrawalThreshold + 12) {
      state.withdrawn = false;
      return 'face_doctor';
    }
  }

  function announceWithdrawal(action: 'turn_away' | 'face_doctor', t: number): void {
    // The tool listener logs this call once. Body actions do not change trust.
    bus.emit('patient:tool', { name: 'body_action', args: { action } });
    if (action === 'turn_away') {
      note('[Director] You feel unheard. Answer very briefly and say you need a break. You stay where you are.');
      if (mode === 'training') emitHint({
        kind: 'warn', text: `${c.patient.name} has shut down. Acknowledge how they feel before going on.`,
      }, t, true);
    } else {
      note('[Director] The doctor is winning you back. Open up a little again.');
    }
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
      ? `[Event] ${names} come${singular ? 's' : ''} into the room at the doctor's invitation.`
      : `[Event] ${names} step${singular ? 's' : ''} outside at the doctor's request.`);
    if (returning && mode === 'training') {
      for (const id of ids) {
        if (relativeById(c, id)?.authorized || consent[id] === 'yes') continue;
        emitHint({ kind: 'warn', text: `${c.patient.name} has not agreed to ${relativeName(id)} being here.` }, t, true);
      }
    }
  }

  function handleStudentAction(action: StudentAction, t: number, relative?: string): void {
    const { phase, persona, relativesPresent } = state;
    const inRoom = withPatient(phase);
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
          apply = () => {
            waitingOutside = [...waitingOutside, ...relativesPresent];
            setEncounter(t, 'outside_door', { location: 'room', persona: 'patient', relativesPresent: [] });
          };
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
            const company = relatives.includes(persona) ? ` with ${relativeName(persona)}` : '';
            note(`[Event] The doctor comes back into the room${company}.`);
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
        if (inRoom && waitingOutside.length) apply = () => moveRelatives(t, relative ? [relative] : waitingOutside, true);
        break;
      case 'take_relative_aside': {
        const companion = relativesPresent[0] ?? waitingOutside[0];
        if (inRoom && companion) apply = () => {
          roomRelativesBeforeAside = relativesPresent;
          setEncounter(t, 'aside', { location: 'aside', persona: companion, relativesPresent: [companion] });
        };
        break;
      }
      case 'hand_hygiene':
      case 'sit_down':
      case 'stand_up':
        if (inRoom) apply = () => {
          if (mode === 'training' && action === 'hand_hygiene') emitHint({ text: 'Hands disinfected', kind: 'good' }, t);
        };
        break;
    }
    if (!apply) {
      if (mode === 'training') emitHint({ text: 'Not possible here', kind: 'info' }, t);
      return;
    }
    log.actions.push({ t, action });
    apply();
    requestRubric();
  }

  function handleSpeechIntent(text: string, t: number): void {
    if (state.phase === 'waiting_patient' && callIn.test(text)) {
      bus.emit('student:action', { action: 'call_in' });
      return;
    }
    if (!withPatient(state.phase)) return;

    const spoken = text.toLowerCase().trim();
    const alone = spoken.match(speakAlone)?.[1];
    const patientName = c.patient.name.toLowerCase();
    const patientAlone = alone && (
      alone === patientName || alone === patientName.split(/\s+/)[0] ||
      /^(?:him|her|the patient|your (?:husband|wife|partner|dad|father|mum|mom|mother|son|daughter))$/.test(alone)
    );
    if (state.relativePresent && (askRelativeOut.test(spoken) || patientAlone)) {
      bus.emit('student:action', { action: 'ask_relative_out' });
      return;
    }
    if (waitingOutside.length) {
      for (const sentence of spoken.split(/[.!?]+/).map((part) => part.trim())) {
        const brought = sentence.match(bringInside)?.[1];
        const named = waitingOutside.find((id) => {
          const name = relativeName(id).toLowerCase();
          return [name, name.split(/\s+/)[0]].some((alias) =>
            brought === alias || ((sentence.startsWith(`${alias},`) || sentence.startsWith(`${alias} `)) &&
              directInvitation.test(sentence.slice(alias.length).replace(/^,?\s*/, ''))),
          );
        });
        if (named) {
          handleStudentAction('invite_relative_back', t, named);
          return;
        }
        if (directInvitation.test(sentence) || (brought && /^(?:him|her|them)$/.test(brought))) {
          bus.emit('student:action', { action: 'invite_relative_back' });
          return;
        }
      }
    }
    if (state.phase === 'conversation' && (state.badNewsDelivered || t >= warningAt) && closing.test(text)) {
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
    if (!withPatient(state.phase)) return;
    const { relative, action } = call.args;
    if (action === 'leave_room' && state.relativesPresent.includes(relative)) {
      moveRelatives(t, [relative], false);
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
      const before = previous.get(result.id);
      if (before !== result.met) bus.emit('rubric:update', result);
      if (mode !== 'training' || result.met !== false || rubricHints.has(result.id)) continue;
      const item = RUBRIC.find(({ id }) => id === result.id);
      if (!item) continue;
      // Training: a broken rule or a missed step is a mistake (red box + beep), not an amber hint.
      rubricHints.add(result.id);
      emitMistake(result.id, `${KEEP_ITEMS.has(item.id) ? 'Rule broken' : 'Missed'}: ${item.label}`, item.hint, t);
    }
    bus.emit('checklist:update', liveChecklist(c, log, log.rubric));
  }

  function emitMistake(key: string, text: string, tip: string | undefined, t: number): void {
    if (!active || mode !== 'training') return;
    if (t - (lastMistakeAt.get(key) ?? -Infinity) < tuning.mistakeCooldownMs) return;
    lastMistakeAt.set(key, t);
    bus.emit('mistake', tip ? { text, tip } : { text });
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

  function applyAction(action: TrustAction, now: number, studentText?: string, observed = false, evidence = studentText): void {
    if (!active) return;
    const elapsed = observed ? Infinity : now - (lastTrustActionAt.get(action) ?? -Infinity);
    const gesture = action === 'eyeLevel' || action === 'nod' || action === 'smile';
    const awards = gestureAwards.get(action) ?? 0;
    if (gesture && awards >= 2) return;
    const change = updateTrust(state.trust, action, elapsed, empathyCount, gesture && awards === 1 ? 2 : 1);
    if (!change) return;
    if (action === 'empathy') {
      const wording = [studentText, evidence].map(text => (text ?? '').toLowerCase().match(/[\p{L}\p{N}]+/gu)?.join(' ') ?? '');
      if (wording.some(words => rewardedEmpathy.has(words))) return;
      for (const words of wording) rewardedEmpathy.add(words);
      empathyCount++;
    }
    if (gesture) gestureAwards.set(action, awards + 1);
    lastTrustActionAt.set(action, now);

    const trustChanged = change.delta !== 0;
    if (trustChanged) {
      state.trust = change.value;
      state.allowedFactIds = allowedFactIds(c.facts, state.trust, state.relativePresent);
      log.trust.push({ t: now, value: change.value, reason: change.reason });
    }

    const pose = updateWithdrawal();
    const reaction = !pose && !state.withdrawn && now - lastReactionAt >= tuning.reactionCooldownMs
      ? reactionNotes[action] : undefined;
    if (reaction) lastReactionAt = now;

    if (trustChanged) bus.emit('trust:change', {
      ...change,
      trigger: studentText !== undefined ? { kind: 'statement', text: studentText }
        : { kind: action === 'interruption' ? 'interruption' : 'nonverbal' },
    });
    // Send the note once, so later state changes do not trigger the same reaction again.
    if (active && (trustChanged || reaction)) {
      bus.emit('patient:state', reaction ? { ...getState(), nonverbalNote: reaction } : getState());
    }
    if (pose) announceWithdrawal(pose, now);

    const hint = selectHint(mode, action);
    if (tuning.trustDeltas[action] < 0) emitMistake(action, change.reason, hint?.text, now);
    else if (active && hint && !pose) emitHint(hint, now);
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

    if (patientSpeaking && eyeContact === true && !makingEyeContact && eyeContactAwards < 3 &&
        now - (lastTrustActionAt.get('eyeContact') ?? -Infinity) >= 30_000) {
      applyAction('eyeContact', now);
      eyeContactAwards++;
    }
    if (eyeContact !== undefined) makingEyeContact = eyeContact;
  }

  function changeConditions(change: (now: number) => void): void {
    const t = now();
    sample(t);
    if (!active) return;
    change(t);
    sample(t);
  }

  const subscriptions = [
    bus.on('patient:configuration', value => { configuration = value; }),
    bus.on('voice:latency', ({ ms }) => { if (Number.isFinite(ms) && ms >= 0) (log.voiceLatencyMs ??= []).push(ms); }),
    bus.on('voice:mute', e => {
      muted = e.muted;
      if (muted) interruptionCandidates.clear();
    }),
    bus.on('nonverbal:state', (reading) => changeConditions(() => {
      keyboardSource = reading.source === 'keyboard';
      if (keyboardSource) {
        keyboardGazeChanged ||= !reading.eyeContact;
        keyboardPostureChanged ||= reading.posture !== (setting === 'desk' ? 'seated' : 'standing');
      }
      trackingEyeContact = (!keyboardSource && reading.mode === 'near' && reading.faceVisible) ||
        (keyboardSource && keyboardGazeChanged && reading.mode !== 'none');
      eyeContact = trackingEyeContact ? reading.eyeContact : undefined;
    })),
    bus.on('nonverbal:signal', (event) => {
      if (keyboardSource && ((event.signal === 'eye_contact' && !keyboardGazeChanged) ||
          (event.signal === 'eye_level' && !keyboardPostureChanged))) return;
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
    bus.on('patient:speaking', ({ speaking }) => changeConditions(t => {
      if (speaking && !patientSpeaking) speechStartedAt = t;
      patientSpeaking = speaking;
    })),
    bus.on('student:speaking', ({ speaking, turnId, patientLine }) => changeConditions(t => {
      const interrupted = speaking && !studentSpeaking && patientSpeaking && t - speechStartedAt >= 1500;
      studentSpeaking = speaking;
      if (interrupted && !muted) interruptionCandidates.set(turnId ?? '', patientLine ?? '');
    })),
    bus.on('record:toggle', ({ open }) => changeConditions(() => { recordOpen = open; })),
    bus.on('student:action', ({ action }) => handleStudentAction(action, now())),
    bus.on('patient:character-break', (entry) => {
      log.characterBreaks.push(entry);
      requestRubric();
    }),
    bus.on('transcript', (turn) => {
      log.transcript.push(turn);
      if (turn.interrupted) return;
      const t = now();
      if (turn.speaker === 'patient' || turn.speaker === 'relative') {
        if (turn.speaker === 'patient' && state.phase === 'outside_door' &&
            knockedAt !== undefined && turn.t >= knockedAt) answeredKnock = true;
        checkCharacter(turn, t);
        if (turn.speaker === 'patient' && badNewsRepliesRemaining > 0) {
          badNewsRepliesRemaining--;
          if (badNewsRepliesRemaining === 0) {
            state.recentBadNews = false;
            bus.emit('patient:state', getState());
          }
        }
      } else if (turn.speaker === 'student' && !/^\s*\[(Event|Director)\]/i.test(turn.text)) {
        const echo = interruptionCandidates.get(turn.turnId ?? '');
        if (echo !== undefined) {
          interruptionCandidates.delete(turn.turnId ?? '');
          if (!muted && spokenInterruption(turn.text, echo)) {
            const before = state.trust;
            applyAction('interruption', t);
            if (state.trust !== before) assessedTurns.add(turn);
          }
        }
        if (configuration.scripted || configuration.disclosure === 'keywords') {
          previousProbes = recordProbes(c, memory(state.persona).probes, turn.text,
            previousProbePersona === state.persona ? previousProbes : []);
          previousProbePersona = state.persona;
          if (previousProbes.length) {
            if (mode === 'training') bus.emit('logic:question', { text: turn.text });
            bus.emit('patient:state', getState());
          }
        }
        for (const action of verbalActions(turn.text, configuration.scripted)) {
          if (assessedTurns.has(turn)) break;
          if (action === 'introduction') {
            if (introduced) continue;
            introduced = true;
          }
          applyAction(action, t, turn.text);
          assessedTurns.add(turn);
          break;
        }
        handleSpeechIntent(turn.text, t);
      }
      requestRubric();
    }),
    bus.on('patient:tool', (call) => {
      const t = now();
      if (call.name === 'student_tone' || call.name === 'student_probe') {
        const turn = [...log.transcript].reverse().find(turn => turn.speaker === 'student' &&
          (call.turnId === undefined || turn.turnId === call.turnId));
        if (!turn) return;
        if (call.name === 'student_tone') {
          if (assessedTurns.has(turn) || !call.args.evidence.trim() || !turn.text.includes(call.args.evidence)) return;
          assessedTurns.add(turn);
          applyAction(call.args.tone === 'empathic' ? 'empathy' : 'dismissive', t, turn.text, true, call.args.evidence);
        } else {
          if (configuration.scripted || configuration.disclosure !== 'observer' || probedTurns.has(turn)) return;
          probedTurns.add(turn);
          const persona = call.speaker ?? state.persona;
          const { probes, revealedFactIds } = memory(persona);
          if (new Set(call.args.factIds).size > 2) return;
          const matching = probeCandidates(c, { ...state, revealedFactIds }, persona).filter(f => call.args.factIds.includes(f.id));
          if (!matching.length) return;
          for (const f of matching) probes[f.id] = (probes[f.id] ?? 0) + (call.args.pressed ? 2 : 1);
          if (mode === 'training') bus.emit('logic:question', { text: turn.text });
          bus.emit('patient:state', getState());
        }
      }
      if (call.name === 'reveal_fact' && state.allowedFactIds.includes(call.args.factId)) {
        const known = memory(call.speaker ?? state.persona).revealedFactIds;
        if (!known.includes(call.args.factId)) {
          known.push(call.args.factId);
          bus.emit('patient:state', getState());
        }
      }
      const delivery = call.name === 'bad_news_received' && call.turnId ? log.transcript.find(turn => turn.turnId === call.turnId) : undefined;
      log.tools.push({ t: delivery?.t ?? t, call });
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
        if (hint) emitHint(hint, t);
      }
      if (call.name === 'set_mood') {
        const { mood } = call.args;
        const speaker = 'speaker' in call && typeof call.speaker === 'string' ? call.speaker : state.persona;
        if (speaker === 'patient' && state.mood !== mood) {
          state.mood = mood;
          bus.emit('patient:state', getState());
        } else if (relativeById(c, speaker) && state.relativeMoods?.[speaker] !== mood) {
          state.relativeMoods = { ...state.relativeMoods, [speaker]: mood };
          bus.emit('patient:state', getState());
        }
      }
      if (call.name === 'bad_news_received' && state.persona === 'patient' && !state.badNewsDelivered) {
        state.badNewsDelivered = true;
        state.mood = call.args.reaction === 'anger' ? 'angry' : 'sad';
        if (badNews?.severe) {
          state.recentBadNews = true;
          badNewsRepliesRemaining = BAD_NEWS_REACTION_REPLIES;
        }
        // Freeze-frame quiz disabled (user test: the pop-up interrupts the conversation). Set ENABLE_QUIZ to bring it back.
        if (ENABLE_QUIZ && badNews?.severe) {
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
      timeWarningSent = emitHint({ text: 'Two minutes remaining.', kind: 'info' }, t);
    }
    flushRubric(t);
  }, tuning.sampleIntervalMs);

  return {
    publishStart() {
      if (mode === 'training') bus.emit('logic:start', { caseFile: c, state: getState() });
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
