/** The server's clock, estimated from ping round trips. */
import { clamp } from '../../shared/math.ts';

interface Sample {
  rtt: number;
  off: number;
  at: number;
}

export class ClockSync {
  private local: () => number;
  private samples: Sample[] = [];
  private target = 0;
  private shown = 0;
  private last = 0;
  private known = false;
  /** no race clock is running: corrections may jump */
  loose = false;

  constructor(local: () => number) {
    this.local = local;
  }

  /** `sent`: local time the ping left, `server`: the server's time in the answer, which has just arrived. */
  add(sent: number, server: number) {
    const now = this.local();
    const rtt = now - sent;
    if (!(rtt >= 0 && rtt < 20000) || !Number.isFinite(server)) return;
    this.samples.push({ rtt, off: server - (sent + rtt / 2), at: now });
    if (this.samples.length > 16) this.samples.shift();
    // the quickest round trip has the least room for error; old samples fade because clocks drift
    const cost = (s: Sample) => s.rtt / 2 + (now - s.at) * 0.0001;
    let best = this.samples[0];
    for (const s of this.samples) if (cost(s) < cost(best)) best = s;
    this.target = best.off;
    if (!this.known || this.loose || Math.abs(this.target - this.shown) > 250) {
      this.shown = this.target;
      this.known = true;
      this.last = now;
    }
  }

  /** ms; corrections are fed in at 2 % so that the race clock never jumps or runs backwards */
  now(): number {
    const t = this.local();
    const step = Math.max(0, t - this.last) * 0.02;
    this.last = t;
    this.shown += clamp(this.target - this.shown, -step, step);
    return t + this.shown;
  }

  /** best recent round trip in ms, 0 = not measured yet */
  get rtt(): number {
    const r = this.samples.slice(-6);
    return r.length ? Math.min(...r.map((s) => s.rtt)) : 0;
  }
}
