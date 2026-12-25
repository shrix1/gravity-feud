/** Good riding pays: slipstream, berms, manuals, close calls and the chain that ties them to the tricks. And nothing of it for nothing. */
import { beforeAll, describe, expect, it } from 'vitest';
import { crash, DT, placeRider, type Rider } from '../../shared/bike.ts';
import { bendsOf, chainGain, FLOW, link, shelter } from '../../shared/flow.ts';
import { Ground } from '../../shared/ground.ts';
import { clamp, wrapAngle } from '../../shared/math.ts';
import { Sim } from '../../shared/race.ts';
import { TRACKS } from '../../shared/tracks/index.ts';
import { type GameEvent, newBikeState, RiderMode } from '../../shared/types.ts';
import { buildLines, buildWorld, type World } from '../../shared/world.ts';

let w: World;
let ground: Ground;
beforeAll(() => {
  w = buildWorld(TRACKS.find((t) => t.id === 'blackpine')!);
  ground = new Ground(w);
}, 30000);

/** metres down the course where it is straight and smooth for the next sixty */
const S = 24;
/** people on the trail, five metres apart, rolling, with nobody else about */
const start = (n: number, v = 14, s = S + (n - 1) * 5) => {
  const sim = new Sim(w, { mode: n > 1 ? 'race' : 'trial', difficulty: 1, fighting: false, seed: 1, riders: Array(n).fill('human') }, ground);
  sim.startCountdown(0.02);
  for (let i = 0; i < 4; i++) sim.step();
  sim.riders.forEach((r, i) => put(sim, r, s - i * 5, 0, v));
  sim.takeEvents();
  return sim;
};
const put = (sim: Sim, r: Rider, s: number, off: number, v: number) => {
  const p = ground.point(0, s, off, { x: 0, y: 0, z: 0, yaw: 0 });
  placeRider(r, ground, p.x, p.z, p.yaw, v);
  r.t.line = 0;
  r.t.i = Math.round(s * 2);
  ground.track(p.x, p.z, r.t);
  r.s.mode = RiderMode.RIDE;
  r.grace = 0;
  r.s.boost = 0.3;
};
/** steers for a place so many metres left of the middle, and holds a speed */
const ride = (r: Rider, off: number, v: number) => {
  const s = r.s;
  const p = ground.point(r.t.line, r.t.s + Math.max(5, s.speed * 0.6), off, { x: 0, y: 0, z: 0, yaw: 0 });
  Object.assign(r.in, { steer: clamp(-3.2 * wrapAngle(Math.atan2(p.x - s.x, p.z - s.z) - s.yaw), -1, 1), throttle: s.speed < v ? 1 : 0, brake: 0, lean: 0, hop: false, boost: false, drift: 0 });
  // (downhill nobody stays slow without the brakes)
  const k = s.speed > v ? v / s.speed : 1;
  s.vx *= k;
  s.vz *= k;
};
const roll = (sim: Sim, seconds: number, each: (r: Rider, i: number) => void = () => {}, v = 14) => {
  const seen: GameEvent[] = [];
  for (let k = 0; k < seconds * 120; k++) {
    sim.riders.forEach((r, i) => {
      if (r.s.mode === RiderMode.RIDE && !sim.remote[i]) ride(r, 0, v);
      each(r, i);
    });
    sim.step();
    seen.push(...sim.takeEvents());
  }
  return seen;
};
const flows = (l: GameEvent[], kind?: string) => l.filter((e) => e.t === 'flow' && (!kind || e.kind === kind)) as Extract<GameEvent, { t: 'flow' }>[];

describe('slipstream', () => {
  const pair = (back: number, side: number, v = 15) => {
    const o = Object.assign(newBikeState(1), { mode: RiderMode.RIDE, z: 100, vz: v, speed: v });
    const s = Object.assign(newBikeState(0), { mode: RiderMode.RIDE, z: 100 - back, x: side, vz: v, speed: v });
    return shelter(s, o);
  };
  it('is straight behind somebody fast, not beside, not in front, not far off', () => {
    expect(pair(4, 0)).toBeGreaterThan(0.95);
    expect(pair(4, 0.3)).toBeGreaterThan(0.8);
    expect(pair(8, 0)).toBeGreaterThan(0.1);
    for (const [back, side] of [[1, 0], [9.5, 0], [-4, 0], [4, 1.6], [0, 1]]) expect(pair(back, side), `${back} behind, ${side} aside`).toBe(0);
    expect(pair(4, 0, 7)).toBe(0);
  });
  it('is not behind somebody who comes the other way, or lies on the ground', () => {
    const o = Object.assign(newBikeState(1), { mode: RiderMode.RIDE, z: 100, vz: -15, speed: 15 });
    const s = Object.assign(newBikeState(0), { mode: RiderMode.RIDE, z: 96, vz: 15, speed: 15 });
    expect(shelter(s, o)).toBe(0);
    expect(shelter(Object.assign(s, { z: 104, vz: 15 }), o)).toBe(0);
    expect(shelter(Object.assign(s, { z: 96 }), Object.assign(o, { vz: 15, mode: RiderMode.CRASH }))).toBe(0);
  });
  it('is felt after half a second, comes and goes softly, and makes whoever sits in it faster', () => {
    const sim = start(2);
    const [a, b] = sim.riders;
    let first = 0;
    let jump = 0;
    let was = 0;
    let t = 0;
    const free = (r: Rider) => (r.in.throttle = 0);
    roll(sim, 2.5, (r, i) => {
      free(r);
      if (i === 0) return;
      t += DT;
      if (!first && r.s.lee > 0.05) first = t;
      jump = Math.max(jump, Math.abs(r.s.lee - was));
      was = r.s.lee;
    }, 99);
    expect(first).toBeGreaterThan(FLOW.leeWait);
    expect(first).toBeLessThan(1);
    expect(jump).toBeLessThan(0.03);
    expect(b.s.lee).toBeGreaterThan(0.75);
    expect(a.s.lee).toBe(0);
    // alone from the same place at the same speed
    const alone = start(1);
    roll(alone, 2.5, free, 99);
    const c = alone.riders[0].s;
    expect(b.s.speed).toBeGreaterThan(c.speed + 0.1);
    expect(b.s.speed).toBeLessThan(c.speed + 1.5);
    expect(b.s.boost).toBeGreaterThan(c.boost);
    // the one in front is gone
    put(sim, a, 600, 0, 14);
    put(sim, b, S, 0, 14);
    b.s.lee = 1;
    roll(sim, 0.3);
    expect(b.s.lee).toBeGreaterThan(0.3);
    roll(sim, 3);
    expect(b.s.lee).toBeLessThan(0.01);
  });
  it('pays for shooting past, but not again and again', () => {
    const sim = start(2);
    const [a, b] = sim.riders;
    let got: GameEvent[] = [];
    for (let k = 0; k < 4; k++) {
      put(sim, a, S + 5, 0, 14);
      put(sim, b, S, 0, 14);
      got = got.concat(roll(sim, 1.7));
      if (!k) expect(flows(got)).toHaveLength(0);
      // out of the lee and past
      const to = ground.point(0, a.t.s + 2, 1.5, { x: 0, y: 0, z: 0, yaw: 0 });
      Object.assign(b.s, { x: to.x, y: to.y, z: to.z });
      got = got.concat(roll(sim, 0.2, (r, i) => i && ride(r, 1.5, 14)));
    }
    expect(flows(got, 'sling').map((e) => e.id)).toEqual([1]);
  });
  it('comes from riders of another machine like from any other', () => {
    const sim = start(2);
    sim.remote[0] = true;
    const a = sim.riders[0].s;
    let most = 0;
    roll(sim, 2, (r, i) => {
      if (i) return void (most = Math.max(most, r.s.lee));
      a.x += a.vx * DT;
      a.y += a.vy * DT;
      a.z += a.vz * DT;
    });
    expect(most).toBeGreaterThan(0.5);
    expect(a.lee).toBe(0);
  });
});

describe('berms', () => {
  const sim = () => start(1);
  const through = (q: Sim, off: number, v: number, brake = 0) => {
    const r = q.riders[0];
    const b = ground.bends[0].find((k) => k.s1 - k.s0 > 25)!;
    const d = b.out * w.lines[0].w[Math.round(b.s0 * 2)] * 0.5 * off;
    put(q, r, b.s0 - 12, d, v);
    const got: GameEvent[] = [];
    let kick = 0;
    for (let k = 0; k < 10 * 120 && r.t.s < b.s1 + 16 && r.s.mode !== RiderMode.CRASH; k++) {
      ride(r, d, v);
      if (r.t.s < b.s1) r.in.brake = brake;
      else v = 30;
      q.step();
      kick = Math.max(kick, r.flow.push);
      got.push(...q.takeEvents());
    }
    return { got: flows(got, 'berm'), kick, r };
  };
  it('exist on every course', () => {
    for (const def of TRACKS)
      for (const L of buildLines(def).lines.slice(0, 1)) {
        const bends = bendsOf(L);
        expect(bends.length, def.id).toBeGreaterThanOrEqual(4);
        for (const b of bends) expect(b.s1 - b.s0).toBeGreaterThan(10);
      }
  }, 30000);
  it('pay for riding on the bank, with a push that is not a jolt', () => {
    const { got, kick, r } = through(sim(), 0.55, 13);
    expect(got).toHaveLength(1);
    expect(kick).toBeGreaterThan(FLOW.berm.kick * 0.9);
    expect(r.flow.push).toBeCloseTo(0, 5);
  });
  it('do not pay on the inside, on the brakes or at walking pace', () => {
    expect(through(sim(), -0.5, 13).got).toHaveLength(0);
    expect(through(sim(), 0.55, 13, 0.3).got).toHaveLength(0);
    expect(through(sim(), 0.55, 6).got).toHaveLength(0);
  });
  it('pay once each, however often somebody comes round', () => {
    const q = sim();
    expect([0, 1, 2].map(() => through(q, 0.55, 13).got.length)).toEqual([1, 0, 0]);
  });
});

describe('manuals', () => {
  const back = (from: number, to: number) => {
    let t = 0;
    return (r: Rider) => {
      if (t > from && t < to) r.in.lean = -1;
      t += DT;
    };
  };
  it('lift the front wheel, count while they last and pay when it is down again', () => {
    const sim = start(1, 12);
    const r = sim.riders[0];
    const early = roll(sim, 2.4, back(0.1, 99), 12);
    expect(r.s.onR && !r.s.onF).toBe(true);
    expect(r.s.manual).toBeGreaterThan(1.3);
    expect(flows(early)).toHaveLength(0);
    const got = flows(roll(sim, 1, undefined, 12));
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ kind: 'manual', combo: 1 });
    expect(got[0].time).toBeGreaterThan(1.3);
    expect(r.s.manual).toBe(0);
    expect(r.s.onF).toBe(true);
  });
  it('are worth nothing when they are short, and nothing after a fall', () => {
    expect(flows(roll(start(1, 12), 2.5, back(0.2, 0.9), 12))).toHaveLength(0);
    const sim = start(1, 12);
    roll(sim, 2, back(0.1, 99), 12);
    crash(sim.riders[0], 8, 'tree', () => {});
    expect(sim.riders[0].s.manual).toBe(0);
    expect(flows(roll(sim, 4, undefined, 12))).toHaveLength(0);
  });
  it('steer worse than two wheels', () => {
    const lean = (back: number) => {
      const sim = start(1, 12);
      roll(sim, 1.6, (r) => (r.in.lean = back), 12);
      roll(sim, 0.5, (r) => Object.assign(r.in, { lean: back, steer: 0.8 }), 12);
      return sim.riders[0].s.roll;
    };
    expect(lean(-1)).toBeLessThan(lean(0) * 0.8);
  });
  it('are worth less each time', () => {
    const sim = start(1, 12);
    const r = sim.riders[0];
    const at = [];
    for (let k = 0; k < 3; k++) {
      put(sim, r, S, 0, 12);
      r.combo = r.comboT = 0;
      at.push(...flows([...roll(sim, 2.2, back(0.1, 99), 12), ...roll(sim, 0.6, undefined, 12)], 'manual'));
    }
    const each = at.map((e) => e.points / e.time);
    expect(each).toHaveLength(3);
    expect(each[1]).toBeLessThan(each[0]);
    expect(each[2]).toBeLessThan(each[1]);
  });
});

describe('close calls', () => {
  /** past a trunk beside the straight, the only one there; `gap` metres of air between it and the shoulder */
  const past = (gap: number, v = 16, times = 1) => {
    const sim = start(1, v);
    const p = ground.point(0, S + 14, 0, { x: 0, y: 0, z: 0, yaw: 0 });
    const o = { kind: 'cyl' as const, x: p.x + Math.cos(p.yaw) * (gap + 0.6), y: p.y - 1, z: p.z - Math.sin(p.yaw) * (gap + 0.6), r: 0.3, h: 9, mat: 'wood' as const };
    const real = ground.eachSolid;
    ground.eachSolid = (x, z, fn) => {
      if (Math.hypot(o.x - x, o.z - z) < 2.5) fn(o, 9999);
    };
    const got: GameEvent[] = [];
    try {
      for (let k = 0; k < times; k++) {
        put(sim, sim.riders[0], S, 0, v);
        got.push(...roll(sim, 1.7, undefined, v));
      }
    } finally {
      ground.eachSolid = real;
    }
    return got;
  };
  it('pay for a gap of a hand, on the side where it was', () => {
    const got = flows(past(0.25));
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ kind: 'close', side: -1 });
  });
  it('do not pay for a metre, for going slowly or for touching it', () => {
    expect(flows(past(1.1))).toHaveLength(0);
    expect(flows(past(0.25, 9))).toHaveLength(0);
    const hit = past(-0.25);
    expect(hit.some((e) => e.t === 'clip' || e.t === 'crash')).toBe(true);
    expect(flows(hit)).toHaveLength(0);
  });
  it('never pay twice for the same tree', () => expect(flows(past(0.25, 16, 4))).toHaveLength(1));
});

describe('the chain', () => {
  it('counts tricks and good riding together, runs out, and ends with a fall', () => {
    const sim = start(1, 10);
    const r = sim.riders[0];
    const got: GameEvent[] = [];
    const emit = (e: GameEvent) => got.push(e);
    r.combo = 1;
    r.comboT = 3;
    link(r, 'berm', 100, 0.05, emit);
    link(r, 'close', 100, 0.05, emit);
    expect(flows(got).map((e) => [e.combo, e.points])).toEqual([[2, 110], [3, 120]]);
    expect(r.comboT).toBe(FLOW.chain);
    roll(sim, 1, undefined, 10);
    expect(r.comboT).toBeCloseTo(FLOW.chain - 1, 1);
    r.comboT = 0.1;
    roll(sim, 0.2, undefined, 10);
    expect(r.combo).toBe(0);
    link(r, 'berm', 100, 0.05, emit);
    crash(r, 8, 'tree', emit);
    expect([r.combo, r.comboT]).toEqual([0, 0]);
  });
  it('grows, but not for ever', () => {
    expect(chainGain(1)).toBe(1);
    expect(chainGain(4)).toBeCloseTo(1.3);
    expect(chainGain(500)).toBe(2);
  });
  it('gives computer riders the points and nothing else', () => {
    const sim = new Sim(w, { mode: 'race', difficulty: 1, fighting: false, seed: 1, riders: ['bot', 'human'] }, ground);
    const [bot, me] = sim.riders;
    for (const r of [bot, me]) {
      r.s.boost = 0.2;
      link(r, 'berm', 100, 0.05, () => {});
    }
    expect([bot.s.score, me.s.score]).toEqual([100, 100]);
    expect(bot.s.boost).toBe(0.2);
    expect(me.s.boost).toBeCloseTo(0.25);
  });
});

it('gives nothing to somebody who stands still or rides in circles', () => {
  const sim = start(1, 6);
  const r = sim.riders[0];
  expect(flows(roll(sim, 4, () => Object.assign(r.in, { throttle: 0, brake: 1, steer: 0, lean: -1 }), 6))).toHaveLength(0);
  const b = r.s.boost;
  put(sim, r, 60, 0, 8);
  const round = roll(sim, 8, () => Object.assign(r.in, { throttle: 1, steer: 1 }), 9);
  expect(flows(round)).toHaveLength(0);
  expect(r.s.boost).toBeLessThan(b + 0.2);
});
