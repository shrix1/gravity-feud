/** Recorded runs: kept small enough for the browser's storage and the board, played back smoothly as a see-through rider. */
import { cleanLook, cleanName, fromBase64, isTrackId, MAX_GHOST, REC, toBase64, validRecord, writeRecord } from '../../shared/protocol.ts';
import { markOf } from '../../shared/tracks/index.ts';
import { type BikeState, newBikeState, type RiderLook, RiderMode } from '../../shared/types.ts';
import { RemoteRider } from '../net/remote.ts';

/** states per second; velocities are stored too, so the curve between them is exact to centimetres */
const HZ = 8;
const LONGEST = 15 * 60;

export interface Run {
  track: string;
  name: string;
  look: RiderLook;
  /** seconds */
  time: number;
  recs: Uint8Array;
}

export class Recorder {
  private bytes = new Uint8Array(REC * HZ * 60);
  private n = 0;
  private jump = false;
  private last: { x: number; z: number } | null = null;

  /** `t`: seconds since GO. Call every frame; it takes what it needs. */
  push(s: BikeState, t: number) {
    if (t < this.n / HZ || this.n >= LONGEST * HZ) return;
    // a hidden tab leaves a hole in time: fill it with where the rider was, then cut to where he is
    const behind = Math.min(Math.floor(t * HZ) - this.n, LONGEST * HZ - this.n - 1);
    if (behind > 4 && this.n > 0) {
      const one = this.bytes.slice((this.n - 1) * REC, this.n * REC);
      for (let k = 0; k < behind; k++) {
        this.room();
        this.bytes.set(one, this.n * REC);
        this.n++;
      }
    }
    this.room();
    if (this.last && Math.hypot(s.x - this.last.x, s.z - this.last.z) > 9) this.jump = !this.jump;
    this.last = { x: s.x, z: s.z };
    // pictures rarely fall on the eighth of a second: write down where he was then, not where he is now, or the playback surges
    const late = t - this.n / HZ;
    const then = { ...s, x: s.x - s.vx * late, y: s.y - s.vy * late, z: s.z - s.vz * late, progress: s.progress - s.speed * late };
    writeRecord(new DataView(this.bytes.buffer), this.n * REC, 0, then, { jump: this.jump, locked: false });
    this.n++;
  }
  private room() {
    if ((this.n + 1) * REC <= this.bytes.length) return;
    const b = new Uint8Array(this.bytes.length * 2);
    b.set(this.bytes);
    this.bytes = b;
  }
  take(track: string, look: RiderLook, time: number): Run {
    return { track, name: look.name, look: { ...look }, time, recs: this.bytes.slice(0, this.n * REC) };
  }
}

export class Ghost {
  readonly run: Run;
  private readonly d: DataView;
  private readonly n: number;
  private readonly rider = new RemoteRider();
  private next = 0;
  /** furthest point reached at every record */
  private readonly reach: Float32Array;
  readonly state = newBikeState(0);

  constructor(run: Run) {
    this.run = run;
    this.d = new DataView(run.recs.buffer, run.recs.byteOffset, run.recs.byteLength);
    this.n = Math.floor(run.recs.length / REC);
    this.reach = new Float32Array(this.n);
    for (let i = 0, m = 0; i < this.n; i++) this.reach[i] = m = Math.max(m, this.d.getUint16(i * REC + 44, true) / 10);
  }
  /** where the ghost is `t` seconds after GO */
  at(t: number): BikeState {
    const ms = Math.max(0, t * 1000);
    while (this.next < this.n && (this.next * 1000) / HZ <= ms + 400) {
      const q = (this.next * 1000) / HZ;
      this.rider.push(this.d, this.next * REC, q, q);
      this.next++;
    }
    this.rider.sample(ms + this.rider.lag, this.state);
    // it rolls out of the picture after the line instead of standing there
    if (this.next >= this.n && t > this.run.time + 1.5) this.state.mode = RiderMode.FINISHED;
    return this.state;
  }
  /** seconds the ghost needed to get this far */
  timeAt(progress: number): number | null {
    if (progress <= 1 || !this.n || progress > this.reach[this.n - 1]) return null;
    let a = 0;
    let b = this.n - 1;
    while (a < b) {
      const m = (a + b) >> 1;
      if (this.reach[m] < progress) a = m + 1;
      else b = m;
    }
    if (a === 0) return 0;
    const f = (progress - this.reach[a - 1]) / Math.max(0.01, this.reach[a] - this.reach[a - 1]);
    return (a - 1 + f) / HZ;
  }
}

const through = async (b: Uint8Array, s: { readable: ReadableStream; writable: WritableStream }, max: number) => {
  const w = s.writable.getWriter();
  void w.write(b as unknown as ArrayBuffer).catch(() => {});
  void w.close().catch(() => {});
  const r = s.readable.getReader();
  const out: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await r.read();
    if (done) break;
    n += value.length;
    // a tiny file can unpack into gigabytes
    if (n > max) throw new Error('too big');
    out.push(value);
  }
  const all = new Uint8Array(n);
  let at = 0;
  for (const q of out) {
    all.set(q, at);
    at += q.length;
  }
  return all;
};

/** u8 version, u16 length of the header, header as JSON, records; all of it compressed */
export async function packRun(r: Run): Promise<Uint8Array | null> {
  const head = new TextEncoder().encode(JSON.stringify({ track: r.track, mark: markOf(r.track), name: r.name, look: r.look, time: r.time }));
  const b = new Uint8Array(3 + head.length + r.recs.length);
  b[0] = 1;
  new DataView(b.buffer).setUint16(1, head.length, true);
  b.set(head, 3);
  b.set(r.recs, 3 + head.length);
  const z = await through(b, new CompressionStream('deflate-raw'), 1 << 24);
  return z.length <= MAX_GHOST ? z : null;
}
/** Anything may come from the internet: check every byte of it. A run on another layout of the course is no use either. */
export async function unpackRun(z: Uint8Array): Promise<Run | null> {
  try {
    const b = await through(z, new DecompressionStream('deflate-raw'), LONGEST * HZ * REC + 4096);
    if (b[0] !== 1) return null;
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const n = v.getUint16(1, true);
    const h = JSON.parse(new TextDecoder().decode(b.subarray(3, 3 + n))) as Record<string, unknown>;
    const recs = b.slice(3 + n);
    if (!isTrackId(h.track) || h.mark !== markOf(h.track) || typeof h.time !== 'number' || !(h.time > 20 && h.time < LONGEST) || recs.length % REC || recs.length < REC * HZ * 10) return null;
    const d = new DataView(recs.buffer);
    for (let o = 0; o < recs.length; o += REC) if (!validRecord(d, o)) return null;
    return { track: h.track, name: cleanName(h.name), look: cleanLook(h.look), time: h.time, recs };
  } catch {
    return null;
  }
}

const key = (track: string) => `gravity-feud:ghost:${track}`;
export async function saveGhost(z: Uint8Array, track: string) {
  try {
    localStorage.setItem(key(track), toBase64(z));
  } catch {
    // storage full or forbidden: the time still counts, only the ghost is lost
  }
}
export async function loadGhost(track: string): Promise<Run | null> {
  try {
    const t = localStorage.getItem(key(track));
    const z = t ? fromBase64(t, MAX_GHOST) : null;
    const r = z ? await unpackRun(z) : null;
    return r?.track === track ? r : null;
  } catch {
    return null;
  }
}
