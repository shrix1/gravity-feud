/** Drawn controllers and keyboard with every binding written on them. */
import { ACTIONS, BTN, BUTTON_NAMES, isClassic, type Action, type ControlSettings, type KeyMap, type PadKind } from '../input/input.ts';
import { ACTION_LABEL } from './data.ts';
import { keyLabel } from './glyphs.ts';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
type Pt = [number, number];

/** Where things sit, for the two shapes. Everything is in a 1000 x 560 sheet. */
const XBOX = {
  body: 'M338 132Q300 132 283 168Q246 262 232 372Q224 452 272 460Q306 464 336 420L372 372Q386 354 412 354H588Q614 354 628 372L664 420Q694 464 728 460Q776 452 768 372Q754 262 717 168Q700 132 662 132Q640 132 624 142H376Q360 132 338 132Z',
  LS: [352, 212] as Pt, RS: [574, 294] as Pt, dpad: [426, 294] as Pt, face: [648, 212] as Pt, back: [464, 206] as Pt, start: [536, 206] as Pt,
};
const PS = {
  body: 'M330 138Q296 138 282 170Q246 262 226 386Q218 456 258 464Q292 468 318 424L352 366Q362 350 384 350H616Q638 350 648 366L682 424Q708 468 742 464Q782 456 774 386Q754 262 718 170Q704 138 670 138Z',
  LS: [418, 304] as Pt, RS: [582, 304] as Pt, dpad: [342, 222] as Pt, face: [658, 222] as Pt, back: [412, 162] as Pt, start: [588, 162] as Pt,
};

const SHORT: Partial<Record<Action, string>> = { flip: 'In the air: flip', pose: 'In the air: trick' };
const PS_WORDS = ['Cross', 'Circle', 'Square', 'Triangle'];
const words = (c: ControlSettings, b: number) => ACTIONS.filter((a) => c.pad[a].includes(b)).map((a) => SHORT[a] ?? ACTION_LABEL[a]);

export function padDrawing(kind: PadKind, c: ControlSettings): string {
  const g = kind === 'ps' ? PS : XBOX;
  const names = BUTTON_NAMES[kind].slice();
  const classic = isClassic(c);
  const shoulder = classic ? ['In the air: trick'] : [];
  const at = (b: number) => words(c, b);
  const sh = (b: number) => {
    const w = at(b);
    return classic ? [...w.filter((x) => x !== 'In the air: trick'), ...shoulder] : w;
  };
  const face = (b: number): Pt => {
    const d = 41;
    return [[0, d], [d, 0], [-d, 0], [0, -d]][b].map((v, i) => v + g.face[i]) as Pt;
  };
  const side = '<path class="tr" d="M296 176C290 118 300 74 334 66C362 60 380 74 382 100L386 160Z"/><path class="bu" d="M276 186C286 146 312 126 344 124L398 122C408 124 410 136 406 150L400 180Z"/>';
  let art = `<g class="pad">${side}<g transform="translate(1000 0) scale(-1 1)">${side}</g><path class="bd" d="${g.body}"/>`;
  if (kind === 'ps') art += '<path class="in" d="M438 146h124l-7 74q-1 8-9 8h-92q-8 0-9-8z"/>';
  else art += '<circle class="in" cx="500" cy="164" r="13"/>';
  for (const p of [g.LS, g.RS]) art += `<circle class="in" cx="${p[0]}" cy="${p[1]}" r="40"/><circle class="knb" cx="${p[0]}" cy="${p[1]}" r="27"/>`;
  const [dx, dy] = g.dpad;
  art += `<path class="knb" d="M${dx - 12} ${dy - 36}h24v24h24v24h-24v24h-24v-24h-24v-24h24z"/>`;
  for (const p of [g.back, g.start]) art += `<rect class="knb" x="${p[0] - (kind === 'ps' ? 6 : 11)}" y="${p[1] - (kind === 'ps' ? 13 : 8)}" width="${kind === 'ps' ? 12 : 22}" height="${kind === 'ps' ? 26 : 16}" rx="6"/>`;
  const ink = ['#7ac74f', '#ff5a4d', '#4aa3ff', '#ffc62e'];
  const shapes = ['<path d="M-8-8L8 8M8-8L-8 8" stroke="#8db4ff"/>', '<circle r="9" stroke="#ff7b72"/>', '<path d="M-8-8H8V8H-8z" stroke="#f4a3d8"/>', '<path d="M0-10L10 7H-10z" stroke="#5fd6b0"/>'];
  for (let b = 0; b < 4; b++) {
    const [x, y] = face(b);
    art += `<g transform="translate(${x} ${y})"><circle class="fc" r="20"/>${kind === 'ps' ? `<g fill="none" stroke-width="3.6" stroke-linejoin="round" stroke-linecap="round">${shapes[b]}</g>` : `<text class="ltr" y="8.500" fill="${kind === 'xbox' ? ink[b] : '#eceae1'}">${names[b]}</text>`}</g>`;
  }
  art += '</g>';

  if (kind === 'ps') PS_WORDS.forEach((w, i) => (names[i] = w));
  // ---- labels: button name small, what it does large, one straight line to the button
  let lab = '';
  type Lab = [string, string[], Pt];
  const left: Lab[] = [
    [names[BTN.LT], sh(BTN.LT), [322, 92]],
    [names[BTN.LB], sh(BTN.LB), [306, 146]],
    ['Left stick', ['Steer, lean', ...at(BTN.L3).map((x) => `${x} (click)`)], [g.LS[0] - 27, g.LS[1]]],
    ['D-pad', [at(BTN.UP).map((x) => `${x} (up)`)[0], at(BTN.DOWN).map((x) => `${x} (down)`)[0]].filter(Boolean) as string[], [g.dpad[0] - 24, g.dpad[1] + 4]],
  ];
  const right: Lab[] = [
    [names[BTN.RT], sh(BTN.RT), [678, 92]],
    [names[BTN.RB], sh(BTN.RB), [694, 146]],
    [names[BTN.Y], at(BTN.Y), [face(BTN.Y)[0] + 14, face(BTN.Y)[1] - 14]],
    [names[BTN.B], at(BTN.B), [face(BTN.B)[0] + 20, face(BTN.B)[1]]],
    [names[BTN.A], at(BTN.A), [face(BTN.A)[0] + 18, face(BTN.A)[1] + 8]],
    ['Right stick', [...(classic ? ['Pedal, brake, hit', 'In the air: trick'] : ['In the air: trick']), ...at(BTN.R3).map((x) => `${x} (click)`)], [g.RS[0] + 25, g.RS[1] + 12]],
  ];
  // the d-pad sits right of the left stick on one shape and left of it on the other
  if (kind === 'ps') left.splice(2, 2, left[3], left[2]);
  const LINE = 25;
  /** Spread the labels over the height so that none touches the next. */
  const lay = (a: Lab[], top: number, bottom: number): number[] => {
    const tall = a.map(([, w]) => 22 + LINE * Math.max(1, w.length));
    const gap = (bottom - top - tall.reduce((x, y) => x + y, 0)) / (a.length - 1);
    let y = top;
    return tall.map((t) => {
      const at = y + 20;
      y += t + gap;
      return at;
    });
  };
  const label = (x: number, y: number, end: boolean, name: string, what: string[], p: Pt) => {
    const w = what.length ? what : ['Not used'];
    const anchor = end ? 'end' : 'start';
    lab += `<g class="lab${what.length ? '' : ' none'}"><path class="ld" d="M${end ? x + 9 : x - 9} ${y}H${end ? x + 30 : x - 30}L${p[0]} ${p[1]}"/><circle class="dt" cx="${p[0]}" cy="${p[1]}" r="5"/>`;
    lab += `<text class="bn" x="${x}" y="${y - 3}" text-anchor="${anchor}">${esc(name)}</text>`;
    w.forEach((t, i) => (lab += `<text class="wh" x="${x}" y="${y + 20 + i * LINE}" text-anchor="${anchor}">${esc(t)}</text>`));
    lab += '</g>';
  };
  const yL = lay(left, 66, 470), yR = lay(right, 30, 520);
  left.forEach(([n, w, p], i) => label(196, yL[i], true, n, w, p));
  right.forEach(([n, w, p], i) => label(804, yR[i], false, n, w, p));
  // three that sit in the middle go up to the top edge
  const top: [string, string[], Pt, number, string][] = [
    [names[BTN.BACK], at(BTN.BACK), g.back, 430, 'middle'],
    [names[BTN.START], at(BTN.START), g.start, 520, 'middle'],
    [names[BTN.X], at(BTN.X), [face(BTN.X)[0] - 6, face(BTN.X)[1] - 18], 612, 'middle'],
  ];
  for (const [n, w, p, x, an] of top)
    lab += `<g class="lab"><path class="ld" d="M${x} 50V62L${p[0]} ${p[1] - (p === top[2][2] ? 0 : 10)}"/><circle class="dt" cx="${p[0]}" cy="${p[1] - (p === top[2][2] ? 0 : 10)}" r="4.500"/><text class="bn" x="${x}" y="16" text-anchor="${an}">${esc(n)}</text><text class="wh" x="${x}" y="42" text-anchor="${an}">${esc(w[0] ?? 'Not used')}</text></g>`;
  return `<svg class="padart" data-pad="${kind === 'ps' ? 'ps' : 'xbox'}" viewBox="6 0 988 540" role="img" aria-label="Controller layout">${art}${lab}</svg>`;
}

const KEYS: [string, number][][] = [
  [['Escape', 1.3], ['Digit1', 1], ['Digit2', 1], ['Digit3', 1], ['Digit4', 1], ['Digit5', 1], ['Digit6', 1], ['Digit7', 1], ['Digit8', 1], ['Digit9', 1], ['Digit0', 1], ['Minus', 1], ['Equal', 1], ['Backspace', 1.7]],
  [['Tab', 1.5], ...[...'QWERTYUIOP'].map((k): [string, number] => ['Key' + k, 1]), ['BracketLeft', 1], ['BracketRight', 1], ['Backslash', 1.5]],
  [['CapsLock', 1.8], ...[...'ASDFGHJKL'].map((k): [string, number] => ['Key' + k, 1]), ['Semicolon', 1], ['Quote', 1], ['Enter', 2.2]],
  [['ShiftLeft', 2.3], ...[...'ZXCVBNM'].map((k): [string, number] => ['Key' + k, 1]), ['Comma', 1], ['Period', 1], ['Slash', 1], ['ShiftRight', 2.7]],
  [['', 3.2], ['Space', 6], ['', 0.8], ['ArrowLeft', 1.25], ['ArrowUp', 1.25], ['ArrowDown', 1.25], ['ArrowRight', 1.25]],
];
/** Both players' keys on one board: orange for the left half, white for the right. */
export function keyDrawing(c: ControlSettings): string {
  const does = (m: KeyMap, code: string) => (Object.keys(m) as (keyof KeyMap)[]).filter((a) => m[a].includes(code) && !(['up', 'down'] as string[]).includes(a)).map((a) => (a === 'left' ? 'Left' : a === 'right' ? 'Right' : ACTION_LABEL[a as Action]))[0];
  const U = 66;
  /** two words on a small key go on two lines */
  const caption = (t: string, w: number) => {
    const words = w < 80 && t.includes(' ') ? t.split(' ') : [t];
    const size = Math.min(20, (w - 6) / (Math.max(...words.map((x) => x.length)) * 0.44)).toFixed(1);
    return words.map((x, i) => `<text class="ka" style="font-size:${size}px" x="${w / 2}" y="${words.length > 1 ? 47 + i * 19 : 58}" text-anchor="middle">${esc(x)}</text>`).join('');
  };
  let out = '';
  KEYS.forEach((row, r) => {
    let x = 4;
    for (const [code, w] of row) {
      if (code) {
        const a = does(c.kb1, code), b = does(c.kb2, code);
        const who = a ? 'k1' : b ? 'k2' : '';
        out += `<g class="key ${who}" transform="translate(${x} ${r * 84 + 6})"><rect width="${w * U - 6}" height="76" rx="8"/><text class="kc" x="9" y="24">${esc(keyLabel(code))}</text>${a || b ? caption((a ?? b)!, w * U - 6) : ''}</g>`;
      }
      x += w * U;
    }
  });
  return `<svg class="padart keys" data-pad="keyboard" viewBox="0 0 1000 500" role="img" aria-label="Keyboard layout">${out}<g transform="translate(4 442)"><rect class="k1b" width="26" height="26" rx="4"/><text class="lg" x="38" y="20">Left half: player one, or you alone</text><rect class="k2b" x="420" width="26" height="26" rx="4"/><text class="lg" x="458" y="20">Right half: second player, or you alone</text></g></svg>`;
}
