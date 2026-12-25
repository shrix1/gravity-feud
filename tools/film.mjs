/**
 * Films takes with the game's own cameras: node tools/film.mjs <folder> '<JSON list of takes>' [WxH] [at once]
 * A take: {"name":"a","q":"track=blackpine&seed=3","t":44,"seconds":3,"mode":0,"kind":0}. Writes <folder>/<name>.mp4 at 60 pictures a second.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const [, , folder, list, size = '1920x1080', atOnce = '3'] = process.argv;
const [width, height] = size.split('x').map(Number);
mkdirSync(folder, { recursive: true });
const takes = JSON.parse(list);
async function film(k) {
  const dir = mkdtempSync(path.join(tmpdir(), 'gff-'));
  const ctx = await chromium.launchPersistentContext(dir, {
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    headless: true,
    viewport: { width, height },
    args: ['--no-first-run', '--enable-gpu', '--use-angle=metal', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--disable-frame-rate-limit', '--disable-gpu-vsync'],
  });
  try {
    const p = ctx.pages()[0] ?? (await ctx.newPage());
    p.on('pageerror', (e) => console.log(k.name, 'PAGE ERROR', String(e).slice(0, 300)));
    await p.goto(`http://127.0.0.1:5199/ride.html?q=${k.quality ?? 'high'}&${k.q}`, { waitUntil: 'domcontentloaded' });
    await p.waitForFunction('window.__ready', null, { timeout: 70000 });
    const ff = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-framerate', '60', '-c:v', 'mjpeg', '-i', '-', '-c:v', 'libx264', '-preset', 'medium', '-crf', '17', '-pix_fmt', 'yuv420p', path.join(folder, `${k.name}.mp4`)], { stdio: ['pipe', 'inherit', 'inherit'] });
    const done = new Promise((r) => ff.on('close', r));
    let left = Math.round(k.seconds * 60);
    let first = true;
    while (left > 0) {
      const n = Math.min(30, left);
      const shots = await p.evaluate((q) => window.__film(q), { ...k, name: undefined, q: undefined, start: first ? 1 : 0, frames: n });
      for (const s of shots) if (!ff.stdin.write(Buffer.from(s.split(',')[1], 'base64'))) await new Promise((r) => ff.stdin.once('drain', r));
      left -= n;
      first = false;
    }
    ff.stdin.end();
    await done;
    console.log(k.name, 'done');
  } catch (e) {
    console.log(k.name, 'ERROR', String(e).slice(0, 300));
  } finally {
    await ctx.close().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  }
}
const queue = [...takes];
await Promise.all(Array.from({ length: Number(atOnce) }, async () => {
  while (queue.length) await film(queue.shift());
}));
