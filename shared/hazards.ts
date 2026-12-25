/**
 * Things on the course that move or break. Everything that moves is a pure function of the race clock, so every player in an
 * online race sees the same boulder in the same place without a single message being sent.
 */
import { clamp, hash2, lerp, smoothstep, TAU } from './math.ts';

export type HazardModel = 'boulder' | 'barrel' | 'log' | 'crate' | 'tyre' | 'snowball';
export interface Hazard {
  kind: 'roller' | 'swing' | 'gust' | 'smash';
  model: HazardModel;
  /** distance along the main line, for quick rejection */
  s: number;
  /** collision radius */
  r: number;
  period: number;
  phase: number;
  /** roller: the way it rolls, evenly spaced points on the ground; swing: anchor, then direction */
  path: { x: number; y: number; z: number }[];
  speed: number;
  /** swing: rope length and swing width; gust: push in m/s² and length of the windy stretch */
  a: number;
  b: number;
  yaw: number;
}
export interface HazardPose {
  on: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** how far it has rolled, radians, and the direction it moves in */
  turn: number;
  yaw: number;
  /** goes up by one every time it hits the ground, for the sound and the dust */
  beat: number;
}
export const newPose = (): HazardPose => ({ on: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, turn: 0, yaw: 0, beat: 0 });

const STEP = 1.5;
export function hazardPose(h: Hazard, t: number, o: HazardPose): HazardPose {
  if (h.kind === 'smash' || h.kind === 'gust') {
    const p = h.path[0];
    o.on = true;
    o.x = p.x;
    o.y = p.y;
    o.z = p.z;
    o.vx = o.vy = o.vz = 0;
    o.yaw = h.yaw;
    o.turn = 0;
    return o;
  }
  if (h.kind === 'swing') {
    const p = h.path[0];
    const w = TAU / h.period;
    const th = Math.asin(clamp(h.b / h.a, 0, 0.95)) * Math.sin(w * t + h.phase * TAU);
    const om = Math.asin(clamp(h.b / h.a, 0, 0.95)) * Math.cos(w * t + h.phase * TAU) * w;
    const lx = Math.cos(h.yaw);
    const lz = -Math.sin(h.yaw);
    const side = Math.sin(th) * h.a;
    o.on = true;
    o.x = p.x + lx * side;
    o.z = p.z + lz * side;
    o.y = p.y - Math.cos(th) * h.a;
    const v = Math.cos(th) * h.a * om;
    o.vx = lx * v;
    o.vz = lz * v;
    o.vy = Math.sin(th) * h.a * om;
    o.turn = th;
    o.yaw = h.yaw;
    o.beat = Math.floor((t / h.period + h.phase) * 2);
    return o;
  }
  // roller
  const n = h.path.length - 1;
  const len = n * STEP;
  const lap = Math.floor(t / h.period + h.phase);
  const u = (t / h.period + h.phase - lap) * h.period * h.speed;
  o.on = u < len && t > -2;
  const d = clamp(u, 0, len - 0.01);
  const i = Math.min(n - 1, (d / STEP) | 0);
  const f = d / STEP - i;
  const a = h.path[i];
  const b = h.path[i + 1];
  // stones hop: every lap a little differently
  const beat = 3.1 + hash2(lap, 7) * 1.7;
  const hop = Math.abs(Math.sin((d / beat) * Math.PI)) * 0.3 * Math.min(1, h.speed / 8) * (h.model === 'log' ? 0.3 : 1);
  o.beat = lap * 64 + Math.floor(d / beat);
  o.x = lerp(a.x, b.x, f);
  o.y = lerp(a.y, b.y, f) + h.r * 0.92 + hop;
  o.z = lerp(a.z, b.z, f);
  const l = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) || 1;
  o.vx = ((b.x - a.x) / l) * h.speed;
  o.vy = ((b.y - a.y) / l) * h.speed;
  o.vz = ((b.z - a.z) / l) * h.speed;
  o.turn = d / h.r;
  o.yaw = Math.atan2(b.x - a.x, b.z - a.z);
  return o;
}
export const ROLL_STEP = STEP;

/** Sideways push of a gusty stretch at a time, m/s², + towards the rider's left. */
export function gustPush(h: Hazard, s: number, t: number): number {
  const into = smoothstep(h.s - 8, h.s + 6, s) * (1 - smoothstep(h.s + h.b - 6, h.s + h.b + 8, s));
  if (into <= 0) return 0;
  const w = (t / h.period + h.phase) % 1;
  const blow = smoothstep(0.02, 0.16, w) * (1 - smoothstep(0.42, 0.62, w));
  return h.a * into * (0.18 + 0.82 * blow);
}
