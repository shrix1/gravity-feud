/** Dust, roost, mud, water, needles. The CPU only writes down births; the graphics card flies them. */
import * as THREE from 'three/webgpu';
import type { Ground } from '../../shared/ground.ts';
import { clamp01 } from '../../shared/math.ts';
import { type BikeState, type GameEvent, RiderMode, Surf } from '../../shared/types.ts';
import type { Lamps } from './lamps.ts';
import type { Sky } from './sky.ts';
import { Sparks } from './sparks.ts';
import { falloff, type N, rgb, T } from './tsl.ts';

const SOFT = 2600;
const HARD = 2400;

/** how willingly each surface turns to dust and throws clods, and their colour */
const DUST = [0.55, 0.16, 0.05, 0.2, 0.8, 0.02, 0.04, 0.1, 0, 1.1, 0.9];
const CLOD = [0.55, 0.8, 0.5, 0.18, 0.9, 1.4, 0, 0.1, 0, 0.7, 0.9];
const DUST_COLOUR: Record<string, number[]> = {
  evergreen: [0x94705c, 0x6b5042, 0x86785f, 0x9b9790, 0x9c8c80, 0x5a4a3a, 0x9a8c78, 0x9b9790, 0xbfd0d4, 0xb08c70, 0xf2f6fb],
  canyon: [0xc98a5a, 0xb87a4e, 0xb09a6a, 0xc79a72, 0xcf9d74, 0x8a5638, 0xb09a7c, 0xb0a090, 0xbfd0d4, 0xd9a070, 0xf2f6fb],
  highline: [0x93877b, 0x756559, 0x87806e, 0xacaaa6, 0xa29c94, 0x64574a, 0xa09484, 0xa8a6a0, 0xc4d6dc, 0xb7a58c, 0xf6f9ff],
};

const CROWNS = [[4, 0.95], [9, 0.85], [15, 0.6], [22, 0.35]] as const;
const PAPER = [0xff4a1c, 0xe8ff2a, 0xf4f1e8, 0x39b6ff, 0xff3f8e, 0x35c46a].map((c) => new THREE.Color(c));

class Pool {
  readonly mesh: THREE.Mesh;
  private readonly a: THREE.InstancedBufferAttribute;
  private readonly b: THREE.InstancedBufferAttribute;
  private readonly c: THREE.InstancedBufferAttribute;
  private readonly d: THREE.InstancedBufferAttribute;
  private next = 0;
  private lo = 1e9;
  private hi = -1;
  private readonly n: number;
  constructor(n: number, material: THREE.Material, order: number) {
    this.n = n;
    const g = new THREE.InstancedBufferGeometry();
    const p = new THREE.PlaneGeometry(1, 1);
    g.setIndex(p.index);
    for (const k of ['position', 'normal', 'uv']) g.setAttribute(k, p.attributes[k]);
    const mk = (name: string) => {
      const q = new THREE.InstancedBufferAttribute(new Float32Array(n * 4).fill(name === 'born' ? -99 : 0), 4);
      q.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(name, q);
      return q;
    };
    this.a = mk('born');
    this.b = mk('push');
    this.c = mk('kind');
    this.d = mk('tone');
    g.instanceCount = n;
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = order;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
  }
  add(x: number, y: number, z: number, t: number, vx: number, vy: number, vz: number, life: number, s0: number, s1: number, grav: number, drag: number, r: number, g: number, b: number, alpha: number) {
    const i = this.next * 4;
    (this.a.array as Float32Array).set([x, y, z, t], i);
    (this.b.array as Float32Array).set([vx, vy, vz, life], i);
    (this.c.array as Float32Array).set([s0, s1, grav, drag], i);
    (this.d.array as Float32Array).set([r, g, b, alpha], i);
    this.lo = Math.min(this.lo, this.next);
    this.hi = Math.max(this.hi, this.next);
    this.next = (this.next + 1) % this.n;
    if (this.next === 0) this.lo = 0;
  }
  flush() {
    if (this.hi < 0) return;
    for (const q of [this.a, this.b, this.c, this.d]) {
      q.clearUpdateRanges();
      if (this.hi - this.lo < this.n * 0.6) q.addUpdateRange(this.lo * 4, (this.hi - this.lo + 1) * 4);
      q.needsUpdate = true;
    }
    this.lo = 1e9;
    this.hi = -1;
  }
}

export class Particles {
  readonly group = new THREE.Group();
  private readonly uTime = T.uniform(0);
  private readonly uStep = T.uniform(1 / 60);
  private readonly soft: Pool;
  private readonly hard: Pool;
  private readonly g: Ground;
  private readonly colours: THREE.Color[];
  private readonly carry: number[] = [];
  private time = 0;
  private readonly canopy: (x: number, z: number) => number;
  /** share of the sky a place sees, and how much light comes from there */
  private readonly openAt: (x: number, z: number) => number;
  private readonly fill: number;

  /** 0 dry … 1 soaked: dust turns into spray */
  wet = 0;
  readonly sparks: Sparks;

  private readonly sun: THREE.Vector3;
  /** a covered sky, no shadows */
  private readonly grey: boolean;
  private readonly lamps: Lamps | null;
  /** what the ground of this mountain is mostly made of */
  private readonly home: Surf;

  constructor(g: Ground, sky: Sky, biome: string, canopy: (x: number, z: number) => number, openAt: (x: number, z: number) => number, light = 1) {
    this.openAt = openAt;
    this.fill = sky.look.fill ?? 1;
    this.g = g;
    this.home = biome === 'canyon' ? Surf.SAND : biome === 'highline' ? Surf.GRAVEL : Surf.DIRT;
    this.canopy = canopy;
    this.sun = sky.sunDir.clone();
    this.lamps = sky.lamps;
    this.grey = sky.look.sunPower <= 2.6 && !sky.lamps;
    // fine dust is paler than the earth it comes from
    this.colours = (DUST_COLOUR[biome] ?? DUST_COLOUR.evergreen).map((c, i) => new THREE.Color(c).lerp(new THREE.Color(0xe6d9cd), i === Surf.WATER || i === Surf.SNOW ? 0 : 0.2));

    const born = T.attribute('born', 'vec4');
    const push = T.attribute('push', 'vec4');
    const kind = T.attribute('kind', 'vec4');
    const tone = T.attribute('tone', 'vec4');
    const age = this.uTime.sub(born.w);
    const k = age.div(push.w.max(0.01));
    const seed = born.x.mul(12.9898).add(born.z.mul(78.233)).sin().mul(43758.5453).fract();
    const place = (flat: boolean) =>
      T.Fn((builder: N) => {
        const alive = k.greaterThanEqual(0).and(k.lessThan(1));
        const drag = kind.w.max(0.001);
        const fly = (a: N) => born.xyz.add(push.xyz.mul(T.float(1).sub(T.exp(a.mul(drag).negate())).div(drag))).add(T.vec3(0, a.mul(a).mul(kind.z).mul(-0.5), 0));
        const at = fly(age).toVar();
        const to = T.cameraPosition.sub(at).normalize();
        const r = T.vec3(to.z, 0, to.x.negate()).normalize().toVar();
        const u = to.cross(r).toVar();
        const spin = seed.mul(6.28).add(age.mul(seed.sub(0.5)).mul(flat ? 1.1 : 16)).toVar();
        const c = T.cos(spin);
        const s = T.sin(spin);
        // confetti (marked by an alpha of 2) tumbles as it falls
        const tumble = T.select(tone.w.greaterThan(1.5), T.cos(age.mul(seed.mul(9).add(6)).add(seed.mul(50))), 1);
        const p = T.positionGeometry.xy.mul(T.vec2(tumble, T.select(tone.w.greaterThan(1.5), 0.62, 1)));
        // a crumb right at the lens would be a boulder for one picture
        const near = flat ? T.float(1) : T.smoothstep(1.6, 4.6, T.cameraPosition.sub(at).length());
        const size = T.mix(kind.x, kind.y, k.clamp(0, 1).sqrt()).mul(T.select(alive, 1, 0)).mul(near);
        const quad = r.mul(p.x.mul(c).sub(p.y.mul(s))).mul(size).add(u.mul(p.x.mul(s).add(p.y.mul(c))).mul(size)).toVar();
        // without this the temporal filter fetches pixels from the wrong end of the screen
        if (builder.needsPreviousData?.()) T.positionPrevious.assign(fly(age.sub(this.uStep)).add(quad));
        return at.add(quad);
      })();

    const vK = T.varying(k.clamp(0, 1));
    const vTone = T.varying(tone);
    const vSeed = T.varying(seed);
    const sun = sky.sunDir;
    const soft = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
    soft.positionNode = place(true);
    const uv = T.uv().sub(0.5).mul(2);
    const rr = uv.length();
    // a cloud is lumpy, frays as it gets older, and has a sunny and a dark side; the sun as seen from the turning picture:
    const spin = seed.mul(6.28).add(age.mul(seed.sub(0.5)).mul(1.1));
    const from = T.cameraViewMatrix.transformDirection(T.vec3(sun.x, sun.y, sun.z));
    const vSun = T.varying(T.vec3(from.x.mul(T.cos(spin)).add(from.y.mul(T.sin(spin))), from.y.mul(T.cos(spin)).sub(from.x.mul(T.sin(spin))), from.z));
    const thick = (at: N) => T.mx_fractal_noise_float(T.vec3(at.mul(1.45).add(vSeed.mul(40)), vK.mul(0.9).add(vSeed.mul(9))), 2).mul(0.5).add(0.5);
    const puff = thick(uv).toVar();
    const body = T.smoothstep(0.02, 0.5, T.float(1).sub(rr).mul(1.15).add(puff.sub(0.5).mul(1.5)).sub(vK.mul(0.32))).mul(falloff(0.82, 1, rr));
    const round = T.vec3(uv.mul(0.85), T.sqrt(T.float(1).sub(rr.mul(rr)).max(0.05)));
    const side = round.dot(vSun).mul(0.34).add(puff.sub(thick(uv.add(vSun.xy.mul(0.4)))).mul(1.5)).add(0.5).clamp(0, 1).toVar();
    // dust lights up when you look through it towards the sun
    const view = T.positionWorld.sub(T.cameraPosition).normalize();
    const glow = view.dot(T.vec3(sun.x, sun.y, sun.z)).max(0).pow(5).mul(1.5).add(0.72);
    // as bright as the light it hangs in, and a little of its colour
    // (powder snow stays white: it is bluer than it is red, dust never is)
    const warm = T.select(vTone.z.greaterThan(vTone.x), T.vec3(1.45, 1.47, 1.5), T.mix(T.vec3(1), rgb(sky.look.sunColour), 0.45));
    soft.colorNode = vTone.rgb.mul(warm).mul(glow).mul(this.grey ? T.mix(T.float(0.86), T.float(1.1), side) : T.mix(T.float(0.62), T.float(1.5), side).add(vSun.z.negate().max(0).mul(0.75))).mul(light);
    if (this.lamps) soft.colorNode = vTone.rgb.mul(T.vec3(light).add(T.varying(this.lamps.lit(T.positionWorld)).mul(side.mul(0.5).add(0.12))));
    const near = T.smoothstep(0.5, 2.4, T.positionWorld.sub(T.cameraPosition).length());
    soft.opacityNode = body.mul(vTone.a).mul(vK.oneMinus().pow(1.35)).mul(T.smoothstep(0, 0.06, vK)).mul(near);
    this.soft = new Pool(SOFT, soft, 5);

    const hard = new THREE.MeshStandardNodeMaterial({ roughness: 0.95, side: THREE.DoubleSide });
    hard.positionNode = place(false);
    const lump = T.mx_noise_float(T.vec3(uv.mul(1.6), vSeed.mul(60))).mul(0.35);
    const paper = vTone.a.greaterThan(1.5);
    hard.maskNode = rr.add(lump).lessThan(0.72).or(paper);
    hard.colorNode = vTone.rgb.mul(T.select(paper, T.sin(vK.mul(60).add(vSeed.mul(40))).mul(0.35).add(0.75), T.mx_noise_float(T.vec3(uv.mul(2.6), vSeed.mul(33))).mul(0.35).add(0.85)));
    hard.normalNode = T.cameraViewMatrix.transformDirection(T.vec3(0, 1, 0));
    this.hard = new Pool(HARD, hard, 0);

    // ---- motes and pollen drifting in the light around the camera
    const n = 420;
    const mg = new THREE.InstancedBufferGeometry();
    const p = new THREE.PlaneGeometry(1, 1);
    mg.setIndex(p.index);
    for (const q of ['position', 'normal', 'uv']) mg.setAttribute(q, p.attributes[q]);
    const seeds = new Float32Array(n * 4);
    for (let i = 0; i < seeds.length; i++) seeds[i] = (Math.sin(i * 91.17) * 43758.5453) % 1;
    mg.setAttribute('seed', new THREE.InstancedBufferAttribute(seeds.map(Math.abs), 4));
    mg.instanceCount = n;
    const mm = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    const sd = T.attribute('seed', 'vec4');
    const BOX = 16;
    mm.positionNode = T.Fn((builder: N) => {
      const t = this.uTime;
      const home = sd.xyz.mul(BOX).add(T.vec3(t.mul(0.35).add(T.sin(t.mul(0.7).add(sd.w.mul(30))).mul(0.6)), T.sin(t.mul(0.5).add(sd.x.mul(20))).mul(0.5), T.cos(t.mul(0.6).add(sd.y.mul(20))).mul(0.6).add(t.mul(0.2))));
      const rel = home.sub(T.cameraPosition).div(BOX).fract().sub(0.5).mul(BOX);
      const at = T.cameraPosition.add(rel).toVar();
      const to = rel.negate().normalize();
      const r = T.vec3(to.z, 0, to.x.negate()).normalize();
      const u = to.cross(r);
      const out = at.add(r.mul(T.positionGeometry.x).add(u.mul(T.positionGeometry.y)).mul(sd.w.mul(0.016).add(0.008))).toVar();
      if (builder.needsPreviousData?.()) T.positionPrevious.assign(out);
      return out;
    })();
    const dd = T.positionWorld.sub(T.cameraPosition).length();
    mm.colorNode = this.lamps ? T.varying(this.lamps.lit(T.positionWorld)).mul(0.55) : rgb(sky.look.sunColour).mul(glow).mul(0.9);
    mm.opacityNode = falloff(0.2, 1, T.uv().sub(0.5).mul(2).length()).mul(T.smoothstep(0.8, 2.2, dd)).mul(falloff(5, 8, dd)).mul(0.34);
    const motes = new THREE.Mesh(mg, mm);
    motes.frustumCulled = false;
    motes.renderOrder = 6;
    // (at midday a spark is a spark, but it lights up nothing)
    this.sparks = new Sparks(g, this.grey || sky.sunDir.y < 0.35 ? 1 : 0.35, (x, z, y) => this.shade(x, z, y));
    this.group.add(this.hard.mesh, this.soft.mesh, motes, this.sparks.group);
  }

  /** Fresh snow on everything (0…1): what flies up behind the wheels is mostly snow, with some of the earth below. */
  snow(k: number) {
    // under a covered sky it has the blue of everything that is lit from above only
    const w = new THREE.Color(0xd9e5fb);
    this.colours.forEach((c, i) => i !== Surf.WATER && i !== Surf.WOOD && c.lerp(w, i === Surf.SNOW ? 1 : k));
  }

  /** how much light there is: from the sky as much as the ground gets there, and from the sun where the land does not stand in its way */
  private shade(x: number, z: number, y = -1e9) {
    // at night the lamps do it, and they do it in the shader
    if (this.lamps) return 1;
    if (this.grey) return 1 - 0.7 * this.canopy(x, z);
    const d = this.sun;
    // crowns on the way to the sun, at four heights, as for the distant woods in terrain.ts
    let crowns = 0;
    for (const [h, w] of CROWNS) crowns = Math.max(crowns, w * this.canopy(x + (d.x / d.y) * h, z + (d.z / d.y) * h));
    let sun = 1 - 0.85 * crowns;
    if (y > -1e8) {
      // (from a little above the ground: dust rises out of the shadow of small bumps)
      // (and further away the crags on top of a wall stand a little higher than the ground they stand in)
      for (let t = 3; t < 100; t *= 1.24)
        if (this.g.w.hf.h(x + d.x * t, z + d.z * t) > y + d.y * t + (t < 8 ? 0.55 : -0.9)) {
          sun = 0;
          break;
        }
    }
    if (sun > 0.2 && this.behindTree(x, y > -1e8 ? y : this.g.w.hf.h(x, z), z)) sun *= 0.12;
    return 0.84 * sun + 0.17 * this.fill * this.openAt(x, z);
  }
  /** 1 in the sun, 0 in the shade; 1 everywhere when there is no sun that could throw one */
  sunAt(x: number, z: number, y: number) {
    return this.grey ? 1 : clamp01((this.shade(x, z, y) - 0.17 * this.fill * this.openAt(x, z)) / 0.84);
  }
  /** Does a single crown stand between a place and the sun? Crowns are cones; what the world knows is the trunk. */
  private behindTree(x: number, y: number, z: number) {
    const flat = Math.hypot(this.sun.x, this.sun.z);
    if (flat < 0.05) return false;
    const ux = this.sun.x / flat;
    const uz = this.sun.z / flat;
    const rise = this.sun.y / flat;
    let hit = false;
    for (let t = 3; t < 45 && !hit; t += 6)
      this.g.eachSolid(x + ux * t, z + uz * t, (o) => {
        if (o.kind !== 'cyl' || o.h < 7) return;
        const dx = o.x - x;
        const dz = o.z - z;
        const along = dx * ux + dz * uz;
        if (along < 0) return;
        // big firs have thicker trunks: height and width follow from that (see plants.json)
        const tall = o.h > 8.5 ? (27 * o.r) / 0.34 : (17 * o.r) / 0.22;
        const at = (y + along * rise - o.y) / tall;
        if (at < 0.12 || at > 1) return;
        return (hit = Math.abs(dx * uz - dz * ux) < tall * 0.145 * (1.05 - at));
      });
    return hit;
  }

  puff(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, life: number, surf: number, alpha: number) {
    const c = this.colours[surf];
    const s = this.shade(x, z, y) * 1.12;
    this.soft.add(x, y, z, this.time, vx, vy, vz, life, size * 0.35, size, -0.28, 2.6, c.r * s, c.g * s, c.b * s, alpha);
  }
  spray(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, life: number) {
    const s = 0.62 * this.shade(x, z);
    this.soft.add(x, y, z, this.time, vx, vy, vz, life, size * 0.4, size, 6.5, 0.9, 0.72 * s, 0.7 * s, 0.67 * s, 0.3);
  }
  /** a thread of smoke or steam off a hot brake disc, left behind and rising */
  wisp(x: number, y: number, z: number, vx: number, vz: number, power: number, steam: boolean) {
    const R = Math.random;
    const s = this.shade(x, z, y) * (steam ? 0.8 : 0.5);
    this.soft.add(x + (R() - 0.5) * 0.05, y + 0.06 * R(), z + (R() - 0.5) * 0.05, this.time, vx * 0.55 + (R() - 0.5) * 0.4, 0.5 + 0.5 * R(), vz * 0.55 + (R() - 0.5) * 0.4, 0.6 + 0.5 * R(), 0.09, 0.42 + 0.3 * R(), -0.7, 2.4, s, s, s * 1.02, (steam ? 0.085 : 0.05) * power);
  }
  clod(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, life: number, surf: number) {
    const c = this.colours[surf];
    // (they catch no shadows of their own)
    const s = 0.42 * Math.min(1, 0.08 + this.shade(x, z, y));
    this.hard.add(x, y, z, this.time, vx, vy, vz, life, size, size * 0.7, 9.81, 0.25, c.r * s, c.g * s, c.b * s, 1);
  }

  update(dt: number, riders: BikeState[]) {
    this.time += dt;
    this.uTime.value = this.time;
    this.uStep.value = dt;
    this.sparks.wet = this.wet;
    this.sparks.update(dt, riders);
    const R = Math.random;
    riders.forEach((s, i) => {
      if (s.mode === RiderMode.CRASH || !s.onR) return;
      const sp = Math.max(0, s.speed);
      const surf = s.surface;
      const work = s.slip * 3.2 + s.braking * 1.4 + (s.boosting ? 0.8 : 0) + 0.25;
      const amount = clamp01((sp - 3) / 15) * work;
      if (amount <= 0) return;
      const sy = Math.sin(s.yaw);
      const cy = Math.cos(s.yaw);
      const rx = s.x - sy * 0.7;
      const rz = s.z - cy * 0.7;
      const gy = this.g.w.hf.h(rx, rz);
      if (surf === Surf.WATER || (surf === Surf.MUD && this.g.w.wet[0] >= 0 && s.slip > 0.9)) {
        for (let k = 0; k < 3; k++) this.puff(rx, gy + 0.1, rz, s.vx * 0.4 + (R() - 0.5) * 3, 1.5 + R() * 2, s.vz * 0.4 + (R() - 0.5) * 3, 0.5, 0.5, Surf.WATER, 0.5);
      }
      // dust
      if (this.wet > 0) {
        // the rear wheel throws up a fan of dirty water
        for (let k = clamp01((sp - 4) / 16) * (26 + 40 * s.slip) * this.wet * dt; k > 0; k--) {
          if (k < 1 && R() > k) break;
          const side = (R() - 0.5) * 0.5;
          this.spray(rx + cy * side * 0.4, gy + 0.12, rz - sy * side * 0.4, s.vx * (0.35 + R() * 0.3) + cy * side * 2, 1.8 + R() * 3.4 * clamp01(sp / 16), s.vz * (0.35 + R() * 0.3) - sy * side * 2, 0.22 + R() * 0.34, 0.4 + R() * 0.35);
        }
      }
      // (so many puffs per metre: a plume without gaps at any speed, small and dense at the tyre, pulled along for a moment)
      const lean = clamp01((Math.abs(s.roll) - 0.3) / 0.45) * clamp01((sp - 7) / 9);
      const stir = clamp01(0.3 + work * 0.55 + lean * 0.5);
      let want = (this.carry[i * 2] ?? 0) + DUST[surf] * (1 - 0.95 * this.wet) * clamp01((sp - 3) / 9) * stir * sp * 6.2 * dt;
      while (want > 1) {
        want--;
        const across = (R() - 0.5) * 0.16;
        const back = R() * sp * dt;
        const pull = 0.3 + R() * 0.22;
        const out = -s.steer * lean * (1 + R() * 2.4);
        this.puff(rx + cy * across - sy * back, gy + 0.05 + R() * 0.07, rz - sy * across - cy * back, s.vx * pull + cy * out + (R() - 0.5) * 1.1, 0.3 + R() * 1.1 + lean * 0.5, s.vz * pull - sy * out + (R() - 0.5) * 1.1, 0.5 + R() * 0.75 * (0.5 + stir) + (s.slip + lean) * 0.55, 0.5 + R() * 0.8 + stir * 0.35, surf, (0.08 + 0.26 * stir) * (0.6 + R() * 0.6));
      }
      this.carry[i * 2] = want;
      // clods off the knobs
      // in a hard corner the tyres dig in and throw a fan of stones to the outside
      want = (this.carry[i * 2 + 1] ?? 0) + CLOD[surf] * (amount * 48 + lean * 62) * dt;
      while (want > 1) {
        want--;
        const up = 1.4 + R() * 3.2 * clamp01(sp / 14);
        const lat = (R() - 0.5) * 2.2 - s.steer * (2 * s.slip + lean * (1.5 + R() * 4.5));
        this.clod(rx, gy + 0.06, rz, s.vx * (0.25 + R() * 0.3) + cy * lat, up, s.vz * (0.25 + R() * 0.3) - sy * lat, 0.018 + R() * 0.038, 0.7 + R() * 0.5, surf);
      }
      this.carry[i * 2 + 1] = want;
    });
    this.soft.flush();
    this.hard.flush();
  }

  burst(s: BikeState, power: number, lift = 1) {
    const R = Math.random;
    const surf = s.surface;
    const y = this.g.w.hf.h(s.x, s.z);
    const n = Math.min(26, 5 + power * 1.7);
    const d = (0.25 + DUST[surf]) * (1 - 0.9 * this.wet);
    for (let i = 0; i < n * 1.6 * this.wet; i++) {
      const a = R() * Math.PI * 2;
      const v = 1.5 + R() * (1.5 + power * 0.25);
      this.spray(s.x + Math.cos(a) * 0.3, y + 0.1, s.z + Math.sin(a) * 0.3, Math.cos(a) * v + s.vx * 0.5, 1.4 + R() * (1.4 + power * 0.2), Math.sin(a) * v + s.vz * 0.5, 0.35 + R() * 0.4, 0.5 + R() * 0.3);
    }
    for (let i = 0; i < n * d; i++) {
      const a = R() * Math.PI * 2;
      const v = (0.6 + R() * 1.9) * (0.5 + power * 0.09);
      this.puff(s.x + Math.cos(a) * 0.3, y + 0.1, s.z + Math.sin(a) * 0.3, Math.cos(a) * v + s.vx * 0.25, (0.4 + R()) * lift, Math.sin(a) * v + s.vz * 0.25, 0.8 + R() * 1.3 + power * 0.05, 0.8 + R() * 1.0, surf, 0.3);
    }
    for (let i = 0; i < n * (0.4 + CLOD[surf]); i++) {
      const a = R() * Math.PI * 2;
      const v = 0.8 + R() * 2.6;
      this.clod(s.x, y + 0.08, s.z, Math.cos(a) * v + s.vx * 0.3, 1.2 + R() * (1.6 + power * 0.18), Math.sin(a) * v + s.vz * 0.3, 0.02 + R() * 0.045, 0.7 + R() * 0.6, surf);
    }
  }

  /** a cannon full of paper, fired up and across the finish line */
  confetti(x: number, y: number, z: number, dx: number, dz: number) {
    const R = Math.random;
    for (let i = 0; i < 340; i++) {
      const c = PAPER[i % PAPER.length];
      const v = 6 + R() * 13;
      const a = (R() - 0.5) * 1.3;
      const c1 = Math.cos(a);
      const s1 = Math.sin(a);
      this.hard.add(x, y, z, this.time + R() * 0.12, (dx * c1 - dz * s1) * v * 1.1 + (R() - 0.5) * 3, 6 + R() * 14, (dz * c1 + dx * s1) * v * 1.1 + (R() - 0.5) * 3, 4.5 + R() * 3, 0.13, 0.13, 0.55, 1.7 + R() * 0.7, c.r, c.g, c.b, 2);
    }
    for (let i = 0; i < 6; i++) this.puff(x, y, z, dx * 3 + R() - 0.5, 3 + R() * 3, dz * 3 + R() - 0.5, 1.4, 0.8, Surf.SNOW, 0.35);
  }

  /** something heavy hits the ground */
  thump(x: number, y: number, z: number, r: number) {
    const surf = this.home;
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * 6.283 + Math.random();
      const v = 1.2 + Math.random() * 2.2;
      this.puff(x + Math.cos(a) * r * 0.6, y + 0.1, z + Math.sin(a) * r * 0.6, Math.cos(a) * v, 0.5 + Math.random(), Math.sin(a) * v, 0.7 + r + Math.random(), 0.9 + Math.random() * 0.7, surf, 0.3);
      if (i & 1) this.clod(x + Math.cos(a) * r, y + 0.1, z + Math.sin(a) * r, Math.cos(a) * v * 1.4, 1.5 + Math.random() * 2, Math.sin(a) * v * 1.4, 0.03 + Math.random() * 0.05, 0.9, surf);
    }
  }

  event(e: GameEvent, riders: BikeState[]) {
    if (!('id' in e)) return;
    const s = riders[e.id];
    if (!s) return;
    this.sparks.event(e, riders);
    if (e.t === 'finish' && e.place <= 3) {
      const a = this.g.w.props.find((q) => q.id === 'arch_finish');
      if (a) for (const sd of [1, -1]) {
        const w = (a.scale / 2 + 1) * sd;
        const x = a.x + Math.cos(a.yaw) * w;
        const z = a.z - Math.sin(a.yaw) * w;
        // across the line and a little down the hill, over the head of whoever just came in
        this.confetti(x, this.g.w.hf.h(x, z) + 1, z, Math.sin(a.yaw) * 0.8 - Math.cos(a.yaw) * sd * 0.6, Math.cos(a.yaw) * 0.8 + Math.sin(a.yaw) * sd * 0.6);
      }
    }
    if (e.t === 'land') this.burst(s, e.impact);
    else if (e.t === 'crash') this.burst(s, 12, 1.8);
    else if (e.t === 'splash') for (let i = 0; i < 26; i++) this.puff(s.x, s.y + 0.1, s.z, s.vx * 0.3 + (Math.random() - 0.5) * 5, 2 + Math.random() * 3, s.vz * 0.3 + (Math.random() - 0.5) * 5, 0.9, 0.7, Surf.WATER, 0.5);
    else if (e.t === 'clip') for (let i = 0; i < 10; i++) this.clod(s.x, s.y + 0.8, s.z, s.vx * 0.3 + (Math.random() - 0.5) * 4, Math.random() * 3, s.vz * 0.3 + (Math.random() - 0.5) * 4, 0.02 + Math.random() * 0.03, 0.8, Surf.WOOD);
    else if (e.t === 'smash') for (let i = 0; i < 26; i++) this.clod(s.x + (Math.random() - 0.5), s.y + 0.3 + Math.random() * 0.8, s.z + (Math.random() - 0.5), s.vx * (0.5 + Math.random() * 0.5) + (Math.random() - 0.5) * 5, 1 + Math.random() * 4.5, s.vz * (0.5 + Math.random() * 0.5) + (Math.random() - 0.5) * 5, 0.05 + Math.random() * 0.13, 1.1, Surf.WOOD);
    else if (e.t === 'hit') for (let i = 0; i < 8; i++) this.puff(s.x, s.y + 1.2, s.z, s.vx * 0.8 + (Math.random() - 0.5) * 3, Math.random(), s.vz * 0.8 + (Math.random() - 0.5) * 3, 0.4, 0.35, Surf.GRAVEL, 0.4);
  }
}
void (null as N);
