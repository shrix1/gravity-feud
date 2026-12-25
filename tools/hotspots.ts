/** Where do people fall? Four made-up players ride a course a few times each; lists the stretches of 40 m that throw many of them. node tools/hotspots.ts track [runs] */
import { Sim } from '../shared/race.ts';
import { trackById } from '../shared/tracks/index.ts';
import { buildWorld } from '../shared/world.ts';
import { Human, PEOPLE } from './human.ts';

const id = process.argv[2] ?? 'blackpine';
const runs = Number(process.argv[3] ?? 10);
const w = buildWorld(trackById(id));
const BIN = 40;
const passed: number[] = [];
const fell: Record<string, number>[] = [];
const perRun: string[] = [];
for (const who of [PEOPLE.beginnerKeys, PEOPLE.casualKeys, PEOPLE.casualPad, PEOPLE.regularPad]) {
  let falls = 0;
  for (let seed = 1; seed <= runs; seed++) {
    const sim = new Sim(w, { mode: 'race', difficulty: 1, fighting: false, seed, riders: ['human'] });
    const r = sim.riders[0];
    r.assist = 0.7;
    const human = new Human(who, seed);
    sim.startCountdown(0.3);
    let last = -1;
    for (let i = 0; i < 260 * 120 && !r.s.finishTime; i++) {
      if (sim.phase === 'race' && i % 2 === 0) {
        const { steer, brake, hop, boost } = human.think(r, w, sim.ground);
        Object.assign(r.in, { steer, brake: brake ? 1 : 0, throttle: brake ? 0 : 1, hop, boost, lean: 0 });
      }
      sim.step();
      const k = Math.floor(r.s.progress / BIN);
      while (last < k) passed[++last] = (passed[last] ?? 0) + 1;
      for (const e of sim.takeEvents())
        if (e.t === 'crash') {
          falls++;
          const by = (fell[Math.floor(r.s.progress / BIN)] ??= {});
          const what = e.cause + (r.t.line ? ` on ${w.lines[r.t.line].name}` : '');
          by[what] = (by[what] ?? 0) + 1;
        }
    }
  }
  perRun.push(`${who.name} ${(falls / runs).toFixed(1)}`);
}
console.log(`${id}, falls per run: ${perRun.join(', ')}`);
fell
  .map((by, k) => ({ k, by, share: Object.values(by).reduce((a, b) => a + b, 0) / (passed[k] || 1) }))
  .filter((q) => q.share >= 0.12)
  .sort((a, b) => b.share - a.share)
  .slice(0, 8)
  .forEach((q) => console.log(`   ${q.k * BIN}-${(q.k + 1) * BIN} m: ${(q.share * 100).toFixed(0)} % (${Object.entries(q.by).map(([c, n]) => `${c} ${n}`).join(', ')})`));
