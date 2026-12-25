/** Stand-in bike and rider with the same node names as the real models, so that everything else can be built and tested. */
import * as THREE from 'three/webgpu';

const mat = (c: number, r = 0.6, m = 0) => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: m });
function rod(a: [number, number, number], b: [number, number, number], r: number, material: THREE.Material, parentAt: [number, number, number] = [0, 0, 0]) {
  const A = new THREE.Vector3(...a);
  const B = new THREE.Vector3(...b);
  const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, A.distanceTo(B), 4, 10), material);
  m.position.copy(A).add(B).multiplyScalar(0.5).sub(new THREE.Vector3(...parentAt));
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.sub(A).normalize());
  m.castShadow = true;
  return m;
}
const node = (name: string, p: [number, number, number], parent: THREE.Object3D, parentAt: [number, number, number] = [0, 0, 0]) => {
  const o = new THREE.Object3D();
  o.name = name;
  o.position.set(p[0] - parentAt[0], p[1] - parentAt[1], p[2] - parentAt[2]);
  parent.add(o);
  return o;
};
export function placeholderBike(): THREE.Object3D {
  const paint = mat(0xd6401c, 0.35, 0.2);
  const dark = mat(0x17181a, 0.5, 0.5);
  const rub = mat(0x141414, 0.95);
  const bike = new THREE.Object3D();
  bike.name = 'bike';
  const frame = node('frame', [0, 0, 0], bike);
  const bb: [number, number, number] = [0, 0.345, -0.19];
  const head: [number, number, number] = [0, 0.82, 0.34];
  frame.add(rod(bb, [0, 0.72, 0.36], 0.036, paint), rod([0, 0.66, -0.26], head, 0.028, paint), rod(bb, [0, 0.74, -0.3], 0.024, paint), rod([0, 0.74, -0.3], [0, 0.8, -0.32], 0.014, dark), rod([0, 0.81, -0.42], [0, 0.81, -0.2], 0.035, dark));
  const pivot: [number, number, number] = [0, 0.44, -0.2];
  const sw = node('swingarm', pivot, bike);
  for (const x of [0.055, -0.055]) sw.add(rod([x, 0.44, -0.2], [x, 0.37, -0.63], 0.013, paint, pivot), rod([x, 0.62, -0.28], [x, 0.37, -0.63], 0.01, paint, pivot));
  const wheel = (name: string, at: [number, number, number], parent: THREE.Object3D, pAt: [number, number, number]) => {
    const w = node(name, at, parent, pAt);
    const tyre = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.031, 12, 40).rotateY(Math.PI / 2), rub);
    tyre.castShadow = true;
    w.add(tyre);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      w.add(rod([0, 0, 0], [0, Math.cos(a) * 0.32, Math.sin(a) * 0.32], 0.002, dark));
    }
    return w;
  };
  wheel('wheel_rear', [0, 0.37, -0.63], sw, pivot);
  // steering axis leans back by 27 degrees
  const steer = node('steer', head, bike);
  steer.rotation.x = -(27 * Math.PI) / 180;
  const inv = steer.matrix.compose(steer.position, steer.quaternion, steer.scale).clone().invert();
  const L = (p: [number, number, number]) => new THREE.Vector3(...p).applyMatrix4(inv).toArray() as [number, number, number];
  const up = node('fork_upper', [0, 0, 0], steer);
  const lo = node('fork_lower', [0, 0, 0], steer);
  const axle = L([0, 0.37, 0.63]);
  for (const x of [0.065, -0.065]) {
    up.add(rod([x, 0.1, axle[2]], [x, -0.25, axle[2]], 0.019, mat(0xb08a4a, 0.25, 0.9)));
    lo.add(rod([x, -0.2, axle[2]], [x, axle[1], axle[2]], 0.026, dark));
  }
  up.add(rod([-0.07, 0.08, axle[2]], [0.07, 0.08, axle[2]], 0.02, dark));
  const bar = L([0, 1.03, 0.26]);
  up.add(rod([0, 0.1, axle[2]], [0, bar[1], bar[2]], 0.02, dark), rod([-0.4, bar[1], bar[2] - 0.03], [0.4, bar[1], bar[2] - 0.03], 0.012, dark));
  node('grip_l', [0.345, bar[1], bar[2] - 0.03], steer);
  node('grip_r', [-0.345, bar[1], bar[2] - 0.03], steer).rotation.y = Math.PI;
  wheel('wheel_front', axle, lo, [0, 0, 0]);
  const crank = node('crank', bb, bike);
  crank.add(rod([0.07, 0, 0], [0.075, 0, 0.165], 0.012, dark), rod([-0.07, 0, 0], [-0.075, 0, -0.165], 0.012, dark));
  for (const [n, x, z] of [['pedal_l', 0.125, 0.165], ['pedal_r', -0.125, -0.165]] as const) {
    const p = node(n, [x, 0, z], crank);
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.018, 0.1), dark);
    p.add(b);
  }
  node('seat', [0, 0.85, -0.3], bike);
  return bike;
}
export function placeholderRider(): THREE.Object3D {
  const jersey = mat(0x1f5fa8, 0.85);
  const pants = mat(0x202226, 0.9);
  const skin = mat(0x222222, 0.8);
  const root = new THREE.Object3D();
  root.name = 'rider';
  type P = [number, number, number];
  const at: Record<string, P> = {
    root: [0, 0, 0], hips: [0, 0.98, 0], spine: [0, 1.1, 0.0], chest: [0, 1.28, -0.01], neck: [0, 1.5, -0.02], head: [0, 1.58, 0],
    clavicle_l: [0.03, 1.45, 0], upperarm_l: [0.18, 1.44, -0.02], forearm_l: [0.38, 1.24, -0.03], hand_l: [0.56, 1.06, 0],
    thigh_l: [0.1, 0.93, 0], shin_l: [0.11, 0.51, 0.01], foot_l: [0.115, 0.09, -0.02],
  };
  for (const k of ['clavicle', 'upperarm', 'forearm', 'hand', 'thigh', 'shin', 'foot']) at[`${k}_r`] = [-at[`${k}_l`][0], at[`${k}_l`][1], at[`${k}_l`][2]];
  const up: Record<string, string> = { hips: 'root', spine: 'hips', chest: 'spine', neck: 'chest', head: 'neck' };
  for (const s of ['l', 'r']) Object.assign(up, { [`clavicle_${s}`]: 'chest', [`upperarm_${s}`]: `clavicle_${s}`, [`forearm_${s}`]: `upperarm_${s}`, [`hand_${s}`]: `forearm_${s}`, [`thigh_${s}`]: 'hips', [`shin_${s}`]: `thigh_${s}`, [`foot_${s}`]: `shin_${s}` });
  const o: Record<string, THREE.Object3D> = {};
  const make = (n: string): THREE.Object3D => {
    if (o[n]) return o[n];
    const p = up[n];
    const parent = p ? make(p) : root;
    o[n] = node(n, at[n], parent, p ? at[p] : [0, 0, 0]);
    return o[n];
  };
  Object.keys(at).forEach(make);
  const limb = (a: string, b: P, r: number, m: THREE.Material) => o[a].add(rod(at[a], b, r, m, at[a]));
  limb('hips', at.spine, 0.13, pants);
  limb('spine', at.chest, 0.13, jersey);
  limb('chest', at.neck, 0.15, jersey);
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.15, 20, 16), mat(0xf2f2ee, 0.25));
  helmet.scale.set(0.85, 1, 1.15);
  helmet.position.set(0, 0.08, 0.03);
  helmet.castShadow = true;
  o.head.add(helmet);
  for (const s of ['l', 'r']) {
    limb(`upperarm_${s}`, at[`forearm_${s}`], 0.05, jersey);
    limb(`forearm_${s}`, at[`hand_${s}`], 0.04, jersey);
    limb(`thigh_${s}`, at[`shin_${s}`], 0.075, pants);
    limb(`shin_${s}`, at[`foot_${s}`], 0.055, pants);
    const k = s === 'l' ? 1 : -1;
    limb(`foot_${s}`, [at[`foot_${s}`][0], 0.04, 0.16], 0.04, skin);
    const hd = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), skin);
    hd.position.set(0.03 * k, -0.04, 0.02);
    o[`hand_${s}`].add(hd);
    const hold = node(`hold_${s}`, [at[`hand_${s}`][0] + 0.05 * k, at[`hand_${s}`][1] - 0.06, 0.03], o[`hand_${s}`], at[`hand_${s}`]);
    if (s === 'r') hold.rotation.y = Math.PI;
    node(`sole_${s}`, [at[`foot_${s}`][0], 0, 0.1], o[`foot_${s}`], at[`foot_${s}`]);
  }
  node('eye', [0, 1.66, 0.12], o.head, at.head);
  node('back', [0, 1.35, -0.14], o.chest, at.chest);
  return root;
}
