/** Bad weather: what falls or flies through the air around every camera, and lightning. The ground and the plants look after themselves. */
import * as THREE from 'three/webgpu';
import type { Weather } from './looks.ts';
import type { Sky } from './sky.ts';
import { falloff, type N, rgb, T } from './tsl.ts';

/** 0 dry … 1 soaked. Bikes and riders outlive a mountain, so they look at this instead of being told. */
export const uWet: N = T.uniform(0);

interface Kind {
  n: number;
  /** edge of the box around the camera that the drops are wrapped into */
  box: number;
  fall: number;
  /** metres across */
  size: [number, number];
  /** seconds the shutter is open: turns speed into length */
  open: number;
  swirl: number;
  colour: number;
  light: number;
  alpha: number;
}
const KINDS: Record<Weather['kind'], Kind> = {
  rain: { n: 3200, box: 15, fall: 10.5, size: [0.006, 0.011], open: 0.03, swirl: 0, colour: 0xc9d8ea, light: 0.5, alpha: 0.4 },
  snow: { n: 6000, box: 17, fall: 1.5, size: [0.011, 0.034], open: 0.0055, swirl: 0.55, colour: 0xf4f8ff, light: 0.72, alpha: 0.95 },
  sand: { n: 3600, box: 17, fall: 0.25, size: [0.005, 0.016], open: 0.018, swirl: 0.8, colour: 0xe8b884, light: 0.62, alpha: 0.55 },
};
const ZERO = new THREE.Vector3();
const D = new THREE.Vector3();

export class Storm {
  readonly mesh: THREE.Mesh;
  private readonly w: Weather;
  private readonly sky: Sky;
  private readonly uTime = T.uniform(0);
  private readonly uStep = T.uniform(1 / 60);
  private next = 6;
  private bolt = -1;
  private power = 0;
  private rolls: { at: number; far: number }[] = [];
  private time = 0;

  constructor(w: Weather, sky: Sky, amount: number) {
    this.w = w;
    this.sky = sky;
    const k = KINDS[w.kind];
    const n = Math.round(k.n * amount);
    const g = new THREE.InstancedBufferGeometry();
    const plane = new THREE.PlaneGeometry(1, 1);
    g.setIndex(plane.index);
    for (const q of ['position', 'normal', 'uv']) g.setAttribute(q, plane.attributes[q]);
    const seeds = new Float32Array(n * 4);
    let r = 12345;
    for (let i = 0; i < seeds.length; i++) seeds[i] = (r = (r * 16807) % 2147483647) / 2147483647;
    g.setAttribute('seed', new THREE.InstancedBufferAttribute(seeds, 4));
    g.instanceCount = n;

    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false });
    const seed = T.attribute('seed', 'vec4');
    // how fast the camera itself is going: that is what makes rain come at you
    const uCam = T.uniform(new THREE.Vector3()).onRenderUpdate(({ camera }: { camera: THREE.Camera }, self: { value: THREE.Vector3 }) => self.value.copy((camera.userData.speed as THREE.Vector3 | undefined) ?? ZERO));
    const vary = seed.w.mul(0.35).add(0.82);
    const vel = T.vec3(w.wind[0], -k.fall, w.wind[1]).mul(vary);
    const vFade = T.varyingProperty('float', 'dropFade');
    m.positionNode = T.Fn((b: N) => {
      const t = this.uTime;
      const curl = T.vec3(T.sin(t.mul(1.9).add(seed.x.mul(40))), T.sin(t.mul(1.4).add(seed.y.mul(40))).mul(0.5), T.cos(t.mul(1.7).add(seed.z.mul(40)))).mul(k.swirl);
      const home = seed.xyz.mul(k.box).add(vel.mul(t)).add(curl);
      const rel = home.sub(T.cameraPosition).div(k.box).fract().sub(0.5).mul(k.box).toVar();
      const at = T.cameraPosition.add(rel).toVar();
      const go = vel.sub(uCam).toVar();
      const speed = go.length().max(0.01).toVar();
      const dir = go.div(speed).toVar();
      const side = dir.cross(rel.negate().normalize()).normalize();
      const size = T.mix(T.float(k.size[0]), T.float(k.size[1]), seed.w).toVar();
      const len = size.max(speed.mul(k.open).min(1.1)).toVar();
      const d = rel.length();
      // the same water spread over a longer streak is fainter; right at the lens it would be a bar across the whole picture
      vFade.assign(T.smoothstep(k.fall > 5 ? 1.1 : 2.2, k.fall > 5 ? 2.4 : 4.2, d).mul(falloff(k.box * 0.3, k.box * 0.5, d)).mul(size.mul(k.fall > 5 ? 34 : 9).div(len).clamp(0.16, 1)));
      const out = at.add(dir.mul(T.positionGeometry.y.mul(len))).add(side.mul(T.positionGeometry.x.mul(size))).toVar();
      if (b.needsPreviousData?.()) T.positionPrevious.assign(out.sub(vel.mul(this.uStep)));
      return out;
    })();
    const uv = T.uv().sub(0.5).mul(2);
    m.colorNode = rgb(k.colour).mul(k.light);
    // drops are threads, flakes and grains are soft blobs
    const shape = w.kind === 'rain' ? falloff(0.35, 1, uv.x.abs()).mul(falloff(0.4, 1, uv.y.abs())) : falloff(0.15, 1, uv.length());
    m.opacityNode = shape.mul(vFade).mul(k.alpha);
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 7;
    this.mesh.name = 'weather';
  }

  /** Returns how loud a thunderclap to play right now, 0 for none. `calm`: no flashes, for people who asked for less motion. */
  update(dt: number, calm: boolean): number {
    this.time += dt;
    this.uTime.value = this.time;
    this.uStep.value = Math.max(dt, 1 / 240);
    if (!this.w.lightning) return 0;
    if (this.time > this.next) {
      this.next = this.time + 9 + Math.random() * 16;
      this.bolt = this.time;
      this.power = 0.35 + Math.random() * 0.65;
      const a = Math.random() * 6.283;
      this.sky.uBolt.value.set(Math.sin(a), 0.28, Math.cos(a)).normalize();
      this.rolls.push({ at: this.time + 0.5 + (1 - this.power) * 4, far: 1 - this.power });
    }
    // two short pulses, well below what is known to be dangerous
    const q = this.time - this.bolt;
    const pulse = this.bolt < 0 ? 0 : Math.exp(-q * 16) + (q > 0.16 ? 0.7 * Math.exp(-(q - 0.16) * 7) : 0);
    this.sky.flash(calm ? 0 : pulse * this.power);
    const roll = this.rolls[0];
    if (roll && this.time >= roll.at) {
      this.rolls.shift();
      return 1 - roll.far * 0.75;
    }
    return 0;
  }
}

/** Remember how fast a camera moves; call once per frame and view, before it is rendered. */
export function follow(cam: THREE.Camera, dt: number) {
  const u = cam.userData as { was?: THREE.Vector3; speed?: THREE.Vector3 };
  const at = D.setFromMatrixPosition(cam.matrixWorld);
  if (!u.was || !u.speed) {
    u.was = at.clone();
    u.speed = new THREE.Vector3();
    return;
  }
  if (dt > 0.0005) {
    const v = at.clone().sub(u.was).divideScalar(dt);
    // a cut is not a movement
    if (v.lengthSq() < 60 * 60) u.speed.lerp(v, 0.35);
    u.was.copy(at);
  }
}
