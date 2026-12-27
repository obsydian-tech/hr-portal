import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { httpEvent, jwtAuthorizer, runHandler, type Row } from './support/rec-14/lambda-harness';

/**
 * NH-338 · TEN-06.2 Seed the TalentFlow-only test login on pepla-dev (Jira NH-338, follow-up to NH-198). Red.
 * One test per acceptance criterion, written from the card before any code. Spec: /mnt/project-files/onboarding-cards/specs/NH-338.md
 * (spec check round 2 passed, 4 Dec 2026).
 *
 * All no-backend. AC-1 to AC-4 and AC-7 run the real scripts/ci/seed-dev.py (the whole script, as CI runs it) against a fake AWS
 * (support/ten-06.2/fake-aws: STS says pepla-dev; two Cognito pools that sign people in by email, as the real ones do, so a user's
 * username is a generated id and the email is an alias; Secrets Manager; DynamoDB over rows as DynamoDB stores them). AC-6 runs the
 * real scripts/ci/load-e2e-logins.py against the same fake. AC-5 runs the real GET /v1/candidates handler (lambda/getCandidates,
 * which calls listCandidates) in a fresh Node process against REC-14's fake AWS. Nothing calls AWS or any AI service.
 *
 * No dev test (lighter plan item 9): NH-198's locked AC-8 (ten-06.spec.ts) is the dev proof, read in the first dev run after merge
 * in which it actually ran.
 *
 * Read where the card is silent (each is in the tests-for-review notes, onboarding-cards/nh-338/):
 *  - T1 "Names it" (AC-2, AC-3): a Cognito call whose parameters hold the login's email (any case) or, after the move, the person's
 *    generated Naleko username, or that the fake pool resolved to that person. A call with no pool id (InitiateAuth, ForgotPassword
 *    and the like go by app client) counts as a Naleko-pool call.
 *  - T2 A read is any Get, List or Describe call (AdminGetUser, AdminListGroupsForUser, ListUsers...). Every other call is a write.
 *  - T3 AC-7 "any sub": every sub of every user in either pool after the run. The loader must print the password once, inside its
 *    ::add-mask:: line (AC-6); that line is the one place the password may appear.
 *    Child lock ten-06.2.1 (NH-447): the same holds for the tf-only username: its own whole ::add-mask:: line is the one place
 *    the loader may print it.
 *  - T4 AC-4 "the sub cannot be read": the pools never show that person's sub. The seed then writes exactly two fewer candidate rows
 *    than the same run where the sub can be read, and none of them names the person.
 */

const REPO = join(__dirname, '..', '..', '..');
const SEED = join(REPO, 'scripts', 'ci', 'seed-dev.py');
const LOADER = join(REPO, 'scripts', 'ci', 'load-e2e-logins.py');
const COUNT_FILE = join(REPO, 'scripts', 'tenancy', 'ten-06-dev-count.json');
const GET_CANDIDATES = join(REPO, 'lambda', 'getCandidates', 'index.js');
const FAKE_AWS = join(__dirname, 'support', 'ten-06.2', 'fake-aws');

const EMAIL = 'pepla-e2e-tf-only@blackhole.postmarkapp.com';
const SECRET = 'pepla-dev/e2e/tf-only';
const NALEKO = 'naleko-dev-user-pool';
const TALENT = 'talent-flow-user-pool';
const TENANTS = 'naleko-people-dev-tenants';
const STATE = 'talent-flow-state';
const ROBOTS = 'e2e-robots';
const SEED_TAG = 'pepla-demo';
/** Company A: the founding company, read from the file the seed reads it from. */
const A = /^\s*founding_tenant_id\s*=\s*"(ten_[0-9a-z]{26})"/m.exec(readFileSync(join(REPO, 'infra', 'env', 'dev.tfvars'), 'utf8'))![1]!;
/** A second company, made up for AC-5. */
const B = 'ten_t062bbbbbbbbbbbbbbbbbbbbbb';

// ---------------------------------------------------------------- the fake world

type User = { username: string; attributes: Record<string, string>; groups: string[]; status: string; enabled: boolean; password: string | null };
type Pool = { id: string; groups: string[]; users: User[] };
type World = {
  account: string; pools: Record<string, Pool>; secrets: Record<string, string>; tables: Record<string, Row[]>;
  noSubFor?: string[]; anyLogin?: boolean;
};
type AwsCall = { service: string; op: string; params: Record<string, any>; error: string | null; pool?: string; user?: string; userEmail?: string; table?: string };
type ScriptRun = { code: number | null; stdout: string; stderr: string; output: string; world: World; calls: AwsCall[] };

/** Every group name the seed text mentions, so a group another card adds to the seed is always there (nothing is pinned). */
const SEED_GROUPS = [...new Set([...readFileSync(SEED, 'utf8').matchAll(/["']([A-Za-z][\w-]*)["']/g)].map((m) => m[1]!))];
const TF_GROUPS = ['ComplianceOfficer', 'FinanceLead', 'HRDirector', 'HiringManager', 'ITAdmin', 'PanelMember', 'TalentFlowAdmin', ROBOTS];

function freshWorld(): World {
  return {
    account: '424556617428',
    pools: {
      [NALEKO]: { id: 'af-south-1_NalekoT062', groups: [...new Set(['hr_staff', 'employee', 'manager', 'perm-recruitment', ROBOTS, ...SEED_GROUPS])], users: [] },
      [TALENT]: { id: 'af-south-1_TalentT062', groups: [...new Set([...TF_GROUPS, ...SEED_GROUPS])], users: [] },
    },
    secrets: {},
    tables: {},
  };
}

function runPython(script: string, world: World, env: Record<string, string> = {}): ScriptRun {
  const dir = mkdtempSync(join(tmpdir(), 'ten-06.2-'));
  const inFile = join(dir, 'world.json');
  const outFile = join(dir, 'after.json');
  writeFileSync(inFile, JSON.stringify(world));
  // -S: no site-packages, so a real boto3 can never be picked up; -B: no __pycache__.
  const r = spawnSync('python3', ['-S', '-B', script], {
    cwd: REPO,
    encoding: 'utf8',
    timeout: 120_000,
    maxBuffer: 64 * 1024 * 1024,
    env: {
      PATH: process.env['PATH'] ?? '/usr/bin:/bin',
      HOME: dir,
      PYTHONPATH: FAKE_AWS,
      TEN062_WORLD: inFile,
      TEN062_OUT: outFile,
      AWS_ACCESS_KEY_ID: 'fake',
      AWS_SECRET_ACCESS_KEY: 'fake',
      AWS_DEFAULT_REGION: 'af-south-1',
      AWS_EC2_METADATA_DISABLED: 'true',
      ...env,
    },
  });
  const after = existsSync(outFile) ? JSON.parse(readFileSync(outFile, 'utf8')) : { pools: world.pools, secrets: world.secrets, tables: world.tables, calls: [] };
  const out: World = { ...structuredClone(world), pools: after.pools, secrets: after.secrets, tables: after.tables };
  return { code: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '', output: `${r.stdout ?? ''}\n${r.stderr ?? ''}`, world: out, calls: after.calls };
}
const runSeed = (world: World) => runPython(SEED, world);

// ---------------------------------------------------------------- reading the world

const lower = (s: unknown) => String(s ?? '').toLowerCase();
const userIn = (w: World, pool: string, email = EMAIL) => w.pools[pool]!.users.filter((u) => lower(u.attributes['email']) === lower(email));
const tfUser = (w: World) => userIn(w, TALENT)[0];
const tfSub = (w: World) => tfUser(w)?.attributes['sub'] ?? '';
const secretOf = (w: World) => (w.secrets[SECRET] === undefined ? undefined : (JSON.parse(w.secrets[SECRET]!) as { username: string; password: string }));
/** A stored row as plain values. */
function plain(r: Row): Record<string, any> {
  const un = (v: any): any => ('S' in v ? v.S : 'N' in v ? Number(v.N) : 'BOOL' in v ? v.BOOL : 'NULL' in v ? null : 'SS' in v ? [...v.SS].sort() : 'L' in v ? v.L.map(un) : 'M' in v ? Object.fromEntries(Object.entries(v.M).map(([k, x]) => [k, un(x)])) : v);
  return Object.fromEntries(Object.entries(r).map(([k, v]) => [k, un(v)]));
}
const rowsOf = (w: World, table: string) => (w.tables[table] ?? []).map(plain);
const sagas = (w: World) => rowsOf(w, STATE).filter((r) => r['SK'] === 'SAGA');
/** The SAGA rows, in any company, whose hiring manager is this person id. */
const candidatesOf = (w: World, personId: string) => (personId ? sagas(w).filter((r) => r['hiringManagerId'] === personId) : []);
const rawCandidatesOf = (w: World, personId: string) => (w.tables[STATE] ?? []).filter((r) => plain(r)['SK'] === 'SAGA' && plain(r)['hiringManagerId'] === personId);

/** T2: a read. Everything else is a write. */
const isRead = (op: string) => /^(Admin)?(Get|List|Describe)/.test(op);
/** T1: whether a Cognito call names the person (by email, or by any of the given usernames). */
function names(c: AwsCall, usernames: string[]): boolean {
  if (c.service !== 'cognito-idp') return false;
  if (c.userEmail !== undefined && lower(c.userEmail) === lower(EMAIL)) return true;
  if (c.user !== undefined && usernames.includes(c.user)) return true;
  const text = lower(JSON.stringify(c.params));
  return text.includes(lower(EMAIL)) || usernames.some((u) => text.includes(lower(u)));
}
/** T1: a Naleko-pool call, or a call that names no pool at all. */
const onNaleko = (c: AwsCall) => c.service === 'cognito-idp' && c.pool !== TALENT && c.params['UserPoolId'] !== freshWorld().pools[TALENT]!.id && c.op !== 'ListUserPools';
const show = (cs: AwsCall[]) => cs.map((c) => `${c.op} ${JSON.stringify(c.params)}${c.error ? ` -> ${c.error}` : ''}`);
const tenantRowsNaming = (w: World, sub: string) =>
  rowsOf(w, TENANTS).filter((r) => lower(r['pk']).startsWith('migrate#') && lower(r['pk']).includes(lower(EMAIL)) || (sub !== '' && (r['legacy_user_id'] === sub || r['pk'] === `USER#${sub}`)));

// ---------------------------------------------------------------- the runs (each made once, on first use)

const memo = <T,>(f: () => T) => { let v: T | undefined; let done = false; return () => (done ? v! : ((v = f()), (done = true), v!)); };

/** Two runs on a world without the login. */
const first = memo(() => runSeed(freshWorld()));
const second = memo(() => runSeed(first().world));

/** The person as the move leaves them in the Naleko pool: a generated username (also the sub), the email an alias. */
const MOVED_USERNAME = '7d2e9c41-5b3a-4f60-8e21-t062m0ved0001';
const MOVED_PASSWORD = 'Pp1!TheMovedPersonsOwnPassword';
function movedWorld(): World {
  const w = structuredClone(first().world);
  const tf = tfSub(w);
  w.pools[NALEKO]!.users.push({
    username: MOVED_USERNAME,
    attributes: { sub: MOVED_USERNAME, email: EMAIL, email_verified: 'true', given_name: 'Moved', family_name: 'Person-T062' },
    groups: ['manager', 'perm-recruitment'], status: 'CONFIRMED', enabled: true, password: MOVED_PASSWORD,
  });
  (w.tables[TENANTS] ??= []).push({
    pk: { S: `USER#${MOVED_USERNAME}` }, sk: { S: `TENANT#${A}` }, tenant_id: { S: A }, legacy_user_id: { S: tf }, created_at: { S: '2026-12-05T06:00:00.000Z' },
  });
  return w;
}
const movedBefore = memo(movedWorld);
const moved = memo(() => runSeed(movedBefore()));
const movedAgain = memo(() => runSeed(moved().world));

/** A world where the pools never show the login's sub (T4), next to the same world where they do. */
const noSub = memo(() => runSeed({ ...freshWorld(), noSubFor: [EMAIL] }));

/** The login loader against a store that holds the tf-only secret and a made-up login for every other role it asks for. */
const LOADER_PASSWORD = 'Pp1!TfOnlyLoaderSentinel0042';
const loader = memo(() => {
  const dir = mkdtempSync(join(tmpdir(), 'ten-06.2-env-'));
  const envFile = join(dir, 'github_env');
  writeFileSync(envFile, '');
  const w: World = { ...freshWorld(), anyLogin: true, secrets: { [SECRET]: JSON.stringify({ username: EMAIL, password: LOADER_PASSWORD }) } };
  const run = runPython(LOADER, w, { GITHUB_ENV: envFile });
  const env = new Map<string, string>();
  for (const line of readFileSync(envFile, 'utf8').split('\n').filter(Boolean)) {
    const at = line.indexOf('=');
    env.set(line.slice(0, at), line.slice(at + 1));
  }
  return { run, env };
});

const allSeedRuns = () => ({ first: first(), second: second(), moved: moved(), movedAgain: movedAgain(), noSub: noSub() });

// ----------------------------------------------------------------

test.describe('NH-338 · TEN-06.2 Seed the TalentFlow-only test login on pepla-dev', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(ON_DEV, 'No-backend run only: these run the scripts and the candidate list against fakes.');
    test.skip(testInfo.project.name !== 'desktop-1280', 'No screen in this card: runs once, at one width.');
    test.setTimeout(300_000);
  });

  test('AC-1 The TalentFlow-only login is made in the TalentFlow pool, and a second run keeps the same password and secret', () => {
    const r1 = first();
    expect(r1.code, `the seed exits 0\n${r1.output.slice(-3000)}`).toBe(0);
    expect(userIn(r1.world, TALENT), 'exactly one TalentFlow-pool user has the tf-only email').toHaveLength(1);
    const u = tfUser(r1.world)!;
    const s = secretOf(r1.world);
    expect(s, `secret ${SECRET} is made`).toBeDefined();
    expect(s!.username, 'the secret holds the tf-only email as its username').toBe(EMAIL);
    expect(u.status, 'CONFIRMED (permanent password)').toBe('CONFIRMED');
    expect(u.enabled, 'enabled').toBe(true);
    expect(u.attributes['email_verified'], 'email verified').toBe('true');
    expect(u.password, 'the TalentFlow password is the one in the secret').toBe(s!.password);
    expect([...u.groups].sort(), 'in exactly the groups HiringManager and e2e-robots').toEqual(['HiringManager', ROBOTS]);

    const r2 = second();
    expect(r2.code, `the second run exits 0\n${r2.output.slice(-3000)}`).toBe(0);
    expect(userIn(r2.world, TALENT), 'still exactly one TalentFlow-pool user with that email').toHaveLength(1);
    expect(secretOf(r2.world)?.password, 'the second run keeps the same password in the secret').toBe(s!.password);
    expect(tfUser(r2.world)!.password, 'the second run keeps the same TalentFlow password').toBe(s!.password);
    expect(tfUser(r2.world)!.status).toBe('CONFIRMED');
    expect([...tfUser(r2.world)!.groups].sort(), 'still exactly HiringManager and e2e-robots').toEqual(['HiringManager', ROBOTS]);
    expect(tfSub(r2.world), 'the same TalentFlow person (same sub)').toBe(tfSub(r1.world));
    const made = [...r1.calls, ...r2.calls].filter((c) => c.service === 'secretsmanager' && c.error === null && !isRead(c.op) && JSON.stringify(c.params).includes(SECRET));
    expect(show(made), 'the tf-only secret is written once over both runs (made, never remade)').toEqual([expect.stringMatching(/^CreateSecret /)]);
  });

  test('AC-2 Before the move nothing reaches the Naleko pool: no write names the login, no user, no Member or MIGRATE row', () => {
    for (const [name, r] of [['first run', first()], ['second run', second()]] as const) {
      expect(r.code, `${name}: the seed exits 0\n${r.output.slice(-3000)}`).toBe(0);
      const writes = r.calls.filter((c) => onNaleko(c) && names(c, []) && !isRead(c.op));
      expect(show(writes), `${name}: no Naleko-pool write (create, password, attributes, groups, sign-in, password reset) names the login`).toEqual([]);
      expect(userIn(r.world, NALEKO), `${name}: the Naleko pool does not hold the login`).toEqual([]);
      const sub = tfSub(r.world);
      expect(sub, `${name}: the TalentFlow sub is there to look for`).not.toBe('');
      expect(tenantRowsNaming(r.world, sub), `${name}: no Member row and no MIGRATE# row for the login`).toEqual([]);
    }
  });

  test('AC-3 After the move the seed only adds e2e-robots in the Naleko pool, by email or by the generated username', () => {
    const before = movedBefore();
    const beforeUser = structuredClone(userIn(before, NALEKO)[0]!);
    const beforeMember = rowsOf(before, TENANTS).find((r) => r['pk'] === `USER#${MOVED_USERNAME}`);
    for (const [name, r] of [['first run after the move', moved()], ['second run after the move', movedAgain()]] as const) {
      expect(r.code, `${name}: the seed exits 0\n${r.output.slice(-3000)}`).toBe(0);
      const other = r.calls.filter((c) => onNaleko(c) && names(c, [MOVED_USERNAME]) && !isRead(c.op) && !(c.op === 'AdminAddUserToGroup' && c.params['GroupName'] === ROBOTS));
      expect(show(other), `${name}: no Naleko-pool write names the person except adding e2e-robots`).toEqual([]);
      const robots = r.calls.filter((c) => onNaleko(c) && names(c, [MOVED_USERNAME]) && c.op === 'AdminAddUserToGroup' && c.params['GroupName'] === ROBOTS && c.error === null);
      expect(robots.length, `${name}: the seed adds the person to e2e-robots in the Naleko pool`).toBeGreaterThan(0);
      const now = userIn(r.world, NALEKO);
      expect(now, `${name}: still exactly one Naleko-pool user with that email`).toHaveLength(1);
      expect(now[0]!.username, `${name}: same person`).toBe(beforeUser.username);
      expect([...now[0]!.groups].sort(), `${name}: groups are the move's two plus e2e-robots`).toEqual([ROBOTS, 'manager', 'perm-recruitment']);
      expect(now[0]!.attributes, `${name}: attributes unchanged`).toEqual(beforeUser.attributes);
      expect(now[0]!.password, `${name}: password unchanged`).toBe(MOVED_PASSWORD);
      expect(now[0]!.status, `${name}: status unchanged`).toBe(beforeUser.status);
      expect(now[0]!.enabled, `${name}: still enabled`).toBe(true);
      const members = rowsOf(r.world, TENANTS).filter((x) => x['legacy_user_id'] === tfSub(before) || x['pk'] === `USER#${MOVED_USERNAME}` || x['pk'] === `USER#${tfSub(before)}`);
      expect(members, `${name}: its Member row is unchanged and no other row names it`).toEqual([beforeMember]);
      expect(rowsOf(r.world, TENANTS).filter((x) => lower(x['pk']).startsWith('migrate#')), `${name}: no MIGRATE# row`).toEqual([]);
    }
  });

  test('AC-4 Two company A candidates name the TalentFlow sub, every run; none when the sub cannot be read', () => {
    const check = (name: string, r: ScriptRun) => {
      expect(r.code, `${name}: the seed exits 0\n${r.output.slice(-3000)}`).toBe(0);
      const sub = tfSub(r.world);
      expect(sub, `${name}: the TalentFlow sub`).not.toBe('');
      const rows = candidatesOf(r.world, sub);
      expect(rows.map((x) => `${x['PK']} ${x['tenant_id']}`), `${name}: exactly two SAGA rows in the state table, in any company, name the TalentFlow sub`).toHaveLength(2);
      for (const x of rows) {
        expect(x['tenant_id'], `${name}: ${x['PK']} is company A's`).toBe(A);
        expect(x['GSI1PK'], `${name}: ${x['PK']} is listed under company A`).toBe(`TENANT#${A}`);
        expect(String(x['GSI1SK']), `${name}: ${x['PK']} is a SAGA entry of the company index`).toMatch(/^SAGA#/);
        expect(x['currentStage'], `${name}: ${x['PK']} APPLIED`).toBe('APPLIED');
        expect(x['status'], `${name}: ${x['PK']} ACTIVE`).toBe('ACTIVE');
        expect(x['seed'], `${name}: ${x['PK']} carries the seed tag`).toBe(SEED_TAG);
        expect(x['candidateId'], `${name}: ${x['PK']} carries its id`).toBe(String(x['PK']).replace(/^CANDIDATE#/, ''));
        expect(lower(x['email']), `${name}: ${x['PK']} has a blackhole email`).toMatch(/@blackhole\.postmarkapp\.com$/);
        expect(lower(x['email']), `${name}: ${x['PK']} is not the login itself`).not.toBe(lower(EMAIL));
      }
      return rows.map((x) => x['PK']).sort();
    };
    const ids1 = check('first run', first());
    const ids2 = check('second run', second());
    expect(ids2, 'the second run writes the same two rows again (fixed ids)').toEqual(ids1);
    const idsMoved = check('run after the move', moved());
    expect(idsMoved, 'after the move: the same two rows').toEqual(ids1);
    expect(candidatesOf(moved().world, MOVED_USERNAME), 'after the move: no row names the Naleko sub').toEqual([]);
    check('second run after the move', movedAgain());

    const ns = noSub();
    expect(ns.code, `sub cannot be read: the seed still exits 0\n${ns.output.slice(-3000)}`).toBe(0);
    const realSub = userIn(ns.world, TALENT)[0]?.attributes['sub'] ?? '';
    expect(candidatesOf(ns.world, realSub), 'sub cannot be read: no row names the person').toEqual([]);
    expect(sagas(ns.world).length, 'sub cannot be read: exactly the two rows fewer than the same run where it can').toBe(sagas(first().world).length - 2);
    const notOnFirst = sagas(ns.world).filter((x) => !sagas(first().world).some((y) => y['PK'] === x['PK']));
    expect(notOnFirst.map((x) => x['PK']), 'sub cannot be read: no candidate row the normal run does not also write').toEqual([]);
  });

  test('AC-5 The count file matches what the moved person sees in the real candidate list', () => {
    expect(existsSync(COUNT_FILE), 'scripts/tenancy/ten-06-dev-count.json is there').toBe(true);
    const parsed = JSON.parse(readFileSync(COUNT_FILE, 'utf8'));
    expect(Object.keys(parsed), 'the file holds { "candidates": n } and nothing else').toEqual(['candidates']);
    const n = parsed.candidates;
    expect(Number.isInteger(n) && n > 0, `n is a whole number above 0 (got ${JSON.stringify(n)})`).toBe(true);

    const r = moved();
    const tf = tfSub(r.world);
    const own = rawCandidatesOf(r.world, tf);
    expect(n, 'n is the number of AC-4 rows').toBe(own.length);

    const at = '2026-11-10T08:00:00.000Z';
    const other = (id: string, c: string, hm: string): Row => ({
      PK: { S: `CANDIDATE#${id}` }, SK: { S: 'SAGA' }, GSI1PK: { S: `TENANT#${c}` }, GSI1SK: { S: `SAGA#${at}#${id}` }, candidateId: { S: id }, tenant_id: { S: c },
      firstName: { S: 'Other' }, lastName: { S: 'T062-Row' }, email: { S: `other.${id.toLowerCase()}@blackhole.postmarkapp.com` }, positionTitle: { S: 'Demo role' },
      positionLevel: { S: 'MID' }, department: { S: 'Operations' }, currentStage: { S: 'APPLIED' }, stageEnteredAt: { S: at }, status: { S: 'ACTIVE' },
      slaStatus: { S: 'ON_TRACK' }, createdAt: { S: at }, appliedDate: { S: at }, hiringManagerId: { S: hm },
    });
    const company = (c: string): Row => ({ pk: { S: `TENANT#${c}` }, sk: { S: 'PROFILE' }, tenant_id: { S: c }, name: { S: c }, status: { S: 'ACTIVE' }, modules: { SS: ['onboarding', 'recruitment'] } });
    const tables = {
      [STATE]: [...own, other('CAND-T062OTHERHMAAAAAAAAAAA1', A, 'another-hiring-manager-t062'), other('CAND-T062COMPANYBBBBBBBBBBB1', B, tf)],
      [TENANTS]: [company(A), company(B)],
      'talent-flow-config': [],
      'talent-flow-roles': [],
    };
    const event = httpEvent({
      authorizer: jwtAuthorizer({ sub: MOVED_USERNAME, user_id: tf, tenant_id: A, email: EMAIL, token_use: 'id', 'cognito:groups': '[manager perm-recruitment]' }),
    });
    event.routeKey = 'GET /v1/candidates';
    event.rawPath = '/v1/candidates';
    event.requestContext.routeKey = 'GET /v1/candidates';
    event.requestContext.http.path = '/v1/candidates';
    const run = runHandler(GET_CANDIDATES, event, {
      tables,
      env: { TENANTS_TABLE: TENANTS, STATE_TABLE_NAME: STATE, CONFIG_TABLE_NAME: 'talent-flow-config', ROLES_TABLE_NAME: 'talent-flow-roles' },
    });
    expect(run.error, `the candidate list ran\n${JSON.stringify(run.error)}`).toBeUndefined();
    expect(run.response?.statusCode, `200\n${run.response?.body}\n${JSON.stringify(run.calls.slice(-12))}`).toBe(200);
    const list = JSON.parse(run.response.body).candidates as { id: string }[];
    expect(list.length, 'the moved person sees exactly n candidates').toBe(n);
    expect(list.map((c) => `CANDIDATE#${c.id}`).sort(), 'and they are the AC-4 rows').toEqual(own.map((x) => plain(x)['PK']).sort());
  });

  test('AC-6 The loader hands the tf-only login to the run, masked first, and keeps the earlier logins', () => {
    const { run, env } = loader();
    expect(run.code, `the loader exits 0\n${run.output.slice(-3000)}`).toBe(0);
    expect(env.get('E2E_TF_ONLY_EMAIL'), 'E2E_TF_ONLY_EMAIL is the secret\'s username').toBe(EMAIL);
    expect(env.get('E2E_TF_ONLY_PASSWORD'), 'E2E_TF_ONLY_PASSWORD is the secret\'s password').toBe(LOADER_PASSWORD);
    const asked = run.calls.filter((c) => c.op === 'GetSecretValue').map((c) => String(c.params['SecretId']));
    expect(asked, `the loader reads ${SECRET}`).toContain(SECRET);
    for (const [role, prefix] of [['hr', 'E2E_HR'], ['employee', 'E2E_EMP'], ['tf', 'E2E_TF'], ['hr-b', 'E2E_HR_B'], ['manager', 'E2E_MANAGER']]) {
      expect(env.get(`${prefix}_EMAIL`), `the earlier entry ${prefix}_EMAIL is still written`).toBe(`made-up-${role}@login.example`);
      expect(env.get(`${prefix}_PASSWORD`), `the earlier entry ${prefix}_PASSWORD is still written`).toBe(`Pp1!MadeUp-${role}-pw`);
    }
    const lines = run.stdout.split('\n');
    const mask = lines.indexOf(`::add-mask::${LOADER_PASSWORD}`);
    expect(mask, 'the tf-only password is masked').toBeGreaterThanOrEqual(0);
    const firstOther = lines.findIndex((l) => l.trim() !== '' && !l.startsWith('::add-mask::'));
    expect(firstOther === -1 || firstOther > mask, `the mask comes before anything else is printed\n${run.stdout}`).toBe(true);
  });

  test('AC-7 Nothing leaks: neither script prints the tf-only password, its username or any sub', () => {
    for (const [name, r] of Object.entries(allSeedRuns())) {
      const subs = Object.values(r.world.pools).flatMap((p) => p.users.map((u) => u.attributes['sub'])).filter((s): s is string => !!s);
      expect(subs.length, `${name}: there are subs to look for`).toBeGreaterThan(0);
      const pw = secretOf(r.world)?.password;
      expect(pw, `${name}: the tf-only password is known`).toBeDefined();
      const out = r.output;
      expect(out.includes(pw!), `${name}: the seed's output holds the tf-only password`).toBe(false);
      expect(lower(out).includes(lower(EMAIL)), `${name}: the seed's output holds the tf-only username`).toBe(false);
      expect(lower(out).includes('tf-only@'), `${name}: the seed's output holds the tf-only username`).toBe(false);
      expect(subs.filter((s) => out.includes(s)), `${name}: the seed's output holds no sub`).toEqual([]);
      expect(out.includes(MOVED_USERNAME), `${name}: the seed's output holds no Naleko username`).toBe(false);
    }
    const { run } = loader();
    const withoutMask = run.output.split('\n').filter((l) => l !== `::add-mask::${LOADER_PASSWORD}`).join('\n');
    expect(withoutMask.includes(LOADER_PASSWORD), 'the loader prints the tf-only password nowhere but its mask line').toBe(false);
    // Child lock ten-06.2.1 (NH-447): the username may appear in exactly one place, its own whole line ::add-mask::<username>,
    // the same rule as the password above. Anywhere else, in any case, it is still a leak.
    const withoutMasks = withoutMask.split('\n').filter((l) => l !== `::add-mask::${EMAIL}`).join('\n');
    expect(lower(withoutMasks).includes(lower(EMAIL)), 'the loader prints the tf-only username nowhere but its mask line').toBe(false);
  });
});
