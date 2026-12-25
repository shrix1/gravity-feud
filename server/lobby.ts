/** Knows which public rooms are waiting for players. Its list is only a hint: a room is always asked before anybody is sent there. */
import { DurableObject } from 'cloudflare:workers';
import { makeCode, MAX_PLAYERS } from '../shared/protocol.ts';
import type { Env } from './env.ts';

type Row = { code: string; humans: number; hint: string };

export class Lobby extends DurableObject<Env> {
  private sql: SqlStorage;
  /** one quick match at a time, so that two people arriving together end up in the same room */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS rooms (code TEXT PRIMARY KEY, humans INTEGER NOT NULL, hint TEXT NOT NULL, at INTEGER NOT NULL)');
  }

  /** Rooms call this when somebody comes or goes and when a race starts or ends. */
  report(code: string, humans: number, hint: string, open: boolean) {
    if (open) this.sql.exec('INSERT OR REPLACE INTO rooms VALUES (?, ?, ?, ?)', code, humans, hint, Date.now());
    else this.sql.exec('DELETE FROM rooms WHERE code = ?', code);
  }

  quick(hint: DurableObjectLocationHint, avoid: string[]): Promise<string | null> {
    const r = this.queue.then(() => this.find(hint, avoid));
    this.queue = r.catch(() => null);
    return r;
  }

  private async find(hint: DurableObjectLocationHint, avoid: string[]): Promise<string | null> {
    // same part of the world first, then the fullest room
    const rows = this.sql.exec<Row>('SELECT code, humans, hint FROM rooms WHERE humans < ? ORDER BY hint = ? DESC, humans DESC, at LIMIT 12', MAX_PLAYERS, hint).toArray();
    let asked = 0;
    for (const r of rows) {
      if (avoid.includes(r.code)) continue;
      if (++asked > 5) break;
      if (await this.env.ROOMS.get(this.env.ROOMS.idFromName(r.code)).hold()) return r.code;
      this.sql.exec('DELETE FROM rooms WHERE code = ?', r.code);
    }
    for (let i = 0; i < 8; i++) {
      const code = makeCode(() => crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296);
      const room = this.env.ROOMS.get(this.env.ROOMS.idFromName(code), { locationHint: hint });
      if (!(await room.open(code, true, hint))) continue;
      await room.hold();
      this.report(code, 1, hint, true);
      return code;
    }
    return null;
  }
}
