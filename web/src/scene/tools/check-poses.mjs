// Run: npx tsx web/src/scene/tools/check-poses.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PerspectiveCamera, Quaternion, Scene, Texture, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { TalkingHead } from '../../../../vendor/TalkingHead/modules/talkinghead.mjs';
import { configureRelativePose } from '../avatarPose.ts';
import { createCheekWipe } from '../emotion.ts';
import { frames, relativeSpot } from '../layout.ts';
import { createPatient } from '../patient.ts';
import { bedTop, chairTop } from '../room.ts';

const publicDir = new URL('../../../public/', import.meta.url);
const loadCase = async name => JSON.parse(await readFile(new URL('../../../../cases/' + name + '.json', import.meta.url)));
const hospitalCase = await loadCase('stroke-son-hallway');
const clinicCase = await loadCase('tia-teacher-anxious');
const surface = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }) };
globalThis.window = { innerWidth: 1280, innerHeight: 720 };
globalThis.self = globalThis;
const originalLoad = GLTFLoader.prototype.loadAsync;
GLTFLoader.prototype.loadAsync = async function (url) {
  this.register(() => ({ name: 'geometry-only', loadTexture: () => Promise.resolve(new Texture()) }));
  const bytes = await readFile(new URL(url.slice(1), publicDir));
  return this.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
};

class TestHead extends TalkingHead {
  initAudioGraph() {
    this.audioCtx = { resume() {}, suspend() {} };
  }
}

async function avatar(url, body = 'M') {
  const head = new TestHead(surface, {
    avatarOnly: true, avatarOnlyScene: new Scene(), avatarOnlyCamera: new PerspectiveCamera(55, 16 / 9),
    ttsEndpoint: null, lipsyncModules: [],
  });
  await head.showAvatar({ url, body });
  return head;
}

function assertPose(head, key) {
  assert.equal(head.poseName, key);
  assert.equal(head.poseTarget.template, head.poseTemplates[key]);
}

function advance(head, elapsed, afterFrame = () => {}) {
  for (let time = 0; time < elapsed; time += 250) {
    head.animate(250);
    afterFrame();
  }
}

try {
  const frank = await avatar(hospitalCase.patient.avatar.url);
  await frank.playPose('straight', null, Infinity);
  frank.setMood('neutral');
  assert(Number.isFinite(frank.animQueue.find(entry => entry.template.name === 'pose').ts[0]));

  const linda = await avatar('/avatars/linda.glb', 'F');
  for (const [head, c, setting, poses] of [
    [frank, hospitalCase, 'bed', ['vip-bed', 'vip-upright']],
    [linda, clinicCase, 'desk', ['vip-chair']],
  ]) {
    const patient = createPatient(head, c, setting);
    for (const key of poses) {
      if (key === 'vip-upright') patient.bodyAction('sit_up');
      for (const mood of ['neutral', 'happy', 'angry', 'sad', 'fear', 'disgust', 'love', 'sleep']) {
        patient.setMood(mood);
        for (const action of [
          () => patient.showCue('tears_up'),
          () => patient.performExam('raise_arms'),
          () => head.playGesture('side', Infinity, false, 350),
          () => head.stopGesture(350),
        ]) {
          action();
          advance(head, 5500, () => {
            patient.update(250, false);
            assertPose(head, key);
          });
        }
        advance(head, 120000, () => {
          patient.update(250, false);
          assertPose(head, key);
        });
        const seatHeight = setting === 'bed' ? bedTop + 0.135 : chairTop + 0.134;
        assert(Math.abs(head.objectHips.position.y - seatHeight) < 0.001, key + ' hips left the seat');
      }
    }
    if (setting === 'bed') {
      patient.performExam('walk');
      assertPose(head, 'vip-upright');
      patient.bodyAction('lie_back');
      assertPose(head, 'vip-bed');
    } else {
      patient.performExam('walk');
      assertPose(head, 'straight');
      patient.setMood('sad');
      advance(head, 10000, () => patient.update(250, false));
      assertPose(head, 'vip-chair');
    }
    patient.clear();
    head.stop();
  }

  const tom = await avatar('/avatars/tom.glb');
  // Read the GLB rest rotations directly: showAvatar applies a pose to the bones.
  const restRotation = async (name, bone) => {
    const bytes = await readFile(new URL('avatars/' + name + '.glb', publicDir));
    const { nodes } = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)));
    return new Quaternion().fromArray(nodes.find(node => node.name === bone).rotation);
  };
  for (const bone of ['LeftArm', 'RightArm', 'LeftShoulder']) {
    const difference = (await restRotation('tom', bone)).angleTo(await restRotation('david', bone));
    assert(difference > 0.1, bone + ' uses a different rest rotation');
    console.log(bone + ' rest rotation difference: ' + (difference * 180 / Math.PI).toFixed(1) + '°');
  }
  await configureRelativePose(tom);
  // Hold breathing still while comparing camera inputs at different times.
  tom.mtAvatar.chestInhale.fixed = 0;
  tom.armature.position.copy(relativeSpot('hallway', 'bed', 0));
  tom.armature.rotation.y = Math.atan2(frames.hallway.position.x - tom.armature.position.x,
    frames.hallway.position.z - tom.armature.position.z);
  advance(tom, 3000);
  const camera = tom.camera;
  const armBones = ['LeftArm', 'RightArm', 'LeftForeArm', 'RightForeArm'].map(name => tom.armature.getObjectByName(name));
  const armRotations = () => armBones.map(bone => bone.getWorldQuaternion(new Quaternion()));
  const armPositions = () => armBones.map(bone => bone.getWorldPosition(new Vector3()));
  const wipe = createCheekWipe(tom.armature);
  const gaze = offset => {
    camera.position.copy(frames.hallway.position).add(offset);
    camera.lookAt(frames.hallway.target);
    camera.updateMatrixWorld();
    const random = Math.random;
    try {
      Math.random = () => 0.5;
      tom.lookAt(640, 340, 1400);
    } finally {
      Math.random = random;
    }
    advance(tom, 1000, () => assertPose(tom, 'straight'));
  };
  gaze(new Vector3());
  const arms = armRotations();
  const positions = armPositions();
  const headRotation = tom.objectHead.quaternion.clone();
  wipe(2850);
  const wiping = armRotations();
  gaze(new Vector3(0.115, -0.095, 0.065));
  const headAngle = headRotation.angleTo(tom.objectHead.quaternion);
  assert(headAngle > 0.001, 'Camera movement should change head rotation: ' + headAngle);
  armRotations().forEach((rotation, i) => assert(rotation.angleTo(arms[i]) < 0.001));
  armPositions().forEach((point, i) => assert(point.distanceTo(positions[i]) < 0.001));
  wipe(2850);
  armRotations().forEach((rotation, i) => assert(rotation.angleTo(wiping[i]) < 0.001));

  tom.speakWithHands();
  assert(!tom.animQueue.some(entry => entry.template.name === 'talkinghands'));
  tom.playGesture('vip-comfort', Infinity, false, 320);
  advance(tom, 1000, () => assertPose(tom, 'straight'));
  assert(armRotations()[0].angleTo(arms[0]) > 0.1);
  tom.stopGesture(0);
  tom.stop();
  console.log('Seated poses held across all eight moods, including cues, exams, gestures and explicit posture changes. Tom’s arms stayed fixed under camera gaze.');
} finally {
  GLTFLoader.prototype.loadAsync = originalLoad;
}
