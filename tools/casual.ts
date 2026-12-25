/**
 * How does an ordinary person get down the hill? A made-up player with human weaknesses: sees with a delay, steers with keys or
 * a sloppy stick, misjudges corners, hops too early or too late. node tools/casual.ts track [races]
 */
import { DS, sampleAt } from '../shared/line.ts';
import { clamp, clamp01, mulberry32, wrapAngle } from '../shared/math.ts';
import { DT } from '../shared/bike.ts';
import { Sim } from '../shared/race.ts';
import { trackById } from '../shared/tracks/index.ts';
import { RiderMode } from '../shared/types.ts';
import { buildWorld } from '../shared/world.ts';

const id = process.argv[2] ?? 'blackpine';
const races = Number(process.argv[3] ?? 4);
const levels = (process.argv[4] ?? '1').split(',').map(Number);
const w = buildWorld(trackById(id));
/** skill 0 = first evening, 1 = has played for a week */
for (const level of levels) for (const who of [
  { name: 'beginner, keys', keys: true, delay: 0.26, judge: 0.34, skill: 0.1 },
  { name: 'casual, keys', keys: true, delay: 0.2, judge: 0.2, skill: 0.5 },
  { name: 'casual, controller', keys: false, delay: 0.2, judge: 0.2, skill: 0.5 },
  { name: 'regular, controller', keys: false, delay: 0.15, judge: 0.1, skill: 0.9 },
]) {
  const times: number[] = [];
  const places: number[] = [];
  const wins: number[] = [];
  const lasts: number[] = [];
  const cause: Record<string, number> = {};
  const where: Record<string, number> = {};
  let off = 0;
  let steps = 0;
  for (let seed = 1; seed <= races; seed++) {
    const sim = new Sim(w, { mode: 'race', difficulty: level as 1, fighting: true, seed, riders: [...Array(7).fill('bot'), 'human'] as never });
    const r = sim.riders[7];
    r.assist = 0.7;
    const rnd = mulberry32(seed * 91 + 5);
    let seen: { err: number; ff: number; brake: boolean; lip: number }[] = [];
    let stick = 0;
    let bias = 0;
    let hopAt = 0.12;
    let willHop = true;
    let lastLip = -1;
    sim.startCountdown(0.5);
    for (let i = 0; i < 330 * 120 && sim.phase !== 'over' && r.s.finishTime === 0; i++) {
      const s = r.s;
      if (sim.phase === 'race' && i % 2 === 0) {
        const L = w.lines[r.t.line];
        const v = Math.max(1, s.speed);
        const ahead = clamp(v * 0.85, 5, 26);
        let line = L;
        let sa = r.t.s + ahead;
        if (L.id && sa > L.length) {
          sa = L.to + (sa - L.length);
          line = w.lines[0];
        }
        if (i % 240 === 0) bias = (rnd() - 0.5) * (1.5 - who.skill);
        const p = sim.ground.point(line.id, sa, bias, { x: 0, y: 0, z: 0, yaw: 0 });
        const err = wrapAngle(Math.atan2(p.x - s.x, p.z - s.z) - s.yaw);
        // sees a corner coming and guesses how fast it can be taken
        const look = 8 + v * 1.25;
        let safe = 99;
        for (let d = 4; d < look; d += 4) {
          const c = Math.abs(sampleAt(line, line.curv, Math.min(line.length - 1, (line === L ? r.t.s : L.to) + d)));
          if (c > 0.008) safe = Math.min(safe, Math.sqrt(11.5 / c));
        }
        const wrong = 1 + (Math.sin(seed * 7 + Math.floor(r.t.s / 40) * 12.9) * 0.5 + 0.35) * who.judge * 1.5;
        let lip = 99;
        for (const q of L.shapes) if ((q.k === 'table' || q.k === 'gap' || q.k === 'kick') && q.s0 + q.up > r.t.s) {
          lip = (q.s0 + q.up - r.t.s) / v;
          if (q.s0 !== lastLip && lip < 1.5) {
            lastLip = q.s0;
            hopAt = 0.09 + (rnd() - 0.4) * 0.22 * (1.3 - who.skill);
            willHop = rnd() < 0.35 + 0.6 * who.skill;
          }
          break;
        }
        seen.push({ err, ff: 0, brake: v > safe * wrong, lip });
        const n = Math.round(who.delay / (2 * DT));
        const e = seen[Math.max(0, seen.length - 1 - n)];
        if (seen.length > 80) seen = seen.slice(-60);
        const dt = 2 * DT;
        if (who.keys) {
          const key = e.err > 0.07 ? -1 : e.err < -0.07 ? 1 : 0;
          stick += (key - stick) * (1 - Math.exp(-dt * (key === 0 ? 26 : 10.5)));
        } else stick += (clamp(-e.err * 3.4, -1, 1) - stick) * (1 - Math.exp(-dt * 14));
        r.in.steer = stick;
        r.in.brake = e.brake ? 1 : 0;
        r.in.throttle = e.brake ? 0 : 1;
        r.in.hop = s.mode === RiderMode.RIDE ? willHop && e.lip < 0.75 && e.lip > hopAt : s.mode === RiderMode.CRASH ? i % 24 < 12 : false;
        r.in.boost = who.skill > 0.3 && s.boost > 0.5 && !e.brake && Math.abs(e.err) < 0.1 && e.lip > 1.5;
        r.in.lean = s.mode === RiderMode.AIR && who.skill > 0.6 ? 0 : 0;
      }
      sim.step();
      steps++;
      if (Math.abs(r.t.d) > r.t.hw + 0.4) off++;
      for (const q of sim.takeEvents()) if (q.t === 'crash' && q.id === 7) {
        cause[q.cause] = (cause[q.cause] ?? 0) + 1;
        const k = `${q.cause}@${Math.round(r.s.progress / 30) * 30}${r.t.line ? 'L' + r.t.line : ''}`;
        where[k] = (where[k] ?? 0) + 1;
      }
    }
    times.push(r.s.finishTime || 330);
    places.push(sim.place(7));
    // where would the others have come in?
    for (let i = 0; i < 60 * 120 && sim.phase !== 'over'; i++) sim.step();
    const t = sim.riders.slice(0, 7).map((q) => q.s.finishTime || 330);
    wins.push(Math.min(...t));
    lasts.push(Math.max(...t));
  }
  const avg = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
  const falls = Object.values(cause).reduce((a, b) => a + b, 0) / races;
  console.log(`${id.padEnd(9)} level ${level} ${who.name.padEnd(20)} ${avg(times).toFixed(0)} s, place ${avg(places).toFixed(1)} (${places.join(' ')}), winner ${avg(wins).toFixed(0)} s, last ${avg(lasts).toFixed(0)} s, ${falls.toFixed(1)} falls (${Object.entries(cause).map(([k, n]) => `${k} ${(n / races).toFixed(1)}`).join(', ')}), off the trail ${((off / steps) * 100).toFixed(0)}% | ${Object.entries(where).sort((a, b) => b[1] - a[1]).slice(0, 7).map(([k, n]) => `${k}:${n}`).join(' ')}`);
}
void DS;
void clamp01;
