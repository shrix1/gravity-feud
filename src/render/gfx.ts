/** Renderer set-up and quality levels. */
import * as THREE from 'three/webgpu';

export type Quality = 'low' | 'medium' | 'high' | 'ultra';

export interface Level {
  /** internal resolution relative to CSS pixels */
  scale: number;
  shadow: number;
  shadowFar: number;
  aoSamples: number;
  shaftSteps: number;
  blurTaps: number;
  /** share of grass and small plants drawn, and how far */
  plants: number;
  plantFar: number;
  treeFar: number;
  aa: boolean;
}

export const LEVELS: Record<Quality, Level> = {
  low: { scale: 0.75, shadow: 1024, shadowFar: 90, aoSamples: 0, shaftSteps: 0, blurTaps: 0, plants: 0.35, plantFar: 0.6, treeFar: 0.7, aa: true },
  medium: { scale: 0.9, shadow: 1536, shadowFar: 130, aoSamples: 8, shaftSteps: 14, blurTaps: 7, plants: 0.65, plantFar: 0.8, treeFar: 0.85, aa: true },
  high: { scale: 1, shadow: 2048, shadowFar: 190, aoSamples: 14, shaftSteps: 22, blurTaps: 10, plants: 1, plantFar: 1, treeFar: 1, aa: true },
  ultra: { scale: 1.35, shadow: 2048, shadowFar: 240, aoSamples: 16, shaftSteps: 28, blurTaps: 14, plants: 1, plantFar: 1.35, treeFar: 1.3, aa: true },
};

export interface Gfx {
  renderer: THREE.WebGPURenderer;
  webgpu: boolean;
}

export async function createGfx(canvas: HTMLCanvasElement, forceWebGL = false): Promise<Gfx> {
  const requiredLimits: Record<string, number> = {};
  try {
    const adapter = await (navigator as Navigator & { gpu?: GPU }).gpu?.requestAdapter({ powerPreference: 'high-performance' });
    const want: Record<string, number> = { maxSampledTexturesPerShaderStage: 32, maxStorageBufferBindingSize: 2 ** 30, maxBufferSize: 2 ** 30, maxColorAttachmentBytesPerSample: 64, maxTextureDimension2D: 16384 };
    if (adapter) for (const k in want) requiredLimits[k] = Math.min(want[k], (adapter.limits as unknown as Record<string, number>)[k]);
  } catch {
    // no WebGPU: the renderer falls back to WebGL 2 by itself
  }
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: false, powerPreference: 'high-performance', requiredLimits, forceWebGL } as never);
  await renderer.init();
  renderer.shadowMap.enabled = true;
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1;
  const webgpu = (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend === true;
  return { renderer, webgpu };
}
