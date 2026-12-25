/** Trail lines: the main way down and its alternatives, as evenly spaced samples plus shaped features. */
import { clamp, clamp01, DEG, lerp, smootherstep, smoothstep } from './math.ts';
import type { AltLine, Feature, FeatureSide, Seg, TrackDef, ZoneId } from './trackdef.ts';
import { Surf } from './types.ts';

export const DS = 0.5;
export const G = 9.81;

export const ZONES: ZoneId[] = ['meadow', 'forest', 'oldgrowth', 'burn', 'cliff', 'ravine', 'arena', 'canyon', 'ridge', 'scree', 'village', 'orchard'];

/** A feature that changes the ground, in absolute trail distance. */
export interface Shape {
  k: 'table' | 'gap' | 'kick' | 'rollers' | 'creek';
  s0: number;
  s1: number;
  h: number;
  up: number;
  top: number;
  down: number;
  depth: number;
  lip: number;
  side: FeatureSide;
  /** ground heights relative to the trail base line at the knuckle, so landings follow falling ground */
  n: number;
}

export interface Placed {
  f: Feature;
  s: number;
}

export interface Line {
  id: number;
  name: string;
  n: number;
  length: number;
  /** main-line distance at both ends (0 and length for the main line itself) */
  from: number;
  to: number;
  appeal: number;
  x: Float32Array;
  z: Float32Array;
  yaw: Float32Array;
  curv: Float32Array;
  h: Float32Array;
  w: Float32Array;
  rough: Float32Array;
  gully: Float32Array;
  berm: Float32Array;
  edgeL: Float32Array;
  edgeR: Float32Array;
  surf: Uint8Array;
  zone: Uint8Array;
  shapes: Shape[];
  feats: Placed[];
  /** what a fast rider's speed is about here; used for jump design, AI and the race clock */
  v: Float32Array;
}

const boxFilter = (a: Float32Array, r: number, times = 2) => {
  let src = a;
  const n = a.length;
  for (let t = 0; t < times; t++) {
    const out = new Float32Array(n);
    let s = 0;
    for (let i = -r; i <= r; i++) s += src[clamp(i, 0, n - 1)];
    for (let i = 0; i < n; i++) {
      out[i] = s / (2 * r + 1);
      s += src[Math.min(n - 1, i + r + 1)] - src[Math.max(0, i - r)];
    }
    src = out;
  }
  return src;
};

function blank(id: number, name: string, n: number): Line {
  const f = () => new Float32Array(n);
  return {
    id,
    name,
    n,
    length: (n - 1) * DS,
    from: 0,
    to: (n - 1) * DS,
    appeal: 1,
    x: f(),
    z: f(),
    yaw: f(),
    curv: f(),
    h: f(),
    w: f(),
    rough: f(),
    gully: f(),
    berm: f(),
    edgeL: f(),
    edgeR: f(),
    surf: new Uint8Array(n),
    zone: new Uint8Array(n),
    shapes: [],
    feats: [],
    v: f(),
  };
}

/** Speed a good rider carries, from gradient, drag, corners and braking distance. */
export function speedProfile(L: Line, grade: Float32Array, v0: number, vEnd = 60) {
  const m = 92;
  const v = L.v;
  let cur = v0;
  for (let i = 0; i < L.n; i++) {
    const k = Math.abs(L.curv[i]);
    const bank = L.berm[i] * clamp(k * 30, 0, 1);
    const grip = 9.2 + 13 * bank;
    const vc = k > 1e-4 ? Math.sqrt(grip / k) : 60;
    const drive = Math.min(285, 1250 / Math.max(3, cur)) + 95;
    const a = (m * G * Math.sin(Math.atan(grade[i])) + drive - 26 - 20 * L.rough[i] - 0.27 * cur * cur) / m;
    cur = Math.sqrt(Math.max(9, cur * cur + 2 * a * DS));
    cur = Math.min(cur, vc);
    v[i] = cur;
  }
  let lim = vEnd;
  for (let i = L.n - 1; i >= 0; i--) {
    lim = Math.min(v[i], Math.sqrt(lim * lim + 2 * 6.5 * DS));
    v[i] = lim;
  }
}

const gradeOf = (h: Float32Array) => {
  const n = h.length;
  const g = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = Math.max(0, i - 1);
    const q = Math.min(n - 1, i + 1);
    g[i] = -(h[q] - h[p]) / ((q - p) * DS);
  }
  return g;
};

function useRidden(L: Line, ridden?: number[]) {
  if (!ridden?.length) return;
  for (let i = 0; i < L.n; i++) {
    const u = clamp((i * DS) / 10, 0, ridden.length - 1.001);
    const k = u | 0;
    L.v[i] = lerp(ridden[k], ridden[k + 1] ?? ridden[k], u - k);
  }
}

/** What a full bunny hop adds at a lip, m/s upwards. Kept next to the jump design because landings are built for it. */
export const HOP_AT_LIP = 2.0;

/** Fly from (0, y0) with speed v at angle ang over the bare trail; returns where the arc meets it and how steeply. */
function arc(h: Float32Array, i0: number, y0: number, v: number, ang: number, hop: number) {
  const vx = v * Math.cos(ang);
  let vy = v * Math.sin(ang) + hop;
  let y = y0;
  let x = 0;
  for (let t = 0; t < 6; t += 0.01) {
    x += vx * 0.01;
    vy -= G * 0.01;
    y += vy * 0.01;
    const u = Math.min(h.length - 1.001, i0 + x / DS);
    const j = u | 0;
    if (vy < 0 && y <= h[j] + (h[j + 1] - h[j]) * (u - j)) break;
  }
  return { x, slope: vy / vx };
}

/** How far a landing slope has fallen, 0..1: it steepens over the first fifth, holds, and eases out over the last quarter. */
const LAND_AREA = 0.775;
function landFall(t: number) {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const a = 0.2;
  const b = 0.75;
  const q = t < a ? (t * t) / (2 * a) : t < b ? a / 2 + (t - a) : a / 2 + (b - a) + ((1 - b) / 2) * (1 - ((1 - t) / (1 - b)) ** 2);
  return q / LAND_AREA;
}

/**
 * Jumps are shaped for the speed people really arrive with. Two arcs are flown over the bare trail, one straight off the lip
 * and one with a full hop; between their landing points the ground is made to fall away so that both come down smoothly.
 * Returns how far the ground has been lowered at every sample.
 */
function shapeJumps(L: Line, h0: Float32Array, v0: number, ridden?: number[]): Float32Array {
  const n = L.n;
  let fall = new Float32Array(n);
  const jumps = L.feats.filter((p) => p.f.k === 'table' || p.f.k === 'gap' || p.f.k === 'kick').sort((a, b) => a.s - b.s);
  for (let pass = 0; pass < 2; pass++) {
    const h = new Float32Array(n);
    for (let i = 0; i < n; i++) h[i] = h0[i] - fall[i];
    speedProfile(L, gradeOf(h), v0);
    useRidden(L, ridden);
    L.shapes.length = 0;
    fall = new Float32Array(n);
    h.set(h0);
    for (const p of jumps) {
      const f = p.f as Extract<Feature, { k: 'table' | 'gap' | 'kick' }>;
      const lip = f.lip ?? 1.75;
      const sl = p.s + f.up;
      const i0 = Math.min(n - 3, Math.round(sl / DS));
      const g0 = -(h[Math.min(n - 1, i0 + 4)] - h[Math.max(0, i0 - 8)]) / ((Math.min(n - 1, i0 + 4) - Math.max(0, i0 - 8)) * DS);
      const v = Math.max(9, L.v[i0]);
      const ang = Math.atan((f.h * lip) / f.up - g0);
      // Lowering the ground makes everybody fly further, so arcs and landing are worked out in turns until they agree.
      let A = arc(h, i0, h[i0] + f.h, v * 0.92, ang, 0.2);
      let B = arc(h, i0, h[i0] + f.h, v * 1.08, ang, HOP_AT_LIP);
      const low = h.slice();
      let from = 0;
      let span = 1;
      let extra = 0;
      for (let k = 0; k < 6; k++) {
        from = A.x * 0.9 - 3;
        span = (B.x - from) * 1.35 + 6;
        const iB = Math.min(n - 3, Math.round((sl + B.x) / DS));
        const here = -(h[Math.min(n - 1, iB + 5)] - h[Math.max(0, iB - 5)]) / (10 * DS);
        const peak = clamp(clamp(-B.slope - 0.2, 0, 0.56) - here, 0, 0.36);
        extra = Math.min(7, peak * span * LAND_AREA);
        for (let i = i0; i < n; i++) low[i] = h[i] - extra * landFall((i * DS - sl - from) / span);
        A = arc(low, i0, h[i0] + f.h, v * 0.92, ang, 0.2);
        B = arc(low, i0, h[i0] + f.h, v * 1.08, ang, HOP_AT_LIP);
      }
      const side = f.side ?? 'all';
      if (f.k !== 'kick') {
        const top = Math.max(2.5, A.x * 0.8 - 1);
        L.shapes.push({ k: f.k, s0: p.s, s1: sl + top + Math.max(8, A.x * 0.45), h: f.h, up: f.up, top, down: Math.max(8, A.x * 0.45), depth: f.k === 'gap' ? f.depth : 0, lip, side, n: 0 });
      } else L.shapes.push({ k: 'kick', s0: p.s, s1: sl + 1.5, h: f.h, up: f.up, top: 0, down: 1.2, depth: 0, lip, side, n: 0 });
      if (extra > 0.1)
        for (let i = i0; i < n; i++) {
          const q = extra * landFall((i * DS - sl - from) / span);
          fall[i] += q;
          h[i] -= q;
        }
    }
  }
  for (const p of L.feats) {
    const f = p.f;
    if (f.k === 'rollers') L.shapes.push({ k: 'rollers', s0: p.s, s1: p.s + f.n * f.gap, h: f.h, up: f.gap, top: 0, down: 0, depth: 0, lip: 1, side: 'all', n: f.n });
    else if (f.k === 'creek') L.shapes.push({ k: 'creek', s0: p.s - f.w * 0.9, s1: p.s + f.w * 0.9, h: 0, up: f.w, top: 0, down: 0, depth: f.depth, lip: 1, side: 'all', n: 0 });
  }
  L.shapes.sort((a, b) => a.s0 - b.s0);
  return fall;
}

export function buildMain(def: TrackDef): { line: Line; segStart: number[] } {
  const segStart: number[] = [];
  let total = 0;
  const lens = def.segs.map((s) => (s.turn !== undefined ? Math.abs(s.turn) * DEG * (s.r ?? 30) : (s.len ?? 10)));
  for (const l of lens) {
    segStart.push(total);
    total += l;
  }
  const n = Math.floor(total / DS) + 1;
  const L = blank(0, 'main', n);
  const g = new Float32Array(n);
  const drop = new Float32Array(n);
  let si = 0;
  for (let i = 0; i < n; i++) {
    const s = i * DS;
    while (si < def.segs.length - 1 && s >= segStart[si + 1]) si++;
    const q = def.segs[si];
    L.curv[i] = q.turn !== undefined ? Math.sign(q.turn) / (q.r ?? 30) : 0;
    g[i] = q.g / 100;
    L.w[i] = q.w;
    L.berm[i] = q.berm ?? 1;
    L.rough[i] = q.rough ?? 0.15;
    L.gully[i] = q.gully ?? 0;
    L.edgeL[i] = q.edge?.l ?? 0;
    L.edgeR[i] = q.edge?.r ?? 0;
    L.surf[i] = q.surf ?? Surf.DIRT;
    L.zone[i] = Math.max(0, ZONES.indexOf(q.zone ?? 'forest'));
  }
  def.segs.forEach((q, k) => {
    for (const f of q.f ?? []) L.feats.push({ f, s: segStart[k] + f.at });
  });
  L.curv = boxFilter(L.curv, Math.round(4 / DS));
  const gs = boxFilter(g, Math.round(9 / DS));
  L.w = boxFilter(L.w, Math.round(7 / DS));
  L.berm = boxFilter(L.berm, Math.round(4 / DS));
  L.rough = boxFilter(L.rough, Math.round(5 / DS));
  L.gully = boxFilter(L.gully, Math.round(9 / DS));
  L.edgeL = boxFilter(L.edgeL, Math.round(9 / DS));
  L.edgeR = boxFilter(L.edgeR, Math.round(9 / DS));
  for (const p of L.feats)
    if (p.f.k === 'drop') {
      const run = p.f.run ?? Math.max(5, p.f.h * 3.2);
      const cut = Math.min(0.9, 0.35 + p.f.h * 0.06);
      for (let i = 0; i < n; i++) {
        const u = i * DS - p.s;
        if (u <= 0) continue;
        const ledge = clamp01(u / 0.75) * cut;
        const t = clamp01((u - 0.75) / run);
        drop[i] += p.f.h * (ledge + (1 - cut) * (1 - (1 - t) * (1 - t)));
      }
    }
  let yaw = 0;
  let x = 0;
  let z = 0;
  let y = 0;
  for (let i = 0; i < n; i++) {
    L.x[i] = x;
    L.z[i] = z;
    L.yaw[i] = yaw;
    L.h[i] = y - drop[i];
    yaw += L.curv[i] * DS;
    x += Math.sin(yaw) * DS;
    z += Math.cos(yaw) * DS;
    y -= gs[i] * DS;
  }
  const fall = shapeJumps(L, L.h.slice(), 4, def.speeds?.[0]);
  for (let i = 0; i < n; i++) L.h[i] -= fall[i];
  const lift = def.baseHeight - L.h[n - 1];
  for (let i = 0; i < n; i++) L.h[i] += lift;
  speedProfile(L, gradeOf(L.h), 4);
  useRidden(L, def.speeds?.[0]);
  return { line: L, segStart };
}

/** 'name+12' → metres along the main line */
export function resolveAt(def: TrackDef, segStart: number[], v: number | string): number {
  if (typeof v === 'number') return v;
  const m = /^(.*?)([+-]\d+(?:\.\d+)?)?$/.exec(v)!;
  const i = def.segs.findIndex((q) => q.name === m[1]);
  if (i < 0) throw new Error(`no segment called ${m[1]}`);
  return segStart[i] + Number(m[2] ?? 0);
}

/** Rounds off every bend tighter than `R` metres, in place; the ends keep their position and direction. */
function relax(path: [number, number][], R: number) {
  // even spacing first, or the bends could not be compared
  const cum = [0];
  for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]));
  const len = cum[cum.length - 1];
  const n = Math.max(12, Math.round(len));
  const q: [number, number][] = [];
  let j = 0;
  for (let i = 0; i <= n; i++) {
    const s = (len * i) / n;
    while (j < cum.length - 2 && cum[j + 1] < s) j++;
    const t = (s - cum[j]) / Math.max(1e-6, cum[j + 1] - cum[j]);
    q.push([lerp(path[j][0], path[j + 1][0], t), lerp(path[j][1], path[j + 1][1], t)]);
  }
  const span = 3;
  for (let round = 0; round < 900; round++) {
    const move = new Float32Array(q.length);
    let worst = 0;
    for (let i = span; i < q.length - span; i++) {
      const [a, b, c] = [q[i - span], q[i], q[i + span]];
      const u = [b[0] - a[0], b[1] - a[1]];
      const v = [c[0] - b[0], c[1] - b[1]];
      const turn = Math.abs(Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1]));
      const r = Math.hypot(u[0], u[1]) / Math.max(1e-6, turn);
      if (r > R) continue;
      worst = Math.max(worst, R / r);
      for (let k = -4; k <= 4; k++) if (i + k > 2 && i + k < q.length - 3) move[i + k] = 1;
    }
    if (worst === 0) break;
    const old = q.map((p) => [p[0], p[1]]);
    for (let i = 3; i < q.length - 3; i++)
      if (move[i]) {
        q[i][0] += 0.5 * ((old[i - 1][0] + old[i + 1][0]) / 2 - old[i][0]);
        q[i][1] += 0.5 * ((old[i - 1][1] + old[i + 1][1]) / 2 - old[i][1]);
      }
  }
  path.length = 0;
  path.push(...q);
}

/**
 * Where a shortcut crosses the main trail between fork and merge, the ground is the main trail's (see carve): the shortcut has to be
 * at that height there, or its bank stands across it like a wall. What is missing is spread over the way up to it and on from it.
 */
function level(L: Line, M: Line, ia: number, ib: number) {
  const plan = L.h.slice();
  /** how far the main trail and its shoulders are above the plan here, NaN beside them */
  const above = (i: number) => {
    let b = ia;
    let bd = 1e12;
    for (let k = ia; k <= ib; k++) {
      const d2 = (M.x[k] - L.x[i]) ** 2 + (M.z[k] - L.z[i]) ** 2;
      if (d2 < bd) {
        bd = d2;
        b = k;
      }
    }
    const d = (L.x[i] - M.x[b]) * Math.cos(M.yaw[b]) - (L.z[i] - M.z[b]) * Math.sin(M.yaw[b]);
    return Math.abs(d) < M.w[b] / 2 + 5.5 ? lineHeight(M, b * DS, d) - plan[i] : NaN;
  };
  let last = 0;
  let end = L.n - 1;
  while (last < end && !Number.isNaN(above(last))) last++;
  while (last < end && !Number.isNaN(above(end))) end--;
  /** stretches of its own, from one crossing to the next */
  const own: [number, number][] = [];
  for (let i = last + 1, was = 0; i <= end; i++) {
    const off = i === end ? 0 : above(i);
    if (Number.isNaN(off)) continue;
    for (let k = last + 1; k <= i; k++) L.h[k] += lerp(was, off, (k - last) / (i - last));
    if (i - last > 4) own.push([last, i]);
    last = i;
    was = off;
  }
  // The trail lies flat across a steep slope. Without a bend in between, a bike that comes down meets it like a wall
  const was = L.h.slice();
  own.forEach(([a, b], n) => {
    const wide = Math.min(EASE / DS, (b - a) * 0.45);
    // the first starts at the fork and the last ends at the merge: those ends have the main trail's gradient already
    const ends: [number, 1 | -1][] = [...(n > 0 ? [[a, 1] as [number, 1]] : []), ...(n < own.length - 1 ? [[b, -1] as [number, -1]] : [])];
    for (const [e, way] of ends) {
      const slope = was[e] - was[Math.max(0, e - way)];
      for (let k = 1; k < wide; k++) L.h[e + k * way] = lerp(was[e] + slope * k, L.h[e + k * way], smoothstep(0, 1, k / wide));
    }
  });
}
/** metres over which a shortcut turns into the slope of a trail it crosses, and out of it again */
const EASE = 16;

export function buildAlt(id: number, a: AltLine, M: Line, from: number, to: number, ridden?: number[]): Line {
  const ia = Math.round(from / DS);
  const ib = Math.round(to / DS);
  const ax = M.x[ia];
  const az = M.z[ia];
  const bx = M.x[ib];
  const bz = M.z[ib];
  const cx = bx - ax;
  const cz = bz - az;
  const cl = Math.hypot(cx, cz) || 1;
  // left of the chord direction (forward (sin,cos) => left is (cos,-sin))
  const lx = cz / cl;
  const lz = -cx / cl;
  const P: [number, number][] = [];
  const lead = Math.min(16, cl * 0.12);
  P.push([ax - Math.sin(M.yaw[ia]) * lead, az - Math.cos(M.yaw[ia]) * lead]);
  P.push([ax, az]);
  P.push([ax + Math.sin(M.yaw[ia]) * lead, az + Math.cos(M.yaw[ia]) * lead]);
  for (const p of a.pts) P.push([ax + cx * p.t + lx * p.off, az + cz * p.t + lz * p.off]);
  P.push([bx - Math.sin(M.yaw[ib]) * lead, bz - Math.cos(M.yaw[ib]) * lead]);
  P.push([bx, bz]);
  P.push([bx + Math.sin(M.yaw[ib]) * lead, bz + Math.cos(M.yaw[ib]) * lead]);
  // centripetal Catmull-Rom, dense, then resample evenly
  const dense: [number, number][] = [];
  for (let k = 1; k < P.length - 2; k++) {
    const [p0, p1, p2, p3] = [P[k - 1], P[k], P[k + 1], P[k + 2]];
    const d = (u: [number, number], v: [number, number]) => Math.max(1e-3, Math.sqrt(Math.hypot(u[0] - v[0], u[1] - v[1])));
    const t0 = 0;
    const t1 = t0 + d(p0, p1);
    const t2 = t1 + d(p1, p2);
    const t3 = t2 + d(p2, p3);
    for (let q = 0; q < 40; q++) {
      const t = lerp(t1, t2, q / 40);
      const c = [0, 1].map((e) => {
        const a1 = ((t1 - t) * p0[e] + (t - t0) * p1[e]) / (t1 - t0);
        const a2 = ((t2 - t) * p1[e] + (t - t1) * p2[e]) / (t2 - t1);
        const a3 = ((t3 - t) * p2[e] + (t - t2) * p3[e]) / (t3 - t2);
        const b1 = ((t2 - t) * a1 + (t - t0) * a2) / (t2 - t0);
        const b2 = ((t3 - t) * a2 + (t - t1) * a3) / (t3 - t1);
        return ((t2 - t) * b1 + (t - t1) * b2) / (t2 - t1);
      });
      dense.push([c[0], c[1]]);
    }
  }
  dense.push(P[P.length - 2]);
  relax(dense, 15);
  let len = 0;
  const cum = [0];
  for (let i = 1; i < dense.length; i++) {
    len += Math.hypot(dense[i][0] - dense[i - 1][0], dense[i][1] - dense[i - 1][1]);
    cum.push(len);
  }
  const n = Math.floor(len / DS) + 1;
  const L = blank(id, a.name, n);
  L.from = from;
  L.to = to;
  L.appeal = a.appeal;
  let j = 0;
  for (let i = 0; i < n; i++) {
    const s = Math.min(len, i * DS);
    while (j < cum.length - 2 && cum[j + 1] < s) j++;
    const t = (s - cum[j]) / Math.max(1e-6, cum[j + 1] - cum[j]);
    L.x[i] = lerp(dense[j][0], dense[j + 1][0], t);
    L.z[i] = lerp(dense[j][1], dense[j + 1][1], t);
  }
  for (let i = 0; i < n; i++) {
    const p = Math.max(0, i - 1);
    const q = Math.min(n - 1, i + 1);
    L.yaw[i] = Math.atan2(L.x[q] - L.x[p], L.z[q] - L.z[p]);
    if (i > 0) {
      while (L.yaw[i] - L.yaw[i - 1] > Math.PI) L.yaw[i] -= 2 * Math.PI;
      while (L.yaw[i] - L.yaw[i - 1] < -Math.PI) L.yaw[i] += 2 * Math.PI;
    }
  }
  for (let i = 0; i < n; i++) L.curv[i] = (L.yaw[Math.min(n - 1, i + 1)] - L.yaw[Math.max(0, i - 1)]) / (2 * DS);
  L.curv = boxFilter(L.curv, Math.round(3 / DS));
  const zone = ZONES.indexOf(a.zone ?? 'forest');
  for (const f of a.f ?? []) L.feats.push({ f, s: f.at });
  let drops = 0;
  for (const p of L.feats) if (p.f.k === 'drop') drops += p.f.h;
  const hA = M.h[ia];
  const hB = M.h[ib];
  const mainGrade = (i: number) => (M.h[Math.max(0, i - 4)] - M.h[Math.min(M.n - 1, i + 4)]) / (8 * DS);
  // leave and join with the main line's own gradient, take the difference out in between
  const gA = mainGrade(ia);
  const gB = mainGrade(ib);
  const drop = new Float32Array(n);
  for (const p of L.feats)
    if (p.f.k === 'drop') {
      const run = p.f.run ?? Math.max(5, p.f.h * 3.2);
      const cut = Math.min(0.9, 0.35 + p.f.h * 0.06);
      for (let i = 0; i < n; i++) {
        const u = i * DS - p.s;
        if (u <= 0) continue;
        const t = clamp01((u - 0.75) / run);
        drop[i] += p.f.h * (clamp01(u / 0.75) * cut + (1 - cut) * (1 - (1 - t) * (1 - t)));
      }
    }
  const wMain = (i: number) => M.w[clamp(i, 0, M.n - 1)];
  for (let i = 0; i < n; i++) {
    const s = i * DS;
    const ends = Math.min(smoothstep(0, 22, s), smoothstep(0, 22, L.length - s));
    L.w[i] = lerp(Math.min(wMain(s < L.length / 2 ? ia : ib), a.w * 1.3), a.w, ends);
    L.rough[i] = (a.rough ?? 0.25) * ends + 0.15 * (1 - ends);
    L.gully[i] = (a.gully ?? 0) * ends;
    L.berm[i] = ends;
    L.surf[i] = a.surf ?? Surf.DIRT;
    L.zone[i] = Math.max(0, zone);
  }
  const base = (extra: number) => {
    const slope = (hA - hB - drops - extra) / L.length;
    let sum = 0;
    let envSum = 0;
    const g0 = new Float32Array(n);
    const env = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const s = i * DS;
      const wa = 1 - smoothstep(6, 26, s);
      const wb = 1 - smoothstep(6, 26, L.length - s);
      env[i] = (1 - wa) * (1 - wb);
      g0[i] = slope * env[i] + gA * wa + gB * wb;
      sum += g0[i] * DS;
      envSum += env[i] * DS;
    }
    const fix = (slope * L.length - sum) / Math.max(1, envSum);
    const h = new Float32Array(n);
    let y = hA;
    for (let i = 0; i < n; i++) {
      h[i] = y - drop[i];
      y -= (g0[i] + fix * env[i]) * DS;
    }
    return h;
  };
  let h = base(0);
  let fall = shapeJumps(L, h, M.v[ia], ridden);
  h = base(fall[n - 1]);
  fall = shapeJumps(L, h, M.v[ia], ridden);
  h = base(fall[n - 1]);
  for (let i = 0; i < n; i++) L.h[i] = h[i] - fall[i];
  level(L, M, ia, ib);
  speedProfile(L, gradeOf(L.h), M.v[ia]);
  useRidden(L, ridden);
  return L;
}

/** lateral mask of features that do not span the trail; d is + to the left. The higher the ramp, the wider its shoulders. */
function sideMask(side: FeatureSide, d: number, hw: number, h: number): number {
  if (side === 'all') return 1;
  const w = Math.max(1.8, h * 1.55);
  if (side === 'l') return smoothstep(0.9 - w, 0.9, d);
  if (side === 'r') return smoothstep(0.9 - w, 0.9, -d);
  const top = hw * 0.36;
  return 1 - smoothstep(top, top + w, Math.abs(d));
}

export function shapeHeight(q: Shape, s: number, d: number, hw: number): number {
  const u = s - q.s0;
  if (u <= 0 || s >= q.s1) return 0;
  if (q.k === 'rollers') return q.h * 0.5 * (1 - Math.cos((2 * Math.PI * u) / q.up));
  if (q.k === 'creek') {
    const t = Math.abs(u - (q.s1 - q.s0) / 2) / ((q.s1 - q.s0) / 2);
    return -q.depth * (1 - smoothstep(0.35, 1, t));
  }
  const m = sideMask(q.side, d, hw, q.h);
  if (m <= 0) return 0;
  let y: number;
  if (u < q.up) y = q.h * Math.pow(u / q.up, q.lip);
  else if (q.k === 'kick') y = q.h * (1 - clamp01((u - q.up) / q.down));
  else if (u < q.up + q.top) {
    y = q.h;
    if (q.k === 'gap') {
      const t = (u - q.up) / q.top;
      const hole = smoothstep(0, 0.12, t) * (1 - smoothstep(0.62, 0.98, t));
      // only a gap across the whole trail is dug out; a pit in one lane would just be a trench
      y = q.h - (q.h + (q.side === 'all' ? q.depth : 0)) * hole;
    }
  } else {
    const t = (u - q.up - q.top) / q.down;
    y = q.h * (1 - smootherstep(-0.18, 1, t)) * (1 / (1 - smootherstep(-0.18, 1, 0)));
  }
  return y * m;
}

/** Height of the finished trail surface at distance s, d metres left of the centre line (before off-trail blending). */
export function lineHeight(L: Line, s: number, d: number): number {
  const u = clamp(s / DS, 0, L.n - 1.001);
  const i = u | 0;
  const t = u - i;
  const hw = lerp(L.w[i], L.w[i + 1], t) * 0.5;
  let y = lerp(L.h[i], L.h[i + 1], t);
  const e = d / hw;
  const ae = Math.abs(e);
  y -= 0.07 * (1 - Math.min(1, ae * ae));
  const k = lerp(L.curv[i], L.curv[i + 1], t);
  const b = lerp(L.berm[i], L.berm[i + 1], t);
  const ak = Math.abs(k);
  if (ak > 0.004 && b > 0) {
    const out = k > 0 ? -d : d;
    const v = L.v[i];
    const tilt = Math.min(0.2, (ak * v * v * 0.022) / 1) * b;
    y += tilt * clamp(out, -hw, hw);
    const eo = out / hw;
    if (eo > 0.25) {
      const wall = Math.min(2.4, ak * 40) * b;
      const q = Math.min(1, (eo - 0.25) / 0.95);
      y += wall * q * q;
    }
  }
  const gu = lerp(L.gully[i], L.gully[i + 1], t);
  if (gu > 0) {
    const q = Math.min(1.5, ae) / 1.5;
    y += gu * q * q;
  }
  const ed = d > 0 ? lerp(L.edgeL[i], L.edgeL[i + 1], t) : lerp(L.edgeR[i], L.edgeR[i + 1], t);
  if (ed !== 0) {
    const run = Math.max(2.5, Math.abs(ed) * 0.6);
    y += ed * smoothstep(hw + 0.9, hw + 0.9 + run, Math.abs(d));
  }
  for (const q of L.shapes) {
    if (q.s0 > s) break;
    if (s < q.s1) {
      const over = 1 - smoothstep(hw * 1.15, hw * 1.15 + 2.2, Math.abs(d));
      if (over > 0 || q.k === 'creek') y += shapeHeight(q, s, d, hw) * (q.k === 'creek' ? 1 : over);
    }
  }
  return y;
}

export const sampleAt = (L: Line, a: Float32Array, s: number) => {
  const u = clamp(s / DS, 0, L.n - 1.001);
  const i = u | 0;
  return a[i] + (a[i + 1] - a[i]) * (u - i);
};
