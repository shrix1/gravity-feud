/** Packs the images made for this game (spectators, sponsor banners, mountain backdrops) into game textures. node tools/assets/generated.mjs <folder with the PNGs> */
import { mkdirSync, readdirSync, statSync } from 'node:fs';
import sharp from 'sharp';

const src = process.argv[2];
const out = new URL('../../public/assets/scene/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
/** cut-outs: kill the faint halo, and bleed colours outwards so that small mip levels have no dark fringe */
async function clean(file, w, h, fit = 'fill') {
  const { data, info } = await sharp(file).ensureAlpha().resize(w, h, { fit, position: 'south', background: { r: 0, g: 0, b: 0, alpha: 0 } }).raw().toBuffer({ resolveWithObject: true });
  const n = info.width * info.height;
  const a = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const v = data[i * 4 + 3];
    a[i] = v < 14 ? 0 : v > 242 ? 255 : v;
  }
  const rgb = Buffer.from(data);
  let have = new Uint8Array(n);
  for (let i = 0; i < n; i++) have[i] = a[i] > 160 ? 1 : 0;
  for (let pass = 0; pass < 24; pass++) {
    const next = have.slice();
    for (let y = 1; y < info.height - 1; y++)
      for (let x = 1; x < info.width - 1; x++) {
        const i = y * info.width + x;
        if (have[i]) continue;
        let r = 0, g = 0, b = 0, c = 0;
        for (const q of [i - 1, i + 1, i - info.width, i + info.width])
          if (have[q]) {
            r += rgb[q * 4];
            g += rgb[q * 4 + 1];
            b += rgb[q * 4 + 2];
            c++;
          }
        if (c) {
          rgb[i * 4] = r / c;
          rgb[i * 4 + 1] = g / c;
          rgb[i * 4 + 2] = b / c;
          next[i] = 1;
        }
      }
    have = next;
  }
  for (let i = 0; i < n; i++) rgb[i * 4 + 3] = a[i];
  return { data: rgb, w: info.width, h: info.height };
}
const files = readdirSync(src);
// 12 fans in one 6 x 2 atlas
{
  const W = 340;
  const H = 510;
  const list = files.filter((f) => /^crowd_\d+\.png$/.test(f)).sort();
  const parts = [];
  for (const [i, f] of list.entries()) {
    const c = await clean(`${src}/${f}`, W - 4, H - 4);
    parts.push({ input: c.data, raw: { width: c.w, height: c.h, channels: 4 }, left: (i % 6) * W + 2, top: Math.floor(i / 6) * H + 2 });
  }
  await sharp({ create: { width: W * 6, height: H * 2, channels: 4, background: { r: 60, g: 60, b: 60, alpha: 0 } } }).composite(parts).webp({ quality: 88, alphaQuality: 95, exact: true }).toFile(`${out}crowd.webp`);
}
// 8 banners stacked
{
  const parts = [];
  for (let i = 1; i <= 8; i++) parts.push({ input: await sharp(`${src}/banner_${i}.png`).extract({ left: 0, top: 320, width: 1536, height: 384 }).resize(1024, 256).toBuffer(), left: 0, top: (i - 1) * 256 });
  await sharp({ create: { width: 1024, height: 2048, channels: 3, background: '#fff' } }).composite(parts).webp({ quality: 90 }).toFile(`${out}banners.webp`);
}
for (const f of files.filter((q) => /^range_/.test(q))) {
  // keep the mountains only: rows from the highest ridge to the bottom
  const c = await clean(`${src}/${f}`, 1536, 1024);
  let top = 0;
  outer: for (let y = 0; y < c.h; y++) for (let x = 0; x < c.w; x++) if (c.data[(y * c.w + x) * 4 + 3] > 128) {
    top = y;
    break outer;
  }
  top = Math.max(0, top - 6);
  await sharp(c.data, { raw: { width: c.w, height: c.h, channels: 4 } }).extract({ left: 0, top, width: c.w, height: c.h - top }).webp({ quality: 86, alphaQuality: 92, exact: true }).toFile(`${out}${f.replace('.png', '.webp')}`);
  console.log(f, 'from row', top);
}
for (const f of readdirSync(out)) console.log(f, Math.round(statSync(out + f).size / 1024), 'KB');
