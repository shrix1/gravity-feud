/** Automatic quality: who gets a coarser picture, and who must not. The real Game.measure() on a made-up computer. */
import { expect, test, vi } from 'vitest';

vi.stubGlobal('devicePixelRatio', 1);
vi.stubGlobal('document', { hidden: false });
const { Game } = await import('../../src/game/game.ts');

/** `cap`: pictures per second the screen or the browser allows. `gpu`: ms the card needs at full sharpness; `tells`: can the browser say so? */
function run(cap: number, gpu: number, script: number, tells: boolean, seconds = 60) {
  const g = Object.create(Game.prototype);
  Object.assign(g, { frames: [], tuneT: 0, slow: 0, stepDown: false, sharpMid: 0, useless: false, splitN: 1, phase: 'race', quality: 'high', scale: 1, level: { scale: 1 }, gpuMs: tells ? gpu : 0, cpuMs: script });
  g.saved = { slower: 0, settings: { graphics: { quality: 'auto', scale: 1 } } };
  g.resize = () => {};
  const f = 1 / cap;
  for (let t = 0; t < seconds; ) {
    const card = (gpu * (0.25 + 0.75 * g.scale * g.scale)) / 1000;
    // the screen shows a picture at its own beat: the next one after it is finished
    const dt = Math.max(1, Math.ceil((Math.max(card, script / 1000) - 1e-4) / f)) * f;
    g.gpuMs = tells ? card * 1000 : 0;
    g.measure(dt);
    t += dt;
  }
  return { scale: g.scale, steps: g.saved.slower };
}
vi.stubGlobal('localStorage', { setItem: () => {}, getItem: () => null });

test('a capped frame rate is not a slow computer', () => {
  for (const tells of [true, false])
    for (const cap of [30, 50]) {
      const q = run(cap, 4, 3, tells);
      expect(q, `${cap} pictures a second, ${tells ? 'known' : 'unknown'} card`).toEqual({ scale: 1, steps: 0 });
    }
});
test('a slow graphics card gets a coarser, then a simpler picture', () => {
  for (const tells of [true, false]) {
    const a = run(60, 24, 3, tells);
    expect(a.scale).toBeLessThan(0.85);
    expect(a.steps).toBe(0);
    expect(run(60, 90, 3, tells).steps, `far too slow, ${tells}`).toBeGreaterThan(0);
  }
});
test('a slow processor gets a simpler picture, and keeps its sharpness', () => {
  const q = run(60, 5, 30, true);
  expect(q.steps).toBeGreaterThan(0);
  expect(q.scale).toBe(1);
});
test('a fast computer keeps everything', () => {
  expect(run(60, 6, 4, true).steps).toBe(0);
  expect(run(60, 6, 4, true).scale).toBeGreaterThanOrEqual(1);
});
