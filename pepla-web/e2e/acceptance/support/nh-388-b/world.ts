import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO } from '../infra-harness';
import { A, B, EMP, MAIL, SUB, STAFF, TENANTS, pool, settings as ten02Settings, tables as ten02Tables } from '../ten-02/world';
import { httpEvent, jwtAuthorizer } from '../ten-02/lambda-harness';
import { CARD_NAME, card } from '../nh-388/world';

/**
 * NH-388 (MT-02) step B: five Lambdas read the company's name from its company card (spec step B items 1 to 9).
 * Each run is the real handler once, in a fresh Node process (a cold Lambda, so the 60-second cache never carries between
 * runs), against ../nh-388/fake-aws (nh-369's copy, unchanged). Nothing reaches AWS, Postmark or any AI.
 *
 * Every run is given the old COMPANY_NAME setting with a decoy value (SETTING_NAME). Today's code reads it, so the decoy
 * shows up where the card's name should; after the build the setting is gone and the decoy must appear nowhere.
 * The HR people here are NOT test logins (no e2e-robots group) and the addresses are not robot addresses, so the invite
 * email is really composed and handed to the fake Postmark, where the test reads it.
 * Spec: onboarding-cards/specs/NH-388.md. Card notes: ../../cards/nh-388-b.md.
 */
export { A, B, EMP, MAIL, SUB, STAFF, TENANTS, CARD_NAME };
const FAKE_AWS = join(__dirname, '..', 'nh-388', 'fake-aws');
export const SETTING_NAME = 'Decoy Setting Bakery';
export const FILE = {
  createEmployee: join(REPO, 'lambda', 'createEmployee', 'index.mjs'),
  resendInvite: join(REPO, 'lambda', 'resendInvite', 'index.mjs'),
  lookupInvite: join(REPO, 'lambda', 'lookupInvite', 'index.mjs'),
  getMyStart: join(REPO, 'lambda', 'getMyStart', 'index.mjs'),
  recordConsent: join(REPO, 'lambda', 'recordConsent', 'index.mjs'),
  companyReader: join(REPO, 'lambda', 'shared', 'company.mjs'),
} as const;
export type Fn = Exclude<keyof typeof FILE, 'companyReader'>;

type AV = Record<string, any>;
export type Row = Record<string, AV>;
export type Tables = Record<string, Row[]>;
export type Call = { service: string; op?: string; input?: any; level?: string; message?: any; extra?: any; table?: string };
export type Run = { status: number; body: any; raw: string; error?: { name?: string; message: string }; calls: Call[]; logs: string[]; tables: Tables; mail: any[]; all: string };

/** A link's secret part (43 URL-safe characters, the shape lookupInvite accepts) and the hash the invite row keeps. */
export const tokenOf = (k: string) => (`nh388b${k}`.replace(/[^A-Za-z0-9_-]/g, '') + 'x'.repeat(43)).slice(0, 43);
export const hashOf = (t: string) => createHash('sha256').update(t, 'utf8').digest('hex');
const s = (v: string) => ({ S: v });

function invite(k: string, emp: string, tenant: string | null, over: Row = {}): Row {
  return { token_hash: s(hashOf(tokenOf(k))), employee_id: s(emp), created_at: s('2026-12-01T08:00:00.000Z'), expires_at: s('2099-01-01T00:00:00.000Z'), sent_by: s('HR'), ...(tenant ? { tenant_id: s(tenant) } : {}), ...over };
}

/**
 * ten-02's world (A is also the legacy company), with the company cards named CARD_NAME.A / CARD_NAME.B, every employee at
 * stage INVITED (so a resend is allowed), and invite rows with real link hashes: live, expired and used for A and B, and an
 * old live link with no company stamp (the legacy employee's).
 */
export function world(o: { nameA?: string | null; nameB?: string | null } = {}): Tables {
  const t = ten02Tables({ legacyRows: true }) as unknown as Tables;
  t[TENANTS] = [
    ...t[TENANTS]!.filter((r) => r['sk']?.S !== 'PROFILE'),
    card({ id: A, name: o.nameA === undefined ? CARD_NAME.A : o.nameA, founding: true }),
    card({ id: B, name: o.nameB === undefined ? CARD_NAME.B : o.nameB }),
  ];
  t['employees'] = t['employees']!.map((e) => ({ ...e, stage: s('INVITED') }));
  t['employee_invites'] = [
    invite('a1', EMP.a1, A), invite('b1', EMP.b1, B), invite('legacy', EMP.legacy, null),
    invite('a1old', EMP.a1, A, { expires_at: s('2026-01-01T00:00:00.000Z') }), invite('b1old', EMP.b1, B, { expires_at: s('2026-01-01T00:00:00.000Z') }),
    invite('b1used', EMP.b1, B, { used_at: s('2026-12-02T08:00:00.000Z') }),
  ];
  return t;
}

export type Who = 'hrA' | 'hrB' | 'empA' | 'empB' | 'public';
/** Real (not test-login) callers: HR of A and of B, and the employee of each with a sign-in. */
export function authorizer(who: Who): unknown {
  const hr = (sub: string, email: string, staff: string, tenant: string, given: string) =>
    jwtAuthorizer({ sub, email, email_verified: 'true', token_use: 'id', 'cognito:groups': '[hr_staff]', 'custom:staff_id': staff, given_name: given, family_name: 'Hr', tenant_id: tenant });
  if (who === 'hrA') return hr(SUB.hrA, MAIL.hrA, STAFF.hrA, A, 'Thandi');
  if (who === 'hrB') return hr(SUB.hrB, MAIL.hrB, STAFF.hrB, B, 'Bongani');
  if (who === 'empA') return jwtAuthorizer({ sub: SUB.a1, email: MAIL.a1, email_verified: 'true', token_use: 'id', 'cognito:groups': '[employee]', 'custom:employee_id': EMP.a1, tenant_id: A });
  if (who === 'empB') return jwtAuthorizer({ sub: SUB.b1, email: MAIL.b1, email_verified: 'true', token_use: 'id', 'cognito:groups': '[employee]', 'custom:employee_id': EMP.b1, tenant_id: B });
  return undefined;
}

/** The pool without the test-login group, so the invite email is really composed. Same people as ten-02's. */
function realPool() {
  const p = structuredClone(pool());
  for (const u of p.users) u.groups = u.groups.filter((g: string) => g !== 'e2e-robots');
  // The employees have not set a password yet (FORCE_CHANGE_PASSWORD), so a resend may go ahead (ONB-04.2).
  for (const u of p.users) if (u.groups.includes('employee')) u.status = 'FORCE_CHANGE_PASSWORD';
  return p;
}

export function settings(extra: Record<string, string> = {}): Record<string, string> {
  return { ...ten02Settings({ legacy: true }), COMPANY_NAME: SETTING_NAME, INVITE_TEST_LINK: 'false', ...extra };
}

export type Ask = { who?: Who; path?: Record<string, string>; body?: unknown; headers?: Record<string, string>; query?: Record<string, string>; method?: string };
export type Opts = { tables?: Tables; fail?: unknown; env?: Record<string, string>; unset?: string[] };

export function run(fn: Fn, a: Ask = {}, o: Opts = {}): Run {
  const event = httpEvent({ authorizer: authorizer(a.who ?? 'hrA'), path: a.path, body: a.body, headers: a.headers, query: a.query });
  if (a.method) event.requestContext.http.method = a.method;
  return runFile(FILE[fn], event, o);
}

export function runFile(file: string, event: unknown, o: Opts = {}): Run {
  const tables = o.tables ?? world();
  const dir = mkdtempSync(join(tmpdir(), 'nh-388-b-'));
  const worldFile = join(dir, 'world.json');
  const eventFile = join(dir, 'event.json');
  writeFileSync(worldFile, JSON.stringify({ tables, secrets: {}, cognito: realPool(), ...(o.fail ? { fail: o.fail } : {}) }));
  writeFileSync(eventFile, JSON.stringify(event));
  const env: Record<string, string> = { ...settings(o.env) };
  for (const k of o.unset ?? []) delete env[k];
  const r = spawnSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'run.mjs'), file, eventFile], {
    cwd: dir, encoding: 'utf8', timeout: 60_000, maxBuffer: 64 * 1024 * 1024,
    env: { PATH: process.env['PATH'] ?? '', TEN03_WORLD: worldFile, AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh388b-fake', AWS_SECRET_ACCESS_KEY: 'nh388b-fake', POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', ...env },
  });
  const all = `${r.stdout ?? ''}\n${r.stderr ?? ''}`;
  const line = (r.stdout ?? '').split('\n').find((l) => l.startsWith('@@TEN03@@'));
  if (!line) return { status: NaN, body: null, raw: '', error: { name: 'NoResult', message: all.slice(-3000) }, calls: [], logs: [], tables, mail: [], all };
  const out = JSON.parse(line.slice('@@TEN03@@'.length));
  const response = out.response;
  const raw = typeof response?.body === 'string' ? response.body : JSON.stringify(response?.body ?? null);
  let body: unknown = raw;
  try { body = JSON.parse(raw); } catch { /* not JSON */ }
  const calls = (out.calls ?? []) as Call[];
  const logs = calls.filter((c) => c.service === 'log').map((c) => `${c.level} ${typeof c.message === 'string' ? c.message : JSON.stringify(c.message)} ${c.extra ? JSON.stringify(c.extra) : ''}`);
  const mail = calls.filter((c) => c.service === 'postmark').map((c) => c.message);
  return { status: Number(response?.statusCode), body, raw, error: out.error, calls, logs, tables: out.tables ?? tables, mail, all: [raw, ...logs, JSON.stringify(mail)].join('\n') };
}

/** Runs one exported function of lambda/shared/company.mjs (companyName) in a fresh process, as the Lambdas would. */
export function reader(tenantId: unknown, o: Opts = {}): Run & { name: unknown; threw?: string } {
  const dir = mkdtempSync(join(tmpdir(), 'nh-388-b-reader-'));
  const handler = join(dir, 'reader.mjs');
  writeFileSync(handler, `export const handler = async (e) => {\n  const m = await import(${JSON.stringify('file://' + FILE.companyReader)});\n  try { return { statusCode: 200, body: JSON.stringify({ name: await m.companyName(e.id) }) }; }\n  catch (err) { return { statusCode: 599, body: JSON.stringify({ threw: String(err?.name ?? err) }) }; }\n};\n`);
  const r = runFile(handler, { id: tenantId }, o);
  return { ...r, name: r.body?.name, threw: r.body?.threw ?? r.error?.message };
}

/** The new employee createEmployee is asked to register (no ID or phone numbers that look real). */
export const NEW_PERSON = (over: Record<string, unknown> = {}) => ({
  first_name: 'Naledi', last_name: 'Dube', email: 'naledi.dube@new-hire.example', phone: '000 000 0000', department: 'Operations',
  job_title: 'Driver', hr_staff_id: STAFF.hrA, planned_start_date: '2099-02-01', ...over,
});

/** Every log line and every message the run handed to Postmark, as one text, for looking for a name. */
export const everything = (r: Run) => [r.raw, ...r.logs, JSON.stringify(r.mail), JSON.stringify(r.calls.filter((c) => c.service !== 'dynamodb'))].join('\n');
/** Rows of a table after the run, as plain values. */
export const rowsOf = (r: Run, table: string) => (r.tables[table] ?? []).map((row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v?.S ?? v?.N ?? v?.BOOL ?? v])));
/** The GetItem calls the run made on the company list. */
export const cardReads = (r: Run) => r.calls.filter((c) => c.service === 'dynamodb' && /GetItem/.test(c.op ?? '') && JSON.stringify(c.input ?? {}).includes(TENANTS));
