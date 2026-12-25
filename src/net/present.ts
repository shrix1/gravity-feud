/**
 * What arrives over the network is a moment old, at 20 m/s that is a bike length or two. Carry a rider forward by exactly that
 * moment, over the real ground, so that both sides of a fight see each other where they are.
 */
import type { Ground } from '../../shared/ground.ts';
import { clamp } from '../../shared/math.ts';
import { type BikeState, RiderMode } from '../../shared/types.ts';

/** further than this nobody can guess */
export const LONGEST = 0.32;

export class Present {
  /** 0..1 how much of the way ahead is taken; fades when somebody falls, so that nobody jumps */
  private readonly share: number[] = [];
  /** how hard each one is turning, rad/s; it arrives in steps, and steps would shake the picture */
  private readonly bend: number[] = [];

  /** `age`: seconds between the state in `s` and now. `dt`: since the last call, for the fading. */
  bring(s: BikeState, age: number, ground: Ground, dt: number) {
    const moving = s.mode === RiderMode.RIDE || s.mode === RiderMode.AIR || s.mode === RiderMode.FINISHED;
    const was = this.share[s.id] ?? (moving ? 1 : 0);
    const k = (this.share[s.id] = clamp(was + (moving ? dt / 0.35 : -dt / 0.22), 0, 1));
    const e = clamp(age, 0, LONGEST) * k * k * (3 - 2 * k);
    if (e < 0.004) return;
    const v = Math.hypot(s.vx, s.vz);
    // through a corner the way bends on: half of the turn made meanwhile
    const want = v > 2 && s.mode === RiderMode.RIDE ? clamp(s.yawRate, -2.5, 2.5) : 0;
    const b = (this.bend[s.id] ?? want) + (want - (this.bend[s.id] ?? want)) * (1 - Math.exp(-dt / 0.09));
    this.bend[s.id] = b;
    const turn = b * e * 0.5;
    const c = Math.cos(turn);
    const n = Math.sin(turn);
    const x = s.x + (s.vx * c + s.vz * n) * e;
    const z = s.z + (s.vz * c - s.vx * n) * e;
    const above = s.y - ground.height(s.x, s.z, s.y + 0.6);
    // on the ground it follows the ground; over a lip it flies like anything else, and never through the hill
    const falls = s.y + s.vy * e - 4.905 * e * e;
    // (the state may still say "riding" when the wheels have just left a ledge: that height must not travel along)
    const lies = ground.height(x, z, falls + 1.2) + Math.min(above, 0.02);
    s.y = Math.max(falls, lies);
    s.x = x;
    s.z = z;
    s.progress += Math.max(0, s.speed) * e;
  }
}
