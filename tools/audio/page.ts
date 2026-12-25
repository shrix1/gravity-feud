/** Runs inside headless Chrome (see chrome.mjs): the real GameAudio in an OfflineAudioContext, frame by frame. */
import { GameAudio, type AudioOptions } from '../../src/audio/audio.ts';
import type { GameEvent } from '../../shared/types.ts';
import { FPS, LENGTH, Ride } from './ride.ts';

const RATE = 48000;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Job {
  kind: 'ride' | 'pileup' | 'quiet' | 'pass' | 'split' | 'songs' | 'soak';
  volumes?: { master: number; sfx: number; music: number; ambience: number };
  samples?: boolean;
  worklet?: boolean;
  events?: boolean;
  /** leave these event types out */
  skip?: string[];
  seconds?: number;
  biome?: 'evergreen' | 'canyon' | 'highline';
}

async function render(job: Job) {
  const sec = job.seconds ?? LENGTH;
  const ctx = new OfflineAudioContext(2, sec * RATE, RATE);
  const opts: AudioOptions = { context: ctx, worklet: job.worklet };
  const audio = new GameAudio(opts);
  audio.setVolumes(job.volumes ?? { master: 1, sfx: 1, music: 1, ambience: 1 });
  const seen: number[] = [];
  if (job.samples !== false) await audio.preload('/assets/audio', (p) => seen.push(p));
  await audio.unlock();
  await wait(job.samples === false ? 1500 : 1200);
  const biome = job.biome ?? 'evergreen';
  const ride = new Ride(job.kind === 'pileup' || job.kind === 'soak' ? 8 : 2);
  ride.env.biome = biome;
  audio.startRace(ride.riders.length, biome);
  audio.music(job.kind === 'songs' ? 'menu' : 'race', 0.6);
  await wait(900);
  let i = 0, spent = 0, most = 0, voices = 0;
  const step = async () => {
    const t = i / FPS;
    ride.step(t, 1 / FPS);
    const { riders, ears } = ride;
    let events: GameEvent[] = job.events === false ? [] : ride.events(t).filter((e) => !job.skip?.includes(e.t));
    if (job.kind === 'pileup') {
      // everybody crashes in the same instant, twice, right beside the listener
      events = i === 180 || i === 192 ? riders.flatMap((r): GameEvent[] => [{ t: 'land', id: r.id, impact: 18, quality: 'crash', airTime: 3 }, { t: 'crash', id: r.id, impact: 23, cause: 'tree', by: -1 }, { t: 'hit', id: r.id, by: 0, weapon: 4, side: 1, down: true }]) : [];
      riders.forEach((r, k) => {
        r.x = (k - 3.5) * 0.8;
        r.z = riders[0].z;
      });
    }
    if (job.kind === 'pass') {
      // still listener; rider 1 goes by on the left (+x) at 2 s and on the right at 5 s
      for (const r of riders) r.mode = 0;
      riders[0].speed = riders[0].vz = 0;
      riders[0].z = riders[0].x = 0;
      const u = t < 3.5 ? t - 2 : t - 5;
      const r = riders[1];
      ride.pose(r, 18, 1 / FPS, t, false);
      r.x = t < 3.5 ? 2.5 : -2.5;
      r.z = u * 18;
      ears[0] = { x: 0, y: 1, z: 0, yaw: 0, rider: 0 };
      events = [];
    }
    if (job.kind === 'split') {
      ears.length = 2;
      ears[1] = { x: riders[1].x, y: 2, z: riders[1].z - 4, yaw: 0, rider: 1 };
      // the players are 300 m apart: 2 s of hits for the left screen, then for the right one
      riders[1].x = 300;
      ears[1].x = 300;
      for (const r of riders) {
        r.mode = 0;
        ride.pose(r, 0, 1 / FPS, t, false);
      }
      events = i === 60 ? [{ t: 'land', id: 0, impact: 9, quality: 'good', airTime: 1 }] : i === 150 ? [{ t: 'land', id: 1, impact: 9, quality: 'good', airTime: 1 }] : [];
    }
    if (job.kind === 'quiet') {
      riders.length = 1;
      ride.pose(riders[0], 0, 1 / FPS, t, false);
      events = [];
    }
    if (job.kind === 'songs') {
      if (i === 0) audio.stopRace();
      if (i === 60) audio.ui('move');
      if (i === 120) audio.ui('ok');
      if (i === 180) audio.ui('back');
      if (i === 240) audio.ui('error');
      if (i === 300) audio.ui('start');
      if (i === 480) audio.music('race', 0.2);
      if (i === 720) audio.music('race', 1);
      if (i === 960) audio.pause(true);
      if (i === 1080) audio.pause(false);
      if (i === 1200) audio.music('results');
      // changing one's mind in the middle of a fade
      if (i === 1230) audio.music('menu');
      if (i === 1500) audio.music('off');
      if (i % 240 === 0) await wait(500);
    } else {
      const a = performance.now();
      audio.update(1 / FPS, riders, ears, ride.env);
      const b = performance.now() - a;
      spent += b;
      most = Math.max(most, b);
      for (const e of events) audio.event(e, riders, ears);
    }
    const p = await audio.probe();
    if (p) voices = Math.max(voices, p.voices);
    i++;
  };
  const pump = (): void => {
    const at = (Math.round((i / FPS) * (RATE / 128)) * 128) / RATE;
    if (at >= sec) return;
    void ctx.suspend(at).then(async () => {
      await step();
      pump();
      await ctx.resume();
    });
  };
  pump();
  const t0 = performance.now();
  const out = await ctx.startRendering();
  const info = { ms: performance.now() - t0, updateUs: (spent / Math.max(1, i)) * 1000, updateMaxMs: most, voices, probe: await Promise.race([audio.probe(), wait(300)]), progress: seen };
  return { info, data: [out.getChannelData(0), out.getChannelData(1)] };
}

/** update() with eight riders and four ears, live context: time and garbage */
async function bench() {
  const audio = new GameAudio();
  const errors: string[] = [];
  // before unlock everything has to be harmless
  const ride = new Ride(8);
  try {
    audio.ui('ok');
    audio.music('menu');
    audio.pause(true);
    audio.pause(false);
    audio.startRace(8, 'canyon');
    ride.step(5, 1 / 60);
    audio.update(1 / 60, ride.riders, ride.ears, ride.env);
    audio.event({ t: 'go' }, ride.riders, ride.ears);
    audio.stopRace();
    audio.setVolumes({ master: 0.5, sfx: 1, music: NaN, ambience: 1 });
  } catch (e) {
    errors.push(String(e));
  }
  await audio.unlock();
  await audio.unlock();
  await audio.preload('/assets/audio/');
  audio.startRace(8, 'evergreen');
  audio.music('race', 0.5);
  await wait(500);
  ride.ears = [0, 1, 2, 3].map((k) => ({ x: k * 3, y: 2, z: -4, yaw: 0, rider: k }));
  const run = (n: number) => {
    const t0 = performance.now();
    for (let i = 0; i < n; i++) {
      audio.update(1 / 60, ride.riders, ride.ears, ride.env);
    }
    return ((performance.now() - t0) / n) * 1000;
  };
  ride.step(5, 1 / 60);
  run(3000);
  await wait(300);
  const us = [run(2000), run(2000), run(2000)];
  await wait(300);
  const gc = (globalThis as { gc?: () => void }).gc;
  gc?.();
  const mem = () => (performance as unknown as { memory: { usedJSHeapSize: number } }).memory.usedJSHeapSize;
  const m0 = mem();
  run(500);
  const perFrame = (mem() - m0) / 500;
  // hostile input must not make noise or throw
  ride.riders[0].speed = NaN;
  ride.riders[1].x = Infinity;
  ride.riders[2].wheelR = 1e9;
  try {
    audio.update(NaN, ride.riders, ride.ears, ride.env);
    audio.update(0, ride.riders, [], ride.env);
    audio.event({ t: 'crash', id: 99, impact: NaN, cause: 'tree', by: -1 }, ride.riders, ride.ears);
    audio.event({ t: 'land', id: 0, impact: NaN, quality: 'good', airTime: NaN }, ride.riders, ride.ears);
  } catch (e) {
    errors.push(String(e));
  }
  const p = await audio.probe();
  const c = audio.context as AudioContext;
  return { us, bytesPerFrame: perFrame, state: c.state, rate: c.sampleRate, latencyMs: (c.baseLatency ?? 0) * 1000, probe: p, errors };
}

Object.assign(window, {
  gfRender: async (job: Job) => {
    const r = await render(job);
    const n = r.data[0].length;
    const x = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      x[i * 2] = r.data[0][i];
      x[i * 2 + 1] = r.data[1][i];
    }
    await fetch('/save', { method: 'POST', body: x });
    return r.info;
  },
  gfBench: bench,
});
