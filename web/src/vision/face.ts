import { FaceLandmarker, type FaceLandmarkerResult, type FilesetResolver } from '@mediapipe/tasks-vision';
import { visionThresholds as config } from './thresholds';

export function loadFace(wasm: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>, delegate: 'GPU' | 'CPU') {
  return FaceLandmarker.createFromOptions(wasm, {
    baseOptions: {
      delegate,
      modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
    },
    runningMode: 'VIDEO',
    numFaces: 1,
    minFaceDetectionConfidence: config.model.detectionConfidence,
    minFacePresenceConfidence: config.model.presenceConfidence,
    minTrackingConfidence: config.model.trackingConfidence,
    outputFaceBlendshapes: true,
    outputFacialTransformationMatrixes: true,
  });
}

function readFace(result: FaceLandmarkerResult) {
  const points = result.faceLandmarks[0];
  const forehead = points?.[10];
  const chin = points?.[152];
  const nose = points?.[1];
  if (!forehead || !chin || !nose) return;

  const height = Math.abs(chin.y - forehead.y);
  if (!Number.isFinite(height) || height <= 0 || !Number.isFinite(nose.x) || !Number.isFinite(nose.y)) return;

  // The third column of the packed column-major matrix is the face's forward axis.
  const matrix = result.facialTransformationMatrixes[0]?.data;
  const [x, y, z] = matrix?.slice(8, 11) ?? [];
  const direction = Math.hypot(x, y, z) > 0 ? {
    yaw: Math.atan2(x, z) * 180 / Math.PI,
    pitch: Math.atan2(-y, Math.hypot(x, z)) * 180 / Math.PI,
  } : undefined;

  const shapes = result.faceBlendshapes[0]?.categories ?? [];
  const score = (name: string) => shapes.find((shape) => shape.categoryName === name)?.score ?? 0;
  return {
    points,
    height,
    nose,
    direction,
    smile: (score('mouthSmileLeft') + score('mouthSmileRight')) / 2,
    frown: (score('mouthFrownLeft') + score('mouthFrownRight')) / 2,
  };
}

export function createFaceTracker() {
  const settings = config.face;
  let sizeBaseline: number | undefined;
  let pitchBaseline: number | undefined;
  let excursionAt: number | undefined;
  let lastNod = -Infinity;
  let lastSample: number | undefined;
  let leaningIn = false;

  function reset() {
    sizeBaseline = pitchBaseline = excursionAt = lastSample = undefined;
    leaningIn = false;
  }

  return {
    reset,
    sample(result: FaceLandmarkerResult, now: number) {
      const face = readFace(result);
      if (!face) {
        reset();
        return;
      }
      if (lastSample !== undefined && now - lastSample > config.timing.staleMs) reset();
      const dt = lastSample === undefined ? 0 : now - lastSample;
      lastSample = now;

      const yaw = Math.abs(face.direction?.yaw ?? Infinity);
      const pitch = face.direction?.pitch;
      const eyeContact = yaw <= settings.eyeYawDeg && Math.abs(pitch ?? Infinity) <= settings.eyePitchDeg;
      const turnedAway = pitch !== undefined
        && (yaw >= settings.turnedYawDeg || Math.abs(pitch) >= settings.turnedPitchDeg);

      if (yaw < settings.turnedYawDeg && pitch !== undefined) {
        sizeBaseline ??= face.height;
        const ratio = face.height / sizeBaseline;
        leaningIn = ratio >= (leaningIn ? settings.leanOffRatio : settings.leanOnRatio);
        if (!leaningIn) {
          sizeBaseline += (face.height - sizeBaseline) * (1 - Math.exp(-dt / settings.leanBaselineMs));
        }
      } else {
        leaningIn = false;
      }

      let nod = false;
      if (pitch === undefined || yaw > settings.eyeYawDeg) {
        pitchBaseline = excursionAt = undefined;
      } else {
        pitchBaseline ??= pitch;
        const swing = Math.abs(pitch - pitchBaseline);
        if (excursionAt === undefined) {
          if (swing >= settings.nodSwingDeg) {
            excursionAt = now;
          } else {
            pitchBaseline += (pitch - pitchBaseline) * (1 - Math.exp(-dt / settings.nodBaselineMs));
          }
        } else if (now - excursionAt > settings.nodMaxMs) {
          pitchBaseline = pitch;
          excursionAt = undefined;
        } else if (swing <= settings.nodReturnDeg) {
          nod = now - excursionAt >= settings.nodMinMs && now - lastNod >= settings.nodCooldownMs;
          if (nod) lastNod = now;
          excursionAt = undefined;
        }
      }

      return { ...face, eyeContact, turnedAway, leaningIn, nod };
    },
  };
}
