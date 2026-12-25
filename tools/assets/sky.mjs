/**
 * Skies: downloads an HDR panorama (CC0, polyhaven.com) and stores it as one small WebP: each colour c is kept as c / (3 + max(c)),
 * which a shader undoes exactly. The glare right around the sun is softened: it only turns into rings and blocks. Also finds the sun. node tools/assets/sky.mjs <asset id> <name> [width]
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';

const SCRATCH = process.env.GF_SCRATCH ?? '/private/tmp/claude-501/s/528686449658/scratchpad';
const [, , id, name, w = '4096'] = process.argv;
const res = Number(w) > 4096 ? '8k' : '4k';
const cache = `${SCRATCH}/dl/hdri`;
mkdirSync(cache, { recursive: true });
const file = `${cache}/${id}_${res}.hdr`;
if (!existsSync(file)) {
  const j = await (await fetch(`https://api.polyhaven.com/files/${id}`, { headers: { 'user-agent': 'asset-fetch/1.0' } })).json();
  const r = await fetch(j.hdri[res].hdr.url, { headers: { 'user-agent': 'asset-fetch/1.0' } });
  writeFileSync(file, Buffer.from(await r.arrayBuffer()));
}
const b = readFileSync(file);
let p = 0;
const line = () => {
  let s = '';
  while (b[p] !== 10) s += String.fromCharCode(b[p++]);
  p++;
  return s;
};
while (line() !== '');
const [, H, , W] = line().split(' ').map(Number).map((v, i, a) => (Number.isNaN(v) ? a[i] : v));
const rgb = new Float32Array(W * H * 3);
const scan = new Uint8Array(W * 4);
for (let y = 0; y < H; y++) {
  p += 4; // 2 2 hi lo
  for (let c = 0; c < 4; c++)
    for (let x = 0; x < W; ) {
      const n = b[p++];
      if (n > 128) {
        const v = b[p++];
        for (let k = 0; k < n - 128; k++) scan[x++ * 4 + c] = v;
      } else for (let k = 0; k < n; k++) scan[x++ * 4 + c] = b[p++];
    }
  for (let x = 0; x < W; x++) {
    const e = scan[x * 4 + 3];
    const f = e ? 2 ** (e - 136) : 0;
    const k = (y * W + x) * 3;
    rgb[k] = scan[x * 4] * f;
    rgb[k + 1] = scan[x * 4 + 1] * f;
    rgb[k + 2] = scan[x * 4 + 2] * f;
  }
}
let best = -1;
let bi = 0;
for (let i = 0; i < W * H; i++) {
  const l = rgb[i * 3] + rgb[i * 3 + 1] + rgb[i * 3 + 2];
  if (l > best) {
    best = l;
    bi = i;
  }
}
const sun = { u: ((bi % W) + 0.5) / W, v: (((bi / W) | 0) + 0.5) / H };
// typical sky brightness, used to put every panorama on the same exposure
let sum = 0;
let n = 0;
for (let y = 0; y < H * 0.48; y += 4) for (let x = 0; x < W; x += 4) {
  const k = (y * W + x) * 3;
  const l = 0.2126 * rgb[k] + 0.7152 * rgb[k + 1] + 0.0722 * rgb[k + 2];
  if (l < 6) {
    sum += Math.log(l + 1e-4);
    n++;
  }
}
const key = Math.exp(sum / n);
const gain = 0.62 / key;
// calm the glare: compress what is far brighter than the sky and blur it, the game draws its own sun
{
  const S = 8;
  const w2 = W / S;
  const h2 = H / S;
  const g = new Float32Array(w2 * h2 * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const k = (y * W + x) * 3;
    const m = Math.max(rgb[k], rgb[k + 1], rgb[k + 2]) * gain;
    const f = m > 2.2 ? (2.2 + 2.6 * (1 - Math.exp(-(m - 2.2) / 2.6))) / m : 1;
    for (let c = 0; c < 3; c++) {
      rgb[k + c] *= f;
      g[(((y / S) | 0) * w2 + ((x / S) | 0)) * 3 + c] += rgb[k + c] / (S * S);
    }
  }
  const at = (x, y, c) => g[(Math.max(0, Math.min(h2 - 1, y)) * w2 + ((x + w2) % w2)) * 3 + c];
  const b2 = new Float32Array(g.length);
  for (let y = 0; y < h2; y++) for (let x = 0; x < w2; x++) for (let c = 0; c < 3; c++) {
    let s = 0;
    for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) s += at(x + i, y + j, c);
    b2[(y * w2 + x) * 3 + c] = s / 25;
  }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const k = (y * W + x) * 3;
    const m = Math.max(rgb[k], rgb[k + 1], rgb[k + 2]) * gain;
    const t = Math.max(0, Math.min(1, (m - 1.9) / 1.4));
    if (t <= 0) continue;
    const u = x / S - 0.5;
    const v = y / S - 0.5;
    const i = Math.floor(u);
    const j = Math.floor(v);
    for (let c = 0; c < 3; c++) {
      const bb = (b, q) => b2[(Math.max(0, Math.min(h2 - 1, q)) * w2 + ((b + w2) % w2)) * 3 + c];
      const s = (bb(i, j) * (1 - u + i) + bb(i + 1, j) * (u - i)) * (1 - v + j) + (bb(i, j + 1) * (1 - u + i) + bb(i + 1, j + 1) * (u - i)) * (v - j);
      rgb[k + c] += (s - rgb[k + c]) * t;
    }
  }
}
const px = Buffer.alloc(W * H * 3);
const enc = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
// ordered noise hides the last bit of banding in smooth blue
for (let y = 0; y < H; y++)
  for (let x = 0; x < W; x++) {
    const k = (y * W + x) * 3;
    const r = rgb[k] * gain;
    const g = rgb[k + 1] * gain;
    const bl = rgb[k + 2] * gain;
    const m = 1 / (3 + Math.max(r, g, bl));
    const d = (((x * 7 + y * 13) % 16) / 16 - 0.5) * 0.9;
    px[k] = Math.max(0, Math.min(255, enc(r * m) * 255 + d + 0.5));
    px[k + 1] = Math.max(0, Math.min(255, enc(g * m) * 255 + d + 0.5));
    px[k + 2] = Math.max(0, Math.min(255, enc(bl * m) * 255 + d + 0.5));
  }
const out = new URL('../../public/assets/sky/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
await sharp(px, { raw: { width: W, height: H, channels: 3 } }).resize(Number(w)).webp({ quality: 93, effort: 5, smartSubsample: true }).toFile(`${out}${name}.webp`);
const az = sun.u * 360;
const info = { source: id, sunU: sun.u, sunV: sun.v, elevation: +(90 - sun.v * 180).toFixed(1), azimuthInImage: +az.toFixed(1), peak: best, key: +key.toFixed(3) };
writeFileSync(`${out}${name}.json`, JSON.stringify(info));
console.log(name, JSON.stringify(info), statSync(`${out}${name}.webp`).size);
