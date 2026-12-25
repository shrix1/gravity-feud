/** Shared helpers: a headless Chrome with a real GPU, the dev server, the room server, and fake controllers. */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

/** on a machine that is busy with other things: PATIENCE=4 waits four times as long before it gives up; what is checked stays the same */
const PATIENCE = Number(process.env.PATIENCE ?? 1);
export const ROOT = new URL('../../', import.meta.url).pathname;
export const free = () => new Promise((res) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => {
    const { port } = s.address();
    s.close(() => res(port));
  });
});
const up = async (url, proc, ms = 20000 * PATIENCE) => {
  const t = Date.now();
  while (Date.now() - t < ms) {
    if (proc.exitCode !== null) throw new Error(`server stopped with ${proc.exitCode}: ${proc.log.slice(-600)}`);
    try {
      const r = await fetch(url);
      if (r.status < 500) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`no answer from ${url}: ${proc.log.slice(-600)}`);
};
/** GF_URL=https://downhill.shrix1.com: the tests visit that address and start nothing themselves */
const REAL = process.env.GF_URL ? new URL('/', process.env.GF_URL).href : null;
/** The built game served by the real Worker code, as on Cloudflare. Run `npx vite build` first. */
export async function servers() {
  if (REAL) return { url: REAL, stop: () => {} };
  const port = await free();
  // an empty database for every run
  const state = mkdtempSync(path.join(tmpdir(), 'gfs-'));
  const p = spawn('node_modules/.bin/wrangler', ['dev', '--persist-to', state, '--local', '-c', 'server/wrangler.jsonc', '--port', String(port), '--ip', '127.0.0.1', '--inspector-port', '0'], { cwd: ROOT, env: { ...process.env, WRANGLER_SEND_METRICS: 'false' }, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  p.log = '';
  p.stdout.on('data', (d) => (p.log += d));
  p.stderr.on('data', (d) => (p.log += d));
  const stop = () => {
    try {
      process.kill(-p.pid, 'SIGTERM');
    } catch {}
    rmSync(state, { recursive: true, force: true });
  };
  process.on('exit', stop);
  await up(`http://127.0.0.1:${port}/api/health`, p);
  return { url: `http://127.0.0.1:${port}/`, stop };
}
export async function chrome(size = { width: 960, height: 600 }) {
  const dir = mkdtempSync(path.join(tmpdir(), 'gfe-'));
  const ctx = await chromium.launchPersistentContext(dir, {
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    headless: true,
    viewport: size,
    args: ['--no-first-run', '--enable-gpu', '--use-angle=metal', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'],
  });
  ctx.setDefaultNavigationTimeout(30000 * PATIENCE);
  ctx.setDefaultTimeout(30000 * PATIENCE);
  return { ctx, close: async () => { await ctx.close().catch(() => {}); rmSync(dir, { recursive: true, force: true }); } };
}
/**
 * Open the game and wait for its menu. `p.errors` collects everything a player should never cause: script errors, console errors and
 * warnings, answers of 400 and above. `allow`: what this test provokes on purpose.
 */
export async function open(ctx, url, { quality = 'low', init, film = false, allow } = {}) {
  const p = await ctx.newPage();
  const wait = p.waitForFunction.bind(p);
  p.waitForFunction = (f, a, o) => wait(f, a, { ...o, timeout: (o?.timeout ?? 30000) * PATIENCE });
  p.errors = [];
  const note = (e) => allow?.test(e) || p.errors.push(e.slice(0, 300));
  p.on('console', (m) => {
    // a refused file is noted below, with its name
    if (['error', 'warning'].includes(m.type()) && !/the server responded with a status of/.test(m.text())) note(`${m.type() === 'warning' ? 'warning: ' : ''}${m.text()}`);
  });
  p.on('response', (r) => r.status() >= 400 && note(`${r.status()} ${r.request().method()} ${r.url()}`));
  p.on('pageerror', (e) => note(`page: ${e}`));
  // the public list of best times is for people
  if (REAL) await p.route('**/api/board/**', (r) => (r.request().method() === 'POST' ? r.fulfill({ json: { rank: null, best: 0, improved: false } }) : r.continue()));
  await p.addInitScript((q) => {
    try {
      const k = 'gravity-feud:1';
      if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify({ settings: { graphics: { quality: q } } }));
    } catch {}
  }, quality);
  // the film before each race has its own test
  if (!film) await p.addInitScript('window.__noOpening = true');
  if (init) await p.addInitScript(init);
  await p.goto(url, { waitUntil: 'domcontentloaded' });
  await p.waitForFunction('(window.__game && window.__game.phase === "menu") || !document.getElementById("sorry").hidden', null, { timeout: 40000 });
  if (await p.evaluate('!document.getElementById("sorry").hidden')) throw new Error(await p.evaluate('document.getElementById("sorry").innerText'));
  return p;
}
/** window.__pads: controllers that tests can press. kind: 'xbox' | 'ps' | 'ps-raw' */
export const fakePads = (kinds) => `(() => {
  const ids = { xbox: 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)', ps: 'Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)', 'ps-raw': '054c-09cc-Wireless Controller' };
  window.__rumbles = [];
  window.__pads = ${JSON.stringify(kinds)}.map((k, index) => ({
    id: ids[k], index, connected: true, mapping: k === 'ps-raw' ? '' : 'standard', timestamp: 0,
    axes: k === 'ps-raw' ? [0, 0, 0, -1, -1, 0, 0, 0, 0, 3.28] : [0, 0, 0, 0],
    buttons: Array.from({ length: 18 }, () => ({ pressed: false, touched: false, value: 0 })),
    vibrationActuator: { type: 'dual-rumble', effects: ['dual-rumble', 'trigger-rumble'], playEffect: (t, p) => { window.__rumbles.push([index, t, p.strongMagnitude, p.weakMagnitude, p.duration]); return Promise.resolve('complete'); }, reset: () => Promise.resolve('complete') },
  }));
  window.__press = (i, b, v = 1) => { const q = window.__pads[i].buttons[b]; q.value = v; q.pressed = v > 0.1; };
  navigator.getGamepads = () => window.__pads;
})()`;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/**
 * Let the race on this page run on by so many milliseconds of ITS time, and by three pictures at least. On a slow or busy machine that
 * takes longer than by the clock on the wall, and a button held "for a moment" is really seen by the game.
 */
export const ride = (p, ms) => p.evaluate((s) => new Promise((done) => {
  const g = window.__game;
  const from = g.race.sim.time;
  const late = performance.now() + 90000;
  let seen = 0;
  const look = () => ((++seen > 3 && g.race.sim.time >= from + s) || performance.now() > late ? done() : requestAnimationFrame(look));
  look();
}), ms / 1000);
/**
 * One move, played and watched inside the page: as soon as the rider is ready the buttons go down one after the other, by the race's own
 * clock, and every picture is looked at until the result shows. Sent from outside, step by step, a busy machine lets him fall over
 * before the next command arrives. All of it is source text: `r` is the rider, `g` the game.
 * steps: [seconds from the start, what to do][]; answers with what `see` found, or null
 */
export const move = (p, { ready = 'r.s.mode === 0 && r.s.speed > 2', before = '', steps, see, within = 3 }) => p.evaluate(`new Promise((done) => {
  const g = window.__game;
  const r = g.race.sim.riders[g.race.humans()[0]];
  const pad = window.__pads[0];
  const steps = [${steps.map(([t, what]) => `[${t}, () => { ${what} }]`).join(', ')}];
  const late = performance.now() + 60000;
  let from = -1;
  const look = () => {
    const now = g.race.sim.time;
    if (from < 0 && (${ready})) { ${before}; from = now; }
    if (from >= 0) {
      while (steps.length && now - from >= steps[0][0]) steps.shift()[1]();
      const seen = ${see};
      if (seen) { steps.forEach((q) => q[1]()); return done(seen); }
      if (!steps.length && now - from > ${within}) return done(null);
    }
    if (performance.now() > late) { steps.forEach((q) => q[1]()); return done(null); }
    requestAnimationFrame(look);
  };
  look();
})`);
export function report(name, checks, errors = []) {
  let bad = 0;
  for (const [what, ok, extra] of checks) {
    if (!ok) bad++;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${what}${extra !== undefined ? ` (${extra})` : ''}`);
  }
  for (const e of new Set(errors)) {
    bad++;
    console.log(`FAIL ${name}: console error: ${e}`);
  }
  return bad;
}
