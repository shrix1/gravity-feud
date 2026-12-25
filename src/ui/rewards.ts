/** What medals are good for: a bike frame in bare metal. And what challenges are good for: a helmet nobody can buy. */
import type { FrameId, ShellId } from '../../shared/types.ts';
import type { TrackInfo } from './api.ts';
import { medalFor } from './dom.ts';

export interface Reward {
  id: FrameId;
  name: string;
  /** on how many courses, and how good at least: 0 gold, 1 silver, 2 bronze */
  need: number;
  medal: 0 | 1 | 2;
  ask: string;
}
export const FRAMES: Reward[] = [
  { id: 0, name: 'Paint', need: 0, medal: 2, ask: '' },
  { id: 1, name: 'Bronze', need: 3, medal: 2, ask: 'a medal on three courses' },
  { id: 2, name: 'Silver', need: 4, medal: 1, ask: 'silver or better on four courses' },
  { id: 3, name: 'Gold', need: 6, medal: 0, ask: 'gold on all six courses' },
];
type Course = Pick<TrackInfo, 'medals' | 'bestTime'>;
const count = (tracks: readonly Course[], medal: number) => tracks.filter((t) => medalFor(t.medals, t.bestTime) <= medal).length;
/** the frames somebody with these times may ride */
export const openFrames = (tracks: readonly Course[]) => FRAMES.filter((f) => count(tracks, f.medal) >= f.need);
/** what comes next, and how far away it is */
export function nextFrame(tracks: readonly Course[]): { frame: Reward; have: number } | null {
  const f = FRAMES.find((q) => count(tracks, q.medal) < q.need);
  return f ? { frame: f, have: count(tracks, f.medal) } : null;
}

export interface Shell {
  id: ShellId;
  name: string;
  /** challenges it takes */
  need: number;
  /** as in "three more for ..." */
  prize: string;
}
export const SHELLS: Shell[] = [
  { id: 0, name: 'Paint', need: 0, prize: '' },
  { id: 1, name: 'Racing stripe', need: 8, prize: 'a racing stripe on your helmet' },
  { id: 2, name: 'Carbon', need: 16, prize: 'a carbon helmet' },
  { id: 3, name: 'Chrome', need: 24, prize: 'a chrome helmet' },
];
/** `n`: challenges done */
export const openShells = (n: number) => SHELLS.filter((q) => n >= q.need);
export const nextShell = (n: number): Shell | null => SHELLS.find((q) => n < q.need) ?? null;
