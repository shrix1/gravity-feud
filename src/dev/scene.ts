/** Development page: puts a camera anywhere on a track and renders it, for judging the picture without playing. */
import * as THREE from 'three/webgpu';
import { Ground } from '../../shared/ground.ts';
import { loadWorld } from '../game/loadworld.ts';
import { createGfx, LEVELS, type Quality } from '../render/gfx.ts';
import { Loaders } from '../render/loaders.ts';
import { LOOKS } from '../render/looks.ts';
import { Sky } from '../render/sky.ts';
import { Terrain } from '../render/terrain.ts';
import { View } from '../render/view.ts';

const q = new URLSearchParams(location.search);
const W = window as unknown as { __ready?: boolean; __shoot?: (s: Record<string, number>) => Promise<unknown>; __err?: string[] };
W.__err = [];
if (q.has('fog')) (globalThis as { __fog?: string }).__fog = q.get('fog')!;
if (q.has('skylevel')) (globalThis as { __skyLevel?: number }).__skyLevel = Number(q.get('skylevel'));
const t0 = performance.now();
const lap = (n: string) => console.log(`[time] ${n} ${Math.round(performance.now() - t0)} ms`);
const canvas = document.getElementById('c') as HTMLCanvasElement;
const track = q.get('track') ?? 'blackpine';
const level = LEVELS[(q.get('q') as Quality) ?? 'high'];

const [gfx, { world, maps }] = await Promise.all([createGfx(document.createElement('canvas'), q.has('webgl')), loadWorld(track)]);
lap(`world + renderer (${gfx.webgpu ? 'WebGPU' : 'WebGL2'})`);
const biome = world.def.biome;
const look = LOOKS[biome];
const load = new Loaders(gfx, '/');
const [layers, sky] = await Promise.all([load.ground('/', biome), Sky.load({ ...look.sky, image: `/${look.sky.image}`, ...(q.get('sky') ? { image: `/assets/sky/${q.get('sky')}.webp` } : {}) })]);
sky.setLevel(level);
sky.bake(gfx);
lap('textures');
const scene = new THREE.Scene();
sky.addTo(scene);
const ground = new Ground(world);
const terrain = new Terrain(world, maps, layers, look.ground);
terrain.addFar(maps, layers, look.far);
scene.add(terrain.group);
const view = new View(gfx, canvas);
view.size(innerWidth, innerHeight, level.scale);
view.apply(look.grade);
const place = (s: number, o: Record<string, number>) => {
  const p = ground.point(o.line ?? 0, s, o.off ?? 0, { x: 0, y: 0, z: 0, yaw: 0 });
  const a = ground.point(o.line ?? 0, s + (o.ahead ?? 14), o.off ?? 0, { x: 0, y: 0, z: 0, yaw: 0 });
  view.camera.position.set(p.x, p.y + (o.up ?? 2.1), p.z);
  view.camera.lookAt(a.x + (o.side ?? 0), a.y + (o.aim ?? 0.9), a.z);
  view.camera.updateMatrixWorld();
};
place(30, {});
terrain.update(view.camera);
await view.build(scene, sky, level);
if (view.shafts) view.shafts.density.value = look.shafts;
lap('pipelines');
gfx.renderer.setAnimationLoop(null);
(gfx.renderer as unknown as { frameAutoUpdate: boolean }).frameAutoUpdate = false;
const frame = () => {
  terrain.update(view.camera);
  (gfx.renderer as unknown as { updateFrame(d: number): void }).updateFrame(1 / 60);
  view.render();
};
W.__shoot = async (o) => {
  view.u.shutter.value = o.blur ?? 0;
  place(o.s ?? 30, o);
  const n = o.n ?? 40;
  const t = performance.now();
  for (let i = 0; i < n; i++) {
    frame();
    if (i % 4 === 3) await (gfx.renderer.backend as unknown as { device?: GPUDevice }).device?.queue.onSubmittedWorkDone();
  }
  const ms = (performance.now() - t) / n;
  frame();
  const info = gfx.renderer.info.render;
  return { ms: +ms.toFixed(2), patches: terrain.count, draws: (info as unknown as { drawCalls: number }).drawCalls, tris: info.triangles, png: canvas.toDataURL('image/png') };
};
W.__ready = true;
lap('ready');
