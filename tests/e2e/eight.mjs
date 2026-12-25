/**
 * Eight pages in one room, every one a real copy of the game: all start, all finish or are ranked, all show the same results.
 * Not part of "npm run e2e": eight races at once are a lot for one computer.   node tests/e2e/eight.mjs   (PATIENCE=5 on a busy one)
 */
import { chrome, open, report, servers, sleep } from './lib.mjs';

const srv = await servers();
const { ctx, close } = await chrome({ width: 320, height: 200 });
const N = 8;
let bad = 1;
try {
  const t0 = Date.now();
  const say = (what) => console.log(`     ${((Date.now() - t0) / 1000).toFixed(0)} s: ${what}`);
  const pages = [];
  // one after the other: eight at once would all wait for the same graphics card
  for (let i = 0; i < N; i++) pages.push(await open(ctx, srv.url));
  say('eight menus');
  const all = (f, a) => Promise.all(pages.map((p) => p.evaluate(f, a)));
  const wait = (f, timeout) => Promise.all(pages.map((p) => p.waitForFunction(f, null, { timeout }).then(() => true, () => false)));
  const code = await pages[0].evaluate(async () => {
    const g = window.__game;
    g.profile.look.name = 'Page 1';
    const { code } = await g.net.create({ public: false });
    g.net.configure({ track: 'rustback', bots: 0 });
    return code;
  });
  // the list as the server sends it; what is on the screen is looked at as well
  await all(() => window.__game.net.onResults((l) => (window.__list = l)));
  await Promise.all(pages.slice(1).map((p, i) => p.evaluate(async ([c, n]) => {
    window.__game.profile.look.name = n;
    await window.__game.net.join(c);
    window.__game.net.setReady(true);
  }, [code, `Page ${i + 2}`])));
  await pages[0].waitForFunction((n) => window.__game.net.room?.players.length === n, N, { timeout: 15000 });
  const checks = [['eight people in one room', true, code]];
  await pages[0].evaluate(() => {
    window.__game.net.setReady(true);
    window.__game.net.start();
  });
  const racing = await wait('window.__game.phase === "race" && window.__game.race?.sim.phase === "race" && !!window.__game.raceNet', 60000);
  say('racing');
  checks.push(['everybody starts', racing.every(Boolean), racing.map(Number).join('')]);
  await all(() => window.__game.race.autopilot(window.__game.raceNet.slot));
  const course = await pages[0].evaluate(() => window.__game.stage.world.def.id);
  checks.push(['on Rustback', course === 'rustback', course]);
  await sleep(20000);
  const mid = await all(() => ({ t: window.__game.race.sim.time, fps: Math.round(window.__game.fps), at: window.__game.race.sim.riders.map((r) => Math.round(r.s.progress)) }));
  console.log(mid.map((m, i) => `     page ${i + 1}: ${m.t.toFixed(1)} s, ${m.fps} fps, riders at ${m.at.join('/')} m`).join('\n'));
  checks.push(['everybody is on the move on every screen', mid.every((m) => m.at.length === N && m.at.every((v) => v > 30))]);
  const done = await wait('window.__game.phase === "results"', 240000);
  say('results');
  checks.push(['everybody gets to the results', done.every(Boolean), done.map(Number).join('')]);
  await sleep(3000);
  const lists = await all(() => (window.__list ?? []).map((r) => ({ name: r.name, place: r.place, time: Math.round(r.time * 1000) })));
  const named = await all(() => Array.from({ length: 8 }, (_, i) => `page ${i + 1}`).filter((n) => document.body.innerText.toLowerCase().includes(n)).length);
  const text = lists.map((l) => JSON.stringify(l));
  checks.push(['all eight pages show the same results', lists[0].length === N && text.every((q) => q === text[0]), [...new Set(text)].join('  |  ').slice(0, 700)]);
  checks.push(['and name everybody on the screen', named.every((n) => n === N), named.join('/')]);
  checks.push(['every place is given once', [...lists[0].map((r) => r.place)].sort((a, b) => a - b).join() === '1,2,3,4,5,6,7,8']);
  checks.push(['at least one of them has a time', lists[0].some((r) => r.time > 45000), `${lists[0].filter((r) => r.time > 0).length} of ${N}`]);
  bad = report('eight', checks, pages.flatMap((p) => p.errors));
} catch (e) {
  console.log('FAIL eight:', String(e).slice(0, 400));
} finally {
  await close();
  srv.stop();
}
process.exit(bad ? 1 : 0);
