/** The real simulation on both ends, wired up the way src/net/client.ts tells the game to do it. */
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { newBrain } from '../../shared/ai.ts';
import { placeRider } from '../../shared/bike.ts';
import { Ground } from '../../shared/ground.ts';
import { Sim } from '../../shared/race.ts';
import { TRACKS } from '../../shared/tracks/index.ts';
import { RiderMode, type BikeState, type GameEvent } from '../../shared/types.ts';
import { buildWorld, type World } from '../../shared/world.ts';
import { NetClient } from '../../src/net/client.ts';
import { look, until, wait } from './player.ts';
import { startServer, type TestServer } from './server.ts';

// several builders share this machine
vi.setConfig({ testTimeout: 25000, hookTimeout: 40000 });

let srv: TestServer;
let world: World;
beforeAll(async () => {
  srv = await startServer(48810, { countdown: 1200, grace: 500 });
  world = buildWorld(TRACKS[0]);
}, 30000);
afterAll(() => srv?.stop());

/** What Sim would need as methods: see docs/NETWORK.md, "Handing riders over". */
function takeOver(sim: Sim, i: number, last: BikeState | null) {
  const r = sim.riders[i];
  sim.remote[i] = false;
  if (sim.opts.riders[i] !== 'human') {
    sim.opts.riders[i] = 'bot';
    sim.brains[i] ??= newBrain(i, sim.opts.difficulty, sim.opts.seed);
    r.assist = 0.85;
  }
  if (last) {
    placeRider(r, sim.ground, last.x, last.z, last.yaw);
    Object.assign(r.s, last, { id: i });
  }
  if (r.s.mode === RiderMode.WAIT && sim.phase === 'race') r.s.mode = RiderMode.RIDE;
}

class Game {
  net: NetClient;
  sim: Sim | null = null;
  seen: GameEvent[] = [];
  taken = 0;
  worst = 0;
  timer: ReturnType<typeof setInterval>;
  constructor(name: string) {
    this.net = new NetClient({ base: srv.base, look: () => look(name), settings: () => ({ bots: 4, difficulty: 2 }), storage: null });
    this.net.onRace((start) => {
      const sim = new Sim(world, { mode: 'race', difficulty: start.difficulty, fighting: start.fighting, seed: start.seed, riders: start.slots.map((s) => s.kind), names: start.slots.map((s) => s.name) }, new Ground(world));
      start.slots.forEach((s, i) => (sim.remote[i] = !s.mine));
      // nobody holds the controller in a test
      sim.brains[start.slot] = newBrain(start.slot, 2, start.seed);
      this.sim = sim;
      this.net.reportLoaded({ length: world.finishS });
    });
    this.net.onGo(() => this.sim!.startCountdown(-this.net.raceTime()));
    this.net.onTakeOver((slots, last) => slots.forEach((i, k) => (this.taken++, takeOver(this.sim!, i, last[k]))));
    this.net.onRelease((slots) => slots.forEach((i) => (this.sim!.remote[i] = true)));
    this.net.onEvent((e) => {
      this.seen.push(e);
      if (e.t === 'hit' && this.net.owns(e.id)) this.sim!.takeHit(e.id, e.by, e.weapon, e.side);
      else if (e.t === 'hit' && this.net.owns(e.by) && e.down) this.sim!.reward(e.by, e.weapon, true);
    });
    this.timer = setInterval(() => this.frame(), 16);
  }
  frame() {
    const { sim, net } = this;
    if (!sim || net.goTime === null) return;
    for (const r of sim.riders) if (sim.remote[r.s.id]) net.sample(r.s.id, r.s);
    for (let n = 0; sim.time < net.raceTime() && n < 40; n++) sim.step();
    for (const e of sim.takeEvents()) net.sendEvent(e);
    net.sendStates(sim.riders.map((r) => r.s), sim.time);
  }
}

test('two games, four bots, one mountain', async () => {
  const a = new Game('Asha');
  const b = new Game('Ben');
  try {
    const { code } = await a.net.create({ public: false });
    await b.net.join(code);
    a.net.start();
    await until('racing', () => a.net.phase === 'racing' && b.net.phase === 'racing', 8000);
    await wait(1000);
    let far = 0;
    const end = performance.now() + 9000;
    let last = performance.now();
    let calm = last;
    while (performance.now() < end) {
      await wait(50);
      // as in race.test.ts: a standstill of the machine is not the network's fault
      const now = performance.now();
      if (Math.max(now - last, ...[a, b].map((g) => now - (g.net as unknown as { heard: number }).heard)) > 180) calm = now;
      last = now;
      if (now - calm < 700) continue;
      for (let i = 0; i < 6; i++) {
        const [p, q] = [a, b].map((g) => g.sim!.riders[i].s);
        for (const v of Object.values(p)) if (typeof v === 'number') expect(Number.isFinite(v)).toBe(true);
        // compare like with like: a respawn arrives a moment later
        if (p.mode <= RiderMode.AIR && q.mode <= RiderMode.AIR) far = Math.max(far, Math.hypot(p.x - q.x, p.z - q.z));
      }
    }
    const events = b.seen.reduce<Record<string, number>>((n, e) => ((n[e.t] = (n[e.t] ?? 0) + 1), n), {});
    console.log(`farthest apart on the two screens: ${far.toFixed(1)} m; events seen by the guest: ${JSON.stringify(events)}`);
    expect(a.sim!.riders.every((r) => r.s.progress > 60)).toBe(true);
    // 0.2 s at racing speed
    expect(far).toBeLessThan(12);
    expect(events.takeoff ?? 0).toBeGreaterThan(0);

    // the host goes: Ben's machine rides on with five more riders
    const before = b.sim!.riders.map((r) => r.s.progress);
    clearInterval(a.timer);
    a.net.leave();
    await until('taken over', () => b.taken === 5);
    await wait(2500);
    b.sim!.riders.forEach((r, i) => {
      expect(r.s.progress, `rider ${i}`).toBeGreaterThan(before[i] + 8);
      expect(Number.isFinite(r.s.y)).toBe(true);
    });
  } finally {
    for (const g of [a, b]) {
      clearInterval(g.timer);
      g.net.leave();
    }
  }
}, 40000);
