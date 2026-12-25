/**
 * Ground materials: downloads photoscanned layers (CC0, polyhaven.com) and packs them into two texture arrays per biome.
 *   <biome>_a.ktx2: colour (sRGB) + height in alpha      <biome>_n.ktx2: normal x,y + roughness + ambient occlusion
 * node tools/assets/ground.mjs evergreen [size]
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync, writeFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const SCRATCH = process.env.GF_SCRATCH ?? '/private/tmp/claude-501/s/528686449658/scratchpad';
const KTX = `${SCRATCH}/tools/bin/ktx`;
/** order matters: the terrain shader refers to layers by number. tile = metres one repeat covers */
export const LAYERS = {
  evergreen: [
    { id: 'rocky_trail_02', tile: 2.0 },
    { id: 'forest_leaves_04', tile: 1.7 },
    { id: 'forrest_ground_01', tile: 2.0 },
    { id: 'brown_mud_03', tile: 1.5 },
    { id: 'mossy_rock', tile: 3.0 },
    { id: 'leafy_grass', tile: 2.0 },
    { id: 'rocky_trail', tile: 2.0 },
    { id: 'mud_forest', tile: 2.0 },
  ],
  canyon: [
    { id: 'red_dirt_mud_01', tile: 1.5 },
    { id: 'red_sand', tile: 3.0 },
    { id: 'sandy_gravel_02', tile: 2.5 },
    { id: 'red_mud_stones', tile: 1.5 },
    { id: 'cliff_side', tile: 1.83 },
    { id: 'cracked_red_ground', tile: 2.0 },
    { id: 'dry_ground_rocks', tile: 4.0 },
    { id: 'red_laterite_soil_stones', tile: 2.0 },
  ],
  highline: [
    { id: 'rocky_trail', tile: 2.0 },
    { id: 'gravel_ground_01', tile: 3.0 },
    { id: 'grass_path_3', tile: 1.5 },
    { id: 'brown_mud_03', tile: 1.5 },
    { id: 'marble_rock_01', tile: 2.5 },
    { id: 'leafy_grass', tile: 2.0 },
    { id: 'rocks_ground_01', tile: 2.0 },
    { id: 'rock_ground', tile: 1.5 },
  ],
};
const biome = process.argv[2] ?? 'evergreen';
const size = Number(process.argv[3] ?? 1024);
const cache = `${SCRATCH}/dl/textures`;
mkdirSync(cache, { recursive: true });
const out = new URL('../../public/assets/ground/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });

async function get(url, file) {
  if (existsSync(file) && statSync(file).size > 0) return file;
  const r = await fetch(url, { headers: { 'user-agent': 'asset-fetch/1.0' } });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  writeFileSync(file, Buffer.from(await r.arrayBuffer()));
  return file;
}
const raw = async (f, ch) => {
  const { data, info } = await sharp(f).resize(size, size, { kernel: 'lanczos3' }).toColourspace(ch === 1 ? 'b-w' : 'srgb').removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, c: info.channels };
};
const a = [];
const n = [];
const report = [];
await Promise.all(
  LAYERS[biome].map(async (L, i) => {
    const files = JSON.parse(await (await fetch(`https://api.polyhaven.com/files/${L.id}`, { headers: { 'user-agent': 'asset-fetch/1.0' } })).text());
    const pick = (...names) => {
      for (const k of names) if (files[k]) return files[k][size > 1024 ? '2k' : '1k'].jpg ?? files[k][size > 1024 ? '2k' : '1k'].png;
      return null;
    };
    const m = { d: pick('Diffuse', 'diffuse', 'Color'), n: pick('nor_gl'), r: pick('Rough'), ao: pick('AO'), h: pick('Displacement') };
    const f = {};
    for (const k in m) f[k] = m[k] ? await get(m[k].url, path.join(cache, path.basename(m[k].url))) : null;
    const [d, nn, r, ao, h] = await Promise.all([raw(f.d, 3), raw(f.n, 3), f.r ? raw(f.r, 1) : null, f.ao ? raw(f.ao, 1) : null, f.h ? raw(f.h, 1) : null]);
    const A = Buffer.alloc(size * size * 4);
    const N = Buffer.alloc(size * size * 4);
    // stretch heights to the full range so that blending behaves the same for every layer
    let lo = 0;
    let hi = 255;
    if (h) {
      const hist = new Uint32Array(256);
      for (let k = 0; k < size * size; k++) hist[h.data[k * h.c]]++;
      let acc = 0;
      const cut = size * size * 0.01;
      for (lo = 0; lo < 255 && (acc += hist[lo]) < cut; lo++);
      acc = 0;
      for (hi = 255; hi > lo + 1 && (acc += hist[hi]) < cut; hi--);
    }
    const mean = [0, 0, 0];
    for (let k = 0; k < size * size; k++) {
      for (let q = 0; q < 3; q++) {
        A[k * 4 + q] = d.data[k * d.c + q];
        mean[q] += d.data[k * d.c + q];
      }
      A[k * 4 + 3] = h ? Math.max(0, Math.min(255, ((h.data[k * h.c] - lo) / (hi - lo)) * 255)) : 128;
      N[k * 4] = nn.data[k * nn.c];
      N[k * 4 + 1] = nn.data[k * nn.c + 1];
      N[k * 4 + 2] = r ? r.data[k * r.c] : 220;
      N[k * 4 + 3] = ao ? ao.data[k * ao.c] : 255;
    }
    a[i] = `${cache}/${biome}_${i}_a.png`;
    n[i] = `${cache}/${biome}_${i}_n.png`;
    await sharp(A, { raw: { width: size, height: size, channels: 4 } }).png({ compressionLevel: 3 }).toFile(a[i]);
    await sharp(N, { raw: { width: size, height: size, channels: 4 } }).png({ compressionLevel: 3 }).toFile(n[i]);
    report[i] = { ...L, mean: mean.map((v) => Math.round(v / size / size)) };
  }),
);
/** colour: strong ETC1S coding, not distinguishable in the game and a third of the size. Normals need every bit. */
const how = (fmt) => (fmt.includes('SRGB') ? ['--encode', 'basis-lz', '--clevel', '2', '--qlevel', '255'] : ['--encode', 'uastc', '--uastc-quality', '1', '--uastc-rdo', '--uastc-rdo-l', '1.2', '--zstd', '19']);
const enc = (list, file, fmt) =>
  execFileSync('nice', ['-n', '10', KTX, 'create', '--format', fmt, ...(fmt.includes('SRGB') ? ['--assign-tf', 'srgb'] : ['--assign-tf', 'linear']), '--assign-primaries', 'bt709', '--layers', String(list.length), '--generate-mipmap', ...how(fmt), '--threads', '4', ...list, file], { stdio: 'inherit' });
enc(a, `${out}${biome}_a.ktx2`, 'R8G8B8A8_SRGB');
enc(n, `${out}${biome}_n.ktx2`, 'R8G8B8A8_UNORM');
writeFileSync(`${out}${biome}.json`, JSON.stringify({ layers: report }, null, 1));
console.log(report.map((r) => `${r.id} ${r.mean}`).join('\n'), statSync(`${out}${biome}_a.ktx2`).size, statSync(`${out}${biome}_n.ktx2`).size);
void readFileSync;
