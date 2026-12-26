/**
 * Online play, seen from the game. One NetClient lives as long as the page; it implements NetApi for the menus and gives the
 * game loop the race. No framework, no DOM apart from WebSocket, fetch and (optional) sessionStorage.
 *
 * Words: a SEAT is a person's place in the room (0..7, RoomView.players[].slot). A SLOT is a rider in the race that is on, and is
 * the index into Sim.riders and BikeState.id. Seats and slots are different numbers.
 *
 * Every rider is simulated by exactly one client, its owner: people own themselves, the host owns the bots. The server may move
 * riders to another owner at any time (somebody drops out, comes back, or puts the tab in the background).
 *
 *   const net = new NetClient({ look: () => profile.look, settings: () => ({ track, bots, difficulty, fighting }) });
 *
 *   net.onRace((start) => {                        // everybody gets this when a race begins; load the track, then report
 *     sim = new Sim(world, { mode: 'race', difficulty: start.difficulty, fighting: start.fighting, seed: start.seed,
 *                            riders: start.slots.map((s) => s.kind), names: start.slots.map((s) => s.name) });
 *     start.slots.forEach((_, i) => (sim.remote[i] = !net.owns(i))); // ask now: riders may have moved while the track was loading
 *     net.reportLoaded({ length: world.finishS, floor: 75000 });
 *   });
 *   net.onGo(() => sim.startCountdown(-net.raceTime()));       // about 4 s before GO
 *   net.onTakeOver((slots, last) => ...);                      // simulate these from now on, starting at last[i]
 *   net.onRelease((slots) => slots.forEach((i) => (sim.remote[i] = true)));
 *   net.onEvent((e) => {
 *     if (e.t === 'hit' && net.owns(e.id)) sim.takeHit(e.id, e.by, e.weapon, e.side);  // a claim: apply it to our rider
 *     else if (e.t === 'hit' && net.owns(e.by) && e.down) sim.reward(e.by, e.weapon, true); // our blow floored somebody
 *     showEvent(e);
 *   });
 *   net.onResults((list) => ui.results(list, ...));
 *
 *   function frame() {
 *     for (const r of sim.riders) if (sim.remote[r.s.id]) net.sample(r.s.id, r.s);
 *     while (sim.time < net.raceTime()) sim.step();            // limit the number of steps after a long pause
 *     for (const e of sim.takeEvents()) { net.sendEvent(e); showEvent(e); }
 *     net.sendStates(sim.riders.map((r) => r.s), sim.time);    // call every frame, it sends about 13 times a second
 *   }
 *
 * All events of the Sim can be passed to sendEvent: what is not ours or not for the network is dropped there.
 */
import type { NetApi, RoomView } from '../ui/api.ts';
import {
  cleanCode, cleanText, Close, fromBase64, HEARTBEAT, MAX_BINARY, MAX_FRAME_EVENTS, parseServerMsg, PROTOCOL, readRecord, readSnapshot, REC, SEND_HZ,
  writeStateFrame, HEAD, type ClientMsg, type RecordFlags, type RoomSettings, type ServerMsg, type WireRace, type WireRoom,
} from '../../shared/protocol.ts';
import { newBikeState, RiderMode, type BikeState, type Difficulty, type GameEvent, type RaceResult, type RiderLook } from '../../shared/types.ts';
import { ClockSync } from './clock.ts';
import { RemoteRider } from './remote.ts';

export interface NetOptions {
  /** who I am; read whenever a room is entered */
  look: () => RiderLook;
  /** what a room I open starts with */
  settings?: () => Partial<Pick<RoomSettings, 'track' | 'bots' | 'difficulty' | 'fighting'>>;
  /** origin of the server, default: where the page came from */
  base?: string;
  /** a second door to the same rooms, closer to some people (src/start.js); the first one is taken when it does not open */
  door?: string;
  /** keeps the seat across a page reload; default sessionStorage, null = off */
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
}

export interface RaceSlot {
  slot: number;
  /** what Sim wants to know: 'human' = me, 'bot' = a computer rider I simulate, 'remote' = comes from the network */
  kind: 'human' | 'bot' | 'remote';
  /** a person, wherever they are */
  human: boolean;
  /** simulated here at the moment. False for my own rider only when I come back into a running race: onTakeOver follows. */
  mine: boolean;
  /** seat of the person, -1 for bots */
  seat: number;
  /** seat of whoever simulates it */
  owner: number;
  name: string;
  look: RiderLook;
}
export interface RaceStart {
  race: number;
  track: string;
  seed: number;
  difficulty: Difficulty;
  fighting: boolean;
  /** my own rider */
  slot: number;
  slots: RaceSlot[];
  /** I reloaded the page in the middle of this race */
  resumed: boolean;
}
/** RoomView plus what only the network knows. */
export interface NetRoom extends RoomView {
  /** local time (performance.now) at which the race starts by itself */
  autoStartAt: number | null;
  /** seats of people whose connection is gone but who may come back */
  away: number[];
  /** seats of people in the race that is on */
  racing: number[];
}

const SEND_MS = 1000 / SEND_HZ;
/** ms between frames while nothing of ours moves */
const IDLE_MS = 400;
/** ms before each attempt; together less than the 25 s for which the server keeps a seat */
const RETRY = [0, 300, 700, 1500, 2500, 3000, 3000, 3000, 3000, 3000];
const MESSAGES = {
  offline: 'The game server cannot be reached.',
  code: 'A room code has four letters, like BKRT.',
  lost: 'Connection lost, reconnecting…',
};

type Fn<A extends unknown[]> = (...a: A) => void;
class Hook<A extends unknown[]> {
  private list = new Set<Fn<A>>();
  on = (fn: Fn<A>) => {
    this.list.add(fn);
    return () => void this.list.delete(fn);
  };
  fire(...a: A) {
    for (const f of [...this.list]) {
      try {
        f(...a);
      } catch (e) {
        // a mistake in the game must not take the connection down
        console.error(e);
      }
    }
  }
}

interface Sent {
  x: number;
  y: number;
  z: number;
  at: number;
  mode: RiderMode;
  wheelF: number;
  wheelR: number;
  f: RecordFlags;
}
interface Running {
  wire: WireRace;
  start: RaceStart;
  loaded: boolean;
  goAt: number | null;
  finish: number[];
}

export class NetClient implements NetApi {
  room: NetRoom | null = null;

  /** a race begins, or I came back to one: load it and call reportLoaded() */
  readonly onRace: (fn: (start: RaceStart) => void) => () => void;
  /** GO is fixed: goTime is set and raceTime() counts up to 0 */
  readonly onGo: (fn: (goTime: number) => void) => () => void;
  /** simulate these riders from now on; null = has not moved since the start grid */
  readonly onTakeOver: (fn: (slots: number[], last: (BikeState | null)[]) => void) => () => void;
  /** stop simulating these riders, use sample() */
  readonly onRelease: (fn: (slots: number[]) => void) => () => void;
  /** something happened to somebody else's rider, or somebody hit one of mine; finishes come for everybody, with the official place */
  readonly onEvent: (fn: (e: GameEvent) => void) => () => void;
  readonly onResults: (fn: (list: RaceResult[]) => void) => () => void;
  /** I am out of the race although it is not over: left, or gone for too long */
  readonly onAbort: (fn: (why: string) => void) => () => void;

  private o: NetOptions;
  private base: string;
  private door: string;
  /** how often the second door stayed shut while the first one opened */
  private shut = 0;
  private storage: NetOptions['storage'];
  private ws: WebSocket | null = null;
  private code = '';
  private token: string | null = null;
  private seat = -1;
  private clock: ClockSync;
  private race: Running | null = null;
  private riders: RemoteRider[] = [];
  private sent: (Sent | null)[] = [];
  private info = { len: 0, floor: 0 };
  /** back in a running race after a reload: my riders are not mine until onTakeOver */
  private waiting = false;
  private pending = new Map<number, BikeState | null>();
  private outbox: GameEvent[] = [];
  private inbox: { e: GameEvent; at: number; due: number }[] = [];
  /** finishes the server has not confirmed yet */
  private unconfirmed = new Map<number, { e: GameEvent; tries: number; next: number }>();
  private urgent = false;
  private nextSend = 0;
  private lastSend = 0;
  private lastTime = -Infinity;
  private heard = 0;
  /** when the oldest question that is still without an answer went out */
  private asked = 0;
  private nextPing = 0;
  private beat = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private retries = 0;
  private lostAt = 0;

  private change = new Hook<[NetRoom | null, string?]>();
  private raceHook = new Hook<[RaceStart]>();
  private goHook = new Hook<[number]>();
  private takeHook = new Hook<[number[], (BikeState | null)[]]>();
  private releaseHook = new Hook<[number[]]>();
  private eventHook = new Hook<[GameEvent]>();
  private resultsHook = new Hook<[RaceResult[]]>();
  private abortHook = new Hook<[string]>();

  /** what went over the wire, for the network test and a debug panel */
  readonly traffic = { out: 0, outBytes: 0, in: 0, inBytes: 0 };

  constructor(o: NetOptions) {
    this.o = o;
    this.base = (o.base ?? globalThis.location?.origin ?? '').replace(/\/$/, '');
    this.door = (o.door ?? '').replace(/\/$/, '');
    let st = o.storage;
    if (st === undefined) {
      try {
        st = globalThis.sessionStorage;
      } catch {
        st = null;
      }
    }
    this.storage = st;
    this.clock = new ClockSync(() => performance.now());
    this.onRace = this.raceHook.on;
    this.onGo = this.goHook.on;
    this.onTakeOver = this.takeHook.on;
    this.onRelease = this.releaseHook.on;
    this.onEvent = this.eventHook.on;
    this.onResults = this.resultsHook.on;
    this.onAbort = this.abortHook.on;
  }

  // ------------------------------------------------------------------ NetApi, for the menus
  /** counts the attempts to get into a room: one that was called off or overtaken must not touch the connection any more */
  private turn = 0;
  async create(opts: { public: boolean }): Promise<RoomView> {
    const my = ++this.turn;
    return this.enter(await this.ask('/api/rooms', { public: opts.public }), my);
  }

  async join(code: string): Promise<RoomView> {
    const c = cleanCode(code);
    if (!c) throw new Error(MESSAGES.code);
    return this.enter(c, ++this.turn);
  }

  async quickMatch(): Promise<RoomView> {
    const avoid: string[] = [];
    const my = ++this.turn;
    for (;;) {
      const code = await this.ask('/api/quick', { avoid });
      try {
        return await this.enter(code, my);
      } catch (e) {
        // somebody was quicker: try the next room
        if (my !== this.turn || avoid.push(code) >= 3) throw e;
      }
    }
  }

  leave() {
    this.turn++;
    const had = this.room !== null;
    this.post({ t: 'bye' });
    this.reset('left');
    if (had) this.change.fire(null);
  }

  setReady(on: boolean) {
    this.post({ t: 'ready', on });
  }

  configure(c: Partial<Pick<RoomView, 'track' | 'bots' | 'difficulty' | 'fighting' | 'public'>>) {
    this.post({ t: 'cfg', c });
  }

  start() {
    this.post({ t: 'start' });
  }

  onChange(fn: (room: RoomView | null, note?: string) => void): () => void {
    return this.change.on(fn);
  }

  shareUrl(): string {
    return this.code ? `${this.base}/?room=${this.code}` : this.base;
  }

  // ------------------------------------------------------------------ for the game loop
  get connected(): boolean {
    return this.ws !== null && this.ws.readyState === 1 && this.seat >= 0;
  }
  /** like room.phase, but turns to 'racing' exactly at GO */
  get phase(): RoomView['phase'] | null {
    const p = this.room?.phase ?? null;
    return p === 'countdown' && this.race && this.raceTime() >= 0 ? 'racing' : p;
  }
  /** my rider in the race that is on, -1 = not taking part */
  get slot(): number {
    return this.race?.start.slot ?? -1;
  }
  /** ms, the server's clock */
  serverNow(): number {
    return this.clock.now();
  }
  /** when GO is, on the server's clock; null while loading */
  get goTime(): number | null {
    return this.race?.goAt ?? null;
  }
  /** seconds since GO, negative during the countdown, -Infinity while there is no GO time */
  raceTime(): number {
    return this.race?.goAt == null ? -Infinity : (this.clock.now() - this.race.goAt) / 1000;
  }
  /** round trip in ms, 0 = unknown */
  get ping(): number {
    return Math.round(this.clock.rtt);
  }
  /** Is this rider simulated here at the moment? */
  owns(slot: number): boolean {
    return this.seat >= 0 && !this.waiting && this.race?.wire.riders[slot]?.owner === this.seat;
  }

  /** The track is built and the game could start. `length`: metres to the finish line; `floor`: fastest believable time in ms. */
  reportLoaded(info: { length: number; floor?: number }) {
    const r = this.race;
    if (!r || r.loaded) return;
    r.loaded = true;
    this.info = { len: info.length, floor: info.floor ?? 0 };
    this.post({ t: 'loaded', race: r.wire.n, ...this.info });
    this.hand();
  }

  /**
   * Call every frame with all riders; only mine are sent, about 13 times a second. `time`: the Sim's clock in seconds since GO, which
   * is more exact than the moment of the call.
   */
  sendStates(states: readonly BikeState[], time?: number) {
    const now = performance.now();
    this.deliver(now);
    const r = this.race;
    if (!r || r.goAt === null || !r.loaded) return;
    let moving = false;
    for (const s of states) {
      if (!this.owns(s.id)) continue;
      if (this.watch(s, now)) moving = true;
    }
    for (const u of this.unconfirmed.values())
      if (now >= u.next && u.tries < 6 && this.connected) {
        u.tries++;
        u.next = now + 1200;
        this.outbox.push(u.e);
        this.urgent = true;
      }
    if (!this.connected || this.ws!.bufferedAmount > 8192) return;
    if (this.urgent ? now < this.lastSend + 25 : now < this.nextSend) return;
    const t = time === undefined ? this.raceTime() * 1000 : time * 1000;
    const mine: { slot: number; s: BikeState; f: RecordFlags }[] = [];
    if (t > this.lastTime) for (const s of states) if (this.owns(s.id)) mine.push({ slot: s.id, s, f: this.lock(s) });
    const events = this.pack(MAX_BINARY - HEAD - mine.length * REC);
    if (!mine.length && !events.length) return;
    this.raw(writeStateFrame(r.wire.n, t, mine, events));
    if (mine.length) this.lastTime = t;
    this.lastSend = now;
    this.urgent = false;
    // keep the average rate although screen frames do not fall on the exact moment; an early frame for a hit moves the schedule
    const step = moving && t > -300 ? SEND_MS : IDLE_MS;
    const late = now - this.nextSend;
    this.nextSend = late >= 0 && late < step / 2 ? this.nextSend + step : now + step;
  }

  /** Pass on what happened to my riders, including hits they landed on others. Everything else is ignored. */
  sendEvent(e: GameEvent) {
    // (good riding is only told to whoever did it; what it gives, points, sprint and speed, is in the states)
    if (!this.race || e.t === 'countdown' || e.t === 'go' || e.t === 'flow') return;
    if (!this.owns(e.id) && !(e.t === 'hit' && this.owns(e.by))) return;
    if (e.t === 'finish') {
      this.unconfirmed.set(e.id, { e, tries: 0, next: 0 });
      return;
    }
    if (this.outbox.length >= 64) this.outbox.shift();
    this.outbox.push(e);
    if (e.t === 'hit' || e.t === 'throw') this.urgent = true;
  }

  /** Fill `out` with a rider simulated elsewhere, as of now. False (and `out` untouched) while nothing is known, or if it is mine. */
  sample(slot: number, out: BikeState): boolean {
    const r = this.race;
    if (!r || r.goAt === null || this.owns(slot) || !this.riders[slot]) return false;
    if (!this.riders[slot].sample(this.clock.now() - r.goAt, out)) return false;
    out.id = slot;
    out.finishTime = r.finish[slot];
    return true;
  }
  /** how old the state is that sample() gave, in seconds */
  age(slot: number): number {
    const r = this.race;
    const q = this.riders[slot];
    if (!r || r.goAt === null || !q || !Number.isFinite(q.shownTime)) return 0;
    return Math.max(0, this.clock.now() - r.goAt - q.shownTime) / 1000;
  }
  /** playback delay of a remote rider in ms, for a debug panel */
  lag(slot: number): number {
    return this.riders[slot]?.lag ?? 0;
  }

  // ------------------------------------------------------------------ what my riders do between two frames
  /** Notices jumps; true if the rider is on the move. */
  private watch(s: BikeState, now: number): boolean {
    let q = this.sent[s.id];
    if (!q) {
      q = this.sent[s.id] = { x: s.x, y: s.y, z: s.z, at: now, mode: s.mode, wheelF: s.wheelF, wheelR: s.wheelR, f: { jump: false, locked: false } };
    } else {
      const v = Math.hypot(s.vx, s.vy, s.vz);
      const d = Math.hypot(s.x - q.x, s.y - q.y, s.z - q.z);
      if (d > (v * (now - q.at)) / 500 + 2 || (q.mode === RiderMode.CRASH && s.mode !== RiderMode.CRASH)) q.f.jump = !q.f.jump;
      q.x = s.x;
      q.y = s.y;
      q.z = s.z;
      q.at = now;
      q.mode = s.mode;
    }
    return s.mode === RiderMode.CRASH || s.mode === RiderMode.AIR || Math.hypot(s.vx, s.vy, s.vz) > 0.3;
  }
  private lock(s: BikeState): RecordFlags {
    const q = this.sent[s.id]!;
    const front = Math.abs(s.wheelF - q.wheelF);
    q.f.locked = front > 0.5 && Math.abs(s.wheelR - q.wheelR) < front * 0.3;
    q.wheelF = s.wheelF;
    q.wheelR = s.wheelR;
    return q.f;
  }
  /** As many waiting events as fit into the frame. */
  private pack(room: number): GameEvent[] {
    let n = 0;
    let size = 2;
    while (n < this.outbox.length && n < MAX_FRAME_EVENTS) {
      // characters are bytes here: the only text in events, names of tricks, is plain ASCII
      size += JSON.stringify(this.outbox[n]).length + 1;
      if (size > room) break;
      n++;
    }
    return this.outbox.splice(0, n);
  }

  // ------------------------------------------------------------------ connection
  private async ask(path: string, body: unknown): Promise<string> {
    let r: Response;
    try {
      r = await fetch(this.base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    } catch {
      throw new Error(MESSAGES.offline);
    }
    const v = (await r.json().catch(() => null)) as { code?: unknown; error?: unknown } | null;
    const code = cleanCode(v?.code);
    if (!code) throw new Error(cleanText(v?.error, 120) || MESSAGES.offline);
    return code;
  }

  private async enter(code: string, my: number): Promise<RoomView> {
    if (my !== this.turn) throw new Error('Called off');
    if (this.room || this.ws) {
      this.post({ t: 'bye' });
      this.reset('left');
    }
    this.code = code;
    this.token = this.recall(code);
    try {
      await this.open();
    } catch (e) {
      if (my === this.turn) this.reset('');
      throw e;
    }
    return this.room!;
  }

  /** One attempt, by the closer door first; resolves when the server has given us a seat. */
  private async open(): Promise<void> {
    if (!this.door) return this.knock(this.base, 10000);
    const { turn, code } = this;
    try {
      return await this.knock(this.door, 4000);
    } catch (e) {
      // the server itself has said no, or the player has gone elsewhere in the meantime
      if ((e as { final?: boolean }).final || turn !== this.turn || code !== this.code) throw e;
    }
    await this.knock(this.base, 10000);
    // Twice is no accident. (If this door had not opened either, the line would have been down, and the other one could not help it.)
    if (++this.shut > 1) this.door = '';
  }
  private knock(at: string, ms: number): Promise<void> {
    return new Promise((resolve, reject) => {
      let settled = false;
      const ws = new WebSocket(`${at.replace(/^http/, 'ws')}/api/ws/${this.code}`);
      ws.binaryType = 'arraybuffer';
      this.ws = ws;
      const fail = (msg: string, final: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(limit);
        ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
        ws.close();
        if (this.ws === ws) this.ws = null;
        reject(Object.assign(new Error(msg), { final }));
      };
      const limit = setTimeout(() => fail(MESSAGES.offline, false), ms);
      ws.onopen = () => {
        const s = this.o.settings?.() ?? {};
        this.post({ t: 'hello', v: PROTOCOL, look: this.o.look(), token: this.token, race: this.race?.loaded ? this.race.wire.n : -1, settings: s });
      };
      ws.onerror = () => fail(MESSAGES.offline, false);
      ws.onclose = () => fail(MESSAGES.offline, false);
      ws.onmessage = (m) => {
        const msg = typeof m.data === 'string' ? parseServerMsg(m.data) : null;
        if (msg?.t === 'error') fail(cleanText(msg.msg, 120), true);
        if (msg?.t !== 'welcome') return;
        settled = true;
        clearTimeout(limit);
        ws.onerror = null;
        ws.onclose = (e) => this.lost(ws, e.code);
        ws.onmessage = (q) => this.receive(q.data);
        this.traffic.in++;
        this.welcome(msg);
        resolve();
      };
    });
  }

  private welcome(m: Extract<ServerMsg, { t: 'welcome' }>) {
    const again = this.lostAt > 0;
    this.lostAt = 0;
    this.retries = 0;
    this.seat = m.seat;
    this.token = m.token;
    this.remember(m.token);
    this.heard = performance.now();
    this.nextPing = 0;
    this.beat = 0;
    // a finish told to a dead line was heard by nobody: all tries start again
    for (const u of this.unconfirmed.values()) u.tries = u.next = 0;
    this.burst();
    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(() => this.tend(), 1000);
    this.setRoom(m.room, again ? 'Connected again' : undefined);
    const old = this.race;
    if (m.race) {
      if (old?.wire.n === m.race.n) {
        // the race went on without us for a moment; if riders have changed hands, `own` follows
        this.owners(m.race.riders.map((q) => q.owner), {});
        if (old.loaded) this.post({ t: 'loaded', race: old.wire.n, ...this.info });
        if (old.goAt === null && m.race.goAt !== null) {
          old.goAt = m.race.goAt;
          this.goHook.fire(old.goAt);
        }
      } else this.begin(m.race, m.back);
    } else if (old && m.room.phase !== 'results') this.drop(m.back ? 'The race is over.' : 'You were away for too long.');
  }

  private lost(ws: WebSocket, code: number) {
    if (this.ws !== ws) return;
    this.ws = null;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    const final = code === Close.REFUSED ? 'The room is closed.' : code === Close.BYE ? 'The room was closed.' : code === Close.REPLACED ? 'The game was opened in another tab.' : code === Close.FLOOD || code === Close.TOO_BIG ? 'The server closed the connection.' : '';
    if (final) return this.fail(final);
    this.lostAt = performance.now();
    this.change.fire(this.room, MESSAGES.lost);
    this.again();
  }
  private again() {
    if (this.retries >= RETRY.length) return this.fail('The connection could not be restored.');
    const wait = RETRY[this.retries++] * (0.8 + Math.random() * 0.4);
    this.retry = setTimeout(() => {
      this.retry = null;
      this.open().catch((e: Error & { final?: boolean }) => (e.final ? this.fail(e.message) : this.lostAt && this.again()));
    }, wait);
  }
  private fail(why: string) {
    this.reset(why);
    this.change.fire(null, why);
  }
  /** Back to "not in a room". */
  private reset(why: string) {
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
      ws.close(1000);
    }
    if (this.timer) clearInterval(this.timer);
    if (this.retry) clearTimeout(this.retry);
    this.timer = this.retry = null;
    this.forget();
    this.token = null;
    this.lostAt = 0;
    this.retries = 0;
    this.code = '';
    this.seat = -1;
    this.room = null;
    this.drop(why);
  }
  private drop(why: string) {
    const had = this.race;
    this.race = null;
    this.riders = [];
    this.outbox = [];
    this.inbox = [];
    this.unconfirmed.clear();
    this.pending.clear();
    this.waiting = false;
    if (had && why) this.abortHook.fire(why);
  }

  /** Once a second: ping, and notice a connection that is dead without having been closed. */
  private tend() {
    const now = performance.now();
    const p = this.room?.phase;
    const busy = p === 'countdown' || p === 'racing' || p === 'loading';
    const answered = this.heard >= this.asked;
    if (this.race && busy) {
      if (now > this.nextPing) {
        this.nextPing = now + 5000;
        if (answered) this.asked = now;
        this.pingOnce();
      }
      this.beat = 0;
    } else if (!this.beat) this.beat = now + 20000;
    else if (now > this.beat) {
      this.beat = now + 20000;
      if (answered) this.asked = now;
      // answered without waking the room
      this.raw(HEARTBEAT);
    }
    // a hidden tab gets here once a minute: silence alone means nothing there, a question without an answer does
    if (now - this.heard > (this.race && busy ? 7000 : 30000) && this.asked > this.heard && now - this.asked > 2000) {
      const ws = this.ws!;
      ws.onmessage = ws.onclose = null;
      ws.close();
      this.lost(ws, 1006);
    }
    this.deliver(now);
  }
  private pingOnce() {
    this.post({ t: 'ping', c: performance.now(), r: Math.round(this.clock.rtt) });
  }
  private burst() {
    const ws = this.ws;
    for (let i = 0; i < 6; i++) setTimeout(() => this.ws === ws && ws && this.pingOnce(), i * 130);
  }

  private post(m: ClientMsg) {
    this.raw(JSON.stringify(m));
  }
  private raw(data: string | Uint8Array) {
    if (this.ws?.readyState !== 1) return;
    this.traffic.out++;
    this.traffic.outBytes += data.length;
    this.ws.send(data as string);
  }

  private recall(code: string): string | null {
    try {
      const v = JSON.parse(this.storage?.getItem('gf-seat') ?? 'null') as { code: string; token: string } | null;
      return v?.code === code ? v.token : null;
    } catch {
      return null;
    }
  }
  private remember(token: string) {
    try {
      this.storage?.setItem('gf-seat', JSON.stringify({ code: this.code, token }));
    } catch {
      // private mode: a reload simply loses the seat
    }
  }
  private forget() {
    try {
      this.storage?.removeItem('gf-seat');
    } catch {
      // see above
    }
  }
  /** Code of a room this tab was in before it was reloaded, or null: offer to join() it again. */
  get unfinished(): string | null {
    try {
      return cleanCode((JSON.parse(this.storage?.getItem('gf-seat') ?? 'null') as { code?: unknown } | null)?.code);
    } catch {
      return null;
    }
  }

  // ------------------------------------------------------------------ messages from the server
  private receive(data: unknown) {
    const now = performance.now();
    this.heard = now;
    this.traffic.in++;
    try {
      if (typeof data === 'string') {
        this.traffic.inBytes += data.length;
        if (data === HEARTBEAT) return;
        const m = parseServerMsg(data);
        if (m) this.message(m, now);
      } else if (data instanceof ArrayBuffer) {
        this.traffic.inBytes += data.byteLength;
        const r = this.race;
        if (!r || r.goAt === null) return;
        const d = new DataView(data);
        const t = this.clock.now() - r.goAt;
        readSnapshot(d, r.wire.n, (slot, at, off) => {
          if (!this.owns(slot)) this.riders[slot]?.push(d, off, at, t);
        });
        this.deliver(now);
      }
    } catch (e) {
      console.error('net', e);
    }
  }

  private message(m: ServerMsg, now: number) {
    const r = this.race;
    switch (m.t) {
      case 'pong':
        this.clock.loose = r?.goAt == null;
        return this.clock.add(m.c, m.s);
      case 'room':
        this.setRoom(m.room, m.note);
        // the others are back in the lobby and nobody has told this page how its race ended
        if (this.race && m.room.phase === 'lobby') this.drop('The race is over.');
        return;
      case 'race':
        this.burst();
        return this.begin(m.race, false);
      case 'go':
        if (!r || m.n !== r.wire.n) return;
        r.goAt = m.at;
        return this.goHook.fire(m.at);
      case 'own':
        if (r && m.n === r.wire.n) this.owners(m.owners, m.last);
        return;
      case 'ev':
        if (!r || m.n !== r.wire.n) return;
        for (const e of m.e) {
          if (e.t === 'finish') {
            r.finish[e.id] = e.time;
            this.unconfirmed.delete(e.id);
          }
          // show it when the picture gets there; what concerns my own riders is for now
          const later = 'id' in e && !this.owns(e.id) && e.t !== 'finish' && this.riders[e.id]?.shownTime < m.at;
          if (later) this.inbox.push({ e, at: m.at, due: now + 400 });
          else this.eventHook.fire(e);
        }
        return;
      case 'results':
        if (!r || m.n !== r.wire.n) return;
        this.deliver(Infinity);
        this.resultsHook.fire(m.list);
        return this.drop('');
      default:
        return;
    }
  }

  private setRoom(w: WireRoom, note?: string) {
    this.room = {
      code: w.code,
      phase: w.phase,
      public: w.set.public,
      track: w.set.track,
      bots: w.set.bots,
      difficulty: w.set.difficulty,
      fighting: w.set.fighting,
      amHost: w.host === this.seat,
      players: w.players.map((p) => ({ slot: p.slot, name: p.look.name, look: p.look, host: p.slot === w.host, ready: p.ready, me: p.slot === this.seat, ping: p.slot === this.seat ? this.ping || p.ping : p.ping })),
      autoStartAt: w.autoStart === null ? null : performance.now() + w.autoStart,
      away: w.players.filter((p) => !p.here).map((p) => p.slot),
      racing: w.players.filter((p) => p.racing).map((p) => p.slot),
    };
    this.change.fire(this.room, note);
  }

  private begin(w: WireRace, resumed: boolean) {
    this.drop(this.race ? 'A new race has started.' : '');
    this.riders = w.riders.map(() => new RemoteRider());
    this.sent = w.riders.map(() => null);
    this.lastTime = -Infinity;
    this.nextSend = this.lastSend = 0;
    this.urgent = false;
    // coming back into a running race, my riders stay with their stand-in until reportLoaded
    const waiting = resumed && w.goAt !== null;
    this.waiting = waiting;
    const slots = w.riders.map((q, slot): RaceSlot => {
      const own = q.owner === this.seat && !waiting;
      return { slot, kind: q.player === this.seat ? 'human' : own ? 'bot' : 'remote', human: q.kind === 'human', mine: own, seat: q.player, owner: q.owner, name: q.look.name, look: q.look };
    });
    const start: RaceStart = { race: w.n, track: w.track, seed: w.seed, difficulty: w.difficulty, fighting: w.fighting, slot: w.riders.findIndex((q) => q.player === this.seat), slots, resumed: waiting };
    this.race = { wire: w, start, loaded: false, goAt: w.goAt, finish: w.riders.map(() => 0) };
    this.raceHook.fire(start);
    if (w.goAt !== null) this.goHook.fire(w.goAt);
  }

  private owners(list: number[], last: Record<string, string | null>) {
    const r = this.race!;
    const gone: number[] = [];
    r.wire.riders.forEach((q, i) => {
      const to = list[i] ?? q.owner;
      const was = q.owner === this.seat;
      if (to !== q.owner) {
        this.riders[i].handOver();
        if (was) {
          this.riders[i].clear();
          this.pending.delete(i);
          this.unconfirmed.delete(i);
          gone.push(i);
        } else if (to === this.seat && !(i in last)) this.pending.set(i, this.riders[i].newest);
        q.owner = to;
      }
      const b = i in last && to === this.seat ? last[i] : undefined;
      if (b !== undefined) {
        const bytes = fromBase64(b, REC);
        let s: BikeState | null = null;
        if (bytes?.length === REC) readRecord(new DataView(bytes.buffer), 0, (s = newBikeState(i)), { jump: false, locked: false });
        this.pending.set(i, s);
        // it rides on from an earlier point than the finish we may have claimed for it
        this.unconfirmed.delete(i);
        // wherever the rider is put now, it is not a jump
        this.sent[i] = null;
      }
    });
    if (gone.length) this.releaseHook.fire(gone);
    this.hand();
  }
  /** Give the game the riders it has to look after, once it is able to. */
  private hand() {
    if (!this.race?.loaded || !this.pending.size) return;
    const p = [...this.pending];
    this.pending.clear();
    this.waiting = false;
    this.takeHook.fire(p.map((e) => e[0]), p.map((e) => e[1]));
  }

  private deliver(now: number) {
    if (!this.inbox.length) return;
    const wait: typeof this.inbox = [];
    const go: typeof this.inbox = [];
    for (const q of this.inbox) (now >= q.due || ('id' in q.e && this.riders[q.e.id]?.shownTime >= q.at) ? go : wait).push(q);
    this.inbox = wait;
    for (const q of go) this.eventHook.fire(q.e);
  }
}
