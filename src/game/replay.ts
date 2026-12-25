/** The whole race once more: eight recorded riders, played back together, a little slower where it was worth it. */
import { type Hazard, hazardPose, type HazardPose, newPose } from '../../shared/hazards.ts';
import { type BikeState, type RiderLook } from '../../shared/types.ts';
import { Ghost, Recorder } from './ghost.ts';

export class Replay {
  private readonly tapes: Recorder[];
  private ghosts: Ghost[] = [];
  private looks: RiderLook[] = [];
  private track = '';
  private readonly moments: { t: number; w: number }[] = [];
  private readonly hazards: Hazard[];
  readonly poses: HazardPose[];
  readonly smashed: number[];
  private gone: number[] = [];
  private seen = 0;
  /** seconds since GO of the picture on show, and of the last one there is */
  time = 0;
  end = 0;
  on = false;

  constructor(riders: number, hazards: Hazard[]) {
    this.tapes = Array.from({ length: riders }, () => new Recorder());
    this.hazards = hazards;
    this.poses = hazards.map(() => newPose());
    this.smashed = hazards.map(() => -1);
  }

  /** every frame of the race */
  record(riders: BikeState[], t: number) {
    if (this.on || t < 0) return;
    riders.forEach((s, i) => this.tapes[i]?.push(s, t));
    this.seen = t;
  }
  /** something worth slowing down for */
  mark(t: number, w: number) {
    this.moments.push({ t, w });
  }

  /** The race is over: start showing it, first the best bit. False when there is too little to show. */
  begin(track: string, looks: RiderLook[], smashed: ArrayLike<number>, now: number): boolean {
    if (this.seen < 6) return false;
    this.on = true;
    this.track = track;
    this.looks = looks;
    this.end = this.seen;
    // the race keeps count of the seconds since something broke; here the moment itself is needed
    this.gone = Array.from(smashed, (q) => (q >= 0 ? now - q : -1));
    // the few that matter; two within a couple of seconds are one
    this.moments.sort((a, b) => b.w - a.w);
    const keep: { t: number; w: number }[] = [];
    for (const m of this.moments) if (keep.length < 7 && keep.every((q) => Math.abs(q.t - m.t) > 5)) keep.push(m);
    this.moments.splice(0, this.moments.length, ...keep);
    this.seek(Math.max(0, (keep[0]?.t ?? this.end - 14) - 4));
    return true;
  }
  seek(t: number) {
    this.time = Math.max(0, Math.min(t, this.end - 1));
    this.ghosts = this.tapes.map((q, i) => new Ghost(q.take(this.track, this.looks[i], this.end)));
  }
  /** Returns true when it has started over: a cut for every camera. */
  advance(dt: number): boolean {
    let rate = 1;
    for (const m of this.moments) if (this.time > m.t - 0.75 && this.time < m.t + 0.35) rate = 0.38;
    this.time += dt * rate;
    this.rate = rate;
    let cut = false;
    if (this.time > this.end - 0.3) {
      this.seek(0);
      cut = true;
    }
    this.hazards.forEach((h, i) => {
      hazardPose(h, this.time, this.poses[i]);
      this.smashed[i] = this.gone[i] >= 0 && this.gone[i] <= this.time ? this.time - this.gone[i] : -1;
    });
    return cut;
  }
  rate = 1;
  states(): BikeState[] {
    return this.ghosts.map((g) => g.at(this.time));
  }
}
