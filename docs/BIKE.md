# Bike asset

Original design, modelled in Python (no third-party files). Everything is in `public/assets/bike/` (3.2 MB).

| File | Content |
|---|---|
| `bike.glb` / `bike_lod1.glb` / `bike_lod2.glb` | 43,986 / 11,800 / 2,450 triangles, meshopt (`EXT_meshopt_compression`): set `MeshoptDecoder` on the loader |
| `bike_surface.webp` 2048 | shared atlas, linear. **R** ambient occlusion, **G** dust (0 clean, 1 covered), **B** worn edges |
| `bike_mask.png` 2048 | shared atlas, linear, for `paint` and `rim`. **R** primary, **G** secondary, **B** accent. On `rim` only B is used |
| `tyre_normal.png` 512x1024 | `rubber`, repeat, OpenGL normal map: tread blocks, sidewall |
| `tyre_surface.png` 512x1024 | `rubber`, repeat, linear. **R** AO, **G** dust, **B** tread height (0..8 mm) |
| `bike_chain.png` 256 | `chain`, repeat, sRGB grey to multiply with the chain colour, **A** = cut-out (`alphaTest` 0.5) |
| `bike_rig.json` | rear linkage table, see below |

All LODs use the same textures. UVs are glTF style: load the textures with `flipY = false`.
`plate` has its own plain 0..1 square over 0.19 x 0.19 m (u runs left to right for somebody facing the bike, v = 0 at the top).
The GLBs hold plain PBR values only, no textures. The default paint is solid orange-red until the mask is applied.

## Mixing (what the previews do)

```
paint:  base = mix(mix(primary, secondary, mask.g), accent, mask.b)
rim:    base = mix(rimColor, accent, mask.b)
all:    d = surface.g * dustAmount                 // 0.85 in the previews, animate it with mud
        color = mix(base, dustColor, d) * mix(0.25, 1, surface.r)     // or feed surface.r to aoMap
        roughness = mix(rough, 0.92, d);  metalness *= 1 - d
rubber: the same with tyre_surface, plus tyre_normal with normalScale (1, -1)
```

- `normalScale.y` is -1 because three.js derives the tangents from the downward glTF v axis.
- With `onBeforeCompile`, give each variant its own `customProgramCacheKey`, or three.js reuses one program for all of them.
- `rubber` and `chain` do not use the atlas, their uv runs past 1.

## Nodes and signs (checked in three.js 0.188)

The tree is the one in `CONTRACTS.md`. Every mesh sits in a child called `<node>_mesh`, so the named nodes are pure pivots.
Rest rotation is identity for everything except `steer`, `grip_l`, `grip_r`, `shock` and `chain_lower`.

| Move | Effect |
|---|---|
| `wheel_*.rotation.x` + | rolls forward |
| `crank.rotation.x` + | pedals forward; set `pedal_l/r.rotation.x = -crank` to keep them level |
| `steer` local Y + | turns **left** (towards +X). `steer` has a rest tilt of -27 degrees about X: use `rotateY`, or keep `rotation.x` and set `rotation.y` with order `XYZ` |
| `fork_lower.position.y` + | compresses, 0 to 0.20 |
| `swingarm.rotation.x` + | **lifts** the rear axle; 0.457 rad = 0.20 m |

At rest the left crank points forward and the right one back. Handles: `grip_l/r` (+-0.3325, 1.044, 0.253), local X outwards, local Y up;
`seat` (0, 0.862, -0.265); pedal nodes are at the platform centres (+-0.15, 0.345, -0.025 / -0.355).

## Rear linkage

Extra nodes: `rocker` and `shock` (under `frame`), `link` and `chain_lower` (under `swingarm`), `shock_shaft` and `shock_coil` (under `shock`).
If only `swingarm` turns, the link comes away from the rocker, so drive them all from `bike_rig.json`, interpolating rows by travel:

```
swingarm.rotation.x, link.rotation.x, rocker.rotation.x, shock.rotation.x, chain_lower.rotation.x   = value (absolute)
shock_shaft.position.z = shock_shaft_z;  shock_coil.scale.z = shock_coil_sz;  chain_lower.scale.z = chain_lower_sz
```

Clearances: past 0.19 m of rear travel the tyre touches the rear of the saddle (7 mm overlap at 0.20). At 0.20 m of fork travel the tyre
clears the crown by 7 mm. The stanchions meet the frame at about 78 degrees of steering.

## What it does by itself

`src/render/feel.ts` keeps a few numbers per rider from picture to picture (`Feel`), `Race3D.sense()` copies them into the rider's `Kit`, and the
shared materials read them from there. No sizes or timings anywhere else.

| Number | What you see | Where |
|---|---|---|
| `rateF/R` | spokes, nipples and rotor arms dissolve between 2.6 and 7 m/s, one instanced film for all wheels takes over | `fuse.ts: spokesOf`, `dress.ts`, `spin.ts` |
| `heat` | rotors go dull red after two seconds of hard braking, a wisp of smoke, steam in the wet | `spin.ts: glowing`, `particles.ts: wisp` |
| `rough` | number plate and cables tremble | `dress.ts: sway` |
| `chain` | the lower run whips, seven swings a second | `dress.ts: sway` |
| `wind`, `flap` | hem, sleeves and calves flutter; the movement depends on the rest position alone, so seams stay shut | `dress.ts: flutter` |
| `soak` | wet mud is dark and shines, dry mud is pale | `dress.ts` |

`sway()` in `tsl.ts` adds a movement before the bones, in the pose the model was saved in, and tells the temporal filter where it was a picture ago.
The part number of a vertex (`part.x`) has a second value, `part.y`: 1 on the front wheel, 2 on the rear one, 0 elsewhere.

## Rebuild

From the project root, with `BIKE_CACHE` pointing to any writable folder and `W` to a work folder:

```
BL="<Blender> -b -t 4 -P tools/blender/bike/build.py --"
$BL preview $W/shots side,chase            # plain materials, optional only=part_fork,part_wheels
$BL textures $W/tex                        # model, cull hidden faces, unwrap, bake AO, paint (add paint_only to repaint)
$BL shot $W/tex $W/shots side,linkage      # textured render
$BL export $W/work
node tools/blender/bike/assemble.mjs $W/work public/assets/bike
```

Then copy the images from `$W/tex` and `bike_rig.json` from `$W/work`. **Always ship textures and GLBs from the same `textures` run**: the atlas
is repacked each time. Hard points are in `dims.py`, one `part_*.py` per assembly, livery in `textures.py: graphics()`.
