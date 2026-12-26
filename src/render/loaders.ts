import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { either, json, ownOf } from '../net/route.ts';
import type { Gfx } from './gfx.ts';
import type { GroundLayers } from './terrain.ts';

/** the big pictures, which come in two parts (vite.config.ts) */
declare const __TOPS__: string[];
const topOf = (path: string) => path.replace(/\.ktx2$/, '.top.ktx2');
/** the largest size of a picture that is on show without it */
interface Top {
  url: string;
  tex: THREE.CompressedTexture;
  job: Promise<void> | null;
  gone: () => void;
}

export class Loaders {
  readonly ktx2: KTX2Loader;
  readonly gltf: GLTFLoader;
  private readonly big = new Set(__TOPS__.map((f) => `assets/${f}`));
  private readonly half = new WeakMap<THREE.Texture, Top>();
  /** what the mountain on show still lacks */
  private readonly open = new Set<Top>();
  /** The title does not wait for the largest sizes, and they do not get in its way: the first sharp() sends for them. */
  private later = true;
  constructor(gfx: Gfx, base: string) {
    this.ktx2 = new KTX2Loader().setTranscoderPath(`${base}basis/`).detectSupport(gfx.renderer as never);
    // three.js remembers for ever that its transcoder did not arrive, and with it every other picture fails, however often one tries again
    const k = this.ktx2 as unknown as { init(): Promise<void>; transcoderPending: Promise<void> | null };
    const init = k.init.bind(k);
    k.init = () => {
      // (it also counts every start as another loader, and warns about the second one: here it is the same one that starts again)
      const first = k.transcoderPending;
      const p = init();
      if (!first)
        p.catch(() => {
          k.transcoderPending = null;
          this.ktx2.dispose();
          this.ktx2.setTranscoderPath(ownOf(`${base}basis/`));
        });
      return p;
    };
    this.gltf = new GLTFLoader().setKTX2Loader(this.ktx2).setMeshoptDecoder(MeshoptDecoder);
  }
  /** a model, with everything in it */
  model(url: string) {
    return either(url, (u) => this.gltf.loadAsync(u));
  }
  /** A compressed picture. Of a big one this is everything but the largest size, a quarter of the bytes; sharp() brings the rest. */
  async picture(base: string, path: string): Promise<THREE.CompressedTexture> {
    const tex = (await either(base + path, (u) => this.ktx2.loadAsync(u))) as THREE.CompressedTexture;
    if (this.big.has(path)) {
      const top: Top = { url: base + topOf(path), tex, job: null, gone: () => this.drop(top) };
      tex.addEventListener('dispose', top.gone);
      this.half.set(tex, top);
      this.want(tex);
    }
    return tex;
  }
  /** the files a picture arrives in */
  parts(path: string): string[] {
    return this.big.has(path) ? [path, topOf(path)] : [path];
  }
  /** These pictures belong to the mountain that is being made. */
  want(...list: (THREE.Texture | null | undefined)[]) {
    for (const t of list) {
      const top = t && this.half.get(t);
      if (!top) continue;
      this.open.add(top);
      if (!this.later) this.fetch(top).catch(() => {});
    }
  }
  /** Another mountain is about to be made: what the last one still lacks waits until somebody rides there again. */
  fresh() {
    this.open.clear();
  }
  /** is anything on show without its largest size? */
  get blunt() {
    return this.open.size > 0;
  }
  /**
   * Get every largest size that is missing. One that does not arrive is asked for once more; after that its picture stays a little soft
   * until the next race, which is better than no race. `calm`: somebody is looking, a few at a time will do.
   */
  async sharp(calm = false): Promise<void> {
    this.later = false;
    const list = [...this.open];
    const lane = async () => {
      for (let t = list.shift(); t; t = list.shift()) {
        const top = t;
        // somebody has gone to another mountain in the meantime, and that one needs the line now
        if (!this.open.has(top)) continue;
        await this.fetch(top)
          .catch(() => new Promise((r) => setTimeout(r, 1000)).then(() => this.fetch(top)))
          .catch((e: unknown) => console.warn('stays soft', top.url, e));
        if (calm) await new Promise((r) => setTimeout(r, 40));
      }
    };
    await Promise.all(Array.from({ length: calm ? 4 : 16 }, lane));
  }
  private fetch(t: Top): Promise<void> {
    return (t.job ??= either(t.url, (u) => this.ktx2.loadAsync(u)).then(
      (q) => {
        if (this.half.get(t.tex) !== t) return;
        this.drop(t);
        crown(t.tex, q as THREE.CompressedTexture);
      },
      (e: unknown) => {
        t.job = null;
        throw e;
      },
    ));
  }
  private drop(t: Top) {
    t.tex.removeEventListener('dispose', t.gone);
    this.half.delete(t.tex);
    this.open.delete(t);
  }
  async ground(base: string, biome: string): Promise<GroundLayers> {
    const [albedo, normal, info] = await Promise.all([
      this.picture(base, `assets/ground/${biome}_a.ktx2`),
      this.picture(base, `assets/ground/${biome}_n.ktx2`),
      json<GroundLayers['info']>(`${base}assets/ground/${biome}.json`),
    ]);
    for (const t of [albedo, normal] as THREE.Texture[]) {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = 8;
      t.needsUpdate = true;
    }
    return { albedo, normal, info } as GroundLayers;
  }
}

/** Put the largest size of a picture on top of the others. Whoever uses the picture notices nothing but the sharpness. */
export function crown(t: THREE.CompressedTexture, top: THREE.CompressedTexture) {
  // the card keeps a picture in the size it was made with, so it has to be made anew
  t.dispose();
  t.mipmaps = [...top.mipmaps!, ...t.mipmaps!];
  const { width, height } = top.image as { width: number; height: number };
  t.image = { ...(t.image as object), width, height } as never;
  t.needsUpdate = true;
}
