/**
 * Films the real, built game with its instruments: node tools/gamefilm.mjs <folder> '<JSON list of takes>' [WxH]
 * A take: {"name":"g1","track":"blackpine","light":"day","players":4,"bots":4,"seed":8,"from":9.5,"seconds":3,"title":false}. 60 pictures a second.
 */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { chrome, fakePads, open, servers, sleep } from '../tests/e2e/lib.mjs';

const [, , folder, list, size = '1920x1080'] = process.argv;
const [width, height] = size.split('x').map(Number);
mkdirSync(folder, { recursive: true });
const srv = await servers();
const { ctx, close } = await chrome({ width, height });
try {
  for (const k of JSON.parse(list)) {
    const p = await open(ctx, srv.url, { quality: 'high', init: fakePads(['xbox', 'ps', 'xbox', 'ps']) });
    if (!k.title) {
      await p.keyboard.press('Enter', { delay: 60 });
      await p.evaluate(async (k) => {
        const g = window.__game;
        g.saved.learned = { pedal: 9, steer: 9, hop: 9, trick: 9, hit: 9, boost: 9 };
        const looks = [g.profile.look, ...g.profile.others];
        // the same race every time
        const own = Math.random;
        // random, but the same every time (never a constant: three.js makes its ids from this)
        let r = (k.seed ?? 1) * 48271;
        Math.random = () => (r = (r * 16807) % 2147483647) / 2147483647;
        await g.startRace({ mode: 'race', track: k.track, players: Array.from({ length: k.players ?? 1 }, (_, i) => ({ device: k.players > 1 ? `pad:${i}` : 'kb1', look: looks[i] })), bots: k.bots ?? 7, difficulty: 1, fighting: true, light: k.light ?? 'day' });
        Math.random = own;
        g.race.humans().forEach((i) => g.race.autopilot(i, k.skill ?? 2));
      }, k);
    }
    await p.evaluate((k) => {
      const g = window.__game;
      g.gfx.renderer.setAnimationLoop(null);
      let now = performance.now();
      g.last = now;
      const step = async (n = 1) => {
        for (let i = 0; i < n; i++) g.frame((now += 1000 / 60));
        // what the style sheet moves has to keep the pace of the film, not of the clock on the wall
        for (const a of document.getAnimations()) a.playbackRate = window.__pace ?? 0.12;
        await g.gfx.renderer.backend.device?.queue.onSubmittedWorkDone();
      };
      window.__step = step;
      if (!k.title) while (g.race.sim.time < k.from - 0.5) g.play(1 / 60, false);
    }, k);
    for (let i = 0; i < 30; i++) await p.evaluate(() => window.__step());
    const ff = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-framerate', '60', '-c:v', 'mjpeg', '-i', '-', '-c:v', 'libx264', '-preset', 'medium', '-crf', '17', '-pix_fmt', 'yuv420p', path.join(folder, `${k.name}.mp4`)], { stdio: ['pipe', 'inherit', 'inherit'] });
    const done = new Promise((r) => ff.on('close', r));
    let t = Date.now();
    for (let i = 0; i < Math.round(k.seconds * 60); i++) {
      await p.evaluate(() => window.__step());
      ff.stdin.write(await p.screenshot({ type: 'jpeg', quality: 95 }));
      const took = Date.now() - t;
      t = Date.now();
      await p.evaluate((ms) => (window.__pace = 1000 / 60 / ms), took);
    }
    ff.stdin.end();
    await done;
    console.log(k.name, 'done', p.errors.join(' | ').slice(0, 200));
    await p.close();
  }
} catch (e) {
  console.log('ERROR', String(e).slice(0, 400));
} finally {
  await sleep(200);
  await close();
  srv.stop();
}
