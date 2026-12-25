/** Automatic quality: who gets a coarser picture, and who must not. The real Game.measure() on a made-up computer. */
import { expect, test, vi } from 'vitest';

vi.stubGlobal('devicePixelRatio', 1);
vi.stubGlobal('document', { hidden: false });
const { Game } = await import('../../src/game/game.ts');

/** `cap`: pictures per second the screen or the browser allows. `gpu`: ms the card needs at full sharpness; `tells`: can the browser say so? */
function run(cap: number, gpu: number, script: number, tells: boolean, seconds = 60, start = 1) {
  const g = Object.create(Game.prototype);
  Object.assign(g, { frames: [], tuneT: 0, slow: 0, stepDown: false, sharpMid: 0, useless: false, splitN: 1, phase: 'race', quality: 'high', scale: start, level: { scale: 1 }, gpuMs: tells ? gpu : 0, cpuMs: script });
  g.saved = { slower: 0, settings: { graphics: { quality: 'auto', scale: 1 } } };
  g.resize = () => {};
  const f = 1 / cap;
  let behind = 0;
  for (let t = 0; t < seconds; ) {
    const card = (gpu * (0.25 + 0.75 * g.scale * g.scale)) / 1000;
    // as measured in Chrome: every picture stays for whole beats of the screen, and on average for as long as the next one takes
    behind = Math.max(0, behind + Math.max(card, script / 1000) - f);
    const dt = (1 + Math.floor(behind / f + 1e-6)) * f;
    behind -= dt - f;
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
    for (const ms of [42, 90]) expect(run(60, ms, 3, tells).steps, `too slow even at its coarsest, ${ms} ms, ${tells}`).toBeGreaterThan(0);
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
test('sharpness that was given up comes back when it fits again', () => {
  expect(run(60, 11, 4, true, 60, 0.6).scale).toBe(1);
  // but not so far that it would have to go again at the next steep corner
  expect(run(60, 15, 4, true, 60, 0.6).scale).toBeLessThan(0.9);
});
