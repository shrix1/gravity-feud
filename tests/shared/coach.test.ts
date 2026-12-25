/** The hints: right one at the right time, gone when learned. */
import { expect, it } from 'vitest';
import { newBrain, think } from '../../shared/ai.ts';
import { DT } from '../../shared/bike.ts';
import { Sim } from '../../shared/race.ts';
import { TRACKS } from '../../shared/tracks/index.ts';
import { buildWorld } from '../../shared/world.ts';
import { Coach } from '../../src/game/coach.ts';

it('explains things when they matter and stops once they are learned', () => {
  const w = buildWorld(TRACKS[0]);
  const learned: Record<string, number> = {};
  const seen = new Map<string, number>();
  const ride = (seconds: number, pedal: number) => {
    const sim = new Sim(w, { mode: 'race', difficulty: 1, fighting: true, seed: 3, riders: ['human', ...Array(7).fill('bot')] as never });
    const coach = new Coach(learned);
    const b = newBrain(0, 2, 5);
    seen.clear();
    sim.startCountdown(2);
    const r = sim.riders[0];
    for (let i = 0; i < seconds * 60; i++) {
      for (let k = 0; k < 2; k++) {
        if (sim.phase === 'race' && sim.time > pedal) think(b, r, sim.ground, sim.riders, DT, sim.time, true);
        sim.step();
      }
      const t = coach.step(1 / 60, sim.phase === 'race', r, sim.riders, w, true);
      if (t) seen.set(t, (seen.get(t) ?? 0) + 1 / 60);
    }
  };
  // somebody who does not touch anything for four seconds
  ride(60, 4);
  const texts = [...seen.keys()];
  expect(texts[0]).toContain('{pedal}');
  expect(texts.some((t) => t.includes('{hop}'))).toBe(true);
  // every hint stays long enough to be read
  for (const s of seen.values()) expect(s).toBeGreaterThan(1);
  // hints are on for a small part of the race only
  const total = () => [...seen.values()].reduce((a, b) => a + b, 0);
  const first = total();
  expect(first).toBeLessThan(30);
  ride(60, 0);
  ride(60, 0);
  // the third race is much quieter: only what has not been tried yet
  expect(total()).toBeLessThan(first * 0.7);
  expect([...seen.keys()].some((t) => t.includes('{hop}, let go'))).toBe(false);
}, 30000);
