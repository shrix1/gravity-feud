import type { GroundMaps } from '../../shared/maps.ts';
import { HeightField } from '../../shared/heightfield.ts';
import type { World } from '../../shared/world.ts';

export function loadWorld(id: string): Promise<{ world: World; maps: GroundMaps }> {
  return new Promise((res, rej) => {
    const w = new Worker(new URL('./world.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e) => {
      const { world, hf, maps } = e.data;
      w.terminate();
      res({ world: { ...world, hf: new HeightField(hf.nx, hf.nz, hf.x0, hf.z0, hf.cell, hf.data) }, maps });
    };
    w.onerror = (e) => {
      w.terminate();
      rej(new Error(`world worker: ${e.message ?? 'its script did not arrive'}`));
    };
    w.postMessage({ id });
  });
}
