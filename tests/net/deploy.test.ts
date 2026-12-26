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
  mkdirSync(at('dist/assets'), { recursive: true });
  for (const [f, t] of [['index.html', 'page'], ['404.html', 'gone'], ['_headers', '/*\n  X: y\n'], ['assets/a.js', 'code']]) writeFileSync(at(`dist/${f}`), t);
  // writes down what it is asked and for which account; the value of a secret comes by standard input
  script('node_modules/.bin/wrangler', `
echo "$CLOUDFLARE_ACCOUNT_ID $CLOUDFLARE_AUTH_PROFILE \${CLOUDFLARE_API_TOKEN:-notoken}: $*" >> "$STAND/calls"
case "$1 $2" in
  "auth list") printf '%s\\n' \${SAVED:-personal};;
  "whoami "*) own="REACHES_$CLOUDFLARE_AUTH_PROFILE"; echo "\${!own:-$ACCOUNTS}";;
  "pages deploy") (cd "$3" && find . -type f | sort | tr '\\n' ' ' && cat _headers _redirects) > "$STAND/second"; exit \${PAGES:-0};;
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

test.skipIf(spawnSync('which', ['expect']).status !== 0)('any saved sign-in will do that reaches the personal account, and no other', () => {
  const WORK = '5'.repeat(32);
  const by = (r: { calls: string[] }) => r.calls.filter((c) => c.includes(': deploy')).map((c) => c.split(' ').slice(0, 3).join(' '));
  // only the standard one, and it leads to the right account
  let r = deploy({ SAVED: 'default other', REACHES_default: `${WORK} ${PERSONAL}`, REACHES_other: WORK });
  expect([r.code, by(r)]).toEqual([0, [`${PERSONAL} default notoken:`]]);
  // the standard one is the work account: the game's own is taken
  r = deploy({ SAVED: 'default personal', REACHES_default: WORK, REACHES_personal: PERSONAL });
  expect([r.code, by(r)]).toEqual([0, [`${PERSONAL} personal notoken:`]]);
  // the one called "personal" was made with the wrong account
  r = deploy({ SAVED: 'default personal', REACHES_default: PERSONAL, REACHES_personal: WORK });
  expect([r.code, by(r)]).toEqual([0, [`${PERSONAL} default notoken:`]]);
  // nothing leads there, or only a sign-in that is none of the game's business
  for (const env of [{ SAVED: 'default personal', REACHES_default: WORK, REACHES_personal: WORK }, { SAVED: 'other', REACHES_other: PERSONAL }]) {
    r = deploy(env);
    expect([r.code, by(r)]).toEqual([1, []]);
    expect(r.out).toMatch(/No sign-in on this Mac/);
  }
});

test.skipIf(spawnSync('which', ['expect']).status !== 0)('the second server gets the files first, and no page of its own', () => {
  let r = deploy();
  const at0 = (what: string) => r.calls.findIndex((c) => c.includes(what));
  expect(r.code).toBe(0);
  expect(at0(': pages deploy')).toBeGreaterThan(-1);
  expect(at0(': pages deploy')).toBeLessThan(at0(': deploy'));
  expect(r.calls[at0(': pages deploy')]).toMatch(new RegExp(`^${PERSONAL} .* --cwd server/second --project-name gravity-feud-files --branch main `));
  expect(readFileSync(at('second'), 'utf8')).toBe('./404.html ./_headers ./_redirects ./assets/a.js /*\n  X: y\n  X-Robots-Tag: noindex\n/ https://downhill.shrix1.com/ 302\n');
  // it did not work out: the game people are playing stays as it is
  r = deploy({ PAGES: '1' });
  expect([r.code, at0(': deploy')]).toEqual([1, -1]);
  expect(r.out).toMatch(/was not touched/);
});
