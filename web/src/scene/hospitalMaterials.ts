import { MeshStandardMaterial, RepeatWrapping, SRGBColorSpace, TextureLoader, type Texture } from 'three';
import { GFX_BASE } from './gfx';

type Crop = [left: number, top: number, width: number, height: number];

export function createHospitalMaterials() {
  const loader = new TextureLoader();
  const textures: Texture[] = [];
  let disposed = false;

  function load(file: string, apply: (texture: Texture) => void, color: boolean, crop?: Crop) {
    const texture = loader.load('/rooms/hospital/textures/' + file, loaded => {
      if (disposed) return;
      if (crop) {
        const image = loaded.image as HTMLImageElement;
        const [left, top, width, height] = crop;
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(image.width * width);
        canvas.height = Math.round(image.height * height);
        const context = canvas.getContext('2d');
        if (!context) return;
        context.drawImage(image, left * image.width, top * image.height, canvas.width, canvas.height,
          0, 0, canvas.width, canvas.height);
        (loaded as Texture<unknown>).image = canvas;
      }
      apply(loaded);
    });
    if (color) texture.colorSpace = SRGBColorSpace;
    texture.wrapS = texture.wrapT = RepeatWrapping;
    texture.anisotropy = 4;
    textures.push(texture);
  }

  function material(file: string, color: number, crop?: Crop) {
    const surface = new MeshStandardMaterial({ color, roughness: 0.86 });
    load(file, texture => {
      surface.map = texture;
      surface.color.set(0xffffff);
      surface.needsUpdate = true;
    }, true, crop);
    return surface;
  }

  function surface(name: string, color: number) {
    const mat = material(name + '_baseColor.png', color);
    mat.normalScale.setScalar(0.22);
    load(name + '_normal.png', texture => { mat.normalMap = texture; mat.needsUpdate = true; }, false);
    load(name + '_metallicRoughness.png', texture => { mat.roughnessMap = texture; mat.needsUpdate = true; }, false);
    return mat;
  }

  // Crop baked black margins and surrounding geometry from the scan atlas.
  const floor = material('Floor_baseColor.png', 0x929b9b, [0.27, 0.26, 0.36, 0.36]);
  if (!GFX_BASE) {
    floor.roughness = 0.48;
    floor.envMapIntensity = 0.62;
  }
  return {
    floor,
    wall: surface('wall2', 0xd4ded9),
    ceiling: surface('CEILING', 0xc9cecc),
    door: material('HospDoor_baseColor.jpeg', 0xb48d79, [0.365, 0.095, 0.415, 0.81]),
    dispenser: material('handsani_baseColor.jpeg', 0xe2ded3, [0.01, 0.44, 0.1, 0.3]), // smooth white housing; the old crop hit beige UV-island gaps
    cabinet: material('cabinetDoors_baseColor.jpeg', 0xb89c79),
    sink: material('sink_baseColor.jpeg', 0xc7cbca),
    dispose() {
      disposed = true;
      textures.forEach(texture => texture.dispose());
    },
  };
}
