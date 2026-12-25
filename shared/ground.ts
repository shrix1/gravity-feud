/** Fast questions about a World: how high is the ground here, what is it made of, what can be hit, where on the course is this. */
import { type Bend, bendsOf } from './flow.ts';
import { DS, sampleAt, type Line } from './line.ts';
import { clamp, lerp } from './math.ts';
import { Surf } from './types.ts';
import { project, type Bump, type Deck, type Solid, type World } from './world.ts';

const CELL = 4;

/** Uniform grid holding item numbers per cell, packed into flat arrays. */
class Buckets {
  private start: Int32Array;
  private items: Int32Array;
  private nx: number;
  private nz: number;
  private x0: number;
  private z0: number;
  constructor(x0: number, z0: number, x1: number, z1: number, boxes: { x0: number; z0: number; x1: number; z1: number }[]) {
    this.x0 = x0;
    this.z0 = z0;
    this.nx = Math.ceil((x1 - x0) / CELL) + 1;
    this.nz = Math.ceil((z1 - z0) / CELL) + 1;
    const count = new Int32Array(this.nx * this.nz + 1);
    const each = (fn: (cell: number, i: number) => void) => {
      boxes.forEach((b, i) => {
        const a0 = clamp(Math.floor((b.x0 - x0) / CELL), 0, this.nx - 1);
        const a1 = clamp(Math.floor((b.x1 - x0) / CELL), 0, this.nx - 1);
        const c0 = clamp(Math.floor((b.z0 - z0) / CELL), 0, this.nz - 1);
        const c1 = clamp(Math.floor((b.z1 - z0) / CELL), 0, this.nz - 1);
        for (let c = c0; c <= c1; c++) for (let a = a0; a <= a1; a++) fn(c * this.nx + a, i);
      });
    };
    each((c) => count[c + 1]++);
    for (let i = 1; i < count.length; i++) count[i] += count[i - 1];
    this.start = count;
    this.items = new Int32Array(count[count.length - 1]);
    const fill = count.slice();
    each((c, i) => {
      this.items[fill[c]++] = i;
    });
  }
  /** calls fn for every item whose box touches the cell of (x, z) */
  cell(x: number, z: number): number {
    const a = Math.floor((x - this.x0) / CELL);
    const c = Math.floor((z - this.z0) / CELL);
    return a < 0 || c < 0 || a >= this.nx || c >= this.nz ? -1 : c * this.nx + a;
  }
  from(cell: number) {
    return this.start[cell];
  }
  to(cell: number) {
    return this.start[cell + 1];
  }
  item(k: number) {
    return this.items[k];
  }
}

type DeckSeg = { ax: number; ay: number; az: number; bx: number; by: number; bz: number; hw: number };

export interface TrailPos {
  line: number;
  /** nearest sample on that line, kept as a hint for the next question */
  i: number;
  s: number;
  d: number;
  /** half width here */
  hw: number;
  progress: number;
}

export class Ground {
  readonly w: World;
  private bumps: Bump[];
  private bumpB: Buckets;
  readonly solids: Solid[];
  private solidB: Buckets;
  private deckSegs: DeckSeg[] = [];
  private deckB: Buckets;
  /** what the last height() call landed on: 0 soil, 1 stone/root, 2 log, 3 deck */
  hit = 0;
  /** corners with a bank, for every line */
  readonly bends: Bend[][];
  /** 1 can be a stone or a root: which of the two; for sparks, not for the race */
  stone = false;

  constructor(w: World) {
    this.w = w;
    this.measure();
    this.bends = w.lines.map(bendsOf);
    const { hf } = w;
    this.bumps = w.bumps;
    this.bumpB = new Buckets(
      hf.x0, hf.z0, hf.x1, hf.z1,
      w.bumps.map((b) => ({ x0: Math.min(b.ax, b.bx) - b.r, z0: Math.min(b.az, b.bz) - b.r, x1: Math.max(b.ax, b.bx) + b.r, z1: Math.max(b.az, b.bz) + b.r })),
    );
    this.solids = w.solids;
    this.solidB = new Buckets(
      hf.x0, hf.z0, hf.x1, hf.z1,
      w.solids.map((s) => ({ x0: s.x - s.r - 0.8, z0: s.z - s.r - 0.8, x1: s.x + s.r + 0.8, z1: s.z + s.r + 0.8 })),
    );
    w.decks.forEach((d: Deck) => {
      for (let i = 0; i < d.pts.length - 1; i++) {
        const a = d.pts[i];
        const b = d.pts[i + 1];
        this.deckSegs.push({ ax: a.x, ay: a.y, az: a.z, bx: b.x, by: b.y, bz: b.z, hw: d.hw });
      }
    });
    this.deckB = new Buckets(
      hf.x0, hf.z0, hf.x1, hf.z1,
      this.deckSegs.map((s) => ({ x0: Math.min(s.ax, s.bx) - s.hw, z0: Math.min(s.az, s.bz) - s.hw, x1: Math.max(s.ax, s.bx) + s.hw, z1: Math.max(s.az, s.bz) + s.hw })),
    );
  }

  /** Height to ride on at (x, z) for something whose bottom is near y: bridges only count from above. */
  height(x: number, z: number, y: number): number {
    let h = this.w.hf.h(x, z);
    this.hit = 0;
    let c = this.bumpB.cell(x, z);
    if (c < 0) return h;
    for (let k = this.bumpB.from(c), e = this.bumpB.to(c); k < e; k++) {
      const b = this.bumps[this.bumpB.item(k)];
      const ux = b.bx - b.ax;
      const uz = b.bz - b.az;
      const l2 = ux * ux + uz * uz;
      let t = l2 > 1e-6 ? ((x - b.ax) * ux + (z - b.az) * uz) / l2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const dx = x - b.ax - ux * t;
      const dz = z - b.az - uz * t;
      const q = b.r * b.r - dx * dx - dz * dz;
      if (q > 0) {
        const top = b.ay + (b.by - b.ay) * t + Math.sqrt(q);
        if (top > h) {
          h = top;
          this.hit = b.kind === 'log' ? 2 : 1;
          this.stone = b.kind === 'rock';
        }
      }
    }
    c = this.deckB.cell(x, z);
    for (let k = this.deckB.from(c), e = this.deckB.to(c); k < e; k++) {
      const s = this.deckSegs[this.deckB.item(k)];
      const ux = s.bx - s.ax;
      const uz = s.bz - s.az;
      const l2 = ux * ux + uz * uz;
      const t = ((x - s.ax) * ux + (z - s.az) * uz) / l2;
      if (t < -0.05 || t > 1.05) continue;
      const l = Math.sqrt(l2);
      const lat = ((x - s.ax) * uz - (z - s.az) * ux) / l;
      if (lat > s.hw || lat < -s.hw) continue;
      const top = lerp(s.ay, s.by, clamp(t, 0, 1));
      if (top > h && y > top - 0.55) {
        h = top;
        this.hit = 3;
      }
    }
    return h;
  }

  normal(x: number, z: number, o: { x: number; y: number; z: number }) {
    return this.w.hf.normal(x, z, o, 0.45);
  }

  /** Visits every solid near (x, z). Return true from fn to stop. */
  eachSolid(x: number, z: number, fn: (s: Solid, i: number) => boolean | void) {
    const c = this.solidB.cell(x, z);
    if (c < 0) return;
    for (let k = this.solidB.from(c), e = this.solidB.to(c); k < e; k++) {
      const i = this.solidB.item(k);
      if (fn(this.solids[i], i)) return;
    }
  }

  surface(x: number, z: number, t: TrailPos): Surf {
    const w = this.w;
    const i = Math.round(x - w.hf.x0);
    const j = Math.round(z - w.hf.z0);
    if (i < 0 || j < 0 || i >= w.nx1 || j >= w.nz1) return Surf.GRASS;
    const k = j * w.nx1 + i;
    if (w.wet[k] > 150) return Surf.MUD;
    if (w.edge[k] >= 122) return w.lines[t.line].surf[t.i] as Surf;
    const z0 = w.zone[k];
    if (z0 === 4 || z0 === 7 || z0 === 9) return Surf.GRAVEL;
    if (z0 === 1 || z0 === 2 || z0 === 5) return Surf.LOAM;
    return Surf.GRASS;
  }

  /**
   * For every shortcut: which distance on the main trail each of its samples counts as. As long as both run side by side the
   * two must agree, otherwise a rider who weaves about at the fork would leap forty metres ahead and back again. The gain of the
   * shortcut is spread over the part where it is on its own.
   */
  private readonly along: Float32Array[] = [];
  private measure() {
    const M = this.w.lines[0];
    for (const L of this.w.lines) {
      const P = new Float32Array(L.n);
      this.along[L.id] = P;
      if (L.id === 0) continue;
      const lo = Math.max(0, Math.round((L.from - 6) / DS));
      const hi = Math.min(M.n - 1, Math.round((L.to + 6) / DS));
      const beside = (i: number, k0: number, k1: number) => {
        let bd = 1e12;
        let b = k0;
        for (let k = k0; k <= k1; k++) {
          const d = (M.x[k] - L.x[i]) ** 2 + (M.z[k] - L.z[i]) ** 2;
          if (d < bd) {
            bd = d;
            b = k;
          }
        }
        return Math.sqrt(bd) < (M.w[b] + L.w[i]) * 0.5 + 1.5 ? b : -1;
      };
      let a = 0;
      let k = lo;
      for (; a < L.n; a++) {
        const q = beside(a, k, Math.min(hi, k + 40));
        if (q < 0) break;
        P[a] = (k = q) * DS;
      }
      let b = L.n - 1;
      k = hi;
      for (; b > a; b--) {
        const q = beside(b, Math.max(lo, k - 40), k);
        if (q < 0) break;
        P[b] = (k = q) * DS;
      }
      const A = a > 0 ? P[a - 1] : L.from;
      const B = b < L.n - 1 ? P[b + 1] : L.to;
      for (let i = a; i <= b; i++) P[i] = lerp(A, B, (i - a + 1) / (b - a + 2));
      for (let i = 1; i < L.n; i++) P[i] = Math.max(P[i], P[i - 1]);
    }
  }

  newTrailPos(): TrailPos {
    return { line: 0, i: 0, s: 0, d: 0, hw: 5, progress: 0 };
  }

  private o = { s: 0, d: 0 };
  private fill(L: Line, i: number, t: TrailPos) {
    t.line = L.id;
    t.i = i;
    t.s = clamp(this.o.s, 0, L.length);
    t.d = this.o.d;
    t.hw = L.w[i] * 0.5;
    t.progress = L.id === 0 ? t.s : sampleAt(L, this.along[L.id], t.s);
  }

  /** Follow the course from the last known place; cheap, called every physics step. */
  track(x: number, z: number, t: TrailPos): TrailPos {
    const lines = this.w.lines;
    const cur = lines[t.line];
    let i = project(cur, x, z, t.i, this.o);
    const curS = this.o.s;
    this.fill(cur, i, t);
    // forks and merges: another line takes over once the rider is clearly closer to its centre
    for (const L of lines) {
      if (L.id === cur.id) continue;
      let guess: number;
      if (cur.id === 0) {
        if (L.id === 0 || curS < L.from - 4 || curS > L.to + 4) continue;
        guess = ((curS - L.from) / (L.to - L.from)) * (L.n - 1);
      } else if (L.id === 0) {
        guess = sampleAt(cur, this.along[cur.id], curS) / DS;
      } else continue;
      const g = clamp(Math.round(guess), 0, L.n - 1);
      const save = { s: this.o.s, d: this.o.d };
      i = this.nearestAround(L, x, z, g);
      const endOfAlt = cur.id !== 0 && (curS >= cur.length - 1 || curS <= 0);
      if (Math.abs(this.o.d) + 1.2 < Math.abs(t.d) || (L.id === 0 && endOfAlt)) {
        if (this.o.s > 0.5 && this.o.s < L.length - 0.5) {
          this.fill(L, i, t);
          return t;
        }
      }
      this.o.s = save.s;
      this.o.d = save.d;
    }
    return t;
  }

  private nearestAround(L: Line, x: number, z: number, g: number): number {
    let best = g;
    let bd = 1e12;
    for (let k = Math.max(0, g - 160); k <= Math.min(L.n - 1, g + 160); k += 8) {
      const d = (x - L.x[k]) ** 2 + (z - L.z[k]) ** 2;
      if (d < bd) {
        bd = d;
        best = k;
      }
    }
    return project(L, x, z, best, this.o);
  }

  /** Full search, for spawning and teleports */
  locate(x: number, z: number, t: TrailPos): TrailPos {
    let bd = 1e12;
    for (const L of this.w.lines)
      for (let k = 0; k < L.n; k += 8) {
        const d = (x - L.x[k]) ** 2 + (z - L.z[k]) ** 2;
        if (d < bd) {
          bd = d;
          t.line = L.id;
          t.i = k;
        }
      }
    const L = this.w.lines[t.line];
    this.fill(L, project(L, x, z, t.i, this.o), t);
    return t;
  }

  /** World position s metres along a line, d metres left of its centre */
  point(line: number, s: number, d: number, o: { x: number; y: number; z: number; yaw: number }) {
    const L = this.w.lines[line];
    const u = clamp(s / DS, 0, L.n - 1.001);
    const i = u | 0;
    const f = u - i;
    const yaw = L.yaw[i] + (L.yaw[i + 1] - L.yaw[i]) * f;
    o.x = lerp(L.x[i], L.x[i + 1], f) + Math.cos(yaw) * d;
    o.z = lerp(L.z[i], L.z[i + 1], f) - Math.sin(yaw) * d;
    o.y = this.w.hf.h(o.x, o.z);
    o.yaw = yaw;
    return o;
  }

  curvature(line: number, s: number) {
    return sampleAt(this.w.lines[line], this.w.lines[line].curv, s);
  }
}
