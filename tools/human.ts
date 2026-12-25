/** A made-up player with human weaknesses: sees with a delay, steers with keys or a sloppy stick, misjudges corners, hops too early or too late. */
import { DT, placeRider, type Rider } from '../shared/bike.ts';
import { DS, sampleAt } from '../shared/line.ts';
import { clamp, mulberry32, wrapAngle } from '../shared/math.ts';
import type { Sim } from '../shared/race.ts';
import { RiderMode } from '../shared/types.ts';
import type { World } from '../shared/world.ts';

/** skill 0 = first evening, 1 = has played for a week */
export const PEOPLE = {
  beginnerKeys: { name: 'beginner, keys', keys: true, delay: 0.26, judge: 0.34, skill: 0.1 },
  casualKeys: { name: 'casual, keys', keys: true, delay: 0.2, judge: 0.2, skill: 0.5 },
  casualPad: { name: 'casual, controller', keys: false, delay: 0.2, judge: 0.2, skill: 0.5 },
  regularKeys: { name: 'regular, keys', keys: true, delay: 0.15, judge: 0.1, skill: 0.9 },
  regularPad: { name: 'regular, controller', keys: false, delay: 0.15, judge: 0.1, skill: 0.9 },
};
export type Person = (typeof PEOPLE)[keyof typeof PEOPLE];

export interface Wish {
  /** -1 left, 1 right: the key they hold */
  key: number;
  steer: number;
  brake: boolean;
  hop: boolean;
  boost: boolean;
}

export class Human {
  private seen: { err: number; brake: boolean; lip: number }[] = [];
  private stick = 0;
  private bias = 0;
  private hopAt = 0.12;
  private willHop = true;
  private lastLip = -1;
  private i = 0;
  /** which shortcuts this person takes: decided before each fork, like anybody who can see it coming */
  private takes: Record<number, boolean> = {};
  private rnd: () => number;
  private who: Person;
  private seed: number;
  constructor(who: Person, seed: number) {
    this.who = who;
    this.seed = seed;
    this.rnd = mulberry32(seed * 91 + 5);
  }

  /** What they want to do now. Ask every second step (60 times a second). */
  think(r: Rider, w: World, ground: Sim['ground']): Wish {
    const { who, seed, rnd } = this;
    const s = r.s;
    const v = Math.max(1, s.speed);
    const ahead = clamp(v * 0.85, 5, 26);
    let L = w.lines[r.t.line];
    let at = r.t.s;
    let soon: typeof L | null = null;
    for (const A of w.lines) {
      if (!A.id || s.progress < A.from - 50 || s.progress > A.from + 45) continue;
      const takes = (this.takes[A.id] ??= rnd() < 0.35);
      if (r.t.line === 0 && takes && at > A.from - 2) {
        // still counted on the main trail for some metres
        L = A;
        at -= A.from;
      } else if (r.t.line === 0 && takes) soon = A;
      else if (r.t.line === A.id && !takes) {
        L = w.lines[0];
        at += A.from;
      }
    }
    let line = L;
    let sa = at + ahead;
    if (L.id && sa > L.length) {
      sa = L.to + (sa - L.length);
      line = w.lines[0];
    } else if (soon && sa > soon.from) {
      sa -= soon.from;
      line = soon;
    }
    if (this.i % 240 === 0) this.bias = (rnd() - 0.5) * (1.5 - who.skill);
    const p = ground.point(line.id, sa, this.bias, { x: 0, y: 0, z: 0, yaw: 0 });
    const err = wrapAngle(Math.atan2(p.x - s.x, p.z - s.z) - s.yaw);
    // sees a corner coming and guesses how fast it can be taken
    const look = 8 + v * 1.25;
    let safe = 99;
    for (let d = 4; d < look; d += 4) {
      const c = Math.abs(sampleAt(line, line.curv, Math.min(line.length - 1, (line === L ? at : line === soon ? 0 : L.to) + d)));
      if (c > 0.008) safe = Math.min(safe, Math.sqrt(11.5 / c));
    }
    const wrong = 1 + (Math.sin(seed * 7 + Math.floor(r.t.s / 40) * 12.9) * 0.5 + 0.35) * who.judge * 1.5;
    let lip = 99;
    for (const q of L.shapes)
      if ((q.k === 'table' || q.k === 'gap' || q.k === 'kick') && q.s0 + q.up > at) {
        lip = (q.s0 + q.up - at) / v;
        if (q.s0 !== this.lastLip && lip < 1.5) {
          this.lastLip = q.s0;
          this.hopAt = 0.09 + (rnd() - 0.4) * 0.22 * (1.3 - who.skill);
          this.willHop = rnd() < 0.35 + 0.6 * who.skill;
        }
        break;
      }
    this.seen.push({ err, brake: v > safe * wrong, lip });
    const e = this.seen[Math.max(0, this.seen.length - 1 - Math.round(who.delay / (2 * DT)))];
    if (this.seen.length > 80) this.seen = this.seen.slice(-60);
    const dt = 2 * DT;
    const key = e.err > 0.07 ? -1 : e.err < -0.07 ? 1 : 0;
    if (who.keys) this.stick += (key - this.stick) * (1 - Math.exp(-dt * (key === 0 ? 26 : 10.5)));
    else this.stick += (clamp(-e.err * 3.4, -1, 1) - this.stick) * (1 - Math.exp(-dt * 14));
    const i = this.i;
    this.i += 2;
    return {
      key,
      steer: this.stick,
      brake: e.brake,
      hop: s.mode === RiderMode.RIDE ? this.willHop && e.lip < 0.75 && e.lip > this.hopAt : s.mode === RiderMode.CRASH ? i % 24 < 12 : false,
      boost: who.skill > 0.3 && s.boost > 0.5 && !e.brake && Math.abs(e.err) < 0.1 && e.lip > 1.5,
    };
  }
}

/** Somebody who takes one line on purpose, a shortcut or the main trail (0). `nerve` is how hard corners are taken, m/s² sideways. */
export function along(r: Rider, w: World, ground: Sim['ground'], line: number, o: { nerve: number; off: number; hop: boolean; boost: boolean }) {
  const s = r.s;
  const v = Math.max(1, s.speed);
  const A = w.lines[line];
  const M = w.lines[0];
  const near = (L: typeof A) => {
    let bd = 1e12;
    let b = 0;
    for (let k = 0; k < L.n; k += 2) {
      const d = (L.x[k] - s.x) ** 2 + (L.z[k] - s.z) ** 2;
      if (d < bd) {
        bd = d;
        b = k;
      }
    }
    return b * DS;
  };
  let L = M;
  let at = r.t.line === 0 ? r.t.s : near(M);
  if (line && s.progress > A.from - 30 && s.progress < A.to + 25) {
    const a = near(A);
    if (a < A.length - 1 && !(a < 0.6 && r.t.line === 0 && r.t.s < A.from)) {
      L = A;
      at = a;
    }
  }
  /** the same way further on, over the fork and the merge */
  const ahead = (d: number) => {
    let q = L;
    let k = at + d;
    if (L === M && line && at < A.from + 2 && k > A.from) {
      q = A;
      k -= A.from;
    } else if (L === A && line && k > A.length) {
      q = M;
      k = A.to + (k - A.length);
    }
    return { q, k: Math.min(q.length - 1, k) };
  };
  const to = ahead(clamp(v * 0.7, 5, 22));
  const p = ground.point(to.q.id, to.k, o.off, { x: 0, y: 0, z: 0, yaw: 0 });
  const err = wrapAngle(Math.atan2(p.x - s.x, p.z - s.z) - s.yaw);
  let safe = 99;
  for (let d = 3; d < 8 + v * 1.7; d += 4) {
    const { q, k } = ahead(d);
    const c = Math.abs(sampleAt(q, q.curv, k));
    if (c > 0.006) safe = Math.min(safe, Math.sqrt(o.nerve / c + 10 * Math.max(0, d - 4)));
  }
  const jump = L.shapes.find((q) => (q.k === 'table' || q.k === 'gap' || q.k === 'kick') && q.s0 + q.up - at > -0.5);
  const lip = jump ? (jump.s0 + jump.up - at) / v : 99;
  Object.assign(r.in, {
    steer: clamp(-3.2 * err, -1, 1),
    brake: v > safe + 0.5 ? clamp((v - safe) * 0.35, 0, 1) : 0,
    throttle: v > safe - 0.3 ? 0 : 1,
    hop: o.hop && lip < 0.5 && lip > 0.05 && s.mode === RiderMode.RIDE,
    boost: o.boost && s.boost > 0.4 && Math.abs(err) < 0.08 && safe > v + 6,
    lean: 0,
    trick: 0,
    drift: 0,
  });
}

/** Seconds from 45 m before the fork to 40 m after the merge, on the shortcut `alt` or past it on the main trail. Fastest first. */
export function lineTimes(w: World, alt: number, by: 'shortcut' | 'main', riders: number, newSim: () => Sim): { time: number; falls: number }[] {
  const A = w.lines[alt];
  const line = by === 'main' ? 0 : alt;
  const rnd = mulberry32(line * 7 + 91);
  const out = [];
  for (let n = 0; n < riders; n++) {
    const o = { nerve: 9 + rnd() ** 1.5 * 34, off: (rnd() - 0.5) * 2.4, hop: rnd() < 0.5, boost: rnd() < 0.7 };
    const sim = newSim();
    const r = sim.riders[0];
    r.assist = 0.7;
    sim.startCountdown(0.01);
    for (let i = 0; i < 3; i++) sim.step();
    const s0 = Math.max(5, A.from - 45);
    const p = sim.ground.point(0, s0, 0, { x: 0, y: 0, z: 0, yaw: 0 });
    placeRider(r, sim.ground, p.x, p.z, p.yaw, Math.min(w.lines[0].v[Math.round(s0 / DS)] * 1.05, 19));
    r.t.line = 0;
    r.t.i = Math.round(s0 / DS);
    sim.ground.track(p.x, p.z, r.t);
    r.safeS = r.t.s;
    r.s.mode = RiderMode.RIDE;
    r.grace = 0;
    r.s.boost = 0.7;
    const t0 = sim.time;
    let falls = 0;
    while (r.s.progress < A.to + 40 && sim.time < t0 + 45) {
      along(r, w, sim.ground, line, o);
      sim.step();
      for (const e of sim.takeEvents()) if (e.t === 'crash') falls++;
    }
    out.push({ time: sim.time - t0, falls });
  }
  return out.sort((a, b) => a.time - b.time);
}
