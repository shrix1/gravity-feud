/** The cup: its set-up page, the standings between the races, and the podium. */
import type { Difficulty } from '../../shared/types.ts';
import { MAX_RIDERS } from '../../shared/types.ts';
import type { CupRow, CupState, TrackInfo } from './api.ts';
import { button, choice, sign, ties, toggle, type Item, type Make, type Row } from './core.ts';
import { courseMap, coursePicture } from './course.ts';
import type { Ctx } from './ctx.ts';
import { CUPS, DIFFICULTY, DIFFICULTY_NOTE } from './data.ts';
import { h, inkOn, ordinal, raw, thousands } from './dom.ts';
import { crewChips, joinedSlots, lineup, split } from './screens.ts';

const POINTS = [15, 12, 10, 8, 6, 4, 2, 1];
const calm = () => document.documentElement.classList.contains('calm');

/** One mountain of the cup: its number, picture, name and figures. */
function leg(t: TrackInfo, n: number): HTMLElement {
  const el = h('div.leg');
  const draw = () => {
    const photo = coursePicture(t, draw);
    el.replaceChildren(
      ties(),
      h('b.n', null, n),
      photo ?? h('div.sheet', null, raw(courseMap(t, 300, 170))),
      h('div.about', null, h('h3', null, t.name), h('p', null, t.place), h('p.len', null, `${thousands(t.lengthM)} m long`), h('p.len', null, `${thousands(t.dropM)} m down`)),
    );
  };
  draw();
  return el;
}

/** Ask once more before something is lost. The safe answer has the focus. */
export const confirm = (c: Ctx, o: { title: string; text: string; stay: string; go: string; run: () => void }): Make => () => {
  const { s, game } = c;
  const back = () => (game.sound('back'), s.pop());
  const items = [button('stay', o.stay, back, 'line'), button('go', o.go, () => (game.sound('ok'), o.run()), 'line')];
  return {
    name: 'confirm',
    el: h('section.dialog', null, h('div.board.ask', null, h('h2', null, o.title), h('p', null, o.text), h('div.two', null, ...items.map((i) => i.el)))),
    items,
    back,
    prompts: () => [{ key: 'ok', label: 'Choose' }, { key: 'back', label: o.stay }],
  };
};
export const askLeave = (c: Ctx, run: () => void): Make =>
  confirm(c, { title: 'Leave the cup?', text: 'The points so far are lost.', stay: 'Stay in the cup', go: 'Leave cup', run });

// ------------------------------------------------------------------ set-up
export const cupSetup = (c: Ctx): Make => () => {
  const { s, game } = c;
  const p = game.profile;
  const crowd = () => c.cupSplit && joinedSlots(c).length >= 2;
  if (!crowd()) c.cupSplit = false;
  const humans = c.cupSplit ? joinedSlots(c).length : 1;
  const least = humans < 2 ? 1 : 0;
  const bots = () => Math.max(least, Math.min(p.bots, MAX_RIDERS - humans));
  // a cup needs all of its courses
  const cups = CUPS.filter((q) => q.legs.every((i) => game.tracks[i]));
  const cup = () => cups.find((q) => q.id === p.cup) ?? cups[0];
  const legs = () => cup()?.legs.map((i) => game.tracks[i]) ?? game.tracks.slice(0, 3);
  const saved = <T>(fn: (v: T) => void) => (v: T) => (fn(v), c.save());

  const pick = () => {
    game.sound('ok');
    s.push(split(c));
  };
  const who = choice<boolean>(s, 'players', 'Players', [[false, 'Just me'], [true, `${Math.max(2, humans)} players`]], () => c.cupSplit, () => {}, { note: 'Two to four can share the screen', ok: pick });
  who.adjust = () => {
    if (!c.cupSplit) return pick();
    c.cupSplit = false;
    game.sound('tick');
    s.rebuild();
  };
  const diff = choice<Difficulty>(s, 'difficulty', 'Rivals ride like', DIFFICULTY.map((d, i) => [i as Difficulty, d]), () => p.difficulty, saved((v) => ((p.difficulty = v), (dn.textContent = DIFFICULTY_NOTE[v]))), { note: DIFFICULTY_NOTE[p.difficulty], ends: true });
  const dn = diff.el.querySelector('small')!;
  const wall = h('div.legs');
  const hang = () => {
    const l = legs();
    wall.classList.toggle('six', l.length > 3);
    wall.replaceChildren(...l.map((t, i) => leg(t, i + 1)));
  };
  hang();
  const series = choice<string>(s, 'cup', 'Cup', cups.map((q) => [q.id, q.name]), () => cup()?.id ?? '', saved((v) => {
    p.cup = v;
    cn.textContent = cup().note;
    hang();
  }), { note: cup()?.note ?? '', ends: true });
  const cn = series.el.querySelector('small')!;
  const rows: Row[] = [
    ...(cups.length > 1 ? [series] : []),
    who,
    diff,
    choice<number>(s, 'bots', 'Rivals', Array.from({ length: MAX_RIDERS - humans + 1 - least }, (_, i) => i + least).map((n) => [n, n ? String(n) : 'None']), bots, saved((v) => (p.bots = v)), { ends: true }),
    toggle(s, 'fighting', 'Fighting', () => p.fighting, saved((v) => (p.fighting = v))),
  ];
  const go = () => {
    const players = lineup(c, c.cupSplit);
    if (!players) return;
    game.sound('start');
    c.startCup({ mode: 'race', track: legs()[0].id, legs: legs().map((t) => t.id), players, bots: bots(), difficulty: p.difficulty, fighting: p.fighting });
  };
  const start = button('start', 'Start the cup', go, 'big');
  const el = h(
    'section.setup.cupset',
    null,
    wall,
    h('div.slab.right', null, sign('Cup'), c.cupSplit ? crewChips(c) : null, h('div.rows', null, ...rows.map((r) => r.el)), h('div.pays', null, h('span', null, 'Points'), ...POINTS.map((n, i) => h('b', { title: `${i + 1}${ordinal(i + 1)}` }, n))), start.el),
  );
  return {
    name: 'cup',
    el,
    items: [...rows, start],
    start: 'start',
    prompts: () => [{ key: 'ok', label: 'Choose' }, { key: 'leftright', label: 'Change' }, { key: 'start', label: 'Start', run: go, padOnly: true }, { key: 'back', label: 'Back' }],
  };
};

// ------------------------------------------------------------------ standings
const swatch = (r: CupRow) => h('i.sw1', { style: `background:${r.colour}` });
/** The table before the race just finished: who has moved, and from where. */
export function before(table: CupRow[]): CupRow[] {
  return table.map((r, i) => ({ r, i })).sort((a, b) => b.r.points - b.r.gained - (a.r.points - a.r.gained) || a.i - b.i).map((q) => q.r);
}

function standingsTable(cup: CupState, moving: boolean): HTMLElement {
  const old = before(cup.table);
  const rows = cup.table.map((r, i) => {
    const from = cup.round > 1 ? old.indexOf(r) - i : 0;
    const el = h(`div.srow${r.me ? '.me' : ''}`, { style: `--paint:${r.colour}` }, h('b', null, i + 1), h('i.mv' + (from > 0 ? '.up' : from < 0 ? '.dn' : '')), swatch(r), h('span', null, r.name), h('em', null, r.gained ? `+${r.gained}` : '0'), h('strong', null, r.points));
    if (moving && from && !calm())
      el.animate([{ transform: `translateY(${from * 100}%)` }, { transform: `translateY(${from * 100}%)`, offset: 0.4 }, { transform: 'none' }], { duration: 760, easing: 'cubic-bezier(.3,.9,.3,1)', fill: 'backwards' });
    return el;
  });
  return h('div.slip.cuptable', null, h('div.cap', null, h('h2', null, cup.over ? 'Final standings' : 'Standings'), h('span', null, `After race ${cup.round} of ${cup.rounds}`)), h('div.srow.hd', null, h('b'), h('i'), h('i'), h('span', null, 'Rider'), h('em', null, 'This race'), h('strong', null, 'Total')), ...rows);
}

export const standings = (c: Ctx, cup: CupState, done: (what: 'next' | 'menu') => void): Make => () => {
  const { s, game } = c;
  const next = game.tracks.find((t) => t.id === cup.tracks[cup.round]);
  const go = () => (game.sound('start'), done('next'));
  const leave = () => {
    game.sound('ok');
    s.push(askLeave(c, () => done('menu')), true);
  };
  const items: Item[] = [button('next', 'Next race', go, 'big'), button('leave', 'Leave cup', leave, 'line')];
  return {
    name: 'standings',
    el: h('section.results.cupres', null, h('div.left', null, sign('Cup'), h('p.upnext', null, `Next, race ${cup.round + 1} of ${cup.rounds}`), next ? leg(next, cup.round + 1) : null), standingsTable(cup, true), h('div.acts', null, ...items.map((i) => i.el))),
    items,
    back: leave,
    prompts: () => [{ key: 'ok', label: 'Choose' }, { key: 'back', label: 'Leave cup' }],
  };
};

// ------------------------------------------------------------------ podium
export const podium = (c: Ctx, cup: CupState, done: (what: 'cup' | 'menu') => void): Make => () => {
  const { game } = c;
  const t = cup.table;
  const mine = t.filter((r) => r.me);
  const won = t[0]?.me;
  const step = (r: CupRow | undefined, n: number) =>
    r
      ? h(`div.step.s${n}${r.me ? '.me' : ''}`, null, h('div.who', { style: `--paint:${r.colour};--on:${inkOn(r.colour)}` }, h('span', null, r.name), h('b', null, `${r.points} points`)), h('div.block', null, n))
      : null;
  const line = !t.length ? '' : won ? (mine.length > 1 ? `${t[0].name} wins the cup` : 'You win the cup') : `${t[0].name} wins the cup`;
  const yours = h('div.yours', null, ...mine.map((r) => {
    const at = t.indexOf(r) + 1;
    return h('div', null, h('i', { style: `background:${r.colour}` }), h('b', null, `${at}${ordinal(at)}`), h('span', null, mine.length > 1 ? r.name : `Your place, ${r.points} points`));
  }));
  const items: Item[] = [button('again', 'New cup', () => (game.sound('ok'), done('cup')), 'big'), button('menu', 'Main menu', () => (game.sound('ok'), done('menu')), 'line')];
  return {
    name: 'podium',
    el: h('section.results.podium', null, h('div.pleft', null, sign('Cup result'), h('h1' + (won ? '.won' : ''), null, line), h('div.steps3', null, step(t[1], 2), step(t[0], 1), step(t[2], 3))), h('div.pright', null, yours, standingsTable(cup, false)), h('div.acts', null, ...items.map((i) => i.el))),
    items,
    back: () => (game.sound('back'), done('menu')),
    prompts: () => [{ key: 'ok', label: 'Choose' }, { key: 'back', label: 'Main menu' }],
  };
};
