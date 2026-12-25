/** Graphics card time per pass. node tools/gpu.mjs '<query>' t [WxH] e.g. node tools/gpu.mjs 'track=blackpine&seed=3&q=high' 44 1512x982 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const [, , query = 'q=high&seed=3', t = '44', size = '1512x982'] = process.argv;
const [width, height] = size.split('x').map(Number);
const dir = mkdtempSync(path.join(tmpdir(), 'gfg-'));
const ctx = await chromium.launchPersistentContext(dir, {
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  viewport: { width, height },
  args: ['--no-first-run', '--enable-gpu', '--use-angle=metal', '--enable-unsafe-webgpu', '--enable-webgpu-developer-features', '--ignore-gpu-blocklist', '--disable-frame-rate-limit', '--disable-gpu-vsync'],
});
try {
  const p = ctx.pages()[0] ?? (await ctx.newPage());
  p.on('pageerror', (e) => console.log('PAGE ERROR', String(e).slice(0, 300)));
  await p.goto(`http://127.0.0.1:${process.env.PORT ?? 5199}/ride.html?${query}`, { waitUntil: 'domcontentloaded' });
  await p.waitForFunction('window.__ready', null, { timeout: 50000 });
  if (process.env.PARTS) {
    // what does each part of the scene cost? hide one at a time
    const at = Number(t.split(',')[0]);
    const { kids } = await p.evaluate((q) => window.__gpu({ t: q, list: 1 }), at);
    const names = kids.split(' ');
    await p.evaluate((q) => window.__gpu({ t: q }), at);
    const base = await p.evaluate((q) => window.__gpu({ t: q, hold: 1 }), at);
    console.log(`all: scene ${base.passes.scene} shadows ${base.passes.shadows}`);
    for (let i = 0; i < names.length; i++) {
      if (/Light|Object3D$/.test(names[i]) || (i > 9 && i < names.length - 1)) continue;
      const r = await p.evaluate(([q, h]) => window.__gpu({ t: q, hide: h, n: 24, hold: 1 }), [at, i]);
      console.log(`without ${names[i].padEnd(24)} scene ${(r.passes.scene ?? 0).toFixed(2)} (${(base.passes.scene - r.passes.scene).toFixed(2)} saved), shadows ${(r.passes.shadows ?? 0).toFixed(2)}`);
    }
    const again = await p.evaluate((q) => window.__gpu({ t: q, hold: 1 }), at);
    console.log(`all again: scene ${again.passes.scene} shadows ${again.passes.shadows}`);
    throw new Error('done');
  }
  for (const at of t.split(',')) {
    const r = await p.evaluate((q) => window.__gpu({ t: q }), Number(at));
    console.log(`t=${at} ${r.error ?? `total ${r.total} ms`}  ${Object.entries(r.passes ?? {}).map(([k, v]) => `${k} ${v}`).join(' | ')}`);
  }
} catch (e) {
  console.log('ERROR', String(e).slice(0, 400));
} finally {
  await ctx.close().catch(() => {});
  rmSync(dir, { recursive: true, force: true });
}
