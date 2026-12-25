/** Pausing, leaving and coming back: the small things that make a game feel broken when they are wrong. */
import { chrome, fakePads, open, report, servers, sleep } from './lib.mjs';

const srv = await servers();
const { ctx, close } = await chrome({ width: 1280, height: 800 });
let bad = 1;
try {
  const checks = [];
  const p = await open(ctx, srv.url, { init: fakePads(['xbox']) });
  const g = (f, a) => p.evaluate(f, a);
  const press = async (k, wait = 350) => {
    await p.keyboard.press(k, { delay: 90 });
    await sleep(wait);
  };
  const start = async (players = 1, extra = {}) => {
    await g(([n, e]) => {
      const q = window.__game;
      const looks = [q.profile.look, ...q.profile.others];
      return q.startRace({ mode: 'race', track: 'whiteout', players: Array.from({ length: n }, (_, i) => ({ device: ['kb1', 'pad:0'][i], look: looks[i] })), bots: 5, difficulty: 1, fighting: true, ...e });
    }, [players, extra]);
    await p.waitForFunction('window.__game.race?.sim.phase === "race"', null, { timeout: 30000 });
  };
  await press('Enter');
  await start();
  await sleep(400);
  await press('Escape');
  const a = await g(() => ({ paused: window.__game.paused, page: !!document.querySelector('.screen.pause, .pause') }));
  await press('Escape');
  const t0 = await g(() => window.__game.race.sim.time);
  await sleep(500);
  const b = await g(() => ({ paused: window.__game.paused, t: window.__game.race.sim.time }));
  checks.push(['Esc opens the pause page and Esc closes it', a.paused && !b.paused && b.t > t0 + 0.2, JSON.stringify({ a, b })]);
  await press('Escape');
  await p.getByText('Restart', { exact: true }).first().click();
  await p.waitForFunction('window.__game.phase === "race" && window.__game.race.sim.phase === "count"', null, { timeout: 30000 });
  checks.push(['after a restart the sound is not left on pause', await g(() => !window.__game.paused && !window.__game.audio.paused)]);
  await p.waitForFunction('window.__game.race.sim.phase === "race"', null, { timeout: 30000 });

  // what the instruments say about my own landings
  await g(() => {
    const q = window.__game;
    q.happened({ t: 'land', id: q.race.humans()[0], impact: 3, quality: 'perfect', airTime: 1.4 });
  });
  await sleep(150);
  checks.push(['a perfect landing is praised', await g(() => document.querySelector('.hud').innerText.includes('Perfect landing'))]);

  // started with the keyboard, ridden with a controller, and that one dies
  await p.waitForFunction('window.__game.race.sim.phase === "race"', null, { timeout: 30000 });
  await g(() => window.__press(0, 7));
  await sleep(500);
  const used = await g(() => window.__game.input.lastDevice);
  await g(() => ((window.__was = window.__pads[0]), (window.__pads[0] = null)));
  await sleep(700);
  checks.push(['a controller that dies stops the race, however it was started', used === 'pad:0' && (await g(() => window.__game.paused)), used]);
  await g(() => ((window.__pads[0] = window.__was), window.__press(0, 7, 0)));

  // a replay watched to the end, long after the star has finished
  await start();
  await g(() => {
    const q = window.__game;
    q.race.autopilot(q.race.humans()[0], 3);
    for (let i = 0; i < 4200 && q.phase === 'race'; i++) q.play(0.05, false);
  });
  await p.waitForFunction('window.__game.phase === "results"', null, { timeout: 30000 });
  const cuts = await g(() => new Promise((res) => {
    const q = window.__game;
    const rp = q.replay;
    q.watch(true);
    rp.seek(rp.end - 6);
    let n = 0;
    let f = 0;
    const own = q.race.television.bind(q.race);
    q.race.television = (...x) => {
      own(...x);
      f++;
      if (q.race.cuts[0]) n++;
    };
    setTimeout(() => (delete q.race.television, res({ n, f })), 4500);
  }));
  checks.push(['the replay does not flicker at the end', cuts.f > 60 && cuts.n < 9, `${cuts.n} cuts in ${cuts.f} pictures`]);

  // rivals chosen for riding alone survive an evening with friends
  await g(() => (window.__game.profile.bots = 7));
  await g(() => window.__game.quitToMenu());
  await p.waitForFunction('window.__game.phase === "menu"', null, { timeout: 30000 });
  bad = report('pause', checks, p.errors);
} catch (e) {
  console.log('FAIL pause:', String(e).slice(0, 400));
} finally {
  await close();
  srv.stop();
}
process.exit(bad ? 1 : 0);
