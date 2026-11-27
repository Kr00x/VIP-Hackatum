import type { PatientToolName } from './types';

function tool(
  name: PatientToolName,
  description: string,
  argument: string,
  values?: string[],
  optionalFactId = false,
) {
  const properties: Record<string, { type: 'string'; enum?: string[] }> = {
    [argument]: values ? { type: 'string', enum: values } : { type: 'string' },
  };
  if (optionalFactId) properties.factId = { type: 'string' };
  return {
    type: 'function' as const,
    name,
    description,
    parameters: { type: 'object', properties, required: [argument], additionalProperties: false },
  };
}

export const PATIENT_TOOLS = [
  tool('set_mood', 'Update the avatar when the patient’s mood changes.', 'mood',
    ['neutral', 'happy', 'angry', 'sad', 'fear', 'disgust', 'love', 'sleep']),
  tool('show_cue', 'Show the case-defined nonverbal cue for a sensitive topic.', 'cue',
    ['looks_away', 'hesitates', 'quiet_voice', 'rubs_arm', 'fidgets', 'tears_up', 'sighs'], true),
  tool('perform_exam', 'Perform the requested case-defined exam step.', 'test',
    ['smile', 'raise_arms', 'follow_finger', 'squeeze_hands', 'show_teeth', 'walk']),
  tool('body_action', 'Move the patient’s avatar as appropriate.', 'action',
    ['sit_up', 'lie_back', 'limp_to_chair', 'stand_up', 'leave_room', 'wave_off']),
  tool('think', 'Record a short private thought that is never spoken aloud.', 'text'),
  tool('reveal_fact', 'Record a currently allowed fact that the patient is disclosing aloud.', 'factId'),
  tool('bad_news_received', 'Record the first delivery of the case’s bad news.', 'reaction',
    ['shock', 'denial', 'anger', 'silence']),
];

export function toChatTools() {
  return PATIENT_TOOLS.map(({ type, ...definition }) => ({ type, function: { ...definition, strict: false } }));
}
