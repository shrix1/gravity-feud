/** Things that go wrong in real life: many races in a row, a resized window, an unplugged controller, an update, no WebGPU. */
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
      ['heap does not grow', pairs.every(([a, b]) => b.heap < a.heap * 1.03 + 6), pairs.map(([a, b]) => `${a.heap.toFixed(0)}->${b.heap.toFixed(0)}`).join(' ')],
      ['graphics memory does not grow', pairs.every(([a, b]) => b.total <= a.total * 1.01 + 3), pairs.map(([a, b]) => `${a.total.toFixed(0)}->${b.total.toFixed(0)}`).join(' ')],
      ['geometries do not pile up', pairs.every(([a, b]) => b.geo <= a.geo + 1), pairs.map(([a, b]) => `${a.geo}->${b.geo}`).join(' ')],
      ['textures do not pile up', pairs.every(([a, b]) => b.tex <= a.tex + 1), pairs.map(([a, b]) => `${a.tex}->${b.tex}`).join(' ')],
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
  /** the game is updated while somebody has it open, a file does not arrive, somebody mistypes the address */
  async update() {
    const checks = [];
    const p = await open(ctx, srv.url, { quality: 'low' });
    const says = (re) => p.waitForFunction((r) => new RegExp(r, 'i').test(document.body.innerText), re.source, { timeout: 20000 }).then(() => true, () => false);
    // through the menus to another course than the one behind them, which is loaded already
    const setup = async () => {
      for (let i = 0; i < 12 && (await p.evaluate(() => document.querySelector('[data-screen]')?.dataset.screen)) !== 'setup'; i++) {
        await p.keyboard.press('Enter', { delay: 60 });
        await sleep(450);
      }
      await p.keyboard.press('ArrowRight', { delay: 60 });
      await sleep(250);
    };
    const start = () => p.keyboard.press('Enter', { delay: 60 });
    // the line breaks: a word about it, and the same page again
    await setup();
    await p.route(/world\.worker/, (r) => r.abort());
    await start();
    checks.push(['a mountain that does not arrive: the player is told', await says(/could not be loaded\. Check the connection/)]);
    checks.push(['and is not left on the loading screen', await says(/start race/)]);
    await p.unroute(/world\.worker/);
    await p.evaluate(() => (window.__before = true));
    await sleep(400);
    await start();
    checks.push(['the next try works', await p.waitForFunction('window.__game.phase === "race"', null, { timeout: 40000 }).then(() => true, () => false)]);
    // a new version is out: the old files are gone and the start page names another script
    await p.evaluate(() => window.__game.quitToMenu());
    await p.waitForFunction('window.__game.phase === "menu"', null, { timeout: 20000 });
    let old = true;
    await p.route(/world\.worker/, (r) => (old ? r.fulfill({ status: 404, body: '' }) : r.continue()));
    p.on('request', (r) => (old &&= r.resourceType() !== 'document'));
    await p.route(srv.url, (r) => (r.request().resourceType() === 'fetch' ? r.fulfill({ status: 200, contentType: 'text/html', body: '<script type="module" src="./assets/index-NEWBUILD.js"></script>' }) : r.continue()));
    await setup();
    await start();
    checks.push(['an old page loads itself again', await p.waitForFunction('!window.__before && window.__game && window.__game.phase === "menu"', null, { timeout: 40000 }).then(() => true, () => false)]);
    checks.push(['and says why', await says(/has been updated/)]);
    const mine = p.errors.filter((e) => !/world worker|could not be loaded|ERR_FAILED/i.test(e));
    await p.close();
    // an old page in a room: it renews itself before the race, or two versions of the course would be in one race
    const host = await open(ctx, srv.url, { quality: 'low' });
    const guest = await open(ctx, srv.url, { quality: 'low' });
    await guest.evaluate((c) => window.__game.net.join(c), await host.evaluate(async () => (await window.__game.net.create({ public: false })).code));
    let stale = true;
    await guest.route(srv.url, (r) => (r.request().resourceType() === 'fetch' && stale ? r.fulfill({ status: 200, contentType: 'text/html', body: '<script type="module" src="./assets/index-NEWBUILD.js"></script>' }) : r.continue()));
    guest.on('request', (r) => (stale &&= r.resourceType() !== 'document'));
    await guest.evaluate(() => (window.__before = true));
    await host.evaluate(() => window.__game.net.start());
    checks.push(['an old page in a room renews itself and rides along', await guest.waitForFunction('!window.__before && window.__game && window.__game.phase === "race" && !!window.__game.raceNet', null, { timeout: 60000 }).then(() => true, () => false)]);
    await host.close();
    await guest.close();
    // the page arrives, its script does not
    const q = await ctx.newPage();
    await q.route(/assets\/index-.*\.js/, (r) => r.fulfill({ status: 404, body: '' }));
    await q.goto(srv.url);
    const sorry = await q.waitForFunction('!document.getElementById("sorry").hidden && document.getElementById("sorry").innerText', null, { timeout: 8000 }).then((h) => h.jsonValue(), () => '');
    checks.push(['a missing main script is no black page', /could not be downloaded/.test(sorry), sorry.replace(/\s+/g, ' ').slice(0, 120)]);
    // what the server says
    const page = await (await fetch(srv.url)).text();
    const js = await fetch(new URL(/assets\/index-[^"]+\.js/.exec(page)[0], srv.url));
    checks.push(['scripts are asked for again on each visit', js.status === 200 && /javascript/.test(js.headers.get('content-type')) && !/immutable/.test(js.headers.get('cache-control') ?? ''), js.headers.get('cache-control')]);
    const gone = await fetch(new URL('assets/index-OLDBUILD.js', srv.url));
    checks.push(['a script that is gone is a 404 nobody keeps', gone.status === 404 && !/immutable|max-age=[1-9]/.test(gone.headers.get('cache-control') ?? ''), `${gone.status} ${gone.headers.get('cache-control')}`]);
    await q.goto(new URL('some/where/else', srv.url).href);
    await q.click('a');
    checks.push(['a mistyped address leads back to the start', q.url() === srv.url, q.url()]);
    await q.close();
    return report('update', checks, mine);
  },
  /** one file gets lost on the way: it is asked for again, nobody rides as a stand-in and nothing solid is invisible */
  async lost() {
    const checks = [];
    const errors = [];
    for (const re of [/rider\/rider\.glb/, /bike_rig\.json/, /basis_transcoder\.wasm/, /assets\/rocks\.json/, /props\/crate_a\.glb/, /audio\/sfx/]) {
      let left = 1;
      const once = (r) => (left-- > 0 ? r.abort('connectionreset') : r.continue());
      await ctx.route(re, once);
      const p = await open(ctx, srv.url, { quality: 'low' }).catch((e) => (errors.push(`${re.source}: ${String(e).slice(0, 200)}`), null));
      if (p) {
        const good = await p.waitForFunction(() => {
          const g = window.__game;
          let balls = 0;
          g.stage.scene.traverse((o) => (balls += o.isMesh && o.geometry.type === 'IcosahedronGeometry' ? 1 : 0));
          return g.models.real.rider && g.models.real.bike && !!g.dresser.rig && !balls && g.stage.foliage.group.children.some((o) => /^stone/.test(o.name)) && g.audio.unpacked;
        }, null, { timeout: 15000 }).then(() => true, () => false);
        checks.push([`${re.source.replaceAll('\\', '')} lost once: everything is there all the same`, good && left < 1]);
        errors.push(...p.errors.filter((e) => !/ERR_CONNECTION_RESET/.test(e)));
        await p.close();
      }
      await ctx.unroute(re, once);
    }
    return report('lost', checks, errors);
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
    // one from before 2022 cannot even read the script
    const q = await ctx.newPage();
    await q.addInitScript(() => delete Navigator.prototype.gpu);
    await q.route(/assets\/index-.*\.js/, (r) => r.fulfill({ contentType: 'text/javascript', body: 'class A { static ~{ } }' }));
    await q.goto(srv.url, { waitUntil: 'load' });
    const text = await q.evaluate(() => (document.getElementById('sorry').hidden ? '' : document.getElementById('sorry').innerText));
    await q.close();
    return n + report('without WebGPU', [['also when the script cannot be read', /WebGPU/.test(text), text.replace(/\s+/g, ' ').slice(0, 60)]]);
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
