/** A made-up player with human weaknesses: sees with a delay, steers with keys or a sloppy stick, misjudges corners, hops too early or too late. */
import { DT, type Rider } from '../shared/bike.ts';
import { sampleAt } from '../shared/line.ts';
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
    const L = w.lines[r.t.line];
    const v = Math.max(1, s.speed);
    const ahead = clamp(v * 0.85, 5, 26);
    let line = L;
    let sa = r.t.s + ahead;
    if (L.id && sa > L.length) {
      sa = L.to + (sa - L.length);
      line = w.lines[0];
    }
    if (this.i % 240 === 0) this.bias = (rnd() - 0.5) * (1.5 - who.skill);
    const p = ground.point(line.id, sa, this.bias, { x: 0, y: 0, z: 0, yaw: 0 });
    const err = wrapAngle(Math.atan2(p.x - s.x, p.z - s.z) - s.yaw);
    // sees a corner coming and guesses how fast it can be taken
    const look = 8 + v * 1.25;
    let safe = 99;
    for (let d = 4; d < look; d += 4) {
      const c = Math.abs(sampleAt(line, line.curv, Math.min(line.length - 1, (line === L ? r.t.s : L.to) + d)));
      if (c > 0.008) safe = Math.min(safe, Math.sqrt(11.5 / c));
    }
    const wrong = 1 + (Math.sin(seed * 7 + Math.floor(r.t.s / 40) * 12.9) * 0.5 + 0.35) * who.judge * 1.5;
    let lip = 99;
    for (const q of L.shapes)
      if ((q.k === 'table' || q.k === 'gap' || q.k === 'kick') && q.s0 + q.up > r.t.s) {
        lip = (q.s0 + q.up - r.t.s) / v;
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
