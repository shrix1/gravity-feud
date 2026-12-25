/** Title, main menu, race setup, split-screen joining, rider, credits. */
import type { MenuPress } from '../input/input.ts';
import type { Daylight, DeviceId, Difficulty, LocalPlayer, RaceConfig, RiderLook } from '../../shared/types.ts';
import type { TrackInfo } from './api.ts';
import { type FrameId, MAX_RIDERS, type ShellId, SUSPENSION, TYRES } from '../../shared/types.ts';
import { button, choice, plate, sign, slam, slider, ties, toggle, type Item, type Make, type Row } from './core.ts';
import { courseMap, coursePicture, courseProfile } from './course.ts';
import { bestTimes } from './board.ts';
import { challenges } from './challenges.ts';
import { cupSetup } from './cup.ts';
import type { Ctx, JoinSlot, SetupMode } from './ctx.ts';
import { nextFrame, nextShell, openFrames, openShells } from './rewards.ts';
import { count } from '../game/challenges.ts';
import { CREDITS, DIFFICULTY, DIFFICULTY_NOTE, KITS, PAINT, PARTS, type PaintKey } from './data.ts';
import { MEDAL, medalFor, clamp, clock, h, inkOn, listed, raw, thousands, wrap } from './dom.ts';
import { letterEntry } from './entry.ts';
import { keyGlyph, menuGlyph } from './glyphs.ts';
import { logoSvg } from './logo.ts';
import { hub, joinRoom } from './online.ts';
import { options } from './options.ts';

export const NAME_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-. ';
export const cleanName = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 12);

/** Joining by link: read once, then taken out of the address so that a reload starts clean. */
export function roomFromUrl(): string | null {
  const m = /^[A-Za-z0-9]{4}$/.exec(new URLSearchParams(location.search).get('room') ?? '');
  return m ? m[0].toUpperCase() : null;
}

// ------------------------------------------------------------------ title
export const title = (c: Ctx): Make => () => {
  const { s, game } = c;
  const room = roomFromUrl();
  const gl = h('span.g');
  const line = h('div.press', null, gl, h('span', null, room ? `Press any button to join room ${room}` : 'Press any button'));
  // a phone or a tablet on its own: the menus answer to a finger, the bike does not
  const bare = matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches;
  const need = h('div.need', { hidden: '' }, 'To ride you need a game controller or a keyboard. Connect one to this device.');
  const el = h('section.title', null, h('div.tapeline.t1'), h('div.tapeline.t2'), raw(logoSvg()), line, need);
  // before anything is touched, a connected pad is the better guess
  const guess = () => {
    const pad = game.input.devices().find((d) => d.kind !== 'keyboard');
    const untouched = !s.mouse && !touched && !game.input.lastDevice.startsWith('pad:');
    gl.innerHTML = menuGlyph(untouched && pad ? pad.kind : s.kind, 'ok');
    need.hidden = !bare || !!pad;
  };
  let touched = false;
  const go = () => {
    s.anyKey = null;
    game.sound('start');
    if (room) {
      s.reset(menu(c), hub(c), joinRoom(c, room));
      const u = new URL(location.href);
      u.searchParams.delete('room');
      history.replaceState(null, '', u);
    } else s.reset(menu(c));
  };
  s.anyKey = go;
  el.addEventListener('pointerdown', go);
  guess();
  return {
    name: 'title',
    el,
    items: [],
    prompts: () => [],
    back: () => {},
    devices: guess,
    press: (p) => {
      touched = true;
      if (p.key === 'up' || p.key === 'down' || p.key === 'left' || p.key === 'right') guess();
      else go();
      return true;
    },
    close: () => (s.anyKey = null),
  };
};

// ------------------------------------------------------------------ main menu
export const menu = (c: Ctx): Make => () => {
  const { s, game } = c;
  const note = h('p.said');
  const say: Record<string, string> = {
    race: 'You against the hill, and seven people who want you off it',
    cup: 'Three mountains, one table. Fifteen points for a win',
    split: 'Two to four on one screen. Pads, and both halves of the keyboard',
    online: 'Quick match, or a room with a four-letter code',
    trial: 'No rivals. The clock is enough',
    challenges: 'Twenty-four things to do on the way down',
    rider: 'Your number, your colours, your bike',
    options: 'Picture, sound, controls, and how to ride',
    credits: 'Who made what',
  };
  const go = (m: Make) => () => {
    game.sound('ok');
    s.push(m);
  };
  const setupAs = (m: SetupMode) => () => {
    c.mode = m;
    go(setup(c))();
  };
  const items: Item[] = [
    button('race', 'Race', setupAs('race')),
    button('cup', 'Cup', () => ((c.mode = 'cup'), go(cupSetup(c))())),
    button('split', 'Split screen', () => ((c.mode = 'split'), go(split(c))())),
    button('online', 'Online', go(hub(c))),
    button('trial', 'Time trial', setupAs('trial')),
    button('challenges', 'Challenges', go(challenges(c))),
    button('rider', 'Rider', go(rider(c))),
    button('options', 'Options', go(options(c))),
    button('credits', 'Credits', go(credits(c))),
  ];
  const p = game.profile;
  const mine = plate(p.look.number, p.look.name, 'mine');
  mine.style.setProperty('--paint', p.look.primary);
  mine.append(h('span.tally', null, `${p.races} ${p.races === 1 ? 'race' : 'races'}, ${p.wins} won`));
  const el = h('section.menu', null, h('div.slab', null, raw(logoSvg()), h('nav', null, ...items.map((i) => i.el)), note), mine);
  el.addEventListener('focused', () => {
    note.textContent = say[s.cur?.id ?? 'race'];
    if (!document.documentElement.classList.contains('calm')) mine.animate([{ rotate: '2.6deg' }, { rotate: '-1.4deg' }, { rotate: '.6deg' }, { rotate: '0deg' }], { duration: 340, easing: 'ease-out' });
  });
  return { name: 'menu', el, items, prompts: () => [{ key: 'ok', label: 'Choose' }, { key: 'back', label: 'Title' }], back: () => (game.sound('back'), s.reset(title(c))) };
};

// ------------------------------------------------------------------ who rides
export const joinedSlots = (c: Ctx) => c.slots.filter(Boolean) as JoinSlot[];
export const crewChips = (c: Ctx) => h('div.crew', null, ...joinedSlots(c).map((q) => h('span', { style: `background:${q.look.primary};color:${inkOn(q.look.primary)}` }, q.look.number)));
/** The local players of a race; null (and a word about it) when one of them has no controller any more. */
export function lineup(c: Ctx, many: boolean): LocalPlayer[] | null {
  const { s, game } = c;
  if (!many) return [{ device: game.input.lastDevice, look: game.profile.look }];
  const gone = c.slots.findIndex((q) => q && !game.input.connected(q.device));
  if (gone >= 0) {
    game.sound('error');
    s.notice(`Player ${gone + 1}'s controller is not connected`, 'warn');
    return null;
  }
  return joinedSlots(c).map((q) => ({ device: q.device, look: q.look }));
}

// ------------------------------------------------------------------ course and race options
/** Who rides ahead of you in a time trial. */
export const ghostRow = (c: Ctx): Row =>
  choice<'mine' | 'best' | 'off'>(c.s, 'ghost', 'Ride against', [['mine', 'My best'], ['best', 'Fastest online'], ['off', 'Nobody']], () => c.game.settings.ghost, (v) => ((c.game.settings.ghost = v), c.save()), { note: 'Shows a ghost on the course' });

/** The three times to beat, with the ones already won filled in. */
const medals = (t: TrackInfo) => {
  if (!t.medals) return '';
  const got = medalFor(t.medals, t.bestTime);
  return h('div.medals', null, ...t.medals.map((s, i) => h(`span.m${i}${i >= got ? '.won' : ''}`, { title: `${MEDAL[i]} medal` }, h('i'), clock(s).replace(/\.\d+$/, ''))));
};

export const setup = (c: Ctx): Make => () => {
  const { s, game } = c;
  const p = game.profile;
  const trial = c.mode === 'trial';
  const humans = c.mode === 'split' ? Math.max(1, c.slots.filter(Boolean).length) : 1;
  const maxBots = MAX_RIDERS - humans;
  // with more people there is room for fewer rivals; the number kept for riding alone stays what it is
  const bots = () => Math.max(humans < 2 ? 1 : 0, Math.min(p.bots, maxBots));

  const board = trial ? bestTimes(c) : null;
  board?.load(c.track().id, c.track().name);
  const face = h('div.course');
  const many = game.tracks.length > 1;
  const draw = () => {
    const t = c.track();
    const photo = coursePicture(t, () => draw());
    face.replaceChildren(
      ties(),
      h('div.sheet', null, raw(courseMap(t, 330, photo ? 640 : 440))),
      h(
        'div.facts',
        null,
        photo,
        h('h2', null, t.name),
        h('p.place', null, t.place),
        h('p.blurb', null, t.locked ? 'Locked. Finish the course before this one on the podium to open it.' : t.blurb),
        h('dl', null, h('div', null, h('dt', null, 'Length'), h('dd', null, thousands(t.lengthM), h('small', null, 'm'))), h('div', null, h('dt', null, 'Drop'), h('dd', null, thousands(t.dropM), h('small', null, 'm'))), h('div.best', null, h('dt', null, 'Your best'), h('dd', null, t.bestTime ? clock(t.bestTime) : 'None yet'))),
        medals(t),
        h('div.prof', null, raw(courseProfile(t, 300, 60)), h('span', null, 'Start'), h('span', null, 'Finish')),
      ),
      many ? h('div.picks', null, ...game.tracks.map((q) => h('span' + (q.id === t.id ? '.at' : '') + (q.locked ? '.shut' : ''), { onclick: () => q.id !== t.id && show(q.id) }, q.name, q.locked ? h('small', null, 'Locked') : null))) : '',
    );
    face.classList.toggle('locked', !!t.locked);
    face.classList.toggle('pictured', !!photo);
  };
  draw();
  const show = (id: string, d = 1) => {
    p.track = id;
    c.save();
    draw();
    slam(face, d);
    game.sound('tick');
    trackRow.sync();
    board?.load(id, c.track().name);
  };
  const turn = (d: number) => {
    const n = game.tracks.length;
    if (n < 2) return game.sound('error');
    const k = game.tracks.findIndex((t) => t.id === c.track().id);
    show(game.tracks[wrap(k + d, n)].id, d);
  };
  const go = () => {
    if (c.track().locked) {
      game.sound('error');
      return s.notice('That course is still locked', 'warn');
    }
    const players = lineup(c, c.mode === 'split');
    if (!players) return;
    const cfg: RaceConfig = { mode: trial ? 'trial' : 'race', track: p.track, players, bots: trial ? 0 : bots(), difficulty: p.difficulty, fighting: trial ? false : p.fighting, light: p.light };
    game.sound('start');
    c.start(cfg);
  };
  const trackRow = choice(s, 'track', 'Course', game.tracks.map((t) => [t.id, t.name]), () => c.track().id, () => {}, { ok: go });
  trackRow.adjust = turn;
  const saved = <T>(fn: (v: T) => void) => (v: T) => (fn(v), c.save());
  const diff = choice<Difficulty>(s, 'difficulty', 'Rivals ride like', DIFFICULTY.map((d, i) => [i as Difficulty, d]), () => p.difficulty, saved((v) => ((p.difficulty = v), (dn.textContent = DIFFICULTY_NOTE[v]))), { note: DIFFICULTY_NOTE[p.difficulty], ends: true });
  const dn = diff.el.querySelector('small')!;
  // a single course is no choice: the card already names it
  const rows: Item[] = many ? [trackRow] : [];
  rows.push(choice<Daylight>(s, 'light', 'Sky', [['day', 'Midday'], ['evening', 'Evening'], ['storm', 'Storm'], ['night', 'Night']], () => p.light, saved((v) => (p.light = v)), { ends: true }));
  if (trial) rows.push(ghostRow(c));
  else
    rows.push(
      diff,
      choice<number>(s, 'bots', 'Rivals', Array.from({ length: maxBots + 1 - (humans < 2 ? 1 : 0) }, (_, i) => i + (humans < 2 ? 1 : 0)).map((n) => [n, n ? String(n) : 'None']), bots, saved((v) => (p.bots = v)), { ends: true }),
      toggle(s, 'fighting', 'Fighting', () => p.fighting, saved((v) => (p.fighting = v))),
    );
  const start = button('start', trial ? 'Beat the clock' : 'Start race', go, 'big');
  // left and right mean the course here, too: that is what you look at
  if (many) start.adjust = turn;
  const items = [...rows, start];
  const crew = c.mode === 'split' ? crewChips(c) : null;
  const el = h('section.setup', null, face, h('div.slab.right', null, sign(trial ? 'Time trial' : c.mode === 'split' ? 'Split screen' : 'Race'), crew, h('div.rows', null, ...rows.map((r) => r.el)), start.el, board?.el));
  el.classList.toggle('timed', trial);
  return {
    name: 'setup',
    el,
    close: () => board?.close(),
    items,
    start: 'start',
    prompts: () => [{ key: 'ok', label: 'Choose' }, { key: 'leftright', label: 'Change' }, ...(many ? [{ key: 'tabs' as const, label: 'Course' }] : []), { key: 'start', label: 'Start', run: go, padOnly: true }, { key: 'back', label: 'Back' }],
    press: (q) => {
      if (q.key !== 'tabL' && q.key !== 'tabR') return false;
      turn(q.key === 'tabL' ? -1 : 1);
      return true;
    },
  };
};

// ------------------------------------------------------------------ split screen
export const split = (c: Ctx): Make => () => {
  const { s, game } = c;
  // whoever unplugged since the last visit is gone
  c.slots.forEach((q, i) => {
    if (q && !game.input.connected(q.device)) c.slots[i] = null;
    else if (q) (q.ready = false), (q.hold = 0);
  });
  const boxes = [0, 1, 2, 3].map(() => h('div.slot'));
  const foot = h('p.foot');
  const el = h('section.split', null, sign('Split screen'), h('div.slots', null, ...boxes), foot);
  const joined = () => joinedSlots(c);
  const all = () => joined().length >= 2 && joined().every((q) => q.ready);

  const free = () => {
    const used = new Set(joined().map((q) => q.device));
    return game.input.devices().filter((d) => !used.has(d.id));
  };
  const drawSlot = (i: number, hit = false) => {
    const box = boxes[i];
    const q = c.slots[i];
    box.className = `slot${q ? ' in' : ''}${q?.ready ? ' ready' : ''}`;
    if (!q) {
      // one join button per device that is still free
      const seen = new Set<string>();
      const how = free().flatMap((d) => {
        const g = menuGlyph(d.kind, 'ok', d.id);
        if (seen.has(g)) return [];
        seen.add(g);
        return [raw(`<span class="g">${g}</span>`)];
      });
      box.replaceChildren(h('b.ghost', null, i + 1), h('p', null, 'Press'), h('div.how', null, ...how), h('p', null, 'to join'));
      return;
    }
    const kind = game.input.kindOf(q.device);
    const k = KITS.findIndex((t) => t.primary === q.look.primary && t.bikeA === q.look.bikeA);
    const label = game.input.devices().find((d) => d.id === q.device)?.label ?? 'Controller';
    const arrows = (row: 0 | 1) => (q.row === row && !q.ready ? raw(`<span class="lr">${menuGlyph(kind, 'leftright', q.device)}</span>`) : null);
    const pl = plate(q.look.number, `Player ${i + 1}`, 'side');
    pl.style.setProperty('--paint', q.look.primary);
    box.replaceChildren(
      pl,
      h('div.pick-row' + (q.row === 0 && !q.ready ? '.at' : ''), null, h('span.sw', null, ...[q.look.primary, q.look.secondary, q.look.accent].map((x) => h('i', { style: `background:${x}` }))), h('span', null, k < 0 ? 'Own colours' : KITS[k].name), arrows(0)),
      h('div.pick-row' + (q.row === 1 && !q.ready ? '.at' : ''), null, h('span.no', null, 'No.'), h('span', null, q.look.number), arrows(1)),
      h('div.dev', null, label),
      q.ready ? h('div.stamp', null, 'Ready') : h('div.act', null, raw(`<span class="g">${menuGlyph(kind, 'ok', q.device)}</span>`), 'Ready', raw(`<span class="g">${q.device === 'kb2' ? keyGlyph('Backspace') : menuGlyph(kind, 'back', q.device)}</span>`), 'Hold to leave'),
      h('div.hold'),
    );
    if (hit) box.classList.add('hit');
  };
  const drawAll = () => {
    boxes.forEach((_, i) => drawSlot(i));
    footer();
    s.drawPrompts();
  };
  const footer = () => {
    const n = joined().length;
    foot.textContent = n === 0 ? 'Two to four riders. Each half of the keyboard can be one.' : n === 1 ? 'One more rider needed' : all() ? 'Everyone is ready' : `Waiting for ${listed(joined().filter((q) => !q.ready).map((q) => `Player ${c.slots.indexOf(q) + 1}`))}`;
    el.classList.toggle('all', all());
  };
  const onward = () => {
    if (!all()) return game.sound('error');
    joined().forEach((q, k) => (k ? (game.profile.others[k - 1] = { ...q.look }) : null));
    c.save();
    game.sound('ok');
    if (c.mode === 'cup') {
      c.cupSplit = true;
      s.pop();
    } else s.push(setup(c));
  };
  const usedKit = (k: number, but: unknown) => joined().some((q) => q !== but && q.look.primary === KITS[k].primary);
  const join = (d: DeviceId) => {
    const i = c.slots.findIndex((q) => !q);
    if (i < 0) return game.sound('error');
    const base: RiderLook = i === 0 ? game.profile.look : (game.profile.others[i - 1] ?? { ...KITS[i], tyres: 1, suspension: 1, name: `Player ${i + 1}`, number: 10 * i + i });
    // guests ride a kit on a standard bike; the first rider brings their own
    const look: RiderLook = i === 0 ? { ...base } : { ...base, tyres: 1, suspension: 1 };
    if (joined().some((q) => q.look.primary === look.primary)) Object.assign(look, paint(KITS.findIndex((_, k) => !usedKit(k, null))));
    c.slots[i] = { device: d, look, row: 0, ready: false, hold: 0 };
    game.sound('ok');
    drawAll();
    drawSlot(i, true);
  };
  const paint = (k: number) => {
    const { name: _n, ...colours } = KITS[k];
    return colours;
  };
  const press = (p: MenuPress): boolean => {
    // input.ts files Backspace under the left half; here it is the right-hand player's way out
    const d: DeviceId = p.key === 'back' && p.device === 'kb1' && s.held.has('Backspace') && !s.held.has('Escape') ? 'kb2' : p.device;
    const i = c.slots.findIndex((q) => q?.device === d);
    const q = c.slots[i];
    if (!q) {
      if (p.key === 'ok' || p.key === 'start') join(d);
      else if (p.key === 'back') joined().length ? game.sound('error') : leave();
      return true;
    }
    if (p.key === 'ok' || p.key === 'start') {
      if (all()) onward();
      else {
        q.ready = !q.ready || p.key === 'start';
        game.sound('ok');
      }
    } else if (p.key === 'back') {
      if (q.ready) (q.ready = false), game.sound('back');
      else q.hold = 0.001;
    } else if (q.ready) return true;
    else if (p.key === 'up' || p.key === 'down') (q.row = q.row ? 0 : 1), game.sound('move');
    else if (p.key === 'left' || p.key === 'right') {
      const dir = p.key === 'left' ? -1 : 1;
      if (q.row === 1) q.look.number = wrap(q.look.number + dir, 100);
      else {
        let k = KITS.findIndex((t) => t.primary === q.look.primary);
        for (let n = 0; n < KITS.length; n++) if (((k = wrap(k + dir, KITS.length)), !usedKit(k, q))) break;
        Object.assign(q.look, paint(k));
      }
      game.sound('tick');
    } else return true;
    if (s.top?.name === 'split') drawAll();
    return true;
  };
  const leave = () => {
    game.sound('back');
    s.pop();
  };
  boxes.forEach((b, i) =>
    b.addEventListener('click', () => {
      const d = free().find((q) => q.kind === 'keyboard');
      const q = c.slots[i];
      if (!q) d ? join(d.id) : game.sound('error');
      else (q.ready = !q.ready), game.sound('ok'), drawAll();
    }),
  );
  drawAll();
  return {
    name: 'split',
    el,
    items: [],
    prompts: () => [...(all() ? [{ key: 'start' as const, label: c.mode === 'cup' ? 'Back to the cup' : 'Choose the course', run: onward }] : []), { key: 'back', label: joined().length ? 'Hold to leave' : 'Back', run: leave }],
    press,
    back: leave,
    devices: () => {
      c.slots.forEach((q, i) => {
        if (q && !game.input.connected(q.device)) {
          c.slots[i] = null;
          s.notice(`Player ${i + 1}'s controller was unplugged`, 'warn');
        }
      });
      drawAll();
    },
    tick: (dt) => {
      for (let i = 0; i < 4; i++) {
        const q = c.slots[i];
        if (!q || !q.hold) continue;
        if (s.backHeld(q.device)) q.hold += dt / 0.6;
        else q.hold = 0;
        (boxes[i].lastElementChild as HTMLElement).style.transform = `scaleX(${clamp(q.hold, 0, 1)})`;
        if (q.hold >= 1) {
          c.slots[i] = null;
          game.sound('back');
          drawAll();
        }
      }
    },
  };
};

// ------------------------------------------------------------------ rider
export const nameEntry = (c: Ctx, after: () => void): Make => () => {
  const { s, game } = c;
  const e = letterEntry(s, {
    slots: 12,
    chars: NAME_CHARS,
    value: game.profile.look.name,
    done: (v) => {
      const n = cleanName(v);
      if (!n) return game.sound('error');
      game.profile.look.name = n;
      c.save();
      game.sound('ok');
      s.pop();
      after();
    },
    cancel: () => (game.sound('back'), s.pop()),
  });
  return {
    name: 'name',
    el: h('section.dialog', null, h('div.board', null, h('h2', null, 'Rider name'), e.el, h('p', null, 'Type it, or turn the letters with the stick'))),
    items: [],
    press: e.press,
    close: e.close,
    prompts: () => [{ key: 'ok', label: 'Done', run: () => e.press({ device: 'kb2', key: 'start', repeat: false }) }, { key: 'alt', label: 'Rub out', padOnly: true }, { key: 'back', label: 'Cancel' }],
    back: () => (game.sound('back'), s.pop()),
  };
};

export const rider = (c: Ctx): Make => () => {
  const { s, game } = c;
  const look = game.profile.look;
  const pl = plate(look.number, look.name, 'hero');
  const before = JSON.stringify(look);
  const show = () => {
    pl.querySelector('.num')!.textContent = String(look.number);
    pl.querySelector('.who')!.textContent = look.name;
    pl.style.setProperty('--paint', look.primary);
    game.preview(look, page === 'bike');
    c.save();
  };
  type Page = 'kit' | 'bike';
  let page: Page = 'kit';
  const pages: Record<Page, Row[]> = { kit: [], bike: [] };
  const all = () => ([...pages.kit, ...pages.bike].forEach((r) => r.sync()), show());

  const wear = (i: number) => {
    for (const p of PARTS) look[p.key] = KITS[i][p.key];
    all();
  };

  const nameVal = h('span.val');
  const name: Row = { id: 'name', el: h('div.row', null, h('span.lb', null, 'Name'), nameVal), sync: () => (nameVal.textContent = look.name), ok: () => (game.sound('ok'), s.push(nameEntry(c, all), true)) };
  name.sync();
  const number = choice<number>(s, 'number', 'Number', Array.from({ length: 100 }, (_, i) => [i, String(i)]), () => look.number, (v) => ((look.number = v), show()));
  const kit = choice<number>(
    s,
    'kit',
    'Team kit',
    [[-1, 'Own mix'], ...KITS.map((k, i): [number, string] => [i, k.name])],
    () => KITS.findIndex((k) => PARTS.every((p) => k[p.key] === look[p.key])),
    (v) => wear(v),
  );
  const adj = kit.adjust!;
  kit.adjust = (d, r) => {
    // "own mix" is a result, not a choice: step over it
    const at = KITS.findIndex((k) => PARTS.every((p) => k[p.key] === look[p.key]));
    if (at < 0 || at + d < 0 || at + d >= KITS.length) {
      wear(d > 0 ? 0 : KITS.length - 1);
      game.sound('tick');
    } else adj(d, r);
  };
  pages.kit.push(name, number, kit);
  for (const p of PARTS) {
    const chips = PAINT.map((x, k) => h('i', { 'data-k': k, style: `background:${x}` }));
    const own = h('i.own', { 'data-k': PAINT.length }, '+');
    const row: Row = {
      id: p.key,
      el: h('div.row.paint', null, h('span.lb', null, p.label), h('span.chips', null, ...chips, own)),
      sync: () => {
        const at = PAINT.indexOf(look[p.key]);
        chips.forEach((x, k) => x.classList.toggle('at', k === at));
        own.classList.toggle('at', at < 0);
        own.style.background = at < 0 ? look[p.key] : '';
        own.style.color = at < 0 ? inkOn(look[p.key]) : '';
      },
      adjust: (d) => {
        const at = PAINT.indexOf(look[p.key]);
        look[p.key] = PAINT[at < 0 ? (d > 0 ? 0 : PAINT.length - 1) : wrap(at + d, PAINT.length)];
        game.sound('tick');
        all();
      },
      ok: () => (game.sound('ok'), s.push(mixer(c, p.key, p.label, all), true)),
      pick: (k) => {
        if (k === PAINT.length) return row.ok!({ device: 'kb1', mouse: true });
        look[p.key] = PAINT[k];
        game.sound('tick');
        all();
      },
    };
    row.sync();
    pages[p.page].push(row);
  }
  /** a setting with three positions and what it does, written underneath */
  const tune = (id: 'tyres' | 'suspension', label: string, opts: readonly { name: string; note: string }[]): Row => {
    const row = choice<number>(s, id, label, opts.map((o, i) => [i, o.name]), () => look[id], (v) => ((look[id] = v as 0 | 1 | 2), all()), { ends: true });
    const note = h('small.does');
    row.el.classList.add('tune');
    row.el.append(note);
    const sync = row.sync;
    row.sync = () => (sync(), (note.textContent = opts[look[id]].note));
    row.sync();
    return row;
  };
  // paint, or the metal that medals have earned
  const open = openFrames(game.tracks);
  const next = nextFrame(game.tracks);
  const frame = choice<number>(s, 'frame', 'Frame finish', open.map((f) => [f.id, f.name]), () => (open.some((f) => f.id === look.frame) ? look.frame! : 0), (v) => ((look.frame = v as FrameId), all()), { ends: true }) as Row;
  frame.el.classList.add('tune');
  frame.el.append(h('small.does', null, next ? `${next.frame.name}: for ${next.frame.ask}${next.have ? `. You have ${next.have}` : ''}` : 'You have earned them all'));
  pages.bike.push(tune('tyres', 'Tyres', TYRES), tune('suspension', 'Suspension', SUSPENSION), frame);
  // the same for the helmet, which challenges earn
  const n = count(game.challenges);
  const shells = openShells(n);
  const more = nextShell(n);
  const shell = choice<number>(s, 'shell', 'Helmet finish', shells.map((q) => [q.id, q.name]), () => (shells.some((q) => q.id === look.shell) ? look.shell! : 0), (v) => ((look.shell = v as ShellId), all()), { ends: true }) as Row;
  shell.el.classList.add('tune');
  shell.el.append(h('small.does', null, more ? `${more.name}: for ${more.need} challenges. You have ${n}` : 'You have earned them all'));
  pages.kit.push(shell);
  const shuffle = () => {
    const pick = () => PAINT[Math.floor(Math.random() * PAINT.length)];
    wear(Math.floor(Math.random() * KITS.length));
    look.accent = pick();
    game.sound('ok');
    all();
  };
  const mix = button('shuffle', 'Surprise me', shuffle, 'small');
  const items = (): Item[] => [...pages[page], mix];
  const tabs = (['kit', 'bike'] as const).map((k) => h('span.tab', { 'data-tab': k, onclick: () => turn(k) }, k === 'kit' ? 'Kit' : 'Bike'));
  const body = h('div.rows');
  const fill = () => {
    tabs.forEach((t) => t.classList.toggle('on', t.dataset.tab === page));
    body.replaceChildren(...pages[page].map((r) => r.el));
  };
  const turn = (k: Page) => {
    if (k === page) return;
    page = k;
    game.sound('move');
    game.preview(look, k === 'bike');
    // the card would cover the back wheel
    pl.classList.toggle('aside', k === 'bike');
    fill();
    s.setItems(items(), pages[k][0].id);
    s.drawPrompts();
  };
  fill();
  pl.style.setProperty('--paint', look.primary);
  game.preview(look);
  const painted = () => PARTS.some((p) => p.key === s.cur?.id);
  return {
    name: 'rider',
    el: h('section.rider', null, h('div.slab', null, h('div.top', null, sign('Rider'), h('div.tabs', null, ...tabs)), body, mix.el), pl),
    items: items(),
    prompts: () => [
      ...(s.cur?.id === 'name' || s.cur?.id === 'shuffle' ? [] : [{ key: 'leftright' as const, label: 'Change' }]),
      ...(s.cur?.id === 'name' ? [{ key: 'ok' as const, label: 'Edit' }] : painted() ? [{ key: 'ok' as const, label: 'Mix your own' }] : s.cur?.id === 'shuffle' ? [{ key: 'ok' as const, label: 'Choose' }] : []),
      { key: 'tabs', label: 'Kit, bike' },
      { key: 'alt', label: 'Surprise me', run: shuffle, padOnly: true },
      { key: 'back', label: 'Done' },
    ],
    press: (q) => {
      if (q.key !== 'tabL' && q.key !== 'tabR') return false;
      turn(page === 'kit' ? 'bike' : 'kit');
      return true;
    },
    close: () => {
      game.preview(null);
      // whoever has joined the split screen first is this rider as well; a guest in the same kit gets the one taken off
      const first = c.slots[0];
      if (!first || JSON.stringify(look) === before) return;
      const twin = c.slots.find((q) => q && q !== first && q.look.primary === look.primary);
      if (twin) for (const p of PARTS) twin.look[p.key] = first.look[p.key];
      first.look = { ...look };
    },
  };
};

/** Any colour at all, with three sliders that a stick can handle. */
const mixer = (c: Ctx, key: PaintKey, label: string, after: () => void): Make => () => {
  const { s, game } = c;
  const look = game.profile.look;
  const old = look[key];
  let [hue, sat, lig] = toHsl(old);
  const bike = PARTS.find((p) => p.key === key)?.page === 'bike';
  const chip = h('div.swatch');
  const put = () => {
    look[key] = toHex(hue, sat, lig);
    chip.style.background = look[key];
    rows[1].el.style.setProperty('--c', toHex(hue, 100, 50));
    rows[2].el.style.setProperty('--c', toHex(hue, sat, 50));
    game.preview(look, bike);
  };
  const rows = [
    slider(s, 'hue', 'Hue', { min: 0, max: 355, step: 5, show: String }, () => hue, (v) => ((hue = v), put())),
    slider(s, 'sat', 'Strength', { min: 0, max: 100, step: 4, show: (v) => `${v}%` }, () => sat, (v) => ((sat = v), put())),
    slider(s, 'lig', 'Light', { min: 6, max: 94, step: 4, show: (v) => `${v}%` }, () => lig, (v) => ((lig = v), put())),
  ];
  rows.forEach((r) => {
    r.el.classList.add(`mix-${r.id}`);
    r.ok = () => {
      game.sound('ok');
      c.save();
      s.pop();
      after();
    };
  });
  put();
  const back = () => {
    look[key] = old;
    game.preview(look, bike);
    game.sound('back');
    s.pop();
    after();
  };
  return { name: 'mixer', el: h('section.dialog.aside', null, h('div.board', null, h('h2', null, label), chip, h('div.rows', null, ...rows.map((r) => r.el)))), items: rows, back, prompts: () => [{ key: 'leftright', label: 'Change' }, { key: 'ok', label: 'Use it' }, { key: 'back', label: 'Keep the old one' }] };
};
function toHsl(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, l = (mx + mn) / 2;
  const hh = d === 0 ? 0 : mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [Math.round((hh * 60) / 5) * 5 % 360, Math.round(d === 0 ? 0 : (d / (1 - Math.abs(2 * l - 1))) * 100), Math.round(l * 100)];
}
function toHex(hue: number, s: number, l: number): string {
  const a = (s / 100) * Math.min(l / 100, 1 - l / 100);
  const f = (n: number) => {
    const k = (n + hue / 30) % 12;
    return Math.round((l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255).toString(16).padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

// ------------------------------------------------------------------ credits
export const credits = (c: Ctx): Make => () => {
  void c;
  return {
    name: 'credits',
    el: h('section.credits', null, h('div.slip', null, h('h2', null, 'Credits'), h('dl', null, ...CREDITS.flatMap(([k, v]) => [h('dt', null, k), h('dd', null, v)])), h('p', null, 'Every asset is public domain (CC0) or made for this game. Riders, courses and brands are invented.'))),
    items: [],
    prompts: () => [{ key: 'back', label: 'Back' }],
    press: (p) => p.key === 'ok' && (c.s.goBack(), true),
  };
};
