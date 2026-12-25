/** How much does a visitor download? Uses the built game through the real Worker. */
import { chrome, open, servers } from '../tests/e2e/lib.mjs';
const srv = await servers();
const { ctx, close } = await chrome({ width: 1280, height: 800 });
try {
  const seen = [];
  ctx.on('response', async (r) => {
    const n = Number((await r.allHeaders().catch(() => ({})))['content-length'] ?? 0);
    seen.push([new URL(r.url()).pathname, n || ((await r.body().catch(() => Buffer.alloc(0))).length)]);
  });
  const p = await open(ctx, srv.url, { quality: 'high' });
  await p.waitForTimeout(1500);
  const show = (name, list) => {
    const by = {};
    for (const [u, n] of list) {
      const k = u.split('/').slice(1, 3).join('/');
      by[k] = (by[k] ?? 0) + n;
    }
    console.log(`${name}: ${(list.reduce((a, q) => a + q[1], 0) / 1e6).toFixed(1)} MB in ${list.length} files | ` + Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 9).map(([k, v]) => `${k} ${(v / 1e6).toFixed(1)}`).join(', '));
    console.log('   biggest: ' + [...list].sort((a, b) => b[1] - a[1]).slice(0, 7).map(([u, n]) => `${u.split('/').pop()} ${(n / 1e6).toFixed(1)}`).join(', '));
  };
  show('until the menu', seen.splice(0));
  for (const t of ['blackpine', 'rustback', 'highline']) {
    await p.evaluate(async (track) => {
      const g = window.__game;
      await g.startRace({ mode: 'race', track, players: [{ device: 'kb1', look: g.profile.look }], bots: 7, difficulty: 1, fighting: true });
    }, t);
    await p.waitForTimeout(1200);
    show(`race on ${t}`, seen.splice(0));
  }
} finally {
  await close();
  srv.stop();
}
