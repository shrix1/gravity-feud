/** The public best times of one course, on a timing slip. It is fetched, so it may be slow, empty or missing. */
import type { BoardRow } from './api.ts';
import type { Ctx } from './ctx.ts';
import { clock, h } from './dom.ts';

const SHOWN = 10;

export interface Board {
  el: HTMLElement;
  /** fetch the times of this course; answers for an earlier course are thrown away */
  load(track: string, name: string): void;
  close(): void;
}

export function bestTimes(c: Ctx, o: { note?: () => string } = {}): Board {
  const title = h('span');
  const list = h('div.times', { 'aria-live': 'polite' });
  const foot = h('p.small');
  const el = h('div.slip.board10', null, h('div.cap', null, h('h2', null, 'Best times'), title), list, foot);
  let turn = 0;
  let timer = 0;
  const quiet = (cls: string, text: string) => list.replaceChildren(h(`p.quiet.${cls}`, null, text));
  const line = (r: BoardRow) => h(`div.t${r.me ? '.me' : ''}`, null, h('b', null, r.rank), h('span', null, r.name), h('em', null, clock(r.time)));

  const show = (rows: BoardRow[] | null) => {
    if (!rows) return quiet('none', 'No connection');
    if (!rows.length) return quiet('empty', 'Nobody yet. Be the first.');
    const top = rows.slice(0, SHOWN);
    // my own line is the one I look for: below the first ten it takes the last place on the slip
    const mine = rows.slice(SHOWN).find((r) => r.me);
    if (mine && !top.some((r) => r.me)) top.splice(SHOWN - 1, 1, mine);
    list.replaceChildren(...top.map(line));
  };
  return {
    el,
    load(track, name) {
      const my = ++turn;
      title.textContent = name;
      foot.textContent = o.note?.() ?? '';
      quiet('wait', 'Fetching times');
      clearTimeout(timer);
      // somebody who flicks through the courses should not send a request for each
      timer = window.setTimeout(async () => {
        let rows: BoardRow[] | null = null;
        try {
          rows = await c.game.board(track);
        } catch {
          // same as unreachable
        }
        if (my === turn) show(rows);
      }, 160);
    },
    close() {
      turn++;
      clearTimeout(timer);
    },
  };
}
