/**
 * Bikes and riders come in many small pieces, one per material. Drawing them that way costs hundreds of draw calls, so every
 * moving part is fused into one mesh that remembers, per vertex, which material it was; one combined material does the rest.
 */
import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const PARTS = ['paint', 'rim', 'carbon', 'metal_dark', 'metal_light', 'stanchion', 'rubber', 'disc', 'plastic', 'grip', 'saddle', 'cable', 'chain', 'plate'] as const;
export const CLOTHES = ['jersey', 'pants', 'gloves', 'helmet', 'visor', 'goggle_frame', 'goggle_lens', 'shoes', 'pads', 'skin'] as const;

/** plain float copies: compressed models store small integers that cannot be moved about */
function plain(a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, size: number) {
  const o = new Float32Array(a.count * size);
  for (let i = 0; i < a.count; i++) {
    o[i * size] = a.getX(i);
    if (size > 1) o[i * size + 1] = a.getY(i);
    if (size > 2) o[i * size + 2] = a.getZ(i);
    if (size > 3) o[i * size + 3] = a.getW(i);
  }
  return new THREE.BufferAttribute(o, size);
}
function piece(m: THREE.Mesh, rel: THREE.Matrix4, part: number, skinned: boolean) {
  const g = new THREE.BufferGeometry();
  const s = m.geometry;
  g.setAttribute('position', plain(s.attributes.position as THREE.BufferAttribute, 3));
  g.setAttribute('normal', plain(s.attributes.normal as THREE.BufferAttribute, 3));
  g.setAttribute('uv', s.attributes.uv ? plain(s.attributes.uv as THREE.BufferAttribute, 2) : new THREE.BufferAttribute(new Float32Array(s.attributes.position.count * 2), 2));
  if (skinned) {
    const j = s.attributes.skinIndex as THREE.BufferAttribute;
    const idx = new Uint16Array(j.count * 4);
    for (let i = 0; i < j.count; i++) idx.set([j.getX(i), j.getY(i), j.getZ(i), j.getW(i)], i * 4);
    g.setAttribute('skinIndex', new THREE.BufferAttribute(idx, 4));
    g.setAttribute('skinWeight', plain(s.attributes.skinWeight as THREE.BufferAttribute, 4));
  }
  g.setAttribute('part', new THREE.BufferAttribute(new Float32Array(s.attributes.position.count).fill(part), 1));
  const n = s.index ? s.index.count : s.attributes.position.count;
  const ix = new Uint32Array(n);
  for (let i = 0; i < n; i++) ix[i] = s.index ? s.index.getX(i) : i;
  g.setIndex(new THREE.BufferAttribute(ix, 1));
  g.applyMatrix4(rel);
  return g;
}
const partOf = (m: THREE.Mesh, list: readonly string[]) => Math.max(0, list.indexOf((m.material as THREE.Material).name));

/** One mesh per moving node. `still` names nodes that do not move at this distance and join their parent. */
export function fuseBike(root: THREE.Object3D, still: string[] = []): THREE.Object3D {
  root.updateMatrixWorld(true);
  const pivots = new Set(['bike', 'frame', 'steer', 'fork_upper', 'fork_lower', 'swingarm', 'wheel_front', 'wheel_rear', 'crank', 'pedal_l', 'pedal_r', 'link', 'rocker', 'shock', 'shock_shaft', 'shock_coil', 'chain_lower'].filter((n) => !still.includes(n)));
  const groups = new Map<THREE.Object3D, THREE.BufferGeometry[]>();
  const gone: THREE.Object3D[] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    let p: THREE.Object3D | null = m;
    while (p && !pivots.has(p.name)) p = p.parent;
    p ??= root;
    const rel = new THREE.Matrix4().copy(p.matrixWorld).invert().multiply(m.matrixWorld);
    if (!groups.has(p)) groups.set(p, []);
    groups.get(p)!.push(piece(m, rel, partOf(m, PARTS), false));
    gone.push(m);
  });
  const stand = new THREE.MeshStandardNodeMaterial();
  for (const m of gone) m.removeFromParent();
  for (const [p, list] of groups) {
    const g = mergeGeometries(list, false);
    const m = new THREE.Mesh(g, stand);
    m.name = `${p.name}_fused`;
    p.add(m);
  }
  return root;
}

/** All skinned pieces of a rider in one skinned mesh. */
export function fuseBody(root: THREE.Object3D): THREE.Object3D {
  root.updateMatrixWorld(true);
  const list: THREE.SkinnedMesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.SkinnedMesh).isSkinnedMesh) list.push(o as THREE.SkinnedMesh);
  });
  if (list.length < 2) return root;
  const first = list[0];
  // same bones in the same order, or fusing would mix up who follows what
  const names = first.skeleton.bones.map((b) => b.name).join();
  const same = list.filter((m) => m.skeleton.bones.map((b) => b.name).join() === names);
  const inv = new THREE.Matrix4().copy(first.matrixWorld).invert();
  const g = mergeGeometries(same.map((m) => piece(m, new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld), partOf(m, CLOTHES), true)), false);
  const m = new THREE.SkinnedMesh(g, new THREE.MeshStandardNodeMaterial());
  m.name = 'body_fused';
  first.parent!.add(m);
  m.matrix.copy(first.matrix);
  m.matrix.decompose(m.position, m.quaternion, m.scale);
  m.bind(first.skeleton, first.bindMatrix);
  for (const q of same) q.removeFromParent();
  return root;
}
