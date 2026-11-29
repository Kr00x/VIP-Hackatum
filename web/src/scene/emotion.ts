import { MathUtils, Mesh, MeshPhysicalMaterial, Quaternion, Raycaster, SphereGeometry, Vector3, type Object3D } from 'three';
import type { CaseFile, Mood, RelativeEmotion } from '../../../shared/types';
import { GFX_BASE } from './gfx';

// Descriptions also come from generated cases. Unknown personalities keep a quiet, neutral posture.
export function demeanorOf(patient: CaseFile['patient']) {
  const text = (patient.personality + ' ' + patient.speechStyle).toLowerCase();
  if (/downplay|dry humo[u]?r|stoic|deflect/.test(text)) return 'stoic';
  if (/irritable|impatient|blunt|defensive/.test(text) || patient.baselineMood === 'angry') return 'guarded';
  if (/embarrass|self-conscious|shy|reserved/.test(text)) return 'reserved';
  if (/anxious|chatty|worried|talkative/.test(text) || patient.baselineMood === 'fear') return 'anxious';
  return 'calm';
}

export const demeanors = {
  // Lean and chin are radians. Breathing, gaze and gesture periods are milliseconds.
  stoic:   { lean: -0.10, chin: -0.09, elbows: 0.35, lap: 0.24, breath: 5200, gaze: 6600, contact: 0.47, gesture: 4300, beat: 0.46 },
  guarded: { lean: 0.04, chin: -0.08, elbows: 0.34, lap: 0.50, breath: 3800, gaze: 4900, contact: 0.74, gesture: 2600, beat: 0.80 },
  reserved:{ lean: 0.06, chin: 0.05, elbows: 0.14, lap: 0.25, breath: 3900, gaze: 4400, contact: 0.40, gesture: 3800, beat: 0.52 },
  anxious: { lean: 0.10, chin: 0.03, elbows: 0.20, lap: 0.27, breath: 3350, gaze: 3800, contact: 0.64, gesture: 2500, beat: 0.88 },
  calm:    { lean: 0.02, chin: 0.02, elbows: 0.19, lap: 0.44, breath: 4600, gaze: 5700, contact: 0.68, gesture: 3600, beat: 0.58 },
};

export const expressions = {
  calm: { mood: 'neutral', curl: 0, dip: 0, morphs: {} },
  worried: { mood: 'fear', curl: 0.06, dip: 0.06, morphs: { browInnerUp: 0.75, mouthFrown: 0.21 } },
  sad: { mood: 'sad', curl: 0.13, dip: 0.16, morphs: { browInnerUp: 0.76, mouthFrown: 0.53, eyeLookDown: 0.43 } },
  crying: { mood: 'sad', curl: 0.21, dip: 0.20, morphs: { browInnerUp: 0.93, mouthFrown: 0.65, eyeLookDown: 0.60, eyeSquint: 0.38 } },
  angry: { mood: 'angry', curl: 0.06, dip: 0.12, morphs: { browDown: 0.73, eyeSquint: 0.32, mouthFrown: 0.28 } },
  relieved: { mood: 'happy', curl: -0.06, dip: -0.03, morphs: { browInnerUp: 0.23, mouthSmile: 0.54 } },
} satisfies Record<RelativeEmotion, { mood: Mood; curl: number; dip: number; morphs: Record<string, number> }>;

export function setMorph(avatar: any, name: string, value: number | null) {
  const target = avatar.mtAvatar?.[name];
  if (!target) return false;
  target.realtime = value;
  target.needsUpdate = true;
  return true;
}

export function createTears(root: Object3D) {
  const head = root.getObjectByName('Head');
  if (!head) return;
  const face = root.getObjectByName('AvatarHead') ?? root.getObjectByName('Wolf3D_Head');
  const ray = new Raycaster();
  // Sample the actual cheek in head-local coordinates once. The drops then travel with the head.
  function cheekDepths(origin: Vector3) {
    if (GFX_BASE || !head || !(face instanceof Mesh)) return;
    const forward = head.localToWorld(new Vector3(0, 0, -1)).sub(head.localToWorld(new Vector3())).normalize();
    face.updateWorldMatrix(true, false);
    const depths: number[] = [];
    for (const t of [0, 0.5, 1]) {
      const start = new Vector3(origin.x + Math.sign(origin.x) * (0.006 + 0.009 * t),
        origin.y - 0.011 - 0.047 * t, origin.z + 0.12);
      ray.set(head.localToWorld(start), forward);
      const hit = ray.intersectObject(face, false)[0];
      if (!hit) return;
      depths.push(head.worldToLocal(hit.point).z + 0.0016);
    }
    return depths;
  }
  const geometry = new SphereGeometry(1, 12, 8);
  const material = new MeshPhysicalMaterial({
    color: '#b9edff', emissive: '#44778d', emissiveIntensity: 0.35,
    roughness: 0.12, clearcoat: 1, metalness: 0.2, transparent: true, opacity: 0.92, depthWrite: false,
  });
  const drops = ['LeftEye', 'RightEye'].flatMap((name, index) => {
    const eye = head.getObjectByName(name);
    if (!eye) return [];
    const origin = head.worldToLocal(eye.getWorldPosition(new Vector3()));
    const drop = new Mesh(geometry, material);
    drop.visible = false;
    drop.position.copy(origin);
    drop.scale.setScalar(0.004);
    head.add(drop);
    // The Julia cheek has a deeper curve than David's, visible in the GLB mesh.
    const depth = Math.abs(origin.x) > 0.033 ? 0.024 : 0.015;
    return [{ drop, origin, delay: 330 * index, depth, cheek: cheekDepths(origin) }];
  });

  return {
    update(age?: number) {
      for (const { drop, origin, delay, depth, cheek } of drops) {
        drop.visible = age !== undefined && age >= delay;
        if (age === undefined || !drop.visible) continue;
        const progress = ((age - delay) % 1380) / 1380;
        const size = Math.min(1, progress * 13, (1 - progress) * 9);
        drop.position.set(
          origin.x + Math.sign(origin.x) * (0.012 + 0.006 * progress),
          origin.y - 0.024 - 0.046 * progress,
          origin.z + depth + Math.sin(progress * Math.PI) * 0.006 - progress * progress * 0.008,
        );
        drop.scale.set(0.0042 * size, (0.010 + progress * 0.004) * size, 0.004 * size);
        if (cheek) {
          const segment = progress < 0.5 ? 0 : 1;
          drop.position.set(origin.x + Math.sign(origin.x) * (0.006 + 0.009 * progress),
            origin.y - 0.011 - 0.047 * progress, MathUtils.lerp(cheek[segment], cheek[segment + 1], progress * 2 - segment));
          drop.scale.set(0.003 * size, (0.005 + progress * 0.003) * size, 0.0022 * size);
        }
      }
    },
    dispose() {
      for (const { drop } of drops) drop.removeFromParent();
      geometry.dispose();
      material.dispose();
    },
  };
}

export function createCheekWipe(root: Object3D) {
  const head = root.getObjectByName('Head');
  const neck = head?.parent;
  const chest = neck?.parent;
  const upper = root.getObjectByName('RightArm');
  const lower = root.getObjectByName('RightForeArm');
  const hand = root.getObjectByName('RightHand');
  if (!head || !neck || !chest || !upper || !lower || !hand) return;
  const cheekHeight = neck.position.y + head.position.y;
  const cheekDepth = neck.position.z + head.position.z;
  const shoulder = new Vector3();
  const wrist = new Vector3();
  const elbow = new Vector3();
  const direction = new Vector3();
  const outward = new Vector3();
  const current = new Vector3();
  const target = new Vector3();
  const rotation = new Quaternion();
  const parent = new Quaternion();

  function aim(bone: Object3D, child: Object3D, at: Vector3, weight: number) {
    bone.getWorldPosition(current);
    bone.parent!.getWorldQuaternion(parent).invert();
    target.copy(at).sub(current).applyQuaternion(parent).normalize();
    current.copy(child.position).normalize().applyQuaternion(bone.quaternion);
    rotation.setFromUnitVectors(current, target).multiply(bone.quaternion);
    bone.quaternion.slerp(rotation, weight);
  }

  return (age: number) => {
    const progress = (age - 2150) / 1550;
    if (progress <= 0 || progress >= 1) return;
    const weight = MathUtils.smoothstep(Math.min(progress, 1 - progress), 0, 0.28);
    // Anchor the reach to the upper torso so gaze cannot steer the hand.
    wrist.set(-0.10, cheekHeight + 0.028 - 0.045 * progress, cheekDepth + 0.145);
    chest.localToWorld(wrist);
    upper.getWorldPosition(shoulder);
    const a = lower.position.length();
    const b = hand.position.length();
    direction.copy(wrist).sub(shoulder);
    const reach = MathUtils.clamp(direction.length(), Math.abs(a - b) + 0.001, a + b - 0.001);
    direction.normalize();
    outward.set(-1, -0.8, 0.2).applyQuaternion(root.quaternion);
    outward.addScaledVector(direction, -outward.dot(direction)).normalize();
    const along = (a * a + reach * reach - b * b) / (2 * reach);
    elbow.copy(shoulder).addScaledVector(direction, along)
      .addScaledVector(outward, Math.sqrt(Math.max(0, a * a - along * along)));
    wrist.copy(shoulder).addScaledVector(direction, reach);
    aim(upper, lower, elbow, weight);
    aim(lower, hand, wrist, weight);
  };
}
