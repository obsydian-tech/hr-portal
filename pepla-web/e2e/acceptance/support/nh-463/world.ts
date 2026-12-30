import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { REPO } from '../infra-harness';
import { CALLS } from '../nh-458/calls';
import { A, B, CALLERS, ENV, NOW, WORLD, eventOf } from '../nh-458/world';

/**
 * NH-463: sends files through the real "check it" call. The function is built by the real build script (`scripts/ci/build-lambdas.py`), which installs the
 * PDF library from the function's own lock file, in a folder of its own outside the repository. So what is tested is what goes to AWS, and nothing is made up
 * in place of the library. While the function runs, this file watches the memory of it and of every program it starts.
 */
export const PDF = 'application/pdf';
export const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const CHECK = CALLS.find((c) => c.key === 'POST /v1/help-desk/uploads/{id}/check')!;

export type Ask = {
  name: string; bytes: Buffer | null; type?: string; /** The name HR's file had. */ called?: string; /** The size the upload was asked for, where it is not the file's own. */ size?: number;
  /** What lies in the incoming folder straight after the first read. */ swap?: Buffer; together?: number; again?: number; /** More on the upload's row. */ row?: Record<string, unknown>;
  /** Company B's HR sends it, instead of company A's. */ ofB?: boolean; id?: string; /** More on the request. */ send?: Parameters<typeof eventOf>[2];
};
type Call = { service: string; op: string; key: unknown; write: boolean; error?: string };
export type Answer = { value?: { statusCode: number; body: string; headers?: Record<string, string> }; threw?: string; ms: number; calls: Call[] };
export type WordRow = { pk: string; sk: string; part: number; first_page?: number; expires_at?: number; tenant_id?: string; words: unknown };
export type Checked = {
  ask: Ask; tenant: string; id: string; size: number; type: string; called: string; answers: Answer[]; row: Record<string, any>; words: WordRow[]; files: { key: string; sha: string; type: string; tag: string | null }[];
  after?: { rss: number; kids: number };
};
export type Run = { checked: Checked[]; printed: string; stray: string[]; /** Most memory at one moment, in bytes: the function and every program it started. */ peak: number; /** What each program it started could read in its environment. */ environs: string[][]; programs: number };

const temp = (what: string) => mkdtempSync(join(tmpdir(), `nh463-${what}-`));
const pause = (ms: number) => new Promise((ok) => { setTimeout(ok, ms); });
let ready: Promise<string> | null = null;
/** The function as it goes to AWS, made once for each test process. */
export function built(): Promise<string> {
  ready ??= (async () => {
    const root = temp('build');
    process.once('exit', () => rmSync(root, { recursive: true, force: true }));
    const skip = (src: string) => !/[\\/](node_modules|coverage|__tests__)([\\/]|$)/.test(src.slice(REPO.length));
    for (const p of ['scripts/ci/build-lambdas.py', 'lambda/helpDeskReader', 'lambda/shared']) cpSync(join(REPO, p), join(root, p), { recursive: true, filter: skip });
    for (let n = 1; ; n += 1) {
      try { execFileSync('python3', ['scripts/ci/build-lambdas.py', 'helpDeskReader'], { cwd: root, encoding: 'utf8', stdio: 'pipe', timeout: 60_000 }); break; } catch (e) {
        if (n === 3) { ready = null; throw new Error(`the function could not be built: ${String((e as { stderr?: string }).stderr ?? e).slice(0, 1500)}`); }
        await pause(2000 * n); // the package store may be busy for a moment
      }
    }
    const file = join(root, 'dist/build/helpDeskReader/index.mjs');
    if (!existsSync(file)) throw new Error('the build script left no function behind');
    return file;
  })();
  return ready;
}

const read = (path: string) => { try { return readFileSync(path, 'utf8'); } catch { return ''; } };
const rssOf = (pid: number) => Number(read(`/proc/${pid}/statm`).split(' ')[1] ?? 0) * 4096;
const childrenOf = (pid: number): number[] => { let tasks: string[] = []; try { tasks = readdirSync(`/proc/${pid}/task`); } catch { return []; } return tasks.flatMap((t) => read(`/proc/${pid}/task/${t}/children`).split(' ').filter(Boolean).map(Number)); };
const family = (pid: number): number[] => childrenOf(pid).flatMap((c) => [c, ...family(c)]);

/** Settings a program that reads somebody's file has no business with. The second and third are made up, like everything here. */
export const SECRETS = { HELP_DESK_SECRET_OF_TEST: 'canary-of-nh463', AWS_SECRET_ACCESS_KEY: 'made-up-canary-of-nh463', AWS_SESSION_TOKEN: 'made-up-session-of-nh463' };

/** Checks the files in one warm function, `atOnce` at a time. With `killAfter`, every program it started is killed from outside once it has run that many ms, as when it dies by itself. */
export async function check(asks: Ask[], atOnce = 4, killAfter = Infinity): Promise<Run> {
  const file = await built();
  const dir = temp('run');
  try {
    const made = asks.map((a, i) => {
      const id = a.id ?? `upl_nh463${String(i).padStart(4, '0')}`; const [tenant, hr] = a.ofB ? [B, CALLERS.hrB] : [A, CALLERS.hr];
      const type = a.type ?? PDF; const called = a.called ?? `Zanele-private-${i}.${type === PDF ? 'pdf' : 'docx'}`; const size = a.size ?? a.bytes?.length ?? 1;
      if (a.bytes) writeFileSync(join(dir, `${i}.in`), a.bytes);
      if (a.swap) writeFileSync(join(dir, `${i}.swap`), a.swap);
      const row = {
        pk: `TENANT#${tenant}#UPLOADS`, sk: `UP#${id}`, tenant_id: tenant, upload_id: id, maker_sub: hr.sub, for: 'document', name: called, type, size, state: 'WAITING', created_at: NOW, expires_at: Math.floor(Date.parse(NOW) / 1000) + 86_400, ...a.row,
      };
      return { tenant, id, type, called, size, step: { row, incoming: `help-desk-incoming/${tenant}/${id}`, event: eventOf(CHECK, hr, { id, ...a.send }), file: a.bytes ? `${i}.in` : null, swap: a.swap ? `${i}.swap` : null, together: a.together, again: a.again } };
    });
    writeFileSync(join(dir, 'plan.json'), JSON.stringify({ handler: file, helpers: join(REPO, 'pepla-web/e2e/acceptance/support/nh-458/stand-in'), world: { now: NOW, tables: WORLD.tables, users: WORLD.users }, steps: made.map((m) => m.step), atOnce }));
    const env: Record<string, string> = { ...ENV.helpDeskReader, ...SECRETS, AWS_REGION: 'af-south-1', AWS_LAMBDA_FUNCTION_NAME: 'helpDeskReader', AWS_LAMBDA_FUNCTION_MEMORY_SIZE: '1769', PATH: process.env['PATH'] ?? '', HOME: dir };
    const child = spawn(process.execPath, ['--no-warnings', join(__dirname, 'stand-in', 'run.mjs'), dir], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let printed = '';
    for (const s of [child.stdout, child.stderr]) s.setEncoding('utf8').on('data', (t: string) => { if (printed.length < 20_000_000) printed += t; });
    let peak = 0; const seen = new Map<number, { times: number; environ: string; since: number }>();
    const watch = setInterval(() => {
      const kids = family(child.pid!);
      peak = Math.max(peak, [child.pid!, ...kids].reduce((n, p) => n + rssOf(p), 0));
      for (const k of kids) { const environ = read(`/proc/${k}/environ`); const was = seen.get(k); if (environ) seen.set(k, { times: (was?.times ?? 0) + 1, environ, since: was?.since ?? Date.now() }); if (was && Date.now() - was.since > killAfter) try { process.kill(k, 'SIGKILL'); } catch { /* it has just ended */ } } // the last look counts: at its very start a new program still shows its parent's
    }, 20);
    const end = setTimeout(() => { for (const k of [...family(child.pid!), child.pid!]) try { process.kill(k, 'SIGKILL'); } catch { /* it has just ended */ } }, 200_000); // a function that never answers leaves nothing running
    const code = await new Promise<number | null>((ok) => { child.on('close', ok); });
    clearInterval(watch); clearTimeout(end);
    if (!existsSync(join(dir, 'out.json'))) throw new Error(`the function gave no answer, or its process ended (${code}): ${printed.slice(-1500)}`);
    const out = JSON.parse(readFileSync(join(dir, 'out.json'), 'utf8')) as { results: Omit<Checked, 'ask' | 'tenant' | 'id' | 'size' | 'type' | 'called'>[]; stray: string[] };
    return {
      checked: out.results.map((r, i) => ({ ...r, ask: asks[i]!, tenant: made[i]!.tenant, id: made[i]!.id, size: made[i]!.size, type: made[i]!.type, called: made[i]!.called })), printed, stray: out.stray, peak, programs: seen.size,
      environs: [...seen.values()].filter((s) => s.times > 2).map((s) => s.environ.split('\0').filter(Boolean).map((l) => l.split('=')[0]!)),
    };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

export const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
export const answerOf = (a: Answer): any => { try { return JSON.parse(a.value!.body); } catch { return a.value?.body; } };
/** One line that says what an answer was. */
export const said = (a: Answer) => { if (a.threw) return `threw ${a.threw}`; const b = answerOf(a); return a.value?.statusCode === 200 ? (b?.state === 'REFUSED' ? String(b.code) : String(b?.state)) : `${a.value?.statusCode} ${JSON.stringify(b)}`; };
/** The parts in order of their number, unpacked. */
export function partsOf(c: Checked): { n: number; bytes: Buffer; first?: number }[] {
  return c.words.map((w) => {
    const packed = (w.words as { packed?: string } | null)?.packed;
    if (packed === undefined) throw new Error(`the words of ${c.ask.name} are not squeezed bytes`);
    return { n: w.part, bytes: gunzipSync(Buffer.from(packed, 'base64')), ...(w.first_page === undefined ? {} : { first: w.first_page }) };
  }).sort((a, b) => a.n - b.n);
}
export const textOf = (c: Checked) => new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(partsOf(c).map((p) => p.bytes)));
/** White space of any kind is one space: how lines are broken is the library's business. */
export const flat = (t: string) => t.replace(/\s+/g, ' ');
