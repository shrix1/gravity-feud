/** How each mountain is lit and coloured. */
import type { FarLook } from './terrain.ts';
import type { Grade } from './view.ts';
import type { SkyLook } from './sky.ts';
import type { GroundTint } from './terrain.ts';

const DEG = Math.PI / 180;
export interface BiomeLook {
  sky: SkyLook;
  grade: Grade;
  /** light shafts */
  shafts: number;
  /** same order as the texture layers in tools/assets/ground.mjs */
  ground: GroundTint[];
  far: FarLook;
  /** the fourth cover channel means snow instead of burnt ground */
  snow?: boolean;
  /** colour of the dirt that ends up on bikes and backs */
  dirt: number;
  /** moss on stones, 0..1 */
  moss: number;
}
export const LOOKS: Record<string, BiomeLook> = {
  evergreen: {
    sky: { image: 'assets/sky/sky_b.webp', sunU: 0.59509, sunV: 0.23413, azimuth: 34 * DEG, elevation: 42, sunColour: 0xfff0dc, sunPower: 9, ground: 0x2a2a1c, hazeDensity: 0.00009, hazeTint: 0xb9cbe0, mistHeight: 0, mistDensity: 0.00026, clouds: 0.72 },
    grade: { exposure: 0.77, contrast: 1.31, saturation: 1.19, cool: 0x070d14, warm: 0xfff4e2, vignette: 0.3, grain: 0.03 },
    shafts: 0.0028,
    ground: [
      { tint: [0.5, 0.49, 0.5], sat: 0.72 }, // packed dirt
      { tint: [0.52, 0.47, 0.42], sat: 0.8 }, // needles
      { tint: [0.25, 0.4, 0.21], sat: 0.85 }, // mossy ground
      { tint: [0.5, 0.48, 0.46], sat: 0.8 }, // mud
      { tint: [0.62, 0.64, 0.62], sat: 0.8 }, // mossy rock
      { tint: [0.2, 0.35, 0.13], sat: 0.95 }, // grass
      { tint: [0.52, 0.52, 0.53], sat: 0.6 }, // gravel
      { tint: [0.9, 0.86, 0.84], sat: 0.8 }, // forest soil
    ],
    far: { low: 0x16211a, mid: 0x26331f, rock: 0x6d6a66, snow: 0xe9eef5, snowLine: 1050, treeLine: 760 },
    dirt: 0x4a3a2b,
    moss: 0.55,
  },
  canyon: {
    sky: { image: 'assets/sky/sky_canyon.webp', sunU: 0.60046, sunV: 0.26147, azimuth: -42 * DEG, elevation: 38, sunColour: 0xffe7c4, sunPower: 10.5, ground: 0x6e3d24, skySat: 1.75, skyTint: 0xe6f1ff, hazeDensity: 0.00007, hazeTint: 0xe9cdb0, mistHeight: -40, mistDensity: 0.00025, clouds: 0.45 },
    grade: { exposure: 0.66, contrast: 1.29, saturation: 1.12, cool: 0x0a0a14, warm: 0xfff0da, vignette: 0.28, grain: 0.028 },
    shafts: 0.0016,
    ground: [
      { tint: [0.82, 0.78, 0.76], sat: 0.95 }, // packed red dirt
      { tint: [0.92, 0.88, 0.84], sat: 1 }, // red sand
      { tint: [0.8, 0.74, 0.7], sat: 0.95 }, // sandy gravel
      { tint: [0.6, 0.56, 0.54], sat: 0.9 }, // dark stones
      { tint: [0.92, 0.84, 0.8], sat: 1 }, // sandstone
      { tint: [0.86, 0.8, 0.76], sat: 0.95 }, // cracked earth
      { tint: [0.82, 0.78, 0.74], sat: 0.9 }, // stones
      { tint: [0.8, 0.74, 0.72], sat: 0.95 }, // fine soil
    ],
    far: { low: 0x8a4a2c, mid: 0xa66238, rock: 0xa8623e, snow: 0xd9a070, snowLine: 99999, treeLine: -99999, relief: 0.4, scrub: 0x3c4226 },
    dirt: 0x9a5a36,
    moss: 0,
  },
  highline: {
    sky: { image: 'assets/sky/sky_ridge.webp', sunU: 0.59729, sunV: 0.34302, azimuth: 46 * DEG, elevation: 32, sunColour: 0xffeed4, sunPower: 9.5, ground: 0x5c6350, hazeDensity: 0.00008, hazeTint: 0xc2d6ee, mistHeight: 0, mistDensity: 0.0002, clouds: 0.62 },
    grade: { exposure: 0.6, contrast: 1.27, saturation: 1.14, cool: 0x060d18, warm: 0xfff3e0, vignette: 0.28, grain: 0.028 },
    shafts: 0.0016,
    ground: [
      { tint: [0.66, 0.65, 0.64], sat: 0.7 }, // rocky trail
      { tint: [0.6, 0.6, 0.59], sat: 0.6 }, // gravel
      { tint: [0.4, 0.56, 0.34], sat: 0.9 }, // grassy path
      { tint: [0.5, 0.48, 0.46], sat: 0.8 }, // mud
      { tint: [0.74, 0.76, 0.78], sat: 0.7 }, // limestone
      { tint: [0.3, 0.47, 0.18], sat: 1 }, // meadow
      { tint: [0.62, 0.62, 0.62], sat: 0.6 }, // scree
      { tint: [0.6, 0.57, 0.53], sat: 0.8 }, // soil
    ],
    far: { low: 0x2b3a20, mid: 0x4c5e30, rock: 0x7f7d7a, snow: 0xeef3fa, snowLine: 640, treeLine: 420 },
    snow: true,
    dirt: 0x5a4a3a,
    moss: 0.18,
  },
};
