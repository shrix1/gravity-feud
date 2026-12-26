import { BASE } from '../net/route.ts';
import { resolveAt } from '../../shared/line.ts';
import { TRACKS } from '../../shared/tracks/index.ts';
import { buildLines } from '../../shared/world.ts';
import type { TrackInfo } from '../ui/api.ts';

/** Gold wants a clean run and the shortcuts, silver a week of practice, bronze a rider who stays on the bike. Measured with tools/trials.ts */
const MEDALS: Record<string, [number, number, number]> = {
  blackpine: [142, 156, 172],
  rustback: [123, 136, 150],
  highline: [114, 124, 135],
  millrace: [106, 115, 130],
  bonespur: [104.5, 111, 122],
  whiteout: [99, 108, 118],
};

/** What the menus show about each course, worked out from the course itself. */
export function trackInfos(best: Record<string, number>): TrackInfo[] {
  return TRACKS.map((def) => {
    const { lines, segStart } = buildLines(def);
    const L = lines[0];
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (let i = 0; i < L.n; i++) {
      x0 = Math.min(x0, L.x[i]);
      x1 = Math.max(x1, L.x[i]);
      z0 = Math.min(z0, L.z[i]);
      z1 = Math.max(z1, L.z[i]);
    }
    const k = 1 / Math.max(x1 - x0, z1 - z0, 1);
    const path: [number, number][] = [];
    // facing downhill the rider's left is +x, so mirror it: the map shows left on the left
    for (let i = 0; i < L.n; i += 16) path.push([(x1 - L.x[i]) * k, (L.z[i] - z0) * k]);
    const lo = Math.min(...L.h);
    const hi = Math.max(...L.h);
    const profile: number[] = [];
    for (let i = 0; i < 64; i++) profile.push((L.h[Math.floor((i / 63) * (L.n - 1))] - lo) / (hi - lo));
    let finish = L.length;
    def.segs.forEach((s, i) => s.f?.forEach((f) => {
      if (f.k === 'arch' && f.label === 'finish') finish = segStart[i] + f.at;
    }));
    void resolveAt;
    return { id: def.id, name: def.name, place: def.place, blurb: def.blurb, lengthM: Math.round(finish), dropM: Math.round(hi - lo), path, profile, bestTime: best[def.id], medals: MEDALS[def.id], image: `${BASE}ui/tracks/${def.id}.webp` };
  });
}
