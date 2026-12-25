/** What a client can do that is not playing: claims, forgeries, floods and noise, over a bare socket. */
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { writeStateFrame } from '../../shared/protocol.ts';
import { newBikeState, Weapon, type GameEvent } from '../../shared/types.ts';
import { Player, Raw, newRoom, ride, until, wait } from './player.ts';
import { startServer, type TestServer } from './server.ts';

// several builders share this machine
vi.setConfig({ testTimeout: 25000, hookTimeout: 40000 });

let srv: TestServer;
beforeAll(async () => {
  srv = await startServer(48860, { countdown: 400, results: 2000 });
}, 20000);
afterAll(() => srv?.stop());

/** An honest player and a bare socket, racing. `d` is how far ahead of the honest one the other says it is. */
async function duel(length = 5000) {
  const a = new Player(srv.base, 'Asha');
  a.length = length;
  const { code } = await a.net.create({ public: false });
  const x = new Raw(srv.base, code);
  const w = await x.hello('Mallory');
  a.net.start();
  await until('race', () => x.last('race'));
  const race = x.last('race')!.race;
  x.say({ t: 'loaded', race: race.n, len: length, floor: 0 });
  await until('go', () => x.last('go'));
  const at = x.last('go')!.at as number;
  await until('racing', () => a.net.phase === 'racing');
  const slot = race.riders.findIndex((r: { player: number }) => r.player === w.seat);
  const other = 1 - slot;
  const time = () => Date.now() - at;
  const say = (d: number, events: GameEvent[] = [], as = slot, weapon: Weapon = Weapon.FIST) => {
    const s = newBikeState(as);
    ride(s, as, time() / 1000, 20);
    s.z += d;
    s.progress += d;
    s.weapon = weapon;
    x.ws.send(writeStateFrame(race.n, time(), [{ slot: as, s, f: { jump: false, locked: false } }], events));
  };
  await wait(300);
  return { a, x, slot, other, say, time, end: () => (a.quit(), x.ws.close()) };
}
const hits = (p: Player) => p.events.filter((e) => e.t === 'hit');

test('hits: near ones reach the victim, impossible ones do not', async () => {
  const g = await duel();
  try {
    const blow = (weapon: Weapon): GameEvent => ({ t: 'hit', id: g.other, by: g.slot, weapon, side: 1, down: false });
    g.say(2);
    await wait(90);
    g.say(2, [blow(Weapon.FIST)]);
    await until('hit', () => hits(g.a).length === 1);
    expect(hits(g.a)[0]).toEqual(blow(Weapon.FIST));
    // the victim's side reports what it did, and the attacker hears it
    g.a.net.sendEvent({ t: 'hit', id: g.other, by: g.slot, weapon: Weapon.FIST, side: 1, down: true });
    await until('outcome', () => g.x.got.some((m) => m.t === 'ev' && m.e.some((e: GameEvent) => e.t === 'hit' && e.down)));
    // again at once
    g.say(2, [blow(Weapon.FIST)]);
    g.say(2, [blow(Weapon.FIST)]);
    await until('refused', () => g.x.last('nak')?.why === 'too soon');
    await wait(400);
    // 20 m away with a fist, then with a bottle that rider does not have, then with one it has
    for (let k = 0; k < 4; k++) (g.say(20), await wait(80));
    const n = hits(g.a).length;
    g.say(20, [blow(Weapon.FIST)]);
    await until('refused', () => g.x.last('nak')?.why === 'too far');
    g.say(20, [blow(Weapon.BOTTLE)]);
    await until('refused', () => g.x.last('nak')?.why === 'no such weapon');
    expect(hits(g.a).length).toBe(n);
    g.say(20, [], g.slot, Weapon.BOTTLE);
    await wait(20);
    g.say(20, [blow(Weapon.BOTTLE)], g.slot, Weapon.BOTTLE);
    await until('bottle', () => hits(g.a).length === n + 1);
    await wait(400);
    // jump next to the victim and strike in the same breath
    g.say(400);
    await wait(60);
    g.say(2, [blow(Weapon.FIST)]);
    await until('refused', () => g.x.last('nak')?.why === 'teleported');
    // in somebody else's name, and an outcome nobody asked for
    g.say(2, [{ t: 'hit', id: g.slot, by: g.other, weapon: 0, side: 1, down: true }]);
    await until('refused', () => g.x.last('nak')?.why === 'nobody claimed it');
    expect(hits(g.a).length).toBe(n + 1);
  } finally {
    g.end();
  }
});

test("nobody moves or speaks for somebody else's rider", async () => {
  const g = await duel();
  try {
    const b = new Player(srv.base, 'Witness');
    b.quit();
    const seen: GameEvent[] = g.a.events;
    for (let k = 0; k < 5; k++) {
      g.say(1000, [{ t: 'crash', id: g.other, impact: 5, cause: 'tree', by: -1 }, { t: 'finish', id: g.other, place: 1, time: 1 }], g.other);
      await wait(60);
    }
    // Asha's own bike reaches Mallory as Asha reports it: look at the last snapshot
    await wait(150);
    const d = new DataView(g.x.frames.at(-1)!);
    const z = d.getFloat32(8 + 2 + 12, true);
    expect(Math.abs(z - g.a.me().z)).toBeLessThan(8);
    expect(seen.filter((e) => e.t === 'crash' || e.t === 'finish')).toEqual([]);
  } finally {
    g.end();
  }
});

test('finishing at once, or by leaping down the hill, does not count', async () => {
  const g = await duel(700);
  try {
    const fin = (time: number): GameEvent => ({ t: 'finish', id: g.slot, place: 1, time });
    g.say(690, [fin(1)]);
    await until('refused', () => g.x.last('nak')?.why === 'too fast');
    // wait until the time would be believable (700 m at 40 m/s), having moved only on paper
    while (g.time() < 17600) (g.say(-g.time() / 50), await wait(400));
    g.say(690, [fin(17.5)]);
    await until('refused', () => g.x.last('nak')?.why === 'not there yet');
    expect(g.a.events.some((e) => e.t === 'finish')).toBe(false);
  } finally {
    g.end();
  }
}, 25000);

test('oversize, flood, noise: the room survives all of it', async () => {
  const code = await newRoom(srv.base);
  const a = new Player(srv.base, 'Asha');
  await a.net.join(code);
  try {
    const big = new Raw(srv.base, code);
    await big.hello('Big');
    big.ws.send(new Uint8Array(60000));
    await until('thrown out', () => big.closed);
    expect(big.closed).toBe(1009);

    const flood = new Raw(srv.base, code);
    await flood.hello('Flood');
    for (let k = 0; k < 2000 && !flood.closed; k++) flood.say({ t: 'ready', on: k % 2 === 0 });
    await until('thrown out', () => flood.closed);
    expect(flood.closed).toBe(4029);

    const noise = new Raw(srv.base, code);
    await noise.hello('Noise');
    const junk = ['', '{', 'null', '[]', '{"t":"cfg","c":{"track":"../../etc","bots":1e9}}', '{"t":"start","x":' + '['.repeat(900) + ']'.repeat(900) + '}', '{"t":"loaded","race":1}', '\u0000', '{"t":"hello","v":1}'];
    for (let k = 0; k < 60 && !noise.closed; k++) {
      if (k % 2) noise.say(junk[(k >> 1) % junk.length]);
      else noise.ws.send(crypto.getRandomValues(new Uint8Array(k * 20)));
      if (k % 10 === 0) await wait(100);
    }
    // before saying hello there is nothing to be had either
    const mute = new Raw(srv.base, code);
    await mute.opened;
    mute.say({ t: 'start' });
    mute.say({ t: 'cfg', c: { track: 'stolen' } });
    mute.ws.send(new Uint8Array(100));
    await wait(300);
    expect(mute.got).toEqual([]);
    mute.ws.close();

    a.net.configure({ track: 'alive' });
    await until('room alive', () => a.net.room?.track === 'alive');
    expect(a.net.room).toMatchObject({ phase: 'lobby', amHost: true });
    // an old build is told to reload
    const old = new Raw(srv.base, code);
    await old.hello('Old', { v: 0 });
    expect(old.last('error')!.msg).toContain('Reload');
    noise.ws.close();
  } finally {
    a.quit();
  }
});

test('at most fourteen sockets, whoever they are', async () => {
  const code = await newRoom(srv.base);
  const list = Array.from({ length: 20 }, () => new Raw(srv.base, code));
  await Promise.all(list.map((r) => r.opened));
  await wait(200);
  expect(list.filter((r) => r.last('error')?.code === 'full').length).toBe(6);
  for (const r of list) r.ws.close();
});
