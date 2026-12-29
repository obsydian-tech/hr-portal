import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { extname, join, normalize, sep } from 'node:path';

/**
 * NH-501: the production build, served the way the test system serves it: an address the build drew ahead of time gets its own file, every
 * other address gets the empty shell `index.csr.html`. The build goes to a folder of its own, not to `dist`, so it cannot clash with another
 * test that builds at the same moment. `NH_501_BUILD_DIR` points at an existing output instead (for trying a changed output by hand; CI does
 * not set it).
 */
const PEPLA_WEB = join(__dirname, '..', '..', '..', '..');
export const SHELL = 'index.csr.html';

let made: { root: string; dir: string } | undefined;
export function build(): string {
  const fixed = process.env['NH_501_BUILD_DIR'];
  if (fixed) return fixed;
  if (made) return made.dir;
  const root = mkdtempSync(join(tmpdir(), 'nh-501-'));
  const r = spawnSync('npx', ['ng', 'build', '--output-path', root], { cwd: PEPLA_WEB, encoding: 'utf8', timeout: 15 * 60_000, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, CI: '1', FORCE_COLOR: '0', NO_COLOR: '1', NG_CLI_ANALYTICS: 'false' } });
  if (r.status !== 0) throw new Error(`ng build failed:\n${`${r.stdout ?? ''}${r.stderr ?? ''}`.slice(-4000)}`);
  made = { root, dir: join(root, 'browser') };
  return made.dir;
}
export function removeBuild(): void {
  if (made) rmSync(made.root, { recursive: true, force: true });
  made = undefined;
}

/** The address of every page the build drew ahead of time (its file holds a headline), as a person types it. */
export const drawnAddresses = (dir: string): string[] => (readdirSync(dir, { recursive: true, encoding: 'utf8' }) as string[])
  .filter((f) => f.endsWith('.html') && /<h1[\s>]/.test(readFileSync(join(dir, f), 'utf8')))
  .map((f) => `/${f.split(sep).join('/').replace(/(^|\/)index\.html$/, '')}`).sort();

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.json': 'application/json', '.woff2': 'font/woff2' };
const isFile = (f: string) => existsSync(f) && statSync(f).isFile();

export async function serve(dir: string): Promise<{ server: Server; origin: string }> {
  const root = normalize(dir);
  const server = createServer((req, res) => {
    const target = normalize(join(root, decodeURIComponent((req.url ?? '/').split('?')[0]!)));
    const inside = target.startsWith(root);
    const file = (inside ? [target, join(target, 'index.html')].find(isFile) : undefined) ?? (extname(target) ? undefined : join(root, SHELL));
    if (!file) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    res.end(readFileSync(file));
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  return { server, origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}
