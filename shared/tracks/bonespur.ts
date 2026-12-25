import type { TrackDef } from '../trackdef.ts';
import { Surf } from '../types.ts';

/**
 * Bonespur: free-ride country. Off the rim, along a spine with nothing on either side, giant bowls, a crack in the rock, two
 * chasms in a row and a ledge above the last wall. Turns: + left, - right. Grades are percent downhill.
 */
export const bonespur: TrackDef = {
  id: 'bonespur',
  name: 'Bonespur',
  place: 'Red rock spines',
  blurb: 'Ridges as wide as your bars and drops as high as your house. Looking down does not help.',
  seed: 5813,
  biome: 'canyon',
  baseHeight: 80,
  spurHalf: 52,
  spurFall: 0.34,
  wild: 1.2,
  sun: { azimuth: -42, elevation: 38 },
  segs: [
    // 0 the rim
    { name: 'gate', len: 26, g: 5, w: 15, zone: 'canyon', surf: Surf.SAND, f: [{ k: 'arch', at: 15, label: 'start' }] },
    { name: 'rim', len: 64, g: 24, w: 15, zone: 'canyon', surf: Surf.ROCK, f: [{ k: 'rollers', at: 20, n: 2, gap: 15, h: 0.6 }] },
    { name: 'first plunge', len: 98, g: 35, w: 13, zone: 'canyon', f: [{ k: 'drop', at: 18, h: 5, run: 20 }, { k: 'pickup', at: 76, kind: 'energy', off: 3 }] },
    { turn: -48, r: 60, g: 17, w: 12, zone: 'canyon' },
    // 1 the spine: wind from one side, then from the other
    { name: 'the spine', len: 70, g: 14, w: 7.8, zone: 'cliff', surf: Surf.ROCK, edge: { l: -36, r: -36 }, rough: 0.3, f: [{ k: 'gust', at: 8, len: 54, force: 5.2, period: 4.6, side: 1 }] },
    { turn: 22, r: 100, g: 13, w: 7.4, zone: 'cliff', surf: Surf.ROCK, edge: { l: -42, r: -42 }, rough: 0.35, f: [{ k: 'pickup', at: 18, kind: 'upgrade', off: 1.2 }] },
    { len: 52, g: 16, w: 7.6, zone: 'cliff', surf: Surf.ROCK, edge: { l: -42, r: -38 }, rough: 0.3, f: [{ k: 'gust', at: 4, len: 42, force: 5.6, period: 3.9, phase: 0.4, side: -1 }] },
    { name: 'off the end', len: 112, g: 28, w: 12, zone: 'cliff', f: [{ k: 'arch', at: 8, label: 'check' }, { k: 'drop', at: 32, h: 5, run: 21 }] },
    // 2 the bowls: hold it flat and trust the wall. The fall line goes straight through (alt 1)
    { name: 'first bowl', turn: 96, r: 40, g: 13, w: 13, zone: 'canyon', surf: Surf.SAND, berm: 1.25 },
    { name: 'between', len: 60, g: 18, w: 12, zone: 'canyon', f: [{ k: 'table', at: 8, h: 1.6, up: 8, v: 19 }] },
    { name: 'second bowl', turn: -128, r: 34, g: 12, w: 12, zone: 'canyon', surf: Surf.SAND, berm: 1.25 },
    { len: 64, g: 19, w: 11, zone: 'canyon', f: [{ k: 'gap', at: 10, h: 1.7, up: 8, v: 19.5, depth: 1 }] },
    { turn: 84, r: 36, g: 14, w: 11, zone: 'canyon', f: [{ k: 'arch', at: 30, label: 'check' }] },
    // 3 stones on the move
    { name: 'hoodoos', len: 112, g: 20, w: 15, zone: 'scree', surf: Surf.GRAVEL, rough: 0.3, f: [
      { k: 'roller', at: 26, model: 'boulder', r: 0.9, speed: 9.5, period: 6.2, way: 'cross', side: -1 },
      { k: 'rocks', at: 44, len: 34, n: 26, size: 0.42 },
      { k: 'roller', at: 88, model: 'boulder', r: 0.8, speed: 10, period: 5.4, phase: 0.5, way: 'cross', side: 1 },
    ] },
    { turn: -40, r: 66, g: 16, w: 10, zone: 'canyon' },
    // 4 the crack
    { name: 'the crack', len: 44, g: 18, w: 6.8, zone: 'ravine', surf: Surf.SAND, edge: { l: 15, r: 15 }, gully: 0.7, rough: 0.25 },
    { turn: -52, r: 34, g: 15, w: 6.5, zone: 'ravine', surf: Surf.SAND, edge: { l: 18, r: 18 }, gully: 0.8, rough: 0.25 },
    { len: 32, g: 20, w: 6.3, zone: 'ravine', surf: Surf.ROCK, edge: { l: 18, r: 18 }, gully: 0.6, rough: 0.3, f: [{ k: 'drop', at: 10, h: 1.6, run: 8 }] },
    { turn: 60, r: 33, g: 15, w: 6.6, zone: 'ravine', surf: Surf.SAND, edge: { l: 16, r: 16 }, gully: 0.8, rough: 0.25 },
    { len: 42, g: 21, w: 9, zone: 'ravine', edge: { l: 8, r: 8 }, gully: 0.4, f: [{ k: 'pickup', at: 20, kind: 'mount', off: 0 }] },
    // 5 two holes in the mountain
    { name: 'run-in', len: 72, g: 28, w: 13, zone: 'cliff', f: [{ k: 'arch', at: 14, label: 'check' }] },
    { name: 'first gap', len: 152, g: 21, w: 14, zone: 'cliff', surf: Surf.ROCK, f: [
      { k: 'gap', at: 20, h: 2.6, up: 12.5, v: 26.5, depth: 7 },
      { k: 'chasm', at: 49, w: 14, depth: 12 },
      { k: 'deck', at: 24, len: 64, rise: 0.6, w: 2.3, off: -5.4, rails: true, ramp: 7 },
      { k: 'pickup', at: 52, kind: 'points', off: -5.4 },
    ] },
    { turn: 44, r: 74, g: 17, w: 13, zone: 'canyon' },
    { name: 'second gap', len: 156, g: 22, w: 14, zone: 'cliff', surf: Surf.ROCK, f: [
      { k: 'gap', at: 26, h: 2.5, up: 12, v: 26, depth: 7 },
      { k: 'chasm', at: 54, w: 13, depth: 12 },
      { k: 'deck', at: 30, len: 62, rise: 0.6, w: 2.3, off: 5.4, rails: true, ramp: 7 },
      { k: 'pickup', at: 116, kind: 'energy', off: -3 },
    ] },
    { turn: -60, r: 52, g: 14, w: 12, zone: 'canyon', f: [{ k: 'arch', at: 30, label: 'check' }] },
    // 6 rockfall, then the ledge; the ramp below it is quicker if you land it (alt 2)
    { name: 'rockfall', len: 98, g: 24, w: 14, zone: 'scree', surf: Surf.GRAVEL, rough: 0.3, f: [
      { k: 'roller', at: 22, model: 'boulder', r: 1, speed: 10.5, period: 6.8, way: 'cross', side: 1 },
      { k: 'roller', at: 60, model: 'boulder', r: 0.8, speed: 10, period: 5.2, phase: 0.35, way: 'cross', side: -1 },
    ] },
    { turn: 36, r: 80, g: 14, w: 9.5, zone: 'cliff', surf: Surf.ROCK, edge: { l: 6, r: -14 }, rough: 0.3 },
    { name: 'ledge', len: 74, g: 11, w: 7.8, zone: 'cliff', surf: Surf.ROCK, edge: { l: 14, r: -36 }, rough: 0.35, f: [{ k: 'deck', at: 8, len: 54, rise: 0.6, w: 4.6, off: -0.6, rails: false, ramp: 5 }] },
    { turn: 34, r: 66, g: 13, w: 9, zone: 'cliff', surf: Surf.GRAVEL, edge: { l: 8, r: -20 }, rough: 0.3 },
    { len: 66, g: 21, w: 11, zone: 'canyon', f: [{ k: 'drop', at: 20, h: 2.8, run: 12 }] },
    { name: 'last corner', turn: -50, r: 56, g: 17, w: 12, zone: 'canyon', f: [{ k: 'arch', at: 28, label: 'check' }, { k: 'smash', at: 14, model: 'barrel', n: 3, off: 3 }] },
    // 7 the biggest of all
    { name: 'last rib', len: 110, g: 35, w: 17, zone: 'arena', f: [{ k: 'pickup', at: 14, kind: 'energy', off: 5 }, { k: 'table', at: 22, h: 2, up: 11.5, v: 25.5 }] },
    { len: 132, g: 26, w: 18, zone: 'arena', f: [{ k: 'table', at: 18, h: 3, up: 13, v: 28 }] },
    { name: 'arena', len: 94, g: 11, w: 18, zone: 'arena', f: [{ k: 'arch', at: 60, label: 'finish' }] },
    { len: 95, g: 1, w: 22, zone: 'arena' },
  ],
  alts: [
    {
      name: 'fall line', from: 'first bowl+35', to: 'second bowl+152', w: 7, zone: 'canyon', surf: Surf.ROCK, rough: 0.3, gully: 0.6, appeal: 0.4,
      pts: [{ t: 0.3, off: 2 }, { t: 0.65, off: -1 }],
      f: [{ k: 'drop', at: 56, h: 2, run: 12 }, { k: 'pickup', at: 92, kind: 'rush', off: 0 }],
    },
    {
      name: 'below the ledge', from: 'ledge+6', to: 'last corner+8', w: 7.5, zone: 'cliff', surf: Surf.GRAVEL, rough: 0.2, appeal: 0.36,
      pts: [{ t: 0.13, off: -10 }, { t: 0.36, off: -16.5 }, { t: 0.62, off: -15 }, { t: 0.86, off: -6 }],
      f: [{ k: 'drop', at: 44, h: 6, run: 20 }, { k: 'pickup', at: 74, kind: 'rush', off: 0 }, { k: 'pickup', at: 116, kind: 'rush', off: 0 }],
    },
  ],
  places: [
    // base camp above the spine, a mast that measures the wind, a pump and a prospector's shack between the gaps, a second camp at the last corner
    { k: 'camp', at: 'the spine-42', side: 1, room: 5, turn: 45 },
    { k: 'station', at: 'hoodoos+126', side: 1, room: 6, turn: 40 },
    { k: 'windpump', at: 'second gap-30', side: -1, room: 6, turn: 45 },
    { k: 'cabin', at: 'rockfall-26', side: 1, room: 5, turn: 60 },
    { k: 'camp', at: 'last corner+30', side: 1, room: 5, turn: 45 },
  ],
  crowds: [
    { at: 'off the end+34', len: 20, side: 1, n: 26 },
    { at: 'first gap+70', len: 26, side: 1, n: 38, stand: true },
    { at: 'second gap+76', len: 24, side: -1, n: 32 },
  ],
};
