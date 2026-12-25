/**
 * Short sounds made from nothing. Some are here because no free recording was good (glass, wood, stones, interface sounds);
 * the rest stand in until the recordings have loaded, or for ever if they cannot be loaded.
 */
import type { Family, Texture } from './dsp.ts';

export const RATE = 48000;
const TAU = Math.PI * 2;
type Rand = () => number;

const random = (seed: number): Rand => {
  let s = (seed * 2654435761 + 12345) >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
};

const buf = (sec: number) => new Float32Array(Math.round(sec * RATE));

/** filtered noise under an envelope. f may glide from f0 to f1. */
function noise(out: Float32Array, r: Rand, at: number, sec: number, f0: number, f1: number, q: number, gain: number, attack: number, curve = 4, kind: 'bp' | 'lp' | 'hp' = 'bp') {
  const i0 = Math.round(at * RATE);
  const n = Math.min(out.length - i0, Math.round(sec * RATE));
  const na = Math.max(1, attack * RATE);
  let a = 0, b = 0, a1 = 0, a2 = 0, a3 = 0;
  const k = 1 / q;
  for (let i = 0; i < n; i++) {
    const t = i / n;
    if (i % 32 === 0) {
      const g = Math.tan(Math.PI * Math.min(0.45, (f0 * Math.pow(f1 / f0, t)) / RATE));
      a1 = 1 / (1 + g * (g + k));
      a2 = g * a1;
      a3 = g * a2;
    }
    const x = r() * 2 - 1;
    const v3 = x - b;
    const v1 = a1 * a + a2 * v3;
    const v2 = b + a2 * a + a3 * v3;
    a = 2 * v1 - a;
    b = 2 * v2 - b;
    const y = kind === 'bp' ? v1 * k : kind === 'lp' ? v2 : x - k * v1 - v2;
    const e = Math.min(1, i / na) * Math.exp(-curve * t) * Math.min(1, (n - i) / 200);
    out[i0 + i] += y * e * gain;
  }
}

/** a struck object: ringing partials [hz, level, seconds to fade 60 dB] */
function strike(out: Float32Array, at: number, parts: number[][], gain: number, attack = 0.0004) {
  const i0 = Math.round(at * RATE);
  for (const [f, lev, t60] of parts) {
    if (f > RATE * 0.45) continue;
    const n = Math.min(out.length - i0, Math.round(t60 * 1.1 * RATE));
    const w = (TAU * f) / RATE;
    const d = Math.exp(-6.91 / (t60 * RATE));
    const c = 2 * d * Math.cos(w);
    const d2 = d * d;
    let y1 = 0, y2 = -Math.sin(w) / d;
    const na = attack * RATE;
    for (let i = 0; i < n; i++) {
      const y = c * y1 - d2 * y2;
      y2 = y1;
      y1 = y;
      out[i0 + i] += y * lev * gain * (i < na ? i / na : 1) * Math.min(1, (n - i) / 64);
    }
  }
}

/** a low drum with a falling pitch: the punch in the stomach */
function drop(out: Float32Array, at: number, f0: number, f1: number, fall: number, sec: number, gain: number, attack = 0.002) {
  const i0 = Math.round(at * RATE);
  const n = Math.min(out.length - i0, Math.round(sec * RATE));
  let p = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    p += (f1 + (f0 - f1) * Math.exp(-t / fall)) / RATE;
    out[i0 + i] += Math.sin(TAU * p) * Math.exp((-5.5 * t) / sec) * Math.min(1, t / attack) * Math.min(1, (n - i) / 400) * gain;
  }
}

/** a musical note with a few harmonics; bright = how much of them */
function note(out: Float32Array, at: number, hz: number, sec: number, gain: number, bright = 0.4, attack = 0.004, glide = 1) {
  const i0 = Math.round(at * RATE);
  const n = Math.min(out.length - i0, Math.round(sec * RATE));
  let p = 0;
  for (let i = 0; i < n; i++) {
    const t = i / n;
    p += (hz * Math.pow(glide, t)) / RATE;
    const e = Math.min(1, i / (attack * RATE)) * Math.exp(-4.5 * t) * Math.min(1, (n - i) / 300);
    const b = bright * Math.exp(-3 * t);
    const x = TAU * p;
    out[i0 + i] += (Math.sin(x) + b * Math.sin(2 * x) + b * b * 0.9 * Math.sin(3 * x) + b * b * 0.5 * Math.sin(5.01 * x)) * e * gain;
  }
}

/** round the peaks above 0.6 so that nothing passes 0.95 */
const soft = (x: number) => {
  const a = Math.abs(x);
  return a < 0.6 ? x : Math.sign(x) * (0.6 + 0.35 * Math.tanh((a - 0.6) / 0.35));
};

/** bring the loudest 40 ms to `level` dB (bass counts less, as it does for the ear) */
export function fit(x: Float32Array, level: number) {
  let lp = 0, peak = 0, sum = 0, top = 0;
  const w = Math.min(x.length, 1920);
  const sq = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) {
    lp += (x[i] - lp) * 0.013;
    const y = x[i] - lp;
    sq[i] = y * y;
    sum += sq[i] - (i >= w ? sq[i - w] : 0);
    if (sum > top) top = sum;
    peak = Math.max(peak, Math.abs(x[i]));
  }
  const g = Math.min(Math.pow(10, level / 20) / Math.sqrt(top / w + 1e-12), 1.7 / (peak + 1e-9));
  for (let i = 0; i < x.length; i++) x[i] = soft(x[i] * g);
  return x;
}

type Maker = [fam: Family, takes: number, level: number, make: (r: Rand, i: number) => Float32Array];

const metalParts = (r: Rand, base: number, n: number, t: number) =>
  Array.from({ length: n }, (_, i) => [base * (1 + i * 0.73 + r() * 0.5) * (0.95 + r() * 0.1), 1 / (1 + i * 0.35), t * (0.5 + r()) / (1 + i * 0.12)]);

const MAKERS: Maker[] = [
  // ---- the bike
  // modelled on a recorded hub: a sharp tick, a second pawl 2 ms later, ringing near 4.4, 5.9 and 15 kHz, gone in 10 ms
  ['click', 8, -20, (r) => {
    const x = buf(0.015);
    const hit = (at: number, g: number) => {
      noise(x, r, at, 0.004, 9000, 7000, 0.6, 1.1 * g, 0.0001, 6, 'hp');
      strike(x, at, [[4360 * (0.96 + r() * 0.08), 0.5, 0.012], [5900 * (0.95 + r() * 0.1), 0.62, 0.011], [9400 * (0.95 + r() * 0.1), 0.35, 0.007], [12300 + r() * 900, 0.4, 0.006], [15200 + r() * 900, 0.5, 0.005]], 0.5 * g, 0.0001);
    };
    hit(0.0008, 1);
    hit(0.0026 + r() * 0.0008, 0.35 + r() * 0.4);
    return x;
  }],
  ['slap', 7, -15, (r) => {
    const x = buf(0.12);
    noise(x, r, 0, 0.03, 4200, 2600, 0.8, 0.8, 0.0004, 6);
    strike(x, 0, metalParts(r, 1450 + r() * 700, 7, 0.05), 0.22);
    strike(x, 0.004 + r() * 0.012, metalParts(r, 2900 + r() * 900, 5, 0.03), 0.15);
    // the frame tube answering
    strike(x, 0, [[205 + r() * 70, 1, 0.09], [430 + r() * 90, 0.5, 0.06]], 0.6, 0.001);
    return x;
  }],
  ['spring', 3, -15, (r) => {
    const x = buf(0.3);
    drop(x, 0, 150, 72, 0.03, 0.14, 0.8);
    noise(x, r, 0, 0.09, 900, 2400, 0.9, 0.7, 0.003, 4);
    noise(x, r, 0.03, 0.2, 2600, 1300, 1.6, 0.28, 0.02, 4);
    strike(x, 0.02, metalParts(r, 1900 + r() * 300, 5, 0.05), 0.07);
    return x;
  }],
  ['puff', 4, -16, (r) => {
    const x = buf(0.22);
    noise(x, r, 0, 0.2, 1500 + r() * 400, 420, 0.7, 1, 0.002, 6);
    noise(x, r, 0, 0.05, 5200, 3800, 0.7, 0.3, 0.001, 5);
    return x;
  }],
  // ---- loose ground
  ['stone', 10, -14, (r) => {
    const x = buf(0.03 + r() * 0.03);
    const f = 1500 * Math.pow(3.2, r());
    strike(x, 0, [[f, 1, 0.012], [f * 1.63, 0.7, 0.009], [f * 2.71, 0.5, 0.006], [f * 0.42, 0.5, 0.014]], 0.6, 0.0002);
    noise(x, r, 0, 0.007, f * 2, f * 1.4, 0.7, 0.9, 0.0002, 5);
    if (r() < 0.5) strike(x, 0.008 + r() * 0.015, [[f * 1.2, 1, 0.008], [f * 2.1, 0.6, 0.006]], 0.28, 0.0002);
    return x;
  }],
  ['twig', 6, -15, (r) => {
    const x = buf(0.05);
    const f = 1100 + r() * 1500;
    noise(x, r, 0, 0.004, 5200, 3400, 0.7, 1.4, 0.0001, 4);
    strike(x, 0, [[f, 0.8, 0.02], [f * 2.3, 0.5, 0.01]], 0.4, 0.0002);
    for (let k = 0; k < 2; k++) noise(x, r, 0.006 + r() * 0.03, 0.003, 4800, 3000, 0.8, 0.7 * r(), 0.0001, 4);
    return x;
  }],
  ['mud', 6, -15, (r) => {
    const x = buf(0.11);
    const f = 170 + r() * 160;
    note(x, 0.004, f, 0.07, 0.8, 0.3, 0.006, 2.1);
    noise(x, r, 0, 0.09, 520, 1100, 0.9, 1.1, 0.006, 5);
    return x;
  }],
  ['drip', 8, -17, (r) => {
    const x = buf(0.08);
    note(x, 0.002, 520 * Math.pow(3, r()), 0.05, 0.6, 0.1, 0.002, 1.5 + r());
    noise(x, r, 0, 0.05, 2600, 4200, 0.7, 0.55, 0.002, 6);
    return x;
  }],
  ['snow', 6, -16, (r) => {
    const x = buf(0.06);
    for (let k = 0; k < 9; k++) noise(x, r, r() * 0.045, 0.006, 1500 + r() * 1800, 1200, 1.3, 0.4 + r() * 0.6, 0.0006, 4);
    return x;
  }],
  ['plank', 7, -13, (r) => {
    const x = buf(0.14);
    const f = 175 + r() * 95;
    strike(x, 0, [[f, 1, 0.09], [f * 2.32, 0.7, 0.06], [f * 3.9, 0.42, 0.035], [f * 5.4, 0.3, 0.02]], 0.62, 0.0008);
    noise(x, r, 0, 0.02, 2400, 1200, 0.8, 0.5, 0.0004, 5);
    if (r() < 0.6) noise(x, r, 0.016 + r() * 0.02, 0.014, 1900, 1500, 1.4, 0.3, 0.0005, 5);
    return x;
  }],
  // ---- weight
  ['thud', 3, -10, (r, i) => {
    const x = buf(0.42);
    drop(x, 0, 128 - i * 8, 43 + i * 3, 0.045, 0.4, 1, 0.003);
    noise(x, r, 0, 0.07, 240, 120, 0.7, 0.9, 0.002, 4, 'lp');
    return x;
  }],
  ['land', 3, -14, (r) => {
    const x = buf(0.3);
    noise(x, r, 0, 0.16, 520, 190, 0.6, 1.3, 0.001, 6, 'lp');
    noise(x, r, 0, 0.09, 3200, 1500, 0.6, 0.5, 0.0008, 5);
    for (let k = 0; k < 7; k++) noise(x, r, 0.01 + r() * 0.12, 0.008, 3000 + r() * 3000, 2500, 1, 0.35 * r(), 0.0004, 4);
    return x;
  }],
  ['body', 4, -14, (r) => {
    const x = buf(0.45);
    drop(x, 0, 135, 58, 0.03, 0.22, 0.9);
    noise(x, r, 0, 0.2, 700, 230, 0.6, 1.1, 0.002, 6, 'lp');
    noise(x, r, 0.02 + r() * 0.03, 0.12, 1500, 700, 0.7, 0.4, 0.004, 5);
    drop(x, 0.1 + r() * 0.06, 110, 60, 0.02, 0.16, 0.45);
    return x;
  }],
  ['slam', 2, -11, (r) => {
    const x = buf(0.5);
    noise(x, r, 0, 0.34, 3800, 260, 0.5, 1.2, 0.0006, 6, 'lp');
    drop(x, 0, 170, 46, 0.03, 0.4, 0.9, 0.001);
    noise(x, r, 0, 0.02, 5200, 3000, 0.6, 0.8, 0.0002, 4);
    return x;
  }],
  // ---- hard things
  ['metal', 5, -16, (r, i) => {
    const x = buf(0.7);
    const base = [520, 610, 700, 820, 940][i];
    for (let k = 0; k < 4 + (i & 1); k++) {
      const at = k === 0 ? 0 : 0.04 + r() * 0.34;
      strike(x, at, metalParts(r, base * (0.9 + r() * 0.3), 9, 0.28), 0.22 / (1 + k * 0.45));
      noise(x, r, at, 0.012, 5200, 3600, 0.8, 0.6 / (1 + k * 0.5), 0.0003, 5);
    }
    return x;
  }],
  ['chain', 5, -19, (r) => {
    const x = buf(0.45);
    for (let k = 0; k < 26; k++) {
      const u = r();
      strike(x, u * 0.36, metalParts(r, 4200 + r() * 2800, 4, 0.035), 0.12 * (0.3 + r()) * (1 - u * 0.6), 0.0002);
    }
    return x;
  }],
  ['punch', 4, -13, (r) => {
    const x = buf(0.2);
    noise(x, r, 0, 0.012, 3300, 1500, 0.7, 1.6, 0.0002, 3);
    noise(x, r, 0, 0.09, 900, 300, 0.7, 1.1, 0.0008, 6, 'lp');
    drop(x, 0, 190, 80, 0.018, 0.12, 0.9, 0.001);
    return x;
  }],
  ['whoosh', 4, -17, (r, i) => {
    const sec = [0.5, 0.55, 0.36, 0.34][i];
    const x = buf(sec);
    const n = x.length;
    const half = 0.42;
    // two glides, joined at the loudest point
    const tmp = buf(sec);
    noise(tmp, r, 0, sec, 420, 1500, 1.1, 1, 0.001, 0);
    noise(tmp, r, 0, sec, 1300, 480, 1.1, 0.8, 0.001, 0);
    for (let k = 0; k < n; k++) {
      const e = (k / n - half) / 0.17;
      x[k] = tmp[k] * Math.exp(-e * e) * Math.min(1, (n - k) / 400);
    }
    return x;
  }],
  ['flutter', 3, -18, (r) => {
    const x = buf(0.3);
    for (let k = 0; k < 7; k++) noise(x, r, k * 0.034 + r() * 0.004, 0.03, 1500 + k * 130, 900, 1.2, 0.9 * Math.sin(((k + 0.7) / 7.4) * Math.PI), 0.008, 2);
    return x;
  }],
  ['wood', 5, -13, (r) => {
    const x = buf(0.28);
    const f = 310 + r() * 190;
    noise(x, r, 0, 0.005, 4600, 2600, 0.7, 1.8, 0.0001, 3);
    strike(x, 0, [[f, 1, 0.12], [f * 1.83, 0.75, 0.08], [f * 2.95, 0.6, 0.05], [f * 4.4, 0.4, 0.03], [f * 6.1, 0.25, 0.02]], 0.6, 0.0004);
    for (let k = 0; k < 3; k++) noise(x, r, 0.008 + r() * 0.05, 0.005, 3800, 2600, 0.8, 0.9 * r(), 0.0001, 4);
    return x;
  }],
  ['rock', 4, -13, (r) => {
    const x = buf(0.24);
    const f = 640 + r() * 420;
    noise(x, r, 0, 0.01, 3600, 2200, 0.6, 1.4, 0.0002, 4);
    strike(x, 0, [[f, 1, 0.045], [f * 1.51, 0.8, 0.04], [f * 2.47, 0.7, 0.03], [f * 3.8, 0.4, 0.02]], 0.55, 0.0003);
    noise(x, r, 0, 0.12, 420, 200, 0.7, 0.9, 0.001, 6, 'lp');
    for (let k = 0; k < 5; k++) strike(x, 0.03 + r() * 0.15, [[1800 + r() * 2600, 1, 0.01]], 0.16 * r());
    return x;
  }],
  ['bush', 4, -17, (r) => {
    const x = buf(0.5);
    for (let k = 0; k < 34; k++) {
      const u = Math.pow(r(), 1.5);
      noise(x, r, u * 0.4, 0.012 + r() * 0.035, 2600 + r() * 4200, 2200 + r() * 2000, 0.8, (0.25 + r() * 0.7) * (1 - u), 0.002, 4);
    }
    noise(x, r, 0, 0.32, 3400, 1900, 0.5, 0.5, 0.02, 4);
    return x;
  }],
  ['debris', 4, -17, (r) => {
    const x = buf(1.1);
    for (let k = 0; k < 46; k++) {
      const u = Math.pow(r(), 1.8);
      const f = 1300 * Math.pow(3.4, r());
      strike(x, u, [[f, 1, 0.012], [f * 1.7, 0.6, 0.008], [f * 0.45, 0.5, 0.014]], (0.12 + 0.6 * r() * r()) * (1 - u * 0.75), 0.0002);
    }
    noise(x, r, 0, 0.7, 2600, 1300, 0.5, 0.4, 0.01, 5);
    return x;
  }],
  ['glass', 4, -14, (r) => {
    const x = buf(0.75);
    noise(x, r, 0, 0.03, 7600, 5200, 0.6, 1.4, 0.0001, 4);
    strike(x, 0, metalParts(r, 1900 + r() * 500, 7, 0.1), 0.25, 0.0001);
    for (let k = 0; k < 30; k++) {
      const u = Math.pow(r(), 1.7);
      const f = 2600 * Math.pow(3.6, r());
      strike(x, 0.004 + u * 0.55, [[f, 1, 0.03 + r() * 0.09], [f * 1.47, 0.5, 0.05]], 0.2 * (0.25 + r()) * (1 - u * 0.8), 0.0001);
    }
    return x;
  }],
  ['splash', 3, -14, (r) => {
    const x = buf(0.95);
    noise(x, r, 0, 0.3, 900, 2600, 0.5, 1.2, 0.006, 5);
    noise(x, r, 0.04, 0.8, 4200, 1900, 0.5, 0.6, 0.05, 5);
    drop(x, 0, 150, 70, 0.04, 0.2, 0.6);
    for (let k = 0; k < 22; k++) note(x, 0.06 + r() * 0.65, 480 * Math.pow(3.4, r()), 0.045, 0.12 * r(), 0.1, 0.003, 1.4 + r());
    return x;
  }],
  // ---- the race
  ['boostOn', 2, -13, (r, i) => {
    const x = buf(0.85);
    noise(x, r, 0, 0.8, 360, 3000 + i * 400, 1.4, 1.3, 0.12, 2.4);
    noise(x, r, 0, 0.5, 6500, 9000, 0.7, 0.25, 0.09, 3);
    drop(x, 0, 70, 118, 0.2, 0.55, 0.8, 0.03);
    drop(x, 0, 190, 60, 0.03, 0.25, 0.7);
    return x;
  }],
  ['boostOff', 2, -19, (r) => {
    const x = buf(0.42);
    noise(x, r, 0, 0.4, 2300, 330, 1.2, 1, 0.012, 4);
    return x;
  }],
  ['respawn', 2, -17, (r) => {
    const x = buf(0.62);
    const t = buf(0.55);
    noise(t, r, 0, 0.55, 2600, 500, 1.1, 1, 0.002, 4.5);
    for (let k = 0; k < t.length; k++) x[k] = t[t.length - 1 - k];
    strike(x, 0.52, [[620, 1, 0.07], [1240, 0.4, 0.05]], 0.4, 0.001);
    return x;
  }],
  ['sweet', 2, -20, (r, i) => {
    const x = buf(0.5);
    note(x, 0, 1174.7 * (i ? 1.122 : 1), 0.45, 0.4, 0.15, 0.006);
    note(x, 0.05, 1760 * (i ? 1.122 : 1), 0.42, 0.3, 0.1, 0.006);
    noise(x, r, 0, 0.2, 7000, 9000, 1, 0.12, 0.02, 4);
    return x;
  }],
  ['horn', 1, -16, (r) => {
    const x = buf(0.5);
    for (const f of [392, 466, 587]) {
      let p = r();
      for (let i = 0; i < x.length; i++) {
        p += f / RATE;
        const s = 1 - 2 * (p - Math.floor(p));
        x[i] += s * 0.2 * Math.min(1, i / 500) * Math.min(1, (x.length - i) / 2500);
      }
    }
    let lp = 0;
    for (let i = 0; i < x.length; i++) x[i] = lp += (x[i] - lp) * 0.28;
    return x;
  }],
  ['cheer', 1, -20, (r) => {
    const x = buf(1.6);
    for (let k = 0; k < 6; k++) noise(x, r, r() * 0.3, 0.9 + r() * 0.3, 700 + r() * 900, 600 + r() * 900, 5, 0.6 + r() * 0.6, 0.2, 2.5);
    for (let k = 0; k < 90; k++) noise(x, r, r() * 1.5, 0.01, 1400 + r() * 1200, 1200, 1, 0.5 * r(), 0.0006, 5);
    return x;
  }],
  ['fanfare', 1, -14, (r) => {
    const x = buf(1.5);
    [[0, 587.3], [0.11, 740], [0.22, 880], [0.36, 1174.7]].forEach(([at, f], i) => {
      note(x, at, f, i === 3 ? 1.1 : 0.4, 0.4, 0.55, 0.004);
      note(x, at, f / 2, i === 3 ? 1.1 : 0.35, 0.3, 0.6, 0.004);
    });
    noise(x, r, 0.36, 0.7, 6000, 9000, 0.8, 0.12, 0.01, 4);
    return x;
  }],
  ['beep', 1, -14, (r) => {
    const x = buf(0.36);
    note(x, 0, 660, 0.34, 0.6, 0.6, 0.002);
    note(x, 0, 330, 0.3, 0.35, 0.4, 0.002);
    noise(x, r, 0, 0.012, 3500, 2500, 0.8, 0.5, 0.0004, 4);
    return x;
  }],
  ['go', 1, -11, (r) => {
    const x = buf(0.95);
    note(x, 0, 1320, 0.9, 0.5, 0.6, 0.002);
    note(x, 0, 990, 0.8, 0.3, 0.5, 0.002);
    note(x, 0, 660, 0.8, 0.35, 0.5, 0.002);
    drop(x, 0, 150, 52, 0.05, 0.4, 0.8);
    noise(x, r, 0, 0.3, 5000, 8000, 0.7, 0.3, 0.001, 5);
    return x;
  }],
  ['checkpoint', 1, -16, () => {
    const x = buf(0.6);
    note(x, 0, 880, 0.28, 0.5, 0.35);
    note(x, 0.09, 1318.5, 0.48, 0.5, 0.35);
    return x;
  }],
  ['trick', 2, -16, (r, i) => {
    const x = buf(0.62);
    [0, 4, 7].forEach((s, k) => note(x, k * 0.055, 587.3 * Math.pow(2, (s + (i ? 0.03 : 0)) / 12), 0.42, 0.42, 0.45, 0.003));
    noise(x, r, 0.1, 0.35, 6500, 9500, 1, 0.14, 0.02, 4);
    return x;
  }],
  ['fail', 1, -17, (r) => {
    const x = buf(0.5);
    note(x, 0, 311, 0.24, 0.5, 0.6, 0.004, 0.86);
    note(x, 0.14, 233, 0.34, 0.55, 0.6, 0.004, 0.75);
    noise(x, r, 0, 0.1, 700, 300, 0.8, 0.4, 0.003, 4);
    return x;
  }],
  ['energy', 1, -16, (r) => {
    const x = buf(0.55);
    note(x, 0, 740, 0.4, 0.45, 0.4, 0.004, 1.5);
    note(x, 0.06, 1110, 0.42, 0.35, 0.3, 0.004, 1.34);
    noise(x, r, 0, 0.4, 2500, 8000, 1.2, 0.35, 0.05, 3);
    return x;
  }],
  ['rush', 1, -13, (r) => {
    const x = buf(0.8);
    drop(x, 0, 60, 150, 0.25, 0.6, 0.7, 0.02);
    noise(x, r, 0, 0.7, 500, 5200, 1.4, 1, 0.1, 2.2);
    [0, 5, 12].forEach((s, k) => note(x, k * 0.05, 493.9 * Math.pow(2, s / 12), 0.5, 0.3, 0.6, 0.003));
    return x;
  }],
  ['upgrade', 1, -14, (r) => {
    const x = buf(0.75);
    strike(x, 0, [[1480, 1, 0.5], [2217, 0.7, 0.45], [3322, 0.5, 0.35], [4980, 0.35, 0.25], [7100, 0.2, 0.15]], 0.3, 0.0005);
    noise(x, r, 0, 0.22, 3000, 9500, 1.2, 0.8, 0.03, 3);
    strike(x, 0.13, [[2217, 1, 0.45], [4430, 0.4, 0.3]], 0.28, 0.0005);
    return x;
  }],
  ['mount', 1, -14, (r) => {
    const x = buf(0.5);
    strike(x, 0, metalParts(r, 900, 6, 0.06), 0.4, 0.0003);
    noise(x, r, 0, 0.012, 3000, 2000, 0.8, 0.9, 0.0003, 4);
    strike(x, 0.11, metalParts(r, 1300, 6, 0.08), 0.45, 0.0003);
    note(x, 0.13, 659.3, 0.34, 0.35, 0.3);
    return x;
  }],
  ['points', 1, -17, () => {
    const x = buf(0.42);
    note(x, 0, 1567.98, 0.14, 0.4, 0.25, 0.002);
    note(x, 0.06, 2093, 0.34, 0.45, 0.25, 0.002);
    return x;
  }],
  // ---- menus: small, dry, wooden
  ['uiMove', 2, -22, (r, i) => {
    const x = buf(0.05);
    strike(x, 0, [[1250 + i * 60, 1, 0.03], [2700, 0.35, 0.015]], 0.5, 0.0005);
    noise(x, r, 0, 0.004, 5000, 4000, 0.8, 0.4, 0.0002, 4);
    return x;
  }],
  ['uiOk', 1, -18, (r) => {
    const x = buf(0.24);
    strike(x, 0, [[784, 1, 0.1], [1568, 0.4, 0.06]], 0.4, 0.0006);
    strike(x, 0.055, [[1174.7, 1, 0.16], [2349, 0.35, 0.09]], 0.45, 0.0006);
    noise(x, r, 0, 0.005, 4500, 3500, 0.8, 0.4, 0.0002, 4);
    return x;
  }],
  ['uiBack', 1, -19, (r) => {
    const x = buf(0.2);
    strike(x, 0, [[880, 1, 0.09], [1760, 0.3, 0.05]], 0.4, 0.0006);
    strike(x, 0.05, [[587.3, 1, 0.14], [1174, 0.3, 0.07]], 0.45, 0.0006);
    noise(x, r, 0, 0.005, 3500, 2500, 0.8, 0.3, 0.0002, 4);
    return x;
  }],
  ['uiError', 1, -18, () => {
    const x = buf(0.26);
    note(x, 0, 220, 0.11, 0.5, 0.9, 0.002);
    note(x, 0.11, 208, 0.14, 0.5, 0.9, 0.002);
    return x;
  }],
  ['uiStart', 1, -13, (r) => {
    const x = buf(0.9);
    drop(x, 0, 140, 50, 0.05, 0.45, 0.9);
    noise(x, r, 0, 0.6, 800, 6500, 1.1, 0.7, 0.06, 3);
    [0, 7, 12].forEach((s) => note(x, 0.02, 440 * Math.pow(2, s / 12), 0.8, 0.25, 0.5, 0.004));
    return x;
  }],
  ['uiTick', 1, -23, (r) => {
    const x = buf(0.03);
    strike(x, 0, [[2100, 1, 0.014]], 0.5, 0.0003);
    noise(x, r, 0, 0.003, 6000, 5000, 0.8, 0.4, 0.0001, 4);
    return x;
  }],
];

/** Stand-ins for the tyre recordings, two seconds of ground each, exactly as loud as the recordings. */
export function makeTexture(id: Texture): Float32Array {
  const x = ground(id);
  let lp = 0, sum = 0;
  for (let i = 0; i < x.length; i++) {
    lp += (x[i] - lp) * 0.013;
    sum += (x[i] - lp) ** 2;
  }
  const g = { dirt: 0.049, gravel: 0.0475, road: 0.058, squeal: 0.054 }[id] / Math.sqrt(sum / x.length);
  for (let i = 0; i < x.length; i++) x[i] *= g;
  return x;
}

function ground(id: Texture): Float32Array {
  const r = random(id.length * 77 + id.charCodeAt(0));
  const n = RATE * 2;
  const pad = 4800;
  const x = new Float32Array(n + pad);
  const sec = x.length / RATE;
  if (id === 'squeal') {
    for (let i = 0; i < x.length; i++) {
      const t = i / RATE;
      // whole cycles in two seconds, so that it loops
      const p = TAU * 780 * t + 0.7 * Math.sin(TAU * 13 * t);
      x[i] = (Math.sin(p) + 0.5 * Math.sin(2 * p) + 0.28 * Math.sin(3 * p) + 0.16 * Math.sin(5 * p)) * 0.1 * (0.85 + 0.15 * Math.sin(TAU * 27 * t));
    }
    return x.slice(0, n);
  }
  const g = { dirt: [420, 0.55, 1900, 0.16, 60], gravel: [900, 0.3, 4200, 0.3, 220], road: [330, 0.7, 2200, 0.09, 12] }[id];
  noise(x, r, 0, sec, g[0], g[0], 0.4, g[1] * 0.5, 0.0001, 0, 'lp');
  noise(x, r, 0, sec, g[2], g[2], 0.5, g[3], 0.0001, 0);
  for (let k = 0; k < g[4] * sec; k++) noise(x, r, r() * (sec - 0.02), 0.004 + r() * 0.01, g[2] * (0.6 + r() * 1.6), g[2], 0.9, g[3] * 2.4 * r() * r(), 0.0003, 4);
  // melt the tail into the head
  const y = x.slice(0, n);
  for (let i = 0; i < pad; i++) {
    const t = i / pad;
    y[i] = x[i] * Math.sin((t * Math.PI) / 2) + x[n + i] * Math.cos((t * Math.PI) / 2);
  }
  return y;
}

/** Families that also exist as recordings: made last, and not at all once the recordings are in. */
const RECORDED = new Set<Family>(['click', 'land', 'body', 'metal', 'chain', 'punch', 'whoosh', 'slam', 'horn', 'cheer']);

/** Makes every take, a few milliseconds at a time so that the page never stalls. */
export async function makeAll(give: (fam: Family, data: Float32Array) => void, texture: (id: Texture, data: Float32Array) => void, breathe: () => Promise<void>, recorded: () => boolean = () => false) {
  let t = performance.now();
  const rest = async () => {
    if (performance.now() - t < 6) return;
    await breathe();
    t = performance.now();
  };
  for (const id of ['road', 'dirt', 'gravel', 'squeal'] as const) {
    if (recorded()) break;
    texture(id, makeTexture(id));
    await rest();
  }
  const order = [...MAKERS.filter((m) => !RECORDED.has(m[0])), ...MAKERS.filter((m) => RECORDED.has(m[0]))];
  for (const [fam, n, level, make] of order) {
    for (let i = 0; i < n && !(RECORDED.has(fam) && recorded()); i++) {
      give(fam, fit(make(random(fam.length * 131 + fam.charCodeAt(0) * 17 + fam.charCodeAt(fam.length - 1) + i * 7919), i), level));
      await rest();
    }
  }
}

/** Impulse response of a place. closed = between trees: short, dense, dark; otherwise open ground, or canyon walls with echoes. */
export function makeSpace(kind: 'closed' | 'open' | 'canyon'): [Float32Array, Float32Array] {
  const [sec, t60, hits, first, last, lp0, lp1, tail] = {
    closed: [0.85, 0.75, 95, 0.006, 0.16, 7500, 1800, 0.5],
    open: [1.3, 1.5, 9, 0.11, 0.62, 4200, 1300, 0.16],
    canyon: [2.3, 2.4, 22, 0.13, 1.1, 5200, 1500, 0.32],
  }[kind];
  return [0, 1].map((ch) => {
    const r = random(kind.length * 31 + ch * 977 + 5);
    const x = buf(sec);
    const n = x.length;
    let lp = 0, lp2 = 0;
    for (let i = 0; i < n; i++) {
      const t = i / RATE;
      const build = Math.min(1, t / (first * 3));
      const c = 1 - Math.exp((-TAU * (lp1 + (lp0 - lp1) * Math.exp(-t * 5))) / RATE);
      lp += ((r() * 2 - 1) - lp) * c;
      lp2 += (lp - lp2) * c;
      x[i] = lp2 * Math.exp((-6.91 * t) / t60) * build * tail * Math.min(1, (n - i) / 2000);
    }
    // trunks (or rock faces) that answer one by one
    for (let k = 0; k < hits; k++) {
      const at = first + (last - first) * Math.pow(r(), 1.3);
      const g = (r() < 0.5 ? -1 : 1) * (0.35 + 0.65 * r()) * Math.exp((-6.91 * at) / t60) * (kind === 'closed' ? 0.32 : 0.8);
      const m = Math.round((kind === 'closed' ? 0.0012 : 0.007) * RATE);
      const i0 = Math.round(at * RATE);
      let l = 0;
      for (let i = 0; i < m * 4 && i0 + i < n; i++) {
        l += ((r() * 2 - 1) - l) * 0.45;
        x[i0 + i] += l * g * Math.exp(-i / m);
      }
    }
    // same energy whatever the shape, so that the send level means something
    let e = 0;
    for (let i = 0; i < n; i++) e += x[i] * x[i];
    const g = 1 / Math.sqrt(e + 1e-9);
    for (let i = 0; i < n; i++) x[i] *= g;
    return x;
  }) as [Float32Array, Float32Array];
}
