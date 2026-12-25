/** Drives the real game in headless Chrome. node tools/app.mjs <out prefix> '<query>' '<js steps as JSON: [{"wait":ms}|{"key":"Enter"}|{"eval":"code"}|{"shot":"name"}]>' [WxH] */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const [, , out, query = '', steps = '[]', size = '1512x982'] = process.argv;
const [width, height] = size.split('x').map(Number);
const dir = mkdtempSync(path.join(tmpdir(), 'gfa-'));
const ctx = await chromium.launchPersistentContext(dir, {
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  viewport: { width, height },
  args: ['--no-first-run', '--enable-gpu', '--use-angle=metal', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--mute-audio', '--autoplay-policy=no-user-gesture-required'],
});
let bad = 0;
try {
  const p = ctx.pages()[0] ?? (await ctx.newPage());
  const seen = new Set();
  p.on('console', (m) => {
    const t = m.text();
    if (/\[vite\]/.test(t) || seen.has(t.slice(0, 160))) return;
    seen.add(t.slice(0, 160));
    if (m.type() === 'error' || m.type() === 'warning' || process.env.V) console.log(`${m.type()}: ${t.slice(0, Number(process.env.L ?? 500))}`);
  });
  p.on('pageerror', (e) => {
    bad++;
    console.log('PAGE ERROR', String(e.stack ?? e).slice(0, 900));
  });
  const t0 = Date.now();
  await p.goto(`${process.env.URL ?? 'http://127.0.0.1:5199/'}?${query}`, { waitUntil: 'domcontentloaded' });
  // give up at once when start-up has failed
  await p.waitForFunction('(window.__game && window.__game.phase === "menu") || !document.getElementById("sorry").hidden', null, { timeout: 40000 });
  if (await p.evaluate('!document.getElementById("sorry").hidden')) throw new Error('start-up failed: ' + (await p.evaluate('document.getElementById("sorry").innerText')));
  console.log('menu after', Date.now() - t0, 'ms');
  for (const s of JSON.parse(steps)) {
    if (s.wait) await p.waitForTimeout(s.wait);
    if (s.key) await p.keyboard.press(s.key, { delay: s.hold ?? 40 });
    if (s.down) await p.keyboard.down(s.down);
    if (s.up) await p.keyboard.up(s.up);
    if (s.until) await p.waitForFunction(s.until, null, { timeout: s.max ?? 30000 });
    if (s.eval) console.log('=>', JSON.stringify(await p.evaluate(s.eval)));
    if (s.shot) {
      await p.screenshot({ path: `${out}_${s.shot}.png` });
      console.log('shot', `${out}_${s.shot}.png`);
    }
  }
} catch (e) {
  bad++;
  console.log('ERROR', String(e).slice(0, 700));
} finally {
  await ctx.close().catch(() => {});
  rmSync(dir, { recursive: true, force: true });
}
process.exit(bad ? 1 : 0);
