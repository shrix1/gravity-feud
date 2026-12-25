/** Small, allocation-free helpers. Deterministic across browsers: integer hashing, no Math.random. */

export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const invLerp = (a: number, b: number, v: number) => clamp01((v - a) / (b - a));
export const smoothstep = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
export const smootherstep = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * t * (t * (t * 6 - 15) + 10);
};
export const sign = (v: number) => (v < 0 ? -1 : 1);
/** Frame-rate independent smoothing factor: how far to move towards a target in dt for a given time constant. */
export const damp = (tau: number, dt: number) => 1 - Math.exp(-dt / Math.max(1e-5, tau));
export const wrapAngle = (a: number) => {
  a = (a + Math.PI) % TAU;
  return a < 0 ? a + Math.PI : a - Math.PI;
};
export const moveTowards = (v: number, target: number, step: number) =>
  Math.abs(target - v) <= step ? target : v + Math.sign(target - v) * step;

/** Seeded PRNG, 0..1 */
export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hash2i(x: number, y: number, seed = 0): number {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}
export const hash2 = (x: number, y: number, seed = 0) => hash2i(x, y, seed) / 4294967296;

const GX = new Float64Array(256);
const GY = new Float64Array(256);
for (let i = 0; i < 256; i++) {
  GX[i] = Math.cos((i / 256) * TAU);
  GY[i] = Math.sin((i / 256) * TAU);
}

/** Gradient noise, about -1..1, C2 continuous */
export function noise2(x: number, y: number, seed = 0): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const a = hash2i(xi, yi, seed) & 255;
  const b = hash2i(xi + 1, yi, seed) & 255;
  const c = hash2i(xi, yi + 1, seed) & 255;
  const d = hash2i(xi + 1, yi + 1, seed) & 255;
  const n00 = GX[a] * fx + GY[a] * fy;
  const n10 = GX[b] * (fx - 1) + GY[b] * fy;
  const n01 = GX[c] * fx + GY[c] * (fy - 1);
  const n11 = GX[d] * (fx - 1) + GY[d] * (fy - 1);
  return (n00 + (n10 - n00) * u + (n01 - n00) * v + (n00 - n10 - n01 + n11) * u * v) * 1.5;
}

export function fbm2(x: number, y: number, oct: number, seed = 0, gain = 0.5, lac = 2.03): number {
  let a = 1;
  let s = 0;
  let n = 0;
  for (let i = 0; i < oct; i++) {
    s += a * noise2(x, y, seed + i * 131);
    n += a;
    a *= gain;
    x = x * lac + 17.13;
    y = y * lac - 9.71;
  }
  return s / n;
}

/** Ridged noise, 0..1, sharp crests */
export function ridged2(x: number, y: number, oct: number, seed = 0, gain = 0.5, lac = 2.07): number {
  let a = 1;
  let s = 0;
  let n = 0;
  let w = 1;
  for (let i = 0; i < oct; i++) {
    let r = 1 - Math.abs(noise2(x, y, seed + i * 71));
    r *= r;
    s += a * r * w;
    n += a;
    w = clamp01(r * 1.6);
    a *= gain;
    x = x * lac + 3.7;
    y = y * lac + 8.9;
  }
  return s / n;
}

/** Quaternion helpers on plain objects/arrays, order x y z w */
export type Q = { x: number; y: number; z: number; w: number };
export function qMul(ax: number, ay: number, az: number, aw: number, bx: number, by: number, bz: number, bw: number, o: Q): Q {
  const x = aw * bx + ax * bw + ay * bz - az * by;
  const y = aw * by - ax * bz + ay * bw + az * bx;
  const z = aw * bz + ax * by - ay * bx + az * bw;
  const w = aw * bw - ax * bx - ay * by - az * bz;
  o.x = x;
  o.y = y;
  o.z = z;
  o.w = w;
  return o;
}
