/** Two real copies of the game race each other through the real room server (running locally). */
import { chrome, open, report, servers, ride, sleep } from './lib.mjs';

const srv = await servers();
const { ctx, close } = await chrome({ width: 640, height: 400 });
let bad = 1;
try {
  const [a, b] = await Promise.all([open(ctx, srv.url), open(ctx, srv.url)]);
  const code = await a.evaluate(async () => {
    const g = window.__game;
    g.profile.look.name = 'Anna';
    g.profile.bots = 3;
    return (await g.net.create({ public: false })).code;
  });
  await b.evaluate(async (c) => {
    window.__game.profile.look.name = 'Bo';
    await window.__game.net.join(c);
    window.__game.net.setReady(true);
  }, code);
  await a.evaluate(() => window.__game.net.setReady(true));
  await sleep(400);
  const seats = await a.evaluate(() => window.__game.net.room.players.map((p) => p.name));
  await a.evaluate(() => window.__game.net.start());
  const racing = 'window.__game.phase === "race" && window.__game.race && window.__game.race.sim.phase === "race"';
  await Promise.all([a, b].map((p) => p.waitForFunction(racing, null, { timeout: 45000 })));
  // both humans ride by themselves
  await Promise.all([a, b].map((p) => p.evaluate(() => {
    const g = window.__game;
    const me = g.raceNet.slot;
    g.race.autopilot(me);
    // the demo pilot reads the same race the player would
  })));
  await sleep(14000);
  const look = () => {
    const g = window.__game;
    const s = g.race.sim;
    return { t: s.time, clock: g.net.raceTime(), me: g.raceNet.slot, remote: s.remote.slice(), riders: s.riders.map((r) => ({ p: r.s.progress, x: r.s.x, z: r.s.z, v: r.s.speed, mode: r.s.mode })), names: g.race.looks.map((l) => l.name), ping: g.net.ping, fps: g.fps };
  };
  const [ra, rb] = await Promise.all([a.evaluate(look), b.evaluate(look)]);
  const n = ra.riders.length;
  // how far apart are the two pictures of the same rider?
  const gap = ra.riders.map((r, i) => Math.hypot(r.x - rb.riders[i].x, r.z - rb.riders[i].z));
  const moving = ra.riders.filter((r) => r.p > 60).length;
  const checks = [
    ['both people are in the room', seats.length === 2 && seats.includes('Anna') && seats.includes('Bo'), seats.join('+')],
    ['race has two people and three computer riders', n === 5, n],
    ['clocks agree', Math.abs(ra.clock - rb.clock) < 0.35, `${(ra.clock - rb.clock).toFixed(3)} s`],
    ['each simulates its own rider', !ra.remote[ra.me] && ra.remote[rb.me] && !rb.remote[rb.me] && rb.remote[ra.me]],
    ['everybody is on the move on both screens', moving === n && rb.riders.every((r) => r.p > 60), ra.riders.map((r) => Math.round(r.p)).join('/')],
    // (the two pages are not asked at the very same moment: that much further they may have ridden)
    ['both screens show the same places', gap.every((d, i) => Math.abs(d - Math.abs(ra.t - rb.t) * ra.riders[i].v) < 22), `${gap.map((g) => g.toFixed(1)).join('/')} m apart, asked ${Math.abs(ra.t - rb.t).toFixed(2)} s apart`],
  ];
  // the host leaves: the other one takes over the computer riders and the abandoned bike
  await a.close();
  await sleep(5500);
  await b.waitForFunction(() => window.__game.race.sim.remote.every((q) => !q), null, { timeout: 15000 }).catch(() => {});
  const r2 = await b.evaluate(look);
  await ride(b, 2500);
  const r3 = await b.evaluate(look);
  checks.push(['after the host leaves, the other machine runs everybody', r2.remote.every((q) => !q), r2.remote.join()]);
  checks.push(['and they keep riding', r3.riders.filter((r, i) => r.p > r2.riders[i].p + 5).length >= n - 1, r3.riders.map((r, i) => Math.round(r.p - r2.riders[i].p)).join('/')]);
  bad = report('online', checks, b.errors);
} catch (e) {
  console.log('FAIL online:', String(e).slice(0, 400));
} finally {
  await close();
  srv.stop();
}
process.exit(bad ? 1 : 0);
