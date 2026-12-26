/** Development page: a whole race on autopilot, stepped by the test harness. */
import { createGfx, LEVELS, type Quality } from '../render/gfx.ts';
import { Dresser } from '../render/dress.ts';
import { ROSTER } from '../game/roster.ts';
import { Loaders } from '../render/loaders.ts';
import { Models } from '../render/models.ts';
import { splashes } from '../render/lens.ts';
import { stretch } from '../render/motion.ts';
import { View } from '../render/view.ts';
import { Race3D } from '../game/race3d.ts';
import { Stage } from '../game/stage.ts';
import { uWet } from '../render/weather.ts';
import type { CameraMode } from '../render/camera.ts';
import { RiderMode, type RiderLook } from '../../shared/types.ts';

/** motion blur as the game has it unless somebody turns it up: 20 %, of which a race uses 0.85 */
const AS_PLAYED = 0.17;

const q = new URLSearchParams(location.search);
const W = window as unknown as Record<string, unknown>;
const t0 = performance.now();
const lap = (n: string) => console.log(`[time] ${n} ${Math.round(performance.now() - t0)} ms`);
const canvas = document.getElementById('c') as HTMLCanvasElement;
const level = LEVELS[(q.get('q') as Quality) ?? 'high'];
const gfx = await createGfx(document.createElement('canvas'), q.has('webgl'));
const load = new Loaders(gfx, '/');
const models = new Models(load, '/');
const stage = await Stage.load(gfx, load, models, '/', q.get('track') ?? 'blackpine', level, (p, l) => lap(`${Math.round(p * 100)}% ${l}`), (q.get('light') ?? (q.has('evening') ? 'evening' : 'day')) as never);
const bots = Number(q.get('bots') ?? 7);
const looks: RiderLook[] = Array.from({ length: bots + 1 }, (_, i) => ROSTER[(i + Number(q.get('look') ?? 1)) % ROSTER.length]);
await load.sharp();
const sets = await Race3D.sets(models, new Dresser(models, '/'), looks);
const race = new Race3D(stage, { mode: 'race', track: q.get('track') ?? 'blackpine', players: [], bots, difficulty: 2, fighting: true }, looks, ['human', ...Array(bots).fill('bot')], Number(q.get('seed') ?? 1), sets);
race.autopilot(0);
race.cams[0].mode = (q.get('cam') as CameraMode) ?? 'chase';
const view = new View(gfx, canvas);
view.size(innerWidth, innerHeight, level.scale);
view.apply(stage.look.grade);
// grid: they wait for the lights
if (!q.has('grid')) race.sim.startCountdown(1);
race.update(1 / 60);
race.frame([view], 1 / 60);
stage.aim(view.camera);
await view.build(stage.scene, stage.sky, level, stage.look.shafts);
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
/** {a, h, dist, who, fov}: the camera stands beside a rider (a: 0 in front, 1.57 left, 3.14 behind) to look at a posture in the middle of a race */
let beside: Record<string, number> | null = null;
let lee: number | null = null;
const stand = (o: Record<string, number | string>) => {
  lee = o.lee === undefined ? null : Number(o.lee);
  beside = o.a === undefined ? null : (o as Record<string, number>);
};
const plainAt = ({ x, y, z }: { x: number; y: number; z: number }) => ({ x, y, z });
const lookOn = (o: Record<string, number>) => {
  const i = o.who ?? 0;
  // after a fall it stays with the bike
  const s = race.shown[i].mode === RiderMode.CRASH ? { ...race.shown[i], ...plainAt(race.riders[i].bikeRoot.position) } : race.shown[i];
  const c = view.camera;
  const a = s.yaw + o.a;
  const far = o.dist ?? 3.4;
  c.fov = o.fov ?? 42;
  c.updateProjectionMatrix();
  c.position.set(s.x + Math.sin(a) * far, s.y + (o.h ?? 1.3), s.z + Math.cos(a) * far);
  c.position.y = Math.max(c.position.y, stage.ground.height(c.position.x, c.position.z, s.y + 3) + 0.4);
  c.lookAt(s.x, s.y + (o.th ?? 0.85), s.z);
  race.riders.forEach((r, i) => r.setLod(i === (o.who ?? 0) ? 0 : 1));
  view.u.shutter.value = 0;
};
const frame = (dt: number) => {
  for (const e of race.update(dt)) {
    stage.particles.event(e, race.shown);
    if ('id' in e && e.id === 0) {
      if (e.t === 'land') race.cams[0].hit(e.impact);
      if (e.t === 'crash' || (e.t === 'hit' && !e.down)) race.cams[0].hit(7);
    }
  }
  stage.particles.update(dt, race.shown);
  // {lee: 0..1}: as if somebody rode in front
  if (lee !== null) race.shown[0].lee = lee;
  stage.air.update(dt, race.shown, [0]);
  stage.weather(dt);
  stage.tracks.update(dt, race.shown);
  race.frame([view], dt);
  if (beside) lookOn(beside);
  stage.foliage.tick(race.time);
  stage.props.update(race.time, race.sim.pickupT);
  stage.hazards.update(race.sim.hazards, race.sim.smashed, race.sim.time, [view.camera.position]);
  const own = race.cams[0].mode === 'helmet';
  race.clearView(view.camera, own || beside ? -1 : 0, own ? 0 : -1);
  view.u.fade.value = Math.min(0.94, race.cams[0].blink * 1.3);
  view.lens.update(dt, splashes(race.shown[0], race.shown, uWet.value, stage.canopyAt(view.camera.position.x, view.camera.position.z)), view.camera.aspect);
  const open = view.u.shutter.value;
  view.u.shutter.value = race.cuts[0] || beside ? 0 : open * stretch(dt);
  stage.aim(view.camera);
  R.updateFrame(dt);
  view.render();
  view.u.shutter.value = open;
};
W.race = race;
W.view = view;
if (q.get('hide') === 'plants') stage.foliage.group.visible = false;
if (q.get('hide') === 'ground') stage.terrain.group.visible = false;
if (q.get('hide') === 'weather' && stage.storm) stage.storm.mesh.visible = false;
/** {t: race seconds, n: frames to render, blur, cam, stats, slow, hz: pictures a second; a, h, dist, who: see `beside`} */
W.__shoot = async (o: Record<string, number | string>) => {
  stand(o);
  if (o.cam) race.cams[0].mode = o.cam as CameraMode;
  view.u.shutter.value = Number(o.blur ?? AS_PLAYED);
  const until = Number(o.t ?? 10);
  // physics only up to just before the moment, then real frames so that history, shadows and cloth settle
  while (race.sim.time < until - 0.7 && race.sim.phase !== 'over') race.update(1 / 30);
  race.cams[0].cut();
  const n = Number(o.n ?? 42);
  const t = performance.now();
  for (let i = 0; i < n; i++) {
    frame(1 / Number(o.hz ?? 60));
    if (i % 3 === 2) await R.backend.device?.queue.onSubmittedWorkDone();
  }
  await R.backend.device?.queue.onSubmittedWorkDone();
  const ms = (performance.now() - t) / n;
  const info = { drawCalls: R.info.render.drawCalls, triangles: R.info.render.triangles };
  const stats = o.stats ? await stage.foliage.stats() : undefined;
  frame(1 / Number(o.hz ?? 60));
  const s = race.shown[0];
  return { ms: +ms.toFixed(2), ...info, kmh: Math.round(s.speed * 3.6), at: Math.round(s.progress), mode: s.mode, place: race.sim.place(0), stats, png: canvas.toDataURL('image/png') };
};
/** A film strip: from second t, one picture every `every` frames. */
W.__strip = async (o: Record<string, number>) => {
  stand(o);
  view.u.shutter.value = o.blur ?? AS_PLAYED;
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
    const p = stage.ground.point(o.line ?? 0, s, d, { x: 0, y: 0, z: 0, yaw: 0 });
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
    stage.weather(1 / 60);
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
  Object.assign(s, { x: p.x, y: p.y + (air ? 2.2 : -0.05), z: p.z, yaw: p.yaw, pitch: o.pitch ?? 0, roll: o.roll ?? 0, vx: 0, vy: 0, vz: 12, mode: air ? 1 : 0, trick: o.trick ?? 0, trickT: o.t ?? 1, airTime: air ? 1 : 0, attackT: o.attack ?? -1, attackSide: o.side ?? 0, weapon: o.weapon ?? 0, crouch: o.crouch ?? 0.35, steer: o.steer ?? 0, crank: o.crank ?? 0, pedal: o.pedal ?? 0, compF: air ? 0 : 0.3, compR: air ? 0 : 0.3, speed: 12, balance: 1, bodyX: o.bodyX ?? 0, bodyZ: o.bodyZ ?? 0 });
  // anything else the state knows, by its own name
  for (const k in o) if (k !== 't' && k !== 'trick' && k in s) (s as unknown as Record<string, number | boolean>)[k] = typeof (s as unknown as Record<string, unknown>)[k] === 'boolean' ? !!o[k] : o[k];
  if (o.slope) {
    // on the ground as it is there
    const { placeRider, newRider } = await import('../../shared/bike.ts');
    const r = newRider(0, stage.ground);
    placeRider(r, stage.ground, p.x, p.z, p.yaw);
    Object.assign(s, { y: r.s.y, pitch: r.s.pitch });
  }
  const { setQuat } = await import('../../shared/bike.ts');
  setQuat(s);
  race.riders.forEach((r, i) => (r.group.visible = i === 0 || (!!o.foe && i === 1)));
  // foe: somebody else so many metres to the left; since: seconds since the blow reached him
  const pal = race.riders[1];
  const q1 = race.shown[1];
  const beat = (n: number) => {
    if (o.crank !== undefined) (v as unknown as { turn: number }).turn = o.crank;
    if (o.foe) {
      Object.assign(q1, s, { id: 1, attackT: -1, attackSide: 0, x: s.x + Math.cos(s.yaw) * o.foe, z: s.z - Math.sin(s.yaw) * o.foe });
      (race as unknown as { aim(i: number, b: boolean): void }).aim(0, false);
      if (n === 0) pal.hit(Math.sign(o.foe), s.weapon);
      pal.update(q1, 1 / 60);
    }
    v.update(s, 1 / 60);
  };
  // forget the swing of the picture before
  v.update({ ...s, attackT: -1 }, 0);
  for (let i = 0; i < 60; i++) beat(60 + 14 - i - Math.round((o.since ?? 9) * 60));
  const a = o.view ?? 2.5;
  const c = view.camera;
  c.fov = o.fov ?? 40;
  c.updateProjectionMatrix();
  c.position.set(s.x + Math.sin(p.yaw + a) * 3.6, s.y + (o.h ?? 1.5), s.z + Math.cos(p.yaw + a) * 3.6);
  c.lookAt(s.x, s.y + 0.95, s.z);
  v.setLod(o.lod ?? 0);
  if (o.foe) pal.setLod(0);
  view.u.shutter.value = 0;
  for (let i = 0; i < 14; i++) {
    beat(14 - i - Math.round((o.since ?? 9) * 60));
    stage.aim(c);
    R.updateFrame(1 / 60);
    view.render();
    if (i % 3 === 2) await R.backend.device?.queue.onSubmittedWorkDone();
  }
  return { png: canvas.toDataURL('image/png') };
};
W.__ready = true;
lap('ready');
/** What does each step of a frame cost on the graphics card? Average milliseconds per pass name over some frames. */
W.__gpu = async (o: Record<string, number>) => {
  const until = Number(o.t ?? 10);
  while (race.sim.time < until - 0.7 && race.sim.phase !== 'over') race.update(1 / 30);
  if (!o.hold) race.cams[0].cut();
  view.u.shutter.value = 0.5;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const dev = R.backend.device as any;
  if (!dev.features.has('timestamp-query')) return { error: 'no timers' };
  for (let i = 0; i < (o.hold ? 6 : 40); i++) {
    frame(o.hold ? 0 : 1 / 60);
    if (i % 3 === 2) await dev.queue.onSubmittedWorkDone();
  }
  // leave something out to see what it costs
  const kids = stage.scene.children;
  if (o.list) return { kids: kids.map((k, i) => `${i}:${k.name || k.type}`).join(' ') } as never;
  const was = kids.map((k) => k.visible);
  if (o.hide !== undefined && o.hide >= 0) kids[o.hide].visible = false;
  const N = 4096;
  const set = dev.createQuerySet({ type: 'timestamp', count: N });
  const a = dev.createBuffer({ size: N * 8, usage: 0x0200 | 0x0004 });
  const b = dev.createBuffer({ size: N * 8, usage: 0x0008 | 0x0001 });
  const names: string[] = [];
  const stack: string[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const r = R as any;
  const render = r.render;
  const encoder = dev.createCommandEncoder;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  r.render = function (s: any, c: any) {
    stack.push(s.isQuadMesh ? `fx ${s.name || s.material?.name || 'quad'}` : c.isOrthographicCamera || c.isArrayCamera ? 'shadows' : 'scene');
    try {
      return render.call(this, s, c);
    } finally {
      stack.pop();
    }
  };
  dev.createCommandEncoder = function (d: unknown) {
    const e = encoder.call(this, d);
    const begin = e.beginRenderPass;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    e.beginRenderPass = function (q: any) {
      const i = names.length * 2;
      if (i + 2 > N) return begin.call(this, q);
      names.push(stack[stack.length - 1] ?? '?');
      return begin.call(this, { label: q.label, colorAttachments: q.colorAttachments, depthStencilAttachment: q.depthStencilAttachment, occlusionQuerySet: q.occlusionQuerySet, maxDrawCount: q.maxDrawCount, timestampWrites: { querySet: set, beginningOfPassWriteIndex: i, endOfPassWriteIndex: i + 1 } });
    };
    return e;
  };
  const F = Number(o.n ?? 30);
  const marks: number[] = [];
  for (let i = 0; i < F; i++) {
    marks.push(names.length);
    frame(o.hold ? 0 : 1 / 60);
    // one frame at a time, or their passes would overlap on the card
    await dev.queue.onSubmittedWorkDone();
  }
  r.render = render;
  dev.createCommandEncoder = encoder;
  kids.forEach((k, i) => (k.visible = was[i]));
  const e = dev.createCommandEncoder();
  e.resolveQuerySet(set, 0, names.length * 2, a, 0);
  e.copyBufferToBuffer(a, 0, b, 0, N * 8);
  dev.queue.submit([e.finish()]);
  await b.mapAsync(1);
  const t = new BigUint64Array(b.getMappedRange());
  const sum = new Map<string, number>();
  let all = 0;
  marks.push(names.length);
  for (let f = 0; f < F; f++) {
    // tile-based cards do the geometry of all passes early on: what a pass costs is the time from the end of the one before
    const list: { name: string; from: number; to: number }[] = [];
    const zero = t[marks[f] * 2 + 1];
    for (let i = marks[f]; i < marks[f + 1]; i++) if (t[i * 2 + 1] > 0n) list.push({ name: names[i], from: t[i * 2] > 0n ? Number(t[i * 2] - zero) / 1e6 : -1e9, to: Number(t[i * 2 + 1] - zero) / 1e6 });
    list.sort((x, y) => x.to - y.to);
    let last = Math.min(...list.filter((q) => q.from > -1e8).map((q) => q.from));
    const start = last;
    for (const q of list) {
      sum.set(q.name, (sum.get(q.name) ?? 0) + (q.to - Math.max(last, q.from)) / F);
      last = Math.max(last, q.to);
    }
    all += (last - start) / F;
  }
  b.unmap();
  return { total: +all.toFixed(2), passes: Object.fromEntries([...sum].sort((x, y) => y[1] - x[1]).map(([k, v]) => [k, +v.toFixed(2)])) };
};
/** One take for a film, as JPEGs: {mode: 0 chase, 1 television, 2 the film before a race, 3 helmet; t, seconds, fps, skip} */
let take = { left: 0, mode: 0, t: 0 };
W.__film = async (o: Record<string, number>) => {
  if (o.start) {
    const mode = o.mode ?? 0;
    if (mode !== 2) while (race.sim.time < o.t - 0.8 && race.sim.phase !== 'over') race.update(1 / 30);
    race.cams[0].mode = mode === 3 ? 'helmet' : 'chase';
    race.cams[0].cut();
    race.shot.until = 0;
    race.shot.kind = o.kind !== undefined ? o.kind - 1 : -1;
    view.u.shutter.value = o.blur ?? AS_PLAYED;
    take = { left: 48, mode, t: o.t };
  }
  const out: string[] = [];
  for (let i = 0; i < (o.frames ?? 60) + (o.start ? take.left : 0); i++) {
    const dt = 1 / 60;
    const warm = !!o.start && i < take.left;
    if (take.mode === 1 || take.mode === 2) {
      for (const e of race.update(take.mode === 2 ? 0 : dt)) stage.particles.event(e, race.shown);
      stage.particles.update(dt, race.shown);
      stage.weather(dt);
      stage.tracks.update(dt, race.shown);
      if (take.mode === 1) {
        race.television(view, race.time, dt, () => race.frame([view], dt), 0, true);
        if (o.hold) race.shot.until = race.time + 9;
      } else {
        race.opening([view], take.t);
        if (!warm) take.t += dt;
      }
      stage.foliage.tick(race.time);
      stage.props.update(race.time + (take.mode === 2 ? take.t : 0), race.sim.pickupT);
      stage.hazards.update(race.sim.hazards, race.sim.smashed, race.sim.time, [view.camera.position]);
      stage.aim(view.camera);
      R.updateFrame(dt);
      view.render();
    } else frame(dt);
    if (!warm) out.push(canvas.toDataURL('image/jpeg', 0.93));
    if (i % 2 === 1) await R.backend.device?.queue.onSubmittedWorkDone();
  }
  return out;
};
/**
 * Rides on and compares every picture with its two neighbours: whatever is there for one frame only, or jumps, stands out. Returns the
 * worst moments with pictures: {t, seconds, max}
 */
W.__pops = async (o: Record<string, number>) => {
  const BW = 24;
  const BH = 15;
  const w = BW * 10;
  const h = BH * 10;
  const small = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })!;
  const ring = [0, 1, 2].map(() => new OffscreenCanvas(720, 450));
  if (o.t > race.sim.time + 1) {
    while (race.sim.time < o.t - 0.8 && race.sim.phase !== 'over') race.update(1 / 30);
    race.cams[0].cut();
  }
  view.u.shutter.value = 0.35;
  for (let i = 0; i < 40; i++) frame(1 / 60);
  await R.backend.device?.queue.onSubmittedWorkDone();
  const lum: Float32Array[] = [];
  const usual = new Float32Array(BW * BH).fill(0.012);
  const found: { t: number; at: number; x: number; y: number; how: number; size: number; pics: string[] }[] = [];
  let quiet = 0;
  const N = Math.round((o.seconds ?? 10) * 60);
  for (let n = 0; n < N && race.sim.phase !== 'over'; n++) {
    frame(1 / 60);
    ring[n % 3].getContext('2d')!.drawImage(canvas, 0, 0, 720, 450);
    small.drawImage(canvas, 0, 0, w, h);
    const d = small.getImageData(0, 0, w, h).data;
    const l = new Float32Array(w * h);
    for (let i = 0; i < l.length; i++) l[i] = (d[i * 4] * 0.3 + d[i * 4 + 1] * 0.59 + d[i * 4 + 2] * 0.11) / 255;
    lum.push(l);
    if (lum.length > 3) lum.shift();
    if (n % 6 === 5) await R.backend.device?.queue.onSubmittedWorkDone();
    if (lum.length < 3) continue;
    const [a, b, c] = lum;
    let worst = 0;
    let at = 0;
    let many = 0;
    for (let k = 0; k < BW * BH; k++) {
      let s = 0;
      const x0 = (k % BW) * 10;
      const y0 = ((k / BW) | 0) * 10;
      for (let y = y0; y < y0 + 10; y++) for (let x = x0; x < x0 + 10; x++) {
        const i = y * w + x;
        // out of line with both neighbours, in the same direction
        const p = b[i] - a[i];
        const q = b[i] - c[i];
        if (p * q > 0) s += Math.min(Math.abs(p), Math.abs(q));
      }
      s /= 100;
      const r = s / (usual[k] + 0.012);
      if (s > 0.045 && r > 3) many++;
      if (s > 0.045 && r > worst) {
        worst = r;
        at = k;
      }
      usual[k] += (Math.min(s, usual[k] * 3 + 0.004) - usual[k]) * 0.06;
    }
    // riders passing close by the lens are allowed to do that
    if (n > 30 && worst > 3 && n > quiet) {
      quiet = n + 12;
      found.push({ t: +race.sim.time.toFixed(2), at: Math.round(race.shown[0].progress), x: at % BW, y: (at / BW) | 0, how: +worst.toFixed(1), size: many, pics: await Promise.all([n - 2, n - 1, n].map(async (q) => {
        const f = await ring[((q % 3) + 3) % 3].convertToBlob({ type: 'image/jpeg', quality: 0.85 });
        const u = new Uint8Array(await f.arrayBuffer());
        let s = '';
        for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192));
        return btoa(s);
      })) });
    }
  }
  found.sort((x, y) => y.how * Math.sqrt(y.size) - x.how * Math.sqrt(x.size));
  return { until: race.sim.time, frames: N, count: found.length, found: found.slice(0, o.max ?? 8) };
};
W.__cam = () => view.camera;
W.__step = frame;
