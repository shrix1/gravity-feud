/** Screen stack, focus, and one code path for pad, keyboard and mouse. */
import { BTN, normalisePad, type DeviceKind, type MenuPress } from '../input/input.ts';
import type { DeviceId } from '../../shared/types.ts';
import type { GameApi } from './api.ts';
import { clamp, h, raw, type Kid } from './dom.ts';
import { menuGlyph } from './glyphs.ts';

export interface Item {
  id: string;
  el: HTMLElement;
  /** A / Enter / click */
  ok?: (p: { device: DeviceId; mouse: boolean }) => void;
  /** left / right on a value; when absent, left and right move the focus */
  adjust?: (dir: 1 | -1, repeat: boolean) => void;
  /** drag on a [data-track] inside the element, 0..1 */
  drag?: (v: number) => void;
  /** click on a [data-k] inside the element */
  pick?: (k: number) => void;
}
export interface Prompt {
  key: 'ok' | 'back' | 'start' | 'alt' | 'photo' | 'tabs' | 'leftright' | 'dpad';
  label: string;
  run?: () => void;
  /** there is no such key on a keyboard */
  padOnly?: boolean;
  keysOnly?: boolean;
}
export interface Screen {
  name: string;
  el: HTMLElement;
  items: Item[];
  start?: string;
  prompts?: () => Prompt[];
  /** B / Escape; without it the screen closes */
  back?: () => void;
  /** first look at every press; true = dealt with */
  press?: (p: MenuPress) => boolean;
  tick?: (dt: number) => void;
  /** another kind of device was touched, or pads came and went */
  devices?: () => void;
  close?: () => void;
}
export type Make = () => Screen;
interface Entry {
  make: Make;
  live: Screen | null;
  focus?: string;
  overlay: boolean;
}

export class Shell {
  readonly stage = h('div.stage');
  readonly bar = h('div.prompts');
  private notes = h('div.notes', { 'aria-live': 'polite' });
  private stack: Entry[] = [];
  private byEl = new WeakMap<Element, Item>();
  cur: Item | null = null;
  /** the last thing moved was the mouse */
  mouse = false;
  private shownKind = '';
  private fakeEscape = false;
  readonly held = new Set<string>();
  /** called when a key or button without a menu meaning is pressed */
  anyKey: (() => void) | null = null;

  constructor(
    readonly root: HTMLElement,
    readonly game: GameApi,
  ) {
    root.classList.add('gf');
    root.append(this.stage, this.bar, this.notes);
    window.addEventListener('keydown', (e) => {
      if (this.fakeEscape) return;
      this.held.add(e.code);
      if (e.repeat) return;
      this.setMouse(false);
      if (!/^(Arrow|Key[WASDQE]$|Enter|Space|Escape|Backspace|Tab)/.test(e.code) && !e.metaKey && !e.ctrlKey) this.anyKey?.();
    });
    // a Mac never tells what is let go while Cmd is down
    window.addEventListener('keyup', (e) => (/^Meta/.test(e.code) ? this.held.clear() : this.held.delete(e.code)));
    window.addEventListener('blur', () => this.held.clear());
    root.addEventListener('pointermove', (e) => {
      if (!this.active || (e.movementX === 0 && e.movementY === 0)) return;
      this.setMouse(true);
      const it = this.itemAt(e.target);
      if (it && it !== this.cur && !e.buttons) this.focus(it);
    });
    root.addEventListener('pointerdown', (e) => this.pointer(e));
    game.input.onChange(() => this.devicesChanged());
  }

  get active() {
    return this.stack.length > 0;
  }
  get top(): Screen | null {
    return this.stack.at(-1)?.live ?? null;
  }
  get kind(): DeviceKind | 'mouse' {
    return this.mouse ? 'mouse' : this.game.input.kindOf(this.game.input.lastDevice);
  }

  // ---------------------------------------------------------------- stack
  /** Forget everything and show these, the last one on top. */
  reset(...makes: Make[]) {
    while (this.stack.length) this.drop(this.stack.pop()!);
    for (const m of makes) this.stack.push({ make: m, live: null, overlay: false });
    this.show();
  }
  push(make: Make, overlay = false) {
    const t = this.stack.at(-1);
    if (t) {
      t.focus = this.cur?.id;
      if (!overlay) for (const e of this.stack) this.kill(e);
    }
    this.stack.push({ make, live: null, overlay });
    this.show();
  }
  replace(make: Make) {
    const t = this.stack.pop();
    if (t) this.drop(t);
    this.stack.push({ make, live: null, overlay: false });
    this.show();
  }
  pop() {
    const t = this.stack.pop();
    if (t) this.drop(t);
    this.show();
  }
  clear() {
    while (this.stack.length) this.drop(this.stack.pop()!);
    this.show();
  }
  /** Build the top screen again in place, keeping the focus. */
  rebuild() {
    const t = this.stack.at(-1);
    if (!t) return;
    t.focus = this.cur?.id;
    this.kill(t);
    this.show(true);
  }
  private kill(e: Entry) {
    if (!e.live) return;
    e.live.close?.();
    e.live.el.remove();
    e.live = null;
  }
  private drop(e: Entry) {
    this.kill(e);
  }
  private show(still = false) {
    const t = this.stack.at(-1);
    this.root.classList.toggle('open', !!t);
    this.cur = null;
    this.deaf = 0;
    if (!t) {
      this.bar.replaceChildren();
      this.root.dataset.screen = '';
      return;
    }
    if (!t.live) {
      t.live = t.make();
      t.live.el.classList.add('screen');
      if (t.overlay) t.live.el.classList.add('overlay');
      if (still) t.live.el.classList.add('still');
      this.register(t.live.items);
      this.stage.append(t.live.el);
    }
    this.root.dataset.screen = t.live.name;
    const want = t.focus ?? t.live.start;
    this.focus(t.live.items.find((i) => i.id === want) ?? t.live.items[0] ?? null, true);
    this.drawPrompts();
  }
  register(items: Item[]) {
    for (const i of items) {
      i.el.dataset.i = i.id;
      i.el.setAttribute('role', 'button');
      this.byEl.set(i.el, i);
    }
  }
  /** Swap the focusable things of the open screen. */
  setItems(items: Item[], focus?: string) {
    const s = this.top;
    if (!s) return;
    const id = focus ?? this.cur?.id;
    s.items = items;
    this.register(items);
    this.focus(items.find((i) => i.id === id) ?? items[0] ?? null, true);
  }

  // ---------------------------------------------------------------- focus
  focus(it: Item | string | null, quiet = false) {
    if (typeof it === 'string') it = this.top?.items.find((i) => i.id === it) ?? null;
    if (it === this.cur) return;
    this.cur?.el.classList.remove('on');
    this.cur = it;
    this.root.dataset.focus = it?.id ?? '';
    if (!it) return;
    it.el.classList.add('on');
    if (!quiet) {
      this.game.sound('move');
      this.drawPrompts();
    }
    it.el.dispatchEvent(new CustomEvent('focused', { bubbles: true }));
  }
  /** Nearest item that way; round the other side when there is none. */
  private move(key: 'up' | 'down' | 'left' | 'right') {
    const s = this.top;
    if (!s || !s.items.length) return;
    if (!this.cur) return this.focus(s.items[0]);
    const vert = key === 'up' || key === 'down';
    const sign = key === 'up' || key === 'left' ? -1 : 1;
    const a = this.cur.el.getBoundingClientRect();
    const ac = vert ? (a.top + a.bottom) / 2 : (a.left + a.right) / 2;
    let best: Item | null = null;
    let bestD = Infinity;
    let far: Item | null = null;
    let farD = Infinity;
    for (const i of s.items) {
      if (i === this.cur) continue;
      const b = i.el.getBoundingClientRect();
      if (!b.width) continue;
      const bc = vert ? (b.top + b.bottom) / 2 : (b.left + b.right) / 2;
      const along = (bc - ac) * sign;
      const gap = vert ? Math.max(0, b.left - a.right, a.left - b.right) : Math.max(0, b.top - a.bottom, a.top - b.bottom);
      const off = vert ? Math.abs(b.left - a.left) * 0.04 : Math.abs((b.top + b.bottom) / 2 - (a.top + a.bottom) / 2) * 0.3;
      const size = (vert ? a.height : a.width) * 0.3;
      // whoever stands in the same row or column comes first: a card that is still sliding into place must not lead next door
      const row = gap === 0 ? 0 : 1e4;
      if (along > size) {
        const d = along + gap * 4 + off + row;
        if (d < bestD) (bestD = d), (best = i);
      }
      if (along < -size) {
        const d = along + gap * 6 + off + row;
        if (d < farD) (farD = d), (far = i);
      }
    }
    // sideways never jumps to another row by accident
    if (!vert && best) {
      const b = best.el.getBoundingClientRect();
      if (b.top > a.bottom + 1 || a.top > b.bottom + 1) best = far && farD < bestD ? far : best;
    }
    const to = best ?? far;
    if (to) this.focus(to);
  }

  // ---------------------------------------------------------------- presses
  private deaf = 0;
  /** Presses count after a pause only: whoever is still tapping to get on with it has not seen this page yet. */
  settle() {
    this.deaf = performance.now() + 700;
  }
  private early(p: MenuPress): boolean {
    const now = performance.now();
    if (now >= this.deaf) return false;
    // a direction that is held, or a stick that is stuck, does not prolong it
    if (!p.repeat) this.deaf = Math.max(this.deaf, now + 500);
    return true;
  }
  update(dt: number) {
    const q = this.game.input.takeMenu();
    for (const p of q) {
      if (!this.active) break;
      this.setMouse(false);
      if (!this.early(p)) this.press(p);
    }
    this.checkKind();
    this.top?.tick?.(dt);
  }
  press(p: MenuPress) {
    const s = this.top;
    if (!s || s.press?.(p)) return;
    const g = this.game;
    if (p.key === 'up' || p.key === 'down') return this.move(p.key);
    if (p.key === 'left' || p.key === 'right') {
      if (this.cur?.adjust) return this.cur.adjust(p.key === 'left' ? -1 : 1, p.repeat);
      return this.move(p.key);
    }
    if (p.key === 'back') return this.goBack();
    if (p.key === 'ok' || p.key === 'start') {
      const start = p.key === 'start' ? s.prompts?.().find((q) => q.key === 'start') : null;
      if (start?.run) return start.run();
      if (this.cur?.ok) return this.cur.ok({ device: p.device, mouse: false });
      // the menu button of a controller is no way to change a setting
      if (this.cur?.adjust && p.key === 'ok') return this.cur.adjust(1, false);
      return g.sound('error');
    }
    // the key for photos is the upper button of a pad, where nothing else has taken it
    if (p.key === 'alt' || p.key === 'photo') {
      const all = s.prompts?.() ?? [];
      return void (all.find((q) => q.key === p.key) ?? (p.key === 'alt' ? all.find((q) => q.key === 'photo') : undefined))?.run?.();
    }
  }
  goBack() {
    const s = this.top;
    if (!s) return;
    if (s.back) return s.back();
    this.game.sound('back');
    this.pop();
  }

  // ---------------------------------------------------------------- mouse
  private itemAt(t: EventTarget | null): Item | null {
    const el = (t as Element | null)?.closest?.('[data-i]');
    const it = el ? this.byEl.get(el) : undefined;
    return it && this.top?.items.includes(it) ? it : null;
  }
  private setMouse(on: boolean) {
    if (this.mouse === on) return;
    this.mouse = on;
    this.root.classList.toggle('mousing', on);
    this.checkKind();
  }
  private pointer(e: PointerEvent) {
    if (!this.active || e.button !== 0) return;
    this.setMouse(true);
    const it = this.itemAt(e.target);
    if (!it) return;
    e.preventDefault();
    this.focus(it, true);
    const el = e.target as Element;
    const track = el.closest('[data-track]');
    if (track && it.drag) {
      const go = (x: number) => {
        const r = track.getBoundingClientRect();
        it.drag!(clamp((x - r.left) / r.width, 0, 1));
      };
      go(e.clientX);
      const mv = (m: PointerEvent) => go(m.clientX);
      const up = () => {
        window.removeEventListener('pointermove', mv);
        window.removeEventListener('pointerup', up);
      };
      window.addEventListener('pointermove', mv);
      window.addEventListener('pointerup', up);
      return;
    }
    const k = el.closest('[data-k]') as HTMLElement | null;
    if (k && it.pick) return it.pick(Number(k.dataset.k));
    const adj = el.closest('[data-adj]') as HTMLElement | null;
    if (adj && it.adjust) return it.adjust(adj.dataset.adj === '-1' ? -1 : 1, false);
    if (it.ok) return it.ok({ device: this.keyboardDevice(), mouse: true });
    it.adjust?.(1, false);
  }
  /** The mouse belongs to whoever sits at the keyboard. */
  keyboardDevice(): DeviceId {
    return this.game.input.lastDevice.startsWith('pad:') ? 'kb1' : this.game.input.lastDevice;
  }

  // ---------------------------------------------------------------- devices
  private checkKind() {
    const k = this.kind + (this.mouse ? '' : this.game.input.lastDevice === 'kb1' ? '1' : '');
    if (k === this.shownKind) return;
    this.shownKind = k;
    this.root.dataset.device = this.kind;
    this.devicesChanged();
  }
  private devicesChanged() {
    this.top?.devices?.();
    this.drawPrompts();
  }
  /** Is this player still holding "back"? The input queue only reports the first press. */
  backHeld(d: DeviceId): boolean {
    if (d === 'kb1') return this.held.has('Escape');
    if (d === 'kb2') return this.held.has('Backspace');
    const g = this.game.input.source().find((p) => p && p.connected && `pad:${p.index}` === d);
    return !!g && normalisePad(g).btn[BTN.B] > 0.5;
  }
  /** Stop a pending waitForPress(), which only Escape can do. */
  cancelCapture() {
    this.fakeEscape = true;
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape' }));
    this.fakeEscape = false;
    this.game.input.takeMenu();
  }

  drawPrompts() {
    const s = this.top;
    const list = s ? (s.prompts?.() ?? [{ key: 'ok', label: 'Choose' }, { key: 'back', label: 'Back' }] as Prompt[]) : [];
    const kind = this.kind;
    const keys = kind === 'keyboard' || kind === 'mouse';
    const kids: Kid[] = [];
    for (const p of list) {
      if ((p.padOnly && keys) || (p.keysOnly && !keys)) continue;
      const el = h('div.pr', { 'data-p': p.key });
      if (p.key === 'tabs') el.append(raw(menuGlyph(kind, 'tabL')), raw(menuGlyph(kind, 'tabR')));
      else el.innerHTML = menuGlyph(kind, p.key, 'kb2');
      // two buttons for the same thing stand side by side and share the words
      if (p.label) el.append(h('span', null, p.label));
      const run = p.run ?? (p.key === 'back' ? () => this.goBack() : null);
      if (run) {
        el.classList.add('go');
        el.addEventListener('click', run);
      }
      kids.push(el);
    }
    this.bar.replaceChildren(...(kids as Node[]));
  }

  // ---------------------------------------------------------------- notices
  notice(text: string, kind: 'info' | 'warn' = 'info') {
    const same = [...this.notes.children].find((n) => n.textContent === text);
    same?.remove();
    const el = h(`div.note.${kind}`, null, h('span', null, text));
    this.notes.append(el);
    while (this.notes.children.length > 3) this.notes.firstElementChild!.remove();
    setTimeout(() => el.classList.add('bye'), kind === 'warn' ? 5200 : 3200);
    setTimeout(() => el.remove(), kind === 'warn' ? 5450 : 3450);
  }
}

// ------------------------------------------------------------------ rows
const ARR = (d: -1 | 1) => raw(`<svg class="arr" data-adj="${d}" viewBox="0 0 20 24"><path d="${d < 0 ? 'M15 3L5 12l10 9z' : 'M5 3l10 9-10 9z'}"/></svg>`);

export interface Row extends Item {
  /** show the current value again */
  sync: () => void;
}
export function button(id: string, label: string, ok: Item['ok'], cls = '', note?: string): Item {
  return { id, el: h(`div.btn${cls ? '.' + cls : ''}`, null, h('span.lb', null, label), note ? h('span.nt', null, note) : null), ok };
}
export function choice<T>(s: Shell, id: string, label: string, opts: [T, string][], get: () => T, set: (v: T) => void, o: { ok?: Item['ok']; note?: string; ends?: boolean } = {}): Row {
  const val = h('span.val');
  const dots = opts.length > 2 && opts.length < 10 ? h('span.dots', null, ...opts.map(() => h('i'))) : null;
  const el = h(`div.row${opts.length < 2 ? '.one' : ''}`, null, h('span.lb', null, label, o.note ? h('small', null, o.note) : null), h('span.pick', null, ARR(-1), h('span.mid', null, val, dots), ARR(1)));
  const at = () => Math.max(0, opts.findIndex((q) => q[0] === get()));
  const sync = () => {
    const k = at();
    val.textContent = opts[k][1];
    dots?.childNodes.forEach((d, j) => (d as Element).classList.toggle('at', j === k));
  };
  sync();
  return {
    id,
    el,
    sync,
    ok: o.ok,
    adjust: (d) => {
      const k = at();
      const n = o.ends ? clamp(k + d, 0, opts.length - 1) : (k + d + opts.length) % opts.length;
      if (n === k) return s.game.sound('error');
      set(opts[n][0]);
      sync();
      slam(val, d);
      s.game.sound('tick');
    },
  };
}
export const toggle = (s: Shell, id: string, label: string, get: () => boolean, set: (v: boolean) => void, note?: string) =>
  choice<boolean>(s, id, label, [[false, 'Off'], [true, 'On']], get, set, { note });

export function slider(s: Shell, id: string, label: string, r: { min: number; max: number; step: number; show: (v: number) => string }, get: () => number, set: (v: number) => void, note?: string, idle?: () => string | null): Row {
  const val = h('span.val');
  const fill = h('i');
  const knob = h('b');
  const el = h('div.row.slide', null, h('span.lb', null, label, note ? h('small', null, note) : null), h('span.trk', { 'data-track': '' }, fill, knob), val);
  const sync = () => {
    const f = clamp((get() - r.min) / (r.max - r.min), 0, 1);
    fill.style.transform = `scaleX(${f})`;
    knob.style.left = `${f * 100}%`;
    // a slider that cannot do anything right now says why instead of pretending
    const why = idle?.() ?? null;
    el.classList.toggle('idle', why !== null);
    val.textContent = why ?? r.show(get());
  };
  const put = (v: number) => {
    const n = clamp(Math.round(v / r.step) * r.step, r.min, r.max);
    if (Math.abs(n - get()) < 1e-6) return false;
    set(Number(n.toFixed(4)));
    sync();
    return true;
  };
  sync();
  return { id, el, sync, adjust: (d) => s.game.sound(put(get() + d * r.step) ? 'tick' : 'error'), drag: (f) => void (put(r.min + f * (r.max - r.min)) && s.game.sound('tick')) };
}

/** Quick knock of a value that has just changed. */
export function slam(el: Element, dir = 1) {
  if (document.documentElement.classList.contains('calm')) return;
  el.animate([{ transform: `translateX(${dir * 0.7}rem)`, opacity: 0.2 }, { transform: 'none', opacity: 1 }], { duration: 110, easing: 'cubic-bezier(.2,1.4,.4,1)' });
}
export const sign = (text: string, sub?: string) => h('header.sign', null, h('b', null, text), sub ? h('small', null, sub) : null);
/**
 * A column that now and then holds more than the window is high (a medal, its prize, the next goal and two challenges at once): then all of it
 * gets a little smaller, and nothing is cut off. Call it every frame; it only looks again when the window has changed.
 */
export function fitted(el: HTMLElement): () => void {
  let seen = '';
  return () => {
    const now = `${innerWidth} ${innerHeight} ${el.childElementCount}`;
    if (now === seen || !el.isConnected) return;
    seen = now;
    el.style.zoom = el.style.left = '';
    const k = Math.max(0.6, el.clientHeight / el.scrollHeight - 0.01);
    if (k > 0.985) return;
    // it stays where the other pages begin
    el.style.left = `${parseFloat(getComputedStyle(el).left) / k}px`;
    el.style.zoom = String(k);
  };
}
/** Two zip ties, as on every number plate. */
export const ties = () => raw('<span class="ties"><i></i><i></i></span>') as HTMLElement;
/** A race number board. */
export function plate(num: string | number, name = '', cls = ''): HTMLElement {
  return h(`div.plate${cls ? '.' + cls : ''}`, null, ties(), h('b.num', null, num), name ? h('span.who', null, name) : null);
}
