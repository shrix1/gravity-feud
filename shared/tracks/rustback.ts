import type { TrackDef } from '../trackdef.ts';
import { Surf } from '../types.ts';

/**
 * Rustback: off a mesa, through a slot canyon, over a chasm, down an alley of rolling boulders and along a mine trestle into a
 * ghost camp. Turns: + left, - right. Grades are percent downhill.
 */
export const rustback: TrackDef = {
  id: 'rustback',
  name: 'Rustback',
  place: 'Red rock desert',
  blurb: 'Mesa top to ghost camp. A slot canyon, a very wide hole in the ground, and boulders that do not wait their turn.',
  seed: 9119,
  biome: 'canyon',
  baseHeight: 80,
  spurHalf: 60,
  spurFall: 0.3,
  wild: 1.15,
  sun: { azimuth: -42, elevation: 38 },
  segs: [
    // 0 mesa top
    { name: 'gate', len: 26, g: 5, w: 15, zone: 'canyon', surf: Surf.SAND, f: [{ k: 'arch', at: 15, label: 'start' }] },
    { name: 'mesa', len: 70, g: 22, w: 15, zone: 'canyon', f: [{ k: 'rollers', at: 22, n: 2, gap: 15, h: 0.6 }] },
    { name: 'over the edge', len: 86, g: 32, w: 14, zone: 'canyon', surf: Surf.ROCK, f: [{ k: 'drop', at: 14, h: 4.2, run: 18 }, { k: 'pickup', at: 62, kind: 'energy', off: -3.5 }] },
    { turn: 54, r: 58, g: 18, w: 13, zone: 'canyon' },
    { name: 'first table', len: 70, g: 20, w: 11, zone: 'canyon', f: [{ k: 'table', at: 10, h: 1.6, up: 8, v: 19 }] },
    { turn: -92, r: 34, g: 14, w: 11, zone: 'canyon', f: [{ k: 'block', at: 30, id: 'barrel_steel', off: -7.4, r: 0.35, h: 0.95 }] },
    { len: 44, g: 19, w: 10, zone: 'canyon', f: [{ k: 'smash', at: 26, model: 'barrel', n: 3, off: 1.6 }, { k: 'rollers', at: 4, n: 1, gap: 14, h: 0.6 }] },
    // 1 the slot: walls on both sides, no way out but down
    { name: 'the slot', len: 60, g: 17, w: 7, zone: 'ravine', surf: Surf.SAND, edge: { l: 17, r: 17 }, gully: 0.7, rough: 0.25, f: [{ k: 'pickup', at: 44, kind: 'upgrade', off: 0 }] },
    { turn: 46, r: 38, g: 15, w: 6.5, zone: 'ravine', surf: Surf.SAND, edge: { l: 19, r: 19 }, gully: 0.8, rough: 0.25 },
    { len: 36, g: 19, w: 6.2, zone: 'ravine', surf: Surf.ROCK, edge: { l: 19, r: 19 }, gully: 0.6, rough: 0.3, f: [{ k: 'drop', at: 12, h: 1.7, run: 8 }] },
    { turn: -58, r: 34, g: 15, w: 6.5, zone: 'ravine', surf: Surf.SAND, edge: { l: 17, r: 17 }, gully: 0.8, rough: 0.25 },
    { len: 40, g: 20, w: 8, zone: 'ravine', surf: Surf.SAND, edge: { l: 9, r: 9 }, gully: 0.5, f: [{ k: 'arch', at: 30, label: 'check' }] },
    // 2 dry wash, and the staircase that skips it (alt 1)
    { name: 'wash', len: 40, g: 13, w: 16, zone: 'canyon', surf: Surf.SAND, f: [{ k: 'rollers', at: 6, n: 2, gap: 15, h: 0.7 }] },
    { name: 'wash bend', turn: 96, r: 46, g: 11, w: 14, zone: 'canyon', surf: Surf.SAND },
    { len: 62, g: 15, w: 11, zone: 'canyon', f: [{ k: 'table', at: 12, h: 1.4, up: 7, v: 17 }] },
    { turn: -96, r: 36, g: 14, w: 11, zone: 'canyon' },
    { name: 'wash end', len: 56, g: 18, w: 11, zone: 'canyon', f: [{ k: 'pickup', at: 30, kind: 'rush', off: 3 }] },
    // 3 the chasm
    { name: 'run-in', len: 70, g: 27, w: 13, zone: 'cliff' },
    { name: 'the chasm', len: 150, g: 21, w: 14, zone: 'cliff', surf: Surf.ROCK, f: [
      { k: 'gap', at: 22, h: 2.7, up: 13, v: 27, depth: 7.5 },
      { k: 'chasm', at: 52, w: 15, depth: 13 },
      { k: 'deck', at: 26, len: 66, rise: 0.6, w: 2.3, off: 5.4, rails: true, ramp: 7 },
      { k: 'pickup', at: 56, kind: 'points', off: 5.4 },
    ] },
    { turn: 48, r: 60, g: 15, w: 12, zone: 'canyon', f: [{ k: 'arch', at: 28, label: 'check' }] },
    // 4 ledge hairpins, with a straight way down for the reckless (alt 2)
    { name: 'ledges', len: 30, g: 14, w: 9, zone: 'cliff', surf: Surf.ROCK },
    { turn: 58, r: 24, g: 9, w: 9, zone: 'cliff' },
    { len: 48, g: 12, w: 8.5, zone: 'cliff', surf: Surf.GRAVEL, f: [{ k: 'rocks', at: 6, len: 30, n: 20, size: 0.4 }] },
    { name: 'pin 1', turn: -164, r: 14, g: 9, w: 9, zone: 'cliff', berm: 1.1 },
    { name: 'mid ledge', len: 66, g: 13, w: 8.5, zone: 'cliff', f: [{ k: 'table', at: 14, h: 1.1, up: 6, v: 14.5 }] },
    { name: 'pin 2', turn: 158, r: 14, g: 9, w: 9, zone: 'cliff', berm: 1.1 },
    { len: 44, g: 14, w: 9, zone: 'cliff' },
    { turn: -76, r: 26, g: 12, w: 10, zone: 'canyon' },
    // 5 boulder alley
    { name: 'boulder alley', len: 96, g: 27, w: 15, zone: 'scree', surf: Surf.GRAVEL, rough: 0.3, f: [
      { k: 'roller', at: 24, model: 'boulder', r: 0.95, speed: 9, period: 6.5, way: 'cross', side: 1 },
      { k: 'roller', at: 62, model: 'boulder', r: 0.8, speed: 10.5, period: 5.2, phase: 0.45, way: 'cross', side: -1 },
      { k: 'pickup', at: 44, kind: 'mount', off: 0 },
    ] },
    { turn: 26, r: 110, g: 26, w: 15, zone: 'scree', surf: Surf.GRAVEL, rough: 0.3 },
    { name: 'big drop', len: 150, g: 25, w: 15, zone: 'scree', surf: Surf.GRAVEL, rough: 0.25, f: [
      { k: 'roller', at: 16, model: 'boulder', r: 1.1, speed: 11, period: 7.4, phase: 0.2, way: 'cross', side: 1 },
      { k: 'table', at: 52, h: 2.5, up: 12, v: 25 },
    ] },
    { turn: -52, r: 70, g: 15, w: 12, zone: 'canyon', f: [{ k: 'arch', at: 30, label: 'check' }] },
    // 6 the rim and the old mine trestle
    { name: 'the rim', len: 46, g: 10, w: 8.5, zone: 'cliff', surf: Surf.ROCK, edge: { l: -30, r: 14 }, rough: 0.3 },
    { turn: 26, r: 90, g: 9, w: 7.6, zone: 'cliff', surf: Surf.ROCK, edge: { l: -38, r: 16 }, rough: 0.35 },
    { name: 'trestle', len: 76, g: 11, w: 7, zone: 'cliff', surf: Surf.ROCK, edge: { l: -40, r: 15 }, rough: 0.3, f: [{ k: 'deck', at: 8, len: 58, rise: 0.7, w: 4.6, off: 0.6, rails: true, ramp: 6 }] },
    { turn: -34, r: 70, g: 14, w: 9, zone: 'cliff', surf: Surf.GRAVEL, edge: { l: -22, r: 7 }, f: [{ k: 'pickup', at: 16, kind: 'energy', off: 2 }] },
    { len: 60, g: 21, w: 11, zone: 'canyon', f: [{ k: 'drop', at: 20, h: 2.6, run: 11 }] },
    // 7 ghost camp
    { name: 'ghost camp', turn: 74, r: 52, g: 11, w: 12, zone: 'village', surf: Surf.DIRT, f: [{ k: 'block', at: 10, id: 'generator', off: 7.4, r: 0.55, h: 1.2 }, { k: 'block', at: 26, id: 'picnic_table', off: -7.6, r: 0.8, h: 0.9, len: 1.8 }] },
    { len: 78, g: 13, w: 12, zone: 'village', f: [
      { k: 'smash', at: 14, model: 'crate', n: 4, off: 2.4 },
      { k: 'smash', at: 36, model: 'barrel', n: 4, off: -2.6 },
      { k: 'roller', at: 54, model: 'barrel', r: 0.42, speed: 7.5, period: 4.6, way: 'cross', side: -1 },
      { k: 'block', at: 24, id: 'barrel_wood', off: -7.2, r: 0.38, h: 0.95 }, { k: 'block', at: 25, id: 'crate_a', off: 7.4, r: 0.5, h: 0.9 },
      { k: 'pickup', at: 66, kind: 'upgrade', off: 3 },
    ] },
    { turn: -62, r: 48, g: 16, w: 11, zone: 'canyon' },
    { len: 44, g: 21, w: 11, zone: 'canyon', f: [{ k: 'table', at: 6, h: 1.4, up: 7.5, v: 19 }] },
    { turn: 40, r: 60, g: 18, w: 12, zone: 'canyon', f: [{ k: 'arch', at: 24, label: 'check' }] },
    // 8 the last wall
    { name: 'last wall', len: 104, g: 35, w: 17, zone: 'arena', f: [{ k: 'pickup', at: 14, kind: 'energy', off: -5 }, { k: 'table', at: 46, h: 2.3, up: 11, v: 25 }] },
    { len: 124, g: 25, w: 18, zone: 'arena', f: [{ k: 'table', at: 18, h: 2.8, up: 13, v: 27 }] },
    { name: 'arena', len: 96, g: 12, w: 18, zone: 'arena', f: [{ k: 'arch', at: 62, label: 'finish' }] },
    { len: 92, g: 1, w: 22, zone: 'arena' },
  ],
  alts: [
    {
      name: 'staircase', from: 'the slot+185', to: 'run-in-2', w: 7.5, zone: 'canyon', surf: Surf.DIRT, rough: 0.2, appeal: 0.45,
      pts: [{ t: 0.3, off: -1.5 }, { t: 0.6, off: 1.2 }],
      f: [{ k: 'drop', at: 40, h: 1.6, run: 10 }, { k: 'pickup', at: 92, kind: 'rush', off: 0 }, { k: 'drop', at: 128, h: 1.8, run: 12 }, { k: 'pickup', at: 188, kind: 'rush', off: 0 }],
    },
    {
      name: 'free fall', from: 'ledges+40', to: 'pin 2+20', w: 7, zone: 'cliff', surf: Surf.ROCK, rough: 0.3, gully: 0.8, appeal: 0.38,
      pts: [{ t: 0.4, off: -1.5 }, { t: 0.72, off: 1 }],
      f: [{ k: 'drop', at: 20, h: 4, run: 13 }, { k: 'pickup', at: 38, kind: 'rush', off: 0 }],
    },
  ],
  places: [
    // a wind pump under the mesa, the head frame of the mine behind the chasm, a shack on the ledges, a water tank, and the ghost camp
    { k: 'windpump', at: 'over the edge+104', side: -1, room: 6, turn: 45 },
    { k: 'headframe', at: 'the chasm+178', side: -1, room: 6, turn: 55, sign: 'RUSTBACK No. 4' },
    { k: 'cabin', at: 'pin 1+0', side: 1, room: 5, turn: 40 },
    { k: 'tank', at: 'big drop+168', side: 1, room: 6, turn: 45, sign: 'WATER' },
    { k: 'front', at: 'ghost camp+24', side: -1, room: 5, turn: 30, sign: 'SALOON' },
    { k: 'front', at: 'ghost camp+42', side: -1, room: 4.5, turn: 20, sign: 'ASSAY OFFICE' },
    { k: 'front', at: 'ghost camp+50', side: 1, room: 6.5, turn: 30, sign: 'GENERAL STORE' },
    { k: 'front', at: 'ghost camp+84', side: -1, room: 5, turn: 25, sign: 'HOTEL' },
    { k: 'tank', at: 'ghost camp+102', side: 1, room: 5, turn: 30, sign: 'WATER' },
  ],
  crowds: [
    { at: 'the chasm+76', len: 26, side: -1, n: 38, stand: true },
    { at: 'big drop+72', len: 22, side: -1, n: 30 },
    { at: 'first table+22', len: 18, side: 1, n: 24 },
  ],
};
