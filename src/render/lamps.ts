/**
 * What shines at night: a lamp on every rider's helmet and bar, lanterns and floodlights beside the trail, and all that throws their
 * light back. One light in the scene does the lot: it goes through the lamps near the camera and looks the lanterns up in a map.
 */
import * as THREE from 'three/webgpu';
import type { World } from '../../shared/world.ts';
import { falloff, type N, rgb, T } from './tsl.ts';

/** lamps that light up one picture at most: the player's own and the riders around them */
const MOST = 4;
/** riders with lamps, and lights on show for each: helmet, bar, tail */
const RIDERS = 9;
const SHOW = 3;
const LED = new THREE.Color(0xffecd2);
const TAIL = new THREE.Color(0xff1408);
/** colour of the lanterns, and of the floodlights at the start and the finish */
const WARM = rgb(0xffbe78);
const FLOOD = rgb(0xffe9cc);

/** Lamps are added here instead of as spot lights of three.js: a loop over as many as there are, with light that also grazes well. */
class LampsNode extends THREE.AnalyticLightNode<THREE.Light> {
  static get type() {
    return 'LampsNode';
  }
  setup(builder: N): undefined {
    // things without a face are told by lit() what falls on them
    if (builder.material.isMeshBasicNodeMaterial || !builder.context.reflectedLight) return;
    // leaves are dull and there are layers of them: no highlights to work out there
    (this.light as unknown as { of: Lamps }).of.shine(builder.context.reflectedLight, !(builder.material.isMeshSSSNodeMaterial || builder.material.alphaTest > 0));
  }
}
class LampLight extends THREE.Light {
  readonly of: Lamps;
  constructor(of: Lamps) {
    super(0xffffff, 1);
    this.of = of;
  }
}
(LampLight as unknown as { registerNode(n: unknown): void }).registerNode(LampsNode);

interface Lamp {
  at: THREE.Vector3;
  to: THREE.Vector3;
  /** 0 off … 1 */
  on: number;
  /** metres at which the narrow beam has lost half its light */
  throw: number;
  /** a player's own lamp is brighter than those of the others */
  human: boolean;
}
export interface Glow {
  x: number;
  y: number;
  z: number;
  /** metres across */
  size: number;
  colour: number;
  power: number;
}

export class Lamps {
  readonly light: THREE.Light;
  readonly riders: Lamp[] = Array.from({ length: RIDERS }, () => ({ at: new THREE.Vector3(), to: new THREE.Vector3(0, 0, 1), on: 0, throw: 30, human: false }));
  // ---- lamps in this picture: place and strength, direction and throw
  private readonly uAt: { array: THREE.Vector4[] } & N = T.uniformArray(Array.from({ length: MOST }, () => new THREE.Vector4()), 'vec4');
  private readonly uTo: { array: THREE.Vector4[] } & N = T.uniformArray(Array.from({ length: MOST }, () => new THREE.Vector4(0, 0, 1, 30)), 'vec4');
  private readonly uN: { value: number } & N = T.uniform(0, 'int');
  // ---- the lanterns, painted into a map of the course: how bright, how high they hang, how white they are
  private readonly map: THREE.DataTexture;
  private readonly px: Float32Array;
  private readonly nx: number;
  private readonly nz: number;
  private readonly x0: number;
  private readonly z0: number;
  private readonly mid: number;
  private readonly glows: Glow[] = [];
  mesh: THREE.Mesh | null = null;
  private shown: { at: THREE.InstancedBufferAttribute; tone: THREE.InstancedBufferAttribute; to: THREE.InstancedBufferAttribute } | null = null;

  constructor(w: World) {
    const { hf } = w;
    this.nx = w.nx1;
    this.nz = w.nz1;
    this.x0 = hf.x0;
    this.z0 = hf.z0;
    const L = w.lines[0];
    this.mid = hf.h(L.x[L.n >> 1], L.z[L.n >> 1]);
    this.px = new Float32Array(this.nx * this.nz * 3);
    this.map = new THREE.DataTexture(new Uint16Array(4), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType);
    this.light = new LampLight(this);
    this.light.name = 'lamps';
  }

  // ------------------------------------------------------------ shader
  /** What reaches a place from a lamp in direction `l`, `d` metres away, as if the surface faced it. */
  private beam(a: N, b: N, l: N, d: N): N {
    const c = l.dot(b.xyz).negate().toVar();
    // two lamps in one: the helmet throws far and narrow, the bar fills the foreground
    const far = T.smoothstep(0.82, 0.99, c).div(d.div(b.w).pow(2).add(1));
    // (and a little spills to all sides, or the ground right behind the rider would be a black hole)
    const wide = T.smoothstep(-0.55, 0.95, c).mul(0.42).add(0.055).div(d.div(9).pow(2).add(1));
    return a.w.mul(far.add(wide)).mul(falloff(95, 135, d)).mul(T.smoothstep(0.15, 0.9, d));
  }
  private each(f: (a: N, b: N) => void, most = MOST) {
    T.Loop({ start: T.int(0), end: most < MOST ? this.uN.min(T.int(most)) : this.uN, type: 'int', condition: '<' }, ({ i }: { i: N }) => f(this.uAt.element(i).toVar(), this.uTo.element(i).toVar()));
  }
  /** light of the lanterns at a place, from everywhere at once */
  private lanterns(p: N): N {
    const uv = p.xz.sub(T.vec2(this.x0, this.z0)).add(0.5).div(T.vec2(this.nx, this.nz));
    const m = T.texture(this.map, uv).level(0).toVar();
    const k = m.r.max(1e-4);
    const up = p.y.sub(this.mid).sub(m.g.div(k)).div(4.2).toVar();
    return T.mix(WARM, FLOOD, m.b.div(k).clamp(0, 1)).mul(m.r).div(up.mul(up).add(1));
  }
  /** all of it on a surface */
  shine(out: { directDiffuse: N; directSpecular: N }, gloss: boolean) {
    const p = T.positionWorld;
    const n = T.normalWorld;
    const v = gloss ? T.cameraPosition.sub(p).normalize().toVar() : null;
    const dif = T.vec3(0).toVar();
    const spec = T.float(0).toVar();
    const r2 = T.roughness.max(0.09).pow(4).toVar();
    this.each((a, b) => {
      const q = a.xyz.sub(p).toVar();
      const d = q.length().max(0.05).toVar();
      const l = q.div(d).toVar();
      const e = this.beam(a, b, l, d).toVar();
      const nl = n.dot(l).toVar();
      // a lamp at head height only grazes the trail ahead: every bump and rut stands out, but flat ground must not go black.
      // What stands upright in the beam gets four times as much; the eye would adapt, a picture burns out. And up there the dark begins.
      const wall = T.mix(1, 0.5, T.smoothstep(0.3, 0.95, nl)).mul(T.mix(1, 0.3, T.smoothstep(1.5, 13, p.y.sub(a.y))));
      dif.addAssign(e.mul(nl.add(0.26).div(1.26).max(0)).mul(wall));
      if (!gloss) return;
      const h = l.add(v).normalize();
      const nh = n.dot(h).max(0);
      const lh = l.dot(h).max(0);
      const dd = nh.mul(nh).mul(r2.sub(1)).add(1.00001);
      spec.addAssign(e.mul(nl.max(0)).mul(r2).div(dd.mul(dd).mul(lh.mul(lh).max(0.1)).mul(T.roughness.mul(4).add(2))).min(12));
    });
    const led = T.vec3(LED.r, LED.g, LED.b);
    const all = dif.mul(led).add(this.lanterns(p).mul(n.y.mul(0.3).add(0.7)));
    out.directDiffuse.addAssign(all.mul(T.diffuseContribution).mul(1 / Math.PI));
    if (gloss) out.directSpecular.addAssign(spec.mul(led).mul(T.specularColorBlended));
  }
  /** what dust, flakes and other things without a face catch */
  lit(p: N): N {
    return T.Fn(() => {
      const s = T.float(0).toVar();
      const at = p.toVar();
      this.each((a, b) => {
        const q = a.xyz.sub(at).toVar();
        const d = q.length().max(0.05).toVar();
        s.addAssign(this.beam(a, b, q.div(d), d));
      });
      return T.vec3(LED.r, LED.g, LED.b).mul(s.min(9)).add(this.lanterns(at)).mul(1 / Math.PI);
    })();
  }
  /**
   * Printed boards, tape and badges are made of stuff that sends light back to where it came from: seen from right behind the lamp they
   * stand out from far away, for everybody else they do not.
   */
  back(k = 1): N {
    return T.Fn(() => {
      const s = T.float(0).toVar();
      const p = T.positionWorld;
      const v = p.sub(T.cameraPosition).normalize().toVar();
      this.each((a, b) => {
        const q = p.sub(a.xyz).toVar();
        const d = q.length().max(0.05).toVar();
        const l = q.div(d).toVar();
        s.addAssign(T.smoothstep(0.975, 0.9992, l.dot(v)).mul(this.beam(a, b, l.negate(), d)).mul(T.smoothstep(4, 22, d)));
      });
      return T.vec3(LED.r, LED.g, LED.b).mul(s.mul(0.62 * k));
    })();
  }
  /** The beams in the air, for the chain of effects: light that dust and mist scatter on its way, up to what stands in the picture there. */
  air(depth: N, cam: THREE.PerspectiveCamera): N {
    const live = (v: THREE.Vector3, f: (v: THREE.Vector3) => void) => T.uniform(v).onRenderUpdate((_: unknown, self: { value: THREE.Vector3 }) => {
      f(self.value);
      return self.value;
    });
    const eye = live(new THREE.Vector3(), (v) => v.setFromMatrixPosition(cam.matrixWorld));
    const inv = T.uniform(cam.projectionMatrixInverse);
    const world = T.uniform(cam.matrixWorld);
    const near = T.reference('near', 'float', cam);
    const far = T.reference('far', 'float', cam);
    return T.Fn(() => {
      const at = T.uv();
      const z = T.projectionDepth(depth.sample(at).r, near, far);
      const ray = world.mul(T.vec4(T.getViewPosition(at, z, inv), 1)).xyz.sub(eye).toVar();
      const len = ray.length().toVar();
      ray.divAssign(len);
      len.assign(len.min(70));
      const noise = T.interleavedGradientNoise(T.screenCoordinate.xy.add(T.frameId.mod(32).mul(5.588))).toVar();
      const s = T.float(0).toVar();
      this.each((a, b) => {
        // steps that lie close together where the ray passes the lamp: the angle seen from there grows evenly
        const q = a.xyz.sub(eye).toVar();
        const m = q.dot(ray).toVar();
        const h = q.dot(q).sub(m.mul(m)).max(0.09).sqrt().toVar();
        T.If(h.lessThan(11), () => {
          const t0 = T.atan(m.negate().div(h)).toVar();
          const t1 = T.atan(len.sub(m).div(h)).toVar();
          const sum = T.float(0).toVar();
          const K = 4;
          for (let i = 0; i < K; i++) {
            const w = T.tan(T.mix(t0, t1, noise.add(i).div(K))).mul(h).toVar();
            const to = ray.mul(w.add(m)).sub(q).toVar();
            const d = to.length().max(0.05).toVar();
            const c = to.dot(b.xyz).div(d);
            sum.addAssign(T.smoothstep(0.8, 0.99, c).add(T.smoothstep(0.2, 0.9, c).mul(0.16)).mul(T.exp(d.mul(-0.055))));
          }
          // whoever looks out from right beside the lamp would see nothing but this glare
          const own = T.smoothstep(0.4, 3.4, q.length()).mul(0.84).add(0.16);
          s.addAssign(sum.mul(a.w).mul(t1.sub(t0)).div(h.mul(K)).mul(falloff(7, 11, h)).mul(own));
        });
      }, 2);
      return T.vec3(LED.r, LED.g, LED.b).mul(s);
    })();
  }

  // ------------------------------------------------------------ beside the trail
  /** A lantern `power` bright, `h` metres above the ground at `y`; `white`: 0 a flame, 1 a floodlight. */
  lantern(x: number, y: number, z: number, h: number, power: number, reach: number, white = 0) {
    const { nx, nz, px } = this;
    const ci = x - this.x0;
    const cj = z - this.z0;
    const h2 = h * h;
    for (let j = Math.max(1, Math.floor(cj - reach)); j <= Math.min(nz - 2, cj + reach); j++)
      for (let i = Math.max(1, Math.floor(ci - reach)); i <= Math.min(nx - 2, ci + reach); i++) {
        const d2 = (i - ci) ** 2 + (j - cj) ** 2;
        const w = Math.max(0, 1 - d2 / (reach * reach));
        if (w <= 0) continue;
        const e = (power * w * w) / (1 + d2 / (h2 + 2));
        const k = (j * nx + i) * 3;
        px[k] += e;
        px[k + 1] += e * (y + h * 0.35 - this.mid);
        px[k + 2] += e * white;
      }
  }
  glow(g: Glow) {
    this.glows.push(g);
  }

  /** Everything beside the trail is in place: paint the map and hang up all the small lights in one mesh. */
  finish() {
    const n = this.nx * this.nz;
    const half = new Uint16Array(n * 4);
    const { toHalfFloat } = THREE.DataUtils;
    for (let i = 0; i < n; i++) if (this.px[i * 3] > 0) for (let c = 0; c < 3; c++) half[i * 4 + c] = toHalfFloat(this.px[i * 3 + c]);
    this.map.image = { data: half, width: this.nx, height: this.nz };
    this.map.magFilter = this.map.minFilter = THREE.LinearFilter;
    this.map.wrapS = this.map.wrapT = THREE.ClampToEdgeWrapping;
    this.map.needsUpdate = true;

    const own = RIDERS * SHOW;
    const all = own + this.glows.length;
    const g = new THREE.InstancedBufferGeometry();
    const plane = new THREE.PlaneGeometry(1, 1);
    g.setIndex(plane.index);
    for (const k of ['position', 'normal', 'uv']) g.setAttribute(k, plane.attributes[k]);
    const mk = (name: string) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(all * 4), 4);
      a.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(name, a);
      return a;
    };
    this.shown = { at: mk('glowAt'), tone: mk('glowTone'), to: mk('glowTo') };
    const C = new THREE.Color();
    this.glows.forEach((q, k) => {
      const i = own + k;
      C.set(q.colour);
      this.shown!.at.setXYZW(i, q.x, q.y, q.z, q.size);
      this.shown!.tone.setXYZW(i, C.r, C.g, C.b, q.power);
      this.shown!.to.setXYZW(i, 0, 0, 0, 0);
    });
    g.instanceCount = all;
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false });
    const at = T.attribute('glowAt', 'vec4');
    const tone = T.attribute('glowTone', 'vec4');
    const to = T.attribute('glowTo', 'vec4');
    const vTone = T.varyingProperty('vec4', 'glowLit');
    m.positionNode = T.Fn((b: N) => {
      const eye = T.cameraPosition.sub(at.xyz).toVar();
      const d = eye.length().max(0.01).toVar();
      eye.divAssign(d);
      // from far away never smaller than a point one can see, only fainter; and never right at the lens
      const px = d.mul(2).div(T.cameraProjectionMatrix.element(T.int(1)).y).div(T.screenSize.y);
      const size = at.w.max(px.mul(3.2)).toVar();
      const thin = at.w.div(size);
      // a lamp shines ahead, a tail light back; lanterns shine all around
      const seen = T.select(to.w.greaterThan(0.5), T.smoothstep(-0.05, 0.75, to.xyz.dot(eye)), 1);
      vTone.assign(T.vec4(tone.rgb.mul(tone.w), seen.mul(thin.mul(0.55).add(0.45)).mul(T.smoothstep(0.7, 1.8, d))));
      const r = T.vec3(eye.z, 0, eye.x.negate()).normalize().toVar();
      const u = eye.cross(r).toVar();
      const out = at.xyz.add(eye.mul(0.16)).add(r.mul(T.positionGeometry.x).add(u.mul(T.positionGeometry.y)).mul(T.select(tone.w.greaterThan(0), size, 0))).toVar();
      if (b.needsPreviousData?.()) T.positionPrevious.assign(out);
      return out;
    })();
    const rr = T.uv().sub(0.5).mul(2).length().toVar();
    const core = falloff(0.12, 0.34, rr);
    const halo = rr.oneMinus().max(0).pow(3).mul(0.2);
    m.colorNode = vTone.rgb;
    m.opacityNode = core.add(halo).min(1).mul(vTone.a);
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 7;
    this.mesh.name = 'lights';
  }

  // ------------------------------------------------------------ the riders
  /** Where the lights of rider i are now: helmet, bar and tail, and where he looks. */
  ride(i: number, on: number, human: boolean, head: THREE.Vector3, bar: THREE.Vector3, tail: THREE.Vector3, to: THREE.Vector3, back: THREE.Vector3, reach: number) {
    const q = this.riders[i];
    if (!q || !this.shown) return;
    q.at.copy(head).addScaledVector(to, 0.2);
    q.to.copy(to);
    q.on = on;
    q.human = human;
    q.throw = reach;
    const { at, tone, to: dir } = this.shown;
    const k = i * SHOW;
    at.setXYZW(k, head.x, head.y, head.z, 0.3);
    tone.setXYZW(k, LED.r, LED.g, LED.b, 15 * on);
    dir.setXYZW(k, to.x, to.y, to.z, 1);
    at.setXYZW(k + 1, bar.x, bar.y, bar.z, 0.22);
    tone.setXYZW(k + 1, LED.r, LED.g, LED.b, 11 * on);
    dir.setXYZW(k + 1, to.x, to.y, to.z, 1);
    at.setXYZW(k + 2, tail.x, tail.y, tail.z, 0.2);
    tone.setXYZW(k + 2, TAIL.r, TAIL.g, TAIL.b, 5 * on);
    dir.setXYZW(k + 2, back.x, back.y, back.z, 1);
  }
  /** once per picture, when all riders have been told */
  flush() {
    if (!this.shown) return;
    for (const a of [this.shown.at, this.shown.tone, this.shown.to]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, RIDERS * SHOW * 4);
      a.needsUpdate = true;
    }
  }
  private readonly order: { q: Lamp; d: number }[] = [];
  /** The lamps that count for whoever looks through this camera. Right before each view is rendered. */
  aim(cam: THREE.Camera) {
    const list = this.order;
    list.length = 0;
    const e = cam.matrixWorld.elements;
    for (const q of this.riders) {
      if (q.on <= 0) continue;
      const x = q.at.x - e[12];
      const y = q.at.y - e[13];
      const z = q.at.z - e[14];
      const d = Math.hypot(x, y, z);
      // a lamp behind the camera counts as well: it shines past
      const ahead = -(x * e[8] + y * e[9] + z * e[10]);
      if (d < 85 && ahead > -30) list.push({ q, d: d + (ahead < 0 ? -ahead * 0.8 : 0) });
    }
    list.sort((a, b) => a.d - b.d);
    // three are plenty for one picture; in split screen the fourth player shall not ride without
    const most = this.riders.filter((q) => q.human && q.on > 0).length > 2 ? MOST : MOST - 1;
    const n = Math.min(most, list.length);
    for (let i = 0; i < n; i++) {
      const { q, d } = list[i];
      // whoever falls out of the list has faded away before
      const next = i === most - 1 && list.length > most ? Math.min(1, (list[most].d - d) / 4) : 1;
      const k = q.on * (q.human ? 1.15 : 0.5) * Math.min(1, (85 - Math.min(85, d)) / 25) * next;
      this.uAt.array[i].set(q.at.x, q.at.y, q.at.z, POWER * k);
      this.uTo.array[i].set(q.to.x, q.to.y, q.to.z, q.throw);
    }
    this.uN.value = n;
  }

  dispose() {
    this.map.dispose();
    this.light.dispose();
  }
}
/** brightness of a lamp close by, on the scale of the sun: a clear noon has 9 */
const POWER = 10;
