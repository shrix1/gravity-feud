/** A simulated player: the real NetClient, and a stand-in for the game loop that rides a smooth curve instead of a mountain. */
import { WebSocket as Socket } from 'undici';
import { setQuat } from '../../shared/bike.ts';
import { newBikeState, RiderMode, type BikeState, type GameEvent, type RaceResult, type RiderLook } from '../../shared/types.ts';
import { NetClient, type RaceStart } from '../../src/net/client.ts';

export const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
export async function until(what: string, ok: () => unknown, ms = 10000): Promise<void> {
  const end = performance.now() + ms;
  while (!ok()) {
    if (performance.now() > end) throw new Error(`timed out waiting for: ${what}`);
    await wait(10);
  }
}

export const look = (name: string): RiderLook => ({ name, number: 7, primary: '#d8432b', secondary: '#1d1f24', accent: '#f2f2f0', bikeA: '#d8432b', bikeB: '#1d1f24', helmet: '#f2f2f0', rims: '#00ff88', tyres: 2, suspension: 0, frame: 2, shell: 1 });

/** where rider `slot` is `t` seconds after GO when it rides at `v` */
export function ride(s: BikeState, slot: number, t: number, v: number) {
  const d = Math.max(0, t) * v;
  s.id = slot;
  s.mode = t < 0 ? RiderMode.WAIT : RiderMode.RIDE;
  s.x = slot * 1.2 + 6 * Math.sin(d / 40);
  s.z = 11 + d;
  s.y = 500 - d * 0.2 + 0.8 * Math.sin(d / 12);
  const on = t < 0 ? 0 : v;
  s.vx = (6 / 40) * Math.cos(d / 40) * on;
  s.vz = on;
  s.vy = (-0.2 + (0.8 / 12) * Math.cos(d / 12)) * on;
  s.yaw = Math.atan2(s.vx, s.vz || 1);
  s.pitch = Math.atan2(s.vy, Math.max(1, Math.hypot(s.vx, s.vz)));
  s.roll = -0.2 * Math.sin(d / 40);
  setQuat(s);
  s.speed = Math.hypot(s.vx, s.vz);
  s.pedal = on ? 1 : 0;
  s.wheelF = s.wheelR = d / 0.37;
  s.crank = d / 4;
  s.progress = 11 + d;
}

export class Player {
  net: NetClient;
  name: string;
  start: RaceStart | null = null;
  states: BikeState[] = [];
  mine = new Set<number>();
  speed = 20;
  length = 420;
  autoLoad = true;
  running = true;
  notes: string[] = [];
  events: GameEvent[] = [];
  results: RaceResult[] | null = null;
  taken: { slots: number[]; last: (BikeState | null)[] }[] = [];
  released: number[][] = [];
  aborts: string[] = [];
  races = 0;
  /** seconds after GO at which this one crossed the line */
  finished = 0;
  /** distance already covered when this client took a rider over */
  private from: { t: number; d: number }[] = [];
  private done = new Set<number>();
  private loop: ReturnType<typeof setInterval>;

  constructor(base: string, name: string, storage: Storage | null = null) {
    this.name = name;
    this.net = new NetClient({ base, look: () => look(name), settings: () => ({ bots: 0 }), storage });
    this.net.onChange((_, note) => note && this.notes.push(note));
    this.net.onRace((s) => {
      this.races++;
      this.start = s;
      this.results = null;
      this.done.clear();
      this.states = s.slots.map((q) => newBikeState(q.slot));
      this.from = s.slots.map(() => ({ t: 0, d: 0 }));
      this.mine = new Set(s.slots.filter((q) => q.mine).map((q) => q.slot));
      if (this.autoLoad) this.load();
    });
    this.net.onTakeOver((slots, last) => {
      this.taken.push({ slots, last });
      slots.forEach((i, k) => {
        this.mine.add(i);
        this.done.delete(i);
        this.from[i] = { t: Math.max(0, this.net.raceTime()), d: last[k] ? last[k].progress - 11 : 0 };
      });
    });
    this.net.onRelease((slots) => {
      this.released.push(slots);
      for (const i of slots) this.mine.delete(i);
    });
    this.net.onEvent((e) => this.events.push(e));
    this.net.onResults((r) => (this.results = r));
    this.net.onAbort((w) => this.aborts.push(w));
    this.loop = setInterval(() => this.frame(), 16);
  }
  load() {
    this.net.reportLoaded({ length: this.length, floor: 5000 });
  }
  me(): BikeState {
    return this.states[this.start!.slot];
  }
  frame() {
    if (!this.start || !this.running || this.net.goTime === null) return;
    const t = this.net.raceTime();
    for (const s of this.states) {
      if (!this.mine.has(s.id)) {
        this.net.sample(s.id, s);
        continue;
      }
      const f = this.from[s.id];
      ride(s, s.id, t < 0 ? t : f.d / this.speed + (t - f.t), this.speed);
      if (s.progress >= this.length && t > 0) {
        s.mode = RiderMode.FINISHED;
        if (!this.done.has(s.id)) {
          this.done.add(s.id);
          if (s.id === this.start.slot) this.finished = t;
          this.net.sendEvent({ t: 'finish', id: s.id, place: 1, time: t });
        }
      }
    }
    this.net.sendStates(this.states, t);
  }
  /** as if the network cable had been pulled for a moment */
  cut() {
    (this.net as unknown as { ws: WebSocket }).ws.close(3001);
  }
  /** as if the browser had crashed: no goodbye, no reconnection */
  kill() {
    this.stop();
    const n = this.net as unknown as { ws: WebSocket | null; lost: () => void };
    n.lost = () => {};
    n.ws?.close(3002);
  }
  stop() {
    clearInterval(this.loop);
    this.running = false;
  }
  quit() {
    this.stop();
    this.net.leave();
  }
}

/** A socket without the client in front of it, to say things the client never would. */
export class Raw {
  ws: Socket;
  got: Record<string, any>[] = [];
  frames: ArrayBuffer[] = [];
  closed = 0;
  opened: Promise<boolean>;
  constructor(base: string, code: string, headers: Record<string, string> = {}) {
    this.ws = new Socket(`${base.replace('http', 'ws')}/api/ws/${code}`, { headers });
    this.ws.binaryType = 'arraybuffer';
    this.ws.addEventListener('message', (m: { data: unknown }) => {
      if (typeof m.data === 'string') m.data !== 'hb' && this.got.push(JSON.parse(m.data));
      else this.frames.push(m.data as ArrayBuffer);
    });
    this.ws.addEventListener('close', (e: { code: number }) => (this.closed = e.code));
    this.opened = new Promise((r) => {
      this.ws.addEventListener('open', () => r(true));
      this.ws.addEventListener('error', () => r(false));
    });
  }
  say(m: unknown) {
    this.ws.send(typeof m === 'string' ? m : JSON.stringify(m));
  }
  last(t: string) {
    return this.got.findLast((m) => m.t === t);
  }
  async hello(name: string, extra: Record<string, unknown> = {}) {
    await this.opened;
    this.say({ t: 'hello', v: 1, look: look(name), token: null, race: -1, settings: { bots: 0 }, ...extra });
    await until('welcome', () => this.last('welcome') || this.closed);
    return this.last('welcome')!;
  }
}
export const newRoom = async (base: string, isPublic = false): Promise<string> =>
  ((await (await fetch(`${base}/api/rooms`, { method: 'POST', body: JSON.stringify({ public: isPublic }) })).json()) as { code: string }).code;

export const bag = (): Storage => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) } as Storage;
};

/** a race that is on, with bots; the players are added to `all` */
export async function racing(base: string, all: Player[], names: string[], bots: number, length = 5000, setup = (_: Player) => {}): Promise<Player[]> {
  const list = names.map((n) => new Player(base, n, bag()));
  all.push(...list);
  const { code } = await list[0].net.create({ public: false });
  for (const p of list.slice(1)) await p.net.join(code);
  list[0].net.configure({ bots });
  for (const p of list) {
    p.length = length;
    setup(p);
  }
  list[0].net.start();
  await until('racing', () => list.every((p) => p.net.phase === 'racing'), 6000);
  await wait(500);
  return list;
}
export const slotOf = (p: Player) => p.start!.slot;
export const botsOf = (p: Player) => p.start!.slots.filter((s) => !s.human).map((s) => s.slot);
