/** Pure rules: from what the bike does to what it sounds like. No audio objects in here, so all of it can be tested. */
import { RiderMode, Surf, Weapon, type BikeState, type CrashCause, type LandQuality, type PickupKind } from '../../shared/types.ts';
import { FAMILIES, RP, TEXTURES, type Family, type Texture } from './dsp.ts';

export const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (x: number, a: number, b: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const fin = (x: number) => (x - x === 0 ? x : 0);

// ---------------------------------------------------------------- space

export const SOUND_SPEED = 343;
export const HEAR = 85;

/** 1 next to you, -11 dB at 10 m, -21 dB at 30 m, nothing past HEAR */
export function distanceGain(d: number) {
  if (!(d < HEAR)) return 0;
  return (2.5 / (2.5 + Math.max(0, d - 2.5) * 0.9)) * (1 - smooth(d, 55, HEAR));
}

/** Far away and behind means dull. Low-pass corner in Hz. */
export function airCutoff(d: number, front: number) {
  const f = 20000 * Math.exp(-d / 34) * (front < 0 ? 1 + front * 0.4 : 1);
  return clamp(f, 700, 20000);
}

/** -1 left .. +1 right, for something at (dx, dz) from an ear looking along yaw. Right of the rider = (-cos yaw, sin yaw). */
export function panOf(dx: number, dz: number, yaw: number) {
  const h = Math.sqrt(dx * dx + dz * dz);
  if (h < 1e-4) return 0;
  // things closer than an arm's length are around you, not on one side
  return clamp(((-dx * Math.cos(yaw) + dz * Math.sin(yaw)) / h) * (h / (h + 1.2)), -1, 1);
}

/** 1 ahead .. -1 behind */
export function frontOf(dx: number, dz: number, yaw: number) {
  const h = Math.sqrt(dx * dx + dz * dz);
  return h < 1e-4 ? 1 : (dx * Math.sin(yaw) + dz * Math.cos(yaw)) / h;
}

/** Which side of the monitor player i of n sits on: two players side by side, three and four in quarters. */
export function screenSide(i: number, n: number) {
  if (n <= 1) return 0;
  return i % 2 ? 0.4 : -0.4;
}

/** Fold a player's stereo picture towards their side of the screen. */
export const withSide = (pan: number, side: number) => clamp(side + pan * (1 - Math.abs(side)), -1, 1);

/** Several players share the loudspeakers: each gets a little less. */
export const shareGain = (ears: number) => (ears <= 1 ? 1 : ears === 2 ? 0.8 : 0.66);

// ---------------------------------------------------------------- tyres

interface SurfaceSound {
  /** recorded texture, its level and speed */
  tex: Texture;
  roll: number;
  rate: number;
  /** low-pass corner standing still, and what 30 m/s adds */
  lp: number;
  lpV: number;
  /** band of noise: level, centre, centre added at 30 m/s, sharpness */
  hiss: number;
  hissF: number;
  hissV: number;
  hissQ: number;
  /** shake you feel */
  rumble: number;
  /** loose bits: which, how many per metre, level, pitch */
  bit: Family;
  bits: number;
  bitGain: number;
  bitPitch: number;
  /** tread buzz */
  buzz: number;
  /** sliding: centre, sharpness, level */
  skidF: number;
  skidQ: number;
  skid: number;
  /** wooden planks */
  planks: number;
}

const S = (tex: Texture, roll: number, rate: number, lp: number, lpV: number, hiss: number, hissF: number, hissV: number, hissQ: number, rumble: number, bit: Family, bits: number, bitGain: number, bitPitch: number, buzz: number, skidF: number, skidQ: number, skid: number, planks = 0): SurfaceSound =>
  ({ tex, roll, rate, lp, lpV, hiss, hissF, hissV, hissQ, rumble, bit, bits, bitGain, bitPitch, buzz, skidF, skidQ, skid, planks });

/** Indexed by Surf. */
export const SURFACES: readonly SurfaceSound[] = [
  /* DIRT   */ S('dirt', 1.0, 0.85, 2200, 7000, 0.05, 1500, 1200, 0.6, 1.0, 'stone', 0.55, 0.16, 0.9, 0.05, 1150, 0.7, 0.42),
  /* LOAM   */ S('dirt', 0.8, 0.7, 1300, 2600, 0.045, 700, 500, 0.6, 1.1, 'twig', 0.5, 0.16, 0.8, 0.015, 700, 0.6, 0.42),
  /* GRASS  */ S('dirt', 0.42, 0.75, 1500, 2500, 0.16, 3600, 2200, 0.7, 0.7, 'twig', 0.7, 0.1, 1.25, 0.01, 2600, 0.6, 0.4),
  /* ROCK   */ S('road', 0.85, 0.8, 2600, 6500, 0.03, 2400, 1500, 0.8, 1.7, 'stone', 0.9, 0.3, 0.5, 0.09, 1500, 1.4, 0.42),
  /* GRAVEL */ S('gravel', 1.25, 0.9, 4500, 11000, 0.07, 4200, 2500, 0.7, 0.85, 'stone', 2.6, 0.24, 1.15, 0.02, 2300, 0.6, 0.42),
  /* MUD    */ S('dirt', 0.5, 0.55, 700, 900, 0.16, 420, 260, 0.8, 0.9, 'mud', 1.5, 0.34, 1.0, 0, 480, 0.7, 0.5),
  /* WOOD   */ S('road', 0.6, 0.65, 1100, 2200, 0.02, 900, 400, 1.2, 0.9, 'twig', 0.1, 0.08, 1.1, 0.06, 1300, 1.8, 0.4, 0.2),
  /* ROAD   */ S('road', 0.9, 0.9, 2600, 8000, 0.02, 2600, 1400, 0.7, 0.35, 'stone', 0.06, 0.1, 1.3, 0.16, 960, 6, 1.5),
  /* WATER  */ S('dirt', 0.25, 0.6, 900, 1200, 0.3, 1100, 1300, 0.5, 0.6, 'drip', 2.4, 0.26, 1.0, 0, 1400, 0.5, 0.5),
  /* SAND   */ S('dirt', 0.4, 0.6, 1200, 2000, 0.16, 2300, 1500, 0.5, 0.55, 'stone', 0.15, 0.06, 1.8, 0, 1700, 0.5, 0.5),
  /* SNOW   */ S('dirt', 0.45, 0.65, 1000, 1500, 0.11, 1300, 800, 0.6, 0.6, 'snow', 3.0, 0.22, 1.0, 0, 1900, 0.5, 0.45),
];

const FAM = Object.fromEntries(FAMILIES.map((f, i) => [f, i])) as Record<Family, number>;
export const famId = (f: Family) => FAM[f];
const TEX_ID = SURFACES.map((s) => TEXTURES.indexOf(s.tex));
const BIT_ID = SURFACES.map((s) => FAM[s.bit]);

export const WHEEL = 0.37;
const TAU = Math.PI * 2;
/** Every hub has its own voice: points of engagement and pitch. */
const HUB_TEETH = [54, 36, 48, 60, 36, 72, 54, 44];
const HUB_PITCH = [1, 0.9, 1.06, 1.12, 0.84, 1.16, 0.95, 1.02];
export const hubTeeth = (i: number) => HUB_TEETH[i & 7];
/** Ratchet clicks per second when the freewheel is overrun at `omega` rad/s */
export const tickRate = (omega: number, teeth: number) => (Math.abs(omega) * teeth) / TAU;

/** What the audio engine remembers about a rider between frames. */
export interface Motion {
  /** rear wheel speed, rad/s, smoothed over the physics steps */
  omega: number;
  /** suspension speed, travels per second */
  dF: number;
  dR: number;
  /** 0..1 how rough the ground has been lately */
  rough: number;
  /** 0..1 brake howl that comes and goes */
  howl: number;
  /** seconds on the boost, for the rise in pitch */
  boostT: number;
}

export const speedLevel = (v: number) => clamp(Math.pow(v / 24, 0.85), 0, 1.35);

/** Fills the "what does this bike sound like" part of one rider's numbers (everything except where it is). */
export function riderSound(out: Float32Array, o: number, s: BikeState, m: Motion, hub: number) {
  const v = Math.min(45, Math.abs(fin(s.speed)));
  const riding = s.mode === RiderMode.RIDE || s.mode === RiderMode.AIR || s.mode === RiderMode.FINISHED;
  const wheels = (s.onF ? 0.5 : 0) + (s.onR ? 0.5 : 0);
  const down = riding ? (wheels > 0 ? 0.35 + 0.65 * wheels : 0) : 0;
  const i = s.surface >= 0 && s.surface < SURFACES.length ? s.surface : Surf.DIRT;
  const q = SURFACES[i];
  const k = v / 30;
  const comp = clamp((fin(s.compF) + fin(s.compR)) * 0.5, 0, 1);
  // loaded tyres are louder: berms, landings, G-outs
  const level = speedLevel(v) * down * (0.78 + 0.75 * comp);
  const slip = clamp(fin(s.slip), 0, 1) * down;
  const brake = clamp(fin(s.braking), 0, 1) * down;

  out[o + RP.tex] = TEX_ID[i];
  out[o + RP.rollGain] = level * q.roll * 1.6;
  out[o + RP.rollRate] = q.rate * (0.72 + 0.62 * Math.min(1.3, k));
  out[o + RP.rollLp] = q.lp + q.lpV * Math.min(1.2, k);
  out[o + RP.nzGain] = level * q.hiss;
  out[o + RP.nzFreq] = q.hissF + q.hissV * k;
  out[o + RP.nzQ] = q.hissQ;
  out[o + RP.rumble] = level * q.rumble * (0.55 + 0.9 * m.rough) * 2.6;
  out[o + RP.grainFam] = BIT_ID[i];
  out[o + RP.grainRate] = Math.min(130, q.bits * v * (1 + 2.5 * slip + m.rough)) * (down > 0 ? 1 : 0);
  out[o + RP.grainGain] = 1.35 * q.bitGain * down * (0.5 + 0.75 * Math.min(1.2, k)) * (1 + 0.6 * slip);
  out[o + RP.grainPitch] = q.bitPitch * (0.9 + 0.2 * k);
  out[o + RP.buzzGain] = q.buzz * down * smooth(v, 4, 20) * (0.8 + 0.6 * comp);
  // knobs sit 3.1 cm apart
  out[o + RP.buzzFreq] = clamp(v / 0.031, 20, 1500);

  // freewheel: only when the cranks stand still and the wheel turns, loudest thing on the bike in the air
  const pedal = clamp(fin(s.pedal), 0, 1);
  const coast = riding ? 1 - smooth(pedal, 0.04, 0.25) : 0;
  const teeth = hubTeeth(hub);
  const ticks = tickRate(m.omega, teeth);
  out[o + RP.tickRate] = ticks;
  out[o + RP.tickGain] = coast * smooth(ticks, 0.8, 5) * Math.pow(Math.max(1, ticks / 60), -0.3) * (down > 0 ? 0.3 : 0.5);
  const turn = (fin(s.wheelR) * teeth) / TAU;
  out[o + RP.tickPhase] = turn - Math.floor(turn);
  out[o + RP.tickPitch] = HUB_PITCH[hub & 7];

  const cadence = 0.7 + 0.8 * Math.min(1, k * 1.4);
  out[o + RP.driveRate] = cadence * 34;
  out[o + RP.driveGain] = riding ? pedal * 0.32 : 0;

  // tyres that slide; a bike lying on its side scrapes
  const scrape = s.mode === RiderMode.CRASH && s.crashT < 2.5 ? 0.55 * Math.min(1, v / 12) : 0;
  out[o + RP.skidGain] = Math.max(q.skid * smooth(slip, 0.12, 0.8) * Math.min(1.1, Math.pow(v / 13, 0.6)), scrape);
  out[o + RP.skidFreq] = q.skidF * (0.82 + 0.4 * Math.min(1, k)) * (scrape > 0 ? 1.3 : 1);
  out[o + RP.skidQ] = q.skidQ;

  // discs howl when dragged hard and hot, not on every touch
  out[o + RP.squealGain] = m.howl * smooth(brake, 0.45, 0.9) * smooth(v, 3, 9) * 0.5;
  out[o + RP.squealRate] = 1.32 + 0.16 * brake + (hub & 7) * 0.035 - 0.12 * Math.min(1, k);
  const move = Math.max(m.dF, m.dR);
  out[o + RP.dampGain] = (riding ? 0.09 * smooth(move, 1.2, 9) : 0) + 0.05 * brake * smooth(v, 2, 8);
  out[o + RP.dampFreq] = 1700 + 90 * Math.min(14, move) + 900 * brake;

  out[o + RP.boost] = riding && s.boosting ? 0.42 : 0;
  out[o + RP.boostPitch] = 0.85 + 0.5 * Math.min(1, m.boostT / 1.6) + 0.25 * k;

  out[o + RP.plankGain] = q.planks * down * (0.55 + 0.6 * Math.min(1, k));
  out[o + RP.plankRate] = q.planks > 0 ? v / 0.16 : 0;

  // chain and frame complain when the wheels hammer up and down
  out[o + RP.slapRate] = riding && down > 0 ? 15 * smooth(m.rough, 0.1, 0.8) * smooth(v, 3, 12) : 0;
  out[o + RP.slapGain] = 0.5 * (0.25 + 0.75 * m.rough);
}

// ---------------------------------------------------------------- the listener

/** Drag, and so the roar, grows with the square of speed: 0 at rest, 1 at 100 km/h. */
export function windLevel(v: number) {
  const k = Math.max(0, v) / 27.8;
  return Math.min(1.6, k * k);
}
/** 0..1 how deep a rider is into a really big jump: this is where the world goes quiet */
export const bigAir = (airTime: number, inAir: boolean) => (inAir ? smooth(airTime, 0.95, 1.7) : 0);
/** trees passing per second */
export const passRate = (v: number, canopy: number, lateral: number) => clamp(canopy, 0, 1) * (v / 11) * (0.45 + 0.55 * smooth(Math.abs(lateral), 0.5, 4)) * smooth(v, 6, 14);
export const passSeconds = (v: number) => clamp(4.6 / Math.max(6, v), 0.13, 0.6);
/** panic: 0 when steady, 1 on the edge */
export const panic = (balance: number) => 1 - smooth(balance, 0.12, 0.45);

// ---------------------------------------------------------------- things that happen, as layers of short sounds

export interface Layer { fam: Family; gain: number; rate: number; lp: number; at: number; send?: number }
const L = (fam: Family, gain: number, rate = 1, at = 0, lp = 20000, send?: number): Layer => ({ fam, gain, rate, lp, at, send });

const HARD: Record<LandQuality, number> = { perfect: 0.75, good: 0.95, sketchy: 1.2, crash: 1.4 };

/** impact: speed into the ground, m/s (1 to 18). Clean landings hiss and thump; bad ones slap metal and bottom out. */
export function landLayers(impact: number, quality: LandQuality, airTime: number): Layer[] {
  const k = clamp((impact / 13) * HARD[quality], 0.05, 1.5);
  const out = [L('land', 0.28 + 0.62 * k, 1.18 - 0.28 * Math.min(1, k)), L('puff', 0.18 + 0.4 * Math.min(1, k), 1.15 - 0.3 * Math.min(1, k))];
  if (k > 0.22) out.push(L('thud', 1.05 * Math.pow(k, 1.1), 1.2 - 0.32 * Math.min(1, k)));
  if (k > 0.4) out.push(L('slap', 0.35 * k, 0.9, 0.012), L('chain', 0.2 * k, 1.05, 0.035));
  if (k > 0.75 || quality === 'sketchy') out.push(L('body', 0.42 * k, 0.85, 0.01, 2600), L('metal', 0.16 * k, 1.25, 0.02));
  if (k > 0.95 || quality === 'crash') out.push(L('slam', 0.6 * Math.min(1.2, k), 0.85, 0, 7000));
  if (quality === 'perfect' && airTime > 0.45) out.push(L('sweet', 0.12 + 0.1 * Math.min(1, airTime / 2), 1, 0.03));
  return out;
}

/** impact m/s, 6 to 23. A body fall, the bike clattering after it, stones raining down. */
export function crashLayers(impact: number, cause: CrashCause): Layer[] {
  if (cause === 'reset') return [L('body', 0.25, 1, 0, 3000)];
  const k = clamp(impact / 18, 0.3, 1.25);
  const out = [
    L('slam', 0.55 + 0.45 * k, 1.02 - 0.2 * k, 0, 9000),
    L('thud', 0.6 + 0.6 * k, 0.95 - 0.15 * k),
    L('body', 0.7 + 0.3 * k, 0.95, 0.02),
    L('metal', 0.34 + 0.26 * k, 1.05, 0.07),
    L('chain', 0.4, 1, 0.12),
    L('body', 0.3 + 0.35 * k, 0.86, 0.3 + 0.08 * k, 5000),
    L('metal', 0.18 + 0.2 * k, 1.3, 0.42 + 0.1 * k),
  ];
  if (cause === 'water') out.push(L('splash', 1, 0.85, 0.01));
  else out.push(L('debris', 0.3 + 0.3 * k, 1, 0.1));
  if (cause === 'tree') out.push(L('wood', 0.9, 0.7), L('bush', 0.4, 0.9, 0.05));
  if (cause === 'rock') out.push(L('rock', 0.9, 0.75));
  if (k > 0.8) out.push(L('body', 0.28 * k, 0.75, 0.78, 3000), L('chain', 0.25, 0.8, 0.85));
  return out;
}

export function swingLayers(w: Weapon): Layer[] {
  if (w === Weapon.KICK) return [L('whoosh', 0.62, 0.82)];
  if (w === Weapon.SHOVE) return [L('whoosh', 0.4, 0.68, 0, 3500), L('puff', 0.2, 1.3)];
  if (w === Weapon.STICK) return [L('whoosh', 0.75, 1.55), L('flutter', 0.25, 1.5)];
  if (w === Weapon.BOTTLE) return [L('whoosh', 0.5, 1.2)];
  return [L('whoosh', 0.5, 1.3)];
}

export function hitLayers(w: Weapon, down: boolean): Layer[] {
  let out: Layer[];
  if (w === Weapon.KICK) out = [L('punch', 0.95, 0.72), L('thud', 0.7, 1.15), L('body', 0.45, 1.1, 0.005)];
  else if (w === Weapon.SHOVE) out = [L('body', 0.7, 1.15, 0, 3500), L('punch', 0.35, 0.65, 0, 2500), L('slap', 0.25, 0.9, 0.03)];
  else if (w === Weapon.STICK) out = [L('wood', 0.95, 1.2), L('punch', 0.7, 1.05), L('thud', 0.35, 1.4)];
  else if (w === Weapon.BOTTLE) out = [L('glass', 0.95, 1), L('punch', 0.5, 1.15), L('glass', 0.3, 1.4, 0.13)];
  else out = [L('punch', 0.9, 1), L('thud', 0.35, 1.45)];
  if (down) out.push(L('slam', 0.45, 0.95, 0.01, 6000), L('thud', 0.8, 0.85, 0.01));
  return out;
}

export function clipLayers(material: 'wood' | 'rock' | 'metal' | 'bush', impact: number): Layer[] {
  const k = clamp(impact / 8, 0.25, 1.2);
  if (material === 'bush') return [L('bush', 0.35 + 0.45 * k, 1), L('twig', 0.3 * k, 1, 0.04)];
  const out = [L(material, 0.4 + 0.55 * k, material === 'metal' ? 1.15 : 1), L('thud', 0.35 * k, 1.3)];
  if (material === 'wood') out.push(L('bush', 0.22 * k, 1.1, 0.03));
  if (k > 0.5) out.push(L('slap', 0.35 * k, 1, 0.02));
  return out;
}

export function bumpLayers(impact: number): Layer[] {
  const k = clamp(impact / 5, 0.2, 1.2);
  return [L('body', 0.3 + 0.4 * k, 1.25, 0, 3800), L('slap', 0.2 + 0.3 * k, 1.05, 0.006), ...(k > 0.5 ? [L('metal', 0.16 * k, 1.5, 0.015)] : [])];
}

export const PICKUP: Record<PickupKind, Family> = { energy: 'energy', rush: 'rush', upgrade: 'upgrade', mount: 'mount', points: 'points' };

/** The higher the combo, the higher the notes: a pentatonic ladder. */
const LADDER = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];
export const comboRate = (combo: number) => Math.pow(2, LADDER[clamp(Math.round(fin(combo)) - 1, 0, LADDER.length - 1)] / 12);

// ---------------------------------------------------------------- music

/** Low-pass corner and level of the race music for intensity 0..1 */
export const musicCutoff = (i: number) => 900 * Math.pow(20000 / 900, clamp(i, 0, 1) ** 0.7);
export const musicLevel = (i: number) => 0.6 + 0.4 * clamp(i, 0, 1);
/** Equal-power fade: a² + b² = 1 */
export const fadeIn = (t: number) => Math.sin((clamp(t, 0, 1) * Math.PI) / 2);
export const fadeOut = (t: number) => Math.cos((clamp(t, 0, 1) * Math.PI) / 2);

/** How the music sounds from inside a huge jump, 0..1: far away, then back with a slam. */
export const airCut = (air: number) => 20000 * Math.pow(360 / 20000, clamp(air, 0, 1));

// ---------------------------------------------------------------- places

export const PLACES = ['forest', 'wind', 'canyon', 'creek', 'crowd', 'rain'] as const;
export type Place = (typeof PLACES)[number];

/** Level of each ambience loop, in the order of PLACES. Speed hides the birds; a big jump hushes everything. */
export function ambienceLevels(out: Float32Array, biome: 'evergreen' | 'canyon' | 'highline', canopy: number, water: number, crowd: number, altitude: number, speed: number, air: number, storm: 'rain' | 'snow' | 'sand' | 'night' | null = null) {
  const c = clamp(canopy, 0, 1), a = clamp(altitude, 0, 1);
  const hush = (1 - 0.4 * smooth(speed, 10, 28)) * (1 - 0.55 * air);
  if (biome === 'canyon') {
    out[0] = 0.12 * c;
    out[1] = 0.12 + 0.2 * a;
    out[2] = 0.95;
  } else if (biome === 'highline') {
    out[0] = 0.5 * c * (1 - 0.6 * a);
    out[1] = 0.5 + 0.5 * a;
    out[2] = 0.25 * (1 - c);
  } else {
    out[0] = (0.35 + 0.65 * c) * (1 - 0.35 * a);
    out[1] = 0.22 + 0.3 * (1 - c) + 0.2 * a;
    out[2] = 0;
  }
  // the birds are asleep; the wind has dropped with the sun
  if (storm === 'night') {
    out[0] *= 0.08;
    out[1] *= 0.8;
  } else if (storm) {
    // no bird sings in this
    out[0] *= 0.12;
    out[2] *= 0.35;
    out[1] = storm === 'rain' ? 0.3 + 0.4 * (1 - c) : 1.15;
  }
  for (let i = 0; i < 3; i++) out[i] *= hush;
  out[3] = 1.3 * Math.pow(clamp(water, 0, 1), 1.3) * (1 - 0.5 * air);
  out[4] = 1.25 * Math.pow(clamp(crowd, 0, 1), 1.2) * (1 - 0.35 * air);
  // it drums on the leaves
  if (out.length > 5) out[5] = storm === 'rain' ? (1 + 0.35 * c) * (1 - 0.3 * smooth(speed, 12, 30)) * (1 - 0.4 * air) : 0;
}
