import { tuning } from './tuning';
import { isEmpathic } from '../../../shared/empathy';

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
  empathy: 'Acknowledged or supported the patient',
  dismissive: "Dismissed the patient's concern",
  introduction: 'Introduced yourself',
  interruption: 'Interrupted the patient',
  screenStaring: 'Looked away at the open record while the patient spoke',
};

export function clampTrust(value: number): number {
  return Math.max(tuning.trustMin, Math.min(tuning.trustMax, value));
}

export function updateTrust(value: number, action: TrustAction, elapsedMs: number, empathyCount = 0, divisor = 1) {
  if (elapsedMs < tuning.trustCooldownMs) return;

  const delta = action === 'empathy' ? ([7, 5, 3][empathyCount] ?? 2) : Math.round(tuning.trustDeltas[action] / divisor);
  const next = clampTrust(value + delta);
  return { value: next, delta: next - value, reason: reasons[action] };
}

export function spokenInterruption(text: string, patientLine: string): boolean {
  const words = (line: string) => line.toLowerCase().match(/[\p{L}\d]+(?:['’][\p{L}]+)?/gu) ?? [];
  const spoken = words(text.replace(/\[[^\]]*\]|\([^)]*\)/g, ''));
  return spoken.length >= 3 && spoken.some(word => !/^(?:mm+|mhm|uh|um|hmm+)$/.test(word)) &&
    !(' ' + words(patientLine).join(' ') + ' ').includes(' ' + spoken.join(' ') + ' ');
}

const name = String.raw`(?!(?:sorry|afraid|worried|here|glad|concerned|not|just)\b)\p{L}[\p{L}'’-]*(?:\s+\p{L}[\p{L}'’-]*){0,2}`;
const clinicalRole = String.raw`(?:a|an|your|one of the)\s+(?:medical students?|student doctors?|(?:junior )?doctors?|physicians?)\b`;
const namedRole = new RegExp(String.raw`\bi(?: am|['’]m)\s+${name}(?:\s*[,.;—–-]\s*|\s+and\s+)(?:and\s+)?(?:i(?: am|['’]m)\s+)?${clinicalRole}`, 'iu');

export function verbalActions(text: string, scripted = true): TrustAction[] {
  const actions: TrustAction[] = [];
  if (namedRole.test(text) || /\b(my name is|i(?: am|['’]m) (?:your (?:doctor|student doctor)|(?:dr\.?|doctor)\s+\p{L}+)|let me introduce myself)\b/iu.test(text)) {
    actions.push('introduction');
  }
  if (scripted && isEmpathic(text)) actions.push('empathy');
  return actions;
}
