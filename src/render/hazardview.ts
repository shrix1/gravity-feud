/** What the obstacles look like: rolling stones, barrels and logs, the swinging log, crates, and the solid things people left behind. */
import * as THREE from 'three/webgpu';
import type { HazardPose } from '../../shared/hazards.ts';
import type { World } from '../../shared/world.ts';
import { extras } from './landmarks.ts';
import type { Item, Models } from './models.ts';
import { NearShadow } from './places.ts';
import { falloff, matte, type N, rgb, T } from './tsl.ts';

const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const Q = new THREE.Quaternion();

export class HazardView {
  readonly group = new THREE.Group();
  private readonly objs: (THREE.Object3D | null)[] = [];
  private readonly loose: THREE.Object3D[] = [];
  private readonly w: World;
  private readonly gusts: { mesh: THREE.Mesh; i: number; u: N }[] = [];

  /** how bright things without shading are at this time of day */
  private light = 1;

  static async build(w: World, models: Models, light = 1): Promise<HazardView> {
    const v = new HazardView(w);
    v.light = light;
    const biome = w.def.biome;
    const pick = biome === 'canyon' ? ['canyon_med_b', 'canyon_med_a', 'canyon_med_d'] : biome === 'highline' ? ['stone_med_a', 'stone_med_b'] : ['stone_med_a', 'stone_med_b', 'stone_med_c'];
    const [stones, crateA, crateB, barrelW, barrelS, tyre] = await Promise.all([Promise.all(pick.map((i) => models.item(i))), models.item('crate_a'), models.item('crate_b'), models.item('barrel_wood'), models.item('barrel_steel'), biome === 'canyon' || w.hazards.some((h) => h.model === 'tyre') ? models.item('tyre_old') : null]);
    const bark = await logMaterials(models, biome);
    w.hazards.forEach((h, i) => {
      let o: THREE.Object3D | null = null;
      if (h.kind === 'gust') v.wind(i);
      else if (h.model === 'boulder' || h.model === 'snowball') o = centred(stones[i % stones.length], h.r);
      else if (h.model === 'barrel') o = h.kind === 'roller' ? lying(i % 2 ? barrelS : barrelW, h.r) : standing(i % 3 ? barrelW : barrelS, h.r * 0.95);
      else if (h.model === 'crate') o = standing(i % 2 ? crateA : crateB, h.r);
      else if (h.model === 'tyre') o = standing(tyre, h.r);
      else if (h.kind === 'swing') o = v.swingLog(h.path[0], h.a, h.r, h.yaw, bark);
      else {
        const g = trunk(h.r, h.r * 1.06, 3.4, i).rotateZ(Math.PI / 2);
        o = new THREE.Group();
        o.add(new THREE.Mesh(g, bark));
      }
      if (o) {
        shade(o);
        o.name = `${h.kind}_${h.model}`;
        v.group.add(o);
      }
      v.objs.push(o);
    });
    // things that simply stand there
    for (const p of w.props) {
      const item = await models.item({ picnic_table: 'picnic_table', generator: 'generator', barrel_wood: 'barrel_wood', barrel_steel: 'barrel_steel', crate_a: 'crate_a', crate_b: 'crate_b', barrier_concrete: 'barrier_concrete', tyre_old: 'tyre_old', bench_painted: 'bench_painted', ladder_wood: 'ladder_wood', megaphone: 'megaphone' }[p.id] ?? '');
      if (!item) continue;
      const m = wrap(item, () => {});
      m.name = p.id;
      m.position.set(p.x, p.y, p.z);
      m.rotation.y = p.yaw;
      m.scale.setScalar(p.scale);
      shade(m);
      v.group.add(m);
      v.loose.push(m);
    }
    await v.furniture(models, tyre);
    return v;
  }

  /** What stands around the landmarks, and walls of old tyres in the desert: one instanced mesh per place and model. */
  private async furniture(models: Models, tyre: Item | null) {
    const sets = new Map<string, { id: string; m: THREE.Matrix4[] }>();
    const put = (key: string, id: string, m: THREE.Matrix4) => {
      let q = sets.get(key);
      if (!q) sets.set(key, (q = { id, m: [] }));
      q.m.push(m);
    };
    // neighbours share one draw
    const near = (id: string, x: number, z: number) => [...sets].find(([, q]) => q.id === id && Math.hypot(q.m[0].elements[12] - x, q.m[0].elements[14] - z) < 90)?.[0];
    const one = new THREE.Vector3(1, 1, 1);
    const e = new THREE.Euler(0, 0, 0, 'YXZ');
    for (const q of extras(this.w)) put(near(q.id, q.x, q.z) ?? `${q.spot}${q.id}`, q.id, new THREE.Matrix4().compose(new THREE.Vector3(q.x, q.y + (q.lies ? 0.31 : 0), q.z), new THREE.Quaternion().setFromEuler(e.set(0, q.yaw, q.lies ? Math.PI / 2 : 0)), one));
    if (this.w.def.biome === 'canyon')
      this.w.pads.forEach((p, i) => {
        const y = this.w.hf.h(p.x, p.z);
        // four or five lie on top of each other, none quite straight
        for (let k = 0; k < 4 + ((i * 7) % 3 === 0 ? 1 : 0); k++) {
          const r = (n: number) => (((i * 37 + k * 17 + n * 11) % 23) / 23 - 0.5) * 2;
          put(`tyres${p.row}`, 'tyre_old', new THREE.Matrix4().compose(new THREE.Vector3(p.x + r(1) * 0.05, y + 0.05 + k * 0.166, p.z + r(2) * 0.05), new THREE.Quaternion().setFromEuler(e.set(Math.PI / 2, r(3) * 3, r(4) * 0.04)), one).multiply(new THREE.Matrix4().makeTranslation(0, -0.3, 0)));
        }
      });
    await Promise.all([...sets.values()].map((q) => models.item(q.id)));
    for (const { id, m } of sets.values()) {
      const item = id === 'tyre_old' ? tyre : await models.item(id);
      if (!item) continue;
      const o = new THREE.Group();
      const c = new THREE.Vector3();
      for (const q of m) c.add(new THREE.Vector3().setFromMatrixPosition(q));
      o.position.copy(c.divideScalar(m.length));
      const lods = item.lods.length > 1 ? item.lods.slice(1) : item.lods;
      for (const g of lods) {
        const im = new THREE.InstancedMesh(g, item.material, m.length);
        m.forEach((q, i) => im.setMatrixAt(i, q.clone().setPosition(new THREE.Vector3().setFromMatrixPosition(q).sub(o.position))));
        im.computeBoundingSphere();
        im.layers = new NearShadow();
        o.add(im);
      }
      o.userData.lods = lods.length;
      o.userData.far = 120;
      o.userData.near = -1;
      o.name = `beside_${id}`;
      shade(o);
      this.group.add(o);
      this.loose.push(o);
    }
  }

  private constructor(w: World) {
    this.w = w;
  }

  private swingLog(at: { x: number; y: number; z: number }, rope: number, r: number, yaw: number, bark: THREE.Material[]) {
    // the frame it hangs from: two trunks and a beam across the trail
    const frame = new THREE.Group();
    const wide = 5.4;
    for (const sd of [1, -1]) {
      const x = at.x + Math.cos(yaw) * sd * wide;
      const z = at.z - Math.sin(yaw) * sd * wide;
      const y = this.w.hf.h(x, z);
      const h = at.y - y + 1.2;
      const post = new THREE.Mesh(trunk(0.15, 0.2, h + 0.6, sd).translate(0, h / 2 - 0.3, 0), bark);
      post.position.set(x, y, z);
      frame.add(post);
    }
    const beam = new THREE.Mesh(trunk(0.15, 0.16, wide * 2 + 1.2, 4).rotateZ(Math.PI / 2), bark);
    beam.position.set(at.x, at.y + 0.15, at.z);
    beam.rotation.y = yaw;
    frame.add(beam);
    shade(frame);
    this.group.add(frame);
    const o = new THREE.Group();
    o.position.set(at.x, at.y, at.z);
    o.rotation.y = yaw;
    const arm = new THREE.Group();
    const log = new THREE.Mesh(trunk(r * 0.86, r, 2.3, 7).rotateX(Math.PI / 2).translate(0, -rope, 0), bark);
    arm.add(log);
    const line = new THREE.MeshStandardNodeMaterial({ color: 0xb8a37a, roughness: 0.95 });
    for (const z of [0.85, -0.85]) {
      arm.add(new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, rope, 6).translate(0, -rope / 2, z), line));
      arm.add(new THREE.Mesh(new THREE.TorusGeometry(r * 0.95, 0.035, 6, 18).translate(0, -rope, z), line));
    }
    // a warning in course colours
    const tape = new THREE.MeshStandardNodeMaterial({ roughness: 0.5 });
    tape.colorNode = T.mix(rgb(0xf1eee6), rgb(0xe03a14), T.step(0.5, T.uv().x.mul(6).fract()));
    arm.add(new THREE.Mesh(new THREE.CylinderGeometry(r * 0.95, r * 0.95, 0.24, 18, 1, true).rotateX(Math.PI / 2).translate(0, -rope, 0), tape));
    o.add(arm);
    o.userData.arm = arm;
    return o;
  }

  /** Streaks of snow or dust that show where and when the wind blows. */
  private wind(i: number) {
    const h = this.w.hazards[i];
    const L = this.w.lines[0];
    const n = 520;
    const seeds = new Float32Array(n * 4);
    const pos = new Float32Array(n * 3);
    for (let k = 0; k < n; k++) {
      const s = h.s + Math.random() * h.b;
      const j = Math.min(L.n - 1, Math.round(s * 2));
      const d = (Math.random() - 0.5) * 26;
      const x = L.x[j] + Math.cos(L.yaw[j]) * d;
      const z = L.z[j] - Math.sin(L.yaw[j]) * d;
      // most of it creeps over the ground, a little flies head-high
      pos.set([x, L.h[j] + 0.1 + Math.random() ** 3 * 3.2, z], k * 3);
      seeds.set([Math.random(), Math.random(), Math.random(), Math.random()], k * 4);
    }
    const g = new THREE.InstancedBufferGeometry();
    const p = new THREE.PlaneGeometry(1, 1);
    g.setIndex(p.index);
    for (const a of ['position', 'normal', 'uv']) g.setAttribute(a, p.attributes[a]);
    g.setAttribute('at', new THREE.InstancedBufferAttribute(pos, 3));
    g.setAttribute('seed', new THREE.InstancedBufferAttribute(seeds, 4));
    g.instanceCount = n;
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
    // x: strength now, y: clock
    const u = T.uniform(new THREE.Vector2());
    const at = T.attribute('at', 'vec3');
    const sd = T.attribute('seed', 'vec4');
    const dir = Math.sign(h.a);
    const w = new THREE.Vector3(Math.cos(h.yaw) * dir, 0, -Math.sin(h.yaw) * dir);
    const vShow = T.varyingProperty('float', 'gustShow');
    const vSeed = T.varyingProperty('float', 'gustSeed');
    m.positionNode = T.Fn((b: N) => {
      const pace = sd.x.mul(0.5).add(0.9).toVar();
      const k = u.y.mul(pace).add(sd.y).fract().toVar();
      const move = T.vec3(w.x, 0, w.z).mul(k.sub(0.5).mul(30)).add(T.vec3(0, T.sin(k.mul(9).add(sd.z.mul(6))).mul(0.22), 0));
      const c = at.add(move).toVar();
      const to = T.cameraPosition.sub(c).toVar();
      const far = to.length();
      const along = T.vec3(w.x, 0.02, w.z);
      const up = along.cross(to.div(far)).normalize();
      // grows and dies on its way, and never right in front of the lens, where it would be a bar across the picture
      vShow.assign(T.sin(k.mul(Math.PI)).mul(T.smoothstep(3.5, 9, far)));
      vSeed.assign(sd.z.mul(37).add(sd.w.mul(11)));
      const out = c.add(along.mul(T.positionGeometry.x.mul(sd.w.mul(3.2).add(2.2)))).add(up.mul(T.positionGeometry.y.mul(sd.z.mul(0.2).add(0.1)))).toVar();
      // 30 m in 1 / (0.55 pace) seconds, at 60 pictures a second
      if (b.needsPreviousData?.()) T.positionPrevious.assign(out.sub(along.mul(pace.mul(0.275))));
      return out;
    })();
    const uv = T.uv();
    m.colorNode = rgb(this.w.def.biome === 'canyon' ? 0xe0b088 : 0xf4f8ff).mul(1.05 * this.light);
    // a wisp with holes in it, no line
    const wisp = T.smoothstep(-0.25, 0.55, T.mx_noise_float(T.vec3(uv.x.mul(5).sub(u.y.mul(6)), uv.y.mul(1.6), vSeed)));
    m.opacityNode = T.sin(uv.x.mul(Math.PI)).mul(T.sin(uv.y.mul(Math.PI))).mul(wisp).mul(vShow).mul(u.x.mul(u.x)).mul(0.85);
    const mesh = new THREE.Mesh(g, m);
    mesh.frustumCulled = false;
    mesh.renderOrder = 6;
    this.group.add(mesh);
    this.gusts.push({ mesh, i, u });

    // windsocks on the side the wind comes from: they hang while it is calm and fly across the trail when it blows
    const len = 1.55;
    const tube = new THREE.CylinderGeometry(0.12, 0.23, len, 14, 12, true).rotateZ(-Math.PI / 2).translate(len / 2, 0, 0);
    const cloth = new THREE.MeshStandardNodeMaterial({ roughness: 0.75, side: THREE.DoubleSide });
    const fly = (clock: N) => {
      const q = T.positionGeometry;
      const t = q.x.div(len);
      const lift = u.x.sub(0.22).div(0.78).clamp(0, 1);
      const id = T.modelWorldMatrix.element(3).x;
      const flap = T.sin(clock.mul(13).sub(t.mul(5)).add(id)).mul(lift.mul(0.13).add(0.05)).add(T.sin(clock.mul(5.3).add(id.mul(3))).mul(0.06));
      // 78 degrees down at rest, nearly level in a gust, more so near the mouth than at the tip
      const a = T.mix(T.float(1.36), T.float(0.1), lift).mul(t.mul(0.4).add(0.6)).add(flap.mul(t));
      const slack = T.mix(T.float(0.62), T.float(1), lift);
      const sway = T.sin(clock.mul(9).add(t.mul(4)).add(id)).mul(t).mul(0.08);
      const c = T.cos(a);
      const n = T.sin(a);
      return T.vec3(c.mul(q.x).add(n.mul(q.y).mul(slack)), n.mul(q.x).negate().add(c.mul(q.y).mul(slack)), q.z.mul(slack).add(sway));
    };
    // u.y runs at 0.55 of real time
    const clock = u.y.div(0.55);
    cloth.positionNode = T.Fn((b: N) => {
      if (b.needsPreviousData?.()) T.positionPrevious.assign(fly(clock.sub(T.deltaTime)));
      return fly(clock);
    })();
    cloth.colorNode = T.select(T.positionGeometry.x.div(len).mul(5).floor().mod(2).lessThan(0.5), rgb(0xff4a14), rgb(0xf4f1ea));
    const steel = new THREE.MeshStandardNodeMaterial({ color: 0xb9bdc2, roughness: 0.45, metalness: 0.7 });
    const mast = new THREE.CylinderGeometry(0.028, 0.038, 3.7, 8).translate(0, 1.55, 0);
    const ring = new THREE.TorusGeometry(0.23, 0.014, 6, 18).rotateY(Math.PI / 2).translate(0.04, 3.3, 0);
    for (const s of [h.s - 9, h.s + h.b * 0.25, h.s + h.b * 0.62, h.s + h.b - 2]) {
      const j = Math.max(0, Math.min(L.n - 1, Math.round(s * 2)));
      const d = -dir * (L.w[j] / 2 + 1.05);
      const x = L.x[j] + Math.cos(L.yaw[j]) * d;
      const z = L.z[j] - Math.sin(L.yaw[j]) * d;
      const o = new THREE.Group();
      const sock = new THREE.Mesh(tube, cloth);
      sock.position.set(0.05, 3.3, 0);
      sock.frustumCulled = false;
      o.add(new THREE.Mesh(mast, steel), new THREE.Mesh(ring, steel), sock);
      o.position.set(x, this.w.hf.h(x, z), z);
      // +x of the sock points down the wind
      o.rotation.y = Math.atan2(-w.z, w.x);
      o.name = 'windsock';
      shade(o);
      this.group.add(o);
    }
  }

  /** `eyes`: where the cameras are */
  update(poses: HazardPose[], smashed: number[], t: number, eyes: THREE.Vector3[]) {
    const away = (x: number, z: number) => {
      let d = 1e9;
      for (const e of eyes) d = Math.min(d, Math.hypot(e.x - x, e.z - z));
      return d;
    };
    for (const o of this.loose) detail(o, away(o.position.x, o.position.z));
    this.objs.forEach((o, i) => {
      if (!o) return;
      const far = away(poses[i].x, poses[i].z);
      const h = this.w.hazards[i];
      const p = poses[i];
      if (h.kind === 'smash') {
        detail(o, far);
        o.visible &&= smashed[i] < 0;
        o.position.set(p.x, p.y, p.z);
        o.rotation.y = h.yaw;
        return;
      }
      if (h.kind === 'swing') {
        (o.userData.arm as THREE.Object3D).rotation.z = p.turn;
        return;
      }
      detail(o, far);
      o.visible &&= p.on;
      if (!o.visible) return;
      o.position.set(p.x, p.y, p.z);
      o.quaternion.setFromAxisAngle(Y, p.yaw).multiply(Q.setFromAxisAngle(X, p.turn));
    });
    for (const g of this.gusts) {
      const h = this.w.hazards[g.i];
      const w = (((t / h.period + h.phase) % 1) + 1) % 1;
      const blow = w < 0.02 ? 0 : w < 0.16 ? (w - 0.02) / 0.14 : w < 0.42 ? 1 : w < 0.62 ? 1 - (w - 0.42) / 0.2 : 0;
      g.u.value.set(0.22 + 0.78 * blow, t * 0.55);
    }
  }
}

function shade(o: THREE.Object3D) {
  o.traverse((m) => {
    m.castShadow = true;
    m.receiveShadow = true;
  });
}
/** show the version that suits the distance */
function detail(o: THREE.Object3D, d: number) {
  o.visible = d < ((o.userData.far as number) ?? 210);
  const n = (o.userData.lods as number) ?? 1;
  if (n < 2 || !o.visible) return;
  const l = Math.min(n - 1, Math.max(0, (d < 16 ? 0 : d < 45 ? 1 : 2) + ((o.userData.near as number) ?? 0)));
  o.children.forEach((c, i) => (c.visible = i === l));
}
function wrap(item: Item | null, place: (g: THREE.BufferGeometry, b: THREE.Box3) => void): THREE.Object3D {
  const o = new THREE.Group();
  if (!item) {
    o.add(new THREE.Mesh(new THREE.IcosahedronGeometry(0.5, 1), new THREE.MeshStandardNodeMaterial({ color: 0x777777 })));
    return o;
  }
  item.geometry.computeBoundingBox();
  const box = item.geometry.boundingBox!;
  for (const q of item.lods) {
    const g = q.clone();
    // all versions are placed by the measurements of the best one
    place(g, box.clone());
    g.boundingSphere = g.boundingBox = null;
    o.add(new THREE.Mesh(g, item.material));
  }
  o.userData.lods = item.lods.length;
  o.children.forEach((c, i) => (c.visible = i === 0));
  return o;
}
const mid = new THREE.Vector3();
const dim = new THREE.Vector3();
/** middle at the origin, scaled so that the mean radius is r */
const centred = (i: Item | null, r: number) =>
  wrap(i, (g, b) => {
    b.getCenter(mid);
    b.getSize(dim);
    const k = (2 * r) / ((dim.x + dim.y + dim.z) / 3);
    g.translate(-mid.x, -mid.y, -mid.z);
    // stones that roll have lost their corners: pull the long axis in
    g.scale((k * (dim.x + dim.y + dim.z)) / 3 / dim.x, (k * (dim.x + dim.y + dim.z)) / 3 / dim.y, (k * (dim.x + dim.y + dim.z)) / 3 / dim.z);
    g.computeVertexNormals();
  });
const lying = (i: Item | null, r: number) =>
  wrap(i, (g, b) => {
    b.getCenter(mid);
    b.getSize(dim);
    const k = (2 * r) / Math.max(dim.x, dim.z);
    g.translate(-mid.x, -mid.y, -mid.z);
    g.rotateZ(Math.PI / 2);
    g.scale(k, k, k);
  });
const standing = (i: Item | null, r: number) =>
  wrap(i, (g, b) => {
    b.getSize(dim);
    b.getCenter(mid);
    const k = (2 * r) / Math.max(dim.x, dim.z);
    g.translate(-mid.x, -b.min.y, -mid.z);
    g.scale(k, k, k);
  });

/** A felled trunk: the photographed bark of the trees around, and growth rings where the saw went through. Side, top, bottom. */
async function logMaterials(models: Models, biome: string): Promise<THREE.Material[]> {
  const k = `assets/plants/${biome === 'canyon' ? 'desert' : 'fir'}_bark`;
  const [c, n] = await Promise.all([models.texture(`${k}_color.ktx2`, true), models.texture(`${k}_normal.ktx2`, false)]);
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.95 });
  matte(m, T.float(0.35));
  // three quarters of a metre of bark per picture; every log is a little different
  const uv = T.uv().mul(T.attribute('girth', 'vec2')).toVar();
  const photo = T.texture(c, uv).rgb;
  m.colorNode = photo.mul(T.mx_noise_float(T.positionGeometry.mul(2.1)).mul(0.25).add(1.05));
  m.normalNode = T.normalMap(T.texture(n, uv), T.vec2(1.3, -1.3));
  const cut = new THREE.MeshStandardNodeMaterial({ roughness: 0.85 });
  matte(cut, T.float(0.4));
  const q = T.uv().sub(0.5).mul(2).toVar();
  const r = q.length().toVar();
  const wob = T.mx_noise_float(q.mul(2.2).add(5)).mul(0.07).toVar();
  const ring = T.sin(r.add(wob).mul(74)).mul(0.5).add(0.5).mul(T.mx_noise_float(T.vec2(r.add(wob).mul(9), 2)).mul(0.5).add(0.6));
  const a = T.atan(q.y, q.x);
  // it dried and split, in two places, from the heart outwards
  const split = (at: number, from: number, to: number, w: number) => {
    const d = a.sub(at).add(T.mx_noise_float(T.vec2(r.mul(5), at)).mul(0.16));
    return falloff(0.004, w, T.sin(d).abs().mul(r)).mul(T.step(0, T.cos(d))).mul(T.smoothstep(from, from + 0.08, r)).mul(falloff(to - 0.2, to, r));
  };
  const crack = split(0.7, 0.02, 0.95, 0.035).max(split(3.6, 0.1, 0.6, 0.022)).mul(0.75);
  const wood = T.mix(rgb(0xc79f68), rgb(0x8a6238), ring.mul(0.62)).mul(T.mx_noise_float(q.mul(6)).mul(0.12).add(1)).mul(crack.oneMinus());
  // a dark rim of bark around it
  cut.colorNode = T.mix(wood, rgb(0x2f241a), T.smoothstep(0.9, 0.95, r.add(wob.mul(0.5))));
  return [m, cut, cut];
}
/** A trunk along y, not quite round and not quite straight, with the stumps of a few branches. */
function trunk(r0: number, r1: number, len: number, seed: number): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(r0, r1, len, 28, 10);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const a = Math.atan2(z, x);
    const f = 1 + 0.035 * Math.sin(a * 3 + seed) + 0.03 * Math.sin(a * 5 + y * 2.6 + seed * 3) + 0.03 * Math.sin(y * 3.7 + seed * 5);
    p.setXYZ(i, x * f, y, z * f);
  }
  g.computeVertexNormals();
  // both sides of the seam look the same way
  const nn = g.attributes.normal;
  for (let j = 0; j <= 10; j++) {
    const u = j * 29;
    const v = u + 28;
    const x = nn.getX(u) + nn.getX(v);
    const y = nn.getY(u) + nn.getY(v);
    const z = nn.getZ(u) + nn.getZ(v);
    const l = Math.hypot(x, y, z) || 1;
    for (const k of [u, v]) nn.setXYZ(k, x / l, y / l, z / l);
  }
  const around = Math.max(1, Math.round((6.283 * r1) / 0.75));
  g.setAttribute('girth', new THREE.BufferAttribute(new Float32Array(p.count * 2).map((_, i) => (i % 2 ? len / 0.95 : around)), 2));
  return g;
}
