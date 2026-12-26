/** People drop out, come back, reload the page and look at other tabs in the middle of a race. */
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest';
import { botsOf, look, Player, racing, slotOf, until, wait } from './player.ts';
import { startServer, type TestServer } from './server.ts';
import { NetClient } from '../../src/net/client.ts';

// several builders share this machine
vi.setConfig({ testTimeout: 25000, hookTimeout: 40000 });

let srv: TestServer;
let all: Player[] = [];
beforeAll(async () => {
  srv = await startServer(48840, { countdown: 700, grace: 1000, keep: 9000, stall: 1200, afterFirst: 4000, results: 3000, loading: 2500 });
}, 20000);
afterEach(() => {
  for (const p of all) p.quit();
  all = [];
});
afterAll(() => srv?.stop());

const race = (names: string[], bots: number, length?: number, setup?: (p: Player) => void) => racing(srv.base, all, names, bots, length, setup);

test('the host rides the bots and everybody sees them', async () => {
  const [a, b] = await race(['Asha', 'Ben'], 3);
  const bots = botsOf(a);
  expect(bots.length).toBe(3);
  // looks arrive whole, bike set-up included
  expect(b.start!.slots[slotOf(a)].look).toEqual(look('Asha'));
  expect(b.start!.slots[bots[0]].look).toMatchObject({ tyres: 1, suspension: 1, rims: expect.stringMatching(/^#[0-9a-f]{6}$/) });
  for (const i of bots) {
    expect(a.net.owns(i)).toBe(true);
    expect(b.net.owns(i)).toBe(false);
    expect(b.states[i].progress).toBeGreaterThan(12);
    expect(b.start!.slots[i].name).toBe(a.start!.slots[i].name);
  }
});

test('host leaves mid-race: bots and bike go on from where they were', async () => {
  const [a, b, c] = await race(['Asha', 'Ben', 'Cleo'], 2);
  const mine = slotOf(a);
  const was = a.me().progress;
  a.quit();
  await until('take-over', () => b.taken.length);
  await until('Ben is host', () => b.net.room!.amHost);
  const got = b.taken[0];
  expect([...got.slots].sort()).toEqual([mine, ...botsOf(b)].sort());
  const at = got.last[got.slots.indexOf(mine)]!;
  expect(Math.abs(at.progress - was)).toBeLessThan(5);
  expect(at.vz).toBeGreaterThan(15);
  // Cleo never sees a rider stop or leap
  let last = c.states.map((s) => s.progress);
  for (let k = 0; k < 15; k++) {
    await wait(100);
    c.states.forEach((s, i) => {
      if (i === slotOf(c)) return;
      expect(s.progress - last[i], `rider ${i}`).toBeGreaterThan(0.3);
      expect(s.progress - last[i], `rider ${i}`).toBeLessThan(7);
    });
    last = c.states.map((s) => s.progress);
  }
});

test('a short hiccup changes nothing', async () => {
  const [a, b] = await race(['Asha', 'Ben'], 1);
  b.cut();
  a.cut();
  await until('both back', () => a.net.connected && b.net.connected);
  await wait(1300);
  expect([...a.taken, ...b.taken, ...a.released, ...b.released]).toEqual([]);
  expect(a.net.room!.amHost).toBe(true);
  expect(a.notes.join()).toContain('reconnecting');
  expect(a.states[slotOf(b)].progress).toBeGreaterThan(b.me().progress - 8);
  expect([a.races, b.races]).toEqual([1, 1]);
});

test('gone for longer: a stand-in rides, then the player gets the bike back by token', async () => {
  const [a, b] = await race(['Asha', 'Ben'], 0);
  const slot = slotOf(b);
  // no way back for a while
  const n = b.net as unknown as { open: () => Promise<void> };
  const open = n.open;
  n.open = () => Promise.reject(new Error('no network'));
  b.cut();
  await until('stand-in', () => a.taken.length);
  expect(a.taken[0].slots).toEqual([slot]);
  expect(a.net.room!.away).toEqual([b.start!.slots[slot].seat]);
  await wait(500);
  n.open = open;
  await until('back', () => b.taken.length, 12000);
  expect(b.taken[0].slots).toEqual([slot]);
  expect(a.released).toEqual([[slot]]);
  expect(b.taken[0].last[0]!.progress).toBeGreaterThan(a.taken[0].last[0]!.progress + 5);
  expect(b.races).toBe(1);
  expect(a.net.room!.away).toEqual([]);
});

test('reloading the page: same seat, same race, bike handed over when loaded', async () => {
  const [a, b] = await race(['Asha', 'Ben'], 1);
  const slot = slotOf(a);
  const store = (a.net as unknown as { storage: Storage }).storage;
  a.kill();
  const a2 = new Player(srv.base, 'Asha', store);
  all.push(a2);
  a2.autoLoad = false;
  const code = a2.net.unfinished;
  expect(code).toBe(b.net.room!.code);
  await a2.net.join(code!);
  await until('race again', () => a2.start);
  expect(a2.start).toMatchObject({ resumed: true, slot });
  await until('Ben rides for Asha', () => b.net.owns(slot));
  expect(a2.taken).toEqual([]);
  a2.load();
  await until('handed back', () => a2.taken.length);
  expect(a2.taken[0].slots).toContain(slot);
  expect(a2.taken[0].last[0]!.progress).toBeGreaterThan(12);
  await until('released', () => b.released.length);
  expect(b.net.owns(slot)).toBe(false);
});

test("host's tab in the background: somebody else takes the bots", async () => {
  const [a, b] = await race(['Asha', 'Ben'], 2);
  a.running = false;
  await until('bots move', () => b.taken.length, 4000);
  expect([...b.taken[0].slots].sort()).toEqual(botsOf(b));
  expect(b.net.owns(slotOf(a))).toBe(false);
  await until('released', () => a.released.length);
});

test('a second door that stays shut is no trouble: the first one opens, and after two times it is the only one', async () => {
  const dead = 'http://127.0.0.1:1';
  const { createServer } = await import('node:net');
  // takes the call and never says a word
  const mute = createServer((s) => void s.on('error', () => {}));
  const port = await new Promise<number>((r) => mute.listen(0, '127.0.0.1', () => r((mute.address() as { port: number }).port)));
  try {
    const client = (door: string) => new NetClient({ look: () => look('Dora'), base: srv.base, door, storage: null });
    const d = client(dead);
    const own = d as unknown as { door: string };
    for (const left of [dead, '', '']) {
      const r = await d.create({ public: false });
      expect(r.code).toMatch(/^[A-Z0-9]{4}$/);
      expect(own.door).toBe(left);
      d.leave();
    }
    // it does not answer: four seconds, not for ever
    const m = client(`http://127.0.0.1:${port}`);
    const t = performance.now();
    await m.create({ public: false });
    expect(performance.now() - t).toBeLessThan(6000);
    m.leave();
    // the same rooms behind both; and what the server refuses is refused once
    const g = client(srv.base.replace('127.0.0.1', 'localhost'));
    await expect(g.join('ZZZZ')).rejects.toThrow(/no room/i);
    // called off while it knocks: nothing goes on behind the player's back
    const c = client(`http://127.0.0.1:${port}`);
    const going = c.create({ public: false }).catch((e: Error) => e.message);
    await wait(400);
    c.leave();
    await going;
    expect(c.connected).toBe(false);
    expect(c.room).toBe(null);
  } finally {
    mute.close();
  }
});
