/** Draws a track from above plus its height profile, so the course can be judged without starting the game. node tools/plan.ts blackpine out.png */
import sharp from 'sharp';
import { buildWorld } from '../shared/world.ts';
import { trackById } from '../shared/tracks/index.ts';

const def = trackById(process.argv[2] ?? 'blackpine');
const t0 = performance.now();
const w = buildWorld(def);
const ms = performance.now() - t0;
const { hf, nx1, nz1 } = w;
const L = w.lines[0];
const px = Buffer.alloc(nx1 * nz1 * 3);
for (let j = 0; j < nz1; j++)
  for (let i = 0; i < nx1; i++) {
    const x = hf.x0 + i;
    const z = hf.z0 + j;
    const n = hf.normal(x, z, { x: 0, y: 1, z: 0 }, 1);
    let s = Math.max(0.05, n.x * 0.55 + n.y * 0.6 - n.z * 0.45);
    const k = j * nx1 + i;
    const inside = w.edge[k] > 128;
    const c = w.canopy[k] / 255;
    const base = inside ? [190, 140, 95] : [120 - 70 * c, 150 - 60 * c, 90 - 50 * c];
    if ((Math.floor(hf.h(x, z) / 20) + 0) % 2 === 0) s *= 0.93;
    for (let q = 0; q < 3; q++) px[(j * nx1 + (nx1 - 1 - i)) * 3 + q] = Math.min(255, base[q] * s * 1.35);
  }
const marks: string[] = [];
const X = (x: number) => nx1 - 1 - (x - hf.x0);
const Y = (z: number) => z - hf.z0;
for (const q of w.lines) {
  let d = '';
  for (let i = 0; i < q.n; i += 6) d += `${i ? 'L' : 'M'}${X(q.x[i]).toFixed(1)} ${Y(q.z[i]).toFixed(1)}`;
  marks.push(`<path d="${d}" fill="none" stroke="${q.id ? '#ff3b1f' : '#fff'}" stroke-width="1.6"/>`);
}
let acc = 0;
for (const s of def.segs) {
  const len = s.turn !== undefined ? (Math.abs(s.turn) * Math.PI * (s.r ?? 30)) / 180 : (s.len ?? 10);
  if (s.name) {
    const i = Math.min(L.n - 1, Math.round(acc / 0.5));
    marks.push(`<text x="${X(L.x[i]) + 8}" y="${Y(L.z[i])}" font-size="15" fill="#fff" stroke="#000" stroke-width="3" paint-order="stroke" font-family="Helvetica">${s.name} ${acc.toFixed(0)}m</text>`);
  }
  acc += len;
}
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${nx1}" height="${nz1}">${marks.join('')}</svg>`;
const out = process.argv[3] ?? '/tmp/plan.png';
const top = await sharp(px, { raw: { width: nx1, height: nz1, channels: 3 } }).composite([{ input: Buffer.from(svg) }]).png().toBuffer();
await sharp(top).toFile(out);
// profile
const W = 1500;
const H = 420;
const hs = Array.from(L.h);
const lo = Math.min(...hs);
const hi = Math.max(...hs);
let p1 = '';
let p2 = '';
for (let i = 0; i < L.n; i += 2) {
  const x = (i / L.n) * W;
  p1 += `${i ? 'L' : 'M'}${x.toFixed(1)} ${(H - 30 - ((hf.h(L.x[i], L.z[i]) - lo) / (hi - lo)) * (H - 60)).toFixed(1)}`;
  p2 += `${i ? 'L' : 'M'}${x.toFixed(1)} ${(H - 10 - L.v[i] * 7).toFixed(1)}`;
}
await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="100%" height="100%" fill="#111"/><path d="${p1}" fill="none" stroke="#ffb27a" stroke-width="1.5"/><path d="${p2}" fill="none" stroke="#5fd0ff" stroke-width="1"/></svg>`)).png().toFile(out.replace('.png', '_profile.png'));
let time = 0;
for (let i = 1; i < L.n && i * 0.5 < w.finishS; i++) time += 0.5 / Math.max(2, L.v[i]);
let close = 0;
for (let i = 0; i < L.n; i += 4) for (let j = i + 120; j < L.n; j += 4) if (Math.hypot(L.x[i] - L.x[j], L.z[i] - L.z[j]) < L.w[i] / 2 + L.w[j] / 2 + 6) close++;
console.log(JSON.stringify({ ms: Math.round(ms), size: [nx1, nz1], length: Math.round(L.length), finish: Math.round(w.finishS), fall: Math.round(hi - lo), estTime: Math.round(time), topSpeedKmh: Math.round(Math.max(...L.v) * 3.6), tooClose: close, solids: w.solids.length, bumps: w.bumps.length, scatter: Object.fromEntries(w.scatter.map((s) => [s.kind, s.count])) }));
