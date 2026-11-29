import {
  Group, HemisphereLight, LoadingManager, Mesh, MeshStandardMaterial, Texture, Vector3,
  type BufferGeometry, type Material, type Matrix4, type Object3D,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { GFX_BASE } from './gfx';
import { doorPosition } from './layout';

export const ROOM_CREDIT = "Hospital room: 'Updated Hospital Room' by The Center for Digital Humanities UArizona, CC BY 4.0";

const excludedNodes = new Set([
  'Scaniverse001_Scaniverse004', 'Scaniverse', 'Scaniverse001', 'Scaniverse004', 'Armature',
  'Cube_metal_0', 'Cube_smallDrawers_0', 'Cylinder010',
]);

export function skipHospitalNode(name: string) {
  return excludedNodes.has(name.replaceAll('.', ''));
}

export function alignHospital(root: Object3D) {
  root.scale.set(-0.217, 0.217, 0.217);
  // The measured opening spans source X 10.138–17.625. Square its jambs
  // to the corridor so both rooms can use the same door, frame and threshold.
  root.rotation.y = 0.0152;
  root.position.set(0, 0, 0);
  root.updateMatrix();
  root.position.copy(doorPosition).add(new Vector3(0, 0.002, 0))
    .sub(new Vector3(13.8815, 0.057, -49.5018).applyMatrix4(root.matrix));
  root.updateMatrixWorld(true);
}

export function openHospitalDoorway(geometry: BufferGeometry, scanMatrix: Matrix4) {
  const wall = geometry.index ? geometry.toNonIndexed() : geometry.clone();
  const positions = wall.attributes.position;
  const inverse = scanMatrix.clone().invert();
  const corners = [new Vector3(), new Vector3(), new Vector3()];
  for (let index = 0; index < positions.count; index += 3) {
    corners.forEach((corner, vertex) => corner.fromBufferAttribute(positions, index + vertex).applyMatrix4(scanMatrix));
    if (!corners.every(corner => corner.x >= 10.1 && corner.z < -49.4) ||
        !corners.some(corner => corner.x < 10.2) || !corners.some(corner => corner.x > 17.6)) continue;
    corners.forEach((corner, vertex) => {
      corner.y = Math.max(corner.y, 14.3);
      corner.applyMatrix4(inverse);
      positions.setXYZ(index + vertex, corner.x, corner.y, corner.z);
    });
  }
  positions.needsUpdate = true;
  wall.computeBoundingBox();
  wall.computeBoundingSphere();
  return wall;
}

export function prepareHospital(model: Object3D) {
  const walls = model.getObjectByName('Cube_wall2_0');
  if (!model.getObjectByName('Cube_Floor_0') || !(walls instanceof Mesh)) {
    throw new Error('Hospital scan is missing its floor or walls');
  }
  model.updateMatrixWorld(true);
  const originalWalls = walls.geometry;
  walls.geometry = openHospitalDoorway(originalWalls, walls.matrixWorld);
  originalWalls.dispose();
  const interior = new Group();
  interior.name = 'Scanned ward';
  interior.add(model);
  alignHospital(interior);
  model.traverse(object => {
    if (skipHospitalNode(object.name)) object.visible = false;
    if (!(object instanceof Mesh)) return;
    object.castShadow = object.receiveShadow = false;
    object.geometry.computeBoundingBox();
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      if (material instanceof MeshStandardMaterial) {
        material.metalness = 0;
        material.roughness = 0.88;
        material.envMapIntensity = 0.28;
        if (!GFX_BASE && material.name === 'Floor') {
          material.roughness = 0.49;
          material.envMapIntensity = 0.60;
        }
        if (!GFX_BASE && /^(metal|stainlessSteel)$/.test(material.name)) {
          material.metalness = 0.82;
          material.roughness = 0.38;
          material.envMapIntensity = 0.75;
        }
      }
    }
  });
  return interior;
}

function disposeModel(...roots: Object3D[]) {
  const geometries = new Set<Mesh['geometry']>();
  const materials = new Set<Material>();
  const textures = new Set<Texture>();
  const bitmaps = new Set<ImageBitmap>();
  for (const root of roots) root.traverse(object => {
    if (!(object instanceof Mesh)) return;
    geometries.add(object.geometry);
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      materials.add(material);
      for (const value of Object.values(material)) if (value instanceof Texture) textures.add(value);
    }
  });
  geometries.forEach(geometry => geometry.dispose());
  materials.forEach(material => material.dispose());
  textures.forEach(texture => {
    texture.dispose();
    if (typeof ImageBitmap !== 'undefined' && texture.image instanceof ImageBitmap) bitmaps.add(texture.image);
  });
  bitmaps.forEach(bitmap => bitmap.close());
}

export function createHospitalRoom(onReady: () => void) {
  const group = new Group();
  group.visible = false;
  const light = new HemisphereLight(0xf8fcff, 0xc8c9c2, 1.35);
  group.add(light);
  let model: Object3D | undefined;
  let disposed = false;
  let resourceError: string | undefined;
  const manager = new LoadingManager();
  manager.onError = url => { resourceError = url; };
  const started = performance.now();

  function releaseModel() {
    if (model) {
      disposeModel(model);
      model = undefined;
    }
    group.clear();
  }

  void new GLTFLoader(manager).loadAsync('/rooms/hospital/scene.gltf').then(gltf => {
    if (disposed) {
      disposeModel(gltf.scene);
      return;
    }
    model = gltf.scene;
    if (resourceError) throw new Error(`Could not load ${resourceError}`);
    const interior = prepareHospital(model);
    let triangles = 0;
    let visibleTriangles = 0;
    model.traverse(object => {
      if (object instanceof Mesh) triangles += (object.geometry.index?.count ?? object.geometry.attributes.position.count) / 3;
    });
    model.traverseVisible(object => {
      if (object instanceof Mesh) visibleTriangles += (object.geometry.index?.count ?? object.geometry.attributes.position.count) / 3;
    });
    group.add(interior);
    onReady();
    console.info(`[scene] Hospital room loaded in ${Math.round(performance.now() - started)} ms (${visibleTriangles}/${triangles} triangles visible)`);
  }).catch(error => {
    if (disposed) return;
    group.visible = false;
    releaseModel();
    console.warn('[scene] Hospital scan unavailable; using the procedural ward', error);
  });

  return {
    group,
    dispose() {
      disposed = true;
      releaseModel();
      group.removeFromParent();
    },
  };
}
