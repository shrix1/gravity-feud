/** What the obstacles look like: rolling stones, barrels and logs, the swinging log, crates, and the solid things people left behind. */
import * as THREE from 'three/webgpu';
import type { HazardPose } from '../../shared/hazards.ts';
import type { World } from '../../shared/world.ts';
import type { Item, Models } from './models.ts';
import { type N, rgb, T } from './tsl.ts';

const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const Q = new THREE.Quaternion();

export class HazardView {
  readonly group = new THREE.Group();
  private readonly objs: (THREE.Object3D | null)[] = [];
  private readonly loose: THREE.Object3D[] = [];
  private readonly w: World;
  private readonly gusts: { mesh: THREE.Mesh; i: number; u: N }[] = [];

  static async build(w: World, models: Models): Promise<HazardView> {
    const v = new HazardView(w);
    const biome = w.def.biome;
    const pick = biome === 'canyon' ? ['canyon_med_b', 'canyon_med_a', 'canyon_med_d'] : biome === 'highline' ? ['stone_med_a', 'stone_med_b'] : ['stone_med_a', 'stone_med_b', 'stone_med_c'];
    const [stones, crateA, crateB, barrelW, barrelS, tyre] = await Promise.all([Promise.all(pick.map((i) => models.item(i))), models.item('crate_a'), models.item('crate_b'), models.item('barrel_wood'), models.item('barrel_steel'), models.item('old_tyre')]);
    const bark = barkMaterial();
    w.hazards.forEach((h, i) => {
      let o: THREE.Object3D | null = null;
      if (h.kind === 'gust') v.wind(i);
      else if (h.model === 'boulder' || h.model === 'snowball') o = centred(stones[i % stones.length], h.r);
      else if (h.model === 'barrel') o = h.kind === 'roller' ? lying(i % 2 ? barrelS : barrelW, h.r) : standing(i % 3 ? barrelW : barrelS, h.r * 0.95);
      else if (h.model === 'crate') o = standing(i % 2 ? crateA : crateB, h.r);
      else if (h.model === 'tyre') o = standing(tyre, h.r);
      else if (h.kind === 'swing') o = v.swingLog(h.path[0], h.a, h.r, h.yaw, bark);
      else {
        const g = new THREE.CylinderGeometry(h.r, h.r * 1.06, 3.4, 18, 6).rotateZ(Math.PI / 2);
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
      const item = await models.item({ picnic_table: 'picnic_table', generator: 'generator', barrel_wood: 'barrel_wood', barrel_steel: 'barrel_steel', crate_a: 'crate_a', crate_b: 'crate_b', barrier_concrete: 'barrier_concrete', old_tyre: 'old_tyre', bench_painted: 'bench_painted', ladder_wood: 'ladder_wood', megaphone: 'megaphone' }[p.id] ?? '');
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
    return v;
  }
  private constructor(w: World) {
    this.w = w;
  }

  private swingLog(at: { x: number; y: number; z: number }, rope: number, r: number, yaw: number, bark: THREE.Material) {
    // the frame it hangs from: two trunks and a beam across the trail
    const frame = new THREE.Group();
    const wide = 5.4;
    for (const sd of [1, -1]) {
      const x = at.x + Math.cos(yaw) * sd * wide;
      const z = at.z - Math.sin(yaw) * sd * wide;
      const y = this.w.hf.h(x, z);
      const h = at.y - y + 1.2;
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.2, h + 0.6, 12).translate(0, h / 2 - 0.3, 0), bark);
      post.position.set(x, y, z);
      frame.add(post);
    }
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.16, wide * 2 + 1.2, 12).rotateZ(Math.PI / 2), bark);
    beam.position.set(at.x, at.y + 0.15, at.z);
    beam.rotation.y = yaw;
    frame.add(beam);
    shade(frame);
    this.group.add(frame);
    const o = new THREE.Group();
    o.position.set(at.x, at.y, at.z);
    o.rotation.y = yaw;
    const arm = new THREE.Group();
    const log = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.86, r, 2.3, 18).rotateX(Math.PI / 2).translate(0, -rope, 0), bark);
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
    const n = 260;
    const seeds = new Float32Array(n * 4);
    const pos = new Float32Array(n * 3);
    for (let k = 0; k < n; k++) {
      const s = h.s + Math.random() * h.b;
      const j = Math.min(L.n - 1, Math.round(s * 2));
      const d = (Math.random() - 0.5) * 26;
      const x = L.x[j] + Math.cos(L.yaw[j]) * d;
      const z = L.z[j] - Math.sin(L.yaw[j]) * d;
      pos.set([x, L.h[j] + 0.15 + Math.random() ** 2 * 3.4, z], k * 3);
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
    m.positionNode = T.Fn((b: N) => {
      const k = u.y.mul(sd.x.mul(0.5).add(0.9)).add(sd.y).fract();
      const move = T.vec3(w.x, 0, w.z).mul(k.sub(0.5).mul(30)).add(T.vec3(0, T.sin(k.mul(9).add(sd.z.mul(6))).mul(0.35), 0));
      const c = at.add(move).toVar();
      const to = T.cameraPosition.sub(c).normalize();
      const along = T.vec3(w.x, 0.04, w.z);
      const up = along.cross(to).normalize();
      const out = c.add(along.mul(T.positionGeometry.x.mul(sd.w.mul(1.6).add(0.9)))).add(up.mul(T.positionGeometry.y.mul(0.05))).toVar();
      if (b.needsPreviousData?.()) T.positionPrevious.assign(out.sub(along.mul(0.35)));
      return out;
    })();
    const uv = T.uv();
    m.colorNode = rgb(this.w.def.biome === 'canyon' ? 0xe0b088 : 0xf4f8ff).mul(1.1);
    m.opacityNode = T.sin(uv.x.mul(Math.PI)).mul(T.sin(uv.y.mul(Math.PI))).mul(u.x).mul(0.5);
    const mesh = new THREE.Mesh(g, m);
    mesh.frustumCulled = false;
    mesh.renderOrder = 6;
    this.group.add(mesh);
    this.gusts.push({ mesh, i, u });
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
  o.visible = d < 210;
  const n = (o.userData.lods as number) ?? 1;
  if (n < 2 || !o.visible) return;
  const l = Math.min(n - 1, d < 16 ? 0 : d < 45 ? 1 : 2);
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

function barkMaterial() {
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.95 });
  const p = T.positionGeometry;
  const long = T.mx_fractal_noise_float(T.vec3(p.x.mul(1.4), p.y.mul(1.4), p.z.mul(1.4)).add(T.uv().x.mul(9)), 3).mul(0.5).add(0.5);
  const ridge = T.mx_worley_noise_float(T.vec2(T.uv().x.mul(16), T.uv().y.mul(5))).toVar();
  m.colorNode = T.mix(rgb(0x2b2119), rgb(0x7a6550), ridge.mul(0.75).add(long.mul(0.3)));
  m.normalNode = T.bumpMap(ridge.mul(0.03));
  return m;
}
