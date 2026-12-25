/** Loads bikes, riders, stones and plants; falls back to stand-ins for anything that is not there yet. */
import * as THREE from 'three/webgpu';
import { smoothstep } from '../../shared/math.ts';
import { SCATTER, type ScatterKind, type World } from '../../shared/world.ts';
import { closed, fitCliffs, shapeOf } from './cliffs.ts';
import { fuseBike, fuseBody, joinLods } from './fuse.ts';
import type { Foliage, PartMaterial, SpeciesLod } from './foliage.ts';
import type { Loaders } from './loaders.ts';
import { placeholderBike, placeholderRider } from './placeholder.ts';

type Lods = THREE.Object3D[];
/** desert and alpine plants take the places the forest uses for its own kinds */
const ALIAS: Record<string, Record<string, string>> = {
  canyon: { quiver: 'treeC', searsia: 'treeC', dryshrub: 'bush', meadow: 'grass' },
  highline: { alpine: 'flower', meadow: 'grass' },
};
const base = (i: ItemInfo) => i.id.replace(/_\d+$/, '');
/**
 * Is the file really there? Only asked while things are being made. The finished game has all its files, and there a line that breaks
 * for a moment looks just like a missing file: everybody would ride as a stand-in until the page is reloaded.
 */
const exists = async (url: string) => {
  if (!import.meta.env?.DEV) return true;
  try {
    const r = await fetch(url, { method: 'HEAD' });
    // servers for single-page apps answer unknown paths with the home page and a cheerful 200
    const type = r.headers.get('content-type') ?? '';
    return r.ok && !type.includes('html') && !(type === '' && !r.headers.get('content-length'));
  } catch {
    return false;
  }
};

/**
 * A copy with plain numbers. Files store coordinates packed into 16 bits between -1 and 1; moved or scaled in place, everything
 * beyond a metre would run over and fold back in, and a boulder would become a crumpled box.
 */
export function plain(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const c = g.clone();
  for (const n of ['position', 'normal', 'uv']) {
    const a = c.attributes[n] as THREE.BufferAttribute | undefined;
    if (!a || (a.array instanceof Float32Array && !(a as unknown as { isInterleavedBufferAttribute?: boolean }).isInterleavedBufferAttribute)) continue;
    const f = new Float32Array(a.count * a.itemSize);
    for (let i = 0; i < a.count; i++) for (let k = 0; k < a.itemSize; k++) f[i * a.itemSize + k] = a.getComponent(i, k);
    c.setAttribute(n, new THREE.BufferAttribute(f, a.itemSize));
  }
  return c;
}

export class Models {
  private readonly load: Loaders;
  private readonly base: string;
  private bikes: Lods | null = null;
  private riders: Lods | null = null;
  private readonly tex = new Map<string, Promise<THREE.Texture>>();
  constructor(load: Loaders, base: string) {
    this.load = load;
    this.base = base;
  }

  texture(path: string, srgb: boolean): Promise<THREE.Texture> {
    const key = path + srgb;
    let t = this.tex.get(key);
    if (!t) {
      const url = this.base + path;
      t = (path.endsWith('.ktx2') ? (this.load.picture(this.base, path) as Promise<THREE.Texture>) : new THREE.TextureLoader().loadAsync(url)).then((q) => {
        q.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        q.wrapS = q.wrapT = THREE.RepeatWrapping;
        q.anisotropy = 8;
        q.flipY = false;
        q.needsUpdate = true;
        return q;
      });
      this.tex.set(key, t);
      // what did not arrive is asked for again next time, instead of failing until the page is reloaded
      t.catch(() => this.tex.delete(key));
    } else void t.then((q) => this.load.want(q), () => {});
    return t;
  }

  private set: ReturnType<Models['makeSet']> | null = null;
  riderSet() {
    this.set ??= this.makeSet();
    this.set.catch(() => (this.set = null));
    return this.set;
  }
  private async makeSet(): Promise<{ bikes: Lods; bodies: Lods; real: { bike: boolean; rider: boolean }; meta: { back?: [number, number, number, number] } }> {
    const get = async (names: string[], fallback: () => THREE.Object3D) => {
      const have = await Promise.all(names.map((n) => exists(this.base + n)));
      if (!have[0]) return { l: [fallback()], real: false };
      const l = await Promise.all(names.filter((_, i) => have[i]).map((n) => this.load.gltf.loadAsync(this.base + n).then((g) => g.scene as THREE.Object3D)));
      return { l, real: true };
    };
    if (!this.bikes || !this.riders) {
      const [b, r] = await Promise.all([
        get(['assets/bike/bike.glb', 'assets/bike/bike_lod1.glb', 'assets/bike/bike_lod2.glb'], placeholderBike),
        get(['assets/rider/rider.glb', 'assets/rider/rider_lod1.glb', 'assets/rider/rider_lod2.glb'], placeholderRider),
      ]);
      const small = ['link', 'rocker', 'shock', 'shock_shaft', 'shock_coil', 'chain_lower'];
      this.bikes = b.real ? joinLods(b.l.map((o, i) => fuseBike(o, i === 0 ? [] : i === 1 ? small : [...small, 'pedal_l', 'pedal_r', 'fork_upper']))) : b.l;
      this.riders = r.real ? joinLods(r.l.map(fuseBody)) : r.l;
      this.real = { bike: b.real, rider: r.real };
    }
    return { bikes: this.bikes, bodies: this.riders, real: this.real, meta: this.meta };
  }
  private look: { moss: number; stone?: number; cliff?: number } = { moss: 0 };
  /** where the number sits on the jersey, in texture coordinates from the top left (docs/RIDER.md) */
  private meta: { back?: [number, number, number, number] } = { back: [0.4147, 0.7729, 0.5204, 0.8706] };
  private real = { bike: false, rider: false };

  /** What grows and lies around on one kind of mountain. */
  private async growth(biome: string) {
    const [rocks, plants] = await Promise.all(['rocks', 'plants'].map(async (n) => ((await exists(`${this.base}assets/${n}.json`)) ? ((await fetch(`${this.base}assets/${n}.json`)).json() as Promise<ItemInfo[]>) : [])));
    const items = [...rocks, ...plants].filter((i) => i.biome.includes(biome) || !!ALIAS[biome]?.[base(i)]);
    if (biome === 'canyon') for (const i of items) if (base(i) === 'meadow') i.tint = 0xd8b070;
    // lists written by different tools: some paths start at public/, some at public/assets/
    const full = (p: string) => (p.startsWith('assets/') ? p : `assets/${p}`);
    for (const i of items) {
      i.file = full(i.file);
      if (i.tex) i.tex = { color: full(i.tex.color), normal: i.tex.normal && full(i.tex.normal), orm: i.tex.orm && full(i.tex.orm) };
      if (i.imp) i.imp = { ...i.imp, color: full(i.imp.color), normal: full(i.imp.normal) };
      if (i.textures) for (const k in i.textures) i.textures[k] = full(i.textures[k]);
    }
    return { items, plants };
  }

  /** Send for the pictures of a mountain while its shape is still being worked out. Nobody waits for this, and what gets lost is asked for again. */
  async ahead(biome: string) {
    const { items } = await (this.soon = this.growth(biome));
    for (const i of items) {
      const t = i.textures;
      for (const [p, srgb] of [[i.tex?.color, true], [i.tex?.normal, false], [i.tex?.orm, false], [t?.leafColor, true], [t?.leafNormal, false], [t?.barkColor, true], [t?.barkNormal, false], [t?.barkOrm, false], [i.imp?.color, true], [i.imp?.normal, false]] as const)
        if (p) this.texture(p, srgb).catch(() => {});
    }
  }
  private soon: ReturnType<Models['growth']> | null = null;

  /** The files of a kind of mountain that are not here yet, the ground first. */
  async files(biome: string): Promise<string[]> {
    const { items } = await this.growth(biome);
    const pictures = items.flatMap((i) => [i.tex?.color, i.tex?.normal, i.tex?.orm, ...Object.values(i.textures ?? {}), i.imp?.color, i.imp?.normal]);
    const need = pictures.filter((p): p is string => !!p && !this.tex.has(`${p}true`) && !this.tex.has(`${p}false`));
    const g = `assets/ground/${biome}`;
    return [...new Set([`${g}.json`, `${g}_a.ktx2`, `${g}_n.ktx2`, ...items.map((i) => i.file), ...need])].flatMap((p) => this.load.parts(p));
  }

  /** Stones, trees and plants for a world, into the foliage system. */
  async scatter(w: World, f: Foliage, look: { moss: number; stone?: number; cliff?: number }) {
    this.look = look;
    const biome = w.def.biome;
    const soon = this.soon;
    this.soon = null;
    const { items, plants } = await (soon ?? this.growth(biome)).catch(() => this.growth(biome));
    // the rim of the map dips under the land around it, and what stands there goes down with it (see Terrain)
    const dip = (q: number[] | Float32Array) => {
      for (let i = 0; i < q.length; i += 8) {
        const rim = Math.min(q[i] - w.hf.x0, w.hf.x1 - q[i], q[i + 2] - w.hf.z0, w.hf.z1 - q[i + 2]);
        if (rim < 9) q[i + 1] -= 13 * (1 - smoothstep(0, 9, rim));
      }
      return q;
    };
    await Promise.all(
      w.scatter.map(async (set) => {
        // pebbles are the small stones again, much smaller
        const from = set.kind === 'pebble' ? 'rockS' : set.kind;
        const kinds = items.filter((i) => (ALIAS[biome]?.[base(i)] ?? i.kind) === from);
        const n = Math.max(1, kinds.length);
        // share the places out over the variants
        const lists: number[][] = Array.from({ length: n }, () => []);
        for (let i = 0; i < set.count; i++) {
          const q = dip(set.data.slice(i * 8, i * 8 + 8));
          lists[Math.floor(q[7] * 997) % n].push(...q);
        }
        if (!kinds.length) {
          // stand-ins only while the real forest is missing; elsewhere an empty place is better
          const s = plants.length ? null : standIn(set.kind);
          if (s) f.add({ name: set.kind, ...s, instances: new Float32Array(lists[0]) });
          return;
        }
        if (set.kind === 'cliff') {
          const faces = await Promise.all(kinds.map((k) => this.species(k, 'cliff')));
          let last = performance.now();
          const breathe = async () => {
            if (performance.now() - last < 7) return;
            await new Promise((r) => setTimeout(r));
            last = performance.now();
          };
          const fitted = await fitCliffs(w, set.data, faces.map((s) => shapeOf(s.lods[0].parts[0].geometry)), breathe);
          faces.forEach((s, i) => fitted[i].length && f.add({ ...s, instances: new Float32Array(dip(fitted[i])) }));
          return;
        }
        await Promise.all(
          kinds.map(async (k, i) => {
            if (!lists[i].length) return;
            f.add({ ...(await this.species(k, set.kind)), instances: new Float32Array(lists[i]) });
          }),
        );
      }),
    );
  }

  private lists: Promise<ItemInfo[]> | null = null;
  private readonly items = new Map<string, Promise<Item | null>>();
  /** by id from props.json or rocks.json */
  item(id: string): Promise<Item | null> {
    let p = this.items.get(id);
    if (!p) {
      this.items.set(id, (p = this.loadItem(id)));
      // asked for again next time; until then the mountain is not ready, or there would be things in the way that nobody sees
      p.catch(() => this.items.delete(id));
    } else
      void p.then((i) => {
        const m = i?.material as THREE.MeshStandardMaterial | undefined;
        this.load.want(m?.map, m?.normalMap, m?.roughnessMap);
      }, () => {});
    return p;
  }
  private async loadItem(id: string): Promise<Item | null> {
    this.lists ??= Promise.all(['props', 'rocks'].map((n) => fetch(`${this.base}assets/${n}.json`).then((r) => r.json() as Promise<ItemInfo[]>))).then((l) => l.flat());
    this.lists.catch(() => (this.lists = null));
    const k = (await this.lists).find((i) => i.id === id);
    if (!k?.tex) return null;
    const full = (q: string) => (q.startsWith('assets/') ? q : `assets/${q}`);
    const [g, map, normalMap, orm] = await Promise.all([this.load.gltf.loadAsync(this.base + full(k.file)), this.texture(full(k.tex.color), true), k.tex.normal ? this.texture(full(k.tex.normal), false) : null, k.tex.orm ? this.texture(full(k.tex.orm), false) : null]);
    const read = (node: THREE.Object3D) => {
      let geometry: THREE.BufferGeometry | null = null;
      node.updateMatrixWorld(true);
      node.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh || geometry) return;
        geometry = plain(m.geometry).applyMatrix4(m.matrixWorld);
      });
      return geometry as THREE.BufferGeometry | null;
    };
    const lods = ['LOD0', 'LOD1', 'LOD2'].map((n) => g.scene.getObjectByName(n)).filter((o): o is THREE.Object3D => !!o).map(read).filter((o): o is THREE.BufferGeometry => !!o);
    if (!lods.length) {
      const all = read(g.scene);
      if (!all) return null;
      lods.push(all);
    }
    const material = new THREE.MeshStandardNodeMaterial({ map, normalMap, normalScale: new THREE.Vector2(1, -1), roughnessMap: orm, aoMap: orm, metalnessMap: orm, metalness: 1, roughness: 1 });
    return { geometry: lods[0], lods, material, size: k.size ?? [1, 1, 1] };
  }

  private async species(k: ItemInfo, kind: ScatterKind) {
    const g = await this.load.gltf.loadAsync(this.base + k.file);
    const leafy = !kind.startsWith('rock') && kind !== 'cliff' && kind !== 'pebble';
    // stones come in all sizes; bring them to the size the physics expects
    const fit = ({ rockL: 1.55, rockM: 0.62, rockS: 0.17, pebble: 0.17 } as Record<string, number>)[kind];
    const grow = fit ? fit / k.radius : 1;
    const lods: SpeciesLod[] = [];
    const far = kind === 'pebble' ? [2.6, 7, 24] : k.switch && (kind === 'grass' || kind === 'flower') ? [k.switch[0], k.switch[1], 54] : k.switch ?? (kind === 'cliff' ? [38, 110, 500] : kind === 'rockL' ? [30, 90, 420] : kind === 'rockM' ? [16, 48, 150] : kind === 'rockS' ? [7, 20, 48] : [14, 40, 90]);
    const own: Record<string, PartMaterial> = {};
    if (k.tex) {
      const [map, normalMap, orm] = await Promise.all([this.texture(k.tex.color, true), k.tex.normal ? this.texture(k.tex.normal, false) : null, k.tex.orm ? this.texture(k.tex.orm, false) : null]);
      own.rock = { kind: 'rock', map, normalMap, orm, moss: Math.min(1, this.look.moss * (kind === 'cliff' ? 1.5 : 1)), stone: kind === 'cliff' ? this.look.cliff ?? this.look.stone : this.look.stone };
    }
    const t = k.textures;
    const [leafMap, leafNormal, barkMap, barkNormal, barkOrm] = await Promise.all([
      t?.leafColor ? this.texture(t.leafColor, true) : null,
      t?.leafNormal ? this.texture(t.leafNormal, false) : null,
      t?.barkColor ? this.texture(t.barkColor, true) : null,
      t?.barkNormal ? this.texture(t.barkNormal, false) : null,
      t?.barkOrm ? this.texture(t.barkOrm, false) : null,
    ]);
    for (let l = 0; l < 3; l++) {
      const node = g.scene.getObjectByName(`LOD${l}`);
      if (!node) continue;
      node.updateMatrixWorld(true);
      const parts: SpeciesLod['parts'] = [];
      node.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const src = m.material as THREE.MeshStandardMaterial;
        let geo = plain(m.geometry).applyMatrix4(m.matrixWorld);
        if (kind === 'cliff') geo = closed(geo);
        if (grow !== 1) geo.scale(grow, grow, grow);
        const isLeaf = /leaf|card|grass|foliage/i.test(src.name);
        const mat: PartMaterial = own.rock ?? {
          kind: isLeaf ? 'leaf' : 'bark',
          map: (isLeaf ? leafMap : barkMap) ?? src.map!,
          normalMap: (isLeaf ? leafNormal : barkNormal) ?? src.normalMap,
          orm: isLeaf ? null : (barkOrm ?? src.roughnessMap ?? src.aoMap),
          moss: !isLeaf && (kind === 'log' || kind === 'stump') ? 0.35 : 0,
          alphaTest: isLeaf ? (k.alphaTest ?? 0.4) : undefined,
          translucency: isLeaf && k.translucency && k.translucency !== '#000000' ? new THREE.Color(k.translucency).getHex() : undefined,
          wind: isLeaf || kind.startsWith('tree') || kind === 'sapling' ? (kind.startsWith('tree') ? 0.34 : kind === 'grass' || kind === 'flower' ? 0.14 : 0.1) : undefined,
          groundLit: kind === 'grass' || kind === 'flower',
          tint: k.tint,
        };
        parts.push({ geometry: geo, material: mat });
      });
      if (parts.length) lods.push({ parts, far: far[l], shadow: kind === 'grass' || kind === 'flower' || kind === 'debris' || kind === 'rockS' || kind === 'pebble' ? false : l < 2 || kind.startsWith('tree') });
    }
    if (k.imp) {
      const [map, normalMap] = await Promise.all([this.texture(k.imp.color, true), this.texture(k.imp.normal, false)]);
      const c = new THREE.PlaneGeometry(k.imp.w, k.imp.h);
      c.translate(0, k.imp.h / 2 + (k.imp.y0 ?? 0), 0);
      // images are stored top row first
      const uv = c.attributes.uv as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
      lods.push({ parts: [{ geometry: c, material: { kind: 'card', map, normalMap, alphaTest: 0.42, translucency: k.translucency ? new THREE.Color(k.translucency).getHex() : undefined, views: k.imp.views } }], far: 1500, shadow: false });
    }
    const tall = kind.startsWith('tree') || kind === 'snag';
    return { name: k.id, lods, radius: Math.max(k.radius, k.height / 2) * grow, height: k.height * grow, thin: ['grass', 'fern', 'flower', 'debris', 'rockS', 'bush', 'pebble'].includes(kind), casts: tall || leafy === false };
  }
}

interface ItemInfo {
  id: string;
  kind: string;
  biome: string[];
  file: string;
  height: number;
  radius: number;
  switch?: number[];
  tex?: { color: string; normal?: string; orm?: string };
  alphaTest?: number;
  translucency?: string;
  imp?: { color: string; normal: string; w: number; h: number; y0?: number; views: number };
  textures?: Record<string, string>;
  size?: [number, number, number];
  tint?: number;
}

type HandProps = { stick: THREE.Group; bottle: THREE.Group };
let inHand: HandProps | null = null;
/** What people hit and throw: a broken branch and a drinks bottle, origin where the hand holds it, long axis +Y. All share one shape. */
export function handProps(): HandProps {
  inHand ??= makeHandProps();
  return { stick: inHand.stick.clone(), bottle: inHand.bottle.clone() };
}
function makeHandProps(): HandProps {
  const wood = new THREE.MeshStandardMaterial({ color: 0x5b4632, roughness: 0.95 });
  const stick = new THREE.Group();
  const main = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.021, 0.74, 7, 5).translate(0, 0.28, 0), wood);
  const p = main.geometry.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    p.setX(i, p.getX(i) + Math.sin(y * 8) * 0.012);
    p.setZ(i, p.getZ(i) + Math.cos(y * 6) * 0.01);
  }
  const twig = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.009, 0.16, 5).translate(0, 0.08, 0), wood);
  twig.position.set(0.01, 0.4, 0);
  twig.rotation.z = -0.8;
  stick.add(main, twig);
  const bottle = new THREE.Group();
  const prof = [[0, -0.1], [0.034, -0.1], [0.037, -0.09], [0.037, 0.0], [0.032, 0.012], [0.032, 0.03], [0.037, 0.042], [0.037, 0.075], [0.022, 0.1], [0.022, 0.112], [0.012, 0.114], [0.011, 0.13], [0, 0.131]].map(([x, y]) => new THREE.Vector2(x, y));
  bottle.add(new THREE.Mesh(new THREE.LatheGeometry(prof, 18), new THREE.MeshStandardMaterial({ color: 0xdfe8ea, roughness: 0.35 })));
  bottle.add(new THREE.Mesh(new THREE.CylinderGeometry(0.0378, 0.0378, 0.05, 18, 1, true).translate(0, -0.05, 0), new THREE.MeshStandardMaterial({ color: 0xe8431a, roughness: 0.45 })));
  for (const o of [stick, bottle]) o.traverse((m) => (m.castShadow = true));
  return { stick, bottle };
}

/** A single prop or stone as an ordinary mesh, for things that move or stand alone. */
export interface Item {
  geometry: THREE.BufferGeometry;
  /** the same thing with fewer and fewer triangles, best first */
  lods: THREE.BufferGeometry[];
  material: THREE.Material;
  size: [number, number, number];
}

// ---------------------------------------------------------------- stand-ins
function blob(c: string, draw: (g: CanvasRenderingContext2D, s: number) => void) {
  const s = 256;
  const cv = document.createElement('canvas');
  cv.width = cv.height = s;
  const g = cv.getContext('2d')!;
  g.fillStyle = c;
  draw(g, s);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.flipY = false;
  t.needsUpdate = true;
  return t;
}
let cache: Record<string, THREE.Texture> | null = null;
function standIn(kind: ScatterKind): Omit<Parameters<Foliage['add']>[0], 'name' | 'instances'> | null {
  cache ??= {
    bark: blob('#4a3a2c', (g, s) => g.fillRect(0, 0, s, s)),
    rock: blob('#6d6c66', (g, s) => g.fillRect(0, 0, s, s)),
    needles: blob('#2c4023', (g, s) => {
      for (let i = 0; i < 900; i++) g.fillRect(((i * 97) % s) + 3 * Math.sin(i), ((i * 53) % s) * 0.98, 2, 26);
    }),
    grass: blob('#566f2c', (g, s) => {
      for (let i = 0; i < 26; i++) {
        g.beginPath();
        g.moveTo((i * 37) % s, s);
        g.quadraticCurveTo((i * 37) % s, s * 0.5, ((i * 37) % s) + ((i * 71) % 60) - 30, s * (0.05 + ((i * 13) % 40) / 100));
        g.lineWidth = 6;
        g.strokeStyle = '#566f2c';
        g.stroke();
      }
    }),
  };
  const c = cache;
  const withColor = (g: THREE.BufferGeometry, wind: (y: number) => number) => {
    const p = g.attributes.position;
    const a = new Float32Array(p.count * 4);
    for (let i = 0; i < p.count; i++) a.set([wind(p.getY(i)), 0.3, 0.9, 1], i * 4);
    g.setAttribute('color', new THREE.BufferAttribute(a, 4));
    return g;
  };
  if (kind === 'treeA' || kind === 'treeB' || kind === 'treeC') {
    const h = kind === 'treeA' ? 27 : kind === 'treeB' ? 16 : 18;
    const r = kind === 'treeA' ? 0.34 : kind === 'treeB' ? 0.24 : 0.2;
    const from = kind === 'treeA' ? 8 : kind === 'treeB' ? 2.5 : 9;
    const mk = (sides: number, rings: number) => {
      const trunk = withColor(new THREE.CylinderGeometry(r * 0.25, r, h, sides).translate(0, h / 2, 0), () => 0);
      const cone = withColor(new THREE.ConeGeometry(kind === 'treeA' ? 3.6 : 2.4, h - from, sides * 2, rings, true).translate(0, from + (h - from) / 2, 0), (y) => (y / h) * 0.6);
      return [
        { geometry: trunk as THREE.BufferGeometry, material: { kind: 'bark' as const, map: c.bark, roughness: 0.95 } },
        { geometry: cone as THREE.BufferGeometry, material: { kind: 'leaf' as const, map: c.needles, alphaTest: 0.4, translucency: 0x6f8f30, wind: 0.3 } },
      ];
    };
    return { lods: [{ parts: mk(9, 6), far: 40, shadow: true }, { parts: mk(6, 2), far: 120, shadow: true }, { parts: mk(4, 1), far: 900, shadow: false }], radius: h / 2, height: h, casts: true };
  }
  if (kind === 'grass' || kind === 'fern' || kind === 'flower') {
    const g = new THREE.PlaneGeometry(0.7, 0.45).translate(0, 0.22, 0);
    const uv = g.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
    withColor(g, (y) => y);
    return { lods: [{ parts: [{ geometry: g, material: { kind: 'leaf', map: c.grass, alphaTest: 0.4, translucency: 0x9fb44a, wind: 0.14, groundLit: true } }], far: 45, shadow: false }], radius: 0.6, height: 0.5, thin: true };
  }
  if (kind.startsWith('rock')) {
    const r = kind === 'rockL' ? 1.3 : kind === 'rockM' ? 0.55 : 0.14;
    const g = new THREE.IcosahedronGeometry(r, 2).scale(1, 0.75, 1);
    g.setIndex(Array.from({ length: g.attributes.position.count }, (_, i) => i));
    return { lods: [{ parts: [{ geometry: g, material: { kind: 'rock', map: c.rock, roughness: 0.95 } }], far: kind === 'rockS' ? 40 : 300, shadow: kind !== 'rockS' }], radius: r, height: r, casts: true };
  }
  return null;
}
void SCATTER;
