/** Twenty-four things to do on the mountain. Each is one sentence, and the game itself sees when it is done. */
import type { Facts, Flight } from './racelog.ts';

export interface Challenge {
  id: string;
  /** null: anywhere */
  track: string | null;
  /** like the signs at a trail head: 0 green circle, 1 blue square, 2 black diamond */
  grade: 0 | 1 | 2;
  text: string;
  /** asked again after everything that happens to player one, and once more when the results are out */
  done: (f: Facts) => boolean;
}

/** a victory over one sleepy rival is none */
export const ENOUGH_RIVALS = 3;
export const WIN_NOTE = `A win counts against ${['', 'one', 'two', 'three'][ENOUGH_RIVALS]} rivals or more`;

const won = (f: Facts) => f.time > 0 && f.place === 1 && f.riders > ENOUGH_RIVALS;
const home = (f: Facts) => f.time > 0;
const stood = (q: Flight) => q.quality !== 'crash';
/** flights over hole number k of the main trail, landed on two wheels */
const over = (f: Facts, k: number) => f.flights.filter((q) => stood(q) && q.line === 0 && !!f.chasms[k] && q.from <= f.chasms[k].a + 1 && q.to >= f.chasms[k].b);
const flip = (f: Facts, way: string) => f.flights.some((q) => q.tricks.some((t) => t.endsWith(way)));

export const CHALLENGES: Challenge[] = [
  { id: 'clean', track: null, grade: 0, text: 'Make three perfect landings in one race', done: (f) => f.flights.filter((q) => q.quality === 'perfect' && q.secs > 0.8).length >= 3 },
  { id: 'flips', track: null, grade: 0, text: 'Land a backflip and a frontflip in the same race', done: (f) => flip(f, 'Backflip') && flip(f, 'Frontflip') },
  { id: 'three', track: null, grade: 1, text: 'Knock three rivals down in one race', done: (f) => f.downs >= 3 },
  { id: 'last', track: null, grade: 1, text: 'Come through the first gate last, and win', done: (f) => won(f) && f.early === f.riders },
  { id: 'grudge', track: null, grade: 2, text: 'Beat seven Grudge riders without a fall', done: (f) => won(f) && f.riders === 8 && f.difficulty === 3 && f.falls === 0 },
  // decided by the table, not by a race: see Game.scoreCup()
  { id: 'cup', track: null, grade: 2, text: 'Win a cup by winning every race in it', done: () => false },

  { id: 'bp.trail', track: 'blackpine', grade: 0, text: 'Ride one of the four hidden trails from end to end', done: (f) => f.detours.some((d) => d > 0.8) },
  { id: 'bp.win', track: 'blackpine', grade: 1, text: 'Win without a fall', done: (f) => won(f) && f.falls === 0 },
  { id: 'bp.three', track: 'blackpine', grade: 2, text: 'Put three different tricks into one jump', done: (f) => f.flights.some((q) => new Set(q.tricks).size >= 3) },

  { id: 'rb.jump', track: 'rustback', grade: 0, text: 'Jump the chasm and stay on the bike', done: (f) => over(f, 0).length > 0 },
  { id: 'rb.win', track: 'rustback', grade: 1, text: 'Win, and floor two rivals on the way', done: (f) => won(f) && f.downs >= 2 },
  { id: 'rb.flip', track: 'rustback', grade: 2, text: 'Clear the chasm with a backflip', done: (f) => over(f, 0).some((q) => q.tricks.some((t) => t.endsWith('Backflip'))) },

  { id: 'hl.roof', track: 'highline', grade: 0, text: 'Take off from the roof of the hut and stay on the bike', done: (f) => f.flights.some((q) => stood(q) && q.line === 0 && q.wood && f.roofs.some((r) => q.from > r - 9 && q.from < r + 6 && q.to > r + 4)) },
  { id: 'hl.storm', track: 'highline', grade: 1, text: 'Win in a storm', done: (f) => won(f) && f.light === 'storm' },
  { id: 'hl.gold', track: 'highline', grade: 2, text: 'Beat the gold time', done: (f) => home(f) && f.gold > 0 && f.time <= f.gold },

  { id: 'mr.dry', track: 'millrace', grade: 0, text: 'Reach the finish with dry feet: stay out of both streams', done: (f) => home(f) && !f.wet },
  { id: 'mr.smash', track: 'millrace', grade: 1, text: 'Smash five crates or barrels in one run', done: (f) => f.smashed >= 5 },
  { id: 'mr.grudge', track: 'millrace', grade: 2, text: 'Win against Grudge riders', done: (f) => won(f) && f.difficulty === 3 },

  { id: 'bs.spine', track: 'bonespur', grade: 0, text: 'Cross the spine to the first gate without a fall', done: (f) => f.gates[0] > 0 && f.falls === 0 },
  { id: 'bs.both', track: 'bonespur', grade: 1, text: 'Jump both chasms in one run', done: (f) => over(f, 0).length > 0 && over(f, 1).length > 0 },
  { id: 'bs.show', track: 'bonespur', grade: 2, text: 'Do a trick over each chasm, and win', done: (f) => won(f) && [0, 1].every((k) => over(f, k).some((q) => q.tricks.length > 0)) },

  { id: 'wo.fast', track: 'whiteout', grade: 0, text: 'Reach {100}', done: (f) => f.topSpeed * 3.6 >= 100 },
  { id: 'wo.lead', track: 'whiteout', grade: 1, text: 'Win by three seconds or more', done: (f) => won(f) && f.lead >= 3 },
  { id: 'wo.super', track: 'whiteout', grade: 2, text: 'Fly over the crevasse as Superman', done: (f) => over(f, 0).some((q) => q.tricks.includes('Superman')) },
];
/** The sentence as this player reads it. */
export const wording = (c: Challenge, mph: boolean) => c.text.replace(/\{(\d+)\}/, (_, v: string) => (mph ? `${Math.round(Number(v) / 1.609)} mph` : `${v} km/h`));

/** what has just been done and was not before */
export const news = (f: Facts, done: Readonly<Record<string, number>>): Challenge[] => CHALLENGES.filter((c) => !done[c.id] && (c.track === null || c.track === f.track) && c.done(f));
/** finished ones that still exist */
export const count = (done: Readonly<Record<string, number>>) => CHALLENGES.filter((c) => done[c.id]).length;
