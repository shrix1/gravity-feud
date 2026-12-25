import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest';
import { look, Player, Raw, newRoom, until, wait } from './player.ts';
import { startServer, type TestServer } from './server.ts';

// several builders share this machine
vi.setConfig({ testTimeout: 25000, hookTimeout: 40000 });

let srv: TestServer;
let all: Player[] = [];
const player = (name: string) => {
  const p = new Player(srv.base, name);
  all.push(p);
  return p;
};
beforeAll(async () => {
  srv = await startServer(48800, { autoStart: 1000, countdown: 600, keep: 1500, grace: 300 });
}, 20000);
afterEach(() => {
  for (const p of all) p.quit();
  all = [];
});
afterAll(() => srv?.stop());

test('health and static files', async () => {
  const h = (await (await fetch(`${srv.base}/api/health`)).json()) as { ok: boolean };
  expect(h.ok).toBe(true);
  expect(await (await fetch(`${srv.base}/anything`)).text()).toContain('game');
  expect((await fetch(`${srv.base}/api/nothing`)).status).toBe(404);
});

test('create, join by code, settings, ready flags', async () => {
  const a = player('Asha');
  const b = player('  Be\u202en<b>\n');
  const room = await a.net.create({ public: false });
  expect(room.code).toMatch(/^[BCDFGHJKMNPRSTWXYZ]{4}$/);
  expect(room.amHost).toBe(true);
  const seen = await b.net.join(room.code.toLowerCase());
  expect(seen.players.map((p) => p.name)).toEqual(['Asha', 'Benb']);
  expect(seen.amHost).toBe(false);
  a.net.configure({ track: 'otherhill', bots: 7, difficulty: 3, fighting: false });
  // two people leave room for six bots
  await until('settings', () => b.net.room?.track === 'otherhill' && b.net.room.bots === 6);
  expect(b.net.room).toMatchObject({ difficulty: 3, fighting: false, public: false });
  // only the host may do that
  b.net.configure({ track: 'mine' });
  b.net.start();
  b.net.setReady(true);
  await until('ready', () => a.net.room?.players[1].ready);
  expect(a.net.room).toMatchObject({ track: 'otherhill', phase: 'lobby' });
  expect(b.net.shareUrl()).toContain(room.code);
  await until('clock', () => b.net.ping >= 0 && Math.abs(b.net.serverNow() - Date.now()) < 30);
});

test('friends who have chosen nothing can be told apart', async () => {
  const say = async (code: string, name: string, extra = {}) => {
    const r = new Raw(srv.base, code);
    const w = await r.hello(name, { look: { ...look(name), primary: '#e8431a', ...extra } });
    return { r, code, seats: (w.room as { players: { look: { name: string; primary: string } }[] }).players };
  };
  const code = await newRoom(srv.base);
  const list = [];
  for (let i = 0; i < 8; i++) list.push(await say(code, `Rider ${20 + i}`));
  const kits = list[7].seats.map((p) => p.look.primary);
  expect(kits[0]).toBe('#e8431a');
  expect(new Set(kits).size).toBe(8);
  for (const q of list) q.r.ws.close();
  // a kit somebody has chosen on purpose stays: a team may ride in one colour
  const other = await newRoom(srv.base);
  const a = await say(other, 'Asha');
  const b = await say(other, 'Ben');
  expect(b.seats.map((p) => p.look.primary)).toEqual(['#e8431a', '#e8431a']);
  for (const q of [a, b]) q.r.ws.close();
});

test('wrong codes say so', async () => {
  const a = player('Asha');
  await expect(a.net.join('BBBB')).rejects.toThrow('no room with that code');
  await expect(a.net.join('hello')).rejects.toThrow('four letters');
  expect(a.net.room).toBeNull();
});

test('nine do not fit', async () => {
  const code = await newRoom(srv.base);
  const eight = Array.from({ length: 8 }, (_, i) => player(`P${i}`));
  for (const p of eight) await p.net.join(code);
  await expect(player('Late').net.join(code)).rejects.toThrow('full');
  expect(eight[0].net.room!.players.length).toBe(8);
  expect(new Set(eight[0].net.room!.players.map((p) => p.slot)).size).toBe(8);
});

test('quick match puts people together and fills the next room when one is full', async () => {
  const p = Array.from({ length: 9 }, (_, i) => player(`Q${i}`));
  await Promise.all(p.map((q) => q.net.quickMatch()));
  const sizes = new Map<string, number>();
  for (const q of p) sizes.set(q.net.room!.code, (sizes.get(q.net.room!.code) ?? 0) + 1);
  expect([...sizes.values()].sort()).toEqual([1, 8]);
  // private rooms are never offered
  const host = player('Hidden');
  const hidden = await host.net.create({ public: false });
  const x = player('Stranger');
  await x.net.quickMatch();
  expect(x.net.room!.code).not.toBe(hidden.code);
});

test('a search that was given up leaves the room opened after it alone', async () => {
  const [a, b] = ['Asha', 'Ben'].map(player);
  await a.net.create({ public: true });
  const old = b.net.quickMatch().then(() => 'in a room', (e: Error) => e.message);
  b.net.leave();
  const { code } = await b.net.create({ public: false });
  expect(await old).toBe('Called off');
  await wait(300);
  expect(b.net.room).toMatchObject({ code, amHost: true });
  expect(b.net.connected).toBe(true);
});

test('host leaves: the longest-present player takes over', async () => {
  const [a, b, c] = ['Asha', 'Ben', 'Cleo'].map(player);
  const { code } = await a.net.create({ public: false });
  await b.net.join(code);
  await c.net.join(code);
  a.net.leave();
  await until('new host', () => b.net.room?.amHost);
  await until('Cleo knows', () => c.net.room!.players.find((p) => p.host)?.name === 'Ben');
  expect(c.notes.at(-1)).toContain('Ben is the host now');
  // without a goodbye it takes the grace time, and the seat is kept for a while
  b.kill();
  await until('next host', () => c.net.room?.amHost);
  expect(c.net.room!.away.length).toBe(1);
  await until('seat given up', () => c.net.room!.players.length === 1, 4000);
});

test('everybody ready starts a public room by itself; a change of mind stops it', async () => {
  const [a, b] = ['Asha', 'Ben'].map(player);
  const { code } = await a.net.create({ public: true });
  await b.net.join(code);
  a.net.setReady(true);
  b.net.setReady(true);
  await until('announcement', () => a.net.room?.autoStartAt);
  b.net.setReady(false);
  await until('called off', () => a.net.room?.autoStartAt === null);
  await wait(1200);
  expect(a.net.room!.phase).toBe('lobby');
  b.net.setReady(true);
  await until('race', () => a.start && b.start, 3000);
});

test('joining during a race: lobby view now, on the grid next time', async () => {
  const [a, b] = ['Asha', 'Ben'].map(player);
  const { code } = await a.net.create({ public: false });
  a.net.start();
  await until('racing', () => a.net.phase === 'racing');
  await b.net.join(code);
  await until('racing here too', () => b.net.room!.phase === 'racing');
  await wait(300);
  expect(b.start).toBeNull();
  expect(b.net.slot).toBe(-1);
});

test('an idle room sleeps and wakes with everything it knew', async () => {
  const [a, b] = ['Asha', 'Ben'].map(player);
  const { code } = await a.net.create({ public: false });
  await b.net.join(code);
  a.net.configure({ track: 'nap', bots: 2 });
  // workerd puts an object to sleep after about ten seconds without work
  await wait(12500);
  b.net.setReady(true);
  await until('awake', () => a.net.room?.players[1].ready);
  expect(a.net.room).toMatchObject({ track: 'nap', bots: 2, amHost: true });
  a.net.start();
  await until('race', () => a.start && b.start);
}, 20000);

test('origins', async () => {
  const code = await newRoom(srv.base);
  const from = async (o: string) => {
    const r = new Raw(srv.base, code, { Origin: o });
    const ok = await r.opened;
    r.ws.close();
    return ok;
  };
  expect(await from('https://evil.example')).toBe(false);
  expect(await from('null')).toBe(false);
  expect(await from('https://downhill.shrix1.com')).toBe(true);
  expect(await from('http://localhost:5173')).toBe(true);
  expect((await fetch(`${srv.base}/api/rooms`, { method: 'POST', headers: { Origin: 'https://evil.example' }, body: '{}' })).status).toBe(403);
});
