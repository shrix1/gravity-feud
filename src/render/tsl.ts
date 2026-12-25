/** TSL without the type wrestling: shader code is checked by the shader compiler, not by TypeScript. */
import * as THREE from 'three/webgpu';
import * as TSL from 'three/tsl';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const T = TSL as any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type N = any;

/** 1 up to `a`, 0 from `b` on. (smoothstep with swapped edges is undefined on some graphics cards.) */
export const falloff = (a: number, b: number, x: N): N => T.smoothstep(a, b, x).oneMinus();

/** Constant colour from a hex number, in linear light. Never hand a Color or Vector3 object to vec3(): that silently gives zero. */
export const rgb = (hex: number): N => {
  const c = new THREE.Color(hex);
  return T.vec3(c.r, c.g, c.b);
};
export const v3 = (v: THREE.Vector3): N => T.vec3(v.x, v.y, v.z);

/**
 * Earth, grass and bark do not mirror the sky at flat angles the way a smooth board does: behind every grain and blade there is
 * a shadow. `k` = 1 is the usual shine, 0 none at all.
 */
export function matte(m: THREE.MeshStandardNodeMaterial, k: N) {
  (m as unknown as { setupSpecular: () => void }).setupSpecular = () => {
    const c = T.vec3(0.04).mul(k);
    T.specularColor.assign(c);
    T.specularColorBlended.assign(c);
    T.specularF90.assign(k);
  };
}

const SWAYS = new WeakMap<THREE.Material, (was: boolean) => N>();
/**
 * Movement written down in the pose the model was made in: it is added before the bones take over, so cloth flutters the same way
 * whatever the body does. `way(true)` is where it was a picture ago, which the temporal filter wants to know.
 */
export function sway(m: THREE.Material, way: (was: boolean) => N) {
  const q = m as unknown as { setupPosition(b: N): N };
  const plain = q.setupPosition;
  SWAYS.set(m, way);
  q.setupPosition = function (b: N) {
    T.positionLocal.addAssign(way(false));
    if (b.needsPreviousData?.()) T.positionPrevious.addAssign(way(true));
    return plain.call(this, b);
  };
}
/** the same movement for another material on the same model */
export function swayLike(m: THREE.Material, of: THREE.Material) {
  const way = SWAYS.get(of);
  if (way) sway(m, way);
}
/** Bends a normal (as the camera sees it) by the slope of something `h` metres high. */
export function ripple(n: N, h: N): N {
  return T.Fn(() => {
    const x = T.positionView.dFdx().toVar();
    const y = T.positionView.dFdy().toVar();
    const me = n.toVar();
    const a = y.cross(me).toVar();
    const b = me.cross(x).toVar();
    const det = x.dot(a).mul(T.faceDirection).toVar();
    const up = h.toVar();
    return det.abs().mul(me).sub(det.sign().mul(up.dFdx().mul(a).add(up.dFdy().mul(b)))).normalize();
  })();
}
