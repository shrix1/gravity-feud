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

export function botLooks(seed: number, n: number): RiderLook[] {
  const rnd = mulberry32(seed ^ 0x5bd1e995);
  const pick = <T>(list: T[]) => list.splice(Math.floor(rnd() * list.length), 1)[0];
  const names = [...NAMES];
  const paint = [...PAINT];
  return Array.from({ length: n }, () => {
    const [a, b, c] = pick(paint);
    return { name: pick(names), number: 10 + Math.floor(rnd() * 90), primary: a, secondary: b, accent: c, bikeA: a, bikeB: b, helmet: c, rims: c, tyres: 1, suspension: 1 };
  });
}
