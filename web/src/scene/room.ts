import {
  BoxGeometry, CanvasTexture, Color, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  PlaneGeometry, SRGBColorSpace, Vector3,
} from 'three';
import type { Setting } from '../../../shared/types';
import { createMonitor } from './monitor';

export const doorPosition = new Vector3(-1.83, 0, -2.6);
export const doorZ = -2.82;
export const corridorThreshold = new Vector3(doorPosition.x, 0, doorZ - 0.65);
export const visitorChair = new Vector3(1.34, 0, -0.9);
export const bedTop = 0.71;
export const bedBackAngle = 0.54;
export const bedReclineZ = -0.12;
export const chairTop = 0.46;

export function createRoom(setting: Setting) {
  const group = new Group();
  const corridor = new Group();
  const aside = new Group();
  group.add(corridor, aside);
  aside.position.x = 14;
  const material = (color: number) => new MeshStandardMaterial({ color, roughness: 0.85 });
  const wall = material(0xd4ded9);
  const trim = material(0xa3b8b3);
  const floor = material(0x949f9e);
  const frame = material(0x46666a);
  const steel = material(0xb6c7c8);
  const cloth = material(0x7aa7aa);
  const linen = material(0xe1e9e7);
  const wood = material(0xaa896b);
  const dark = material(0x30454c);
  const sky = new MeshBasicMaterial({ color: 0xc7e3ed, toneMapped: false });
  const monitor = setting === 'bed' ? createMonitor() : undefined;

  function box(mat: MeshStandardMaterial | MeshBasicMaterial, w: number, h: number, d: number,
    x: number, y: number, z: number, parent: Group = group) {
    const mesh = new Mesh(new BoxGeometry(w, h, d), mat);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  }

  function legs(x: number, z: number, width: number, depth: number, height: number, mat = frame, parent = group) {
    for (const dx of [-width / 2, width / 2]) {
      for (const dz of [-depth / 2, depth / 2]) {
        box(mat, 0.047, height, 0.047, x + dx, height / 2, z + dz, parent);
      }
    }
  }

  function chair(x: number, z: number, facingPositiveZ: boolean, parent = group) {
    legs(x, z, 0.42, 0.39, chairTop, frame, parent);
    box(cloth, 0.5, 0.065, 0.47, x, chairTop - 0.0325, z, parent);
    box(frame, 0.46, 0.41, 0.062, x, 0.69, z + (facingPositiveZ ? -0.21 : 0.21), parent);
  }

  function windowFrame(x: number, z: number, parent = group) {
    box(frame, 1.85, 1.15, 0.09, x, 2.04, z, parent);
    box(sky, 1.71, 1.01, 0.015, x, 2.04, z + 0.06, parent);
    box(steel, 0.05, 1.02, 0.025, x, 2.04, z + 0.08, parent);
    box(steel, 1.87, 0.05, 0.21, x, 1.45, z + 0.08, parent);
  }

  box(floor, 8, 0.12, 9, 0, -0.06, 0.9);
  const left = doorPosition.x - 0.54;
  const right = doorPosition.x + 0.54;
  for (const [from, to] of [[-7.1, left], [right, 7.1]]) {
    box(wall, to - from, 3.4, 0.14, (from + to) / 2, 1.7, doorZ);
    for (const z of [doorZ - 0.10, doorZ + 0.10]) {
      box(trim, to - from, 0.12, 0.06, (from + to) / 2, 0.06, z);
    }
  }
  box(wall, 1.08, 1.24, 0.14, doorPosition.x, 2.78, doorZ);
  box(wall, 0.14, 3.4, 7.5, -3.65, 1.7, 0.83);
  box(trim, 0.06, 0.12, 7.5, -3.55, 0.06, 0.83);
  for (const x of [left, right]) box(frame, 0.082, 2.18, 0.22, x, 1.09, doorZ);
  box(frame, 1.16, 0.085, 0.22, doorPosition.x, 2.13, doorZ);
  const door = new Group();
  door.position.set(left + 0.052, 0, doorZ);
  group.add(door);
  box(wood, 0.97, 2.06, 0.058, 0.485, 1.055, 0, door);
  for (const z of [-0.052, 0.052]) box(steel, 0.13, 0.036, 0.055, 0.83, 1.02, z, door);

  box(floor, 14.2, 0.12, 3.36, 0, -0.06, -4.5, corridor);
  box(wall, 14.2, 0.12, 3.36, 0, 2.83, -4.5, corridor);
  box(wall, 14.2, 2.83, 0.13, 0, 1.415, -6.18, corridor);
  box(trim, 14.2, 0.14, 0.06, 0, 0.07, -6.09, corridor);
  for (const x of [-7.1, 7.1]) box(wall, 0.14, 2.83, 3.36, x, 1.415, -4.5, corridor);
  const light = new MeshBasicMaterial({ color: 0xf5fbf4, toneMapped: false });
  for (const x of [-5.5, -2.75, 0, 2.75, 5.5]) {
    box(steel, 1.35, 0.05, 0.38, x, 2.75, -4.5, corridor);
    box(light, 1.26, 0.03, 0.30, x, 2.72, -4.5, corridor);
  }
  legs(-0.16, -3.23, 1.06, 0.28, 0.42, frame, corridor);
  box(cloth, 1.28, 0.08, 0.42, -0.16, 0.43, -3.23, corridor);
  box(trim, 1.28, 0.30, 0.08, -0.16, 0.62, -3.04, corridor);
  box(linen, 0.17, 0.28, 0.12, left - 0.22, 1.18, doorZ - 0.13, corridor);
  box(cloth, 0.08, 0.075, 0.015, left - 0.22, 1.20, doorZ - 0.195, corridor);
  box(dark, 0.09, 0.04, 0.065, left - 0.22, 1.06, doorZ - 0.19, corridor);
  const plaque = document.createElement('canvas');
  plaque.width = plaque.height = 96;
  const ink = plaque.getContext('2d');
  if (ink) {
    ink.fillStyle = '#46666a';
    ink.fillRect(0, 0, 96, 96);
    ink.fillStyle = '#f4faf7';
    ink.font = 'bold 68px sans-serif';
    ink.textAlign = 'center';
    ink.textBaseline = 'middle';
    ink.fillText('4', 48, 51);
  }
  const sign = new CanvasTexture(plaque);
  sign.colorSpace = SRGBColorSpace;
  const signMesh = new Mesh(new PlaneGeometry(0.22, 0.22), new MeshBasicMaterial({ map: sign, toneMapped: false }));
  signMesh.position.set(right + 0.24, 1.79, doorZ - 0.076);
  signMesh.rotation.y = Math.PI;
  corridor.add(signMesh);

  windowFrame(0.77, doorZ + 0.10);
  box(floor, 5.4, 0.12, 5.4, 0, -0.06, 0, aside);
  box(wall, 5.4, 2.8, 0.14, 0, 1.4, -2.6, aside);
  box(wall, 0.14, 2.8, 5.4, -2.63, 1.4, 0, aside);
  box(trim, 5.4, 0.12, 0.06, 0, 0.06, -2.49, aside);
  windowFrame(-0.16, -2.49, aside);
  chair(-1.12, -1.29, true, aside);
  chair(0.95, -1.6, true, aside);
  legs(-0.10, -1.37, 0.48, 0.46, 0.53, frame, aside);
  box(wood, 0.67, 0.06, 0.60, -0.10, 0.55, -1.37, aside);
  box(wood, 0.33, 0.34, 0.33, 1.9, 0.17, -1.96, aside);
  const leaf = material(0x588062);
  for (const [x, y, angle] of [[1.76, 0.51, 0.55], [1.92, 0.63, -0.15], [2.03, 0.52, -0.65]]) {
    box(leaf, 0.15, 0.49, 0.10, x, y, -1.96, aside).rotation.z = angle;
  }

  if (monitor) {
    legs(0, 0.36, 0.73, 1.64, 0.51, steel);
    box(frame, 0.94, 0.12, 2.1, 0, 0.53, 0.34);
    box(linen, 0.91, 0.16, 1.42, 0, bedTop - 0.08, 0.59);
    box(cloth, 0.92, 0.04, 0.77, 0, bedTop + 0.013, 0.91);
    box(steel, 0.93, 0.25, 0.065, 0, 0.68, 1.33);

    const back = new Group();
    back.position.set(0, bedTop, bedReclineZ);
    back.rotation.x = bedBackAngle;
    group.add(back);
    box(frame, 0.94, 0.09, 0.83, 0, -0.15, -0.402, back);
    box(linen, 0.91, 0.13, 0.82, 0, -0.065, -0.402, back);
    box(linen, 0.53, 0.085, 0.27, 0, 0.035, -0.66, back);

    legs(-0.87, -0.49, 0.32, 0.33, 0.88, steel);
    box(trim, 0.49, 0.07, 0.46, -0.87, 0.88, -0.49);
    const display = new Group();
    display.position.set(-0.87, 1.12, -0.49);
    display.rotation.y = 0.36;
    group.add(display);
    box(dark, 0.56, 0.37, 0.12, 0, 0, 0, display);
    const screen = new Mesh(new PlaneGeometry(0.50, 0.29), new MeshBasicMaterial({
      map: monitor.texture, toneMapped: false,
    }));
    screen.position.set(0, 0.018, 0.061);
    display.add(screen);
    chair(visitorChair.x, visitorChair.z, true);
  } else {
    chair(0, 0, true);
    chair(visitorChair.x, visitorChair.z, true);
    legs(0, 0.95, 1.20, 0.46, 0.73);
    box(wood, 1.42, 0.06, 0.60, 0, 0.73, 0.95);
  }

  return {
    group,
    door,
    background: new Color(0xd2dfdc),
    monitor,
    dispose() {
      const materials = new Set<MeshStandardMaterial | MeshBasicMaterial>();
      group.traverse(object => {
        if (object instanceof Mesh) {
          object.geometry.dispose();
          materials.add(object.material);
        }
      });
      materials.forEach(mat => mat.dispose());
      monitor?.texture.dispose();
      sign.dispose();
      group.removeFromParent();
    },
  };
}
