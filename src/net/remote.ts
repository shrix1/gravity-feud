/**
 * One rider simulated on another machine, played back a moment late so that there is almost always a newer state to steer
 * towards. All times are ms since GO on the server's clock.
 */
import { clamp, clamp01, lerp, wrapAngle } from '../../shared/math.ts';
import { anglesFromQuat, readRecord, type RecordFlags } from '../../shared/protocol.ts';
import { newBikeState, RiderMode, Trick, type BikeState } from '../../shared/types.ts';

const KEEP = 16;
const WHEEL_R = 0.37;
export const DELAY_MIN = 90;
export const DELAY_MAX = 150;
/** seconds of dead reckoning at full speed when nothing newer has arrived, and how quickly it then runs out */
export const EXTRAPOLATE = 0.25;
const FADE = 0.15;
/** seconds in which a wrong guess is taken back */
const HEAL = 0.12;

interface Snap {
  t: number;
  s: BikeState;
  f: RecordFlags;
  /** the rider was put here: do not draw a line from the state before */
  cut: boolean;
}
interface Move {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
}
const move = (): Move => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, qx: 0, qy: 0, qz: 0, qw: 1 });
const A = move();
const B = move();

export class RemoteRider {
  private snaps: Snap[] = [];
  private spare: Snap[] = [];
  private transit: number[] = [];
  private gap = 77;
  /** playback time, and the clock when it was last moved */
  private play = 0;
  private clock = 0;
  private started = false;
  private trust = false;
  private delay = 120;
  private base = 0;
  // what is left of the last correction
  private ex = 0;
  private ey = 0;
  private ez = 0;
  private eq = move();
  private eqW = 0;
  // things that build up while playing
  private airTime = 0;
  private peakY = 0;
  private flip = 0;
  private spin = 0;
  private yaw = 0;
  private pitch = 0;
  /** the state playback started from in the last frame */
  private spotted: Snap | null = null;

  /** time being shown, ms since GO; -Infinity before the first state */
  get shownTime() {
    return this.started ? this.play : -Infinity;
  }
  /** playback delay behind the fastest delivery, ms */
  get lag() {
    return this.delay;
  }
  get newest(): BikeState | null {
    return this.snaps.at(-1)?.s ?? null;
  }

  clear() {
    this.spare.push(...this.snaps);
    this.snaps = [];
    this.transit = [];
    this.started = false;
    this.trust = false;
    this.ex = this.ey = this.ez = this.eqW = 0;
  }
  /** Somebody else simulates this rider from now on: their jump bit says nothing compared with the old one's. */
  handOver() {
    this.trust = true;
    this.transit = [];
  }

  /** A state from the network. `now`: the same clock as `t`. */
  push(d: DataView, o: number, t: number, now: number) {
    const last = this.snaps.at(-1);
    if (last && t <= last.t) return;
    const guessed = this.started && !!last && this.play > last.t;
    if (guessed) this.at(this.play, A);

    const n = this.spare.pop() ?? { t: 0, s: newBikeState(0), f: { jump: false, locked: false }, cut: false };
    n.t = t;
    n.cut = false;
    if (last) n.s.yaw = last.s.yaw;
    readRecord(d, o, n.s, n.f);
    if (last) {
      const p = last.s;
      const s = n.s;
      const dt = (t - last.t) / 1000;
      const dist = Math.hypot(s.x - p.x, s.y - p.y, s.z - p.z);
      const v = Math.max(Math.hypot(p.vx, p.vy, p.vz), Math.hypot(s.vx, s.vy, s.vz));
      n.cut = (n.f.jump !== last.f.jump && !this.trust) || dist > v * dt * 2.2 + 4;
      // phases become running angles: speed says how many whole turns there were in between
      const roll = (((p.speed + s.speed) / 2) * dt) / WHEEL_R;
      const pedal = (p.pedal + s.pedal) / 2;
      s.wheelF = near(s.wheelF, p.wheelF + roll);
      s.wheelR = near(s.wheelR, p.wheelR + (n.f.locked ? 0 : roll));
      s.crank = near(s.crank, p.crank + (pedal > 0.05 ? clamp(Math.abs(s.speed) * 0.82, 4.2, 11.5) * pedal * dt : 0));
      if (t - last.t < 200) this.gap = lerp(this.gap, t - last.t, 0.1);
    }
    this.trust = false;
    this.snaps.push(n);
    if (this.snaps.length > KEEP) this.spare.push(this.snaps.shift()!);

    // how late did it come, compared with the quickest of the last seconds?
    this.transit.push(now - t);
    if (this.transit.length > 40) this.transit.shift();
    const sorted = [...this.transit].sort((a, b) => a - b);
    this.base = sorted[0];
    this.delay = clamp(this.gap + sorted[Math.floor((sorted.length - 1) * 0.9)] - this.base, DELAY_MIN, DELAY_MAX);

    if (guessed && !n.cut) {
      // the guess was off by this much: keep showing it and let it melt away
      this.at(this.play, B);
      const ex = this.ex + A.x - B.x;
      const ey = this.ey + A.y - B.y;
      const ez = this.ez + A.z - B.z;
      if (Math.hypot(ex, ey, ez) < 6) {
        this.ex = ex;
        this.ey = ey;
        this.ez = ez;
        Object.assign(this.eq, A);
        this.eqW = 1;
      }
    } else if (n.cut) this.ex = this.ey = this.ez = this.eqW = 0;
  }

  /** Index of the last state at or before t, -1 if all are newer. */
  private find(t: number): number {
    let i = this.snaps.length - 1;
    while (i >= 0 && this.snaps[i].t > t) i--;
    return i;
  }

  /** Position, velocity and orientation at a time, without corrections. */
  private at(t: number, o: Move) {
    const i = Math.max(0, this.find(t));
    const a = this.snaps[i];
    const b = this.snaps[i + 1];
    const p = a.s;
    o.qx = p.qx;
    o.qy = p.qy;
    o.qz = p.qz;
    o.qw = p.qw;
    if (!b || b.cut) {
      // nothing to steer towards: carry on, then roll out
      const e = Math.max(0, t - a.t) / 1000;
      const over = Math.max(0, e - EXTRAPOLATE);
      const k = Math.exp(-over / FADE);
      const d = Math.min(e, EXTRAPOLATE) + FADE * (1 - k);
      const g = p.mode === RiderMode.AIR ? 9.81 : 0;
      const f = Math.min(e, EXTRAPOLATE);
      o.x = p.x + p.vx * d;
      o.z = p.z + p.vz * d;
      o.y = p.y + p.vy * d - 0.5 * g * f * f - g * f * (d - f);
      o.vx = p.vx * k;
      o.vy = (p.vy - g * f) * k;
      o.vz = p.vz * k;
      return;
    }
    const q = b.s;
    const h = (b.t - a.t) / 1000;
    const u = clamp01((t - a.t) / (b.t - a.t));
    const u2 = u * u;
    const u3 = u2 * u;
    const h1 = 2 * u3 - 3 * u2 + 1;
    const h2 = (u3 - 2 * u2 + u) * h;
    const h3 = 3 * u2 - 2 * u3;
    const h4 = (u3 - u2) * h;
    o.x = h1 * p.x + h2 * p.vx + h3 * q.x + h4 * q.vx;
    o.y = h1 * p.y + h2 * p.vy + h3 * q.y + h4 * q.vy;
    o.z = h1 * p.z + h2 * p.vz + h3 * q.z + h4 * q.vz;
    o.vx = lerp(p.vx, q.vx, u);
    o.vy = lerp(p.vy, q.vy, u);
    o.vz = lerp(p.vz, q.vz, u);
    slerp(o, q, u);
  }

  /** Move playback to `now` and fill every field of `out` except id and finishTime. False until there is something to show. */
  sample(now: number, out: BikeState): boolean {
    if (!this.snaps.length) return false;
    const want = now - this.base - this.delay;
    let dt = 0;
    const fresh = !this.started;
    if (fresh || Math.abs(want - this.play) > 400) {
      this.play = want;
      this.started = true;
    } else {
      const pass = Math.max(0, now - this.clock);
      const before = this.play;
      // catch up or wait by at most 10 %, which nobody sees
      this.play += pass * (1 + clamp((want - this.play - pass) / 300, -0.1, 0.1));
      dt = (this.play - before) / 1000;
    }
    this.clock = now;
    const t = this.play;
    this.at(t, A);
    const heal = Math.exp(-dt / HEAL);
    this.ex *= heal;
    this.ey *= heal;
    this.ez *= heal;
    this.eqW *= heal;
    out.x = A.x + this.ex;
    out.y = A.y + this.ey;
    out.z = A.z + this.ez;
    out.vx = A.vx;
    out.vy = A.vy;
    out.vz = A.vz;
    if (this.eqW > 0.01) slerp(A, this.eq, this.eqW);
    out.qx = A.qx;
    out.qy = A.qy;
    out.qz = A.qz;
    out.qw = A.qw;

    const i = Math.max(0, this.find(t));
    const a = this.snaps[i];
    const n = this.snaps[i + 1];
    const b = n && !n.cut ? n : a;
    const p = a.s;
    const q = b.s;
    const u = b === a ? 0 : clamp01((t - a.t) / (b.t - a.t));
    const since = Math.max(0, t - a.t) / 1000;

    if (fresh || (a.cut && a !== this.spotted)) {
      this.flip = this.spin = this.airTime = 0;
      this.yaw = p.yaw;
      this.pitch = p.pitch;
    }
    this.spotted = a;
    anglesFromQuat(out, this.yaw);
    const dy = wrapAngle(out.yaw - this.yaw);
    const dp = wrapAngle(out.pitch - this.pitch);
    this.yaw = out.yaw;
    this.pitch = out.pitch;

    out.mode = p.mode;
    out.onF = p.onF;
    out.onR = p.onR;
    out.surface = p.surface;
    out.weapon = p.weapon;
    out.ammo = p.ammo;
    out.boosting = p.boosting;
    out.line = p.line;
    out.checkpoint = p.checkpoint;
    out.score = p.score;
    out.crashSeed = p.crashSeed;
    out.crashT = p.mode === RiderMode.CRASH ? p.crashT + since : 0;

    if (b !== a) {
      const h = (b.t - a.t) / 1000;
      out.yawRate = wrapAngle(q.yaw - p.yaw) / h;
      out.pitchRate = wrapAngle(q.pitch - p.pitch) / h;
      out.rollRate = wrapAngle(q.roll - p.roll) / h;
    } else out.yawRate = out.pitchRate = out.rollRate = 0;
    out.speed = out.vx * Math.sin(out.yaw) + out.vz * Math.cos(out.yaw);

    out.steer = lerp(p.steer, q.steer, u);
    out.compF = lerp(p.compF, q.compF, u);
    out.compR = lerp(p.compR, q.compR, u);
    out.slip = lerp(p.slip, q.slip, u);
    out.braking = lerp(p.braking, q.braking, u);
    out.pedal = lerp(p.pedal, q.pedal, u);
    out.bodyX = lerp(p.bodyX, q.bodyX, u);
    out.bodyZ = lerp(p.bodyZ, q.bodyZ, u);
    out.crouch = lerp(p.crouch, q.crouch, u);
    out.balance = lerp(p.balance, q.balance, u);
    out.boost = lerp(p.boost, q.boost, u);
    out.progress = lerp(p.progress, q.progress, u);
    out.lateral = p.line === q.line ? lerp(p.lateral, q.lateral, u) : p.lateral;
    // running angles; past the last state the wheels keep turning with the bike
    const on = b === a ? (out.speed / WHEEL_R) * Math.min(since, 1) : 0;
    out.wheelF = lerp(p.wheelF, q.wheelF, u) + on;
    out.wheelR = lerp(p.wheelR, q.wheelR, u) + (a.f.locked ? 0 : on);
    out.crank = lerp(p.crank, q.crank, u);

    // tricks: the same pose blends, a new one starts from nothing
    const loops = p.trick === Trick.BARSPIN || p.trick === Trick.TAILWHIP;
    if (p.trick === q.trick) {
      out.trick = p.trick;
      out.trickT = p.trick === 0 ? 0 : loops && q.trickT < p.trickT - 0.3 ? (lerp(p.trickT, q.trickT + 1, u) % 1) : lerp(p.trickT, q.trickT, u);
    } else if (p.trick !== 0) {
      out.trick = p.trick;
      out.trickT = p.trickT * (1 - u);
    } else {
      out.trick = q.trick;
      out.trickT = q.trickT * u;
    }
    // attacks last under half a second: time them from whichever state knows about them
    out.attackT = -1;
    out.attackSide = 0;
    if (p.attackT >= 0) {
      if (p.attackT + since < 0.46) {
        out.attackT = p.attackT + since;
        out.attackSide = p.attackSide;
      }
    } else if (q.attackT >= 0 && t >= b.t - q.attackT * 1000) {
      out.attackT = (t - b.t) / 1000 + q.attackT;
      out.attackSide = q.attackSide;
    }

    if (p.mode === RiderMode.AIR) {
      if (this.airTime === 0) this.peakY = out.y;
      this.airTime += dt;
      this.peakY = Math.max(this.peakY, out.y);
      this.flip += dp;
      this.spin += dy;
    } else this.airTime = this.flip = this.spin = 0;
    out.airTime = this.airTime;
    out.airDrop = this.airTime > 0 ? Math.max(0, this.peakY - out.y) : 0;
    out.flipAcc = this.flip;
    out.spinAcc = this.spin;
    return true;
  }
}

/** The angle equal to `phase` modulo a turn that lies closest to `guess`. */
const near = (phase: number, guess: number) => guess + wrapAngle(phase - guess);

/** o = from o towards q, along the shorter way. */
function slerp(o: Move, q: { qx: number; qy: number; qz: number; qw: number }, u: number) {
  let c = o.qx * q.qx + o.qy * q.qy + o.qz * q.qz + o.qw * q.qw;
  const s = c < 0 ? -1 : 1;
  c = Math.min(1, c * s);
  let ka = 1 - u;
  let kb = u;
  if (c < 0.9995) {
    const a = Math.acos(c);
    const d = Math.sin(a);
    ka = Math.sin((1 - u) * a) / d;
    kb = Math.sin(u * a) / d;
  }
  kb *= s;
  const x = ka * o.qx + kb * q.qx;
  const y = ka * o.qy + kb * q.qy;
  const z = ka * o.qz + kb * q.qz;
  const w = ka * o.qw + kb * q.qw;
  const n = Math.hypot(x, y, z, w) || 1;
  o.qx = x / n;
  o.qy = y / n;
  o.qz = z / n;
  o.qw = w / n;
}
