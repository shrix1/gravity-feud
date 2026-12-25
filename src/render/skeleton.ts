/** Posing a skeleton by where things should be, not by joint angles: works with any rest pose and any bone axes. */
import * as THREE from 'three/webgpu';

const V = () => new THREE.Vector3();
const Qn = () => new THREE.Quaternion();
const m4 = new THREE.Matrix4();
const m4b = new THREE.Matrix4();
const a1 = V(), a2 = V(), a3 = V(), b1 = V(), b2 = V(), b3 = V();

export const BONES = [
  'root', 'hips', 'spine', 'chest', 'neck', 'head',
  'clavicle_l', 'upperarm_l', 'forearm_l', 'hand_l', 'clavicle_r', 'upperarm_r', 'forearm_r', 'hand_r',
  'thigh_l', 'shin_l', 'foot_l', 'thigh_r', 'shin_r', 'foot_r',
] as const;
export type BoneName = (typeof BONES)[number];

export interface Joint {
  bone: THREE.Object3D;
  parent: Joint | null;
  /** rest pose in model space */
  p0: THREE.Vector3;
  q0: THREE.Quaternion;
  /** rest offset from the parent joint, in model space axes */
  off: THREE.Vector3;
  /** current pose in model space */
  p: THREE.Vector3;
  q: THREE.Quaternion;
  /** rotation away from rest, model space: q = r * q0 */
  r: THREE.Quaternion;
}

export class Rig {
  readonly j = {} as Record<BoneName, Joint>;
  readonly points = {} as Record<string, { joint: Joint; local: THREE.Vector3; rest: THREE.Vector3; quat: THREE.Quaternion }>;
  readonly len: Record<string, number> = {};
  private readonly order: Joint[] = [];

  constructor(model: THREE.Object3D) {
    model.updateMatrixWorld(true);
    const inv = m4.copy(model.matrixWorld).invert().clone();
    for (const n of BONES) {
      const bone = model.getObjectByName(n);
      if (!bone) throw new Error(`rider model has no bone "${n}"`);
      const w = m4b.multiplyMatrices(inv, bone.matrixWorld);
      const p0 = V();
      const q0 = Qn();
      w.decompose(p0, q0, a1);
      let parent: Joint | null = null;
      for (let o = bone.parent; o && !parent; o = o.parent) parent = this.order.find((q) => q.bone === o) ?? null;
      const jt: Joint = { bone, parent, p0, q0, off: parent ? p0.clone().sub(parent.p0) : p0.clone(), p: p0.clone(), q: q0.clone(), r: Qn() };
      this.j[n] = jt;
      this.order.push(jt);
    }
    for (const n of ['hold_l', 'hold_r', 'sole_l', 'sole_r', 'eye', 'back']) {
      const o = model.getObjectByName(n);
      if (!o) continue;
      const w = m4b.multiplyMatrices(inv, o.matrixWorld);
      const rest = V();
      const quat = Qn();
      w.decompose(rest, quat, a1);
      let joint: Joint | undefined;
      for (let q = o.parent; q && !joint; q = q.parent) joint = this.order.find((k) => k.bone === q);
      if (joint) this.points[n] = { joint, rest, quat, local: rest.clone().sub(joint.p0) };
    }
    const d = (a: BoneName, b: BoneName) => this.j[a].p0.distanceTo(this.j[b].p0);
    this.len.upper = d('upperarm_l', 'forearm_l');
    this.len.fore = d('forearm_l', 'hand_l');
    this.len.thigh = d('thigh_l', 'shin_l');
    this.len.shin = d('shin_l', 'foot_l');
  }

  /** rotation relative to rest in model space; position follows from the parent */
  set(n: BoneName, r: THREE.Quaternion) {
    const q = this.j[n];
    q.r.copy(r);
    q.q.copy(r).multiply(q.q0);
    this.place(n);
  }
  place(n: BoneName) {
    const q = this.j[n];
    if (q.parent) q.p.copy(q.off).applyQuaternion(q.parent.r).add(q.parent.p);
  }
  /** position of a joint if its parent chain is as set now */
  at(n: BoneName, out: THREE.Vector3) {
    const q = this.j[n];
    return q.parent ? out.copy(q.off).applyQuaternion(q.parent.r).add(q.parent.p) : out.copy(q.p);
  }

  /**
   * Two-bone chain: puts joint `c` at `target`, bending towards `pole` (a direction in model space).
   * `restPole` is where the joint in the middle points in the rest pose.
   */
  limb(a: BoneName, b: BoneName, c: BoneName, target: THREE.Vector3, pole: THREE.Vector3, restPole: THREE.Vector3, stretch = 1.02) {
    const A = this.j[a];
    const B = this.j[b];
    const C = this.j[c];
    this.place(a);
    const l1 = A.p0.distanceTo(B.p0) * stretch;
    const l2 = B.p0.distanceTo(C.p0) * stretch;
    const dir = a1.copy(target).sub(A.p);
    let d = dir.length();
    const max = (l1 + l2) * 0.9995;
    const min = Math.abs(l1 - l2) * 1.02 + 0.02;
    d = Math.min(max, Math.max(min, d));
    dir.normalize();
    const side = a2.copy(pole).addScaledVector(dir, -pole.dot(dir));
    if (side.lengthSq() < 1e-6) side.set(0, 0, 1).addScaledVector(dir, -dir.z);
    side.normalize();
    const cos = (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d);
    const sin = Math.sqrt(Math.max(0, 1 - cos * cos));
    const mid = a3.copy(A.p).addScaledVector(dir, cos * l1).addScaledVector(side, sin * l1);
    const end = b1.copy(A.p).addScaledVector(dir, d);
    // upper bone: rest direction and rest pole onto the new direction and pole
    b2.copy(mid).sub(A.p).normalize();
    turn(A.p0, B.p0, restPole, b2, side, A.r);
    A.q.copy(A.r).multiply(A.q0);
    B.p.copy(mid);
    b3.copy(end).sub(mid).normalize();
    turn(B.p0, C.p0, restPole, b3, side, B.r);
    B.q.copy(B.r).multiply(B.q0);
    C.p.copy(end);
  }

  /** Write the pose into the actual bones. */
  apply() {
    for (const q of this.order) {
      if (!q.parent) {
        q.bone.position.copy(q.p);
        q.bone.quaternion.copy(q.q);
        continue;
      }
      const inv = tq.copy(q.parent.q).invert();
      q.bone.position.copy(q.p).sub(q.parent.p).applyQuaternion(inv);
      q.bone.quaternion.copy(inv).multiply(q.q);
    }
  }
}
const tq = new THREE.Quaternion();
const x = V(), y = V(), z = V(), X = V(), Y = V(), Z = V();
const ma = new THREE.Matrix4();
const mb = new THREE.Matrix4();
/** rotation that carries (rest direction p→q, rest pole) onto (dir, pole) */
function turn(p: THREE.Vector3, q: THREE.Vector3, restPole: THREE.Vector3, dir: THREE.Vector3, pole: THREE.Vector3, out: THREE.Quaternion) {
  y.copy(q).sub(p).normalize();
  z.copy(restPole).addScaledVector(y, -restPole.dot(y)).normalize();
  x.crossVectors(y, z);
  Y.copy(dir);
  Z.copy(pole).addScaledVector(dir, -pole.dot(dir)).normalize();
  X.crossVectors(Y, Z);
  ma.makeBasis(x, y, z);
  mb.makeBasis(X, Y, Z);
  mb.multiply(ma.transpose());
  out.setFromRotationMatrix(mb);
}
