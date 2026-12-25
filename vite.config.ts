import { readFileSync } from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { big, split, splitAll, topOf } from './tools/assets/split.mjs';

const text = (f: string) => readFileSync(new URL(`./node_modules/${f}`, import.meta.url), 'utf8').trim();
/** dist/licences.txt: the code baked into the game may be used on condition that its licences travel with it, and minifying drops them. */
const licences = {
  name: 'licences',
  generateBundle(this: { emitFile(f: object): void }) {
    const zstd = /\/\*\*\s+\* BSD License[\s\S]*?\*\//.exec(text('three/examples/jsm/libs/zstddec.module.js'))?.[0];
    if (!zstd) throw new Error('the licence of Zstandard is not where it was');
    const parts = [
      ['three.js', text('three/LICENSE')],
      ['meshoptimizer (decoder)', text('meshoptimizer/LICENSE.md')],
      ['ktx-parse and zstddec', text('ktx-parse/LICENSE')],
      ['Zstandard (inside zstddec)', zstd],
      // the same Apache License 2.0; three.js brings the transcoder without its text
      ['Basis Universal transcoder, Copyright Binomial LLC', text('typescript/LICENSE')],
    ];
    const head = 'Gravity Feud is built with the following software. The fonts carry their licences beside them in fonts/.\n\n';
    this.emitFile({ type: 'asset', fileName: 'licences.txt', source: head + parts.map(([n, t]) => `======== ${n}\n\n${t}\n`).join('\n\n') });
  },
};

const assets = new URL('./public/assets/', import.meta.url).pathname;
const tops: string[] = big(assets);
let out = '';
/** The big pictures leave in two parts, the largest size on its own: see tools/assets/split.mjs. Here and in the built game alike. */
const parts: Plugin = {
  name: 'parts',
  config: () => ({ define: { __TOPS__: JSON.stringify(tops) } }),
  configResolved: (c) => void (out = path.resolve(c.root, c.build.outDir)),
  configureServer(s) {
    s.middlewares.use((q, r, next) => {
      const f = /\/assets\/([^?]+\.ktx2)/.exec(q.url ?? '')?.[1];
      const whole = f && tops.find((t) => t === f || topOf(t) === f);
      if (!whole) return next();
      const p = split(readFileSync(assets + whole));
      r.setHeader('Content-Type', 'image/ktx2');
      r.setHeader('Cache-Control', 'no-cache');
      r.end(whole === f ? p.rest : p.top);
    });
  },
  writeBundle: () => splitAll(path.join(out, 'assets'), tops),
};

export default defineConfig({
  plugins: [licences, parts],
  base: './',
  server: { host: '127.0.0.1', port: 5199, strictPort: true, proxy: { '/api': { target: process.env.GF_API || 'http://127.0.0.1:48800', ws: true } } },
  worker: { format: 'es' },
  build: { target: 'es2023', assetsInlineLimit: 0, chunkSizeWarningLimit: 4000 },
});
