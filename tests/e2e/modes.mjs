/** Time trial with a ghost and the public board, and a whole cup, in the built game against the real server code. */
import { writeFileSync } from 'node:fs';
import { chrome, open, report, servers, sleep } from './lib.mjs';

const shots = process.env.SHOTS;
const srv = await servers();
const { ctx, close } = await chrome({ width: 1280, height: 800 });
let bad = 0;
const shot = async (p, n) => shots && writeFileSync(`${shots}_${n}.png`, await p.screenshot());
/** let the demo pilot ride and skip the boring part */
const ride = async (p, part = 0.98) => {
  await p.waitForFunction('window.__game.phase === "race" && window.__game.race.sim.phase === "race"', null, { timeout: 25000 });
  await p.evaluate((q) => {
    const g = window.__game;
    const i = g.race.humans()[0];
    g.race.autopilot(i);
    const me = g.race.sim.riders[i].s;
    let n = 0;
    // in steps of a sixtieth, exactly like frames, so that recordings are complete
    while (me.progress < g.race.sim.world.finishS * q && n++ < 16000) {
      for (const e of g.race.update(1 / 60)) void e;
      if (g.recorder && g.race.sim.phase === 'race') g.recorder.push(me, g.race.sim.time);
    }
  }, part);
};
async function trial() {
  const p = await open(ctx, srv.url, { quality: 'medium' });
  const checks = [];
  const go = () => p.evaluate(async () => {
    const g = window.__game;
    g.profile.look.name = 'Ghosty';
    await g.startRace({ mode: 'trial', track: 'highline', players: [{ device: 'kb1', look: g.profile.look }], bots: 0, difficulty: 1, fighting: false });
  });
  checks.push(['the board answers and is empty', JSON.stringify(await p.evaluate(() => window.__game.board('highline'))) === '[]']);
  await go();
  checks.push(['first run has no ghost', (await p.evaluate(() => window.__game.race.behindGhost(0))) === null]);
  await ride(p);
  await p.waitForFunction('window.__game.phase === "results"', null, { timeout: 15000 });
  const rows = await p.evaluate(() => window.__game.board('highline'));
  checks.push(['my time is on the board', rows?.length === 1 && rows[0].me && rows[0].name === 'Ghosty', JSON.stringify(rows)]);
  const size = await p.evaluate(() => localStorage.getItem('gravity-feud:ghost:highline')?.length ?? 0);
  checks.push(['the ghost is kept', size > 5000, `${(size / 1024).toFixed(0)} kB`]);
  await sleep(1500);
  await shot(p, 'trial_results');
  await go();
  await ride(p, 0.3);
  // hold the player back so that the ghost is in the picture
  await p.evaluate(() => { const g = window.__game; g.race.pilots[0] = null; });
  await sleep(1400);
  const d = await p.evaluate(() => {
    const g = window.__game;
    let see = 0;
    g.stage.scene.traverse((o) => { if (o.isSkinnedMesh && o.material.maskNode && o.visible) see++; });
    return { delta: g.race.behindGhost(0), see };
  });
  checks.push(['the second run has a ghost and a time difference', d.delta !== null && d.see > 0, d.delta?.toFixed(2)]);
  await shot(p, 'trial_ghost');
  await p.evaluate(() => { const g = window.__game; g.settings.ghost = 'best'; g.save(); });
  await go();
  checks.push(['the fastest online run can be the ghost', await p.evaluate(() => !!window.__game.race.ghost)]);
  const n = report('trial', checks, p.errors);
  await p.close();
  return n;
}
async function cup() {
  const p = await open(ctx, srv.url, { quality: 'low' });
  const checks = [];
  await p.evaluate(async () => {
    const g = window.__game;
    g.profile.look.name = 'Cuppy';
    await g.startCup({ legs: ['blackpine', 'rustback', 'highline'], mode: 'race', track: 'blackpine', players: [{ device: 'kb1', look: g.profile.look }], bots: 7, difficulty: 1, fighting: true });
  });
  const names = [];
  const tracks = [];
  for (let round = 1; round <= 3; round++) {
    await ride(p);
    tracks.push(await p.evaluate(() => window.__game.cfg.track));
    await p.waitForFunction('window.__game.phase === "results"', null, { timeout: 20000 });
    const c = await p.evaluate(() => structuredClone(window.__game.cup));
    names.push(c.table.map((r) => r.name).sort().join());
    const given = c.table.reduce((a, r) => a + r.gained, 0);
    const total = c.table.reduce((a, r) => a + r.points, 0);
    checks.push([`race ${round}: 58 points given, ${58 * round} in all`, given === 58 && total === 58 * round && c.over === (round === 3), `${given}/${total}`]);
    checks.push([`race ${round}: table in order`, c.table.every((r, i) => !i || r.points <= c.table[i - 1].points)]);
    await sleep(round === 3 ? 3500 : 1200);
    await shot(p, `cup_${round}`);
    if (round < 3) await p.evaluate(() => window.__game.nextCupRace());
  }
  checks.push(['three different mountains', new Set(tracks).size === 3, tracks.join(' ')]);
  checks.push(['the same rivals every time', new Set(names).size === 1]);
  await p.evaluate(() => window.__game.quitToMenu());
  checks.push(['the cup ends with the menu', await p.evaluate(() => window.__game.cup === null)]);
  const n = report('cup', checks, p.errors);
  await p.close();
  return n;
}
try {
  const what = { trial, cup };
  const list = process.argv.slice(2).length ? process.argv.slice(2) : ['trial', 'cup'];
  bad = (await Promise.all(list.map((k) => what[k]().catch((e) => (console.log(`FAIL ${k}: ${String(e).slice(0, 500)}`), 1))))).reduce((a, b) => a + b, 0);
} finally {
  await close();
  srv.stop();
}
process.exit(bad ? 1 : 0);
