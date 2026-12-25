/** Everything people have put on the mountain: gates, fences, tape, boardwalks, a crowd, and things to pick up. Plus the creek. */
import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { DS } from '../../shared/line.ts';
import { clamp, hash2, lerp, mulberry32 } from '../../shared/math.ts';
import type { PickupKind } from '../../shared/types.ts';
import { HUT_LEN, type World } from '../../shared/world.ts';
import type { Ground } from '../../shared/ground.ts';
import type { Lamps } from './lamps.ts';
import { extras, landmarks, type Turning } from './landmarks.ts';
import { lanterns, type Spot } from './lanterns.ts';
import type { Models } from './models.ts';
import { CLOTH, DARK, GREY, look, NearShadow, PAINT, ROPE, STEEL, STRAW, Yard, yardMaterial } from './places.ts';
import type { Sky } from './sky.ts';
import { panorama } from './skyline.ts';
import { falloff, matte, type N, rgb, T } from './tsl.ts';
import { uWet } from './weather.ts';

const M = new THREE.Matrix4();
const Qa = new THREE.Quaternion();
const E = new THREE.Euler(0, 0, 0, 'YXZ');
const P = new THREE.Vector3();
const S = new THREE.Vector3();
const FANS = 12;

export const PICKUP_COLOURS: Record<PickupKind, number> = { energy: 0xe8ff2a, rush: 0xff6a1a, upgrade: 0xff2d2d, mount: 0x39b6ff, points: 0xfff2c0 };

export class Props {
  readonly group = new THREE.Group();
  private readonly uTime = T.uniform(0);
  private readonly uCheer: N[] = [];
  private readonly w: World;
  private readonly g: Ground;
  private readonly rnd: () => number;
  /** everything people have built that does not move */
  private readonly yard: Yard;
  /** at night only */
  private lamps: Lamps | null = null;
  /** where somebody stands and watches */
  private readonly people: Spot[] = [];
  private readonly wheels: { o: THREE.Object3D; about: 'x' | 'z'; speed: number }[] = [];

  static async build(w: World, g: Ground, models: Models, sky: Sky, base: string, light: number, lost = 0): Promise<Props> {
    const p = new Props(w, g);
    p.lamps = sky.lamps;
    // barrels and benches travel while the rest is being built; the obstacles pick them up afterwards
    for (const q of extras(w)) void models.item(q.id);
    const [banners, crowd, r1, r2] = await Promise.all([
      models.texture('assets/scene/banners.webp', true),
      models.texture('assets/scene/crowd.webp', true),
      models.texture(`assets/scene/range_${w.def.biome}_1.webp`, true),
      models.texture(`assets/scene/range_${w.def.biome}_2.webp`, true),
    ]);
    void base;
    for (const t of [r1, r2]) t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    if (lost < 1) p.ranges([r1, r2], sky, light, lost);
    p.decks();
    p.arches(banners);
    p.bales();
    p.fences(banners);
    p.arena(banners);
    // nobody flies in a storm, or at night
    if (!sky.look.weather && !sky.look.night) p.birds(w.def.biome !== 'evergreen');
    p.fans(crowd);
    p.tape();
    p.tokens();
    p.creeks(sky);
    if (p.lamps) lanterns(w, p.yard, p.lamps, p.people, (x, z) => g.height(x, z, 1e4), (x, z, r) => p.free(x, z, r));
    await p.places(models, banners, sky);
    p.update(0, []);
    return p;
  }

  private constructor(w: World, g: Ground) {
    this.w = w;
    this.g = g;
    this.rnd = mulberry32(w.def.seed + 4242);
    this.yard = new Yard(w);
  }

  /** no trunk or stone within r metres */
  private free(x: number, z: number, r: number) {
    let ok = true;
    this.g.eachSolid(x, z, (o) => {
      if ((o.x - x) ** 2 + (o.z - z) ** 2 < (o.r + r) ** 2) ok = false;
    });
    return ok;
  }
  /** at night it throws the light of a lamp back to whoever wears it */
  private shiny(m: THREE.MeshStandardNodeMaterial, k = 1) {
    if (!this.lamps) return;
    const back = T.diffuseColor.rgb.mul(this.lamps.back(k));
    m.emissiveNode = m.emissiveNode ? (m.emissiveNode as N).add(back) : back;
  }

  /** how far the ground falls per metre, measured `r` metres around */
  private steep(x: number, z: number, r: number) {
    const { hf } = this.w;
    return Math.hypot(hf.h(x + r, z) - hf.h(x - r, z), hf.h(x, z + r) - hf.h(x, z - r)) / (2 * r);
  }

  // ------------------------------------------------------------ landmarks
  private async places(models: Models, banners: THREE.Texture, sky: Sky) {
    const texts: string[] = [];
    const turning: Turning[] = landmarks(this.w, this.yard, (t) => (texts.includes(t) ? texts.indexOf(t) : texts.push(t) - 1));
    // lamps are lit when the sun is low or behind clouds
    const lamps = sky.look.weather ? 0.55 : sky.look.night || sky.sunDir.y < 0.35 ? 1 : 0;
    const mat = await yardMaterial(models, this.w.def.biome, banners, painted(texts), { cover: sky.look.weather?.cover ?? 0, lamps });
    const add = (yard: Yard, name: string, long?: number) =>
      yard.geometry(long).map((g) => {
        const m = new THREE.Mesh(g, mat);
        m.castShadow = m.receiveShadow = true;
        m.name = name;
        this.group.add(m);
        return m;
      });
    add(this.yard, 'places', 600);
    for (const q of turning)
      for (const m of add(q.yard, 'wheel')) {
        m.position.set(...q.at);
        m.rotation.set(0, q.yaw, 0, 'YXZ');
        m.scale.setScalar(q.scale);
        m.layers = new NearShadow();
        this.wheels.push({ o: m, about: q.about, speed: q.speed });
      }
  }

  private along(s: number, d: number) {
    const L = this.w.lines[0];
    const i = clamp(Math.round(s / DS), 0, L.n - 1);
    const x = L.x[i] + Math.cos(L.yaw[i]) * d;
    const z = L.z[i] - Math.sin(L.yaw[i]) * d;
    return { x, y: this.w.hf.h(x, z), z, yaw: L.yaw[i], hw: L.w[i] / 2 };
  }

  // ------------------------------------------------------------ far mountains, a panorama all the way round
  private ranges(tex: THREE.Texture[], sky: Sky, light: number, lost: number) {
    const { hf } = this.w;
    const c = new THREE.Vector3((hf.x0 + hf.x1) / 2, 0, (hf.z0 + hf.z1) / 2);
    const R = 7800;
    // the second course on the same mountains looks at another one
    const t = panorama(tex, this.w.def.seed % 2 ? 0 : 2);
    SIGNS.push(t);
    const img = t.image as { width: number; height: number };
    const h = ((2 * Math.PI * R) / img.width) * img.height * 1.06;
    const lowest = Math.min(hf.h(hf.x0, hf.z1), hf.h(hf.x1, hf.z1));
    const m = new THREE.MeshBasicNodeMaterial({ transparent: false, side: THREE.BackSide, fog: false });
    const uv = T.uv();
    const v = T.positionWorld.sub(T.vec3(c.x, 0, c.z)).toVar();
    // the seam of the texture coordinates lies behind the start
    const turn = T.atan(v.x, v.z).div(Math.PI * 2).toVar();
    const q = T.texture(t, T.vec2(turn, uv.y.oneMinus())).grad(T.vec2(T.fwidth(v.x).max(T.fwidth(v.z)).div(2 * Math.PI * R), 0), T.vec2(0, T.fwidth(uv.y)));
    // sink into the same haze as everything else, more so near the valley
    const haze = sky.fogNode.rgb;
    const air = T.mix(T.float(1), T.float(0.24), T.smoothstep(0.1, 0.7, uv.y));
    // what stands in front of the sun shows its dark side, in glowing air
    const evening = sky.sunDir.y < 0.42;
    const at = T.positionWorld.xz.sub(T.cameraPosition.xz).normalize().dot(T.vec2(sky.sunDir.x, sky.sunDir.z).normalize());
    const against = T.smoothstep(0.62, 0.98, at).toVar();
    const lit = T.mix(T.vec3(1), evening ? rgb(0x9a90a8).mul(0.62) : T.vec3(0.8, 0.82, 0.87), against);
    const depth = T.mix(air.add(against.mul(evening ? 0.16 : 0.08)).clamp(0, 1), T.float(1), lost);
    m.colorNode = T.vec4(T.mix(q.rgb.div(q.a.max(0.2)).mul(1.6).mul(rgb(light)).mul(lit), haze, depth), q.a);
    if (sky.look.night) {
      // black against the sky, and what is snow and bare rock by day shimmers in the moonlight
      const rock = q.rgb.div(q.a.max(0.2)).toVar();
      const pale = T.smoothstep(0.16, 0.62, rock.dot(T.vec3(0.3, 0.59, 0.11)));
      const side = T.smoothstep(-0.9, 0.7, at).mul(0.45).oneMinus();
      m.colorNode = T.vec4(T.mix(haze.mul(0.2).add(rgb(light).mul(pale.mul(side).mul(0.085))), haze, falloff(0.08, 0.62, uv.y).mul(0.8)), q.a);
    }
    // an edge one pixel wide, however large the picture is
    const edge = q.a.sub(0.5).div(T.fwidth(q.a).max(0.001)).add(0.5);
    m.maskNode = edge.greaterThan(T.interleavedGradientNoise(T.screenCoordinate.xy.add(T.frameId.mod(32).mul(5.588))).mul(0.9).add(0.05));
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(R, R, h, 96, 1, true), m);
    mesh.position.set(c.x, lowest + h * 0.5 - 420, c.z);
    mesh.renderOrder = -5;
    mesh.frustumCulled = false;
    this.group.add(mesh);
  }

  /** A log hut under the last metres of a deck: its roof is the ramp you jump from. */
  private hut(d: World['decks'][number], logs: THREE.Matrix4[]) {
    const b = d.pts[d.pts.length - 1];
    const c = d.pts[d.pts.length - 2];
    const yaw = Math.atan2(b.x - c.x, b.z - c.z);
    const f = { x: Math.sin(yaw), z: Math.cos(yaw) };
    const r = { x: Math.cos(yaw), z: -Math.sin(yaw) };
    const at = (along: number, left: number) => ({ x: b.x + f.x * along + r.x * left, z: b.z + f.z * along + r.z * left });
    const ground = Math.min(...[[0, 1], [0, -1], [-HUT_LEN, 1], [-HUT_LEN, -1]].map(([a, sd]) => {
      const q = at(a, sd * d.hw);
      return this.w.hf.h(q.x, q.z);
    }));
    const top = (along: number) => {
      const q = d.pts.reduce((m, p) => (Math.abs((p.x - b.x) * f.x + (p.z - b.z) * f.z - along) < Math.abs((m.x - b.x) * f.x + (m.z - b.z) * f.z - along) ? p : m));
      return q.y - 0.17;
    };
    const H = 0.25;
    const put = (along: number, left: number, y: number, len: number, across: boolean, thick = 0.24) => {
      const q = at(along, left);
      E.set(0, yaw + (across ? 0 : Math.PI / 2) + (this.rnd() - 0.5) * 0.008, (this.rnd() - 0.5) * 0.03);
      logs.push(new THREE.Matrix4().compose(P.set(q.x, y, q.z), Qa.setFromEuler(E), S.set(len, H * 0.96, thick)).clone());
    };
    const w = d.hw - 0.12;
    for (let k = 0, y = ground - 0.3; y < b.y; k++, y += H) {
      // corners cross: every other row of logs reaches past the wall it meets
      const past = k % 2 ? 0.28 : 0;
      for (const sd of [-1, 1]) {
        // side walls end where the roof comes down to them
        let from = -HUT_LEN;
        while (from < -0.4 && top(from) < y + H * 0.5) from += 0.3;
        if (from < -0.6) put((from + past) / 2, sd * w, y, -from + past, false);
      }
      if (y + H * 0.5 < top(0)) {
        // front wall with a doorway and a window
        const door = y < ground + 2.0;
        const window = y > ground + 0.95 && y < ground + 1.65;
        const spans: [number, number][] = door ? [[-w - past, 0.35], [1.35, w + past]] : [[-w - past, w + past]];
        for (const [a, e] of spans) {
          if (window && a < 0) {
            put(-0.05, (a - 1.5) / 2, y, -1.5 - a, true);
            put(-0.05, (-0.7 + e) / 2, y, e + 0.7, true);
          } else put(-0.05, (a + e) / 2, y, e - a, true);
        }
      }
    }
    // darkness inside, a lintel, and posts at the door
    const dark = new THREE.Mesh(new THREE.BoxGeometry(d.hw * 2 - 0.5, 2.4, 0.05), new THREE.MeshStandardNodeMaterial({ color: 0x0b0907, roughness: 1 }));
    const q = at(-0.7, 0);
    dark.position.set(q.x, ground + 1.1, q.z);
    dark.rotation.y = yaw;
    dark.name = 'hut_inside';
    this.group.add(dark);
    for (const l of [0.3, 1.4]) {
      const p = at(0.06, l);
      logs.push(new THREE.Matrix4().compose(P.set(p.x, ground + 1, p.z), Qa.setFromEuler(E.set(0, yaw, 0)), S.set(0.12, 2.1, 0.12)).clone());
    }
  }

  // ------------------------------------------------------------ boardwalks
  private decks() {
    const planks: THREE.Matrix4[] = [];
    const posts: THREE.Matrix4[] = [];
    for (const d of this.w.decks) {
      let carry = 0;
      for (let i = 0; i < d.pts.length - 1; i++) {
        const a = d.pts[i];
        const b = d.pts[i + 1];
        const l = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
        const yaw = Math.atan2(b.x - a.x, b.z - a.z);
        const pitch = Math.asin((b.y - a.y) / l);
        for (let t = carry; t < l; t += 0.168) {
          const f = t / l;
          E.set(-pitch, yaw + (this.rnd() - 0.5) * 0.035, (this.rnd() - 0.5) * 0.02);
          planks.push(new THREE.Matrix4().compose(P.set(lerp(a.x, b.x, f), lerp(a.y, b.y, f) - 0.025, lerp(a.z, b.z, f)), Qa.setFromEuler(E), S.set(d.hw * 2 + (this.rnd() - 0.3) * 0.14, 0.05, 0.15)).clone());
          carry = t + 0.168 - l;
        }
        for (const sd of [-1, 1]) {
          const x = a.x + Math.cos(yaw) * sd * (d.hw - 0.12);
          const z = a.z - Math.sin(yaw) * sd * (d.hw - 0.12);
          const h = this.w.hf.h(x, z);
          const top = a.y - 0.05;
          if (top - h > 0.12) posts.push(new THREE.Matrix4().compose(P.set(x, (top + h) / 2 - 0.2, z), Qa.identity(), S.set(0.13, top - h + 0.4, 0.13)).clone());
          // stringers under the planks
          E.set(-pitch, yaw, 0);
          posts.push(new THREE.Matrix4().compose(P.set((a.x + b.x) / 2 + Math.cos(yaw) * sd * (d.hw - 0.25), (a.y + b.y) / 2 - 0.11, (a.z + b.z) / 2 - Math.sin(yaw) * sd * (d.hw - 0.25)), Qa.setFromEuler(E), S.set(0.08, 0.14, l * 1.05)).clone());
          if (d.rails && sd > 0) {
            if (i % 2 === 0) posts.push(new THREE.Matrix4().compose(P.set(a.x + Math.cos(yaw) * sd * (d.hw + 0.06), a.y + 0.5, a.z - Math.sin(yaw) * sd * (d.hw + 0.06)), Qa.setFromEuler(E), S.set(0.09, 1.15, 0.09)).clone());
            for (const hgt of [0.55, 1.0]) posts.push(new THREE.Matrix4().compose(P.set((a.x + b.x) / 2 + Math.cos(yaw) * sd * (d.hw + 0.06), (a.y + b.y) / 2 + hgt, (a.z + b.z) / 2 - Math.sin(yaw) * sd * (d.hw + 0.06)), Qa.setFromEuler(E), S.set(0.045, 0.11, l * 1.04)).clone());
          }
        }
      }
    }
    for (const d of this.w.decks) if (d.open) this.hut(d, posts);
    const wood = new THREE.MeshStandardNodeMaterial({ roughness: 0.86 });
    // weathered softwood: long grain, darker ends, every board a little different
    const p = T.positionGeometry;
    const id = T.hash(T.instanceIndex).toVar();
    const along = T.select(T.positionGeometry.x.abs().greaterThan(10), p.x, p.x);
    const wp = T.positionWorld;
    const grain = T.mx_fractal_noise_float(T.vec3(wp.x.mul(2.2).add(id.mul(40)), wp.y.mul(9), wp.z.mul(2.2)).mul(T.vec3(1, 1, 1)), 3).mul(0.5).add(0.5);
    const fine = T.mx_noise_float(T.vec3(p.x.mul(6), p.z.mul(46), id.mul(90))).mul(0.5).add(0.5);
    wood.colorNode = T.mix(rgb(0x4c3d2e), rgb(0x94826a), grain.mul(0.6).add(fine.mul(0.4))).mul(id.mul(0.5).add(0.72)).mul(T.mix(T.float(0.6), T.float(1), falloff(0.47, 0.5, along.abs())));
    wood.colorNode = (wood.colorNode as N).mul(uWet.mul(0.42).oneMinus());
    wood.roughnessNode = T.mix(T.float(0.86), T.float(0.34), uWet);
    wood.normalNode = T.bumpMap(fine.mul(0.004));
    const box = new THREE.BoxGeometry(1, 1, 1);
    for (const list of [planks, posts]) {
      if (!list.length) continue;
      const m = new THREE.InstancedMesh(box, wood, list.length);
      list.forEach((q, i) => m.setMatrixAt(i, q));
      m.castShadow = m.receiveShadow = true;
      m.computeBoundingSphere();
      this.group.add(m);
    }
  }

  // ------------------------------------------------------------ gates
  private arches(banners: THREE.Texture) {
    for (const a of this.w.props.filter((q) => q.id.startsWith('arch_'))) {
      const kind = a.id.slice(5) as 'start' | 'finish' | 'check';
      const big = kind !== 'check';
      const w = a.scale / 2 + (big ? 1.6 : 1.1);
      const h = big ? 5.6 : 4.1;
      const r = big ? 0.62 : 0.34;
      const g = new THREE.Group();
      g.position.set(a.x, a.y, a.z);
      g.rotation.y = a.yaw;
      // inflatable tube with straight legs and rounded shoulders, segments pinched by seams
      const L = this.w.hf.h(a.x + Math.cos(a.yaw) * w, a.z - Math.sin(a.yaw) * w) - a.y - 0.25;
      const R = this.w.hf.h(a.x - Math.cos(a.yaw) * w, a.z + Math.sin(a.yaw) * w) - a.y - 0.25;
      const c = new THREE.CurvePath<THREE.Vector3>();
      const v = (x: number, y: number) => new THREE.Vector3(x, y, 0);
      const k = big ? 1.9 : 1.3;
      c.add(new THREE.LineCurve3(v(w, L), v(w, h - k)));
      c.add(new THREE.QuadraticBezierCurve3(v(w, h - k), v(w, h), v(w - k, h)));
      c.add(new THREE.LineCurve3(v(w - k, h), v(-w + k, h)));
      c.add(new THREE.QuadraticBezierCurve3(v(-w + k, h), v(-w, h), v(-w, h - k)));
      c.add(new THREE.LineCurve3(v(-w, h - k), v(-w, R)));
      const geo = new THREE.TubeGeometry(c as never, 150, r, 18, false);
      const cloth = new THREE.MeshPhysicalNodeMaterial({ roughness: 0.42, sheen: 0.3, side: THREE.DoubleSide });
      const len = c.getLength();
      const u = T.uv().x.mul(len);
      const seam = T.smoothstep(0, 0.09, u.div(1.45).fract().sub(0.5).abs().oneMinus().sub(0.5)).toVar();
      const stripe = T.step(0.5, u.div(5.8).fract());
      const col = kind === 'start' ? 0x141414 : kind === 'finish' ? 0xe8431a : 0xf1eee6;
      let skin: N = T.mix(rgb(col), rgb(kind === 'check' ? 0xe8431a : 0xf1eee6), big ? T.float(0) : stripe);
      if (!big) {
        // the crossbar is printed all round: the sponsors read from both sides, on white cloth between red ends
        const flat = w - k - 0.15;
        const n = Math.max(1, Math.floor((flat * 2) / 3.3));
        const nl = T.normalGeometry;
        const x = T.positionGeometry.x.mul(T.select(nl.z.lessThan(0), -1, 1));
        const q = x.div(flat).mul(0.5).add(0.5).mul(n).toVar();
        const wide = (flat * 2) / n;
        const u1 = q.fract().sub(0.5).mul(wide / 2.95).add(0.5);
        const v1 = T.asin(nl.y.clamp(-0.99, 0.99)).div(-2.1).add(0.5);
        const on = T.step(T.abs(T.positionGeometry.x), flat).mul(T.step(h - r * 1.05, T.positionGeometry.y));
        const inside = T.step(u1.sub(0.5).abs(), 0.5).mul(T.step(v1.sub(0.5).abs(), 0.5));
        const row = q.floor().clamp(0, n - 1).add(Math.floor(a.s / 7)).mod(8);
        const print = T.texture(banners, T.vec2(u1, v1.clamp(0.02, 0.98).add(row).div(8))).rgb.mul(0.86);
        skin = T.mix(skin, T.mix(rgb(0xf1eee6), print, inside), on);
      }
      cloth.colorNode = skin.mul(seam.mul(0.35).add(0.65));
      this.shiny(cloth, 0.16);
      this.footing(a, w, h - k, r, big);
      cloth.positionNode = T.Fn((b: N) => {
        const at = T.positionLocal.sub(T.normalLocal.mul(seam.oneMinus().mul(0.07))).toVar();
        // it stands still: without this the seams would count as moving
        if (b.needsPreviousData?.()) T.positionPrevious.assign(at);
        return at;
      })();
      const tube = new THREE.Mesh(geo, cloth);
      tube.castShadow = tube.receiveShadow = true;
      g.add(tube);
      if (big) {
        const word = kind === 'start' ? 'GRAVITY FEUD' : 'FINISH';
        const t = sign(word, kind === 'start' ? '#e8431a' : '#141311', '#f1eee6');
        for (const sd of [1, -1]) {
          const print = new THREE.MeshStandardNodeMaterial({ map: t, roughness: 0.6, side: THREE.FrontSide });
          this.shiny(print, 0.3);
          const m = new THREE.Mesh(new THREE.PlaneGeometry(w * 1.5, 1.05), print);
          m.position.set(0, h, sd * (r + 0.05));
          m.rotation.y = sd > 0 ? 0 : Math.PI;
          m.castShadow = false;
          m.receiveShadow = true;
          g.add(m);
        }
        for (const sd of [1, -1])
          for (const f of [1, -1]) {
            const b = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 2.6), this.bannerMaterial(banners, sd > 0 ? 2 : 0, true));
            b.position.set(sd * w, 2.3, f * (r + 0.04));
            b.rotation.y = f > 0 ? 0 : Math.PI;
            g.add(b);
          }
      }
      this.group.add(g);
    }
  }

  /** What holds a gate: sacks of sand on its feet, and ropes to pegs in the ground. */
  private footing(a: World['props'][number], w: number, shoulder: number, r: number, big: boolean) {
    const y = this.yard;
    y.frame(a.x, a.y, a.z, a.yaw);
    const sack = look(CLOTH, 0x4a4d4c, 0.95);
    const strap = look(CLOTH, 0xe8671a, 0.8);
    for (const sd of [1, -1]) {
      for (const [u, v, turn] of [[r + 0.18, 0, 0.1], [0.05, r + 0.2, 1.5], [0.05, -r - 0.2, 1.7], [r + 0.2, 0.34, 0.3]]) {
        const x = sd * (w + u);
        const s = big ? 1.25 : 1;
        y.pillow([x, y.ground(x, v) + 0.1 * s, v], 0.2 * s, 0.12 * s, 0.31 * s, turn, 0.6, sack, 10, 0.12);
        y.pillow([x, y.ground(x, v) + 0.1 * s, v], 0.206 * s, 0.126 * s, 0.05, turn, 0.6, strap, 10);
      }
      for (const v of [1, -1]) {
        const x = sd * (w + (big ? 2.2 : 1.7));
        const z = v * (big ? 3 : 2.3);
        // a shortcut may join right beside a gate
        if (y.room(x, z) < 1.8) continue;
        const g = y.ground(x, z);
        y.rod([sd * (w + r * 0.7), shoulder, v * r * 0.7], [x, g + 0.1, z], 0.014, 0.014, ROPE, 5);
        y.rod([x, g - 0.2, z], [x + sd * 0.08, g + 0.24, z + v * 0.08], 0.022, 0.016, STEEL, 5);
        // a rag on the rope, so that nobody runs into it
        const at = (t: number, dy: number) => [sd * (w + r * 0.7) + (x - sd * (w + r * 0.7)) * t, shoulder + (g + 0.1 - shoulder) * t - dy, v * r * 0.7 + (z - v * r * 0.7) * t] as const;
        y.cloth(at(0.52, 0), at(0.58, 0), at(0.57, 0.34), at(0.53, 0.34), strap);
      }
    }
  }

  /** straw bales, two high, where speed carries people off a bend */
  private bales() {
    if (this.w.def.biome === 'canyon') return;
    const y = this.yard;
    const straw = look(STRAW, 0xffffff, 0.95);
    this.w.pads.forEach((p, i) => {
      y.frame(p.x, 0, p.z, p.yaw);
      const one = (z: number, up: number) => {
        // it lies on the slope, or on the two below it
        const [a, b] = [y.ground(0, z + 0.45), y.ground(0, z - 0.45)];
        const turn = (this.rnd() - 0.5) * 0.12;
        const m = [(this.rnd() - 0.5) * 0.08, (a + b) / 2 + up, z] as const;
        const lean = (a - b) / 0.9;
        y.pillow(m, 0.25, 0.23, 0.51, turn, 0.17, straw, 12, 0.03, lean);
        for (const q of [-0.2, 0.2]) y.pillow([m[0], m[1] + q * lean, z + q], 0.256, 0.236, 0.007, turn, 0.17, look(PAINT, 0xb5552f, 0.9), 12, 0, lean);
      };
      one(0, 0.2);
      if (this.w.pads[i + 1]?.row === p.row) one(0.53, 0.64);
    });
  }

  private bannerMaterial(t: THREE.Texture, i: number, upright = false) {
    const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.62, side: THREE.DoubleSide });
    matte(m, T.float(0.3));
    const uv = T.uv();
    const q = upright ? T.vec2(uv.y, uv.x.oneMinus()) : uv;
    const row = T.float(i);
    m.colorNode = T.texture(t, T.vec2(q.x, q.y.oneMinus().mul(0.98).add(0.01).add(row).div(8))).rgb.mul(0.64);
    return m;
  }

  // ------------------------------------------------------------ sponsor fences
  private fences(t: THREE.Texture) {
    const L = this.w.lines[0];
    const list: { m: THREE.Matrix4; i: number }[] = [];
    const posts: THREE.Matrix4[] = [];
    type V = { x: number; y: number; z: number };
    // the panel is a plane facing the trail, sheared to follow the slope
    const panel = (a: V, b: V, side: number, row: number) => {
      const yaw = Math.atan2(b.x - a.x, b.z - a.z);
      const l = Math.hypot(b.x - a.x, b.z - a.z);
      const f = side > 0 ? -1 : 1;
      const cx = Math.sin(yaw) * -f;
      const cz = Math.cos(yaw) * -f;
      const m = new THREE.Matrix4().set(cx * l, 0, Math.cos(yaw) * -side, (a.x + b.x) / 2, (b.y - a.y) * -f, 0.82, 0, (a.y + b.y) / 2 + 0.52, cz * l, 0, Math.sin(yaw) * side, (a.z + b.z) / 2, 0, 0, 0, 1);
      list.push({ m, i: row });
      posts.push(new THREE.Matrix4().compose(P.set(a.x, a.y + 0.45, a.z), Qa.identity(), S.set(0.05, 1.15, 0.05)).clone());
    };
    const put = (from: number, to: number, side: number, gap: number) => {
      for (let s = from; s < to; s += 3.05) {
        const i = Math.round(s / DS);
        if (i >= L.n - 8) break;
        panel(this.along(s, side * (L.w[i] / 2 + gap)), this.along(s + 3, side * (L.w[Math.min(L.n - 1, i + 6)] / 2 + gap)), side, Math.floor(hash2(Math.floor(s / 12), side + 5, 3) * 8));
      }
    };
    const arena = this.w.lines[0].length;
    const end = this.w.finishS;
    put(2, 58, 1, 1.4);
    put(2, 58, -1, 1.4);
    put(end - 170, arena - 4, 1, 1.8);
    put(end - 170, arena - 4, -1, 1.8);
    for (const c of this.w.crowds)
      if (c.n > 11)
        for (let q = c.s0 - 1.5; q < c.s1 + 1; q += 3.05) {
          const m = this.along(q + 1.5, c.side * (L.w[Math.round(q / DS)] / 2 + c.room - 0.85));
          if (this.steep(m.x, m.z, 1.4) < 0.7) put(q, q + 0.1, c.side, c.room - 0.85);
        }
    // the run-out ends in a half circle of fence
    const last = L.n - 9;
    const r = L.w[last] / 2 + 1.8;
    const yaw = L.yaw[last];
    const turn = Math.max(4, Math.round((Math.PI * r) / 3.05));
    const arc = (k: number): V => {
      const a = (k / turn) * Math.PI;
      const x = L.x[last] + Math.cos(yaw) * Math.cos(a) * r + Math.sin(yaw) * Math.sin(a) * r;
      const z = L.z[last] - Math.sin(yaw) * Math.cos(a) * r + Math.cos(yaw) * Math.sin(a) * r;
      return { x, y: this.w.hf.h(x, z), z };
    };
    for (let k = 0; k < turn; k++) panel(arc(k), arc(k + 1), 1, Math.floor(k / 4) % 8);
    const geo = new THREE.PlaneGeometry(1, 1, 6, 1);
    geo.setAttribute('row', new THREE.InstancedBufferAttribute(new Float32Array(list.map((q) => q.i)), 1));
    const mat = new THREE.MeshStandardNodeMaterial({ roughness: 0.6, side: THREE.DoubleSide });
    // (printed cloth: at a flat angle a smooth board would throw the low sun straight into the lens)
    matte(mat, T.float(0.25));
    const uv = T.uv();
    const row = T.varying(T.attribute('row', 'float'));
    mat.colorNode = T.texture(t, T.vec2(uv.x, uv.y.oneMinus().mul(0.98).add(0.01).add(row.add(0.5).floor()).div(8))).rgb.mul(0.62);
    this.shiny(mat, 0.3);
    const m = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((q, i) => m.setMatrixAt(i, q.m));
    m.castShadow = m.receiveShadow = true;
    m.computeBoundingSphere();
    const pm = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardNodeMaterial({ color: 0x9a9a98, metalness: 0.7, roughness: 0.45 }), posts.length);
    posts.forEach((q, i) => pm.setMatrixAt(i, q));
    pm.castShadow = true;
    this.group.add(m, pm);
  }

  // ------------------------------------------------------------ people
  /** Ravens over the woods, eagles over rock and ice: a few of them in wide circles beside the course. One draw, flown by the card. */
  private birds(big: boolean) {
    const from: number[] = [];
    const how: number[] = [];
    let n = 0;
    for (let s = 90; s < this.w.finishS - 60; s += 260 + hash2(Math.floor(s), 3, 71) * 160) {
      const sd = hash2(Math.floor(s), 1, 72) < 0.5 ? 1 : -1;
      const c = this.along(s, sd * (34 + 40 * hash2(Math.floor(s), 2, 73)));
      const m = big ? 1 + Math.floor(hash2(Math.floor(s), 4, 74) * 2.4) : 3 + Math.floor(hash2(Math.floor(s), 4, 74) * 5);
      for (let i = 0; i < m; i++, n++) {
        const r = (k: number) => hash2(Math.floor(s) + i * 13, k, 75);
        from.push(c.x + (r(1) - 0.5) * 26, c.y + (big ? 26 : 17) + r(2) * 15, c.z + (r(3) - 0.5) * 26, (big ? 24 : 12) + r(4) * 16);
        how.push(r(5) * 6.283, (r(6) < 0.5 ? -1 : 1) * (big ? 0.2 : 0.38) * (0.8 + r(7) * 0.4), big ? 1.75 : 1, r(8) * 40);
      }
    }
    if (!n) return;
    const g = new THREE.InstancedBufferGeometry();
    // nose, tail, and two jointed wings, half a metre each
    const wing = (d: number) => [[0.04, 0.09], [0.04, -0.09], [0.3, 0.12], [0.3, 0.12], [0.04, -0.09], [0.3, -0.06], [0.3, 0.12], [0.3, -0.06], [0.62, -0.04]].flatMap(([x, z]) => [x * d, 0, z]);
    const body = [0, 0.02, 0.27, 0.05, 0, 0.05, -0.05, 0, 0.05, 0.05, 0, 0.05, 0.035, 0, -0.16, -0.05, 0, 0.05, -0.05, 0, 0.05, 0.035, 0, -0.16, -0.035, 0, -0.16, 0, 0, -0.14, 0.09, 0, -0.33, -0.09, 0, -0.33];
    g.setAttribute('position', new THREE.Float32BufferAttribute([...body, ...wing(1), ...wing(-1)], 3));
    g.computeVertexNormals();
    g.setAttribute('nest', new THREE.InstancedBufferAttribute(new Float32Array(from), 4));
    g.setAttribute('flight', new THREE.InstancedBufferAttribute(new Float32Array(how), 4));
    g.instanceCount = n;
    const m = new THREE.MeshStandardNodeMaterial({ color: big ? 0x2a2019 : 0x0f0f12, roughness: 0.8, side: THREE.DoubleSide });
    const a = T.attribute('nest', 'vec4');
    const h = T.attribute('flight', 'vec4');
    const fly = (t: N) => {
      const p = T.positionGeometry;
      const at = h.x.add(t.mul(h.y));
      const drift = T.vec3(T.sin(t.mul(0.05).add(h.w)).mul(14), T.sin(t.mul(0.13).add(h.w)).mul(2.5), T.cos(t.mul(0.04).add(h.w)).mul(14));
      // they glide most of the time and beat their wings in between
      const beat = T.smoothstep(-0.1, 0.6, T.sin(t.mul(big ? 0.35 : 0.8).add(h.w)));
      const flap = T.sin(t.mul(big ? 9 : 15).add(h.w)).mul(beat.mul(0.62)).add(0.16);
      const x = p.x.abs();
      const up = T.sin(flap).mul(x).add(T.sin(flap.mul(0.7)).mul(x.sub(0.3).max(0)).mul(-0.8));
      // leaning into the circle
      const s = h.y.sign();
      const q = T.vec3(p.x.mul(T.cos(flap.mul(0.6))), up.sub(p.x.mul(s).mul(0.38)), p.z).mul(h.z);
      const fw = T.vec3(T.cos(at).mul(s), 0, T.sin(at).mul(s).negate());
      const rt = T.vec3(fw.z, 0, fw.x.negate());
      return a.xyz.add(drift).add(T.vec3(T.sin(at).mul(a.w), 0, T.cos(at).mul(a.w))).add(rt.mul(q.x)).add(fw.mul(q.z)).add(T.vec3(0, q.y, 0));
    };
    m.positionNode = T.Fn((b: N) => {
      if (b.needsPreviousData?.()) T.positionPrevious.assign(fly(this.uTime.sub(T.deltaTime)));
      return fly(this.uTime);
    })();
    m.normalNode = T.cameraViewMatrix.transformDirection(T.vec3(0, 1, 0));
    const mesh = new THREE.Mesh(g, m);
    mesh.frustumCulled = false;
    mesh.name = 'birds';
    this.group.add(mesh);
  }

  /** Tall flags in the wind and the tents of the sponsors: what makes a piece of trail an event. */
  private arena(t: THREE.Texture) {
    const L = this.w.lines[0];
    const { hf } = this.w;
    const end = this.w.finishS;
    const flags: { x: number; y: number; z: number; h: number; row: number; yaw: number }[] = [];
    const free = (x: number, z: number, r: number) => {
      let ok = true;
      this.g.eachSolid(x, z, (o) => {
        if ((o.x - x) ** 2 + (o.z - z) ** 2 < (o.r + r) ** 2) ok = false;
      });
      return ok;
    };
    const flag = (s: number, side: number, off: number, h: number, row: number) => {
      const i = Math.round(s / DS);
      if (i < 0 || i >= L.n) return;
      const a = this.along(s, side * (L.w[i] / 2 + off));
      if (free(a.x, a.z, 0.4)) flags.push({ x: a.x, y: a.y, z: a.z, h, row, yaw: L.yaw[i] });
    };
    let k = 0;
    for (let s = 6; s < 58; s += 10.5) for (const sd of [1, -1]) flag(s, sd, 1.95, 3.5, k++ % 8);
    for (let s = end - 160; s < L.length - 6; s += 13) for (const sd of [1, -1]) flag(s, sd, 2.35, 3.9, k++ % 8);
    // a pair at the lip of everything really big, so that you see from far away where it goes over the edge
    for (const q of L.shapes) if (q.k === 'gap' || ((q.k === 'table' || q.k === 'kick') && q.h > 1.7)) for (const sd of [1, -1]) flag(q.s0 + q.up - 1, sd, 0.95, 3.1, 2 * (Math.floor(q.s0) % 4));

    for (const c of this.w.crowds) if (c.n > 11) for (const s of [c.s0 - 2.5, c.s1 + 2.5]) flag(s, c.side, c.room - 0.4, 3.9, k++ % 8);

    const cloth = new THREE.PlaneGeometry(1, 1, 4, 12).translate(0.5, 0.5, 0);
    const pos = cloth.attributes.position;
    // a blade: full width below, drawn in along a bow at the top
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      const bow = Math.pow(Math.max(0, (y - 0.7) / 0.3), 2);
      pos.setX(i, pos.getX(i) * (1 - bow * 0.62) + bow * 0.1);
    }
    cloth.setAttribute('row', new THREE.InstancedBufferAttribute(new Float32Array(flags.flatMap((q) => [q.row, q.yaw])), 2));
    cloth.setAttribute('at', new THREE.InstancedBufferAttribute(new Float32Array(flags.flatMap((q) => [q.x, q.y, q.z, q.h])), 4));
    const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.7, side: THREE.DoubleSide });
    matte(m, T.float(0.5));
    const at = T.attribute('at', 'vec4');
    const about = T.attribute('row', 'vec2');
    const row = T.varying(about.x);
    const vN = T.varyingProperty('vec3', 'flagN');
    const place = (time: N) => {
      const p = T.positionGeometry;
      const id = at.x.add(at.z).mul(1.7);
      // it blows across the course, or nobody could read them; it turns a little, and the cloth streams away from the pole and flutters more the further out
      const dir = T.sin(time.mul(0.5).add(id.mul(0.02))).mul(0.35).add(T.sin(time.mul(1.7).add(id)).mul(0.12)).add(about.y).add(1.35);
      const beat = time.mul(8.5).sub(p.x.mul(5.5)).add(p.y.mul(3.2)).add(id);
      const wave = T.sin(beat).mul(0.085).add(T.sin(beat.mul(0.53).add(1.3)).mul(0.07)).mul(p.x);
      const f = T.vec3(T.sin(dir), 0, T.cos(dir));
      const n = T.vec3(f.z, 0, f.x.negate());
      vN.assign(n.sub(f.mul(T.cos(beat).mul(0.42).mul(p.x))).normalize());
      const w = at.w.mul(0.235);
      return at.xyz.add(f.mul(p.x.mul(w))).add(n.mul(wave.mul(w).mul(1.5))).add(T.vec3(0, p.y.mul(at.w.mul(0.84)).add(at.w.mul(0.17)).sub(p.x.mul(0.05)), 0));
    };
    m.positionNode = T.Fn((b: N) => {
      if (b.needsPreviousData?.()) T.positionPrevious.assign(place(this.uTime.sub(T.deltaTime)));
      return place(this.uTime);
    })();
    const uv = T.uv();
    // the lettering climbs up the blade and can be read from both sides
    const across = T.select(T.frontFacing, uv.x, uv.x.oneMinus());
    m.colorNode = T.texture(t, T.vec2(uv.y.mul(0.96).add(0.02), across.mul(0.96).add(0.02).add(row.add(0.5).floor()).div(8))).rgb.mul(0.82);
    m.normalNode = T.cameraViewMatrix.transformDirection(vN.normalize().mul(T.select(T.frontFacing, 1, -1)));
    this.shiny(m, 0.3);
    const inst = new THREE.InstancedBufferGeometry();
    inst.setIndex(cloth.index);
    for (const q of Object.keys(cloth.attributes)) inst.setAttribute(q, cloth.attributes[q]);
    inst.instanceCount = flags.length;
    const mesh = new THREE.Mesh(inst, m);
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    mesh.name = 'flags';
    // the pole: straight, then bent over by the cloth
    const poles = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.3, 0.5, 1, 6).translate(0, 0.5, 0), new THREE.MeshStandardNodeMaterial({ color: 0x2a2a2c, roughness: 0.5, metalness: 0.4 }), flags.length);
    flags.forEach((q, i) => poles.setMatrixAt(i, M.compose(P.set(q.x, q.y - 0.2, q.z), Qa.identity(), S.set(0.045, q.h * 1.0 + 0.2, 0.045))));
    poles.castShadow = true;
    poles.computeBoundingSphere();
    this.group.add(mesh, poles);

    // ---- tents
    const roofs: { m: THREE.Matrix4; c: number }[] = [];
    const legs: THREE.Matrix4[] = [];
    const COLOURS = [0xe8431a, 0x0d5a2c, 0xd9d4c6, 0x10204a, 0xd8e01a, 0x161616];
    const tent = (s: number, side: number, off: number, c: number) => {
      const i = Math.round(s / DS);
      if (i < 0 || i >= L.n) return;
      const a = this.along(s, side * (L.w[i] / 2 + off));
      if (!free(a.x, a.z, 2.6)) return;
      const yaw = L.yaw[i] + (hash2(i, side, 7) - 0.5) * 0.3;
      const corner = [[-1.5, -1.5], [1.5, -1.5], [1.5, 1.5], [-1.5, 1.5]].map(([u, v]) => {
        const x = a.x + Math.cos(yaw) * u + Math.sin(yaw) * v;
        const z = a.z - Math.sin(yaw) * u + Math.cos(yaw) * v;
        return { x, z, y: hf.h(x, z) };
      });
      const lo = Math.min(...corner.map((q) => q.y));
      const hi = Math.max(...corner.map((q) => q.y));
      if (hi - lo > 1.5) return;
      const top = hi + 2.05;
      roofs.push({ m: new THREE.Matrix4().compose(P.set(a.x, top, a.z), Qa.setFromEuler(E.set(0, yaw, 0)), S.set(1, 1, 1)).clone(), c });
      for (const q of corner) legs.push(new THREE.Matrix4().compose(P.set(q.x, (q.y - 0.1 + top) / 2, q.z), Qa.identity(), S.set(0.055, top - q.y + 0.1, 0.055)).clone());
    };
    let c = 0;
    for (let s = end - 120; s < end + 80; s += 11 + hash2(Math.floor(s), 1, 9) * 9) for (const sd of [1, -1]) if (hash2(Math.floor(s), sd, 4) < 0.72) tent(s, sd, 9.5 + hash2(Math.floor(s), sd, 5) * 4, c++ % COLOURS.length);
    for (const s of [14, 34]) for (const sd of [1, -1]) tent(s, sd, 8.5, c++ % COLOURS.length);
    for (const q of this.w.crowds) if (q.n > 11) for (const s of [q.s0 + 1, (q.s0 + q.s1) / 2, q.s1 - 1]) tent(s, q.side, q.room + 6.6 + (s % 1), c++ % COLOURS.length);
    if (roofs.length) {
      const e = 1.56;
      const g = new THREE.BufferGeometry();
      const P0: number[] = [];
      const tri = (...v: number[][]) => v.forEach((q) => P0.push(...q));
      const cs = [[-e, 0, -e], [e, 0, -e], [e, 0, e], [-e, 0, e]];
      cs.forEach((a, i) => {
        const b = cs[(i + 1) % 4];
        // the roof sags a little between apex and corner
        const am = [a[0] * 0.5, 0.42, a[2] * 0.5];
        const bm = [b[0] * 0.5, 0.42, b[2] * 0.5];
        const ap = [0, 1.05, 0];
        tri(b, a, am, b, am, bm, bm, am, ap);
        const al = [a[0], -0.3, a[2]];
        const bl = [b[0], -0.3, b[2]];
        tri(a, b, bl, a, bl, al);
      });
      g.setAttribute('position', new THREE.Float32BufferAttribute(P0, 3));
      g.computeVertexNormals();
      const tm = new THREE.MeshStandardNodeMaterial({ roughness: 0.75, side: THREE.DoubleSide });
      matte(tm, T.float(0.6));
      // light comes through the cloth
      tm.emissiveNode = T.select(T.frontFacing, T.float(0), T.float(0.22)).mul(T.materialColor ?? T.vec3(1));
      // at night somebody has a light on inside
      if (this.lamps) tm.emissiveNode = T.select(T.frontFacing, T.float(0.16), T.float(0.9)).mul(T.diffuseColor.rgb.add(0.02)).mul(rgb(0xffb468));
      const im = new THREE.InstancedMesh(g, tm, roofs.length);
      roofs.forEach((q, i) => {
        im.setMatrixAt(i, q.m);
        im.setColorAt(i, new THREE.Color(COLOURS[q.c]));
      });
      im.castShadow = im.receiveShadow = true;
      im.computeBoundingSphere();
      im.name = 'tents';
      const lm = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardNodeMaterial({ color: 0xb9babd, roughness: 0.4, metalness: 0.7 }), legs.length);
      legs.forEach((q, i) => lm.setMatrixAt(i, q));
      lm.castShadow = true;
      lm.computeBoundingSphere();
      this.group.add(im, lm);
    }
  }

  private readonly deck: number[] = [];
  /** the next face: everybody has had a turn before anybody comes again, so that no twins stand side by side */
  private face() {
    if (!this.deck.length) {
      for (let i = 0; i < FANS; i++) this.deck.splice(Math.floor(this.rnd() * (i + 1)), 0, i);
    }
    return this.deck.pop()!;
  }
  private fans(t: THREE.Texture) {
    const L = this.w.lines[0];
    const spots: { x: number; y: number; z: number; who: number; r: number; h: number }[] = [];
    const add = (s: number, side: number, off: number) => {
      const i = Math.round(s / DS);
      if (i < 0 || i >= L.n) return;
      const a = this.along(s, side * (L.w[i] / 2 + off));
      const k = Math.round(a.z - this.w.hf.z0) * this.w.nx1 + Math.round(a.x - this.w.hf.x0);
      if (this.w.edge[k] > 100 || this.steep(a.x, a.z, 0.5) > 0.75) return;
      let clear = true;
      this.g.eachSolid(a.x, a.z, (o) => {
        if ((o.x - a.x) ** 2 + (o.z - a.z) ** 2 < (o.r + 0.5) ** 2) clear = false;
      });
      if (clear) spots.push({ x: a.x, y: a.y, z: a.z, who: this.face(), r: this.rnd(), h: 1.62 + this.rnd() * 0.26 });
    };
    const end = this.w.finishS;
    for (let s = end - 165; s < Math.min(L.length - 14, end + 60); s += 0.95) for (const sd of [1, -1]) for (let row = 0; row < 3; row++) if (this.rnd() < 0.62 - row * 0.12) add(s + this.rnd(), sd, 2.7 + row * 1.15 + this.rnd() * 0.5);
    for (let s = 0; s < 56; s += 1.3) for (const sd of [1, -1]) if (this.rnd() < 0.6) add(s, sd, 2.2 + this.rnd() * 1.6);
    // small groups at the jumps and corners worth watching
    for (const q of L.shapes) if (q.k === 'table' || q.k === 'gap' || q.k === 'kick') {
      const n = 3 + Math.floor(this.rnd() * 6);
      const sd = this.rnd() < 0.5 ? 1 : -1;
      if (this.w.crowds.some((c) => c.n > 11 && c.s0 < q.s0 + q.up + 12 && c.s1 > q.s0)) continue;
      for (let i = 0; i < n; i++) add(q.s0 + q.up + this.rnd() * 9 - 2, sd, 1.8 + this.rnd() * 2);
    }
    // the corners full of people, and two or three in between
    for (const c of this.w.crowds) {
      const from = spots.length;
      if (c.stand) this.stand(c.s0 + 2, c.s1 - 2, c.side, c.room + 2.2, (x, y, z) => this.rnd() < 0.78 && spots.push({ x, y: y + 0.05, z, who: this.face(), r: this.rnd(), h: 1.6 + this.rnd() * 0.24 }));
      const n = from + c.n + (c.stand ? 6 : 0);
      const rows = c.stand ? 1.6 : c.n > 11 ? 3.6 : 1.5;
      for (let k = 0; k < c.n * 8 && spots.length < n; k++) {
        const was = spots.length;
        // the front fills up first
        add(c.s0 + this.rnd() * (c.s1 - c.s0), c.side, c.room + this.rnd() ** 1.5 * rows);
        const q = spots[was];
        if (q && spots.slice(from, was).some((o) => (o.x - q.x) ** 2 + (o.z - q.z) ** 2 < 0.3)) spots.pop();
      }
    }
    // a marshal with a flag at every gate
    this.w.checkpoints.forEach((s, i) => {
      const was = spots.length;
      for (const sd of i % 2 ? [1, -1] : [-1, 1]) if (spots.length === was) add(s - 3, sd, 2.7);
      if (spots.length > was) Object.assign(spots[was], { who: 6, r: 0.62 });
    });
    const n = spots.length;
    this.people.push(...spots);
    const geo = new THREE.InstancedBufferGeometry();
    const plane = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
    geo.setIndex(plane.index);
    geo.setAttribute('position', plane.attributes.position);
    geo.setAttribute('normal', plane.attributes.normal);
    geo.setAttribute('uv', plane.attributes.uv);
    const a = new Float32Array(n * 4);
    const b = new Float32Array(n * 4);
    spots.forEach((q, i) => {
      a.set([q.x, q.y - 0.05, q.z, q.h], i * 4);
      b.set([q.who, q.r, q.r > 0.5 ? 1 : 0, 0], i * 4);
    });
    geo.setAttribute('spot', new THREE.InstancedBufferAttribute(a, 4));
    geo.setAttribute('who', new THREE.InstancedBufferAttribute(b, 4));
    geo.instanceCount = n;
    const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.9, side: THREE.DoubleSide, alphaTest: 0.45 });
    const spot = T.attribute('spot', 'vec4');
    const who = T.attribute('who', 'vec4');
    const vN = T.varyingProperty('vec3', 'fanN');
    m.positionNode = T.Fn((builder: N) => {
      const to = T.cameraPosition.sub(spot.xyz).toVar();
      const l = to.xz.length().max(0.01);
      const f = T.vec3(to.x.div(l), 0, to.z.div(l)).toVar();
      const r = T.vec3(f.z, 0, f.x.negate()).toVar();
      // round shoulders catch the sky even with the sun behind them
      vN.assign(f.mul(0.7).add(T.vec3(0, 0.75, 0)).normalize());
      const p = T.positionGeometry;
      const at = (t2: N) => {
        // excited people bounce, more so when somebody comes past
        const hop = T.sin(t2.mul(who.y.mul(3).add(7)).add(who.y.mul(40))).max(0).mul(0.09).mul(who.z);
        const sway = T.sin(t2.mul(who.y.mul(2).add(2)).add(who.y.mul(17))).mul(0.045).mul(p.y);
        return spot.xyz.add(r.mul(p.x.mul(spot.w.mul(1.08)).mul(0.667).add(sway))).add(T.vec3(0, p.y.mul(spot.w).mul(1.08).add(hop), 0));
      };
      if (builder.needsPreviousData?.()) T.positionPrevious.assign(at(this.uTime.sub(T.deltaTime)));
      return at(this.uTime);
    })();
    const uv = T.uv();
    const id = T.varying(who.x.add(0.5).floor());
    const flip = T.varying(T.step(0.5, who.y.mul(7.3).fract()));
    const ux = T.mix(uv.x, uv.x.oneMinus(), flip);
    const c = T.texture(t, T.vec2(ux.add(id.mod(6)).div(6), uv.y.oneMinus().add(id.div(6).floor()).div(2)));
    // not everybody owns the same jacket
    const shift = T.varying(who.y.mul(13.7).fract());
    const hue = T.mix(T.mix(c.rgb, c.gbr, T.step(0.55, shift).mul(0.55)), c.brg, T.step(0.8, shift).mul(0.5));
    const skin = c.r.greaterThan(c.g.mul(1.12)).and(c.g.greaterThan(c.b.mul(1.05))).and(uv.y.greaterThan(0.78));
    m.colorNode = T.vec4(T.select(skin, c.rgb, hue).mul(0.92), c.a);
    m.normalNode = T.cameraViewMatrix.transformDirection(vN.normalize());
    const mesh = new THREE.Mesh(geo, m);
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    m.shadowSide = THREE.DoubleSide;
    this.group.add(mesh);
  }

  /** A scaffold with three rows of planks, in pieces that step down with the hill. Calls `place` for everybody who fits on it. */
  private stand(from: number, to: number, side: number, off: number, place: (x: number, y: number, z: number) => void) {
    const L = this.w.lines[0];
    const y = this.yard;
    const long = 2.7;
    const n = Math.floor((to - from) / long);
    for (let k = 0; k < n; k++) {
      const s = from + (k + 0.5) * long;
      const i = Math.round(s / DS);
      const a = this.along(s, side * (L.w[i] / 2 + off + 1.25));
      let hi = -1e9;
      y.frame(a.x, 0, a.z, L.yaw[i] - (side * Math.PI) / 2);
      for (const u of [-1.3, 0, 1.3]) for (const v of [-1.25, 0, 1.25]) hi = Math.max(hi, y.ground(u, v));
      if (this.steep(a.x, a.z, 1.4) > 0.7) continue;
      y.frame(a.x, hi, a.z, L.yaw[i] - (side * Math.PI) / 2);
      const tube = STEEL;
      for (const u of [-1.3, 1.3]) {
        for (const [v, h] of [[1.2, 0.5], [0.4, 1.0], [-0.4, 1.5], [-1.2, 2.7]]) y.rod([u, y.ground(u, v) - 0.1, v], [u, h, v], 0.03, 0.03, tube, 6);
        y.rod([u, 0.15, 1.2], [u, 1.5, -1.2], 0.025, 0.025, tube, 5);
        y.rod([u, 1.0, -1.2], [u, 0.1, 0.4], 0.025, 0.025, tube, 5);
      }
      y.rod([-1.3, 0.1, -1.22], [1.3, 1.5, -1.22], 0.025, 0.025, tube, 5);
      for (const h of [2.15, 2.65]) y.rod([-1.35, h, -1.2], [1.35, h, -1.2], 0.025, 0.025, tube, 5);
      for (let r = 0; r < 3; r++) {
        const h = 0.5 + r * 0.5;
        const v = 0.8 - r * 0.8;
        for (const w of [-0.19, 0.19]) y.box(0, h, v + w, long - 0.04, 0.05, 0.34, GREY);
        for (let q = 0; q < 4; q++) {
          const p = y.world([(q - 1.5) * 0.64 + (this.rnd() - 0.5) * 0.24, h, v + (this.rnd() - 0.5) * 0.12]);
          place(...p);
        }
      }
      // sponsors look down on it from the back
      y.board([0, 3.05, -1.24], 2.62, 0.66, (Math.floor(s) + (k >> 1)) % 8, false, true);
      y.rod([-1.3, 2.7, -1.2], [-1.3, 3.4, -1.2], 0.03, 0.03, tube, 6);
      y.rod([1.3, 2.7, -1.2], [1.3, 3.4, -1.2], 0.03, 0.03, tube, 6);
    }
  }

  // ------------------------------------------------------------ course tape on the outside of open corners
  private tape() {
    const L = this.w.lines[0];
    const pts: { x: number; y: number; z: number }[][] = [];
    for (const sd of [1, -1]) {
      let run: { x: number; y: number; z: number }[] = [];
      for (let i = 130; i < L.n - 200; i += 7) {
        const s = i * DS;
        const open = L.zone[i] === 0 || L.zone[i] === 3 || L.zone[i] === 6;
        const out = Math.abs(L.curv[i]) > 0.007 && Math.sign(L.curv[i]) === -sd;
        const near = s > this.w.finishS - 175;
        if ((out || (open && hash2(Math.floor(i / 70), sd + 9, 5) < 0.4)) && !near && L.edgeL[i] === 0 && L.edgeR[i] === 0) run.push(this.along(s, sd * (L.w[i] / 2 + 1.5 + (out ? Math.min(2, Math.abs(L.curv[i]) * 40) : 0))));
        else {
          if (run.length > 3) pts.push(run);
          run = [];
        }
      }
      if (run.length > 3) pts.push(run);
    }
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    const poles: THREE.Matrix4[] = [];
    for (const r of pts) {
      let u = 0;
      r.forEach((p, i) => {
        poles.push(new THREE.Matrix4().compose(P.set(p.x, p.y + 0.48, p.z), Qa.setFromEuler(E.set((this.rnd() - 0.5) * 0.12, 0, (this.rnd() - 0.5) * 0.12)), S.set(0.035, 1.25, 0.035)).clone());
        if (i === r.length - 1) return;
        const q = r[i + 1];
        const d = Math.hypot(q.x - p.x, q.z - p.z);
        for (let k = 0; k <= 4; k++) {
          const f = k / 4;
          const sag = -0.09 * 4 * f * (1 - f);
          const x = lerp(p.x, q.x, f);
          const y = lerp(p.y, q.y, f) + 0.98 + sag;
          const z = lerp(p.z, q.z, f);
          const b = pos.length / 3;
          pos.push(x, y, z, x, y - 0.075, z);
          uv.push(u + d * f, 0, u + d * f, 1);
          if (k < 4) idx.push(b, b + 1, b + 2, b + 2, b + 1, b + 3);
        }
        u += d;
      });
    }
    if (!pos.length) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.5, side: THREE.DoubleSide });
    m.colorNode = T.mix(rgb(0xf1eee6), rgb(0xe03a14), T.step(0.5, T.uv().x.mul(2.2).add(T.uv().y.mul(0.22)).fract()));
    this.shiny(m, 0.9);
    const wave = (t: N) => T.vec3(0, T.sin(t.mul(9).add(T.positionGeometry.x.mul(3)).add(T.positionGeometry.z.mul(2.3))).mul(0.014), T.sin(t.mul(7).add(T.positionGeometry.x.mul(2.1))).mul(0.012));
    m.positionNode = T.Fn((b: N) => {
      if (b.needsPreviousData?.()) T.positionPrevious.assign(T.positionGeometry.add(wave(this.uTime.sub(T.deltaTime))));
      return T.positionGeometry.add(wave(this.uTime));
    })();
    const mesh = new THREE.Mesh(g, m);
    mesh.receiveShadow = true;
    const post = new THREE.MeshStandardNodeMaterial({ color: 0xd8d4c8, roughness: 0.6 });
    this.shiny(post);
    const pm = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.5, 0.5, 1, 6), post, poles.length);
    poles.forEach((q, i) => pm.setMatrixAt(i, q));
    pm.castShadow = true;
    this.group.add(mesh, pm);
  }

  // ------------------------------------------------------------ pickups
  /** 1 while it can be taken, 0 while it is gone; one number per pickup, in one mesh with all the others */
  private readonly uThere: { array: number[] } & N = T.uniformArray(Array(64).fill(1), 'float');
  private pools: THREE.InstancedMesh | null = null;
  private tokens() {
    const n = { x: 0, y: 1, z: 0 };
    const shapes = new Map<PickupKind, THREE.BufferGeometry>();
    const all: THREE.BufferGeometry[] = [];
    this.pools = new THREE.InstancedMesh(new THREE.CircleGeometry(0.85, 28).rotateX(-Math.PI / 2), pool(this.w.pickups.map((p) => PICKUP_COLOURS[p.kind])), this.w.pickups.length);
    this.w.pickups.forEach((p, i) => {
      // planks lie higher than the ground they cross
      const y = this.g.height(p.x, p.z, p.y + 9);
      // it looks up the trail, towards whoever comes down
      let yaw = 0;
      let best = 1e9;
      for (const L of this.w.lines)
        for (let j = 0; j < L.n; j += 2) {
          const d = (L.x[j] - p.x) ** 2 + (L.z[j] - p.z) ** 2;
          if (d >= best) continue;
          best = d;
          // where riders see it from
          const k = Math.max(0, j - 34);
          yaw = Math.atan2(p.x - L.x[k], p.z - L.z[k]);
        }
      let g = shapes.get(p.kind);
      if (!g) shapes.set(p.kind, (g = badge(p.kind)));
      const one = g.clone();
      const v = one.attributes.position.count;
      const hub = new Float32Array(v * 4);
      for (let k = 0; k < v; k++) hub.set([p.x, y + 1.05, p.z, yaw + Math.PI], k * 4);
      one.setAttribute('hub', new THREE.BufferAttribute(hub, 4));
      one.setAttribute('which', new THREE.BufferAttribute(new Float32Array(v).fill(i), 1));
      all.push(one);
      this.w.hf.normal(p.x, p.z, n, 0.8);
      this.pools!.setMatrixAt(i, M.compose(P.set(p.x + n.x * 0.05, y + 0.05, p.z + n.z * 0.05), y > p.y + 0.2 ? Qa.identity() : Qa.setFromUnitVectors(S.set(0, 1, 0), new THREE.Vector3(n.x, n.y, n.z)), S.set(1, 1, 1)));
    });
    if (!all.length) return;
    const mat = enamel(this.uTime, this.uThere);
    if (this.lamps) mat.emissiveNode = (mat.emissiveNode as N).mul(1.7);
    this.shiny(mat, 0.12);
    const m = new THREE.Mesh(mergeGeometries(all)!, mat);
    m.castShadow = m.receiveShadow = true;
    m.frustumCulled = false;
    m.layers = new NearShadow();
    m.name = 'pickups';
    this.pools.frustumCulled = false;
    this.pools.renderOrder = 3;
    this.group.add(m, this.pools);
  }

  // ------------------------------------------------------------ running water
  private creeks(sky: Sky) {
    for (const c of this.w.creeks) {
      const pos: number[] = [];
      const uv: number[] = [];
      const idx: number[] = [];
      let u = 0;
      c.pts.forEach((p, i) => {
        const a = c.pts[Math.max(0, i - 1)];
        const b = c.pts[Math.min(c.pts.length - 1, i + 1)];
        const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
        const nx = (b.z - a.z) / l;
        const nz = -(b.x - a.x) / l;
        const w = c.hw + 1.1;
        for (const s of [-1, 0, 1]) {
          pos.push(p.x + nx * w * s, p.y - 0.08, p.z + nz * w * s);
          uv.push(u, s);
        }
        if (i < c.pts.length - 1) {
          const k = i * 3;
          idx.push(k, k + 1, k + 3, k + 3, k + 1, k + 4, k + 1, k + 2, k + 4, k + 4, k + 2, k + 5);
          u += Math.hypot(c.pts[i + 1].x - p.x, c.pts[i + 1].z - p.z);
        }
      });
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(idx);
      g.computeVertexNormals();
      const m = new THREE.MeshPhysicalNodeMaterial({ roughness: 0.06, metalness: 0, transparent: true, depthWrite: false, side: THREE.DoubleSide });
      const q = T.uv();
      const t = this.uTime;
      const flow = (sc: number, sp: number) => T.mx_noise_float(T.vec3(q.x.mul(sc).sub(t.mul(sp)), q.y.mul(sc * 3), t.mul(0.35)));
      const h = flow(0.9, 1.5).mul(0.6).add(flow(2.3, 3.1).mul(0.35)).add(flow(5.1, 5.2).mul(0.2)).toVar();
      const foam = T.smoothstep(0.42, 0.8, h.add(q.y.abs().pow(3).mul(0.35))).toVar();
      m.colorNode = T.mix(rgb(0x1d2a22), rgb(0xdfe8e6), foam.mul(0.75));
      m.opacityNode = T.mix(T.float(0.62), T.float(0.95), foam).mul(falloff(0.82, 1, q.y.abs()));
      m.roughnessNode = T.mix(T.float(0.05), T.float(0.6), foam);
      m.normalNode = T.bumpMap(h.mul(0.05));
      const mesh = new THREE.Mesh(g, m);
      mesh.receiveShadow = true;
      mesh.renderOrder = 2;
      this.group.add(mesh);
      void sky;
    }
  }

  /** hidden = seconds until each pickup is back */
  update(time: number, hidden: number[]) {
    this.uTime.value = time;
    this.w.pickups.forEach((_, i) => {
      const was = this.uThere.array[i];
      const now = was + (((hidden[i] ?? 0) > 0 ? 0 : 1) - was) * 0.2;
      if (Math.abs(was - now) < 0.0005) return;
      this.uThere.array[i] = now;
      if (!this.pools) return;
      this.pools.getMatrixAt(i, M);
      M.decompose(P, Qa, S);
      this.pools.setMatrixAt(i, M.compose(P, Qa, S.setScalar(Math.max(0.001, now))));
      this.pools.instanceMatrix.needsUpdate = true;
    });
    void this.uCheer;
    for (const q of this.wheels) q.o.rotation[q.about] = time * q.speed;
  }
}

/** painted for one mountain only, thrown away with it */
const SIGNS: THREE.Texture[] = [];
export function dropSigns() {
  for (const t of SIGNS.splice(0)) t.dispose();
}

function sign(text: string, bg: string, fg: string) {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = bg;
  g.fillRect(0, 0, 1024, 128);
  g.fillStyle = fg;
  g.font = 'italic 900 104px "Barlow Condensed","Avenir Next Condensed","Arial Narrow",Impact,sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, 512, 70, 980);
  const t = new THREE.CanvasTexture(c);
  SIGNS.push(t);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Hand-painted boards: up to eight lines of text on weathered wood, one below the other. */
function painted(texts: string[]) {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 1024;
  const g = c.getContext('2d')!;
  const paint = [['#e9dcc0', '#7a2a1c'], ['#3c2a1c', '#e6d3a8'], ['#d8c8a2', '#22384a'], ['#5a2418', '#efe0bd']];
  texts.slice(0, 8).forEach((t, i) => {
    const [bg, fg] = paint[i % paint.length];
    g.fillStyle = bg;
    g.fillRect(0, i * 128, 1024, 128);
    // boards, and paint that has worn off along them
    for (let k = 0; k < 90; k++) {
      g.fillStyle = `rgba(${k % 2 ? '60,42,28' : '255,246,224'},${0.03 + 0.07 * hash2(k, i, 5)})`;
      g.fillRect(hash2(k, i, 1) * 1024, i * 128 + hash2(k, i, 2) * 128, 60 + hash2(k, i, 3) * 420, 1 + hash2(k, i, 4) * 3);
    }
    g.fillStyle = fg;
    g.font = '900 92px "Rockwell","Roboto Slab","American Typewriter",Georgia,serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(t, 512, i * 128 + 68, 940);
    g.strokeStyle = fg;
    g.lineWidth = 5;
    g.strokeRect(9, i * 128 + 9, 1006, 110);
    g.fillStyle = 'rgba(40,28,18,0.5)';
    for (const y of [42, 85]) g.fillRect(0, i * 128 + y, 1024, 2);
  });
  const t = new THREE.CanvasTexture(c);
  SIGNS.push(t);
  t.colorSpace = THREE.SRGBColorSpace;
  t.flipY = false;
  t.anisotropy = 8;
  return t;
}

const FIELD: Record<PickupKind, number> = { energy: 0xe3b400, rush: 0xe2590f, upgrade: 0xc41a1a, mount: 0x1583c9, points: 0x1d6b45 };
/** The outline tells the kinds apart as well as the colour: round, chevron-cut, shield, cog, star. */
function outline(kind: PickupKind, r: number): THREE.Shape {
  const n = 50;
  const p: THREE.Vector2[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + Math.PI / 2;
    let q = r;
    if (kind === 'rush') q *= 1.06 / Math.max(...[0, 1, 2, 3, 4, 5].map((k) => Math.cos(a - Math.PI / 2 - (k * Math.PI) / 3))) ** 0.8;
    else if (kind === 'mount') q *= 1.02 + 0.075 * Math.tanh(3.2 * Math.cos(a * 9));
    else if (kind === 'points') q *= 1.02 + 0.13 * Math.cos((a - Math.PI / 2) * 5);
    let x = Math.cos(a) * q;
    let y = Math.sin(a) * q;
    if (kind === 'upgrade') {
      // a shield: flat on top, pointed below
      y = y > 0 ? Math.min(y * 1.25, r * 0.86) : y * 1.12;
      x = Math.sign(x) * Math.min(Math.abs(x) * 1.12, r * 0.92) * (y < 0 ? Math.sqrt(Math.max(0, 1 - (y / (r * 1.13)) ** 2)) : 1);
    }
    p.push(new THREE.Vector2(x, y));
  }
  return new THREE.Shape(p);
}
/** A badge of pressed metal, enamel in its fields and the sign raised on both faces. The colour of a vertex is its glaze, its alpha says metal (0) or enamel (1). */
function badge(kind: PickupKind): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const add = (g: THREE.BufferGeometry, hex: number, glaze: number) => {
    const q = g.index ? g.toNonIndexed() : g;
    const c = new THREE.Color(hex);
    const a = new Float32Array(q.attributes.position.count * 4);
    for (let i = 0; i < q.attributes.position.count; i++) a.set([c.r, c.g, c.b, glaze], i * 4);
    q.setAttribute('glaze', new THREE.BufferAttribute(a, 4));
    q.deleteAttribute('uv');
    parts.push(q);
  };
  const solid = (s: THREE.Shape | THREE.Shape[], deep: number, bevel: number) => new THREE.ExtrudeGeometry(s, { depth: deep, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: bevel > 0.012 ? 2 : 1 }).translate(0, 0, -deep / 2);
  const steel = kind === 'points' ? 0xe0b04a : 0xd5d8da;
  const rim = outline(kind, 0.5);
  rim.holes.push(new THREE.Path(outline(kind, 0.43).getPoints().reverse()));
  add(solid(rim, 0.07, 0.016), steel, 0);
  add(solid(outline(kind, 0.44), 0.045, 0), FIELD[kind], 1);
  const poly = (p: [number, number][]) => new THREE.Shape(p.map(([x, y]) => new THREE.Vector2(x, y)));
  const ink = kind === 'energy' ? 0x17130a : kind === 'points' ? 0xffd45a : 0xfff6e4;
  const signs: THREE.Shape[] =
    kind === 'energy' ? [poly([[0.09, 0.34], [-0.21, -0.05], [-0.03, -0.05], [-0.09, -0.34], [0.21, 0.07], [0.03, 0.07]])]
    : kind === 'rush' ? [0.06, -0.2].map((y) => poly([[-0.26, y], [0, y + 0.24], [0.26, y], [0.26, y - 0.12], [0, y + 0.11], [-0.26, y - 0.12]]))
    : kind === 'upgrade' ? [poly([[0, 0.3], [0.26, 0.02], [0.11, 0.02], [0.11, -0.28], [-0.11, -0.28], [-0.11, 0.02], [-0.26, 0.02]])]
    : kind === 'mount' ? [poly([[-0.09, 0.29], [0.09, 0.29], [0.09, 0.09], [0.29, 0.09], [0.29, -0.09], [0.09, -0.09], [0.09, -0.29], [-0.09, -0.29], [-0.09, -0.09], [-0.29, -0.09], [-0.29, 0.09], [-0.09, 0.09]])]
    : [poly(Array.from({ length: 10 }, (_, i): [number, number] => [Math.cos((i / 10) * Math.PI * 2 + Math.PI / 2) * (i % 2 ? 0.13 : 0.31), Math.sin((i / 10) * Math.PI * 2 + Math.PI / 2) * (i % 2 ? 0.13 : 0.31)]))];
  add(solid(signs, 0.066, 0.01), ink, 1);
  // the ring it hangs by
  add(new THREE.TorusGeometry(0.055, 0.016, 6, 12).translate(0, kind === 'upgrade' ? 0.51 : 0.57, 0), steel, 0);
  return mergeGeometries(parts)!;
}
/** A faint pool of its colour on the ground says from afar where a badge hangs. */
function pool(colours: number[]): THREE.MeshBasicNodeMaterial {
  const glow = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  const hues = T.uniformArray(colours.length ? colours.map((c) => new THREE.Color(c)) : [new THREE.Color()], 'color');
  glow.colorNode = T.varying(hues.element(T.instanceIndex));
  glow.opacityNode = falloff(0.1, 1, T.uv().sub(0.5).length().mul(2)).mul(0.17);
  return glow;
}
/** All badges of a course hang in one mesh: every corner knows its hub and its number, and swings by itself. */
function enamel(time: N, there: N): THREE.MeshPhysicalNodeMaterial {
  const m = new THREE.MeshPhysicalNodeMaterial({ clearcoat: 0.5, clearcoatRoughness: 0.18 });
  const g = T.attribute('glaze', 'vec4');
  const hub = T.attribute('hub', 'vec4');
  const which = T.attribute('which', 'float');
  const vN = T.varyingProperty('vec3', 'badgeN');
  // to and fro and never showing its edge
  const turn = (q: N, t: N) => {
    const a = hub.w.add(T.sin(t.mul(1.25).add(which.mul(2.1))).mul(0.65));
    const b = T.sin(t.mul(1.9).add(which.mul(1.7))).mul(0.07);
    const y = q.y.mul(T.cos(b)).sub(q.z.mul(T.sin(b)));
    const z = q.y.mul(T.sin(b)).add(q.z.mul(T.cos(b)));
    return T.vec3(q.x.mul(T.cos(a)).add(z.mul(T.sin(a))), y, z.mul(T.cos(a)).sub(q.x.mul(T.sin(a))));
  };
  const hang = (t: N, size: N) => hub.xyz.add(T.vec3(0, T.sin(t.mul(2.1).add(which)).mul(0.07), 0)).add(turn(T.positionGeometry, t).mul(size));
  const size = there.element(T.int(which.add(0.5)));
  m.positionNode = T.Fn((b: N) => {
    vN.assign(turn(T.normalGeometry, time));
    // seen from afar it is drawn larger, or its sign would be lost at 60 m
    const k = T.smoothstep(16, 62, T.cameraPosition.sub(hub.xyz).length()).mul(0.8).add(1).mul(size).toVar();
    if (b.needsPreviousData?.()) T.positionPrevious.assign(hang(time.sub(0.0166), k));
    return hang(time, k);
  })();
  m.castShadowPositionNode = hang(time, size);
  m.normalNode = T.cameraViewMatrix.transformDirection(vN.normalize());
  // no two are chipped in the same places
  const p = T.positionGeometry.add(T.varying(hub.xyz.mul(0.37)));
  const q = T.positionGeometry;
  // chipped along the edges and scratched: steel shows through
  const worn = T.smoothstep(0.28, 0.42, T.mx_noise_float(p.mul(11)).mul(0.5).add(T.mx_noise_float(p.mul(37)).mul(0.28)).add(T.smoothstep(0.36, 0.45, q.xy.length()).mul(0.2)));
  const glaze = g.w.mul(worn.oneMinus()).toVar();
  const steel = T.mix(rgb(0x6d6a66), rgb(0xb9bcbe), T.mx_noise_float(p.mul(T.vec3(60, 6, 6))).mul(0.5).add(0.5));
  m.colorNode = T.mix(T.mix(steel, g.xyz, g.w.oneMinus().mul(0.75)), g.xyz.mul(0.86), glaze);
  m.metalnessNode = glaze.oneMinus().mul(0.8);
  m.roughnessNode = T.mix(T.float(0.42), T.float(0.32), glaze);
  // just enough light of its own to be found in the shade of the woods
  m.emissiveNode = g.xyz.mul(glaze).mul(0.24);
  return m;
}
