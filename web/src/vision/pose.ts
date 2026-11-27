import { PoseLandmarker, type FilesetResolver, type NormalizedLandmark } from '@mediapipe/tasks-vision';
import type { Posture, Zone } from '../../../shared/types';
import { visionThresholds as config } from './thresholds';

export function loadPose(wasm: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>, delegate: 'GPU' | 'CPU') {
  return PoseLandmarker.createFromOptions(wasm, {
    baseOptions: {
      delegate,
      modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
    },
    runningMode: 'VIDEO',
    numPoses: 1,
    minPoseDetectionConfidence: config.model.detectionConfidence,
    minPosePresenceConfidence: config.model.presenceConfidence,
    minTrackingConfidence: config.model.trackingConfidence,
  });
}

const limits = config.pose;

export function visible(point: NormalizedLandmark | undefined): point is NormalizedLandmark {
  return !!point && point.visibility >= limits.visibility
    && point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1;
}

function insideFrame(point: NormalizedLandmark | undefined): boolean {
  const margin = limits.edgeMargin;
  return visible(point) && point.x > margin && point.x < 1 - margin
    && point.y > margin && point.y < 1 - margin;
}

function getZone(width: number, previous: Zone): Zone {
  const door = limits.doorWidth + (previous === 'door' ? limits.zoneMargin : 0);
  const bedside = limits.bedsideWidth - (previous === 'bedside' ? limits.zoneMargin : 0);
  if (width < door) return 'door';
  if (width >= bedside) return 'bedside';
  return 'room';
}

export function readPose(points: NormalizedLandmark[] | undefined, aspect: number, previousZone: Zone) {
  if (!points) return;
  const nose = visible(points[0]) ? points[0] : undefined;
  const [left, right] = [points[11], points[12]];
  const [leftHip, rightHip, leftKnee, rightKnee, leftAnkle, rightAnkle] = points.slice(23, 29);
  const shoulders = visible(left) && visible(right);
  if (!nose && !visible(left) && !visible(right)) return;

  const width = shoulders ? Math.hypot(left.x - right.x, (left.y - right.y) / aspect) : 0;
  const depth = shoulders && Number.isFinite(left.z) && Number.isFinite(right.z) ? Math.abs(left.z - right.z) : 0;
  // Depth helps estimate distance even when shoulder span is foreshortened by a turn.
  const span = shoulders ? Math.hypot(width, depth) : undefined;
  const zone = span === undefined || span <= 0 ? 'unknown' : getZone(span, previousZone);
  const fullBody = !!nose && shoulders && (
    (insideFrame(leftHip) && insideFrame(leftKnee) && insideFrame(leftAnkle))
    || (insideFrame(rightHip) && insideFrame(rightKnee) && insideFrame(rightAnkle))
  );
  const turnedAway = (shoulders && (left.x < right.x || depth > width * limits.shoulderDepthRatio))
    || (!!left && !!right && (visible(left) || visible(right))
      && Math.abs(left.visibility - right.visibility) >= limits.shoulderVisibilityGap);

  let posture: Posture = 'unknown';
  if (nose && shoulders && span && visible(leftHip) && visible(rightHip)) {
    const hipY = (leftHip.y + rightHip.y) / 2;
    const shoulderY = (left.y + right.y) / 2;
    const hipsBelowShoulders = hipY > shoulderY && shoulderY > nose.y;
    const shortTorsoInFrame = (hipY - nose.y) / (span * aspect) < limits.lowHeadAboveHipsRatio;
    const horizontalThigh = (hip: NormalizedLandmark, knee: NormalizedLandmark | undefined) =>
      visible(knee) && Math.abs(knee.y - hip.y) <= Math.hypot(
        (knee.x - hip.x) * aspect, (knee.z - hip.z) * aspect,
      ) * limits.seatedThighSlope;
    if (hipsBelowShoulders && (horizontalThigh(leftHip, leftKnee) || horizontalThigh(rightHip, rightKnee))) {
      posture = 'seated';
    } else if (hipsBelowShoulders && (nose.y >= limits.lowNoseY
      || (nose.y > limits.standingNoseY && shortTorsoInFrame))) {
      posture = 'low';
    } else if (hipsBelowShoulders) {
      posture = 'standing';
    }
  }

  const [leftElbow, rightElbow, leftWrist, rightWrist] = points.slice(13, 17);
  const distance = (a: NormalizedLandmark, b: NormalizedLandmark) =>
    Math.hypot(a.x - b.x, (a.y - b.y) / aspect);
  const armsCrossed = !!span && !turnedAway && visible(leftElbow) && visible(rightElbow)
    && visible(leftWrist) && visible(rightWrist)
    && distance(leftWrist, rightElbow) <= span * limits.crossedReachRatio
    && distance(rightWrist, leftElbow) <= span * limits.crossedReachRatio
    && distance(leftWrist, rightElbow) < distance(leftWrist, leftElbow)
    && distance(rightWrist, leftElbow) < distance(rightWrist, rightElbow);

  return { points, nose, span, zone, fullBody, posture, turnedAway, armsCrossed, eyeContact: !!nose && shoulders && !turnedAway };
}
