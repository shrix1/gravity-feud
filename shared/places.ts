/** Where landmarks and crowds stand beside a course, which of it is solid, and where plants have to make room for it. */
import { DS, resolveAt } from './line.ts';
import { clamp, hash2, lerp } from './math.ts';
import type { PlaceKind } from './trackdef.ts';
import type { World } from './world.ts';

/** metres along its front, metres deep, what is solid (0 nothing, 1 the walls all round, 2 the four corners), and how much larger than drawn it is built */
const PLANS: Record<PlaceKind, [number, number, 0 | 1 | 2, number]> = {
  logs: [4.6, 5.4, 1, 1.15],
  timber: [5, 2.6, 1, 1.15],
  shed: [9, 5, 2, 1.25],
  cabin: [6.2, 5, 1, 1.3],
  lookout: [4.6, 4.6, 2, 1.45],
  spar: [1.4, 1.4, 1, 1.3],
  mill: [9, 7, 1, 1.35],
  headframe: [4.6, 8.4, 2, 1.3],
  tank: [3.6, 3.6, 2, 1.35],
  windpump: [2.6, 2.6, 2, 1.35],
  front: [6, 5.5, 1, 1.3],
  camp: [15, 9, 0, 1.2],
  hut: [7.6, 6, 1, 1.3],
  hay: [9, 3, 1, 1.1],
  barrier: [15, 2.4, 1, 1.2],
  station: [3, 3, 2, 1.3],
  chalet: [8.6, 7.4, 1, 1.3],
  chapel: [5.6, 10, 1, 1.35],
};
/** a rider at 80 km/h has two seconds for it: everything is a third larger than life */
export const SCALE = Object.fromEntries(Object.entries(PLANS).map(([k, q]) => [k, q[3]])) as Record<PlaceKind, number>;
export const SIZE = Object.fromEntries(Object.entries(PLANS).map(([k, q]) => [k, [q[0] * q[3], q[1] * q[3], q[2]]])) as Record<PlaceKind, [number, number, 0 | 1 | 2]>;

export interface Spot {
  k: PlaceKind;
  /** middle of its footprint, and where its front looks to */
  x: number;
  z: number;
  yaw: number;
  /** lowest and highest ground under it */
  lo: number;
  hi: number;
  s: number;
  side: 1 | -1;
  sign: string;
  seed: number;
}
export interface Gathering {
  s0: number;
  s1: number;
  side: 1 | -1;
  n: number;
  room: number;
  stand: boolean;
}

/** One straw bale, or one stack of tyres, in a row outside a fast bend. */
export interface Pad {
  x: number;
  z: number;
  yaw: number;
  /** which row it belongs to */
  row: number;
}

/** corner points of a footprint, `grow` metres larger all round */
export function corners(p: { k: PlaceKind; x: number; z: number; yaw: number }, grow = 0): [number, number][] {
  const [w, d] = SIZE[p.k];
  const c = Math.cos(p.yaw);
  const s = Math.sin(p.yaw);
  return ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([a, b]) => {
    const u = a * (w / 2 + grow);
    const v = b * (d / 2 + grow);
    return [p.x + c * u + s * v, p.z - s * u + c * v];
  });
}

/** Call after the features of the course have shaped the ground, before anything grows. */
export function placeAll(w: World, segStart: number[]) {
  const L = w.lines[0];
  for (const [i, p] of (w.def.places ?? []).entries()) {
    const s = resolveAt(w.def, segStart, p.at);
    const j = clamp(Math.round(s / DS), 0, L.n - 1);
    const [wide, deep, hard] = SIZE[p.k];
    const turn = ((p.turn ?? 0) * Math.PI) / 180;
    const yaw = L.yaw[j] - p.side * (Math.PI / 2 + turn);
    const reach = Math.abs(Math.cos(turn)) * (deep / 2) + Math.abs(Math.sin(turn)) * (wide / 2);
    const d = p.side * (L.w[j] / 2 + p.room + reach);
    const spot: Spot = { k: p.k, x: L.x[j] + Math.cos(L.yaw[j]) * d, z: L.z[j] - Math.sin(L.yaw[j]) * d, yaw, lo: 1e9, hi: -1e9, s, side: p.side, sign: p.sign ?? '', seed: w.def.seed + i * 31 };
    const [a, b, , e] = corners(spot);
    for (let u = 0; u <= 6; u++)
      for (let v = 0; v <= 6; v++) {
        const h = w.hf.h(a[0] + ((b[0] - a[0]) * u + (e[0] - a[0]) * v) / 6, a[1] + ((b[1] - a[1]) * u + (e[1] - a[1]) * v) / 6);
        spot.lo = Math.min(spot.lo, h);
        spot.hi = Math.max(spot.hi, h);
      }
    w.spots.push(spot);
    if (!hard) continue;
    const at = corners(spot, -0.35);
    for (let k = 0; k < 4; k++) {
      const p0 = at[k];
      const p1 = at[(k + 1) % 4];
      const n = hard === 2 ? 1 : Math.ceil(Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) / 0.8);
      for (let q = 0; q < n; q++) {
        const x = lerp(p0[0], p1[0], q / n);
        const z = lerp(p0[1], p1[1], q / n);
        w.solids.push({ kind: 'cyl', x, y: w.hf.h(x, z), z, r: 0.35, h: 3 + spot.hi - spot.lo, mat: 'wood' });
      }
    }
  }
  for (const c of w.def.crowds ?? []) {
    const s0 = resolveAt(w.def, segStart, c.at);
    w.crowds.push({ s0, s1: s0 + c.len, side: c.side, n: c.n, room: c.room ?? 3.6, stand: !!c.stand });
  }
  padding(w);
  // two or three people wherever there would be nobody for a long time
  const busy = [58, w.finishS - 165, ...w.crowds.flatMap((c) => [c.s0, c.s1]), ...w.spots.map((p) => p.s), ...w.checkpoints].sort((a, b) => a - b);
  for (let i = 1; i < busy.length; i++) {
    const gap = busy[i] - busy[i - 1];
    const n = Math.ceil(gap / 130) - 1;
    for (let k = 1; k <= n; k++) w.crowds.push({ s0: busy[i - 1] + (gap * k) / (n + 1), s1: busy[i - 1] + (gap * k) / (n + 1) + 5, side: hash2(i, k, w.def.seed) < 0.5 ? 1 : -1, n: 3 + Math.floor(hash2(i, k, w.def.seed + 1) * 4), room: 2.6, stand: false });
  }
}

/** Straw or tyres where speed carries people off a bend: behind the ground that is kept open for them, in front of the first trees. */
function padding(w: World) {
  const L = w.lines[0];
  const clear = (x: number, z: number, r: number) => {
    for (const M of w.lines) {
      for (let i = 0; i < M.n; i += 3) if (Math.abs(M.x[i] - x) < 30 && Math.hypot(M.x[i] - x, M.z[i] - z) < M.w[i] / 2 + r) return false;
    }
    if (w.spots.some((p) => Math.hypot(p.x - x, p.z - z) < Math.max(...SIZE[p.k].slice(0, 2)) / 2 + 2.5)) return false;
    return !w.hazards.some((h) => h.path.some((q) => Math.hypot(q.x - x, q.z - z) < h.r + 2));
  };
  let row = 0;
  for (let i = 160; i < L.n - 420; i++) {
    const k = Math.abs(L.curv[i]);
    // wide bends taken at speed; the tight ones have walls of earth
    if (k < 0.011 || k > 0.0265 || L.v[i] < 14 || k < Math.abs(L.curv[i - 1]) || k <= Math.abs(L.curv[i + 24])) continue;
    const side = -Math.sign(L.curv[i]);
    const pads: Pad[] = [];
    for (let s = i * DS - 5; s < i * DS + 6; s += 1.06) {
      const j = Math.round(s / DS);
      if ((side > 0 ? L.edgeL[j] : L.edgeR[j]) !== 0 || w.crowds.some((c) => c.side === side && s > c.s0 - 3 && s < c.s1 + 3)) break;
      // not behind the crest of a banked bend, where nobody would see it
      const room = Math.max(3, Math.min(7.5, k * 190) + 0.8);
      let x = 0;
      let z = 0;
      let crest = -1e9;
      let ok = false;
      for (let q = 1; q < room + 4 && !ok; q += 0.5) {
        const d = side * (L.w[j] / 2 + q);
        x = L.x[j] + Math.cos(L.yaw[j]) * d;
        z = L.z[j] - Math.sin(L.yaw[j]) * d;
        const h = w.hf.h(x, z);
        crest = Math.max(crest, h);
        ok = q >= room && h > crest - 0.3;
      }
      if (!ok) continue;
      const e = 0.5;
      if (!clear(x, z, 2.9) || Math.hypot(w.hf.h(x + e, z) - w.hf.h(x - e, z), w.hf.h(x, z + e) - w.hf.h(x, z - e)) > 0.75) continue;
      pads.push({ x, z, yaw: L.yaw[j], row });
    }
    i += 60;
    if (pads.length < 6) continue;
    row++;
    for (const q of pads) {
      w.pads.push(q);
      w.solids.push({ kind: 'cyl', x: q.x, y: w.hf.h(q.x, q.z), z: q.z, r: 0.4, h: 0.85, mat: 'wood' });
    }
  }
}

/**
 * Plants keep clear of it: `free` gets a 2 where neither trees and boulders nor bushes stand, `bare` marks ground on which nothing at all
 * grows. From the trail a lane stays open too, or nobody would see it before it is over.
 */
export function clearings(w: World, free: Uint8Array): Uint8Array {
  const { nx1, nz1, hf } = w;
  const bare = new Uint8Array(nx1 * nz1);
  const L = w.lines[0];
  const fill = (q: [number, number][], m: Uint8Array, v = 1) => {
    const x0 = Math.max(0, Math.floor(Math.min(...q.map((p) => p[0])) - hf.x0));
    const x1 = Math.min(nx1 - 1, Math.ceil(Math.max(...q.map((p) => p[0])) - hf.x0));
    const z0 = Math.max(0, Math.floor(Math.min(...q.map((p) => p[1])) - hf.z0));
    const z1 = Math.min(nz1 - 1, Math.ceil(Math.max(...q.map((p) => p[1])) - hf.z0));
    for (let j = z0; j <= z1; j++)
      for (let i = x0; i <= x1; i++) {
        let left = 0;
        for (let k = 0; k < q.length; k++) {
          const a = q[k];
          const b = q[(k + 1) % q.length];
          left += Math.sign((b[0] - a[0]) * (j + hf.z0 - a[1]) - (b[1] - a[1]) * (i + hf.x0 - a[0]));
        }
        if (Math.abs(left) === q.length) m[j * nx1 + i] = v;
      }
  };
  const on = (s: number, d: number): [number, number] => {
    const i = clamp(Math.round(s / DS), 0, L.n - 1);
    return [L.x[i] + Math.cos(L.yaw[i]) * d, L.z[i] - Math.sin(L.yaw[i]) * d];
  };
  for (const p of w.spots) {
    fill(corners(p, 0.4), bare);
    fill(corners(p, 3.2), free, 2);
    for (const back of [75, 45, 20]) {
      const [x, z] = on(p.s - back, 0);
      const l = Math.hypot(p.x - x, p.z - z) || 1;
      const nx = (p.z - z) / l;
      const nz = -(p.x - x) / l;
      const r = SIZE[p.k][0] / 2 + 1.5;
      fill([[x + nx * 3, z + nz * 3], [x - nx * 3, z - nz * 3], [p.x - nx * r, p.z - nz * r], [p.x + nx * r, p.z + nz * r]], free, 2);
    }
  }
  for (const p of w.pads) {
    const c = Math.cos(p.yaw);
    const s = Math.sin(p.yaw);
    fill([[-1.4, -1], [1.4, -1], [1.4, 1], [-1.4, 1]].map(([a, q]): [number, number] => [p.x + c * a + s * q, p.z - s * a + c * q]), free, 2);
  }
  for (const c of w.crowds) {
    if (c.n < 12) continue;
    for (let s = c.s0 - 26; s < c.s1 + 3; s += 3) {
      const hw = L.w[clamp(Math.round(s / DS), 0, L.n - 1)] / 2;
      fill([on(s, c.side * (hw + 1)), on(s + 4, c.side * (hw + 1)), on(s + 4, c.side * (hw + c.room + 5)), on(s, c.side * (hw + c.room + 5))], free, 2);
    }
  }
  return bare;
}
