import { MathUtils, Mesh, MeshPhysicalMaterial, Quaternion, SphereGeometry, Vector3, type Object3D } from 'three';
import type { Mood, RelativeEmotion } from '../../../shared/types';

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
    return [{ drop, origin, delay: 330 * index, depth }];
  });

  return {
    update(age?: number) {
      for (const { drop, origin, delay, depth } of drops) {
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
