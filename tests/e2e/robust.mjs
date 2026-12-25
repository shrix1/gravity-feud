/** Things that go wrong in real life: many races in a row, a resized window, an unplugged controller, no WebGPU. */
import { chrome, fakePads, open, report, servers, sleep } from './lib.mjs';

const srv = await servers();
const { ctx, close } = await chrome({ width: 960, height: 600 });
const what = {
  /** the same mountains again and again must not eat more and more memory */
  async leaks() {
    const p = await open(ctx, srv.url, { quality: 'medium' });
    const c = await ctx.newCDPSession(p);
    const rows = [];
    for (const t of ['rustback', 'highline', 'blackpine', 'rustback', 'highline', 'blackpine', 'rustback', 'highline', 'blackpine']) {
      await p.evaluate(async (track) => {
        const g = window.__game;
        await g.startRace({ mode: 'race', track, players: [{ device: 'kb1', look: g.profile.look }], bots: 7, difficulty: 1, fighting: true });
        g.race.autopilot(g.race.humans()[0]);
      }, t);
      await sleep(700);
      await c.send('HeapProfiler.collectGarbage');
      rows.push(await p.evaluate(() => {
        const m = window.__game.gfx.renderer.info.memory;
        return { heap: performance.memory.usedJSHeapSize / 1e6, geo: m.geometries, tex: m.textures, total: (m.total ?? 0) / 1e6 };
      }));
    }
    const say = (r) => `${r.heap.toFixed(0)} MB heap, ${r.geo} geometries, ${r.tex} textures, ${r.total.toFixed(0)} MB graphics`;
    // second and third visit to the same mountain
    const pairs = [[3, 6], [4, 7], [5, 8]].map(([a, b]) => [rows[a], rows[b]]);
    console.log(rows.map((r, i) => `     ${i + 1}: ${say(r)}`).join('\n'));
    const n = report('leaks', [
      ['heap does not grow', pairs.every(([a, b]) => b.heap < a.heap * 1.12 + 6), pairs.map(([a, b]) => `${a.heap.toFixed(0)}->${b.heap.toFixed(0)}`).join(' ')],
      ['graphics memory does not grow', pairs.every(([a, b]) => b.total <= a.total * 1.04 + 4), pairs.map(([a, b]) => `${a.total.toFixed(0)}->${b.total.toFixed(0)}`).join(' ')],
      ['geometries do not pile up', pairs.every(([a, b]) => b.geo <= a.geo + 4), pairs.map(([a, b]) => `${a.geo}->${b.geo}`).join(' ')],
      ['textures do not pile up', pairs.every(([a, b]) => b.tex <= a.tex + 4), pairs.map(([a, b]) => `${a.tex}->${b.tex}`).join(' ')],
    ], p.errors);
    await p.close();
    return n;
  },
  async window() {
    const p = await open(ctx, srv.url, { quality: 'low', init: fakePads(['xbox', 'ps']) });
    const checks = [];
    await p.evaluate(async () => {
      const g = window.__game;
      await g.startRace({ mode: 'race', track: 'blackpine', players: [{ device: 'pad:0', look: g.profile.look }, { device: 'pad:1', look: g.profile.others[0] }], bots: 2, difficulty: 1, fighting: true });
    });
    for (const [width, height] of [[1600, 900], [500, 700], [960, 600]]) {
      await p.setViewportSize({ width, height });
      await sleep(500);
      const r = await p.evaluate(() => [...document.querySelectorAll('canvas.view')].filter((c) => c.style.display !== 'none').map((c) => c.getBoundingClientRect()).reduce((a, q) => a + q.width * q.height, 0));
      checks.push([`${width}x${height} is filled`, r / (width * height) > 0.97, `${((r / (width * height)) * 100).toFixed(1)}%`]);
    }
    await p.waitForFunction('window.__game.race.sim.phase === "race"', null, { timeout: 15000 });
    // player two loses the cable
    await p.evaluate(() => { window.__pads[1] = null; });
    await sleep(700);
    const t0 = await p.evaluate(() => window.__game.race.sim.time);
    await sleep(500);
    const t1 = await p.evaluate(() => ({ t: window.__game.race.sim.time, text: document.body.innerText.toLowerCase() }));
    checks.push(['unplugged controller stops the race', t1.t - t0 < 0.05, (t1.t - t0).toFixed(2)]);
    checks.push(['and says so', /controller|pad/.test(t1.text)]);
    const n = report('window', checks, p.errors);
    await p.close();
    return n;
  },
  /** a browser without WebGPU gets a clear answer instead of a black page */
  async oldbrowser() {
    const p = await ctx.newPage();
    const errors = [];
    p.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
    await p.addInitScript(() => Object.defineProperty(navigator, 'gpu', { get: () => undefined }));
    await p.goto(srv.url, { waitUntil: 'domcontentloaded' });
    await p.waitForFunction('(window.__game && window.__game.phase === "menu") || !document.getElementById("sorry").hidden', null, { timeout: 30000 }).catch(() => {});
    const r = await p.evaluate(() => ({ menu: window.__game?.phase, sorry: document.getElementById('sorry').hidden ? '' : document.getElementById('sorry').innerText }));
    const n = report('without WebGPU', [['either plays or explains', r.menu === 'menu' || r.sorry.length > 20, r.sorry.replace(/\s+/g, ' ').slice(0, 160) || r.menu]], errors);
    await p.close();
    return n;
  },
};
let bad = 0;
try {
  const list = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(what);
  bad = (await Promise.all(list.map((k) => what[k]().catch((e) => (console.log(`FAIL ${k}: ${String(e).slice(0, 400)}`), 1))))).reduce((a, b) => a + b, 0);
} finally {
  await close();
  srv.stop();
}
process.exit(bad ? 1 : 0);
