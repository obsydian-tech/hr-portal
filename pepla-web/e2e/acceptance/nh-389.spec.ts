import { NOT_COMPANY_A } from './support/nh-411/company-name'; // child lock nh-389.1 (NH-411)
import { readFileSync } from 'node:fs';
import { isNh395PausedCompany } from './support/nh-395/older'; // child lock nh-395.1
import { isNh396CapLimitedCompany } from './support/nh-396-cap-older/seed'; // child lock nh-396-cap.1
import { ON_DEV, expect, test } from './support/fixtures';
import { devEnv } from './support/ten-02/dev';
import {
  A, B, C, LOADER, SEED, SECRET_PREFIX, TENANTS, clone, cardOf, companyCard, demoPeople, departmentRow, depId, deptRowOf, deptsOf, employeesOf, fakePassword, lines,
  login, memberRows, moduleSet, runLoader, runSeed, startingNames, subOf, tenantOfRow, tenantRows, uuid5, warnings,
  type Out, type Row,
} from './support/nh-389/world';

/**
 * NH-389 (MT-03) · A real-looking second demo company on the test system (Jira NH-389, green, small).
 * Spec: onboarding-cards/specs/NH-389.md (spec check round 2 PASS). Card notes: cards/nh-389.md. Lock acceptance-lock/nh-389.
 *
 * AC-1 to AC-8 run scripts/ci/seed-dev.py (and scripts/ci/load-e2e-logins.py) once each, in a fresh python process against a fake boto3
 * that remembers users, groups, secrets and rows (support/nh-389/seed-run.py, loader-run.py). No browser, no AWS, no AI. They run once,
 * at 1280. AC-9 is the one dev test (@pepla-dev): real sign-ins and the real API, judged after the merge run. AC-10 (the guide) lives
 * outside the repository: the final check reads it with the kit's check-guide.py. AC-11 (phone) has nothing new to check.
 *
 * The names below are the spec's test data (flagged invented). The login names (admin-b, manager-b) and the secret ids are the seed's
 * own role names: pepla-dev/e2e/<role>.
 */

const isPhone = (): boolean => test.info().project.name === 'phone-390';
const once = (): void => test.skip(ON_DEV || isPhone(), 'Runs once, at 1280, before merge: it runs the seed in a python process.');

// ------------------------------------------------------------------------------------------------ the spec's test data

const NEW_NAME = 'Mokoena Logistics';
/** Company A's eight demo people, by name (spec rule 3: the seed leaves them as they go in). Their other fields are read from DEMO_PEOPLE. */
const A_DEMO_NAMES = ['Lerato Mokoena', 'Pieter van Wyk', 'Naledi Dlamini', 'Tendai Moyo', 'Chipo Banda', 'Ayesha Patel', 'Kagiso Nkosi', 'Mwila Phiri'];
const OLD_NAME = 'Company B (demo)';
type Person = { first: string; last: string; title: string; dept: string; stage: string };
/** Spec section 3 (D-389.6). Kagiso is the "new" one (stage INVITED). */
const SIX: Person[] = [
  { first: 'Kagiso', last: 'Molefe', title: 'Sales Consultant', dept: 'Operations', stage: 'INVITED' },
  { first: 'Grace', last: 'Banda', title: 'Driver', dept: 'Drivers', stage: 'ACTIVE' },
  { first: 'Sipho', last: 'Ndlovu', title: 'Shift Supervisor', dept: 'Dispatch', stage: 'ACTIVE' },
  { first: 'Nomsa', last: 'Khoza', title: 'Dispatcher', dept: 'Dispatch', stage: 'ONBOARDED' },
  { first: 'Pule', last: 'Sithole', title: 'Warehouse Lead', dept: 'Warehouse', stage: 'DOCUMENTS_SUBMITTED' },
  { first: 'Lindiwe', last: 'Zungu', title: 'Fleet Accountant', dept: 'Finance', stage: 'ACTIVE' },
];
const emailOf = (p: Person): string => `pepla-demo-b-${p.first.toLowerCase()}.${p.last.toLowerCase()}@blackhole.postmarkapp.com`;
const idOf = (p: Person): string => uuid5(emailOf(p));
/** The two new logins (spec section 2): role in the seed, the person's name, the one group each holds besides e2e-robots. */
const NEW_LOGINS = [
  { role: 'admin-b', given: 'Ruth', family: 'Mokoena', group: 'admin' },
  { role: 'manager-b', given: 'Johan', family: 'Pretorius', group: 'manager' },
];
const ROBOTS = 'e2e-robots';
/** Company B's own walk person and waiting letter (seed_onb22, pinned by onb-22 AC-7): untouched by this card. */
const WALK_B = { email: 'onb22.b.test@blackhole.postmarkapp.com', doc: 'doc-onb22-b-0001' };

// ------------------------------------------------------------------------------------------------ the runs (one per worker, never edited)

let freshRun: Out | null = null;
let secondRun: Out | null = null;
const fresh = (): Out => (freshRun ??= runSeed());
const second = (): Out => (secondRun ??= runSeed(clone(fresh().world)));
const cognitoUser = (o: Out, role: string) => o.cognito.users.naleko[login(role)];
const secretOf = (o: Out, role: string) => o.secrets[`${SECRET_PREFIX}${role}`];
const membersOf = (o: Out, tenant: string): string[] => memberRows(o).filter((m) => m.tenant === tenant).map((m) => m.sub).sort();
const fmt = (x: unknown): string => JSON.stringify(x);
/** The python text without its # comments (a # inside a string stays). */
const stripPyComments = (t: string): string => t.split('\n').map((l) => {
  let q: string | null = null;
  for (let i = 0; i < l.length; i++) {
    const c = l[i]!;
    if (q) { if (c === '\\') i++; else if (c === q) q = null; } else if (c === '"' || c === "'") q = c; else if (c === '#') return l.slice(0, i);
  }
  return l;
}).join('\n');


test.describe('NH-389 · A real-looking second demo company on the test system', () => {
  test('AC-1 After one seed run company B\'s card is Mokoena Logistics (a new world, or one that held the old name), with no field it did not have before', async () => {
    once();
    test.setTimeout(3 * 60_000);
    const o = fresh();
    expect(o.code, `the seed runs and ends 0 (${o.stderr.slice(-600)})`).toBe(0);
    const b = cardOf(o, B);
    expect(b, 'company B has a card').toBeTruthy();
    expect.soft(b?.['name']?.S, 'the card is named Mokoena Logistics').toBe(NEW_NAME);
    expect.soft([b?.['status']?.S, b?.['country']?.S, b?.['tenant_id']?.S], 'ACTIVE, ZA, stamped with its own id').toEqual(['ACTIVE', 'ZA', B]);
    expect.soft(moduleSet(b), 'modules exactly onboarding').toEqual(['onboarding']);
    expect.soft(b?.['modules'] && Object.keys(b['modules']), 'modules is a string set (SS)').toEqual(['SS']);
    // No size, registration number, address, colour or logo: the card holds the fields it held before this card and nothing else (D-389.2).
    expect.soft(Object.keys(b ?? {}).sort(), 'no field the card did not have before').toEqual(['country', 'created_at', 'modules', 'name', 'pk', 'sk', 'status', 'tenant_id']);
    expect.soft(b?.['created_at']?.S, 'written once: created_at is the old one').toBe('2026-11-17T00:00:00Z');

    // A world that already holds the old card and its HR login's Member row.
    const old = runSeed({ tables: { [TENANTS]: [companyCard(B, OLD_NAME, { modules: { SS: ['onboarding'] } })] } });
    expect(old.code, `a run on a world with the old card ends 0 (${old.stderr.slice(-400)})`).toBe(0);
    const ob = cardOf(old, B);
    expect.soft(ob?.['name']?.S, 'the old name is replaced').toBe(NEW_NAME);
    expect.soft(Object.keys(ob ?? {}).sort(), 'the same fields, no more').toEqual(['country', 'created_at', 'modules', 'name', 'pk', 'sk', 'status', 'tenant_id']);
    expect.soft(tenantRows(old).filter((r) => r['sk']?.S === 'PROFILE' && r['tenant_id']?.S === B), 'still one card for B').toHaveLength(1);
  });

  test('AC-2 The written-once Put holds Mokoena Logistics; the old name is only the value the rename looks for; a later rename is never undone', async () => {
    once();
    test.setTimeout(3 * 60_000);
    // (a) The text: "Company B (demo)" appears once in the seed, as the :old value of the conditional update (F-3).
    const text = stripPyComments(readFileSync(SEED, 'utf8'));
    const at = [...text.matchAll(/Company B \(demo\)/g)].map((m) => m.index ?? 0);
    expect.soft(at.filter((i) => /:old/.test(text.slice(Math.max(0, i - 120), i))), 'the old name is in the seed as the :old value of the conditional update').toHaveLength(1);
    expect.soft(at.filter((i) => !/:old/.test(text.slice(Math.max(0, i - 120), i))), 'and nowhere else (not as the name a card is written with)').toEqual([]);
    // What the Put holds on its own: with the rename refused (its condition fails), a new world still ends with the new name.
    const putOnly = runSeed({ refuseNameUpdateFor: [`TENANT#${B}`] });
    expect(putOnly.code, `the seed still ends 0 when the rename is refused (${putOnly.stderr.slice(-400)})`).toBe(0);
    expect.soft(cardOf(putOnly, B)?.['name']?.S, 'the written-once Put itself holds Mokoena Logistics').toBe(NEW_NAME);

    // (b) The rename: only a card still saying the old name is renamed; anything else stays; a second run changes nothing.
    const withName = (name: string) => ({ tables: { [TENANTS]: [companyCard(A, 'Sunbird Bakery', { founding: { BOOL: true } }), companyCard(B, name)] } });
    const renamed = runSeed(withName(OLD_NAME));
    expect.soft(cardOf(renamed, B)?.['name']?.S, 'a card that says "Company B (demo)" is renamed on the next run').toBe(NEW_NAME);
    for (const kept of ['Renamed By Hand', 'Mokoena Logistics (Pty) Ltd', 'Company B', 'company b (demo)']) {
      const r = runSeed(withName(kept));
      expect.soft(cardOf(r, B)?.['name']?.S, `a card that says "${kept}" is left alone`).toBe(kept);
    }
    const again = runSeed(clone(renamed.world));
    expect.soft(fmt(cardOf(again, B)), 'a second run on the renamed world changes nothing on the card').toBe(fmt(cardOf(renamed, B)));
    const f2 = fresh();
    expect.soft(fmt(cardOf(second(), B)), 'and nothing on a new world\'s card either').toBe(fmt(cardOf(f2, B)));
  });

  test('AC-3 admin-b and manager-b exist in the right groups with their own secrets, a second run reuses them, and nothing prints a password or an address', async () => {
    once();
    test.setTimeout(3 * 60_000);
    const o = fresh();
    const o2 = second();
    expect(o2.code, 'the second run ends 0').toBe(0);
    const everyPassword = Object.values(o.secrets).map((s) => s.password);
    for (const n of NEW_LOGINS) {
      const u = cognitoUser(o, n.role);
      expect(u, `${n.role} exists as a login in the Naleko pool`).toBeTruthy();
      expect.soft([...(u?.groups ?? [])].sort(), `${n.role} is in ${n.group} and ${ROBOTS} and nothing else`).toEqual([n.group, ROBOTS].sort());
      expect.soft([u?.attrs['given_name'], u?.attrs['family_name']], `${n.role} is ${n.given} ${n.family} (invented test data)`).toEqual([n.given, n.family]);
      expect.soft([u?.attrs['email'], u?.attrs['email_verified']], `${n.role}'s address is the blackhole one, verified`).toEqual([login(n.role), 'true']);
      expect.soft(Object.keys(o.cognito.users.tf).filter((x) => x === login(n.role)), `${n.role} is not made in the TalentFlow pool`).toEqual([]);
      const s = secretOf(o, n.role);
      expect.soft(s?.username, `${SECRET_PREFIX}${n.role} holds the login's address`).toBe(login(n.role));
      expect.soft((s?.password ?? '').length >= 20, `${n.role}'s password is long and made by the seed`).toBe(true);
      expect.soft(u?.password, `${n.role} signs in with the password in its secret`).toBe(s?.password);
      expect.soft(everyPassword.filter((p) => p === s?.password), `${n.role}'s password is its own (no other login shares it)`).toHaveLength(1);
      expect.soft(o.createdSecrets, `${SECRET_PREFIX}${n.role} is created on the first run`).toContain(`${SECRET_PREFIX}${n.role}`);
      // Second run: the same login, the same secret, the same password, the same groups.
      const u2 = cognitoUser(o2, n.role);
      expect.soft(o2.createdSecrets, `${n.role}: the second run makes no secret`).toEqual([]);
      expect.soft(fmt(secretOf(o2, n.role)), `${n.role}: the secret is the one it was`).toBe(fmt(s));
      expect.soft([u2?.password, [...(u2?.groups ?? [])].sort()], `${n.role}: same password and groups after a second run`).toEqual([u?.password, [...(u?.groups ?? [])].sort()]);
    }
    // The logins count in the summary line is the number of logins really made (no fixed number left behind).
    const made = Object.keys(o.cognito.users.naleko).length + Object.keys(o.cognito.users.tf).length;
    const said = /logins (\d+);/.exec(o.stdout)?.[1];
    expect.soft(Number(said), 'the summary says how many logins there are').toBe(made);
    expect.soft(Object.keys(o.secrets).length, 'one secret per login').toBe(made);
    // Nothing prints a password, a sign-in address or a sub (output stays role names and counts).
    for (const run of [o, o2]) {
      const said = `${run.stdout}\n${run.stderr}`;
      for (const pw of Object.values(run.secrets).map((s) => s.password)) expect.soft(said.includes(pw), 'no password in the output').toBe(false);
      expect.soft(said, 'no sign-in address in the output').not.toMatch(/[\w.+-]+@[\w-]+\.[\w.-]+/);
      expect.soft(said, 'no sub in the output').not.toMatch(/sub-pepla-e2e/);
    }
    // Static: the seed holds no password written out (the one random generator is the only "Pp1!" it has).
    expect.soft((readFileSync(SEED, 'utf8').match(/Pp1!/g) ?? []).length, 'no password text added to the seed').toBe(1);
  });

  test('AC-4 hr-b, admin-b and manager-b each have exactly one Member row, for company B; nobody else has one; a login with no sub is skipped with a warning and the run still ends 0', async () => {
    once();
    test.setTimeout(4 * 60_000);
    const o = fresh();
    const rows = memberRows(o);
    const bSubs = ['hr-b', 'admin-b', 'manager-b'].map(subOf).sort();
    expect.soft(membersOf(o, B), 'company B has exactly these three Member rows').toEqual(bSubs);
    for (const role of ['hr-b', 'admin-b', 'manager-b']) {
      expect.soft(rows.filter((m) => m.sub === subOf(role)).map((m) => m.tenant), `${role} has exactly one Member row, for company B`).toEqual([B]);
    }
    const hrB = rows.find((m) => m.sub === subOf('hr-b'))?.row ?? {};
    for (const role of ['admin-b', 'manager-b']) {
      const row = rows.find((m) => m.sub === subOf(role))?.row ?? {};
      expect.soft(Object.keys(row).sort(), `${role}'s row has the same shape as hr-b's`).toEqual(Object.keys(hrB).sort());
      expect.soft([row['pk']?.S, row['sk']?.S, row['tenant_id']?.S], `${role}'s row names its login and company B`).toEqual([`USER#${subOf(role)}`, `TENANT#${B}`, B]);
    }
    // Nobody from company A or C holds a company B row, and the new logins hold no A or C row.
    expect.soft(membersOf(o, C), 'company C keeps its three walk logins').toEqual(['hr-c', 'tf-b', 'it-b'].map(subOf).sort());
    for (const m of membersOf(o, A)) expect.soft(bSubs.includes(m), `a company A login (${m.slice(0, 20)}…) has no company B row`).toBe(false);
    for (const role of ['admin-b', 'manager-b']) expect.soft(rows.filter((m) => m.sub === subOf(role) && m.tenant !== B), `${role} has no row for company A or C`).toEqual([]);
    expect.soft(rows.every((m) => rows.filter((x) => x.sub === m.sub).length === 1), 'no login belongs to two companies').toBe(true);

    // A login with no sub: its row is skipped with a warning, the others are still written, the run ends 0 (as it does today for hr-b).
    const base = warnings(o).length;
    for (const [missing, other] of [['admin-b', 'manager-b'], ['manager-b', 'admin-b']] as const) {
      const r = runSeed({ cognito: { nosub: [login(missing)] } });
      expect.soft(r.code, `${missing} without a sub: the run still ends 0 (${r.stderr.slice(-300)})`).toBe(0);
      expect.soft(membersOf(r, B).includes(subOf(missing)), `${missing} without a sub: no Member row is made for it`).toBe(false);
      expect.soft(membersOf(r, B), `${missing} without a sub: ${other}, hr-b and the rest are still written`).toEqual([subOf('hr-b'), subOf(other)].sort());
      expect.soft(warnings(r).length, `${missing} without a sub: a warning is printed`).toBeGreaterThan(base);
      expect.soft(cardOf(r, B)?.['name']?.S, `${missing} without a sub: company B's card is still written`).toBe(NEW_NAME);
    }
  });

  test('AC-5 Company B has six employees on the employees table, owned by its own HR, with no address shared with company A; company A\'s people and B\'s own walk person are untouched', async () => {
    once();
    test.setTimeout(3 * 60_000);
    const o = fresh();
    const emps = employeesOf(o);
    const ofB = emps.filter((r) => tenantOfRow(r) === B);
    const hr = cognitoUser(o, 'hr-b');
    const hrName = `${hr?.attrs['given_name']} ${hr?.attrs['family_name']}`;
    const hrStaffId = hr?.attrs['custom:staff_id'];
    const hrA = cognitoUser(o, 'hr');
    const hrAName = `${hrA?.attrs['given_name']} ${hrA?.attrs['family_name']}`;
    expect(hr, 'hr-b exists').toBeTruthy();
    for (const p of SIX) {
      const row = emps.find((r) => r['employee_id']?.S === idOf(p));
      expect(row, `${p.first} ${p.last} is on the employees table (id from ${emailOf(p)})`).toBeTruthy();
      expect.soft(
        [row?.['first_name']?.S, row?.['last_name']?.S, row?.['job_title']?.S, row?.['department']?.S, row?.['stage']?.S, row?.['tenant_id']?.S],
        `${p.first} ${p.last}: name, job, department, stage and company B`,
      ).toEqual([p.first, p.last, p.title, p.dept, p.stage, B]);
      expect.soft([row?.['email']?.S, row?.['seed']?.S], `${p.first} ${p.last}: a blackhole address of their own, tagged pepla-demo`).toEqual([emailOf(p), 'pepla-demo']);
      expect.soft([row?.['hr_staff_id']?.S, row?.['hr_staff_name']?.S, row?.['hr_staff_email']?.S], `${p.first} ${p.last}: added by company B's HR (hr-b), not company A's`).toEqual([hrStaffId, hrName, login('hr-b')]);
    }
    // Exactly the six and company B's own walk person (F-1): no more, no fewer.
    expect.soft(ofB.map((r) => r['employee_id']?.S).sort(), 'company B has the six and Other Walk-Test, nothing else').toEqual([...SIX.map(idOf), uuid5(WALK_B.email)].sort());
    expect.soft(new Set(SIX.map(idOf)).size, 'six different ids').toBe(6);
    // Three different looks (new, in the middle, done), so B's list is not a copy of A's.
    expect.soft(new Set(SIX.map((p) => p.stage)).size >= 3, 'the six are in at least three stages').toBe(true);
    // No documents, no consents, no ID numbers for the six: B's only document is the walk person's waiting letter.
    const sixIds = new Set(SIX.map(idOf));
    expect.soft((o.tables['documents'] ?? []).filter((d) => sixIds.has(d['employee_id']?.S)), 'no document for the six').toEqual([]);
    expect.soft((o.tables['employee_consents'] ?? []).filter((d) => sixIds.has(d['employee_id']?.S)), 'no consent row for the six').toEqual([]);
    expect.soft((o.tables['document-verification'] ?? []).filter((d) => sixIds.has(d['employeeId']?.S)), 'no verification row for the six').toEqual([]);
    for (const p of SIX) {
      const row = emps.find((r) => r['employee_id']?.S === idOf(p))!;
      expect.soft(Object.keys(row).filter((k) => /id_?number|national|passport|bank|salary|tax|dob|birth/i.test(k)), `${p.first}: no ID number, bank or salary field`).toEqual([]);
    }
    const bDocs = (o.tables['documents'] ?? []).filter((d) => tenantOfRow(d) === B);
    expect.soft(bDocs.map((d) => [d['document_id']?.S, d['ocr_status']?.S]), 'company B\'s one waiting letter is still there (Documents to check = 1)').toEqual([[WALK_B.doc, 'MANUAL_REVIEW']]);
    // B's own walk person is left as the seed always wrote it (onb-22 AC-7).
    const walk = emps.find((r) => r['employee_id']?.S === uuid5(WALK_B.email));
    expect.soft([walk?.['first_name']?.S, walk?.['last_name']?.S, walk?.['department']?.S, walk?.['job_title']?.S, walk?.['stage']?.S, walk?.['tenant_id']?.S], 'Other Walk-Test is untouched').toEqual(['Other', 'Walk-Test', 'Operations', 'New Starter', 'ACTIVE', B]);

    // Company A: the eight demo people are all there, each as the seed writes them for A, owned by A's HR; and no address is shared.
    const demo = demoPeople();
    expect(demo.map((d) => `${d.first} ${d.last}`), 'DEMO_PEOPLE still holds company A\'s eight people').toEqual(expect.arrayContaining(A_DEMO_NAMES));
    for (const d of demo) {
      const email = `pepla-demo-${d.first.toLowerCase()}.${d.last.toLowerCase().replace(/ /g, '')}@blackhole.postmarkapp.com`;
      const row = emps.find((r) => r['employee_id']?.S === uuid5(email));
      expect.soft(
        [row?.['first_name']?.S, row?.['last_name']?.S, row?.['department']?.S, row?.['job_title']?.S, row?.['stage']?.S, row?.['tenant_id']?.S, row?.['email']?.S],
        `${d.first} ${d.last} is still company A's, as DEMO_PEOPLE says`,
      ).toEqual([d.first, d.last, d.dept, d.title, d.stage, A, email]);
      expect.soft([row?.['hr_staff_name']?.S, row?.['hr_staff_email']?.S], `${d.first} ${d.last} is still added by company A's HR`).toEqual([hrAName, login('hr')]);
    }
    const aRows = emps.filter((r) => tenantOfRow(r) === A);
    expect.soft(aRows.filter((r) => String(r['email']?.S).startsWith('pepla-demo-b-')), 'none of company B\'s six is written as company A\'s').toEqual([]);
    expect.soft(aRows.filter((r) => JSON.stringify(r).includes(B)), 'no company A row carries company B\'s id').toEqual([]);
    const aAddr = new Set(aRows.map((r) => String(r['email']?.S).toLowerCase()));
    expect.soft(SIX.map(emailOf).filter((x) => aAddr.has(x)), 'no address of the six is on a company A row').toEqual([]);
    expect.soft(emps.filter((r) => tenantOfRow(r) !== B && tenantOfRow(r) !== A && !isNh395PausedCompany(tenantOfRow(r)) /* child lock nh-395.1: the paused company's one person */ && !isNh396CapLimitedCompany(tenantOfRow(r)) /* child lock nh-396-cap.1: company E's one invited person */).length, 'no employee row for another company').toBe(0);
    const everyAddr = emps.map((r) => String(r['email']?.S).toLowerCase());
    expect.soft(everyAddr.length - new Set(everyAddr).size, 'no address appears twice on the employees table').toBe(0);
    // A second run changes none of these rows.
    const o2 = second();
    const byId = (x: Out) => Object.fromEntries(employeesOf(x).map((r) => [String(r['employee_id']?.S), fmt(r)]));
    expect.soft(byId(o2), 'a second run leaves every employee row as it was').toEqual(byId(o));
  });

  test('AC-6 Company B\'s department list has Dispatch, Warehouse and Drivers on top of the starting four, written in one new version and never twice; A\'s and C\'s lists are byte for byte what they were', async () => {
    once();
    test.setTimeout(4 * 60_000);
    const starting = startingNames();
    const fleetId = /WALK_DEPARTMENT\s*=\s*\{"id":\s*"(dep_[0-9A-Za-z]+)"/.exec(readFileSync(SEED, 'utf8'))?.[1] ?? '';
    expect(starting.length, 'departments.mjs has its starting names').toBeGreaterThanOrEqual(4);
    expect(fleetId, 'the seed names the walk department\'s id').toMatch(/^dep_/);
    const startItems = starting.map((n, i) => ({ id: depId(i + 1), name: n }));
    // Today's world: A has the starting names and Fleet (v2), B the starting names and Dispatch (v2), C the starting names (v1).
    const today: Row[] = [
      departmentRow(A, 2, [...startItems, { id: fleetId, name: 'Fleet' }]),
      departmentRow(B, 2, [...startItems, { id: depId(20), name: 'Dispatch' }]),
      departmentRow(C, 1, startItems),
    ];
    const before = Object.fromEntries(today.map((r) => [String(r['tenant_id']!.S), fmt(r)]));
    const o = runSeed({ tables: { [TENANTS]: clone(today) } });
    expect(o.code, `a run on today's lists ends 0 (${o.stderr.slice(-400)})`).toBe(0);
    expect.soft(fmt(deptRowOf(o, A)), 'company A\'s list is byte for byte what it was (Fleet still in it)').toBe(before[A]);
    expect.soft(fmt(deptRowOf(o, C)), 'company C\'s list is byte for byte what it was').toBe(before[C]);
    const b = deptsOf(o, B)!;
    expect.soft(b.version, 'company B\'s list gets one new version for Warehouse and Drivers together').toBe(3);
    expect.soft(b.items.slice(0, starting.length + 1).map((d) => `${d.id} ${d.name} ${d.status}`), 'the five it had are kept, in order, with their ids').toEqual([...startItems, { id: depId(20), name: 'Dispatch' }].map((d) => `${d.id} ${d.name} ACTIVE`));
    const added = b.items.slice(starting.length + 1);
    expect.soft(added.map((d) => d.name).sort(), 'Warehouse and Drivers are the two added').toEqual(['Drivers', 'Warehouse']);
    expect.soft(added.every((d) => d.status === 'ACTIVE' && /^dep_[0-9A-HJKMNP-TV-Z]{26}$/.test(d.id)), 'each ACTIVE, with a new well-formed id').toBe(true);
    expect.soft(new Set(b.items.map((d) => d.id)).size, 'every id is different').toBe(b.items.length);
    expect.soft(new Set(b.names.map((n) => n.toLowerCase())).size, 'every department once').toBe(b.names.length);
    expect.soft(b.names.includes('Fleet'), 'B has no Fleet (that is A\'s)').toBe(false);
    expect.soft(deptsOf(o, A)!.names.filter((n) => ['Dispatch', 'Warehouse', 'Drivers'].includes(n)), 'A has none of B\'s').toEqual([]);
    // A second run writes nothing: all three rows are as they were.
    const again = runSeed(clone(o.world));
    for (const id of [A, B, C]) expect.soft(fmt(deptRowOf(again, id)), `a second run leaves ${id === A ? 'A' : id === B ? 'B' : 'C'}'s list as it was`).toBe(fmt(deptRowOf(o, id)));
    expect.soft(deptsOf(again, B)!.version, 'and B stays at version 3').toBe(3);

    // A name that is already there (any capitals) is not added again; the other one still is.
    const partial = runSeed({ tables: { [TENANTS]: [departmentRow(B, 2, [...startItems, { id: depId(20), name: 'Dispatch' }, { id: depId(21), name: 'warehouse' }])] } });
    const p = deptsOf(partial, B)!;
    expect.soft(p.names.filter((n) => n.toLowerCase() === 'warehouse'), 'an existing "warehouse" is not added again').toEqual(['warehouse']);
    expect.soft(p.names.filter((n) => n.toLowerCase() === 'drivers'), 'Drivers is added').toHaveLength(1);

    // A new world: starting names, Dispatch, Warehouse and Drivers once each, at version 3 or lower (the starting names, then Dispatch, then these).
    const f = fresh();
    const fb = deptsOf(f, B)!;
    expect.soft(fb.version, 'on a new world B\'s list ends at version 3 or lower').toBeLessThanOrEqual(3);
    expect.soft([...fb.names].sort(), 'on a new world: the starting names, Dispatch, Warehouse and Drivers, once each').toEqual([...starting, 'Dispatch', 'Warehouse', 'Drivers'].sort());
    expect.soft(fb.items.every((d) => d.status === 'ACTIVE'), 'all ACTIVE').toBe(true);
    expect.soft([...deptsOf(f, C)!.names].sort(), 'on a new world C has only the starting names').toEqual([...starting].sort());
    expect.soft([...deptsOf(f, A)!.names].sort(), 'on a new world A has the starting names and Fleet').toEqual([...starting, 'Fleet'].sort());
    for (const id of [A, B, C]) expect.soft(fmt(deptRowOf(second(), id)), 'a second run on a new world writes no list').toBe(fmt(deptRowOf(f, id)));
    // The six work in the departments their company has (spec section 3).
    for (const p of SIX) expect.soft(fb.names, `${p.first} works in ${p.dept}, a department B has`).toContain(p.dept);
  });

  test('AC-7 load-e2e-logins.py also exports E2E_ADMIN_B and E2E_MANAGER_B, each password masked, and every login it exported before', async () => {
    once();
    const r = runLoader();
    expect(r.code, `the loader ends 0 (${r.stderr.slice(-300)})`).toBe(0);
    const prefixes: Record<string, string> = {
      HR: 'hr', HR_B: 'hr-b', EMP: 'employee', IT: 'it', GUEST: 'guest', TF: 'tf', HR_C: 'hr-c', TF_B: 'tf-b', IT_B: 'it-b', VICTIM: 'victim', MANAGER: 'manager',
      HR_NOTICK: 'hr-notick', APPROVER: 'approver', HM_IT: 'hm-it', OFFER_TICK: 'offer-tick', TF_ONLY: 'tf-only', ADMIN_B: 'admin-b', MANAGER_B: 'manager-b',
    };
    const masks = r.stdout.split('\n').filter((l) => l.startsWith('::add-mask::')).map((l) => l.slice('::add-mask::'.length));
    for (const [prefix, role] of Object.entries(prefixes)) {
      expect.soft(r.env[`E2E_${prefix}_EMAIL`], `E2E_${prefix}_EMAIL is ${role}'s address`).toBe(login(role));
      expect.soft(r.env[`E2E_${prefix}_PASSWORD`], `E2E_${prefix}_PASSWORD is ${role}'s password`).toBe(fakePassword(role));
      expect.soft(masks.includes(fakePassword(role)), `${role}'s password is masked (an ::add-mask:: line)`).toBe(true);
      expect.soft(r.requested.includes(`${SECRET_PREFIX}${role}`), `the secret ${SECRET_PREFIX}${role} is read`).toBe(true);
    }
    expect.soft(r.stdout.split('\n').filter((l) => l.trim() && !l.startsWith('::add-mask::')), 'it prints nothing but the mask lines').toEqual([]);
    expect.soft(r.stderr.trim(), 'and nothing on stderr').toBe('');
    expect.soft(Object.entries(r.env).filter(([k, v]) => /_PASSWORD$/.test(k) && !masks.includes(v)).map(([k]) => k), 'every exported password is masked').toEqual([]);
    expect.soft(Object.keys(r.env).filter((k) => !/^E2E_[A-Z_]+_(EMAIL|PASSWORD)$/.test(k)), 'only E2E_*_EMAIL and E2E_*_PASSWORD are exported').toEqual([]);
    // Outside pepla-dev it still refuses, before it reads or writes anything.
    const other = runLoader('123456789012');
    expect.soft(other.code, 'outside pepla-dev it refuses').not.toBe(0);
    expect.soft([other.requested, other.envText], 'and reads and writes nothing').toEqual([[], '']);
    expect.soft(readFileSync(LOADER, 'utf8'), 'the loader is still the one that checks the account').toContain('424556617428');
  });

  test('AC-8 The older seed expectations stay: A and C as before, B onboarding only, no group made on the Naleko pool, an existing first-company card left alone', async () => {
    once();
    test.setTimeout(4 * 60_000);
    const o = fresh();
    // mod-01: the modules, set on every run.
    expect.soft(moduleSet(cardOf(o, A)), 'company A: onboarding, recruitment and the help desk (NH-617)').toEqual(['help_desk', 'onboarding', 'recruitment']);
    expect.soft(moduleSet(cardOf(o, B)), 'company B: onboarding only').toEqual(['onboarding']);
    expect.soft(moduleSet(cardOf(o, C)), 'company C: onboarding and recruitment').toEqual(['onboarding', 'recruitment']);
    // MT-02: company A's name; company C's card.
    expect.soft(cardOf(o, A)?.['name']?.S, 'company A is Sunbird Bakery (NH-388)').toBe('Sunbird Bakery');
    expect.soft([cardOf(o, C)?.['name']?.S, cardOf(o, C)?.['status']?.S, cardOf(o, C)?.['country']?.S], 'company C\'s card is as it was').toEqual(['Company C (walk)', 'ACTIVE', 'ZA']);
    expect.soft(Object.keys(cardOf(o, C) ?? {}).sort(), 'with no field added').toEqual(['country', 'created_at', 'modules', 'name', 'pk', 'sk', 'status', 'tenant_id']);
    // be-16: nothing is made on the Naleko pool (Terraform owns its groups) and every group a login uses exists there.
    expect.soft(o.createdGroups.filter((g) => g.pool === 'naleko'), 'no group is created on the Naleko pool').toEqual([]);
    const have = new Set(o.cognito.groups.naleko);
    for (const [name, u] of Object.entries(o.cognito.users.naleko)) {
      expect.soft(u.groups.filter((g) => !have.has(g)), `${name.slice(10, 30)}…: every group it is in is one Terraform makes`).toEqual([]);
    }
    // ten-01: a first-company card that is already there is left as it is (only a card named "Founding client" is renamed, by NH-388).
    const kept = runSeed({ tables: { [TENANTS]: [companyCard(A, 'Kept By Hand', { founding: { BOOL: true } })] } });
    expect.soft([cardOf(kept, A)?.['name']?.S, cardOf(kept, A)?.['founding']?.BOOL, cardOf(kept, A)?.['created_at']?.S], 'company A\'s card named by hand is left alone').toEqual(['Kept By Hand', true, '2026-11-17T00:00:00Z']);
    // The second company's HR login keeps its role and groups (many locked files sign in as hr-b).
    const hr = cognitoUser(o, 'hr-b');
    expect.soft(hr?.attrs['custom:role'], 'hr-b is still HR').toBe('hr_staff');
    expect.soft([...(hr?.groups ?? [])].sort(), 'with its groups').toEqual(expect.arrayContaining(['hr_staff', 'naleko-onboarding-hr', 'naleko-talentflow-hr', 'perm-recruitment', ROBOTS]));
    // The new logins are not HR and carry no Recruitment tick (company B has Onboarding only).
    for (const n of NEW_LOGINS) {
      const u = cognitoUser(o, n.role);
      expect.soft(u?.attrs['custom:role'] ?? '', `${n.role} is not given an HR role`).not.toBe('hr_staff');
      expect.soft(u?.groups.filter((g) => g.startsWith('perm-') || g === 'hr_staff'), `${n.role} holds no HR group or tick`).toEqual([]);
    }
    expect.soft(o.code, 'the whole seed ends 0').toBe(0);
    expect.soft(lines(o).filter((l) => /error/i.test(l) && !/^warning/i.test(l.trim())), 'no error line').toEqual([]);
  });

  // ------------------------------------------------------------------------------------------------ AC-9 on pepla-dev

  test('AC-9 @pepla-dev Company B\'s three logins sign in and read "Mokoena Logistics"; B\'s HR sees the six and Other Walk-Test on People (within 60 s) and none of A\'s; A\'s HR sees none of B\'s; B has onboarding only', async ({ page }, testInfo) => {
    test.skip(!ON_DEV, 'Runs on pepla-dev only: AC-1 to AC-8 hold the seed before merge.');
    test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once, at one width.');
    test.setTimeout(6 * 60_000);
    const env = (k: string): string => process.env[k] ?? '';
    const logins = {
      hrA: { email: env('E2E_HR_EMAIL'), password: env('E2E_HR_PASSWORD') },
      hrB: { email: env('E2E_HR_B_EMAIL'), password: env('E2E_HR_B_PASSWORD') },
      adminB: { email: env('E2E_ADMIN_B_EMAIL'), password: env('E2E_ADMIN_B_PASSWORD') },
      managerB: { email: env('E2E_MANAGER_B_EMAIL'), password: env('E2E_MANAGER_B_PASSWORD') },
    };
    for (const [k, v] of Object.entries(logins)) expect(v.email && v.password, `the ${k} login is loaded (load-e2e-logins.py)`).toBeTruthy();
    const { api, clientId, region } = devEnv();
    const tokenOf = async (l: { email: string; password: string }): Promise<string> => {
      const r = await page.request.post(`https://cognito-idp.${region}.amazonaws.com/`, {
        headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'AWSCognitoIdentityProviderService.InitiateAuth' },
        data: JSON.stringify({ AuthFlow: 'USER_PASSWORD_AUTH', ClientId: clientId, AuthParameters: { USERNAME: l.email, PASSWORD: l.password } }),
      });
      expect(r.status(), `${l.email.split('@')[0]} signs in at Cognito`).toBe(200);
      return ((await r.json()) as any).AuthenticationResult.IdToken as string;
    };
    const claimsOf = (jwt: string): Record<string, unknown> => JSON.parse(Buffer.from(jwt.split('.')[1]!, 'base64url').toString('utf8'));
    const get = async (token: string, path: string) => {
      const r = await page.request.get(`${api}${path}`, { headers: { Authorization: `Bearer ${token}` } });
      return { status: r.status(), body: (await r.json().catch(() => null)) as any };
    };
    const tokens = { hrA: await tokenOf(logins.hrA), hrB: await tokenOf(logins.hrB), adminB: await tokenOf(logins.adminB), managerB: await tokenOf(logins.managerB) };

    // Every B login lands in company B (a login with no Member row would land in A); A's HR does not.
    const companyOf = (t: string) => String(claimsOf(t)['tenant_id'] ?? '');
    expect(companyOf(tokens.hrB), 'company B\'s HR carries a company').toMatch(/^ten_[0-9a-z]{26}$/);
    expect.soft([companyOf(tokens.adminB), companyOf(tokens.managerB)], 'admin-b and manager-b carry the same company as hr-b').toEqual([companyOf(tokens.hrB), companyOf(tokens.hrB)]);
    expect.soft(companyOf(tokens.hrA), 'company A\'s HR carries another company').not.toBe(companyOf(tokens.hrB));

    // GET /v1/company (NH-388 step A): the name of each person's own company.
    for (const who of ['hrB', 'adminB', 'managerB'] as const) {
      const c = await get(tokens[who], '/v1/company');
      expect.soft([c.status, c.body?.name], `${who}: GET /v1/company answers Mokoena Logistics`).toEqual([200, NEW_NAME]);
    }
    // NH-411: company A's name on dev is whatever its card holds (renamed by hand, kept by the seed), so it is not written here.
    const ca = await get(tokens.hrA, '/v1/company');
    expect.soft(ca.status, 'company A\'s HR: GET /v1/company answers 200').toBe(200);
    expect.soft(typeof ca.body?.name === 'string' ? ca.body.name.trim() : '', 'company A\'s HR reads a name').not.toBe('');
    expect.soft(NOT_COMPANY_A.includes(ca.body?.name), `company A's HR reads its own name, not B's or the placeholder (got ${JSON.stringify(ca.body?.name)})`).toBe(false);
    const mb = await get(tokens.hrB, '/v1/company/modules');
    expect.soft([mb.status, mb.body], 'company B: modules are onboarding only').toEqual([200, { modules: ['onboarding'] }]);

    // People (GET /v1/people, HR only): the copy step runs after the seed, and the list may lag it by up to 60 seconds (NH-369 AC-17).
    const namesOf = async (token: string): Promise<string[]> => {
      const out: string[] = [];
      for (let p = 1; p < 200; p++) {
        const r = await get(token, `/v1/people?status=all&page=${p}`);
        expect(r.status, `People page ${p} answers 200`).toBe(200);
        for (const x of r.body?.people ?? []) out.push(`${x.first_name} ${x.last_name}`);
        if (p * (r.body?.page_size ?? 50) >= (r.body?.total ?? 0)) break;
      }
      return out;
    };
    const wanted = [...SIX.map((p) => `${p.first} ${p.last}`), 'Other Walk-Test'];
    await expect.poll(async () => { const names = await namesOf(tokens.hrB); return wanted.filter((n) => !names.includes(n)); }, { message: 'within 60 seconds B\'s HR sees the six and Other Walk-Test on People', timeout: 65_000, intervals: [5_000] }).toEqual([]);
    const bNames = await namesOf(tokens.hrB);
    const aOnly = [...A_DEMO_NAMES, 'Agent Walk-Test'];
    expect.soft(aOnly.filter((n) => bNames.includes(n)), 'B\'s People list holds none of company A\'s people').toEqual([]);
    const aNames = await namesOf(tokens.hrA);
    expect.soft(SIX.map((p) => `${p.first} ${p.last}`).filter((n) => aNames.includes(n)), 'A\'s People list holds none of company B\'s six').toEqual([]);
    expect.soft(aNames.includes('Other Walk-Test'), 'nor B\'s Other Walk-Test').toBe(false);
  });
});
