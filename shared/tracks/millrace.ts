import type { TrackDef } from '../trackdef.ts';
import { Surf } from '../types.ts';

/**
 * Millrace: logging country. A clear-cut with logs on the loose, a wooden flume through the trees, two fords, the roof of a
 * loading shed, a gorge and the mill yard. Turns: + left, - right. Grades are percent downhill.
 */
export const millrace: TrackDef = {
  id: 'millrace',
  name: 'Millrace',
  place: 'Old logging country',
  blurb: 'Down the flume, through the creek, off the shed. Whatever rolls has the right of way.',
  seed: 6151,
  biome: 'evergreen',
  baseHeight: 55,
  spurHalf: 60,
  spurFall: 0.26,
  wild: 1.05,
  sun: { azimuth: 38, elevation: 34 },
  segs: [
    // 0 the landing, where the trucks used to load
    { name: 'gate', len: 26, g: 5, w: 15, zone: 'burn', f: [{ k: 'arch', at: 15, label: 'start' }] },
    { name: 'clearcut', len: 92, g: 31, w: 16, zone: 'burn', f: [{ k: 'pickup', at: 18, kind: 'energy', off: -4 }, { k: 'rollers', at: 44, n: 2, gap: 16, h: 0.65 }] },
    { turn: 50, r: 62, g: 19, w: 14, zone: 'burn' },
    { name: 'stumps', len: 112, g: 23, w: 14, zone: 'burn', f: [
      { k: 'roller', at: 16, model: 'log', r: 0.36, speed: 8, period: 5.8, way: 'cross', side: 1 },
      { k: 'table', at: 46, h: 1.9, up: 9, v: 21 },
    ] },
    { turn: -84, r: 42, g: 15, w: 11, zone: 'forest' },
    // 1 the flume, then berms in the trees; the skid trail cuts them off (alt 1)
    { name: 'flume', len: 98, g: 15, w: 9, zone: 'forest', f: [{ k: 'deck', at: 8, len: 72, rise: 0.9, w: 4.8, off: 0, rails: true, ramp: 6 }] },
    { turn: 76, r: 28, g: 12, w: 9.5, zone: 'forest', berm: 1.1 },
    { len: 36, g: 16, w: 9, zone: 'forest', f: [{ k: 'rollers', at: 4, n: 2, gap: 12, h: 0.55 }] },
    { turn: -112, r: 21, g: 10, w: 9, zone: 'forest' },
    { len: 30, g: 15, w: 8.5, zone: 'forest', f: [{ k: 'log', at: 14, r: 0.17, gapSide: 'r' }] },
    { name: 'last berm', turn: 84, r: 22, g: 11, w: 9, zone: 'forest' },
    { name: 'first ford', len: 98, g: 18, w: 10.5, zone: 'ravine', surf: Surf.LOAM, gully: 1, f: [
      { k: 'arch', at: 12, label: 'check' },
      { k: 'kick', at: 40, h: 1.2, up: 6.5 },
      { k: 'creek', at: 55, w: 7, depth: 1.1 },
      { k: 'pickup', at: 84, kind: 'upgrade', off: 2 },
    ] },
    // 2 the haul road
    { turn: -46, r: 48, g: 14, w: 11, zone: 'forest' },
    { name: 'haul road', len: 142, g: 25, w: 15, zone: 'burn', surf: Surf.GRAVEL, rough: 0.2, f: [
      { k: 'smash', at: 14, model: 'crate', n: 4, off: 3 },
      { k: 'table', at: 48, h: 2.4, up: 12, v: 25 },
    ] },
    { turn: 34, r: 96, g: 21, w: 14, zone: 'burn', surf: Surf.GRAVEL, rough: 0.2, f: [{ k: 'roller', at: 26, model: 'log', r: 0.36, speed: 9, period: 6.4, phase: 0.4, way: 'cross', side: -1 }] },
    // 3 off the roof of the loading shed
    { name: 'loading shed', len: 128, g: 23, w: 14, zone: 'burn', f: [
      { k: 'pickup', at: 10, kind: 'energy', off: 4.5 },
      { k: 'deck', at: 34, len: 17, rise: 2.7, w: 6, off: 0, ramp: 13, open: true },
      { k: 'block', at: 45.5, id: 'barrel_wood', off: 3.6, r: 0.38, h: 0.95 },
      { k: 'block', at: 50, id: 'crate_a', off: -3.7, r: 0.45, h: 0.6 },
    ] },
    { turn: 68, r: 40, g: 13, w: 11, zone: 'forest', f: [{ k: 'arch', at: 26, label: 'check' }] },
    // 4 choker setters at work, and a pump line; straight on under the cable goes alt 2
    { name: 'choker', len: 60, g: 14, w: 9, zone: 'oldgrowth', surf: Surf.LOAM, f: [{ k: 'swing', at: 28, period: 3.2, wide: 3 }] },
    { turn: -108, r: 24, g: 11, w: 9, zone: 'oldgrowth', surf: Surf.LOAM },
    { name: 'pump line', len: 80, g: 13, w: 8.5, zone: 'forest', f: [{ k: 'rollers', at: 8, n: 5, gap: 12, h: 0.6 }] },
    { turn: 96, r: 24, g: 11, w: 9, zone: 'forest' },
    { name: 'second ford', len: 96, g: 17, w: 10, zone: 'ravine', surf: Surf.LOAM, gully: 0.9, f: [
      { k: 'kick', at: 28, h: 1.3, up: 7, side: 'c' },
      { k: 'creek', at: 44, w: 8, depth: 1.2 },
      { k: 'deck', at: 33, len: 22, rise: 0.35, w: 1.5, off: -3.9, rails: false, ramp: 3 },
      { k: 'pickup', at: 44, kind: 'points', off: -3.9 },
    ] },
    { turn: -50, r: 42, g: 14, w: 9.5, zone: 'forest' },
    // 5 the spillway, and the gorge below it
    { name: 'spillway', len: 66, g: 38, w: 10, zone: 'ravine', gully: 1.1, f: [{ k: 'pickup', at: 44, kind: 'rush', off: 2 }] },
    { turn: -38, r: 60, g: 14, w: 9.5, zone: 'cliff', surf: Surf.ROCK, edge: { l: -18, r: 8 }, rough: 0.3, f: [{ k: 'arch', at: 24, label: 'check' }] },
    { name: 'gorge', len: 88, g: 11, w: 7.6, zone: 'cliff', surf: Surf.ROCK, edge: { l: -32, r: 13 }, rough: 0.35, f: [{ k: 'deck', at: 10, len: 60, rise: 0.6, w: 4.6, off: 0.6, rails: true, ramp: 5 }] },
    { turn: 30, r: 78, g: 12, w: 8.5, zone: 'cliff', surf: Surf.GRAVEL, edge: { l: -24, r: 9 }, rough: 0.3 },
    { name: 'weir', len: 68, g: 17, w: 10, zone: 'cliff', edge: { l: -6, r: 3 }, f: [{ k: 'drop', at: 22, h: 3, run: 12 }] },
    // 6 the mill yard: nobody has cleared up here for a while
    { turn: 52, r: 50, g: 15, w: 12, zone: 'forest' },
    { name: 'mill yard', len: 116, g: 13, w: 15, zone: 'meadow', f: [
      { k: 'smash', at: 16, model: 'crate', n: 4, off: 2.8 },
      { k: 'roller', at: 36, model: 'log', r: 0.36, speed: 8.5, period: 4.6, way: 'cross', side: 1 },
      { k: 'smash', at: 56, model: 'barrel', n: 4, off: -3 },
      { k: 'roller', at: 82, model: 'log', r: 0.36, speed: 8.5, period: 5.4, phase: 0.5, way: 'cross', side: -1 },
      { k: 'block', at: 10, id: 'generator', off: 8.6, r: 0.55, h: 1.2 }, { k: 'block', at: 26, id: 'barrel_wood', off: -8.6, r: 0.38, h: 0.95 }, { k: 'block', at: 64, id: 'picnic_table', off: 8.8, r: 0.8, h: 0.9, len: 1.8 },
      { k: 'pickup', at: 68, kind: 'mount', off: 3 },
    ] },
    { turn: -58, r: 52, g: 17, w: 12, zone: 'forest', f: [{ k: 'arch', at: 30, label: 'check' }] },
    // 7 the last shift
    { name: 'last shift', len: 108, g: 33, w: 17, zone: 'arena', f: [{ k: 'pickup', at: 14, kind: 'energy', off: 5 }, { k: 'table', at: 22, h: 2.2, up: 11, v: 24 }] },
    { len: 126, g: 24, w: 18, zone: 'arena', f: [{ k: 'table', at: 16, h: 2.8, up: 13, v: 26 }] },
    { name: 'arena', len: 92, g: 10, w: 18, zone: 'arena', f: [{ k: 'arch', at: 60, label: 'finish' }] },
    { len: 95, g: 1, w: 22, zone: 'arena' },
  ],
  alts: [
    {
      name: 'skid trail', from: 'flume+90', to: 'first ford+22', w: 6, zone: 'forest', surf: Surf.DIRT, rough: 0.45, gully: 0.7, appeal: 0.42,
      pts: [{ t: 0.35, off: -5 }, { t: 0.7, off: 2 }],
      f: [{ k: 'drop', at: 26, h: 2, run: 8 }, { k: 'roots', at: 44, len: 20, n: 12 }, { k: 'drop', at: 74, h: 1.8, run: 8 }, { k: 'pickup', at: 60, kind: 'points', off: 0 }],
    },
    {
      name: 'under the cable', from: 'choker-9', to: 'second ford+83', w: 7, zone: 'oldgrowth', surf: Surf.LOAM, rough: 0.3, gully: 1, appeal: 0.4,
      pts: [{ t: 0.35, off: -1 }, { t: 0.7, off: 1 }],
      f: [{ k: 'drop', at: 24, h: 3, run: 10 }, { k: 'pickup', at: 42, kind: 'rush', off: 0 }],
    },
  ],
  places: [
    // the landing with its spar tree, the saw shed before the flume, stacks along the haul road, and the mill itself at the end of its yard
    { k: 'logs', at: 'clearcut+72', side: -1, room: 5, turn: 60 },
    { k: 'spar', at: 'clearcut+112', side: -1, room: 6, turn: 45 },
    { k: 'shed', at: 'flume-38', side: 1, room: 15, turn: 60 },
    { k: 'timber', at: 'haul road+48', side: 1, room: 4, turn: 30 },
    { k: 'logs', at: 'haul road+158', side: -1, room: 8, turn: 60 },
    { k: 'cabin', at: 'loading shed+138', side: -1, room: 6, turn: 60 },
    { k: 'timber', at: 'mill yard+64', side: 1, room: 4, turn: 25 },
    { k: 'logs', at: 'mill yard+68', side: -1, room: 4.5, turn: 40 },
    { k: 'mill', at: 'mill yard+138', side: 1, room: 5, turn: 55, sign: 'MILLRACE LUMBER' },
  ],
  crowds: [
    { at: 'stumps+62', len: 20, side: 1, n: 26 },
    { at: 'haul road+66', len: 26, side: -1, n: 38, stand: true },
    { at: 'loading shed+54', len: 20, side: 1, n: 28 },
    { at: 'weir+26', len: 18, side: -1, n: 24, room: 4 },
  ],
};
