/**
 * Flow: good riding pays, not only tricks and fists. Riding in somebody's lee and shooting past him, railing a berm, holding a
 * manual, shaving past something hard: each is a link of the chain the tricks are in. Small change, all of it: a second or two in a
 * whole race. It asks neither chance nor a clock, so it comes out the same on every machine.
 */
import type { Emit, Rider } from './bike.ts';
import type { Ground } from './ground.ts';
import { DS, type Line } from './line.ts';
import { clamp01, damp, smoothstep } from './math.ts';
import { type BikeState, type FlowKind, RiderMode } from './types.ts';

export const FLOW = {
  /** seconds a chain waits for its next link */
  chain: 6,
  // ---- slipstream
  /** m/s from which somebody drags air along */
  leeFrom: 8,
  /** metres behind him, wheel to wheel */
  leeNear: 1.5,
  leeFar: 9,
  /** seconds in the lee before it is felt */
  leeWait: 0.5,
  /** how much of the drag is gone at best, and what the sprint meter gets per second */
  leeDrag: 1 / 3,
  leeSprint: 0.012,
  sling: { pts: 150, sprint: 0.04 },
  // ---- berms
  /** share of the bend that has to be ridden well, and how fast: sideways push in m/s², and speed */
  berm: { share: 0.6, push: 6.5, speed: 8, kick: 1.3, pts: 160, sprint: 0.045 },
  // ---- manuals: per second, for so many seconds at most; every further one is worth a little less
  manual: { from: 1, most: 6, pts: 110, sprint: 0.022, fade: 0.8 },
  // ---- close calls
  close: { speed: 12, gap: 0.5, rest: 1.5, pts: 80, sprint: 0.03 },
};

/** What one rider's good riding is made of right now. */
export interface Flow {
  /** seconds in somebody's lee without a break; whose it was, how long he was there for, and seconds since */
  leeT: number;
  leeOf: number;
  leeFor: number;
  leeAgo: number;
  /** whoever was passed out of his lee lately does not count again for a while */
  slungAt: number[];
  /** the banked bend that is being ridden (-1 none), and metres of it ridden well */
  bend: number;
  good: number;
  /** speed a berm still owes, m/s */
  push: number;
  /** seconds on the rear wheel; seconds since the front wheel came down */
  man: number;
  down: number;
  manuals: number;
  /** something was just passed closely: what, how closely, on which side, seconds until it counts */
  near: number;
  gap: number;
  side: number;
  wait: number;
  /** a moving thing close by: which, and how near it has come */
  thing: number;
  least: number;
  /** what the bike has just touched, the same numbers as `near` */
  touched: number;
  rest: number;
  /** solids, moving things and bends that have paid: never twice */
  paid: Set<number>;
  /** computer riders get the points but neither sprint nor push: how fast they are is a matter of difficulty */
  pays: boolean;
}
export const newFlow = (): Flow => ({
  leeT: 0, leeOf: -1, leeFor: 0, leeAgo: 9, slungAt: [],
  bend: -1, good: 0, push: 0,
  man: 0, down: 0, manuals: 0,
  near: -1, gap: 0, side: 0, wait: 0, thing: -1, least: 9, touched: -1, rest: 0,
  paid: new Set(), pays: true,
});
/** a fall, or put back on the trail: whatever was going on has come to nothing */
export function dropFlow(r: Rider) {
  const f = r.flow;
  f.leeT = f.leeFor = f.good = f.push = f.man = f.down = 0;
  f.bend = f.near = f.thing = f.leeOf = -1;
  r.s.manual = 0;
}

/** numbers of moving things and bends in `paid`, clear of those of the solids */
export const THING = 1e6;
const BEND = 2e6;

/** What the n-th link of a chain is worth: a tenth more each, twice as much at most. */
export const chainGain = (n: number) => 1 + 0.1 * Math.min(10, Math.max(0, n - 1));

/** One more link in the chain. */
export function link(r: Rider, kind: FlowKind, pts: number, sprint: number, emit: Emit, side = 0, time = 0) {
  const s = r.s;
  r.combo++;
  r.comboT = FLOW.chain;
  const points = Math.round((pts * chainGain(r.combo)) / 10) * 10;
  s.score += points;
  if (r.flow.pays) s.boost = Math.min(1, s.boost + sprint);
  emit({ t: 'flow', id: s.id, kind, points, combo: r.combo, side, time });
}

// ---------------------------------------------------------------- slipstream

/** How much of the wind o keeps off somebody riding at s: 0 … 1. */
export function shelter(s: BikeState, o: BikeState): number {
  const dx = o.x - s.x;
  const dz = o.z - s.z;
  // (asked for every pair of riders in every step, and nearly always the answer is no)
  if (dx * dx + dz * dz > 100 || (o.mode !== RiderMode.RIDE && o.mode !== RiderMode.AIR)) return 0;
  const v = Math.sqrt(o.vx * o.vx + o.vz * o.vz);
  if (v < FLOW.leeFrom) return 0;
  // straight behind means behind the way he goes, whichever way the bars point
  const along = (dx * o.vx + dz * o.vz) / v;
  if (along < FLOW.leeNear || along > FLOW.leeFar) return 0;
  // the same way, not across
  if (s.vx * o.vx + s.vz * o.vz < 0.85 * v * Math.sqrt(s.vx * s.vx + s.vz * s.vz)) return 0;
  if (Math.abs(o.y - s.y - (along * o.vy) / v) > 1.8) return 0;
  const off = Math.abs(dx * o.vz - dz * o.vx) / v;
  // the wake gets wider and weaker
  const wide = 0.75 + 0.05 * along;
  return (1 - smoothstep(wide * 0.6, wide * 1.35, off)) * (1 - smoothstep(6, FLOW.leeFar, along)) * smoothstep(FLOW.leeNear, 2, along);
}

/** The air behind others, every step for everybody simulated here, whoever the others are. */
export function stepLee(r: Rider, riders: Rider[], dt: number, time: number, emit: Emit) {
  const s = r.s;
  const f = r.flow;
  let best = 0;
  let who = -1;
  if ((s.mode === RiderMode.RIDE || s.mode === RiderMode.AIR) && s.speed > FLOW.leeFrom)
    for (let k = 0; k < riders.length; k++) {
      if (riders[k] === r) continue;
      const q = shelter(s, riders[k].s);
      if (q > best) {
        best = q;
        who = k;
      }
    }
  if (best > 0.12) {
    if (who !== f.leeOf) f.leeFor = 0;
    f.leeOf = who;
    f.leeT += dt;
    f.leeFor += dt;
    f.leeAgo = 0;
  } else {
    f.leeT = Math.max(0, f.leeT - 2 * dt);
    f.leeAgo += dt;
  }
  const want = f.leeT > FLOW.leeWait ? best : 0;
  s.lee += (want - s.lee) * damp(want > s.lee ? 0.4 : 0.55, dt);
  if (s.lee < 0.002) s.lee = 0;
  if (f.pays) s.boost = Math.min(1, s.boost + FLOW.leeSprint * s.lee * dt);
  // out of the lee and past: that is what it is for
  if (f.leeOf >= 0 && f.leeFor > 1 && f.leeAgo > 0) {
    const o = riders[f.leeOf].s;
    if (f.leeAgo > 2.5 || (o.mode !== RiderMode.RIDE && o.mode !== RiderMode.AIR) || (s.mode !== RiderMode.RIDE && s.mode !== RiderMode.AIR)) f.leeOf = -1;
    else if (s.progress > o.progress + 0.8) {
      if (time - (f.slungAt[f.leeOf] ?? -99) > 12) {
        f.slungAt[f.leeOf] = time;
        link(r, 'sling', FLOW.sling.pts, FLOW.sling.sprint, emit);
      }
      f.leeOf = -1;
    }
  }
}

// ---------------------------------------------------------------- berms

export interface Bend {
  s0: number;
  s1: number;
  /** +1: the bank is on the left (a right turn), -1 on the right */
  out: number;
}
/** The corners of a line that have a bank to ride on. */
export function bendsOf(L: Line): Bend[] {
  const list: Bend[] = [];
  let from = -1;
  let turn = 0;
  for (let i = 0; i <= L.n; i++) {
    const c = i < L.n && L.berm[i] * Math.abs(L.curv[i]) > 0.02 ? L.curv[i] : 0;
    if (from >= 0 && c * L.curv[from] > 0) {
      turn += Math.abs(c) * DS;
      continue;
    }
    // (a kink is no corner: 35 degrees at least)
    if (from >= 0 && turn > 0.6 && (i - from) * DS > 10) list.push({ s0: from * DS, s1: (i - 1) * DS, out: L.curv[from] > 0 ? -1 : 1 });
    from = c !== 0 ? i : -1;
    turn = 0;
  }
  return list;
}

// ---------------------------------------------------------------- each step on the bike

/** Berms, manuals and what stands beside the trail. `clean`: on the ground, neither braking nor sliding. */
export function stepFlow(r: Rider, g: Ground, dt: number, clean: boolean, front: boolean, rear: boolean, emit: Emit) {
  const s = r.s;
  const f = r.flow;
  if (s.mode !== RiderMode.RIDE && s.mode !== RiderMode.AIR) return dropFlow(r);
  const v = s.speed;
  berm(r, g, dt, clean, v, emit);

  // ---- on the rear wheel. The clock stands in the air, and a tap of the front wheel on a stone is not the end
  if (rear && !front && s.mode === RiderMode.RIDE && v > 5 && s.pitch - r.groundPitch > 0.06) {
    f.man += dt;
    f.down = 0;
  } else if (front && f.man > 0 && (f.down += dt) > (f.man > 0.5 ? 0.16 : 0.05)) {
    const M = FLOW.manual;
    if (f.man >= M.from && s.balance > 0.3) {
      const t = Math.min(M.most, f.man);
      const k = Math.pow(M.fade, f.manuals++);
      link(r, 'manual', M.pts * t * k, M.sprint * t * k, emit, 0, f.man);
    }
    f.man = f.down = 0;
  }
  s.manual = f.man > 0.4 ? f.man : 0;

  // ---- things beside the trail: how much room was there when they went by?
  f.rest -= dt;
  const C = FLOW.close;
  const flat = Math.sqrt(s.vx * s.vx + s.vz * s.vz);
  if (flat > C.speed && f.near < 0 && f.rest <= 0 && r.grace <= 0) {
    const ux = s.vx / flat;
    const uz = s.vz / flat;
    g.eachSolid(s.x, s.z, (o, i) => {
      const dx = o.x - s.x;
      const dz = o.z - s.z;
      const ahead = dx * ux + dz * uz;
      // just now level with it
      if (ahead > 0 || ahead < -flat * dt) return;
      const dy = s.y + 0.35 - o.y;
      if (o.h < 0.5 || dy > o.h * 0.8 || dy < -1) return;
      const left = dx * uz - dz * ux;
      const gap = Math.abs(left) - o.r * (o.kind === 'ell' ? Math.sqrt(1 - Math.max(0, dy / o.h) ** 2) : 1) - BODY;
      if (gap < C.gap && !f.paid.has(i)) pass(f, i, gap, left > 0 ? -1 : 1);
    });
  }
  if (f.near >= 0) {
    // it only counts when nothing was touched, neither this nor the next thing
    if (f.touched >= 0) f.near = -1;
    else if ((f.wait -= dt) <= 0) {
      f.paid.add(f.near);
      f.near = -1;
      f.rest = C.rest;
      const k = 1 - clamp01(f.gap / C.gap);
      link(r, 'close', C.pts * (1 + 0.75 * k), C.sprint * (1 + 0.35 * k), emit, f.side);
    }
  }
  f.touched = -1;
}
/** from the middle of the bike to the shoulder, m */
const BODY = 0.3;
function pass(f: Flow, what: number, gap: number, side: number) {
  f.near = what;
  f.gap = Math.max(0, gap);
  f.side = side;
  f.wait = 0.2;
}

/** The same for things that move: near is near, from whichever side they come. `gap`: metres of air between it and the rider. */
export function passThing(r: Rider, k: number, gap: number, side: number) {
  const f = r.flow;
  if (f.near >= 0 || f.rest > 0 || r.grace > 0 || f.paid.has(THING + k)) return;
  if (gap < FLOW.close.gap && Math.hypot(r.s.vx, r.s.vz) > FLOW.close.speed) {
    if (f.thing !== k) f.least = 9;
    f.thing = k;
    f.least = Math.min(f.least, gap);
  }
  // getting further away again
  if (f.thing === k && gap > f.least + 0.1) {
    f.thing = -1;
    pass(f, THING + k, f.least, side);
  }
}

function berm(r: Rider, g: Ground, dt: number, clean: boolean, v: number, emit: Emit) {
  const f = r.flow;
  const t = r.t;
  const B = FLOW.berm;
  const bends = g.bends[t.line];
  let at = -1;
  for (let k = 0; k < bends.length && at < 0; k++) if (t.s >= bends[k].s0 && t.s < bends[k].s1) at = t.line * 1000 + k;
  if (f.bend >= 0 && at !== f.bend) {
    const b = g.bends[Math.floor(f.bend / 1000)][f.bend % 1000];
    if (f.good >= B.share * (b.s1 - b.s0) && !f.paid.has(BEND + f.bend)) {
      f.paid.add(BEND + f.bend);
      if (f.pays) f.push = B.kick;
      link(r, 'berm', B.pts, B.sprint, emit, b.out < 0 ? 1 : -1);
    }
    f.good = 0;
  }
  f.bend = at;
  if (at < 0) return;
  const b = bends[at % 1000];
  const e = (t.d * b.out) / t.hw;
  const c = Math.abs(g.w.lines[t.line].curv[t.i]);
  if (clean && e > 0.18 && e < 1.4 && v > B.speed && v * v * c > B.push) f.good += v * dt;
}
