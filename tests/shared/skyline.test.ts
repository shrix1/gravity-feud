import { describe, expect, it } from 'vitest';
import { around, saddle } from '../../src/render/skyline.ts';

/** a ridge with two summits and a saddle between them */
const ridge = (a: number, b: number, low: number) =>
  new Float32Array(512).map((_, i) => {
    const u = i / 512;
    return 0.3 + 0.5 * Math.exp(-(((u - a) / 0.12) ** 2)) + 0.4 * Math.exp(-(((u - b) / 0.12) ** 2)) - 0.05 * Math.exp(-(((u - low) / 0.03) ** 2));
  });

describe('skyline', () => {
  const r = [ridge(0.2, 0.8, 0.5), ridge(0.25, 0.75, 0.45)];
  it('is cut where the ridge is lowest', () => {
    expect(saddle(r[0], 0.3, 0.7)).toBeCloseTo(0.5, 1);
    expect(saddle(r[1], 0.3, 0.7)).toBeCloseTo(0.45, 1);
  });
  for (const first of [0, 2])
    it(`never puts a mountain beside itself (start ${first})`, () => {
      const p = around(r, first);
      const name = (q: (typeof p)[number]) => `${q.pic}:${q.from.toFixed(2)}`;
      p.forEach((q, i) => {
        expect(q.to).toBeGreaterThan(q.from);
        // two in a row are never the same, and straight ahead the same one does not come back within two places, unless mirrored
        expect(name(q)).not.toBe(name(p[(i + 1) % p.length]));
      });
      const ahead = [-2, -1, 0, 1, 2].map((i) => p[(i + p.length) % p.length]);
      expect(new Set(ahead.map((q) => name(q) + q.flip)).size).toBe(5);
    });
});
