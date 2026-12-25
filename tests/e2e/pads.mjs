/** The whole game with nothing but a controller: menus, riding, jumping, tricks, hitting, pausing. Once per controller family. */
import { chrome, fakePads, open, report, servers, sleep } from './lib.mjs';

const srv = await servers();
const { ctx, close } = await chrome({ width: 800, height: 500 });
let bad = 0;
/** where things are on a pad that reports its raw order instead of the standard one */
const RAW = { 0: 1, 1: 2, 2: 0, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8, 9: 9 };
async function run(kind) {
  const p = await open(ctx, srv.url, { init: fakePads([kind]) });
  const b = (n) => (kind === 'ps-raw' ? RAW[n] : n);
  const set = (n, v) => p.evaluate(([i, q]) => window.__press(0, i, q), [b(n), v]);
  /** until the game has looked at the controller a few times, however slow the machine is */
  const frames = (n) => p.evaluate((k) => new Promise((res) => {
    const f = () => (k-- > 0 ? requestAnimationFrame(f) : res());
    f();
  }), n);
  const press = async (n) => {
    await set(n, 1);
    await frames(4);
    await set(n, 0);
    await frames(6);
  };
  const stick = (x, y) => p.evaluate(([q, r]) => Object.assign(window.__pads[0].axes, { 0: q, 1: r }), [x, y]);
  const right = (x, y) => p.evaluate(([q, r, raw]) => Object.assign(window.__pads[0].axes, raw ? { 2: q, 5: r } : { 2: q, 3: r }), [x, y, kind === 'ps-raw']);
  const me = () => p.evaluate(() => {
    const g = window.__game;
    const i = g.race.humans()[0];
    const r = g.race.sim.riders[i];
    return { phase: g.phase, sim: g.race.sim.phase, v: r.s.speed, yaw: r.s.yaw, y: r.s.y, mode: r.s.mode, trick: r.s.trick, flip: r.s.flipAcc, attack: r.s.attackSide, boost: r.s.boosting, in: { ...r.in }, paused: g.paused };
  });
  const checks = [];
  const kindSeen = await p.evaluate(() => window.__game.input.kindOf('pad:0'));
  checks.push(['recognised', kindSeen === (kind === 'xbox' ? 'xbox' : 'ps'), kindSeen]);
  // title -> menu -> race set-up -> start, only with the bottom button
  await press(0);
  await sleep(500);
  await press(0);
  await sleep(500);
  const start = await p.evaluate(() => document.body.innerText.includes('Start race'));
  checks.push(['reaches the race page', start]);
  for (let i = 0; i < 6; i++) {
    const on = await p.evaluate(() => /start race/i.test(document.querySelector('.on, .focus, [data-focus], :focus')?.textContent ?? ''));
    if (on) break;
    await stick(0, 1);
    await frames(4);
    await stick(0, 0);
    await frames(6);
  }
  await press(0);
  await p.waitForFunction('window.__game.phase === "race"', null, { timeout: 30000 });
  checks.push(['starts a race', true]);
  await p.waitForFunction('window.__game.race.sim.phase === "race"', null, { timeout: 15000 });
  // pedal with the right trigger
  await set(7, 1);
  await sleep(2600);
  const a = await me();
  checks.push(['right trigger pedals', a.v > 5 && a.in.throttle > 0.9, `${(a.v * 3.6).toFixed(0)} km/h`]);
  await stick(-1, 0);
  await sleep(420);
  const l = await me();
  await stick(1, 0);
  await sleep(700);
  const r = await me();
  await stick(0, 0);
  checks.push(['stick steers left and right', l.yaw > a.yaw + 0.05 && r.yaw < l.yaw - 0.05, `${a.yaw.toFixed(2)} ${l.yaw.toFixed(2)} ${r.yaw.toFixed(2)}`]);
  // hop: hold and release; then a trick on the right stick, then a flip
  const before = await me();
  await set(0, 1);
  await sleep(480);
  await set(0, 0);
  await p.waitForFunction(() => { const g = window.__game; return g.race.sim.riders[g.race.humans()[0]].s.mode === 1; }, null, { timeout: 1500 }).catch(() => {});
  const up = await me();
  checks.push(['bottom button hops', up.mode === 1, `mode ${up.mode}`]);
  await right(0, 1);
  await sleep(160);
  const t = await me();
  await right(0, 0);
  checks.push(['right stick does a trick in the air', t.in.trick === 1 || t.trick === 1, `trick ${t.in.trick}/${t.trick}`]);
  void before;
  await sleep(1400);
  // big air by hand: put the rider high up and pull a backflip with bumper and stick
  await p.evaluate(() => { const g = window.__game; const q = g.race.sim.riders[g.race.humans()[0]]; if (q.s.mode === 2) q.crashFor = 0; });
  await p.waitForFunction(() => { const g = window.__game; return g.race.sim.riders[g.race.humans()[0]].s.mode < 2; }, null, { timeout: 5000 });
  await p.evaluate(() => { const g = window.__game; const q = g.race.sim.riders[g.race.humans()[0]].s; q.y += 7; q.vy = 5; });
  await sleep(180);
  await set(4, 1);
  await stick(0, 1);
  await sleep(520);
  const f = await me();
  await set(4, 0);
  await stick(0, 0);
  checks.push(['bumper and stick back flips backwards', f.in.trick === 20 && f.flip > 1, `turned ${(f.flip * 57.3).toFixed(0)} degrees`]);
  await sleep(1700);
  await p.waitForFunction(() => { const g = window.__game; return g.race.sim.riders[g.race.humans()[0]].s.mode === 0; }, null, { timeout: 8000 });
  await set(2, 1);
  await sleep(60);
  const h = await me();
  await set(2, 0);
  checks.push(['left face button hits left', h.attack === -1, h.attack]);
  // nobody steered for a while: he may be lying in a bush. Sprinting needs both wheels on the ground
  await sleep(400);
  await set(7, 1);
  const sprint = async () => {
    await p.waitForFunction(() => { const g = window.__game; const q = g.race.sim.riders[g.race.humans()[0]]; return q.s.mode === 0 && q.s.speed > 2; }, null, { timeout: 9000 });
    await p.evaluate(() => { const g = window.__game; const q = g.race.sim.riders[g.race.humans()[0]].s; q.boost = 1; q.balance = 1; });
    await set(3, 1);
    const ok = await p.waitForFunction(() => { const g = window.__game; return g.race.sim.riders[g.race.humans()[0]].s.boosting; }, null, { timeout: 700 }).then(() => true, () => false);
    await set(3, 0);
    return ok;
  };
  const s = { boost: (await sprint()) || (await sprint()) };
  checks.push(['top face button sprints', s.boost]);
  const rum = await p.evaluate(() => window.__rumbles.length);
  checks.push(['rumbles', rum > 2, `${rum} times`]);
  await set(7, 0);
  await press(9);
  await sleep(400);
  const q = await me();
  checks.push(['start button pauses', q.paused === true]);
  await press(0);
  await sleep(500);
  const z = await me();
  checks.push(['and resumes', z.paused === false && z.phase === 'race']);
  const n = report(kind, checks, p.errors);
  await p.close();
  return n;
}
try {
  const list = process.argv.slice(2).length ? process.argv.slice(2) : ['xbox', 'ps', 'ps-raw'];
  bad = (await Promise.all(list.map((k) => run(k).catch((e) => (console.log(`FAIL ${k}: ${String(e).slice(0, 300)}`), 1))))).reduce((x, y) => x + y, 0);
} finally {
  await close();
  srv.stop();
}
process.exit(bad ? 1 : 0);
