/** tools/deploy.sh with stand-ins for Wrangler and curl: nothing leaves this machine. Who gets the owner's key, when, and that nobody sees it. */
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';

vi.setConfig({ testTimeout: 120000 });
const PERSONAL = '741e0b7d58326eebd8f219993f452499';
const dir = mkdtempSync(path.join(tmpdir(), 'gfd-'));
const at = (f: string) => path.join(dir, f);
const key = at('server/.admin-key');
const script = (f: string, text: string) => {
  mkdirSync(path.dirname(at(f)), { recursive: true });
  writeFileSync(at(f), `#!/bin/bash\n${text}\n`);
  chmodSync(at(f), 0o755);
};
beforeAll(() => {
  mkdirSync(at('tools'));
  mkdirSync(at('server'));
  copyFileSync(new URL('../../tools/deploy.sh', import.meta.url), at('tools/deploy.sh'));
  for (const f of ['tsc', 'vite']) script(`node_modules/.bin/${f}`, 'exit 0');
  // writes down what it is asked and for which account; the value of a secret comes by standard input
  script('node_modules/.bin/wrangler', `
echo "$CLOUDFLARE_ACCOUNT_ID $CLOUDFLARE_AUTH_PROFILE \${CLOUDFLARE_API_TOKEN:-notoken}: $*" >> "$STAND/calls"
case "$1 $2" in
  "auth list") echo personal;;
  "whoami "*) echo "$ACCOUNTS";;
  "deploy "*) echo "$*" | grep -oE 'BUILD:[0-9]+' | cut -d: -f2 > "$STAND/build"; exit \${DEPLOY:-0};;
  "secret put") cat > "$STAND/secret"; exit \${SECRET:-0};;
esac`);
  script('bin/curl', 'echo "{\\"ok\\":true,\\"build\\":\\"$(cat "$STAND/build")\\"}"');
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function deploy(env: Record<string, string> = {}) {
  for (const f of ['calls', 'secret', 'build']) rmSync(at(f), { force: true });
  const r = spawnSync('bash', [at('tools/deploy.sh')], { encoding: 'utf8', env: { PATH: `${at('bin')}:${process.env.PATH}`, HOME: dir, STAND: dir, ACCOUNTS: PERSONAL, CLOUDFLARE_API_TOKEN: 'of-another-account', ...env } });
  const calls = readFileSync(at('calls'), 'utf8').trim().split('\n');
  return { code: r.status, out: r.stdout + r.stderr, calls, secrets: calls.filter((c) => c.includes('secret')), given: existsSync(at('secret')) ? readFileSync(at('secret'), 'utf8') : null };
}

test.skipIf(spawnSync('which', ['expect']).status !== 0)('the owner\'s key is made once, goes to the right account and is never shown', () => {
  // refused, for whatever reason: no key
  let r = deploy({ ACCOUNTS: 'f'.repeat(32) });
  expect([r.code, r.secrets, existsSync(key)]).toEqual([1, [], false]);
  expect(r.calls.some((c) => c.includes('deploy'))).toBe(false);
  r = deploy({ DEPLOY: '1' });
  expect([r.code, r.secrets, existsSync(key)]).toEqual([1, [], false]);
  // online, but the key did not get there: no file, so that the next time it is tried again
  r = deploy({ SECRET: '1' });
  expect([r.code, r.secrets.length, existsSync(key), existsSync(`${key}.new`)]).toEqual([0, 1, false, false]);
  expect(r.out).toMatch(/could not be handed over/);
  const lost = r.given;
  // the usual first time
  r = deploy();
  expect(r.code).toBe(0);
  expect(r.secrets).toEqual([`${PERSONAL} personal notoken: secret put ADMIN_KEY -c server/wrangler.jsonc`]);
  const made = readFileSync(key, 'utf8');
  expect(made).toMatch(/^[0-9a-f]{64}\n$/);
  expect(made).not.toBe(lost);
  expect(r.given).toBe(made);
  expect(statSync(key).mode & 0o777).toBe(0o600);
  expect(r.out + r.calls.join()).not.toContain(made.trim());
  // from then on it is left alone
  r = deploy();
  expect([r.code, r.secrets, readFileSync(key, 'utf8')]).toEqual([0, [], made]);
});
