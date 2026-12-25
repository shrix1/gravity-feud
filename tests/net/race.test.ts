/** A whole race with eight people and the numbers that decide whether the free plan is enough. */
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { Player, until, wait } from './player.ts';
import { startServer, type TestServer } from './server.ts';

// several builders share this machine
vi.setConfig({ testTimeout: 25000, hookTimeout: 40000 });

let srv: TestServer;
beforeAll(async () => {
  srv = await startServer(48820, { countdown: 1500, results: 1500 });
}, 20000);
afterAll(() => srv?.stop());

test('eight people: lobby, loading, countdown, 20 s of racing, finishes, results, lobby', async () => {
  const all = Array.from({ length: 8 }, (_, i) => new Player(srv.base, `Rider ${i + 1}`));
  try {
    const { code } = await all[0].net.create({ public: false });
    for (const p of all.slice(1)) await p.net.join(code);
    all.forEach((p, i) => {
      p.autoLoad = false;
      p.speed = 20 + i * 0.2;
      p.length = 11 + 20 * 20;
      p.net.setReady(true);
    });
    await until('all ready', () => all[0].net.room!.players.every((q) => q.ready));
    all[0].net.start();
    await until('loading everywhere', () => all.every((p) => p.start && p.net.room!.phase === 'loading'));
    // everybody sees the same grid
    const grid = all[0].start!.slots.map((s) => s.name).join();
    for (const p of all) {
      expect(p.start!.slots.map((s) => s.name).join()).toBe(grid);
      expect(p.start!.slots.filter((s) => s.kind === 'human').map((s) => s.slot)).toEqual([p.start!.slot]);
      expect(p.start!.seed).toBe(all[0].start!.seed);
    }
    expect(new Set(all.map((p) => p.start!.slot)).size).toBe(8);
    for (const p of all.slice(1)) p.load();
    await wait(200);
    expect(all[0].net.phase).toBe('loading');
    all[0].load();
    await until('GO time', () => all.every((p) => p.net.goTime !== null));
    expect(new Set(all.map((p) => p.net.goTime)).size).toBe(1);
    await until('racing', () => all.every((p) => p.net.phase === 'racing'));
    const spread = all.map((p) => p.net.raceTime());
    expect(Math.max(...spread) - Math.min(...spread)).toBeLessThan(0.05);

    await wait(1500);
    const before = all.map((p) => ({ ...p.net.traffic }));
    const t0 = performance.now();
    let far = 0;
    let seen = 0;
    let calm = t0;
    let stall = 0;
    let last = t0;
    while (performance.now() - t0 < 15000) {
      await wait(20);
      // on a busy machine this process or the server may stand still for a while: that says nothing about the network code, so
      // distances only count when both have run smoothly for the last 0.7 s
      const now = performance.now();
      const quiet = Math.max(now - last, ...all.map((p) => now - (p.net as unknown as { heard: number }).heard));
      last = now;
      stall = Math.max(stall, quiet);
      if (quiet > 130) calm = now;
      if (now - calm < 700) continue;
      for (const p of all)
        for (const q of all) {
          if (p === q) continue;
          const a = p.states[q.start!.slot];
          const b = q.me();
          far = Math.max(far, Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z));
          seen++;
        }
    }
    const sec = (performance.now() - t0) / 1000;
    const rate = (k: 'out' | 'outBytes' | 'in' | 'inBytes') => all.reduce((n, p, i) => n + p.net.traffic[k] - before[i][k], 0) / all.length / sec;
    const up = rate('out');
    // everybody is shown where they were at most a fifth of a second ago
    expect(seen, `standstill of ${stall.toFixed(0)} ms: the machine is too busy to judge`).toBeGreaterThan(1000);
    expect(far).toBeLessThan(21.4 * 0.22);
    expect(up).toBeGreaterThan(stall < 300 ? 11 : 6);
    expect(up).toBeLessThan(15);

    await until('results', () => all.every((p) => p.results), 9000);
    const list = all[0].results!;
    expect(list.map((r) => r.place)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    // the times are the ones ridden, to the millisecond (a stand-still of this process makes some riders notice the line late)
    const ridden = [...all].sort((a, b) => a.finished - b.finished);
    expect(list.map((r) => r.name)).toEqual(ridden.map((p) => p.name));
    list.forEach((r, i) => {
      expect(Math.abs(r.time - ridden[i].finished)).toBeLessThan(0.002);
      expect(r.time).toBeGreaterThan(400 / ridden[i].speed - 0.001);
      expect(r.human).toBe(true);
      expect(r.topSpeed).toBeGreaterThan(19);
    });
    for (const p of all) expect(p.results).toEqual(list);
    const finish = all[3].events.filter((e) => e.t === 'finish');
    expect(finish.length).toBe(8);
    await until('lobby again', () => all.every((p) => p.net.room!.phase === 'lobby'), 4000);
    expect(all[0].net.room!.players.every((q) => !q.ready)).toBe(true);

    // what a race costs on the free plan
    const race = 145;
    const awake = race + 15;
    const messages = up * 8 * race + 8 * 40;
    const requests = messages / 20 + 8 * 2 + 10;
    const byRequests = 100000 / requests;
    const byDuration = 13000 / (awake * 0.128);
    console.log(
      `per client while racing: up ${up.toFixed(1)} msg/s ${(rate('outBytes') / 1000).toFixed(2)} kB/s, down ${rate('in').toFixed(1)} msg/s ${(rate('inBytes') / 1000).toFixed(2)} kB/s; ` +
        `farthest behind ${far.toFixed(1)} m of ${seen} looks (longest standstill ${stall.toFixed(0)} ms); ${race} s race with 8 people: ${Math.round(messages)} messages = ${Math.round(requests)} requests; ` +
        `free plan per day: ${Math.floor(byRequests)} such races by requests, ${Math.floor(byDuration)} by duration`,
    );
    // the second race works like the first
    for (const p of all) p.autoLoad = true;
    all[0].net.start();
    await until('second race', () => all.every((p) => p.races === 2 && p.net.goTime !== null));
  } finally {
    for (const p of all) p.quit();
  }
}, 45000);
