import { expect, test, type TestInfo } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  A, B, DEV_ACCOUNT, E, EXPECTED_A, EXPECTED_B, FOUNDING, LINK_FILE, MAIL, P, PROD_ACCOUNT, REPO, SECRET, SUB, SUBS, SCRIPT_FILE, TABLE, TABLE_PROD, TENANTS, TENANTS_PROD,
  av, copyOfScript, employee, explainWorld, linkModule, member, postAuth, profile, reportOf, runExplain, signInEvent, sts, tables, thandiWorld, unmarshall,
  type Call, type Out, type Run, type Tables,
} from './support/nh-449/world';
import { GOLDEN } from './support/nh-449/golden';

/**
 * NH-449 step A · every reason a sign-in is not tied to its person is written down, and a read-only report says how many people each
 * reason holds back. Spec: onboarding-cards/specs/NH-449.md (spec check passed in two rounds). Lock acceptance-lock/nh-449. Red card.
 * The test writer's pins (the spec names behaviour, not every name) are T-449.1 to T-449.7 in cards/nh-449.md.
 *
 * No screen: every test runs once, at 1280 (the phone copy skips). AC-1 and AC-2 run the real cognitoPostAuth handler in a fresh Node process
 * against nh-368's stand-ins; AC-3 and AC-4 run the real report script the same way (support/nh-449/fake-aws: nh-368's copy, and by_company
 * answers only what Terraform projects into it, which does not include user_sub). There is no dev test in step A (the spec says so).
 * Nothing here calls AWS, Cognito, Postmark or any AI. Step B's link (lock nh-449-link) is not tested here.
 */

const once = (testInfo: TestInfo) => test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
const fieldsOf = (l: Call): Record<string, unknown> => ((l.extra as unknown[] | undefined)?.[0] ?? {}) as Record<string, unknown>;
const reasonLines = (r: Run) => r.logs.filter((l) => 'reason' in fieldsOf(l));
const thandi = (verified: string | boolean = 'true', email = SECRET.email) => signInEvent(SUB.thandi, email, verified);
/** Every value that may never be in a log line or in the report: addresses, sign-in ids, names, phone, last four, the ciphertext. */
const FORBIDDEN = [SECRET.email, SECRET.emailCaps, SECRET.first, SECRET.last, SECRET.phone, SECRET.last4, SECRET.idCt, 'someone.else@sunbird-planted.example', ...Object.values(SUB)].map((s) => s.toLowerCase());
const leaks = (text: string) => FORBIDDEN.filter((f) => text.toLowerCase().includes(f));
const REASON_WORDS = ['companies', 'rows', 'no_email', 'no_member', 'member_error', 'two_rows', 'no_employee_row', 'no_employee_id', 'unverified', 'conflict', 'no_person', 'already', 'mismatch', 'status', 'signin_taken', 'time', 'none_found', 'ambiguous', 'changed', 'error'];

type Scenario = { key: string; what: string; event: ReturnType<typeof thandi>; world: Tables; extra?: Record<string, unknown>; message: RegExp; reason: string; company?: string; person?: boolean; level?: string };
const two = () => { const t = thandiWorld(); t['employees']!.push(employee(E.twin1)); return t; };
const taken = () => { const t = thandiWorld(); t[TABLE]!.push(profile(A, E.other, { work_email: 'other@sunbird-planted.example', user_sub: SUB.thandi })); return t; };
const noMember = () => { const t = thandiWorld(); t[TENANTS] = []; return t; };
const SCENARIOS: Scenario[] = [
  { key: 'no_email', what: 'the sign-in carries no address', event: signInEvent(SUB.thandi, '', 'true') as any, world: thandiWorld(), message: /No email found in trigger event/, reason: 'no_email' },
  { key: 'no_member', what: 'no Member row, legacy rule off', event: thandi(), world: noMember(), message: /^Post sign-in skipped$/, reason: 'no_member' },
  { key: 'member_error', what: 'the Member read fails', event: thandi(), world: thandiWorld(), extra: { fail: { service: 'dynamodb', ops: ['Query'], nth: 2, message: 'planted failure', name: 'ProvisionedThroughputExceededException' } }, message: /^Post sign-in skipped$/, reason: 'member_error' },
  { key: 'two_rows', what: 'two employees rows share the address', event: thandi(), world: two(), message: /More than one employee row has this address/, reason: 'two_rows', company: A },
  { key: 'no_employee_row', what: 'no employees row', event: thandi(), world: tables({ employees: [], tenants: [member(SUB.thandi, A)], core: [profile(A, E.thandi)], tf: [] }), message: /No Naleko employee record found/, reason: 'no_employee_row', company: A },
  { key: 'no_employee_row_b', what: 'no employees row, a sign-in of company B', event: signInEvent(SUB.bee, SECRET.email, 'true') as any, world: tables({ employees: [], tenants: [member(SUB.bee, B), member(SUB.thandi, A)], core: [profile(A, E.thandi)], tf: [] }), message: /No Naleko employee record found/, reason: 'no_employee_row', company: B },
  { key: 'no_employee_id', what: 'the employees row has no employee_id', event: thandi(), world: tables({ employees: [employee(E.thandi, { employee_id: undefined })], tenants: [member(SUB.thandi, A)], core: [profile(A, E.thandi)], tf: [] }), message: /^PERSON_LINK_SKIPPED$/, reason: 'no_employee_id', company: A },
  { key: 'unverified', what: 'the address is not verified', event: thandi('false'), world: thandiWorld(), message: /^PERSON_LINK_SKIPPED$/, reason: 'unverified', company: A, person: true },
  { key: 'mismatch_address', what: 'the PROFILE has another address', event: thandi(), world: thandiWorld({ prof: { work_email: 'someone.else@sunbird-planted.example' } }), message: /^PERSON_LINK_SKIPPED$/, reason: 'mismatch', company: A, person: true },
  { key: 'mismatch_id', what: 'the PROFILE has another employee id', event: thandi(), world: thandiWorld({ prof: { employee_id: E.other } }), message: /^PERSON_LINK_SKIPPED$/, reason: 'mismatch', company: A, person: true },
  { key: 'conflict', what: 'the PROFILE already holds another sign-in', event: thandi(), world: thandiWorld({ prof: { user_sub: SUB.other } }), message: /^PERSON_LINK_CONFLICT$/, reason: 'conflict', company: A, person: true, level: 'warn' },
  { key: 'no_person', what: 'no PROFILE at that key', event: thandi(), world: thandiWorld({ prof: null }), message: /^PERSON_LINK_SKIPPED$/, reason: 'no_person', company: A, person: true },
  { key: 'already', what: 'already tied to this sign-in', event: thandi(), world: thandiWorld({ prof: { user_sub: SUB.thandi } }), message: /^PERSON_LINK_SKIPPED$/, reason: 'already', company: A, person: true },
  { key: 'status', what: 'the person has LEFT', event: thandi(), world: thandiWorld({ prof: { status: 'LEFT' } }), message: /^PERSON_LINK_SKIPPED$/, reason: 'status', company: A, person: true },
  { key: 'signin_taken', what: 'another PROFILE of the company holds this sign-in', event: thandi(), world: taken(), message: /^PERSON_LINK_SKIPPED$/, reason: 'signin_taken', company: A, person: true },
  { key: 'time', what: 'under 3.5 s left', event: thandi(), world: thandiWorld(), extra: { context: { remaining: 3400 } }, message: /^PERSON_LINK_SKIPPED$/, reason: 'time', company: A, person: true },
  { key: 'changed', what: 'the PROFILE changes between the read and the write', event: thandi(), world: thandiWorld(), extra: { raceBeforeWrite: { table: TABLE, match: { sk: { S: 'PROFILE' } }, replace: profile(A, E.thandi, { work_email: 'moved@sunbird-planted.example' }) } }, message: /^PERSON_LINK_SKIPPED$/, reason: 'changed', company: A, person: true },
  { key: 'error', what: 'the PROFILE read fails', event: thandi(), world: thandiWorld(), extra: { coreFaults: [{ op: 'GetItem', name: 'AccessDeniedException' }] }, message: /^PERSON_LINK_FAILED$/, reason: 'error', company: A, person: true, level: 'error' },
];
/** Child lock nh-449.1: the scenarios that end the old route, after which step B asks by_work_email once. */
const THEN_BY_WORK_EMAIL = ['no_employee_row', 'no_employee_row_b', 'no_employee_id'];
const runScenario = (s: Scenario): Run => postAuth(s.event, s.world, s.extra as any);

test.describe('NH-449 step A · every reason a sign-in is not tied is written down, and a report counts them', () => {
  // ---------------------------------------------------------------- AC-1 Every skip names its reason

  test('AC-1 Every skip or refusal in the sign-in step logs one line with a reason from the one list, the company and person where known, and never an address, sign-in id or name; message texts stay; the sub is gone from "Post sign-in skipped"', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(8 * 60_000);
    const m = await linkModule();
    const list = (m['LINK_REASONS'] ?? []) as string[];
    expect(list, 'people-link.mjs exports LINK_REASONS, the one list (D-449.11)').toEqual(expect.arrayContaining(REASON_WORDS));
    expect(new Set(list).size, 'and no word twice').toBe(list.length);
    for (const s of SCENARIOS) {
      const r = runScenario(s);
      expect.soft(r.error, `${s.what}: the trigger throws nothing`).toBeUndefined();
      const said = reasonLines(r);
      // Child lock nh-449.1 (NH-449 step B, 27 Dec 2026): with no usable employees row the story goes on, by work email. That route writes one line of
      // its own after this one; in these worlds nobody carries a work email key, so it finds nobody. nh-449-link.spec.ts judges the route itself.
      const next = THEN_BY_WORK_EMAIL.includes(s.key) ? said.splice(1) : [];
      if (THEN_BY_WORK_EMAIL.includes(s.key)) expect.soft(next.map((l) => `${l.message} ${fieldsOf(l)['reason']}`), `${s.what}: then the work email lookup, which finds nobody`).toEqual(['PERSON_LINK_SKIPPED none_found']);
      const lines = said;
      expect.soft(lines.length, `${s.what}: exactly one log line carries a reason (${lines.map((l) => `${l.message}`).join(' | ')})`).toBe(1);
      const l = lines[0];
      if (!l) continue;
      expect.soft(String(l.message), `${s.what}: the message text is the one the older tests grep`).toMatch(s.message);
      expect.soft(fieldsOf(l)['reason'], `${s.what}: the reason`).toBe(s.reason);
      expect.soft(list, `${s.what}: the reason is a word of the one list`).toContain(String(fieldsOf(l)['reason']));
      if (s.level) expect.soft(l.level, `${s.what}: logged as ${s.level}`).toBe(s.level);
      if (s.company) expect.soft(fieldsOf(l)['tenantId'], `${s.what}: the company is the sign-in's own`).toBe(s.company);
      if (s.person) expect.soft(fieldsOf(l)['personId'], `${s.what}: the person id (never a name)`).toBe(E.thandi);
      for (const bad of ['sub', 'email', 'address', 'name', 'first_name', 'last_name', 'phone', 'userName']) expect.soft(Object.keys(fieldsOf(l)), `${s.what}: the line has no field called ${bad}`).not.toContain(bad);
      expect.soft(leaks(JSON.stringify(r.logs)), `${s.what}: no log line of the whole run holds an address, sign-in id, name, phone or number`).toEqual([]);
    }
    // The happy path names no reason at all, and still leaks nothing.
    const ok = postAuth(thandi(), thandiWorld());
    expect.soft(reasonLines(ok).map((l) => l.message), 'a sign-in that is tied logs no reason line').toEqual([]);
    expect.soft(ok.logs.filter((l) => /^PERSON_LINKED$/.test(String(l.message))).length, 'and still logs PERSON_LINKED once').toBe(1);
    expect.soft(leaks(JSON.stringify(ok.logs)), 'and no line of it holds an address, sign-in id, name, phone or number').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-2 Nothing else moves

  test('AC-2 Apart from log fields the same world gives the same writes as before: no new write, no new read; the log fields are only the allowed ones', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(8 * 60_000);
    const ALLOWED = ['tenantId', 'personId', 'reason', 'errorName', 'step', 'currentStage', 'employeeId', 'userId', 'triggerSource'];
    const tally = (r: Run, pred: (op: string) => boolean) => {
      const out: Record<string, number> = {};
      for (const c of r.calls.filter((x) => x.service === 'dynamodb' && pred(String(x.op)))) { const k = `${c.table}:${c.op}`; out[k] = (out[k] ?? 0) + 1; }
      return out;
    };
    const isWrite = (op: string) => /^(PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems)$/.test(op);
    for (const s of [...SCENARIOS, { key: 'happy', what: 'a first sign-in that links', event: thandi(), world: thandiWorld() } as Scenario]) {
      const r = runScenario(s);
      const golden = (GOLDEN as Record<string, { writes: Record<string, number>; reads: Record<string, number> }>)[s.key];
      expect(golden, `${s.key}: the test has a golden answer`).toBeDefined();
      expect.soft(tally(r, isWrite), `${s.what}: the same writes as before this card`).toEqual(golden!.writes);
      const reads = tally(r, (op) => !isWrite(op));
      const more: Record<string, number> = THEN_BY_WORK_EMAIL.includes(s.key) ? { [`${TABLE}:Query`]: 1 } : {}; // child lock nh-449.1: step B's one lookup
      for (const [k, n] of Object.entries(reads)) expect.soft(n, `${s.what}: no new read (${k})`).toBeLessThanOrEqual((golden!.reads[k] ?? 0) + (more[k] ?? 0));
      for (const l of r.logs) expect.soft(Object.keys(fieldsOf(l)).filter((k) => !ALLOWED.includes(k)), `${s.what}: "${l.message}" carries only allowed fields`).toEqual([]);
    }
  });

  // ---------------------------------------------------------------- AC-3 The report script

  test('AC-3 The report: read-only, per company counts, never Cognito, reads each person\'s PROFILE once, one by_company Query per company with pages followed, company B kept apart, no name, address, sign-in id or id in the output', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(6 * 60_000);
    const w = explainWorld();
    const before = JSON.stringify(w.tables);
    const out = runExplain(['--env', 'dev'], { ...w, queryPageSize: 4 }, FOUNDING);
    expect(out.code, `exits 0 (${out.stderr.slice(-400)} ${out.stdout.slice(-300)})`).toBe(0);
    const rep = reportOf(out.stdout);
    expect.soft(rep.companies[1], 'company 1: every count, zeros included').toEqual(EXPECTED_A);
    expect.soft(rep.companies[2], 'company 2: its own people only (the same addresses in company 1 are not counted here, nor the other way round)').toEqual(EXPECTED_B);
    expect.soft(Object.keys(rep.companies).sort(), 'two companies, numbered from 1').toEqual(['1', '2']);
    expect.soft(rep.other, 'the only other line is "companies: 2"').toEqual(['companies: 2']);
    expect.soft(out.writes, 'no write of any kind').toEqual([]);
    expect.soft(JSON.stringify(out.tables), 'the tables are exactly as they were').toBe(before);
    expect.soft([...new Set(out.dynamo.map((c) => c.op))].sort(), 'only Scan, Query and GetItem were sent').toEqual(['GetItem', 'Query', 'Scan']);
    expect.soft(out.calls.filter((c) => /cognito|ses|postmark|bedrock|textract|http/i.test(String(c.service))).map((c) => c.service), 'Cognito, email and AI are never touched').toEqual([]);
    const core = out.dynamo.filter((c) => c.table === TABLE);
    expect.soft(core.filter((c) => c.op === 'Query' && c.input?.IndexName === 'by_company' && !c.input?.ExclusiveStartKey).length, 'one by_company Query per company (the later pages follow the key)').toBe(2);
    expect.soft(core.filter((c) => c.op === 'Query' && c.input?.IndexName === 'by_company' && c.input?.ExclusiveStartKey).length, 'the pages after the first were followed').toBeGreaterThan(0);
    expect.soft(core.filter((c) => c.op === 'GetItem').length, 'each person\'s PROFILE is read once (14 + 4), because by_company does not carry user_sub').toBe(18);
    expect.soft(core.filter((c) => c.op === 'Scan').length, 'the people table is never scanned').toBe(0);
    expect.soft(leaks(out.all), 'no address, sign-in id, name, phone or number in anything the script printed').toEqual([]);
    const ids = [A, B, ...Object.values(P), ...Object.values(SUBS), ...Object.values(E)];
    expect.soft(ids.filter((x) => out.all.includes(x)), 'no company id, person id or sign-in id in anything the script printed').toEqual([]);
    expect.soft(Object.values(SECRET).concat(['person.tied@planted-explain.example']).filter((x) => out.all.includes(x)), 'no planted value').toEqual([]);
    expect.soft(/@/.test(out.stdout), 'no address-shaped text on stdout').toBe(false);

    // The same answer on a second run (nothing it does changes anything).
    const again = runExplain(['--env', 'dev'], { ...w, queryPageSize: 4 }, FOUNDING);
    expect.soft(reportOf(again.stdout), 'a second run says the same').toEqual(rep);

    // T-449.8: an old employees row with no company is the founding company's and nobody else's (the rule the link script uses). Without the setting it is nobody's.
    const noFounding = runExplain(['--env', 'dev'], { ...w, queryPageSize: 4 });
    expect.soft(noFounding.code, 'without LEGACY_TENANT_ID the report still runs').toBe(0);
    expect.soft(reportOf(noFounding.stdout).companies[1]?.['no_employee_row'], 'with no founding company set, a row with no company is no one\'s: its person has no row').toBe(EXPECTED_A.no_employee_row + 1);
    expect.soft(reportOf(noFounding.stdout).companies[2]?.['no_employee_row'], 'and company B is as before').toBe(EXPECTED_B.no_employee_row);

    // Arguments and the account guard: nothing is read when it refuses.
    const none = (what: string, o: Out, code = 2) => { expect.soft(o.code, `${what}: exit ${code}`).toBe(code); expect.soft(o.dynamo, `${what}: nothing read, nothing written`).toEqual([]); expect.soft(o.stdout.trim(), `${what}: no report`).toBe(''); };
    none('no --env', runExplain([], { ...w }));
    none('--env staging', runExplain(['--env', 'staging'], { ...w }));
    none('--apply is not a thing here', runExplain(['--env', 'dev', '--apply'], { ...w }));
    none('--check is not a thing here', runExplain(['--env', 'dev', '--check'], { ...w }));
    none('an unknown argument', runExplain(['--env', 'dev', '--everything'], { ...w }));
    none('prod without --prod-account', runExplain(['--env', 'prod'], { ...w, sts: sts(PROD_ACCOUNT) }));
    none('prod with the wrong --prod-account', runExplain(['--env', 'prod', '--prod-account', DEV_ACCOUNT], { ...w, sts: sts(PROD_ACCOUNT) }));
    none('--env dev on a prod login', runExplain(['--env', 'dev'], { ...w, sts: sts(PROD_ACCOUNT) }));
    none('--env prod on a dev login', runExplain(['--env', 'prod', '--prod-account', PROD_ACCOUNT], { ...w, sts: sts(DEV_ACCOUNT) }));
    none('--env prod and the account cannot be checked', runExplain(['--env', 'prod', '--prod-account', PROD_ACCOUNT], { ...w, stsFails: true }));

    // On prod it reads the prod tables and only those.
    const prodWorld: Tables = { ...w.tables, [TABLE]: [], [TENANTS]: [], [TABLE_PROD]: w.tables[TABLE]!, [TENANTS_PROD]: w.tables[TENANTS]! };
    const prod = runExplain(['--env', 'prod', '--prod-account', PROD_ACCOUNT], { tables: prodWorld, sts: sts(PROD_ACCOUNT), queryPageSize: 4 }, FOUNDING);
    expect.soft(prod.code, `prod run exits 0 (${prod.stderr.slice(-300)})`).toBe(0);
    expect.soft(reportOf(prod.stdout).companies[1], 'prod: the same counts from the prod tables').toEqual(EXPECTED_A);
    expect.soft(prod.dynamo.map((c) => c.table).filter((t) => t && !/prod|^employees$/.test(String(t))), 'prod: no call names a dev table').toEqual([]);
    expect.soft(prod.writes, 'prod: no write').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-4 Reasons are the code's

  test('AC-4 The report\'s reason names come from the one list in people-link.mjs, not a copy; decideLink answers only with words of the list', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(4 * 60_000);
    const m = await linkModule();
    const list = (m['LINK_REASONS'] ?? []) as string[];
    const STRUCTURE = ['people', 'with_work_email', 'tied', 'no_work_email', 'two_people_one_address'];
    const w = explainWorld();
    const out = runExplain(['--env', 'dev'], { ...w, queryPageSize: 4 }, FOUNDING);
    const printed = new Set(Object.values(reportOf(out.stdout).companies).flatMap((c) => Object.keys(c)));
    const reasons = [...printed].filter((l) => !STRUCTURE.includes(l));
    expect.soft(reasons.sort(), 'the report holds exactly the five cause names of the spec').toEqual(['no_employee_id', 'no_employee_row', 'signin_taken', 'status', 'two_rows']);
    expect.soft(reasons.filter((r) => !list.includes(r)), 'every one of them is a word of LINK_REASONS').toEqual([]);

    // Not a copy: take a word out of the list in a copy of the files and the report no longer prints it (or refuses to run).
    const control = runExplain(['--env', 'dev'], { ...w, queryPageSize: 4 }, FOUNDING, copyOfScript((s) => s));
    expect.soft(Object.values(reportOf(control.stdout).companies).some((c) => 'signin_taken' in c), 'control: the copy of the files prints signin_taken').toBe(true);
    for (const word of ['signin_taken', 'two_rows']) {
      const edited = copyOfScript((s) => {
        const next = s.replace(new RegExp(`'${word}',\\s*`), '');
        if (next === s) throw new Error(`test setup: ${word} is not in LINK_REASONS in people-link.mjs`);
        return next;
      });
      const o = runExplain(['--env', 'dev'], { ...w, queryPageSize: 4 }, FOUNDING, edited);
      const still = o.code === 0 && Object.values(reportOf(o.stdout).companies).some((c) => word in c);
      expect.soft(still, `with ${word} taken out of the list the report does not go on printing it`).toBe(false);
    }

    // decideLink answers only with words of the list.
    const good = { sub: SUB.thandi, email: SECRET.email, emailVerified: 'true', tenantId: A, companies: 1, rowsWithAddress: 1, employeeRow: { employee_id: E.thandi }, profile: { tenant_id: A, kind: 'PROFILE', work_email: SECRET.emailCaps, employee_id: E.thandi, status: 'NEW' }, bySignin: [] as unknown[] };
    const refusals: Record<string, unknown>[] = [
      { companies: 2 }, { sub: '' }, { emailVerified: 'false' }, { rowsWithAddress: 2 }, { employeeRow: undefined, rowsWithAddress: 0 }, { employeeRow: { employee_id: undefined } },
      { employeeRow: { employee_id: E.thandi, user_sub: SUB.other } }, { profile: undefined }, { profile: { ...good.profile, user_sub: SUB.thandi } }, { profile: { ...good.profile, user_sub: SUB.other } },
      { profile: { ...good.profile, work_email: 'x@y.example' } }, { profile: { ...good.profile, employee_id: E.other } }, { profile: { ...good.profile, status: 'LEFT' } },
      { bySignin: [{ pk: { S: `TENANT#${A}#PERSON#${E.other}` }, sk: { S: 'PROFILE' } }] },
    ];
    for (const over of refusals) {
      const d = m['decideLink']({ ...good, ...over });
      expect.soft(d?.link, `decideLink refuses ${JSON.stringify(Object.keys(over))}`).toBe(false);
      expect.soft(list, `decideLink's word ${d?.reason} is in the list`).toContain(d?.reason);
    }
    expect.soft(m['decideLink'](good), 'and still links the good case').toEqual({ link: true });
    // The word list is read by the handler too: nothing it logs is outside it (AC-1 checks each line); the file itself is the only place the words are written.
    const handler = readFileSync(join(REPO, 'lambda', 'cognitoPostAuth', 'index.mjs'), 'utf8');
    expect.soft(handler.includes('people-link.mjs'), 'the handler already imports the module that holds the list').toBe(true);
    expect.soft(readFileSync(LINK_FILE, 'utf8').match(/export const LINK_REASONS/g)?.length, 'one list, written once').toBe(1);
  });
});
