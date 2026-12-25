/** Runs whole races without graphics and prints what happened. node tools/simrun.ts [track] [difficulty] [riders] [seed] */
import { DT } from '../shared/bike.ts';
import { Sim } from '../shared/race.ts';
import { trackById } from '../shared/tracks/index.ts';
import { RiderMode, type Difficulty } from '../shared/types.ts';
import { buildWorld } from '../shared/world.ts';

const [, , id = 'blackpine', diff = '1', n = '8', seed = '1'] = process.argv;
const w = buildWorld(trackById(id));
const sim = new Sim(w, { mode: 'race', difficulty: Number(diff) as Difficulty, fighting: true, seed: Number(seed), riders: Array.from({ length: Number(n) }, () => 'bot' as const) });
sim.startCountdown(1);
const t0 = performance.now();
const crashes: Record<string, number> = {};
const where: string[] = [];
const tricks: Record<string, number> = {};
let hits = 0;
let lands: Record<string, number> = {};
let airs: number[] = [];
let vSum = 0;
let vN = 0;
let maxV = 0;
let maxComp = 0;
const splits: string[] = [];
const prof: number[][] = [];
let steps = 0;
// how every jump on the course is really ridden
const J = w.lines.flatMap((L) => L.shapes.filter((q) => q.k === 'table' || q.k === 'gap' || q.k === 'kick').map((q) => ({ line: L.id, lip: q.s0 + q.up, top: q.top, down: q.down, h: q.h, v: [] as number[], len: [] as number[], imp: [] as number[], air: [] as number[], q: {} as Record<string, number> })));
const fly: Record<number, (typeof J)[number] | undefined> = {};
while (sim.phase !== 'over' && sim.time < 420) {
  sim.step();
  steps++;
  for (const e of sim.takeEvents()) {
    if (e.t === 'takeoff') {
      const q = sim.riders[e.id];
      fly[e.id] = J.find((j) => j.line === q.s.line && Math.abs(q.t.s - j.lip) < 7);
      fly[e.id]?.v.push(e.speed);
    }
    if (e.t === 'land' && fly[e.id]) {
      const j = fly[e.id]!;
      const q = sim.riders[e.id];
      if (q.s.line === j.line) j.len.push(q.t.s - j.lip);
      j.imp.push(e.impact);
      j.air.push(e.airTime);
      j.q[e.quality] = (j.q[e.quality] ?? 0) + 1;
      fly[e.id] = undefined;
    }
    if (e.t === 'crash') {
      crashes[e.cause] = (crashes[e.cause] ?? 0) + 1;
      where.push(`${e.cause}@${Math.round(sim.riders[e.id].s.progress)}${sim.riders[e.id].s.line ? 'L' + sim.riders[e.id].s.line : ''}(${e.impact.toFixed(0)})`);
    }
    if (e.t === 'land') {
      lands[e.quality] = (lands[e.quality] ?? 0) + 1;
      airs.push(e.airTime);
    }
    if (e.t === 'trick') tricks[e.name] = (tricks[e.name] ?? 0) + 1;
    if (e.t === 'hit') hits++;
  }
  for (const r of sim.riders) {
    if (r.s.line === 0 && r.s.mode !== RiderMode.CRASH && r.s.mode !== RiderMode.FINISHED) {
      const q = Math.floor(r.s.progress / 100);
      (prof[q] ??= []).push(r.s.speed);
    }
    if (r.s.mode === RiderMode.RIDE || r.s.mode === RiderMode.AIR) {
      vSum += r.s.speed;
      vN++;
      maxV = Math.max(maxV, r.s.speed);
    }
    if (!Number.isFinite(r.s.x + r.s.y + r.s.vx + r.s.pitch)) throw new Error(`rider ${r.s.id} blew up at ${sim.time}`);
    maxComp = Math.max(maxComp, r.s.compF);
  }
  if (steps % 1200 === 0) splits.push(sim.riders.map((r) => Math.round(r.s.progress)).join('/'));
}
const ms = performance.now() - t0;
airs = airs.filter((a) => a > 0.3).sort((a, b) => b - a);
console.log(JSON.stringify({
  finishTimes: sim.riders.map((r) => +r.s.finishTime.toFixed(1)).sort((a, b) => a - b),
  avgKmh: Math.round((vSum / vN) * 3.6), topKmh: Math.round(maxV * 3.6),
  crashes, lands, jumps: airs.length, longestAir: airs.slice(0, 5).map((a) => +a.toFixed(2)), hits, tricks: Object.keys(tricks).length,
  usPerRiderStep: +((ms * 1000) / steps / sim.riders.length).toFixed(1),
}));
const avg = (a: number[]) => (a.length ? (a.reduce((p, c) => p + c, 0) / a.length).toFixed(1) : '-');
for (const j of J) console.log(`jump L${j.line} lip ${j.lip.toFixed(0)} h${j.h} | landing ${j.top.toFixed(0)}..${(j.top + j.down).toFixed(0)} | v ${avg(j.v)} flew ${avg(j.len)} m, ${avg(j.air)} s, impact ${avg(j.imp)} ${JSON.stringify(j.q)}`);
console.log('speed per 100 m, ridden/planned:', prof.map((a, i) => `${Math.round(a.reduce((p, c) => p + c, 0) / a.length)}/${Math.round(w.lines[0].v[Math.min(w.lines[0].n - 1, i * 200 + 100)])}`).join(' '));
console.log('where:', where.slice(0, 60).join(' '));
console.log('every 10 s:', splits.slice(0, 4).join('  |  '));
