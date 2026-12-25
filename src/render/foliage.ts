/**
 * Every tree, fern, stone and tuft of grass. All instances live in one buffer on the graphics card; a compute shader decides
 * per camera what is visible and at which level of detail and fills the draw commands itself. The CPU never touches them.
 */
import * as THREE from 'three/webgpu';
import { clamp01, TAU } from '../../shared/math.ts';
import type { Gfx, Level } from './gfx.ts';
import type { Weather } from './looks.ts';
import { split } from './lib/split.js';
import { falloff, matte, type N, rgb, T } from './tsl.ts';

export interface PartMaterial {
  kind: 'bark' | 'leaf' | 'rock' | 'card';
  map: THREE.Texture;
  normalMap?: THREE.Texture | null;
  /** r = occlusion, g = roughness */
  orm?: THREE.Texture | null;
  roughness?: number;
  alphaTest?: number;
  translucency?: number;
  tint?: number;
  /** metres the tips move in a normal breeze */
  wind?: number;
  /** grass: light it like the ground it stands on */
  groundLit?: boolean;
  /** impostor atlas: how many views side by side */
  views?: number;
  moss?: number;
  /** stones take on the colour of their mountain, whatever the photo was taken of */
  stone?: number;
}
export interface SpeciesLod {
  parts: { geometry: THREE.BufferGeometry; material: PartMaterial }[];
  /** drawn up to this distance (metres, before quality scaling) */
  far: number;
  shadow: boolean;
}
export interface Species {
  name: string;
  lods: SpeciesLod[];
  /** bounding sphere, metres at scale 1 */
  radius: number;
  height: number;
  /** x, y, z, yaw, scale, tilt x, tilt z, random per instance */
  instances: Float32Array;
  /** small plants thin out with distance and with the quality setting */
  thin?: boolean;
  /** keep casting shadows from just outside the picture */
  casts?: boolean;
}

const MAX_LODS = 4;
/** how far around a change of detail both versions are mixed; short, because at speed the mixing pattern shows more than the change */
const FADE = 1.04;
/** metres; the ground is divided into squares so that the CPU can tell which species are near at all */
const CELL = 48;

/** Which of the sun's three shadow maps an object is drawn into. Pictures use layer mask 1, the maps 1 plus their own bit. */
class CastLayers extends THREE.Layers {
  cast = 0b1110;
  test(l: THREE.Layers) {
    return l.mask === 1 || (this.cast & l.mask) !== 0;
  }
}
interface Draw {
  mesh: THREE.Mesh;
  species: number;
  lod: number;
  near: number;
  far: number;
  layers: CastLayers;
}

export class Foliage {
  readonly group = new THREE.Group();
  readonly uTime = T.uniform(0);
  private readonly uPrevTime = T.uniform(0);
  readonly uWind = T.uniform(new THREE.Vector3(0.8, 0.6, 1));
  /** riders push small plants aside: x, y, z, strength */
  readonly uPush = T.uniformArray(Array.from({ length: 8 }, () => new THREE.Vector4(0, -1e4, 0, 0)), 'vec4');
  private readonly planes = Array.from({ length: 6 }, () => new THREE.Vector4());
  private readonly uPlanes = T.uniformArray(this.planes, 'vec4');
  private readonly uCam = T.uniform(new THREE.Vector3());
  private readonly uFar = T.uniform(1);
  private readonly uPlants = T.uniform(1);
  private readonly uFocal = T.uniform(1);
  private readonly species: Species[] = [];
  private readonly materials = new Map<string, THREE.Material>();
  private passes: N[] = [];
  private readonly owned: N[] = [];
  private instA!: N;
  private instB!: N;
  private visible!: N;
  private readonly gfx: Gfx;
  private readonly frustum = new THREE.Frustum();
  private readonly pv = new THREE.Matrix4();
  total = 0;
  private args!: THREE.IndirectStorageBufferAttribute;
  private readonly draws: Draw[] = [];
  /** per ground square: middle x, z, lowest and highest point, and the species that grow there */
  private readonly cells = new Map<number, { x: number; z: number; lo: number; hi: number; sp: number[] }>();
  /** tangent of the sun's height: how long shadows are */
  sunSlope = 1;
  private shadowFar = 190;
  private readonly ball = new THREE.Sphere();

  /** set before finish() */
  weather: Weather | null = null;

  constructor(gfx: Gfx) {
    this.gfx = gfx;
  }

  add(s: Species) {
    if (s.instances.length) this.species.push(s);
  }

  /** Upload everything and build the compute passes and meshes. Call once, after all add()s. */
  finish(openAt: (x: number, z: number) => number = () => 1) {
    const n = this.species.reduce((a, s) => a + s.instances.length / 8, 0);
    this.total = n;
    if (n === 0) return;
    const A = new Float32Array(n * 4);
    const B = new Float32Array(n * 4);
    const nS = this.species.length;
    const draws: { species: number; lod: number; geo: THREE.BufferGeometry; mat: PartMaterial; shadow: boolean }[] = [];
    // table rows per species: [far0..far3], [radius, height, thin, castMargin], region starts
    const tFar = Array.from({ length: nS }, () => new THREE.Vector4(0, 0, 0, 0));
    const tInfo = Array.from({ length: nS }, () => new THREE.Vector4());
    const tStart = Array.from({ length: nS }, () => new THREE.Vector4());
    let at = 0;
    let region = 0;
    this.species.forEach((s, k) => {
      const c = s.instances.length / 8;
      for (let i = 0; i < c; i++) {
        const q = i * 8;
        A.set([s.instances[q], s.instances[q + 1], s.instances[q + 2], s.instances[q + 4]], at * 4);
        // species number and the instance's random value share one float
        const cx = Math.floor(s.instances[q] / CELL);
        const cz = Math.floor(s.instances[q + 2] / CELL);
        const key = cx * 4096 + cz;
        let cell = this.cells.get(key);
        if (!cell) this.cells.set(key, (cell = { x: (cx + 0.5) * CELL, z: (cz + 0.5) * CELL, lo: 1e9, hi: -1e9, sp: [] }));
        cell.lo = Math.min(cell.lo, s.instances[q + 1]);
        cell.hi = Math.max(cell.hi, s.instances[q + 1] + s.height * s.instances[q + 4]);
        if (cell.sp[cell.sp.length - 1] !== k) cell.sp.push(k);
        // and so do the way it faces and how much of the sky it sees, in 64 steps
        const yaw = ((s.instances[q + 3] % TAU) + TAU) % TAU + 8 * Math.round(63 * clamp01(openAt(s.instances[q], s.instances[q + 2])));
        B.set([yaw, s.instances[q + 5], s.instances[q + 6], k + Math.min(0.999, s.instances[q + 7])], at * 4);
        at++;
      }
      let far = 0;
      for (let l = 0; l < MAX_LODS; l++) {
        const L = s.lods[l];
        if (L) far = L.far;
        tFar[k].setComponent(l, L ? L.far : far);
        tStart[k].setComponent(l, region);
        if (L) {
          region += c;
          for (const p of L.parts) draws.push({ species: k, lod: l, geo: p.geometry, mat: p.material, shadow: L.shadow });
        }
      }
      tInfo[k].set(s.radius, s.height, s.thin ? 1 : 0, s.casts ? s.height * 1.25 : 0);
    });
    this.instA = T.instancedArray(A, 'vec4');
    this.instB = T.instancedArray(B, 'vec4');
    this.visible = T.instancedArray(region, 'uint');
    const uF = T.uniformArray(tFar, 'vec4');
    const uI = T.uniformArray(tInfo, 'vec4');
    const uS = T.uniformArray(tStart, 'vec4');
    const nC = nS * MAX_LODS;
    const counts = T.instancedArray(nC, 'uint').toAtomic();
    this.owned.push(this.instA, this.instB, this.visible, counts);
    const drawData = new Uint32Array(draws.length * 5);
    draws.forEach((d, i) => drawData.set([d.geo.index!.count, 0, 0, 0, 0], i * 5));
    this.args = new THREE.IndirectStorageBufferAttribute(drawData, 5);
    const args = T.storage(this.args, 'uint', draws.length * 5);
    const drawSrc = T.uniformArray(draws.map((d) => d.species * MAX_LODS + d.lod), 'uint');

    const clear = T.Fn(() => {
      T.atomicStore(counts.element(T.instanceIndex), T.uint(0));
    })().compute(nC);

    const cull = T.Fn(() => {
      const i = T.instanceIndex;
      const a = this.instA.element(i).toVar();
      const b = this.instB.element(i).toVar();
      const sp = T.uint(b.w.floor()).toVar();
      const rnd = b.w.fract();
      const info = uI.element(sp).toVar();
      const far = uF.element(sp).toVar();
      const start = uS.element(sp).toVar();
      const c = a.xyz.add(T.vec3(0, info.y.mul(0.5).mul(a.w), 0)).toVar();
      const d = c.sub(this.uCam).length().toVar();
      const r = info.x.mul(a.w).add(T.select(d.lessThan(130), info.w, 0)).toVar();
      const ok = T.bool(true).toVar();
      for (let p = 0; p < 5; p++) {
        const pl = this.uPlanes.element(p);
        ok.assign(ok.and(pl.xyz.dot(c).add(pl.w).greaterThan(r.negate())));
      }
      const reach = this.uFar.mul(this.uFocal).toVar();
      // small plants: fewer of them far away and on slow machines, the rest a little bigger (see the vertex stage)
      const maxFar = far.w.mul(reach);
      const keep = T.mix(T.float(1), this.uPlants.mul(falloff(0.35, 1, d.div(maxFar)).mul(0.8).add(0.2)), info.z);
      ok.assign(ok.and(rnd.lessThan(keep)).and(d.lessThan(maxFar)));
      T.If(ok, () => {
        const w = FADE;
        const near = T.float(0).toVar();
        for (let l = 0; l < MAX_LODS; l++) {
          const f = [far.x, far.y, far.z, far.w][l].mul(reach).toVar();
          const prev = near.toVar();
          // both neighbours are drawn inside the short overlap where one dissolves into the other
          T.If(f.greaterThan(prev).and(d.lessThan(f.mul(w))).and(d.greaterThan(prev.div(w))), () => {
            const first = [start.x, start.y, start.z, start.w][l].toUint().toVar();
            const k = T.atomicAdd(counts.element(sp.mul(T.uint(MAX_LODS)).add(T.uint(l))), T.uint(1)).toVar();
            this.visible.element(first.add(k)).assign(i);
          });
          near.assign(f);
        }
      });
    })().compute(n);

    const emit = T.Fn(() => {
      const src = drawSrc.element(T.instanceIndex);
      args.element(T.instanceIndex.mul(T.uint(5)).add(T.uint(1))).assign(T.atomicLoad(counts.element(src)));
    })().compute(draws.length);
    this.passes = [clear, cull, emit];

    draws.forEach((d, i) => {
      const g = new THREE.BufferGeometry();
      for (const k in d.geo.attributes) g.setAttribute(k, d.geo.attributes[k]);
      g.setIndex(d.geo.index);
      g.setIndirect(this.args, i * 20);
      const m = new THREE.Mesh(g, this.material(d.mat));
      const s = this.species[d.species];
      m.count = 1;
      m.frustumCulled = false;
      m.castShadow = d.shadow;
      m.receiveShadow = true;
      m.name = `${s.name.replace(/\W/g, '_')}_${d.lod}`;
      m.userData.start = tStart[d.species].getComponent(d.lod);
      m.userData.near = d.lod === 0 ? 0 : tFar[d.species].getComponent(d.lod - 1);
      m.userData.far = tFar[d.species].getComponent(d.lod);
      m.userData.last = d.lod === s.lods.length - 1 ? 1 : 0;
      m.userData.mid = s.height * 0.5;
      const layers = new CastLayers();
      m.layers = layers;
      this.draws.push({ mesh: m, species: d.species, lod: d.lod, near: m.userData.near, far: m.userData.far, layers });
      this.group.add(m);
    });
  }

  setLevel(l: Level) {
    this.uFar.value = l.plantFar;
    this.uPlants.value = l.plants;
    this.shadowFar = l.shadowFar;
  }

  private near: Uint8Array = new Uint8Array(0);
  /** Leave out whatever cannot possibly be near enough: an empty draw still costs time on the CPU. */
  private pick(cam: THREE.PerspectiveCamera, reach: number) {
    const C = this.uCam.value;
    const nS = this.species.length;
    if (this.near.length !== nS * MAX_LODS) this.near = new Uint8Array(nS * MAX_LODS);
    const on = this.near.fill(0);
    let longest = 0;
    for (const s of this.species) longest = Math.max(longest, s.lods[s.lods.length - 1].far);
    longest *= reach * 1.1;
    const half = CELL * 0.71;
    const cx = Math.floor(C.x / CELL);
    const cz = Math.floor(C.z / CELL);
    const n = Math.ceil(longest / CELL) + 1;
    for (let i = cx - n; i <= cx + n; i++)
      for (let j = cz - n; j <= cz + n; j++) {
        const c = this.cells.get(i * 4096 + j);
        if (!c) continue;
        const flat = Math.hypot(c.x - C.x, c.z - C.z);
        if (flat - half > longest) continue;
        const mid = (c.lo + c.hi) / 2;
        this.ball.center.set(c.x, mid, c.z);
        // generous: what stands behind the camera may still throw its shadow into the picture
        this.ball.radius = Math.hypot(half, (c.hi - c.lo) / 2) + 30;
        if (flat > 90 && !this.frustum.intersectsSphere(this.ball)) continue;
        const dMin = Math.max(0, flat - half);
        const dMax = Math.hypot(flat + half, Math.max(Math.abs(c.lo - C.y), Math.abs(c.hi - C.y)));
        for (const k of c.sp) {
          const L = this.species[k].lods;
          let near = 0;
          for (let l = 0; l < L.length; l++) {
            const far = L[l].far * reach;
            if (dMin < far * 1.1 && dMax > near / 1.1) on[k * MAX_LODS + l] = 1;
            near = far;
          }
        }
      }
    // where the three shadow maps end, same rule as SunLightShadow3
    const a = cam.near;
    const f = this.shadowFar;
    const ends = [split(a, f, 1), split(a, f, 2), f];
    const t = Math.tan((cam.fov * Math.PI) / 360);
    // the corners of the picture are further away than its middle
    const corner = Math.sqrt(1 + t * t * (1 + cam.aspect * cam.aspect));
    for (const d of this.draws) {
      d.mesh.visible = on[d.species * MAX_LODS + d.lod] === 1;
      if (!d.mesh.visible || !d.mesh.castShadow) continue;
      const throwLen = (this.species[d.species].height * 1.35) / this.sunSlope;
      const from = d.near * reach * 0.9 - throwLen;
      const to = d.far * reach * 1.1 + throwLen;
      let m = 0;
      for (let i = 0; i < 3; i++) if (to >= (i ? ends[i - 1] * 0.9 : 0) && from <= ends[i] * corner) m |= 2 << i;
      d.layers.cast = m;
    }
  }

  /** Decide what this camera sees. Call right before rendering its view. */
  cull(cam: THREE.PerspectiveCamera) {
    if (!this.passes.length) return;
    this.pv.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.pv, cam.coordinateSystem);
    // near plane last and unused: things right at the lens are kept
    const P = this.frustum.planes;
    for (let i = 0; i < 6; i++) this.planes[i].set(P[i].normal.x, P[i].normal.y, P[i].normal.z, P[i].constant);
    this.uCam.value.setFromMatrixPosition(cam.matrixWorld);
    // a long lens shows more detail far away, a wide one less
    this.uFocal.value = Math.min(1.6, 0.7 / Math.tan((cam.fov * Math.PI) / 360));
    this.pick(cam, this.uFar.value * this.uFocal.value);
    this.gfx.renderer.compute(this.passes as never);
  }

  tick(time: number) {
    this.uPrevTime.value = this.uTime.value;
    this.uTime.value = time;
  }

  private material(p: PartMaterial): THREE.Material {
    const key = [p.kind, p.map.uuid, p.normalMap?.uuid, p.orm?.uuid, p.alphaTest, p.translucency, p.tint, p.wind, p.groundLit, p.views, p.moss, p.stone].join('|');
    const have = this.materials.get(key);
    if (have) return have;
    const leafy = p.kind === 'leaf' || p.kind === 'card';
    const m = leafy && p.translucency ? new THREE.MeshSSSNodeMaterial() : new THREE.MeshStandardNodeMaterial();
    const soaked = this.weather?.wet ?? 0;
    matte(m, T.float((p.kind === 'rock' ? 0.45 : p.groundLit ? 0.18 : 0.32) * (1 + soaked * (p.kind === 'rock' ? 1.1 : p.kind === 'card' ? -0.7 : 0.25))));
    m.metalness = 0;
    const own = (k: string, t = 'float') => T.uniform(0, t).onObjectUpdate(({ object }: { object: THREE.Object3D }) => object.userData[k]);
    const start = own('start', 'uint');
    const near = own('near');
    const farR = own('far');
    const last = own('last');
    const mid = own('mid');
    const reach = this.uFar.mul(this.uFocal);
    const vRnd = T.varyingProperty('float', 'vRnd');
    const vDist = T.varyingProperty('float', 'vDist');
    const vAo = T.varyingProperty('float', 'vAo');
    const vUv = T.varyingProperty('vec2', 'vUv');
    const vUp = T.varyingProperty('vec3', 'vUp');
    const vOpen = T.varyingProperty('float', 'vOpen');
    const hasColor = p.kind === 'leaf' || p.kind === 'bark';

    m.positionNode = T.Fn((builder: N) => {
      const id = this.visible.element(start.add(T.instanceIndex));
      const a = this.instA.element(id).toVar();
      const b = this.instB.element(id).toVar();
      const rnd = b.w.fract().toVar();
      const open = b.x.div(8).floor().toVar();
      b.x.subAssign(open.mul(8));
      // the same distance the culling uses: to the middle of the plant, not its foot
      const d = a.xyz.add(T.vec3(0, mid.mul(a.w), 0)).sub(this.uCam).length().toVar();
      vRnd.assign(rnd);
      vDist.assign(d);
      vUv.assign(T.uv());
      const col = hasColor ? T.attribute('color', 'vec4').toVar() : T.vec4(0, 0, 1, 1);
      vAo.assign(col.z);
      // the foot of a plant stands in the same light as the ground, its crown in the open
      vOpen.assign(p.views ? T.float(1) : T.mix(open.div(63), T.float(1), T.smoothstep(1, 9, T.positionGeometry.y.mul(a.w))));
      const out = T.vec3(0).toVar();
      const tilt = b.yz;
      vUp.assign(T.vec3(tilt.x, 1, tilt.y).normalize());
      // (a meadow closes its gaps with distance by growing wider; the small tufts that stand alone on the trail stay slim and upright,
      // or they lie there like green pancakes)
      const alone = p.groundLit ? falloff(0.58, 0.72, a.w).toVar() : T.float(0);
      const grown = p.groundLit ? T.float(1).add(T.smoothstep(6, 40, d).mul(0.7).mul(alone.oneMinus())).sub(alone.mul(0.22)).toVar() : T.float(1);
      if (p.views) {
        // impostor: a card that turns to the camera about its own axis and shows the nearest of the photographed sides
        const to = this.uCam.sub(a.xyz).toVar();
        const yaw = T.atan(to.x, to.z).toVar();
        const right = T.vec3(T.cos(yaw), 0, T.sin(yaw).negate());
        out.assign(a.xyz.add(right.mul(T.positionGeometry.x.mul(a.w))).add(T.vec3(0, T.positionGeometry.y.mul(a.w), 0)));
        const v = yaw.sub(b.x).div(Math.PI * 2).add(2).fract().mul(p.views).add(0.5).floor().mod(p.views);
        vUv.assign(T.vec2(T.uv().x.add(v).div(p.views), T.uv().y));
        const back = to.mul(T.vec3(1, 0, 1)).normalize();
        T.normalLocal.assign(back);
        if (builder.needsPreviousData?.()) T.positionPrevious.assign(out);
        return out;
      }
      const s = T.sin(b.x);
      const c = T.cos(b.x);
      const turn = (v: N) => T.vec3(v.x.mul(c).add(v.z.mul(s)), v.y, v.z.mul(c).sub(v.x.mul(s)));
      const q = turn(T.positionGeometry.mul(a.w).mul(p.groundLit ? T.vec3(grown, T.float(1).add(grown.sub(1).max(0).mul(0.35)).add(alone.mul(0.55)), grown) : T.vec3(1))).toVar();
      const nn = turn(T.normalGeometry).toVar();
      // lean with the slope
      const y0 = q.y.toVar();
      q.y.subAssign(tilt.x.mul(q.x).add(tilt.y.mul(q.z)));
      q.x.addAssign(tilt.x.mul(y0));
      q.z.addAssign(tilt.y.mul(y0));
      // (rock is tilted by up to 30 degrees, there the height of the normal counts as well)
      T.normalLocal.assign(T.vec3(nn.x.add(tilt.x.mul(nn.y)), p.kind === 'rock' ? nn.y.sub(tilt.x.mul(nn.x)).sub(tilt.y.mul(nn.z)) : nn.y, nn.z.add(tilt.y.mul(nn.y))).normalize());
      const base = a.xyz.add(q).toVar();
      if (!p.wind) {
        if (builder.needsPreviousData?.()) T.positionPrevious.assign(base);
        return base;
      }
      const bend = (hasColor ? col.x : T.positionGeometry.y).mul(p.wind).toVar();
      const ph = (hasColor ? col.y.mul(6.28) : T.float(0)).add(rnd.mul(6.28)).toVar();
      const sway = (t: N) => {
        const gust = T.sin(t.mul(0.61).add(a.x.mul(0.031)).add(a.z.mul(0.043))).mul(0.5).add(0.5);
        const w1 = T.sin(t.mul(1.7).add(a.x.mul(0.12)).add(a.z.mul(0.09)).add(rnd.mul(2))).mul(0.5).add(0.55);
        const w2 = T.sin(t.mul(5.3).add(ph)).mul(0.28);
        const amt = gust.mul(0.8).add(0.35).mul(w1.add(w2)).mul(bend).mul(this.uWind.z).mul(this.weather ? 1.9 : 1);
        return T.vec3(this.uWind.x.mul(amt), T.sin(t.mul(4.1).add(ph)).mul(bend).mul(0.16), this.uWind.y.mul(amt));
      };
      // plants are pushed down and away by whoever rides through them
      const press = T.vec3(0).toVar();
      if (p.groundLit || p.kind === 'leaf') {
        T.If(d.lessThan(45), () => {
          T.Loop({ start: T.int(0), end: T.int(8), type: 'int', condition: '<' }, ({ i }: { i: N }) => {
            const w = this.uPush.element(i);
            const v = a.xz.sub(w.xz).toVar();
            const l = v.length().toVar();
            const k = falloff(0.25, 1.15, l).mul(w.w).mul(falloff(1.2, 2.4, a.y.sub(w.y).abs()));
            press.addAssign(T.vec3(v.x.div(l.max(0.05)).mul(0.5), -0.75, v.y.div(l.max(0.05)).mul(0.5)).mul(k).mul(q.y.min(1.2)));
          });
        });
      }
      out.assign(base.add(sway(this.uTime)).add(press));
      if (builder.needsPreviousData?.()) T.positionPrevious.assign(base.add(sway(this.uPrevTime)).add(press));
      return out;
    })();

    // ---- dissolve between levels of detail instead of popping
    const noise = T.interleavedGradientNoise(T.screenCoordinate.xy.add(T.frameId.mod(32).mul(5.588)));
    const f0 = near.mul(reach);
    const f1 = farR.mul(reach);
    const inn = T.smoothstep(f0.div(FADE), f0.mul(FADE), vDist);
    const outt = T.smoothstep(f1.div(FADE), f1.mul(FADE), vDist);
    const endFade = T.smoothstep(f1.mul(0.86), f1, vDist);
    const shown = T.select(near.lessThan(0.01), T.bool(true), noise.lessThan(inn)).and(T.select(last.greaterThan(0.5), noise.greaterThan(endFade), noise.greaterThanEqual(outt)));
    m.maskNode = shown;
    (m as unknown as { maskShadowNode: N }).maskShadowNode = T.bool(true);

    const tex = T.texture(p.map, vUv).toVar();
    const tint = rgb(p.tint ?? 0xffffff);
    const vary = T.vec3(1).add(T.vec3(0.22, 0.13, 0.05).mul(vRnd.sub(0.5)));
    const ao = T.mix(T.float(0.32), T.float(1), vAo).toVar();
    let base: N = tex.rgb.mul(tint).mul(vary);
    // far trees are pictures, taken in even light: give them back the depth of a crown, dark at the foot, or they stand on the meadow like toys
    if (p.views) base = base.mul(T.vec3(0.66, 0.73, 0.82)).mul(T.mix(T.float(1.1), T.float(0.45), vUv.y));
    if (p.stone !== undefined) {
      const mean = T.texture(p.map, T.vec2(0.5)).level(9).rgb.max(0.015);
      const grey = tex.rgb.dot(T.vec3(0.3, 0.59, 0.11)).div(mean.dot(T.vec3(0.3, 0.59, 0.11)));
      // keep a third of the photo's own hues, or every stone looks painted
      base = T.mix(T.vec3(grey), tex.rgb.div(mean), 0.35).min(2.6).mul(rgb(p.stone)).mul(vary);
    }
    if (p.moss) {
      // moss settles on what faces the sky
      const up = T.smoothstep(0.15, 0.8, T.normalWorldGeometry.y.add(T.mx_noise_float(T.positionWorld.mul(2.3)).mul(0.35))).mul(p.moss);
      base = T.mix(base, rgb(0x3d4a1c).mul(tex.g.mul(1.6).add(0.35)), up);
    }
    const wx = this.weather;
    if (wx?.cover) {
      // fresh snow on whatever faces the sky; blades of grass carry it on their tips
      const up = p.kind === 'card' && p.normalMap ? T.texture(p.normalMap, vUv).y.mul(2).sub(1) : p.groundLit ? T.varying(T.positionGeometry.y).mul(5).sub(0.35) : leafy ? T.varying(T.normalLocal).normalize().y : T.normalWorldGeometry.y;
      const flecks = T.mx_noise_float(T.positionWorld.mul(leafy ? 3.1 : 2.2)).mul(0.4).add(tex.g.sub(0.25).mul(leafy ? 0.7 : 0.2));
      const k = T.smoothstep(p.kind === 'bark' ? 0.45 : 0.12, p.kind === 'bark' ? 0.9 : 0.62, up.add(flecks)).mul(wx.cover * (p.groundLit ? 0.8 : 0.92));
      base = T.mix(base, rgb(0xb4bfcd).mul(tex.g.mul(0.35).add(0.82)), k);
    }
    // water makes everything darker and deeper in colour
    if (wx?.wet) base = base.mul(1 - 0.28 * wx.wet);
    m.colorNode = leafy ? T.vec4(base.mul(p.kind === 'card' ? 1 : ao.mul(0.55).add(0.45)), tex.a) : base;
    if (leafy) {
      m.alphaTest = p.alphaTest ?? 0.4;
      m.side = p.views ? THREE.FrontSide : THREE.DoubleSide;
      m.shadowSide = THREE.DoubleSide;
    }
    const orm = p.orm ? T.texture(p.orm, vUv) : null;
    const dry = orm ? orm.g.mul(0.95).clamp(0.2, 1) : T.float(p.roughness ?? 0.75);
    m.roughnessNode = wx?.wet ? dry.mul(1 - (p.kind === 'rock' ? 0.45 : p.kind === 'card' ? 0 : 0.2) * wx.wet) : dry;
    m.aoNode = (orm ? orm.r.max(0.35).mul(ao) : ao).mul(vOpen);
    if (p.kind === 'card' && p.normalMap) {
      // atlas normals are stored in the space of the card: x right, y up, z towards the viewer
      const n = T.texture(p.normalMap, vUv).xyz.mul(2).sub(1).toVar();
      const back = T.normalLocal.normalize();
      const f = T.varying(back).normalize().toVar();
      const r = T.vec3(f.z, 0, f.x.negate());
      m.normalNode = T.cameraViewMatrix.transformDirection(r.mul(n.x).add(T.vec3(0, 1, 0).mul(n.y)).add(f.mul(n.z)).normalize());
    } else if (p.groundLit) {
      m.normalNode = T.cameraViewMatrix.transformDirection(vUp.normalize());
    } else if (leafy) {
      // soft crown normals, never flipped for the back of a card, with a little of the needle relief on top
      let n: N = T.varying(T.normalLocal).normalize();
      if (p.normalMap) n = n.add(T.texture(p.normalMap, vUv).xyz.mul(2).sub(1).mul(T.vec3(0.35, 0.35, 0))).normalize();
      m.normalNode = T.cameraViewMatrix.transformDirection(n);
    } else if (p.normalMap) {
      // image rows run downwards, so the green channel is upside down for the frame built from screen derivatives
      m.normalNode = T.normalMap(T.texture(p.normalMap, vUv), T.vec2(1, -1));
    }
    if (leafy && p.translucency) {
      const s = m as THREE.MeshSSSNodeMaterial;
      s.thicknessColorNode = base.mul(rgb(p.translucency)).mul(ao);
      s.thicknessDistortionNode = T.float(0.35);
      s.thicknessAmbientNode = T.float(0.02);
      s.thicknessAttenuationNode = T.float(0.55);
      s.thicknessPowerNode = T.float(p.views ? 3 : 4.5);
      s.thicknessScaleNode = T.float(p.views ? 0.85 : 2.6);
      s.specularIntensity = 0.35;
    }
    this.materials.set(key, m);
    return m;
  }

  dispose() {
    for (const n of this.owned) (n.value as THREE.BufferAttribute).dispose();
    this.args?.dispose();
    for (const p of this.passes) p.dispose?.();
    for (const m of this.materials.values()) m.dispose();
    this.owned.length = this.passes.length = this.draws.length = this.species.length = 0;
    this.materials.clear();
    this.cells.clear();
  }

  /** How many instances of each level were drawn last time, for tuning. */
  async stats(): Promise<Record<string, number>> {
    const r = this.gfx.renderer as unknown as { getArrayBufferAsync(a: unknown): Promise<ArrayBuffer> };
    const a = new Uint32Array(await r.getArrayBufferAsync(this.args));
    const o: Record<string, number> = {};
    this.group.children.forEach((m, i) => (o[`${m.name}#${i}`] = a[i * 5 + 1]));
    return o;
  }
}
