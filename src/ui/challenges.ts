/** The board with the twenty-four challenges: which are done, since when, and what they earn. */
import { CHALLENGES, count, WIN_NOTE, wording, type Challenge } from '../game/challenges.ts';
import { sign, type Item, type Make } from './core.ts';
import type { Ctx } from './ctx.ts';
import { h, raw } from './dom.ts';
import { nextShell, SHELLS } from './rewards.ts';
import { setup } from './screens.ts';

/** the signs at a trail head: green circle, blue square, black diamond */
const SIGN = ['<circle cx="12" cy="12" r="8.6"/>', '<path d="M4 4h16v16H4z"/>', '<path d="M12 1.6 22.4 12 12 22.4 1.6 12z"/>'];
const WORD = ['Easy', 'Hard', 'Nasty'];
export const gradeSign = (g: 0 | 1 | 2, done = false) =>
  `<svg class="grade g${g}${done ? ' ok' : ''}" viewBox="0 0 24 24" role="img" aria-label="${WORD[g]}">${SIGN[g]}${done ? '<path class="tick" d="M6.500 12.400l3.800 4 7.400-8.600"/>' : ''}</svg>`;

const day = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

export const challenges = (c: Ctx): Make => () => {
  const { s, game } = c;
  const done = game.challenges;
  const n = count(done);
  const mph = game.settings.graphics.units === 'mph';
  const items: Item[] = [];
  /** the course it belongs to, ready to be started; one for anywhere keeps the course that is chosen */
  const ride = (q: Challenge) => () => {
    if (q.track) game.profile.track = q.track;
    c.mode = 'race';
    c.save();
    game.sound('ok');
    s.push(setup(c));
  };
  const card = (q: Challenge) => {
    const when = done[q.id];
    const el = h('div.ch' + (when ? '.done' : ''), null, raw(gradeSign(q.grade, !!when)), h('span', null, wording(q, mph), when ? h('small', null, day(when)) : null));
    items.push({ id: q.id, el, ok: ride(q) });
    return el;
  };
  const group = (name: string, list: Challenge[]) => {
    const have = list.filter((q) => done[q.id]).length;
    return h('div.chg', null, h('h3', null, name, h('small', null, `${have} of ${list.length}`)), ...list.map(card));
  };
  const courses = game.tracks.map((t) => ({ t, list: CHALLENGES.filter((q) => q.track === t.id) })).filter((g) => g.list.length);
  const pairs = Array.from({ length: Math.ceil(courses.length / 2) }, (_, i) => courses.slice(i * 2, i * 2 + 2));
  const grid = h('div.chs', null, h('div.col', null, group('Anywhere', CHALLENGES.filter((q) => !q.track))), ...pairs.map((p) => h('div.col', null, ...p.map((g) => group(g.t.name, g.list)))));

  // every eighth one earns something for the helmet: three flags along the bar
  const next = nextShell(n);
  const all = CHALLENGES.length;
  const bar = h(
    'div.chbar',
    null,
    h('b', null, String(n), h('small', null, `of ${all}`)),
    h('div.run', null, h('i', { style: `transform:scaleX(${n / all})` }), ...SHELLS.slice(1).map((q) => h('span' + (n >= q.need ? '.got' : ''), { style: `left:${(q.need / all) * 100}%` }, h('em', null, q.name)))),
    h('p', null, next ? `${next.need - n} more for ${next.prize}` : 'You have done them all'),
  );
  return {
    name: 'challenges',
    el: h('section.challenges', null, h('div.head', null, sign('Challenges'), bar), grid, h('p.chnote', null, WIN_NOTE)),
    items,
    start: (CHALLENGES.find((q) => !done[q.id] && items.some((i) => i.id === q.id)) ?? CHALLENGES[0]).id,
    prompts: () => [{ key: 'ok', label: 'Ride there' }, { key: 'back', label: 'Back' }],
  };
};
