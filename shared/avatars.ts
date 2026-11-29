import type { CaseFile, Relative } from './types';

type Avatar = CaseFile['patient']['avatar'];
type AvatarEntry = Avatar & {
  fallbackUrl: string;
  rig: 'avaturn' | 'rpm' | 'mpfb';
  notes: string;
};

export const fallbackByBody = { M: '/avatars/david.glb', F: '/avatars/julia.glb' } as const;

function avaturn(id: string, body: Avatar['body'], notes: string): AvatarEntry {
  return { url: `/avatars/${id}.glb`, body, fallbackUrl: fallbackByBody[body], rig: 'avaturn', notes };
}

export const avatars = {
  frank: avaturn('frank', 'M', 'Frank Miller in both stroke cases; temporary face for Gregory Hale, who uses ballad.'),
  linda: avaturn('linda', 'F', 'Linda, wife of Frank Miller.'),
  tom: avaturn('tom', 'M', 'Tom, son of Frank Miller.'),
  margaret: avaturn('margaret', 'F', 'Margaret Hughes, TIA patient.'),
  grandfather: avaturn('grandfather', 'M', 'Pending older man asset.'),
  man45: avaturn('man45', 'M', 'Pending middle-aged man asset, planned for Gregory Hale.'),
  man35: avaturn('man35', 'M', 'Pending younger adult man asset.'),
  woman30: avaturn('woman30', 'F', 'Adult woman used for Claire Donnelly and Hannah Collins.'),
  david: { url: fallbackByBody.M, body: 'M', fallbackUrl: fallbackByBody.M, rig: 'rpm', notes: 'Bundled male fallback.' },
  julia: { url: fallbackByBody.F, body: 'F', fallbackUrl: fallbackByBody.F, rig: 'rpm', notes: 'Bundled female fallback.' },
  mpfb: { url: '/avatars/mpfb.glb', body: 'F', fallbackUrl: fallbackByBody.F, rig: 'mpfb', notes: 'Bundled MPFB model.' },
} as const satisfies Record<string, AvatarEntry>;

export const neutralAvatarSlots = [
  { avatar: avatars.woman30, age: 30 },
  { avatar: avatars.man45, age: 45 },
  { avatar: avatars.man35, age: 35 },
  { avatar: avatars.grandfather, age: 75 },
] as const;

const namedAvatarSlots = [
  { avatar: avatars.frank, age: 62 },
  { avatar: avatars.tom, age: 30 },
  { avatar: avatars.linda, age: 60 },
  { avatar: avatars.margaret, age: 58 },
] as const;

const fallbackLooks = [
  { outfit: '#3e79b4', hair: '#494054' },
  { outfit: '#884455', hair: '#52372c' },
  { outfit: '#437655', hair: '#2b2422' },
  { outfit: '#96623a', hair: '#836c58' },
  { outfit: '#605488', hair: '#65504a' },
  { outfit: '#397b80', hair: '#75706c' },
] satisfies NonNullable<Relative['look']>[];

export function assignGeneratedAvatar(
  body: Avatar['body'], age: unknown, files: ReadonlySet<string>, used?: ReadonlyMap<string, number>,
): { avatar: Avatar; look?: Relative['look'] } {
  const rank = (slots: readonly { avatar: Avatar; age: number }[]) => {
    const available = slots.filter(({ avatar }) => avatar.body === body && files.has(avatar.url));
    if (typeof age === 'number' && Number.isFinite(age)) {
      available.sort((a, b) => Math.abs(a.age - age) - Math.abs(b.age - age));
    }
    return available.map(({ avatar }) => avatar.url);
  };
  const fallback = fallbackByBody[body];
  const neutral = rank(neutralAvatarSlots);
  if (!used) return { avatar: { body, url: neutral[0] ?? fallback } };

  const url = [...neutral, ...(files.has(fallback) ? [fallback] : []), ...rank(namedAvatarSlots)]
    .find(url => !used.has(url)) ?? fallback;
  const avatar = { body, url };
  // Tint every relative using RPM so the first one also has a distinct look if others reuse it.
  return url === fallback ? { avatar, look: { ...fallbackLooks[used.get(url) ?? 0] } } : { avatar };
}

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
