/** Night races: who rides under which sky, lights along the way that nobody runs into, and lamps that never jump. */
import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { DS } from '../../shared/line.ts';
import { TRACKS } from '../../shared/tracks/index.ts';
import { cupSky, skyOf } from '../../shared/types.ts';
import { buildWorld, type World } from '../../shared/world.ts';
import { type Glow, Lamps } from '../../src/render/lamps.ts';
import { lanterns, type Spot } from '../../src/render/lanterns.ts';
import { lookOf } from '../../src/render/looks.ts';
import { Yard } from '../../src/render/places.ts';

describe('the sky', () => {
  it('follows from the number of an online race, the same for everybody, and all four come up', () => {
    const seen = Array.from({ length: 40 }, (_, i) => skyOf(i * 7 + 3));
    expect(new Set(seen)).toEqual(new Set(['day', 'evening', 'storm', 'night']));
    for (const s of [0, 1, 2 ** 31 - 1, 0x7ffffffe]) expect(skyOf(s)).toBe(skyOf(s));
  });
  it('a cup starts at midday, has a storm on the way and ends at night', () => {
    for (const n of [3, 6]) {
      const all = Array.from({ length: n }, (_, i) => cupSky(i + 1, n));
      expect(all[0]).toBe('day');
      expect(all[n - 1]).toBe('night');
      expect(all).toContain('storm');
      expect(all.filter((q) => q === 'night')).toHaveLength(1);
    }
    expect(cupSky(1, 1)).toBe('day');
  });
  it('every mountain has a night with a moon above the peaks', () => {
    for (const biome of ['evergreen', 'canyon', 'highline']) {
      const n = lookOf(biome, 'night');
      expect(n.sky.night).toBeTruthy();
      expect(n.weather).toBeUndefined();
      expect(n.sky.elevation).toBeGreaterThan(14);
      expect(n.sky.sunPower).toBeLessThan(lookOf(biome).sky.sunPower / 4);
      for (const l of ['day', 'evening', 'storm'] as const) expect(lookOf(biome, l).sky.night).toBeUndefined();
    }
  });
});

/** metres from a point to the edge of the nearest line, shortcuts included */
const room = (w: World, x: number, z: number) => {
  let best = 1e9;
  for (const L of w.lines) for (let i = 0; i < L.n; i++) if (Math.abs(L.x[i] - x) < 30 && Math.abs(L.z[i] - z) < 30) best = Math.min(best, Math.hypot(L.x[i] - x, L.z[i] - z) - L.w[i] / 2);
  return best;
};
for (const def of TRACKS)
  describe(`${def.id} at night`, () => {
    const w = buildWorld(def, { scatter: false });
    const main = w.lines[0];
    const glows: Glow[] = [];
    const hung: { x: number; z: number; reach: number }[] = [];
    const people: Spot[] = w.crowds.map((c) => {
      const i = Math.round((c.s0 + c.s1) / 2 / DS);
      const d = c.side * (main.w[i] / 2 + c.room + 0.4);
      const x = main.x[i] + Math.cos(main.yaw[i]) * d;
      const z = main.z[i] - Math.sin(main.yaw[i]) * d;
      return { x, y: w.hf.h(x, z), z };
    });
    lanterns(w, new Yard(w), { glow: (g: Glow) => glows.push(g), lantern: (x: number, _y: number, z: number, _h: number, _p: number, reach: number) => hung.push({ x, z, reach }) } as unknown as Lamps, people, (x, z) => w.hf.h(x, z), () => true);

    it('shows the way: never more than 60 m without a light at the side of the trail', () => {
      const small = glows.filter((g) => g.size < 0.4);
      let last = 60;
      for (let s = 60; s < w.finishS - 172; s += 4) {
        const i = Math.round(s / DS);
        if (small.some((g) => Math.hypot(g.x - main.x[i], g.z - main.z[i]) < main.w[i] / 2 + 4)) last = s;
        expect(s - last, `at ${s} m`).toBeLessThan(60);
      }
    });
    it('puts no post on a trail', () => {
      for (const h of hung) if (h.reach === 3) expect(room(w, h.x, h.z)).toBeGreaterThan(0.1);
    });
    it('hangs a lantern where people stand', () => {
      const bright = hung.filter((h) => h.reach > 10);
      const dark = people.filter((p) => !bright.some((h) => Math.hypot(h.x - p.x, h.z - p.z) < 9));
      expect(dark.length).toBeLessThanOrEqual(1);
    });
  });

describe('lamps in a picture', () => {
  const w = { hf: { x0: 0, z0: 0, h: () => 0 }, nx1: 64, nz1: 64, lines: [{ n: 2, x: [0, 0], z: [0, 1] }] } as unknown as World;
  const cam = new THREE.PerspectiveCamera();
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const set = (at: number[], people = 1) => {
    const l = new Lamps(w);
    l.finish();
    at.forEach((z, i) => l.ride(i, 1, i < people, V(0, 1.6, -z), V(0, 1, -z), V(0, 1, -z), V(0, 0, -1), V(0, 0, 1), 30));
    l.aim(cam);
    return l as unknown as { uN: { value: number }; uAt: { array: THREE.Vector4[] } };
  };
  const power = (l: ReturnType<typeof set>, z: number) => l.uAt.array.slice(0, l.uN.value).find((q) => Math.abs(q.z + z) < 0.4)?.w ?? 0;
  it('are at most three, the nearest ones, and one for each of four players', () => {
    const l = set([4, 9, 12, 20, 26, 31, 40]);
    expect(l.uN.value).toBe(3);
    expect(power(l, 4)).toBeGreaterThan(power(l, 9));
    expect(power(l, 20)).toBe(0);
    const four = set([4, 9, 12, 20], 4);
    expect(four.uN.value).toBe(4);
    for (const z of [4, 9, 12, 20]) expect(power(four, z)).toBeGreaterThan(5);
  });
  it('fade before they fall out of the list', () => {
    // the third and the fourth change places: neither of them may be bright at that moment
    expect(power(set([4, 9, 20, 20.02]), 20)).toBeLessThan(0.2);
    expect(power(set([4, 9, 20, 26]), 20)).toBeGreaterThan(1);
    expect(power(set([4, 84.9]), 84.9)).toBeLessThan(0.1);
  });
  it('do not count when they are out', () => {
    const l = new Lamps(w);
    l.finish();
    l.aim(cam);
    expect((l as unknown as { uN: { value: number } }).uN.value).toBe(0);
  });
});
