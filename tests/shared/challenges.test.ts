/** What a race leaves behind for the page after it, and the challenges that are read from it. */
import { expect, it } from 'vitest';
import { newBrain, think } from '../../shared/ai.ts';
import { DT } from '../../shared/bike.ts';
import { Sim } from '../../shared/race.ts';
import { TRACKS } from '../../shared/tracks/index.ts';
import { buildLines, buildWorld, type World } from '../../shared/world.ts';
import { CHALLENGES, count, news, wording } from '../../src/game/challenges.ts';
import { type Facts, type Flight, POSTS, RaceLog, sectors } from '../../src/game/racelog.ts';

/** a whole race with somebody good in the human's place */
const ride = (track: string, skill: 0 | 1 | 2 | 3, seed: number) => {
  const w = buildWorld(TRACKS.find((t) => t.id === track)!);
  const sim = new Sim(w, { mode: 'race', difficulty: 1, fighting: true, seed, riders: ['human', ...Array(7).fill('bot')] as never });
  const log = new RaceLog(w, 8, [0], { mode: 'race', light: 'day', difficulty: 1, gold: 0 });
  const b = newBrain(0, skill, seed);
  const r = sim.riders[0];
  r.assist = 0.85;
  const done: Record<string, number> = {};
  const note = () => news(log.mine[0].facts, done).forEach((c) => (done[c.id] = 1));
  sim.startCountdown(1);
  for (let k = 1; sim.phase !== 'over' && sim.time < 400; k++) {
    if (sim.phase === 'race') think(b, r, sim.ground, sim.riders, DT, sim.time, true, sim.hazards, sim.smashed);
    sim.step();
    // the game looks at it sixty times a second
    if (k % 2) continue;
    for (const e of sim.takeEvents()) if (log.event(e, sim.riders, (i) => sim.place(i))) note();
    log.tick(sim.riders, sim.time);
  }
  log.close(sim.results!);
  note();
  return { w, sim, log, f: log.mine[0].facts, done, results: sim.results! };
};

it('writes down a race as it was', () => {
  const { w, sim, log, f, done, results } = ride('rustback', 2, 5);
  const st = sim.riders[0].stats;
  const mine = results.find((r) => r.id === 0)!;
  expect([f.falls, f.downs, f.time, f.place, f.score, f.gates.length]).toEqual([st.crashes, st.knockdowns, mine.time, mine.place, mine.score, w.checkpoints.length]);
  expect(f.topSpeed).toBeGreaterThan(st.topSpeed * 0.85);
  expect(Math.max(...f.flights.map((q) => q.secs))).toBeCloseTo(st.bigAir, 5);
  expect(f.best.name).toBe(st.bestTrick);
  // sectors make up the whole time
  const s = sectors(f.gates, f.time, w.checkpoints.length);
  expect(s.length).toBe(w.checkpoints.length + 1);
  expect(s.reduce((a, b) => a + b, 0)).toBeCloseTo(f.time, 6);
  // at every post there is exactly one rider in each place, and the last post is the finish
  const p = log.places(results);
  for (let k = 0; k < POSTS; k++) expect(p.map((q) => q[k]).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  for (const r of results) expect(p[r.id][POSTS - 1]).toBe(r.place);
  // nobody jumps about: most of the way a rider is where he was a post ago
  const swaps = p.flatMap((q) => q.slice(1).filter((v, k) => v !== q[k])).length;
  expect(swaps).toBeLessThan(8 * POSTS * 0.3);
  // and the hole in the ground has been jumped
  expect(done['rb.jump']).toBe(1);
}, 240000);

it('misses nothing when a gate or the finish was never reached', () => {
  expect(sectors([20, 41], 60, 2)).toEqual([20, 21, 19]);
  expect(sectors([20], 60, 2)).toEqual([]);
  expect(sectors([20, 41], 0, 2)).toEqual([]);
});

const flight = (o: Partial<Flight> = {}): Flight => ({ from: 0, to: 40, line: 0, secs: 1.6, metres: 40, quality: 'good', wood: false, tricks: [], ...o });
const facts = (o: Partial<Facts> = {}): Facts => ({
  track: 'x', mode: 'race', light: 'day', difficulty: 1, riders: 8, gold: 0, time: 0, place: 0, lead: 0, gates: [], early: 0, falls: 0, given: 0, taken: 0, downs: 0, topSpeed: 20, score: 0,
  best: { name: '', points: 0 }, tricks: 0, flights: [], smashed: 0, wet: false, detours: [0, 0], marks: [], speeds: [], chasms: [{ a: 100, b: 115 }, { a: 300, b: 312 }], roofs: [500], ...o,
});
const win = { time: 100, place: 1 };
const flip = (from: number, trick: string) => flight({ from, to: from + 60, tricks: [trick] });
/** for every challenge a race that does it, and one that comes close */
const CASES: Record<string, [Partial<Facts>, Partial<Facts>]> = {
  clean: [{ flights: Array(3).fill(flight({ quality: 'perfect' })) }, { flights: [flight({ quality: 'perfect' }), flight({ quality: 'perfect' }), flight({ quality: 'perfect', secs: 0.3 })] }],
  flips: [{ flights: [flip(0, 'Double Backflip'), flip(80, 'Frontflip')] }, { flights: [flip(0, 'Backflip'), flip(80, 'Backflip')] }],
  three: [{ downs: 3 }, { downs: 2 }],
  last: [{ ...win, early: 8 }, { ...win, early: 7 }],
  grudge: [{ ...win, difficulty: 3 }, { ...win, difficulty: 3, falls: 1 }],
  'bp.trail': [{ detours: [0, 0.94] }, { detours: [0.5, 0.5] }],
  'bp.win': [win, { ...win, falls: 1 }],
  'bp.three': [{ flights: [flight({ tricks: ['No Hander', 'Can Can', 'Backflip'] })] }, { flights: [flight({ tricks: ['No Hander', 'Can Can', 'Can Can'] })] }],
  'rb.jump': [{ flights: [flight({ from: 94, to: 160 })] }, { flights: [flight({ from: 94, to: 160, quality: 'crash' }), flight({ from: 118, to: 160 }), flight({ from: 94, to: 160, line: 1 })] }],
  'rb.win': [{ ...win, downs: 2 }, { time: 100, place: 2, downs: 2 }],
  'rb.flip': [{ flights: [flight({ from: 94, to: 160, tricks: ['Backflip', 'No Hander'] })] }, { flights: [flight({ from: 94, to: 160 }), flip(200, 'Backflip')] }],
  'hl.roof': [{ flights: [flight({ from: 495, to: 520, wood: true })] }, { flights: [flight({ from: 495, to: 520 })] }],
  'hl.storm': [{ ...win, light: 'storm' }, { ...win, light: 'evening' }],
  'hl.gold': [{ time: 114, place: 4, gold: 114 }, { time: 114.01, place: 1, gold: 114 }],
  'mr.dry': [{ time: 100, place: 8 }, { time: 100, place: 1, wet: true }],
  'mr.smash': [{ smashed: 5 }, { smashed: 4 }],
  'mr.grudge': [{ ...win, difficulty: 3 }, { ...win, difficulty: 2 }],
  'bs.spine': [{ gates: [22] }, { gates: [22], falls: 1 }],
  'bs.both': [{ flights: [flight({ from: 94, to: 160 }), flight({ from: 294, to: 340 })] }, { flights: [flight({ from: 94, to: 160 })] }],
  'bs.show': [{ ...win, flights: [flip(94, 'X Up'), flip(294, '360')] }, { ...win, flights: [flip(94, 'X Up'), flight({ from: 294, to: 340 })] }],
  'wo.fast': [{ topSpeed: 27.8 }, { topSpeed: 27.7 }],
  'wo.lead': [{ ...win, lead: 3 }, { ...win, lead: 2.9 }],
  'wo.super': [{ flights: [flip(94, 'Superman')] }, { flights: [flip(94, 'Tabletop')] }],
};
it('knows a challenge when it sees one, and is not fooled by a near miss', () => {
  for (const c of CHALLENGES) {
    if (c.id === 'cup') continue;
    const [yes, no] = CASES[c.id];
    const track = c.track ?? 'anywhere';
    expect(news(facts({ track, ...yes }), {}).map((q) => q.id), c.id).toContain(c.id);
    expect(news(facts({ track, ...no }), {}).map((q) => q.id), c.id).not.toContain(c.id);
    // done is done, and another mountain does not count
    expect(news(facts({ track, ...yes }), { [c.id]: 1 }).map((q) => q.id)).not.toContain(c.id);
    if (c.track) expect(news(facts({ track: 'elsewhere', ...yes }), {}).map((q) => q.id)).not.toContain(c.id);
  }
  // beating a single rival is no victory
  expect(news(facts({ track: 'blackpine', ...win, riders: 2 }), {})).toEqual([]);
});
it('has three per course, from easy to nasty, and six for anywhere', () => {
  expect(CHALLENGES.length).toBe(24);
  expect(new Set(CHALLENGES.map((c) => c.id)).size).toBe(24);
  for (const t of TRACKS) expect(CHALLENGES.filter((c) => c.track === t.id).map((c) => c.grade), t.id).toEqual([0, 1, 2]);
  expect(CHALLENGES.filter((c) => !c.track).map((c) => c.grade)).toEqual([0, 0, 1, 1, 2, 2]);
  expect(CHALLENGES.every((c) => c.text.length < 62 && !/[.!]$/.test(c.text))).toBe(true);
  const fast = CHALLENGES.find((c) => c.id === 'wo.fast')!;
  expect([wording(fast, false), wording(fast, true)]).toEqual(['Reach 100 km/h', 'Reach 62 mph']);
  // something that has been taken out of the list since does not count
  expect(count({ clean: 1, 'gone.long.ago': 2 })).toBe(1);
});
it('really has the places it talks about', () => {
  /** the trails alone: shaping a whole mountain takes a while */
  const trails = (id: string) => {
    const def = TRACKS.find((t) => t.id === id)!;
    return { def, lines: buildLines(def).lines, finishS: 2000, creeks: [] } as unknown as World;
  };
  for (const [id, holes, roofs] of [['rustback', 1, 0], ['bonespur', 2, 0], ['whiteout', 1, 1], ['highline', 0, 1]] as const) {
    const f = new RaceLog(trails(id), 1, [0], { mode: 'race', light: 'day', difficulty: 0, gold: 0 }).mine[0].facts;
    expect([f.chasms.length, f.roofs.length], id).toEqual([holes, roofs]);
  }
  expect(trails('blackpine').lines.length - 1).toBe(4);
  const feats = trails('millrace').lines[0].feats.map((q) => q.f);
  expect(feats.filter((q) => q.k === 'creek').length).toBe(2);
  expect(feats.reduce((n, q) => n + (q.k === 'smash' ? q.n : 0), 0)).toBeGreaterThan(8);
});
