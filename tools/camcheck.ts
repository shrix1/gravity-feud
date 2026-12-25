/**
 * Does the camera behind a rider ever end up inside something, under the ground, or lose sight of the rider?
 * node tools/camcheck.ts [races] [track ...]
 */
import * as THREE from 'three/webgpu';
import { Ground } from '../shared/ground.ts';
import { Sim } from '../shared/race.ts';
import { trackById, TRACKS } from '../shared/tracks/index.ts';
import { RiderMode } from '../shared/types.ts';
import { buildWorld } from '../shared/world.ts';
import { RideCamera } from '../src/render/camera.ts';

const races = Number(process.argv[2] ?? 1);
const ids = process.argv.slice(3).length ? process.argv.slice(3) : TRACKS.map((t) => t.id);
for (const id of ids) {
  const w = buildWorld(trackById(id));
  const g = new Ground(w);
  const bad = { under: 0, inside: 0, hidden: 0, frames: 0, longest: 0 };
  const where = new Map<string, number>();
  for (let r = 0; r < races; r++) {
    const sim = new Sim(w, { mode: 'race', difficulty: 1, fighting: true, seed: 31 + r, riders: Array(8).fill('bot') as never }, g);
    sim.startCountdown(0.1);
    const cams = sim.riders.map(() => ({ c: new RideCamera(g), p: new THREE.PerspectiveCamera(60, 16 / 9, 0.05, 100), run: 0 }));
    for (let f = 0; f < 60 * 240 && sim.phase !== 'over'; f++) {
      sim.step();
      sim.step();
      if (sim.phase !== 'race') continue;
      sim.riders.forEach((q, i) => {
        const s = q.s;
        if (s.mode === RiderMode.FINISHED) return;
        const { c, p } = cams[i];
        c.update(p, s, { bodyCentre: (v: THREE.Vector3) => v.set(s.x, s.y + 0.4, s.z) } as never, 1 / 60, false);
        bad.frames++;
        const note = (k: 'under' | 'inside' | 'hidden', what: string) => {
          bad[k]++;
          const key = `${k} ${what} @${Math.round(s.progress / 10) * 10}`;
          where.set(key, (where.get(key) ?? 0) + 1);
        };
        if (p.position.y < w.hf.h(p.position.x, p.position.z) + 0.2) note('under', 'ground');
        // from the lens to the rider's chest
        let seen = true;
        let what = '';
        for (let k = 0; k <= 10; k++) {
          const t = k / 11;
          const x = p.position.x + (s.x - p.position.x) * t;
          const y = p.position.y + (s.y + 1 - p.position.y) * t;
          const z = p.position.z + (s.z - p.position.z) * t;
          if (k && w.hf.h(x, z) > y) ((seen = false), (what = 'ground'));
          g.eachSolid(x, z, (o) => {
            const d = Math.hypot(x - o.x, z - o.z);
            const hit = o.kind === 'cyl' ? d < o.r + (k ? 0 : 0.15) && y > o.y - 1 && y < o.y + o.h : (d / o.r) ** 2 + ((y - o.y) / o.h) ** 2 < (k ? 1 : 1.12);
            if (!hit) return;
            if (k === 0) note('inside', `${o.kind}/${o.mat}`);
            else ((seen = false), (what = `${o.kind}/${o.mat} r${o.r.toFixed(1)}`));
            return true;
          });
        }
        if (seen) cams[i].run = 0;
        else {
          cams[i].run++;
          bad.longest = Math.max(bad.longest, cams[i].run);
          note('hidden', what);
        }
      });
    }
  }
  const pc = (n: number) => `${((n / bad.frames) * 100).toFixed(2)}%`;
  console.log(`${id}: ${bad.frames} pictures, under ground ${pc(bad.under)}, inside something ${pc(bad.inside)}, rider hidden ${pc(bad.hidden)} (longest ${(bad.longest / 60).toFixed(1)} s)`);
  for (const [k, n] of [...where].sort((a, b) => b[1] - a[1]).slice(0, 7)) console.log(`   ${k} m: ${n}`);
}
