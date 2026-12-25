/** One race on screen: the simulation, a view of every rider, and one to four cameras. */
import * as THREE from 'three/webgpu';
import { DS } from '../../shared/line.ts';
import { clamp, clamp01, smoothstep, lerp } from '../../shared/math.ts';
import { newBrain, think, type Brain } from '../../shared/ai.ts';
import { DT } from '../../shared/bike.ts';
import { Sim, SWING, WEAPONS } from '../../shared/race.ts';
import { type BikeState, emptyInput, type GameEvent, newBikeState, type RaceConfig, RiderMode, type RiderLook, Weapon } from '../../shared/types.ts';
import { RideCamera } from '../render/camera.ts';
import type { Level } from '../render/gfx.ts';
import { handProps, type Models } from '../render/models.ts';
import { type Dresser, type Kit, kitOf, uMud } from '../render/dress.ts';
import { type Feel, feel, newFeel, soil } from '../render/feel.ts';
import { RiderView, setLinkage } from '../render/riderview.ts';
import { blurOf, Spin } from '../render/spin.ts';
import type { View } from '../render/view.ts';
import type { Ghost } from './ghost.ts';
import { lerpState } from './lerpstate.ts';
import type { Stage } from './stage.ts';

const D = new THREE.Vector3();
const [H1, H2, H3, H4, H5] = Array.from({ length: 5 }, () => new THREE.Vector3());
const Q = new THREE.Quaternion();
export interface RiderSet {
  bikes: THREE.Object3D[];
  bodies: THREE.Object3D[];
  kit: Kit;
}

/** seconds */
export const OPENING = 7.1;

/** How much of rider `me` disappears behind `s` for somebody who looks from `p`: 0 … 1. He is taken as an upright body, hips to helmet. */
export function hides(p: { x: number; y: number; z: number }, me: BikeState, s: BikeState): number {
  const ax = me.x - p.x;
  const az = me.z - p.z;
  const far = Math.hypot(ax, az) || 1;
  const x = s.x - p.x;
  const z = s.z - p.z;
  const along = (x * ax + z * az) / far;
  if (along < 0.3 || along > far - 0.9) return 0;
  const aside = Math.abs(x * az - z * ax) / far;
  // height of the line of sight where he is
  const line = p.y + ((me.y + 1 - p.y) * along) / far;
  const above = Math.max(0, line - s.y - 1.7, s.y + 0.6 - line);
  return smoothstep(0.85, 0.35, Math.hypot(aside, above));
}

/** Where a rider on a bike is thick: height, forward, radius. Both wheels, hips, helmet. */
const BULK = [[0.37, 0.6, 0.37], [0.37, -0.6, 0.37], [1.0, -0.25, 0.3], [1.62, 0.12, 0.2]] as const;

export class Race3D {
  readonly stage: Stage;
  readonly sim: Sim;
  readonly cfg: RaceConfig;
  readonly riders: RiderView[] = [];
  readonly cams: RideCamera[] = [];
  /** interpolated states for this frame */
  readonly shown: BikeState[] = [];
  private readonly prev: BikeState[] = [];
  /** autopilots for human riders, for demos and tests */
  readonly pilots: (Brain | null)[] = [];
  private acc = 0;
  time = 0;
  slow = 1;
  readonly looks: RiderLook[];
  back: boolean[] = [];
  /** bottles in the air */
  private readonly flying: THREE.Object3D[] = [];
  private readonly kits: Kit[];
  private readonly feels: Feel[] = [];
  private readonly suns: number[] = [];
  /** the wheels of everybody, as they look when they turn fast */
  private readonly spin: Spin;
  /** whom the swing of each rider is meant for (-1 nobody), and how far it was a picture ago */
  private readonly foes: { who: number; t: number }[] = [];

  constructor(stage: Stage, cfg: RaceConfig, looks: RiderLook[], kinds: ('human' | 'bot' | 'remote')[], seed: number, sets: RiderSet[]) {
    this.stage = stage;
    this.cfg = cfg;
    this.looks = looks;
    this.kits = sets.map((q) => q.kit);
    this.sim = new Sim(stage.world, { mode: cfg.mode, difficulty: cfg.difficulty, fighting: cfg.fighting, seed, riders: kinds, names: looks.map((l) => l.name) }, stage.ground);
    kinds.forEach((k, i) => {
      const v = new RiderView(stage.ground, sets[i].bikes, sets[i].bodies);
      this.riders.push(v);
      v.onScrape = (x, y, z, vx, vy, vz, hit, dt) => stage.particles.sparks.scrape(x, y, z, vx, vy, vz, hit, this.shown[i].surface, dt, i);
      const h = handProps();
      v.stick = h.stick;
      v.bottle = h.bottle;
      stage.scene.add(v.group);
      this.shown.push({ ...this.sim.riders[i].s });
      this.prev.push(newBikeState(i));
      this.pilots.push(null);
      this.foes.push({ who: -1, t: -1 });
      this.feels.push(newFeel());
      if (k === 'human') {
        this.cams.push(new RideCamera(stage.ground));
        this.back.push(false);
      }
    });
    this.spin = new Spin((kinds.length + 1) * 2, stage.sky.sunDir, uMud);
    stage.scene.add(this.spin.mesh);
    for (let i = 0; i < 6; i++) {
      const b = handProps().bottle;
      b.scale.setScalar(1.35);
      b.visible = false;
      this.flying.push(b);
      stage.scene.add(b);
    }
    if (!this.cams.length) {
      this.cams.push(new RideCamera(stage.ground));
      this.back.push(false);
    }
  }

  /** One bike and one body per rider, painted in their colours. */
  static async sets(models: Models, dresser: Dresser, looks: RiderLook[], ghost = false): Promise<RiderSet[]> {
    const s = await models.riderSet();
    const { clone } = await import('three/addons/utils/SkeletonUtils.js');
    const bikeMats = s.real.bike ? await dresser.bikeMaterials() : null;
    const bodyMats = s.real.rider ? await dresser.bodyMaterials(s.meta) : null;
    setLinkage(dresser.rig);
    return looks.map((l) => {
      const kit = kitOf(l);
      const bikes = s.bikes.map((b) => clone(b));
      const bodies = s.bodies.map((b) => clone(b));
      if (bikeMats) bikes.forEach((b) => dresser.wear(b, bikeMats, kit));
      if (bodyMats) bodies.forEach((b) => dresser.wear(b, bodyMats, kit));
      if (bikeMats && bodyMats) for (const b of [...bikes, ...bodies]) dresser.glaze(b, ghost);
      return { bikes, bodies, kit };
    });
  }

  autopilot(i: number, difficulty: 0 | 1 | 2 | 3 = 2) {
    this.pilots[i] = newBrain(i, difficulty, 99);
  }

  /** Advance the race. Input for human riders must already be in sim.riders[i].in. Returns what happened. */
  update(dt: number): GameEvent[] {
    const d = Math.min(0.1, dt) * this.slow;
    this.time += d;
    this.acc += d;
    const out: GameEvent[] = [];
    while (this.acc >= DT) {
      this.acc -= DT;
      this.sim.riders.forEach((r, i) => {
        Object.assign(this.prev[i], r.s);
        const b = this.pilots[i];
        if (b) {
          if (this.sim.phase === 'race') think(b, r, this.stage.ground, this.sim.riders, DT, this.sim.time, this.cfg.fighting);
          else Object.assign(r.in, emptyInput());
        }
      });
      this.sim.step();
      if (this.sim.events.length) out.push(...this.sim.takeEvents());
    }
    const t = this.acc / DT;
    this.sim.riders.forEach((r, i) => {
      // riders from the network are already smooth in time; blending them with old steps would make them shake
      if (this.sim.remote[i]) Object.assign(this.shown[i], r.s);
      else lerpState(this.prev[i], r.s, t, this.shown[i]);
    });
    for (const e of out) if (e.t === 'hit' && !e.down) this.struck(e.id, e.by, e.side, e.weapon);
    this.pose(d);
    this.haunt(d);
    this.flying.forEach((o, i) => {
      const b = this.sim.bottles[i];
      o.visible = !!b;
      if (!b) return;
      o.position.set(b.x, b.y, b.z);
      o.rotation.set(b.t * 17, b.t * 5, i);
    });
    return out;
  }

  /** How much of the sky a place sees, by the same measure as the ground there (terrain.ts): less under trees and between walls. */
  private skyAt(x: number, z: number) {
    const { maps, world } = this.stage;
    const h = world.hf;
    const i = Math.round((x - h.x0) * 2);
    const j = Math.round((z - h.z0) * 2);
    const open = i < 0 || j < 0 || i >= h.nx || j >= h.nz ? 1 : maps.shape[(j * h.nx + i) * 4 + 2] / 255;
    return lerp(0.34, 1, open) * lerp(1, 0.34, this.stage.canopyAt(x, z));
  }
  /** Rider `id` is thrown away from whoever hit him to that side. */
  private struck(id: number, by: number, side: number, weapon: Weapon) {
    const turned = Math.cos((this.shown[by]?.yaw ?? 0) - this.shown[id].yaw) < 0 ? -1 : 1;
    this.riders[id].hit(-side * turned, weapon);
  }
  /** Points a swing at the shoulder of the nearest rider on that side. `blind`: nobody reports the blows, so the pictures have to tell. */
  private aim(i: number, blind: boolean) {
    const s = this.shown[i];
    const f = this.foes[i];
    const was = f.t;
    f.t = s.attackT;
    if (s.attackT < 0 || s.weapon === Weapon.BOTTLE) return this.riders[i].aim(null);
    const sy = Math.sin(s.yaw);
    const cy = Math.cos(s.yaw);
    const near = (o: BikeState, reach: number) => {
      const x = o.x - s.x;
      const z = o.z - s.z;
      const ahead = Math.abs(x * sy + z * cy);
      const side = (z * sy - x * cy) * s.attackSide;
      return o === s || o.mode === RiderMode.CRASH || Math.abs(o.y - s.y) > 1.7 || side < 0.05 || side > reach || ahead > 1.6 ? 1e9 : side + ahead * 0.6;
    };
    if (was < 0 || s.attackT < was || f.who < 0) {
      f.who = -1;
      let best = 1e9;
      this.shown.forEach((o, k) => {
        const g = near(o, 2.4);
        if (g < best) {
          best = g;
          f.who = k;
        }
      });
    }
    const o = this.shown[f.who];
    if (!o || o.mode === RiderMode.CRASH) return this.riders[i].aim(null);
    const turned = Math.cos(s.yaw - o.yaw) < 0 ? -1 : 1;
    // the shoulder on this side, where it is now: his posture is a picture old, the place he is at is not
    D.copy(this.riders[f.who].rig.j[s.attackSide * turned > 0 ? 'upperarm_l' : 'upperarm_r'].p).applyQuaternion(Q.set(o.qx, o.qy, o.qz, o.qw));
    this.riders[i].aim(D.set(D.x + o.x, D.y + o.y, D.z + o.z));
    if (blind && was < SWING.hit && s.attackT >= SWING.hit && s.attackT < SWING.to + 0.1 && near(o, WEAPONS[s.weapon].reach) < 1e9) this.struck(f.who, i, s.attackSide, s.weapon);
  }
  /** Bikes and bodies follow the states on show. */
  private pose(d: number, replay = false) {
    this.riders.forEach((v, i) => {
      const s = this.shown[i];
      this.aim(i, replay || this.sim.remote[i]);
      const kit = this.kits[i];
      if (kit) kit.dirt = soil(kit.dirt, s, d, this.rain);
      // a lamp lights the trail, not the back of whoever wears it: at night the players get more of the moon than nature gives them
      const moon = !this.stage.look.sky.night ? 1 : this.sim.opts.riders[i] === 'human' ? 2.7 : 1.5;
      if (kit) kit.sky += (this.skyAt(s.x, s.z) * moon - kit.sky) * (1 - Math.exp(-d * 6));
      const fin = s.mode === RiderMode.FINISHED && this.sim.place(i) <= 3 ? 1 : 0;
      v.celebrate += (fin - v.celebrate) * (1 - Math.exp(-d * 4));
      v.ready = this.sim.phase === 'grid' ? 0 : 1;
      v.update(s, d);
      this.sense(v, s, this.feels[i], kit, i, d);
      const p = this.stage.foliage.uPush.array[i] as THREE.Vector4;
      if (i < 8) p.set(s.x, s.y, s.z, s.mode === RiderMode.AIR ? 0 : 1);
      if (this.stage.sky.lamps) this.shine(i, d);
    });
    this.stage.sky.lamps?.flush();
    this.spin.flush();
  }
  /** where each rider's lamps point, and how far along his line he is */
  private readonly beams: { to: THREE.Vector3; k: number; line: number }[] = [];
  /**
   * Lamps follow the bars and the head; a player's own lamp also looks where the trail goes: through the bend, and down to the landing
   * while still in the air. That is what makes a night race easy to ride.
   */
  private shine(i: number, d: number) {
    const s = this.shown[i];
    const v = this.riders[i];
    const w = this.stage.world;
    const first = !this.beams[i];
    const b = (this.beams[i] ??= { to: new THREE.Vector3(Math.sin(s.yaw), -0.1, Math.cos(s.yaw)), k: 0, line: -1 });
    const L = w.lines[s.line] ?? w.lines[0];
    const far = (k: number) => (L.x[k] - s.x) ** 2 + (L.z[k] - s.z) ** 2;
    if (b.line !== L.id || far(Math.min(b.k, L.n - 1)) > 900) {
      b.line = L.id;
      b.k = 0;
      for (let k = 0; k < L.n; k += 6) if (far(k) < far(b.k)) b.k = k;
    }
    while (b.k < L.n - 1 && far(b.k + 1) < far(b.k)) b.k++;
    while (b.k > 0 && far(b.k - 1) < far(b.k)) b.k--;
    const sp = Math.max(0, s.speed);
    const reach = 11 + Math.min(24, sp * 0.95);
    const down = s.mode === RiderMode.CRASH;
    // over the bars
    const yaw = s.yaw + s.steer * 0.7 + clamp(s.yawRate * 0.3, -0.4, 0.4);
    const head = v.headPos;
    H1.set(s.x + Math.sin(yaw) * reach, 0, s.z + Math.cos(yaw) * reach);
    const t = Math.min(L.n - 1, b.k + Math.round(reach / DS));
    const along = Math.cos(L.yaw[b.k] - s.yaw);
    // a lamp that knows the way: nearly all of it on the trail, nothing when somebody rides off or back up the hill
    const k = clamp01((along - 0.2) / 0.5) * clamp01((14 - Math.sqrt(far(b.k))) / 8) * 0.8 * (t > b.k + 8 ? 1 : 0);
    H1.x = lerp(H1.x, L.x[t], k);
    H1.z = lerp(H1.z, L.z[t], k);
    H1.y = this.stage.ground.height(H1.x, H1.z, s.y + 3) + 0.35;
    H1.sub(head).normalize();
    b.to.lerp(H1, first ? 1 : 1 - Math.exp(-d * (down ? 1.5 : 9))).normalize();
    const lay = down ? 0.55 : 1;
    // on top of the helmet, below the bar, under the saddle
    H2.set(0, 0.17, 0.09).applyQuaternion(v.eyeQ).add(head);
    H3.set(0, 1.02, 0.52).applyMatrix4(v.group.matrixWorld);
    H4.set(0, 0.86, -0.52).applyMatrix4(v.group.matrixWorld);
    H5.set(-Math.sin(s.yaw), 0, -Math.cos(s.yaw));
    this.stage.sky.lamps!.ride(i, lay, this.sim.opts.riders[i] === 'human', H2, H3, H4, b.to, H5, 27 + sp * 0.75);
  }
  private get rain() {
    const w = this.stage.look.weather;
    return w?.kind === 'rain' ? w.wet : 0;
  }
  /** water on a hot disc, 0 … 1 */
  onSteam: ((x: number, y: number, z: number, power: number) => void) | null = null;
  /** Hands on what this rider's machine and clothes have been through to those who draw it. */
  private sense(v: RiderView, s: BikeState, f: Feel, kit: Kit | undefined, i: number, d: number) {
    const w = this.stage.look.weather;
    const was = f.soak;
    feel(f, s, d, w ? Math.hypot(...w.wind) : 0, this.rain);
    if (!kit) return;
    kit.soak = Math.max(f.soak, this.rain * 0.8);
    kit.blurF = blurOf(f.rateF);
    kit.blurR = blurOf(f.rateR);
    kit.heat = f.heat;
    kit.wind = f.wind;
    kit.flap = f.flap;
    kit.flapWas = f.flapWas;
    kit.rough = f.rough;
    kit.beat = f.beat;
    kit.beatWas = f.beatWas;
    kit.chain = f.chain;
    kit.chainWas = f.chainWas;
    // (nobody sees it while the spokes stand still)
    const sun = Math.max(kit.blurF, kit.blurR) > 0 ? this.stage.particles.sunAt(s.x, s.z, s.y + 0.4) : 1;
    this.suns[i] = (this.suns[i] ?? sun) + (sun - (this.suns[i] ?? sun)) * (1 - Math.exp(-d * 14));
    const p = v.parts;
    // smoke when they are really hot; in the rain and in a creek steam, much sooner
    const water = Math.max(this.rain, f.soak > was && f.soak > 0.05 && !this.rain ? 1 : 0);
    const hot = smoothstep(water ? 0.28 : 0.62, water ? 0.7 : 1.05, f.heat);
    if (hot > 0 && d > 0 && v.group.visible && Math.random() < d * 38 * hot) {
      const m = (Math.random() < 0.55 ? p.wheelF : p.wheelR).matrixWorld.elements;
      this.stage.particles.wisp(m[12] + m[0] * 0.05, m[13] + 0.08, m[14] + m[2] * 0.05, s.vx, s.vz, 0.4 + 0.6 * hot, water > 0);
      if (water && Math.random() < 0.08) this.onSteam?.(m[12], m[13], m[14], hot);
    }
    const more = { clear: v.group.visible ? kit.clear : 1, heat: f.heat, dirt: Math.min(0.9, kit.dirt * 0.7), sky: kit.sky, sun: this.suns[i] };
    this.spin.set(i * 2, { at: p.wheelF.matrixWorld, rate: f.rateF, rear: false, ...more });
    this.spin.set(i * 2 + 1, { at: p.wheelR.matrixWorld, rate: f.rateR, rear: true, ...more });
  }
  /** Show recorded states instead of racing on. `jump`: a cut in time, nothing may fly across the picture. */
  play(states: BikeState[], dt: number, jump: boolean) {
    const d = Math.min(0.1, dt);
    this.time += d;
    states.forEach((q, i) => this.shown[i] && Object.assign(this.shown[i], q, { id: i }));
    if (jump) {
      this.feels.forEach((f) => (f.fresh = true));
      this.cams.forEach((c) => c.cut());
      this.shot.until = 0;
    }
    this.pose(d, true);
    for (const o of this.flying) o.visible = false;
  }

  // ------------------------------------------------------------------ ghost
  private ghost: { run: Ghost; view: RiderView; kit: Kit } | null = null;
  /** `set`: made with sets(…, true) */
  addGhost(run: Ghost, set: RiderSet) {
    const view = new RiderView(this.stage.ground, set.bikes, set.bodies);
    view.glass(0.5);
    view.group.traverse((o) => (o.castShadow = false));
    view.group.visible = false;
    this.stage.scene.add(view.group);
    this.ghost = { run, view, kit: set.kit };
  }
  /** seconds rider i is behind (+) or ahead of (-) the ghost */
  behindGhost(i: number): number | null {
    const t = this.ghost?.run.timeAt(this.sim.riders[i].s.progress);
    return t === null || t === undefined || this.sim.phase !== 'race' ? null : this.sim.time - t;
  }
  private haunt(dt: number) {
    const g = this.ghost;
    if (!g) return;
    const t = this.sim.time;
    const on = this.sim.phase === 'race' && t > 0 && t < g.run.run.time + 3;
    g.view.group.visible = on;
    if (!on) return;
    const s = g.run.at(t);
    g.view.update(s, dt);
    const me = this.shown[this.humans()[0]];
    // riding inside your own ghost is no fun to look at
    const d = Math.hypot(me.x - s.x, me.y - s.y, me.z - s.z);
    g.view.group.visible = d > 1.1;
  }

  // ------------------------------------------------------------------ online
  /** Follow the shared race clock instead of our own. `clock` is null while waiting for everybody. */
  updateTo(clock: number | null, dt: number): GameEvent[] {
    const sim = this.sim;
    if (clock === null || sim.phase === 'grid') return this.update(dt);
    const lag = clock - sim.time;
    // far behind (reload, very long pause): join the race where it is instead of replaying it
    if (lag > 3) {
      sim.phase = 'race';
      sim.time = clock;
      this.acc = 0;
      sim.riders.forEach((r, i) => {
        if (!sim.remote[i] && r.s.mode === RiderMode.WAIT) r.s.mode = RiderMode.RIDE;
      });
      return this.update(dt);
    }
    // a long pause (hidden tab) is caught up in one go, small drift is steered out
    if (lag > 0.4) return [...this.update(Math.min(0.1, lag)), ...(lag > 0.8 ? this.update(0.1) : []), ...(lag > 1.6 ? this.update(0.1) : [])];
    return this.update(Math.max(0, dt + (lag - dt) * 0.12));
  }
  /** Another machine stopped simulating this rider; from now on we do. */
  takeOver(i: number, last: BikeState | null, mine: boolean) {
    const sim = this.sim;
    const r = sim.riders[i];
    if (!r) return;
    if (last) Object.assign(r.s, last, { id: i });
    sim.remote[i] = false;
    this.stage.ground.locate(r.s.x, r.s.z, r.t);
    r.safeLine = r.t.line;
    r.safeS = r.t.s;
    r.grace = 0.5;
    if (!mine) {
      sim.opts.riders[i] = 'bot';
      sim.brains[i] = newBrain(i, this.cfg.difficulty, 7);
      r.assist = 0.85;
    }
    if (sim.phase === 'race' && r.s.mode === RiderMode.WAIT) r.s.mode = RiderMode.RIDE;
  }
  /** somebody elsewhere took the pickup next to them */
  hidePickup(id: number) {
    const s = this.sim.riders[id]?.s;
    if (!s) return;
    let best = -1;
    let bd = 64;
    this.stage.world.pickups.forEach((p, k) => {
      const d = (p.x - s.x) ** 2 + (p.z - s.z) ** 2;
      if (d < bd) {
        bd = d;
        best = k;
      }
    });
    if (best >= 0) this.sim.pickupT[best] = 14;
  }
  /** a bottle thrown elsewhere: drawn here, decided there */
  ghostBottle(id: number) {
    const s = this.sim.riders[id]?.s;
    if (!s) return;
    const sp = Math.max(0, s.speed) + 21;
    this.sim.bottles.push({ x: s.x, y: s.y + 1.4, z: s.z, vx: Math.sin(s.yaw) * sp, vy: s.vy + 2.6, vz: Math.cos(s.yaw) * sp, by: id, target: this.sim.bottleTarget(id), t: 0, ghost: true });
  }

  // ------------------------------------------------------------------ cameras nobody steers
  private part = -1;
  /** the next shot shows the star, whatever chance says */
  pinned = false;
  readonly shot = { kind: -1, until: 0, who: 0, side: 1 };
  private readonly tvAt = new THREE.Vector3();
  private readonly tvLook = new THREE.Vector3();
  private readonly tvWas = new THREE.Vector3();
  /** Like a live broadcast: trackside, chase and drone shots, cutting every few seconds. */
  /** `star`: whoever the cameras follow most of the time; `centre`: nothing stands on the left of the picture */
  television(view: View, time: number, dt: number, fallback: () => void, star = -1, centre = false) {
    const cam = view.camera;
    const g = this.stage.ground;
    const riders = this.sim.riders;
    const sh = this.shot;
    const s0 = this.shown[sh.who];
    if (!s0) return fallback();
    const passed = sh.kind === 0 && this.tvAt.distanceTo(D.set(s0.x, s0.y, s0.z)) > 46 && time > sh.until - 5;
    // a fall is worth watching to the end, but not behind a menu
    const cut = time > sh.until || passed || (s0.mode === RiderMode.CRASH && !centre) || s0.mode === RiderMode.FINISHED;
    if (cut) {
      const alive = riders.map((_, i) => (this.shown[i].mode === RiderMode.RIDE || this.shown[i].mode === RiderMode.AIR ? i : -1)).filter((i) => i >= 0);
      if (!alive.length) return fallback();
      // mostly the star, now and then a look at somebody who is close; a rider who has finished is nothing to look at
      const me = this.shown[star];
      const others = alive.filter((i) => i !== star);
      const near = me ? others.filter((i) => Math.abs(this.shown[i].progress - me.progress) < 45) : others;
      const here = !!me && (alive.includes(star) || (centre && me.mode === RiderMode.CRASH));
      if (here && (this.pinned || !near.length || Math.random() < 0.8)) sh.who = star;
      else {
        const from = near.length ? near : others.length ? others : alive;
        sh.who = from[Math.floor(Math.random() * from.length)];
      }
      this.pinned = false;
      sh.kind = (sh.kind + 1 + Math.floor(Math.random() * 2)) % 3;
      sh.until = time + 5 + Math.random() * 4;
      sh.side = Math.random() < 0.5 ? 1 : -1;
      const s = this.shown[sh.who];
      if (sh.kind === 0) {
        // stand beside the trail where they will be in a moment, somewhere without a trunk in the way
        const L = this.stage.world.lines[0];
        for (let k = 0; k < 10; k++) {
          const at = Math.min(L.length - 5, s.progress + 15 + Math.random() * 17);
          const hw = L.w[Math.round(at * 2)] / 2;
          const p = g.point(0, at, sh.side * (hw - 0.1 + Math.random() * 0.5), { x: 0, y: 0, z: 0, yaw: 0 });
          let ok = true;
          g.eachSolid(p.x, p.z, (o) => {
            if ((o.x - p.x) ** 2 + (o.z - p.z) ** 2 < (o.r + 1) ** 2) ok = false;
          });
          this.tvAt.set(p.x, p.y + 1.25 + Math.random() * 1.1, p.z);
          if (ok) break;
          sh.side *= -1;
        }
      }
      this.cams[0].cut();
      this.tvLook.set(s.x, s.y + 1, s.z);
    }
    const s = this.shown[sh.who];
    const v = this.riders[sh.who];
    this.cuts[0] = cut;
    if (sh.kind === 1) {
      this.cams[0].baseFov = 60;
      this.cams[0].update(cam, s, v, dt, false);
    } else {
      D.set(s.x, s.y + 1, s.z);
      // whoever films this has done it before: the camera swings ahead by as much as it would otherwise trail behind
      if (!cut && dt > 0.001 && this.tvWas.distanceToSquared(D) < 9) D.addScaledVector(this.tvWas.subVectors(D, this.tvWas), 1 / (12 * dt) - 0.5);
      this.tvWas.set(s.x, s.y + 1, s.z);
      this.tvLook.lerp(D, 1 - Math.exp(-dt * (cut ? 1e3 : 12)));
      if (sh.kind === 2) {
        const yaw = Math.atan2(s.vx, s.vz) + sh.side * (0.7 + 0.25 * Math.sin(time * 0.3));
        const x = s.x - Math.sin(yaw) * 7.5;
        const z = s.z - Math.cos(yaw) * 7.5;
        D.set(x, Math.max(s.y + 2.4, g.height(x, z, s.y + 4) + 1.2), z);
        this.tvAt.lerp(D, cut ? 1 : 1 - Math.exp(-dt * 3.4));
      }
      cam.position.copy(this.tvAt);
      cam.lookAt(this.tvLook);
      const d = Math.max(2, this.tvAt.distanceTo(this.tvLook));
      const fov = sh.kind === 2 ? 52 : Math.max(16, Math.min(58, (2 * Math.atan(2.5 / d) * 180) / Math.PI));
      cam.fov += (fov - cam.fov) * (cut ? 1 : 1 - Math.exp(-dt * 4));
      cam.updateProjectionMatrix();
    }
    // logo and menus stand on the left: the action belongs into the right third of the picture
    if (cam.aspect > 1.2 && !centre) cam.rotateY(Math.atan(0.44 * Math.tan((cam.fov * Math.PI) / 360) * cam.aspect));
    let near = 1e9;
    this.riders.forEach((r, i) => {
      const d = cam.position.distanceTo(D.set(this.shown[i].x, this.shown[i].y, this.shown[i].z));
      near = Math.min(near, d);
      // a long lens needs the good model too
      r.setLod(d * Math.tan((cam.fov * Math.PI) / 360) < 7 ? 0 : d * Math.tan((cam.fov * Math.PI) / 360) < 22 ? 1 : 2);
    });
    void near;
  }

  /** 0 looking at the rider … 1 at the bike */
  private closeUp = 0;
  /** Slow turn around one rider, for the kit screen; for the bike page from the side, lower and nearer. */
  portrait(view: View, time: number, s: BikeState, dt: number, bike: boolean) {
    const cam = view.camera;
    this.closeUp += ((bike ? 1 : 0) - this.closeUp) * (1 - Math.exp(-dt * 4));
    const b = this.closeUp;
    // rider: from the front, past the side, to the name on the back
    const a = s.yaw + lerp(1.55, 1.5, b) + Math.sin(time * 0.24) * lerp(1.3, 0.5, b);
    const far = lerp(3.15, 3.3, b);
    D.set(s.x, s.y + lerp(0.95, 0.62, b), s.z);
    this.tvAt.set(s.x + Math.sin(a) * far, s.y + lerp(1.35, 0.8, b), s.z + Math.cos(a) * far);
    this.tvAt.y = Math.max(this.tvAt.y, this.stage.ground.height(this.tvAt.x, this.tvAt.z, s.y + 2) + 0.5);
    cam.position.copy(this.tvAt);
    cam.lookAt(D);
    // the form covers the left half of the screen, so the rider stands in the right one
    cam.rotateY(0.3 * Math.min(1, cam.aspect / 1.5));
    if (cam.fov !== 42) {
      cam.fov = 42;
      cam.updateProjectionMatrix();
    }
    this.riders.forEach((r) => r.setLod(2));
    this.shot.until = 0;
  }

  /** Move the cameras and pick levels of detail. */
  /**
   * Before the start: first out over the valley, then along the riders on the grid, then close up on the one who is about to be played.
   * Returns false when the film is over.
   */
  opening(views: View[], t: number): boolean {
    const part = t < 2.9 ? 0 : t < 5.4 ? 1 : 2;
    views.forEach((_, k) => (this.cuts[k] = part !== this.part));
    this.part = part;
    const g = this.stage.ground;
    const ease = (x: number) => x * x * (3 - 2 * x);
    const humans = this.humans();
    const at = (s: number, d: number, h: number, o: THREE.Vector3) => {
      const p = g.point(0, s, d, { x: 0, y: 0, z: 0, yaw: 0 });
      return o.set(p.x, p.y + h, p.z);
    };
    views.forEach((view, k) => {
      const cam = view.camera;
      cam.up.set(0, 1, 0);
      const me = this.shown[humans[k] ?? 0];
      const f = { x: Math.sin(me.yaw), z: Math.cos(me.yaw) };
      /** a place seen from the player: metres ahead and to the left */
      const near = (ahead: number, left: number, up: number) => {
        const x = me.x + f.x * ahead + f.z * left;
        const z = me.z + f.z * ahead - f.x * left;
        return cam.position.set(x, Math.max(me.y + up, g.height(x, z, me.y + 3) + 0.5), z);
      };
      if (t < 2.9) {
        const u = t / 2.9;
        at(20 + 15 * u, -3.4 + 5.2 * u, 4.4 - 1.2 * u, cam.position);
        cam.lookAt(at(135, 0, 4, D));
        cam.fov = 60 - 4 * u;
      } else if (t < 5.4) {
        // along the front of the grid, starting at the end that is further from the player
        const u = ease((t - 2.9) / 2.5);
        let cx = 0;
        let cz = 0;
        for (const q of this.shown) {
          cx += q.x / this.shown.length;
          cz += q.z / this.shown.length;
        }
        const lane = (me.x - cx) * f.z - (me.z - cz) * f.x;
        const sd = lane > 0 ? -1 : 1;
        const side = sd * (5.2 - 7.4 * u);
        const x = cx + f.x * 6.1 + f.z * side;
        const z = cz + f.z * 6.1 - f.x * side;
        cam.position.set(x, g.height(x, z, me.y + 3) + 0.95, z);
        cam.lookAt(D.set(cx + f.z * side * 0.35, me.y + 0.95, cz - f.x * side * 0.35));
        cam.fov = 46;
      } else {
        // and close up on the one who counts, from the side where nobody stands in the way
        const u = (t - 5.4) / (OPENING - 5.4);
        let best = 1;
        let room = -1;
        for (const sd of [1, -1]) {
          near(2.1, sd * 1.05, 1.3);
          const d = Math.min(9, ...this.shown.filter((q) => q !== me).map((q) => Math.hypot(q.x - cam.position.x, q.z - cam.position.z)));
          if (d > room) {
            room = d;
            best = sd;
          }
        }
        near(2.35 - 0.45 * u, best * (1.15 - 0.2 * u), 1.28);
        cam.lookAt(D.set(me.x + f.x * 0.25, me.y + 1.2, me.z + f.z * 0.25));
        cam.fov = 44;
      }
      cam.updateProjectionMatrix();
      cam.updateMatrixWorld();
    });
    this.riders.forEach((r, i) => {
      let d = 1e9;
      for (const v of views) d = Math.min(d, v.camera.position.distanceTo(D.set(this.shown[i].x, this.shown[i].y, this.shown[i].z)));
      r.setLod(d < 14 ? 0 : d < 40 ? 1 : 2);
    });
    return t < OPENING;
  }
  /** everybody see-through, for the pictures behind the loading screen that get the shaders built */
  warming = false;
  /** true while the picture of view k is the first after a cut */
  readonly cuts: boolean[] = [];
  /**
   * Rivals are solid, also when they brush past the lens: that is the thrill of it. Only who really covers a player's own rider turns
   * see-through, the more the longer it lasts, and who is about to pass through the lens; meanwhile the camera rises to look over him.
   * Per view, right before it is drawn; `who` = -1: everybody is solid. `inside`: whose eyes this view looks through.
   */
  private readonly covers = new Map<number, number>();
  private clock = 0;
  clearView(cam: THREE.Camera, who: number, inside = -1, ride?: RideCamera) {
    const me = this.shown[who];
    let crowd = 0;
    let ax = 0;
    let ay = 0;
    let az = 0;
    let far = 0;
    if (me) {
      ax = me.x - cam.position.x;
      ay = me.y + 1 - cam.position.y;
      az = me.z - cam.position.z;
      far = Math.hypot(ax, ay, az) || 1;
    }
    // a ghost a tenth of a second behind rides exactly where the camera is
    const g = this.ghost;
    (g ? [...this.riders, g.view] : this.riders).forEach((v, i) => {
      const kit = this.kits[i] ?? g?.kit;
      let c = 0;
      if (this.warming) c = 0.5;
      else if (me && i !== who) {
        const s = this.shown[i] ?? g!.run.state;
        const x = s.x - cam.position.x;
        const y = s.y + 0.95 - cam.position.y;
        const z = s.z - cam.position.z;
        const d = Math.hypot(x, y, z);
        if (ride && kit !== g?.kit) crowd = Math.max(crowd, hides(ride.low, me, s));
        if (d < far + 1) {
          const along = (x * ax + y * ay + z * az) / far;
          const off = Math.sqrt(Math.max(0, d * d - along * along));
          const cover = along > 0.1 && along < far - 1.1 ? smoothstep(0.62, 0.26, off) : 0;
          const key = who * 64 + i;
          if (cover > 0.3) {
            if (!this.covers.has(key)) this.covers.set(key, this.clock);
          } else if (cover === 0) this.covers.delete(key);
          const between = cover * (0.46 + 0.34 * smoothstep(0.35, 1, this.clock - (this.covers.get(key) ?? this.clock)));
          // right at the lens: gone altogether. What counts is the nearest wheel, hip or helmet, also upside down
          let gap = 9;
          if (d < 4) for (const [py, pz, r] of BULK) {
            // the point (0, py, pz) turned by the bike's quaternion
            const u = (s.qy * pz - s.qz * py) * 2;
            const v = -s.qx * pz * 2;
            const w = s.qx * py * 2;
            gap = Math.min(gap, Math.hypot(x + s.qw * u + s.qy * w - s.qz * v, y - 0.95 + py + s.qw * v + s.qz * u - s.qx * w, z + pz + s.qw * w + s.qx * v - s.qy * u) - r);
          }
          const close = smoothstep(0.5, 0.14, gap);
          c = Math.max(between, close);
        }
      }
      if (kit) {
        kit.clear = c;
        kit.inside = i === inside ? 1 : 0;
      }
      // never solid
      if (v === g?.view) c = Math.max(0.5, c);
      v.glass(kit ? c : 0);
    });
    if (ride) ride.crowd = crowd;
  }
  frame(views: View[], dt: number, still = false) {
    this.clock += dt;
    const humans = this.humans();
    views.forEach((view, k) => {
      const i = humans[k] ?? 0;
      this.cams[k].update(view.camera, this.shown[i], this.riders[i], dt * this.slow, this.back[k], still);
      this.cuts[k] = this.cams[k].jumped;
    });
    this.riders.forEach((r) => {
      let d = 1e9;
      for (const v of views) d = Math.min(d, v.camera.position.distanceTo(D.copy(r.group.position)));
      if (r.group.position.lengthSq() === 0) d = Math.min(d, 6);
      r.setLod(d < 11 * (views.length > 1 ? 0.7 : 1) ? 0 : d < 38 ? 1 : 2);
    });
  }
  humans(): number[] {
    const h = this.sim.opts.riders.map((k, i) => (k === 'human' ? i : -1)).filter((i) => i >= 0);
    return h.length ? h : [0];
  }

  setLevel(_l: Level) {
    // reserved for rider detail
  }

  dispose() {
    for (const r of [...this.riders, ...(this.ghost ? [this.ghost.view] : [])]) {
      this.stage.scene.remove(r.group);
      r.dispose();
    }
    for (const o of this.flying) {
      this.stage.scene.remove(o);
      o.traverse((q) => q.dispose());
    }
    this.stage.scene.remove(this.spin.mesh);
    this.spin.dispose();
  }
}
