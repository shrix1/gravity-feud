/** The whole game with nothing but a controller: menus, riding, jumping, tricks, hitting, pausing. Once per controller family. */
import { chrome, fakePads, move, open, report, ride, servers, sleep } from './lib.mjs';

const srv = process.env.URL ? { url: process.env.URL, stop: () => {} } : await servers();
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
  await ride(p, 2600);
  const a = await me();
  checks.push(['right trigger pedals', a.v > 5 && a.in.throttle > 0.9, `${(a.v * 3.6).toFixed(0)} km/h`]);
  await stick(-1, 0);
  await ride(p, 420);
  const l = await me();
  await stick(1, 0);
  await ride(p, 700);
  const r = await me();
  await stick(0, 0);
  checks.push(['stick steers left and right', l.yaw > a.yaw + 0.05 && r.yaw < l.yaw - 0.05, `${a.yaw.toFixed(2)} ${l.yaw.toFixed(2)} ${r.yaw.toFixed(2)}`]);
  // every move in one go inside the page; the rider starts each of them upright, on the trail and with some speed
  const btn = (n, v) => `window.__press(0, ${b(n)}, ${v})`;
  const lift = 'r.s.y += 7; r.s.vy = 5; r.s.pitchRate = 0';
  const hop = await move(p, { steps: [[0, btn(0, 1)], [0.48, btn(0, 0)]], see: 'r.s.mode === 1 && steps.length === 0 && { mode: r.s.mode }', within: 1.5 });
  checks.push(['bottom button hops', hop !== null, hop ? 'in the air' : 'stayed on the ground']);
  const down = kind === 'ps-raw' ? 5 : 3;
  const trick = await move(p, { before: lift, steps: [[0.15, `pad.axes[${down}] = 1`], [0.5, `pad.axes[${down}] = 0`]], see: '(r.s.trick === 1 || r.in.trick === 1) && { trick: r.s.trick || r.in.trick }', within: 1.5 });
  checks.push(['right stick does a trick in the air', trick !== null, trick ? `trick ${trick.trick}` : 'none']);
  // big air by hand: put the rider high up and pull a backflip with bumper and stick
  const flip = await move(p, { before: lift, steps: [[0.15, `${btn(4, 1)}; pad.axes[1] = 1`], [0.9, `${btn(4, 0)}; pad.axes[1] = 0`]], see: 'r.in.trick === 20 && r.s.flipAcc > 1 && { turned: r.s.flipAcc }', within: 1.5 });
  checks.push(['bumper and stick back flips backwards', flip !== null, flip ? `turned ${(flip.turned * 57.3).toFixed(0)} degrees` : 'no flip']);
  const blow = await move(p, { ready: 'r.s.mode === 0 && r.attackCool <= 0', steps: [[0, btn(2, 1)], [0.3, btn(2, 0)]], see: 'r.s.attackSide !== 0 && { side: r.s.attackSide }', within: 1 });
  checks.push(['left face button hits left', blow?.side === -1, blow?.side]);
  const other = await move(p, { ready: 'r.s.mode === 0 && r.attackCool <= 0 && r.s.attackSide === 0', steps: [[0, btn(1, 1)], [0.3, btn(1, 0)]], see: 'r.s.attackSide !== 0 && { side: r.s.attackSide }', within: 1 });
  checks.push(['right face button hits right', other?.side === 1, other?.side]);
  // nobody steered for a while: he may be lying in a bush. Sprinting needs both wheels on the ground
  await set(7, 1);
  const sprint = async () => (await move(p, { before: 'r.s.boost = 1; r.s.balance = 1', steps: [[0, btn(3, 1)], [0.7, btn(3, 0)]], see: 'r.s.boosting && { on: true }', within: 1 })) !== null;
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
