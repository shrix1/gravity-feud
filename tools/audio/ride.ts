/** A scripted ride for listening tests: start, accelerate, gravel, jump, landing, fight, crash, finish. Shared by all harnesses. */
import { newBikeState, RiderMode, Surf, Weapon, type BikeState, type GameEvent } from '../../shared/types.ts';
import type { Ear, Surroundings } from '../../src/audio/audio.ts';

export const FPS = 60;
export const LENGTH = 26;

export interface Shot { t: number; e: GameEvent }
/** what happens when, seconds */
export const SCRIPT: Shot[] = [
  { t: 0.2, e: { t: 'countdown', n: 3 } },
  { t: 0.9, e: { t: 'countdown', n: 2 } },
  { t: 1.6, e: { t: 'countdown', n: 1 } },
  { t: 2.3, e: { t: 'go' } },
  { t: 6.2, e: { t: 'boost', id: 0, on: true } },
  { t: 7.6, e: { t: 'boost', id: 0, on: false } },
  { t: 9.8, e: { t: 'pickup', id: 0, kind: 'energy' } },
  { t: 11.0, e: { t: 'takeoff', id: 0, speed: 24 } },
  { t: 13.0, e: { t: 'land', id: 0, impact: 9, quality: 'good', airTime: 2 } },
  { t: 13.05, e: { t: 'trick', id: 0, name: 'Backflip', points: 800, combo: 2 } },
  { t: 15.0, e: { t: 'swing', id: 0, side: 1, weapon: Weapon.FIST } },
  { t: 15.15, e: { t: 'hit', id: 1, by: 0, weapon: Weapon.FIST, side: 1, down: false } },
  { t: 16.0, e: { t: 'swing', id: 0, side: 1, weapon: Weapon.STICK } },
  { t: 16.15, e: { t: 'hit', id: 1, by: 0, weapon: Weapon.STICK, side: 1, down: false } },
  { t: 17.0, e: { t: 'hit', id: 0, by: 1, weapon: Weapon.BOTTLE, side: 1, down: false } },
  { t: 18.0, e: { t: 'clip', id: 0, impact: 7, material: 'wood' } },
  { t: 18.6, e: { t: 'crash', id: 0, impact: 16, cause: 'tree', by: 1 } },
  { t: 20.6, e: { t: 'respawn', id: 0 } },
  { t: 22.0, e: { t: 'checkpoint', id: 0, index: 3, time: 20 } },
  { t: 23.6, e: { t: 'finish', id: 0, place: 1, time: 21 } },
];

const ramp = (t: number, a: number, b: number, x: number, y: number) => x + (y - x) * Math.max(0, Math.min(1, (t - a) / (b - a)));

export class Ride {
  riders: BikeState[];
  ears: Ear[] = [{ x: 0, y: 2, z: -4, yaw: 0, rider: 0 }];
  env: Surroundings = { canopy: 0.8, water: 0, crowd: 0.6, altitude: 0.8, biome: 'evergreen' };
  private n = 0;

  constructor(count = 2) {
    this.riders = Array.from({ length: count }, (_, i) => newBikeState(i));
  }

  /** move to time t */
  step(t: number, dt: number) {
    const s = this.riders[0];
    let v = t < 2.3 ? 0 : t < 8 ? ramp(t, 2.3, 8, 0, 23) : t < 13 ? 24 : t < 18.6 ? 20 : t < 20.6 ? Math.max(0, 16 - (t - 18.6) * 14) : ramp(t, 20.6, 23.4, 3, 17);
    if (t > 23.6) v = ramp(t, 23.6, 25.6, 17, 1);
    const air = t >= 11 && t < 13;
    this.pose(s, v, dt, t, air);
    s.surface = t < 8 ? Surf.DIRT : t < 11 ? Surf.GRAVEL : t < 14.3 ? Surf.LOAM : t < 15 ? Surf.WOOD : t < 17 ? Surf.ROCK : Surf.DIRT;
    s.mode = t < 2.3 ? RiderMode.WAIT : air ? RiderMode.AIR : t >= 18.6 && t < 20.2 ? RiderMode.CRASH : t >= 20.2 && t < 20.6 ? RiderMode.RESPAWN : t > 23.6 ? RiderMode.FINISHED : RiderMode.RIDE;
    s.airTime = air ? t - 11 : 0;
    s.pedal = t > 2.3 && t < 5.5 ? 1 : t > 20.6 && t < 22 ? 1 : 0;
    s.boosting = t > 6.2 && t < 7.6;
    s.braking = t > 9.9 && t < 10.7 ? 0.8 : t > 23.7 ? 0.7 : 0;
    s.slip = t > 10.1 && t < 10.7 ? 0.8 : t > 24.6 && t < 25.4 ? 0.7 : 0;
    s.balance = t > 17 && t < 18.6 ? 0.2 : 1;
    s.crashT = t - 18.6;
    // a rival overtakes on the left at 4 s, rides alongside on the right during the fight, is overtaken on the right at 22 s
    const r = this.riders[1];
    if (r) {
      const gap = t < 14.5 ? ramp(t, 2.5, 5.5, -14, 14) : t < 18.6 ? 0 : ramp(t, 21, 23, 14, -14);
      this.pose(r, t < 2.3 ? 0 : Math.max(0, v + (t < 5.5 && t > 2.5 ? 9 : 0)), dt, t + 5, false);
      r.mode = t < 2.3 ? RiderMode.WAIT : RiderMode.RIDE;
      // forward is +z, left is +x
      r.x = s.x + (t < 14.5 ? 1.8 : -1.3);
      r.z = s.z + gap;
      r.surface = s.surface;
      r.vz = s.vz + (t < 5.5 && t > 2.5 ? 9.3 : t > 21 && t < 23 ? -14 : 0);
    }
    for (let i = 2; i < this.riders.length; i++) {
      const q = this.riders[i];
      this.pose(q, v, dt, t + i * 3, false);
      q.mode = s.mode === RiderMode.WAIT ? RiderMode.WAIT : RiderMode.RIDE;
      q.x = s.x + (i % 2 ? 3 : -3);
      q.z = s.z + i * 4 - 10;
      q.surface = s.surface;
    }
    this.ears[0].x = s.x;
    this.ears[0].z = s.z - 4;
    this.env.canopy = t < 14 ? 0.8 : 0.25;
    this.env.water = t > 13 && t < 16 ? 0.6 : 0;
    this.env.crowd = t < 4 ? 0.6 : t > 22 ? 0.9 : 0;
    this.env.altitude = 1 - t / LENGTH;
  }

  pose(s: BikeState, v: number, dt: number, t: number, air: boolean) {
    s.speed = v;
    s.vz = v;
    s.vx = 0;
    s.vy = -v * 0.2;
    s.z += v * dt;
    s.onF = s.onR = !air;
    const roll = (v / 0.37) * dt;
    s.wheelF += roll;
    if (s.braking < 0.9) s.wheelR += roll;
    if (s.pedal > 0.05) s.crank += 8 * dt;
    // ground that shakes the fork: a few bumps a second, bigger when faster
    const h = (x: number) => { const q = Math.sin(x * 12.9898) * 43758.5453; return q - Math.floor(q); };
    const bump = (u: number) => { const i = Math.floor(u), f = u - i; return h(i) + (h(i + 1) - h(i)) * f * f * (3 - 2 * f); };
    const k = Math.min(1, v / 24);
    s.compF = air ? 0 : 0.25 + 0.3 * k * (bump(t * 9) - 0.4);
    s.compR = air ? 0 : 0.27 + 0.3 * k * (bump(t * 9 - 1.4) - 0.4);
  }

  /** events between the previous call and t */
  events(t: number): GameEvent[] {
    const out: GameEvent[] = [];
    while (this.n < SCRIPT.length && SCRIPT[this.n].t <= t) out.push(SCRIPT[this.n++].e);
    return out;
  }
}
