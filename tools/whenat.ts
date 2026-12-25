/** When does the filmed rider pass given places? For tools/shot.mjs. node tools/whenat.ts track seed name=metres ... */
import { newBrain, think } from '../shared/ai.ts';
import { DT } from '../shared/bike.ts';
import { Sim } from '../shared/race.ts';
import { trackById } from '../shared/tracks/index.ts';
import { buildWorld } from '../shared/world.ts';
const [, , id, seed, ...at] = process.argv;
const w = buildWorld(trackById(id));
const sim = new Sim(w, { mode: 'race', difficulty: 2, fighting: true, seed: Number(seed), riders: ['human', ...Array(7).fill('bot')] as never });
const b = newBrain(0, 2, 99);
const want = at.map((q) => q.split('=')).map(([n, s]) => ({ n, s: Number(s), t: 0 }));
sim.startCountdown(1);
while (sim.time < 200 && want.some((q) => !q.t)) {
  if (sim.phase === 'race') think(b, sim.riders[0], sim.ground, sim.riders, DT, sim.time, true);
  sim.step();
  for (const q of want) if (!q.t && sim.riders[0].s.progress >= q.s) q.t = sim.time;
}
console.log(id, want.map((q) => `${q.n}@${q.t.toFixed(1)}`).join(' '), '| hazards:', w.hazards.map((h) => `${h.kind}:${h.model}@${h.s.toFixed(0)}`).join(' '));
