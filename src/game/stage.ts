/** A mountain, ready to be raced on: everything in the picture except the riders. */
import * as THREE from 'three/webgpu';
import type { GroundMaps } from '../../shared/maps.ts';
import { Ground } from '../../shared/ground.ts';
import { TRACKS } from '../../shared/tracks/index.ts';
import type { Daylight } from '../../shared/types.ts';
import type { World } from '../../shared/world.ts';
import { Airflow } from '../render/air.ts';
import { Foliage } from '../render/foliage.ts';
import type { LodLayers } from '../render/fuse.ts';
import type { Gfx, Level } from '../render/gfx.ts';
import type { Loaders } from '../render/loaders.ts';
import { type BiomeLook, lookOf } from '../render/looks.ts';
import type { Models } from '../render/models.ts';
import { HazardView } from '../render/hazardview.ts';
import { Lamps } from '../render/lamps.ts';
import { Particles } from '../render/particles.ts';
import { dropSigns, Props } from '../render/props.ts';
import { Sky } from '../render/sky.ts';
import { Terrain } from '../render/terrain.ts';
import { Tracks } from '../render/tracks.ts';
import { follow, Storm, uWet } from '../render/weather.ts';
import { loadWorld } from './loadworld.ts';

export class Stage {
  readonly scene = new THREE.Scene();
  readonly world: World;
  readonly maps: GroundMaps;
  readonly ground: Ground;
  readonly sky: Sky;
  readonly terrain: Terrain;
  readonly foliage: Foliage;
  readonly look: BiomeLook;
  props!: Props;
  particles!: Particles;
  hazards!: HazardView;
  tracks!: Tracks;
  storm: Storm | null = null;
  air!: Airflow;
  private dt = 1 / 60;

  static async load(gfx: Gfx, load: Loaders, models: Models, base: string, id: string, level: Level, progress: (p: number, what: string) => void, light: Daylight = 'day'): Promise<Stage> {
    progress(0.02, 'Shaping the mountain');
    const { biome } = TRACKS.find((t) => t.id === id)!;
    const look = lookOf(biome, light);
    // its script goes first; after that the line has nothing else to do while the mountain is being worked out
    const shape = loadWorld(id);
    const files = Promise.all([load.ground(base, biome), Sky.load({ ...look.sky, weather: look.weather, image: base + look.sky.image })]);
    files.catch(() => {});
    models.ahead(biome).catch(() => {});
    const { world, maps } = await shape;
    progress(0.35, 'Packing the dirt');
    const [layers, sky] = await files;
    progress(0.6, 'Planting trees');
    const st = new Stage(gfx, world, maps, look, sky, new Terrain(world, maps, layers, look.ground, look.snow, look.far, look.weather), level);
    try {
      if (look.sky.night) sky.lamps = new Lamps(world);
      st.terrain.addFar(gfx, maps, layers, look.far, sky, level.plants < 0.5 ? 1536 : 2560);
      await models.scatter(world, st.foliage, look);
      st.foliage.finish((x, z) => st.openAt(x, z));
      st.foliage.setLevel(level);
      progress(0.8, 'Hanging the banners');
      st.props = await Props.build(world, st.ground, models, sky, base, look.ranges ?? 0xffffff, look.rangeFade ?? 0);
      st.particles = new Particles(st.ground, sky, world.def.biome, (x, z) => st.canopyAt(x, z), (x, z) => st.openAt(x, z), look.dustLight ?? 1);
      st.hazards = await HazardView.build(world, models, look.dustLight ?? 1);
      st.tracks = new Tracks(st.ground, !!look.snow);
      uWet.value = look.weather?.wet ?? 0;
      st.particles.wet = look.weather?.wet ?? 0;
      if (look.weather?.cover) st.particles.snow(look.weather.cover * 0.95);
      if (look.weather) {
        st.storm = new Storm(look.weather, sky, level.plants < 0.5 ? 0.5 : level.plants < 1 ? 0.75 : 1);
        st.scene.add(st.storm.mesh);
      }
      if (sky.lamps) {
        sky.lamps.finish();
        st.scene.add(sky.lamps.light, sky.lamps.mesh!);
      }
      st.air = new Airflow(0.95 * (look.dustLight ?? 1));
      st.scene.add(st.tracks.mesh, st.tracks.spots, st.air.mesh);
      st.props.group.name = 'props';
      st.particles.group.name = 'particles';
      st.hazards.group.name = 'hazards';
      st.scene.add(st.props.group, st.particles.group, st.hazards.group);
      return st;
    } catch (e) {
      // a file did not arrive: nobody holds this half of a mountain, and it is a big one
      st.dispose();
      throw e;
    }
  }

  private constructor(gfx: Gfx, world: World, maps: GroundMaps, look: BiomeLook, sky: Sky, terrain: Terrain, level: Level) {
    this.world = world;
    this.maps = maps;
    this.look = look;
    this.sky = sky;
    this.terrain = terrain;
    this.ground = new Ground(world);
    this.foliage = new Foliage(gfx);
    this.foliage.weather = look.weather ?? null;
    this.foliage.sunSlope = terrain.sunSlope = Math.tan(((look.sky.elevation ?? 40) * Math.PI) / 180);
    terrain.shadowFar = level.shadowFar;
    terrain.uSun.value.copy(sky.sunDir);
    sky.setLevel(level);
    sky.bake(gfx);
    sky.addTo(this.scene);
    this.scene.add(terrain.group, this.foliage.group);
  }

  /** Everything that depends on who is looking. Right before each view is rendered. */
  aim(cam: THREE.PerspectiveCamera) {
    cam.updateMatrixWorld();
    if (this.storm) follow(cam, this.dt);
    this.terrain.update(cam);
    this.foliage.cull(cam);
    this.sky.lamps?.aim(cam);
  }

  /** once per frame, before the views; returns how loud thunder rolls right now */
  weather(dt: number, calm = false): number {
    this.dt = dt;
    return this.storm?.update(dt, calm) ?? 0;
  }

  /** 0 open … 1 deep forest, at a place */
  canopyAt(x: number, z: number) {
    const w = this.world;
    const i = Math.round(x - w.hf.x0);
    const j = Math.round(z - w.hf.z0);
    return i < 0 || j < 0 || i >= w.nx1 || j >= w.nz1 ? 0 : w.canopy[j * w.nx1 + i] / 255;
  }

  /** How much of the sky a place sees, by the same measure as the ground there (gAo in terrain.ts): less in hollows, between walls and under trees. */
  openAt(x: number, z: number) {
    const h = this.world.hf;
    const i = Math.round((x - h.x0) * 2);
    const j = Math.round((z - h.z0) * 2);
    const open = i < 0 || j < 0 || i >= h.nx || j >= h.nz ? 1 : this.maps.shape[(j * h.nx + i) * 4 + 2] / 255;
    return (0.34 + 0.66 * open) * (1 - 0.66 * this.canopyAt(x, z));
  }

  /**
   * For one picture behind the loading screen: nothing is left out, neither what is far away nor what is hidden, so that its shaders
   * exist before anybody rides up to it. Returns how to undo it.
   */
  everything(): () => void {
    const was: (() => void)[] = [];
    this.scene.traverse((o) => {
      const { visible, frustumCulled } = o;
      const l = o.layers as LodLayers;
      const { mask, main, cast } = l;
      was.push(() => {
        o.visible = visible;
        o.frustumCulled = frustumCulled;
        l.mask = mask;
        if (main === undefined) return;
        l.main = main;
        l.cast = cast;
      });
      o.visible = true;
      o.frustumCulled = false;
      if (main === undefined) l.mask |= 1;
      else {
        l.main = true;
        l.cast = (typeof cast === 'number' ? 0b1110 : true) as never;
      }
    });
    return () => was.forEach((f) => f());
  }

  /** Give everything back that belongs to this mountain alone. Photographs of stones, bark and cloth stay for the next one. */
  dispose() {
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.geometry.dispose();
      for (const q of Array.isArray(m.material) ? m.material : [m.material]) q.dispose();
    });
    this.foliage.dispose();
    this.terrain.dispose();
    this.sky.dispose();
    dropSigns();
    this.scene.environment = null;
    this.scene.clear();
  }
}
