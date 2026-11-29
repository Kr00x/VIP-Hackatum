import { Euler, Quaternion } from 'three';

type Animation = { name: string };
type Mood = { anims: Animation[] };
type Rotation = { x: number; y: number; z: number };

export function disableMoodPoses(head: {
  animMoods: Record<string, Mood>;
  animQueue: { template: Animation }[];
}) {
  // setMood replaces the queued pose, even after playPose with an infinite duration.
  for (const mood of Object.values(head.animMoods)) {
    mood.anims = mood.anims.filter(animation => animation.name !== 'pose');
  }
  head.animQueue = head.animQueue.filter(animation => animation.template.name !== 'pose');
}

export function configureRelativePose(head: any) {
  disableMoodPoses(head);

  // TalkingHead's camera gaze applies bodyRotate to the hips, spine and legs
  // as well as the head. Keep only the head and eye contributions.
  const bodyBones = ['Hips', 'Spine', 'Spine1', 'LeftUpLeg', 'RightUpLeg', 'LeftLeg', 'RightLeg'];
  const updatePoseDelta = head.updatePoseDelta.bind(head);
  head.updatePoseDelta = () => {
    for (const bone of bodyBones) {
      const delta = head.poseDelta.props[bone + '.quaternion'];
      delta.x = delta.y = delta.z = 0;
    }
    updatePoseDelta();
  };

  // Streaming speech also calls this vendor hook internally. Its random IK
  // targets and joint limits are tuned for the older rigs.
  head.speakWithHands = () => {};
  head.gestureTemplates['vip-comfort'] = comfortGesture(
    head.poseTemplates.straight.props, head.gestureTemplates.side,
  );
  return head.playPose('straight', null, Infinity);
}

export function comfortGesture(standing: Record<string, Rotation>, side: Record<string, Rotation>) {
  const euler = new Euler();
  const from = new Quaternion();
  const to = new Quaternion();
  const props: Record<string, Rotation> = {};
  for (const key of ['LeftArm.rotation', 'LeftForeArm.rotation', 'LeftHand.rotation']) {
    const start = standing[key];
    const end = side[key];
    from.setFromEuler(euler.set(start.x, start.y, start.z));
    to.setFromEuler(euler.set(end.x, end.y, end.z));
    euler.setFromQuaternion(from.slerp(to, 0.30));
    props[key] = { x: euler.x, y: euler.y, z: euler.z };
  }
  return props;
}
