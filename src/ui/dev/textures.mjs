/** Bakes the two wear textures in public/ui (self-made, no sources). Run: node src/ui/dev/textures.mjs */
import sharp from 'sharp';
let s = 7;
const r = (a = 1, b = 0) => ((s = (s * 16807) % 2147483647), b + ((s / 2147483647) * (a - b)));
const out = new URL('../../../public/ui/', import.meta.url).pathname;

// scuffs: long shallow scratches in a few directions, short nicks, dirt in the grain
let g = '';
for (let k = 0; k < 34; k++) {
  const cx = r(1024), cy = r(512), a = r(0.5, -0.5) + (r() < 0.25 ? 1.2 : 0);
  for (let i = 0; i < r(9, 2); i++) {
    const l = r(190, 14), x = cx + r(60, -60), y = cy + r(26, -26), aa = a + r(0.09, -0.09);
    g += `<path d="M${x} ${y}q${(Math.cos(aa) * l) / 2} ${(Math.sin(aa) * l) / 2 + r(3, -3)} ${Math.cos(aa) * l} ${Math.sin(aa) * l}" stroke="#1a1712" stroke-width="${r(1.3, 0.3)}" opacity="${r(0.42, 0.08)}" fill="none"/>`;
  }
}
for (let i = 0; i < 1500; i++) g += `<circle cx="${r(1024)}" cy="${r(512)}" r="${r(1.1, 0.2)}" fill="#2a241b" opacity="${r(0.4, 0.05)}"/>`;
let smear = '';
for (let i = 0; i < 26; i++) smear += `<ellipse cx="${r(1024)}" cy="${r(512)}" rx="${r(150, 30)}" ry="${r(26, 5)}" transform="rotate(${r(18, -18)} 512 256)" fill="#4a4030" opacity="${r(0.1, 0.03)}"/>`;
await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="512"><defs><filter id="b"><feGaussianBlur stdDeviation="11"/></filter></defs><g filter="url(#b)">${smear}</g>${g}</svg>`)).webp({ quality: 60, alphaQuality: 96 }).toFile(out + 'scuff.webp');

// mud: thrown up from below, so the drops are long, get smaller and thin out towards the top
let m = '';
for (let i = 0; i < 430; i++) {
  const t = Math.pow(r(), 1.9), x = r(1024), y = 256 - t * 250, big = r() < 0.09 ? r(13, 6) : r(4.4, 0.7);
  const size = big * (1 - t * 0.55), lean = r(0.7, -0.7), len = r(2.3, 1);
  const n = 9, pts = [];
  for (let k = 0; k < n; k++) {
    const a = (k / n) * 6.2832, q = size * r(1.35, 0.62);
    pts.push([Math.cos(a) * q, Math.sin(a) * q * len]);
  }
  // smooth outline through the midpoints
  const mid = (a, b) => `${((a[0] + b[0]) / 2).toFixed(1)} ${((a[1] + b[1]) / 2).toFixed(1)}`;
  let d = `M${mid(pts[n - 1], pts[0])}`;
  for (let k = 0; k < n; k++) d += `Q${pts[k][0].toFixed(1)} ${pts[k][1].toFixed(1)} ${mid(pts[k], pts[(k + 1) % n])}`;
  m += `<path d="${d}Z" transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${(lean * 40).toFixed(0)})" fill="${['#46321f', '#503a25', '#3a2a1c'][Math.floor(r(3))]}" opacity="${r(1, 0.8).toFixed(2)}"/>`;
}
await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="256">${m}</svg>`)).webp({ quality: 62, alphaQuality: 75 }).toFile(out + 'mud.webp');
