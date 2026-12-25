/** All browser tests: builds the game, then runs two suites at a time (the frame-rate test alone). npm run e2e */
import { spawn, spawnSync } from 'node:child_process';

const root = new URL('../../', import.meta.url).pathname;
const build = spawnSync('npx', ['vite', 'build'], { cwd: root, encoding: 'utf8' });
if (build.status) {
  console.log(build.stdout + build.stderr);
  process.exit(1);
}
const run = (args) =>
  new Promise((res) => {
    const t = Date.now();
    const p = spawn('node', args, { cwd: root });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('exit', (code) => {
      const good = (out.match(/^ok/gm) ?? []).length;
      const bad = out.split('\n').filter((l) => /^FAIL|Error/.test(l));
      console.log(`${code ? 'FAIL' : 'ok  '} ${args.join(' ')}: ${good} passed${bad.length ? `, ${bad.length} failed` : ''} (${((Date.now() - t) / 1000).toFixed(0)} s)`);
      for (const l of bad) console.log(`       ${l.slice(0, 300)}`);
      res(code ? 1 : 0);
    });
  });
const e = (n, ...a) => [`tests/e2e/${n}.mjs`, ...a];
// measured alone: other tests would steal its frames
let failed = await run(e('split'));
for (const pair of [
  [e('online'), e('pads')],
  [e('race'), e('robust', 'window', 'oldbrowser')],
  [e('modes'), e('robust', 'leaks')],
  [e('lobby'), e('skies')],
  [e('pause')],
])
  failed += (await Promise.all(pair.map(run))).reduce((a, b) => a + b, 0);
console.log(failed ? `${failed} suites failed` : 'all browser tests passed');
process.exit(failed ? 1 : 0);
