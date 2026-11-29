import { readFile, readdir } from 'node:fs/promises';
import { avatars, resolveAvatar } from '../shared/avatars';
import type { CaseFile } from '../shared/types';
import { parseGlb, targetNames, visemeNames } from './avatar-prep';

type Inspection = { summary: string; compatible: boolean };

const casesDir = new URL('../cases/', import.meta.url);
const avatarDir = new URL('../web/public/avatars/', import.meta.url);
const arkitSamples = ['jawOpen', 'mouthSmileLeft', 'mouthSmileRight', 'eyeBlinkLeft', 'eyeBlinkRight'];
async function inspect(url: string): Promise<Inspection> {
  if (!/^\/avatars\/(?:[\w.-]+\/)*[\w.-]+\.glb$/.test(url)
    || url.split('/').some(segment => segment === '.' || segment === '..')) {
    process.exitCode = 1;
    return { summary: 'INVALID: expected a local GLB URL under /avatars/', compatible: false };
  }
  let size = '';
  try {
    const buffer = await readFile(new URL(url.slice('/avatars/'.length), avatarDir));
    size = `${buffer.length} bytes; `;
    const { gltf } = parseGlb(buffer);
    const joints = new Set(gltf.skins?.flatMap(skin => skin.joints)).size;
    const names = new Set<string>();
    let targets = 0;
    for (const mesh of gltf.meshes ?? []) {
      for (const primitive of mesh.primitives) {
        targets += primitive.targets?.length ?? 0;
        for (const name of targetNames(mesh, primitive)) names.add(name);
      }
    }
    const arkit = arkitSamples.filter(name => names.has(name));
    const visemes = [...names].filter(name => name.startsWith('viseme_'));
    // Silence is represented by zero speech weights on MPFB.
    const missingVisemes = visemeNames.filter(name => name !== 'viseme_sil' && !names.has(name));
    const compatible = joints > 0 && arkit.length === arkitSamples.length && missingVisemes.length === 0;
    const lipSync = compatible ? 'likely compatible (smoke-test in scene)' : 'review required';
    const summary = `FOUND; ${size}${joints} joints; ${targets} morph targets (${names.size} unique names); `
      + `ARKit samples: ${arkit.join(', ') || 'none'}; viseme_*: ${visemes.length}; `
      + `missing speech visemes: ${missingVisemes.join(', ') || 'none'}; TalkingHead lip-sync: ${lipSync}`;
    return { summary, compatible };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { summary: 'MISSING', compatible: false };
    process.exitCode = 1;
    return { summary: `ERROR; ${size}${error instanceof Error ? error.message : String(error)}`, compatible: false };
  }
}

const inspected = new Map<string, Inspection>();
async function printAvatar(label: string, avatar: CaseFile['patient']['avatar'], useBase = false): Promise<void> {
  const { url, baseUrl, fallbackUrl, look } = resolveAvatar(avatar, useBase);
  if (!useBase && 'look' in avatar && !look) throw new Error(`Unknown look for ${label}`);
  let result = inspected.get(url);
  if (result === undefined) {
    result = await inspect(url);
    inspected.set(url, result);
  }
  const fallback = fallbackUrl === url ? '' : ` (fallback: ${fallbackUrl})`;
  const variant = look && 'look' in avatar ? ` / ${avatar.look}` : '';
  console.log(`  ${label} [${avatar.body}${variant}]: ${url}${fallback} - ${result.summary}`);
  if (!result.compatible) process.exitCode = 1;
  if (url !== baseUrl) {
    await printAvatar(`${label} (?gfx=base)`, avatar, true);
  }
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

console.log('\nRuntime fallbacks:');
for (const avatar of [avatars.david, avatars.julia, avatars.mpfb]) {
  if (!inspected.has(avatar.url)) await printAvatar('fallback', avatar);
}
for (const file of await readdir(avatarDir, { recursive: true })) {
  if (file.endsWith('.glb') && !inspected.has('/avatars/' + file.replaceAll('\\', '/'))) {
    console.error(`Unused avatar: ${file}`);
    process.exitCode = 1;
  }
}
