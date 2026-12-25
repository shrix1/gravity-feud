/**
 * Pictures from the dev page. node tools/shot.mjs <out prefix> '<query>' '<json list of shots>' [WxH]
 * Example: node tools/shot.mjs /tmp/a 'q=high' '[{"s":120},{"s":400,"up":3}]'
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const [, , out, query = '', shots = '[{"s":120}]', size = '1512x982'] = process.argv;
const [width, height] = size.split('x').map(Number);
const dir = mkdtempSync(path.join(tmpdir(), 'gf-'));
const ctx = await chromium.launchPersistentContext(dir, {
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  viewport: { width, height },
  args: ['--no-first-run', '--enable-gpu', '--use-angle=metal', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--disable-frame-rate-limit', '--disable-gpu-vsync'],
});
let bad = 0;
try {
  const p = ctx.pages()[0] ?? (await ctx.newPage());
  const seen = new Set();
  p.on('console', (m) => {
    const t = m.text();
    if (/\[vite\]/.test(t) || seen.has(t.slice(0, 160))) return;
    seen.add(t.slice(0, 160));
    if (m.type() === 'error' || m.type() === 'warning' || t.startsWith('[time]') || process.env.V) console.log(`${m.type()}: ${t.slice(0, Number(process.env.L ?? 700))}`);
  });
  p.on('pageerror', (e) => {
    bad++;
    console.log('PAGE ERROR', String(e.stack ?? e).slice(0, 900));
  });
  await p.goto(`http://127.0.0.1:${process.env.PORT ?? 5199}/${process.env.PAGE ?? 'dev.html'}?${query}`, { waitUntil: 'domcontentloaded' });
  await p.waitForFunction('window.__ready', null, { timeout: 50000 });
  let i = 0;
  for (const s of JSON.parse(shots)) {
    const r = await p.evaluate((q) => (q.pose ? window.__pose(q) : q.view === 'free' ? window.__view(q) : q.strip ? window.__strip(q) : window.__shoot(q)), s);
    if (r.strip) {
      r.strip.forEach((q, k) => writeFileSync(`${out}_${i}_${String(k).padStart(2, '0')}.jpg`, Buffer.from(q.split(',')[1], 'base64')));
      console.log(`${out}_${i++}`, r.strip.length, 'pictures');
      continue;
    }
    const f = `${out}_${i++}.png`;
    writeFileSync(f, Buffer.from(r.png.split(',')[1], 'base64'));
    delete r.png;
    console.log(f, JSON.stringify(s), JSON.stringify(r));
  }
} catch (e) {
  bad++;
  console.log('ERROR', String(e).slice(0, 500));
} finally {
  await ctx.close().catch(() => {});
  rmSync(dir, { recursive: true, force: true });
}
process.exit(bad ? 1 : 0);
