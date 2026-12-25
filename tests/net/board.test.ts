import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import type { BoardEntry } from '../../shared/protocol.ts';
import { startServer, type TestServer } from './server.ts';

// several builders share this machine
vi.setConfig({ testTimeout: 25000, hookTimeout: 40000 });

let srv: TestServer;
beforeAll(async () => {
  srv = await startServer(48880);
}, 20000);
afterAll(() => srv?.stop());

let caller = 0;
const send = async (track: string, b: Record<string, unknown>, ip = `10.0.0.${++caller % 250}`) => {
  const r = await fetch(`${srv.base}/api/board/${track}`, { method: 'POST', headers: { 'CF-Connecting-IP': ip }, body: JSON.stringify({ player: 'p'.repeat(20), name: 'Asha', time: 140000, difficulty: 1, mode: 'race', floor: 90000, ...b }) });
  return { status: r.status, ...((await r.json()) as { rank?: number; best?: number; improved?: boolean; error?: string }) };
};
const top = async (track: string, player = '') => ((await (await fetch(`${srv.base}/api/board/${track}?player=${player}`)).json()) as { list: BoardEntry[] }).list;

test('one entry per player, best time wins, ghosts belong to it', async () => {
  const bytes = crypto.getRandomValues(new Uint8Array(64 * 1024));
  const ghost = Buffer.from(bytes).toString('base64');
  expect(await send('blackpine', { ghost, name: 'A<b>sha\u202e' })).toMatchObject({ status: 200, rank: 1, best: 140000, improved: true });
  const [first] = await top('blackpine', 'p'.repeat(20));
  expect(first).toMatchObject({ name: 'Absha', time: 140000, me: true, difficulty: 1, mode: 'race' });
  expect(JSON.stringify(await top('blackpine'))).not.toContain('pppp');
  const g = await fetch(`${srv.base}/api/ghost/${first.ghost}`);
  expect(new Uint8Array(await g.arrayBuffer())).toEqual(bytes);
  expect(await send('blackpine', { time: 150000 })).toMatchObject({ best: 140000, improved: false });
  expect(await send('blackpine', { time: 130000.4 })).toMatchObject({ best: 130000, improved: true });
  // the better run came without a ghost: the old one is gone
  expect((await fetch(`${srv.base}/api/ghost/${first.ghost}`)).status).toBe(404);
  expect(await top('blackpine')).toHaveLength(1);
});

test('top twenty', async () => {
  for (let i = 0; i < 24; i++) await send('hill', { player: `player-number-${100 + i}`, time: 200000 - i * 1000, ghost: 'AAAA' });
  const list = await top('hill');
  expect(list).toHaveLength(20);
  expect(list.map((e) => e.time)).toEqual([...list.map((e) => e.time)].sort((a, b) => a - b));
  expect(list[0]).toMatchObject({ rank: 1, time: 177000, me: false });
  expect((await send('hill', { player: 'somebody-very-slow', time: 900000 })).rank).toBeNull();
  expect(await top('elsewhere')).toEqual([]);
});

test('nonsense is refused', async () => {
  expect((await send('blackpine', { time: 80000 })).status).toBe(422);
  expect((await send('blackpine', { time: 30000, floor: 0 })).status).toBe(422);
  for (const b of [{ time: 'fast' }, { player: 'x' }, { player: "a' OR 1=1 --aaaaaaaa" }, { difficulty: 7 }, { mode: 'free' }, { ghost: '!!!' }, { ghost: 5 }, { ghost: 'A'.repeat(90000) }]) expect((await send('blackpine', b)).status, JSON.stringify(b).slice(0, 60)).toBe(400);
  expect((await send('blackpine', { ghost: 'A'.repeat(120000) })).status).toBe(400);
  expect((await send('Bad%20Track', {})).status).toBe(404);
  expect((await fetch(`${srv.base}/api/board/blackpine`, { method: 'POST', body: 'not json' })).status).toBe(400);
});

test('rate limit', async () => {
  const s: number[] = [];
  for (let i = 0; i < 16; i++) s.push((await send('blackpine', {}, '10.9.9.9')).status);
  expect(s.filter((v) => v === 200).length).toBe(12);
  expect(s.at(-1)).toBe(429);
});
