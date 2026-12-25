/** Starts the real Worker in workerd on a free local port. No account, no network, nothing is kept on disk. */
import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';

const dir = fileURLToPath(new URL('../../server/', import.meta.url));

const isFree = (port: number) =>
  new Promise<boolean>((done) => {
    const s = createServer();
    s.once('error', () => done(false));
    s.listen(port, '127.0.0.1', () => s.close(() => done(true)));
  });

export interface TestServer {
  base: string;
  stop(): Promise<void>;
}

/** `first`: every test file starts looking at its own port, because they run at the same time */
export async function startServer(first: number, timing: Record<string, number> = {}, vars: Record<string, string> = {}): Promise<TestServer> {
  const conf = JSON.parse(readFileSync(dir + 'wrangler.jsonc', 'utf8').replace(/^\s*\/\/.*$/gm, ''));
  const out = await build({ entryPoints: [dir + conf.main], bundle: true, format: 'esm', target: 'es2024', external: ['cloudflare:workers'], write: false, logLevel: 'silent' });
  let port = first;
  while (!(await isFree(port))) if (++port > 48899) throw new Error('no free port');
  const mf = new Miniflare(convertV4MiniflareOptions({
    name: conf.name,
    modules: [{ type: 'ESModule', path: 'worker.mjs', contents: out.outputFiles[0].text }],
    compatibilityDate: conf.compatibility_date,
    durableObjects: Object.fromEntries(
      conf.durable_objects.bindings.map((b: { name: string; class_name: string }) => [b.name, { className: b.class_name, useSQLite: conf.migrations[0].new_sqlite_classes.includes(b.class_name) }]),
    ),
    bindings: { ...conf.vars, TIMING: JSON.stringify(timing), ...vars },
    serviceBindings: { ASSETS: () => new Response('<!doctype html>game', { headers: { 'Content-Type': 'text/html' } }) as never },
    host: '127.0.0.1',
    port,
    cf: false,
  }));
  await mf.ready;
  return { base: `http://127.0.0.1:${port}`, stop: () => mf.dispose() };
}
