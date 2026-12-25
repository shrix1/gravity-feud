/** How fast is it really? Uncapped frames of a live 8-rider race. node tools/perf.mjs [track] [WxH] */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const [, , track = 'blackpine', size = '1512x982'] = process.argv;
const [width, height] = size.split('x').map(Number);
const dir = mkdtempSync(path.join(tmpdir(), 'gfp-'));
const ctx = await chromium.launchPersistentContext(dir, {
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  viewport: { width, height },
  args: ['--no-first-run', '--enable-gpu', '--use-angle=metal', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--mute-audio', '--disable-frame-rate-limit', '--disable-gpu-vsync'],
});
try {
  const p = ctx.pages()[0] ?? (await ctx.newPage());
  p.on('pageerror', (e) => console.log('PAGE ERROR', String(e).slice(0, 300)));
  await p.addInitScript(() => localStorage.setItem('gravity-feud:1', JSON.stringify({ settings: { graphics: { quality: 'high' } } })));
  await p.goto(`${process.env.URL ?? 'http://127.0.0.1:5199/'}`, { waitUntil: 'domcontentloaded' });
  await p.waitForFunction('window.__game && window.__game.phase === "menu"', null, { timeout: 40000 });
  await p.evaluate(async (t) => {
    const g = window.__game;
    await g.startRace({ mode: 'race', track: t, players: [{ device: 'kb1', look: g.profile.look }], bots: 7, difficulty: 1, fighting: true });
    g.race.autopilot(g.race.humans()[0]);
  }, track);
  await p.waitForFunction('window.__game.race.sim.time > 14', null, { timeout: 40000 });
  for (const s of [1, 1.25, 1.5, 2]) {
    await p.evaluate((q) => { const g = window.__game; g.scale = q; g.resize(); }, s);
    await p.waitForTimeout(700);
    const r = await p.evaluate(() => new Promise((res) => {
      const t = [];
      let last = performance.now();
      const js = [];
      const g = window.__game;
      const f0 = g.draw.bind(g);
      g.draw = (d) => { const a = performance.now(); f0(d); js.push(performance.now() - a); };
      const end = last + 4200;
      const f = () => {
        const n = performance.now();
        t.push(n - last);
        last = n;
        if (n < end) requestAnimationFrame(f);
        else {
          delete g.draw;
          t.sort((a, b) => a - b);
          js.sort((a, b) => a - b);
          res({ frames: t.length, mean: t.reduce((a, b) => a + b, 0) / t.length, p50: t[t.length >> 1], p95: t[Math.floor(t.length * 0.95)], js: js[js.length >> 1], gpu: g.gpuMs, at: Math.round(g.race.shown[g.race.humans()[0]].progress) });
        }
      };
      requestAnimationFrame(f);
    }));
    console.log(`${track} ${Math.round(width * s)}x${Math.round(height * s)}: mean ${r.mean.toFixed(1)} ms (${(1000 / r.mean).toFixed(0)} fps), 95% under ${r.p95.toFixed(1)} ms, script ${r.js.toFixed(1)} ms, gpu timer ${r.gpu.toFixed(1)} ms, at ${r.at} m`);
  }
} finally {
  await ctx.close().catch(() => {});
  rmSync(dir, { recursive: true, force: true });
}
