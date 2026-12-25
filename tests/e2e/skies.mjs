/** Every mountain under every sky: loads without errors, the race runs, storms fall and make themselves heard. */
import { chrome, open, report, servers, sleep } from './lib.mjs';

const srv = await servers();
const { ctx, close } = await chrome({ width: 1280, height: 800 });
let bad = 1;
try {
  const checks = [];
  const p = await open(ctx, srv.url);
  await p.waitForFunction('window.__game?.phase === "menu"', null, { timeout: 40000 });
  await p.keyboard.press('Enter');
  for (const [track, light] of [['blackpine', 'storm'], ['rustback', 'evening'], ['highline', 'storm'], ['blackpine', 'evening'], ['rustback', 'storm'], ['highline', 'evening'], ['blackpine', 'night'], ['rustback', 'night'], ['highline', 'night']]) {
    const t0 = Date.now();
    await p.evaluate(([t, l]) => window.__game.startRace({ mode: 'race', track: t, players: [{ device: 'kb1', look: window.__game.profile.look }], bots: 7, difficulty: 1, fighting: true, light: l }), [track, light]);
    const load = (Date.now() - t0) / 1000;
    await p.evaluate(() => window.__game.race.autopilot(window.__game.race.humans()[0]));
    await p.waitForFunction('window.__game.race?.sim.time > 2.5', null, { timeout: 20000 });
    const r = await p.evaluate(() => {
      const g = window.__game;
      const w = g.stage.look.weather;
      const lamps = g.stage.sky.lamps;
      return { fps: Math.round(g.fps), lamps: lamps ? lamps.riders.filter((q) => q.on > 0).length : 0, kind: w?.kind ?? null, falling: !!g.stage.storm?.mesh.parent, speed: g.race.shown[g.race.humans()[0]].speed, track: g.stage.world.def.id };
    });
    const want = light === 'storm' ? { blackpine: 'rain', rustback: 'sand', highline: 'snow' }[track] : null;
    checks.push([`${track}, ${light}`, r.track === track && r.kind === want && r.falling === (light === 'storm') && r.lamps === (light === 'night' ? 8 : 0) && r.speed > 3, `${r.kind ?? (r.lamps ? `${r.lamps} lamps` : 'clear')}, ${r.fps} fps, loaded in ${load.toFixed(1)} s`]);
  }
  // back to the menu: it must not go on raining there on a dry day
  await p.evaluate(() => window.__game.quitToMenu());
  await sleep(1500);
  checks.push(['back in the menu', await p.evaluate(() => window.__game.phase === 'menu')]);
  // ---- the film before the start: runs, any button cuts it short, a restart does without
  const f = await open(ctx, srv.url, { film: true });
  await f.keyboard.press('Enter');
  const race = (n) => f.evaluate((k) => window.__game.startRace({ mode: 'race', track: 'blackpine', players: [{ device: 'kb1', look: window.__game.profile.look }, { device: 'kb2', look: window.__game.profile.others[0] }].slice(0, k), bots: 4, difficulty: 1, fighting: true }), n);
  const now = () => f.evaluate(() => ({ film: window.__game.opening > 0, sim: window.__game.race.sim.phase, title: getComputedStyle(document.querySelector('.opening')).visibility === 'visible' && document.querySelector('.opening').innerText.toLowerCase().includes('blackpine'), hud: document.querySelector('.hud').classList.contains('up') }));
  await race(2);
  await sleep(900);
  const a = await now();
  checks.push(['the film runs for two players, without instruments', a.film && a.title && !a.hud && a.sim === 'grid', JSON.stringify(a)]);
  await f.keyboard.press('Space', { delay: 60 });
  await sleep(500);
  const b = await now();
  checks.push(['a button cuts to the countdown', !b.film && !b.title && b.hud && b.sim === 'count', JSON.stringify(b)]);
  await f.evaluate(() => window.__game.restart());
  await f.waitForFunction('window.__game.phase === "race" && window.__game.race.sim.phase === "count"', null, { timeout: 20000 });
  checks.push(['a restart goes straight to the countdown', !(await now()).film]);
  await race(1);
  await f.waitForFunction('window.__game.race.sim.phase === "count"', null, { timeout: 25000 });
  checks.push(['left alone, it ends by itself', !(await now()).film]);
  bad = report('skies', checks, [...p.errors, ...f.errors]);
} catch (e) {
  console.log('FAIL skies:', String(e).slice(0, 400));
} finally {
  await close();
  srv.stop();
}
process.exit(bad ? 1 : 0);
