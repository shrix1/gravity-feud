/** Small DOM helpers. Text always goes in as text; only our own drawings go through raw(). */
export type Kid = Node | string | number | null | undefined | false;

/** h('div.row.on', { title: 'x' }, 'text', node) */
export function h(spec: string, props?: Record<string, unknown> | null, ...kids: Kid[]): HTMLElement {
  const [tag, ...cls] = spec.split('.');
  const el = document.createElement(tag || 'div');
  if (cls.length) el.className = cls.join(' ');
  if (props)
    for (const k in props) {
      const v = props[k];
      if (v === null || v === undefined || v === false) continue;
      if (k === 'style') el.style.cssText = String(v);
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v as EventListener);
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  add(el, ...kids);
  return el;
}
export function add(el: Element, ...kids: Kid[]) {
  for (const k of kids) if (k !== null && k !== undefined && k !== false) el.append(typeof k === 'number' ? String(k) : k);
}
/** Trusted markup written in this folder, never player text. */
export function raw(html: string): Element {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild!;
}
export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const wrap = (v: number, n: number) => ((v % n) + n) % n;

/** 83.456 -> 1:23.46 */
export function clock(t: number, digits = 2): string {
  if (!(t > 0)) return digits ? `0:00.${'0'.repeat(digits)}` : '0:00';
  const k = 10 ** digits;
  const n = Math.round(t * k);
  const m = Math.floor(n / (60 * k));
  const s = Math.floor(n / k) % 60;
  return `${m}:${s < 10 ? '0' : ''}${s}${digits ? '.' + String(n % k).padStart(digits, '0') : ''}`;
}
export const thousands = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+$)/g, ' ');
export const ordinal = (n: number) => (n % 100 > 10 && n % 100 < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'));

/** a, b and c */
export const listed = (a: string[]) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a.at(-1)}`);

/** Dark or light lettering for a paint colour. */
export function inkOn(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const f = (c: number) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const l = 0.2126 * f((n >> 16) & 255) + 0.7152 * f((n >> 8) & 255) + 0.0722 * f(n & 255);
  return l > 0.24 ? '#0f100e' : '#f1efe7';
}

export const MEDAL = ['Gold', 'Silver', 'Bronze'] as const;
/** 0 gold, 1 silver, 2 bronze, 3 none */
export const medalFor = (goals: readonly number[] | undefined, time: number | undefined) => {
  const i = goals && time ? goals.findIndex((g) => time <= g) : -1;
  return i < 0 ? 3 : i;
};

/** the sign of a challenge that is done */
export const TICK = '<svg class="tk" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1.500 22.500 12 12 22.500 1.500 12z"/><path class="tick" d="M6.800 12.300l3.600 3.800 6.900-8"/></svg>';
