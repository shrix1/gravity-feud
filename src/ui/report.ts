/** "Your race": everybody's place all the way down, and what else there is to say about it. */
import type { RaceConfig } from '../../shared/types.ts';
import type { RaceReport, ReportRider } from './api.ts';
import { sign, type Make } from './core.ts';
import type { Ctx } from './ctx.ts';
import { clock, h, ordinal, raw, thousands, type Kid } from './dom.ts';
import { signed } from './hud.ts';

const f = (v: number) => v.toFixed(2);
/** 1000 wide and 100 high whatever the window: the drawing is stretched, its lines keep their width */
const W = 1000;
const H = 100;

/** A place is held, then changed within one post: steps with slanted sides. */
export function placeLine(place: readonly number[], n: number): string {
  const y = (p: number) => ((p - 0.5) / n) * H;
  const x = (k: number) => ((k + 1) / place.length) * W;
  if (!place.length) return '';
  let d = `M0 ${f(y(place[0]))}`;
  for (let k = 1; k < place.length; k++) if (place[k] !== place[k - 1]) d += `L${f(x(k - 1))} ${f(y(place[k - 1]))}L${f(x(k))} ${f(y(place[k]))}`;
  return `${d}L${W} ${f(y(place.at(-1)!))}`;
}
/** One rider alone has no places: his speed instead. */
export function speedLine(v: readonly number[], top: number): string {
  return v.map((q, k) => `${k ? 'L' : 'M'}${f(((k + 1) / v.length) * W)} ${f(H - (q / top) * H * 0.92)}`).join('');
}

const FALL = '<svg class="mk fall" viewBox="0 0 24 24" aria-label="Fall"><circle cx="12" cy="12" r="10.500"/><path d="M7.500 7.500l9 9M16.500 7.500l-9 9"/></svg>';
const DOWN = '<svg class="mk won" viewBox="0 0 24 24" aria-label="Knock-down"><circle cx="12" cy="12" r="10.500"/><path d="M12 5.200l2 4.300 4.700.6-3.500 3.200.9 4.700L12 15.700 7.900 18l.9-4.700-3.500-3.200 4.700-.6z"/></svg>';

export const report = (c: Ctx, cfg: RaceConfig, r: RaceReport): Make => () => {
  const { s, game } = c;
  const mph = game.settings.graphics.units === 'mph';
  const unit = mph ? 'mph' : 'km/h';
  const spd = (v: number) => String(Math.round(v * (mph ? 2.23694 : 3.6)));
  const n = r.lines.length;
  const track = game.tracks.find((t) => t.id === cfg.track);
  const many = r.riders.length > 1;
  const alone = n < 2;
  const me = r.riders[0];

  // ---- the chart
  const top = Math.max(1, ...r.riders.flatMap((q) => q.speeds));
  /** where a mark sits, in per cent of the chart */
  const at = (q: ReportRider, x: number): [number, number] => {
    const line = r.lines.find((l) => l.me && l.name === q.name && l.colour === q.colour)?.place ?? [];
    const k = Math.max(0, Math.min(line.length - 1, Math.round(x * line.length) - 1));
    return [x * 100, alone ? 100 - ((q.speeds[Math.min(k, q.speeds.length - 1)] ?? 0) / top) * 92 : ((line[k] - 0.5) / n) * 100];
  };
  const lines = alone
    ? r.riders.map((q) => ({ me: true, colour: q.colour, d: speedLine(q.speeds, top) }))
    : [...r.lines].sort((a, b) => Number(a.me) - Number(b.me)).map((l) => ({ me: l.me, colour: l.colour, d: placeLine(l.place, n) }));
  const svg = raw(
    `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">` +
      (alone ? '' : Array.from({ length: n }, (_, i) => `<path class="gr" d="M0 ${f(((i + 0.5) / n) * H)}H${W}"/>`).join('')) +
      r.gates.map((g) => `<path class="gt" d="M${f(g * W)} 0V${H}"/>`).join('') +
      lines.map((l) => (l.me ? `<path class="own-b" d="${l.d}"/><path class="own" style="stroke:${l.colour}" d="${l.d}"/>` : `<path class="ln" d="${l.d}"/>`)).join('') +
      '</svg>',
  );
  const marks = r.riders.flatMap((q) => q.marks.map((m) => {
    const [x, y] = at(q, m.at);
    const el = raw(m.kind === 'fall' ? FALL : DOWN) as SVGElement;
    el.style.left = `${x}%`;
    el.style.top = `${y}%`;
    return el;
  }));
  const kinds = new Set(r.riders.flatMap((q) => q.marks.map((m) => m.kind)));
  const names = alone ? [] : [...r.lines].sort((a, b) => a.place.at(-1)! - b.place.at(-1)!).map((l) => h('span' + (l.me ? '.own' : ''), { style: `top:${((l.place.at(-1)! - 0.5) / n) * 100}%` }, h('i', { style: `background:${l.colour}` }), h('b', null, l.name)));
  const chart = h(
    'div.slip.chart',
    null,
    h('div.cap', null, h('h2', null, alone ? 'Speed' : 'Place'), h('span.legend', null, kinds.has('fall') ? h('span', null, raw(FALL), 'Fall') : null, kinds.has('down') ? h('span', null, raw(DOWN), 'Knock-down') : null)),
    h(
      'div.plot' + (alone ? '.alone' : ''),
      null,
      h('div.yaxis', null, ...(alone ? [h('span', { style: 'top:8%' }, spd(top), h('small', null, unit)), h('span', { style: 'top:100%' }, '0')] : Array.from({ length: n }, (_, i) => h('span', { style: `top:${((i + 0.5) / n) * 100}%` }, i + 1)))),
      h('div.area', null, svg, ...marks),
      h('div.names', null, ...names),
      h('div.xaxis', null, h('span', { style: 'left:0' }, 'Start'), ...r.gates.map((g, i) => h('span', { style: `left:${g * 100}%` }, `Gate ${i + 1}`)), h('span', { style: 'left:100%' }, 'Finish')),
    ),
  );

  // ---- the figures: big ones for one rider, a table for several
  const tile = (what: string, big: Kid, small: Kid = null) => h('div.tl', null, h('span', null, what), h('b', null, big, small ? h('small', null, small) : null));
  const flight = (q: ReportRider) => (q.flight ? `${q.flight.secs.toFixed(1)} s` : 'None');
  const parts = (q: ReportRider) => q.trick?.name.split(' + ') ?? [];
  const tiles = h(
    'div.tiles',
    null,
    tile('Top speed', spd(me.topSpeed), unit),
    tile('Longest flight', flight(me), me.flight ? `${Math.round(me.flight.metres)} m` : null),
    h('div.tl.trick', null, h('span', null, 'Best trick'), h('b' + (parts(me).join('').length > 26 ? '.long' : ''), null, me.trick?.name ?? 'None', me.trick ? h('small', null, `${thousands(me.trick.points)} points`) : null)),
    ...(cfg.fighting && !alone ? [tile('Hits given', me.given), tile('Hits taken', me.taken), tile('Knock-downs', me.downs)] : []),
    tile('Falls', me.falls),
  );
  const table = many
    ? h(
        'div.rt4',
        null,
        h('div.r4.hd', null, ...['', 'Top speed', 'Flight', 'Best trick', 'Hits', 'Taken', 'Downs', 'Falls'].map((t) => h('span', null, t))),
        ...r.riders.map((q) => h('div.r4', { style: `--paint:${q.colour}` }, ...[q.name, `${spd(q.topSpeed)} ${unit}`, flight(q), q.trick?.name ?? 'None', q.given, q.taken, q.downs, q.falls].map((t) => h('span', null, t)))),
      )
    : null;
  const known = me.sectors.some((q) => q.best !== null);
  const sectors = me.sectors.length && !many
    ? h(
        'div.secs',
        null,
        h('p', null, 'Sectors', h('small', null, known ? 'against your best' : 'the first ones here')),
        ...me.sectors.map((q, i) => {
          const d = q.best === null ? null : q.time - q.best;
          return h('div.sec' + (d === null ? '' : d < 0 ? '.up' : '.dn'), null, h('span', null, i < me.sectors.length - 1 ? `To gate ${i + 1}` : 'To the finish'), h('b', null, clock(q.time).replace(/^0:/, '')), d === null ? null : h('em', null, signed(d)));
        }),
      )
    : null;
  const earned = r.done.length ? h('div.earned', null, h('b', null, r.done.length > 1 ? `${r.done.length} challenges done` : 'Challenge done'), h('span', null, r.done.join('. '))) : null;
  const own = r.lines.find((l) => l.me);
  const last = own?.place.at(-1);
  const back = () => (game.sound('back'), s.pop());
  return {
    name: 'report',
    el: h('section.report' + (many ? '.many' : ''), null, h('div.head', null, sign(cfg.mode === 'trial' ? 'Your run' : 'Your race'), h('p', null, track?.name ?? '', !alone && !many && last ? h('b', null, `${last}${ordinal(last)}`, ` of ${n}`) : null), earned), chart, table ?? tiles, sectors),
    items: [],
    back,
    press: (p) => (p.key === 'ok' || p.key === 'start' || p.key === 'tabL' || p.key === 'tabR' ? (back(), true) : p.key !== 'back'),
    prompts: () => [{ key: 'back', label: 'Back to the results' }],
  };
};
