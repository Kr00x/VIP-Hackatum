import type { AppEvents, AppMode, CaseCue, CueType } from '../../../shared/types';
import type { TrustAction } from './trust';

type Hint = AppEvents['hint'];

const behaviorHints: Partial<Record<TrustAction, Hint>> = {
  atDoor: { kind: 'warn', text: 'You are still at the door. Step closer to the patient.' },
  standingOver: { kind: 'warn', text: 'Try sitting so you and the patient are at eye level.' },
  eyeLevel: { kind: 'good', text: 'Getting to eye level makes it easier for the patient to talk.' },
  noEyeContact: { kind: 'warn', text: 'Look back at the patient while they are speaking.' },
  armsCrossed: { kind: 'warn', text: 'Try uncrossing your arms.' },
  turnedAway: { kind: 'warn', text: 'Turn back toward the patient.' },
  interruption: { kind: 'warn', text: 'Let the patient finish before you speak.' },
  dismissive: { kind: 'warn', text: 'Acknowledge the concern and give the patient time to explain.' },
  screenStaring: { kind: 'warn', text: 'Look up from the record while the patient speaks.' },
};

const cueDescriptions: Record<CueType, string> = {
  looks_away: 'looked away',
  hesitates: 'hesitated',
  quiet_voice: 'spoke more quietly',
  rubs_arm: 'rubbed their arm',
  fidgets: 'fidgeted',
  tears_up: 'teared up',
  sighs: 'sighed',
};

export function selectHint(mode: AppMode, event: TrustAction | { cue: CueType; topic?: CaseCue }): Hint | undefined {
  if (mode !== 'training') return;
  if (typeof event === 'string') return behaviorHints[event];

  const context = event.topic ? ` during ${event.topic.triggerTopic}` : '';
  return { kind: 'info', text: `The patient ${cueDescriptions[event.cue]}${context}. Ask how they feel.` };
}
