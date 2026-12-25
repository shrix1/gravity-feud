/** The landmarks themselves, board by board. Each stands on the ground it finds: floors lie on the highest corner, posts reach down to every other. */
import * as THREE from 'three/webgpu';
import { DS } from '../../shared/line.ts';
import { clamp, mulberry32 } from '../../shared/math.ts';
import { SCALE, SIZE, type Spot } from '../../shared/places.ts';
import { Surf } from '../../shared/types.ts';
import type { World } from '../../shared/world.ts';
import { CLOTH, DARK, FRESH, GLASS, GREY, LOG, type Look, look, PAINT, PLANKS, RINGS, ROPE, RUST, SHEET, STEEL, STONE, STRAW, type V, WALL, Yard } from './places.ts';

const PANE = look(GLASS, 0x18212a, 0.12);
const TIN = look(SHEET, 0x9aa09c, 0.5, 0.45);
const HAY = look(STRAW, 0xffffff, 0.95);
const tinted = (l: Look, tint: number): Look => ({ ...l, tint });

/** Something that turns: a wheel of its own, `about` its x or z axis. */
export interface Turning {
  yard: Yard;
  at: V;
  yaw: number;
  about: 'x' | 'z';
  speed: number;
  scale: number;
}
/** A prop from the box of models that belongs to a landmark. */
export interface Extra {
  id: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** lying on its side */
  lies?: boolean;
  spot: number;
}

// ------------------------------------------------------------------ houses
interface House {
  w: number;
  d: number;
  h: number;
  /** metres of rise per metre, how far the roof reaches out over the eaves and the gables */
  pitch: number;
  over: number;
  gable: number;
  walls: Look;
  roof: Look;
  /** boards upright instead of lying */
  upright?: boolean;
  /** round logs that cross at the corners */
  logs?: boolean;
  /** side (0 front, 1 right, 2 back, 3 left), place along it, height of its middle */
  windows?: readonly (readonly [number, number, number])[];
  doors?: readonly (readonly [number, number])[];
  shutters?: number;
  trim?: number;
  chimney?: number;
  stones?: boolean;
  /** height of its floor above the frame */
  y?: number;
}
/** a point on a wall: right, up, out of it */
const on = (o: House, side: number, u: number, v: number, n: number): V => {
  const y = (o.y ?? 0) + v;
  return side === 0 ? [u, y, o.d / 2 + n] : side === 1 ? [o.w / 2 + n, y, -u] : side === 2 ? [-u, y, -o.d / 2 - n] : [-o.w / 2 - n, y, u];
};
/** a slab on a wall */
function slab(y: Yard, o: House, side: number, u: number, v: number, n: number, wide: number, high: number, thick: number, l: Look, sky = 0.9) {
  const m = on(o, side, u, v, n);
  if (side % 2) y.box(m[0], m[1], m[2], thick, high, wide, l, 0, sky);
  else y.box(m[0], m[1], m[2], wide, high, thick, l, 0, sky);
}
function house(y: Yard, o: House) {
  const { w, d, h } = o;
  const y0 = o.y ?? 0;
  const top = h + o.pitch * (d / 2);
  for (let side = 0; side < 4; side++) {
    const half = (side % 2 ? d : w) / 2;
    if (o.logs) continue;
    const a = on(o, side, -half, 0, 0);
    const b = on(o, side, half, 0, 0);
    const c = on(o, side, half, h, 0);
    const e = on(o, side, -half, h, 0);
    if (o.upright) y.quad(b, c, e, a, o.walls, [0, 0, h, half * 2], [0.95, 0.95]);
    else y.quad(a, b, c, e, o.walls, [0, 0, half * 2, h], [1, 0.85]);
  }
  if (o.logs) {
    const r = 0.15;
    for (let k = 0; k * r * 2 < h; k++) {
      const v = y0 + r + k * r * 1.95;
      for (const sd of [1, -1]) {
        y.rod([-w / 2 - 0.3, v, (sd * d) / 2], [w / 2 + 0.3, v, (sd * d) / 2], r, r * 0.94, LOG, 9, RINGS, 0.8);
        y.rod([(sd * w) / 2, v + r, -d / 2 - 0.3], [(sd * w) / 2, v + r, d / 2 + 0.3], r, r * 0.94, LOG, 9, RINGS, 0.8);
      }
    }
  }
  // gables, always of upright boards
  const gw = o.logs || o.walls.is !== PLANKS ? look(PLANKS, 0x5a4634) : o.walls;
  for (const side of [1, 3]) y.tri(on(o, side, -d / 2, h, 0), on(o, side, d / 2, h, 0), on(o, side, 0, top, 0), gw, [0, 0], [0, d], [top - h, d / 2], 0.7);
  // the roof: rows of shakes from the eaves to the ridge, or folded iron in one piece
  const len = Math.hypot(1, o.pitch) * (d / 2 + o.over);
  const n = o.roof.is === SHEET ? 1 : Math.max(3, Math.round(len / 0.44));
  const nl = Math.hypot(1, o.pitch);
  for (const sd of [1, -1]) {
    const nrm: V = [0, 1 / nl, (sd * o.pitch) / nl];
    const z: V = [0, -nrm[2], nrm[1]];
    for (let j = 0; j < n; j++) {
      const half = (len / n) * (n === 1 ? 0.5 : 0.62);
      const t = ((j + 0.5) / n) * len;
      const out = d / 2 + o.over - t / nl;
      const lift = n === 1 ? 0 : 0.022 * sd;
      const m: V = [(y.rnd() - 0.5) * 0.04, y0 + h - o.pitch * o.over + (t * o.pitch) / nl + 0.09, sd * out];
      y.block(m, [w / 2 + o.gable, 0, 0], [0, nrm[1] * 0.025, nrm[2] * 0.025], [0, z[1] * half + nrm[1] * lift, z[2] * half + nrm[2] * lift], o.roof, 1, 2);
    }
    // rafters under the overhang, and the board along the gable
    for (const g of [1, -1]) y.beam([g * (w / 2 + o.gable), y0 + h - o.pitch * o.over, sd * (d / 2 + o.over)], [g * (w / 2 + o.gable), y0 + top, 0], 0.05, 0.2, o.walls.is === PLANKS ? tinted(DARK, o.trim ?? 0x54402e) : DARK);
    if (o.stones) for (let k = 0; k < 7; k++) for (const f of [0.18, 0.62]) {
      const out = (d / 2 + o.over) * (1 - f) + (y.rnd() - 0.5) * 0.2;
      y.pillow([((k - 3) / 7) * w + (y.rnd() - 0.5) * 0.4, y0 + top - o.pitch * out + 0.17, sd * out], 0.17 + y.rnd() * 0.1, 0.1 + y.rnd() * 0.05, 0.15 + y.rnd() * 0.08, y.rnd() * 3, 0.8, look(PAINT, 0x86827a, 0.95), 8, 0.3);
    }
  }
  y.beam([-w / 2 - o.gable, y0 + top + 0.1, 0], [w / 2 + o.gable, y0 + top + 0.1, 0], 0.22, 0.06, o.roof.is === SHEET ? RUST : GREY);
  for (const [side, u] of o.doors ?? []) {
    slab(y, o, side, u, 1.02, 0.03, 1.2, 2.1, 0.14, tinted(GREY, o.trim ?? 0x6b563f));
    slab(y, o, side, u, 0.98, 0.09, 0.95, 1.92, 0.08, look(PLANKS, o.shutters ?? 0x3c2c1e), 0.8);
    slab(y, o, side, u + 0.36, 1, 0.15, 0.05, 0.16, 0.05, STEEL);
  }
  for (const [side, u, v] of o.windows ?? []) {
    const ww = 0.95;
    const hh = 1.05;
    const proud = o.logs ? 0.14 : 0.02;
    slab(y, o, side, u, v, proud, ww + 0.2, hh + 0.2, 0.1, tinted(GREY, o.trim ?? 0x6b563f));
    slab(y, o, side, u, v, proud + 0.045, ww, hh, 0.04, PANE);
    slab(y, o, side, u, v, proud + 0.06, 0.05, hh, 0.05, tinted(GREY, o.trim ?? 0x6b563f));
    slab(y, o, side, u, v + 0.12, proud + 0.06, ww, 0.05, 0.05, tinted(GREY, o.trim ?? 0x6b563f));
    if (o.shutters === undefined) continue;
    for (const sd of [1, -1]) slab(y, o, side, u + sd * (ww / 2 + 0.36), v, proud + 0.03, 0.5, hh + 0.1, 0.06, look(PLANKS, o.shutters, 0.7));
  }
  if (o.chimney !== undefined) {
    y.box(o.chimney, y0 + (top + 0.9) / 2 + 0.6, -d * 0.18, 0.75, top - 0.3, 0.65, WALL);
    y.box(o.chimney, y0 + top + 1.05, -d * 0.18, 0.95, 0.12, 0.85, look(PAINT, 0x6f6a62, 0.95));
  }
}
/** the stone foot of a house, from its floor down into the ground */
function foot(y: Yard, w: number, d: number, p: Spot, top = 0, l = WALL) {
  const low = (p.lo - p.hi) / y.k - 0.6;
  const o = { w, d } as House;
  for (let side = 0; side < 4; side++) {
    const half = (side % 2 ? d : w) / 2;
    y.quad(on(o, side, -half, low, 0), on(o, side, half, low, 0), on(o, side, half, top, 0), on(o, side, -half, top, 0), l, [0, 0, half * 2, top - low], [0.55, 0.9]);
  }
  y.quad([-w / 2, top, d / 2], [w / 2, top, d / 2], [w / 2, top, -d / 2], [-w / 2, top, -d / 2], l, [0, 0, w, d]);
}
/** posts from `top` down into the ground */
function stilts(y: Yard, xs: number[], zs: number[], top: number, thick: number, l = DARK) {
  for (const x of xs) for (const z of zs) y.beam([x, y.ground(x, z) - 0.4, z], [x, top, z], thick, thick, l, 0.85);
}
/** baulks laid on top of each other until they are level: what heavy things lie on where the ground slopes */
function crib(y: Yard, a: readonly [number, number], b: readonly [number, number], top: number) {
  const low = Math.min(y.ground(...a), y.ground(...b), y.ground((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)) - 0.25;
  for (let h = top - 0.12; h > low; h -= 0.235) {
    const o = (y.rnd() - 0.5) * 0.12;
    y.beam([a[0] + o, h, a[1] + o * 0.4], [b[0] + o, h, b[1] + o * 0.4], 0.26, 0.23, y.rnd() < 0.5 ? DARK : tinted(DARK, 0x6b5743), 0.7);
  }
}
/** four legs drawn in towards the top, with crosses between them */
function legs(y: Yard, r0: number, r1: number, top: number, thick: number, l: Look, bays: number, brace = l) {
  const foot = [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([a, b]): V => [a * r0, y.ground(a * r0, b * r0) - 0.5, b * r0]);
  const head = [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([a, b]): V => [a * r1, top, b * r1]);
  const at = (k: number, h: number): V => {
    const f = (h - foot[k][1]) / (top - foot[k][1]);
    return [foot[k][0] + (head[k][0] - foot[k][0]) * f, h, foot[k][2] + (head[k][2] - foot[k][2]) * f];
  };
  const base = Math.max(...foot.map((q) => q[1])) + 0.7;
  for (let k = 0; k < 4; k++) {
    y.beam(foot[k], head[k], thick, thick, l);
    y.box(foot[k][0], foot[k][1] + 0.42, foot[k][2], thick * 2.4, 0.5, thick * 2.4, look(PAINT, 0x8d8a83, 0.95), 0, 0.7);
    const q = (k + 1) % 4;
    for (let b = 0; b < bays; b++) {
      const h0 = base + ((top - base) * b) / bays;
      const h1 = base + ((top - base) * (b + 1)) / bays;
      y.beam(at(k, h0), at(q, h1), thick * 0.45, thick * 0.6, brace, 0.9);
      y.beam(at(q, h0), at(k, h1), thick * 0.45, thick * 0.6, brace, 0.9);
      y.beam(at(k, h1), at(q, h1), thick * 0.6, thick * 0.8, brace, 0.9);
    }
  }
}
function railing(y: Yard, x0: number, z0: number, x1: number, z1: number, at: number, l = GREY) {
  const n = Math.max(1, Math.round(Math.hypot(x1 - x0, z1 - z0) / 1.3));
  for (let i = 0; i <= n; i++) y.box(x0 + ((x1 - x0) * i) / n, at + 0.5, z0 + ((z1 - z0) * i) / n, 0.08, 1.05, 0.08, l);
  for (const h of [0.52, 1.0]) y.beam([x0, at + h, z0], [x1, at + h, z1], 0.05, 0.1, l);
}
function ladder(y: Yard, a: V, b: V, l = GREY) {
  const n = Math.round(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / 0.32);
  for (const sd of [0.24, -0.24]) y.beam([a[0] + sd, a[1], a[2]], [b[0] + sd, b[1], b[2]], 0.05, 0.08, l);
  for (let i = 1; i < n; i++) y.box(a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n, a[2] + ((b[2] - a[2]) * i) / n, 0.5, 0.05, 0.06, l);
}
function wheelOf(yard: Yard, r: number, wide: number, spokes: number, rim: Look, about: 'x' | 'z', blade?: (a: number, at: (rr: number, a: number, w: number) => V) => void) {
  const at = (rr: number, a: number, w: number): V => (about === 'z' ? [Math.cos(a) * rr, Math.sin(a) * rr, w] : [w, Math.cos(a) * rr, Math.sin(a) * rr]);
  const n = spokes * 2;
  for (const w of wide > 0.2 ? [-wide / 2, wide / 2] : [0])
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2;
      yard.beam(at(r, a, w), at(r, a + (Math.PI * 2) / n + 0.02, w), wide > 0.2 ? 0.1 : 0.03, wide > 0.2 ? 0.26 : 0.05, rim);
      if (k % 2 === 0) yard.beam(at(0.05, a, w), at(r, a, w), wide > 0.2 ? 0.1 : 0.03, wide > 0.2 ? 0.14 : 0.04, rim, 0.8);
    }
  if (blade) for (let k = 0; k < n; k++) blade((k / n) * Math.PI * 2, at);
}

// ------------------------------------------------------------------ one by one
type Builder = (y: Yard, p: Spot, sign: (text: string) => number, turning: Turning[], w: World) => void;
const spin = (w: World, y: Yard, at: V, p: Spot, about: 'x' | 'z', speed: number, turning: Turning[]) => {
  const yard = new Yard(w);
  yard.sky = y.sky;
  turning.push({ yard, at: y.world(at), yaw: p.yaw, about, speed, scale: y.k });
  return yard;
};

const BUILD: Record<Spot['k'], Builder> = {
  logs(y) {
    const r = 0.29;
    const n = 7;
    for (const z of [-1.7, 1.7]) {
      crib(y, [-2.25, z], [2.25, z], 0.06);
      for (const sd of [1, -1]) y.beam([sd * (n * r + 0.1), y.ground(sd * n * r, z) - 0.4, z], [sd * (n * r + 0.24), 1.75, z], 0.12, 0.12, GREY);
    }
    for (let j = 0; j < 5; j++)
      for (let i = 0; i < n - j; i++) {
        const x = (i - (n - j - 1) / 2) * r * 2.02 + (y.rnd() - 0.5) * 0.04;
        const h = 0.06 + r + j * r * 1.76;
        const q = r * (0.84 + y.rnd() * 0.16);
        const shift = (y.rnd() - 0.5) * 0.36;
        const l = 2.35 + y.rnd() * 0.2;
        y.rod([x, h, -l + shift], [x + (y.rnd() - 0.5) * 0.05, h, l + shift], q * 0.92, q, LOG, 11, RINGS);
      }
  },
  timber(y) {
    for (const [x0, rows] of [[-1.25, 13], [1.25, 9]] as const) {
      // each stack lies on the ground it finds
      const g = Math.max(...[-1.1, 0, 1.1].flatMap((a) => [-1.1, 0, 1.1].map((b) => y.ground(x0 + a, b))));
      for (const x of [-0.9, 0.9]) crib(y, [x0 + x, -1.15], [x0 + x, 1.15], g + 0.1);
      for (let j = 0; j < rows; j++) {
        const h = g + 0.14 + j * 0.105;
        if (j) for (const x of [-0.8, 0.8]) y.box(x0 + x, h - 0.052, 0, 0.05, 0.05, 2.2, GREY, 0, 0.6);
        for (let k = 0; k < 9; k++) y.box(x0 + (y.rnd() - 0.5) * 0.09, h, (k - 4) * 0.25, 2.25, 0.052, 0.225, tinted(FRESH, y.rnd() < 0.2 ? 0xb58a55 : 0xd0a469));
      }
    }
  },
  shed(y, p) {
    const w = 8.4;
    const d = 4.4;
    stilts(y, [-w / 2, -w / 6, w / 6, w / 2], [d / 2], 3.5, 0.2);
    stilts(y, [-w / 2, -w / 6, w / 6, w / 2], [-d / 2], 2.6, 0.2);
    y.beam([-w / 2 - 0.4, 3.5, d / 2], [w / 2 + 0.4, 3.5, d / 2], 0.16, 0.26, DARK);
    y.beam([-w / 2 - 0.4, 2.6, -d / 2], [w / 2 + 0.4, 2.6, -d / 2], 0.16, 0.26, DARK);
    for (let k = 0; k <= 6; k++) y.beam([(k / 6 - 0.5) * w, 3.72, d / 2 + 0.5], [(k / 6 - 0.5) * w, 2.62, -d / 2 - 0.5], 0.08, 0.16, DARK, 0.5);
    // sheets of iron, no two at quite the same height
    for (let k = 0; k < 9; k++) {
      const x = ((k + 0.5) / 9 - 0.5) * (w + 0.9);
      const up = (y.rnd() - 0.5) * 0.04 + (k % 2) * 0.02;
      const run = (y.rnd() - 0.5) * 0.16;
      y.block([x, 3.29 + up, run], [(w + 0.9) / 18 + 0.04, 0, 0], [0, 0.012, -0.0025], [0, 0.57, 2.72], tinted(TIN, y.rnd() < 0.3 ? 0x7f8a84 : 0x9aa09c), 1, 2);
    }
    // back wall and one end, with boards missing
    for (let k = 0; k < w / 0.24; k++) if (y.rnd() < 0.93) y.box(-w / 2 + 0.12 + k * 0.24, 1.2 + (y.rnd() - 0.5) * 0.06, -d / 2 - 0.08, 0.21, 2.7 + (p.hi - p.lo) / y.k, 0.03, GREY, 0, 0.7);
    for (let k = 0; k < d / 0.24; k++) if (y.rnd() < 0.9) y.box(-w / 2 - 0.08, 1.3 + k * 0.022, -d / 2 + 0.12 + k * 0.24, 0.03, 2.8 + k * 0.03 + (p.hi - p.lo) / y.k, 0.21, GREY, 0, 0.7);
    // what has been sawn lies in the dry
    for (const [x0, rows] of [[-1.9, 9], [1.0, 12]] as const)
      for (let j = 0; j < rows; j++) for (let k = 0; k < 7; k++) y.box(x0 + (y.rnd() - 0.5) * 0.1, 0.16 + j * 0.105, -0.9 + (k - 3) * 0.25, 2.5, 0.055, 0.225, tinted(FRESH, y.rnd() < 0.2 ? 0xb58a55 : 0xd0a469), 0, 0.6);
    stilts(y, [-2.9, -0.9, 0, 2], [-1.6, -0.2], 0.12, 0.2);
    y.board([0, 4.15, d / 2 + 0.55], 4.2, 1.05, 1);
    for (const x of [-1.6, 1.6]) y.beam([x, 3.5, d / 2 + 0.48], [x, 4.6, d / 2 + 0.48], 0.09, 0.09, DARK);
  },
  cabin(y, p) {
    const desert = y.dry;
    foot(y, 6, 4.8, p, 0.12, desert ? look(STONE, 0xa9764f, 0.95) : WALL);
    house(y, desert
      ? { w: 5.4, d: 4.2, h: 2.4, pitch: 0.5, over: 0.45, gable: 0.35, y: 0.12, walls: look(PLANKS, 0x9a7a58), upright: true, roof: tinted(TIN, 0x8f8478), windows: [[0, -1.6, 1.35], [1, 0.8, 1.35]], doors: [[0, 1.1]], trim: 0x6b4a30 }
      : { w: 5.2, d: 4, h: 2.35, pitch: 0.72, over: 0.6, gable: 0.55, y: 0.12, walls: LOG, logs: true, roof: look(PLANKS, 0x877c6c), windows: [[0, -1.45, 1.35], [1, 0.4, 1.35]], doors: [[0, 1.05]], chimney: -1.5, trim: 0xd9ceb4, shutters: 0x3d6b4a });
    // a porch over the door
    y.box(1.05, 0.2, 2.75, 2.4, 0.1, 1.3, GREY);
    for (const x of [0, 2.1]) y.beam([x, y.ground(x, 3.2) - 0.3, 3.2], [x, 2.2, 3.2], 0.13, 0.13, DARK);
    y.block([1.05, 2.42, 2.75], [1.4, 0, 0], [0, 0.03, 0.008], [0, -0.2, 0.75], look(PLANKS, 0x6c6255), 1, 2);
    bench(y, -0.75, 3.05);
    // firewood
    for (let j = 0; j < 5; j++) for (let k = 0; k < 9; k++) {
      const r = 0.08 + y.rnd() * 0.05;
      const x = -2.55 + k * 0.23 + (j % 2) * 0.1;
      y.rod([x, 0.24 + j * 0.2, 2.32], [x, 0.24 + j * 0.2, 2.62 + y.rnd() * 0.1], r, r, LOG, 6, RINGS, 0.8);
    }
  },
  lookout(y) {
    const top = 9.4;
    legs(y, 2, 1.45, top, 0.28, tinted(GREY, 0xd6c8ac), 3);
    mastFlag(y, 0, top + 3.6, 0, 0xe8431a);
    y.box(0, top + 0.06, 0, 4.6, 0.12, 4.6, look(PLANKS, 0x877b68));
    for (const [a, b, c, d] of [[-2.2, 2.2, 2.2, 2.2], [2.2, 2.2, 2.2, -2.2], [2.2, -2.2, -2.2, -2.2], [-2.2, -2.2, -2.2, 2.2]]) railing(y, a, b, c, d, top + 0.1);
    const o: House = { w: 2.9, d: 2.9, h: 2.25, pitch: 0.55, over: 0.55, gable: 0, y: top + 0.12, walls: look(PLANKS, 0xe0522c), roof: look(PLANKS, 0x7d7366) };
    // glass on all four sides above a low wall, and a roof with four slopes
    for (let side = 0; side < 4; side++) {
      slab(y, o, side, 0, 0.5, -0.05, 2.9, 1, 0.1, o.walls);
      slab(y, o, side, 0, 1.55, -0.07, 2.8, 1.1, 0.04, PANE);
      for (const u of [-1.4, -0.47, 0.47, 1.4]) slab(y, o, side, u, 1.55, -0.02, 0.09, 1.15, 0.09, tinted(GREY, 0xe6dfcc));
      slab(y, o, side, 0, 1.03, 0, 2.95, 0.09, 0.12, tinted(GREY, 0xe6dfcc));
      slab(y, o, side, 0, 2.16, 0, 2.95, 0.2, 0.12, tinted(GREY, 0xe6dfcc));
    }
    const e = 2.15;
    const h = top + 2.4;
    const cs: V[] = [[-e, h, e], [e, h, e], [e, h, -e], [-e, h, -e]];
    cs.forEach((a, i) => {
      const b = cs[(i + 1) % 4];
      y.tri(a, b, [0, h + 1.35, 0], look(PLANKS, 0x4b443b), [0, 0], [0, e * 2], [2.5, e]);
      y.beam([a[0], a[1] - 0.04, a[2]], [b[0], b[1] - 0.04, b[2]], 0.12, 0.14, tinted(GREY, 0xe6dfcc));
      y.beam(a, [0, h + 1.38, 0], 0.12, 0.05, DARK);
    });
    y.quad([-e, h - 0.08, -e], [e, h - 0.08, -e], [e, h - 0.08, e], [-e, h - 0.08, e], look(PLANKS, 0x5c5143), [0, 0, 4, 4], [0.4, 0.4]);
    ladder(y, [0.9, y.ground(0.9, 2.3), 2.3], [0.9, top + 0.1, 1.9]);
  },
  spar(y, p) {
    // a tree without branches, held up by wires, and a beam that swings trunks about
    const top = 15;
    y.rod([0, y.ground(0, 0) - 0.5, 0], [0, top, 0], 0.42, 0.22, LOG, 12, RINGS);
    for (const h of [top - 0.5, top - 1.4]) y.rod([0, h, 0], [0, h + 0.18, 0], 0.32, 0.32, RUST, 12, RUST);
    for (let k = 0; k < 5; k++) {
      const a = Math.PI + ((k - 2) / 4) * 3.3;
      // never a wire over the trail: closer in, or not at all
      const r = [11, 8, 5.5].find((q) => [0.6, 0.8, 1].every((f) => y.room(Math.sin(a) * q * f, Math.cos(a) * q * f) > 3));
      if (!r) continue;
      const x = Math.sin(a) * r;
      const z = Math.cos(a) * r;
      y.rod([0, top - 0.5, 0], [x, y.ground(x, z) + 0.3, z], 0.018, 0.018, STEEL, 4);
      y.rod([x, y.ground(x, z) - 0.2, z], [x, y.ground(x, z) + 0.55, z], 0.24, 0.22, LOG, 8, RINGS);
    }
    const reach: V = [p.side * 5.6, 8.6, 1.6];
    y.rod([p.side * 0.3, 2.2, 0.1], reach, 0.2, 0.14, LOG, 9, RINGS);
    y.rod([0, top - 1.3, 0], reach, 0.02, 0.02, STEEL, 4);
    y.rod([0, top - 1.3, 0], [p.side * 0.3, 2.3, 0.4], 0.02, 0.02, STEEL, 4);
    const [x, h, z] = reach;
    y.box(x, h - 0.4, z, 0.14, 0.5, 0.3, RUST);
    y.rod([x, h - 0.6, z], [x, 4.4, z], 0.018, 0.018, STEEL, 4);
    for (const s of [1, -1]) y.rod([x, 4.4, z], [x, 3.5, z + s * 1.5], 0.016, 0.016, STEEL, 4);
    y.rod([x, 3.25, z - 2.6], [x, 3.3, z + 2.6], 0.3, 0.26, LOG, 12, RINGS);
    // the winch
    y.box(-p.side * 1.6, 0.5, -1.2, 1.7, 0.3, 1.2, RUST);
    y.rod([-p.side * 2.2, 1.1, -1.2], [-p.side * 1, 1.1, -1.2], 0.42, 0.42, look(PAINT, 0x8a6a1c, 0.6, 0.3), 12, RUST);
    stilts(y, [-p.side * 1, -p.side * 2.2], [-1.6, -0.8], 0.5, 0.16);
  },
  mill(y, p, sign, turning, w) {
    foot(y, 9, 6.4, p, 1.5);
    house(y, { w: 8.8, d: 6.2, h: 3.4, pitch: 0.8, over: 0.6, gable: 0.6, y: 1.5, walls: look(PLANKS, 0xd2502f), upright: true, roof: look(PLANKS, 0x8c8375), windows: [[0, -3, 1.5], [0, 3, 1.5], [0, 0.2, 1.5], [1, -1.4, 1.5], [1, 1.4, 1.5]], doors: [[0, -1.4]], trim: 0xf0e8d4, chimney: 2.6 });
    for (let k = 0; k < 6; k++) y.box(-1.4, 1.4 - k * 0.25, 3.4 + k * 0.3, 1.8, 0.12, 0.34, GREY);
    y.board([0.4, 4.35, 3.18], 4.6, 0.72, sign(p.sign || 'MILLRACE LUMBER'), true, false);
    // the wheel, the wall it hangs on, and the trough that feeds it
    const r = 2.7;
    const x = p.side * 5.4;
    const hub: V = [x, 1.5, -0.6];
    y.rod([x - p.side * 1.2, 1.5, -0.6], [x + p.side * 1.1, 1.5, -0.6], 0.16, 0.16, DARK, 10, RUST);
    y.beam([x + p.side * 0.95, y.ground(x + p.side * 0.95, -0.6) - 0.6, -0.6], [x + p.side * 0.95, 1.5, -0.6], 0.34, 0.34, DARK);
    const wheel = spin(w, y, hub, p, 'x', 0.55, turning);
    wheelOf(wheel, r, 1.15, 8, tinted(DARK, 0x4d3c2b), 'x', (a, at) => {
      const m = at(r - 0.16, a, 0);
      const out: V = [0, Math.cos(a), Math.sin(a)];
      wheel.block(m, [0.56, 0, 0], [0, -out[2] * 0.03, out[1] * 0.03], [0, out[1] * 0.3, out[2] * 0.3], look(PLANKS, 0x5e4c38), 0.8, 0);
    });
    const h = 1.5 + r + 0.35;
    for (const s of [0.42, -0.42]) y.box(x + s, h + 0.18, -5.2, 0.06, 0.5, 9, GREY);
    y.box(x, h, -5.2, 0.9, 0.06, 9, GREY);
    y.box(x, h + 0.2, -5.2, 0.8, 0.02, 9, look(PAINT, 0x5b7a7c, 0.06));
    for (const z of [-3.4, -6, -9.2]) {
      stilts(y, [x - 0.55, x + 0.55], [z], h, 0.16);
      y.beam([x - 0.55, y.ground(x - 0.55, z) + 0.4, z], [x + 0.55, h - 0.3, z], 0.06, 0.14, GREY);
    }
    y.quad([x - 0.36, h - 1.1, -0.35], [x + 0.36, h - 1.1, -0.35], [x + 0.36, h + 0.2, -0.75], [x - 0.36, h + 0.2, -0.75], look(PAINT, 0xc8dcde, 0.1));
  },
  headframe(y, p, sign, turning, w) {
    const top = 11.5;
    const old = tinted(GREY, 0x7f6a52);
    // two front legs almost upright, two stays that lean against the pull of the rope
    const f = (sd: number, h: number): V => [sd * (1.95 - h * 0.075), h, 2.2 - h * 0.07];
    const b = (sd: number, h: number): V => [sd * (2.1 - h * 0.09), h, -3.9 + h * 0.36];
    for (const sd of [1, -1]) {
      y.beam([sd * 2.0, y.ground(sd * 2, 2.2) - 0.5, 2.2], f(sd, top), 0.32, 0.32, old);
      y.beam([sd * 2.2, y.ground(sd * 2.2, -3.9) - 0.5, -3.9], b(sd, top - 0.6), 0.32, 0.32, old);
      for (const h of [2.4, 5, 7.6, 10]) y.beam(f(sd, h), b(sd, h), 0.14, 0.24, old);
      for (const [h0, h1] of [[2.4, 5], [5, 7.6], [7.6, 10]]) y.beam(f(sd, h0), b(sd, h1), 0.1, 0.18, old);
    }
    for (const h of [2.4, 5, 7.6, 10]) {
      y.beam(f(1, h), f(-1, h), 0.16, 0.26, old);
      y.beam(b(1, h), b(-1, h), 0.16, 0.26, old);
    }
    for (const [h0, h1] of [[2.4, 5], [5, 7.6], [7.6, 10]]) {
      y.beam(f(1, h0), f(-1, h1), 0.1, 0.18, old);
      y.beam(f(-1, h0), f(1, h1), 0.1, 0.18, old);
    }
    // platform, sheaves and their little roof
    y.box(0, top, 0.6, 3.4, 0.14, 3.2, look(PLANKS, 0x85715a));
    railing(y, -1.65, 2.15, 1.65, 2.15, top + 0.05, old);
    railing(y, 1.65, 2.15, 1.65, -0.9, top + 0.05, old);
    railing(y, -1.65, 2.15, -1.65, -0.9, top + 0.05, old);
    for (const sd of [1, -1]) {
      for (const z of [-0.6, 1.8]) y.beam([sd * 1.3, top, z], [sd * 1.3, top + 2.6, z], 0.18, 0.18, old);
// two sheets that meet at the ridge
      const a = Math.atan2(0.75, 1.75);
      y.block([sd * 0.86, top + 2.94, 0.6], [Math.cos(a) * 0.98, -sd * Math.sin(a) * 0.98, 0], [sd * Math.sin(a) * 0.015, Math.cos(a) * 0.015, 0], [0, 0, 1.75], tinted(TIN, 0x8a7a68), 1, 0);
    }
    const wheel = spin(w, y, [0, top + 1.25, 0.9], p, 'x', 0.9, turning);
    wheelOf(wheel, 1.05, 0.5, 6, look(PAINT, 0x57301e, 0.75, 0.35), 'x');
    y.rod([-1.3, top + 1.25, 0.9], [1.3, top + 1.25, 0.9], 0.08, 0.08, RUST, 8);
    y.rod([0, top + 2.2, 0.8], [0, 2.4, -3.6], 0.02, 0.02, STEEL, 4);
    y.rod([0, top + 1.2, 1.95], [0, 1.2, 1.4], 0.02, 0.02, STEEL, 4);
    // hoist house at the back, a hopper and a tub on rails in front
    house(y, { w: 2.7, d: 2.4, h: 2.3, pitch: 0.4, over: 0.25, gable: 0.2, walls: tinted(TIN, 0x8d7763), roof: tinted(TIN, 0x7c6552), y: 0.05, upright: true });
    foot(y, 2.7, 2.4, p, 0.06, look(STONE, 0xa9764f, 0.95));
    for (const x of [-0.36, 0.36]) y.beam([x, y.ground(x, 1.3) + 0.12, 1.3], [x, y.ground(x, 4.3) + 0.12, 4.3], 0.06, 0.1, RUST);
    for (let k = 0; k < 6; k++) y.box(0, y.ground(0, 1.5 + k * 0.55) + 0.03, 1.5 + k * 0.55, 1.2, 0.12, 0.18, DARK);
    const g = y.ground(0, 3.4);
    y.box(0, g + 0.72, 3.4, 0.85, 0.6, 1.2, look(PAINT, 0x5c3a28, 0.7, 0.4));
    for (const x of [-0.36, 0.36]) for (const z of [3.05, 3.75]) y.rod([x - 0.04, g + 0.32, z], [x + 0.04, g + 0.32, z], 0.17, 0.17, RUST, 10, RUST);
    y.pillow([0, g + 1.02, 3.4], 0.38, 0.22, 0.54, 0, 0.7, look(PAINT, 0x5a4a44, 0.95), 8, 0.35);
    y.board([0, 7.1, f(1, 7)[2] + 0.2], 2.9, 0.62, sign(p.sign || 'RUSTBACK No. 4'), true, false);
  },
  tank(y, p, sign) {
    const top = 5.2;
    legs(y, 1.6, 1.3, top, 0.22, tinted(GREY, 0x7f6a52), 2);
    y.box(0, top + 0.05, 0, 3.7, 0.14, 3.7, look(PLANKS, 0x85715a));
    const r = 1.6;
    y.lathe([0, top + 0.1, 0], [[r, 0], [r * 0.97, 2.7]], look(PLANKS, 0x8c6f52), 20);
    for (const h of [0.2, 0.8, 1.5, 2.3]) y.lathe([0, top + 0.1 + h, 0], [[r * 1.0, 0], [r * 1.02, 0.02], [r * 1.02, 0.08], [r * 1.0, 0.1]], RUST, 20);
    y.lathe([0, top + 2.75, 0], [[r + 0.3, 0], [0.12, 1.05], [0, 1.05]], tinted(TIN, 0x86705c), 16);
    y.lathe([0, top + 2.72, 0], [[0, 0], [r + 0.3, 0.02]], DARK, 16, 0.4);
    ladder(y, [0, y.ground(0, 1.95), 1.95], [0, top + 2.9, 1.72]);
    y.rod([p.side * 0.9, top + 0.1, 1.2], [p.side * 0.9, top - 1.6, 1.7], 0.11, 0.11, RUST, 9);
    y.board([0, top + 1.55, r + 0.05], 2.3, 0.56, sign(p.sign || 'WATER'), true, false);
  },
  windpump(y, p, _s, turning, w) {
    const top = 9;
    legs(y, 1.15, 0.2, top, 0.09, look(PAINT, 0x8f8a80, 0.55, 0.6), 5, look(PAINT, 0x837a6e, 0.6, 0.5));
    y.box(0, top - 0.9, 0, 1.1, 0.06, 1.1, GREY);
    const wheel = spin(w, y, [0, top + 0.2, 0.55], p, 'z', 1.7, turning);
    const iron = look(PAINT, 0x9aa0a0, 0.45, 0.6);
    wheelOf(wheel, 1.42, 0.05, 9, iron, 'z', (a, at) => {
      // twisted sheets with a painted tip
      const u: V = [Math.cos(a), Math.sin(a), 0];
      const v: V = [-Math.sin(a) * 0.86, Math.cos(a) * 0.86, 0.5];
      const nn: V = [Math.sin(a) * 0.5, -Math.cos(a) * 0.5, 0.86];
      for (const [m, h, t] of [[0.86, 0.36, 0xa4a9a8], [1.36, 0.14, 0xb23a22]] as const) wheel.block(at(m, a, 0.02), [nn[0] * 0.008, nn[1] * 0.008, nn[2] * 0.008], [u[0] * h, u[1] * h, 0], [v[0] * (m * 0.145), v[1] * (m * 0.145), v[2] * (m * 0.145)], look(PAINT, t, 0.5, 0.45));
    });
    y.rod([0, top + 0.2, 0.5], [0, top + 0.2, -1.9], 0.05, 0.03, STEEL, 6);
    y.block([0, top + 0.3, -2.1], [0.01, 0, 0], [0, 0.42, 0], [0, 0, 0.6], look(PAINT, 0xb23a22, 0.6, 0.2));
    y.rod([0, top, 0], [0, y.ground(0, 0), 0], 0.03, 0.03, STEEL, 5);
    // a trough for whoever comes by
    const g = y.ground(0, 1.6);
    y.box(0, g + 0.3, 1.7, 2.2, 0.55, 0.7, look(PLANKS, 0x7a634b));
    y.box(0, g + 0.56, 1.7, 2.05, 0.04, 0.55, look(PAINT, 0x3f5a5c, 0.05));
  },
  front(y, p, sign) {
    const w = 5.8;
    const d = 4;
    const kind = Math.floor(y.rnd() * 3);
    const paint = [0xc99a62, 0x93a893, 0xcdbb9f, 0xb8683c][Math.floor(y.rnd() * 4)];
    const h = 2.9;
    foot(y, w, d + 1.5, p, 0.2, look(STONE, 0xa9764f, 0.95));
    house(y, { w, d, h, pitch: 0.42, over: 0.1, gable: 0.02, y: 0.2, walls: look(PLANKS, paint), roof: tinted(TIN, 0x8a6d55) });
    // the front pretends to be a storey taller than the house behind it
    const H = kind === 1 ? 5.1 : 4.7;
    const z = d / 2 + 0.06;
    y.box(0, 0.2 + H / 2, z, w + 0.1, H, 0.09, look(PLANKS, paint));
    if (kind === 1) y.box(0, 0.2 + H + 0.35, z, w * 0.5, 0.7, 0.09, look(PLANKS, paint));
    if (kind === 2) for (const sd of [1, -1]) y.box(sd * (w / 2 - 0.4), 0.2 + H + 0.2, z, 0.8, 0.4, 0.09, look(PLANKS, paint));
    const trim = tinted(GREY, 0xc9b896);
    y.box(0, 0.2 + H + (kind === 1 ? 0.72 : 0.04), z + 0.08, kind === 1 ? w * 0.55 : w + 0.4, 0.16, 0.34, trim);
    y.box(0, 0.2 + H - 0.42, z + 0.07, w + 0.2, 0.08, 0.16, trim);
    y.board([0, 0.2 + 3.72, z + 0.1], 4.4, 0.62, sign(p.sign || 'SALOON'), true, false);
    // boardwalk and porch
    y.box(0, 0.2, d / 2 + 0.95, w, 0.1, 1.7, look(PLANKS, 0x8b755c));
    for (const x of [-w / 2 + 0.12, -w / 6, w / 6, w / 2 - 0.12]) y.beam([x, 0.2, d / 2 + 1.65], [x, 2.75, d / 2 + 1.65], 0.12, 0.12, trim);
    y.block([0, 2.98, d / 2 + 0.95], [w / 2 + 0.15, 0, 0], [0, 0.02, 0.005], [0, -0.22, 0.95], tinted(TIN, 0x8a6d55), 1, 2);
    y.beam([-w / 2, 2.72, d / 2 + 1.65], [w / 2, 2.72, d / 2 + 1.65], 0.1, 0.18, trim);
    const o: House = { w, d: d + 0.2, h, pitch: 0, over: 0, gable: 0, walls: GREY, roof: GREY, y: 0.2 };
    slab(y, o, 0, 0.1, 1.05, 0, 1.3, 2.1, 0.06, trim);
    slab(y, o, 0, 0.1, 1.05, 0.03, 1.05, 1.95, 0.05, look(PAINT, 0x120d0a, 1));
    for (const u of [-1.85, 1.95]) {
      slab(y, o, 0, u, 1.5, 0, 1.3, 1.35, 0.06, trim);
      slab(y, o, 0, u, 1.5, 0.03, 1.12, 1.15, 0.05, PANE);
      // nobody has lived here for a long time
      if (y.rnd() < 0.7) for (let k = 0; k < 3; k++) {
        const m = on(o, 0, u, 1.15 + k * 0.36, 0.1);
        y.beam([m[0] - 0.72, m[1] + (y.rnd() - 0.5) * 0.3, m[2]], [m[0] + 0.72, m[1] + (y.rnd() - 0.5) * 0.3, m[2]], 0.03, 0.17, GREY);
      }
    }
  },
  camp(y, p) {
    const cloths = y.dry ? [0xd9611e, 0xe0b23a, 0x2f6f86, 0xd9611e, 0x8f2f25] : [0xe2581a, 0xe8b422, 0xd43a22, 0xe2581a, 0x1f6a8c];
    const spots: [number, number, number][] = [[-5.6, 1.4, 0.3], [-2.9, -2.1, -0.4], [0.4, -2.7, 0.1], [3.6, -1.8, 0.5], [6, 1.2, -0.3]];
    spots.forEach(([x, z, turn], i) => dome(y, x, z, turn, 1.3 + y.rnd() * 0.25, 1.3 + y.rnd() * 0.15, cloths[i]));
    // a sail over the kitchen
    const c = look(CLOTH, y.dry ? 0xe3d6b4 : 0x2f7d86, 0.9);
    const feet: V[] = [[-1.7, 0, 3.6], [1.9, 0, 3.7], [1.7, 0, 0.8], [-1.6, 0, 0.7]];
    const tops = feet.map(([x, , z], i): V => [x, y.ground(x, z) + (i < 2 ? 2.5 : 2), z]);
    tops.forEach((t, i) => {
      y.rod([feet[i][0], y.ground(feet[i][0], feet[i][2]) - 0.2, feet[i][2]], t, 0.035, 0.03, DARK, 6);
      const out: V = [t[0] * 1.75, 0, 2.2 + (t[2] - 2.2) * 1.9];
      y.rod(t, [out[0], y.ground(out[0], out[2]), out[2]], 0.009, 0.009, ROPE, 4);
    });
    const mid: V = [0.05, Math.max(...tops.map((t) => t[1])) + 0.35, 2.2];
    for (let i = 0; i < 4; i++) y.cloth(tops[i], tops[(i + 1) % 4], mid, null, c);
    // the fire
    const g = y.ground(-3, 3.2);
    for (let k = 0; k < 9; k++) y.pillow([-3 + Math.cos(k * 0.7) * 0.55, g + 0.08, 3.2 + Math.sin(k * 0.7) * 0.55], 0.15, 0.12, 0.13, k, 0.8, look(PAINT, 0x7c746a, 0.95), 6, 0.3);
    for (let k = 0; k < 4; k++) y.rod([-3 + Math.cos(k * 1.6) * 0.42, g + 0.06, 3.2 + Math.sin(k * 1.6) * 0.42], [-3 - Math.cos(k * 1.6) * 0.1, g + 0.32, 3.2 - Math.sin(k * 1.6) * 0.1], 0.055, 0.045, tinted(LOG, 0x6a5a50), 6, RINGS);
    // pennants on a line between two masts
    const a: V = [-7, y.ground(-7, 3.9) + 3.4, 3.9];
    const b: V = [7, y.ground(7, 3.9) + 3.4, 3.9];
    for (const m of [a, b]) y.rod([m[0], m[1] - 3.8, m[2]], m, 0.045, 0.035, DARK, 6);
    bunting(y, a, b, 0.7);
    void p;
  },
  hut(y, p) {
    foot(y, 7.4, 5.6, p, 0.9);
    house(y, { w: 7, d: 5.2, h: 2.5, pitch: 0.42, over: 0.95, gable: 0.8, y: 0.9, walls: look(PLANKS, 0x7d5535), roof: look(PLANKS, 0x8b8377), windows: [[0, -2.5, 1.35], [0, 2.4, 1.35], [1, 0, 1.35], [3, 0, 1.35]], doors: [[0, 0]], shutters: 0xa02c20, trim: 0xe9e3d3, chimney: 1.9, stones: true });
    // steps, a bench along the wall, flowers under the windows
    for (let k = 0; k < 4; k++) y.box(0, 0.78 - k * 0.24, 2.95 + k * 0.32, 1.7, 0.2, 0.36, look(PAINT, 0x8d877c, 0.95));
    for (const x of [-2.5, 2.4]) {
      y.box(x, 1.52, 2.82, 1.25, 0.18, 0.22, GREY);
      y.pillow([x, 1.68, 2.84], 0.6, 0.13, 0.14, 0, 0.5, look(PAINT, 0xc22f24, 0.9), 10, 0.4);
    }
    y.board([0, 3.18, 2.68], 2.7, 0.42, 7, false, false);
    mast(y, -4.6, 3, 5.4, 0xd42d20);
  },
  hay(y) {
    for (const [x, z, yaw] of [[-3.2, 0.2, 0.2], [-1.3, -0.3, 1.2], [0.9, 0.3, 0.5]] as const) {
      const g = Math.max(y.ground(x - 0.4, z), y.ground(x + 0.4, z));
      const a: V = [Math.cos(yaw) * 0.62, 0, -Math.sin(yaw) * 0.62];
      y.rod([x - a[0], g + 0.68, z - a[2]], [x + a[0], g + 0.68, z + a[2]], 0.72, 0.72, HAY, 18, HAY);
      for (const t of [-0.35, 0, 0.35]) y.rod([x + a[0] * (t - 0.02), g + 0.68, z + a[2] * (t - 0.02)], [x + a[0] * (t + 0.02), g + 0.68, z + a[2] * (t + 0.02)], 0.727, 0.727, ROPE, 18);
    }
    for (const [x, z, j] of [[2.9, 0, 0], [3.9, 0.1, 0], [3.4, 0, 1], [2.9, -0.55, 0], [3.9, -0.5, 0]]) y.pillow([x, y.ground(x, z) + 0.24 + j * 0.45, z], 0.47, 0.24, 0.25, (y.rnd() - 0.5) * 0.12, 0.2, HAY, 12, 0.03);
  },
  barrier(y) {
    // rows of steel and larch that hold the snow
    const steel = look(PAINT, 0x6e5344, 0.7, 0.45);
    for (let k = 0; k < 5; k++) {
      const x = (k - 2) * 3.05;
      const g = (y.ground(x - 1.2, 0) + y.ground(x + 1.2, 0)) / 2;
      const lean = 0.5;
      for (const sd of [1.05, -1.05]) {
        const h = y.ground(x + sd, 0.3);
        y.beam([x + sd, h - 0.4, 0.3], [x + sd, g + 2.9, 0.3 - lean], 0.12, 0.16, steel);
        y.beam([x + sd, y.ground(x + sd, 1.1) - 0.3, 1.1], [x + sd, g + 1.7, 0.02], 0.08, 0.12, steel);
      }
      for (let j = 0; j < 7; j++) {
        const t = 0.45 + j * 0.38;
        y.rod([x - 1.45, g + t, 0.18 - (lean * t) / 2.9], [x + 1.45, g + t + (y.rnd() - 0.5) * 0.04, 0.18 - (lean * t) / 2.9], 0.075, 0.07, tinted(LOG, 0xd9d0c4), 7, RINGS);
      }
    }
  },
  station(y) {
    // a lattice mast in red and white, wires, a cabinet and a panel towards the sun
    const top = 9.5;
    const g = Math.min(y.ground(0.5, 0.5), y.ground(-0.5, -0.5));
    const at = (k: number, h: number): V => {
      const a = (k / 3) * Math.PI * 2 + 0.5;
      const r = 0.46 - (h / top) * 0.14;
      return [Math.sin(a) * r, h, Math.cos(a) * r];
    };
    const n = 11;
    for (let j = 0; j < n; j++) {
      const h0 = j ? g + ((top - g) * j) / n : g - 0.4;
      const h1 = g + ((top - g) * (j + 1)) / n;
      const c = look(PAINT, j % 4 < 2 ? 0xd13a22 : 0xeeeae0, 0.5, 0.2);
      for (let k = 0; k < 3; k++) {
        y.rod(at(k, h0), at(k, h1), 0.055, 0.055, c, 6);
        y.rod(at(k, h0), at((k + 1) % 3, h1), 0.032, 0.032, c, 5);
      }
    }
    y.box(0, g + 0.1, 0, 1.6, 0.5, 1.6, look(PAINT, 0x9a968e, 0.95));
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI * 2 + 0.5;
      const r = [4.6, 3.4, 2.4].find((q) => y.room(Math.sin(a) * q, Math.cos(a) * q) > 3);
      if (!r) continue;
      const x = Math.sin(a) * r;
      const z = Math.cos(a) * r;
      for (const h of [top - 0.4, top * 0.55]) y.rod([0, h, 0], [x, y.ground(x, z), z], 0.012, 0.012, STEEL, 4);
      y.box(x, y.ground(x, z), z, 0.4, 0.3, 0.4, look(PAINT, 0x9a968e, 0.95));
    }
    y.rod([0, top, 0], [0, top + 1.1, 0], 0.03, 0.012, STEEL, 6);
    y.beam([-1, top - 0.2, 0], [1, top - 0.2, 0], 0.05, 0.05, STEEL);
    for (const x of [-1, 1]) {
      y.rod([x, top - 0.2, 0], [x, top + 0.25, 0], 0.02, 0.02, STEEL, 5);
      y.lathe([x, top + 0.25, 0], [[0.03, 0], [0.16, 0.05], [0.16, 0.13], [0, 0.16]], look(PAINT, 0xeeeae0, 0.5), 10);
    }
    y.lathe([0, 5.2, 0.4], [[0.05, 0], [0.42, 0.14], [0.45, 0.2]], look(PAINT, 0xe8e6e0, 0.5), 14);
    y.block([0, 2.9, 0.75], [0.75, 0, 0], [0, 0.018, 0.02], [0, -0.4, 0.36], look(GLASS, 0x101c3a, 0.12, 0.2));
    y.box(1.15, y.ground(1.15, 0.4) + 0.75, 0.4, 0.7, 1.5, 0.6, look(PAINT, 0xd9dcdc, 0.5, 0.2));
  },
  chalet(y, p) {
    foot(y, 8, 7, p, 0.15);
    const plaster = look(PAINT, 0xd4cdbd, 0.95);
    const kind = Math.floor(y.rnd() * 3);
    const sh = [0x2f5a3a, 0x9c2c20, 0x39536b][kind];
    const wood = [0x8a5a35, 0x74533a, 0x9a6a40][kind];
    const low: House = { w: 7.4, d: 6.4, h: 2.7, pitch: 0, over: 0, gable: 0, y: 0.15, walls: plaster, roof: GREY };
    for (let side = 0; side < 4; side++) {
      const half = (side % 2 ? low.d : low.w) / 2;
      y.quad(on(low, side, -half, 0, 0), on(low, side, half, 0, 0), on(low, side, half, 2.7, 0), on(low, side, -half, 2.7, 0), plaster, [0, 0, 1, 1], [0.75, 0.6]);
    }
    // the gable looks at the trail, as they do: the upper floor is built a quarter turned
    const q = y.turned(Math.PI / 2);
    house(y, { w: 6.6, d: 7.6, h: 2.5, pitch: 0.42, over: 1.1, gable: 1.3, y: 2.85, walls: look(PLANKS, wood), roof: look(PLANKS, 0x6f675d), windows: [[3, -2.1, 1.3], [3, 0, 1.3], [3, 2.1, 1.3], [0, -1.5, 1.3], [0, 1.6, 1.3], [2, 0, 1.3]], shutters: sh, trim: 0xefe8d8, chimney: 1.6, stones: kind !== 1 });
    y.turned(q);
    house(y, { ...low, h: 0.01, walls: plaster, roof: GREY, windows: [[0, -2.2, 1.45], [0, 2.3, 1.45], [1, 1, 1.45], [3, -1, 1.45]], doors: [[0, 0.1]], shutters: sh, trim: 0xefe8d8 });
    bench(y, -0.95, 3.6);
    // balcony with flowers
    const z = 3.2 + 1.15;
    y.box(0, 2.82, 3.2 + 0.62, 7.6, 0.12, 1.25, GREY);
    y.box(0, 3.32, z, 7.6, 0.78, 0.05, look(PLANKS, wood));
    y.beam([-3.8, 3.76, z], [3.8, 3.76, z], 0.12, 0.08, GREY);
    for (let k = 0; k < 5; k++) y.pillow([(k - 2) * 1.5, 3.72, z + 0.14], 0.66, 0.16, 0.15, 0, 0.5, look(PAINT, k % 2 ? 0xd63f74 : 0xc22f24, 0.9), 10, 0.45);
  },
  chapel(y, p) {
    foot(y, 5.2, 9.4, p, 0.1);
    const plaster = look(PAINT, 0xd9d4c8, 0.95);
    const q = y.turned(Math.PI / 2);
    house(y, { w: 6.4, d: 4.8, h: 3.4, pitch: 1.05, over: 0.35, gable: 0.2, y: 0.1, walls: plaster, roof: look(PLANKS, 0x5b5148), windows: [[0, -1.6, 1.9], [0, 1.2, 1.9], [2, -1.6, 1.9], [2, 1.2, 1.9]], trim: 0xb9b1a0 });
    y.turned(q);
    // the tower stands in front, its spire is what one sees first
    const t: House = { w: 2.5, d: 2.5, h: 8.2, pitch: 0, over: 0, gable: 0, y: 0.1, walls: plaster, roof: GREY };
    const z = 3.4;
    for (let side = 0; side < 4; side++) {
      const c = (u: number, v: number): V => {
        const m = on(t, side, u, v, 0);
        return [m[0], m[1], m[2] + z];
      };
      y.quad(c(-1.25, -1), c(1.25, -1), c(1.25, 8.2), c(-1.25, 8.2), plaster, [0, 0, 1, 1], [0.8, 0.9]);
      const m = on(t, side, 0, 6.9, 0.02);
      y.box(m[0], m[1], m[2] + z, side % 2 ? 0.08 : 0.75, 1.3, side % 2 ? 0.75 : 0.08, look(PAINT, 0x1c1815, 1));
      const s = on(t, side, 0, 7.72, 0.02);
      y.box(s[0], s[1], s[2] + z, side % 2 ? 0.12 : 1, 0.12, side % 2 ? 1 : 0.12, look(PAINT, 0xb9b1a0, 0.95));
    }
    const e = 1.55;
    const cs: V[] = [[-e, 8.25, z + e], [e, 8.25, z + e], [e, 8.25, z - e], [-e, 8.25, z - e]];
    cs.forEach((a, i) => y.tri(a, cs[(i + 1) % 4], [0, 13.6, z], look(PLANKS, 0x7d3b2a), [0, 0], [0, e * 2], [5.6, e]));
    y.quad(cs[3], cs[2], cs[1], cs[0], DARK, [0, 0, 1, 1], [0.4, 0.4]);
    y.rod([0, 13.4, z], [0, 14.6, z], 0.03, 0.02, STEEL, 6);
    y.pillow([0, 14, z], 0.13, 0.13, 0.13, 0, 1, look(PAINT, 0xd8a62c, 0.3, 0.8), 10);
    const o: House = { w: 2.5, d: 2.5, h: 1, pitch: 0, over: 0, gable: 0, y: 0.1, walls: plaster, roof: GREY };
    const door = on(o, 0, 0, 1.1, 0.03);
    y.box(door[0], door[1], door[2] + z, 1.15, 2.2, 0.1, look(PLANKS, 0x4c3422));
  },
};

function dome(y: Yard, x: number, z: number, turn: number, r: number, h: number, tint: number) {
  const n = 16;
  const m = 6;
  const main = look(CLOTH, tint, 0.8);
  const dark = look(CLOTH, new THREE.Color(tint).multiplyScalar(0.45).getHex(), 0.85);
  const at = (k: number, j: number): V => {
    const a = (k / n) * Math.PI * 2;
    // square on the ground, round at the top
    const f = (j / m) * (Math.PI / 2);
    const sq = 1 / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a))) ** (0.75 * (1 - j / m));
    const q = r * Math.cos(f) ** 0.85 * sq;
    const X = x + Math.cos(a + turn) * q;
    const Z = z + Math.sin(a + turn) * q;
    const g = y.ground(X, Z) - 0.05;
    const c = y.ground(x, z);
    return [X, g + (c - g) * (j / m) + h * Math.sin(f) ** 0.9, Z];
  };
  for (let k = 0; k < n; k++)
    for (let j = 0; j < m; j++) {
      const door = (k === 3 || k === 4) && j < 4;
      const l = door || j === 0 ? dark : main;
      if (j === m - 1) y.tri(at(k + 1, j), at(k, j), at(k, m), l, [0, 0], [1, 0], [0, 1]);
      else y.quad(at(k + 1, j), at(k, j), at(k, j + 1), at(k + 1, j + 1), l);
    }
  // the poles stand out as ribs, two lines hold it down
  for (const k of [2, 6, 10, 14]) for (let j = 0; j < m; j++) y.rod(at(k, j), at(k, j + 1), 0.022, 0.022, look(PAINT, 0x23262a, 0.5), 4);
  for (const k of [0, 8]) {
    const a = at(k, 3);
    const o: V = [x + (a[0] - x) * 2, 0, z + (a[2] - z) * 2];
    y.rod(a, [o[0], y.ground(o[0], o[2]), o[2]], 0.008, 0.008, ROPE, 4);
  }
}
/** little flags on a sagging line */
export function bunting(y: Yard, a: V, b: V, sag: number) {
  const n = Math.max(4, Math.round(Math.hypot(b[0] - a[0], b[2] - a[2]) / 0.42));
  const at = (t: number): V => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - sag * 4 * t * (1 - t), a[2] + (b[2] - a[2]) * t];
  const c = [0xe8431a, 0xf1eee6, 0x1f6a8c, 0xe8b422, 0x2f7a43];
  for (let i = 0; i < n; i++) {
    const p = at(i / n);
    const q = at((i + 1) / n);
    y.rod(p, q, 0.007, 0.007, ROPE, 3);
    const e = at((i + 0.86) / n);
    y.cloth(p, e, [(p[0] + e[0]) / 2 + (y.rnd() - 0.5) * 0.1, (p[1] + e[1]) / 2 - 0.36, (p[2] + e[2]) / 2 + (y.rnd() - 0.5) * 0.16], null, look(CLOTH, c[i % c.length], 0.85));
  }
}
/** a flag that stands in the wind on top of something */
function mastFlag(y: Yard, x: number, top: number, z: number, tint: number) {
  y.rod([x, top - 1.6, z], [x, top + 1.7, z], 0.035, 0.025, STEEL, 6);
  const at = (u: number, v: number): V => [x + u, top + 1.65 - v - u * 0.1, z + Math.sin(u * 3.4) * 0.16];
  for (let k = 0; k < 6; k++) y.cloth(at(k * 0.32, 1.15), at((k + 1) * 0.32, 1.15), at((k + 1) * 0.32, 0), at(k * 0.32, 0), look(CLOTH, k % 6 < 2 ? 0xf1eee6 : tint, 0.8));
}
function bench(y: Yard, x: number, z: number) {
  const g = Math.max(y.ground(x - 0.6, z), y.ground(x + 0.6, z));
  for (const d of [-0.1, 0.1]) y.box(x, g + 0.44, z + d, 1.5, 0.045, 0.18, GREY);
  y.box(x, g + 0.78, z - 0.24, 1.5, 0.16, 0.04, GREY);
  for (const u of [-0.6, 0.6]) {
    y.beam([x + u, y.ground(x + u, z) - 0.15, z + 0.12], [x + u, g + 0.42, z + 0.1], 0.07, 0.07, DARK);
    y.beam([x + u, y.ground(x + u, z) - 0.15, z - 0.16], [x + u, g + 0.86, z - 0.25], 0.07, 0.07, DARK);
  }
}
function mast(y: Yard, x: number, z: number, h: number, tint: number) {
  const g = y.ground(x, z);
  y.rod([x, g - 0.3, z], [x, g + h, z], 0.05, 0.035, look(PAINT, 0xe8e4d8, 0.5), 7);
  const at = (u: number, v: number): V => [x + u, g + h - 0.1 - v - u * 0.16, z + Math.sin(u * 4) * 0.12];
  for (let k = 0; k < 5; k++) y.cloth(at(k * 0.3, 0.95), at((k + 1) * 0.3, 0.95), at((k + 1) * 0.3, 0), at(k * 0.3, 0), look(CLOTH, tint, 0.8));
}

/** Everything that stands on this mountain. `sign` gives the row of a text on the sheet of painted signs. */
export function landmarks(w: World, y: Yard, sign: (text: string) => number): Turning[] {
  const turning: Turning[] = [];
  y.dry = w.def.biome === 'canyon';
  for (const p of w.spots) {
    y.rnd = mulberry32(p.seed);
    const k = clamp(Math.round(p.z - w.hf.z0), 0, w.nz1 - 1) * w.nx1 + clamp(Math.round(p.x - w.hf.x0), 0, w.nx1 - 1);
    y.sky = 1 - 0.45 * (w.canopy[k] / 255);
    y.snow = w.def.biome === 'highline' && w.zone[k] === 8 && w.lines[0].surf[Math.round(p.s / DS)] === Surf.SNOW ? 0.9 : 0;
    y.frame(p.x, p.hi, p.z, p.yaw, SCALE[p.k]);
    BUILD[p.k](y, p, sign, turning, w);
  }
  y.sky = 1;
  y.snow = 0;
  return turning;
}

/** barrels, crates and tables that belong to a kind of place: id, right, out of its front, yaw, lying */
const EXTRAS: Partial<Record<Spot['k'], [string, number, number, number, boolean?][]>> = {
  shed: [['barrel_steel', 3.5, 1.2, 0], ['barrel_steel', 3.6, 0.4, 1], ['crate_a', -3.4, 1.4, 0.4]],
  cabin: [['barrel_wood', 3.2, 2.7, 0]],
  mill: [['barrel_wood', 3.6, 3.9, 0], ['barrel_wood', 4.3, 3.6, 1], ['crate_a', 2.4, 4, 0.3]],
  headframe: [['barrel_steel', 2.9, 1, 0], ['barrel_steel', 3.2, 1.8, 2], ['barrel_steel', 3.6, 0.6, 0.6, true], ['generator', -3, 0.6, 1.4]],
  tank: [['barrel_wood', 1.9, 2.2, 0], ['barrel_wood', 2.6, 1.8, 1]],
  front: [['barrel_wood', 2.3, 2.75, 0], ['crate_b', -2.3, 2.7, 1.5]],
  camp: [['crate_a', 0.6, 2.5, 0.3], ['crate_a', -0.6, 1.6, 1.4], ['barrel_steel', 1.5, 1.4, 0]],
  hut: [['picnic_table', 3.4, 5, 0.2], ['picnic_table', -3.2, 5.2, -0.15]],
};
export function extras(w: World): Extra[] {
  const out: Extra[] = [];
  w.spots.forEach((p, spot) => {
    const c = Math.cos(p.yaw);
    const s = Math.sin(p.yaw);
    const k = SCALE[p.k];
    for (const [id, a, b, yaw, lies] of (EXTRAS[p.k] ?? []).map((q) => [q[0], q[1] * k, q[2] * k, q[3], q[4]] as const)) {
      const x = p.x + c * a + s * b;
      const z = p.z - s * a + c * b;
      const inside = Math.abs(a) < SIZE[p.k][0] / 2 && Math.abs(b) < SIZE[p.k][1] / 2 && (p.k === 'front' || p.k === 'cabin');
      out.push({ id, x, y: inside ? p.hi + (p.k === 'front' ? 0.25 : 0.12) * k : w.hf.h(x, z) - 0.03, z, yaw: p.yaw + yaw, lies, spot });
    }
  });
  return out;
}
