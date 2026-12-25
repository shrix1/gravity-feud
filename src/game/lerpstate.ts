import { wrapAngle } from '../../shared/math.ts';
import { type BikeState, RiderMode } from '../../shared/types.ts';

const LIN = ['x', 'y', 'z', 'vx', 'vy', 'vz', 'yawRate', 'steer', 'compF', 'compR', 'wheelF', 'wheelR', 'crank', 'pedal', 'speed', 'slip', 'braking', 'bodyX', 'bodyZ', 'crouch', 'boost', 'balance', 'roll', 'airTime', 'progress', 'lateral'] as const;

/** Picture between two physics steps. Discrete things come from the newer one. */
export function lerpState(a: BikeState, b: BikeState, t: number, o: BikeState): BikeState {
  Object.assign(o, b);
  // a respawn is a cut, not a flight
  if ((a.x - b.x) ** 2 + (a.z - b.z) ** 2 > 9 || (a.mode === RiderMode.CRASH) !== (b.mode === RiderMode.CRASH)) return o;
  for (const k of LIN) o[k] = a[k] + (b[k] - a[k]) * t;
  o.yaw = a.yaw + wrapAngle(b.yaw - a.yaw) * t;
  o.pitch = a.pitch + wrapAngle(b.pitch - a.pitch) * t;
  if (a.trick === b.trick && b.trickT >= a.trickT) o.trickT = a.trickT + (b.trickT - a.trickT) * t;
  if (a.attackT >= 0 && b.attackT >= a.attackT) o.attackT = a.attackT + (b.attackT - a.attackT) * t;
  let d = a.qx * b.qx + a.qy * b.qy + a.qz * b.qz + a.qw * b.qw;
  const s = d < 0 ? -1 : 1;
  d = 0;
  for (const k of ['qx', 'qy', 'qz', 'qw'] as const) {
    o[k] = a[k] * (1 - t) + b[k] * s * t;
    d += o[k] * o[k];
  }
  const l = 1 / Math.sqrt(d || 1);
  o.qx *= l;
  o.qy *= l;
  o.qz *= l;
  o.qw *= l;
  return o;
}
