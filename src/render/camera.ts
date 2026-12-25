/** The camera that rides along: close, low, a little late, never through the ground. */
import * as THREE from 'three/webgpu';
import type { Ground } from '../../shared/ground.ts';
import { clamp, clamp01, lerp, smoothstep, wrapAngle } from '../../shared/math.ts';
import { type BikeState, RiderMode } from '../../shared/types.ts';
import type { RiderView } from './riderview.ts';

export const CAMERAS = ['chase', 'far', 'helmet'] as const;
export type CameraMode = (typeof CAMERAS)[number];

const v = () => new THREE.Vector3();
const A = v(), B = v(), C = v(), L = v();
const M = new THREE.Matrix4();
const Qr = new THREE.Quaternion();

export class RideCamera {
  mode: CameraMode = 'chase';
  shakeAmount = 1;
  baseFov = 63;
  private yaw = 0;
  private pitch = 0;
  private dist = 4;
  private lift = 0;
  /** true for the one picture after a cut: nothing in it moves on from the one before */
  jumped = false;
  /** 1 … 0: the eyelid that closes over a cut */
  blink = 0;
  /** 0 riding … 1 watching a body on the ground */
  private fall = 0;
  /** was the rider on the ground in the last picture? */
  private lay = false;
  private roll = 0;
  private fov = 63;
  private kick = 0;
  private kickV = 0;
  private rumble = 0;
  private t = 0;
  private fresh = true;
  private inside = false;
  /** looking back in the last picture? */
  private turned = false;
  private readonly focus = v();
  private readonly ground: Ground;
  /** 0..1, for motion blur and speed effects */
  speedFeel = 0;

  constructor(ground: Ground) {
    this.ground = ground;
  }
  /** jump cut: forget all smoothing */
  cut() {
    this.fresh = true;
  }
  /** a landing or a blow, m/s */
  hit(power: number) {
    this.kickV -= Math.min(9, power) * 0.42 * this.shakeAmount;
    this.rumble = Math.min(1, this.rumble + power * 0.05);
  }

  /** `still`: the ride is paused. Everything comes to rest, only the shaking would go on for ever */
  update(cam: THREE.PerspectiveCamera, s: BikeState, view: RiderView, dt: number, back: boolean, still = false) {
    if (!still) this.t += dt;
    const k = Math.min(dt, 0.05);
    const sp = Math.hypot(s.vx, s.vz);
    const down = s.mode === RiderMode.CRASH;
    this.speedFeel += (clamp01((sp - 8) / 24) - this.speedFeel) * (1 - Math.exp(-k * 4));

    if (this.mode === 'helmet' && !down) {
      cam.position.copy(view.eye);
      Qr.setFromAxisAngle(A.set(0, 1, 0), back ? 0 : Math.PI);
      cam.quaternion.copy(view.eyeQ).multiply(Qr);
      // the neck takes out most of the lean
      cam.rotateZ(-clamp(s.roll, -1, 1) * -0.25);
      // a camera on the chin of a helmet looks down at the bar: hands, wheel and trail in one picture
      cam.translateZ(0.11);
      cam.translateY(0.13);
      cam.rotateX(back ? 0 : -0.3);
      this.noise(cam, s, k, 0.6);
      this.setFov(cam, this.baseFov + 18 + 8 * this.speedFeel, k);
      const at = this.focus.distanceToSquared(cam.position);
      this.jumped = !this.inside || at > 36 || back !== this.turned;
      this.turned = back;
      if (this.inside && at > 36) this.blink = 1;
      this.blink = Math.max(0, this.blink - k * 5);
      this.focus.copy(cam.position);
      this.inside = true;
      this.fresh = true;
      return;
    }

    this.inside = false;

    // ---- direction: where the rider is going, not where the bars point
    const travel = sp > 2.5 ? Math.atan2(s.vx, s.vz) : s.yaw;
    const climb = sp > 2.5 ? Math.atan2(s.vy, sp) : s.pitch;
    const far = this.mode === 'far';
    // put back on the trail, or joined a race under way: a clean cut, with a blink over it, instead of flying there
    // (back on the bike after a fall it is always a cut, or the picture would whip over to the trail)
    if (!this.fresh && !down && B.set(s.x, s.y + 1.12, s.z).distanceToSquared(this.focus) > (this.lay ? 1.4 : 36)) {
      this.fresh = true;
      this.blink = 1;
    }
    this.lay = down;
    // a look over the shoulder is a cut as well, there and back
    this.jumped = this.fresh || back !== this.turned;
    this.turned = back;
    this.blink = Math.max(0, this.blink - k * 5);
    // from the rider to the body on the ground, and back again: a swing, never a jolt
    this.fall = this.fresh ? (down ? 1 : 0) : this.fall + ((down ? 1 : 0) - this.fall) * (1 - Math.exp(-k * (down ? 4.5 : 7)));
    const fell = this.fall < 0.003 ? 0 : this.fall;
    B.set(s.x, s.y + 1.12, s.z);
    if (down) {
      view.bodyCentre(A);
      A.y += 0.35;
      B.lerp(A, fell);
    }
    if (this.fresh) {
      this.yaw = travel;
      this.pitch = climb;
      this.focus.copy(B);
      this.dist = far ? 6.4 : 4.1;
      this.fov = this.baseFov;
      this.lift = 0;
      this.kick = this.kickV = this.rumble = 0;
      this.roll = 0;
      this.fresh = false;
    }
    const air = s.mode === RiderMode.AIR;
    this.yaw += wrapAngle(travel - this.yaw) * (1 - Math.exp(-k * (down ? 1.5 : air ? 4.5 : 5.2 + sp * 0.09)));
    this.pitch += (clamp(climb, -0.75, 0.4) - this.pitch) * (1 - Math.exp(-k * (air ? 2.2 : 4.6)));
    // follow the body closely, but let it move about in the frame
    C.copy(B).sub(this.focus);
    this.focus.x += C.x * (1 - Math.exp(-k * 26));
    this.focus.z += C.z * (1 - Math.exp(-k * 26));
    this.focus.y += C.y * (1 - Math.exp(-k * (air ? 13 : 17)));

    // As the lens opens with speed the camera moves in: the rider stays as big in the picture and the ground rushes by right below
    const open = Math.tan((this.baseFov * Math.PI) / 360) / Math.tan((this.fov * Math.PI) / 360);
    const want = (far ? 6.4 : 4.05) * Math.pow(open, 0.8) + 1.6 * fell + (air ? clamp01(s.airTime - 0.4) * 1.1 : 0) + (cam.aspect > 2.05 ? 1.15 : 0);
    this.dist += (want - this.dist) * (1 - Math.exp(-k * 3.2));
    const yaw = this.yaw + (back ? Math.PI : 0);
    const up = (far ? 1.55 : 0.82) + 0.6 * fell + (cam.aspect > 2.05 ? 0.14 : 0);
    const p = (back ? -this.pitch : this.pitch) * 0.82;
    const cp = Math.cos(p);
    A.set(Math.sin(yaw) * cp, Math.sin(p), Math.cos(yaw) * cp); // forward
    cam.position.copy(this.focus).addScaledVector(A, -this.dist);
    cam.position.y += up;
    // ---- stay above the ground, along the whole line to the rider
    let need = 0;
    for (let i = 0; i <= 3; i++) {
      const f = i / 4;
      const x = lerp(cam.position.x, this.focus.x, f);
      const z = lerp(cam.position.z, this.focus.z, f);
      const y = lerp(cam.position.y, this.focus.y, f);
      need = Math.max(need, (this.ground.height(x, z, y + 1) + lerp(0.62, 0.3, f) - y) / (1 - f * 0.8));
    }
    this.lift += (need - this.lift) * (1 - Math.exp(-k * (need > this.lift ? 22 : 3.5)));
    cam.position.y += this.lift;
    // trunks: squeeze round them rather than through
    this.ground.eachSolid(cam.position.x, cam.position.z, (o) => {
      if (o.kind !== 'cyl' || cam.position.y > o.y + o.h) return;
      const dx = cam.position.x - o.x;
      const dz = cam.position.z - o.z;
      const m = o.r + 0.42;
      const d = Math.hypot(dx, dz);
      if (d < m && d > 1e-4) {
        cam.position.x = o.x + (dx / d) * m;
        cam.position.z = o.z + (dz / d) * m;
      }
    });
    L.copy(this.focus).addScaledVector(A, 7);
    L.y += far ? 0.5 : 0.78;
    if (fell) L.lerp(this.focus, fell);
    M.lookAt(cam.position, L, A.set(0, 1, 0));
    cam.quaternion.setFromRotationMatrix(M);
    const roll = down ? 0 : clamp(s.roll, -0.9, 0.9) * 0.13;
    this.roll += (roll - this.roll) * (1 - Math.exp(-k * 5));
    cam.rotateZ(-this.roll);
    this.noise(cam, s, k, 1);
    this.setFov(cam, this.baseFov + 12 * smoothstep(0, 1, this.speedFeel) + (s.boosting ? 6 : 0), k);
  }

  private setFov(cam: THREE.PerspectiveCamera, f: number, k: number) {
    this.fov += (f - this.fov) * (1 - Math.exp(-k * 4.5));
    // tall, narrow split-screen views need a wider lens to see the same trail
    const a = cam.aspect;
    let want = this.fov * (a < 1.2 ? 1.12 : 1);
    // and in very wide ones everything at the sides would lean over: hold the width, not the height
    if (a > 2.05) want = (Math.atan((Math.tan((want * Math.PI) / 360) * 2.05) / a) * 360) / Math.PI;
    if (Math.abs(cam.fov - want) > 0.02) {
      cam.fov = want;
      cam.updateProjectionMatrix();
    }
  }

  private noise(cam: THREE.PerspectiveCamera, s: BikeState, k: number, amt: number) {
    // springy dip after landings, fine chatter from rough ground at speed
    this.kickV += (-this.kick * 260 - this.kickV * 17) * k;
    this.kick += this.kickV * k;
    this.rumble *= Math.exp(-k * 3.6);
    const on = s.onF || s.onR ? 1 : 0.12;
    const chat = (0.0022 + 0.0035 * Math.abs(s.compF - s.compR)) * clamp01(s.speed / 22) * on + 0.012 * this.rumble;
    const a = chat * amt * this.shakeAmount;
    const t = this.t;
    cam.position.y += this.kick * 0.05 * amt;
    cam.rotateX(this.kick * 0.011 * amt + a * (Math.sin(t * 71.3) + Math.sin(t * 113.7 + 1.3)));
    cam.rotateY(a * 0.7 * (Math.sin(t * 63.1 + 2) + Math.sin(t * 97.9)));
    cam.rotateZ(a * 0.6 * Math.sin(t * 83.7 + 4));
  }
}

/** Slow drone flight along the course, for the menus and the start of a race. */
export function attract(cam: THREE.PerspectiveCamera, g: Ground, t: number, speed = 9) {
  const main = g.w.lines[0];
  const s = 30 + ((t * speed) % (main.length - 160));
  const p = g.point(0, s, 2.5 * Math.sin(t * 0.13), { x: 0, y: 0, z: 0, yaw: 0 });
  const q = g.point(0, s + 26, 0, { x: 0, y: 0, z: 0, yaw: 0 });
  const h = 2.6 + 1.3 * Math.sin(t * 0.11 + 1);
  A.set(p.x, Math.max(p.y, g.w.hf.h(p.x, p.z)) + h, p.z);
  if (cam.position.distanceTo(A) > 40) cam.position.copy(A);
  cam.position.lerp(A, 0.06);
  L.set(q.x, q.y + 1.6, q.z);
  M.lookAt(cam.position, L, B.set(0, 1, 0));
  Qr.setFromRotationMatrix(M);
  cam.quaternion.slerp(Qr, 0.05);
  if (Math.abs(cam.fov - 58) > 0.1) {
    cam.fov = 58;
    cam.updateProjectionMatrix();
  }
}
