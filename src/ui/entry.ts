/** Letter entry that works from a pad (turn the letter, step sideways) and by simply typing. */
import type { MenuPress } from '../input/input.ts';
import type { Shell } from './core.ts';
import { h, wrap } from './dom.ts';

export interface Entry {
  el: HTMLElement;
  value(): string;
  press(p: MenuPress): boolean;
  /** put the typing caret back */
  grab(): void;
  close(): void;
}

export function letterEntry(s: Shell, o: { slots: number; chars: string; value: string; big?: boolean; done: (v: string) => void; cancel: () => void }): Entry {
  const chars = o.chars;
  const v: string[] = Array.from({ length: o.slots }, (_, i) => o.value.toUpperCase()[i] ?? '');
  let at = Math.min(o.slots - 1, o.value.length);
  if (o.value.length >= o.slots) at = 0;
  const cells = v.map((_, i) => h('div.cell', { 'data-c': i }, h('i.up'), h('b'), h('i.dn')));
  const input = h('input.typing', { type: 'text', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', 'aria-label': 'Letters' }) as HTMLInputElement;
  const el = h(`div.wheel${o.big ? '.big' : ''}`, null, ...cells, input);

  const draw = () => {
    cells.forEach((c, i) => {
      c.classList.toggle('at', i === at);
      c.classList.toggle('has', v[i] !== '');
      const k = v[i] === '' ? -1 : chars.indexOf(v[i]);
      (c.children[1] as HTMLElement).textContent = v[i] === ' ' ? '' : v[i];
      c.children[0].textContent = i === at ? show(chars[wrap(k < 0 ? chars.length - 1 : k - 1, chars.length)]) : '';
      c.children[2].textContent = i === at ? show(chars[wrap(k + 1, chars.length)]) : '';
    });
  };
  const show = (c: string) => (c === ' ' ? '_' : c);
  const turn = (d: number) => {
    const k = v[at] === '' ? (d > 0 ? -1 : 0) : chars.indexOf(v[at]);
    v[at] = chars[wrap(k + d, chars.length)];
    s.game.sound('tick');
    draw();
  };
  const step = (d: number) => {
    const n = Math.max(0, Math.min(o.slots - 1, at + d));
    s.game.sound(n === at ? 'error' : 'move');
    at = n;
    draw();
  };
  const type = (c: string) => {
    v[at] = c;
    if (at < o.slots - 1) at++;
    s.game.sound('tick');
    draw();
  };
  const erase = () => {
    if (v[at] === '' && at > 0) at--;
    v[at] = '';
    s.game.sound('back');
    draw();
  };
  const value = () => v.map((c) => c || ' ').join('').trim();
  const finish = () => o.done(value());

  input.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey) return;
    const k = e.key;
    if (k === 'Enter') finish();
    else if (k === 'Escape') o.cancel();
    else if (k === 'Backspace' || k === 'Delete') erase();
    else if (k === 'ArrowLeft') step(-1);
    else if (k === 'ArrowRight') step(1);
    else if (k === 'ArrowUp') turn(-1);
    else if (k === 'ArrowDown') turn(1);
    else if (k.length === 1 && chars.includes(k.toUpperCase())) type(k.toUpperCase());
    else if (k.length === 1) s.game.sound('error');
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  input.addEventListener('paste', (e) => {
    const t = (e.clipboardData?.getData('text') ?? '').toUpperCase();
    // a pasted link counts too
    const m = /[?&]ROOM=([A-Z0-9]+)/.exec(t);
    e.preventDefault();
    at = 0;
    for (const c of (m ? m[1] : t).slice(0, 80)) if (chars.includes(c)) {
      v[at] = c;
      if (at === o.slots - 1) break;
      at++;
    }
    draw();
  });
  let open = true;
  const grab = () => open && input.isConnected && input.focus({ preventScroll: true });
  input.addEventListener('blur', () => setTimeout(grab, 0));
  el.addEventListener('pointerdown', (e) => {
    const c = (e.target as Element).closest('[data-c]') as HTMLElement | null;
    e.preventDefault();
    if (c) {
      const i = Number(c.dataset.c);
      if (i === at) turn((e.target as Element).classList.contains('up') ? -1 : 1);
      else {
        at = i;
        draw();
      }
    }
    grab();
  });
  draw();
  setTimeout(grab, 0);
  return {
    el,
    value,
    grab,
    press: (p) => {
      if (p.key === 'up') turn(-1);
      else if (p.key === 'down') turn(1);
      else if (p.key === 'left') step(-1);
      else if (p.key === 'right') step(1);
      else if (p.key === 'alt') erase();
      else if (p.key === 'start') finish();
      else if (p.key === 'ok') at < o.slots - 1 && o.big ? step(1) : finish();
      else if (p.key === 'back') o.cancel();
      else return false;
      return true;
    },
    close: () => {
      open = false;
      input.blur();
    },
  };
}
