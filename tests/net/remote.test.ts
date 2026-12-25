import { expect, test, vi } from 'vitest';
import { setQuat } from '../../shared/bike.ts';
import { mulberry32 } from '../../shared/math.ts';
import { REC, writeRecord } from '../../shared/protocol.ts';
import { newBikeState, RiderMode, type BikeState } from '../../shared/types.ts';
import { ClockSync } from '../../src/net/clock.ts';
import { RemoteRider } from '../../src/net/remote.ts';
import { ride } from './player.ts';

// several builders share this machine
vi.setConfig({ testTimeout: 25000, hookTimeout: 40000 });

type Packet = { t: number; at: number; d: DataView };
interface Net {
  delay: number;
  jitter: number;
  loss: number;
}
/** What arrives when a rider sends 13 states a second through a server that passes them on 20 times a second. */
function send(until: number, net: Net, state: (t: number) => BikeState, jump = (_: number) => false): Packet[] {
  const rnd = mulberry32(7);
  const out: Packet[] = [];
  for (let t = 0; t < until; t += 77) {
    if (rnd() < net.loss) continue;
    const s = state(t / 1000);
    const d = new DataView(new ArrayBuffer(REC));
    writeRecord(d, 0, s.id, s, { jump: jump(t / 1000), locked: false });
    const trip = net.delay + (rnd() * 2 - 1) * net.jitter;
    out.push({ t, at: Math.ceil((t + trip * 0.5) / 50) * 50 + trip * 0.5, d });
  }
  return out.sort((a, b) => a.at - b.at);
}

function play(packets: Packet[], until: number, frame: (r: RemoteRider, s: BikeState, now: number) => void) {
  const r = new RemoteRider();
  const s = newBikeState(3);
  let i = 0;
  for (let now = 0; now < until; now += 1000 / 60) {
    while (i < packets.length && packets[i].at <= now) {
      r.push(packets[i].d, 0, packets[i].t, packets[i].at);
      i++;
    }
    if (r.sample(now, s)) frame(r, s, now);
  }
}

/** 20 m/s through turns and over bumps, each pulling with about 0.8 g: as rough as steady riding gets */
const truth = newBikeState(3);
const path = (t: number) => {
  ride(truth, 3, t, 20);
  const s = truth;
  s.x = 3 * Math.sin(1.6 * t);
  s.vx = 4.8 * Math.cos(1.6 * t);
  s.y = -4 * t + 0.5 * Math.sin(4 * t);
  s.vy = -4 + 2 * Math.cos(4 * t);
  s.z = 20 * t;
  s.yaw = Math.atan2(s.vx, s.vz);
  s.pitch = Math.atan2(s.vy, Math.hypot(s.vx, s.vz));
  s.roll = 0.6 * Math.sin(1.6 * t);
  setQuat(s);
  return s;
};

test('smooth and exact through 80 ms +- 30 ms and 2 % loss', () => {
  const errs: number[] = [];
  const lags: number[] = [];
  const dv: number[] = [];
  let turn = 0;
  let guessed = 0;
  let old: { x: number; y: number; z: number; v: number[]; wheel: number; crank: number } | null = null;
  const packets = send(20000, { delay: 80, jitter: 30, loss: 0.02 }, path);
  play(packets, 19500, (r, s, now) => {
    if (now < 1000) return;
    if (!packets.some((q) => q.at <= now && q.t >= r.shownTime)) guessed++;
    const p = path(r.shownTime / 1000);
    errs.push(Math.hypot(s.x - p.x, s.y - p.y, s.z - p.z));
    lags.push(now - r.shownTime);
    turn = Math.max(turn, 2 * Math.acos(Math.min(1, Math.abs(s.qx * p.qx + s.qy * p.qy + s.qz * p.qz + s.qw * p.qw))));
    const v = old ? [s.x - old.x, s.y - old.y, s.z - old.z].map((q) => q * 60) : [];
    if (old?.v.length) dv.push(Math.hypot(...v.map((q, i) => q - old!.v[i])));
    if (old) {
      // 20 m/s on a 0.37 m wheel is 0.9 rad per frame; never backwards, never a leap
      expect(s.wheelF - old.wheel).toBeGreaterThan(0.6);
      expect(s.wheelF - old.wheel).toBeLessThan(1.3);
      expect(s.crank).toBeGreaterThanOrEqual(old.crank - 0.02);
    }
    old = { x: s.x, y: s.y, z: s.z, v, wheel: s.wheelF, crank: s.crank };
  });
  errs.sort((a, b) => a - b);
  dv.sort((a, b) => a - b);
  const at = (l: number[], q: number) => l[Math.floor((l.length - 1) * q)];
  console.log(
    `position error at the shown moment: median ${(at(errs, 0.5) * 100).toFixed(1)} cm, p99 ${(at(errs, 0.99) * 100).toFixed(1)} cm, worst ${(at(errs, 1) * 100).toFixed(1)} cm; ` +
      `speed change per frame: p99 ${at(dv, 0.99).toFixed(2)}, worst ${at(dv, 1).toFixed(2)} m/s; behind the real rider: ${(lags.reduce((a, b) => a + b) / lags.length).toFixed(0)} ms; orientation error worst ${turn.toFixed(3)} rad; ${((guessed / errs.length) * 100).toFixed(1)} % of frames guessed ahead`,
  );
  expect(at(errs, 0.5)).toBeLessThan(0.02);
  expect(at(errs, 0.99)).toBeLessThan(0.15);
  expect(at(errs, 1)).toBeLessThan(0.4);
  // the playback clock may run 10 % fast or slow: 2 m/s at this speed
  expect(at(dv, 1)).toBeLessThan(2.2);
  expect(at(dv, 0.99)).toBeLessThan(0.8);
  // orientation is held, not guessed, while nothing new has arrived: 2 rad/s for a few hundredths of a second
  expect(turn).toBeLessThan(0.1);
});

test('a silent rider rolls out and stops, then catches up without a leap', () => {
  const all = send(8000, { delay: 50, jitter: 5, loss: 0 }, path);
  let worst = 0;
  let still = 0;
  let last: number[] | null = null;
  // nothing between 3 s and 3.6 s
  play(all.filter((p) => p.t < 3000 || p.t > 3600), 7500, (_, s, now) => {
    const at = [s.x, s.y, s.z];
    if (last && now > 600) {
      const step = Math.hypot(...at.map((v, i) => v - last![i]));
      worst = Math.max(worst, step);
      if (step < 0.05) still++;
    }
    last = at;
  });
  // 0.33 m per frame is the real speed; the gap of 12 m is closed quickly but not in one frame
  expect(worst).toBeLessThan(2.2);
  expect(still).toBeGreaterThan(1);
});

test('lost for good: at most a quarter of a second of guessing', () => {
  const last = path(2.926).z;
  let end = 0;
  play(send(3000, { delay: 50, jitter: 0, loss: 0 }, path), 9000, (_, s) => (end = s.z));
  expect(end - last).toBeGreaterThan(20 * 0.25);
  expect(end - last).toBeLessThan(20 * 0.45);
});

test('a respawn is a cut, not a slide', () => {
  const s = newBikeState(3);
  const state = (t: number) => {
    ride(s, 3, t, 15);
    if (t >= 3 && t < 4) {
      s.mode = RiderMode.CRASH;
      s.crashT = t - 3;
      s.z = 11 + 45;
      s.vx = s.vy = s.vz = 0;
    }
    // back on the trail 12 m up the hill
    if (t >= 4) s.z -= 27;
    return s;
  };
  const seen: number[] = [];
  play(send(7000, { delay: 60, jitter: 10, loss: 0 }, state, (t) => t >= 4), 6500, (_, q) => {
    seen.push(q.z);
    if (q.mode === RiderMode.CRASH) expect(q.crashT).toBeLessThan(1.2);
  });
  const back = seen.slice(1).filter((z, i) => z < seen[i] - 0.5);
  expect(back.length).toBe(1);
});

test('everything a view needs is there', () => {
  const s = newBikeState(3);
  let flips = 0;
  let air = 0;
  const state = (t: number) => {
    ride(s, 3, t, 15);
    s.mode = t > 2 && t < 4 ? RiderMode.AIR : RiderMode.RIDE;
    // one backflip
    if (t > 2 && t < 4) {
      const a = Math.PI * (t - 2);
      s.qx = -Math.sin(a / 2);
      s.qy = s.qz = 0;
      s.qw = Math.cos(a / 2);
    }
    s.trick = t > 5 && t < 6 ? 3 : 0;
    s.trickT = s.trick ? 1 : 0;
    s.attackT = t > 5.03 && t < 5.49 ? t - 5.03 : -1;
    s.attackSide = s.attackT >= 0 ? -1 : 0;
    return s;
  };
  let hit = 0;
  play(send(7000, { delay: 60, jitter: 10, loss: 0 }, state), 6800, (r, q) => {
    for (const [k, v] of Object.entries(q)) if (typeof v === 'number') expect(Number.isFinite(v), k).toBe(true);
    flips = Math.max(flips, q.flipAcc);
    air = Math.max(air, q.airTime);
    if (q.attackT >= 0) {
      hit++;
      expect(q.attackSide).toBe(-1);
      expect(Math.abs(q.attackT - (r.shownTime / 1000 - 5.03))).toBeLessThan(0.02);
    }
    if (r.shownTime > 5200 && r.shownTime < 5800) expect(q).toMatchObject({ trick: 3, trickT: 1 });
  });
  expect(flips).toBeGreaterThan(5.6);
  expect(air).toBeGreaterThan(1.8);
  expect(air).toBeLessThan(2.1);
  expect(hit).toBeGreaterThan(22);
});

test('clock: right within a few ms on an uneven line, and never backwards', () => {
  const rnd = mulberry32(3);
  let now = 1000;
  const c = new ClockSync(() => now);
  const ahead = 1_700_000_000_000;
  let before = -Infinity;
  for (let i = 0; i < 300; i++) {
    const up = 40 + rnd() * rnd() * 200;
    const down = 40 + rnd() * rnd() * 200;
    const sent = now;
    now += up + down;
    c.add(sent, sent + up + ahead);
    now += 500;
    const v = c.now();
    expect(v).toBeGreaterThan(before);
    before = v;
    if (i > 15) expect(Math.abs(v - (now + ahead))).toBeLessThan(25);
  }
});
