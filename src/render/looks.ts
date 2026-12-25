/** How each mountain is lit and coloured. */
import type { Daylight } from '../../shared/types.ts';
import type { FarLook } from './terrain.ts';
import type { Grade } from './view.ts';
import type { SkyLook } from './sky.ts';
import type { GroundTint } from './terrain.ts';

/** What falls from the sky or blows across the land. */
export interface Weather {
  kind: 'rain' | 'snow' | 'sand';
  /** metres per second towards +x and +z */
  wind: [number, number];
  /** 0..1 how soaked the ground and the plants are */
  wet: number;
  /** 0..1 fresh snow on everything */
  cover: number;
  lightning?: boolean;
}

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
  /** colour of the loose stones; left out: as photographed */
  stone?: number;
  /** colour of the crags in the walls, if it is another one */
  cliff?: number;
  /** light on the photographed mountains around the course */
  ranges?: number;
  /** how brightly dust and spray are lit, 1 at midday */
  dustLight?: number;
  /** 0..1 how far they are lost in the haze, on top of the usual */
  rangeFade?: number;
  weather?: Weather;
}
export const LOOKS: Record<string, BiomeLook> = {
  evergreen: {
    sky: { image: 'assets/sky/sky_b.webp', sunU: 0.59509, sunV: 0.23413, azimuth: 34 * DEG, elevation: 42, sunColour: 0xfff0dc, sunPower: 9, fill: 1.25, ground: 0x2a2a1c, hazeDensity: 0.00009, hazeTint: 0xb9cbe0, mistHeight: 0, mistDensity: 0.00026, clouds: 0.72 },
    grade: { exposure: 0.98, contrast: 1.5, saturation: 1.45, cool: 0x070d14, warm: 0xfff4e2, vignette: 0.14, grain: 0.03 },
    shafts: 0.0028,
    ground: [
      { tint: [0.5, 0.49, 0.5], sat: 0.72 }, // packed dirt
      { tint: [0.5, 0.46, 0.42], sat: 0.55 }, // needles
      { tint: [0.24, 0.35, 0.2], sat: 0.7 }, // mossy ground
      { tint: [0.5, 0.48, 0.46], sat: 0.8 }, // mud
      { tint: [0.62, 0.64, 0.62], sat: 0.8 }, // mossy rock
      { tint: [0.2, 0.35, 0.13], sat: 0.95 }, // grass
      { tint: [0.52, 0.52, 0.53], sat: 0.6 }, // gravel
      { tint: [0.9, 0.86, 0.84], sat: 0.8 }, // forest soil
    ],
    far: { low: 0x1c2b1f, mid: 0x334a2b, rock: 0x6d6a66, snow: 0xe9eef5, snowLine: 1050, treeLine: 760, hay: 0x6f7d44, crowns: 1.15 },
    dirt: 0x4a3a2b,
    moss: 0.55,
    cliff: 0x6f6d62,
  },
  canyon: {
    sky: { image: 'assets/sky/sky_canyon.webp', sunU: 0.60046, sunV: 0.26147, azimuth: -74 * DEG, elevation: 27, lift: -15.9, sunColour: 0xffe2ba, sunPower: 11.5, ground: 0x6e4a34, fill: 2.3, skySat: 1.6, skyTint: 0xe6f1ff, hazeDensity: 0.00007, hazeTint: 0xdfd3c8, mistHeight: -40, mistDensity: 0.00025, clouds: 0.45 },
    grade: { exposure: 0.86, contrast: 1.46, saturation: 1.24, cool: 0x0a0a14, warm: 0xfff0da, vignette: 0.14, grain: 0.028 },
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
    far: { low: 0x8a4a2c, mid: 0xa66238, rock: 0xa8623e, snow: 0xd9a070, snowLine: 99999, treeLine: -99999, relief: 0.75, scrub: 0x353c22 },
    dirt: 0x9a5a36,
    moss: 0,
    stone: 0xb27450,
  },
  highline: {
    sky: { image: 'assets/sky/sky_ridge.webp', sunU: 0.59729, sunV: 0.34302, azimuth: 46 * DEG, elevation: 32, sunColour: 0xffeed4, sunPower: 9.5, ground: 0x5c6350, hazeDensity: 0.00008, hazeTint: 0xc2d6ee, mistHeight: 0, mistDensity: 0.0002, clouds: 0.62 },
    grade: { exposure: 0.8, contrast: 1.52, saturation: 1.38, cool: 0x060d18, warm: 0xfff3e0, vignette: 0.14, grain: 0.028 },
    shafts: 0.0016,
    ground: [
      { tint: [0.66, 0.65, 0.64], sat: 0.7 }, // rocky trail
      { tint: [0.6, 0.6, 0.59], sat: 0.6 }, // gravel
      { tint: [0.4, 0.56, 0.34], sat: 0.9 }, // grassy path
      { tint: [0.5, 0.48, 0.46], sat: 0.8 }, // mud
      { tint: [0.5, 0.53, 0.57], sat: 0.22 }, // limestone, as grey as the crags that stand in it
      { tint: [0.3, 0.47, 0.18], sat: 1 }, // meadow
      { tint: [0.62, 0.62, 0.62], sat: 0.6 }, // scree
      { tint: [0.6, 0.57, 0.53], sat: 0.8 }, // soil
    ],
    far: { low: 0x2b3a20, mid: 0x4c5e30, rock: 0x7f7d7a, snow: 0xeef3fa, snowLine: 640, treeLine: 420 },
    snow: true,
    dirt: 0x5a4a3a,
    moss: 0.18,
    stone: 0x8d8b87,
  },
};

/** The same mountains an hour before sunset: low golden light, long shadows, haze in the valleys. */
const EVENING: Record<string, Pick<BiomeLook, 'grade' | 'shafts' | 'ranges' | 'dustLight'> & { sky: Partial<BiomeLook['sky']> }> = {
  evergreen: {
    sky: { image: 'assets/sky/eve_clouds.webp', sunU: 0.63831, sunV: 0.45972, azimuth: 38 * DEG, elevation: 15, lift: 7.7, skySat: 1.35, sunColour: 0xffc48c, sunPower: 9, ground: 0x2e2a22, hazeDensity: 0.0001, hazeTint: 0xd9d2cc, mistHeight: 10, mistDensity: 0.00042, clouds: 0.4, glow: 0.12 },
    grade: { exposure: 1.05, contrast: 1.5, saturation: 1.34, cool: 0x080d1c, warm: 0xfff0dc, vignette: 0.2, grain: 0.03 },
    shafts: 0.0034,
    ranges: 0xe6c4ac,
    dustLight: 0.66,
  },
  canyon: {
    sky: { image: 'assets/sky/eve_desert.webp', sunU: 0.59998, sunV: 0.46606, azimuth: -40 * DEG, elevation: 14, lift: 7.9, skySat: 1.4, skyTint: 0xffffff, sunColour: 0xffb478, sunPower: 9.5, fill: 1.45, ground: 0x54342a, hazeDensity: 0.00009, hazeTint: 0xd8c8c4, mistHeight: -30, mistDensity: 0.00028, clouds: 0.25, glow: 0.1 },
    grade: { exposure: 0.84, contrast: 1.5, saturation: 1.18, cool: 0x0c0c1e, warm: 0xffeeda, vignette: 0.2, grain: 0.03 },
    shafts: 0.0022,
    ranges: 0xecbca0,
    dustLight: 0.62,
  },
  highline: {
    sky: { image: 'assets/sky/eve_clouds.webp', sunU: 0.63831, sunV: 0.45972, azimuth: 48 * DEG, elevation: 14, lift: 6.7, skySat: 1.35, skyTint: 0xffffff, sunColour: 0xffc090, sunPower: 8.5, ground: 0x5a6478, hazeDensity: 0.00009, hazeTint: 0xd4d4dc, mistHeight: 0, mistDensity: 0.0003, clouds: 0.35, glow: 0.11 },
    grade: { exposure: 0.94, contrast: 1.5, saturation: 1.28, cool: 0x0a1022, warm: 0xfff0de, vignette: 0.2, grain: 0.03 },
    shafts: 0.002,
    ranges: 0xf2c8b0,
    dustLight: 0.68,
  },
};
/** Every mountain has its own bad weather. */
const STORM: Record<string, Pick<BiomeLook, 'grade' | 'shafts' | 'ranges' | 'rangeFade' | 'weather' | 'dustLight'> & { sky: Partial<BiomeLook['sky']>; far?: Partial<FarLook> }> = {
  evergreen: {
    sky: { image: 'assets/sky/storm_rain.webp', sunU: 0.46667, sunV: 0.30737, azimuth: 38 * DEG, elevation: 38, skySat: 1.1, skyTint: 0xc3cfdf, sunColour: 0xdde8f6, sunPower: 1.7, ground: 0x24251c, hazeDensity: 0.00042, hazeTint: 0x9db0c4, mistHeight: 20, mistDensity: 0.0012, clouds: 0, glow: 0.04 },
    grade: { exposure: 1.9, contrast: 1.5, saturation: 1.24, cool: 0x060b13, warm: 0xf6f6fa, vignette: 0.24, grain: 0.034 },
    shafts: 0,
    ranges: 0xa9b4c2,
    rangeFade: 0.7,
    dustLight: 0.5,
    weather: { kind: 'rain', wind: [3.2, 1.4], wet: 1, cover: 0, lightning: true },
  },
  canyon: {
    sky: { image: 'assets/sky/storm_sand.webp', sunU: 0.60339, sunV: 0.23804, azimuth: -42 * DEG, elevation: 36, skySat: 0.6, skyTint: 0xf0c08c, sunColour: 0xffcfa0, sunPower: 4.6, ground: 0x7a4a30, hazeDensity: 0.0021, hazeTint: 0xf5f5f7, mistHeight: -40, mistDensity: 0.0009, clouds: 0, glow: 0.2 },
    grade: { exposure: 1.42, contrast: 1.5, saturation: 1.1, cool: 0x100c0e, warm: 0xfff3e4, vignette: 0.24, grain: 0.034 },
    shafts: 0.0018,
    ranges: 0xe0b088,
    rangeFade: 1,
    dustLight: 0.62,
    weather: { kind: 'sand', wind: [12, 5], wet: 0, cover: 0 },
  },
  highline: {
    sky: { image: 'assets/sky/storm_snow.webp', sunU: 0.25696, sunV: 0.14331, azimuth: 46 * DEG, elevation: 44, skySat: 0.9, skyTint: 0xe6ebf2, sunColour: 0xfff6ec, sunPower: 2.3, ground: 0x8d97a6, hazeDensity: 0.0021, hazeTint: 0xc9d5e4, mistHeight: 0, mistDensity: 0.0007, clouds: 0, glow: 0.05 },
    grade: { exposure: 1.6, contrast: 1.54, saturation: 1.14, cool: 0x070d16, warm: 0xfff8f0, vignette: 0.24, grain: 0.03 },
    shafts: 0,
    ranges: 0xb4c0d0,
    rangeFade: 0.9,
    dustLight: 0.4,
    far: { low: 0xbcc5d0, mid: 0xc6ced9, rock: 0xa2abb7, snow: 0xd2dae4, snowLine: -200, relief: 0.35, crowns: 0.12 },
    weather: { kind: 'snow', wind: [5.5, 2.2], wet: 0, cover: 0.85 },
  },
};
/**
 * A clear night under a big moon. Its light is only there to tell the trees from the sky: the way is shown by lamps (lamps.ts). The sky
 * is computed, `image` is not used.
 */
const NIGHT: Record<string, Pick<BiomeLook, 'grade' | 'shafts' | 'ranges' | 'dustLight'> & { sky: Partial<BiomeLook['sky']>; far?: Partial<FarLook> }> = {
  evergreen: {
    sky: { night: { zenith: 0x0a1128, horizon: 0x25385a, stars: 1 }, azimuth: 27 * DEG, elevation: 19, lift: 0, sunColour: 0xa9c4ff, sunPower: 1.6, fill: 3, ground: 0x080b10, hazeDensity: 0.00016, hazeTint: 0xffffff, mistHeight: 16, mistDensity: 0.0007, clouds: 0.35, glow: 0.02 },
    grade: { exposure: 1.2, contrast: 1.4, saturation: 1.12, cool: 0x101a30, warm: 0xfff2dc, vignette: 0.26, grain: 0.03 },
    shafts: 0,
    ranges: 0x9fb8e6,
    dustLight: 0.05,
  },
  canyon: {
    sky: { night: { zenith: 0x0a1026, horizon: 0x293752, stars: 1.25 }, azimuth: -34 * DEG, elevation: 20, lift: 0, sunColour: 0xd6dcf0, sunPower: 1.15, fill: 3.4, ground: 0x0d0b10, hazeDensity: 0.00012, hazeTint: 0xffffff, mistHeight: -40, mistDensity: 0.0003, clouds: 0.2, glow: 0.02 },
    grade: { exposure: 1.1, contrast: 1.4, saturation: 1.05, cool: 0x111a30, warm: 0xfff0dc, vignette: 0.26, grain: 0.03 },
    shafts: 0,
    ranges: 0xa8bce4,
    dustLight: 0.05,
  },
  highline: {
    sky: { night: { zenith: 0x0b132c, horizon: 0x2a4162, stars: 1.15 }, azimuth: 34 * DEG, elevation: 20, lift: 0, sunColour: 0xb0caff, sunPower: 1.4, fill: 2.5, ground: 0x10151d, hazeDensity: 0.00012, hazeTint: 0xffffff, mistHeight: 0, mistDensity: 0.0004, clouds: 0.3, glow: 0.02 },
    grade: { exposure: 0.98, contrast: 1.4, saturation: 1.1, cool: 0x101b32, warm: 0xfff2e0, vignette: 0.26, grain: 0.028 },
    shafts: 0,
    ranges: 0xaac4f0,
    dustLight: 0.05,
  },
};
export function lookOf(biome: string, light: Daylight = 'day'): BiomeLook {
  const day = LOOKS[biome];
  const n = NIGHT[biome];
  if (light === 'night' && n) return { ...day, ...n, sky: { ...day.sky, ...n.sky }, far: { ...day.far, ...n.far } };
  if (light === 'evening' && EVENING[biome]) return { ...day, ...EVENING[biome], sky: { ...day.sky, ...EVENING[biome].sky } };
  const s = STORM[biome];
  if (light === 'storm' && s) return { ...day, ...s, sky: { ...day.sky, ...s.sky }, far: { ...day.far, ...s.far } };
  return day;
}
