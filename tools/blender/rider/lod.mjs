// Light meshes with meshoptimizer: vertices stay on the source surface, UV seams and skin weights are respected.
// usage: node lod.mjs <workdir>   reads lod_in.json/.bin, writes lod_out.json/.bin
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../../package.json', import.meta.url));
const { MeshoptSimplifier, MeshoptTangents } = await import(require.resolve('meshoptimizer').replace(/[^/]*$/, 'index.js'));
await MeshoptSimplifier.ready; await MeshoptTangents.ready;
const dir = process.argv[2];
const jobs = JSON.parse(fs.readFileSync(`${dir}/lod_in.json`));
const buf = fs.readFileSync(`${dir}/lod_in.bin`);
const f32 = (o, n) => new Float32Array(buf.buffer.slice(buf.byteOffset + o, buf.byteOffset + o + n * 4));
const u32 = (o, n) => new Uint32Array(buf.buffer.slice(buf.byteOffset + o, buf.byteOffset + o + n * 4));
const out = [], chunks = []; let off = 0;
const put = (a) => { const b = Buffer.from(a.buffer, a.byteOffset, a.byteLength); chunks.push(b); const o = off; off += b.length; return o; };
for (const j of jobs) {
  if (j.op === 'simplify') {
    const pos = f32(j.pos, j.nv * 3), idx = u32(j.idx, j.ni), attr = f32(j.attr, j.nv * j.na);
    const lock = j.lock != null ? new Uint8Array(buf.buffer.slice(buf.byteOffset + j.lock, buf.byteOffset + j.lock + j.nv)) : null;
    let [ix, err] = MeshoptSimplifier.simplifyWithAttributes(idx, pos, 3, attr, j.na, j.weights, lock, j.target * 3, 1.0, j.flags ?? []);
    if (ix.length > j.target * 3 * 1.08) [ix, err] = MeshoptSimplifier.simplifyWithAttributes(idx, pos, 3, attr, j.na, j.weights, lock, j.target * 3, 1.0, ['Permissive', ...(j.flags ?? [])]);
    console.log(j.name, idx.length / 3, '->', ix.length / 3, 'target', j.target, 'err', err.toFixed(4));
    out.push({ name: j.name, idx: put(ix), ni: ix.length });
  } else if (j.op === 'tangents') {
    const t = MeshoptTangents.generateTangents(u32(j.idx, j.ni), f32(j.pos, j.nv * 3), 3, f32(j.nrm, j.nv * 3), 3, f32(j.uv, j.nv * 2), 2, ['Compatible']);
    out.push({ name: j.name, tan: put(t), n: t.length });
  }
}
fs.writeFileSync(`${dir}/lod_out.bin`, Buffer.concat(chunks)); fs.writeFileSync(`${dir}/lod_out.json`, JSON.stringify(out));
