/** Teaches riding by the way: one short hint at the moment it helps, and never again once the player has done it twice. */
import type { Rider } from '../../shared/bike.ts';
import { shelter } from '../../shared/flow.ts';
import { sampleAt } from '../../shared/line.ts';
import { RiderMode } from '../../shared/types.ts';
import type { World } from '../../shared/world.ts';

export type LessonId = 'pedal' | 'steer' | 'hop' | 'trick' | 'hit' | 'boost' | 'brake' | 'flip' | 'reset' | 'draft';
/** {name} becomes the button this player has for it */
const TEXT: Record<LessonId, string> = {
  pedal: 'Hold {pedal} to pedal',
  steer: 'Steer with {steer}',
  hop: 'Hold {hop} and let go at the edge',
  trick: '{trick} for a trick. Let go before you land',
  hit: 'Rival beside you: hit with {attackL} or {attackR}',
  boost: '{boost} to sprint',
  brake: 'Tight corner: {brake} to brake',
  flip: 'Big air: {flip} for a backflip',
  reset: '{respawn} puts you back on the trail',
  draft: 'Slipstream: less wind behind others. Swing out and pass',
};
const ENOUGH = 2;
/** how often one race may repeat itself; behind somebody one is all the time */
const OFTEN: Partial<Record<LessonId, number>> = { draft: 2 };

export class Coach {
  private now: LessonId | null = null;
  private since = 0;
  private rest = 0;
  private idle = 0;
  private wasAir = false;
  /** seconds since the hop button was last held on the ground */
  private hopT = 9;
  private tricked = false;
  private wasBoost = false;
  private wasHit = false;
  private wasLee = false;
  private readonly shown: Partial<Record<LessonId, number>> = {};
  /** how often each thing has been done, kept between races */
  readonly done: Record<string, number>;
  constructor(done: Record<string, number>) {
    this.done = done;
  }
  private knows(l: LessonId) {
    return (this.done[l] ?? 0) >= ENOUGH;
  }
  private did(l: LessonId) {
    this.done[l] = (this.done[l] ?? 0) + 1;
  }

  /** `racing`: after GO. `busy`: enough is moving on the instruments. Returns the hint to show now, or null. */
  step(dt: number, racing: boolean, r: Rider, others: Rider[], w: World, fighting: boolean, busy = false): string | null {
    const s = r.s;
    const i = r.in;
    const air = s.mode === RiderMode.AIR;
    // ---- what has been learned
    if (racing) {
      if (i.throttle > 0.5 && s.speed > 4) this.done.pedal ??= ENOUGH;
      if (Math.abs(i.steer) > 0.5 && !air) this.done.steer = (this.done.steer ?? 0) + dt * 2;
      if (i.brake > 0.5 && s.speed > 6 && this.now === 'brake') this.did('brake');
      this.hopT = i.hop && !air ? 0 : this.hopT + dt;
      // people let go a moment before the edge
      if (air && !this.wasAir && this.hopT < 0.4) this.did('hop');
      if (air && i.trick > 0 && !this.tricked) {
        this.did(i.trick >= 20 ? 'flip' : 'trick');
        this.tricked = true;
      }
      if (!air) this.tricked = false;
      if (s.boosting && !this.wasBoost) this.did('boost');
      if (s.attackT >= 0 && !this.wasHit) this.did('hit');
      if (s.lee > 0.8 && !this.wasLee) this.did('draft');
      this.wasLee = s.lee > (this.wasLee ? 0.2 : 0.8);
    }
    this.wasBoost = s.boosting;
    this.wasHit = s.attackT >= 0;
    this.wasAir = air;
    this.idle = racing && i.throttle < 0.2 && s.speed < 2.5 && s.mode === RiderMode.RIDE ? this.idle + dt : 0;

    const want = busy ? null : this.pick(racing, r, others, w, fighting, air);
    this.since += dt;
    this.rest = Math.max(0, this.rest - dt);
    if (this.now) {
      const gone = want !== this.now;
      // long enough to be read, not longer than it is of use
      if ((gone && this.since > 1.1) || this.since > 7 || (this.knows(this.now) && this.now !== 'pedal' && this.now !== 'reset' && this.since > 1.1)) {
        this.now = null;
        this.rest = 1.6;
      }
    } else if (want && (this.rest <= 0 || want === 'pedal' || want === 'trick') && (this.shown[want] ?? 0) < (OFTEN[want] ?? 6)) {
      this.now = want;
      this.since = 0;
      this.shown[want] = (this.shown[want] ?? 0) + 1;
    }
    return this.now ? TEXT[this.now] : null;
  }

  private pick(racing: boolean, r: Rider, others: Rider[], w: World, fighting: boolean, air: boolean): LessonId | null {
    const s = r.s;
    if (!racing) return this.knows('pedal') ? null : 'pedal';
    if (s.mode === RiderMode.CRASH || s.mode === RiderMode.FINISHED) return null;
    if (this.idle > (this.knows('pedal') ? 3 : 0.7)) return 'pedal';
    if (r.stuck > 2 || r.markT > 2.5) return 'reset';
    if (air) {
      if (!this.knows('trick') && r.tLand > 0.65) return 'trick';
      if (this.knows('trick') && !this.knows('flip') && r.tLand > 1.5) return 'flip';
      return null;
    }
    const L = w.lines[r.t.line];
    const v = Math.max(4, s.speed);
    if (!this.knows('hop'))
      for (const q of L.shapes) {
        if (q.k !== 'table' && q.k !== 'gap' && q.k !== 'kick') continue;
        const t = (q.s0 + q.up - r.t.s) / v;
        if (t > 0.15 && t < 2) return 'hop';
      }
    if (!this.knows('steer') && s.speed > 5) return 'steer';
    if (fighting && !this.knows('hit'))
      for (const o of others) {
        if (o === r || o.s.mode !== RiderMode.RIDE) continue;
        const dx = o.s.x - s.x;
        const dz = o.s.z - s.z;
        const ahead = dx * Math.sin(s.yaw) + dz * Math.cos(s.yaw);
        const beside = Math.abs(dx * Math.cos(s.yaw) - dz * Math.sin(s.yaw));
        if (Math.abs(ahead) < 1.8 && beside > 0.3 && beside < 2.6) return 'hit';
      }
    if (!this.knows('brake') && s.speed > 13) {
      const c = Math.abs(sampleAt(L, L.curv, Math.min(L.length - 1, r.t.s + v * 1.3)));
      if (c > 0.04) return 'brake';
    }
    // for those who have the rest in their fingers already
    if (!this.knows('draft') && (['hop', 'trick', 'brake', 'boost'] as const).every((l) => this.knows(l)) && others.some((o) => o !== r && shelter(s, o.s) > 0.5)) return 'draft';
    if (!this.knows('boost') && s.boost > 0.6 && s.speed > 6 && Math.abs(sampleAt(L, L.curv, Math.min(L.length - 1, r.t.s + v))) < 0.01) return 'boost';
    return null;
  }
}
