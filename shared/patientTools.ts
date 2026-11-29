import type { PatientToolName } from './types';

function tool(
  name: PatientToolName,
  description: string,
  args: Record<string, string[] | null>,
  optional: string[] = [],
) {
  const properties: Record<string, { type: 'string'; enum?: string[] }> = Object.fromEntries(
    Object.entries(args).map(([key, values]) => [key, values ? { type: 'string', enum: values } : { type: 'string' }]),
  );
  return {
    type: 'function' as const,
    name,
    description,
    parameters: { type: 'object', properties, required: Object.keys(args).filter(key => !optional.includes(key)), additionalProperties: false },
  };
}

export const PATIENT_TOOLS = [
  tool('set_mood', 'Update the speaking person’s mood.', {
    mood: ['neutral', 'happy', 'angry', 'sad', 'fear', 'disgust', 'love', 'sleep'],
  }),
  tool('show_cue', 'Show the case-defined nonverbal cue for a sensitive topic.', {
    cue: ['looks_away', 'hesitates', 'quiet_voice', 'rubs_arm', 'fidgets', 'tears_up', 'sighs'], factId: null,
  }, ['factId']),
  tool('perform_exam', 'Perform the requested case-defined exam step.', {
    test: ['smile', 'raise_arms', 'follow_finger', 'squeeze_hands', 'show_teeth', 'walk'],
  }),
  tool('body_action', 'Move the patient’s avatar as appropriate.', {
    action: ['sit_up', 'lie_back', 'turn_away', 'face_doctor'],
  }),
  tool('think', 'Record a short private thought that is never spoken aloud.', { text: null }),
  tool('reveal_fact', 'Record the allowed fact whose specifics the patient disclosed aloud.', { factId: null }),
  tool('bad_news_received', 'Record the first delivery of the case’s bad news.', {
    reaction: ['shock', 'denial', 'anger', 'silence'],
  }),
  tool('relative_speak', 'A relative who is present in the room says this line aloud in their own voice. Never say these words yourself.', {
    relative: null, text: null, emotion: ['calm', 'worried', 'sad', 'crying', 'angry', 'relieved'],
  }, ['emotion']),
  tool('relative_action', 'Move the relative identified by their case ID, or have them comfort the patient.', {
    relative: null, action: ['leave_room', 'return', 'come_closer', 'comfort_patient'],
  }),
  tool('consent', 'Record the patient’s answer when the doctor asks whether the relative identified by their case ID may stay or be told medical information.', {
    relative: null, allowed: ['yes', 'no'],
  }),
];

export function toolsFor(persona: string, { realtime = false }: { realtime?: boolean } = {}) {
  if (realtime) return PATIENT_TOOLS.filter(tool => tool.name === 'perform_exam' || tool.name === 'body_action' ||
    tool.name === 'show_cue' || tool.name === 'relative_speak' || tool.name === 'relative_action' || tool.name === 'consent');
  return persona === 'patient'
    ? PATIENT_TOOLS.filter(tool => tool.name !== 'reveal_fact' && tool.name !== 'bad_news_received')
    : PATIENT_TOOLS.filter(tool => tool.name === 'think' || tool.name === 'set_mood');
}

export function toChatTools(persona = 'patient') {
  return toolsFor(persona).map(({ type, ...definition }) => ({ type, function: { ...definition, strict: false } }));
}
