import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO, A, B, TABLE, TABLE_PROD, TENANTS, TENANTS_PROD, DEV_ACCOUNT, PROD_ACCOUNT, SECRET, SUB, E, NOW_OLD, av, employee, member, profile, signInEvent, thandiWorld, tables, postAuth, unmarshall, linkModule, type Call, type Row, type Run, type Tables } from '../nh-368/world';

/**
 * NH-449 (ER-16 follow-up) step A: the sign-in trigger's reason lines and the read-only report script (scripts/people/explain-unlinked.mjs),
 * as the tests use them. The trigger is run by ../nh-368/world (its fake AWS). The report script runs here, once per call, in a fresh Node
 * process against ./fake-aws (nh-368's copy plus one thing: by_company answers only the attributes infra/core-people.tf projects into it,
 * and user_sub is not one of them). Nothing reaches AWS, Cognito, Postmark or any AI. Every person, address and number here is invented.
 */
export { REPO, A, B, TABLE, TABLE_PROD, TENANTS, TENANTS_PROD, DEV_ACCOUNT, PROD_ACCOUNT, SECRET, SUB, E, NOW_OLD, av, employee, member, profile, signInEvent, thandiWorld, tables, postAuth, unmarshall };
export type { Call, Row, Run, Tables };
export { linkModule };
export const LINK_FILE = join(REPO, 'lambda', 'shared', 'people-link.mjs');
export const SCRIPT_FILE = join(REPO, 'scripts', 'people', 'explain-unlinked.mjs');
const FAKE_AWS = join(__dirname, 'fake-aws');
const WRITE = /^(PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems)$/;

export type Sts = { Account: string; Arn: string };
export const sts = (Account: string): Sts => ({ Account, Arn: `arn:aws:sts::${Account}:assumed-role/nh449/nh449` });
export type Out = { code: number; stdout: string; stderr: string; tables: Tables; calls: Call[]; dynamo: Call[]; writes: Call[]; all: string };

/** Runs the report script once (or the copy at `script`, for the "one list" check). */
export function runExplain(args: string[], world: { tables: Tables; sts?: Sts; stsFails?: boolean; queryPageSize?: number }, env: Record<string, string> = {}, script: string = SCRIPT_FILE): Out {
  const dir = mkdtempSync(join(tmpdir(), 'nh-449-script-'));
  const worldFile = join(dir, 'world.json');
  writeFileSync(worldFile, JSON.stringify({ indexes: { by_signin: ['user_sub', 'tenant_id'] }, secrets: {}, cognito: { users: [] }, ...structuredClone(world) }));
  let code = 0; let stdout = ''; let stderr = '';
  try {
    stdout = execFileSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'script-run.mjs'), script, ...args], {
      cwd: dir, encoding: 'utf8', timeout: 120_000, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
      env: { PATH: `${join(FAKE_AWS, 'bin')}:${process.env['PATH'] ?? ''}`, TEN03_WORLD: worldFile, TEN03_WORLD_OUT: join(dir, 'after.json'), AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh449-fake', AWS_SECRET_ACCESS_KEY: 'nh449-fake', ...env },
    });
  } catch (e: any) { code = e.status ?? 1; stdout = String(e.stdout ?? ''); stderr = String(e.stderr ?? ''); }
  const after = existsSync(join(dir, 'after.json')) ? JSON.parse(readFileSync(join(dir, 'after.json'), 'utf8')) : { tables: world.tables, calls: [] };
  const calls = (after.calls ?? []) as Call[];
  const logs = calls.filter((c) => c.service === 'log').map((c) => JSON.stringify(c));
  const dynamo = calls.filter((c) => c.service === 'dynamodb');
  return { code, stdout, stderr, tables: after.tables as Tables, calls, dynamo, writes: dynamo.filter((c) => WRITE.test(c.op ?? '')), all: [stdout, stderr, ...logs].join('\n') };
}

/** A copy of the repository files the script needs (lambda/shared and the script), so a test can change people-link.mjs without touching the repository. */
export function copyOfScript(edit: (linkSource: string) => string): string {
  const dir = mkdtempSync(join(tmpdir(), 'nh-449-copy-'));
  mkdirSync(join(dir, 'scripts', 'people'), { recursive: true });
  cpSync(join(REPO, 'lambda', 'shared'), join(dir, 'lambda', 'shared'), { recursive: true });
  writeFileSync(join(dir, 'lambda', 'shared', 'people-link.mjs'), edit(readFileSync(LINK_FILE, 'utf8')));
  writeFileSync(join(dir, 'scripts', 'people', 'explain-unlinked.mjs'), readFileSync(SCRIPT_FILE, 'utf8'));
  return join(dir, 'scripts', 'people', 'explain-unlinked.mjs');
}

/** Lines "company <n> <label>: <number>" -> { n: { label: number } }. Any other line is returned in `other`. */
export function reportOf(out: string): { companies: Record<number, Record<string, number>>; other: string[] } {
  const companies: Record<number, Record<string, number>> = {};
  const other: string[] = [];
  for (const line of out.split('\n').map((l) => l.trim()).filter(Boolean)) {
    const x = /^company (\d+) ([a-z_]+): (\d+)$/.exec(line);
    if (x) (companies[Number(x[1])] ??= {})[x[2]!] = Number(x[3]); else other.push(line);
  }
  return { companies, other };
}

// ---------------------------------------------------------------- a world to explain

const id = (n: string) => `0190f0e0-4490-4000-8000-${n.padStart(12, '0')}`;
export const P = {
  tied: id('01'), noEmail: id('02'), left: id('03'), withdrawn: id('04'), shareA: id('05'), shareB: id('06'), twoRows: id('07'), noRow: id('08'), noEmpId: id('09'),
  taken: id('0a'), holder: id('0b'), clear: id('0c'), leftTied: id('0d'), legacy: id('0e'), bLegacy: id('b4'), bTied: id('b1'), bNoRow: id('b2'), bClear: id('b3'),
};
const mail = (n: string) => `person.${n}@planted-explain.example`;
export const MAIL = mail;
/** The setting the report reads for rows with no company (the same one the link script reads): company A is the founding company. */
export const FOUNDING = { LEGACY_TENANT_ID: A };
export const SUBS = { tied: '0a1b2c3d-4490-4c4c-8d8d-000000000001', holder: '0a1b2c3d-4490-4c4c-8d8d-000000000002', taken: '0a1b2c3d-4490-4c4c-8d8d-000000000002', bTied: '0a1b2c3d-4490-4c4c-8d8d-000000000003', leftTied: '0a1b2c3d-4490-4c4c-8d8d-000000000004' };
const person = (t: string, pid: string, m: string | null, over: Record<string, unknown> = {}) => profile(t, pid, { work_email: m === null ? undefined : mail(m), first_name: SECRET.first, last_name: `${SECRET.last}${pid.slice(-2)}`, list_key: `NEW#${pid}`, ...over } as any);

/**
 * Company A holds fourteen people (one has an old row with no company), each with ONE cause (so the answer does not depend on which cause is looked at first); company B holds
 * three more and shares addresses with A on purpose. Expected, company 1: people 13, with_work_email 12, tied 3, no_work_email 1, status 2,
 * two_people_one_address 2, two_rows 1, no_employee_row 1, no_employee_id 1, signin_taken 1, and one person with nothing in the way.
 */
export function explainWorld(): { tables: Tables; sts: Sts } {
  const people = [
    person(A, P.tied, 'tied', { user_sub: SUBS.tied, status: 'ACTIVE' }),
    person(A, P.noEmail, null),
    person(A, P.left, 'left', { status: 'LEFT' }), person(A, P.withdrawn, 'withdrawn', { status: 'WITHDRAWN' }),
    // the same address in other capitals: still one address (F-2)
    person(A, P.shareA, 'shared'), person(A, P.shareB, 'shared', { work_email: mail('shared').toUpperCase().replace('@PLANTED-EXPLAIN.EXAMPLE', '@Planted-Explain.example') }),
    person(A, P.twoRows, 'tworows'), person(A, P.noRow, 'norow'), person(A, P.noEmpId, 'noempid'),
    person(A, P.taken, 'taken'), person(A, P.holder, 'holder', { user_sub: SUBS.holder, status: 'ACTIVE' }),
    person(A, P.clear, 'clear'),
    // tied, and has since left: still counted as tied (the cause list is for people who are not tied)
    // an old employees row with no company belongs to the founding company (A, by LEGACY_TENANT_ID): this person has it
    person(A, P.legacy, 'legacyrow'),
    person(A, P.leftTied, 'lefttied', { user_sub: SUBS.leftTied, status: 'LEFT' }),
    // company B: the same person ids and addresses as some of A's, never counted for A
    person(B, P.bTied, 'tied', { user_sub: SUBS.bTied, status: 'ACTIVE' }), person(B, P.bNoRow, 'clear'), person(B, P.bClear, 'norow'), person(B, P.bLegacy, 'legacyrow'),
    // other kinds in the same company index: never counted as people
    av({ pk: `TENANT#${A}#PERSON#${P.clear}`, sk: 'SECURE', tenant_id: A, kind: 'SECURE', person_id: P.clear, list_key: `NEW#${P.clear}`, id_number: { ct: SECRET.idCt, last4: SECRET.last4 } }),
  ];
  const rows = [
    employee(P.tied, { email: mail('tied'), user_sub: SUBS.tied }), employee(P.left, { email: mail('left') }), employee(P.withdrawn, { email: mail('withdrawn') }),
    employee(id('71'), { email: mail('tworows') }), employee(id('72'), { email: mail('tworows') }),
    employee(undefined as any, { email: mail('noempid').toUpperCase().replace('@PLANTED-EXPLAIN.EXAMPLE', '@planted-explain.example'), employee_id: undefined }), // capitals: the address is compared without case
    employee(P.taken, { email: mail('taken'), user_sub: SUBS.taken }), employee(P.holder, { email: mail('holder'), user_sub: SUBS.holder }),
    // its row names a sign-in that only company B holds: in company A nothing holds it, so nothing is in the way
    employee(P.clear, { email: mail('clear'), user_sub: SUBS.bTied }),
    // company B's rows: the address of A's no-row person, a second row of A's two-rows address (it must not make a third)
    employee(id('74'), { email: mail('legacyrow'), tenant_id: undefined }), // no company: the founding company's, never B's
    employee(P.bNoRow, { email: mail('norow'), tenant_id: B }), employee(id('73'), { email: mail('tworows'), tenant_id: B }),
  ];
  return { tables: tables({ employees: rows, tenants: [av({ pk: `TENANT#${A}`, sk: 'PROFILE', tenant_id: A }), av({ pk: `TENANT#${B}`, sk: 'PROFILE', tenant_id: B }), member(SUB.thandi, A)], core: people }), sts: sts(DEV_ACCOUNT) };
}
export const EXPECTED_A = { people: 14, with_work_email: 13, tied: 3, no_work_email: 1, status: 2, two_people_one_address: 2, two_rows: 1, no_employee_row: 1, no_employee_id: 1, signin_taken: 1 };
export const EXPECTED_B = { people: 4, with_work_email: 4, tied: 1, no_work_email: 0, status: 0, two_people_one_address: 0, two_rows: 0, no_employee_row: 2, no_employee_id: 0, signin_taken: 0 };
