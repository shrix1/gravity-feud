/** Everything the graphics card needs to know about a mountain, computed once per track (in a worker). */
import { blur, HeightField } from './heightfield.ts';
import { clamp, clamp01, fbm2, noise2, ridged2, smoothstep } from './math.ts';
import type { World } from './world.ts';
import { distanceToTrail } from './world.ts';

export interface GroundMaps {
  /** half metre grid, RGBA8: normal x, normal z, sky visibility (big shapes), curvature */
  shape: Uint8Array;
  /** 1 m grid, RGBA8: trail edge distance, trail centre, wetness, rockiness */
  trail: Uint8Array;
  /** 1 m grid, RGBA8: canopy, grass cover, moss/litter mix, burnt */
  cover: Uint8Array;
  far: { nx: number; nz: number; x0: number; z0: number; cell: number; h: Float32Array; /** height of the lake in the valley, and metres of water above the ground (negative: dry) */ lake?: number; deep?: Float32Array };
}

export function buildMaps(w: World): GroundMaps {
  const { hf, nx1, nz1 } = w;
  const { nx, nz, data } = hf;
  const shape = new Uint8Array(nx * nz * 4);
  // broad sky visibility: how much lower this place is than its surroundings at two scales (on the 1 m grid)
  const h1 = new Float32Array(nx1 * nz1);
  for (let j = 0; j < nz1; j++) for (let i = 0; i < nx1; i++) h1[j * nx1 + i] = data[j * 2 * nx + i * 2];
  const s3 = blur(h1, nx1, nz1, 2, 2);
  const s12 = blur(h1, nx1, nz1, 9, 2);
  const vis = new Float32Array(nx1 * nz1);
  for (let k = 0; k < vis.length; k++) vis[k] = clamp01(1 - Math.max(0, s3[k] - h1[k]) * 0.75 - Math.max(0, s12[k] - h1[k]) * 0.14);
  for (let j = 0; j < nz; j++) {
    const jm = Math.max(0, j - 1) * nx;
    const jp = Math.min(nz - 1, j + 1) * nx;
    const r = j * nx;
    for (let i = 0; i < nx; i++) {
      const im = Math.max(0, i - 1);
      const ip = Math.min(nx - 1, i + 1);
      const dx = data[r + ip] - data[r + im];
      const dz = data[jp + i] - data[jm + i];
      const l = 1 / Math.sqrt(dx * dx + dz * dz + 1);
      const k = (r + i) * 4;
      shape[k] = Math.round((-dx * l * 0.5 + 0.5) * 255);
      shape[k + 1] = Math.round((-dz * l * 0.5 + 0.5) * 255);
      const q = Math.min(nz1 - 1, j >> 1) * nx1 + Math.min(nx1 - 1, i >> 1);
      shape[k + 2] = Math.round(vis[q] * 255);
      const c = data[r + ip] + data[r + im] + data[jp + i] + data[jm + i] - 4 * data[r + i];
      shape[k + 3] = clamp(Math.round(128 + c * 420), 0, 255);
    }
  }
  const trail = new Uint8Array(nx1 * nz1 * 4);
  const cover = new Uint8Array(nx1 * nz1 * 4);
  const d = new Float32Array(nx1 * nz1).fill(1e9);
  distanceToTrail(w, d);
  const seed = w.def.seed;
  for (let j = 0; j < nz1; j++)
    for (let i = 0; i < nx1; i++) {
      const k = j * nx1 + i;
      trail[k * 4] = w.edge[k];
      trail[k * 4 + 1] = w.centre[k];
      trail[k * 4 + 2] = w.wet[k];
      trail[k * 4 + 3] = w.rock[k];
      const z = w.zone[k];
      const x = hf.x0 + i;
      const zz = hf.z0 + j;
      // meadow 0, forest 1, oldgrowth 2, burn 3, cliff 4, ravine 5, arena 6, canyon 7, ridge 8, scree 9, village 10, orchard 11
      const open = z === 7 ? 0.45 : z === 0 || z === 6 ? 1 : z === 3 ? 0.62 : z === 4 ? 0.42 : z === 8 ? 0.8 : z === 10 || z === 11 ? 0.9 : 0.08;
      const n = 0.5 + 0.5 * fbm2(x / 23, zz / 23, 3, seed + 301);
      // (also on the outer metres of the trail, for where the meadow creeps in; the shader decides how far)
      const grass = clamp01(open * 1.25 * smoothstep(0.12, 0.55, n + open * 0.3)) * (w.edge[k] > 128 && w.centre[k] < 8 ? 0.8 : smoothstep(0.1, 1.6, d[k]));
      cover[k * 4] = w.canopy[k];
      cover[k * 4 + 1] = Math.round(255 * grass);
      cover[k * 4 + 2] = Math.round(255 * clamp01(0.5 + 0.75 * noise2(x / 14, zz / 14, seed + 311) + (z === 2 || z === 5 ? 0.3 : 0)));
      const snowy = w.def.biome === 'highline';
      cover[k * 4 + 3] = z === 3 ? Math.round(255 * clamp01(0.45 + 0.6 * n)) : snowy && z === 8 ? Math.round(255 * clamp01(0.42 + 1.05 * n)) : snowy && z === 9 ? Math.round(255 * clamp01((n - 0.52) * 3.4)) : 0;
    }
  // soften steps between zones
  for (const ch of [1, 3]) {
    const f = new Float32Array(nx1 * nz1);
    for (let k = 0; k < f.length; k++) f[k] = cover[k * 4 + ch];
    const s = blur(f, nx1, nz1, 2, 1);
    for (let k = 0; k < f.length; k++) cover[k * 4 + ch] = Math.round(s[k]);
  }
  return { shape, trail, cover, far: farLand(w) };
}

/** The land around the course: a valley and big mountains behind it, coarse, only ever seen from afar. */
function farLand(w: World): GroundMaps['far'] {
  const { hf } = w;
  const cell = 32;
  const R = 7200;
  const cx = (hf.x0 + hf.x1) / 2;
  const cz = (hf.z0 + hf.z1) / 2;
  const nx = Math.ceil((2 * R) / cell) + 1;
  const nz = Math.ceil((2 * R + 2400) / cell) + 1;
  const x0 = Math.floor((cx - R) / cell) * cell;
  const z0 = Math.floor((cz - R - 1200) / cell) * cell;
  const h = new Float32Array(nx * nz);
  const deep = new Float32Array(nx * nz).fill(-40);
  const seed = w.def.seed + 900;
  // the course runs out onto the valley floor; it does not end on a table above it
  const floor = Math.min(hf.h(hf.x0, hf.z1), hf.h(hf.x1, hf.z1), hf.h(cx, hf.z1)) - 5;
  const biome = w.def.biome;
  // a long lake across the valley, right where you look on the way down
  const lake = biome === 'canyon' ? undefined : floor - 17;
  const lx = cx + 420 * noise2(3.7, 1.1, seed + 12);
  const lz = hf.z1 + 1050;
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      const x = x0 + i * cell;
      const z = z0 + j * cell;
      const qx = clamp(x, hf.x0, hf.x1);
      const qz = clamp(z, hf.z0, hf.z1);
      const dx = x - qx;
      const dz = z - qz;
      const d = Math.hypot(dx, dz);
      const edge = hf.h(qx, qz);
      if (d === 0) {
        h[j * nx + i] = edge - 9;
        continue;
      }
      // the home mountain keeps falling away, then the valley, then the other side
      const up = dz < 0 ? smoothstep(0, 900, -dz) : 0;
      const slope = edge - d * (0.2 + 0.06 * noise2(x / 700, z / 700, seed)) * (1 - up) + up * 340 * ridged2(x / 1500, z / 1500, 4, seed + 3);
      // two octaves: anything finer comes close to the 32 m grid and turns into corrugated iron
      const rough = 28 * fbm2(x / 290, z / 290, 2, seed + 1) * smoothstep(0, 220, d);
      const roll = fbm2(x / 500, z / 500, 3, seed + 2);
      let valley = floor + 18 * roll * smoothstep(60, 700, d);
      // the coast ranges are one wooded hill behind the other, not a plain
      if (biome === 'evergreen') valley += 150 * smoothstep(350, 1500, d) * Math.pow(Math.max(0, fbm2(x / 1150, z / 1150, 3, seed + 21) + 0.42), 1.25);
      // where the course has cut deeper than the valley, the land comes down to meet it instead of ending in a wall
      valley -= Math.max(0, valley - (edge - 4)) * (1 - smoothstep(0, 760, d));
      // rounded where the slope meets the floor
      const a = slope + rough;
      const k = 26;
      const mixv = clamp(0.5 + (0.5 * (a - valley)) / k, 0, 1);
      const near = valley + (a - valley) * mixv + k * mixv * (1 - mixv);
      const m = smoothstep(1300, 4200, d + 500 * noise2(x / 1800, z / 1800, seed + 7));
      const peaks = biome === 'canyon'
        ? 190 * smoothstep(0.42, 0.55, ridged2(x / 1700, z / 1700, 3, seed + 5)) + 90 * smoothstep(0.55, 0.62, ridged2(x / 900, z / 900, 3, seed + 6))
        : (biome === 'highline' ? 620 : 470) * Math.pow(ridged2(x / 2600, z / 2600, 5, seed + 5, 0.42), 1.2);
      let y = near + m * peaks;
      if (lake !== undefined) {
        const rr = Math.hypot((x - lx) / 1500, (z - lz) / 640) + 0.34 * fbm2(x / 640, z / 640, 3, seed + 11);
        // metres outside the shore; the banks rise gently, the bed falls away
        const e = (rr - 1) * 640;
        const bank = lake + (e > 0 ? e * 0.085 : Math.max(-16, e * 0.12));
        const u = clamp(0.5 + (0.5 * (bank - y)) / 9, 0, 1);
        y = bank + (y - bank) * u - 9 * u * (1 - u);
        if (e < 90) deep[j * nx + i] = Math.max(-40, lake - y);
      }
      h[j * nx + i] = y;
    }
  return { nx, nz, x0, z0, cell, h, lake, deep: lake === undefined ? undefined : deep };
}

export const packHeightField = (h: HeightField) => ({ nx: h.nx, nz: h.nz, x0: h.x0, z0: h.z0, cell: h.cell, data: h.data });
export const unpackHeightField = (p: ReturnType<typeof packHeightField>) => new HeightField(p.nx, p.nz, p.x0, p.z0, p.cell, p.data);
