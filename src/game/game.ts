/** The whole game: menus on top, one mountain underneath, races on the mountain. Implements what the menus need (GameApi). */
import * as THREE from 'three/webgpu';
import { cupSky, type Daylight, type BikeState, emptyInput, newBikeState, type DeviceId, type GameEvent, type LocalPlayer, MAX_RIDERS, type RaceConfig, type RaceResult, RiderMode, type RiderLook, skyOf, Weapon } from '../../shared/types.ts';
import { clamp } from '../../shared/math.ts';
import { GameAudio, type Ear } from '../audio/audio.ts';
import { InputManager, type PlayerExtras } from '../input/input.ts';
import { NetClient, type RaceStart } from '../net/client.ts';
import { DOOR, get, remember } from '../net/route.ts';
import { attract, CAMERAS, REACH } from '../render/camera.ts';
import { createGfx, type Gfx, type Level, LEVELS, type Quality } from '../render/gfx.ts';
import { setQuat } from '../../shared/bike.ts';
import { FLOW } from '../../shared/flow.ts';
import { gustPush } from '../../shared/hazards.ts';
import { LAST_CALL } from '../../shared/race.ts';
import { Dresser, type Kit, kitOf } from '../render/dress.ts';
import { Loaders } from '../render/loaders.ts';
import { Models } from '../render/models.ts';
import { splashes } from '../render/lens.ts';
import { stretch } from '../render/motion.ts';
import { RiderView } from '../render/riderview.ts';
import { View } from '../render/view.ts';
import { uWet } from '../render/weather.ts';
import { type BoardEntry, type BoardSubmit, toBase64 } from '../../shared/protocol.ts';
import { markOf, TRACKS } from '../../shared/tracks/index.ts';
import type { BoardRow, CreateUi, CupState, GameApi, HudFrame, PhotoApi, Profile, RaceReport, Settings, TrackInfo, UiApi } from '../ui/api.ts';
import { CHALLENGES, news, wording, type Challenge } from './challenges.ts';
import { Coach } from './coach.ts';
import { outdated, renew, renewed } from './fresh.ts';
import { Present } from '../net/present.ts';
import { download, fileName, Photo, signed } from './photo.ts';
import { Replay } from './replay.ts';
import { Ghost, loadGhost, packRun, Recorder, type Run, saveGhost, unpackRun } from './ghost.ts';
import { Race3D } from './race3d.ts';
import { type Facts, RaceLog, sectors } from './racelog.ts';
import { ROSTER } from './roster.ts';
import { Stage } from './stage.ts';
import { loadSave, writeSave } from './store.ts';
import { trackInfos } from './trackinfo.ts';

const P = new THREE.Vector3();
const NOBODY: number[] = [];
const CUP_POINTS = [15, 12, 10, 8, 6, 4, 2, 1];
type Rect = { x: number; y: number; w: number; h: number };
const LAYOUT: Rect[][] = [
  [{ x: 0, y: 0, w: 1, h: 1 }],
  [{ x: 0, y: 0, w: 1, h: 0.5 }, { x: 0, y: 0.5, w: 1, h: 0.5 }],
  [{ x: 0, y: 0, w: 1, h: 0.5 }, { x: 0, y: 0.5, w: 0.5, h: 0.5 }, { x: 0.5, y: 0.5, w: 0.5, h: 0.5 }],
  [{ x: 0, y: 0, w: 0.5, h: 0.5 }, { x: 0.5, y: 0, w: 0.5, h: 0.5 }, { x: 0, y: 0.5, w: 0.5, h: 0.5 }, { x: 0.5, y: 0.5, w: 0.5, h: 0.5 }],
];

export class Game implements GameApi {
  readonly input: InputManager;
  readonly net: NetClient;
  readonly audio = new GameAudio();
  tracks: TrackInfo[];
  private readonly saved = loadSave();
  private gfx!: Gfx;
  private load!: Loaders;
  private models!: Models;
  private dresser!: Dresser;
  private ui!: UiApi;
  private stage: Stage | null = null;
  private stageId = '';
  race: Race3D | null = null;
  private views: View[] = [];
  private built = 0;
  private rects: Rect[] = LAYOUT[0];
  private level: Level = LEVELS.high;
  private quality: Quality = 'high';
  private scale = 1;
  private phase: 'boot' | 'menu' | 'loading' | 'race' | 'results' = 'boot';
  private paused = false;
  private cfg: RaceConfig | null = null;
  private raceNet: RaceStart | null = null;
  private last = 0;
  private time = 0;
  private slowT = 0;
  private lastDt = 0;
  private coaches: Coach[] = [];
  private readonly guests: Record<string, number>[] = [];
  private present = new Present();
  private beats: number[] = [];
  private overT = 0;
  private resultsShown = false;
  private showing: RiderLook | null = null;
  private showBike = false;
  private showcase: Race3D | null = null;
  private readonly host: HTMLElement;
  private readonly base: string;
  private extras: PlayerExtras[] = [];
  private pauseWas = false;
  private busy: Promise<void> = Promise.resolve();
  // frame pacing
  private frames: number[] = [];
  private tuneT = 0;
  fps = 60;
  /** what a picture costs the graphics card and the script, ms; gpuMs stays 0 where the browser does not tell */
  gpuMs = 0;
  cpuMs = 0;
  private slow = 0;
  /** seconds per picture before any sharpness was given up; 0 = nothing given up */
  private sharpMid = 0;
  /** giving up sharpness has been tried and did not help */
  private useless = false;
  private stepDown = false;
  private timer: { begin(): void; end(): Promise<{ delta: number } | null> } | null = null;
  private timing = false;

  constructor(host: HTMLElement, base: string) {
    this.host = host;
    this.base = base;
    this.input = new InputManager(this.settings.controls);
    this.net = new NetClient({ door: DOOR, look: () => this.profile.look, settings: () => ({ track: this.profile.track, bots: this.profile.bots, difficulty: this.profile.difficulty, fighting: this.profile.fighting }) });
    this.tracks = trackInfos(this.saved.best);
    this.wireNet();
  }

  get settings(): Settings {
    return this.saved.settings;
  }
  get profile(): Profile {
    return this.saved.profile;
  }

  /** The loading bar goes in a few steps. In between it follows the files that arrive, or it would stand still for ten seconds on a slow line. */
  private bar: { p: number; label: string; n: number } | null = null;
  private step(p: number, label: string) {
    this.bar = { p, label, n: 0 };
    this.ui.loading(p, label);
  }
  private arrived() {
    // never as far as the next step
    if (this.bar) this.ui.loading(this.bar.p + 0.14 * (1 - 0.975 ** ++this.bar.n), this.bar.label);
  }

  // ------------------------------------------------------------------ start-up
  /** the graphics device is gone for good */
  onLost: () => void = () => {};

  async boot(uiRoot: HTMLElement, createUi: CreateUi, forceWebGL: boolean) {
    this.ui = createUi(uiRoot, this);
    this.step(0.01, 'Starting');
    THREE.DefaultLoadingManager.onProgress = () => this.arrived();
    this.gfx = await createGfx(document.createElement('canvas'), forceWebGL);
    void (this.gfx.renderer.backend as unknown as { device?: GPUDevice }).device?.lost.then((i) => {
      if (i.reason === 'destroyed') return;
      this.gfx.renderer.setAnimationLoop(null);
      this.onLost();
    });
    this.camera = new Photo(this.input, this.gfx.renderer, () => this.resize());
    this.load = new Loaders(this.gfx, this.base);
    this.models = new Models(this.load, this.base);
    this.dresser = new Dresser(this.models, this.base);
    try {
      this.timer = new (THREE as unknown as { GPUTimer: new (r: unknown) => NonNullable<Game['timer']> }).GPUTimer(this.gfx.renderer);
    } catch {
      this.timer = null;
    }
    this.pickLevel();
    this.addView();
    for (const ev of ['pointerdown', 'keydown', 'touchend']) window.addEventListener(ev, () => void this.audio.unlock(), { passive: true });
    let told = false;
    this.input.onPad = () => {
      void this.audio.unlock();
      if (told) return;
      told = true;
      // Safari makes no sound before a key or a click, a controller does not count there
      setTimeout(() => {
        const a = this.audio.context;
        if (a && a.state !== 'running') this.ui.notice('Press a key or click once for sound', 'warn');
      }, 1500);
    };
    this.audio.setScreenSides?.([0, 0]);
    this.applyAudio();
    addEventListener('resize', () => this.resize());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.phase === 'race' && !this.cfg?.online) this.setPaused(true, this.input.lastDevice);
    });
    this.input.onChange(() => this.padCheck());
    let sounds: Promise<void> | null = null;
    const up = async () => {
      const mountain = this.useStage(this.profile.track, this.profile.light, (p, l) => this.step(p, l));
      this.dresser.ahead();
      await mountain;
      // nothing is heard before the title: they come over the line while the first picture is being drawn
      sounds ??= this.audio.preload(`${this.base}assets/audio/`).catch(() => {});
      await this.demo();
    };
    await up().catch((e: unknown) => this.breathe(e).then(up));
    this.bar = null;
    this.ui.loading(1, 'Ready');
    this.phase = 'menu';
    this.last = performance.now();
    // presses made while loading must not run through the menus
    this.input.takeMenu();
    this.ui.title();
    remember();
    if (renewed()) this.ui.notice('The game has been updated. This is the new version.', 'info');
    this.audio.music('menu');
    // what the title can do without: the largest sizes of the pictures, then the songs of the races
    void Promise.all([sounds, this.load.sharp(true)]).then(() => this.audio.more());
    this.gfx.renderer.setAnimationLoop((t: number) => this.frame(t));
    // reloaded in the middle of an online race: go back to it
    const open = this.net.unfinished;
    if (open) this.net.join(open).catch(() => {});
  }

  /** can the picture be blurred at all at this quality? */
  get blurs() {
    return this.level.blurTaps > 0;
  }
  private pickLevel() {
    const q = this.settings.graphics.quality;
    if (q !== 'auto') this.quality = q;
    else {
      const info = (this.gfx.renderer.backend as unknown as { device?: { adapterInfo?: { vendor?: string; architecture?: string } } }).device?.adapterInfo;
      const weak = !this.gfx.webgpu || /intel|qualcomm|arm|img/i.test(info?.vendor ?? '');
      const steps: Quality[] = ['high', 'medium', 'low'];
      this.quality = steps[Math.min(2, (weak ? 1 : 0) + Math.max(0, this.saved.slower))];
    }
    this.level = LEVELS[this.quality];
    // a dense screen gets a sharper picture from the start; measure() corrects it either way
    const dense = q === 'auto' && this.quality === 'high' && devicePixelRatio > 1.4 ? 1.2 : 1;
    // keep what measure() has found out, unless something about the picture was really changed
    const key = `${q} ${this.quality} ${this.settings.graphics.scale}`;
    if (key !== this.scaleKey) {
      this.scale = this.level.scale * this.settings.graphics.scale * dense;
      this.sharpMid = 0;
      this.useless = false;
    }
    this.scaleKey = key;
  }
  private scaleKey = '';
  private wasQuality: string = 'auto';

  // ------------------------------------------------------------------ views
  private addView() {
    const c = document.createElement('canvas');
    c.className = 'view';
    this.host.append(c);
    this.views.push(new View(this.gfx, c));
  }
  private async setViews(n: number) {
    while (this.views.length < n) this.addView();
    this.rects = LAYOUT[n - 1];
    this.views.forEach((v, i) => (v.canvas.style.display = i < n ? 'block' : 'none'));
    this.resize();
    const l = this.splitLevel(n);
    // another quality makes every picture out of date, also those that are not on show and have to wait for the next split screen
    if (this.rebuild) this.built = 0;
    this.rebuild = false;
    for (let i = this.built; i < n; i++) {
      const v = this.views[i];
      this.stage!.aim(v.camera);
      await v.build(this.stage!.scene, this.stage!.sky, l, this.stage!.look.shafts);
      v.apply(this.stage!.look.grade);
      if (v.shafts) v.shafts.density.value = this.stage!.look.shafts;
      this.built = i + 1;
    }
    this.splitN = n;
  }
  private splitN = 1;
  private rebuild = false;
  /**
   * Four pictures of the same forest have to be cheaper than one. What costs most are not their pixels but their shadows: each of them
   * draws a set of its own. In a quarter of the screen half the size and a hundred metres look the same.
   */
  private splitLevel(n: number): Level {
    const l = this.level;
    const four = n > 2;
    const shadow = four ? Math.min(1024, l.shadow) : l.shadow;
    const shadowFar = four ? Math.min(105, l.shadowFar) : l.shadowFar;
    const st = this.stage;
    if (st) {
      st.sky.setLevel({ ...l, shadow, shadowFar });
      st.terrain.shadowFar = shadowFar;
      st.foliage.setLevel(four ? { ...l, shadowFar, plants: l.plants * 0.5, plantFar: l.plantFar * 0.7, treeFar: l.treeFar * 0.85 } : n > 1 ? { ...l, plants: l.plants * 0.8, plantFar: l.plantFar * 0.85 } : l);
    }
    if (n === 1) return l;
    return { ...l, shadow, shadowFar, aoSamples: four ? Math.min(8, l.aoSamples) : l.aoSamples, shaftSteps: four ? Math.min(14, l.shaftSteps) : l.shaftSteps, blurTaps: four ? Math.min(6, l.blurTaps) : l.blurTaps };
  }
  private resize() {
    const W = innerWidth;
    const H = innerHeight;
    this.rects.forEach((r, i) => {
      const v = this.views[i];
      if (!v) return;
      const w = Math.max(16, Math.floor(r.w * W) - (r.w < 1 ? 1 : 0));
      const h = Math.max(16, Math.floor(r.h * H) - (r.h < 1 ? 1 : 0));
      Object.assign(v.canvas.style, { left: `${Math.ceil(r.x * W)}px`, top: `${Math.ceil(r.y * H)}px`, width: `${w}px`, height: `${h}px` });
      v.size(w, h, this.scale);
    });
  }

  /** a mountain at a time of day */
  private async useStage(track: string, light: Daylight, progress: (p: number, l: string) => void) {
    const id = `${track}+${light}`;
    if (this.stageId === id && this.stage) return;
    this.dropRace();
    this.dropModel();
    // the effect chains hold on to the scene they were made for
    for (const v of this.views) v.release();
    this.rebuild = true;
    this.built = 0;
    const old = this.stage;
    this.stage = null;
    this.stageId = '';
    old?.dispose();
    this.load.fresh();
    this.stage = await Stage.load(this.gfx, this.load, this.models, this.base, track, this.level, (p, l) => progress(p * 0.9, l), light);
    this.stageId = id;
    this.dresser.uDirt.value.set(this.stage.look.dirt);
  }

  // ------------------------------------------------------------------ races
  private dropRace() {
    this.race?.dispose();
    this.race = null;
    this.showcase?.dispose();
    this.showcase = null;
  }

  /** A race could not be loaded: put something behind the menus again. */
  private async recover() {
    if (this.cup && this.cup.round > 1) return;
    this.cup = null;
    this.cfg = null;
    this.audio.music('menu');
    await this.demo().catch(() => {});
    this.phase = 'menu';
    this.last = performance.now();
  }

  /** computer riders racing behind the menus */
  private async demo() {
    if (!this.stage) await this.useStage(TRACKS[0].id, 'day', () => {});
    this.dropRace();
    const n = 6;
    const looks = ROSTER.slice(0, n);
    const sets = await Race3D.sets(this.models, this.dresser, looks);
    const cfg: RaceConfig = { mode: 'race', track: this.stage!.world.def.id, players: [], bots: n, difficulty: 2, fighting: true };
    this.race = new Race3D(this.stage!, cfg, looks, looks.map(() => 'bot' as const), Math.floor(Math.random() * 1e6), sets);
    this.race.sim.startCountdown(0.5);
    // let them get going before anyone looks
    for (let i = 0; i < 60 * 9; i++) this.race.update(1 / 60);
    this.race.frame(this.views.slice(0, 1), 1 / 60);
    await this.setViews(1);
    await this.warm();
  }

  /** the next picture shows every single thing on the mountain, wherever it is */
  private showAll = false;
  /** Draw a few real frames behind the loading screen: shaders for shadows and effects are only built when first used. */
  private async warm() {
    for (let i = 0; i < 4; i++) {
      if (this.race) this.race.warming = i < 2;
      this.showAll = i === 0;
      this.draw(1 / 60);
      this.showAll = false;
      await new Promise((r) => setTimeout(r, 0));
    }
    await (this.gfx.renderer.backend as unknown as { device?: GPUDevice }).device?.queue.onSubmittedWorkDone();
  }

  // ------------------------------------------------------------------ cup
  cup: CupState | null = null;
  private cupCfg: RaceConfig | null = null;
  /** the same rivals in every round */
  private cupRivals: RiderLook[] = [];
  startCup(cfg: RaceConfig): Promise<void> {
    const known = TRACKS.map((t) => t.id);
    const tracks = cfg.legs?.filter((t) => known.includes(t)) ?? known;
    if (!tracks.length) tracks.push(...known);
    const bots = Math.min(cfg.bots, MAX_RIDERS - cfg.players.length);
    this.cupRivals = [...ROSTER].sort(() => Math.random() - 0.5).slice(0, bots);
    this.cupCfg = { ...cfg, mode: 'race', online: undefined };
    this.cup = { round: 1, rounds: tracks.length, tracks, table: [], over: false };
    return this.startRace({ ...this.cupCfg, track: tracks[0], light: 'day' });
  }
  nextCupRace(): Promise<void> {
    const c = this.cup;
    if (!c || c.over || !this.cupCfg || this.phase !== 'results') return Promise.resolve();
    const gained = c.table.map((r) => r.gained);
    c.round++;
    for (const r of c.table) r.gained = 0;
    return this.startRace({ ...this.cupCfg, track: c.tracks[c.round - 1], light: cupSky(c.round, c.rounds) }).catch((e) => {
      // could not be loaded: stand where we stood, so that trying again rides the same mountain
      c.round--;
      c.table.forEach((r, i) => (r.gained = gained[i]));
      this.phase = 'results';
      throw e;
    });
  }
  private scoreCup(list: RaceResult[]) {
    const c = this.cup;
    const race = this.race;
    if (!c || !race) return;
    const people = race.humans();
    for (const r of list) {
      let row = c.table.find((q) => q.id === r.id);
      if (!row) c.table.push((row = { id: r.id, name: r.name, colour: race.looks[r.id].primary, me: people.includes(r.id), human: r.human, points: 0, gained: 0 }));
      row.gained = CUP_POINTS[r.place - 1] ?? 0;
      row.points += row.gained;
    }
    const placed = (id: number) => list.find((r) => r.id === id)?.place ?? 99;
    // equal points: whoever did better in the last race
    c.table.sort((a, b) => b.points - a.points || placed(a.id) - placed(b.id));
    c.over = c.round >= c.rounds;
    const id = race.humans()[0];
    if (c.over && c.table.find((r) => r.id === id)?.points === CUP_POINTS[0] * c.rounds) this.achieve(CHALLENGES.filter((q) => q.id === 'cup' && !this.saved.done.cup));
  }

  // ------------------------------------------------------------------ what happened, and challenges
  private log: RaceLog | null = null;
  report: RaceReport | null = null;
  /** done in this race */
  private doneNow: string[] = [];
  get challenges(): Readonly<Record<string, number>> {
    return this.saved.done;
  }
  /** has player one just done something? */
  private review() {
    const f = this.log?.mine[0]?.facts;
    if (f) this.achieve(news(f, this.saved.done));
  }
  private achieve(list: Challenge[]) {
    for (const c of list) {
      const text = wording(c, this.settings.graphics.units === 'mph');
      this.saved.done[c.id] = Date.now();
      this.doneNow.push(text);
      // the page with the results is about to cover the instruments: it says so itself
      if (this.phase === 'race') this.ui.achieved(0, text);
      else this.toTell.push(text);
    }
    if (list.length) writeSave(this.saved);
  }
  private toTell: string[] = [];
  /** the fastest known sectors here; whoever rode before they were kept has the splits of his best run */
  private bestSectors(track: string, n: number, before: number | undefined): number[] {
    const kept = this.saved.sectors[track];
    if (kept?.length === n + 1) return kept;
    try {
      const old: unknown = JSON.parse(localStorage.getItem(`gf.splits.${track}`) ?? 'null');
      // counted from 1 there
      if (Array.isArray(old) && before) return sectors(old.slice(1), before, n);
    } catch {
      // nothing kept: this run is the first
    }
    return [];
  }
  private before: number | undefined;
  private tell(list: RaceResult[]): RaceReport | null {
    const log = this.log;
    const race = this.race;
    if (!log || !race || !this.stage) return null;
    const w = this.stage.world;
    const n = w.checkpoints.length;
    const places = log.places(list);
    const riders = log.mine.map(({ id, facts: f }, k) => {
      const own = sectors(f.gates, f.time, n);
      const was = k === 0 ? this.bestSectors(w.def.id, n, this.before) : [];
      if (k === 0 && own.length) this.saved.sectors[w.def.id] = own.map((t, i) => Math.min(t, was[i] ?? Infinity));
      const far = f.flights.filter((q) => q.quality !== 'crash').reduce<Facts['flights'][number] | null>((a, q) => (!a || q.secs > a.secs ? q : a), null);
      return {
        name: race.looks[id].name, colour: race.looks[id].primary, topSpeed: list.find((q) => q.id === id)?.topSpeed || f.topSpeed, flight: far && { secs: far.secs, metres: far.metres }, trick: f.best.points ? f.best : null,
        given: f.given, taken: f.taken, downs: f.downs, falls: f.falls, marks: f.marks, speeds: f.speeds, sectors: own.map((time, i) => ({ time, best: was[i] ?? null })),
      };
    });
    return {
      gates: w.checkpoints.map((s) => s / w.finishS),
      lines: places.map((place, i) => ({ name: race.looks[i].name, colour: race.looks[i].primary, me: race.humans().includes(i), place })),
      riders,
      done: this.doneNow,
    };
  }

  // ------------------------------------------------------------------ best times
  private recorder: Recorder | null = null;
  private sending: Promise<unknown> = Promise.resolve();
  async board(track: string): Promise<BoardRow[] | null> {
    await this.sending;
    try {
      const r = await fetch(`/api/board/${track}-${markOf(track)}?player=${encodeURIComponent(this.saved.id)}`, { signal: AbortSignal.timeout(6000) });
      if (!r.ok) return null;
      const j = (await r.json()) as { list?: BoardEntry[] };
      return (j.list ?? []).map((e) => ({ rank: e.rank, name: e.name, time: e.time / 1000, me: e.me }));
    } catch {
      return null;
    }
  }
  /** who to ride against in a trial */
  private async findGhost(track: string): Promise<Run | null> {
    const want = this.settings.ghost;
    if (want === 'off') return null;
    if (want === 'best')
      try {
        const r = await fetch(`/api/board/${track}-${markOf(track)}`, { signal: AbortSignal.timeout(4000) });
        const top = r.ok ? ((await r.json()) as { list?: BoardEntry[] }).list?.find((e) => e.ghost) : null;
        if (top) {
          const g = await fetch(`/api/ghost/${encodeURIComponent(top.ghost!)}`, { signal: AbortSignal.timeout(6000) });
          const run = g.ok ? await unpackRun(new Uint8Array(await g.arrayBuffer())) : null;
          if (run?.track === track) return { ...run, name: top.name };
        }
      } catch {
        // no connection: my own ghost is better than none
      }
    return loadGhost(track);
  }
  private keepRun(cfg: RaceConfig, time: number, isNew: boolean) {
    const rec = this.recorder;
    this.recorder = null;
    if (!rec || cfg.mode !== 'trial' || !(time > 0)) return;
    const run = rec.take(cfg.track, cfg.players[0].look, time);
    const world = this.stage!.world;
    this.sending = (async () => {
      const z = await packRun(run).catch(() => null);
      // the best trial, which need not be the best time: races count towards that as well
      const had = z ? await loadGhost(cfg.track).catch(() => null) : null;
      if (z && (isNew || !had || time < had.time)) await saveGhost(z, cfg.track);
      if (!this.settings.shareTimes) return;
      const b: BoardSubmit = { player: this.saved.id, name: run.name, number: run.look.number, time: Math.round(time * 1000), difficulty: cfg.difficulty, mode: 'trial', floor: Math.round((world.finishS / 38) * 1000), ghost: z ? toBase64(z) : undefined };
      await fetch(`/api/board/${cfg.track}-${markOf(cfg.track)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b), signal: AbortSignal.timeout(8000) });
    })().catch(() => {});
  }

  startRace(cfg: RaceConfig): Promise<void> {
    const run = this.busy.then(() => this.begin(cfg, null));
    this.busy = run.catch(() => this.recover());
    return run;
  }

  /** A mountain is more than a hundred files. If one gets lost on the way, everything is asked for once more before anybody is sent back. */
  private breathe(e: unknown): Promise<void> {
    console.warn('second try', e);
    return new Promise((r) => setTimeout(r, 1000));
  }
  private async begin(cfg: RaceConfig, net: RaceStart | null) {
    // Two versions of a course in one race: everybody would see the others ride through the air and through the ground. The seat is kept
    // over the reload, and the new page goes straight back into this race
    if (net && !net.resumed && (await outdated())) await renew();
    try {
      await this.prepare(cfg, net).catch(async (e: unknown) => {
        if (await outdated()) await renew();
        await this.breathe(e);
        // left in the meantime
        if (this.cfg !== cfg) throw e;
        await this.prepare(cfg, net);
      });
    } catch (e) {
      this.bar = null;
      console.error(e);
      throw new Error('The race could not be loaded. Check the connection and try again.', { cause: e });
    }
  }

  private async prepare(cfg: RaceConfig, net: RaceStart | null) {
    this.photo.close();
    this.phase = 'loading';
    this.cfg = cfg;
    this.raceNet = net;
    if (this.model) this.model.view.group.visible = false;
    this.paused = false;
    this.audio.pause(false);
    this.opening = 0;
    this.ui.opening(null);
    this.resultsShown = false;
    this.lateResults = null;
    this.showing = null;
    this.overT = 0;
    this.audio.music('off');
    this.step(0.03, 'Riding up');
    if (this.stepDown) {
      this.stepDown = false;
      this.relevel();
    }
    await this.useStage(cfg.track, cfg.light ?? 'day', (p, l) => this.step(p * 0.8, l));
    if (this.load.blunt) {
      this.step(0.76, 'Polishing the rocks');
      await this.load.sharp();
    }
    this.dropRace();
    let kinds: ('human' | 'bot' | 'remote')[];
    let looks: RiderLook[];
    let seed: number;
    if (net) {
      kinds = net.slots.map((s) => s.kind);
      looks = net.slots.map((s, i) => (s.human ? s.look : { ...ROSTER[i % ROSTER.length], name: s.name }));
      seed = net.seed;
    } else {
      const bots = cfg.mode === 'race' ? Math.min(cfg.bots, MAX_RIDERS - cfg.players.length) : 0;
      kinds = [...cfg.players.map(() => 'human' as const), ...Array<'bot'>(bots).fill('bot')];
      const pool = this.cup ? this.cupRivals : [...ROSTER].sort(() => Math.random() - 0.5);
      looks = [...cfg.players.map((p) => p.look), ...pool.slice(0, bots)];
      seed = Math.floor(Math.random() * 1e9);
      // humans start from the back row when there is somebody to chase
      if (bots >= 4) {
        kinds = [...Array<'bot'>(bots).fill('bot'), ...cfg.players.map(() => 'human' as const)];
        looks = [...pool.slice(0, bots), ...cfg.players.map((p) => p.look)];
      }
    }
    const sets = await Race3D.sets(this.models, this.dresser, looks);
    const race = new Race3D(this.stage!, cfg, looks, kinds, seed, sets);
    this.race = race;
    this.recorder = cfg.mode === 'trial' && !net ? new Recorder() : null;
    this.replay = new Replay(looks.length, this.stage!.world.hazards);
    this.log = new RaceLog(this.stage!.world, looks.length, race.humans(), { mode: cfg.mode, light: cfg.light ?? 'day', difficulty: cfg.difficulty, gold: this.tracks.find((t) => t.id === cfg.track)?.medals?.[0] ?? 0 });
    this.report = null;
    this.doneNow = [];
    if (cfg.mode === 'trial' && !net) {
      const run = await this.findGhost(cfg.track);
      if (run) {
        const [set] = await Race3D.sets(this.models, this.dresser, [run.look], true);
        race.addGhost(new Ghost(run), set);
      }
    }
    if (net) {
      this.present = new Present();
      race.sim.serverPlaces = true;
      // riders may have changed hands while this machine was loading
      net.slots.forEach((_, i) => (race.sim.remote[i] = !this.net.owns(i)));
    }
    this.stage!.particles.sparks.onStrike = (x, y, z, power, rider) => {
      // one scratch after the other, not a dozen at once
      if (this.time - this.scratched < 0.055) return;
      this.scratched = this.time;
      this.audio.thing('spark', x, y, z, power, this.ears());
      const k = this.phase === 'race' ? race.humans().indexOf(rider) : -1;
      if (k >= 0) this.shake(k, 0.14 * power, 0.5 * power, 45);
    };
    race.onSteam = (x, y, z, power) => this.audio.thing('steam', x, y, z, power, this.ears());
    race.sim.riders.forEach((r, i) => {
      if (kinds[i] !== 'human') return;
      r.assist = this.settings.assist;
      r.tyres = looks[i].tyres ?? 1;
      r.suspension = looks[i].suspension ?? 1;
    });
    this.tuneCams(race);
    race.cams.forEach((c, i) => (c.mode = this.camMode[i] ?? 'chase'));
    this.bar = null;
    this.ui.loading(0.92, 'Checking tyre pressure');
    race.update(1 / 120);
    const views = Math.max(1, race.humans().length);
    race.frame(this.views.slice(0, Math.min(views, this.views.length)), 1 / 60);
    await this.setViews(views);
    race.frame(this.views.slice(0, views), 1 / 60);
    await this.warm();
    if (this.stage!.look.weather?.kind === 'rain') void this.audio.storm();
    this.audio.startRace(kinds.length, this.stage!.world.def.biome);
    this.audio.music('race', 0.6);
    const players: LocalPlayer[] = cfg.players;
    // player one is known; guests on the same screen start from scratch every evening
    this.coaches = players.map((_, i) => new Coach(i === 0 ? this.saved.learned : (this.guests[i] ??= {})));
    this.ui.race(players, this.rects, cfg);
    this.phase = 'race';
    this.last = performance.now();
    if (net) {
      this.net.reportLoaded({ length: this.stage!.world.finishS });
      // the race may even be over by the time a slow machine has loaded it
      if (this.lateResults) this.finish(this.lateResults);
    }
    else if (this.again || this.settings.reducedMotion || (window as { __noOpening?: boolean }).__noOpening) race.sim.startCountdown(4.2);
    else {
      const t = this.tracks.find((q) => q.id === cfg.track)!;
      this.opening = 1e-6;
      this.ui.opening({ name: t.name, place: t.place, light: cfg.light ?? 'day', lengthM: t.lengthM, dropM: t.dropM, biome: this.stage!.world.def.biome });
    }
    this.again = false;
    // somebody's controller may have gone while the mountain was loading
    if (!net && cfg.players.length > 1) this.padCheck();
  }
  /** seconds into the film before the start; 0 = none running */
  private opening = 0;
  /** a restart goes straight back to the gate */
  private again = false;
  private endOpening() {
    if (!this.opening) return;
    this.opening = 0;
    this.ui.opening(null);
    this.race!.cams.forEach((c) => c.cut());
    this.race!.sim.startCountdown(4.2);
    this.last = performance.now();
  }
  private scratched = 0;
  private camMode: ('chase' | 'far' | 'helmet')[] = [];

  resume() {
    this.setPaused(false);
  }
  restart() {
    this.again = true;
    if (this.cfg) void this.startRace(this.cfg).catch(() => this.quitToMenu());
  }
  quitToMenu() {
    this.photo.close();
    writeSave(this.saved);
    this.replay = null;
    this.opening = 0;
    this.ui.opening(null);
    this.cup = null;
    this.phase = 'loading';
    this.paused = false;
    this.audio.stopRace();
    this.audio.pause(false);
    this.audio.music('menu');
    this.cfg = null;
    this.raceNet = null;
    this.busy = this.busy
      .then(() => this.demo())
      .catch(() => {})
      .then(() => {
        this.phase = 'menu';
        this.last = performance.now();
        this.ui.menu();
      });
  }
  private setPaused(on: boolean, by?: DeviceId) {
    if (this.phase !== 'race' || on === this.paused) return;
    // the film would swallow every press meant for the pause page
    if (on) this.endOpening();
    this.paused = on;
    // an online race goes on without you; only the menu opens
    this.audio.pause(on && !this.cfg?.online);
    this.ui.pause(on, by);
    this.last = performance.now();
  }
  private padCheck() {
    if (this.phase !== 'race' || !this.cfg) return;
    // alone you may have started with the mouse and ride with a controller: what counts is what was used last
    const used = this.cfg.players.length === 1 ? [this.input.lastDevice] : this.cfg.players.map((p) => p.device);
    for (const d of used)
      if (d.startsWith('pad:') && !this.input.connected(d)) {
        this.ui.notice('Controller disconnected. Plug it back in or use the keyboard.', 'warn');
        if (!this.cfg.online) this.setPaused(true, d);
        return;
      }
  }

  // ------------------------------------------------------------------ settings
  save() {
    writeSave(this.saved);
    this.applyAudio();
    const g = this.settings.graphics;
    if (this.race && this.cfg) this.tuneCams(this.race);
    this.race?.humans().forEach((i) => (this.race!.sim.riders[i].assist = this.settings.assist));
    if (!this.gfx) return;
    const before = this.quality;
    // back to automatic: measure afresh
    if (g.quality === 'auto' && this.wasQuality !== 'auto') this.saved.slower = 0;
    this.wasQuality = g.quality;
    this.pickLevel();
    if (this.stage && before !== this.quality) {
      this.relevel();
      this.busy = this.busy.then(() => this.setViews(this.splitN)).catch(() => {});
    } else this.resize();
  }
  /** what the options say about the cameras that ride along */
  private tuneCams(race: Race3D) {
    const g = this.settings.graphics;
    for (const c of race.cams) {
      c.shakeAmount = g.shake;
      c.baseFov = g.fov;
      c.reach = REACH[g.camera] ?? 1;
    }
  }
  /** another quality: the scene follows at once, the pictures with the next setViews() */
  private relevel() {
    this.pickLevel();
    this.stage?.sky.setLevel(this.level);
    if (this.stage) this.stage.terrain.shadowFar = this.level.shadowFar;
    this.stage?.foliage.setLevel(this.level);
    this.rebuild = true;
  }
  private applyAudio() {
    this.audio.setVolumes(this.settings.audio);
  }
  sound(name: 'move' | 'ok' | 'back' | 'error' | 'start' | 'tick') {
    this.audio.ui(name);
  }
  /** the rider on the kit page; repainted in place whenever something changes */
  private model: { view: RiderView; kit: Kit; state: BikeState } | null = null;
  private modelWait = false;
  preview(look: RiderLook | null, bike = false) {
    this.showing = look;
    this.showBike = bike;
    if (this.model) {
      this.model.view.group.visible = !!look;
      if (look) Object.assign(this.model.kit, kitOf(look), { dirt: 0.06 });
    } else if (look && !this.modelWait && this.stage) {
      this.modelWait = true;
      const stage = this.stage;
      Race3D.sets(this.models, this.dresser, [look])
        .then(([set]) => {
          if (stage !== this.stage) return;
          const view = new RiderView(stage.ground, set.bikes, set.bodies);
          stage.scene.add(view.group);
          const state = newBikeState(0);
          // on the start platform, under the arch
          const p = stage.ground.point(0, 22, 0, { x: 0, y: 0, z: 0, yaw: 0 });
          // both wheels on the ground, which slopes
          const [fx, fz] = [Math.sin(p.yaw) * 0.63, Math.cos(p.yaw) * 0.63];
          const front = stage.ground.height(p.x + fx, p.z + fz, p.y + 1);
          const rear = stage.ground.height(p.x - fx, p.z - fz, p.y + 1);
          Object.assign(state, { x: p.x, y: (front + rear) / 2 - 0.05, z: p.z, yaw: p.yaw, pitch: Math.atan2(front - rear, 1.26), mode: RiderMode.WAIT, crouch: 0.12, compF: 0.22, compR: 0.22 });
          setQuat(state);
          Object.assign(set.kit, kitOf(this.showing ?? look), { dirt: 0.06 });
          this.model = { view, kit: set.kit, state };
          view.group.visible = !!this.showing;
        })
        .catch(() => {})
        .finally(() => (this.modelWait = false));
    }
  }
  private dropModel() {
    this.model?.view.dispose();
    if (this.model) this.stage?.scene.remove(this.model.view.group);
    this.model = null;
  }

  // ------------------------------------------------------------------ online
  private next = '';
  /**
   * In a room everybody waits for the slowest line. So the next mountain comes over it while people are still talking, a few files at a
   * time, into the browser's own store: the race then only asks whether they are still good. It stops when a race is being loaded.
   */
  private async ahead(track: string) {
    if (track === this.next) return;
    this.next = track;
    const on = () => this.next === track && this.phase !== 'loading' && this.phase !== 'race';
    try {
      // whoever opened the room may still be leafing through the courses
      await new Promise((r) => setTimeout(r, 1200));
      const biome = TRACKS.find((t) => t.id === track)?.biome;
      if (!on() || !biome || biome === this.stage?.world.def.biome) return;
      const files = await this.models.files(biome);
      const lane = async () => {
        while (files.length && on()) await get(this.base + files.shift()!, (r) => r.arrayBuffer(), { priority: 'low' });
      };
      await Promise.all([lane(), lane(), lane()]);
    } catch {
      // the race asks for it again
    } finally {
      // broken off: start over with whatever is missing when the room is back in the lobby
      if (!on() && this.next === track) this.next = '';
    }
  }
  private wireNet() {
    const net = this.net;
    net.onChange((room) => {
      if (room?.phase === 'lobby' || room?.phase === 'results') void this.ahead(room.track);
    });
    net.onRace((start) => {
      const me = this.profile.look;
      const cfg: RaceConfig = {
        mode: 'race',
        track: start.track,
        players: [{ device: this.input.lastDevice, look: me }],
        bots: start.slots.filter((s) => !s.human).length,
        difficulty: start.difficulty,
        fighting: start.fighting,
        // everybody in the room sees the same light without a word being said
        light: skyOf(start.seed),
        online: { room: net.room?.code ?? '', slot: start.slot, host: !!net.room?.amHost },
      };
      this.ui.loading(0.02, 'Everybody up the hill');
      this.busy = this.busy.then(() => this.begin(cfg, start)).catch((e: Error) => {
        this.ui.notice(e.message, 'warn');
        this.quitToMenu();
      });
    });
    net.onGo(() => {
      const go = () => {
        const t = net.raceTime();
        const sim = this.race?.sim;
        if (!sim) return;
        if (t < -0.05) return sim.startCountdown(-t);
        // late or back after a reload: jump straight in
        sim.phase = 'race';
        sim.time = t;
        sim.riders.forEach((r, i) => {
          if (!sim.remote[i] && r.s.mode === RiderMode.WAIT) r.s.mode = RiderMode.RIDE;
        });
      };
      // loading may still be finishing on this machine
      void this.busy.then(go);
    });
    net.onTakeOver((slots, last) => {
      slots.forEach((i, k) => {
        const s = last[k];
        this.race?.takeOver(i, s, i === this.raceNet?.slot);
      });
    });
    net.onRelease((slots) => slots.forEach((i) => this.race && (this.race.sim.remote[i] = true)));
    net.onEvent((e) => {
      const r = this.race;
      if (!r) return;
      if (e.t === 'hit' && net.owns(e.id)) r.sim.takeHit(e.id, e.by, e.weapon, e.side);
      else {
        if (e.t === 'hit' && net.owns(e.by) && e.down) r.sim.reward(e.by, e.weapon, true);
        if (e.t === 'pickup') r.hidePickup(e.id);
        if (e.t === 'throw') r.ghostBottle(e.id);
        // broken for one is broken for all
        if (e.t === 'smash' && r.sim.world.hazards[e.n]?.kind === 'smash' && r.sim.smashed[e.n] < 0) r.sim.smashed[e.n] = 0;
        this.happened(e, true);
      }
    });
    net.onResults((list) => {
      if (this.phase === 'race' || this.phase === 'results') this.finish(list);
      else this.lateResults = list;
    });
    net.onAbort((why) => {
      // whoever leaves on purpose is on the way already
      if (!this.raceNet || why === 'left') return;
      this.ui.notice(typeof why === 'string' && why ? why : 'The race is over for you: connection lost.', 'warn');
      this.quitToMenu();
    });
  }
  private lateResults: import('../../shared/types.ts').RaceResult[] | null = null;

  private finish(list: import('../../shared/types.ts').RaceResult[]) {
    if (this.resultsShown || !this.cfg || !this.race) return;
    this.resultsShown = true;
    this.phase = 'results';
    this.paused = false;
    this.audio.pause(false);
    const cfg = this.cfg;
    const me = this.race.humans()[0];
    const mine = list.find((r) => r.id === me);
    let best: { time: number; isNew: boolean; before?: number } | null = null;
    this.before = this.saved.best[cfg.track];
    if (mine && mine.time > 0 && cfg.mode !== 'free') {
      const old = this.before;
      const isNew = !old || mine.time < old;
      if (isNew) this.saved.best[cfg.track] = mine.time;
      best = { time: this.saved.best[cfg.track], isNew, before: old };
      this.profile.races++;
      if (mine.place === 1 && list.length > 1) this.profile.wins++;
      const t = this.tracks.find((q) => q.id === cfg.track);
      if (t) t.bestTime = this.saved.best[cfg.track];
      writeSave(this.saved);
    }
    if (this.cup) this.scoreCup(list);
    this.log?.close(list);
    this.review();
    this.report = this.tell(list);
    writeSave(this.saved);
    if (mine) this.keepRun(cfg, mine.time, best?.isNew === true);
    this.star = Math.max(0, me ?? 0);
    if (this.replay?.begin(cfg.track, this.race.looks, this.race.sim.smashed, this.race.sim.time)) {
      this.race.shot.until = 0;
      // one picture is enough for a film
      if (this.splitN > 1) this.busy = this.busy.then(() => (this.phase === 'results' ? this.setViews(1) : undefined)).catch(() => {});
    }
    this.audio.music('results');
    this.ui.results(list, cfg, best);
    for (const t of this.toTell.splice(0)) this.ui.achieved(0, t);
  }

  // ------------------------------------------------------------------ every frame
  private frame(now: number) {
    const began = performance.now();
    const dt = clamp((now - this.last) / 1000, 0, 0.1);
    this.last = now;
    this.lastDt = dt;
    this.input.poll(now / 1000);
    // any button cuts the film short
    if (this.opening && this.phase === 'race' && this.input.takeMenu().some((p) => !p.repeat)) this.endOpening();
    const inMenu = this.ui.update(dt);
    this.measure(dt);
    if (this.phase === 'loading' || this.phase === 'boot' || !this.race || !this.stage) return;
    if (!this.frozen) {
      this.time += dt;
      if (this.phase === 'race') this.play(dt, inMenu);
      else this.idle(dt);
    }
    this.draw(dt);
    if (this.phase === 'race' && !this.opening && !this.frozen) this.instruments();
    this.cpuMs += (performance.now() - began - this.cpuMs) * 0.05;
  }

  private play(dt: number, inMenu: boolean) {
    const r = this.race!;
    const cfg = this.cfg!;
    const humans = r.humans();
    if (this.opening) {
      this.opening += dt;
      this.pauseWas = true;
      r.update(dt);
      this.sounds(dt);
      return;
    }
    const alone = humans.length === 1;
    let pause = false;
    humans.forEach((id, k) => {
      const rider = r.sim.riders[id];
      const air = rider.s.mode === RiderMode.AIR;
      if (inMenu || this.paused) {
        Object.assign(rider.in, emptyInput());
        return;
      }
      const ex = this.input.read(cfg.players[k]?.device ?? 'kb1', rider.in, air, alone);
      this.extras[k] = ex;
      r.back[k] = ex.lookBack;
      if (ex.camera) {
        const c = r.cams[k];
        c.mode = CAMERAS[(CAMERAS.indexOf(c.mode) + 1) % CAMERAS.length];
        this.camMode[k] = c.mode;
        c.cut();
      }
      if (ex.pause) pause = true;
    });
    if (pause && !this.pauseWas && !this.paused) this.setPaused(true, this.input.lastDevice);
    // the press that closed the pause page is still held for a moment: it must not open it again
    this.pauseWas = pause || inMenu || this.paused;
    // a pause page that opened by itself (controller unplugged) stops the race just the same
    if (!cfg.online && (this.paused || (inMenu && this.phase === 'race'))) return;

    let events: GameEvent[];
    if (this.raceNet) {
      for (let i = 0; i < r.sim.riders.length; i++) if (r.sim.remote[i] && this.net.sample(i, r.sim.riders[i].s)) this.present.bring(r.sim.riders[i].s, this.net.age(i), this.stage!.ground, dt);
      events = r.updateTo(this.net.goTime === null ? null : this.net.raceTime(), dt);
      for (const e of events) this.net.sendEvent(e);
      this.net.sendStates(r.sim.riders.map((q) => q.s), r.sim.time);
    } else {
      // the world holds its breath when you take a rival down or cross the line
      this.slowT = Math.max(0, this.slowT - dt);
      r.slow += ((this.slowT > 0 ? 0.32 : 1) - r.slow) * (1 - Math.exp(-dt * (this.slowT > 0 ? 22 : 7)));
      events = r.update(dt);
    }
    if (r.sim.phase === 'race') this.replay?.record(r.sim.riders.map((q) => q.s), r.sim.time);
    if (r.sim.phase === 'race' || r.sim.phase === 'over') this.log?.tick(r.sim.riders, r.sim.time);
    if (this.recorder && r.sim.phase === 'race' && r.sim.time >= 0) this.recorder.push(r.sim.riders[humans[0]].s, r.sim.time);
    // online, the server announces finishes (ours too), so that everybody sees the same order
    for (const e of events) if (!(this.raceNet && e.t === 'finish')) this.happened(e);
    this.sounds(dt);
    if (!this.raceNet && r.sim.phase === 'over') {
      this.overT += dt;
      if (this.overT > 0.8 && r.sim.results) this.finish(r.sim.results);
    }
  }

  // ------------------------------------------------------------------ photo mode
  private camera: Photo | null = null;
  /** how many pictures the window showed before, if it was more than one */
  private wasSplit = 0;
  /** nothing moves: not the riders, not the grass, not the water */
  private get frozen() {
    return !!this.camera?.on;
  }
  readonly photo: PhotoApi = ((game: Game): PhotoApi => ({
    get can() {
      return !!game.race && ((game.phase === 'race' && game.paused && !game.cfg?.online) || game.canWatch);
    },
    get set() {
      return game.camera!.set;
    },
    open(by) {
      const r = game.race;
      if (!this.can || !r || !game.stage || game.frozen) return;
      const people = game.cfg?.players ?? [];
      const who = game.phase === 'race' ? r.humans()[Math.max(0, people.length > 1 ? people.findIndex((p) => p.device === by) : 0)] : r.shot.who;
      // one picture over the whole window; what it shows first is what his own part of it has shown
      const k = game.phase === 'race' ? Math.max(0, r.humans().indexOf(who)) : 0;
      const eye = game.views[k].camera;
      const first = game.views[0].camera;
      if (k) first.copy(eye);
      game.wasSplit = game.splitN > 1 ? game.splitN : 0;
      if (game.wasSplit) void game.setViews(1);
      if (game.phase === 'results') game.audio.pause(true);
      game.camera!.begin(r, game.stage, game.views[0], who);
    },
    close() {
      if (!game.frozen) return;
      game.camera!.end();
      // a race that is being loaded sets up its own pictures
      if (game.wasSplit && game.phase === 'race') void game.setViews(game.wasSplit);
      game.wasSplit = 0;
      if (game.phase === 'results') game.audio.pause(false);
      game.race?.cams.forEach((c) => c.cut());
      if (game.race) game.race.shot.until = 0;
      game.frames.length = 0;
      game.last = performance.now();
    },
    turn: (x, y) => game.camera?.turn(-x * 3.2, y * 2.4),
    closer: (k) => game.camera?.closer(k),
    again: () => game.camera?.again(),
    async save() {
      const c = await game.camera!.take();
      if (game.camera!.set.sign) await signed(c);
      const name = fileName(game.stage?.world.def.id ?? 'course', ++game.saved.photos);
      await download(c, name);
      writeSave(game.saved);
      return name;
    },
  }))(this);

  // ------------------------------------------------------------------ replay
  private replay: Replay | null = null;
  get canWatch() {
    return this.phase === 'results' && !!this.replay?.on;
  }
  /** full screen from the start, or back behind the results */
  watch(on: boolean) {
    if (!this.canWatch || !this.race) return;
    if (on) this.replay!.seek(0);
    this.race.cams.forEach((c) => c.cut());
    this.race.shot.until = 0;
  }
  watchNext(what: 'camera' | 'rider') {
    const r = this.race;
    if (!r || !this.canWatch) return;
    if (what === 'rider') this.star = (this.star + 1) % r.riders.length;
    // asked for by hand: this very rider, no surprise guests
    r.pinned = true;
    r.shot.until = 0;
  }
  watching(): { name: string; time: number; slow: boolean } {
    const p = this.replay;
    return { name: this.race?.looks[this.race.shot.who]?.name ?? '', time: p?.time ?? 0, slow: (p?.rate ?? 1) < 1 };
  }
  private star = 0;

  /** menus and results: the race goes on behind them, seen by a wandering camera */
  private idle(dt: number) {
    const r = this.race!;
    const p = this.replay;
    if (this.phase === 'results' && p?.on) {
      const jump = p.advance(dt);
      r.play(p.states(), dt * p.rate, jump);
      this.sounds(dt);
      return;
    }
    if (r.sim.phase === 'over' && this.phase === 'menu') {
      // start the next demo lap without a pause
      void this.reDemo();
    }
    r.update(dt);
    this.sounds(dt);
  }
  private redoing = false;
  private async reDemo() {
    if (this.redoing) return;
    this.redoing = true;
    try {
      const r = this.race!;
      const sets = await Race3D.sets(this.models, this.dresser, r.looks);
      const n = new Race3D(this.stage!, r.cfg, r.looks, r.looks.map(() => 'bot' as const), Math.floor(Math.random() * 1e6), sets);
      n.sim.startCountdown(0.3);
      if (this.race === r && this.phase === 'menu') {
        r.dispose();
        this.race = n;
      } else n.dispose();
    } finally {
      this.redoing = false;
    }
  }

  /** `told`: it comes from another machine */
  private happened(e: GameEvent, told = false) {
    const r = this.race!;
    const humans = r.humans();
    // a blow at a rider of another machine is only a claim until that machine has said what it did to him
    if (this.phase === 'race' && this.log?.event(e, r.sim.riders, (i) => r.sim.place(i), !told && !!this.raceNet && e.t === 'hit' && r.sim.remote[e.id])) this.review();
    this.audio.event(e, r.shown, this.ears());
    this.stage!.particles.event(e, r.shown);
    if (!('id' in e)) {
      this.ui.event(-1, e, false);
      if (e.t === 'countdown') humans.forEach((_, k) => this.shake(k, 0.15, 0.3, 60));
      if (e.t === 'go') humans.forEach((_, k) => this.shake(k, 0.5, 0.6, 180));
      return;
    }
    const victim = humans.indexOf(e.id);
    const doer = 'by' in e && e.by >= 0 ? humans.indexOf(e.by) : -1;
    const nameOf = (i: number) => r.looks[i]?.name ?? 'Rider';
    if (victim >= 0) this.ui.event(victim, e, e.t === 'land' || e.t === 'finish', 'by' in e && e.by >= 0 ? nameOf(e.by) : 'other' in e ? nameOf(e.other) : undefined);
    if (doer >= 0 && doer !== victim) this.ui.event(doer, e, true, nameOf(e.id));
    if (e.t === 'finish' && !this.raceNet && humans.length > 1 && humans.every((i) => i === e.id || !r.sim.riders[i].s.finishTime)) this.ui.notice(`The race ends in ${LAST_CALL} seconds`);
    if (victim < 0 && doer < 0) return;
    // only when nobody else shares the clock
    if (!this.raceNet && humans.length === 1 && this.phase === 'race' && !this.settings.reducedMotion) {
      if (e.t === 'crash' && doer >= 0 && doer !== victim) this.slowT = 0.5;
      if (e.t === 'finish' && victim >= 0) this.slowT = 0.8;
    }
    const cam = r.cams[victim];
    if (doer >= 0 && doer !== victim && e.t === 'crash') this.replay?.mark(r.sim.time, 3);
    if (victim >= 0) {
      if (e.t === 'land' && e.airTime > 1.1) this.replay?.mark(r.sim.time - 0.4, e.airTime);
      if (e.t === 'crash') this.replay?.mark(r.sim.time + 0.3, 1.6);
      if (e.t === 'land') {
        cam.hit(e.impact);
        this.shake(victim, clamp(e.impact * 0.075, 0.1, 1), clamp(e.impact * 0.04, 0, 0.7), 90 + e.impact * 14);
      } else if (e.t === 'crash') {
        cam.hit(10);
        this.shake(victim, 1, 1, 420);
      } else if (e.t === 'hit') {
        cam.hit(8);
        this.shake(victim, 0.9, 0.8, 220);
      } else if (e.t === 'clip' || e.t === 'bump') {
        cam.hit(4);
        this.shake(victim, 0.5, 0.6, 110);
      } else if (e.t === 'boost' && e.on) this.shake(victim, 0.25, 0.7, 260, 0.7);
      else if (e.t === 'hop') this.shake(victim, 0.1, 0.35, 60);
      else if (e.t === 'pickup') this.shake(victim, 0.1, 0.5, 80);
      else if (e.t === 'flow') this.shake(victim, 0.05, 0.35, e.kind === 'close' ? 50 : 80);
    }
    if (doer >= 0 && e.t === 'hit') this.shake(doer, 0.55, 0.4, 120, 0.5);
  }
  private shake(k: number, strong: number, weak: number, ms: number, trig = 0) {
    const d = this.cfg?.players[k]?.device;
    if (!d) return;
    if ((this.race?.humans().length ?? 0) === 1) this.input.rumble(this.input.lastDevice.startsWith('pad:') ? this.input.lastDevice : d, strong, weak, ms, trig);
    else this.input.rumble(d, strong, weak, ms, trig);
  }

  private readonly earList: Ear[] = [];
  private ears(): Ear[] {
    const r = this.race!;
    const h = r.humans();
    const n = this.phase === 'race' ? h.length : 1;
    this.earList.length = n;
    for (let k = 0; k < n; k++) {
      const c = this.views[k].camera;
      const e = (this.earList[k] ??= { x: 0, y: 0, z: 0, yaw: 0, rider: -1 });
      e.x = c.position.x;
      e.y = c.position.y;
      e.z = c.position.z;
      c.getWorldDirection(P);
      e.yaw = Math.atan2(P.x, P.z);
      e.rider = this.phase === 'race' ? h[k] : -1;
    }
    return this.earList;
  }
  private readonly env = { canopy: 0, water: 0, crowd: 0, altitude: 0, gust: 0, biome: 'evergreen' as 'evergreen' | 'canyon' | 'highline', storm: null as 'rain' | 'snow' | 'sand' | 'night' | null };
  private sounds(dt: number) {
    const st = this.stage!;
    const ears = this.ears();
    const e = ears[0];
    const w = st.world;
    const s = this.race!.shown[Math.max(0, e.rider)];
    this.env.biome = w.def.biome;
    this.env.storm = this.stage!.look.weather?.kind ?? (this.stage!.look.sky.night ? 'night' : null);
    this.env.canopy = st.canopyAt(e.x, e.z);
    let water = 0;
    for (const c of w.creeks) for (let i = 0; i < c.pts.length; i += 3) water = Math.max(water, 1 - Math.hypot(c.pts[i].x - e.x, c.pts[i].z - e.z) / 45);
    this.env.water = water;
    const near = (a: number, b: number) => (s.progress > a && s.progress < b ? Math.min(1, (s.progress - a) / 60, (b - s.progress) / 30 + 0.4) : 0);
    this.env.crowd = Math.max(near(w.finishS - 230, w.finishS + 200), s.progress < 60 ? 0.6 : 0);
    this.env.altitude = 1 - s.progress / w.finishS;
    this.env.gust = 0;
    const { sim } = this.race!;
    w.hazards.forEach((h, i) => {
      if (h.kind === 'gust') this.env.gust = Math.max(this.env.gust, Math.abs(gustPush(h, s.progress, sim.time)) / 6);
      if (h.kind !== 'roller' && h.kind !== 'swing') return;
      const p = sim.hazards[i];
      if (p.beat === this.beats[i]) return;
      const first = this.beats[i] === undefined;
      this.beats[i] = p.beat;
      if (first || !p.on || !ears.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < 60)) return;
      this.audio.thing(h.kind === 'swing' ? 'swing' : h.model === 'log' ? 'log' : h.model === 'barrel' ? 'barrel' : 'stone', p.x, p.y, p.z, h.r, ears);
      if (h.kind === 'roller') st.particles.thump(p.x, p.y - h.r, p.z, h.r);
    });
    this.audio.update(dt, this.race!.shown, ears, this.env);
  }

  private draw(dt: number) {
    const r = this.race!;
    const st = this.stage!;
    // behind the loading screen already all of them: the first picture of a view takes a while
    const n = this.phase === 'menu' || this.phase === 'boot' ? 1 : this.splitN;
    const views = this.views.slice(0, n);
    // an online race goes on behind the menu, and so do its dust and its rain
    const still = this.frozen;
    const step = still || (this.paused && !this.cfg?.online) ? 0 : dt;
    st.particles.update(step, r.shown);
    st.air.update(step, r.shown, this.phase === 'race' && !this.opening ? r.humans() : NOBODY);
    const boom = st.weather(step, this.settings.reducedMotion);
    if (boom > 0) this.audio.thunder(boom);
    st.tracks.update(step, r.shown);
    st.props.update(this.time, r.sim.pickupT);
    st.foliage.tick(this.time);
    if (still) this.camera!.frame(dt);
    else if (this.opening && this.phase === 'race') {
      if (!r.opening(views, this.opening)) {
        this.endOpening();
        r.frame(views, dt);
      }
    } else if (this.canWatch) r.television(views[0], this.time, dt, () => r.frame(views, dt), this.star, true);
    else if (this.phase === 'race' || this.phase === 'results' || this.phase === 'loading') r.frame(views, dt, this.paused && !this.cfg?.online);
    if (this.phase === 'menu' || this.phase === 'boot') {
      if (this.showing && this.model) {
        const m = this.model;
        m.state.bodyX = Math.sin(this.time * 0.7) * 0.12;
        m.state.steer = Math.sin(this.time * 0.43) * 0.09;
        m.state.crouch = 0.14 + 0.05 * Math.sin(this.time * 1.6);
        m.view.update(m.state, dt);
        r.portrait(this.views[0], this.time, m.state, dt, this.showBike);
      }
      else r.television(this.views[0], this.time, dt, () => attract(this.views[0].camera, st.ground, this.time));
    }
    const p = this.canWatch ? this.replay : null;
    st.hazards.update(p?.poses ?? r.sim.hazards, p?.smashed ?? r.sim.smashed, p?.time ?? r.sim.time, views.map((v) => v.camera.position));
    const g = this.settings.graphics;
    let began = false;
    views.forEach((v, k) => {
      const id = r.humans()[k] ?? 0;
      const s = r.shown[id];
      const c = r.cams[Math.min(k, r.cams.length - 1)];
      // nothing moves from one side of a cut to the other
      const riding = this.phase === 'race' && !this.opening;
      v.u.shutter.value = still || r.cuts[k] ? 0 : g.motionBlur * (this.phase === 'race' ? 0.85 : 0.35) * stretch(dt);
      v.u.fade.value = riding && !still ? Math.min(0.94, c.blink * 1.3) : 0;
      const own = !still && c.mode === 'helmet' && s.mode !== RiderMode.CRASH;
      r.clearView(v.camera, riding && !own && !still ? id : -1, riding && own ? id : -1, still ? undefined : c);
      // whoever watches the replay looks through a lens, too, and every cut is another one
      const wet = g.drops && !still && (riding || this.canWatch);
      if (!wet || (this.canWatch && r.cuts[k])) v.lens.clear();
      if (wet) v.lens.update(step, splashes(this.canWatch ? r.shown[r.shot.who] ?? s : s, r.shown, uWet.value, st.canopyAt(v.camera.position.x, v.camera.position.z)), v.camera.aspect);
      v.u.rush.value += ((this.phase === 'race' && !still && s.boosting ? 1 : 0) - v.u.rush.value) * 0.12;
      v.u.hurt.value += ((this.phase === 'race' && !still ? clamp(0.75 - s.balance, 0, 0.7) * 0.8 : 0) - v.u.hurt.value) * 0.15;
      st.aim(v.camera);
      if (k === 0 && this.timer && !this.timing) {
        this.timing = began = true;
        this.timer.begin();
      }
      const undo = this.showAll ? st.everything() : null;
      v.render();
      undo?.();
    });
    if (still) this.camera!.drawn();
    if (began) {
      this.timer!.end()
        .then((q) => {
          if (q) this.gpuMs = this.gpuMs * 0.9 + q.delta * 0.1;
        })
        .catch(() => {})
        .finally(() => (this.timing = false));
    }
  }

  private readonly hud: HudFrame = { place: 1, total: 1, speed: 0, boost: 0, boosting: false, weapon: Weapon.FIST, ammo: 0, balance: 1, time: 0, progress: 0, riders: [], airTime: 0, lee: 0, manual: 0, chain: 0, chainLeft: 0, score: 0, down: false, downLeft: 0, target: null, wrongWay: false, finished: false, delta: null };
  private wrongT: number[] = [];
  private instruments() {
    const r = this.race!;
    const f = this.hud;
    const fin = this.stage!.world.finishS;
    const humans = r.humans();
    f.total = r.sim.riders.length;
    f.time = Math.max(0, r.sim.time);
    f.fps = this.settings.graphics.showFps ? this.fps : undefined;
    r.sim.riders.forEach((q, i) => {
      const o = (f.riders[i] ??= { p: 0, colour: '#fff', me: false, name: '', human: false });
      o.p = clamp(q.s.progress / fin, 0, 1);
      o.colour = r.looks[i].primary;
      o.name = r.looks[i].name;
      // online the computer riders of another machine are 'remote' here, like people
      o.human = this.raceNet ? this.raceNet.slots[i].human : r.sim.opts.riders[i] !== 'bot';
    });
    f.riders.length = r.sim.riders.length;
    humans.forEach((id, k) => {
      const s = r.shown[id];
      const rd = r.sim.riders[id];
      f.riders.forEach((o, i) => (o.me = i === id));
      f.place = r.sim.place(id);
      f.speed = Math.max(0, Math.hypot(s.vx, s.vz));
      f.boost = s.boost;
      f.boosting = s.boosting;
      f.weapon = s.weapon;
      f.ammo = s.ammo;
      f.balance = s.balance;
      f.progress = clamp(s.progress / fin, 0, 1);
      f.airTime = s.mode === RiderMode.AIR ? s.airTime : 0;
      f.lee = s.lee;
      f.manual = s.manual;
      f.chain = rd.combo;
      f.chainLeft = clamp(rd.comboT / FLOW.chain, 0, 1);
      f.score = s.score;
      f.delta = s.mode === RiderMode.FINISHED ? null : r.behindGhost(id);
      f.down = s.mode === RiderMode.CRASH;
      f.downLeft = f.down ? Math.max(0, rd.crashFor - s.crashT) : 0;
      f.finished = s.mode === RiderMode.FINISHED;
      if (f.finished) f.time = s.finishTime;
      const line = this.stage!.world.lines[s.line];
      const facing = Math.cos(s.yaw - line.yaw[clamp(rd.t.i, 0, line.n - 1)]);
      this.wrongT[k] = facing < -0.3 && s.speed > 1.5 && s.mode === RiderMode.RIDE ? (this.wrongT[k] ?? 0) + 1 / 60 : 0;
      f.wrongWay = this.wrongT[k] > 0.8;
      f.target = null;
      if (s.weapon === Weapon.BOTTLE && s.ammo > 0 && this.cfg!.fighting) {
        const t = r.sim.bottleTarget(id);
        if (t >= 0) {
          const o = r.shown[t];
          P.set(o.x, o.y + 1.1, o.z).project(this.views[k].camera);
          if (P.z < 1 && Math.abs(P.x) < 1 && Math.abs(P.y) < 1) f.target = { x: P.x * 0.5 + 0.5, y: 0.5 - P.y * 0.5, locked: true };
        }
      }
      this.ui.hud(k, f);
      if (this.phase === 'race' && r.sim.phase !== 'grid') this.ui.hint(k, this.coaches[k]?.step(this.paused ? 0 : this.lastDt, r.sim.phase === 'race', rd, r.sim.riders, this.stage!.world, this.cfg!.fighting, this.ui.busy(k)) ?? null);
      f.time = Math.max(0, r.sim.time);
    });
  }

  /** Keep it smooth: trade sharpness for speed when the machine cannot follow, and give it back when it can. */
  private measure(dt: number) {
    if (dt <= 0) return;
    // behind a loading screen pictures come when they come, and a photographer has time
    if (this.phase === 'loading' || this.frozen) this.frames.length = this.tuneT = 0;
    this.frames.push(dt);
    if (this.frames.length > 90) this.frames.shift();
    this.tuneT += dt;
    if (this.tuneT < 1.5 || this.frames.length < 60) return;
    this.tuneT = 0;
    const s = [...this.frames].sort((a, b) => a - b);
    // The screen shows a picture for one beat or for two. A card that needs a beat and a third has most of them ready in time and
    // every third one late: only the average tells. A hiccup is one late picture, however long it was.
    const two = 2 * s[Math.floor(s.length * 0.5)];
    const mid = s.reduce((a, b) => a + Math.min(b, two), 0) / s.length;
    this.fps = 1 / mid;
    if (this.settings.graphics.quality !== 'auto' || this.phase === 'loading' || this.frozen || document.hidden) return;
    // whoever turns the resolution down means it: then there is no going above
    const room = this.settings.graphics.scale < 0.999 ? 1 : this.splitN > 1 ? 1.1 : 1.5;
    const max = Math.min(this.level.scale * this.settings.graphics.scale * room, devicePixelRatio * 1.0);
    const min = 0.55;
    const late = mid > 1 / 57;
    // A television with 50 pictures a second or a battery saver with 30 is not a slow computer. Who is to blame: the graphics card,
    // the script, or nobody? Not every browser tells how long the card takes; then trying is the only way to find out.
    const card = this.gpuMs > 0 ? this.gpuMs > mid * 700 : null;
    const script = this.cpuMs > mid * 600;
    let want = this.scale;
    if (late && card !== false && !this.useless) {
      if (this.scale > min + 0.02 && this.sharpMid === 0) this.sharpMid = mid;
      want = this.scale * (mid > 1 / 40 ? 0.82 : 0.91);
    } else if (!late) {
      this.sharpMid = 0;
      // the next step takes a sixth more time: does that still fit between two beats of the screen, with a fifth to spare?
      if (this.gpuMs > 0 && this.gpuMs * 1.17 < mid * 800) want = this.scale * 1.08;
    }
    // whoever turns the resolution down in split screen allows even less than the least
    want = clamp(want, Math.min(min, max), max);
    const coarse = this.scale <= min + 0.02;
    if (late && card === null && coarse && !this.useless && this.sharpMid > 0 && mid > this.sharpMid * 0.93) {
      // a third of the pixels and not a bit faster: it was not the pixels. Give the sharpness back and leave it alone
      this.useless = true;
      want = max;
    }
    // already as coarse as it gets and still too slow: this computer needs a simpler picture altogether
    this.slow = (late && coarse && card !== false && !this.useless) || (mid > 1 / 45 && script) ? this.slow + 1 : 0;
    if (this.slow >= 3 && !this.stepDown && this.quality !== 'low' && this.saved.slower < 2) {
      this.slow = 0;
      this.saved.slower++;
      writeSave(this.saved);
      this.stepDown = true;
    }
    // changing it takes a moment, so not in the middle of a race
    if (this.stepDown && this.phase === 'menu') {
      this.stepDown = false;
      this.save();
      // the simpler picture starts with a sharpness of its own and is judged by its own pictures
      this.frames.length = 0;
      return;
    }
    if (Math.abs(want - this.scale) > 0.035) {
      this.scale = want;
      this.frames.length = 0;
      this.resize();
    }
  }
}
