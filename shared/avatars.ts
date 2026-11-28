import type { CaseFile } from './types';

type Avatar = CaseFile['patient']['avatar'];
type AvatarEntry = Avatar & {
  fallbackUrl: string;
  rig: 'avaturn' | 'rpm' | 'mpfb';
  notes: string;
};

const fallbackByBody = { M: '/avatars/david.glb', F: '/avatars/julia.glb' } as const;

function avaturn(id: string, body: Avatar['body'], notes: string): AvatarEntry {
  return { url: `/avatars/${id}.glb`, body, fallbackUrl: fallbackByBody[body], rig: 'avaturn', notes };
}

export const avatars = {
  frank: avaturn('frank', 'M', 'Frank Miller, patient in both stroke cases.'),
  linda: avaturn('linda', 'F', 'Linda, wife of Frank Miller.'),
  tom: avaturn('tom', 'M', 'Tom, son of Frank Miller.'),
  margaret: avaturn('margaret', 'F', 'Margaret Hughes, TIA patient.'),
  grandfather: avaturn('grandfather', 'M', 'Spare older man.'),
  man45: avaturn('man45', 'M', 'Spare middle-aged man; used for Gregory Hale.'),
  man35: avaturn('man35', 'M', 'Spare younger adult man.'),
  woman30: avaturn('woman30', 'F', 'Spare adult woman; used for Claire Donnelly and Hannah Collins.'),
  david: { url: fallbackByBody.M, body: 'M', fallbackUrl: fallbackByBody.M, rig: 'rpm', notes: 'Bundled male fallback.' },
  julia: { url: fallbackByBody.F, body: 'F', fallbackUrl: fallbackByBody.F, rig: 'rpm', notes: 'Bundled female fallback.' },
  mpfb: { url: '/avatars/mpfb.glb', body: 'F', fallbackUrl: fallbackByBody.F, rig: 'mpfb', notes: 'Bundled MPFB model.' },
} as const satisfies Record<string, AvatarEntry>;

const avatarsByUrl: ReadonlyMap<string, AvatarEntry> = new Map(
  Object.values(avatars).map(avatar => [avatar.url, avatar]),
);

export function resolveAvatar(avatar: Avatar): { url: string; fallbackUrl: string } {
  const registered = avatarsByUrl.get(avatar.url);
  return {
    url: avatar.url,
    fallbackUrl: registered?.body === avatar.body ? registered.fallbackUrl : fallbackByBody[avatar.body],
  };
}
