/** Rivals from the network must be shown where they are, not where they were. Real riders on a real course. */
import { expect, test } from 'vitest';
import { setQuat } from '../../shared/bike.ts';
import { Ground } from '../../shared/ground.ts';
import { mulberry32 } from '../../shared/math.ts';
import { REC, writeRecord } from '../../shared/protocol.ts';
import { Sim } from '../../shared/race.ts';
import { trackById } from '../../shared/tracks/index.ts';
import { newBikeState, RiderMode, type BikeState } from '../../shared/types.ts';
import { buildWorld } from '../../shared/world.ts';
import { Present } from '../../src/net/present.ts';
import { RemoteRider } from '../../src/net/remote.ts';

test('a rival is shown where he really is, smoothly, and never inside the hill', () => {
  const w = buildWorld(trackById('blackpine'), { scatter: false });
  const g = new Ground(w);
  const sim = new Sim(w, { mode: 'race', difficulty: 2, fighting: false, seed: 4, riders: Array(8).fill('bot') as never }, g);
  sim.startCountdown(0.1);
  const rnd = mulberry32(5);
  const riders = sim.riders.map(() => new RemoteRider());
  const present = new Present();
  const packets: { at: number; t: number; i: number; d: DataView }[] = [];
  const s = sim.riders.map((_, i) => newBikeState(i));
  const last = sim.riders.map(() => ({ x: 0, z: 0, vx: 0, vz: 0, on: false }));
  const old: number[] = [];
  const now: number[] = [];
  const shake: number[] = [];
  const before: number[] = [];
  const self: number[] = [];
  const lastOld = sim.riders.map(() => ({ x: 0, z: 0, vx: 0, vz: 0, on: false }));
  const lastReal = sim.riders.map(() => ({ x: 0, z: 0, vx: 0, vz: 0, on: false }));
  const jerk = (l: typeof lastOld, i: number, x: number, z: number, out: number[]) => {
    const q = l[i];
    const vx = (x - q.x) * 60;
    const vz = (z - q.z) * 60;
    if (q.on) out.push(Math.hypot(vx - q.vx, vz - q.vz));
    l[i] = { x, z, vx, vz, on: true };
  };
  let deep = 0;
  let next = 0;
  while (sim.phase !== 'race') sim.step();
  for (let f = 0; f < 60 * 75; f++) {
    sim.step();
    sim.step();
    const t = sim.time * 1000;
    if (t >= next) {
      next += 77;
      sim.riders.forEach((r, i) => {
        const d = new DataView(new ArrayBuffer(REC));
        writeRecord(d, 0, i, r.s, { jump: false, locked: false });
        // half a trip to the server, up to one of its ticks, half a trip back
        packets.push({ at: t + 34 + rnd() * 50 + rnd() * 12, t, i, d });
      });
      packets.sort((a, b) => a.at - b.at);
    }
    while (packets.length && packets[0].at <= t) {
      const p = packets.shift()!;
      riders[p.i].push(p.d, 0, p.t, p.at);
    }
    sim.riders.forEach((r, i) => {
      if (!riders[i].sample(t, s[i])) return;
      s[i].id = i;
      const real = r.s;
      const okay = (q: BikeState) => q.mode === RiderMode.RIDE || q.mode === RiderMode.AIR;
      if (!okay(real) || !okay(s[i]) || real.speed < 8 || f < 200) {
        last[i].on = lastOld[i].on = lastReal[i].on = false;
        present.bring(s[i], (t - riders[i].shownTime) / 1000, g, 1 / 60);
        return;
      }
      old.push(Math.hypot(s[i].x - real.x, s[i].z - real.z));
      jerk(lastOld, i, s[i].x, s[i].z, before);
      jerk(lastReal, i, real.x, real.z, self);
      present.bring(s[i], (t - riders[i].shownTime) / 1000, g, 1 / 60);
      now.push(Math.hypot(s[i].x - real.x, s[i].z - real.z));
      deep = Math.max(deep, g.height(s[i].x, s[i].z, s[i].y + 1) - s[i].y);
      // how much does its speed change from one picture to the next?
      jerk(last, i, s[i].x, s[i].z, shake);
    });
  }
  void setQuat;
  const at = (a: number[], p: number) => [...a].sort((x, y) => x - y)[Math.floor((a.length - 1) * p)];
  console.log(`behind before: ${at(old, 0.5).toFixed(2)} m usual, ${at(old, 0.95).toFixed(2)} m now and then; now ${at(now, 0.5).toFixed(2)} and ${at(now, 0.95).toFixed(2)}; jerk ${at(shake, 0.5).toFixed(2)} / ${at(shake, 0.99).toFixed(2)} m/s per picture, without it ${at(before, 0.99).toFixed(2)}, in reality ${at(self, 0.99).toFixed(2)}; deepest ${deep.toFixed(2)} m`);
  expect(at(now, 0.5)).toBeLessThan(0.45);
  expect(at(now, 0.95)).toBeLessThan(1.3);
  expect(at(now, 0.5)).toBeLessThan(at(old, 0.5) / 5);
  expect(at(shake, 0.99)).toBeLessThan(3.2);
  expect(deep).toBeLessThan(0.7);
}, 40000);
