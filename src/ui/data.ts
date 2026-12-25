/** Paint, words and small print. */
import type { Action } from '../input/input.ts';
import type { RiderLook } from '../../shared/types.ts';

export type Kit = { name: string } & Pick<RiderLook, 'primary' | 'secondary' | 'accent' | 'helmet' | 'bikeA' | 'bikeB' | 'rims'>;
const kit = (name: string, primary: string, secondary: string, accent: string, helmet: string, bikeA: string, bikeB: string): Kit => ({ name, primary, secondary, accent, helmet, bikeA, bikeB, rims: accent });
export const KITS: Kit[] = [
  kit('Marshal', '#ff4a1c', '#1b1c1e', '#eceae1', '#ff4a1c', '#1b1c1e', '#ff4a1c'),
  kit('Pine', '#1f6b43', '#14281d', '#d8f21d', '#1f6b43', '#d8f21d', '#14281d'),
  kit('Glacier', '#e6edf0', '#2a4761', '#3fa7d6', '#e6edf0', '#3fa7d6', '#e6edf0'),
  kit('Bluebird', '#1f4fd8', '#e6e2d3', '#ffc914', '#1f4fd8', '#ffc914', '#1f4fd8'),
  kit('Wasp', '#ffc914', '#1b1c1e', '#1b1c1e', '#ffc914', '#1b1c1e', '#ffc914'),
  kit('Bramble', '#8a1f3f', '#25161c', '#f2a7b5', '#8a1f3f', '#f2a7b5', '#25161c'),
  kit('Mint', '#7fd8be', '#2d3142', '#ef5d60', '#2d3142', '#7fd8be', '#ef5d60'),
  kit('Rust', '#a8441f', '#3b2a22', '#e8b04a', '#3b2a22', '#e8b04a', '#a8441f'),
  kit('Slate', '#66717b', '#23272b', '#ff8a1f', '#23272b', '#ff8a1f', '#66717b'),
  kit('Clay', '#d9b48a', '#5b3b28', '#2f7f79', '#d9b48a', '#2f7f79', '#5b3b28'),
];
export const PAINT = ['#ff4a1c', '#d92b2b', '#8a1f3f', '#f2a7b5', '#ff8a1f', '#ffc914', '#d8f21d', '#1f6b43', '#7fd8be', '#2f7f79', '#3fa7d6', '#1f4fd8', '#2a4761', '#eceae1', '#66717b', '#1b1c1e'];

/** everything on rider and bike that takes a colour, on the page where it is chosen */
export type PaintKey = Exclude<keyof Kit, 'name'>;
export const PARTS: { key: PaintKey; label: string; page: 'kit' | 'bike' }[] = [
  { key: 'primary', label: 'Jersey', page: 'kit' },
  { key: 'secondary', label: 'Second colour', page: 'kit' },
  { key: 'accent', label: 'Accent', page: 'kit' },
  { key: 'helmet', label: 'Helmet', page: 'kit' },
  { key: 'bikeA', label: 'Frame', page: 'bike' },
  { key: 'bikeB', label: 'Second colour', page: 'bike' },
  { key: 'rims', label: 'Rims', page: 'bike' },
];

export const DIFFICULTY = ['Sunday', 'Club', 'Pro', 'Grudge'];
export const DIFFICULTY_NOTE = ['They wave you past', 'A fair fight', 'They know every shortcut', 'They remember your number'];

export const ACTION_LABEL: Record<Action, string> = {
  pedal: 'Pedal',
  brake: 'Brake',
  hop: 'Hop',
  boost: 'Sprint',
  attackL: 'Hit left',
  attackR: 'Hit right',
  slide: 'Slide',
  flip: 'Flip',
  pose: 'Trick',
  lookBack: 'Look back',
  camera: 'Camera',
  respawn: 'Respawn',
  pause: 'Pause',
};

export const TIPS = [
  'Hold hop on the way up a lip and let go at the edge. The longer the load, the higher the jump.',
  'Land rear wheel first on a downslope. A perfect landing gives you free speed.',
  'Landed tricks fill the sprint meter. Coasting does not.',
  'Let go of a trick before you touch down, or you go down with it.',
  'Every hit that lands moves you up the ladder: fist, kick, shove, stick, bottle.',
  'A crash costs you one step on the ladder. Ride tidy when you hold the bottle.',
  'Down in the dirt? Mash hop to get back on sooner.',
  'Brake before the corner, slide through it, pedal out of it.',
  'A shove hurts little, but next to a tree it is all you need.',
  'If tape runs off into the trees, somebody has been that way before.',
  'Sit right behind somebody fast until the wind drops. Then swing out and pass.',
  'High on the berm and off the brakes: a corner taken like that gives you a push on the way out.',
];

export const CREDITS: [string, string][] = [
  ['Game', 'Gravity Feud, 2026'],
  ['Textures, skies and models', 'Poly Haven and MakeHuman, CC0'],
  ['Sound', 'CC0 recordings and our own synthesis'],
  ['Lettering', 'Saira, Barlow Condensed and Big Shoulders Stencil, SIL Open Font License'],
  ['3D engine', 'three.js, MIT licence'],
  ['Licence texts', 'licences.txt at the address of the game'],
];

/** The cups: which courses, by their place in the list. */
export const CUPS: { id: string; name: string; note: string; legs: number[] }[] = [
  { id: 'first', name: 'First descent', note: 'Three races, one on each mountain', legs: [0, 1, 2] },
  { id: 'hard', name: 'Harder lines', note: 'Three races on the wilder side', legs: [3, 4, 5] },
  { id: 'grand', name: 'Grand tour', note: 'All six, a good quarter of an hour', legs: [0, 4, 3, 2, 1, 5] },
];
