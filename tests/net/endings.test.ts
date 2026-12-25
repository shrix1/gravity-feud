/** How races end when somebody is missing, slow, or never got going. */
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest';
import { Player, racing, slotOf, until, wait } from './player.ts';
import { startServer, type TestServer } from './server.ts';

// several builders share this machine
vi.setConfig({ testTimeout: 25000, hookTimeout: 40000 });

let srv: TestServer;
let all: Player[] = [];
beforeAll(async () => {
  srv = await startServer(48850, { countdown: 700, grace: 1000, keep: 9000, stall: 1200, afterFirst: 4000, results: 3000, loading: 2500 });
}, 20000);
afterEach(() => {
  for (const p of all) p.quit();
  all = [];
});
afterAll(() => srv?.stop());

const race = (names: string[], bots: number, length?: number, setup?: (p: Player) => void) => racing(srv.base, all, names, bots, length, setup);

test('gone for good: the seat is given up, the race goes on and ends', async () => {
  const [a, b, c] = await race(['Asha', 'Ben', 'Cleo'], 0, 11 + 20 * 12);
  c.kill();
  await until('seat given up', () => a.net.room!.players.length === 2, 16000);
  await until('results', () => a.results && b.results, 16000);
  expect(a.results!.length).toBe(3);
  expect(a.results!.slice(0, 2).every((r) => r.time > 11.5 && r.time < 13)).toBe(true);
  // whoever left the race did not finish it, whatever the stand-in did
  expect(a.results![2]).toMatchObject({ name: 'Cleo', time: 0 });
}, 25000);

test('a finish claimed too early does not block the real one after a change of riders', async () => {
  const [a, b] = await race(['Asha', 'Ben'], 0, 11 + 20 * 11);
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

test('a player who never loads does not hold up the others', async () => {
  const [a, b] = await race(['Asha', 'Ben'], 0, 5000, (p) => (p.autoLoad = p.name !== 'Ben'));
  const slot = slotOf(b);
  await until('stand-in', () => a.net.owns(slot));
  expect(b.taken).toEqual([]);
  b.load();
  await until('Ben may ride', () => b.taken.length);
  expect(b.net.owns(slot)).toBe(true);
});

test('45 s rule: whoever is too slow is listed without a time', async () => {
  const [a, b] = await race(['Asha', 'Ben'], 1, 11 + 20 * 11, (p) => p.name === 'Ben' && (p.speed = 7));
  await until('results', () => a.results && b.results, 16000);
  const [one, two, three] = a.results!;
  expect([one.time, two.time].every((t) => t > 10.5 && t < 12)).toBe(true);
  expect(three).toMatchObject({ name: 'Ben', time: 0, place: 3 });
}, 25000);
