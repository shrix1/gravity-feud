/**
 * Looks at every frame of a ride and reports what flickers or pops for a single picture.
 * node tools/pops.mjs '<query>' from seconds out [WxH]   e.g. node tools/pops.mjs 'track=blackpine&seed=3' 5 30 /tmp/pop
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const [, , query, from = '5', seconds = '20', out = '/tmp/pop', size = '960x600'] = process.argv;
const [width, height] = size.split('x').map(Number);
const dir = mkdtempSync(path.join(tmpdir(), 'gfp-'));
const ctx = await chromium.launchPersistentContext(dir, {
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  viewport: { width, height },
  args: ['--no-first-run', '--enable-gpu', '--use-angle=metal', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--disable-frame-rate-limit', '--disable-gpu-vsync'],
});
try {
  const p = ctx.pages()[0] ?? (await ctx.newPage());
  p.on('pageerror', (e) => console.log('PAGE ERROR', String(e).slice(0, 300)));
  await p.goto(`${process.env.GF_PAGE ?? "http://127.0.0.1:5199"}/ride.html?q=high&${query}`, { waitUntil: 'domcontentloaded' });
  await p.waitForFunction('window.__ready', null, { timeout: 70000 });
  const r = await p.evaluate((q) => window.__pops(q), { t: Number(from), seconds: Number(seconds), max: 6 });
  console.log(`${query}: ${r.frames} frames until ${r.until.toFixed(1)} s, ${r.count} suspicious`);
  r.found.forEach((f, i) => {
    f.pics.forEach((q, k) => writeFileSync(`${out}_${i}_${k}.jpg`, Buffer.from(q, 'base64')));
    console.log(`  ${i}: t ${f.t} s, ${f.at} m, block ${f.x},${f.y}, strength ${f.how}, ${f.size} blocks`);
  });
} catch (e) {
  console.log('ERROR', String(e).slice(0, 300));
} finally {
  await ctx.close().catch(() => {});
  rmSync(dir, { recursive: true, force: true });
}
