import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { load as yamlLoad } from 'js-yaml';
import { attributes, stripComments } from './support/infra-harness';
import { ON_DEV, expect, test } from './support/fixtures';
import { forgetSignIn } from './support/sign-in-again';
import { unmarshall } from './support/nh-365/store';
import { oldStores, runScript, DEV_ACCOUNT } from './support/nh-366/world';
import {
  A, ADDRESS, B, BANK, BUS, CONTACT_1, CONTACT_2, DIRS, FAILED, FIELDS, FORBIDDEN, HIDDEN_KEYS, KEY_ARN, MAIL, ME, ME_KEYS, NOT_EMPLOYEE, NOT_FOUND, NOT_HELD,
  OTHER_KEY_ARN, REPO, SAVED_BY, SUB, TABLE, TOP_KEYS, UNKNOWN, av, call, ct, emp, hist, itemsOf, job, keyStrings, logsNamed, order, pay, pid, profile, req, resolved,
  secure, show, whole, type Field, type Row, type Run, type Route,
} from './support/nh-372/world';
import { ALL, EXPECTED, GET, PATCH, REVEAL, blocksOf, functionsNamed, isNh372Policy, logGroupNames, meDetailsRoutes, read, roleLabelByName, settingNames, squashed } from './support/nh-372/terraform';
import { policyLines } from './support/rec-04/iam';
import { FULL_NUMBER, answerWithoutSeededMobile, badLast4 } from './support/nh-372/full-number';
import { histItem } from './support/nh-417/world'; // child lock nh-372.5 (NH-417)
import { pinsMessage, runPinsCheck } from './support/nh-413/pins-check'; // child lock nh-413 (NH-413): the pins check's time limit

/**
 * NH-372 (ER-08) step A, an employee's own record on the server: GET and PATCH /v1/me/details (getMyDetails, updateMyDetails) and
 * POST /v1/me/details/reveal (revealMyField) (spec onboarding-cards/specs/NH-372.md, red). One test per criterion. AC-1 to AC-11 run the
 * real handlers in a fresh Node process against support/nh-372/fake-aws (nh-370's stand-ins plus the by_signin index, keys only), or read
 * the store builder, the copy script, Terraform, OpenAPI and files. They run once, at 1280, with no browser. AC-12 is the one dev test
 * (@pepla-dev). The page is step B (nh-372-page.spec.ts); HR's record additions are step C (nh-372-hr.spec.ts). Nothing here calls
 * Bedrock or any paid AI.
 */
const once = (t: import('@playwright/test').TestInfo) => test.skip(t.project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at one width, before merge: it runs a handler or reads files.');
const asJson = (r: Run) => `${r.status} ${r.raw.slice(0, 300)} ${r.error ? JSON.stringify(r.error).slice(0, 600) : ''}`;
const keys = (o: unknown) => Object.keys((o ?? {}) as object).sort();
const ROUTES: Route[] = ['get', 'patch', 'reveal'];
/** A valid body for each route, so a refusal is about the caller and not the body. */
const okBody = (route: Route) => (route === 'get' ? undefined : route === 'patch' ? { version: 4, address: '1 New Road, Cape Town, 8001' } : { field: 'id_number' });
const ask = (route: Route, extra: Partial<Parameters<typeof call>[0]> = {}) => ({ route, body: okBody(route), ...extra });
/** The names a Query's projection asks for, with #names put back. */
const projected = (q: any): string[] => String(q.input.ProjectionExpression ?? '').split(',').map((p) => p.trim()).filter(Boolean)
  .map((p) => p.split('.').map((seg) => (seg.startsWith('#') ? q.input.ExpressionAttributeNames?.[seg] ?? seg : seg)).join('.'));
const TX = (r: Run) => r.dynamo.filter((c) => c.op === 'TransactWriteItems');
const profileOf = (r: Run) => unmarshall(itemsOf(r, 'PROFILE').find((i) => i['pk']?.S === `TENANT#${A}#PERSON#${ME.id}`) as any);
const histOf = (r: Run) => itemsOf(r, 'HIST').map((i) => unmarshall(i as any)).filter((h: any) => h.pk === `TENANT#${A}#PERSON#${ME.id}`);
/** Values that must never reach an answer or a log line (the stand-in returns them when it ignores the projection). */
const PLANTED = [ct('9407145012088'), ct(BANK), ct('3200000'), '9407145012088', '62001234417', '250655', 'NEW-REQUEST-VALUE-0001', 'OLD-VALUE-X', 'NEW-VALUE-Y', 'hash-of-the-account-0001', SUB.me, 'sub-someone', '0193b3c0-mgr0-7000-8000-000000000001', 'Planted Shower', '32000.00', 'doc-proof-1', 'Hrplanted Changer'];
/** The person's own words and numbers: never in a log line of any of the three Lambdas. */
const PERSONAL = ['Thandiwe', 'Mokoena', MAIL.me, 'thandi.private', '082 555 0147', '1994-07-14', ADDRESS, CONTACT_1.name, CONTACT_1.phone, CONTACT_2.name, '2088', '7890', '4417', SUB.me, '9407145012088', '1234567890', '62001234417', '32000'];

test.describe('NH-372 server (runs the handlers once, at 1280)', () => {
  test('AC-1 Employees only: an employee ID token gets 200 on all three routes (also when it holds hr_staff or admin too); an access token, HR, a manager, an Admin, a guest, no groups and the Agent API get 403 Forbidden with no DynamoDB, KMS or bus call; no company gets 403 and no call', async ({}, testInfo) => {
    once(testInfo);
    const rows = whole(ME);
    for (const route of ROUTES) {
      for (const who of ['me', 'meAndHr', 'meAndAdmin'] as const) {
        const ok = call(ask(route, { who }), { rows });
        expect.soft(ok.status, `${who} on ${route}: 200 (${asJson(ok)})`).toBe(200);
      }
      for (const who of NOT_EMPLOYEE) {
        const r = call(ask(route, { who }), { rows });
        expect.soft([r.status, r.body], `${who} on ${route}: 403 Forbidden (${asJson(r)})`).toEqual([403, FORBIDDEN]);
        expect.soft([r.dynamo.length, r.kms.length, r.events.length], `${who} on ${route}: no DynamoDB, KMS or bus call`).toEqual([0, 0, 0]);
        expect.soft(r.raw, `${who} on ${route}: no value`).not.toContain('Thandiwe');
      }
      const none = call(ask(route, { who: 'noTenant' }), { rows });
      expect.soft(none.status, `an employee with no company on ${route}: 403 (${asJson(none)})`).toBe(403);
      expect.soft([none.dynamo.length, none.kms.length, none.events.length], `no company on ${route}: no call`).toEqual([0, 0, 0]);
      const noAuth = call(ask(route, { authorizer: {} }), { rows });
      expect.soft([noAuth.status, noAuth.dynamo.length], `no authorizer on ${route}: 403, no call`).toEqual([403, 0]);
    }
  });

  test('AC-2 Yourself, never anyone else: found by by_signin with the token\'s sub and company only; an id, company or sub in the query, a header or the body changes nothing (GET) or is refused NOT_ALLOWED (PATCH); every key starts with the token\'s company and the person; nobody linked, two linked or a key of another shape is 404; another company\'s item in the partition is dropped and counted', async ({}, testInfo) => {
    once(testInfo);
    const other = { id: pid(2, 'ot') };
    const twinB = { id: ME.id, tenant: B };
    const meInB = { id: pid(3, 'mb'), tenant: B };
    const rows: Row[] = [
      ...whole(ME), ...whole({ ...other, sub: SUB.other }).map((r) => r),
      profile({ ...twinB, sub: SUB.other, first: 'Bella', last: 'Twin' }), secure(twinB, { id_number: { plain: '8001015009087' } }),
      profile({ ...meInB, first: 'Bongani', last: 'Elsewhere' }), secure(meInB, { id_number: { plain: '7001015009088' } }),
    ].map((r) => (r['pk']?.S === `TENANT#${A}#PERSON#${other.id}` && r['kind']?.S === 'PROFILE' ? { ...r, user_sub: av(SUB.other), first_name: av('Sipho') } : r));
    const a = call({ route: 'get' }, { rows });
    expect(a.status, asJson(a)).toBe(200);
    expect.soft([a.body.me.first_name, a.raw.includes('Bella'), a.raw.includes('Bongani'), a.raw.includes('Sipho')], 'company A\'s token reads only P (Thandiwe)').toEqual(['Thandiwe', false, false, false]);
    const idx = a.index;
    expect(idx.length, 'one index Query').toBe(1);
    const q = idx[0]!.input;
    const vals = Object.values(q.ExpressionAttributeValues ?? {}).map((v: any) => v?.S);
    const cond = resolved(q.KeyConditionExpression, q.ExpressionAttributeNames);
    expect.soft([q.IndexName, q.TableName], 'the by_signin index of the table').toEqual(['by_signin', TABLE]);
    expect.soft(cond, 'by user_sub and tenant_id').toMatch(/user_sub\s*=\s*:\w+[\s\S]*tenant_id\s*=\s*:\w+|tenant_id\s*=\s*:\w+[\s\S]*user_sub\s*=\s*:\w+/);
    expect.soft(vals.sort(), 'with the token\'s sub and company, nothing else').toEqual([SUB.me, A].sort());
    expect.soft(q.Limit, 'Limit 2, so two linked people are seen').toBe(2);
    const b = call({ route: 'get', who: 'meB' }, { rows });
    expect.soft([b.status, b.body?.me?.first_name, b.raw.includes('Thandiwe')], 'the same sub with company B\'s token reads B\'s own person').toEqual([200, 'Bongani', false]);
    const sipho = call({ route: 'get', who: 'other' }, { rows });
    expect.soft([sipho.status, sipho.body?.me?.first_name, sipho.raw.includes('Bella')], 'another employee of A reads their own').toEqual([200, 'Sipho', false]);
    // The request never names the person or the company.
    const ids = { person_id: other.id, employee_id: other.id, tenant_id: B, tenantId: B, user_sub: SUB.other, sub: SUB.other, id: other.id };
    const tricks = [
      call({ route: 'get', query: ids }, { rows }), call({ route: 'get', headers: { 'x-tenant-id': B, 'x-person-id': other.id, 'x-user-sub': SUB.other } }, { rows }),
      call({ route: 'get', path: { id: other.id, person_id: other.id } }, { rows }), call({ route: 'get', body: ids }, { rows }),
      call({ route: 'reveal', body: { field: 'id_number' }, query: ids, headers: { 'x-tenant-id': B } }, { rows }),
    ];
    for (const t of tricks) {
      expect.soft(t.status, asJson(t)).toBe(200);
      expect.soft(keyStrings(t).filter((k) => !k.startsWith(`TENANT#${A}#PERSON#${ME.id}`)), 'still only P\'s keys').toEqual([]);
      expect.soft(t.raw.includes('Bella') || t.raw.includes('Sipho') || t.raw.includes('8001015009087'), 'still nothing of anyone else').toBe(false);
      expect.soft(Object.values(t.index[0]?.input.ExpressionAttributeValues ?? {}).map((v: any) => v?.S).sort(), 'the index Query still uses the token only').toEqual([SUB.me, A].sort());
    }
    for (const k of ['person_id', 'employee_id', 'tenant_id', 'user_sub', 'sub'] as const) {
      const r = call({ route: 'patch', body: { version: 4, address: '1 New Road, Cape Town, 8001', [k]: k === 'tenant_id' ? B : other.id } }, { rows });
      expect.soft([r.status, r.body], `PATCH naming ${k}: 400 NOT_ALLOWED`).toEqual([400, { error: 'NOT_ALLOWED', fields: [k] }]);
      expect.soft(r.writes.length, `PATCH naming ${k}: no write`).toBe(0);
    }
    for (const r of [a, call({ route: 'patch', body: { version: 4, phone: '071 000 1111' } }, { rows }), ...FIELDS.map((field) => call({ route: 'reveal', body: { field } }, { rows }))]) {
      expect.soft(keyStrings(r).length, 'a key was used').toBeGreaterThan(0);
      expect.soft(keyStrings(r).filter((k) => !k.startsWith(`TENANT#${A}#PERSON#${ME.id}`)), 'every key read or written starts TENANT#<token company>#PERSON#<P>').toEqual([]);
    }
    // Finding yourself, on all three routes.
    const rowsNoLink = rows.map((r) => (r['pk']?.S === `TENANT#${A}#PERSON#${ME.id}` && r['kind']?.S === 'PROFILE' ? Object.fromEntries(Object.entries(r).filter(([k]) => k !== 'user_sub')) : r));
    const twice = [...rows, profile({ id: pid(4, 'tw'), first: 'Second' })];
    const badKey: Row = { pk: av(`TENANT#${A}#OFFER#offer-0001`), sk: av('PERSON'), user_sub: av(SUB.me), tenant_id: av(A), kind: av('OFFER_LINK') };
    // D-372.3: only a key whose pk is TENANT#<token company>#PERSON#<id> and whose sk is PROFILE is you.
    const notProfile: Row = { pk: av(`TENANT#${A}#PERSON#${ME.id}`), sk: av('HIST#2026-01-01T00:00:00.000Z#h1'), user_sub: av(SUB.me), tenant_id: av(A) };
    const hashId: Row = { pk: av(`TENANT#${A}#PERSON#${ME.id}#X`), sk: av('PROFILE'), user_sub: av(SUB.me), tenant_id: av(A) };
    const otherCompanyKey: Row = { pk: av(`TENANT#${B}#PERSON#${meInB.id}`), sk: av('PROFILE'), user_sub: av(SUB.me), tenant_id: av(A) };
    for (const route of ROUTES) {
      const none = call(ask(route), { rows: rowsNoLink });
      expect.soft([none.status, none.body], `${route}, nobody linked: 404 with the exact words`).toEqual([404, NOT_FOUND]);
      expect.soft([none.writes.length, none.kms.length, none.events.length], `${route}, nobody linked: no write, decrypt or bus`).toEqual([0, 0, 0]);
      const two = call(ask(route), { rows: twice });
      expect.soft([two.status, two.body], `${route}, two people linked: 404`).toEqual([404, NOT_FOUND]);
      expect.soft(logsNamed(two, 'PERSON_SIGNIN_TWICE').length, `${route}, two linked: one PERSON_SIGNIN_TWICE line`).toBe(1);
      expect.soft(JSON.stringify(logsNamed(two, 'PERSON_SIGNIN_TWICE')), 'a count, no name or sub').not.toMatch(/Thandiwe|Second|sub-nh372/);
      expect.soft(two.dynamo.filter((c) => !(c.op === 'Query' && c.input?.IndexName)).length + two.kms.length + two.events.length, `${route}, two linked: nothing else read, decrypted or sent`).toBe(0);
      for (const [what, plant] of [['an offer key', badKey], ['company B\'s key', otherCompanyKey], ['a key of P that is not the PROFILE', notProfile], ['a person id holding #', hashId]] as const) {
        const bad = call(ask(route), { rows: rowsNoLink, indexPlant: [plant] });
        expect.soft([bad.status, bad.body], `${route}, the index answers ${what}: 404`).toEqual([404, NOT_FOUND]);
        expect.soft(bad.dynamo.filter((c) => !(c.op === 'Query' && c.input?.IndexName)).length + bad.kms.length + bad.events.length, `${route}, ${what}: nothing read with it`).toBe(0);
        expect.soft(logsNamed(bad, 'PERSON_SIGNIN_BAD_KEY').length, `${route}, ${what}: one PERSON_SIGNIN_BAD_KEY line`).toBe(1);
      }
    }
    // Defence in depth: an item of another company inside P's partition.
    const planted = { ...job(ME, '2026-06-01', { title: 'Planted Title' }), tenant_id: av(B) };
    const dropped = call({ route: 'get' }, { rows: [...whole(ME), planted] });
    expect.soft([dropped.status, dropped.body.job?.since, dropped.raw.includes('Planted Title')], 'the planted item is not used').toEqual([200, '2025-03-01', false]);
    expect.soft(logsNamed(dropped, 'PERSON_ITEM_DROPPED').length, 'one PERSON_ITEM_DROPPED line').toBe(1);
    expect.soft(JSON.stringify(logsNamed(dropped, 'PERSON_ITEM_DROPPED')), 'a count only').not.toMatch(/Planted|TENANT#/);
    const foreignProfile = whole(ME).map((r) => (r['kind']?.S === 'PROFILE' ? { ...r, tenant_id: av(B) } : r));
    const fp = call({ route: 'get' }, { rows: foreignProfile, indexPlant: [{ pk: av(`TENANT#${A}#PERSON#${ME.id}`), sk: av('PROFILE'), user_sub: av(SUB.me), tenant_id: av(A) }] });
    expect.soft([fp.status, fp.body], 'a PROFILE of another company in P\'s partition: 404').toEqual([404, NOT_FOUND]);
    // The same rule on Show, the one route that answers a full number: an item of another company in P's partition is never used.
    const foreignOf = (kind: string) => whole(ME).map((r) => (r['kind']?.S === kind ? { ...r, tenant_id: av(B) } : r));
    for (const [what, field, rs, plant] of [['SECURE', 'id_number', foreignOf('SECURE'), undefined], ['PAY', 'salary', foreignOf('PAY'), undefined], ['PROFILE', 'id_number', foreignProfile, [{ pk: av(`TENANT#${A}#PERSON#${ME.id}`), sk: av('PROFILE'), user_sub: av(SUB.me), tenant_id: av(A) }]]] as const) {
      const sh = call({ route: 'reveal', body: { field } }, { rows: rs as Row[], ...(plant ? { indexPlant: plant as Row[] } : {}) });
      expect.soft([sh.status, sh.kms.length, sh.events.length, sh.raw.includes('9407145012088') || sh.raw.includes('32000')], `reveal ${field}: a ${what} item of another company in P's partition is not used (404, no bus, no decrypt)`).toEqual([404, 0, 0, false]);
    }
  });

  test('AC-3 GET answer: exactly the D-372.7 keys at every level; null and [] for what is missing; signin_email from work_email; job.since from the current job line at the SAST edge; hidden held and last-4 for each case', async ({}, testInfo) => {
    once(testInfo);
    const rows: Row[] = [
      profile({ ...ME, extra: { emergency_contact: [CONTACT_1, CONTACT_2] } }), secure(ME, { id_number: { plain: '9407145012088' }, tax_number: { plain: '1234567890', last4: '7890' }, bank_account: { plain: BANK, last4: '4417' } }),
      emp(ME, '2025-03-01'), job(ME, '2025-03-01', { title: 'Junior' }), job(ME, '2026-09-01', { title: 'Senior Sales Consultant', reason: 'Promotion' }), job(ME, '2027-02-01', { title: 'Lead' }),
      pay(ME, '2026-09-01', { currency: 'ZAR' }), req(ME, '2026-12-03T10:00:00.000Z', 'r-1'), hist(ME, '2026-11-20T08:00:00.000Z', 'h-1', 'phone'), show(ME, '2026-10-01T08:00:00.000Z', 's-1', 'id_number', 'Planted Shower'),
    ];
    const r = call({ route: 'get' }, { rows, now: '2026-12-12T08:00:00.000Z' });
    expect(r.status, asJson(r)).toBe(200);
    const b = r.body;
    expect.soft(keys(b), 'the five top-level keys').toEqual(TOP_KEYS);
    expect.soft(keys(b.me), 'me: the 14 keys').toEqual(ME_KEYS);
    expect.soft(b.me, 'me: values').toEqual({
      first_name: 'Thandiwe', last_name: 'Mokoena', preferred_name: 'Thandi', status: 'ACTIVE', start_date: '2025-03-01', job_title: 'Senior Sales Consultant', department: 'Sales',
      manager_name: 'Pieter van Wyk', signin_email: MAIL.me, phone: '082 555 0147', personal_email: 'thandi.private@mail.example', address: ADDRESS, date_of_birth: '1994-07-14', version: 4,
    });
    expect.soft(b.emergency_contacts, 'the contacts in order, each name, relationship and phone').toEqual([CONTACT_1, CONTACT_2]);
    expect.soft(keys(b.job), 'job: title and since').toEqual(['job_title', 'since']);
    expect.soft(b.job.since, 'since: the current line, not the upcoming one').toBe('2026-09-01');
    expect.soft(keys(b.hidden), 'hidden: four fields').toEqual(HIDDEN_KEYS);
    expect.soft(b.hidden, 'held and last-4, salary held and currency').toEqual({ id_number: { held: true, last4: '2088' }, tax_number: { held: true, last4: '7890' }, bank_account: { held: true, last4: '4417' }, salary: { held: true, currency: 'ZAR' } });
    expect.soft(b.capped, 'not capped').toBe(false);
    expect.soft(r.raw, 'no id, staff number, location, work type, history, requests or Shows').not.toMatch(new RegExp([ME.id, 'SB-0042', 'Full time', '"location"', '"work_type"', 'person_id', 'employee_id', 'r-1', 'Planted Shower', 'recent_changes', 'shows', 'open_requests'].join('|')));
    // Blank values: null, and [] for no contacts.
    const bare = call({ route: 'get' }, { rows: [profile({ ...ME, preferred: null, extra: { phone: undefined, personal_email: '', address: undefined, emergency_contact: undefined, date_of_birth: undefined, manager_name: undefined } })] }).body;
    expect.soft(keys(bare.me), 'blank values keep their keys').toEqual(ME_KEYS);
    expect.soft([bare.me.preferred_name, bare.me.phone, bare.me.personal_email, bare.me.address, bare.me.date_of_birth, bare.me.manager_name], 'missing values are null (a cleared personal email, stored as "", too)').toEqual([null, null, null, null, null, null]);
    expect.soft(bare.emergency_contacts, 'no contacts: []').toEqual([]);
    expect.soft(bare.job, 'no job line: since null').toEqual({ job_title: 'Senior Sales Consultant', since: null });
    expect.soft(bare.hidden, 'nothing held').toEqual({ id_number: { held: false, last4: null }, tax_number: { held: false, last4: null }, bank_account: { held: false, last4: null }, salary: { held: false, currency: null } });
    const emptyList = call({ route: 'get' }, { rows: [profile({ ...ME, extra: { emergency_contact: [] } })] }).body;
    expect.soft(emptyList.emergency_contacts, 'an empty stored list: []').toEqual([]);
    const otherMail = call({ route: 'get' }, { rows: [profile({ ...ME, extra: { work_email: 'other.address@sunbirdbakery.example' } })] }).body;
    expect.soft(otherMail.me.signin_email, 'signin_email is the PROFILE\'s work_email').toBe('other.address@sunbirdbakery.example');
    // The SAST midnight edge: 1 September 00:00 in South Africa is 31 August 22:00 UTC.
    const at = (now: string) => call({ route: 'get' }, { rows: [profile(ME), job(ME, '2025-03-01'), job(ME, '2026-09-01'), pay(ME, '2026-09-01')], now }).body;
    expect.soft([at('2026-08-31T21:59:59.000Z').job.since, at('2026-08-31T22:00:00.000Z').job.since, at('2026-08-31T23:30:00.000Z').job.since], 'since moves at South African midnight (23:30 UTC the night before counts as the next day)').toEqual(['2025-03-01', '2026-09-01', '2026-09-01']);
    expect.soft([at('2026-08-31T21:59:59.000Z').hidden.salary, at('2026-08-31T23:30:00.000Z').hidden.salary], 'the pay line counts from the same edge').toEqual([{ held: false, currency: null }, { held: true, currency: 'ZAR' }]);
    expect.soft(call({ route: 'get' }, { rows: [profile(ME), job(ME, '2027-02-01')] }).body.job.since, 'only an upcoming line: null').toBeNull();
    // hidden, case by case.
    const h = (extra: Row[]) => call({ route: 'get' }, { rows: [profile(ME), ...extra] }).body.hidden;
    expect.soft(h([secure(ME, { id_number: { plain: '9407145012088', last4: null }, tax_number: { plain: '555', last4: null }, bank_account: { plain: BANK, last4: '4417' } })]), 'a value with no last-4 is not held').toEqual({ id_number: { held: false, last4: null }, tax_number: { held: false, last4: null }, bank_account: { held: true, last4: '4417' }, salary: { held: false, currency: null } });
    const bankOnly = h([secure(ME, { bank_account: { plain: BANK, last4: '4417' } })]);
    expect.soft([bankOnly.id_number, bankOnly.tax_number, bankOnly.bank_account], 'only bank_account held').toEqual([{ held: false, last4: null }, { held: false, last4: null }, { held: true, last4: '4417' }]);
    expect.soft(h([pay(ME, '2027-01-01', { currency: 'USD' })]).salary, 'a pay line only in the future is not held').toEqual({ held: false, currency: null });
    expect.soft(h([pay(ME, '2025-01-01', { currency: 'ZAR' }), pay(ME, '2026-06-01', { currency: 'USD' }), pay(ME, '2027-01-01', { currency: 'EUR' })]).salary, 'the current pay line\'s currency').toEqual({ held: true, currency: 'USD' });
  });

  test('AC-4 Never a Hidden value, never another\'s data: the table Query names none of the "never" list; even when the stand-in returns everything, no ciphertext, salary, request value, history value, shower\'s name or sub reaches the answer or a log; no log line of the three Lambdas holds a name, email, phone, address, contact, last-4, sub or decrypted text', async ({}, testInfo) => {
    once(testInfo);
    const rows: Row[] = [
      ...whole(ME), pay(ME, '2026-09-01'), req(ME, '2026-12-03T10:00:00.000Z', 'r-1'), hist(ME, '2026-11-20T08:00:00.000Z', 'h-1', 'phone'),
      { ...hist(ME, '2026-11-21T08:00:00.000Z', 'h-2', 'address'), changed_by_name: av('Hrplanted Changer') }, show(ME, '2026-10-01T08:00:00.000Z', 's-1', 'id_number', 'Planted Shower'),
    ];
    const r = call({ route: 'get' }, { rows });
    expect(r.status, asJson(r)).toBe(200);
    const tq = r.queries.filter((q) => !q.input.IndexName);
    expect(tq.length, 'one table Query').toBe(1);
    const names = projected(tq[0]!);
    expect(names.length, 'the table Query has a projection').toBeGreaterThan(5);
    const never = ['ct', 'salary', 'new_value', 'bank_hash', 'user_sub', 'manager_id', 'old', 'new', 'changed_by', 'changed_by_name', 'shown_by_name', 'proof_document_id', 'display_name', 'batsi_line', 'guard_results'];
    expect.soft(names.filter((n) => n.split('.').some((s) => never.includes(s))), 'no "never" name in the projection').toEqual([]);
    expect.soft(names.filter((n) => n.includes('.') && !/^(id_number|tax_number|bank_account)\.last4$/.test(n)), 'a dotted path is only <secure field>.last4').toEqual([]);
    expect.soft(names.filter((n) => ['id_number', 'tax_number', 'bank_account'].includes(n)), 'a secure map is never named whole').toEqual([]);
    expect.soft(tq[0]!.input.FilterExpression, 'no filter').toBeUndefined();
    const loose = call({ route: 'get' }, { rows, ignoreProjection: true });
    expect(loose.status, asJson(loose)).toBe(200);
    for (const v of PLANTED) {
      expect.soft(loose.raw.includes(v), `the answer holds no ${v.slice(0, 24)}`).toBe(false);
      expect.soft(loose.all.includes(v), `no log line holds ${v.slice(0, 24)}`).toBe(false);
    }
    expect.soft(loose.raw, 'no ciphertext key anywhere').not.toMatch(/"ct"/);
    expect.soft(loose.raw.includes('2088'), 'the last-4 is in the answer where it belongs').toBe(true);
    // Logs of all three Lambdas, on success and on failure.
    const runs: [string, Run][] = [
      ['get', loose],
      ['patch', call({ route: 'patch', body: { version: 4, phone: '071 555 0101', personal_email: 'new.mail@mail.example', address: '22 Long Street, Cape Town, 8001', emergency_contacts: [CONTACT_2] } }, { rows })],
      ['patch with problems', call({ route: 'patch', body: { version: 4, phone: 'abc 082 555 0147', emergency_contacts: [{ name: '', phone: CONTACT_1.phone }] } }, { rows })],
      ['patch failing', call({ route: 'patch', body: { version: 4, address: ADDRESS + ' X' } }, { rows, failTransactItem: { index: 0 } })],
      ...FIELDS.map((field) => [`reveal ${field}`, call({ route: 'reveal', body: { field } }, { rows })] as [string, Run]),
      ['reveal failing', call({ route: 'reveal', body: { field: 'id_number' } }, { rows, kmsFail: true })],
    ];
    for (const [what, run] of runs) {
      if (run.status === 200) expect.soft(run.logs.length, `${what}: it logs (D-372.8, one line per call)`).toBeGreaterThan(0);
      for (const v of [...PERSONAL, ...PLANTED, '071 555 0101', 'new.mail@', '22 Long Street', CONTACT_2.phone]) expect.soft(run.all.includes(v), `${what}: no log line holds ${v.slice(0, 20)}`).toBe(false);
    }
    expect.soft(runs[1]![1].status, 'the PATCH saved').toBe(200);
  });

  test('AC-5 Read cost: a GET is one by_signin Query and one table Query (a page each when split), consistent, no GetItem, Scan, other index or write; over 10 pages capped and one MY_DETAILS_CAPPED line', async ({}, testInfo) => {
    once(testInfo);
    const one = call({ route: 'get' }, { rows: whole(ME) });
    expect.soft(one.dynamo.map((c) => `${c.op}${c.input?.IndexName ? `:${c.input.IndexName}` : ''}`), 'the index Query, then the table Query').toEqual(['Query:by_signin', 'Query']);
    const q = one.queries.find((c) => !c.input.IndexName)!.input;
    expect.soft([q.TableName, q.ConsistentRead, q.Limit, q.FilterExpression], 'the table itself, consistent, no Limit, no filter').toEqual([TABLE, true, undefined, undefined]);
    expect.soft(JSON.stringify(q.ExpressionAttributeValues), 'by the person\'s partition key').toContain(`TENANT#${A}#PERSON#${ME.id}`);
    const many: Row[] = [...whole(ME), ...Array.from({ length: 8 }, (_x, i) => hist(ME, `2026-11-${String(10 + i).padStart(2, '0')}T08:00:00.000Z`, `h${i}`, 'phone')), { ...secure(ME, { id_number: { plain: '9407145012088' } }), sk: av('SECURE') }];
    const split = call({ route: 'get' }, { rows: many, pageRows: 4 });
    expect.soft(split.status, asJson(split)).toBe(200);
    expect.soft(split.dynamo.every((c) => c.op === 'Query'), 'Queries only').toBe(true);
    expect.soft(split.dynamo.filter((c) => !c.input.IndexName).length, 'the table read to the end: 4 pages for 13 items').toBe(4);
    expect.soft(split.dynamo.filter((c) => !c.input.IndexName).every((c) => c.input.ConsistentRead === true), 'every page consistent').toBe(true);
    expect.soft(split.body.capped, 'not capped').toBe(false);
    const huge: Row[] = [...whole(ME), ...Array.from({ length: 60 }, (_x, i) => show(ME, `2026-11-01T08:${String(i).padStart(2, '0')}:00.000Z`, `s${i}`, 'salary', `Person ${i}`))];
    const capped = call({ route: 'get' }, { rows: huge, pageRows: 5 });
    expect.soft(capped.status, asJson(capped)).toBe(200);
    expect.soft([capped.body.capped, capped.queries.filter((c) => !c.input.IndexName).length], 'capped true after 10 pages').toEqual([true, 10]);
    expect.soft(logsNamed(capped, 'MY_DETAILS_CAPPED').length, 'one MY_DETAILS_CAPPED line').toBe(1);
    expect.soft(logsNamed(one, 'MY_DETAILS_CAPPED').length, 'none when not capped').toBe(0);
    expect.soft(logsNamed(one, 'MY_DETAILS_READ').length, 'one MY_DETAILS_READ line').toBe(1);
    expect.soft(JSON.stringify(logsNamed(one, 'MY_DETAILS_READ')), 'with the company and the person').toMatch(new RegExp(`${A}[\\s\\S]*${ME.id}|${ME.id}[\\s\\S]*${A}`));
  });

  test('AC-6 Saving your details: one transaction with the PROFILE update guarded by company and version (version + 1, origin self, changed_by the sub) and one HIST line per changed field (old, new, changed_by_name, origin self); several fields one transaction; no change no write; the answer is the GET answer after the change; a cleared personal email reads null', async ({}, testInfo) => {
    once(testInfo);
    const rows = whole(ME);
    const cases: [string, Record<string, unknown>, string, unknown, unknown][] = [
      ['phone', { phone: '071 555 0101' }, 'phone', '082 555 0147', '071 555 0101'],
      ['personal email', { personal_email: 'New.Mail@Mail.Example' }, 'personal_email', 'thandi.private@mail.example', 'new.mail@mail.example'],
      ['address', { address: '  22 Long Street, Cape Town, 8001  ' }, 'address', ADDRESS, '22 Long Street, Cape Town, 8001'],
      ['two contacts', { emergency_contacts: [CONTACT_1, CONTACT_2] }, 'emergency_contact', [CONTACT_1], [CONTACT_1, CONTACT_2]],
      ['no contacts', { emergency_contacts: [] }, 'emergency_contact', [CONTACT_1], []],
    ];
    for (const [what, change, field, old, neu] of cases) {
      const r = call({ route: 'patch', body: { version: 4, ...change } }, { rows });
      expect(r.status, `${what}: ${asJson(r)}`).toBe(200);
      const tx = TX(r);
      expect.soft(tx.length, `${what}: one transaction`).toBe(1);
      expect.soft(r.writes.length, `${what}: no other write`).toBe(1);
      const items = (tx[0]?.input.TransactItems ?? []) as any[];
      const up = items.filter((t) => t.Update);
      expect.soft(up.length, `${what}: one Update`).toBe(1);
      const u = up[0]?.Update ?? {};
      expect.soft([u.TableName, u.Key?.pk?.S, u.Key?.sk?.S], `${what}: on P's PROFILE`).toEqual([TABLE, `TENANT#${A}#PERSON#${ME.id}`, 'PROFILE']);
      const condition = resolved(u.ConditionExpression, u.ExpressionAttributeNames);
      const placeholder = (name: string) => new RegExp(`\\b${name}\\s*=\\s*(:\\w+)`).exec(condition)?.[1];
      expect.soft(u.ExpressionAttributeValues?.[placeholder('tenant_id') ?? '-'], `${what}: guarded by the company`).toEqual({ S: A });
      expect.soft(u.ExpressionAttributeValues?.[placeholder('version') ?? '-'], `${what}: guarded by the version read`).toEqual({ N: '4' });
      const p = profileOf(r);
      expect.soft([p['version'], p['origin'], p['changed_by']], `${what}: version + 1, origin self, changed_by the sub`).toEqual([5, 'self', SUB.me]);
      expect.soft(p[field], `${what}: the new value stored`).toEqual(neu);
      const before = unmarshall(whole(ME)[0] as any);
      const touched = Object.keys(p).filter((k) => JSON.stringify(p[k]) !== JSON.stringify(before[k])).sort();
      expect.soft(touched, `${what}: only that field, the version and the stamp change`).toEqual([field, 'changed_at', 'changed_by', 'origin', 'version'].sort());
      const h = histOf(r);
      expect.soft(h.length, `${what}: one HIST line`).toBe(1);
      expect.soft(h[0], `${what}: the HIST line`).toMatchObject({ kind: 'HIST', field, old, new: neu, changed_by_name: SAVED_BY, origin: 'self', changed_by: SUB.me, tenant_id: A, person_id: ME.id });
      expect.soft(r.body.me.version, `${what}: the answer holds the new version`).toBe(5);
      const reread = call({ route: 'get' }, { rows: r.tables[TABLE]! });
      expect.soft(r.body, `${what}: the answer is the GET answer after the change`).toEqual(reread.body);
    }
    // Several fields: one transaction, a HIST line each.
    const several = call({ route: 'patch', body: { version: 4, phone: '071 555 0101', address: '22 Long Street, Cape Town, 8001', emergency_contacts: [CONTACT_2] } }, { rows });
    expect(several.status, asJson(several)).toBe(200);
    expect.soft([TX(several).length, several.writes.length], 'three fields: one transaction, no other write').toEqual([1, 1]);
    expect.soft(histOf(several).map((x: any) => x.field).sort(), 'one HIST line per changed field').toEqual(['address', 'emergency_contact', 'phone']);
    // Unchanged values: no write.
    const same = call({ route: 'patch', body: { version: 4, phone: '082 555 0147', address: ADDRESS, emergency_contacts: [CONTACT_1] } }, { rows });
    expect.soft([same.status, same.writes.length, histOf(same).length], 'the same values: 200, no write, no HIST line').toEqual([200, 0, 0]);
    expect.soft(same.body.me.version, 'and the version as it was').toBe(4);
    const mixed = call({ route: 'patch', body: { version: 4, phone: '082 555 0147', address: '22 Long Street, Cape Town, 8001' } }, { rows });
    expect.soft(histOf(mixed).map((x: any) => x.field), 'only the changed field gets a HIST line').toEqual(['address']);
    // Clearing the personal email.
    const cleared = call({ route: 'patch', body: { version: 4, personal_email: '' } }, { rows });
    expect.soft([cleared.status, cleared.body.me?.personal_email], 'a cleared personal email reads back as null').toEqual([200, null]);
    expect.soft(call({ route: 'get' }, { rows: cleared.tables[TABLE]! }).body.me.personal_email, 'and on the next GET').toBeNull();
    // changed_by_name: the token's names, else its email.
    const noName = call({ route: 'patch', who: 'meNoName', body: { version: 4, phone: '071 555 0101' } }, { rows });
    expect.soft(histOf(noName)[0]?.changed_by_name, 'no names in the token: the email').toBe(MAIL.me);
    // The stand-in transaction: the PROFILE update fails when the company is not the token's.
    const foreign = whole(ME).map((x) => (x['kind']?.S === 'PROFILE' ? { ...x, tenant_id: av(B) } : x));
    const f = call({ route: 'patch', body: { version: 4, phone: '071 555 0101' } }, { rows: foreign, indexPlant: [{ pk: av(`TENANT#${A}#PERSON#${ME.id}`), sk: av('PROFILE'), user_sub: av(SUB.me), tenant_id: av(A) }] });
    expect.soft([f.status, histOf(f).length], 'a PROFILE of another company: nothing saved').toEqual([404, 0]);
  });

  test('AC-7 Saving refused: each key an employee may not change is 400 NOT_ALLOWED with no write; each bad value is 400 problems in the D-372.11 words with no write; a wrong version 409 CHANGED with latest; LEFT and WITHDRAWN 409 RECORD_CLOSED; a failed transaction 500 with nothing written; bad JSON or no body 400', async ({}, testInfo) => {
    once(testInfo);
    const rows = whole(ME);
    const quiet = (r: Run, what: string) => expect.soft([r.writes.length, histOf(r).length, profileOf(r)?.['version']], `${what}: nothing written`).toEqual([0, 0, 4]);
    for (const k of ['first_name', 'last_name', 'preferred_name', 'work_email', 'date_of_birth', 'id_number', 'tax_number', 'bank_account', 'salary', 'status', 'job_title', 'department', 'manager_name', 'staff_number', 'person_id', 'tenant_id', 'user_sub', 'employee_id', 'origin', 'changed_by', 'emergency_contact']) {
      const r = call({ route: 'patch', body: { version: 4, phone: '071 555 0101', [k]: k === 'salary' ? 1 : 'x' } }, { rows });
      expect.soft([r.status, r.body], `${k}: 400 NOT_ALLOWED`).toEqual([400, { error: 'NOT_ALLOWED', fields: [k] }]);
      quiet(r, k);
    }
    const twoBad = call({ route: 'patch', body: { version: 4, first_name: 'X', bank_account: 'Y' } }, { rows });
    expect.soft([twoBad.status, twoBad.body?.error, [...(twoBad.body?.fields ?? [])].sort()], 'two not-allowed keys are both named').toEqual([400, 'NOT_ALLOWED', ['bank_account', 'first_name']]);
    for (const [what, body] of [['no version', { phone: '071 555 0101' }], ['version as text', { version: '4', phone: '071 555 0101' }], ['version 4.5', { version: 4.5, phone: '071 555 0101' }], ['version null', { version: null, phone: '071 555 0101' }]] as const) {
      const r = call({ route: 'patch', body }, { rows });
      expect.soft(r.status, `${what}: 400`).toBe(400);
      quiet(r, what);
    }
    const NUMBERS = 'Use numbers and spaces only, like 081 234 5678.';
    const bad: [string, Record<string, unknown>, Record<string, string>][] = [
      ['Mobile empty', { phone: '' }, { phone: 'This is required' }],
      ['Mobile only spaces', { phone: '   ' }, { phone: 'This is required' }],
      ['Mobile abc', { phone: 'abc' }, { phone: NUMBERS }],
      ['Mobile 8 digits', { phone: '082 555 01' }, { phone: NUMBERS }],
      ['Mobile 16 digits', { phone: '+27 82 555 0147 12345' }, { phone: NUMBERS }],
      ['email x@', { personal_email: 'x@' }, { personal_email: 'Check the email address' }],
      ['address 201 characters', { address: 'a'.repeat(201) }, { address: 'Use 200 characters or fewer' }],
      ['three contacts', { emergency_contacts: [CONTACT_1, CONTACT_2, { name: 'Third Person', relationship: 'Aunt', phone: '082 000 1111' }] }, { emergency_contacts: 'You can add up to 2.' }],
      ['a contact with no name', { emergency_contacts: [{ name: '', relationship: 'Brother', phone: CONTACT_1.phone }] }, { 'emergency_contacts.0.name': 'This is required' }],
      ['the second contact with no name', { emergency_contacts: [CONTACT_1, { name: '  ', relationship: 'Friend', phone: CONTACT_2.phone }] }, { 'emergency_contacts.1.name': 'This is required' }],
      ['a name of 101 characters', { emergency_contacts: [{ ...CONTACT_1, name: 'n'.repeat(101) }] }, { 'emergency_contacts.0.name': 'Use 100 characters or fewer' }],
      ['a relationship of 51 characters', { emergency_contacts: [{ ...CONTACT_1, relationship: 'r'.repeat(51) }] }, { 'emergency_contacts.0.relationship': 'Use 50 characters or fewer' }],
      ['a contact phone that is not a number', { emergency_contacts: [{ ...CONTACT_1, phone: 'call me' }] }, { 'emergency_contacts.0.phone': NUMBERS }],
    ];
    for (const [what, change, problems] of bad) {
      const r = call({ route: 'patch', body: { version: 4, ...change } }, { rows });
      expect.soft([r.status, r.body], `${what}: 400 with the words`).toEqual([400, { problems }]);
      quiet(r, what);
    }
    const two = call({ route: 'patch', body: { version: 4, phone: 'abc', personal_email: 'x@' } }, { rows });
    expect.soft(two.body, 'every problem at once').toEqual({ problems: { phone: NUMBERS, personal_email: 'Check the email address' } });
    const spaces = call({ route: 'patch', body: { version: 4, address: '    ' } }, { rows });
    expect.soft([spaces.status, Object.keys(spaces.body?.problems ?? {})], 'an address of only spaces: 400, a problem under address (words not in the spec: W-372 gap)').toEqual([400, ['address']]);
    quiet(spaces, 'address of spaces');
    expect.soft(call({ route: 'patch', body: { version: 4, address: 'a'.repeat(200) } }, { rows }).status, 'an address of 200 characters is fine').toBe(200);
    expect.soft(call({ route: 'patch', body: { version: 4, emergency_contacts: [{ ...CONTACT_1, name: 'n'.repeat(100), relationship: 'r'.repeat(50) }] } }, { rows }).status, 'a name of 100 and a relationship of 50 are fine').toBe(200);
    // Someone else changed it.
    const stale = call({ route: 'patch', body: { version: 3, phone: '071 555 0101' } }, { rows });
    expect.soft([stale.status, stale.body?.error], 'version 3 when 4 is stored: 409 CHANGED').toEqual([409, 'CHANGED']);
    expect.soft(stale.body?.latest, 'with the latest answer').toEqual(call({ route: 'get' }, { rows }).body);
    quiet(stale, 'a wrong version');
    // A closed record.
    for (const status of ['LEFT', 'WITHDRAWN']) {
      const closed = whole({ ...ME, status }).map((x) => (x['kind']?.S === 'PROFILE' ? { ...x, status: av(status) } : x));
      const g = call({ route: 'get' }, { rows: closed });
      expect.soft([g.status, g.body?.me?.status], `${status}: the GET still reads`).toEqual([200, status]);
      const r = call({ route: 'patch', body: { version: 4, phone: '071 555 0101' } }, { rows: closed });
      expect.soft([r.status, r.body], `${status}: 409 RECORD_CLOSED`).toEqual([409, { error: 'RECORD_CLOSED' }]);
      quiet(r, status);
    }
    // A failed transaction, nothing written. Item 0 is the PROFILE update: its condition failing is the version guard (409 CHANGED
    // with the answer as it stands, D-372.11). Item 1 is a HIST line: any other failure is 500.
    const standing = call({ route: 'get' }, { rows }).body;
    for (const index of [0, 1]) {
      const r = call({ route: 'patch', body: { version: 4, phone: '071 555 0101' } }, { rows, failTransactItem: { index } });
      expect.soft([r.status, r.body], `the transaction cancelled at item ${index}: ${index === 0 ? '409 CHANGED' : '500'}`).toEqual(index === 0 ? [409, { error: 'CHANGED', latest: standing }] : [500, FAILED]);
      expect.soft([histOf(r).length, profileOf(r)?.['version'], profileOf(r)?.['phone']], `cancelled at item ${index}: nothing written`).toEqual([0, 4, '082 555 0147']);
    }
    const thrown = call({ route: 'patch', body: { version: 4, phone: '071 555 0101' } }, { rows, fail: { service: 'dynamodb', ops: ['TransactWriteItems'], message: 'boom SECRET-DETAIL' } });
    expect.soft([thrown.status, thrown.body, thrown.raw.includes('SECRET-DETAIL')], 'the transaction throws: 500 Something went wrong, no detail').toEqual([500, FAILED, false]);
    for (const [what, body] of [['bad JSON', '{"version": 4, '], ['no body', ''], ['null', 'null'], ['a list', '[1]'], ['a text', '"x"']] as const) {
      const r = call({ route: 'patch', body }, { rows });
      expect.soft(r.status, `${what}: 400`).toBe(400);
      expect.soft(r.dynamo.length, `${what}: nothing read`).toBe(0);
    }
  });

  test('AC-8 Your own Show: by_signin, the value read, the audit entry, then Decrypt with KMS_KEY_ARN; NH-370\'s answer shapes from the shared function; no table write, no SHOW item; the bus detail has exactly the D-372.9 keys with own true; not held 404, bus failure 500 and no decrypt, decrypt failure 500; a bad field or body 400 before any read', async ({}, testInfo) => {
    once(testInfo);
    const rows = whole(ME);
    const DETAIL = ['tenant_id', 'person_id', 'employee_id', 'field', 'shown_by_sub', 'shown_at', 'show_id', 'actor', 'own'].sort();
    const expectBody: Record<Field, unknown> = {
      id_number: { field: 'id_number', value: '9407145012088' }, tax_number: { field: 'tax_number', value: '1234567890' },
      bank_account: { field: 'bank_account', bank: 'FNB', branch: '250655', type: 'Cheque', account_number: '62001234417' },
      salary: { field: 'salary', currency: 'ZAR', effective_from: '2025-03-01', amounts: [{ period: 'month', value: '32000.00' }] },
    };
    for (const field of FIELDS) {
      const r = call({ route: 'reveal', body: { field } }, { rows });
      expect(r.status, `${field}: ${asJson(r)}`).toBe(200);
      expect.soft(r.body, `${field}: NH-370's answer shape`).toEqual(expectBody[field]);
      const o = order(r);
      expect.soft(o[0], `${field}: the by_signin Query first`).toBe('Query:by_signin');
      expect.soft(o.filter((x) => x === 'PutEvents').length + o.filter((x) => x === 'Decrypt').length, `${field}: one bus entry and one decrypt`).toBe(2);
      expect.soft(o.indexOf('PutEvents') < o.indexOf('Decrypt'), `${field}: the audit entry before the decrypt (${o.join(', ')})`).toBe(true);
      expect.soft(o.slice(1, o.indexOf('PutEvents')).every((x) => /^(GetItem:|Query$)/.test(x)), `${field}: only reads of P before the bus`).toBe(true);
      expect.soft(o.slice(1, o.indexOf('PutEvents')).some((x) => (field === 'salary' ? x === 'Query' : x === 'GetItem:SECURE')), `${field}: the value read before the bus`).toBe(true);
      expect.soft(r.writes.length, `${field}: no table write of any kind`).toBe(0);
      expect.soft(itemsOf(r, 'SHOW').length, `${field}: no SHOW item`).toBe(0);
      expect.soft(r.kms.map((k) => k.keyId), `${field}: decrypts with KMS_KEY_ARN`).toEqual([KEY_ARN]);
      const e = r.events[0]!;
      expect.soft([e.source, e.detailType, e.bus], `${field}: naleko.people person.field_shown on the bus`).toEqual(['naleko.people', 'person.field_shown', BUS]);
      expect.soft(keys(e.detail), `${field}: exactly the detail keys`).toEqual(DETAIL);
      expect.soft(e.detail, `${field}: detail values`).toMatchObject({ tenant_id: A, person_id: ME.id, employee_id: ME.id, field, shown_by_sub: SUB.me, actor: 'HUMAN', own: true });
      expect.soft(e.detail.shown_at, `${field}: shown_at is the call's time`).toMatch(/^2026-12-12T08:00:00(\.\d+)?Z$/);
      expect.soft(String(e.detail.show_id ?? '').length, `${field}: a show id`).toBeGreaterThan(8);
      for (const v of ['9407145012088', '1234567890', '62001234417', '250655', '32000', '3200000', '2088', '7890', '4417', 'Thandiwe', 'Mokoena', MAIL.me]) expect.soft(JSON.stringify(e.detail).includes(v), `${field}: the bus detail holds no ${v}`).toBe(false);
      expect.soft(r.headers['cache-control'], `${field}: no-store`).toBe('no-store');
    }
    const noEmp = call({ route: 'reveal', body: { field: 'id_number' } }, { rows: [profile({ ...ME, extra: { employee_id: undefined } }), secure(ME, { id_number: { plain: '9407145012088' } })] });
    expect.soft(keys(noEmp.events[0]?.detail), 'no employee id on the PROFILE: the key is absent').toEqual(DETAIL.filter((k) => k !== 'employee_id'));
    // Salary in whole cents, the period rules, the current line.
    const sal = (cents: string, period = 'month') => call({ route: 'reveal', body: { field: 'salary' } }, { rows: [profile(ME), pay(ME, '2026-09-01', { cents, period })] });
    for (const [cents, rands] of [['3200000', '32000.00'], ['5', '0.05'], ['0', '0.00'], ['007', '0.07'], ['999999999999999', '9999999999999.99']] as const) expect.soft(sal(cents).body.amounts?.[0]?.value, `${cents} cents is ${rands}`).toBe(rands);
    for (const badPlain of ['32000.00', '-5', '12a', '', '1234567890123456']) {
      const r = sal(badPlain);
      expect.soft([r.status, r.body], `a stored "${badPlain}": 500`).toEqual([500, FAILED]);
      expect.soft(r.raw, 'no digits in the body').not.toMatch(/\d/);
    }
    const week = sal('3200000', 'week');
    expect.soft([week.body.amounts, logsNamed(week, 'PAY_PERIOD_UNKNOWN').length], 'a week period: answered as week, logged once').toEqual([[{ period: 'week', value: '32000.00' }], 1]);
    expect.soft(call({ route: 'reveal', body: { field: 'salary' } }, { rows: [profile(ME), pay(ME, '2025-01-01', { cents: '100' }), pay(ME, '2026-06-01', { cents: '200' }), pay(ME, '2027-01-01', { cents: '300' })] }).body, 'the current pay line').toMatchObject({ effective_from: '2026-06-01', amounts: [{ value: '2.00' }] });
    expect.soft(call({ route: 'reveal', body: { field: 'bank_account' } }, { rows: [profile(ME), secure(ME, { bank_account: { plain: JSON.stringify({ bank: 'FNB', account_number: '62001234417' }), last4: '4417' } })] }).body, 'empty bank parts are null').toEqual({ field: 'bank_account', bank: 'FNB', branch: null, type: null, account_number: '62001234417' });
    // Not held, failures.
    const noBus = (r: Run, what: string) => expect.soft([r.events.filter((e) => e.service === 'events').length, r.kms.length, r.writes.length], `${what}: no bus entry, no decrypt, no write`).toEqual([0, 0, 0]);
    for (const [what, field, rs] of [['tax number not held', 'tax_number', [profile(ME), secure(ME, { id_number: { plain: '9407145012088' } })]], ['no SECURE item', 'id_number', [profile(ME)]], ['no pay line', 'salary', [profile(ME)]], ['a pay line only in the future', 'salary', [profile(ME), pay(ME, '2027-01-01')]]] as const) {
      const r = call({ route: 'reveal', body: { field } }, { rows: rs as Row[] });
      expect.soft([r.status, r.body], `${what}: 404 Not on the record`).toEqual([404, NOT_HELD]);
      noBus(r, what);
    }
    const partial = call({ route: 'reveal', body: { field: 'id_number' } }, { rows, eventsPartial: { failIndex: 0 } });
    expect.soft([partial.status, partial.body, partial.kms.length], 'the bus refuses the entry: 500, no decrypt').toEqual([500, FAILED, 0]);
    const thrown = call({ route: 'reveal', body: { field: 'id_number' } }, { rows, fail: { service: 'events', message: 'bus timed out' } });
    expect.soft([thrown.status, thrown.body, thrown.kms.length], 'the bus call fails or times out: 500, no decrypt').toEqual([500, FAILED, 0]);
    for (const r of [partial, thrown]) expect.soft(r.raw, 'no value').not.toContain('9407145012088');
    const kmsFail = call({ route: 'reveal', body: { field: 'id_number' } }, { rows, kmsFail: true });
    expect.soft([kmsFail.status, kmsFail.body, kmsFail.writes.length], 'decrypt fails: 500 exactly, nothing written').toEqual([500, FAILED, 0]);
    const otherKey = call({ route: 'reveal', body: { field: 'id_number' } }, { rows: [profile(ME), secure(ME, { id_number: { plain: '9407145012088' } }, OTHER_KEY_ARN)] });
    expect.soft([otherKey.status, otherKey.body], 'a ciphertext of another key: 500').toEqual([500, FAILED]);
    for (const [what, body] of [
      ['an unknown field', { field: 'phone' }], ['ct', { field: 'ct' }], ['bank_hash', { field: 'bank_hash' }], ['no field', {}], ['null', null], ['no body', ''], ['bad JSON', '{"field": '],
      ['an array', { field: ['id_number'] }], ['tenantId as well', { field: 'id_number', tenantId: A }], ['person_id as well', { field: 'id_number', person_id: ME.id }], ['user_sub as well', { field: 'id_number', user_sub: SUB.me }],
    ] as const) {
      const r = call({ route: 'reveal', body }, { rows });
      expect.soft([r.status, r.body], `${what}: 400 Unknown field`).toEqual([400, UNKNOWN]);
      expect.soft(r.dynamo.length + r.kms.length + r.events.length, `${what}: no read`).toBe(0);
    }
    // One shaping function for both reveal routes.
    const code = (dir: string) => readdirSync(dir).filter((f) => /\.m?js$/.test(f)).map((f) => readFileSync(join(dir, f), 'utf8')).join('\n').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
    const mine = code(DIRS.reveal);
    const hrs = code(join(REPO, 'lambda', 'revealPersonField'));
    for (const [who, src] of [['revealMyField', mine], ['revealPersonField', hrs]] as const) {
      expect.soft(src, `${who} imports the shared shaping (lambda/shared/people-reveal.mjs)`).toMatch(/from\s+['"]\.\.\/shared\/people-reveal\.mjs['"]/);
      expect.soft(src, `${who} has no bank split of its own`).not.toMatch(/\bbranch\b/);
    }
    expect.soft(existsSync(join(REPO, 'lambda', 'shared', 'people-reveal.mjs')), 'lambda/shared/people-reveal.mjs exists').toBe(true);
  });

  test('AC-9 Store builder: HIST accepts changed_by_name (text up to 200) and refuses a ciphertext or longer; origin self builds every kind and command exactly as another origin does; a self PROFILE stream record makes person.updated with field names only', async ({}, testInfo) => {
    once(testInfo);
    const items = await import(pathToFileURL(join(REPO, 'lambda', 'shared', 'people-items.mjs')).href);
    const events = await import(pathToFileURL(join(REPO, 'lambda', 'shared', 'people-events.mjs')).href);
    const base = { tenant_id: A, person_id: ME.id, origin: 'self', changed_by: SUB.me, changed_at: '2026-12-12T08:00:00.000Z' };
    expect.soft(items.ORIGINS, 'self is an origin').toContain('self');
    const h = items.buildItem('HIST', { ...base, hist_id: 'h-1', field: 'phone', old: '082 555 0147', new: '071 555 0101', changed_by_name: SAVED_BY });
    expect.soft(h, 'a HIST line with changed_by_name').toEqual({ ...base, pk: `TENANT#${A}#PERSON#${ME.id}`, sk: 'HIST#2026-12-12T08:00:00.000Z#h-1', kind: 'HIST', hist_id: 'h-1', field: 'phone', old: '082 555 0147', new: '071 555 0101', changed_by_name: SAVED_BY });
    expect.soft(items.buildItem('HIST', { ...base, hist_id: 'h-2', field: 'id_number', changed_by_name: SAVED_BY }), 'a hidden field: changed, with the name').toMatchObject({ changed: true, changed_by_name: SAVED_BY });
    expect.soft(items.buildItem('HIST', { ...base, hist_id: 'h-3', field: 'phone', changed_by_name: 'n'.repeat(200) }).changed_by_name.length, '200 characters is fine').toBe(200);
    for (const [what, v] of [['201 characters', 'n'.repeat(201)], ['a ciphertext', { ct: 'YWJj' }], ['a number', 7], ['a list', ['x']]] as const) {
      expect.soft(() => items.buildItem('HIST', { ...base, hist_id: 'h-4', field: 'phone', changed_by_name: v }), `changed_by_name as ${what} is refused`).toThrow(/people-items/);
    }
    expect.soft(() => items.buildItem('HIST', { ...base, hist_id: 'h-5', field: 'phone', old: { ct: 'YWJj', last4: '0147' } }), 'a HIST value is still never a ciphertext').toThrow(/people-items/);
    // origin self: every kind and command exactly as with another origin, origin aside.
    const app = { ...base, origin: 'app' };
    const kinds: [string, Record<string, unknown>][] = [
      ['PROFILE', { first_name: 'Thandiwe', last_name: 'Mokoena', status: 'ACTIVE', start_date: '2025-03-01', phone: '082 555 0147' }],
      ['SECURE', { id_number: { ct: 'YWJj', last4: '2088' } }], ['EMP', { start_date: '2025-03-01', source: 'hr' }], ['JOB', { effective_from: '2025-03-01', seq: 1, job_title: 'X' }],
      ['PAY', { effective_from: '2025-03-01', salary: { ct: 'YWJj' }, currency: 'ZAR', period: 'month' }], ['REQ', { request_id: 'r-1', request_type: 'date_of_birth', created_at: '2026-12-01T08:00:00.000Z', request_status: 'OPEN' }], // child lock nh-372.3: NH-373 D-373.19 (a) refuses a REQ type outside its five
      ['HIST', { hist_id: 'h-1', field: 'phone', old: 'a', new: 'b' }], ['SHOW', { show_id: 's-1', field: 'id_number', shown_by_name: 'N' }], ['OFFER_LINK', { offer_id: 'o-1' }],
    ];
    const noOrigin = (x: any) => JSON.parse(JSON.stringify(x).replace(/"origin":"(self|app)"/g, '"origin":"?"').replace(/"origin":\{"S":"(self|app)"\}/g, '"origin":{"S":"?"}').replace(/":o(rigin)?":\{"S":"(self|app)"\}/g, '":o":{"S":"?"}'));
    for (const [kind, extra] of kinds) {
      expect.soft(noOrigin(items.buildItem(kind, { ...base, ...extra })), `${kind} with origin self`).toEqual(noOrigin(items.buildItem(kind, { ...app, ...extra })));
    }
    const commands: [string, (w: any) => unknown][] = [
      ['profileUpdateCommand', (w) => items.profileUpdateCommand(TABLE, w, { expected_version: 4, set: { phone: '071' }, history: [{ hist_id: 'h-1', field: 'phone', old: '082', new: '071', changed_by_name: SAVED_BY }] })],
      ['newPersonCommand', (w) => items.newPersonCommand(TABLE, w, { profile: { first_name: 'T', last_name: 'M', status: 'NEW', start_date: '2025-03-01' }, employment: { start_date: '2025-03-01', source: 'hr' }, job: { effective_from: '2025-03-01', seq: 1 } })],
      ['statusMoveCommand', (w) => items.statusMoveCommand(TABLE, w, { to: 'ON_NOTICE', expected_version: 4, first_name: 'T', last_name: 'M' })],
      ['showCommand', (w) => items.showCommand(TABLE, w, { show_id: 's-1', field: 'salary', shown_by_name: 'N' })],
    ];
    for (const [name, make] of commands) expect.soft(noOrigin(make(base)), `${name} with origin self`).toEqual(noOrigin(make(app)));
    expect.soft(() => items.buildItem('PROFILE', { ...base, origin: 'employee', first_name: 'T', last_name: 'M', status: 'NEW', start_date: '2025-03-01' }), 'an origin that is not in the list is still refused').toThrow(/people-items/);
    // The stream: a self PROFILE update makes person.updated with names only.
    const oldImg = whole(ME)[0]!;
    const newImg = { ...oldImg, phone: av('071 555 0101'), address: av('22 Long Street'), origin: av('self'), changed_by: av(SUB.me), version: av(5) };
    const ev = events.eventFor({ eventName: 'MODIFY', eventID: 'ev-1', dynamodb: { Keys: { pk: oldImg['pk'], sk: oldImg['sk'] }, OldImage: oldImg, NewImage: newImg } });
    expect.soft(ev?.detailType, 'person.updated').toBe('person.updated');
    expect.soft(ev?.detail, 'field names, origin self, the sub as actor').toMatchObject({ fields: ['address', 'phone'], origin: 'self', actor: SUB.me, tenant_id: A, person_id: ME.id });
    expect.soft(JSON.stringify(ev), 'no value').not.toMatch(/071 555|22 Long|082 555|Bree/);
  });

  const DEV = (...a: string[]) => ['--env', 'dev', ...a];
  test('AC-10 Two-stores check stays quiet: a person whose mobile the employee changed (origin self, with its phone history line) is counted "diverged by design" and --check exits 0; the same change with origin app still fails it', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(180_000);
    const sts = { Account: DEV_ACCOUNT, Arn: `arn:aws:sts::${DEV_ACCOUNT}:assumed-role/deploy/nh372` };
    const stores = oldStores();
    const copied = runScript(DEV('--apply'), { tables: { ...stores, employees: stores['employees']!.filter((r) => r['tenant_id'] !== undefined) }, sts }); // NH-366's set, less its row with no company
    expect(copied.code, `the copy runs (${copied.stdout.slice(-300)})`).toBe(0);
    const core = 'naleko-people-dev-core-people';
    const pick = copied.tables[core]!.find((i) => i['kind']?.S === 'PROFILE' && ['migration', 'app'].includes(i['origin']?.S ?? ''))!;
    expect(pick, 'a copied PROFILE').toBeTruthy();
    const withOrigin = (origin: string) => ({ ...copied.tables, [core]: copied.tables[core]!.map((i) => (i === pick ? { ...i, phone: av('071 555 0101'), origin: av(origin), changed_by: av(SUB.me) } : i)) });
    const clean = runScript(DEV('--check'), { tables: copied.tables, sts });
    expect(clean.code, `--check on the copied stores: 0 (${clean.stdout.slice(-300)})`).toBe(0);
    // child lock nh-372.5 (NH-417): the mobile is left out because the employee's change wrote a phone history line, not because of the origin
    const withHistory = (t: Record<string, any[]>) => ({ ...t, [core]: [...t[core]!, histItem(pick['person_id']!.S!, 'phone', { origin: 'self', changed_by: SUB.me })] });
    const self = runScript(DEV('--check'), { tables: withHistory(withOrigin('self')), sts });
    expect.soft(self.code, `origin self, with the phone history line: --check exits 0 (${self.stdout.slice(-400)})`).toBe(0);
    const count = (out: string, name: string) => Number(new RegExp(`^${name}: (\\d+)$`, 'm').exec(out)?.[1] ?? 0);
    expect.soft(count(self.stdout, 'diverged by design') - count(clean.stdout, 'diverged by design'), 'counted "diverged by design" once more').toBe(1);
    const selfNoLine = runScript(DEV('--check'), { tables: withOrigin('self'), sts });
    expect.soft(selfNoLine.code, 'origin self but no history line: --check exits 1 (the origin alone hides nothing)').toBe(1);
    expect.soft(selfNoLine.stdout, 'naming the phone').toMatch(/mismatch \S+ phone/);
    const app = runScript(DEV('--check'), { tables: withOrigin('app'), sts });
    expect.soft(app.code, 'origin app with a different mobile: --check still fails (it is not loosened)').toBe(1);
    expect.soft(app.stdout, 'naming the phone').toMatch(/mismatch \S+ phone/);
  });

  test('AC-11 Infra and wiring: exactly three new functions and roles with D-372.12\'s lines and no more, three JWT routes on employees_api with one permission each, log groups, no reserved concurrency, no kms.tf or other role change, PATCH in CORS; OpenAPI, requireTenant, both CI checks, the walk rows, the declaration and pins; no-store on every answer', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(300_000);
    const pl = policyLines();
    for (const x of ALL) {
      const fns = functionsNamed(x.fn);
      expect(fns.map((f) => `${f.stack}/${f.block.labels[1]}`), `exactly one function ${x.fn}, label ${x.label}, in infra/`).toEqual([`infra/${x.label}`]);
      const fn = fns[0]!.block;
      const a = attributes(fn.body);
      expect.soft([a.get('runtime'), a.get('handler'), a.get('role')], `${x.fn}: nodejs22.x, index.handler, its own role`).toEqual(['"nodejs22.x"', '"index.handler"', `aws_iam_role.${x.label}.arn`]);
      expect.soft(settingNames(fn), `${x.fn}: its settings`).toEqual(x === REVEAL ? ['CORE_PEOPLE_TABLE', 'EVENT_BUS_NAME', 'KMS_KEY_ARN'] : ['CORE_PEOPLE_TABLE']);
      const body = squashed(fn);
      expect.soft(body, `${x.fn}: CORE_PEOPLE_TABLE is the table's name`).toContain('CORE_PEOPLE_TABLE=aws_dynamodb_table.core_people.name');
      if (x === REVEAL) expect.soft(body, `${x.fn}: the key and the bus by reference`).toMatch(/(?=[\s\S]*KMS_KEY_ARN=module\.kms_pii\.key_arn)(?=[\s\S]*EVENT_BUS_NAME=aws_cloudwatch_event_bus\.naleko_onboarding\.name)/);
      expect.soft(stripComments(fn.body), `${x.fn}: no reserved concurrency`).not.toMatch(/reserved_concurrent_executions/);
      expect.soft(body, `${x.fn}: JSON logs`).toContain('log_format="JSON"');
      expect.soft(body, `${x.fn}: its own log group`).toContain(`log_group="${x.log}"`);
      expect.soft(body, `${x.fn}: placeholder zip, code changes ignored`).toMatch(/ignore_changes=\[filename,source_code_hash\]/);
      expect.soft(logGroupNames().filter((n) => n === x.log).length, `${x.fn}: in lambda_log_groups once`).toBe(1);
      expect.soft(roleLabelByName(x.role), `the role ${x.role} is aws_iam_role.${x.label}`).toBe(x.label);
      const mine = Object.entries(pl).filter(([, v]) => v.role === x.label);
      expect(mine.map(([k]) => k), `${x.fn}: one inline policy on the role`).toEqual([`infra/${x.label}`]);
      expect(isNh372Policy(`infra/${x.label}`, mine[0]![1].pairs), `${x.fn}: exactly D-372.12's lines:\n${(mine[0]![1].pairs ?? []).join('\n')}\nwanted:\n${EXPECTED[x.label]!.join('\n')}`).toBe(true);
      for (const t of ['aws_iam_role_policy_attachment', 'aws_iam_policy_attachment']) expect.soft(blocksOf(t).filter((b) => b.block.raw.includes(x.label) || b.block.raw.includes(x.fn)).length, `${x.fn}: no ${t}`).toBe(0);
      const integ = blocksOf('aws_apigatewayv2_integration').filter((b) => new RegExp(`aws_lambda_function\\.${x.label}\\.`).test(b.block.body));
      expect(integ.map((b) => b.block.labels[1]), `${x.fn}: one integration`).toEqual([x.label]);
      const ia = attributes(integ[0]!.block.body);
      expect.soft([ia.get('api_id'), ia.get('integration_type'), ia.get('integration_uri'), ia.get('payload_format_version')], `${x.fn}: AWS_PROXY 2.0 on employees_api`).toEqual(['aws_apigatewayv2_api.employees_api.id', '"AWS_PROXY"', `aws_lambda_function.${x.label}.invoke_arn`, '"2.0"']);
      const perms = blocksOf('aws_lambda_permission').filter((b) => new RegExp(`aws_lambda_function\\.${x.label}\\.`).test(b.block.body));
      expect(perms.map((b) => b.block.labels[1]), `${x.fn}: one permission`).toEqual([x.label]);
      const pa = attributes(perms[0]!.block.body);
      expect.soft([pa.get('action'), pa.get('principal'), pa.get('source_arn')], `${x.fn}: API Gateway from employees_api only`).toEqual(['"lambda:InvokeFunction"', '"apigateway.amazonaws.com"', '"${aws_apigatewayv2_api.employees_api.execution_arn}/*/*"']);
    }
    const routes = meDetailsRoutes();
    expect(routes.map((r) => attributes(r.block.body).get('route_key')).sort(), 'exactly the three route keys').toEqual(['"GET/v1/me/details"', '"PATCH/v1/me/details"', '"POST/v1/me/details/reveal"']); // attribute text has no whitespace
    for (const r of routes) {
      const ra = attributes(r.block.body);
      const x = ALL.find((y) => `"${y.route.replace(/\s+/g, "")}"` === ra.get("route_key"))!;
      expect.soft([r.stack, ra.get('api_id'), ra.get('authorization_type'), ra.get('authorizer_id')], `${ra.get('route_key')}: employees_api, JWT, its Cognito authorizer`).toEqual(['infra', 'aws_apigatewayv2_api.employees_api.id', '"JWT"', 'aws_apigatewayv2_authorizer.employees_api_cognito.id']);
      expect.soft(ra.get('target'), `${ra.get('route_key')}: to its own integration`).toBe(`"integrations/\${aws_apigatewayv2_integration.${x.label}.id}"`);
    }
    expect.soft(Object.entries(pl).filter(([k, v]) => !(k.replace('infra/', '') in EXPECTED) && /get_my_details|update_my_details|reveal_my_field|getMyDetails|updateMyDetails|revealMyField/.test(JSON.stringify(v))).map(([k]) => k), 'no other role names the new roles or functions').toEqual([]);
    expect.soft(stripComments(read('infra/kms.tf')), 'kms.tf does not name the new roles').not.toMatch(/my_details|my_field|MyDetails|MyField/);
    const api = blocksOf('aws_apigatewayv2_api').find((b) => b.block.labels[1] === 'employees_api')!;
    const methods = /allow_methods\s*=\s*\[([^\]]*)\]/.exec(stripComments(api.block.body))?.[1] ?? '';
    expect.soft(methods, 'PATCH stays in employees_api\'s CORS methods').toMatch(/"PATCH"/);
    // OpenAPI.
    const doc = yamlLoad(read('api/openapi.yaml')) as any;
    const ops: [string, any][] = [['GET /v1/me/details', doc.paths?.['/v1/me/details']?.get], ['PATCH /v1/me/details', doc.paths?.['/v1/me/details']?.patch], ['POST /v1/me/details/reveal', doc.paths?.['/v1/me/details/reveal']?.post]];
    for (const [name, op] of ops) {
      expect(op, `${name} is in api/openapi.yaml`).toBeTruthy();
      expect.soft([op.security, op['x-tenant'], op['x-roles']], `${name}: security, x-tenant, x-roles`).toEqual([[{ CognitoJWT: [] }], 'token', ['employee']]);
      expect.soft((op.parameters ?? []).filter((p: any) => p.in === 'path' || p.in === 'query'), `${name}: no id in the path or the query`).toEqual([]);
    }
    const schemas = doc.components?.schemas ?? {};
    const resolve = (s: any): any => (s?.$ref ? schemas[String(s.$ref).split('/').pop()!] : s);
    expect.soft(keys(resolve(ops[0]![1]?.responses?.['200']?.content?.['application/json']?.schema)?.properties), 'the GET answer\'s five keys').toEqual(TOP_KEYS);
    expect.soft(JSON.stringify(ops[1]![1]?.requestBody ?? {}), 'the PATCH body names version and the four fields').toMatch(/(?=[\s\S]*version)(?=[\s\S]*phone)(?=[\s\S]*personal_email)(?=[\s\S]*address)(?=[\s\S]*emergency_contacts)/);
    expect.soft(JSON.stringify(ops[2]![1]?.requestBody ?? {}), 'the reveal body names the four fields').toMatch(/(?=[\s\S]*id_number)(?=[\s\S]*tax_number)(?=[\s\S]*bank_account)(?=[\s\S]*salary)/);
    // The handlers' folders.
    for (const [what, dir] of Object.entries(DIRS)) {
      expect(existsSync(join(dir, 'index.mjs')), `${dir} holds index.mjs`).toBe(true);
      const src = readdirSync(dir).filter((f) => /\.(m?js|cjs)$/.test(f)).map((f) => readFileSync(join(dir, f), 'utf8')).join('\n').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
      expect.soft(src, `${what}: calls requireTenant(`).toMatch(/\brequireTenant\s*\(/);
      const imports = [...src.matchAll(/\bfrom\s+['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1] ?? m[2]!);
      expect.soft(imports.filter((i) => !/^@aws-sdk\/(client-dynamodb|util-dynamodb|lib-dynamodb|client-kms|client-eventbridge)$/.test(i) && !/^\.\.\/shared\/[\w-]+\.mjs$/.test(i) && !/^node:/.test(i)), `${what}: only the SDK, node: and ../shared`).toEqual([]);
      expect.soft(src, `${what}: no AI, no email`).not.toMatch(/bedrock|anthropic|textract|postmark|client-ses/i);
      expect.soft(readdirSync(dir).filter((f) => f === 'package.json' || f === 'node_modules'), `${what}: no package of its own`).toEqual([]);
    }
    // The walk rows, exactly as D-372.13 writes them.
    const rowsJson = JSON.parse(read('scripts/tenancy/ten-04-rows.json'));
    expect.soft(rowsJson['GET /v1/me/details'], 'the walk row for GET').toEqual({ kind: 'list' });
    expect.soft(rowsJson['PATCH /v1/me/details'], 'the walk row for PATCH').toEqual({ kind: 'create', body: { tenantId: '$A', version: 1, address: 'walk' }, read: { op: 'GET /v1/me/details' } });
    expect.soft(rowsJson['POST /v1/me/details/reveal'], 'the walk row for reveal').toEqual({ kind: 'create', body: { field: 'id_number', tenantId: '$A' } });
    // The declaration, both CI checks and pins.
    const allow = JSON.parse(read('pepla-web/e2e/acceptance/allow/nh-372.json'));
    expect.soft(allow.card, 'allow/nh-372.json is this card\'s declaration').toBe('nh-372');
    expect.soft((allow.files ?? []).map((f: any) => f.path).filter((f: string) => f !== 'lambda/shared/people-items.mjs'), 'it declares no watched file but the store builder').toEqual([]);
    const declared = new Set((allow.iam ?? []).map((l: any) => l.role));
    for (const x of ALL) expect.soft(declared.has(`infra/aws_iam_role_policy.${x.label}`), `it declares ${x.label}'s lines`).toBe(true);
    const routesCheck = spawnSync(process.execPath, [join(REPO, 'scripts', 'ci', 'routes-match-openapi.mjs')], { cwd: REPO, encoding: 'utf8', timeout: 120_000 });
    expect.soft(routesCheck.status, `routes-match-openapi passes (${(routesCheck.stdout + routesCheck.stderr).slice(-600)})`).toBe(0);
    const perm = spawnSync('python3', [join(REPO, 'scripts', 'ci', 'check-permissions.py')], { cwd: REPO, encoding: 'utf8', timeout: 150_000 });
    const out = `${perm.stdout}${perm.stderr}`;
    expect.soft(perm.status, `check-permissions.py exits 0 (${out.slice(-400)})`).toBe(0);
    expect.soft(out.split('\n').filter((l) => /^(MISSING|key missing)/i.test(l) && /getMyDetails|updateMyDetails|revealMyField/.test(l)), 'no missing right for the new functions').toEqual([]);
    expect.soft(out, 'it read the functions').toMatch(/functions read: \d+/);
    // The pins check, with time for a busy shard (child lock nh-413: it deepens a one-commit checkout and adds its limit to this test's).
    const pins = runPinsCheck(REPO);
    expect.soft(pins.status, pinsMessage(pins)).toBe(0);
    // no-store on every answer.
    const rows = whole(ME);
    const answers: [string, Run][] = [
      ['get 200', call({ route: 'get' }, { rows })], ['get 403', call({ route: 'get', who: 'hrA' }, { rows })], ['get 403 no company', call({ route: 'get', who: 'noTenant' }, { rows })], ['get 404', call({ route: 'get', who: 'other' }, { rows })],
      ['get 500', call({ route: 'get' }, { rows, fail: { service: 'dynamodb', ops: ['Query'], message: 'x' } })],
      ['patch 200', call({ route: 'patch' }, { rows })], ['patch 400', call({ route: 'patch', body: { version: 4, first_name: 'X' } }, { rows })], ['patch 409', call({ route: 'patch', body: { version: 1, phone: '071 555 0101' } }, { rows })],
      ['patch 403', call({ route: 'patch', who: 'hrA' }, { rows })], ['patch 500', call({ route: 'patch' }, { rows, fail: { service: 'dynamodb', ops: ['TransactWriteItems'], message: 'x' } })],
      ['reveal 200', call({ route: 'reveal' }, { rows })], ['reveal 400', call({ route: 'reveal', body: { field: 'x' } }, { rows })], ['reveal 404', call({ route: 'reveal', body: { field: 'tax_number' } }, { rows: [profile(ME)] })],
      ['reveal 403', call({ route: 'reveal', who: 'agentA' }, { rows })], ['reveal 500', call({ route: 'reveal' }, { rows, kmsFail: true })],
    ];
    for (const [what, r] of answers) expect.soft([r.status > 0, r.headers['cache-control']], `${what}: Cache-Control: no-store`).toEqual([true, 'no-store']);
    const failing = answers.find(([w]) => w === 'get 500')![1];
    expect.soft([failing.status, failing.body], 'a failing read: 500 Something went wrong').toEqual([500, FAILED]);
  });
});

// ---------------------------------------------------------------- AC-12 On pepla-dev (judged after merge)

test('AC-12 @pepla-dev Yourself on the real API: E2E_EMP reads their own record with no full number; changes the mobile and puts it back, and the audit log gains person.updated naming phone with no value; Show of the ID number (the seed gives E2E_EMP none) is 404 with no audit entry; no by_signin row for that sub in company B; company A\'s HR gets 403 on all three routes', async ({ page, signIn, hr, employee }, testInfo) => {
  test.skip(!ON_DEV, 'Runs on pepla-dev only: AC-1 to AC-11 hold the rest before merge.');
  test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once, at one width.');
  test.setTimeout(8 * 60_000);
  const envText = readFileSync(join(__dirname, '..', '..', 'src', 'environments', 'environment.ts'), 'utf8');
  const api = /employeesApiUrl\s*:\s*['"]([^'"]+)['"]/.exec(envText)?.[1]?.replace(/\/+$/, '');
  expect(api, 'environment.ts names employeesApiUrl').toBeTruthy();
  const tokenOf = async (login: { email: string; password: string }): Promise<string> => {
    let token = '';
    const listen = async (r: import('@playwright/test').Response) => {
      if (!/cognito-idp\.[a-z0-9-]+\.amazonaws\.com/.test(r.url()) || r.request().method() !== 'POST') return;
      try { const b = (await r.json()) as { AuthenticationResult?: { IdToken?: string } }; if (b.AuthenticationResult?.IdToken) token = b.AuthenticationResult.IdToken; } catch { /* not JSON */ }
    };
    page.on('response', listen);
    await forgetSignIn(page);
    await signIn.open();
    await signIn.signInAs(login);
    await expect.poll(() => token, { message: `Cognito hands ${login.email.split('@')[0]} an ID token`, timeout: 30_000 }).not.toBe('');
    page.off('response', listen);
    return token;
  };
  const h = (t: string) => ({ Authorization: `Bearer ${t}` });
  const send = async (method: 'GET' | 'PATCH' | 'POST', path: string, t: string, data?: unknown) => {
    const r = await page.request.fetch(`${api}${path}`, { method, headers: { ...h(t), ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) }, ...(data === undefined ? {} : { data }) });
    const text = await r.text().catch(() => '');
    let body: any = null; try { body = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status(), body, text };
  };
  const began = new Date().toISOString();
  const e = await tokenOf(employee);
  const sub = JSON.parse(Buffer.from(e.split('.')[1]!, 'base64url').toString('utf8')).sub as string;
  const tenant = JSON.parse(Buffer.from(e.split('.')[1]!, 'base64url').toString('utf8')).tenant_id as string;
  const mine = await send('GET', '/v1/me/details', e);
  expect(mine.status, `the employee reads their own record (${mine.text.slice(0, 200)})`).toBe(200);
  expect.soft(mine.body.me.signin_email?.toLowerCase(), 'it is theirs: the sign-in email').toBe(employee.email.toLowerCase());
  // Child lock nh-372.2: the seed gives E2E_EMP the mobile 0800000000 (ten digits), which the answer must show. Only that value, and
  // only as me.phone, is set aside; the rest of the answer is still searched (support/nh-372/full-number.ts).
  expect.soft(answerWithoutSeededMobile(mine.body), 'no full ID or account number anywhere').not.toMatch(FULL_NUMBER);
  expect.soft(badLast4(mine.body), 'each hidden number shows at most its last four digits').toEqual([]);
  // The seed (scripts/ci/seed-dev.py employee_item) gives E2E_EMP the mobile 0800000000 and no home address, and this route
  // cannot clear a value. So the test changes the one contact value it can put back: the mobile (see the kit, AC-12 note).
  const was = mine.body.me.phone as string | null;
  expect(was, 'E2E_EMP holds the seeded mobile to put back').toBe('0800000000');
  const line = `081 ${String(Date.now()).slice(-7, -4)} ${String(Date.now()).slice(-4)}`;
  const changed = await send('PATCH', '/v1/me/details', e, { version: mine.body.me.version, phone: line });
  expect(changed.status, `the mobile is saved (${changed.text.slice(0, 200)})`).toBe(200);
  expect.soft((await send('GET', '/v1/me/details', e)).body.me.phone, 'GET shows it').toBe(line);
  const back = await send('PATCH', '/v1/me/details', e, { version: changed.body.me.version, phone: was });
  expect.soft(back.status, 'and it is put back').toBe(200);
  const aws = (...args: string[]) => {
    const r = spawnSync('aws', [...args, '--output', 'json'], { encoding: 'utf8', timeout: 120_000, env: process.env, maxBuffer: 64 * 1024 * 1024 });
    return { ok: r.status === 0, out: r.stdout ? (() => { try { return JSON.parse(r.stdout); } catch { return r.stdout; } })() : null, err: String(r.stderr ?? '').slice(-400) };
  };
  // The audit log keeps the detail type in its own attribute (as nh-370.spec.ts AC-12 found on dev, PR 782).
  const audit = async (type: string, contains: string, keep: (x: any) => boolean = () => true) => {
    let items: any[] = [];
    for (let i = 0; i < 12 && !items.length; i++) {
      const r = aws('dynamodb', 'scan', '--table-name', 'onboarding-events', '--filter-expression', '#s = :src AND #t = :t AND contains(#d, :c)', '--expression-attribute-names', JSON.stringify({ '#s': 'source', '#t': 'detailType', '#d': 'detail' }), '--expression-attribute-values', JSON.stringify({ ':src': { S: 'naleko.people' }, ':t': { S: type }, ':c': { S: contains } }));
      items = ((r.out?.Items ?? []) as any[]).filter(keep);
      if (!items.length) await new Promise((res) => setTimeout(res, 10_000));
    }
    return items;
  };
  // Only entries made by this run count: AC-12 says the audit log gains one (the audit item's sort key is timestamp, auditLogConsumer).
  const updated = await audit('person.updated', sub, (x) => String(x?.detail?.S ?? '').includes('phone') && String(x?.timestamp?.S ?? '') >= began);
  expect.soft(updated.length, 'the audit log gains person.updated naming phone for this person, from this run').toBeGreaterThan(0);
  expect.soft(updated.map((x) => String(x?.detail?.S ?? '')).join('\n').includes(line), 'with no value').toBe(false);
  // The seed (scripts/ci/seed-dev.py reset_persona) gives E2E_EMP no ID number, and the copy fills none: Show is 404, nothing logged.
  const shown = await send('POST', '/v1/me/details/reveal', e, { field: 'id_number' });
  expect.soft([shown.status, shown.body], 'Show of an ID number the record does not hold: 404 Not on the record').toEqual([404, { error: 'Not on the record' }]);
  // ... and nothing is logged for it (D-372.9 step 2): no person.field_shown for this person since the test began.
  await new Promise((res) => setTimeout(res, 15_000));
  const shownLog = aws('dynamodb', 'scan', '--table-name', 'onboarding-events', '--filter-expression', '#s = :src AND #t = :t AND contains(#d, :c)', '--expression-attribute-names', JSON.stringify({ '#s': 'source', '#t': 'detailType', '#d': 'detail' }), '--expression-attribute-values', JSON.stringify({ ':src': { S: 'naleko.people' }, ':t': { S: 'person.field_shown' }, ':c': { S: sub } }));
  expect.soft(shownLog.ok, `the audit log can be read (${shownLog.err})`).toBe(true);
  const shownAt = (x: any): string => { try { return String(JSON.parse(String(x?.detail?.S ?? '{}'))?.shown_at ?? ''); } catch { return ''; } };
  expect.soft(((shownLog.out?.Items ?? []) as any[]).filter((x) => shownAt(x) >= began).length, 'no person.field_shown for this person from the 404').toBe(0);
  // Company B (NH-368 AC-12(c)): every other company's (sub, company) finds nothing on by_signin.
  const others = ((aws('dynamodb', 'scan', '--table-name', 'naleko-people-dev-tenants', '--filter-expression', 'sk = :p', '--expression-attribute-values', JSON.stringify({ ':p': { S: 'PROFILE' } })).out?.Items ?? []) as any[]).map((i) => i?.tenant_id?.S as string | undefined).filter((t): t is string => !!t && t !== tenant);
  expect.soft(others.length, 'dev holds at least one other company').toBeGreaterThan(0);
  for (const b of others) {
    const q = aws('dynamodb', 'query', '--table-name', 'naleko-people-dev-core-people', '--index-name', 'by_signin', '--key-condition-expression', 'user_sub = :s AND tenant_id = :t', '--expression-attribute-values', JSON.stringify({ ':s': { S: sub }, ':t': { S: b } }));
    expect.soft(q.ok ? (q.out?.Items ?? []).length : -1, `no by_signin row for this sub in company ${b.slice(0, 8)}`).toBe(0);
  }
  const a = await tokenOf(hr);
  for (const [m, p, d] of [['GET', '/v1/me/details', undefined], ['PATCH', '/v1/me/details', { version: 1, address: 'x' }], ['POST', '/v1/me/details/reveal', { field: 'id_number' }]] as const) {
    const r = await send(m, p, a, d);
    expect.soft([r.status, r.body], `company A's HR on ${m} ${p}: 403 Forbidden`).toEqual([403, { error: 'Forbidden' }]);
  }
});
