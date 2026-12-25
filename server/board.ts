/** Best times: the 20 fastest per track, one entry per player, the ghosts of those 20. */
import { DurableObject } from 'cloudflare:workers';
import { cleanName, fromBase64, MAX_GHOST, type BoardEntry } from '../shared/protocol.ts';
import type { Difficulty } from '../shared/types.ts';
import { Limiter, type Env } from './env.ts';
import { publicName } from './names.ts';

const TOP = 20;
/** kept a little deeper than shown, so that a list never runs dry; everything below is deleted */
const DEPTH = 100;
/** ms: no course in this game can be ridden faster than this, whatever the client's build says */
const HARD_FLOOR = 45000;
const SLOWEST = 30 * 60000;

type Row = { player: string; name: string; time: number; difficulty: number; mode: string; ghost: string | null; at: number };
export type SubmitResult = { rank: number | null; best: number; improved: boolean } | { error: string; status: number };

export class Board extends DurableObject<Env> {
  private sql: SqlStorage;
  private limit = new Limiter();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS times (
      track TEXT NOT NULL, player TEXT NOT NULL, name TEXT NOT NULL, time INTEGER NOT NULL, difficulty INTEGER NOT NULL,
      mode TEXT NOT NULL, ghost TEXT, at INTEGER NOT NULL, PRIMARY KEY (track, player))`);
    this.sql.exec('CREATE INDEX IF NOT EXISTS by_time ON times (track, time)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS ghosts (id TEXT PRIMARY KEY, data BLOB NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS renamed (player TEXT NOT NULL, was TEXT NOT NULL, name TEXT NOT NULL, PRIMARY KEY (player, was))');
  }

  /** `player` is somebody's secret: it only decides which entry is marked as theirs and never leaves again. */
  top(track: string, player: string): { track: string; list: BoardEntry[] } {
    const rows = this.sql.exec<Row>('SELECT player, name, time, difficulty, mode, ghost, at FROM times WHERE track = ? ORDER BY time, at LIMIT ?', track, TOP).toArray();
    return {
      track,
      list: rows.map((r, i) => ({ rank: i + 1, name: r.name, time: r.time, difficulty: r.difficulty as Difficulty, mode: r.mode as 'race' | 'trial', ghost: r.ghost, at: r.at, me: player !== '' && r.player === player })),
    };
  }

  submit(track: string, b: Record<string, unknown>, who: string): SubmitResult {
    if (!this.limit.ok(who, 12)) return { error: 'Too many requests, wait a moment.', status: 429 };
    const { player, time, difficulty, mode, floor } = b;
    if (typeof player !== 'string' || !/^[A-Za-z0-9_-]{16,64}$/.test(player)) return { error: 'Bad player', status: 400 };
    if (typeof time !== 'number' || !Number.isFinite(time)) return { error: 'Bad time', status: 400 };
    if (difficulty !== 0 && difficulty !== 1 && difficulty !== 2 && difficulty !== 3) return { error: 'Bad difficulty', status: 400 };
    if (mode !== 'race' && mode !== 'trial') return { error: 'Bad mode', status: 400 };
    const least = Math.max(HARD_FLOOR, typeof floor === 'number' && floor > 0 ? floor : 0);
    if (time < least || time > SLOWEST) return { error: 'That time is not possible.', status: 422 };
    let ghost: Uint8Array | null = null;
    if (b.ghost !== undefined && b.ghost !== null) {
      ghost = fromBase64(b.ghost, MAX_GHOST);
      if (!ghost || !ghost.length) return { error: 'Bad ghost', status: 400 };
    }
    const ms = Math.round(time);
    const old = this.sql.exec<Row>('SELECT * FROM times WHERE track = ? AND player = ?', track, player).toArray()[0];
    const improved = !old || ms < old.time;
    if (improved) {
      // a name the owner has changed does not come back with the next better time
      const sent = publicName(cleanName(b.name), b.number);
      const name = this.sql.exec<{ name: string }>('SELECT name FROM renamed WHERE player = ? AND was = ?', player, sent).toArray()[0]?.name ?? sent;
      const id = ghost ? crypto.randomUUID().replaceAll('-', '').slice(0, 16) : null;
      this.ctx.storage.transactionSync(() => {
        this.sql.exec('INSERT OR REPLACE INTO times VALUES (?, ?, ?, ?, ?, ?, ?, ?)', track, player, name, ms, difficulty, mode, id, Date.now());
        if (id && ghost) this.sql.exec('INSERT INTO ghosts VALUES (?, ?)', id, ghost);
        if (old?.ghost) this.sql.exec('DELETE FROM ghosts WHERE id = ?', old.ghost);
        this.sql.exec('DELETE FROM times WHERE track = ?1 AND player NOT IN (SELECT player FROM times WHERE track = ?1 ORDER BY time, at LIMIT ?2)', track, DEPTH);
        // whoever fell out of the top 20 keeps the time but not the recording
        const out = this.sql.exec<{ ghost: string }>('SELECT ghost FROM times WHERE track = ?1 AND ghost IS NOT NULL AND player NOT IN (SELECT player FROM times WHERE track = ?1 ORDER BY time, at LIMIT ?2)', track, TOP).toArray();
        for (const g of out) {
          this.sql.exec('DELETE FROM ghosts WHERE id = ?', g.ghost);
          this.sql.exec('UPDATE times SET ghost = NULL WHERE ghost = ?', g.ghost);
        }
      });
    }
    const best = improved ? ms : old.time;
    const at = this.top(track, player).list.find((e) => e.me);
    return { rank: at?.rank ?? null, best, improved };
  }

  // ---- for the owner. `at` and `time` say which entry is meant: its rank may have changed since he looked at the list
  private entry(track: string, at: number, time: number): Row | null {
    const hits = this.sql.exec<Row>('SELECT * FROM times WHERE track = ? AND at = ? AND time = ?', track, at, time).toArray();
    return hits.length === 1 ? hits[0] : null;
  }
  remove(track: string, at: number, time: number): { name: string; time: number } | null {
    const e = this.entry(track, at, time);
    if (!e) return null;
    this.ctx.storage.transactionSync(() => {
      if (e.ghost) this.sql.exec('DELETE FROM ghosts WHERE id = ?', e.ghost);
      this.sql.exec('DELETE FROM times WHERE track = ? AND player = ?', track, e.player);
    });
    return { name: e.name, time: e.time };
  }
  rename(track: string, at: number, time: number, name: string): { name: string; time: number } | null {
    const e = this.entry(track, at, time);
    if (!e) return null;
    this.ctx.storage.transactionSync(() => {
      this.sql.exec('UPDATE times SET name = ? WHERE track = ? AND player = ?', name, track, e.player);
      this.sql.exec('UPDATE renamed SET name = ?1 WHERE player = ?2 AND name = ?3', name, e.player, e.name);
      this.sql.exec('INSERT OR REPLACE INTO renamed VALUES (?, ?, ?)', e.player, e.name, name);
    });
    return { name, time: e.time };
  }

  ghost(id: string): ArrayBuffer | null {
    return this.sql.exec<{ data: ArrayBuffer }>('SELECT data FROM ghosts WHERE id = ?', id).toArray()[0]?.data ?? null;
  }
}
