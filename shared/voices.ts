// OpenAI voices by perceived gender, so a woman never speaks with a man's voice (and vice versa).
export const FEMALE_VOICES = ['coral', 'sage', 'shimmer', 'marin', 'nova'] as const;
export const MALE_VOICES = ['ash', 'ballad', 'echo', 'verse', 'cedar', 'onyx', 'fable'] as const;

export function voiceGender(voice: string | undefined): 'F' | 'M' | undefined {
  if (!voice) return undefined;
  if ((FEMALE_VOICES as readonly string[]).includes(voice)) return 'F';
  if ((MALE_VOICES as readonly string[]).includes(voice)) return 'M';
  return undefined; // alloy and unknown voices are treated as neutral
}

/** The preferred voice if it fits the sex, else a stable default for that sex. */
export function voiceFor(sex: 'M' | 'F' | undefined, preferred?: string): string {
  const gender = voiceGender(preferred);
  if (preferred && (!sex || !gender || gender === sex)) return preferred;
  return sex === 'F' ? 'coral' : 'ash';
}
