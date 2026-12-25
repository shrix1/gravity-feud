/** Photo mode without a graphics card: where the camera may go, what the settings mean, what the lines on the race report say. */
import * as THREE from 'three/webgpu';
import { expect, test } from 'vitest';
import type { Ground } from '../../shared/ground.ts';
import { setQuat } from '../../shared/bike.ts';
import { type BikeState, newBikeState, RiderMode } from '../../shared/types.ts';
import { fileName, graded, plain, softness } from '../../src/game/photo.ts';
import { defaultControls, InputManager } from '../../src/input/input.ts';
import { fovToLens, lensToFov, PhotoCamera, REACH } from '../../src/render/camera.ts';
import { LENSES } from '../../src/ui/photo.ts';
import { placeLine, speedLine } from '../../src/ui/report.ts';

/** a hillside with waves and one tree */
const hill = (x: number, z: number) => -0.3 * z + Math.sin(x * 0.7) * 0.8 + Math.cos(z * 0.5);
const tree = { kind: 'cyl', x: 2.2, y: hill(2.2, 1), z: 1, r: 0.4, h: 9 };
const ground = { height: hill, eachSolid: (_x: number, _z: number, fn: (s: unknown) => void) => fn(tree) } as unknown as Ground;
const rider = (id: number, x: number, z: number, more: Partial<BikeState> = {}) => {
  const s = Object.assign(newBikeState(id), { x, y: hill(x, z), z, yaw: 0.4 * id, pitch: -0.25, roll: 0.2, mode: RiderMode.RIDE }, more);
  setQuat(s);
  return s;
};
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;

test('the camera flies about freely, but never into the ground, a tree or a rider', () => {
  const field = [rider(0, 0, 0), rider(1, 1.6, 0.8), rider(2, -2, 3, { mode: RiderMode.CRASH })];
  const cam = new THREE.PerspectiveCamera(60, 1.6, 0.1, 100);
  cam.position.set(0, 2, -4);
  const p = new PhotoCamera(ground);
  p.begin(cam, new THREE.Vector3(0, field[0].y + 0.95, 0), 0);
  const at = new THREE.Vector3();
  let near = 99;
  let far = 0;
  for (let i = 0; i < 6000; i++) {
    // long pushes one way and the other, as a thumb does it
    if (i % 40 === 0) seed += 13;
    p.turn(rnd() * 0.3, rnd() * 0.2);
    p.move(rnd() * 0.5, rnd() * 0.4, rnd() * 0.5);
    p.closer(1 + rnd() * 0.12);
    p.tilt = rnd() * 45;
    p.update(cam, field, 1 / 60, i % 7 === 0);
    const o = cam.position;
    expect(o.y).toBeGreaterThan(hill(o.x, o.z) + 0.2);
    if (o.y < tree.y + tree.h) expect(Math.hypot(o.x - tree.x, o.z - tree.z)).toBeGreaterThan(tree.r);
    // wheels, hips and helmet of everybody
    for (const s of field) for (const [up, ahead] of s.mode === RiderMode.CRASH ? [[0.4, 0]] : [[0.4, 0.62], [0.4, -0.62], [1, -0.1], [1.5, 0.1]]) {
      const q = new THREE.Quaternion(s.qx, s.qy, s.qz, s.qw);
      at.set(0, up, ahead);
      if (s.mode !== RiderMode.CRASH) at.applyQuaternion(q);
      near = Math.min(near, at.add(new THREE.Vector3(s.x, s.y, s.z)).distanceTo(o));
    }
    far = Math.max(far, o.length());
    expect(Number.isFinite(cam.quaternion.x + cam.quaternion.w)).toBe(true);
  }
  expect(near).toBeGreaterThan(0.36);
  // the rider can always be found again
  expect(far).toBeLessThan(45);
});
test('it takes over where the other camera stood, and behind his shoulder when that was inside his helmet', () => {
  const s = rider(0, 0, 0);
  const who = new THREE.Vector3(0, s.y + 0.95, 0);
  const cam = new THREE.PerspectiveCamera(63, 1.6, 0.1, 100);
  cam.position.set(0.6, s.y + 2.3, -4);
  const was = cam.position.clone();
  const p = new PhotoCamera(ground);
  p.begin(cam, who, 0);
  p.update(cam, [s], 1 / 60, true);
  expect(cam.position.distanceTo(was)).toBeLessThan(0.05);
  expect(cam.fov).toBeCloseTo(63, 3);
  cam.position.copy(who).y += 0.6;
  p.begin(cam, who, 0);
  p.update(cam, [s], 1 / 60, true);
  expect(cam.position.distanceTo(who)).toBeGreaterThan(2.5);
  // sharp is whoever is in the middle, not somebody at the side
  expect(p.sharpAt(cam, [s, rider(1, 4, -3)])).toBeCloseTo(cam.position.distanceTo(who), 1);
});
test('lenses, light and looks', () => {
  for (const mm of LENSES) expect(fovToLens(lensToFov(mm))).toBeCloseTo(mm, 6);
  expect([LENSES[0], LENSES.at(-1)]).toEqual([12, 120]);
  expect(Math.round(lensToFov(12))).toBe(90);
  const g = { exposure: 1.2, contrast: 1.06, saturation: 1.05, cool: 0x0a1420, warm: 0xfff2dd, vignette: 0.28, grain: 0.028 };
  // untouched is untouched
  expect(graded(g, 'plain', 0)).toEqual(g);
  expect(graded(g, 'plain', 1).exposure).toBeCloseTo(2.4);
  expect(graded(g, 'mono', 0).saturation).toBe(0);
  expect(new Set((['plain', 'film', 'warm', 'cold', 'mono'] as const).map((l) => JSON.stringify(graded(g, l, 0)))).size).toBe(5);
  // off is off, and even a wide lens shows that something happens
  expect(softness(0, 85, 4)).toBe(0);
  expect(softness(1, 14, 4)).toBeGreaterThan(0.004);
  expect(softness(1, 85, 4)).toBeGreaterThan(softness(1, 35, 4) * 2);
  expect(plain().focus).toBe(0);
  expect(fileName('rustback', 12)).toBe('gravity-feud-rustback-12.png');
  expect([REACH.close < 1, REACH.normal, REACH.far > 1]).toEqual([true, 1, true]);
});
test('while a camera flies, sticks and W A S D leave the menu alone', () => {
  const on = new Map<string, (e: unknown) => void>();
  const input = new InputManager(defaultControls(), { addEventListener: (t: string, f: (e: unknown) => void) => on.set(t, f) } as unknown as Window);
  const pad = { id: 'xbox', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ value: 0, pressed: false })) };
  input.source = () => [pad as unknown as Gamepad];
  input.poll(0);
  const key = (code: string) => on.get('keydown')!({ code, repeat: false, target: null, preventDefault() {} });
  const taken = () => input.takeMenu().map((p) => p.key).join();
  input.roam = true;
  for (const c of ['KeyW', 'KeyA', 'KeyE']) key(c);
  pad.axes[0] = 1;
  pad.axes[3] = -1;
  pad.buttons[7].value = 1;
  input.poll(1);
  expect(taken()).toBe('');
  const f = input.fly();
  expect([f.ahead, f.up, f.right > -0.1, f.pitch]).toEqual([1, 2, true, -1]);
  key('ArrowDown');
  key('KeyP');
  pad.buttons[12].value = 1;
  input.poll(1.1);
  expect(taken()).toBe('down,photo,up');
  input.roam = false;
  pad.buttons[12].value = 0;
  input.poll(1.2);
  key('KeyS');
  // the stick is still held over: now it means something again
  expect(taken()).toBe('right,down');
});
test('the lines on the race report', () => {
  // fourth, then second from the third post on
  expect(placeLine([4, 4, 2, 2], 4)).toBe('M0 87.50L500.00 87.50L750.00 37.50L1000 37.50');
  expect(placeLine([1, 1], 8)).toBe('M0 6.25L1000 6.25');
  expect(placeLine([], 8)).toBe('');
  expect(speedLine([0, 10], 10)).toBe('M500.00 100.00L1000.00 8.00');
});
