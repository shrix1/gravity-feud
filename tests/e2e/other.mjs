/**
 * The game in another engine: all three storms, split screen, sound and replay. Not part of the usual run, because the browser has to be
 * fetched first: npx playwright-core install webkit
 * node tests/e2e/other.mjs [webkit|firefox] [folder for pictures]     (Firefox needs a window: without one it has no graphics card)
 */
import { writeFileSync } from 'node:fs';
import * as pw from 'playwright-core';
import { fakePads, servers } from './lib.mjs';

const [, , which = 'webkit', out] = process.argv;
const srv = await servers();
const b = await pw[which].launch({ headless: which !== 'firefox' });
try {
  const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
  const seen = new Set();
  p.on('console', (m) => { if (['error', 'warning'].includes(m.type())) { const t = m.text().slice(0, 260); if (!seen.has(t) && seen.size < 14) console.log('  ', m.type(), t); seen.add(t); } });
  p.on('pageerror', (e) => console.log('   PAGE ERROR', String(e).slice(0, 300)));
  await p.addInitScript(fakePads(['xbox', 'ps', 'xbox', 'ps']));
  await p.goto(srv.url, { waitUntil: 'domcontentloaded' });
  await p.waitForFunction('window.__game && window.__game.phase === "menu"', null, { timeout: 60000 });
  await p.keyboard.press('Enter');
  let n = 0;
  for (const [track, light, players] of [['blackpine', 'storm', 2], ['rustback', 'storm', 1], ['whiteout', 'storm', 4]]) {
    const t0 = Date.now();
    await p.evaluate(async ([t, l, k]) => { const g = window.__game; const looks = [g.profile.look, ...g.profile.others]; await g.startRace({ mode: 'race', track: t, players: Array.from({ length: k }, (_, i) => ({ device: `pad:${i}`, look: looks[i] })), bots: 8 - k, difficulty: 1, fighting: true, light: l }); g.race.humans().forEach((i) => g.race.autopilot(i)); }, [track, light, players]);
    const load = Date.now() - t0;
    await p.waitForFunction('window.__game.race.sim.time > 8', null, { timeout: 60000 });
    if (out) writeFileSync(`${out}/${which}_${n++}.png`, await p.screenshot());
    console.log(track, light, players, 'players: loaded in', load, 'ms, fps', await p.evaluate(() => Math.round(window.__game.fps)), 'sound', await p.evaluate(() => { const a = window.__game.audio; return JSON.stringify({ state: a.ctx?.state ?? a.context?.state, voices: a.probe?.() }).slice(0, 120); }));
  }
  await p.evaluate(() => { const g = window.__game; for (let i = 0; i < 4200 && g.phase === 'race'; i++) g.play(0.05, false); });
  await p.waitForFunction('window.__game.phase === "results"', null, { timeout: 40000 });
  await p.evaluate(() => window.__game.watch(true));
  await p.waitForTimeout(2500);
  if (out) writeFileSync(`${out}/${which}_${n++}.png`, await p.screenshot());
  console.log('replay runs:', await p.evaluate(() => JSON.stringify(window.__game.watching()).slice(0, 100)));
} catch (e) { console.log('ERROR', String(e).slice(0, 400)); } finally { await b.close(); srv.stop(); }
