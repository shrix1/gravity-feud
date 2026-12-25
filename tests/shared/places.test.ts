/** Landmarks, crowds and straw stand beside the course: never in the way of anybody, never in the air. */
import { describe, expect, it } from 'vitest';
import { corners, SIZE } from '../../shared/places.ts';
import { TRACKS } from '../../shared/tracks/index.ts';
import { buildWorld, type World } from '../../shared/world.ts';

/** metres between a point and the edge of the nearest line, shortcuts included */
const room = (w: World, x: number, z: number) => {
  let best = 1e9;
  for (const L of w.lines) for (let i = 0; i < L.n; i++) if (Math.abs(L.x[i] - x) < 40 && Math.abs(L.z[i] - z) < 40) best = Math.min(best, Math.hypot(L.x[i] - x, L.z[i] - z) - L.w[i] / 2);
  return best;
};
const outline = (p: World['spots'][number]) => {
  const c = corners(p);
  return c.flatMap(([x, z], k) => Array.from({ length: 8 }, (_, i) => [x + ((c[(k + 1) % 4][0] - x) * i) / 8, z + ((c[(k + 1) % 4][1] - z) * i) / 8] as const));
};

for (const def of TRACKS)
  describe(`${def.id}: beside the course`, () => {
    const w = buildWorld(def, { scatter: false });
    it('has places to remember and corners full of people', () => {
      expect(w.spots.length).toBeGreaterThanOrEqual(5);
      expect(w.crowds.filter((c) => c.n >= 24).length).toBeGreaterThanOrEqual(3);
    });
    it('keeps everything solid 2.5 m away from the trail and every shortcut', () => {
      for (const p of w.spots) for (const [x, z] of outline(p)) expect(room(w, x, z), `${p.k} at ${p.s.toFixed(0)} m`).toBeGreaterThan(2.5);
      for (const p of w.pads) expect(room(w, p.x, p.z) - 0.6, `straw in row ${p.row}`).toBeGreaterThan(2.3);
      for (const c of w.crowds) expect(c.room).toBeGreaterThanOrEqual(2.5);
    });
    it('puts nothing in the way of what rolls across', () => {
      for (const p of w.spots) for (const h of w.hazards) for (const q of h.path) for (const [x, z] of outline(p)) if (Math.hypot(q.x - x, q.z - z) < h.r + 1) expect.fail(`${p.k} at ${p.s.toFixed(0)} m stands in the way of ${h.kind} ${h.s.toFixed(0)}`);
    });
    it('hides no part of the trail 30 to 70 m ahead', () => {
      const side = (p: readonly number[], q: readonly number[], r: readonly number[]) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
      const boxes = w.spots.filter((p) => SIZE[p.k][2] === 1 || p.k === 'shed').map((p) => ({ p, c: corners(p) }));
      for (const L of w.lines)
        for (let i = 0; i < L.n; i += 4)
          for (const j of [60, 80, 100, 120, 140].map((n) => i + n).filter((n) => n < L.n)) {
            const a = [L.x[i], L.z[i]];
            const b = [L.x[j], L.z[j]];
            for (const { p, c } of boxes) for (let k = 0; k < 4; k++) if (side(a, b, c[k]) * side(a, b, c[(k + 1) % 4]) < 0 && side(c[k], c[(k + 1) % 4], a) * side(c[k], c[(k + 1) % 4], b) < 0) expect.fail(`${p.k} at ${p.s.toFixed(0)} m hides ${j / 2} m of ${L.name} from ${i / 2} m`);
          }
    });
    it('builds where a foundation can reach the ground', () => {
      for (const p of w.spots) if (SIZE[p.k][2]) expect(p.hi - p.lo, `${p.k} at ${p.s.toFixed(0)} m`).toBeLessThan(p.k === 'barrier' ? 6 : 4);
    });
    it('is nowhere empty for longer than 200 m', () => {
      const s = [58, w.finishS - 165, ...w.crowds.flatMap((c) => [c.s0, c.s1]), ...w.spots.map((p) => p.s), ...w.checkpoints].sort((a, b) => a - b);
      for (let i = 1; i < s.length; i++) expect(s[i] - s[i - 1], `after ${s[i - 1].toFixed(0)} m`).toBeLessThan(200);
    });
  });
