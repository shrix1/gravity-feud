/** Entry point: the API. Everything that is not /api/* is a static file and never gets here. */
import { cleanCode, cleanName, cleanText, isTrackId, makeCode, PROTOCOL } from '../shared/protocol.ts';
import { callerOf, hintFor, isOwner, json, Limiter, originOk, type Env } from './env.ts';

export { Board } from './board.ts';
export { Lobby } from './lobby.ts';
export { Room } from './room.ts';

const limit = new Limiter();
const slow = () => json({ error: 'Too many requests, wait a moment.' }, 429);
const rnd = () => crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296;

async function body(request: Request, max: number): Promise<Record<string, unknown> | null> {
  if (Number(request.headers.get('Content-Length') ?? 0) > max) return null;
  try {
    const text = await request.text();
    if (text.length > max) return null;
    const v = JSON.parse(text || '{}');
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

async function api(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const [, , what = '', arg = '', more] = url.pathname.split('/');
  const get = request.method === 'GET';
  const post = request.method === 'POST';
  const who = callerOf(request);
  if (more !== undefined) return json({ error: 'Not found' }, 404);

  if (what === 'health' && get) return json({ ok: true, protocol: PROTOCOL, build: env.BUILD ?? 'local', now: Date.now() });

  if (what === 'ws' && get) {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return json({ error: 'Expected a WebSocket' }, 426);
    if (!originOk(request, env)) return json({ error: 'Not from here' }, 403);
    if (!limit.ok('ws' + who, 120)) return slow();
    const code = cleanCode(arg);
    if (!code) return json({ error: 'Bad code' }, 400);
    return env.ROOMS.get(env.ROOMS.idFromName(code), { locationHint: hintFor(request) }).fetch(request);
  }

  if ((what === 'rooms' || what === 'quick') && post) {
    if (!originOk(request, env)) return json({ error: 'Not from here' }, 403);
    if (!limit.ok('new' + who, 40)) return slow();
    const b = await body(request, 1024);
    if (!b) return json({ error: 'Bad request' }, 400);
    const hint = hintFor(request);
    if (what === 'quick') {
      const avoid = Array.isArray(b.avoid) ? b.avoid.slice(0, 8).map(cleanCode).filter((c) => c !== null) : [];
      const code = await env.LOBBY.get(env.LOBBY.idFromName('main')).quick(hint, avoid);
      return code ? json({ code }) : json({ error: 'No room free right now, try again.' }, 503);
    }
    for (let i = 0; i < 8; i++) {
      const code = makeCode(rnd);
      if (await env.ROOMS.get(env.ROOMS.idFromName(code), { locationHint: hint }).open(code, b.public === true, hint)) return json({ code });
    }
    return json({ error: 'No room free right now, try again.' }, 503);
  }

  if (what === 'board' && isTrackId(arg)) {
    const board = env.BOARD.get(env.BOARD.idFromName('main'));
    if (get) {
      if (!limit.ok('board' + who, 120)) return slow();
      return json(await board.top(arg, url.searchParams.get('player') ?? ''));
    }
    if (post) {
      if (!originOk(request, env)) return json({ error: 'Not from here' }, 403);
      const b = await body(request, 96 * 1024);
      if (!b) return json({ error: 'Bad request' }, 400);
      const r = await board.submit(arg, b, who);
      return 'error' in r ? json({ error: r.error }, r.status) : json(r);
    }
    // the owner tidies up. Without a key on the server (or with a careless one) this does not exist
    const key = env.ADMIN_KEY?.trim() ?? '';
    if ((request.method === 'DELETE' || request.method === 'PATCH') && key.length >= 32) {
      if (!limit.ok('owner' + who, 60)) return slow();
      if (!(await isOwner(request, key))) return json({ error: 'Wrong key' }, 401);
      const { at, time, name } = (await body(request, 1024)) ?? {};
      if (typeof at !== 'number' || typeof time !== 'number') return json({ error: 'Bad request' }, 400);
      let done;
      if (request.method === 'DELETE') done = await board.remove(arg, at, time);
      else {
        if (!cleanText(name, 16)) return json({ error: 'Bad name' }, 400);
        done = await board.rename(arg, at, time, cleanName(name));
      }
      return done ? json(done) : json({ error: 'No such entry' }, 404);
    }
  }

  if (what === 'ghost' && get && /^[a-f0-9]{16}$/.test(arg)) {
    if (!limit.ok('ghost' + who, 60)) return slow();
    const g = await env.BOARD.get(env.BOARD.idFromName('main')).ghost(arg);
    // a ghost never changes: a better run gets a new id
    return g ? new Response(g, { headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'public, max-age=86400, immutable' } }) : json({ error: 'Not found' }, 404);
  }
  return json({ error: 'Not found' }, 404);
}

export default {
  async fetch(request, env) {
    if (!new URL(request.url).pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    try {
      return await api(request, env);
    } catch (e) {
      console.error('api', e);
      return json({ error: 'Something broke on the server.' }, 500);
    }
  },
} satisfies ExportedHandler<Env>;
