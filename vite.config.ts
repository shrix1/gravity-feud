import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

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

export default defineConfig({
  plugins: [licences],
  base: './',
  server: { host: '127.0.0.1', port: 5199, strictPort: true, proxy: { '/api': { target: process.env.GF_API || 'http://127.0.0.1:48800', ws: true } } },
  worker: { format: 'es' },
  build: { target: 'es2023', assetsInlineLimit: 0, chunkSizeWarningLimit: 4000 },
});
