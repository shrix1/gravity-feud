/** Rides a track with fast computer riders and stores the speeds they reach, so jump landings fit reality. node tools/bake-speeds.ts blackpine [rounds] */
import { readFileSync, writeFileSync } from 'node:fs';
import { Sim } from '../shared/race.ts';
import { SPEEDS } from '../shared/tracks/speeds.ts';
import { trackById, TRACKS } from '../shared/tracks/index.ts';
import { RiderMode } from '../shared/types.ts';
import { buildWorld } from '../shared/world.ts';

const id = process.argv[2] ?? 'blackpine';
// trackById() answers an unknown name with the first course, and that one would be measured
if (!TRACKS.some((t) => t.id === id)) throw new Error(`"${id}" is not in the list in shared/tracks/index.ts`);
const rounds = Number(process.argv[3] ?? 3);
const all: typeof SPEEDS = JSON.parse(JSON.stringify(SPEEDS));
for (let k = 0; k < rounds; k++) {
  const w = buildWorld({ ...trackById(id), speeds: all[id] });
  const acc = w.lines.map((L) => Array.from({ length: Math.ceil(L.length / 10) + 1 }, () => [] as number[]));
  let best = 1e9;
  // every rider alone on the hill would be too clean, a full field too messy: four at a time, twice
  for (const seed of [11 + k, 47 + k]) {
    const sim = new Sim(w, { mode: 'race', difficulty: 2, fighting: false, seed, riders: ['bot', 'bot', 'bot', 'bot'] });
    // push some of them down every shortcut so that those get measured too
    sim.brains.forEach((b, i) => w.lines.forEach((L) => { if (b && L.id) b.choice[L.id] = i % 2 === 0; }));
    sim.startCountdown(1);
    while (sim.phase !== 'over' && sim.time < 300) {
      sim.step();
      sim.takeEvents();
      for (const r of sim.riders) {
        if (r.s.mode === RiderMode.CRASH || r.s.mode === RiderMode.FINISHED || r.grace > 0.2) continue;
        const a = acc[r.s.line];
        const q = Math.round(r.t.s / 10);
        a[q].push(Math.hypot(r.s.vx, r.s.vz));
      }
    }
    best = Math.min(best, ...sim.riders.map((r) => r.s.finishTime || 1e9));
  }
  const out: Record<number, number[]> = {};
  acc.forEach((a, l) => {
    // the faster half counts: slow riders are safe on any landing, fast ones are not
    const v = a.map((q) => {
      q.sort((x, y) => y - x);
      const top = q.slice(0, Math.ceil(q.length * 0.5));
      return top.length ? top.reduce((x, y) => x + y, 0) / top.length : 0;
    });
    for (let i = 0; i < v.length; i++) if (!v[i]) v[i] = v[i - 1] || v.slice(i).find((q) => q > 0) || 14;
    const old = all[id]?.[l];
    out[l] = v.map((q, i) => +(old?.[i] ? q * 0.6 + old[i] * 0.4 : q).toFixed(1));
  });
  all[id] = out;
  console.log(`round ${k + 1}: best ${best.toFixed(1)} s, fall ${Math.round(Math.max(...w.lines[0].h) - Math.min(...w.lines[0].h))} m`);
}
const file = new URL('../shared/tracks/speeds.ts', import.meta.url);
const text = readFileSync(file, 'utf8');
writeFileSync(file, text.slice(0, text.indexOf('export const')) + `export const SPEEDS: Record<string, Record<number, number[]>> = ${JSON.stringify(all).replace(/"(\d+)":/g, '$1:')};\n`);
