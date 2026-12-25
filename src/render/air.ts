/** Air you can see: a few thin threads that slip past a rider who sits in somebody's lee. */
import * as THREE from 'three/webgpu';
import { clamp01, smoothstep } from '../../shared/math.ts';
import { type BikeState, RiderMode } from '../../shared/types.ts';
import { falloff, type N, rgb, T } from './tsl.ts';

const RIDERS = 4;
/** threads per rider */
const EACH = 13;
/** where a thread is born and where it is gone, metres ahead of the rider */
const FROM = 5.2;
const TO = -3.4;

export class Airflow {
  readonly mesh: THREE.Mesh;
  /** rider x, y, z, strength */
  private readonly a: THREE.InstancedBufferAttribute;
  /** direction he goes in, and how far ahead of him the middle of the thread is */
  private readonly b: THREE.InstancedBufferAttribute;
  /** metres to his left, metres up, length, thickness */
  private readonly c: THREE.InstancedBufferAttribute;
  /** how everything has moved since the last picture: the rider, and the thread against him */
  private readonly d: THREE.InstancedBufferAttribute;
  private readonly on = new Float32Array(RIDERS);

  constructor(light: number) {
    const n = RIDERS * EACH;
    const g = new THREE.InstancedBufferGeometry();
    const p = new THREE.PlaneGeometry(1, 1, 1, 9);
    g.setIndex(p.index);
    for (const k of ['position', 'normal', 'uv']) g.setAttribute(k, p.attributes[k]);
    const mk = (name: string) => {
      const q = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4);
      q.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(name, q);
      return q;
    };
    this.a = mk('who');
    this.b = mk('way');
    this.c = mk('lane');
    this.d = mk('gone');
    g.instanceCount = n;
    for (let i = 0; i < n; i++) this.birth(i, FROM + (TO - FROM) * Math.random());

    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false });
    const who = T.attribute('who', 'vec4');
    const way = T.attribute('way', 'vec4');
    const lane = T.attribute('lane', 'vec4');
    const gone = T.attribute('gone', 'vec4');
    const vFade = T.varyingProperty('float', 'airFade');
    m.positionNode = T.Fn((q: N) => {
      const f = way.xyz;
      const left = T.vec3(f.z, 0, f.x.negate()).normalize().toVar();
      /** a point of the thread: it makes room for the body on its way past, and closes again behind it */
      const at = (back: N, body: N) => {
        const z = way.w.add(T.positionGeometry.y.mul(lane.z)).add(back).toVar();
        const room = T.exp(z.mul(z).mul(-0.42)).mul(0.34).add(1);
        return body.add(f.mul(z)).add(left.mul(lane.x.mul(room))).add(T.vec3(0, lane.y.mul(room.sub(1).mul(0.45).add(1)), 0));
      };
      const here = at(T.float(0), who.xyz).toVar();
      const eye = T.cameraPosition.sub(here).toVar();
      const side = f.cross(eye.normalize()).normalize().mul(T.positionGeometry.x.mul(lane.w)).toVar();
      // nothing right at the lens: there a thread would be a bar
      vFade.assign(who.w.mul(T.smoothstep(1.3, 3.1, eye.length())));
      if (q.needsPreviousData?.()) T.positionPrevious.assign(at(gone.w, who.xyz.sub(gone.xyz)).add(side));
      return here.add(side);
    })();
    const uv = T.uv().sub(0.5).mul(2);
    m.colorNode = rgb(0xe9f1f8).mul(light);
    m.opacityNode = falloff(0.1, 1, uv.x.abs()).mul(falloff(0.15, 1, uv.y.abs())).mul(vFade);
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 7;
    this.mesh.name = 'air';
    this.mesh.visible = false;
  }

  private birth(i: number, at: number) {
    const R = Math.random;
    // round the outside of the rider, not through him: beside hips and shoulders, over the helmet; lower down it would look like tape
    const a = (R() * 1.08 - 0.04) * Math.PI;
    const r = 0.62 + R() * 0.45;
    this.c.setXYZW(i, Math.cos(a) * r, 0.98 + Math.sin(a) * r * 0.95, 1.5 + R() * 1.4, 0.018 + R() * 0.017);
    this.b.setW(i, at);
  }

  /** `who`: the riders people play here. Nobody else needs to see his own wind. */
  update(dt: number, riders: BikeState[], who: number[]) {
    let any = false;
    for (let k = 0; k < RIDERS; k++) {
      const s = riders[who[k] ?? -1];
      const v = s ? Math.hypot(s.vx, s.vy, s.vz) : 0;
      const want = s && v > 6 && (s.mode === RiderMode.RIDE || s.mode === RiderMode.AIR) ? clamp01(s.lee * 1.25) : 0;
      this.on[k] += (want - this.on[k]) * (1 - Math.exp(-dt * 6));
      const lit = !!s && this.on[k] > 0.02;
      any ||= lit;
      for (let j = 0; j < EACH; j++) {
        const i = k * EACH + j;
        if (!lit) {
          this.a.setW(i, 0);
          continue;
        }
        // the air here is on its way with the one in front, so it goes by slower than the trees do
        const by = v * 0.62 * (0.85 + 0.3 * ((j * 0.37) % 1)) * dt;
        let z = this.b.getW(i) - by;
        const fresh = z < TO;
        if (fresh) this.birth(i, (z = FROM + (z - TO) + Math.random() * 1.2));
        const fade = smoothstep(FROM + 1, FROM - 1.6, z) * smoothstep(TO, TO + 1.6, z);
        this.a.setXYZW(i, s!.x, s!.y, s!.z, this.on[k] * fade * 0.72);
        this.b.setXYZW(i, s!.vx / v, s!.vy / v, s!.vz / v, z);
        this.d.setXYZW(i, s!.vx * dt, s!.vy * dt, s!.vz * dt, fresh ? 0 : by);
      }
    }
    this.mesh.visible = any;
    if (any) for (const q of [this.a, this.b, this.c, this.d]) q.needsUpdate = true;
  }
}
