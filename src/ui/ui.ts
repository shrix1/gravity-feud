/** Menus, instruments and notices of Gravity Feud, laid over the 3D canvas. See docs/UI.md. */
import './ui.css';
import type { RaceConfig } from '../../shared/types.ts';
import type { CreateUi, CupState, UiApi } from './api.ts';
import { Shell, type Make } from './core.ts';
import { cupSetup, podium, standings } from './cup.ts';
import type { Ctx } from './ctx.ts';
import { h, raw } from './dom.ts';
import { menuGlyph } from './glyphs.ts';
import { Hud } from './hud.ts';
import { home, hub, room, setHome } from './online.ts';
import { Loading, pause, results } from './raceui.ts';
import { menu, setup, title } from './screens.ts';

setHome(menu);

export const createUi: CreateUi = (root, game) => {
  const s = new Shell(root, game);
  const hud = new Hud(game);
  let cfg: RaceConfig | null = null;
  let racing = false;
  let paused = false;
  /** where to go when the game drops us back into the menus after a race */
  let next: 'menu' | 'setup' | 'room' | null = null;
  /** the page after a race is already up, but the game's own call to menu() is still to come: it loads the attract scene first */
  let landed = false;
  let saveT = 0;

  document.documentElement.classList.toggle('calm', game.settings.reducedMotion);

  const c: Ctx = {
    s,
    game,
    slots: [null, null, null, null],
    mode: 'race',
    save() {
      clearTimeout(saveT);
      saveT = window.setTimeout(() => game.save(), 90);
    },
    track: () => game.tracks.find((t) => t.id === game.profile.track) ?? game.tracks[0],
    cupSplit: false,
    start: (f) => begin(f, 'Getting ready', () => game.startRace(f), () => s.reset(menu(c), page())),
    startCup: (f) => begin(f, 'Getting ready', () => game.startCup(f), () => s.reset(menu(c), page())),
    leaveRace(to) {
      racing = paused = false;
      hud.show(false);
      next = to;
      landed = false;
      game.quitToMenu();
      // quitToMenu() may already have called menu(), which opened the right screen
      if (next) {
        open();
        landed = true;
      }
    },
  };
  const loading = new Loading(c);
  /** the page a race is set up on */
  const page = () => (c.mode === 'cup' ? cupSetup(c) : setup(c));
  /** Loading screen first, then the job; when it fails, back to where the player came from and a word about why. */
  const begin = (f: RaceConfig, label: string, job: () => Promise<void>, back: () => void) => {
    cfg = f;
    clearTimeout(saveT);
    game.save();
    s.clear();
    loading.show(0, label, f.track);
    racing = false;
    const failed = (e?: unknown) => {
      loading.hide();
      racing = false;
      hud.show(false);
      back();
      game.sound('error');
      s.notice(e instanceof Error && e.message ? e.message : 'The race could not be started', 'warn');
    };
    // done without a race is a failure too: nobody should be left on the loading screen
    job().then(() => !racing && loading.on && failed(), failed);
  };
  /** a page after a race: nobody should tap it away unseen */
  const after = (make: Make) => {
    s.reset(make);
    s.settle();
  };
  /** between two cup races, and after the last */
  const table = (f: RaceConfig, cup: CupState) => {
    if (cup.over)
      return after(
        podium(c, cup, (what) => {
          if (what === 'cup') c.mode = 'cup';
          c.leaveRace(what === 'cup' ? 'setup' : 'menu');
        }),
      );
    after(
      standings(c, cup, (what) => {
        if (what === 'menu') return c.leaveRace('menu');
        begin({ ...f, track: cup.tracks[cup.round] ?? f.track }, `Race ${cup.round + 1} of ${cup.rounds}`, () => game.nextCupRace(), () => table(f, cup));
      }),
    );
  };
  // ---- the title over the film before a race
  const card = h('div.opening', { 'aria-live': 'polite' });
  const skies: Record<string, string> = { day: 'Midday', evening: 'Last light', night: 'Night race', evergreen: 'Rain', canyon: 'Sandstorm', highline: 'Snowstorm' };
  root.prepend(hud.el);
  root.append(card);
  root.append(loading.el);
  // notices stay readable above the loading screen
  root.append(root.querySelector('.notes')!);

  /** Show the menus where the player wanted to end up. */
  const open = () => {
    const to = next;
    loading.hide();
    hud.show(false);
    if (to === 'setup') s.reset(menu(c), page());
    // also for somebody who is out of the race but still in the room: the others see him there and wait for him
    else if (game.net.room) s.reset(...home(c), room(c));
    else if (to === 'room') s.reset(menu(c), hub(c));
    else s.reset(menu(c));
  };

  const api: UiApi = {
    title() {
      racing = paused = false;
      loading.hide();
      hud.show(false);
      s.reset(title(c));
    },
    menu() {
      // the player may have walked on, or even started the next race, in the meantime: leave them where they are
      const settled = landed && (s.active || loading.on);
      landed = false;
      if (settled) return void (next = null);
      racing = paused = false;
      open();
      next = null;
    },
    loading(p, label) {
      if (s.active) s.clear();
      loading.show(p, label, game.net.room?.track ?? cfg?.track ?? null);
    },
    race(players, rects, f) {
      cfg = f;
      racing = true;
      paused = false;
      next = null;
      landed = false;
      s.clear();
      loading.hide();
      hud.race(players, rects, f);
      // presses made while loading must not open anything
      game.input.takeMenu();
    },
    opening(o) {
      card.classList.toggle('on', !!o);
      if (!racing) return;
      hud.show(!o);
      if (!o) return;
      const d = game.input.lastDevice;
      const legs = game.cup && !cfg?.online ? `Race ${game.cup.round} of ${game.cup.rounds}` : cfg?.mode === 'trial' ? 'Time trial' : null;
      card.replaceChildren(
        h('div.where', null, legs ? h('small', null, legs) : '', h('b', null, o.name), h('p', null, h('span', null, o.place), h('span', null, skies[o.light === 'storm' ? o.biome : o.light] ?? ''), h('span', null, `${o.lengthM.toLocaleString('en').replace(',', ' ')} m`), h('span', null, `${o.dropM} m down`))),
        h('div.skip', null, raw(menuGlyph(game.input.kindOf(d), 'ok', d)), 'Skip'),
      );
    },
    hud: (i, f) => hud.frame(i, f),
    hint: (i, t) => hud.hint(i, t),
    busy: (i) => hud.busy(i),
    achieved(i, t) {
      if (racing && hud.on) hud.achieved(i, t);
      // the page with the results names them itself
      else if (s.top?.name !== 'results' || !game.report?.done.includes(t)) s.notice(`Challenge done: ${t}`);
      game.sound('start');
    },
    event: (i, e, byMe, other) => hud.event(i, e, byMe, other),
    pause(on, by) {
      if (!cfg || on === paused) return;
      paused = on;
      game.input.takeMenu();
      if (!on) return s.clear();
      const f = cfg;
      s.reset(
        pause(c, f, by, (what) => {
          if (what === 'quit') {
            if (f.online) game.net.leave();
            return c.leaveRace('menu');
          }
          paused = false;
          s.clear();
          if (what === 'resume') game.resume();
          else {
            loading.show(0, 'Back to the start', f.track);
            game.restart();
          }
        }),
      );
    },
    results(r, f, best) {
      cfg = f;
      racing = paused = false;
      if (best?.isNew) hud.keepSplits();
      hud.show(false);
      game.input.takeMenu();
      // a copy: the game moves its own table on while ours is still on show
      const cup = game.cup && !f.online ? structuredClone(game.cup) : null;
      after(
        results(c, r, f, best, cup, (what) => {
          if (what === 'standings') table(f, cup!);
          else if (what === 'again') {
            s.clear();
            loading.show(0, 'Back to the start', f.track);
            game.restart();
          } else if (what === 'room') c.leaveRace('room');
          else if (what === 'course') c.leaveRace('setup');
          else {
            if (f.online) game.net.leave();
            c.leaveRace('menu');
          }
        }),
      );
    },
    notice: (text, kind) => s.notice(text, kind),
    update(dt) {
      s.update(dt);
      return s.active;
    },
  };

  // a controller that vanishes in the middle of a race stops it, whether or not the game noticed
  game.input.onChange(() => {
    if (!racing || paused || !cfg) return;
    const used = cfg.players.length > 1 ? cfg.players.map((p) => p.device) : [game.input.lastDevice];
    const gone = used.find((d) => !game.input.connected(d));
    if (gone) api.pause(true, gone);
  });
  game.net.onChange((r, note) => {
    if (note) s.notice(note, r ? 'info' : 'warn');
    const at = s.top?.name;
    // back in a room after a reload: say so, instead of standing in it behind the title
    if (r && !racing && !loading.on && (at === 'title' || at === 'menu')) return s.reset(...home(c), room(c));
    if (!r && (at === 'room' || (at === 'name' && s.root.querySelector('.screen.room')))) s.reset(...home(c));
  });
  return api;
};
