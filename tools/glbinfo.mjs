import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
for (const f of process.argv.slice(2)) {
  const d = await io.read(f);
  let n = 0; const mats = {}; const nodes = {};
  for (const nd of d.getRoot().listNodes()) { const m = nd.getMesh(); if (!m) continue; for (const p of m.listPrimitives()) { n++; const k = p.getMaterial()?.getName(); mats[k] = (mats[k] ?? 0) + 1; nodes[nd.getName()] = (nodes[nd.getName()] ?? 0) + 1; } }
  console.log(f.split('/').pop(), 'draws', n, JSON.stringify(mats), 'nodes', Object.keys(nodes).length, 'attrs', d.getRoot().listMeshes()[0].listPrimitives()[0].listSemantics().join(','));
}
