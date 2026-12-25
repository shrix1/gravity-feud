/**
 * Static models: downloads photoscans (CC0, polyhaven.com) and turns them into small game files.
 *   public/assets/{rocks,props}/<id>.glb   geometry only, nodes LOD0 LOD1 LOD2, quantised + EXT_meshopt_compression
 *   public/assets/{rocks,props}/<set>_{color,normal,orm}.ktx2   shared by every piece cut from the same scan
 *   public/assets/{rocks,props}.json
 * node tools/assets/models.mjs <evergreen|props|canyon|highline|all|id...>
 * Note: quantisation puts a scale/offset on each LOD node, so apply node.matrixWorld when taking the geometry.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { meshopt } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

const SCRATCH = process.env.GF_SCRATCH ?? '/private/tmp/claude-501/s/528686449658/scratchpad';
const KTX = `${SCRATCH}/tools/bin/ktx`;
const DL = `${SCRATCH}/models/dl`;
const WORK = `${SCRATCH}/models/work`;
const PUB = new URL('../../public/', import.meta.url).pathname;
const MANIFEST = `${SCRATCH}/research-assets/manifest.json`;

const ROCK_LODS = { rockL: [6000, 1200, 220], cliff: [6500, 1200, 220], rockM: [1800, 450, 110], rockS: [500, 140, 40] };
const PROP_LODS = [5000, 1000, 240];

/** src = polyhaven id, pick = node name (regex), part = connected component(s) of it, scale = uniform */
const rock = (id, kind, biome, src, o = {}) => ({ id, kind, biome, src, dir: 'rocks', mat: 'rock', sink: 0.08, ...o });
const prop = (id, src, mat, o = {}) => ({ id, kind: 'prop', biome: ['evergreen', 'canyon', 'highline'], src, dir: 'props', mat, sink: 0, size: 512, ...o });
const E = ['evergreen'];
const EH = ['evergreen', 'highline'];
const C = ['canyon'];
const H = ['highline'];
const m1 = (n) => new RegExp(`set_01_rock0${n}$`);
const m2 = (n) => new RegExp(`set_02_rock${n}$`);

const PIER = { set: 'pier', atlas: ['modular_wooden_pier_planks', 'modular_wooden_pier_poles'], size: 768 };

export const ASSETS = {
  evergreen: [
    rock('boulder_big_a', 'rockL', E, 'boulder_01', { scale: 2.3, reproject: [1, 2] }),
    rock('boulder_moss_b', 'rockL', E, 'rock_moss_set_01', { pick: m1(4), scale: 1.45 }),
    rock('boulder_moss_c', 'rockL', E, 'rock_moss_set_01', { pick: m1(1), scale: 1.3 }),
    rock('cliff_face_a', 'cliff', EH, 'rock_face_01', { scale: 1.7, sink: 0.06 }),
    rock('cliff_face_b', 'cliff', EH, 'rock_face_02', { scale: 2.0, sink: 0.06 }),
    rock('stone_med_a', 'rockM', EH, 'rock_moss_set_02', { pick: m2('13'), scale: 0.7 }),
    rock('stone_med_b', 'rockM', EH, 'rock_moss_set_02', { pick: m2('11'), scale: 0.65 }),
    rock('stone_med_c', 'rockM', EH, 'rock_moss_set_02', { pick: m2('12'), scale: 0.75 }),
    rock('stone_med_d', 'rockM', E, 'rock_moss_set_01', { pick: m1(3), scale: 0.6 }),
    rock('stone_small_a', 'rockS', EH, 'rock_moss_set_02', { pick: m2('08'), scale: 0.32 }),
    rock('stone_small_b', 'rockS', EH, 'rock_moss_set_02', { pick: m2('09'), scale: 0.24 }),
    rock('stone_small_c', 'rockS', EH, 'rock_moss_set_02', { pick: m2('10'), scale: 0.22 }),
    rock('stone_small_d', 'rockS', EH, 'rock_moss_set_02', { pick: m2('07'), scale: 0.26 }),
  ],
  props: [
    // pier kit: one texture set (planks | poles side by side) for every piece
    prop('pier_plank', 'modular_wooden_pier', 'wood', { pick: /pier_planks$/, part: 0, lods: [760, 160, 40], ...PIER }),
    prop('pier_deck', 'modular_wooden_pier', 'wood', { pick: /pier_planks$/, lods: [5000, 1000, 240], ...PIER }),
    prop('pier_post', 'modular_wooden_pier', 'wood', { pick: /pier_poles$/, part: 1, lods: [830, 200, 40], col: 'cylinder', ...PIER }),
    prop('pier_beam', 'modular_wooden_pier', 'wood', { pick: /section_01$/, mat1: /poles/, part: 1, lods: [900, 200, 40], ...PIER }),
    prop('pier_section', 'modular_wooden_pier', 'wood', { pick: /section_02$/, lods: [5000, 1100, 300], col: 'none', ...PIER }),
    prop('tyre_old', 'old_tyre', 'plastic', { lods: [2880, 900, 300] }),
    prop('crate_a', 'wooden_crate_01', 'wood'),
    prop('crate_b', 'wooden_crate_02', 'wood'),
    prop('barrel_steel', 'barrel_03', 'metal', { lods: [1473, 600, 320], col: 'cylinder' }),
    prop('barrel_wood', 'wine_barrel_01', 'wood', { col: 'cylinder', lathe: { 1: [24, 11], 2: [16, 7] } }),
    prop('picnic_table', 'wooden_picnic_table', 'wood'),
    prop('bench_painted', 'painted_wooden_bench', 'wood', { lods: [630, 400, 120] }),
    prop('barrier_concrete', 'concrete_road_barrier_02', 'rock'),
    prop('ladder_wood', 'wooden_ladder', 'wood'),
    prop('megaphone', 'Megaphone_01', 'plastic', { col: 'none', prune: true, lods: [5000, 1600, 500] }),
    prop('generator', 'portable_generator', 'metal', { sloppy: true, lods: [5000, 1600, 400] }),
  ],
  canyon: [
    rock('canyon_boulder_a', 'rockL', C, 'namaqualand_boulder_03', { scale: 1.3 }),
    rock('canyon_boulder_b', 'rockL', C, 'namaqualand_boulder_04', { scale: 1.45 }),
    rock('canyon_boulder_c', 'rockL', C, 'namaqualand_boulder_02', { scale: 1.6, reproject: [1, 2] }),
    rock('canyon_cliff_a', 'cliff', C, 'namaqualand_cliff_01', { scale: 1.0, reproject: [1, 2] }),
    rock('canyon_cliff_b', 'cliff', C, 'namaqualand_cliff_02', { scale: 0.85, lods: [7000, 1400, 260], reproject: [1, 2] }),
    rock('canyon_med_a', 'rockM', C, 'namaqualand_boulder_03', { scale: 0.45, rot: ['y', 140] }),
    rock('canyon_med_b', 'rockM', C, 'namaqualand_boulder_04', { scale: 0.5, rot: ['y', 200] }),
    rock('canyon_med_c', 'rockM', C, 'namaqualand_boulder_03', { scale: 0.36, rot: ['x', 90] }),
    rock('canyon_med_d', 'rockM', C, 'namaqualand_boulder_04', { scale: 0.34, rot: ['x', 90] }),
    rock('canyon_small_a', 'rockS', C, 'namaqualand_rocks_01', { pick: /_a$/, scale: 1.8, set: 'namaqualand_rocks', size: 512 }),
    rock('canyon_small_b', 'rockS', C, 'namaqualand_rocks_01', { pick: /_b$/, scale: 2.0, set: 'namaqualand_rocks', size: 512 }),
    rock('canyon_small_c', 'rockS', C, 'namaqualand_rocks_01', { pick: /_c$/, scale: 2.1, set: 'namaqualand_rocks', size: 512 }),
    rock('canyon_small_d', 'rockS', C, 'namaqualand_rocks_01', { pick: /_d$/, scale: 1.9, set: 'namaqualand_rocks', size: 512 }),
  ],
  // also highline (listed under evergreen): cliff_face_a, cliff_face_b, stone_med_a..c, stone_small_a..d
  highline: [
    rock('highline_boulder_a', 'rockL', H, 'namaqualand_boulder_05', { scale: 2.5, reproject: [2] }),
    rock('highline_boulder_b', 'rockL', H, 'rock_moss_set_02', { pick: m2('13'), scale: 1.7 }),
    rock('highline_boulder_c', 'rockL', H, 'rock_moss_set_02', { pick: m2('11'), scale: 1.55 }),
    rock('highline_crag', 'cliff', H, 'mountainside', { scale: 1.0, lods: [7000, 1400, 260], reproject: [1, 2] }),
    rock('highline_med_d', 'rockM', H, 'namaqualand_boulder_05', { scale: 0.9, rot: ['y', 150], reproject: [2] }),
  ],
};

// ---------------------------------------------------------------- download
const manifest = JSON.parse(readFileSync(MANIFEST));
const entry = (id) => manifest.entries.find((e) => e.id === id);
const fetched = new Set();
async function download(id) {
  if (fetched.has(id)) return;
  const prefix = `models/${id}/1k/`;
  for (const f of entry(id).files.filter((f) => f.path.startsWith(prefix))) {
    const dest = path.join(DL, id, f.path.slice(prefix.length));
    if (dest.includes('..')) throw new Error(`bad path ${f.path}`);
    if (existsSync(dest) && statSync(dest).size === f.bytes) continue;
    mkdirSync(path.dirname(dest), { recursive: true });
    const r = await fetch(f.url, { headers: { 'user-agent': 'asset-fetch/1.0' } });
    if (!r.ok) throw new Error(`${r.status} ${f.url}`);
    const buf = Buffer.from(await r.arrayBuffer());
    if (f.md5 && createHash('md5').update(buf).digest('hex') !== f.md5) throw new Error(`md5 ${f.url}`);
    writeFileSync(dest, buf);
  }
  fetched.add(id);
}

// ---------------------------------------------------------------- geometry
await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const docs = new Map();
async function source(id) {
  if (!docs.has(id)) {
    await download(id);
    docs.set(id, await io.read(path.join(DL, id, readdirSync(path.join(DL, id)).find((f) => f.endsWith('.gltf')))));
  }
  return docs.get(id);
}

/** all triangles of the picked nodes, in world space, as unindexed-then-welded arrays; `slot` = material name per vertex */
function gather(doc, pick, mat1) {
  const tris = [];
  let overflow = 0;
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh || (pick && !pick.test(node.getName()))) continue;
    const M = node.getWorldMatrix();
    for (const prim of mesh.listPrimitives()) {
      const P = prim.getAttribute('POSITION');
      const N = prim.getAttribute('NORMAL');
      const T = prim.getAttribute('TEXCOORD_0');
      const I = prim.getIndices();
      const mat = prim.getMaterial().getName();
      if (mat1 && !mat1.test(mat)) continue;
      const v = [];
      for (let k = 0; k < P.getCount(); k++) {
        const p = P.getElement(k, []);
        const n = N.getElement(k, []);
        const wp = [0, 1, 2].map((r) => M[r] * p[0] + M[4 + r] * p[1] + M[8 + r] * p[2] + M[12 + r]);
        const wn = [0, 1, 2].map((r) => M[r] * n[0] + M[4 + r] * n[1] + M[8 + r] * n[2]);
        const l = Math.hypot(...wn) || 1;
        v.push({ p: wp, n: wn.map((x) => x / l), t: T.getElement(k, []), m: mat });
      }
      for (let k = 0; k < I.getCount(); k += 3) {
        let t = [v[I.getScalar(k)], v[I.getScalar(k + 1)], v[I.getScalar(k + 2)]];
        // game textures are loaded clamped: bring tiled islands back into 0..1
        for (const q of [0, 1]) {
          const off = Math.floor(Math.min(t[0].t[q], t[1].t[q], t[2].t[q]) + 0.002);
          t = t.map((x) => {
            const uv = [...x.t];
            uv[q] = Math.min(1, Math.max(0, uv[q] - off));
            if (x.t[q] - off > 1.01) overflow++;
            return { ...x, t: uv };
          });
        }
        tris.push(t);
      }
    }
  }
  if (!tris.length) throw new Error(`nothing matched ${pick}`);
  if (overflow) console.log(`  clamped ${overflow} UV corners that cross a tile edge`);
  return tris;
}

/** connected components by shared position, biggest first */
export function components(tris) {
  const parent = [];
  const find = (a) => {
    while (parent[a] !== a) a = parent[a] = parent[parent[a]];
    return a;
  };
  const ids = new Map();
  const idOf = (v) => {
    const k = v.p.map((x) => Math.round(x * 2000)).join();
    let i = ids.get(k);
    if (i === undefined) {
      ids.set(k, (i = parent.length));
      parent.push(i);
    }
    return i;
  };
  const t = tris.map((tri) => tri.map(idOf));
  for (const [a, b, c] of t) {
    parent[find(b)] = find(a);
    parent[find(c)] = find(a);
  }
  const groups = new Map();
  t.forEach(([a], k) => {
    const r = find(a);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(tris[k]);
  });
  return [...groups.values()].sort((a, b) => b.length - a.length);
}

const bounds = (tris) => {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const t of tris) for (const v of t) for (let q = 0; q < 3; q++) (min[q] = Math.min(min[q], v.p[q])), (max[q] = Math.max(max[q], v.p[q]));
  return { min, max, size: max.map((x, q) => x - min[q]) };
};

function weld(tris) {
  const map = new Map();
  const verts = [];
  const idx = new Uint32Array(tris.length * 3);
  tris.forEach((t, i) =>
    t.forEach((v, j) => {
      const k = `${v.p.map((x) => Math.round(x * 1e5))}|${v.n.map((x) => Math.round(x * 500))}|${v.t.map((x) => Math.round(x * 8192))}`;
      let n = map.get(k);
      if (n === undefined) {
        map.set(k, (n = verts.length));
        verts.push(v);
      }
      idx[i * 3 + j] = n;
    }),
  );
  return { pos: new Float32Array(verts.flatMap((v) => v.p)), nrm: new Float32Array(verts.flatMap((v) => v.n)), uv: new Float32Array(verts.flatMap((v) => v.t)), idx };
}

function simplify(g, target, prune) {
  if (g.idx.length <= target * 3) return g.idx;
  const attr = new Float32Array((g.pos.length / 3) * 5);
  for (let i = 0; i < g.pos.length / 3; i++) attr.set([g.nrm[i * 3], g.nrm[i * 3 + 1], g.nrm[i * 3 + 2], g.uv[i * 2], g.uv[i * 2 + 1]], i * 5);
  const run = (flags) => MeshoptSimplifier.simplifyWithAttributes(g.idx, g.pos, 3, attr, 5, [0.5, 0.5, 0.5, 0.4, 0.4], null, target * 3, 1.0, flags)[0];
  // seams are kept when the target is reachable that way, otherwise let the simplifier cross them
  let out = run(prune ? ['Prune'] : []);

  if (out.length > target * 3 * 1.2) out = run(['Permissive']);
  if (out.length > target * 3 * 1.2) out = run(['Permissive', 'Prune']);
  return out;
}

function compact(g, idx) {
  const remap = new Map();
  const out = new Uint32Array(idx.length);
  for (let i = 0; i < idx.length; i++) {
    let n = remap.get(idx[i]);
    if (n === undefined) remap.set(idx[i], (n = remap.size));
    out[i] = n;
  }
  const take = (src, c) => {
    const a = new Float32Array(remap.size * c);
    for (const [o, n] of remap) for (let q = 0; q < c; q++) a[n * c + q] = src[o * c + q];
    return a;
  };
  return { pos: take(g.pos, 3), nrm: take(g.nrm, 3), uv: take(g.uv, 2), idx: remap.size > 65535 ? out : new Uint16Array(out) };
}

/** normals of a coarse LOD follow its own shape, or crevice normals of the scan leave black patches */
function renormal(g, keep = 0.3) {
  const key = (i) => `${Math.round(g.pos[i * 3] * 1e4)},${Math.round(g.pos[i * 3 + 1] * 1e4)},${Math.round(g.pos[i * 3 + 2] * 1e4)}`;
  const sum = new Map();
  const keys = Array.from({ length: g.pos.length / 3 }, (_, i) => key(i));
  for (let t = 0; t < g.idx.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((j) => g.idx[t + j]);
    const u = [0, 1, 2].map((q) => g.pos[b * 3 + q] - g.pos[a * 3 + q]);
    const v = [0, 1, 2].map((q) => g.pos[c * 3 + q] - g.pos[a * 3 + q]);
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    for (const i of [a, b, c]) {
      const s = sum.get(keys[i]) ?? sum.set(keys[i], [0, 0, 0]).get(keys[i]);
      for (let q = 0; q < 3; q++) s[q] += n[q];
    }
  }
  const nrm = new Float32Array(g.nrm.length);
  for (let i = 0; i < keys.length; i++) {
    const s = sum.get(keys[i]) ?? [0, 1, 0];
    const l = Math.hypot(...s) || 1;
    const m = [0, 1, 2].map((q) => (s[q] / l) * (1 - keep) + g.nrm[i * 3 + q] * keep);
    const ml = Math.hypot(...m) || 1;
    for (let q = 0; q < 3; q++) nrm[i * 3 + q] = m[q] / ml;
  }
  return { ...g, nrm };
}

/**
 * New UVs for a coarse LOD. Collapsing across UV seams drags unrelated parts of the atlas over a triangle (zigzag
 * smears), so give every triangle a local flat projection fitted to the biggest nearby UV island of the full mesh.
 */
function reproject(lod, full) {
  const islands = new Map();
  const island = islandIds(full);
  island.forEach((r, i) => (islands.get(r) ?? islands.set(r, []).get(r)).push(i));
  // vertex grid, so that big scans stay quick
  let extent = 0;
  for (const x of full.pos) extent = Math.max(extent, Math.abs(x));
  const cell = extent / 24;
  const grid = new Map();
  for (let i = 0; i < full.pos.length / 3; i++) {
    const k = [0, 1, 2].map((q) => Math.floor(full.pos[i * 3 + q] / cell)).join();
    (grid.get(k) ?? grid.set(k, []).get(k)).push(i);
  }
  const near = (c, r, visit) => {
    const lo = c.map((x) => Math.floor((x - r) / cell));
    const hi = c.map((x) => Math.floor((x + r) / cell));
    for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) for (const i of grid.get(`${x},${y},${z}`) ?? []) visit(i);
  };
  const P = (g, i) => [g.pos[i * 3], g.pos[i * 3 + 1], g.pos[i * 3 + 2]];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = (a) => {
    const l = Math.hypot(...a) || 1;
    return a.map((x) => x / l);
  };
  const out = { pos: [], nrm: [], uv: [] };
  for (let t = 0; t < lod.idx.length; t += 3) {
    const ids = [0, 1, 2].map((j) => lod.idx[t + j]);
    const p = ids.map((i) => P(lod, i));
    const c = [0, 1, 2].map((q) => (p[0][q] + p[1][q] + p[2][q]) / 3);
    const n = unit(cross(sub(p[1], p[0]), sub(p[2], p[0])));
    const x = unit(sub(p[1], p[0]));
    const y = cross(n, x);
    const r2 = Math.max(dot(sub(p[0], c), sub(p[0], c)), dot(sub(p[1], c), sub(p[1], c)), dot(sub(p[2], c), sub(p[2], c)), 1e-6);
    // score islands by how much of them lies within the triangle's reach, facing the same way
    const count = new Map();
    const facingOf = (i) => full.nrm[i * 3] * n[0] + full.nrm[i * 3 + 1] * n[1] + full.nrm[i * 3 + 2] * n[2];
    const reach = Math.sqrt(r2 * 2);
    near(c, reach, (i) => {
      const d = sub(P(full, i), c);
      if (dot(d, d) < r2 * 2 && facingOf(i) > 0.5) count.set(island[i], (count.get(island[i]) ?? 0) + 1);
    });
    let best = [...count].sort((u, v) => v[1] - u[1])[0]?.[0];
    if (best === undefined) {
      let nd = Infinity;
      for (let i = 0; i < full.pos.length / 3; i++) {
        const d = sub(P(full, i), c);
        if (dot(d, d) < nd) (nd = dot(d, d)), (best = island[i]);
      }
    }
    // weighted least squares: uv = a*u + b*v + c in the triangle's plane
    const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    const R = [[0, 0, 0], [0, 0, 0]];
    for (const i of islands.get(best)) {
      const d = sub(P(full, i), c);
      const facing = full.nrm[i * 3] * n[0] + full.nrm[i * 3 + 1] * n[1] + full.nrm[i * 3 + 2] * n[2];
      const w = Math.max(0.02, facing) ** 2 / (dot(d, d) / r2 + 0.1) ** 3;
      const f = [dot(d, x), dot(d, y), 1];
      for (let a = 0; a < 3; a++) {
        for (let b = 0; b < 3; b++) M[a][b] += w * f[a] * f[b];
        for (let k = 0; k < 2; k++) R[k][a] += w * f[a] * full.uv[i * 2 + k];
      }
    }
    const det = (m) => dot(m[0], cross(m[1], m[2]));
    const D = det(M);
    const coef = R.map((r) => [0, 1, 2].map((col) => det(M.map((row, a) => row.map((v, b) => (b === col ? r[a] : v)))) / D));
    ids.forEach((i, j) => {
      const d = sub(p[j], c);
      out.pos.push(...p[j]);
      out.nrm.push(lod.nrm[i * 3], lod.nrm[i * 3 + 1], lod.nrm[i * 3 + 2]);
      for (let k = 0; k < 2; k++) out.uv.push(Math.min(0.999, Math.max(0.001, D ? coef[k][0] * dot(d, x) + coef[k][1] * dot(d, y) + coef[k][2] : lod.uv[i * 2 + k])));
    });
  }
  const tris = [];
  for (let t = 0; t < out.pos.length / 9; t++)
    tris.push([0, 1, 2].map((j) => ({ p: out.pos.slice((t * 3 + j) * 3, (t * 3 + j) * 3 + 3), n: out.nrm.slice((t * 3 + j) * 3, (t * 3 + j) * 3 + 3), t: out.uv.slice((t * 3 + j) * 2, (t * 3 + j) * 2 + 2) })));
  const w = weld(tris);
  if (w.pos.length / 3 <= 65535) w.idx = new Uint16Array(w.idx);
  return w;
}

/** barrels are loose staves that no simplifier can merge: replace coarse LODs with a turned profile of the same shape */
function lathe(g, segments, rings) {
  let top = 0;
  for (let i = 1; i < g.pos.length; i += 3) top = Math.max(top, g.pos[i]);
  const radius = Array.from({ length: rings }, (_, k) => {
    const y = (k / (rings - 1)) * top;
    const rs = [];
    // widen the band until it holds some vertices (long flat walls have none halfway up)
    for (let reach = top / (rings - 1) / 2; !rs.length; reach *= 1.5) for (let i = 0; i < g.pos.length; i += 3) if (Math.abs(g.pos[i + 1] - y) < reach) rs.push(Math.hypot(g.pos[i], g.pos[i + 2]));
    rs.sort((a, b) => a - b);
    return rs[Math.floor(rs.length * 0.95)];
  });
  const at = (k, j) => {
    const a = (j / segments) * Math.PI * 2;
    return [Math.cos(a) * radius[k], (k / (rings - 1)) * top, Math.sin(a) * radius[k]];
  };
  const islandOf = islandIds(g);
  /** fit uv = affine(a, b) over the largest island among the vertices that pass `keep`, evaluate at the corners */
  const skin = (keep, coords, corners) => {
    const by = new Map();
    for (let i = 0; i < g.pos.length / 3; i++)
      if (keep(i)) (by.get(islandOf[i]) ?? by.set(islandOf[i], []).get(islandOf[i])).push(i);
    const verts = [...by.values()].sort((x, y) => y.length - x.length)[0];
    const fit = [0, 1].map((k) => affine(verts.map((i) => [...coords([g.pos[i * 3], g.pos[i * 3 + 1], g.pos[i * 3 + 2]]), 1, g.uv[i * 2 + k]])));
    return corners.map((p) => {
      const [u, v] = coords(p);
      return fit.map((c, k) => {
        const all = verts.map((i) => g.uv[i * 2 + k]);
        return Math.min(Math.max(...all), Math.max(Math.min(...all), c[0] * u + c[1] * v + c[2]));
      });
    });
  };
  const tris = [];
  const add = (p, n, t) => tris.push(p.map((q, i) => ({ p: q, n: n[i], t: t[i] })));
  const side = (q) => [q[0] / Math.hypot(q[0], q[2]), 0, q[2] / Math.hypot(q[0], q[2])];
  const R = Math.max(...radius);
  for (let j = 0; j < segments; j++) {
    const mid = ((j + 0.5) / segments) * Math.PI * 2;
    const turn = (p) => Math.atan2(Math.sin(Math.atan2(p[2], p[0]) - mid), Math.cos(Math.atan2(p[2], p[0]) - mid));
    for (let k = 0; k < rings - 1; k++) {
      const q = [at(k, j), at(k + 1, j), at(k + 1, j + 1), at(k, j + 1)];
      const uv = skin(
        (i) => Math.abs(turn([g.pos[i * 3], 0, g.pos[i * 3 + 2]])) < Math.PI / segments && Math.hypot(g.pos[i * 3], g.pos[i * 3 + 2]) > R * 0.75 && g.nrm[i * 3] * Math.cos(mid) + g.nrm[i * 3 + 2] * Math.sin(mid) > 0.7,
        (p) => [turn(p) * R, p[1]],
        q,
      );
      add([q[0], q[1], q[2]], [q[0], q[1], q[2]].map(side), [uv[0], uv[1], uv[2]]);
      add([q[0], q[2], q[3]], [q[0], q[2], q[3]].map(side), [uv[0], uv[2], uv[3]]);
    }
  }
  for (const [k, up] of [[rings - 1, 1], [0, -1]]) {
    const ring = Array.from({ length: segments }, (_, j) => at(k, j));
    const y = (k / (rings - 1)) * top;
    const uv = skin((i) => g.nrm[i * 3 + 1] * up > 0.8 && Math.abs(g.pos[i * 3 + 1] - y) < top * 0.12, (p) => [p[0], p[2]], ring);
    for (let j = 1; j < segments - 1; j++) {
      const c = up > 0 ? [0, j + 1, j] : [0, j, j + 1];
      add(c.map((x) => ring[x]), Array(3).fill([0, up, 0]), c.map((x) => uv[x]));
    }
  }
  const w = weld(tris);
  w.idx = new Uint16Array(w.idx);
  return w;
}

/** least squares a, b, c for value = a*x + b*y + c; rows are [x, y, 1, value] */
function affine(rows) {
  const M = [[1e-9, 0, 0], [0, 1e-9, 0], [0, 0, 1e-9]];
  const r = [0, 0, 0];
  for (const f of rows)
    for (let a = 0; a < 3; a++) {
      for (let b = 0; b < 3; b++) M[a][b] += f[a] * f[b];
      r[a] += f[a] * f[3];
    }
  const det = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const D = det(M);
  return [0, 1, 2].map((c) => det(M.map((row, a) => row.map((v, b) => (b === c ? r[a] : v)))) / D);
}

/** UV island of every welded vertex */
function islandIds(g) {
  const parent = Int32Array.from({ length: g.pos.length / 3 }, (_, i) => i);
  const find = (a) => {
    while (parent[a] !== a) a = parent[a] = parent[parent[a]];
    return a;
  };
  for (let t = 0; t < g.idx.length; t += 3) for (const j of [1, 2]) parent[find(g.idx[t + j])] = find(g.idx[t]);
  return parent.map((_, i) => find(i));
}

async function writeGlb(file, mat, lods) {
  const doc = new Document();
  const buf = doc.createBuffer();
  const material = doc.createMaterial(mat).setRoughnessFactor(0.9).setMetallicFactor(mat === 'metal' ? 0.6 : 0);
  const scene = doc.createScene();
  lods.forEach((l, i) => {
    const acc = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buf);
    const prim = doc.createPrimitive().setMaterial(material).setIndices(acc('SCALAR', l.idx)).setAttribute('POSITION', acc('VEC3', l.pos)).setAttribute('NORMAL', acc('VEC3', l.nrm)).setAttribute('TEXCOORD_0', acc('VEC2', l.uv));
    scene.addChild(doc.createNode(`LOD${i}`).setMesh(doc.createMesh(`LOD${i}`).addPrimitive(prim)));
  });
  await doc.transform(meshopt({ encoder: MeshoptEncoder, level: 'medium', quantizePosition: 14, quantizeNormal: 10, quantizeTexcoord: 12, quantizationVolume: 'scene' }));
  await io.write(file, doc);
}

// ---------------------------------------------------------------- textures
const rdo = { rocks: '4', props: '3' };
const done = new Map();
function ktx(png, file, kind, dir) {
  const enc =
    kind === 'normal'
      ? ['--format', 'R8G8B8_UNORM', '--assign-tf', 'linear', '--encode', 'uastc', '--uastc-quality', '2', '--uastc-rdo', '--uastc-rdo-l', rdo[dir], '--zstd', '19', '--normalize']
      : ['--format', kind === 'color' ? 'R8G8B8_SRGB' : 'R8G8B8_UNORM', '--assign-tf', kind === 'color' ? 'srgb' : 'linear', '--encode', 'basis-lz', '--clevel', '4', '--qlevel', kind === 'color' ? '190' : '140'];
  execFileSync('nice', ['-n', '10', KTX, 'create', ...enc, '--assign-primaries', 'bt709', '--generate-mipmap', '--threads', '4', png, file], { stdio: 'inherit' });
}

/** maps of one source material, as sharp inputs (files) */
function maps(doc, id, matName) {
  const m = doc.getRoot().listMaterials().find((x) => x.getName() === matName);
  const file = (t) => path.join(DL, id, decodeURIComponent(t.getURI()));
  const uri = (t) => (t.getURI() ? file(t) : Buffer.from(t.getImage()));
  return { color: uri(m.getBaseColorTexture()), normal: uri(m.getNormalTexture()), mr: uri(m.getMetallicRoughnessTexture()), packed: /_arm_/.test(m.getMetallicRoughnessTexture().getURI() || m.getMetallicRoughnessTexture().getName()) };
}

/** one texture set = one or more source materials side by side */
async function textures(dir, set, srcMaps, size) {
  const tex = Object.fromEntries(['color', 'normal', 'orm'].map((k) => [k, `assets/${dir}/${set}_${k}.ktx2`]));
  if (done.has(set)) return tex;
  const W = size * srcMaps.length;
  for (const kind of ['color', 'normal', 'orm']) {
    const tiles = [];
    for (const [i, m] of srcMaps.entries()) {
      let img = sharp(kind === 'orm' ? m.mr : m[kind]).resize(size, size, { kernel: 'lanczos3' }).toColourspace('srgb').removeAlpha();
      let { data } = await img.raw().toBuffer({ resolveWithObject: true });
      // a roughness-only map (grey) carries no occlusion: R = 1, G = roughness, B = 0
      if (kind === 'orm' && !m.packed) {
        data = Buffer.from(data);
        for (let k = 0; k < data.length; k += 3) (data[k] = 255), (data[k + 2] = 0);
      }
      tiles.push({ input: data, raw: { width: size, height: size, channels: 3 }, left: i * size, top: 0 });
    }
    const png = `${WORK}/${set}_${kind}.png`;
    await sharp({ create: { width: W, height: size, channels: 3, background: '#000' } }).composite(tiles).removeAlpha().png({ compressionLevel: 3 }).toFile(png);
    ktx(png, PUB + tex[kind], kind, dir);
  }
  done.set(set, true);
  return tex;
}

// ---------------------------------------------------------------- build
const round = (x, d = 3) => Math.round(x * 10 ** d) / 10 ** d;
async function build(a) {
  const doc = await source(a.src);
  let tris = gather(doc, a.pick, a.mat1);
  if (a.part !== undefined) {
    const parts = components(tris);
    tris = [].concat(a.part).flatMap((i) => parts[i]);
  }
  // materials used by this piece: more than one is packed into a horizontal atlas
  const mats = a.atlas ?? [...new Set(tris.map((t) => t[0].m))].filter((m) => !/glass/.test(m)).sort();
  const uvShift = (m) => Math.max(0, mats.indexOf(m));
  if (mats.length > 1) {
    tris = tris.map((t) => t.map((v) => ({ ...v, t: [(Math.min(1, Math.max(0, v.t[0])) + uvShift(v.m)) / mats.length, v.t[1]] })));
  }
  const s = a.scale ?? 1;
  const R = a.rot; // [axis, degrees]
  if (R) {
    const [ax, deg] = R;
    const c = Math.cos((deg * Math.PI) / 180);
    const sn = Math.sin((deg * Math.PI) / 180);
    const i = ({ x: 1, y: 2, z: 0 })[ax];
    const j = (i + 1) % 3;
    const turn = (p) => {
      const o = [...p];
      o[i] = c * p[i] - sn * p[j];
      o[j] = sn * p[i] + c * p[j];
      return o;
    };
    tris = tris.map((t) => t.map((v) => ({ ...v, p: turn(v.p), n: turn(v.n) })));
  }
  const b = bounds(tris);
  const sink = a.sink * b.size[1];
  const move = [(b.min[0] + b.max[0]) / 2, b.min[1] + sink, (b.min[2] + b.max[2]) / 2];
  tris = tris.map((t) => t.map((v) => ({ ...v, p: v.p.map((x, q) => (x - move[q]) * s) })));
  const g = weld(tris);
  const targets = a.lods ?? (a.kind === 'prop' ? PROP_LODS : ROCK_LODS[a.kind]);
  const lods = targets.map((t, i) => {
    let l = i && a.lathe?.[i] ? lathe(g, ...a.lathe[i]) : compact(g, i && a.sloppy ? MeshoptSimplifier.simplifySloppy(g.idx, g.pos, 3, null, t * 3, 1)[0] : simplify(g, t, a.prune));
    if (i && a.sloppy) l = reproject(l, g);
    if (i && a.kind !== 'prop') l = renormal(l);
    if (a.reproject?.includes(i)) l = reproject(l, g);
    return l;
  });
  const file = `assets/${a.dir}/${a.id}.glb`;
  await writeGlb(PUB + file, a.mat, lods);

  const set = a.set ?? (mats.length > 1 ? a.src : mats[0]).toLowerCase();
  const small = a.kind === 'rockS' && !/set/.test(a.src);
  const tex = await textures(a.dir, set, mats.map((m) => maps(doc, a.src, m)), a.size ?? (small ? 512 : 1024));

  const size = b.size.map((x) => x * s);
  const top = size[1] - sink * s;
  let radius = 0;
  for (let i = 0; i < g.pos.length; i += 3) radius = Math.max(radius, Math.hypot(g.pos[i], g.pos[i + 2]));
  let collision;
  if (a.col === 'none') collision = { type: 'none' };
  else if (a.col === 'cylinder') collision = { type: 'cylinder', r: round(Math.max(size[0], size[2]) / 2), h: round(top) };
  else if (a.col === 'box' || a.kind === 'prop' || a.kind === 'cliff') {
    const k = a.kind === 'cliff' ? 0.85 : 1;
    collision = { type: 'box', size: [round(size[0] * k), round(top), round(size[2] * k)], center: [0, round(top / 2), 0] };
  } else {
    const y = top * 0.35;
    collision = { type: 'ellipsoid', rx: round(size[0] * 0.45), ry: round((top - y) * 0.95), rz: round(size[2] * 0.45), y: round(y) };
  }
  return { id: a.id, kind: a.kind, biome: a.biome, file, tex, height: round(top), radius: round(radius), size: size.map((x) => round(x)), lods: lods.map((l) => l.idx.length / 3), collision };
}

const args = process.argv.slice(2);
const all = Object.values(ASSETS).flat();
const todo = args.flatMap((x) => (x === 'all' ? all : (ASSETS[x] ?? all.filter((a) => a.id === x))));
mkdirSync(WORK, { recursive: true });
for (const d of ['rocks', 'props']) mkdirSync(`${PUB}assets/${d}`, { recursive: true });
for (const a of todo) {
  const row = await build(a);
  const json = `${PUB}assets/${a.dir}.json`;
  const list = existsSync(json) ? JSON.parse(readFileSync(json)) : [];
  const i = list.findIndex((r) => r.id === row.id);
  if (i < 0) list.push(row);
  else list[i] = row;
  writeFileSync(json, `[\n${list.map((r) => ' ' + JSON.stringify(r)).join(',\n')}\n]\n`);
  console.log(row.id, row.lods.join('/'), row.size.join('x'), statSync(PUB + row.file).size);
}
