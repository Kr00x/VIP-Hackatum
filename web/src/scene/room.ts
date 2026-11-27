import {
  BoxGeometry, Color, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry, Vector3,
} from 'three';
import type { Setting } from '../../../shared/types';
import { createMonitor } from './monitor';

export const doorPosition = new Vector3(-1.83, 0, -2.6);
export const visitorChair = new Vector3(1.34, 0, -0.9);
export const bedTop = 0.71;
export const bedBackAngle = 0.54;
export const bedReclineZ = -0.12;
export const chairTop = 0.46;

export function createRoom(setting: Setting) {
  const group = new Group();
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

  function legs(x: number, z: number, width: number, depth: number, height: number, mat = frame) {
    for (const dx of [-width / 2, width / 2]) {
      for (const dz of [-depth / 2, depth / 2]) {
        box(mat, 0.047, height, 0.047, x + dx, height / 2, z + dz);
      }
    }
  }

  function chair(x: number, z: number, facingPositiveZ: boolean) {
    legs(x, z, 0.42, 0.39, chairTop);
    box(cloth, 0.5, 0.065, 0.47, x, chairTop - 0.0325, z);
    box(frame, 0.46, 0.41, 0.062, x, 0.69, z + (facingPositiveZ ? -0.21 : 0.21));
  }

  box(floor, 8, 0.12, 9, 0, -0.06, 0.9);
  box(wall, 7.6, 3.4, 0.14, 0, 1.7, -2.82);
  box(wall, 0.14, 3.4, 7.5, -3.65, 1.7, 0.83);
  box(trim, 7.6, 0.12, 0.06, 0, 0.06, -2.73);
  box(trim, 0.06, 0.12, 7.5, -3.55, 0.06, 0.83);
  box(frame, 1.06, 2.19, 0.09, doorPosition.x, 1.095, -2.72);
  box(wood, 0.94, 2.08, 0.09, doorPosition.x, 1.04, -2.65);
  box(steel, 0.14, 0.035, 0.075, doorPosition.x + 0.34, 1.02, -2.56);

  box(frame, 1.85, 1.15, 0.09, 0.77, 2.04, -2.72);
  box(sky, 1.71, 1.01, 0.015, 0.77, 2.04, -2.66);
  box(steel, 0.05, 1.02, 0.025, 0.77, 2.04, -2.64);
  box(steel, 1.87, 0.05, 0.21, 0.77, 1.45, -2.64);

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
      group.removeFromParent();
    },
  };
}
