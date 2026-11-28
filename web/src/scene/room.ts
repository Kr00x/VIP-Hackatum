import {
  BoxGeometry, CanvasTexture, Color, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  PlaneGeometry, PointLight, SRGBColorSpace,
} from 'three';
import type { Setting } from '../../../shared/types';
import { createHospitalMaterials } from './hospitalMaterials';
import { createHospitalRoom } from './hospitalRoom';
import { bedOrigin, doorPosition, doorwayWidth } from './layout';
import { createMonitor } from './monitor';

export const bedTop = 0.71;
export const bedBackAngle = 1.01;
export const bedReclineZ = -0.12;
export const chairTop = 0.46;

export function createRoom(setting: Setting, onScanVisibility: (visible: boolean) => void) {
  const group = new Group();
  const corridor = new Group();
  const aside = new Group();
  const shell = new Group();
  const furnishings = new Group();
  corridor.name = 'Ward corridor';
  aside.name = 'Side room';
  shell.name = 'Procedural room shell';
  furnishings.name = 'Room furnishings';
  group.add(corridor, aside, shell, furnishings);
  aside.position.x = 14;
  const material = (color: number) => new MeshStandardMaterial({ color, roughness: 0.85 });
  const surfaces = createHospitalMaterials();
  const trim = material(0x899f9d);
  const frame = material(0x426063);
  const steel = material(0xb6c7c8);
  const cloth = material(0x7aa7aa);
  const linen = material(0xe1e9e7);
  const dark = material(0x30454c);
  const sky = new MeshBasicMaterial({ color: 0xc7e3ed, toneMapped: false });
  const monitor = setting === 'bed' ? createMonitor() : undefined;
  const signs: CanvasTexture[] = [];

  function box(name: string, mat: MeshStandardMaterial | MeshBasicMaterial, w: number, h: number, d: number,
    x: number, y: number, z: number, parent: Group, tile?: number) {
    const geometry = new BoxGeometry(w, h, d);
    if (tile) {
      const uv = geometry.attributes.uv;
      const faceSizes = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
      faceSizes.forEach(([width, height], face) => {
        for (let i = face * 4; i < face * 4 + 4; i++) {
          uv.setXY(i, uv.getX(i) * width / tile, uv.getY(i) * height / tile);
        }
      });
    }
    const mesh = new Mesh(geometry, mat);
    mesh.name = name;
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  }

  function legs(name: string, x: number, z: number, width: number, depth: number, height: number, parent: Group) {
    for (const dx of [-width / 2, width / 2]) for (const dz of [-depth / 2, depth / 2]) {
      box(name, steel, 0.045, height, 0.045, x + dx, height / 2, z + dz, parent);
    }
  }

  function chair(name: string, x: number, z: number, parent: Group) {
    legs(name + ' legs', x, z, 0.40, 0.36, chairTop - 0.065, parent);
    box(name + ' seat', cloth, 0.50, 0.065, 0.47, x, chairTop - 0.0325, z, parent);
    box(name + ' back', frame, 0.46, 0.42, 0.055, x, 0.665, z - 0.216, parent);
  }

  function windowFrame(x: number, z: number, parent: Group) {
    box('Window frame', frame, 1.85, 1.15, 0.09, x, 2.04, z, parent);
    box('Glass', sky, 1.71, 1.01, 0.015, x, 2.04, z + 0.052, parent);
    box('Window divider', steel, 0.05, 1.02, 0.025, x, 2.04, z + 0.068, parent);
    box('Sill', steel, 1.87, 0.05, 0.21, x, 1.45, z + 0.08, parent);
  }

  function sinkUnit(x: number, z: number, parent: Group) {
    box('Sink cabinet', surfaces.cabinet, 0.78, 0.83, 0.49, x, 0.415, z, parent);
    box('Sink basin', surfaces.sink, 0.80, 0.055, 0.51, x, 0.8575, z, parent);
    box('Tap base', steel, 0.04, 0.17, 0.04, x, 0.97, z - 0.17, parent);
    box('Tap spout', steel, 0.045, 0.035, 0.14, x, 1.0375, z - 0.10, parent);
  }

  function floor(zFrom: number, zTo: number, width: number, parent: Group) {
    box('Floor', surfaces.floor, width, 0.10, zTo - zFrom, 0, -0.05, (zFrom + zTo) / 2, parent, 0.76);
  }

  function ceiling(zFrom: number, zTo: number, width: number, height: number, parent: Group) {
    box('Ceiling', surfaces.ceiling, width, 0.1, zTo - zFrom, 0, height + 0.05, (zFrom + zTo) / 2, parent, 2.4);
  }

  function wallRun(from: number, to: number, height: number, z: number, side: number, parent: Group,
    base = 0) {
    const center = (from + to) / 2;
    box('Wall', surfaces.wall, to - from, height, 0.12, center, base + height / 2, z, parent, 2.6);
    if (!base) box('Skirting', trim, to - from, 0.115, 0.024, center, 0.0575, z + side * 0.065, parent);
  }

  function numberSign(label: string, x: number, z: number, side: number) {
    const plaque = document.createElement('canvas');
    plaque.width = 192;
    plaque.height = 112;
    const ink = plaque.getContext('2d');
    if (ink) {
      ink.fillStyle = '#345c63';
      ink.fillRect(0, 0, 192, 112);
      ink.fillStyle = '#f4faf7';
      ink.font = '600 68px sans-serif';
      ink.textAlign = 'center';
      ink.textBaseline = 'middle';
      ink.fillText(label, 96, 59);
    }
    const sign = new CanvasTexture(plaque);
    signs.push(sign);
    sign.colorSpace = SRGBColorSpace;
    const mesh = new Mesh(new PlaneGeometry(0.28, 0.163), new MeshBasicMaterial({
      map: sign, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    }));
    mesh.name = 'Room ' + label;
    mesh.position.set(x, 1.75, z + side * 0.068);
    mesh.rotation.y = side < 0 ? Math.PI : 0;
    corridor.add(mesh);
  }

  const front = doorPosition.z - 0.06;
  const rear = -6.49;
  const corridorHeight = 2.87;
  const corridorWidth = 14.2;
  const left = doorPosition.x - doorwayWidth / 2;
  const right = doorPosition.x + doorwayWidth / 2;
  floor(rear, doorPosition.z, corridorWidth, corridor);
  ceiling(rear, front, corridorWidth, corridorHeight, corridor);
  for (const x of [-corridorWidth / 2, corridorWidth / 2]) {
    box('Corridor end wall', surfaces.wall, 0.12, corridorHeight, front - rear,
      x, corridorHeight / 2, (front + rear) / 2, corridor, 2.6);
  }
  wallRun(-7.10, 7.10, corridorHeight, rear, 1, corridor);
  for (const [from, to] of [[-7.10, left], [right, 7.10]]) {
    wallRun(from, to, corridorHeight, front, -1, corridor);
  }
  const doorHeight = 2.34;
  wallRun(left, right, corridorHeight - doorHeight, front, -1, corridor, doorHeight);

  function doorFrame(x: number, z: number, width: number, depth: number) {
    // Drop the trim below the wall lintel so their undersides have separate depths.
    const headerBottom = doorHeight - 0.015;
    for (const edge of [x - width / 2, x + width / 2]) {
      box('Door jamb', frame, 0.058, headerBottom, depth, edge, headerBottom / 2, z, corridor);
    }
    box('Door header', frame, width + 0.058, 0.065, depth, x, headerBottom + 0.0325, z, corridor);
  }

  function doorLeaf(parent: Group, x: number, z: number, width: number) {
    const leaf = new Group();
    leaf.name = 'Door';
    leaf.position.set(x - width / 2, 0, z);
    parent.add(leaf);
    box('Door leaf', surfaces.door, width, doorHeight - 0.045, 0.048,
      width / 2, doorHeight / 2 - 0.004, 0, leaf);
    for (const dz of [-0.047, 0.047]) {
      box('Door handle', steel, 0.115, 0.038, 0.059, width - 0.14, 1.04, dz, leaf);
    }
    return leaf;
  }

  doorFrame(doorPosition.x, front - 0.028, doorwayWidth, 0.104);
  // The hinge corner swings sideways by up to half the leaf thickness (24 mm).
  const door = doorLeaf(corridor, doorPosition.x, front - 0.026, doorwayWidth - 0.12);
  // Cover the joint between the two floor meshes with a raised, narrow sill.
  box('Threshold', steel, doorwayWidth - 0.075, 0.011, 0.12, doorPosition.x, 0.0015, doorPosition.z, corridor);
  numberSign('04', right + 0.24, front, -1);
  for (const [x, z, label, side] of [
    [-5.08, front, '02', -1], [1.14, front, '06', -1], [4.56, front, '08', -1],
    [-4.12, rear, '03', 1], [-0.55, rear, '05', 1], [3.05, rear, '07', 1],
  ] as const) {
    // These doors sit in front of continuous walls. Clear the 60 mm wall face
    // and the 77 mm skirting face with the back of both the frame and leaf.
    doorFrame(x, z + side * 0.125, 1.20, 0.08);
    doorLeaf(corridor, x, z + side * 0.115, 1.11);
    numberSign(label, x + 0.84, z, side);
  }

  const panel = new MeshStandardMaterial({ color: 0xf4faf8, emissive: 0xe5f3f6, emissiveIntensity: 1.35 });
  for (const x of [-5.56, -3.34, -1.12, 1.1, 3.32, 5.54]) {
    const z = (front + rear) / 2;
    box('Light housing', steel, 1.37, 0.046, 0.54, x, corridorHeight - 0.024, z, corridor);
    box('Light panel', panel, 1.29, 0.019, 0.46, x, corridorHeight - 0.055, z, corridor);
  }
  for (const x of [-4.45, 0, 4.43]) {
    const glow = new PointLight(0xeaf7ff, 13, 4.8, 2);
    glow.position.set(x, corridorHeight - 0.14, (front + rear) / 2);
    corridor.add(glow);
  }
  for (const [from, to] of [[-7.0, -5.73], [-4.40, left - 0.1], [right + 0.06, 0.48],
    [1.8, 3.9], [5.22, 7.0]]) {
    box('Handrail', frame, to - from, 0.075, 0.055, (from + to) / 2, 0.94, front - 0.132, corridor);
    for (const x of [from + 0.12, to - 0.12]) {
      box('Handrail bracket', steel, 0.05, 0.05, 0.064, x, 0.94, front - 0.084, corridor);
    }
  }
  legs('Bench', 0.40, -3.46, 1.04, 0.29, 0.405, corridor);
  box('Bench seat', cloth, 1.28, 0.08, 0.42, 0.40, 0.445, -3.46, corridor);
  box('Bench back', frame, 1.28, 0.33, 0.068, 0.40, 0.66, -3.27, corridor);
  box('Sanitizer', surfaces.dispenser, 0.15, 0.27, 0.105, left - 0.24, 1.26, front - 0.119, corridor);
  box('Sanitizer window', dark, 0.028, 0.096, 0.012, left - 0.24, 1.27, front - 0.173, corridor);
  box('Sanitizer pump', steel, 0.092, 0.037, 0.068, left - 0.24, 1.12, front - 0.152, corridor);

  floor(doorPosition.z, 3.46, 6.5, shell);
  ceiling(doorPosition.z, 3.46, 6.5, 2.87, shell);
  for (const x of [-3.25, 3.25]) {
    box('Side wall', surfaces.wall, 0.12, 2.87, 6.51, x, 1.435, 0.205, shell, 2.6);
  }
  wallRun(-3.25, 3.25, 2.87, 3.46, -1, shell);
  windowFrame(0.48, front + 0.12, shell);
  if (setting === 'desk') sinkUnit(2.64, -2.59, furnishings);

  floor(-2.83, 3.40, 6.7, aside);
  ceiling(-2.83, 3.40, 6.7, 2.87, aside);
  wallRun(-3.35, 3.35, 2.87, -2.83, 1, aside);
  wallRun(-3.35, 3.35, 2.87, 3.40, -1, aside);
  for (const x of [-3.35, 3.35]) {
    box('Side room wall', surfaces.wall, 0.12, 2.87, 6.23, x, 1.435, 0.285, aside, 2.6);
  }
  windowFrame(-0.22, -2.72, aside);
  chair('Side room chair', -1.31, -1.93, aside);
  chair('Side room chair', 1.21, -1.93, aside);
  legs('Side table', -0.05, -1.96, 0.48, 0.44, 0.51, aside);
  box('Side table', linen, 0.67, 0.06, 0.60, -0.05, 0.54, -1.96, aside);
  sinkUnit(2.64, -2.51, aside);

  if (monitor) {
    const bed = new Group();
    bed.name = 'Patient bed';
    bed.position.copy(bedOrigin);
    furnishings.add(bed);
    legs('Bed legs', 0, 0.40, 0.73, 1.65, 0.47, bed);
    box('Bed frame', frame, 0.94, 0.12, 2.04, 0, 0.53, 0.36, bed);
    box('Mattress', linen, 0.91, 0.16, 1.42, 0, bedTop - 0.08, 0.59, bed);
    box('Blanket', cloth, 0.92, 0.026, 0.77, 0, bedTop + 0.010, 0.91, bed);
    box('Footboard', steel, 0.93, 0.25, 0.065, 0, 0.68, 1.395, bed);

    const back = new Group();
    back.position.set(0, bedTop, bedReclineZ);
    back.rotation.x = bedBackAngle;
    bed.add(back);
    box('Backrest frame', frame, 0.92, 0.08, 0.96, 0, -0.157, -0.483, back);
    box('Backrest mattress', linen, 0.90, 0.13, 0.96, 0, -0.065, -0.483, back);
    box('Pillow', linen, 0.52, 0.055, 0.25, 0, 0.021, -0.79, back);

    const cartX = -0.83;
    const cartZ = 1.31;
    legs('Monitor stand', cartX, cartZ, 0.32, 0.33, 0.845, furnishings);
    box('Monitor table', trim, 0.43, 0.07, 0.44, cartX, 0.88, cartZ, furnishings);
    const display = new Group();
    display.position.set(cartX, 1.12, cartZ);
    display.rotation.y = 0.63;
    furnishings.add(display);
    box('Monitor', dark, 0.53, 0.37, 0.12, 0, 0, 0, display);
    const screen = new Mesh(new PlaneGeometry(0.48, 0.29), new MeshBasicMaterial({
      map: monitor.texture, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    }));
    screen.name = 'Monitor screen';
    screen.position.set(0, 0.018, 0.061);
    display.add(screen);
    chair('Visitor chair', 1.65, 0.84, furnishings);
  } else {
    chair('Patient chair', 0, 0, furnishings);
    chair('Visitor chair', 2.58, 0.98, furnishings);
    legs('Desk legs', 0, 1.46, 1.35, 0.49, 0.70, furnishings);
    box('Desk', linen, 1.50, 0.065, 0.61, 0, 0.7325, 1.46, furnishings);
  }

  let wardInterior = false;
  let scanReady = false;
  const hospital = setting === 'bed' && new URLSearchParams(window.location.search).get('room') !== 'procedural'
    ? createHospitalRoom(() => { scanReady = true; updateShell(); }) : undefined;
  if (hospital) group.add(hospital.group);

  function updateShell() {
    if (!hospital) return;
    const visible = wardInterior && scanReady;
    if (hospital.group.visible === visible) return;
    onScanVisibility(visible);
    hospital.group.visible = visible;
    shell.visible = !visible;
  }

  return {
    group,
    door,
    background: new Color(0xd2dfdc),
    monitor,
    setWardInterior(inside: boolean) { wardInterior = inside; updateShell(); },
    setDoorAngle(angle: number) { door.rotation.y = angle; },
    dispose() {
      if (hospital?.group.visible) onScanVisibility(false);
      hospital?.dispose();
      const materials = new Set<MeshStandardMaterial | MeshBasicMaterial>();
      group.traverse(object => {
        if (object instanceof Mesh) {
          object.geometry.dispose();
          materials.add(object.material);
        }
      });
      materials.forEach(mat => mat.dispose());
      surfaces.dispose();
      monitor?.texture.dispose();
      signs.forEach(sign => sign.dispose());
      group.removeFromParent();
    },
  };
}
