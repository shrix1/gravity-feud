/** Photo mode: a slim panel at the edge, and the whole rest of the window belongs to the picture. */
import type { DeviceId } from '../../shared/types.ts';
import { BTN } from '../input/input.ts';
import type { PhotoLook } from './api.ts';
import { button, choice, sign, slider, toggle, type Item, type Make, type Prompt } from './core.ts';
import type { Ctx } from './ctx.ts';
import { h, raw } from './dom.ts';
import { keyGlyph, mouseGlyph, padGlyph, stickGlyph } from './glyphs.ts';
import { logoSvg } from './logo.ts';

/** the lenses in the bag */
export const LENSES = [12, 14, 16, 18, 20, 24, 28, 35, 42, 50, 60, 70, 85, 100, 120];
const nearest = (mm: number) => LENSES.reduce((a, q, i) => (Math.abs(Math.log(q / mm)) < Math.abs(Math.log(LENSES[a] / mm)) ? i : a), 0);
const LOOKS: [PhotoLook, string][] = [['plain', 'As it is'], ['film', 'Film'], ['warm', 'Warm'], ['cold', 'Cold'], ['mono', 'Black and white']];

/** the way in, for the pages it can be opened from */
export const photoPrompt = (run: () => void): Prompt => ({ key: 'photo', label: 'Photo', run });

export const photo = (c: Ctx, by?: DeviceId): Make => () => {
  const { s, game } = c;
  const p = game.photo;
  p.open(by);
  const set = p.set;
  let bare = false;
  let busy = false;

  const rows = [
    slider(s, 'lens', 'Lens', { min: 0, max: LENSES.length - 1, step: 1, show: (v) => `${LENSES[Math.round(v)]} mm` }, () => nearest(set.lens), (v) => (set.lens = LENSES[Math.round(v)])),
    slider(s, 'tilt', 'Tilt', { min: -45, max: 45, step: 3, show: (v) => `${v}°` }, () => set.tilt, (v) => (set.tilt = v)),
    slider(s, 'focus', 'Soft background', { min: 0, max: 1, step: 0.1, show: (v) => (v === 0 ? 'Off' : `${Math.round(v * 100)}%`) }, () => set.focus, (v) => (set.focus = v), 'Sharp is whoever is in the middle'),
    slider(s, 'light', 'Brightness', { min: -2, max: 2, step: 0.25, show: (v) => (v > 0 ? `+${v}` : String(v).replace('-', '−')) }, () => set.light, (v) => (set.light = v)),
    choice<PhotoLook>(s, 'look', 'Look', LOOKS, () => set.look, (v) => (set.look = v)),
    toggle(s, 'sign', 'Name of the game', () => set.sign, (v) => ((set.sign = v), corner.classList.toggle('off', !v)), 'Small, in the corner'),
  ];
  const sync = () => {
    rows.forEach((r) => r.sync());
    corner.classList.toggle('off', !set.sign);
  };

  // ---- hide and show
  const hide = (on = true) => {
    if (bare === on) return;
    bare = on;
    game.sound(on ? 'ok' : 'back');
    s.root.classList.toggle('bare', on);
  };
  // ---- keep it
  const flash = h('div.flash');
  const take = async () => {
    if (busy) return game.sound('error');
    busy = true;
    game.sound('ok');
    el.classList.add('busy');
    try {
      const name = await p.save();
      if (!document.documentElement.classList.contains('calm')) flash.animate([{ opacity: 0.85 }, { opacity: 0 }], { duration: 260, easing: 'ease-out' });
      game.sound('start');
      s.notice(`Saved as ${name}`);
    } catch (e) {
      if (!el.isConnected) return;
      game.sound('error');
      s.notice(e instanceof Error && e.message ? e.message : 'The picture could not be saved', 'warn');
    } finally {
      busy = false;
      el.classList.remove('busy');
    }
  };
  const acts: Item[] = [
    button('save', 'Save picture', () => void take(), 'big'),
    button('hide', 'Hide this', () => hide(), 'line'),
    button('again', 'Start over', () => (p.again(), sync(), game.sound('ok')), 'line'),
  ];

  // ---- how to move, with the signs of whatever is in the player's hands
  const how = h('div.moves');
  const draw = () => {
    const kind = s.kind;
    const line = (g: string, text: string) => h('p', null, raw(`<span class="g">${g}</span>`), text);
    if (kind === 'keyboard' || kind === 'mouse') how.replaceChildren(line(mouseGlyph(), 'Drag to look round, wheel to come closer'), line(['KeyW', 'KeyA', 'KeyS', 'KeyD'].map(keyGlyph).join(''), 'Move'), line(keyGlyph('KeyQ') + keyGlyph('KeyE'), 'Down, up'));
    else how.replaceChildren(line(stickGlyph(kind, 'R', 'x'), 'Look round'), line(stickGlyph(kind, 'L', 'x'), 'Move'), line(padGlyph(kind, BTN.LT) + padGlyph(kind, BTN.RT), 'Down, up'));
  };
  draw();

  const corner = h('div.corner', null, raw(logoSvg()));
  const panel = h('div.slab.right', null, sign('Photo'), h('div.rows', null, ...rows.map((r) => r.el)), acts[0].el, h('div.two', null, acts[1].el, acts[2].el), how);
  const el = h('section.photo-mode', null, corner, panel, flash);
  sync();

  // ---- the mouse takes hold of the picture itself
  let held: { x: number; y: number; far: number } | null = null;
  const down = (e: PointerEvent) => {
    if (e.button !== 0 || panel.contains(e.target as Node)) return;
    held = { x: e.clientX, y: e.clientY, far: 0 };
    el.setPointerCapture(e.pointerId);
    el.classList.add('held');
  };
  const drag = (e: PointerEvent) => {
    if (!held) return;
    const x = e.clientX - held.x;
    const y = e.clientY - held.y;
    held = { x: e.clientX, y: e.clientY, far: held.far + Math.hypot(x, y) };
    p.turn(x / innerHeight, y / innerHeight);
  };
  const up = () => {
    if (!held) return;
    // a click that moved nothing asks for the panel
    if (held.far < 5 && bare) hide(false);
    held = null;
    el.classList.remove('held');
  };
  el.addEventListener('pointerdown', down);
  el.addEventListener('pointermove', drag);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('wheel', (e) => (e.preventDefault(), p.closer(Math.exp(Math.max(-1, Math.min(1, e.deltaY / 240)) * 0.35))), { passive: false });

  const leave = () => (game.sound('back'), s.pop());
  return {
    name: 'photo',
    el,
    items: [...rows, ...acts],
    start: 'save',
    back: leave,
    devices: draw,
    press(q) {
      if (!bare) return q.key === 'tabL' || q.key === 'tabR';
      // whatever is pressed brings the panel back, and does nothing else
      if (!q.repeat) hide(false);
      return true;
    },
    close() {
      s.root.classList.remove('bare');
      p.close();
    },
    prompts: () => [
      s.cur && acts.includes(s.cur) ? { key: 'ok', label: 'Choose' } : { key: 'leftright', label: 'Change' },
      { key: 'alt', label: 'Hide this', run: () => hide(), padOnly: true },
      { key: 'start', label: 'Save picture', run: () => void take(), padOnly: true },
      { key: 'back', label: 'Done' },
    ],
  };
};
