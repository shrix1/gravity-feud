import type { TrackDef } from '../trackdef.ts';
import { Surf } from '../types.ts';

/**
 * Blackpine: summit meadow, flow trail, rock garden split, logging-road gap, old growth, creek, switchbacks with a cut-through,
 * burnt ridge at full speed, cliff traverse, and a last open slope of big jumps into the arena.
 * Turns: + left, - right. Grades are percent downhill.
 */
export const blackpine: TrackDef = {
  id: 'blackpine',
  name: 'Blackpine',
  place: 'North-west old growth',
  blurb: 'Summit meadow to valley floor through wet black forest. Roots, a road gap, and one very long cliff.',
  seed: 4207,
  biome: 'evergreen',
  baseHeight: 60,
  spurHalf: 70,
  spurFall: 0.22,
  wild: 1,
  sun: { azimuth: 38, elevation: 34 },
  segs: [
    // 0 start platform and summit meadow
    { name: 'gate', len: 26, g: 5, w: 15, zone: 'meadow', f: [{ k: 'arch', at: 15, label: 'start' }] },
    { name: 'plunge', len: 60, g: 34, w: 16, zone: 'meadow' },
    { name: 'first air', len: 100, g: 21, w: 15, zone: 'meadow', f: [{ k: 'rollers', at: 4, n: 2, gap: 14, h: 0.6 }, { k: 'table', at: 46, h: 1.7, up: 9, v: 18.5 }] },
    { name: 'sweep', turn: 42, r: 66, g: 17, w: 14, zone: 'meadow', f: [{ k: 'pickup', at: 20, kind: 'energy', off: 4 }] },
    { turn: -72, r: 52, g: 15, w: 12, zone: 'meadow' },
    // 1 into the trees: berms and tables
    { name: 'treeline', len: 64, g: 18, w: 9, zone: 'forest', f: [{ k: 'table', at: 12, h: 1.35, up: 7, v: 16.5 }] },
    { name: 'berms', turn: 88, r: 23, g: 11, w: 9, zone: 'forest' },
    { len: 16, g: 14, w: 8.5, zone: 'forest', f: [{ k: 'rollers', at: 2, n: 1, gap: 11, h: 0.5 }] },
    { turn: -104, r: 20, g: 10, w: 9, zone: 'forest' },
    { len: 20, g: 15, w: 8.5, zone: 'forest', f: [{ k: 'roots', at: 2, len: 16, n: 11 }] },
    { turn: 80, r: 21, g: 10, w: 9, zone: 'forest' },
    { name: 'doubles', len: 122, g: 19, w: 9, zone: 'forest', f: [{ k: 'gap', at: 20, h: 1.55, up: 7.5, v: 17.5, depth: 0.7 }, { k: 'pickup', at: 92, kind: 'upgrade', off: -2.4 }] },
    // 2 the split: main line sweeps wide, the rock garden goes straight down (alt 1)
    { name: 'split', turn: -64, r: 40, g: 12, w: 9.5, zone: 'forest' },
    { len: 66, g: 13, w: 9, zone: 'forest', f: [{ k: 'table', at: 16, h: 1.2, up: 6.5, v: 15.5 }] },
    { turn: 84, r: 34, g: 13, w: 9, zone: 'forest' },
    { name: 'rejoin', len: 46, g: 15, w: 9.5, zone: 'forest', f: [{ k: 'arch', at: 32, label: 'check' }] },
    { turn: -74, r: 40, g: 12, w: 9, zone: 'forest' },
    // 3 logging road gap, then the steepest dirt on the hill
    { name: 'road gap', len: 74, g: 13, w: 10, zone: 'forest', f: [{ k: 'kick', at: 30, h: 1.7, up: 8 }, { k: 'drop', at: 40, h: 3.6, run: 13 }, { k: 'prop', at: 50, id: 'road', off: 0 }, { k: 'block', at: 47, id: 'barrier_concrete', off: 8.2, yaw: 1.5, r: 0.4, h: 0.9, len: 1.9 }, { k: 'block', at: 54, id: 'barrier_concrete', off: -8.4, yaw: 1.5, r: 0.4, h: 0.9, len: 1.9 }] },
    { name: 'elevator', len: 62, g: 38, w: 10, zone: 'forest', gully: 0.9, f: [{ k: 'pickup', at: 40, kind: 'energy', off: -2 }] },
    // 4 old growth: narrow, dark, rooty
    { name: 'old growth', turn: 52, r: 34, g: 10, w: 7.5, zone: 'oldgrowth', surf: Surf.LOAM, rough: 0.35, f: [{ k: 'roots', at: 6, len: 22, n: 13 }] },
    { len: 32, g: 13, w: 6.8, zone: 'oldgrowth', surf: Surf.LOAM, rough: 0.35, f: [{ k: 'log', at: 14, r: 0.17, gapSide: 'l' }] },
    { turn: -76, r: 27, g: 11, w: 7, zone: 'oldgrowth', surf: Surf.LOAM, rough: 0.35, f: [{ k: 'roots', at: 6, len: 24, n: 12 }] },
    { len: 46, g: 17, w: 6.8, zone: 'oldgrowth', surf: Surf.LOAM, rough: 0.3, f: [{ k: 'drop', at: 16, h: 1.4, run: 7 }, { k: 'pickup', at: 40, kind: 'mount', off: 1.6 }] },
    { turn: 72, r: 29, g: 12, w: 7, zone: 'oldgrowth', surf: Surf.LOAM, rough: 0.35 },
    { len: 40, g: 16, w: 7, zone: 'oldgrowth', surf: Surf.LOAM, rough: 0.35, f: [{ k: 'roots', at: 4, len: 28, n: 16 }, { k: 'swing', at: 22, period: 3.3, wide: 2.8 }] },
    { turn: -52, r: 34, g: 12, w: 7.5, zone: 'oldgrowth', surf: Surf.LOAM },
    // 5 down to the creek: jump it, bridge it or splash through
    { name: 'creek', len: 104, g: 17, w: 10, zone: 'ravine', surf: Surf.LOAM, gully: 1.1, f: [
      { k: 'kick', at: 42, h: 1.2, up: 6.5, side: 'c' },
      { k: 'creek', at: 57, w: 7, depth: 1.15 },
      { k: 'deck', at: 46, len: 22, rise: 0.35, w: 1.5, off: 3.9, rails: false, ramp: 3 },
      { k: 'pickup', at: 57, kind: 'points', off: 3.9 },
    ] },
    { name: 'flat out', len: 40, g: 0, w: 9.5, zone: 'ravine', f: [{ k: 'arch', at: 18, label: 'check' }, { k: 'smash', at: 8, model: 'crate', n: 3, off: -2.4 }, { k: 'block', at: 12, id: 'picnic_table', off: -7.2, r: 0.8, h: 0.9, len: 1.8 }, { k: 'block', at: 14, id: 'barrel_wood', off: 6.6, r: 0.38, h: 0.95 }] },
    // 6 switchbacks; the brave drop straight down the bank (alt 2)
    { name: 'switchbacks', turn: -62, r: 22, g: 8, w: 8.5, zone: 'forest' },
    { len: 66, g: 12, w: 8, zone: 'forest', f: [{ k: 'table', at: 14, h: 1.1, up: 6, v: 14.5 }] },
    { name: 'hairpin 1', turn: 168, r: 13.5, g: 9, w: 8.5, zone: 'forest', berm: 1.15 },
    { name: 'traverse', len: 74, g: 13, w: 8.5, zone: 'forest', f: [{ k: 'rollers', at: 38, n: 3, gap: 10, h: 0.5 }] },
    { name: 'hairpin 2', turn: -166, r: 13.5, g: 9, w: 8.5, zone: 'forest', berm: 1.15 },
    { len: 60, g: 14, w: 8, zone: 'forest', f: [{ k: 'table', at: 12, h: 1.1, up: 6, v: 14.5 }] },
    { turn: 80, r: 22, g: 12, w: 9, zone: 'forest' },
    // 7 the burn: wide open and very fast
    { name: 'the burn', len: 96, g: 31, w: 14, zone: 'burn', f: [{ k: 'rollers', at: 24, n: 3, gap: 17, h: 0.6 }] },
    { turn: 16, r: 150, g: 27, w: 15, zone: 'burn', berm: 0.3, f: [{ k: 'roller', at: 14, model: 'log', r: 0.36, speed: 8, period: 6.2, way: 'cross', side: -1 }] },
    { name: 'big gap', len: 156, g: 23, w: 15, zone: 'burn', f: [
      { k: 'pickup', at: 12, kind: 'rush', off: -4 },
      { k: 'gap', at: 40, h: 2.2, up: 12, v: 25, depth: 1.8, side: 'c' },
    ] },
    { name: 'brake now', turn: -40, r: 76, g: 14, w: 13, zone: 'burn', f: [{ k: 'arch', at: 30, label: 'check' }] },
    // 8 cliff traverse: wall on the right, a lot of air on the left; alt 3 dives under it
    { name: 'the shelf', len: 50, g: 10, w: 9, zone: 'cliff', surf: Surf.GRAVEL, edge: { l: -24, r: 11 }, rough: 0.35 },
    { turn: 34, r: 80, g: 9, w: 7.8, zone: 'cliff', surf: Surf.GRAVEL, edge: { l: -34, r: 13 }, rough: 0.4, f: [{ k: 'rocks', at: 8, len: 34, n: 26, size: 0.42 }] },
    { name: 'boards', len: 54, g: 10, w: 7.2, zone: 'cliff', surf: Surf.ROCK, edge: { l: -34, r: 13 }, rough: 0.45, f: [{ k: 'deck', at: 12, len: 32, rise: 0.25, w: 4.8, off: 0.9, rails: true, ramp: 4 }] },
    { turn: -40, r: 64, g: 12, w: 8, zone: 'cliff', surf: Surf.GRAVEL, edge: { l: -28, r: 9 }, rough: 0.4, f: [{ k: 'pickup', at: 22, kind: 'energy', off: 2.6 }] },
    { name: 'ledges', len: 92, g: 17, w: 9.5, zone: 'cliff', surf: Surf.ROCK, edge: { l: -9, r: 4 }, rough: 0.4, f: [{ k: 'drop', at: 18, h: 2.4, run: 10 }, { k: 'drop', at: 52, h: 3.2, run: 13 }] },
    // 9 fast forest
    { name: 'greased', turn: 70, r: 46, g: 17, w: 10.5, zone: 'forest' },
    { len: 46, g: 20, w: 10, zone: 'forest', f: [{ k: 'table', at: 6, h: 1.4, up: 7.5, v: 18 }] },
    { turn: -72, r: 44, g: 17, w: 10, zone: 'forest' },
    { len: 40, g: 20, w: 10, zone: 'forest', f: [{ k: 'rollers', at: 4, n: 2, gap: 15, h: 0.6 }] },
    { turn: 50, r: 52, g: 18, w: 11, zone: 'forest', f: [{ k: 'arch', at: 30, label: 'check' }] },
    // 10 the last slope: three big ones in front of the crowd
    { name: 'last call', len: 100, g: 32, w: 17, zone: 'arena', f: [{ k: 'pickup', at: 14, kind: 'energy', off: 5 }, { k: 'table', at: 42, h: 2.1, up: 11, v: 23 }] },
    { len: 116, g: 25, w: 18, zone: 'arena', f: [{ k: 'table', at: 14, h: 2.6, up: 12, v: 25 }] },
    { name: 'the big one', len: 120, g: 22, w: 18, zone: 'arena', f: [{ k: 'table', at: 12, h: 3, up: 13, v: 26 }] },
    { name: 'arena', len: 74, g: 8, w: 18, zone: 'arena', f: [{ k: 'arch', at: 46, label: 'finish' }] },
    { len: 95, g: 1, w: 22, zone: 'arena' },
  ],
  alts: [
    {
      name: 'the firebreak', from: 'sweep+99', to: 'doubles-1', w: 7, zone: 'forest', surf: Surf.DIRT, rough: 0.25, gully: 0.6, appeal: 0.4,
      pts: [{ t: 0.35, off: 2 }, { t: 0.7, off: -1 }],
      f: [{ k: 'drop', at: 34, h: 2, run: 12 }, { k: 'pickup', at: 74, kind: 'rush', off: 0 }],
    },
    {
      name: 'rock garden', from: 'split-8', to: 'rejoin+57', w: 7, zone: 'ravine', surf: Surf.ROCK, rough: 0.4, appeal: 0.45,
      pts: [{ t: 0.3, off: 2.5 }, { t: 0.55, off: -1 }, { t: 0.78, off: 1 }],
      f: [{ k: 'drop', at: 34, h: 1.8, run: 9 }, { k: 'rocks', at: 50, len: 34, n: 30, size: 0.4 }, { k: 'pickup', at: 70, kind: 'upgrade', off: 0 }, { k: 'drop', at: 100, h: 2.2, run: 11 }, { k: 'pickup', at: 140, kind: 'rush', off: 0 }],
    },
    {
      name: 'between the giants', from: 'old growth+21', to: 'creek-34', w: 6.5, zone: 'oldgrowth', surf: Surf.LOAM, rough: 0.28, appeal: 0.4,
      pts: [{ t: 0.12, off: 1.5 }, { t: 0.34, off: 3.5 }, { t: 0.62, off: 3 }, { t: 0.86, off: 1 }],
      f: [{ k: 'drop', at: 34, h: 2.4, run: 11 }, { k: 'pickup', at: 72, kind: 'rush', off: 0 }, { k: 'drop', at: 104, h: 2, run: 11 }, { k: 'roots', at: 126, len: 18, n: 9 }],
    },
    {
      name: 'the back door', from: 'greased+19', to: 'last call+16', w: 7, zone: 'forest', surf: Surf.DIRT, rough: 0.22, appeal: 0.38,
      pts: [{ t: 0.35, off: 1 }, { t: 0.7, off: -1 }],
      f: [{ k: 'drop', at: 34, h: 2, run: 12 }, { k: 'pickup', at: 70, kind: 'rush', off: 0 }, { k: 'pickup', at: 126, kind: 'rush', off: 0 }],
    },
  ],
  places: [
    // a hut on the outside of the first bend, a saw shed after the first tables, logs beside the forest road, a cabin at the hairpins, the fire tower over the burn
    { k: 'cabin', at: 'sweep+32', side: -1, room: 6, turn: 55 },
    { k: 'shed', at: 'rejoin-32', side: -1, room: 7, turn: 50 },
    { k: 'logs', at: 'road gap+30', side: -1, room: 5, turn: 60 },
    { k: 'cabin', at: 'hairpin 1+10', side: -1, room: 6, turn: 60 },
    { k: 'lookout', at: 'brake now+12', side: 1, room: 8, turn: 40 },
    { k: 'logs', at: 'greased+20', side: -1, room: 6, turn: 60 },
  ],
  crowds: [
    { at: 'road gap+46', len: 20, side: 1, n: 26 },
    { at: 'big gap+58', len: 26, side: -1, n: 38, stand: true },
    { at: 'ledges+54', len: 18, side: -1, n: 24, room: 4 },
  ],
};
