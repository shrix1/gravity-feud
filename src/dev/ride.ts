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
const stage = await Stage.load(gfx, load, models, '/', q.get('track') ?? 'blackpine', level, (p, l) => lap(`${Math.round(p * 100)}% ${l}`));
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
  race.frame([view], dt);
  stage.foliage.tick(race.time);
  stage.props.update(race.time, race.sim.pickupT);
  stage.hazards.update(race.sim.hazards, race.sim.smashed, race.sim.time);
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
W.__ready = true;
lap('ready');
