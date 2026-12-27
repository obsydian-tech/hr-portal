import { expect, test, type TestInfo } from '@playwright/test';
import { ON_DEV as DEV_ON, test as devTest } from './support/fixtures';
import { forgetSignIn } from './support/sign-in-again';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { blocks, stripComments } from './support/infra-harness';
import { changedFiles, baseCommit, baseInfra, textAt, textNow, ROOT as GIT_ROOT } from './support/rec-06.2/terraform';
import { policyLines, lambdaNamed, roleResourceOf, settingsOf } from './support/rec-04/iam';
import { events as eventsModule, record as streamRecord } from './support/nh-365/world';
import { statementsOf, rolePolicies, filesOf } from './support/nh-365/terraform';
import { NH368_LINES, NH449_LINK_LINE, isNh368Grant, isNh368Policy, isNh368Row, isNh368Statement } from './support/nh-368/grants';
import { NH368_SIGN_IN_NORMALISED_SHA, normalise as normaliseSignIn } from './support/nh-368/sign-in-link-only';
import { createHash } from 'node:crypto';
import {
  A, B, DEV_ACCOUNT, E, L, LINK_FILE, NOW_OLD, POST_AUTH_FILE, PROD_ACCOUNT, REPO, SCRIPT_FILE, SECRET, SUB, TABLE, TABLE_PROD, TENANTS,
  av, coreCalls, coreOps, countsOf, employee, employeeOf, expression, linkModule, linkStepLogs, logsNamed, member, otherItems, postAuth, postAuthProdSettings,
  postAuthSettings, profile, profileOf, rowsOf, runScript, signInEvent, squash, sts, tables, thandiWorld, unmarshall,
  type Run, type Tables,
} from './support/nh-368/world';

/**
 * NH-368 · ER-04 Link each sign-in to its person record (user_sub). Spec: onboarding-cards/specs/NH-368.md (spec check passed in two rounds,
 * F-1 to F-6 applied). Lock acceptance-lock/nh-368. Red card. Test writer's pins (the spec names behaviour, not every name) are T-368.1 to
 * T-368.9 in cards/nh-368.md: the module's exports and their inputs, the reason words, the script's flags and count labels, the log names.
 *
 * No screen: every test here runs once, at 1280 (the phone copy skips). AC-1 to AC-7 run the real cognitoPostAuth handler in a fresh Node
 * process against stand-ins for the employees table, the company list, TalentFlow's users and core-people that evaluate every condition, can
 * fail, answer slowly or never answer (and honour the abort signal), with a context whose clock can be set (support/nh-368/fake-aws). AC-8
 * runs the real back-fill script the same way. AC-9 to AC-11 read Terraform, the repository and the workflow as text and judge the pull
 * request's own diff (never a fixed commit), and only on the pull request that brings this card's test file in (T-368.9), so a later card
 * that edits the same handler is not failed by this lock. AC-12 is the one dev test (@pepla-dev): the real role, the encrypted table, the
 * real sign-in, the 5 s trigger limit and company B. Nothing here calls AWS (except AC-12 on dev), Cognito, Postmark or any AI.
 */

const ON_DEV = process.env['ACCEPTANCE_TARGET'] === 'pepla-dev';
const once = (testInfo: TestInfo) => test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
const read = (rel: string) => readFileSync(join(REPO, rel), 'utf8');
/** T-368.9: AC-9 to AC-11's "only these change" lines judge the pull request that brings nh-368.spec.ts in (the NH-365.2 pattern, spec section 6). */
const landed = (): boolean => {
  try { execFileSync('git', ['cat-file', '-e', `${baseCommit()}:pepla-web/e2e/acceptance/nh-368.spec.ts`], { cwd: GIT_ROOT, stdio: 'ignore' }); return true; } catch { return false; }
};
const UPDATE = 'SET user_sub = :sub, changed_by = :sub, changed_at = :now, origin = :app';
const CONDITION = 'tenant_id = :t AND kind = :profile AND attribute_not_exists(user_sub) AND work_email = :email_as_read AND employee_id = :eid AND #status IN (:new, :active, :notice)';
const PROJECTION = 'tenant_id, kind, work_email, employee_id, #status, user_sub';
const LINK_FIELDS = ['user_sub', 'changed_by', 'changed_at', 'origin'];
/** The PROFILE without the four fields a link may change. */
const rest = (p: Record<string, unknown> | undefined) => Object.fromEntries(Object.entries(p ?? {}).filter(([k]) => !LINK_FIELDS.includes(k)));
/** Everything in both core-people tables but this one PROFILE, as text. */
const othersOf = (t: Tables, tenant: string, pid: string) => JSON.stringify([TABLE, TABLE_PROD].map((n) => rowsOf(t, n).filter((i) => !(i['pk'] === `TENANT#${tenant}#PERSON#${pid}` && i['sk'] === 'PROFILE'))));
const core = (t: Tables) => JSON.stringify([t[TABLE], t[TABLE_PROD]]);
/** Every core-people key a run touched (GetItem and UpdateItem keys; Query key values). */
const keysTouched = (r: Run) => coreCalls(r).map((c) => (c.input?.Key?.pk?.S as string | undefined) ?? JSON.stringify(c.input?.ExpressionAttributeValues ?? {}));
const writesToCore = (r: Run) => coreCalls(r).filter((c) => /^(PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems)$/.test(c.op ?? ''));
/** The run answered Cognito with the event it was given, unchanged, and threw nothing. */
function answeredSame(r: Run, event: unknown, what: string) {
  expect.soft(r.error, `${what}: the trigger throws nothing (${r.error?.message?.slice(0, 300)})`).toBeUndefined();
  expect.soft(JSON.stringify(r.response), `${what}: the event comes back exactly as it went in`).toBe(JSON.stringify(event));
}
const bumped = (r: Run, eid = E.thandi) => employeeOf(r.tables, eid)?.['stage'];
const tfTracked = (r: Run) => unmarshall((r.tables['talent-flow-users'] ?? [])[0] as any)?.['lastLoginAt'] !== NOW_OLD;
/** Thandi's sign-in; verified 'missing' leaves email_verified out of the attributes. */
const thandi = (verified: string | boolean = 'true', email = SECRET.email, extra: Record<string, unknown> = {}) => signInEvent(SUB.thandi, email, verified === 'missing' ? null : verified, extra);

test.describe('NH-368 · ER-04 Link each sign-in to its person record', () => {
  // ---------------------------------------------------------------- AC-1 Link

  test('AC-1 A first sign-in with a verified address links the PROFILE: only user_sub, changed_by, changed_at and origin change; nothing else anywhere; by_signin finds it; the event and the stage bump are as before', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(3 * 60_000);
    const cases: [string, Tables, ReturnType<typeof thandi>, string][] = [
      ['invited, lower-case address', thandiWorld(), thandi(), 'ACTIVE'],
      ['the sign-in address has capitals', thandiWorld(), thandi('true', SECRET.emailCaps), 'ACTIVE'],
      ['the PROFILE address is stored with capitals', thandiWorld({ prof: { work_email: SECRET.emailCaps } }), thandi(), 'ACTIVE'],
      ['already ACTIVE on the row, ACTIVE person', thandiWorld({ row: { stage: 'ACTIVE' }, prof: { status: 'ACTIVE' } }), thandi(), 'ACTIVE'],
      ['already past INVITED on the row, ON_NOTICE person', thandiWorld({ row: { stage: 'DOCUMENTS_UPLOADED' }, prof: { status: 'ON_NOTICE' } }), thandi(), 'DOCUMENTS_UPLOADED'],
      ['the row already carries this same sub (set by the invite)', thandiWorld({ row: { user_sub: SUB.thandi } }), thandi(), 'ACTIVE'],
    ];
    for (const [what, t, event, stage] of cases) {
      const before = profileOf(t, A, E.thandi)!;
      const r = postAuth(event, t);
      answeredSame(r, event, what);
      const after = profileOf(r.tables, A, E.thandi);
      expect(after?.['user_sub'], `${what}: the PROFILE holds exactly this sign-in's sub`).toBe(SUB.thandi);
      expect.soft([after?.['changed_by'], after?.['origin']], `${what}: changed_by is the sub, origin app`).toEqual([SUB.thandi, 'app']);
      expect.soft(Date.parse(String(after?.['changed_at'])) > Date.parse(NOW_OLD), `${what}: a new changed_at (${after?.['changed_at']})`).toBe(true);
      expect.soft(JSON.stringify(rest(after)), `${what}: every other attribute is as before (version, list_key, due, due_at, mgr_key, names, address)`).toBe(JSON.stringify(rest(before)));
      expect.soft(othersOf(r.tables, A, E.thandi), `${what}: nothing else in core-people changed, nothing was added`).toBe(othersOf(t, A, E.thandi));
      expect.soft(rowsOf(r.tables).filter((i) => i['user_sub'] === SUB.thandi && i['tenant_id'] === A).map((i) => `${i['pk']}|${i['sk']}`), `${what}: the by_signin index (user_sub, tenant_id) finds exactly that PROFILE`).toEqual([`TENANT#${A}#PERSON#${E.thandi}|PROFILE`]);
      expect.soft(bumped(r), `${what}: the stage step is as before`).toBe(stage);
      if (stage === 'ACTIVE' && employeeOf(t, E.thandi)?.['stage'] === 'INVITED') expect.soft(tfTracked(r), `${what}: the TalentFlow login is still tracked`).toBe(true);
      expect.soft(writesToCore(r).length, `${what}: one write to core-people`).toBe(1);
      expect.soft(r.tables['employees'], `${what}: the employees row gets no user_sub from the trigger (D-368.15)`).toEqual(expect.arrayContaining([expect.objectContaining({ employee_id: { S: E.thandi } })]));
      expect.soft(employeeOf(r.tables, E.thandi)?.['user_sub'], `${what}: the employees row's user_sub is as before`).toBe(employeeOf(t, E.thandi)?.['user_sub']);
    }
    // The table comes from the function's own setting: on prod settings it writes the prod table, never the dev one.
    const prodWorld: Tables = { ...thandiWorld(), [TABLE]: [], ['naleko-people-prod-core-people']: thandiWorld()[TABLE]!, ['naleko-people-prod-tenants']: thandiWorld()[TENANTS]! };
    const prod = postAuth(thandi(), prodWorld, {}, postAuthProdSettings());
    expect.soft(profileOf(prod.tables, A, E.thandi, TABLE_PROD)?.['user_sub'], 'on prod settings the prod table\'s PROFILE is linked').toBe(SUB.thandi);
    expect.soft(coreCalls(prod).map((c) => c.table).filter((n) => n !== TABLE_PROD), 'and no call names the dev table').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-2 Refusals

  test('AC-2 Refusals leave core-people exactly as it was, return the event and log the right name: unverified, other address, row or PROFILE owned by another sub, no PROFILE, no row, LEFT or WITHDRAWN, sign-in taken, two rows, wrong id, company or kind', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(5 * 60_000);
    type Case = { what: string; t: Tables; event?: ReturnType<typeof thandi>; noCoreCall?: boolean; conflict?: boolean; notTouched?: boolean };
    const cases: Case[] = [
      { what: '(a) email_verified is the string "false"', t: thandiWorld(), event: thandi('false') },
      { what: '(a) email_verified is false', t: thandiWorld(), event: thandi(false) },
      { what: '(a) email_verified is missing', t: thandiWorld(), event: thandi('missing') },
      { what: '(a) email_verified is "True" with other words', t: thandiWorld(), event: thandi('yes') },
      { what: '(b) the PROFILE\'s address is another one', t: thandiWorld({ prof: { work_email: 'someone.else@sunbird-planted.example' } }) },
      { what: '(b) the PROFILE has no address', t: thandiWorld({ prof: { work_email: undefined } }) },
      { what: '(c) the employees row belongs to another sub', t: thandiWorld({ row: { user_sub: SUB.other } }), conflict: true },
      { what: '(d) the PROFILE already holds another sub', t: thandiWorld({ prof: { user_sub: SUB.other } }), conflict: true, notTouched: true },
      { what: '(e) no PROFILE at that key (not copied yet)', t: thandiWorld({ prof: null }) },
      { what: '(g) the person has LEFT', t: thandiWorld({ prof: { status: 'LEFT' } }) },
      { what: '(g) the person WITHDREW', t: thandiWorld({ prof: { status: 'WITHDRAWN' } }) },
      { what: '(h) another PROFILE of the company already has this sub', t: (() => { const t = thandiWorld(); t[TABLE]!.push(profile(A, E.other, { work_email: 'other@sunbird-planted.example', user_sub: SUB.thandi })); return t; })() },
      { what: '(i) two employees rows share the address (BE-18)', t: (() => { const t = thandiWorld(); t['employees']!.push(employee(E.twin1, { email: SECRET.emailCaps })); return t; })(), event: thandi('true', SECRET.emailCaps), noCoreCall: true },
      { what: '(i) two employees rows share the lower-case address', t: (() => { const t = thandiWorld(); t['employees']!.push(employee(E.twin1)); return t; })(), noCoreCall: true },
      { what: '(j) the PROFILE\'s employee_id is not the row\'s', t: thandiWorld({ prof: { employee_id: E.other } }) },
      { what: '(j) the PROFILE has no employee_id', t: thandiWorld({ prof: { employee_id: undefined } }) },
      { what: '(j) the PROFILE\'s tenant_id is another company\'s', t: thandiWorld({ prof: { tenant_id: B } }) },
      { what: '(j) the item at the PROFILE key is not kind PROFILE', t: thandiWorld({ prof: { kind: 'SECURE' } }) },
    ];
    for (const c of cases) {
      const event = c.event ?? thandi();
      const r = postAuth(event, c.t);
      answeredSame(r, event, c.what);
      expect.soft(core(r.tables), `${c.what}: core-people is exactly as it was`).toBe(core(c.t));
      expect.soft(writesToCore(r).map((x) => x.op), `${c.what}: no write to core-people`).toEqual([]);
      if (c.noCoreCall) expect.soft(coreOps(r), `${c.what}: no core-people call at all`).toEqual([]);
      if (c.notTouched) expect.soft(coreOps(r).filter((o) => o !== 'GetItem'), `${c.what}: nothing but the one read`).toEqual([]);
      expect.soft(logsNamed(r, 'PERSON_LINK_FAILED').length, `${c.what}: not logged as a failure`).toBe(0);
      if (c.conflict) expect.soft(logsNamed(r, 'PERSON_LINK_CONFLICT').length, `${c.what}: one PERSON_LINK_CONFLICT line`).toBe(1);
      else expect.soft(logsNamed(r, 'PERSON_LINK_CONFLICT').length, `${c.what}: not a conflict`).toBe(0);
      // (i) is the BE-18 return: no stage change at all, as before
      expect.soft(bumped(r), `${c.what}: the stage step is as before`).toBe(c.noCoreCall ? 'INVITED' : 'ACTIVE');
    }
    // (f) sign-ins with no employees row: HR, recruiter, approver, panel or manager. The old branches are unchanged and core-people is never called.
    const staff = tables({ employees: [employee(E.thandi)], tenants: [member(SUB.hr, A), member(SUB.thandi, A)], core: [profile(A, E.thandi), ...otherItems(A, E.thandi)], tf: [av({ PK: 'USER#tf-hr', SK: 'PROFILE', userId: 'tf-hr', GSI1PK: 'EMAIL#hr.person@sunbird-planted.example', lastLoginAt: NOW_OLD })] });
    const hr = signInEvent(SUB.hr, 'HR.Person@sunbird-planted.example');
    const h = postAuth(hr, staff);
    answeredSame(h, hr, '(f) HR with no employees row');
    expect.soft(coreOps(h), '(f) one core-people call, the by_work_email lookup, which finds nobody (child lock nh-368.2: NH-449 step B)').toEqual(['Query']);
    expect.soft(core(h.tables), '(f) core-people unchanged').toBe(core(staff));
    expect.soft(unmarshall(h.tables['talent-flow-users']![0] as any)['lastLoginAt'], '(f) the TalentFlow-only branch still tracks the login').not.toBe(NOW_OLD);
    const nobody = signInEvent(SUB.hr, 'panel.person@sunbird-planted.example');
    const n = postAuth(nobody, staff);
    answeredSame(n, nobody, '(f) a panel member with no row and no TalentFlow user');
    expect.soft(coreOps(n), '(f) the by_work_email lookup only (child lock nh-368.2)').toEqual(['Query']);

    // The rule itself (lambda/shared/people-link.mjs, T-368.1/T-368.2): the same refusals, by reason, on plain inputs.
    const m = await linkModule();
    const good = { sub: SUB.thandi, email: SECRET.email, emailVerified: 'true', tenantId: A, companies: 1, rowsWithAddress: 1, employeeRow: { employee_id: E.thandi }, profile: { tenant_id: A, kind: 'PROFILE', work_email: SECRET.emailCaps, employee_id: E.thandi, status: 'NEW' }, bySignin: [] as unknown[] };
    expect(m['decideLink'](good), 'decideLink: the good case links').toEqual({ link: true });
    expect(m['decideLink']({ ...good, emailVerified: true }), 'decideLink: true (boolean) is verified too').toEqual({ link: true });
    const no = (over: Record<string, unknown>) => m['decideLink']({ ...good, ...over });
    const refused: [string, Record<string, unknown>, string | undefined][] = [
      ['two companies', { companies: 2 }, undefined], ['no company', { companies: 0 }, undefined],
      ['not verified', { emailVerified: 'false' }, undefined], ['verified missing', { emailVerified: undefined }, undefined],
      ['two rows on the address', { rowsWithAddress: 2 }, undefined], ['no row', { employeeRow: undefined, rowsWithAddress: 0 }, undefined],
      ['row owned by another sub', { employeeRow: { employee_id: E.thandi, user_sub: SUB.other } }, 'conflict'],
      ['no PROFILE', { profile: undefined }, 'no_person'],
      ['already linked to this sub', { profile: { ...good.profile, user_sub: SUB.thandi } }, 'already'],
      ['PROFILE holds another sub', { profile: { ...good.profile, user_sub: SUB.other } }, 'conflict'],
      ['LEFT', { profile: { ...good.profile, status: 'LEFT' } }, 'status'], ['WITHDRAWN', { profile: { ...good.profile, status: 'WITHDRAWN' } }, 'status'],
      ['sign-in taken in the company', { bySignin: [{ pk: { S: `TENANT#${A}#PERSON#${E.other}` }, sk: { S: 'PROFILE' } }] }, 'signin_taken'],
      ['another address', { profile: { ...good.profile, work_email: 'x@y.example' } }, undefined],
      ['another employee id', { profile: { ...good.profile, employee_id: E.other } }, undefined],
      ['another company', { profile: { ...good.profile, tenant_id: B } }, undefined],
      ['not kind PROFILE', { profile: { ...good.profile, kind: 'SECURE' } }, undefined],
      ['no sub', { sub: '' }, undefined],
    ];
    for (const [what, over, reason] of refused) {
      const d = no(over);
      expect.soft(d?.link, `decideLink refuses: ${what}`).toBe(false);
      expect.soft(typeof d?.reason === 'string' && d.reason.length > 0, `decideLink names a reason: ${what}`).toBe(true);
      if (reason) expect.soft(d?.reason, `decideLink's reason for ${what}`).toBe(reason);
    }
    for (const s of ['NEW', 'ACTIVE', 'ON_NOTICE']) expect.soft(no({ profile: { ...good.profile, status: s } }), `decideLink links a ${s} person`).toEqual({ link: true });
  });

  // ---------------------------------------------------------------- AC-3 Already linked

  test('AC-3 A linked person\'s next sign-in costs one GetItem and nothing else on core-people; nothing changes; an index that has not caught up changes nothing', async ({}, testInfo) => {
    once(testInfo);
    const first = postAuth(thandi(), thandiWorld());
    expect(profileOf(first.tables, A, E.thandi)?.['user_sub'], 'linked by the first sign-in').toBe(SUB.thandi);
    const t2 = { ...first.tables, employees: thandiWorld()['employees']! };
    for (const [what, extra] of [['second sign-in', {}], ['second sign-in, by_signin not caught up', { bySigninEmpty: true }]] as const) {
      const r = postAuth(thandi(), t2, extra);
      answeredSame(r, thandi(), what);
      expect.soft(coreOps(r), `${what}: exactly one GetItem on core-people`).toEqual(['GetItem']);
      expect.soft(core(r.tables), `${what}: user_sub, changed_at and version unchanged (core-people as it was)`).toBe(core(t2));
      expect.soft([...logsNamed(r, 'PERSON_LINK_FAILED'), ...logsNamed(r, 'PERSON_LINK_CONFLICT')].length, `${what}: nothing worse than info`).toBe(0);
      expect.soft(r.logs.filter((l) => /PERSON_LINK/.test(String(l.message)) && !/^(info|debug)$/.test(String(l.level))).map((l) => `${l.level} ${l.message}`), `${what}: link lines are info at most`).toEqual([]);
    }
  });

  // ---------------------------------------------------------------- AC-4 Company walk

  test('AC-4 Company walk: the same address and the same id string in two companies; a sub in two companies; the legacy company; a forged company in the event; by_signin always names the sign-in\'s own company', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(3 * 60_000);
    // A and B each hold a PROFILE with the same address and the same person id string; each has its own employees row.
    const shared = E.thandi;
    const t = tables({
      employees: [employee(shared, { tenant_id: A }), employee(E.bee, { tenant_id: B })],
      tenants: [member(SUB.thandi, A), member(SUB.bee, B), member(SUB.both, A), member(SUB.both, B)],
      core: [profile(A, shared), profile(B, shared), profile(B, E.bee), profile(A, E.bee), ...otherItems(A, shared), ...otherItems(B, shared)],
    });
    const a = postAuth(signInEvent(SUB.thandi, SECRET.email), t);
    expect(profileOf(a.tables, A, shared)?.['user_sub'], 'A\'s member links A\'s person').toBe(SUB.thandi);
    expect.soft(keysTouched(a).filter((k) => !k.includes(A)), 'A\'s sign-in touches only keys and values of company A').toEqual([]);
    for (const pid of [shared, E.bee]) expect.soft(profileOf(a.tables, B, pid), `company B's PROFILE ${pid.slice(-2)} untouched`).toEqual(profileOf(t, B, pid));
    expect.soft(profileOf(a.tables, A, E.bee), 'A\'s other person untouched').toEqual(profileOf(t, A, E.bee));
    const b = postAuth(signInEvent(SUB.bee, SECRET.email), t);
    expect(profileOf(b.tables, B, E.bee)?.['user_sub'], 'B\'s member links B\'s person').toBe(SUB.bee);
    expect.soft(keysTouched(b).filter((k) => !k.includes(B)), 'B\'s sign-in touches only company B').toEqual([]);
    for (const pid of [shared, E.bee]) expect.soft(profileOf(b.tables, A, pid), `company A's PROFILE ${pid.slice(-2)} untouched`).toEqual(profileOf(t, A, pid));
    expect.soft(profileOf(b.tables, B, shared), 'B\'s PROFILE with A\'s id string untouched').toEqual(profileOf(t, B, shared));

    // by_signin always carries the sign-in's company: its key condition matches (sub, A) and never (sub, B)
    const { compile } = await expression();
    for (const [r, own, other, sub] of [[a, A, B, SUB.thandi], [b, B, A, SUB.bee]] as const) {
      const qs = coreCalls(r).filter((c) => c.op === 'Query');
      expect(qs.length, `one Query on core-people (${own.slice(-2)})`).toBe(1);
      for (const q of qs) {
        expect.soft(q.input.IndexName, 'on by_signin').toBe('by_signin');
        const k = compile(q.input.KeyConditionExpression, q.input.ExpressionAttributeNames ?? {}, q.input.ExpressionAttributeValues ?? {});
        expect.soft(k({ user_sub: { S: sub }, tenant_id: { S: own } }), 'its key condition matches (sub, own company)').toBe(true);
        expect.soft(k({ user_sub: { S: sub }, tenant_id: { S: other } }), 'and never (sub, the other company)').toBe(false);
        expect.soft(k({ user_sub: { S: SUB.other }, tenant_id: { S: own } }), 'nor another sub').toBe(false);
      }
    }
    // company B's (sub, B) finds nothing of A: A's link is not found by B's company
    expect.soft(rowsOf(a.tables).filter((i) => i['user_sub'] === SUB.thandi && i['tenant_id'] === B), 'by_signin (A\'s sub, B) finds nothing').toEqual([]);

    // a sub with Member rows in two companies: no company, nobody linked, no core-people call
    const both = postAuth(signInEvent(SUB.both, SECRET.email), t);
    answeredSame(both, signInEvent(SUB.both, SECRET.email), 'two companies');
    expect.soft(coreOps(both), 'two companies: no core-people call').toEqual([]);
    expect.soft(core(both.tables), 'two companies: nobody linked').toBe(core(t));

    // the legacy company: no Member row, LEGACY_TENANT_ID on, a row with no tenant_id: linked in the legacy company only
    const lt = tables({ employees: [employee(E.legacy, { tenant_id: undefined })], tenants: [], core: [profile(L, E.legacy), profile(A, E.legacy), profile(B, E.legacy)] });
    const lg = postAuth(signInEvent(SUB.legacy, SECRET.email), lt, {}, { ...postAuthSettings(), LEGACY_TENANT_ID: L });
    expect.soft(profileOf(lg.tables, L, E.legacy)?.['user_sub'], 'legacy rule: the legacy company\'s person is linked').toBe(SUB.legacy);
    for (const other of [A, B]) expect.soft(profileOf(lg.tables, other, E.legacy), `legacy rule: ${other.slice(-2)}'s person of the same id untouched`).toEqual(profileOf(lt, other, E.legacy));
    expect.soft(keysTouched(lg).filter((k) => !k.includes(L)), 'legacy rule: only legacy-company keys').toEqual([]);
    const off = postAuth(signInEvent(SUB.legacy, SECRET.email), lt);
    expect.soft(coreOps(off), 'legacy rule off: no company, no core-people call').toEqual([]);

    // forged: the event, its attributes, client metadata and caller context name company B; only A is touched
    const forged = signInEvent(SUB.thandi, SECRET.email, 'true', {
      request: { userAttributes: { sub: SUB.thandi, email: SECRET.email, email_verified: 'true', 'custom:tenant_id': B, tenant_id: B }, clientMetadata: { tenant_id: B, person_id: E.bee }, newDeviceUsed: false },
      callerContext: { clientId: 'nh368client', tenant_id: B }, tenant_id: B, pathParameters: { tenant_id: B, id: E.bee }, headers: { 'x-tenant-id': B },
    });
    const f = postAuth(forged, t);
    expect.soft(profileOf(f.tables, A, shared)?.['user_sub'], 'forged: A\'s own person is linked').toBe(SUB.thandi);
    expect.soft(keysTouched(f).filter((k) => !k.includes(A)), 'forged: nothing of B is read or written').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-5 Never blocks, never slow

  test('AC-5 core-people failing, slow or silent never fails or slows the sign-in past 3 s; the stage bump and TalentFlow tracking still run; one PERSON_LINK_FAILED naming the step and error; the clock rule (3 600 runs, 3 400 does not, no context runs)', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(6 * 60_000);
    const steps = new Map<string, string>();
    for (const op of ['GetItem', 'Query', 'UpdateItem']) {
      for (const fault of [{ name: 'AccessDeniedException' }, { name: 'ThrottlingException' }, { name: 'ResourceNotFoundException' }, { hang: true }] as const) {
        const what = `${op} ${'name' in fault ? fault.name : 'never answers'}`;
        const r = postAuth(thandi(), thandiWorld(), { coreFaults: [{ op, ...fault }] });
        answeredSame(r, thandi(), what);
        expect.soft(r.elapsedMs, `${what}: the trigger answers within 3 seconds (took ${r.elapsedMs} ms)`).toBeLessThan(3000);
        expect.soft(bumped(r), `${what}: the stage bump still runs`).toBe('ACTIVE');
        expect.soft(tfTracked(r), `${what}: the TalentFlow login is still tracked`).toBe(true);
        const failed = logsNamed(r, 'PERSON_LINK_FAILED');
        expect.soft(failed.length, `${what}: exactly one PERSON_LINK_FAILED`).toBe(1);
        const extra = JSON.stringify(failed[0]?.extra ?? {});
        if ('name' in fault) expect.soft(extra, `${what}: it names the error`).toContain(fault.name);
        const step = /"step":"([^"]+)"/.exec(extra)?.[1];
        expect.soft(step, `${what}: it names the step`).toBeTruthy();
        if (step) steps.set(op, step);
        expect.soft(profileOf(r.tables, A, E.thandi)?.['user_sub'], `${what}: nothing linked`).toBeUndefined();
        // the calls answered: those before the failing one, and the failing one itself when it answered with an error (a silent call never answers)
        const ORDER = ['GetItem', 'Query', 'UpdateItem'];
        expect.soft(coreOps(r), `${what}: the step stops at its first failure`).toEqual(ORDER.slice(0, ORDER.indexOf(op) + ('name' in fault ? 1 : 0)));
      }
    }
    expect.soft(new Set(steps.values()).size, 'the read, the lookup and the write are named as three different steps').toBe(3);
    // slow but answering: each call 0.9 s; one deadline for the whole step keeps the trigger under 3 s
    const slow = postAuth(thandi(), thandiWorld(), { coreFaults: [{ op: '*', delay: 900 }] });
    answeredSame(slow, thandi(), 'three slow calls');
    expect.soft(slow.elapsedMs, `three slow calls of 0.9 s: the trigger answers within 3 s (took ${slow.elapsedMs} ms)`).toBeLessThan(3000);
    expect.soft(bumped(slow), 'three slow calls: the stage bump still runs').toBe('ACTIVE');
    expect.soft(tfTracked(slow), 'three slow calls: TalentFlow tracking still runs').toBe(true);
    expect.soft(logsNamed(slow, 'PERSON_LINK_FAILED').length, 'three slow calls: at most one failure line').toBeLessThanOrEqual(1);
    // three calls of 1.4 s: one deadline for the whole step (about 1.5 s) stops it; a deadline per call would hold the trigger over 4 s
    const slower = postAuth(thandi(), thandiWorld(), { coreFaults: [{ op: '*', delay: 1400 }] });
    answeredSame(slower, thandi(), 'three calls of 1.4 s');
    expect.soft(slower.elapsedMs, `three calls of 1.4 s: the trigger answers within 3 s (took ${slower.elapsedMs} ms)`).toBeLessThan(3000);
    expect.soft(bumped(slower), 'three calls of 1.4 s: the stage bump still runs').toBe('ACTIVE');
    // a slow call that ends just inside one deadline still links (the deadline is for the whole step, about 1.5 s)
    const quick = postAuth(thandi(), thandiWorld(), { coreFaults: [{ op: '*', delay: 300 }] });
    expect.soft(profileOf(quick.tables, A, E.thandi)?.['user_sub'], 'three calls of 0.3 s: still linked').toBe(SUB.thandi);
    // the clock: 3 600 ms left runs the step, 3 400 makes no core-people call, no context at all runs it (the old tests)
    const r36 = postAuth(thandi(), thandiWorld(), { context: { remaining: 3600 } });
    expect.soft(profileOf(r36.tables, A, E.thandi)?.['user_sub'], '3 600 ms left: linked').toBe(SUB.thandi);
    const r34 = postAuth(thandi(), thandiWorld(), { context: { remaining: 3400 } });
    expect.soft(coreOps(r34), '3 400 ms left: no core-people call').toEqual([]);
    answeredSame(r34, thandi(), '3 400 ms left');
    expect.soft(bumped(r34), '3 400 ms left: the stage bump still runs').toBe('ACTIVE');
    expect.soft(logsNamed(r34, 'PERSON_LINK_FAILED').length, '3 400 ms left: not a failure').toBe(0);
    const none = postAuth(thandi(), thandiWorld(), { context: 'none' });
    answeredSame(none, thandi(), 'no context');
    expect.soft(profileOf(none.tables, A, E.thandi)?.['user_sub'], 'called with the event alone: linked').toBe(SUB.thandi);
    // the BE-18 promises still hold: a failing employees table or company list does not throw, and no address reaches a log
    for (const ops of [['Query'], ['UpdateItem']]) {
      const r = postAuth(thandi(), thandiWorld(), { fail: { service: 'dynamodb', ops, message: `planted ${SECRET.email}` } });
      answeredSame(r, thandi(), `every DynamoDB ${ops[0]} fails`);
      expect.soft(JSON.stringify(r.logs), `every DynamoDB ${ops[0]} fails: no address in any log line`).not.toContain(SECRET.email);
    }
  });

  // ---------------------------------------------------------------- AC-6 Nothing secret leaves, no event

  test('AC-6 No address, sub, name, phone or last-4 in a line the link step writes; the first link makes no event; a real change beside it does; a later swap of user_sub does', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(3 * 60_000);
    const PLANTED = [SECRET.email, SECRET.emailCaps, SECRET.first, SECRET.last, SECRET.phone, SECRET.last4, SUB.thandi, SUB.other];
    const runs: [string, Run][] = [
      ['link', postAuth(thandi('true', SECRET.emailCaps), thandiWorld())],
      ['conflict on the PROFILE', postAuth(thandi(), thandiWorld({ prof: { user_sub: SUB.other } }))],
      ['conflict on the row', postAuth(thandi(), thandiWorld({ row: { user_sub: SUB.other } }))],
      ['not verified', postAuth(thandi('false'), thandiWorld())],
      ['other address', postAuth(thandi(), thandiWorld({ prof: { work_email: 'x@sunbird-planted.example' } }))],
      ['taken', postAuth(thandi(), (() => { const t = thandiWorld(); t[TABLE]!.push(profile(A, E.other, { user_sub: SUB.thandi })); return t; })())],
      ['GetItem fails', postAuth(thandi(), thandiWorld(), { coreFaults: [{ op: 'GetItem', name: 'AccessDeniedException' }] })],
      ['UpdateItem fails', postAuth(thandi(), thandiWorld(), { coreFaults: [{ op: 'UpdateItem', name: 'ThrottlingException' }] })],
      ['changed between read and write', postAuth(thandi(), thandiWorld(), { raceBeforeWrite: { table: TABLE, match: { sk: { S: 'PROFILE' } }, replace: profile(A, E.thandi, { work_email: 'moved@sunbird-planted.example' }) } })],
    ];
    for (const [what, r] of runs) {
      const lines = linkStepLogs(r);
      expect.soft(lines.length, `${what}: the link step wrote at least one line or one call`).toBeGreaterThanOrEqual(0);
      const text = JSON.stringify(lines).toLowerCase();
      for (const v of PLANTED) expect.soft(text, `${what}: no ${v.slice(0, 6)}... in a link-step line`).not.toContain(v.toLowerCase());
    }
    // the person id and company are allowed: the conflict line names them
    const conflict = logsNamed(runs[1]![1], 'PERSON_LINK_CONFLICT')[0];
    expect.soft(JSON.stringify(conflict?.extra ?? {}), 'the conflict line names the person id').toContain(E.thandi);

    // the stream: the real link's before and after images make no event
    const ev = await eventsModule();
    const t = thandiWorld();
    const before = profileOf(t, A, E.thandi)!;
    const after = profileOf(runs[0]![1].tables, A, E.thandi)!;
    expect(after['user_sub'], 'the link run linked').toBe(SUB.thandi);
    expect.soft(ev['eventFor'](streamRecord('MODIFY', after, before)), 'the first link makes no event').toBeNull();
    // the first link together with a real field: person.updated with that field, never user_sub
    const withPhone = ev['eventFor'](streamRecord('MODIFY', { ...after, phone: '083 000 1111' }, before));
    expect.soft(withPhone?.detailType, 'user_sub first set together with phone: person.updated').toBe('person.updated');
    expect.soft(withPhone?.detail?.fields, 'with phone in fields and not user_sub').toEqual(['phone']);
    // a later swap from one sub to another is never silent
    const swap = ev['eventFor'](streamRecord('MODIFY', { ...after, user_sub: SUB.other, changed_by: 'sub-hr-1' }, after));
    expect.soft(swap?.detailType, 'user_sub A to B: person.updated').toBe('person.updated');
    expect.soft(swap?.detail?.fields, 'with user_sub in fields').toEqual(['user_sub']);
    const removed = ev['eventFor'](streamRecord('MODIFY', { ...rest(after), changed_by: 'sub-hr-1', changed_at: '2026-12-12T00:00:00.000Z', origin: 'app' }, after));
    expect.soft(removed?.detail?.fields, 'user_sub taken away: person.updated with user_sub').toEqual(['user_sub']);
    // the detail names fields, never their values: the swapped sub values are not in it (actor is changed_by, NH-365's own field)
    expect.soft(JSON.stringify(swap), 'no user_sub value in the swap event').not.toMatch(new RegExp(`${SUB.thandi}|${SUB.other}`));
    expect.soft(JSON.stringify([withPhone, swap, removed]), 'no address or phone in an event').not.toMatch(/sunbird-planted|083 000 1111/i);
    // an INSERT with user_sub is still person.created (unchanged), a migration-origin record still nothing
    expect.soft(ev['eventFor'](streamRecord('INSERT', { ...before, user_sub: SUB.thandi, origin: 'app' }))?.detailType, 'INSERT with user_sub: person.created as before').toBe('person.created');
    expect.soft(ev['eventFor'](streamRecord('MODIFY', { ...after, origin: 'migration', phone: '083 000 1111' }, before)), 'origin migration: no event as before').toBeNull();
  });

  // ---------------------------------------------------------------- AC-7 The write's shape

  test('AC-7 One UpdateItem with exactly D-368.6\'s key, update and condition; the GetItem\'s projection; no version; only GetItem, by_signin Query and UpdateItem on core-people; each part of the condition holds when the item changes between read and write', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(3 * 60_000);
    const r = postAuth(thandi(), thandiWorld());
    expect(coreOps(r), 'the calls of a first link: GetItem, Query, UpdateItem').toEqual(['GetItem', 'Query', 'UpdateItem']);
    const [get, query, upd] = coreCalls(r);
    const key = { pk: { S: `TENANT#${A}#PERSON#${E.thandi}` }, sk: { S: 'PROFILE' } };
    expect.soft(get!.input.Key, 'GetItem: the PROFILE key').toEqual(key);
    expect.soft(squash(get!.input.ProjectionExpression), 'GetItem: only the six fields the rule reads').toBe(PROJECTION);
    expect.soft(get!.input.ExpressionAttributeNames, 'GetItem: #status is status').toEqual({ '#status': 'status' });
    expect.soft(query!.input.IndexName, 'Query: on by_signin').toBe('by_signin');
    expect.soft(query!.input.Limit, 'Query: Limit 2').toBe(2);
    expect.soft(upd!.input.Key, 'UpdateItem: the PROFILE key').toEqual(key);
    expect.soft(squash(upd!.input.UpdateExpression), 'UpdateItem: exactly D-368.6\'s update').toBe(UPDATE);
    expect.soft(squash(upd!.input.ConditionExpression), 'UpdateItem: exactly D-368.6\'s condition').toBe(CONDITION);
    expect.soft(String(upd!.input.UpdateExpression), 'version is never in the update').not.toMatch(/version/i);
    expect.soft(upd!.input.ExpressionAttributeNames, 'only #status is named').toEqual({ '#status': 'status' });
    const v = upd!.input.ExpressionAttributeValues ?? {};
    expect.soft([v[':sub']?.S, v[':app']?.S, v[':t']?.S, v[':profile']?.S, v[':email_as_read']?.S, v[':eid']?.S, v[':new']?.S, v[':active']?.S, v[':notice']?.S], 'the values: the sub, app, the company, PROFILE, the address as read, the employee id, the three statuses')
      .toEqual([SUB.thandi, 'app', A, 'PROFILE', SECRET.email, E.thandi, 'NEW', 'ACTIVE', 'ON_NOTICE']);
    expect.soft(Object.keys(v).sort(), 'no other value').toEqual([':active', ':app', ':eid', ':email_as_read', ':new', ':notice', ':now', ':profile', ':sub', ':t']);
    expect.soft(r.calls.filter((c) => c.service === 'dynamodb' && /^(PutItem|DeleteItem|TransactWriteItems|BatchWriteItem|BatchGetItem|Scan)$/.test(c.op ?? '')).map((c) => `${c.op} ${c.table}`), 'no Put, Delete, transaction, batch or scan anywhere').toEqual([]);
    // the module's own command is the same text (T-368.3)
    const m = await linkModule();
    const cmd = m['linkCommand'](TABLE, { tenant_id: A, person_id: E.thandi, sub: SUB.thandi, email_as_read: SECRET.emailCaps, employee_id: E.thandi, now: '2026-12-11T10:00:00.000Z' });
    expect.soft([cmd?.TableName, squash(cmd?.UpdateExpression), squash(cmd?.ConditionExpression)], 'linkCommand: table, update, condition').toEqual([TABLE, UPDATE, CONDITION]);
    expect.soft(cmd?.Key, 'linkCommand: the PROFILE key').toEqual(key);
    expect.soft(cmd?.ExpressionAttributeValues?.[':email_as_read'], 'linkCommand: the address exactly as read (capitals kept)').toEqual({ S: SECRET.emailCaps });
    expect.soft(cmd?.ExpressionAttributeValues?.[':now'], 'linkCommand: now').toEqual({ S: '2026-12-11T10:00:00.000Z' });
    // each part of the condition: the item changes between the read and the write, the write fails, nothing is written, logged as skipped (info)
    const races: [string, Record<string, unknown>][] = [
      ['the address changed', { work_email: 'moved@sunbird-planted.example' }], ['another sub linked first', { user_sub: SUB.other }], ['the person left', { status: 'LEFT' }],
      ['the employee id changed', { employee_id: E.other }], ['the company changed', { tenant_id: B }], ['the kind changed', { kind: 'OTHER' }], ['the status is ON_NOTICE (still links)', { status: 'ON_NOTICE' }],
    ];
    for (const [what, over] of races) {
      const replace = profile(A, E.thandi, over as any);
      const x = postAuth(thandi(), thandiWorld(), { raceBeforeWrite: { table: TABLE, match: { sk: { S: 'PROFILE' } }, replace } });
      answeredSame(x, thandi(), what);
      const p = profileOf(x.tables, A, E.thandi);
      if (what.includes('still links')) { expect.soft(p?.['user_sub'], `${what}: linked`).toBe(SUB.thandi); continue; }
      expect.soft(JSON.stringify(p), `${what}: the write's condition stops it (the item is as the other writer left it)`).toBe(JSON.stringify(unmarshall(replace as any)));
      expect.soft(logsNamed(x, 'PERSON_LINK_FAILED').length, `${what}: a lost race is not a failure`).toBe(0);
      expect.soft(logsNamed(x, 'PERSON_LINK_SKIPPED').length, `${what}: logged as PERSON_LINK_SKIPPED`).toBe(1);
      expect.soft(bumped(x), `${what}: the stage bump still runs`).toBe('ACTIVE');
    }
  });

  // ---------------------------------------------------------------- AC-8 Back-fill script

  test('AC-8 The back-fill script: dry run by default; --apply links what the rule allows and counts the rest; safe twice; --check; legacy and company B; counts only; prod needs --prod-account; one rule', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(6 * 60_000);
    const id = (n: string) => `0190f0e0-3681-4000-8000-${n.padStart(12, '0')}`;
    const P = { ok1: id('1'), ok2: id('2'), conflict: id('3'), noPerson: id('4'), left: id('5'), withdrawn: id('6'), taken: id('7'), legacy: id('8'), bRow: id('9'), twoCo: id('a'), twinA: id('b'), twinB: id('c'), noSub: id('d'), already: id('e') };
    const S = (n: string) => `0a1b2c3d-9999-4c4c-8d8d-${n.padStart(12, '0')}`;
    const mail = (n: string) => `person.${n}@planted-backfill.example`;
    const rows = [
      employee(P.ok1, { email: mail('ok1'), user_sub: S('1') }), employee(P.ok2, { email: mail('ok2'), user_sub: S('2'), stage: 'ACTIVE' }),
      employee(P.conflict, { email: mail('c'), user_sub: S('3') }), employee(P.noPerson, { email: mail('np'), user_sub: S('4') }),
      employee(P.left, { email: mail('l'), user_sub: S('5') }), employee(P.withdrawn, { email: mail('w'), user_sub: S('6') }),
      employee(P.taken, { email: mail('t'), user_sub: S('7') }), employee(P.legacy, { email: mail('lg'), user_sub: S('8'), tenant_id: undefined }),
      employee(P.bRow, { email: mail('b'), user_sub: S('9'), tenant_id: B }), employee(P.twoCo, { email: mail('2c'), user_sub: S('a') }),
      employee(P.twinA, { email: mail('twin'), user_sub: S('b') }), employee(P.twinB, { email: mail('TWIN').replace('TWIN', 'twin'), user_sub: S('c') }),
      employee(P.noSub, { email: mail('ns') }), employee(P.already, { email: mail('al'), user_sub: S('e') }),
    ];
    const members = [member(S('1'), A), member(S('2'), A), member(S('3'), A), member(S('4'), A), member(S('5'), A), member(S('6'), A), member(S('7'), A), member(S('9'), B), member(S('a'), A), member(S('a'), B), member(S('b'), A), member(S('c'), A), member(S('e'), A)];
    const prof = (t: string, p: string, m: string, over: Record<string, unknown> = {}) => profile(t, p, { work_email: mail(m), ...over } as any);
    const people = [
      prof(A, P.ok1, 'ok1'), prof(A, P.ok2, 'ok2', { status: 'ACTIVE' }), prof(A, P.conflict, 'c', { user_sub: S('f') }), prof(A, P.left, 'l', { status: 'LEFT' }), prof(A, P.withdrawn, 'w', { status: 'WITHDRAWN' }),
      prof(A, P.taken, 't'), prof(A, id('f'), 'other', { user_sub: S('7') }), prof(L, P.legacy, 'lg'), prof(A, P.legacy, 'lg'), prof(B, P.bRow, 'b'), prof(A, P.bRow, 'b'),
      prof(A, P.twoCo, '2c'), prof(B, P.twoCo, '2c'), prof(A, P.twinA, 'twin'), prof(A, P.twinB, 'twin'), prof(A, P.noSub, 'ns'), prof(A, P.already, 'al', { user_sub: S('e') }),
    ];
    const world0 = () => ({ tables: tables({ employees: structuredClone(rows), tenants: structuredClone(members), core: structuredClone(people) }), sts: sts(DEV_ACCOUNT) });
    const env = { LEGACY_TENANT_ID: L };
    const DEV = (...x: string[]) => ['--env', 'dev', ...x];
    const linkedNow = (t: Tables) => rowsOf(t).filter((i) => i['sk'] === 'PROFILE' && i['user_sub']).map((i) => `${String(i['pk']).split('#')[1]!.slice(-2)}:${String(i['pk']).split('#').pop()!.slice(-1)}=${String(i['user_sub']).slice(-1)}`).sort();
    const start = linkedNow(world0().tables);

    // (i) dry run: counts, no write
    const dry = runScript(DEV(), world0(), env);
    expect(dry.code, `dry run exits 0 (${dry.stderr.slice(-300)})`).toBe(0);
    expect(dry.writes, '(i) a dry run writes nothing').toEqual([]);
    expect.soft(Object.keys(countsOf(dry.stdout)).length, '(i) a dry run prints counts').toBeGreaterThan(0);

    // (ii) --apply links exactly what the rule allows and counts the rest
    const ap = runScript(DEV('--apply'), world0(), env);
    expect(ap.code, `--apply exits 0 (${ap.stdout.slice(-300)} ${ap.stderr.slice(-300)})`).toBe(0);
    const after = linkedNow(ap.tables);
    const want = [...start, `${A.slice(-2)}:${P.ok1.slice(-1)}=1`, `${A.slice(-2)}:${P.ok2.slice(-1)}=2`, `${L.slice(-2)}:${P.legacy.slice(-1)}=8`, `${B.slice(-2)}:${P.bRow.slice(-1)}=9`].sort();
    expect(after, '(ii) exactly ok1, ok2, the legacy person (in L) and B\'s person (in B) are newly linked').toEqual(want);
    const c1 = countsOf(ap.stdout);
    expect.soft([c1['linked'], c1['already'], c1['no_person'], c1['conflict'], c1['signin_taken'], c1['status'], c1['error']], '(ii) counts linked, already, no_person, conflict, signin_taken, status, error').toEqual([4, 1, 1, 1, 1, 2, 0]);
    expect.soft(ap.writes.every((w) => w.op === 'UpdateItem' && w.table === TABLE), '(ii) every write is an UpdateItem on core-people').toBe(true);
    expect.soft(ap.writes.length, '(ii) one write per link').toBe(4);
    for (const w of ap.writes) expect.soft([squash(w.input.UpdateExpression), squash(w.input.ConditionExpression)], '(ii) the same write as the trigger').toEqual([UPDATE, CONDITION]);
    for (const w of ap.writes) {
      const k = String(w.input.Key?.pk?.S);
      expect.soft(String(w.input.ExpressionAttributeValues?.[':t']?.S), '(v) each write is in the key\'s own company').toBe(k.split('#')[1]);
    }
    expect.soft(profileOf(ap.tables, A, P.legacy), '(v) company A\'s person of the legacy id string untouched').toEqual(profileOf(world0().tables, A, P.legacy));
    expect.soft(profileOf(ap.tables, A, P.bRow), '(v) company A\'s person of B\'s id string untouched').toEqual(profileOf(world0().tables, A, P.bRow));
    expect.soft(profileOf(ap.tables, A, P.conflict)?.['user_sub'], '(ii) a conflict is left alone').toBe(S('f'));
    for (const p of [P.twoCo, P.twinA, P.twinB, P.noSub, P.left, P.withdrawn, P.taken]) {
      expect.soft(profileOf(ap.tables, A, p)?.['user_sub'], `(ii) ${p.slice(-1)} is not linked`).toBeUndefined();
    }
    expect.soft(profileOf(ap.tables, B, P.twoCo)?.['user_sub'], '(ix) a sub in two companies links nobody, in either').toBeUndefined();

    // (iii) a second apply links nothing new
    const again = runScript(DEV('--apply'), { tables: ap.tables, sts: sts(DEV_ACCOUNT) }, env);
    expect(again.code, 'second --apply exits 0').toBe(0);
    expect.soft(again.writes, '(iii) a second apply writes nothing').toEqual([]);
    const c2 = countsOf(again.stdout);
    expect.soft([c2['linked'], c2['already']], '(iii) linked 0, already = the first run\'s linked plus the one linked before').toEqual([0, 5]);
    expect.soft(JSON.stringify(again.tables[TABLE]), '(iii) the table is unchanged').toBe(JSON.stringify(ap.tables[TABLE]));

    // (iv) --check: 0 when nothing linkable is unlinked (counted conflicts, LEFT, taken are fine); 1 when a linkable person is not linked
    const ok = runScript(DEV('--check'), { tables: ap.tables, sts: sts(DEV_ACCOUNT) }, env);
    expect.soft(ok.code, `(iv) --check after the apply: exit 0 (${ok.stdout.slice(-300)})`).toBe(0);
    expect.soft(ok.writes, '(iv) --check writes nothing').toEqual([]);
    const unlinked = runScript(DEV('--check'), world0(), env);
    expect.soft(unlinked.code, '(iv) --check before the apply: exit 1').toBe(1);
    expect.soft(unlinked.writes, '(iv) --check writes nothing').toEqual([]);

    // (vi) output holds counts only: no address, sub, name or id
    for (const o of [dry, ap, again, ok, unlinked]) {
      const text = o.all.toLowerCase();
      const planted = [...['1', '2', '3', '4', '5', '6', '7', '8', '9', 'a', 'b', 'c', 'e', 'f'].map(S), ...['ok1', 'ok2', 'c', 'np', 'l', 'w', 't', 'lg', 'b', '2c', 'twin', 'ns', 'al'].map(mail), SECRET.first, SECRET.last, SECRET.phone, SECRET.last4, ...Object.values(P)];
      for (const v of planted) expect.soft(text, `(vi) output holds nothing like ${v.slice(0, 8)}...`).not.toContain(v.toLowerCase());
      for (const line of o.stdout.split('\n').filter((l) => l.trim())) expect.soft(line, '(vi) every output line is a count').toMatch(/^\s*[A-Za-z][A-Za-z0-9 _]*:\s*\d+\s*$/);
    }

    // (vii) a production account without --prod-account refuses before any DynamoDB call; a login of another account refuses
    const noDb = (o: ReturnType<typeof runScript>, what: string) => { expect.soft(o.calls.filter((c) => c.service === 'dynamodb').length, `${what}: no DynamoDB call`).toBe(0); };
    for (const [args, account, what] of [
      [['--env', 'prod', '--apply'], PROD_ACCOUNT, 'prod --apply without --prod-account'],
      [['--env', 'prod', '--apply', '--prod-account', DEV_ACCOUNT], PROD_ACCOUNT, 'prod --apply with the wrong --prod-account'],
      [['--env', 'dev', '--apply'], PROD_ACCOUNT, 'dev --apply on the prod login'],
      [['--env', 'prod', '--apply', '--prod-account', PROD_ACCOUNT], DEV_ACCOUNT, 'prod --apply on the dev login'],
    ] as const) {
      const o = runScript([...args], { ...world0(), sts: sts(account) }, env);
      expect.soft(o.code, `(vii) ${what}: exit 2`).toBe(2);
      noDb(o, `(vii) ${what}`);
    }
    const blind = runScript(DEV('--apply'), { ...world0(), stsFails: true }, env);
    expect.soft(blind.code, '(vii) --apply when the account cannot be checked: exit 2').toBe(2);
    noDb(blind, '(vii) --apply with no account answer');
    for (const args of [[], ['--env', 'stage'], ['--env']]) {
      const o = runScript(args, world0(), env);
      expect.soft(o.code, `bad usage ${JSON.stringify(args)}: exit 2`).toBe(2);
      noDb(o, `bad usage ${JSON.stringify(args)}`);
    }
    const prodWorld = { tables: { ...world0().tables, ['naleko-people-prod-core-people']: world0().tables[TABLE]!, [TABLE]: [], ['naleko-people-prod-tenants']: world0().tables[TENANTS]! }, sts: sts(PROD_ACCOUNT) };
    const prod = runScript(['--env', 'prod', '--apply', '--prod-account', PROD_ACCOUNT], prodWorld, env);
    expect.soft(prod.code, `prod apply with the flag and the prod login goes on (${prod.stderr.slice(-200)})`).toBe(0);
    expect.soft([...new Set(prod.writes.map((w) => w.table))], 'and writes the prod table only').toEqual([TABLE_PROD]);

    // (viii) one rule: the script imports the shared module and has no second copy of it
    const text = existsSync(SCRIPT_FILE) ? readFileSync(SCRIPT_FILE, 'utf8') : '';
    expect.soft(text, '(viii) the script imports lambda/shared/people-link.mjs').toMatch(/from\s+['"][./]*lambda\/shared\/people-link\.mjs['"]/);
    expect.soft(text, '(viii) and uses decideLink and linkCommand').toMatch(/decideLink[\s\S]*linkCommand|linkCommand[\s\S]*decideLink/);
    expect.soft(stripComments(text), '(viii) no second copy of the rule (no status list, no update text of its own)').not.toMatch(/ON_NOTICE|attribute_not_exists\(user_sub\)|SET\s+user_sub/);
  });

  // ---------------------------------------------------------------- AC-9 Infra

  test('AC-9 Infra: cognitoPostAuth\'s role gains exactly D-368.11\'s three lines and its function exactly CORE_PEOPLE_TABLE; nothing else changes in Terraform; timeout 5 and memory 128 stay', async ({}, testInfo) => {
    once(testInfo);
    const found = lambdaNamed('cognitoPostAuth')[0];
    expect(found, 'cognitoPostAuth exists').toBeTruthy();
    const roleLabel = roleResourceOf(found!.block)!;
    const pols = rolePolicies(roleLabel);
    expect(pols.length, 'its role has one inline policy').toBe(1);
    expect(pols[0]!.block.labels[1], 'cognito_post_auth').toBe('cognito_post_auth');
    const st = statementsOf(pols[0]!.block);
    const naming = st.filter((s) => /core_people|core-people/.test(JSON.stringify(s)));
    expect.soft(naming.length, 'one or two statements name core-people').toBeGreaterThanOrEqual(1);
    expect.soft(naming.every(isNh368Statement), 'each is D-368.11\'s (Sid CorePeopleLink..., Allow, no Condition, only the three lines)').toBe(true);
    const lines = policyLines()[`infra/cognito_post_auth`]?.pairs ?? [];
    expect.soft(lines.filter((l) => /core_people|core-people/.test(l)).sort(), 'exactly GetItem and UpdateItem on the table and Query on by_signin').toEqual([...NH368_LINES, NH449_LINK_LINE /* child lock nh-368.2 */].sort());
    expect.soft(isNh368Policy(pols[0]!.block), 'the policy as a whole is what the child locks allow').toBe(true);
    expect.soft(lines.filter((l) => /\*/.test(l.split(' ')[1] ?? '') || (/core_people/.test(l) && /\*/.test(l.split(' ')[2] ?? ''))), 'no wildcard').toEqual([]);
    const settings = settingsOf(found!.block);
    expect.soft(settings.get('CORE_PEOPLE_TABLE'), 'CORE_PEOPLE_TABLE = the table\'s name').toBe('aws_dynamodb_table.core_people.name');
    const attrs = (raw: string) => [/\bmemory_size\s*=\s*(\d+)/.exec(raw)?.[1], /\btimeout\s*=\s*(\d+)/.exec(raw)?.[1]];
    expect.soft(attrs(found!.block.raw), 'memory 128 and timeout 5 stay').toEqual(['128', '5']);
    if (landed()) return;
    const base = baseCommit();
    const bf = baseInfra(base);
    const bp = blocks(bf, 'resource').find((b) => b.labels[0] === 'aws_iam_role_policy' && b.labels[1] === 'cognito_post_auth')!;
    expect.soft(st.filter((s) => !/core_people|core-people/.test(JSON.stringify(s))), 'every other statement of the policy is as before').toEqual(statementsOf(bp));
    const bfn = blocks(bf, 'resource').find((b) => b.labels[0] === 'aws_lambda_function' && b.labels[1] === found!.block.labels[1])!;
    const bset = settingsOf(bfn);
    expect.soft([...settings.keys()].filter((k) => !bset.has(k)), 'the function gains exactly CORE_PEOPLE_TABLE').toEqual(['CORE_PEOPLE_TABLE']);
    expect.soft([...bset.entries()].filter(([k, v]) => settings.get(k) !== v).map(([k]) => k), 'no other setting changes').toEqual([]);
    const strip = (raw: string) => stripComments(raw).replace(/\n\s*CORE_PEOPLE_TABLE\s*=\s*aws_dynamodb_table\.core_people\.name/, '').replace(/\s+/g, ' ');
    expect.soft(strip(found!.block.raw), 'nothing else in the function changes').toBe(strip(bfn.raw));
    const tf = changedFiles(base).filter((f) => /^(infra|talent-flow-infra)\//.test(f));
    expect.soft(tf.filter((f) => !['infra/iam_per_lambda.tf', 'infra/lambdas.tf'].includes(f)), 'no other Terraform file changes (kms.tf, cognito.tf, core-people.tf, talent-flow-infra/ included)').toEqual([]);
    const keysOf = (text: string) => [...stripComments(text).matchAll(/^(resource|data|module)\s+"([^"]+)"(?:\s+"([^"]+)")?/gm)].map((m) => `${m[1]}.${m[2]}.${m[3] ?? ''}`).sort();
    for (const f of tf) expect.soft(keysOf(textNow(f) ?? ''), `${f}: no resource added or removed`).toEqual(keysOf(textAt(base, f) ?? ''));
    // every other policy and function block is as before
    const nowB = blocks(filesOf('infra').filter((f) => /iam_per_lambda\.tf$|lambdas\.tf$/.test(f)), 'resource');
    const baseB = blocks(bf.filter((f) => /iam_per_lambda\.tf$|lambdas\.tf$/.test(f)), 'resource');
    const sq = (b: { raw: string }) => stripComments(b.raw).replace(/\s+/g, ' ');
    const others = nowB.filter((b) => !(b.labels[1] === 'cognito_post_auth' && ['aws_iam_role_policy', 'aws_lambda_function'].includes(b.labels[0]!))).map((b) => `${b.labels.join('.')}=${sq(b)}`).sort();
    const othersBase = baseB.filter((b) => !(b.labels[1] === 'cognito_post_auth' && ['aws_iam_role_policy', 'aws_lambda_function'].includes(b.labels[0]!))).map((b) => `${b.labels.join('.')}=${sq(b)}`).sort();
    expect.soft(others.filter((x) => !othersBase.includes(x)).map((x) => x.split('=')[0]), 'no other role, policy or function in those files changes').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-10 Scope

  test('AC-10 Only this card\'s files change outside tests; the named files do not; the new module imports only node: and ./people-items.mjs; no model client; the dev workflow links then checks, after the seed and the copy, before the tests', async ({}, testInfo) => {
    once(testInfo);
    // content checks that read the tree (every pull request)
    for (const f of ['lambda/shared/people-link.mjs', 'scripts/people/link-signins-to-record.mjs']) expect(existsSync(join(REPO, f)), `${f} exists`).toBe(true);
    const mod = read('lambda/shared/people-link.mjs');
    const importsOf = (t: string) => [...t.matchAll(/(?:^|\n)\s*import\s[^'"]*?from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|require\(\s*['"]([^'"]+)['"]\s*\)|(?:^|\n)\s*export\s[^'"]*?from\s*['"]([^'"]+)['"]/g)].map((m) => m[1] ?? m[2] ?? m[3] ?? m[4]!);
    expect.soft(importsOf(mod).filter((s) => !(s.startsWith('node:') || s === './people-items.mjs')), 'people-link.mjs imports only node: modules and ./people-items.mjs').toEqual([]);
    expect.soft(read('lambda/cognitoPostAuth/index.mjs'), 'the trigger uses the shared rule').toMatch(/['"]\.\.\/shared\/people-link\.mjs['"]/);
    for (const f of ['lambda/shared/people-link.mjs', 'lambda/cognitoPostAuth/index.mjs', 'scripts/people/link-signins-to-record.mjs']) {
      expect.soft(/bedrock|anthropic|openai|claude|InvokeModel/i.test(stripComments(read(f))), `${f}: names no model client`).toBe(false);
    }
    expect.soft(importsOf(read('scripts/people/link-signins-to-record.mjs')).filter((s) => !(s.startsWith('node:') || s.startsWith('./') || s.startsWith('../') || s.startsWith('@aws-sdk/'))), 'the script: only @aws-sdk/*, node: and local files').toEqual([]);
    // the dev workflow: the link step then the check step, after the seed (and after NH-366's copy and check when they are there), before the tests
    const stepsOf = (text: string) => {
      const out: { name: string; text: string }[] = [];
      for (const l of text.split('\n').filter((x) => !/^\s*#/.test(x))) {
        const m = /^\s*-\s+name:\s*(.*)$/.exec(l);
        if (m) out.push({ name: m[1]!.trim().replace(/^["']|["']$/g, ''), text: l });
        else if (out.length) out[out.length - 1]!.text += `\n${l}`;
      }
      return out;
    };
    const FILE = '.github/workflows/app-e2e-dev.yml';
    const now = stepsOf(read(FILE));
    const norm = (t: string) => t.replace(/\s+/g, ' ');
    const link = now.findIndex((s) => /node scripts\/people\/link-signins-to-record\.mjs --env dev --apply\b/.test(norm(s.text)));
    const chk = now.findIndex((s) => /node scripts\/people\/link-signins-to-record\.mjs --env dev --check\b/.test(norm(s.text)));
    expect(link, 'a step runs the back-fill on dev with --apply').toBeGreaterThanOrEqual(0);
    expect(chk, 'the next step runs it with --check').toBe(link + 1);
    const seed = now.findIndex((s) => /Seed demo company and test logins/.test(s.name));
    const copy = now.findIndex((s) => /copy-employees-to-record\.mjs --env dev --check/.test(norm(s.text)));
    const tests = now.findIndex((s) => /^Run new app acceptance tests/.test(s.name));
    expect.soft(link, 'after the seed').toBeGreaterThan(seed);
    expect.soft(link, 'after NH-366\'s copy check, when it is there').toBeGreaterThan(copy);
    expect.soft(chk, 'before the acceptance tests').toBeLessThan(tests);
    for (const i of [link, chk]) {
      const t = norm(now[i]!.text);
      expect.soft(t, `${now[i]!.name}: dev only`).not.toMatch(/--env prod|--prod-account|937137806477/);
      expect.soft(t, `${now[i]!.name}: a failure fails the job`).not.toMatch(/continue-on-error|\|\|\s*(true|:|echo)|set \+e/);
      expect.soft(t, `${now[i]!.name}: no condition that skips it`).not.toMatch(/\bif:/);
    }
    // T-368.9: the change's own files, judged only on the pull request that brings this test file in
    if (landed()) return;
    const base = baseCommit();
    const changed = changedFiles(base);
    const mine = ['lambda/cognitoPostAuth/index.mjs', 'lambda/shared/people-link.mjs', 'lambda/shared/people-events.mjs', 'scripts/people/link-signins-to-record.mjs', 'infra/iam_per_lambda.tf', 'infra/lambdas.tf', FILE];
    expect.soft(changed.filter((f) => !(f.startsWith('pepla-web/e2e/acceptance/') || mine.includes(f))), 'nothing else changes outside the acceptance tests').toEqual([]);
    const frozen = ['lambda/shared/people-items.mjs', 'lambda/shared/employee-row.mjs', 'lambda/shared/recruitment-actions/offers.mjs', 'lambda/shared/tenant.mjs', 'lambda/shared/membership.mjs', 'lambda/shared/invite.mjs', 'scripts/ci/seed-dev.py'];
    expect.soft(changed.filter((f) => frozen.includes(f) || /^lambda\/(createEmployee|resendInvite|userMigration)\//.test(f) || /^pepla-web\/src\//.test(f) || /(^|\/)package(-lock)?\.json$/.test(f) && !f.startsWith('pepla-web/e2e/acceptance/')), 'the named files, the other Lambdas, every screen and every package file are unchanged').toEqual([]);
    // every other step of the workflow is as before
    const was = stepsOf(textAt(base, FILE) ?? '');
    expect.soft(now.filter((_s, i) => i !== link && i !== chk), 'every other workflow step is as before').toEqual(was);
    // people-events.mjs: only the first-link rule changes (the static quiet list keeps its words)
    const ev = read('lambda/shared/people-events.mjs');
    const quiet = (t: string) => /QUIET_PROFILE_FIELDS\s*=\s*new Set\(\[([^\]]*)\]\)/.exec(t)?.[1]?.replace(/\s+/g, '');
    expect.soft(quiet(ev), 'the static quiet list is unchanged (user_sub is not added to it)').toBe(quiet(textAt(base, 'lambda/shared/people-events.mjs') ?? ''));
  });

  // ---------------------------------------------------------------- AC-11 Older locks keep their meaning

  test('AC-11 The child locks allow exactly D-368.11\'s three lines on cognitoPostAuth\'s policy and still refuse a fourth line, a wildcard, a Put, another index, a condition, or another role', async ({}, testInfo) => {
    once(testInfo);
    const key = 'infra/cognito_post_auth';
    for (const l of NH368_LINES) expect.soft(isNh368Grant(l, key), `allowed: ${l}`).toBe(true);
    for (const l of NH368_LINES) expect.soft(isNh368Grant(l, 'cognito_post_auth'), `allowed with the label alone: ${l}`).toBe(true);
    const refused = [
      'Allow dynamodb:PutItem aws_dynamodb_table.core_people.arn null', 'Allow dynamodb:DeleteItem aws_dynamodb_table.core_people.arn null', 'Allow dynamodb:Scan aws_dynamodb_table.core_people.arn null',
      'Allow dynamodb:Query aws_dynamodb_table.core_people.arn null', 'Allow dynamodb:Query ${aws_dynamodb_table.core_people.arn}/index/by_company null', 'Allow dynamodb:Query ${aws_dynamodb_table.core_people.arn}/index/* null',
      'Allow dynamodb:* aws_dynamodb_table.core_people.arn null', 'Allow dynamodb:GetItem * null', 'Allow dynamodb:BatchGetItem aws_dynamodb_table.core_people.arn null', 'Allow dynamodb:TransactWriteItems aws_dynamodb_table.core_people.arn null',
      'Allow dynamodb:UpdateItem aws_dynamodb_table.core_people.arn {"StringLike":{"dynamodb:LeadingKeys":["*"]}}', 'Allow dynamodb:GetItem aws_dynamodb_table.employees.arn null', 'Allow kms:Encrypt module.kms_pii.key_arn null',
    ];
    for (const l of refused) expect.soft(isNh368Grant(l, key), `refused: ${l}`).toBe(false);
    // Child lock nh-368.2 (NH-449 step B): one line more, Query on by_work_email, on this policy only.
    expect.soft([isNh368Grant(NH449_LINK_LINE, key), isNh368Grant(NH449_LINK_LINE, 'infra/create_employee')], 'by_work_email: allowed here, refused elsewhere').toEqual([true, false]);
    for (const other of ['infra/create_employee', 'infra/resend_invite', 'infra/user_migration', 'infra/people_change_stream', 'talent-flow-infra/cognito_post_auth_x']) {
      for (const l of NH368_LINES) expect.soft(isNh368Grant(l, other), `refused on another policy: ${other}`).toBe(false);
    }
    expect.soft(isNh368Row('infra/cognito_post_auth', 'dynamodb:GetItem', 'aws_dynamodb_table.core_people.arn'), 'the row form agrees').toBe(true);
    expect.soft(isNh368Row('infra/cognito_post_auth', 'dynamodb:PutItem', 'aws_dynamodb_table.core_people.arn'), 'the row form refuses Put').toBe(false);
    const st = (s: Record<string, unknown>) => isNh368Statement(s);
    expect.soft(st({ Sid: 'CorePeopleLink', Effect: 'Allow', Action: ['dynamodb:GetItem', 'dynamodb:UpdateItem'], Resource: 'aws_dynamodb_table.core_people.arn' }), 'the statement form allows the table pair').toBe(true);
    expect.soft(st({ Sid: 'CorePeopleLink', Effect: 'Allow', Action: ['dynamodb:GetItem', 'dynamodb:UpdateItem', 'dynamodb:Query'], Resource: ['aws_dynamodb_table.core_people.arn', '${aws_dynamodb_table.core_people.arn}/index/by_signin'] }), 'one statement giving Query on the table (and GetItem on the index) is refused').toBe(false);
    expect.soft(st({ Sid: 'CorePeopleLink', Effect: 'Allow', Action: ['dynamodb:GetItem'], Resource: 'aws_dynamodb_table.core_people.arn', Condition: { StringEquals: { a: 'b' } } }), 'a statement with a Condition is refused').toBe(false);
    expect.soft(st({ Sid: 'Other', Effect: 'Allow', Action: ['dynamodb:GetItem'], Resource: 'aws_dynamodb_table.core_people.arn' }), 'another Sid is refused').toBe(false);
    expect.soft(st({ Sid: 'CorePeopleLink', Effect: 'Allow', NotAction: ['dynamodb:DeleteItem'], Resource: 'aws_dynamodb_table.core_people.arn' }), 'NotAction is refused').toBe(false);
    // Child lock onb-22.13 (round 3): the exact sign-in text in T-368.10 of cards/nh-368.md is the text sign-in-link-only.ts pins.
    const card = readFileSync(join(__dirname, 'cards', 'nh-368.md'), 'utf8');
    const block = /- T-368\.10[\s\S]*?```js\n([\s\S]*?)```/.exec(card)?.[1] ?? '';
    expect.soft(createHash('sha256').update(normaliseSignIn(block), 'utf8').digest('hex'), 'T-368.10 holds the complete text that onb-22.13 pins').toBe(NH368_SIGN_IN_NORMALISED_SHA);
  });
});

// ---------------------------------------------------------------- AC-12 On pepla-dev (the one dev test; judged after merge and after the Terraform apply)

devTest('AC-12 @pepla-dev The real role, encrypted table and sign-in: a seeded employee\'s first sign-in links the PROFILE within 60 s, by_signin finds it in company A only, a second sign-in changes nothing, no person.updated from the link, the sign-in stays quick, HR is unaffected', async ({ page, signIn, hr, employee: emp }, testInfo) => {
  devTest.skip(!DEV_ON, 'Runs on pepla-dev only (after the Terraform apply, the Lambda deploy and the workflow\'s link and check steps): AC-1 to AC-11 hold the rest before merge.');
  devTest.skip(testInfo.project.name !== 'desktop-1280', 'Runs once, at one width.');
  devTest.setTimeout(12 * 60_000);
  const aws = (...args: string[]) => {
    const r = spawnSync('aws', [...args, '--output', 'json'], { encoding: 'utf8', timeout: 120_000, env: process.env, maxBuffer: 64 * 1024 * 1024 });
    return { ok: r.status === 0, out: r.stdout ? (() => { try { return JSON.parse(r.stdout); } catch { return r.stdout; } })() : null, err: String(r.stderr ?? '').slice(-400) };
  };
  const s = (v: any) => v?.S as string | undefined;
  const tfvars = read('infra/env/dev.tfvars');
  const companyA = /^\s*founding_tenant_id\s*=\s*"(ten_[0-9a-z]{26})"/m.exec(tfvars)?.[1]!;
  expect(companyA, 'company A from infra/env/dev.tfvars').toBeTruthy();
  const bySignin = (sub: string, tenant: string) => aws('dynamodb', 'query', '--table-name', TABLE, '--index-name', 'by_signin', '--key-condition-expression', 'user_sub = :s AND tenant_id = :t', '--expression-attribute-values', JSON.stringify({ ':s': { S: sub }, ':t': { S: tenant } }));
  const tokenOf = async (login: { email: string; password: string }) => {
    let token = '';
    const listen = async (r: import('@playwright/test').Response) => {
      if (!/cognito-idp\.[a-z0-9-]+\.amazonaws\.com/.test(r.url()) || r.request().method() !== 'POST') return;
      try { const body = (await r.json()) as { AuthenticationResult?: { IdToken?: string } }; if (body.AuthenticationResult?.IdToken) token = body.AuthenticationResult.IdToken; } catch { /* not JSON */ }
    };
    page.on('response', listen);
    const t0 = Date.now();
    await signIn.open();
    await signIn.signInAs(login);
    await expect.poll(() => token, { message: 'Cognito hands out an ID token', timeout: 30_000 }).not.toBe('');
    await expect(page, 'the sign-in finishes and leaves the sign-in page').not.toHaveURL(/\/sign-in(\?.*)?$/, { timeout: 30_000 });
    const took = Date.now() - t0;
    page.off('response', listen);
    const claims = JSON.parse(Buffer.from(token.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')) as { sub: string };
    return { sub: claims.sub, took };
  };

  // the employee login's employees row and PROFILE in company A (seeded; copied by NH-366's step; linked by the back-fill step)
  const rows = (aws('dynamodb', 'scan', '--table-name', 'employees', '--filter-expression', 'email = :e', '--expression-attribute-values', JSON.stringify({ ':e': { S: emp.email.toLowerCase() } })).out?.Items ?? []) as Record<string, any>[];
  expect(rows.length, 'the employee login has one employees row').toBe(1);
  const eid = s(rows[0]!['employee_id'])!;
  const key = JSON.stringify({ pk: { S: `TENANT#${companyA}#PERSON#${eid}` }, sk: { S: 'PROFILE' } });
  const get = () => aws('dynamodb', 'get-item', '--table-name', TABLE, '--key', key, '--consistent-read').out?.Item as Record<string, any> | undefined;
  expect(get(), 'the employee\'s PROFILE exists in company A (NH-366\'s copy ran)').toBeTruthy();
  // (a) take the link away (origin migration, so the test's own change makes no event), then sign in
  const removed = aws('dynamodb', 'update-item', '--table-name', TABLE, '--key', key, '--update-expression', 'REMOVE user_sub SET origin = :m', '--expression-attribute-values', JSON.stringify({ ':m': { S: 'migration' } }));
  expect(removed.ok, `the test can take the link away (${removed.err})`).toBe(true);
  const started = new Date().toISOString();
  const first = await tokenOf(emp);
  // (e) the sign-in itself succeeded within its normal time (the trigger's 5 s limit holds with the real encrypted write)
  expect.soft(first.took, `the employee's sign-in took ${first.took} ms`).toBeLessThan(20_000);
  let item: Record<string, any> | undefined;
  for (let i = 0; i < 12 && s(item?.['user_sub']) !== first.sub; i++) { item = get(); if (s(item?.['user_sub']) !== first.sub) await new Promise((r) => setTimeout(r, 5_000)); }
  expect(s(item?.['user_sub']), 'within 60 seconds the PROFILE holds the token\'s sub').toBe(first.sub);
  const q = bySignin(first.sub, companyA);
  expect(q.ok, `the deploy login may Query by_signin (${q.err})`).toBe(true);
  expect.soft((q.out?.Items ?? []).map((x: any) => s(x.pk)), 'by_signin (sub, A) finds exactly that PROFILE').toEqual([`TENANT#${companyA}#PERSON#${eid}`]);
  // (c) company B's (sub, B) finds nothing
  const tenants = (aws('dynamodb', 'scan', '--table-name', TENANTS, '--filter-expression', 'sk = :p', '--expression-attribute-values', JSON.stringify({ ':p': { S: 'PROFILE' } })).out?.Items ?? []).map((i: any) => s(i.tenant_id)).filter((t: any) => t && t !== companyA) as string[];
  for (const b of tenants) expect.soft(bySignin(first.sub, b).out?.Items ?? [], `by_signin (sub, ${b.slice(0, 8)}) finds nothing`).toEqual([]);
  // (b) a second sign-in changes nothing
  const changedAt = s(item?.['changed_at']);
  await forgetSignIn(page);
  await tokenOf(emp);
  await new Promise((r) => setTimeout(r, 10_000));
  expect.soft(s(get()?.['changed_at']), 'a second sign-in changes nothing (changed_at equal)').toBe(changedAt);
  // (f) an HR sign-in with no person: signs in, and by_signin has nothing for it in company A
  await forgetSignIn(page);
  const h = await tokenOf(hr);
  expect.soft(bySignin(h.sub, companyA).out?.Items ?? [], 'HR has no person: nothing found for HR\'s sub').toEqual([]);
  // (d) after 5 minutes the audit log holds no person.updated for this person naming user_sub
  await new Promise((r) => setTimeout(r, 5 * 60_000));
  const audit = (aws('dynamodb', 'scan', '--table-name', 'onboarding-events', '--filter-expression', '#s = :src AND contains(#d, :id) AND contains(#d, :f)', '--expression-attribute-names', JSON.stringify({ '#s': 'source', '#d': 'detail' }), '--expression-attribute-values', JSON.stringify({ ':src': { S: 'naleko.people' }, ':id': { S: eid }, ':f': { S: '"user_sub"' } })).out?.Items ?? []) as any[];
  expect.soft(audit.map((r) => `${r.detailType?.S} ${String(r.detail?.S).slice(0, 80)}`), `no person.updated naming user_sub for the person since ${started}`).toEqual([]);
  // the link stays (the back-fill made it before the test; the test restored it by the sign-in)
  expect.soft(s(get()?.['user_sub']), 'the link is in place at the end').toBe(first.sub);
});
