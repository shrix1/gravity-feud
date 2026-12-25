/** Time trials by made-up people, and by a sure hand with and without the shortcuts: what the medals are set by. node tools/trials.ts track */
import type { Rider } from '../shared/bike.ts';
import { Sim } from '../shared/race.ts';
import { trackById } from '../shared/tracks/index.ts';
import { buildWorld } from '../shared/world.ts';
import { along, Human, PEOPLE, type Person } from './human.ts';

const id = process.argv[2] ?? 'blackpine';
const w = buildWorld(trackById(id));
const trial = (ride: (r: Rider, sim: Sim, step: number) => void) => {
  const sim = new Sim(w, { mode: 'trial', difficulty: 1, fighting: false, seed: 1, riders: ['human'] });
  const r = sim.riders[0];
  r.assist = 0.7;
  sim.startCountdown(0.3);
  for (let i = 0; i < 300 * 120 && !r.s.finishTime; i++) {
    if (sim.phase === 'race') ride(r, sim, i);
    sim.step();
  }
  return r.s.finishTime || 300;
};
const say = (who: string, t: number[]) => console.log(`${id.padEnd(9)} ${who.padEnd(24)} best ${Math.min(...t).toFixed(1)}   ${t.map((q) => q.toFixed(0)).join(' ')}`);
const person = (who: Person, seed: number) => {
  const h = new Human(who, seed);
  return trial((r, sim, i) => {
    if (i % 2) return;
    const { steer, brake, hop, boost } = h.think(r, w, sim.ground);
    Object.assign(r.in, { steer, brake: brake ? 1 : 0, throttle: brake ? 0 : 1, hop, boost, lean: 0 });
  });
};
for (const who of [PEOPLE.beginnerKeys, PEOPLE.casualPad, PEOPLE.regularPad]) say(who.name, [1, 2, 3, 4, 5].map((seed) => person(who, seed)));
for (const cuts of [true, false])
  say(
    cuts ? 'sure hand, shortcuts' : 'sure hand, main trail',
    [16, 26].flatMap((nerve) =>
      [-0.7, 0, 0.7].map((off) =>
        trial((r, sim) => {
          const next = cuts ? w.lines.slice(1).find((L) => r.s.progress < L.to + 24 && r.s.progress > L.from - 40) : undefined;
          along(r, w, sim.ground, next?.id ?? 0, { nerve, off, hop: true, boost: true });
        }),
      ),
    ),
  );
