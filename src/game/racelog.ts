/** What happened in a race: who was where all the way down, every flight, every blow. For the page after the race and for the challenges. */
import { clamp } from '../../shared/math.ts';
import type { Rider } from '../../shared/bike.ts';
import { type Daylight, type Difficulty, type GameEvent, type GameMode, type LandQuality, type RaceResult, RiderMode, Surf } from '../../shared/types.ts';
import type { World } from '../../shared/world.ts';

/** so many posts stand along the course; whoever comes by leaves his time there */
export const POSTS = 96;

export interface Flight {
  /** distance down the course where it began and ended, and the trail it began on (0 = the main one) */
  from: number;
  to: number;
  line: number;
  secs: number;
  /** over the ground */
  metres: number;
  quality: LandQuality;
  /** it began on planks */
  wood: boolean;
  /** what was shown in it, one by one; empty when the trick was lost */
  tricks: string[];
}
export interface Mark {
  kind: 'fall' | 'down';
  /** 0..1 along the course */
  at: number;
}
/** Everything about one rider's race that somebody could ask for afterwards. */
export interface Facts {
  track: string;
  mode: GameMode;
  light: Daylight;
  difficulty: Difficulty;
  /** how many started */
  riders: number;
  /** the time for a gold medal here, seconds; 0 = there is none */
  gold: number;
  /** the finish; both 0 until then */
  time: number;
  place: number;
  /** seconds ahead of the second, once the results are out */
  lead: number;
  /** when he came through each gate, and his place at the first one (0 = not there yet) */
  gates: number[];
  early: number;
  falls: number;
  /** blows landed and taken, and rivals floored */
  given: number;
  taken: number;
  downs: number;
  /** as the instruments show it, m/s */
  topSpeed: number;
  score: number;
  /** the trick that gave the most points */
  best: { name: string; points: number };
  /** how many tricks were landed */
  tricks: number;
  flights: Flight[];
  smashed: number;
  /** rode through a stream */
  wet: boolean;
  /** share of every trail beside the main one that he has ridden, 0..1 */
  detours: number[];
  marks: Mark[];
  /** speed at every post, m/s; as many as he has passed */
  speeds: number[];
  /** holes in the mountain and the ends of roofs on the main trail, metres */
  chasms: { a: number; b: number }[];
  roofs: number[];
}

interface Line {
  /** seconds at every post */
  passed: Float32Array;
  next: number;
}
interface Watched {
  id: number;
  facts: Facts;
  up: { x: number; z: number; s: number; line: number; wood: boolean } | null;
  /** where he has been on every side trail: from, to */
  side: { a: number; b: number }[];
}

export class RaceLog {
  private readonly world: World;
  private readonly lines: Line[];
  readonly mine: Watched[];
  private readonly posts: Float32Array;

  constructor(world: World, riders: number, mine: number[], about: Pick<Facts, 'mode' | 'light' | 'difficulty' | 'gold'>) {
    this.world = world;
    this.posts = Float32Array.from({ length: POSTS }, (_, k) => ((k + 1) / POSTS) * world.finishS);
    this.lines = Array.from({ length: riders }, () => ({ passed: new Float32Array(POSTS).fill(Infinity), next: 0 }));
    const chasms: Facts['chasms'] = [];
    const roofs: number[] = [];
    for (const p of world.lines[0].feats) {
      if (p.f.k === 'chasm') chasms.push({ a: p.s - p.f.w / 2, b: p.s + p.f.w / 2 });
      if (p.f.k === 'deck' && p.f.open) roofs.push(p.s + p.f.len);
    }
    chasms.sort((a, b) => a.a - b.a);
    this.mine = mine.map((id) => ({
      id,
      up: null,
      side: world.lines.map(() => ({ a: Infinity, b: -Infinity })),
      facts: {
        track: world.def.id, ...about, riders, time: 0, place: 0, lead: 0, gates: [], early: 0, falls: 0, given: 0, taken: 0, downs: 0, topSpeed: 0, score: 0,
        best: { name: '', points: 0 }, tricks: 0, flights: [], smashed: 0, wet: false, detours: world.lines.slice(1).map(() => 0), marks: [], speeds: [], chasms, roofs,
      },
    }));
  }

  /** Every picture of the race. `t`: seconds since GO. */
  tick(riders: readonly Rider[], t: number) {
    if (t <= 0) return;
    for (let i = 0; i < this.lines.length; i++) {
      const l = this.lines[i];
      const s = riders[i]?.s;
      while (s && l.next < POSTS && s.progress >= this.posts[l.next]) l.passed[l.next++] = s.finishTime > 0 ? Math.min(t, s.finishTime) : t;
    }
    for (const m of this.mine) {
      const s = riders[m.id].s;
      const f = m.facts;
      const v = Math.hypot(s.vx, s.vz);
      while (f.speeds.length < this.lines[m.id].next) f.speeds.push(v);
      if (s.mode === RiderMode.FINISHED || s.mode === RiderMode.CRASH) continue;
      f.topSpeed = Math.max(f.topSpeed, v);
      f.score = s.score;
      if (s.line > 0) {
        const q = m.side[s.line];
        const L = this.world.lines[s.line];
        q.a = Math.min(q.a, s.progress);
        q.b = Math.max(q.b, s.progress);
        f.detours[s.line - 1] = clamp((q.b - q.a) / Math.max(1, L.to - L.from), 0, 1);
      }
      if (!f.wet && (s.onF || s.onR) && s.surface === Surf.MUD && s.line === 0) f.wet = this.world.creeks.some((c) => Math.abs(c.s - s.progress) < c.hw + 1.5);
    }
  }

  /**
   * Whatever happened, right after it did. `claim`: online, a blow by one of us at somebody another machine looks after; what became of
   * it comes from there and is counted then. Returns whether it changed anything about one of our own riders.
   */
  event(e: GameEvent, riders: readonly Rider[], place: (id: number) => number, claim = false): boolean {
    if (!('id' in e) || claim) return false;
    let own = false;
    for (const m of this.mine) {
      const f = m.facts;
      const s = riders[m.id].s;
      if (e.t === 'hit' && e.by === m.id && e.id !== m.id) {
        f.given++;
        if (e.down) {
          f.downs++;
          this.mark(m, 'down', s.progress);
        }
        own = true;
      }
      if (e.id !== m.id) continue;
      own = true;
      if (e.t === 'takeoff') m.up = { x: s.x, z: s.z, s: s.progress, line: s.line, wood: s.surface === Surf.WOOD };
      else if (e.t === 'land') {
        const up = m.up;
        m.up = null;
        if (up) f.flights.push({ from: up.s, to: s.progress, line: up.line, secs: e.airTime, metres: Math.hypot(s.x - up.x, s.z - up.z), quality: e.quality, wood: up.wood, tricks: [] });
      } else if (e.t === 'trick') {
        const q = f.flights.at(-1);
        if (q) q.tricks = e.name.split(' + ');
        f.tricks++;
        if (e.points > f.best.points) f.best = { name: e.name, points: e.points };
      } else if (e.t === 'crash') {
        m.up = null;
        // asking to be put back on the trail is not a fall
        if (e.cause !== 'reset') {
          f.falls++;
          this.mark(m, 'fall', s.progress);
        }
      } else if (e.t === 'hit') f.taken++;
      else if (e.t === 'smash') f.smashed++;
      else if (e.t === 'checkpoint') {
        if (!f.gates.length) f.early = place(m.id);
        f.gates[e.index - 1] = e.time;
      } else if (e.t === 'finish') {
        f.time = e.time;
        f.place = e.place;
        f.score = s.score;
      }
    }
    return own;
  }
  private mark(m: Watched, kind: Mark['kind'], s: number) {
    m.facts.marks.push({ kind, at: clamp(s / this.world.finishS, 0, 1) });
  }

  /** The official results are out: they know the order at the line, and how far behind the second was. */
  close(list: readonly RaceResult[]) {
    for (const m of this.mine) {
      const r = list.find((q) => q.id === m.id);
      if (!r || !(r.time > 0)) continue;
      const f = m.facts;
      f.time = r.time;
      f.place = r.place;
      const second = list.find((q) => q.place === 2);
      f.lead = r.place === 1 && second && second.time > 0 ? second.time - r.time : 0;
    }
  }

  /** The place of every rider at every post. Those who never got there stand behind the others, in the order of the results. */
  places(list: readonly RaceResult[]): number[][] {
    const n = this.lines.length;
    const last = (i: number) => list.find((r) => r.id === i)?.place ?? n;
    const out = Array.from({ length: n }, () => new Array<number>(POSTS));
    const order = Array.from({ length: n }, (_, i) => i);
    for (let k = 0; k < POSTS; k++) {
      const t = (i: number) => this.lines[i].passed[k];
      // at the line itself the results have the last word
      if (k === POSTS - 1) order.sort((a, b) => last(a) - last(b));
      else order.sort((a, b) => (t(a) === t(b) ? last(a) - last(b) : t(a) - t(b)));
      order.forEach((i, p) => (out[i][k] = p + 1));
    }
    return out;
  }
}

/** Seconds spent between the gates, the way to the finish last; fewer than there are when a gate was missed. */
export function sectors(gates: readonly number[], time: number, n: number): number[] {
  const out: number[] = [];
  let was = 0;
  for (let k = 0; k <= n; k++) {
    const t = k < n ? gates[k] : time;
    if (!(t > was)) return [];
    out.push(t - was);
    was = t;
  }
  return out;
}
