/** Which of the two servers sends the files (src/start.js) and what happens when one gets lost (src/net/route.ts). Time is counted here, not waited for. */
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { makeEither } from '../../src/net/route.ts';

const SECOND = 'https://gravity-feud-files.pages.dev/';
const names = { js: 'assets/index-A.js', css: 'assets/index-A.css', also: ['assets/more-A.js'] };
const text = readFileSync(new URL('../../src/start.js', import.meta.url), 'utf8').replace('__FILES__', JSON.stringify(names)).replace('await import(', 'await load(');
const run = new Function('window', 'location', 'document', 'localStorage', 'fetch', 'load', text);
beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] }));
afterEach(() => void vi.useRealTimers());

/** One visit. own, second: ms there and back; first: the same for the very first request to the second server. */
async function visit({ own = 170, second = 15, first = second * 4, kept = '', host = 'downhill.shrix1.com', lost = /^$/ } = {}) {
  const t0 = performance.now();
  const window: Record<string, unknown> = {};
  const asked: string[] = [];
  const said: string[] = [];
  let ran = '';
  let at = -1;
  let warm = false;
  window.__sorry = (t: string) => said.push(t);
  const come = (url: string, ms: number) => new Promise<void>((ok, no) => {
    if (ms < Infinity) setTimeout(() => (lost.test(url) ? no(new TypeError('Failed to fetch')) : ok()), ms);
  });
  const fetch = (url: string) => {
    asked.push(url);
    const far = url.startsWith(SECOND);
    const ms = !far ? own : warm ? second : first;
    warm ||= far;
    return come(url, ms).then(() => ({ ok: true }));
  };
  const document = { createElement: () => ({}), head: { append: (l: { href: string; onload: () => void; onerror: () => void }) => void come(l.href, 5).then(l.onload, l.onerror) } };
  const storage = { getItem: () => kept || null };
  const load = async (url: string) => {
    if (at < 0) at = performance.now() - t0;
    await come(url, 5);
    ran = url;
    window.__game = {};
  };
  vi.spyOn(console, 'error').mockImplementation(() => {});
  run(window, { href: `https://${host}/?room=ABCD`, hostname: host }, document, storage, fetch, load);
  await vi.advanceTimersByTimeAsync(20000);
  return { ran, base: window.__base, at, asked, said, script: window.__script };
}

test('the closer server sends the files', async () => {
  const r = await visit();
  expect([r.base, r.ran, r.script, r.said]).toEqual([SECOND, `${SECOND}assets/index-A.js`, 'index-A.js', []]);
  expect(r.at).toBeLessThan(400);
  // its first answer after a while takes longer: it is given that time by those who are far from the page's own server
  expect((await visit({ first: 1200 })).base).toBe(SECOND);
});
test('whoever is just as close to the page\'s own server stays there and loses no time', async () => {
  for (const ms of [12, 25, 60]) {
    const r = await visit({ own: ms, second: ms });
    expect([r.base, r.ran]).toEqual(['/', '/assets/index-A.js']);
    expect(r.at).toBeLessThan(ms * 6 + 20);
  }
  // even if the other one never answers
  expect((await visit({ own: 25, first: Infinity })).at).toBeLessThan(260);
});
test('a second server that is dead, silent or without the files is no trouble', async () => {
  expect(await visit({ lost: new RegExp(`^${SECOND}`) })).toMatchObject({ base: '/', ran: '/assets/index-A.js', said: [] });
  const silent = await visit({ first: Infinity });
  expect([silent.base, silent.ran]).toEqual(['/', '/assets/index-A.js']);
  expect(silent.at).toBeLessThan(1900);
  for (const f of ['index-A\\.js', 'index-A\\.css']) expect(await visit({ lost: new RegExp(`^${SECOND}assets/${f}`) })).toMatchObject({ base: '/', ran: '/assets/index-A.js', said: [] });
});
test('the choice of the last visit stands, without asking around, for as long as that server answers', async () => {
  const r = await visit({ kept: SECOND });
  expect([r.base, r.asked]).toEqual([SECOND, [`${SECOND}assets/way.txt`]]);
  const gone = await visit({ kept: SECOND, first: Infinity });
  expect([gone.base, gone.ran]).toEqual(['/', '/assets/index-A.js']);
  expect(gone.at).toBeLessThan(2600);
  // written down by another version of the game that had another second server
  expect((await visit({ kept: 'https://somewhere.else/' })).base).toBe(SECOND);
});
test('at any other address there is only one server', async () => {
  for (const host of ['127.0.0.1', 'localhost', 'my.own.server']) expect(await visit({ host })).toMatchObject({ base: '/', ran: '/assets/index-A.js', asked: [] });
});
test('when nothing arrives the player is told', async () => {
  expect((await visit({ lost: /index-A\.js/ })).said).toEqual(['The game could not start.']);
  expect((await visit({ lost: /./ })).said).toEqual(['The game could not start.']);
});

test('a file that gets lost comes from the page\'s own server, and after two of them all the others do', async () => {
  const w = makeEither(SECOND, '/');
  const from: string[] = [];
  const load = (bad: RegExp) => async (u: string) => {
    from.push(u);
    if (bad.test(u)) throw new Error('lost');
    return u;
  };
  expect(await w.either(`${SECOND}a.glb`, load(/^$/))).toBe(`${SECOND}a.glb`);
  expect(w.good()).toBe(true);
  // the line is down: neither arrives, and that is not the second server's fault
  await expect(w.either(`${SECOND}b.glb`, load(/./))).rejects.toThrow('lost');
  await expect(w.either(`${SECOND}b.glb`, load(/./))).rejects.toThrow('lost');
  expect(w.good()).toBe(true);
  for (const f of ['c', 'd']) expect(await w.either(`${SECOND}${f}.glb`, load(/^https/))).toBe(`/${f}.glb`);
  expect(w.good()).toBe(false);
  from.length = 0;
  expect(await w.either(`${SECOND}e.glb`, load(/^https/))).toBe('/e.glb');
  expect(from).toEqual(['/e.glb']);
  // other addresses are none of its business, and with one server there is nothing to fall back on
  await expect(w.either('/f.glb', load(/./))).rejects.toThrow('lost');
  await expect(makeEither('/', '/').either('/g.glb', load(/./))).rejects.toThrow('lost');
});
