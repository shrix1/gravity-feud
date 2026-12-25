# Gravity Feud: build contracts

Working title: **Gravity Feud**. A browser game: arcade downhill mountain-bike racing with fighting, tricks that earn
boost, shortcuts and huge jumps, in the spirit of early-2000s console downhill racers, with photoreal graphics.
Everything original: no names, logos, art, music or tracks from any existing game or real brand.

This file is the agreement between the people and agents building in parallel. If something here is impossible, do the
closest thing that keeps the names and units below, and say so in your final message.

## 0. Ground rules

- Project root: `/Users/shri/Desktop/shri/downhill`. Only write inside the paths your brief names.
- Scratch work: `/private/tmp/claude-501/s/528686449658/scratchpad/<your-area>`.
- three.js is pinned at **0.188.0** (WebGPURenderer + TSL). TypeScript, ESM, Vite. No React.
- Licences: only CC0 / public domain / self-made. Record every third-party file in `docs/ASSETS.md` (id, source, licence, url).
- The Mac is shared by several builders and has 16 GB: run at most one Blender or one Chrome at a time per builder, Blender
  with `-t 4`, and keep every single command to about a minute. Leave no background processes behind.
- Never `git commit`; the integrator does that. Never deploy. Never open windows or browser tabs on the user's screen:
  always headless (`Blender -b`, Chrome `--headless=new`).

Tools (already installed, do not install others globally):

| Tool | Path |
|---|---|
| Blender 5.3.1 | `/private/tmp/claude-501/s/528686449658/scratchpad/tools/Blender.app/Contents/MacOS/Blender` |
| ktx / toktx 4.4.2 | `/private/tmp/claude-501/s/528686449658/scratchpad/tools/bin/ktx`, `.../toktx` |
| Chrome (headless, real GPU) | `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome --headless=new --enable-gpu --use-angle=metal --enable-unsafe-webgpu --user-data-dir=<own temp dir>` |
| gltf-transform, meshoptimizer, sharp, playwright-core | in the project's `node_modules` |

## 1. Units and axes

- Metres, seconds, radians, kilograms. Right-handed, **Y up**.
- World: the mountain descends towards **+Z**. Heading `yaw`: `forward = (sin yaw, 0, cos yaw)`.
- Bike and rider **model space (in the final GLB)**: forward **+Z**, up **+Y**, so the rider's **left is +X**, right is -X.
  (In Blender that means the model faces -Y; always verify in the exported GLB, not in Blender.)
- Model origin: on the ground (y = 0), midway between the two axles, suspension fully extended (unloaded).

## 2. Bike (modern downhill race bike)

Dimensions: wheelbase **1.26**, rear axle `(0, 0.370, -0.630)`, front axle `(0, 0.370, +0.630)`, tyre outer radius
**0.370**, tyre width 0.062, bottom bracket `(0, 0.345, -0.190)`, crank length 0.165, head angle **63 degrees** from the
ground, dual-crown fork with 0.20 travel, rear travel 0.20, handlebar width 0.80 with slight rise and back-sweep, grip
centre height about 1.03, saddle low (about 0.80 high) as downhill riders set it. Mullet or full 29 is fine as long as
both tyre radii are 0.370.

GLB node tree, exact names (extra child nodes are fine). `LOD0`: `bike.glb`, `LOD1`: `bike_lod1.glb`, `LOD2`:
`bike_lod2.glb`, same names in all of them.

```
bike                      root at the origin, identity transform
  frame                   main frame, seatpost, saddle, shock body, guards, cables that do not move
  swingarm                pivot node at the main pivot, rest rotation identity; +rotation about local X lifts the rear axle or lowers it (document the sign)
    wheel_rear            pivot exactly at the rear axle, spins about local X; rolling forward = +rotation about +X
    caliper_rear
  shock_shaft             (optional) slides or is hidden
  steer                   pivot on the steering axis at the head tube; its local +Y points UP ALONG the steering axis; steering = rotation about local Y
    fork_upper            crowns, stanchions, stem, bar, grips, levers, number plate
    fork_lower            slides along local Y; compression = +Y
      wheel_front         pivot exactly at the front axle, spins about local X
      caliper_front
    grip_l, grip_r        empties at the centre of each grip, local X along the bar pointing outwards
  crank                   pivot at the bottom bracket, spins about local X; pedalling forward = +rotation about +X
    pedal_l, pedal_r      pivot on the pedal axle; the game counter-rotates them to stay level
  seat                    empty at the top centre of the saddle
```

Material names (the game swaps in its own TSL materials by name, reading the textures you ship):
`paint` (frame colour, uses a mask for two-tone graphics), `carbon`, `metal_dark`, `metal_light`, `stanchion`, `rubber`
(tyres), `rim`, `disc`, `plastic`, `grip`, `saddle`, `cable`, `chain`, `plate` (number plate).

Budgets (triangles): LOD0 <= 45k, LOD1 <= 12k, LOD2 <= 2.5k. One UV set `TEXCOORD_0`. Vertex colour not needed. If you
bake, ship `bike_ao.png` style textures in the same folder.

## 3. Rider

Athletic adult, 1.80 m, full downhill race kit: **full-face helmet with visor, goggles with a mirrored lens, long-sleeve
loose jersey, race trousers, knee pads under the trousers, gloves, flat-pedal shoes**, optional low-profile back protector shape.
No visible face or hair. Cloth must read as cloth: folds at elbows, waist, crotch, behind the knees, with a normal map.

`rider.glb` (LOD0 <= 30k tris), `rider_lod1.glb` (<= 9k), `rider_lod2.glb` (<= 2k). One `SkinnedMesh` per material is
fine. Same skeleton in all LODs. Bone names, exactly:

```
root > hips > spine > chest > neck > head
chest > clavicle_l > upperarm_l > forearm_l > hand_l       (and _r)
hips  > thigh_l > shin_l > foot_l                          (and _r)
```

- Rest pose: standing, arms in a relaxed A-pose (about 45 degrees down), legs straight and slightly apart, facing +Z, soles at y = 0.
- Fingers are modelled closed around a 32 mm bar (no finger bones). The bar axis runs through the fist: add empties
  `hold_l`, `hold_r` (children of the hands) at the fist centre, local X along the held bar pointing outwards (away from the body).
- Empties `sole_l`, `sole_r` (children of the feet) under the ball of each foot, where it meets the pedal.
- Empty `eye` (child of head) between the eyes for the helmet camera; empty `back` (child of chest) for cloth/number effects.
- The game drives all bones with its own IK and procedural animation, so skin weights must deform cleanly for: deep crouch
  (hip and knee flexion past 110 degrees), elbows bent 100 degrees and flared out, torso pitched 60 degrees forward,
  head tilted 50 degrees back relative to the torso, arms reaching straight out sideways or overhead.
- Material names: `jersey`, `pants`, `gloves`, `helmet`, `visor`, `goggle_frame`, `goggle_lens`, `shoes`, `pads`, `skin`.
- Colour customisation: ship `rider_mask.png` (R = primary colour area, G = secondary, B = accent; black = keep the base colour)
  on the same UVs, plus `rider_normal.png` (OpenGL, +Y up), `rider_orm.png` (R = AO, G = roughness, B = metalness) and
  `rider_base.png` (neutral light-grey cloth detail where the mask applies, real colour elsewhere).

## 4. Static assets (rocks, plants, trees, props)

Optimised files live in `public/assets/<category>/<id>.glb` with meshopt-compressed geometry, plus KTX2 or WebP textures.

- Every GLB has nodes `LOD0`, `LOD1`, `LOD2` (each a single mesh or a few primitives), origin at the ground contact point,
  +Y up, real-world metres.
- Foliage: alpha-tested cards, `alphaMode: MASK`, vertex colour `COLOR_0`: R = wind weight (0 at the root, 1 at the tips),
  G = per-branch random phase, B = baked ambient occlusion (0 dark, 1 open).
- Trees additionally have an impostor: `public/assets/trees/<id>_imp_color.*` (RGBA) and `<id>_imp_normal.*` as an atlas of
  8 horizontal views in one row (view k is the tree seen from yaw = k * 45 degrees), with the metric size in the manifest.
- `public/assets/manifest.json` lists everything: id, category, biome tags, file, bounding radius, height, LOD triangle counts,
  textures, collision hint (`{type:"cylinder", r, h}` for trunks, `{type:"ellipsoid", rx, ry, rz}` for rocks, `none` for soft plants).

## 5. Bike state shared by physics, view, audio and network

Defined in `shared/types.ts`. Everyone reads it, only `shared/bike.ts` (or the network layer for remote riders) writes it.

## 6. Network

Binary state packets, JSON for everything else, one Durable Object per room. Defined in `shared/protocol.ts`.

## 7. Audio

`src/audio/audio.ts` exports `class GameAudio`. See `src/audio/CONTRACT.md`.

## 8. UI

HTML/CSS overlay above the canvas, fully usable with keyboard, mouse, Xbox pad and PlayStation pad. See `src/ui/CONTRACT.md`.
