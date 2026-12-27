import { isNh458Call } from './support/nh-458/older'; // child lock nh-458.1
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { blocks, stripComments, tfFiles } from './support/infra-harness';
import {
  A, B, CORE, ENV, F, HELPER, LAMBDA, P, PAUSED_ANSWER, PROD_TENANTS, REPO, SCRIPT, TENANTS, answer, awsCalls, card, emptyTables, helper, httpEvent, logLines,
  member, named, row, run, script, type Caller, type Run, type ScriptRun, type Tables,
} from './support/nh-395/world';
import { ADMIN, EMP, HR, MAIL, SUB, WRITES, handlerOf } from './support/nh-395/cases';
import { apiRoutes, source } from './support/nh-395/routes';
import { devEnv } from './support/ten-02/dev';
import { B as SEED_B, C as SEED_C, TENANTS as SEED_TENANTS, cardOf as seedCardOf, clone, employeesOf, memberRows, moduleSet, runSeed, subOf, tenantOfRow } from './support/nh-389/world';
import { authorizer as a369, call as call369, crowd } from './support/nh-369/world';
import { authorizer as a370, call as call370, whole as whole370 } from './support/nh-370/world';
import { ME as ME372, authorizer as a372, call as call372, whole as whole372 } from './support/nh-372/world';
import { ME as ME373, authorizer as a373, call as call373, person as person373, request as request373, reqId } from './support/nh-373/world';
import { claims as claims391, read as read391 } from './support/nh-391/world';
import { STRONG, after as after390, lookup, made, redeem, tokenOf, world as world390 } from './support/nh-390/world';
import { C as C07, K as K07, bodyOf as body07, linkVote, makeLink, readLink, world as world07, askPublic } from './support/rec-07/world';
import { accepted, deliver, guardRows, hiredEvent, postmarkOf, TENANTS as TENANTS16 } from './support/rec-16/world';
import { P as P21, A as A21, at as at21, company as company21, person as person21, world as world21 } from './support/onb-21/world';
import { claims as claims21, runReminders } from './support/onb-21/runner';
import { C as C01, runEvent as runEvent01, tables as tables01, TENANTS as TENANTS01 } from './support/mod-01/world';

/**
 * NH-395 (MT-09) step A, lock nh-395: pause and lift a company, on the server. Spec: onboarding-cards/specs/NH-395.md step A,
 * AC-A1 to AC-A13 (spec check passed after round 2). Contract the tests pin beyond the spec's words: cards/nh-395.md.
 *
 * Every criterion but AC-A13 runs the real code (a handler, lambda/shared/paused.mjs, the guided script) once per call in a fresh Node
 * process against a fake AWS (support/nh-395/world.ts, and the older harnesses named in the imports), or reads Terraform and code.
 * Nothing reaches AWS, Postmark or any AI. They run once, at 1280, before merge. AC-A13 is the one dev test (the real triggers, card
 * and permissions), once per dev run at desktop. All people, companies and ids are invented.
 */
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs handlers or reads files.');
const T = (n = 3) => test.setTimeout(n * 60_000);
const say = (r: Run): string => { const a = answer(r); return `${a.status} ${JSON.stringify(a.body).slice(0, 300)}${r.error ? ` threw ${r.error.name}: ${r.error.message.slice(0, 400)}` : ''}`; };
const WRITE_OP = /^(PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems|PutObject|DeleteObject|CopyObject)$/;
const writesOf = (calls: { service: string; op?: string }[]) => calls.filter((c) => WRITE_OP.test(c.op ?? ''));
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const tablesJson = (t: Tables | undefined) => JSON.stringify(t ?? {});
const plainOf = (r: Record<string, any> | undefined): Record<string, any> => Object.fromEntries(Object.entries(r ?? {}).map(([k, v]) => [k, v?.S ?? v?.N ?? v?.BOOL ?? v?.SS ?? v?.L ?? v?.M ?? v]));
const rowsIn = (t: Tables, table: string) => (t[table] ?? []).map(plainOf);
const cardIn = (t: Tables, id: string, table = TENANTS) => rowsIn(t, table).find((r) => r['pk'] === `TENANT#${id}` && r['sk'] === 'PROFILE');
const historyIn = (t: Tables, id: string, table = TENANTS) => rowsIn(t, table).filter((r) => r['pk'] === `TENANT#${id}` && String(r['sk']).startsWith('HISTORY#'));
/** A copy of `t` where company `id`'s card has `status`. */
function withStatus(t: Tables, table: string, id: string, status: string): Tables {
  const out = structuredClone(t);
  out[table] = (out[table] ?? []).map((r: any) => (r?.pk?.S === `TENANT#${id}` && r?.sk?.S === 'PROFILE' ? { ...r, status: { S: status } } : r));
  return out;
}
/** A copy of an authorizer ({ jwt: { claims } }) whose claims also say company_paused (or anything else given). */
function marked(auth: unknown, extra: Record<string, unknown> = { company_paused: 'true' }): any {
  const a = structuredClone(auth) as any;
  a.jwt.claims = { ...a.jwt.claims, ...extra };
  return a;
}
const git = (...a: string[]): string => execFileSync('git', a, { cwd: REPO, encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 });
function baseCommit(): string {
  const g = (...a: string[]) => git(...a).trim();
  for (const ref of ['origin/develop', 'develop']) { try { return g('merge-base', 'HEAD', ref); } catch { /* next */ } }
  if (process.env['GITHUB_ACTIONS'] === 'true') {
    try { g('rev-parse', '--verify', '-q', 'HEAD^1'); } catch { g('fetch', '--no-tags', '--quiet', '--depth=2', 'origin', process.env['GITHUB_SHA'] ?? g('rev-parse', 'HEAD')); }
    try { return g('rev-parse', 'HEAD^1'); } catch { /* none */ }
  }
  throw new Error('develop is not known (git merge-base HEAD origin/develop): no base');
}
function atBase(base: string, path: string): string | null {
  try { return git('show', `${base}:${path}`); } catch { return null; }
}
/** This lock's own spec is already in the merge base: a later card's PR, where "only these files change" no longer applies. */
const landed = (base: string): boolean => atBase(base, 'pepla-web/e2e/acceptance/nh-395.spec.ts') !== null && atBase(base, 'lambda/shared/paused.mjs') !== null;

// ===================================================================================================== AC-A1 and AC-A2: the guided script

const DEV = '424556617428';
const PROD = '937137806477';
const OPERATOR = `arn:aws:sts::${DEV}:assumed-role/naleko-operator/nh395-operator`;
const WORDS_PAUSE = 'This will: close every module, keep Employee Records open to look at and export only, stop reminder emails, close links sent to outsiders. Nothing is deleted.';
const DONE = (kind: 'Paused' | 'Lifted') => new RegExp(`^Done\\. ${kind} \\d{1,2} [A-Z][a-z]{2} \\d{4} \\d{2}:\\d{2}\\.$`);
const HISTORY_SK = /^HISTORY#\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z#[0-9A-HJKMNP-TV-Z]{26}$/;
const MODS = ['onboarding', 'recruitment'];
/** The company list the script is run on: A active (both modules), P paused, F founding (active), B active with only Onboarding. */
function companies(table = TENANTS): Tables {
  return {
    [TENANTS]: [], [PROD_TENANTS]: [],
    [table]: [
      card(A, { modules: MODS, name: 'Sunbird Bakery (Pty) Ltd' }), card(P, { status: 'PAUSED', modules: MODS, name: 'Kestrel Freight' }), card(F, { founding: true, modules: null, name: 'Founding Co' }),
      card(B, { modules: ['onboarding'], name: 'Umoya Water' }), member('sub-nh395-a', A),
      row({ pk: `TENANT#${A}`, sk: 'HISTORY#2026-11-16T08:00:00.000Z#01JCREATED0000000000000000', tenant_id: A, kind: 'CREATED', by: OPERATOR, at: '2026-11-16T08:00:00.000Z' }),
    ],
  };
}
const sts = (account = DEV, arn = OPERATOR) => ({ sts: { Account: account, Arn: arn, UserId: 'AROANH395:operator' } });
const pauseArgs = (tenant = A, env = 'dev', ...more: string[]) => ['--env', env, '--tenant', tenant, '--pause', '--reason', 'Unpaid invoice for November', ...more];
const liftArgs = (tenant = P, env = 'dev', ...more: string[]) => ['--env', env, '--tenant', tenant, '--lift', ...more];
const sayScript = (r: ScriptRun) => `exit ${r.code}: ${r.out.slice(-800)}`;
/** Nothing in the company list changed and the run made no write or delete call. */
function nothingWritten(r: ScriptRun, before: Tables, what: string): void {
  expect.soft(writesOf(r.calls).map((c) => c.op), `${what}: no write call`).toEqual([]);
  expect.soft(r.calls.filter((c) => /^Delete/.test(c.op ?? '')).length, `${what}: no delete call`).toBe(0);
  expect.soft(tablesJson(r.tables) === tablesJson(before), `${what}: the company list is unchanged`).toBe(true);
}

test.describe('NH-395 step A · pause and lift a company (server)', () => {
  test('AC-A1 Script, pause: a dry run writes nothing and says what it would do; --apply with "yes" sets PAUSED in one transaction with one history row; modules and the rest of the card unchanged; refusals write nothing', () => {
    once(); T(4);
    expect(existsSync(SCRIPT), 'scripts/tenancy/pause-company.mjs exists').toBe(true);
    const before = companies();
    // Dry run.
    const dry = script(pauseArgs(), { tables: before, extra: sts() });
    expect.soft(dry.code, `a dry run ends cleanly (${sayScript(dry)})`).toBe(0);
    expect.soft(dry.lines, 'it says what pausing does, in the drawn words').toContain(WORDS_PAUSE);
    expect.soft(dry.lines.some((l) => /^Dry run/.test(l)), 'and that this was a dry run').toBe(true);
    expect.soft(dry.out.includes('Go ahead?'), 'a dry run asks nothing').toBe(false);
    nothingWritten(dry, before, 'the dry run');
    expect.soft(dry.calls.filter((c) => c.service === 'sts').length, 'the account is asked first').toBeGreaterThanOrEqual(1);

    // Apply, "yes".
    const done = script(pauseArgs(A, 'dev', '--apply'), { tables: before, extra: sts() }, 'yes\n');
    expect(done.code, `the pause ends cleanly (${sayScript(done)})`).toBe(0);
    expect.soft(done.out.includes('Go ahead? (yes/no)'), 'it asks "Go ahead? (yes/no)"').toBe(true);
    expect.soft(done.lines.some((l) => DONE('Paused').test(l)), `it says "Done. Paused <date time>." (${done.lines.slice(-2).join(' | ')})`).toBe(true);
    const was = cardIn(before, A)!;
    const now = cardIn(done.tables, A)!;
    expect.soft(now['status'], 'the card is PAUSED').toBe('PAUSED');
    expect.soft(JSON.stringify((done.tables[TENANTS] ?? []).find((r: any) => r.pk?.S === `TENANT#${A}` && r.sk?.S === 'PROFILE')?.modules), 'modules is byte for byte the same').toBe(JSON.stringify((before[TENANTS] ?? []).find((r: any) => r.pk?.S === `TENANT#${A}` && r.sk?.S === 'PROFILE')?.modules));
    expect.soft({ ...now, status: was['status'] }, 'nothing else on the card changed').toEqual(was);
    const added = historyIn(done.tables, A).filter((h) => !historyIn(before, A).some((o) => o['sk'] === h['sk']));
    expect.soft(added.length, 'one new history row').toBe(1);
    const h = added[0] ?? {};
    expect.soft(String(h['sk']), 'its key is HISTORY#<iso>#<ulid>').toMatch(HISTORY_SK);
    expect.soft([h['kind'], h['by'], h['reason'], h['tenant_id']], 'kind PAUSED, by the AWS identity, the reason, the company').toEqual(['PAUSED', OPERATOR, 'Unpaid invoice for November', A]);
    expect.soft(Date.parse(String(h['at'])) > 0 && String(h['sk']).includes(String(h['at'])), 'at is the time in its key').toBe(true);
    const tx = done.calls.filter((c) => c.op === 'TransactWriteItems');
    expect.soft([tx.length, writesOf(done.calls).length], 'one transaction, and no other write').toEqual([1, 1]);
    expect.soft(rowsIn(done.tables, TENANTS).filter((r) => r['pk'] !== `TENANT#${A}`), 'no other company and no Member row changed').toEqual(rowsIn(before, TENANTS).filter((r) => r['pk'] !== `TENANT#${A}`));
    expect.soft(done.out, 'no output line holds an email address').not.toMatch(EMAIL);

    // The history row never holds an email: a sign-in whose session name is an address is named without it.
    const mailArn = `arn:aws:sts::${DEV}:assumed-role/AWSReservedSSO_Admin_0395/iggie.operator@obsydian-test.example`;
    const viaMail = script(pauseArgs(A, 'dev', '--apply'), { tables: before, extra: sts(DEV, mailArn) }, 'yes\n');
    const hm = historyIn(viaMail.tables, A).find((x) => x['kind'] === 'PAUSED') ?? {};
    expect.soft(String(hm['by'] ?? ''), 'by holds no email address').not.toMatch(/@/);
    expect.soft(String(hm['by'] ?? '').startsWith(`arn:aws:sts::${DEV}:assumed-role/AWSReservedSSO_Admin_0395`), 'by is still the identity').toBe(true);
    expect.soft(viaMail.out, 'and the output holds none').not.toMatch(EMAIL);

    // Another run won between the read and the write: nothing is written.
    const race = script(pauseArgs(A, 'dev', '--apply'), { tables: before, extra: { ...sts(), raceBeforeWrite: { table: TENANTS, match: { pk: { S: `TENANT#${A}` }, sk: { S: 'PROFILE' } }, replace: (before[TENANTS] ?? []).map((r: any) => (r.pk?.S === `TENANT#${A}` && r.sk?.S === 'PROFILE' ? { ...r, status: { S: 'PAUSED' } } : r)).find((r: any) => r.pk?.S === `TENANT#${A}` && r.sk?.S === 'PROFILE') } } }, 'yes\n');
    expect.soft(race.code, `a company paused meanwhile: refused (${sayScript(race)})`).not.toBe(0);
    expect.soft(historyIn(race.tables, A).filter((x) => x['kind'] === 'PAUSED').length, 'and no history row is written').toBe(0);

    // Refusals: a plain line, a non-zero exit, nothing written.
    const prodSts = { sts: { Account: PROD, Arn: `arn:aws:sts::${PROD}:assumed-role/naleko-operator/nh395-operator` } };
    const REFUSED: [string, string[], Record<string, unknown>, string, Tables?][] = [
      ['an unknown company', pauseArgs('ten_nnnn0395nnnnnnnnnnnnnnnnnn', 'dev', '--apply'), sts(), 'yes\n'],
      ['a company already paused', pauseArgs(P, 'dev', '--apply'), sts(), 'yes\n'],
      ['the founding company', pauseArgs(F, 'dev', '--apply'), sts(), 'yes\n'],
      ['--env dev on the prod account', pauseArgs(A, 'dev', '--apply'), prodSts, 'yes\n'],
      ['--env prod on the dev account', pauseArgs(A, 'prod', '--apply'), sts(), 'yes\nprod\n', companies(PROD_TENANTS)],
      ['an account that is neither', pauseArgs(A, 'dev', '--apply'), sts('111122223333'), 'yes\n'],
      ['no reason given', ['--env', 'dev', '--tenant', A, '--pause', '--apply'], sts(), 'yes\n'],
      ['a tenant that is not a company id', pauseArgs('TENANT#A', 'dev', '--apply'), sts(), 'yes\n'],
      ['both --pause and --lift', [...pauseArgs(A, 'dev', '--apply'), '--lift'], sts(), 'yes\n'],
    ];
    for (const [what, args, extra, stdin, w] of REFUSED) {
      const t = w ?? before;
      const r = script(args, { tables: t, extra }, stdin);
      expect.soft(r.code, `${what}: refused (${sayScript(r)})`).not.toBe(0);
      expect.soft(r.lines.some((l) => /^Refused: /.test(l)), `${what}: one plain "Refused:" line`).toBe(true);
      expect.soft(r.out, `${what}: no stack trace`).not.toMatch(/\n\s+at .+\(.+:\d+:\d+\)/);
      nothingWritten(r, t, what);
      expect.soft(r.out, `${what}: no email address`).not.toMatch(EMAIL);
    }
    // An answer other than "yes" (and on prod, other than "prod"): stopped, nothing written.
    for (const [what, args, extra, stdin, w] of [
      ['answer "no"', pauseArgs(A, 'dev', '--apply'), sts(), 'no\n', before],
      ['answer "y"', pauseArgs(A, 'dev', '--apply'), sts(), 'y\n', before],
      ['prod: "yes" then not "prod"', pauseArgs(A, 'prod', '--apply'), prodSts, 'yes\nPROD\n', companies(PROD_TENANTS)],
    ] as [string, string[], Record<string, unknown>, string, Tables][]) {
      const r = script(args, { tables: w, extra }, stdin);
      expect.soft(r.lines.some((l) => /Nothing was written/.test(l)), `${what}: it says nothing was written (${sayScript(r)})`).toBe(true);
      nothingWritten(r, w, what);
    }
    // Prod with "yes" and "prod": the prod list is the one changed.
    const prodRun = script(pauseArgs(A, 'prod', '--apply'), { tables: companies(PROD_TENANTS), extra: prodSts }, 'yes\nprod\n');
    expect.soft(prodRun.out.includes('Type prod to confirm:'), `prod asks for the word prod (${sayScript(prodRun)})`).toBe(true);
    expect.soft(cardIn(prodRun.tables, A, PROD_TENANTS)?.['status'], 'prod, confirmed: the prod card is PAUSED').toBe('PAUSED');
  });

  test('AC-A2 Script, lift: ACTIVE again only from PAUSED, modules unchanged, one LIFTED history row; lifting an ACTIVE company is refused; the script never deletes', () => {
    once(); T(3);
    const before = companies();
    const dry = script(liftArgs(), { tables: before, extra: sts() });
    expect.soft(dry.code, `a dry lift ends cleanly (${sayScript(dry)})`).toBe(0);
    nothingWritten(dry, before, 'the dry lift');
    const done = script(liftArgs(P, 'dev', '--apply'), { tables: before, extra: sts() }, 'yes\n');
    expect(done.code, `the lift ends cleanly (${sayScript(done)})`).toBe(0);
    expect.soft(done.lines.some((l) => DONE('Lifted').test(l)), `it says "Done. Lifted <date time>." (${done.lines.slice(-2).join(' | ')})`).toBe(true);
    const was = cardIn(before, P)!;
    const now = cardIn(done.tables, P)!;
    expect.soft(now['status'], 'the card is ACTIVE').toBe('ACTIVE');
    expect.soft({ ...now, status: 'PAUSED' }, 'modules and the rest of the card unchanged').toEqual(was);
    const added = historyIn(done.tables, P);
    expect.soft(added.map((h) => [h['kind'], h['by'], h['tenant_id'], HISTORY_SK.test(String(h['sk']))]), 'one LIFTED row by the AWS identity').toEqual([['LIFTED', OPERATOR, P, true]]);
    expect.soft([done.calls.filter((c) => c.op === 'TransactWriteItems').length, writesOf(done.calls).length], 'one transaction, and no other write').toEqual([1, 1]);
    expect.soft(done.out, 'no email address').not.toMatch(EMAIL);
    // Pause, then lift: the modules are the ones from before the pause (AC-A10's "the stored modules is the same").
    const paused = script(pauseArgs(A, 'dev', '--apply'), { tables: before, extra: sts() }, 'yes\n');
    const lifted = script(liftArgs(A, 'dev', '--apply'), { tables: paused.tables, extra: sts() }, 'yes\n');
    expect.soft(cardIn(lifted.tables, A), 'pause then lift: the card is as it was').toEqual(cardIn(before, A));
    expect.soft(historyIn(lifted.tables, A).map((h) => h['kind']).filter((k) => k !== 'CREATED').sort(), 'with a PAUSED and a LIFTED row').toEqual(['LIFTED', 'PAUSED']);
    // Refusals.
    for (const [what, args] of [['lifting an ACTIVE company', liftArgs(A, 'dev', '--apply')], ['lifting the founding company', liftArgs(F, 'dev', '--apply')], ['lifting an unknown company', liftArgs('ten_nnnn0395nnnnnnnnnnnnnnnnnn', 'dev', '--apply')]] as const) {
      const r = script([...args], { tables: before, extra: sts() }, 'yes\n');
      expect.soft(r.code, `${what}: refused (${sayScript(r)})`).not.toBe(0);
      expect.soft(r.lines.some((l) => /^Refused: /.test(l)), `${what}: one plain "Refused:" line`).toBe(true);
      nothingWritten(r, before, what);
    }
    // A company that went ACTIVE meanwhile: the lift writes nothing.
    const raced = script(liftArgs(P, 'dev', '--apply'), { tables: before, extra: { ...sts(), raceBeforeWrite: { table: TENANTS, match: { pk: { S: `TENANT#${P}` }, sk: { S: 'PROFILE' } }, replace: (before[TENANTS] ?? []).map((r: any) => (r.pk?.S === `TENANT#${P}` && r.sk?.S === 'PROFILE' ? { ...r, status: { S: 'ACTIVE' } } : r)).find((r: any) => r.pk?.S === `TENANT#${P}` && r.sk?.S === 'PROFILE') } } }, 'yes\n');
    expect.soft(historyIn(raced.tables, P).length, 'a company lifted meanwhile: no history row').toBe(0);
    // Never a delete: no Delete call in any run, and none in the script's code.
    for (const r of [dry, done, paused, lifted]) expect.soft(r.calls.filter((c) => /Delete/.test(c.op ?? '')).length, 'no Delete call in a run').toBe(0);
    expect.soft(stripComments(readFileSync(SCRIPT, 'utf8')), 'the script names no Delete command').not.toMatch(/Delete[A-Za-z]*Command|BatchWriteItem|DeleteRequest/);
    expect.soft(stripComments(readFileSync(SCRIPT, 'utf8')), 'the script never names modules in a write').not.toMatch(/['"`]\s*(SET|REMOVE|ADD|DELETE)\b[^'"`]*\bmodules\b/i);
  });

  // ===================================================================================================== AC-A3: the two sign-in triggers

  test('AC-A3 Sign-in triggers: a PAUSED card adds company_paused "true" to the ID and access tokens (TalentFlow: ID token) and changes nothing else; ACTIVE adds nothing; a missing card or read error marks paused; no company is as today; the card read is the found company\'s', () => {
    once(); T(4);
    const NALEKO = join(LAMBDA, 'tenantPreToken', 'index.mjs');
    const TF = join(LAMBDA, 'talentFlowPreTokenTrigger', 'index.js');
    const sub = 'sub-nh395-signin-0001';
    const email = 'naledi.sithole@sunbird-nh395.example';
    const nalekoEvent = (extra: Record<string, unknown> = {}) => ({
      version: '2', triggerSource: 'TokenGeneration_Authentication', region: 'af-south-1', userPoolId: 'af-south-1_Nh395Pool', userName: sub,
      callerContext: { awsSdkVersion: 'aws-sdk-unknown-unknown', clientId: 'nh395client' },
      request: { userAttributes: { sub, email, email_verified: 'true', 'custom:tenant_id': B, tenant_id: B }, groupConfiguration: { groupsToOverride: ['hr_staff'], iamRolesToOverride: [], preferredRole: null }, scopes: ['openid'], clientMetadata: { tenant_id: B, company: B } },
      response: { claimsAndScopeOverrideDetails: null }, ...extra,
    });
    const tfEvent = () => ({
      version: '1', triggerSource: 'TokenGeneration_Authentication', region: 'af-south-1', userPoolId: 'af-south-1_Nh395Tf', userName: sub,
      callerContext: { awsSdkVersion: 'aws-sdk-unknown-unknown', clientId: 'nh395tf' },
      request: { userAttributes: { sub, email, tenant_id: B }, groupConfiguration: { groupsToOverride: ['HiringManager'], iamRolesToOverride: [], preferredRole: null }, clientMetadata: { tenant_id: B } },
      response: {},
    });
    const env = { TENANTS_TABLE: TENANTS };
    const worldOf = (cardRow: ReturnType<typeof card> | null, memberRow: ReturnType<typeof member> | null = member(sub, A), more: any[] = []) => ({ tables: { ...emptyTables(), [TENANTS]: [...(cardRow ? [cardRow] : []), ...(memberRow ? [memberRow] : []), card(B, { status: 'PAUSED' }), ...more] } });
    const claimsN = (r: Run) => { const d = r.response?.response?.claimsAndScopeOverrideDetails; return { id: d?.idTokenGeneration?.claimsToAddOrOverride, access: d?.accessTokenGeneration?.claimsToAddOrOverride, groups: d?.groupOverrideDetails }; };
    const claimsT = (r: Run) => r.response?.response?.claimsOverrideDetails?.claimsToAddOrOverride;
    const cardReads = (r: Run) => awsCalls(r.calls).filter((c) => c.op === 'GetItem').map((c) => `${c.input?.Key?.pk?.S}|${c.input?.Key?.sk?.S}`);

    // Naleko trigger.
    const active = run(NALEKO, nalekoEvent(), worldOf(card(A)), env);
    const paused = run(NALEKO, nalekoEvent(), worldOf(card(A, { status: 'PAUSED' })), env);
    expect(active.error, `the Naleko trigger runs (${active.error?.message})`).toBeUndefined();
    expect.soft(claimsN(active), 'ACTIVE: the claims are as today (no company_paused)').toEqual({ id: { tenant_id: A }, access: { tenant_id: A }, groups: undefined });
    expect.soft(claimsN(paused), 'PAUSED: ID and access token gain company_paused "true", same tenant_id').toEqual({ id: { tenant_id: A, company_paused: 'true' }, access: { tenant_id: A, company_paused: 'true' }, groups: undefined });
    expect.soft(cardReads(paused), 'the card read is the found company\'s (never B, named in the request)').toEqual([`TENANT#${A}|PROFILE`]);
    const strip = (r: Run) => { const e = structuredClone(r.response); delete e.response; return e; };
    expect.soft(strip(paused), 'nothing else in the event changes').toEqual(strip(active));
    for (const [what, w, fail] of [
      ['a card with another status (CLOSED)', worldOf(card(A, { status: 'CLOSED' })), undefined],
      ['no card', worldOf(null), undefined],
      ['a card read that fails', worldOf(card(A)), { service: 'dynamodb', ops: ['GetItem'], message: 'Throttled' }],
    ] as const) {
      const r = run(NALEKO, nalekoEvent(), { ...w, ...(fail ? { fail } : {}) }, env);
      expect.soft(r.error, `${what}: no throw (${r.error?.message})`).toBeUndefined();
      expect.soft(claimsN(r), `${what}: marked paused (fail closed)`).toEqual({ id: { tenant_id: A, company_paused: 'true' }, access: { tenant_id: A, company_paused: 'true' }, groups: undefined });
      if (fail) {
        const lines = logLines(r.calls).join('\n');
        expect.soft(lines, `${what}: one line names the company`).toContain(A);
        expect.soft(lines, `${what}: no email in the log`).not.toContain(email);
      }
    }
    // A moved TalentFlow person keeps user_id beside the mark.
    const moved = run(NALEKO, nalekoEvent(), worldOf(card(A, { status: 'PAUSED' }), row({ pk: `USER#${sub}`, sk: `TENANT#${A}`, tenant_id: A, legacy_user_id: 'tf-user-0395', created_at: '2026-11-16T08:00:00.000Z' })), env);
    expect.soft(claimsN(moved).id, 'a moved person: user_id kept, mark added').toEqual({ tenant_id: A, user_id: 'tf-user-0395', company_paused: 'true' });
    const movedRow = row({ pk: `USER#${sub}`, sk: `TENANT#${A}`, tenant_id: A, legacy_user_id: 'tf-user-0395', created_at: '2026-11-16T08:00:00.000Z' });
    const movedActive = run(NALEKO, nalekoEvent(), worldOf(card(A), movedRow), env);
    expect.soft(claimsN(movedActive).id, 'a moved person of an ACTIVE company: user_id kept, no mark').toEqual({ tenant_id: A, user_id: 'tf-user-0395' });
    expect.soft(cardReads(movedActive), 'a moved person: the card read is the company\'s, never one named by the old user id').toEqual([`TENANT#${A}|PROFILE`]);
    // No company: the event comes back exactly as today, and no card is read.
    const noneEvent = nalekoEvent();
    const none = run(NALEKO, noneEvent, worldOf(card(A, { status: 'PAUSED' }), null), env);
    expect.soft(none.response, 'no company: the event is returned exactly as it came').toEqual(noneEvent);
    expect.soft(cardReads(none), 'and no card is read').toEqual([]);

    // TalentFlow trigger.
    const tActive = run(TF, tfEvent(), worldOf(card(A)), env);
    const tPaused = run(TF, tfEvent(), worldOf(card(A, { status: 'PAUSED' })), env);
    expect(tActive.error, `the TalentFlow trigger runs (${tActive.error?.message})`).toBeUndefined();
    const base = claimsT(tActive) ?? {};
    expect.soft(base['tenant_id'], 'ACTIVE: tenant_id as today').toBe(A);
    expect.soft('company_paused' in base, 'ACTIVE: no company_paused claim at all').toBe(false);
    expect.soft(claimsT(tPaused), 'PAUSED: the same claims plus company_paused "true"').toEqual({ ...base, company_paused: 'true' });
    expect.soft(cardReads(tPaused), 'the card read is the found company\'s').toEqual([`TENANT#${A}|PROFILE`]);
    for (const [what, w, fail] of [
      ['no card', worldOf(null), undefined], ['a read that fails', worldOf(card(A)), { service: 'dynamodb', ops: ['GetItem'], message: 'Throttled' }], ['SUSPENDED', worldOf(card(A, { status: 'SUSPENDED' })), undefined],
    ] as const) {
      const r = run(TF, tfEvent(), { ...w, ...(fail ? { fail } : {}) }, env);
      expect.soft(r.error, `TalentFlow, ${what}: no throw`).toBeUndefined();
      expect.soft(claimsT(r)?.['company_paused'], `TalentFlow, ${what}: marked paused`).toBe('true');
      expect.soft(claimsT(r)?.['tenant_id'], `TalentFlow, ${what}: tenant_id kept`).toBe(A);
    }
    const tNone = run(TF, tfEvent(), worldOf(card(A, { status: 'PAUSED' }), null), env);
    expect.soft(claimsT(tNone)?.['tenant_id'], 'TalentFlow, no company: no tenant_id').toBeUndefined();
    expect.soft(claimsT(tNone)?.['company_paused'], 'TalentFlow, no company: no mark').toBeUndefined();
    expect.soft(cardReads(tNone), 'TalentFlow, no company: no card read').toEqual([]);
  });

  // ===================================================================================================== AC-A4: the helper

  test('AC-A4 Helper: refuseWhilePaused answers 403 "Company paused" only for the JWT claim "true"; anything else (false, a boolean, other spellings, an agent context, the body, query or headers) gives null; it reads nothing but the claims', () => {
    once(); T(2);
    expect(existsSync(HELPER), 'lambda/shared/paused.mjs exists').toBe(true);
    const ev = (claims: Record<string, unknown> | null, more: Record<string, unknown> = {}) => ({
      version: '2.0', routeKey: 'PATCH /v1/people/{id}', rawPath: '/v1/people/x', headers: { 'content-type': 'application/json' },
      requestContext: { http: { method: 'PATCH', path: '/v1/people/x' }, routeKey: 'PATCH /v1/people/{id}', ...(claims ? { authorizer: { jwt: { claims, scopes: null } } } : {}) }, ...more,
    });
    const base = { sub: SUB.hr, email: MAIL.hr, tenant_id: A, 'cognito:groups': '[hr_staff]', token_use: 'id' };
    const cases: [string, unknown, boolean][] = [
      ['claim "true"', ev({ ...base, company_paused: 'true' }), true],
      ['claim "false"', ev({ ...base, company_paused: 'false' }), false],
      ['claim true (a boolean)', ev({ ...base, company_paused: true }), false],
      ['claim "TRUE"', ev({ ...base, company_paused: 'TRUE' }), false],
      ['claim " true"', ev({ ...base, company_paused: ' true' }), false],
      ['claim "1"', ev({ ...base, company_paused: '1' }), false],
      ['no claim', ev(base), false],
      ['no authorizer at all', ev(null), false],
      ['an agent (Lambda authorizer) context saying "true"', { ...ev(null), requestContext: { routeKey: 'POST /v1/employees/{id}/assess-risk', authorizer: { lambda: { company_paused: 'true', tenant_id: A } } } }, false],
      ['an agent context saying true', { ...ev(null), requestContext: { routeKey: 'POST /v1/employees/{id}/assess-risk', authorizer: { lambda: { company_paused: true } } } }, false],
      ['"true" in the body', ev(base, { body: JSON.stringify({ company_paused: 'true' }) }), false],
      ['"true" in the query', ev(base, { queryStringParameters: { company_paused: 'true' }, rawQueryString: 'company_paused=true' }), false],
      ['"true" in a header and a cookie', ev(base, { headers: { 'x-company-paused': 'true', company_paused: 'true', cookie: 'company_paused=true' }, cookies: ['company_paused=true'] }), false],
      ['"true" on the event itself', { ...(ev(base) as any), company_paused: 'true' }, false],
    ];
    const r = helper(cases.map(([, e]) => ({ fn: 'refuseWhilePaused', args: [e] })));
    expect(r.importError, `the helper loads (${r.importError?.message})`).toBeUndefined();
    expect.soft(r.exports, 'it exports refuseWhilePaused').toContain('refuseWhilePaused');
    // It reads nothing but the claims, so it imports no AWS client: a route that only checks the mark gains no table read in the permission check.
    expect.soft(/@aws-sdk\//.test(stripComments(source(join(REPO, 'lambda', 'shared', 'paused.mjs')))), 'lambda/shared/paused.mjs imports no AWS client').toBe(false);
    cases.forEach(([what, , refuses], i) => {
      const got = r.results[i];
      expect.soft(got?.ok, `${what}: no throw (${got?.error?.message})`).toBe(true);
      if (refuses) {
        const v = got?.value ?? {};
        let body: unknown = v.body;
        try { body = JSON.parse(String(v.body)); } catch { /* as is */ }
        expect.soft([v.statusCode, body], `${what}: 403 { "error": "Company paused" }`).toEqual([403, PAUSED_ANSWER]);
      } else {
        expect.soft(got?.value === null || got?.undefined === true ? null : got?.value, `${what}: null (not paused)`).toBeNull();
      }
    });
    expect.soft(r.calls.filter((c) => c.service !== 'log' && c.service !== 'step').map((c) => `${c.service} ${c.op}`), 'it calls nothing').toEqual([]);
    // The refusal logs one line with the company id and the route, never the caller's email.
    const one = helper([{ fn: 'refuseWhilePaused', args: [cases[0]![1]] }]);
    const lines = logLines(one.calls);
    expect.soft(lines.length, `a refusal logs one line (${lines.join(' | ')})`).toBe(1);
    expect.soft(lines.join('\n'), 'the line names the company and the route').toMatch(new RegExp(`${A}[\\s\\S]*PATCH /v1/people/\\{id\\}|PATCH /v1/people/\\{id\\}[\\s\\S]*${A}`));
    expect.soft(lines.join('\n'), 'and holds no email address').not.toMatch(/@/);
  });

  // ===================================================================================================== AC-A5: every write route refuses

  test('AC-A5 Every write route of section 4 refuses a paused caller with 403 "Company paused" before any AWS call (company A and a company B caller); with no mark, or a mark that is not "true", the same request reaches AWS as today', () => {
    once(); T(12);
    const tf = new Set(apiRoutes().map((r) => r.key));
    for (const c of WRITES) expect.soft(tf.has(c.route), `${c.route} is a route in Terraform`).toBe(true);
    const ACTIVE_CARDS = (): Tables => ({ ...emptyTables(), [TENANTS]: [card(A), card(B)] });
    for (const c of WRITES) {
      const ev = (caller: Caller) => httpEvent(c.route, c.ask, caller);
      const control = run(handlerOf(c.fn), ev(c.caller), { tables: ACTIVE_CARDS() });
      expect.soft(awsCalls(control.calls).length, `${c.route}: control (no mark) reaches AWS today (${say(control)})`).toBeGreaterThan(0);
      for (const [who, caller] of [['company A', { ...c.caller, paused: 'true' }], ['company B (walk), aiming at A\'s ids', { ...c.caller, tenant: B, paused: 'true' }]] as const) {
        const r = run(handlerOf(c.fn), ev(caller), { tables: ACTIVE_CARDS() });
        const a = answer(r);
        expect.soft([a.status, a.body], `${c.route}, ${who} paused: 403 Company paused (${say(r)})`).toEqual([403, PAUSED_ANSWER]);
        expect.soft(named(r.calls), `${c.route}, ${who} paused: no AWS call at all (no read, write, upload link, email, event, Cognito or AI)`).toEqual([]);
        const lines = logLines(r.calls);
        const tenant = caller.tenant ?? A;
        expect.soft(lines.some((l) => l.includes(tenant) && l.includes(c.route)), `${c.route}, ${who}: a log line with the company id and the route key`).toBe(true);
        expect.soft(lines.join('\n'), `${c.route}, ${who}: no email or name in the log`).not.toContain(caller.email);
      }
      for (const [what, mark] of [['"false"', 'false'], ['true (a boolean)', true], ['"TRUE"', 'TRUE']] as const) {
        const r = run(handlerOf(c.fn), ev({ ...c.caller, paused: mark }), { tables: ACTIVE_CARDS() });
        expect.soft([answer(r).status, named(r.calls)], `${c.route}, mark ${what}: as with no mark`).toEqual([answer(control).status, named(control.calls)]);
      }
    }
  });

  test('AC-A5 Every other non-GET signed-in route of an onboarding, records or admin function calls refuseWhilePaused: a new write route without it fails here (module-gated Recruitment and Ask Batsi routes, Show routes, outsider links and the Agent API are named exceptions)', () => {
    once(); T(2);
    const routes = apiRoutes();
    const unresolved = routes.filter((r) => r.method !== 'GET' && r.method !== 'OPTIONS' && r.auth !== 'NONE' && r.auth !== '' && !r.file);
    expect.soft(unresolved.map((r) => r.key), 'every signed-in non-GET route has a Lambda folder this test can read').toEqual([]);
    // D-395.5: the Agent API is not changed. D-395.6: Show and proof-link reads are looking. Ask Batsi chat is module-gated in its shared code.
    const LOOK_OR_AGENT = new Set(['approveAgentAction', 'createProposal', 'nalekoAiChat', 'revealDocumentField', 'revealMyField', 'revealPersonField', 'revealRequestValue', 'personRequestsRead']);
    const folderText = (fn: string) => readdirSync(join(LAMBDA, fn)).filter((f) => /\.(m?js)$/.test(f) && !/\.test\./.test(f)).map((f) => source(join(LAMBDA, fn, f))).join('\n');
    const table = new Set(WRITES.map((w) => w.fn));
    const missing: string[] = [];
    for (const r of routes) {
      if (r.method === 'GET' || r.method === 'OPTIONS' || r.auth === 'NONE' || r.auth === '' || !r.fn || !r.file) continue;
      if (LOOK_OR_AGENT.has(r.fn)) continue;
      if (isNh458Call(r.key, r.fn)) continue; // child lock nh-458.1: the help desk's 49 calls are module-gated in their shared code; nh-458.spec.ts AC-6 runs all of them, off and paused
      const text = folderText(r.fn);
      const calls = /refuseWhilePaused\s*\(/.test(text) && /shared\/paused\.mjs/.test(text);
      if (table.has(r.fn)) { if (!calls) missing.push(`${r.key} (${r.fn}, in the section 4 table)`); continue; }
      const gated = /requireModule\s*\(|modulesOf\s*\(/.test(text);
      if (!calls && !gated) missing.push(`${r.key} (${r.fn})`);
    }
    expect(missing, 'non-GET signed-in routes that neither refuse while paused nor are module-gated').toEqual([]);
  });

  // ===================================================================================================== AC-A6: look routes answer

  test('AC-A6 Look routes answer a paused caller exactly as an active one: the people list and export, a record and its Show, the requests, my details and its Show, the company and its modules, the details page, departments, employees, a verification and a document link', () => {
    once(); T(8);
    type Pair = { name: string; plain: () => Run | any; paused: () => Run | any; must200?: boolean };
    const st = (r: any) => (typeof r?.status === 'number' ? r.status : r?.response?.statusCode);
    const raw = (r: any) => (typeof r?.raw === 'string' ? r.raw : r?.response?.body);
    const opsOf = (r: any) => (r?.calls ?? []).filter((c: any) => c.service !== 'log').map((c: any) => `${c.service} ${c.op ?? ''}`);
    // Records (the older harnesses, with the mark added to their own callers).
    const PEOPLE = crowd(3);
    const R370 = whole370();
    const R372 = whole372(ME372);
    const R373 = [...person373(ME373), request373(ME373, { n: 1 })];
    const ownCompany = { ...emptyTables(), [TENANTS]: [card(A, { status: 'PAUSED', modules: MODS }), card(B)] };
    const ownRun = (fn: string, route: string, caller: Caller, ask: any = {}, tables: Tables = ownCompany) => run(handlerOf(fn), httpEvent(route, ask, caller), { tables });
    const pairs: Pair[] = [
      { name: 'GET /v1/people', plain: () => call369({ route: 'list', authorizer: a369('hrA') }, { rows: PEOPLE }), paused: () => call369({ route: 'list', authorizer: marked(a369('hrA')) }, { rows: PEOPLE }), must200: true },
      { name: 'GET /v1/people/export', plain: () => call369({ route: 'export', authorizer: a369('hrA') }, { rows: PEOPLE }), paused: () => call369({ route: 'export', authorizer: marked(a369('hrA')) }, { rows: PEOPLE }), must200: true },
      { name: 'GET /v1/people/{id}', plain: () => call370({ route: 'get', authorizer: a370('hrA') }, { rows: R370 }), paused: () => call370({ route: 'get', authorizer: marked(a370('hrA')) }, { rows: R370 }), must200: true },
      { name: 'POST /v1/people/{id}/reveal', plain: () => call370({ route: 'reveal', authorizer: a370('hrA') }, { rows: R370 }), paused: () => call370({ route: 'reveal', authorizer: marked(a370('hrA')) }, { rows: R370 }), must200: true },
      { name: 'GET /v1/me/details', plain: () => call372({ route: 'get', authorizer: a372('me') }, { rows: R372 }), paused: () => call372({ route: 'get', authorizer: marked(a372('me')) }, { rows: R372 }), must200: true },
      { name: 'POST /v1/me/details/reveal', plain: () => call372({ route: 'reveal', authorizer: a372('me'), body: { field: 'id_number' } }, { rows: R372 }), paused: () => call372({ route: 'reveal', authorizer: marked(a372('me')), body: { field: 'id_number' } }, { rows: R372 }) },
      { name: 'GET /v1/me/requests', plain: () => call373({ route: 'myList', authorizer: a373('me') }, { rows: R373 }), paused: () => call373({ route: 'myList', authorizer: marked(a373('me')) }, { rows: R373 }), must200: true },
      { name: 'GET /v1/people/requests', plain: () => call373({ route: 'hrList', authorizer: a373('hrA') }, { rows: R373 }), paused: () => call373({ route: 'hrList', authorizer: marked(a373('hrA')) }, { rows: R373 }), must200: true },
      { name: 'GET /v1/people/{id}/requests/{request_id}', plain: () => call373({ route: 'hrOne', authorizer: a373('hrA'), path: { id: ME373.id, request_id: reqId(1) } }, { rows: R373 }), paused: () => call373({ route: 'hrOne', authorizer: marked(a373('hrA')), path: { id: ME373.id, request_id: reqId(1) } }, { rows: R373 }), must200: true },
      { name: 'POST /v1/people/{id}/requests/{request_id}/proof-link', plain: () => call373({ route: 'hrProof', authorizer: a373('hrA'), path: { id: ME373.id, request_id: reqId(1) } }, { rows: R373 }), paused: () => call373({ route: 'hrProof', authorizer: marked(a373('hrA')), path: { id: ME373.id, request_id: reqId(1) } }, { rows: R373 }) },
      { name: 'POST /v1/people/{id}/requests/{request_id}/reveal', plain: () => call373({ route: 'reveal', authorizer: a373('hrA'), path: { id: ME373.id, request_id: reqId(1) } }, { rows: R373 }), paused: () => call373({ route: 'reveal', authorizer: marked(a373('hrA')), path: { id: ME373.id, request_id: reqId(1) } }, { rows: R373 }) },
      { name: 'GET /v1/admin/company/details', plain: () => read391({ claims: claims391('adminA') }), paused: () => read391({ claims: claims391('adminA', { company_paused: 'true' }) }), must200: true },
      { name: 'GET /v1/company', plain: () => ownRun('getCompanyModules', 'GET /v1/company', HR), paused: () => ownRun('getCompanyModules', 'GET /v1/company', { ...HR, paused: 'true' }), must200: true },
      { name: 'GET /v1/company/modules', plain: () => ownRun('getCompanyModules', 'GET /v1/company/modules', HR), paused: () => ownRun('getCompanyModules', 'GET /v1/company/modules', { ...HR, paused: 'true' }), must200: true },
      { name: 'GET /v1/company/departments', plain: () => ownRun('manageDepartments', 'GET /v1/company/departments', HR), paused: () => ownRun('manageDepartments', 'GET /v1/company/departments', { ...HR, paused: 'true' }) },
      { name: 'GET /v1/employees', plain: () => ownRun('getEmployees', 'GET /v1/employees', HR), paused: () => ownRun('getEmployees', 'GET /v1/employees', { ...HR, paused: 'true' }) },
      { name: 'GET /v1/me', plain: () => ownRun('getMyStart', 'GET /v1/me', EMP), paused: () => ownRun('getMyStart', 'GET /v1/me', { ...EMP, paused: 'true' }) },
      { name: 'GET /v1/me/documents', plain: () => ownRun('getMyDocuments', 'GET /v1/me/documents', EMP), paused: () => ownRun('getMyDocuments', 'GET /v1/me/documents', { ...EMP, paused: 'true' }) },
      { name: 'GET /v1/verifications/{id}', plain: () => ownRun('getSingleDocumentVerification', 'GET /v1/verifications/{id}', HR, { path: { id: 'ver-0395-0001' } }), paused: () => ownRun('getSingleDocumentVerification', 'GET /v1/verifications/{id}', { ...HR, paused: 'true' }, { path: { id: 'ver-0395-0001' } }) },
      { name: 'GET /v1/documents/{id}/url', plain: () => ownRun('getDocumentPresignedUrl', 'GET /v1/documents/{id}/url', HR, { path: { id: 'doc-0395-0001' } }), paused: () => ownRun('getDocumentPresignedUrl', 'GET /v1/documents/{id}/url', { ...HR, paused: 'true' }, { path: { id: 'doc-0395-0001' } }) },
    ];
    for (const p of pairs) {
      const a = p.plain();
      const b = p.paused();
      expect.soft(a.error, `${p.name}: runs (${a.error?.message})`).toBeUndefined();
      if (p.must200) expect.soft(st(a), `${p.name}: 200 as today (${String(raw(a)).slice(0, 200)})`).toBe(200);
      expect.soft([st(b), raw(b)], `${p.name}: the paused caller gets the same status and the same body (export file included)`).toEqual([st(a), raw(a)]);
      expect.soft(opsOf(b), `${p.name}: and the same AWS calls`).toEqual(opsOf(a));
      expect.soft(String(raw(b)), `${p.name}: never "Company paused"`).not.toContain('Company paused');
    }
    const company = answer(ownRun('getCompanyModules', 'GET /v1/company', { ...HR, paused: 'true' }));
    expect.soft(company.body?.paused, 'GET /v1/company says paused: true for a PAUSED card').toBe(true);
    expect.soft(answer(ownRun('getCompanyModules', 'GET /v1/company/modules', { ...HR, paused: 'true' })).body, 'GET /v1/company/modules answers { modules: [] }').toEqual({ modules: [] });
  });

  // ===================================================================================================== AC-A7: module routes refuse while paused

  test('AC-A7 With the card PAUSED, the module routes answer 403 (candidates, roles, chats, Intelligence tiles) and modules is []; after lift (ACTIVE, modules unchanged) they answer as before; company walk with a paused company row', () => {
    once(); T(5);
    const RECRUITER: Caller = { sub: SUB.hr, email: MAIL.hr, groups: ['hr_staff', 'perm-recruitment'] };
    const ROUTES: [string, string, Caller, any][] = [
      ['GET /v1/candidates', 'getCandidates', RECRUITER, {}],
      ['POST /v1/roles', 'manageRoles', RECRUITER, { body: { title: 'Baker', department: 'Bakery', hiring_manager_id: SUB.mgr } }],
      ['GET /v1/chats', 'askBatsiChats', HR, {}],
      ['DELETE /v1/chats', 'askBatsiChats', HR, {}],
      ['DELETE /v1/chats/{id}', 'askBatsiChats', HR, { path: { id: 'conv_01JNH395CHAT0000000000000A' } }],
      ['GET /v1/intelligence/tiles', 'getIntelligenceTiles', RECRUITER, {}],
    ];
    const ALL = [...MODS, 'ask_batsi'];
    const worldWith = (status: string) => ({ ...emptyTables(), [TENANTS]: [card(A, { status, modules: ALL }), card(B), card(P, { status: 'PAUSED', modules: ALL }), member(SUB.hr, A)] });
    const tf = new Set(apiRoutes().map((r) => r.key));
    for (const [route, fn, caller, ask] of ROUTES) {
      expect.soft(tf.has(route), `${route} is a route in Terraform`).toBe(true);
      const paused = run(handlerOf(fn), httpEvent(route, ask, caller), { tables: worldWith('PAUSED') });
      expect.soft(answer(paused).status, `${route}, card PAUSED: 403 (${say(paused)})`).toBe(403);
      expect.soft(writesOf(awsCalls(paused.calls)).map((c) => c.op), `${route}, card PAUSED: nothing written`).toEqual([]);
      const walk = run(handlerOf(fn), httpEvent(route, ask, { ...caller, tenant: P }), { tables: worldWith('ACTIVE') });
      expect.soft(answer(walk).status, `${route}, a caller of the paused company C while A is ACTIVE: 403 (${say(walk)})`).toBe(403);
      const lifted = run(handlerOf(fn), httpEvent(route, ask, caller), { tables: worldWith('ACTIVE') });
      expect.soft(answer(lifted).status, `${route}, after lift (ACTIVE): answers as before, not 403 (${say(lifted)})`).not.toBe(403);
    }
    const mods = (status: string) => answer(run(handlerOf('getCompanyModules'), httpEvent('GET /v1/company/modules', {}, HR), { tables: worldWith(status) })).body;
    expect.soft(mods('PAUSED'), 'GET /v1/company/modules, PAUSED: { modules: [] }').toEqual({ modules: [] });
    expect.soft(mods('ACTIVE'), 'after lift: the stored modules again').toEqual({ modules: ['ask_batsi', 'onboarding', 'recruitment'] });
  });

  // ===================================================================================================== AC-A8: outsider links

  test('AC-A8 Outsider links of a paused company: invite lookup answers { status: "unavailable" } with no name, email or company; redeem sets no password and uses nothing up; a guest feedback link\'s read and vote answer 410 "Not available" and save nothing; the company is the stored row\'s', () => {
    once(); T(6);
    const UNAVAILABLE = { status: 'unavailable' };
    // Invites (NH-390's stand-in: company A is the legacy company and holds one live employee link).
    const live = world390();
    const pausedW = { ...live, tables: withStatus(live.tables, TENANTS, 'ten_aaaaaaaaaaaaaaaaaaaaaaaaaa', 'PAUSED') };
    const ok = lookup(tokenOf('empLink'), { world: live });
    expect.soft([ok.status, ok.body?.status], `an ACTIVE company's link: as today (${ok.raw.slice(0, 200)})`).toEqual([200, 'ok']);
    const l = lookup(tokenOf('empLink'), { world: pausedW });
    expect.soft([l.status, l.body], `a paused company's link: 200 { status: "unavailable" } (${l.raw.slice(0, 200)})`).toEqual([200, UNAVAILABLE]);
    expect.soft(l.raw, 'no name, email or company name').not.toMatch(/John|Smith|@|Kestrel|company/);
    expect.soft(writesOf(l.calls).length, 'looking writes nothing').toBe(0);
    for (const [what, password] of [['a strong password', STRONG], ['a weak password', 'short']] as const) {
      const r = redeem(tokenOf('empLink'), password, { world: pausedW });
      expect.soft([r.status, r.body], `redeem with ${what}: refused with the same status (${r.raw.slice(0, 200)})`).toEqual([410, UNAVAILABLE]);
      expect.soft(r.calls.filter((c) => c.op === 'AdminSetUserPassword').length, `redeem with ${what}: no password set`).toBe(0);
      expect.soft(writesOf(r.calls).map((c) => c.op), `redeem with ${what}: nothing marked used, no failed attempt counted`).toEqual([]);
      expect.soft(JSON.stringify(r.tables['employee_invites']), `redeem with ${what}: the invite row is unchanged`).toBe(JSON.stringify(pausedW.tables['employee_invites']));
    }
    // A row with no company counts as the legacy company (A here); a company named in the body is never read.
    const noStamp = structuredClone(pausedW);
    noStamp.tables['employee_invites'] = noStamp.tables['employee_invites']!.map((r: any) => { const x = { ...r }; delete x.tenant_id; return x; });
    expect.soft(lookup(tokenOf('empLink'), { world: noStamp }).body, 'an old row with no company stamp: the legacy company\'s card decides').toEqual(UNAVAILABLE);
    // The card decides, and only a card that is this company's and ACTIVE counts: no card, another company's card, or a failed read is "unavailable" (fail closed).
    const LEGACY_A = 'ten_aaaaaaaaaaaaaaaaaaaaaaaaaa';
    const isCardA = (r: any) => r.pk?.S === `TENANT#${LEGACY_A}` && r.sk?.S === 'PROFILE';
    // (the failed read: the link's own row is the first GetItem, the card the second)
    for (const [what, w, fail] of [
      ['no company card', { ...live, tables: { ...live.tables, [TENANTS]: (live.tables[TENANTS] ?? []).filter((r: any) => !isCardA(r)) } }, undefined],
      ['a card that names another company', { ...live, tables: { ...live.tables, [TENANTS]: (live.tables[TENANTS] ?? []).map((r: any) => (isCardA(r) ? { ...r, tenant_id: { S: B } } : r)) } }, undefined],
      ['a card read that fails', live, { service: 'dynamodb', ops: ['GetItem'], nth: 2, message: 'Throttled' }],
    ] as const) {
      const r = lookup(tokenOf('empLink'), { world: structuredClone(w) as any, ...(fail ? { fail: { ...fail } } : {}) });
      expect.soft([r.status, r.body], `${what}: 200 { status: "unavailable" } (${r.raw.slice(0, 200)})`).toEqual([200, UNAVAILABLE]);
      const red = redeem(tokenOf('empLink'), STRONG, { world: structuredClone(w) as any, ...(fail ? { fail: { ...fail } } : {}) });
      expect.soft([red.status, red.body, red.calls.filter((c) => c.op === 'AdminSetUserPassword').length], `${what}: redeem refused, no password set`).toEqual([410, UNAVAILABLE, 0]);
    }
    // A first Administrator's link (NH-390): the made company paused gives no company name either; another company paused does not matter.
    const m = made();
    const madeW = after390(m.s);
    const madeOk = lookup(m.token, { world: { ...madeW, tables: withStatus(madeW.tables, TENANTS, 'ten_aaaaaaaaaaaaaaaaaaaaaaaaaa', 'PAUSED') } });
    expect.soft([madeOk.status, madeOk.body?.status], `a first Administrator's link of an ACTIVE company while another company is paused: as today (${madeOk.raw.slice(0, 200)})`).toEqual([200, 'ok']);
    const madePaused = lookup(m.token, { world: { ...madeW, tables: withStatus(madeW.tables, TENANTS, m.tenantId, 'PAUSED') } });
    expect.soft([madePaused.status, madePaused.body], `a first Administrator's link of a paused company: unavailable, no company name (${madePaused.raw.slice(0, 200)})`).toEqual([200, UNAVAILABLE]);
    const madeRedeem = redeem(m.token, STRONG, { world: { ...madeW, tables: withStatus(madeW.tables, TENANTS, m.tenantId, 'PAUSED') } });
    expect.soft([madeRedeem.status, madeRedeem.body, madeRedeem.calls.filter((c) => c.op === 'AdminSetUserPassword').length], 'and its redeem sets no password').toEqual([410, UNAVAILABLE, 0]);

    // Guest feedback links (REC-07's stand-in: company A has Recruitment on).
    const t0 = world07();
    const madeLink = makeLink(C07.recruiter, K07.v, { interview_id: K07.i2, guest_email: 'guest.nh395@example.test' }, t0);
    const token = String(body07(madeLink)?.token ?? '');
    expect(token.length, `a guest link is made (${JSON.stringify(body07(madeLink)).slice(0, 200)})`).toBeGreaterThan(20);
    const activeRead = readLink(token, madeLink.tables);
    expect.soft(activeRead.response?.statusCode, 'an ACTIVE company\'s guest link reads as today').toBe(200);
    const pausedT = withStatus(madeLink.tables, 'naleko-people-dev-tenants', 'ten_aaaaaaaaaaaaaaaaaaaaaaaaaa', 'PAUSED');
    const NOT_AVAILABLE = [410, { error: 'Not available' }];
    const pr = readLink(token, pausedT);
    expect.soft([pr.response?.statusCode, body07(pr)], 'a paused company\'s guest link, page read: 410 Not available').toEqual(NOT_AVAILABLE);
    const pv = linkVote(token, { scores: { lead: 4, comms: 5 }, rating: 'YES', comment: 'Strong answers.' }, pausedT);
    expect.soft([pv.response?.statusCode, body07(pv)], 'its vote: 410 Not available').toEqual(NOT_AVAILABLE);
    expect.soft(tablesJson(pv.tables) === tablesJson(pausedT), 'no vote saved and the link not marked used').toBe(true);
    expect.soft(writesOf(pv.calls).length, 'no write call').toBe(0);
    // The older vote route (a link made before REC-07): the same answer.
    const old = askPublic('submitVoteByToken', { method: 'POST', route: '/v1/scoring/{token}/votes', path: { token: K07.oldToken }, body: { scores: { technical: 4, communication: 4, culturalFit: 4, problemSolving: 4 }, rating: 'YES' } }, withStatus(t0, 'naleko-people-dev-tenants', 'ten_aaaaaaaaaaaaaaaaaaaaaaaaaa', 'PAUSED'));
    expect.soft([old.response?.statusCode, body07(old)], 'the older vote route of a paused company: 410 Not available').toEqual(NOT_AVAILABLE);
    expect.soft(writesOf(old.calls).length, 'and nothing written').toBe(0);
  });

  // ===================================================================================================== AC-A9: timed and event senders

  test('AC-A9 Timed and event senders do nothing for a paused company and log one line with its id: document reminders, TalentFlow notices, the onboarding emails and the hiring manager\'s IT email; an ACTIVE company with the module on is as today', () => {
    once(); T(8);
    // Document reminders (ONB-21): a paused company with Onboarding on gets no claim row and no email.
    const reminders = (status: string) => runReminders({ tables: world21({ companies: [company21(A21, { status })], people: [person21(P21.naledi, A21)] }), now: at21('2026-11-22') });
    const rActive = reminders('ACTIVE');
    expect.soft(rActive.sent.length, 'reminders, ACTIVE: as today, one email').toBe(1);
    const rPaused = reminders('PAUSED');
    expect.soft(rPaused.sent.length, 'reminders, PAUSED: no email').toBe(0);
    expect.soft(claims21(rPaused.tables).length, 'reminders, PAUSED: no claim row').toBe(0);

    // TalentFlow notices (MOD-01's stand-in: company C has Recruitment on).
    const note = (t: Tables) => runEvent01('sendTalentFlowNotification', { Records: [{ messageId: 'm-0395', body: JSON.stringify({ type: 'INTERVIEW_SCHEDULED', recipientEmail: 'hm.c@example.test', recipientId: 'sub-hm-c', candidateId: 'c1', tenant_id: C01 }) }] }, { tables: t });
    const nActive = note(tables01());
    expect.soft(nActive.calls.some((c: any) => c.service === 'postmark'), 'TalentFlow notice, ACTIVE: sent as today').toBe(true);
    const nPaused = note(withStatus(tables01(), TENANTS01, C01, 'PAUSED'));
    expect.soft(nPaused.calls.some((c: any) => c.service === 'postmark'), 'TalentFlow notice, PAUSED: nothing sent').toBe(false);
    expect.soft(writesOf(nPaused.calls).length, 'and nothing written').toBe(0);

    // The onboarding emails (sendNotificationEmail): only for a company that is ACTIVE with Onboarding on.
    const SENDER = join(LAMBDA, 'sendNotificationEmail', 'index.mjs');
    const person = 'EMP-0395-0101';
    const to = 'lerato.mokoena@sunbird-nh395.example';
    const world = (status: string, modules: string[] | null = MODS, stamp: string | null = A) => ({ tables: {
      ...emptyTables(),
      [TENANTS]: [card(A, { status, modules }), card(B)],
      employees: [row({ employee_id: person, email: to, first_name: 'Lerato', last_name: 'Mokoena', stage: 'DOCUMENTS', ...(stamp ? { tenant_id: stamp } : {}) })],
      documents: [row({ employee_id: person, document_id: 'doc-0395-0101', document_type: 'NATIONAL_ID', tenant_id: A })],
    } });
    const ev = (detailType: string, detail: Record<string, unknown>) => ({ version: '0', id: 'ev-0395', 'detail-type': detailType, source: 'naleko.onboarding', time: '2026-12-16T08:00:00Z', detail });
    const reviewed = (tenant: string | null = A) => ev('document.reviewed', { employee_id: person, document_id: 'doc-0395-0101', decision: 'PASSED', ...(tenant ? { tenant_id: tenant } : {}) });
    const send = (e: unknown, w: any, env: Record<string, string> = {}) => run(SENDER, e, w, { ...ENV, ...env });
    const sActive = send(reviewed(), world('ACTIVE'));
    expect.soft(sActive.calls.filter((c) => c.service === 'postmark').length, `onboarding email, ACTIVE with Onboarding: sent as today (${sActive.error?.message ?? ''})`).toBe(1);
    const sLegacy = send(reviewed(null), world('ACTIVE', MODS, null), { LEGACY_TENANT_ID: A });
    expect.soft(sLegacy.calls.filter((c) => c.service === 'postmark').length, 'onboarding email, an event with no company, the legacy company ACTIVE with Onboarding: sent as today').toBe(1);
    for (const [what, w, e, env] of [
      ['PAUSED', world('PAUSED'), reviewed(), {}],
      ['ACTIVE with Onboarding off', world('ACTIVE', ['recruitment']), reviewed(), {}],
      ['no card', { tables: { ...world('ACTIVE').tables, [TENANTS]: [card(B)] } }, reviewed(), {}],
      ['an event with no company, the legacy company PAUSED', world('PAUSED', MODS, null), reviewed(null), { LEGACY_TENANT_ID: A }],
      ['document.waiting, PAUSED', world('PAUSED'), ev('document.waiting', { employee_id: person, document_id: 'doc-0395-0101', tenant_id: A }), {}],
      ['onboarding.completed, PAUSED', world('PAUSED'), ev('onboarding.completed', { employee_id: person, tenant_id: A }), {}],
    ] as const) {
      const r = send(e, w, env);
      expect.soft(r.error, `onboarding email, ${what}: no throw (${r.error?.message})`).toBeUndefined();
      expect.soft(r.calls.filter((c) => c.service === 'postmark').length, `onboarding email, ${what}: nothing sent`).toBe(0);
      expect.soft(writesOf(r.calls).length, `onboarding email, ${what}: nothing written`).toBe(0);
      expect.soft(awsCalls(r.calls).filter((c) => !(c.op === 'GetItem' && (c.input?.TableName === TENANTS))).map((c) => `${c.service} ${c.op} ${c.input?.TableName ?? ''}`), `onboarding email, ${what}: only the company card is read`).toEqual([]);
      const lines = logLines(r.calls);
      expect.soft(lines.some((l) => l.includes(A)), `onboarding email, ${what}: a log line names the company`).toBe(true);
      expect.soft(lines.join('\n'), `onboarding email, ${what}: no address or name in the log`).not.toMatch(/lerato|Lerato|Mokoena/);
      expect.soft(lines.join('\n'), `onboarding email, ${what}: the company id only (no person or document id)`).not.toMatch(new RegExp(`${person}|doc-0395-0101`));
    }

    // The hiring manager's IT email (REC-16): only for a company that is ACTIVE with Recruitment on; nothing written, no guard row.
    const hired = accepted();
    const tActive = hired.t;
    const hActive = deliver(hiredEvent(hired.a.detail), tActive);
    expect.soft(postmarkOf(hActive).length, `IT email, ACTIVE with Recruitment: sent as today (${hActive.error?.message ?? ''})`).toBe(1);
    for (const [what, t] of [['PAUSED', withStatus(tActive, TENANTS16, hired.a.tenant, 'PAUSED')], ['card gone', { ...tActive, [TENANTS16]: (tActive[TENANTS16] ?? []).filter((r: any) => !(r.pk?.S === `TENANT#${hired.a.tenant}` && r.sk?.S === 'PROFILE')) }]] as const) {
      const h = deliver(hiredEvent(hired.a.detail), t);
      expect.soft(h.error, `IT email, ${what}: no throw (${h.error?.message})`).toBeUndefined();
      expect.soft(postmarkOf(h).length, `IT email, ${what}: nothing sent`).toBe(0);
      expect.soft(guardRows(h.tables).length - guardRows(t).length, `IT email, ${what}: no guard row`).toBe(0);
      expect.soft(writesOf(h.calls).length, `IT email, ${what}: nothing written`).toBe(0);
      const lines = logLines(h.calls);
      expect.soft(lines.some((l) => l.includes(hired.a.tenant)), `IT email, ${what}: a log line names the company`).toBe(true);
      expect.soft(lines.join('\n'), `IT email, ${what}: no offer, candidate or address in the log`).not.toMatch(new RegExp(`${hired.a.offer}|${hired.a.candidate}|@`));
    }

    // The hourly job and the TalentFlow notices ask the same shared module, which counts a paused card as no modules at all.
    const MOD = join(LAMBDA, 'shared', 'modules.mjs');
    for (const fn of ['monitorTalentFlowSLAs', 'sendTalentFlowNotification', 'sendDocumentReminders']) {
      const text = readdirSync(join(LAMBDA, fn)).filter((f) => /\.(m?js)$/.test(f) && !/\.test\./.test(f)).map((f) => source(join(LAMBDA, fn, f))).join('\n');
      expect.soft(/modulesOf\s*\(|requireModule\s*\(|status\s*!==?\s*['"]ACTIVE['"]|['"]ACTIVE['"]/.test(text), `${fn} checks the company before it acts`).toBe(true);
    }
    expect.soft(existsSync(MOD), 'lambda/shared/modules.mjs exists').toBe(true);
  });

  // ===================================================================================================== AC-A10: lift restores

  test('AC-A10 Lift restores: a token issued during the pause still carries the mark and is still refused; a new token after lift has no mark and every route of AC-A5 and AC-A7 answers as before; modules as before the pause', () => {
    once(); T(10);
    const NALEKO = join(LAMBDA, 'tenantPreToken', 'index.mjs');
    const sub = 'sub-nh395-lift-0001';
    const ev = () => ({ version: '2', triggerSource: 'TokenGeneration_Authentication', region: 'af-south-1', userPoolId: 'af-south-1_Nh395Pool', userName: sub, callerContext: {}, request: { userAttributes: { sub, email: MAIL.hr }, groupConfiguration: { groupsToOverride: ['hr_staff'] }, scopes: [] }, response: { claimsAndScopeOverrideDetails: null } });
    const before = companies();
    const paused = script(pauseArgs(A, 'dev', '--apply'), { tables: before, extra: sts() }, 'yes\n');
    const lifted = script(liftArgs(A, 'dev', '--apply'), { tables: paused.tables, extra: sts() }, 'yes\n');
    const tokenWhilePaused = run(NALEKO, ev(), { tables: { ...emptyTables(), [TENANTS]: [...(paused.tables[TENANTS] ?? []), member(sub, A)] } }, { TENANTS_TABLE: TENANTS });
    const tokenAfterLift = run(NALEKO, ev(), { tables: { ...emptyTables(), [TENANTS]: [...(lifted.tables[TENANTS] ?? []), member(sub, A)] } }, { TENANTS_TABLE: TENANTS });
    const idClaims = (r: Run) => r.response?.response?.claimsAndScopeOverrideDetails?.idTokenGeneration?.claimsToAddOrOverride;
    expect.soft(idClaims(tokenWhilePaused), 'a token issued during the pause carries the mark').toEqual({ tenant_id: A, company_paused: 'true' });
    expect.soft(idClaims(tokenAfterLift), 'a new token after lift carries none').toEqual({ tenant_id: A });
    expect.soft(cardIn(lifted.tables, A), 'the stored card (modules included) is as before the pause').toEqual(cardIn(before, A));
    const old = { company_paused: idClaims(tokenWhilePaused)?.company_paused };
    for (const c of WRITES) {
      const liftedWorld = { ...emptyTables(), [TENANTS]: lifted.tables[TENANTS] ?? [] };
      const stale = run(handlerOf(c.fn), httpEvent(c.route, c.ask, { ...c.caller, paused: old.company_paused }), { tables: liftedWorld });
      expect.soft(answer(stale).status, `${c.route}: the old token is still refused (the window)`).toBe(403);
      const fresh = run(handlerOf(c.fn), httpEvent(c.route, c.ask, c.caller), { tables: liftedWorld });
      expect.soft([answer(fresh).status === 403 && answer(fresh).body?.error === 'Company paused', awsCalls(fresh.calls).length > 0], `${c.route}: the new token answers as before (reaches AWS)`).toEqual([false, true]);
    }
    const mods = answer(run(handlerOf('getCompanyModules'), httpEvent('GET /v1/company/modules', {}, HR), { tables: { ...emptyTables(), [TENANTS]: lifted.tables[TENANTS] ?? [] } })).body;
    expect.soft(mods, 'after lift, modules answer as before the pause').toEqual({ modules: MODS });
  });

  // ===================================================================================================== AC-A11 and AC-A12: permissions, untouched

  test('AC-A11 Permissions: the only new IAM lines are GetItem on the company list for the two sign-in triggers, redeemInvite, sendNotificationEmail and notifyHiringManagerOnHire, and sendNotificationEmail\'s role in the key list; no wildcard, no delete, no other role changed; the seed and logins for AC-A13', () => {
    once(); T(3);
    const base = baseCommit();
    if (landed(base)) test.skip(true, 'NH-395 is already in develop: this criterion judged its own merge (a later card changes these files for its own reasons).');
    const TF = (stack: string) => [...tfFiles(join(REPO, stack))];
    type Grant = string;
    /** role policy key -> sorted "Effect Action Resource" lines, read from Terraform text (the same parse for now and the base). */
    const grantsFrom = (files: { file: string; text: string }[]): Map<string, Grant[]> => {
      const out = new Map<string, Grant[]>();
      for (const f of files) {
        // ${...} inside a string would break the brace matching below: read it as $<...>.
        const text = stripComments(f.text).replace(/\$\{([^{}]*)\}/g, (_m, x: string) => `$<${x}>`);
        for (const m of text.matchAll(/resource\s+"aws_iam_role_policy"\s+"([^"]+)"\s*\{([\s\S]*?)\n\}/g)) {
          const key = `${f.file}:${m[1]}`;
          const body = m[2]!;
          const lines: string[] = [];
          for (const s of body.matchAll(/\{([^{}]*?Effect[^{}]*?)\}/g)) {
            const st = s[1]!;
            const eff = /Effect\s*=\s*"(\w+)"/.exec(st)?.[1] ?? '?';
            const actsRaw = /Action\s*=\s*(\[[^\]]*\]|"[^"]*")/.exec(st)?.[1] ?? '';
            const resRaw = /Resource\s*=\s*(\[[^\]]*\]|"[^"]*"|[A-Za-z0-9_.\[\]-]+)/.exec(st)?.[1] ?? '';
            const acts = [...actsRaw.matchAll(/"([^"]+)"/g)].map((x) => x[1]!);
            const res = resRaw.startsWith('[') ? [...resRaw.matchAll(/"([^"]+)"|([A-Za-z0-9_.-]+\.arn)/g)].map((x) => x[1] ?? x[2]!) : [resRaw.replace(/^"|"$/g, '')];
            for (const a of acts) for (const r of res) lines.push(`${eff} ${a} ${r}`);
          }
          out.set(key, lines.sort());
        }
      }
      return out;
    };
    const nowFiles = [...TF('infra'), ...TF('talent-flow-infra')].map((p) => ({ file: p.replace(REPO + '/', ''), text: readFileSync(p, 'utf8') }));
    const baseFiles = nowFiles.map((f) => ({ file: f.file, text: atBase(base, f.file) ?? '' }));
    const now = grantsFrom(nowFiles);
    const was = grantsFrom(baseFiles);
    const gained: string[] = [];
    const lost: string[] = [];
    for (const [k, v] of now) { const old = was.get(k) ?? []; for (const g of v.filter((x) => !old.includes(x))) gained.push(`${k} :: ${g}`); }
    for (const [k, v] of was) { const cur = now.get(k) ?? []; for (const g of v.filter((x) => !cur.includes(x))) lost.push(`${k} :: ${g}`); }
    expect.soft(lost, 'no IAM line is taken away').toEqual([]);
    const TENANTS_RES = /^(aws_dynamodb_table\.tenants\.arn|arn:aws:dynamodb:af-south-1:\$<var\.aws_account_id>:table\/\$<local\.tf_tenants_table>)$/;
    const allowedRole = /:(tenant_pre_token|pre_token_tenants|send_notification_email|redeem_invite|notify_hiring_manager_on_hire[A-Za-z0-9_]*|[a-z0-9_]*hm_it[a-z0-9_]*)$/;
    for (const g of gained) {
      const [key, line] = g.split(' :: ') as [string, string];
      const [eff, act, res] = line.split(' ');
      expect.soft(eff === 'Allow' && act === 'dynamodb:GetItem' && TENANTS_RES.test(res ?? ''), `${g}: only Allow dynamodb:GetItem on the company list`).toBe(true);
      expect.soft(allowedRole.test(key), `${g}: only on one of the five roles`).toBe(true);
    }
    const roleOf = (k: string) => (/tenant_pre_token/.test(k) ? 'tenantPreToken' : /pre_token_tenants/.test(k) ? 'TalentFlow pre-token' : /send_notification_email/.test(k) ? 'sendNotificationEmail' : /redeem_invite/.test(k) ? 'redeemInvite' : 'notifyHiringManagerOnHire');
    const gainedRoles = new Set(gained.map((g) => roleOf(g.split(' :: ')[0]!)));
    expect.soft([...gainedRoles].sort(), 'each of the five roles gains its GetItem line').toEqual(['TalentFlow pre-token', 'notifyHiringManagerOnHire', 'redeemInvite', 'sendNotificationEmail', 'tenantPreToken']);
    expect.soft(gained.length, 'exactly five new lines').toBe(5);
    for (const g of gained) expect.soft(g, 'no wildcard').not.toMatch(/\*/);
    // The key list gains exactly sendNotificationEmail's role.
    const keyList = (text: string) => [...(/dynamodb_read_role_arns\s*=\s*\[([\s\S]*?)\n\s*\]/.exec(stripComments(text))?.[1] ?? '').matchAll(/aws_iam_role\.([a-z0-9_]+)\.arn|"(arn:[^"]+)"/g)].map((m) => m[1] ?? m[2]!).sort();
    const kmsNow = keyList(readFileSync(join(REPO, 'infra', 'kms.tf'), 'utf8'));
    const kmsWas = keyList(atBase(base, 'infra/kms.tf') ?? '');
    expect.soft(kmsNow.filter((x) => !kmsWas.includes(x)), 'the key list gains sendNotificationEmail\'s role only').toEqual(['send_notification_email']);
    expect.soft(kmsWas.filter((x) => !kmsNow.includes(x)), 'and loses nothing').toEqual([]);
    // sendNotificationEmail is told which table holds the cards; no new function, route or table.
    const sne = blocks(TF('infra'), 'resource').find((b) => b.labels[0] === 'aws_lambda_function' && b.labels[1] === 'send_notification_email');
    expect.soft(/TENANTS_TABLE\s*=\s*aws_dynamodb_table\.tenants\.name/.test(stripComments(sne?.body ?? '')), 'sendNotificationEmail has TENANTS_TABLE').toBe(true);
    const count = (files: { text: string }[], kind: string) => files.reduce((n, f) => n + [...stripComments(f.text).matchAll(new RegExp(`resource\\s+"${kind}"`, 'g'))].length, 0);
    for (const kind of ['aws_lambda_function', 'aws_apigatewayv2_route', 'aws_dynamodb_table', 'aws_iam_role']) expect.soft(count(nowFiles, kind), `no new ${kind}`).toBe(count(baseFiles, kind));
    // The PR quotes the permission check's "functions read:" line (checked by the builder's PR; here: the check itself still runs).
    // The seed (AC-A13's data): a paused company with an HR and an employee login, kept PAUSED on every run; the two logins are loaded.
    const seed = readFileSync(join(REPO, 'scripts', 'ci', 'seed-dev.py'), 'utf8');
    const pausedId = /^PAUSED_TENANT_ID\s*=\s*"(ten_[0-9a-z]{26})"/m.exec(seed)?.[1];
    expect.soft(pausedId, 'seed-dev.py names PAUSED_TENANT_ID').toMatch(/^ten_[0-9a-z]{26}$/);
    expect.soft(seed.match(/"(ten_[0-9a-z]{26})"/g)?.filter((x) => x === `"${pausedId}"`).length, 'a company id of its own').toBe(1);
    for (const known of ['SECOND_TENANT_ID', 'WALK_TENANT_ID']) expect.soft(new RegExp(`^${known}\\s*=\\s*"${pausedId}"`, 'm').test(seed), `not the same as ${known}`).toBe(false);
    for (const p of ['"hr-paused"', '"employee-paused"']) expect.soft(seed.includes(p), `seed-dev.py has the ${p} login`).toBe(true);
    const logins = readFileSync(join(REPO, 'scripts', 'ci', 'load-e2e-logins.py'), 'utf8');
    expect.soft(/"hr-paused"\s*:\s*"E2E_HR_PAUSED"/.test(logins) && /"employee-paused"\s*:\s*"E2E_EMP_PAUSED"/.test(logins), 'load-e2e-logins.py loads E2E_HR_PAUSED and E2E_EMP_PAUSED').toBe(true);
    // The seed, run twice against NH-389's fake boto3 (a test or a person may have lifted it in between): the card is PAUSED with both
    // modules after each run, both logins have a Member row of that company, and one person of that company is written.
    const first = runSeed();
    expect(first.code, `the seed runs (${(first.stdout + first.stderr).slice(-600)})`).toBe(0);
    const lifted = clone(first.world);
    lifted.tables[SEED_TENANTS] = (lifted.tables[SEED_TENANTS] ?? []).map((r: any) => (r.pk?.S === `TENANT#${pausedId}` && r.sk?.S === 'PROFILE' ? { ...r, status: { S: 'ACTIVE' }, modules: { SS: ['onboarding'] } } : r));
    const secondRun = runSeed(lifted);
    for (const [what, o] of [['first run', first], ['a run after someone lifted it', secondRun]] as const) {
      const cardRow = seedCardOf(o, pausedId!);
      expect.soft([cardRow?.['status']?.S, moduleSet(cardRow)], `${what}: the paused company's card is PAUSED with Onboarding and Recruitment`).toEqual(['PAUSED', MODS]);
      const members = memberRows(o).filter((m) => m.tenant === pausedId).map((m) => m.sub).sort();
      expect.soft(members, `${what}: the hr-paused and employee-paused logins are its members`).toEqual([subOf('employee-paused'), subOf('hr-paused')].sort());
      expect.soft(employeesOf(o).filter((e) => tenantOfRow(e) === pausedId).length, `${what}: one person of the paused company`).toBe(1);
      for (const other of [SEED_B, SEED_C]) expect.soft(seedCardOf(o, other)?.['status']?.S, `${what}: company ${other} stays ACTIVE`).toBe('ACTIVE');
    }
  });

  test('AC-A12 Untouched: nothing changes under lambda/peopleDaily, lambda/recruitmentPrivacy, lambda/deleteLeaverChats, lambda/cognitoEmailSender, lambda/agentAuthorizer, infra/people-daily.tf', () => {
    once();
    const base = baseCommit();
    if (landed(base)) test.skip(true, 'NH-395 is already in develop: this criterion judged its own merge.');
    const paths = ['lambda/peopleDaily', 'lambda/recruitmentPrivacy', 'lambda/deleteLeaverChats', 'lambda/cognitoEmailSender', 'lambda/agentAuthorizer', 'infra/people-daily.tf'];
    const changed = git('diff', '--name-only', base, '--', ...paths).split('\n').filter(Boolean);
    const untracked = git('ls-files', '--others', '--exclude-standard', '--', ...paths).split('\n').filter(Boolean);
    expect([...changed, ...untracked], 'no file changed or added there').toEqual([]);
  });

  // ===================================================================================================== AC-A13: on pepla-dev

  test('AC-A13 @pepla-dev The seeded paused company\'s HR login signs in through the real trigger: company_paused "true"; PATCH a person 403 "Company paused" and unchanged; the list and export 200; /v1/company paused: true; candidates 403; company A\'s HR is not refused', async ({ page }, testInfo) => {
    test.skip(!ON_DEV, 'Runs on pepla-dev only: it needs the deployed triggers, the real card and the real permissions.');
    test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once per dev run, at desktop.');
    test.setTimeout(6 * 60_000);
    const env = (k: string): string => process.env[k] ?? '';
    const logins = { paused: { email: env('E2E_HR_PAUSED_EMAIL'), password: env('E2E_HR_PAUSED_PASSWORD') }, hrA: { email: env('E2E_HR_EMAIL'), password: env('E2E_HR_PASSWORD') } };
    for (const [k, v] of Object.entries(logins)) expect(v.email && v.password, `the ${k} login is loaded (load-e2e-logins.py)`).toBeTruthy();
    const { api, clientId, region } = devEnv();
    const tokenOfDev = async (l: { email: string; password: string }): Promise<string> => {
      const r = await page.request.post(`https://cognito-idp.${region}.amazonaws.com/`, {
        headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'AWSCognitoIdentityProviderService.InitiateAuth' },
        data: JSON.stringify({ AuthFlow: 'USER_PASSWORD_AUTH', ClientId: clientId, AuthParameters: { USERNAME: l.email, PASSWORD: l.password } }),
      });
      expect(r.status(), `${l.email.split('@')[0]} signs in at Cognito`).toBe(200);
      return ((await r.json()) as any).AuthenticationResult.IdToken as string;
    };
    const claimsOfJwt = (jwt: string): Record<string, unknown> => JSON.parse(Buffer.from(jwt.split('.')[1]!, 'base64url').toString('utf8'));
    const send = async (token: string, method: string, path: string, data?: unknown) => {
      const r = await page.request.fetch(`${api}${path}`, { method, headers: { Authorization: `Bearer ${token}`, ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) }, ...(data === undefined ? {} : { data }) });
      const text = await r.text().catch(() => '');
      let body: any = null; try { body = JSON.parse(text); } catch { /* not JSON */ }
      return { status: r.status(), body, text };
    };
    const t = await tokenOfDev(logins.paused);
    const c = claimsOfJwt(t);
    expect.soft(c['company_paused'], 'the paused company\'s HR token carries company_paused "true"').toBe('true');
    expect.soft(String(c['tenant_id'] ?? ''), 'and its company').toMatch(/^ten_[0-9a-z]{26}$/);
    const list = await send(t, 'GET', '/v1/people');
    expect.soft(list.status, `GET /v1/people: 200 (${list.text.slice(0, 200)})`).toBe(200);
    const exp = await send(t, 'GET', '/v1/people/export');
    expect.soft(exp.status, 'GET /v1/people/export: 200').toBe(200);
    const someone = (list.body?.people ?? [])[0];
    expect(someone?.person_id, 'the paused company has a person to look at (seed)').toBeTruthy();
    const before = await send(t, 'GET', `/v1/people/${someone.person_id}`);
    expect.soft(before.status, 'the record reads 200').toBe(200);
    const patch = await send(t, 'PATCH', `/v1/people/${someone.person_id}`, { expected_version: before.body?.person?.version, set: { preferred_name: 'NH395-REFUSED' } });
    expect.soft([patch.status, patch.body], 'PATCH /v1/people/{id}: 403 Company paused').toEqual([403, PAUSED_ANSWER]);
    const again = await send(t, 'GET', `/v1/people/${someone.person_id}`);
    expect.soft(again.text, 'the record is unchanged on a re-read').toBe(before.text);
    const company = await send(t, 'GET', '/v1/company');
    expect.soft([company.status, company.body?.paused], 'GET /v1/company says paused: true').toEqual([200, true]);
    // Child lock nh-395.3: GET /v1/candidates is a route of the TalentFlow API (talent-flow-infra/talent-flow-apigateway.tf), not of the employees API
    // that `send` calls, which answers 404 for it. The call goes to pepla-web's talentFlowApiUrl, as rec-16 AC-7 (d) does.
    const appEnv = readFileSync(join(REPO, 'pepla-web', 'src', 'environments', 'environment.ts'), 'utf8');
    const tfApi = (/talentFlowApiUrl\s*:\s*['"`]([^'"`]+)['"`]/.exec(appEnv)?.[1] ?? '').replace(/\/+$/, '').replace(/\/v1$/, '');
    expect(tfApi, 'pepla-web\'s talentFlowApiUrl points at pepla-dev\'s TalentFlow API').toMatch(/^https:\/\/[^/]+\.execute-api\./);
    const candsRes = await page.request.fetch(`${tfApi}/v1/candidates`, { method: 'GET', headers: { Authorization: `Bearer ${t}` } });
    const cands = { status: candsRes.status(), text: await candsRes.text().catch(() => '') };
    expect.soft(cands.status, `GET /v1/candidates on the TalentFlow API: 403 (${cands.text.slice(0, 200)})`).toBe(403);
    const a = await tokenOfDev(logins.hrA);
    expect.soft(claimsOfJwt(a)['company_paused'], 'company A\'s HR token carries no mark').toBeUndefined();
    const aList = await send(a, 'GET', '/v1/people');
    expect.soft(aList.status, 'company A\'s HR is not refused').toBe(200);
    const aCompany = await send(a, 'GET', '/v1/company');
    expect.soft(aCompany.body?.paused, 'company A is not paused').toBe(false);
  });

  // Lock check round 1, F-1 (standing line 11): the two email senders become readers of the encrypted company list. A refused read (IAM or the PII key)
  // makes modulesOf answer [] and every email stops silently, which no fake can show. This proves the read on pepla-dev.
  test('AC-A14 @pepla-dev The email senders can read company A\'s card on pepla-dev: an upload by the employee login reaches sendNotificationEmail past the company check (its test-employee line), with no "Company off" or "Modules read failed" line for company A; notifyHiringManagerOnHire logs no COMPANY_OFF for company A, and rec-16 AC-7 (d) still proves its email goes out', async ({ page }, testInfo) => {
    // The hiring manager IT email: rec-16 AC-7 (d) (locked, @pepla-dev) accepts the seeded offer and needs the guard row SENT within 60 seconds.
    // notifyHiringManagerOnHire checks the company before it writes that row (AC-A9), so a refused card read turns rec-16 AC-7 (d) red.
    // This part runs everywhere: it keeps that test as it is.
    const rec16 = readFileSync(join(__dirname, 'rec-16.spec.ts'), 'utf8');
    const at = rec16.indexOf("test('AC-7 (d) pepla-dev: accepting the seeded REC-16 offer");
    expect(at, 'rec-16 AC-7 (d) is still there').toBeGreaterThan(-1);
    const body = rec16.slice(at, rec16.indexOf('\n  });', at));
    expect(body, 'it runs on pepla-dev').toContain('@pepla-dev');
    expect(body, 'it accepts the seeded offer').toMatch(/answer: 'ACCEPTED'/);
    expect(body, 'and needs the guard row SENT within 60 seconds').toMatch(/expect\(g\?\.\['status'\], `within 60 seconds of the accept the guard row is SENT[^`]*`\)\.toBe\('SENT'\);/);
    expect(body, 'reading the guard row for no longer than 60 seconds').toMatch(/while \(Date\.now\(\) - accepted_at < 60_000\)/);

    test.skip(!ON_DEV, 'The rest runs on pepla-dev only: it needs the deployed senders, the real card, IAM and the PII key.');
    test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once per dev run, at desktop (it uploads a document).');
    test.setTimeout(9 * 60_000);
    const env = (k: string): string => process.env[k] ?? '';
    const emp = { email: env('E2E_EMP_EMAIL'), password: env('E2E_EMP_PASSWORD') };
    expect(emp.email && emp.password, 'the employee login is loaded (load-e2e-logins.py)').toBeTruthy();
    const { docApi, clientId, region } = devEnv();
    const r = await page.request.post(`https://cognito-idp.${region}.amazonaws.com/`, {
      headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'AWSCognitoIdentityProviderService.InitiateAuth' },
      data: JSON.stringify({ AuthFlow: 'USER_PASSWORD_AUTH', ClientId: clientId, AuthParameters: { USERNAME: emp.email, PASSWORD: emp.password } }),
    });
    expect(r.status(), 'the employee login signs in at Cognito').toBe(200);
    const token = ((await r.json()) as any).AuthenticationResult.IdToken as string;
    const claims = JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString('utf8')) as Record<string, unknown>;
    const companyA = String(claims['tenant_id'] ?? '');
    const employeeId = String(claims['custom:employee_id'] ?? '');
    expect(companyA, 'the employee login carries company A').toMatch(/^ten_[0-9a-z]{26}$/);
    expect(claims['company_paused'], 'company A is not paused').toBeUndefined();
    expect(employeeId, 'and its employee id').not.toBe('');

    // One upload: processDocumentOCR raises document.waiting, which goes to sendNotificationEmail. The employee login is a test employee
    // (blackhole address), so past the company check it writes "HR email skipped: test employee" and sends nothing.
    const from = Date.now() - 30_000;
    const link = await page.request.post(`${docApi}/v1/employees/${encodeURIComponent(employeeId)}/documents/upload-url`, {
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      data: { documentType: 'BANK_CONFIRMATION', fileName: 'nh395-sender-check.pdf', contentType: 'application/pdf' },
    });
    expect(link.status(), `the employee login gets an upload link (${(await link.text()).slice(0, 200)})`).toBe(200);
    const { url } = (await link.json()) as { url: string };
    const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n% NH-395 sender check\n'), Buffer.alloc(1024, 32), Buffer.from('\n%%EOF\n')]);
    const put = await page.request.put(url, { headers: { 'Content-Type': 'application/pdf' }, data: pdf });
    expect(put.ok(), `the test PDF uploads (${put.status()})`).toBe(true);

    /** Log lines of a dev log group since `from` (the dev run's AWS sign-in reads logs, as int-03 AC-4 does). */
    const read = (group: string, since: number, extra: string[] = []): string[] => {
      const out: string[] = [];
      let next: string | undefined;
      do {
        const raw = execFileSync('aws', ['logs', 'filter-log-events', '--region', region, '--log-group-name', group, '--start-time', String(since), ...extra, ...(next ? ['--next-token', next] : []), '--output', 'json'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
        const pageOf = JSON.parse(raw) as { events?: { message: string }[]; nextToken?: string };
        out.push(...(pageOf.events ?? []).map((e) => e.message));
        next = pageOf.nextToken;
      } while (next);
      return out;
    };
    const EMAIL = '/aws/lambda/sendNotificationEmail';
    // The logs arrive late: wait at most 6 minutes for the line past the company check. No line means red, never green.
    const until = Date.now() + 6 * 60_000;
    let past: string | undefined;
    while (!past && Date.now() < until) {
      past = read(EMAIL, from, ['--filter-pattern', '"HR email skipped: test employee"']).find((l) => l.includes(employeeId));
      if (!past) await page.waitForTimeout(15_000);
    }
    expect(past, 'within 6 minutes sendNotificationEmail got past the company check for the upload (its "HR email skipped: test employee" line)').toBeTruthy();
    const lines = read(EMAIL, from);
    expect(lines.filter((l) => /Company off; nothing sent/.test(l) && l.includes(companyA)), 'sendNotificationEmail: no "Company off; nothing sent" line for company A').toEqual([]);
    expect(lines.filter((l) => /Modules read failed/.test(l) && l.includes(companyA)), 'sendNotificationEmail: no "Modules read failed" line for company A (a refused card read or key)').toEqual([]);

    // The hiring manager sender in the same dev run: no COMPANY_OFF and no failed card read for company A in the last two hours.
    const hm = read('/aws/lambda/notifyHiringManagerOnHire', Date.now() - 2 * 60 * 60_000);
    expect(hm.filter((l) => /COMPANY_OFF/.test(l) && l.includes(companyA)), 'notifyHiringManagerOnHire: no COMPANY_OFF line for company A').toEqual([]);
    expect(hm.filter((l) => /Modules read failed/.test(l) && l.includes(companyA)), 'notifyHiringManagerOnHire: no "Modules read failed" line for company A').toEqual([]);
  });
});
