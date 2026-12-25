/** When does the first rider crash? For filming falls. node tools/crashtime.ts track seed */
import { Sim } from '../shared/race.ts';
import { newBrain, think } from '../shared/ai.ts';
import { DT } from '../shared/bike.ts';
import { trackById } from '../shared/tracks/index.ts';
import { buildWorld } from '../shared/world.ts';
const w = buildWorld(trackById(process.argv[2] ?? 'blackpine'));
const sim = new Sim(w, { mode: 'race', difficulty: 2, fighting: true, seed: Number(process.argv[3] ?? 1), riders: ['human', ...Array(7).fill('bot')] as never });
const b = newBrain(0, 2, 99);
sim.startCountdown(1);
const out: string[] = [];
while (sim.time < 150 && out.length < 8) {
  if (sim.phase === 'race') think(b, sim.riders[0], sim.ground, sim.riders, DT, sim.time, true);
  sim.step();
  for (const e of sim.takeEvents()) if ('id' in e && e.id === 0 && (e.t === 'crash' || e.t === 'hit')) out.push(`${e.t}${e.t === 'crash' ? ':' + e.cause : ''}@${sim.time.toFixed(1)}s(${sim.riders[0].s.progress.toFixed(0)}m)`);
}
console.log(process.argv[2], out.join(' '));
