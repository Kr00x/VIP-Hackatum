import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { vowelJawOffsets } from '../shared/avatars';

type Extras = { targetNames?: string[]; [key: string]: unknown };
type Target = Record<string, number>;
type Primitive = { attributes: Target; targets?: Target[]; extras?: Extras };
type Mesh = { name?: string; primitives: Primitive[]; weights?: number[]; extras?: Extras };
type BufferView = { buffer: number; byteLength: number; byteOffset?: number; byteStride?: number; target?: number };
type Accessor = {
  type: string; componentType: number; count: number; normalized?: boolean; min?: number[]; max?: number[];
  bufferView?: number; byteOffset?: number;
  sparse?: {
    count: number;
    indices: { bufferView: number; byteOffset?: number; componentType: number };
    values: { bufferView: number; byteOffset?: number };
  };
};
type Gltf = {
  asset: { version: string; extras?: Extras };
  buffers?: { uri?: string; byteLength: number }[];
  bufferViews?: BufferView[];
  accessors?: Accessor[];
  meshes?: Mesh[];
  nodes?: { name?: string; mesh?: number; weights?: number[] }[];
  skins?: { joints: number[] }[];
  animations?: {
    channels: { sampler: number; target: { node?: number; path: string } }[];
    samplers: { input: number; output: number; interpolation?: string }[];
  }[];
};
type Chunk = { type: number; data: Buffer };
type Glb = { gltf: Gltf; bin: Buffer; extraChunks?: Chunk[] };

const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;
const aligned = (length: number) => Math.ceil(length / 4) * 4;

export function parseGlb(file: Buffer): Glb {
  if (file.length < 20 || file.toString('ascii', 0, 4) !== 'glTF'
    || file.readUInt32LE(4) !== 2 || file.readUInt32LE(8) !== file.length) {
    throw new Error('Expected a GLB 2.0 header with the correct file length');
  }
  let gltf: Gltf | undefined;
  let bin: Buffer | undefined;
  const extraChunks: Chunk[] = [];
  for (let offset = 12; offset < file.length;) {
    if (offset + 8 > file.length) throw new Error('Truncated GLB chunk header');
    const length = file.readUInt32LE(offset);
    const type = file.readUInt32LE(offset + 4);
    const end = offset + 8 + length;
    if (length % 4 !== 0 || end > file.length) throw new Error('Invalid GLB chunk length');
    const data = file.subarray(offset + 8, end);
    if (offset === 12 && type === JSON_CHUNK) {
      gltf = JSON.parse(data.toString('utf8')) as Gltf;
    } else if (!gltf || type === JSON_CHUNK) {
      throw new Error('Expected exactly one JSON chunk at the start of the GLB');
    } else if (type === BIN_CHUNK) {
      if (bin || extraChunks.length) throw new Error('Expected the BIN chunk immediately after JSON');
      bin = data;
    } else {
      extraChunks.push({ type, data });
    }
    offset = end;
  }
  if (gltf?.asset?.version !== '2.0') throw new Error('Expected a glTF 2.0 asset');
  const embedded = gltf.buffers?.[0];
  if (bin) {
    const length = embedded?.byteLength;
    if (embedded?.uri !== undefined || length === undefined || !Number.isSafeInteger(length)
      || length < 0 || length > bin.length || bin.length - length > 3) {
      throw new Error('BIN chunk does not match buffers[0]');
    }
    bin = bin.subarray(0, length);
  } else if (embedded && embedded.uri === undefined) {
    throw new Error('Missing BIN chunk');
  }
  return { gltf, bin: bin ?? Buffer.alloc(0), extraChunks };
}

export function writeGlb({ gltf, bin, extraChunks = [] }: Glb): Buffer {
  const chunks: Chunk[] = [{ type: JSON_CHUNK, data: Buffer.from(JSON.stringify(gltf)) }];
  if (bin.length || (gltf.buffers?.[0] && gltf.buffers[0].uri === undefined)) {
    chunks.push({ type: BIN_CHUNK, data: bin });
  }
  chunks.push(...extraChunks);
  const file = Buffer.alloc(12 + chunks.reduce((sum, chunk) => sum + 8 + aligned(chunk.data.length), 0));
  file.write('glTF');
  file.writeUInt32LE(2, 4);
  file.writeUInt32LE(file.length, 8);
  let offset = 12;
  for (const { type, data } of chunks) {
    const length = aligned(data.length);
    file.writeUInt32LE(length, offset);
    file.writeUInt32LE(type, offset + 4);
    data.copy(file, offset + 8);
    if (type === JSON_CHUNK) file.fill(0x20, offset + 8 + data.length, offset + 8 + length);
    offset += 8 + length;
  }
  return file;
}

const components = {
  5120: { bytes: 1, max: 127, read: (bin: Buffer, offset: number) => bin.readInt8(offset) },
  5121: { bytes: 1, max: 255, read: (bin: Buffer, offset: number) => bin.readUInt8(offset) },
  5122: { bytes: 2, max: 32767, read: (bin: Buffer, offset: number) => bin.readInt16LE(offset) },
  5123: { bytes: 2, max: 65535, read: (bin: Buffer, offset: number) => bin.readUInt16LE(offset) },
  5125: { bytes: 4, max: 4294967295, read: (bin: Buffer, offset: number) => bin.readUInt32LE(offset) },
  5126: { bytes: 4, max: 1, read: (bin: Buffer, offset: number) => bin.readFloatLE(offset) },
};

export function readAccessor({ gltf, bin }: Glb, index: number, type: 'SCALAR' | 'VEC3'): Float64Array {
  const accessor = gltf.accessors?.[index];
  const component = components[accessor?.componentType as keyof typeof components];
  if (!accessor || accessor.type !== type || !component || !Number.isSafeInteger(accessor.count) || accessor.count < 1) {
    throw new Error(`Invalid ${type} accessor ${index}`);
  }
  const width = type === 'SCALAR' ? 1 : 3;
  const elementSize = width * component.bytes;
  const data = new Float64Array(accessor.count * width);

  function layout(viewIndex: number, offset: number, size: number, count: number, interleaved = false) {
    const view = gltf.bufferViews?.[viewIndex];
    if (view?.buffer !== 0) throw new Error(`Accessor ${index} requires an embedded, uncompressed buffer view`);
    const start = (view.byteOffset ?? 0) + offset;
    const stride = interleaved ? (view.byteStride ?? size) : size;
    if (offset < 0 || start < 0 || stride < size || offset + (count - 1) * stride + size > view.byteLength
      || (view.byteOffset ?? 0) + view.byteLength > bin.length) {
      throw new Error(`Accessor ${index} exceeds buffer view ${viewIndex}`);
    }
    return { start, stride };
  }

  function readElement(vertex: number, offset: number) {
    for (let axis = 0; axis < width; axis++) {
      const raw = component.read(bin, offset + axis * component.bytes);
      data[vertex * width + axis] = accessor!.normalized ? Math.max(-1, raw / component.max) : raw;
    }
  }

  if (accessor.bufferView !== undefined) {
    const { start, stride } = layout(accessor.bufferView, accessor.byteOffset ?? 0, elementSize, accessor.count, true);
    for (let i = 0; i < accessor.count; i++) readElement(i, start + i * stride);
  }
  if (accessor.sparse) {
    const { count, indices, values } = accessor.sparse;
    const indexType = indices.componentType as 5121 | 5123 | 5125;
    if (![5121, 5123, 5125].includes(indexType) || !Number.isInteger(count) || count < 1 || count > accessor.count) {
      throw new Error(`Invalid sparse accessor ${index}`);
    }
    const { bytes, read } = components[indexType];
    const indexLayout = layout(indices.bufferView, indices.byteOffset ?? 0, bytes, count);
    const valueLayout = layout(values.bufferView, values.byteOffset ?? 0, elementSize, count);
    let previous = -1;
    for (let i = 0; i < count; i++) {
      const vertex = read(bin, indexLayout.start + i * bytes);
      if (vertex <= previous || vertex >= accessor.count) throw new Error(`Invalid sparse indices in accessor ${index}`);
      readElement(vertex, valueLayout.start + i * elementSize);
      previous = vertex;
    }
  }
  return data;
}

const sides = ['Left', 'Right'];
const fingers = ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'];
export const talkingHeadBones = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head', ...sides.flatMap(side => [
  ...['Eye', 'Shoulder', 'Arm', 'ForeArm', 'Hand', 'UpLeg', 'Leg', 'Foot', 'ToeBase'].map(bone => side + bone),
  ...fingers.flatMap(finger => [1, 2, 3].map(segment => `${side}Hand${finger}${segment}`)),
])];

const boneAliases = new Map(talkingHeadBones.map(name => [name.toLowerCase(), name]));
for (const [alias, name] of Object.entries({ pelvis: 'Hips', spine_01: 'Spine', spine_02: 'Spine1', spine_03: 'Spine2', neck_01: 'Neck' })) {
  boneAliases.set(alias, name);
}
for (const side of sides) {
  const suffix = side[0].toLowerCase();
  for (const [alias, name] of Object.entries({
    eye: 'Eye', clavicle: 'Shoulder', upperarm: 'Arm', lowerarm: 'ForeArm', hand: 'Hand',
    thigh: 'UpLeg', calf: 'Leg', foot: 'Foot', ball: 'ToeBase',
  })) {
    boneAliases.set(`${alias}_${suffix}`, side + name);
  }
  for (const finger of fingers) {
    for (const segment of [1, 2, 3]) {
      boneAliases.set(`${finger.toLowerCase()}_0${segment}_${suffix}`, `${side}Hand${finger}${segment}`);
    }
  }
}

function jointIndices(gltf: Gltf): number[] {
  return [...new Set(gltf.skins?.flatMap(skin => skin.joints))];
}

export function renameBones(gltf: Gltf): { renamed: string[]; ambiguous: string[] } {
  const candidates = new Map<string, number[]>();
  const joints = new Set(jointIndices(gltf));
  for (const [index, node] of (gltf.nodes ?? []).entries()) {
    if (!node.name) continue;
    const destination = joints.has(index)
      ? boneAliases.get(node.name.replace(/^mixamorig[:_]?/i, '').toLowerCase())
      : talkingHeadBones.find(name => name === node.name);
    if (destination) candidates.set(destination, [...(candidates.get(destination) ?? []), index]);
  }
  const renamed: string[] = [];
  const ambiguous: string[] = [];
  for (const [name, indices] of candidates) {
    if (indices.length !== 1) {
      ambiguous.push(`${name} (${indices.map(index => gltf.nodes![index].name).join(', ')})`);
      continue;
    }
    const node = gltf.nodes![indices[0]];
    if (!joints.has(indices[0]) || node.name === name) continue;
    renamed.push(`${node.name} → ${name}`);
    node.name = name;
  }
  return { renamed, ambiguous };
}

const arkitNames = [
  'browInnerUp', 'cheekPuff', 'jawForward', 'jawLeft', 'jawOpen', 'jawRight', 'mouthClose', 'mouthFunnel',
  'mouthLeft', 'mouthPucker', 'mouthRight', 'mouthRollLower', 'mouthRollUpper', 'mouthShrugLower',
  'mouthShrugUpper', 'tongueOut',
  ...['browDown', 'browOuterUp', 'cheekSquint', 'eyeBlink', 'eyeLookDown', 'eyeLookIn', 'eyeLookOut',
    'eyeLookUp', 'eyeSquint', 'eyeWide', 'mouthDimple', 'mouthFrown', 'mouthLowerDown', 'mouthPress',
    'mouthSmile', 'mouthStretch', 'mouthUpperUp', 'noseSneer'].flatMap(name => sides.map(side => name + side)),
];
const arkitByKey = new Map(arkitNames.map(name => [name.toLowerCase(), name]));

function arkitName(name: string): string | undefined {
  const key = name.trim().toLowerCase()
    .replace(/^(?:(?:arkit|blendshapes?\d*|facialblendshapes?\d*)[._:\s/-]+)+/, '')
    .split(/[.:|]/).at(-1)!
    .replace(/[_\s-]l$/, 'left').replace(/[_\s-]r$/, 'right').replace(/[_\s-]/g, '');
  return arkitByKey.get(key);
}

// Calibrated on David's head deltas. Missing source shapes contribute zero.
const visemeMixes: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  viseme_sil: {},
  viseme_PP: {
    mouthClose: .15, mouthPressLeft: .2, mouthPressRight: .2, mouthRollUpper: .25, mouthRollLower: .32,
    mouthLowerDownLeft: .4, mouthLowerDownRight: .4, mouthDimpleLeft: .42, mouthDimpleRight: .42,
  },
  viseme_FF: {
    jawOpen: .03, mouthRollLower: .45, mouthUpperUpLeft: .05, mouthUpperUpRight: .05, mouthShrugUpper: .45,
    mouthDimpleLeft: .5, mouthDimpleRight: .5, mouthFunnel: .18, mouthPressLeft: .35, mouthPressRight: .35,
  },
  viseme_TH: {
    jawOpen: .12, tongueOut: .4, mouthShrugUpper: .55, mouthDimpleLeft: .5, mouthDimpleRight: .5,
    mouthFunnel: .12, mouthPressLeft: .25, mouthPressRight: .25,
  },
  viseme_DD: { jawOpen: .05, mouthShrugUpper: .95 },
  viseme_kk: {
    jawOpen: .25, mouthStretchLeft: .05, mouthStretchRight: .05, jawForward: .7, mouthShrugUpper: .3,
    mouthDimpleLeft: .3, mouthDimpleRight: .3, mouthFunnel: .15, mouthPressLeft: .7, mouthPressRight: .7,
  },
  viseme_CH: {
    mouthFunnel: .25, mouthPucker: .1, jawOpen: .05, mouthShrugUpper: .55,
    mouthLowerDownLeft: .5, mouthLowerDownRight: .5, mouthDimpleLeft: .25, mouthDimpleRight: .25,
  },
  viseme_SS: { mouthStretchLeft: .25, mouthStretchRight: .25, mouthSmileLeft: .3, mouthSmileRight: .3, jawOpen: .05 },
  viseme_nn: {
    jawOpen: .04, mouthClose: .08, mouthShrugUpper: .6, mouthLowerDownLeft: .55, mouthLowerDownRight: .55,
    mouthFunnel: .25, mouthDimpleLeft: .3, mouthDimpleRight: .3,
  },
  viseme_RR: { mouthPucker: .075, mouthFunnel: .15, jawOpen: .15 },
  viseme_aa: { jawOpen: .4, mouthStretchLeft: .05, mouthStretchRight: .05 },
  viseme_E: { jawOpen: .15, mouthSmileLeft: .5, mouthSmileRight: .5, mouthStretchLeft: .25, mouthStretchRight: .25 },
  viseme_I: { jawOpen: .1, mouthSmileLeft: .55, mouthSmileRight: .55 },
  viseme_O: { jawOpen: .4, mouthFunnel: .7 },
  viseme_U: { jawOpen: .05, mouthPucker: .8 },
};
export const visemeNames = Object.keys(visemeMixes);
const isViseme = (name: string) => /^viseme_/i.test(name);

export function targetNames(mesh: Mesh, primitive: Primitive): string[] {
  const count = primitive.targets?.length ?? 0;
  return [mesh.extras?.targetNames, primitive.extras?.targetNames]
    .find(names => names?.length === count && names.every(name => typeof name === 'string')) ?? [];
}

function arkitSlots(names: string[]): Map<string, number> {
  const slots = new Map<string, number>();
  const duplicates = new Set<string>();
  for (const [index, name] of names.entries()) {
    const canonical = arkitName(name);
    if (!canonical || duplicates.has(canonical)) continue;
    if (slots.has(canonical)) {
      slots.delete(canonical);
      duplicates.add(canonical);
    } else {
      slots.set(canonical, index);
    }
  }
  return slots;
}

type AppendAccessor = (values: Float64Array, type: 'SCALAR' | 'VEC3', position?: boolean) => number;

function appendMorphs(glb: Glb, primitive: Primitive, names: string[], slots: Map<string, number>, originalCount: number, append: AppendAccessor) {
  const vertexAccessor = glb.gltf.accessors?.[primitive.attributes.POSITION];
  if (!vertexAccessor || vertexAccessor.type !== 'VEC3' || !Number.isSafeInteger(vertexAccessor.count) || vertexAccessor.count < 1) {
    throw new Error('Primitive has no valid base POSITION accessor');
  }
  const targets = primitive.targets ?? [];
  const semantics = ['POSITION'];
  if (targets.some(target => target.NORMAL !== undefined)) semantics.push('NORMAL');
  const deltas = new Map<number, Float64Array>();
  const zeros = new Map<string, number>();
  const size = vertexAccessor.count * 3;
  const additions: Target[] = [];
  for (const [viseme, mix] of Object.entries(visemeMixes)) {
    const existing = targets[names.indexOf(viseme)];
    const target: Target = { ...existing };
    for (const semantic of semantics) {
      if (existing?.[semantic] !== undefined) continue;
      const sum = new Float64Array(size);
      for (const [name, weight] of existing ? [] : Object.entries(mix)) {
        const slot = slots.get(name);
        const accessor = slot === undefined ? undefined : targets[slot][semantic];
        if (accessor === undefined) continue;
        let delta = deltas.get(accessor);
        if (!delta) {
          delta = readAccessor(glb, accessor, 'VEC3');
          if (delta.length !== size) throw new Error(`Morph accessor ${accessor} has the wrong vertex count`);
          deltas.set(accessor, delta);
        }
        for (let i = 0; i < size; i++) sum[i] += delta[i] * weight;
      }
      if (sum.some(value => value !== 0)) {
        target[semantic] = append(sum, 'VEC3', semantic === 'POSITION');
      } else {
        const zero = zeros.get(semantic) ?? append(sum, 'VEC3', semantic === 'POSITION');
        zeros.set(semantic, zero);
        target[semantic] = zero;
      }
    }
    additions.push(target);
  }
  // A primitive with no source targets still needs one slot per mesh weight.
  primitive.targets = [
    ...(targets.length ? targets : Array.from({ length: originalCount }, () => additions[0])),
    ...additions,
  ];
}

function extendWeightAnimations(glb: Glb, changed: Map<number, number>, append: AppendAccessor) {
  const { gltf } = glb;
  for (const animation of gltf.animations ?? []) {
    const replacements = new Map<string, number>();
    for (const channel of animation.channels) {
      if (channel.target.path !== 'weights' || channel.target.node === undefined) continue;
      const mesh = gltf.nodes?.[channel.target.node]?.mesh;
      const originalCount = mesh === undefined ? undefined : changed.get(mesh);
      if (originalCount === undefined) continue;
      const key = `${channel.sampler}/${originalCount}`;
      let replacement = replacements.get(key);
      if (replacement === undefined) {
        const sampler = animation.samplers[channel.sampler];
        const weights = readAccessor(glb, sampler.output, 'SCALAR');
        const keys = gltf.accessors?.[sampler.input]?.count;
        const groups = (keys ?? 0) * (sampler.interpolation === 'CUBICSPLINE' ? 3 : 1);
        if (groups < 1 || weights.length !== groups * originalCount) throw new Error('Invalid weight animation output length');
        const stride = originalCount + visemeNames.length;
        const extended = new Float64Array(groups * stride);
        for (let i = 0; i < groups; i++) extended.set(weights.subarray(i * originalCount, (i + 1) * originalCount), i * stride);
        replacement = animation.samplers.push({ ...sampler, output: append(extended, 'SCALAR') }) - 1;
        replacements.set(key, replacement);
      }
      channel.sampler = replacement;
    }
  }
}

function appender(glb: Glb) {
  const { gltf } = glb;
  const binParts = [glb.bin];
  let byteLength = glb.bin.length;
  const append: AppendAccessor = (values, type, position = false) => {
    const buffer = Buffer.alloc(values.length * 4);
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (const [index, value] of values.entries()) {
      const rounded = Math.fround(value);
      if (!Number.isFinite(rounded)) throw new Error('Non-finite value in generated accessor');
      buffer.writeFloatLE(rounded, index * 4);
      if (position) {
        const axis = index % 3;
        min[axis] = Math.min(min[axis], rounded);
        max[axis] = Math.max(max[axis], rounded);
      }
    }
    if (byteLength % 4) binParts.push(Buffer.alloc(aligned(byteLength) - byteLength));
    byteLength = aligned(byteLength);
    const bufferView = (gltf.bufferViews ??= []).push({
      buffer: 0, byteOffset: byteLength, byteLength: buffer.length, ...(type === 'VEC3' ? { target: 34962 } : {}),
    }) - 1;
    byteLength += buffer.length;
    binParts.push(buffer);
    return (gltf.accessors ??= []).push({
      bufferView, componentType: 5126, count: values.length / (type === 'VEC3' ? 3 : 1), type,
      ...(position ? { min, max } : {}),
    }) - 1;
  };
  function finish() {
    if (binParts.length === 1) return;
    const buffers = (gltf.buffers ??= []);
    if (buffers[0]?.uri !== undefined) throw new Error('The first buffer must be embedded to add morph targets');
    buffers[0] = { ...buffers[0], byteLength };
    glb.bin = Buffer.concat(binParts, byteLength);
  }
  return { append, finish };
}

export function prepareAvatar(input: Glb) {
  const gltf = structuredClone(input.gltf);
  const glb = { ...input, gltf };
  const { append, finish } = appender(glb);

  const changed = new Map<number, number>();
  const warnings: string[] = [];
  let primitives = 0;
  for (const [index, mesh] of (gltf.meshes ?? []).entries()) {
    const names = mesh.primitives.map(primitive => targetNames(mesh, primitive));
    const withArkit = names.filter(list => list.some(arkitName));
    const first = withArkit.find(list => !list.some(isViseme));
    if (!first) {
      const incomplete = names.some(list => visemeNames.some(name => name !== 'viseme_sil' && !list.includes(name)));
      if (incomplete && names.some(list => list.some(isViseme))) {
        warnings.push(`${mesh.name ?? `mesh ${index}`} has existing visemes and incomplete speech coverage`);
      }
      continue;
    }
    const originalCount = first.length;
    if (mesh.primitives.some(primitive => primitive.targets?.length && primitive.targets.length !== originalCount)) {
      throw new Error(`${mesh.name ?? `Mesh ${index}`} has inconsistent morph target counts`);
    }
    const canonicalSlots = arkitSlots(first);
    const shared = first.map((name, slot) => {
      const canonical = arkitName(name);
      return canonical && canonicalSlots.get(canonical) === slot ? canonical : name;
    });
    if (names.some(list => list.length && list.some((name, slot) => (arkitName(name) ?? name) !== (arkitName(first[slot]) ?? first[slot])))) {
      warnings.push(`${mesh.name ?? `mesh ${index}`} has different per-primitive names for shared morph slots`);
    }
    for (const [primitiveIndex, primitive] of mesh.primitives.entries()) {
      const own = names[primitiveIndex];
      appendMorphs(glb, primitive, own, arkitSlots(own), originalCount, append);
      if (primitive.extras?.targetNames) {
        // Keep original slot indices for weights and animations. The appended
        // slots have the same viseme indices across all primitives.
        const oldNames = own.map((name, slot) => isViseme(name) ? shared[slot] : name);
        primitive.extras.targetNames = [...(oldNames.length ? oldNames : shared), ...visemeNames];
      }
      primitives++;
    }
    mesh.extras = { ...mesh.extras, targetNames: [...shared, ...visemeNames] };
    mesh.weights = extendWeights(mesh.weights ?? Array<number>(originalCount).fill(0), originalCount);
    changed.set(index, originalCount);
  }

  for (const node of gltf.nodes ?? []) {
    const count = node.mesh === undefined ? undefined : changed.get(node.mesh);
    if (node.weights && count !== undefined) node.weights = extendWeights(node.weights, count);
  }
  extendWeightAnimations(glb, changed, append);
  finish();
  return { glb, meshes: changed.size, primitives, warnings, ...renameBones(gltf) };
}

// Add jaw movement to the existing vowels, preserving their lip shapes.
// Keep rounded U and closed consonants from the source rig.
export function widenSpeechVowels(input: Glb) {
  if (input.gltf.asset.extras?.speechVowelsWidened === true) return { glb: input, targets: 0 };
  const gltf = structuredClone(input.gltf);
  const glb = { ...input, gltf };
  const { append, finish } = appender(glb);
  let targets = 0;
  for (const mesh of gltf.meshes ?? []) {
    for (const primitive of mesh.primitives) {
      const names = targetNames(mesh, primitive);
      const jaw = primitive.targets?.[names.indexOf('jawOpen')];
      if (jaw?.POSITION === undefined) continue;
      const jawPosition = readAccessor(input, jaw.POSITION, 'VEC3');
      if (!jawPosition.some(value => value !== 0)) continue;
      const jawNormal = jaw.NORMAL === undefined ? undefined : readAccessor(input, jaw.NORMAL, 'VEC3');
      for (const [name, weight] of Object.entries(vowelJawOffsets)) {
        const target = primitive.targets?.[names.indexOf(name)];
        if (target?.POSITION === undefined) continue;
        target.POSITION = addJaw(target.POSITION, jawPosition, weight, true);
        if (target.NORMAL !== undefined && jawNormal) {
          target.NORMAL = addJaw(target.NORMAL, jawNormal, weight, false);
        }
        targets++;
      }
    }
  }
  if (targets > 0) gltf.asset.extras = { ...gltf.asset.extras, speechVowelsWidened: true };
  finish();
  return { glb, targets };

  function addJaw(index: number, jaw: Float64Array, weight: number, position: boolean): number {
    const delta = readAccessor(input, index, 'VEC3');
    if (delta.length !== jaw.length) throw new Error(`Vowel and jaw morph layouts differ at accessor ${index}`);
    for (let i = 0; i < delta.length; i++) delta[i] += weight * jaw[i];
    return append(delta, 'VEC3', position);
  }
}

function extendWeights(weights: number[], originalCount: number): number[] {
  if (weights.length !== originalCount) throw new Error('Weight count does not match morph targets');
  return [...weights, ...visemeNames.map(() => 0)];
}

function missingBones(gltf: Gltf, joints: number[]): string[] {
  const names = new Set(joints.map(index => gltf.nodes?.[index]?.name));
  return talkingHeadBones.filter(name => !names.has(name));
}

function printReport(gltf: Gltf) {
  for (const [index, mesh] of (gltf.meshes ?? []).entries()) {
    for (const [primitiveIndex, primitive] of mesh.primitives.entries()) {
      if (!primitive.targets?.length) continue;
      const names = targetNames(mesh, primitive);
      const arkit = [...new Set(names.map(arkitName).filter(name => name !== undefined))];
      const visemes = names.filter(isViseme);
      console.log(`  ${mesh.name ?? `mesh ${index}`} primitive ${primitiveIndex} (${primitive.targets.length} targets)`);
      console.log(`    ARKit: ${arkit.join(', ') || 'none'}`);
      console.log(`    Visemes: ${visemes.join(', ') || 'none'}`);
    }
  }
  for (const [index, skin] of (gltf.skins ?? []).entries()) {
    console.log(`  Skin ${index} joints: ${skin.joints.map(joint => gltf.nodes?.[joint]?.name ?? `#${joint}`).join(', ')}`);
    console.log(`    Missing TalkingHead joints: ${missingBones(gltf, skin.joints).join(', ') || 'none'}`);
  }
}

async function main() {
  const [input, output, ...flags] = process.argv.slice(2);
  if (!input || !output || input.startsWith('--') || output.startsWith('--')
    || flags.some(flag => flag !== '--report' && flag !== '--open-vowels')) {
    throw new Error('Usage: npx tsx scripts/avatar-prep.ts <in.glb> <out.glb> [--report] [--open-vowels]');
  }
  const original = parseGlb(await readFile(input));
  const result = prepareAvatar(original);
  const speech = flags.includes('--open-vowels') ? widenSpeechVowels(result.glb) : undefined;
  if (speech?.targets === 0 && speech.glb.gltf.asset.extras?.speechVowelsWidened !== true) {
    throw new Error('No vowel targets with a usable jawOpen position found');
  }
  const prepared = speech?.glb ?? result.glb;
  await writeFile(output, writeGlb(prepared));
  console.log(`Wrote ${output}. Added ${visemeNames.length} visemes per primitive to ${result.primitives} primitive(s) across ${result.meshes} mesh(es). Renamed ${result.renamed.length} joint(s).`);
  if (speech) console.log(`Increased jaw opening on ${speech.targets} vowel targets.`);
  const missing = missingBones(prepared.gltf, jointIndices(prepared.gltf));
  console.log(`Missing TalkingHead joints: ${missing.join(', ') || 'none'}`);
  for (const warning of [...result.warnings, ...result.ambiguous.map(name => `ambiguous joint ${name}`)]) {
    console.warn(`Warning: ${warning}`);
  }
  if (flags.includes('--report')) {
    console.log('Input');
    printReport(original.gltf);
    console.log('Output');
    printReport(prepared.gltf);
    for (const rename of result.renamed) console.log(`  ${rename}`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main().catch(error => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
