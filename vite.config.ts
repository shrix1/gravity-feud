import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  server: { host: '127.0.0.1', port: 5199, strictPort: true, proxy: { '/api': { target: process.env.GF_API || 'http://127.0.0.1:48800', ws: true } } },
  worker: { format: 'es' },
  build: { target: 'es2023', assetsInlineLimit: 0, chunkSizeWarningLimit: 4000 },
});
