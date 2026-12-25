import type { TrackDef } from '../trackdef.ts';
import { Surf } from '../types.ts';

/**
 * Whiteout: a glacier straight down, a crevasse, an ice fall, a bob run built of snow, moraine, a balcony in the wind, a barn
 * roof and larches. Turns: + left, - right. Grades are percent downhill.
 */
export const whiteout: TrackDef = {
  id: 'whiteout',
  name: 'Whiteout',
  place: 'Glacier to valley',
  blurb: 'Eight riders, one glacier, no brakes worth mentioning. The crevasse is wider than it looks.',
  seed: 3301,
  biome: 'highline',
  baseHeight: 90,
  spurHalf: 55,
  spurFall: 0.3,
  wild: 0.9,
  sun: { azimuth: 52, elevation: 32 },
  segs: [
    // 0 the glacier: nothing to steer round, everything to hold on to
    { name: 'gate', len: 26, g: 6, w: 16, zone: 'ridge', surf: Surf.SNOW, f: [{ k: 'arch', at: 15, label: 'start' }] },
    { name: 'headwall', len: 124, g: 39, w: 18, zone: 'ridge', surf: Surf.SNOW, f: [{ k: 'rollers', at: 72, n: 2, gap: 18, h: 0.7 }] },
    { turn: -26, r: 130, g: 27, w: 18, zone: 'ridge', surf: Surf.SNOW, berm: 0.4, f: [{ k: 'pickup', at: 30, kind: 'energy', off: 5 }] },
    { name: 'glacier', len: 170, g: 25, w: 18, zone: 'ridge', surf: Surf.SNOW, f: [
      { k: 'gap', at: 36, h: 2.4, up: 12, v: 27, depth: 5 },
      { k: 'chasm', at: 63, w: 12, depth: 13 },
      { k: 'deck', at: 40, len: 58, rise: 0.6, w: 2.4, off: 6.8, rails: true, ramp: 7 },
      { k: 'pickup', at: 66, kind: 'points', off: 6.8 },
    ] },
    { turn: 30, r: 120, g: 23, w: 17, zone: 'ridge', surf: Surf.SNOW, berm: 0.5, f: [{ k: 'arch', at: 30, label: 'check' }] },
    { name: 'ice fall', len: 118, g: 26, w: 16, zone: 'ridge', surf: Surf.SNOW, f: [{ k: 'drop', at: 18, h: 3, run: 14 }, { k: 'drop', at: 64, h: 4, run: 18 }] },
    { turn: -58, r: 62, g: 17, w: 13, zone: 'ridge', surf: Surf.SNOW },
    // 1 the bob run: high walls of snow, no reason to brake. The crack beside it goes straight (alt 1)
    { name: 'bob run', len: 38, g: 20, w: 9.5, zone: 'ridge', surf: Surf.SNOW, gully: 1.2, f: [{ k: 'pickup', at: 20, kind: 'upgrade', off: 0 }] },
    { turn: 84, r: 30, g: 15, w: 9.5, zone: 'ridge', surf: Surf.SNOW, berm: 1.35, gully: 0.9 },
    { len: 28, g: 18, w: 9, zone: 'ridge', surf: Surf.SNOW, gully: 1.2 },
    { turn: -112, r: 26, g: 13, w: 9.5, zone: 'ridge', surf: Surf.SNOW, berm: 1.35, gully: 0.9 },
    { len: 32, g: 18, w: 9, zone: 'ridge', surf: Surf.SNOW, gully: 1.1 },
    { turn: 98, r: 27, g: 14, w: 9.5, zone: 'ridge', surf: Surf.SNOW, berm: 1.35, gully: 0.9 },
    { name: 'bob out', len: 72, g: 20, w: 11, zone: 'ridge', surf: Surf.SNOW, f: [{ k: 'arch', at: 10, label: 'check' }, { k: 'table', at: 20, h: 1.6, up: 8, v: 20 }] },
    // 2 the moraine: what the glacier has left behind, and is still leaving
    { name: 'moraine', turn: -44, r: 60, g: 17, w: 13, zone: 'scree', surf: Surf.GRAVEL, rough: 0.35 },
    { len: 98, g: 24, w: 14, zone: 'scree', surf: Surf.GRAVEL, rough: 0.35, f: [
      { k: 'roller', at: 22, model: 'boulder', r: 0.8, speed: 10, period: 5.8, way: 'cross', side: 1 },
      { k: 'roller', at: 62, model: 'boulder', r: 0.95, speed: 9.5, period: 6.6, phase: 0.45, way: 'cross', side: -1 },
    ] },
    { turn: 50, r: 56, g: 16, w: 11, zone: 'scree', surf: Surf.GRAVEL, rough: 0.3 },
    // 3 the balcony
    { name: 'balcony', len: 72, g: 11, w: 7.8, zone: 'cliff', surf: Surf.ROCK, edge: { l: -34, r: 12 }, rough: 0.35, f: [{ k: 'gust', at: 8, len: 52, force: 4.8, period: 4.2, side: 1 }, { k: 'pickup', at: 60, kind: 'mount', off: 1.4 }] },
    { turn: -32, r: 70, g: 13, w: 9, zone: 'cliff', surf: Surf.GRAVEL, edge: { l: -26, r: 9 }, rough: 0.3, f: [{ k: 'arch', at: 26, label: 'check' }] },
    { len: 70, g: 21, w: 11, zone: 'meadow', f: [{ k: 'drop', at: 20, h: 2.8, run: 12 }] },
    // 4 pastures and a barn
    { turn: 72, r: 38, g: 13, w: 11, zone: 'meadow' },
    { len: 60, g: 17, w: 10.5, zone: 'meadow', f: [{ k: 'gap', at: 10, h: 1.5, up: 7.5, v: 18, depth: 0.8 }] },
    { turn: -96, r: 30, g: 12, w: 11, zone: 'meadow' },
    { name: 'the barn', len: 130, g: 23, w: 14, zone: 'meadow', f: [
      { k: 'pickup', at: 10, kind: 'energy', off: -4.5 },
      { k: 'deck', at: 34, len: 17, rise: 2.7, w: 6, off: 0, ramp: 13, open: true },
      { k: 'block', at: 46, id: 'crate_a', off: 3.8, r: 0.45, h: 0.6 }, { k: 'block', at: 50, id: 'barrel_wood', off: -3.7, r: 0.38, h: 0.95 },
      { k: 'smash', at: 112, model: 'crate', n: 3, off: 2.6 },
    ] },
    // 5 larches; the ditch cuts the corner (alt 2)
    { name: 'larches', turn: 58, r: 42, g: 14, w: 9.5, zone: 'forest', surf: Surf.LOAM, f: [{ k: 'arch', at: 22, label: 'check' }] },
    { len: 50, g: 14, w: 8.5, zone: 'forest', surf: Surf.LOAM, f: [{ k: 'swing', at: 26, period: 3.4, wide: 3 }] },
    { turn: -104, r: 24, g: 11, w: 9, zone: 'forest', surf: Surf.LOAM },
    { len: 52, g: 15, w: 8.5, zone: 'forest', surf: Surf.LOAM, f: [{ k: 'roots', at: 6, len: 30, n: 16 }] },
    { name: 'last larch', turn: 100, r: 25, g: 12, w: 10, zone: 'forest', surf: Surf.LOAM },
    // 6 the last pasture
    { name: 'home stretch', len: 124, g: 32, w: 17, zone: 'arena', f: [{ k: 'arch', at: 8, label: 'check' }, { k: 'pickup', at: 22, kind: 'energy', off: -5 }, { k: 'table', at: 30, h: 2.4, up: 12, v: 26 }] },
    { len: 136, g: 26, w: 18, zone: 'arena', f: [{ k: 'table', at: 18, h: 3, up: 13, v: 28 }] },
    { name: 'arena', len: 94, g: 10, w: 18, zone: 'arena', f: [{ k: 'arch', at: 60, label: 'finish' }] },
    { len: 95, g: 1, w: 22, zone: 'arena' },
  ],
  alts: [
    {
      name: 'the crack', from: 'bob run+30', to: 'moraine-4', w: 7.5, zone: 'ridge', surf: Surf.SNOW, rough: 0.25, gully: 1, appeal: 0.4,
      pts: [{ t: 0.3, off: -4 }, { t: 0.68, off: 3 }],
      f: [{ k: 'drop', at: 30, h: 2.2, run: 11 }, { k: 'pickup', at: 76, kind: 'rush', off: 0 }],
    },
    {
      name: 'the ditch', from: 'larches+30', to: 'home stretch+39', w: 7, zone: 'forest', surf: Surf.LOAM, rough: 0.28, gully: 1, appeal: 0.4,
      pts: [{ t: 0.35, off: 1.2 }, { t: 0.7, off: -0.8 }],
      f: [{ k: 'drop', at: 24, h: 2.6, run: 10 }, { k: 'pickup', at: 42, kind: 'rush', off: 0 }],
    },
  ],
  places: [
    // instruments at the head of the glacier, a camp behind the crevasse, a refuge under the ice fall, fences in the moraine, hut, hay and village
    { k: 'station', at: 'headwall+140', side: 1, room: 5, turn: 40 },
    { k: 'camp', at: 'glacier+198', side: -1, room: 5, turn: 45 },
    { k: 'cabin', at: 'ice fall+122', side: 1, room: 5, turn: 60 },
    { k: 'barrier', at: 'balcony-40', side: -1, room: 5, turn: 35 },
    { k: 'hut', at: 'balcony+196', side: -1, room: 7, turn: 50 },
    { k: 'hay', at: 'the barn-82', side: 1, room: 4.5 },
    { k: 'hay', at: 'the barn+116', side: 1, room: 6, turn: 20 },
    { k: 'chalet', at: 'larches+26', side: -1, room: 7, turn: 50 },
    { k: 'chalet', at: 'arena+150', side: 1, room: 9, turn: 35 },
    { k: 'chalet', at: 'arena+144', side: -1, room: 10, turn: 30 },
    { k: 'chapel', at: 'arena+184', side: 1, room: 7, turn: 55 },
    { k: 'chalet', at: 'arena+186', side: -1, room: 6, turn: 60 },
  ],
  crowds: [
    { at: 'glacier+84', len: 24, side: -1, n: 38, stand: true },
    { at: 'ice fall+74', len: 20, side: 1, n: 26 },
    { at: 'the barn+54', len: 22, side: 1, n: 30 },
  ],
};
