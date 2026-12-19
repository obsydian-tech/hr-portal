import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { load as yamlLoad } from 'js-yaml';
import { attributes, stripComments } from './support/infra-harness';
import { ON_DEV, expect, test } from './support/fixtures';
import { forgetSignIn } from './support/sign-in-again';
import { Store, unmarshall } from './support/nh-365/store';
import {
  A, B, BANK, BUS, EMPLOYMENT_KEYS, FAILED, FIELDS, GET_DIR, GET_KEYS, GET_REFUSED, HIDDEN_KEYS, JOB_KEYS, KEY_ARN, MAIL, NOT_HR, OTHER_KEY_ARN, PERSON_KEYS, REPO,
  REVEAL_DIR, REVEAL_REFUSED, SUB, TABLE, av, call, ct, emp, hist, itemsOf, job, logsNamed, order, pay, pid, profile, req, secure, show, whole, type Field, type Row, type Run,
} from './support/nh-370/world';
import {
  BOTH, EXPECTED, GET, REVEAL, blocksOf, functionsNamed, isNh370Policy, logGroupNames, peopleIdRoutes, read, roleLabelByName, settingNames, squashed,
} from './support/nh-370/terraform';
import { policyLines } from './support/rec-04/iam';
import { NH372_SHOWN, asBeforeNh372, nh370Forbidden, nh372Answer } from './support/nh-372/hr-record'; // child lock nh-370.6 (NH-372 step C)
import { NH373_PEOPLE_ROUTE_KEYS } from './support/nh-373/terraform'; // child lock nh-370.7
import { isNh376RouteKey } from './support/nh-376-older/grants'; // child lock nh-376.1
import { pinsMessage, runPinsCheck } from './support/nh-413/pins-check'; // child lock nh-413 (NH-413): the pins check's time limit

/**
 * NH-370 (ER-06) step A, the server of HR's record page: GET /v1/people/{id} (personGet) and POST /v1/people/{id}/reveal (revealPersonField)
 * (spec onboarding-cards/specs/NH-370.md, red; card notes cards/nh-370.md). One test per criterion. AC-1 to AC-11 run the real handlers in
 * a fresh Node process against support/nh-370/fake-aws (a core-people table that answers a Query in sort key order and by page, a projection
 * that follows dotted paths, KMS that records the KeyId and refuses another key's ciphertext, a bus that can refuse an entry, a set clock),
 * or read Terraform, OpenAPI and files. They run once, at 1280, with no browser. AC-12 is the one dev test (@pepla-dev). The page is
 * step B (nh-370-page.spec.ts). Nothing here calls Bedrock or any paid AI.
 */
const once = (t: import('@playwright/test').TestInfo) => test.skip(t.project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at one width, before merge: it runs a handler or reads files.');
const asJson = (r: Run) => `${r.status} ${r.raw.slice(0, 300)} ${r.error ? JSON.stringify(r.error).slice(0, 600) : ''}`;
const P1 = { id: pid(1) };
const keys = (o: unknown) => Object.keys((o ?? {}) as object).sort();
/** Every string any recorded DynamoDB call used as a key or key condition value. */
const keyStrings = (r: Run): string[] => r.dynamo.flatMap((c) => {
  const out: string[] = [];
  const walk = (x: any) => {
    if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) { if (typeof v === 'string' && /^TENANT#/.test(v)) out.push(v); else if (v && typeof v === 'object') walk(v); else void k; }
  };
  walk(c.input);
  return out;
});
const RESOLVED = (q: any): string[] => String(q.input.ProjectionExpression ?? '').split(',').map((p) => p.trim()).filter(Boolean)
  .map((p) => p.split('.').map((seg) => (seg.startsWith('#') ? q.input.ExpressionAttributeNames?.[seg] ?? seg : seg)).join('.'));
/** The ciphertexts and other values a record page must never hand out, planted in `whole()` and the extra items below. */
const PLANTED = [ct('9407145012088'), ct(BANK), ct('3200000'), '9407145012088', '62001234417', '250655', 'NEW-REQUEST-VALUE-0001', 'OLD-VALUE-X', 'NEW-VALUE-Y', 'hash-of-the-account-0001', '12 Long Street', 'Sipho Mokoena', 'sub-user-of-the-person', '0193b3c0-mgr0-7000-8000-000000000001', 'sub-someone', '32000.00', 'doc-proof-1'];

// ---------------------------------------------------------------- AC-1 to AC-9: the handlers and the builder, once

test.describe('NH-370 server (runs the handlers once, at 1280)', () => {
  test('AC-1 HR only: an hr_staff ID token gets 200 on both routes; an access token, an employee, a manager, an Admin without HR, a guest, no groups and the Agent API get 403 with the exact words and no DynamoDB, KMS or bus call; no company gets 403 and no call', async ({}, testInfo) => {
    once(testInfo);
    const rows = whole(P1);
    for (const route of ['get', 'reveal'] as const) {
      const refused = route === 'get' ? GET_REFUSED : REVEAL_REFUSED;
      const ok = call({ route, who: 'hrA' }, { rows });
      expect(ok.status, `HR on ${route}: ${asJson(ok)}`).toBe(200);
      for (const who of NOT_HR) {
        const r = call({ route, who }, { rows });
        expect.soft(r.status, `${who} on ${route}: 403 (${asJson(r)})`).toBe(403);
        expect.soft(r.body, `${who} on ${route}: exactly the record words`).toEqual(refused);
        expect.soft([r.dynamo.length, r.kms.length, r.events.length], `${who} on ${route}: no DynamoDB, KMS or bus call`).toEqual([0, 0, 0]);
        expect.soft(r.raw, `${who} on ${route}: no value`).not.toContain('Thandiwe');
      }
      const none = call({ route, who: 'noTenant' }, { rows });
      expect.soft(none.status, `HR with no company on ${route}: 403 (${asJson(none)})`).toBe(403);
      expect.soft([none.dynamo.length, none.kms.length, none.events.length], `HR with no company on ${route}: no call`).toEqual([0, 0, 0]);
    }
  });

  test('AC-2 Company walk: A reads only A, B only B (even for one id in both); B on an A-only id gets the same 404 as a made-up id and nothing is written, sent or decrypted; every key starts with the token\'s company; a company in the query, a header or the body changes nothing; another company\'s item in the partition is dropped and counted', async ({}, testInfo) => {
    once(testInfo);
    const twinB = [profile({ id: P1.id, tenant: B, first: 'Bella', last: 'Twin' }), secure({ id: P1.id, tenant: B }, { id_number: { plain: '8001015009087' } })];
    const aOnly = { id: pid(2) };
    const rows: Row[] = [...whole(P1), ...twinB, ...whole(aOnly), ...whole({ id: pid(3), tenant: B })];
    const a = call({ route: 'get', who: 'hrA', id: P1.id }, { rows });
    const b = call({ route: 'get', who: 'hrB', id: P1.id }, { rows });
    expect(a.status, asJson(a)).toBe(200);
    expect(b.status, asJson(b)).toBe(200);
    expect.soft([a.body.person.first_name, a.raw.includes('Bella'), a.raw.includes('8001015009087')], 'A reads A\'s Thandiwe, nothing of B\'s twin').toEqual(['Thandiwe', false, false]);
    expect.soft([b.body.person.first_name, b.raw.includes('Thandiwe'), b.body.hidden.id_number.last4], 'B reads B\'s Bella, nothing of A').toEqual(['Bella', false, '9087']);
    const made = call({ route: 'get', who: 'hrB', id: pid(99) }, { rows });
    const cross = call({ route: 'get', who: 'hrB', id: aOnly.id }, { rows });
    expect.soft([cross.status, cross.body], 'B asking for an A-only id: 404 Not found').toEqual([404, { error: 'Not found' }]);
    expect.soft([made.status, made.body, cross.raw], 'the same answer, byte for byte, as an id that does not exist').toEqual([404, { error: 'Not found' }, made.raw]);
    for (const [r, co] of [[a, A], [b, B], [cross, B]] as const) {
      expect.soft(keyStrings(r).length, 'the read named a key').toBeGreaterThan(0);
      expect.soft(keyStrings(r).filter((k) => !k.startsWith(`TENANT#${co}#`)), `every key starts TENANT#${co}#`).toEqual([]);
    }
    for (const field of FIELDS) {
      const x = call({ route: 'reveal', who: 'hrB', id: aOnly.id, body: { field } }, { rows });
      expect.soft([x.status, x.body], `B shows ${field} of an A-only person: 404 Not found`).toEqual([404, { error: 'Not found' }]);
      expect.soft(x.raw, 'and the same words as a made-up id').toBe(call({ route: 'reveal', who: 'hrB', id: pid(99), body: { field } }, { rows }).raw);
      expect.soft(order(x).filter((o) => !/^GetItem/.test(o)), `${field}: no write, no bus entry, no decrypt`).toEqual([]);
      expect.soft(itemsOf(x, 'SHOW').length, `${field}: no SHOW item`).toBe(0);
      expect.soft(keyStrings(x).filter((k) => !k.startsWith(`TENANT#${B}#`)), `${field}: every key starts with B's company`).toEqual([]);
    }
    // The company never comes from the request.
    const tricks = [
      call({ route: 'get', who: 'hrA', id: P1.id, query: { tenant_id: B, tenantId: B, company: B } }, { rows }),
      call({ route: 'get', who: 'hrA', id: P1.id, headers: { 'x-tenant-id': B, tenant_id: B, 'x-company': B } }, { rows }),
      call({ route: 'reveal', who: 'hrA', id: P1.id, query: { tenant_id: B }, headers: { 'x-tenant-id': B }, body: { field: 'id_number', tenant_id: B, tenantId: B } }, { rows }),
    ];
    for (const t of tricks) {
      expect.soft(t.status, asJson(t)).toBe(200);
      expect.soft(keyStrings(t).filter((k) => !k.startsWith(`TENANT#${A}#`)), 'still only A\'s keys').toEqual([]);
      expect.soft(t.raw.includes('Bella') || t.raw.includes('8001015009087'), 'still nothing of B').toBe(false);
    }
    // Defence in depth: a stand-in item of another company inside A's partition.
    const planted = { ...show(P1, '2026-12-05T09:00:00.000Z', 'show-planted', 'salary', 'Planted Person'), tenant_id: av(B) };
    const dropped = call({ route: 'get', who: 'hrA', id: P1.id }, { rows: [...whole(P1), planted] });
    expect.soft([dropped.status, dropped.body.shows, dropped.raw.includes('Planted Person')], 'the planted item is not shown').toEqual([200, [], false]);
    const lines = logsNamed(dropped, 'PERSON_ITEM_DROPPED');
    expect.soft(lines.length, 'one PERSON_ITEM_DROPPED line').toBe(1);
    expect.soft(JSON.stringify(lines), 'a count only: no name, key or value').not.toMatch(/Planted|show-planted|TENANT#|salary/);
    expect.soft(JSON.stringify(lines), 'with the count 1').toMatch(/\b1\b/);
    const otherProfile = call({ route: 'get', who: 'hrA', id: P1.id }, { rows: [{ ...profile(P1), tenant_id: av(B) }] });
    expect.soft([otherProfile.status, otherProfile.body], 'a PROFILE of another company inside A\'s partition: 404').toEqual([404, { error: 'Not found' }]);
    const revealPlanted = call({ route: 'reveal', who: 'hrA', id: P1.id }, { rows: [{ ...profile(P1), tenant_id: av(B) }, secure(P1, { id_number: { plain: '9407145012088' } })] });
    expect.soft([revealPlanted.status, itemsOf(revealPlanted, 'SHOW').length, revealPlanted.kms.length, revealPlanted.events.length], 'a PROFILE of another company: 404, no SHOW, no decrypt, no bus').toEqual([404, 0, 0, 0]);
    const revealSecureB = call({ route: 'reveal', who: 'hrA', id: P1.id }, { rows: [profile(P1), { ...secure(P1, { id_number: { plain: '9407145012088' } }), tenant_id: av(B) }] });
    expect.soft([revealSecureB.status, revealSecureB.kms.length], 'a SECURE item of another company is not opened').toEqual([404, 0]);
  });

  test('AC-3 GET answer: exactly the D-370.6 keys at every level; employment, jobs (when, effective_to) and the SAST midnight edge; hidden.salary from the current pay line only; only OPEN requests; the newest 10 changes and 20 shows, newest first', async ({}, testInfo) => {
    once(testInfo);
    const id = P1.id;
    const rows: Row[] = [
      profile({ id, preferred: 'Thandi' }), secure(P1, { id_number: { plain: '9407145012088' }, tax_number: { plain: '1234567890', last4: '7890' }, bank_account: { plain: BANK, last4: '4417' } }),
      emp(P1, '2020-01-06', { end: '2024-12-31', source: 'upload' }), emp(P1, '2025-03-01', { source: 'offer:offer-0001' }),
      job(P1, '2025-03-01', { title: 'Junior', reason: 'Hire' }), job(P1, '2026-09-01', { title: 'Consultant', reason: 'Promotion' }), job(P1, '2027-02-01', { title: 'Senior', reason: 'Pay change' }),
      pay(P1, '2026-09-01', { currency: 'ZAR' }),
      req(P1, '2026-12-01T10:00:00.000Z', 'r-old'), req(P1, '2026-12-03T10:00:00.000Z', 'r-new'), req(P1, '2026-12-02T10:00:00.000Z', 'r-done', { status: 'APPROVED' }),
      ...Array.from({ length: 12 }, (_x, i) => hist(P1, `2026-11-${String(10 + i).padStart(2, '0')}T08:00:00.000Z`, `h${i}`, i % 3 === 0 ? 'phone' : i % 3 === 1 ? 'job_title' : 'salary')),
      ...Array.from({ length: 25 }, (_x, i) => show(P1, `2026-10-${String(1 + i).padStart(2, '0')}T08:00:00.000Z`, `s${i}`, FIELDS[i % 4]!, `Person ${i}`)),
    ];
    const r = call({ route: 'get' }, { rows, now: '2026-12-12T08:00:00.000Z' });
    expect(r.status, asJson(r)).toBe(200);
    const b = asBeforeNh372(r.body); // child lock nh-370.6: D-372.19's person.address, emergency_contacts and recent_changes[].by set aside only as the whole set; nh-372-hr.spec.ts AC-23 judges them
    expect.soft(keys(b), 'the eight top-level keys').toEqual([...GET_KEYS, 'employments'].sort()); // child lock nh-376.1: D-376.17 adds employments (a count); nh-376.spec.ts AC-A13 judges its value
    expect.soft(keys(b.person), 'person: the 18 keys').toEqual(PERSON_KEYS);
    expect.soft(b.person, 'person: values, a missing value null').toMatchObject({ person_id: id, employee_id: id, first_name: 'Thandiwe', preferred_name: 'Thandi', status: 'ACTIVE', start_date: '2025-03-01', manager_name: 'Pieter van Wyk', work_email: 'thandi.mokoena@sunbirdbakery.example', date_of_birth: '1994-07-14', version: 4 });
    expect.soft(keys(b.employment), 'employment: three keys').toEqual([...EMPLOYMENT_KEYS, 'leave_reason'].sort()); // child lock nh-376.1: D-376.17 adds leave_reason (the code)
    expect.soft(b.employment, 'the open employment, its source from "offer:..."').toEqual({ start_date: '2025-03-01', end_date: null, source: 'offer', leave_reason: null });
    expect.soft(b.jobs.map((j: any) => [j.effective_from, j.when, j.effective_to]), 'jobs newest first with when; a past line with no end gets the day before the next start').toEqual([
      ['2027-02-01', 'upcoming', null], ['2026-09-01', 'current', null], ['2025-03-01', 'past', '2026-08-31'],
    ]);
    for (const j of b.jobs) expect.soft(keys(j), 'a job line: nine keys').toEqual(JOB_KEYS);
    expect.soft(b.jobs[1], 'the current line in full').toMatchObject({ job_title: 'Consultant', department: 'Sales', manager_name: 'Pieter van Wyk', location: 'Cape Town', work_type: 'Full time', reason: 'Promotion' });
    expect.soft(keys(b.hidden), 'hidden: four fields').toEqual(HIDDEN_KEYS);
    expect.soft(b.hidden, 'hidden values: held and last-4, salary held and currency').toEqual({
      id_number: { held: true, last4: '2088' }, tax_number: { held: true, last4: '7890' }, bank_account: { held: true, last4: '4417' }, salary: { held: true, currency: 'ZAR' },
    });
    expect.soft(b.open_requests, 'only OPEN requests, newest first, no value').toEqual([
      { request_id: 'r-new', request_type: 'bank_account', created_at: '2026-12-03T10:00:00.000Z' }, { request_id: 'r-old', request_type: 'bank_account', created_at: '2026-12-01T10:00:00.000Z' },
    ]);
    expect.soft(b.recent_changes.length, 'the newest 10 changes').toBe(10);
    expect.soft(b.recent_changes.map((c: any) => c.at), 'newest first').toEqual(Array.from({ length: 10 }, (_x, i) => `2026-11-${String(21 - i).padStart(2, '0')}T08:00:00.000Z`));
    for (const c of b.recent_changes) expect.soft(keys(c), 'a change: field and time only').toEqual(['at', 'field']);
    expect.soft(b.shows.length, 'the newest 20 shows').toBe(20);
    expect.soft(b.shows[0], 'newest first, who and when').toEqual({ field: FIELDS[24 % 4], by: 'Person 24', at: '2026-10-25T08:00:00.000Z' });
    for (const s of b.shows) expect.soft(keys(s), 'a show: field, by, at').toEqual(['at', 'by', 'field']);
    expect.soft(b.shows[19].at, 'the 20th is the 6th oldest').toBe('2026-10-06T08:00:00.000Z');
    expect.soft(b.capped, 'not capped').toBe(false);
    // The employment rules.
    const closedOnly = call({ route: 'get' }, { rows: [profile(P1), emp(P1, '2019-01-01', { end: '2020-01-01', source: 'HR' }), emp(P1, '2021-01-01', { end: '2022-01-01', source: 'upload' })] });
    expect.soft(closedOnly.body.employment, 'no open employment: the latest, upload stays upload').toEqual({ start_date: '2021-01-01', end_date: '2022-01-01', source: 'upload', leave_reason: 'Resigned' }); // child lock nh-376.1: D-376.17 adds leave_reason as stored
    expect.soft(call({ route: 'get' }, { rows: [profile(P1), emp(P1, '2021-01-01', { source: 'HR' })] }).body.employment.source, 'any other source is hr').toBe('hr');
    expect.soft(call({ route: 'get' }, { rows: [profile(P1)] }).body.employment, 'no employment line: null').toBeNull();
    // The SAST midnight edge: 1 September 00:00 in South Africa is 31 August 22:00 UTC.
    const jobsAt = (now: string) => call({ route: 'get' }, { rows: [profile(P1), job(P1, '2025-03-01'), job(P1, '2026-09-01'), pay(P1, '2026-09-01')], now }).body;
    const before = jobsAt('2026-08-31T21:59:59.000Z');
    const after = jobsAt('2026-08-31T22:00:00.000Z');
    const late = jobsAt('2026-08-31T23:30:00.000Z');
    expect.soft(before.jobs.map((j: any) => j.when), 'one second before South African midnight: 1 Sep is upcoming').toEqual(['upcoming', 'current']);
    expect.soft([after.jobs.map((j: any) => j.when), late.jobs.map((j: any) => j.when)], 'at and after it (23:30 UTC on 31 Aug): 1 Sep is current').toEqual([['current', 'past'], ['current', 'past']]);
    expect.soft([before.hidden.salary, after.hidden.salary], 'the pay line counts from the same edge').toEqual([{ held: false, currency: null }, { held: true, currency: 'ZAR' }]);
    expect.soft(jobsAt('2026-08-31T22:00:00.000Z').jobs[1].effective_to, 'a past line ends the day before the next one starts').toBe('2026-08-31');
    // Pay: the current line only.
    const futurePay = call({ route: 'get' }, { rows: [profile(P1), pay(P1, '2027-01-01', { currency: 'USD' })] }).body.hidden.salary;
    expect.soft(futurePay, 'a pay line only in the future is not held').toEqual({ held: false, currency: null });
    const twoPay = call({ route: 'get' }, { rows: [profile(P1), pay(P1, '2025-01-01', { currency: 'ZAR' }), pay(P1, '2026-06-01', { currency: 'USD' }), pay(P1, '2027-01-01', { currency: 'EUR' })] }).body.hidden.salary;
    expect.soft(twoPay, 'of several lines the latest one on or before today').toEqual({ held: true, currency: 'USD' });
    // Blank values are null, every key still there.
    const bare = asBeforeNh372(call({ route: 'get' }, { rows: [profile({ id }), ...[]].map((x) => ({ ...x })) }).body); // child lock nh-370.6
    expect.soft(keys(bare.person), 'blank values keep their keys').toEqual(PERSON_KEYS);
    expect.soft(bare.person.preferred_name, 'a missing preferred name is null').toBeNull();
    expect.soft([bare.jobs, bare.open_requests, bare.recent_changes, bare.shows], 'nothing else: empty lists').toEqual([[], [], [], []]);
    expect.soft(bare.hidden, 'nothing held').toEqual({ id_number: { held: false, last4: null }, tax_number: { held: false, last4: null }, bank_account: { held: false, last4: null }, salary: { held: false, currency: null } });
  });

  test('AC-4 Never a Hidden value: the Query names no ct, salary, new_value, bank_hash, address, emergency_contact, old, new, user_sub, manager_id or changed_by; nothing of them appears in the answer or a log line even when the table stand-in returns it; held and last-4 are right', async ({}, testInfo) => {
    once(testInfo);
    const rows: Row[] = [
      ...whole(P1), pay(P1, '2026-09-01'), req(P1, '2026-12-03T10:00:00.000Z', 'r-1'), hist(P1, '2026-11-20T08:00:00.000Z', 'h-1', 'phone'), hist(P1, '2026-11-21T08:00:00.000Z', 'h-2', 'id_number'), show(P1, '2026-10-01T08:00:00.000Z', 's-1', 'id_number'),
    ];
    const r = call({ route: 'get' }, { rows });
    expect(r.status, asJson(r)).toBe(200);
    expect(r.queries.length, 'one Query').toBe(1);
    const names = RESOLVED(r.queries[0]!);
    expect(names.length, 'the Query has a projection').toBeGreaterThan(5);
    const forbidden = ['ct', 'salary', 'new_value', 'bank_hash', 'address', 'emergency_contact', 'old', 'new', 'user_sub', 'manager_id', 'changed_by', 'proof_document_id', 'display_name', 'batsi_line', 'guard_results', 'list_key', 'mgr_key'];
    const never = nh370Forbidden(forbidden, names); // child lock nh-370.6: D-372.19 reads address and emergency_contact (all three of its names, or none is allowed)
    expect.soft(names.filter((n) => n.split('.').some((s) => never.includes(s))), 'no forbidden name in the projection').toEqual([]);
    expect.soft(names.filter((n) => n.includes('.') && !/^(id_number|tax_number|bank_account)\.last4$/.test(n)), 'a dotted path is only <secure field>.last4').toEqual([]);
    expect.soft(names.filter((n) => ['id_number', 'tax_number', 'bank_account'].includes(n)), 'a secure map is never named whole').toEqual([]);
    expect.soft(r.queries[0]!.input.FilterExpression, 'no filter that could hide a leak').toBeUndefined();
    // The stand-in ignores the projection and answers everything: the page must still hand out nothing of it.
    const loose = call({ route: 'get' }, { rows, ignoreProjection: true });
    expect(loose.status, asJson(loose)).toBe(200);
    for (const v of PLANTED) {
      // Child lock nh-370.6: D-372.19's answer shows the home address and the emergency contact; still never in a log line.
      if (!(nh372Answer(loose.body) && NH372_SHOWN.includes(v))) expect.soft(loose.raw.includes(v), `the answer holds no ${v.slice(0, 24)}`).toBe(false);
      expect.soft(loose.all.includes(v), `no log line holds ${v.slice(0, 24)}`).toBe(false);
    }
    expect.soft(loose.raw, 'no ciphertext key anywhere').not.toMatch(/"ct"/);
    expect.soft(loose.raw.includes('2088'), 'the last-4 is in the answer where it belongs').toBe(true);
    expect.soft(JSON.stringify(loose.body.recent_changes), 'a history line names the field and the time only').not.toMatch(/OLD|NEW|old|"new"/);
    expect.soft(loose.all, 'no log line holds a name, email, phone or date of birth').not.toMatch(/Thandiwe|Mokoena|mokoena@|082 555|1994-07-14|thandi\.private/);
    // held and last-4.
    const noLast4 = call({ route: 'get' }, { rows: [profile(P1), secure(P1, { id_number: { plain: '9407145012088', last4: null }, tax_number: { plain: '555', last4: null }, bank_account: { plain: BANK, last4: '4417' } })] }).body.hidden;
    expect.soft(noLast4, 'a value with no last-4 is not held (D-370.5)').toEqual({ id_number: { held: false, last4: null }, tax_number: { held: false, last4: null }, bank_account: { held: true, last4: '4417' }, salary: { held: false, currency: null } });
    const bankOnly = call({ route: 'get' }, { rows: [profile(P1), secure(P1, { bank_account: { plain: BANK, last4: '4417' } })] }).body.hidden;
    expect.soft([bankOnly.id_number, bankOnly.tax_number, bankOnly.bank_account], 'a SECURE item holding only bank_account').toEqual([{ held: false, last4: null }, { held: false, last4: null }, { held: true, last4: '4417' }]);
    const noSecure = call({ route: 'get' }, { rows: [profile(P1)] }).body.hidden;
    expect.soft([noSecure.id_number.held, noSecure.tax_number.held, noSecure.bank_account.held], 'no SECURE item: none held').toEqual([false, false, false]);
  });

  test('AC-5 One read: a page open is one Query of the person\'s partition (read to the end when it is split), no GetItem, Scan, index or write; over 10 pages: capped and one PERSON_READ_CAPPED line', async ({}, testInfo) => {
    once(testInfo);
    const one = call({ route: 'get' }, { rows: whole(P1) });
    expect.soft(one.dynamo.map((c) => c.op), 'one call, a Query').toEqual(['Query']);
    const q = one.queries[0]!.input;
    expect.soft([q.TableName, q.IndexName, q.ConsistentRead, q.Limit, q.FilterExpression], 'the table itself, consistent, no Limit, no filter').toEqual([TABLE, undefined, true, undefined, undefined]);
    expect.soft(JSON.stringify(q.ExpressionAttributeValues), 'by the partition key of the token\'s company and the path id').toContain(`TENANT#${A}#PERSON#${P1.id}`);
    // Split across pages: every item counted.
    const many: Row[] = [...whole(P1), ...Array.from({ length: 8 }, (_x, i) => hist(P1, `2026-11-${String(10 + i).padStart(2, '0')}T08:00:00.000Z`, `h${i}`, 'phone')), show(P1, '2026-12-01T08:00:00.000Z', 's-last', 'salary', 'Last Page Person')];
    const split = call({ route: 'get' }, { rows: many, pageRows: 4 });
    expect.soft(split.dynamo.map((c) => c.op), 'a Query per page, nothing else').toEqual(Array(split.dynamo.length).fill('Query'));
    expect.soft(split.dynamo.length, 'pages 4 at a time: 4 calls for 13 items').toBe(4);
    expect.soft([split.body.recent_changes.length, split.body.shows.map((s: any) => s.by), split.body.capped], 'items of the first and the last page are in the answer').toEqual([8, ['Last Page Person'], false]);
    expect.soft(split.dynamo.every((c) => c.input.ConsistentRead === true && c.input.IndexName === undefined), 'every page consistent, never an index').toBe(true);
    // Over 10 pages.
    const huge: Row[] = [...whole(P1), ...Array.from({ length: 60 }, (_x, i) => show(P1, `2026-11-01T08:${String(i).padStart(2, '0')}:00.000Z`, `s${i}`, 'salary', `Person ${i}`))];
    const capped = call({ route: 'get' }, { rows: huge, pageRows: 5 });
    expect.soft(capped.status, asJson(capped)).toBe(200);
    expect.soft([capped.body.capped, capped.queries.length], 'capped true after 10 pages').toEqual([true, 10]);
    expect.soft(logsNamed(capped, 'PERSON_READ_CAPPED').length, 'one PERSON_READ_CAPPED line').toBe(1);
    expect.soft(logsNamed(one, 'PERSON_READ_CAPPED').length, 'none when not capped').toBe(0);
    const exact = call({ route: 'get' }, { rows: Array.from({ length: 50 }, (_x, i) => (i === 0 ? profile(P1) : hist(P1, `2026-11-01T08:${String(i).padStart(2, '0')}:00.000Z`, `h${i}`, 'phone'))), pageRows: 5 });
    expect.soft([exact.queries.length, exact.body.capped], 'exactly 10 full pages and nothing left: not capped').toEqual([10, false]);
    // Every other log line a read writes: PERSON_READ, with ids and counts.
    const readLine = logsNamed(one, 'PERSON_READ').filter((l) => l['message'] === 'PERSON_READ');
    expect.soft(readLine.length, 'one PERSON_READ line').toBe(1);
    expect.soft(JSON.stringify(readLine[0]), 'with the company, the person, the caller and counts').toMatch(new RegExp(`${A}[\\s\\S]*${P1.id}[\\s\\S]*${SUB.hrA}`));
  });

  test('AC-6 Show, in order: PROFILE read, value read, transaction (check PROFILE, put SHOW), bus entry, decrypt with the key; the answer has exactly the D-370.9 shape; salary comes in whole cents', async ({}, testInfo) => {
    once(testInfo);
    const rows: Row[] = [
      profile(P1), secure(P1, { id_number: { plain: '9407145012088' }, tax_number: { plain: '1234567890', last4: '7890' }, bank_account: { plain: BANK, last4: '4417' } }),
      emp(P1, '2025-03-01', { source: 'offer:offer-0001' }), job(P1, '2025-03-01', { title: 'Consultant', reason: 'Hire' }), pay(P1, '2025-03-01'),
    ];
    const expectValue: Record<Exclude<Field, 'bank_account' | 'salary'>, string> = { id_number: '9407145012088', tax_number: '1234567890' };
    for (const field of FIELDS) {
      const r = call({ route: 'reveal', body: { field } }, { rows });
      expect(r.status, `${field}: ${asJson(r)}`).toBe(200);
      expect.soft(order(r), `${field}: the order of the calls`).toEqual(['GetItem:PROFILE', field === 'salary' ? 'Query' : 'GetItem:SECURE', 'TransactWriteItems', 'PutEvents', 'Decrypt']);
      const tx = r.dynamo.find((c) => c.op === 'TransactWriteItems')!.input.TransactItems as any[];
      expect.soft(tx.map((t) => Object.keys(t)[0]), `${field}: a check, then a put`).toEqual(['ConditionCheck', 'Put']);
      expect.soft([tx[0].ConditionCheck.TableName, tx[0].ConditionCheck.Key.pk.S, tx[0].ConditionCheck.Key.sk.S], `${field}: the check reads the PROFILE of the person`).toEqual([TABLE, `TENANT#${A}#PERSON#${P1.id}`, 'PROFILE']);
      expect.soft([tx[0].ConditionCheck.ConditionExpression, tx[0].ConditionCheck.ExpressionAttributeValues[':t']], `${field}: and its company`).toEqual(['tenant_id = :t', { S: A }]);
      expect.soft([tx[1].Put.TableName, tx[1].Put.ConditionExpression, tx[1].Put.Item.kind.S, tx[1].Put.Item.field.S], `${field}: puts a SHOW that must not exist yet`).toEqual([TABLE, 'attribute_not_exists(pk)', 'SHOW', field]);
      expect.soft(r.kms.map((k) => k.keyId), `${field}: decrypts with KMS_KEY_ARN`).toEqual([KEY_ARN]);
      expect.soft(r.events.map((e) => e.bus), `${field}: on the onboarding bus`).toEqual([BUS]);
      expect.soft(itemsOf(r, 'SHOW').length, `${field}: one SHOW item stored`).toBe(1);
      if (field === 'id_number' || field === 'tax_number') expect.soft(r.body, `${field}: field and value, nothing else`).toEqual({ field, value: expectValue[field] });
      if (field === 'bank_account') expect.soft(r.body, 'bank: its four parts').toEqual({ field, bank: 'FNB', branch: '250655', type: 'Cheque', account_number: '62001234417' });
      if (field === 'salary') expect.soft(r.body, 'salary: currency, from, one amount with the line\'s period').toEqual({ field, currency: 'ZAR', effective_from: '2025-03-01', amounts: [{ period: 'month', value: '32000.00' }] });
    }
    const partial = call({ route: 'reveal', body: { field: 'bank_account' } }, { rows: [profile(P1), secure(P1, { bank_account: { plain: JSON.stringify({ bank: 'FNB', account_number: '62001234417' }), last4: '4417' } })] });
    expect.soft(partial.body, 'empty bank parts are null').toEqual({ field: 'bank_account', bank: 'FNB', branch: null, type: null, account_number: '62001234417' });
    // Salary in whole cents, never through floating point.
    const sal = (cents: string, period = 'month', currency = 'ZAR') => call({ route: 'reveal', body: { field: 'salary' } }, { rows: [profile(P1), pay(P1, '2026-09-01', { cents, period, currency })] });
    for (const [cents, rands] of [['3200000', '32000.00'], ['5', '0.05'], ['38400000', '384000.00'], ['125050', '1250.50'], ['100', '1.00'], ['0', '0.00'], ['007', '0.07'], ['0003200000', '32000.00'], ['000000', '0.00'], ['000000000125050', '1250.50'], ['999999999999999', '9999999999999.99']] as const) {
      const r = sal(cents);
      expect.soft([r.status, r.body.amounts?.[0]?.value], `${cents} cents is ${rands}`).toEqual([200, rands]);
    }
    expect.soft(sal('38400000', 'annum').body.amounts, 'a stored annum period is answered as annum').toEqual([{ period: 'annum', value: '384000.00' }]);
    expect.soft(sal('125050', 'month', 'USD').body.currency, 'the line\'s currency').toBe('USD');
    for (const bad of ['32000.00', '-5', '12a', '', ' 5', '5 ', '1e5', '1234567890123456']) {
      const r = sal(bad);
      expect.soft([r.status, r.body], `a stored "${bad}" is not whole cents: 500, nothing else`).toEqual([500, FAILED]);
      if (bad.length > 2) expect.soft(r.all.includes(bad), `"${bad}" is in no log line`).toBe(false);
      expect.soft(r.raw, 'no digits of the value in the body').not.toMatch(/\d/);
    }
    const week = sal('3200000', 'week');
    expect.soft([week.status, week.body.amounts], 'a period stored as week is answered as week').toEqual([200, [{ period: 'week', value: '32000.00' }]]);
    expect.soft(logsNamed(week, 'PAY_PERIOD_UNKNOWN').length, 'and logged once').toBe(1);
    expect.soft(JSON.stringify(logsNamed(week, 'PAY_PERIOD_UNKNOWN')), 'with the period word and no amount').toMatch(/week/);
    expect.soft(JSON.stringify(logsNamed(week, 'PAY_PERIOD_UNKNOWN')), 'and no amount').not.toMatch(/32000|3200000/);
    expect.soft(logsNamed(sal('3200000', 'month'), 'PAY_PERIOD_UNKNOWN').length, 'a month period is not logged').toBe(0);
    expect.soft(logsNamed(sal('3200000', 'annum'), 'PAY_PERIOD_UNKNOWN').length, 'an annum period is not logged').toBe(0);
    // The current pay line: the latest on or before today.
    const lines = call({ route: 'reveal', body: { field: 'salary' } }, { rows: [profile(P1), pay(P1, '2025-01-01', { cents: '100' }), pay(P1, '2026-06-01', { cents: '200' }), pay(P1, '2027-01-01', { cents: '300' })] });
    expect.soft([lines.body.effective_from, lines.body.amounts?.[0]?.value], 'of several pay lines the current one').toEqual(['2026-06-01', '2.00']);
    const edge = (now: string) => call({ route: 'reveal', body: { field: 'salary' } }, { rows: [profile(P1), pay(P1, '2025-03-01', { cents: '100' }) /* child lock nh-376.1: on the open employment's start (D-376.17: a line before it is never held) */, pay(P1, '2026-09-01', { cents: '200' })], now }).body.amounts?.[0]?.value;
    expect.soft([edge('2026-08-31T21:59:59.000Z'), edge('2026-08-31T22:00:00.000Z')], 'the pay line changes at South African midnight').toEqual(['1.00', '2.00']);
  });

  test('AC-7 Show refused or failed: nothing held is 404 and nothing is recorded; a failed record, bus entry or decrypt gives 500 with no value; an unknown field or body is 400 before any read', async ({}, testInfo) => {
    once(testInfo);
    const quiet = (r: Run, what: string) => {
      expect.soft(order(r).filter((o) => /^(TransactWriteItems|PutEvents|Decrypt)$/.test(o)), `${what}: no record, no bus entry, no decrypt`).toEqual([]);
      expect.soft(itemsOf(r, 'SHOW').length, `${what}: no SHOW item`).toBe(0);
    };
    const held: Row[] = [profile(P1), secure(P1, { id_number: { plain: '9407145012088' } })];
    for (const [what, field, rows] of [
      ['tax number not held', 'tax_number', held], ['bank account not held', 'bank_account', held], ['no SECURE item', 'id_number', [profile(P1)]],
      ['no pay line', 'salary', held], ['a pay line only in the future', 'salary', [...held, pay(P1, '2027-01-01')]], ['a SECURE field with no ciphertext', 'id_number', [profile(P1), { ...secure(P1, {}), id_number: av({ last4: '2088' }) }]],
    ] as const) {
      const r = call({ route: 'reveal', body: { field } }, { rows: rows as Row[] });
      expect.soft([r.status, r.body], `${what}: 404 Not on the record`).toEqual([404, { error: 'Not on the record' }]);
      quiet(r, what);
    }
    const ok: Row[] = whole(P1);
    const txFail = call({ route: 'reveal', body: { field: 'id_number' } }, { rows: ok, failTransactItem: { index: 1 } });
    expect.soft([txFail.status, txFail.body], 'the record transaction fails: 500').toEqual([500, FAILED]);
    expect.soft([txFail.events.length, txFail.kms.length, itemsOf(txFail, 'SHOW').length], 'no bus entry, no decrypt, no SHOW').toEqual([0, 0, 0]);
    expect.soft(txFail.raw, 'no value').not.toContain('9407145012088');
    const txThrows = call({ route: 'reveal', body: { field: 'id_number' } }, { rows: ok, fail: { service: 'dynamodb', ops: ['TransactWriteItems'], message: 'boom TransactWriteItems' } });
    expect.soft([txThrows.status, txThrows.body, txThrows.events.length, txThrows.kms.length], 'the record call throws: 500, no bus, no decrypt').toEqual([500, FAILED, 0, 0]);
    const busPartial = call({ route: 'reveal', body: { field: 'id_number' } }, { rows: ok, eventsPartial: { failIndex: 0 } });
    expect.soft([busPartial.status, busPartial.body, busPartial.kms.length], 'the bus reports a failed entry: 500, no decrypt').toEqual([500, FAILED, 0]);
    expect.soft(busPartial.raw, 'no value').not.toContain('9407145012088');
    const busThrows = call({ route: 'reveal', body: { field: 'id_number' } }, { rows: ok, fail: { service: 'events', message: 'bus timed out' } });
    expect.soft([busThrows.status, busThrows.body, busThrows.kms.length], 'the bus call fails or times out: 500, no decrypt').toEqual([500, FAILED, 0]);
    expect.soft(call({ route: 'reveal', body: { field: 'id_number' } }, { rows: ok, kmsFail: true }).body, 'decrypt fails: exactly the Something went wrong body').toEqual(FAILED);
    const kmsFail = call({ route: 'reveal', body: { field: 'id_number' } }, { rows: ok, kmsFail: true });
    expect.soft([kmsFail.status, kmsFail.events.length, itemsOf(kmsFail, 'SHOW').length], 'the Show stays recorded: HR did press it').toEqual([500, 1, 1]);
    expect.soft(kmsFail.all.includes('9407145012088'), 'no value in a log line').toBe(false);
    const otherKey = call({ route: 'reveal', body: { field: 'id_number' } }, { rows: [profile(P1), secure(P1, { id_number: { plain: '9407145012088' } }, OTHER_KEY_ARN)] });
    expect.soft([otherKey.status, otherKey.body], 'a ciphertext of another key does not open: 500').toEqual([500, FAILED]);
    // Bad bodies: 400 before any read.
    for (const [what, body] of [
      ['an unknown field', { field: 'phone' }], ['bank_hash', { field: 'bank_hash' }], ['ct', { field: 'ct' }], ['an empty field', { field: '' }], ['a number', { field: 7 }],
      ['an array', { field: ['id_number'] }], ['no field', {}], ['null', null], ['no body', ''], ['bad JSON', '{"field": '], ['a JSON text', '"id_number"'],
    ] as const) {
      const r = call({ route: 'reveal', body }, { rows: ok });
      expect.soft([r.status, r.body], `${what}: 400 Unknown field`).toEqual([400, { error: 'Unknown field' }]);
      expect.soft(r.dynamo.length + r.kms.length + r.events.length, `${what}: no read, no decrypt, no bus`).toBe(0);
    }
  });

  test('AC-8 What is recorded: the SHOW item has exactly the D-370.10 attributes and no index key; the bus entry has exactly the D-370.8 detail; neither, nor any log line, holds the value, a last-4, a ciphertext or a name', async ({}, testInfo) => {
    once(testInfo);
    const rows = whole(P1);
    const SHOW_KEYS = ['pk', 'sk', 'kind', 'tenant_id', 'person_id', 'origin', 'changed_by', 'changed_at', 'show_id', 'field', 'shown_by_name'].sort();
    for (const field of FIELDS) {
      const r = call({ route: 'reveal', who: 'hrANamed', body: { field } }, { rows });
      expect(r.status, `${field}: ${asJson(r)}`).toBe(200);
      const item = itemsOf(r, 'SHOW')[0]!;
      const o = unmarshall(item as any);
      expect.soft(Object.keys(o).sort(), `${field}: exactly the SHOW attributes (no index key, no value)`).toEqual(SHOW_KEYS);
      expect.soft(o, `${field}: values`).toMatchObject({ pk: `TENANT#${A}#PERSON#${P1.id}`, kind: 'SHOW', tenant_id: A, person_id: P1.id, origin: 'app', changed_by: SUB.hrA, field, shown_by_name: 'Naledi Sithole' });
      expect.soft(o['sk'], `${field}: sk is SHOW#<time>#<show id>`).toBe(`SHOW#${o['changed_at']}#${o['show_id']}`);
      expect.soft(o['changed_at'], `${field}: the time is the call's`).toMatch(/^2026-12-12T08:00:00(\.\d+)?Z$/);
      expect.soft(String(o['show_id']).length, `${field}: a show id`).toBeGreaterThan(8);
      const e = r.events[0]!;
      expect.soft([e.source, e.detailType, e.bus], `${field}: naleko.people person.field_shown on the bus`).toEqual(['naleko.people', 'person.field_shown', BUS]);
      expect.soft(Object.keys(e.detail).sort(), `${field}: the detail keys`).toEqual(['tenant_id', 'person_id', 'employee_id', 'field', 'shown_by_sub', 'shown_at', 'show_id', 'actor'].sort());
      expect.soft(e.detail, `${field}: detail values`).toMatchObject({ tenant_id: A, person_id: P1.id, employee_id: P1.id, field, shown_by_sub: SUB.hrA, actor: 'HUMAN', show_id: o['show_id'] });
      expect.soft(e.detail.shown_at, `${field}: shown_at is the SHOW's time`).toBe(o['changed_at']);
      const stored = JSON.stringify([item, e.detail]);
      for (const v of ['9407145012088', '62001234417', '250655', '32000', '3200000', '2088', '4417', ct('9407145012088'), MAIL.hrA]) expect.soft(stored.includes(v), `${field}: neither holds ${v.slice(0, 20)}`).toBe(false);
      for (const v of ['Naledi', 'Sithole', MAIL.hrA]) expect.soft(JSON.stringify(e.detail).includes(v), `${field}: the bus detail holds no name or email (${v})`).toBe(false);
      for (const v of ['9407145012088', '62001234417', '250655', '32000.00', '2088', '4417', ct('9407145012088'), ct(BANK), ct('3200000'), 'Naledi', 'Sithole', MAIL.hrA, 'Thandiwe']) expect.soft(r.all.includes(v), `${field}: no log line holds ${v.slice(0, 20)}`).toBe(false);
    }
    const noName = call({ route: 'reveal', who: 'hrANoName', body: { field: 'id_number' } }, { rows });
    expect.soft(unmarshall(itemsOf(noName, 'SHOW')[0] as any)['shown_by_name'], 'without names in the token: the email').toBe(MAIL.hrA);
    expect.soft(JSON.stringify(noName.events[0]!.detail).includes(MAIL.hrA), 'the bus detail never holds the email').toBe(false);
    const noEmp = call({ route: 'reveal', body: { field: 'id_number' } }, { rows: [profile({ id: P1.id, employee_id: null }), secure(P1, { id_number: { plain: '9407145012088' } })] });
    expect.soft(Object.keys(noEmp.events[0]!.detail).sort(), 'no employee id on the PROFILE: the key is absent').toEqual(['tenant_id', 'person_id', 'field', 'shown_by_sub', 'shown_at', 'show_id', 'actor'].sort());
    const two = call({ route: 'reveal', body: { field: 'id_number' } }, { rows });
    expect.soft(unmarshall(itemsOf(two, 'SHOW')[0] as any)['show_id'], 'a new show id each time').not.toBe(unmarshall(itemsOf(call({ route: 'reveal', body: { field: 'id_number' } }, { rows }), 'SHOW')[0] as any)['show_id']);
    // The Show is listed by the read.
    const after = call({ route: 'get' }, { rows: [...rows, ...itemsOf(two, 'SHOW')] });
    expect.soft(after.body.shows.map((s: any) => [s.field, s.by]), 'the next read lists the Show with who and when').toEqual([['id_number', MAIL.hrA]]);
  });

  test('AC-9 Store builder: buildItem(SHOW) makes the D-370.10 item and refuses a field outside the four, a missing show_id or shown_by_name, any { ct } value, any last4 and any other attribute; showCommand is the two-item transaction; no stream event for a SHOW', async ({}, testInfo) => {
    once(testInfo);
    const items = await import(pathToFileURL(join(REPO, 'lambda', 'shared', 'people-items.mjs')).href);
    const events = await import(pathToFileURL(join(REPO, 'lambda', 'shared', 'people-events.mjs')).href);
    const base = { tenant_id: A, person_id: P1.id, origin: 'app', changed_by: SUB.hrA, changed_at: '2026-12-12T08:00:00.000Z' };
    for (const field of FIELDS) {
      const it = items.buildItem('SHOW', { ...base, show_id: 'show-1', field, shown_by_name: 'Naledi Sithole' });
      expect.soft(it, `SHOW ${field}`).toEqual({ ...base, pk: `TENANT#${A}#PERSON#${P1.id}`, sk: 'SHOW#2026-12-12T08:00:00.000Z#show-1', kind: 'SHOW', show_id: 'show-1', field, shown_by_name: 'Naledi Sithole' });
    }
    const good = { ...base, show_id: 'show-1', field: 'id_number', shown_by_name: 'Naledi Sithole' };
    for (const [what, bad] of [
      ['a field outside the four', { field: 'bank_hash' }], ['a field of none', { field: 'phone' }], ['no field', { field: undefined }], ['no show_id', { show_id: undefined }], ['an empty show_id', { show_id: '' }],
      ['a # in the show_id', { show_id: 'a#b' }], ['no shown_by_name', { shown_by_name: undefined }], ['an empty shown_by_name', { shown_by_name: '  ' }], ['a ciphertext object as the name', { shown_by_name: { ct: 'abcd' } }],
      ['a last4', { last4: '1234' }], ['a value', { value: '9407145012088' }], ['a ct', { ct: 'YWJj' }], ['an id_number', { id_number: { ct: 'YWJj', last4: '2088' } }],
      ['a bank hash', { bank_hash: 'x' }], ['a list key', { list_key: 'ACTIVE#a#b' }], ['a due', { due: 'DUE' }], ['an unknown origin', { origin: 'robot' }], ['another company id', { tenant_id: 'not-a-company' }],
    ] as const) {
      expect.soft(() => items.buildItem('SHOW', { ...good, ...bad }), `refuses ${what}`).toThrow(/people-items/);
    }
    const cmd = items.showCommand(TABLE, base, { show_id: 'show-1', field: 'tax_number', shown_by_name: 'Naledi Sithole' });
    expect.soft(Object.keys(cmd), 'a transaction').toEqual(['TransactItems']);
    expect.soft(cmd.TransactItems.map((t: any) => Object.keys(t)[0]), 'a ConditionCheck on the PROFILE, then the Put').toEqual(['ConditionCheck', 'Put']);
    expect.soft(cmd.TransactItems[0].ConditionCheck, 'the check').toEqual({ TableName: TABLE, Key: { pk: { S: `TENANT#${A}#PERSON#${P1.id}` }, sk: { S: 'PROFILE' } }, ConditionExpression: 'tenant_id = :t', ExpressionAttributeValues: { ':t': { S: A } } });
    expect.soft(cmd.TransactItems[1].Put.ConditionExpression, 'the put must not overwrite').toBe('attribute_not_exists(pk)');
    expect.soft(Object.keys(cmd.TransactItems[1].Put.Item).sort(), 'the item\'s attributes').toEqual(['pk', 'sk', 'kind', 'tenant_id', 'person_id', 'origin', 'changed_by', 'changed_at', 'show_id', 'field', 'shown_by_name'].sort());
    for (const bad of [{ field: 'x' }, { show_id: '' }, { shown_by_name: '' }]) expect.soft(() => items.showCommand(TABLE, base, { show_id: 'show-1', field: 'id_number', shown_by_name: 'N', ...bad }), 'the command builds through buildItem and refuses the same things').toThrow();
    // On the transaction stand-in.
    const store = new Store(TABLE);
    const prof = { pk: { S: `TENANT#${A}#PERSON#${P1.id}` }, sk: { S: 'PROFILE' }, tenant_id: { S: A }, kind: { S: 'PROFILE' } };
    store.items.set(`${prof.pk.S}|PROFILE`, prof);
    await store.run(cmd);
    expect.soft(store.all().filter((i) => i['kind']?.S === 'SHOW').length, 'the Show is stored').toBe(1);
    await expect(store.run(cmd), 'the same show id again is refused (nothing overwritten)').rejects.toThrow();
    const lone = new Store(TABLE);
    await expect(lone.run(cmd), 'no PROFILE: nothing is written').rejects.toThrow();
    expect.soft(lone.all().length, 'and the store is empty').toBe(0);
    const foreign = new Store(TABLE);
    foreign.items.set(`${prof.pk.S}|PROFILE`, { ...prof, tenant_id: { S: B } });
    await expect(foreign.run(cmd), 'a PROFILE of another company: refused').rejects.toThrow();
    expect.soft(foreign.all().filter((i) => i['kind']?.S === 'SHOW').length, 'nothing written').toBe(0);
    // The stream makes no event for a SHOW.
    const showItem = cmd.TransactItems[1].Put.Item;
    const rec = (name: string) => ({ eventName: name, dynamodb: { Keys: { pk: showItem.pk, sk: showItem.sk }, NewImage: showItem } });
    expect.soft([events.eventFor(rec('INSERT')), events.eventFor(rec('MODIFY'))], 'no event for a SHOW record').toEqual([null, null]);
  });

  test('AC-10 Infra and wiring: exactly two new functions and roles with D-370.12\'s policies and no more, two JWT routes and one permission each, the log groups, no reserved concurrency; no kms.tf or CORS change; OpenAPI, the walk rows, the declaration and both CI checks', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(240_000);
    const pl = policyLines();
    for (const x of BOTH) {
      const fns = functionsNamed(x.fn);
      expect(fns.map((f) => `${f.stack}/${f.block.labels[1]}`), `exactly one function ${x.fn}, label ${x.label}, in infra/`).toEqual([`infra/${x.label}`]);
      const fn = fns[0]!.block;
      const a = attributes(fn.body);
      expect.soft([a.get('runtime'), a.get('handler'), a.get('role')], `${x.fn}: nodejs22.x, index.handler, its own role`).toEqual(['"nodejs22.x"', '"index.handler"', `aws_iam_role.${x.label}.arn`]);
      expect.soft(settingNames(fn), `${x.fn}: its settings`).toEqual(x === GET ? ['CORE_PEOPLE_TABLE'] : ['CORE_PEOPLE_TABLE', 'EVENT_BUS_NAME', 'KMS_KEY_ARN']);
      const body = squashed(fn);
      expect.soft(body, `${x.fn}: CORE_PEOPLE_TABLE is the table's own name`).toContain('CORE_PEOPLE_TABLE=aws_dynamodb_table.core_people.name');
      if (x === REVEAL) expect.soft(body, `${x.fn}: the key and the bus by reference`).toMatch(/KMS_KEY_ARN=module\.kms_pii\.key_arn[\s\S]*EVENT_BUS_NAME=aws_cloudwatch_event_bus\.naleko_onboarding\.name|EVENT_BUS_NAME=aws_cloudwatch_event_bus\.naleko_onboarding\.name[\s\S]*KMS_KEY_ARN=module\.kms_pii\.key_arn/);
      expect.soft(stripComments(fn.body), `${x.fn}: no reserved concurrency (dev's account limit is 10)`).not.toMatch(/reserved_concurrent_executions/);
      expect.soft(body, `${x.fn}: JSON logs to its own group`).toContain(`log_format="JSON"`);
      expect.soft(body, `${x.fn}: its own log group`).toContain(`log_group="${x.log}"`);
      expect.soft(body, `${x.fn}: placeholder zip, code changes ignored`).toMatch(/ignore_changes=\[filename,source_code_hash\]/);
      expect.soft(logGroupNames().filter((n) => n === x.log).length, `${x.fn}: in lambda_log_groups once`).toBe(1);
      expect.soft(roleLabelByName(x.role), `the role ${x.role} is aws_iam_role.${x.label}`).toBe(x.label);
      const role = blocksOf('aws_iam_role').find((b) => b.block.labels[1] === x.label)!;
      expect.soft(attributes(role.block.body).get('path'), `${x.fn}: role path /naleko/`).toBe('"/naleko/"');
      const mine = Object.entries(pl).filter(([, v]) => v.role === x.label);
      expect(mine.map(([k]) => k), `${x.fn}: one inline policy on the role`).toEqual([`infra/${x.label}`]);
      expect(isNh370Policy(`infra/${x.label}`, mine[0]![1].pairs), `${x.fn}: exactly D-370.12's lines:\n${(mine[0]![1].pairs ?? []).join('\n')}\nwanted:\n${EXPECTED[x.label]!.join('\n')}`).toBe(true);
      for (const t of ['aws_iam_role_policy_attachment', 'aws_iam_policy_attachment']) expect.soft(blocksOf(t).filter((b) => b.block.raw.includes(x.label) || b.block.raw.includes(x.fn)).length, `${x.fn}: no ${t}`).toBe(0);
      const integ = blocksOf('aws_apigatewayv2_integration').filter((b) => new RegExp(`aws_lambda_function\\.${x.label}\\.`).test(b.block.body));
      expect(integ.map((b) => b.block.labels[1]), `${x.fn}: one integration`).toEqual([x.label]);
      const ia = attributes(integ[0]!.block.body);
      expect.soft([ia.get('api_id'), ia.get('integration_type'), ia.get('integration_uri'), ia.get('payload_format_version')], `${x.fn}: AWS_PROXY 2.0 on employees_api`).toEqual(['aws_apigatewayv2_api.employees_api.id', '"AWS_PROXY"', `aws_lambda_function.${x.label}.invoke_arn`, '"2.0"']);
      const perms = blocksOf('aws_lambda_permission').filter((b) => new RegExp(`aws_lambda_function\\.${x.label}\\.`).test(b.block.body));
      expect(perms.map((b) => b.block.labels[1]), `${x.fn}: one permission`).toEqual([x.label]);
      const pa = attributes(perms[0]!.block.body);
      expect.soft([pa.get('action'), pa.get('principal'), pa.get('source_arn')], `${x.fn}: API Gateway may invoke it from employees_api only`).toEqual(['"lambda:InvokeFunction"', '"apigateway.amazonaws.com"', '"${aws_apigatewayv2_api.employees_api.execution_arn}/*/*"']);
    }
    const routes = peopleIdRoutes().filter((r) => !['"PATCH/v1/people/{id}"', '"POST/v1/people/{id}/job-changes"', ...NH373_PEOPLE_ROUTE_KEYS /* child lock nh-370.7: NH-373's HR request routes, judged in nh-373.spec.ts AC-13 */].includes((attributes(r.block.body).get('route_key') ?? '').replace(/\s+/g, '')) && !isNh376RouteKey(attributes(r.block.body).get('route_key') ?? '') /* child lock nh-376.1: NH-376's three routes (notice, withdraw, rehire), judged in nh-376.spec.ts AC-A15 */); // child lock nh-370.3: NH-371's two routes are judged in nh-371.spec.ts AC-14
    expect(routes.map((r) => attributes(r.block.body).get('route_key')).sort(), 'exactly the two route keys').toEqual(['"GET/v1/people/{id}"', '"POST/v1/people/{id}/reveal"']);
    for (const r of routes) {
      const ra = attributes(r.block.body);
      const label = String(ra.get('route_key')).startsWith('"GET') ? GET.label : REVEAL.label;
      expect.soft([r.stack, ra.get('api_id'), ra.get('authorization_type'), ra.get('authorizer_id')], `${ra.get('route_key')}: employees_api, JWT, its Cognito authorizer`).toEqual(['infra', 'aws_apigatewayv2_api.employees_api.id', '"JWT"', 'aws_apigatewayv2_authorizer.employees_api_cognito.id']);
      expect.soft(ra.get('target'), `${ra.get('route_key')}: to its own integration`).toBe(`"integrations/\${aws_apigatewayv2_integration.${label}.id}"`);
    }
    expect.soft(Object.entries(pl).filter(([k, v]) => !(k.replace('infra/', '') in EXPECTED) && /person_get|reveal_person_field|personGet|revealPersonField/.test(JSON.stringify(v))).map(([k]) => k), 'no other role names the new roles or functions').toEqual([]);
    expect.soft(stripComments(read('infra/kms.tf')), 'kms.tf does not name the new roles').not.toMatch(/person_get|reveal_person_field|personGet|revealPersonField/);
    for (const b of blocksOf('aws_apigatewayv2_api')) expect.soft(stripComments(b.block.body), `${b.block.labels[1]}: no CORS change for this card`).not.toMatch(/people/i);
    // OpenAPI.
    const api = yamlLoad(read('api/openapi.yaml')) as any;
    const g = api.paths?.['/v1/people/{id}']?.get;
    const p = api.paths?.['/v1/people/{id}/reveal']?.post;
    expect(g, '/v1/people/{id} has a get').toBeTruthy();
    expect(p, '/v1/people/{id}/reveal has a post').toBeTruthy();
    for (const [name, op] of [['get', g], ['reveal', p]] as const) {
      expect.soft([op.security, op['x-tenant'], op['x-roles']], `${name}: security, x-tenant, x-roles`).toEqual([[{ CognitoJWT: [] }], 'token', ['hr_staff']]);
      expect.soft((op.parameters ?? []).map((q: any) => [q.name, q.in]), `${name}: the id in the path`).toEqual([['id', 'path']]);
      expect.soft(Object.keys(op.responses ?? {}).sort(), `${name}: its answers`).toEqual(expect.arrayContaining(['200', '400', '403', '404', '500']));
    }
    const schemas = api.components?.schemas ?? {};
    const resolve = (s: any): any => (s?.$ref ? schemas[String(s.$ref).split('/').pop()!] : s);
    expect.soft(Object.keys(resolve(g.responses['200'].content['application/json'].schema)?.properties ?? {}).filter((k) => k !== 'employments' /* child lock nh-376.1: the builder may describe D-376.17's count */).sort(), 'the record answer\'s eight keys').toEqual(GET_KEYS);
    expect.soft(JSON.stringify(p.requestBody ?? {}), 'the reveal body names the four fields').toMatch(/id_number[\s\S]*tax_number[\s\S]*bank_account[\s\S]*salary/);
    // The handlers' folders.
    for (const [dir, file, what] of [[GET_DIR, 'index.mjs', 'personGet'], [REVEAL_DIR, 'index.mjs', 'revealPersonField']] as const) {
      expect(existsSync(join(dir, file)), `lambda/${what}/index.mjs exists`).toBe(true);
      const src = readdirSync(dir).filter((f) => /\.(m?js|cjs)$/.test(f)).map((f) => readFileSync(join(dir, f), 'utf8')).join('\n');
      const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
      expect.soft(code, `${what}: calls requireTenant(`).toMatch(/\brequireTenant\s*\(/);
      const imports = [...code.matchAll(/\bfrom\s+['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1] ?? m[2]!);
      expect.soft(imports.filter((i) => !/^@aws-sdk\/(client-dynamodb|util-dynamodb|lib-dynamodb|client-kms|client-eventbridge)$/.test(i) && !/^\.\.\/shared\/[\w-]+\.mjs$/.test(i) && !/^node:/.test(i)), `${what}: only the SDK, node: and ../shared`).toEqual([]);
      expect.soft(code, `${what}: no AI`).not.toMatch(/bedrock|anthropic|textract/i);
      expect.soft(readdirSync(dir).filter((f) => f === 'package.json' || f === 'node_modules'), `${what}: no package of its own`).toEqual([]);
      if (what === 'personGet') expect.soft(code, 'personGet reads and writes nothing else: no write, Scan, GetItem, KMS or bus call').not.toMatch(/\b(PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems|Scan|GetItem|BatchGetItem)Command\b|client-kms|client-eventbridge/);
    }
    // The walk rows and the declaration.
    const rowsJson = JSON.parse(read('scripts/tenancy/ten-04-rows.json'));
    for (const [key, body] of [['GET /v1/people/{id}', GET_REFUSED], ['POST /v1/people/{id}/reveal', REVEAL_REFUSED]] as const) {
      expect.soft(rowsJson[key], `the company walk has a row for ${key}`).toMatchObject({ kind: 'byId', ids: { id: 'employee' }, forbiddenBody: body });
    }
    const allow = JSON.parse(read('pepla-web/e2e/acceptance/allow/nh-370.json'));
    expect.soft(allow.card, 'allow/nh-370.json is this card\'s declaration').toBe('nh-370');
    expect.soft((allow.files ?? []).map((f: any) => f.path).filter((f: string) => f !== 'lambda/shared/people-items.mjs'), 'it declares no file but the store builder (and that only when the checker watches it)').toEqual([]);
    const declared = (allow.iam ?? []).map((l: any) => l.role);
    for (const x of BOTH) expect.soft(declared.some((r: string) => r === `infra/aws_iam_role_policy.${x.label}`), `it declares ${x.label}'s policy lines`).toBe(true);
    // The two CI checks, and the pins check.
    const routesCheck = spawnSync(process.execPath, [join(REPO, 'scripts', 'ci', 'routes-match-openapi.mjs')], { cwd: REPO, encoding: 'utf8', timeout: 120_000 });
    expect.soft(routesCheck.status, `routes-match-openapi passes (${(routesCheck.stdout + routesCheck.stderr).slice(-600)})`).toBe(0);
    const perm = spawnSync('python3', [join(REPO, 'scripts', 'ci', 'check-permissions.py')], { cwd: REPO, encoding: 'utf8', timeout: 150_000 });
    const out = `${perm.stdout}${perm.stderr}`;
    expect.soft(perm.status, `check-permissions.py exits 0 (${out.slice(-400)})`).toBe(0);
    expect.soft(out.split('\n').filter((l) => /^(MISSING|key missing)/i.test(l) && /personGet|revealPersonField/.test(l)), 'it finds no missing right for the new functions').toEqual([]);
    expect.soft(out, 'it read the functions').toMatch(/functions read: \d+/);
    // The pins check, with time for a busy shard (child lock nh-413: it deepens a one-commit checkout and adds its limit to this test's).
    const pins = runPinsCheck(REPO);
    expect.soft(pins.status, pinsMessage(pins)).toBe(0);
  });

  test('AC-11 Headers and errors: both routes answer Cache-Control no-store on every answer; a failing read is 500 with exactly Something went wrong; a bad id is 400 BAD_ID before any read', async ({}, testInfo) => {
    once(testInfo);
    const rows = whole(P1);
    const answers: [string, Run][] = [
      ['get 200', call({ route: 'get' }, { rows })], ['get 403', call({ route: 'get', who: 'empA' }, { rows })], ['get 400', call({ route: 'get', id: 'a#b' }, { rows })],
      ['get 500', call({ route: 'get' }, { rows, fail: { service: 'dynamodb', ops: ['Query'], message: 'x' } })],
      ['reveal 200', call({ route: 'reveal' }, { rows })], ['reveal 404 not on the record', call({ route: 'reveal', body: { field: 'tax_number' } }, { rows })], ['reveal 403', call({ route: 'reveal', who: 'empA' }, { rows })], ['reveal 400', call({ route: 'reveal', body: { field: 'x' } }, { rows })],
      ['reveal 500', call({ route: 'reveal' }, { rows, kmsFail: true })],
      ['get 404 made-up id', call({ route: 'get', id: pid(99) }, { rows })], ['get 404 company B on A\'s id', call({ route: 'get', who: 'hrB', id: P1.id }, { rows })],
      ['reveal 404 person missing', call({ route: 'reveal', id: pid(99) }, { rows })], ['reveal 404 company B on A\'s id', call({ route: 'reveal', who: 'hrB', id: P1.id }, { rows })],
    ];
    for (const [what, r] of answers) expect.soft([r.status > 0, r.headers['cache-control']], `${what}: Cache-Control: no-store`).toEqual([true, 'no-store']);
    const failing = call({ route: 'get' }, { rows, fail: { service: 'dynamodb', ops: ['Query'], message: 'Query exploded: SECRET-DETAIL' } });
    expect.soft([failing.status, failing.body], 'a failing Query: 500 with exactly the error body').toEqual([500, FAILED]);
    expect.soft(failing.raw.includes('SECRET-DETAIL'), 'the error words never reach the answer').toBe(false);
    const failingShow = call({ route: 'reveal' }, { rows, fail: { service: 'dynamodb', ops: ['GetItem'], message: 'GetItem exploded: SECRET-DETAIL' } });
    expect.soft([failingShow.status, failingShow.body, failingShow.raw.includes('SECRET-DETAIL')], 'a failing read before a Show: 500, the same body, no detail').toEqual([500, FAILED, false]);
    for (const [what, id] of [['empty', ''], ['65 characters', 'a'.repeat(65)], ['a #', 'ab#cd'], ['a slash', 'ab/cd'], ['a space', 'ab cd'], ['an underscore', 'ab_cd'], ['a dot', 'ab.cd'], ['a percent', 'ab%20cd'], ['non-ASCII', 'abé']] as const) {
      for (const route of ['get', 'reveal'] as const) {
        const r = call({ route, id }, { rows });
        expect.soft([r.status, r.body], `${route} with an id that is ${what}: 400 BAD_ID`).toEqual([400, { error: 'BAD_ID' }]);
        expect.soft(r.dynamo.length + r.kms.length + r.events.length, `${route} with an id that is ${what}: no read`).toBe(0);
      }
    }
    for (const id of ['a', 'A-1', 'a'.repeat(64), pid(1)]) {
      const r = call({ route: 'get', id }, { rows });
      expect.soft(r.status, `an id of ${id.length} allowed characters is read (404 when nobody has it), not refused`).toBe(id === pid(1) ? 200 : 404);
    }
  });
});

// ---------------------------------------------------------------- AC-12 On pepla-dev (judged after merge)

/** A valid South African ID number for a person born 1990-01-01, with the Luhn check digit. */
function saId(seed: number): string {
  const body = `900101${String(5000 + (seed % 4999)).padStart(4, '0')}08`;
  let sum = 0;
  for (let i = 0; i < 12; i++) { let d = Number(body[i]); if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; } sum += d; }
  return `${body}${(10 - (sum % 10)) % 10}`;
}

test('AC-12 @pepla-dev Company walk and Show on the real API: HR A registers a person and finds them within 60 s with the right last-4 and no full number; HR B gets 404 on both routes and the employee 403; A\'s Show returns the number, is listed once, and the audit log holds person.field_shown with no value', async ({ page, signIn, hr, employee }, testInfo) => {
  test.skip(!ON_DEV, 'Runs on pepla-dev only: AC-1 to AC-11 hold the rest before merge.');
  test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once, at one width.');
  test.setTimeout(8 * 60_000);
  const envText = readFileSync(join(__dirname, '..', '..', 'src', 'environments', 'environment.ts'), 'utf8');
  const api = /employeesApiUrl\s*:\s*['"]([^'"]+)['"]/.exec(envText)?.[1]?.replace(/\/+$/, '');
  expect(api, 'environment.ts names employeesApiUrl').toBeTruthy();
  const bLogin = { email: process.env['E2E_B_HR_EMAIL'] ?? '', password: process.env['E2E_B_HR_PASSWORD'] ?? '' };
  expect(bLogin.email && bLogin.password, 'company B\'s HR login (E2E_B_HR_EMAIL, E2E_B_HR_PASSWORD) is set in the main run').toBeTruthy();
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
  const a = await tokenOf(hr);
  const h = (t: string) => ({ Authorization: `Bearer ${t}` });
  const partners = (await (await page.request.get(`${api}/v1/hr-partners`, { headers: h(a) })).json().catch(() => ({}))) as any;
  const list0 = partners.hr_partners ?? partners.partners ?? partners ?? [];
  const hrId = list0[0]?.hr_staff_id ?? list0[0]?.staff_id ?? list0[0]?.id;
  const last = `Nhrecord${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const idNumber = saId(Date.now());
  const created = await page.request.post(`${api}/v1/employees`, {
    headers: { ...h(a), 'Content-Type': 'application/json' },
    data: { first_name: 'Ereo', last_name: last, email: `e2e.run-nh370-${Date.now()}@blackhole.postmarkapp.com`, phone: '000 000 0000', department: 'Operations', job_title: 'Tester', hr_staff_id: hrId, planned_start_date: '2099-02-01', id_number: idNumber },
  });
  expect(created.status(), `createEmployee answers 201 (${(await created.text()).slice(0, 200)})`).toBe(201);
  const get = async (path: string, t: string) => { const r = await page.request.get(`${api}${path}`, { headers: h(t) }); return { status: r.status(), body: (await r.json().catch(() => null)) as any, text: await r.text().catch(() => '') }; };
  const post = async (path: string, t: string, data: unknown) => { const r = await page.request.post(`${api}${path}`, { headers: { ...h(t), 'Content-Type': 'application/json' }, data }); return { status: r.status(), body: (await r.json().catch(() => null)) as any }; };
  let found: any = null;
  let personId = '';
  for (let i = 0; i < 13 && !found; i++) {
    const r = await get(`/v1/people?q=${encodeURIComponent(last)}&status=all`, a);
    personId = (r.body?.people ?? []).find((p: any) => p.last_name === last)?.person_id ?? '';
    if (personId) { const rec = await get(`/v1/people/${personId}`, a); if (rec.status === 200) found = rec; }
    if (!found) await new Promise((res) => setTimeout(res, 5_000));
  }
  expect(found, 'within 60 seconds A\'s HR reads the new person\'s record').toBeTruthy();
  expect.soft(found.body.hidden.id_number, 'the ID number is held, with its last-4').toEqual({ held: true, last4: idNumber.slice(-4) });
  expect.soft(found.text.includes(idNumber), 'and the full number is nowhere in the answer').toBe(false);
  expect.soft(found.body.person.last_name, 'the record is theirs').toBe(last);
  const b = await tokenOf(bLogin);
  const bGet = await get(`/v1/people/${personId}`, b);
  expect.soft([bGet.status, bGet.body], 'B\'s HR gets 404 Not found on the record').toEqual([404, { error: 'Not found' }]);
  const bShow = await post(`/v1/people/${personId}/reveal`, b, { field: 'id_number' });
  expect.soft([bShow.status, bShow.body], 'B\'s HR gets 404 Not found on Show').toEqual([404, { error: 'Not found' }]);
  const e = await tokenOf(employee);
  expect.soft((await get(`/v1/people/${personId}`, e)).status, 'the employee gets 403 on the record').toBe(403);
  expect.soft((await post(`/v1/people/${personId}/reveal`, e, { field: 'id_number' })).status, 'and on Show').toBe(403);
  const a2 = await tokenOf(hr);
  const before = await get(`/v1/people/${personId}`, a2);
  expect.soft(before.body.shows, 'before the Show nobody pressed it').toEqual([]);
  const shown = await post(`/v1/people/${personId}/reveal`, a2, { field: 'id_number' });
  expect.soft([shown.status, shown.body], 'A\'s HR presses Show: the registered number').toEqual([200, { field: 'id_number', value: idNumber }]);
  const after = await get(`/v1/people/${personId}`, a2);
  expect.soft(after.body.shows.map((s: any) => s.field), 'the record lists one Show').toEqual(['id_number']);
  expect.soft(after.text.includes(idNumber), 'and the full number is still nowhere in the record').toBe(false);
  const aws = (...args: string[]) => {
    const r = spawnSync('aws', [...args, '--output', 'json'], { encoding: 'utf8', timeout: 120_000, env: process.env, maxBuffer: 64 * 1024 * 1024 });
    return { ok: r.status === 0, out: r.stdout ? (() => { try { return JSON.parse(r.stdout); } catch { return r.stdout; } })() : null, err: String(r.stderr ?? '').slice(-400) };
  };
  let rows: any[] = [];
  for (let i = 0; i < 12 && !rows.length; i++) {
    const r = aws('dynamodb', 'scan', '--table-name', 'onboarding-events', '--filter-expression', '#s = :src AND #t = :t AND contains(#d, :id)', '--expression-attribute-names', JSON.stringify({ '#s': 'source', '#t': 'detailType', '#d': 'detail' }), '--expression-attribute-values', JSON.stringify({ ':src': { S: 'naleko.people' }, ':id': { S: personId }, ':t': { S: 'person.field_shown' } }));
    rows = (r.out?.Items ?? []) as any[];
    if (!rows.length) await new Promise((res) => setTimeout(res, 10_000));
  }
  expect.soft(rows.length, 'within two minutes the audit log holds a person.field_shown entry for the person').toBeGreaterThan(0);
  expect.soft(String(rows[0]?.detail?.S ?? '').includes(idNumber), 'with no value in it').toBe(false);
});
