import { expect, test, type TestInfo } from '@playwright/test';
import { ON_DEV as DEV_ON, test as devTest } from './support/fixtures';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { attributes, blocks, stripComments } from './support/infra-harness';
import { changedFiles, baseCommit, baseInfra, textAt, textNow } from './support/rec-06.2/terraform';
import { policyLines, lambdaNamed, roleResourceOf } from './support/rec-04/iam';
import { saId } from './support/onb-03/lambda-harness';
import { Store, plain as plainAv, unmarshall } from './support/nh-365/store';
import { builder as itemsBuilder, events as eventsModule, record as streamRecord } from './support/nh-365/world';
import { statementsOf, rolePolicies, subBlocks, STACKS, filesOf } from './support/nh-365/terraform';
import { histItem } from './support/nh-417/world'; // child lock nh-366.5 (NH-417)
import {
  A, B, CIPHERS, CREATE_FILE, DEV_ACCOUNT, DOC, E, EMP, MAIL, MIRROR_FILE, NEW_BODY, PERSONAL, PLAIN_NUMBERS, PROD_ACCOUNT, REPO, REVIEW_FILE, SCRIPT_FILE, SECRET, STAFF, SUB, TABLE, TABLE_PROD,
  ask, av, bankVerification, coreRows, coreTransactions, countOf, countsOf, document, dynamoOps, employee, idVerification, itemOf, itemsOf, itemsWithPrefix, kmsDecrypts, kmsEncrypts, lambdaSettings, lambdaWorld,
  mirrorModule, oldStores, runScript, settingNames, transactionItems, verification, today, writesToCore,
  type Call, type Out, type Run, type Tables, type World,
} from './support/nh-366/world';

/**
 * NH-366 · ER-02 Copy today's people into the record and keep both written. Spec: onboarding-cards/specs/NH-366.md (spec check passed in two
 * rounds). Lock acceptance-lock/nh-366. Red card. Test writer's pins (the spec names behaviour, not function names) are T-366.1 to T-366.9 in
 * cards/nh-366.md: the three exports the tests call, the shape of the output lines, the field names `--check` prints.
 *
 * No screen: every test here runs once, at 1280 (the phone copy skips). AC-1 to AC-10 run the real copy script, the real module and the real
 * createEmployee and reviewDocumentVerification Lambdas, each in a fresh Node process against a fake AWS whose core-people table refuses what
 * DynamoDB refuses (support/nh-366/fake-aws). AC-11 to AC-13 read Terraform, the repository and the workflow as text and judge the pull request's
 * own diff (never a fixed commit). AC-14 is the one dev test (@pepla-dev): real KMS, real roles, the real stream, company separation.
 * Nothing here calls AWS (except AC-14 on dev), Postmark or any AI.
 */

const ON_DEV = process.env['ACCEPTANCE_TARGET'] === 'pepla-dev';
const once = (testInfo: TestInfo) => test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
const read = (rel: string) => readFileSync(join(REPO, rel), 'utf8');
/** AC-11 to AC-13 judge the pull request that INTRODUCES the copy (the module is not at the base yet). Later pull requests change other files and roles on purpose, and must not be failed by this lock. */
const introducing = () => textAt(baseCommit(), 'lambda/shared/people-mirror.mjs') === null;
const onlyIntroducing = () => test.skip(!introducing(), 'Judged on the pull request that introduces the copy; later pull requests change other things.');
const ID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const SECURE_KEYS = ['pk', 'sk', 'tenant_id', 'kind', 'person_id', 'origin', 'changed_by', 'changed_at', 'id_number', 'bank_account', 'proof_document_id'];
const COPY = 'migration:copy-employees';
const NEW_ID = saId('900202');
const DEV = (...a: string[]) => ['--env', 'dev', ...a];
const sts = (Account: string) => ({ Account, Arn: `arn:aws:sts::${Account}:assumed-role/nh366/nh366` });
const noCompanyOut = (t: Tables): Tables => ({ ...t, employees: t['employees']!.filter((r) => r['tenant_id'] !== undefined) });
const reads = (o: Out) => dynamoOps(o.calls).filter((c) => /^(Query|Scan|GetItem|BatchGetItem)$/.test(c.op ?? ''));
/** Every call that left the process for AWS: none may happen when the script refuses. */
const anyAws = (o: Out) => o.calls.filter((c) => c.service === 'dynamodb' || c.service === 'kms');
const sorted = <T,>(x: T[]) => [...x].sort();
const toPlain = (r: Record<string, any>) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, plainAv(v)]));
const rowPlain = (r: Record<string, any>) => unmarshall(r as any);
/** A plain employees row of the world, by id. */
const rowOf = (t: Tables, eid: string) => rowPlain(t['employees']!.find((r) => r['employee_id']?.S === eid)!);
let cachedApply: Out | undefined;
/** One apply on the full old world (shared by AC-1 to AC-3 and AC-6; the process is fresh and the world fixed, so it is the same each time). */
const applied = (): Out => (cachedApply ??= runScript(DEV('--apply'), { tables: oldStores(), sts: sts(DEV_ACCOUNT) }));
const people = [E.manual, E.offer, E.blank, E.sentinel, E.badLast4, E.unapproved, E.noVerif, E.notBase64, E.otherCo, E.rowOnly];

test.describe('NH-366 · ER-02 Copy today\'s people into the record', () => {
  // ---------------------------------------------------------------- AC-1 Field map

  test('AC-1 recordFromEmployee gives exactly D-366.2\'s table; status per D-366.4; today is the SAST date; nothing of the "not copied" list', async ({}, testInfo) => {
    once(testInfo);
    const m = await mirrorModule();
    for (const f of ['recordFromEmployee', 'sastDate', 'usable', 'mirrorNewEmployee', 'mirrorApprovedDocument']) expect.soft(typeof m[f], `lambda/shared/people-mirror.mjs exports ${f}()`).toBe('function');
    // today is the run's date in SAST (UTC+2): 23:30 UTC on 30 Nov is 1 Dec
    expect(m.sastDate(new Date('2026-11-30T23:30:00Z')), '23:30 UTC on 30 Nov is 1 Dec in SAST').toBe('2026-12-01');
    expect(m.sastDate(new Date('2026-11-30T21:59:59Z')), '21:59:59 UTC is still 30 Nov').toBe('2026-11-30');
    expect(m.sastDate('2026-11-30T22:00:00.000Z'), 'an ISO text works too; 22:00 UTC is midnight SAST').toBe('2026-12-01');
    for (const v of ['', '   ', 'NOT_FOUND', ' NOT_FOUND ', 'KMS_UNAVAILABLE', undefined, null]) expect.soft(m.usable(v as any), `usable(${JSON.stringify(v)}) is false`).toBe(false);
    for (const v of ['62123456789', ' abc ']) expect.soft(m.usable(v), `usable(${JSON.stringify(v)}) is true`).toBe(true);

    const t = oldStores();
    const TODAY = '2026-12-11';
    // a manual row, VERIFIED, start long ago: ACTIVE; capitals in the address are lower-cased
    const manual = m.recordFromEmployee(rowOf(t, E.manual), TODAY);
    expect(manual, 'a record').toBeTruthy();
    expect(manual).toMatchObject({ tenant_id: A, person_id: E.manual });
    expect(manual.profile).toMatchObject({ first_name: SECRET.first, last_name: SECRET.last, work_email: SECRET.email.toLowerCase(), phone: SECRET.phone, employee_id: E.manual, status: 'ACTIVE', start_date: '2024-02-01' });
    expect(manual.employment, 'EMP: the start date and source hr').toMatchObject({ start_date: '2024-02-01', source: 'hr' });
    expect(manual.job, 'JOB: effective from the start date, line 1, the title and department').toMatchObject({ effective_from: '2024-02-01', job_title: 'Baker', department: 'Kitchen' });
    expect(String(manual.job.seq), 'the first job line is seq 1').toBe('1');
    // an offer row: source offer:<id>; INVITED with a future date is NEW
    const offer = m.recordFromEmployee(rowOf(t, E.offer), TODAY);
    expect(offer.employment, 'the offer id is the source').toMatchObject({ source: 'offer:offer-7', start_date: '2099-03-02' });
    expect(offer.profile.status, 'INVITED and a future date: NEW').toBe('NEW');
    // a blank start date: the date part of created_at, for all three
    const blank = m.recordFromEmployee(rowOf(t, E.blank), TODAY);
    expect([blank.profile.start_date, blank.employment.start_date, blank.job.effective_from], 'one value for the three').toEqual(['2026-11-20', '2026-11-20', '2026-11-20']);
    expect([undefined, ''], 'no job title: none is invented').toContain(blank.job.job_title);
    // statuses
    const base = rowOf(t, E.manual);
    const status = (over: Record<string, unknown>) => m.recordFromEmployee({ ...base, ...over }, TODAY).profile.status;
    expect(status({ stage: 'VERIFIED', planned_start_date: '2026-12-11' }), 'VERIFIED and the start date is today: ACTIVE (on or before)').toBe('ACTIVE');
    expect(status({ stage: 'VERIFIED', planned_start_date: '2026-12-12' }), 'VERIFIED with a date tomorrow: NEW').toBe('NEW');
    expect(status({ stage: 'INVITED', planned_start_date: '2020-01-01' }), 'INVITED with a past date: NEW').toBe('NEW');
    expect(status({ stage: 'DOCUMENTS_SUBMITTED', planned_start_date: '2020-01-01' }), 'any other stage is NEW').toBe('NEW');
    // a row with no company or no id is not a record
    expect(m.recordFromEmployee({ ...base, tenant_id: undefined }, TODAY), 'no company: no record').toBeNull();
    expect(m.recordFromEmployee({ ...base, employee_id: undefined }, TODAY), 'no id: no record').toBeNull();
    // nothing of the "not copied" list, by name and by planted value
    const text = JSON.stringify([manual, offer, blank]);
    for (const k of ['middle_name', 'hr_staff_id', 'hr_staff_name', 'hr_staff_email', 'stage', 'step', 'riskBand', 'risk_band', 'sfn_task_token', 'activated_at', 'verified_at', 'user_sub', 'offer_accept_date', 'salary', 'id_number_encrypted', 'id_number_last4']) {
      expect.soft(text, `the record holds no "${k}"`).not.toContain(`"${k}"`);
    }
    for (const v of [SECRET.middle, SECRET.hrName, SECRET.hrEmail, SECRET.rowIdCt, 'sub-a1']) expect.soft(text, `the record holds none of the planted value ${v}`).not.toContain(v);
    // the inputs are the builder's: the new-person command accepts them and the job copy equals the JOB line
    const b = await itemsBuilder();
    const cmd = b.newPersonCommand(TABLE, { tenant_id: A, person_id: E.manual, origin: 'migration', changed_by: COPY, changed_at: '2026-12-11T08:00:00.000Z' }, { profile: manual.profile, employment: manual.employment, job: manual.job });
    const store = new Store(TABLE);
    await store.run(cmd);
    const prof = unmarshall(store.get(`TENANT#${A}#PERSON#${E.manual}`, 'PROFILE')!);
    expect(prof).toMatchObject({ job_title: 'Baker', department: 'Kitchen', status: 'ACTIVE', employee_id: E.manual });
  });

  // ---------------------------------------------------------------- AC-2 Items

  test('AC-2 The copy builds the record through the builder: keys, the link, EMP and JOB lines, due only for NEW with a future date, no HIST, origin migration on every item', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(3 * 60_000);
    const out = applied();
    expect(out.code, `the apply exits 0 even with a row that has no company (got ${out.code}: ${out.stderr.slice(-300)})`).toBeLessThanOrEqual(1);
    const rows = coreRows(out.tables);
    expect(rows.length, 'items were written').toBeGreaterThan(0);
    for (const r of rows) {
      expect.soft(r['origin'], `${r['pk']} ${r['sk']}: origin migration`).toBe('migration');
      expect.soft(r['changed_by'], `${r['pk']} ${r['sk']}: changed_by is the copy`).toBe(COPY);
      expect.soft(r['kind'], 'no HIST item on a copy: nothing changed').not.toBe('HIST');
      for (const k of ['middle_name', 'hr_staff_id', 'hr_staff_name', 'hr_staff_email', 'stage', 'step', 'riskBand', 'sfn_task_token', 'activated_at', 'verified_at', 'user_sub', 'offer_accept_date', 'salary']) {
        expect.soft(r, `${r['sk']}: no "${k}" attribute`).not.toHaveProperty(k);
      }
    }
    for (const eid of people) {
      const t = rowOf(oldStores(), eid);
      const pk = `TENANT#${A}#PERSON#${eid}`;
      const prof = itemOf(out.tables, eid, 'PROFILE');
      expect(prof, `${eid}: a PROFILE under company A's key`).toBeTruthy();
      expect.soft([prof!['pk'], prof!['person_id'], prof!['employee_id'], prof!['tenant_id']], 'key, person id = employee id, the link to the case, the company').toEqual([pk, eid, eid, A]);
      const start = /^\d{4}-\d{2}-\d{2}$/.test(String(t['planned_start_date'])) ? String(t['planned_start_date']) : String(t['created_at']).slice(0, 10);
      const emp = itemsWithPrefix(out.tables, eid, 'EMP#');
      const job = itemsWithPrefix(out.tables, eid, 'JOB#');
      expect.soft(emp.map((i) => i['sk']), `${eid}: one EMP line at EMP#<start>`).toEqual([`EMP#${start}`]);
      expect.soft(job.map((i) => i['sk']), `${eid}: one JOB line at JOB#<start>#1`).toEqual([`JOB#${start}#1`]);
      expect.soft([prof!['start_date'], emp[0]?.['start_date'], job[0]?.['effective_from']], 'one start date for the three').toEqual([start, start, start]);
      for (const f of ['job_title', 'department']) expect.soft(prof![f] ?? '', `${eid}: the ${f} on PROFILE equals the JOB line`).toBe(job[0]?.[f] ?? '');
      expect.soft(prof!['version'], 'version 1').toBe(1);
      const future = prof!['status'] === 'NEW' && start > today();
      // child lock nh-366.3 (NH-371 D-371.25): every NEW person carries a due key, on the later of the start date and today.
      if (prof!['status'] === 'NEW') {
        const days = future ? [start] : [today(), new Date().toISOString().slice(0, 10)]; // not later than today: today (the builder's own day, UTC or SAST)
        expect.soft([prof!['due'], days.map((d) => `${d}#${pk}#PROFILE`).includes(String(prof!['due_at']))], `${eid}: a NEW person carries a due key, on the start date when it is later than today, else on today`).toEqual(['DUE', true]);
      }
      else expect.soft([prof!['due'], prof!['due_at']], `${eid}: no due key`).toEqual([undefined, undefined]);
      expect.soft(emp[0]?.['source'], `${eid}: source`).toBe(eid === E.offer ? 'offer:offer-7' : 'hr');
    }
    // company A's people are not under B's key and the person with no company is nowhere
    expect(itemsOf(out.tables, E.noCompany, A).length + itemsOf(out.tables, E.noCompany, B).length, 'the row with no company is not copied').toBe(0);
    expect(rows.filter((r) => String(r['pk']).includes(E.noCompany)).length, 'nowhere under any key').toBe(0);
    // the list order key and the offer person's due key
    expect(itemOf(out.tables, E.offer, 'PROFILE')!['list_key'], 'the list key sorts by status, last name, first name').toBe('NEW#dube#sipho');
    expect(itemOf(out.tables, E.manual, 'PROFILE')).toMatchObject({ status: 'ACTIVE', work_email: SECRET.email.toLowerCase(), first_name: SECRET.first });
  });

  // ---------------------------------------------------------------- AC-3 SECURE

  test('AC-3 SECURE: the approved document wins over the row; unusable values skipped and counted; bank encrypted as one JSON text; never decrypted; no plain number anywhere', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(3 * 60_000);
    const out = applied();
    const sec = (eid: string, t = A) => itemOf(out.tables, eid, 'SECURE', t);
    // the approved NATIONAL_ID document wins over the row; the cipher is copied byte for byte
    expect(sec(E.manual)?.['id_number'], 'manual: the approved ID document wins over the row').toEqual({ ct: SECRET.docIdCt, last4: SECRET.docIdLast4 });
    // the bank: the newest approved letter (hr_reviewed_at), one cipher for the whole bank value
    const bank = sec(E.manual)?.['bank_account'];
    expect(bank, 'manual: a bank value').toBeTruthy();
    expect(Object.keys(bank).sort(), 'only { ct, last4 }').toEqual(['ct', 'last4']);
    expect(bank.last4, 'the last four of the newest approved letter').toBe(SECRET.accountLast4);
    const text = JSON.stringify({ bank: SECRET.bank, branch: SECRET.branch, type: SECRET.acctType, account_number: SECRET.account });
    const encrypts = kmsEncrypts(out.calls);
    expect(encrypts.map((c) => c.plaintext), 'the encrypt function is called once, with exactly the JSON of D-366.6 (never with NOT_FOUND)').toEqual([text]);
    for (const c of encrypts) expect.soft(String(c.keyId), 'under the PII key (alias or ARN)').toMatch(/^(alias\/naleko-onboarding-pii|arn:aws:kms:[^\s]+)$/);
    expect(Buffer.from(bank.ct, 'base64').toString('utf8'), 'what the fake KMS made of that text').toBe(`kms:${text}`);
    expect(sec(E.manual)).not.toHaveProperty('bank_hash');
    expect([DOC.id, DOC.bank2], 'proof_document_id names a documents row of this person').toContain(sec(E.manual)?.['proof_document_id']);
    for (const r of coreRows(out.tables).filter((x) => x['sk'] === 'SECURE')) {
      expect.soft(Object.keys(r).filter((k) => !SECURE_KEYS.includes(k)), `${r['pk']}: only the attributes buildItem('SECURE') would give`).toEqual([]);
      expect.soft([r['kind'], r['origin'], r['changed_by']], 'kind, origin, changed_by').toEqual(['SECURE', 'migration', COPY]);
    }
    // the row's own cipher when no approved document exists
    expect(sec(E.rowOnly)?.['id_number'], 'rowOnly: the row\'s cipher and last four').toEqual({ ct: SECRET.rowIdCt, last4: SECRET.rowIdLast4 });
    // unusable values are skipped and counted, the person is still recorded
    for (const [eid, why] of [[E.sentinel, 'KMS_UNAVAILABLE and a bank letter with NOT_FOUND'], [E.notBase64, 'a cipher that is not base64']] as const) {
      expect.soft(sec(eid), `${eid}: ${why}: no SECURE item`).toBeUndefined();
      expect.soft(itemOf(out.tables, eid, 'PROFILE'), `${eid}: the person is still recorded`).toBeTruthy();
    }
    expect(countOf(countsOf(out.stdout), 'unusable'), 'unusable values are counted').toBeGreaterThanOrEqual(2);
    // a bad last four: the value is written without it, and PROFILE, EMP and JOB are written
    expect(sec(E.badLast4)?.['id_number'], 'badLast4: the cipher without last4').toEqual({ ct: SECRET.rowIdCt });
    expect(itemOf(out.tables, E.badLast4, 'PROFILE'), 'badLast4: PROFILE').toBeTruthy();
    expect(itemsWithPrefix(out.tables, E.badLast4, 'EMP#').length + itemsWithPrefix(out.tables, E.badLast4, 'JOB#').length, 'badLast4: EMP and JOB').toBe(2);
    // not approved by a person: ignored (the model's own PASSED on the verification, a FAILED one, a MANUAL_REVIEW one)
    expect(sec(E.unapproved), 'unapproved: no SECURE').toBeUndefined();
    // a document with no verification_id, or whose verification is another company's: skipped and counted
    expect(sec(E.noVerif), 'noVerif: no SECURE').toBeUndefined();
    expect(sec(E.otherCo), 'otherCo: company B\'s verification is not used').toBeUndefined();
    expect(countOf(countsOf(out.stdout), 'ignored'), 'a verification of another company is ignored and counted').toBeGreaterThanOrEqual(1);
    // never decrypted, never in clear
    expect(kmsDecrypts(out.calls).length, 'no Decrypt call: the ID cipher is copied as it is').toBe(0);
    const items = JSON.stringify(coreRows(out.tables));
    for (const n of PLAIN_NUMBERS) expect.soft(items, `no item holds the plain number ${n.slice(0, 4)}...`).not.toContain(n);
    for (const n of [...PLAIN_NUMBERS, ...CIPHERS, ...PERSONAL, SECRET.rowIdLast4, SECRET.docIdLast4, SECRET.accountLast4]) expect.soft(out.all, `no output, log line or error holds ${n.slice(0, 5)}...`).not.toContain(n);
    for (const v of [SECRET.middle, SECRET.hrName, SECRET.hrEmail]) expect.soft(items, `the record holds nothing of ${v.slice(0, 6)}...`).not.toContain(v);
    // the ID last four of the plain number never leaves the cipher text either (nothing but the encrypted JSON holds the bank name)
    expect(items.includes(SECRET.bank), 'the bank name is only inside the cipher').toBe(false);
  });

  // ---------------------------------------------------------------- AC-4 Script safety

  test('AC-4 Script safety: dry run by default; the account is checked before any read and fails closed; prod needs its flag; counts only; exit codes; --tenant', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(5 * 60_000);
    const world = (account: string | undefined, extra: Record<string, unknown> = {}) => ({ tables: oldStores(), ...(account ? { sts: sts(account) } : {}), ...extra });
    const noRead = (o: Out, what: string) => { expect.soft(anyAws(o).length, `${what}: nothing was read or written`).toBe(0); };

    // No flag: a dry run. Zero writes, counts, exit 0 or 1 never a write.
    const dry = runScript(DEV(), world(DEV_ACCOUNT));
    expect(dry.writes, 'no flag: no write at all').toEqual([]);
    expect(JSON.stringify(dry.tables[TABLE]), 'no flag: the table is unchanged').toBe('[]');
    expect(reads(dry).length, 'a dry run reads').toBeGreaterThan(0);
    expect(Object.keys(countsOf(dry.stdout)).length, 'a dry run prints counts').toBeGreaterThan(0);
    expect(countOf(countsOf(dry.stdout), 'no company'), 'the row with no company is counted').toBe(1);
    expect(countOf(countsOf(dry.stdout), 'start date taken from creation'), 'a blank start date is counted').toBeGreaterThanOrEqual(1);

    // Prod: --apply needs --prod-account, before any read
    for (const [args, what] of [[['--env', 'prod', '--apply'], 'prod --apply without --prod-account'], [['--env', 'prod', '--apply', '--prod-account', DEV_ACCOUNT], 'prod --apply with the wrong --prod-account']] as const) {
      const o = runScript([...args], world(PROD_ACCOUNT));
      expect.soft(o.code, `${what}: exit 2`).toBe(2);
      noRead(o, what);
    }
    // the account the login reaches must match --env, before any read, in every mode
    for (const mode of [[], ['--apply'], ['--check']]) {
      const prodOnDev = runScript(['--env', 'prod', ...mode, ...(mode[0] === '--apply' ? ['--prod-account', PROD_ACCOUNT] : [])], world(DEV_ACCOUNT));
      expect.soft(prodOnDev.code, `--env prod with the dev login ${mode.join(' ') || '(dry run)'}: exit 2`).toBe(2);
      noRead(prodOnDev, `--env prod with the dev login ${mode.join(' ') || '(dry run)'}`);
      const devOnProd = runScript(['--env', 'dev', ...mode], world(PROD_ACCOUNT));
      expect.soft(devOnProd.code, `--env dev with the prod login ${mode.join(' ') || '(dry run)'}: exit 2`).toBe(2);
      noRead(devOnProd, `--env dev with the prod login ${mode.join(' ') || '(dry run)'}`);
    }
    // it fails closed: when AWS gives no answer, --apply (any env) and every prod run refuse with exit 2 and read nothing
    for (const args of [['--env', 'dev', '--apply'], ['--env', 'prod'], ['--env', 'prod', '--check'], ['--env', 'prod', '--apply', '--prod-account', PROD_ACCOUNT]]) {
      const o = runScript(args, world(undefined, { stsFails: true }));
      expect.soft(o.code, `no STS answer: ${args.join(' ')}: exit 2`).toBe(2);
      noRead(o, `no STS answer: ${args.join(' ')}`);
    }
    // ... and only a dev dry run or a dev check may go on (with a warning)
    for (const mode of [[], ['--check']]) {
      const o = runScript(DEV(...mode), world(undefined, { stsFails: true }));
      expect.soft(o.code, `no STS answer, dev ${mode.join(' ') || 'dry run'}: it goes on (exit 0 or 1)`).toBeLessThanOrEqual(1);
      expect.soft(reads(o).length, 'it reads').toBeGreaterThan(0);
      expect.soft(o.writes, 'it writes nothing').toEqual([]);
      expect.soft(`${o.stderr}\n${o.stdout}`, 'it warns that the account was not checked').toMatch(/warn|not checked|could not/i);
    }
    // prod apply with the flag and the prod login goes on, and writes the prod table only
    const prod = runScript(['--env', 'prod', '--apply', '--prod-account', PROD_ACCOUNT], world(PROD_ACCOUNT));
    expect(prod.code, `prod apply with the flag: goes on (got ${prod.code} ${prod.stderr.slice(-200)})`).toBeLessThanOrEqual(1);
    expect(prod.writes.length, 'it writes').toBeGreaterThan(0);
    expect(sorted([...new Set(prod.writes.flatMap((c) => c.op === 'TransactWriteItems' ? transactionItems(c).map((i) => String(i.p.TableName)) : [String(c.table)]))]), 'only the prod core-people table').toEqual([TABLE_PROD]);

    // bad usage: exit 2, nothing read
    for (const args of [[], ['--env', 'stage'], ['--env', 'dev', '--tenant', 'nope'], ['--env']]) {
      const o = runScript(args, world(DEV_ACCOUNT));
      expect.soft(o.code, `bad usage ${JSON.stringify(args)}: exit 2`).toBe(2);
      noRead(o, `bad usage ${JSON.stringify(args)}`);
    }

    // --tenant restricts a run to one company and touches no other; the script writes only core-people
    const onlyA = runScript(DEV('--apply', '--tenant', A), world(DEV_ACCOUNT));
    expect(coreRows(onlyA.tables).every((r) => String(r['pk']).startsWith(`TENANT#${A}#`)), '--tenant A: nothing under another company\'s key').toBe(true);
    expect(itemsOf(onlyA.tables, E.b1, B).length, '--tenant A: company B\'s person is untouched').toBe(0);
    const onlyB = runScript(DEV('--apply', '--tenant', B), world(DEV_ACCOUNT));
    expect(sorted([...new Set(coreRows(onlyB.tables).map((r) => r['person_id']))]), '--tenant B: only B\'s person').toEqual([E.b1]);
    expect(sorted([...new Set(onlyA.writes.flatMap((c) => c.op === 'TransactWriteItems' ? transactionItems(c).map((i) => String(i.p.TableName)) : [String(c.table)]))]), 'it writes core-people and nothing else').toEqual([TABLE]);

    // counts only: no employee id, name, address, number or cipher in what an apply or a dry run prints
    for (const o of [dry, applied()]) {
      for (const v of [...PLAIN_NUMBERS, ...CIPHERS, ...PERSONAL, SECRET.rowIdLast4, SECRET.docIdLast4, SECRET.accountLast4]) expect.soft(o.all, `output holds nothing like ${v.slice(0, 5)}...`).not.toContain(v);
      expect.soft(o.all.match(ID_RE) ?? [], 'no employee id in an apply or a dry run').toEqual([]);
    }

    // --check: exit 0 when clean, 1 on a row with no company (and prints only ids and field names)
    const clean = oldStores();
    const copied = runScript(DEV('--apply'), { tables: noCompanyOut(clean), sts: sts(DEV_ACCOUNT) });
    const ok = runScript(DEV('--check'), { tables: copied.tables, sts: sts(DEV_ACCOUNT) });
    expect(ok.code, `--check on matching stores: exit 0 (got ${ok.code}: ${ok.stdout.slice(-300)})`).toBe(0);
    expect(ok.writes, '--check writes nothing').toEqual([]);
    const nc = runScript(DEV('--check'), { tables: { ...copied.tables, employees: oldStores()['employees']! }, sts: sts(DEV_ACCOUNT) });
    expect(nc.code, '--check with a row that has no company: exit 1').toBe(1);
    expect(countOf(countsOf(nc.stdout), 'no company'), 'it counts it').toBe(1);
  });

  // ---------------------------------------------------------------- AC-5 Repeat-safe

  test('AC-5 Repeat-safe: a second apply writes nothing; an existing PROFILE is never changed; a filled secure field is never overwritten; no delete, no REMOVE, no scan of core-people', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(5 * 60_000);
    const first = runScript(DEV('--apply'), { tables: oldStores(), sts: sts(DEV_ACCOUNT) });
    const second = runScript(DEV('--apply'), { tables: first.tables, sts: sts(DEV_ACCOUNT) });
    expect(second.writes, 'a second apply writes nothing').toEqual([]);
    expect(JSON.stringify(second.tables[TABLE]), 'the table is identical').toBe(JSON.stringify(first.tables[TABLE]));
    expect(countOf(countsOf(second.stdout), 'already there'), 'everyone with a company is counted "already there"').toBe(people.length + 1);
    expect(kmsEncrypts(second.calls).length, 'nothing is encrypted again').toBe(0);

    // an existing PROFILE is never changed, whatever its origin or version, and even when the row's value differs
    for (const over of [{ origin: 'upload', version: { N: '7' } }, { origin: 'migration', version: { N: '1' } }, { origin: 'app', version: { N: '3' } }]) {
      const t = structuredClone(first.tables);
      t[TABLE] = t[TABLE]!.filter((r) => !String(r['pk']?.S).endsWith(`#${E.manual}`) || r['sk']?.S === 'PROFILE');
      const prof = t[TABLE]!.find((r) => r['pk']?.S === `TENANT#${A}#PERSON#${E.manual}`)!;
      Object.assign(prof, over, { phone: { S: 'planted-different-phone' }, first_name: { S: 'Planted-different-first' } });
      const before = JSON.stringify(prof);
      const o = runScript(DEV('--apply'), { tables: t, sts: sts(DEV_ACCOUNT) });
      const after = o.tables[TABLE]!.find((r) => r['pk']?.S === `TENANT#${A}#PERSON#${E.manual}` && r['sk']?.S === 'PROFILE')!;
      expect.soft(JSON.stringify(after), `an existing PROFILE (${over.origin}, version ${over.version.N}) is not changed`).toBe(before);
      expect.soft(o.writes.filter((c) => JSON.stringify(c.input).includes(`#${E.manual}`) && /UpdateItem|PutItem/.test(c.op ?? '') && JSON.stringify(c.input).includes('"PROFILE"')).length, 'nothing is written to that PROFILE').toBe(0);
    }

    // a filled secure field is never overwritten, even by a different approved value; an empty one is filled
    const t = structuredClone(first.tables);
    t[TABLE] = t[TABLE]!.filter((r) => !(r['pk']?.S === `TENANT#${A}#PERSON#${E.manual}` && r['sk']?.S === 'SECURE'));
    t[TABLE]!.push(av({ pk: `TENANT#${A}#PERSON#${E.manual}`, sk: 'SECURE', tenant_id: A, kind: 'SECURE', person_id: E.manual, origin: 'app', changed_by: 'staff-1', changed_at: '2026-12-01T08:00:00.000Z', id_number: { ct: 'T0xERVRJRA==', last4: '1111' } }));
    const o = runScript(DEV('--apply'), { tables: t, sts: sts(DEV_ACCOUNT) });
    const sec = itemOf(o.tables, E.manual, 'SECURE')!;
    expect(sec['id_number'], 'the filled ID value is kept').toEqual({ ct: 'T0xERVRJRA==', last4: '1111' });
    expect(sec['bank_account'], 'the empty bank value is filled').toBeTruthy();
    expect(countOf(countsOf(o.stdout), 'kept'), 'the kept value is counted').toBeGreaterThanOrEqual(1);
    const o2 = runScript(DEV('--apply'), { tables: o.tables, sts: sts(DEV_ACCOUNT) });
    expect(o2.writes, 'and then nothing more to do').toEqual([]);

    // no delete anywhere: not in the files, not in a call
    const text = [SCRIPT_FILE, MIRROR_FILE].filter((f) => existsSync(f)).map((f) => stripComments(readFileSync(f, 'utf8'))).join('\n');
    expect(text.length, 'the module and the script exist').toBeGreaterThan(500);
    expect(text, 'no Delete, REMOVE or BatchWrite in the script or the module').not.toMatch(/DeleteItem|DeleteCommand|\bDelete\s*:|BatchWrite|\bREMOVE\b|\bremove\s+\w+\s*=/);
    for (const c of [...first.calls, ...second.calls, ...o.calls].filter((x) => x.service === 'dynamodb')) {
      expect.soft(c.op, 'no delete or batch write call').not.toMatch(/^(DeleteItem|BatchWriteItem)$/);
      if (c.op === 'TransactWriteItems') for (const i of transactionItems(c)) expect.soft(i.action, 'no Delete in a transaction').not.toBe('Delete');
      if (c.op === 'Scan') expect.soft(c.input?.TableName, 'no Scan of core-people').not.toMatch(/core-people/);
      if (c.op === 'UpdateItem' || c.op === 'TransactWriteItems') expect.soft(JSON.stringify(c.input), 'no REMOVE in any update').not.toMatch(/\bREMOVE\b/);
    }
    // every transaction holds one person and at most 25 items
    for (const c of coreTransactions(first.calls)) {
      const items = transactionItems(c);
      expect.soft(items.length, 'at most 25 items').toBeLessThanOrEqual(25);
      expect.soft(new Set(items.map((i) => (i.p.Item ?? i.p.Key).pk.S)).size, 'one person per transaction').toBe(1);
    }
  });

  // ---------------------------------------------------------------- AC-6 Company walk

  test('AC-6 Company walk: each row under its own company; no company means not copied, counted and --check fails; another company\'s verification ignored; the approval write refuses another company\'s PROFILE', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(5 * 60_000);
    const out = applied();
    // every item sits under its own company's key and carries it; B's person is only under B, A's only under A
    for (const r of coreRows(out.tables)) expect.soft(String(r['pk']).startsWith(`TENANT#${r['tenant_id']}#PERSON#`), `${r['pk']}: the key's company is the item's`).toBe(true);
    expect(itemOf(out.tables, E.b1, 'PROFILE', B), 'company B\'s person under B').toBeTruthy();
    expect(itemOf(out.tables, E.b1, 'PROFILE', A), 'company B\'s person not under A').toBeUndefined();
    for (const eid of people) expect.soft(itemOf(out.tables, eid, 'PROFILE', B), `${eid}: company A's person is not under B`).toBeUndefined();
    expect(itemOf(out.tables, E.b1, 'SECURE', B)?.['id_number'], 'B\'s own verification fills B\'s person').toEqual({ ct: 'Qk9ORVNJREVOQ0lQSEVS', last4: '4321' });
    // a row with no company: not written, counted
    expect(countOf(countsOf(out.stdout), 'no company'), 'counted').toBe(1);
    const check = runScript(DEV('--check'), { tables: out.tables, sts: sts(DEV_ACCOUNT) });
    expect(check.code, '--check exits 1 on a row with no company').toBe(1);
    // a company-A approved ID document whose verification is company B's is ignored too
    const t = oldStores();
    t['documents']!.push(document(E.rowOnly, 'doc-x-id', 'NATIONAL_ID'));
    t['document-verification']!.push(idVerification(E.rowOnly, 'doc-x-id', 'Q09NUEFOWUJJRA==', '9999', { tenant_id: B }));
    const mixed = runScript(DEV('--apply'), { tables: t, sts: sts(DEV_ACCOUNT) });
    expect(itemOf(mixed.tables, E.rowOnly, 'SECURE')?.['id_number'], 'B\'s verification is not used for A\'s person: the row\'s own cipher stays').toEqual({ ct: SECRET.rowIdCt, last4: SECRET.rowIdLast4 });
    expect(JSON.stringify(coreRows(mixed.tables)), 'nothing of B\'s verification reaches any item').not.toContain('Q09NUEFOWUJJRA==');
    // the person's id is never under two companies after a mixed run
    const owners = new Map<string, Set<string>>();
    for (const r of coreRows(mixed.tables)) { const id = String(r['pk']).split('#PERSON#')[1]!; (owners.get(id) ?? owners.set(id, new Set()).get(id)!).add(String(r['tenant_id'])); }
    for (const [id, set] of owners) expect.soft([...set].length, `${id} is under one company`).toBe(1);
  });

  // ---------------------------------------------------------------- AC-7 Silent copy, loud app

  test('AC-7 A script write makes no event; a createEmployee write makes person.created with origin app and no value in it', async ({}, testInfo) => {
    once(testInfo);
    const events = await eventsModule();
    const eventsOf = (items: Record<string, any>[]) => items.map((img) => {
      const r = streamRecord('INSERT', img);
      try { return events.eventFor(r); } catch (e) { return { threw: String(e) }; }
    });
    // the script: every item it wrote, as an INSERT on the stream
    const o = applied();
    const written = coreRows(o.tables);
    expect(written.length, 'the copy wrote items').toBeGreaterThan(10);
    const fromScript = eventsOf(written).filter((e) => e);
    expect(fromScript, 'a script write makes no event at all (origin migration)').toEqual([]);
    expect(new Set(written.map((i) => i['origin'])), 'every script item says origin migration').toEqual(new Set(['migration']));

    // createEmployee: a real new person, through the real Lambda
    const run = ask('createEmployee', 'hrA', { method: 'POST', body: NEW_BODY({ id_number: NEW_ID }) });
    expect(run.status, `createEmployee answers 201 (${run.raw.slice(0, 200)})`).toBe(201);
    const eid = String((run.body as any)?.employee_id ?? (run.body as any)?.employee?.employee_id ?? '');
    expect(eid, 'the answer carries the new id').toMatch(ID_RE);
    const items = itemsOf(run.tables, eid);
    expect(items.map((i) => i['sk']).sort(), 'PROFILE, EMP, JOB and the secure item are written').toEqual(['EMP#2099-02-01', 'JOB#2099-02-01#1', 'PROFILE', 'SECURE']);
    const evs = eventsOf(items).filter((e): e is { detailType: string; detail: any } => !!e);
    const created = evs.filter((e) => e.detailType === 'person.created');
    expect(created.length, 'exactly one person.created').toBe(1);
    expect(created[0]!.detail.origin, 'origin app').toBe('app');
    expect(created[0]!.detail.employee_id, 'employee_id is in the detail').toBe(eid);
    expect(created[0]!.detail.person_id).toBe(eid);
    expect(created[0]!.detail.tenant_id).toBe(A);
    const text = JSON.stringify(evs);
    for (const v of [...PLAIN_NUMBERS, NEW_ID, ...PERSONAL, SECRET.rowIdLast4, NEW_ID.slice(-4), 'Junior baker', 'Operations']) expect.soft(text, `no value "${v}" in any event`).not.toContain(v);
    for (const e of evs) expect.soft(e.detail.origin, 'every event of the create says app').toBe('app');
  });

  // ---------------------------------------------------------------- AC-8 createEmployee writes the record too

  test('AC-8 createEmployee: the record is written in one transaction that holds the employee row as its first item (child lock nh-366.6, NH-490); a failure there changes nothing HR sees; refusals write nothing', async ({}, testInfo) => {
    once(testInfo);
    const ok = ask('createEmployee', 'hrA', { method: 'POST', body: NEW_BODY({ id_number: NEW_ID }) });
    expect(ok.status, `201 (${ok.raw.slice(0, 200)})`).toBe(201);
    const eid = String((ok.body as any)?.employee_id ?? (ok.body as any)?.employee?.employee_id ?? '');
    const row = (ok.tables['employees'] ?? []).map(rowPlain).find((r) => r['employee_id'] === eid)!;
    expect(row, 'the employees row exists').toBeTruthy();
    const txs = coreTransactions(ok.calls);
    expect(txs.length, 'exactly one transaction on core-people').toBe(1);
    // prod settings (only what lambdas.tf gives createEmployee: TENANTS_TABLE): the one transaction goes to the prod table, none to the dev table
    const wc = lambdaWorld({ [TABLE_PROD]: [] });
    wc.tables['naleko-people-prod-tenants'] = wc.tables['naleko-people-dev-tenants']!;
    delete wc.tables['naleko-people-dev-tenants'];
    const onProd = ask('createEmployee', 'hrA', { method: 'POST', body: NEW_BODY({ id_number: NEW_ID }) }, wc, { TENANTS_TABLE: 'naleko-people-prod-tenants' });
    expect(onProd.status, `prod settings: 201 (${onProd.raw.slice(0, 160)})`).toBe(201);
    const prodTxs = coreTransactions(onProd.calls);
    expect(prodTxs.length, 'prod settings: exactly one transaction on core-people').toBe(1);
    // Child lock nh-366.6 (NH-490): the employees row is the first item of that one transaction, so the record lands with it or not at all.
    expect(sorted([...new Set(transactionItems(prodTxs[0]!).map((i) => String(i.p.TableName)))]), 'prod settings: the employees table and the prod core-people table only').toEqual(sorted(['employees', TABLE_PROD]));
    expect(JSON.stringify(onProd.calls), 'prod settings: the dev core-people table is never named').not.toContain(TABLE);
    const dyn = dynamoOps(ok.calls);
    const [head, ...rest] = transactionItems(txs[0]!);
    expect([head?.action, head?.p?.TableName, head?.p?.Item?.employee_id?.S], 'the employees row is the first item of the transaction').toEqual(['Put', 'employees', eid]);
    expect(head?.p?.ConditionExpression, 'the employees row keeps its condition: never over a person who is there').toContain('attribute_not_exists');
    expect(rest.length, 'the record items follow it').toBeGreaterThan(0);
    expect(rest.filter((i) => !String(i.p?.TableName).endsWith('-core-people')).map((i) => i.p?.TableName), 'every other item is on core-people').toEqual([]);
    expect(dyn.filter((c) => /^(PutItem|BatchWriteItem)$/.test(String(c.op)) && c.table === 'employees'), 'no Put of the employees row of its own').toEqual([]);
    const putIdx = dyn.indexOf(txs[0]!);
    const calls = ok.calls.map((c) => c.service === 'dynamodb' ? `${c.op}:${c.table ?? ''}` : c.service);
    const invitePut = calls.findIndex((c, i) => i > putIdx && /employee_invites/.test(c));
    if (invitePut >= 0) expect(calls.findIndex((c) => c.startsWith('TransactWriteItems')), 'the record comes before the invite').toBeLessThan(invitePut);

    const prof = itemOf(ok.tables, eid, 'PROFILE')!;
    expect(prof['person_id']).toBe(eid);
    expect(prof['employee_id']).toBe(eid);
    expect(prof['origin'], 'origin app').toBe('app');
    expect(prof['changed_by'], 'changed_by is HR\'s staff id').toBe(STAFF.hrA);
    expect(prof['tenant_id']).toBe(A);
    expect(prof['first_name']).toBe(SECRET.first);
    expect(prof['middle_name'], 'middle name is not copied').toBeUndefined();
    const sec = itemOf(ok.tables, eid, 'SECURE')!;
    expect(sec['id_number'].ct, 'the secure ID value is the very ciphertext of the employees row').toBe(row['id_number_encrypted']);
    expect(sec['id_number'].last4).toBe(row['id_number_last4']);
    expect(JSON.stringify(ok.tables[TABLE]), 'no plain ID number in the record').not.toContain(NEW_ID);
    expect(kmsEncrypts(ok.calls).length, 'one KMS call (the one the Lambda already made)').toBe(1);
    expect(kmsDecrypts(ok.calls).length, 'nothing decrypted').toBe(0);
    expect(ok.calls.filter((c) => c.service === 'sfn' || c.service === 'states').length, 'the step function still starts once').toBeLessThanOrEqual(1);
    for (const v of [...PLAIN_NUMBERS, NEW_ID, SECRET.middle]) expect.soft(ok.logs.join('\n'), `no "${v}" in any log line`).not.toContain(v);

    // a failed transaction: the same answer, exactly one PEOPLE_MIRROR_FAILED line with three keys, no value in it
    const w = lambdaWorld();
    (w as any).fail = { service: 'dynamodb', ops: ['TransactWriteItems'], nth: 1, name: 'ThrottlingException', message: `boom ${NEW_ID} ${SECRET.last}` };
    const bad = ask('createEmployee', 'hrA', { method: 'POST', body: NEW_BODY({ id_number: NEW_ID }) }, w);
    expect(bad.status, 'a failed record write does not change the answer').toBe(201);
    expect(Object.keys((bad.body as any)).sort(), 'same answer keys').toEqual(Object.keys((ok.body as any)).sort());
    const failed = bad.logs.filter((l) => l.includes('PEOPLE_MIRROR_FAILED'));
    expect(failed.length, 'exactly one PEOPLE_MIRROR_FAILED line').toBe(1);
    const fl = JSON.parse(failed[0]!);
    const flat = JSON.stringify(fl);
    for (const k of ['employee_id', 'step', 'errorName']) expect.soft(flat, `the line carries ${k}`).toContain(k);
    for (const v of [...PLAIN_NUMBERS, NEW_ID, ...PERSONAL]) expect.soft(flat, `no "${v}" in the failure line`).not.toContain(v);
    expect(bad.tables[TABLE], 'nothing written to core-people').toEqual([]);
    expect((bad.tables['employees'] ?? []).length, 'the employees row is still written').toBe((ok.tables['employees'] ?? []).length);

    // refusals write nothing to core-people
    const refused: [string, Run][] = [
      ['400 (bad body)', ask('createEmployee', 'hrA', { method: 'POST', body: NEW_BODY({ email: 'not an email' }) })],
      ['403 (an employee)', ask('createEmployee', 'a1', { method: 'POST', body: NEW_BODY() })],
      ['409 (address in use)', ask('createEmployee', 'hrA', { method: 'POST', body: NEW_BODY({ email: MAIL.a1 }) })],
    ];
    for (const [label, r] of refused) {
      expect.soft([400, 403, 409], `${label}: refused (${r.status})`).toContain(r.status);
      expect.soft(writesToCore(r.calls).length, `${label}: no call to core-people`).toBe(0);
    }
    // a person of company B made by B's HR lands under B
    const b = ask('createEmployee', 'hrB', { method: 'POST', body: NEW_BODY({ email: 'new.person@company-b.example', hr_staff_id: STAFF.hrB }) });
    expect(b.status, `201 for company B (${b.raw.slice(0, 160)})`).toBe(201);
    const beid = String((b.body as any)?.employee_id ?? (b.body as any)?.employee?.employee_id ?? '');
    expect(itemOf(b.tables, beid, 'PROFILE', B), 'under company B').toBeTruthy();
    expect(itemsOf(b.tables, beid, A), 'nothing under company A').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-9 Approval mirror

  /** The ten-02 world with a record for John Doe of company A (PROFILE only), a document of the given type and the verification it names. */
  const REVIEW_DOC = 'doc-a-0001';
  const reviewWorld = (o: { type?: string; ver?: Record<string, any>; secure?: Record<string, any>; noProfile?: boolean; profileTenant?: string; noVerId?: boolean } = {}) => {
    const w = lambdaWorld();
    const type = o.type ?? 'BANK_CONFIRMATION';
    const docRow = w.tables['documents']!.find((r) => r['document_id']?.S === 'doc-a-0001')!;
    docRow['document_type'] = { S: type };
    if (o.noVerId) delete docRow['verification_id'];
    const ver = w.tables['document-verification']!.find((r) => r['verificationId']?.S === 'ver-a-0001')!;
    ver['documentType'] = { S: type };
    Object.assign(ver, av(o.ver ?? (type === 'NATIONAL_ID'
      ? { idNumber_encrypted: SECRET.docIdCt, idNumber_last4: SECRET.docIdLast4 }
      : { accountNumber: SECRET.account, bankName: SECRET.bank, branchCode: SECRET.branch, accountType: SECRET.acctType })));
    const pk = `TENANT#${A}#PERSON#${EMP.a1}`;
    if (!o.noProfile) w.tables[TABLE]!.push(av({ pk, sk: 'PROFILE', kind: 'PROFILE', tenant_id: o.profileTenant ?? A, person_id: EMP.a1, employee_id: EMP.a1, first_name: 'John', last_name: 'Doe', status: 'NEW', version: 1, origin: 'migration', changed_by: COPY, changed_at: '2026-12-01T08:00:00.000Z' }));
    if (o.secure) w.tables[TABLE]!.push(av({ pk, sk: 'SECURE', kind: 'SECURE', tenant_id: A, person_id: EMP.a1, origin: 'migration', changed_by: COPY, changed_at: '2026-12-01T08:00:00.000Z', ...o.secure }));
    return w;
  };
  const review = (decision: string, w: World, caller: 'hrA' | 'hrB' = 'hrA') =>
    ask('reviewDocumentVerification', caller, { method: 'PATCH', path: { id: REVIEW_DOC }, body: { decision, employee_id: EMP.a1, notes: 'Looks right.' } }, w);
  const same = (r: Run) => { const { hr_decided_at: _t, ...rest } = (r.body ?? {}) as Record<string, unknown>; return rest; };
  const secureOf = (r: Run) => itemOf(r.tables, EMP.a1, 'SECURE');

  test('AC-9 reviewDocumentVerification: PASSED ID or bank fills an empty SECURE field after the decision; nothing else writes; HR\'s answer never changes', async ({}, testInfo) => {
    once(testInfo);
    // control: what HR sees with no record at all (the answer to compare against)
    const control = review('PASSED', reviewWorld({ noProfile: true }));
    expect(control.status, `control answer (${control.raw.slice(0, 160)})`).toBe(200);

    // bank letter: one encrypt of exactly the JSON, one transaction, check then upsert, after the document decision
    const bank = review('PASSED', reviewWorld());
    expect(bank.status, `PASSED answers 200 (${bank.raw.slice(0, 160)})`).toBe(200);
    expect(same(bank), 'the answer is the same with or without a record').toEqual(same(control));
    const enc = kmsEncrypts(bank.calls);
    expect(enc.length, 'one encrypt').toBe(1);
    expect(JSON.parse(String(enc[0]!.plaintext)), 'the JSON of D-366.6').toEqual({ bank: SECRET.bank, branch: SECRET.branch, type: SECRET.acctType, account_number: SECRET.account });
    expect(kmsDecrypts(bank.calls).length, 'nothing decrypted').toBe(0);
    const txs = coreTransactions(bank.calls);
    expect(txs.length, 'one transaction on core-people').toBe(1);
    // prod settings (only what lambdas.tf gives reviewDocumentVerification: ENVIRONMENT): the transaction goes to the prod table, none to the dev table
    const wp = reviewWorld();
    wp.tables[TABLE_PROD] = wp.tables[TABLE]!;
    wp.tables[TABLE] = [];
    const onProd = ask('reviewDocumentVerification', 'hrA', { method: 'PATCH', path: { id: REVIEW_DOC }, body: { decision: 'PASSED', employee_id: EMP.a1, notes: 'Looks right.' } }, wp, { ENVIRONMENT: 'prod' });
    expect(onProd.status, `prod settings: 200 (${onProd.raw.slice(0, 160)})`).toBe(200);
    const prodTxs = coreTransactions(onProd.calls);
    expect(prodTxs.length, 'prod settings: one transaction on core-people').toBe(1);
    expect(sorted([...new Set(transactionItems(prodTxs[0]!).map((i) => String(i.p.TableName)))]), 'prod settings: the prod core-people table only').toEqual([TABLE_PROD]);
    expect(JSON.stringify(onProd.calls), 'prod settings: the dev core-people table is never named').not.toContain(TABLE);
    expect(itemOf(onProd.tables, EMP.a1, 'SECURE', A, TABLE_PROD), 'the SECURE item landed in the prod table').toBeTruthy();
    const parts = transactionItems(txs[0]!);
    expect(parts.map((p) => p.action), 'a check on the PROFILE, then one Update').toEqual(['ConditionCheck', 'Update']);
    expect(parts[0]!.p.ConditionExpression.replace(/\s+/g, ' ').trim(), 'the check names the company').toMatch(/tenant_id\s*=\s*:\w+/);
    expect(JSON.stringify(parts[0]!.p.Key), 'on the PROFILE').toContain('PROFILE');
    expect(parts[1]!.p.ConditionExpression, 'fill only if empty').toMatch(/attribute_not_exists\(\s*(#\w+|bank_account)\s*\)/);
    const dyn = dynamoOps(bank.calls);
    const decisionWrite = dyn.findIndex((c) => c.op === 'UpdateItem' && c.table === 'documents');
    expect(decisionWrite, 'the document decision is written').toBeGreaterThanOrEqual(0);
    expect(dyn.indexOf(txs[0]!), 'the mirror comes after the decision write').toBeGreaterThan(decisionWrite);
    const sec = secureOf(bank)!;
    expect(sec, 'the SECURE item exists').toBeTruthy();
    expect(Object.keys(sec).sort(), 'exactly the attribute set of buildItem(SECURE)').toEqual(['bank_account', 'changed_at', 'changed_by', 'kind', 'origin', 'person_id', 'pk', 'proof_document_id', 'sk', 'tenant_id'].sort());
    expect(sec['origin'], 'origin app').toBe('app');
    expect(sec['tenant_id']).toBe(A);
    expect(sec['person_id']).toBe(EMP.a1);
    expect(sec['proof_document_id']).toBe(REVIEW_DOC);
    expect(String(sec['changed_by']).length, 'changed_by is set').toBeGreaterThan(0);
    expect(typeof sec['bank_account'].ct, 'the bank value is a ciphertext').toBe('string');
    expect(sec['bank_account'].last4).toBe(SECRET.accountLast4);
    expect(JSON.stringify(bank.tables[TABLE]), 'no plain account number in the record').not.toContain(SECRET.account);
    for (const v of [...PLAIN_NUMBERS, SECRET.bank]) expect.soft(bank.logs.join('\n'), `no "${v}" in any log line`).not.toContain(v);
    expect(Object.keys(itemOf(bank.tables, EMP.a1, 'PROFILE')!).sort(), 'the PROFILE is untouched').toEqual(Object.keys(itemOf(reviewWorld().tables, EMP.a1, 'PROFILE')!).sort());

    // ID document: the ciphertext as stored, nothing encrypted
    const id = review('PASSED', reviewWorld({ type: 'NATIONAL_ID' }));
    expect(id.status).toBe(200);
    expect(secureOf(id)?.['id_number'], 'the ID value is the verification\'s own').toEqual({ ct: SECRET.docIdCt, last4: SECRET.docIdLast4 });
    expect(kmsEncrypts(id.calls).length, 'an ID is never encrypted again').toBe(0);

    // nothing written: FAILED, other types, no verification named, a verification of another company
    const none: [string, Run][] = [
      ['FAILED', review('FAILED', reviewWorld())],
      ['another document type', review('PASSED', reviewWorld({ type: 'PROOF_OF_ADDRESS' }))],
      ['no verification named', review('PASSED', reviewWorld({ noVerId: true }))],
      ['a verification of company B', review('PASSED', reviewWorld({ ver: { accountNumber: SECRET.account, tenant_id: B } }))],
    ];
    for (const [label, r] of none) {
      expect.soft(r.status, `${label}: still answers (${r.status})`).toBe(200);
      expect.soft(writesToCore(r.calls).length, `${label}: nothing written to core-people`).toBe(0);
    }

    // already filled: kept, one log line, unchanged
    const kept = review('PASSED', reviewWorld({ secure: { bank_account: { ct: 'T0xEQ1Q=', last4: '1111' } } }));
    expect(kept.status).toBe(200);
    expect(same(kept), 'same answer').toEqual(same(control));
    expect(secureOf(kept)?.['bank_account'], 'the old value stays').toEqual({ ct: 'T0xEQ1Q=', last4: '1111' });
    expect(kept.logs.filter((l) => l.includes('PEOPLE_MIRROR_KEPT')).length, 'one KEPT line').toBe(1);
    expect(kept.logs.filter((l) => l.includes('PEOPLE_MIRROR_KEPT'))[0], 'KEPT carries only the employee id').not.toMatch(new RegExp(`${SECRET.account}|${SECRET.bank}`));

    // no record: missing, one log line with the employee id only, same answer
    const missing = review('PASSED', reviewWorld({ noProfile: true }));
    expect(missing.status).toBe(200);
    expect(missing.tables[TABLE], 'nothing written').toEqual([]);
    const ml = missing.logs.filter((l) => l.includes('PEOPLE_MIRROR_MISSING'));
    expect(ml.length, 'one MISSING line').toBe(1);
    expect(ml[0], 'with the employee id').toContain(EMP.a1);

    // a record of another company at this person's key: the guard refuses it, nothing is written
    const wrong = review('PASSED', reviewWorld({ profileTenant: B }));
    expect(wrong.status).toBe(200);
    expect(secureOf(wrong), 'no SECURE item under a PROFILE of another company').toBeUndefined();
    expect(wrong.logs.filter((l) => l.includes('PEOPLE_MIRROR_MISSING')).length, 'counted as missing').toBe(1);

    // a throw: same answer, one PEOPLE_MIRROR_FAILED line
    const w = reviewWorld();
    (w as any).fail = { service: 'dynamodb', ops: ['TransactWriteItems'], nth: 1, name: 'ThrottlingException', message: `boom ${SECRET.account}` };
    const bad = review('PASSED', w);
    expect(bad.status, 'a thrown mirror error does not change the status').toBe(200);
    expect(same(bad), 'nor the body').toEqual(same(control));
    const fl = bad.logs.filter((l) => l.includes('PEOPLE_MIRROR_FAILED'));
    expect(fl.length, 'one FAILED line').toBe(1);
    for (const k of ['employee_id', 'step', 'errorName']) expect.soft(fl[0], `the line carries ${k}`).toContain(k);
    for (const v of [...PLAIN_NUMBERS, SECRET.bank]) expect.soft(fl[0], `no "${v}" in the failure line`).not.toContain(v);

    // company B's HR on A's document: refused as before, nothing written, nothing encrypted
    const cross = review('PASSED', reviewWorld(), 'hrB');
    expect([403, 404], `company B is refused (${cross.status})`).toContain(cross.status);
    expect(writesToCore(cross.calls).length, 'no call to core-people').toBe(0);
    expect(kmsEncrypts(cross.calls).length, 'nothing encrypted').toBe(0);

    // a decided document is refused (409) and writes nothing
    const again = ask('reviewDocumentVerification', 'hrA', { method: 'PATCH', path: { id: REVIEW_DOC }, body: { decision: 'PASSED', employee_id: EMP.a1, notes: 'again' } }, { ...bank.world, fail: undefined });
    if (again.status === 409) expect(writesToCore(again.calls).length, 'a refused document writes nothing').toBe(0);
  });

  // ---------------------------------------------------------------- AC-10 Check

  test('AC-10 --check: each compared field planted wrong makes exit 1 naming the person and the field; what is not compared is not reported; a person\'s own change is "diverged by design"; no record, no case and cross-company are counted', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(4 * 60_000);
    const copied = runScript(DEV('--apply'), { tables: noCompanyOut(oldStores()), sts: sts(DEV_ACCOUNT) });
    expect(copied.code, `the copy ran (${copied.stdout.slice(-200)})`).toBe(0);
    const pkOf = (eid: string, t = A) => `TENANT#${t}#PERSON#${eid}`;
    const mutate = (edit: (rows: Record<string, any>[]) => Record<string, any>[]): Tables => {
      const t = structuredClone(copied.tables);
      t[TABLE] = edit((t[TABLE] ?? []).map((r) => r)) as any;
      return t;
    };
    const setOn = (eid: string, sk: string, attrs: Record<string, any>) => (rows: Record<string, any>[]) => rows.map((r) => (r['pk']?.S === pkOf(eid) && (r['sk']?.S === sk || (sk.endsWith('#') && String(r['sk']?.S).startsWith(sk))) ? { ...r, ...av(attrs) } : r));
    const dropOn = (eid: string, sk: string) => (rows: Record<string, any>[]) => rows.filter((r) => !(r['pk']?.S === pkOf(eid) && String(r['sk']?.S).startsWith(sk)));
    const ct = (eid: string, sk: string) => ((copied.tables[TABLE] ?? []).find((r) => r['pk']?.S === pkOf(eid) && r['sk']?.S === sk) ?? {}) as Record<string, any>;
    const check = (t: Tables) => runScript(DEV('--check'), { tables: t, sts: sts(DEV_ACCOUNT) });
    const wrong = (label: string, field: RegExp, t: Tables, eid = E.manual) => {
      const r = check(t);
      expect.soft(r.code, `${label}: exit 1`).toBe(1);
      expect.soft(r.stdout.split('\n').some((l) => l.includes(eid) && field.test(l)), `${label}: a line names the person and the field (${r.stdout.split('\n').filter((l) => l.includes(eid)).join(' | ').slice(0, 200)})`).toBe(true);
      expect.soft(r.writes, `${label}: writes nothing`).toEqual([]);
      expect.soft(kmsDecrypts(r.calls).length, `${label}: decrypts nothing`).toBe(0);
    };

    // each compared field, planted wrong in turn
    wrong('first_name', /first_name/i, mutate(setOn(E.manual, 'PROFILE', { first_name: 'Planted' })));
    wrong('last_name', /last_name/i, mutate(setOn(E.manual, 'PROFILE', { last_name: 'Planted' })));
    wrong('work_email', /work_email/i, mutate(setOn(E.manual, 'PROFILE', { work_email: 'planted@x.example' })));
    wrong('phone', /phone/i, mutate(setOn(E.manual, 'PROFILE', { phone: '000 000 0001' })));
    wrong('start_date', /start_date/i, mutate(setOn(E.manual, 'PROFILE', { start_date: '2030-01-01' })));
    wrong('employee_id link', /employee_id/i, mutate(setOn(E.manual, 'PROFILE', { employee_id: 'someone-else' })));
    wrong('department (job copy)', /department/i, mutate(setOn(E.manual, 'PROFILE', { department: 'Planted' })));
    wrong('job_title (job copy)', /job_title/i, mutate(setOn(E.manual, 'PROFILE', { job_title: 'Planted' })));
    wrong('EMP item missing', /\bEMP\b/, mutate(dropOn(E.manual, 'EMP#')));
    wrong('JOB item missing', /\bJOB\b/, mutate(dropOn(E.manual, 'JOB#')));
    wrong('SECURE id_number last4', /id_number/i, mutate(setOn(E.manual, 'SECURE', { id_number: { ct: (ct(E.manual, 'SECURE')['id_number']?.M?.ct?.S ?? ''), last4: '0000' } })));
    wrong('SECURE id_number ct', /id_number/i, mutate(setOn(E.manual, 'SECURE', { id_number: { ct: 'UExBTlRFRA==', last4: ct(E.manual, 'SECURE')['id_number']?.M?.last4?.S ?? '' } })));
    wrong('SECURE bank_account last4', /bank_account/i, mutate(setOn(E.manual, 'SECURE', { bank_account: { ct: ct(E.manual, 'SECURE')['bank_account']?.M?.ct?.S ?? '', last4: '0000' } })));

    // what is not compared is not reported
    const quiet = check(mutate((rows) => setOn(E.manual, 'PROFILE', { status: 'ACTIVE', version: 9, middle_name: 'Planted', manager_name: 'Planted' })(rows)));
    expect(quiet.code, `status, version, middle name and others are not compared (exit ${quiet.code}: ${quiet.stdout.slice(-200)})`).toBe(0);

    // changed by a person: not a mismatch, counted. Child lock nh-366.5 (NH-417): the fields left out are the ones with a history line, not the whole person by origin.
    const diverged = check(mutate((rows) => [...setOn(E.manual, 'PROFILE', { origin: 'person', first_name: 'Changed by HR', phone: '000 000 0009' })(rows), histItem(E.manual, 'first_name'), histItem(E.manual, 'phone')]));
    expect(diverged.code, `a record changed by a person is not a mismatch (exit ${diverged.code})`).toBe(0);
    expect(countOf(countsOf(diverged.stdout), 'diverged by design'), 'counted as diverged by design').toBe(1);
    expect(diverged.stdout.split('\n').some((l) => l.includes(E.manual) && /first_name|phone/i.test(l)), 'and not named as a mismatch').toBe(false);
    // nh-366.5: the same change with no history line is a mismatch again, whatever the origin says
    const noLine = check(mutate(setOn(E.manual, 'PROFILE', { origin: 'person', first_name: 'Changed by HR', phone: '000 000 0009' })));
    expect(noLine.code, `the same change with no history line: exit 1 (${noLine.stdout.slice(-200)})`).toBe(1);
    for (const f of ['first_name', 'phone']) expect(noLine.stdout.split('\n').some((l) => l.includes(E.manual) && l.includes(f)), `no history line: ${f} is named`).toBe(true);

    // no record
    const none = check(mutate(dropOn(E.rowOnly, '')));
    expect(none.code, 'a person with no record: exit 1').toBe(1);
    expect(countOf(countsOf(none.stdout), 'no record'), 'counted').toBe(1);
    expect(none.stdout.split('\n').some((l) => l.includes(E.rowOnly)), 'named by id').toBe(true);

    // a record with no case
    const orphanId = '0190f0e0-1111-4000-8000-0000000000ff';
    const orphan = check(mutate((rows) => {
      const prof = rows.find((r) => r['pk']?.S === pkOf(E.manual) && r['sk']?.S === 'PROFILE')!;
      return [...rows, { ...prof, pk: { S: pkOf(orphanId) }, person_id: { S: orphanId }, employee_id: { S: orphanId } }];
    }));
    expect(countOf(countsOf(orphan.stdout), 'no case'), 'a record with no case is counted').toBe(1);

    // the same id under another company
    const cross = check(mutate((rows) => {
      const prof = rows.find((r) => r['pk']?.S === pkOf(E.manual) && r['sk']?.S === 'PROFILE')!;
      return [...rows, { ...prof, pk: { S: pkOf(E.manual, B) }, tenant_id: { S: B } }];
    }));
    expect(cross.code, 'an id under two companies: exit 1').toBe(1);
    expect(countOf(countsOf(cross.stdout), 'cross-company'), 'counted').toBeGreaterThanOrEqual(1);

    // a clean pair, and nothing in clear in any of the outputs
    const clean = check(copied.tables);
    expect(clean.code, 'a clean pair: exit 0').toBe(0);
    for (const o of [clean, quiet, diverged, none, orphan, cross]) for (const v of [...PLAIN_NUMBERS, ...CIPHERS, ...PERSONAL, SECRET.rowIdLast4, SECRET.docIdLast4, SECRET.accountLast4]) expect.soft(o.all, `no ${v.slice(0, 5)}... in --check output`).not.toContain(v);
  });

  // ---------------------------------------------------------------- AC-11 Infra

  /** Resource keys ("type.name") of a Terraform text. */
  const keysOf = (text: string) => [...stripComments(text).matchAll(/(?:^|\n)\s*resource\s+"([\w-]+)"\s+"([\w-]+)"/g)].map((m) => `${m[1]}.${m[2]}`).sort();
  /** One statement as a plain, comparable object (Sid, Effect, Action and Resource as sorted lists, and any other key kept). */
  const flat = (s: Record<string, unknown>) => Object.fromEntries(Object.entries(s).map(([k, v]) => [k, Array.isArray(v) ? [...v].map(String).sort() : (v !== null && typeof v === 'object' ? JSON.stringify(v) : v)]));
  const STATEMENT = (actions: string[]) => ({ Sid: 'CorePeopleWrite', Effect: 'Allow', Action: [...actions].sort(), Resource: ['aws_dynamodb_table.core_people.arn'] });

  test('AC-11 Infra: exactly D-366.15\'s one statement on each of two roles; nothing else names the table; kms.tf, lambdas.tf and apigateway.tf unchanged; the alarm module gains two filters and one alarm; no other resource', async ({}, testInfo) => {
    once(testInfo);
    onlyIntroducing();
    const base = baseCommit();
    // the two statements, each matched by its own text (never by the whole role list)
    const cases: [string, string, string[]][] = [['createEmployee', 'create_employee', ['dynamodb:PutItem']], ['reviewDocumentVerification', 'review_document_verification', ['dynamodb:PutItem', 'dynamodb:UpdateItem', 'dynamodb:ConditionCheckItem']]];
    for (const [fn, label, actions] of cases) {
      const found = lambdaNamed(fn)[0];
      expect(found, `${fn} exists`).toBeTruthy();
      const roleLabel = roleResourceOf(found!.block);
      const pols = rolePolicies(roleLabel!);
      expect(pols.length, `${fn}'s role has one inline policy`).toBe(1);
      expect(pols[0]!.block.labels[1], `${fn}'s policy is ${label}`).toBe(label);
      const raw = stripComments(pols[0]!.block.body);
      expect.soft(raw, `${label}: no locals, concat, merge, for or dynamic around the new lines`).not.toMatch(/\blocal\.core|concat\(core|dynamic\s/);
      const st = statementsOf(pols[0]!.block).map(flat);
      const naming = st.filter((s) => JSON.stringify(s).includes('core_people'));
      expect.soft(naming, `${label}: exactly one statement names the table, and it is D-366.15's`).toEqual([STATEMENT(actions)]);
      // each other statement is as before: the policy at the base without the new statement equals the policy now without it
      const baseFiles = baseInfra(base);
      const bb = blocks(baseFiles, 'resource').find((b) => b.labels[0] === 'aws_iam_role_policy' && b.labels[1] === label);
      expect(bb, `${label} exists at the base`).toBeTruthy();
      const before = statementsOf(bb!).map(flat);
      const after = st.filter((s) => !JSON.stringify(s).includes('core_people'));
      expect.soft(after, `${label}: every other statement is unchanged`).toEqual(before);
    }
    // nothing else names the table except NH-365's own policy and these two (statement-level, not a list of roles)
    const POLICY_TYPES = ['aws_iam_role_policy', 'aws_iam_policy', 'aws_iam_role', 'aws_kms_key', 'aws_kms_key_policy', 'aws_kms_grant', 'aws_dynamodb_resource_policy'];
    const others = STACKS.flatMap((s) => [
      ...blocks(filesOf(s), 'resource').filter((b) => POLICY_TYPES.includes(b.labels[0]!)),
      ...blocks(filesOf(s), 'data').filter((b) => b.labels[0] === 'aws_iam_policy_document'),
      ...blocks(filesOf(s), 'module'),
    ].filter((b) => /core_people|core-people/.test(stripComments(b.raw))).map((b) => `${s}/${b.labels.join('.')}`))
      .filter((k) => !['infra/aws_iam_role_policy.people_change_stream', 'infra/aws_iam_role_policy.create_employee', 'infra/aws_iam_role_policy.review_document_verification'].includes(k));
    expect.soft(others, 'no other policy, key policy, document or module names core-people').toEqual([]);
    for (const f of ['infra/kms.tf', 'infra/lambdas.tf', 'infra/apigateway.tf', 'infra/dynamodb.tf', 'infra/core-people.tf']) expect.soft(textNow(f), `${f} is unchanged`).toBe(textAt(base, f));
    // every changed Terraform file: only the two role policies and the alarm module; nothing added or removed but the three alarm resources
    const tfChanged = changedFiles(base).filter((f) => /^(infra|talent-flow-infra)\//.test(f));
    const rootOfAlarms = ['infra/main.tf', 'infra/monitoring.tf', 'infra/alarms.tf'].filter((f) => /module\s+"alarms"/.test(textNow(f) ?? ''));
    expect.soft(tfChanged.filter((f) => !['infra/iam_per_lambda.tf', 'infra/modules/alarms/main.tf', ...rootOfAlarms].includes(f)), 'nothing else in infra/ or talent-flow-infra/ changes').toEqual([]);
    const added: string[] = [];
    for (const f of tfChanged.filter((x) => x.endsWith('.tf'))) {
      const b = keysOf(textAt(base, f) ?? '');
      const n = keysOf(textNow(f) ?? '');
      expect.soft(b.filter((k) => !n.includes(k)), `${f}: no resource removed`).toEqual([]);
      added.push(...n.filter((k) => !b.includes(k)).map((k) => `${f}:${k}`));
    }
    expect(added.map((a) => a.split(':')[0]), 'only the alarm module gains resources').toEqual(['infra/modules/alarms/main.tf', 'infra/modules/alarms/main.tf', 'infra/modules/alarms/main.tf']);
    expect.soft(added.filter((a) => /aws_dynamodb_table_item|aws_lambda_function|aws_iam_role\.|aws_api|aws_dynamodb_table\./.test(a)), 'no table item, function, role, route or table').toEqual([]);

    // the alarm module: two filters (one per log group), one alarm, wired like invite_failed
    const mod = join(REPO, 'infra', 'modules', 'alarms', 'main.tf');
    const res = blocks([mod], 'resource');
    const filters = res.filter((b) => b.labels[0] === 'aws_cloudwatch_log_metric_filter' && /PEOPLE_MIRROR_FAILED/.test(b.raw));
    expect(filters.length, 'two metric filters on PEOPLE_MIRROR_FAILED').toBe(2);
    const q = (v: string | undefined) => (v ?? '').replace(/^"|"$/g, '');
    expect.soft(filters.map((f) => q(attributes(f.body).get('log_group_name'))).sort(), 'one per log group').toEqual(['/aws/lambda/createEmployee', '/aws/lambda/reviewDocumentVerification']);
    for (const f of filters) {
      expect.soft((attributes(f.body).get('pattern') ?? '').replace(/\\|\s/g, ''), 'the JSON pattern on message').toBe('"{$.message="PEOPLE_MIRROR_FAILED"}"');
      const tr = subBlocks(f.body, 'metric_transformation')[0] ?? '';
      expect.soft(q(attributes(tr).get('name')), 'both write one metric, PeopleMirrorFailed').toBe('PeopleMirrorFailed');
      expect.soft(q(attributes(tr).get('value')), 'one per hit').toBe('1');
    }
    const invite = res.find((b) => b.labels[0] === 'aws_cloudwatch_metric_alarm' && b.labels[1] === 'invite_failed')!;
    const alarms = res.filter((b) => b.labels[0] === 'aws_cloudwatch_metric_alarm' && /PeopleMirrorFailed/.test(b.raw));
    expect(alarms.length, 'one alarm on the metric').toBe(1);
    const aa = attributes(alarms[0]!.body);
    expect.soft(q(aa.get('alarm_name')), 'named naleko-people-mirror-failed').toBe('naleko-people-mirror-failed');
    expect.soft(q(aa.get('metric_name'))).toBe('PeopleMirrorFailed');
    expect.soft(aa.get('alarm_actions'), 'the same action wiring as invite_failed').toBe(attributes(invite.body).get('alarm_actions'));
    expect.soft(aa.get('namespace'), 'the same namespace as the filters').toBe(attributes(subBlocks(filters[0]!.body, 'metric_transformation')[0] ?? '').get('namespace'));
    for (const f of tfChanged) expect.soft(stripComments(textNow(f) ?? ''), `${f}: no alarm on MISSING or KEPT (expected while offers are not copied)`).not.toMatch(/PEOPLE_MIRROR_(MISSING|KEPT)/);
  });

  // ---------------------------------------------------------------- AC-12 Scope

  test('AC-12 Only this card\'s files change outside tests; the frozen files do not; no model client; reviewDocumentVerification names no number word; the module ships no SDK', async ({}, testInfo) => {
    once(testInfo);
    onlyIntroducing();
    const mine = ['lambda/shared/people-mirror.mjs', 'scripts/people/copy-employees-to-record.mjs', 'lambda/createEmployee/index.mjs', 'lambda/reviewDocumentVerification/index.mjs', 'infra/iam_per_lambda.tf', 'infra/modules/alarms/main.tf', '.github/workflows/app-e2e-dev.yml'];
    for (const f of mine) expect.soft(existsSync(join(REPO, f)), `${f} exists`).toBe(true);
    const root = ['infra/main.tf', 'infra/monitoring.tf', 'infra/alarms.tf'].filter((f) => /module\s+"alarms"/.test(textNow(f) ?? ''));
    const changed = changedFiles();
    expect.soft(changed.filter((f) => !(f.startsWith('pepla-web/e2e/acceptance/') || [...mine, ...root, 'scripts/package.json', 'scripts/package-lock.json'].includes(f))), 'nothing else changes outside the acceptance tests').toEqual([]);
    const frozen = ['lambda/shared/recruitment-actions/offers.mjs', 'lambda/shared/employee-row.mjs', 'lambda/shared/people-items.mjs', 'lambda/shared/people-events.mjs', 'lambda/shared/tenant.mjs', 'infra/core-people.tf', 'infra/kms.tf', 'infra/dynamodb.tf', 'infra/apigateway.tf', 'infra/lambdas.tf', 'scripts/ci/seed-dev.py'];
    expect.soft(changed.filter((f) => frozen.includes(f) || /^lambda\/(cognitoPostAuth|resendInvite|processDocumentOCR|classifyOnboardingRisk)\//.test(f) || /^pepla-web\/src\//.test(f)), 'the frozen files, the other Lambdas and every screen are unchanged').toEqual([]);
    // The script's real encrypt (D-366.11: kms:Encrypt, bank only) needs the KMS client, which scripts/package.json does not hold today (T-366.10).
    // So scripts/package.json may gain exactly that one dependency, and scripts/package-lock.json only together with it. No other package file changes.
    expect.soft(changed.filter((f) => /(^|\/)package(-lock)?\.json$/.test(f) && !f.startsWith('pepla-web/e2e/acceptance/') && !['scripts/package.json', 'scripts/package-lock.json'].includes(f)), 'no other package.json or package-lock.json changes').toEqual([]);
    if (changed.includes('scripts/package-lock.json')) expect.soft(changed, 'the scripts lock changes only with scripts/package.json').toContain('scripts/package.json');
    if (changed.includes('scripts/package.json')) {
      const before = JSON.parse(textAt(baseCommit(), 'scripts/package.json') ?? '{}');
      const now = JSON.parse(read('scripts/package.json'));
      const { ['@aws-sdk/client-kms']: kmsVersion, ...rest } = now.dependencies ?? {};
      expect.soft({ ...now, dependencies: rest }, 'scripts/package.json gains nothing but the KMS client').toEqual(before);
      expect.soft(String(kmsVersion), 'at the same major as the other AWS clients').toMatch(/^\^?3\./);
    }
    const code = mine.filter((f) => f.endsWith('.mjs'));
    for (const f of code) {
      const t = readFileSync(join(REPO, f), 'utf8');
      expect.soft(/bedrock|anthropic|openai|claude|InvokeModel/i.test(stripComments(t)), `${f}: names no model client`).toBe(false);
      const imports = [...t.matchAll(/(?:^|\n)\s*import\s[^'"]*?from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|require\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1] ?? m[2] ?? m[3]!);
      if (f === 'lambda/shared/people-mirror.mjs') expect.soft(imports.filter((s) => !(s.startsWith('node:') || s.startsWith('./'))), `${f}: Node's own modules and local files only (the callers give it encrypt and transact)`).toEqual([]);
      if (f.startsWith('scripts/')) expect.soft(imports.filter((s) => !(s.startsWith('node:') || s.startsWith('./') || s.startsWith('../') || s.startsWith('@aws-sdk/'))), `${f}: only @aws-sdk/*, node: and local files`).toEqual([]);
    }
    const review = readFileSync(join(REPO, 'lambda/reviewDocumentVerification/index.mjs'), 'utf8');
    expect.soft(review.match(/id_number|account_number|idNumber|accountNumber/g) ?? [], 'reviewDocumentVerification names none of the four number words (onb-14 AC-4)').toEqual([]);
    for (const f of ['lambda/createEmployee/index.mjs', 'lambda/reviewDocumentVerification/index.mjs']) expect.soft(readFileSync(join(REPO, f), 'utf8'), `${f} uses the shared module`).toMatch(/people-mirror\.mjs/);
    expect.soft(readFileSync(join(REPO, 'scripts/people/copy-employees-to-record.mjs'), 'utf8'), 'the script uses the shared module (one copy of the rules)').toMatch(/people-mirror\.mjs/);
  });

  // ---------------------------------------------------------------- AC-13 Workflow

  test('AC-13 Workflow: the copy step and the check step, in that order, right after the seed, after the account check, dev only; the check step can fail the job; nothing else changes', async ({}, testInfo) => {
    once(testInfo);
    onlyIntroducing();
    const FILE = '.github/workflows/app-e2e-dev.yml';
    const stepsOf = (text: string) => {
      const lines = text.split('\n').filter((l) => !/^\s*#/.test(l));
      const out: { name: string; text: string }[] = [];
      for (const l of lines) {
        const m = /^(\s*)-\s+(?:name:\s*(.*)|uses:|run:)/.exec(l);
        if (/^\s*-\s+name:/.test(l)) out.push({ name: (m?.[2] ?? '').trim().replace(/^["']|["']$/g, ''), text: l });
        else if (out.length) out[out.length - 1]!.text += `\n${l}`;
      }
      return out;
    };
    const now = stepsOf(read(FILE));
    const names = now.map((s) => s.name);
    const seed = names.findIndex((n) => /Seed demo company and test logins/.test(n));
    expect(seed, 'the seed step exists').toBeGreaterThanOrEqual(0);
    const copy = names.indexOf('Copy the dev people into the record');
    const chk = names.indexOf('Check the two stores match');
    expect(copy, 'the copy step exists').toBeGreaterThanOrEqual(0);
    expect(copy, 'it is immediately after the seed').toBe(seed + 1);
    expect(chk, 'the check step follows it').toBe(copy + 1);
    const account = now.findIndex((s) => s.text.includes(DEV_ACCOUNT));
    expect(account, 'an earlier step checks the dev account').toBeGreaterThanOrEqual(0);
    expect(account, 'the account check is before the copy').toBeLessThan(copy);
    const norm = (t: string) => t.replace(/\s+/g, ' ');
    expect(norm(now[copy]!.text), 'the copy step runs the script on dev with --apply').toMatch(/node scripts\/people\/copy-employees-to-record\.mjs --env dev --apply\b/);
    expect(norm(now[chk]!.text), 'the check step runs it with --check').toMatch(/node scripts\/people\/copy-employees-to-record\.mjs --env dev --check\b/);
    for (const i of [copy, chk]) {
      const t = norm(now[i]!.text);
      expect.soft(t, `${names[i]}: dev only (no prod flag, no prod account)`).not.toMatch(/--env prod|--prod-account|937137806477/);
      expect.soft(t, `${names[i]}: cannot be skipped over a failure (no continue-on-error, no || true, no set +e)`).not.toMatch(/continue-on-error|\|\|\s*(true|:|echo)|set \+e/);
      expect.soft(t, `${names[i]}: no condition that skips it`).not.toMatch(/\bif:/);
    }
    // nothing else changes: every other step is as at the base
    const base = baseCommit();
    const was = stepsOf(textAt(base, FILE) ?? '');
    expect(now.filter((s) => s.name !== 'Copy the dev people into the record' && s.name !== 'Check the two stores match'), 'every other step is as before').toEqual(was);
  });
});

// ---------------------------------------------------------------- AC-14 On pepla-dev (the one dev test; judged after merge)

devTest('AC-14 @pepla-dev The role lines, the real encrypted write, the stream and company separation: seeded people are copied, a created person lands under A with the same ciphertext and one person.created, an approved bank letter is encrypted by the real key', async ({ page, signIn, hr }, testInfo) => {
  devTest.skip(!DEV_ON, 'Runs on pepla-dev only (after the workflow\'s copy and check steps): AC-1 to AC-13 hold the rest before merge.');
  devTest.skip(testInfo.project.name !== 'desktop-1280', 'Runs once, at one width (the seed runs once).');
  devTest.setTimeout(10 * 60_000);
  const aws = (...args: string[]) => {
    const r = spawnSync('aws', [...args, '--output', 'json'], { encoding: 'utf8', timeout: 120_000, env: process.env, maxBuffer: 64 * 1024 * 1024 });
    return { ok: r.status === 0, out: r.stdout ? (() => { try { return JSON.parse(r.stdout); } catch { return r.stdout; } })() : null, err: String(r.stderr ?? '').slice(-400) };
  };
  const tableName = TABLE;
  const tfvars = read('infra/env/dev.tfvars');
  const companyA = /^\s*founding_tenant_id\s*=\s*"(ten_[0-9a-z]{26})"/m.exec(tfvars)?.[1]!;
  expect(companyA, 'company A from infra/env/dev.tfvars').toBeTruthy();
  const s = (v: any) => v?.S as string | undefined;
  const itemsFor = (tenant: string, id: string) => (aws('dynamodb', 'query', '--table-name', tableName, '--key-condition-expression', 'pk = :pk', '--expression-attribute-values', JSON.stringify({ ':pk': { S: `TENANT#${tenant}#PERSON#${id}` } })).out?.Items ?? []) as Record<string, any>[];
  const tenants = (aws('dynamodb', 'scan', '--table-name', 'naleko-people-dev-tenants', '--filter-expression', 'sk = :p', '--expression-attribute-values', JSON.stringify({ ':p': { S: 'PROFILE' } })).out?.Items ?? []).map((i: any) => s(i.tenant_id)).filter((t: any) => t && t !== companyA) as string[];
  const script = (...args: string[]) => spawnSync(process.execPath, [join(REPO, 'scripts', 'people', 'copy-employees-to-record.mjs'), '--env', 'dev', ...args], { cwd: REPO, encoding: 'utf8', timeout: 8 * 60_000, env: process.env, maxBuffer: 64 * 1024 * 1024 });

  // (a) seeded company-A people, after the workflow's copy and check steps
  const seeded = (aws('dynamodb', 'scan', '--table-name', 'employees', '--filter-expression', 'tenant_id = :t', '--expression-attribute-values', JSON.stringify({ ':t': { S: companyA } }), '--max-items', '5').out?.Items ?? []) as Record<string, any>[];
  expect(seeded.length, 'the seed made people of company A').toBeGreaterThan(0);
  for (const e of seeded) {
    const id = s(e['employee_id'])!;
    const items = itemsFor(companyA, id);
    expect.soft(items.map((i) => (s(i['sk']) ?? '').split('#')[0]).sort(), `${id.slice(0, 8)}: PROFILE, EMP and JOB under company A's key`).toEqual(expect.arrayContaining(['EMP', 'JOB', 'PROFILE']));
    const prof = items.find((i) => s(i['sk']) === 'PROFILE');
    expect.soft([s(prof?.['employee_id']), s(prof?.['first_name']), s(prof?.['last_name'])], `${id.slice(0, 8)}: the same id and names`).toEqual([id, s(e['first_name']), s(e['last_name'])]);
    for (const b of tenants) expect.soft(itemsFor(b, id), `${id.slice(0, 8)}: nothing under company ${b.slice(0, 8)}`).toEqual([]);
  }

  // (b) HR of company A creates an employee with an ID number through the real API
  const envFile = join(__dirname, '..', '..', 'src', 'environments', 'environment.ts');
  const envText = existsSync(envFile) ? readFileSync(envFile, 'utf8') : '';
  const api = /employeesApiUrl\s*:\s*['"]([^'"]+)['"]/.exec(envText)?.[1]?.replace(/\/+$/, '');
  expect(api, 'environment.ts names employeesApiUrl').toBeTruthy();
  let token = '';
  const listen = async (r: import('@playwright/test').Response) => {
    if (!/cognito-idp\.[a-z0-9-]+\.amazonaws\.com/.test(r.url()) || r.request().method() !== 'POST') return;
    try { const body = (await r.json()) as { AuthenticationResult?: { IdToken?: string } }; if (body.AuthenticationResult?.IdToken) token = body.AuthenticationResult.IdToken; } catch { /* not JSON */ }
  };
  page.on('response', listen);
  await signIn.open();
  await signIn.signInAs(hr);
  await expect.poll(() => token, { message: 'Cognito hands HR an ID token', timeout: 30_000 }).not.toBe('');
  page.off('response', listen);
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const partners = await page.request.get(`${api}/v1/hr-partners`, { headers });
  const partnerList = (await partners.json().catch(() => ({}))) as any;
  const hrId = (partnerList.hr_partners ?? partnerList.partners ?? partnerList ?? [])[0]?.hr_staff_id ?? (partnerList.hr_partners ?? partnerList.partners ?? [])[0]?.staff_id;
  const email = `e2e.run-nh366-${Date.now()}-${Math.floor(Math.random() * 1e4)}@blackhole.postmarkapp.com`;
  const idNumber = saId('910303');
  const created = await page.request.post(`${api}/v1/employees`, { headers, data: { first_name: 'Nhthree', last_name: 'Sixsix', email, phone: '000 000 0000', department: 'Operations', job_title: 'Tester', hr_staff_id: hrId, planned_start_date: '2099-02-01', id_number: idNumber } });
  expect(created.status(), `createEmployee answers 201 (${(await created.text()).slice(0, 200)})`).toBe(201);
  const body = (await created.json()) as any;
  const eid = String(body.employee_id ?? body.employee?.employee_id ?? '');
  expect(eid, 'the answer carries the new id').toMatch(ID_RE);
  const documentsKey = { employee_id: { S: eid } };
  const removeRecord = () => { for (const i of itemsFor(companyA, eid)) aws('dynamodb', 'delete-item', '--table-name', tableName, '--key', JSON.stringify({ pk: i['pk'], sk: i['sk'] })); };
  const find = (id: string) => ((aws('dynamodb', 'scan', '--table-name', 'onboarding-events', '--filter-expression', '#s = :src AND contains(#d, :id)', '--expression-attribute-names', JSON.stringify({ '#s': 'source', '#d': 'detail' }), '--expression-attribute-values', JSON.stringify({ ':src': { S: 'naleko.people' }, ':id': { S: id } })).out?.Items ?? []) as any[]);
  const verId = `ver-nh366-${Date.now()}`;
  const docId = `doc-nh366-${Date.now()}`;
  try {
    let items: Record<string, any>[] = [];
    for (let i = 0; i < 6 && !(['PROFILE', 'EMP', 'JOB', 'SECURE'].every((k) => items.some((x) => (s(x['sk']) ?? '').startsWith(k)))); i++) { items = itemsFor(companyA, eid); if (items.length < 4) await new Promise((r) => setTimeout(r, 10_000)); }
    expect(items.map((i) => (s(i['sk']) ?? '').split('#')[0]).sort(), 'within 60 seconds: PROFILE, EMP, JOB and SECURE under company A').toEqual(['EMP', 'JOB', 'PROFILE', 'SECURE']);
    const row = aws('dynamodb', 'get-item', '--table-name', 'employees', '--key', JSON.stringify(documentsKey)).out?.Item ?? {};
    const sec = items.find((i) => s(i['sk']) === 'SECURE')!;
    expect.soft(s(sec['id_number']?.M?.ct), 'the SECURE ciphertext is the employees row\'s own').toBe(s(row['id_number_encrypted']));
    expect.soft(s(sec['id_number']?.M?.last4), 'the last four matches').toBe(s(row['id_number_last4']));
    expect.soft(JSON.stringify(items), 'no plain ID number in any item').not.toContain(idNumber);
    for (const b of tenants) expect.soft(itemsFor(b, eid), `nothing under company ${b.slice(0, 8)}`).toEqual([]);
    let rows: any[] = [];
    const hasCreated = () => rows.some((r) => r.detailType?.S === 'person.created'); // child lock nh-366.2: wait for person.created itself, not just any first event
    for (let i = 0; i < 30 && !hasCreated(); i++) { rows = find(eid); if (!hasCreated()) await new Promise((r) => setTimeout(r, 10_000)); }
    expect.soft(rows.map((r) => r.detailType?.S), 'the audit log holds person.created').toEqual(expect.arrayContaining(['person.created']));
    // Child lock nh-366.2: each event detail is a JSON string, so it is read as JSON before origin is judged (a JSON.stringify of the strings escaped every quote and could never match).
    const detail = rows.map((r) => String(r.detail?.S ?? '')).join('\n');
    const parsed = rows.map((r) => { try { return JSON.parse(String(r.detail?.S ?? '')); } catch { return null; } });
    expect.soft(parsed.map((d) => (d && typeof d === 'object' ? 'object' : 'unreadable')), 'every event detail is a JSON object').toEqual(rows.map(() => 'object'));
    const createdDetail = parsed[rows.findIndex((r) => r.detailType?.S === 'person.created')];
    expect.soft([createdDetail?.person_id, createdDetail?.origin], 'person.created names the person, with origin app').toEqual([eid, 'app']);
    for (const v of [idNumber, idNumber.slice(-4), email, 'Nhthree', 'Sixsix']) expect.soft(detail, 'no value in the event').not.toContain(v);
    const afterCreate = script('--check', '--tenant', companyA);
    expect.soft(afterCreate.stdout.split('\n').filter((l) => l.includes(eid)), 'the script\'s --check finds the created person as a match').toEqual([]);

    // (c) one approved bank-letter pair written by the test; the real key encrypts it; a second apply changes nothing
    const account = '62555123987';
    const put = (table: string, item: Record<string, unknown>) => aws('dynamodb', 'put-item', '--table-name', table, '--item', JSON.stringify(item));
    expect(put('documents', { employee_id: { S: eid }, document_id: { S: docId }, document_type: { S: 'BANK_CONFIRMATION' }, ocr_status: { S: 'PASSED' }, verification_id: { S: verId }, hr_reviewed_at: { S: new Date().toISOString() }, hr_reviewed_by: { S: 'e2e' }, tenant_id: { S: companyA }, upload_timestamp: { S: new Date().toISOString() } }).ok, 'writes the document row').toBe(true);
    expect(put('document-verification', { verificationId: { S: verId }, employeeId: { S: eid }, documentId: { S: docId }, documentType: { S: 'BANK_CONFIRMATION' }, decision: { S: 'PASSED' }, accountNumber: { S: account }, bankName: { S: 'Nhbank' }, branchCode: { S: '250655' }, accountType: { S: 'Cheque' }, tenant_id: { S: companyA }, createdAt: { S: new Date().toISOString() } }).ok, 'writes the verification row').toBe(true);
    const first = script('--apply', '--tenant', companyA);
    expect(first.status, `the apply exits 0 (${first.stdout.slice(-300)} ${first.stderr.slice(-300)})`).toBe(0);
    const afterFirst = itemsFor(companyA, eid);
    const bank = afterFirst.find((i) => s(i['sk']) === 'SECURE')?.['bank_account']?.M;
    expect.soft([typeof s(bank?.ct), s(bank?.last4)], 'the SECURE item holds bank_account { ct, last4 }').toEqual(['string', '3987']);
    expect.soft(JSON.stringify(afterFirst), 'no plain account number in any item of the person').not.toContain(account);
    expect.soft(`${first.stdout}${first.stderr}`, 'nor in the output').not.toContain(account);
    const second = script('--apply', '--tenant', companyA);
    expect.soft(second.status, 'a second apply exits 0').toBe(0);
    // Child lock nh-366.2: DynamoDB gives no order for an item's attributes, so both reads are compared with every key sorted (and items in pk, sk order).
    const sorted = (v: any): any => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v);
    const canon = (list: Record<string, any>[]) => JSON.stringify(sorted([...list].sort((a, b) => `${s(a['pk'])}|${s(a['sk'])}`.localeCompare(`${s(b['pk'])}|${s(b['sk'])}`))));
    const afterSecond = itemsFor(companyA, eid);
    expect.soft(afterSecond.length, 'the second read finds the person').toBeGreaterThan(0);
    expect.soft(canon(afterSecond), 'and changes nothing').toBe(canon(afterFirst));
  } finally {
    // (d) the test removes what it wrote
    removeRecord();
    aws('dynamodb', 'delete-item', '--table-name', 'document-verification', '--key', JSON.stringify({ verificationId: { S: verId } }));
    aws('dynamodb', 'delete-item', '--table-name', 'documents', '--key', JSON.stringify({ employee_id: { S: eid }, document_id: { S: docId } }));
    aws('dynamodb', 'delete-item', '--table-name', 'employees', '--key', JSON.stringify(documentsKey));
  }
});
