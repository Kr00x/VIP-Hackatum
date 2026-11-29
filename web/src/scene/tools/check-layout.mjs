// Run: npx tsx web/src/scene/tools/check-layout.mjs
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import {
  Box3, Euler, Mesh, PerspectiveCamera, Raycaster, Texture, TextureLoader, Triangle, Vector3,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { comfortGesture } from '../avatarPose.ts';
import { createRoom } from '../room.ts';
import { prepareHospital } from '../hospitalRoom.ts';
import { createPatient } from '../patient.ts';
import {
  cameraFar, cameraFov, cameraNear, clinicEntryRoute, clinicGaitRoute, frames, hallwayStartFor, mirrorComfortGesture, openDoorAngle,
  relativeRoute, relativeSpot, roomFrames, wardWalkIn,
} from '../layout.ts';

const args = new Set(process.argv.slice(2));
globalThis.window = { location: { search: '?room=procedural' } };
globalThis.self = globalThis;
globalThis.document = { createElement: () => ({ getContext: () => null }) };
globalThis.ProgressEvent = class extends Event {};
TextureLoader.prototype.load = () => new Texture();

const publicDir = new URL('../../../public/', import.meta.url);
const vendor = new URL('../../../../vendor/TalkingHead/modules/talkinghead.mjs', import.meta.url);
const fetchOriginal = globalThis.fetch;
globalThis.fetch = async (request, options) => {
  const url = new URL(request instanceof Request ? request.url : request);
  if (url.origin !== 'http://scene.test') return fetchOriginal(request, options);
  return new Response(await readFile(new URL(url.pathname.slice(1), publicDir)));
};

const loader = new GLTFLoader();
// Texture delivery has no bearing on skinned vertices or world-space room bounds.
loader.register(() => ({ name: 'geometry-audit', loadTexture: () => Promise.resolve(new Texture()) }));
const assetPath = 'rooms/hospital/';
const asset = await readFile(new URL(assetPath + 'scene.gltf', publicDir), 'utf8');
const scan = prepareHospital((await loader.parseAsync(asset, 'http://scene.test/' + assetPath)).scene);

// Exercise the production shell swap with both successful and failed loading.
const loadOriginal = GLTFLoader.prototype.loadAsync;
const warnOriginal = console.warn;
const infoOriginal = console.info;
let warnings = 0;
window.location.search = '';
console.warn = () => { warnings++; };
console.info = () => {};
try {
  GLTFLoader.prototype.loadAsync = async () => { throw new Error('simulated missing GLTF'); };
  const fallback = createRoom('bed', () => assert.fail('Missing scan cannot be shown'));
  fallback.setWardInterior(true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(fallback.group.getObjectByName('Procedural room shell').visible, true);
  assert.equal(warnings, 1);
  fallback.dispose();

  const model = await loader.parseAsync(asset, 'http://scene.test/' + assetPath);
  GLTFLoader.prototype.loadAsync = async () => model;
  const changes = [];
  const ward = createRoom('bed', visible => changes.push(visible));
  const shell = ward.group.getObjectByName('Procedural room shell');
  ward.setWardInterior(true);
  assert.equal(shell.visible, true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(shell.visible, false);
  ward.setWardInterior(false);
  assert.equal(shell.visible, true);
  assert.deepEqual(changes, [true, false]);
  ward.dispose();
} finally {
  GLTFLoader.prototype.loadAsync = loadOriginal;
  console.warn = warnOriginal;
  console.info = infoOriginal;
  window.location.search = '?room=procedural';
}
const talkingHead = await readFile(vendor, 'utf8');
const source = talkingHead.match(/'straight':\s*\{\s*standing: true,\s*props:\s*(\{[\s\S]*?\n\s*\})\s*\},/)?.[1];
if (!source) throw new Error('TalkingHead straight pose was not found');
const straight = { props: Function('return (' + source + ')')() };
const gestureSource = talkingHead.split('this.gestureTemplates = {')[1]?.match(/'side':\s*(\{[\s\S]*?\n\s*\}),/)?.[1];
if (!gestureSource) throw new Error('TalkingHead side gesture was not found');
const sideGesture = comfortGesture(straight.props, Function('return (' + gestureSource + ')')());
const mirroredSide = Object.fromEntries(Object.entries(sideGesture).map(([key, { x, y, z }]) => [
  key.startsWith('Left') ? key.replace('Left', 'Right') : key.replace('Right', 'Left'), { x, y: -y, z: -z },
]));
const casesDir = new URL('../../../../cases/', import.meta.url);
const patientCase = JSON.parse(await readFile(new URL('stroke-truck-driver.json', casesDir), 'utf8'));

function applyPose(root, props) {
  for (const [property, { x, y, z }] of Object.entries(props)) {
    const [bone, key] = property.split('.');
    const target = root.getObjectByName(bone);
    if (!target) throw new Error('Missing avatar bone ' + bone);
    if (key === 'rotation') target.quaternion.setFromEuler(new Euler(x, y, z));
    else target.position.set(x, y, z);
  }
}

const avatars = [];
for (const name of ['david', 'julia', 'mpfb', 'tom', 'linda', 'margaret', 'frank']) {
  const bytes = await readFile(new URL('avatars/' + name + '.glb', publicDir));
  const { scene } = await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
  scene.traverse(object => { if (object.isBone) object.name = object.name.replaceAll('mixamorig', ''); });
  const root = scene.getObjectByName('Armature') ?? scene;
  root.removeFromParent();
  root.scale.setScalar(1);
  avatars.push({ name, root });
}

const ground = new Set(['Floor', 'Cube_Floor_0', 'Threshold']);
const wallName = 'Cube_wall2_0';
const errors = new Set();
const stats = { minClearance: Infinity, maxNdcX: 0, maxNdcY: 0 };
const point = v => v.toArray().map(n => n.toFixed(3)).join(', ');
const describe = box => '[' + point(box.min) + '] … [' + point(box.max) + ']';
const vector = new Vector3();
const ray = new Raycaster();

function auditWorld(root) {
  root.updateMatrixWorld(true);
  const meshes = [];
  const obstacles = [];
  root.traverseVisible(mesh => {
    if (!(mesh instanceof Mesh)) return;
    meshes.push(mesh);
    const box = new Box3().setFromObject(mesh, true);
    if (args.has('--bounds')) console.log(mesh.name, describe(box));
    if (ground.has(mesh.name)) return;
    if (mesh.name !== wallName) {
      obstacles.push({ mesh, box });
      return;
    }
    // The concave shell is one glTF mesh. Preserve its openings by bounding
    // the individual triangles instead of filling the entire room with one AABB.
    const { index, attributes: { position } } = mesh.geometry;
    for (let i = 0; i < (index?.count ?? position.count); i += 3) {
      const box = new Box3();
      for (let j = 0; j < 3; j++) box.expandByPoint(vector
        .fromBufferAttribute(position, index ? index.getX(i + j) : i + j).applyMatrix4(mesh.matrixWorld));
      obstacles.push({ mesh, box });
    }
  });
  return { meshes, obstacles };
}

function distance(a, b) {
  return Math.hypot(
    Math.max(0, a.min.x - b.max.x, b.min.x - a.max.x),
    Math.max(0, a.min.y - b.max.y, b.min.y - a.max.y),
    Math.max(0, a.min.z - b.max.z, b.min.z - a.max.z),
  );
}

function clearance(label, box, obstacles, minimum, recordStanding = true) {
  for (const obstacle of obstacles) {
    const gap = distance(box, obstacle.box);
    if (minimum && recordStanding) stats.minClearance = Math.min(stats.minClearance, gap);
    if (gap < minimum - 0.0001 || box.intersectsBox(obstacle.box)) {
      errors.add(label + ' vs ' + obstacle.mesh.name + ' (' + gap.toFixed(3) + ' m)');
    }
  }
}

function intersectsAvatar(root, mesh) {
  // A patient resting forwards of the inclined bed frame can share its world
  // AABB. Resolve that broad-phase hit against the box in the prop's own axes.
  mesh.geometry.computeBoundingBox();
  const box = mesh.geometry.boundingBox.clone().expandByScalar(-0.001);
  const inverse = mesh.matrixWorld.clone().invert();
  const triangle = new Triangle();
  let hit = false;
  root.traverseVisible(part => {
    if (hit || !(part instanceof Mesh)) return;
    const matrix = inverse.clone().multiply(part.matrixWorld);
    const { index, attributes: { position } } = part.geometry;
    for (let i = 0; i < (index?.count ?? position.count); i += 3) {
      part.getVertexPosition(index ? index.getX(i) : i, triangle.a).applyMatrix4(matrix);
      part.getVertexPosition(index ? index.getX(i + 1) : i + 1, triangle.b).applyMatrix4(matrix);
      part.getVertexPosition(index ? index.getX(i + 2) : i + 2, triangle.c).applyMatrix4(matrix);
      if (box.intersectsTriangle(triangle)) { hit = true; break; }
    }
  });
  return hit;
}

function boundsFor(avatar, position, yaw) {
  avatar.root.position.copy(position);
  avatar.root.rotation.y = yaw;
  avatar.root.updateMatrixWorld(true);
  return new Box3().setFromObject(avatar.root, true);
}

function faceAnchor(root) {
  const anchor = root.getObjectByName('Head').getWorldPosition(new Vector3());
  anchor.y += 0.095;
  return anchor;
}

function corners(box) {
  return [box.min.x, box.max.x].flatMap(x => [box.min.y, box.max.y].flatMap(y =>
    [box.min.z, box.max.z].map(z => new Vector3(x, y, z))));
}

function checkFrame(label, view, place, setting, group, anchors, world, otherPeople = []) {
  for (const aspect of [16 / 9, 16 / 10]) {
    const camera = new PerspectiveCamera(cameraFov(aspect, place, setting, group), aspect, cameraNear, cameraFar);
    for (const x of [-0.115, 0, 0.115]) for (const y of [-0.095, 0.095]) for (const z of [0, 0.065]) {
      const offset = new Vector3(x, y, z).clampLength(0, 0.15);
      camera.position.copy(view.position).add(offset);
      camera.lookAt(view.target);
      camera.updateMatrixWorld();
      for (const { point, sightline } of anchors) {
        const projected = point.clone().project(camera);
        const ndcX = Math.abs(projected.x);
        const ndcY = Math.abs(projected.y);
        stats.maxNdcX = Math.max(stats.maxNdcX, ndcX);
        stats.maxNdcY = Math.max(stats.maxNdcY, ndcY);
        if (ndcX >= 1 || ndcY >= 1 || Math.abs(projected.z) >= 1) {
          errors.add(label + ' clipped at ' + aspect);
        }
        if (!sightline) continue;
        const direction = point.clone().sub(camera.position);
        ray.far = direction.length() - 0.075;
        ray.set(camera.position, direction.normalize());
        const hit = ray.intersectObjects(world.meshes, false)[0];
        if (hit) errors.add(label + ' occluded by ' + hit.object.name);
        for (const box of otherPeople) {
          const hit = ray.ray.intersectBox(box, vector);
          if (hit && camera.position.distanceTo(hit) < ray.far) errors.add(label + ' occluded by another avatar');
        }
      }
    }
  }
}

const standing = [];
for (const avatar of avatars) {
  applyPose(avatar.root, straight.props);
  const b = boundsFor(avatar, new Vector3(), 0);
  const hips = avatar.root.getObjectByName('Hips');
  hips.position.y -= b.min.y;
  standing.push({ ...avatar, hipsY: hips.position.y });
}

function relativeAt(avatar, at, eye, gesture) {
  applyPose(avatar.root, straight.props);
  if (gesture) applyPose(avatar.root, gesture);
  avatar.root.getObjectByName('Hips').position.y = avatar.hipsY;
  const yaw = Math.atan2(eye.x - at.x, eye.z - at.z);
  const box = boundsFor(avatar, at, yaw);
  const face = faceAnchor(avatar.root);
  const crown = avatar.root.getObjectByName('HeadTop_End')?.getWorldPosition(new Vector3()) ?? face.clone();
  crown.y += 0.06;
  return { box, face, crown };
}

function patientAt(avatar, setting, upright) {
  const head = {
    armature: avatar.root, poseTemplates: { straight }, mtAvatar: {}, animMoods: {}, animQueue: [], stopGesture() {},
    async playPose(name) { applyPose(avatar.root, this.poseTemplates[name].props); },
  };
  avatar.root.rotation.set(0, 0, 0);
  const patient = createPatient(head, patientCase, setting);
  if (upright) patient.bodyAction('sit_up');
  patient.update(1000, false);
  avatar.root.updateMatrixWorld(true);
  return { box: new Box3().setFromObject(avatar.root, true), face: faceAnchor(avatar.root), patient };
}

function checkRelativeView(label, view, place, setting, world, actors) {
  for (const [slot, actor] of actors.entries()) {
    clearance(label + ' relative ' + slot, actor.box, world.obstacles, 0.15);
    const others = actors.filter(other => other !== actor).map(other => other.box);
    for (const box of others) if (box.intersectsBox(actor.box)) errors.add(label + ' relatives intersect');
    const anchors = [actor.face, actor.crown].map(point => ({ point, sightline: true }));
    anchors.push(...corners(actor.box).map(point => ({ point, sightline: false })));
    checkFrame(label + ' relative ' + slot, view, place, setting, true, anchors, world, others);
  }
}

function checkRoute(label, avatar, path, obstacles, otherPeople, chairContact = false) {
  for (let i = 1; i < path.length; i++) {
    const from = path[i - 1];
    const to = path[i];
    const heading = Math.atan2(to.x - from.x, to.z - from.z);
    applyPose(avatar.root, straight.props);
    avatar.root.getObjectByName('Hips').position.y = avatar.hipsY;
    // Rotate the actual skinned box to the direction of travel.
    const body = boundsFor(avatar, new Vector3(), heading);
    const limit = Math.ceil(from.distanceTo(to) / 0.025);
    for (let step = 0; step <= limit; step++) {
      const sample = vector.clone().lerpVectors(from, to, step / limit);
      const box = body.clone().translate(sample);
      const nearby = chairContact && sample.distanceTo(clinicGaitRoute[0]) < 0.48
        ? obstacles.filter(o => !o.mesh.name.startsWith('Patient chair'))
        : obstacles;
      clearance(label + ' segment ' + i, box, nearby, 0);
      if (otherPeople.some(other => box.intersectsBox(other))) errors.add(label + ' crosses another relative');
    }
  }
}

function checkDoors(room) {
  const corridor = room.group.getObjectByName('Ward corridor');
  corridor.updateWorldMatrix(true, true);
  const parts = mesh => ({ mesh, box: new Box3().setFromObject(mesh) });
  const walls = corridor.children.filter(child => child.name === 'Wall').map(parts);
  const skirting = corridor.children.filter(child => child.name === 'Skirting').map(parts);
  const frames = corridor.children.filter(child => /^(Door jamb|Door header)$/.test(child.name)).map(parts);
  for (const door of corridor.children.filter(child => child.name === 'Door' && child !== room.door)) {
    const leaf = parts(door.getObjectByName('Door leaf'));
    clearance('Corridor door leaf', leaf.box, [...walls, ...skirting, ...frames], 0.005, false);
  }
  for (const trim of frames.slice(3)) {
    clearance('Corridor ' + trim.mesh.name, trim.box, [...walls, ...skirting], 0.005, false);
  }
  for (const face of corridor.children.filter(child => /^Room \d|^Sanitizer$/.test(child.name))) {
    clearance(face.name, parts(face).box, walls, 0.005, false);
  }
  const threshold = parts(corridor.getObjectByName('Threshold'));
  const leaf = room.door.getObjectByName('Door leaf');
  for (let i = 0; i <= 90; i++) {
    room.setDoorAngle(i * openDoorAngle / 90);
    room.door.updateWorldMatrix(true, true);
    clearance('Patient door during swing', parts(leaf).box, [...walls, ...frames, threshold], 0.005, false);
  }
  room.setDoorAngle(0);
}

for (const setting of ['bed', 'desk']) {
  const room = createRoom(setting, () => {});
  checkDoors(room);
  for (const scanned of setting === 'bed' ? [false, true] : [false]) {
    const label = setting + (scanned ? ' / scan' : ' / procedural');
    if (scanned) {
      room.group.getObjectByName('Procedural room shell').visible = false;
      room.group.add(scan);
    }
    const world = auditWorld(room.group);
    if (scanned) {
      const scanMeshes = new Set(auditWorld(scan).meshes);
      const obstacles = world.obstacles.filter(o => scanMeshes.has(o.mesh));
      for (const mesh of world.meshes.filter(mesh => /^(Bed|Backrest|Mattress|Blanket|Pillow|Footboard|Visitor chair|Monitor|Door)/.test(mesh.name))) {
        clearance('Procedural prop ' + mesh.name, new Box3().setFromObject(mesh, true), obstacles, 0);
      }
    }
    for (const [i, avatar] of standing.entries()) {
      for (const standUp of [false, true]) {
        const view = {
          position: roomFrames[setting].position.clone().add(new Vector3(0, standUp ? 0.35 : 0, 0)),
          target: roomFrames[setting].target.clone().add(new Vector3(0, standUp ? 0.14 : 0, 0)),
        };
        const poseLabel = label + (standUp ? ' standing viewer' : ' seated viewer') + ' ' + avatar.name;
        const actorsAt = lift => [0, 1].map(slot => relativeAt(standing[(i + slot) % standing.length],
          relativeSpot('room', setting, slot).add(new Vector3(0, 0, lift)), view.position));
        const actors = actorsAt(0);
        checkRelativeView(poseLabel, view, 'room', setting, world, actors);
        checkRelativeView(poseLabel + ' closer', view, 'room', setting, world, actorsAt(0.10));
        for (const slot of [0, 1]) {
          const gestures = mirrorComfortGesture('room', setting, slot) ? [sideGesture, mirroredSide] : [sideGesture];
          for (const pose of gestures) for (const step of [0, 0.10]) {
            const at = relativeSpot('room', setting, slot).add(new Vector3(0, 0, step));
            const gesture = relativeAt(standing[(i + slot) % standing.length], at, view.position, pose);
            clearance(poseLabel + ' gesture ' + slot, gesture.box, world.obstacles, 0.15);
            if (gesture.box.intersectsBox(actors[1 - slot].box)) errors.add(poseLabel + ' gesture crosses another avatar');
          }
        }
        for (const upright of setting === 'bed' ? [false, true] : [false]) {
          const patient = patientAt(avatar, setting, upright);
          const supports = setting === 'bed'
            ? new Set(['Mattress', 'Backrest mattress', 'Blanket', 'Pillow'])
            : new Set(['Patient chair seat']);
          for (const o of world.obstacles) {
            if (supports.has(o.mesh.name) || !o.box.intersectsBox(patient.box)) continue;
            if (/Backrest frame|Patient chair legs/.test(o.mesh.name) && !intersectsAvatar(avatar.root, o.mesh)) continue;
            errors.add(poseLabel + ' patient vs ' + o.mesh.name);
          }
          if (patient.box.min.y < -0.005) errors.add(poseLabel + ' patient below the floor');
          for (const actor of actors) if (patient.box.intersectsBox(actor.box)) errors.add(poseLabel + ' patient and relative intersect');
          for (const group of [false, true]) checkFrame(poseLabel + ' patient', view, 'room', setting, group,
            [{ point: patient.face, sightline: true }], world, group ? actors.map(actor => actor.box) : []);
          patient.patient.clear();
        }
      }
    }
    room.setDoorAngle(openDoorAngle);
    const open = auditWorld(room.group);
    if (setting === 'bed') {
      const cameraPath = wardWalkIn(frames.door.position, roomFrames.bed.position);
      const people = standing.flatMap(avatar => [0, 1].map(slot => relativeAt(avatar,
        relativeSpot('room', setting, slot), roomFrames.bed.position).box));
      for (const point of cameraPath.getPoints(240)) {
        // Allow the webcam parallax shift throughout the corridor-to-bed shot.
        const box = new Box3().setFromCenterAndSize(point, new Vector3(0.25, 0.21, 0.15));
        clearance(label + ' walk-in camera', box, open.obstacles, 0);
        if (people.some(person => box.intersectsBox(person))) errors.add(label + ' walk-in camera crosses relative');
      }
    }
    for (const avatar of standing) {
      const spot = slot => relativeSpot('room', setting, slot);
      const actors = [0, 1].map(slot => relativeAt(avatar, spot(slot), roomFrames[setting].position).box);
      for (const slot of [0, 1]) {
        const path = relativeRoute(setting, spot(slot));
        checkRoute(label + ' ' + avatar.name + ' arrival ' + slot, avatar, path, open.obstacles, [actors[1 - slot]]);
        checkRoute(label + ' ' + avatar.name + ' departure ' + slot, avatar, [...path].reverse(), open.obstacles, [actors[1 - slot]]);
      }
      if (setting === 'desk') {
        checkRoute(avatar.name + ' clinic entry', avatar, clinicEntryRoute, open.obstacles, actors, true);
        checkRoute(avatar.name + ' clinic gait', avatar, clinicGaitRoute, world.obstacles, actors, true);
      }
    }
    room.setDoorAngle(0);
    if (scanned) room.group.remove(scan);
  }
  const world = auditWorld(room.group);
  for (const avatar of standing) {
    const pair = (place, view) => [0, 1].map(slot => relativeAt(avatar,
      relativeSpot(place, setting, slot), view.position));
    checkRelativeView('side room ' + avatar.name, frames.aside, 'aside', setting, world, pair('aside', frames.aside));
    checkRelativeView('hallway ' + avatar.name, frames.hallway, 'hallway', setting, world, pair('hallway', frames.hallway));
    for (const slot of [0, 1]) {
      const start = hallwayStartFor(slot);
      const end = relativeSpot('hallway', setting, slot);
      checkRelativeView('hallway entrance ' + avatar.name, frames.hallway, 'hallway', setting, world, [
        relativeAt(avatar, start, frames.hallway.position),
      ]);
      const from = relativeAt(avatar, start, frames.hallway.position).box;
      const to = from.clone().translate(end.clone().sub(start));
      clearance('hallway approach ' + avatar.name, from.union(to), world.obstacles, 0);
    }
  }
  checkFrame('door', frames.door, 'door', setting, false, [
    { point: room.door.position.clone().add(new Vector3(0.77, 1.2, -0.08)), sightline: true },
  ], world);
  room.dispose();
}

if (errors.size) {
  console.error([...errors].join('\n'));
  process.exitCode = 1;
}
console.log('Minimum standing clearance: ' + stats.minClearance.toFixed(3) + ' m. Maximum |NDC|: '
  + stats.maxNdcX.toFixed(3) + ' × ' + stats.maxNdcY.toFixed(3));
