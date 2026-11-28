// OpenAI voices by perceived gender, so a woman never speaks with a man's voice (and vice versa).
export const FEMALE_VOICES = ['coral', 'sage', 'shimmer', 'marin', 'nova'] as const;
export const MALE_VOICES = ['ash', 'ballad', 'echo', 'verse', 'cedar', 'onyx', 'fable'] as const;
export const REALTIME_VOICES = ['alloy', 'ash', 'ballad', 'coral', 'echo', 'sage', 'shimmer', 'verse', 'marin', 'cedar'] as const;

const realtimeAlternatives: Readonly<Partial<Record<string, typeof REALTIME_VOICES[number]>>> = {
  onyx: 'cedar',
  fable: 'ash',
  nova: 'marin',
};

export function voiceGender(voice: string | undefined): 'F' | 'M' | undefined {
  if (!voice) return undefined;
  if ((FEMALE_VOICES as readonly string[]).includes(voice)) return 'F';
  if ((MALE_VOICES as readonly string[]).includes(voice)) return 'M';
  return undefined; // alloy and unknown voices are treated as neutral
}

/** A supported Realtime voice that fits the speaker's sex. */
export function voiceFor(sex: 'M' | 'F' | undefined, preferred?: string): typeof REALTIME_VOICES[number] {
  const name = realtimeAlternatives[preferred ?? ''] ?? preferred;
  const voice = REALTIME_VOICES.find(candidate => candidate === name);
  const gender = voiceGender(voice);
  if (voice && (!sex || !gender || gender === sex)) return voice;
  return sex === 'F' ? 'coral' : 'ash';
}
