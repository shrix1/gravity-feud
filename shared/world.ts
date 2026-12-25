/**
 * Turns a TrackDef into a mountain: height grid, trail lines, things to hit, things to ride, places for plants.
 * Pure and deterministic, so the browser worker, the tests and the tools all get the same mountain from the same code.
 */
import { blur, HeightField, pullPush } from './heightfield.ts';
import { buildAlt, buildMain, DS, lineHeight, resolveAt, sampleAt, ZONES, type Line } from './line.ts';
import { clamp, clamp01, fbm2, hash2, lerp, mulberry32, noise2, ridged2, smootherstep, smoothstep } from './math.ts';
import { ROLL_STEP, type Hazard } from './hazards.ts';
import { clearings, type Gathering, type Pad, placeAll, type Spot } from './places.ts';
import type { TrackDef } from './trackdef.ts';
import { type PickupKind, Surf } from './types.ts';

/** Something round to roll over: a half-buried stone (a = b) or a root / log (capsule). */
export interface Bump {
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  r: number;
  kind: 'rock' | 'root' | 'log';
}
/** Something to crash into. Cylinders stand upright; ellipsoids are boulders. */
export interface Solid {
  kind: 'cyl' | 'ell';
  x: number;
  y: number;
  z: number;
  r: number;
  /** cylinder height, or ellipsoid half-height */
  h: number;
  mat: 'wood' | 'rock' | 'metal';
}
/** Wooden riding surface along a list of points. */
/** metres of an open deck that stand on the hut */
export const HUT_LEN = 5.4;
export interface Deck {
  pts: { x: number; y: number; z: number }[];
  hw: number;
  rails: boolean;
  /** ends in mid-air: the roof of a hut */
  open: boolean;
}
export interface Pickup {
  x: number;
  y: number;
  z: number;
  kind: PickupKind;
}
export interface PropSpot {
  id: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  scale: number;
  s: number;
}

/** Plant and rock kinds the scatterer knows; each biome maps them to real models. */
export const SCATTER = ['treeA', 'treeB', 'treeC', 'snag', 'sapling', 'bush', 'fern', 'grass', 'flower', 'rockS', 'rockM', 'rockL', 'log', 'stump', 'debris', 'cliff', 'pebble'] as const;
export type ScatterKind = (typeof SCATTER)[number];
export interface ScatterSet {
  kind: ScatterKind;
  count: number;
  /** x, y, z, yaw, scale, tilt x, tilt z, random 0..1 for every instance */
  data: Float32Array;
}
export const SCATTER_STRIDE = 8;

export interface World {
  def: TrackDef;
  lines: Line[];
  hf: HeightField;
  /** 1 m control maps, all nx1 * nz1: signed distance to the trail edge (128 = edge, 32 steps per metre, > 128 inside),
   *  closeness to a riding line centre, wetness, rockiness, zone id */
  nx1: number;
  nz1: number;
  edge: Uint8Array;
  centre: Uint8Array;
  wet: Uint8Array;
  rock: Uint8Array;
  zone: Uint8Array;
  /** 0 open sky … 255 under thick canopy */
  canopy: Uint8Array;
  bumps: Bump[];
  solids: Solid[];
  decks: Deck[];
  pickups: Pickup[];
  props: PropSpot[];
  /** water surfaces: points along the stream, half width */
  creeks: { pts: { x: number; y: number; z: number }[]; hw: number; s: number }[];
  /** forest roads crossing the course */
  roads: { pts: { x: number; y: number; z: number }[]; hw: number; s: number }[];
  hazards: Hazard[];
  scatter: ScatterSet[];
  /** landmarks and people beside the course */
  spots: Spot[];
  crowds: Gathering[];
  pads: Pad[];
  start: { x: number; z: number; yaw: number }[];
  finishS: number;
  checkpoints: number[];
}

const COARSE = 4;

export function buildLines(def: TrackDef) {
  const main = buildMain(def);
  const lines = [main.line];
  def.alts.forEach((a, i) =>
    lines.push(buildAlt(i + 1, a, main.line, resolveAt(def, main.segStart, a.from), resolveAt(def, main.segStart, a.to), def.speeds?.[i + 1])),
  );
  return { lines, segStart: main.segStart };
}

export function buildWorld(def: TrackDef, opts: { scatter?: boolean } = {}): World {
  const { lines, segStart } = buildLines(def);
  const main = lines[0];
  // ---- extent
  let x0 = 1e9;
  let x1 = -1e9;
  let z0 = 1e9;
  let z1 = -1e9;
  for (const L of lines)
    for (let i = 0; i < L.n; i++) {
      x0 = Math.min(x0, L.x[i]);
      x1 = Math.max(x1, L.x[i]);
      z0 = Math.min(z0, L.z[i]);
      z1 = Math.max(z1, L.z[i]);
    }
  x0 = Math.floor((x0 - 150) / 32) * 32;
  x1 = Math.ceil((x1 + 150) / 32) * 32;
  z0 = Math.floor((z0 - 110) / 32) * 32;
  z1 = Math.ceil((z1 + 130) / 32) * 32;

  // ---- coarse mountain that already passes close to the trail everywhere
  const cnx = (x1 - x0) / COARSE + 1;
  const cnz = (z1 - z0) / COARSE + 1;
  const spineX = new Float32Array(cnz);
  const spineH = new Float32Array(cnz);
  const zA = main.z[0];
  const zB = main.z[main.n - 1];
  for (let j = 0; j < cnz; j++) {
    const z = z0 + j * COARSE;
    const zc = clamp(z, zA, zB);
    let sw = 0;
    let sx = 0;
    let sh = 0;
    for (let i = 0; i < main.n; i += 6) {
      const q = (main.z[i] - zc) / 60;
      if (q > 3.5 || q < -3.5) continue;
      const w = Math.exp(-0.5 * q * q) + 1e-6;
      sw += w;
      sx += w * main.x[i];
      sh += w * main.h[i];
    }
    spineX[j] = sx / sw;
    spineH[j] = sh / sw + (z < zA ? Math.min(46, (zA - z) * 0.3) : 0) - (z > zB ? (z - zB) * 0.03 : 0);
  }
  const M = new Float32Array(cnx * cnz);
  const seed = def.seed;
  for (let j = 0; j < cnz; j++) {
    const z = z0 + j * COARSE;
    for (let i = 0; i < cnx; i++) {
      const x = x0 + i * COARSE;
      // the spur ends in broad, almost level ground around the finish
      const low = smoothstep(zB - 420, zB - 20, z);
      const u = Math.max(0, Math.abs(x - spineX[j]) - def.spurHalf - 60 * low);
      const rough = 0.35 + 0.65 * smoothstep(20, 160, Math.abs(x - spineX[j]));
      M[j * cnx + i] =
        spineH[j] - def.spurFall * (1 - 0.82 * low) * Math.pow(u, 1.12) + 13 * rough * fbm2(x / 170, z / 170, 3, seed) + 4.5 * rough * fbm2(x / 47, z / 47, 3, seed + 5);
    }
  }
  const val = new Float32Array(cnx * cnz);
  const wgt = new Float32Array(cnx * cnz);
  const coarseM = new HeightField(cnx, cnz, x0, z0, COARSE, M);
  for (const L of lines)
    for (let i = 0; i < L.n; i++) {
      const ci = Math.round((L.x[i] - x0) / COARSE);
      const cj = Math.round((L.z[i] - z0) / COARSE);
      const k = cj * cnx + ci;
      const w = L.id === 0 ? 0.25 : 0.16;
      val[k] += (L.h[i] - coarseM.h(L.x[i], L.z[i])) * w;
      wgt[k] += w;
    }
  const fix = blur(pullPush(val, wgt, cnx, cnz), cnx, cnz, 1, 2);
  for (let k = 0; k < M.length; k++) M[k] += fix[k];

  // ---- 1 m grid with bumps
  const nx1 = x1 - x0 + 1;
  const nz1 = z1 - z0 + 1;
  const g1 = new HeightField(nx1, nz1, x0, z0, 1);
  const wild = def.wild;
  for (let j = 0; j < nz1; j++) {
    const z = z0 + j;
    for (let i = 0; i < nx1; i++) {
      const x = x0 + i;
      g1.data[j * nx1 + i] =
        coarseM.hCubic(x, z) + wild * (0.85 * noise2(x / 13, z / 13, seed + 11) + 0.34 * noise2(x / 5.3, z / 5.3, seed + 12) + 0.12 * noise2(x / 2.4, z / 2.4, seed + 13));
    }
  }

  // ---- 0.5 m grid
  const nx = (nx1 - 1) * 2 + 1;
  const nz = (nz1 - 1) * 2 + 1;
  const hf = new HeightField(nx, nz, x0, z0, 0.5);
  upsample2(g1, hf);

  const edge = new Uint8Array(nx1 * nz1);
  const centre = new Uint8Array(nx1 * nz1);
  const wet = new Uint8Array(nx1 * nz1);
  const rock = new Uint8Array(nx1 * nz1);
  const zone = new Uint8Array(nx1 * nz1);
  const canopy = new Uint8Array(nx1 * nz1);

  carve(lines, hf, nx1, nz1, edge, centre, wet, rock, seed);

  // ---- which part of the course each place belongs to (for plants)
  const zv = nearestZone(lines, x0, z0, nx1, nz1, seed);
  zone.set(zv);

  const w: World = {
    def,
    lines,
    hf,
    nx1,
    nz1,
    edge,
    centre,
    wet,
    rock,
    zone,
    canopy,
    bumps: [],
    solids: [],
    decks: [],
    pickups: [],
    props: [],
    creeks: [],
    roads: [],
    hazards: [],
    scatter: [],
    spots: [],
    crowds: [],
    pads: [],
    start: [],
    finishS: main.length,
    checkpoints: [],
  };
  placeFeatures(w);
  placeAll(w, segStart);
  if (opts.scatter !== false) scatterAll(w);
  return w;
}

/** exact 2x bicubic upsampling */
function upsample2(a: HeightField, b: HeightField) {
  const { nx: ax, nz: az, data: A } = a;
  const { nx: bx, nz: bz, data: B } = b;
  for (let j = 0; j < az; j++) {
    const r = j * ax;
    const q = j * 2 * bx;
    for (let i = 0; i < ax; i++) {
      B[q + i * 2] = A[r + i];
      if (i < ax - 1) {
        const p0 = A[r + Math.max(0, i - 1)];
        const p1 = A[r + i];
        const p2 = A[r + i + 1];
        const p3 = A[r + Math.min(ax - 1, i + 2)];
        B[q + i * 2 + 1] = (9 * (p1 + p2) - p0 - p3) / 16;
      }
    }
  }
  for (let j = 0; j < az - 1; j++) {
    const o0 = Math.max(0, j - 1) * 2 * bx;
    const o1 = j * 2 * bx;
    const o2 = (j + 1) * 2 * bx;
    const o3 = Math.min(az - 1, j + 2) * 2 * bx;
    const q = (j * 2 + 1) * bx;
    for (let i = 0; i < bx; i++) B[q + i] = (9 * (B[o1 + i] + B[o2 + i]) - B[o0 + i] - B[o3 + i]) / 16;
  }
  void bz;
}

/** Press every line into the ground and write the trail control maps. */
function carve(
  lines: Line[],
  hf: HeightField,
  nx1: number,
  nz1: number,
  edge: Uint8Array,
  centre: Uint8Array,
  wet: Uint8Array,
  rock: Uint8Array,
  seed: number,
) {
  const T = 8;
  const tnx = Math.ceil((hf.x1 - hf.x0) / T) + 1;
  const tnz = Math.ceil((hf.z1 - hf.z0) / T) + 1;
  // candidate samples per tile
  const cand: Map<number, number[]> = new Map();
  for (const L of lines) {
    for (let i = 0; i < L.n; i += 3) {
      const ed = Math.max(Math.abs(L.edgeL[i]), Math.abs(L.edgeR[i]));
      const R = L.w[i] * 0.625 + 12 + (ed > 0.5 ? ed * 0.6 + 34 : 0) + T;
      const ci = Math.floor((L.x[i] - hf.x0) / T);
      const cj = Math.floor((L.z[i] - hf.z0) / T);
      const q = Math.ceil(R / T);
      for (let b = -q; b <= q; b++)
        for (let a = -q; a <= q; a++) {
          const ti = ci + a;
          const tj = cj + b;
          if (ti < 0 || tj < 0 || ti >= tnx || tj >= tnz) continue;
          const dx = (ti + 0.5) * T + hf.x0 - L.x[i];
          const dz = (tj + 0.5) * T + hf.z0 - L.z[i];
          if (dx * dx + dz * dz > (R + T) * (R + T)) continue;
          const key = tj * tnx + ti;
          let l = cand.get(key);
          if (!l) cand.set(key, (l = []));
          l.push(L.id * 65536 + i);
        }
    }
  }
  const best = lines.map(() => ({ d2: 0, i: 0 }));
  const o = { s: 0, d: 0 };
  for (const [key, list] of cand) {
    const ti = key % tnx;
    const tj = (key / tnx) | 0;
    const i0 = ti * T * 2;
    const j0 = tj * T * 2;
    for (let j = j0; j < Math.min(hf.nz, j0 + T * 2); j++) {
      const z = hf.z0 + j * 0.5;
      for (let i = i0; i < Math.min(hf.nx, i0 + T * 2); i++) {
        const x = hf.x0 + i * 0.5;
        for (const b of best) {
          b.d2 = 1e12;
          b.i = -1;
        }
        for (let c = 0; c < list.length; c++) {
          const id = (list[c] / 65536) | 0;
          const si = list[c] & 65535;
          const L = lines[id];
          const dx = x - L.x[si];
          const dz = z - L.z[si];
          const d2 = dx * dx + dz * dz;
          if (d2 < best[id].d2) {
            best[id].d2 = d2;
            best[id].i = si;
          }
        }
        let sw = 0;
        let st = 0;
        let keep = 1;
        let eMax = -1e9;
        let cMax = 0;
        let wetV = 0;
        let rockV = 0;
        let lowest = 1e9;
        // only where the other line really runs alongside. Towards its beginning and a few metres beside it the floor sinks away (no
        // cliff is 45 m high): otherwise it would stop from one point to the next, and whoever falls off up there would meet a wall
        for (const L of lines) {
          const { i: k, d2 } = best[L.id];
          if (L.id === 0 || k <= 20 || k >= L.n - 20 || d2 > 576) continue;
          lowest = Math.min(lowest, L.h[k] - 45 * Math.max(1 - smoothstep(20, 60, k), smoothstep(13, 24, Math.sqrt(d2))));
        }
        // metres outside the edge of the main trail: in there nobody else has a say
        let aside = 1e9;
        for (const L of lines) {
          const b = best[L.id];
          if (b.i < 0) continue;
          project(L, x, z, b.i, o);
          // beyond the ends of a line there is nothing to press
          if ((o.s <= 0 || o.s >= L.length) && L.id !== 0) continue;
          const u = clamp(o.s / DS, 0, L.n - 1.001) | 0;
          const hw = L.w[u] * 0.5;
          const ad = Math.abs(o.d);
          const ed = o.d > 0 ? L.edgeL[u] : L.edgeR[u];
          const S = Math.abs(ed) > 0.5 ? Math.abs(ed) * 0.6 + 34 : 9;
          const past = L.id === 0 ? Math.max(0, -o.s, o.s - L.length) : 0;
          if (L.id === 0 && past <= 0) aside = ad - hw;
          const wt = (1 - smootherstep(hw * 1.2 + 0.4, hw * 1.2 + 0.4 + S, ad)) * (1 - smoothstep(0, 24, past)) * (L.id === 0 ? 1 : smoothstep(0.3, 5.5, aside));
          if (wt <= 0) continue;
          const chatter = L.rough[u] * (0.05 * noise2(x / 1.7, z / 1.7, seed + 21) + 0.09 * noise2(x / 4.1, z / 4.1, seed + 22));
          let y = lineHeight(L, o.s, o.d) + chatter;
          const steepSide = clamp01((Math.abs(ed) - 1) / 5);
          if (steepSide > 0) {
            // broken rock: buttresses, ledges and cracks, none of it on the trail itself
            const away = smoothstep(hw + 0.8, hw + 4, ad) * steepSide;
            if (away > 0) {
              const but = ridged2(o.s / 23, ad / 60 + L.id * 7, 3, seed + 51);
              const crack = ridged2(x / 6.5, z / 6.5, 3, seed + 52);
              y += Math.sign(ed) * away * (3.6 * (but - 0.45) + 1.5 * (crack - 0.5)) * Math.min(1, Math.abs(ed) / 10 + 0.25);
              // a line that runs along the foot of the cliff is the floor of it, not the far side of a crevasse
              if (ed < 0 && L.id === 0 && lowest < 1e8) y = Math.max(y, lowest - 1.2 + 0.8 * (crack - 0.5));
              const step = 2.6;
              const t = y / step;
              const f = t - Math.floor(t);
              y += away * 0.55 * step * (smoothstep(0.25, 0.75, f) - f);
            }
          }
          // near its own centre a line wins outright; two lines share the ground only where they really meet
          const w2 = (wt * wt * wt) / ((1 - wt) * (1 - wt) + 2e-4) + 1e-6;
          sw += w2;
          st += w2 * y;
          keep *= 1 - wt;
          const wob = 0.55 * noise2(x / 3.1, z / 3.1, seed + 31) + 0.3 * noise2(x / 1.2, z / 1.2, seed + 32);
          // the run-out closes in a half circle
          eMax = Math.max(eMax, hw - (past > 0 ? Math.hypot(ad, past) : ad) + wob * Math.min(1, hw * 0.3));
          cMax = Math.max(cMax, 1 - ad / 2.6);
          for (const q of L.shapes)
            if (q.k === 'creek') {
              const c = (q.s0 + q.s1) / 2;
              wetV = Math.max(wetV, 1 - smoothstep(q.up * 0.6, q.up * 2.2, Math.abs(o.s - c)));
            }
          rockV = Math.max(rockV, L.rough[u] * (1 - smoothstep(hw, hw + 6, ad)));
        }
        if (sw > 0) {
          const k = j * hf.nx + i;
          const t = st / sw;
          hf.data[k] = hf.data[k] * keep + t * (1 - keep);
        }
        if (!(i & 1) && !(j & 1)) {
          const k = (j >> 1) * nx1 + (i >> 1);
          if (eMax > -1e8) edge[k] = clamp(Math.round(128 + eMax * 32), 0, 255);
          centre[k] = Math.round(255 * clamp01(cMax));
          wet[k] = Math.round(255 * wetV);
          rock[k] = Math.round(255 * clamp01(rockV));
        }
      }
    }
  }
  void nz1;
}

/** Distance along and beside a line, starting from a nearby sample. d is + to the left. */
export function project(L: Line, x: number, z: number, i: number, o: { s: number; d: number }) {
  // walk to the closest sample
  let bi = i;
  let bd = (x - L.x[i]) ** 2 + (z - L.z[i]) ** 2;
  for (let dir = -1; dir <= 1; dir += 2) {
    let k = bi + dir;
    while (k >= 0 && k < L.n) {
      const d = (x - L.x[k]) ** 2 + (z - L.z[k]) ** 2;
      if (d >= bd) break;
      bd = d;
      bi = k;
      k += dir;
    }
  }
  const a = Math.max(0, bi - 1);
  const b = Math.min(L.n - 1, bi + 1);
  const tx = L.x[b] - L.x[a];
  const tz = L.z[b] - L.z[a];
  const l = Math.hypot(tx, tz) || 1;
  const dx = x - L.x[bi];
  const dz = z - L.z[bi];
  o.s = bi * DS + (dx * tx + dz * tz) / l;
  // left of (tx,tz) is (tz,-tx)
  o.d = (dx * tz - dz * tx) / l;
  return bi;
}

function nearestZone(lines: Line[], x0: number, z0: number, nx1: number, nz1: number, seed: number): Uint8Array {
  const C = 8;
  const cx = Math.ceil(nx1 / C) + 1;
  const cz = Math.ceil(nz1 / C) + 1;
  const S = new Int32Array(cx * cz).fill(-1);
  const D = new Float32Array(cx * cz).fill(1e9);
  const q: number[] = [];
  for (const L of lines)
    for (let i = 0; i < L.n; i += 8) {
      const a = Math.round((L.x[i] - x0) / C);
      const b = Math.round((L.z[i] - z0) / C);
      const k = b * cx + a;
      const d = Math.hypot(a * C + x0 - L.x[i], b * C + z0 - L.z[i]);
      if (d < D[k]) {
        D[k] = d;
        S[k] = L.id * 65536 + i;
        q.push(k);
      }
    }
  for (let h = 0; h < q.length; h++) {
    const k = q[h];
    const L = lines[(S[k] / 65536) | 0];
    const i = S[k] & 65535;
    const a = k % cx;
    const b = (k / cx) | 0;
    for (let n = 0; n < 4; n++) {
      const a2 = a + (n === 0 ? 1 : n === 1 ? -1 : 0);
      const b2 = b + (n === 2 ? 1 : n === 3 ? -1 : 0);
      if (a2 < 0 || b2 < 0 || a2 >= cx || b2 >= cz) continue;
      const k2 = b2 * cx + a2;
      const d = Math.hypot(a2 * C + x0 - L.x[i], b2 * C + z0 - L.z[i]);
      if (d < D[k2] - 0.01) {
        D[k2] = d;
        S[k2] = S[k];
        q.push(k2);
      }
    }
  }
  const out = new Uint8Array(nx1 * nz1);
  for (let j = 0; j < nz1; j++)
    for (let i = 0; i < nx1; i++) {
      // wobble the borders between zones so they never look cut
      const wx = i + 16 * noise2((i + x0) / 38, (j + z0) / 38, seed + 41);
      const wz = j + 16 * noise2((i + x0) / 38 + 9, (j + z0) / 38, seed + 42);
      const a = clamp(Math.round(wx / C), 0, cx - 1);
      const b = clamp(Math.round(wz / C), 0, cz - 1);
      const v = S[b * cx + a];
      out[j * nx1 + i] = v < 0 ? 0 : lines[(v / 65536) | 0].zone[v & 65535];
    }
  return out;
}

/** distance on the main line that corresponds to s on any line */
const mainS = (L: Line, s: number) => (L.id === 0 ? s : lerp(L.from, L.to, s / L.length));

function placeFeatures(w: World) {
  const rnd = mulberry32(w.def.seed + 777);
  const main = w.lines[0];
  for (const L of w.lines) {
    const at = (s: number, d: number) => {
      const i = clamp(Math.round(s / DS), 0, L.n - 1);
      const x = L.x[i] + Math.cos(L.yaw[i]) * d;
      const z = L.z[i] - Math.sin(L.yaw[i]) * d;
      return { x, z, y: w.hf.h(x, z), yaw: L.yaw[i] };
    };
    for (const p of L.feats) {
      const f = p.f;
      const hw = sampleAt(L, L.w, p.s) / 2;
      switch (f.k) {
        case 'rocks':
          for (let i = 0; i < f.n; i++) {
            const s = p.s + rnd() * f.len;
            const d = (rnd() * 2 - 1) * hw * 1.25;
            const r = f.size * (0.55 + 0.9 * rnd() * rnd());
            const q = at(s, d);
            // spheres sunk so that only a low cap shows
            const up = r * (0.28 + 0.3 * rnd());
            w.bumps.push({ ax: q.x, ay: q.y + up - r, az: q.z, bx: q.x, by: q.y + up - r, bz: q.z, r, kind: 'rock' });
          }
          break;
        case 'roots':
          for (let i = 0; i < f.n; i++) {
            const s = p.s + (f.len * (i + rnd() * 0.8)) / f.n;
            const d = (rnd() * 2 - 1) * hw * 0.7;
            const l = 0.9 + rnd() * 2.2;
            const skew = (rnd() - 0.5) * 1.1;
            const a = at(s + skew, d - l / 2);
            const b = at(s - skew, d + l / 2);
            const r = 0.035 + 0.05 * rnd();
            const up = r * 0.35;
            w.bumps.push({ ax: a.x, ay: a.y + up, az: a.z, bx: b.x, by: b.y + up, bz: b.z, r, kind: 'root' });
          }
          break;
        case 'log': {
          const lo = f.gapSide === 'r' ? -hw + 2.2 : -hw - 1.4;
          const hi = f.gapSide === 'l' ? hw - 2.2 : hw + 1.4;
          const a = at(p.s, lo);
          const b = at(p.s + 0.5, hi);
          w.bumps.push({ ax: a.x, ay: a.y + f.r * 0.45, az: a.z, bx: b.x, by: b.y + f.r * 0.45, bz: b.z, r: f.r, kind: 'log' });
          break;
        }
        case 'deck': {
          const pts: Deck['pts'] = [];
          const off = f.off ?? 0;
          const ramp = f.ramp ?? Math.min(6, f.len * 0.25);
          const a = at(p.s, off);
          const b = at(p.s + f.len, off);
          const n = Math.max(2, Math.ceil(f.len / 1.5));
          for (let i = 0; i <= n; i++) {
            const t = i / n;
            const q = at(p.s + f.len * t, off);
            const chord = lerp(a.y, b.y, t);
            const up = f.rise * smoothstep(0, ramp, t * f.len) * (f.open ? 1 : 1 - smoothstep(f.len - ramp, f.len, t * f.len));
            const y = Math.max(q.y + 0.12, chord + up + 0.05);
            pts.push({ x: q.x, y, z: q.z });
          }
          w.decks.push({ pts, hw: f.w / 2, rails: !!f.rails, open: !!f.open });
          if (f.open)
            // the walls below a roof are as hard as they look
            for (let u = f.len - HUT_LEN; u <= f.len; u += 0.7)
              for (const sd of [-1, 1]) {
                const q = at(p.s + u, off + sd * (f.w / 2 - 0.1));
                w.solids.push({ kind: 'cyl', x: q.x, y: w.hf.h(q.x, q.z), z: q.z, r: 0.3, h: 2.1, mat: 'wood' });
              }
          break;
        }
        case 'creek': {
          const q = at(p.s, 0);
          w.creeks.push({ pts: strip(w, q, f.w * 0.42, f.depth, 0.045, L, p.s, 'creek'), hw: f.w * 0.5, s: L.id === 0 ? p.s : lerp(L.from, L.to, p.s / L.length) });
          break;
        }
        case 'chasm':
          strip(w, at(p.s, 0), f.w * 0.5, f.depth, 0.02, L, p.s, 'chasm');
          break;
        case 'roller': {
          const path: Hazard['path'] = [];
          const side = f.side ?? 1;
          if (f.way === 'cross') {
            const c = at(p.s, 0);
            // comes from the left when side = 1, a little downhill as it goes
            const dir = c.yaw + (side * Math.PI) / 2;
            const reach = hw + 17;
            for (let u = -reach; u <= reach + 6; u += ROLL_STEP) {
              const x = c.x - Math.sin(dir) * u + Math.sin(c.yaw) * (u + reach) * 0.22;
              const z = c.z - Math.cos(dir) * u + Math.cos(c.yaw) * (u + reach) * 0.22;
              path.push({ x, y: w.hf.h(x, z), z });
            }
          } else
            for (let u = 0; u <= (f.len ?? 60); u += ROLL_STEP) {
              const d = (f.off ?? 0) + Math.sin(u / 9 + p.s) * hw * 0.35;
              const q = at(p.s + u, d);
              path.push({ x: q.x, y: q.y, z: q.z });
            }
          for (let k = 0; k < 3; k++) for (let i = 1; i < path.length - 1; i++) path[i].y = Math.max(w.hf.h(path[i].x, path[i].z), (path[i - 1].y + 2 * path[i].y + path[i + 1].y) / 4);
          w.hazards.push({ kind: 'roller', model: f.model, s: mainS(L, p.s), r: f.r, period: f.period, phase: f.phase ?? 0, path, speed: f.speed, a: f.way === 'down' ? (f.len ?? 60) : 0, b: 0, yaw: 0 });
          break;
        }
        case 'swing': {
          const q = at(p.s, 0);
          const rope = 4.6;
          w.hazards.push({ kind: 'swing', model: 'log', s: mainS(L, p.s), r: 0.42, period: f.period, phase: f.phase ?? 0, path: [{ x: q.x, y: q.y + 1.05 + rope, z: q.z }], speed: 0, a: rope, b: Math.min(rope * 0.9, f.wide), yaw: q.yaw });
          break;
        }
        case 'gust': {
          const q = at(p.s, 0);
          w.hazards.push({ kind: 'gust', model: 'boulder', s: mainS(L, p.s), r: 0, period: f.period, phase: f.phase ?? 0, path: [{ x: q.x, y: q.y, z: q.z }], speed: 0, a: f.force * f.side, b: f.len, yaw: q.yaw });
          break;
        }
        case 'smash':
          for (let i = 0; i < f.n; i++) {
            const r = f.model === 'tyre' ? 0.36 : 0.42;
            const q = at(p.s + (rnd() - 0.5) * 1.6 + (i % 2) * 0.9, f.off + (i - (f.n - 1) / 2) * r * 2.15);
            w.hazards.push({ kind: 'smash', model: f.model, s: mainS(L, p.s), r, period: 1, phase: 0, path: [{ x: q.x, y: q.y, z: q.z }], speed: 0, a: 0, b: 0, yaw: q.yaw + (rnd() - 0.5) * 1.2 });
          }
          break;
        case 'block': {
          const q = at(p.s, f.off);
          const yaw = q.yaw + (f.yaw ?? 0);
          w.props.push({ id: f.id, x: q.x, y: q.y, z: q.z, yaw, scale: 1, s: p.s });
          // long things are a row of round ones
          const n = Math.max(1, Math.ceil((f.len ?? 0) / (f.r * 1.4)));
          for (let i = 0; i < n; i++) {
            const u = n === 1 ? 0 : ((i / (n - 1)) * 2 - 1) * Math.max(0, (f.len ?? 0) / 2 - f.r);
            const x = q.x + Math.cos(yaw) * u;
            const z = q.z - Math.sin(yaw) * u;
            w.solids.push({ kind: 'cyl', x, y: w.hf.h(x, z), z, r: f.r, h: f.h, mat: f.id.startsWith('barrier') ? 'rock' : f.id === 'generator' ? 'metal' : 'wood' });
          }
          break;
        }
        case 'pickup': {
          const q = at(p.s, f.off ?? 0);
          w.pickups.push({ x: q.x, y: q.y, z: q.z, kind: f.kind });
          break;
        }
        case 'arch':
          if (f.label === 'check') w.checkpoints.push(p.s);
          if (f.label === 'finish') w.finishS = p.s;
          {
            const q = at(p.s, 0);
            w.props.push({ id: `arch_${f.label}`, x: q.x, y: q.y, z: q.z, yaw: q.yaw, scale: hw * 2, s: p.s });
          }
          break;
        case 'prop': {
          const q = at(p.s, f.off);
          if (f.id === 'road') {
            w.roads.push({ pts: strip(w, q, 3.4, 0, 0.03, L, p.s, 'road'), hw: 3.4, s: p.s });
            break;
          }
          w.props.push({ id: f.id, x: q.x, y: q.y, z: q.z, yaw: q.yaw + (f.yaw ?? 0), scale: f.scale ?? 1, s: p.s });
          break;
        }
      }
    }
  }
  // two rows of four on the start platform
  for (let i = 0; i < 8; i++) {
    // the second row far enough behind that nobody stands at the lens of the first when it starts
    const s = 11 - Math.floor(i / 4) * 5.4;
    const d = (1.5 - (i % 4)) * 1.9 + (i >= 4 ? 0.95 : 0);
    const k = Math.round(s / DS);
    w.start.push({ x: main.x[k] + Math.cos(main.yaw[k]) * d, z: main.z[k] - Math.sin(main.yaw[k]) * d, yaw: main.yaw[k] });
  }
  w.checkpoints.sort((a, b) => a - b);
}

/**
 * A stream bed or a road, crossing the course and running on into the woods on both sides. Presses itself into the ground
 * everywhere except on the trail, whose own shape already allows for it. Returns points on its surface (water level or road).
 */
function strip(w: World, c: { x: number; z: number; y: number; yaw: number }, hw: number, depth: number, slope: number, L: Line, s: number, kind: 'creek' | 'road' | 'chasm') {
  const { hf } = w;
  const pts: { x: number; y: number; z: number }[] = [];
  const N = 60;
  const STEP = 2.5;
  const seed = w.def.seed + 61;
  void L;
  void s;
  // across the trail: the left side of the heading is (cos, -sin)
  for (const dir of [-1, 1]) {
    let x = c.x;
    let z = c.z;
    let yaw = c.yaw + (dir * Math.PI) / 2;
    const side: typeof pts = [];
    for (let i = 1; i <= N; i++) {
      yaw += 0.09 * noise2(i / 5, dir * 3.3, seed) * (i > 5 ? 1 : 0.15);
      x += Math.sin(yaw) * STEP;
      z += Math.cos(yaw) * STEP;
      if (!hf.inside(x, z, 3)) break;
      // follow the land roughly, but only ever fall towards the left
      const run = i * STEP * dir;
      const land = hf.h(x, z);
      const y = lerp(c.y - slope * run, land - (kind === 'creek' ? depth * 0.6 : 0.1), smoothstep(12, 60, i * STEP) * 0.75);
      side.push({ x, y, z });
    }
    if (dir < 0) pts.push(...side.reverse(), { x: c.x, y: c.y, z: c.z });
    else pts.push(...side);
  }
  // smooth heights so that water never steps
  for (let k = 0; k < 6; k++) for (let i = 1; i < pts.length - 1; i++) pts[i].y = (pts[i - 1].y + 2 * pts[i].y + pts[i + 1].y) / 4;
  const reach = hw + (kind === 'creek' ? 5 : kind === 'chasm' ? depth * 0.55 + 3 : 4.5);
  const done = new Map<number, number>();
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const ux = b.x - a.x;
    const uz = b.z - a.z;
    const l2 = ux * ux + uz * uz;
    const i0 = Math.max(0, Math.floor((Math.min(a.x, b.x) - reach - hf.x0) / hf.cell));
    const i1 = Math.min(hf.nx - 1, Math.ceil((Math.max(a.x, b.x) + reach - hf.x0) / hf.cell));
    const j0 = Math.max(0, Math.floor((Math.min(a.z, b.z) - reach - hf.z0) / hf.cell));
    const j1 = Math.min(hf.nz - 1, Math.ceil((Math.max(a.z, b.z) + reach - hf.z0) / hf.cell));
    for (let q = j0; q <= j1; q++)
      for (let p = i0; p <= i1; p++) {
        const x = hf.x0 + p * hf.cell;
        const z = hf.z0 + q * hf.cell;
        const t = clamp(((x - a.x) * ux + (z - a.z) * uz) / l2, 0, 1);
        const d = Math.hypot(x - a.x - ux * t, z - a.z - uz * t);
        if (d > reach) continue;
        const k = q * hf.nx + p;
        const old = done.get(k);
        if (old !== undefined && old <= d) continue;
        done.set(k, d);
      }
  }
  // second pass with the nearest distances, so that overlapping pieces do not press twice
  for (const [k, d] of done) {
    const p = k % hf.nx;
    const q = (k / hf.nx) | 0;
    const x = hf.x0 + p * hf.cell;
    const z = hf.z0 + q * hf.cell;
    const k1 = Math.min(w.nz1 - 1, q >> 1) * w.nx1 + Math.min(w.nx1 - 1, p >> 1);
    const e = (w.edge[k1] - 128) / 32;
    // hands off the trail and its shoulders
    const free = w.edge[k1] === 0 ? 1 : smoothstep(1.2, 3.8, -e);
    if (free <= 0) continue;
    let best = 1e9;
    let y = 0;
    for (const o of pts) {
      const r = (o.x - x) ** 2 + (o.z - z) ** 2;
      if (r < best) {
        best = r;
        y = o.y;
      }
    }
    const bed = kind === 'creek' ? y - depth * 0.62 * (1 - smoothstep(hw * 0.45, hw * 1.25, d)) + 0.55 * smoothstep(hw * 0.9, hw + 1.6, d) + 0.12 * noise2(x / 1.3, z / 1.3, seed + 3) : kind === 'chasm' ? y - depth * (1 - smoothstep(hw * 0.35, reach - 1, d)) + 1.3 * (ridged2(x / 7, z / 7, 3, seed + 9) - 0.5) : y + 0.07 * (1 - (d / hw) ** 2);
    const t = (1 - smoothstep(kind === 'chasm' ? reach - 2.5 : hw + 0.4, reach, d)) * free;
    hf.data[k] = lerp(hf.data[k], bed, t);
    if (!(p & 1) && !(q & 1)) {
      if (kind === 'creek') {
        w.wet[k1] = Math.max(w.wet[k1], Math.round(255 * (1 - smoothstep(hw * 0.7, hw + 2.2, d)) * free));
        w.rock[k1] = Math.max(w.rock[k1], Math.round(200 * (1 - smoothstep(hw, hw + 3, d)) * free));
      } else if (kind === 'road' && d < hw + 0.6) {
        w.edge[k1] = Math.max(w.edge[k1], clamp(Math.round(128 + (hw - d) * 32), 1, 255));
        w.rock[k1] = 235;
      }
    }
  }
  return pts;
}

/** How much of each plant grows where. Values are instances per square metre at full density. */
type Density = Partial<Record<ScatterKind, number>>;
const Z = (id: string) => ZONES.indexOf(id as never);
const DENS: Record<TrackDef['biome'], Record<number, Density>> = {
  evergreen: {
    [Z('meadow')]: { treeA: 0.0012, treeB: 0.0014, sapling: 0.004, bush: 0.01, fern: 0.05, grass: 3.2, flower: 0.34, rockS: 0.03, rockM: 0.003, rockL: 0.0006, stump: 0.0008 },
    [Z('forest')]: { treeA: 0.014, treeB: 0.013, treeC: 0.01, snag: 0.0015, sapling: 0.012, bush: 0.03, fern: 0.3, grass: 0.9, rockS: 0.05, rockM: 0.005, rockL: 0.001, log: 0.0016, stump: 0.0025, debris: 0.12 },
    [Z('oldgrowth')]: { treeA: 0.017, treeB: 0.005, treeC: 0.011, snag: 0.002, sapling: 0.01, bush: 0.02, fern: 0.62, grass: 0.35, rockS: 0.06, rockM: 0.008, rockL: 0.0016, log: 0.004, stump: 0.004, debris: 0.2 },
    [Z('burn')]: { treeA: 0.0006, snag: 0.007, sapling: 0.012, bush: 0.022, fern: 0.1, grass: 2.1, flower: 0.5, rockS: 0.07, rockM: 0.004, rockL: 0.0012, log: 0.004, stump: 0.011, debris: 0.12 },
    [Z('cliff')]: { treeA: 0.004, treeB: 0.006, sapling: 0.01, bush: 0.02, fern: 0.08, grass: 1.3, flower: 0.1, rockS: 0.16, rockM: 0.016, rockL: 0.005, debris: 0.05 },
    [Z('ravine')]: { treeA: 0.01, treeB: 0.006, treeC: 0.008, snag: 0.002, sapling: 0.01, bush: 0.03, fern: 0.7, grass: 0.5, rockS: 0.22, rockM: 0.02, rockL: 0.004, log: 0.004, stump: 0.002, debris: 0.12 },
    [Z('arena')]: { treeA: 0.0016, treeB: 0.0022, sapling: 0.003, bush: 0.006, grass: 3.0, flower: 0.22, rockS: 0.02, rockM: 0.001 },
  },
  canyon: {
    [Z('canyon')]: { treeC: 0.0011, bush: 0.016, grass: 0.35, rockS: 0.34, rockM: 0.024, rockL: 0.0034, debris: 0.015 },
    [Z('cliff')]: { bush: 0.006, grass: 0.08, rockS: 0.4, rockM: 0.04, rockL: 0.009 },
    [Z('ravine')]: { bush: 0.012, grass: 0.22, rockS: 0.55, rockM: 0.05, rockL: 0.006, debris: 0.03 },
    [Z('scree')]: { bush: 0.01, grass: 0.12, rockS: 0.75, rockM: 0.07, rockL: 0.009 },
    [Z('village')]: { treeC: 0.0018, bush: 0.02, grass: 0.4, rockS: 0.2, rockM: 0.01, rockL: 0.001, debris: 0.03 },
    [Z('arena')]: { treeC: 0.0008, bush: 0.012, grass: 0.35, rockS: 0.18, rockM: 0.006 },
  },
  highline: {
    [Z('ridge')]: { rockS: 0.35, rockM: 0.03, rockL: 0.005 },
    [Z('scree')]: { grass: 0.3, flower: 0.05, rockS: 0.85, rockM: 0.09, rockL: 0.011 },
    [Z('cliff')]: { grass: 0.5, flower: 0.08, bush: 0.006, rockS: 0.35, rockM: 0.035, rockL: 0.008 },
    [Z('meadow')]: { treeB: 0.0008, treeC: 0.0007, sapling: 0.003, bush: 0.012, grass: 3.3, flower: 0.95, rockS: 0.09, rockM: 0.008, rockL: 0.0017 },
    [Z('forest')]: { treeA: 0.006, treeB: 0.011, treeC: 0.007, snag: 0.001, sapling: 0.014, bush: 0.02, grass: 1.7, flower: 0.4, rockS: 0.1, rockM: 0.01, rockL: 0.002, log: 0.001, stump: 0.001 },
    [Z('village')]: { treeB: 0.001, treeC: 0.001, bush: 0.012, grass: 2.8, flower: 0.7, rockS: 0.06, rockM: 0.003 },
    [Z('arena')]: { treeB: 0.0012, treeC: 0.001, sapling: 0.002, bush: 0.006, grass: 3.0, flower: 0.6, rockS: 0.03, rockM: 0.001 },
  },
};

/** plants wider than this keep that much distance from the trail edge */
const CLEAR: Record<ScatterKind, number> = {
  treeA: 1.5, treeB: 1.4, treeC: 1.3, snag: 1.1, sapling: 0.8, bush: 0.7, fern: 0.15, grass: 0, flower: 0.15, rockS: 0.05, rockM: 0.9, rockL: 1.8, log: 1.8, stump: 1.0, debris: 0, cliff: 1, pebble: -9,
};

/** Ground kept clear of anything hard: the outside of corners, both sides of where people land, and along the shortcuts. */
function runOff(w: World): Uint8Array {
  const { nx1, nz1, hf } = w;
  const m = new Uint8Array(nx1 * nz1);
  const mark = (L: Line, i: number, d0: number, d1: number) => {
    const c = Math.cos(L.yaw[i]);
    const s = Math.sin(L.yaw[i]);
    const step = d1 > d0 ? 0.7 : -0.7;
    for (let d = d0; step > 0 ? d <= d1 : d >= d1; d += step) {
      const a = Math.round(L.x[i] + c * d - hf.x0);
      const b = Math.round(L.z[i] - s * d - hf.z0);
      if (a > 0 && b > 0 && a < nx1 && b < nz1) m[b * nx1 + a] = 1;
    }
  };
  for (const L of w.lines) {
    for (let i = 0; i < L.n; i++) {
      // where does the bend that matters here lie? speed carries people wide a little after its tightest point
      const c = L.curv[Math.max(0, i - 12)];
      const room = Math.min(7.5, Math.abs(c) * 190);
      if (room < 1) continue;
      const hw = L.w[i] / 2;
      // a left bend (+) throws you to the right (-)
      if (c > 0) mark(L, i, -hw * 0.8, -hw - room);
      else mark(L, i, hw * 0.8, hw + room);
    }
    for (const q of L.shapes) {
      if (q.k !== 'table' && q.k !== 'gap' && q.k !== 'kick') continue;
      const fly = Math.max(18, q.top + q.down);
      for (let i = Math.round((q.s0 + q.up + fly * 0.5) / DS); i < Math.min(L.n, Math.round((q.s0 + q.up + fly * 1.5 + 14) / DS)); i++) {
        const hw = L.w[i] / 2;
        mark(L, i, hw * 0.8, hw + 3.4);
        mark(L, i, -hw * 0.8, -hw - 3.4);
      }
    }
    // shortcuts are narrow and fast: nothing hard right beside them, and more room where everybody cuts in over the last few metres
    if (L.id !== 0)
      for (let i = 0; i < L.n; i++) {
        const hw = L.w[i] / 2;
        const room = i > L.n - 45 / DS ? 3.4 : 2;
        mark(L, i, hw * 0.8, hw + room);
        mark(L, i, -hw * 0.8, -hw - room);
      }
  }
  return m;
}

/** share of tufts and stones that also stand on the loose margins of a wide trail */
const MARGIN = { grass: 0.09, rockS: 0.2 };

function scatterAll(w: World) {
  const { nx1, nz1, hf } = w;
  const x0 = hf.x0;
  const z0 = hf.z0;
  const dens = DENS[w.def.biome];
  const seed = w.def.seed;
  // far from any line nobody needs small plants: build a rough distance map from the edge map
  const far = new Float32Array(nx1 * nz1).fill(1e9);
  distanceToTrail(w, far);
  const free = runOff(w);
  const bare = clearings(w, free);
  for (let ki = 0; ki < SCATTER.length; ki++) {
    const kind = SCATTER[ki];
    let max = 0;
    for (const z of Object.values(dens)) max = Math.max(max, z[kind] ?? 0);
    if (max <= 0) continue;
    const big = kind === 'treeA' || kind === 'treeB' || kind === 'treeC' || kind === 'snag';
    const range = big ? 400 : kind === 'grass' || kind === 'flower' ? 46 : kind === 'debris' ? 26 : kind === 'fern' || kind === 'rockS' ? 46 : 110;
    const cell = Math.sqrt(1 / max) * 0.92;
    const out: number[] = [];
    const nCx = Math.floor((nx1 - 1) / cell);
    const nCz = Math.floor((nz1 - 1) / cell);
    for (let j = 0; j < nCz; j++)
      for (let i = 0; i < nCx; i++) {
        const r1 = hash2(i, j, seed + ki * 17);
        const r2 = hash2(i, j, seed + ki * 17 + 1);
        const x = x0 + (i + r1) * cell;
        const z = z0 + (j + r2) * cell;
        const k = Math.round(z - z0) * nx1 + Math.round(x - x0);
        const df = far[k];
        if (df > range || bare[k]) continue;
        // nothing but loose bits lies on the trail itself, and a few tufts and small stones where it is wide and nobody rides
        const inside = w.edge[k] > 134;
        if (inside && kind !== 'debris' && !((kind === 'grass' || kind === 'rockS') && w.centre[k] < 6)) continue;
        // (tufts hug the edge and thin out towards the line)
        const d = (dens[w.zone[k]]?.[kind] ?? 0) * (inside && kind !== 'debris' ? MARGIN[kind as 'grass' | 'rockS'] * (kind === 'grass' && w.def.biome !== 'canyon' ? 4.2 * Math.exp((128 - w.edge[k]) / 42) : 1) : 1);
        if (d <= 0) continue;
        if (free[k] && (big || kind === 'rockL' || kind === 'rockM' || kind === 'stump' || kind === 'log' || (free[k] === 2 && (kind === 'sapling' || kind === 'bush')))) continue;
        let p = d / max;
        // clumps and clearings
        const cl = 0.5 + 0.5 * noise2(x / (big ? 34 : 9), z / (big ? 34 : 9), seed + 90 + ki);
        p *= big ? 0.45 + 1.0 * cl : 0.25 + 1.35 * cl;
        if (!big && range < 120) p *= 1 - smoothstep(range * 0.55, range, df);
        // the verge: grass is thickest where light falls and nobody rides
        if (kind === 'grass' && w.def.biome !== 'canyon') p *= 1 + 2.4 * (1 - smoothstep(1.6, 7, df));
        if (hash2(i, j, seed + ki * 17 + 2) > p) continue;
        if (df < CLEAR[kind] + (big ? 0.6 * hash2(i, j, seed + 3) : 0)) continue;
        const e = 0.6;
        const gx = (hf.h(x + e, z) - hf.h(x - e, z)) / (2 * e);
        const gz = (hf.h(x, z + e) - hf.h(x, z - e)) / (2 * e);
        const st = Math.hypot(gx, gz);
        if (big && st > 1.15) continue;
        if ((kind === 'grass' || kind === 'fern' || kind === 'bush' || kind === 'flower' || kind === 'log' || kind === 'stump') && st > 1.0) continue;
        if ((kind.startsWith('rock') || kind === 'debris') && st > (kind === 'debris' ? 0.6 : 0.95)) continue;
        if (w.wet[k] > 120 && kind !== 'rockS' && kind !== 'rockM' && kind !== 'fern') continue;
        const r3 = hash2(i, j, seed + ki * 17 + 4);
        const r4 = hash2(i, j, seed + ki * 17 + 5);
        const scale = inside ? 0.32 + 0.55 * r3 * r3 : big ? 0.72 + 0.56 * r3 : kind === 'rockL' || kind === 'rockM' || kind === 'rockS' ? 0.6 + 0.9 * r3 * r3 : 0.7 + 0.6 * r3;
        const lean = kind === 'grass' || kind === 'fern' || kind === 'flower' || kind.startsWith('rock') || kind === 'log' || kind === 'debris' ? 0.85 : big ? 0.04 : 0.25;
        out.push(x, hf.h(x, z), z, r4 * Math.PI * 2, scale, -gx * lean, -gz * lean, hash2(i, j, seed + ki * 17 + 6));
      }
    // on solids: trees and big rocks must not stand inside each other
    if (big || kind === 'rockL' || kind === 'rockM' || kind === 'stump' || kind === 'log') thin(out, w, kind);
    w.scatter.push({ kind, count: out.length / SCATTER_STRIDE, data: new Float32Array(out) });
  }
  // loose stones where wheels push them: thick along the edges, few in the riding line, more where the ground is rough
  {
    const out: number[] = [];
    const cell = 0.62;
    const sand = w.def.biome === 'canyon' ? 0.75 : 1;
    for (let j = 0; j < (nz1 - 1) / cell; j++)
      for (let i = 0; i < (nx1 - 1) / cell; i++) {
        const x = x0 + (i + hash2(i, j, seed + 701)) * cell;
        const z = z0 + (j + hash2(i, j, seed + 702)) * cell;
        const k = Math.round(z - z0) * nx1 + Math.round(x - x0);
        const e = (w.edge[k] - 128) / 32;
        if (w.edge[k] === 0 || e < -1.5) continue;
        const lip = Math.exp(-((e - 0.35) ** 2) / 0.55);
        const p = (0.05 + 0.75 * lip + 0.55 * (w.rock[k] / 255)) * (1 - 0.85 * (w.centre[k] / 255)) * sand * (0.35 + noise2(x / 5, z / 5, seed + 703) + 0.4);
        if (hash2(i, j, seed + 704) > p) continue;
        const r3 = hash2(i, j, seed + 705);
        out.push(x, hf.h(x, z) - 0.008, z, hash2(i, j, seed + 706) * 6.283, 0.13 + 0.42 * r3 * r3 * r3, 0, 0, hash2(i, j, seed + 707));
      }
    w.scatter.push({ kind: 'pebble', count: out.length / SCATTER_STRIDE, data: new Float32Array(out) });
  }
  // photographed rock faces against every wall and cliff
  {
    const rnd = mulberry32(seed + 5150);
    const out: number[] = [];
    for (const L of w.lines)
      for (let i = 6; i < L.n - 6; i += 7) {
        for (const sd of [1, -1] as const) {
          const ed = sd > 0 ? L.edgeL[i] : L.edgeR[i];
          if (Math.abs(ed) < 3.5) continue;
          const rows = ed > 0 ? Math.min(5, Math.ceil(ed / 3)) : 3;
          for (let r = 0; r < rows; r++) {
            const j = i + Math.floor((rnd() - 0.5) * 6);
            const hw = L.w[j] / 2;
            const run = Math.max(2.5, Math.abs(ed) * 0.6);
            const d = sd * (hw + (ed > 0 ? 2.1 : 2.6) + ((r + 0.15 + rnd() * 0.5) / rows) * run);
            const x = L.x[j] + Math.cos(L.yaw[j]) * d;
            const z = L.z[j] - Math.sin(L.yaw[j]) * d;
            const k = Math.round(z - z0) * nx1 + Math.round(x - x0);
            if (w.edge[k] > 88) continue;
            const g = hf.normal(x, z, { x: 0, y: 1, z: 0 }, 1.6);
            if (g.y > 0.86) continue;
            // face outwards, down the slope
            const face = Math.atan2(g.x, g.z) + (rnd() - 0.5) * 0.5;
            // the sixth and seventh number: is this below the trail, and how high is the trail? There one looks down on the pieces
            out.push(x, hf.h(x, z), z, face, 1, ed < 0 ? 1 : 0, L.h[j], rnd());
          }
        }
      }
    w.scatter.push({ kind: 'cliff', count: out.length / SCATTER_STRIDE, data: new Float32Array(out) });
  }
  // canopy density: soft discs under every tall tree
  const can = new Float32Array(nx1 * nz1);
  for (const s of w.scatter) {
    if (s.kind !== 'treeA' && s.kind !== 'treeB' && s.kind !== 'treeC') continue;
    for (let i = 0; i < s.count; i++) {
      const x = s.data[i * 8] - x0;
      const z = s.data[i * 8 + 2] - z0;
      const r = 5.2 * s.data[i * 8 + 4];
      for (let b = Math.max(0, Math.ceil(z - r)); b <= Math.min(nz1 - 1, z + r); b++)
        for (let a = Math.max(0, Math.ceil(x - r)); a <= Math.min(nx1 - 1, x + r); a++) {
          const q = 1 - ((a - x) ** 2 + (b - z) ** 2) / (r * r);
          if (q > 0) can[b * nx1 + a] += q * 0.7;
        }
    }
  }
  const soft = blur(can, nx1, nz1, 2, 2);
  for (let k = 0; k < soft.length; k++) w.canopy[k] = Math.round(255 * (1 - Math.exp(-1.25 * soft[k])));
}

const placedSolids: { x: number; z: number; r: number }[] = [];
let placedFor: World | null = null;
function thin(out: number[], w: World, kind: ScatterKind) {
  if (placedFor !== w) {
    placedFor = w;
    placedSolids.length = 0;
  }
  const C = 6;
  const grid = new Map<number, number[]>();
  const key = (x: number, z: number) => Math.floor(x / C) * 100003 + Math.floor(z / C);
  placedSolids.forEach((s, i) => {
    const k = key(s.x, s.z);
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k)!.push(i);
  });
  const own: Record<string, number> = { treeA: 1.5, treeB: 1.3, treeC: 1.2, snag: 1.0, rockL: 1.9, rockM: 0.9, stump: 0.8, log: 1.8 };
  const r0 = own[kind] ?? 1;
  let n = 0;
  for (let i = 0; i < out.length; i += SCATTER_STRIDE) {
    const x = out[i];
    const z = out[i + 2];
    const r = r0 * out[i + 4];
    let ok = true;
    for (let a = -1; a <= 1 && ok; a++)
      for (let b = -1; b <= 1 && ok; b++)
        for (const q of grid.get(key(x + a * C, z + b * C)) ?? []) {
          const s = placedSolids[q];
          if ((s.x - x) ** 2 + (s.z - z) ** 2 < (s.r + r) ** 2) {
            ok = false;
            break;
          }
        }
    if (!ok) continue;
    const id = placedSolids.length;
    placedSolids.push({ x, z, r });
    const k = key(x, z);
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k)!.push(id);
    for (let q = 0; q < SCATTER_STRIDE; q++) out[n + q] = out[i + q];
    n += SCATTER_STRIDE;
    const y = out[i + 1];
    const sc = out[i + 4];
    if (kind === 'treeA') w.solids.push({ kind: 'cyl', x, y, z, r: 0.34 * sc, h: 9, mat: 'wood' });
    else if (kind === 'treeB') w.solids.push({ kind: 'cyl', x, y, z, r: 0.24 * sc, h: 8, mat: 'wood' });
    else if (kind === 'treeC') w.solids.push({ kind: 'cyl', x, y, z, r: 0.2 * sc, h: 8, mat: 'wood' });
    else if (kind === 'snag') w.solids.push({ kind: 'cyl', x, y, z, r: 0.2 * sc, h: 5, mat: 'wood' });
    else if (kind === 'stump') w.solids.push({ kind: 'cyl', x, y, z, r: 0.36 * sc, h: 0.6 * sc, mat: 'wood' });
    else if (kind === 'rockL') w.solids.push({ kind: 'ell', x, y, z, r: 1.35 * sc, h: 1.0 * sc, mat: 'rock' });
    else if (kind === 'rockM') w.solids.push({ kind: 'ell', x, y, z, r: 0.55 * sc, h: 0.42 * sc, mat: 'rock' });
  }
  out.length = n;
}

/** metres from the trail edge, 0 inside, for every 1 m cell (two-pass chamfer) */
export function distanceToTrail(w: World, d: Float32Array) {
  const { nx1, nz1, edge } = w;
  for (let k = 0; k < d.length; k++) {
    const e = (edge[k] - 128) / 32;
    if (edge[k] > 0) d[k] = e >= 0 ? 0 : -e;
  }
  const D = Math.SQRT2;
  for (let j = 0; j < nz1; j++)
    for (let i = 0; i < nx1; i++) {
      const k = j * nx1 + i;
      let v = d[k];
      if (i > 0) v = Math.min(v, d[k - 1] + 1);
      if (j > 0) {
        v = Math.min(v, d[k - nx1] + 1);
        if (i > 0) v = Math.min(v, d[k - nx1 - 1] + D);
        if (i < nx1 - 1) v = Math.min(v, d[k - nx1 + 1] + D);
      }
      d[k] = v;
    }
  for (let j = nz1 - 1; j >= 0; j--)
    for (let i = nx1 - 1; i >= 0; i--) {
      const k = j * nx1 + i;
      let v = d[k];
      if (i < nx1 - 1) v = Math.min(v, d[k + 1] + 1);
      if (j < nz1 - 1) {
        v = Math.min(v, d[k + nx1] + 1);
        if (i < nx1 - 1) v = Math.min(v, d[k + nx1 + 1] + D);
        if (i > 0) v = Math.min(v, d[k + nx1 - 1] + D);
      }
      d[k] = v;
    }
}

export const surfaceName = (s: Surf) => Object.keys(Surf).find((k) => Surf[k as keyof typeof Surf] === s);
