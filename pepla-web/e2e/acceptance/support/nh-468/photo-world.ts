import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO } from '../infra-harness';
import { CALLS } from '../nh-458/calls';
import { B, CALLERS, ENV, NOW, WORLD, eventOf, makeCaller, type Caller, type Row } from '../nh-458/world';
import { DOCX, PDF, SECRETS, built } from '../nh-463/world';

/**
 * NH-468: sends photos, PDFs and Word files through the real "check it" call, as a file for a question or a reply. As NH-463's world.ts, whose build of the function
 * it uses (so the photo libraries come from the function's own lock file and nothing stands in for them); here every kept file comes back with its bytes.
 */
export const JPG = 'image/jpeg';
export const PNG = 'image/png';
export const ENDING: Record<string, string> = { [JPG]: 'jpg', [PNG]: 'png', [PDF]: 'pdf', [DOCX]: 'docx' };
/** An employee of company B. */
export const EMP_B = makeCaller('emp', ['employee'], { sub: 'sub-emp-b', tenant: B, person: 'emp-b' });
const CHECK = CALLS.find((c) => c.key === 'POST /v1/help-desk/uploads/{id}/check')!;

export type Ask = {
  name: string; bytes: Buffer | null; type?: string; /** The name the file had. */ called?: string; /** The size the upload was asked for, where it is not the file's own. */ size?: number;
  /** What lies in the incoming folder straight after the first read. */ swap?: Buffer; together?: number; again?: number; /** More on the upload's row. */ row?: Record<string, unknown>;
  /** Company B's employee sends it, instead of company A's. */ ofB?: boolean; /** Or this person. */ by?: Caller; id?: string; /** More on the request. */ send?: Parameters<typeof eventOf>[2];
  /** NH-505: the clock when this file is checked, and a request that fails on purpose (`has`: what its key holds). */ now?: string; fail?: { op: string; name: string; has?: string };
};
type Call = { service: string; op: string; key: unknown; write: boolean; error?: string };
export type Answer = { value?: { statusCode: number; body: string; headers?: Record<string, string> }; threw?: string; ms: number; calls: Call[] };
export type WordRow = { pk: string; sk: string; part: number; first_page?: number; expires_at?: number; tenant_id?: string; words: unknown };
export type Checked = {
  ask: Ask; tenant: string; id: string; size: number; type: string; called: string; answers: Answer[]; row: Record<string, any>; words: WordRow[]; files: { key: string; sha: string; type: string; tag: string | null; bytes: Buffer }[];
  after?: { rss: number; kids: number }; /** NH-505: every count of a day, of every company, once this file was checked. */ counts?: Row[];
};
/** NH-505: a run about the day's count: it stays from file to file, and starts with these rows. */
export type Day = { rows: Row[] };
export type Run = { checked: Checked[]; printed: string; stray: string[]; /** Most memory at one moment, in bytes: the function and every program it started. */ peak: number; /** What each program it started could read in its environment. */ environs: string[][]; programs: number };

const read = (path: string) => { try { return readFileSync(path, 'utf8'); } catch { return ''; } };
const rssOf = (pid: number) => Number(read(`/proc/${pid}/statm`).split(' ')[1] ?? 0) * 4096;
const childrenOf = (pid: number): number[] => { let tasks: string[] = []; try { tasks = readdirSync(`/proc/${pid}/task`); } catch { return []; } return tasks.flatMap((t) => read(`/proc/${pid}/task/${t}/children`).split(' ').filter(Boolean).map(Number)); };
const family = (pid: number): number[] => childrenOf(pid).flatMap((c) => [c, ...family(c)]);

/** Checks the files in one warm function, `atOnce` at a time. With `killAfter`, every program it started is killed from outside once it has run that many ms, as when it dies by itself. */
export async function check(asks: Ask[], atOnce = 4, killAfter = Infinity, day?: Day): Promise<Run> {
  const file = await built();
  const dir = mkdtempSync(join(tmpdir(), 'nh468-run-'));
  try {
    const made = asks.map((a, i) => {
      const id = a.id ?? `upl_nh468${String(i).padStart(4, '0')}`; const who = a.by ?? (a.ofB ? EMP_B : CALLERS.emp); const tenant = who.tenant!;
      const type = a.type ?? JPG; const called = a.called ?? `Zanele-private-${i}.${ENDING[type]}`; const size = a.size ?? a.bytes?.length ?? 1;
      if (a.bytes) writeFileSync(join(dir, `${i}.in`), a.bytes);
      if (a.swap) writeFileSync(join(dir, `${i}.swap`), a.swap);
      const row = {
        pk: `TENANT#${tenant}#UPLOADS`, sk: `UP#${id}`, tenant_id: tenant, upload_id: id, maker_sub: who.sub, for: 'question', name: called, type, size, state: 'WAITING', created_at: NOW, expires_at: Math.floor(Date.parse(NOW) / 1000) + 86_400, ...a.row,
      };
      return { tenant, id, type, called, size, step: { row, incoming: `help-desk-incoming/${tenant}/${id}`, event: eventOf(CHECK, who, { id, ...a.send }), file: a.bytes ? `${i}.in` : null, swap: a.swap ? `${i}.swap` : null, together: a.together, again: a.again, now: a.now, fail: a.fail } };
    });
    writeFileSync(join(dir, 'plan.json'), JSON.stringify({ handler: file, helpers: join(REPO, 'pepla-web/e2e/acceptance/support/nh-458/stand-in'), world: { now: NOW, tables: day ? { ...WORLD.tables, help_desk: [...WORLD.tables.help_desk, ...day.rows] } : WORLD.tables, users: WORLD.users }, steps: made.map((m) => m.step), atOnce, day: !!day }));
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
      checked: out.results.map((r, i) => ({ ...r, files: r.files.map((f, k) => ({ ...f, bytes: readFileSync(join(dir, `${i}-${k}.kept`)) })), ask: asks[i]!, tenant: made[i]!.tenant, id: made[i]!.id, size: made[i]!.size, type: made[i]!.type, called: made[i]!.called })), printed, stray: out.stray, peak, programs: seen.size,
      environs: [...seen.values()].filter((s) => s.times > 2).map((s) => s.environ.split('\0').filter(Boolean).map((l) => l.split('=')[0]!)),
    };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
