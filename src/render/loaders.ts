import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { Gfx } from './gfx.ts';
import type { GroundLayers } from './terrain.ts';

export class Loaders {
  readonly ktx2: KTX2Loader;
  readonly gltf: GLTFLoader;
  constructor(gfx: Gfx, base: string) {
    this.ktx2 = new KTX2Loader().setTranscoderPath(`${base}basis/`).detectSupport(gfx.renderer as never);
    // three.js remembers for ever that its transcoder did not arrive, and with it every other picture fails, however often one tries again
    const k = this.ktx2 as unknown as { init(): Promise<void>; transcoderPending: Promise<void> | null };
    const init = k.init.bind(k);
    k.init = () => {
      const p = init();
      p.catch(() => (k.transcoderPending = null));
      return p;
    };
    this.gltf = new GLTFLoader().setKTX2Loader(this.ktx2).setMeshoptDecoder(MeshoptDecoder);
  }
  async ground(base: string, biome: string): Promise<GroundLayers> {
    const [albedo, normal, info] = await Promise.all([
      this.ktx2.loadAsync(`${base}assets/ground/${biome}_a.ktx2`),
      this.ktx2.loadAsync(`${base}assets/ground/${biome}_n.ktx2`),
      fetch(`${base}assets/ground/${biome}.json`).then((r) => r.json()),
    ]);
    for (const t of [albedo, normal] as THREE.Texture[]) {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = 8;
      t.needsUpdate = true;
    }
    return { albedo, normal, info } as GroundLayers;
  }
}
