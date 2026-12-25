import { describe, expect, it } from 'vitest';
import { DROPS, Lens, splashes } from '../../src/render/lens.ts';
import { newBikeState, RiderMode, Surf } from '../../shared/types.ts';

const dice = (seed = 7) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const DT = 1 / 60;

describe('drops on the lens', () => {
  it('are few and small, keep to the sides, and are gone after two seconds', () => {
    const l = new Lens(dice());
    for (let i = 0; i < 20; i++) l.splash(1);
    expect(l.drops.length).toBe(DROPS);
    for (let t = 0; t < 2; t += DT) {
      for (const d of l.drops) {
        expect(Math.abs(d.x - 0.5)).toBeGreaterThan(0.24);
        expect(d.r).toBeLessThan(0.03);
      }
      l.update(DT, { rain: 0, spray: 0, creek: 0 }, 16 / 9);
    }
    expect(l.drops.length).toBe(0);
  });
  it('run down, never up', () => {
    const l = new Lens(dice(3));
    l.splash(1);
    const from = new Map(l.drops.map((d) => [d, d.y]));
    for (let i = 0; i < 80; i++) l.update(DT, { rain: 0, spray: 0, creek: 0 }, 1.6);
    for (const d of l.drops) expect(d.y).toBeGreaterThanOrEqual(from.get(d)!);
    expect(l.drops.some((d) => d.y > from.get(d)! + 0.02)).toBe(true);
  });
  it('a creek splashes once on the way in, not on every picture of the crossing', () => {
    const l = new Lens(dice(5));
    l.update(DT, { rain: 0, spray: 0, creek: 1 }, 1.6);
    const first = l.drops.length;
    expect(first).toBeGreaterThan(3);
    for (let i = 0; i < 12; i++) l.update(DT, { rain: 0, spray: 0, creek: 1 }, 1.6);
    expect(l.drops.length).toBeLessThanOrEqual(first + 2);
  });
  it('come steadily in the rain, but never many at a time; none when it is dry', () => {
    const l = new Lens(dice(11));
    let most = 0;
    let all = 0;
    for (let i = 0; i < 60 * 30; i++) {
      l.update(DT, { rain: 1, spray: 0, creek: 0 }, 1.6);
      most = Math.max(most, l.drops.length);
      all += l.drops.length;
    }
    expect(most).toBeLessThanOrEqual(6);
    expect(all / 1800).toBeGreaterThan(0.8);
    const dry = new Lens(dice(11));
    for (let i = 0; i < 600; i++) dry.update(DT, { rain: 0, spray: 0, creek: 0 }, 1.6);
    expect(dry.drops.length).toBe(0);
  });
  it('nothing moves while the race is paused', () => {
    const l = new Lens(dice());
    l.splash(1);
    const was = l.drops.map((d) => ({ ...d }));
    l.update(0, { rain: 1, spray: 1, creek: 1 }, 1.6);
    expect(l.drops).toEqual(was);
  });
});

describe('what splashes', () => {
  const me = Object.assign(newBikeState(0), { mode: RiderMode.RIDE, speed: 15 });
  const him = (z: number, x = 0, surface: number = Surf.DIRT) => Object.assign(newBikeState(1), { mode: RiderMode.RIDE, speed: 15, z, x, surface });
  it('a rear wheel right in front, in the wet only', () => {
    expect(splashes(me, [me, him(2)], 0, 0).spray).toBe(0);
    expect(splashes(me, [me, him(2)], 1, 0).spray).toBeGreaterThan(0.4);
    expect(splashes(me, [me, him(2, 0, Surf.MUD)], 0, 0).spray).toBeGreaterThan(0.4);
    for (const o of [him(-2), him(12), him(2, 3)]) expect(splashes(me, [me, o], 1, 0).spray).toBe(0);
  });
  it('a creek, for whoever rides through it', () => {
    expect(splashes({ ...me, surface: Surf.MUD }, [], 0, 0).creek).toBeGreaterThan(0.8);
    expect(splashes({ ...me, surface: Surf.MUD, onF: false, onR: false }, [], 0, 0).creek).toBe(0);
    expect(splashes(me, [], 1, 0).creek).toBe(0);
  });
  it('less rain under trees', () => expect(splashes(me, [me], 1, 1).rain).toBeLessThan(splashes(me, [me], 1, 0).rain * 0.5));
});
