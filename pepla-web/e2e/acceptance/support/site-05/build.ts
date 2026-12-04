import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize, sep } from 'node:path';

/**
 * SITE-05: the production build, served as static hosting serves it. `npm run build` runs once per test run (it runs `verify:design` before and
 * `verify-public-names` after, so a build that fails either fails here). The server answers a path with the file, `path/index.html` or `path.html`,
 * else 404: no fallback to the app shell, so a route that was not prerendered is a 404, not an empty shell. `SITE_05_BUILD_DIR` points at an existing
 * output instead of building (for trying a changed output by hand; CI does not set it).
 */
export const PEPLA_WEB = join(__dirname, '..', '..', '..', '..');
export const BROWSER_OUT = join(PEPLA_WEB, 'dist', 'pepla-web', 'browser');

export type Built = { dir: string; log: string };
let built: Built | undefined;
export function builtSite(): Built {
  if (built) return built;
  const fixed = process.env['SITE_05_BUILD_DIR'];
  if (fixed) { built = { dir: fixed, log: '' }; return built; }
  const r = spawnSync('npm', ['run', 'build'], { cwd: PEPLA_WEB, encoding: 'utf8', timeout: 15 * 60_000, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1', NG_CLI_ANALYTICS: 'false' } });
  const log = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  if (r.status !== 0) throw new Error(`npm run build failed (it runs verify:design and verify-public-names):\n${log.slice(-4000)}`);
  built = { dir: BROWSER_OUT, log };
  return built;
}

/** The prerendered file static hosting finds for a route (`''` is `/`): `route/index.html` or `route.html`. */
export function prerenderedFile(dir: string, route: string): string | undefined {
  if (!route) return [join(dir, 'index.html')].find((f) => existsSync(f));
  const base = join(dir, ...route.split('/'));
  return [join(base, 'index.html'), `${base}.html`].find((f) => existsSync(f) && statSync(f).isFile());
}

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif', '.json': 'application/json', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.txt': 'text/plain' };

/** Serves `dir` as static hosting does. Resolves with the server and its origin. */
export async function serveStatic(dir: string): Promise<{ server: Server; origin: string }> {
  const root = normalize(dir);
  const server = createServer((req, res) => {
    const path = decodeURIComponent((req.url ?? '/').split('?')[0]!.split('#')[0]!);
    const target = normalize(join(root, path));
    const candidates = [target, join(target, 'index.html'), `${target}.html`];
    const file = target.startsWith(root + sep) || target === root ? candidates.find((f) => existsSync(f) && statSync(f).isFile()) : undefined;
    if (!file) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    res.end(readFileSync(file));
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  return { server, origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}
export const stop = (s: Server): Promise<void> => new Promise((ok) => s.close(() => ok()));
