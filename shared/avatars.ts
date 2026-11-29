import type { CaseFile } from './types';

export type PatientLook = { model: string; hair: string; outfit: string; skin?: string };

// Baked additions to the original vowel shapes. Base mode removes the same deltas at load time.
export const vowelJawOffsets = { viseme_aa: 0.32, viseme_O: 0.22, viseme_E: 0.07, viseme_I: 0.05 };

type Avatar = CaseFile['patient']['avatar'] & { look?: keyof typeof patientLooks };
const fallbackByBody = { M: '/avatars/david.glb', F: '/avatars/julia.glb' } as const;

export const avatars = {
  frank: { url: '/avatars/frank.glb', body: 'M' },
  linda: { url: '/avatars/linda.glb', body: 'F' },
  tom: { url: '/avatars/tom.glb', body: 'M' },
  margaret: { url: '/avatars/margaret.glb', body: 'F' },
  woman30: { url: '/avatars/woman30.glb', body: 'F' },
  david: { url: fallbackByBody.M, body: 'M' },
  julia: { url: fallbackByBody.F, body: 'F' },
  mpfb: { url: '/avatars/mpfb.glb', body: 'F' },
} as const satisfies Record<string, Avatar>;

export const patientLooks = {
  hannah: { model: avatars.woman30.url, hair: '#f8bc96', outfit: '#739ca9' },
  claire: { model: avatars.woman30.url, hair: '#483836', outfit: '#ba7987' },
  gregory: { model: avatars.frank.url, hair: '#a65d37', outfit: '#476f71', skin: '#ecd4bb' },
} as const satisfies Record<string, PatientLook>;

export function resolveAvatar(avatar: Avatar, useBase = false) {
  const fallbackUrl = fallbackByBody[avatar.body];
  const palette = avatar.look && Object.hasOwn(patientLooks, avatar.look)
    ? patientLooks[avatar.look] : undefined;
  const variant = palette?.model === avatar.url ? palette : undefined;
  const baseUrl = variant || avatar.url === avatars.woman30.url ? fallbackUrl : avatar.url;
  const look = useBase ? undefined : variant;
  return { url: useBase ? baseUrl : avatar.url, baseUrl, fallbackUrl, look };
}
