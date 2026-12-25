/** Two or more songs, one heard: seamless loops, equal-power crossfades that survive being interrupted. */
import { MUSIC } from './samples.ts';

export type Song = keyof typeof MUSIC;

interface Deck {
  song: Song;
  src: AudioBufferSourceNode;
  gain: GainNode;
  level: number;
  /** fade as an angle: level = sin(angle) */
  a0: number;
  a1: number;
  t0: number;
  dur: number;
  ends: boolean;
}

const HALF = Math.PI / 2;
const STEPS = 48;

export class Jukebox {
  private decks: Deck[] = [];
  /** compressed files, kept; decoded ones are 20 MB each and live only while they are needed */
  private readonly files = new Map<Song, ArrayBuffer>();
  private buffer: { song: Song; data: AudioBuffer } | null = null;
  private busy: Song | null = null;
  private want: Song | null = null;
  private fade = 1.2;
  private level = 1;
  private readonly ctx: BaseAudioContext;
  private readonly out: AudioNode;

  constructor(ctx: BaseAudioContext, out: AudioNode) {
    this.ctx = ctx;
    this.out = out;
  }

  add(song: Song, file: ArrayBuffer) {
    this.files.set(song, file);
    if (this.want === song) void this.load(song);
  }

  /** null = silence. Each song keeps the level it was started with, also while it fades away. */
  play(song: Song | null, fade: number, level = 1) {
    if (song === this.want) return;
    this.want = song;
    this.fade = fade;
    this.level = level;
    const now = this.ctx.currentTime;
    // keep the old song until the new one can start, so that there is no hole
    if (!song) for (const d of this.decks) this.turn(d, 0, fade, now);
    else if (this.buffer?.song === song) this.start();
    else void this.load(song);
  }

  private async load(song: Song) {
    const file = this.files.get(song);
    if (!file || this.busy === song) return;
    this.busy = song;
    try {
      // decodeAudioData empties the buffer it is given
      const data = await this.ctx.decodeAudioData(file.slice(0));
      if (this.want === song) {
        this.buffer = { song, data };
        this.start();
      }
    } catch {
      this.files.delete(song);
    }
    if (this.busy === song) this.busy = null;
  }

  private start() {
    const { ctx, buffer } = this;
    if (!buffer) return;
    const now = ctx.currentTime;
    let mine = this.decks.find((d) => d.song === buffer.song && !d.ends);
    for (const d of this.decks) if (d !== mine) this.turn(d, 0, this.fade, now);
    if (mine) {
      this.turn(mine, 1, this.fade, now);
      return;
    }
    const m = MUSIC[buffer.song];
    const src = ctx.createBufferSource();
    src.buffer = buffer.data;
    src.loop = true;
    src.loopStart = m.start;
    src.loopEnd = m.start + m.len;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(gain).connect(this.out);
    src.start(now, m.at);
    mine = { song: buffer.song, src, gain, level: this.level, a0: 0, a1: 0, t0: now, dur: 0.001, ends: false };
    this.decks.push(mine);
    this.turn(mine, 1, this.decks.length > 1 ? this.fade : Math.min(0.25, this.fade), now);
  }

  /** swing a deck to full (1) or silence (0) from wherever it is now */
  private turn(d: Deck, to: 0 | 1, sec: number, now: number) {
    const target = to * HALF;
    if (d.a1 === target && d.dur > 0.001) return;
    const a = d.a0 + (d.a1 - d.a0) * Math.min(1, Math.max(0, (now - d.t0) / d.dur));
    const curve = new Float32Array(STEPS);
    for (let i = 0; i < STEPS; i++) curve[i] = d.level * Math.sin(a + ((target - a) * i) / (STEPS - 1));
    const g = d.gain.gain;
    g.cancelScheduledValues(0);
    g.setValueCurveAtTime(curve, now, sec);
    d.a0 = a;
    d.a1 = target;
    d.t0 = now;
    d.dur = sec;
    d.ends = to === 0;
    if (d.ends) {
      d.src.stop(now + sec + 0.05);
      d.src.onended = () => {
        d.gain.disconnect();
        this.decks = this.decks.filter((x) => x !== d);
        if (this.buffer && this.buffer.song !== this.want) this.buffer = null;
      };
    }
  }
}
