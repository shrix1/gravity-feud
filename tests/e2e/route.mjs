/** Two servers with the same files, in a real browser: the closer one sends them, and nobody notices when it does not (src/start.js, src/net/route.ts). */
import { chrome, open, report, servers, sleep } from './lib.mjs';

const srv = await servers();
// the same server under another name is another server to the browser
const second = srv.url.replace('127.0.0.1', 'localhost');
const slow = async (r) => { await sleep(150); await r.continue(); };
const visit = async (ctx, name, { prepare, race = true, allow } = {}) => {
  const from = { own: 0, second: 0 };
  const note = (r) => { if (/\/(assets|basis|fonts|ui)\//.test(r.url()) && r.ok()) from[r.url().startsWith(second) ? 'second' : 'own']++; };
  ctx.on('response', note);
  await prepare?.();
  const p = await open(ctx, srv.url, { quality: 'low', init: `window.__second = ${JSON.stringify(second)}`, allow });
  if (race) {
    await p.evaluate(() => { const g = window.__game; return g.startRace({ mode: 'race', track: 'rustback', players: [{ device: 'kb1', look: g.profile.look }], bots: 3, difficulty: 1, fighting: true }); });
    await p.waitForFunction('window.__game.race?.sim.phase === "race"', null, { timeout: 60000 });
  }
  const doors = [];
  p.on('websocket', (w) => doors.push(w.url()));
  const room = await p.evaluate(async () => { const r = await window.__game.net.create({ public: false }); window.__game.net.leave(); return !!r; }).catch((e) => String(e));
  const s = await p.evaluate(() => ({ base: window.__base, kept: localStorage.getItem('gravity-feud:way'), real: window.__game.models.real, sorry: document.getElementById('sorry').hidden, sound: !!window.__game.audio.unpacked }));
  ctx.off('response', note);
  await p.close();
  return { ...s, doors, room, from, errors: p.errors, name, fine: s.sorry && s.real.bike && s.real.rider && room === true };
};
const fresh = async (fn) => {
  const { ctx, close } = await chrome({ width: 900, height: 560 });
  try { return await fn(ctx); } finally { await close(); }
};
let bad = 0;
const say = (r, checks) => (bad += report(r.name, [['title, bikes, riders and an online room are there', r.fine], ...checks, ['', true, `${r.from.second} files from the second server, ${r.from.own} from the page's own`]].map(([a, b, c]) => [a || 'files', b, c]), r.errors));
const cases = {
  close: () => fresh(async (ctx) => {
    await ctx.route(`${srv.url}assets/way.txt`, slow);
    const a = await visit(ctx, 'the second server is closer');
    say(a, [['the files come from there', a.base === second && a.from.second > 60 && a.from.own <= 3], ['and it is remembered', a.kept === second], ['online rooms go that way too', a.doors.length === 1 && a.doors[0].startsWith(second.replace('http', 'ws')), a.doors.join(' ').slice(0, 60)]]);
    let asked = 0;
    await ctx.route(`${srv.url}assets/way.txt`, (r) => (asked++, r.continue()));
    const b = await visit(ctx, 'the next visit', { race: false });
    say(b, [['goes there without asking around', b.base === second && asked === 0]]);
  }),
  equal: () => fresh(async (ctx) => {
    await ctx.route(`${second}assets/way.txt`, slow);
    const r = await visit(ctx, 'the page\'s own server is closer', { race: false });
    say(r, [['the files come from there', r.base === '/' && r.from.own > 40 && r.from.second <= 2], ['online rooms as well', r.doors.length === 1 && r.doors[0].startsWith(srv.url.replace('http', 'ws'))], ['nothing is remembered', r.kept === null]]);
  }),
  dead: () => fresh(async (ctx) => {
    await ctx.route(`${srv.url}assets/way.txt`, slow);
    await ctx.route(`${second}**`, (r) => r.abort('connectionrefused'));
    const r = await visit(ctx, 'the second server is dead', { race: false, allow: /ERR_CONNECTION_REFUSED/ });
    say(r, [['everything comes from the page\'s own', r.base === '/' && r.from.second === 0]]);
  }),
  lossy: () => fresh(async (ctx) => {
    await ctx.route(`${srv.url}assets/way.txt`, slow);
    let n = 0;
    await ctx.route(new RegExp(`^${second}(assets/(?!way|index)|basis)`), (r) => (++n % 4 === 2 ? r.abort('connectionreset') : r.continue()));
    const r = await visit(ctx, 'the second server loses files', { allow: /ERR_CONNECTION_RESET/ });
    say(r, [['what is lost comes from the page\'s own', r.base === second && r.from.own > 5], ['and it is not remembered', r.kept === null]]);
  }),
  script: () => fresh(async (ctx) => {
    await ctx.route(`${srv.url}assets/way.txt`, slow);
    await ctx.route(new RegExp(`^${second}assets/index-.*\\.js`), (r) => r.fulfill({ status: 404, body: '' }));
    const r = await visit(ctx, 'the second server does not have this version', { race: false, allow: /^404|index-/ });
    say(r, [['the game starts from the page\'s own', r.base === '/']]);
  }),
};
const list = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(cases);
for (const c of list) await cases[c]().catch((e) => { bad++; console.log(`FAIL ${c}: ${String(e).slice(0, 300)}`); });
srv.stop();
process.exit(bad ? 1 : 0);
