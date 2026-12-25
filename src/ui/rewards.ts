/** What medals are good for: a bike frame in bare metal. */
import type { FrameId } from '../../shared/types.ts';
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
