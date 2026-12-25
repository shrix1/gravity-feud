/** Which kinds of things pile up from race to race? Uses the dev server (readable class names). */
import { chrome, open, sleep } from '../tests/e2e/lib.mjs';
const { ctx, close } = await chrome({ width: 960, height: 600 });
try {
  const p = await open(ctx, process.env.URL ?? 'http://127.0.0.1:5199/', { quality: 'medium' });
  const c = await ctx.newCDPSession(p);
  await c.send('Runtime.enable');
  const count = async (expr) => {
    const r = await c.send('Runtime.evaluate', { expression: expr });
    if (!r.result.objectId) return -1;
    const q = await c.send('Runtime.queryObjects', { prototypeObjectId: r.result.objectId, objectGroup: 'q' });
    const n = await c.send('Runtime.callFunctionOn', { objectId: q.objects.objectId, functionDeclaration: 'function(){return this.length}', returnByValue: true });
    await c.send('Runtime.releaseObjectGroup', { objectGroup: 'q' });
    return n.result.value;
  };
  const kinds = {
    Stage: 'window.__game.stage.constructor.prototype',
    Race3D: 'window.__game.race.constructor.prototype',
    RiderView: 'window.__game.race.riders[0].constructor.prototype',
    Foliage: 'window.__game.stage.foliage.constructor.prototype',
    Terrain: 'window.__game.stage.terrain.constructor.prototype',
    Scene: 'window.__game.stage.scene.constructor.prototype',
    Pipeline: 'window.__game.views[0].pipeline.constructor.prototype',
  };
  const tracks = (process.argv[2] ?? 'rustback,blackpine,rustback,blackpine').split(',');
  for (const t of tracks) {
    await p.evaluate(async (track) => {
      const g = window.__game;
      await g.startRace({ mode: 'race', track, players: [{ device: 'kb1', look: g.profile.look }], bots: 7, difficulty: 1, fighting: true });
    }, t);
    await sleep(400);
    await c.send('HeapProfiler.collectGarbage');
    const o = {};
    for (const k in kinds) o[k] = await count(kinds[k]);
    const m = await p.evaluate(() => {
      const q = {};
      const i = window.__game.gfx.renderer.info.memory;
      for (const k in i) if (typeof i[k] === 'number') q[k] = /size|total/i.test(k) ? `${(i[k] / 1e6).toFixed(0)}MB` : i[k];
      return { heap: `${(performance.memory.usedJSHeapSize / 1e6).toFixed(0)}MB`, ...q };
    });
    console.log(t, JSON.stringify(o), JSON.stringify(m));
  }
} finally {
  await close();
}
