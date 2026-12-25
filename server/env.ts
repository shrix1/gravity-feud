/** Bindings, timings and the small checks every entry point shares. */
import type { Board } from './board.ts';
import type { Lobby } from './lobby.ts';
import type { Room } from './room.ts';

export interface Env {
  ASSETS: Fetcher;
  ROOMS: DurableObjectNamespace<Room>;
  LOBBY: DurableObjectNamespace<Lobby>;
  BOARD: DurableObjectNamespace<Board>;
  /** comma-separated host names, besides localhost and the Worker's own, whose pages may connect */
  HOSTS?: string;
  /** which build this is, set by tools/deploy.sh */
  BUILD?: string;
  /** JSON overriding single entries of TIMING; only the tests set it */
  TIMING?: string;
  /** secret of the owner, for taking entries off the list of best times (tools/board.mjs); without it nobody can */
  ADMIN_KEY?: string;
}

/** milliseconds */
export const TIMING = {
  /** longest wait for slow loaders */
  loading: 25000,
  /** from "everybody is ready" to GO */
  countdown: 4500,
  /** the race goes on this long after the first human finisher */
  afterFirst: 45000,
  /** nobody rides longer than this */
  raceCap: 12 * 60000,
  /** how long a dropped player's seat is kept */
  keep: 25000,
  /** a shorter drop than this changes nothing: no new host, no stand-in */
  grace: 2000,
  /** bots that have not moved for this long get a new driver (the host's tab is in the background) */
  stall: 3500,
  results: 20000,
  autoStart: 10000,
  /** a room nobody enters */
  unused: 60000,
  /** no sound at all from a racing client */
  silent: 12000,
};
export type Timing = typeof TIMING;
export function timing(env: Env): Timing {
  if (!env.TIMING) return TIMING;
  return { ...TIMING, ...(JSON.parse(env.TIMING) as Partial<Timing>) };
}

const isLocal = (host: string) => host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host.endsWith('.localhost');

/** Browsers always send Origin with a WebSocket upgrade or a POST. No Origin means a program, which is only welcome locally. */
export function originOk(request: Request, env: Env): boolean {
  const own = new URL(request.url).hostname;
  const o = request.headers.get('Origin');
  if (!o) return isLocal(own);
  let host: string;
  try {
    host = new URL(o).hostname;
  } catch {
    return false;
  }
  return host === own || isLocal(host) || (env.HOSTS ?? '').split(',').some((h) => h.trim() === host && host !== '');
}

/** "Authorization: Bearer <key>". Both sides are hashed first: equally long, and the comparison takes as long for a near miss as for nonsense. */
export async function isOwner(request: Request, key: string): Promise<boolean> {
  const hash = (s: string) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  const [sent, right] = await Promise.all([hash(request.headers.get('Authorization') ?? ''), hash(`Bearer ${key}`)]);
  return crypto.subtle.timingSafeEqual(sent, right);
}

/** Where a new room should live: near whoever opens it. */
export function hintFor(request: Request): DurableObjectLocationHint {
  const cf = request.cf as { continent?: string; longitude?: string } | undefined;
  const lon = Number(cf?.longitude ?? 0);
  switch (cf?.continent) {
    case 'AS':
    case 'OC':
      return 'apac';
    case 'EU':
      return lon > 18 ? 'eeur' : 'weur';
    case 'AF':
      return 'afr';
    case 'SA':
      return 'sam';
    case 'NA':
      return lon < -100 ? 'wnam' : 'enam';
    default:
      return 'apac';
  }
}

/** Fixed windows per key, in memory: enough to stop a loop, forgets everything when the isolate goes. */
export class Limiter {
  private hits = new Map<string, number>();
  private window = 0;
  ok(key: string, perMinute: number, now = Date.now()): boolean {
    const w = Math.floor(now / 60000);
    if (w !== this.window || this.hits.size > 5000) {
      this.window = w;
      this.hits.clear();
    }
    const n = (this.hits.get(key) ?? 0) + 1;
    this.hits.set(key, n);
    return n <= perMinute;
  }
}

export const callerOf = (r: Request) => r.headers.get('CF-Connecting-IP') ?? 'local';
export const json = (v: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(v, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
