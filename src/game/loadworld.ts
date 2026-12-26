import type { GroundMaps } from '../../shared/maps.ts';
import { HeightField } from '../../shared/heightfield.ts';
import type { World } from '../../shared/world.ts';
import { get } from '../net/route.ts';
import script from './world.worker.ts?worker&url';

/** A worker has to come from the page's own server. One from the other server (src/start.js) is fetched as a text, and that counts as our own. */
async function worker(): Promise<Worker> {
  if (new URL(script, location.href).origin === location.origin) return new Worker(script, { type: 'module' });
  const url = URL.createObjectURL(new Blob([await get(script, (r) => r.text())], { type: 'text/javascript' }));
  const w = new Worker(url, { type: 'module' });
  // it has started once it answers for the first time
  w.addEventListener('message', () => URL.revokeObjectURL(url), { once: true });
  return w;
}

export async function loadWorld(id: string): Promise<{ world: World; maps: GroundMaps }> {
  const w = await worker();
  return new Promise((res, rej) => {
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
