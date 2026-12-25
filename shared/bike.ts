/**
 * The bike. Vertical and pitch motion are real physics (a rigid body on two damped wheels rolling over the actual ground);
 * balance is not: riders never topple for no reason, they lean, slide, wobble when hit, and crash when they earn it.
 */
import { chainGain, dropFlow, FLOW, type Flow, newFlow, stepFlow } from './flow.ts';
import type { Ground, TrailPos } from './ground.ts';
import { DS, HOP_AT_LIP } from './line.ts';
import { clamp, clamp01, damp, lerp, moveTowards, smoothstep, wrapAngle } from './math.ts';
import { emptyInput, type BikeInput, type BikeState, type CrashCause, type GameEvent, type LandQuality, newBikeState, RiderMode, Surf, Trick, Weapon } from './types.ts';

export const DT = 1 / 120;
export const GRAV = 9.81;
export const WHEEL_R = 0.37;
export const HALF_BASE = 0.63;
export const TRAVEL = 0.2;

export const TUNE = {
  mass: 92,
  inertia: 27,
  com: 0.92,
  k: 9000,
  cComp: 640,
  cReb: 1180,
  kStop: 70000,
  drag: 0.3,
  dragTuck: 0.235,
  pedalForce: 285,
  pedalPower: 1250,
  pedalFadeFrom: 13,
  pedalFadeTo: 21,
  boostForce: 560,
  boostFadeFrom: 26,
  boostFadeTo: 34,
  boostDrain: 0.21,
  brake: 7.6,
  hopMin: 1.7,
  hopMax: 4.5,
  hopCharge: 0.42,
  airSteer: 2.6,
  crashTime: 2.1,
};

/** grip, rolling resistance, sound/particle character */
export const SURF_GRIP = [1.02, 1.05, 0.84, 1.0, 0.84, 0.7, 0.95, 1.1, 0.7, 0.8, 0.55];
export const SURF_ROLL = [0.024, 0.032, 0.062, 0.026, 0.036, 0.085, 0.02, 0.014, 0.14, 0.07, 0.07];

/** One rider with everything the simulation needs to remember about them. */
export interface Rider {
  s: BikeState;
  in: BikeInput;
  /** previous step's buttons, for edges */
  wasHop: boolean;
  wasAL: boolean;
  wasAR: boolean;
  t: TrailPos;
  /** 0..1 help with staying level in the air and pointing down the trail */
  assist: number;
  load: number;
  pre: number;
  sinceGround: number;
  takeoffPitch: number;
  takeoffYaw: number;
  peakY: number;
  takeoffV: number;
  /** air rotation in progress: +1 back/left, -1 front/right, 0 none */
  flipDir: number;
  spinDir: number;
  flipRate: number;
  tLand: number;
  landPitch: number;
  probe: number;
  /** the landing help may lift this rider over a gap: people only, rivals know when to hop */
  helped: boolean;
  /** flying over a gap: where its far side begins on the line; 0 = not looked yet, -1 = no gap, or out of reach */
  over: number;
  grace: number;
  quickMount: number;
  safeS: number;
  safeLine: number;
  crashFor: number;
  stuck: number;
  /** where the rider last got anywhere, and how long ago that was */
  markX: number;
  markZ: number;
  markT: number;
  lastHit: number;
  attackCool: number;
  /** who touched this rider last, credited with the crash if one follows */
  blame: number;
  blameT: number;
  air: { id: number; name: string; pts: number }[];
  poseHold: number;
  poseDone: boolean;
  used: Record<number, number>;
  combo: number;
  comboT: number;
  flow: Flow;
  /** slope of the ground under the wheels, along the bike */
  groundPitch: number;
  stats: { crashes: number; knockdowns: number; topSpeed: number; bigAir: number; bestTrick: string; bestPts: number };
  /** multiplies pedal and boost, for computer riders and catch-up */
  power: number;
  /** how hard the air holds this rider back; 1 = like everybody, more = slower (how easy rivals are made easy) */
  wind: number;
  /** bike set-up, see TYRES and SUSPENSION */
  tyres: 0 | 1 | 2;
  suspension: 0 | 1 | 2;
}
/** how each tyre changes the grip and drag of soft (loam, grass, mud, snow, sand) and firm ground */
const TYRE = [
  { soft: 1.09, firm: 0.985, roll: 1.14 },
  { soft: 1, firm: 1, roll: 1 },
  { soft: 0.91, firm: 1.0, roll: 0.82 },
];
const SPRING = [
  { land: 1.12, hop: 0.92, k: 0.86 },
  { land: 1, hop: 1, k: 1 },
  { land: 0.9, hop: 1.1, k: 1.18 },
];
const isSoft = (s: number) => s === Surf.LOAM || s === Surf.GRASS || s === Surf.MUD || s === Surf.SAND || s === Surf.SNOW || s === Surf.GRAVEL;

export function newRider(id: number, g: Ground): Rider {
  return {
    s: newBikeState(id),
    in: emptyInput(),
    wasHop: false, wasAL: false, wasAR: false,
    t: g.newTrailPos(),
    assist: 0.7,
    load: TUNE.mass * GRAV,
    pre: 0,
    sinceGround: 0,
    takeoffPitch: 0, takeoffYaw: 0, peakY: 0, takeoffV: 0,
    flipDir: 0, spinDir: 0, flipRate: 0,
    tLand: 0, landPitch: 0, probe: 0,
    helped: false, over: 0,
    grace: 0, quickMount: 0,
    safeS: 6, safeLine: 0,
    crashFor: TUNE.crashTime,
    stuck: 0,
    markX: 0,
    markZ: 0,
    markT: 0,
    lastHit: 9,
    attackCool: 0,
    blame: -1, blameT: 0,
    air: [], poseHold: 0, poseDone: false, used: {}, combo: 0, comboT: 0,
    flow: newFlow(), groundPitch: 0,
    stats: { crashes: 0, knockdowns: 0, topSpeed: 0, bigAir: 0, bestTrick: '', bestPts: 0 },
    power: 1,
    wind: 1,
    tyres: 1,
    suspension: 1,
  };
}

/** Stand a rider on the ground at a place, facing a direction. */
export function placeRider(r: Rider, g: Ground, x: number, z: number, yaw: number, speed = 0) {
  const s = r.s;
  g.locate(x, z, r.t);
  s.x = x;
  s.z = z;
  s.yaw = yaw;
  const hF = g.height(x + Math.sin(yaw) * HALF_BASE, z + Math.cos(yaw) * HALF_BASE, 1e9);
  const hR = g.height(x - Math.sin(yaw) * HALF_BASE, z - Math.cos(yaw) * HALF_BASE, 1e9);
  s.pitch = Math.atan2(hF - hR, 2 * HALF_BASE);
  s.y = (hF + hR) / 2 - 0.045;
  s.roll = 0;
  s.vx = Math.sin(yaw) * Math.cos(s.pitch) * speed;
  s.vy = Math.sin(s.pitch) * speed;
  s.vz = Math.cos(yaw) * Math.cos(s.pitch) * speed;
  s.yawRate = s.pitchRate = s.rollRate = 0;
  s.airTime = 0;
  s.trick = 0;
  s.trickT = 0;
  s.flipAcc = s.spinAcc = 0;
  s.attackT = -1;
  s.attackSide = 0;
  s.crashT = 0;
  s.balance = 1;
  s.onF = s.onR = true;
  r.flipDir = r.spinDir = 0;
  r.air.length = 0;
  r.poseHold = 0;
  r.poseDone = false;
  r.pre = 0;
  r.sinceGround = 0;
  r.load = TUNE.mass * GRAV;
  r.stuck = 0;
  r.markT = 0;
  dropFlow(r);
  r.safeS = r.t.s;
  r.safeLine = r.t.line;
  s.progress = r.t.progress;
  s.lateral = r.t.d;
  s.line = r.t.line;
  setQuat(s);
}

export function setQuat(s: BikeState) {
  const a = s.yaw * 0.5;
  const b = -s.pitch * 0.5;
  const c = s.roll * 0.5;
  const sa = Math.sin(a), ca = Math.cos(a), sb = Math.sin(b), cb = Math.cos(b), sc = Math.sin(c), cc = Math.cos(c);
  // qy * qx * qz
  const x1 = ca * sb, y1 = sa * cb, z1 = -sa * sb, w1 = ca * cb;
  s.qx = x1 * cc + y1 * sc;
  s.qy = y1 * cc - x1 * sc;
  s.qz = z1 * cc + w1 * sc;
  s.qw = w1 * cc - z1 * sc;
}

const N3 = { x: 0, y: 1, z: 0 };
const W = {
  H: [0, 0],
  mf: [0, 0],
  ml: [0, 0],
  hit: [0, 0],
};
const OFF = [-0.26, -0.13, 0, 0.13, 0.26, 0.39];
const ARC = OFF.slice(0, 5).map((o) => Math.sqrt(WHEEL_R * WHEEL_R - o * o));
const hs = [0, 0, 0, 0, 0, 0];

/** Where a rolling wheel's axle would sit here, and the slope it is rolling along. */
function wheel(g: Ground, k: number, ax: number, ay: number, az: number, sy: number, cy: number) {
  let hit = 0;
  for (let j = 0; j < 6; j++) {
    hs[j] = g.height(ax + sy * OFF[j], az + cy * OFF[j], ay);
    if (g.hit > hit) hit = g.hit;
  }
  let a = -1e9;
  let b = -1e9;
  for (let j = 0; j < 5; j++) {
    const p = hs[j] + ARC[j];
    const q = hs[j + 1] + ARC[j];
    if (p > a) a = p;
    if (q > b) b = q;
  }
  W.H[k] = a;
  W.mf[k] = clamp((b - a) / 0.13, -1.7, 1.25);
  W.hit[k] = hit;
  if (hit === 3) {
    W.ml[k] = 0;
  } else {
    g.normal(ax, az, N3);
    // slope towards the rider's left
    W.ml[k] = clamp(-(N3.x * cy - N3.z * sy) / N3.y, -2.2, 2.2);
  }
}

const POSE: Record<number, { name: string; pts: number; in: number; out: number; spin?: number }> = {
  [Trick.NO_HANDER]: { name: 'No Hander', pts: 220, in: 0.2, out: 0.16 },
  [Trick.ONE_HANDER]: { name: 'One Hander', pts: 120, in: 0.15, out: 0.13 },
  [Trick.NO_FOOTER]: { name: 'No Footer', pts: 160, in: 0.17, out: 0.15 },
  [Trick.CAN_CAN]: { name: 'Can Can', pts: 240, in: 0.21, out: 0.18 },
  [Trick.NAC_NAC]: { name: 'Nac Nac', pts: 260, in: 0.22, out: 0.19 },
  [Trick.SUPERMAN]: { name: 'Superman', pts: 420, in: 0.3, out: 0.26 },
  [Trick.TABLETOP]: { name: 'Tabletop', pts: 200, in: 0.2, out: 0.17 },
  [Trick.X_UP]: { name: 'X Up', pts: 170, in: 0.17, out: 0.15 },
  [Trick.BARSPIN]: { name: 'Bar Spin', pts: 380, in: 0.62, out: 0.1, spin: 1 },
  [Trick.TAILWHIP]: { name: 'Tail Whip', pts: 520, in: 0.8, out: 0.1, spin: 1 },
};
export const isPose = (t: number) => t >= 1 && t <= 10;
export const isSpinPose = (t: number) => t === Trick.BARSPIN || t === Trick.TAILWHIP;

export type Emit = (e: GameEvent) => void;

export function crash(r: Rider, impact: number, cause: CrashCause, emit: Emit) {
  const s = r.s;
  if (s.mode === RiderMode.CRASH || s.mode === RiderMode.FINISHED || r.grace > 0) return;
  s.mode = RiderMode.CRASH;
  s.crashT = 0;
  s.crashSeed = (Math.abs(Math.sin(s.x * 12.9898 + s.z * 78.233)) * 43758.5453) % 1;
  s.trick = 0;
  s.attackT = -1;
  s.boosting = false;
  r.crashFor = r.quickMount > 0 ? 0.7 : TUNE.crashTime;
  if (r.quickMount > 0) r.quickMount--;
  r.air.length = 0;
  r.combo = r.comboT = 0;
  dropFlow(r);
  if (cause !== 'reset') {
    r.stats.crashes++;
    if (s.weapon > Weapon.FIST) {
      s.weapon = (s.weapon - 1) as Weapon;
      s.ammo = 0;
    }
  }
  emit({ t: 'crash', id: s.id, impact, cause, by: r.blameT > 0 ? r.blame : -1 });
}

/** Put a crashed or lost rider back on the trail, rolling. */
export function respawn(r: Rider, g: Ground, emit: Emit) {
  const line = r.safeLine;
  const L = g.w.lines[line];
  let back = clamp(r.safeS - 3, 2, L.length - 2);
  // whoever ends up in a chasm goes on from its far side: a missed jump costs time, it does not trap anybody. Behind the crest,
  // not on the climb before it: from there a moment's hesitation rolls him back into the hole
  for (const q of L.feats)
    if (q.f.k === 'chasm') {
      const reach = q.f.w / 2 + q.f.depth * 0.55 + 3;
      if (back > q.s - reach - 16 && back < q.s + reach + 14) back = q.s + reach + 14;
    }
  const p = g.point(line, back, 0, { x: 0, y: 0, z: 0, yaw: 0 });
  placeRider(r, g, p.x, p.z, p.yaw, 6.5);
  // placing searches the whole course; near a fork that may pick the other line, so put the known one back
  r.t.line = line;
  r.t.i = clamp(Math.round(back / DS), 0, L.n - 1);
  g.track(p.x, p.z, r.t);
  r.safeLine = r.t.line;
  r.safeS = r.t.s;
  r.s.mode = RiderMode.RIDE;
  r.grace = 1.6;
  r.blameT = 0;
  emit({ t: 'respawn', id: r.s.id });
}

export function stepRider(r: Rider, g: Ground, dt: number, emit: Emit) {
  const s = r.s;
  const T = TUNE;
  if (r.grace > 0) r.grace -= dt;
  if (r.attackCool > 0) r.attackCool -= dt;
  if (r.blameT > 0) r.blameT -= dt;
  r.lastHit += dt;
  // (a chain waits for whoever sits in somebody's slipstream: he is up to something)
  if (r.comboT > 0 && (r.comboT -= dt * (1 - s.lee)) <= 0) r.combo = r.comboT = 0;

  if (s.mode === RiderMode.CRASH) {
    stepCrash(r, g, dt, emit);
    return;
  }
  const inp = r.in;
  const frozen = s.mode === RiderMode.WAIT;
  const done = s.mode === RiderMode.FINISHED;
  const throttle = frozen ? 0 : done ? 0 : clamp01(inp.throttle);
  const brake = frozen ? 1 : done ? 0.45 : clamp01(inp.brake);
  const steerIn = frozen ? 0 : clamp(inp.steer, -1, 1);
  const lean = frozen || done ? 0 : clamp(inp.lean, -1, 1);
  const drift = frozen || done ? 0 : clamp01(inp.drift);
  const hop = !frozen && !done && inp.hop;

  if (inp.reset && !frozen && !done && s.mode === RiderMode.RIDE && r.grace <= 0) {
    crash(r, 0, 'reset', emit);
    r.crashFor = 0.5;
    return;
  }

  let sy = Math.sin(s.yaw);
  let cy = Math.cos(s.yaw);
  const sp = Math.sin(s.pitch);
  const cp = Math.cos(s.pitch);
  const fx = sy * cp, fy = sp, fz = cy * cp;
  const ux = -sy * sp, uy = cp, uz = -cy * sp;
  let cx = s.x + ux * T.com;
  let cyy = s.y + uy * T.com;
  let cz = s.z + uz * T.com;

  // ---- wheels on the ground
  let load = 0;
  let nx = 0, ny = 0, nz = 0;
  let Fx = 0, Fy = 0, Fz = 0, torque = 0;
  const comp = [0, 0];
  const b = WHEEL_R - T.com;
  let slopeF = 0;
  let slopeL = 0;
  let hitLog = 0;
  /** what the rear wheel does to the pitch: it pushes the nose down */
  let rearT = 0;
  const lying = cp > 0.15;
  for (let k = 0; k < 2; k++) {
    const a = k === 0 ? HALF_BASE : -HALF_BASE;
    const ax = s.x + fx * a + ux * WHEEL_R;
    const ay = s.y + fy * a + uy * WHEEL_R;
    const az = s.z + fz * a + uz * WHEEL_R;
    wheel(g, k, ax, ay, az, sy, cy);
    const mf = W.mf[k];
    const ml = W.ml[k];
    const il = 1 / Math.sqrt(1 + mf * mf + ml * ml);
    // left is (cy, 0, -sy)
    const wx = (-sy * mf - cy * ml) * il;
    const wy = il;
    const wz = (-cy * mf + sy * ml) * il;
    const un = Math.max(0.35, ux * wx + uy * wy + uz * wz);
    let c = lying ? ((W.H[k] - ay) * wy) / un : W.H[k] - ay;
    if (c > 0) {
      const vax = s.vx + s.pitchRate * (a * ux - b * fx);
      const vay = s.vy + s.pitchRate * (a * uy - b * fy);
      const vaz = s.vz + s.pitchRate * (a * uz - b * fz);
      const rate = -(vax * wx + vay * wy + vaz * wz) / un;
      let F = T.k * SPRING[r.suspension].k * c + (rate > 0 ? T.cComp : T.cReb) * rate;
      if (c > TRAVEL) F += T.kStop * (c - TRAVEL) + (rate > 0 ? 1500 * rate : 0);
      F = clamp(F, 0, 16000);
      Fx += wx * F;
      Fy += wy * F;
      Fz += wz * F;
      const tq = a * F * (ux * wx + uy * wy + uz * wz) - b * F * (fx * wx + fy * wy + fz * wz) * 0.5;
      torque += tq;
      if (k === 1) rearT = tq;
      load += F;
      nx += wx * F;
      ny += wy * F;
      nz += wz * F;
      slopeF += mf * F;
      slopeL += ml * F;
      if (W.hit[k] === 2 && mf > 0.55) hitLog = Math.max(hitLog, mf);
    } else c = 0;
    comp[k] = c;
  }
  const onF = comp[0] > 0;
  const onR = comp[1] > 0;
  const ground = onF || onR;
  if (ground && load > 0) {
    const l = 1 / Math.max(1e-6, Math.sqrt(nx * nx + ny * ny + nz * nz));
    nx *= l;
    ny *= l;
    nz *= l;
    slopeF /= load;
    slopeL /= load;
  } else {
    nx = 0;
    ny = 1;
    nz = 0;
  }
  const groundPitch = Math.atan(slopeF);
  if (load > 0) r.groundPitch = groundPitch;

  // ---- landing and taking off
  const wasAir = s.mode === RiderMode.AIR;
  if (ground) {
    if (wasAir || r.sinceGround > 0.16) {
      if (r.sinceGround > 0.16) land(r, nx, ny, nz, groundPitch, slopeL, emit);
      if ((s.mode as RiderMode) === RiderMode.CRASH) return;
      if (s.mode === RiderMode.AIR) s.mode = RiderMode.RIDE;
      s.flipAcc = s.spinAcc = 0;
      r.flipDir = r.spinDir = 0;
      s.airTime = 0;
      r.over = 0;
    }
    r.sinceGround = 0;
    r.takeoffPitch = s.pitch;
    r.takeoffYaw = s.yaw;
    r.peakY = s.y;
  } else {
    r.sinceGround += dt;
    if (r.sinceGround > 0.1 && s.mode === RiderMode.RIDE) {
      s.mode = RiderMode.AIR;
      s.airTime = r.sinceGround;
      r.takeoffV = Math.hypot(s.vx, s.vz);
      r.probe = 0;
      emit({ t: 'takeoff', id: s.id, speed: r.takeoffV });
    }
    if (s.mode === RiderMode.AIR) s.airTime += dt;
    if (s.y > r.peakY) r.peakY = s.y;
    s.airDrop = r.peakY - s.y;
  }
  r.load += (load - r.load) * damp(0.05, dt);

  // ---- surface under the tyres
  g.track(s.x, s.z, r.t);
  s.progress = r.t.progress;
  s.lateral = r.t.d;
  s.line = r.t.line;
  if (ground) s.surface = W.hit[1] === 3 || W.hit[0] === 3 ? Surf.WOOD : g.surface(s.x, s.z, r.t);
  const ty = TYRE[r.tyres];
  const grip = SURF_GRIP[s.surface] * (isSoft(s.surface) ? ty.soft : ty.firm);

  // ---- frame in the ground plane
  let ftx = sy, fty = 0, ftz = cy;
  {
    const q = nx * sy + nz * cy;
    ftx -= nx * q;
    fty -= ny * q;
    ftz -= nz * q;
    const l = 1 / Math.max(1e-6, Math.sqrt(ftx * ftx + fty * fty + ftz * ftz));
    ftx *= l;
    fty *= l;
    ftz *= l;
  }
  const ltx = ny * ftz - nz * fty;
  const lty = nz * ftx - nx * ftz;
  const ltz = nx * fty - ny * ftx;
  let vf = s.vx * ftx + s.vy * fty + s.vz * ftz;
  let vl = s.vx * ltx + s.vy * lty + s.vz * ltz;
  const spd = Math.sqrt(s.vx * s.vx + s.vy * s.vy + s.vz * s.vz);
  const wob = 1 - s.balance;

  // ---- pedalling, sprinting, braking
  const wantsBoost = !frozen && !done && inp.boost && s.boost > (s.boosting ? 0.001 : 0.06);
  if (wantsBoost !== s.boosting) {
    s.boosting = wantsBoost;
    emit({ t: 'boost', id: s.id, on: wantsBoost });
  }
  if (s.boosting) s.boost = Math.max(0, s.boost - T.boostDrain * dt);
  else if (!done) s.boost = Math.min(1, s.boost + 0.011 * dt);
  let drive = 0;
  if (ground) {
    const p = s.boosting ? 1 : throttle;
    if (onR) {
      drive += Math.min(T.pedalForce, T.pedalPower / Math.max(2, vf)) * p * (1 - smoothstep(T.pedalFadeFrom, T.pedalFadeTo, vf));
      if (s.boosting) drive += T.boostForce * (1 - smoothstep(T.boostFadeFrom, T.boostFadeTo, vf));
      drive *= r.power;
    }
    const roll = SURF_ROLL[s.surface] * load * ty.roll;
    const brakeMax = Math.min(T.brake * T.mass, grip * 0.82 * load);
    const resist = roll + brake * brakeMax + drift * Math.min(2.6 * T.mass, 0.3 * load) * (vf > 2 ? 1 : 0.3);
    drive -= clamp((vf / dt) * T.mass, -resist, resist);
  } else if (s.boosting) {
    drive += T.boostForce * 0.22;
  }
  s.pedal += ((ground && (throttle > 0.05 || s.boosting) && vf < 24 ? Math.max(throttle, s.boosting ? 1 : 0) : 0) - s.pedal) * damp(0.09, dt);
  s.braking += (Math.max(brake, drift * 0.8) * (ground ? 1 : 0) - s.braking) * damp(0.05, dt);
  Fx += ftx * drive;
  Fy += fty * drive;
  Fz += ftz * drive;
  if (ground) torque += T.com * drive * 0.22;
  // what a berm gives on the way out: not all at once, that would feel like being hit from behind
  if (ground && r.flow.push > 0) {
    const a = Math.min(r.flow.push, 4.5 * dt);
    r.flow.push -= a;
    const F = (a / dt) * T.mass * (vf < 27 ? 1 : 0.3);
    Fx += ftx * F;
    Fy += fty * F;
    Fz += ftz * F;
  }

  const tuck = clamp01(lean) * (1 - throttle * 0.5);
  const dragK = lerp(T.drag, T.dragTuck, tuck) * r.wind * (1 - FLOW.leeDrag * s.lee);
  Fx -= dragK * spd * s.vx;
  Fy -= dragK * spd * s.vy;
  Fz -= dragK * spd * s.vz;

  // ---- steering
  const phiF = Math.atan(grip * 1.02);
  const bank = Math.atan(slopeL); // ground rising to the left favours right turns
  const limR = clamp(phiF + bank, 0.16, 1.16);
  const limL = clamp(phiF - bank, 0.16, 1.16);
  if (ground) {
    const wobble = wob > 0.05 ? Math.sin(s.progress * 1.9 + s.id * 2.1) * wob * 0.5 : 0;
    const st = clamp(steerIn * (1 - wob * 0.35) + wobble, -1, 1);
    // small inputs are gentle, full lock uses everything the ground gives
    const shaped = Math.sign(st) * Math.pow(Math.abs(st), 1.35);
    // (on the rear wheel there is no front tyre to steer with, only the hips)
    const target = (shaped > 0 ? shaped * limR : shaped * limL) * (1 - 0.45 * smoothstep(0.3, 0.7, r.flow.man));
    const tau = 0.085 + 0.0042 * Math.min(30, Math.abs(vf));
    s.rollRate = (target - s.roll) * (1 / tau);
    s.roll += (target - s.roll) * damp(tau, dt);
    const need = GRAV * Math.tan(clamp(s.roll, -1.2, 1.2));
    const v = Math.max(0.5, vf);
    let yr = -need / Math.max(3.2, v);
    const geo = 0.44 * v + 1.1 * (1 - clamp01(v / 3.5));
    yr = clamp(yr, -geo, geo);
    const slipA = Math.atan2(vl, Math.max(1.5, Math.abs(vf)));
    if (drift > 0.05 && vf > 4) {
      yr = yr * (1 + 0.75 * drift) - shaped * 0.95 * drift;
    }
    // turning further into a slide gets harder, turning out of it easier
    const into = Math.sign(yr) === Math.sign(-slipA) ? 0 : 1;
    void into;
    const same = yr * -slipA > 0 ? 1 : 0;
    if (same) yr *= 1 - clamp01((Math.abs(slipA) - 0.18) / 0.75) * 0.95;
    // point down the trail when hands are off the stick
    if (r.assist > 0 && vf > 5 && Math.abs(steerIn) < 0.3) {
      const L = g.w.lines[r.t.line];
      const j = Math.min(L.n - 1, r.t.i + Math.round(vf * 0.7));
      const da = wrapAngle(L.yaw[j] - s.yaw);
      if (Math.abs(da) < 0.55 && Math.abs(r.t.d) < r.t.hw + 1) yr += da * r.assist * 0.9 * (1 - Math.abs(steerIn) / 0.3);
    }
    s.yawRate += (yr - s.yawRate) * damp(0.045, dt);
    s.yaw += s.yawRate * dt;

    // tyres pull the bike's motion round to where it points, as hard as grip allows
    const latMu = grip * 1.12 * (1 - 0.52 * drift) * (1 - 0.35 * brake * (brake > 0.85 ? 1 : 0));
    const maxDv = ((latMu * Math.max(r.load, load * 0.6)) / T.mass) * dt;
    // re-read lateral speed against the new heading
    sy = Math.sin(s.yaw);
    cy = Math.cos(s.yaw);
    const q = nx * sy + nz * cy;
    ftx = sy - nx * q;
    fty = -ny * q;
    ftz = cy - nz * q;
    const l = 1 / Math.max(1e-6, Math.sqrt(ftx * ftx + fty * fty + ftz * ftz));
    ftx *= l;
    fty *= l;
    ftz *= l;
    const lx = ny * ftz - nz * fty;
    const ly = nz * ftx - nx * ftz;
    const lz = nx * fty - ny * ftx;
    vf = s.vx * ftx + s.vy * fty + s.vz * ftz;
    vl = s.vx * lx + s.vy * ly + s.vz * lz;
    const cut = clamp(vl, -maxDv, maxDv);
    s.vx -= lx * cut;
    s.vy -= ly * cut;
    s.vz -= lz * cut;
    // carving keeps most of the speed that sideways grip would otherwise eat
    const keep = (Math.abs(cut * vl) / Math.max(2, Math.abs(vf))) * 0.75;
    if (vf > 3) {
      s.vx += ftx * keep;
      s.vy += fty * keep;
      s.vz += ftz * keep;
    }
    const slide = Math.abs(vl) / (Math.abs(vf) * 0.5 + 3);
    const lock = brake > 0.9 && vf > 4 ? 0.55 : 0;
    s.slip += (clamp01(Math.max(slide * 1.3 - 0.06, lock, drift * clamp01(vf / 8) * 0.8)) - s.slip) * damp(0.06, dt);
    s.steer += (clamp(-steerIn * lerp(0.62, 0.1, clamp01(vf / 16)) + slipA * 0.75, -0.8, 0.8) - s.steer) * damp(0.06, dt);
  } else {
    s.slip += (0 - s.slip) * damp(0.08, dt);
    stepAir(r, g, steerIn, lean, dt);
  }

  // ---- manual: weight far back lifts the front wheel and holds it there. All of the weight is over the rear axle then, so what that
  // wheel does to the pitch is gone; a hand on the brake puts the front wheel down again
  if (ground && onR && lean < -0.72 && vf > 3.5 && !hop && brake < 0.5) {
    const rel = s.pitch - Math.atan(W.mf[1]);
    torque += (T.inertia * (34 * (0.27 - rel) - 7.5 * s.pitchRate) - Math.min(0, rearT)) * smoothstep(-0.72, -0.95, lean) * smoothstep(3.5, 6, vf);
  } else if (ground) torque += -lean * 120;

  // ---- bunny hop
  if (hop && ground) r.pre = Math.min(1, r.pre + dt / T.hopCharge);
  else if (hop) r.pre = Math.min(1, r.pre + dt / (T.hopCharge * 2.5));
  if (!hop && r.wasHop && r.pre > 0.02) {
    if (r.sinceGround < 0.14 && s.mode !== RiderMode.WAIT) {
      // off a steep lip the ramp already does the lifting
      const ramp = clamp01((groundPitch - 0.08) / 0.3) * clamp01(vf / 14);
      const pw = lerp(lerp(T.hopMin, T.hopMax, r.pre), HOP_AT_LIP * r.pre, ramp);
      s.vx += nx * pw * 0.25;
      s.vy += pw * SPRING[r.suspension].hop;
      s.vz += nz * pw * 0.25;
      s.pitchRate += 0.35 + 0.35 * r.pre;
      emit({ t: 'hop', id: s.id, power: r.pre });
    }
    r.pre = 0;
  }
  if (!hop) r.pre = 0;
  r.wasHop = hop;

  // ---- logs and other square edges
  if (hitLog > 0.7 && vf > 5 && r.lastHit > 0.4) {
    r.lastHit = 0;
    const im = vf * hitLog;
    s.balance -= clamp((im - 6) * 0.045, 0, 0.5) * (1 - 0.5 * r.assist);
    s.vx *= 0.93;
    s.vz *= 0.93;
    emit({ t: 'clip', id: s.id, impact: im, material: 'wood' });
  }

  // ---- integrate
  const im = 1 / T.mass;
  s.vx += Fx * im * dt;
  s.vy += (Fy * im - GRAV) * dt;
  s.vz += Fz * im * dt;
  // a wheel this deep in the ground has met a wall: the springs may push it out, but not shoot the rider into the sky
  if (Math.max(comp[0], comp[1]) > 0.6) {
    const keep = Math.min(1, Math.max(4, spd) / Math.max(0.01, Math.hypot(s.vx, s.vy, s.vz)));
    s.vx *= keep;
    s.vy *= keep;
    s.vz *= keep;
  }
  if (ground) torque -= 60 * s.pitchRate;
  s.pitchRate += (torque / T.inertia) * dt;
  s.pitchRate = clamp(s.pitchRate, -11, 11);
  s.pitch += s.pitchRate * dt;
  cx += s.vx * dt;
  cyy += s.vy * dt;
  cz += s.vz * dt;
  const sp2 = Math.sin(s.pitch);
  const cp2 = Math.cos(s.pitch);
  s.x = cx + Math.sin(s.yaw) * sp2 * T.com;
  s.y = cyy - cp2 * T.com;
  s.z = cz + Math.cos(s.yaw) * sp2 * T.com;
  // never sink: whatever the springs could not stop is pushed out directly
  const deep = Math.max(comp[0], comp[1]) - TRAVEL - 0.03;
  if (deep > 0 && lying) {
    s.y += deep * 0.4;
    const vn = s.vx * nx + s.vy * ny + s.vz * nz;
    if (vn < 0) {
      s.vx -= nx * vn * 0.35;
      s.vy -= ny * vn * 0.35;
      s.vz -= nz * vn * 0.35;
    }
  }

  // ---- trees, rocks
  hitSolids(r, g, emit);
  if ((s.mode as RiderMode) === RiderMode.CRASH) return;

  // ---- bookkeeping for everybody who watches
  s.onF = onF;
  s.onR = onR;
  s.compF += (clamp01(comp[0] / TRAVEL) - s.compF) * damp(0.012, dt);
  s.compR += (clamp01(comp[1] / TRAVEL) - s.compR) * damp(0.012, dt);
  s.speed = vf;
  const roll = (vf / WHEEL_R) * dt;
  s.wheelF += ground ? roll : roll * 0.985;
  if (!(brake > 0.9 || drift > 0.5) || !ground) s.wheelR += roll;
  if (s.pedal > 0.05) s.crank += clamp(vf * 0.82, 4.2, 11.5) * (s.boosting ? 1.25 : 1) * s.pedal * dt;
  else {
    // coast with level cranks, left foot forward
    const k = Math.round(s.crank / Math.PI) * Math.PI;
    s.crank = moveTowards(s.crank, k, 5 * dt);
  }
  const hit = clamp01((comp[0] + comp[1]) * 2.2 - 0.25);
  const crouchT = Math.max(r.pre * 0.85, hit * 0.9, s.mode === RiderMode.AIR ? 0.32 : 0.2 + 0.35 * tuck + 0.25 * clamp01(vf / 26));
  s.crouch += (crouchT - s.crouch) * damp(crouchT > s.crouch ? 0.05 : 0.13, dt);
  s.bodyX += (steerIn * (ground ? 0.8 : 0.5) - s.bodyX) * damp(0.12, dt);
  s.bodyZ += (lean * 0.9 - s.braking * 0.5 - clamp(-groundPitch, -0.3, 0.6) * 0.7 - s.bodyZ) * damp(0.11, dt);
  if (r.lastHit > 1) s.balance = Math.min(1, s.balance + 0.24 * dt);
  // over the back wheel or the bars without ever leaving the ground: a fall like any other
  const over = ground && Math.cos(s.pitch - groundPitch) < 0.1;
  if (over && r.grace > 0) {
    s.pitch = groundPitch;
    s.pitchRate = 0;
  } else if ((over || s.balance <= 0) && s.mode === RiderMode.RIDE) {
    crash(r, spd, r.blameT > 0 ? 'fight' : 'landing', emit);
    return;
  }
  if (spd > r.stats.topSpeed) r.stats.topSpeed = spd;
  stepFlow(r, g, dt, ground && brake < 0.12 && drift < 0.1 && s.slip < 0.4, onF, onR, emit);

  // ---- remember where it is safe to come back to
  if (ground && s.mode === RiderMode.RIDE && Math.abs(r.t.d) < r.t.hw * 0.9 && vf > 3 && W.hit[1] !== 2) {
    if (r.t.line !== r.safeLine || r.t.s > r.safeS) {
      r.safeLine = r.t.line;
      r.safeS = r.t.s;
    }
  }
  // lost or stuck
  const off = Math.abs(r.t.d) - r.t.hw;
  if (!frozen && !done) {
    if (spd < 0.8 || off > 32) r.stuck += dt * (off > 32 ? 2 : 1);
    else r.stuck = Math.max(0, r.stuck - dt * 2);
    // fallen off a ledge: there is no riding back up
    const L = g.w.lines[r.t.line];
    if (off > 1.5 && s.mode === RiderMode.RIDE && L.h[clamp(r.t.i, 0, L.n - 1)] - s.y > 3.2) r.stuck += dt * 4;
    // pedalling hard and getting nowhere, like rocking about at the bottom of a ditch
    if ((s.x - r.markX) ** 2 + (s.z - r.markZ) ** 2 > 81) {
      r.markX = s.x;
      r.markZ = s.z;
      r.markT = 0;
    } else if (throttle > 0.3) r.markT += dt;
    if (r.markT > 5) r.stuck = 7;
    if (off > 70 || r.stuck > 6 || !g.w.hf.inside(s.x, s.z, 4)) {
      crash(r, 0, 'reset', emit);
      r.crashFor = 0.3;
      return;
    }
  }
  setQuat(s);
}

/** Look ahead along the flight path: when and on what slope will the wheels touch down? */
function probeLanding(r: Rider, g: Ground) {
  const s = r.s;
  let x = s.x;
  let y = s.y;
  let z = s.z;
  let vy = s.vy;
  const st = 0.05;
  r.tLand = 3.5;
  for (let t = st; t < 3.5; t += st) {
    x += s.vx * st;
    vy -= GRAV * st;
    y += vy * st;
    z += s.vz * st;
    const h = g.height(x, z, y + 0.4);
    if (h >= y) {
      r.tLand = t;
      const l = Math.hypot(s.vx, s.vz) || 1;
      const dx = s.vx / l;
      const dz = s.vz / l;
      r.landPitch = Math.atan2(g.height(x + dx * 0.9, z + dz * 0.9, h + 0.6) - g.height(x - dx * 0.9, z - dz * 0.9, h + 0.6), 1.8);
      return;
    }
  }
  r.landPitch = Math.atan2(vy, Math.hypot(s.vx, s.vz)) * 0.6;
}

/** how much upward speed may be missing, m/s; a perfect hop is worth about 4.5 */
const CARRY = 9.5;
const far = { x: 0, y: 0, z: 0, yaw: 0 };
/**
 * The big gaps want a hop. Who is fast enough but forgets it, or lets go too early, gets what is missing from the landing help: just
 * enough to touch down at the top of the far side. A hop of one's own flies further and lands better. Too slow is still too slow.
 */
function carry(r: Rider, g: Ground, dt: number) {
  const s = r.s;
  if (r.over < 0 || s.airTime > 1 || r.assist < 0.35) return;
  const vh = Math.hypot(s.vx, s.vz);
  const lack = () => {
    const t = Math.max(0.2, (r.over - r.t.s) / vh);
    g.point(r.t.line, r.over, r.t.d, far);
    return (far.y + 0.4 - s.y) / t + 0.5 * GRAV * t - s.vy;
  };
  if (r.over === 0) {
    const q = g.w.lines[r.t.line].shapes.find((p) => p.k === 'gap' && Math.abs(r.t.s - p.s0 - p.up - 2) < 6);
    r.over = q ? q.s0 + q.up + q.top + 2.5 : -1;
    if (q && (vh < 12 || lack() > CARRY)) r.over = -1;
    if (r.over < 0) return;
  }
  const v = lack();
  if (v <= 0) return;
  // some of it forwards, so that nobody seems to hang on a string
  s.vy += Math.min(v, 13 * dt);
  s.vx += (s.vx / vh) * Math.min(v, 9) * dt;
  s.vz += (s.vz / vh) * Math.min(v, 9) * dt;
}

function stepAir(r: Rider, g: Ground, steerIn: number, lean: number, dt: number) {
  const s = r.s;
  if (r.helped && s.mode === RiderMode.AIR) carry(r, g, dt);
  if ((r.probe -= dt) <= 0) {
    r.probe = 0.06;
    probeLanding(r, g);
  } else r.tLand = Math.max(0, r.tLand - dt);
  const vh = Math.hypot(s.vx, s.vz);
  const inAir = s.mode === RiderMode.AIR;
  const want = inAir ? r.in.trick : 0;

  // ---- flips and spins
  // a whole turn takes three quarters of a second: with less left, the button is still meant as hop or already as slide
  const enough = r.tLand > 0.7;
  if (want === Trick.BACKFLIP || want === Trick.FRONTFLIP) {
    if (r.flipDir === 0 && enough) {
      r.flipDir = want === Trick.BACKFLIP ? 1 : -1;
      // fast enough to finish in the air that is left, within what a human could do
      r.flipRate = clamp((Math.PI * 2) / Math.max(0.5, r.tLand - 0.28), 5.6, 8.8);
    }
  } else if (want >= Trick.SPIN_180 && want <= Trick.SPIN_720 && r.spinDir === 0 && enough) {
    r.spinDir = steerIn > 0 ? -1 : 1;
    r.flipRate = clamp((Math.PI * 2) / Math.max(0.5, r.tLand - 0.25), 5.4, 8.6);
  }
  const TWO = Math.PI * 2;
  const holdFlip = r.flipDir !== 0 && (want === Trick.BACKFLIP || want === Trick.FRONTFLIP);
  const holdSpin = r.spinDir !== 0 && want >= Trick.SPIN_180 && want <= Trick.SPIN_720;

  // pitch
  const velPitch = Math.atan2(s.vy, Math.max(3, vh));
  const near = 1 - smoothstep(0.22, 0.95, r.tLand);
  const restPitch = lerp(clamp(velPitch * 0.75, -0.75, 0.5), clamp(r.landPitch, -0.95, 0.6) + 0.07, near);
  if (r.flipDir !== 0) {
    const turned = s.flipAcc * r.flipDir;
    const done = Math.floor(turned / TWO + 0.12);
    const another = r.tLand > TWO / r.flipRate + 0.12;
    // keep turning while held, but let the assist stop a finished flip that has no time for the next
    const go = (holdFlip && !(done >= 1 && turned - done * TWO < 0.9 && !another && r.assist > 0.2)) || (turned > 1.9 && turned < TWO * Math.max(1, done) - 0.75 && turned % TWO > 1.9);
    if (go) s.pitchRate = moveTowards(s.pitchRate, r.flipRate * r.flipDir, 46 * dt);
    else {
      const k = turned < 1.9 ? 0 : Math.max(1, Math.round(turned / TWO));
      const goal = r.takeoffPitch + (restPitch - r.takeoffPitch) + k * TWO * r.flipDir;
      s.pitchRate += ((goal - s.pitch) * 62 - s.pitchRate * 13) * dt;
    }
  } else {
    // without the landing help the weight tips the bike as far as you like, over the nose too; with it, the bike follows the stick
    // only so far, and less towards the ground: who just keeps the stick forward misses the perfect landing, nothing worse
    const free = -lean * 10.5 + (3 + 21 * r.assist) * (1 - 0.8 * Math.abs(lean)) * (restPitch - s.pitch);
    const helped = (3 + 21 * r.assist) * (restPitch - lean * (0.55 - 0.25 * near) - s.pitch);
    s.pitchRate += (lerp(free, helped, clamp01(r.assist / 0.4)) - (3.2 + 2.6 * r.assist) * s.pitchRate) * dt;
  }
  s.flipAcc += s.pitchRate * dt;

  // yaw
  const velYaw = Math.atan2(s.vx, s.vz);
  if (r.spinDir !== 0) {
    const turned = s.spinAcc * r.spinDir;
    const done = Math.floor(turned / TWO + 0.12);
    const another = r.tLand > TWO / r.flipRate + 0.1;
    const go = (holdSpin && !(done >= 1 && turned - done * TWO < 0.9 && !another && r.assist > 0.2)) || (turned > 1.9 && turned < TWO * Math.max(1, done) - 0.75 && turned % TWO > 1.9);
    if (go) s.yawRate = moveTowards(s.yawRate, r.flipRate * r.spinDir, 46 * dt);
    else {
      const k = turned < 1.9 ? 0 : Math.max(1, Math.round(turned / TWO));
      const goal = r.takeoffYaw + wrapAngle(velYaw - r.takeoffYaw) + k * TWO * r.spinDir;
      s.yawRate += ((goal - s.yaw) * 60 - s.yawRate * 13) * dt;
    }
  } else {
    const da = wrapAngle(velYaw - s.yaw);
    s.yawRate += ((-steerIn * 1.7 + da * (1.5 + 3 * r.assist) - s.yawRate) * 6) * dt;
  }
  s.spinAcc += s.yawRate * dt;
  s.yaw += s.yawRate * dt;

  // roll
  const rt = steerIn * 0.42;
  s.roll += (rt - s.roll) * damp(0.16, dt);
  s.steer += (-steerIn * 0.25 - s.steer) * damp(0.12, dt);

  // drift the flight path a little
  if (vh > 2) {
    const ax = -s.vz / vh;
    const az = s.vx / vh;
    s.vx += ax * steerIn * TUNE.airSteer * dt;
    s.vz += az * steerIn * TUNE.airSteer * dt;
  }

  // ---- pose tricks
  if (isPose(want) && (s.trick === 0 || s.trick === want)) {
    const p = POSE[want];
    if (s.trick === 0) {
      s.trick = want;
      s.trickT = 0;
      r.poseHold = 0;
      r.poseDone = false;
    }
    s.trickT += dt / p.in;
    if (s.trickT >= 1) {
      if (p.spin) {
        addTrick(r, want, p.name, p.pts);
        s.trickT = 0;
        s.trick = 0;
      } else {
        s.trickT = 1;
        r.poseHold += dt;
        if (!r.poseDone) {
          r.poseDone = true;
          addTrick(r, want, p.name, p.pts);
        } else if (r.air.length) r.air[r.air.length - 1].pts += p.pts * 0.9 * dt;
      }
    }
  } else if (s.trick !== 0) {
    const p = POSE[s.trick];
    if (p.spin) {
      // a started bar spin or whip always finishes its turn
      s.trickT += dt / p.in;
      if (s.trickT >= 1) {
        addTrick(r, s.trick, p.name, p.pts);
        s.trick = 0;
        s.trickT = 0;
      }
    } else {
      s.trickT -= dt / p.out;
      if (s.trickT <= 0) {
        s.trickT = 0;
        s.trick = 0;
      }
    }
  }
}

function addTrick(r: Rider, id: number, name: string, pts: number) {
  const n = r.used[id] ?? 0;
  r.used[id] = n + 1;
  r.air.push({ id, name, pts: pts * Math.pow(0.75, n) });
}

function land(r: Rider, nx: number, ny: number, nz: number, groundPitch: number, slopeL: number, emit: Emit) {
  const s = r.s;
  const air = r.sinceGround;
  const vn = -(s.vx * nx + s.vy * ny + s.vz * nz);
  const TWO = Math.PI * 2;
  const ePitch = wrapAngle(s.pitch - groundPitch);
  const velYaw = Math.atan2(s.vx, s.vz);
  const eYaw = Math.abs(wrapAngle(s.yaw - velYaw));
  s.pitch = wrapAngle(s.pitch);
  const forgive = 0.75 + 0.5 * r.assist;
  const soak = SPRING[r.suspension].land;
  void slopeL;
  let q: LandQuality;
  let cause: CrashCause = 'landing';
  if (s.trick !== 0 && s.trickT > 0.42 && air > 0.3) {
    q = 'crash';
    cause = 'trick';
    emit({ t: 'trickFail', id: s.id });
  } else if (ePitch < -0.74 * forgive || ePitch > 1.02 * forgive || (eYaw > 1.0 * forgive && Math.hypot(s.vx, s.vz) > 5) || vn > 17.5 * soak * (0.8 + 0.35 * r.assist)) q = 'crash';
  else if (vn < 7.6 * soak && ePitch > -0.14 && ePitch < 0.3 && eYaw < 0.22) q = 'perfect';
  else if (vn < 12.2 * soak && ePitch > -0.36 && ePitch < 0.52 && eYaw < 0.45) q = 'good';
  else q = 'sketchy';
  s.trick = 0;
  s.trickT = 0;
  if (air > r.stats.bigAir) r.stats.bigAir = air;
  if (q === 'crash') {
    if (r.grace > 0) {
      // nobody falls just after being put back, but nobody rides on upside down either: back on the wheels, and no points for it
      q = 'sketchy';
      s.pitch = groundPitch;
      if (Math.hypot(s.vx, s.vz) > 5) s.yaw = velYaw;
      s.pitchRate = s.yawRate = 0;
      s.flipAcc = s.spinAcc = 0;
      r.air.length = 0;
    } else {
      emit({ t: 'land', id: s.id, impact: vn, quality: 'crash', airTime: air });
      crash(r, vn + 4, cause, emit);
      return;
    }
  }
  emit({ t: 'land', id: s.id, impact: vn, quality: q, airTime: air });
  const sp = Math.hypot(s.vx, s.vy, s.vz);
  if (q === 'sketchy') {
    s.balance = Math.max(0.12, s.balance - 0.34);
    r.lastHit = 0;
    s.vx *= 0.88;
    s.vz *= 0.88;
  } else if (q === 'perfect' && air > 0.55) {
    // the backside of a jump, taken right, is free speed
    const push = Math.min(1.9, 0.5 + air * 0.9) * (sp < 27 ? 1 : 0.3);
    s.vx += (s.vx / sp) * push;
    s.vz += (s.vz / sp) * push;
    s.boost = Math.min(1, s.boost + 0.03 + 0.03 * air);
  }
  // bank the tricks: full turns count, the rest was error
  const flips = Math.round(s.flipAcc / TWO);
  const spins = Math.round(s.spinAcc / TWO);
  if (Math.abs(flips) > 0) {
    const n = Math.abs(flips);
    const name = (n > 1 ? (n === 2 ? 'Double ' : 'Triple ') : '') + (flips > 0 ? 'Backflip' : 'Frontflip');
    addTrick(r, flips > 0 ? Trick.BACKFLIP : Trick.FRONTFLIP, name, (flips > 0 ? 650 : 750) * n * (n > 1 ? 1.5 : 1));
  }
  if (Math.abs(spins) > 0) {
    const n = Math.abs(spins);
    addTrick(r, Trick.SPIN_360 + (n - 1) * 2, `${n * 360}`, 560 * n * (n > 1 ? 1.4 : 1));
  }
  let pts = 0;
  for (const t of r.air) pts += t.pts;
  if (r.air.length) {
    pts *= 1 + 0.3 * (r.air.length - 1);
    pts *= q === 'perfect' ? 1.25 : q === 'sketchy' ? 0.6 : 1;
    if (air > 1.3) pts *= 1.15;
    r.combo++;
    r.comboT = FLOW.chain;
    // a long chain is for the score; the sprint grows with the first few links only, or the good would run away from everybody
    s.boost = Math.min(1, s.boost + (pts * Math.min(1.3, chainGain(r.combo))) / 2300);
    pts = Math.round((pts * chainGain(r.combo)) / 10) * 10;
    const name = r.air.map((t) => t.name).join(' + ');
    s.score += pts;
    if (pts > r.stats.bestPts) {
      r.stats.bestPts = pts;
      r.stats.bestTrick = name;
    }
    if (pts >= 480) climb(r);
    emit({ t: 'trick', id: s.id, name, points: pts, combo: r.combo });
  }
  r.air.length = 0;
  r.poseDone = false;
}

/** One step up the attack ladder. */
export function climb(r: Rider) {
  const s = r.s;
  if (s.weapon < Weapon.BOTTLE) s.weapon = (s.weapon + 1) as Weapon;
  if (s.weapon === Weapon.BOTTLE) s.ammo = 3;
}

function hitSolids(r: Rider, g: Ground, emit: Emit) {
  const s = r.s;
  const sy = Math.sin(s.yaw);
  const cy = Math.cos(s.yaw);
  for (let k = 0; k < 2; k++) {
    const a = k === 0 ? 0.6 : -0.15;
    const lx = -s.roll * 0.55; // leaning moves the body sideways
    const px = s.x + sy * a + cy * lx * (k === 0 ? 0.3 : 1);
    const pz = s.z + cy * a - sy * lx * (k === 0 ? 0.3 : 1);
    const rad = k === 0 ? 0.13 : 0.26;
    let stop = false;
    g.eachSolid(px, pz, (o, i) => {
      let R = o.r;
      const dy = s.y + 0.35 - o.y;
      if (o.kind === 'cyl') {
        if (dy > o.h || dy < -1) return;
      } else {
        const t = dy / o.h;
        if (t > 1 || t < -1) return;
        R *= Math.sqrt(1 - Math.max(0, t) ** 2);
      }
      const dx = px - o.x;
      const dz = pz - o.z;
      const min = R + rad;
      const d2 = dx * dx + dz * dz;
      if (d2 >= min * min || d2 < 1e-9) return;
      const d = Math.sqrt(d2);
      const nx = dx / d;
      const nz = dz / d;
      const vn = s.vx * nx + s.vz * nz;
      s.x += nx * (min - d);
      s.z += nz * (min - d);
      r.flow.touched = i;
      if (vn >= 0) return;
      const im = -vn;
      const lim = o.mat === 'wood' ? 6.2 : 5.4;
      if (im > lim + 2.2 * r.assist && r.grace <= 0) {
        s.vx -= nx * vn * 1.15;
        s.vz -= nz * vn * 1.15;
        crash(r, im, o.mat === 'rock' ? 'rock' : 'tree', emit);
        stop = true;
        return true;
      }
      // glancing blow: slide along it, lose a little speed and balance
      s.vx -= nx * vn * 1.12;
      s.vz -= nz * vn * 1.12;
      const keep = 1 - clamp(im * 0.03, 0, 0.25);
      s.vx *= keep;
      s.vz *= keep;
      if (r.lastHit > 0.35 && im > 1.2) {
        s.balance -= im * 0.055;
        r.lastHit = 0;
        emit({ t: 'clip', id: s.id, impact: im, material: o.mat });
      }
    });
    if (stop) return;
  }
}

/** While down: the body slides and bounces, then the rider gets back on. */
function stepCrash(r: Rider, g: Ground, dt: number, emit: Emit) {
  const s = r.s;
  s.crashT += dt;
  s.vy -= GRAV * dt;
  s.x += s.vx * dt;
  s.y += s.vy * dt;
  s.z += s.vz * dt;
  // the planks of a bridge carry whoever has fallen on them, too
  const h = g.height(s.x, s.z, s.y + 0.3);
  const deck = g.hit === 3;
  if (s.y < h) {
    s.y = h;
    if (deck) {
      N3.x = N3.z = 0;
      N3.y = 1;
    } else g.normal(s.x, s.z, N3);
    const vn = s.vx * N3.x + s.vy * N3.y + s.vz * N3.z;
    if (vn < 0) {
      const e = vn < -3 ? 1.28 : 1;
      s.vx -= N3.x * vn * e;
      s.vy -= N3.y * vn * e;
      s.vz -= N3.z * vn * e;
    }
    const sp = Math.hypot(s.vx, s.vy, s.vz);
    const f = Math.max(0, sp - 7.5 * dt) / Math.max(1e-4, sp);
    s.vx *= f;
    s.vy *= f;
    s.vz *= f;
  }
  g.eachSolid(s.x, s.z, (o) => {
    if (o.kind === 'cyl' && s.y - o.y > o.h) return;
    const dx = s.x - o.x;
    const dz = s.z - o.z;
    const min = o.r + 0.3;
    const d = Math.hypot(dx, dz);
    if (d >= min || d < 1e-5) return;
    s.x = o.x + (dx / d) * min;
    s.z = o.z + (dz / d) * min;
    const vn = (s.vx * dx + s.vz * dz) / d;
    if (vn < 0) {
      s.vx -= (dx / d) * vn * 1.3;
      s.vz -= (dz / d) * vn * 1.3;
    }
  });
  s.speed = Math.hypot(s.vx, s.vz);
  s.boosting = false;
  s.pedal = 0;
  // mashing hop gets you up sooner
  if (r.in.hop && !r.wasHop) r.crashFor -= 0.18;
  r.wasHop = r.in.hop;
  if (s.crashT >= r.crashFor) respawn(r, g, emit);
}
