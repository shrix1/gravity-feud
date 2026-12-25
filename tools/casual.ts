/**
 * How does an ordinary person get down the hill? A made-up player with human weaknesses: sees with a delay, steers with keys or
 * a sloppy stick, misjudges corners, hops too early or too late. node tools/casual.ts track [races]
 */
import { Sim } from '../shared/race.ts';
import { trackById } from '../shared/tracks/index.ts';
import { buildWorld } from '../shared/world.ts';
import { Human, PEOPLE } from './human.ts';

const id = process.argv[2] ?? 'blackpine';
const races = Number(process.argv[3] ?? 4);
const levels = (process.argv[4] ?? '1').split(',').map(Number);
const w = buildWorld(trackById(id));
for (const level of levels) for (const who of [PEOPLE.beginnerKeys, PEOPLE.casualKeys, PEOPLE.casualPad, PEOPLE.regularPad]) {
  const times: number[] = [];
  const places: number[] = [];
  const wins: number[] = [];
  const lasts: number[] = [];
  const cause: Record<string, number> = {};
  const where: Record<string, number> = {};
  let off = 0;
  let steps = 0;
  for (let seed = 1; seed <= races; seed++) {
    const sim = new Sim(w, { mode: 'race', difficulty: level as 1, fighting: true, seed, riders: [...Array(7).fill('bot'), 'human'] as never });
    const r = sim.riders[7];
    r.assist = 0.7;
    const human = new Human(who, seed);
    sim.startCountdown(0.5);
    for (let i = 0; i < 330 * 120 && sim.phase !== 'over' && r.s.finishTime === 0; i++) {
      if (sim.phase === 'race' && i % 2 === 0) {
        const { steer, brake, hop, boost } = human.think(r, w, sim.ground);
        Object.assign(r.in, { steer, brake: brake ? 1 : 0, throttle: brake ? 0 : 1, hop, boost, lean: 0 });
      }
      sim.step();
      steps++;
      if (Math.abs(r.t.d) > r.t.hw + 0.4) off++;
      for (const q of sim.takeEvents()) if (q.t === 'crash' && q.id === 7) {
        cause[q.cause] = (cause[q.cause] ?? 0) + 1;
        const k = `${q.cause}@${Math.round(r.s.progress / 30) * 30}${r.t.line ? 'L' + r.t.line : ''}`;
        where[k] = (where[k] ?? 0) + 1;
      }
    }
    times.push(r.s.finishTime || 330);
    places.push(sim.place(7));
    // where would the others have come in?
    for (let i = 0; i < 60 * 120 && sim.phase !== 'over'; i++) sim.step();
    const t = sim.riders.slice(0, 7).map((q) => q.s.finishTime || 330);
    wins.push(Math.min(...t));
    lasts.push(Math.max(...t));
  }
  const avg = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
  const falls = Object.values(cause).reduce((a, b) => a + b, 0) / races;
  console.log(`${id.padEnd(9)} level ${level} ${who.name.padEnd(20)} ${avg(times).toFixed(0)} s, place ${avg(places).toFixed(1)} (${places.join(' ')}), winner ${avg(wins).toFixed(0)} s, last ${avg(lasts).toFixed(0)} s, ${falls.toFixed(1)} falls (${Object.entries(cause).map(([k, n]) => `${k} ${(n / races).toFixed(1)}`).join(', ')}), off the trail ${((off / steps) * 100).toFixed(0)}% | ${Object.entries(where).sort((a, b) => b[1] - a[1]).slice(0, 7).map(([k, n]) => `${k}:${n}`).join(' ')}`);
}
