declare module '*/SunLightShadow3.js' {
  export const SunLightShadow: new () => import('three/webgpu').LightShadow;
}
declare module '*/shafts.js' {
  type U = { value: number };
  export function cascadesOfSun(sun: unknown): unknown[];
  export function cascadedShafts(o: { depth: unknown; camera: unknown; cascades: unknown[]; light: unknown; steps?: number; maxDistance?: number; resolutionScale?: number }): { node: any; density: U; anisotropy: U; falloff: U };
}
