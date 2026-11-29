import { Euler, Object3D, Quaternion, Vector3 } from 'three';
import type { BodyAction, CaseFile, CueType, Deficit, ExamTest, Mood, Setting } from '../../../shared/types';
import { disableMoodPoses } from './avatarPose';
import { bedOrigin, clinicGaitRoute, patientChair } from './layout';
import { bedBackAngle, bedReclineZ, bedTop, chairTop } from './room';
import { createTears, demeanorOf, demeanors, setMorph } from './emotion';
import { GFX_BASE } from './gfx';
import { bus } from '../bus';

type Posture = 'bed' | 'upright' | 'chair' | 'standing';
type Side = 'Left' | 'Right';
const sides: Side[] = ['Left', 'Right'];
const ease = (x: number) => {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
};
const envelope = (age: number, duration: number) => Math.min(ease(age / 450), ease((duration - age) / 450));

export function createPatient(head: any, c: CaseFile, setting: Setting, speakingRelativeHead?: () => Object3D | undefined) {
  const armature: Object3D = head.armature;
  armature.position.copy(setting === 'bed' ? bedOrigin : patientChair);
  const hips = armature.getObjectByName('Hips');
  const tears = createTears(armature);
  const bones = new Map<string, Object3D>();
  armature.traverse(bone => bones.set(bone.name, bone));
  const baseline = setting === 'bed' ? 'bed' : 'chair';
  const symptoms = new Set(c.symptoms);
  const findings = new Map(c.exam.map(finding => [finding.test, finding.deficit]));
  const point = new Vector3();
  const direction = new Vector3();
  const up = new Vector3(0, 1, 0);
  const parentRotation = new Quaternion();
  const correction = new Quaternion();
  const identity = new Quaternion();
  const euler = new Euler();
  let posture: Posture = baseline;
  let seatWeight = 0;
  let seatY = setting === 'bed' ? bedTop + 0.10 : chairTop + 0.10;
  let seatZ = 0;
  let elapsed = 0;
  let mood = c.patient.baselineMood;
  const demeanor = demeanorOf(c.patient);
  const profile = demeanors[demeanor];
  let trustTarget = c.trust.start;
  let trust = trustTarget;
  let softenedAt = -Infinity;
  let moodAt = 0;
  let moodStrength = 1;
  let speechAt = 0;
  let speechWeight = 0;
  let breathPhase = 0;
  let newsAt = -Infinity;
  const newsDuration = 6900;
  const heldPose = new Map<Object3D, Quaternion>();
  const listenerPosition = new Vector3();
  let cue: { type: CueType; start: number; duration: number } | undefined;
  let exam: { test: ExamTest; start: number; deficit: Deficit } | undefined;
  let speaking = false;
  let walk: { route: Vector3[]; start: number; limp: boolean } | undefined;
  let turnedAway = false;
  let turn = 0;
  let entryStride: number | undefined;
  const applied = new Set<string>();
  const unsubscribe = GFX_BASE ? [] : [
    bus.on('trust:change', ({ value, delta }) => {
      trustTarget = Math.max(0, Math.min(100, value));
      if (delta >= 5) softenedAt = elapsed;
    }),
    bus.on('patient:state', state => {
      if (!state.badNewsDelivered || state.persona !== 'patient' || newsAt !== -Infinity) return;
      newsAt = elapsed;
      head.stopGesture(180);
      for (const name of ['Spine1', 'Neck', 'Head', 'LeftArm', 'LeftForeArm', 'RightArm', 'RightForeArm']) {
        const bone = bones.get(name);
        if (bone) heldPose.set(bone, bone.quaternion.clone());
      }
    }),
  ];

  disableMoodPoses(head);

  // TalkingHead's sitting template is a floor pose. Build chair and bed poses
  // from its standing template so its normal morphs, gestures and gaze still run.
  for (const seated of ['bed', 'upright', 'chair'] as const) {
    const props = { ...head.poseTemplates.straight.props };
    const recline = seated === 'bed' ? Math.PI / 2 - bedBackAngle : 0;
    props['Hips.position'] = { x: 0, y: seated === 'chair' ? chairTop + 0.1 : bedTop + 0.10, z: 0 };
    props['Hips.rotation'] = { x: 0, y: 0, z: 0 };
    props['Spine.rotation'] = { x: -recline * 0.82, y: 0, z: 0 };
    props['Spine1.rotation'] = { x: -recline * 0.18, y: 0, z: 0 };
    props['Spine2.rotation'] = { x: 0, y: 0, z: 0 };
    props['Neck.rotation'] = { x: recline * 0.45, y: 0, z: 0 };
    props['Head.rotation'] = { x: recline * 0.33, y: 0, z: 0 };
    for (const side of sides) {
      props[side + 'UpLeg.rotation'] = { x: seated === 'chair' ? -1.60 : -1.64, y: 0, z: Math.PI };
      props[side + 'Leg.rotation'] = { x: seated === 'chair' ? -1.45 : -0.015, y: 0, z: 0 };
      props[side + 'Foot.rotation'] = { x: seated === 'chair' ? 1.15 : 0.62, y: 0, z: 0 };
    }
    head.poseTemplates['vip-' + seated] = { sitting: true, props };
  }

  function pose(next: Posture) {
    posture = next;
    const key = next === 'standing' ? 'straight' : 'vip-' + next;
    void head.playPose(key, null, Infinity).catch((error: unknown) => {
      console.warn('[scene] Patient pose failed', error);
    });
  }

  function setMood(next: Mood) {
    if (!GFX_BASE && next === mood && head.moodName === next) return;
    mood = next;
    applyMood(next);
  }

  function applyMood(next: Mood) {
    head.setMood(next);
    moodAt = elapsed;
    moodStrength = 1;
  }

  function settleMood() {
    if (head.moodName === 'neutral' || head.moodName === 'sleep') return;
    const strength = 1 - 0.5 * ease((elapsed - moodAt - 2000) / 3500);
    if (strength === moodStrength || (strength !== 0.5 && Math.abs(strength - moodStrength) < 0.02)) return;
    moodStrength = strength;
    for (const [key, value] of Object.entries<number>(head.mood.baseline)) {
      head.setBaselineValue(key, value * strength);
    }
  }

  function gesture(name: string, seconds = 1.5, mirror = false) {
    head.playGesture(name, seconds, mirror, 350);
  }

  function showCue(type: CueType) {
    cue = { type, start: elapsed, duration: type === 'tears_up' ? 5500 : 2000 };
    applyMood(type === 'hesitates' || type === 'sighs' || type === 'tears_up' ? 'sad' : mood);
    if (type === 'rubs_arm' || type === 'fidgets') head.stopGesture(250);
  }

  function gazeOverride(): { x: number; y: number } | undefined {
    if (turnedAway) return { x: -1, y: 1 };
    if (exam?.test === 'follow_finger') {
      const age = elapsed - exam.start;
      const x = Math.sin(age / 480) * 0.85;
      return { x: exam.deficit === 'gaze_palsy' || symptoms.has('gaze_palsy') ? Math.max(-0.12, x) : x, y: -0.12 };
    }
    const newsAge = elapsed - newsAt;
    if (!GFX_BASE && !exam && newsAge < newsDuration) {
      if (newsAge < 650) return undefined;
      return demeanor === 'stoic' || demeanor === 'guarded' ? { x: 0.98, y: 0.12 } : { x: -0.23, y: 0.85 };
    }
    switch (cue?.type) {
      case 'looks_away': return { x: 0.95, y: 0.30 };
      case 'hesitates':
      case 'sighs':
      case 'quiet_voice': return { x: -0.22, y: 0.95 };
      case 'tears_up': return { x: 0.40, y: 0.55 };
    }
    if (GFX_BASE || exam) return;
    const listener = speakingRelativeHead?.();
    if (listener) {
      listener.getWorldPosition(listenerPosition).project(head.camera);
      return { x: listenerPosition.x / 0.88, y: (0.14 - listenerPosition.y / 2) / 0.34 };
    }
    if (speaking) return;
    const contact = Math.max(0.20, Math.min(0.94, profile.contact + (trust - c.trust.start) / 160));
    if ((elapsed % profile.gaze) / profile.gaze > contact) {
      return demeanor === 'stoic' || demeanor === 'guarded' ? { x: 0.25, y: -0.12 } : { x: -0.18, y: 0.15 };
    }
  }

  function performExam(test: ExamTest) {
    if (test === 'walk') {
      // Ward gait findings are reported in dialogue. The bedside avatar remains on the bed.
      if (!findings.has(test) || setting === 'bed' || walk || entryStride !== undefined) return;
      walk = {
        route: [armature.position.clone(), ...clinicGaitRoute.slice(1)],
        start: elapsed, limp: findings.get(test) === 'limp' || symptoms.has('limp'),
      };
      head.stopGesture(250);
      pose('standing');
    }
    const deficit = findings.get(test) ?? 'none';
    exam = { test, start: elapsed, deficit };
  }

  function bodyAction(action: BodyAction) {
    if (action === 'turn_away' || action === 'face_doctor') {
      turnedAway = action === 'turn_away';
      if (turnedAway) {
        exam = undefined;
        head.stopGesture(250);
      }
      return;
    }
    if (setting === 'bed' && (action === 'sit_up' || action === 'lie_back')) {
      exam = undefined;
      pose(action === 'sit_up' ? 'upright' : 'bed');
    }
  }

  function turnToward(yaw: number, dt: number) {
    const delta = yaw - armature.rotation.y;
    armature.rotation.y += Math.atan2(Math.sin(delta), Math.cos(delta)) * Math.min(1, dt / 130);
  }

  function stride(phase: number, strength: number, limp: boolean) {
    for (const side of sides) {
      const step = Math.sin(phase + (side === 'Left' ? 0 : Math.PI));
      const amplitude = limp && side === 'Left' ? 0.20 : 0.40;
      rotate(side + 'UpLeg', -step * amplitude * strength, 0, 0, true);
      rotate(side + 'Leg', -Math.max(0, -step) * amplitude * 1.25 * strength, 0, 0);
      rotate(side + 'Arm', 0, -step * 0.16 * strength, 0, true);
    }
    const bob = Math.abs(Math.sin(phase)) * (limp && Math.cos(phase) > 0 ? 0.049 : 0.024);
    armature.position.y = bob * strength;
  }

  function advanceWalking(dt: number) {
    if (!walk) return;
    const seconds = Math.max(0, (elapsed - walk.start - 700) / 1000);
    // Unequal steps cover less distance during the affected half of each stride.
    let distance = seconds * (walk.limp ? 0.72 : 0.91);
    if (walk.limp) distance -= Math.sin(seconds * 2 * Math.PI * 1.15) * 0.055;
    for (let i = 1; i < walk.route.length; i++) {
      const from = walk.route[i - 1];
      const to = walk.route[i];
      const length = from.distanceTo(to);
      if (distance >= length) {
        distance -= length;
        continue;
      }
      armature.position.lerpVectors(from, to, distance / length);
      turnToward(Math.atan2(to.x - from.x, to.z - from.z), dt);
      const phase = seconds * 2 * Math.PI * (walk.limp ? 1.15 : 1.0);
      stride(phase, Math.min(1, seconds * 5), walk.limp);
      return;
    }
    const { route } = walk;
    walk = undefined;
    armature.position.copy(route[route.length - 1]);
    armature.rotation.y = 0;
    pose(baseline);
  }

  function rotate(name: string, x: number, y: number, z: number, parentSpace = false) {
    const bone = bones.get(name);
    if (!bone) return;
    correction.setFromEuler(euler.set(x, y, z));
    if (parentSpace) bone.quaternion.premultiply(correction);
    else bone.quaternion.multiply(correction);
  }

  function aim(name: string, x: number, y: number, z: number, amount: number) {
    const bone = bones.get(name);
    if (!bone?.parent || amount <= 0) return;
    bone.parent.getWorldQuaternion(parentRotation).invert();
    direction.set(x, y, z).normalize().applyQuaternion(armature.quaternion).applyQuaternion(parentRotation);
    point.copy(up).applyQuaternion(bone.quaternion);
    correction.setFromUnitVectors(point, direction);
    correction.slerp(identity, 1 - amount);
    bone.quaternion.premultiply(correction);
  }

  function blend(key: string, value: number) {
    if (setMorph(head, key, value)) applied.add(key);
  }

  function animateDemeanor(dt: number, newsAge: number) {
    const openness = Math.max(-1, Math.min(1, (trust - c.trust.start) / 36));
    const softening = envelope(elapsed - softenedAt, 2400);
    const news = newsAge < newsDuration ? envelope(newsAge - 600, newsDuration - 600) : 0;
    const tearful = demeanor === 'reserved' || demeanor === 'anxious';
    const still = newsAge < 950 ? 1 - ease((newsAge - 600) / 350) : 0;
    const breathingPeriod = profile.breath * (1 - (tearful ? 0.43 : 0.08) * news);
    breathPhase = (breathPhase + dt * 2 * Math.PI / breathingPeriod) % (2 * Math.PI);
    const inhale = (0.5 - 0.5 * Math.cos(breathPhase)) * (1 - still);
    blend('chestInhale', inhale * (0.48 + news * 0.27));
    const lean = profile.lean + 0.19 * openness + 0.05 * softening;
    rotate('Spine1', lean - inhale * (0.027 + 0.045 * news), 0, demeanor === 'stoic' ? 0.045 : 0);
    rotate('Neck', profile.chin - openness * 0.20 - 0.08 * softening, 0, 0);

    const avert = demeanor === 'stoic' || demeanor === 'guarded';
    const shake = avert && newsAge > 2450 && newsAge < 4000
      ? Math.sin((newsAge - 2450) / 1550 * Math.PI * 4) * envelope(newsAge - 2450, 1550) * 0.14 : 0;
    rotate('Head', news * (avert ? 0.08 : 0.19), news * (avert ? 0.39 : -0.13) + shake, 0);
    if (news > 0) {
      blend('browInnerUp', news * (tearful ? 0.83 : 0.44));
      for (const side of sides) {
        blend((avert ? 'mouthPress' : 'mouthFrown') + side, news * (avert ? 0.68 : 0.46));
      }
      // Exhale in the pause only. The speech engine owns the jaw while the patient speaks.
      if (!speaking && newsAge < 2300) blend('jawOpen', 0.17 * envelope(newsAge - 850, 1450));
    } else if (openness < -0.15 && mood === 'neutral' && !cue) {
      for (const side of sides) blend('browDown' + side, -openness * 0.35);
    }

    const beatAge = (elapsed - speechAt) % profile.gesture;
    const beat = envelope(beatAge, 1600) * speechWeight * profile.beat * (1 - news) * (cue ? 0 : 1);
    const fidget = tearful && !cue ? envelope(elapsed % 4700, 1500) * (1 - news) * (1 - speechWeight) : 0;
    const speakingSide = symptoms.has('right_arm_drift') ? 'Left' : 'Right';
    for (const side of sides) {
      const sign = side === 'Left' ? 1 : -1;
      const lift = side === speakingSide ? beat : 0;
      const toChest = side === speakingSide && tearful ? news * 0.65 : 0;
      const elbow = profile.elbows + 0.20 * openness;
      const lap = profile.lap - 0.19 * openness;
      aim(side + 'Arm', sign * (elbow + lift * 0.36), -0.94, 0.39 + lift * 0.48, 0.96);
      aim(side + 'ForeArm', -sign * (lap - lift * 0.55), 0.05 + lift * 1.22 + toChest * 1.5,
        0.76 - toChest * 0.72, 0.96);
      if (side === speakingSide) rotate(side + 'Hand', -0.19 * lift, fidget * 0.19 * Math.sin(elapsed / 240), 0.22 * lift);
    }
    if (still > 0) {
      for (const [bone, rotation] of heldPose) bone.quaternion.slerp(rotation, still);
    } else if (heldPose.size) heldPose.clear();
  }

  function update(dt: number, lipSyncActive: boolean) {
    elapsed += dt;
    advanceWalking(dt);
    if (entryStride !== undefined) {
      stride(entryStride * Math.PI * 14, Math.min(1, entryStride * 10, (1 - entryStride) * 10), symptoms.has('limp'));
    }

    // TalkingHead balances the hips over the feet. Seated poses instead keep
    // the hips on the mattress or chair while the skeleton continues to animate.
    const seated = posture !== 'standing';
    seatWeight += ((seated ? 1 : 0) - seatWeight) * Math.min(1, dt / 105);
    if (seated) {
      seatY = posture === 'chair' ? chairTop + 0.134 : bedTop + 0.135;
      seatZ = posture === 'bed' ? bedReclineZ + 0.02 : 0.02;
    }
    if (hips && seatWeight > 0.001) {
      hips.position.x *= 1 - seatWeight;
      hips.position.y += (seatY - hips.position.y) * seatWeight;
      hips.position.z += (seatZ - hips.position.z) * seatWeight;
    }

    for (const key of applied) {
      head.mtAvatar[key].realtime = null;
      head.mtAvatar[key].needsUpdate = true;
    }
    applied.clear();
    turn += ((turnedAway ? 1 : 0) - turn) * Math.min(1, dt / 340);
    if (turn > 0.001 && !walk && entryStride === undefined) {
      rotate('Spine1', 0.08 * turn, -0.36 * turn, 0);
      rotate('Neck', 0.13 * turn, -0.19 * turn, 0);
      rotate('Head', 0.18 * turn, -0.12 * turn, 0);
      for (const side of sides) blend('eyeLookDown' + side, 0.65 * turn);
    }

    const cueAge = cue ? elapsed - cue.start : 0;
    if (cue && cueAge >= cue.duration) {
      cue = undefined;
      applyMood(mood);
    }
    const age = exam ? elapsed - exam.start : 0;
    const duration = exam?.test === 'raise_arms' ? 4800 : 2900;
    if (age >= duration) exam = undefined;
    const newsAge = elapsed - newsAt;
    const newsVisible = !GFX_BASE && seated && !exam && !turnedAway && newsAge < newsDuration;
    if (!GFX_BASE) {
      settleMood();
      trust += (trustTarget - trust) * (1 - Math.exp(-dt / 750));
      speechWeight += ((speaking ? 1 : 0) - speechWeight) * (1 - Math.exp(-dt / 180));
      if (seated && !exam && !turnedAway) animateDemeanor(dt, newsAge);
    }
    const newsTears = newsVisible && newsAge >= 1650 && (demeanor === 'reserved' || demeanor === 'anxious');
    tears?.update(newsTears ? newsAge - 1650 : cue?.type === 'tears_up' ? cueAge : undefined);
    const amount = exam ? envelope(age, duration) : 0;
    const smiling = exam?.test === 'smile' || exam?.test === 'show_teeth';
    for (const side of sides) {
      const droop = (side === 'Left' ? 'left_facial_droop' : 'right_facial_droop') satisfies Deficit;
      const weak = symptoms.has(droop) || (smiling && exam?.deficit === droop);
      if (weak) {
        blend('mouthFrown' + side, 0.34 + (smiling ? 0.41 * amount : 0));
        blend('mouthSmile' + side, smiling ? 0.10 * amount : 0);
      } else if (smiling) {
        blend('mouthSmile' + side, 0.78 * amount);
        if (exam?.test === 'show_teeth') {
          blend('mouthUpperUp' + side, 0.45 * amount);
          blend('mouthLowerDown' + side, 0.40 * amount);
        }
      }
      if (exam?.test === 'raise_arms') {
        const drift = side === 'Left' ? 'left_arm_drift' : 'right_arm_drift';
        const weakArm = exam.deficit === drift || symptoms.has(drift);
        const sign = side === 'Left' ? 1 : -1;
        const drop = weakArm ? ease((age - 950) / 2300) : 0;
        aim(side + 'Arm', sign * 0.23, -0.60 * drop, 1, amount);
        aim(side + 'ForeArm', sign * 0.14, -0.82 * drop, 1, amount);
        rotate(side + 'Hand', 0, sign * drop * amount * 0.45, 0);
      } else if (exam?.test === 'squeeze_hands') {
        aim(side + 'Arm', 0, -0.60, 1, amount);
        aim(side + 'ForeArm', 0, 0.15, 1, amount);
        blend('handFist' + side, amount * (0.70 + Math.sin(age / 140) * 0.30));
      }
      if ((symptoms.has('tremor') || exam?.deficit === 'tremor') && side === 'Right' && !walk) {
        rotate('RightHand', Math.sin(elapsed * 0.032) * 0.10, 0, Math.sin(elapsed * 0.035) * 0.07);
      }
    }

    if (cue && !exam && !walk && !newsVisible) {
      const weight = envelope(cueAge, cue.duration);
      if (cue.type === 'rubs_arm') {
        aim('RightArm', 0.42, -0.72, 0.5, weight);
        aim('RightForeArm', 0.92, 0.18 + Math.sin(cueAge / 125) * 0.24, 0.12, weight);
      } else if (cue.type === 'fidgets') {
        aim('RightArm', 0.16, -0.8, 0.3, weight);
        aim('RightForeArm', 0.37, -0.1, 0.7, weight);
        rotate('RightHand', Math.sin(cueAge / 55) * weight * 0.26, 0, 0);
      } else if (cue.type === 'hesitates' || cue.type === 'sighs' || cue.type === 'quiet_voice') {
        rotate('Head', weight * 0.22, 0, 0);
      }
    }

    if (posture !== 'standing') {
      // Keep relaxed hands above the seat while leaving raised gestures free.
      const top = setting === 'bed' ? bedTop : chairTop;
      for (const side of sides) {
        const wrist = bones.get(side + 'Hand');
        if (!wrist) continue;
        const weight = ease((top + 0.19 - wrist.getWorldPosition(point).y) / 0.075);
        const sign = side === 'Left' ? 1 : -1;
        aim(side + 'Arm', sign * 0.16, -0.59, 0.68, weight);
        aim(side + 'ForeArm', -sign * 0.40, 0.13, 0.91, weight);
      }
    }

    if (speaking && !lipSyncActive) {
      const pulse = Math.max(0, Math.sin(elapsed * 0.023) + 0.35 * Math.sin(elapsed * 0.043));
      const amplitude = cue?.type === 'quiet_voice' ? 0.10 : GFX_BASE ? 0.24 : 0.46;
      blend('jawOpen', Math.min(1, pulse * amplitude));
    } else if (!speaking && (cue?.type === 'sighs' || exam?.test === 'show_teeth')) {
      blend('jawOpen', exam?.test === 'show_teeth' ? 0.17 * amount : 0.22 * envelope(cueAge, 2000));
    }
  }

  pose(baseline);

  return {
    update, setMood, showCue, performExam, bodyAction, gazeOverride,
    get moving() { return !!walk || entryStride !== undefined; },
    get examShot() {
      if (exam?.test === 'smile' || exam?.test === 'show_teeth' || exam?.test === 'follow_finger') return 'face' as const;
      if (exam?.test === 'raise_arms' || exam?.test === 'squeeze_hands') return 'arms' as const;
    },
    startEntry(at: Vector3) {
      if (setting !== 'desk') return;
      walk = undefined;
      armature.position.copy(at);
      armature.rotation.y = 0;
      entryStride = 0;
      pose('standing');
    },
    stepEntry(at: Vector3, yaw: number, progress: number) {
      if (setting !== 'desk') return;
      armature.position.copy(at);
      turnToward(yaw, 32);
      entryStride = progress;
    },
    finishEntry() {
      if (setting !== 'desk') return;
      entryStride = undefined;
      armature.position.copy(patientChair);
      armature.rotation.y = 0;
      pose(baseline);
    },
    setSpeaking(on: boolean, lipSyncActive: boolean) {
      if (speaking === on) return;
      speaking = on;
      head.isSpeaking = on;
      if (on) speechAt = elapsed;
      if (on && !turnedAway && !exam && !walk && !cue && !lipSyncActive && (GFX_BASE || posture === 'standing')) {
        gesture('side', 1.35);
      }
    },
    clear() {
      for (const off of unsubscribe) off();
      tears?.dispose();
      head.stopGesture(0);
      head.isSpeaking = false;
      for (const key of applied) {
        head.mtAvatar[key].realtime = null;
        head.mtAvatar[key].needsUpdate = true;
      }
    },
  };
}
