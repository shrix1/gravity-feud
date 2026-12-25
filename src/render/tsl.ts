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
