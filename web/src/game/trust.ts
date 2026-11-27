import { tuning } from './tuning';

export type TrustAction = keyof typeof tuning.trustDeltas;

const reasons: Record<TrustAction, string> = {
  atDoor: 'Stayed at the door during conversation',
  standingOver: 'Stood over the patient at the bed',
  eyeLevel: 'Got down to the patient’s eye level',
  eyeContact: 'Made eye contact while the patient was speaking',
  noEyeContact: 'Looked away for a sustained period while the patient spoke',
  armsCrossed: 'Crossed arms',
  turnedAway: 'Turned away from the patient',
  smile: 'Smiled at the patient',
  nod: 'Nodded',
  empathy: 'Used an empathetic phrase',
  introduction: 'Introduced yourself',
  interruption: 'Interrupted the patient',
  screenStaring: 'Looked away at the open record while the patient spoke',
};

export function clampTrust(value: number): number {
  return Math.max(tuning.trustMin, Math.min(tuning.trustMax, value));
}

export function updateTrust(value: number, action: TrustAction, elapsedMs: number) {
  if (elapsedMs < tuning.trustCooldownMs) return;

  const next = clampTrust(value + tuning.trustDeltas[action]);
  return { value: next, delta: next - value, reason: reasons[action] };
}

export function verbalActions(text: string): TrustAction[] {
  const actions: TrustAction[] = [];
  if (/\b(i understand|that sounds|must be|sorry|take your time)\b/i.test(text)) {
    actions.push('empathy');
  }
  if (/\b(my name is|i(?: am|['’]m) (?:your (?:doctor|student doctor)|(?:dr\.?|doctor)\s+\p{L}+)|let me introduce myself)\b/iu.test(text)) {
    actions.push('introduction');
  }
  return actions;
}
