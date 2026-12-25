/** Online the way people do it: menu, create a room, send the link, get ready, race. Only keys and clicks. */
import { chrome, open, report, servers, sleep } from './lib.mjs';

const srv = await servers();
const { ctx, close } = await chrome({ width: 1280, height: 800 });
let bad = 1;
try {
  const checks = [];
  const a = await open(ctx, srv.url);
  const key = async (p, k, n = 1) => {
    for (let i = 0; i < n; i++) {
      await p.keyboard.press(k, { delay: 80 });
      await sleep(250);
    }
  };
  await key(a, 'Enter');
  await sleep(400);
  await a.getByText('Online', { exact: true }).first().click();
  await sleep(500);
  await a.getByText('Create a room').first().click();
  await a.waitForFunction('!!window.__game.net.room', null, { timeout: 8000 });
  const room = await a.evaluate(() => ({ code: window.__game.net.room.code, link: window.__game.net.shareUrl() }));
  checks.push(['a room has a four-letter code', /^[A-Z]{4}$/.test(room.code), room.code]);
  const b = await open(ctx, room.link);
  checks.push(['the link names the room', (await b.evaluate(() => document.body.innerText)).includes(room.code)]);
  await key(b, 'Enter');
  await b.waitForFunction('window.__game.net.room?.players.length === 2', null, { timeout: 8000 });
  checks.push(['one key joins it', true]);
  await a.waitForFunction('window.__game.net.room?.players.length === 2', null, { timeout: 5000 });
  await b.getByText(/^ready/i).first().click();
  await a.waitForFunction('window.__game.net.room.players.some((p) => !p.me && p.ready)', null, { timeout: 5000 });
  checks.push(['the host sees the guest is ready', true]);
  await a.getByText('Start race').first().click();
  await Promise.all([a, b].map((p) => p.waitForFunction('window.__game.phase === "race" && window.__game.race?.sim.phase === "race"', null, { timeout: 40000 })));
  checks.push(['both are racing', true]);
  await sleep(1500);
  // the guest leaves in the middle: the host rides on
  await b.close();
  await sleep(4000);
  const s = await a.evaluate(() => ({ phase: window.__game.phase, t: window.__game.race.sim.time }));
  await sleep(700);
  const t = await a.evaluate(() => window.__game.race.sim.time);
  checks.push(['the race goes on when the guest leaves', s.phase === 'race' && t > s.t + 0.4]);
  bad = report('lobby', checks, a.errors);
} catch (e) {
  console.log('FAIL lobby:', String(e).slice(0, 400));
} finally {
  await close();
  srv.stop();
}
process.exit(bad ? 1 : 0);
