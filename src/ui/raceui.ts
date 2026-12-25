/** Everything around a race except the instruments: loading, pause, results. */
import type { DeviceId, RaceConfig, RaceResult } from '../../shared/types.ts';
import { button, fitted, plate, sign, type Item, type Make } from './core.ts';
import type { CupState } from './api.ts';
import { bestTimes } from './board.ts';
import { coursePicture, courseMap } from './course.ts';
import { askLeave } from './cup.ts';
import type { Ctx } from './ctx.ts';
import { TIPS } from './data.ts';
import { openFrames } from './rewards.ts';
import { MEDAL, TICK, medalFor, clock, h, inkOn, listed, ordinal, raw, thousands } from './dom.ts';
import { logoSvg } from './logo.ts';
import { options } from './options.ts';
import { photo, photoPrompt } from './photo.ts';
import { report } from './report.ts';

// ------------------------------------------------------------------ loading
export class Loading {
  readonly el = h('div.loading');
  private fill = h('i');
  private label = h('span.what');
  private pc = h('b');
  private route: SVGElement | null = null;
  private track: string | null = null;
  private tip = Math.floor(Math.random() * TIPS.length);
  on = false;

  constructor(private c: Ctx) {}

  show(progress: number, label: string, track: string | null) {
    if (!this.on || this.track !== track) this.build(track);
    const p = Math.max(0, Math.min(1, progress));
    this.fill.style.transform = `translateX(${(p - 1) * 100}%)`;
    this.pc.textContent = String(Math.round(p * 100));
    if (this.label.textContent !== label) this.label.textContent = label;
    if (this.route) this.route.style.strokeDashoffset = String(1 - p);
  }
  private build(track: string | null) {
    this.on = true;
    this.track = track;
    this.tip = (this.tip + 1) % TIPS.length;
    const t = track ? this.c.game.tracks.find((q) => q.id === track) : null;
    const head = t ? h('div.where', null, h('p', null, t.place), h('h1', null, t.name), h('p', null, `${thousands(t.lengthM)} m long, ${thousands(t.dropM)} m down`)) : h('div.where', null, raw(logoSvg()));
    const map = t ? h('div.sheet', null, raw(courseMap(t, 330, 440, 0))) : null;
    this.route = (map?.querySelector('.rt') as SVGElement | null) ?? null;
    // the course itself behind it all, drifting slowly; it comes in once it is there
    const photo = t ? coursePicture(t, () => photo?.remove()) : null;
    photo?.addEventListener('load', () => photo.classList.add('in'));
    this.el.replaceChildren(h('div.lphoto', null, photo), h('div.lbody', null, map, h('div.lside', null, head, h('div.tips', null, h('p.tip', null, TIPS[this.tip])), h('div.meter', null, h('div.band', null, this.fill), h('div.cap', null, this.label, h('span', null, this.pc, '%'))))));
    this.el.classList.add('up');
  }
  hide() {
    if (!this.on) return;
    this.on = false;
    this.el.classList.remove('up');
  }
}

// ------------------------------------------------------------------ pause
export const pause = (c: Ctx, cfg: RaceConfig, by: DeviceId | undefined, done: (what: 'resume' | 'restart' | 'quit') => void): Make => () => {
  const { s, game } = c;
  const cup = cfg.online ? null : game.cup;
  const who = h('div.by');
  const board = h('div.gone');
  /** players whose controller is missing; a lone rider may use anything */
  const missing = () => cfg.players.map((p, i) => ({ p, i })).filter(({ p }) => !game.input.connected(p.device));
  const say = () => {
    const m = missing();
    const solo = cfg.players.length === 1;
    board.classList.toggle('up', m.length > 0);
    if (m.length)
      board.replaceChildren(
        h('h2', null, 'Controller unplugged'),
        h('p', null, solo ? 'Plug it back in, or carry on with any other controller or the keyboard.' : `${listed(m.map(({ i }) => `Player ${i + 1}`))}: plug it back in to carry on.`),
      );
    const k = solo ? 0 : cfg.players.findIndex((p) => p.device === by);
    const pl = cfg.players[k];
    who.replaceChildren();
    if (pl && !m.some(({ i }) => i === k))
      who.append(h('b', { style: `background:${pl.look.primary};color:${inkOn(pl.look.primary)}` }, pl.look.number), h('span', null, cfg.players.length > 1 ? `Player ${k + 1} stopped the race` : (pl.look.name || 'Rider') + ' stopped the race'));
  };
  say();
  const resume = () => {
    if (cfg.players.length > 1 && missing().length) {
      game.sound('error');
      return s.notice(`Player ${missing()[0].i + 1} still has no controller`, 'warn');
    }
    game.sound('ok');
    done('resume');
  };
  /** the world stands still already; online it does not, so there is no photo there */
  const shoot = () => (game.sound('ok'), s.push(photo(c, by), true));
  const items: Item[] = [
    button('resume', 'Back to the race', resume),
    ...(cfg.online ? [] : [button('photo', 'Photo mode', shoot)]),
    ...(cfg.online ? [] : [button('restart', cup ? 'Restart race' : 'Restart', () => (game.sound('start'), done('restart')))]),
    button('options', 'Options', () => (game.sound('ok'), s.push(options(c)))),
    cup ? button('leave', 'Leave cup', () => (game.sound('ok'), s.push(askLeave(c, () => done('quit')), true))) : button('quit', cfg.online ? 'Leave the race' : 'Quit the race', () => (game.sound('back'), done('quit'))),
  ];
  const el = h('section.pause', null, h('div.slab', null, sign('Paused'), who, h('nav', null, ...items.map((i) => i.el)), cfg.online ? h('p.said', null, 'The others are still riding') : cup ? h('p.said', null, `Cup, race ${cup.round} of ${cup.rounds}`) : null), board);
  return {
    name: 'pause',
    el,
    items,
    back: resume,
    devices: say,
    prompts: () => [{ key: 'ok', label: 'Choose' }, ...(cfg.online ? [] : [photoPrompt(shoot)]), { key: 'start', label: '', run: resume, padOnly: true }, { key: 'back', label: 'Back to the race' }],
  };
};

// ------------------------------------------------------------------ results
export function mineOf(r: RaceResult[], cfg: RaceConfig): RaceResult[] {
  if (cfg.online) return r.filter((q) => q.id === cfg.online!.slot);
  return r.filter((q) => q.human).sort((a, b) => a.id - b.id).slice(0, cfg.players.length);
}

/** The race again on the whole screen: only a small tag says that this is not live. */
const replay = (c: Ctx): Make => () => {
  const { s, game } = c;
  const who = document.createTextNode('');
  const at = document.createTextNode('');
  const slow = h('em', null, 'Slow motion');
  const next = (what: 'camera' | 'rider') => () => (game.sound('tick'), game.watchNext(what));
  const back = () => (game.sound('back'), s.pop());
  const shoot = () => (game.sound('ok'), s.push(photo(c), true));
  game.watch(true);
  return {
    name: 'replay',
    el: h('section.again', null, h('div.tag', null, h('b', null, h('i'), 'Replay'), h('span', null, who), h('u', null, at), slow)),
    items: [],
    back,
    close: () => game.watch(false),
    tick() {
      const w = game.watching();
      if (who.data !== w.name) who.data = w.name;
      const t = clock(w.time);
      if (at.data !== t) at.data = t;
      slow.classList.toggle('on', w.slow);
    },
    press(p) {
      if (p.key === 'back' || p.key === 'alt' || p.key === 'photo') return false;
      if (p.repeat) return true;
      next(p.key === 'left' || p.key === 'right' ? 'rider' : 'camera')();
      return true;
    },
    prompts: () => [{ key: 'ok', label: 'Next camera', run: next('camera') }, { key: 'leftright', label: 'Next rider', run: next('rider') }, photoPrompt(shoot), { key: 'back', label: 'Back to the results' }],
  };
};

export const results = (c: Ctx, r: RaceResult[], cfg: RaceConfig, best: { time: number; isNew: boolean; before?: number } | null, cup: CupState | null, done: (what: 'again' | 'course' | 'menu' | 'room' | 'standings') => void): Make => () => {
  const { s, game } = c;
  const mph = game.settings.graphics.units === 'mph';
  const spd = (v: number) => `${Math.round(v * (mph ? 2.23694 : 3.6))}`;
  const all = [...r].sort((a, b) => a.place - b.place);
  const lead = all.find((q) => q.time > 0)?.time ?? 0;
  const mine = mineOf(r, cfg);
  const colour = (q: RaceResult) => cfg.players[mine.indexOf(q)]?.look.primary;
  const trial = cfg.mode === 'trial';
  const me = mine[0];
  const track = game.tracks.find((t) => t.id === cfg.track);

  // the big board: one place, or one per player
  const boards = h('div.boards' + (mine.length > 1 ? '.many' : ''));
  if (trial && me)
    boards.append(h('div.plate.time', null, h('b.num', null, me.time ? clock(me.time) : 'No time')));
  else
    for (const q of mine) {
      const k = mine.indexOf(q);
      const p = plate(q.time ? q.place : '-', mine.length > 1 ? `Player ${k + 1}` : q.name, 'pos');
      if (q.time) p.querySelector('.num')!.append(h('sup', null, ordinal(q.place)));
      p.style.setProperty('--paint', colour(q) ?? '');
      boards.append(p);
    }
  const line = best
    ? h('div.best' + (best.isNew ? '.new' : ''), null, h('span', null, best.isNew ? 'New best time' : 'Best time here'), h('b', null, clock(best.time)))
    : null;
  // a medal is announced once, on the day it is won; after that it hangs on the course page
  const medal = best ? medalFor(track?.medals, best.time) : 3;
  const won = best?.isNew && medal < medalFor(track?.medals, best.before) ? h(`div.won.m${medal}`, null, h('i'), h('b', null, `${MEDAL[medal]} medal`)) : null;
  // and with it, sometimes, something for the bike
  const had = track && won ? openFrames(game.tracks.map((t) => (t === track ? { ...t, bestTime: best!.before } : t))).length : 0;
  const prize = track && won ? openFrames(game.tracks).slice(had).at(-1) : undefined;
  if (won && prize) won.append(h('small', null, `${prize.name} frame for your bike. Put it on under Rider`));
  // the sign on the instruments is gone in a moment, or never came because too much was going on
  const told = game.report;
  const did = told?.done.length ? h('div.did', null, raw(TICK), h('span', null, h('small', null, told.done.length > 1 ? `${told.done.length} challenges done` : 'Challenge done'), told.done.length > 2 ? 'Your race and the board name them' : told.done.join('. '))) : null;
  const next = medal > 0 && medal <= 3 && best && track?.medals ? h('div.goal', null, `${MEDAL[medal - 1]} at ${clock(track.medals[medal - 1]).replace(/\.\d+$/, '')}`) : null;
  const gap = (q: RaceResult) => (!q.time ? 'Not finished' : q.time === lead ? clock(q.time) : `+${(q.time - lead).toFixed(2)}`);

  const head = ['', 'Rider', 'Time', 'Points', 'Best trick', 'Knock-downs', 'Air', mph ? 'mph' : 'km/h'];
  const cols = (q: RaceResult) => [q.time ? String(q.place) : '-', q.name, gap(q), thousands(q.score), q.bestTrick || 'None', String(q.knockdowns), `${q.biggestAir.toFixed(1)} s`, spd(q.topSpeed)];
  const table = h('div.slip', null, h('div.cap', null, h('h2', null, trial ? 'Timing' : 'Official times'), h('span', null, track?.name ?? '')), h('div.tr.th', null, ...head.map((t) => h('span', null, t))));
  all.forEach((q, i) => {
    const row = h('div.tr' + (mine.includes(q) ? '.me' : ''), { style: `--d:${i}` }, ...cols(q).map((t) => h('span', null, t)));
    const paint = colour(q);
    if (paint) row.style.setProperty('--paint', paint);
    table.append(row);
  });
  if (!all.length) table.append(h('p', null, 'Nobody finished'));

  // a time trial has one rider: his figures in a column, and beside them everybody else's best
  const public10 = trial ? bestTimes(c, { note: () => (game.settings.shareTimes ? '' : 'Sharing is off in the options, so your time is not sent.') }) : null;
  public10?.load(cfg.track, track?.name ?? '');
  const figures =
    trial && me
      ? h('div.slip.figures', null, h('div.cap', null, h('h2', null, 'This run')), h('dl', null, ...([['Points', thousands(me.score)], ['Best trick', me.bestTrick || 'None'], ['Biggest air', `${me.biggestAir.toFixed(1)} s`], ['Top speed', `${spd(me.topSpeed)} ${mph ? 'mph' : 'km/h'}`], ['Falls', String(me.crashes)]] as [string, string][]).flatMap(([k, v]) => [h('dt', null, k), h('dd', null, v)])))
      : null;

  const act = (id: string, label: string, what: 'again' | 'course' | 'menu' | 'room' | 'standings', cls = 'line') => button(id, label, () => (game.sound(what === 'again' ? 'start' : 'ok'), done(what)), cls);
  const leave = () => (game.sound('ok'), s.push(askLeave(c, () => done('menu')), true));
  const items: Item[] = cup ? [act('standings', cup.over ? 'Final standings' : 'Cup standings', 'standings', 'big'), ...(cup.over ? [] : [button('leave', 'Leave cup', leave, 'line')])] : cfg.online ? [act('room', 'Back to the room', 'room', 'big'), act('menu', 'Leave', 'menu')] : [act('again', trial ? 'Go again' : 'Race again', 'again', 'big'), act('course', 'Change course', 'course'), act('menu', 'Main menu', 'menu')];
  const tell = () => (game.sound('ok'), s.push(report(c, cfg, told!)));
  if (game.canWatch) items.splice(1, 0, button('watch', 'Replay', () => (game.sound('ok'), s.push(replay(c))), 'line'));
  if (told) items.splice(1, 0, button('report', trial ? 'Your run' : 'Your race', tell, 'line'));
  const left = h('div.left', null, sign(cup ? `Race ${cup.round} of ${cup.rounds}` : 'Finish'), boards, line, won, next, did);
  return {
    name: 'results',
    tick: fitted(left),
    el: h('section.results' + (trial ? '.timed' : ''), null, left, ...(trial ? [figures, public10!.el] : [table]), h('div.acts', null, ...items.map((i) => i.el))),
    items,
    // after the last cup race the replay is the last item, and there is nothing to leave
    back: () => (cup?.over ? items[0] : items.at(-1)!).ok!({ device: 'kb1', mouse: false }),
    close: () => public10?.close(),
    press: (p) => told !== null && (p.key === 'tabL' || p.key === 'tabR') && (tell(), true),
    prompts: () => [{ key: 'ok', label: 'Choose' }, ...(told ? [{ key: 'tabs' as const, label: trial ? 'Your run' : 'Your race' }] : []), { key: 'back', label: cup ? (cup.over ? 'Final standings' : 'Leave cup') : cfg.online ? 'Leave' : 'Main menu' }],
  };
};
