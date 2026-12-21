import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { load as yamlLoad } from 'js-yaml';
import { attributes, stripComments } from './support/infra-harness';
import { ON_DEV, expect, test } from './support/fixtures';
import { forgetSignIn } from './support/sign-in-again';
import { Store, unmarshall as plainOf } from './support/nh-365/store';
import {
  A, B, BUS, FAILED, HR_SUB, JOB_DIR, KEY_ARN, NOT_FOUND, NOT_HR, OTHER_KEY_ARN, OWN_EMAIL, REFUSED, REPO, SUB, TABLE, TODAY, UPDATE_DIR,
  av, call, ct, emp, hist, item, itemsAs, job, key, logObjects, logsNamed, pay, pid, profile, rowsOf, secure, transactions, un, whole, writes, type Row, type Run,
} from './support/nh-371/world';
import { BOTH, CHANGE, EXPECTED, UPDATE, blocksOf, editRoutes, functionsNamed, isNh371Policy, logGroupNames, read, roleLabelByName, settingNames, squashed } from './support/nh-371/terraform';
import { policyLines } from './support/rec-04/iam';
import { isNh373PeopleRouteKey } from './support/nh-373/terraform'; // child lock nh-371.6
import { isNh376RouteKey } from './support/nh-376-older/grants'; // child lock nh-376.1
import { pinsMessage, runPinsCheck } from './support/nh-413/pins-check'; // child lock nh-413 (NH-413): the pins check's time limit

/**
 * NH-371 (ER-07) step A, the server of HR's edits and Change job: PATCH /v1/people/{id} (personUpdate) and POST /v1/people/{id}/job-changes
 * (personChangeJob), the two-figure Show, and the store builder's additions (spec onboarding-cards/specs/NH-371.md, red). One test per
 * criterion. AC-1 to AC-11 and AC-13 run the real handlers and the builder in a fresh Node process against support/nh-371/fake-aws (the core-people
 * table with transactions that refuse a stale version, KMS that records its KeyId and plain text, a set clock), or read Terraform, OpenAPI and files.
 * They run once, at 1280, with no browser. AC-12 is the one dev test (@pepla-dev). Steps B and C are nh-371-daily.spec.ts and nh-371-page.spec.ts.
 * Nothing here calls Bedrock or any paid AI.
 *
 * What the tests fix that the spec leaves to the builder (the kit's note lists them): the `field` of a BAD_VALUE on Change job names the
 * offending key (expected_version, replace, effective_from, reason, job_title, department, manager_id, location, work_type, currency, amounts);
 * `changeJobCommand(table, input, { expected_version, job, pay, shorten, replaces: { job?, pay? }, makeCurrent, history })` takes the fields
 * of the JOB item (with `seq`), of the PAY item, and `shorten` as jobLineCommand does.
 */
const once = (t: import('@playwright/test').TestInfo) => test.skip(t.project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at one width, before merge: it runs a handler or reads files.');
const asJson = (r: Run) => `${r.status} ${r.raw.slice(0, 300)} ${r.error ? JSON.stringify(r.error).slice(0, 600) : ''}`;
const P1 = { id: pid(1) };
const M1 = { id: pid(11) };
const OLD_MGR = '0193b3c0-mgr0-7000-8000-000000000001';
const FULL = {
  preferred_name: 'Thandi', date_of_birth: '1994-07-14', staff_number: 'SB-0042', phone: '082 555 0147', personal_email: 'thandi.private@mail.example', address: '12 Long Street, Cape Town',
  emergency_contact: [{ name: 'Sipho Mokoena', relationship: 'Brother', phone: '083 555 0100' }],
};
type Opt = { id?: string; tenant?: string; status?: string; extra?: Record<string, unknown>; lines?: Row[]; pays?: Row[]; version?: number };
const keysOfTenant = (t: string) => `TENANT#${t}#MGR#${OLD_MGR}`;
/** A person: PROFILE (all nine editable fields held, job copy equal to the current line, version 4), SECURE, an employment and, unless given, two job lines. */
function person(o: Opt = {}): Row[] {
  const P = { id: o.id ?? P1.id, tenant: o.tenant };
  const t = o.tenant ?? A;
  const lines = o.lines ?? [job(P, '2025-03-01', { title: 'Consultant', to: '2026-05-31', reason: 'Hire' }), job(P, '2026-06-01', { title: 'Senior Consultant', reason: 'Promotion' })];
  return [
    profile({ ...P, status: o.status, extra: { ...FULL, job_title: 'Senior Consultant', department: 'Sales', manager_id: OLD_MGR, manager_name: 'Pieter van Wyk', mgr_key: keysOfTenant(t), location: 'Cape Town', work_type: 'Full time', version: o.version ?? 4, user_sub: 'sub-user-of-the-person', ...(o.extra ?? {}) } }),
    secure(P, { id_number: { plain: '9407145012088' } }), emp(P, '2025-03-01', { source: 'offer:offer-0001' }), ...lines, ...(o.pays ?? []),
  ];
}
const manager = (o: { id?: string; tenant?: string; status?: string; first?: string; last?: string; preferred?: string; manager?: string } = {}): Row[] => [
  profile({ id: o.id ?? M1.id, tenant: o.tenant, status: o.status ?? 'ACTIVE', first: o.first ?? 'Mandla', last: o.last ?? 'Dube', preferred: o.preferred, extra: { ...(o.manager ? { manager_id: o.manager } : { manager_id: undefined, manager_name: undefined }) } }),
];
const edit = (set: Record<string, unknown>, version = 4) => ({ expected_version: version, set });
const change = (b: Record<string, unknown> = {}) => ({ expected_version: 4, effective_from: TODAY, reason: 'Promotion', job: { job_title: 'Team Lead' }, ...b });
const upd = (body: unknown, w: Parameters<typeof call>[1] = {}, who: any = 'hrA', id?: string) => call({ route: 'update', who, id, body }, w);
const chg = (body: unknown, w: Parameters<typeof call>[1] = {}, who: any = 'hrA', id?: string) => call({ route: 'job', who, id, body }, w);
const profileOf = (r: Run, id = P1.id) => item(r, 'PROFILE', key(id));
const histOf = (r: Run) => itemsAs(r, 'HIST');
const same = <T,>(a: T[], b: T[]) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
const noWrite = (r: Run) => writes(r).length === 0;
const keyStrings = (r: Run): string[] => r.dynamo.flatMap((c) => {
  const out: string[] = [];
  const walk = (x: any) => { if (x && typeof x === 'object') for (const v of Object.values(x)) { if (typeof v === 'string' && /^TENANT#/.test(v)) out.push(v); else if (v && typeof v === 'object') walk(v); } };
  walk(c.input);
  return out;
});
/** The one transaction a run sent, as plain items: the kind of write, the key, the item or update. */
function tx(r: Run) {
  const t = transactions(r);
  expect(t.length, `one transaction (${asJson(r)})`).toBe(1);
  return t[0]!.map((x: any) => {
    const op = Object.keys(x)[0]!;
    const p = x[op];
    return { op, sk: String((p.Item ?? p.Key).sk.S), pk: String((p.Item ?? p.Key).pk.S), item: p.Item ? Object.fromEntries(Object.entries(p.Item).map(([k, v]) => [k, un(v)])) : undefined, cond: String(p.ConditionExpression ?? ''), update: String(p.UpdateExpression ?? ''), values: p.ExpressionAttributeValues ?? {}, names: p.ExpressionAttributeNames ?? {} };
  });
}
const SECRETS = ['32000', '3200000', '384000', '38400000', ct('3200000'), ct('38400000'), 'sub-user-of-the-person', '082 555 0147', 'thandi.private@mail.example', '12 Long Street', 'Sipho Mokoena', '1994-07-14', '9407145012088'];
const leaks = (r: Run, extra: string[] = []) => [...SECRETS, ...extra].filter((s) => (r.raw + r.logs.join('\n') + JSON.stringify(r.events)).includes(s));

// ---------------------------------------------------------------- AC-1 to AC-11: the handlers and the builder, once

test.describe('NH-371 server (runs the handlers once, at 1280)', () => {
  test('AC-1 Who and which company, both routes: HR only (everyone else gets 403 with the exact words and makes no DynamoDB, KMS or bus call); A\'s HR on B\'s person gets the same 404 as a made-up id with no write; a company in the body, query or header changes nothing; BAD_ID; another company\'s item inside A\'s partition makes the call 404', async ({}, testInfo) => {
    once(testInfo);
    const rows = person();
    const routes = [
      { name: 'update', run: (who: any, id?: string, w: any = { rows }) => upd(edit({ phone: '082 555 0199' }), w, who, id) },
      { name: 'job', run: (who: any, id?: string, w: any = { rows }) => chg(change(), w, who, id) },
    ];
    for (const rt of routes) {
      const ok = rt.run('hrA');
      expect(ok.status, `HR on ${rt.name}: ${asJson(ok)}`).toBe(200);
      for (const who of NOT_HR) {
        const r = rt.run(who);
        expect.soft(r.status, `${who} on ${rt.name}: 403 (${asJson(r)})`).toBe(403);
        expect.soft(r.body, `${who} on ${rt.name}: exactly the record words`).toEqual(REFUSED);
        expect.soft([r.dynamo.length, r.kms.length, r.events.length], `${who} on ${rt.name}: no DynamoDB, KMS or bus call`).toEqual([0, 0, 0]);
      }
      const none = rt.run('noTenant');
      expect.soft(none.status, `HR with no company on ${rt.name}: 403`).toBe(403);
      expect.soft([none.dynamo.length, none.kms.length, none.events.length], `no company on ${rt.name}: no call`).toEqual([0, 0, 0]);
      // The company walk: another company's person, and a made-up id, are the same 404 with no write.
      const aOnly = { id: pid(2) };
      const walkRows = [...rows, ...person({ id: aOnly.id }), ...person({ id: pid(3), tenant: B, status: 'ACTIVE' })];
      const cross = rt.run('hrB', aOnly.id, { rows: walkRows });
      const made = rt.run('hrB', pid(99), { rows: walkRows });
      expect.soft([cross.status, cross.body], `${rt.name}: B on an A-only id: 404 Not found`).toEqual([404, NOT_FOUND]);
      expect.soft(cross.raw, `${rt.name}: byte for byte the answer of an id that does not exist`).toBe(made.raw);
      expect.soft([noWrite(cross), cross.kms.length, cross.events.length], `${rt.name}: no write, no encrypt, no bus entry`).toEqual([true, 0, 0]);
      expect.soft(keyStrings(cross).filter((k) => !k.startsWith(`TENANT#${B}#`)), `${rt.name}: every key starts with B's company`).toEqual([]);
      expect.soft(JSON.stringify(rowsOf(cross)), `${rt.name}: A's rows are as they were`).toBe(JSON.stringify(walkRows));
      // The company never comes from the request.
      const tricks = rt.name === 'update'
        ? [call({ route: 'update', who: 'hrA', body: { ...edit({ phone: '082 555 0199' }), tenant_id: B }, query: { tenant_id: B }, headers: { 'x-tenant-id': B } }, { rows })]
        : [call({ route: 'job', who: 'hrA', body: { ...change(), tenant_id: B }, query: { tenant_id: B }, headers: { 'x-tenant-id': B } }, { rows })];
      for (const t of tricks) expect.soft(t.status, `${rt.name}: a company in the body is an unknown field (${asJson(t)})`).toBe(400);
      const viaQuery = rt.name === 'update' ? call({ route: 'update', who: 'hrA', body: edit({ phone: '082 555 0199' }), query: { tenant_id: B, tenantId: B }, headers: { 'x-tenant-id': B, tenant_id: B } }, { rows }) : call({ route: 'job', who: 'hrA', body: change(), query: { tenant_id: B }, headers: { 'x-tenant-id': B } }, { rows });
      expect.soft(viaQuery.status, `${rt.name}: a company in the query or a header changes nothing (${asJson(viaQuery)})`).toBe(200);
      expect.soft(keyStrings(viaQuery).filter((k) => !k.startsWith(`TENANT#${A}#`)), `${rt.name}: still only A's keys`).toEqual([]);
      // BAD_ID before any read.
      for (const bad of ['', 'a'.repeat(65), 'a#b', 'a/b', 'a b', 'a%23b']) {
        const r = rt.run('hrA', bad);
        expect.soft([r.status, r.body], `${rt.name}: id "${bad.slice(0, 12)}" is BAD_ID`).toEqual([400, { error: 'BAD_ID' }]);
        expect.soft(r.dynamo.length + r.kms.length, `${rt.name}: id "${bad.slice(0, 12)}": no call`).toBe(0);
      }
      expect.soft(rt.run('hrA', 'a'.repeat(64), { rows }).status, `${rt.name}: 64 characters is a valid id (a 404 here)`).toBe(404);
      // Defence in depth: A's partition holds a PROFILE stamped with B's company.
      const foreign = rt.run('hrA', P1.id, { rows: [{ ...rows[0]!, tenant_id: av(B) }, ...rows.slice(1)] });
      expect.soft([foreign.status, foreign.body, noWrite(foreign), foreign.kms.length], `${rt.name}: a PROFILE of another company inside A's partition: 404, nothing written`).toEqual([404, NOT_FOUND, true, 0]);
    }
  });

  test('AC-2 Closed and own record: Left and Withdrawn are 409 RECORD_CLOSED with no write; New, Active and On notice write; a target whose user_sub is the caller\'s sub, or whose work_email is the caller\'s verified email (any letter case), is 403 OWN_RECORD with no write; the owner (admin, and the old TalentFlowAdmin group) is allowed and the pay line\'s approved_by is their sub', async ({}, testInfo) => {
    once(testInfo);
    const salary = { currency: 'ZAR', amounts: [{ period: 'month', value: '32000.00' }] };
    for (const status of ['LEFT', 'WITHDRAWN']) {
      for (const [name, r] of [['update', upd(edit({ phone: '082 555 0199' }), { rows: person({ status }) })], ['job', chg(change(), { rows: person({ status }) })]] as const) {
        expect.soft([r.status, r.body, noWrite(r), r.kms.length], `${name} on a ${status} person: 409 RECORD_CLOSED, nothing written`).toEqual([409, { error: 'RECORD_CLOSED' }, true, 0]);
      }
    }
    for (const status of ['NEW', 'ACTIVE', 'ON_NOTICE']) {
      expect.soft(upd(edit({ phone: '082 555 0199' }), { rows: person({ status }) }).status, `update on a ${status} person writes`).toBe(200);
      expect.soft(chg(change(), { rows: person({ status }) }).status, `job change on a ${status} person writes`).toBe(200);
    }
    // Own record: by the sign-in's sub, or by the verified email (the stored one in another letter case).
    const mine = [
      ['the sub', person({ extra: { user_sub: HR_SUB } }), 'hrA'],
      ['the email (stored in mixed case)', person({ extra: { user_sub: undefined, work_email: OWN_EMAIL } }), 'hrMail'],
    ] as const;
    for (const [how, rows, who] of mine) {
      for (const [name, r] of [['update', upd(edit({ phone: '082 555 0199' }), { rows }, who)], ['job', chg(change(), { rows }, who)]] as const) {
        expect.soft([r.status, r.body, noWrite(r), r.kms.length], `${name} on one's own record by ${how}: 403 OWN_RECORD, nothing written`).toEqual([403, { error: 'OWN_RECORD' }, true, 0]);
      }
    }
    const unverified = upd(edit({ phone: '082 555 0199' }), { rows: person({ extra: { user_sub: undefined, work_email: OWN_EMAIL } }) }, 'hrUnverified');
    expect.soft(unverified.status, `an email the token does not vouch for does not make a record one's own (${asJson(unverified)})`).toBe(200);
    // The owner may: with the group admin and with the old group TalentFlowAdmin.
    for (const who of ['ownerA', 'oldOwnerA'] as const) {
      const rows = person({ extra: { user_sub: HR_SUB } });
      const u = upd(edit({ phone: '082 555 0199' }), { rows }, who);
      expect.soft([u.status, noWrite(u)], `${who} edits their own record (${asJson(u)})`).toEqual([200, false]);
      const j = chg(change({ job: undefined, salary }), { rows }, who);
      expect.soft(j.status, `${who} changes their own pay (${asJson(j)})`).toBe(200);
      expect.soft(itemsAs(j, 'PAY').map((p) => p.approved_by), `${who}: the pay line's approved_by is the owner's sub`).toEqual([HR_SUB]);
    }
    const other = chg(change({ job: undefined, salary }), { rows: person() }, 'hrA');
    expect.soft(itemsAs(other, 'PAY').map((p) => p.approved_by), 'an ordinary HR change of someone else needs no owner: no approved_by').toEqual([undefined]);
  });

  test('AC-3 Edit, what may be set: each of the nine fields saves; every other key (also nested, also ciphertext shaped) is 400 Unknown field with no read; an empty set, extra keys, no body and bad JSON the same; null clears the seven optional fields and is BAD_VALUE for first and last name; expected_version and replace of the wrong kind are BAD_VALUE with the field name, before any read, on both routes', async ({}, testInfo) => {
    once(testInfo);
    const rows = person();
    const good: Record<string, unknown> = {
      first_name: 'Anele', last_name: 'Zulu', preferred_name: 'Ani', date_of_birth: '1990-01-31', staff_number: 'SB-0099', phone: '+27 82 555 0199', personal_email: 'ani.new@mail.example', address: '1 Short Road, Pretoria',
      emergency_contact: [{ name: 'Zodwa Zulu', relationship: 'Mother', phone: '084 555 0101' }],
    };
    for (const [field, value] of Object.entries(good)) {
      const r = upd(edit({ [field]: value }), { rows });
      expect.soft([r.status, r.body.changed], `${field} saves (${asJson(r)})`).toEqual([200, [field]]);
      expect.soft(profileOf(r)?.[field], `${field} is stored`).toEqual(value);
    }
    const unknown: [string, unknown][] = [
      ['work_email', 'x@y.example'], ['status', 'LEFT'], ['id_number', '9407145012088'], ['tax_number', '1234567890'], ['bank_account', '62001234417'], ['salary', '32000.00'], ['employee_id', 'e-1'], ['user_sub', 'sub-x'],
      ['retain_until', '2030-01-01'], ['list_key', 'ACTIVE#a#b'], ['version', 9], ['tenant_id', B], ['manager_id', OLD_MGR], ['job_title', 'Boss'], ['manager_name', 'X'], ['department', 'Y'], ['location', 'Z'], ['work_type', 'W'], ['due', 'DUE'], ['origin', 'app'], ['kind', 'SECURE'], ['pk', 'x'],
      ['salary_alt', { ct: 'YWJj' }], ['bank_hash', 'x'], ['bank_account', { ct: 'YWJj', last4: '4417' }], ['salary', { ct: 'YWJj' }], ['job', { job_title: 'Boss' }], ['set', { phone: '082 555 0199' }], ['address.line1', 'x'], ['emergency_contact.0.name', 'x'], ['phone.value', 'x'], ['__proto__', 'x'], ['', 'x'], ['Phone', '082 555 0199'], ['phone ', '082 555 0199'],
    ];
    for (const [k, v] of unknown) {
      const r = upd(edit({ phone: '082 555 0199', [k]: v }), { rows });
      expect.soft([r.status, r.body, r.dynamo.length, r.kms.length], `a set holding ${JSON.stringify(k)}: 400 Unknown field, no read`).toEqual([400, { error: 'Unknown field' }, 0, 0]);
    }
    const shapes: [string, unknown][] = [
      ['an empty set', edit({})], ['no set', { expected_version: 4 }], ['set a list', { expected_version: 4, set: [] }], ['set null', { expected_version: 4, set: null }], ['set text', { expected_version: 4, set: 'phone' }],
      ['an extra key', { ...edit({ phone: '082 555 0199' }), extra: 1 }], ['a company', { ...edit({ phone: '082 555 0199' }), tenant_id: A }], ['a list body', [edit({ phone: '082 555 0199' })]], ['text', '"hello"'], ['null', 'null'], ['bad JSON', '{"set":'],
    ];
    for (const [what, body] of shapes) {
      const r = upd(body, { rows });
      expect.soft([r.status, r.body, r.dynamo.length], `${what}: 400 Unknown field, no read`).toEqual([400, { error: 'Unknown field' }, 0]);
    }
    const noBody = call({ route: 'update', who: 'hrA' }, { rows });
    expect.soft([noBody.status, noBody.body, noBody.dynamo.length], 'no body: 400 Unknown field, no read').toEqual([400, { error: 'Unknown field' }, 0]);
    // null clears the seven optional fields, one at a time.
    for (const f of ['preferred_name', 'date_of_birth', 'staff_number', 'phone', 'personal_email', 'address', 'emergency_contact']) {
      const r = upd(edit({ [f]: null }), { rows });
      expect.soft([r.status, r.body.changed], `null clears ${f} (${asJson(r)})`).toEqual([200, [f]]);
      expect.soft(profileOf(r)?.[f] ?? null, `${f} reads back as nothing`).toBeNull();
    }
    for (const f of ['first_name', 'last_name']) {
      const r = upd(edit({ [f]: null }), { rows });
      expect.soft([r.status, r.body, noWrite(r)], `null for ${f}: 400 BAD_VALUE with the field name, nothing written`).toEqual([400, { error: 'BAD_VALUE', field: f }, true]);
    }
    // expected_version and replace, on both routes: BAD_VALUE with the field name before any read.
    for (const v of [undefined, 0, -1, 1.5, '4', null, true, [4], {}]) {
      const body = v === undefined ? { set: { phone: '082 555 0199' } } : { expected_version: v, set: { phone: '082 555 0199' } };
      const u = upd(body, { rows });
      expect.soft([u.status, u.body, u.dynamo.length], `update: expected_version ${JSON.stringify(v)} is BAD_VALUE, no read`).toEqual([400, { error: 'BAD_VALUE', field: 'expected_version' }, 0]);
      const c = chg(v === undefined ? { effective_from: TODAY, reason: 'Other', job: { department: 'Ops' } } : { ...change(), expected_version: v }, { rows });
      expect.soft([c.status, c.body, c.dynamo.length], `job: expected_version ${JSON.stringify(v)} is BAD_VALUE, no read`).toEqual([400, { error: 'BAD_VALUE', field: 'expected_version' }, 0]);
    }
    for (const v of ['yes', 1, 0, null, 'true', [], {}]) {
      const c = chg({ ...change(), replace: v }, { rows });
      expect.soft([c.status, c.body, c.dynamo.length], `job: replace ${JSON.stringify(v)} is BAD_VALUE, no read`).toEqual([400, { error: 'BAD_VALUE', field: 'replace' }, 0]);
    }
    for (const v of [true, false]) expect.soft(chg({ ...change(), replace: v }, { rows }).status, `replace ${v} is a boolean and is accepted`).toBe(200);
  });

  test('AC-4 Edit, the checks: phone, personal email, address, emergency contacts (0 to 2), names, date of birth and staff number refuse what the rules refuse, with the field name only (never the value, in the answer or a log); a value equal to the stored one is dropped; nothing left is NOTHING_CHANGED', async ({}, testInfo) => {
    once(testInfo);
    const rows = person();
    const ok = (set: Record<string, unknown>, w: any = { rows }) => upd(edit(set), w);
    const bad: Record<string, unknown[]> = {
      phone: ['abc', '12345678', '1234567890123456', '082-555-0199', '+', '', '   ', 5, ['082 555 0199'], '082 555 0199 ext 1', '++27825550199'],
      personal_email: ['x@', 'a b@c.example', '@c.example', 'plain', '', 5],
      address: ['', '   ', 'x'.repeat(201), 5, ['a']],
      emergency_contact: [
        [{}, {}, {}], 'x', 5, [{ relationship: 'Mother', phone: '084 555 0101' }], [{ name: '', phone: '084 555 0101' }], [{ name: 'N'.repeat(101), phone: '084 555 0101' }],
        [{ name: 'A', phone: '084 555 0101' }, { name: 'B', phone: '084 555 0102' }, { name: 'C', phone: '084 555 0103' }], [{ name: 'Z', relationship: 'R'.repeat(51), phone: '084 555 0101' }], [{ name: 'Z', phone: 'abc' }], [{ name: 'Z' }], ['Zodwa'], [null],
      ],
      first_name: ['', '   ', 'x'.repeat(101), 'A\u0007B', 5, ['A']], last_name: ['', '   ', 'x'.repeat(101), 'A\nB', 5],
      preferred_name: ['', '   ', 'x'.repeat(101), 'A\u0000B', 5],
      date_of_birth: ['not a date', '1899-12-31', '2026-12-13', '2026-02-30', '94-07-14', 19940714, '2026-13-01', ''],
      staff_number: ['x'.repeat(31), 'bad!', 'a_b', '', '   ', 5],
    };
    for (const [field, values] of Object.entries(bad)) {
      for (const v of values) {
        const r = ok({ [field]: v });
        expect.soft([r.status, r.body, noWrite(r)], `${field} = ${JSON.stringify(v).slice(0, 40)}: 400 BAD_VALUE with the field name, nothing written`).toEqual([400, { error: 'BAD_VALUE', field }, true]);
        const text = `${r.raw}\n${r.logs.join('\n')}`;
        const shown = typeof v === 'string' ? v.trim() : '';
        if (shown.length >= 3 && !/^[a-z_]+$/.test(shown)) expect.soft(text.includes(shown.slice(0, 40)), `${field}: the value is not in the answer or a log line`).toBe(false);
      }
    }
    const good: [string, unknown, unknown][] = [
      ['phone', ' +27 82 555 0199 ', '+27 82 555 0199'], ['phone', '082 555 0199', '082 555 0199'], ['phone', '123456789', '123456789'], ['phone', '123456789012345', '123456789012345'],
      ['personal_email', ' ani@mail.example ', 'ani@mail.example'], ['address', ` ${'y'.repeat(200)} `, 'y'.repeat(200)],
      ['emergency_contact', [], []], ['emergency_contact', [{ name: 'Zodwa', relationship: 'Mother', phone: '084 555 0101' }, { name: 'Sipho', relationship: '', phone: '083 555 0100' }], [{ name: 'Zodwa', relationship: 'Mother', phone: '084 555 0101' }, { name: 'Sipho', relationship: '', phone: '083 555 0100' }]],
      ['first_name', ' Anele ', 'Anele'], ['last_name', 'x'.repeat(100), 'x'.repeat(100)], ['preferred_name', 'Ani', 'Ani'],
      ['date_of_birth', '1900-01-01', '1900-01-01'], ['date_of_birth', TODAY, TODAY], ['staff_number', 'SB/0042-A.1 x', 'SB/0042-A.1 x'], ['staff_number', 'x'.repeat(30), 'x'.repeat(30)],
    ];
    for (const [field, v, stored] of good) {
      const r = ok({ [field]: v });
      expect.soft([r.status, profileOf(r)?.[field]], `${field} = ${JSON.stringify(v).slice(0, 30)} is accepted and stored trimmed (${asJson(r)})`).toEqual([200, stored]);
    }
    // A relationship may be missing; a contact holds only its three keys.
    const noRel = ok({ emergency_contact: [{ name: 'Zodwa', phone: '084 555 0101' }] });
    expect.soft([noRel.status, Object.keys(profileOf(noRel)?.emergency_contact?.[0] ?? {}).every((k) => ['name', 'relationship', 'phone'].includes(k))], 'a contact with no relationship is accepted, and holds only name, relationship and phone').toEqual([200, true]);
    // The edge of today is the UTC+2 date (the dev run at 22:30 UTC on 12 Dec is already 13 Dec).
    const late = { rows, now: '2026-12-12T22:30:00.000Z' };
    expect.soft(ok({ date_of_birth: '2026-12-13' }, late).status, 'at 22:30 UTC the date of birth may be the next calendar day (UTC+2)').toBe(200);
    expect.soft(ok({ date_of_birth: '2026-12-14' }, late).status, 'but not the day after').toBe(400);
    // Equal to the stored value is dropped.
    const one = ok({ phone: ' 082 555 0147 ', preferred_name: 'Ani' });
    expect.soft([one.status, one.body.changed, histOf(one).map((h) => h.field)], 'a value equal to the stored one (after trimming) is dropped: only the other changes and one history line').toEqual([200, ['preferred_name'], ['preferred_name']]);
    for (const set of [{ phone: '082 555 0147' }, { phone: '082 555 0147', first_name: 'Thandiwe', address: '12 Long Street, Cape Town', emergency_contact: FULL.emergency_contact }, { preferred_name: 'Thandi' }]) {
      const r = ok(set);
      expect.soft([r.status, r.body, noWrite(r)], `nothing changed ${JSON.stringify(Object.keys(set))}: 400 NOTHING_CHANGED, nothing written`).toEqual([400, { error: 'NOTHING_CHANGED' }, true]);
    }
    // Clearing what is not held is no change either.
    const clearMissing = ok({ preferred_name: null }, { rows: person({ extra: { preferred_name: undefined } }) });
    expect.soft([clearMissing.status, clearMissing.body], 'clearing a field that holds nothing is NOTHING_CHANGED').toEqual([400, { error: 'NOTHING_CHANGED' }]);
  });

  test('AC-5 Edit, the write: one transaction (the PROFILE guarded by company and version, version + 1, origin hr, changed_by = the sub, only the given fields; one HIST line per changed field with old, new and changed_by_name); a name change also sets list_key from the final names and nothing else moves; a moved version is 409 CHANGED with no HIST; two saves of one version: exactly one 200; the answer and the no-store header', async ({}, testInfo) => {
    once(testInfo);
    const rows = person();
    const r = upd(edit({ phone: '082 555 0199', preferred_name: null, address: '1 Short Road, Pretoria' }), { rows }, 'hrANamed');
    expect(r.status, asJson(r)).toBe(200);
    expect.soft(r.body, 'the answer is { version, changed }').toMatchObject({ version: 5 });
    expect.soft(same(r.body.changed, ['phone', 'preferred_name', 'address']), 'changed names the three fields').toBe(true);
    expect.soft(Object.keys(r.body).sort(), 'and nothing else').toEqual(['changed', 'version']);
    expect.soft(r.headers['cache-control'], 'no-store').toBe('no-store');
    const t = tx(r);
    const prof = t.filter((x) => x.sk === 'PROFILE');
    expect.soft(t.map((x) => x.op).filter((o) => o !== 'Put' && o !== 'Update'), 'only Puts and one Update: no delete, no check').toEqual([]);
    expect.soft([prof.length, prof[0]?.op], 'exactly one write to the PROFILE, an Update').toEqual([1, 'Update']);
    expect.soft(prof[0]!.cond, 'guarded by the company').toMatch(/tenant_id\s*=\s*:\w+/);
    expect.soft(prof[0]!.cond, 'and by the version').toMatch(/(#\w+|version)\s*=\s*:\w+/);
    expect.soft(JSON.stringify(prof[0]!.values), 'the guard holds the version read (4) and the new version is 5').toMatch(/"N":"4"[\s\S]*"N":"5"|"N":"5"[\s\S]*"N":"4"/);
    expect.soft(t.filter((x) => x.op === 'Put' && !x.sk.startsWith('HIST#')).length, 'every Put is a HIST line').toBe(0);
    const p = profileOf(r)!;
    const was = profileOf({ ...r, tables: { [TABLE]: rows } } as Run)!;
    expect.soft([p.version, p.origin, p.changed_by, p.phone, p.address], 'version 5, origin hr, changed_by the sub, the new values').toEqual([5, 'hr', HR_SUB, '082 555 0199', '1 Short Road, Pretoria']);
    expect.soft(p.preferred_name ?? null, 'a cleared field is gone').toBeNull();
    const untouched = Object.keys(was).filter((k) => !['version', 'origin', 'changed_by', 'changed_at', 'phone', 'address', 'preferred_name'].includes(k));
    expect.soft(untouched.filter((k) => JSON.stringify(p[k]) !== JSON.stringify(was[k])), 'no other attribute of the PROFILE moved (no list_key, mgr_key, due, job copy, status)').toEqual([]);
    expect.soft(Object.keys(p).filter((k) => !(k in was) && !['version', 'origin', 'changed_by', 'changed_at'].includes(k)), 'and none was added').toEqual([]);
    const h = histOf(r);
    expect.soft(h.map((x) => x.field).sort(), 'one HIST line per changed field').toEqual(['address', 'phone', 'preferred_name']);
    expect.soft(h.find((x) => x.field === 'phone'), 'phone: old, new, who').toMatchObject({ old: '082 555 0147', new: '082 555 0199', changed_by_name: 'Naledi Sithole', changed_by: HR_SUB, origin: 'hr' });
    expect.soft(h.find((x) => x.field === 'preferred_name'), 'a cleared field: old held, nothing new').toMatchObject({ old: 'Thandi' });
    expect.soft(h.find((x) => x.field === 'preferred_name')?.new ?? null, 'cleared reads null').toBeNull();
    expect.soft(h.every((x) => x.sk.startsWith(`HIST#`) && x.pk === key(P1.id) && x.tenant_id === A), 'each HIST line is in the person\'s partition and company').toBe(true);
    const unnamed = upd(edit({ phone: '082 555 0198' }), { rows }, 'hrANoName');
    expect.soft(histOf(unnamed)[0]?.changed_by_name, 'with no given and family name the token\'s email is the name').toBe('noname@company-a.example');
    // A name changes the list key from the final names; a preferred name does not.
    const named = upd(edit({ first_name: 'Anele' }), { rows });
    expect.soft(profileOf(named)?.list_key, 'first name only: ACTIVE#mokoena#anele').toBe('ACTIVE#mokoena#anele');
    const both = upd(edit({ first_name: 'Anele', last_name: 'ZULU' }), { rows });
    expect.soft(profileOf(both)?.list_key, 'both names: lower-cased final names').toBe('ACTIVE#zulu#anele');
    const lastOnly = upd(edit({ last_name: 'Zulu' }), { rows: person({ status: 'ON_NOTICE', extra: { list_key: 'ON_NOTICE#mokoena#thandiwe' } }) });
    expect.soft(profileOf(lastOnly)?.list_key, 'the status part of the key is the person\'s own').toBe('ON_NOTICE#zulu#thandiwe');
    const pref = upd(edit({ preferred_name: 'Ani' }), { rows });
    expect.soft(profileOf(pref)?.list_key, 'a preferred name leaves the list key alone').toBe('ACTIVE#mokoena#thandiwe');
    // The version moved.
    const stale = upd(edit({ phone: '082 555 0199' }, 3), { rows });
    expect.soft([stale.status, stale.body, noWrite(stale) || histOf(stale).length === 0], 'an older version: 409 CHANGED, no HIST').toEqual([409, { error: 'CHANGED' }, true]);
    expect.soft(JSON.stringify(rowsOf(stale)), 'the table is as it was').toBe(JSON.stringify(rows));
    const clash = upd(edit({ phone: '082 555 0199' }), { rows, clashBeforeTransact: { table: TABLE, key: { pk: av(key(P1.id)), sk: av('PROFILE') }, times: 1 } });
    expect.soft([clash.status, clash.body], 'another save lands between the read and the write: the guard refuses it, 409 CHANGED').toEqual([409, { error: 'CHANGED' }]);
    expect.soft(histOf(clash).length, 'and no HIST line is written').toBe(0);
    expect.soft(profileOf(clash)?.phone, 'nor the phone').toBe('082 555 0147');
    // Two saves of one version: exactly one wins.
    const first = upd(edit({ phone: '082 555 0111' }), { rows });
    const second = upd(edit({ address: '9 Other Road' }), { rows: rowsOf(first) });
    expect.soft([first.status, second.status, second.body], 'two saves of version 4 one after the other: 200 then 409 CHANGED').toEqual([200, 409, { error: 'CHANGED' }]);
    expect.soft(profileOf(second)?.address, 'the second save changed nothing').toBe('12 Long Street, Cape Town');
    // Other failure.
    const failing = upd(edit({ phone: '082 555 0199' }), { rows, fail: { service: 'dynamodb', ops: ['TransactWriteItems'], message: 'boom 082 555 0199 secret' } });
    expect.soft([failing.status, failing.body], 'a failed write: 500 with exactly Something went wrong').toEqual([500, FAILED]);
    expect.soft(`${failing.raw}${failing.logs.join('')}`.includes('boom') || `${failing.raw}`.includes('082 555'), 'the error\'s words and the values are not in the answer').toBe(false);
    expect.soft(JSON.stringify(rowsOf(failing)), 'nothing written').toBe(JSON.stringify(rows));
    // Logs: field names and counts only.
    const lines = logsNamed(r, 'PERSON_UPDATED');
    expect.soft(lines.length, 'one PERSON_UPDATED line').toBe(1);
    expect.soft(JSON.stringify(lines), 'with the field names').toMatch(/phone/);
    expect.soft(leaks(r, ['Naledi', 'Sithole', '1 Short Road', '082 555 0199']), 'no value, name or sub in the answer or any log line').toEqual([]);
    expect.soft(r.logs.join('\n').includes(HR_SUB), 'nor the sub').toBe(false);
  });

  // ------------------------------------------------------------ Change job

  test('AC-6 Change job, the call: reason outside the four (Hire, Correction) refused; job_title null refused and the other four null accepted; lengths; salary currency, one or two amounts, a repeated period and the amount forms; neither job nor salary, and a job equal to its starting line, are NOTHING_CHANGED; extra keys are Unknown field', async ({}, testInfo) => {
    once(testInfo);
    const rows = person({ extra: { manager_id: OLD_MGR }, lines: [job(P1, '2026-06-01', { title: 'Senior Consultant', reason: 'Promotion', manager: OLD_MGR, managerName: 'Pieter van Wyk', location: 'Cape Town', workType: 'Full time' })] });
    const go = (b: Record<string, unknown>) => chg({ expected_version: 4, effective_from: TODAY, reason: 'Other', ...b }, { rows });
    const field = (r: Run) => r.body?.field as string | undefined;
    for (const reason of ['Hire', 'Correction', 'promotion', 'Raise', '', null, 5, ['Other']]) {
      const r = go({ job: { department: 'Ops' }, reason });
      expect.soft([r.status, r.body.error, field(r), noWrite(r)], `reason ${JSON.stringify(reason)}: 400 BAD_VALUE naming reason, nothing written`).toEqual([400, 'BAD_VALUE', 'reason', true]);
    }
    for (const reason of ['Promotion', 'Transfer', 'Pay change', 'Other']) expect.soft(go({ job: { department: 'Ops' }, reason }).status, `reason ${reason} is accepted`).toBe(200);
    // Job: null is allowed for four fields and never for the title.
    const nullTitle = go({ job: { job_title: null } });
    expect.soft([nullTitle.status, nullTitle.body.error, field(nullTitle)], 'job_title null: 400 BAD_VALUE naming job_title').toEqual([400, 'BAD_VALUE', 'job_title']);
    for (const k of ['department', 'manager_id', 'location', 'work_type']) {
      const r = go({ job: { [k]: null } });
      expect.soft(r.status, `${k} null clears it (${asJson(r)})`).toBe(200);
      const line = itemsAs(r, 'JOB').find((j) => j.effective_from === TODAY);
      expect.soft(line?.[k] ?? null, `${k} is empty on the new line`).toBeNull();
    }
    const lengths: [string, string, number][] = [['job_title', 'T', 120], ['department', 'D', 120], ['location', 'L', 120], ['work_type', 'W', 60]];
    for (const [k, c, max] of lengths) {
      expect.soft(go({ job: { [k]: c.repeat(max) } }).status, `${k} of ${max} characters is accepted`).toBe(200);
      for (const v of [c.repeat(max + 1), '', '   ', 5, ['x'], `${c}\u0007${c}`]) {
        const r = go({ job: { [k]: v } });
        expect.soft([r.status, r.body.error, field(r), noWrite(r)], `${k} = ${JSON.stringify(v).slice(0, 20)}: BAD_VALUE naming ${k}, nothing written`).toEqual([400, 'BAD_VALUE', k, true]);
      }
    }
    for (const v of ['', 5, ['x'], 'a#b', 'a b']) {
      const r = go({ job: { manager_id: v } });
      expect.soft([r.status, r.body.error, field(r)], `manager_id = ${JSON.stringify(v)}: BAD_VALUE naming manager_id`).toEqual([400, 'BAD_VALUE', 'manager_id']);
    }
    // Salary.
    const sal = (s: unknown) => go({ job: undefined, salary: s });
    const amount = (value: unknown, period = 'month') => ({ currency: 'ZAR', amounts: [{ period, value }] });
    for (const c of ['zar', 'ZA', 'ZARR', 'Z1R', '', 5, null]) {
      const r = sal({ currency: c, amounts: [{ period: 'month', value: '100.00' }] });
      expect.soft([r.status, r.body.error, /currency|salary|amounts/.test(String(field(r))), noWrite(r)], `currency ${JSON.stringify(c)}: BAD_VALUE, nothing written`).toEqual([400, 'BAD_VALUE', true, true]);
    }
    const badAmounts: [string, unknown][] = [
      ['no amounts', []], ['three amounts', [{ period: 'month', value: '1' }, { period: 'annum', value: '2' }, { period: 'month', value: '3' }]],
      ['a repeated period', [{ period: 'month', value: '1.00' }, { period: 'month', value: '2.00' }]], ['not a list', { period: 'month', value: '1' }], ['a period of none', [{ period: 'week', value: '1' }]],
      ['no period', [{ value: '1' }]], ['no value', [{ period: 'month' }]], 
      ...['0', '0.00', '-5', '12a', '1.234', '12345678901', '', ' 5', '5 ', '1,000', '.5', '5.', '1e3', 'NaN', '٣'].map((v) => [`value ${JSON.stringify(v)}`, [{ period: 'month', value: v }]] as [string, unknown]),
      ['a number value', [{ period: 'month', value: 32000 }]], ['a null value', [{ period: 'month', value: null }]],
    ];
    for (const [what, a] of badAmounts) {
      const r = sal({ currency: 'ZAR', amounts: a });
      expect.soft([r.status, r.body.error, /amounts|salary/.test(String(field(r))), noWrite(r), r.kms.length], `${what}: BAD_VALUE, nothing written, nothing encrypted`).toEqual([400, 'BAD_VALUE', true, true, 0]);
    }
    for (const v of ['0.01', '1', '9999999999', '9999999999.99', '0050.5']) expect.soft(sal(amount(v)).status, `amount ${v} is accepted`).toBe(200);
    expect.soft(sal({ currency: 'ZAR', amounts: [{ period: 'annum', value: '10.00' }, { period: 'month', value: '1.00' }] }).status, 'two figures in either order are accepted').toBe(200);
    const extraKey = sal({ currency: 'ZAR', amounts: [{ period: 'month', value: '1', note: 'x' }] });
    expect.soft([extraKey.status, noWrite(extraKey)], 'an extra key inside an amount: 400, nothing written').toEqual([400, true]);
    for (const [what, s] of [['an extra key', { ...amount('1'), note: 'x' }], ['a list', []], ['text', 'ZAR'], ['null', null]] as const) {
      const r = sal(s);
      expect.soft([r.status, noWrite(r)], `salary as ${what}: 400, nothing written (${asJson(r)})`).toEqual([400, true]);
    }
    // Nothing to change.
    for (const [what, b] of [['no job and no salary', { job: undefined }], ['an empty job', { job: {} }], ['a job equal to its starting line', { job: { job_title: 'Senior Consultant', department: 'Sales', manager_id: OLD_MGR, location: 'Cape Town', work_type: 'Full time' } }], ['one key equal', { job: { department: 'Sales' } }]] as const) {
      const r = go(b as any);
      expect.soft([r.status, r.body, noWrite(r), r.kms.length], `${what}: 400 NOTHING_CHANGED, nothing written`).toEqual([400, { error: 'NOTHING_CHANGED' }, true, 0]);
    }
    // Extra keys.
    for (const [what, b] of [['a top-level key', { foo: 1 }], ['a company', { tenant_id: B }], ['person_id', { person_id: 'x' }], ['a job key', { job: { department: 'Ops', salary: '1' } }], ['manager_name in job', { job: { manager_name: 'X' } }], ['effective_to in job', { job: { effective_to: TODAY } }], ['a salary key', { salary: { ...amount('1'), approved_by: 'x' } }], ['salary_alt', { salary: { ...amount('1'), salary_alt: '2' } }]] as const) {
      const r = go(b as any);
      expect.soft([r.status, r.body, noWrite(r)], `${what}: 400 Unknown field, nothing written`).toEqual([400, { error: 'Unknown field' }, true]);
    }
    expect.soft(go({ effective_from: 'tomorrow' }).status, 'a date that is no date is a 400').toBe(400);
    expect.soft(go({ effective_from: '2026-02-30', job: { department: 'Ops' } }).status, 'so is 30 February').toBe(400);
    const bad = go({ job: { department: 'Secret-Dept-Name' + 'x'.repeat(130) } });
    expect.soft(`${bad.raw}${bad.logs.join('')}`.includes('Secret-Dept-Name'), 'a refused value is not in the answer or a log line').toBe(false);
  });

  test('AC-7 Change job, dates: today, three months back to the day and a year ahead are accepted; one day older needs the owner (403 NEEDS_OWNER; the owner may); one day past a year is 400 TOO_FAR; before the first line is 400 BEFORE_START; the month-end clamps; a call at 22:30 UTC is already the next calendar day', async ({}, testInfo) => {
    once(testInfo);
    const at = (iso: string) => ({ now: iso });
    const lines = [job(P1, '2020-01-01', { title: 'Consultant', reason: 'Hire' })];
    // Child lock nh-376.1 (NH-376 D-376.17a): Change job keeps to the open employment, so this person's employment starts with its only line (2020).
    const rows = person({ lines, extra: { open_employment: 'EMP#2020-01-01' } });
    const go = (date: string, w: any = {}, who: any = 'hrA', b: Record<string, unknown> = {}) => chg({ expected_version: 4, effective_from: date, reason: 'Other', job: { department: 'Ops' }, ...b }, { rows, ...w }, who);
    const edgeOk = (date: string, w: any, label: string) => expect.soft(go(date, w).status, `${label}: ${date} is accepted`).toBe(200);
    const needs = (date: string, w: any, label: string) => {
      const r = go(date, w);
      expect.soft([r.status, r.body, noWrite(r)], `${label}: ${date} is 403 NEEDS_OWNER, nothing written`).toEqual([403, { error: 'NEEDS_OWNER' }, true]);
      expect.soft(go(date, w, 'ownerA').status, `${label}: the owner may date it ${date}`).toBe(200);
      expect.soft(go(date, w, 'oldOwnerA').status, `${label}: the old TalentFlowAdmin group counts as the owner`).toBe(200);
    };
    // Friday 12 Dec 2026, 10:00 in South Africa.
    edgeOk(TODAY, at('2026-12-12T08:00:00.000Z'), 'today');
    edgeOk('2026-09-12', at('2026-12-12T08:00:00.000Z'), 'three months back to the day');
    needs('2026-09-11', at('2026-12-12T08:00:00.000Z'), 'one day older');
    edgeOk('2027-12-12', at('2026-12-12T08:00:00.000Z'), 'a year ahead to the day');
    const far = go('2027-12-13');
    expect.soft([far.status, far.body, noWrite(far)], 'one day past a year ahead: 400 TOO_FAR, nothing written').toEqual([400, { error: 'TOO_FAR' }, true]);
    expect.soft(go('2027-12-13', {}, 'ownerA').status, 'TOO_FAR holds for the owner too').toBe(400);
    // Month-end clamps. A run on 31 May: three months back is "31 Feb": 28 Feb, or 29 Feb in a leap year.
    edgeOk('2026-02-28', at('2026-05-31T08:00:00.000Z'), 'a run on 31 May 2026');
    needs('2026-02-27', at('2026-05-31T08:00:00.000Z'), 'a run on 31 May 2026');
    edgeOk('2028-02-29', at('2028-05-31T08:00:00.000Z'), 'a run on 31 May 2028 (leap year)');
    needs('2028-02-28', at('2028-05-31T08:00:00.000Z'), 'a run on 31 May 2028 (leap year)');
    edgeOk('2026-08-30', at('2026-11-30T08:00:00.000Z'), 'a run on 30 Nov 2026');
    needs('2026-08-29', at('2026-11-30T08:00:00.000Z'), 'a run on 30 Nov 2026');
    // A run on 29 Feb: a year ahead is 28 Feb of the next year.
    edgeOk('2029-02-28', at('2028-02-29T08:00:00.000Z'), 'a run on 29 Feb 2028, a year ahead');
    const farLeap = go('2029-03-01', at('2028-02-29T08:00:00.000Z'));
    expect.soft([farLeap.status, farLeap.body], 'a run on 29 Feb 2028: 1 Mar 2029 is past a year').toEqual([400, { error: 'TOO_FAR' }]);
    // Before the first line (a recent hire).
    const recent = person({ lines: [job(P1, '2026-12-01', { title: 'Consultant', reason: 'Hire' })] });
    const before = chg({ expected_version: 4, effective_from: '2026-11-30', reason: 'Other', job: { department: 'Ops' } }, { rows: recent });
    expect.soft([before.status, before.body, noWrite(before)], 'a date before the first line: 400 BEFORE_START, nothing written').toEqual([400, { error: 'BEFORE_START' }, true]);
    expect.soft(chg({ expected_version: 4, effective_from: '2026-12-01', reason: 'Other', job: { department: 'Ops' } }, { rows: recent }).status, 'on the first line\'s date it is the same-date case, not BEFORE_START').toBe(409);
    const older = chg({ expected_version: 4, effective_from: '2019-12-31', reason: 'Other', job: { department: 'Ops' } }, { rows }, 'ownerA');
    expect.soft([older.status, older.body], 'the owner dating a change before the first line: BEFORE_START').toEqual([400, { error: 'BEFORE_START' }]);
    // 22:30 UTC is 00:30 the next day in South Africa.
    const late = at('2026-12-12T22:30:00.000Z');
    const todayLate = go('2026-12-13', late);
    expect.soft(todayLate.status, 'at 22:30 UTC the 13th is today').toBe(200);
    expect.soft(profileOf(todayLate)?.department, 'and it is the line in force: the header copy moves').toBe('Ops');
    const early = at('2026-12-12T21:59:00.000Z');
    const tomorrowEarly = go('2026-12-13', early);
    expect.soft(itemsAs(tomorrowEarly, 'JOB').find((j) => j.effective_from === '2026-12-13')?.due, 'at 21:59 UTC the 13th is still tomorrow: a due key').toBe('DUE');
    expect.soft(profileOf(tomorrowEarly)?.department, 'and the header copy does not move').toBe('Sales');
  });

  test('AC-8 Change job, the lines: for each case the one transaction holds exactly the items and HIST lines of the card (up to 10 items), the right effective_to values, the header copy only for the line in force, and never a delete', async ({}, testInfo) => {
    once(testInfo);
    const L1 = job(P1, '2026-08-01', { title: 'Consultant', to: '2026-10-14', reason: 'Hire' });
    const L2 = job(P1, '2026-10-15', { title: 'Senior Consultant', reason: 'Promotion' });
    const two = person({ lines: [L1, L2] });
    const body = (o: Record<string, unknown>) => ({ expected_version: 4, reason: 'Transfer', ...o });
    const kinds = (r: Run) => { const t = tx(r); const k = (op: string, p: string) => t.filter((x) => x.op === op && x.sk.startsWith(p)).length; return { job: k('Put', 'JOB#'), pay: k('Put', 'PAY#'), hist: k('Put', 'HIST#'), shorten: k('Update', 'JOB#'), profile: k('Update', 'PROFILE'), total: t.length, other: t.filter((x) => !['Put', 'Update'].includes(x.op)).length }; };
    const jobsOf = (r: Run) => itemsAs(r, 'JOB').sort((a, b) => (a.sk < b.sk ? -1 : 1));
    const copy = (r: Run) => { const p = profileOf(r)!; return { title: p.job_title, dept: p.department, mgr: p.manager_id, loc: p.location, wt: p.work_type, key: p.mgr_key }; };
    const origCopy = { title: 'Senior Consultant', dept: 'Sales', mgr: OLD_MGR, loc: 'Cape Town', wt: 'Full time', key: keysOfTenant(A) };

    // (a) a change dated today.
    const a = chg(body({ effective_from: TODAY, job: { job_title: 'Team Lead' } }), { rows: two });
    expect(a.status, asJson(a)).toBe(200);
    expect.soft(kinds(a), 'today: one JOB, one shortened line, the PROFILE, one HIST line, no pay').toEqual({ job: 1, pay: 0, hist: 1, shorten: 1, profile: 1, total: 4, other: 0 });
    const aj = jobsOf(a);
    expect.soft(aj.find((j) => j.sk === `JOB#${TODAY}#1`), 'the new line: its own key, the fields carried over, the reason, no end').toMatchObject({ effective_from: TODAY, job_title: 'Team Lead', department: 'Sales', manager_id: OLD_MGR, manager_name: 'Pieter van Wyk', location: 'Cape Town', work_type: 'Full time', reason: 'Transfer', tenant_id: A, origin: 'hr', changed_by: HR_SUB });
    expect.soft(aj.find((j) => j.sk === `JOB#${TODAY}#1`)?.effective_to, 'the new line is open').toBeUndefined();
    expect.soft(aj.find((j) => j.sk === 'JOB#2026-10-15#1')?.effective_to, 'the line before is closed the day before').toBe('2026-12-11');
    expect.soft(aj.find((j) => j.sk === 'JOB#2026-08-01#1')?.effective_to, 'the older line is untouched').toBe('2026-10-14');
    expect.soft(copy(a), 'the header copy and mgr_key follow it').toEqual({ ...origCopy, title: 'Team Lead' });
    expect.soft(profileOf(a)?.version, 'version + 1').toBe(5);
    expect.soft(histOf(a).map((h) => [h.field, h.old, h.new, h.changed_by_name]), 'HIST: the title, old and new').toEqual([['job_title', 'Senior Consultant', 'Team Lead', 'hr.caller@company-a.example']]);
    expect.soft(r2(a), 'no delete, no scan').toBe(true);

    // (b) a future change: the copy does not move; the line carries a due key; the line before is closed the day before.
    const b = chg(body({ effective_from: '2027-02-01', job: { job_title: 'Team Lead', department: 'Ops' } }), { rows: two });
    expect(b.status, asJson(b)).toBe(200);
    expect.soft(kinds(b), 'future: JOB, shortened line, PROFILE, two HIST lines').toEqual({ job: 1, pay: 0, hist: 2, shorten: 1, profile: 1, total: 5, other: 0 });
    const bl = jobsOf(b).find((j) => j.sk === 'JOB#2027-02-01#1')!;
    expect.soft([bl.due, String(bl.due_at).startsWith('2027-02-01#'), bl.job_title, bl.department], 'the future line carries due/due_at on its date').toEqual(['DUE', true, 'Team Lead', 'Ops']);
    expect.soft(jobsOf(b).find((j) => j.sk === 'JOB#2026-10-15#1')?.effective_to, 'the current line is closed the day before the new one').toBe('2027-01-31');
    expect.soft(copy(b), 'the header copy is untouched').toEqual(origCopy);
    expect.soft([profileOf(b)?.version, profileOf(b)?.origin], 'but the version moves (the page sees a change) and the origin is hr').toEqual([5, 'hr']);

    // (c) a back-dated insert between two lines.
    const c = chg(body({ effective_from: '2026-09-20', job: { job_title: 'Mid', department: 'Ops', location: 'Durban', work_type: 'Contractor' } }), { rows: two });
    expect(c.status, asJson(c)).toBe(200);
    expect.soft(kinds(c), 'between: JOB, shortened before-line, PROFILE, four HIST lines').toEqual({ job: 1, pay: 0, hist: 4, shorten: 1, profile: 1, total: 7, other: 0 });
    const cj = jobsOf(c);
    expect.soft(cj.find((j) => j.sk === 'JOB#2026-08-01#1')?.effective_to, 'the line before ends the day before the new one').toBe('2026-09-19');
    expect.soft(cj.find((j) => j.sk === 'JOB#2026-09-20#1')?.effective_to, 'the new line ends the day before the next line starts').toBe('2026-10-14');
    expect.soft(JSON.stringify(cj.find((j) => j.sk === 'JOB#2026-10-15#1')), 'the later line is not changed at all').toBe(JSON.stringify(jobsOf({ ...c, tables: { [TABLE]: two } } as Run).find((j) => j.sk === 'JOB#2026-10-15#1')));
    expect.soft(copy(c), 'the header copy is untouched').toEqual(origCopy);
    expect.soft(histOf(c).map((h) => h.field).sort(), 'HIST names the four fields').toEqual(['department', 'job_title', 'location', 'work_type']);

    // (d) back-dated after every line that is not later than today: it is the line in force.
    const d = chg(body({ effective_from: '2026-11-10', job: { job_title: 'Lead' } }), { rows: two });
    expect(d.status, asJson(d)).toBe(200);
    expect.soft(jobsOf(d).find((j) => j.sk === 'JOB#2026-10-15#1')?.effective_to, 'the line before ends the day before').toBe('2026-11-09');
    expect.soft(copy(d), 'the copy moves to it').toEqual({ ...origCopy, title: 'Lead' });

    // (e) a pay-only change: a JOB line repeating the fields, a PAY line, one HIST line "salary" with no values.
    const e = chg(body({ effective_from: TODAY, salary: { currency: 'ZAR', amounts: [{ period: 'month', value: '32000.00' }] } }), { rows: two });
    expect(e.status, asJson(e)).toBe(200);
    expect.soft(kinds(e), 'pay only: JOB, PAY, shortened line, PROFILE, one HIST line').toEqual({ job: 1, pay: 1, hist: 1, shorten: 1, profile: 1, total: 5, other: 0 });
    expect.soft(jobsOf(e).find((j) => j.sk === `JOB#${TODAY}#1`), 'the JOB line repeats the starting line').toMatchObject({ job_title: 'Senior Consultant', department: 'Sales', manager_id: OLD_MGR, manager_name: 'Pieter van Wyk', location: 'Cape Town', work_type: 'Full time', reason: 'Transfer' });
    const eh = histOf(e);
    expect.soft(eh.map((h) => [h.field, h.changed]), 'the HIST line is "salary", changed, with no values').toEqual([['salary', true]]);
    expect.soft(['old' in eh[0]!, 'new' in eh[0]!], 'no old, no new').toEqual([false, false]);
    expect.soft(copy(e), 'the copy is what it was').toEqual(origCopy);

    // (f) two figures, (g) one per annum, (h) one per month.
    const f = chg(body({ effective_from: TODAY, salary: { currency: 'ZAR', amounts: [{ period: 'annum', value: '384000.00' }, { period: 'month', value: '32000.00' }] } }), { rows: two });
    expect(f.status, asJson(f)).toBe(200);
    expect.soft(itemsAs(f, 'PAY')[0], 'month in salary, annum in salary_alt').toMatchObject({ sk: `PAY#${TODAY}`, effective_from: TODAY, currency: 'ZAR', period: 'month', period_alt: 'annum', reason: 'Transfer', salary: { ct: ct('3200000') }, salary_alt: { ct: ct('38400000') } });
    const g = chg(body({ effective_from: TODAY, salary: { currency: 'ZMW', amounts: [{ period: 'annum', value: '384000.00' }] } }), { rows: two });
    const gp = itemsAs(g, 'PAY')[0]!;
    expect.soft([gp.period, gp.salary, gp.currency, 'salary_alt' in gp, 'period_alt' in gp], 'one figure per annum: salary annum, no alt').toEqual(['annum', { ct: ct('38400000') }, 'ZMW', false, false]);
    const h = chg(body({ effective_from: TODAY, salary: { currency: 'ZAR', amounts: [{ period: 'month', value: '32000.00' }] } }), { rows: two });
    const hp = itemsAs(h, 'PAY')[0]!;
    expect.soft([hp.period, hp.salary, 'salary_alt' in hp, 'period_alt' in hp], 'one figure per month').toEqual(['month', { ct: ct('3200000') }, false, false]);

    // (i) the biggest case: a back-dated insert changing all five job fields and pay: 10 items.
    const mgr = manager({ id: M1.id, first: 'Mandla', last: 'Dube' });
    const big = chg(body({ effective_from: '2026-09-20', job: { job_title: 'Mid', department: 'Ops', manager_id: M1.id, location: 'Durban', work_type: 'Contractor' }, salary: { currency: 'ZAR', amounts: [{ period: 'month', value: '1.00' }, { period: 'annum', value: '12.00' }] } }), { rows: [...two, ...mgr] });
    expect(big.status, asJson(big)).toBe(200);
    expect.soft(kinds(big), 'ten items: JOB, PAY, shortened line, PROFILE, six HIST lines').toEqual({ job: 1, pay: 1, hist: 6, shorten: 1, profile: 1, total: 10, other: 0 });
    expect.soft(histOf(big).map((x) => x.field).sort(), 'HIST: five job fields (the manager as "manager") and salary').toEqual(['department', 'job_title', 'location', 'manager', 'salary', 'work_type']);
    expect.soft(histOf(big).find((x) => x.field === 'manager'), 'the manager line holds display names').toMatchObject({ old: 'Pieter van Wyk', new: 'Mandla Dube' });

    // (j) a person whose only line is in the future (not started yet).
    const FUT = job(P1, '2027-01-10', { title: 'Consultant', reason: 'Hire', due: true });
    const notStarted = person({ status: 'NEW', lines: [FUT], extra: { start_date: '2027-01-10', job_title: 'Consultant' } });
    const rep = chg(body({ effective_from: '2027-01-10', replace: true, job: { job_title: 'Senior' } }), { rows: notStarted });
    expect(rep.status, asJson(rep)).toBe(200);
    expect.soft([jobsOf(rep).length, copy(rep).title], 'the same-date replace changes the line and, it being the earliest, the copy').toEqual([1, 'Senior']);
    for (const [date, code] of [['2027-02-01', 'FUTURE_LINE_EXISTS'], ['2027-01-05', 'BEFORE_START'], [TODAY, 'BEFORE_START']] as const) {
      const r = chg(body({ effective_from: date, job: { job_title: 'Senior' } }), { rows: notStarted });
      expect.soft([r.status, r.body.error, noWrite(r)], `${date} on a person who starts 10 Jan: ${code}, nothing written`).toEqual([date === '2027-02-01' ? 409 : 400, code, true]);
    }
    expect.soft(r2(rep) && r2(b) && r2(big), 'no delete or scan in any case').toBe(true);

    function r2(r: Run) { return r.dynamo.every((x) => !/^(DeleteItem|BatchWriteItem|Scan)$/.test(String(x.op))) && transactions(r).flat().every((x: any) => !x.Delete); }
  });

  test('AC-9 Change job, same date, future and replace: the date of a JOB line, of a PAY line, or of both is 409 SAME_DATE with the right flags and no write; with replace: true the line is put over its own key with its own seq and starts from its own values; a second future JOB line and a second future PAY line are 409 FUTURE_LINE_EXISTS with the line and the date; replace on a date with no line is an ordinary change', async ({}, testInfo) => {
    once(testInfo);
    const L1 = job(P1, '2026-08-01', { title: 'Consultant', to: '2026-10-14', reason: 'Hire' });
    const L2 = job(P1, '2026-10-15', { title: 'Senior Consultant', reason: 'Promotion', seq: 2, dept: 'Ops' });
    const PL = pay(P1, '2026-11-01');
    const PL2 = pay(P1, '2026-10-15');
    const sal = { currency: 'ZAR', amounts: [{ period: 'month', value: '40000.00' }] };
    const body = (o: Record<string, unknown>) => ({ expected_version: 4, reason: 'Pay change', ...o });
    const rows = (...extra: Row[]) => person({ lines: [L1, L2], pays: extra });
    const flags = (r: Run) => [r.status, r.body, noWrite(r), r.kms.length];
    expect.soft(flags(chg(body({ effective_from: '2026-10-15', job: { department: 'Sales' } }), { rows: rows() })), 'the date of a JOB line').toEqual([409, { error: 'SAME_DATE', job: true, pay: false }, true, 0]);
    expect.soft(flags(chg(body({ effective_from: '2026-11-01', job: { department: 'Sales' }, salary: sal }), { rows: rows(PL) })), 'the date of a PAY line only, with a salary in the body').toEqual([409, { error: 'SAME_DATE', job: false, pay: true }, true, 0]);
    expect.soft(flags(chg(body({ effective_from: '2026-10-15', job: { department: 'Sales' }, salary: sal }), { rows: rows(PL2) })), 'the date of both').toEqual([409, { error: 'SAME_DATE', job: true, pay: true }, true, 0]);
    const noPayBody = chg(body({ effective_from: '2026-10-15', job: { department: 'Sales' } }), { rows: rows(PL2) });
    expect.soft(flags(noPayBody), 'a PAY line on the date but no salary in the body: the flag pay is false').toEqual([409, { error: 'SAME_DATE', job: true, pay: false }, true, 0]);
    expect.soft(noPayBody.headers['cache-control'], 'a refused Change job is no-store too').toBe('no-store');
    const foreign = { ...job(P1, '2027-02-01', { title: 'Planted', reason: 'Promotion', due: true }), tenant_id: av(B) };
    const withForeign = chg(body({ effective_from: '2027-03-01', job: { department: 'Sales' } }), { rows: [...rows(), foreign] });
    expect.soft([withForeign.status, withForeign.headers['cache-control']], 'a line of another company found in the partition is not a planned line of this person (so no FUTURE_LINE_EXISTS), and the answer is no-store').toEqual([200, 'no-store']);
    // replace: the line is put over its own key (seq 2), starting from its own values (department Ops, not the line before's Sales).
    const rep = chg(body({ effective_from: '2026-10-15', replace: true, job: { job_title: 'Principal' } }), { rows: rows() });
    expect(rep.status, asJson(rep)).toBe(200);
    const jobs = itemsAs(rep, 'JOB').map((j) => j.sk).sort();
    expect.soft(jobs, 'no new key: the line is put over JOB#2026-10-15#2').toEqual(['JOB#2026-08-01#1', 'JOB#2026-10-15#2']);
    expect.soft(itemsAs(rep, 'JOB').find((j) => j.sk === 'JOB#2026-10-15#2'), 'it starts from its own values').toMatchObject({ job_title: 'Principal', department: 'Ops', effective_from: '2026-10-15', reason: 'Pay change' });
    expect.soft(histOf(rep).map((h) => [h.field, h.old, h.new]), 'HIST is written against the replaced line\'s values').toEqual([['job_title', 'Senior Consultant', 'Principal']]);
    expect.soft(tx(rep).some((x) => x.op === 'Delete'), 'a replace is a Put, never a Delete').toBe(false);
    const sameValues = chg(body({ effective_from: '2026-10-15', replace: true, job: { department: 'Ops' } }), { rows: rows() });
    expect.soft([sameValues.status, sameValues.body], 'a replace that changes nothing is NOTHING_CHANGED').toEqual([400, { error: 'NOTHING_CHANGED' }]);
    const repPay = chg(body({ effective_from: '2026-10-15', replace: true, salary: sal }), { rows: rows(PL2) });
    expect(repPay.status, asJson(repPay)).toBe(200);
    expect.soft(itemsAs(repPay, 'PAY').map((p) => [p.sk, p.salary.ct]), 'a PAY line on the same date is replaced in place (one PAY item, the new figure)').toEqual([['PAY#2026-10-15', ct('4000000')]]);
    const repOnlyPay = chg(body({ effective_from: '2026-11-01', replace: true, job: { department: 'Sales' }, salary: sal }), { rows: rows(PL) });
    expect.soft([repOnlyPay.status, itemsAs(repOnlyPay, 'PAY').length, itemsAs(repOnlyPay, 'JOB').some((j) => j.sk === 'JOB#2026-11-01#1')], 'a PAY line alone on the date is replaced and the JOB line is new').toEqual([200, 1, true]);
    // Nothing special on a date with no line.
    const none = chg(body({ effective_from: '2026-11-20', replace: true, job: { department: 'Sales' } }), { rows: rows() });
    expect.soft([none.status, itemsAs(none, 'JOB').some((j) => j.sk === 'JOB#2026-11-20#1')], 'replace on a date with no line: an ordinary new line').toEqual([200, true]);
    // The future: one planned JOB line, one planned PAY line.
    const FUTJ = job(P1, '2027-01-10', { title: 'Principal', reason: 'Promotion', due: true });
    const base = [L1, L2, FUTJ];
    const secondJob = chg(body({ effective_from: '2027-02-01', job: { department: 'Sales' } }), { rows: person({ lines: base }) });
    expect.soft(flags(secondJob), 'a second future JOB line').toEqual([409, { error: 'FUTURE_LINE_EXISTS', line: 'job', effective_from: '2027-01-10' }, true, 0]);
    const sameFuture = chg(body({ effective_from: '2027-01-10', job: { department: 'Sales' } }), { rows: person({ lines: base }) });
    expect.soft([sameFuture.status, sameFuture.body.error], 'the date of the planned line is the same-date case').toEqual([409, 'SAME_DATE']);
    const changeFuture = chg(body({ effective_from: '2027-01-10', replace: true, job: { department: 'Legal' } }), { rows: person({ lines: base }) });
    expect.soft([changeFuture.status, itemsAs(changeFuture, 'JOB').filter((j) => j.effective_from === '2027-01-10').length], `choosing its own date with replace changes the planned line (still one) ${changeFuture.raw.slice(0, 200)}`).toEqual([200, 1]);
    const FUTP = pay(P1, '2027-03-01');
    const secondPay = chg(body({ effective_from: '2027-02-01', job: { department: 'Sales' }, salary: sal }), { rows: person({ lines: [L1, L2], pays: [FUTP] }) });
    expect.soft(flags(secondPay), 'a second future PAY line').toEqual([409, { error: 'FUTURE_LINE_EXISTS', line: 'pay', effective_from: '2027-03-01' }, true, 0]);
    const noPay = chg(body({ effective_from: '2027-02-01', job: { department: 'Sales' } }), { rows: person({ lines: [L1, L2], pays: [FUTP] }) });
    expect.soft(noPay.status, 'a planned pay line does not stop a change that carries no pay').toBe(200);
    const aFuture = chg(body({ effective_from: '2027-02-01', job: { department: 'Sales' } }), { rows: person({ lines: [L1, L2] }) });
    expect.soft(aFuture.status, 'the first future line is allowed').toBe(200);
  });

  test('AC-10 Change job, the manager: a manager of the same company (New, Active, On notice) is on the line and the copy with their display name; another company\'s person, a made-up id and a person planted in A\'s partition with B\'s company are MANAGER_NOT_FOUND; Left and Withdrawn are MANAGER_NOT_ACTIVE; themself and a chain back to them (2, 3, 10) are MANAGER_LOOP; no more than 10 manager reads are ever made', async ({}, testInfo) => {
    once(testInfo);
    const base = person();
    const go = (rows: Row[], managerId: string, w: any = {}) => chg({ expected_version: 4, effective_from: TODAY, reason: 'Transfer', job: { manager_id: managerId } }, { rows, ...w });
    const readsOfOthers = (r: Run) => r.dynamo.filter((c) => c.op === 'GetItem' && String(c.input?.Key?.pk?.S) !== key(P1.id)).length;
    for (const status of ['NEW', 'ACTIVE', 'ON_NOTICE']) {
      const r = go([...base, ...manager({ status })], M1.id);
      expect.soft(r.status, `a ${status} manager is accepted (${asJson(r)})`).toBe(200);
    }
    const ok = go([...base, ...manager({ first: 'Mandla', last: 'Dube' })], M1.id);
    const line = itemsAs(ok, 'JOB').find((j) => j.sk === `JOB#${TODAY}#1`)!;
    expect.soft([line.manager_id, line.manager_name], 'the line holds the id and the display name').toEqual([M1.id, 'Mandla Dube']);
    expect.soft([profileOf(ok)?.manager_id, profileOf(ok)?.manager_name, profileOf(ok)?.mgr_key], 'the copy holds them too, and mgr_key follows').toEqual([M1.id, 'Mandla Dube', `TENANT#${A}#MGR#${M1.id}`]);
    const pref = go([...base, ...manager({ first: 'Mandla', last: 'Dube', preferred: 'Mandy' })], M1.id);
    expect.soft(itemsAs(pref, 'JOB').find((j) => j.sk === `JOB#${TODAY}#1`)?.manager_name, 'the preferred name comes first').toBe('Mandy');
    expect.soft(histOf(ok).find((h) => h.field === 'manager'), 'HIST holds the two display names').toMatchObject({ old: 'Pieter van Wyk', new: 'Mandla Dube' });
    // Not found: another company's person, a made-up id, and a person of company B planted in A's partition.
    const theirs = manager({ id: M1.id, tenant: B });
    const planted = [{ ...manager({ id: M1.id })[0]!, tenant_id: av(B) }];
    for (const [what, rows, id] of [['another company\'s person', [...base, ...theirs], M1.id], ['a made-up id', base, pid(98)], ['a person of B inside A\'s partition', [...base, ...planted], M1.id]] as const) {
      const r = go([...rows], id);
      expect.soft([r.status, r.body, noWrite(r)], `${what}: 400 MANAGER_NOT_FOUND, nothing written`).toEqual([400, { error: 'MANAGER_NOT_FOUND' }, true]);
    }
    for (const status of ['LEFT', 'WITHDRAWN']) {
      const r = go([...base, ...manager({ status })], M1.id);
      expect.soft([r.status, r.body, noWrite(r)], `a ${status} manager: 400 MANAGER_NOT_ACTIVE, nothing written`).toEqual([400, { error: 'MANAGER_NOT_ACTIVE' }, true]);
    }
    // Loops.
    const self = go(base, P1.id);
    expect.soft([self.status, self.body, noWrite(self)], 'themself: MANAGER_LOOP').toEqual([400, { error: 'MANAGER_LOOP' }, true]);
    for (const n of [2, 3, 10]) {
      const chain: Row[] = [];
      for (let i = 1; i <= n; i++) chain.push(...manager({ id: pid(100 + i), first: `M${i}`, manager: i === n ? P1.id : pid(100 + i + 1) }));
      const r = go([...base, ...chain], pid(101));
      expect.soft([r.status, r.body, noWrite(r)], `a chain of ${n} that leads back: MANAGER_LOOP, nothing written`).toEqual([400, { error: 'MANAGER_LOOP' }, true]);
      expect.soft(readsOfOthers(r), `a chain of ${n}: at most 10 manager reads`).toBeLessThanOrEqual(10);
    }
    // A chain longer than the walk, that never leads back: at most 10 reads, and the change goes through.
    const longChain: Row[] = [];
    for (let i = 1; i <= 14; i++) longChain.push(...manager({ id: pid(200 + i), first: `L${i}`, manager: i === 14 ? undefined : pid(200 + i + 1) }));
    const long = go([...base, ...longChain], pid(201));
    expect.soft(long.status, `a long chain that does not lead back is accepted (${asJson(long)})`).toBe(200);
    expect.soft(readsOfOthers(long), 'and no more than 10 manager reads are made').toBeLessThanOrEqual(10);
    // A cycle among others is no loop for this person.
    const cycle = [...manager({ id: pid(301), manager: pid(302) }), ...manager({ id: pid(302), manager: pid(301) })];
    const cyc = go([...base, ...cycle], pid(301));
    expect.soft([cyc.status, readsOfOthers(cyc) <= 10], 'a cycle that does not include this person ends at the cap (accepted)').toEqual([200, true]);
    // Clearing the manager reads nothing about a manager.
    const clear = chg({ expected_version: 4, effective_from: TODAY, reason: 'Transfer', job: { manager_id: null } }, { rows: base });
    expect.soft([clear.status, readsOfOthers(clear), profileOf(clear)?.manager_id ?? null, profileOf(clear)?.mgr_key ?? null], 'No manager: nothing else read, the copy and mgr_key are gone').toEqual([200, 0, null, null]);
  });

  test('AC-11 Pay is encrypted and silent: each figure is encrypted by the Lambda with KeyId = KMS_KEY_ARN, from whole cents, no encryption context; the PAY item holds { ct } only (no plain digits, no last-4); a failed encrypt is 500 with nothing written; no answer, log line, HIST line, bus entry or error holds a figure, a ciphertext or an amount; approved_by only when the owner\'s yes was needed', async ({}, testInfo) => {
    once(testInfo);
    const rows = person();
    const cents: [string, string][] = [['32000.00', '3200000'], ['0.05', '5'], ['1250.5', '125050'], ['12', '1200'], ['0.5', '50'], ['9999999999.99', '999999999999'], ['0050.5', '5050'], ['100.10', '10010']];
    for (const [value, digits] of cents) {
      const r = chg({ expected_version: 4, effective_from: TODAY, reason: 'Pay change', salary: { currency: 'ZAR', amounts: [{ period: 'month', value }] } }, { rows });
      expect(r.status, `${value}: ${asJson(r)}`).toBe(200);
      expect.soft(r.kms.map((k) => [k.op, k.keyId, k.plain]), `${value}: one Encrypt, with the key from KMS_KEY_ARN, of ${digits}`).toEqual([['Encrypt', KEY_ARN, digits]]);
      expect.soft(r.kms.every((k) => !('context' in k) || k.context === undefined), `${value}: no encryption context`).toBe(true);
      const p = itemsAs(r, 'PAY')[0]!;
      expect.soft(p.salary, `${value}: the item holds { ct } and nothing else`).toEqual({ ct: ct(digits) });
    }
    const both = chg({ expected_version: 4, effective_from: TODAY, reason: 'Pay change', salary: { currency: 'ZAR', amounts: [{ period: 'month', value: '32000.00' }, { period: 'annum', value: '384000.00' }] } }, { rows }, 'hrANamed');
    expect.soft(both.kms.map((k) => k.plain).sort(), 'two figures: two Encrypts').toEqual(['3200000', '38400000']);
    expect.soft(both.kms.every((k) => k.keyId === KEY_ARN), 'both with the key').toBe(true);
    const stored = JSON.stringify(rowsOf(both));
    expect.soft(['3200000', '38400000', '32000', '384000'].filter((d) => stored.replace(new RegExp(ct(d).replace(/[+/=]/g, '\\$&'), 'g'), '').includes(d)), 'no figure is stored as plain digits anywhere').toEqual([]);
    expect.soft(JSON.stringify(itemsAs(both, 'PAY')).includes('last4'), 'no last-4 on the PAY item').toBe(false);
    expect.soft(JSON.stringify(histOf(both)).includes('last4'), 'nor on a HIST line').toBe(false);
    expect.soft(leaks(both, ['Naledi', 'Sithole']), 'nothing of the figures or the name in the answer, logs or bus').toEqual([]);
    expect.soft(both.logs.join('\n') + both.raw, 'no amount, currency or ciphertext in the logs or the answer').not.toMatch(/32000|384000|ZAR|kms:|YWJj/);
    expect.soft(both.events.length, 'the Lambda sends no bus entry (the stream makes job.changed)').toBe(0);
    expect.soft(histOf(both).filter((h) => h.field === 'salary').map((h) => [h.changed, 'old' in h, 'new' in h]), 'the HIST line for pay is field "salary", changed, with no values').toEqual([[true, false, false]]);
    // Another key in the environment is the key used.
    const other = call({ route: 'job', who: 'hrA', body: { expected_version: 4, effective_from: TODAY, reason: 'Other', salary: { currency: 'ZAR', amounts: [{ period: 'month', value: '1.00' }] } } }, { rows, kmsKey: null }, { KMS_KEY_ARN: OTHER_KEY_ARN });
    expect.soft(other.kms.map((k) => k.keyId), 'the KeyId is the one in the environment').toEqual([OTHER_KEY_ARN]);
    // A failed encrypt.
    const failed = chg({ expected_version: 4, effective_from: TODAY, reason: 'Pay change', salary: { currency: 'ZAR', amounts: [{ period: 'month', value: '32000.00' }] } }, { rows, kmsEncryptFail: true });
    expect.soft([failed.status, failed.body, noWrite(failed)], 'a failed encrypt: 500 with exactly Something went wrong, nothing written').toEqual([500, FAILED, true]);
    expect.soft(failed.raw, 'and no word of the error in the answer').not.toMatch(/unavailable|KMSInternal|32000|3200000/);
    expect.soft(failed.logs.join(''), 'nor a figure in the log').not.toMatch(/32000|3200000/);
    const failedTx = chg({ expected_version: 4, effective_from: TODAY, reason: 'Pay change', salary: { currency: 'ZAR', amounts: [{ period: 'month', value: '32000.00' }] } }, { rows, fail: { service: 'dynamodb', ops: ['TransactWriteItems'], message: 'boom 32000' } });
    expect.soft([failedTx.status, failedTx.body, failedTx.raw.includes('32000')], 'a failed write: 500, no figure').toEqual([500, FAILED, false]);
    // approved_by only when the owner's yes was needed.
    const plain = itemsAs(both, 'PAY')[0]!;
    expect.soft('approved_by' in plain, 'an ordinary HR change of someone else carries no approved_by').toBe(false);
    const old = chg({ expected_version: 4, effective_from: '2026-09-01', reason: 'Pay change', salary: { currency: 'ZAR', amounts: [{ period: 'month', value: '1.00' }] } }, { rows }, 'ownerA');
    expect.soft(itemsAs(old, 'PAY')[0]?.approved_by, 'a change older than 3 months, by the owner: approved_by is the owner\'s sub').toBe(HR_SUB);
    const jobOnly = chg({ expected_version: 4, effective_from: '2026-09-01', reason: 'Transfer', job: { department: 'Ops' } }, { rows }, 'ownerA');
    expect.soft([jobOnly.status, jobOnly.kms.length], 'a job-only change makes no KMS call').toEqual([200, 0]);
    // Show (revealPersonField) gives both figures, month first, each decrypted with the key; a one-figure line gives one.
    const twoFigures = [profile(P1), pay(P1, '2026-06-01', { plain: '3200000', alt: '38400000' })];
    const shown = call({ route: 'reveal', body: { field: 'salary' } }, { rows: twoFigures });
    expect.soft([shown.status, shown.body], 'Show salary: both figures, month first').toEqual([200, { field: 'salary', currency: 'ZAR', effective_from: '2026-06-01', amounts: [{ period: 'month', value: '32000.00' }, { period: 'annum', value: '384000.00' }] }]);
    expect.soft(shown.kms.map((k) => k.keyId), 'each figure decrypted with the key').toEqual([KEY_ARN, KEY_ARN]);
    const oneFigure = call({ route: 'reveal', body: { field: 'salary' } }, { rows: [profile(P1), pay(P1, '2026-06-01', { plain: '5' })] });
    expect.soft(oneFigure.body?.amounts, 'a one-figure line: one amount').toEqual([{ period: 'month', value: '0.05' }]);
  });

  // ---------------------------------------------------------------- AC-13 Store builder

  test('AC-13 Store builder: origin hr is allowed; profileUpdateCommand refuses a name change without its list order key and sets it with it; changeJobCommand is one transaction that never deletes; PAY takes the second figure only whole; every NEW person carries a due key', async ({}, testInfo) => {
    once(testInfo);
    const b = await builderOf();
    const w = (origin = 'hr', at = '2026-12-12T08:00:00.000Z') => ({ tenant_id: A, person_id: P1.id, origin, changed_by: HR_SUB, changed_at: at });
    const pk = `TENANT#${A}#PERSON#${P1.id}`;
    const throwsOn = (f: () => unknown) => { try { f(); return false; } catch { return true; } };
    expect.soft(b.ORIGINS, 'origin hr is a known origin').toContain('hr');
    expect.soft(b.ORIGINS, 'the older origins stay').toEqual(expect.arrayContaining(['app', 'offer', 'migration', 'upload', 'daily', 'e2e']));
    expect.soft(throwsOn(() => b.buildItem('HIST', { ...w('hr'), hist_id: 'h-1', field: 'phone', old: 'a', new: 'b' })), 'a HIST line with origin hr builds').toBe(false);
    expect.soft(throwsOn(() => b.buildItem('HIST', { ...w('robot'), hist_id: 'h-1', field: 'phone', old: 'a', new: 'b' })), 'an unknown origin is still refused').toBe(true);
    // HIST with changed_by_name.
    const h = b.buildItem('HIST', { ...w('hr'), hist_id: 'h-1', field: 'phone', old: 'a', new: 'b', changed_by_name: 'Naledi Sithole' });
    expect.soft(h.changed_by_name, 'a HIST line may carry the name of the person who changed it').toBe('Naledi Sithole');
    expect.soft(throwsOn(() => b.buildItem('HIST', { ...w('hr'), hist_id: 'h-1', field: 'phone', old: 'a', new: 'b', changed_by_name: { ct: 'x' } })), 'but never a ciphertext object').toBe(true);
    // profileUpdateCommand.
    const store = new Store(TABLE);
    const prof = b.buildItem('PROFILE', { ...w('hr'), first_name: 'Thandi', last_name: 'Mokoena', status: 'ACTIVE', start_date: '2025-03-01', work_email: 'thandi@company-a.example' });
    store.items.set(`${pk}|PROFILE`, JSON.parse(JSON.stringify(b.marshall(prof))));
    const profV = (store.get(pk, 'PROFILE')!['version'] ?? { N: '1' });
    expect.soft(throwsOn(() => b.profileUpdateCommand(TABLE, w(), { expected_version: Number(profV.N), set: { first_name: 'Thando' } })), 'a first name in set without list is refused').toBe(true);
    expect.soft(throwsOn(() => b.profileUpdateCommand(TABLE, w(), { expected_version: Number(profV.N), set: { last_name: 'X' } })), 'a last name in set without list is refused').toBe(true);
    const upd = b.profileUpdateCommand(TABLE, w(), { expected_version: Number(profV.N), set: { first_name: 'Thando', phone: '082 555 0147' }, list: { status: 'ACTIVE', first_name: 'Thando', last_name: 'Mokoena' }, history: [{ hist_id: 'h-1', field: 'first_name', old: 'Thandi', new: 'Thando' }] });
    await store.run(upd);
    const after = plainOf(store.get(pk, 'PROFILE')!);
    expect.soft([after['first_name'], after['phone'], after['list_key'], after['version'], after['origin']], 'name, phone, the list order key from the new name, version up by one, the origin').toEqual(['Thando', '082 555 0147', 'ACTIVE#mokoena#thando', Number(profV.N) + 1, 'hr']);
    expect.soft(store.all().filter((i) => i['kind']?.S === 'HIST').length, 'the HIST line is in the same transaction').toBe(1);
    await expect(store.run(upd), 'the same command again on the new version is refused').rejects.toThrow();
    // changeJobCommand.
    const jobIn = (o: Record<string, unknown> = {}) => ({ effective_from: '2026-12-12', seq: '2', job_title: 'Team lead', department: 'Ops', manager_id: 'mgr-7', manager_name: 'Lindiwe Mokoena', location: 'Soweto', work_type: 'permanent', reason: 'Promotion', ...o });
    const payIn = (o: Record<string, unknown> = {}) => ({ effective_from: '2026-12-12', salary: { ct: ct('3200000') }, currency: 'ZAR', period: 'month', ...o });
    const v = Number(plainOf(store.get(pk, 'PROFILE')!)['version']);
    const cj = b.changeJobCommand(TABLE, w(), { expected_version: v, job: jobIn(), pay: payIn(), makeCurrent: true, history: [{ hist_id: 'h-2', field: 'job_title', old: 'Consultant', new: 'Team lead' }] });
    expect.soft(Object.keys(cj), 'one transaction').toEqual(['TransactItems']);
    const kinds = cj.TransactItems.map((t: any) => { const k = Object.keys(t)[0]!; return `${k} ${t[k].Item?.kind?.S ?? (t[k].Key?.sk?.S ?? '').split('#')[0]}`; });
    expect.soft(kinds.filter((k: string) => k.startsWith('Delete')), 'never a Delete').toEqual([]);
    expect.soft([...kinds].sort(), 'a JOB line, a PAY line, the PROFILE update and the HIST line').toEqual(['Put HIST', 'Put JOB', 'Put PAY', 'Update PROFILE']);
    const cjProf = cj.TransactItems.find((t: any) => t.Update?.Key?.sk?.S === 'PROFILE').Update;
    expect.soft(cjProf.ConditionExpression, 'the PROFILE update is guarded by company and version').toMatch(/tenant_id\s*=\s*:t[\s\S]*version|#v\s*=\s*:expected/);
    for (const t of cj.TransactItems.filter((t: any) => t.Put && t.Put.Item.kind.S !== 'HIST')) expect.soft(t.Put.ConditionExpression, `${t.Put.Item.kind.S}: must not overwrite a line`).toBe('attribute_not_exists(pk)');
    const cs = new Store(TABLE);
    for (const [k, vv] of store.items) cs.items.set(k, structuredClone(vv));
    await cs.run(cj);
    const p2 = plainOf(cs.get(pk, 'PROFILE')!);
    expect.soft([p2['job_title'], p2['department'], p2['manager_id'], p2['mgr_key'], p2['version']], 'a line that is current copies the job to the PROFILE and moves the manager key').toEqual(['Team lead', 'Ops', 'mgr-7', `TENANT#${A}#MGR#mgr-7`, v + 1]);
    expect.soft(Object.keys(plainOf(cs.get(pk, 'PAY#2026-12-12')!)).includes('last4'), 'the PAY item has no last-4').toBe(false);
    await expect(cs.run(cj), 'the same command again: stale version').rejects.toThrow();
    // A different-date line on a stale version is refused (the version guard, not the key clash).
    const stale = new Store(TABLE);
    for (const [k, vv] of store.items) stale.items.set(k, structuredClone(vv));
    await expect(stale.run(b.changeJobCommand(TABLE, w(), { expected_version: v - 1, job: jobIn({ effective_from: '2027-05-01', seq: '1' }), makeCurrent: false, history: [] })), 'a line on a stale version is refused').rejects.toThrow();
    expect.soft(stale.all().filter((i) => String(i['sk']?.S).startsWith('JOB#2027-05-01')).length, 'and nothing is written').toBe(0);
    // Shortening a line that belongs to another company is refused (the line sits under this person\'s key).
    const wrongCo = new Store(TABLE);
    for (const [k, vv] of store.items) wrongCo.items.set(k, structuredClone(vv));
    wrongCo.items.set(`${pk}|JOB#2026-01-05#1`, { pk: { S: pk }, sk: { S: 'JOB#2026-01-05#1' }, kind: { S: 'JOB' }, tenant_id: { S: B }, person_id: { S: P1.id }, effective_from: { S: '2026-01-05' } });
    await expect(wrongCo.run(b.changeJobCommand(TABLE, w(), { expected_version: v, job: jobIn({ effective_from: '2026-12-12' }), shorten: { effective_from: '2026-01-05', seq: '1', effective_to: '2026-12-11' }, makeCurrent: true, history: [] })), 'shortening another company\'s line is refused').rejects.toThrow();
    // A future line leaves the PROFILE copy alone but still raises the version.
    const fs = new Store(TABLE);
    for (const [k, vv] of store.items) fs.items.set(k, structuredClone(vv));
    await fs.run(b.changeJobCommand(TABLE, w(), { expected_version: v, job: jobIn({ effective_from: '2027-03-01', job_title: 'Head' }), makeCurrent: false, history: [] }));
    const p3 = plainOf(fs.get(pk, 'PROFILE')!);
    expect.soft([p3['job_title'], p3['version']], 'a future line: the PROFILE keeps today\'s title, the version still goes up').toEqual([after['job_title'] === undefined ? undefined : p3['job_title'], v + 1]);
    expect.soft(p3['job_title'], 'and the title is not the future one').not.toBe('Head');
    // shorten and replace.
    const sh = new Store(TABLE);
    for (const [k, vv] of cs.items) sh.items.set(k, structuredClone(vv));
    const old = sh.get(pk, 'JOB#2026-12-12#00002') ?? [...sh.items.values()].find((i) => i['sk']?.S?.startsWith('JOB#2026-12-12'));
    expect.soft(old, 'the new line is stored under JOB#<date>#<seq>').toBeTruthy();
    const rep = b.changeJobCommand(TABLE, w('hr', '2026-12-12T09:00:00.000Z'), { expected_version: v + 1, job: jobIn({ job_title: 'Principal', seq: old ? String(old['sk']!.S).split('#')[2]!.replace(/^0+/, '') : '2' }), replaces: { job: true }, makeCurrent: true, history: [] });
    await sh.run(rep);
    expect.soft(plainOf([...sh.items.values()].find((i) => i['sk']?.S?.startsWith('JOB#2026-12-12'))!)['job_title'], 'replaces: the same-date line is overwritten').toBe('Principal');
    expect.soft(throwsOn(() => b.changeJobCommand(TABLE, w(), { job: jobIn(), makeCurrent: true })), 'no expected_version: refused').toBe(true);
    expect.soft(throwsOn(() => b.changeJobCommand(TABLE, w(), { expected_version: 1, job: jobIn({ effective_from: 'next week' }) })), 'a line with no date: refused').toBe(true);
    // PAY with the second figure.
    const alt = (o: Record<string, unknown>) => b.buildItem('PAY', { ...w(), effective_from: '2026-12-12', currency: 'ZAR', period: 'month', salary: { ct: 'YWJj' }, ...o });
    const both = alt({ salary_alt: { ct: 'ZGVm' }, period_alt: 'annum' });
    expect.soft([both.salary, both.salary_alt, both.period, both.period_alt], 'PAY holds both figures, each only as { ct }').toEqual([{ ct: 'YWJj' }, { ct: 'ZGVm' }, 'month', 'annum']);
    for (const [what, bad] of [
      ['salary_alt without period_alt', { salary_alt: { ct: 'ZGVm' } }], ['period_alt without salary_alt', { period_alt: 'annum' }], ['period_alt other than annum', { salary_alt: { ct: 'ZGVm' }, period_alt: 'week' }],
      ['period_alt month', { salary_alt: { ct: 'ZGVm' }, period_alt: 'month' }], ['a plain second figure', { salary_alt: '384000.00', period_alt: 'annum' }],
      ['a last4 on the second figure', { salary_alt: { ct: 'ZGVm', last4: '0000' }, period_alt: 'annum' }], ['a last4 on the first', { salary: { ct: 'YWJj', last4: '0000' } }],
    ] as const) expect.soft(throwsOn(() => alt(bad as Record<string, unknown>)), `PAY refuses ${what}`).toBe(true);
    // The due key of every new person.
    const NEWP = (o: Record<string, unknown>) => b.buildItem('PROFILE', { ...w('hr', '2026-12-12T08:00:00.000Z'), first_name: 'A', last_name: 'B', status: 'NEW', work_email: 'a@b.example', ...o });
    const later = NEWP({ start_date: '2027-01-04' });
    expect.soft([later.due, later.due_at], 'a NEW person who starts later: due on the start date').toEqual(['DUE', `2027-01-04#${pk}#PROFILE`]);
    const today = NEWP({ start_date: '2026-12-12' });
    expect.soft([today.due, today.due_at], 'a NEW person who starts today: due today').toEqual(['DUE', `2026-12-12#${pk}#PROFILE`]);
    const past = NEWP({ start_date: '2026-11-01' });
    expect.soft([past.due, past.due_at], 'a NEW person whose start date has passed: due today, so the daily job finds them').toEqual(['DUE', `2026-12-12#${pk}#PROFILE`]);
    const act = b.buildItem('PROFILE', { ...w('hr'), first_name: 'A', last_name: 'B', status: 'ACTIVE', start_date: '2027-01-04', work_email: 'a@b.example' });
    expect.soft([act.due, act.due_at], 'an ACTIVE person carries no due key').toEqual([undefined, undefined]);
    // Leaving NEW still drops the due key.
    const ns = new Store(TABLE);
    ns.items.set(`${pk}|PROFILE`, JSON.parse(JSON.stringify(b.marshall(later))));
    await ns.run(b.statusMoveCommand(TABLE, w(), { to: 'ACTIVE', from: 'NEW', expected_version: 1, first_name: 'A', last_name: 'B' }));
    const moved = plainOf(ns.get(pk, 'PROFILE')!);
    expect.soft([moved['status'], moved['due'], moved['due_at']], 'NEW to ACTIVE removes the due key').toEqual(['ACTIVE', undefined, undefined]);
    // The stream makes the same job.changed for a PAY with both figures.
    const events = await import(pathToFileURL(join(REPO, 'lambda', 'shared', 'people-events.mjs')).href);
    const payItem = b.buildItem('PAY', { ...w(), effective_from: '2026-12-12', currency: 'ZAR', period: 'month', salary: { ct: 'YWJj' }, salary_alt: { ct: 'ZGVm' }, period_alt: 'annum' });
    const ev = events.eventFor({ eventName: 'INSERT', dynamodb: { Keys: { pk: b.marshall(payItem).pk, sk: b.marshall(payItem).sk }, NewImage: b.marshall(payItem) } });
    const evText = JSON.stringify(ev);
    expect.soft(ev?.detailType ?? ev?.['detail-type'] ?? ev?.type, 'a PAY line with both figures is one job.changed').toMatch(/job\.changed/);
    expect.soft(evText, 'and the event holds neither figure').not.toMatch(/YWJj|ZGVm|salary_alt|"salary"/);
  });

  // ---------------------------------------------------------------- AC-14 Infra and wiring

  test('AC-14 Infra and wiring: exactly two new functions and roles with their exact policy lines, two JWT routes and one permission each, the log groups, no reserved concurrency; no kms.tf or CORS change; OpenAPI, the walk rows, the declaration and the CI checks', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(240_000);
    const pl = policyLines();
    for (const x of BOTH) {
      const fns = functionsNamed(x.fn);
      expect(fns.map((f) => `${f.stack}/${f.block.labels[1]}`), `exactly one function ${x.fn}, label ${x.label}, in infra/`).toEqual([`infra/${x.label}`]);
      const fn = fns[0]!.block;
      const a = attributes(fn.body);
      expect.soft([a.get('runtime'), a.get('handler'), a.get('role')], `${x.fn}: nodejs22.x, index.handler, its own role`).toEqual(['"nodejs22.x"', '"index.handler"', `aws_iam_role.${x.label}.arn`]);
      expect.soft(settingNames(fn), `${x.fn}: its settings`).toEqual(x === UPDATE ? ['CORE_PEOPLE_TABLE'] : ['CORE_PEOPLE_TABLE', 'KMS_KEY_ARN']);
      const body = squashed(fn);
      expect.soft(body, `${x.fn}: CORE_PEOPLE_TABLE is the table's own name`).toContain('CORE_PEOPLE_TABLE=aws_dynamodb_table.core_people.name');
      if (x === CHANGE) expect.soft(body, `${x.fn}: the key by reference`).toContain('KMS_KEY_ARN=module.kms_pii.key_arn');
      expect.soft(stripComments(fn.body), `${x.fn}: no reserved concurrency (dev's account limit is 10)`).not.toMatch(/reserved_concurrent_executions/);
      expect.soft(body, `${x.fn}: JSON logs to its own group`).toContain('log_format="JSON"');
      expect.soft(body, `${x.fn}: its own log group`).toContain(`log_group="${x.log}"`);
      expect.soft(body, `${x.fn}: placeholder zip, code changes ignored`).toMatch(/ignore_changes=\[filename,source_code_hash\]/);
      expect.soft(logGroupNames().filter((n) => n === x.log).length, `${x.fn}: in lambda_log_groups once`).toBe(1);
      expect.soft(roleLabelByName(x.role), `the role ${x.role} is aws_iam_role.${x.label}`).toBe(x.label);
      const role = blocksOf('aws_iam_role').find((b) => b.block.labels[1] === x.label)!;
      expect.soft(attributes(role.block.body).get('path'), `${x.fn}: role path /naleko/`).toBe('"/naleko/"');
      const mine = Object.entries(pl).filter(([, v]) => v.role === x.label);
      expect(mine.map(([k]) => k), `${x.fn}: one inline policy on the role`).toEqual([`infra/${x.label}`]);
      expect(isNh371Policy(`infra/${x.label}`, mine[0]![1].pairs), `${x.fn}: exactly the wanted lines:\n${(mine[0]![1].pairs ?? []).join('\n')}\nwanted:\n${EXPECTED[x.label]!.join('\n')}`).toBe(true);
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
    const routes = editRoutes();
    expect(routes.map((r) => (attributes(r.block.body).get('route_key') ?? '').replace(/\s+/g, '')).sort(), 'exactly the two route keys').toEqual(['"PATCH/v1/people/{id}"', '"POST/v1/people/{id}/job-changes"']);
    for (const r of routes) {
      const ra = attributes(r.block.body);
      const label = String(ra.get('route_key')).includes('PATCH') ? UPDATE.label : CHANGE.label;
      expect.soft([r.stack, ra.get('api_id'), ra.get('authorization_type'), ra.get('authorizer_id')], `${ra.get('route_key')}: employees_api, JWT, its Cognito authorizer`).toEqual(['infra', 'aws_apigatewayv2_api.employees_api.id', '"JWT"', 'aws_apigatewayv2_authorizer.employees_api_cognito.id']);
      expect.soft(ra.get('target'), `${ra.get('route_key')}: to its own integration`).toBe(`"integrations/\${aws_apigatewayv2_integration.${label}.id}"`);
    }
    expect.soft(peopleIdRoutesAll().filter(({ block }) => !isNh373PeopleRouteKey(attributes(block.body).get('route_key')) && !isNh376RouteKey(attributes(block.body).get('route_key') ?? '') /* child lock nh-376.1: NH-376's three routes, judged in nh-376.spec.ts AC-A15 */).length, 'GET and Show routes of NH-370 are still there and nothing else on /v1/people/{id}').toBe(4); // child lock nh-371.6: NH-373's four /v1/people/{id}/requests routes, judged in nh-373.spec.ts AC-13
    expect.soft(Object.entries(pl).filter(([k]) => !(k.replace('infra/', '') in EXPECTED) && /person_update|person_change_job|personUpdate|personChangeJob/.test(JSON.stringify(pl[k]))).map(([k]) => k), 'no other role names the new roles or functions').toEqual([]);
    expect.soft(stripComments(read('infra/kms.tf')), 'kms.tf does not name the new roles').not.toMatch(/person_update|person_change_job|personUpdate|personChangeJob/);
    for (const b of blocksOf('aws_apigatewayv2_api')) expect.soft(stripComments(b.block.body), `${b.block.labels[1]}: no CORS change for this card`).not.toMatch(/job-changes|people/i);
    // OpenAPI.
    const api = yamlLoad(read('api/openapi.yaml')) as any;
    const patch = api.paths?.['/v1/people/{id}']?.patch;
    const post = api.paths?.['/v1/people/{id}/job-changes']?.post;
    expect(patch, '/v1/people/{id} has a patch').toBeTruthy();
    expect(post, '/v1/people/{id}/job-changes has a post').toBeTruthy();
    for (const [name, op] of [['patch', patch], ['job-changes', post]] as const) {
      expect.soft([op.security, op['x-tenant'], op['x-roles']], `${name}: security, x-tenant, x-roles`).toEqual([[{ CognitoJWT: [] }], 'token', ['hr_staff']]);
      expect.soft((op.parameters ?? []).map((q: any) => [q.name, q.in]), `${name}: the id in the path`).toEqual([['id', 'path']]);
      expect.soft(Object.keys(op.responses ?? {}).sort(), `${name}: its answers`).toEqual(expect.arrayContaining(['200', '400', '403', '404', '409', '500']));
    }
    expect.soft(JSON.stringify(patch.requestBody ?? {}), 'the patch body names expected_version and set').toMatch(/expected_version[\s\S]*set|set[\s\S]*expected_version/);
    expect.soft(JSON.stringify(post.requestBody ?? {}), 'the job-changes body names the date, the reason and the amounts').toMatch(/effective_from[\s\S]*reason|reason[\s\S]*effective_from/);
    expect.soft(JSON.stringify(post.requestBody ?? {}), 'and the amounts').toMatch(/amounts/);
    // The handlers' folders.
    for (const [dir, what] of [[UPDATE_DIR, 'personUpdate'], [JOB_DIR, 'personChangeJob']] as const) {
      expect(existsSync(join(dir, 'index.mjs')), `lambda/${what}/index.mjs exists`).toBe(true);
      const src = readdirSync(dir).filter((f) => /\.(m?js|cjs)$/.test(f)).map((f) => readFileSync(join(dir, f), 'utf8')).join('\n');
      const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
      expect.soft(code, `${what}: calls requireTenant(`).toMatch(/\brequireTenant\s*\(/);
      const imports = [...code.matchAll(/\bfrom\s+['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1] ?? m[2]!);
      expect.soft(imports.filter((i) => !/^@aws-sdk\/(client-dynamodb|util-dynamodb|lib-dynamodb|client-kms)$/.test(i) && !/^\.\.\/shared\/[\w-]+\.mjs$/.test(i) && !/^node:/.test(i)), `${what}: only the SDK, node: and ../shared`).toEqual([]);
      expect.soft(code, `${what}: no AI`).not.toMatch(/bedrock|anthropic|textract/i);
      expect.soft(code, `${what}: no Scan, no Delete`).not.toMatch(/\b(ScanCommand|DeleteItemCommand|BatchWriteItemCommand|BatchGetItemCommand)\b/);
      expect.soft(readdirSync(dir).filter((f) => f === 'package.json' || f === 'node_modules'), `${what}: no package of its own`).toEqual([]);
    }
    expect.soft(readFileSync(join(UPDATE_DIR, 'index.mjs'), 'utf8'), 'personUpdate never touches KMS itself (it writes no figure)').not.toMatch(/client-kms/);
    // The walk rows and the declaration.
    const rowsJson = JSON.parse(read('scripts/tenancy/ten-04-rows.json'));
    for (const key of ['PATCH /v1/people/{id}', 'POST /v1/people/{id}/job-changes']) {
      expect.soft(rowsJson[key], `the company walk has a row for ${key}`).toMatchObject({ kind: 'byId', ids: { id: 'employee' }, forbiddenBody: REFUSED });
    }
    const allowPath = join(REPO, 'pepla-web', 'e2e', 'acceptance', 'allow', 'nh-371.json');
    expect(existsSync(allowPath), 'allow/nh-371.json exists').toBe(true);
    const allow = JSON.parse(readFileSync(allowPath, 'utf8'));
    expect.soft(allow.card, 'allow/nh-371.json is this card\'s declaration').toBe('nh-371');
    const declared = (allow.iam ?? []).map((l: any) => l.role);
    for (const x of BOTH) expect.soft(declared.some((r: string) => r === `infra/aws_iam_role_policy.${x.label}`), `it declares ${x.label}'s policy lines`).toBe(true);
    // The CI checks.
    const routesCheck = spawnSync(process.execPath, [join(REPO, 'scripts', 'ci', 'routes-match-openapi.mjs')], { cwd: REPO, encoding: 'utf8', timeout: 120_000 });
    expect.soft(routesCheck.status, `routes-match-openapi passes (${(routesCheck.stdout + routesCheck.stderr).slice(-600)})`).toBe(0);
    const perm = spawnSync('python3', [join(REPO, 'scripts', 'ci', 'check-permissions.py')], { cwd: REPO, encoding: 'utf8', timeout: 150_000 });
    const out = `${perm.stdout}${perm.stderr}`;
    expect.soft(perm.status, `check-permissions.py exits 0 (${out.slice(-400)})`).toBe(0);
    expect.soft(out.split('\n').filter((l) => /^(MISSING|key missing)/i.test(l) && /personUpdate|personChangeJob/.test(l)), 'it finds no missing right for the new functions').toEqual([]);
    expect.soft(out, 'it read the functions').toMatch(/functions read: \d+/);
    // The pins check, with time for a busy shard (child lock nh-413: it deepens a one-commit checkout and adds its limit to this test's).
    const pins = runPinsCheck(REPO);
    expect.soft(pins.status, pinsMessage(pins)).toBe(0);
  });
});

async function builderOf(): Promise<any> {
  return import(pathToFileURL(join(REPO, 'lambda', 'shared', 'people-items.mjs')).href);
}
const peopleIdRoutesAll = () => blocksOf('aws_apigatewayv2_route').filter(({ block }) => /\/v1\/people\/\{id\}/.test(attributes(block.body).get('route_key') ?? ''));

// ---------------------------------------------------------------- AC-12 On pepla-dev (judged after merge)

/** A valid South African ID number for a person born 1990-01-01, with the Luhn check digit. */
function saId(seed: number): string {
  const body = `900101${String(5000 + (seed % 4999)).padStart(4, '0')}08`;
  let sum = 0;
  for (let i = 0; i < 12; i++) { let d = Number(body[i]); if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; } sum += d; }
  return `${body}${(10 - (sum % 10)) % 10}`;
}

test('AC-12 @pepla-dev Edits and Change job on the real API: HR A edits a phone and a stale second save gets 409; HR B gets 404 on both new routes and the employee 403; a future-dated Change job with both pay figures and a manager is saved, shows as upcoming, keeps today\'s record and pay hidden until it starts; a second future line is refused; a change dated today moves the record and Show gives both figures', async ({ page, signIn, hr, employee }, testInfo) => {
  test.skip(!ON_DEV, 'Runs on pepla-dev only: AC-1 to AC-11 and AC-13/14 hold the rest before merge.');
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
  const h = (t: string) => ({ Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' });
  const send = async (method: 'GET' | 'POST' | 'PATCH', path: string, t: string, data?: unknown) => {
    const r = await page.request.fetch(`${api}${path}`, { method, headers: h(t), data: data === undefined ? undefined : JSON.stringify(data) });
    const text = await r.text().catch(() => '');
    let body: any = null; try { body = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status(), body, text };
  };
  const partners = (await send('GET', '/v1/hr-partners', a)).body ?? {};
  const list0 = partners.hr_partners ?? partners.partners ?? partners ?? [];
  const hrId = list0[0]?.hr_staff_id ?? list0[0]?.staff_id ?? list0[0]?.id;
  const stamp = Date.now().toString(36);
  const last = `Nhedit${stamp}${Math.floor(Math.random() * 1e4)}`;
  const mk = async (lastName: string) => {
    const r = await send('POST', '/v1/employees', a, { first_name: 'Ereo', last_name: lastName, email: `e2e.run-nh371-${Date.now()}-${Math.floor(Math.random() * 1e4)}@blackhole.postmarkapp.com`, phone: '000 000 0000', department: 'Operations', job_title: 'Tester', hr_staff_id: hrId, planned_start_date: '2020-01-01', id_number: saId(Date.now() + Math.floor(Math.random() * 1000)) });
    expect(r.status, `createEmployee answers 201 (${r.text.slice(0, 200)})`).toBe(201);
    let personId = '';
    for (let i = 0; i < 13 && !personId; i++) {
      const f = await send('GET', `/v1/people?q=${encodeURIComponent(lastName)}&status=all`, a);
      personId = (f.body?.people ?? []).find((p: any) => p.last_name === lastName)?.person_id ?? '';
      if (personId && (await send('GET', `/v1/people/${personId}`, a)).status !== 200) personId = '';
      if (!personId) await new Promise((res) => setTimeout(res, 5_000));
    }
    expect(personId, `within 60 seconds A's HR reads ${lastName}'s record`).toBeTruthy();
    return personId;
  };
  const personId = await mk(last);
  const managerId = await mk(`${last}Mgr`);
  const rec0 = await send('GET', `/v1/people/${personId}`, a);
  const v0 = rec0.body.person.version as number;
  // 1. An edit, and a stale second save.
  const ok = await send('PATCH', `/v1/people/${personId}`, a, { expected_version: v0, set: { phone: '082 555 0147' } });
  expect.soft([ok.status, ok.body?.version, ok.body?.changed], 'A\'s HR saves a phone: 200, version up by one, "phone" changed').toEqual([200, v0 + 1, ['phone']]);
  const stale = await send('PATCH', `/v1/people/${personId}`, a, { expected_version: v0, set: { phone: '082 555 0148' } });
  expect.soft(stale.status, 'a second save on the old version: 409').toBe(409);
  expect.soft((await send('GET', `/v1/people/${personId}`, a)).body.person.phone, 'and the first value stands').toBe('082 555 0147');
  // 2. Company B and the employee.
  const b = await tokenOf(bLogin);
  const bPatch = await send('PATCH', `/v1/people/${personId}`, b, { expected_version: v0 + 1, set: { phone: '000' } });
  expect.soft([bPatch.status, bPatch.body], 'B\'s HR gets 404 Not found on the edit').toEqual([404, { error: 'Not found' }]);
  // Future dates inside the one-year window (the first day of the month, 6 and 7 months ahead, in UTC+2).
  const ahead = (m: number) => { const d = new Date(Date.now() + 2 * 3600_000); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + m, 1)).toISOString().slice(0, 10); };
  const FUT1 = ahead(6);
  const FUT2 = ahead(7);
  const bJob = await send('POST', `/v1/people/${personId}/job-changes`, b, { expected_version: v0 + 1, effective_from: FUT1, reason: 'Promotion', job: { job_title: 'X' } });
  expect.soft([bJob.status, bJob.body], 'and on Change job').toEqual([404, { error: 'Not found' }]);
  const e = await tokenOf(employee);
  expect.soft((await send('PATCH', `/v1/people/${personId}`, e, { expected_version: v0 + 1, set: { phone: '000' } })).status, 'the employee gets 403 on the edit').toBe(403);
  expect.soft((await send('POST', `/v1/people/${personId}/job-changes`, e, { expected_version: v0 + 1, effective_from: FUT1, reason: 'x', job: { job_title: 'X' } })).status, 'and on Change job').toBe(403);
  // 3. A future-dated change with both pay figures and a manager.
  const a2 = await tokenOf(hr);
  const futureBody = { expected_version: v0 + 1, effective_from: FUT1, reason: 'Promotion', job: { job_title: 'Team lead', manager_id: managerId }, salary: { currency: 'ZAR', amounts: [{ period: 'month', value: '32000.00' }, { period: 'annum', value: '384000.00' }] } };
  const fut = await send('POST', `/v1/people/${personId}/job-changes`, a2, futureBody);
  expect.soft([fut.status, fut.body?.effective_from, fut.body?.current], `a future-dated change is saved (${fut.text.slice(0, 200)})`).toEqual([200, FUT1, false]);
  const rec1 = await send('GET', `/v1/people/${personId}`, a2);
  expect.soft(rec1.body.person.job_title, 'today\'s record keeps today\'s title').toBe('Tester');
  expect.soft((rec1.body.jobs ?? []).some((j: any) => j.effective_from === FUT1 && j.job_title === 'Team lead'), 'the Jobs list shows the upcoming line').toBe(true);
  expect.soft(rec1.body.hidden?.salary?.held, 'pay that starts later is not today\'s pay: held is false').toBe(false);
  expect.soft(rec1.text.includes('32000') || rec1.text.includes('384000'), 'no figure in the record').toBe(false);
  const second = await send('POST', `/v1/people/${personId}/job-changes`, a2, { ...futureBody, expected_version: rec1.body.person.version, effective_from: FUT2, reason: 'Promotion' });
  expect.soft([second.status, second.body?.error], 'a second future line is refused').toEqual([409, 'FUTURE_LINE_EXISTS']);
  // 4. A change dated today.
  const nowBody = { expected_version: rec1.body.person.version, effective_from: new Date(Date.now() + 2 * 3600_000).toISOString().slice(0, 10), reason: 'Pay change', replace: true, job: { job_title: 'Senior tester' }, salary: { currency: 'ZAR', amounts: [{ period: 'month', value: '32000.00' }, { period: 'annum', value: '384000.00' }] } };
  const now = await send('POST', `/v1/people/${personId}/job-changes`, a2, nowBody);
  expect.soft([now.status, now.body?.current], `a change dated today is current (${now.text.slice(0, 200)})`).toEqual([200, true]);
  const rec2 = await send('GET', `/v1/people/${personId}`, a2);
  expect.soft(rec2.body.person.job_title, 'the record shows the new title').toBe('Senior tester');
  expect.soft(rec2.body.hidden?.salary?.held, 'pay is held now').toBe(true);
  expect.soft(rec2.text.includes('32000'), 'and the figure is not in the record').toBe(false);
  const shown = await send('POST', `/v1/people/${personId}/reveal`, a2, { field: 'salary' });
  expect.soft([shown.status, (shown.body?.amounts ?? []).map((x: any) => [x.period, x.value])], 'Show gives both figures, month first').toEqual([200, [['month', '32000.00'], ['annum', '384000.00']]]);
});
