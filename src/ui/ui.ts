/** Menus, instruments and notices of Gravity Feud, laid over the 3D canvas. See docs/UI.md. */
import './ui.css';
import type { RaceConfig } from '../../shared/types.ts';
import type { CreateUi, UiApi } from './api.ts';
import { Shell } from './core.ts';
import type { Ctx } from './ctx.ts';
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
  let nextUntil = 0;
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
    start(f) {
      cfg = f;
      loading.show(0, 'Getting ready', f.track);
      s.clear();
      game.startRace(f).catch((e: unknown) => {
        loading.hide();
        racing = false;
        hud.show(false);
        s.reset(menu(c), setup(c));
        game.sound('error');
        s.notice(e instanceof Error && e.message ? e.message : 'The race could not be started', 'warn');
      });
    },
    leaveRace(to) {
      racing = paused = false;
      hud.show(false);
      next = to;
      nextUntil = performance.now() + 4000;
      game.quitToMenu();
      // quitToMenu() may already have called menu(), which opened the right screen
      if (next) open();
    },
  };
  const loading = new Loading(c);
  root.prepend(hud.el);
  root.append(loading.el);
  // notices stay readable above the loading screen
  root.append(root.querySelector('.notes')!);

  /** Show the menus where the player wanted to end up. */
  const open = () => {
    const to = performance.now() < nextUntil ? next : null;
    loading.hide();
    hud.show(false);
    if (to === 'setup') s.reset(menu(c), setup(c));
    else if (to === 'room') game.net.room ? s.reset(...home(c), room(c)) : s.reset(menu(c), hub(c));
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
      racing = paused = false;
      open();
      next = null;
      nextUntil = 0;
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
      s.clear();
      loading.hide();
      hud.race(players, rects, f);
      // presses made while loading must not open anything
      game.input.takeMenu();
    },
    hud: (i, f) => hud.frame(i, f),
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
      s.reset(
        results(c, r, f, best, (what) => {
          if (what === 'again') {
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
    const gone = cfg.players.find((p) => !game.input.connected(p.device));
    if (gone && (cfg.players.length > 1 || game.input.lastDevice === gone.device)) api.pause(true, gone.device);
  });
  game.net.onChange((r, note) => {
    if (note) s.notice(note, r ? 'info' : 'warn');
    const at = s.top?.name;
    if (!r && (at === 'room' || (at === 'name' && s.root.querySelector('.screen.room')))) s.reset(...home(c));
  });
  return api;
};
