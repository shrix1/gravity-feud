/**
 * Water and mud on the lens: a few small drops that sit for a moment, run down and are gone after two seconds. Every view has its own, always
 * towards the sides, never where one is looking.
 */
import * as THREE from 'three/webgpu';
import { clamp01, smoothstep } from '../../shared/math.ts';
import { type BikeState, RiderMode, Surf } from '../../shared/types.ts';
import { falloff, type N, T } from './tsl.ts';

export const DROPS = 12;
/** seconds */
const LAST = 2;

interface Drop {
  /** place in the picture: 0 … 1 from the left and from the top; size as a share of its height */
  x: number;
  y: number;
  r: number;
  mud: boolean;
  /** seconds it has been there, how long it stays put, and when it is gone */
  t: number;
  rest: number;
  life: number;
  seed: number;
  /** speed downwards, heights of the picture per second */
  v: number;
}

/** What is splashing about, each 0 … 1: rain, dirty water off somebody's rear wheel. */
export interface Splash {
  rain: number;
  spray: number;
  /** 0 … 1 riding through water oneself */
  creek: number;
}

/** `rain` 0 … 1 falls on whoever `me` is, `shelter` 0 … 1 is how much of it the trees keep off. */
export function splashes(me: BikeState, riders: BikeState[], rain: number, shelter: number): Splash {
  const through = (me.surface === Surf.WATER || me.surface === Surf.MUD) && (me.onF || me.onR) && me.mode !== RiderMode.CRASH;
  const out = { rain: rain * (1 - 0.7 * shelter) * (0.4 + 0.6 * clamp01(me.speed / 18)), spray: 0, creek: through ? clamp01((me.speed - 3) / 10) : 0 };
  const sy = Math.sin(me.yaw);
  const cy = Math.cos(me.yaw);
  for (const o of riders) {
    if (o === me || !o.onR || o.speed < 5 || o.mode === RiderMode.CRASH) continue;
    const x = o.x - me.x;
    const z = o.z - me.z;
    const ahead = x * sy + z * cy;
    const wet = o.surface === Surf.WATER || o.surface === Surf.MUD ? 1 : 0.8 * rain;
    if (wet <= 0 || ahead < 0.8 || ahead > 6.5 || Math.abs(x * cy - z * sy) > 1.3 || Math.abs(o.y - me.y) > 2.5) continue;
    out.spray = Math.max(out.spray, wet * clamp01((o.speed - 4) / 9) * (1 - (ahead - 0.8) / 5.7));
  }
  return out;
}

export class Lens {
  readonly drops: Drop[] = [];
  private due = 0;
  private inside = false;
  private readonly rnd: () => number;
  private readonly a = T.uniformArray(Array.from({ length: DROPS }, () => new THREE.Vector4()), 'vec4');
  private readonly b = T.uniformArray(Array.from({ length: DROPS }, () => new THREE.Vector4()), 'vec4');
  private readonly count = T.uniform(0, 'int');
  private readonly aspect = T.uniform(16 / 9);

  constructor(rnd: () => number = Math.random) {
    this.rnd = rnd;
  }

  /** Something hits the lens. */
  hit(n: number, mud: number) {
    const R = this.rnd;
    for (; n > 0; n--) {
      if ((n < 1 && R() > n) || this.drops.length >= DROPS) return;
      const dirty = R() < mud;
      // the outer quarter on either side: whatever runs down there never crosses the rider or the trail
      const x = 0.025 + R() * 0.2;
      const big = R() * R();
      this.drops.push({ x: R() < 0.5 ? x : 1 - x, y: 0.05 + R() * 0.72, r: dirty ? 0.006 + 0.009 * big : 0.0115 + 0.0165 * big, mud: dirty, t: 0, rest: 0.12 + R() * 0.55, life: LAST * (0.7 + 0.3 * R()), seed: R(), v: 0 });
    }
  }
  /** into a creek: a handful at once, some of it mud */
  splash(power: number) {
    this.hit(2 + 4 * clamp01(power), 0.35);
  }
  clear() {
    this.drops.length = 0;
    this.write();
  }

  update(dt: number, s: Splash, aspect: number) {
    this.aspect.value = aspect;
    if (dt > 0) {
      if (s.creek > 0.15 && !this.inside) this.splash(s.creek);
      this.inside = s.creek > 0;
      const dirty = clamp01(s.spray) + 1.5 * clamp01(s.creek);
      this.due += dt * (2.1 * clamp01(s.rain) + 2.6 * dirty);
      if (this.due > 1) {
        this.hit(1, dirty > 0 ? (0.6 * dirty) / (dirty + s.rain) : 0);
        // not like clockwork
        this.due = -this.rnd();
      }
      for (const d of this.drops) {
        d.t += dt;
        if (d.t < d.rest) continue;
        // heavy ones run, small ones creep; now and then one hesitates
        const pull = (d.mud ? 0.2 : 0.75) * (d.r / 0.017) * (0.55 + 0.45 * Math.sin(d.t * 9 + d.seed * 40));
        d.v += (pull * 0.5 - d.v) * (1 - Math.exp(-dt * 6));
        d.y += d.v * dt;
        d.x += Math.sin(d.y * 60 + d.seed * 30) * d.v * dt * 0.1;
      }
      for (let i = this.drops.length - 1; i >= 0; i--) if (this.drops[i].t >= this.drops[i].life || this.drops[i].y > 1.03) this.drops.splice(i, 1);
    }
    this.write();
  }
  private write() {
    this.count.value = this.drops.length;
    this.drops.forEach((d, i) => {
      // it appears within two pictures, and at the end it dries up instead of fading
      const size = d.r * smoothstep(0, 0.035, d.t) * (1 - smoothstep(d.life - 0.45, d.life, d.t));
      (this.a.array[i] as THREE.Vector4).set(d.x, d.y, size, d.mud ? 1 : 0);
      (this.b.array[i] as THREE.Vector4).set(1 + Math.min(0.9, d.v * 3.2), d.seed, 0, 0);
    });
  }

  /**
   * Where the picture has to be looked up instead, and what lies on it: xy place, z how much light comes through, w share of mud. A drop
   * is a tiny wide-angle lens and shows the world upside down: that is why its lower edge is bright and its upper one dark.
   */
  bend(uv: N): N {
    return T.Fn(() => {
      const out = T.vec4(uv, 1, 0).toVar();
      T.If(this.count.greaterThan(0), () => {
        T.Loop({ start: T.int(0), end: this.count, type: 'int', condition: '<' }, ({ i }: { i: N }) => {
          const a = this.a.element(i).toVar();
          const b = this.b.element(i).toVar();
          const d = uv.sub(a.xy).mul(T.vec2(this.aspect, 1)).toVar();
          // drawn out upwards while it runs
          const tall = T.select(d.y.lessThan(0), b.x, T.float(1));
          const q = d.div(T.vec2(1, tall)).div(a.z.max(0.0001)).toVar();
          T.If(q.dot(q).lessThan(1.7), () => {
            const w = T.atan(q.y, q.x).toVar();
            const seed = b.y.mul(40);
            const edge = T.sin(w.mul(2).add(seed)).mul(0.07).add(T.sin(w.mul(3).sub(seed.mul(1.7))).mul(0.06)).add(T.select(a.w.greaterThan(0.5), T.sin(w.mul(5).add(seed.mul(3))).mul(0.05).add(T.sin(w.add(seed.mul(5))).mul(0.16)).add(T.sin(w.mul(9).add(seed.mul(11))).mul(0.03)), T.float(0))).add(1);
            const r = q.length().div(edge).toVar();
            // sharp: one pixel from out to in
            const soft = T.float(1.1).div(T.screenSize.y.mul(a.z).max(1)).toVar();
            const inside = falloff(T.float(1).sub(soft) as never, T.float(1).add(soft) as never, r).toVar();
            T.If(a.w.greaterThan(0.5), () => {
              out.w.assign(out.w.max(inside.mul(0.9)));
            }).Else(() => {
              const bulge = r.mul(r).toVar();
              const to = a.xy.sub(d.div(T.vec2(this.aspect, 1)).mul(bulge.mul(3.5).add(3))).clamp(0.002, 0.998);
              out.x.assign(T.mix(out.x, to.x, T.step(0.5, inside)));
              out.y.assign(T.mix(out.y, to.y, T.step(0.5, inside)));
              // darker towards the upper edge, a bright one below, and a glint of sky
              const shade = T.mix(1.08, T.mix(0.7, 1.45, q.y.mul(0.6).add(0.5).clamp(0, 1)), T.smoothstep(0.5, 1, r)).add(falloff(0.08, 0.26, q.sub(T.vec2(-0.3, -0.45)).length()).mul(0.7));
              out.z.mulAssign(T.mix(1, shade, inside));
            });
          });
        });
      });
      return out;
    })();
  }
}
