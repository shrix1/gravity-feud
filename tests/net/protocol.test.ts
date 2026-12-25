import { expect, test, vi } from 'vitest';
import { setQuat } from '../../shared/bike.ts';
import { mulberry32, wrapAngle } from '../../shared/math.ts';
import {
  anglesFromQuat, cleanCode, cleanEvent, cleanLook, cleanName, cleanSettings, CODE_LETTERS, fromBase64, HEAD, makeCode, MAX_BINARY, packQuat,
  parseClientMsg, readRecord, readSnapshot, readStateFrame, REC, toBase64, unpackQuat, validRecord, writeRecord, writeSnapshot, writeStateFrame,
} from '../../shared/protocol.ts';
import { newBikeState, RiderMode, Trick, type BikeState, type GameEvent } from '../../shared/types.ts';
import { NetClient } from '../../src/net/client.ts';

// several builders share this machine
vi.setConfig({ testTimeout: 25000, hookTimeout: 40000 });

const rnd = mulberry32(42);
const between = (a: number, b: number) => a + rnd() * (b - a);
const int = (a: number, b: number) => Math.floor(between(a, b + 1));

function anyState(id: number): BikeState {
  const s = newBikeState(id);
  s.mode = int(0, 5) as BikeState['mode'];
  s.x = between(-3000, 3000);
  s.y = between(-100, 1500);
  s.z = between(-100, 5000);
  s.yaw = between(-3.1, 3.1);
  s.pitch = between(-3.1, 3.1);
  s.roll = between(-1.2, 1.2);
  setQuat(s);
  s.vx = between(-30, 30);
  s.vy = between(-30, 30);
  s.vz = between(-30, 30);
  s.steer = between(-1, 1);
  for (const k of ['compF', 'compR', 'pedal', 'slip', 'braking', 'crouch', 'trickT', 'boost', 'balance', 'crashSeed'] as const) s[k] = rnd();
  s.bodyX = between(-1, 1);
  s.bodyZ = between(-1, 1);
  s.crank = between(-50, 500);
  s.wheelF = between(-50, 5000);
  s.wheelR = between(-50, 5000);
  s.onF = rnd() < 0.5;
  s.onR = rnd() < 0.5;
  s.boosting = rnd() < 0.5;
  s.surface = int(0, 10) as BikeState['surface'];
  s.weapon = int(0, 4) as BikeState['weapon'];
  s.ammo = int(0, 3);
  s.trick = [0, Trick.NO_HANDER, Trick.TAILWHIP, Trick.BACKFLIP, Trick.SPIN_720][int(0, 4)];
  s.attackSide = int(-1, 1);
  s.attackT = rnd() < 0.5 ? -1 : between(0, 0.46);
  s.crashT = between(0, 5);
  s.checkpoint = int(0, 9);
  s.line = int(0, 6);
  s.lateral = between(-30, 30);
  s.progress = between(0, 6000);
  s.score = int(0, 5000) * 10;
  return s;
}

test('a rider survives the trip', () => {
  const d = new DataView(new ArrayBuffer(REC));
  const f = { jump: false, locked: false };
  let worst = 0;
  for (let i = 0; i < 3000; i++) {
    const s = anyState(i & 7);
    writeRecord(d, 0, s.id, s, { jump: i % 2 === 0, locked: i % 3 === 0 });
    expect(validRecord(d, 0)).toBe(true);
    const o = newBikeState(0);
    readRecord(d, 0, o, f);
    expect(f).toEqual({ jump: i % 2 === 0, locked: i % 3 === 0 });
    for (const k of ['id', 'mode', 'surface', 'weapon', 'ammo', 'trick', 'attackSide', 'checkpoint', 'line', 'score', 'onF', 'onR', 'boosting'] as const) expect(o[k], k).toBe(s[k]);
    const close = (k: 'x' | 'y' | 'z' | 'vx' | 'vy' | 'vz' | 'steer' | 'compF' | 'boost' | 'balance' | 'pedal' | 'crouch' | 'crashT' | 'attackT' | 'lateral' | 'progress' | 'trickT' | 'bodyX', e: number) =>
      expect(Math.abs(o[k] - s[k]), `${k} ${s[k]} ${o[k]}`).toBeLessThanOrEqual(e);
    for (const k of ['x', 'y', 'z'] as const) close(k, 0.0003);
    for (const k of ['vx', 'vy', 'vz'] as const) close(k, 0.00501);
    close('steer', 0.006);
    for (const k of ['compF', 'boost', 'balance', 'trickT'] as const) close(k, 0.002);
    close('bodyX', 0.004);
    for (const k of ['pedal', 'crouch'] as const) close(k, 0.034);
    close('crashT', 0.0101);
    close('attackT', 0.0011);
    close('lateral', 0.126);
    close('progress', 0.0501);
    for (const k of ['wheelF', 'wheelR', 'crank'] as const) expect(Math.abs(wrapAngle(o[k] - s[k]))).toBeLessThan(0.0124);
    const dot = Math.min(1, Math.abs(o.qx * s.qx + o.qy * s.qy + o.qz * s.qz + o.qw * s.qw));
    worst = Math.max(worst, 2 * Math.acos(dot));
  }
  console.log(`worst orientation error ${((worst * 180) / Math.PI).toFixed(3)} degrees`);
  expect(worst).toBeLessThan(0.005);
});

test('angles come back out of the quaternion, upside down too', () => {
  for (let i = 0; i < 2000; i++) {
    const s = anyState(0);
    if (Math.abs(Math.abs(s.pitch) - Math.PI / 2) < 0.05) continue;
    const o = { ...s };
    anglesFromQuat(o, 0);
    for (const k of ['yaw', 'pitch', 'roll'] as const) expect(Math.abs(wrapAngle(o[k] - s[k])), k).toBeLessThan(1e-6);
  }
  const q = { qx: 0, qy: 0, qz: 0, qw: 0 };
  unpackQuat(packQuat(0, 0, 0, 0), q);
  expect(q.qw).toBeCloseTo(1, 3);
});

test('state frames and snapshots', () => {
  const states = [1, 4, 7].map((slot) => ({ slot, s: anyState(slot), f: { jump: false, locked: false } }));
  const events: GameEvent[] = [
    { t: 'hit', id: 2, by: 1, weapon: 3, side: -1, down: false },
    { t: 'trick', id: 4, name: 'Backflip + No Hander', points: 1200, combo: 2 },
  ];
  const b = writeStateFrame(9, -1234, states, events);
  const d = new DataView(b.buffer);
  const f = readStateFrame(d)!;
  expect(f).toMatchObject({ race: 9, t: -1234, bad: 0, events });
  expect(f.recs.length).toBe(3);
  const snap = writeSnapshot(9, 5000, f.recs.map((o, i) => ({ t: 5000 - i * 20, bytes: b.slice(o, o + REC) })));
  expect(snap.length).toBe(HEAD + 3 * 50);
  const got: number[][] = [];
  expect(readSnapshot(new DataView(snap.buffer), 9, (slot, t) => got.push([slot, t]))).toBe(true);
  expect(got).toEqual([[1, 5000], [4, 4980], [7, 4960]]);
  expect(readSnapshot(new DataView(snap.buffer), 8, () => got.push([]))).toBe(false);
  expect(fromBase64(toBase64(b), 4096)).toEqual(b);
});

test('good riding stays at home, everything else travels', () => {
  const c = Object.assign(Object.create(NetClient.prototype) as NetClient, { race: {}, outbox: [] as GameEvent[], owns: () => true });
  c.sendEvent({ t: 'flow', id: 1, kind: 'berm', points: 160, combo: 1, side: 1, time: 0 });
  c.sendEvent({ t: 'trick', id: 1, name: 'X Up', points: 170, combo: 2 });
  expect(c.outbox.map((e) => e.t)).toEqual(['trick']);
});

test('garbage never throws and never gets through', () => {
  const o = newBikeState(0);
  const f = { jump: false, locked: false };
  const ok = (d: DataView, off: number) => {
    readRecord(d, off, o, f);
    for (const [k, v] of Object.entries(o)) if (typeof v === 'number') expect(Number.isFinite(v), k).toBe(true);
    expect(Math.hypot(o.qx, o.qy, o.qz, o.qw)).toBeCloseTo(1, 5);
    expect(o.mode).toBeLessThanOrEqual(RiderMode.WAIT);
  };
  let passed = 0;
  for (let i = 0; i < 20000; i++) {
    const b = new Uint8Array(int(0, i % 50 === 0 ? 5000 : 500));
    for (let k = 0; k < b.length; k++) b[k] = rnd() * 256;
    if (b.length > 2 && i % 2) {
      b[0] = 1 + (i % 3 === 0 ? 1 : 0);
      b[1] = int(0, 9);
      // random speeds are nearly always impossible ones; let some records through to the reader
      for (let o = HEAD; o + REC <= b.length; o += REC) b[o + 21] = b[o + 23] = b[o + 25] = int(0, 15);
    }
    const d = new DataView(b.buffer);
    const s = readStateFrame(d);
    if (s) for (const off of s.recs) (ok(d, off), passed++);
    if (b.length > MAX_BINARY) expect(s).toBeNull();
    readSnapshot(d, b[2] ?? 0, (_, __, off) => (ok(d, off), passed++));
    parseClientMsg(String.fromCharCode(...b.slice(0, 300)));
    fromBase64(String.fromCharCode(...b.slice(0, 50)), 100);
  }
  expect(passed).toBeGreaterThan(100);
  // damage to a good frame
  const good = writeStateFrame(1, 100, [{ slot: 1, s: anyState(1), f }], [{ t: 'respawn', id: 1 }]);
  for (let i = 0; i < 5000; i++) {
    const b = good.slice(0, int(0, good.length));
    if (b.length) b[int(0, b.length - 1)] = int(0, 255);
    const d = new DataView(b.buffer);
    const s = readStateFrame(d);
    if (s) for (const off of s.recs) ok(d, off);
  }
  const bad = good.slice();
  new DataView(bad.buffer).setFloat32(HEAD + 4, NaN, true);
  expect(readStateFrame(new DataView(bad.buffer))).toMatchObject({ recs: [], bad: 1 });
});

test('strange JSON', () => {
  const odd: unknown[] = [null, 1, 'x', [], {}, true, NaN, { t: 'x' }, { id: 1 }, { t: 'hit', id: 1 }, { t: 'hit', id: 1, by: 1, weapon: 0, side: 1, down: true }, { t: 'finish', id: 0, place: 1, time: 1e99 }, { t: 'crash', id: 9, impact: 1, cause: 'x', by: 0 }, { t: '__proto__', id: 0 }];
  for (const v of odd) {
    expect(cleanEvent(v)).toBeNull();
    cleanLook(v);
    cleanSettings(v);
    parseClientMsg(JSON.stringify(v) ?? '');
  }
  expect(cleanEvent({ t: 'boost', id: 3, on: true, extra: 'x'.repeat(1000) })).toEqual({ t: 'boost', id: 3, on: true });
  expect(cleanSettings({ track: '../../x', bots: 99, difficulty: 1.5, fighting: 1 })).toEqual({});
  expect(cleanLook({ name: 'A', primary: 'red;}', number: -1 })).toMatchObject({ name: 'A', primary: '#d8432b', number: 1 });
  // bike set-up: older clients do not send it, others may send anything
  expect(cleanLook({ accent: '#123456' })).toMatchObject({ rims: '#123456', tyres: 1, suspension: 1 });
  expect(cleanLook({ accent: '#123456', rims: 'url(x)', tyres: 3, suspension: '2' })).toMatchObject({ rims: '#123456', tyres: 1, suspension: 1 });
  expect(cleanLook({ rims: '#ABCDEF', tyres: 0, suspension: 2 })).toMatchObject({ rims: '#abcdef', tyres: 0, suspension: 2 });
  expect(parseClientMsg('{"t":"ready","on":1}')).toBeNull();
  expect(parseClientMsg('[' + '1,'.repeat(5000))).toBeNull();
});

test('names and codes', () => {
  expect(cleanName('  Zoë \n Björk\u0000 ')).toBe('Zoë Björk');
  expect(cleanName('\u202e\u200b<script>')).toBe('script');
  expect(cleanName('x'.repeat(500))).toHaveLength(16);
  expect(cleanName('   ')).toBe('Rider');
  expect(cleanName(12)).toBe('Rider');
  expect(cleanName('शिव 山田 🚵')).toBe('शिव 山田 🚵');
  for (let i = 0; i < 500; i++) expect(cleanCode(makeCode(rnd).toLowerCase())).not.toBeNull();
  expect(makeCode(() => 0.9999999)).toBe(CODE_LETTERS.at(-1)!.repeat(4));
  for (const c of ['', 'ABCD', 'BBB', 'BBBBB', null, 5, 'B B B']) expect(cleanCode(c)).toBeNull();
});
