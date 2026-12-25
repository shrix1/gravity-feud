// Stage 4: raw parts -> bike.glb, bike_lod1.glb, bike_lod2.glb. Usage: node assemble.mjs <work_dir> <out_dir>
// Lower lods are simplified part by part with one geometric error for the whole bike, so detail goes where the eye needs it,
// and vertices keep their original uv: all lods share the same textures.
import fs from 'node:fs';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { weld, meshopt } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier as S } from 'meshoptimizer';

const [work, out] = process.argv.slice(2);
const src = JSON.parse(fs.readFileSync(`${work}/src.json`)); const bin = fs.readFileSync(`${work}/src.bin`);
await S.ready; await MeshoptEncoder.ready;
const LODS = [
  { file: 'bike.glb', budget: 45000 },
  { file: 'bike_lod1.glb', budget: 11800, minSize: .018, flags: ['ErrorAbsolute', 'Prune', 'Permissive'], nw: .0015, uw: .10 },
  { file: 'bike_lod2.glb', budget: 2450, minSize: .050, flags: ['ErrorAbsolute', 'Prune', 'Permissive'], nw: .001, uw: .02 },
];

/** Unique vertices + index for a part (8 floats: position, normal, uv). */
function indexed(p) {
  const a = new Float32Array(bin.buffer.slice(bin.byteOffset + p.offset, bin.byteOffset + p.offset + p.count * 32));
  const map = new Map(), v = [], idx = new Uint32Array(p.count);
  for (let i = 0; i < p.count; i++) {
    const f = a.subarray(i * 8, i * 8 + 8); const k = `${f[0].toFixed(6)},${f[1].toFixed(6)},${f[2].toFixed(6)},${f[3].toFixed(2)},${f[4].toFixed(2)},${f[5].toFixed(2)},${f[6].toFixed(5)},${f[7].toFixed(5)}`;
    let j = map.get(k); if (j === undefined) { j = v.length / 8; map.set(k, j); v.push(...f); } idx[i] = j;
  }
  const V = new Float32Array(v); let lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
  for (let i = 0; i < V.length; i += 8) for (let c = 0; c < 3; c++) { lo[c] = Math.min(lo[c], V[i + c]); hi[c] = Math.max(hi[c], V[i + c]); }
  return { ...p, V, idx, size: Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]), n: V.length / 8 };
}
const parts = src.parts.map(indexed);
/** How much rougher than the rest a part may get (silhouette parts below 1, busy small parts above). */
const ROUGH = (p) => p.node === 'shock_coil' ? 1.3 : /rocker|crank_|bumpers|stem/.test(p.name) || p.mat === 'carbon' || p.mat === 'saddle' ? .7 : p.name === 'grip' || p.mat === 'grip' ? 3 : p.mat === 'paint' || p.mat === 'rim' ? .55 : p.mat === 'disc' || p.name === 'spider' ? 1.6 : p.node === 'wheel_rear' && p.mat === 'metal_light' ? 2 : p.mat === 'plastic' || p.mat === 'cable' ? 1.4 : 1;

/** 2 = protected: the vertex sits on a texture seam, collapses may only run along it. */
function seams(p) {
  if (p.lock) return p.lock; const at = new Map(), key = (i) => `${p.V[i * 8].toFixed(6)},${p.V[i * 8 + 1].toFixed(6)},${p.V[i * 8 + 2].toFixed(6)}`; p.lock = new Uint8Array(p.n);
  for (let i = 0; i < p.n; i++) { const k = key(i); at.has(k) ? at.get(k).push(i) : at.set(k, [i]); }
  for (const g of at.values()) if (g.some((i) => Math.hypot(p.V[i * 8 + 6] - p.V[g[0] * 8 + 6], p.V[i * 8 + 7] - p.V[g[0] * 8 + 7]) > 2e-4)) for (const i of g) p.lock[i] = 2;
  return p.lock;
}

function reduce(p, err, L) {
  if (p.fixed) return p.idx;
  if (p.size < L.minSize) return new Uint32Array(0);
  if (p.name === 'nipples' || p.name === 'pins') return new Uint32Array(0);
  if (p.name === 'spokes') { if (L.budget > 5000) return p.idx; const o = []; for (let i = 0; i < p.idx.length; i += 36) o.push(...p.idx.subarray(i, i + 18)); return new Uint32Array(o); }
  const pos = new Float32Array(p.n * 3), att = new Float32Array(p.n * 5);
  for (let i = 0; i < p.n; i++) { pos.set(p.V.subarray(i * 8, i * 8 + 3), i * 3); att.set(p.V.subarray(i * 8 + 3, i * 8 + 8), i * 5); }
  const ext = S.getScale(pos, 3), nw = L.nw / ext, uw = L.uw / ext;
  return S.simplifyWithAttributes(p.idx, pos, 3, att, 5, [nw, nw, nw, uw, uw], L.budget > 5000 ? seams(p) : null, 0, err * ROUGH(p), L.flags)[0];
}

for (const [lod, L] of LODS.entries()) {
  const mine = parts.filter((p) => p.lods.includes(lod)); let res = mine.map((p) => p.idx), err = 0;
  const count = (r) => r.reduce((s, i) => s + i.length / 3, 0);
  if (lod) { let lo = 1e-4, hi = .06; for (let k = 0; k < 16; k++) { err = Math.sqrt(lo * hi); res = mine.map((p) => reduce(p, err, L)); if (count(res) > L.budget) lo = err; else hi = err; } err = hi; res = mine.map((p) => reduce(p, err, L)); }
  const doc = new Document(); doc.createBuffer(); const scene = doc.createScene(''); /* unnamed: a scene called bike would make three.js rename the node to bike_1 */ const nodes = {}, mats = {};
  for (const [k, n] of Object.entries(src.nodes)) nodes[k] = doc.createNode(k).setTranslation(n.t).setRotation(n.r);
  for (const [k, n] of Object.entries(src.nodes)) n.parent ? nodes[n.parent].addChild(nodes[k]) : scene.addChild(nodes[k]);
  const lin = (c) => [...c, 1];
  const groups = new Map(); mine.forEach((p, i) => { if (!res[i].length) return; const k = p.node; if (!groups.has(k)) groups.set(k, new Map()); const g = groups.get(k); if (!g.has(p.mat)) g.set(p.mat, []); g.get(p.mat).push([p, res[i]]); });
  const table = {};
  for (const [node, g] of groups) {
    // meshes sit in a child node, so quantisation offsets never touch the pivot nodes the game drives
    const mesh = doc.createMesh(`${node}_mesh`); nodes[node].addChild(doc.createNode(`${node}_mesh`).setMesh(mesh));
    for (const [mat, list] of g) {
      const d = src.materials[mat]; mats[mat] ??= doc.createMaterial(mat).setBaseColorFactor(lin(d.color)).setRoughnessFactor(d.roughness).setMetallicFactor(d.metallic);
      const P = [], N = [], T = [], I = [];
      for (const [p, idx] of list) { const re = new Map(); for (const i of idx) { let j = re.get(i); if (j === undefined) { j = P.length / 3; re.set(i, j); const f = p.V.subarray(i * 8, i * 8 + 8); P.push(f[0], f[1], f[2]); const l = Math.hypot(f[3], f[4], f[5]) || 1; N.push(f[3] / l, f[4] / l, f[5] / l); T.push(f[6], f[7]); } I.push(j); } }
      const acc = (a, t) => doc.createAccessor().setType(t).setArray(a);
      mesh.addPrimitive(doc.createPrimitive().setMaterial(mats[mat]).setAttribute('POSITION', acc(new Float32Array(P), 'VEC3')).setAttribute('NORMAL', acc(new Float32Array(N), 'VEC3')).setAttribute('TEXCOORD_0', acc(new Float32Array(T), 'VEC2')).setIndices(acc(P.length / 3 > 65535 ? new Uint32Array(I) : new Uint16Array(I), 'SCALAR')));
      table[`${node}/${mat}`] = I.length / 3;
    }
  }
  await doc.transform(meshopt({ encoder: MeshoptEncoder, level: 'high', quantizePosition: 14, quantizeNormal: 12, quantizeTexcoord: 14 }));
  await new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder }).write(`${out}/${L.file}`, doc);
  console.log(L.file, 'triangles', count(res), 'error', (err * 1000).toFixed(2), 'mm', 'bytes', fs.statSync(`${out}/${L.file}`).size, 'primitives', Object.keys(table).length);
  console.log('  ', Object.entries(table).sort((a, b) => b[1] - a[1]).slice(0, 26).map(([k, v]) => `${k}:${v}`).join(' '));
}
