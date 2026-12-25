/**
 * The ground. One instanced grid patch drawn a few hundred times: a quadtree picks patches around each camera, the vertex
 * shader lifts them to the same heights the physics uses, and neighbouring levels melt into each other without cracks.
 */
import * as THREE from 'three/webgpu';
import type { GroundMaps } from '../../shared/maps.ts';
import { hash2 } from '../../shared/math.ts';
import type { Gfx } from './gfx.ts';
import type { Sky } from './sky.ts';
import type { World } from '../../shared/world.ts';
import type { Weather } from './looks.ts';
import { split } from './lib/split.js';
import { falloff, matte, type N, rgb, T } from './tsl.ts';

const Q = 32;
/** the layer that is projected from three sides */
const ROCK = 4;
const LEVELS = 7;
const NODE0 = 16;
const RANGE0 = 52;
const MAX_PATCH = 900;

export interface GroundLayers {
  albedo: THREE.Texture;
  normal: THREE.Texture;
  info: { layers: { id: string; tile: number; mean: number[] }[] };
}
/** Per layer: colour multiplier and how much of the photo's own saturation to keep. */
export interface GroundTint {
  tint: [number, number, number];
  sat: number;
}

export class Terrain {
  readonly group = new THREE.Group();
  readonly mesh: THREE.Mesh;
  readonly uCam = T.uniform(new THREE.Vector3());
  readonly heightTex: THREE.DataTexture;
  readonly shapeTex: THREE.DataTexture;
  readonly trailTex: THREE.DataTexture;
  readonly coverTex: THREE.DataTexture;
  /** tyre marks and scuffs, painted by the riders */
  private readonly patches: THREE.InstancedBufferAttribute;
  private readonly geo: THREE.InstancedBufferGeometry;
  private readonly mips: { lo: Float32Array; hi: Float32Array; nx: number; nz: number }[] = [];
  private readonly w: World;
  private readonly tints: GroundTint[];
  private readonly snow: boolean;
  private readonly weather: Weather | undefined;
  private readonly farLook?: FarLook;
  /** The land around, painted once from above: colour and where crowns or bushes grow; relief and ripples along the shore. */
  private readonly valley: { rt: THREE.RenderTarget; dots: THREE.DataTexture; lo: THREE.Vector2; size: THREE.Vector2 } | null = null;
  private readonly layers: GroundLayers;
  private readonly frustum = new THREE.Frustum();
  private readonly pv = new THREE.Matrix4();
  private readonly box = new THREE.Box3();
  count = 0;

  constructor(w: World, maps: GroundMaps, layers: GroundLayers, tints: GroundTint[], snow = false, far?: FarLook, weather?: Weather) {
    this.weather = weather;
    this.w = w;
    this.layers = layers;
    this.farLook = far;
    if (far) {
      const f = maps.far;
      const size = new THREE.Vector2((f.nx - 1) * f.cell, (f.nz - 1) * f.cell);
      const rt = new THREE.RenderTarget(4, 4, { count: 2, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
      rt.textures[0].name = 'valley colour';
      rt.textures[1].name = 'valley relief';
      for (const t of rt.textures) t.anisotropy = 8;
      this.valley = { rt, dots: dots(256, 16), lo: new THREE.Vector2(f.x0, f.z0), size };
    }
    this.tints = tints;
    this.snow = snow;
    const { hf } = w;
    const data = (a: ArrayBufferView, nx: number, nz: number, f: THREE.PixelFormat, t: THREE.TextureDataType) => {
      const q = new THREE.DataTexture(a as never, nx, nz, f as never, t);
      q.wrapS = q.wrapT = THREE.ClampToEdgeWrapping;
      q.flipY = false;
      return q;
    };
    this.heightTex = data(hf.data, hf.nx, hf.nz, THREE.RedFormat, THREE.FloatType);
    this.heightTex.minFilter = this.heightTex.magFilter = THREE.NearestFilter;
    this.shapeTex = data(maps.shape, hf.nx, hf.nz, THREE.RGBAFormat, THREE.UnsignedByteType);
    this.trailTex = data(maps.trail, w.nx1, w.nz1, THREE.RGBAFormat, THREE.UnsignedByteType);
    this.coverTex = data(maps.cover, w.nx1, w.nz1, THREE.RGBAFormat, THREE.UnsignedByteType);
    for (const t of [this.shapeTex, this.trailTex, this.coverTex]) {
      t.minFilter = THREE.LinearMipmapLinearFilter;
      t.magFilter = THREE.LinearFilter;
      t.generateMipmaps = true;
      t.anisotropy = 8;
    }
    for (const t of [this.heightTex, this.shapeTex, this.trailTex, this.coverTex]) t.needsUpdate = true;

    const pos: number[] = [];
    const idx: number[] = [];
    for (let j = 0; j <= Q; j++) for (let i = 0; i <= Q; i++) pos.push(i, 0, j);
    for (let j = 0; j < Q; j++)
      for (let i = 0; i < Q; i++) {
        const a = j * (Q + 1) + i;
        // alternate the diagonal so that ridges do not show a grain
        if ((i + j) & 1) idx.push(a, a + Q + 1, a + 1, a + 1, a + Q + 1, a + Q + 2);
        else idx.push(a, a + Q + 1, a + Q + 2, a, a + Q + 2, a + 1);
      }
    this.geo = new THREE.InstancedBufferGeometry();
    this.geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    this.geo.setIndex(idx);
    this.patches = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PATCH * 4), 4);
    this.patches.setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('tile', this.patches);
    this.geo.instanceCount = 0;
    this.mesh = new THREE.Mesh(this.geo, this.material(layers));
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.name = 'terrain';
    this.mesh.onBeforeShadow = (_r, _o, cam) => {
      const m = (cam as THREE.Camera).layers.mask;
      this.geo.instanceCount = m & 2 ? this.cut[0] : m & 4 ? this.cut[1] : this.cut[2];
    };
    this.mesh.onAfterShadow = () => {
      this.geo.instanceCount = this.count;
    };
    this.group.add(this.mesh);
    this.buildBounds();
  }

  dispose() {
    for (const t of [this.heightTex, this.shapeTex, this.trailTex, this.coverTex, this.layers.albedo, this.layers.normal]) t.dispose();
    this.valley?.rt.dispose();
    this.valley?.dots.dispose();
  }

  /** Height in the shader, bilinear, world metres in and out. */
  heightAt(xz: N): N {
    const { hf } = this.w;
    const g = T.vec2(xz).sub(T.vec2(hf.x0, hf.z0)).div(hf.cell).clamp(T.vec2(0, 0), T.vec2(hf.nx - 1.001, hf.nz - 1.001)).toVar();
    const i = T.ivec2(g.floor()).toVar();
    const f = g.fract().toVar();
    const at = (a: number, b: number) => T.textureLoad(this.heightTex, i.add(T.ivec2(a, b)), T.int(0)).r;
    return T.mix(T.mix(at(0, 0), at(1, 0), f.x), T.mix(at(0, 1), at(1, 1), f.x), f.y);
  }
  /** uv of the half-metre and one-metre maps for a world position */
  uvShape(xz: N): N {
    const { hf } = this.w;
    return T.vec2(xz).sub(T.vec2(hf.x0, hf.z0)).div(hf.cell).add(0.5).div(T.vec2(hf.nx, hf.nz));
  }
  uvTrail(xz: N): N {
    const { hf, nx1, nz1 } = this.w;
    return T.vec2(xz).sub(T.vec2(hf.x0, hf.z0)).add(0.5).div(T.vec2(nx1, nz1));
  }
  groundNormal(xz: N): N {
    const s = T.texture(this.shapeTex, this.uvShape(xz)).rg.mul(2).sub(1);
    return T.vec3(s.x, T.sqrt(T.float(1).sub(s.dot(s)).max(0.02)), s.y).normalize();
  }

  private material(L: GroundLayers): THREE.Material {
    const m = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
    const patch = T.attribute('tile', 'vec4');
    const hf0 = this.w.hf;
    m.positionNode = T.Fn((builder: N) => {
      const g = T.positionGeometry.xz;
      const step = patch.z.div(Q);
      const w0 = patch.xy.add(g.mul(step)).toVar();
      const h0 = this.heightAt(w0);
      const range = T.float(RANGE0).mul(T.pow(2, patch.w));
      const dist = T.vec3(w0.x, h0, w0.y).sub(this.uCam).length();
      const k = dist.sub(range.mul(0.68)).div(range.mul(0.26)).clamp(0, 1).toVar();
      const odd = g.mul(0.5).fract().mul(2);
      const w1 = patch.xy.add(g.sub(odd.mul(k)).mul(step)).toVar();
      // nothing outside the map: there the last row of it would be dragged out into stripes. The rim dips under the land around.
      const lo = T.vec2(hf0.x0, hf0.z0);
      const hi = T.vec2(hf0.x1, hf0.z1);
      const w2 = w1.clamp(lo, hi).toVar();
      const rim = T.min(w2.sub(lo), hi.sub(w2)).toVar();
      const out = T.vec3(w2.x, this.heightAt(w2).sub(falloff(0, 9, rim.x.min(rim.y)).mul(13)), w2.y).toVar();
      if (builder.needsPreviousData?.()) T.positionPrevious.assign(out);
      return out;
    })();

    const A = L.albedo;
    const Nn = L.normal;
    const info = L.info.layers;
    // one shared evaluation, handed to the material slots through these
    const gRough = T.property('float', 'gRough');
    const gAo = T.property('float', 'gAo');
    const gNormal = T.property('vec3', 'gNormal');
    const gShine = T.property('float', 'gShine');

    // in the desert hollows are not damp, only a little darker
    const moist = this.w.def.biome === 'canyon' ? 0.3 : 1;
    // (and what is moss elsewhere is a sheet of gravel there: it stays whole)
    const cushions = this.w.def.biome !== 'canyon';

    const shade = T.Fn(() => {
      const p = T.positionWorld.toVar();
      const xz = p.xz.toVar();
      const dx = T.dFdx(p).toVar();
      const dy = T.dFdy(p).toVar();
      const dist = p.sub(T.cameraPosition).length().toVar();
      const nor = this.groundNormal(xz).toVar();
      const shape = T.texture(this.shapeTex, this.uvShape(xz)).toVar();
      const tr = T.texture(this.trailTex, this.uvTrail(xz)).toVar();
      const cv = T.texture(this.coverTex, this.uvTrail(xz)).toVar();
      const edge = tr.r.mul(255).sub(128).div(32).toVar(); // metres inside the trail
      const slope = T.float(1).sub(nor.y);
      const n1 = T.mx_noise_float(xz.mul(0.35)).toVar();
      const n2 = T.mx_noise_float(xz.mul(1.9)).toVar();
      const n0 = T.mx_noise_float(xz.mul(0.045)).toVar();
      const n3 = T.mx_noise_float(xz.mul(6.5)).toVar();

      // the meadow, the needles or the sand creep in from both sides, in bays and tongues, as far as nobody rides
      const creep = T.smoothstep(-0.25, 0.55, n0.add(n1.mul(0.6))).mul(2.5).mul(falloff(0.02, 0.14, tr.g));
      const bare = edge.sub(creep).toVar();
      // (it frays into tufts and crumbs: an edge without small teeth looks cut out with scissors)
      const trail = T.smoothstep(-0.35, 0.3, bare.add(n2.mul(0.4)).add(n1.mul(0.2)).add(n3.mul(0.36))).toVar();
      const shoulder = T.smoothstep(-2.6, -0.1, bare.add(n1.mul(0.9))).mul(trail.oneMinus()).toVar();
      const rock = T.smoothstep(0.23, 0.36, slope.add(n1.mul(0.05)).add(n2.mul(0.03))).toVar();
      const canopy = cv.r;
      const grass = cv.g.mul(shoulder.mul(0.75).oneMinus()).toVar();
      // moss gives way to litter and earth where the trail begins, and stands in cushions there, not as a lawn
      const mossy = T.smoothstep(0.35, 0.7, cv.b.add(n1.mul(0.22)).add(n3.mul(cushions ? 0.12 : 0)));
      const moss = (cushions ? mossy.mul(T.mix(T.float(1), T.smoothstep(-0.02, 0.34, n2.add(n3.mul(0.7))), shoulder)) : mossy).toVar();
      const wet = tr.b;
      // gravel comes in patches, not as an even spread
      const stony = T.smoothstep(0.28, 0.5, tr.a.add(n1.mul(0.26)).add(n0.mul(0.1)));
      const soil = T.smoothstep(0.25, 0.75, canopy.add(n0.mul(0.3)));
      const off = trail.oneMinus().toVar();
      // Eight people need room, but they all ride one line: what lies beside it on the trail is loose and coarse
      const margin = trail.mul(T.smoothstep(0.03, 0.36, tr.g.add(n1.mul(0.17)).add(n0.mul(0.12))).oneMinus()).toVar();

      const w: N[] = [
        trail.mul(stony.mul(0.75).oneMinus()).mul(soil.mul(0.55).oneMinus()).mul(margin.mul(0.4).oneMinus()).add(shoulder.mul(0.35)), // 0 packed dirt
        off.mul(grass.oneMinus()).mul(moss.mul(cushions ? 0.62 : 0.8).oneMinus()).add(shoulder.mul(0.25)), // 1 needles; they lie in the hollows of the moss, too
        off.mul(grass.oneMinus()).mul(moss), // 2 mossy ground
        wet.mul(1.4).add(trail.mul(T.smoothstep(0.35, 0.8, n0.add(canopy.mul(0.55)).add(shape.a.sub(0.5).mul(2.2)))).mul(0.85 * moist)), // 3 mud
        rock.mul(3).mul(trail.mul(0.94).oneMinus()), // 4 mossy rock; what people have built and ride on is earth, however steep
        off.mul(grass).mul(1.05), // 5 grass
        trail.mul(stony).add(margin.mul(T.smoothstep(-0.45, 0.3, n1)).mul(0.62)).add(shoulder.mul(T.smoothstep(0.1, 0.6, n1)).mul(0.6)), // 6 gravel
        trail.mul(soil).mul(0.75).add(shoulder.mul(canopy).mul(0.7)).add(this.snow ? T.float(0) : cv.a.mul(off).mul(1.1)), // 7 dark soil
      ].map((v) => T.float(v).max(0).toVar());

      const best = T.float(0).toVar();
      const col = T.vec3(0).toVar();
      const nrm = T.vec2(0).toVar();
      const ra = T.vec2(0).toVar();
      const sum = T.float(0).toVar();
      const cols: N[] = [];
      const nrms: N[] = [];
      const hs: N[] = [];
      // further away the photos are stretched, and everywhere two shifted copies are woven together: no visible tiling
      const zoom = T.smoothstep(16, 46, dist.add(n1.mul(5))).toVar();
      const pat = T.mx_noise_float(xz.mul(0.21)).mul(0.5).add(0.5).mul(6).toVar();
      const ia = pat.floor().toVar();
      const mixT = T.smoothstep(0.32, 0.68, pat.fract()).toVar();
      const offA = T.sin(T.vec2(3.0, 7.0).mul(ia)).mul(5.3).toVar();
      const offB = T.sin(T.vec2(3.0, 7.0).mul(ia.add(1))).mul(5.3).toVar();
      const woven = (t: THREE.Texture, l: number, uv: N, gx: N, gy: N) => {
        const one = (o: N) => T.texture(t, uv.add(o)).depth(T.int(l)).grad(gx, gy);
        return T.mix(one(offA), one(offB), mixT);
      };
      const FAR = 0.29;
      const layer = (t: THREE.Texture, l: number, f: (v: N) => N) =>
        T.mix(woven(t, l, f(p), f(dx), f(dy)), woven(t, l, f(p).mul(FAR), f(dx).mul(FAR), f(dy).mul(FAR)), zoom);
      for (let l = 0; l < info.length; l++) {
        const c = T.vec4(0).toVar();
        const n = T.vec4(0.5, 0.5, 1, 1).toVar();
        const h = T.float(0).toVar();
        T.If(w[l].greaterThan(0.03), () => {
          // cliffs break in blocks of metres: at its true scale the photo would look like dried mud from here
          const s = (l === ROCK ? 0.4 : 1) / info[l].tile;
          if (l === ROCK) {
            // rock faces: from the side they need their own projections
            const b = nor.abs().pow(T.vec3(5)).toVar();
            b.divAssign(b.x.add(b.y).add(b.z));
            const px = (v: N) => T.vec2(v.z, v.y.negate()).mul(s);
            const py = (v: N) => v.xz.mul(s);
            const pz = (v: N) => T.vec2(v.x, v.y.negate()).mul(s);
            c.assign(layer(A, l, px).mul(b.x).add(layer(A, l, py).mul(b.y)).add(layer(A, l, pz).mul(b.z)));
            n.assign(layer(Nn, l, px).mul(b.x).add(layer(Nn, l, py).mul(b.y)).add(layer(Nn, l, pz).mul(b.z)));
            // Stretched like that, a wall one rides along is only blotches: up close the same photo lends it its grain once more, three
            // times finer, from the one side the wall faces most
            const close = falloff(10, 38, dist).toVar();
            T.If(close.greaterThan(0.01), () => {
              const top = T.step(b.x.max(b.z), b.y).toVar();
              const east = T.step(b.z, b.x).toVar();
              const fine = (v: N) => T.mix(T.mix(T.vec2(v.x, v.y.negate()), T.vec2(v.z, v.y.negate()), east), v.xz, top).mul(1.3 / info[l].tile);
              const at = fine(p).toVar();
              const gx = fine(dx).toVar();
              const gy = fine(dy).toVar();
              const mean = info[l].mean.reduce((q, v, i) => q + (v / 255) ** 2.2 * [0.3, 0.59, 0.11][i], 0);
              const g = T.texture(A, at).depth(T.int(l)).grad(gx, gy);
              const grain = g.rgb.dot(T.vec3(0.3, 0.59, 0.11)).div(mean).clamp(0.35, 1.8);
              c.assign(T.vec4(c.rgb.mul(T.mix(T.float(1), grain, close.mul(0.75))), c.a));
              const lean = T.texture(Nn, at).depth(T.int(l)).grad(gx, gy).xy.sub(0.5);
              n.assign(T.vec4(n.xy.add(lean.mul(close).mul(0.9)), n.zw));
            });
          } else {
            const f = (v: N) => v.xz.mul(s);
            c.assign(layer(A, l, f));
            n.assign(layer(Nn, l, f));
          }
          const q = this.tints[l];
          const grey = c.rgb.dot(T.vec3(0.3, 0.59, 0.11));
          c.assign(T.vec4(T.mix(T.vec3(grey), c.rgb, q.sat).mul(T.vec3(...q.tint)), c.a));
          // cushions: pale tops, dark gaps
          if (l === 2 && cushions) c.mulAssign(T.vec4(T.vec3(n3.mul(0.6).add(n2.mul(0.35)).add(c.a.mul(0.9)).add(0.5).clamp(0.3, 1.7)), 1));
          h.assign(w[l].mul(c.a.mul(0.75).add(0.3)));
        });
        best.assign(best.max(h));
        cols.push(c);
        nrms.push(n);
        hs.push(h);
      }
      const th = best.mul(0.72).toVar();
      for (let l = 0; l < info.length; l++) {
        const k = hs[l].sub(th).max(0).toVar();
        sum.addAssign(k);
        col.addAssign(cols[l].rgb.mul(k));
        nrm.addAssign(nrms[l].xy.mul(k));
        ra.addAssign(nrms[l].zw.mul(k));
      }
      const inv = T.float(1).div(sum.max(1e-4));
      col.mulAssign(inv);
      nrm.mulAssign(inv);
      ra.mulAssign(inv);

      // large soft variation in brightness and hue, so that no texture ever looks tiled
      const big = n0.mul(0.55).add(T.mx_noise_float(xz.mul(0.011)).mul(0.6)).toVar();
      col.mulAssign(T.vec3(1).add(T.vec3(0.16, 0.13, 0.07).mul(big)));
      // beyond the last real blades, grass is a field of tufts: light tops, dark gaps
      const field = off.mul(grass).mul(rock.oneMinus()).mul(T.smoothstep(12, 38, dist)).toVar();
      const tuft = T.mx_noise_float(xz.mul(3.4)).mul(falloff(60, 170, dist)).mul(0.62).add(n2.mul(0.5)).add(n1.mul(0.35)).toVar();
      col.mulAssign(T.float(1).add(tuft.mul(field).mul(0.75)));
      // damp ground: darker and shinier in the shade, in hollows and near water
      const damp = canopy.mul(0.45).add(wet.mul(0.9)).add(shape.a.sub(0.5).mul(1.6 * moist)).add(n1.mul(0.12)).clamp(0, 1).toVar();
      const wx = this.weather;
      if (wx?.wet) damp.assign(damp.add(wx.wet * 0.42).clamp(0, 1));
      col.mulAssign(damp.mul(0.38).oneMinus());
      const rough = ra.x.mul(damp.mul(0.36).oneMinus()).toVar();
      // standing water in the lowest spots of the mud
      const pud = T.smoothstep(0.62, 0.8, wet.add(damp.mul(0.35)).add(best.oneMinus().mul(0.2))).mul(falloff(0.02, 0.06, slope)).toVar();
      if (wx?.wet) {
        // rain gathers wherever the trail is flat enough and a little hollow
        const hollow = n0.mul(0.45).add(n1.mul(0.5)).add(shape.a.sub(0.5).mul(2.2)).add(tr.g.mul(0.1)).add(best.oneMinus().mul(0.25));
        pud.assign(pud.max(T.smoothstep(0.08, 0.34, hollow).mul(trail.max(wet)).mul(falloff(0.035, 0.1, slope)).mul(wx.wet)));
      }
      // a soaked trail is the brightest thing under a grey sky: a film of water lies on the packed earth and between the stones
      const film = T.float(0).toVar();
      if (wx?.wet) {
        film.assign(trail.max(rock.mul(0.6)).mul(T.smoothstep(-0.55, 0.35, n1.add(n0.mul(0.6)))).mul(0.45 * wx.wet).add(trail.mul(0.4 * wx.wet)).clamp(0, 1));
        rough.assign(T.mix(rough, T.float(0.27), film));
      }
      rough.assign(T.mix(rough, wx?.wet ? 0.13 : 0.06, pud));
      col.mulAssign(pud.mul(0.45).oneMinus());

      // dust and packed earth take turns every few metres
      const dusty = T.smoothstep(-0.25, 0.75, n0.mul(0.7).add(n1.mul(0.75))).mul(trail).mul(damp.oneMinus()).mul(rock.oneMinus()).toVar();
      col.assign(T.mix(col.mul(trail.mul(0.12).oneMinus()), T.mix(col, T.vec3(col.dot(T.vec3(0.3, 0.6, 0.1))), 0.18).mul(1.42), dusty.mul(0.85)));
      // stones set in the ground, two sizes; what rushes past them is what speed looks like
      const stoneT = T.vec2(0).toVar();
      const stoneK = T.float(0).toVar();
      T.If(dist.lessThan(52).and(trail.greaterThan(0.05)), () => {
        // (never larger than a fist: whatever is bigger is a real stone. Their grain comes from the photo of the gravel)
        const lin = info[6].mean.map((v) => (v / 255) ** 2.2);
        const grain = T.texture(A, xz.mul(2.3)).depth(T.int(6)).grad(dx.xz.mul(2.3), dy.xz.mul(2.3)).rgb.div(T.vec3(lin[0], lin[1], lin[2])).clamp(0.35, 1.9).toVar();
        for (const [cell, rMin, rMax, share, seed] of [[0.3, 0.07, 0.17, 0.42, 3.1], [0.7, 0.05, 0.095, 0.3, 17.7]] as const) {
          const g = xz.div(cell).toVar();
          const id = g.floor().toVar();
          const h = (k: number) => T.hash(id.x.mul(127.1).add(id.y.mul(311.7)).add(seed + k * 57.3));
          const r = h(3).mul(h(3)).mul(rMax - rMin).add(rMin).toVar();
          const c = T.vec2(h(1), h(2)).mul(0.56).add(0.22);
          const v = g.fract().sub(c).toVar();
          // no stone is round
          const an = T.atan(v.y, v.x);
          const rr = r.mul(T.sin(an.mul(2).add(h(4).mul(6.28))).mul(0.2).add(T.sin(an.mul(5).add(h(5).mul(6.28))).mul(0.09)).add(1)).toVar();
          const q = v.length().div(rr).toVar();
          const thick = tr.g.mul(0.55).oneMinus().mul(0.6).add(n1.mul(0.5)).add(tr.a.mul(0.6)).add(margin.mul(0.35));
          const on = T.step(h(6), T.float(share).mul(thick.clamp(0.1, 1.4))).mul(falloff(0.86, 1, q)).toVar();
          const tone = h(7).mul(0.62).add(0.62);
          const s6 = info[6].mean;
          const t6 = this.tints[6].tint;
          const stone = T.vec3((s6[0] / 255) ** 2.2 * t6[0], (s6[1] / 255) ** 2.2 * t6[1], (s6[2] / 255) ** 2.2 * t6[2]).mul(tone).mul(grain);
          // shade on the side away from the sun, then the dome
          const lee = T.smoothstep(-0.2, 0.8, v.div(v.length().max(0.001)).dot(this.uSun.xz.normalize().negate()));
          col.mulAssign(T.float(1).sub(T.step(h(6), T.float(share).mul(thick.clamp(0.1, 1.4))).mul(falloff(1, 1.6, q)).mul(lee).mul(0.5)));
          col.assign(T.mix(col, stone, on.mul(0.8)));
          stoneT.assign(T.mix(stoneT, v.div(rr).mul(1.1), on));
          stoneK.assign(stoneK.max(on));
        }
        const near = falloff(20, 52, dist).mul(trail).mul(pud.oneMinus());
        stoneT.mulAssign(near);
        stoneK.mulAssign(near);
      });
      // the line everyone rides: packed, a touch lighter and smoother, with loose stuff pushed to the sides
      const worn = tr.g.mul(trail).mul(T.smoothstep(-0.5, 0.5, n1.add(0.35))).toVar();
      col.mulAssign(T.float(1).add(worn.mul(0.2)).sub(margin.mul(0.13)));
      // grooves worn by tyres, following the trail, wandering a little
      const off2 = (o: N) => T.texture(this.trailTex, this.uvTrail(xz.add(o))).g;
      const side = T.vec2(off2(T.vec2(0.7, 0)).sub(off2(T.vec2(-0.7, 0))), off2(T.vec2(0, 0.7)).sub(off2(T.vec2(0, -0.7)))).toVar();
      const sl = side.length().max(0.02);
      const lat = tr.g.oneMinus().mul(2.6).add(n0.mul(0.55)).add(n1.mul(0.07)).add(n2.mul(0.02)).toVar();
      // nobody rides on rails: every rut wanders on its own, runs out and starts again
      const own = T.mx_noise_vec3(T.vec3(xz.mul(0.052), 3)).toVar();
      const some = [T.smoothstep(-0.12, 0.3, own.x), T.smoothstep(0.0, 0.36, own.y)];
      const drift = [own.y.mul(0.75), own.z.mul(0.9)];
      let nth = 0;
      const rut = T.float(0).toVar();
      const rutD = T.float(0).toVar();
      for (const [c, wd, a] of [[0.8, 0.11, 1], [1.55, 0.1, 0.6]] as const) {
        const q = lat.add(drift[nth]).sub(c).div(wd).toVar();
        const e = T.exp(q.mul(q).negate()).mul(a).mul(some[nth++]).toVar();
        rut.addAssign(e);
        rutD.addAssign(e.mul(q));
      }
      const rutK = trail.mul(T.smoothstep(0.035, 0.09, sl)).mul(rock.oneMinus()).mul(falloff(22, 85, dist)).mul(T.smoothstep(-0.45, 0.35, n0.add(n1.mul(0.5)).add(0.2))).mul(T.smoothstep(0.05, 0.3, tr.g)).toVar();
      col.mulAssign(T.float(1).sub(rut.mul(rutK).mul(0.13)));
      rough.mulAssign(T.float(1).sub(rut.mul(rutK).mul(0.12)));
      const rutN = side.div(sl).mul(rutD.mul(rutK).mul(1.05)).toVar();
      const fade = falloff(8, 70, dist).mul(0.55).add(0.75).mul(worn.mul(0.35).oneMinus());
      const t = nrm.mul(2).sub(1).mul(fade).mul(pud.oneMinus()).mul(film.mul(0.45).oneMinus()).mul(stoneK.mul(0.6).oneMinus()).add(T.vec2(rutN.x, rutN.y.negate())).add(T.vec2(stoneT.x, stoneT.y.negate())).toVar();
      const bump = T.float(1).toVar();
      if (wx?.wet) {
        // rings where drops hit, and the white speck of the hit itself
        const near = falloff(5, 20, dist).toVar();
        T.If(near.greaterThan(0.01), () => {
          for (const [cell, seed, rate] of [[0.46, 3.3, 1.5], [0.29, 41.7, 1.9]] as const) {
            const g = xz.div(cell).toVar();
            const id = g.floor().toVar();
            const r0 = T.hash(id.x.mul(127.1).add(id.y.mul(311.7)).add(seed)).toVar();
            const beat = T.time.mul(rate).add(r0.mul(17)).toVar();
            const turn = beat.floor().toVar();
            const age = beat.fract().toVar();
            const c = T.vec2(T.hash(turn.mul(17.3).add(r0.mul(911))), T.hash(turn.mul(31.7).add(r0.mul(473)))).mul(0.5).add(0.25);
            const v = g.fract().sub(c).toVar();
            const d = v.length().max(0.01).toVar();
            const front = d.sub(age.mul(0.42)).toVar();
            const ring = T.sin(front.mul(52)).mul(T.exp(front.abs().mul(-15))).mul(age.oneMinus()).mul(near);
            t.addAssign(v.div(d).mul(ring).mul(pud.mul(0.5).add(0.05)).mul(T.vec2(1, -1)));
            col.addAssign(falloff(0.02, 0.075, d).mul(T.step(age, 0.11)).mul(near).mul(0.3));
          }
        });
      }
      gShine.assign(T.mix(T.mix(T.float(0.12), T.float(0.3), trail.max(rock)), T.float(1), T.smoothstep(0.45, 0.85, damp.max(wet)).mul(0.6).max(film.mul(0.9)).max(pud.mul(wx?.wet ? 0.9 : 1))));
      const cover = wx?.cover ?? 0;
      if (this.snow || cover) {
        // lies on flat ground, thins out on steep faces, trodden and dirty where people ride
        const had = this.snow ? cv.a : T.float(0);
        // fresh snow is thin where everybody rides: the earth shows through and the line stays readable
        const lie = (cover ? had.max(T.float(cover).sub(worn.mul(0.5)).sub(trail.mul(0.1))) : had).add(best.oneMinus().mul(0.25)).sub(0.12);
        const sn = T.smoothstep(0.3, 0.58, lie.add(n1.mul(0.14)).add(n2.mul(0.05))).mul(falloff(0.2, 0.42, slope)).toVar();
        const trod = trail.mul(T.smoothstep(-0.2, 0.5, n2.add(n1.mul(0.6)).add(worn.mul(0.5)))).toVar();
        if (this.snow) {
          // A trail in the snow: white at the sides, packed and grey along the line, and the earth comes through in long streaks where
          // wheels have cut it. The streaks run with the trail because they hang on the distance from its middle.
          const streak = T.mx_noise_float(T.vec2(lat.mul(2.9), n0.mul(2.4).add(xz.x.add(xz.y).mul(0.035)))).toVar();
          const cut = T.smoothstep(0.32, 0.86, tr.g.add(streak.mul(0.5)).add(n1.mul(0.16)).add(n2.mul(0.05))).mul(trail).toVar();
          const lies = T.smoothstep(0.12, 0.42, had).mul(falloff(0.2, 0.42, slope));
          sn.assign(T.mix(sn, lies.mul(cut.mul(0.82).oneMinus()), trail));
          trod.assign(T.mix(trod, T.smoothstep(-0.05, 0.55, tr.g.mul(0.9).add(streak.mul(0.3)).add(n2.mul(0.12))).mul(0.9).add(0.12), trail));
        }
        // what the camera is set for: bright, but never so bright that the drifts disappear
        const white = T.mix(rgb(0xacb6c4), rgb(0x888d95), trod.mul(0.75)).mul(T.float(1).add(big.mul(0.06)));
        col.assign(T.mix(col, white, sn.mul(trail.mul(0.16).oneMinus())));
        rough.assign(T.mix(rough, T.mix(T.float(0.86), T.float(0.9), trod), sn));
        // up close the crust is pitted and lets the ground below be guessed; from afar it is smooth
        const crust = falloff(7, 42, dist).toVar();
        bump.assign(sn.mul(T.mix(T.float(0.8).sub(crust.mul(0.3)), T.float(0.45), trod)).oneMinus());
        // drifts and ripples the wind has carved, and grains that catch the sun
        const drift = (q: N) => T.mx_noise_float(T.vec2(q.x.mul(0.42).add(q.y.mul(0.16)), q.y.mul(0.13))).mul(0.62).add(T.mx_noise_float(T.vec2(q.x.mul(1.7).add(q.y.mul(0.5)), q.y.mul(0.5)).add(9)).mul(0.2));
        const d0 = drift(xz).toVar();
        const lift = sn.mul(falloff(40, 260, dist).mul(0.8).add(0.2)).mul(trod.mul(0.45).oneMinus());
        t.addAssign(T.vec2(drift(xz.add(T.vec2(0.28, 0))).sub(d0), drift(xz.add(T.vec2(0, 0.28))).sub(d0).negate()).mul(1.7).mul(lift));
        const ripple = T.mx_noise_float(T.vec2(xz.x.mul(6.5).add(xz.y.mul(1.9)), xz.y.mul(1.6))).mul(0.24).mul(lift).mul(crust).toVar();
        t.addAssign(T.vec2(ripple, ripple.mul(0.3)));
        // hollows gather blue shade, crests are swept clean
        col.mulAssign(T.mix(T.vec3(1), T.vec3(0.8, 0.87, 0.97), falloff(-0.4, 0.1, d0).mul(sn).mul(0.75)));
        const pits = T.smoothstep(-0.12, 0.5, n2.mul(0.7).add(n3.mul(0.6))).mul(crust.mul(0.8).add(0.2)).mul(sn);
        col.mulAssign(T.mix(T.vec3(1), T.vec3(0.8, 0.86, 0.94), pits.mul(0.8)));
        const spark = wx ? T.float(0) : T.smoothstep(0.965, 0.995, T.mx_cell_noise_float(xz.mul(95))).mul(falloff(1.5, 4.5, dist)).mul(sn);
        rough.subAssign(spark.mul(0.6));
        gShine.assign(T.mix(gShine, T.float(0.4).add(spark.mul(2)), sn));
      }
      if (wx && wx.kind !== 'rain') {
        // snakes of sand or snow chase each other over the ground
        const l = Math.hypot(wx.wind[0], wx.wind[1]);
        const a = T.vec2(wx.wind[0] / l, wx.wind[1] / l);
        const q = T.vec2(xz.dot(a), xz.dot(T.vec2(a.y.negate(), a.x))).toVar();
        const bend = T.mx_noise_float(q.mul(0.09)).mul(1.6);
        const run = T.time.mul(l * 0.55);
        const snake = T.smoothstep(0.08, 0.5, T.mx_noise_float(T.vec2(q.x.sub(run).mul(0.21), q.y.add(bend).mul(2.1)))).mul(T.mx_noise_float(T.vec2(q.x.sub(run.mul(0.8)).mul(0.045), q.y.mul(0.06))).mul(0.9).add(0.55).clamp(0, 1)).mul(falloff(25, 150, dist)).toVar();
        const dust = wx.kind === 'sand' ? rgb(0xc98a58) : rgb(0xb9c2cf);
        col.assign(T.mix(col, dust, snake.mul(wx.kind === 'sand' ? 0.3 : 0.42)));
        bump.mulAssign(snake.mul(0.5).oneMinus());
      }
      if (this.farLook) {
        // seen from the summit, the lower course has to belong to the same valley as everything around it
        const rim = T.min(xz.sub(T.vec2(hf0.x0, hf0.z0)), T.vec2(hf0.x1, hf0.z1).sub(xz));
        const k = T.smoothstep(320, 1100, dist).mul(trail.mul(0.7).oneMinus()).mul(0.9).max(falloff(12, 70, rim.x.min(rim.y)).mul(off)).toVar();
        T.If(k.greaterThan(0.01), () => {
          const q = this.farAt(this.farLook!, p, nor, dist);
          col.assign(T.mix(col, q.colour, k));
          rough.assign(T.mix(rough, 0.95, k));
          gShine.assign(T.mix(gShine, 0.12, k));
        });
      }
      gNormal.assign(T.vec3(nor.x.add(t.x.mul(bump)), nor.y, nor.z.sub(t.y.mul(bump))).normalize());
      gRough.assign(rough.clamp(0.05, 1));
      gAo.assign(ra.y.mul(T.mix(T.float(0.34), T.float(1), shape.b)).mul(T.mix(1, 0.34, canopy)));
      return col;
    });
    m.colorNode = shade();
    matte(m, gShine);
    m.roughnessNode = gRough;
    m.aoNode = gAo;
    m.normalNode = T.cameraViewMatrix.transformDirection(gNormal);
    m.shadowSide = THREE.FrontSide;
    // Beyond the last shadow map the woods still throw their shade: the map of the crowns, looked up along the way to the sun
    const run = this.uSun.xz.div(this.uSun.y.max(0.15));
    m.receivedShadowNode = T.Fn(([shadow]: [N]) => {
      const p = T.positionWorld;
      const k = T.smoothstep(this.uShadowFar.mul(0.8), this.uShadowFar, p.sub(T.cameraPosition).length()).toVar();
      const out = T.vec3(shadow).toVar();
      T.If(k.greaterThan(0.001), () => {
        const c = T.float(0).toVar();
        for (const [h, w] of [[4, 0.95], [9, 0.85], [15, 0.6], [22, 0.35]]) c.assign(c.max(T.texture(this.coverTex, this.uvTrail(p.xz.add(run.mul(h)))).level(1).r.mul(w)));
        out.assign(T.mix(out, out.min(T.vec3(T.float(1).sub(c.mul(0.78)))), k));
      });
      return out;
    }) as never;
    return m;
  }

  /** Valley and mountains around the course, one coarse mesh. */
  addFar(gfx: Gfx, maps: GroundMaps, L: GroundLayers, look: FarLook, sky: Sky | null, detail: number) {
    const f = maps.far;
    const { hf } = this.w;
    const wet = !!sky && f.lake !== undefined && !!f.deep;
    const pos = new Float32Array(f.nx * f.nz * 3);
    for (let j = 0; j < f.nz; j++)
      for (let i = 0; i < f.nx; i++) {
        const k = j * f.nx + i;
        // the lake is flat, whatever the ground below it does
        pos.set([f.x0 + i * f.cell, wet && f.deep![k] > 0 ? f.lake! : f.h[k], f.z0 + j * f.cell], k * 3);
      }
    // in squares, so that what lies behind the camera costs nothing
    const SQ = 64;
    const blocks = new Map<number, number[]>();
    const all: number[] = [];
    for (let j = 0; j < f.nz - 1; j++)
      for (let i = 0; i < f.nx - 1; i++) {
        const x = f.x0 + i * f.cell;
        const z = f.z0 + j * f.cell;
        const a = j * f.nx + i;
        all.push(a, a + f.nx, a + 1, a + 1, a + f.nx, a + f.nx + 1);
        // nothing under the course itself
        if (x > hf.x0 + 8 && z > hf.z0 + 8 && x + f.cell < hf.x1 - 8 && z + f.cell < hf.z1 - 8) continue;
        const key = ((j / SQ) | 0) * 1000 + ((i / SQ) | 0);
        let l = blocks.get(key);
        if (!l) blocks.set(key, (l = []));
        l.push(a, a + f.nx, a + 1, a + 1, a + f.nx, a + f.nx + 1);
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('deep', new THREE.BufferAttribute(f.deep ?? new Float32Array(f.nx * f.nz).fill(-40), 1));
    g.setIndex(all);
    g.computeVertexNormals();
    this.paint(gfx, g, L, look, detail);
    const m = new THREE.MeshStandardNodeMaterial({ metalness: 0, roughness: 0.95 });
    matte(m, T.float(0.12));
    const gN = T.property('vec3', 'farNormal');
    const glow = T.property('vec3', 'farGlow');
    m.colorNode = T.Fn(() => {
      const p = T.positionWorld.toVar();
      const n = T.normalWorldGeometry.normalize().toVar();
      const q = this.farAt(look, p, n, p.sub(T.cameraPosition).length());
      gN.assign(q.normal);
      // the picture is made for things that lie there; a light is seen from much farther away than it is large,
      // and from close by it must not become a glowing disc on the ground
      if (sky?.look.night) {
        const v = this.valley!;
        const a = T.texture(v.rt.textures[1], p.xz.sub(T.vec2(v.lo.x, v.lo.y)).div(T.vec2(v.size.x, v.size.y))).bias(T.float(-2)).a;
        const away = T.smoothstep(350, 2400, p.sub(T.cameraPosition).length()).toVar();
        glow.assign(rgb(0xffb260).mul(T.smoothstep(T.mix(0.62, 0.02, away), T.mix(1, 0.7, away), a).mul(T.mix(6, 15, away))));
      }
      else glow.assign(T.vec3(0));
      if (!wet) return q.colour;
      const c = q.colour.toVar();
      const deep = T.attribute('deep', 'float').toVar();
      // everything about water is worked out only where there is some
      T.If(deep.greaterThan(-5), () => {
        const w = lake(look, sky!, p, deep, q.fine);
        // a pale strip of gravel where the waves reach
        c.assign(T.mix(c, rgb(look.shore ?? 0x8f8a7c), w.shore.mul(0.75)));
        c.assign(T.mix(c, w.colour, w.mask));
        gN.assign(T.mix(gN, T.vec3(0, 1, 0), w.mask).normalize());
        glow.assign(T.mix(glow, w.light, w.mask));
      });
      return c;
    })();
    m.emissiveNode = glow;
    m.normalNode = T.cameraViewMatrix.transformDirection(gN);
    const V = new THREE.Vector3();
    for (const list of blocks.values()) {
      const part = new THREE.BufferGeometry();
      part.setAttribute('position', g.attributes.position);
      part.setAttribute('normal', g.attributes.normal);
      part.setAttribute('deep', g.attributes.deep);
      part.setIndex(new THREE.BufferAttribute(new Uint32Array(list), 1));
      const box = new THREE.Box3();
      for (const v of list) box.expandByPoint(V.fromArray(pos, v * 3));
      part.boundingBox = box;
      part.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
      const mesh = new THREE.Mesh(part, m);
      mesh.name = 'far';
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      this.group.add(mesh);
    }
  }

  /** Paint the valley from straight above, once, while the mountain loads. Drawing it is then no more than looking into that picture. */
  private paint(gfx: Gfx, g: THREE.BufferGeometry, L: GroundLayers, look: FarLook, detail: number) {
    const { rt, lo, size } = this.valley!;
    rt.setSize(detail, detail);
    const m = new THREE.MeshBasicNodeMaterial({ fog: false, side: THREE.DoubleSide });
    const relief = T.property('vec4', 'paintRelief');
    const colour = T.Fn(() => {
      const q = farColour(L, look, T.positionWorld.toVar(), T.normalWorldGeometry.normalize().toVar());
      relief.assign(T.vec4(q.rough.mul(0.5).add(0.5), q.fine.mul(0.5).add(0.5), q.lamp));
      // square roots, or eight bits would be too coarse for dark woods
      return T.vec4(q.colour.max(0).sqrt(), q.mask);
    })();
    m.fragmentNode = T.outputStruct(colour, relief);
    const scene = new THREE.Scene();
    const mesh = new THREE.Mesh(g, m);
    mesh.frustumCulled = false;
    scene.add(mesh);
    const cam = new THREE.OrthographicCamera(-size.x / 2, size.x / 2, size.y / 2, -size.y / 2, 1, 30000);
    cam.position.set(lo.x + size.x / 2, 15000, lo.y + size.y / 2);
    cam.up.set(0, 0, -1);
    cam.lookAt(cam.position.x, 0, cam.position.z);
    cam.updateMatrixWorld();
    const { renderer } = gfx;
    const before = renderer.getRenderTarget();
    renderer.setRenderTarget(rt);
    renderer.render(scene, cam);
    renderer.setRenderTarget(before);
    // three.js remembers everything it has drawn until it is told to forget
    mesh.dispose();
    g.dispose();
    m.dispose();
  }

  /** The painted valley at a place: its colour, how its surface leans, and the ripples of the shore. */
  private farAt(look: FarLook, p: N, n: N, dist: N): { colour: N; normal: N; fine: N } {
    const v = this.valley!;
    const at = p.xz.sub(T.vec2(v.lo.x, v.lo.y)).div(T.vec2(v.size.x, v.size.y)).toVar();
    const a = T.texture(v.rt.textures[0], at).toVar();
    const b = T.texture(v.rt.textures[1], at).toVar();
    const c = a.rgb.mul(a.rgb).toVar();
    if (look.scrub !== undefined) {
      // single bushes, whole thickets, and from very far only the shade they give the land
      const bush = falloff(0.3, 0.5, T.texture(v.dots, p.xz.div(150)).r).mul(falloff(700, 1800, dist));
      const copse = falloff(0.34, 0.66, T.texture(v.dots, p.xz.div(690).add(0.37)).r).mul(T.smoothstep(0.3, 0.75, a.a)).mul(falloff(3000, 7500, dist)).mul(0.85);
      c.assign(T.mix(c, rgb(look.scrub), bush.mul(T.smoothstep(0.1, 0.7, a.a)).max(copse).max(a.a.mul(T.smoothstep(600, 2600, dist)).mul(0.24)).mul(0.88)));
    } else c.mulAssign(T.mix(T.float(1), T.float(1.35).sub(T.texture(v.dots, p.xz.div(188)).r.mul(0.95)), a.a.mul(look.crowns ?? 1)));
    // relief too fine for the distance only turns into a carpet pattern
    const rough = T.vec3(b.r.mul(2).sub(1), 0, b.g.mul(2).sub(1)).mul(falloff(500, 2600, dist).mul(0.85).add(0.15));
    return { colour: c, normal: n.add(rough).normalize(), fine: b.b.mul(2).sub(1) };
  }

  /** min and max height for every quadtree node, for choosing and culling */
  private buildBounds() {
    const { hf } = this.w;
    const per = NODE0 / hf.cell;
    let nx = Math.ceil((hf.nx - 1) / per);
    let nz = Math.ceil((hf.nz - 1) / per);
    let lo = new Float32Array(nx * nz).fill(1e9);
    let hi = new Float32Array(nx * nz).fill(-1e9);
    for (let j = 0; j < hf.nz; j += 2)
      for (let i = 0; i < hf.nx; i += 2) {
        const k = Math.min(nz - 1, (j / per) | 0) * nx + Math.min(nx - 1, (i / per) | 0);
        const h = hf.data[j * hf.nx + i];
        if (h < lo[k]) lo[k] = h;
        if (h > hi[k]) hi[k] = h;
      }
    this.mips.push({ lo, hi, nx, nz });
    for (let l = 1; l < LEVELS; l++) {
      const mx = Math.ceil(nx / 2);
      const mz = Math.ceil(nz / 2);
      const a = new Float32Array(mx * mz).fill(1e9);
      const b = new Float32Array(mx * mz).fill(-1e9);
      for (let j = 0; j < nz; j++)
        for (let i = 0; i < nx; i++) {
          const k = (j >> 1) * mx + (i >> 1);
          a[k] = Math.min(a[k], lo[j * nx + i]);
          b[k] = Math.max(b[k], hi[j * nx + i]);
        }
      lo = a;
      hi = b;
      nx = mx;
      nz = mz;
      this.mips.push({ lo, hi, nx, nz });
    }
  }

  /** Choose patches for this camera. Call right before rendering its view. */
  update(cam: THREE.PerspectiveCamera) {
    cam.updateMatrixWorld();
    this.uCam.value.setFromMatrixPosition(cam.matrixWorld);
    this.pv.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.pv, cam.coordinateSystem);
    this.count = 0;
    const top = this.mips[LEVELS - 1];
    for (let j = 0; j < top.nz; j++) for (let i = 0; i < top.nx; i++) this.pick(LEVELS - 1, i, j);
    // nearest first: hidden ground costs less, and each shadow map can stop where its reach ends
    const order = this.order;
    order.length = this.count;
    for (let i = 0; i < this.count; i++) order[i] = i;
    order.sort((a, b) => this.dist[a] - this.dist[b]);
    const a = this.patches.array as Float32Array;
    for (let i = 0; i < this.count; i++) {
      const o = order[i] * 4;
      a[i * 4] = this.raw[o];
      a[i * 4 + 1] = this.raw[o + 1];
      a[i * 4 + 2] = this.raw[o + 2];
      a[i * 4 + 3] = this.raw[o + 3];
    }
    const t = Math.tan((cam.fov * Math.PI) / 360);
    const corner = Math.sqrt(1 + t * t * (1 + cam.aspect * cam.aspect));
    const near = cam.near;
    const far = this.shadowFar;
    this.uShadowFar.value = far;
    for (let c = 0; c < 3; c++) {
      const end = split(near, far, c + 1);
      // hills up to 30 m high may stand between the sun and the last thing this map covers
      const reach = end * corner + 30 / this.sunSlope;
      let n = 0;
      while (n < this.count && this.dist[order[n]] < reach) n++;
      this.cut[c] = n;
    }
    this.geo.instanceCount = this.count;
    this.patches.needsUpdate = true;
  }
  shadowFar = 190;
  private readonly uShadowFar: { value: number } & N = T.uniform(190);
  /** where the sun stands */
  readonly uSun: { value: THREE.Vector3 } & N = T.uniform(new THREE.Vector3(0, 1, 0));
  sunSlope = 1;
  private readonly order: number[] = [];
  private readonly raw = new Float32Array(MAX_PATCH * 4);
  private readonly dist = new Float32Array(MAX_PATCH);
  private readonly cut = [0, 0, 0];

  private pick(l: number, i: number, j: number) {
    const m = this.mips[l];
    if (i >= m.nx || j >= m.nz || this.count >= MAX_PATCH) return;
    const { hf } = this.w;
    const size = NODE0 * 2 ** l;
    const k = j * m.nx + i;
    const x = hf.x0 + i * size;
    const z = hf.z0 + j * size;
    const c = this.uCam.value as THREE.Vector3;
    const qx = Math.max(x - c.x, 0, c.x - x - size);
    const qz = Math.max(z - c.z, 0, c.z - z - size);
    const qy = Math.max(m.lo[k] - c.y, 0, c.y - m.hi[k]);
    const d = Math.sqrt(qx * qx + qy * qy + qz * qz);
    // things just behind the camera still throw shadows into view
    if (d > 60) {
      this.box.min.set(x, m.lo[k] - 1, z);
      this.box.max.set(x + size, m.hi[k] + 1, z + size);
      if (!this.frustum.intersectsBox(this.box)) return;
    }
    if (l > 0 && d < RANGE0 * 2 ** (l - 1)) {
      this.pick(l - 1, i * 2, j * 2);
      this.pick(l - 1, i * 2 + 1, j * 2);
      this.pick(l - 1, i * 2, j * 2 + 1);
      this.pick(l - 1, i * 2 + 1, j * 2 + 1);
      return;
    }
    const a = this.raw;
    this.dist[this.count] = Math.hypot(qx, qz);
    const o = this.count++ * 4;
    a[o] = x;
    a[o + 1] = z;
    a[o + 2] = size;
    a[o + 3] = l;
  }
}

export type FarLook = { low: number; mid: number; rock: number; snow: number; snowLine: number; treeLine: number; /** strength of small bumps */ relief?: number; /** colour of scattered bushes on open ground */ scrub?: number; /** how clearly single tree crowns stand out in the woods */ crowns?: number; /** dry pastures */ hay?: number; /** the lake: deep, shallow, and its gravel */ water?: number; shallow?: number; shore?: number };
/** A lake seen from the mountain above it: its own colour when you look down, the sky and the peaks when you look across, and the sun on the waves. */
function lake(look: FarLook, sky: Sky, p: N, deep: N, fine: N) {
  const at = deep.add(fine.mul(1.3)).toVar();
  const v = p.sub(T.cameraPosition).toVar();
  const dist = v.length().toVar();
  v.divAssign(dist);
  // wind draws streaks of rough and smooth water
  const t = T.time;
  const calm = T.smoothstep(-0.3, 0.45, T.mx_noise_float(T.vec2(p.x.mul(0.0011).add(p.z.mul(0.0004)), p.z.mul(0.0062).sub(t.mul(0.004))).add(5))).toVar();
  const chop = falloff(1200, 5200, dist).mul(0.7).add(0.3).mul(T.mix(T.float(0.018), T.float(0.07), calm));
  const n = T.vec3(T.mx_noise_float(T.vec3(p.xz.mul(0.09), t.mul(0.5))).mul(chop), 1, T.mx_noise_float(T.vec3(p.xz.mul(0.09).add(70), t.mul(0.5))).mul(chop)).normalize();
  const r = v.sub(n.mul(v.dot(n).mul(2))).toVar();
  r.y.assign(r.y.abs());
  // the peaks on the other side stand in the water upside down, broken up by the waves
  const ridge = T.mx_noise_float(T.vec2(T.atan(r.x, r.z).mul(5.5), 3)).mul(0.06).add(0.25);
  const peaks = falloff(ridge.sub(0.035), ridge.add(0.035), r.y.add(fine.mul(0.012)));
  const above = sky.reflected(r).toVar();
  const mirror = T.mix(above, above.mul(0.42).add(rgb(look.rock).mul(0.06)), peaks);
  const f = T.float(1).sub(v.dot(n).negate().clamp(0, 1)).pow(5).mul(0.96).add(0.03).mul(T.mix(T.float(1), T.float(0.72), calm));
  const s = r.dot(T.vec3(sky.sunDir.x, sky.sunDir.y, sky.sunDir.z)).max(0).toVar();
  const glint = rgb(sky.look.sunColour).mul(s.pow(900).mul(7).add(s.pow(70).mul(0.35)).mul(sky.look.weather ? 0.05 : sky.look.night ? 0.16 : 1));
  return {
    mask: T.smoothstep(-0.25, 0.35, at),
    shore: T.smoothstep(-2.6, -0.4, at).mul(falloff(-0.2, 0.4, at)),
    colour: T.mix(rgb(look.shallow ?? 0x2f5a54), rgb(look.water ?? 0x0f3a48), T.smoothstep(0.1, 2.4, at)).mul(f.oneMinus()),
    light: mirror.mul(f).add(glint),
  };
}

/** How far it is to the nearest of many scattered points, 0…1; repeats without a seam. From above: tree crowns, or bushes. */
function dots(n: number, cells: number): THREE.DataTexture {
  const px = new Uint8Array(n * n);
  const at = (i: number, j: number, k: number) => hash2(((i % cells) + cells) % cells, ((j % cells) + cells) % cells, k);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const u = ((x + 0.5) / n) * cells;
      const v = ((y + 0.5) / n) * cells;
      const i = Math.floor(u);
      const j = Math.floor(v);
      let d = 9;
      for (let b = -1; b < 2; b++) for (let a = -1; a < 2; a++) d = Math.min(d, Math.hypot(i + a + at(i + a, j + b, 91) - u, j + b + at(i + a, j + b, 92) - v));
      px[y * n + x] = Math.min(255, d * 255);
    }
  const t = new THREE.DataTexture(px, n, n, THREE.RedFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

/**
 * What a hillside looks like from a kilometre away: woods, clearings, rock and snow. Only used to paint the valley, never per frame.
 * `mask`: where crowns (or, in the desert, bushes) are added when it is drawn. `rough`: how much the surface leans to x and z.
 */
function farColour(L: GroundLayers, look: FarLook, p: N, n: N): { colour: N; mask: N; rough: N; fine: N; lamp: N } {
  // Windows and street lamps: only seen at night. (An expression, not a var: it only leaves by the second picture, and three.js drops
  // what is assigned to a var on the way there.)
  let lamp: N = T.float(0);
  const a = T.mx_fractal_noise_float(p.xz.mul(0.0045), 4).toVar();
  const b = T.mx_fractal_noise_float(p.xz.mul(0.045), 3).toVar();
  const h = p.y.add(a.mul(120)).toVar();
  const lean = T.float(1).sub(n.y).toVar();
  const steep = T.smoothstep(0.2, 0.42, lean.add(b.mul(0.06))).toVar();
  // the photo has layers in it: right for a cliff, a field of furrows on flat land
  const photo = T.texture(L.albedo, p.xz.mul(0.011)).depth(T.int(ROCK)).rgb.dot(T.vec3(0.33)).mul(2.2);
  const rockTex = T.mix(T.mx_fractal_noise_float(p.xz.mul(0.021).add(5), 3).mul(0.22).add(a.mul(0.15)).add(0.57), photo, T.smoothstep(0.1, 0.3, lean));
  // forest from afar: dark, older and younger stands
  const stand = T.mx_noise_float(p.xz.mul(0.0021).add(51)).mul(0.6).add(T.mx_noise_float(p.xz.mul(0.0083).add(7)).mul(0.4)).toVar();
  const wood = T.mix(rgb(look.low), rgb(look.mid), a.mul(0.4).add(stand.mul(0.45)).add(0.42).clamp(0, 1));
  // clearings and pastures on gentle ground: some fresh, some mown, some turning to hay, with a tree left standing here and there;
  // whole valleys of wood, and open country elsewhere
  const edge = T.mx_fractal_noise_float(p.xz.mul(0.0024).add(17), 3).add(T.mx_noise_float(p.xz.mul(0.00062).add(11)).mul(0.62)).add(b.mul(0.09)).toVar();
  const open = T.smoothstep(0.1, 0.2, edge).mul(falloff(0.035, 0.1, lean)).toVar();
  const kind = T.mx_noise_float(p.xz.mul(0.0052).add(83)).mul(0.7).add(T.mx_noise_float(p.xz.mul(0.0019).add(29)).mul(0.6)).toVar();
  const hay = rgb(look.hay ?? 0x857c4c);
  const meadow = T.mix(rgb(look.mid).mul(1.42).add(T.vec3(0.012, 0.009, 0)), hay, T.smoothstep(0.02, 0.42, kind).mul(0.42)).mul(b.mul(0.2).add(1)).mul(T.smoothstep(-0.55, -0.1, kind).mul(0.2).add(0.8));
  const lone = falloff(0.1, 0.17, T.mx_worley_noise_float(p.xz.mul(0.021).add(b.mul(0.2)))).mul(look.crowns ?? 1);
  // People live down there. Where the valley is flat and open lie their fields, straight-edged, each region ploughed its own way,
  // with a hedge between neighbours; that, a road, a river and a few roofs are what tells the eye how far away all this is.
  // (the dice below only take numbers from zero up: hence the large offsets)
  const farmed = look.scrub === undefined && (look.crowns ?? 1) > 0.5 ? 1 : 0;
  const lie = T.mx_noise_float(p.xz.mul(0.00031).add(5)).mul(3.1).floor().mul(0.63).add(0.4).toVar();
  const fx = p.x.mul(T.cos(lie)).sub(p.z.mul(T.sin(lie))).add(b.mul(3)).toVar();
  const fz = p.x.mul(T.sin(lie)).add(p.z.mul(T.cos(lie))).toVar();
  const row = fz.div(96).floor().toVar();
  const cell = T.vec2(fx.div(170).add(T.hash(row.add(lie.mul(97)).add(9e4)).mul(7)), fz.div(96)).toVar();
  const lot = T.hash(cell.x.floor().mul(127.1).add(row.mul(311.7)).add(lie.mul(53)).add(4e5)).toVar();
  const rim = T.min(cell.x.fract().min(cell.x.fract().oneMinus()).mul(170), cell.y.fract().min(cell.y.fract().oneMinus()).mul(96));
  const crop = T.mix(T.mix(meadow, rgb(look.mid).mul(1.75), 0.6), T.select(lot.greaterThan(0.72), hay.mul(1.12), T.select(lot.greaterThan(0.55), rgb(0x5d5136), rgb(look.mid).mul(1.3).add(T.vec3(0.01, 0.014, 0)))), T.step(0.3, lot).mul(0.8));
  const furrow = T.sin(fx.mul(0.9)).mul(0.05).add(1);
  const tilled = T.smoothstep(0.02, 0.12, T.mx_noise_float(p.xz.mul(0.00072).add(41)).add(b.mul(0.03))).mul(falloff(0.02, 0.06, lean)).mul(open).mul(farmed).toVar();
  const land = T.mix(meadow, T.mix(rgb(look.low).mul(1.05), crop.mul(furrow), T.smoothstep(2.5, 6, rim)), tilled);
  const green = T.mix(wood, T.mix(land, rgb(look.low).mul(1.1), lone.mul(tilled.mul(0.7).oneMinus()).mul(0.85)), open).toVar();
  if (farmed) {
    const low = falloff(0.05, 0.12, lean).toVar();
    const bend = T.vec2(T.mx_noise_float(p.xz.mul(0.0016)), T.mx_noise_float(p.xz.mul(0.0016).add(43))).mul(120);
    const stream = T.mx_noise_float(p.xz.add(bend).mul(0.00034).add(2.7)).abs().toVar();
    // meadows line the river, then gravel, then the water itself
    green.assign(T.mix(green, meadow.mul(0.95), falloff(0.012, 0.03, stream).mul(low).mul(0.7)));
    green.assign(T.mix(green, rgb(0x8b8672), falloff(0.0042, 0.0062, stream).mul(low).mul(0.8)));
    green.assign(T.mix(green, rgb(look.water ?? 0x0f3a48).mul(1.7), falloff(0.0026, 0.0038, stream).mul(low)));
    const way = T.mx_noise_float(p.xz.mul(0.00041).add(T.vec2(61, 17))).abs().toVar();
    const road = falloff(0.0011, 0.0021, way).mul(low).mul(T.smoothstep(0.005, 0.0062, stream));
    // farmsteads and villages along the road
    const near = falloff(0.012, 0.026, way).mul(T.smoothstep(0.34, 0.46, T.mx_noise_float(p.xz.mul(0.0011).add(9)))).mul(T.smoothstep(0.008, 0.012, stream)).mul(low).toVar();
    const plot = p.xz.div(24).toVar();
    const roll = T.hash(plot.x.floor().mul(12.9).add(plot.y.floor().mul(78.2)).add(4e5)).toVar();
    const house = falloff(0.26, 0.34, plot.fract().sub(0.5).abs().mul(T.vec2(1, 1.35)).x.max(plot.fract().sub(0.5).abs().mul(T.vec2(1, 1.35)).y)).mul(T.step(0.52, roll)).mul(near);
    const lantern = p.xz.div(46).toVar();
    lamp = falloff(0.05, 0.45, plot.fract().sub(0.5).length()).mul(T.step(0.7, roll)).mul(near).max(falloff(0.1, 0.22, lantern.fract().sub(0.5).length()).mul(falloff(0.003, 0.0044, way)).mul(near).mul(0.8));
    green.assign(T.mix(green, rgb(0xa39c8c), road.mul(0.85)));
    green.assign(T.mix(green, T.select(roll.greaterThan(0.8), rgb(0xb9b4a8), T.select(roll.greaterThan(0.66), rgb(0x7a3b2a), rgb(0x5c4a3c))), house));
  }
  // and farms that stand alone; fewer of them in the desert
  const ground = p.xz.div(420).toVar();
  const who = T.hash(ground.x.floor().mul(41.3).add(ground.y.floor().mul(289.1)).add(9e4)).toVar();
  const yard = ground.fract().sub(T.vec2(who.mul(13).fract(), who.mul(29).fract()).mul(0.7).add(0.15)).length().mul(420);
  lamp = lamp.max(falloff(0, 13, yard).mul(T.step(look.scrub === undefined ? 0.62 : 0.86, who)).mul(falloff(0.05, 0.14, lean)).mul(look.scrub === undefined ? falloff(look.treeLine - 260, look.treeLine - 60, h) : 1));
  const bare = T.smoothstep(look.treeLine - 90, look.treeLine + 90, h).max(steep.mul(0.85)).toVar();
  const c = T.mix(green, rgb(look.rock).mul(rockTex), bare).toVar();
  const snow = T.smoothstep(look.snowLine - 60, look.snowLine + 120, h.add(b.mul(90))).mul(falloff(0.28, 0.5, lean)).toVar();
  c.assign(T.mix(c, rgb(look.snow), snow));
  const mask = T.float(0).toVar();
  if (look.scrub !== undefined) {
    // A desert is drawn by water: pale dry beds wind through it, scrub follows them, and between them the rock lies bare in all its colours
    const flat = falloff(0.05, 0.16, lean).toVar();
    const bend = T.vec2(T.mx_noise_float(p.xz.mul(0.0019)), T.mx_noise_float(p.xz.mul(0.0019).add(43))).mul(190).add(T.vec2(b, a).mul(26));
    const q = p.xz.add(bend).toVar();
    const river = T.mx_noise_float(q.mul(0.00095)).abs().toVar();
    const arm = T.mx_noise_float(q.mul(0.0031).add(19)).abs().toVar();
    // nothing of it is even: wide and narrow by turns, and most side arms peter out
    const wide = T.mx_noise_float(p.xz.mul(0.0024).add(71)).mul(0.75).add(0.95).max(0.2).toVar();
    const runs = T.smoothstep(0.0, 0.4, T.mx_noise_float(p.xz.mul(0.0014).add(29)).add(b.mul(0.25))).toVar();
    const bed = falloff(T.float(0.004).mul(wide), T.float(0.03).mul(wide), river).max(falloff(T.float(0.004).mul(wide), T.float(0.03).mul(wide), arm).mul(runs).mul(0.6)).mul(flat).toVar();
    const tone = T.mx_noise_float(p.xz.mul(0.00085).add(7)).mul(0.7).add(T.mx_noise_float(p.xz.mul(0.0043).add(3)).mul(0.5)).add(b.mul(0.12)).toVar();
    c.assign(T.mix(c, rgb(0xc98a62), T.smoothstep(0.05, 0.42, tone).mul(0.62)));
    c.assign(T.mix(c, rgb(0x6e3626), T.smoothstep(0.02, 0.45, tone.negate()).mul(0.6)));
    c.mulAssign(T.mx_fractal_noise_float(p.xz.mul(0.017).add(61), 3).mul(0.24).add(1));
    c.assign(T.mix(c, rgb(0xd9ab84).mul(b.mul(0.14).add(1)), bed.mul(0.85)));
    const banks = falloff(0.03, 0.12, river).max(falloff(0.04, 0.13, arm).mul(runs).mul(0.85));
    mask.assign(T.smoothstep(-0.3, 0.5, a.add(T.mx_noise_float(p.xz.mul(0.009)).mul(0.7))).mul(0.55).add(banks.mul(0.75)).clamp(0, 1).mul(bed.mul(0.9).oneMinus()).mul(falloff(0.12, 0.3, lean)));
  } else mask.assign(open.oneMinus().mul(bare.oneMinus()).mul(snow.oneMinus()));
  const rough = T.vec2(b, T.mx_fractal_noise_float(p.xz.mul(0.045).add(31), 3)).mul(T.mix(0.42, 0.18, snow).mul(look.relief ?? 1));
  return { colour: c, mask, rough, fine: T.mx_fractal_noise_float(p.xz.mul(0.02).add(3), 3), lamp };
}
