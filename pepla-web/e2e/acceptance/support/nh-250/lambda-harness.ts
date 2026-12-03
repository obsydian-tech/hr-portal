import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * NH-250: copied from ../nh-252/lambda-harness.ts (temp folder names changed; code added only): runScript can change a row just before
 * the first update of its table (`flipOnUpdate`, as runHandler can), and runProbe runs ./probe.mjs (the reader's thrown error, field by field).
 *
 * NH-252: copied from ../nh-249/lambda-harness.ts (only the temp folder names changed).
 *
 * NH-249: copied from ../rec-12/lambda-harness.ts (code added only): a run may cancel a transaction with a given reason (`cancel`) and
 * serve the active index from rows of an earlier moment (`indexSnapshot`), see fake-aws/client-dynamodb.mjs.
 *
 * REC-12: copied from ../mod-01/lambda-harness.ts (code added only): the settings helper's path, a world that can fail the nth call.
 *
 * MOD-01: copied from ../ten-03/lambda-harness.ts (code added only): runHelper takes the module, the world and
 * the settings; runScript gives the script a fake STS (world.sts) and a fake `aws` command on its PATH, and may run
 * a copy of the script from another folder.
 *
 * TEN-03: copied from ../ten-01/lambda-harness.ts. The world also holds a Cognito pool (world.cognito.users, each
 * { username, sub, attributes, groups }), and the harness adds callers of company A and B, and the agent of A.
 *
 * TEN-01: runs the real code, each call in its own fresh Node process (a cold Lambda), against a fake AWS
 * (./fake-aws, copied from BE-17's at 7f1442c with code added only): DynamoDB over rows given as DynamoDB
 * stores them (the company list is `naleko-people-dev-tenants`, keyed pk + sk), Secrets Manager answering
 * the agent key from the world, Powertools and every console line recorded as a log line. Bedrock and any
 * other AI client fail the import or the call; outbound HTTP is recorded and refused. Nothing reaches AWS.
 */

export const REPO = join(__dirname, '..', '..', '..', '..', '..');
export const LAMBDA = join(REPO, 'lambda');
const FAKE_AWS = join(__dirname, 'fake-aws');

export const PRE_TOKEN = join(LAMBDA, 'tenantPreToken', 'index.mjs');
export const AGENT_AUTHORIZER = join(LAMBDA, 'agentAuthorizer', 'index.mjs');
export const TENANT_HELPER = join(LAMBDA, 'shared', 'tenant.mjs');
/** MOD-01: the module helper (rule 3). */
export const MODULES_HELPER = join(LAMBDA, 'shared', 'modules.mjs');
/** REC-12: the settings helper (rule 2 and 3) and the stage codes (rule 1). */
export const SETTINGS_HELPER = join(LAMBDA, 'shared', 'recruitment-settings.mjs');
export const STAGES_FILE = join(LAMBDA, 'shared', 'recruitment-stages.mjs');
export const PACK_SEED = join(REPO, 'scripts', 'tenancy', 'module-seeds', 'recruitment.mjs');
export const TENANTS_TABLE = 'naleko-people-dev-tenants';

/** A row as DynamoDB stores it: attribute name -> AttributeValue. */
export type Row = Record<string, Record<string, unknown>>;
export type Tables = Record<string, Row[]>;

export type Call =
  | { service: 'dynamodb'; op: string; table?: string; input: any }
  | { service: 'log'; level: string; message: string; extra?: unknown }
  | { service: string; op: string };

export type Run = { response: any; error?: { name: string; message: string; stack: string }; calls: Call[]; tables: Tables };

/** What a stored-row test gives: plain values. */
export function row(values: Record<string, string | number | boolean | undefined | null>): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(values)) {
    if (v === undefined) continue;
    out[k] = v === null ? { NULL: true } : typeof v === 'number' ? { N: String(v) } : typeof v === 'boolean' ? { BOOL: v } : { S: v };
  }
  return out;
}

/** Makes every matching fake call throw (after it is recorded). */
export type Failure = { service: 'dynamodb'; ops?: string[]; message: string; name?: string; /** REC-12: fail only the nth matching call. */ nth?: number };
/** NH-249: cancel the nth transaction (every one when nth is not given) with this reason on its first item; `message` replaces DynamoDB's words. */
export type Cancel = { reason: string; nth?: number; message?: string };
/** NH-249: a query on `index` of `table` reads these rows (an earlier moment) instead of the table's own. */
export type IndexSnapshot = { index: string; table: string; rows: Row[] };

/**
 * TEN-03: the global secondary indexes Terraform declares (any table), name -> key attributes, so a handler that
 * Queries an index its own Terraform adds still runs. A name Terraform does not declare is refused by the fake.
 */
function terraformIndexes(): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const dir of [join(REPO, 'infra'), join(REPO, 'talent-flow-infra')]) {
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.tf'))) {
      const text = readFileSync(join(dir, f), 'utf8');
      for (const m of text.matchAll(/global_secondary_index\s*\{([^}]*)\}/g)) {
        const name = /name\s*=\s*"([^"]+)"/.exec(m[1]!)?.[1];
        const hash = /hash_key\s*=\s*"([^"]+)"/.exec(m[1]!)?.[1];
        const range = /range_key\s*=\s*"([^"]+)"/.exec(m[1]!)?.[1];
        if (name && hash) out[name] = range ? [hash, range] : [hash];
      }
    }
  }
  return out;
}
const INDEXES = terraformIndexes();

function node(args: string[], world: unknown, files: Record<string, unknown>, env: Record<string, string | undefined>) {
  const dir = mkdtempSync(join(tmpdir(), 'nh-250-'));
  const worldFile = join(dir, 'world.json');
  writeFileSync(worldFile, JSON.stringify(world));
  const paths: string[] = [];
  for (const [name, value] of Object.entries(files)) {
    const p = join(dir, name);
    writeFileSync(p, JSON.stringify(value));
    paths.push(p);
  }
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) if (v !== undefined) clean[k] = v;
  const out = execFileSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), ...args, ...paths], {
    cwd: dir,
    encoding: 'utf8',
    timeout: 30_000,
    maxBuffer: 32 * 1024 * 1024,
    env: {
      PATH: process.env['PATH'] ?? '',
      TEN03_WORLD: worldFile,
      AWS_REGION: 'af-south-1',
      AWS_ACCESS_KEY_ID: 'ten02-fake',
      AWS_SECRET_ACCESS_KEY: 'ten02-fake',
      POWERTOOLS_DEV: 'false',
      POWERTOOLS_TRACE_ENABLED: 'false',
      ...clean,
    },
  });
  const line = out.split('\n').find((l) => l.startsWith('@@TEN03@@'));
  if (!line) throw new Error(`the run printed no result:\n${out.slice(-2000)}`);
  return JSON.parse(line.slice('@@TEN03@@'.length));
}

/** Calls `handler` once with `event` in a fresh process. Only the settings given in `env` are set. */
export function runHandler(
  handler: string,
  event: unknown,
  opts: { tables?: Tables; secrets?: Record<string, Record<string, string>>; env?: Record<string, string | undefined>; fail?: Failure; cognito?: { users: PoolUser[] }; flipOnUpdate?: { table: string; set: Row }; cancel?: Cancel; indexSnapshot?: IndexSnapshot } = {},
): Run & { cognito?: { users: PoolUser[] } } {
  const world = { indexes: INDEXES, tables: structuredClone(opts.tables ?? {}), secrets: opts.secrets ?? {}, pageSize: 4, cognito: structuredClone(opts.cognito ?? { users: [] }), ...(opts.fail ? { fail: opts.fail } : {}), ...(opts.flipOnUpdate ? { flipOnUpdate: structuredClone(opts.flipOnUpdate) } : {}), ...(opts.cancel ? { cancel: structuredClone(opts.cancel) } : {}), ...(opts.indexSnapshot ? { indexSnapshot: structuredClone(opts.indexSnapshot) } : {}) };
  const r = node([join(FAKE_AWS, 'run.mjs'), handler], world, { 'event.json': event }, opts.env ?? {});
  return { response: r.response, error: r.error, calls: r.calls, tables: r.tables, cognito: r.cognito };
}

/** TEN-03: whether each condition expression holds for its row, read as the fake DynamoDB reads it. */
export function conditionsHold(cases: { expr: string; names?: Record<string, string>; values?: Record<string, unknown>; row: Row }[]): (boolean | string)[] {
  const dir = mkdtempSync(join(tmpdir(), 'ten-03-cond-'));
  const file = join(dir, 'cases.json');
  writeFileSync(file, JSON.stringify(cases));
  const out = execFileSync(process.execPath, ['--no-warnings', join(FAKE_AWS, 'condition-run.mjs'), file], { encoding: 'utf8', timeout: 30_000 });
  return JSON.parse(/@@TEN03@@(.*)$/m.exec(out)![1]!);
}

/** TEN-03: a user in the fake pool. */
export type PoolUser = { username: string; sub: string; enabled?: boolean; status?: string; attributes: Record<string, string>; groups: string[] };

export type Step = { fn: string; args?: unknown[] } | { get: string };
export type StepResult = { ok: boolean; value?: any; undefined?: boolean; type?: string; error?: { name: string; ctor: string; message: string } };
export type HelperRun = { results: StepResult[]; exports: string[]; calls: Call[]; importError?: { name: string; message: string }; /** REC-12: the tables after the steps. */ tables: Tables };

/** Imports lambda/shared/tenant.mjs in a fresh process with exactly these settings, and runs the steps in order. */
export function runHelper(steps: Step[], env: Record<string, string | undefined> = {}): HelperRun {
  return node([join(FAKE_AWS, 'helper-run.mjs'), TENANT_HELPER], { tables: {} }, { 'steps.json': steps }, env);
}

/** MOD-01: a step may also move the clock: { clock: ms }. */
export type ModStep = Step | { clock: number };
/**
 * MOD-01: imports `module` (lambda/shared/modules.mjs unless another is named) in a fresh process against the given
 * world and settings, and runs the steps in order in that one process (so a cache inside the module lives across steps).
 * Each step's calls follow a { service: 'step', n } marker.
 */
export function runModule(steps: ModStep[], opts: { tables?: Tables; env?: Record<string, string | undefined>; fail?: Failure; module?: string } = {}): HelperRun {
  const world = { indexes: INDEXES, tables: structuredClone(opts.tables ?? {}), secrets: {}, pageSize: 4, cognito: { users: [] }, ...(opts.fail ? { fail: opts.fail } : {}) };
  return node([join(FAKE_AWS, 'helper-run.mjs'), opts.module ?? SETTINGS_HELPER], world, { 'steps.json': steps }, opts.env ?? {});
}
/** MOD-01: the calls step n made (log lines included), from a runModule result. */
export function callsOfStep(calls: Call[], n: number): Call[] {
  const out: Call[] = [];
  let inStep = false;
  for (const c of calls as any[]) {
    if (c.service === 'step') { inStep = c.n === n; continue; }
    if (inStep) out.push(c);
  }
  return out;
}

/** Every call to an outside service; log lines left out. */
export function awsCalls(calls: Call[]): string[] {
  return calls.filter((c) => c.service !== 'log').map((c) => `${c.service} ${'op' in c ? c.op : ''}${'table' in c && c.table ? ' ' + c.table : ''}`);
}
export function logLines(calls: Call[]): string[] {
  return calls
    .filter((c): c is Extract<Call, { service: 'log' }> => c.service === 'log')
    .map((c) => `${c.message}${c.extra === undefined ? '' : ' ' + JSON.stringify(c.extra)}`);
}

// ---------------------------------------------------------------- events

/** A Cognito pre token generation event, version 2 (ID and access token), as Cognito hands it over. */
export function preTokenEvent(opts: {
  sub: string;
  email: string;
  groups: string[];
  trigger?: string;
  extraAttributes?: Record<string, string>;
  clientMetadata?: Record<string, string>;
}): any {
  return {
    version: '2',
    triggerSource: opts.trigger ?? 'TokenGeneration_Authentication',
    region: 'af-south-1',
    userPoolId: 'af-south-1_Ten03Fake',
    userName: opts.sub,
    callerContext: { awsSdkVersion: 'aws-sdk-unknown-unknown', clientId: 'ten01fakeclientid' },
    request: {
      userAttributes: {
        sub: opts.sub,
        email: opts.email,
        email_verified: 'true',
        'cognito:user_status': 'CONFIRMED',
        'custom:staff_id': 'E2EHR01',
        ...(opts.extraAttributes ?? {}),
      },
      groupConfiguration: { groupsToOverride: [...opts.groups], iamRolesToOverride: [], preferredRole: null },
      scopes: ['aws.cognito.signin.user.admin', 'openid', 'email'],
      ...(opts.clientMetadata ? { clientMetadata: opts.clientMetadata } : {}),
    },
    response: { claimsAndScopeOverrideDetails: null },
  };
}

/** An HTTP API (payload 2.0) event, with an authorizer as API Gateway hands it over. */
export function httpEvent(opts: {
  authorizer?: unknown;
  query?: Record<string, string>;
  path?: Record<string, string>;
  headers?: Record<string, string>;
  cookies?: string[];
  body?: unknown;
}): any {
  const query = opts.query ?? {};
  return {
    version: '2.0',
    routeKey: 'GET /v1/employees',
    rawPath: '/v1/employees',
    rawQueryString: new URLSearchParams(query).toString(),
    headers: { 'content-type': 'application/json', ...(opts.headers ?? {}) },
    ...(opts.cookies ? { cookies: opts.cookies } : {}),
    ...(Object.keys(query).length ? { queryStringParameters: query } : {}),
    ...(opts.path ? { pathParameters: opts.path } : {}),
    requestContext: {
      http: { method: 'GET', path: '/v1/employees', protocol: 'HTTP/1.1', sourceIp: '198.51.100.17', userAgent: 'ten-01-acceptance' },
      routeKey: 'GET /v1/employees',
      stage: '$default',
      ...(opts.authorizer === undefined ? {} : { authorizer: opts.authorizer }),
    },
    ...(opts.body === undefined ? {} : { body: typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body) }),
    isBase64Encoded: false,
  };
}

/** The JWT authorizer's claims for a signed-in person (ID token), as API Gateway passes them. */
export function jwtAuthorizer(claims: Record<string, unknown>): unknown {
  return {
    jwt: {
      claims: {
        sub: 'b1f0c2d4-1111-4a5b-9c3d-ten01person',
        email: 'jane.smith@mokoena-logistics.co.za',
        token_use: 'id',
        'cognito:groups': '[hr_staff]',
        iss: 'https://cognito-idp.af-south-1.amazonaws.com/af-south-1_Ten03Fake',
        ...claims,
      },
      scopes: null,
    },
  };
}

/** TEN-03: runs a Node script (scripts/tenancy/move-default.mjs) once against the fake AWS. Exit code, output, calls and the world after. */
/** MOD-01: who STS says runs the script (dev, or the prod account for --env prod runs). */
export type Sts = { Account: string; Arn: string; UserId?: string };
export function runScript(script: string, args: string[], world: { tables: Tables; fail?: Failure; sts?: Sts; flipOnUpdate?: { table: string; set: Row } }) {
  const dir = mkdtempSync(join(tmpdir(), 'nh-250-script-'));
  const worldFile = join(dir, 'world.json');
  writeFileSync(worldFile, JSON.stringify({ indexes: INDEXES, tables: structuredClone(world.tables), secrets: {}, pageSize: 3, cognito: { users: [] }, ...(world.fail ? { fail: world.fail } : {}), ...(world.sts ? { sts: world.sts } : {}), ...(world.flipOnUpdate ? { flipOnUpdate: structuredClone(world.flipOnUpdate) } : {}) }));
  let code = 0;
  let stdout = '';
  let stderr = '';
  try {
    stdout = execFileSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'script-run.mjs'), script, ...args], {
      cwd: dir, encoding: 'utf8', timeout: 60_000, maxBuffer: 32 * 1024 * 1024,
      env: { PATH: `${join(FAKE_AWS, 'bin')}:${process.env['PATH'] ?? ''}`, TEN03_WORLD: worldFile, TEN03_WORLD_OUT: join(dir, 'after.json'), AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'rec12-fake', AWS_SECRET_ACCESS_KEY: 'rec12-fake' },
    });
  } catch (e: any) {
    code = e.status ?? 1;
    stdout = String(e.stdout ?? '');
    stderr = String(e.stderr ?? '');
  }
  const after = existsSync(join(dir, 'after.json')) ? JSON.parse(readFileSync(join(dir, 'after.json'), 'utf8')) : { tables: world.tables, calls: [] };
  const calls = (after.calls ?? []) as any[];
  const writes = calls.filter((c) => c.service === 'dynamodb' && /PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems/.test(c.op));
  return { code, stdout, stderr, tables: after.tables as Tables, calls, writes };
}

/** REC-12: runs the Recruitment seed (the Standard pack) for one company, the way set-modules.mjs calls it, against the fake AWS. */
export const PACK_RUNNER = join(__dirname, 'pack-run.mjs');
export function runPack(tenantId: string, env: 'dev' | 'prod', world: { tables: Tables; fail?: Failure; seed?: string }) {
  return runScript(PACK_RUNNER, [world.seed ?? PACK_SEED, tenantId, env], { tables: world.tables, ...(world.fail ? { fail: world.fail } : {}) });
}

/**
 * NH-250: runs ./probe.mjs in a fresh process against the world: it imports lambda/shared/recruitment-settings.mjs and runs each step
 * (`fn` getRecruitmentSettings or settingsForRead, with `args`; `cache: true` passes one per-run cache object shared by every step that
 * asks for it). A step answers { ok, value } or { ok: false, error: { name, ctor, message, type, version, own: every own field, stack } }.
 * Each step's calls follow a { service: 'step', n } marker, as in runModule.
 */
export const PROBE = join(__dirname, 'probe.mjs');
export type ProbeStep = { fn: 'getRecruitmentSettings' | 'settingsForRead' | 'lockedVersions'; args: unknown[]; cache?: boolean };
export type ProbeResult = { ok: boolean; value?: any; error?: { name: string; ctor: string; message: string; type?: unknown; version?: unknown; own: Record<string, unknown>; stack: string; isError: boolean; exported: boolean } };
export function runProbe(steps: ProbeStep[], opts: { tables: Tables; env?: Record<string, string | undefined>; fail?: Failure }): { results: ProbeResult[]; exports: string[]; calls: Call[]; tables: Tables; importError?: { name: string; message: string } } {
  const world = { indexes: INDEXES, tables: structuredClone(opts.tables), secrets: {}, pageSize: 4, cognito: { users: [] }, ...(opts.fail ? { fail: opts.fail } : {}) };
  return node([PROBE, SETTINGS_HELPER], world, { 'steps.json': steps }, opts.env ?? {});
}
