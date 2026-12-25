/**
 * Tidies the public list of best times: a rude name, a time that cannot be true.
 *   node tools/board.mjs list [course]
 *   node tools/board.mjs remove <course> <rank or name>        the entry and its ghost, for good
 *   node tools/board.mjs rename <course> <rank or name> <new name>     stays that way when the player gets faster
 *   node tools/board.mjs check                                 does the server know my key?
 * It talks to https://downhill.shrix1.com; "--local [port]" (48800 otherwise) means the server on this machine, GF_URL any other.
 * The key is in server/.admin-key, where tools/deploy.sh has put it; GF_ADMIN_KEY goes before that.
 */
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { markOf, TRACKS } from '../shared/tracks/index.ts';

const args = process.argv.slice(2);
let base = process.env.GF_URL || 'https://downhill.shrix1.com';
const l = args.indexOf('--local');
if (l >= 0) {
  const port = /^\d+$/.test(args[l + 1] ?? '') ? args[l + 1] : null;
  base = `http://127.0.0.1:${port ?? 48800}`;
  args.splice(l, port ? 2 : 1);
}
const [what, course, who, name] = args;
const stop = (msg) => {
  console.error(msg);
  process.exit(1);
};
const usage = () => stop(readFileSync(new URL(import.meta.url), 'utf8').split('*/')[0].replace(/^\/\*\*\n|^ \* ?/gm, '').trim());

const names = TRACKS.map((t) => t.id);
const board = (id) => new URL(`/api/board/${id}-${markOf(id)}`, base);
const ask = async (url, o = {}) => {
  const r = await fetch(url, { ...o, signal: AbortSignal.timeout(15000) }).catch((e) => stop(`${base} does not answer (${e.cause?.code ?? e.name}).`));
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
};
const list = async (id) => {
  const r = await ask(board(id));
  return r.list ?? stop(`${base} answers ${r.status}: ${r.error ?? 'no list'}`);
};
const clock = (ms) => `${Math.floor(ms / 60000)}:${((ms % 60000) / 1000).toFixed(3).padStart(6, '0')}`;
const line = (e) => `${String(e.rank).padStart(3)}  ${clock(e.time)}  ${e.name.padEnd(16)}  ${new Date(e.at).toISOString().slice(0, 16).replace('T', ' ')}${e.ghost ? '  ghost' : ''}`;
const key = () => {
  let k = process.env.GF_ADMIN_KEY ?? '';
  try {
    k ||= readFileSync(new URL('../server/.admin-key', import.meta.url), 'utf8');
  } catch {}
  return k.trim() || stop('No key: server/.admin-key is missing. tools/deploy.sh makes it.');
};
const tidy = async (id, method, b) => {
  const r = await ask(board(id), { method, headers: { Authorization: `Bearer ${key()}`, 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  if (r.status === 401) stop(`${base} has another key than server/.admin-key. Take that file away and run tools/deploy.sh: it makes a new one for both.`);
  if (r.status === 404 && r.error === 'Not found') stop(`${base} has no key, so nobody can change its list. tools/deploy.sh gives it one.`);
  return r;
};

if (what === 'list') {
  if (course && !names.includes(course)) stop(`Courses: ${names.join(', ')}`);
  for (const id of course ? [course] : names) {
    const rows = await list(id);
    console.log(`${id}${rows.length ? '' : ': nobody yet'}`);
    for (const e of rows) console.log(line(e));
  }
} else if (what === 'check') {
  // no entry is that old: with the right key the answer is "no such entry"
  const r = await tidy(names[0], 'DELETE', { at: 0, time: 0 });
  if (r.error !== 'No such entry') stop(`${base} answers ${r.status}: ${r.error}`);
  console.log(`${base} knows the key.`);
} else if ((what === 'remove' && who) || (what === 'rename' && who && name)) {
  if (!names.includes(course)) stop(`Courses: ${names.join(', ')}`);
  const rows = await list(course);
  const hits = rows.filter((e) => (/^\d+$/.test(who) ? e.rank === Number(who) : e.name.toLowerCase() === who.trim().toLowerCase()));
  if (hits.length !== 1) {
    for (const e of hits) console.error(line(e));
    stop(hits.length ? 'More than one of that name: say which by its rank.' : `Nobody like that on ${course}. "list ${course}" shows who is there.`);
  }
  const [e] = hits;
  console.log(line(e));
  if (what === 'remove' && process.stdin.isTTY) {
    const io = createInterface({ input: process.stdin, output: process.stdout });
    const a = await io.question('Take this off the list for good? [y/N] ');
    io.close();
    if (!/^y/i.test(a.trim())) stop('Nothing changed.');
  }
  const r = await tidy(course, what === 'remove' ? 'DELETE' : 'PATCH', { at: e.at, time: e.time, name });
  if (r.status !== 200) stop(r.error === 'No such entry' ? 'It has changed in the meantime. Look at the list again.' : `${base} answers ${r.status}: ${r.error}`);
  console.log(what === 'remove' ? 'Removed.' : `Is now called ${r.name}.`);
} else usage();
