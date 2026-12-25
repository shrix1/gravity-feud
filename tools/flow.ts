/**
 * How often does good riding pay, and what is it worth? Made-up people ride with and without what flow gives, alone and in a race.
 * node tools/flow.ts track [rides] [alone]
 */
import type { Rider } from '../shared/bike.ts';
import { FLOW } from '../shared/flow.ts';
import { sampleAt } from '../shared/line.ts';
import { Sim } from '../shared/race.ts';
import { trackById } from '../shared/tracks/index.ts';
import { RiderMode } from '../shared/types.ts';
import { buildWorld } from '../shared/world.ts';
import { along, Human, PEOPLE, type Person } from './human.ts';

const id = process.argv[2] ?? 'blackpine';
const rides = Number(process.argv[3] ?? 6);
const w = buildWorld(trackById(id));

type Ride = (r: Rider, sim: Sim, step: number) => void;
const person = (who: Person, seed: number): Ride => {
  const h = new Human(who, seed);
  return (r, sim, i) => {
    if (i % 2) return;
    const { steer, brake, hop, boost } = h.think(r, w, sim.ground);
    Object.assign(r.in, { steer, brake: brake ? 1 : 0, throttle: brake ? 0 : 1, hop, boost, lean: 0 });
  };
};
/** a sure hand who knows about flow: high in the berms, on the rear wheel where it is straight and smooth, close behind others */
const artist = (nerve: number, shift: number, flow: boolean): Ride => {
  let off = shift;
  return (r, sim) => {
    const s = r.s;
    const L = w.lines[r.t.line];
    const v = Math.max(5, s.speed);
    const next = w.lines.slice(1).find((q) => s.progress < q.to + 24 && s.progress > q.from - 40);
    const bend = flow ? sim.ground.bends[r.t.line].find((b) => r.t.s > b.s0 - v * 1.1 && r.t.s < b.s1 - v * 0.6) : undefined;
    let want = shift;
    if (bend) want = bend.out * r.t.hw * 0.5;
    else if (flow)
      for (const o of sim.riders)
        if (o !== r && o.s.mode === RiderMode.RIDE && o.s.progress > s.progress + 1.5 && o.s.progress < s.progress + 12 && Math.abs(o.t.d - r.t.d) < 3) want = s.lee > 0.6 && s.speed > o.s.speed + 1.5 ? o.t.d + (o.t.d > 0 ? -1.5 : 1.5) : o.t.d;
    off += (want - off) * (1 / 120 / 0.35);
    along(r, w, sim.ground, next?.id ?? 0, { nerve, off, hop: true, boost: true });
    if (!flow || bend || s.mode !== RiderMode.RIDE || r.in.hop || v < 7) return;
    let straight = true;
    for (let d = 0; d < v * 1.6; d += 3) if (Math.abs(sampleAt(L, L.curv, Math.min(L.length - 1, r.t.s + d))) > 0.014) straight = false;
    if (straight && r.flow.man < 4) r.in.lean = -1;
  };
};

const KINDS = ['sling', 'berm', 'manual', 'close'] as const;
interface Sum { time: number; falls: number; n: Record<string, number>; pts: number; tricks: number; lee: number; man: number; chain: number }
const ride = (go: Ride, race: boolean, seed: number): Sum => {
  const sim = new Sim(w, { mode: race ? 'race' : 'trial', difficulty: 2, fighting: race, seed, riders: race ? ([...Array(7).fill('bot'), 'human'] as never) : ['human'] });
  const me = race ? 7 : 0;
  const r = sim.riders[me];
  r.assist = 0.7;
  const out: Sum = { time: 0, falls: 0, n: {}, pts: 0, tricks: 0, lee: 0, man: 0, chain: 0 };
  sim.startCountdown(0.3);
  for (let i = 0; i < 300 * 120 && !r.s.finishTime; i++) {
    if (sim.phase === 'race') go(r, sim, i);
    sim.step();
    out.lee += r.s.lee / 120;
    out.chain = Math.max(out.chain, r.combo);
    for (const e of sim.takeEvents()) {
      if (!('id' in e) || e.id !== me) continue;
      if (e.t === 'crash') out.falls++;
      if (e.t === 'trick') out.tricks += e.points;
      if (e.t === 'flow') {
        out.n[e.kind] = (out.n[e.kind] ?? 0) + 1;
        out.pts += e.points;
        if (e.kind === 'manual') out.man += e.time;
      }
    }
  }
  out.time = r.s.finishTime || 300;
  return out;
};
const pay = structuredClone(FLOW);
const pays = (on: boolean) => {
  Object.assign(FLOW, structuredClone(pay));
  if (!on) {
    FLOW.leeDrag = FLOW.leeSprint = FLOW.sling.sprint = FLOW.berm.kick = FLOW.berm.sprint = FLOW.manual.sprint = FLOW.close.sprint = 0;
  }
};
const avg = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
const say = (who: string, make: (seed: number) => Ride, race: boolean) => {
  const seeds = Array.from({ length: rides }, (_, i) => i + 1);
  pays(true);
  const a = seeds.map((q) => ride(make(q), race, q));
  pays(false);
  const b = seeds.map((q) => ride(make(q), race, q));
  pays(true);
  // (a fall more or less is chance and costs more than all of this gives: the middle one of all rides says more than the average)
  const T = (l: Sum[]) => l.map((q) => q.time).sort((x, y) => x - y)[l.length >> 1];
  // the same ride with and without, both without a fall: that is what it is worth
  const same = a.map((q, i) => (q.falls + b[i].falls ? NaN : q.time - b[i].time)).filter((q) => q === q);
  if (same.length) console.log(`${id.padEnd(9)} ${race ? 'race ' : 'alone'} ${who.padEnd(20)} worth ${avg(same).toFixed(1)} s (${same.map((q) => q.toFixed(1)).join(' ')})`);
  console.log(`${id.padEnd(9)} ${race ? 'race ' : 'alone'} ${who.padEnd(20)} ${T(a).toFixed(1)} s, without ${T(b).toFixed(1)} (${(T(a) - T(b)).toFixed(1)}) best ${Math.min(...a.map((q) => q.time)).toFixed(1)}/${Math.min(...b.map((q) => q.time)).toFixed(1)}  falls ${avg(a.map((q) => q.falls)).toFixed(1)}/${avg(b.map((q) => q.falls)).toFixed(1)}  ${KINDS.map((k) => `${k} ${avg(a.map((q) => q.n[k] ?? 0)).toFixed(1)}`).join(', ')}, lee ${avg(a.map((q) => q.lee)).toFixed(0)} s, on one wheel ${avg(a.map((q) => q.man)).toFixed(0)} s, points ${avg(a.map((q) => q.pts)).toFixed(0)}, tricks ${avg(a.map((q) => q.tricks)).toFixed(0)}, longest chain ${Math.max(...a.map((q) => q.chain))}`);
};
console.log(`${id}: ${w.lines.map((L, i) => `line ${i}: ${new Sim(w, { mode: 'trial', difficulty: 1, fighting: false, seed: 1, riders: ['human'] }).ground.bends[i].map((b) => `${b.s0.toFixed(0)}-${b.s1.toFixed(0)}`).join(' ')}`).join(' | ')}`);
for (const race of process.argv[4] === 'alone' ? [false] : [false, true]) {
  for (const who of [PEOPLE.beginnerKeys, PEOPLE.casualPad, PEOPLE.regularPad]) say(who.name, (q) => person(who, q), race);
  say('sure hand', (q) => artist(14 + q * 2, ((q % 3) - 1) * 0.7, false), race);
  say('knows about flow', (q) => artist(14 + q * 2, ((q % 3) - 1) * 0.7, true), race);
}
