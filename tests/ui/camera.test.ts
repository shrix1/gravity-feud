import * as THREE from 'three/webgpu';
import { expect, it } from 'vitest';
import { newBikeState } from '../../shared/types.ts';
import { hides } from '../../src/game/race3d.ts';
import { RideCamera } from '../../src/render/camera.ts';

const flat = { height: () => 0, eachSolid: () => {} } as never;
const at = (x: number, z: number) => Object.assign(newBikeState(0), { x, y: 0, z, vz: 12, speed: 12 });

it('looks over the shoulder of whoever rides between the camera and me, and comes down again without a jolt', () => {
  const cam = new THREE.PerspectiveCamera(63, 16 / 9, 0.1, 1000);
  const ride = new RideCamera(flat);
  const me = at(0, 0);
  const rival = at(0.1, -2);
  let last = 0;
  let step = 0;
  const run = (s: number, close: boolean) => {
    for (let i = 0; i < s * 60; i++) {
      ride.crowd = close ? hides(ride.low, me, rival) : 0;
      ride.update(cam, me, {} as never, 1 / 60, false);
      step = Math.max(step, i ? Math.abs(cam.position.y - last) : 0);
      last = cam.position.y;
    }
    return cam.position.y;
  };
  const before = run(2, false);
  step = 0;
  const risen = run(1.5, true);
  expect(risen - before).toBeGreaterThan(0.9);
  // from up there one sees over his helmet to my shoulders, and still the camera stays: it is judged from below
  const over = (y: number) => y + (1.5 - y) * 0.5;
  expect(over(ride.low.y)).toBeLessThan(1.8);
  expect(over(cam.position.y)).toBeGreaterThan(2.2);
  expect(run(3, true)).toBeGreaterThan(before + 1);
  expect(Math.abs(run(6, false) - before)).toBeLessThan(0.05);
  // never more than eight centimetres from one picture to the next
  expect(step).toBeLessThan(0.08);
});

it('nobody beside me, ahead of me or behind the camera counts', () => {
  const p = { x: 0, y: 2, z: -4.1 };
  const me = at(0, 0);
  expect(hides(p, me, at(0, -2))).toBeGreaterThan(0.6);
  for (const [x, z] of [[1.1, -2], [-1.1, -1], [0, 2], [0, -5], [0.3, -0.2]]) expect(hides(p, me, at(x, z))).toBe(0);
});
