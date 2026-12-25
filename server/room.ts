/**
 * One room: lobby, race and results for up to eight people. Sleeps (WebSocket hibernation) whenever no race is on, so everything
 * that must survive a nap is in `room`, which is written to storage when it changes. Positions are never stored.
 *
 * Who simulates what: every rider in a race has an `owner`, the seat whose client sends its states. People own themselves, the
 * host owns the bots. When an owner drops out, somebody else becomes the stand-in and gets the last states.
 */
import { DurableObject } from 'cloudflare:workers';
import {
  cleanLook, Close, DEFAULT_SETTINGS, HEARTBEAT, HIT_RANGE_BOTTLE, HIT_RANGE_MELEE, MAX_BINARY, MAX_PLAYERS, MAX_TEXT, parseClientMsg,
  PROTOCOL, readStateFrame, REC, recMode, recProgress, recScore, recSlot, TICK_MS, toBase64, writeSnapshot,
  type ClientMsg, type ErrorCode, type RoomSettings, type ServerMsg, type WireRace, type WireRoom,
} from '../shared/protocol.ts';
import { mulberry32 } from '../shared/math.ts';
import { RiderMode, Weapon, type GameEvent, type RaceResult, type RiderLook } from '../shared/types.ts';
import { botLooks, spareKit } from './bots.ts';
import { timing, type Env, type Timing } from './env.ts';

interface Seat {
  slot: number;
  token: string;
  look: RiderLook;
  /** the smaller, the longer in the room */
  order: number;
  ready: boolean;
  ping: number;
  /** when the connection was lost, 0 while connected */
  lostAt: number;
}

interface Racer {
  kind: 'human' | 'bot';
  /** seat of the person, -1 for bots and for people who have left for good */
  player: number;
  owner: number;
  look: RiderLook;
  /** ms since GO, 0 = still riding */
  finish: number;
  score: number;
  crashes: number;
  knockdowns: number;
  topSpeed: number;
  biggestAir: number;
  bestTrick: string;
  bestPts: number;
}

interface Race {
  n: number;
  track: string;
  seed: number;
  difficulty: RoomSettings['difficulty'];
  fighting: boolean;
  goAt: number | null;
  /** seats whose game is ready to run */
  loaded: number[];
  lens: number[];
  floors: number[];
  /** course length in metres and fastest believable time in ms, agreed at GO */
  len: number;
  floor: number;
  firstHuman: number;
  riders: Racer[];
}

interface Saved {
  code: string;
  phase: WireRoom['phase'];
  set: RoomSettings;
  hint: string;
  host: number;
  seats: Seat[];
  joined: number;
  raceNo: number;
  race: Race | null;
  /** of the race that has just ended, for somebody whose connection was away at the finish */
  results: RaceResult[] | null;
  /** end of the loading wait, of the results screen, or of an empty room's life */
  until: number;
  autoAt: number;
}

/** What is known about a rider's last state; memory only. */
interface Live {
  bytes: Uint8Array<ArrayBuffer>;
  view: DataView;
  has: boolean;
  dirty: boolean;
  /** race time of the state, and server time it arrived */
  t: number;
  at: number;
  /** progress the server believes: what was claimed, but never faster than anybody can ride */
  progress: number;
  /** the room was restarted in the middle of the race and has forgotten how far everybody was: believe the next state */
  trust: boolean;
  /** race time of the last state that was clearly before the finish line */
  before: number;
  jumpedAt: number;
  hitAt: number;
}

interface Conn {
  seat: number;
  tokens: number;
  events: number;
  at: number;
  seen: number;
  strikes: number;
}

const RATE = 40;
const BURST = 90;
const EVENT_RATE = 80;
const EVENT_BURST = 200;
/** nonsense a client may send before it is thrown out; a few wrong-owner frames are normal when riders change hands */
const STRIKES = 250;
const MAX_SOCKETS = 14;
/** m/s, for progress */
const TOP_SPEED = 50;
const HIT_GAP = 300;
const CLAIM_LIFE = 3000;

export class Room extends DurableObject<Env> {
  private room: Saved | null;
  private T: Timing;
  private conns = new Map<WebSocket, Conn>();
  private live: Live[] = [];
  private claims = new Map<string, number>();
  private holds: number[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  private armed = 0;
  private listed = '';
  private lastCheck = 0;
  private savedAt = 0;
  private saving: ReturnType<typeof setTimeout> | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.T = timing(env);
    this.room = ctx.storage.kv.get<Saved>('room') ?? null;
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(HEARTBEAT, HEARTBEAT));
    const now = Date.now();
    for (const ws of ctx.getWebSockets()) {
      const seat = (ws.deserializeAttachment() as { seat: number } | null)?.seat ?? -1;
      this.conns.set(ws, newConn(seat, now));
    }
    if (this.room) {
      if (this.room.race) this.live = this.room.race.riders.map(() => ({ ...newLive(), trust: true }));
      for (const s of this.room.seats) if (!s.lostAt && !this.socketOf(s.slot)) s.lostAt = now;
      this.arm();
    }
  }

  // ------------------------------------------------------------------ calls from the Worker and the lobby
  /** Claim this code for a new room. False when it is taken. */
  open(code: string, isPublic: boolean, hint: string): boolean {
    if (this.room) return false;
    this.room = {
      code, phase: 'lobby', set: { ...DEFAULT_SETTINGS, public: isPublic }, hint, host: -1, seats: [], joined: 0, raceNo: 0, race: null, results: null,
      until: Date.now() + this.T.unused, autoAt: 0,
    };
    this.changed();
    return true;
  }

  /** Is there a place in this public room for a stranger? Keeps it for a few seconds. */
  hold(): boolean {
    const r = this.room;
    const now = Date.now();
    this.holds = this.holds.filter((t) => t > now);
    if (!r || !r.set.public || r.phase !== 'lobby' || r.seats.length + this.holds.length >= MAX_PLAYERS) return false;
    this.holds.push(now + 8000);
    return true;
  }

  override async fetch(): Promise<Response> {
    const { 0: client, 1: server } = new WebSocketPair();
    const refuse = (code: ErrorCode, msg: string) => {
      server.accept();
      server.send(JSON.stringify({ t: 'error', code, msg } satisfies ServerMsg));
      server.close(Close.REFUSED, code);
      return new Response(null, { status: 101, webSocket: client });
    };
    if (!this.room) return refuse('noroom', 'There is no room with that code.');
    const now = Date.now();
    for (const [ws, c] of this.conns) if (c.seat < 0 && now - c.at > 8000) this.gone(ws, Close.REFUSED, 'silent');
    if (this.conns.size >= MAX_SOCKETS) return refuse('full', 'That room is full.');
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ seat: -1 });
    this.conns.set(server, newConn(-1, now));
    return new Response(null, { status: 101, webSocket: client });
  }

  // ------------------------------------------------------------------ sockets
  override webSocketMessage(ws: WebSocket, data: string | ArrayBuffer) {
    const now = Date.now();
    const c = this.conns.get(ws);
    if (!c || !this.room) return;
    if (typeof data === 'string' ? data.length > MAX_TEXT : data.byteLength > MAX_BINARY) return this.gone(ws, Close.TOO_BIG, 'too big');
    const dt = Math.max(0, now - c.seen) / 1000;
    c.seen = now;
    c.tokens = Math.min(BURST, c.tokens + dt * RATE) - 1;
    c.events = Math.min(EVENT_BURST, c.events + dt * EVENT_RATE);
    c.strikes = Math.max(0, c.strikes - dt * 2);
    if (c.tokens < 0) {
      // too much for a moment is ignored, too much for long is the end
      if (c.tokens < -BURST * 2) return this.gone(ws, Close.FLOOD, 'flood');
      return;
    }
    try {
      if (typeof data !== 'string') {
        if (c.seat >= 0) this.onFrame(ws, c, data, now);
        else c.strikes += 10;
      } else if (data === HEARTBEAT) ws.send(HEARTBEAT);
      else {
        const m = parseClientMsg(data);
        if (!m) c.strikes += 5;
        else if (m.t === 'hello') this.hello(ws, c, m, now);
        else if (c.seat >= 0) this.onMsg(ws, c, m, now);
        else c.strikes += 5;
      }
    } catch (e) {
      console.error('message', e);
      c.strikes += 10;
    }
    if (c.strikes > STRIKES) this.gone(ws, Close.FLOOD, 'nonsense');
  }

  override webSocketClose(ws: WebSocket, code: number) {
    // 1005 and 1006 may be received but not sent
    this.gone(ws, code === 1005 || code === 1006 || code === 1015 ? 1000 : code);
  }
  override webSocketError(ws: WebSocket) {
    this.gone(ws, 1011);
  }

  private gone(ws: WebSocket, code: number, why = 'bye') {
    const c = this.conns.get(ws);
    try {
      ws.close(code, why);
    } catch {
      // already closed
    }
    if (!c) return;
    this.conns.delete(ws);
    const s = this.seat(c.seat);
    if (!s || this.socketOf(s.slot)) return;
    s.lostAt = Date.now();
    s.ready = false;
    this.changed(`${s.look.name} lost the connection`);
  }

  private socketOf(seat: number): WebSocket | null {
    if (seat >= 0) for (const [ws, c] of this.conns) if (c.seat === seat) return ws;
    return null;
  }
  private send(ws: WebSocket | null, m: ServerMsg) {
    try {
      ws?.send(JSON.stringify(m));
    } catch {
      // closing; webSocketClose follows
    }
  }
  private toAll(m: ServerMsg) {
    const text = JSON.stringify(m);
    for (const [ws, c] of this.conns) if (c.seat >= 0) this.raw(ws, text);
  }
  private toRacers(data: string | Uint8Array<ArrayBuffer>, except = -1) {
    const race = this.room?.race;
    if (!race) return;
    for (const [ws, c] of this.conns) if (c.seat >= 0 && c.seat !== except && race.riders.some((r) => r.player === c.seat)) this.raw(ws, data);
  }
  private raw(ws: WebSocket, data: string | Uint8Array<ArrayBuffer>) {
    try {
      ws.send(data);
    } catch {
      // closing; webSocketClose follows
    }
  }

  // ------------------------------------------------------------------ joining and leaving
  private seat(slot: number): Seat | undefined {
    return slot < 0 ? undefined : this.room?.seats.find((s) => s.slot === slot);
  }

  private hello(ws: WebSocket, c: Conn, m: Extract<ClientMsg, { t: 'hello' }>, now: number) {
    const r = this.room!;
    if (c.seat >= 0) return;
    const refuse = (code: ErrorCode, msg: string) => {
      this.send(ws, { t: 'error', code, msg });
      this.gone(ws, Close.REFUSED, code);
    };
    if (m.v !== PROTOCOL) return refuse('version', 'The game has been updated. Reload the page to play online.');
    let s = m.token ? r.seats.find((q) => q.token === m.token) : undefined;
    const back = !!s;
    if (s) {
      const old = this.socketOf(s.slot);
      if (old) {
        this.conns.delete(old);
        try {
          old.close(Close.REPLACED, 'opened elsewhere');
        } catch {
          // already gone
        }
      }
      s.lostAt = 0;
    } else {
      if (r.seats.length >= MAX_PLAYERS) return refuse('full', 'That room is full.');
      this.holds.shift();
      let slot = 0;
      while (this.seat(slot)) slot++;
      const look = cleanLook(m.look);
      const worn = r.seats.map((q) => q.look.primary);
      // whoever comes through a link has never been asked for a kit: in somebody else's colours nobody could tell the two apart
      if (/^Rider \d+$/.test(look.name) && worn.includes(look.primary)) Object.assign(look, spareKit(worn));
      s = { slot, token: hex(16), look, order: r.joined++, ready: false, ping: 0, lostAt: 0 };
      r.seats.push(s);
      if (r.phase === 'lobby') r.until = 0;
      if (r.host < 0) {
        r.host = slot;
        r.set = { ...r.set, ...m.settings, public: r.set.public };
      }
    }
    c.seat = s.slot;
    ws.serializeAttachment({ seat: s.slot });
    const race = r.race;
    const racing = !!race && (r.phase === 'loading' || r.phase === 'countdown' || r.phase === 'racing') && race.riders.some((q) => q.player === s.slot);
    this.send(ws, { t: 'welcome', seat: s.slot, token: s.token, now, room: this.wire(), race: racing ? this.wireRace(race) : null, back });
    if (back && racing) {
      if (m.race !== race.n) race.loaded = race.loaded.filter((q) => q !== s.slot);
      // before the start everybody has the own bike; later somebody else rides until a freshly loaded page has its game ready
      if (m.race === race.n || r.phase === 'loading') this.giveBack(s.slot, false);
      else this.replace(s.slot);
    }
    // the seat may have been given up in the meantime, so everybody gets them: a page that was not in this race ignores them
    if (r.phase === 'results' && race && r.results) this.send(ws, { t: 'results', n: race.n, list: r.results });
    this.changed(back ? `${s.look.name} is back` : r.seats.length > 1 ? `${s.look.name} joined` : undefined);
  }

  private leave(slot: number, note: string) {
    const r = this.room!;
    const s = this.seat(slot);
    if (!s) return;
    r.seats = r.seats.filter((q) => q !== s);
    if (r.host === slot) r.host = -1;
    if (r.race) {
      this.replace(slot);
      for (const q of r.race.riders) if (q.player === slot) q.player = -1;
    }
    this.changed(note);
  }

  /** The longest-present person who is connected takes over an orphaned room. */
  private fixHost(): string | undefined {
    const r = this.room!;
    const h = this.seat(r.host);
    if (h && (!h.lostAt || Date.now() - h.lostAt < this.T.grace)) return;
    const next = [...r.seats].filter((s) => !s.lostAt).sort((a, b) => a.order - b.order)[0];
    if (!next || next.slot === r.host) return;
    r.host = next.slot;
    return `${next.look.name} is the host now`;
  }

  // ------------------------------------------------------------------ room state
  private wire(): WireRoom {
    const r = this.room!;
    const racing = r.phase !== 'lobby' && r.race;
    return {
      code: r.code,
      phase: r.phase,
      set: { ...r.set, bots: Math.min(r.set.bots, MAX_PLAYERS - r.seats.length) },
      host: r.host,
      players: r.seats.map((s) => ({ slot: s.slot, look: s.look, ready: s.ready, ping: s.ping, here: !s.lostAt, racing: !!racing && racing.riders.some((q) => q.player === s.slot) })),
      autoStart: r.autoAt ? Math.max(0, r.autoAt - Date.now()) : null,
    };
  }
  private wireRace(q: Race): WireRace {
    return { n: q.n, track: q.track, seed: q.seed, difficulty: q.difficulty, fighting: q.fighting, goAt: q.goAt, riders: q.riders.map((p) => ({ kind: p.kind, owner: p.owner, player: p.player, look: p.look })) };
  }

  /** Something about the room is different: settle host and auto-start, store, tell everybody, plan the next wake-up. */
  private changed(note?: string) {
    const r = this.room;
    if (!r) return;
    const now = Date.now();
    const h = r.seats.length ? this.fixHost() : undefined;
    const here = r.seats.filter((s) => !s.lostAt);
    const all = here.every((s) => s.ready);
    // strangers cannot wake a host who has walked away: when only the host is missing it takes longer, but it starts
    const auto = r.phase === 'lobby' && r.set.public && here.length > 0 && (all || (here.length > 1 && here.every((s) => s.ready || s.slot === r.host)));
    let n = note && h ? `${note}. ${h}` : (note ?? h);
    const wait = this.T.autoStart * (all ? 1 : 3);
    if (auto && (!r.autoAt || r.autoAt > now + wait)) {
      r.autoAt = now + wait;
      const why = all ? 'Everybody is ready' : `The race starts in ${Math.round(wait / 1000)} seconds, with or without the host`;
      n = n ? `${n}. ${why}` : why;
    } else if (!auto) r.autoAt = 0;
    if (!r.seats.length && r.joined > 0) return this.destroy();
    if (r.phase === 'loading' && this.allLoaded()) return this.go(now);
    this.save();
    this.toAll({ t: 'room', room: this.wire(), ...(n ? { note: n } : {}) });
    this.list();
    this.arm();
  }
  /** Every write counts against the day's allowance: somebody who flips a switch without end causes one a second, not forty. */
  private save() {
    const wait = this.savedAt + 1000 - Date.now();
    if (wait > 0) {
      this.saving ??= setTimeout(() => {
        this.saving = null;
        if (this.room) this.save();
      }, wait);
      return;
    }
    this.savedAt = Date.now();
    this.ctx.storage.kv.put('room', this.room);
  }
  private list() {
    const r = this.room;
    const open = !!r && r.set.public && r.phase === 'lobby' && r.seats.length > 0 && r.seats.length < MAX_PLAYERS;
    const key = open ? `open ${r.seats.length}` : '';
    if (key === this.listed) return;
    this.listed = key;
    if (r) this.tellLobby(r.code, r.seats.length, r.hint, open);
  }
  private tellLobby(code: string, humans: number, hint: string, open: boolean) {
    const lobby = this.env.LOBBY.get(this.env.LOBBY.idFromName('main'));
    this.ctx.waitUntil(Promise.resolve(lobby.report(code, humans, hint, open)).catch((e: unknown) => console.error('lobby', e)));
  }
  private destroy() {
    const r = this.room;
    if (r?.set.public) this.tellLobby(r.code, 0, r.hint, false);
    this.room = null;
    this.stop();
    this.live = [];
    this.listed = '';
    this.armed = 0;
    for (const ws of [...this.conns.keys()]) {
      this.conns.delete(ws);
      try {
        ws.close(Close.BYE, 'room closed');
      } catch {
        // already gone
      }
    }
    this.ctx.storage.kv.delete('room');
    this.ctx.waitUntil(
      this.ctx.storage.deleteAlarm().then(async () => {
        // the code may have been given out again in the meantime
        if (!this.room) await this.ctx.storage.deleteAll();
      }),
    );
  }

  // ------------------------------------------------------------------ time
  /** Next moment something has to happen while no race keeps the clock running. */
  private arm() {
    const r = this.room;
    if (!r) return;
    const now = Date.now();
    const on = r.phase === 'countdown' || r.phase === 'racing';
    const here = r.seats.some((s) => !s.lostAt);
    if (on && here) {
      if (!this.timer) this.timer = setInterval(() => this.tick(), TICK_MS);
    } else this.stop();
    let at = Infinity;
    if (on && here) at = Math.max(now, r.race!.goAt!) + this.T.raceCap + 60000;
    else {
      if (r.until && !on) at = r.until;
      if (r.autoAt) at = Math.min(at, r.autoAt);
      for (const s of r.seats) {
        if (!s.lostAt) continue;
        const g = s.lostAt + this.T.grace;
        at = Math.min(at, g > now ? g : s.lostAt + this.T.keep);
      }
    }
    // each alarm is a paid write: the long safety net is not moved for a few seconds
    if (at === Infinity || (this.armed > now && Math.abs(at - this.armed) < (on && here ? 120000 : 40))) return;
    this.armed = at;
    void this.ctx.storage.setAlarm(at);
  }
  private stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
  override alarm() {
    this.armed = 0;
    this.check(Date.now());
    this.arm();
  }

  /** Everything that happens because time has passed. Called by the alarm, and twice a second during a race. */
  private check(now: number) {
    const r = this.room;
    if (!r) return;
    if (!r.seats.length) {
      if (now >= r.until) this.destroy();
      return;
    }
    let dirty = false;
    for (const s of [...r.seats]) {
      if (!s.lostAt) continue;
      if (now - s.lostAt >= this.T.keep) {
        this.leave(s.slot, `${s.look.name} left`);
        if (!this.room) return;
      } else if (now - s.lostAt >= this.T.grace) {
        if (r.race && r.race.riders.some((q) => q.owner === s.slot)) this.replace(s.slot);
        if (r.host === s.slot && r.seats.some((q) => !q.lostAt)) dirty = true;
      }
    }
    const race = r.race;
    if (r.phase === 'lobby' && r.autoAt && now >= r.autoAt) return this.begin(now);
    if (r.phase === 'loading' && race && (now >= r.until || this.allLoaded())) return this.go(now);
    if (r.phase === 'results' && now >= r.until) {
      r.phase = 'lobby';
      r.race = r.results = null;
      r.until = 0;
      this.live = [];
      dirty = true;
    }
    if (r.phase === 'racing' && race) {
      for (const [ws, c] of [...this.conns]) if (c.seat >= 0 && now - c.seen > this.T.silent && race.riders.some((q) => q.player === c.seat)) this.gone(ws, 1001, 'silent');
      this.stalled(race, now);
      const t = now - race.goAt!;
      const people = race.riders.filter((q) => q.player >= 0 && !q.finish);
      if (!people.length || t > this.T.raceCap || (race.firstHuman && t > race.firstHuman + this.T.afterFirst)) return this.end(now);
    }
    if (dirty) this.changed();
  }

  private tick() {
    const r = this.room;
    const race = r?.race;
    if (!r || !race || race.goAt === null || (r.phase !== 'countdown' && r.phase !== 'racing')) return this.stop();
    const now = Date.now();
    const t = now - race.goAt;
    if (r.phase === 'countdown' && t >= 0) {
      r.phase = 'racing';
      this.changed();
    }
    const out = this.live.filter((l) => l.dirty);
    if (out.length) {
      this.toRacers(writeSnapshot(race.n, t, out) as Uint8Array<ArrayBuffer>);
      for (const l of out) l.dirty = false;
    }
    if (now - this.lastCheck > 400) {
      this.lastCheck = now;
      this.check(now);
      this.arm();
    }
  }

  // ------------------------------------------------------------------ a race
  private begin(now: number) {
    const r = this.room!;
    const people = r.seats.filter((s) => !s.lostAt);
    if (!people.length) return;
    this.fixHost();
    const seed = crypto.getRandomValues(new Uint32Array(1))[0];
    const rnd = mulberry32(seed);
    const grid = [...people];
    for (let i = grid.length - 1; i > 0; i--) {
      const k = Math.floor(rnd() * (i + 1));
      [grid[i], grid[k]] = [grid[k], grid[i]];
    }
    const bots = Math.min(r.set.bots, MAX_PLAYERS - r.seats.length);
    const blank = { finish: 0, score: 0, crashes: 0, knockdowns: 0, topSpeed: 0, biggestAir: 0, bestTrick: '', bestPts: 0 };
    r.raceNo = (r.raceNo + 1) & 255;
    r.race = {
      n: r.raceNo, track: r.set.track, seed: seed & 0x7fffffff, difficulty: r.set.difficulty, fighting: r.set.fighting,
      goAt: null, loaded: [], lens: [], floors: [], len: 0, floor: 0, firstHuman: 0,
      riders: [
        ...grid.map((s): Racer => ({ kind: 'human', player: s.slot, owner: s.slot, look: s.look, ...blank })),
        ...botLooks(seed, bots, people.map((s) => s.look.primary)).map((look): Racer => ({ kind: 'bot', player: -1, owner: r.host, look, ...blank })),
      ],
    };
    this.live = r.race.riders.map(newLive);
    this.claims.clear();
    for (const s of r.seats) s.ready = false;
    r.phase = 'loading';
    r.until = now + this.T.loading;
    r.autoAt = 0;
    this.toRacers(JSON.stringify({ t: 'race', race: this.wireRace(r.race) } satisfies ServerMsg));
    this.changed();
  }

  private allLoaded(): boolean {
    const r = this.room!;
    const race = r.race!;
    const here = race.riders.filter((q) => q.player >= 0 && !this.seat(q.player)?.lostAt);
    return here.length > 0 && here.every((q) => race.loaded.includes(q.player));
  }

  private go(now: number) {
    const r = this.room!;
    const race = r.race!;
    race.len = median(race.lens);
    // nobody averages 40 m/s down a mountain; with no length known, at least not a joke
    race.floor = Math.max(median(race.floors), race.len ? (race.len / 40) * 1000 : 20000);
    race.goAt = now + this.T.countdown;
    r.phase = 'countdown';
    r.until = 0;
    for (const c of this.conns.values()) c.seen = now;
    this.toRacers(JSON.stringify({ t: 'go', n: race.n, at: race.goAt } satisfies ServerMsg));
    // whoever is still loading gets a stand-in for now
    for (const q of race.riders) if (q.player >= 0 && !race.loaded.includes(q.player)) this.replace(q.player);
    this.changed();
  }

  private end(now: number) {
    const r = this.room!;
    const race = r.race!;
    const t = now - race.goAt!;
    // the same estimate as Sim.finishRace: bots still on the hill get the time they would have made
    const pace = Math.min(22, Math.max(8, race.len / Math.max(30, t / 1000)));
    const list = race.riders.map((q, id) => {
      const l = this.live[id];
      const est = q.finish ? q.finish : q.kind === 'bot' ? t + (Math.max(0, race.len - l.progress) / pace) * 1000 : 0;
      return { id, q, time: est, progress: l.progress };
    });
    list.sort((a, b) => (a.time && b.time ? a.time - b.time : a.time ? -1 : b.time ? 1 : b.progress - a.progress));
    r.results = list.map(({ id, q, time }, i) => ({
      id, name: q.look.name, human: q.kind === 'human', time: time / 1000, place: i + 1, score: q.score, bestTrick: q.bestTrick,
      knockdowns: q.knockdowns, crashes: q.crashes, topSpeed: q.topSpeed, biggestAir: q.biggestAir,
    }));
    this.toRacers(JSON.stringify({ t: 'results', n: race.n, list: r.results } satisfies ServerMsg));
    r.phase = 'results';
    r.until = now + this.T.results;
    this.stop();
    this.changed();
  }

  // ---- who rides for whom
  /** A connected racer whose game runs: the host if possible, else the longest-present one. */
  private standIn(not: number): number {
    const r = this.room!;
    const race = r.race!;
    const ok = r.seats.filter((s) => s.slot !== not && !s.lostAt && race.riders.some((q) => q.player === s.slot) && (r.phase === 'loading' || race.loaded.includes(s.slot)));
    if (ok.some((s) => s.slot === r.host)) return r.host;
    return ok.sort((a, b) => a.order - b.order)[0]?.slot ?? -1;
  }
  /** Everything this seat simulates goes to somebody else, if there is anybody. */
  private replace(seat: number) {
    const race = this.room?.race;
    if (!race || this.room!.phase === 'results') return;
    const to = this.standIn(seat);
    if (to < 0) return;
    this.move(race.riders.flatMap((q, i) => (q.owner === seat ? [i] : [])), to);
  }
  /** A returned player gets the own bike back; riders nobody could take care of go along. `all`: this page knows no states at all. */
  private giveBack(seat: number, all: boolean) {
    const race = this.room!.race!;
    const orphan = (o: number) => {
      const s = this.seat(o);
      return !s || (s.lostAt > 0 && Date.now() - s.lostAt >= this.T.grace);
    };
    this.move(race.riders.flatMap((q, i) => (q.owner === seat ? all : q.player === seat || orphan(q.owner)) ? [i] : []), seat);
  }
  private move(ids: number[], to: number) {
    const race = this.room!.race!;
    if (!ids.length) return;
    for (const i of ids) race.riders[i].owner = to;
    const owners = race.riders.map((q) => q.owner);
    for (const [ws, c] of this.conns) {
      if (c.seat < 0 || !race.riders.some((q) => q.player === c.seat)) continue;
      const last: Record<string, string | null> = {};
      if (c.seat === to) for (const i of ids) last[i] = this.live[i].has ? toBase64(this.live[i].bytes) : null;
      this.send(ws, { t: 'own', n: race.n, owners, last });
    }
    this.save();
  }
  /** The host's tab is in the background: its bots and stand-ins freeze. Give them to somebody whose game is running. */
  private stalled(race: Race, now: number) {
    if (now - race.goAt! < this.T.stall) return;
    const old = (i: number) => now - Math.max(this.live[i].at, race.goAt!) > this.T.stall;
    const ids = race.riders.flatMap((q, i) => (q.owner !== q.player && !q.finish && old(i) ? [i] : []));
    if (!ids.length) return;
    const awake = race.riders.flatMap((q, i) => (q.player >= 0 && q.owner === q.player && !old(i) ? [q.player] : []));
    if (awake.length) this.move(ids, awake[0]);
  }

  // ------------------------------------------------------------------ messages
  private onMsg(ws: WebSocket, c: Conn, m: Exclude<ClientMsg, { t: 'hello' }>, now: number) {
    const r = this.room!;
    const s = this.seat(c.seat);
    if (!s) return;
    switch (m.t) {
      case 'ping':
        this.send(ws, { t: 'pong', c: m.c, s: now });
        if (m.r && Math.abs(m.r - s.ping) > 4) {
          s.ping = m.r;
          if (r.phase === 'lobby') this.toAll({ t: 'room', room: this.wire() });
        }
        return;
      case 'ready':
        if (s.ready === m.on) return;
        s.ready = m.on;
        return this.changed();
      case 'cfg':
        if (r.host !== s.slot) return this.send(ws, { t: 'nak', re: 'cfg', why: 'host only' });
        r.set = { ...r.set, ...m.c };
        return this.changed();
      case 'start':
        if (r.host !== s.slot) return this.send(ws, { t: 'nak', re: 'start', why: 'host only' });
        if (r.phase !== 'lobby' && r.phase !== 'results') return;
        return this.begin(now);
      case 'loaded': {
        const race = r.race;
        if (!race || m.race !== race.n || r.phase === 'results' || race.loaded.includes(s.slot) || !race.riders.some((q) => q.player === s.slot)) return;
        race.loaded.push(s.slot);
        if (r.phase === 'loading') {
          if (m.len) race.lens.push(m.len);
          if (m.floor) race.floors.push(m.floor);
          this.save();
          if (this.allLoaded()) this.go(now);
        } else {
          // nobody was ready at the start: only now is it known how long the course is
          if (!race.len && m.len) {
            race.len = m.len;
            race.floor = Math.max(m.floor, (m.len / 40) * 1000);
          }
          this.save();
          this.giveBack(s.slot, true);
        }
        return;
      }
      case 'bye':
        c.seat = -1;
        this.conns.delete(ws);
        try {
          ws.close(Close.BYE, 'bye');
        } catch {
          // already gone
        }
        return this.leave(s.slot, `${s.look.name} left`);
    }
  }

  private onFrame(ws: WebSocket, c: Conn, data: ArrayBuffer, now: number) {
    const r = this.room!;
    const race = r.race;
    const d = new DataView(data);
    const f = readStateFrame(d);
    if (!f) {
      c.strikes += 5;
      return;
    }
    // late frames of a race that is over are nobody's fault
    if (!race || race.goAt === null || f.race !== race.n || (r.phase !== 'countdown' && r.phase !== 'racing')) return;
    c.strikes += f.bad;
    const rel = now - race.goAt;
    const t = Math.min(f.t, rel + 100);
    if (t > rel - 3000)
      for (const o of f.recs) {
        const id = recSlot(d, o);
        const q = race.riders[id];
        if (!q || q.owner !== c.seat) {
          c.strikes++;
          continue;
        }
        this.state(race, q, this.live[id], d, o, t, now);
      }
    if (f.events.length) this.onEvents(ws, c, race, f.events, t, now);
  }

  private state(race: Race, q: Racer, l: Live, d: DataView, o: number, t: number, now: number) {
    if (l.has && t <= l.t) return;
    const claimed = recProgress(d, o);
    if (l.has) {
      const dt = (t - l.t) / 1000;
      const dist = Math.hypot(d.getFloat32(o + 4, true) - l.view.getFloat32(4, true), d.getFloat32(o + 8, true) - l.view.getFloat32(8, true), d.getFloat32(o + 12, true) - l.view.getFloat32(12, true));
      if (dist > 80 * dt + 40) l.jumpedAt = now;
      // a gap in the reports is a bike that did not move, not one that was fast
      l.progress = Math.min(claimed, l.progress + TOP_SPEED * Math.min(Math.max(0, t - Math.max(0, l.t)) / 1000, 3));
    } else l.progress = l.trust ? claimed : Math.min(claimed, 40);
    if (!race.len || claimed < race.len - 1) l.before = t;
    l.bytes.set(new Uint8Array(d.buffer, d.byteOffset + o, REC));
    l.has = true;
    l.dirty = true;
    l.t = t;
    l.at = now;
    q.score = recScore(d, o);
    q.topSpeed = Math.max(q.topSpeed, Math.hypot(d.getInt16(o + 20, true), d.getInt16(o + 22, true), d.getInt16(o + 24, true)) / 100);
  }

  private onEvents(ws: WebSocket, c: Conn, race: Race, list: GameEvent[], t: number, now: number) {
    const out: GameEvent[] = [];
    const nak = (re: string, why: string) => {
      c.strikes += 3;
      this.send(ws, { t: 'nak', re, why });
    };
    const mine = (i: number) => race.riders[i]?.owner === c.seat;
    for (const e of list) {
      if (c.events < 1) break;
      c.events--;
      if (e.t === 'countdown' || e.t === 'go' || !race.riders[e.id]) continue;
      const q = race.riders[e.id];
      if (e.t === 'hit') {
        if (!race.riders[e.by]) continue;
        if (mine(e.id)) {
          // the outcome, told by the victim's side
          const key = `${e.id}:${e.by}`;
          if (!mine(e.by)) {
            if (now - (this.claims.get(key) ?? 0) > CLAIM_LIFE) {
              nak('hit', 'nobody claimed it');
              continue;
            }
            this.claims.delete(key);
          }
          if (e.down) race.riders[e.by].knockdowns++;
          out.push(e);
        } else if (mine(e.by)) {
          const why = this.judge(race, e, now);
          if (why) {
            nak('hit', why);
            continue;
          }
          this.live[e.by].hitAt = now;
          this.claims.set(`${e.id}:${e.by}`, now);
          this.send(this.socketOf(q.owner), { t: 'ev', n: race.n, at: t, e: [{ ...e, down: false }] });
        } else nak('hit', 'not your rider');
        continue;
      }
      if (!mine(e.id)) {
        c.strikes++;
        continue;
      }
      if (e.t === 'finish') {
        const why = this.finish(race, e.id, e.time, now);
        if (why) nak('finish', why);
        continue;
      }
      if (e.t === 'crash') q.crashes++;
      else if (e.t === 'land') q.biggestAir = Math.max(q.biggestAir, e.airTime);
      else if (e.t === 'trick' && e.points > q.bestPts) {
        q.bestPts = e.points;
        q.bestTrick = e.name;
      }
      out.push(e);
    }
    if (out.length) this.toRacers(JSON.stringify({ t: 'ev', n: race.n, at: t, e: out } satisfies ServerMsg), c.seat);
  }

  /** Why this blow cannot have landed, or '' if it can. */
  private judge(race: Race, e: Extract<GameEvent, { t: 'hit' }>, now: number): string {
    const a = this.live[e.by];
    const v = this.live[e.id];
    if (!race.fighting) return 'no fighting here';
    if (this.room!.phase !== 'racing') return 'no race';
    if (!a.has || !v.has || now - a.at > 1500 || now - v.at > 1500) return 'position unknown';
    if (now - a.hitAt < HIT_GAP) return 'too soon';
    if (now - a.jumpedAt < 1500) return 'teleported';
    const vm = recMode(v.view, 0);
    if (vm !== RiderMode.RIDE && vm !== RiderMode.AIR) return 'victim is down';
    const am = recMode(a.view, 0);
    const bottle = e.weapon === Weapon.BOTTLE;
    if (!bottle && am !== RiderMode.RIDE && am !== RiderMode.AIR) return 'attacker is down';
    // one rung of slack: the ladder may have been climbed since the last state
    if (e.weapon > ((a.view.getUint8(1) >> 4) & 7) + 1) return 'no such weapon';
    const far = Math.hypot(a.view.getFloat32(4, true) - v.view.getFloat32(4, true), a.view.getFloat32(8, true) - v.view.getFloat32(8, true), a.view.getFloat32(12, true) - v.view.getFloat32(12, true));
    return far <= (bottle ? HIT_RANGE_BOTTLE : HIT_RANGE_MELEE) ? '' : 'too far';
  }

  /** Records a finish, or says why not. */
  private finish(race: Race, id: number, time: number, now: number): string {
    const q = race.riders[id];
    const l = this.live[id];
    if (q.finish) return '';
    if (this.room!.phase !== 'racing' || !l.has) return 'no race';
    const rel = now - race.goAt!;
    // the rider's own clock decides, inside what the server has seen: after the last state before the line, before now
    const ms = Math.min(rel, Math.max(time * 1000, l.before, rel - 5000));
    if (ms < race.floor) return 'too fast';
    if (l.progress < (race.len || 200) - 60) return 'not there yet';
    q.finish = ms;
    if (q.player >= 0 && !race.firstHuman) race.firstHuman = ms;
    const place = 1 + race.riders.filter((o) => o !== q && o.finish && o.finish < ms).length;
    this.save();
    this.toRacers(JSON.stringify({ t: 'ev', n: race.n, at: ms, e: [{ t: 'finish', id, place, time: ms / 1000 }] } satisfies ServerMsg));
    return '';
  }
}

const newConn = (seat: number, now: number): Conn => ({ seat, tokens: BURST, events: EVENT_BURST, at: now, seen: now, strikes: 0 });
function newLive(): Live {
  const bytes = new Uint8Array(REC);
  return { bytes, view: new DataView(bytes.buffer), has: false, dirty: false, t: 0, at: 0, progress: 0, trust: false, before: 0, jumpedAt: 0, hitAt: 0 };
}
const hex = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, '0')).join('');
function median(v: number[]): number {
  if (!v.length) return 0;
  const s = [...v].sort((a, b) => a - b);
  // the lower middle: one inflated value among two must not stop anybody from finishing
  return s[(s.length - 1) >> 1];
}
