/** One race on screen: the simulation, a view of every rider, and one to four cameras. */
import * as THREE from 'three/webgpu';
import { newBrain, think, type Brain } from '../../shared/ai.ts';
import { DT } from '../../shared/bike.ts';
import { Sim } from '../../shared/race.ts';
import { type BikeState, emptyInput, type GameEvent, newBikeState, type RaceConfig, RiderMode, type RiderLook } from '../../shared/types.ts';
import { RideCamera } from '../render/camera.ts';
import type { Level } from '../render/gfx.ts';
import type { Models } from '../render/models.ts';
import { RiderView } from '../render/riderview.ts';
import type { View } from '../render/view.ts';
import { lerpState } from './lerpstate.ts';
import type { Stage } from './stage.ts';

const D = new THREE.Vector3();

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

  constructor(stage: Stage, cfg: RaceConfig, looks: RiderLook[], kinds: ('human' | 'bot' | 'remote')[], seed: number, sets: { bikes: THREE.Object3D[]; bodies: THREE.Object3D[] }[]) {
    this.stage = stage;
    this.cfg = cfg;
    this.looks = looks;
    this.sim = new Sim(stage.world, { mode: cfg.mode, difficulty: cfg.difficulty, fighting: cfg.fighting, seed, riders: kinds, names: looks.map((l) => l.name) }, stage.ground);
    kinds.forEach((k, i) => {
      const v = new RiderView(stage.ground, sets[i].bikes, sets[i].bodies);
      this.riders.push(v);
      stage.scene.add(v.group);
      this.shown.push({ ...this.sim.riders[i].s });
      this.prev.push(newBikeState(i));
      this.pilots.push(null);
      if (k === 'human') {
        this.cams.push(new RideCamera(stage.ground));
        this.back.push(false);
      }
    });
    if (!this.cams.length) {
      this.cams.push(new RideCamera(stage.ground));
      this.back.push(false);
    }
  }

  static async sets(models: Models, n: number) {
    const s = await models.riderSet();
    const { clone } = await import('three/addons/utils/SkeletonUtils.js');
    return Array.from({ length: n }, () => ({ bikes: s.bikes.map((b) => clone(b)), bodies: s.bodies.map((b) => clone(b)) }));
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
    this.sim.riders.forEach((r, i) => lerpState(this.prev[i], r.s, t, this.shown[i]));
    this.riders.forEach((v, i) => {
      const s = this.shown[i];
      const fin = s.mode === RiderMode.FINISHED && this.sim.place(i) <= 3 ? 1 : 0;
      v.celebrate += (fin - v.celebrate) * (1 - Math.exp(-d * 4));
      v.update(s, d);
      const p = this.stage.foliage.uPush.array[i] as THREE.Vector4;
      if (i < 8) p.set(s.x, s.y, s.z, s.mode === RiderMode.AIR ? 0 : 1);
    });
    return out;
  }

  /** Move the cameras and pick levels of detail. */
  frame(views: View[], dt: number) {
    const humans = this.humans();
    views.forEach((view, k) => {
      const i = humans[k] ?? 0;
      this.cams[k].update(view.camera, this.shown[i], this.riders[i], dt * this.slow, this.back[k]);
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
    for (const r of this.riders) this.stage.scene.remove(r.group);
  }
}
