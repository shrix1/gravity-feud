/** Falling bodies and bikes: points joined by sticks, dropped on the real ground. Looks only; the race ignores it. */
import * as THREE from 'three/webgpu';
import type { Ground } from '../../shared/ground.ts';

export class Verlet {
  readonly p: Float64Array;
  readonly q: Float64Array;
  readonly rad: Float64Array;
  readonly n: number;
  private readonly sticks: { a: number; b: number; l: number; s: number; min: boolean }[] = [];
  private readonly nrm = { x: 0, y: 1, z: 0 };
  /** loudest contact since last asked, for sounds and dust */
  thump = 0;
  /** told about every point that drags over the ground: which, how fast (m/s), and on what (see Ground.hit) */
  onDrag: ((i: number, vx: number, vy: number, vz: number, hit: number) => void) | null = null;

  constructor(n: number) {
    this.n = n;
    this.p = new Float64Array(n * 3);
    this.q = new Float64Array(n * 3);
    this.rad = new Float64Array(n).fill(0.07);
  }
  put(i: number, pos: THREE.Vector3, vel: THREE.Vector3, dt: number) {
    this.p.set([pos.x, pos.y, pos.z], i * 3);
    this.q.set([pos.x - vel.x * dt, pos.y - vel.y * dt, pos.z - vel.z * dt], i * 3);
  }
  get(i: number, o: THREE.Vector3) {
    return o.set(this.p[i * 3], this.p[i * 3 + 1], this.p[i * 3 + 2]);
  }
  /** keep two points their current distance apart; `min` only stops them getting closer than `s` of it */
  stick(a: number, b: number, s = 1, min = false) {
    const d = Math.hypot(this.p[a * 3] - this.p[b * 3], this.p[a * 3 + 1] - this.p[b * 3 + 1], this.p[a * 3 + 2] - this.p[b * 3 + 2]);
    this.sticks.push({ a, b, l: d, s, min });
  }
  reset() {
    this.sticks.length = 0;
  }
  step(g: Ground, dt: number, grip: number, bounce: number) {
    const { p, q, n } = this;
    for (let i = 0; i < n * 3; i += 3) {
      for (let k = 0; k < 3; k++) {
        const v = (p[i + k] - q[i + k]) * 0.9985;
        q[i + k] = p[i + k];
        p[i + k] += v + (k === 1 ? -9.81 * dt * dt : 0);
      }
    }
    for (let it = 0; it < 5; it++) {
      for (const s of this.sticks) {
        const a = s.a * 3;
        const b = s.b * 3;
        const dx = p[b] - p[a];
        const dy = p[b + 1] - p[a + 1];
        const dz = p[b + 2] - p[a + 2];
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
        const want = s.min ? s.l * s.s : s.l;
        if (s.min && d > want) continue;
        const k = ((d - want) / d) * 0.5 * (s.min ? 1 : s.s);
        p[a] += dx * k;
        p[a + 1] += dy * k;
        p[a + 2] += dz * k;
        p[b] -= dx * k;
        p[b + 1] -= dy * k;
        p[b + 2] -= dz * k;
      }
    }
    for (let i = 0; i < n; i++) {
      const k = i * 3;
      const h = g.height(p[k], p[k + 2], p[k + 1] + 0.2) + this.rad[i];
      const deck = g.hit === 3;
      // (a root is wood)
      const hit = g.hit === 1 && !g.stone ? 2 : g.hit;
      if (p[k + 1] < h) {
        const N = this.nrm;
        if (deck) {
          N.x = N.z = 0;
          N.y = 1;
        } else g.normal(p[k], p[k + 2], N);
        let vx = p[k] - q[k];
        let vy = p[k + 1] - q[k + 1];
        let vz = p[k + 2] - q[k + 2];
        const vn = vx * N.x + vy * N.y + vz * N.z;
        const pen = (h - p[k + 1]) * N.y;
        p[k] += N.x * pen;
        p[k + 1] += N.y * pen;
        p[k + 2] += N.z * pen;
        if (vn < 0) {
          this.thump = Math.max(this.thump, -vn / dt);
          vx -= N.x * vn;
          vy -= N.y * vn;
          vz -= N.z * vn;
          const t = Math.max(0, 1 - grip);
          q[k] = p[k] - vx * t + N.x * vn * bounce;
          q[k + 1] = p[k + 1] - vy * t + N.y * vn * bounce;
          q[k + 2] = p[k + 2] - vz * t + N.z * vn * bounce;
        }
        this.onDrag?.(i, vx / dt, vy / dt, vz / dt, hit);
      }
      g.eachSolid(p[k], p[k + 2], (o) => {
        if (p[k + 1] > o.y + o.h) return;
        const dx = p[k] - o.x;
        const dz = p[k + 2] - o.z;
        const m = o.r + this.rad[i];
        const d2 = dx * dx + dz * dz;
        if (d2 > m * m || d2 < 1e-8) return;
        const d = Math.sqrt(d2);
        p[k] = o.x + (dx / d) * m;
        p[k + 2] = o.z + (dz / d) * m;
      });
    }
  }
}
