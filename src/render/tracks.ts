/** The lines that tyres leave: pressed into snow, sand and mud, faint on hard ground, wider where a wheel slides. */
import * as THREE from 'three/webgpu';
import type { Ground } from '../../shared/ground.ts';
import { type BikeState, RiderMode, Surf } from '../../shared/types.ts';
import { falloff, type N, rgb, T } from './tsl.ts';

const MAX = 2600;
/** metres between two points of a track */
const STEP = 0.42;
/** half the wheelbase */
const REACH = 0.63;
const DEPTH: Partial<Record<Surf, number>> = { [Surf.SNOW]: 1, [Surf.MUD]: 0.95, [Surf.SAND]: 0.85, [Surf.LOAM]: 0.7, [Surf.DIRT]: 0.5, [Surf.GRAVEL]: 0.38, [Surf.GRASS]: 0.42 };

interface Trace {
  x: number;
  y: number;
  z: number;
  /** metres laid so far, for the tread pattern */
  d: number;
  on: boolean;
}

/** quads under a rider: one below each tyre, a wide faint one below the whole bike */
const SPOTS = [[1, 0.21, 0.1, 0.62], [-1, 0.21, 0.1, 0.62], [0, 0.95, 0.4, 0.24]] as const;

/**
 * The dark wedge between a tyre and the ground, the first thing the eye looks for when it wants to know whether something has
 * weight. No shadow map is fine enough for it, and under a grey sky there is no shadow at all. In a jump it comes loose and fades.
 */
class Spots {
  readonly mesh: THREE.Mesh;
  private readonly at: THREE.InstancedBufferAttribute;
  private readonly lie: THREE.InstancedBufferAttribute;
  private readonly was: THREE.InstancedBufferAttribute;
  private readonly g: Ground;
  constructor(g: Ground, snow: boolean) {
    this.g = g;
    const geo = new THREE.InstancedBufferGeometry();
    const p = new THREE.PlaneGeometry(2, 2, 2, 2).rotateX(-Math.PI / 2);
    geo.setIndex(p.index);
    for (const k of ['position', 'normal', 'uv']) geo.setAttribute(k, p.attributes[k]);
    const mk = (n: string) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(9 * 3 * 4), 4);
      a.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute(n, a);
      return a;
    };
    this.at = mk('spotA'); // place, strength
    this.lie = mk('spotB'); // direction, slope along and across
    this.was = mk('spotC'); // place in the last picture, which of the three
    geo.instanceCount = 0;
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false });
    m.polygonOffset = true;
    m.polygonOffsetFactor = -4;
    m.polygonOffsetUnits = -4;
    const a = T.attribute('spotA', 'vec4');
    const b = T.attribute('spotB', 'vec4');
    const c = T.attribute('spotC', 'vec4');
    const vK = T.varyingProperty('float', 'vK');
    m.positionNode = T.Fn((builder: N) => {
      const size = T.select(c.w.greaterThan(1.5), T.vec2(SPOTS[2][1], SPOTS[2][2]), T.vec2(SPOTS[0][1], SPOTS[0][2]));
      const u = T.positionGeometry.z.mul(size.x).toVar();
      const v = T.positionGeometry.x.mul(size.y).toVar();
      vK.assign(a.w);
      const off = T.vec3(b.x.mul(u).add(b.y.mul(v)), u.mul(b.z).add(v.mul(b.w)).add(0.014), b.y.mul(u).sub(b.x.mul(v))).toVar();
      if (builder.needsPreviousData?.()) T.positionPrevious.assign(c.xyz.add(off));
      return a.xyz.add(off);
    })();
    const r = T.uv().sub(0.5).mul(2).length();
    m.colorNode = rgb(snow ? 0x1c2633 : 0x0a0806);
    m.opacityNode = vK.mul(T.exp(r.mul(r).mul(-3.6))).mul(falloff(0.85, 1, r));
    this.mesh = new THREE.Mesh(geo, m);
    this.mesh.name = 'spots';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }
  update(riders: BikeState[]) {
    const { g } = this;
    let n = 0;
    for (const s of riders) {
      const fx = Math.sin(s.yaw);
      const fz = Math.cos(s.yaw);
      SPOTS.forEach(([end, half, , strong], k) => {
        const x = s.x + fx * REACH * end;
        const z = s.z + fz * REACH * end;
        const foot = s.y + Math.sin(s.pitch) * REACH * end;
        const y = g.height(x, z, foot + 0.4);
        const up = Math.max(0, foot - y);
        const gone = s.mode === RiderMode.CRASH || up > 0.9 ? 0 : 1 - Math.min(1, up / (k === 2 ? 0.9 : 0.55));
        const e = Math.min(half, 0.3);
        const i = n++;
        if (i >= this.at.count) return;
        // where the ground jumps (the edge of a plank) the spot lies flat
        const lean = (dx: number, dz: number) => {
          const q = (g.height(x + dx * e, z + dz * e, foot + 0.4) - g.height(x - dx * e, z - dz * e, foot + 0.4)) / (2 * e);
          return Math.abs(q) < 1.6 ? q : 0;
        };
        const jump = Math.hypot(this.at.getX(i) - x, this.at.getZ(i) - z) > 3;
        this.was.setXYZW(i, jump ? x : this.at.getX(i), jump ? y : this.at.getY(i), jump ? z : this.at.getZ(i), k);
        this.at.setXYZW(i, x, y, z, strong * gone * gone);
        this.lie.setXYZW(i, fx, fz, gone > 0 ? lean(fx, fz) : 0, gone > 0 ? lean(fz, -fx) : 0);
      });
    }
    (this.mesh.geometry as THREE.InstancedBufferGeometry).instanceCount = Math.min(n, this.at.count);
    for (const q of [this.at, this.lie, this.was]) q.needsUpdate = true;
  }
}

export class Tracks {
  readonly mesh: THREE.Mesh;
  private readonly under: Spots;
  get spots() {
    return this.under.mesh;
  }
  private readonly from: THREE.InstancedBufferAttribute;
  private readonly to: THREE.InstancedBufferAttribute;
  private readonly how: THREE.InstancedBufferAttribute;
  private readonly traces: Trace[] = [];
  private readonly uNow = T.uniform(0);
  private readonly g: Ground;
  private next = 0;
  private time = 0;

  constructor(g: Ground, snow: boolean) {
    this.g = g;
    this.under = new Spots(g, snow);
    const geo = new THREE.InstancedBufferGeometry();
    const p = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    geo.setIndex(p.index);
    for (const k of ['position', 'normal', 'uv']) geo.setAttribute(k, p.attributes[k]);
    const mk = (n: string) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
      a.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute(n, a);
      return a;
    };
    this.from = mk('tyreA');
    this.to = mk('tyreB');
    this.how = mk('tyreC');
    geo.instanceCount = MAX;

    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false });
    m.polygonOffset = true;
    m.polygonOffsetFactor = -3;
    m.polygonOffsetUnits = -3;
    const a = T.attribute('tyreA', 'vec4');
    const b = T.attribute('tyreB', 'vec4');
    const h = T.attribute('tyreC', 'vec4'); // strength, time of birth, width, -
    const q = T.positionGeometry;
    const vD = T.varyingProperty('float', 'vD');
    const vS = T.varyingProperty('float', 'vS');
    const vK = T.varyingProperty('float', 'vK');
    m.positionNode = T.Fn((builder: N) => {
      const along = b.xyz.sub(a.xyz).toVar();
      const l = along.length().max(0.001).toVar();
      const dir = along.div(l).toVar();
      const side = T.vec3(dir.z, 0, dir.x.negate()).normalize();
      const t = q.z.add(0.5).toVar();
      const at = T.mix(a.xyz, b.xyz, t);
      const dist = at.sub(T.cameraPosition).length().toVar();
      vD.assign(a.w.add(t.mul(l)));
      vS.assign(q.x.mul(2));
      const age = this.uNow.sub(h.y);
      vK.assign(h.x.mul(falloff(26, 70, dist)).mul(falloff(38, 60, age)).mul(T.step(0, age)));
      // unused ones collapse into nothing
      const out = T.select(h.x.greaterThan(0), at.add(side.mul(q.x.mul(h.z))).add(T.vec3(0, dist.mul(0.0009).add(0.012), 0)), T.vec3(0, -9999, 0)).toVar();
      if (builder.needsPreviousData?.()) T.positionPrevious.assign(out);
      return out;
    })();
    // knobs: two rows in the middle, one on each shoulder half a step behind
    const s = vS.abs();
    const shoulder = T.step(0.5, s);
    const knob = T.smoothstep(0.28, 0.42, vD.mul(15).add(shoulder.mul(0.5)).fract().sub(0.5).abs().oneMinus().sub(0.35));
    // soft at the edges, and never equally deep for long: a print, not a cable
    const edge = falloff(0.3, 1, s);
    const ground = T.positionWorld.xz;
    const depth = T.smoothstep(-0.55, 0.45, T.mx_noise_float(ground.mul(1.3))).mul(T.mx_noise_float(ground.mul(0.31)).mul(0.5).add(0.75).clamp(0.3, 1));
    m.colorNode = rgb(snow ? 0x3d4a5a : 0x0d0805);
    m.opacityNode = vK.mul(edge).mul(knob.mul(0.5).add(0.5)).mul(depth).mul(snow ? 0.42 : 0.48);
    this.mesh = new THREE.Mesh(geo, m);
    this.mesh.name = 'tracks';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
  }

  private point(k: number, x: number, z: number, near: number, surf: Surf, slip: number, off: boolean) {
    const o = (this.traces[k] ??= { x, y: 0, z, d: 0, on: false });
    const deep = off ? 0 : (DEPTH[surf] ?? 0);
    if (deep === 0) {
      o.on = false;
      return;
    }
    const step = Math.hypot(x - o.x, z - o.z);
    if (o.on && step < STEP) return;
    const y = this.g.height(x, z, near + 0.4);
    // on planks, or somewhere else altogether
    if (o.on && step < 2.4 && Math.abs(y - near) < 0.45) {
      const i = this.next++ % MAX;
      this.from.setXYZW(i, o.x, o.y, o.z, o.d);
      this.to.setXYZW(i, x, y, z, 0);
      this.how.setXYZW(i, Math.min(1.25, deep * (1 + slip * 0.6)), this.time, 0.105 + 0.1 * Math.min(1, slip), 0);
      for (const t of [this.from, this.to, this.how]) {
        t.addUpdateRange(i * 4, 4);
        t.needsUpdate = true;
      }
      o.d += step;
    }
    o.x = x;
    o.y = y;
    o.z = z;
    o.on = true;
  }

  update(dt: number, riders: BikeState[]) {
    this.time += dt;
    this.uNow.value = this.time;
    this.under.update(riders);
    riders.forEach((s, i) => {
      const off = s.mode !== RiderMode.RIDE && s.mode !== RiderMode.FINISHED;
      const fx = Math.sin(s.yaw) * REACH;
      const fz = Math.cos(s.yaw) * REACH;
      this.point(i * 2, s.x - fx, s.z - fz, s.y - Math.sin(s.pitch) * REACH, s.surface, s.slip + s.braking * 0.5, off || !s.onR);
      this.point(i * 2 + 1, s.x + fx, s.z + fz, s.y + Math.sin(s.pitch) * REACH, s.surface, s.slip * 0.4, off || !s.onF);
    });
  }
}
