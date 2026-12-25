/** A run is recorded, packed, unpacked and ridden again: is it the same run, and does rubbish stay out? */
import { expect, it } from 'vitest';
import { newBrain, think } from '../../shared/ai.ts';
import { DT } from '../../shared/bike.ts';
import { MAX_GHOST } from '../../shared/protocol.ts';
import { Sim } from '../../shared/race.ts';
import { markOf, TRACKS } from '../../shared/tracks/index.ts';
import { RiderMode } from '../../shared/types.ts';
import { buildWorld } from '../../shared/world.ts';
import { Ghost, packRun, Recorder, unpackRun } from '../../src/game/ghost.ts';
import { ROSTER } from '../../src/game/roster.ts';

it('records a run and plays it back within centimetres', async () => {
  const w = buildWorld(TRACKS[0]);
  const sim = new Sim(w, { mode: 'race', difficulty: 2, fighting: false, seed: 4, riders: ['human'] as never });
  const b = newBrain(0, 2, 8);
  const rec = new Recorder();
  const truth: { t: number; x: number; y: number; z: number; p: number; down: boolean }[] = [];
  sim.startCountdown(0.05);
  for (let i = 0; i < 240 * 120 && sim.phase !== 'over'; i++) {
    think(b, sim.riders[0], sim.ground, sim.riders, DT, sim.time, false);
    sim.step();
    const s = sim.riders[0].s;
    // frames, not steps
    if (i % 2 === 0 && sim.phase === 'race') rec.push(s, sim.time);
    if (i % 60 === 0 && sim.time > 1) truth.push({ t: sim.time, x: s.x, y: s.y, z: s.z, p: s.progress, down: s.mode === RiderMode.CRASH });
  }
  const time = sim.riders[0].s.finishTime;
  expect(time).toBeGreaterThan(60);
  const run = rec.take('blackpine', ROSTER[0], time);
  const z = (await packRun(run))!;
  expect(z.length).toBeLessThan(MAX_GHOST);
  const back = (await unpackRun(z))!;
  expect(back.time).toBe(time);
  expect(back.name).toBe(ROSTER[0].name);

  const g = new Ghost(back);
  const off: number[] = [];
  let k = 0;
  for (let t = 0; t < time; t += 1 / 60) {
    const s = g.at(t);
    while (k < truth.length && truth[k].t <= t) {
      const q = truth[k++];
      off.push(Math.hypot(s.x - q.x, s.y - q.y, s.z - q.z));
    }
  }
  off.sort((a, c) => a - c);
  // one frame at 25 m/s is 0.4 m
  expect(off[Math.floor(off.length * 0.95)]).toBeLessThan(0.6);
  // after a fall a rider covers a few metres twice: the first time is the one that counts
  let far = 0;
  for (const q of truth) {
    // (between two records of a fall there may be half a metre that is only written down when the rider comes by again)
    if (q.p <= far) continue;
    far = q.p;
    if (q.down) continue;
    const t = g.timeAt(q.p);
    if (t !== null) expect(Math.abs(t - q.t)).toBeLessThan(0.35);
  }
  expect(g.timeAt(1e6)).toBeNull();

  // damaged or made-up files are refused, never thrown
  const bad = z.slice();
  bad[40] ^= 255;
  expect(await unpackRun(bad)).toBeNull();
  expect(await unpackRun(new Uint8Array([1, 2, 3]))).toBeNull();
  expect(await unpackRun(new Uint8Array(0))).toBeNull();

  // a run from before the course was rebuilt would go through the air and through the ground
  const pipe = async (b: Uint8Array, s: ReadableWritablePair) => new Uint8Array(await new Response(new Blob([b as never]).stream().pipeThrough(s)).arrayBuffer());
  const raw = await pipe(z, new DecompressionStream('deflate-raw'));
  const mark = new TextEncoder().encode(markOf('blackpine'));
  const at = raw.findIndex((_, i) => mark.every((c, n) => raw[i + n] === c));
  expect(at).toBeGreaterThan(0);
  raw[at] ^= 1;
  expect(await unpackRun(await pipe(raw, new CompressionStream('deflate-raw')))).toBeNull();
}, 30000);

it('marks every layout of a course differently', () => {
  expect(new Set(TRACKS.map((t) => markOf(t.id))).size).toBe(TRACKS.length);
  // it is part of an address of the board, which takes 24 characters
  for (const t of TRACKS) expect(`${t.id}-${markOf(t.id)}`).toMatch(/^[a-z0-9][a-z0-9_-]{0,23}$/);
});
