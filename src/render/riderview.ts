/** One rider on one bike as you see them: suspension, cranks, a body that works with the ground, tricks, punches, falls. */
import * as THREE from 'three/webgpu';
import { TRAVEL } from '../../shared/bike.ts';
import type { Ground } from '../../shared/ground.ts';
import { SWING } from '../../shared/race.ts';
import { clamp, clamp01, lerp, smoothstep } from '../../shared/math.ts';
import { type BikeState, RiderMode, Trick, Weapon } from '../../shared/types.ts';
import { LodLayers } from './fuse.ts';
import { Verlet } from './ragdoll.ts';
import { type BoneName, Rig } from './skeleton.ts';

export interface BikeParts {
  root: THREE.Object3D;
  steer: THREE.Object3D;
  forkLower: THREE.Object3D;
  swingarm: THREE.Object3D;
  wheelF: THREE.Object3D;
  wheelR: THREE.Object3D;
  crank: THREE.Object3D;
  pedalL: THREE.Object3D;
  pedalR: THREE.Object3D;
  gripL: THREE.Object3D;
  gripR: THREE.Object3D;
  steerRest: THREE.Quaternion;
  steerAxis: THREE.Vector3;
  steerAt: THREE.Vector3;
  /** radians of swingarm rotation for full travel, sign included */
  swing: number;
  /** the rest of the rear linkage, if the model has one */
  link: Record<string, THREE.Object3D>;
}
/** positions of all linkage parts for a given rear wheel travel, from the bike's own table */
let table: { col: Record<string, number>; rows: number[][] } | null = null;
export function setLinkage(t: unknown) {
  const q = t as { columns?: string[]; rows?: number[][] } | null;
  if (!q?.columns || !q.rows?.length) return;
  table = { col: Object.fromEntries(q.columns.map((c, i) => [c, i])), rows: q.rows };
}
function rear(p: BikeParts, comp: number) {
  const has = table && p.link.rocker;
  if (!has) {
    p.swingarm.rotation.x = comp * p.swing;
    return;
  }
  const { rows, col } = table!;
  const u = clamp(comp, 0, 1) * (rows.length - 1);
  const i = Math.min(rows.length - 2, u | 0);
  const f = u - i;
  const at = (n: string) => rows[i][col[n]] + (rows[i + 1][col[n]] - rows[i][col[n]]) * f;
  p.swingarm.rotation.x = at('swingarm');
  const L = p.link;
  if (L.link) L.link.rotation.x = at('link');
  L.rocker.rotation.x = at('rocker');
  if (L.shock) L.shock.rotation.x = at('shock');
  if (L.shock_shaft) L.shock_shaft.position.z = at('shock_shaft_z');
  if (L.shock_coil) L.shock_coil.scale.z = at('shock_coil_sz');
  if (L.chain_lower) {
    L.chain_lower.rotation.x = at('chain_lower');
    L.chain_lower.scale.z = at('chain_lower_sz');
  }
}

export function bikeParts(root: THREE.Object3D): BikeParts {
  const f = (n: string) => {
    const o = root.getObjectByName(n);
    if (!o) throw new Error(`bike model has no node "${n}"`);
    return o;
  };
  const p = {
    root, steer: f('steer'), forkLower: f('fork_lower'), swingarm: f('swingarm'), wheelF: f('wheel_front'), wheelR: f('wheel_rear'),
    crank: f('crank'), pedalL: f('pedal_l'), pedalR: f('pedal_r'), gripL: f('grip_l'), gripR: f('grip_r'),
  };
  root.updateMatrixWorld(true);
  const steerRest = p.steer.quaternion.clone();
  const steerAxis = new THREE.Vector3(0, 1, 0).applyQuaternion(steerRest);
  // find out by trying which way the swingarm turns to lift the rear wheel
  const at = () => {
    root.updateMatrixWorld(true);
    return new THREE.Vector3().setFromMatrixPosition(p.wheelR.matrixWorld).y;
  };
  const y0 = at();
  p.swingarm.rotation.x = 0.1;
  const dy = (at() - y0) / 0.1;
  p.swingarm.rotation.x = 0;
  root.updateMatrixWorld(true);
  const link: Record<string, THREE.Object3D> = {};
  for (const n of ['link', 'rocker', 'shock', 'shock_shaft', 'shock_coil', 'chain_lower']) {
    const o = root.getObjectByName(n);
    if (o) link[n] = o;
  }
  return { ...p, steerRest, steerAxis, steerAt: p.steer.position.clone(), swing: TRAVEL / dy, link };
}

const v = () => new THREE.Vector3();
const q = () => new THREE.Quaternion();
const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);
const T1 = v(), T2 = v(), T3 = v(), T4 = v(), T5 = v(), HIP = v(), HIT = v();
const Q1 = q(), Q2 = q(), Q3 = q(), QC = q(), QH = q(), QE = q();
const M1 = new THREE.Matrix4(), M2 = new THREE.Matrix4();
const BACK = new THREE.Vector3(0, 0, -1);
const FRONT = new THREE.Vector3(0, 0, 1);
const BACKUP = new THREE.Vector3(0, 0.4, -0.9);
const N3 = { x: 0, y: 1, z: 0 };
/** from shoulder to bar with a nearly straight arm */
const REACH = 0.6;
/** left and right hand: how much it has let go of the bar, and where it goes instead */
const LOOSE = [0, 0];
const FREE = [v(), v()];

/** back, out, there when the blow counts (SWING in shared/race.ts), held long enough to be seen, and home again */
const strikeCurve = (t: number) => (t < 0 ? 0 : t < 0.06 ? -0.4 * smoothstep(0, 0.06, t) : t < SWING.hit ? lerp(-0.4, 1, smoothstep(0.06, SWING.hit, t)) : 1 - smoothstep(0.29, SWING.end, t));
/** how hard each weapon throws whoever it hits */
const THROW = [0.8, 0.95, 1.25, 0.95, 0.7];

/** Eight ways to sit on the same bike: what tells riders apart when they are too far away for colours and numbers. */
interface Habit {
  /** hips higher, metres */
  hip: number;
  /** flatter back, radians */
  back: number;
  /** elbows higher */
  elbow: number;
  /** head to one side, radians */
  head: number;
  /** the foot in front when the cranks rest, 1 left; the other one is on the ground before the start */
  foot: 1 | -1;
  /** how much the bike swings about under a sprint, and how far it is laid over in a long jump (sign: to which side) */
  swing: number;
  whip: number;
  /** speed of the small corrections */
  pace: number;
  /** before the start: 0 low over the bars, 1 upright on the saddle, looking at the others, 2 rolls the bike to and fro, 3 a hand on the thigh */
  wait: 0 | 1 | 2 | 3;
}
const HABITS: Habit[] = [
  { hip: 0, back: 0, elbow: 0, head: 0, foot: -1, swing: 1, whip: 0.7, pace: 1, wait: 0 },
  { hip: -0.035, back: 0.12, elbow: 0.25, head: 0.05, foot: 1, swing: 0.75, whip: -1, pace: 1.25, wait: 2 },
  { hip: 0.045, back: -0.14, elbow: -0.2, head: -0.04, foot: -1, swing: 1.2, whip: 0.35, pace: 0.8, wait: 1 },
  { hip: -0.01, back: 0.04, elbow: 0.12, head: 0.09, foot: 1, swing: 1.1, whip: 1.2, pace: 1.1, wait: 3 },
  { hip: 0.03, back: 0.08, elbow: 0.3, head: -0.03, foot: 1, swing: 0.9, whip: -0.6, pace: 0.9, wait: 0 },
  { hip: -0.03, back: -0.06, elbow: -0.1, head: -0.08, foot: -1, swing: 1.3, whip: 1, pace: 1.35, wait: 1 },
  { hip: 0.02, back: -0.1, elbow: 0.1, head: 0.03, foot: 1, swing: 0.8, whip: 0.5, pace: 0.95, wait: 2 },
  { hip: -0.045, back: 0.15, elbow: 0.05, head: 0, foot: -1, swing: 1.05, whip: -0.9, pace: 1.15, wait: 0 },
];

const RAG: [string, BoneName][] = [
  ['pelvis', 'hips'], ['chest', 'chest'], ['head', 'head'],
  ['shL', 'upperarm_l'], ['elL', 'forearm_l'], ['haL', 'hand_l'], ['shR', 'upperarm_r'], ['elR', 'forearm_r'], ['haR', 'hand_r'],
  ['hiL', 'thigh_l'], ['knL', 'shin_l'], ['foL', 'foot_l'], ['hiR', 'thigh_r'], ['knR', 'shin_r'], ['foR', 'foot_r'],
];

export class RiderView {
  /** bike and rider hang under this, in world space */
  readonly group = new THREE.Group();
  readonly bikeRoot = new THREE.Group();
  readonly bodyRoot = new THREE.Group();
  private bikes: { obj: THREE.Object3D; parts: BikeParts }[] = [];
  private bodies: { obj: THREE.Object3D; rig: Rig }[] = [];
  private lod = 0;
  /** what the hand holds when the attack ladder says so */
  stick: THREE.Object3D | null = null;
  bottle: THREE.Object3D | null = null;
  // smoothed body language, model space
  private hip = v().set(0, 1, -0.45);
  private hipV = v();
  private lastY = 0;
  private lastVy = 0;
  private bob = 0;
  private bobV = 0;
  private look = 0;
  /** glances at the others while waiting */
  private idle = 0;
  private torso = 1;
  /** how far the bike lies against the ground it is on, positive to the right: in a banked corner nearly nothing */
  private tilt = 0;
  /** -1 weight on the right foot, its pedal at the bottom … 1 on the left one */
  private weight = 0;
  /** the cranks as you see them, and where the race had them a picture ago */
  private turn = 0;
  private wasCrank = 0;
  /** legs at work or resting, and 0 … 1 how much they rest */
  private pedals = false;
  private rest = 1;
  /** 0 … 1 out of the saddle, throwing the bike from side to side */
  private sprint = 0;
  /** 0 as on the ground, 1 bike pulled up to the body, -1 arms and legs long */
  private fold = 0;
  /** how far the bike is laid over in a jump */
  private whip = 0;
  /** seconds this rider has been on show, for everything that never quite stands still */
  private clock = 0;
  /** the swing under way: with what, how far into it, and where it is meant to land (seen from the bike as the race has it) */
  private armed: Weapon = Weapon.FIST;
  private swung = -1;
  /** 0 … 1 how far the hand or foot that strikes has left its place on the bike */
  private away = 0;
  private readonly meant = v();
  private readonly mark = v();
  private hasMark = false;
  /** a blow taken: the body swings away from it and back like a pendulum, to the left when positive */
  private rock = 0;
  private rockV = 0;
  /** seconds since then, to which side a foot came off, and how the bars shake */
  private struck = 9;
  private side = 1;
  private dab = 0;
  private shiver = 0;
  /** before the start: 0 waiting … 1 the lights are counting, everybody down over the bars */
  ready = 0;
  private tense = 0;
  private rag: Verlet | null = null;
  private wreck: Verlet | null = null;
  private wreckRest: THREE.Vector3[] = [];
  private wasDown = false;
  private readonly ground: Ground;
  /** world position of eyes and gaze, for the helmet camera */
  readonly eye = v();
  readonly eyeQ = q();
  readonly headPos = v();
  celebrate = 0;
  /** steel of the fallen bike dragging over the ground: place, speed, what the ground is there (Ground.hit), seconds */
  onScrape: ((x: number, y: number, z: number, vx: number, vy: number, vz: number, hit: number, dt: number) => void) | null = null;

  constructor(ground: Ground, bikes: THREE.Object3D[], bodies: THREE.Object3D[]) {
    this.ground = ground;
    for (const b of bikes) {
      this.bikes.push({ obj: b, parts: bikeParts(b) });
      this.bikeRoot.add(b);
    }
    for (const b of bodies) {
      this.bodies.push({ obj: b, rig: new Rig(b) });
      this.bodyRoot.add(b);
    }
    this.group.add(this.bikeRoot, this.bodyRoot);
    const spheres = (list: { obj: THREE.Object3D }[]) => {
      const out: THREE.Sphere[] = [];
      for (const { obj } of list)
        obj.traverse((o) => {
          const m = o as THREE.SkinnedMesh;
          if (!m.isSkinnedMesh || !m.boundingSphere) return;
          out.push((m.boundingSphere = m.boundingSphere.clone()));
          if (m.userData.pane) this.panes.push(m);
          else if (m.userData.lod !== undefined) this.versions.push({ mesh: m, lod: m.userData.lod, layers: (m.layers = new LodLayers()) });
        });
      return out;
    };
    this.bikeHull = spheres(this.bikes);
    this.bodyHull = spheres(this.bodies);
    this.setLod(0);
  }
  private readonly versions: { mesh: THREE.Mesh; lod: number; layers: LodLayers }[] = [];
  private readonly panes: THREE.Mesh[] = [];
  /** How the picture drawn next shows this rider: 0 solid … 1 not at all. The shadow stays either way. */
  glass(k: number) {
    if (!this.panes.length) return;
    const solid = k < 0.01;
    for (const v of this.versions) v.layers.main = solid && v.lod === this.lod;
    for (const p of this.panes) p.visible = !solid && k < 0.99;
    for (const o of [this.stick, this.bottle]) o?.traverse((q) => (q.layers.mask = solid ? 1 : 0));
  }
  /** what decides whether bike and body are in a picture or a shadow */
  private readonly bikeHull: THREE.Sphere[];
  private readonly bodyHull: THREE.Sphere[];
  private hulls(bike: THREE.Vector3, body: THREE.Vector3) {
    for (const s of this.bikeHull) s.center.copy(bike);
    for (const s of this.bodyHull) s.center.copy(body);
  }

  /** bones have a little buffer of their own on the graphics card */
  dispose() {
    this.group.traverse((o) => {
      (o as THREE.SkinnedMesh).skeleton?.dispose();
      // or the renderer keeps what it knows about it
      o.dispose();
    });
  }

  /** 0 riding … 1 standing with a foot on the ground */
  private stand = 0;
  private fresh = true;

  setLod(l: number) {
    this.lod = l;
    // a shadow is a silhouette a few centimetres coarse: the simple versions throw it
    const c = l === 0 ? 1 : 2;
    for (const v of this.versions) {
      v.layers.main = v.lod === l;
      v.layers.cast = v.lod === c;
      v.mesh.visible = v.layers.main || v.layers.cast;
    }
    this.bikes.forEach((b, i) => (b.obj.visible = i === Math.min(l, this.bikes.length - 1)));
    this.bodies.forEach((b, i) => (b.obj.visible = i === Math.min(l, this.bodies.length - 1)));
  }
  get rig() {
    return this.bodies[Math.min(this.lod, this.bodies.length - 1)].rig;
  }
  get parts() {
    return this.bikes[Math.min(this.lod, this.bikes.length - 1)].parts;
  }

  update(s: BikeState, dt: number) {
    // versions nobody sees remember where they were a picture ago all the same: they may be shown in this one
    for (const v of this.versions) if (!v.layers.main && !v.layers.cast) (v.mesh as THREE.SkinnedMesh).skeleton.update();
    const down = s.mode === RiderMode.CRASH;
    if (down && !this.wasDown) this.fall(s);
    if (!down && this.wasDown) {
      this.rag = this.wreck = null;
      this.hipV.set(0, 0, 0);
      this.bob = this.bobV = 0;
      this.rock = this.rockV = this.dab = this.shiver = 0;
    }
    this.wasDown = down;
    if (down && this.rag && this.wreck) {
      this.tumble(s, dt);
      return;
    }
    const p = this.parts;
    const { rig } = this;
    this.group.position.set(s.x, s.y, s.z);
    this.group.quaternion.set(s.qx, s.qy, s.qz, s.qw);
    const k = Math.min(dt, 0.05);
    const ease = (rate: number) => 1 - Math.exp(-k * rate);
    const me = HABITS[s.id & 7];
    this.clock += dt;
    // nobody balances on the spot: whoever stands puts a foot down and leans on it
    const still = s.mode === RiderMode.WAIT || ((s.mode === RiderMode.FINISHED || s.mode === RiderMode.RIDE) && s.speed < 0.7 && s.pedal < 0.2 && s.onR);
    this.stand += ((still ? 1 : 0) - this.stand) * (dt > 0 ? 1 - Math.exp(-Math.min(dt, 0.05) * (still ? 6 : 15)) : 0);
    if (this.fresh && still) this.stand = 1;
    this.fresh = false;
    const st = this.stand < 0.004 ? 0 : this.stand;
    // at walking pace a bike cannot lean on the turn it is making: that needs speed
    let less = 0;
    if (s.speed < 6 && s.onR && !down) {
      const v = Math.max(0, s.speed);
      const lim = Math.atan((v * (0.44 * v + 1.1 * (1 - clamp01(v / 3.5)))) / 9.81) + 0.06;
      less = clamp(s.roll, -lim, lim) - s.roll;
    }
    // which foot: 1 the left one
    const post = -me.foot;
    // ------------------------------------------------ blows given and taken
    const e = this.swing(s, ease);
    const out = Math.max(0, e);
    const side = -s.attackSide; // model x of the attacked side
    this.reel(k, ease);
    // whoever is further away is reached with the whole body, and with the bike at last
    const stretch = lerp(0.3, 1, clamp01((Math.abs(this.mark.x) - 0.6) / 0.45));
    const lunge = out * s.attackSide * (this.armed === Weapon.KICK ? -0.05 : 0.17 * clamp01((Math.abs(this.mark.x) - 0.7) / 0.6)) - 0.13 * this.rock;
    if (st || less || lunge) this.group.quaternion.multiply(Q1.setFromAxisAngle(T1.set(0, 0, 1), less - 0.085 * st * post + lunge));
    this.tense += (this.ready - this.tense) * ease(3);
    // too restless to stand still: the bike rolls to and fro under a planted foot
    const roll = me.wait === 2 ? 0.075 * Math.sin(this.clock * 2.3 * me.pace) * st * (1 - 0.8 * this.tense) : 0;
    if (roll) this.group.position.addScaledVector(T1.set(0, 0, 1).applyQuaternion(this.group.quaternion), roll);
    this.group.updateMatrixWorld(true);
    T1.set(0, 0.8, 0).applyMatrix4(this.group.matrixWorld);
    this.hulls(T1, T1);

    // ------------------------------------------------ the bike itself
    const tr = s.trick;
    const spin = tr === Trick.BARSPIN || tr === Trick.TAILWHIP;
    const w = spin ? 0 : smoothstep(0, 1, s.trickT);
    const turn = spin ? smoothstep(0.05, 0.92, s.trickT) * Math.PI * 2 : 0;
    p.forkLower.position.y = s.compF * TRAVEL;
    rear(p, s.compR);
    p.wheelF.rotation.x = (s.wheelF + roll / 0.37) % (Math.PI * 2);
    p.wheelR.rotation.x = (s.wheelR + roll / 0.37) % (Math.PI * 2);
    this.corner(s, less, ease);
    const crank = this.cranks(s, k, st, me);
    this.flight(s, ease, me);
    p.crank.rotation.x = crank % (Math.PI * 2);
    p.pedalL.rotation.x = p.pedalR.rotation.x = -(crank % (Math.PI * 2));
    // 1 the left leg pushes … -1 the right one, times how hard
    const push = Math.cos(crank - 0.35) * this.sprint;
    let bar = s.steer + 0.27 * this.shiver * Math.sin(this.struck * 31);
    if (tr === Trick.X_UP) bar += 1.9 * w;
    if (tr === Trick.BARSPIN) bar += turn;
    this.bikeRoot.position.set(0, 0, 0);
    this.bikeRoot.quaternion.identity();
    if (tr === Trick.TAILWHIP) {
      // the frame goes round, bars and fork stay with the hands
      bar -= turn;
      Q1.setFromAxisAngle(p.steerAxis, turn);
      this.bikeRoot.quaternion.copy(Q1);
      this.bikeRoot.position.copy(p.steerAt).sub(T1.copy(p.steerAt).applyQuaternion(Q1));
    } else if (tr === Trick.TABLETOP) {
      Q1.setFromAxisAngle(Z, 1.25 * w).multiply(Q2.setFromAxisAngle(Y, 0.55 * w));
      this.bikeRoot.quaternion.copy(Q1);
      T2.set(0, 0.95, 0.05);
      this.bikeRoot.position.copy(T2).sub(T1.copy(T2).applyQuaternion(Q1));
      bar -= 0.7 * w;
    } else if (this.sprint > 0.004) {
      // whoever stands on the pedals pulls the bike under the foot that pushes: it swings away from it, on its tyres
      this.bikeRoot.quaternion.setFromAxisAngle(Z, push * 0.16 * me.swing);
    } else if (Math.abs(this.whip) > 0.004 && !tr) {
      // a long jump leaves time for a bit of show
      Q1.setFromAxisAngle(Z, 0.34 * this.whip).multiply(Q2.setFromAxisAngle(Y, 0.3 * this.whip));
      this.bikeRoot.quaternion.copy(Q1);
      T2.set(0, 0.9, 0);
      this.bikeRoot.position.copy(T2).sub(T1.copy(T2).applyQuaternion(Q1));
      bar -= 0.22 * this.whip;
    }
    p.steer.quaternion.copy(p.steerRest).multiply(Q1.setFromAxisAngle(Y, bar));
    this.bikeRoot.updateMatrixWorld(true);
    const inv = M1.copy(this.group.matrixWorld).invert();
    const local = (o: THREE.Object3D, out: THREE.Vector3) => out.setFromMatrixPosition(M2.multiplyMatrices(inv, o.matrixWorld));

    // ------------------------------------------------ where the body wants to be
    const air = s.mode === RiderMode.AIR;
    const cr = this.fold > 0 ? lerp(s.crouch, 0.66, this.fold) : lerp(s.crouch, -0.12, -this.fold);
    // the place the blow is meant for, as the leaning bike sees it
    HIT.copy(this.mark).applyAxisAngle(Z, -less - lunge);
    const kick = this.armed === Weapon.KICK;
    const slope = air ? 0 : clamp(s.pitch * 0.5, -0.3, 0.16);
    const wob = (1 - s.balance) * Math.sin(s.progress * 1.7 + s.wheelF * 0.21) * 0.14;
    // in a corner the bike is pushed down and the rider stays above it: hips to the outside, over the foot that carries the weight
    const lie = Math.sin(this.tilt);
    const deep = Math.abs(lie);
    // nobody ever keeps quite still on a moving bike
    const busy = 0.35 + 0.65 * clamp01(s.speed / 9);
    const beat = this.clock * Math.PI * 2 * me.pace;
    const fid = (0.6 * Math.sin(beat * 0.8 + s.id * 2.1) + 0.4 * Math.sin(beat * 0.47 + s.id)) * busy * (1 - st);
    const fid2 = (0.6 * Math.sin(beat * 0.63 + s.id * 1.3 + 2) + 0.4 * Math.sin(beat * 1.07 + s.id)) * busy * (1 - st);
    T1.set(
      0.29 * lie + wob + 0.06 * push + 0.024 * fid + out * side * stretch * (this.armed === Weapon.SHOVE ? 0.22 : 0.1) + 0.24 * this.rock,
      1.1 - 0.29 * cr + this.sprint * (0.055 + 0.015 * Math.cos(crank * 2 - 0.7)) - 0.03 * deep + me.hip + 0.014 * fid2,
      -0.43 - 0.13 * cr + (s.bodyZ > 0 ? 0.13 : 0.2) * s.bodyZ + slope + 0.16 * this.sprint + 0.018 * fid2,
    );
    // upright on the saddle until the lights count
    const sit = (me.wait === 1 || me.wait === 3) && this.tense < 0.5;
    if (tr === Trick.SUPERMAN) T1.lerp(T2.set(0, 1.4, -0.95), w);
    else if (tr === Trick.NO_FOOTER) T1.lerp(T2.set(0, 0.99, -0.36), w * 0.8);
    else if (tr === Trick.NO_HANDER) T1.lerp(T2.set(0, 1.04, -0.36), w);
    else if (tr === Trick.TAILWHIP) T1.lerp(T2.set(0, 1.16, -0.3), Math.sin(Math.min(1, s.trickT) * Math.PI));
    else if (tr === Trick.NAC_NAC || tr === Trick.CAN_CAN) T1.lerp(T2.set(tr === Trick.NAC_NAC ? 0.12 : -0.1, 1.12, -0.44), w);
    else if (tr === Trick.TABLETOP) T1.lerp(T2.set(-0.16, 1.1, -0.34), w);
    if (st) T1.lerp(T2.set(0.08 * post, sit ? 0.945 : 0.965 + 0.012 * Math.sin(beat * 0.5), sit ? -0.3 : -0.24 - roll * 0.5), st);
    // legs are springs: the hips lag behind when the bike is kicked up or dropped
    if (k > 0) {
      const vy = (s.y - this.lastY) / k;
      const jump = Math.abs(s.y - this.lastY) > 2;
      const acc = jump ? 0 : clamp((vy - this.lastVy) / k, -120, 120);
      this.lastVy = jump ? 0 : vy;
      this.lastY = s.y;
      this.bobV += (-acc * 0.75 - this.bob * 190 - this.bobV * 17) * k;
      this.bob = clamp(this.bob + this.bobV * k, -0.2, 0.13);
      const f = 1 - Math.exp(-k * 13);
      this.hip.lerp(T1, f);
    }
    const hip = HIP.copy(this.hip);
    hip.y += this.bob;

    // ------------------------------------------------ torso
    const lean = clamp(s.roll + less, -1.05, 1.05);
    let bend = 0.98 + 0.2 * cr + 0.1 * s.bodyZ - 0.16 * this.sprint + 0.1 * clamp01(s.speed / 26) + me.back + 0.02 * fid2;
    if (st) bend = lerp(bend, lerp([0.74, 0.34, 0.66, 0.42][me.wait], 0.86 + 0.5 * me.back, this.tense) + 0.015 * Math.sin(beat * 0.5 + s.id), st);
    if (tr === Trick.NO_HANDER) bend = lerp(bend, 0.42, w);
    if (tr === Trick.SUPERMAN) bend = lerp(bend, 1.52, w);
    if (tr === Trick.TABLETOP) bend = lerp(bend, 0.8, w);
    if (this.celebrate > 0) bend = lerp(bend, 0.25, this.celebrate);
    this.torso += (bend - this.torso) * (1 - Math.exp(-k * 14));
    const twist = -0.08 * lie - s.steer * 0.1 + 0.05 * push + (kick ? 0.1 : 0.45 * stretch) * e * side;
    // chest and hips turn about the spine towards the exit: that brings the outer elbow up and makes the inner arm long
    const wind = -0.34 * lie;
    // the body stays more upright than the bike in corners
    const stand = this.tilt * 0.62 + 0.08 * push + 0.05 * fid + out * side * (kick ? -0.3 : stretch * (this.armed === Weapon.SHOVE ? 0.5 : 0.3)) + 0.5 * this.rock;
    const pose = (out: THREE.Quaternion, pitch: number, roll: number, yaw: number, spin = 0) => out.setFromAxisAngle(Z, roll).multiply(Q2.setFromAxisAngle(Y, yaw)).multiply(Q3.setFromAxisAngle(X, pitch)).multiply(Q2.setFromAxisAngle(Y, spin));
    const root = rig.j.root;
    root.r.identity();
    root.q.copy(root.q0);
    root.p.copy(root.p0);
    const H = rig.j.hips;
    H.p.copy(hip);
    pose(Q1, this.torso * 0.62, -stand * 0.35, twist * 0.3, wind * 0.5);
    H.r.copy(Q1);
    H.q.copy(Q1).multiply(H.q0);
    pose(Q1, this.torso * 0.84, -stand * 0.65, twist * 0.6, wind * 0.8);
    rig.set('spine', Q1);
    pose(QC, this.torso * 1.02, -stand, twist, wind);
    rig.set('chest', QC);
    // how much each hand has let go of the bar, and where it goes instead
    for (const sd of [1, -1] as const) {
      const i = sd === 1 ? 0 : 1;
      const free = FREE[i];
      let off = 0;
      if (tr === Trick.NO_HANDER) {
        off = w;
        free.set(sd * 0.92, hip.y + 0.62, 0.1);
      } else if (tr === Trick.ONE_HANDER && sd === -1) {
        off = w;
        free.set(-0.86, hip.y + 0.72, 0.02);
      } else if (tr === Trick.BARSPIN) {
        off = smoothstep(0.02, 0.14, s.trickT) * (1 - smoothstep(0.84, 0.97, s.trickT));
        free.set(sd * 0.36, hip.y + 0.12, 0.02);
      }
      if (me.wait === 3 && sd === post && st > 0) {
        // relaxed, a hand on the thigh, until it gets serious
        off = st * (1 - smoothstep(0.1, 0.6, this.tense));
        free.set(sd * 0.24, hip.y + 0.13, hip.z + 0.36);
      }
      if (this.celebrate > 0) {
        off = this.celebrate;
        free.set(sd * 0.42, hip.y + 1.05 + 0.05 * Math.sin(s.progress), 0.12);
      }
      if (this.away > 0 && sd === side && !kick) {
        off = this.away;
        const back = Math.max(0, -e);
        if (this.armed === Weapon.BOTTLE) free.set(sd * 0.36, hip.y + 0.72 + 0.25 * e, -0.2 + 0.75 * out);
        // the stick comes down from above the shoulder; what arrives is its far end
        else if (this.armed === Weapon.STICK) free.set(sd * 0.5, hip.y + 0.6 + 0.4 * back, hip.z + 0.45 - 0.5 * back).lerp(T1.copy(HIT).add(T2.set(-sd * 0.5, 0.1, -0.06)), out);
        // drawn back beside the chest, then all the way to his shoulder
        else free.set(sd * 0.42, hip.y + 0.22 + 0.1 * back, hip.z + 0.62 - 0.3 * back).lerp(T1.copy(HIT).add(T2.set(-sd * 0.09, 0, 0)), out);
      }
      LOOSE[i] = off;
    }
    // fists stay on the bar: where an arm is too short, the body gives way
    const pull = T3.set(0, 0, 0);
    for (const sd of [1, -1, 1] as const) {
      const n = sd === 1 ? 'l' : 'r';
      rig.set(`clavicle_${n}` as BoneName, QC);
      rig.at(`upperarm_${n}` as BoneName, T4).add(pull);
      const d = local(sd === 1 ? p.gripL : p.gripR, T1).sub(T4);
      const far = d.length();
      const held = 1 - LOOSE[sd === 1 ? 0 : 1];
      if (far > REACH) pull.addScaledVector(d, (1 - REACH / far) * held);
      // and where the chest would lie on the bar, it makes room
      else if (far < 0.32) pull.addScaledVector(BACKUP, (0.32 - far) * 0.8 * held);
    }
    H.p.add(pull);
    rig.place('spine');
    rig.place('chest');
    // ------------------------------------------------ head: level, eyes on the way out of the corner
    // before the start they look at each other, never all at once
    const about = st * (1 - this.tense) * (me.wait === 1 ? 0.75 : 0.35) * clamp(Math.sin(this.clock * 0.55 * me.pace + s.id * 1.7) * 2.2, -1, 1);
    const want = lerp(clamp(s.yawRate * 0.42 - 0.12 * lie, -0.55, 0.55) + 0.05 * fid2, clamp(Math.atan2(HIT.x, Math.max(0.1, HIT.z + 0.35)), -1, 1), clamp01(Math.abs(e) * 1.4));
    this.look += (want - this.look) * ease(e !== 0 ? 16 : 7);
    this.idle += (about - this.idle) * ease(4);
    const gaze = clamp(-s.pitch * (air ? 0.55 : 0.35), -0.5, 0.55) + 0.05;
    const nod = 0.02 * Math.sin(s.progress * 3) * clamp01(s.speed / 15) + 0.035 * this.sprint * Math.cos(crank * 2) - 0.1 * this.fold;
    pose(QH, gaze + nod, -lean * (air ? 0.55 : 0.82) + me.head - 0.55 * this.rock, this.look + this.idle);
    // who rides with the helmet camera gets a calmer head: it leans a little, and does not look about by itself
    pose(QE, gaze, -lean * 0.55 - 0.2 * this.rock, this.look);
    Q1.copy(QC).slerp(QH, 0.45);
    rig.set('neck', Q1);
    rig.set('head', QH);

    // ------------------------------------------------ arms
    for (const sd of [1, -1] as const) {
      const n = sd === 1 ? 'l' : 'r';
      const grip = sd === 1 ? p.gripL : p.gripR;
      rig.set(`clavicle_${n}` as BoneName, QC);
      rig.place(`upperarm_${n}` as BoneName);
      const sh = rig.j[`upperarm_${n}` as BoneName].p;
      const g = local(grip, T1);
      const off = LOOSE[sd === 1 ? 0 : 1];
      const free = FREE[sd === 1 ? 0 : 1];
      const at = rig.points[`hold_${n}`];
      const hand = rig.j[`hand_${n}` as BoneName];
      // the fist sits on the bar: bar axis along the grip, knuckles following the forearm
      M2.multiplyMatrices(inv, grip.matrixWorld);
      const barX = T4.setFromMatrixColumn(M2, 0).normalize();
      const elbow = T5.copy(sh).add(g).multiplyScalar(0.5);
      // always a good way behind and above the bar, or the hand would not know which way to lie when the chest is right over it
      elbow.x += sd * 0.16;
      elbow.y += 0.1;
      elbow.z -= 0.14;
      const dir = elbow.sub(g).negate();
      dir.addScaledVector(barX, -dir.dot(barX)).normalize();
      handTurn(at, hand.p0, barX, dir, hand.r);
      if (off > 0) {
        // open air: the hand follows the forearm
        Q2.setFromUnitVectors(T5.copy(hand.p0).sub(rig.j[`forearm_${n}` as BoneName].p0).normalize(), T4.copy(free).sub(sh).normalize());
        hand.r.slerp(Q2, off);
      }
      const wrist = T4.copy(at ? at.local : v0).applyQuaternion(hand.r).negate();
      const target = T5.copy(g).lerp(free, off).add(wrist);
      // a hand that is not on the bar keeps clear of its own shoulder
      const gap = target.distanceTo(sh);
      if (off > 0 && gap < 0.26) target.z += (0.26 - gap) * 1.3;
      // elbows out and up as seen from the ground, the outer one highest; an arm that lets go hangs from its shoulder
      const pole = T1.set(sd, lerp(lerp(0.22 + 0.3 * sd * lie + me.elbow, -0.5, st * 0.75) - 0.4 * Math.max(0, this.fold), -0.35, off), lerp(-0.35, -0.6, off)).applyAxisAngle(Z, -this.tilt * 0.9 * (1 - off));
      // the arm of a blow goes sideways: its elbow stays behind
      if (sd === side && !kick) pole.lerp(T4.set(sd * 0.1, -0.35, -1), this.away);
      rig.limb(`upperarm_${n}` as BoneName, `forearm_${n}` as BoneName, `hand_${n}` as BoneName, target, pole, BACK);
      hand.q.copy(hand.r).multiply(hand.q0);
    }

    // ------------------------------------------------ legs
    for (const sd of [1, -1] as const) {
      const n = sd === 1 ? 'l' : 'r';
      const ped = local(sd === 1 ? p.pedalL : p.pedalR, T1);
      const foot = rig.j[`foot_${n}` as BoneName];
      const sole = rig.points[`sole_${n}`];
      let off = 0;
      const free = T2;
      let point = 0;
      if (tr === Trick.NO_FOOTER) {
        off = w;
        free.set(sd * 0.58, 0.58, 0.16);
        point = 0.35;
      } else if (tr === Trick.SUPERMAN) {
        off = w;
        free.set(sd * 0.11, hip.y - 0.02 + 0.03 * sd, hip.z - 0.84);
        point = 1.3;
      } else if (tr === Trick.CAN_CAN && sd === 1) {
        off = w;
        free.set(-0.56, 0.86, 0.22);
      } else if (tr === Trick.NAC_NAC && sd === -1) {
        off = w;
        free.set(0.52, 0.92, -0.72);
        point = 0.5;
      } else if (tr === Trick.TAILWHIP) {
        off = smoothstep(0.02, 0.16, s.trickT) * (1 - smoothstep(0.8, 0.96, s.trickT));
        free.set(sd * 0.2, 0.86, -0.3);
      }
      if (st && sd === post && !tr) {
        // on the way down and up again it swings clear of the pedal
        off = st;
        free.set(0.37 * post, 0.035 + 0.14 * st * (1 - st) * 4, 0.02 - roll);
        point = 0.03;
      }
      // a leg on the side the bike leans to has to stay clear of the ground
      const dip = Math.max(0, -this.tilt * sd) + 0.04;
      const clear = (x: number, y: number) => Math.max(y, (0.14 + Math.abs(x) * Math.sin(dip)) / Math.cos(dip));
      if (this.away > 0 && sd === side && kick) {
        // knee up, then the sole against his leg
        off = this.away;
        const x = HIT.x - sd * 0.1;
        free.set(sd * 0.3, 0.72 + 0.12 * Math.max(0, -e), 0.05).lerp(T4.set(x, clear(x, 0.72), HIT.z * 0.7 - 0.08), out);
      }
      if (this.dab > 0.004 && sd === this.side && !tr && !st) {
        // thrown off balance: this foot flies out to catch what the bike cannot
        const fly = this.dab * (1 - off);
        free.lerp(T4.set(sd * 0.56, clear(0.56, 0.4), 0.12 - 0.2 * this.dab), off > 0 ? 1 - off : 1);
        off = Math.max(off, fly);
      }
      const heel = -0.14 + 0.24 * (1 - this.rest) * Math.sin(crank + (sd === 1 ? 0 : Math.PI)) - 0.1 * cr;
      pose(Q1, lerp(heel, point, off), 0, sd * 0.12);
      if (tr === Trick.TABLETOP) Q1.premultiply(Q3.copy(this.bikeRoot.quaternion).slerp(q0, 0.45));
      foot.r.copy(Q1);
      const ank = T4.copy(sole ? sole.local : v0).applyQuaternion(Q1).negate();
      const target = T5.copy(ped).add(T3.set(0, 0.012, 0)).lerp(free, off).add(ank);
      // the inner knee points where the corner goes
      const pole = T1.set(sd * (0.3 + 0.25 * cr + 0.9 * Math.max(0, -sd * lie)), 0.12, 1);
      if (sd === side && kick) pole.lerp(T4.set(sd * 0.25, 1, 0.45), this.away);
      rig.limb(`thigh_${n}` as BoneName, `shin_${n}` as BoneName, `foot_${n}` as BoneName, target, pole, FRONT);
      foot.q.copy(foot.r).multiply(foot.q0);
    }
    rig.apply();
    this.props(s, e, side);
    const ey = rig.points.eye;
    this.headPos.copy(rig.j.head.p).applyMatrix4(this.group.matrixWorld);
    if (ey) {
      this.eye.copy(ey.local).applyQuaternion(rig.j.head.r).add(rig.j.head.p).applyMatrix4(this.group.matrixWorld);
      this.eyeQ.copy(this.group.quaternion).multiply(QE);
    }
  }

  /** How far the bike lies against the ground, and which foot carries the weight. */
  private corner(s: BikeState, less: number, ease: (rate: number) => number) {
    const roll = s.roll + less;
    let bank = 0;
    if (s.onF || s.onR) {
      this.ground.height(s.x, s.z, s.y + 0.4);
      if (this.ground.hit !== 3) {
        this.ground.normal(s.x, s.z, N3);
        bank = Math.atan2(N3.z * Math.sin(s.yaw) - N3.x * Math.cos(s.yaw), N3.y);
      }
    }
    // the part of the lean that a berm takes over; a slope to the wrong side takes over nothing
    const flat = roll - clamp(bank, Math.min(0, roll), Math.max(0, roll));
    this.tilt += (clamp(flat, -0.9, 0.9) - this.tilt) * ease(9);
    const want = s.mode === RiderMode.AIR ? 0 : Math.sign(roll) * smoothstep(0.24, 0.5, Math.abs(roll)) * lerp(0.35, 1, smoothstep(0.08, 0.35, Math.abs(this.tilt)));
    this.weight += (want - this.weight) * ease(9);
  }

  /**
   * The cranks as you see them. They turn with the race while there is something to gain; at speed and in corners the legs rest, level,
   * the favourite foot in front, or with the outer one at the bottom.
   */
  private cranks(s: BikeState, k: number, st: number, me: Habit) {
    const TWO = Math.PI * 2;
    const ease = (rate: number) => 1 - Math.exp(-k * rate);
    const d = s.crank - this.wasCrank;
    this.wasCrank = s.crank;
    this.pedals = s.pedal > 0.15 && Math.abs(this.weight) < 0.3 && (s.boosting || s.speed < (this.pedals ? 20.5 : 17.5));
    this.rest += ((this.pedals ? 0 : 1) - this.rest) * ease(9);
    const hard = s.pedal * (1 - Math.abs(this.weight)) * (1 - this.rest) * (s.boosting ? lerp(1, 0.7, smoothstep(12, 20, s.speed)) : 1 - smoothstep(11, 18, s.speed));
    this.sprint += (hard - this.sprint) * ease(6);
    if (Math.abs(d) < 2) this.turn += d * (1 - this.rest);
    const front = me.foot === 1 ? 0 : Math.PI;
    const level = Math.round((this.turn - front) / TWO) * TWO + front;
    // before the start the pedal under the foot stands high, ready for the first push
    const goal = level + (this.weight * me.foot * Math.PI) / 2 - 0.6 * st;
    this.turn += clamp((goal - this.turn) * ease(9), -10 * k, 10 * k) * this.rest;
    return this.turn;
  }

  /** What a body does in a jump: push off long, pull the bike up, reach for the ground again. */
  private flight(s: BikeState, ease: (rate: number) => number, me: Habit) {
    let want = 0;
    let show = 0;
    if (s.mode === RiderMode.AIR) {
      // seconds until the wheels touch down, as far as anybody up there can tell
      let t = 0.8;
      let above = 1;
      for (let q = 0.08; q < 0.8; q += 0.08) {
        const y = s.y + s.vy * q - 4.905 * q * q;
        const h = y - this.ground.height(s.x + s.vx * q, s.z + s.vz * q, y + 0.5);
        if (h <= 0) {
          t = q - (0.08 * -h) / Math.max(0.01, above - h);
          break;
        }
        above = h;
      }
      const long = Math.max(1 - smoothstep(0.16, 0.36, s.airTime), 1 - smoothstep(0.14, 0.4, t));
      want = lerp(1, -1, long);
      show = me.whip * smoothstep(0.35, 0.7, s.airTime) * smoothstep(0.35, 0.72, t) * (s.flipAcc * s.flipAcc + s.spinAcc * s.spinAcc < 0.5 ? 1 : 0);
    }
    this.fold += (want - this.fold) * ease(want === 0 ? 16 : 9);
    this.whip += (show - this.whip) * ease(show === 0 ? 8 : 5);
  }

  /** What the blow of this rider is meant for, a point in the world; null when nobody is there. Before every update() of a swing. */
  aim(at: THREE.Vector3 | null) {
    this.hasMark = !!at;
    if (at) this.meant.copy(at);
  }
  /** This rider has been hit and is thrown to one side: 1 his left, -1 his right. */
  hit(side: number, weapon: Weapon) {
    // the same blow, heard of twice
    if (this.struck < 0.12) return;
    this.rockV += side * 21 * THROW[weapon];
    this.struck = 0;
    this.shiver = 1;
    if (this.dab < 0.1) this.side = side;
  }
  /** how far the arm (or leg) of a swing is out: -0.4 drawn back … 1 there */
  private swing(s: BikeState, ease: (rate: number) => number) {
    const t = s.attackT;
    if (t < 0) {
      this.swung = -1;
      this.away = 0;
      return 0;
    }
    this.away = smoothstep(0, 0.055, t) * (1 - smoothstep(0.32, SWING.end, t));
    const fresh = this.swung < 0 || t < this.swung;
    this.swung = t;
    // whoever climbs a step on the ladder in the middle of a swing finishes it the way it began
    if (fresh) this.armed = s.weapon;
    const side = -s.attackSide;
    // nobody there: a blow into thin air at arm's length
    if (this.hasMark) T1.copy(this.meant).sub(this.group.position).applyQuaternion(Q1.copy(this.group.quaternion).invert());
    else if (fresh) T1.set(side * 1.05, 1.2, 0.05);
    else T1.copy(this.mark);
    // whoever is half behind gets it as far round as a rider can turn, not through the rider's own body
    T1.x = side * Math.max(0.62, side * T1.x);
    T1.z = clamp(T1.z, this.armed === Weapon.KICK ? -0.3 : -0.45, 0.9);
    this.mark.lerp(T1, fresh ? 1 : ease(30));
    return strikeCurve(t);
  }
  /** What a blow does to whoever took it, dying out. */
  private reel(k: number, ease: (rate: number) => number) {
    this.struck += k;
    this.rockV += (-this.rock * 190 - this.rockV * 9) * k;
    this.rock = clamp(this.rock + this.rockV * k, -1.3, 1.3);
    this.shiver *= Math.exp(-k * 5.5);
    this.dab += ((this.struck < 0.3 ? 1 : 0) - this.dab) * ease(this.struck < 0.3 ? 20 : 11);
  }

  private props(s: BikeState, e: number, side: number) {
    const hold = (o: THREE.Object3D | null, on: boolean) => {
      if (!o) return;
      o.visible = on;
      if (!on) return;
      const n = side === 1 ? 'l' : 'r';
      const { rig } = this;
      const h = rig.j[`hand_${n}` as BoneName];
      const at = rig.points[`hold_${n}`];
      if (o.parent !== this.group) this.group.add(o);
      o.position.copy(at ? at.local : v0).applyQuaternion(h.r).add(h.p);
      if (o === this.stick) {
        // over the shoulder at first, at the end it points at whoever it is meant for
        const out = Math.max(0, e);
        T1.set(side * 0.35, 0.75, -0.55).lerp(T2.copy(HIT).sub(o.position).normalize(), out).normalize();
        o.quaternion.setFromUnitVectors(Y, T1);
      } else o.quaternion.setFromAxisAngle(Z, side * (0.4 + 1.3 * Math.max(0, e))).multiply(Q1.setFromAxisAngle(X, 0.7));
    };
    hold(this.stick, this.armed === Weapon.STICK && s.attackT >= 0);
    hold(this.bottle, this.armed === Weapon.BOTTLE && s.attackT >= 0 && s.attackT < 0.17);
  }

  // -------------------------------------------------------------------- falling
  private fall(s: BikeState) {
    const { rig } = this;
    const dt = 1 / 120;
    const m = this.group.matrixWorld;
    const vel = v().set(s.vx, s.vy, s.vz);
    const r = new Verlet(RAG.length);
    const rnd = (i: number) => (Math.abs(Math.sin((s.crashSeed + 1) * (i + 3) * 78.233)) * 43758.5453) % 1;
    const over = 2.2 + rnd(1) * 3.5;
    const roll = (rnd(2) - 0.5) * 5;
    RAG.forEach(([, b], i) => {
      const pos = v().copy(rig.j[b].p).applyMatrix4(m);
      // thrown over the bars, turning
      const rel = v().copy(rig.j[b].p).sub(T1.set(0, 0.9, 0));
      const spin = v().set(over, roll * 0.4, roll).cross(rel).applyQuaternion(this.group.quaternion);
      r.put(i, pos, v().copy(vel).multiplyScalar(0.92).add(spin).add(T2.set(0, 1.6, 0)), dt);
      r.rad[i] = i === 2 ? 0.14 : i < 2 ? 0.13 : 0.06;
    });
    const L: [number, number][] = [
      [0, 1], [1, 2], [1, 3], [1, 6], [3, 6], [3, 4], [4, 5], [6, 7], [7, 8], [0, 9], [0, 12], [9, 12], [9, 10], [10, 11], [12, 13], [13, 14],
      [0, 3], [0, 6], [1, 9], [1, 12], [2, 3], [2, 6],
    ];
    for (const [a, b] of L) r.stick(a, b);
    // joints that must not fold flat or cross
    for (const [a, b, k] of [[0, 2, 0.75], [4, 1, 0.6], [7, 1, 0.6], [10, 13, 0.45], [11, 0, 0.42], [14, 0, 0.42], [5, 8, 0.25], [10, 1, 0.5], [13, 1, 0.5]] as const) r.stick(a, b, k, true);
    this.rag = r;

    const w = new Verlet(7);
    const pts = [v().set(0, 0.37, 0.63), v().set(0, 0.37, -0.63), v().set(0.38, 1.02, 0.2), v().set(-0.38, 1.02, 0.2), v().set(0, 0.82, -0.32), v().set(0.12, 0.34, -0.19), v().set(-0.12, 0.34, -0.19)];
    this.wreckRest = pts;
    pts.forEach((c, i) => {
      const rel = v().copy(c).sub(T1.set(0, 0.55, 0));
      const spin = v().set(-over * 0.7 + rnd(3) * 2, roll * 0.8, -roll * 1.2 + (rnd(4) - 0.5) * 6).cross(rel).applyQuaternion(this.group.quaternion);
      w.put(i, v().copy(c).applyMatrix4(m), v().copy(vel).multiplyScalar(0.78).add(spin).add(T2.set((rnd(5) - 0.5) * 2, 1.2, 0)), dt);
      w.rad[i] = i < 2 ? 0.36 : 0.05;
    });
    for (let a = 0; a < 7; a++) for (let b = a + 1; b < 7; b++) w.stick(a, b);
    // bar ends and pedals are steel, the rest is rubber and cloth
    w.onDrag = (i, vx, vy, vz, hit) => i > 1 && i !== 4 && this.onScrape?.(w.p[i * 3], w.p[i * 3 + 1] - w.rad[i], w.p[i * 3 + 2], vx, vy, vz, hit, dt);
    this.wreck = w;
    this.acc = 0;
  }

  private acc = 0;
  private tumble(s: BikeState, dt: number) {
    const r = this.rag!;
    const w = this.wreck!;
    this.acc = Math.min(0.06, this.acc + dt);
    while (this.acc >= 1 / 120) {
      this.acc -= 1 / 120;
      r.step(this.ground, 1 / 120, 0.16, 0.18);
      w.step(this.ground, 1 / 120, 0.1, 0.3);
    }
    void s;
    this.group.position.set(0, 0, 0);
    this.group.quaternion.identity();
    this.group.updateMatrixWorld(true);
    // ---- body
    const { rig } = this;
    const P = (i: number, o: THREE.Vector3) => r.get(i, o);
    const pelvis = P(0, v());
    const chest = P(1, v());
    const hiL = P(9, v());
    const hiR = P(12, v());
    const shL = P(3, v());
    const shR = P(6, v());
    const basis = (up: THREE.Vector3, left: THREE.Vector3, out: THREE.Quaternion) => {
      const y = up.normalize();
      const x = left.addScaledVector(y, -left.dot(y)).normalize();
      const z = v().crossVectors(x, y);
      return out.setFromRotationMatrix(M1.makeBasis(x, y, z));
    };
    const root = rig.j.root;
    root.r.identity();
    root.p.copy(root.p0);
    root.q.copy(root.q0);
    const H = rig.j.hips;
    H.p.copy(pelvis);
    basis(v().copy(chest).sub(pelvis), v().copy(hiL).sub(hiR), H.r);
    H.q.copy(H.r).multiply(H.q0);
    basis(v().copy(chest).sub(pelvis), v().copy(shL).sub(shR), QC);
    Q1.copy(H.r).slerp(QC, 0.5);
    rig.set('spine', Q1);
    rig.set('chest', QC);
    const head = P(2, v());
    basis(v().copy(head).sub(chest), v().copy(shL).sub(shR), QH);
    Q1.copy(QC).slerp(QH, 0.5);
    rig.set('neck', Q1);
    rig.set('head', QH);
    const arm = (sd: number, n: 'l' | 'r', iE: number, iH: number) => {
      rig.set(`clavicle_${n}` as BoneName, QC);
      rig.place(`upperarm_${n}` as BoneName);
      const a = rig.j[`upperarm_${n}` as BoneName].p;
      const el = P(iE, v());
      const ha = P(iH, v());
      const pole = v().copy(el).sub(v().copy(a).add(ha).multiplyScalar(0.5));
      if (pole.lengthSq() < 1e-4) pole.set(sd, 0, 0);
      rig.limb(`upperarm_${n}` as BoneName, `forearm_${n}` as BoneName, `hand_${n}` as BoneName, ha, pole.normalize(), BACK);
      const h = rig.j[`hand_${n}` as BoneName];
      h.r.copy(rig.j[`forearm_${n}` as BoneName].r);
      h.q.copy(h.r).multiply(h.q0);
    };
    arm(1, 'l', 4, 5);
    arm(-1, 'r', 7, 8);
    const leg = (n: 'l' | 'r', iK: number, iF: number) => {
      rig.place(`thigh_${n}` as BoneName);
      const a = rig.j[`thigh_${n}` as BoneName].p;
      const kn = P(iK, v());
      const fo = P(iF, v());
      const pole = v().copy(kn).sub(v().copy(a).add(fo).multiplyScalar(0.5));
      if (pole.lengthSq() < 1e-4) pole.copy(FRONT).applyQuaternion(H.r);
      rig.limb(`thigh_${n}` as BoneName, `shin_${n}` as BoneName, `foot_${n}` as BoneName, fo, pole.normalize(), FRONT);
      const f = rig.j[`foot_${n}` as BoneName];
      f.r.copy(rig.j[`shin_${n}` as BoneName].r);
      f.q.copy(f.r).multiply(f.q0);
    };
    leg('l', 10, 11);
    leg('r', 13, 14);
    rig.apply();
    this.headPos.copy(head);
    this.eye.copy(head);
    // ---- bike: best rigid fit from its points
    const c = [0, 1, 2, 3, 4].map((i) => w.get(i, v()));
    const fwd = v().copy(c[0]).sub(c[1]).normalize();
    const left = v().copy(c[2]).sub(c[3]);
    left.addScaledVector(fwd, -left.dot(fwd)).normalize();
    const up = v().crossVectors(fwd, left);
    this.bikeRoot.quaternion.setFromRotationMatrix(M1.makeBasis(left, up, fwd));
    const mid = v().copy(c[0]).add(c[1]).multiplyScalar(0.5);
    this.bikeRoot.position.copy(mid).sub(T1.set(0, 0.37, 0).applyQuaternion(this.bikeRoot.quaternion));
    this.parts.wheelF.rotation.x += dt * 9;
    this.bikeRoot.updateMatrixWorld(true);
    this.hulls(mid, pelvis);
    void this.wreckRest;
    if (this.stick) this.stick.visible = false;
    if (this.bottle) this.bottle.visible = false;
  }

  /** hardest knock since last asked, m/s */
  takeThump() {
    const t = Math.max(this.rag?.thump ?? 0, this.wreck?.thump ?? 0);
    if (this.rag) this.rag.thump = 0;
    if (this.wreck) this.wreck.thump = 0;
    return t;
  }
  /** where the camera should look while the rider is down */
  bodyCentre(o: THREE.Vector3) {
    if (this.rag) return this.rag.get(1, o);
    return o.copy(this.group.position).add(T1.set(0, 1, 0));
  }
}

const v0 = new THREE.Vector3();
const q0 = new THREE.Quaternion();
/** Rotation (from rest) that lays the fist's bar axis along `axis` with the knuckles pointing along `dir`. */
function handTurn(at: { rest: THREE.Vector3; quat: THREE.Quaternion; local: THREE.Vector3 } | undefined, wrist0: THREE.Vector3, axis: THREE.Vector3, dir: THREE.Vector3, out: THREE.Quaternion) {
  if (!at) return out.identity();
  const x0 = H1.set(1, 0, 0).applyQuaternion(at.quat);
  const d0 = H2.copy(at.rest).sub(wrist0);
  d0.addScaledVector(x0, -d0.dot(x0)).normalize();
  const n0 = H3.crossVectors(x0, d0);
  HA.makeBasis(x0, d0, n0);
  const n1 = H4.crossVectors(axis, dir);
  HB.makeBasis(axis, dir, n1);
  return out.setFromRotationMatrix(HB.multiply(HA.transpose()));
}
const H1 = v(), H2 = v(), H3 = v(), H4 = v();
const HA = new THREE.Matrix4(), HB = new THREE.Matrix4();
