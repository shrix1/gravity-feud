/** Where does the script time go? node tools/profile.mjs [track] [players] [quality] [light]. Uses the dev server. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { fakePads } from '../tests/e2e/lib.mjs';

const [, , track = 'blackpine', players = '4', quality = 'high', light = 'day'] = process.argv;
const dir = mkdtempSync(path.join(tmpdir(), 'gfq-'));
const ctx = await chromium.launchPersistentContext(dir, {
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  viewport: { width: 1440, height: 900 },
  args: ['--no-first-run', '--enable-gpu', '--use-angle=metal', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--mute-audio', '--disable-frame-rate-limit', '--disable-gpu-vsync'],
});
try {
  const p = ctx.pages()[0] ?? (await ctx.newPage());
  const seen = new Set();
  p.on('pageerror', (e) => {
    const t = String(e).slice(0, 300);
    if (!seen.has(t)) console.log('PAGE ERROR', t);
    seen.add(t);
  });
  await p.addInitScript(fakePads(['xbox', 'ps', 'xbox', 'ps']));
  await p.addInitScript((q) => localStorage.setItem('gravity-feud:1', JSON.stringify({ settings: { graphics: { quality: q } } })), quality);
  await p.goto(process.env.URL ?? 'http://127.0.0.1:5199/', { waitUntil: 'domcontentloaded' });
  await p.waitForFunction('window.__game && window.__game.phase === "menu"', null, { timeout: 40000 });
  await p.evaluate(async ([t, n, l]) => {
    const g = window.__game;
    const looks = [g.profile.look, ...g.profile.others];
    await g.startRace({ mode: 'race', track: t, players: Array.from({ length: n }, (_, i) => ({ device: `pad:${i}`, look: looks[i] })), bots: 8 - n, difficulty: 1, fighting: true, light: l });
    g.race.humans().forEach((i) => g.race.autopilot(i));
  }, [track, Number(players), light]);
  await p.waitForFunction('window.__game.race.sim.time > 9', null, { timeout: 40000 });
  if (process.env.COUNT) {
    // who draws what: one frame, grouped by pass and by the kind of thing
    const list = await p.evaluate(() => new Promise((res) => {
      const g = window.__game;
      const b = g.gfx.renderer.backend;
      const own = b.draw;
      const m = {};
      let frames = 0;
      const name = (o) => {
        const chain = [];
        for (let q = o; q && chain.length < 5; q = q.parent) if (q.name) chain.push(q.name.replace(/[0-9]+/g, '#'));
        return chain.join(' < ') || o.type + ':' + (o.material?.type ?? '');
      };
      b.draw = function (ro, info) {
        const pass = ro.context.depthTexture && !ro.context.textures?.length ? 'shadow' : ro.camera?.isOrthographicCamera ? (ro.object.isQuadMesh || /Quad/.test(ro.object.type) ? 'effect' : 'shadow?') : 'main';
        const k = pass + ' | ' + name(ro.object) + (ro.drawParams?.instanceCount > 1 || ro.object.geometry?.isInstancedBufferGeometry ? ' (inst)' : '');
        const q = ro.getDrawParameters?.() ?? {};
        const e = (m[k] ??= [0, 0]);
        e[0]++;
        e[1] += ((q.vertexCount ?? 0) * (q.instanceCount ?? 1)) / 3;
        return own.call(this, ro, info);
      };
      const f = () => {
        if (++frames < 3) return requestAnimationFrame(f);
        delete b.draw;
        res(Object.entries(m).map(([k, v]) => [k, v[0] / 2, v[1] / 2]).sort((x, y) => y[2] - x[2]));
      };
      requestAnimationFrame(f);
    }));
    console.log(`draws in a frame: ${list.reduce((x, y) => x + y[1], 0).toFixed(0)}`);
    for (const [k, v, t] of list.slice(0, 60)) console.log(String(v.toFixed(0)).padStart(5), `${(t / 1000).toFixed(0)}k`.padStart(7), k);
    process.exitCode = 0;
    throw new Error('counted');
  }
  const c = await ctx.newCDPSession(p);
  await c.send('Profiler.enable');
  await c.send('Profiler.setSamplingInterval', { interval: 200 });
  const count = () => p.evaluate(() => { const i = window.__game.gfx.renderer.info; return { frame: i.frame, calls: i.render.calls, draws: i.render.drawCalls, tris: i.render.triangles }; });
  const a = await count();
  const t0 = Date.now();
  await c.send('Profiler.start');
  await p.waitForTimeout(4000);
  const { profile } = await c.send('Profiler.stop');
  const b = await count();
  const secs = (Date.now() - t0) / 1000;
  const self = new Map();
  const kids = new Map(profile.nodes.map((n) => [n.id, n]));
  const dt = profile.timeDeltas;
  const time = new Map();
  profile.samples.forEach((id, i) => time.set(id, (time.get(id) ?? 0) + dt[i]));
  // inclusive time per function as well: walk down from the root
  const incl = new Map();
  const walk = (id, seen) => {
    const n = kids.get(id);
    const key = `${n.callFrame.functionName || '(anonymous)'} ${n.callFrame.url.split('/').pop().split('?')[0]}:${n.callFrame.lineNumber + 1}`;
    let t = time.get(id) ?? 0;
    self.set(key, (self.get(key) ?? 0) + t);
    const first = !seen.has(key);
    if (first) seen.add(key);
    for (const k of n.children ?? []) t += walk(k, seen);
    if (first) {
      seen.delete(key);
      incl.set(key, (incl.get(key) ?? 0) + t);
    }
    return t;
  };
  walk(profile.nodes[0].id, new Set());
  const frames = await p.evaluate(() => window.__game.fps);
  const total = dt.reduce((x, y) => x + y, 0);
  const show = (m, n) => [...m].sort((x, y) => y[1] - x[1]).slice(0, n).map(([k, v]) => `${((v / total) * 100).toFixed(1).padStart(5)}% ${k}`).join('\n');
  console.log(`${track}, ${players} players, ${quality}: ${frames.toFixed(0)} fps; per second ${((b.calls - a.calls) / secs).toFixed(0)} passes; now ${b.draws} draws, ${b.tris} triangles`);
  console.log('--- own time');
  console.log(show(self, 22));
  console.log('--- with everything called');
  console.log(show(incl, 45));
} catch (e) {
  if (!/counted/.test(String(e))) throw e;
} finally {
  await ctx.close().catch(() => {});
  rmSync(dir, { recursive: true, force: true });
}
