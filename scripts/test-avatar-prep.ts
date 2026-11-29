import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseGlb, prepareAvatar, readAccessor, renameBones, talkingHeadBones, targetNames, visemeNames, widenSpeechVowels, writeGlb } from './avatar-prep';
import { vowelJawOffsets } from '../shared/avatars';

function testBones() {
  const nodes = [
    ...talkingHeadBones.map((name, index) => ({ name: `mixamorig${index % 2 ? '_' : ':'}${name}` })),
    { name: 'mixamorig:Hips' }, // A non-joint must be left alone.
  ];
  const joints = talkingHeadBones.map((_, i) => i);
  const result = renameBones({ asset: { version: '2.0' }, nodes, skins: [{ joints }, { joints: [0] }] });
  assert.equal(result.renamed.length, talkingHeadBones.length);
  assert.deepEqual(result.ambiguous, []);
  assert.deepEqual(nodes.map(node => node.name), [...talkingHeadBones, 'mixamorig:Hips']);

  const aliases = ['pelvis', 'spine_01', 'spine_02', 'spine_03', 'eye_l', 'upperarm_r', 'index_02_r', 'custom_joint'];
  const aliased = aliases.map(name => ({ name }));
  renameBones({ asset: { version: '2.0' }, nodes: aliased, skins: [{ joints: aliases.map((_, i) => i) }] });
  assert.deepEqual(aliased.map(node => node.name), ['Hips', 'Spine', 'Spine1', 'Spine2', 'LeftEye', 'RightArm', 'RightHandIndex2', 'custom_joint']);

  const ambiguousNodes = ['mixamorig:Head', 'mixamorig_Head', 'mixamorig:LeftEye', 'LeftEye'].map(name => ({ name }));
  const ambiguous = renameBones({ asset: { version: '2.0' }, nodes: ambiguousNodes, skins: [{ joints: [0, 1, 2] }] });
  assert.equal(ambiguous.ambiguous.length, 2);
  assert.equal(ambiguous.renamed.length, 0);
  assert.equal(ambiguousNodes[0].name, 'mixamorig:Head');
}

function testAccessorLayouts() {
  const bin = Buffer.alloc(73);
  [-32768, 16384, 32767].forEach((value, axis) => bin.writeInt16LE(value, 2 + axis * 2));
  bin.fill(127, 10, 16); // Sparse data must replace this second interleaved vertex.
  bin[16] = 1;
  [0, -32768, 16384].forEach((value, axis) => bin.writeInt16LE(value, 20 + axis * 2));
  bin.set([127, 0, 128], 28);
  bin.writeInt16LE(2, 32);
  bin.writeFloatLE(1, 52);
  [.25, .5, .75, 1].forEach((weight, index) => bin.writeFloatLE(weight, 56 + index * 4));

  const input = parseGlb(writeGlb({ bin, gltf: {
    asset: { version: '2.0' },
    buffers: [{ byteLength: bin.length }],
    bufferViews: [
      { buffer: 0, byteLength: 16, byteStride: 8 },
      { buffer: 0, byteOffset: 16, byteLength: 1 },
      { buffer: 0, byteOffset: 20, byteLength: 6 },
      { buffer: 0, byteOffset: 28, byteLength: 3 },
      { buffer: 0, byteOffset: 32, byteLength: 16, byteStride: 8 },
      { buffer: 0, byteOffset: 48, byteLength: 8 },
      { buffer: 0, byteOffset: 56, byteLength: 16 },
    ],
    accessors: [
      { type: 'VEC3', componentType: 5126, count: 2, min: [0, 0, 0], max: [0, 0, 0] },
      { type: 'VEC3', componentType: 5122, count: 2, normalized: true, bufferView: 0, byteOffset: 2,
        sparse: { count: 1, indices: { bufferView: 1, componentType: 5121 }, values: { bufferView: 2 } } },
      { type: 'VEC3', componentType: 5120, count: 2, normalized: true,
        sparse: { count: 1, indices: { bufferView: 1, componentType: 5121 }, values: { bufferView: 3 } } },
      { type: 'VEC3', componentType: 5122, count: 2, bufferView: 4 },
      { type: 'SCALAR', componentType: 5126, count: 2, bufferView: 5, min: [0], max: [1] },
      { type: 'SCALAR', componentType: 5126, count: 4, bufferView: 6 },
    ],
    meshes: [{ primitives: [
      { attributes: { POSITION: 0, NORMAL: 0 }, targets: [{ POSITION: 1, NORMAL: 2 }, { POSITION: 3 }],
        extras: { targetNames: ['blendShape1.JAWOPEN', 'ARKit_mouthStretch_L'] } },
      { attributes: { POSITION: 0 }, targets: [{ POSITION: 1 }, { POSITION: 3 }],
        extras: { targetNames: ['ARKit_jawOpen', 'mouthStretchLeft'] } },
    ] }],
    nodes: [{ mesh: 0, weights: [.25, .5] }],
    animations: [{ channels: [{ sampler: 0, target: { node: 0, path: 'weights' } }], samplers: [{ input: 4, output: 5 }] }],
  } }));
  const converted = prepareAvatar(input);
  assert.equal(converted.primitives, 2);
  const result = parseGlb(writeGlb(converted.glb));
  const { gltf } = result;
  const mesh = gltf.meshes![0];
  assert.deepEqual(mesh.extras?.targetNames, ['jawOpen', 'mouthStretchLeft', ...visemeNames]);
  assert.deepEqual(mesh.weights, Array(17).fill(0));
  const zeroVisemes = Array(15).fill(0);
  assert.deepEqual(gltf.nodes![0].weights, [.25, .5, ...zeroVisemes]);
  const animation = gltf.animations![0];
  const output = animation.samplers[animation.channels[0].sampler].output;
  assert.deepEqual([...readAccessor(result, output, 'SCALAR')], [.25, .5, ...zeroVisemes, .75, 1, ...zeroVisemes]);
  assert.deepEqual(result.bin.subarray(0, 73), input.bin);
  assert.equal(gltf.bufferViews![7].byteOffset, 76);

  const aaSlot = mesh.extras.targetNames.indexOf('viseme_aa');
  for (const primitive of mesh.primitives) {
    assert.equal(primitive.targets?.length, 17);
    assert.equal(primitive.extras?.targetNames?.length, 17);
    const position = primitive.targets![aaSlot].POSITION;
    const expected = [-.3, .4 * (16384 / 32767), .4, 0, -.4, .4 * (16384 / 32767)].map(Math.fround);
    assert.deepEqual([...readAccessor(result, position, 'VEC3')], expected);
    assert.deepEqual(gltf.accessors![position].min, [expected[0], expected[4], expected[5]]);
    assert.deepEqual(gltf.accessors![position].max, [0, expected[1], expected[2]]);
  }
  const normal = mesh.primitives[0].targets![aaSlot].NORMAL;
  assert.deepEqual([...readAccessor(result, normal, 'VEC3')], [0, 0, 0, .4, 0, -.4].map(Math.fround));
  assert.equal(mesh.primitives[1].targets![aaSlot].NORMAL, undefined);

  const widened = widenSpeechVowels(result);
  assert.equal(widened.targets, 8);
  assert.equal(widenSpeechVowels(widened.glb).targets, 0);
  for (const [i, primitive] of mesh.primitives.entries()) {
    const output = widened.glb.gltf.meshes![0].primitives[i];
    const names = targetNames(mesh, primitive);
    const jaw = primitive.targets![names.indexOf('jawOpen')];
    for (const [slot, name] of names.entries()) {
      const weight = Object.entries(vowelJawOffsets).find(([key]) => key === name)?.[1];
      const target = primitive.targets![slot];
      if (weight === undefined) {
        assert.deepEqual(output.targets![slot], target);
        continue;
      }
      for (const key of Object.keys(target)) {
        if (jaw[key] === undefined) continue;
        const before = readAccessor(result, target[key], 'VEC3');
        const delta = readAccessor(result, jaw[key], 'VEC3');
        const after = readAccessor(widened.glb, output.targets![slot][key], 'VEC3');
        assert.ok(after.every((v, j) => Math.abs(v - weight * delta[j] - before[j]) < 1e-6), name);
      }
    }
  }

  const mixed = input.gltf.meshes![0].primitives[1];
  mixed.extras!.targetNames = ['ARKit_jawOpen', 'viseme_aa'];
  const mixedResult = prepareAvatar(input);
  const mixedMesh = mixedResult.glb.gltf.meshes![0];
  assert.equal(mixedResult.warnings.length, 1);
  assert.equal(mixedMesh.primitives[1].targets![aaSlot].POSITION, mixed.targets![1].POSITION);
  assert.deepEqual(mixedMesh.primitives[1].extras?.targetNames?.slice(2), visemeNames);
  assert.notEqual(mixedMesh.primitives[0].targets![aaSlot].POSITION, mixed.targets![1].POSITION);
}

const magnitude = (array: Float64Array, vertex: number) => Math.hypot(...array.subarray(vertex * 3, vertex * 3 + 3));
function peak(array: Float64Array) {
  let max = 0;
  for (let vertex = 0; vertex < array.length / 3; vertex++) max = Math.max(max, magnitude(array, vertex));
  return max;
}

async function testDavid() {
  const david = await readFile(new URL('../web/public/avatars/david.glb', import.meta.url));
  const original = parseGlb(david);
  const stripped = parseGlb(david);
  const originalVisemeMeshes: number[] = [];
  for (const [meshIndex, mesh] of stripped.gltf.meshes!.entries()) {
    const names = mesh.extras?.targetNames;
    if (!names?.some(name => name.startsWith('viseme_'))) continue;
    originalVisemeMeshes.push(meshIndex);
    const keep = names.flatMap((name, index) => name.startsWith('viseme_') ? [] : [index]);
    for (const primitive of mesh.primitives) {
      const targets = primitive.targets!;
      primitive.targets = keep.map(index => targets[index]);
    }
    if (mesh.weights) mesh.weights = keep.map(index => mesh.weights![index]);
    mesh.extras!.targetNames = keep.map(index => names[index]);
  }

  const converted = prepareAvatar(stripped);
  const result = parseGlb(writeGlb(converted.glb));
  const { gltf } = result;
  assert.equal(converted.meshes, originalVisemeMeshes.length);
  assert.equal(converted.renamed.length, 0);
  assert.equal(gltf.meshes!.length, original.gltf.meshes!.length);
  const restoredMeshes: number[] = [];
  for (const [meshIndex, mesh] of gltf.meshes!.entries()) {
    const originalMesh = original.gltf.meshes![meshIndex];
    assert.equal(mesh.primitives.length, originalMesh.primitives.length);
    for (const [primitiveIndex, primitive] of mesh.primitives.entries()) {
      const originalPrimitive = originalMesh.primitives[primitiveIndex];
      const base = readAccessor(result, primitive.attributes.POSITION, 'VEC3');
      assert.deepEqual(base, readAccessor(original, originalPrimitive.attributes.POSITION, 'VEC3'));
      const names = targetNames(mesh, primitive);
      if (!originalVisemeMeshes.includes(meshIndex)) {
        assert.deepEqual(primitive, originalPrimitive);
        continue;
      }
      assert.deepEqual(names.filter(name => name.startsWith('viseme_')), visemeNames);
      assert.equal(mesh.weights!.length, primitive.targets!.length);
      assert.deepEqual(mesh.weights!.slice(-15), Array(15).fill(0));
      for (const viseme of visemeNames) {
        const target = primitive.targets![names.indexOf(viseme)];
        assert.equal(readAccessor(result, target.POSITION, 'VEC3').length, base.length);
        if (target.NORMAL !== undefined) assert.equal(readAccessor(result, target.NORMAL, 'VEC3').length, base.length);
      }
    }
    if (mesh.extras?.targetNames?.some(name => name.startsWith('viseme_'))) restoredMeshes.push(meshIndex);
  }
  assert.deepEqual(restoredMeshes, originalVisemeMeshes);
  assert.equal(prepareAvatar(result).meshes, 0);

  const headIndex = gltf.meshes!.findIndex(mesh => mesh.name === 'Wolf3D_Head');
  assert.ok(headIndex >= 0);
  function headDeltas(glb: ReturnType<typeof parseGlb>, viseme: string) {
    const mesh = glb.gltf.meshes![headIndex];
    const primitive = mesh.primitives[0];
    const slot = targetNames(mesh, primitive).indexOf(viseme);
    assert.ok(slot >= 0);
    return readAccessor(glb, primitive.targets![slot].POSITION, 'VEC3');
  }

  const originals = visemeNames.map(name => headDeltas(original, name));
  const peaks = originals.map(peak);
  // Use a fixed mask of head vertices moved appreciably by any original speech viseme.
  const mouth = Array.from({ length: originals[0].length / 3 }, (_, i) => i)
    .filter(vertex => originals.some((delta, index) => magnitude(delta, vertex) > peaks[index] * .05));
  assert.ok(mouth.length > 0 && mouth.length < originals[0].length / 3);
  const table = visemeNames.map((name, index) => {
    const expected = originals[index];
    const actual = headDeltas(result, name);
    const max = peak(actual);
    let dot = 0;
    let expectedSquared = 0;
    let actualSquared = 0;
    for (const vertex of mouth) {
      for (let axis = 0; axis < 3; axis++) {
        const component = vertex * 3 + axis;
        dot += expected[component] * actual[component];
        expectedSquared += expected[component] ** 2;
        actualSquared += actual[component] ** 2;
      }
    }
    const ratio = peaks[index] ? max / peaks[index] : undefined;
    const normProduct = Math.sqrt(expectedSquared * actualSquared);
    const cosine = normProduct ? dot / normProduct : undefined;
    if (name === 'viseme_sil') {
      assert.equal(peaks[index], 0);
      assert.equal(max, 0);
    } else {
      assert.ok(ratio !== undefined && ratio >= .6 && ratio <= 1.5, `${name} peak ratio ${ratio} outside 0.6–1.5`);
      assert.ok(cosine !== undefined && cosine > .5, `${name} mouth displacement cosine ${cosine} must exceed .5`);
    }
    return {
      viseme: name.slice(7), originalPeak: peaks[index].toFixed(5), synthesizedPeak: max.toFixed(5),
      peakRatio: ratio?.toFixed(3) ?? '—', mouthCosine: cosine?.toFixed(3) ?? '—',
    };
  });
  console.log(`David head POSITION deltas (${mouth.length} mouth-region vertices for cosine)`);
  console.table(table);
  console.log(`Restored ${visemeNames.length} visemes on ${restoredMeshes.length} meshes. Vertex counts and positions match.`);
}

testBones();
testAccessorLayouts();
await testDavid();
console.log('Bone aliases, sparse and interleaved accessors, and weight animations passed.');
