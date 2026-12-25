/** Regular height grid. Rendering uploads `data` to the GPU, physics samples the same numbers, so what you see is what you hit. */
export class HeightField {
  readonly data: Float32Array;
  readonly nx: number;
  readonly nz: number;
  readonly x0: number;
  readonly z0: number;
  readonly cell: number;
  constructor(nx: number, nz: number, x0: number, z0: number, cell: number, data?: Float32Array) {
    this.nx = nx;
    this.nz = nz;
    this.x0 = x0;
    this.z0 = z0;
    this.cell = cell;
    this.data = data ?? new Float32Array(nx * nz);
  }

  get x1() {
    return this.x0 + (this.nx - 1) * this.cell;
  }
  get z1() {
    return this.z0 + (this.nz - 1) * this.cell;
  }
  inside(x: number, z: number, m = 0) {
    return x >= this.x0 + m && z >= this.z0 + m && x <= this.x1 - m && z <= this.z1 - m;
  }

  /** bilinear, clamped at the borders */
  h(x: number, z: number): number {
    let u = (x - this.x0) / this.cell;
    let v = (z - this.z0) / this.cell;
    const mx = this.nx - 1.001;
    const mz = this.nz - 1.001;
    u = u < 0 ? 0 : u > mx ? mx : u;
    v = v < 0 ? 0 : v > mz ? mz : v;
    const i = u | 0;
    const j = v | 0;
    const fu = u - i;
    const fv = v - j;
    const k = j * this.nx + i;
    const d = this.data;
    const a = d[k];
    const b = d[k + 1];
    const c = d[k + this.nx];
    const e = d[k + this.nx + 1];
    return a + (b - a) * fu + (c - a) * fv + (a - b - c + e) * fu * fv;
  }

  /** Catmull-Rom, for upsampling coarse grids without visible creases */
  hCubic(x: number, z: number): number {
    let u = (x - this.x0) / this.cell;
    let v = (z - this.z0) / this.cell;
    const mx = this.nx - 1.001;
    const mz = this.nz - 1.001;
    u = u < 0 ? 0 : u > mx ? mx : u;
    v = v < 0 ? 0 : v > mz ? mz : v;
    const i = u | 0;
    const j = v | 0;
    const t = u - i;
    const s = v - j;
    const d = this.data;
    const nx = this.nx;
    const nz = this.nz;
    let out = 0;
    const s2 = s * s;
    const s3 = s2 * s;
    const t2 = t * t;
    const t3 = t2 * t;
    const wz0 = -0.5 * s3 + s2 - 0.5 * s;
    const wz1 = 1.5 * s3 - 2.5 * s2 + 1;
    const wz2 = -1.5 * s3 + 2 * s2 + 0.5 * s;
    const wz3 = 0.5 * s3 - 0.5 * s2;
    const wx0 = -0.5 * t3 + t2 - 0.5 * t;
    const wx1 = 1.5 * t3 - 2.5 * t2 + 1;
    const wx2 = -1.5 * t3 + 2 * t2 + 0.5 * t;
    const wx3 = 0.5 * t3 - 0.5 * t2;
    const i0 = i > 0 ? i - 1 : 0;
    const i2 = i + 1;
    const i3 = i + 2 < nx ? i + 2 : nx - 1;
    for (let q = 0; q < 4; q++) {
      let jj = j - 1 + q;
      jj = jj < 0 ? 0 : jj >= nz ? nz - 1 : jj;
      const r = jj * nx;
      const row = d[r + i0] * wx0 + d[r + i] * wx1 + d[r + i2] * wx2 + d[r + i3] * wx3;
      out += row * (q === 0 ? wz0 : q === 1 ? wz1 : q === 2 ? wz2 : wz3);
    }
    return out;
  }

  /** Unit normal from central differences over +-e metres */
  normal(x: number, z: number, o: { x: number; y: number; z: number }, e = 0.5) {
    const dx = (this.h(x + e, z) - this.h(x - e, z)) / (2 * e);
    const dz = (this.h(x, z + e) - this.h(x, z - e)) / (2 * e);
    const l = 1 / Math.sqrt(dx * dx + 1 + dz * dz);
    o.x = -dx * l;
    o.y = l;
    o.z = -dz * l;
    return o;
  }
}

/**
 * Fill the holes of a sparse grid smoothly (pull-push). `val` holds weighted sums on entry; cells with weight 0 get values
 * from ever coarser averages of their surroundings.
 */
export function pullPush(val: Float32Array, wgt: Float32Array, nx: number, nz: number): Float32Array {
  type L = { v: Float32Array; w: Float32Array; nx: number; nz: number };
  const levels: L[] = [{ v: val.slice(), w: wgt.slice(), nx, nz }];
  while (levels[levels.length - 1].nx > 2 || levels[levels.length - 1].nz > 2) {
    const a = levels[levels.length - 1];
    const mx = Math.max(1, Math.ceil(a.nx / 2));
    const mz = Math.max(1, Math.ceil(a.nz / 2));
    const v = new Float32Array(mx * mz);
    const w = new Float32Array(mx * mz);
    for (let j = 0; j < a.nz; j++)
      for (let i = 0; i < a.nx; i++) {
        const k = j * a.nx + i;
        const q = (j >> 1) * mx + (i >> 1);
        const ww = Math.min(1, a.w[k]);
        if (a.w[k] > 0) v[q] += (a.v[k] / a.w[k]) * ww;
        w[q] += ww;
      }
    levels.push({ v, w, nx: mx, nz: mz });
    if (mx === 1 && mz === 1) break;
  }
  const top = levels[levels.length - 1];
  let cur = new Float32Array(top.nx * top.nz);
  let sum = 0;
  let sw = 0;
  for (let i = 0; i < cur.length; i++) {
    sum += top.v[i];
    sw += top.w[i];
  }
  const mean = sw > 0 ? sum / sw : 0;
  for (let i = 0; i < cur.length; i++) cur[i] = top.w[i] > 0 ? top.v[i] / top.w[i] : mean;
  let cx = top.nx;
  let cz = top.nz;
  for (let l = levels.length - 2; l >= 0; l--) {
    const a = levels[l];
    const out = new Float32Array(a.nx * a.nz);
    for (let j = 0; j < a.nz; j++) {
      const v = Math.min(cz - 1, Math.max(0, (j - 0.5) / 2));
      const j0 = Math.floor(v);
      const j1 = Math.min(cz - 1, j0 + 1);
      const fv = v - j0;
      for (let i = 0; i < a.nx; i++) {
        const u = Math.min(cx - 1, Math.max(0, (i - 0.5) / 2));
        const i0 = Math.floor(u);
        const i1 = Math.min(cx - 1, i0 + 1);
        const fu = u - i0;
        const up =
          (cur[j0 * cx + i0] * (1 - fu) + cur[j0 * cx + i1] * fu) * (1 - fv) + (cur[j1 * cx + i0] * (1 - fu) + cur[j1 * cx + i1] * fu) * fv;
        const k = j * a.nx + i;
        const w = Math.min(1, a.w[k]);
        out[k] = a.w[k] > 0 ? (a.v[k] / a.w[k]) * w + up * (1 - w) : up;
      }
    }
    cur = out;
    cx = a.nx;
    cz = a.nz;
  }
  return cur;
}

/** Separable box blur, repeated: close to a gaussian. Radius in cells. */
export function blur(data: Float32Array, nx: number, nz: number, r: number, times = 2): Float32Array {
  let a = data;
  for (let t = 0; t < times; t++) {
    const b = new Float32Array(nx * nz);
    const n = 2 * r + 1;
    for (let j = 0; j < nz; j++) {
      const o = j * nx;
      let s = 0;
      for (let i = -r; i <= r; i++) s += a[o + Math.min(nx - 1, Math.max(0, i))];
      for (let i = 0; i < nx; i++) {
        b[o + i] = s / n;
        s += a[o + Math.min(nx - 1, i + r + 1)] - a[o + Math.max(0, i - r)];
      }
    }
    const c = new Float32Array(nx * nz);
    for (let i = 0; i < nx; i++) {
      let s = 0;
      for (let j = -r; j <= r; j++) s += b[Math.min(nz - 1, Math.max(0, j)) * nx + i];
      for (let j = 0; j < nz; j++) {
        c[j * nx + i] = s / n;
        s += b[Math.min(nz - 1, j + r + 1) * nx + i] - b[Math.max(0, j - r) * nx + i];
      }
    }
    a = c;
  }
  return a;
}
