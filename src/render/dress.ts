/**
 * Paint, cloth, rubber and mud. All riders share one set of materials; what differs between them (colours, number, dirt) is
 * read from the object being drawn, so eight different riders cost no more shaders than one.
 */
import * as THREE from 'three/webgpu';
import type { RiderLook } from '../../shared/types.ts';
import { PARTS } from './fuse.ts';
import type { Models } from './models.ts';
import { type N, rgb, T } from './tsl.ts';

export interface Kit {
  primary: THREE.Color;
  secondary: THREE.Color;
  accent: THREE.Color;
  bikeA: THREE.Color;
  bikeB: THREE.Color;
  helmet: THREE.Color;
  rims: THREE.Color;
  number: number;
  /** 0 clean … 1 caked */
  dirt: number;
}
export const kitOf = (l: RiderLook): Kit => ({
  primary: new THREE.Color(l.primary),
  secondary: new THREE.Color(l.secondary),
  accent: new THREE.Color(l.accent),
  bikeA: new THREE.Color(l.bikeA),
  bikeB: new THREE.Color(l.bikeB),
  helmet: new THREE.Color(l.helmet),
  rims: new THREE.Color(l.rims ?? l.accent),
  number: l.number,
  dirt: 0.18,
});

const colour = (k: keyof Kit) => T.uniform(new THREE.Color(1, 1, 1)).onObjectUpdate(({ object }: { object: THREE.Object3D }, self: { value: THREE.Color }) => self.value.copy(((object.userData.kit as Kit | undefined)?.[k] as THREE.Color | undefined) ?? WHITE));
const value = (k: keyof Kit, d: number) => T.uniform(d).onObjectUpdate(({ object }: { object: THREE.Object3D }) => ((object.userData.kit as Kit | undefined)?.[k] as number | undefined) ?? d);
const WHITE = new THREE.Color(0.8, 0.8, 0.8);

let digits: THREE.CanvasTexture | null = null;
/** 0-9 side by side in race-plate lettering */
function digitSheet() {
  if (digits) return digits;
  const c = document.createElement('canvas');
  c.width = 1280;
  c.height = 192;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, 1280, 192);
  g.fillStyle = '#fff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = '900 186px "Barlow Condensed","Avenir Next Condensed","Arial Narrow",Impact,sans-serif';
  for (let i = 0; i < 10; i++) g.fillText(String(i), i * 128 + 64, 104, 116);
  digits = new THREE.CanvasTexture(c);
  digits.flipY = false;
  digits.colorSpace = THREE.NoColorSpace;
  digits.anisotropy = 8;
  digits.needsUpdate = true;
  return digits;
}
/** 1 where the two-digit number is, inside the unit square `uv` (v down) */
export function numberMask(uv: N, num: N): N {
  const t = digitSheet();
  const n = num.add(0.5).floor();
  const tens = n.div(10).floor().mod(10);
  const ones = n.mod(10);
  const two = n.greaterThanEqual(10);
  // one digit is centred, two share the width
  const x2 = uv.x.mul(2);
  const x1 = uv.x.sub(0.25).mul(2);
  const x = T.select(two, x2.fract(), x1);
  const d = T.select(two, T.select(x2.lessThan(1), tens, ones), ones);
  const inside = uv.x.greaterThan(0.01).and(uv.x.lessThan(0.99)).and(uv.y.greaterThan(0.01)).and(uv.y.lessThan(0.99)).and(T.select(two, T.bool(true), x1.greaterThan(0.02).and(x1.lessThan(0.98))));
  const s = T.texture(t, T.vec2(x.clamp(0.02, 0.98).add(d).div(10), uv.y)).level(T.float(1)).r;
  return T.select(inside, T.smoothstep(0.35, 0.6, s), 0);
}

export class Dresser {
  private bike: Record<string, THREE.Material> | null = null;
  private body: Record<string, THREE.Material> | null = null;
  rig: LinkageTable | null = null;
  private readonly models: Models;
  private readonly base: string;
  /** dirt colour of the mountain we are on */
  readonly uDirt = T.uniform(new THREE.Color(0x4a3a2b));
  constructor(models: Models, base: string) {
    this.models = models;
    this.base = base;
  }

  /** One material for a whole bike; the vertex attribute `part` says what each piece is made of. */
  async bikeMaterials(): Promise<Record<string, THREE.Material>> {
    if (this.bike) return this.bike;
    const p = 'assets/bike/';
    const [surface, mask, tyreN, tyreS, chain] = await Promise.all([
      this.models.texture(`${p}bike_surface.webp`, false),
      this.models.texture(`${p}bike_mask.png`, false),
      this.models.texture(`${p}tyre_normal.png`, false),
      this.models.texture(`${p}tyre_surface.png`, false),
      this.models.texture(`${p}bike_chain.png`, true),
    ]);
    this.rig = await fetch(`${this.base}${p}bike_rig.json`).then((r) => r.json()).catch(() => null);
    //                 colour     rough metal coat
    const LOOK: Record<(typeof PARTS)[number], [number, number, number, number]> = {
      paint: [0xffffff, 0.34, 0.15, 1],
      rim: [0x161616, 0.42, 0.35, 0],
      carbon: [0x121314, 0.36, 0.1, 0.7],
      metal_dark: [0x1c1d20, 0.42, 0.75, 0],
      metal_light: [0xa9abae, 0.34, 0.95, 0],
      stanchion: [0xb98443, 0.16, 1, 0.3],
      rubber: [0x1b1a19, 0.86, 0, 0],
      disc: [0xb4b6b8, 0.28, 1, 0],
      plastic: [0x1a1b1d, 0.6, 0, 0],
      grip: [0x161617, 0.9, 0, 0],
      saddle: [0x1a1a1b, 0.72, 0, 0],
      cable: [0x0f0f10, 0.55, 0, 0],
      chain: [0xa9a49a, 0.42, 0.9, 0],
      plate: [0xf0ede4, 0.45, 0, 0],
    };
    const c1 = T.uniformArray(PARTS.map((k) => { const c = new THREE.Color(LOOK[k][0]); return new THREE.Vector4(c.r, c.g, c.b, LOOK[k][1]); }), 'vec4');
    const c2 = T.uniformArray(PARTS.map((k) => new THREE.Vector4(LOOK[k][2], LOOK[k][3], 0, 0)), 'vec4');
    const id = T.varying(T.attribute('part', 'float')).add(0.5).floor().toInt().toVar();
    const is = (k: (typeof PARTS)[number]) => id.equal(T.int(PARTS.indexOf(k)));
    const uv = T.uv();
    const a1 = c1.element(id).toVar();
    const a2 = c2.element(id).toVar();
    const surf = T.select(is('rubber'), T.texture(tyreS), T.texture(surface)).toVar();
    const mk3 = T.texture(mask).toVar();
    const link = T.texture(chain).toVar();
    const dirt = value('dirt', 0.2);
    const A = colour('bikeA');
    const B = colour('bikeB');
    const C = colour('accent');
    const R = colour('rims');
    const m = new THREE.MeshPhysicalNodeMaterial();
    // dust settles first where the texture says so, then everywhere low down
    const patchy = T.mx_noise_float(T.positionGeometry.mul(23)).mul(0.5).add(0.5);
    const own = T.select(is('chain').or(is('plate')), T.float(0.25), surf.g);
    const d = own.mul(dirt.mul(1.25)).add(dirt.sub(0.35).max(0).mul(0.55).mul(patchy)).clamp(0, 0.96).toVar();
    m.colorNode = T.Fn(() => {
      const c = a1.rgb.toVar();
      T.If(is('paint'), () => {
        c.assign(T.mix(T.mix(A, B, mk3.g), C, mk3.b));
      })
        .ElseIf(is('rim'), () => {
          c.assign(T.mix(c, R, mk3.b));
        })
        .ElseIf(is('chain'), () => {
          c.assign(c.mul(link.rgb));
        })
        .ElseIf(is('plate'), () => {
          const n = numberMask(uv.sub(T.vec2(0.13, 0.2)).div(T.vec2(0.74, 0.62)), value('number', 7));
          const band = T.step(uv.y, 0.13).max(T.step(0.9, uv.y));
          c.assign(T.mix(T.mix(c, A, band), rgb(0x0c0c0c), n));
        });
      return T.mix(c, this.uDirt, d);
    })();
    m.maskNode = is('chain').not().or(link.a.greaterThan(0.5));
    (m as unknown as { maskShadowNode: N }).maskShadowNode = T.bool(true);
    m.roughnessNode = T.mix(a1.w, T.float(0.94), d);
    m.metalnessNode = a2.x.mul(d.oneMinus());
    m.aoNode = T.select(is('chain').or(is('plate')), T.float(1), surf.r);
    m.clearcoatNode = a2.y.mul(d.oneMinus());
    m.clearcoatRoughnessNode = T.float(0.08);
    m.normalNode = T.select(is('rubber'), T.normalMap(T.texture(tyreN), T.vec2(1, -1)), T.normalView);
    this.bike = { '*': m };
    return this.bike;
  }

  /** Cloth, helmet and leather. Works with whatever parts the rider model has. */
  async bodyMaterials(meta: { back?: [number, number, number, number] }) {
    if (this.body) return this.body;
    const p = 'assets/rider/';
    const ext = async (n: string) => ((await head(`${this.base}${p}${n}.webp`)) ? `${p}${n}.webp` : `${p}${n}.png`);
    const [base, normal, orm, mask] = await Promise.all([
      this.models.texture(await ext('rider_base'), true),
      this.models.texture(await ext('rider_normal'), false),
      this.models.texture(await ext('rider_orm'), false),
      this.models.texture(await ext('rider_mask'), false),
    ]);
    const b = T.texture(base).toVar();
    const o = T.texture(orm).toVar();
    const k = T.texture(mask).toVar();
    const dirt = value('dirt', 0.2);
    const P = colour('primary');
    const S = colour('secondary');
    const C = colour('accent');
    const H = colour('helmet');
    const nm = T.normalMap(T.texture(normal), T.vec2(1, -1));
    const splash = T.mx_fractal_noise_float(T.positionGeometry.mul(T.vec3(9, 5, 9)), 3).mul(0.5).add(0.5);
    const cloth = (main: N, o2: { rough?: number; sheen?: number; coat?: number; metal?: number; number?: boolean; dirtLow?: number } = {}) => {
      const m = o2.coat || o2.sheen ? new THREE.MeshPhysicalNodeMaterial() : new THREE.MeshStandardNodeMaterial();
      let c: N = T.mix(T.mix(T.mix(b.rgb, b.rgb.mul(main).mul(1.25), k.r), b.rgb.mul(S).mul(1.25), k.g), b.rgb.mul(C).mul(1.25), k.b);
      if (o2.number && meta.back) {
        const [u0, v0, u1, v1] = meta.back;
        const uv = T.uv().sub(T.vec2(u0, v0)).div(T.vec2(u1 - u0, v1 - v0));
        const box = uv.sub(T.vec2(0.16, 0.24)).div(T.vec2(0.68, 0.6));
        c = T.mix(c, b.rgb.mul(C).mul(1.2), numberMask(box, value('number', 7)));
      }
      // spray from the rear wheel climbs up the back over the run
      const d = T.smoothstep(T.float(0.96).sub(dirt.mul(o2.dirtLow ?? 0.6)), T.float(1.12).sub(dirt.mul(0.35)), splash).mul(0.85);
      m.colorNode = T.mix(c, this.uDirt, d);
      m.roughnessNode = T.mix(o.g.mul(o2.rough ?? 1), T.float(0.95), d).clamp(0.04, 1);
      m.metalnessNode = o.b.mul(o2.metal ?? 1).mul(d.oneMinus());
      m.aoNode = o.r;
      m.normalNode = nm;
      if (o2.sheen) {
        (m as THREE.MeshPhysicalNodeMaterial).sheenNode = T.vec3(o2.sheen);
        (m as THREE.MeshPhysicalNodeMaterial).sheenRoughnessNode = T.float(0.5);
      }
      if (o2.coat) {
        (m as THREE.MeshPhysicalNodeMaterial).clearcoatNode = T.float(o2.coat).mul(d.oneMinus());
        (m as THREE.MeshPhysicalNodeMaterial).clearcoatRoughnessNode = T.float(0.1);
      }
      return m;
    };
    const lens = new THREE.MeshPhysicalNodeMaterial({ roughness: 0.06, metalness: 0.9, clearcoat: 1 });
    const fres = T.normalView.dot(T.positionViewDirection).abs().oneMinus().pow(2);
    lens.colorNode = T.mix(T.mix(rgb(0x2a4a8a), C, 0.45), rgb(0xffa04a), fres);
    this.body = {
      jersey: cloth(P, { sheen: 0.25, number: true, dirtLow: 0.85 }),
      pants: cloth(P, { sheen: 0.12, dirtLow: 1 }),
      gloves: cloth(P, {}),
      helmet: cloth(H, { coat: 1 }),
      visor: cloth(H, { coat: 0.8 }),
      goggle_frame: cloth(C, {}),
      goggle_lens: lens,
      shoes: cloth(S, { dirtLow: 1.2 }),
      pads: cloth(S, {}),
      skin: cloth(P, {}),
    };
    return this.body;
  }

  /** Put the shared materials on a model and tell its parts whose they are. */
  wear(obj: THREE.Object3D, set: Record<string, THREE.Material>, kit: Kit) {
    obj.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const name = (m.material as THREE.Material).name || (m.userData.part as string) || '';
      if (!m.userData.part) m.userData.part = name;
      const mat = set['*'] ?? set[m.userData.part as string] ?? set[name];
      if (mat) m.material = mat;
      m.userData.kit = kit;
      m.castShadow = true;
      m.receiveShadow = true;
      m.frustumCulled = false;
    });
  }
}
const head = async (u: string) => {
  try {
    const r = await fetch(u, { method: 'HEAD' });
    return r.ok && !(r.headers.get('content-type') ?? '').includes('html');
  } catch {
    return false;
  }
};

export type LinkageTable = Record<string, unknown>;
