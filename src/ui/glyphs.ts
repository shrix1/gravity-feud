/** Button prompts for every device family, and the attack ladder drawings. */
import { BTN, BUTTON_NAMES, keyName, type Action, type ControlSettings, type DeviceKind, type InputManager, type KeyMap } from '../input/input.ts';
import type { DeviceId } from '../../shared/types.ts';

const FACE_X = ['#7ac74f', '#ff5a4d', '#4aa3ff', '#ffc62e'];
const PS_SHAPES = [
  '<path d="M7.6 7.6l8.8 8.8M16.4 7.6l-8.8 8.8" stroke="#8db4ff"/>',
  '<circle cx="12" cy="12" r="5" stroke="#ff7b72"/>',
  '<path d="M7.5 7.5h9v9h-9z" stroke="#f4a3d8"/>',
  '<path d="M12 6.6l5.4 9.2H6.6z" stroke="#5fd6b0"/>',
];
const ARROW: Record<string, string> = { u: 'M12 5l6 8h-4v6h-4v-6H6z', d: 'M12 19l6-8h-4V5h-4v6H6z', l: 'M5 12l8-6v4h6v4h-6v4z', r: 'M19 12l-8-6v4H5v4h6v4z' };

type Layout = ReadonlyMap<string, string>;
/** What is printed on the keys, where the browser tells (Chrome, Edge). A code is a place with an American name: KeyW says Z in France. */
let printed: Layout | null = null;
(globalThis.navigator as { keyboard?: { getLayoutMap?(): Promise<Layout> } } | undefined)?.keyboard?.getLayoutMap?.().then((m) => (printed = m), () => {});

/** Longer names than input.ts gives, for keys whose symbol our fonts do not carry. */
export function keyLabel(code: string): string {
  // the digits stay: a French keyboard gives them only with Shift
  const own = /^Digit/.test(code) ? undefined : printed?.get(code);
  if (own) return own === 'ß' ? own : own.toUpperCase();
  const n = { Backspace: 'Bksp', Escape: 'Esc', ControlLeft: 'L Ctrl', ControlRight: 'R Ctrl', AltLeft: 'L Alt', AltRight: 'R Alt', MetaLeft: 'L Cmd', MetaRight: 'R Cmd', BracketLeft: '[', BracketRight: ']', Minus: '-', Equal: '=', Backslash: '\\', Backquote: '`', CapsLock: 'Caps' }[code];
  return n ?? keyName(code).replace(/^Numpad/, 'Num ');
}

const svg = (id: string, body: string, w = 24) => `<svg class="gl" data-g="${id}" viewBox="0 0 ${w} 24" style="width:${(w / 24) * 1.5}em" aria-hidden="true">${body}</svg>`;

/** Glyph for a standard-mapping button on this pad family. */
export function padGlyph(kind: DeviceKind, b: number): string {
  const k = kind === 'keyboard' ? 'xbox' : kind;
  const name = BUTTON_NAMES[k][b] ?? '?';
  const id = `${k}:${name}`;
  if (b <= BTN.Y) {
    const disc = '<circle cx="12" cy="12" r="11" fill="#0d0e0c" stroke="#eceae1" stroke-width="1.4"/>';
    if (k === 'ps') return svg(id, `${disc}<g fill="none" stroke-width="2.3" stroke-linejoin="round" stroke-linecap="round">${PS_SHAPES[b]}</g>`);
    return svg(id, `${disc}<text x="12" y="17.2" text-anchor="middle" class="gl-t" fill="${k === 'xbox' ? FACE_X[b] : '#eceae1'}" font-size="15">${name}</text>`);
  }
  if (b >= BTN.UP) {
    const arm = ['M9 2h6v7l-3 3-3-3z', 'M9 22h6v-7l-3-3-3 3z', 'M2 9v6h7l3-3-3-3z', 'M22 9v6h-7l-3-3 3-3z'];
    return svg(`${k}:${['up', 'down', 'left', 'right'][b - BTN.UP]}`, `<path d="M9 2h6v7h7v6h-7v7H9v-7H2V9h7z" fill="#0d0e0c" stroke="#eceae1" stroke-width="1.4" stroke-linejoin="round"/><path d="${arm[b - BTN.UP]}" fill="#eceae1"/>`);
  }
  if (b === BTN.L3 || b === BTN.R3)
    return svg(id, `<circle cx="12" cy="12" r="11" fill="#0d0e0c" stroke="#eceae1" stroke-width="1.4"/><circle cx="12" cy="12" r="8.2" fill="none" stroke="#eceae1" stroke-width="1" stroke-dasharray="2 1.6"/><text x="12" y="15.8" text-anchor="middle" class="gl-t" fill="#eceae1" font-size="9.5">${name}</text>`);
  const w = Math.max(28, 12 + name.length * 7.4);
  const shape = b === BTN.LB || b === BTN.RB ? `M5 5h${w - 10}l4 5v9H1v-9z` : b === BTN.LT || b === BTN.RT ? `M8 2h${w - 16}q7 0 7 9v10H1V11q0-9 7-9z` : `M7 4h${w - 14}q6 0 6 8t-6 8H7q-6 0-6-8t6-8z`;
  return svg(id, `<path d="${shape}" fill="#0d0e0c" stroke="#eceae1" stroke-width="1.4" stroke-linejoin="round"/><text x="${w / 2}" y="16.6" text-anchor="middle" class="gl-t" fill="#eceae1" font-size="12.5">${name}</text>`, w);
}

/** The stick itself, with a hint of the direction. */
export function stickGlyph(kind: DeviceKind, which: 'L' | 'R', dir: '' | 'u' | 'd' | 'l' | 'r' | 'x' = ''): string {
  const t = { '': '', u: 'M12 1l3.4 4H8.6z', d: 'M12 23l3.4-4H8.6z', l: 'M1 12l4-3.4v6.8z', r: 'M23 12l-4-3.4v6.8z', x: 'M1 12l4-3.4v6.8zM23 12l-4-3.4v6.8z' }[dir];
  return svg(`${kind}:stick${which}${dir}`, `<circle cx="12" cy="12" r="11.3" fill="#0d0e0c"/><circle cx="12" cy="12" r="6" fill="#eceae1"/><text x="12" y="15.2" text-anchor="middle" class="gl-t" fill="#0d0e0c" font-size="9">${which}</text><path d="${t}" fill="#ff4a1c"/><circle cx="12" cy="12" r="11.3" fill="none" stroke="#eceae1" stroke-width="1.2"/>`);
}

/** A keycap. */
export function keyGlyph(code: string): string {
  const dir = { ArrowUp: 'u', ArrowDown: 'd', ArrowLeft: 'l', ArrowRight: 'r' }[code];
  const label = keyLabel(code);
  const w = dir || label.length < 2 ? 24 : 14 + label.length * 6.6;
  const cap = `<path d="M4 1h${w - 8}q3 0 3 3v16q0 3-3 3H4q-3 0-3-3V4q0-3 3-3z" fill="#eceae1" stroke="#0d0e0c" stroke-width="1.6"/><path d="M1.8 19.4h${w - 3.6}v1q0 2-2.4 2H4.2q-2.4 0-2.4-2z" fill="#a9a598"/>`;
  const esc = label.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return svg(`key:${code}`, cap + (dir ? `<path d="${ARROW[dir]}" transform="translate(2.9 1.6) scale(.76)" fill="#0d0e0c"/>` : `<text x="${w / 2}" y="15.6" text-anchor="middle" class="gl-t" fill="#0d0e0c" font-size="13">${esc}</text>`), w);
}
export const mouseGlyph = () => svg('mouse', '<path d="M12 1.5q7 0 7 8v5q0 8-7 8t-7-8v-5q0-8 7-8z" fill="#eceae1" stroke="#0d0e0c" stroke-width="1.6"/><path d="M12 2.4v7.4H6V9q0-6.4 6-6.6z" fill="#ff4a1c"/><path d="M5.4 10h13.2" stroke="#0d0e0c" stroke-width="1.3"/>', 24);

type MenuKey = 'ok' | 'back' | 'start' | 'alt' | 'photo' | 'tabL' | 'tabR' | 'dpad' | 'updown' | 'leftright';
/** Glyph for a menu press on the device that is being used. */
export function menuGlyph(kind: DeviceKind | 'mouse', key: MenuKey, device: DeviceId = 'kb2'): string {
  if (kind === 'keyboard' || kind === 'mouse') {
    if (key === 'ok') return kind === 'mouse' ? mouseGlyph() : keyGlyph(device === 'kb1' ? 'Space' : 'Enter');
    if (key === 'leftright') return keyGlyph(device === 'kb1' ? 'KeyA' : 'ArrowLeft') + keyGlyph(device === 'kb1' ? 'KeyD' : 'ArrowRight');
    if (key === 'updown' || key === 'dpad') return keyGlyph(device === 'kb1' ? 'KeyW' : 'ArrowUp') + keyGlyph(device === 'kb1' ? 'KeyS' : 'ArrowDown');
    return keyGlyph({ back: 'Escape', start: 'Enter', alt: 'Enter', photo: 'KeyP', tabL: 'KeyQ', tabR: 'KeyE' }[key]);
  }
  if (key === 'leftright') return stickGlyph(kind, 'L', 'x');
  if (key === 'updown' || key === 'dpad') return stickGlyph(kind, 'L', 'u');
  return padGlyph(kind, { ok: BTN.A, back: BTN.B, start: BTN.START, alt: BTN.Y, photo: BTN.Y, tabL: BTN.LB, tabR: BTN.RB }[key]);
}

/** What this player presses for an action, as it is bound right now; '' when nothing is bound. */
export function actionGlyph(input: InputManager, device: DeviceId, a: Action | 'left' | 'right' | 'up' | 'down'): string {
  const c: ControlSettings = input.controls;
  if (device.startsWith('pad:')) {
    const kind = input.kindOf(device);
    if (a === 'left' || a === 'right' || a === 'up' || a === 'down') return stickGlyph(kind, 'L', ({ left: 'l', right: 'r', up: 'u', down: 'd' } as const)[a]);
    const b = c.pad[a][0];
    return b === undefined ? '' : padGlyph(kind, b);
  }
  const code = (c[device as 'kb1' | 'kb2'] as KeyMap)[a][0];
  return code ? keyGlyph(code) : '';
}

export const WEAPON_NAMES = ['Fist', 'Kick', 'Shove', 'Stick', 'Bottle'];
const ICONS = [
  // fist, knuckles to the right
  '<path d="M4 23h11v20H4z"/><path d="M17 19q0-5 5-5h9q4 0 4 4h11q6 0 6 6 5 1 5 6 0 4-3 5 2 2 2 5 0 5-5 5-1 5-6 5H27q-10 0-10-9z"/><path d="M34 26h17M36 34h17M35 42h14M34 19v11q0 4-4 4h-6" fill="none" stroke="var(--cut)" stroke-width="2.6" stroke-linecap="round"/>',
  // boot, sole first
  '<path d="M9 8h20l2 20q3 6 12 8 12 3 13 11v5H10l-2-9 3-14z"/><path d="M8 55h50v5H8z"/><path d="M31 27l-8 3M34 33l-7 5M41 37l-6 6M11 13h17" fill="none" stroke="var(--cut)" stroke-width="2.6" stroke-linecap="round"/>',
  // open palm, pushing
  '<path d="M20 60V47L8 35q-3-4 0-6t6 0l7 6V12q0-4 3.500-4t3.500 4v15h1.500V8q0-4 3.500-4t3.500 4v19H38V11q0-4 3.500-4t3.500 4v17h1.500V18q0-3.500 3-3.500t3 3.500v24q0 6-5 10v8z"/><path d="M27 40q9-5 18 0M29 47q7-3 13 0" fill="none" stroke="var(--cut)" stroke-width="2.400" stroke-linecap="round"/>',
  // a length of branch, thick end up
  '<path d="M5 53l6 7 25-19 9 8 4-4-8-9 14-12q7-7 3-14T44 5L31 19l-7-6-4 4 6 8z"/><path d="M18 48l12-11M38 30l12-12M36 22l6-7" fill="none" stroke="var(--cut)" stroke-width="2.600" stroke-linecap="round"/>',
  // water bottle in flight
  '<g transform="rotate(38 32 32)"><path d="M27 3h10v6h-10zM22 11h20q3 0 3 4v7l-3 4 3 4v24q0 6-6 6H25q-6 0-6-6V30l3-4-3-4v-7q0-4 3-4z"/><path d="M20 26h24M24 38h16M24 45h16" fill="none" stroke="var(--cut)" stroke-width="2.600" stroke-linecap="round"/></g>',
];
export const weaponIcon = (w: number) => `<svg class="wp" viewBox="0 0 64 64" fill="currentColor" aria-hidden="true">${ICONS[w]}</svg>`;

/** three threads of air: the slipstream */
export const WAKE = '<svg class="wake" viewBox="0 0 26 20" fill="none" stroke="currentColor" stroke-width="2.600" stroke-linecap="round" aria-hidden="true"><path d="M2 4h15M7 10h17M2 16h12"/></svg>';
