import type { TrackDef } from '../trackdef.ts';
import { blackpine } from './blackpine.ts';
import { bonespur } from './bonespur.ts';
import { highline } from './highline.ts';
import { millrace } from './millrace.ts';
import { rustback } from './rustback.ts';
import { SPEEDS } from './speeds.ts';
import { whiteout } from './whiteout.ts';

export const TRACKS: TrackDef[] = [blackpine, rustback, highline, millrace, bonespur, whiteout].map((t) => ({ ...t, speeds: SPEEDS[t.id] }));
export const trackById = (id: string): TrackDef => TRACKS.find((t) => t.id === id) ?? TRACKS[0];

/** Raise it when the same description turns into another mountain or is ridden faster: changes in world.ts, line.ts, bike.ts. */
const RULES = 1;
const marks = new Map<string, string>();
/**
 * A few letters that change with the layout of a course. Times from another layout cannot be compared, and a ghost from there would ride
 * through the air and through the ground.
 */
export function markOf(id: string): string {
  let m = marks.get(id);
  if (!m) {
    const { segs, alts, seed, biome, baseHeight, spurHalf, spurFall, wild, speeds } = trackById(id);
    let h = 2166136261;
    for (const c of JSON.stringify([RULES, segs, alts, seed, biome, baseHeight, spurHalf, spurFall, wild, speeds])) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    marks.set(id, (m = (h >>> 0).toString(36)));
  }
  return m;
}
