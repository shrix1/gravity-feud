# Rider

Files in `public/assets/rider/` (4.6 MB in total):

| File | What |
|---|---|
| `rider.glb`, `rider_lod1.glb`, `rider_lod2.glb` | 29,730 / 8,974 / 1,981 triangles, one `SkinnedMesh` per material, same 20 bones and 6 empties. Meshopt compressed (`EXT_meshopt_compression`), positions are plain float metres. No textures inside: the materials only carry a name and a flat fallback colour. |
| `rider_base.webp` | base colour (sRGB) |
| `rider_mask.webp` | R = primary, G = secondary, B = accent, black = keep the base colour (linear) |
| `rider_orm.webp` | R = AO, G = roughness, B = metalness (linear) |
| `rider_normal.webp` | tangent space, OpenGL, +Y up (linear) |
| `rider_info.json` | number rectangle, limb lengths, six ready poses |

The textures are WebP, not PNG as the contract says: the same four PNGs are over 10 MB. All are 2048 px and shared by the three LODs.

## Loading

- `GLTFLoader` needs `setMeshoptDecoder(MeshoptDecoder)`.
- Textures: `flipY = false`; `colorSpace = SRGBColorSpace` for the base only; anisotropy 4 or more.
- The geometry has a `tangent` attribute that matches the baked normal map. Keep it.
- Keep `jersey`, `pants` and `visor` double-sided (they are marked so in the GLB).
- Colour: `albedo = base * mix(1, primary, mask.r) * mix(1, secondary, mask.g) * mix(1, accent, mask.b)`.
  The base is a neutral grey of 0.84 (linear) wherever the mask is set, so tints come out about 16% darker than the colour you pass.
- Good extras: clearcoat 0.5 / roughness 0.05 on `helmet`; a small tiling knit normal on `jersey` for cameras closer than 1 m (the atlas has 1.15 mm per texel).
- LOD2 has no `skin` mesh (the neck cannot be seen at that distance).

## Name and number on the back

Print inside this UV rectangle (glTF convention, origin at the top left of the image), only on the `jersey` material:

`u 0.4147 to 0.5204`, `v 0.7729 (top) to 0.8706 (bottom)`: 0.25 m wide and 0.231 m high on the cloth, upright, reads
correctly from behind, 216 x 200 texels. Stretch inside it: median 1.03 across, 0.98 along, worst 1.10 / 0.93. It is a plain primary-colour area.
Draw the text into a separate canvas or SDF texture mapped to this rectangle, so that it stays sharper than the atlas. In the riding crouch the
fold at the waist starts right below the rectangle. Bent over the bars, the cloth already folds in its lower third: the game keeps the number in the
upper 15 cm (`src/render/dress.ts`), anything longer loses its foot.

The game paints the sleeves itself: everything of the jersey more than 0.17 m down the arm of the standing figure gets the second colour, whatever the
mask says, and the gloves get the main colour (the accent when that is nearly black).

## Skeleton

`root > hips > spine > chest > neck > head`, `chest > clavicle_* > upperarm_* > forearm_* > hand_*`, `hips > thigh_* > shin_* > foot_*`.

Local axes at rest, the same rule for every bone except the feet:

- **+Y runs down the bone** (towards the child). Spine bones, neck and head point straight up, so root, hips, spine, chest, neck and head have an **identity world rotation at rest** (X left, Y up, Z forward).
- **+Z faces the rider's front.** X = Y x Z.
- So **a positive rotation about local X always swings the tip of the bone towards the front**: elbow flexion is +X, hip flexion is +X, spine bending forward is +X, **knee flexion is -X**. Left and right have the same sign.
- Feet: +Y points to the toes and is exactly horizontal at rest, +Z is up. Positive X lifts the toes. "Sole level" is the rest rotation.
- The X axes of thigh and shin point to the rider's right (-X in model space) on both sides; upper arm and forearm X is `(-0.71, -0.71, 0)` on the left and `(-0.71, +0.71, 0)` on the right.

Two-bone IK recipe (this is what `tools/blender/rider/rig.py: solve()` does): Y = direction to the child joint; for the arm, Z = the part of the
forearm direction that is perpendicular to the upper arm (for the leg: minus that part); X = Y x Z; the lower bone uses the same X.

Lengths (m): upper arm 0.2698, forearm 0.2646, thigh 0.4549, shin 0.4568. Rest: the arms point 45 degrees down with a 10 degree elbow bend.

### Empties

| Name | Parent | Rest position | Meaning |
|---|---|---|---|
| `hold_l`, `hold_r` | hands | (+-0.635, 0.997, 0.077) | centre of the 32 mm bar in the fist. X = along the bar, away from the body; Y = out of the back of the hand; Z = X x Y |
| `sole_l`, `sole_r` | feet | (+-0.196, 0, 0.155) | under the ball of the foot, axes = model axes at rest |
| `eye` | head | (0, 1.704, 0.140) | between the eyes, axes = model axes |
| `back` | chest | (0, 1.33, -0.155) | between the shoulder blades |

To grip the bar: put `hold_*` on the grip centre with X along the grip's X, then roll the hand about X until the wrist is straight. With hold Y starting straight up,
the roll that suits the attack position is **+48 degrees about X on the left and -48 degrees on the right** (knuckles roll forward and down on both sides); 62 when standing, 20 in the deep crouch.
Best elbow pole in the attack position: `(+-1, 0.3, -0.35)`; knee pole `(+-0.3, 0, 1)`.

`rider_info.json > poses` holds `attack`, `crouch`, `stand`, `superman`, `punch`, `tumble` as local quaternions (x, y, z, w) for every bone plus the local position of `hips`
(the root stays at the origin). All of them except `tumble` fit the shipped bike (grips at +-0.3325, 1.044, 0.253, level cranks, left foot forward).

## On the bike

`src/render/riderview.ts` poses the figure every frame from the state of the race alone, so races, replays, ghosts and riders from the network all look the same.

- Corners: `tilt` is the lean of the bike against the ground, without the part a berm takes over. Hips, chest and elbows stay above the bike in proportion to it;
  `weight` says which foot stands at the bottom. The cranks you see (`turn`) are not the ones of the race: legs rest in corners and above about 70 km/h.
- `sprint` 0 to 1: out of the saddle, the bike swings away from the foot that pushes. `fold` -1 to 1: long in take-off and landing, bike pulled up in between.
- `HABITS`: eight characters by rider number, also for waiting on the grid; `ready` is set when the lights start to count.
- Blows: `aim()` before every update of a swing, `hit()` when somebody is struck. The clock of a swing is `SWING` in `shared/race.ts`; the arm is long when it counts.
- Hands never leave the bar unless they are told to (`LOOSE`): where an arm would be too short or too crowded, hips and chest give way.

## How it is made

`tools/blender/rider/build.sh` rebuilds everything headless in about 7 minutes (Blender 5.3, clang, node). In short: MakeHuman body, athletic adult targets, fists closed on a 32 mm bar;
jersey and trousers cut from the body's own edge rings with ease; `cloth.c` (a small XPBD solver) carries them from the rest pose into the riding crouch with gravity, wind, friction and self collision;
the draped cloth (94k and 63k vertices) is moved back into the rest pose by inverting the final skin weights. That is why the attack position shows the simulated cloth exactly.
Helmet, goggles, shoes and gloves are signed distance models, reduced and baked. `preview.py` renders any pose, `rig.py` holds the poses.

Changing the `drape` pose or the garment patterns needs stage 4 (cloth) again; colours and graphics only need stage 10: `./build.sh 10`.

## Licence of the source data

The body mesh, targets, rig and weights come from github.com/makehumancommunity/makehuman, commit `a8bc2d54ff0ac92e78ff71431b1023eda42bf482`. Checked on 2026-12-25:

- `LICENSE.md`, section C: base mesh, proxies, targets, clothes and poses "have been released under CC0 1.0 Universal"; full text in `LICENSE.ASSETS.md` (CC0 1.0).
- The files say it themselves: `base.obj` and every `.target` "explicitly released as CC0 in september 2020", `default_weights.mhw` has `"license": "CC0"`.
- Section B: only the program code is AGPL. None of it is used, copied or run here; the scripts read the data files with their own parser.

Everything else (clothing, helmet, graphics, textures, solver) is made for this project. There are no brand names or logos.

## Known limits

- The folds are fixed in shape: they were simulated for the crouch. Standing upright, the elbows and the backs of the knees keep some of that bulk, and in a full stretch (superman) the hem bunches up at the waist.
- Past about 120 degrees of hip bend the thigh passes through the side of the jersey.
- The cloth was draped once, so left and right folds differ and the number drifts slightly to the left near the waist.
