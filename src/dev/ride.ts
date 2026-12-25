/** Development page: a whole race on autopilot, stepped by the test harness. */
import { createGfx, LEVELS, type Quality } from '../render/gfx.ts';
import { Dresser } from '../render/dress.ts';
import { ROSTER } from '../game/roster.ts';
import { Loaders } from '../render/loaders.ts';
import { Models } from '../render/models.ts';
import { View } from '../render/view.ts';
import { Race3D } from '../game/race3d.ts';
import { Stage } from '../game/stage.ts';
import type { CameraMode } from '../render/camera.ts';
import type { RiderLook } from '../../shared/types.ts';

const q = new URLSearchParams(location.search);
const W = window as unknown as Record<string, unknown>;
const t0 = performance.now();
const lap = (n: string) => console.log(`[time] ${n} ${Math.round(performance.now() - t0)} ms`);
const canvas = document.getElementById('c') as HTMLCanvasElement;
const level = LEVELS[(q.get('q') as Quality) ?? 'high'];
const gfx = await createGfx(document.createElement('canvas'), q.has('webgl'));
const load = new Loaders(gfx, '/');
const models = new Models(load, '/');
const stage = await Stage.load(gfx, load, models, '/', q.get('track') ?? 'blackpine', level, (p, l) => lap(`${Math.round(p * 100)}% ${l}`), q.has('evening'));
const bots = Number(q.get('bots') ?? 7);
const looks: RiderLook[] = Array.from({ length: bots + 1 }, (_, i) => ROSTER[(i + Number(q.get('look') ?? 1)) % ROSTER.length]);
const sets = await Race3D.sets(models, new Dresser(models, '/'), looks);
const race = new Race3D(stage, { mode: 'race', track: q.get('track') ?? 'blackpine', players: [], bots, difficulty: 2, fighting: true }, looks, ['human', ...Array(bots).fill('bot')], Number(q.get('seed') ?? 1), sets);
race.autopilot(0);
race.cams[0].mode = (q.get('cam') as CameraMode) ?? 'chase';
const view = new View(gfx, canvas);
view.size(innerWidth, innerHeight, level.scale);
view.apply(stage.look.grade);
race.sim.startCountdown(1);
race.update(1 / 60);
race.frame([view], 1 / 60);
stage.aim(view.camera);
await view.build(stage.scene, stage.sky, level);
if (view.shafts) view.shafts.density.value = stage.look.shafts;
// try out a look: grade=exposure,contrast,saturation
if (q.get('grade')) {
  const [e, c, s] = q.get('grade')!.split(',').map(Number);
  Object.assign(view.u.exposure, { value: e });
  Object.assign(view.u.contrast, { value: c });
  Object.assign(view.u.saturation, { value: s });
}
const R = gfx.renderer as unknown as { frameAutoUpdate: boolean; updateFrame(d: number): void; backend: { device?: GPUDevice }; info: { render: { drawCalls: number; triangles: number } } };
gfx.renderer.setAnimationLoop(null);
R.frameAutoUpdate = false;
const frame = (dt: number) => {
  for (const e of race.update(dt)) {
    stage.particles.event(e, race.shown);
    if ('id' in e && e.id === 0) {
      if (e.t === 'land') race.cams[0].hit(e.impact);
      if (e.t === 'crash' || (e.t === 'hit' && !e.down)) race.cams[0].hit(7);
    }
  }
  stage.particles.update(dt, race.shown);
  stage.tracks.update(dt, race.shown);
  race.frame([view], dt);
  stage.foliage.tick(race.time);
  stage.props.update(race.time, race.sim.pickupT);
  stage.hazards.update(race.sim.hazards, race.sim.smashed, race.sim.time, [view.camera.position]);
  stage.aim(view.camera);
  R.updateFrame(dt);
  view.render();
};
W.race = race;
/** {t: race seconds, n: frames to render, blur, cam, stats, slow} */
W.__shoot = async (o: Record<string, number | string>) => {
  if (o.cam) race.cams[0].mode = o.cam as CameraMode;
  view.u.shutter.value = Number(o.blur ?? 0.5);
  const until = Number(o.t ?? 10);
  // physics only up to just before the moment, then real frames so that history, shadows and cloth settle
  while (race.sim.time < until - 0.7 && race.sim.phase !== 'over') race.update(1 / 30);
  race.cams[0].cut();
  const n = Number(o.n ?? 42);
  const t = performance.now();
  for (let i = 0; i < n; i++) {
    frame(1 / 60);
    if (i % 3 === 2) await R.backend.device?.queue.onSubmittedWorkDone();
  }
  await R.backend.device?.queue.onSubmittedWorkDone();
  const ms = (performance.now() - t) / n;
  const info = { drawCalls: R.info.render.drawCalls, triangles: R.info.render.triangles };
  const stats = o.stats ? await stage.foliage.stats() : undefined;
  frame(1 / 60);
  const s = race.shown[0];
  return { ms: +ms.toFixed(2), ...info, kmh: Math.round(s.speed * 3.6), at: Math.round(s.progress), mode: s.mode, place: race.sim.place(0), stats, png: canvas.toDataURL('image/png') };
};
/** A film strip: from second t, one picture every `every` frames. */
W.__strip = async (o: Record<string, number>) => {
  view.u.shutter.value = o.blur ?? 0.6;
  while (race.sim.time < o.t - 0.7) race.update(1 / 30);
  race.cams[0].cut();
  for (let i = 0; i < 42; i++) {
    frame(1 / 60);
    if (i % 3 === 2) await R.backend.device?.queue.onSubmittedWorkDone();
  }
  const out: string[] = [];
  for (let k = 0; k < (o.count ?? 12); k++) {
    for (let i = 0; i < (o.every ?? 9); i++) {
      frame(1 / 60);
      if (i % 3 === 2) await R.backend.device?.queue.onSubmittedWorkDone();
    }
    out.push(canvas.toDataURL('image/jpeg', 0.9));
  }
  return { strip: out };
};
/** Look at any place: camera s metres down the course, d to the left, h above the ground; target ts, td, th. `t` rides on first. */
W.__view = async (o: Record<string, number>) => {
  while (o.t && race.sim.time < o.t) race.update(1 / 30);
  const at = (s: number, d: number, h: number) => {
    const p = stage.ground.point(0, s, d, { x: 0, y: 0, z: 0, yaw: 0 });
    return [p.x, p.y + h, p.z] as const;
  };
  const c = view.camera;
  view.u.shutter.value = 0;
  // somebody has just come in third
  if (o.confetti) stage.particles.event({ t: 'finish', id: 0, place: 3, time: 100 } as never, race.shown);
  for (let i = 0; i < (o.n ?? 26); i++) {
    race.update(1 / 60);
    c.fov = o.fov ?? 55;
    c.updateProjectionMatrix();
    c.position.set(...at(o.s, o.d ?? 0, o.h ?? 2));
    c.lookAt(...at(o.ts ?? o.s + 20, o.td ?? 0, o.th ?? 1));
    stage.particles.update(1 / 60, race.shown);
    stage.hazards.update(race.sim.hazards, race.sim.smashed, race.sim.time, [c.position]);
    stage.aim(c);
    R.updateFrame(1 / 60);
    view.render();
    if (i % 3 === 2) await R.backend.device?.queue.onSubmittedWorkDone();
  }
  return { png: canvas.toDataURL('image/png') };
};
/** Freeze one rider in a pose and look at it: {trick, t, attack, side, weapon, crouch, steer, roll, view} */
W.__pose = async (o: Record<string, number>) => {
  const s = race.shown[0];
  const v = race.riders[0];
  const p = stage.ground.point(0, 60, 0, { x: 0, y: 0, z: 0, yaw: 0 });
  const air = o.air ?? (o.trick ? 1 : 0);
  Object.assign(s, { x: p.x, y: p.y + (air ? 2.2 : -0.05), z: p.z, yaw: p.yaw, pitch: o.pitch ?? 0, roll: o.roll ?? 0, vx: 0, vy: 0, vz: 12, mode: air ? 1 : 0, trick: o.trick ?? 0, trickT: o.t ?? 1, attackT: o.attack ?? -1, attackSide: o.side ?? 0, weapon: o.weapon ?? 0, crouch: o.crouch ?? 0.35, steer: o.steer ?? 0, crank: o.crank ?? 0, pedal: o.pedal ?? 0, compF: air ? 0 : 0.3, compR: air ? 0 : 0.3, speed: 12, balance: 1, bodyX: o.bodyX ?? 0, bodyZ: o.bodyZ ?? 0 });
  const { setQuat } = await import('../../shared/bike.ts');
  setQuat(s);
  race.riders.forEach((r, i) => (r.group.visible = i === 0));
  for (let i = 0; i < 60; i++) v.update(s, 1 / 60);
  const a = o.view ?? 2.5;
  const c = view.camera;
  c.fov = 40;
  c.updateProjectionMatrix();
  c.position.set(s.x + Math.sin(p.yaw + a) * 3.6, s.y + (o.h ?? 1.5), s.z + Math.cos(p.yaw + a) * 3.6);
  c.lookAt(s.x, s.y + 0.95, s.z);
  v.setLod(o.lod ?? 0);
  view.u.shutter.value = 0;
  for (let i = 0; i < 14; i++) {
    v.update(s, 1 / 60);
    stage.aim(c);
    R.updateFrame(1 / 60);
    view.render();
    if (i % 3 === 2) await R.backend.device?.queue.onSubmittedWorkDone();
  }
  return { png: canvas.toDataURL('image/png') };
};
W.__ready = true;
lap('ready');
