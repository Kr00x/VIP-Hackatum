import { readFileSync } from 'node:fs';
import { Box3, Group, Matrix4, Quaternion, Vector3 } from 'three';
import { alignHospital, skipHospitalNode } from '../hospitalRoom.ts';

const assetUrl = new URL('../../../public/rooms/hospital/scene.gltf', import.meta.url);
const asset = JSON.parse(readFileSync(assetUrl, 'utf8'));
const check = process.argv.includes('--check');
const alignment = new Group();
alignHospital(alignment);
const overall = new Box3();
const rows = [];
const point = vector => vector.toArray().map(value => Number(value.toFixed(3))).join(', ');
let triangles = 0;

function visit(index, parent, hidden = false) {
  const node = asset.nodes[index];
  hidden ||= skipHospitalNode(node.name ?? '');
  const local = node.matrix ? new Matrix4().fromArray(node.matrix) : new Matrix4().compose(
    new Vector3().fromArray(node.translation ?? [0, 0, 0]),
    new Quaternion().fromArray(node.rotation ?? [0, 0, 0, 1]),
    new Vector3().fromArray(node.scale ?? [1, 1, 1]),
  );
  const world = parent.clone().multiply(local);
  const bounds = new Box3();
  let faces = 0;
  for (const primitive of asset.meshes[node.mesh]?.primitives ?? []) {
    const position = asset.accessors[primitive.attributes.POSITION];
    bounds.union(new Box3(new Vector3().fromArray(position.min), new Vector3().fromArray(position.max)).applyMatrix4(world));
    if ((primitive.mode ?? 4) === 4) faces += (asset.accessors[primitive.indices]?.count ?? position.count) / 3;
  }
  triangles += faces;
  for (const child of node.children ?? []) bounds.union(visit(child, world, hidden));
  if (node.name && !bounds.isEmpty()) rows.push({ name: node.name, bounds, faces, hidden });
  return bounds;
}

for (const root of asset.scenes[asset.scene ?? 0].nodes) overall.union(visit(root, new Matrix4()));
const floor = rows.find(row => row.name === 'Cube_Floor_0')?.bounds;
const ceiling = rows.find(row => row.name === 'Plane.003_CEILING_0')?.bounds;
if (floor && ceiling) {
  const delta = ceiling.getCenter(new Vector3()).sub(floor.getCenter(new Vector3()));
  const axis = ['x', 'y', 'z'].reduce((best, key) => Math.abs(delta[key]) > Math.abs(delta[best]) ? key : best);
  console.log(`Up-axis guess: ${delta[axis] > 0 ? '+' : '-'}${axis.toUpperCase()}`);
}
console.log(`World bounds: [${point(overall.min)}] ... [${point(overall.max)}]; ${triangles} triangles`);
console.log('Aligned world bounds by mesh (conservative):');
for (const { name, bounds, faces, hidden } of rows) {
  if (!faces) continue;
  const aligned = bounds.clone().applyMatrix4(alignment.matrix);
  console.log(`${name}: [${point(aligned.min)}] ... [${point(aligned.max)}] (${faces}${hidden ? ', hidden' : ''})`);
}

if (check) await import('./check-layout.mjs');
