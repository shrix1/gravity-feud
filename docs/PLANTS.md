# Vegetation set

Scripts: `tools/blender/plants/`. Files: `public/assets/plants/`, `public/assets/trees/`. Manifest: `public/assets/plants.json`
(paths in it are relative to `public/assets/`). Reference materials that were used for every preview: `tools/blender/plants/preview/materials.js`.

## Using it

- GLBs hold geometry only. They have **no texture references**, so that 33 files do not load the same atlases 33 times. Load each
  KTX2 of `textures` once per `family` and share it. The same paths are in `material.userData` (`family`, `color`, `normal`, `orm`).
- Nodes `LOD0`, `LOD1`, `LOD2` with identity transforms; materials `bark` (opaque) and `leaf` (MASK, double sided).
- One vertex layout everywhere: POSITION f32x3, NORMAL i8n x3, TEXCOORD_0 f32x2, COLOR_0 u8n x4; meshopt (`EXT_meshopt_compression`).
- `COLOR_0` is data, not a tint: **set `vertexColors = false`** and read it with `attribute( 'color', 'vec4' )`.
  R = branch flex (0 at the trunk, 1 at the tips; trunk itself is 0, add your own trunk sway from height), G = random phase per branch,
  B = ambient occlusion (0 dark, 1 open), A = optional moss mask on fir / pine bark (1 at the foot, fades out by 2.4 m), 1 on leaves.
- Bark textures repeat (`RepeatWrapping`) except family `dead` and `desert`, which are unique unwraps. Leaf atlases clamp.
- Trees reach 0.3 m below y = 0, so they can stand on a slope. Logs lie along local X and are sunk a little.
- `collision` is `"none"` or `{type, ...}`. Logs use `{type:"capsule", axis:"x", halfLength, r, y}`, which the contract does not list.

## Things that go wrong easily

1. Shadows: three 0.188 ignores `opacityNode` in the shadow pass. Put alpha in `colorNode` as `vec4( rgb, a )`, or trees cast solid quads.
2. Leaf normals are bent outwards from crown and branch. Do not flip them on back faces (`normalViewGeometry`, not `normalView`).
3. Normal maps are OpenGL (+Y up) and V runs down, so the green channel needs `-dP/dv` (see `bentNormal`).
4. Specular must fade out when looking towards the sun, otherwise back-lit needles turn white; `translucency` times shadowed sunlight
   gives the glow. A thickness attenuation of about 0.24 worked with sun intensity 5.
5. Cards seen edge-on streak: `facing()` dissolves them in the camera pass.

## Alpha

`alphaTest` **0.4** for every leaf atlas and impostor. Mips are hand-made: alpha is rescaled per atlas cell and level so that the share
of texels above 0.4 stays that of level 0. Another threshold changes the density in the distance. Colour is dilated under the alpha.

## Impostors

`<id>_imp_color.ktx2`: 2048 x 512, sRGB albedo, A = coverage. `<id>_imp_normal.ktx2`: 1024 x 256, linear,
`RGB = n * 0.5 + 0.5` in the space of that view (x = right, y = up, z = towards the viewer), A = ambient occlusion.
View k fills columns k/8 to (k+1)/8 and shows the tree from a camera at `( sin, 0, cos )( k * 45 deg )`. The card is `imp.w` by `imp.h` metres,
centred on the tree origin, bottom at `imp.y0`. World normal = `right * n.x + up * n.y + toViewer * n.z`.
For a tree turned by `yaw`: `k = ( atan2( toCam.x, toCam.z ) - yaw ) / 45 deg`. A card has no self-shadow, so the reference
material multiplies the albedo by `0.5 + 0.5 * AO`. Baked from LOD1.

## Textures

| family | used by | leaf colour | leaf normal | bark colour / normal / ORM |
|---|---|---|---|---|
| fir | treeA, treeB, snag, sapling | 2048² UASTC+zstd | 1024² UASTC | 1024² ETC1S / UASTC / ETC1S |
| pine | treeC | 2048x1024 UASTC | 1024x512 UASTC | 1024² ETC1S / UASTC / ETC1S |
| under | fern, grass, bush, flower, debris | 2048² ETC1S | 1024² UASTC | |
| dead | log, stump | | | 2048² ETC1S / 1024² UASTC / 1024² ETC1S |
| meadow | meadow, alpine | 2048x1024 ETC1S | 1024x512 UASTC | |
| desert | quiver, searsia, dryshrub | 2048x1024 ETC1S | 1024x512 UASTC | 1024² (quiver) |

ORM: R = occlusion, G = roughness, B = metalness = 0.

## Rebuilding

`P=tools/blender/plants`, `py` = a Python with numpy, scipy, pillow (the scratch venv), `bl` = `Blender -b -t 4 --factory-startup -P`.

1. `python3 -I $P/fetch.py`, plus `bark_brown_02` and `pine_bark` (diff, nor_gl, rough, disp at 2k) into `src/<id>/<map>.jpg`
2. `py $P/sprays.py`, `bl $P/bake_boughs.py -- fir`, `... -- pine`, `bl $P/bake_models.py --`
3. `py $P/atlas.py fir 2048 2048 .9 litter`, `py $P/atlas.py pine 2048 1024 .9`, `py $P/atlas_under.py under` (also `meadow`, `desert`), `py $P/bark.py`
4. `py $P/encode.py <master name> ...` (leaf atlases and bark first: the impostor bake reads the shipped KTX2)
5. `py $P/trees.py`, `py $P/plants.py`, `bl $P/scan_lods.py --`, `py $P/deadwood.py`, `py $P/quiver.py`
6. `py $P/impostors.py bake`, `py $P/impostors.py finish`, `py $P/encode.py <id>_imp_color <id>_imp_normal ...`
7. `node $P/optimize.mjs`, `py $P/manifest.py`; previews and checks: `node $P/preview/run.mjs jobs.json`

## Sources (all Poly Haven, CC0-1.0, https://polyhaven.com/license)

Shipped content derives from: `fir_tree_01` and `pine_tree_01` (twig maps only), `fern_02`, `grass_medium_01`, `grass_medium_02`, `shrub_02`,
`shrub_03`, `shrub_sorrel_01`, `periwinkle_plant`, `dandelion_01`, `flower_ursinia`, `tree_stump_01`, `tree_stump_02`, `dead_tree_trunk`,
`dead_tree_trunk_02`, `forrest_ground_01` (moss), `quiver_tree_02`, `searsia_burchellii`, and two bark textures that are not in the research
manifest: `bark_brown_02` and `pine_bark` (`https://polyhaven.com/a/<id>`). These still have to be added to `docs/ASSETS.md`.
