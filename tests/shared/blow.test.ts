/** When a blow counts: once per swing, with the arm long, and for whoever was there when it went out. */
import { expect, it } from 'vitest';
import { DT } from '../../shared/bike.ts';
import { Sim, SWING, WEAPONS } from '../../shared/race.ts';
import { trackById } from '../../shared/tracks/index.ts';
import { type GameEvent, RiderMode, Weapon } from '../../shared/types.ts';
import { buildWorld } from '../../shared/world.ts';

const world = buildWorld(trackById('blackpine'));
/** two riders side by side, the second one `left` metres to the left of the first, who strikes to that side */
function duel(left: number, weapon: Weapon, drift = 0) {
  const sim = new Sim(world, { mode: 'race', difficulty: 2, fighting: true, seed: 1, riders: ['human', 'human'] });
  const [a, b] = sim.riders;
  sim.phase = 'race';
  sim.time = 5;
  a.s.mode = b.s.mode = RiderMode.RIDE;
  a.s.weapon = weapon;
  a.in.attackL = true;
  const hits: { t: number; down: boolean }[] = [];
  let longest = 0;
  for (let i = 0; i < 70; i++) {
    const s = a.s;
    // held in place: only the blow is on trial here
    const d = left + drift * i * DT;
    Object.assign(b.s, { x: s.x + Math.cos(s.yaw) * d, y: s.y, z: s.z - Math.sin(s.yaw) * d, yaw: s.yaw, mode: RiderMode.RIDE });
    sim.step();
    longest = Math.max(longest, s.attackT);
    for (const e of sim.takeEvents() as GameEvent[]) if (e.t === 'hit' && e.by === 0) hits.push({ t: s.attackT, down: e.down });
  }
  return { hits, longest, a, b };
}

it.each([Weapon.FIST, Weapon.KICK, Weapon.SHOVE, Weapon.STICK])('weapon %i hits once, when the arm is long, and the swing goes on to its end', (w) => {
  const { hits, longest, b } = duel(1.1, w);
  expect(hits.length).toBe(1);
  expect(hits[0].t).toBeGreaterThanOrEqual(SWING.hit);
  expect(hits[0].t).toBeLessThan(SWING.hit + 2 * DT);
  // the clock does not jump: what is seen is the whole swing
  expect(longest).toBeGreaterThan(SWING.end - 2 * DT);
  expect(b.s.balance).toBeLessThan(1);
});

it('gets nobody out of reach, and nobody on the other side', () => {
  expect(duel(WEAPONS[Weapon.FIST].reach + 0.6, Weapon.FIST).hits.length).toBe(0);
  expect(duel(-1.1, Weapon.FIST).hits.length).toBe(0);
});

it('still gets who was within reach when the arm went out and only just drifts off', () => {
  // 1.6 m away when the arm goes out, 1.72 m when the blow counts: a hand's breadth beyond the reach of a fist
  expect(duel(1.42, Weapon.FIST, 2).hits.length).toBe(1);
  // caught just the same, but more than two metres away by then: a real swerve
  expect(duel(0.75, Weapon.FIST, 9.3).hits.length).toBe(0);
});
