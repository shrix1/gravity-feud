/** How each mountain is lit and coloured. */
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
  far: { low: number; mid: number; rock: number; snow: number; snowLine: number; treeLine: number };
}
export const LOOKS: Record<string, BiomeLook> = {
  evergreen: {
    sky: { image: 'assets/sky/sky_b.webp', sunU: 0.59509, sunV: 0.23413, azimuth: 34 * DEG, elevation: 42, sunColour: 0xfff0dc, sunPower: 9, ground: 0x2a2a1c, hazeDensity: 0.00009, hazeTint: 0xb9cbe0, mistHeight: 10, mistDensity: 0.0007 },
    grade: { exposure: 0.56, contrast: 1.1, saturation: 1.08, cool: 0x050b12, warm: 0xfff4e2, vignette: 0.3, grain: 0.03 },
    shafts: 0.0028,
    ground: [
      { tint: [0.5, 0.49, 0.5], sat: 0.72 }, // packed dirt
      { tint: [0.52, 0.47, 0.42], sat: 0.8 }, // needles
      { tint: [0.44, 0.55, 0.31], sat: 1 }, // mossy ground
      { tint: [0.5, 0.48, 0.46], sat: 0.8 }, // mud
      { tint: [0.62, 0.64, 0.62], sat: 0.8 }, // mossy rock
      { tint: [0.4, 0.52, 0.26], sat: 1 }, // grass
      { tint: [0.52, 0.52, 0.53], sat: 0.6 }, // gravel
      { tint: [0.9, 0.86, 0.84], sat: 0.8 }, // forest soil
    ],
    far: { low: 0x16211a, mid: 0x26331f, rock: 0x6d6a66, snow: 0xe9eef5, snowLine: 1050, treeLine: 760 },
  },
};
