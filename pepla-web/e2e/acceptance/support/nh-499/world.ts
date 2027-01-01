import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { A, B, TABLE, rowsOf, world, type Tables } from '../nh-298/world';
import { ROLES_TABLE, clockEnv } from '../rec-15/world';
import { D, authorizerOf, settings, type Caller } from '../rec-04/world';
import { REPO, httpEvent, type Failure } from '../rec-14/lambda-harness';

/**
 * NH-499 step 3: runs getCandidates as the package that goes to AWS. The real build script makes it, in a folder of its own outside the
 * repository (the script first deletes dist/lambdas and dist/build beside itself, so it is never run in the repository). Each run takes
 * its own copy of the built package and a fresh Node process, with the two flags AWS sets for Node 22, against REC-14's fake AWS over
 * NH-298's world at REC-15's fixed clock. Nothing calls AWS. Nothing here is application code.
 */
export { A, B, D, TABLE, rowsOf, world };
export type { Tables };

const FAKE = join(REPO, 'pepla-web', 'e2e', 'acceptance', 'support', 'rec-14', 'fake-aws');
/** AWS: "Experimental Node.js features", docs.aws.amazon.com/lambda/latest/dg/lambda-nodejs.html. Without them a package AWS cannot start could start here. */
const AS_ON_AWS = ['--no-experimental-require-module', '--no-experimental-detect-module'];

const made: string[] = [];
process.once('exit', () => { for (const d of made) rmSync(d, { recursive: true, force: true }); });
const temp = (what: string) => { const d = mkdtempSync(join(tmpdir(), `nh499-${what}-`)); made.push(d); return d; };

export type Built = { /** The unpacked package. */ dir: string; /** What the build script printed. */ printed: string };
let once: Built | undefined;
/** The package, made once for each test process from a copy of the three things the build reads. */
export function built(): Built {
  if (once) return once;
  const root = temp('build');
  const skip = (src: string) => !/[\\/](node_modules|coverage|__tests__)([\\/]|$)/.test(src.slice(REPO.length));
  for (const p of ['scripts/ci/build-lambdas.py', 'lambda/getCandidates', 'lambda/shared']) cpSync(join(REPO, p), join(root, p), { recursive: true, filter: skip });
  const printed = execFileSync('python3', ['scripts/ci/build-lambdas.py', 'getCandidates'], { cwd: root, encoding: 'utf8', stdio: 'pipe', timeout: 60_000 });
  const zip = join(root, 'dist', 'lambdas', 'getCandidates.zip');
  if (!existsSync(zip)) throw new Error(`the build script left no package: ${printed.slice(-600)}`);
  const dir = join(root, 'unpacked');
  mkdirSync(dir);
  execFileSync('python3', ['-m', 'zipfile', '-e', zip, dir], { cwd: root, stdio: 'pipe' });
  return (once = { dir, printed });
}

export type Ask = { who: Caller; query?: Record<string, string>; headers?: Record<string, string>; claims?: Record<string, unknown> };
export const eventOf = (a: Ask): any => {
  const e = httpEvent({ authorizer: authorizerOf(a.who, a.claims ?? {}), query: a.query, headers: a.headers });
  e.routeKey = 'GET /v1/candidates';
  e.rawPath = '/v1/candidates';
  e.requestContext.routeKey = e.routeKey;
  e.requestContext.http.path = e.rawPath;
  return e;
};

type Call = { service: string; op?: string; table?: string; input?: any; message?: string };
export type Answer = { response?: { statusCode: number; headers: Record<string, string>; body: string }; error?: { name: string; message: string }; calls: Call[]; /** The parts of the sign-in that were read, in order. */ claims: string[] };
export type Played = { loadError?: { name: string; message: string }; exported: string; loadCalls: Call[]; answers: Answer[] };
type Opts = { tables?: Tables; fail?: Failure; away?: boolean };

/** One process on one world: `args` get the files of `files` after them. */
function node(args: string[], files: Record<string, unknown>, tail: string[], o: Opts, flags: string[]): any {
  const dir = temp('run');
  const put = (name: string, v: unknown) => { const p = join(dir, name); writeFileSync(p, JSON.stringify(v)); return p; };
  const worldFile = put('world.json', { indexes: { 'role-id-index': ['role_id'] }, tables: o.tables ?? world(), secrets: {}, pageSize: 4, cognito: { users: [] }, ...(o.fail ? { fail: o.fail } : {}) });
  const out = execFileSync(process.execPath, ['--no-warnings', ...flags, '--import', join(FAKE, 'register.mjs'), ...args, ...Object.entries(files).map(([n, v]) => put(n, v)), ...tail], {
    cwd: dir, encoding: 'utf8', timeout: 30_000, maxBuffer: 32 * 1024 * 1024,
    env: {
      PATH: process.env['PATH'] ?? '', TEN03_WORLD: worldFile, AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh499-fake', AWS_SECRET_ACCESS_KEY: 'nh499-fake',
      ...settings({ ROLES_TABLE_NAME: ROLES_TABLE }), ...clockEnv(),
    },
  });
  const line = out.split('\n').find((l) => l.startsWith('@@NH499@@'));
  if (!line) throw new Error(`the run printed no result:\n${out.slice(-2000)}`);
  return JSON.parse(line.slice('@@NH499@@'.length));
}

/** Loads the built package once and sends it these requests, one after the other. */
export function play(asks: Ask[], o: Opts = {}): Played {
  const mine = join(temp('package'), 'task');
  cpSync(built().dir, mine, { recursive: true });
  return node([join(__dirname, 'play.mjs'), mine], { 'requests.json': asks.map(eventOf) }, [o.away ? 'away' : 'stay'], o, AS_ON_AWS);
}
/** What the shared list code answers for this person of this company, called directly. */
export function listOnly(a: Ask, o: Opts = {}): { response: NonNullable<Answer['response']>; calls: Call[] } {
  const event = eventOf(a);
  const c = event.requestContext.authorizer.jwt.claims;
  return node([join(__dirname, 'list-only.mjs'), join(REPO, 'lambda', 'shared', 'recruitment-actions', 'candidate-list.mjs')],
    { 'ask.json': { ctx: { tenantId: c.tenant_id, personId: c.sub, event }, query: a.query ?? {} } }, [], o, []);
}

export const body = (a: Answer | undefined): any => { try { return JSON.parse(a?.response?.body ?? 'null'); } catch { return a?.response?.body; } };
export const say = (a: Answer | undefined) => `${a?.response?.statusCode} ${String(a?.response?.body).slice(0, 200)}${a?.error ? ` threw ${a.error.name}: ${a.error.message.slice(0, 300)}` : ''}`;
export const aws = (calls: Call[]) => calls.filter((c) => c.service !== 'log');
export const logs = (calls: Call[]) => calls.filter((c) => c.service === 'log').map((c) => c.message ?? '');
/** One line for each call: what it does, where, and with what. */
export const lines = (calls: Call[]) => aws(calls).map((c) => `${c.service} ${c.op} ${JSON.stringify(c.input ?? {})}`);
/** The one read of a company's own card, which says whether Recruitment is on. */
export const isCardRead = (c: Call, company: string) => c.op === 'GetItem' && /tenants$/.test(String(c.input?.TableName)) && c.input?.Key?.pk?.S === `TENANT#${company}` && c.input?.Key?.sk?.S === 'PROFILE';
