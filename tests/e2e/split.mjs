/** Two to four players on one screen, each with their own controller, all pedalling and steering at once. */
import { writeFileSync } from 'node:fs';
import { chrome, fakePads, open, report, servers, sleep } from './lib.mjs';

const shots = process.env.SHOTS;
const srv = await servers();
const { ctx, close } = await chrome({ width: 1440, height: 900 });
let bad = 0;
try {
  const p = await open(ctx, srv.url, { quality: process.env.Q ?? 'low', init: fakePads(['xbox', 'ps', 'xbox', 'ps']) });
  for (const n of [2, 3, 4]) {
    await p.evaluate(async (k) => {
      const g = window.__game;
      const looks = [g.profile.look, ...g.profile.others];
      await g.startRace({ mode: 'race', track: 'blackpine', players: Array.from({ length: k }, (_, i) => ({ device: `pad:${i}`, look: looks[i] })), bots: 8 - k, difficulty: 1, fighting: true });
    }, n);
    await p.waitForFunction('window.__game.race.sim.phase === "race"', null, { timeout: 15000 });
    // everybody pedals; each steers a different way
    await p.evaluate((k) => {
      const g = window.__game;
      window.__from = g.race.humans().map((i) => g.race.sim.riders[i].s.progress);
      for (let i = 0; i < k; i++) {
        window.__press(i, 7, 1);
        window.__pads[i].axes[0] = [-0.35, 0.35, 0, 0.18][i];
      }
    }, n);
    await sleep(2200);
    const s = await p.evaluate(() => {
      const g = window.__game;
      const h = g.race.humans();
      const vis = [...document.querySelectorAll('canvas.view')].filter((c) => c.style.display !== 'none').map((c) => c.getBoundingClientRect()).map((r) => [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]);
      return {
        humans: h.length, riders: g.race.sim.riders.length,
        yaw: h.map((i) => g.race.sim.riders[i].s.yaw), gone: h.map((i, k) => g.race.sim.riders[i].s.progress - window.__from[k]), steer: h.map((i) => g.race.sim.riders[i].in.steer),
        cams: h.map((_, k) => g.views[k].camera.position.toArray().map((q) => +q.toFixed(1))), vis, fps: g.fps, gpu: g.gpuMs,
      };
    });
    await p.evaluate((k) => {
      for (let i = 0; i < k; i++) {
        window.__pads[i].axes[0] = 0;
        const g = window.__game;
        g.race.autopilot(g.race.humans()[i]);
      }
    }, n);
    await sleep(n === 4 ? 7000 : 2500);
    if (shots) writeFileSync(`${shots}_${n}.png`, await p.screenshot());
    const fps = await p.evaluate(() => window.__game.fps);
    const area = s.vis.reduce((a, r) => a + r[2] * r[3], 0) / (1440 * 900);
    const checks = [
      [`${n} players, 8 riders`, s.humans === n && s.riders === 8],
      [`${n} pictures fill the screen`, s.vis.length === n && area > 0.97, s.vis.map((r) => r.join(',')).join(' | ')],
      ['every controller moves its own rider', s.steer.every((q, i) => Math.sign(Math.round(q * 10)) === Math.sign([-0.35, 0.35, 0, 0.18][i])), s.steer.map((q) => q.toFixed(2)).join('/')],
      ['all of them ride', s.gone.every((q) => q > 3), s.gone.map((q) => q.toFixed(1)).join('/') + ' m'],
      ['every player has an own camera', new Set(s.cams.map((c) => c.join())).size === n],
      ['runs smoothly', fps > 28, `${fps.toFixed(0)} fps`],
    ];
    bad += report(`split ${n}`, checks, p.errors);
    p.errors.length = 0;
  }
} catch (e) {
  bad++;
  console.log('FAIL split:', String(e).slice(0, 500));
} finally {
  await close();
  srv.stop();
}
process.exit(bad ? 1 : 0);
