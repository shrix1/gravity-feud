/** One race: who is where, who hit whom, who won. Runs the same in the browser and in headless tests. */
import { newBrain, think, type Brain } from './ai.ts';
import { climb, crash, DT, newRider, placeRider, stepRider, TUNE, type Rider } from './bike.ts';
import { passThing, stepLee, THING } from './flow.ts';
import { Ground } from './ground.ts';
import { gustPush, hazardPose, newPose, type HazardPose } from './hazards.ts';
import { clamp, clamp01, lerp, wrapAngle } from './math.ts';
import { MAX_RIDERS, RiderMode, Weapon, type Difficulty, type GameEvent, type GameMode, type RaceResult } from './types.ts';
import type { World } from './world.ts';

export type Phase = 'grid' | 'count' | 'race' | 'over';

export interface Bottle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  by: number;
  target: number;
  t: number;
  /** another machine decides what this one hits; here it is only drawn */
  ghost: boolean;
}

export const WEAPONS = [
  { name: 'Fist', reach: 1.65, dmg: 0.34, pts: 60, push: 1.0, cool: 0.5 },
  { name: 'Kick', reach: 1.85, dmg: 0.46, pts: 110, push: 2.0, cool: 0.6 },
  { name: 'Shove', reach: 1.6, dmg: 0.42, pts: 190, push: 4.6, cool: 0.62 },
  { name: 'Stick', reach: 2.15, dmg: 0.9, pts: 300, push: 1.2, cool: 0.75 },
  { name: 'Bottle', reach: 32, dmg: 0.62, pts: 420, push: 0.6, cool: 0.8 },
];

/** seconds into a swing: somebody can be caught from … on, the blow counts once the arm is long, and after … it only comes back */
export const SWING = { from: 0.09, hit: 0.15, to: 0.3, end: 0.46 };
/** a blow that has landed; one swing, one hit */
const LANDED = -2;

/** seconds the others on the same screen still get once the first of them is in; online the server has a limit of its own */
export const LAST_CALL = 90;

export interface SimOptions {
  mode: GameMode;
  difficulty: Difficulty;
  fighting: boolean;
  seed: number;
  /** who drives each rider: a local human, a brain, or another machine */
  riders: ('human' | 'bot' | 'remote')[];
  names?: string[];
}

export class Sim {
  readonly world: World;
  readonly ground: Ground;
  readonly opts: SimOptions;
  readonly riders: Rider[] = [];
  readonly brains: (Brain | null)[] = [];
  /** 'remote' riders are moved by the network, everything else is simulated here */
  readonly remote: boolean[] = [];
  phase: Phase = 'grid';
  /** seconds; negative while counting down */
  time = 0;
  events: GameEvent[] = [];
  bottles: Bottle[] = [];
  pickupT: number[];
  /** where every hazard is now */
  readonly hazards: HazardPose[];
  /** seconds since something was smashed, -1 = whole */
  readonly smashed: number[];
  order: number[] = [];
  finished: number[] = [];
  results: RaceResult[] | null = null;
  /** finish positions given out so far when a server decides them */
  serverPlaces = false;
  private miss: number[] = [];
  /** whom each rider's swing is going to meet: -1 nobody so far */
  private aim: number[] = [];
  private count = 4;
  private overT = 0;
  private lastThrottle: number[] = [];
  private emit = (e: GameEvent) => {
    this.events.push(e);
  };

  constructor(world: World, opts: SimOptions, ground?: Ground) {
    this.world = world;
    this.opts = opts;
    this.ground = ground ?? new Ground(world);
    this.pickupT = world.pickups.map(() => 0);
    this.hazards = world.hazards.map(newPose);
    this.smashed = world.hazards.map(() => -1);
    const n = Math.min(MAX_RIDERS, opts.riders.length);
    for (let i = 0; i < n; i++) {
      const r = newRider(i, this.ground);
      const kind = opts.riders[i];
      const q = world.start[i % world.start.length];
      placeRider(r, this.ground, q.x, q.z, q.yaw);
      r.s.mode = RiderMode.WAIT;
      if (kind === 'bot') r.assist = 0.85;
      r.helped = r.flow.pays = kind === 'human';
      this.riders.push(r);
      const brain = kind === 'bot' ? newBrain(i, opts.difficulty, opts.seed) : null;
      // two aces somewhere in the field
      if (brain) brain.waits = [0.35, 1, 0.9, 0.55, 1, 0.8, 1, 0.9][(i + opts.seed) % 8];
      this.brains.push(brain);
      this.remote.push(kind === 'remote');
      this.miss.push(0);
      this.aim.push(-1);
      this.lastThrottle.push(9);
      this.order.push(i);
    }
  }

  /** Begin the 3-2-1. `lead` seconds until GO. */
  startCountdown(lead = 3) {
    this.phase = 'count';
    this.time = -lead;
    this.count = Math.ceil(lead) + 1;
  }

  /** One fixed step of DT seconds. */
  step() {
    const dt = DT;
    if (this.phase === 'count') {
      this.time += dt;
      const n = Math.ceil(-this.time);
      if (n < this.count && n > 0 && n <= 3) {
        this.count = n;
        this.emit({ t: 'countdown', n });
      }
      this.riders.forEach((r, i) => {
        if (r.in.throttle > 0.5) this.lastThrottle[i] = Math.min(this.lastThrottle[i], -this.time);
        else this.lastThrottle[i] = 9;
      });
      if (this.time >= 0) {
        this.phase = 'race';
        this.emit({ t: 'go' });
        this.riders.forEach((r, i) => {
          if (this.remote[i]) return;
          r.s.mode = RiderMode.RIDE;
          // pedalling when the gate drops is worth a flying start; holding on to it early is fine, the first hint asks for that
          const early = this.lastThrottle[i];
          if (this.brains[i] ? this.brains[i]!.rnd() < 0.5 * this.brains[i]!.skill : early < 0.28) this.launch(r, 3.2);
        });
      }
    } else if (this.phase === 'race' || this.phase === 'over') {
      this.time += dt;
      // whoever waits for the signal and answers it at once is not worse off than whoever was early
      if (this.time < 0.3)
        this.riders.forEach((r, i) => {
          if (this.remote[i] || this.brains[i] || this.lastThrottle[i] < 9 || r.in.throttle <= 0.5) return;
          this.lastThrottle[i] = 0;
          this.launch(r, 3.2);
        });
    }

    const racing = this.phase === 'race' || this.phase === 'over';
    for (let k = 0; k < this.hazards.length; k++) {
      const h = this.world.hazards[k];
      if (h.kind !== 'smash' && h.kind !== 'gust') hazardPose(h, this.time, this.hazards[k]);
      else if (!this.hazards[k].on) hazardPose(h, 0, this.hazards[k]);
      if (this.smashed[k] >= 0) this.smashed[k] += dt;
    }
    for (let i = 0; i < this.riders.length; i++) {
      const r = this.riders[i];
      const b = this.brains[i];
      if (this.remote[i]) continue;
      if (b && racing && r.s.mode !== RiderMode.FINISHED) {
        this.catchUp(r);
        think(b, r, this.ground, this.riders, dt, this.time, this.opts.fighting, this.hazards, this.smashed);
      }
      if (racing) stepLee(r, this.riders, dt, this.time, this.emit);
      stepRider(r, this.ground, dt, this.emit);
      if (racing) {
        this.attacks(r, i, dt);
        this.pickups(r);
        this.meetHazards(r, dt);
        this.gates(r, i);
      }
    }
    if (racing) {
      this.contacts();
      this.flyBottles(dt);
      for (let k = 0; k < this.pickupT.length; k++) if (this.pickupT[k] > 0) this.pickupT[k] -= dt;
    }
    this.sortOrder();
    // online the server decides when it is over, and computer riders still have to finish
    if (this.phase === 'race' && !this.serverPlaces) {
      const humans = this.riders.filter((_, i) => this.opts.riders[i] === 'human');
      const wait = humans.length ? humans : this.riders;
      if (wait.length && wait.every((r) => r.s.mode === RiderMode.FINISHED)) {
        this.overT += dt;
        if (this.overT > 1.2) this.finishRace();
      }
      // somebody may have put the controller down: a bike left alone can sit in a dip for ever
      const first = Math.min(...humans.map((r) => r.s.finishTime || Infinity));
      if (humans.length > 1 && this.time > first + LAST_CALL) this.finishRace();
    }
  }

  launch(r: Rider, dv: number) {
    const s = r.s;
    s.vx += Math.sin(s.yaw) * dv;
    s.vz += Math.cos(s.yaw) * dv;
    s.boost = Math.min(1, s.boost + 0.12);
  }

  /**
   * Computer riders race the people, not the clock: the further ahead of the best human, the more they ease off, and they dig in
   * when they fall behind. How much depends on the difficulty and on the rider: one or two in every field hardly wait at all.
   */
  private catchUp(r: Rider) {
    let best = -1;
    for (let i = 0; i < this.riders.length; i++) if (this.opts.riders[i] !== 'bot') best = Math.max(best, this.riders[i].s.progress);
    const brain = this.brains[r.s.id];
    const legs = brain?.legs ?? 1;
    if (!brain) return;
    brain.ease = 0;
    r.power = legs;
    if (best < 0) return;
    const gap = r.s.progress - best;
    const k = [1, 0.9, 0.55, 0.2][this.opts.difficulty] * (this.opts.difficulty === 0 ? Math.max(0.75, brain.waits) : brain.waits);
    if (gap > 0) {
      brain.ease = clamp01((gap - 10) / 75) * k;
      r.power = legs * (1 - 0.3 * brain.ease);
    } else {
      brain.ease = -clamp01((-gap - 18) / 110) * k;
      r.power = legs * (1 - 0.2 * brain.ease);
    }
  }

  private sortOrder() {
    this.order.sort((a, b) => {
      const A = this.riders[a].s;
      const B = this.riders[b].s;
      const fa = A.finishTime > 0;
      const fb = B.finishTime > 0;
      if (fa && fb) return A.finishTime - B.finishTime;
      if (fa !== fb) return fa ? -1 : 1;
      return B.progress - A.progress;
    });
  }
  place(i: number) {
    return this.order.indexOf(i) + 1;
  }

  private gates(r: Rider, i: number) {
    const s = r.s;
    const c = this.world.checkpoints;
    if (s.checkpoint < c.length && s.progress >= c[s.checkpoint]) {
      s.checkpoint++;
      const ahead = this.riders.filter((o) => o !== r && o.s.checkpoint >= s.checkpoint).length;
      if (ahead < 3) {
        s.score += [300, 200, 100][ahead];
        s.boost = Math.min(1, s.boost + [0.25, 0.16, 0.1][ahead]);
      }
      this.emit({ t: 'checkpoint', id: i, index: s.checkpoint, time: this.time });
    }
    if (s.finishTime === 0 && s.progress >= this.world.finishS && s.mode !== RiderMode.CRASH) {
      s.finishTime = this.time;
      s.mode = RiderMode.FINISHED;
      this.finished.push(i);
      this.sortOrder();
      this.emit({ t: 'finish', id: i, place: this.place(i), time: this.time });
    }
  }

  private pickups(r: Rider) {
    const s = r.s;
    if (s.mode === RiderMode.CRASH) return;
    this.world.pickups.forEach((p, k) => {
      if (this.pickupT[k] > 0) return;
      const dx = p.x - s.x;
      const dz = p.z - s.z;
      const dy = p.y - s.y;
      if (dx * dx + dz * dz > 2.4 || dy > 1.6 || dy < -2.6) return;
      this.pickupT[k] = 14;
      if (p.kind === 'energy') s.boost = 1;
      else if (p.kind === 'rush') this.launch(r, 7.5);
      else if (p.kind === 'upgrade') climb(r);
      else if (p.kind === 'mount') r.quickMount++;
      else {
        s.score += 1000;
        s.boost = 1;
      }
      this.emit({ t: 'pickup', id: s.id, kind: p.kind });
    });
  }

  private meetHazards(r: Rider, dt: number) {
    const s = r.s;
    if (s.mode === RiderMode.CRASH || s.mode === RiderMode.FINISHED) return;
    const H = this.world.hazards;
    for (let k = 0; k < H.length; k++) {
      const h = H[k];
      if (h.kind === 'gust') {
        const a = gustPush(h, s.progress, this.time);
        if (a !== 0) {
          const f = s.mode === RiderMode.AIR ? 1.25 : 0.75;
          s.vx += Math.cos(s.yaw) * a * f * dt;
          s.vz -= Math.sin(s.yaw) * a * f * dt;
        }
        continue;
      }
      if (Math.abs(s.progress - h.s) > 45 + h.a) continue;
      if (this.smashed[k] >= 0) continue;
      const p = this.hazards[k];
      if (!p.on) continue;
      const dx = s.x - p.x;
      const dz = s.z - p.z;
      const min = h.r + 0.42;
      const d2 = dx * dx + dz * dz;
      const dy = s.y + 0.75 - p.y;
      if (h.kind !== 'smash' && d2 < (min + 1.2) ** 2 && Math.abs(dy) < h.r + 0.75) passThing(r, k, Math.sqrt(d2) - min, dx * Math.cos(s.yaw) - dz * Math.sin(s.yaw) > 0 ? 1 : -1);
      if (d2 > min * min) continue;
      if (h.kind === 'smash') {
        if (dy > 1.55) continue;
        this.smashed[k] = 0;
        const v = Math.max(0, s.speed);
        const heavy = h.model === 'tyre' ? 0.88 : 0.93;
        s.vx *= heavy;
        s.vz *= heavy;
        s.balance -= v > 9 ? 0.1 : 0.04;
        s.score += 25;
        this.emit({ t: 'smash', id: s.id, n: k });
        this.emit({ t: 'clip', id: s.id, impact: v * 0.4, material: 'wood' });
        continue;
      }
      if (Math.abs(dy) > h.r + 0.75 || r.grace > 0) continue;
      r.flow.touched = THING + k;
      const d = Math.sqrt(d2) || 0.01;
      const nx = dx / d;
      const nz = dz / d;
      const vn = (s.vx - p.vx) * nx + (s.vz - p.vz) * nz;
      s.x += nx * (min - d);
      s.z += nz * (min - d);
      if (vn >= 0) continue;
      s.vx -= nx * vn * 1.2;
      s.vz -= nz * vn * 1.2;
      const im = -vn;
      if (im > 4.6) crash(r, im, h.model === 'log' || h.model === 'barrel' ? 'tree' : 'rock', this.emit);
      else if (r.lastHit > 0.3) {
        r.lastHit = 0;
        s.balance -= 0.1 + im * 0.07;
        this.emit({ t: 'clip', id: s.id, impact: im + 2, material: h.model === 'log' ? 'wood' : 'rock' });
      }
    }
  }

  // ------------------------------------------------------------------ fighting
  private attacks(r: Rider, i: number, dt: number) {
    const s = r.s;
    const inp = r.in;
    const able = this.opts.fighting && (s.mode === RiderMode.RIDE || s.mode === RiderMode.AIR) && this.time > 0;
    const L = inp.attackL && !r.wasAL;
    const R = inp.attackR && !r.wasAR;
    r.wasAL = inp.attackL;
    r.wasAR = inp.attackR;
    if (s.attackT >= 0) {
      const before = s.attackT;
      s.attackT += dt;
      const w = WEAPONS[s.weapon];
      if (s.weapon !== Weapon.BOTTLE && before < SWING.to && s.attackT > SWING.from && s.attackSide !== 0 && this.aim[i] !== LANDED) {
        // caught while the arm goes out, hit when it is long: in between only a real swerve saves anybody
        if (this.aim[i] < 0 || !(this.apart(r, this.aim[i], w.reach + 0.4) < 1e9)) this.aim[i] = this.reach(r, w.reach);
        if (this.aim[i] >= 0 && s.attackT >= SWING.hit) {
          this.strike(i, this.aim[i], s.weapon, s.attackSide);
          this.aim[i] = LANDED;
        }
      }
      // (a stick that floors somebody turns into a bottle in the same moment: that one is for the next swing)
      if (s.weapon === Weapon.BOTTLE && before < 0.16 && s.attackT >= 0.16 && this.aim[i] !== LANDED) this.throwBottle(r, i);
      if (s.attackT > SWING.end) {
        s.attackT = -1;
        s.attackSide = 0;
      }
    } else if (able && (L || R) && r.attackCool <= 0) {
      s.attackSide = L ? -1 : 1;
      s.attackT = 0;
      this.aim[i] = -1;
      r.attackCool = WEAPONS[s.weapon].cool;
      this.emit({ t: 'swing', id: i, side: s.attackSide, weapon: s.weapon });
    }
  }

  /** how far rider k is from a blow to the attacked side; 1e9 when it cannot get him */
  private apart(r: Rider, k: number, reach: number): number {
    const s = r.s;
    const o = this.riders[k].s;
    if (o === s || o.mode === RiderMode.CRASH || o.mode === RiderMode.FINISHED || o.mode === RiderMode.WAIT) return 1e9;
    if (this.riders[k].grace > 0 || Math.abs(o.y - s.y) > 1.6) return 1e9;
    const dx = o.x - s.x;
    const dz = o.z - s.z;
    const f = dx * Math.sin(s.yaw) + dz * Math.cos(s.yaw);
    const right = -(dx * Math.cos(s.yaw) - dz * Math.sin(s.yaw));
    const side = right * s.attackSide;
    return side < 0.05 || side > reach || Math.abs(f) > 1.45 ? 1e9 : side + Math.abs(f) * 0.6;
  }
  /** nearest rider on the attacked side within reach, or -1 */
  private reach(r: Rider, reach: number): number {
    let best = -1;
    let bd = 1e9;
    for (let k = 0; k < this.riders.length; k++) {
      const d = this.apart(r, k, reach);
      if (d < bd) {
        bd = d;
        best = k;
      }
    }
    return best;
  }

  private strike(by: number, victim: number, weapon: Weapon, side: number) {
    if (this.remote[victim]) {
      // the victim's own machine decides what it does to them; we only report it
      this.emit({ t: 'hit', id: victim, by, weapon, side, down: false });
      this.reward(by, weapon, false);
      return;
    }
    const down = this.takeHit(victim, by, weapon, side);
    if (!this.remote[by]) this.reward(by, weapon, down);
  }

  reward(by: number, weapon: Weapon, down: boolean) {
    const r = this.riders[by];
    const w = WEAPONS[weapon];
    r.s.score += w.pts * (down ? 2 : 1);
    r.s.boost = Math.min(1, r.s.boost + (down ? 0.3 : 0.09));
    if (weapon === Weapon.BOTTLE) {
      r.s.ammo = 3;
      this.miss[by] = 0;
    }
    if (down) {
      r.stats.knockdowns++;
      climb(r);
    }
  }

  /** Apply a blow to a rider simulated here. Returns true if it floored them. */
  takeHit(victim: number, by: number, weapon: Weapon, side: number): boolean {
    const r = this.riders[victim];
    const s = r.s;
    const w = WEAPONS[weapon];
    if (s.mode === RiderMode.CRASH || s.mode === RiderMode.FINISHED || r.grace > 0) return false;
    // rivals scuffle among themselves, but save the knock-outs for you
    const soft = this.opts.riders[victim] === 'human' ? [0.6, 0.8, 1, 1.15][this.opts.difficulty] : this.opts.riders[by] === 'bot' ? 0.45 : 1;
    s.balance -= w.dmg * soft * (s.mode === RiderMode.AIR ? 1.5 : 1);
    r.lastHit = 0;
    r.blame = by;
    r.blameT = 2.2;
    const a = this.riders[by]?.s;
    const yaw = a ? a.yaw : s.yaw;
    // pushed away from the attacker: right of heading is (-cos, sin)
    s.vx += -Math.cos(yaw) * side * w.push;
    s.vz += Math.sin(yaw) * side * w.push;
    s.vx *= 0.94;
    s.vz *= 0.94;
    const down = s.balance <= 0;
    this.emit({ t: 'hit', id: victim, by, weapon, side, down });
    if (down) crash(r, 6, 'fight', this.emit);
    return down;
  }

  bottleTarget(i: number): number {
    const s = this.riders[i].s;
    let best = -1;
    let bd = 1e9;
    for (let k = 0; k < this.riders.length; k++) {
      if (k === i) continue;
      const o = this.riders[k].s;
      if (o.mode === RiderMode.CRASH || o.mode === RiderMode.FINISHED) continue;
      const dx = o.x - s.x;
      const dz = o.z - s.z;
      const d = Math.hypot(dx, dz);
      if (d > 34 || d < 1.5) continue;
      const a = Math.abs(wrapAngle(Math.atan2(dx, dz) - s.yaw));
      if (a > 0.5) continue;
      const c = d + a * 20;
      if (c < bd) {
        bd = c;
        best = k;
      }
    }
    return best;
  }

  private throwBottle(r: Rider, i: number) {
    const s = r.s;
    if (s.ammo <= 0) return;
    s.ammo--;
    const target = this.bottleTarget(i);
    const o = target >= 0 ? this.riders[target].s : null;
    const sp = Math.max(0, s.speed) + 21;
    let dx = Math.sin(s.yaw);
    let dz = Math.cos(s.yaw);
    let vy = s.vy + 2.6;
    if (o) {
      const d = Math.hypot(o.x - s.x, o.z - s.z);
      const t = d / 21;
      const ax = o.x + o.vx * t - s.x;
      const az = o.z + o.vz * t - s.z;
      const l = Math.hypot(ax, az) || 1;
      dx = ax / l;
      dz = az / l;
      vy = (o.y + o.vy * t + 1.0 - (s.y + 1.4)) / Math.max(0.1, t) + 0.5 * 9.81 * t;
    }
    this.bottles.push({ x: s.x - Math.cos(s.yaw) * 0.4 * s.attackSide, y: s.y + 1.4, z: s.z + Math.sin(s.yaw) * 0.4 * s.attackSide, vx: dx * sp, vy: clamp(vy, -14, 12), vz: dz * sp, by: i, target, t: 0, ghost: false });
    this.emit({ t: 'throw', id: i, side: s.attackSide });
  }

  private flyBottles(dt: number) {
    for (let k = this.bottles.length - 1; k >= 0; k--) {
      const b = this.bottles[k];
      b.t += dt;
      const o = b.target >= 0 ? this.riders[b.target].s : null;
      if (o && b.t < 1.4) {
        // a little help so that a good throw at a weaving rider still lands
        const dx = o.x - b.x;
        const dz = o.z - b.z;
        const d = Math.hypot(dx, dz) || 1;
        b.vx += ((dx / d) * Math.hypot(b.vx, b.vz) - b.vx) * 2.4 * dt;
        b.vz += ((dz / d) * Math.hypot(b.vx, b.vz) - b.vz) * 2.4 * dt;
      }
      b.vy -= 9.81 * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.z += b.vz * dt;
      let gone = b.t > 3 || b.y < this.world.hf.h(b.x, b.z);
      if (!gone && !b.ghost)
        for (let i = 0; i < this.riders.length; i++) {
          if (i === b.by) continue;
          const q = this.riders[i].s;
          if (q.mode === RiderMode.CRASH) continue;
          const dx = q.x - b.x;
          const dy = q.y + 1 - b.y;
          const dz = q.z - b.z;
          if (dx * dx + dy * dy * 0.7 + dz * dz < 0.95) {
            this.strike(b.by, i, Weapon.BOTTLE, Math.sign(b.vx * Math.cos(q.yaw) - b.vz * Math.sin(q.yaw)) || 1);
            gone = true;
            b.t = -1;
            break;
          }
        }
      if (gone) {
        if (b.t >= 0 && !b.ghost) {
          const s = this.riders[b.by].s;
          if (++this.miss[b.by] >= 3 && s.weapon === Weapon.BOTTLE) {
            this.miss[b.by] = 0;
            s.weapon = Weapon.STICK;
            s.ammo = 0;
          }
        }
        this.bottles.splice(k, 1);
      }
    }
  }

  /** Riders rub shoulders: pushed apart, a little unsettled. */
  private contacts() {
    for (let a = 0; a < this.riders.length; a++)
      for (let b = a + 1; b < this.riders.length; b++) {
        const A = this.riders[a];
        const B = this.riders[b];
        const ra = this.remote[a];
        const rb = this.remote[b];
        if (ra && rb) continue;
        const p = A.s;
        const q = B.s;
        if (p.mode === RiderMode.CRASH || q.mode === RiderMode.CRASH || A.grace > 0 || B.grace > 0) continue;
        const dx = q.x - p.x;
        const dz = q.z - p.z;
        if (Math.abs(dx) > 2 || Math.abs(dz) > 2 || Math.abs(q.y - p.y) > 1.4) continue;
        // an ellipse, long along the bikes
        const yaw = p.yaw;
        const f = dx * Math.sin(yaw) + dz * Math.cos(yaw);
        const l = dx * Math.cos(yaw) - dz * Math.sin(yaw);
        const e = Math.sqrt((f / 1.5) ** 2 + (l / 0.62) ** 2);
        if (e >= 1 || e < 1e-4) continue;
        const nx = l >= 0 ? Math.cos(yaw) : -Math.cos(yaw);
        const nz = l >= 0 ? -Math.sin(yaw) : Math.sin(yaw);
        const pen = (1 - e) * 0.62;
        const wa = ra ? 0 : rb ? 1 : 0.5;
        const wb = rb ? 0 : ra ? 1 : 0.5;
        p.x -= nx * pen * wa * 0.5;
        p.z -= nz * pen * wa * 0.5;
        q.x += nx * pen * wb * 0.5;
        q.z += nz * pen * wb * 0.5;
        const rel = (q.vx - p.vx) * nx + (q.vz - p.vz) * nz;
        if (rel < 0) {
          const j = -rel * 0.6;
          p.vx -= nx * j * wa;
          p.vz -= nz * j * wa;
          q.vx += nx * j * wb;
          q.vz += nz * j * wb;
          if (rel < -1.2) {
            const im = -rel;
            if (!ra && A.lastHit > 0.3) {
              A.lastHit = 0;
              p.balance -= Math.min(0.2, im * 0.03);
              A.blame = b;
              A.blameT = 1.2;
              this.emit({ t: 'bump', id: a, other: b, impact: im });
            }
            if (!rb && B.lastHit > 0.3) {
              B.lastHit = 0;
              q.balance -= Math.min(0.2, im * 0.03);
              B.blame = a;
              B.blameT = 1.2;
              if (ra) this.emit({ t: 'bump', id: b, other: a, impact: im });
            }
          }
        }
      }
  }

  // ------------------------------------------------------------------ the end
  finishRace() {
    if (this.phase === 'over') return;
    this.phase = 'over';
    // computer riders still on the hill get the time they would have made
    for (let i = 0; i < this.riders.length; i++) {
      const s = this.riders[i].s;
      if (s.finishTime > 0 || this.opts.riders[i] !== 'bot') continue;
      const left = Math.max(0, this.world.finishS - s.progress);
      s.finishTime = this.time + left / clamp(this.world.finishS / Math.max(30, this.time), 8, 22);
    }
    this.sortOrder();
    this.results = this.order.map((i, k) => {
      const r = this.riders[i];
      return {
        id: i,
        name: this.opts.names?.[i] ?? `Rider ${i + 1}`,
        human: this.opts.riders[i] !== 'bot',
        time: r.s.finishTime,
        place: k + 1,
        score: r.s.score,
        bestTrick: r.stats.bestTrick,
        knockdowns: r.stats.knockdowns,
        crashes: r.stats.crashes,
        topSpeed: r.stats.topSpeed,
        biggestAir: r.stats.bigAir,
      };
    });
  }

  takeEvents(): GameEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }
}
void TUNE;
