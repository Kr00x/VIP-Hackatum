import { CatmullRomCurve3, MathUtils, Vector3 } from 'three';
import type { Location, Setting } from '../../../shared/types';

export type Place = Location | 'door';
export const doorPosition = new Vector3(-1.83, 0, -3.05);
export const doorwayWidth = 1.62;
export const openDoorAngle = Math.PI / 2;
export const cameraNear = 0.15;
export const cameraFar = 40;
export const corridorThreshold = doorPosition.clone().add(new Vector3(0, 0, -0.75));
export const bedOrigin = new Vector3(0.10, 0, 0.29);
export const patientChair = new Vector3();
export const wardAisle = new Vector3(-1.80, 0, -1.02);

type Frame = { position: Vector3; target: Vector3 };
const frame = (x: number, y: number, z: number, tx: number, ty: number, tz: number): Frame =>
  ({ position: new Vector3(x, y, z), target: new Vector3(tx, ty, tz) });
export type { Frame };

export const roomFrames = {
  bed: frame(-0.04, 1.52, 2.35, 0.01, 1.02, -0.13),
  desk: frame(0.07, 1.36, 2.91, 0.01, 1.11, -0.18),
};
export const frames = {
  door: frame(-1.80, 1.59, -5.88, -1.69, 1.31, -3.05),
  hallway: frame(-5.95, 1.57, -5.08, -2.6, 1.04, -4.76),
  aside: frame(14.04, 1.53, 2.64, 14.04, 1.04, -0.56),
  clinicDoor: frame(0.07, 1.36, 2.91, -0.86, 1.18, -0.75),
};

export function wardWalkIn(from: Vector3, to: Vector3) {
  return new CatmullRomCurve3([
    from.clone(), new Vector3(doorPosition.x, 1.62, doorPosition.z),
    new Vector3(wardAisle.x, 1.62, wardAisle.z), new Vector3(-1.90, 1.61, 0.55),
    new Vector3(-1.50, 1.57, 1.96), to,
  ]);
}

export function relativeSpot(place: Place, setting: Setting, slot: number) {
  const side = slot % 2 === 0 ? 1 : -1;
  const row = Math.floor(slot / 2);
  if (place === 'hallway') return new Vector3(-3.08 + row * 1.1, 0, -4.17 - (slot % 2) * 1.24);
  if (place === 'aside') return new Vector3(14.04 + side * (0.70 + row), 0, -0.57);
  if (setting === 'desk') return new Vector3(side * (1.35 + row * 1.01), 0, -0.43);
  return new Vector3(side > 0 ? 1.16 : -1.39, 0, (side > 0 ? -0.33 : -0.29) + row * 1.03);
}

export function hallwayStartFor(slot: number) {
  return relativeSpot('hallway', 'bed', slot).add(new Vector3(1.35, 0, 0));
}

export function mirrorComfortGesture(place: Place, setting: Setting, slot: number) {
  // Keep the outstretched arm on the aisle side of the bed.
  return place !== 'room' || setting !== 'bed' || slot % 2 === 1;
}

export function relativeRoute(setting: Setting, at: Vector3) {
  if (setting === 'desk') {
    return [corridorThreshold, doorPosition, new Vector3(-1.83, 0, -1.80),
      new Vector3(at.x, 0, -1.80), at];
  }
  const path = [corridorThreshold, doorPosition, wardAisle];
  if (at.x > 0) path.push(new Vector3(at.x, 0, wardAisle.z));
  path.push(at);
  return path;
}

export const clinicEntryRoute = [
  corridorThreshold, doorPosition, new Vector3(-0.70, 0, -1.52), new Vector3(-0.70, 0, 0.65),
  new Vector3(0, 0, 0.65), patientChair,
];
export const clinicGaitRoute = [
  patientChair, new Vector3(0, 0, 0.65), new Vector3(-1.25, 0, 0.65), new Vector3(0, 0, 0.65), patientChair,
];

export function cameraFov(aspect: number, place: Place, setting: Setting, groupView: boolean) {
  const wide = place !== 'room' || groupView;
  const minimum = wide ? 55 : setting === 'bed' ? 39 : 38;
  const width = wide ? 0.78 : setting === 'bed' ? 0.60 : 0.51;
  return Math.max(minimum, Math.min(68, MathUtils.radToDeg(2 * Math.atan(width / aspect))));
}

// Minimum vertical and horizontal coverage. Portrait containers keep shoulders and hands in frame.
export const patientShots = {
  face: { distance: 0.88, belowEyes: 0.025, elevation: 0.06, verticalFov: 28, horizontalFov: 32 },
  arms: { distance: 1.78, belowEyes: 0.24, elevation: 0.21, verticalFov: 36, horizontalFov: 50 },
  conversation: { distance: 1.65, belowEyes: 0.21, elevation: 0.14, verticalFov: 36, horizontalFov: 41 },
  family: { distance: 1.76, belowEyes: 0.16, elevation: 0.17, verticalFov: 37, horizontalFov: 54 },
};

export function shotFov(aspect: number, vertical: number, horizontal: number) {
  const halfWidth = Math.tan(MathUtils.degToRad(horizontal / 2));
  return Math.max(vertical, Math.min(80, MathUtils.radToDeg(2 * Math.atan(halfWidth / aspect))));
}
