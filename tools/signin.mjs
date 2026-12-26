/**
 * Signs Wrangler in to the personal Cloudflare account, in whatever browser one likes: node tools/signin.mjs [hours it waits, 12]
 * Open http://127.0.0.1:8977 on this Mac in the browser where that account is signed in, and press Allow.
 * Wrangler itself opens the standard browser and gives up after two minutes; everything else here is its own sign-in, unchanged.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';

const hours = Math.min(24 * 20, Number(process.argv[2]) || 12);
const root = new URL('../', import.meta.url).pathname;
// the only thing that is changed: how long it waits
const patient = path.join(mkdtempSync(path.join(tmpdir(), 'signin-')), 'patient.cjs');
writeFileSync(patient, `const own = globalThis.setTimeout; globalThis.setTimeout = (f, ms, ...a) => own(f, ms === 120000 ? ${hours * 3600 * 1000} : ms, ...a);`);
const env = { ...process.env, NODE_OPTIONS: `--require ${patient}`, WRANGLER_HIDE_BANNER: 'true', WRANGLER_SEND_METRICS: 'false' };
// a token in the environment would be used instead of a sign-in
for (const k of ['CLOUDFLARE_API_TOKEN', 'CF_API_TOKEN', 'CLOUDFLARE_API_KEY', 'CLOUDFLARE_EMAIL']) delete env[k];
const w = spawn(path.join(root, 'node_modules/.bin/wrangler'), ['auth', 'create', 'personal', '--browser=false'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
let out = '';
let to = '';
const plain = () => out.replace(/\x1b\[[0-9;]*m/g, '');
const door = createServer((_, r) => {
  r.writeHead(302, { Location: to, 'Cache-Control': 'no-store' });
  r.end();
});
door.on('error', (e) => {
  console.log(e.code === 'EADDRINUSE' ? 'Somebody is waiting for the sign-in already: http://127.0.0.1:8977' : String(e));
  w.kill();
});
const see = (d) => {
  out += d;
  // the whole address, not the part of it that has arrived so far
  const m = /(https:\/\/dash\.cloudflare\.com\/oauth2\/auth\?\S+)\s/.exec(plain());
  if (!m || to) return;
  to = m[1];
  door.listen(8977, '127.0.0.1', () => console.log('Waiting for the sign-in: http://127.0.0.1:8977'));
};
w.stdout.on('data', see);
w.stderr.on('data', see);
w.on('exit', (c) => {
  console.log(c === 0 ? 'Signed in.' : `The sign-in did not work out:\n${plain().replace(/https:\/\/dash\S+/g, '(address)').slice(-600)}`);
  process.exit(c ?? 1);
});
