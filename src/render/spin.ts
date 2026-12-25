/**
 * Wheels at speed. Thirty-two spokes that go round faster than the eye are no longer spokes but a film of light: every point of the wheel shows
 * how much of the time a spoke is there. The spokes themselves dissolve (see bikeMaterials in dress.ts) while this comes up, for
 * all riders in one go.
 */
import * as THREE from 'three/webgpu';
import { clamp01, smoothstep } from '../../shared/math.ts';
import { type N, rgb, T } from './tsl.ts';

/** 0 every spoke can be counted … 1 nothing but a film; from radians per second */
export const blurOf = (rate: number): number => smoothstep(7, 19, Math.abs(rate));
/** the angle a spoke sweeps while the eye looks, at most the gap to the next of its kind */
const GAP = Math.PI / 4;
export const sweepOf = (rate: number): number => Math.min(GAP, Math.abs(rate) * 0.028);

/**
 * How far a wheel has turned since the last picture. Angles from the network and from recordings wrap round, and a wheel held by
 * its brake stands still while the bike slides on.
 */
export function turned(now: number, was: number, due: number): number {
  const TWO = Math.PI * 2;
  let d = now - was;
  if (d < -1 || d > due + 6) d -= TWO * Math.round((d - due) / TWO);
  return Math.abs(d) > Math.abs(due) * 2 + 4 ? due : d;
}

/** where the spokes start and end, as modelled in tools/blender/bike/part_wheels.py: flanges left and right, rotor */
const FRONT = [0.0249, -0.035, 0.048];
const REAR = [0.0339, -0.0272, 0.0565];
const HUB = 0.0275;
const RIM = 0.2915;
/** how close a spoke passes to the middle of the axle */
const PASS = 0.026;
const RING = 40;

export interface Wheel {
  /** the axle in the world, turning with the wheel */
  at: THREE.Matrix4;
  rate: number;
  rear: boolean;
  /** 0 solid … 1 gone, like the rider it belongs to */
  clear: number;
  heat: number;
  dirt: number;
  sky: number;
  /** 0 in the shade … 1 in the sun: whatever turns that fast averages the shadows of leaves */
  sun: number;
}

const C = new THREE.Vector3();
const X = new THREE.Vector3();
const Y = new THREE.Vector3();

export class Spin {
  readonly mesh: THREE.Mesh;
  private readonly rows: THREE.InstancedBufferAttribute[];
  private readonly max: number;

  constructor(wheels: number, sun: THREE.Vector3, dirt: N) {
    this.max = wheels;
    const g = new THREE.InstancedBufferGeometry();
    // three rings: spokes to the left flange, to the right one, rotor. x which one, y angle, z from the hub (0) to the rim (1)
    const p: number[] = [];
    const ix: number[] = [];
    for (let l = 0; l < 3; l++)
      for (let i = 0; i <= RING; i++) {
        const a = (i / RING) * Math.PI * 2;
        const k = p.length / 3;
        p.push(l, a, 0, l, a, 1);
        if (i < RING) ix.push(k, k + 1, k + 2, k + 2, k + 1, k + 3);
      }
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setIndex(ix);
    this.rows = ['wheelA', 'wheelB', 'wheelC', 'wheelD', 'wheelE'].map((n) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(wheels * 4), 4);
      a.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(n, a);
      return a;
    });
    g.instanceCount = wheels;
    const [a, b, c, d, e] = ['wheelA', 'wheelB', 'wheelC', 'wheelD', 'wheelE'].map((n) => T.attribute(n, 'vec4'));

    const m = new THREE.MeshStandardNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const vAt = T.varyingProperty('vec2', 'wheelAt');
    const vOut = T.varyingProperty('vec3', 'wheelOut');
    const vHow = T.varyingProperty('vec4', 'wheelHow');
    const vMore = T.varyingProperty('vec4', 'wheelMore');
    m.positionNode = T.Fn((builder: N) => {
      const q = T.positionGeometry;
      const rotor = q.x.greaterThan(1.5);
      const r = T.select(rotor, T.mix(0.031, 0.1006, q.z), T.mix(HUB, RIM, q.z)).toVar();
      const rear = c.w.greaterThan(0.5);
      const flange = T.select(rear, T.vec3(...REAR), T.vec3(...FRONT)).toVar();
      const side = T.select(rotor, flange.z, T.select(q.x.lessThan(0.5), T.mix(flange.x, 0.004, q.z), T.mix(flange.y, -0.004, q.z)));
      const y = T.cos(q.y).toVar();
      const z = T.sin(q.y).toVar();
      const out = c.xyz.mul(y).add(b.xyz.cross(c.xyz).mul(z)).toVar();
      vAt.assign(T.vec2(y, z).mul(r));
      vOut.assign(out);
      vHow.assign(T.vec4(q.x, b.w, a.w, d.w));
      vMore.assign(e);
      const off = out.mul(r).add(b.xyz.mul(side)).toVar();
      // it moves the way its axle does
      if (builder.needsPreviousData?.()) T.positionPrevious.assign(d.xyz.add(off));
      return T.select(a.w.greaterThan(0.004), a.xyz.add(off), T.vec3(0, -9999, 0));
    })();

    const r = vAt.length().max(HUB).toVar();
    const near = T.float(PASS).div(r).min(0.999).toVar();
    const angle = T.atan(vAt.y, vAt.x).toVar();
    const layer = vHow.x.add(0.5).floor().toVar();
    /** share of the time that one of eight spokes covers this point; they leave the rim at `from` and lean forward or back */
    const cover = (from: N, lead: number): N => {
      const u = angle.sub(from).sub(T.float(Math.acos(PASS / RIM)).sub(T.acos(near)).mul(lead)).div(GAP);
      const off = u.add(0.5).fract().sub(0.5).abs().mul(GAP).toVar();
      // half its width and half its way, both as angles
      const w = T.float(0.0015).div(r.mul(near.mul(near).oneMinus().sqrt().max(0.3))).toVar();
      const s = vHow.y.mul(0.5).max(0.001).toVar();
      const one = w.add(s).sub(off).div(w.min(s).mul(2)).clamp(0, 1).mul(w.div(s).min(1));
      return T.mix(one, w.mul(2 / GAP), T.smoothstep(GAP * 0.55, GAP * 0.98, vHow.y));
    };
    const DEG = Math.PI / 180;
    const first = layer.mul(11.25 * DEG).add(5.625 * DEG);
    const spokes = cover(first, -1).add(cover(first.add(22.5 * DEG), 1)).toVar();
    // six arms, a braking surface with slots, a wavy edge
    const arms = T.float(0.0092).div(r).mul(T.smoothstep(0.0815, 0.0835, r).oneMinus());
    const track = T.smoothstep(0.0815, 0.0835, r).mul(T.mix(1, 0.8, T.smoothstep(0.0855, 0.0865, r).mul(T.smoothstep(0.0958, 0.0968, r).oneMinus()))).mul(T.mix(1, 0.4, T.smoothstep(0.0985, 0.1, r)));
    const rotor = layer.greaterThan(1.5);
    const dust = vMore.x.toVar();
    m.colorNode = T.mix(T.select(rotor, rgb(0xb4b6b8).mul(tempered(vHow.w)), rgb(0xb0b2b6)), dirt, dust.mul(T.select(rotor, 0.25, 0.7))).mul(T.mix(0.16, 0.6, vMore.z));
    m.roughnessNode = T.mix(T.select(rotor, 0.3, 0.36), 0.95, dust);
    m.metalnessNode = dust.oneMinus().mul(0.95);
    m.aoNode = vMore.y.pow(1.4);
    m.opacityNode = T.select(rotor, arms.add(track), spokes).clamp(0, 1).mul(vHow.z);
    // round wire: of all the ways its surface faces, the light picks the one between eye and sun. That is the bright band across a turning wheel
    m.normalNode = T.Fn(() => {
      const wire = vOut.normalize().toVar();
      const v = T.cameraPosition.sub(T.positionWorld).normalize().toVar();
      const l = T.vec3(sun.x, sun.y, sun.z);
      const flat = b2(v, wire).add(b2(l, wire).mul(0.8)).normalize();
      const face = T.cameraViewMatrix.transformDirection(flat);
      return T.select(rotor, T.normalize(T.normalView.add(face.mul(0.001))), face);
    })();
    m.emissiveNode = T.select(rotor, glowing(vHow.w).mul(T.smoothstep(0.08, 0.086, r)), T.vec3(0));
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.name = 'spin';
    this.mesh.frustumCulled = false;
    // after the ground and its marks, before glass and dust
    this.mesh.renderOrder = 1;
    this.mesh.receiveShadow = false;
    this.mesh.castShadow = false;
  }

  set(i: number, w: Wheel) {
    if (i >= this.max) return;
    const [a, b, c, d, e] = this.rows;
    const on = smoothstep(5, 14, Math.abs(w.rate)) * (1 - clamp01(w.clear));
    C.setFromMatrixPosition(w.at);
    // a jump is not a movement
    const far = Math.hypot(a.getX(i) - C.x, a.getY(i) - C.y, a.getZ(i) - C.z) > 3;
    d.setXYZW(i, far ? C.x : a.getX(i), far ? C.y : a.getY(i), far ? C.z : a.getZ(i), w.heat);
    a.setXYZW(i, C.x, C.y, C.z, on);
    if (on <= 0) return;
    X.setFromMatrixColumn(w.at, 0).normalize();
    Y.setFromMatrixColumn(w.at, 1).normalize();
    b.setXYZW(i, X.x, X.y, X.z, sweepOf(w.rate));
    c.setXYZW(i, Y.x, Y.y, Y.z, w.rear ? 1 : 0);
    e.setXYZW(i, w.dirt, w.sky, w.sun, 0);
  }
  flush() {
    for (const q of this.rows) q.needsUpdate = true;
  }
  dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
const b2 = (v: N, axis: N): N => v.sub(axis.mul(v.dot(axis)));
/** hot steel loses its silver */
export const tempered = (heat: N): N => T.mix(T.vec3(1), T.vec3(0.42, 0.34, 0.3), T.smoothstep(0.3, 0.9, heat));
/** steel that has been held too long: a dark red that only shows in the shade, orange at the very most */
export const glowing = (heat: N): N => T.mix(T.vec3(0.12, 0.003, 0), T.vec3(0.62, 0.055, 0.003), heat.mul(heat)).mul(T.smoothstep(0.25, 1, heat));
