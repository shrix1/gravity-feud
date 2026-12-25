/**
 * Bikes and riders come in many small pieces, one per material and moving part. Drawing them that way costs hundreds of draw
 * calls, so everything is fused into one skinned mesh that remembers, per vertex, which part it follows and which material it
 * was; one combined material does the rest.
 *
 * Both meshes live in world space (their own matrix never moves, only the bones do). three.js works out last frame's position
 * of a skinned mesh with this frame's inverse matrix, which is wrong as soon as the mesh itself travels; standing still avoids it.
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

const HUB = new THREE.Vector3();
const REST = new THREE.Matrix4();
/**
 * For the picture a wheel only moves the way its axle does. The way a knob of the tyre takes leads straight out of the wheel: the blur
 * would follow it and make the tyre see-through, and the smoothing of its edge would look for the last picture in the wrong place.
 */
class Rolling extends THREE.Skeleton {
  update() {
    super.update();
    const was = (this as unknown as { previousBoneMatrices: Float32Array | null }).previousBoneMatrices;
    if (!was) return;
    const now = this.boneMatrices!;
    this.bones.forEach((b, i) => {
      if (b.name !== 'wheel_front' && b.name !== 'wheel_rear') return;
      HUB.setFromMatrixPosition(REST.copy(this.boneInverses[i]).invert());
      const k = i * 16;
      for (let r = k; r < k + 3; r++) {
        const hub = (m: ArrayLike<number>) => m[r] * HUB.x + m[r + 4] * HUB.y + m[r + 8] * HUB.z + m[r + 12];
        const moved = hub(was) - hub(now);
        for (let c = 0; c < 16; c += 4) was[r + c] = now[r + c];
        was[r + 12] += moved;
      }
    });
  }
  clone() {
    return new Rolling(this.bones, this.boneInverses) as this;
  }
}

/** Put a skinned mesh into world space: see the note at the top. */
function worldSpace(m: THREE.SkinnedMesh, skeleton: THREE.Skeleton, bind: THREE.Matrix4) {
  m.bindMode = THREE.DetachedBindMode;
  m.bind(skeleton, bind);
  m.matrixAutoUpdate = m.matrixWorldAutoUpdate = false;
  m.matrix.identity();
  m.matrixWorld.identity();
  // moved along with the rider by RiderView; without it three.js would measure every vertex
  m.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 2.2);
}

/** The whole bike as one mesh whose bones are its moving nodes. `still` names nodes that do not move at this distance. */
export function fuseBike(root: THREE.Object3D, still: string[] = []): THREE.Object3D {
  root.updateMatrixWorld(true);
  const pivots = new Set(['bike', 'frame', 'steer', 'fork_upper', 'fork_lower', 'swingarm', 'wheel_front', 'wheel_rear', 'crank', 'pedal_l', 'pedal_r', 'link', 'rocker', 'shock', 'shock_shaft', 'shock_coil', 'chain_lower'].filter((n) => !still.includes(n)));
  const bones: THREE.Object3D[] = [];
  const pieces: THREE.BufferGeometry[] = [];
  const gone: THREE.Object3D[] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    let p: THREE.Object3D | null = m;
    while (p && !pivots.has(p.name)) p = p.parent;
    p ??= root;
    let b = bones.indexOf(p);
    if (b < 0) b = bones.push(p) - 1;
    const g = piece(m, m.matrixWorld, partOf(m, PARTS), false);
    const n = g.attributes.position.count;
    const idx = new Uint16Array(n * 4);
    const wgt = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      idx[i * 4] = b;
      wgt[i * 4] = 1;
    }
    g.setAttribute('skinIndex', new THREE.BufferAttribute(idx, 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(wgt, 4));
    pieces.push(g);
    gone.push(m);
  });
  for (const m of gone) m.removeFromParent();
  const m = new THREE.SkinnedMesh(mergeGeometries(pieces, false), new THREE.MeshStandardNodeMaterial());
  m.name = 'bike_fused';
  root.add(m);
  // the inverses are taken from the pose the model was saved in
  worldSpace(m, new Rolling(bones as THREE.Bone[]), new THREE.Matrix4());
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
  worldSpace(m, first.skeleton, first.bindMatrix);
  for (const q of same) q.removeFromParent();
  return root;
}

const skin = (o: THREE.Object3D) => {
  let f: THREE.SkinnedMesh | null = null;
  o.traverse((m) => {
    if (!f && (m as THREE.SkinnedMesh).isSkinnedMesh) f = m as THREE.SkinnedMesh;
  });
  return f as THREE.SkinnedMesh | null;
};
/** Hang the simpler versions of a model on the bones of the best one: one pose to work out, and no jump when they swap. */
export function joinLods(list: THREE.Object3D[]): THREE.Object3D[] {
  const root = list[0];
  const best = skin(root);
  if (!best) return list;
  best.userData.lod = 0;
  list.slice(1).forEach((o, i) => {
    const m = skin(o);
    if (!m) return;
    const bones = m.skeleton.bones.map((b) => ((b as THREE.Object3D) === o ? root : (root.getObjectByName(b.name) ?? root)) as THREE.Bone);
    m.skeleton = new Rolling(bones, m.skeleton.boneInverses);
    m.userData.lod = i + 1;
    m.removeFromParent();
    root.add(m);
  });
  return [root];
}

/** Which version is seen by cameras (layer mask 1) and which by the sun's shadow maps (1 plus a bit of their own). */
export class LodLayers extends THREE.Layers {
  main = true;
  cast = true;
  test(l: THREE.Layers) {
    return l.mask === 1 ? this.main : this.cast;
  }
}
