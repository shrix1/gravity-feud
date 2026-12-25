// Stage 11b: write the three GLBs (meshopt compressed, float positions so that bind matrices stay clean) and the textures.
// usage: node export.mjs <workdir> <outdir>
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../../package.json', import.meta.url));
const imp = (m) => import(require.resolve(m));
const { Document, NodeIO, Accessor, Primitive } = await imp('@gltf-transform/core');
const { EXTMeshoptCompression, KHRMeshQuantization, KHRMaterialsClearcoat } = await imp('@gltf-transform/extensions');
const { quantize, reorder, meshopt } = await imp('@gltf-transform/functions');
const { MeshoptEncoder, MeshoptDecoder } = await imp('meshoptimizer');
const sharp = (await imp('sharp')).default;
await MeshoptEncoder.ready; await MeshoptDecoder.ready;
const [, , work, out] = process.argv;
fs.mkdirSync(out, { recursive: true });
const J = JSON.parse(fs.readFileSync(`${work}/export.json`));
const raw = fs.readFileSync(`${work}/export.bin`);
const ab = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
// plain look without the game's own shaders: factors only, textures are separate files
const LOOK = {
  jersey: [[0.10, 0.30, 0.45], 0.8, 0, true], pants: [[0.05, 0.05, 0.055], 0.78, 0, true], gloves: [[0.03, 0.03, 0.035], 0.7, 0], helmet: [[0.10, 0.30, 0.45], 0.25, 0],
  visor: [[0.08, 0.25, 0.40], 0.35, 0, true], goggle_frame: [[0.03, 0.03, 0.03], 0.5, 0], goggle_lens: [[0.9, 0.35, 0.1], 0.08, 1], shoes: [[0.06, 0.06, 0.065], 0.7, 0],
  pads: [[0.02, 0.02, 0.02], 0.95, 0], skin: [[0.40, 0.235, 0.165], 0.55, 0],
};
const files = ['rider.glb', 'rider_lod1.glb', 'rider_lod2.glb'];
for (let l = 0; l < 3; l++) {
  const doc = new Document(); const buf = doc.createBuffer(); const scene = doc.createScene('scene');
  const top = doc.createNode('rider'); scene.addChild(top); doc.getRoot().setDefaultScene(scene);
  const nodes = {};
  for (const b of [...J.bones, ...J.empties]) nodes[b.name] = doc.createNode(b.name).setTranslation(b.t).setRotation(b.q);
  for (const b of [...J.bones, ...J.empties]) (b.parent ? nodes[b.parent] : top).addChild(nodes[b.name]);
  const inv = new Float32Array(J.bones.length * 16);
  J.bones.forEach((b, i) => { // rigid inverse, column major
    const m = b.world; const R = [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]], t = [m[12], m[13], m[14]];
    const o = i * 16; for (let c = 0; c < 3; c++) for (let r = 0; r < 3; r++) inv[o + c * 4 + r] = R[r * 3 + c];
    for (let r = 0; r < 3; r++) inv[o + 12 + r] = -(R[r * 3] * t[0] + R[r * 3 + 1] * t[1] + R[r * 3 + 2] * t[2]); inv[o + 15] = 1;
  });
  const skin = doc.createSkin('rider').setSkeleton(nodes.root).setInverseBindMatrices(doc.createAccessor('ibm', buf).setType('MAT4').setArray(inv));
  for (const b of J.bones) skin.addJoint(nodes[b.name]);
  let tris = 0;
  for (const p of J.lods[l]) {
    const [c, r, m, two] = LOOK[p.mat];
    const mat = doc.createMaterial(p.mat).setBaseColorFactor([...c, 1]).setRoughnessFactor(r).setMetallicFactor(m).setDoubleSided(!!two);
    const acc = (n, type, arr, norm = false) => doc.createAccessor(n, buf).setType(type).setArray(arr).setNormalized(norm);
    const prim = doc.createPrimitive().setMaterial(mat)
      .setIndices(acc('i', 'SCALAR', p.nv < 65536 ? Uint16Array.from(new Uint32Array(ab, p.idx, p.ni)) : new Uint32Array(ab, p.idx, p.ni)))
      .setAttribute('POSITION', acc('p', 'VEC3', new Float32Array(ab, p.pos, p.nv * 3).slice()))
      .setAttribute('NORMAL', acc('n', 'VEC3', new Float32Array(ab, p.nrm, p.nv * 3).slice()))
      .setAttribute('TANGENT', acc('t', 'VEC4', new Float32Array(ab, p.tan, p.nv * 4).slice()))
      .setAttribute('TEXCOORD_0', acc('uv', 'VEC2', new Float32Array(ab, p.uv, p.nv * 2).slice()))
      .setAttribute('JOINTS_0', acc('j', 'VEC4', new Uint8Array(ab, p.joints, p.nv * 4).slice()))
      .setAttribute('WEIGHTS_0', acc('w', 'VEC4', new Uint8Array(ab, p.weights, p.nv * 4).slice(), true));
    tris += p.ni / 3;
    const mesh = doc.createMesh(p.mat).addPrimitive(prim);
    top.addChild(doc.createNode(`mesh_${p.mat}`).setMesh(mesh).setSkin(skin));
  }
  await doc.transform(reorder({ encoder: MeshoptEncoder, target: 'size' }),
    quantize({ pattern: /^(NORMAL|TANGENT|TEXCOORD_0)$/, quantizeNormal: 10, quantizeTexcoord: 14 }));
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  const io = new NodeIO().registerExtensions([EXTMeshoptCompression, KHRMeshQuantization, KHRMaterialsClearcoat]).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
  await io.write(path.join(out, files[l]), doc);
  console.log(files[l], tris, 'tris', fs.statSync(path.join(out, files[l])).size, 'bytes');
}
const T = `${work}/tex`;
const wr = async (name, o) => { const f = path.join(out, `rider_${name}.webp`); await sharp(`${T}/rider_${name}.png`).removeAlpha().webp(o).toFile(f); console.log(path.basename(f), fs.statSync(f).size, 'bytes'); };
await wr('normal', { nearLossless: true, quality: 60, effort: 5 });
await wr('base', { quality: 92, smartSubsample: true, effort: 5 });
await wr('orm', { nearLossless: true, quality: 40, effort: 5 });
await wr('mask', { lossless: true, effort: 5 });

fs.copyFileSync(`${work}/rider_info.json`, path.join(out, 'rider_info.json'));
