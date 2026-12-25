import type { TrackDef } from '../trackdef.ts';
import { Surf } from '../types.ts';

/**
 * Highline: snow summit, a ridge the width of a van with nothing on either side, scree, a roof to launch off, flower meadows and
 * larches, and one enormous pasture down to the village. Turns: + left, - right. Grades are percent downhill.
 */
export const highline: TrackDef = {
  id: 'highline',
  name: 'Highline',
  place: 'High alpine ridge',
  blurb: 'Snow, then wind, then a hut roof you are supposed to jump off. The view is free. The rest is not.',
  seed: 2718,
  biome: 'highline',
  baseHeight: 90,
  spurHalf: 45,
  spurFall: 0.36,
  wild: 0.95,
  sun: { azimuth: 52, elevation: 32 },
  segs: [
    // 0 summit snow
    { name: 'gate', len: 26, g: 6, w: 14, zone: 'ridge', surf: Surf.SNOW, f: [{ k: 'arch', at: 15, label: 'start' }] },
    { name: 'snowfield', len: 84, g: 32, w: 16, zone: 'ridge', surf: Surf.SNOW, f: [{ k: 'rollers', at: 50, n: 2, gap: 15, h: 0.6 }] },
    { turn: 34, r: 70, g: 17, w: 13, zone: 'ridge', surf: Surf.SNOW, berm: 0.6, f: [{ k: 'pickup', at: 20, kind: 'energy', off: 3 }] },
    // banked, and blown free of snow: whoever slides here would go straight over the edge that follows
    { turn: -40, r: 66, g: 14, w: 12, zone: 'ridge', surf: Surf.ROCK, berm: 0.6 },
    // 1 the knife: drop on both sides, wind from the left, then from the right
    { name: 'the knife', len: 62, g: 13, w: 8.8, zone: 'ridge', surf: Surf.ROCK, edge: { l: -34, r: -34 }, rough: 0.3, f: [{ k: 'gust', at: 6, len: 52, force: 5.6, period: 4.4, side: -1 }] },
    { turn: 18, r: 110, g: 12, w: 8.4, zone: 'ridge', surf: Surf.ROCK, edge: { l: -40, r: -40 }, rough: 0.35, f: [{ k: 'pickup', at: 18, kind: 'upgrade', off: -1.4 }] },
    { len: 58, g: 14, w: 8.4, zone: 'ridge', surf: Surf.SNOW, edge: { l: -40, r: -40 }, rough: 0.25, f: [{ k: 'gust', at: 4, len: 46, force: 6.2, period: 3.8, phase: 0.4, side: 1 }] },
    { turn: -26, r: 84, g: 14, w: 8.8, zone: 'ridge', surf: Surf.ROCK, edge: { l: -30, r: -26 }, rough: 0.3 },
    { name: 'cornice', len: 96, g: 27, w: 12, zone: 'ridge', surf: Surf.SNOW, f: [{ k: 'arch', at: 12, label: 'check' }, { k: 'drop', at: 34, h: 5, run: 20 }] },
    // 2 scree: loose, wide, things coming down it. The couloir goes straight (alt 1)
    { name: 'scree', turn: 62, r: 62, g: 19, w: 14, zone: 'scree', surf: Surf.GRAVEL, rough: 0.35 },
    { len: 78, g: 23, w: 14, zone: 'scree', surf: Surf.GRAVEL, rough: 0.35, f: [
      { k: 'roller', at: 22, model: 'boulder', r: 0.7, speed: 10, period: 5.6, way: 'cross', side: -1 },
      { k: 'roller', at: 54, model: 'boulder', r: 0.9, speed: 9, period: 7, phase: 0.5, way: 'cross', side: 1 },
    ] },
    { turn: -88, r: 44, g: 16, w: 12, zone: 'scree', surf: Surf.GRAVEL, rough: 0.3 },
    { name: 'scree end', len: 64, g: 20, w: 11, zone: 'scree', surf: Surf.GRAVEL, f: [{ k: 'table', at: 10, h: 1.5, up: 7.5, v: 18.5 }] },
    // 3 galleries along the face
    { name: 'galleries', turn: 38, r: 64, g: 11, w: 8.5, zone: 'cliff', surf: Surf.ROCK, edge: { l: -26, r: 12 }, rough: 0.35, f: [{ k: 'pickup', at: 20, kind: 'mount', off: 1.6 }] },
    { len: 70, g: 11, w: 7.4, zone: 'cliff', surf: Surf.ROCK, edge: { l: -38, r: 14 }, rough: 0.35, f: [{ k: 'deck', at: 8, len: 22, rise: 0.4, w: 4.4, off: 0.6, rails: true, ramp: 4 }, { k: 'deck', at: 42, len: 20, rise: 0.4, w: 4.4, off: 0.6, rails: true, ramp: 4 }] },
    { turn: -36, r: 60, g: 13, w: 8.5, zone: 'cliff', surf: Surf.GRAVEL, edge: { l: -20, r: 8 }, rough: 0.3 },
    // 4 the hut: ride up the woodpile, launch off the roof
    { name: 'the hut', len: 128, g: 23, w: 14, zone: 'meadow', f: [
      { k: 'pickup', at: 10, kind: 'energy', off: -4.5 },
      { k: 'deck', at: 34, len: 17, rise: 2.7, w: 6, off: 0, ramp: 13, open: true },
      { k: 'block', at: 45.5, id: 'barrel_wood', off: -3.6, r: 0.38, h: 0.95 },
      { k: 'block', at: 52, id: 'picnic_table', off: 6.9, r: 0.8, h: 0.9, len: 1.8 }, { k: 'block', at: 48, id: 'crate_a', off: 3.7, r: 0.45, h: 0.6 },
    ] },
    // 5 flower meadows
    { turn: 78, r: 34, g: 13, w: 11, zone: 'meadow', f: [{ k: 'arch', at: 30, label: 'check' }] },
    { len: 58, g: 17, w: 10, zone: 'meadow', f: [{ k: 'table', at: 10, h: 1.4, up: 7, v: 17.5 }] },
    { turn: -110, r: 26, g: 12, w: 10, zone: 'meadow' },
    { len: 54, g: 17, w: 10, zone: 'meadow', f: [{ k: 'gap', at: 8, h: 1.5, up: 7.5, v: 17.5, depth: 0.8 }] },
    { turn: 84, r: 28, g: 12, w: 10, zone: 'meadow' },
    { name: 'fence line', len: 66, g: 19, w: 11, zone: 'meadow', f: [{ k: 'smash', at: 30, model: 'crate', n: 3, off: -1.8 }, { k: 'pickup', at: 50, kind: 'rush', off: 3 }] },
    // 6 larch wood with hairpins and a bank that cuts them off (alt 2)
    { name: 'larches', turn: -58, r: 40, g: 14, w: 9, zone: 'forest', surf: Surf.LOAM },
    { len: 40, g: 16, w: 8.5, zone: 'forest', surf: Surf.LOAM, f: [{ k: 'roots', at: 6, len: 26, n: 14 }] },
    { turn: -54, r: 24, g: 9, w: 8.5, zone: 'forest', surf: Surf.LOAM },
    { len: 46, g: 12, w: 8, zone: 'forest', surf: Surf.LOAM, f: [{ k: 'swing', at: 24, period: 3.4, wide: 3 }] },
    { name: 'pin 1', turn: 162, r: 13.5, g: 9, w: 8.5, zone: 'forest', berm: 1.15 },
    { name: 'middle leg', len: 62, g: 13, w: 8.5, zone: 'forest', f: [{ k: 'rollers', at: 10, n: 3, gap: 11, h: 0.5 }] },
    { name: 'pin 2', turn: -156, r: 13.5, g: 9, w: 8.5, zone: 'forest', berm: 1.15 },
    { len: 40, g: 14, w: 8.5, zone: 'forest' },
    { turn: 94, r: 24, g: 13, w: 10, zone: 'forest', f: [{ k: 'arch', at: 26, label: 'check' }] },
    // 7 the pasture
    { name: 'the pasture', len: 120, g: 32, w: 17, zone: 'arena', f: [{ k: 'rollers', at: 30, n: 3, gap: 18, h: 0.7 }, { k: 'pickup', at: 96, kind: 'energy', off: -5 }] },
    { turn: 18, r: 170, g: 28, w: 17, zone: 'arena', berm: 0.3 },
    { len: 150, g: 27, w: 18, zone: 'arena', f: [{ k: 'table', at: 26, h: 2.7, up: 13, v: 28 }] },
    { len: 130, g: 22, w: 18, zone: 'arena', f: [{ k: 'table', at: 16, h: 3, up: 13, v: 28 }] },
    { name: 'arena', len: 90, g: 9, w: 18, zone: 'arena', f: [{ k: 'arch', at: 58, label: 'finish' }] },
    { len: 95, g: 1, w: 22, zone: 'arena' },
  ],
  alts: [
    {
      name: 'the couloir', from: 'scree+19', to: 'galleries+2', w: 7, zone: 'scree', surf: Surf.SNOW, rough: 0.28, gully: 1.5, appeal: 0.42,
      pts: [{ t: 0.3, off: -4 }, { t: 0.65, off: 3 }],
      f: [{ k: 'drop', at: 28, h: 3, run: 11 }, { k: 'pickup', at: 56, kind: 'points', off: 0 }],
    },
    {
      name: 'the bank', from: 'larches+84', to: 'pin 2-6', w: 7, zone: 'forest', surf: Surf.LOAM, rough: 0.3, gully: 1, appeal: 0.4,
      pts: [{ t: 0.35, off: 2 }, { t: 0.7, off: -1 }],
      f: [{ k: 'drop', at: 26, h: 2.8, run: 10 }, { k: 'pickup', at: 44, kind: 'rush', off: 0 }],
    },
  ],
  places: [
    // the weather mast on the summit, fences against avalanches, the hut with its terrace, hay along the fence line, chalets and a chapel at the bottom
    { k: 'station', at: 'snowfield+102', side: -1, room: 5, turn: 40 },
    { k: 'barrier', at: 'scree+14', side: -1, room: 5, turn: 35 },
    { k: 'barrier', at: 'scree+152', side: 1, room: 5, turn: 35 },
    { k: 'hut', at: 'the hut+146', side: -1, room: 7, turn: 50 },
    { k: 'hay', at: 'fence line+36', side: 1, room: 4 },
    { k: 'hay', at: 'fence line+70', side: -1, room: 5, turn: 20 },
    { k: 'chalet', at: 'the pasture+154', side: -1, room: 8, turn: 35 },
    { k: 'chalet', at: 'arena+148', side: 1, room: 9, turn: 35 },
    { k: 'chalet', at: 'arena+142', side: -1, room: 10, turn: 30 },
    { k: 'chapel', at: 'arena+180', side: -1, room: 7, turn: 55 },
    { k: 'chalet', at: 'arena+182', side: 1, room: 6, turn: 60 },
  ],
  crowds: [
    { at: 'cornice+42', len: 20, side: 1, n: 26 },
    { at: 'the hut+54', len: 24, side: 1, n: 36, stand: true },
    { at: 'the pasture+212', len: 24, side: 1, n: 32 },
  ],
};
