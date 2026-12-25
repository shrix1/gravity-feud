/** Builds a mountain off the main thread. */
import { buildMaps } from '../../shared/maps.ts';
import { trackById } from '../../shared/tracks/index.ts';
import { buildWorld } from '../../shared/world.ts';

self.onmessage = (e: MessageEvent<{ id: string }>) => {
  const w = buildWorld(trackById(e.data.id));
  const maps = buildMaps(w);
  const { hf, ...rest } = w;
  const pack = { nx: hf.nx, nz: hf.nz, x0: hf.x0, z0: hf.z0, cell: hf.cell, data: hf.data };
  const move: Transferable[] = [hf.data.buffer as ArrayBuffer, maps.shape.buffer as ArrayBuffer, maps.trail.buffer as ArrayBuffer, maps.cover.buffer as ArrayBuffer, maps.far.h.buffer as ArrayBuffer];
  if (maps.far.deep) move.push(maps.far.deep.buffer as ArrayBuffer);
  for (const s of w.scatter) move.push(s.data.buffer as ArrayBuffer);
  (self as unknown as Worker).postMessage({ world: rest, hf: pack, maps }, move);
};
