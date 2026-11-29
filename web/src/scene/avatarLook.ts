import { Color, Mesh, MeshStandardMaterial, type Object3D } from 'three';
import { vowelJawOffsets, type PatientLook } from '../../../shared/avatars';

// In the Frank export the scalp and face share a colour atlas. The central face,
// ears and neck keep the skin tint. The texture's lightness feathers the hairline.
function tintHead(material: MeshStandardMaterial, look: PatientLook) {
  material.onBeforeCompile = shader => {
    shader.uniforms.hairTint = { value: new Color(look.hair) };
    shader.uniforms.skinTint = { value: new Color(look.skin) };
    shader.fragmentShader = 'uniform vec3 hairTint;\nuniform vec3 skinTint;\n' + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `
      #include <map_fragment>
      float crown = 1.0 - smoothstep(0.16, 0.27, vMapUv.y);
      float sides = smoothstep(0.13, 0.24, abs(vMapUv.x - 0.5));
      float scalp = max(crown, sides) * (1.0 - smoothstep(0.59, 0.69, vMapUv.y));
      float hair = scalp * (1.0 - smoothstep(0.075, 0.18, diffuseColor.r));
      diffuseColor.rgb *= mix(skinTint, hairTint, hair);
    `);
  };
}

export function applyPatientLook(root: Object3D, look: PatientLook) {
  root.traverse(object => {
    if (!(object instanceof Mesh)) return;
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      if (!(material instanceof MeshStandardMaterial)) continue;
      if (material.name.startsWith('avaturn_hair_')) {
        material.color.set(look.hair);
      } else if (material.name === 'avaturn_look_0_material' || material.name === 'outfit') {
        material.color.set(look.outfit);
      } else if (look.skin && material.name === 'AvatarBody') {
        material.color.set(look.skin);
      } else if (look.skin && material.name === 'AvatarHead' && material.map) {
        tintHead(material, look);
      }
    }
  });
}

// The improved file already contains both the original jaw and the widened vowels.
// Undo the bake before TalkingHead builds its morph tables, only for the legacy view.
export function restoreBaseVowels(root: Object3D) {
  root.traverse(object => {
    if (!(object instanceof Mesh) || !object.morphTargetDictionary) return;
    const slots = object.morphTargetDictionary;
    for (const attrs of [object.geometry.morphAttributes.position, object.geometry.morphAttributes.normal]) {
      const jaw = attrs?.[slots.jawOpen];
      if (!jaw) continue;
      for (const [name, amount] of Object.entries(vowelJawOffsets)) {
        const vowel = attrs?.[slots[name]];
        if (!vowel || vowel === jaw) continue;
        for (let i = 0; i < vowel.count; i++) {
          vowel.setXYZ(i, vowel.getX(i) - amount * jaw.getX(i),
            vowel.getY(i) - amount * jaw.getY(i), vowel.getZ(i) - amount * jaw.getZ(i));
        }
      }
    }
  });
}
