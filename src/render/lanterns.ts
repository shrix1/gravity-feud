/** What burns beside the trail at night: small lights along both edges, a lantern wherever people stand, floodlights at both ends. */
import { DS, type Line } from '../../shared/line.ts';
import type { World } from '../../shared/world.ts';
import type { Lamps } from './lamps.ts';
import { DARK, LAMP, look, STEEL, type Yard } from './places.ts';

const PALE = 0xffe9c4;
const RED = 0xff4a14;
const WARM = 0xffb058;
const FLAME = look(LAMP, 0xffb058);
const WHITE = look(LAMP, 0xfff0d8);

export interface Spot {
  x: number;
  y: number;
  z: number;
}

export function lanterns(w: World, y: Yard, lamps: Lamps, people: Spot[], height: (x: number, z: number) => number, free: (x: number, z: number, r: number) => boolean) {
  const { hf } = w;
  const main = w.lines[0];
  const end = w.finishS;
  const at = (L: Line, i: number, d: number) => ({ x: L.x[i] + Math.cos(L.yaw[i]) * d, z: L.z[i] - Math.sin(L.yaw[i]) * d });

  /** (the map of the edges is a metre coarse, and does not know where a shortcut begins) */
  const clear = (x: number, z: number) => {
    for (const L of w.lines) for (let i = 0; i < L.n; i += 2) if ((L.x[i] - x) ** 2 + (L.z[i] - z) ** 2 < (L.w[i] / 2 + 0.3) ** 2) return false;
    return true;
  };
  // ---- the way down: pale lights on both sides, red ones where a bend would carry you out
  for (const L of w.lines) {
    const from = L === main ? 66 : 8;
    const to = L === main ? end - 172 : L.length - 8;
    for (let s = from; s < to; ) {
      const i = Math.min(L.n - 1, Math.round(s / DS));
      let bend = 0;
      for (let k = -8; k <= 8; k += 4) bend += L.curv[Math.max(0, Math.min(L.n - 1, i + k))] / 5;
      const sharp = Math.abs(bend) > 0.022;
      for (const sd of [1, -1]) {
        const mid = hf.h(L.x[i], L.z[i]);
        // below a bridge nobody would see it
        if (height(L.x[i], L.z[i]) > mid + 0.4) continue;
        const out = sharp && Math.sign(bend) === -sd;
        const shine = (x: number, y: number, z: number) => {
          lamps.glow({ x, y, z, size: out ? 0.3 : 0.2, colour: out ? RED : PALE, power: out ? 15 : 9 });
          lamps.lantern(x, Math.min(y, mid), z, 0.5, out ? 0.9 : 0.55, 3);
        };
        let done = false;
        for (const off of [0.45, 0.9]) {
          const p = at(L, i, sd * (L.w[i] / 2 + off));
          const h = hf.h(p.x, p.z);
          // not on another trail, not over an edge and not in a wall; the crest of a banked bend is fine
          const q = at(L, i, sd * (L.w[i] / 2 + off + 0.5));
          if (h - mid < -1.3 || h - mid > 3.5 || Math.abs(hf.h(q.x, q.z) - h) > 0.6 || !clear(p.x, p.z)) continue;
          const top = out ? 0.62 : 0.4;
          y.frame(p.x, h, p.z, L.yaw[i]);
          y.rod([0, -0.15, 0], [0, top, 0], 0.014, 0.014, DARK, 5);
          shine(p.x, h + top + 0.03, p.z);
          done = true;
          break;
        }
        // between walls they hang on the rock
        for (let off = 0.3; !done && off < 1.6; off += 0.1) {
          const p = at(L, i, sd * (L.w[i] / 2 + off));
          if (hf.h(p.x, p.z) < mid + 0.95) continue;
          const q = at(L, i, sd * (L.w[i] / 2 + off - 0.12));
          if (clear(p.x, p.z)) shine(q.x, Math.max(mid + 1, hf.h(q.x, q.z) + 0.1), q.z);
          done = true;
        }
      }
      s += sharp ? 7 : 13;
    }
  }

  // ---- whoever stands out here has brought a light
  const hung: Spot[] = [];
  const near = (p: Spot, r: number) => hung.some((q) => (q.x - p.x) ** 2 + (q.z - p.z) ** 2 < r * r);
  for (const p of people) {
    if (near(p, 7)) continue;
    // a step behind him, away from the trail
    y.frame(0, 0, 0, 0);
    let best: Spot | null = null;
    let room = 0.9;
    for (let a = 0; a < 6.28; a += 0.785) {
      const x = p.x + Math.cos(a) * 1.1;
      const z = p.z + Math.sin(a) * 1.1;
      const r = y.room(x, z) + (free(x, z, 0.35) ? 0 : -9);
      if (r > room && Math.abs(hf.h(x, z) - p.y) < 1.2) {
        room = r;
        best = { x, y: hf.h(x, z), z };
      }
    }
    if (!best) continue;
    hung.push(best);
    y.frame(best.x, best.y, best.z, p.x * 3.1);
    const h = 2.05 + ((best.x * 7.3) % 0.5);
    y.rod([0, -0.3, 0], [0, h + 0.14, 0], 0.026, 0.02, DARK, 6);
    y.rod([0, h + 0.1, 0], [0.26, h + 0.12, 0], 0.012, 0.012, DARK, 5);
    y.box(0.26, h - 0.12, 0, 0.13, 0.2, 0.13, FLAME);
    y.box(0.26, h + 0.01, 0, 0.17, 0.03, 0.17, DARK);
    y.box(0.26, h - 0.24, 0, 0.16, 0.03, 0.16, DARK);
    const q = y.world([0.26, h - 0.12, 0]);
    lamps.glow({ x: q[0], y: q[1], z: q[2], size: 0.95, colour: WARM, power: 2.6 });
    lamps.lantern(q[0], best.y, q[2], h, 3.4, 13);
  }

  // ---- floodlights at the start and the finish, and garlands along the last metres
  const mast = (s: number, sd: number) => {
    const i = Math.max(0, Math.min(main.n - 1, Math.round(s / DS)));
    for (const off of [3.4, 4.6, 6]) {
      const p = at(main, i, sd * (main.w[i] / 2 + off));
      if (!free(p.x, p.z, 0.5)) continue;
      const g = hf.h(p.x, p.z);
      // its lamps look at the middle of the trail
      y.frame(p.x, g, p.z, main.yaw[i] - (sd * Math.PI) / 2);
      y.rod([0, -0.4, 0], [0, 6.6, 0], 0.07, 0.05, STEEL, 8);
      y.rod([-0.75, 6.5, 0.04], [0.75, 6.5, 0.04], 0.035, 0.035, STEEL, 6);
      for (const u of [-0.55, 0, 0.55]) {
        y.box(u, 6.42, 0.14, 0.44, 0.34, 0.12, DARK);
        y.box(u, 6.4, 0.21, 0.38, 0.28, 0.03, WHITE);
        const q = y.world([u, 6.4, 0.28]);
        lamps.glow({ x: q[0], y: q[1], z: q[2], size: 1.1, colour: 0xffeccc, power: 7 });
      }
      const c = at(main, i, sd * (main.w[i] / 2 - 1));
      lamps.lantern(c.x, hf.h(c.x, c.z), c.z, 6.5, 8, 32, 1);
      return;
    }
  };
  for (const s of [9, 38]) for (const sd of [1, -1]) mast(s, sd);
  for (const s of [end - 62, end - 24, end + 9, end + 40]) for (const sd of [1, -1]) mast(s, sd);
  for (const sd of [1, -1]) {
    const step = 13;
    for (let s = end - 148; s < end - 8; s += step) {
      const [i, j] = [s, s + step].map((q) => Math.min(main.n - 1, Math.round(q / DS)));
      const [a, b] = [i, j].map((k) => {
        const p = at(main, k, sd * (main.w[k] / 2 + 2.35));
        return [p.x, hf.h(p.x, p.z) + 3.5, p.z] as const;
      });
      let was: readonly [number, number, number] = a;
      y.frame(0, 0, 0, 0);
      for (let k = 1; k <= 12; k++) {
        const f = k / 12;
        const q = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f - 2.6 * f * (1 - f), a[2] + (b[2] - a[2]) * f] as const;
        y.rod(was, q, 0.008, 0.008, DARK, 3);
        if (k < 12) lamps.glow({ x: q[0], y: q[1] - 0.05, z: q[2], size: 0.2, colour: k % 4 ? 0xffb050 : 0xff7a3a, power: 6 });
        was = q;
      }
    }
  }
  // every gate can be seen from the bend before it
  for (const a of w.props.filter((q) => q.id.startsWith('arch_'))) {
    const big = !a.id.endsWith('check');
    const half = a.scale / 2 + (big ? 1.6 : 1.1);
    const top = big ? 5.6 : 4.1;
    const r = (big ? 0.62 : 0.34) + 0.03;
    y.frame(a.x, a.y, a.z, a.yaw);
    for (const f of [r, -r]) {
      for (let h = 0.7; h < top - (big ? 1.9 : 1.3); h += 0.62) for (const sd of [1, -1]) {
        const q = y.world([sd * half, h, f]);
        lamps.glow({ x: q[0], y: q[1], z: q[2], size: 0.17, colour: big ? PALE : 0xff6a24, power: 6 });
      }
    }
    const c = { x: a.x, z: a.z };
    if (!big) lamps.lantern(c.x, a.y, c.z, 3.6, 1.6, 9);
  }
}
