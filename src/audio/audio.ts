/**
 * All the sound of the game. See CONTRACT.md for how to call it and docs/AUDIO.md for how it is built.
 *
 *   riders, ears, events -> Scene (numbers) -> bank (one worklet that makes every tyre, tick, thud and gust)
 *        bank dry + bank send -> reverb ----\
 *        ambience loops --------------------- pause filter -> compressor + limiter -> volume -> out
 *        music -> intensity / big-air filter /
 */
import { RiderMode, type BikeState, type GameEvent } from '../../shared/types.ts';
import { createBank, FAMILIES, masterCore, TEXTURES, workletSource, type Family, type Texture } from './dsp.ts';
import { airCut, ambienceLevels, clamp, famId, musicCutoff, musicLevel, PLACES, type Place } from './map.ts';
import { Jukebox, type Song } from './music.ts';
import { AMBIENCE, BYTES, LOOPS, MARK, TAKES, VERSION } from './samples.ts';
import { RAIN, STORM_BYTES, THUNDER } from './storm.ts';
import { Scene } from './scene.ts';
import { makeAll, makeSpace } from './synth.ts';

export interface Ear {
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** rider index this ear belongs to, -1 for a free camera */
  rider: number;
}

export interface Surroundings {
  /** 0 open sky .. 1 deep forest */
  canopy: number;
  /** 0..1 loudness of running water */
  water: number;
  /** 0..1 */
  crowd: number;
  /** 0..1 height on the mountain */
  altitude: number;
  biome: 'evergreen' | 'canyon' | 'highline';
  /** 0..1 wind blowing across the trail right now */
  gust?: number;
  storm?: 'rain' | 'snow' | 'sand' | 'night' | null;
}

export interface AudioOptions {
  /** Render into this context instead of the loudspeakers (tests: an OfflineAudioContext). */
  context?: BaseAudioContext;
  /** false: never use an AudioWorklet (tests of the fallback). */
  worklet?: boolean;
}

/** Everything inside runs at this rate; the browser converts for the sound card. */
const RATE = 48000;
/** Balance between the groups, before the listener's own volume sliders. */
const SFX = 0.72;
const UI = 1.3;
const AMB = 0.5;
const SONG: Record<'menu' | 'race' | 'results', number> = { menu: 0.42, race: 0.24, results: 0.42 };
const RACE_SONG: Record<Surroundings['biome'], Song> = { evergreen: 'race_dnb', canyon: 'race_punk', highline: 'race_break' };

interface Loop {
  gain: GainNode;
  filter: BiquadFilterNode;
  src: AudioBufferSourceNode | null;
  data: AudioBuffer | null;
  level: number;
}

interface Graph {
  ctx: BaseAudioContext;
  send: (m: unknown, move?: Transferable[]) => void;
  ping: () => Promise<{ voices: number; steals: number }>;
  sfx: GainNode;
  ui: GainNode;
  amb: GainNode;
  duck: GainNode;
  song: GainNode;
  songFilter: BiquadFilterNode;
  songLevel: GainNode;
  hold: GainNode;
  holdFilter: BiquadFilterNode;
  volume: GainNode;
  spaceIn: GainNode;
  open: ConvolverNode;
  openGain: GainNode;
  closedGain: GainNode;
  box: Jukebox;
  loops: Loop[];
  /** nodes that nothing else refers to; some browsers would collect them */
  keep: unknown[];
}

const clean = (v: number) => (v >= 0 ? Math.min(1, v) : 0);

export class GameAudio {
  private readonly opts: AudioOptions;
  private readonly scene: Scene;
  private graph: Graph | null = null;
  private building: Promise<void> | null = null;
  private ctx: BaseAudioContext | null = null;
  /** what the bank has to be told as soon as it exists */
  private queue: { m: unknown; move?: Transferable[] }[] = [];
  private made: Promise<void> | null = null;
  private vol = { master: 1, sfx: 1, music: 1, ambience: 1 };
  private track: 'menu' | 'race' | 'results' | 'off' = 'off';
  private intensity = 0.7;
  private biome: Surroundings['biome'] = 'evergreen';
  private racing = false;
  private paused = false;
  private readonly songs = new Map<Song, ArrayBuffer>();
  private readonly places = new Map<Place, AudioBuffer>();
  private readonly levels = new Float32Array(PLACES.length);
  private tick = 0;
  private lastAir = 0;
  private sentAir = 0;
  private wet = -1;
  private ducked = 0;
  private duckEnd = 0;
  private hiss: AudioBuffer | null = null;

  constructor(opts: AudioOptions = {}) {
    this.opts = opts;
    this.scene = new Scene((s) => this.graph?.send(s));
  }

  /** The audio context once unlocked, for diagnostics. */
  get context() {
    return this.ctx;
  }

  /** call from the first click / key / pad press; safe to call again */
  async unlock(): Promise<void> {
    try {
      if (!this.ctx) {
        if (this.opts.context) this.ctx = this.opts.context;
        else {
          const AC = globalThis.AudioContext ?? (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
          if (!AC) return;
          try {
            this.ctx = new AC({ latencyHint: 'interactive', sampleRate: RATE });
          } catch {
            this.ctx = new AC();
          }
        }
      }
      const live = this.ctx as AudioContext;
      // resume() stays pending without a real gesture: never wait for it
      if (!this.opts.context && live.state !== 'running' && live.state !== 'closed') live.resume().catch(() => {});
      this.building ??= this.build(this.ctx);
      this.synthesise();
      await this.building;
    } catch {
      // no sound is better than no game
    }
  }

  /** resolves when the samples a race needs are in; music follows in the background */
  async preload(base: string, onProgress?: (p: number) => void): Promise<void> {
    this.synthesise();
    if (base && !base.endsWith('/')) base += '/';
    this.base = base;
    // rain and thunder are fetched when the first storm comes up
    const need = ['sfx', ...PLACES.filter((p) => p !== 'rain')];
    const total = need.reduce((s, k) => s + BYTES[k], 0);
    let got = 0;
    const get = async (name: string) => {
      const r = await fetch(`${base}${name}.m4a?v=${VERSION}`);
      if (!r.ok) throw new Error(`${name}: ${r.status}`);
      return r.arrayBuffer();
    };
    const step = (name: string) => {
      got += BYTES[name];
      try {
        onProgress?.(Math.min(1, got / total));
      } catch {
        // a broken progress bar must not stop the loading
      }
    };
    const song = async (name: Song) => {
      try {
        const file = await get(name);
        this.songs.set(name, file);
        this.graph?.box.add(name, file);
      } catch {
        // stays silent until the next more()
      }
    };
    const missing = new Set(need);
    const sound = async (name: string) => {
      try {
        const data = await this.decode(await get(name));
        if (name === 'sfx') this.unpack(data);
        else {
          this.places.set(name as Place, data);
          this.startLoops();
        }
        missing.delete(name);
      } catch {
        // the made-up sounds stay until the next more()
      }
    };
    const menu = song('menu');
    await Promise.all(need.map((name) => sound(name).then(() => step(name))));
    let busy = false;
    this.others = async () => {
      if (busy) return;
      busy = true;
      await menu;
      for (const n of missing) await sound(n);
      for (const n of ['menu', 'race_dnb', 'race_punk', 'race_break', 'results'] as const) if (!this.songs.has(n)) await song(n);
      busy = false;
    };
  }
  private others: (() => Promise<void>) | null = null;
  /**
   * The songs of the races, one after the other, and whatever got lost on the way before. Call it once the first picture is up, so that
   * they do not hold it back; every race asks again, and nothing happens when everything is there.
   */
  more() {
    void this.others?.();
  }

  setVolumes(v: { master: number; sfx: number; music: number; ambience: number }): void {
    this.vol = { master: clean(v.master), sfx: clean(v.sfx), music: clean(v.music), ambience: clean(v.ambience) };
    this.applyVolumes(0.03);
  }

  startRace(_riders: number, biome: Surroundings['biome']): void {
    this.biome = biome in RACE_SONG ? biome : 'evergreen';
    this.racing = true;
    this.scene.reset();
    this.graph?.send({ k: 'reset' });
    this.levels.fill(0);
    this.setSpace();
    this.startLoops();
    this.applySong();
    this.more();
  }

  stopRace(): void {
    this.racing = false;
    this.scene.reset();
    const g = this.graph;
    if (!g) return;
    g.send({ k: 'reset' });
    const now = g.ctx.currentTime;
    for (const l of g.loops) {
      l.level = 0;
      l.gain.gain.setTargetAtTime(0, now, 0.4);
      l.src?.stop(now + 2.5);
      l.src = null;
    }
    this.openAir(0, now, 0.1);
  }

  /** every rendered frame. riders[i] is live state of rider i (local and remote alike) */
  update(dt: number, riders: BikeState[], ears: Ear[], env: Surroundings): void {
    const g = this.graph;
    if (!g || this.paused) return;
    this.scene.update(dt, riders, ears, env);
    g.send(this.scene.frame);
    // the slow things: 15 times a second is plenty
    this.tick += dt;
    const { air } = this.scene;
    const landed = this.lastAir > 0.35 && air < this.lastAir * 0.5;
    if (this.tick < 0.066 && !landed) return;
    this.tick = 0;
    const now = g.ctx.currentTime;
    if (landed) {
      // everything comes back at once, a little too loud, then settles
      g.songFilter.frequency.cancelScheduledValues(now);
      g.songFilter.frequency.setTargetAtTime(this.songCut(0), now, 0.012);
      g.songLevel.gain.cancelScheduledValues(now);
      g.songLevel.gain.setTargetAtTime(this.songGain(0) * 1.3, now, 0.012);
      g.songLevel.gain.setTargetAtTime(this.songGain(0), now + 0.12, 0.5);
      this.lastAir = this.sentAir = 0;
    } else {
      this.lastAir = Math.max(air, this.lastAir * 0.9);
      if (Math.abs(air - this.sentAir) > 0.02) this.openAir(air, now, 0.09);
    }
    const c = this.scene.canopy;
    if (Math.abs(c - this.wet) > 0.03) {
      this.wet = c;
      g.closedGain.gain.setTargetAtTime(0.95 * c, now, 0.4);
      g.openGain.gain.setTargetAtTime(this.biome === 'canyon' ? 0.95 - 0.4 * c : 0.75 * (1 - c), now, 0.4);
    }
    let speed = 0;
    for (let i = 0; i < ears.length; i++) {
      const s = ears[i].rider >= 0 ? riders[ears[i].rider] : undefined;
      if (s && s.mode !== RiderMode.WAIT && s.speed > speed) speed = s.speed;
    }
    ambienceLevels(this.levels, this.biome, env.canopy, env.water, env.crowd, env.altitude, speed, air, env.storm ?? null);
    for (let i = 0; i < g.loops.length; i++) {
      const l = g.loops[i];
      const want = this.racing ? this.levels[i] : 0;
      if (l.src && Math.abs(want - l.level) > 0.015) {
        l.level = want;
        l.gain.gain.setTargetAtTime(want, now, 0.9);
      }
    }
  }

  /** what just happened (see GameEvent). `ears` decides loudness and direction */
  event(e: GameEvent, riders: BikeState[], ears: Ear[]): void {
    if (!this.graph) return;
    try {
      this.duck(this.scene.event(e, riders, ears));
    } catch {
      // a malformed event from the network must not stop the race
    }
  }

  private base = '';
  private claps: AudioBuffer | null = null;
  private stormy = false;
  /** a storm is coming: get its sounds */
  async storm(): Promise<void> {
    if (this.stormy) return;
    this.stormy = true;
    const get = async (name: string) => {
      const r = await fetch(`${this.base}${name}.m4a?v=${STORM_BYTES.rain + STORM_BYTES.thunder}`);
      if (!r.ok) throw new Error(`${name}: ${r.status}`);
      return this.decode(await r.arrayBuffer());
    };
    try {
      const [rain, claps] = await Promise.all([get('rain'), get('thunder')]);
      this.places.set('rain', rain);
      this.claps = claps;
      this.startLoops();
    } catch {
      // a silent storm, then; try again next time
      this.stormy = false;
    }
  }

  /** a clap of thunder, 0.2 far away … 1 right above */
  thunder(near: number): void {
    const g = this.graph;
    if (!g || !this.claps || this.paused) return;
    const now = g.ctx.currentTime;
    const [at, len] = THUNDER[near > 0.62 ? 0 : 1];
    const src = g.ctx.createBufferSource();
    src.buffer = this.claps;
    src.playbackRate.value = 0.88 + Math.random() * 0.22;
    const f = g.ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 500 * Math.pow(24, Math.min(1, Math.max(0, near)));
    const v = g.ctx.createGain();
    v.gain.value = 0.22 + 0.4 * near;
    src.connect(f).connect(v).connect(g.amb);
    src.start(now, at, len);
    src.onended = () => v.disconnect();
  }

  /** rolling stones and swinging logs near somebody's ears */
  thing(what: 'stone' | 'barrel' | 'log' | 'swing' | 'spark' | 'steam', x: number, y: number, z: number, size: number, ears: Ear[]): void {
    if (this.graph) this.scene.thing(what, x, y, z, size, ears);
  }

  ui(name: 'move' | 'ok' | 'back' | 'error' | 'start' | 'tick'): void {
    const fam: Family | undefined = { move: 'uiMove', ok: 'uiOk', back: 'uiBack', error: 'uiError', start: 'uiStart', tick: 'uiTick' }[name] as Family;
    if (this.graph && fam) this.scene.ui(fam);
  }

  /** cheap to call every frame with a new intensity */
  music(track: 'menu' | 'race' | 'results' | 'off', intensity?: number): void {
    const was = this.intensity;
    if (intensity !== undefined && intensity === intensity) this.intensity = clamp(intensity, 0, 1);
    if (track !== this.track) {
      this.track = track;
      this.applySong();
    } else if (this.graph && Math.abs(this.intensity - was) > 0) {
      if (Math.abs(this.intensity - this.toldIntensity) > 0.02) this.openAir(this.sentAir, this.graph.ctx.currentTime, 0.35);
    }
  }
  private toldIntensity = -1;

  /** duck and low-pass everything while paused */
  pause(on: boolean): void {
    this.paused = on;
    const g = this.graph;
    if (!g) return;
    const now = g.ctx.currentTime;
    g.holdFilter.frequency.setTargetAtTime(on ? 420 : 20000, now, on ? 0.06 : 0.03);
    g.hold.gain.setTargetAtTime(on ? 0.4 : 1, now, 0.06);
  }

  /** Beyond the contract: where on the screen each local player is, -1 left .. 1 right. NaN = the usual layout. */
  setScreenSides(sides: number[]): void {
    for (let i = 0; i < this.scene.sides.length; i++) this.scene.sides[i] = sides[i] ?? NaN;
  }

  /** Beyond the contract: one-shots sounding now and stolen so far; also a barrier for offline tests. */
  async probe(): Promise<{ voices: number; steals: number; worklet: boolean } | null> {
    const g = this.graph;
    return g ? { ...(await g.ping()), worklet: this.usesWorklet } : null;
  }
  private usesWorklet = false;

  // ---------------------------------------------------------------- the graph

  private async build(ctx: BaseAudioContext) {
    let bank: { dry: AudioNode; send: AudioNode; ui: AudioNode; msg: Graph['send']; ping: Graph['ping'] };
    let master: AudioNode;
    const keep: unknown[] = [];
    const worklet = this.opts.worklet !== false && !!ctx.audioWorklet && typeof AudioWorkletNode !== 'undefined';
    try {
      if (!worklet) throw new Error('no worklet');
      const url = URL.createObjectURL(new Blob([workletSource()], { type: 'text/javascript' }));
      try {
        await ctx.audioWorklet.addModule(url);
      } finally {
        URL.revokeObjectURL(url);
      }
      const node = new AudioWorkletNode(ctx, 'gf-bank', { numberOfInputs: 0, numberOfOutputs: 3, outputChannelCount: [2, 2, 2] });
      const lim = new AudioWorkletNode(ctx, 'gf-master', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit' });
      const waiting = new Map<number, (v: { voices: number; steals: number }) => void>();
      let id = 0;
      node.port.onmessage = (e) => {
        waiting.get(e.data.id)?.(e.data);
        waiting.delete(e.data.id);
      };
      const part = (i: number) => {
        const x = ctx.createGain();
        node.connect(x, i);
        return x;
      };
      bank = {
        dry: part(0), send: part(1), ui: part(2),
        msg: (m, move) => (move ? node.port.postMessage(m, move) : node.port.postMessage(m)),
        ping: () => new Promise((done) => {
          waiting.set(++id, done);
          node.port.postMessage({ k: 'ping', id });
        }),
      };
      master = lim;
      keep.push(node, lim);
      this.usesWorklet = true;
    } catch {
      // plain http or an old browser: the same code on the game's own thread
      const core = createBank(ctx.sampleRate);
      const node = ctx.createScriptProcessor(1024, 0, 6);
      node.onaudioprocess = (e) => {
        const o: Float32Array[] = [];
        for (let i = 0; i < 6; i++) o.push(e.outputBuffer.getChannelData(i));
        core.process(o, e.outputBuffer.length);
      };
      const split = ctx.createChannelSplitter(6);
      node.connect(split);
      const pair = (i: number) => {
        const m = ctx.createChannelMerger(2);
        split.connect(m, i, 0);
        split.connect(m, i + 1, 1);
        return m;
      };
      const mc = masterCore(ctx.sampleRate);
      const lim = ctx.createScriptProcessor(1024, 2, 2);
      lim.onaudioprocess = (e) => {
        const l = e.outputBuffer.getChannelData(0), r = e.outputBuffer.getChannelData(1);
        l.set(e.inputBuffer.getChannelData(0));
        r.set(e.inputBuffer.getChannelData(1));
        mc.process(l, r, l.length);
      };
      bank = { dry: pair(0), send: pair(2), ui: pair(4), msg: (m) => core.msg(m), ping: async () => ({ voices: core.voices(), steals: core.steals() }) };
      master = lim;
      keep.push(node, lim, split);
    }
    const gain = (v: number) => {
      const x = ctx.createGain();
      x.gain.value = v;
      return x;
    };
    const low = (hz: number, q = 0.5) => {
      const x = ctx.createBiquadFilter();
      x.type = 'lowpass';
      x.frequency.value = hz;
      x.Q.value = q;
      return x;
    };
    const volume = gain(0);
    master.connect(volume).connect(ctx.destination);
    const hold = gain(1);
    const holdFilter = low(20000);
    holdFilter.connect(hold).connect(master);

    const sfx = gain(0);
    sfx.connect(holdFilter);
    bank.dry.connect(sfx);
    const ui = gain(0);
    bank.ui.connect(ui).connect(master);

    // two places at once, mixed by how thick the trees are
    const spaceIn = gain(1);
    bank.send.connect(spaceIn);
    const closed = ctx.createConvolver();
    const open = ctx.createConvolver();
    closed.normalize = false;
    open.normalize = false;
    closed.buffer = this.space(ctx, 'closed');
    open.buffer = this.space(ctx, this.biome === 'canyon' ? 'canyon' : 'open');
    const closedGain = gain(0.5);
    const openGain = gain(0.4);
    spaceIn.connect(closed).connect(closedGain).connect(sfx);
    spaceIn.connect(open).connect(openGain).connect(sfx);

    const duck = gain(1);
    duck.connect(holdFilter);
    const amb = gain(0);
    amb.connect(duck);
    const loops = PLACES.map((): Loop => {
      const g = gain(0);
      const filter = low(20000);
      filter.connect(g).connect(amb);
      return { gain: g, filter, src: null, data: null, level: 0 };
    });

    const song = gain(0);
    const songFilter = low(20000, 0.8);
    const songLevel = gain(1);
    songFilter.connect(songLevel).connect(song).connect(duck);
    const box = new Jukebox(ctx, songFilter);

    this.graph = {
      ctx, send: bank.msg, ping: bank.ping, sfx, ui, amb, duck, song, songFilter, songLevel, hold, holdFilter, volume, spaceIn, open, openGain, closedGain, box, loops, keep,
    };
    for (const q of this.queue) bank.msg(q.m, q.move);
    this.queue = [];
    for (const [n, f] of this.songs) box.add(n, f);
    this.applyVolumes(0);
    this.startLoops();
    this.applySong();
    if (this.paused) this.pause(true);
  }

  private tell(m: unknown, move?: Transferable[]) {
    if (this.graph) this.graph.send(m, move);
    else this.queue.push({ m, move });
  }

  private synthesise() {
    this.made ??= makeAll(
      (fam, data) => this.tell({ k: 'take', id: famId(fam), data, synth: true }, [data.buffer]),
      (id, data) => {
        if (!this.unpacked) this.tell({ k: 'loop', id: TEXTURES.indexOf(id), data }, [data.buffer]);
      },
      () => new Promise((r) => setTimeout(r, 0)),
      () => this.unpacked,
    ).catch(() => {});
  }
  private unpacked = false;

  private decode(file: ArrayBuffer): Promise<AudioBuffer> {
    // works before the first click, and gives 48 kHz whatever the sound card runs at
    return new OfflineAudioContext(2, 1, RATE).decodeAudioData(file);
  }

  /** cut the one-shots and tyre loops out of the sprite */
  private unpack(b: AudioBuffer) {
    const x = b.getChannelData(0);
    // decoders disagree on how much silence AAC starts with: find the marker chirp
    const { at, len, f0, f1 } = MARK;
    let best = 0, shift = 0;
    const chirp = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      const t = i / RATE;
      chirp[i] = (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (len - 1))) * Math.sin(2 * Math.PI * (f0 * t + ((f1 - f0) / (2 * (len / RATE))) * t * t));
    }
    for (let s = -at; s < 4800; s++) {
      let c = 0;
      for (let i = 0; i < len; i += 2) c += x[at + s + i] * chirp[i];
      if (Math.abs(c) > best) {
        best = Math.abs(c);
        shift = s;
      }
    }
    if (best < 5) shift = 0;
    this.unpacked = true;
    for (const [fam, list] of Object.entries(TAKES)) {
      if (!FAMILIES.includes(fam as Family)) continue;
      for (const [o, n] of list) {
        const data = x.slice(o + shift, o + shift + n);
        if (data.length === n) this.tell({ k: 'take', id: famId(fam as Family), data }, [data.buffer]);
      }
    }
    for (const [id, [o, n]] of Object.entries(LOOPS)) {
      const data = x.slice(o + shift, o + shift + n);
      const k = TEXTURES.indexOf(id as Texture);
      if (k >= 0 && data.length === n) this.tell({ k: 'loop', id: k, data }, [data.buffer]);
    }
  }

  private readonly spaces = new Map<string, AudioBuffer>();
  private space(ctx: BaseAudioContext, kind: 'closed' | 'open' | 'canyon') {
    let b = this.spaces.get(kind);
    if (!b) {
      const [l, r] = makeSpace(kind);
      b = ctx.createBuffer(2, l.length, RATE);
      b.getChannelData(0).set(l);
      b.getChannelData(1).set(r);
      this.spaces.set(kind, b);
    }
    return b;
  }

  private setSpace() {
    const g = this.graph;
    if (!g) return;
    const b = this.space(g.ctx, this.biome === 'canyon' ? 'canyon' : 'open');
    if (g.open.buffer !== b) g.open.buffer = b;
    this.wet = -1;
  }

  /** start every ambience loop that has something to play */
  private startLoops() {
    const g = this.graph;
    if (!g || !this.racing) return;
    const now = g.ctx.currentTime;
    PLACES.forEach((name, i) => {
      const l = g.loops[i];
      const real = this.places.get(name);
      const data = real ?? (name === 'wind' || name === 'creek' ? this.noise(g.ctx) : null);
      if (!data || (l.src && l.data === data)) return;
      const src = g.ctx.createBufferSource();
      src.buffer = data;
      src.loop = true;
      if (real) {
        const m = name === 'rain' ? RAIN : AMBIENCE[name];
        src.loopStart = m.start;
        src.loopEnd = m.start + m.len;
      }
      l.filter.frequency.value = real ? 20000 : name === 'creek' ? 2600 : 700;
      l.src?.stop(now);
      src.connect(l.filter);
      // somewhere in the middle, so that two races do not begin alike
      const span = name === 'rain' ? RAIN : AMBIENCE[name];
      src.start(now, real ? span.start + Math.random() * span.len : 0);
      l.src = src;
      l.data = data;
      l.level = -1;
    });
  }

  private noise(ctx: BaseAudioContext) {
    if (this.hiss) return this.hiss;
    const n = RATE * 4;
    const b = ctx.createBuffer(2, n, RATE);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch);
      let l = 0;
      for (let i = 0; i < n; i++) {
        l += (Math.random() * 2 - 1 - l) * 0.12;
        d[i] = l * 0.5;
      }
      // melt the end into the beginning
      for (let i = 0; i < 4800; i++) {
        const t = i / 4800;
        d[n - 4800 + i] = d[n - 4800 + i] * Math.sqrt(1 - t) + d[4800 - i] * Math.sqrt(t);
      }
    }
    return (this.hiss = b);
  }

  private applyVolumes(tau: number) {
    const g = this.graph;
    if (!g) return;
    const now = g.ctx.currentTime;
    const set = (p: AudioParam, v: number) => (tau > 0 ? p.setTargetAtTime(v, now, tau) : p.setValueAtTime(v, now));
    // sliders feel even when loudness follows the square
    const { master, sfx, music, ambience } = this.vol;
    set(g.volume.gain, master * master);
    set(g.sfx.gain, sfx * sfx * SFX);
    set(g.ui.gain, sfx * sfx * UI);
    set(g.amb.gain, ambience * ambience * AMB);
    set(g.song.gain, music * music);
  }

  private songCut(air: number) {
    return Math.min(airCut(air), this.track === 'race' ? musicCutoff(this.intensity) : 20000);
  }
  private songGain(air: number) {
    return (this.track === 'race' ? musicLevel(this.intensity) : 1) * (1 - 0.35 * air);
  }

  private openAir(air: number, now: number, tau: number) {
    const g = this.graph;
    if (!g) return;
    this.sentAir = air;
    this.toldIntensity = this.intensity;
    g.songFilter.frequency.setTargetAtTime(this.songCut(air), now, tau);
    g.songLevel.gain.setTargetAtTime(this.songGain(air), now, tau);
  }

  private applySong() {
    const g = this.graph;
    if (!g) return;
    const t = this.track;
    g.box.play(t === 'off' ? null : t === 'race' ? RACE_SONG[this.biome] : t, t === 'race' ? 0.8 : t === 'off' ? 0.9 : 1.5, t === 'off' ? 1 : SONG[t]);
    if (t !== 'off') this.openAir(this.sentAir, g.ctx.currentTime, 0.3);
  }

  /** music and ambience step back for something big, then return */
  private duck(amount: number) {
    const g = this.graph;
    if (!g || !(amount > 0.04)) return;
    const now = g.ctx.currentTime;
    // a small bump must not cut a big crash short
    if (now < this.duckEnd && amount <= this.ducked) return;
    const hold = 0.12 + 0.45 * amount;
    this.ducked = amount;
    this.duckEnd = now + hold;
    const p = g.duck.gain;
    p.cancelScheduledValues(now);
    p.setTargetAtTime(1 - 0.72 * amount, now, 0.012);
    p.setTargetAtTime(1, now + hold, 0.25 + 0.3 * amount);
  }
}
