/** People drop out, come back, reload the page and look at other tabs in the middle of a race. */
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest';
import { Player, until, wait } from './player.ts';
import { startServer, type TestServer } from './server.ts';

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

const bag = (): Storage => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) } as Storage;
};

/** a race that is on, with bots */
async function racing(names: string[], bots: number, length = 5000, setup = (_: Player) => {}): Promise<Player[]> {
  const list = names.map((n) => new Player(srv.base, n, bag()));
  all.push(...list);
  const { code } = await list[0].net.create({ public: false });
  for (const p of list.slice(1)) await p.net.join(code);
  list[0].net.configure({ bots });
  for (const p of list) {
    p.length = length;
    setup(p);
  }
  list[0].net.start();
  await until('racing', () => list.every((p) => p.net.phase === 'racing'), 6000);
  await wait(500);
  return list;
}
const slotOf = (p: Player) => p.start!.slot;
const botsOf = (p: Player) => p.start!.slots.filter((s) => !s.human).map((s) => s.slot);

test('the host rides the bots and everybody sees them', async () => {
  const [a, b] = await racing(['Asha', 'Ben'], 3);
  const bots = botsOf(a);
  expect(bots.length).toBe(3);
  for (const i of bots) {
    expect(a.net.owns(i)).toBe(true);
    expect(b.net.owns(i)).toBe(false);
    expect(b.states[i].progress).toBeGreaterThan(12);
    expect(b.start!.slots[i].name).toBe(a.start!.slots[i].name);
  }
});

test('host leaves mid-race: bots and bike go on from where they were', async () => {
  const [a, b, c] = await racing(['Asha', 'Ben', 'Cleo'], 2);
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
  const [a, b] = await racing(['Asha', 'Ben'], 1);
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
  const [a, b] = await racing(['Asha', 'Ben'], 0);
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
  const [a, b] = await racing(['Asha', 'Ben'], 1);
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

test('gone for good: the seat is given up, the race goes on and ends', async () => {
  const [a, b, c] = await racing(['Asha', 'Ben', 'Cleo'], 0, 11 + 20 * 12);
  c.kill();
  await until('seat given up', () => a.net.room!.players.length === 2, 16000);
  await until('results', () => a.results && b.results, 16000);
  expect(a.results!.length).toBe(3);
  expect(a.results!.slice(0, 2).every((r) => r.time > 11.5 && r.time < 13)).toBe(true);
  // whoever left the race did not finish it, whatever the stand-in did
  expect(a.results![2]).toMatchObject({ name: 'Cleo', time: 0 });
}, 25000);

test('a finish claimed too early does not block the real one after a change of riders', async () => {
  const [a, b] = await racing(['Asha', 'Ben'], 0, 11 + 20 * 11);
  const slot = slotOf(b);
  b.net.sendEvent({ t: 'finish', id: slot, place: 1, time: 0.5 });
  await wait(300);
  const n = b.net as unknown as { open: () => Promise<void> };
  const open = n.open;
  n.open = () => Promise.reject(new Error('no network'));
  b.cut();
  await until('stand-in', () => a.taken.length);
  n.open = open;
  await until('back', () => b.taken.length);
  await until('results', () => a.results, 20000);
  const ben = a.results!.find((r) => r.name === 'Ben')!;
  expect(ben.time).toBeGreaterThan(11);
  expect(b.events.some((e) => e.t === 'finish' && e.id === slot)).toBe(true);
});

test("host's tab in the background: somebody else takes the bots", async () => {
  const [a, b] = await racing(['Asha', 'Ben'], 2);
  a.running = false;
  await until('bots move', () => b.taken.length, 4000);
  expect([...b.taken[0].slots].sort()).toEqual(botsOf(b));
  expect(b.net.owns(slotOf(a))).toBe(false);
  await until('released', () => a.released.length);
});

test('a player who never loads does not hold up the others', async () => {
  const [a, b] = await racing(['Asha', 'Ben'], 0, 5000, (p) => (p.autoLoad = p.name !== 'Ben'));
  const slot = slotOf(b);
  await until('stand-in', () => a.net.owns(slot));
  expect(b.taken).toEqual([]);
  b.load();
  await until('Ben may ride', () => b.taken.length);
  expect(b.net.owns(slot)).toBe(true);
});

test('45 s rule: whoever is too slow is listed without a time', async () => {
  const [a, b] = await racing(['Asha', 'Ben'], 1, 11 + 20 * 11, (p) => p.name === 'Ben' && (p.speed = 7));
  await until('results', () => a.results && b.results, 16000);
  const [one, two, three] = a.results!;
  expect([one.time, two.time].every((t) => t > 10.5 && t < 12)).toBe(true);
  expect(three).toMatchObject({ name: 'Ben', time: 0, place: 3 });
}, 25000);
