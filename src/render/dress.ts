/**
 * Paint, cloth, rubber and mud. All riders share one set of materials; what differs between them (colours, number, dirt) is
 * read from the object being drawn, so eight different riders cost no more shaders than one.
 */
import * as THREE from 'three/webgpu';
import type { RiderLook } from '../../shared/types.ts';
import { CLOTHES, PARTS } from './fuse.ts';
import type { Models } from './models.ts';
import { glowing, tempered } from './spin.ts';
import { falloff, type N, rgb, ripple, sway, swayLike, T } from './tsl.ts';
import { uWet } from './weather.ts';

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
  /** 0 solid … 1 gone; for whoever gets in the way of the camera */
  clear: number;
  /** 1: somebody looks out of this head; helmet and goggles are left out of the picture, not out of the shadow */
  inside: number;
  /** 1: the frame is bare metal in the colour bikeA */
  metal: number;
  /** finish of the helmet: 0 paint, 1 racing stripe, 2 carbon, 3 chrome */
  shell: number;
  /** how much of the sky reaches this rider: 1 in the open, a third under thick trees or between high walls */
  sky: number;
  /** hands are what the eye looks for first: the main colour, or the accent when that is nearly black */
  gloves: THREE.Color;
  /** front and rear wheel: 0 every spoke can be counted … 1 they have dissolved, see spin.ts */
  blurF: number;
  blurR: number;
  /** 0 cold … 1 glowing brake discs */
  heat: number;
  /** wind in the clothes, and where the flutter is, now and a picture ago; these and the following come from feel.ts */
  wind: number;
  flap: number;
  flapWas: number;
  /** how much plate and cables tremble, the beat they do it to, and the slack run of the chain */
  rough: number;
  beat: number;
  beatWas: number;
  chain: number;
  chainWas: number;
  /** 0 dry … 1 soaked: wet mud is dark and shines, dry mud is pale */
  soak: number;
}
const lum = (c: THREE.Color) => c.r * 0.3 + c.g * 0.6 + c.b * 0.1;
/** bronze, silver, gold: what light does to them, not what they look like on paper */
const METAL = [0xffffff, 0xc0703a, 0xe4e8ec, 0xffbe3c];
export const kitOf = (l: RiderLook): Kit => ({
  primary: new THREE.Color(l.primary),
  secondary: new THREE.Color(l.secondary),
  accent: new THREE.Color(l.accent),
  bikeA: new THREE.Color(l.frame ? METAL[l.frame] : l.bikeA),
  bikeB: new THREE.Color(l.bikeB),
  helmet: new THREE.Color(l.helmet),
  rims: new THREE.Color(l.rims ?? l.accent),
  number: l.number,
  dirt: 0.18,
  clear: 0,
  inside: 0,
  metal: l.frame ? 1 : 0,
  shell: l.shell ?? 0,
  sky: 1,
  gloves: new THREE.Color(lum(new THREE.Color(l.primary)) > 0.04 ? l.primary : l.accent),
  blurF: 0,
  blurR: 0,
  heat: 0,
  wind: 0,
  flap: 0,
  flapWas: 0,
  rough: 0,
  beat: 0,
  beatWas: 0,
  chain: 0,
  chainWas: 0,
  soak: 0,
});

const colour = (k: keyof Kit) => T.uniform(new THREE.Color(1, 1, 1)).onObjectUpdate(({ object }: { object: THREE.Object3D }, self: { value: THREE.Color }) => self.value.copy(((object.userData.kit as Kit | undefined)?.[k] as THREE.Color | undefined) ?? WHITE));
const value = (k: keyof Kit, d: number) => T.uniform(d).onObjectUpdate(({ object }: { object: THREE.Object3D }) => ((object.userData.kit as Kit | undefined)?.[k] as number | undefined) ?? d);
const WHITE = new THREE.Color(0.8, 0.8, 0.8);

let digits: THREE.CanvasTexture | null = null;
/** 0-9 side by side in race-plate lettering: the figure in red, the figure with its outline in green */
function digitSheet() {
  if (digits) return digits;
  const c = document.createElement('canvas');
  c.width = 1920;
  c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, 1920, 256);
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  g.lineJoin = 'round';
  g.font = '800 296px "Barlow Condensed","Avenir Next Condensed","Arial Narrow",Impact,sans-serif';
  const m = g.measureText('8');
  // whichever of the fonts it is: figures of the same height, in the middle of their field
  const k = 208 / Math.max(1, m.actualBoundingBoxAscent + m.actualBoundingBoxDescent);
  const wide = Math.min(k, 146 / Math.max(1, m.width));
  for (let i = 0; i < 10; i++) {
    g.setTransform(wide, 0, 0, k, i * 192 + 96, 128 + (k * (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent)) / 2);
    g.strokeStyle = g.fillStyle = '#0f0';
    g.lineWidth = 20 / k;
    g.strokeText(String(i), 0, 0);
    g.fillStyle = '#ff0';
    g.fillText(String(i), 0, 0);
  }
  digits = new THREE.CanvasTexture(c);
  digits.flipY = false;
  digits.colorSpace = THREE.NoColorSpace;
  digits.anisotropy = 8;
  digits.needsUpdate = true;
  return digits;
}
/**
 * How much of a one- or two-digit number (x) and of the number with its outline (y) covers a point. `at`: from the middle of its upper
 * edge, x to the right and y down, in heights of a single digit; two digits are a fifth smaller.
 */
export function numberMask(at: N, num: N): N {
  const n = num.add(0.5).floor();
  const two = n.greaterThanEqual(10);
  const q = at.sub(T.vec2(0, 0.5)).mul(T.select(two, 1.25, 1)).toVar();
  // the fields are cut out of the sheet and put together anew: how sharp the picture has to be follows from where they lie on the cloth
  const px = T.vec2(q.dFdx().mul(T.vec2(256 / 1920, 1))).toVar();
  const py = T.vec2(q.dFdy().mul(T.vec2(256 / 1920, 1))).toVar();
  const x = T.select(two, q.x.add(0.625).mod(0.625).sub(0.3125), q.x).toVar();
  const d = T.select(two, T.select(q.x.lessThan(0), n.div(10).floor().mod(10), n.mod(10)), n.mod(10));
  const inside = q.y.abs().lessThan(0.49).and(q.x.abs().lessThan(T.select(two, 0.625, 0.36)));
  const s = T.texture(digitSheet(), T.vec2(d.mul(192).add(96).add(x.mul(256)).div(1920), q.y.add(0.5))).grad(px, py).rg;
  return T.select(inside, s, T.vec2(0));
}

/** dirt colour of the mountain we are on */
export const uMud: N = T.uniform(new THREE.Color(0x4a3a2b));

/** What a see-through rider is drawn with: first only how far away it is, then its nearest surface, blended over the picture. */
export interface Panes {
  depth: THREE.Material;
  glass: THREE.Material;
}

/**
 * The sky that reaches a rider, for the occlusion of a material. Pale cloth is taken to light itself up again in its folds, which is
 * right for folds but not for the shade of a wood: so the paler, the darker this has to be to end up like the ground next to it.
 */
const skylight = (): N => value('sky', 1).pow(T.mix(1, 1.6, T.diffuseColor.r.max(T.diffuseColor.g).clamp(0, 1)));

/**
 * Cloth in the wind: outward direction (xyz) and by how many metres (w), for a point of the standing figure (docs/RIDER.md). It depends on that
 * point alone, so two pieces that share a seam move together, and it only ever lifts off the body, never into it.
 */
function flutter(jersey: N, was: boolean): N {
  return T.Fn(() => {
    const p = T.positionGeometry.toVar();
    const wind = value('wind', 0).toVar();
    const t = value(was ? 'flapWas' : 'flap', 0).toVar();
    const side = p.x.sign().toVar();
    // along the arm, from the shoulder down
    const along = p.x.abs().sub(0.204).add(T.float(1.471).sub(p.y)).mul(Math.SQRT1_2).toVar();
    const arm = T.step(0.1, along).mul(T.step(-0.18, p.x.abs().sub(0.204).sub(T.float(1.471).sub(p.y)))).toVar();
    const joint = T.vec3(side.mul(along.mul(Math.SQRT1_2).add(0.204)), T.float(1.471).sub(along.mul(Math.SQRT1_2)), 0.0);
    const away = T.mix(T.vec3(p.x.mul(0.7), 0, p.z.sub(0.02)), p.sub(joint), arm).toVar();
    const dir = away.div(away.length().max(0.02)).toVar();
    // the lee side fills with air, the front is pressed on
    const lee = falloff(-0.7, 0.7, dir.z).mul(0.8).add(0.2).toVar();
    const hem = falloff(1, 1.37, p.y).toVar();
    const sleeve = T.smoothstep(0.08, 0.3, along).mul(falloff(0.46, 0.55, along).mul(0.6).add(0.4));
    const calf = falloff(0.6, 0.86, p.y).mul(T.smoothstep(0.12, 0.3, p.y)).mul(0.42);
    const w = T.select(jersey, T.mix(hem, sleeve.mul(0.75), arm), calf).mul(lee).mul(wind).toVar();
    // folds run with the wind: down the back, out along the arm
    const way = T.select(jersey, T.mix(p.y.negate(), along, arm), p.y.negate()).toVar();
    const one = T.sin(way.mul(33).sub(t).add(p.x.mul(13)).add(T.sin(p.x.mul(19).add(t.mul(0.31))).mul(1.2)));
    const two = T.sin(way.mul(57).sub(t.mul(1.63)).sub(p.x.mul(24)));
    const wave = one.mul(0.62).add(two.mul(0.38)).mul(0.5).add(0.5);
    return T.vec4(dir, w.mul(wave.mul(0.017).add(0.007)));
  })();
}

export class Dresser {
  private bike: Record<string, THREE.Material> | null = null;
  private body: Record<string, THREE.Material> | null = null;
  rig: LinkageTable | null = null;
  private readonly models: Models;
  private readonly base: string;
  readonly uDirt = uMud;
  constructor(models: Models, base: string) {
    this.models = models;
    this.base = base;
  }

  private readonly glazed = new Map<THREE.Material, Panes>();
  private readonly haunted = new Map<THREE.Material, Panes>();
  /** `ghost`: a rider who is not really there, with cold light on the edges, instead of one who is only in the way */
  panes(of: THREE.Material, ghost = false): Panes {
    const cache = ghost ? this.haunted : this.glazed;
    const known = cache.get(of);
    if (known) return known;
    const src = of as THREE.MeshPhysicalNodeMaterial;
    const depth = new THREE.MeshBasicNodeMaterial({ color: 0, side: src.side, fog: false });
    depth.maskNode = src.maskNode;
    depth.transparent = true;
    depth.colorWrite = false;
    // a hair further away, or the surface would fight with itself
    depth.polygonOffset = true;
    depth.polygonOffsetFactor = 1;
    depth.polygonOffsetUnits = 2;
    const glass = src.clone() as THREE.MeshPhysicalNodeMaterial;
    glass.transparent = true;
    glass.depthWrite = false;
    if (ghost) {
      const edge = T.normalView.dot(T.positionViewDirection).abs().oneMinus().toVar();
      glass.opacityNode = edge.mul(0.5).add(0.42).clamp(0, 0.9).mul(value('clear', 0).oneMinus());
      glass.emissiveNode = rgb(0x58c8ff).mul(edge.pow(2).mul(1.3).add(0.16));
    } else glass.opacityNode = value('clear', 0).oneMinus().clamp(0, 1);
    swayLike(depth, src);
    swayLike(glass, src);
    const out = { depth, glass };
    cache.set(of, out);
    return out;
  }
  /** Give the close-up version of a dressed rider its panes; they stay hidden until RiderView.glass() asks for them. */
  glaze(obj: THREE.Object3D, ghost = false) {
    const todo: THREE.SkinnedMesh[] = [];
    obj.traverse((o) => {
      const m = o as THREE.SkinnedMesh;
      if (m.isSkinnedMesh && m.userData.lod === 0) todo.push(m);
    });
    for (const m of todo) {
      const p = this.panes(m.material as THREE.Material, ghost);
      for (const [mat, order] of [[p.depth, 2], [p.glass, 3]] as const) {
        const c = new THREE.SkinnedMesh(m.geometry, mat);
        c.name = order === 2 ? 'pane_depth' : 'pane';
        // the bones place it in the world, exactly like the solid one
        c.bindMode = m.bindMode;
        c.bind(m.skeleton, m.bindMatrix);
        c.bindMatrixInverse.copy(m.bindMatrixInverse);
        c.position.copy(m.position);
        c.quaternion.copy(m.quaternion);
        c.scale.copy(m.scale);
        c.matrixAutoUpdate = m.matrixAutoUpdate;
        c.matrixWorldAutoUpdate = m.matrixWorldAutoUpdate;
        c.matrix.copy(m.matrix);
        c.matrixWorld.copy(m.matrixWorld);
        c.boundingSphere = m.boundingSphere;
        c.frustumCulled = m.frustumCulled;
        c.userData = { kit: m.userData.kit, pane: true };
        c.renderOrder = order;
        c.castShadow = false;
        c.receiveShadow = true;
        c.visible = false;
        m.parent!.add(c);
      }
    }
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
      spoke: [0xa9abae, 0.34, 0.95, 0],
    };
    const c1 = T.uniformArray(PARTS.map((k) => { const c = new THREE.Color(LOOK[k][0]); return new THREE.Vector4(c.r, c.g, c.b, LOOK[k][1]); }), 'vec4');
    const c2 = T.uniformArray(PARTS.map((k) => new THREE.Vector4(LOOK[k][2], LOOK[k][3], 0, 0)), 'vec4');
    const what = T.varying(T.attribute('part', 'vec2')).toVar();
    const id = what.x.add(0.5).floor().toInt().toVar();
    const is = (k: (typeof PARTS)[number]) => id.equal(T.int(PARTS.indexOf(k)));
    // how fast the wheel goes round that this belongs to; the front axle and the rear one stand 63 cm from the middle
    const blur = T.select(what.y.lessThan(0.5), T.float(0), T.select(what.y.lessThan(1.5), value('blurF', 0), value('blurR', 0))).toVar();
    const fromAxle = T.vec2(T.positionGeometry.y.sub(0.37), T.positionGeometry.z.abs().sub(0.63)).length().toVar();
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
    // (the front wheel throws it at the down tube, the rear one at everything near the ground)
    const low = falloff(0.35, 0.8, T.positionGeometry.y);
    const under = T.select(is('paint'), falloff(-0.5, 0.2, T.normalGeometry.y).mul(falloff(0.7, 0.9, T.positionGeometry.y)), T.float(0));
    const where = low.mul(0.55).add(under.mul(0.6)).add(0.62).toVar();
    const d = own.mul(dirt.mul(1.25)).mul(where).add(dirt.sub(0.3).max(0).mul(0.6).mul(patchy).mul(where)).clamp(0, 0.96).toVar();
    const soak = value('soak', 0).toVar();
    const mud = this.uDirt.mul(T.mix(1.18, 0.6, soak));
    m.colorNode = T.Fn(() => {
      const c = a1.rgb.toVar();
      const plate = numberMask(uv.sub(T.vec2(0.5, 0.17)).mul(1.5), value('number', 7)).toVar();
      T.If(is('paint'), () => {
        c.assign(T.mix(T.mix(A, B, mk3.g), C, mk3.b));
      })
        .ElseIf(is('rim'), () => {
          c.assign(T.mix(c, R, mk3.b));
        })
        .ElseIf(is('disc'), () => {
          c.mulAssign(tempered(value('heat', 0)));
        })
        .ElseIf(is('chain'), () => {
          c.assign(c.mul(link.rgb));
        })
        .ElseIf(is('plate'), () => {
          const n = plate.x;
          const band = T.step(uv.y, 0.13).max(T.step(0.9, uv.y));
          c.assign(T.mix(T.mix(c, A, band), rgb(0x0c0c0c), n));
        });
      return T.mix(c, mud, d);
    })();
    const links = is('chain').not().or(link.a.greaterThan(0.5));
    // spokes and the arms of the rotors go grain by grain, and spin.ts draws what is left of them
    const thin = is('spoke').or(is('disc').and(fromAxle.lessThan(0.0825)));
    const grain = T.interleavedGradientNoise(T.screenCoordinate.xy.add(T.frameId.mod(16).mul(5.588)));
    m.maskNode = links.and(thin.not().or(grain.greaterThanEqual(blur)));
    (m as unknown as { maskShadowNode: N }).maskShadowNode = links.and(thin.not().or(blur.lessThan(0.5)));
    m.emissiveNode = T.select(is('disc').and(fromAxle.greaterThan(0.0825)), glowing(value('heat', 0)), T.vec3(0));
    // rain runs over paint, cloth and mud alike
    const damp = uWet.max(soak).mul(0.48).oneMinus();
    // where the frame would be painted in its main colour; the second colour and the lettering stay paint
    const bare = T.select(is('paint'), mk3.g.oneMinus().mul(mk3.b.oneMinus()), T.float(0)).mul(value('metal', 0)).toVar();
    m.roughnessNode = T.mix(T.mix(a1.w, T.float(0.21), bare), T.float(0.94), d).mul(damp).max(0.05);
    m.metalnessNode = T.mix(a2.x, T.float(1), bare).mul(d.oneMinus());
    m.aoNode = T.select(is('chain').or(is('plate')), T.float(1), surf.r).mul(skylight());
    m.clearcoatNode = a2.y.mul(d.oneMinus());
    m.clearcoatRoughnessNode = T.float(0.08);
    // knobs that rush past melt into one another
    m.normalNode = T.select(is('rubber'), T.normalMap(T.texture(tyreN), T.vec2(1, -1).mul(blur.mul(-0.6).add(1))), T.normalView);
    // the chain whips between ring and tension pulley, the plate trembles on its ties, the cables on the loop they make in front of the bars
    sway(m, (was) => {
      const q = T.positionGeometry;
      const part = T.attribute('part', 'vec2').x.add(0.5).floor().toInt();
      const of = (k: (typeof PARTS)[number]) => part.equal(T.int(PARTS.indexOf(k)));
      const u = q.z.add(0.605).div(0.42).clamp(0, 1).mul(Math.PI).toVar();
      const slack = value(was ? 'chainWas' : 'chain', 0);
      const whip = T.vec3(0, T.sin(u).add(T.sin(u.mul(2)).mul(0.35)).mul(slack).mul(0.024).mul(T.step(q.y, 0.3)), 0);
      const t = value(was ? 'beatWas' : 'beat', 0).toVar();
      const rough = value('rough', 0).toVar();
      // (two screws hold its upper half: only what hangs below them can shake)
      const loose = T.float(1.045).sub(q.y).max(0).toVar();
      const plate = T.vec3(0, 0, T.sin(t.mul(83)).mul(loose.mul(0.05)).add(T.sin(t.mul(117)).mul(q.x.mul(loose).mul(0.35)))).mul(rough);
      const loop = T.smoothstep(0.34, 0.45, q.z).mul(T.smoothstep(0.7, 0.84, q.y));
      const cable = T.vec3(T.sin(t.mul(64).add(q.y.mul(21))).mul(0.0045), T.sin(t.mul(77).add(q.x.mul(17))).mul(0.0055), T.sin(t.mul(58).add(q.y.mul(9))).mul(0.0035)).mul(rough).mul(loop);
      return T.select(of('chain'), whip, T.select(of('plate'), plate, T.select(of('cable'), cable, T.vec3(0))));
    });
    this.bike = { '*': m };
    return this.bike;
  }

  /** Cloth, helmet, leather and lens in one material; `part` says which is which. */
  async bodyMaterials(meta: { back?: [number, number, number, number] }): Promise<Record<string, THREE.Material>> {
    if (this.body) return this.body;
    const p = 'assets/rider/';
    const ext = async (n: string) => ((await head(`${this.base}${p}${n}.webp`)) ? `${p}${n}.webp` : `${p}${n}.png`);
    const [base, normal, orm, mask] = await Promise.all([
      this.models.texture(await ext('rider_base'), true),
      this.models.texture(await ext('rider_normal'), false),
      this.models.texture(await ext('rider_orm'), false),
      this.models.texture(await ext('rider_mask'), false),
    ]);
    //        main colour: 0 jersey, 1 helmet, 2 second colour, 3 accent; clearcoat; sheen; how fast mud builds up
    const LOOK: Record<(typeof CLOTHES)[number], [number, number, number, number]> = {
      jersey: [0, 0, 0.3, 0.8],
      pants: [0, 0, 0.16, 1.05],
      gloves: [0, 0, 0.1, 0.5],
      helmet: [1, 1, 0, 0.35],
      visor: [1, 0.8, 0, 0.35],
      goggle_frame: [3, 0.2, 0, 0.3],
      goggle_lens: [3, 1, 0, 0.12],
      shoes: [2, 0, 0, 1.25],
      pads: [2, 0, 0, 0.8],
      skin: [0, 0, 0, 0.1],
    };
    const tab = T.uniformArray(CLOTHES.map((k) => new THREE.Vector4(...LOOK[k])), 'vec4');
    const id = T.varying(T.attribute('part', 'vec2')).x.add(0.5).floor().toInt().toVar();
    const is = (k: (typeof CLOTHES)[number]) => id.equal(T.int(CLOTHES.indexOf(k)));
    const L = tab.element(id).toVar();
    const b = T.texture(base).toVar();
    const o = T.texture(orm).toVar();
    const k = T.texture(mask).toVar();
    const dirt = value('dirt', 0.2);
    const P = colour('primary');
    const S = colour('secondary');
    const C = colour('accent');
    const H = colour('helmet');
    const G = colour('gloves');
    const m = new THREE.MeshPhysicalNodeMaterial();
    // sleeves from the shoulder down, measured along and across the arms of the standing figure (docs/RIDER.md)
    const ax = T.positionGeometry.x.abs().sub(0.204);
    const ay = T.float(1.471).sub(T.positionGeometry.y);
    const sleeve = T.select(is('jersey'), T.step(0.17, ax.add(ay)).mul(T.step(-0.18, ax.sub(ay))), T.float(0)).toVar();
    const bump = T.texture(normal).toVar();
    const splash = T.mx_fractal_noise_float(T.positionGeometry.mul(T.vec3(9, 5, 9)), 3).mul(0.5).add(0.5);
    // it starts at the feet and climbs the shins, and the rear wheel draws a stripe up the back
    const at = T.positionGeometry;
    const shin = falloff(0.2, 0.78, at.y);
    const stripe = falloff(0.03, 0.13, at.x.abs()).mul(falloff(-0.06, 0.04, at.z)).mul(T.smoothstep(0.78, 0.92, at.y)).mul(falloff(1.28, 1.5, at.y));
    const much = dirt.mul(L.w).mul(shin.mul(0.8).add(stripe.mul(0.95)).add(0.6)).min(1.25).toVar();
    const d = T.smoothstep(T.float(0.98).sub(much.mul(0.72)), T.float(1.14).sub(much.mul(0.4)), splash).mul(0.88).toVar();
    const soak = value('soak', 0).toVar();
    const mud = this.uDirt.mul(T.mix(1.18, 0.6, soak));
    const lens = is('goggle_lens').toVar();
    // what challenges have earned, on the shell of the helmet only: visor, straps and goggles stay as they are
    const shell = T.select(is('helmet'), value('shell', 0), T.float(0)).add(0.5).floor().toVar();
    const striped = shell.equal(1).toVar();
    const carbon = shell.equal(2).toVar();
    const chrome = shell.equal(3).toVar();
    m.colorNode = T.Fn(() => {
      const main = T.select(L.x.lessThan(0.5), P, T.select(L.x.lessThan(1.5), H, T.select(L.x.lessThan(2.5), S, C)));
      const c = b.rgb.toVar();
      // the painted areas keep the weave and shading of the photograph underneath
      const cloth = b.rgb.mul(1.08).toVar();
      c.assign(T.mix(c, cloth.mul(main), k.r));
      c.assign(T.mix(c, cloth.mul(S), k.g));
      c.assign(T.mix(c, cloth.mul(C), k.b));
      T.If(shell.greaterThan(0.5), () => {
        const at = T.positionGeometry.toVar();
        // a broad line over the top with a thin one on either side; a stripe in the colour of the helmet would be none
        const x = at.x.abs().toVar();
        const line = T.step(x, 0.021).max(T.step(0.029, x).mul(T.step(x, 0.036)));
        const paint = T.select(C.sub(H).abs().dot(T.vec3(1)).lessThan(0.25), S, C);
        // cloth of flat fibres, over two and under two
        const u = T.atan(at.x, at.z).mul(0.13).div(0.0052).floor();
        const over = u.add(at.y.div(0.0052).floor()).mod(4);
        const weave = T.select(over.lessThan(2), T.float(0.042), T.float(0.014));
        c.assign(T.select(striped, T.mix(c, cloth.mul(paint), line), T.select(carbon, T.vec3(weave), T.mix(T.vec3(0.86), H.div(H.r.max(H.g).max(H.b).max(0.02)), 0.42))));
      });
      // one colour from the shoulder to the wrist, and gloves that stand out from it
      c.assign(T.mix(c, S.mul(0.9), sleeve.mul(k.b.oneMinus())));
      c.assign(T.mix(c, G.mul(0.9), T.select(is('gloves'), T.float(0.85), T.float(0))));
      if (meta.back) {
        const [u0, v0, u1] = meta.back;
        // the field is a quarter of a metre wide. A single digit is 14 cm high: any longer and its foot is lost in the folds at the waist
        const n = T.select(is('jersey'), numberMask(T.uv().sub(T.vec2((u0 + u1) / 2, T.float(v0).sub((u1 - u0) * 0.012))).div((u1 - u0) * 0.7), value('number', 7)), T.vec2(0)).toVar();
        // a number has to be readable on any jersey: black on a pale one, white with a dark edge on all others
        const pale = T.step(0.32, main.dot(T.vec3(0.3, 0.6, 0.1)));
        c.assign(T.mix(c, T.vec3(0.012), n.y.mul(pale.oneMinus())));
        c.assign(T.mix(c, T.mix(T.vec3(0.7), T.vec3(0.012), pale), n.x));
      }
      // no cloth throws back more light than this, or the sun wipes out every fold; and what is steep in a fold catches less of it
      c.divAssign(c.r.max(c.g).max(c.b).div(0.74).max(1));
      c.mulAssign(T.select(L.x.equal(1), T.float(1), T.mix(0.72, 1, T.smoothstep(0.8, 0.99, bump.b))));
      const view = T.normalView.dot(T.positionViewDirection).abs().oneMinus();
      c.assign(T.select(lens, T.mix(T.mix(rgb(0x18306a), C, 0.5), rgb(0xff9a3c), view.mul(1.4).clamp(0, 1)), c));
      return T.mix(c, mud, d);
    })();
    m.roughnessNode = T.mix(T.select(lens, T.float(0.07), T.select(chrome, T.float(0.1), T.select(carbon, T.float(0.3), o.g))), T.float(0.95), d).mul(uWet.max(soak).mul(0.48).oneMinus()).clamp(0.04, 1);
    m.metalnessNode = T.select(lens, T.float(0.85), T.select(chrome, T.float(1), o.b)).mul(d.oneMinus());
    m.aoNode = o.r.mul(skylight());
    m.clearcoatNode = L.y.mul(d.oneMinus());
    m.clearcoatRoughnessNode = T.float(0.1);
    m.sheenNode = T.vec3(L.z);
    m.sheenRoughnessNode = T.float(0.55);
    const shirt = is('jersey').or(is('pants'));
    m.normalNode = ripple(T.normalMap(bump, T.vec2(1, -1).mul(T.select(L.x.equal(1), 1, 1.35))), T.select(shirt, flutter(is('jersey'), false).w, T.float(0)));
    sway(m, (was) => {
      const part = T.attribute('part', 'vec2').x.add(0.5).floor().toInt();
      const jersey = part.equal(T.int(CLOTHES.indexOf('jersey')));
      const f = flutter(jersey, was).toVar();
      return T.select(jersey.or(part.equal(T.int(CLOTHES.indexOf('pants')))), f.xyz.mul(f.w), T.vec3(0));
    });
    const helmeted = id.greaterThanEqual(T.int(CLOTHES.indexOf('helmet'))).and(id.lessThanEqual(T.int(CLOTHES.indexOf('goggle_lens')))).or(is('skin'));
    m.maskNode = value('inside', 0).lessThan(0.5).or(helmeted.not());
    (m as unknown as { maskShadowNode: N }).maskShadowNode = T.bool(true);
    this.body = { '*': m };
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
      // only things with a sphere that follows them can be left out when nobody sees them
      m.frustumCulled = !!(m as THREE.SkinnedMesh).isSkinnedMesh && !!(m as THREE.SkinnedMesh).boundingSphere;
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
