/** The rules of the game without any picture: courses, physics, obstacles, fights, results. */
import { beforeAll, describe, expect, it } from 'vitest';
import { newBrain, think } from '../../shared/ai.ts';
import { DT, placeRider } from '../../shared/bike.ts';
import { hazardPose, gustPush, newPose } from '../../shared/hazards.ts';
import { mulberry32 } from '../../shared/math.ts';
import { LAST_CALL, Sim } from '../../shared/race.ts';
import { TRACKS } from '../../shared/tracks/index.ts';
import { RiderMode, Trick, Weapon } from '../../shared/types.ts';
import { buildWorld, type World } from '../../shared/world.ts';
import { defaultControls, InputManager } from '../../src/input/input.ts';
import { Human, lineTimes, PEOPLE } from '../../tools/human.ts';

/** Every rule for one mountain. One test file per mountain calls this, so that they run side by side. */
export function rules(id: string) {
const def = TRACKS.find((t) => t.id === id)!;
let w: World;
beforeAll(() => {
  w = buildWorld(def);
}, 30000);

const race = (o: { seed?: number; difficulty?: 0 | 1 | 2 | 3; fighting?: boolean; riders?: ('human' | 'bot')[] } = {}) =>
  new Sim(w, { mode: 'race', difficulty: o.difficulty ?? 2, fighting: o.fighting ?? true, seed: o.seed ?? 1, riders: (o.riders ?? Array(8).fill('bot')) as never });
const run = (s: Sim, seconds: number, each?: () => void) => {
  for (let i = 0; i < seconds * 120 && s.phase !== 'over'; i++) {
    each?.();
    s.step();
  }
};
const sane = (s: Sim) => s.riders.every((r) => Number.isFinite(r.s.x + r.s.y + r.s.z + r.s.vx + r.s.vy + r.s.vz + r.s.yaw + r.s.progress));

describe(`${id}: the course`, () => {
  it('has a start, a finish and gates in between', () => {
    const arches = def.segs.flatMap((s) => s.f ?? []).filter((f) => f.k === 'arch') as { label: string }[];
    expect(arches.filter((a) => a.label === 'start')).toHaveLength(1);
    expect(arches.filter((a) => a.label === 'finish')).toHaveLength(1);
    expect(arches.filter((a) => a.label === 'check').length).toBeGreaterThanOrEqual(3);
    expect(w.finishS).toBeGreaterThan(2000);
  });
  it('goes down, and never climbs for long', () => {
    const L = w.lines[0];
    expect(L.h[0] - L.h[L.n - 1]).toBeGreaterThan(300);
    let climb = 0;
    let worst = 0;
    for (let i = 1; i < L.n; i++) {
      climb = Math.max(0, climb + L.h[i] - L.h[i - 1]);
      worst = Math.max(worst, climb);
    }
    expect(worst).toBeLessThan(9);
  });
  it('has shortcuts that start and end on the main trail', () => {
    expect(w.lines.length).toBeGreaterThanOrEqual(3);
    const M = w.lines[0];
    for (const L of w.lines.slice(1)) {
      for (const [k, s] of [[0, L.from], [L.n - 1, L.to]] as const) {
        const i = Math.round(s * 2);
        expect(Math.hypot(L.x[k] - M.x[i], L.z[k] - M.z[i])).toBeLessThan(M.w[i]);
      }
      expect(L.length).toBeLessThan(L.to - L.from + 30);
    }
  });
  it('has shortcuts that are worth it for whoever rides them well, and trap nobody', () => {
    const alone = () => race({ riders: ['human'], fighting: false });
    for (const L of w.lines.slice(1)) {
      const [short, main] = (['shortcut', 'main'] as const).map((by) => lineTimes(w, L.id, by, 12, alone));
      expect(Math.max(...short.map((q) => q.time)), `slowest on ${L.name}`).toBeLessThan(44);
      // the second best of twelve
      expect(short[1].time, L.name).toBeLessThan(main[1].time + 0.2);
      // risky, not hopeless
      expect(short.reduce((a, q) => a + q.falls, 0) / 12, `falls on ${L.name}`).toBeLessThan(1.3);
    }
  }, 40000);
  it('has no tree or stone standing in the riding line', () => {
    const L = w.lines[0];
    // walls under a roof that is ridden over do not count
    const roofs = w.decks.filter((d) => d.open).flatMap((d) => d.pts.map((p) => ({ ...p, hw: d.hw })));
    const under = (q: { x: number; y: number; z: number; h?: number }) => roofs.some((p) => Math.hypot(p.x - q.x, p.z - q.z) < p.hw + 0.6 && q.y + (q.h ?? 0) < p.y + 0.3);
    for (let i = 0; i < L.n; i += 2)
      for (const q of w.solids) {
        if (q.kind !== 'cyl' || Math.abs(q.x - L.x[i]) > 3 || Math.abs(q.z - L.z[i]) > 3 || under(q as never)) continue;
        expect(Math.hypot(q.x - L.x[i], q.z - L.z[i]) - q.r).toBeGreaterThan(0.6);
      }
  });
  it('has moving or breakable obstacles of its own', () => {
    expect(w.hazards.length).toBeGreaterThanOrEqual(3);
  });
});

describe(`${id}: racing`, () => {
  it('brings all eight riders home in a believable time, on every difficulty', () => {
    const best: number[] = [];
    for (const difficulty of [0, 3] as const) {
      const s = race({ difficulty, seed: 5 });
      s.startCountdown(0.1);
      let ok = true;
      run(s, 260, () => (ok &&= sane(s)));
      expect(ok).toBe(true);
      const t = s.riders.map((r) => r.s.finishTime).filter((q) => q > 0);
      expect(t.length).toBe(8);
      best.push(Math.min(...t));
      expect(Math.min(...t)).toBeGreaterThan(75);
      expect(Math.max(...t)).toBeLessThan(230);
      const res = s.results!;
      expect(res.map((r) => r.place)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
      for (let i = 1; i < 8; i++) expect(res[i].time).toBeGreaterThanOrEqual(res[i - 1].time);
    }
    expect(best[1]).toBeLessThan(best[0]);
  }, 40000);
  it('is the same race again with the same seed, and another one with another', () => {
    const go = (seed: number) => {
      const s = race({ seed });
      s.startCountdown(0.1);
      run(s, 25);
      return s.riders.map((r) => [r.s.x, r.s.y, r.s.z, r.s.balance]).flat();
    };
    const a = go(3);
    expect(go(3)).toEqual(a);
    expect(go(4)).not.toEqual(a);
  }, 20000);
  it('ends without somebody who has put the controller down', () => {
    const s = race({ riders: ['human', 'human', 'bot'] });
    s.startCountdown(0.1);
    run(s, 1);
    Object.assign(s.riders[0].s, { mode: RiderMode.FINISHED, finishTime: s.time });
    run(s, LAST_CALL - 1);
    expect(s.phase).toBe('race');
    run(s, 2);
    expect(s.phase).toBe('over');
    expect(s.results!.find((r) => r.id === 1)).toMatchObject({ time: 0, place: 3 });
  });
  it('survives a player who presses everything at random', () => {
    const s = race({ riders: ['human', 'human', 'human', 'human', 'bot', 'bot', 'bot', 'bot'], seed: 9 });
    s.startCountdown(0.1);
    const rnd = mulberry32(77);
    let k = 0;
    let ok = true;
    run(s, 90, () => {
      if (k++ % 18 === 0)
        for (const r of s.riders.slice(0, 4))
          Object.assign(r.in, { steer: rnd() * 2 - 1, lean: rnd() * 2 - 1, throttle: rnd(), brake: rnd() < 0.2 ? rnd() : 0, drift: rnd() < 0.2 ? 1 : 0, hop: rnd() < 0.3, boost: rnd() < 0.4, attackL: rnd() < 0.1, attackR: rnd() < 0.1, trick: rnd() < 0.4 ? Math.floor(rnd() * 24) : Trick.NONE, reset: rnd() < 0.01 });
      ok &&= sane(s);
    });
    expect(ok).toBe(true);
    // nobody falls through the world
    for (const r of s.riders) expect(r.s.y - w.hf.h(r.s.x, r.s.z)).toBeGreaterThan(-1.5);
  }, 30000);
  it('carries whoever forgets to hop over the gaps, if they come at a newcomer\'s speed', () => {
    for (const q of w.lines[0].shapes.filter((k) => k.k === 'gap'))
      for (const v of [20, 22, 25]) {
        const s = race({ riders: ['human'], fighting: false });
        s.startCountdown(0.05);
        run(s, 0.1);
        const r = s.riders[0];
        r.assist = 0.7;
        const p = s.ground.point(0, q.s0 - 2, 0, { x: 0, y: 0, z: 0, yaw: 0 });
        placeRider(r, s.ground, p.x, p.z, p.yaw);
        Object.assign(r.s, { vx: Math.sin(p.yaw) * v, vz: Math.cos(p.yaw) * v, vy: -v * 0.15, mode: RiderMode.RIDE });
        let how = '';
        for (let i = 0; i < 7 * 120 && !how; i++) {
          Object.assign(r.in, { throttle: r.s.speed < v ? 1 : 0, hop: false, steer: 0 });
          s.step();
          for (const e of s.takeEvents()) if (e.t === 'land' && e.airTime > 0.4) how = e.quality;
        }
        // fast and without a hop it may get rough, but nobody falls
        expect(v < 25 ? ['perfect', 'good'] : ['perfect', 'good', 'sketchy'], `${v} m/s at ${q.s0.toFixed(0)} m`).toContain(how);
        expect(r.t.s).toBeGreaterThan(q.s0 + q.up + q.top - 1);
      }
  }, 20000);
  it('puts a crashed rider back on the trail', () => {
    const s = race({ riders: ['human'], fighting: false });
    s.startCountdown(0.1);
    const b = newBrain(0, 2, 1);
    const pilot = () => s.phase === 'race' && think(b, s.riders[0], s.ground, s.riders, DT, s.time, false);
    run(s, 12, pilot);
    const r = s.riders[0].s;
    r.y += 26;
    r.vy = -4;
    let crashed = false;
    run(s, 9, () => {
      pilot();
      crashed ||= r.mode === RiderMode.CRASH;
    });
    expect(crashed).toBe(true);
    expect([RiderMode.RIDE, RiderMode.AIR]).toContain(r.mode);
    expect(r.speed).toBeGreaterThan(3);
  }, 20000);
});

/** Things everybody does on the first evening. The game's own input code turns the keys and the stick into riding. */
describe(`${id}: habits of new players`, () => {
  const down = (habit: 'W' | 'stick' | 'hop') => {
    const on: Record<string, (e: unknown) => void> = {};
    const input = new InputManager(defaultControls(), { addEventListener: (n: string, f: (e: unknown) => void) => (on[n] = f) } as never);
    const pad = { id: 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)', index: 0, connected: true, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0], buttons: Array.from({ length: 18 }, () => ({ pressed: false, touched: false, value: 0 })) };
    input.source = () => (habit === 'stick' ? [pad as never] : []);
    const press = (b: number, v: boolean) => Object.assign(pad.buttons[b], { value: v ? 1 : 0, pressed: v });
    const held = new Set<string>();
    const key = (code: string, v: boolean) => {
      if (v === held.has(code)) return;
      if (v) held.add(code);
      else held.delete(code);
      on[v ? 'keydown' : 'keyup']({ code, repeat: false, target: null, preventDefault() {} });
    };
    const s = race({ riders: [...Array(7).fill('bot'), 'human'], difficulty: 1, seed: 3 });
    const r = s.riders[7];
    r.assist = 0.7;
    const who = new Human(habit === 'stick' ? PEOPLE.regularPad : PEOPLE.regularKeys, 3);
    let late = 0;
    let falls = 0;
    s.startCountdown(1);
    for (let f = 0; f < 240 * 60 && r.s.finishTime === 0; f++) {
      if (s.phase === 'race') {
        const q = who.think(r, w, s.ground);
        key('KeyA', q.key < 0);
        key('KeyD', q.key > 0);
        key('KeyS', q.brake);
        key('KeyW', !q.brake);
        // lets go of hop a third of a second after the lip
        if (q.hop) late = f + 20;
        key('Space', q.hop || (habit === 'hop' && f < late));
        // forward and to the side at once: the stick is at the rim
        pad.axes[0] = q.steer * 0.95;
        pad.axes[1] = -Math.sqrt(1 - pad.axes[0] ** 2);
        press(7, !q.brake);
        press(6, q.brake);
        press(0, q.hop);
      }
      input.poll(f / 60);
      input.takeMenu();
      input.read(habit === 'stick' ? 'pad:0' : 'kb1', r.in, r.s.mode === RiderMode.AIR, true);
      s.step();
      s.step();
      for (const e of s.takeEvents()) if (e.t === 'crash' && e.id === 7) falls++;
    }
    return { time: r.s.finishTime, falls };
  };
  for (const [habit, text] of [['W', 'never letting go of W'], ['stick', 'keeping the stick pushed forward'], ['hop', 'letting go of hop too late']] as const)
    it(`${text} gets you down without a pile of falls`, () => {
      const { time, falls } = down(habit);
      expect(time, `after ${falls} falls`).toBeGreaterThan(75);
      expect(time).toBeLessThan(215);
      expect(falls).toBeLessThanOrEqual(6);
    }, 30000);
});

describe(`${id}: obstacles`, () => {
  it('are in the same place at the same time on every machine', () => {
    for (const h of w.hazards)
      for (const t of [0, 3.7, 41.2, 99.9]) {
        const a = hazardPose(h, t, newPose());
        const b = hazardPose(h, t, { ...newPose(), x: 5, y: 6, turn: 9 });
        expect(b).toEqual(a);
      }
  });
  it('move without jumping about', () => {
    for (const h of w.hazards.filter((q) => q.kind === 'roller' || q.kind === 'swing')) {
      const a = newPose();
      const b = newPose();
      for (let t = 0; t < h.period * 2; t += DT) {
        hazardPose(h, t, a);
        hazardPose(h, t + DT, b);
        if (!a.on || !b.on || b.beat < a.beat - 1) continue;
        const v = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) / DT;
        if (v < 200) expect(v).toBeLessThan(30);
      }
    }
  });
  it('knock a rider down, or break', () => {
    for (const kind of ['roller', 'smash'] as const) {
      const n = w.hazards.findIndex((h) => h.kind === kind);
      if (n < 0) continue;
      const h = w.hazards[n];
      const s = race({ riders: ['human'], fighting: false });
      s.startCountdown(0.1);
      run(s, 1);
      const r = s.riders[0].s;
      let hit = false;
      for (let i = 0; i < 120 * 20 && !hit; i++) {
        const p = s.hazards[n];
        // stand right in its way
        const v = Math.hypot(p.vx, p.vz) || 1;
        if (p.on) Object.assign(r, { x: p.x + (p.vx / v) * 0.3, z: p.z + (p.vz / v) * 0.3 + (kind === 'smash' ? 0.2 : 0), y: kind === 'roller' ? p.y - h.r : p.y, vx: 0, vz: kind === 'smash' ? -6 : 0, vy: 0, progress: h.s, mode: RiderMode.RIDE });
        s.riders[0].grace = 0;
        s.step();
        hit = s.takeEvents().some((e) => (kind === 'roller' ? e.t === 'crash' || e.t === 'clip' : e.t === 'smash'));
      }
      expect(hit, `${kind} ${h.model}`).toBe(true);
      if (kind === 'smash') expect(s.smashed[n]).toBeGreaterThanOrEqual(0);
    }
  }, 20000);
  it('blows in gusts, only where the wind is', () => {
    for (const h of w.hazards.filter((q) => q.kind === 'gust')) {
      expect(gustPush(h, h.s - 40, 1)).toBe(0);
      let lo = 1e9;
      let hi = 0;
      for (let t = 0; t < h.period; t += 0.05) {
        const f = Math.abs(gustPush(h, h.s + h.b / 2, t));
        lo = Math.min(lo, f);
        hi = Math.max(hi, f);
      }
      expect(hi).toBeGreaterThan(lo * 3);
    }
  });
});

describe(`${id}: fighting`, () => {
  const pair = () => {
    const s = race({ riders: ['human', 'human'] });
    s.startCountdown(0.05);
    run(s, 0.2);
    const [a, b] = s.riders;
    const p = s.ground.point(0, 60, 0, { x: 0, y: 0, z: 0, yaw: 0 });
    for (const [r, d] of [[a, -0.55], [b, 0.55]] as const) {
      const q = s.ground.point(0, 60, d, { x: 0, y: 0, z: 0, yaw: 0 });
      Object.assign(r.s, { x: q.x, y: q.y, z: q.z, yaw: p.yaw, vx: Math.sin(p.yaw) * 9, vz: Math.cos(p.yaw) * 9, vy: -1, mode: RiderMode.RIDE, progress: 60 });
      r.grace = 0;
    }
    return { s, a, b };
  };
  it('a punch to the side where the rival rides lands and costs balance', () => {
    const { s, a, b } = pair();
    const before = b.s.balance;
    a.in.attackL = true;
    let hit = false;
    for (let i = 0; i < 60; i++) {
      s.step();
      hit ||= s.takeEvents().some((e) => e.t === 'hit' && e.id === 1 && e.by === 0);
      a.in.attackL = false;
    }
    expect(hit).toBe(true);
    expect(b.s.balance).toBeLessThan(before);
  });
  it('a punch into thin air hits nobody', () => {
    const { s, a } = pair();
    a.in.attackR = true;
    let hit = false;
    for (let i = 0; i < 60; i++) {
      s.step();
      hit ||= s.takeEvents().some((e) => e.t === 'hit');
      a.in.attackR = false;
    }
    expect(hit).toBe(false);
  });
  it('does nothing when fighting is switched off', () => {
    const s = race({ fighting: false, seed: 2 });
    s.startCountdown(0.1);
    let hits = 0;
    run(s, 40, () => (hits += s.takeEvents().filter((e) => e.t === 'hit').length));
    expect(hits).toBe(0);
  }, 20000);
  it('starts everybody with bare fists', () => {
    const { a, b } = pair();
    expect(a.s.weapon).toBe(Weapon.FIST);
    expect(b.s.weapon).toBe(Weapon.FIST);
  });
});

describe.runIf(id === 'rustback')('rustback: the chasm', () => {
  it('never traps anybody, however slowly they arrive', () => {
    for (const top of [4, 7, 12, 19]) {
      const s = race({ riders: ['human'], fighting: false });
      s.startCountdown(0.1);
      run(s, 0.3);
      const r = s.riders[0];
      const b = newBrain(0, 2, 5);
      const p = s.ground.point(0, 975, 0, { x: 0, y: 0, z: 0, yaw: 0 });
      Object.assign(r.s, { x: p.x, y: p.y, z: p.z, yaw: p.yaw, vx: Math.sin(p.yaw) * top, vz: Math.cos(p.yaw) * top, vy: 0 });
      let t = 0;
      while (r.s.progress < 1120 && t < 45) {
        think(b, r, s.ground, s.riders, DT, s.time, false);
        r.in.hop = r.in.boost = false;
        r.in.throttle = r.s.speed < top ? 1 : 0;
        r.in.brake = r.s.speed > top + 1 ? 0.8 : 0;
        s.step();
        t += DT;
      }
      expect(t, `${top} m/s`).toBeLessThan(45);
    }
  }, 20000);
});
}
