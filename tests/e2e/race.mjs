/** Every mountain from the gate to the results and back to the menu, in the built game, with pictures taken along the way. */
import { writeFileSync } from 'node:fs';
import { chrome, open, report, servers, sleep } from './lib.mjs';

const shots = process.env.SHOTS;
const srv = await servers();
const { ctx, close } = await chrome({ width: 1280, height: 800 });
let bad = 0;
async function ride(track) {
  const p = await open(ctx, srv.url, { quality: process.env.Q ?? 'high' });
  const shot = async (n) => shots && writeFileSync(`${shots}_${track}_${n}.png`, await p.screenshot());
  const checks = [];
  await p.evaluate(async (t) => {
    const g = window.__game;
    await g.startRace({ mode: 'race', track: t, players: [{ device: 'kb1', look: g.profile.look }], bots: 7, difficulty: 2, fighting: true });
    g.race.autopilot(g.race.humans()[0]);
  }, track);
  await p.waitForFunction('window.__game.race.sim.phase === "race"', null, { timeout: 20000 });
  // jump ahead by running the rules without drawing, then look at a second of the real thing
  const ahead = (part) => p.evaluate((q) => {
    const { race } = window.__game;
    const { sim } = race;
    const me = sim.riders[window.__game.race.humans()[0]].s;
    const goal = sim.world.finishS * q;
    let n = 0;
    while (me.progress < goal && n++ < 2000) race.update(0.1);
    return { t: sim.time, at: me.progress, n };
  }, part);
  const nan = () => p.evaluate(() => window.__game.race.sim.riders.some((r) => !Number.isFinite(r.s.x + r.s.y + r.s.z + r.s.vx + r.s.vy + r.s.vz)));
  let broken = false;
  for (const q of [0.22, 0.45, 0.7]) {
    await ahead(q);
    await sleep(900);
    await shot(Math.round(q * 100));
    broken ||= await nan();
  }
  checks.push(['positions stay sane', !broken]);
  const e = await ahead(0.975);
  checks.push(['reaches the finish straight', e.at > 0, `${e.t.toFixed(1)} s`]);
  await p.waitForFunction('window.__game.phase === "results"', null, { timeout: 16000 });
  await sleep(2600);
  await shot('results');
  const r = await p.evaluate(() => {
    const g = window.__game;
    const text = document.body.innerText;
    return { all: g.race.looks.filter((l) => text.toLowerCase().includes(l.name.toLowerCase())).length, me: g.race.sim.riders[g.race.humans()[0]].s.finishTime, fps: g.fps };
  });
  checks.push(['results name all eight riders', r.all === 8, r.all]);
  checks.push(['my time is a real time', r.me > 60 && r.me < 240, `${r.me.toFixed(2)} s`]);
  if (track === 'blackpine') {
    // waits for what happens, not for a time: other tests may be keeping the computer busy
    const until = (f, arg) => p.waitForFunction(f, arg, { timeout: 25000 }).catch(() => {});
    await p.getByText('Replay', { exact: true }).first().click();
    await until(() => window.__game.watching().time > 0.05 && !!document.querySelector('.again'));
    const a = await p.evaluate(() => ({ t: window.__game.watching().time, tag: !!document.querySelector('.again') }));
    await until((t) => window.__game.watching().time > t + 0.6, a.t);
    await shot('replay');
    const b = await p.evaluate(() => ({ t: window.__game.watching().time, still: window.__game.race.shown.every((s) => s.speed < 0.5) }));
    checks.push(['the replay runs from the start', a.tag && a.t < 4 && b.t > a.t + 0.5 && !b.still, `${a.t.toFixed(1)} s, then ${b.t.toFixed(1)} s`]);
    await p.keyboard.press('Escape', { delay: 60 });
    await until(() => !document.querySelector('.again') && document.body.innerText.includes('Race again'));
    checks.push(['and leads back to the results', await p.evaluate(() => !document.querySelector('.again') && document.body.innerText.includes('Race again'))]);
  }
  await p.evaluate(() => window.__game.quitToMenu());
  await p.waitForFunction('window.__game.phase === "menu"', null, { timeout: 40000 }).catch(() => {});
  const back = await p.evaluate(() => ({ phase: window.__game.phase, best: JSON.parse(localStorage.getItem('gravity-feud:1') ?? '{}') }));
  checks.push(['back in the menu', back.phase === 'menu', back.phase]);
  const n = report(track, checks, p.errors);
  await p.close();
  return n;
}
try {
  const list = process.argv.slice(2).length ? process.argv.slice(2) : ['blackpine', 'rustback', 'highline', 'millrace', 'bonespur', 'whiteout'];
  // three at a time: more would only starve each other
  for (let i = 0; i < list.length; i += 3) bad += (await Promise.all(list.slice(i, i + 3).map((t) => ride(t).catch((e) => (console.log(`FAIL ${t}: ${String(e).slice(0, 400)}`), 1))))).reduce((a, b) => a + b, 0);
} finally {
  await close();
  srv.stop();
}
process.exit(bad ? 1 : 0);
