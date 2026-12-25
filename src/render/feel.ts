/**
 * What a machine and the clothes on it remember from one picture to the next: how fast the wheels turn, how hot the brakes are, how
 * hard the ground has been hammering, which way the chain is whipping. Numbers only; dress.ts and spin.ts make them visible.
 */
import { clamp, clamp01, smoothstep } from '../../shared/math.ts';
import { type BikeState, RiderMode, Surf } from '../../shared/types.ts';
import { turned } from './spin.ts';

/**
 * How dirty somebody is after `dt` more seconds, 0 clean … 1 caked: slowly while riding, faster on soft ground, all at once in a fall.
 * A creek and the rain take off what is thick, but never everything.
 */
export function soil(dirt: number, s: BikeState, dt: number, wet = 0): number {
  const rolling = s.speed > 4 && s.onR;
  const water = rolling && (s.surface === Surf.WATER || s.surface === Surf.MUD);
  let d = dirt + dt * ((rolling && !water ? 0.0032 * (s.surface === Surf.LOAM ? 2.2 : 1) * (1 + 0.8 * wet) : 0) + (s.mode === RiderMode.CRASH ? 0.06 : 0));
  const wash = (water ? 0.55 : 0) + 0.012 * wet;
  if (d > 0.3) d += (0.3 - d) * (1 - Math.exp(-dt * wash));
  return clamp01(d);
}

export interface Feel {
  /** wheels, radians per second */
  rateF: number;
  rateR: number;
  /** 0 cold … a little over 1 */
  heat: number;
  /** 0 smooth … 1 rock garden */
  rough: number;
  /** wind in the clothes 0 … 1, and how far the flutter has got, now and a picture ago */
  wind: number;
  flap: number;
  flapWas: number;
  /** the slack run of the chain: -1 down … 1 up, and a picture ago */
  chain: number;
  chainWas: number;
  chainV: number;
  /** everything that rattles: seconds on the road, now and a picture ago */
  beat: number;
  beatWas: number;
  /** water in the clothes and on the frame, 0 … 1 */
  soak: number;
  wheelF: number;
  wheelR: number;
  compF: number;
  compR: number;
  fresh: boolean;
}
export const newFeel = (): Feel => ({ rateF: 0, rateR: 0, heat: 0, rough: 0, wind: 0, flap: 0, flapWas: 0, chain: 0, chainWas: 0, chainV: 0, beat: 0, beatWas: 0, soak: 0, wheelF: 0, wheelR: 0, compF: 0, compR: 0, fresh: true });

const R = 0.37;
/** one swing of the chain, seven a second, dying out within three or four */
const WHIP = Math.PI * 2 * 7;

/** `gale`: metres per second of wind that blow even when nobody moves; `wet`: 0 dry … 1 pouring rain */
export function feel(f: Feel, s: BikeState, dt: number, gale = 0, wet = 0) {
  f.flapWas = f.flap;
  f.chainWas = f.chain;
  f.beatWas = f.beat;
  if (f.fresh) {
    f.wheelF = s.wheelF;
    f.wheelR = s.wheelR;
    f.compF = s.compF;
    f.compR = s.compR;
    f.rateF = f.rateR = Math.max(0, s.speed) / R;
    f.fresh = false;
  }
  if (dt <= 0) return;
  const k = Math.min(dt, 0.05);
  const ease = (rate: number) => 1 - Math.exp(-k * rate);
  const down = s.mode === RiderMode.CRASH;
  const v = down ? 0 : Math.max(0, s.speed);

  const due = (v / R) * dt;
  const spin = (now: number, was: number, rate: number) => rate + ((down ? 0 : turned(now, was, due) / dt) - rate) * ease(18);
  f.rateF = spin(s.wheelF, f.wheelF, f.rateF);
  f.rateR = spin(s.wheelR, f.wheelR, f.rateR);
  f.wheelF = s.wheelF;
  f.wheelR = s.wheelR;

  // what the brakes take out of the ride goes into the discs, the wind takes it out again; rain does so in no time
  const hold = s.onF || s.onR ? s.braking : 0;
  f.heat = clamp(f.heat + k * (hold * hold * 0.46 * Math.pow(Math.min(1.6, v / 14), 1.4) - f.heat * (0.1 + 0.012 * v + 0.12 * wet)), 0, 1.15);

  const dF = Math.min(25, Math.abs(s.compF - f.compF) / dt);
  const dR = (s.compR - f.compR) / dt;
  f.compF = s.compF;
  f.compR = s.compR;
  const ground = (s.onF || s.onR) && !down;
  f.rough += ((ground ? Math.min(1, (dF + Math.min(25, Math.abs(dR))) / 7) : 0) - f.rough) * ease(f.rough > 0.05 && !ground ? 4 : 8);
  f.beat += dt;

  // a wheel that is kicked up leaves the chain behind
  const kick = down ? 0 : clamp(-dR * 62, -900, 900);
  for (let i = 0; i < 2; i++) {
    f.chainV += (kick - f.chain * WHIP * WHIP - f.chainV * WHIP * 0.24) * (k / 2);
    f.chain = clamp(f.chain + f.chainV * (k / 2), -1, 1);
    if (Math.abs(f.chain) === 1) f.chainV *= -0.3;
  }

  const air = down ? 0 : Math.hypot(s.vx, s.vy, s.vz) + gale * 0.7;
  f.wind += (smoothstep(4, 23, air) - f.wind) * ease(4);
  f.flap += dt * Math.PI * 2 * (2.6 + 0.24 * air);
  // an hour of riding must not eat up the precision of the sines
  if (f.flap > 6283.185) {
    f.flap -= 6283.185;
    f.flapWas -= 6283.185;
  }
  if (f.beat > 600) {
    f.beat -= 600;
    f.beatWas -= 600;
  }

  const water = (s.surface === Surf.WATER || s.surface === Surf.MUD) && ground ? 1 : 0;
  // soaked in a moment, dry in half a minute of wind
  f.soak = clamp01(f.soak + k * (water * 1.6 + wet * 0.25 - (1 - wet) * (0.012 + 0.0011 * v)));
}
