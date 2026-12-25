/**
 * What people have built beside the courses: huts, towers, log piles, camps, bales. Every board, pole and rope of a mountain goes into
 * one mesh with one material that knows a dozen surfaces, so all of it together costs a single draw. Only what turns is on its own.
 */
import * as THREE from 'three/webgpu';
import { hash2, lerp, mulberry32 } from '../../shared/math.ts';
import type { World } from '../../shared/world.ts';
import type { Models } from './models.ts';
import { type N, rgb, T } from './tsl.ts';
import { uWet } from './weather.ts';

export type V = readonly [number, number, number];
/** what a surface is made of; the shader draws the rest */
export const PAINT = 0;
export const WOOD = 1;
export const BARK = 2;
export const CUT = 3;
export const CLOTH = 4;
export const STONE = 5;
export const STRAW = 6;
export const SHEET = 7;
export const PRINT = 8;
export const SIGN = 9;
export const PLANKS = 10;
export const GLASS = 11;
/** glows in its own colour when lamps are lit */
export const LAMP = 12;

export interface Look {
  is: number;
  tint: number;
  rough?: number;
  metal?: number;
}
export const look = (is: number, tint: number, rough = 0.85, metal = 0): Look => ({ is, tint, rough, metal });
export const GREY = look(WOOD, 0x8f8676);
export const DARK = look(WOOD, 0x54402e);
export const FRESH = look(WOOD, 0xc79a5e);
export const LOG = look(BARK, 0xffffff, 0.95);
export const RINGS = look(CUT, 0xffffff);
export const STEEL = look(PAINT, 0x8b9094, 0.42, 0.75);
export const RUST = look(PAINT, 0x5a3422, 0.8, 0.3);
export const ROPE = look(PAINT, 0xc9bb98, 0.95);
export const WALL = look(STONE, 0x9a9284, 0.95);

/** Small things stay out of the farthest of the sun's three shadow maps, where nobody could make out their shadow (compare CastLayers in foliage.ts). */
export class NearShadow extends THREE.Layers {
  test(l: THREE.Layers) {
    return l.mask === 1 || (0b0110 & l.mask) !== 0;
  }
}

const C = new THREE.Color();
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: V) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: V, k = 1): V => {
  const l = len(a) || 1;
  return [(a[0] / l) * k, (a[1] / l) * k, (a[2] / l) * k];
};
const mix = (a: V, b: V, t: number): V => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

export class Yard {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly uv: number[] = [];
  private readonly tint: number[] = [];
  private readonly info: number[] = [];
  private readonly idx: number[] = [];
  private readonly w: World;
  private o: V = [0, 0, 0];
  private c = 1;
  private s = 0;
  /** size of a metre in this frame */
  k = 1;
  rnd: () => number;
  /** how much light from the sky arrives here, 0..1; how much snow lies on it, 0..1 */
  sky = 1;
  snow = 0;
  /** desert: things are built differently there */
  dry = false;

  constructor(w: World) {
    this.w = w;
    this.rnd = mulberry32(w.def.seed + 88);
  }
  /** From now on: y up from `y`, z out of its front, x to the right of whoever looks at that front. */
  frame(x: number, y: number, z: number, yaw: number, k = 1) {
    this.o = [x, y, z];
    this.k = k;
    this.c = Math.cos(yaw);
    this.s = Math.sin(yaw);
  }
  /** Turns the frame about its middle; returns the angle that undoes it. */
  turned(a: number) {
    const yaw = Math.atan2(this.s, this.c) + a;
    this.c = Math.cos(yaw);
    this.s = Math.sin(yaw);
    return -a;
  }
  world(p: V): V {
    const { k, c, s, o } = this;
    return [o[0] + (c * p[0] + s * p[2]) * k, o[1] + p[1] * k, o[2] + (c * p[2] - s * p[0]) * k];
  }
  /** height of the ground at a place of the frame, seen from its zero */
  ground(x: number, z: number) {
    const p = this.world([x, 0, z]);
    return (this.w.hf.h(p[0], p[2]) - this.o[1]) / this.k;
  }
  /** metres to the edge of the nearest trail or shortcut, at most 4 */
  room(x: number, z: number) {
    const { w } = this;
    const p = this.world([x, 0, z]);
    const i = Math.round(p[0] - w.hf.x0);
    const j = Math.round(p[2] - w.hf.z0);
    return i < 0 || j < 0 || i >= w.nx1 || j >= w.nz1 ? 4 : (128 - w.edge[j * w.nx1 + i]) / 32;
  }
  private put(p: V, n: V, u: number, v: number, l: Look, sky: number, id: number) {
    const q = this.world(p);
    this.pos.push(q[0], q[1], q[2]);
    this.nor.push(this.c * n[0] + this.s * n[2], n[1], -this.s * n[0] + this.c * n[2]);
    this.uv.push(u, v);
    C.set(l.tint);
    this.tint.push(C.r, C.g, C.b, sky * this.sky);
    this.info.push(l.is + this.snow * 0.4, l.rough ?? 0.85, l.metal ?? 0, id);
    return this.pos.length / 3 - 1;
  }
  /** Four corners, the way round that a clock runs backwards when seen from outside. `uv`: at a and at c. */
  quad(a: V, b: V, c: V, d: V, l: Look, uv: readonly [number, number, number, number] = [0, 0, 1, 1], sky: readonly [number, number] = [1, 1], id = this.rnd()) {
    const n = unit(cross(sub(b, a), sub(d, a)));
    const i = this.put(a, n, uv[0], uv[1], l, sky[0], id);
    this.put(b, n, uv[2], uv[1], l, sky[0], id);
    this.put(c, n, uv[2], uv[3], l, sky[1], id);
    this.put(d, n, uv[0], uv[3], l, sky[1], id);
    this.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }
  tri(a: V, b: V, c: V, l: Look, ua: readonly [number, number], ub: readonly [number, number], uc: readonly [number, number], sky = 1) {
    const n = unit(cross(sub(b, a), sub(c, a)));
    const id = this.rnd();
    const i = this.put(a, n, ua[0], ua[1], l, sky, id);
    this.put(b, n, ub[0], ub[1], l, sky, id);
    this.put(c, n, uc[0], uc[1], l, sky, id);
    this.idx.push(i, i + 1, i + 2);
  }
  /** A block given by its middle and three half axes; the grain runs along the longest. */
  block(m: V, x: V, y: V, z: V, l: Look, sky = 1, grain = -1) {
    const ax = [x, y, z];
    const L = ax.map(len);
    const g = grain >= 0 ? grain : L.indexOf(Math.max(...L));
    const id = this.rnd();
    for (let f = 0; f < 3; f++)
      for (const sd of [1, -1]) {
        const p = (f + 1) % 3;
        const q = (f + 2) % 3;
        const n = unit(ax[f], sd);
        const from = this.pos.length / 3;
        for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
          const v: V = [0, 1, 2].map((k) => m[k] + ax[f][k] * sd + ax[p][k] * a + ax[q][k] * b) as unknown as V;
          // along the grain first, or across both ways at the ends
          const along = p === g ? a * L[p] : q === g ? b * L[q] : a * L[p] * 0.2;
          const over = p === g ? b * L[q] : a * L[p];
          this.put(v, n, along, over + f * 0.37, l, n[1] < -0.6 ? sky * 0.45 : sky, id);
        }
        if (sd > 0) this.idx.push(from, from + 1, from + 2, from, from + 2, from + 3);
        else this.idx.push(from, from + 2, from + 1, from, from + 3, from + 2);
      }
  }
  box(x: number, y: number, z: number, lx: number, ly: number, lz: number, l: Look, yaw = 0, sky = 1) {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    this.block([x, y, z], [(c * lx) / 2, 0, (-s * lx) / 2], [0, ly / 2, 0], [(s * lz) / 2, 0, (c * lz) / 2], l, sky);
  }
  /** a squared timber from a to b, `wide` sideways and `high` upwards */
  beam(a: V, b: V, wide: number, high: number, l: Look, sky = 1) {
    const d = sub(b, a);
    const side = unit(Math.abs(d[1]) > 0.98 * len(d) ? [1, 0, 0] : cross([0, 1, 0], d));
    const up = unit(cross(d, side));
    this.block(mix(a, b, 0.5), [side[0] * (wide / 2), side[1] * (wide / 2), side[2] * (wide / 2)], [up[0] * (high / 2), up[1] * (high / 2), up[2] * (high / 2)], [d[0] / 2, d[1] / 2, d[2] / 2], l, sky, 2);
  }
  /** Something round from a to b. */
  rod(a: V, b: V, r0: number, r1: number, l: Look, sides = 8, caps: Look | null = null, sky = 1) {
    const d = sub(b, a);
    const L = len(d);
    const u = unit(cross(Math.abs(d[1]) > 0.9 * L ? [1, 0, 0] : [0, 1, 0], d));
    const v = unit(cross(d, u));
    const id = this.rnd();
    const turn = id * 6.283;
    const bark = l.is === BARK;
    const around = Math.max(1, Math.round((6.283 * Math.max(r0, r1)) / 0.75));
    const from = this.pos.length / 3;
    for (let k = 0; k <= sides; k++) {
      const q = (k / sides) * Math.PI * 2 + turn;
      const n: V = [u[0] * Math.cos(q) + v[0] * Math.sin(q), u[1] * Math.cos(q) + v[1] * Math.sin(q), u[2] * Math.cos(q) + v[2] * Math.sin(q)];
      const lit = sky * (0.72 + 0.28 * n[1]);
      this.put([a[0] + n[0] * r0, a[1] + n[1] * r0, a[2] + n[2] * r0], n, bark ? (k / sides) * around : id * 9, bark ? id * 5 : (k / sides) * 6.283 * r0, l, lit, id);
      this.put([b[0] + n[0] * r1, b[1] + n[1] * r1, b[2] + n[2] * r1], n, bark ? (k / sides) * around : id * 9 + L, bark ? id * 5 + L / 0.95 : (k / sides) * 6.283 * r0, l, lit, id);
      if (k < sides) this.idx.push(from + k * 2, from + k * 2 + 2, from + k * 2 + 1, from + k * 2 + 1, from + k * 2 + 2, from + k * 2 + 3);
    }
    if (!caps) return;
    for (const [m, r, sd] of [[a, r0, -1], [b, r1, 1]] as const) {
      const n = unit(d, sd);
      const i = this.put(m, n, 0, 0, caps, sky, id);
      for (let k = 0; k <= sides; k++) {
        const q = (k / sides) * Math.PI * 2 + turn;
        const cu = Math.cos(q);
        const cv = Math.sin(q);
        this.put([m[0] + (u[0] * cu + v[0] * cv) * r, m[1] + (u[1] * cu + v[1] * cv) * r, m[2] + (u[2] * cu + v[2] * cv) * r], n, cu, cv, caps, sky, id);
        if (k < sides) this.idx.push(...(sd > 0 ? [i, i + 1 + k, i + 2 + k] : [i, i + 2 + k, i + 1 + k]));
      }
    }
  }
  /** Turned on a lathe around an upright axis: [radius, height] from the bottom up. */
  lathe(m: V, prof: readonly (readonly [number, number])[], l: Look, sides = 14, sky = 1) {
    const id = this.rnd();
    for (let j = 0; j < prof.length - 1; j++) {
      const [r0, y0] = prof[j];
      const [r1, y1] = prof[j + 1];
      const sl = Math.hypot(r1 - r0, y1 - y0) || 1;
      const from = this.pos.length / 3;
      for (let k = 0; k <= sides; k++) {
        const q = (k / sides) * Math.PI * 2;
        const n: V = [(Math.cos(q) * (y1 - y0)) / sl, (r0 - r1) / sl, (Math.sin(q) * (y1 - y0)) / sl];
        this.put([m[0] + Math.cos(q) * r0, m[1] + y0, m[2] + Math.sin(q) * r0], n, y0, (k / sides) * 6.283 * Math.max(r0, r1), l, sky, id);
        this.put([m[0] + Math.cos(q) * r1, m[1] + y1, m[2] + Math.sin(q) * r1], n, y0 + sl, (k / sides) * 6.283 * Math.max(r0, r1), l, sky, id);
        if (k < sides) this.idx.push(from + k * 2, from + k * 2 + 1, from + k * 2 + 2, from + k * 2 + 2, from + k * 2 + 1, from + k * 2 + 3);
      }
    }
  }
  /** Stuffed things: a sandbag, a bale, a stone. `edge` 1 is an egg, 0.2 almost a box; `lean` lets it lie on a slope. */
  pillow(m: V, hx: number, hy: number, hz: number, yaw: number, edge: number, l: Look, seg = 8, rough = 0, lean = 0) {
    const id = this.rnd();
    const pw = (v: number) => Math.sign(v) * Math.abs(v) ** edge;
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const rows = Math.max(3, seg >> 1);
    const P: V[][] = [];
    for (let j = 0; j <= rows; j++) {
      const f = (j / rows - 0.5) * Math.PI;
      P.push([]);
      for (let k = 0; k <= seg; k++) {
        const q = ((k % seg) / seg) * Math.PI * 2 + Math.PI / 4;
        const bump = 1 + rough * (hash2(j, k % seg, Math.floor(id * 1e6)) - 0.5);
        const x = pw(Math.cos(f)) * pw(Math.cos(q)) * hx * bump;
        const z = pw(Math.cos(f)) * pw(Math.sin(q)) * hz * bump;
        P[j].push([m[0] + c * x + s * z, m[1] + pw(Math.sin(f)) * hy * bump + lean * z, m[2] - s * x + c * z]);
      }
    }
    const from = this.pos.length / 3;
    for (let j = 0; j <= rows; j++)
      for (let k = 0; k <= seg; k++) {
        const p = P[j][k];
        const a = sub(P[j][(k + 1) % seg], P[j][(k + seg - 1) % seg]);
        const b = sub(P[Math.min(rows, j + 1)][k], P[Math.max(0, j - 1)][k]);
        const t = cross(b, a);
        const n: V = j === 0 ? [0, -1, 0] : j === rows ? [0, 1, 0] : unit(t);
        this.put(p, n, (k / seg) * 2 * (hx + hz), (j / rows) * 2 * hy, l, 0.62 + 0.38 * (j / rows), id);
        if (j < rows && k < seg) {
          const i = from + j * (seg + 1) + k;
          this.idx.push(i, i + seg + 1, i + 1, i + 1, i + seg + 1, i + seg + 2);
        }
      }
  }
  /** Cloth: seen from both sides. */
  cloth(a: V, b: V, c: V, d: V | null, l: Look) {
    if (d) {
      this.quad(a, b, c, d, l);
      this.quad(b, a, d, c, l);
    } else {
      this.tri(a, b, c, l, [0, 0], [1, 0], [0, 1]);
      this.tri(b, a, c, l, [1, 0], [0, 0], [0, 1]);
    }
  }
  /** a printed board, both sides; `row` of the sponsors' sheet or of this mountain's own signs */
  board(m: V, wide: number, high: number, row: number, own = false, back = true, yaw = 0) {
    const l = look(own ? SIGN : PRINT, 0xffffff, 0.6);
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const at = (x: number, y: number, z: number): V => [m[0] + c * x + s * z, m[1] + y, m[2] - s * x + c * z];
    const uv = [0, (row + 0.985) / 8, 1, (row + 0.015) / 8] as const;
    const w = wide / 2;
    const h = high / 2;
    this.quad(at(-w, -h, 0.02), at(w, -h, 0.02), at(w, h, 0.02), at(-w, h, 0.02), l, uv);
    if (back) this.quad(at(w, -h, -0.02), at(-w, -h, -0.02), at(-w, h, -0.02), at(w, h, -0.02), l, uv);
  }

  /**
   * All of it, cut across the mountain into pieces of `long` metres: what lies behind the camera or beyond the shadows is then left out.
   */
  geometry(long = 1e9): THREE.BufferGeometry[] {
    const cuts = new Map<number, { map: Map<number, number>; idx: number[] }>();
    for (let t = 0; t < this.idx.length; t += 3) {
      const k = Math.floor(this.pos[this.idx[t] * 3 + 2] / long);
      let q = cuts.get(k);
      if (!q) cuts.set(k, (q = { map: new Map(), idx: [] }));
      for (let i = t; i < t + 3; i++) {
        const v = this.idx[i];
        let n = q.map.get(v);
        if (n === undefined) q.map.set(v, (n = q.map.size));
        q.idx.push(n);
      }
    }
    return [...cuts.values()].map((q) => {
      const g = new THREE.BufferGeometry();
      const part = (from: number[], size: number) => {
        const a = new Float32Array(q.map.size * size);
        for (const [v, n] of q.map) for (let i = 0; i < size; i++) a[n * size + i] = from[v * size + i];
        return new THREE.BufferAttribute(a, size);
      };
      g.setAttribute('position', part(this.pos, 3));
      g.setAttribute('normal', part(this.nor, 3));
      g.setAttribute('uv', part(this.uv, 2));
      g.setAttribute('tint', part(this.tint, 4));
      g.setAttribute('info', part(this.info, 4));
      g.setIndex(new THREE.BufferAttribute(q.map.size > 65535 ? new Uint32Array(q.idx) : new Uint16Array(q.idx), 1));
      return g;
    });
  }
}

export interface Weathering {
  /** 0..1 fresh snow on everything */
  cover: number;
  /** 0..1 lamps behind the windows */
  lamps: number;
}

/** The one material: wood, bark, cloth, stone, straw, iron sheet and print, told apart by a number in every corner. */
export async function yardMaterial(models: Models, biome: string, banners: THREE.Texture, signs: THREE.Texture, wx: Weathering): Promise<THREE.MeshStandardNodeMaterial> {
  const k = `assets/plants/${biome === 'canyon' ? 'desert' : 'fir'}_bark`;
  const [barkC, barkN] = await Promise.all([models.texture(`${k}_color.ktx2`, true), models.texture(`${k}_normal.ktx2`, false)]);
  const m = new THREE.MeshStandardNodeMaterial();
  const uv = T.uv();
  const tint = T.attribute('tint', 'vec4');
  const info = T.attribute('info', 'vec4');
  const kind = info.x.add(0.05).floor().toVar();
  const cap = info.x.add(0.05).fract().sub(0.05).mul(2.5).max(wx.cover);
  const id = info.w;
  const is = (n: number) => kind.equal(n);
  const bark = T.texture(barkC, uv).rgb;
  const print = T.texture(banners, uv).rgb;
  const paint = T.texture(signs, uv).rgb;
  // in its own coordinates, or the pattern would run over whatever turns
  const at = T.positionGeometry;
  const glow = T.property('float', 'yardGlow');
  m.colorNode = T.Fn(() => {
    const c = tint.rgb.toVar();
    // dirt and sun have been at everything
    const old = T.mx_noise_float(at.mul(0.9)).toVar();
    const fine = T.float(1).toVar();
    glow.assign(0);
    T.If(is(WOOD).or(is(PLANKS)), () => {
      const across = uv.y.toVar();
      const own = id.toVar();
      const gap = T.float(1).toVar();
      T.If(is(PLANKS), () => {
        const n = uv.y.div(0.19).add(id.mul(7)).toVar();
        own.assign(T.hash(n.floor().add(id.mul(131))));
        const f = n.fract();
        // the dark line between two boards, never thinner than a pixel
        const thin = T.fwidth(n).toVar();
        const edge = f.min(f.oneMinus());
        gap.assign(T.mix(T.smoothstep(T.float(0.012), T.float(0.05).add(thin), edge).mul(0.62).add(0.38), T.float(0.86), T.smoothstep(0.25, 0.7, thin)));
        across.assign(f.mul(0.19));
      });
      const grain = T.mx_noise_float(T.vec3(uv.x.mul(1.1).add(own.mul(57)), across.mul(17), own.mul(91)));
      const thread = T.mx_noise_float(T.vec3(uv.x.mul(4).add(own.mul(23)), across.mul(75), own.mul(37)));
      fine.assign(grain.mul(0.3).add(thread.mul(0.16)).add(own.sub(0.5).mul(0.42)).add(1).mul(gap));
      // the weather turns it grey in patches
      c.assign(T.mix(c, T.vec3(c.dot(T.vec3(0.35, 0.5, 0.15))).mul(1.08), old.mul(0.35).add(0.28).clamp(0, 0.6)));
    })
      .ElseIf(is(BARK), () => {
        c.mulAssign(bark.mul(T.mx_noise_float(at.mul(2.1)).mul(0.2).add(1.1)));
      })
      .ElseIf(is(CUT), () => {
        const r = uv.length().toVar();
        const wob = T.mx_noise_float(uv.mul(2.2).add(id.mul(50))).mul(0.07).toVar();
        const ring = T.sin(r.add(wob).mul(66)).mul(0.5).add(0.5);
        // it dried and split from the heart outwards, to one side
        const d = T.atan(uv.y, uv.x).sub(id.mul(6.28)).add(T.mx_noise_float(T.vec2(r.mul(5), id.mul(30))).mul(0.3)).toVar();
        const crack = T.smoothstep(0.035, 0.0, T.sin(d).abs().mul(r)).mul(T.step(0, T.cos(d))).mul(T.smoothstep(0.75, 0.5, r)).mul(0.5);
        const wood = T.mix(rgb(0xd2a767), rgb(0x9b7040), ring.mul(0.5)).mul(id.mul(0.35).add(0.75)).mul(crack.oneMinus());
        c.assign(T.mix(wood, rgb(0x33271c), T.smoothstep(0.9, 0.95, r.add(wob.mul(0.5)))));
      })
      .ElseIf(is(STONE), () => {
        // rubble: rounded stones of all sizes in mortar
        const p = uv.mul(T.vec2(2.7, 3.9)).add(id.mul(40)).toVar();
        const f = T.mx_worley_noise_vec2(p, 0.85).toVar();
        const joint = T.smoothstep(0.04, 0.16, f.y.sub(f.x));
        const each = T.mx_noise_float(p.mul(0.63).floor().mul(3.1)).mul(0.3).add(1);
        fine.assign(T.mix(T.float(0.55), each.mul(T.mx_noise_float(at.mul(9)).mul(0.16).add(1)), joint).mul(f.x.mul(-0.28).add(1.12)));
      })
      .ElseIf(is(STRAW), () => {
        // stalks pressed flat, most of them lengthways, some at an angle
        const stalks = (x: number, y: number, k: number) => T.mx_noise_float(T.vec3(uv.x.mul(x).add(uv.y.mul(y)).mul(9), uv.y.mul(x).sub(uv.x.mul(y)).mul(150), id.mul(20).add(k))).abs();
        const a = stalks(1, 0.12, 0).toVar();
        const b = stalks(0.94, -0.34, 5).toVar();
        const lit = a.min(b.mul(1.3)).mul(2.6).add(T.mx_noise_float(at.mul(7)).mul(0.22)).add(0.2);
        c.assign(T.mix(rgb(0x6f562b), rgb(0xd9c48c), lit.clamp(0, 1)).mul(tint.rgb));
        fine.assign(id.mul(0.2).add(0.86));
      })
      .ElseIf(is(SHEET), () => {
        const wave = T.cos(uv.y.mul(82.67)).mul(T.smoothstep(0.9, 0.3, T.fwidth(uv.y.mul(13.2))));
        const eaten = T.smoothstep(-0.05, 0.4, old.mul(0.8).add(T.mx_noise_float(at.mul(4.3)).mul(0.35)).add(id.sub(0.5).mul(0.7)));
        c.assign(T.mix(c, rgb(0x7a4123).mul(T.mx_noise_float(at.mul(13)).mul(0.3).add(1)), eaten.mul(0.85)));
        fine.assign(wave.mul(0.17).add(0.9));
      })
      .ElseIf(is(PRINT), () => {
        c.assign(print.mul(0.82));
      })
      .ElseIf(is(SIGN), () => {
        c.assign(paint.mul(0.9));
      })
      .ElseIf(is(GLASS), () => {
        glow.assign(wx.lamps * 1.0);
      })
      .ElseIf(is(LAMP), () => {
        glow.assign(wx.lamps * 5);
      })
      .Else(() => {
        fine.assign(old.mul(0.12).add(T.mx_noise_float(at.mul(6)).mul(0.05)).add(1));
      });
    c.mulAssign(fine);
    // nothing is as clean near the ground as further up
    c.mulAssign(tint.w.mul(0.3).add(0.7));
    c.mulAssign(uWet.mul(0.4).oneMinus());
    const lie = T.smoothstep(0.42, 0.72, T.normalWorldGeometry.y.add(old.mul(0.14))).mul(cap);
    return T.mix(c, rgb(0xeef3fb), lie);
  })();
  m.roughnessNode = T.mix(info.y, T.float(0.34), uWet.mul(0.8));
  m.metalnessNode = info.z;
  m.aoNode = tint.w;
  if (wx.lamps) m.emissiveNode = T.select(is(LAMP), tint.rgb, rgb(0xffb45e)).mul(glow).mul(1.5);
  // bark has a photographed relief, iron sheet is folded; the rest is as flat as its boards
  const fold = T.vec3(0.5, T.sin(uv.y.mul(82.67)).mul(0.3).mul(T.smoothstep(0.9, 0.3, T.fwidth(uv.y.mul(13.2)))).add(0.5), 1);
  m.normalNode = T.normalMap(T.select(is(BARK), T.texture(barkN, uv).xyz, T.select(is(SHEET), fold, T.vec3(0.5, 0.5, 1))), T.vec2(1.3, -1.3));
  return m;
}
