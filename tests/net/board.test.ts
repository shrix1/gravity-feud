import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import type { BoardEntry } from '../../shared/protocol.ts';
import { crude, publicName } from '../../server/names.ts';
import { startServer, type TestServer } from './server.ts';

// several builders share this machine
vi.setConfig({ testTimeout: 25000, hookTimeout: 40000 });

let srv: TestServer;
beforeAll(async () => {
  srv = await startServer(48880);
}, 20000);
afterAll(() => srv?.stop());

let caller = 0;
const send = async (track: string, b: Record<string, unknown>, ip = `10.0.0.${++caller % 250}`, base = srv.base) => {
  const r = await fetch(`${base}/api/board/${track}`, { method: 'POST', headers: { 'CF-Connecting-IP': ip }, body: JSON.stringify({ player: 'p'.repeat(20), name: 'Asha', time: 140000, difficulty: 1, mode: 'race', floor: 90000, ...b }) });
  return { status: r.status, ...((await r.json()) as { rank?: number; best?: number; improved?: boolean; error?: string }) };
};
const top = async (track: string, player = '', base = srv.base) => ((await (await fetch(`${base}/api/board/${track}?player=${player}`)).json()) as { list: BoardEntry[] }).list;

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

test('crude insults do not make it onto the list, ordinary names do', async () => {
  for (const n of ['Fuck', 'fuck you', 'FUCKYOU', 'xx_fuck_xx', 'Fuck3r 99', 'FuckDave', 'f.u.c.k', 'F U C K', 'fuuuuck', 'F\u00fcck', 'motherfucker', 'Cunt', 'nigger', 'N1gg3r', 'a55hole', 'ArseHole', 'big b1tch', 'sh1t', '$hithead', 'dickhead7', 'W4nker', 'faggot', '\uff26\uff35\uff23\uff2b']) expect(crude(n), n).toBe(true);
  for (const n of [
    'Rider 417', 'Dick', 'Dick van Dyke', 'Dickson', 'Hancock', 'Cockburn', 'Cox', 'Scunthorpe', 'Penistone', 'Fagg', 'Fagan', 'Faggin', 'Twatt', 'Slutsky', 'Raper', 'Therapist', 'Cunningham', 'Kunt', 'Fuchs', 'Phuc', 'B\u00edch', 'Fuk',
    'Kike', 'Coon', 'Nigel', 'Nigar', 'Niger', 'Gay', 'Randy', 'Fanny', 'Shital', 'Matsushita', 'Shih Tzu', 'Assaf', 'Cassidy', 'Bass Hole-in-One', 'Titus', 'Wang', 'Dong', 'Bitche', 'Spicer', 'Mike Hunt', 'A. S. Khan', '\u674e\u96f7', '\u041e\u043b\u044c\u0433\u0430',
  ]) expect(crude(n), n).toBe(false);
  expect(publicName('Asha', 7)).toBe('Asha');
  expect(['fuck', 'fuck', 'fuck'].map((n, i) => publicName(n, [417, undefined, 1.5][i]))).toEqual(['Rider 417', 'Rider', 'Rider']);
  await send('names', { name: 'FuckFace', number: 417 });
  await send('names', { name: 'Dick', number: 3, player: 'q'.repeat(20), time: 150000 });
  expect((await top('names')).map((e) => e.name)).toEqual(['Rider 417', 'Dick']);
});

test('without a key on the server nobody can change the list', async () => {
  await send('safe', {});
  const [e] = await top('safe');
  for (const method of ['DELETE', 'PATCH'])
    for (const Authorization of ['', 'Bearer ', 'Bearer undefined']) {
      const r = await fetch(`${srv.base}/api/board/safe`, { method, headers: Authorization ? { Authorization } : {}, body: JSON.stringify({ at: e.at, time: e.time, name: 'X' }) });
      expect([r.status, await r.json()]).toEqual([404, { error: 'Not found' }]);
    }
  expect(await top('safe')).toHaveLength(1);
});

test('the owner takes an entry off or gives it another name', async () => {
  const key = 'k'.repeat(64);
  const own = await startServer(48884, {}, { ADMIN_KEY: `${key}\n` });
  try {
    const add = (player: string, b: Record<string, unknown>) => send('hill', { player: player.repeat(20), ghost: 'AAAA', ...b }, undefined, own.base);
    const list = () => top('hill', '', own.base);
    const tidy = async (method: string, b: Record<string, unknown>, auth: string | null = `Bearer ${key}`) => {
      const r = await fetch(`${own.base}/api/board/hill`, { method, headers: auth === null ? {} : { Authorization: auth }, body: JSON.stringify(b) });
      return [r.status, await r.json()];
    };
    await add('a', { name: 'Too Fast', time: 91000 });
    await add('b', { name: 'Very Rude', time: 120000 });
    await add('c', { name: 'Asha', time: 130000 });
    const [cheat, rude] = await list();
    // no key, half a key, a longer one, the key without its word
    for (const auth of [null, '', `Bearer ${key.slice(1)}`, `Bearer ${key}k`, key, `Bearer ${'K'.repeat(64)}`]) expect((await tidy('DELETE', cheat as never, auth))[0]).toBe(401);
    expect(await list()).toHaveLength(3);
    expect(await tidy('DELETE', { at: cheat.at, time: cheat.time })).toEqual([200, { name: 'Too Fast', time: 91000 }]);
    expect((await fetch(`${own.base}/api/ghost/${cheat.ghost}`)).status).toBe(404);
    expect((await fetch(`${own.base}/api/ghost/${rude.ghost}`)).status).toBe(200);
    expect((await list()).map((e) => [e.rank, e.name])).toEqual([[1, 'Very Rude'], [2, 'Asha']]);
    // twice, by its rank, nonsense: nothing else goes
    expect((await tidy('DELETE', { at: cheat.at, time: cheat.time }))[0]).toBe(404);
    expect((await tidy('DELETE', { rank: 1 }))[0]).toBe(400);
    expect((await tidy('DELETE', { at: rude.at, time: cheat.time }))[0]).toBe(404);
    const as = { at: rude.at, time: rude.time };
    expect((await tidy('PATCH', { ...as, name: ' \u202e ' }))[0]).toBe(400);
    expect(await tidy('PATCH', { ...as, name: 'Rider 9' })).toEqual([200, { name: 'Rider 9', time: 120000 }]);
    expect(await tidy('PATCH', { ...as, name: 'Rider 10' })).toEqual([200, { name: 'Rider 10', time: 120000 }]);
    // it stays that way when the same player gets faster, until he sends another name
    await add('b', { name: 'Very Rude', time: 119000 });
    expect((await list()).map((e) => e.name)).toEqual(['Rider 10', 'Asha']);
    await add('b', { name: 'Bo', time: 118000 });
    await add('d', { name: 'Very Rude', time: 140000 });
    expect((await list()).map((e) => e.name)).toEqual(['Bo', 'Asha', 'Very Rude']);
  } finally {
    await own.stop();
  }
});
