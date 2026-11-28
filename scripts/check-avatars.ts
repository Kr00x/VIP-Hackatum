import { readFile, readdir } from 'node:fs/promises';
import { avatars, resolveAvatar } from '../shared/avatars';
import type { CaseFile } from '../shared/types';

type Gltf = {
  skins?: { joints: number[] }[];
  meshes?: {
    extras?: { targetNames?: string[] };
    primitives: { targets?: Record<string, number>[] }[];
  }[];
};

const casesDir = new URL('../cases/', import.meta.url);
const avatarDir = new URL('../web/public/avatars/', import.meta.url);
const arkitSamples = ['jawOpen', 'mouthSmileLeft', 'mouthSmileRight', 'eyeBlinkLeft', 'eyeBlinkRight'];
const speechVisemes = ['PP', 'FF', 'TH', 'DD', 'kk', 'CH', 'SS', 'nn', 'RR', 'aa', 'E', 'I', 'O', 'U']
  .map(viseme => `viseme_${viseme}`);

function readGltf(buffer: Buffer): Gltf {
  if (buffer.length < 20 || buffer.toString('ascii', 0, 4) !== 'glTF' || buffer.readUInt32LE(4) !== 2) {
    throw new Error('expected a GLB 2.0 header');
  }
  const jsonLength = buffer.readUInt32LE(12);
  if (buffer.readUInt32LE(8) !== buffer.length || buffer.toString('ascii', 16, 20) !== 'JSON'
    || jsonLength === 0 || jsonLength % 4 !== 0 || 20 + jsonLength > buffer.length) {
    throw new Error('invalid GLB length or JSON chunk');
  }
  return JSON.parse(buffer.toString('utf8', 20, 20 + jsonLength)) as Gltf;
}

async function inspect(url: string): Promise<string> {
  if (!/^\/avatars\/(?:[\w.-]+\/)*[\w.-]+\.glb$/.test(url)
    || url.split('/').some(segment => segment === '.' || segment === '..')) {
    process.exitCode = 1;
    return 'INVALID: expected a local GLB URL under /avatars/';
  }
  let size = '';
  try {
    const buffer = await readFile(new URL(url.slice('/avatars/'.length), avatarDir));
    size = `${buffer.length} bytes; `;
    const gltf = readGltf(buffer);
    const joints = new Set(gltf.skins?.flatMap(skin => skin.joints)).size;
    const names = new Set<string>();
    let targets = 0;
    for (const mesh of gltf.meshes ?? []) {
      const targetNames = mesh.extras?.targetNames;
      for (const primitive of mesh.primitives) {
        const count = primitive.targets?.length ?? 0;
        targets += count;
        if (count > 0 && targetNames?.length === count) {
          for (const name of targetNames) names.add(name);
        }
      }
    }
    const arkit = arkitSamples.filter(name => names.has(name));
    const visemes = [...names].filter(name => name.startsWith('viseme_'));
    const missingVisemes = speechVisemes.filter(name => !names.has(name));
    const lipSync = joints > 0 && arkit.length === arkitSamples.length && missingVisemes.length === 0
      ? 'likely compatible (smoke-test in scene)'
      : 'review required';
    return `FOUND; ${size}${joints} joints; ${targets} morph targets (${names.size} unique names); `
      + `ARKit samples: ${arkit.join(', ') || 'none'}; viseme_*: ${visemes.length}; `
      + `missing speech visemes: ${missingVisemes.join(', ') || 'none'}; TalkingHead lip-sync: ${lipSync}`;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'MISSING';
    process.exitCode = 1;
    return `ERROR; ${size}${error instanceof Error ? error.message : String(error)}`;
  }
}

const inspected = new Map<string, string>();
async function printAvatar(label: string, avatar: CaseFile['patient']['avatar']): Promise<void> {
  const { url, fallbackUrl } = resolveAvatar(avatar);
  let result = inspected.get(url);
  if (result === undefined) {
    result = await inspect(url);
    inspected.set(url, result);
  }
  const fallback = fallbackUrl === url ? '' : ` (fallback: ${fallbackUrl})`;
  console.log(`  ${label} [${avatar.body}]: ${url}${fallback} - ${result}`);
}

const files = (await readdir(casesDir)).filter(name => name.endsWith('.json')).sort();
for (const filename of files) {
  const caseFile: CaseFile = JSON.parse(await readFile(new URL(encodeURIComponent(filename), casesDir), 'utf8'));
  console.log(filename);
  await printAvatar(`patient ${caseFile.patient.name}`, caseFile.patient.avatar);
  for (const relative of caseFile.record.relatives ?? []) {
    if (relative.avatar) await printAvatar(`relative ${relative.name}`, relative.avatar);
  }
}

console.log('\nRegistry assets not referenced by cases:');
for (const [id, avatar] of Object.entries(avatars)) {
  if (!inspected.has(avatar.url)) await printAvatar(id, avatar);
}
