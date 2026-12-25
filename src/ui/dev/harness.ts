/**
 * Runs the whole interface without the game: a fake GameApi, a fake room server, fake riders and, when asked, fake gamepads.
 * Open /ui-dev.html. Options: ?bg=forest|snow|dark|white  ?room=ABCD  ?pads=xbox,ps4,...  
 *   ?go=cup|cupresults|standings|cupover|podium|trial|trialresults|report|challenges  ?board=ok|slow|empty|none|long  ?players=1..4 (cup pages)  ?pics  ?tracks=1
 * Everything is on window.dev so that tests can drive it.
 */
import { defaultControls, InputManager } from '../../input/input.ts';
import type { GameEvent, LocalPlayer, RaceConfig, RaceResult, RiderLook, Weapon } from '../../../shared/types.ts';
import type { BoardRow, CupState, GameApi, HudFrame, NetApi, NetPlayer, RaceReport, RoomView, TrackInfo } from '../api.ts';
import { CHALLENGES } from '../../game/challenges.ts';
import { KITS } from '../data.ts';
import { createUi } from '../ui.ts';
import forest from './bg-forest.jpg';
import snow from './bg-snow.jpg';

const q = new URLSearchParams(location.search);
const scene = document.getElementById('scene')!;
const setBg = (b: string) => {
  const paint = b === 'white' ? 'linear-gradient(#fff, #f4f8fb 60%, #dfe6ea)' : b === 'snow' ? `url(${snow})` : `url(${forest})`;
  scene.querySelectorAll('i').forEach((i) => ((i.style.backgroundImage = paint), (i.style.filter = b === 'dark' ? 'brightness(.35)' : b === 'snow' ? 'brightness(1.35)' : '')));
};

const wiggle = (seed: number, n = 160): [number, number][] =>
  Array.from({ length: n }, (_, i) => {
    const t = i / (n - 1);
    return [0.5 + 0.34 * Math.sin(t * 9 + seed) * (0.5 + 0.5 * Math.sin(t * 4 + seed * 2)) + 0.12 * Math.sin(t * 23 + seed), t];
  });
const falls = (seed: number, n = 200) => Array.from({ length: n }, (_, i) => Math.max(0, Math.min(1, 1 - i / (n - 1) + 0.035 * Math.sin(i * 0.21 + seed) * Math.sin((i / n) * Math.PI))));
/** ?pics gives every course a picture, ?tracks=1 leaves only the first course */
const pic = (i: number) => (q.has('pics') ? [forest, snow, forest][i] : undefined);
const tracks: TrackInfo[] = [
  { id: 'blackpine', name: 'Blackpine Drop', place: 'Evergreen coast', blurb: 'Wet roots, old trees and one very long gap. Stay off the inside line until you know why.', lengthM: 2740, dropM: 512, path: wiggle(1), profile: falls(1), bestTime: 163.42, image: pic(0) },
  { id: 'redwall', name: 'Redwall Canyon', place: 'High desert', blurb: 'Sandstone fins with air on both sides. The wind has opinions.', lengthM: 3120, dropM: 640, path: wiggle(3.3), profile: falls(2), image: pic(1) },
  { id: 'highline', name: 'Highline', place: 'Alpine ridge, 2 900 m', blurb: 'Snow at the top, village at the bottom.', lengthM: 3860, dropM: 905, path: wiggle(5.1), profile: falls(4), locked: true, image: pic(2) },
].slice(0, Number(q.get('tracks') ?? 3));
/** ?tracks=6: all the mountains there really are */
if (q.get('tracks') === '6') tracks.splice(0, 9, ...['Blackpine', 'Rustback', 'Highline', 'Millrace', 'Bonespur', 'Whiteout'].map((name, i) => ({ id: name.toLowerCase(), name, place: 'Somewhere steep', blurb: 'Down.', lengthM: 2300 + i * 90, dropM: 500, path: wiggle(i), profile: falls(i), bestTime: 130 + i, image: q.has('pics') ? forest : undefined })));
const look = (i: number, name: string, number: number): RiderLook => {
  const { name: _n, ...k } = KITS[i];
  return { name, number, tyres: 1, suspension: 1, ...k };
};

const calls: [string, unknown?][] = [];
const sounds: string[] = [];
let pads: Gamepad[] = [];
const ids: Record<string, string> = {
  xbox: 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)',
  ps4: 'Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)',
  ps5: 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)',
  switch: 'Pro Controller (STANDARD GAMEPAD Vendor: 057e Product: 2009)',
};
const rumbles: unknown[] = [];
const makePad = (kind: string, index: number) =>
  ({
    id: ids[kind] ?? kind, index, connected: true, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
    vibrationActuator: { effects: ['dual-rumble'], playEffect: async (...a: unknown[]) => (rumbles.push(a), 'complete') },
  }) as unknown as Gamepad;

const input = new InputManager(defaultControls());
input.source = () => pads;

// ------------------------------------------------------------------ fake room server
let listeners: ((r: RoomView | null, note?: string) => void)[] = [];
const say = (note?: string) => listeners.slice().forEach((f) => f(net.room, note));
const person = (slot: number, name: string, k: number, host = false, me = false): NetPlayer => ({ slot, name, look: look(k, name, 7 + slot * 13), host, ready: false, me, ping: me ? 0 : 24 + slot * 37 });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const makeRoom = (code: string, host: boolean, pub: boolean): RoomView => {
  const mine = { ...person(host ? 0 : 1, game.profile.look.name, 0, host, true), look: game.profile.look };
  return { code, phase: 'lobby', public: pub, track: 'blackpine', bots: 3, difficulty: 1, fighting: true, amHost: host, players: host ? [mine] : [person(0, 'Tundra', 3, true), mine, { ...person(2, 'Mags', 6), ready: true }] };
};
const net: NetApi & { delay: number; fail: string } = {
  room: null,
  delay: 120,
  fail: '',
  async create(o) {
    await wait(net.delay);
    if (net.fail) throw new Error(net.fail);
    net.room = makeRoom('QKZD', true, o.public);
    say();
    return net.room;
  },
  async join(code) {
    await wait(net.delay);
    if (net.fail) throw new Error(net.fail);
    if (code === 'ZZZZ') throw new Error('There is no room with the code ZZZZ');
    net.room = makeRoom(code, false, false);
    say();
    return net.room;
  },
  async quickMatch() {
    await wait(net.delay);
    if (net.fail) throw new Error(net.fail);
    net.room = makeRoom('HWVB', false, true);
    say();
    return net.room;
  },
  leave() {
    calls.push(['leave']);
    net.room = null;
    say();
  },
  setReady(on) {
    net.room!.players.find((p) => p.me)!.ready = on;
    say();
  },
  configure(c) {
    calls.push(['configure', c]);
    Object.assign(net.room!, c);
    say();
  },
  start() {
    calls.push(['net.start']);
    net.room!.phase = 'countdown';
    say();
  },
  onChange(fn) {
    listeners.push(fn);
    return () => (listeners = listeners.filter((f) => f !== fn));
  },
  shareUrl: () => `${location.origin}/?room=${net.room?.code ?? ''}`,
};

// ------------------------------------------------------------------ fake game
let running: RaceConfig | null = null;
let frozen = false;
let t0 = 0;
const game: GameApi = {
  tracks,
  settings: {
    graphics: { quality: 'auto', scale: 1, motionBlur: 0.5, shake: 0.6, fov: 78, units: 'kmh', showFps: false, drops: true, camera: 'normal', hud: 'all', hudSize: 1 },
    audio: { master: 0.8, sfx: 1, music: 0.6, ambience: 0.7 },
    controls: input.controls,
    assist: 0.4,
    reducedMotion: false,
    ghost: 'mine',
    shareTimes: true,
  },
  profile: { look: look(0, 'Sorrel', 27), others: [], difficulty: 1, bots: 7, fighting: true, track: 'blackpine', light: 'day', cup: 'first', wins: 4, races: 19 },
  input,
  net,
  save: () => void calls.push(['save']),
  blurs: true,
  async startRace(cfg) {
    calls.push(['startRace', structuredClone(cfg)]);
    if (dev.failRace) throw new Error(dev.failRace);
    if (dev.holdLoading) return new Promise(() => {});
    for (let i = 1; i <= 4; i++) {
      ui.loading(i / 4, ['Raising the mountain', 'Planting trees', 'Waking up the rivals', 'Ready'][i - 1]);
      await wait(30);
    }
    startHud(cfg);
  },
  canWatch: true,
  photo: {
    can: true,
    set: { lens: 20, tilt: 0, focus: 0, light: 0, look: 'plain', sign: true },
    open: (by) => void (calls.push(['photo.open', by]), (input.roam = true)),
    close: () => void (calls.push(['photo.close']), (input.roam = false)),
    turn: (x, y) => void calls.push(['photo.turn', [x, y]]),
    closer: (k) => void calls.push(['photo.closer', k]),
    again: () => void (calls.push(['photo.again']), Object.assign(game.photo.set, { lens: 20, tilt: 0, focus: 0, light: 0, look: 'plain' })),
    async save() {
      calls.push(['photo.save']);
      await wait(120);
      if (dev.failRace) throw new Error(dev.failRace);
      return 'gravity-feud-blackpine-1.png';
    },
  },
  report: null,
  challenges: {},
  watch: (on) => void calls.push(['watch', on]),
  watchNext: (what) => void calls.push(['watchNext', what]),
  watching: () => ({ name: 'Sorrel', time: 61.4, slow: false }),
  resume: () => void (calls.push(['resume']), (frozen = false)),
  restart: () => {
    calls.push(['restart']);
    if (running ?? last) startHud((running ?? last)!);
  },
  quitToMenu: () => {
    calls.push(['quitToMenu']);
    game.cup = null;
    running = null;
    // the real game loads its attract scene before it calls menu()
    if (dev.menuDelay) setTimeout(() => ui.menu(), dev.menuDelay);
    else if (dev.quitCallsMenu) ui.menu();
  },
  cup: null,
  async startCup(cfg) {
    calls.push(['startCup', structuredClone(cfg)]);
    if (dev.failRace) throw new Error(dev.failRace);
    if (dev.holdLoading) return new Promise(() => {});
    await wait(40);
    cupTable(cfg, 0);
    startHud({ ...cfg, track: game.cup!.tracks[0] });
  },
  async nextCupRace() {
    calls.push(['nextCupRace']);
    if (dev.dudRace) return;
    if (dev.failRace) throw new Error(dev.failRace);
    if (dev.holdLoading) return new Promise(() => {});
    await wait(40);
    game.cup!.round++;
    startHud({ ...last!, track: game.cup!.tracks[game.cup!.round - 1] });
  },
  async board(track) {
    calls.push(['board', track]);
    await wait(dev.board === 'slow' ? 2500 : (dev.boardDelay[track] ?? 60));
    if (dev.board === 'none') return null;
    if (dev.board === 'empty') return [];
    return times(track);
  },
  preview: (l) => void calls.push(['preview', l && { ...l }]),
  sound: (n) => void sounds.push(n),
};
input.controls = game.settings.controls;
let last: RaceConfig | null = null;

const layouts: Record<number, { x: number; y: number; w: number; h: number }[]> = {
  1: [{ x: 0, y: 0, w: 1, h: 1 }],
  2: [{ x: 0, y: 0, w: 1, h: 0.5 }, { x: 0, y: 0.5, w: 1, h: 0.5 }],
  3: [{ x: 0, y: 0, w: 0.5, h: 0.5 }, { x: 0.5, y: 0, w: 0.5, h: 0.5 }, { x: 0, y: 0.5, w: 0.5, h: 0.5 }],
  4: [{ x: 0, y: 0, w: 0.5, h: 0.5 }, { x: 0.5, y: 0, w: 0.5, h: 0.5 }, { x: 0, y: 0.5, w: 0.5, h: 0.5 }, { x: 0.5, y: 0.5, w: 0.5, h: 0.5 }],
};
const bots = ['Holt', 'Brack', 'Vesper', 'Dunmore', 'Pike', 'Isla', 'Quill'];
let frames: HudFrame[] = [];
function startHud(cfg: RaceConfig, side = false) {
  running = last = cfg;
  frozen = false;
  t0 = performance.now();
  const n = cfg.players.length;
  const rects = side && n === 2 ? [{ x: 0, y: 0, w: 0.5, h: 1 }, { x: 0.5, y: 0, w: 0.5, h: 1 }] : layouts[n];
  scene.style.gridTemplate = side && n === 2 ? '1fr / 1fr 1fr' : n === 1 ? '1fr / 1fr' : n === 2 ? '1fr 1fr / 1fr' : '1fr 1fr / 1fr 1fr';
  scene.replaceChildren(...rects.map(() => document.createElement('i')));
  setBg(dev.bg);
  const total = Math.min(8, n + cfg.bots);
  frames = cfg.players.map((_, v) => ({
    place: v + 1, total, speed: 0, boost: 0.4, boosting: false, weapon: 0 as Weapon, ammo: 0, balance: 1, time: 0, progress: 0,
    riders: Array.from({ length: total }, (_, i) => ({ p: 0, colour: i < n ? cfg.players[i].look.primary : KITS[(i + 2) % KITS.length].primary, me: i === v, name: i < n ? cfg.players[i].look.name : bots[i - n], human: i < n })),
    airTime: 0, lee: 0, manual: 0, chain: 0, chainLeft: 0, score: 0, down: false, downLeft: 0, target: null, wrongWay: false, finished: false, delta: null,
  }));
  ui.race(cfg.players, rects, cfg);
}
/** Plausible riding: numbers drift all the time, so every frame has work to do. */
function simulate(t: number) {
  frames.forEach((f, v) => {
    f.time = t;
    f.speed = 11 + 6 * Math.sin(t * 0.9 + v) + 3 * Math.sin(t * 2.7);
    f.boost = 0.5 + 0.5 * Math.sin(t * 0.7 + v * 2);
    f.boosting = Math.sin(t * 0.7 + v * 2) > 0.7;
    f.progress = (t / 160) % 1;
    f.balance = 0.75 + 0.25 * Math.sin(t * 0.5 + v);
    f.airTime = Math.max(0, Math.sin(t * 0.8 + v) - 0.3) * 1.6;
    f.manual = Math.max(0, Math.sin(t * 0.8 + v + 3) - 0.3) * 3;
    f.lee = 0.5 + 0.5 * Math.sin(t * 0.6 + v);
    f.chain = Math.floor(t / 3) % 7;
    f.chainLeft = 1 - (t % 3) / 3;
    for (let i = 0; i < f.riders.length; i++) f.riders[i].p = Math.max(0, f.progress + 0.03 * Math.sin(t * 0.2 + i * 1.7));
    if (dev.over) Object.assign(f, dev.over);
    if (game.settings.graphics.showFps) f.fps = 60;
  });
}

const results = (n: number, online = false): RaceResult[] => {
  const names = ['Sorrel', 'Tundra', 'Mags', 'Oleander', ...bots];
  return Array.from({ length: 8 }, (_, i) => ({
    id: i, name: i < n ? (running ?? last)?.players[i]?.look.name ?? names[i] : bots[i - n], human: i < n || online, time: i === 6 ? 0 : 163.42 + [1.37, 0, 3.9, 8.13, 11.2, 14.77, 0, 21.05][i], place: [2, 1, 3, 4, 5, 6, 8, 7][i], score: 14250 - i * 1370,
    bestTrick: ['Double Backflip + No Hander', 'Tail Whip', '', 'Superman', '360', 'X Up', '', 'Can Can'][i], knockdowns: [5, 2, 0, 1, 3, 0, 0, 1][i], crashes: 1, topSpeed: 18.4 - i * 0.4, biggestAir: 2.7 - i * 0.2,
  }));
};

// ------------------------------------------------------------------ fake cup and public times
const PAYS = [15, 12, 10, 8, 6, 4, 2, 1];
/** places of rider 0..7 in each race: enough shuffling to see rows move */
const PLACES = [[3, 1, 2, 5, 4, 6, 8, 7], [1, 4, 6, 2, 3, 8, 5, 7], [2, 3, 5, 1, 7, 4, 6, 8]];
function cupTable(cfg: RaceConfig, done: number, races = PLACES): CupState {
  const n = cfg.players.length;
  const cup: CupState = {
    round: Math.max(1, done), rounds: 3, tracks: ['blackpine', 'redwall', 'highline'], over: done === 3,
    table: Array.from({ length: Math.min(8, n + cfg.bots) }, (_, i) => ({
      id: i, name: i < n ? cfg.players[i].look.name : bots[i - n], colour: i < n ? cfg.players[i].look.primary : KITS[(i + 2) % KITS.length].primary, me: i < n, human: i < n,
      points: races.slice(0, done).reduce((a, r) => a + PAYS[r[i] - 1], 0), gained: done ? PAYS[races[done - 1][i] - 1] : 0,
    })).sort((a, b) => b.points - a.points),
  };
  return (game.cup = cup);
}
/** a race told in detail: places that change now and then, falls, a knock-down, sector times */
const story = (n: number, field = 8): RaceReport => {
  const P = 96;
  const names = ['Sorrel', 'Tundra', 'Mags', 'Oleander', ...bots].map((q, i) => (i < n ? ((running ?? last)?.players[i]?.look.name ?? q) : bots[i - n]));
  const at = Array.from({ length: field }, (_, i) => Array.from({ length: P }, (_, k) => i + 2.4 * Math.sin(k * 0.05 + i * 2.1) + 1.2 * Math.sin(k * 0.11 + i)));
  const place = at.map((q, i) => q.map((v, k) => at.filter((o, j) => o[k] < v || (o[k] === v && j < i)).length + 1));
  const colour = (i: number) => (i < n ? ((running ?? last)?.players[i]?.look.primary ?? KITS[i].primary) : KITS[(i + 2) % KITS.length].primary);
  return {
    gates: [0.19, 0.38, 0.55, 0.81],
    lines: place.map((p, i) => ({ name: names[i], colour: colour(i), me: i < n, place: p })),
    riders: Array.from({ length: n }, (_, i) => ({
      name: names[i], colour: colour(i), topSpeed: 27.4 - i, flight: { secs: 2.9 - i * 0.3, metres: 71 - i * 6 }, trick: i === 2 ? null : { name: 'Double Backflip + No Hander', points: 3420 }, given: 6, taken: 4, downs: 2, falls: 1,
      marks: [{ kind: 'down', at: 0.24 }, { kind: 'fall', at: 0.47 }, { kind: 'down', at: 0.7 + i * 0.05 }], speeds: Array.from({ length: P }, (_, k) => 15 + 8 * Math.sin(k * 0.2) + 4 * Math.sin(k * 0.47)),
      sectors: [28.41, 33.9, 27.02, 41.77, 32.32].map((time, k) => ({ time, best: i ? null : time + [0.42, -1.1, 0.03, -0.35, 2.6][k] })),
    })),
    done: n > 1 ? [] : ['Win without a fall', 'Knock three rivals down in one race'],
  };
};
const times = (track: string): BoardRow[] => {
  const names = ['Isolde', 'gravelpit', 'Tundra', 'Mr Whippy', 'Kestrel', 'No Brakes', 'Hollis', 'Sorrel', 'Bram', 'Ferro', 'Juniper', 'Ottoline', 'Pim'];
  return names.map((name, i) => ({ rank: i + 1, name: dev.board === 'long' ? 'WWWWWWWWWWWW' : name, time: 141.07 + track.length + i * 2.813 + (i % 3) * 0.41, me: i === (dev.board === 'long' ? 11 : 7) }));
};

const ui = createUi(document.getElementById('ui')!, game);
let cost = 0;
let costN = 0;
const dev = {
  ui, game, input, net, calls, sounds, rumbles, say, frames: () => frames, startHud, results, look, layouts, setBg, story,
  bg: q.get('bg') ?? 'forest',
  holdLoading: false,
  /** message of the error the next start fails with */
  failRace: '',
  board: (q.get('board') ?? 'ok') as 'ok' | 'slow' | 'empty' | 'none' | 'long',
  boardDelay: {} as Record<string, number>,
  /** the result page of cup race 1..3 */
  cupResults(round: number, players = 1, more: Partial<RaceConfig> = {}, lost = false) {
    const cfg = dev.cfg(players, more);
    startHud(cfg);
    // lost: the first rider trades places with the fifth
    const cup = cupTable(cfg, round, lost ? PLACES.map((r) => [r[4], ...r.slice(1, 4), r[0], ...r.slice(5)]) : PLACES);
    const f = { ...cfg, track: cup.tracks[round - 1] };
    running = null;
    last = f;
    ui.results(results(players).map((r) => ({ ...r, place: PLACES[round - 1][r.id], time: r.time ? 160 + PLACES[round - 1][r.id] * 1.9 : 0 })), f, null);
  },
  trialResults(isNew = true) {
    const cfg = dev.cfg(1, { mode: 'trial', bots: 0, fighting: false });
    startHud(cfg);
    running = null;
    ui.results(results(1).slice(0, 1).map((r) => ({ ...r, place: 1 })), cfg, { time: isNew ? 164.79 : 163.42, isNew });
  },
  tell: (r: RaceReport | null) => void ((game as { report: RaceReport | null }).report = r),
  /** the first n challenges are done */
  did: (n: number) => void ((game as { challenges: Record<string, number> }).challenges = Object.fromEntries(CHALLENGES.slice(0, n).map((c, i) => [c.id, 1.7966e12 + i * 4e7]))),
  /** press a thing on the open page, as a click would */
  click: (id: string) => void document.querySelector(`.screen:last-child [data-i=${id}]`)?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })),
  quitCallsMenu: true,
  menuDelay: 0,
  /** nextCupRace() resolves without a race */
  dudRace: false,
  over: null as Partial<HudFrame> | null,
  setPads: (kinds: string[]) => void (pads = kinds.map((k, i) => (k ? makePad(k, i) : (null as unknown as Gamepad)))),
  pads: () => pads,
  /** press and hold or release: button number, or axis as 'a0', 'a1' */
  btn(i: number, b: number, v: number) {
    const p = pads[i].buttons[b] as { pressed: boolean; value: number };
    p.pressed = v > 0.5;
    p.value = v;
  },
  axis: (i: number, a: number, v: number) => void ((pads[i].axes as number[])[a] = v),
  event: (v: number, e: GameEvent, byMe = false, who?: string) => ui.event(v, e, byMe, who),
  cfg: (n: number, more: Partial<RaceConfig> = {}): RaceConfig => ({
    mode: 'race', track: 'blackpine', bots: 8 - n, difficulty: 1, fighting: true,
    players: Array.from({ length: n }, (_, i): LocalPlayer => ({ device: (['kb1', 'kb2', 'pad:0', 'pad:1'] as const)[i], look: i ? look([0, 4, 6, 3][i], ['', 'Tundra', 'Mags', 'Oleander'][i], [0, 4, 88, 15][i]) : game.profile.look })),
    ...more,
  }),
  pause: (by?: 'kb1' | `pad:${number}`) => ((frozen = true), ui.pause(true, by)),
  /** run n HUD frames for every viewport back to back and return the mean cost of one whole frame in ms */
  bench(n: number) {
    const t = performance.now();
    for (let k = 0; k < n; k++) {
      simulate(20 + k / 60);
      for (let v = 0; v < frames.length; v++) ui.hud(v, frames[v]);
    }
    return (performance.now() - t) / n;
  },
  cost: () => cost / Math.max(1, costN),
  resetCost: () => void (cost = costN = 0),
};
declare global {
  interface Window {
    dev: typeof dev;
  }
}
window.dev = dev;
dev.setPads((q.get('pads') ?? '').split(',').filter(Boolean));
setBg(dev.bg);

let prev = performance.now();
const loop = (now: number) => {
  input.poll(now / 1000);
  const menuOpen = ui.update(Math.min(0.1, (now - prev) / 1000));
  prev = now;
  if (running && !frozen && !menuOpen) {
    simulate((now - t0) / 1000);
    const a = performance.now();
    for (let v = 0; v < frames.length; v++) ui.hud(v, frames[v]);
    cost += performance.now() - a;
    costN++;
  }
  requestAnimationFrame(loop);
};
requestAnimationFrame(loop);
ui.title();
const n = Number(q.get('players') ?? 1);
const goTo: Record<string, () => void> = {
  cup: () => (ui.menu(), dev.click('cup')),
  trial: () => (ui.menu(), dev.click('trial')),
  trialresults: () => dev.trialResults(),
  cupresults: () => dev.cupResults(1, n),
  standings: () => (dev.cupResults(2, n), dev.click('standings')),
  cupover: () => dev.cupResults(3, n),
  podium: () => (dev.cupResults(3, n), dev.click('standings')),
  report: () => {
    const c = dev.cfg(n);
    startHud(c);
    dev.tell(story(n));
    ui.results(results(n), c, { time: 163.42, isNew: true });
    dev.click('report');
  },
  challenges: () => {
    dev.did(11);
    ui.menu();
    dev.click('challenges');
  },
};
goTo[q.get('go') ?? '']?.();
