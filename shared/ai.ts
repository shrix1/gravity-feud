/** Computer riders. They hold the same controller as you do: everything here ends in a BikeInput. */
import { DS, sampleAt } from './line.ts';
import type { Ground } from './ground.ts';
import { hazardPose, newPose, type HazardPose } from './hazards.ts';
import { clamp, clamp01, damp, hash2, lerp, mulberry32, noise2, smoothstep, wrapAngle } from './math.ts';
import { SURF_GRIP, type Rider } from './bike.ts';
import { type Difficulty, RiderMode, Trick, Weapon } from './types.ts';

export interface Brain {
  /** -1 digging in ... 0 own pace ... 1 waiting for the people behind; set by the race */
  ease: number;
  /** how willing this one is to wait, 0..1 */
  waits: number;
  skill: number;
  pace: number;
  wind: number;
  legs: number;
  aggression: number;
  /** preferred place on the trail, -1..1 */
  lane: number;
  laneNow: number;
  seed: number;
  rnd: () => number;
  /** how much they care for somebody's slipstream, 0..1 */
  draft: number;
  /** alternative lines this rider has already decided about */
  choice: Record<number, boolean>;
  hopT: number;
  trickPlan: number;
  attackT: number;
  boostT: number;
  mistakeT: number;
  mistake: number;
}

/** pace: share of the possible corner speed they dare; wind: extra air drag; legs: strength on the pedals */
const LEVEL = [
  { skill: 0.7, aggr: 0.2, pace: 0.765, wind: 1.85, legs: 0.72 },
  { skill: 0.82, aggr: 0.42, pace: 0.81, wind: 1.55, legs: 0.8 },
  { skill: 0.93, aggr: 0.62, pace: 0.88, wind: 1.27, legs: 0.92 },
  { skill: 1.06, aggr: 0.85, pace: 1.01, wind: 0.9, legs: 1.16 },
];

export function newBrain(id: number, difficulty: Difficulty, seed: number): Brain {
  const rnd = mulberry32(seed * 977 + id * 131 + 7);
  const l = LEVEL[difficulty];
  return {
    ease: 0,
    waits: 1,
    skill: l.skill + (rnd() - 0.5) * 0.11,
    // no two riders are the same: the field spreads out by a few percent
    pace: l.pace * (1 + (rnd() - 0.5) * 0.05),
    // (three percent more than they were set by: that is what the slipstream saves them in a race, and they are to stay as fast as they were)
    wind: 1.03 * l.wind * (1 + (rnd() - 0.5) * 0.2),
    legs: l.legs,
    aggression: clamp01(l.aggr + (rnd() - 0.5) * 0.4),
    lane: (rnd() - 0.5) * 1.1,
    laneNow: 0,
    seed: Math.floor(rnd() * 1e6),
    // (some always hang on somebody's wheel, some never do)
    draft: clamp01(0.25 + 0.4 * l.skill + 0.35 * (hash2(seed, id, 5) - 0.5)),
    rnd,
    choice: {},
    hopT: -1,
    trickPlan: 0,
    attackT: 1 + rnd() * 2,
    boostT: 0,
    mistakeT: 4 + rnd() * 9,
    mistake: 0,
  };
}

const AIR_TRICKS = [Trick.NO_HANDER, Trick.ONE_HANDER, Trick.NO_FOOTER, Trick.CAN_CAN, Trick.NAC_NAC, Trick.TABLETOP, Trick.X_UP];

const POSE = newPose();
export function think(b: Brain, r: Rider, g: Ground, others: Rider[], dt: number, raceT: number, fighting: boolean, poses: HazardPose[] = [], smashed: number[] = []) {
  const s = r.s;
  const inp = r.in;
  inp.attackL = inp.attackR = false;
  inp.reset = false;
  if (s.mode === RiderMode.CRASH) {
    inp.hop = b.rnd() < 0.05 * b.skill;
    return;
  }
  const w = g.w;
  const L = w.lines[r.t.line];
  const v = Math.max(1, s.speed);

  // ---- choose a line at every fork
  let line = L;
  let sHere = r.t.s;
  /** a shortcut that is coming up and will be taken: what lies behind its fork is its own bend, not the main trail's */
  let soon: typeof L | null = null;
  if (r.t.line === 0) {
    for (const A of w.lines) {
      // (counted on the main trail for some metres after the fork: whoever has decided does not turn back)
      if (A.id === 0 || sHere < A.from - 45 || sHere > A.from + 34) continue;
      if (b.choice[A.id] === undefined) b.choice[A.id] = b.rnd() < A.appeal * (0.55 + 0.6 * b.aggression);
      if (b.choice[A.id] && sHere > A.from - 2) {
        line = A;
        sHere = clamp(r.t.s - A.from, 0, A.length);
      } else if (b.choice[A.id]) soon = A;
    }
  }

  // ---- aim at a point down the trail
  // out of the gate everybody rides straight and looks far ahead; the elbows come a moment later
  const settled = smoothstep(0.7, 4.2, raceT);
  const look = Math.max(clamp(5 + v * 0.62, 6, 24), 24 * (1 - settled));
  let sa = sHere + look;
  let tgt = line;
  if (line.id !== 0 && sa > line.length) {
    sa = line.to + (sa - line.length);
    tgt = w.lines[0];
  } else if (soon && sa > soon.from) {
    sa -= soon.from;
    tgt = soon;
  }
  const k1 = sampleAt(tgt, tgt.curv, sa);
  const kNear = sampleAt(line, line.curv, sHere + 6);
  const hw = sampleAt(tgt, tgt.w, sa) / 2;
  // racing line: towards the inside of what is coming, plus a personal lane and slow wandering
  const inside = clamp(k1 * 26, -1, 1) * 0.55;
  b.mistakeT -= dt;
  if (b.mistakeT < 0) {
    b.mistakeT = 5 + b.rnd() * 12;
    b.mistake = (b.rnd() - 0.5) * 2 * Math.max(0, 1.05 - b.skill);
  }
  b.mistake *= 1 - dt * 0.5;
  let lane = inside + b.lane * 0.42 * (1 - Math.abs(inside)) + 0.16 * noise2(raceT * 0.23, b.seed) + b.mistake;

  // pickups worth a small detour
  for (const p of w.pickups) {
    const dx = p.x - s.x;
    const dz = p.z - s.z;
    const f = dx * Math.sin(s.yaw) + dz * Math.cos(s.yaw);
    if (f > 4 && f < 34) {
      const lat = dx * Math.cos(s.yaw) - dz * Math.sin(s.yaw);
      if (Math.abs(lat) < 6 && hash2(b.seed, Math.round(p.z)) < 0.45) {
        lane = clamp((r.t.d + lat) / hw, -0.85, 0.85);
      }
    }
  }

  // ---- other riders: sit in their lee, go round them, or go at them
  let side = 0;
  let strike = 0;
  let tow = 0;
  let towLane = 0;
  for (const o of others) {
    if (o === r || o.s.mode === RiderMode.CRASH) continue;
    const dx = o.s.x - s.x;
    const dz = o.s.z - s.z;
    if (dx * dx + dz * dz > 400) continue;
    const f = dx * Math.sin(s.yaw) + dz * Math.cos(s.yaw);
    const lat = dx * Math.cos(s.yaw) - dz * Math.sin(s.yaw);
    // somebody as fast as oneself is worth staying behind, on straight ground; whoever is slower is in the way
    const gain = v - o.s.speed;
    const behind = f > 2.6 && f < 14 && Math.abs(lat) < 3 && gain < 1.6 && o.s.speed > 9 && Math.abs(k1) < 0.02 && settled === 1;
    if (behind) {
      const q = (1 - Math.abs(lat) / 3) * smoothstep(14, 8, f) * b.draft;
      if (q > tow) {
        tow = q;
        towLane = clamp((o.t.line === r.t.line ? o.t.d : r.t.d + lat) / (hw * 0.8), -0.82, 0.82);
      }
    } else if (f > 0.4 && f < 3 + gain * 1.6 + 4 && Math.abs(lat) < 1.3) side += lat > 0 ? -1 : 1;
    if (fighting && Math.abs(f) < 2.4 && Math.abs(lat) < 4 && Math.abs(lat) > 0.3 && r.grace <= 0 && o.grace <= 0) {
      if (b.aggression > 0.35 && s.mode === RiderMode.RIDE) side += (lat > 0 ? 0.5 : -0.5) * b.aggression;
      if (Math.abs(f) < 1.15 && Math.abs(lat) < 1.75) strike = lat > 0 ? -1 : 1;
    }
    if (fighting && s.weapon === Weapon.BOTTLE && s.ammo > 0 && f > 5 && f < 20 && Math.abs(lat) < 2.4) strike = lat > 0 ? -1 : 1;
  }
  lane = lerp(lane, towLane, tow);
  // moving things: where will they be when I get there?
  for (let k = 0; k < poses.length; k++) {
    const h = w.hazards[k];
    if (h.kind === 'gust' || smashed[k] >= 0) continue;
    const dS = h.s - s.progress;
    if (dS < -h.a - 4 || dS > 42) continue;
    const eta = clamp(dS / v, 0, 2.4);
    const p = h.kind === 'smash' ? poses[k] : hazardPose(h, raceT + eta, POSE);
    if (!p.on) continue;
    const dx = p.x - s.x;
    const dz = p.z - s.z;
    const f = dx * Math.sin(s.yaw) + dz * Math.cos(s.yaw);
    if (f < -1 || f > 40) continue;
    const lat = r.t.d + dx * Math.cos(s.yaw) - dz * Math.sin(s.yaw);
    const mine = lane * hw * 0.8;
    const need = h.r + 1.15;
    if (Math.abs(lat - mine) < need && hash2(b.seed, k) < 0.55 + 0.45 * b.skill) {
      // pass behind something that crosses, on the wider side of something that stands
      const go = h.kind === 'smash' ? (lat > 0 ? -1 : 1) : lat > mine ? -1 : 1;
      lane = clamp((lat + go * need) / (hw * 0.8), -0.95, 0.95);
    }
  }
  lane = clamp(lane + clamp(side, -1, 1) * 0.6, -0.82, 0.82);
  // stay on narrow decks
  for (const d of w.decks) {
    const p = d.pts[0];
    if (d.hw > 1.2 && Math.abs(p.x - s.x) < 30 && Math.abs(p.z - s.z) < 60) lane *= 0.55;
  }
  if (settled < 1 && r.t.line === 0) {
    const own = clamp(r.t.d / (hw * 0.8), -1, 1);
    lane = lerp(own, lane, settled);
    if (raceT < 0.12) b.laneNow = own;
  }
  b.laneNow += (lane - b.laneNow) * damp(0.35, dt);
  const p = g.point(tgt.id, sa, b.laneNow * hw * 0.8, { x: 0, y: 0, z: 0, yaw: 0 });
  let yawT = Math.atan2(p.x - s.x, p.z - s.z);
  // trees between here and there: bend round the nearest one
  const fx = Math.sin(s.yaw);
  const fz = Math.cos(s.yaw);
  let push = 0;
  for (let q = 3; q < Math.min(15, v * 0.8 + 4); q += 4) {
    g.eachSolid(s.x + fx * q, s.z + fz * q, (o) => {
      const dx = o.x - s.x;
      const dz = o.z - s.z;
      const f = dx * fx + dz * fz;
      const lat = dx * fz - dz * fx;
      const need = o.r + 0.75;
      if (f > 0.5 && f < 16 && Math.abs(lat) < need) push += ((lat > 0 ? -1 : 1) * (need - Math.abs(lat))) / Math.max(2, f);
    });
  }
  yawT += clamp(push * 1.5, -0.6, 0.6);
  const err = wrapAngle(yawT - s.yaw);
  // feed-forward the corner, correct the rest
  const ff = kNear * v * v / (9.81 * 1.25);
  inp.steer = clamp(-(ff * 0.55 + err * (2.1 + 7 / v) - s.yawRate * 0.1), -1, 1);

  // ---- speed: never faster than what the next corners allow
  let limit = 99;
  // nobody can brake in the air: metres that will be flown over before a corner do not count as braking distance
  let lipAt = 1e9;
  for (const q of line.shapes) if (q.k !== 'rollers' && q.k !== 'creek' && q.s0 + q.up > sHere - 1) lipAt = Math.min(lipAt, q.s0 + q.up - sHere);
  const flown = s.mode === RiderMode.AIR ? Math.max(0, r.tLand) * v : v * 2.25;
  const starts = s.mode === RiderMode.AIR ? 0 : lipAt;
  for (let d = 0; d < 9 + v * 2.1 + (starts < 60 ? flown : 0); d += 6) {
    let q = sHere + d;
    let M = line;
    if (q > M.length && M.id !== 0) {
      q = M.to + (q - M.length);
      M = w.lines[0];
    } else if (soon && q > soon.from) {
      q = Math.min(q - soon.from, soon.length - 1);
      M = soon;
    }
    const c = Math.abs(sampleAt(M, M.curv, q));
    if (c < 0.004) continue;
    const berm = sampleAt(M, M.berm, q) * clamp(c * 30, 0, 1);
    // shortcuts have tight bends: on snow the tyres hold less than on dirt, and the brakes, going downhill, less still
    const hold = M.id === 0 ? 1 : Math.min(1, SURF_GRIP[M.surf[Math.round(q / DS)]]);
    const vc = Math.sqrt((hold * (8.6 + 12.5 * berm)) / c) * b.pace * (1 - (b.ease > 0 ? 0.13 : 0.05) * b.ease);
    const room = d > starts ? Math.min(starts, d) + Math.max(0, d - starts - flown) : d;
    limit = Math.min(limit, Math.sqrt(vc * vc + 2 * 5 * hold * hold * Math.max(0, room - 3)));
  }
  // off the trail, or pointing somewhere else: slow down first, then steer back
  const out = Math.abs(r.t.d) - sampleAt(L, L.w, r.t.s) / 2;
  if (out > 0.4) limit = Math.min(limit, lerp(17, 8.5, clamp01(out / 5)));
  const astray = Math.abs(wrapAngle(yawT - Math.atan2(s.vx, s.vz)));
  if (astray > 0.22) limit = Math.min(limit, lerp(26, 9, clamp01((astray - 0.22) / 0.6)));
  const over = v - limit;
  inp.brake = over > 0.6 ? clamp01(over * 0.28) : 0;
  inp.throttle = over < -0.3 ? 1 : 0;
  inp.drift = Math.abs(err) > 0.5 && v > 9 && s.mode === RiderMode.RIDE ? 0.7 : 0;
  inp.lean = s.mode === RiderMode.RIDE && v > 16 && Math.abs(k1) < 0.01 ? 0.7 : 0;

  // a hole in the ground is no place to be slow
  let leap = false;
  for (const q of line.shapes) if (q.k === 'gap' && q.s0 + q.up - sHere > -2 && q.s0 - sHere < 80) leap = true;
  const wind = b.wind * (1 + (b.ease > 0 ? 0.75 : 0.22) * b.ease);
  r.wind = leap ? Math.min(1, wind) : wind;

  // ---- jumps: load on the way up, release at the lip, trick if there is time
  let lip = 1e9;
  let jump: (typeof line.shapes)[number] | null = null;
  for (const q of line.shapes) {
    if (q.k !== 'table' && q.k !== 'gap' && q.k !== 'kick') continue;
    const d = q.s0 + q.up - sHere;
    if (d > -0.6 && d < lip) {
      lip = d;
      jump = q;
    }
  }
  if (jump && s.mode === RiderMode.RIDE) {
    const t = lip / v;
    inp.hop = t < 0.5 && t > 0.035;
  } else if (s.mode === RiderMode.RIDE) {
    // small hops over logs
    inp.hop = false;
    for (const q of line.feats) if (q.f.k === 'log' && q.s - sHere > 0 && q.s - sHere < v * 0.42 && q.s - sHere > v * 0.13) inp.hop = true;
  }
  if (s.mode === RiderMode.AIR) {
    inp.hop = false;
    if (b.trickPlan === 0) {
      // decide once per jump, from the air there really is
      const air = r.tLand;
      b.trickPlan = -1;
      if (b.rnd() < 0.2 + 0.6 * b.skill * b.aggression) {
        const big = air > 1.75 && b.rnd() < 0.5;
        if (big) b.trickPlan = b.rnd() < 0.7 ? Trick.BACKFLIP : Trick.SPIN_360;
        else if (air > 1.55 && b.rnd() < 0.45) b.trickPlan = b.rnd() < 0.5 ? Trick.SUPERMAN : Trick.TAILWHIP;
        else if (air > 0.95) b.trickPlan = AIR_TRICKS[Math.floor(b.rnd() * AIR_TRICKS.length)];
      }
    }
    const p = b.trickPlan;
    if (p === Trick.BACKFLIP || p === Trick.SPIN_360) inp.trick = s.airTime < 1.3 && r.tLand > 0.35 ? p : 0;
    else if (p === Trick.TAILWHIP) inp.trick = r.tLand > 1.15 ? p : 0;
    else inp.trick = p > 0 && r.tLand > 0.55 ? p : 0;
  } else {
    inp.trick = 0;
    b.trickPlan = 0;
  }

  // ---- sprint on straights when there is energy
  b.boostT -= dt;
  const straight = Math.abs(k1) < 0.012 && Math.abs(kNear) < 0.012 && limit > v + 5;
  if (s.boost > 0.55 + 0.3 * b.rnd() && straight && s.mode === RiderMode.RIDE) b.boostT = 1.2 + b.rnd() * 1.4;
  if (leap && b.boostT <= 0 && s.boost > 0.1) b.boostT = 1.5;
  inp.boost = b.boostT > 0 && limit > v + 2.5 && s.mode === RiderMode.RIDE;

  // ---- fight
  b.attackT -= dt;
  if (strike !== 0 && b.attackT <= 0 && raceT > 3) {
    if (b.rnd() < b.aggression * 5 * dt + 0.01) {
      if (strike > 0) inp.attackR = true;
      else inp.attackL = true;
      b.attackT = lerp(3.4, 1.1, b.aggression) * (0.7 + 0.6 * b.rnd());
    }
  }
  void smoothstep;
  void DS;
}
