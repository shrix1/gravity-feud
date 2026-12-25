/** Names and paint for the computer riders, decided here so that everybody sees the same ones. */
import { mulberry32 } from '../shared/math.ts';
import type { RiderLook } from '../shared/types.ts';

const NAMES = ['Grit', 'Moss', 'Rook', 'Sable', 'Juno', 'Flint', 'Echo', 'Wren', 'Brick', 'Nettle', 'Ozzy', 'Pike', 'Tansy', 'Vex', 'Koda', 'Marlow'];
const PAINT: [string, string, string][] = [
  ['#2f6fdb', '#10151f', '#ffd23f'],
  ['#e8e4da', '#24262b', '#e4572e'],
  ['#3f9b4f', '#14201a', '#f3f1e7'],
  ['#8a3ffc', '#17131f', '#7df0c0'],
  ['#f2a51f', '#1b1a18', '#2c4a7c'],
  ['#17b3b0', '#0f2028', '#f5f5f5'],
  ['#c8324f', '#f1ece4', '#191919'],
  ['#5a6470', '#101214', '#c6f135'],
];

const kit = ([a, b, c]: [string, string, string]) => ({ primary: a, secondary: b, accent: c, bikeA: a, bikeB: b, helmet: c, rims: c });

/** Colours nobody wears yet, for somebody who has not chosen any. */
export const spareKit = (worn: string[]): Partial<RiderLook> => {
  const p = PAINT.find((q) => !worn.includes(q[0]));
  return p ? kit(p) : {};
};

/** `worn`: main colours of the people, which computer riders leave alone */
export function botLooks(seed: number, n: number, worn: string[] = []): RiderLook[] {
  const rnd = mulberry32(seed ^ 0x5bd1e995);
  const pick = <T>(list: T[]) => list.splice(Math.floor(rnd() * list.length), 1)[0];
  const names = [...NAMES];
  const paint = PAINT.filter((q) => !worn.includes(q[0]));
  return Array.from({ length: n }, () => ({ ...kit(pick(paint)), name: pick(names), number: 10 + Math.floor(rnd() * 90), tyres: 1, suspension: 1 }));
}
