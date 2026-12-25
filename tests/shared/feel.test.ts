import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { feel, newFeel, soil } from '../../src/render/feel.ts';
import { spokesOf } from '../../src/render/fuse.ts';
import { blurOf, sweepOf, turned } from '../../src/render/spin.ts';
import { newBikeState, RiderMode, Surf } from '../../shared/types.ts';

const DT = 1 / 60;
const ride = (v: number) => Object.assign(newBikeState(0), { mode: RiderMode.RIDE, speed: v, vz: v });
/** rides on for some seconds and hands every step to `each` */
const go = (f: ReturnType<typeof newFeel>, s: ReturnType<typeof ride>, seconds: number, each?: (t: number) => void, wet = 0) => {
  for (let t = 0; t < seconds; t += DT) {
    s.wheelF += (s.speed / 0.37) * DT;
    s.wheelR += (s.speed / 0.37) * DT;
    each?.(t);
    feel(f, s, DT, 0, wet);
  }
};

describe('wheels', () => {
  it('show every spoke at walking pace and none at speed', () => {
    expect(blurOf(1.4 / 0.37)).toBe(0);
    expect(blurOf(9 / 0.37)).toBe(1);
    expect(sweepOf(200)).toBeCloseTo(Math.PI / 4);
  });
  it('turn on where an angle wraps round, and stand still when they are held', () => {
    const TWO = Math.PI * 2;
    expect(turned(0.2, TWO - 0.1, 0.3)).toBeCloseTo(0.3);
    expect(turned(5, 5, 0.6)).toBe(0);
    expect(turned(5.6, 5, 0.6)).toBeCloseTo(0.6);
  });
  it('know their spokes and nipples from hub, cassette and valve', () => {
    // three-sided needles from one radius to another
    const rod = (from: number, to: number) => [[0, 0.37 + from, 0.63], [0.01, 0.37 + from, 0.63], [0, 0.37 + to, 0.63]];
    const rods = [rod(0.0275, 0.2915), rod(0.278, 0.2925), rod(0.2485, 0.2925), rod(0.01, 0.05)];
    const p = new THREE.BufferAttribute(new Float32Array(rods.flat(2)), 3);
    const thin = spokesOf(p, Array.from({ length: 12 }, (_, i) => i), new THREE.Vector3(0, 0.37, 0.63));
    expect([0, 3, 6, 9].map((i) => thin[i])).toEqual([1, 1, 0, 0]);
  });
});

describe('brakes', () => {
  it('stay cold from a touch, glow after long hard braking, and cool down again', () => {
    const f = newFeel();
    const s = ride(15);
    s.braking = 1;
    go(f, s, 0.5);
    expect(f.heat).toBeLessThan(0.25);
    go(f, s, 3);
    expect(f.heat).toBeGreaterThan(0.6);
    s.braking = 0;
    go(f, s, 12);
    expect(f.heat).toBeLessThan(0.05);
  });
  it('get less hot in the rain, and never without wheels on the ground', () => {
    const dry = newFeel();
    const wet = newFeel();
    const air = newFeel();
    const s = ride(15);
    s.braking = 1;
    go(dry, { ...s }, 3);
    go(wet, { ...s }, 3, undefined, 1);
    go(air, { ...s, onF: false, onR: false }, 3);
    expect(wet.heat).toBeLessThan(dry.heat * 0.9);
    expect(air.heat).toBe(0);
  });
});

describe('cloth and chain', () => {
  it('hang still when nobody moves', () => {
    const f = newFeel();
    go(f, ride(0), 3);
    expect(f.wind).toBe(0);
    expect(f.rough).toBeLessThan(0.001);
    expect(Math.abs(f.chain)).toBeLessThan(0.001);
  });
  it('flutter with speed; the chain whips on rough ground, within its bounds, and calms down', () => {
    const f = newFeel();
    const s = ride(20);
    let most = 0;
    go(f, s, 2, (t) => {
      s.compR = 0.4 + 0.3 * Math.sin(t * 40);
      s.compF = 0.4 + 0.3 * Math.sin(t * 40 + 1);
      most = Math.max(most, Math.abs(f.chain));
    });
    expect(f.wind).toBeGreaterThan(0.85);
    expect(f.rough).toBeGreaterThan(0.5);
    expect(most).toBeGreaterThan(0.3);
    expect(most).toBeLessThanOrEqual(1);
    go(f, s, 2);
    expect(Math.abs(f.chain)).toBeLessThan(0.05);
  });
  it('remember where they were a picture ago, also when nothing moves on', () => {
    const f = newFeel();
    const s = ride(20);
    go(f, s, 1);
    const at = f.flap;
    feel(f, s, DT);
    expect(f.flapWas).toBe(at);
    feel(f, s, 0);
    expect(f.flapWas).toBe(f.flap);
  });
});

describe('mud', () => {
  const after = (dirt: number, s: ReturnType<typeof ride>, seconds: number, wet = 0) => {
    for (let t = 0; t < seconds; t += DT) dirt = soil(dirt, s, DT, wet);
    return dirt;
  };
  it('builds up over a race, faster on soft ground, and not while standing', () => {
    const dry = after(0.18, ride(12), 120);
    expect(dry).toBeGreaterThan(0.45);
    expect(after(0.18, Object.assign(ride(12), { surface: Surf.LOAM }), 120)).toBeGreaterThan(dry);
    expect(after(0.18, ride(0), 120)).toBe(0.18);
  });
  it('comes off in a creek and in the rain, but never all of it, and a clean bike does not get cleaner', () => {
    const creek = Object.assign(ride(12), { surface: Surf.MUD });
    const washed = after(0.9, creek, 1);
    expect(washed).toBeLessThan(0.7);
    expect(after(0.9, creek, 60)).toBeGreaterThanOrEqual(0.3);
    expect(after(0.9, ride(12), 60, 1)).toBeLessThan(after(0.9, ride(12), 60, 0));
    expect(after(0.1, creek, 5)).toBe(0.1);
  });
});
