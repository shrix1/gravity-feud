/**
 * Sparks: steel on stone. A handful at a time, small and fast; they fall like everything else, bounce once and are gone before you can count
 * them. In poor light they throw a little of it on the ground.
 */
import * as THREE from 'three/webgpu';
import type { Ground } from '../../shared/ground.ts';
import { clamp01 } from '../../shared/math.ts';
import { type BikeState, type GameEvent, RiderMode, Surf, Weapon } from '../../shared/types.ts';
import { falloff, type N, T } from './tsl.ts';

const MAX = 320;
const GLOWS = 16;
const FALL = 9.81;
/** how readily steel strikes sparks from each surface */
const FLINT: Partial<Record<Surf, number>> = { [Surf.ROCK]: 1, [Surf.ROAD]: 0.7, [Surf.GRAVEL]: 0.4 };
export const flint = (surf: Surf, hit: number): number => (hit === 1 ? 1 : hit > 1 ? 0 : (FLINT[surf] ?? 0));

/** what a spark does when it comes down: when that is, its speed afterwards, and when it comes down for good */
export interface Hop {
  at: number;
  x: number;
  y: number;
  z: number;
  end: number;
}
const N3 = { x: 0, y: 1, z: 0 };
export function hop(g: Pick<Ground, 'height' | 'normal'>, x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, o: Hop): Hop {
  const dt = 1 / 90;
  o.at = o.end = life;
  o.x = o.y = o.z = 0;
  for (let t = dt; t < life; t += dt) {
    const px = x + vx * t;
    const pz = z + vz * t;
    const py = y + vy * t - (FALL / 2) * t * t;
    if (py > g.height(px, pz, py + 0.3)) continue;
    o.at = t - dt;
    g.normal(px, pz, N3);
    const v = vy - FALL * o.at;
    const into = Math.min(0, vx * N3.x + v * N3.y + vz * N3.z);
    // a third of the speed into the ground comes back, a good half of the rest is kept
    o.x = (vx - N3.x * into) * 0.55 - N3.x * into * 0.36;
    o.y = (v - N3.y * into) * 0.55 - N3.y * into * 0.36;
    o.z = (vz - N3.z * into) * 0.55 - N3.z * into * 0.36;
    // the way up and down again, seen from the slope it left
    const up = o.x * N3.x + o.y * N3.y + o.z * N3.z;
    o.end = Math.min(life, o.at + (2 * up) / (FALL * Math.max(0.4, N3.y)));
    break;
  }
  return o;
}

export class Sparks {
  readonly group = new THREE.Group();
  private readonly uTime = T.uniform(0);
  private readonly uStep = T.uniform(1 / 60);
  private readonly fly: THREE.InstancedBufferAttribute[];
  private readonly lit: THREE.InstancedBufferAttribute[];
  private readonly g: Ground;
  /** how bright a place is without us: 1 in the sun, a sixth in the shade */
  private readonly light: (x: number, z: number, y: number) => number;
  private readonly dusk: number;
  private next = 0;
  private spot = 0;
  private time = 0;
  /** springs of every rider a picture ago */
  private readonly comp: number[] = [];
  private readonly o: Hop = { at: 0, x: 0, y: 0, z: 0, end: 0 };
  /** 0 dry … 1 soaked */
  wet = 0;
  /** steel on the ground, for whoever wants to hear or feel it: where, how hard 0 … 1, and whose. (Blows and bumps have sounds of their own.) */
  onStrike: ((x: number, y: number, z: number, power: number, rider: number) => void) | null = null;

  /** `dusk`: 1 when the light is so low or so grey that a spark lights up the ground, less at midday */
  constructor(g: Ground, dusk: number, light: (x: number, z: number, y: number) => number) {
    this.g = g;
    this.light = light;
    this.dusk = dusk;
    const quads = (n: number, names: string[], flat: boolean) => {
      const geo = new THREE.InstancedBufferGeometry();
      const p = new THREE.PlaneGeometry(1, 1, flat ? 2 : 1, flat ? 2 : 1);
      if (flat) p.rotateX(-Math.PI / 2);
      geo.setIndex(p.index);
      for (const k of ['position', 'normal', 'uv']) geo.setAttribute(k, p.attributes[k]);
      const list = names.map((name, i) => {
        const a = new THREE.InstancedBufferAttribute(new Float32Array(n * 4).fill(i ? 0 : -99), 4);
        a.setUsage(THREE.DynamicDrawUsage);
        geo.setAttribute(name, a);
        return a;
      });
      geo.instanceCount = n;
      return { geo, list };
    };
    const own = (geo: THREE.BufferGeometry, m: THREE.Material, order: number, name: string) => {
      const mesh = new THREE.Mesh(geo, m);
      mesh.frustumCulled = false;
      mesh.renderOrder = order;
      mesh.name = name;
      this.group.add(mesh);
    };

    // ---- the sparks
    const s = quads(MAX, ['born', 'push', 'hop'], false);
    this.fly = s.list;
    const born = T.attribute('born', 'vec4');
    const push = T.attribute('push', 'vec4');
    const again = T.attribute('hop', 'vec4');
    const age = this.uTime.sub(born.w);
    const k = age.div(push.w.max(0.01));
    // solid, not see-through: only what has a depth of its own is followed by the temporal filter, anything else it takes for noise
    const m = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, fog: false });
    const vK = T.varyingProperty('float', 'sparkAge');
    m.positionNode = T.Fn((b: N) => {
      const at = (a: N): N => {
        const t1 = a.clamp(0, again.w);
        const t2 = a.sub(again.w).max(0);
        return born.xyz.add(push.xyz.mul(t1)).add(again.xyz.mul(t2)).sub(T.vec3(0, t1.mul(t1).add(t2.mul(t2)).mul(FALL / 2), 0));
      };
      const head = at(age).toVar();
      // the eye sees the way of the last hundredth of a second
      const tail = at(age.sub(0.0105)).toVar();
      const way = head.sub(tail).toVar();
      const to = T.cameraPosition.sub(head).toVar();
      const dist = to.length().toVar();
      const across = way.cross(to).normalize().toVar();
      const alive = k.greaterThanEqual(0).and(k.lessThan(1));
      // never thinner than a pixel, or it would blink on its way; at the end it burns down to nothing
      const wide = T.select(alive, dist.mul(0.0017).max(0.0042).mul(falloff(0.6, 1, k)).mul(T.smoothstep(0.5, 1.4, dist)).mul(falloff(35, 60, dist)), 0);
      vK.assign(k.clamp(0, 1));
      const p = T.positionGeometry;
      const side = across.mul(p.x.mul(wide)).toVar();
      const y = p.y.add(0.5);
      if (b.needsPreviousData?.()) T.positionPrevious.assign(T.mix(at(age.sub(this.uStep).sub(0.0105)), at(age.sub(this.uStep)), y).add(side));
      return T.mix(tail, head, y).add(side);
    })();
    // white-hot, orange, a last bit of red
    const heat = T.mix(T.mix(T.vec3(30, 15, 4.4), T.vec3(20, 5.6, 0.7), T.smoothstep(0, 0.35, vK)), T.vec3(6, 0.8, 0.06), T.smoothstep(0.35, 1, vK));
    m.colorNode = heat;
    // a thread with a thick front end
    const uv = T.uv();
    m.maskNode = uv.x.sub(0.5).abs().mul(2).lessThan(uv.y.mul(0.85).add(0.15));
    own(s.geo, m, 0, 'sparks');

    // ---- and the light they throw: what lies there gets brighter, whatever its colour
    const l = quads(GLOWS, ['glowA', 'glowB'], true);
    this.lit = l.list;
    const a = T.attribute('glowA', 'vec4');
    const b = T.attribute('glowB', 'vec4');
    const q = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false, blending: THREE.CustomBlending, blendSrc: THREE.DstColorFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor });
    const vGlow = T.varyingProperty('float', 'glowNow');
    q.positionNode = T.Fn((builder: N) => {
      const old = this.uTime.sub(b.z);
      vGlow.assign(a.w.mul(T.exp(old.mul(-13))).mul(T.step(0, old)).mul(falloff(0.2, 0.3, old)));
      const u = T.positionGeometry.x.mul(2.5).toVar();
      const v = T.positionGeometry.z.mul(2.5).toVar();
      // a little nearer on the same line of sight: the ground as it is drawn has bumps that the ground of the race knows nothing about
      const flat = T.mix(a.xyz.add(T.vec3(u, u.mul(b.x).add(v.mul(b.y)).add(0.02), v)), T.cameraPosition, 0.035);
      const out = T.select(vGlow.greaterThan(0.004), flat, T.vec3(0, -9999, 0)).toVar();
      if (builder.needsPreviousData?.()) T.positionPrevious.assign(out);
      return out;
    })();
    const r = uv.sub(0.5).mul(2).length();
    q.colorNode = T.vec3(1, 0.46, 0.14).mul(vGlow).mul(T.exp(r.mul(r).mul(-5))).mul(falloff(0.7, 1, r));
    // the ground stays where it is and moves the way it does
    q.mrtNode = T.mrt({ velocity: T.vec4(0) });
    own(l.geo, q, 3, 'sparklight');
  }

  private put(list: THREE.InstancedBufferAttribute[], i: number, rows: number[][]) {
    list.forEach((a, k) => {
      a.setXYZW(i, rows[k][0], rows[k][1], rows[k][2], rows[k][3]);
      a.addUpdateRange(i * 4, 4);
      a.needsUpdate = true;
    });
  }

  /** `n` sparks from one place, thrown along (vx, vy, vz) and a little to all sides. `power` 0 … 1 is how much light they make. */
  strike(x: number, y: number, z: number, vx: number, vy: number, vz: number, n: number, power: number) {
    const R = Math.random;
    // water takes the heat out of most of them
    n *= 1 - 0.55 * this.wet;
    for (; n > 0; n--) {
      if (n < 1 && R() > n) break;
      const k = 0.35 + R() * 0.75;
      const wide = 1.1 + 0.1 * Math.hypot(vx, vz);
      const ux = vx * k + (R() - 0.5) * 2 * wide;
      const uy = vy * k + 0.5 + R() * 2.1;
      const uz = vz * k + (R() - 0.5) * 2 * wide;
      const life = 0.16 + R() * R() * 0.42;
      const h = hop(this.g, x, y, z, ux, uy, uz, life, this.o);
      this.put(this.fly, this.next, [[x, y, z, this.time - R() * 0.016], [ux, uy, uz, Math.max(0.09, h.end)], [h.x, h.y, h.z, h.at]]);
      this.next = (this.next + 1) % MAX;
    }
    this.shine(x, y, z, power);
  }
  private shine(x: number, y: number, z: number, power: number) {
    const { g } = this;
    const h = g.height(x, z, y + 0.3);
    const up = Math.max(0, y - h);
    // seen where it is dark: the same spark is nothing in the sun
    const k = (power * this.dusk * (0.75 + Math.random() * 0.5)) / (0.12 + this.light(x, z, h)) / (1 + 5 * up * up);
    if (k < 0.05) return;
    const e = 0.4;
    const lean = (dx: number, dz: number) => {
      const q = (g.height(x + dx * e, z + dz * e, h + 0.4) - g.height(x - dx * e, z - dz * e, h + 0.4)) / (2 * e);
      return Math.abs(q) < 1.6 ? q : 0;
    };
    this.put(this.lit, this.spot, [[x, h, z, Math.min(k, 4)], [lean(1, 0), lean(0, 1), this.time, 0]]);
    this.spot = (this.spot + 1) % GLOWS;
  }

  /** A fallen bike slides: pedal or bar end `i` drags over the ground there. Called for every step it does. */
  scrape(x: number, y: number, z: number, vx: number, vy: number, vz: number, hit: number, surf: Surf, dt: number, rider: number) {
    const v = Math.hypot(vx, vy, vz);
    const k = flint(surf, hit) * clamp01((v - 2.2) / 9);
    // in fits and starts: steel catches on an edge, lets go, catches again
    if (k <= 0 || Math.random() > k * 36 * dt) return;
    this.strike(x, y + 0.02, z, vx * 0.8, Math.max(0, vy) * 0.5, vz * 0.8, 2 + 5 * k * Math.random(), 0.35 + 0.65 * k);
    this.onStrike?.(x, y, z, 0.35 + 0.65 * k, rider);
  }

  update(dt: number, riders: BikeState[]) {
    this.time += dt;
    this.uTime.value = this.time;
    this.uStep.value = dt;
    if (dt <= 0) return;
    // both springs at the end of their travel on hard ground: the chainring guard touches down
    riders.forEach((s, i) => {
      const c = Math.min(s.compF, s.compR);
      const was = this.comp[i] ?? 1;
      this.comp[i] = c;
      if (c < 0.9 || was >= 0.9 || s.speed < 4 || (s.mode !== RiderMode.RIDE && s.mode !== RiderMode.AIR)) return;
      const x = s.x - Math.sin(s.yaw) * 0.15;
      const z = s.z - Math.cos(s.yaw) * 0.15;
      const y = this.g.height(x, z, s.y + 0.4);
      const k = flint(s.surface, this.g.hit === 1 && !this.g.stone ? 2 : this.g.hit);
      if (k <= 0) return;
      this.strike(x, y + 0.05, z, s.vx * 0.75, 0.6, s.vz * 0.75, (5 + 5 * Math.random()) * k, 0.9 * k);
      this.onStrike?.(x, y, z, 0.9 * k, i);
    });
  }

  event(e: GameEvent, riders: BikeState[]) {
    if (!('id' in e)) return;
    const s = riders[e.id];
    if (!s) return;
    const sy = Math.sin(s.yaw);
    const cy = Math.cos(s.yaw);
    /** a place on the bike: metres to the left, up and ahead */
    const at = (left: number, up: number, ahead: number, n: number, power: number) => this.strike(s.x + cy * left + sy * ahead, s.y + up, s.z - sy * left + cy * ahead, s.vx * 0.85 + cy * left * 2, 0.3, s.vz * 0.85 - sy * left * 2, n, power);
    if (e.t === 'bump') {
      // bar against bar, halfway between the two
      const o = riders[e.other];
      if (!o || e.impact < 2) return;
      const left = (o.x - s.x) * cy - (o.z - s.z) * sy;
      at(0.5 * Math.max(-1.2, Math.min(1.2, left)), 1.0, 0.28, 2 + Math.min(5, e.impact * 0.9), 0.4);
    } else if (e.t === 'hit' && e.weapon === Weapon.STICK) {
      const by = riders[e.by];
      const left = by ? Math.sign((by.x - s.x) * cy - (by.z - s.z) * sy) || 1 : 1;
      at(left * 0.16, 0.86, 0.15, 4 + 3 * Math.random(), 0.45);
    } else if (e.t === 'clip' && (e.material === 'rock' || e.material === 'metal') && e.impact > 2.2) {
      // the pedal on the side the stone is on; which one that was, tells the way the bike is pushed off
      const left = Math.sign(s.vx * cy - s.vz * sy) || 1;
      at(-left * 0.2, e.material === 'rock' ? 0.3 : 0.6, 0.1, 3 + Math.min(6, e.impact), 0.6);
    }
  }
}
