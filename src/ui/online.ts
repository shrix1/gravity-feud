/** Online: the desk (name, quick match, create, join) and the room itself. */
import type { Difficulty } from '../../shared/types.ts';
import { MAX_RIDERS } from '../../shared/types.ts';
import type { NetPlayer, RoomView } from './api.ts';
import { button, choice, plate, sign, toggle, type Item, type Make, type Row } from './core.ts';
import { courseMap, coursePicture, courseProfile } from './course.ts';
import type { Ctx } from './ctx.ts';
import { DIFFICULTY } from './data.ts';
import { h, inkOn, raw, thousands } from './dom.ts';
import { letterEntry } from './entry.ts';
import { nameEntry } from './screens.ts';

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const said = (e: unknown) => (e instanceof Error && e.message ? e.message : 'Could not reach the race server. Check your connection and try again.');

/** Runs one request at a time, shows what is going on, and lets the player walk away from it. */
function desk(c: Ctx, box: HTMLElement) {
  let turn = 0;
  let busy = false;
  const say = (cls: string, text: string) => {
    box.className = `status ${cls}`;
    box.textContent = text;
  };
  return {
    get busy() {
      return busy;
    },
    async run(what: string, job: () => Promise<RoomView>) {
      if (busy) return c.game.sound('error');
      const my = ++turn;
      busy = true;
      c.game.sound('ok');
      say('busy', what);
      try {
        await job();
        if (my !== turn) return;
        busy = false;
        c.s.reset(...home(c), room(c));
      } catch (e) {
        if (my !== turn) return;
        busy = false;
        say('bad', said(e));
        c.game.sound('error');
      }
    },
    /** true when there was something to stop */
    stop() {
      if (!busy) return false;
      turn++;
      busy = false;
      c.game.net.leave();
      say('', '');
      c.game.sound('back');
      return true;
    },
    clear: () => !busy && say('', ''),
  };
}
let menuMake: ((c: Ctx) => Make) | null = null;
/** screens.ts owns the main menu; it is handed over here so that a room can be left to it. */
export const setHome = (m: (c: Ctx) => Make) => (menuMake = m);
export const home = (c: Ctx): Make[] => [menuMake!(c), hub(c)];

export const hub = (c: Ctx): Make => () => {
  const { s, game } = c;
  const look = game.profile.look;
  const box = h('div.status', { 'aria-live': 'polite' });
  const d = desk(c, box);
  const nameVal = h('span.val', null, look.name);
  const name: Item = { id: 'name', el: h('div.row', null, h('span.lb', null, 'Riding as'), nameVal), ok: () => (game.sound('ok'), s.push(nameEntry(c, () => (nameVal.textContent = look.name)), true)) };
  let open = false;
  const create = choice<boolean>(s, 'create', 'Create a room', [[false, 'Private'], [true, 'Public']], () => open, (v) => (open = v), { note: 'Private rooms need the code', ok: () => void d.run('Opening a room', () => game.net.create({ public: open })) });
  const items: Item[] = [
    name,
    button('quick', 'Quick match', () => void d.run('Looking for a race', () => game.net.quickMatch()), 'big', 'First open room with space'),
    create,
    button('join', 'Join with a code', () => {
      if (d.busy) return game.sound('error');
      game.sound('ok');
      s.push(joinRoom(c));
    }, 'line'),
  ];
  return {
    name: 'online',
    el: h('section.online', null, h('div.slab', null, sign('Online'), h('div.rows', null, ...items.map((i) => i.el)), box)),
    items,
    start: 'quick',
    back: () => {
      if (d.stop()) return;
      game.sound('back');
      s.pop();
    },
    close: () => d.stop(),
  };
};

export const joinRoom = (c: Ctx, code = ''): Make => () => {
  const { s, game } = c;
  const box = h('div.status', { 'aria-live': 'polite' });
  const d = desk(c, box);
  const go = (v: string) => {
    if (v.length < 4 || /\s/.test(v)) {
      box.className = 'status bad';
      box.textContent = 'The code has four letters';
      return game.sound('error');
    }
    void d.run(`Joining ${v}`, () => game.net.join(v));
  };
  const back = () => {
    if (d.stop()) return;
    game.sound('back');
    s.pop();
  };
  const e = letterEntry(s, { slots: 4, chars: LETTERS, value: code, big: true, done: go, cancel: back });
  // came in by link: do not make them type what is already there
  if (code) setTimeout(() => go(code), 0);
  return {
    name: 'join',
    el: h('section.join', null, sign('Join a room'), e.el, box),
    items: [],
    press: (p) => (d.busy ? p.key !== 'back' : e.press(p)),
    close: () => (d.stop(), e.close()),
    back,
    prompts: () => [{ key: 'dpad', label: 'Turn the letter, or type', keysOnly: true }, { key: 'dpad', label: 'Turn the letter', padOnly: true }, { key: 'ok', label: 'Next', padOnly: true }, { key: 'start', label: 'Join', run: () => go(e.value()) }, { key: 'back', label: 'Back' }],
  };
};

export const room = (c: Ctx): Make => () => {
  const { s, game } = c;
  const { net } = game;
  const code = h('div.code');
  const list = h('div.riders');
  const state = h('p.foot');
  const count = h('div.starting', null, h('b'), h('span', null, 'Race is starting'));
  const seats = Array.from({ length: MAX_RIDERS }, () => {
    const num = h('b.no');
    const name = h('span.nm');
    const tag = h('span.tag');
    const ping = h('span.ping');
    const el = h('div.seat', null, num, name, tag, ping);
    return { el, num, name, tag, ping };
  });
  list.append(...seats.map((q) => q.el));
  const r0 = net.room;
  let wasHost = !!r0?.amHost;
  const get = <K extends keyof RoomView>(k: K, d: RoomView[K]) => net.room?.[k] ?? d;
  const me = (): NetPlayer | undefined => net.room?.players.find((p) => p.me);

  const rows: Row[] = [
    choice<string>(s, 'track', 'Course', game.tracks.filter((t) => !t.locked).map((t) => [t.id, t.name]), () => get('track', ''), (v) => net.configure({ track: v })),
    choice<Difficulty>(s, 'difficulty', 'Rivals ride like', DIFFICULTY.map((d, i) => [i as Difficulty, d]), () => get('difficulty', 1), (v) => net.configure({ difficulty: v }), { ends: true }),
    choice<number>(s, 'bots', 'Computer rivals', Array.from({ length: MAX_RIDERS }, (_, i) => [i, i ? String(i) : 'None']), () => get('bots', 0), (v) => net.configure({ bots: v }), { ends: true }),
    toggle(s, 'fighting', 'Fighting', () => get('fighting', true), (v) => net.configure({ fighting: v })),
    choice<boolean>(s, 'public', 'Room', [[false, 'Private'], [true, 'Public']], () => get('public', false), (v) => net.configure({ public: v })),
  ];
  // one course is no choice, but the others in the room still want to read its name
  const free: Row[] = game.tracks.filter((t) => !t.locked).length > 1 ? rows : rows.slice(1);
  const venue = h('div.venue');
  let drawn = '';
  const drawVenue = () => {
    const t = game.tracks.find((q) => q.id === get('track', ''));
    drawn = get('track', '');
    if (!t) return venue.replaceChildren();
    const photo = coursePicture(t, drawVenue);
    venue.replaceChildren(
      photo ?? '',
      h('div.sheet', null, raw(courseMap(t, 150, 200))),
      h('div.about', null, h('h2', null, t.name), h('p', null, t.place), h('p.len', null, `${thousands(t.lengthM)} m long, ${thousands(t.dropM)} m down`), photo ? null : h('div.prof', null, raw(courseProfile(t, 300, 60)))),
    );
  };
  const copy = button('copy', 'Copy the link', async () => {
    const url = net.shareUrl();
    try {
      await navigator.clipboard.writeText(url);
      game.sound('ok');
      s.notice('Link copied. Anyone who opens it lands in this room.');
    } catch {
      s.notice(url);
    }
  }, 'small');
  const ready = button('ready', 'Ready', () => {
    const m = me();
    if (!m) return game.sound('error');
    game.sound(m.ready ? 'back' : 'ok');
    net.setReady(!m.ready);
  }, 'line');
  const start = button('start', 'Start race', () => {
    game.sound('start');
    net.start();
  }, 'big');
  const items = (): Item[] => (net.room?.amHost ? [copy, ...free, ready, start] : [copy, ready]);
  const el = h('section.room', null, h('div.side', null, h('div.head', null, sign('Room'), code, copy.el), venue, list), h('div.slab.right', null, h('div.rows' + (r0?.amHost ? '' : '.fixed'), null, ...rows.map((r) => r.el)), state, h('div.two', null, ready.el, r0?.amHost ? start.el : null)), count);

  let shown = '';
  let from = 0;
  let last = 0;
  const sync = () => {
    const r = net.room;
    if (!r) return;
    if (r.amHost !== wasHost) {
      wasHost = r.amHost;
      if (r.amHost) s.notice('The host left. You run the room now.');
      return s.rebuild();
    }
    if (drawn !== r.track) drawVenue();
    if (shown !== r.code) {
      shown = r.code;
      code.replaceChildren(...[...r.code].map((ch) => plate(ch, '', 'letter')));
    }
    seats.forEach((q, i) => {
      const p = r.players[i];
      q.el.className = `seat${p ? (p.ready ? ' in ready' : ' in') : ''}${p?.me ? ' me' : ''}`;
      q.num.textContent = p ? String(p.look.number) : '';
      q.num.style.background = p ? p.look.primary : '';
      q.num.style.color = p ? inkOn(p.look.primary) : '';
      const bots = i - r.players.length < r.bots;
      q.name.textContent = p ? p.name : bots ? 'Computer rival' : 'Free start';
      q.el.classList.toggle('bot', !p && bots);
      q.tag.textContent = p ? [p.host ? 'Host' : '', p.ready ? 'Ready' : ''].filter(Boolean).join(', ') : '';
      q.ping.textContent = p && !p.me ? `${Math.round(p.ping)} ms` : '';
      q.ping.classList.toggle('slow', !!p && p.ping > 160);
    });
    rows.forEach((q) => q.sync());
    ready.el.classList.toggle('done', !!me()?.ready);
    ready.el.querySelector('.lb')!.textContent = me()?.ready ? 'Ready, waiting' : 'Ready up';
    const slow = r.players.filter((p) => !p.ready && !p.me);
    const alone = r.players.length < 2 && r.bots === 0;
    state.textContent = r.phase !== 'lobby' && r.phase !== 'results' ? 'A race is on. You join the next one.' : alone ? 'Share the code, or add computer rivals' : slow.length ? `Waiting for ${slow.length === 1 ? slow[0].name : `${slow.length} riders`}` : r.amHost ? (me()?.ready ? 'Everyone is ready' : 'Everyone else is ready') : 'Waiting for the host to start';
    // somebody who came in while the others are loading is not in that race
    const mine = me()?.slot;
    const starting = (r.phase === 'loading' || r.phase === 'countdown') && (!r.racing || (mine !== undefined && r.racing.includes(mine)));
    if (starting && !from) from = performance.now();
    if (!starting) from = 0;
    count.classList.toggle('go', starting);
  };
  sync();
  const off = net.onChange((r) => (r ? sync() : undefined));
  return {
    name: 'room',
    el,
    items: items(),
    start: r0?.amHost ? 'start' : 'ready',
    prompts: () => [{ key: 'ok', label: 'Choose' }, { key: 'alt', label: 'Copy the link', run: () => copy.ok!({ device: 'kb1', mouse: false }), padOnly: true }, { key: 'back', label: 'Leave the room' }],
    back: () => {
      game.sound('back');
      off();
      net.leave();
      s.reset(...home(c));
    },
    tick: () => {
      if (!from) return;
      const n = Math.max(1, 3 - Math.floor((performance.now() - from) / 1000));
      if (n !== last) {
        last = n;
        count.firstElementChild!.textContent = String(n);
        game.sound('tick');
      }
    },
    close: off,
  };
};
