import { describe, expect, it } from 'vitest';
import { flint, hop, type Hop } from '../../src/render/sparks.ts';
import { Surf } from '../../shared/types.ts';

const slope = (k: number) => ({
  height: (_x: number, z: number) => -k * z,
  normal: (_x: number, _z: number, o: { x: number; y: number; z: number }) => {
    const l = Math.hypot(1, k);
    return Object.assign(o, { x: 0, y: 1 / l, z: k / l });
  },
});
const fresh = (): Hop => ({ at: 0, x: 0, y: 0, z: 0, end: 0 });

describe('sparks', () => {
  it('only stone strikes them, never earth, planks, logs or roots', () => {
    expect(flint(Surf.ROCK, 0)).toBe(1);
    expect(flint(Surf.DIRT, 1)).toBe(1);
    for (const s of [Surf.DIRT, Surf.LOAM, Surf.GRASS, Surf.MUD, Surf.SNOW, Surf.SAND, Surf.WATER]) expect(flint(s, 0)).toBe(0);
    for (const hit of [2, 3]) expect(flint(Surf.ROCK, hit)).toBe(0);
  });
  it('come down on the ground, bounce once and lower, and are gone before they sink into it', () => {
    for (const k of [0, 0.35]) {
      const g = slope(k);
      const o = hop(g, 0, 0.05, 0, 0.5, 1.5, 2, 0.6, fresh());
      expect(o.at).toBeGreaterThan(0.1);
      expect(o.at).toBeLessThan(0.6);
      expect(o.end).toBeGreaterThan(o.at);
      expect(o.end).toBeLessThanOrEqual(0.6);
      const at = (t: number) => {
        const a = Math.min(t, o.at);
        const b = Math.max(0, t - o.at);
        const y = 0.05 + 1.5 * a + o.y * b - 4.905 * (a * a + b * b);
        const z = 2 * a + o.z * b;
        return y - g.height(0, z);
      };
      for (let t = 0; t <= o.end; t += 0.01) expect(at(t)).toBeGreaterThan(-0.06);
      // slower than it came
      expect(Math.hypot(o.x, o.y, o.z)).toBeLessThan(Math.hypot(0.5, 1.5 - 9.81 * o.at, 2) * 0.8);
    }
  });
  it('one that burns out in the air never bounces', () => {
    const o = hop(slope(0), 0, 2, 0, 0, 3, 5, 0.3, fresh());
    expect(o.at).toBe(0.3);
    expect(o.end).toBe(0.3);
  });
});
