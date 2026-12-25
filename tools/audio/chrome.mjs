/**
 * Renders the real GameAudio class in headless Chrome, offline and muted, and saves WAV files.
 *   node tools/audio/chrome.mjs <scratch folder> <name>=<job json> ...      or      ... bench
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { build } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const [dir, ...jobs] = process.argv.slice(2);
mkdirSync(dir, { recursive: true });
// minified like the real build, so that the worklet source is tested the way it ships
await build({ configFile: false, root, logLevel: 'error', publicDir: false, build: { outDir: join(dir, 'bundle'), emptyOutDir: true, target: 'es2023', minify: true, lib: { entry: join(root, 'tools/audio/page.ts'), formats: ['es'], fileName: () => 'page.js' } } });

const browser = await chromium.launchPersistentContext(join(dir, 'profile'), {
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  args: ['--headless=new', '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--enable-precise-memory-info', '--js-flags=--expose-gc'],
});
try {
  const page = await browser.newPage();
  page.on('console', (m) => console.log('  [page]', m.text()));
  page.on('pageerror', (e) => console.log('  [error]', e.message));
  let saved = null;
  await page.route('**/*', async (route) => {
    const u = new URL(route.request().url());
    if (u.pathname === '/save') {
      saved = route.request().postDataBuffer();
      return route.fulfill({ body: 'ok' });
    }
    if (u.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><script type="module" src="/page.js"></script>' });
    const f = u.pathname === '/page.js' ? join(dir, 'bundle/page.js') : join(root, 'public', u.pathname);
    if (!existsSync(f)) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ contentType: f.endsWith('.js') ? 'text/javascript' : 'audio/mp4', body: readFileSync(f) });
  });
  await page.goto('http://localhost/');
  await page.waitForFunction(() => 'gfRender' in window);
  for (const j of jobs) {
    if (j === 'bench') {
      console.log('bench', JSON.stringify(await page.evaluate(() => window.gfBench())));
      continue;
    }
    const name = j.slice(0, j.indexOf('='));
    const info = await page.evaluate((job) => window.gfRender(job), JSON.parse(j.slice(name.length + 1)));
    const raw = join(dir, name + '.f32');
    writeFileSync(raw, saved);
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'f32le', '-ar', '48000', '-ac', '2', '-i', raw, '-c:a', 'pcm_f32le', join(dir, name + '.wav')]);
    execFileSync('rm', [raw]);
    console.log(name, JSON.stringify(info));
  }
} finally {
  await browser.close();
}
