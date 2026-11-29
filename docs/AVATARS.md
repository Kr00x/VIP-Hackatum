# Adding realistic avatars

## Export from Avaturn

1. Open [Avaturn](https://avaturn.me/), choose **Create Avatar**, and use the team's synthetic portrait as the input photo. Choose a **full-body** avatar and customize the body, hair, and clothing to match the character.
2. Choose [**T2** (animated face)](https://docs.avaturn.me/docs/integration/bodies/), not T1 (static face). T2 includes ARKit blendshapes and Oculus-style visemes. If your export interface exposes separate switches for these, keep **both** enabled.
3. Keep the native **T-pose** bind pose. An **A-pose** is acceptable if the rig remains Mixamo-compatible; don't bake a seated pose or an animation into the bind pose. TalkingHead accepts either reference pose, strips the `mixamorig` bone-name prefix, and still expects the required humanoid bone names. Keep the Avaturn skeleton and named morph targets intact.
4. Use **1024 x 1024 (1K)** textures as the VIP browser budget when resolution is configurable. This is a project target based on [Avaturn's asset guidelines](https://docs.avaturn.me/docs/ux_customization/assets/general_guidelines/), not a guaranteed export control. If there is no resolution control, use the native export first; if you later resize textures, preserve the rig and shape keys and rerun the checks.
5. Use the editor's export/download action to save a **GLB (glTF 2.0)** with embedded textures, not FBX or a head-only mesh. Prepare the export under the exact lowercase filename below and put it in `web/public/avatars/`.

## Bundled avatars

The case names a physical GLB in `patient.avatar.url`. Hannah, Claire and Gregory select a material palette with `patient.avatar.look`. The scene applies the palette to that patient's model at load time. The fallback chain is the case model, the same-body Ready Player Me model, then MPFB.

| Person or role | File and source | Licence evidence | Changes in VIP |
| --- | --- | --- | --- |
| Frank Miller (both stroke cases) | `frank.glb`, team Avaturn export | Avaturn Terms of Use | Prepared rig and speech visemes, added jaw movement to A, O, E and I. |
| Margaret Hughes | `margaret.glb`, team Avaturn export | Avaturn Terms of Use | Prepared rig and speech visemes, added jaw movement to A, O, E and I. |
| Hannah Collins | `woman30.glb`, from `public/avatars/woman.glb` on the team's `essa-feature` branch. The GLB generator is “Avaturn.me \| Blender”. | Avaturn Terms of Use, no separate asset licence recorded | Prepared speech visemes and widened vowels. Warm auburn hair and a blue outfit tint. |
| Claire Donnelly | Same `woman30.glb` and source as Hannah | Same Avaturn terms | Same speech shapes. Dark brown hair and a rose outfit tint. |
| Gregory Hale | `frank.glb`, the VIP team's Avaturn export also used for Frank Miller | Avaturn Terms of Use | Shares Frank's prepared rig and widened speech vowels. Dark chestnut hair, a muted teal outfit and a warmer skin tint on the face and body. |
| Linda Miller | `linda.glb`, team Avaturn export | Avaturn Terms of Use | Prepared rig and speech visemes. Original materials and vowel amplitudes. |
| Tom Miller | `tom.glb`, team Avaturn export | Avaturn Terms of Use | Prepared rig and speech visemes. Original materials and vowel amplitudes. |
| Julia and David, same-body fallbacks | `julia.glb`, `david.glb`. Both files credit Ready Player Me in their metadata. | Ready Player Me copyright, no individual licence identified for these two files in the repository | Bundled unchanged. Base mode uses Julia for Hannah and Claire and David for Gregory. |
| Last-resort fallback | `mpfb.glb`, Blender/MPFB TalkingHead example | CC0 per the bundled TalkingHead README | Bundled unchanged. |

The team generated the portrait references with RealVisXL. The repository licence does not relicense the model exports. [Avaturn](https://avaturn.me/) · [Avaturn Terms of Use](https://docs.google.com/document/d/e/2PACX-1vT5_TR6-MNs29LqI-LLKHvIKHVE0iluuapOpHODGRVDaqyfuCsEgaiE3ZIliI1-FN_-9rxJZ3iVo_jJ/pub) · [Bundled TalkingHead credits](../vendor/TalkingHead/README.md)

## Preparation and checks

Run the preparation tool on a full-body source with embedded textures, a humanoid skeleton and named facial morphs. It recognises joint aliases and synthesises missing speech visemes from available ARKit shapes. The optional vowel pass adds weighted `jawOpen` deltas to A, O, E and I, including the lower teeth where the model provides a jaw target. The pass is idempotent and preserves consonant shapes. In the full scene, streamed A and O vowels receive up to 1.45 times their original weight, capped at 1.

```sh
npx tsx scripts/avatar-prep.ts woman.glb web/public/avatars/woman30.glb --open-vowels --report
npx tsx scripts/test-avatar-prep.ts
npx tsx scripts/check-avatars.ts
npx tsx scripts/check-cases.ts
```

Use `?gfx=base` to see the original camera, room and avatar choices. Frank and Margaret use one physical model each. The legacy view removes the added vowel displacements from the loaded geometry.
