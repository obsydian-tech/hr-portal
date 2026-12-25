import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { load as yamlLoad } from 'js-yaml';
import { attributes, stripComments } from './support/infra-harness';
import { ON_DEV, expect, test } from './support/fixtures';
import { forgetSignIn } from './support/sign-in-again';
import {
  A, B, BANK, BUCKET, BUS, DECIDE_REFUSED, DECLINE_WORDS, EMPLOYEE_ROUTES, FAILED, FORBIDDEN, HANDLER, HR_LIST_ITEM_KEYS, HR_PERSON_KEYS, HR_REQUEST_KEYS, HR_ROUTES, HR_TOP,
  KEY_ARN, LAMBDAS, LIST_PATHS, MAIL, MARKER, ME, ME_B, MINE_KEYS, NEW, NEW_BANK, NOT_EMPLOYEE, NOT_FOUND, NOT_FOUND_ME, NOT_HR, NOW, OTHER, OTHER_KEY_ARN, PNG, READ_REFUSED, REPO,
  SECURE_TYPES, SHARED, SUB, TABLE, TYPES, av, call, ct, goodBody, neighbours, NEIGHBOUR_PLAIN, itemOf, itemsOf, keyStrings, logObjects, order, person, pid, plain, profile, proofId, proofKeyOf, reqId, request,
  resolved, secureOf, transactItems, type RouteName, type Row, type Run, type Type, type Who,
} from './support/nh-373/world';
import { ALL, ALL_ROUTES, EXPECTED, ROUTE_LABELS, blocksOf, functionsNamed, isNh373Policy, logGroupNames, read, requestRoutes, roleLabelByName, settingNames, squashed } from './support/nh-373/terraform';
import { policyLines } from './support/rec-04/iam';
import { pinsMessage, runPinsCheck } from './support/nh-413/pins-check'; // child lock nh-413 (NH-413): the pins check's time limit

/**
 * NH-373 (ER-09) step A, change requests on the server: an employee's proof link, their own requests (list, send, cancel), HR's list,
 * one request, its proof link, Show of the asked-for value and the decision (spec onboarding-cards/specs/NH-373.md, red). One test per
 * criterion. AC-1 to AC-11, AC-13 and AC-14 run the real handlers in a fresh Node process against support/nh-373/fake-aws (nh-372's
 * stand-ins plus the open_requests index, a ranged GetObject and a recording Encrypt), or read the store builder, Terraform, OpenAPI and
 * files. They run once, at 1280, with no browser. AC-12 is the one dev test (@pepla-dev). Emails are step B (nh-373-mail), the
 * employee's screens step C (nh-373-me), HR's screens step D (nh-373-hr). Nothing here calls Bedrock, Textract or any paid AI.
 */
const once = (t: import('@playwright/test').TestInfo) => test.skip(t.project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at one width, before merge: it runs a handler or reads files.');
/** Child lock nh-374.1: HR's answer for a bank request carries `checks` (NH-374); the rest of the answer is compared as it was. */
// child lock nh-373.7: HR's answer also carries `batsi` (NH-379 D-379.10); nh-379.spec.ts AC-14 judges it, so it is left out here as `checks` is.
const withoutChecks = (b: any) => (b?.request && ('checks' in b.request || 'batsi' in b.request) ? { ...b, request: Object.fromEntries(Object.entries(b.request).filter(([k]) => k !== 'checks' && k !== 'batsi')) } : b);
const asJson = (r: Run) => `${r.status} ${r.raw.slice(0, 300)} ${r.error ? JSON.stringify(r.error).slice(0, 600) : ''}`;
const keys = (o: unknown) => Object.keys((o ?? {}) as object).sort();
const me = (...extra: Row[]) => person(ME, extra);
const objectFor = (n: number, p = ME, o = PNG) => ({ [proofKeyOf(p, proofId(n))]: o });
const reqOf = (r: Run, n: number) => plain((r.tables[TABLE] ?? []).find((i) => i['kind']?.S === 'REQ' && i['request_id']?.S === reqId(n)));
const reqsOf = (r: Run) => itemsOf(r, 'REQ').map(plain);
const profileOf = (r: Run, p = ME) => plain(itemOf({ ...r, tables: { [TABLE]: (r.tables[TABLE] ?? []).filter((i) => i['pk']?.S === `TENANT#${p.tenant ?? A}#PERSON#${p.id}`) } } as Run, 'PROFILE'));
const secureAfter = (r: Run, p = ME) => plain((r.tables[TABLE] ?? []).find((i) => i['pk']?.S === `TENANT#${p.tenant ?? A}#PERSON#${p.id}` && i['sk']?.S === 'SECURE'));
const histOf = (r: Run) => itemsOf(r, 'HIST').map(plain);
const tx = (r: Run) => r.writes.filter((c) => c.op === 'TransactWriteItems');
/** The names a projection asks for, with #names put back. */
const projected = (q: any): string[] => String(q.input?.ProjectionExpression ?? '').split(',').map((p) => p.trim()).filter(Boolean)
  .map((p) => p.split('.').map((seg) => (seg.startsWith('#') ? q.input.ExpressionAttributeNames?.[seg] ?? seg : seg)).join('.'));
/** Every table any DynamoDB call of a run named (TransactItems included). */
const tablesNamed = (r: Run): string[] => [...new Set(r.dynamo.flatMap((c) => [c.input?.TableName, ...((c.input?.TransactItems ?? []) as any[]).map((t) => (Object.values(t)[0] as any)?.TableName)]).filter(Boolean) as string[])];
/** An HR call on one request. */
const hrAsk = (route: RouteName, n = 1, extra: Partial<Parameters<typeof call>[0]> = {}) => ({ route, path: { id: ME.id, request_id: reqId(n) }, ...extra });
const decide = (body: unknown, who: Who = 'hrA', n = 1) => hrAsk('decide', n, { who, body });
/** The plain values the tests plant: never in a log line, a bus detail or an answer before Show. */
const VALUES = [NEW.bank_account.plain, NEW_BANK.account_number, NEW.id_number.plain, NEW.tax_number.plain, '62001234417', '9407145012088', '1234567890', ct(NEW.bank_account.plain), ct(NEW.id_number.plain), ct(NEW.tax_number.plain), ct(BANK), ct('9407145012088')];
const SAST_DAY = (iso: string) => new Date(Date.parse(iso) + 2 * 3600_000).toISOString().slice(0, 10);

test.describe('NH-373 server (runs the handlers once, at 1280)', () => {
  test('AC-1 Employee routes refuse others: an access token, no groups, HR, an Admin, a guest and the Agent API get 403 Forbidden on the four /v1/me/requests routes with no read of any kind; a body or query naming person_id, employee_id, tenant_id, tenantId or user_sub is 400 NOT_ALLOWED with no read', async ({}, testInfo) => {
    once(testInfo);
    const rows = me(request(ME, { n: 1 }));
    const objects = objectFor(7);
    for (const route of EMPLOYEE_ROUTES) {
      for (const who of ['me', 'meAndHr', 'meAndAdmin'] as const) {
        const ok = call({ route, who }, { rows: who === 'me' ? rows : rows, objects });
        expect.soft(ok.status, `${who} on ${route}: not refused (${asJson(ok)})`).not.toBe(403);
      }
      for (const who of NOT_EMPLOYEE) {
        const r = call({ route, who }, { rows, objects });
        expect.soft([r.status, r.body], `${who} on ${route}: 403 Forbidden (${asJson(r)})`).toEqual([403, FORBIDDEN]);
        expect.soft([r.dynamo.length, r.kms.length, r.events.length, r.s3.length], `${who} on ${route}: no DynamoDB, KMS, bus or S3 call`).toEqual([0, 0, 0, 0]);
      }
      const none = call({ route, who: 'noTenant' }, { rows, objects });
      expect.soft([none.status, none.dynamo.length, none.s3.length], `no company on ${route}: 403, no call`).toEqual([403, 0, 0]);
      for (const k of ['person_id', 'employee_id', 'tenant_id', 'tenantId', 'user_sub']) {
        if (route !== 'myList') {
          const base = route === 'proofLink' ? { request_type: 'bank_account', fileName: 'a.pdf', contentType: 'application/pdf', fileSize: 10 } : route === 'myCreate' ? goodBody('bank_account') : {};
          const r = call({ route, body: { ...base, [k]: k === 'tenant_id' || k === 'tenantId' ? A : ME.id } }, { rows, objects });
          expect.soft([r.status, r.body?.error], `${route} with ${k} in the body: 400 NOT_ALLOWED (${asJson(r)})`).toEqual([400, 'NOT_ALLOWED']);
          expect.soft([r.dynamo.length, r.s3.length, r.kms.length], `${route} with ${k} in the body: no read`).toEqual([0, 0, 0]);
        }
        const q = call({ route, query: { [k]: ME.id } }, { rows, objects });
        expect.soft([q.status, q.body?.error], `${route} with ${k} in the query: 400 NOT_ALLOWED (${asJson(q)})`).toEqual([400, 'NOT_ALLOWED']);
        expect.soft([q.dynamo.length, q.s3.length], `${route} with ${k} in the query: no read`).toEqual([0, 0]);
      }
    }
  });

  test('AC-2 Own only: the person comes from by_signin with the token\'s sub and company; none, two or a key of another shape is 404 with NH-372\'s words; a cancel naming a request in another person\'s partition (same company, and company B) is 404 with nothing written; LEFT and WITHDRAWN: send and cancel 409 RECORD_CLOSED, the list works', async ({}, testInfo) => {
    once(testInfo);
    const objects = objectFor(7);
    // by_signin with the token's sub and company, and only that.
    const ok = call({ route: 'myList' }, { rows: me(request(ME, { n: 1 })) });
    expect(ok.status, asJson(ok)).toBe(200);
    const q = ok.queries.find((c) => c.input?.IndexName === 'by_signin');
    expect(q, 'one by_signin Query').toBeTruthy();
    expect.soft(JSON.stringify(q!.input.ExpressionAttributeValues), 'the token\'s sub and company').toMatch(new RegExp(`(?=[\\s\\S]*${SUB.me})(?=[\\s\\S]*${A})`));
    expect.soft(resolved(q!.input.KeyConditionExpression, q!.input.ExpressionAttributeNames).replace(/\s+/g, ' '), 'user_sub and tenant_id in the key condition').toMatch(/(?=.*user_sub\s*=)(?=.*tenant_id\s*=)/);
    expect.soft(keyStrings(ok).every((s) => s.startsWith(`TENANT#${A}#PERSON#${ME.id}`)), `every key is the caller's own: ${keyStrings(ok).join(', ')}`).toBe(true);
    const twin: Person2 = { id: pid(9, 'twn') };
    for (const route of EMPLOYEE_ROUTES) {
      const cases: [string, Row[], { index: string; rows: Row[] } | undefined][] = [
        ['nobody linked', [profile({ ...ME, sub: null })], undefined],
        ['two people linked to the sub', [...me(), profile({ ...twin })], undefined],
        ['a key of another shape', [], { index: 'by_signin', rows: [{ pk: av(`EMPLOYEE#${ME.id}`), sk: av('PROFILE'), user_sub: av(SUB.me), tenant_id: av(A) }] }],
        ['another company\'s person (company B token)', me(), undefined],
      ];
      for (const [what, rows, plant] of cases) {
        const r = call({ route, who: what.includes('company B') ? 'meB' : 'me' }, { rows, objects, indexPlant: plant });
        expect.soft([r.status, r.body], `${route}, ${what}: 404 with NH-372's words (${asJson(r)})`).toEqual([404, NOT_FOUND_ME]);
        expect.soft([r.writes.length, r.s3.filter((c) => !String(c.op).startsWith('presign')).length, r.kms.length], `${route}, ${what}: nothing written, no file looked at, no key used`).toEqual([0, 0, 0]);
        expect.soft(r.s3.filter((c) => String(c.op).startsWith('presign')).length, `${route}, ${what}: no link made`).toBe(0);
      }
    }
    // Cancel naming another person's request: same company, and company B.
    const otherRows = [...me(), ...person(OTHER, [request(OTHER, { n: 1 })]).map((r) => r)];
    const otherProfile = profile({ ...OTHER, sub: SUB.other });
    const sameCo = call({ route: 'myCancel', path: { request_id: reqId(1) } }, { rows: [...otherRows.filter((r) => !(r['sk']?.S === 'PROFILE' && r['pk']?.S?.includes(OTHER.id))), otherProfile] });
    expect.soft([sameCo.status, sameCo.body], `another person's request id, same company: 404 Not found (${asJson(sameCo)})`).toEqual([404, NOT_FOUND]);
    expect.soft(sameCo.writes.length, 'nothing written').toBe(0);
    expect.soft(keyStrings(sameCo).filter((s) => !s.startsWith(`TENANT#${A}#PERSON#${ME.id}`)), 'no key outside the caller\'s own partition').toEqual([]);
    expect.soft(reqOf(sameCo, 1)?.request_status, 'the other person\'s request still waits').toBe('OPEN');
    const coB = call({ route: 'myCancel', who: 'meB', path: { request_id: reqId(1) } }, { rows: [...me(request(ME, { n: 1 })), ...person(ME_B)] });
    expect.soft([coB.status, coB.body], `company B naming company A's request id: 404 Not found (${asJson(coB)})`).toEqual([404, NOT_FOUND]);
    expect.soft(coB.writes.length, 'nothing written').toBe(0);
    expect.soft(keyStrings(coB).filter((s) => !s.startsWith(`TENANT#${B}#`)), 'company B\'s caller never names a company A key').toEqual([]);
    // Lock check M-2 (D-373.6, S-2): the named request is found among an older and a newer one of the person's own (no Limit on the look-up).
    {
      const crowd = person({ ...ME, markers: { tax_number: reqId(3) } }, [...neighbours(ME, 3, 'tax_number'), request(ME, { n: 3, type: 'tax_number' })]);
      const cc = call({ route: 'myCancel', path: { request_id: reqId(3) } }, { rows: crowd });
      expect.soft([cc.status, reqOf(cc, 3)?.request_status], `cancel finds the named request between an older and a newer one (${asJson(cc)})`).toEqual([200, 'CANCELLED']);
      expect.soft([reqOf(cc, 203)?.request_status, reqOf(cc, 303)?.request_status], 'the older and newer requests are untouched').toEqual(['DECLINED', 'CANCELLED']);
    }
    // LEFT and WITHDRAWN.
    for (const status of ['LEFT', 'WITHDRAWN']) {
      const rows = person({ ...ME, status }, [request(ME, { n: 1 })]);
      const list = call({ route: 'myList' }, { rows });
      expect.soft([list.status, list.body?.requests?.length], `${status}: the list works`).toEqual([200, 1]);
      const make = call({ route: 'myCreate', body: goodBody('tax_number') }, { rows, objects });
      expect.soft([make.status, make.body], `${status}: send 409 RECORD_CLOSED (${asJson(make)})`).toEqual([409, { error: 'RECORD_CLOSED' }]);
      expect.soft([make.writes.length, make.kms.filter((c) => c.op === 'Encrypt').length], `${status}: nothing written or encrypted`).toEqual([0, 0]);
      const cancel = call({ route: 'myCancel', path: { request_id: reqId(1) } }, { rows });
      expect.soft([cancel.status, cancel.body], `${status}: cancel 409 RECORD_CLOSED (${asJson(cancel)})`).toEqual([409, { error: 'RECORD_CLOSED' }]);
      expect.soft(cancel.writes.length, `${status}: cancel writes nothing`).toBe(0);
    }
  });

  test('AC-3 Proof link: the right body gives a 15-minute PutObject link for exactly person-requests/<company>/<person>/<proof_id>, binding type and size, and writes nothing; a wrong type, a size over 10 MB or of 0, a missing file name are 400 with upload-link.mjs\'s words', async ({}, testInfo) => {
    once(testInfo);
    const rows = me();
    const good = { request_type: 'bank_account', fileName: 'Bank letter.pdf', contentType: 'application/pdf', fileSize: 120_000 };
    const r = call({ route: 'proofLink', body: good }, { rows });
    expect(r.status, asJson(r)).toBe(200);
    expect.soft(keys(r.body), 'the answer\'s keys').toEqual(['expiresIn', 'headers', 'proof_id', 'url']);
    expect.soft(r.body.proof_id, 'proof_id is prf_ and 26 lower-case base32 characters').toMatch(/^prf_[a-z2-7]{26}$/);
    expect.soft([r.body.expiresIn, r.body.headers], 'expiresIn 900 and the Content-Type header').toEqual([900, { 'Content-Type': 'application/pdf', 'x-amz-tagging': 'proof=unused' }]); // child lock nh-373.4: the answer also names the tag header (NH-435 D-435.2)
    const signed = r.s3.filter((c) => String(c.op).startsWith('presign'));
    expect(signed.length, 'one signed link').toBe(1);
    expect.soft([signed[0]!.op, signed[0]!.bucket, signed[0]!.key], 'a PutObject link into the caller\'s own folder under person-requests/').toEqual(['presign:PutObject', BUCKET, proofKeyOf(ME, r.body.proof_id)]);
    expect.soft([signed[0]!.expiresIn, signed[0]!.putContentType, signed[0]!.putContentLength], '15 minutes, binding the type and the size').toEqual([900, 'application/pdf', 120_000]);
    // Lock check M-3: a header binds the upload only when it is signed (createMyUploadLink signs both); unsigned, any type or size could be sent.
    expect.soft(['content-type', 'content-length'].filter((h) => !(signed[0]!.signableHeaders ?? []).map((x: string) => x.toLowerCase()).includes(h)), 'the link signs content-type and content-length (signableHeaders)').toEqual([]);
    expect.soft(signed[0]!.key, 'no file name and never uploads/ in the key').not.toMatch(/Bank|letter|\.pdf|^uploads\//);
    expect.soft(r.s3.filter((c) => !String(c.op).startsWith('presign')).length, 'no other S3 call').toBe(0);
    expect.soft(r.writes.length, 'nothing written to any table').toBe(0);
    expect.soft(r.headers['cache-control'], 'no-store').toBe('no-store');
    const again = call({ route: 'proofLink', body: good }, { rows });
    expect.soft(again.body?.proof_id, 'a new proof id each time').not.toBe(r.body.proof_id);
    const bad: [string, Record<string, unknown>, string | null][] = [
      ['a wrong type', { ...good, contentType: 'text/plain' }, 'Unsupported contentType. Allowed: PDF, JPG or PNG up to 10 MB. Allowed types: application/pdf, image/jpeg, image/png'],
      ['a size over 10 MB', { ...good, fileSize: 10 * 1024 * 1024 + 1 }, 'fileSize must be a whole number of bytes from 1 to 10485760 (10 MB)'],
      ['a size of 0', { ...good, fileSize: 0 }, 'fileSize must be a whole number of bytes from 1 to 10485760 (10 MB)'],
      ['a missing file name', { request_type: 'bank_account', contentType: 'application/pdf', fileSize: 10 }, 'Missing required fields: fileName'],
      ['a file name of 201 characters', { ...good, fileName: 'x'.repeat(201) }, null],
      ['an unknown request type', { ...good, request_type: 'salary' }, null],
    ];
    for (const [what, body, words] of bad) {
      const b = call({ route: 'proofLink', body }, { rows });
      expect.soft(b.status, `${what}: 400 (${asJson(b)})`).toBe(400);
      if (words) expect.soft(b.body, `${what}: upload-link.mjs's words`).toEqual({ error: words });
      expect.soft([b.s3.length, b.writes.length], `${what}: no link, nothing written`).toEqual([0, 0]);
    }
    const max = call({ route: 'proofLink', body: { ...good, fileSize: 10 * 1024 * 1024, contentType: 'image/png' } }, { rows });
    expect.soft(max.status, `exactly 10 MB of PNG: 200 (${asJson(max)})`).toBe(200);
  });

  test('AC-4 No AI, no onboarding: no bucket notification in infra/s3.tf matches a person-requests/ key; no route of this card writes the documents table or names uploads/; no Lambda of this card imports Textract, Bedrock or ai-guard', async ({}, testInfo) => {
    once(testInfo);
    const s3tf = stripComments(read('infra/s3.tf'));
    const notifications = [...s3tf.matchAll(/resource\s+"aws_s3_bucket_notification"\s+"[^"]+"\s*\{/g)];
    expect(notifications.length, 'infra/s3.tf has its bucket notification(s) (read here)').toBeGreaterThan(0);
    const targets = [...s3tf.matchAll(/(lambda_function|queue|topic)\s*\{([^{}]*)\}/g)].map((m) => m[2]!);
    expect(targets.length, 'the notification targets are read').toBeGreaterThan(0);
    for (const t of targets) {
      const prefix = /filter_prefix\s*=\s*"([^"]*)"/.exec(t)?.[1] ?? '';
      expect.soft(`person-requests/${A}/${ME.id}/${proofId(1)}`.startsWith(prefix), `no notification matches a person-requests/ key (prefix "${prefix}")`).toBe(false);
    }
    for (const l of LAMBDAS) {
      const dir = join(REPO, 'lambda', l);
      expect(existsSync(join(dir, 'index.mjs')), `${l} is built`).toBe(true);
      const src = [join(dir, 'index.mjs'), SHARED].map((f) => readFileSync(f, 'utf8')).join('\n');
      const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
      // child lock nh-373.7: NH-379 adds batsi_line to HR's projection and batsiOf() to the shared file (D-379.10); those exact names only. Any other
      // "batsi", and Textract, Bedrock, ai-guard or anthropic, still fail.
      const code379 = code.replace(/\bbatsi_line\b|\bbatsiOf\b|\bbatsi(?=: batsiOf\()/g, '');
      expect.soft(code, `${l}: never names uploads/`).not.toMatch(/['"`]uploads\//);
      expect.soft(code379, `${l}: no Textract, Bedrock, ai-guard or other AI`).not.toMatch(/textract|bedrock|ai-guard|anthropic|batsi/i);
      expect.soft(code, `${l}: never names the documents table`).not.toMatch(/DOCUMENTS_TABLE|['"`]documents['"`]/);
    }
    // Every table any route of this card names is the core-people table only.
    const rows = me(request(ME, { n: 1 }));
    const runs = [
      call({ route: 'proofLink' }, { rows }), call({ route: 'myCreate', body: goodBody('tax_number') }, { rows, objects: objectFor(7) }), call({ route: 'myList' }, { rows }), call({ route: 'myCancel' }, { rows: me(request(ME, { n: 1 })) }),
      call({ route: 'hrList' }, { rows }), call(hrAsk('hrOne'), { rows }), call(hrAsk('hrProof'), { rows }), call(hrAsk('reveal'), { rows }), call(decide({ decision: 'approve', version: 4 }), { rows: person({ ...ME, markers: { bank_account: reqId(1) } }, [request(ME, { n: 1 })]) }),
    ];
    for (const r of runs) expect.soft(tablesNamed(r).filter((t) => t !== TABLE), `only the core-people table is named (${asJson(r)})`).toEqual([]);
  });

  test('AC-5 Send, values: each type\'s rules, words and boundaries; a bad proof_id is PROOF_MISSING before any S3 call; SAME_AS_NOW for legal name and date of birth only, a bank, ID or tax value ending in the current last four is accepted; a proof whose file is missing, empty, of another type or another person\'s is PROOF_MISSING, and only the caller\'s own key is ever looked at', async ({}, testInfo) => {
    once(testInfo);
    const rows = me();
    const objects = objectFor(7);
    const send = (type: Type, value: unknown, extra: Record<string, unknown> = {}, o: { rows?: Row[]; objects?: Record<string, { size: number; contentType: string }>; now?: string } = {}) =>
      call({ route: 'myCreate', body: { ...goodBody(type), value, ...extra } }, { rows: o.rows ?? rows, objects: o.objects ?? objects, now: o.now });
    const refused = (r: Run, what: string, field: string, words?: string) => {
      expect.soft(r.status, `${what}: 400 (${asJson(r)})`).toBe(400);
      expect.soft(keys(r.body?.problems), `${what}: the problem names ${field}`).toContain(field);
      if (words) expect.soft(r.body?.problems?.[field], `${what}: the words`).toBe(words);
      expect.soft([r.writes.length, r.kms.length, r.s3.length], `${what}: nothing written, encrypted or looked at`).toEqual([0, 0, 0]);
    };
    const accepted = (r: Run, what: string) => expect.soft(r.status, `${what}: 201 (${asJson(r)})`).toBe(201);
    // bank_account (D-373.4: no words are given for its problems; the field is named).
    const bank = (o: Record<string, unknown>) => ({ bank: 'Capitec', account_number: '1520099035', type: 'Savings', ...o });
    refused(send('bank_account', bank({ account_number: '12345' })), 'an account number of 5 digits', 'account_number');
    accepted(send('bank_account', bank({ account_number: '123 456' })), 'an account number of 6 digits after spaces are removed');
    accepted(send('bank_account', bank({ account_number: '1234567890123456' })), 'an account number of 16 digits');
    refused(send('bank_account', bank({ account_number: '12345678901234567' })), 'an account number of 17 digits', 'account_number');
    refused(send('bank_account', bank({ account_number: '15200x9035' })), 'an account number with a letter', 'account_number');
    refused(send('bank_account', bank({ bank: '' })), 'no bank', 'bank');
    refused(send('bank_account', bank({ bank: 'B'.repeat(61) })), 'a bank name of 61 characters', 'bank');
    accepted(send('bank_account', bank({ bank: 'B'.repeat(60) })), 'a bank name of 60 characters');
    refused(send('bank_account', bank({ type: 'Current' })), 'an account type outside Cheque, Savings, Transmission', 'type');
    refused(send('bank_account', bank({ type: undefined })), 'no account type', 'type');
    refused(send('bank_account', bank({ branch: '12345' })), 'a branch code of 5 digits', 'branch');
    accepted(send('bank_account', bank({ branch: '250655' })), 'a branch code of 6 digits');
    // id_number, tax_number, legal_name, date_of_birth (today's and the card's words).
    refused(send('id_number', { id_number: '9407145012091' }), 'a 13-digit ID with a bad check digit', 'id_number', 'Check the ID number. It has 13 digits.');
    refused(send('id_number', { id_number: '940714501209' }), 'a 12-digit ID', 'id_number', 'Check the ID number. It has 13 digits.');
    accepted(send('id_number', { id_number: '940714 5012 090' }), 'a good ID with spaces');
    refused(send('tax_number', { tax_number: '987654321' }), 'a 9-digit tax number', 'tax_number', 'Check the tax number. It has 10 digits.');
    refused(send('tax_number', { tax_number: '98765432101' }), 'an 11-digit tax number', 'tax_number', 'Check the tax number. It has 10 digits.');
    accepted(send('tax_number', { tax_number: '98765 43210' }), 'a 10-digit tax number with a space');
    accepted(send('legal_name', { first_name: 'T'.repeat(100), last_name: 'Dlamini' }), 'a first name of 100 characters');
    refused(send('legal_name', { first_name: 'T'.repeat(101), last_name: 'Dlamini' }), 'a first name of 101 characters', 'first_name', 'Use 100 characters or fewer');
    refused(send('legal_name', { first_name: 'Thandiwe', last_name: '  ' }), 'no last name', 'last_name', 'This is required');
    const tomorrow = '2026-12-13';
    refused(send('date_of_birth', { date_of_birth: tomorrow }), 'a date tomorrow (UTC+2)', 'date_of_birth', 'Check the date');
    accepted(send('date_of_birth', { date_of_birth: '2026-12-12' }), 'today (UTC+2)');
    accepted(send('date_of_birth', { date_of_birth: tomorrow }, {}, { now: '2026-12-12T22:30:00.000Z' }), 'the next day once it is that day in UTC+2 (22:30 UTC)');
    refused(send('date_of_birth', { date_of_birth: '1899-12-31' }), '1899-12-31', 'date_of_birth', 'Check the date');
    accepted(send('date_of_birth', { date_of_birth: '1900-01-01' }), '1900-01-01');
    refused(send('date_of_birth', { date_of_birth: '1994-02-30' }), 'a date that does not exist', 'date_of_birth', 'Check the date');
    const unknown = call({ route: 'myCreate', body: { ...goodBody('bank_account'), request_type: 'salary' } }, { rows, objects });
    expect.soft([unknown.status, unknown.writes.length, unknown.s3.length], `salary or any other type: 400, nothing written (${asJson(unknown)})`).toEqual([400, 0, 0]);
    // A proof_id of another shape: PROOF_MISSING before any S3 call (S-2).
    for (const id of [undefined, '', 'prf_ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'prf_abc', `prf_${'a'.repeat(27)}`, '../uploads/x', `uploads/${ME.id}/x`, `prf_${'a'.repeat(25)}1`]) {
      const r = call({ route: 'myCreate', body: { ...goodBody('bank_account'), proof_id: id } }, { rows, objects });
      expect.soft([r.status, r.body], `proof_id ${JSON.stringify(id)}: 400 PROOF_MISSING (${asJson(r)})`).toEqual([400, { error: 'PROOF_MISSING' }]);
      expect.soft([r.s3.length, r.writes.length, r.kms.length], `proof_id ${JSON.stringify(id)}: no S3 call, nothing written`).toEqual([0, 0, 0]);
    }
    // SAME_AS_NOW: legal name and date of birth only.
    const sameName = send('legal_name', { first_name: 'Thandiwe', last_name: 'Mokoena' });
    expect.soft([sameName.status, sameName.body], `the legal name the record holds: 400 SAME_AS_NOW (${asJson(sameName)})`).toEqual([400, { error: 'SAME_AS_NOW' }]);
    const sameDate = send('date_of_birth', { date_of_birth: '1994-07-14' });
    expect.soft([sameDate.status, sameDate.body], `the date of birth the record holds: 400 SAME_AS_NOW (${asJson(sameDate)})`).toEqual([400, { error: 'SAME_AS_NOW' }]);
    expect.soft([sameName.writes.length, sameDate.writes.length], 'SAME_AS_NOW writes nothing').toEqual([0, 0]);
    accepted(send('bank_account', bank({ account_number: '62009994417' })), 'a bank account ending in the current last four (4417) with another earlier digit (check F-1)');
    accepted(send('id_number', { id_number: '9407149012088' }), 'an ID ending in the current last four (2088) with another earlier digit (check F-1)');
    accepted(send('tax_number', { tax_number: '1111117890' }), 'a tax number ending in the current last four (7890) with another earlier digit (check F-1)');
    // The proof file.
    const proofCases: [string, Record<string, { size: number; contentType: string }>][] = [
      ['no file at that key', {}],
      ['an empty file', objectFor(7, ME, { size: 0, contentType: 'image/png' })],
      ['a file of another type', objectFor(7, ME, { size: 2048, contentType: 'text/html' })],
      ['the same proof id in another person\'s folder', objectFor(7, OTHER)],
      ['the same proof id in company B\'s folder', objectFor(7, ME_B)],
    ];
    for (const [what, objs] of proofCases) {
      const r = call({ route: 'myCreate', body: goodBody('tax_number') }, { rows, objects: objs });
      expect.soft([r.status, r.body], `${what}: 400 PROOF_MISSING (${asJson(r)})`).toEqual([400, { error: 'PROOF_MISSING' }]);
      expect.soft([r.writes.length, r.kms.filter((c) => c.op === 'Encrypt').length], `${what}: nothing written or encrypted`).toEqual([0, 0]);
      expect.soft(r.s3.map((c) => [c.op, c.bucket, c.key]), `${what}: only the caller's own key is looked at, with HeadObject or a ranged GetObject`).toEqual(r.s3.map((c) => [c.op, BUCKET, proofKeyOf(ME, proofId(7))]));
      expect.soft(r.s3.every((c) => c.op === 'HeadObject' || (c.op === 'GetObject' && /^bytes=0-\d+$/.test(String(c.range ?? '')))), `${what}: HeadObject or a ranged GetObject only (never a download)`).toBe(true);
    }
    const okRun = call({ route: 'myCreate', body: goodBody('tax_number') }, { rows, objects });
    expect(okRun.status, asJson(okRun)).toBe(201);
    expect.soft(okRun.s3.filter((c) => c.op === 'GetObject').length, 'a good send looks at the file once').toBe(1); // child lock nh-373.4: the tag call (PutObjectTagging) is not a look; judged in nh-435.spec.ts AC-5
    expect.soft([okRun.s3[0]!.bucket, okRun.s3[0]!.key], 'exactly person-requests/<company>/<person>/<proof_id>').toEqual([BUCKET, proofKeyOf(ME, proofId(7))]);
  });

  test('AC-6 Send, the write: bank, ID and tax are encrypted with KMS_KEY_ARN and the exact plain text and stored as { ct, last4 } with no plain digits; legal name and date stored plain; one transaction (REQ with attribute_not_exists(pk) and req_open, PROFILE marker with attribute_not_exists); no version change; origin self; a second request of a type is 409 REQUEST_OPEN; bank and ID can both wait; a failed encrypt is 500 and nothing written', async ({}, testInfo) => {
    once(testInfo);
    const objects = objectFor(7);
    const plainOf: Record<string, string> = { bank_account: JSON.stringify(NEW_BANK), id_number: NEW.id_number.plain, tax_number: NEW.tax_number.plain };
    for (const type of TYPES) {
      const r = call({ route: 'myCreate', body: goodBody(type) }, { rows: me(), objects });
      expect(r.status, `${type}: 201 (${asJson(r)})`).toBe(201);
      const enc = r.kms.filter((c) => c.op === 'Encrypt');
      const reqs = reqsOf(r);
      expect(reqs.length, `${type}: one REQ item`).toBe(1);
      const q = reqs[0];
      if (SECURE_TYPES.includes(type)) {
        expect.soft(enc.map((c) => [c.keyId, c.plain]), `${type}: one Encrypt with KeyId = KMS_KEY_ARN and the exact plain text`).toEqual([[KEY_ARN, plainOf[type]]]);
        expect.soft(keys(q.new_value), `${type}: new_value is { ct, last4 }`).toEqual(['ct', 'last4']);
        expect.soft(q.new_value.ct, `${type}: ct is the ciphertext KMS gave`).toBe(Buffer.from(`kms:${KEY_ARN}|${plainOf[type]}`, 'utf8').toString('base64'));
        expect.soft(q.new_value.last4, `${type}: last4`).toBe(NEW[type as 'id_number'].last4);
        const text = JSON.stringify(q);
        const digits = type === 'bank_account' ? NEW_BANK.account_number : plainOf[type]!;
        expect.soft(text.includes(digits) || text.includes(digits.slice(0, -4)), `${type}: no plain digits anywhere in the item`).toBe(false);
        expect.soft(JSON.stringify(r.writes.map((c) => c.input)).includes(digits), `${type}: no plain digits in any write`).toBe(false);
      } else {
        expect.soft(enc.length, `${type}: nothing encrypted`).toBe(0);
        const want = type === 'legal_name' ? ['Thandiwe', 'Dlamini'] : ['1994-07-15'];
        for (const w of want) expect.soft(JSON.stringify(q.new_value), `${type}: stored plain (${w})`).toContain(w);
      }
      expect.soft([q.request_type, q.request_status, q.origin, q.changed_by, q.tenant_id, q.person_id], `${type}: type, OPEN, origin self, the sub, company and person`).toEqual([type, 'OPEN', 'self', SUB.me, A, ME.id]);
      expect.soft(q.request_id, `${type}: request_id is req_ and a UUID v7`).toMatch(/^req_[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      expect.soft([q.created_at, q.req_open, q.proof_document_id, q.proof_file_name, q.display_name], `${type}: created_at, req_open, the proof, the file name, the display name`).toEqual([NOW, NOW, proofId(7), 'Proof, 12 Dec 2026.png', 'Thandi Mokoena']);
      expect.soft(q.pk, `${type}: in the caller's own partition`).toBe(`TENANT#${A}#PERSON#${ME.id}`);
      expect.soft(q.sk, `${type}: sk starts REQ#<created_at>#`).toBe(`REQ#${NOW}#${q.request_id}`);
      const t = tx(r);
      expect(t.length, `${type}: one transaction`).toBe(1);
      const items = transactItems(r);
      expect.soft(items.map((i) => i.op).sort(), `${type}: a Put and an Update`).toEqual(['Put', 'Update']);
      const put = items.find((i) => i.op === 'Put')!.input;
      expect.soft(resolved(put.ConditionExpression, put.ExpressionAttributeNames), `${type}: the Put has attribute_not_exists(pk)`).toMatch(/attribute_not_exists\(\s*pk\s*\)/);
      const upd = items.find((i) => i.op === 'Update')!.input;
      expect.soft(upd.Key?.sk?.S, `${type}: the Update is on the PROFILE`).toBe('PROFILE');
      const cond = resolved(upd.ConditionExpression, upd.ExpressionAttributeNames);
      expect.soft(cond, `${type}: the PROFILE condition holds the company and attribute_not_exists(${MARKER[type]})`).toMatch(new RegExp(`(?=[\\s\\S]*tenant_id\\s*=)(?=[\\s\\S]*attribute_not_exists\\(\\s*${MARKER[type]}\\s*\\))`));
      expect.soft(resolved(upd.UpdateExpression, upd.ExpressionAttributeNames), `${type}: no version change`).not.toMatch(/\bversion\b/);
      const p = profileOf(r);
      expect.soft([p[MARKER[type]], p.version], `${type}: the marker names the request, version stays 4`).toEqual([q.request_id, 4]);
      expect.soft(r.body, `${type}: the answer is the request as the list shows it`).toEqual({
        request_id: q.request_id, request_type: type, status: 'waiting', created_at: NOW, decided_at: null, effective_from: null, reason: null, file_name: 'Proof, 12 Dec 2026.png',
        ...(SECURE_TYPES.includes(type) ? { asked_last4: NEW[type as 'id_number'].last4 } : {}),
      });
      expect.soft(r.headers['cache-control'], `${type}: no-store`).toBe('no-store');
    }
    // A second request of the same type.
    for (const type of TYPES) {
      const rows = person({ ...ME, markers: { [type]: reqId(1) } }, [request(ME, { n: 1, type })]);
      const r = call({ route: 'myCreate', body: goodBody(type) }, { rows, objects });
      expect.soft([r.status, r.body], `${type} while one waits: 409 REQUEST_OPEN (${asJson(r)})`).toEqual([409, { error: 'REQUEST_OPEN' }]);
      expect.soft(reqsOf(r).length, `${type}: still one request`).toBe(1);
    }
    // A bank request and an ID request can both wait.
    const both = call({ route: 'myCreate', body: goodBody('id_number') }, { rows: person({ ...ME, markers: { bank_account: reqId(1) } }, [request(ME, { n: 1 })]), objects });
    expect.soft(both.status, `an ID request while a bank request waits: 201 (${asJson(both)})`).toBe(201);
    expect.soft(reqsOf(both).filter((q) => q.request_status === 'OPEN').map((q) => q.request_type).sort(), 'both wait').toEqual(['bank_account', 'id_number']);
    // A failed encrypt.
    const failed = call({ route: 'myCreate', body: goodBody('bank_account') }, { rows: me(), objects, kmsEncryptFail: true });
    expect.soft([failed.status, failed.body], `a failed encrypt: 500 Something went wrong (${asJson(failed)})`).toEqual([500, FAILED]);
    expect.soft([failed.writes.length, reqsOf(failed).length], 'and nothing written').toEqual([0, 0]);
  });

  test('AC-7 List and cancel: the list\'s projection is exactly D-373.10\'s paths; the newest 10; status words; a declined request shows its reason; never a ciphertext, previous value, decider or plain new value; cancel only from OPEN (else 409 NOT_WAITING), in one transaction that closes the request and removes req_open and the marker, version unchanged', async ({}, testInfo) => {
    once(testInfo);
    const reqs = Array.from({ length: 12 }, (_x, i) => request(ME, {
      n: i + 1, at: `2026-12-${String(i + 1).padStart(2, '0')}T09:00:00.000Z`, type: TYPES[i % 5],
      status: i === 11 ? 'OPEN' : i === 10 ? 'DECLINED' : i === 9 ? 'APPROVED' : i === 8 ? 'CANCELLED' : 'APPROVED',
      ...(i === 10 ? { reason: 'The letter is for another account.', decidedAt: '2026-12-11T10:00:00.000Z', decidedBy: SUB.hr, decidedByName: 'Naledi Sithole' } : {}),
      ...(i === 9 ? { decidedAt: '2026-12-10T10:00:00.000Z', decidedBy: SUB.hr, decidedByName: 'Naledi Sithole', effective: '2026-12-10', previous: { ct: ct('OLD-PREVIOUS-VALUE'), last4: '1111' }, reason: 'planted reason on an approved one' } : {}),
    }));
    const rows = me(...reqs);
    const r = call({ route: 'myList' }, { rows });
    expect(r.status, asJson(r)).toBe(200);
    const q = r.queries.filter((c) => !c.input?.IndexName);
    expect(q.length, 'one Query of the person\'s partition (pages aside)').toBeGreaterThan(0);
    for (const c of q) {
      expect.soft(projected(c).sort(), 'the projection is exactly D-373.10\'s paths').toEqual(LIST_PATHS);
      expect.soft(resolved(c.input.KeyConditionExpression, c.input.ExpressionAttributeNames), 'begins_with REQ#').toMatch(/begins_with\(\s*sk\s*,/);
      expect.soft(c.input.ScanIndexForward, 'newest first').toBe(false);
    }
    expect.soft(keys(r.body), 'the answer is { requests }').toEqual(['requests']);
    const list = r.body.requests as any[];
    expect.soft(list.map((x) => x.request_id), 'the newest 10, newest first').toEqual(Array.from({ length: 10 }, (_x, i) => reqId(12 - i)));
    for (const x of list) expect.soft(keys(x), `${x.request_id}: its keys`).toEqual(SECURE_TYPES.includes(x.request_type) ? [...MINE_KEYS, 'asked_last4'].sort() : MINE_KEYS);
    const byId = (n: number) => list.find((x) => x.request_id === reqId(n));
    expect.soft(byId(12)?.status, 'OPEN is waiting').toBe('waiting');
    expect.soft([byId(11)?.status, byId(11)?.reason, byId(11)?.decided_at], 'DECLINED is declined, with its reason').toEqual(['declined', 'The letter is for another account.', '2026-12-11T10:00:00.000Z']);
    expect.soft([byId(10)?.status, byId(10)?.reason, byId(10)?.effective_from], 'APPROVED is approved, no reason, with its day').toEqual(['approved', null, '2026-12-10']);
    expect.soft(byId(9)?.status, 'CANCELLED is cancelled').toBe('cancelled');
    expect.soft(byId(12)?.file_name, 'the file name').toBe('Bank letter, 10 Dec 2026.pdf');
    // Even when the store answers whole items, the answer holds no value, ciphertext, previous value or decider.
    const leaky = call({ route: 'myList' }, { rows, ignoreProjection: true });
    for (const run of [r, leaky]) {
      for (const bad of [...VALUES, ct('OLD-PREVIOUS-VALUE'), 'OLD-PREVIOUS-VALUE', SUB.hr, 'Naledi', 'Dlamini', '1994-07-15', 'previous_value', 'decided_by', 'new_value', proofId(1)]) {
        expect.soft(run.raw.includes(bad), `the list never holds ${bad.slice(0, 40)}`).toBe(false);
      }
    }
    expect.soft(r.headers['cache-control'], 'no-store').toBe('no-store');
    // Cancel.
    const open = person({ ...ME, markers: { tax_number: reqId(3) } }, [request(ME, { n: 3, type: 'tax_number' })]);
    const c = call({ route: 'myCancel', path: { request_id: reqId(3) } }, { rows: open });
    expect(c.status, asJson(c)).toBe(200);
    const after = reqOf(c, 3);
    expect.soft([after.request_status, after.req_open, after.decided_by, after.origin], 'the request is CANCELLED, req_open gone, decided by the caller, origin self').toEqual(['CANCELLED', undefined, SUB.me, 'self']);
    const p = profileOf(c);
    expect.soft([p[MARKER.tax_number], p.version], 'the marker is removed, version unchanged').toEqual([undefined, 4]);
    expect.soft(tx(c).length, 'one transaction').toBe(1);
    expect.soft(c.writes.length, 'and no other write').toBe(1);
    const markerUpdate = transactItems(c).find((i) => i.input?.Key?.sk?.S === 'PROFILE')?.input;
    expect.soft(resolved(markerUpdate?.ConditionExpression, markerUpdate?.ExpressionAttributeNames), 'the marker is removed only while it names this request').toMatch(new RegExp(`${MARKER.tax_number}\\s*=`));
    expect.soft(keys(c.body), 'the answer is the list').toEqual(['requests']);
    expect.soft(c.body.requests?.[0]?.status, 'which shows it cancelled').toBe('cancelled');
    for (const status of ['APPROVED', 'DECLINED', 'CANCELLED'] as const) {
      const r2 = call({ route: 'myCancel', path: { request_id: reqId(3) } }, { rows: me(request(ME, { n: 3, status })) });
      expect.soft([r2.status, r2.body], `cancel of a ${status} request: 409 NOT_WAITING (${asJson(r2)})`).toEqual([409, { error: 'NOT_WAITING' }]);
      expect.soft(r2.writes.length, `${status}: nothing written`).toBe(0);
    }
    const missing = call({ route: 'myCancel', path: { request_id: reqId(99) } }, { rows: open });
    expect.soft([missing.status, missing.body, missing.writes.length], 'a request id the person does not have: 404, nothing written').toEqual([404, NOT_FOUND, 0]);
  });

  test('AC-8 HR routes refuse others: an employee, a manager, a guest, an access token, no groups and the Agent API get 403 with D-373.12\'s words and no read; company B\'s HR on a company A person or request is 404 like a made-up id; the list holds only the token\'s company, oldest first, paged at 50, and a next naming another company is refused', async ({}, testInfo) => {
    once(testInfo);
    const rows = person({ ...ME, markers: { bank_account: reqId(1) } }, [request(ME, { n: 1 })]);
    for (const route of HR_ROUTES) {
      for (const who of ['hrA', 'adminA', 'oldAdminA'] as const) {
        const ok = call(route === 'hrList' ? { route, who } : hrAsk(route, 1, { who, ...(route === 'decide' ? { body: { decision: 'decline', reason: 'Not this one.' } } : {}) }), { rows });
        expect.soft(ok.status, `${who} on ${route}: allowed (${asJson(ok)})`).toBeLessThan(300);
      }
      for (const who of NOT_HR) {
        const r = call(route === 'hrList' ? { route, who } : hrAsk(route, 1, { who }), { rows });
        expect.soft([r.status, r.body], `${who} on ${route}: 403 (${asJson(r)})`).toEqual([403, route === 'decide' ? DECIDE_REFUSED : READ_REFUSED]);
        expect.soft([r.dynamo.length, r.kms.length, r.events.length, r.s3.length], `${who} on ${route}: no read`).toEqual([0, 0, 0, 0]);
      }
      if (route === 'hrList') continue;
      const madeUp = call(hrAsk(route, 1, { path: { id: pid(77, 'mad'), request_id: reqId(1) } }), { rows });
      const fromB = call(hrAsk(route, 1, { who: 'hrB' }), { rows: [...rows, ...person(ME_B)] });
      expect.soft([madeUp.status, madeUp.body], `${route}: a made-up person id is 404 Not found`).toEqual([404, NOT_FOUND]);
      expect.soft([fromB.status, fromB.body], `${route}: company B's HR on company A's person and request: 404 Not found, as a made-up id (${asJson(fromB)})`).toEqual([madeUp.status, madeUp.body]);
      expect.soft([fromB.writes.length, fromB.kms.length, fromB.events.length, fromB.s3.length], `${route}: company B's HR: nothing written, decrypted, logged or linked`).toEqual([0, 0, 0, 0]);
      expect.soft(keyStrings(fromB).filter((s) => !s.startsWith(`TENANT#${B}#`)), `${route}: company B's HR never names a company A key`).toEqual([]);
      const badId = call(hrAsk(route, 1, { path: { id: 'x/../y', request_id: reqId(1) } }), { rows });
      expect.soft([badId.status, badId.body], `${route}: a malformed person id is 400 BAD_ID`).toEqual([400, { error: 'BAD_ID' }]);
    }
    // The list.
    const people = Array.from({ length: 53 }, (_x, i) => ({ id: pid(100 + i, 'lst') }));
    const listRows: Row[] = [
      ...people.flatMap((p, i) => [profile({ ...p, sub: `sub-list-${i}` }), request(p, { n: 100 + i, at: `2026-12-${String(1 + (i % 9)).padStart(2, '0')}T${String(10 + (i % 12)).padStart(2, '0')}:00:00.000Z`, type: TYPES[i % 5] })]),
      ...person(ME_B, [request(ME_B, { n: 500, at: '2026-11-01T09:00:00.000Z' })]),
      request(ME, { n: 501, status: 'APPROVED', at: '2026-11-02T09:00:00.000Z' }),
    ];
    const first = call({ route: 'hrList' }, { rows: listRows });
    expect(first.status, asJson(first)).toBe(200);
    const iq = first.queries.filter((c) => c.input?.IndexName === 'open_requests');
    expect(iq.length, 'one Query on open_requests').toBe(1);
    expect.soft([iq[0]!.input.Limit, iq[0]!.input.ScanIndexForward], 'Limit 50, oldest first').toEqual([50, true]);
    expect.soft(JSON.stringify(iq[0]!.input.ExpressionAttributeValues), 'keyed on the token\'s company').toContain(A);
    expect.soft(first.queries.length + first.dynamo.filter((c) => c.op === 'GetItem').length, 'no other read').toBe(1);
    expect.soft(keys(first.body), 'the answer is { requests, next }').toEqual(['next', 'requests']);
    const got = first.body.requests as any[];
    expect.soft(got.length, 'a page of 50').toBe(50);
    for (const x of got) expect.soft(keys(x), 'each line\'s keys').toEqual(HR_LIST_ITEM_KEYS);
    const created = got.map((x) => x.created_at);
    expect.soft(created, 'oldest first').toEqual([...created].sort());
    expect.soft(got.some((x) => x.request_id === reqId(500) || x.request_id === reqId(501)), 'company B\'s request and a decided one are not listed').toBe(false);
    expect.soft(typeof first.body.next, 'a next for the rest').toBe('string');
    const second = call({ route: 'hrList', query: { next: first.body.next } }, { rows: listRows });
    expect.soft([second.status, second.body?.requests?.length, second.body?.next], `the next page: the last 3 and no next (${asJson(second)})`).toEqual([200, 3, null]);
    expect.soft(new Set([...got, ...(second.body?.requests ?? [])].map((x: any) => x.request_id)).size, 'all 53 waiting requests, none twice').toBe(53);
    const bNext = Buffer.from(JSON.stringify({ pk: { S: `TENANT#${B}#PERSON#${ME_B.id}` }, sk: { S: `REQ#2026-11-01T09:00:00.000Z#${reqId(500)}` }, tenant_id: { S: B }, req_open: { S: '2026-11-01T09:00:00.000Z' } })).toString('base64');
    const refusedNext = call({ route: 'hrList', query: { next: bNext } }, { rows: listRows });
    expect.soft(refusedNext.status, `a next naming company B: 400 (${asJson(refusedNext)})`).toBe(400);
    expect.soft(refusedNext.queries.length, 'and no read').toBe(0);
    const junk = call({ route: 'hrList', query: { next: 'not-base64-json' } }, { rows: listRows });
    expect.soft([junk.status, junk.queries.length], 'a next that is not a key: 400, no read').toEqual([400, 0]);
    // A wrong index answer: another company's line is dropped.
    const planted = call({ route: 'hrList' }, { rows: me(request(ME, { n: 1 })), indexPlant: { index: 'open_requests', rows: [request(ME_B, { n: 500 })] } });
    expect.soft((planted.body?.requests ?? []).map((x: any) => x.request_id), 'another company\'s line is dropped').toEqual([reqId(1)]);
    expect.soft(planted.raw.includes(B), 'company B is not named').toBe(false);
    expect.soft(logObjects(planted).some((l) => l.message === 'PERSON_ITEM_DROPPED'), 'and PERSON_ITEM_DROPPED is logged').toBe(true);
    // B's HR sees B's only.
    const bList = call({ route: 'hrList', who: 'hrB' }, { rows: listRows });
    expect.soft((bList.body?.requests ?? []).map((x: any) => x.request_id), 'company B\'s HR: company B\'s request only').toEqual([reqId(500)]);
  });

  test('AC-9 One request, proof and Show: D-373.14\'s answer exactly (keys at every level, plain legal name and date, last-4 for the others, own right for the sub and for a case-different email); the proof link is logged on the bus first (a failed entry: 500, no link), then a 5-minute GetObject of the request\'s own key; Show of the asked value writes its SHOW item and bus entry before Decrypt, refused for a decided request and for name and date, and fails safe', async ({}, testInfo) => {
    once(testInfo);
    const bankRows = me(request(ME, { n: 1 }));
    const one = call(hrAsk('hrOne'), { rows: bankRows });
    expect(one.status, asJson(one)).toBe(200);
    expect.soft(withoutChecks(one.body), 'D-373.14\'s answer for a bank request').toEqual({ // child lock nh-374.1: HR's answer for a bank request also carries `checks` (nh-374.spec.ts AC-A4 judges it)
      request: {
        request_id: reqId(1), request_type: 'bank_account', status: 'waiting', created_at: '2026-12-10T16:01:00.000Z', person_name: 'Thandi Mokoena',
        now: { held: true, last4: '4417' }, asked: { last4: '9035' }, file_name: 'Bank letter, 10 Dec 2026.pdf', decided_at: null, decided_by_name: null, reason: null, effective_from: null, own: false,
      },
      person: { status: 'ACTIVE', version: 4 },
    });
    expect.soft([keys(withoutChecks(one.body)), keys(withoutChecks(one.body)?.request), keys(one.body?.person)], 'keys at every level').toEqual([HR_TOP, HR_REQUEST_KEYS, HR_PERSON_KEYS]);
    expect.soft(one.headers['cache-control'], 'no-store').toBe('no-store');
    // child lock nh-374: the guard's Query on the bank_account index (company and hash) reads only keys and counts, no projection asked
    for (const c of one.dynamo.filter((x) => (x.op === 'GetItem' || x.op === 'Query') && x.input?.IndexName !== 'bank_account')) {
      expect.soft(c.input?.ProjectionExpression, `${c.op} ${c.input?.Key?.sk?.S ?? ''}: a projection`).toBeTruthy();
      expect.soft(projected(c).filter((p) => p.split('.').includes('ct') || p === 'new_value' || p === 'previous_value' || ['id_number', 'tax_number', 'bank_account'].includes(p)), `${c.op}: the projection names no ciphertext`).toEqual([]);
    }
    const leaky = call(hrAsk('hrOne'), { rows: bankRows, ignoreProjection: true });
    for (const bad of VALUES) expect.soft(leaky.raw.includes(bad), `even with whole items, never ${bad.slice(0, 30)}`).toBe(false);
    const name = call(hrAsk('hrOne', 2), { rows: me(request(ME, { n: 2, type: 'legal_name' })) });
    expect.soft([name.body?.request?.now, name.body?.request?.asked], 'legal name: plain now and asked').toEqual([{ first_name: 'Thandiwe', last_name: 'Mokoena' }, { first_name: 'Thandiwe', last_name: 'Dlamini' }]);
    expect.soft(name.body?.request?.asked?.last4, 'legal name: no last4').toBeUndefined();
    const date = call(hrAsk('hrOne', 3), { rows: me(request(ME, { n: 3, type: 'date_of_birth' })) });
    expect.soft([date.body?.request?.now, date.body?.request?.asked], 'date of birth: plain now and asked').toEqual([{ date: '1994-07-14' }, { date: '1994-07-15' }]);
    const noTax = call(hrAsk('hrOne', 4), { rows: [profile(ME), secureOf(ME, { bank_account: { plain: BANK, last4: '4417' } }), request(ME, { n: 4, type: 'tax_number' })] });
    expect.soft([noTax.body?.request?.now, noTax.body?.request?.asked], 'tax with none held: held false, last4 null; asked last4').toEqual([{ held: false, last4: null }, { last4: '3210' }]);
    for (const [who, own] of [['hrA', false], ['hrIsMe', true], ['hrMailMe', true], ['hrMailMeUnverified', false], ['adminA', false]] as [Who, boolean][]) {
      const r = call(hrAsk('hrOne', 1, { who }), { rows: bankRows });
      expect.soft([r.status, r.body?.request?.own], `${who}: own ${own}`).toEqual([200, own]);
    }
    const nope = call(hrAsk('hrOne', 99), { rows: bankRows });
    expect.soft([nope.status, nope.body], 'a request id the person does not have: 404 Not found').toEqual([404, NOT_FOUND]);
    const otherOne = call(hrAsk('hrOne', 1, { path: { id: OTHER.id, request_id: reqId(1) } }), { rows: [...bankRows, ...person(OTHER)] });
    expect.soft([otherOne.status, otherOne.body], 'a request id named under another person: 404 Not found').toEqual([404, NOT_FOUND]);
    const failing = call(hrAsk('hrOne'), { rows: bankRows, fail: { service: 'dynamodb', ops: ['GetItem'], message: 'boom 62001234417' } });
    expect.soft([failing.status, failing.body], 'a failing read: 500 Something went wrong').toEqual([500, FAILED]);
    // The proof link.
    const proof = call(hrAsk('hrProof'), { rows: bankRows });
    expect(proof.status, asJson(proof)).toBe(200);
    expect.soft(order(proof).filter((o) => o === 'PutEvents' || o.startsWith('presign')), 'the bus entry first, then the link').toEqual(['PutEvents', 'presign:GetObject']);
    const ev = proof.events[0]!;
    expect.soft([ev.bus, ev.source, ev.detailType], 'on the bus as person.proof_opened').toEqual([BUS, 'naleko.people', 'person.proof_opened']);
    expect.soft(keys(ev.detail), 'ids only').toEqual(['actor', 'opened_at', 'opened_by_sub', 'person_id', 'request_id', 'request_type', 'tenant_id']);
    expect.soft([ev.detail.tenant_id, ev.detail.person_id, ev.detail.request_id, ev.detail.request_type, ev.detail.opened_by_sub, ev.detail.opened_at, ev.detail.actor], 'its values').toEqual([A, ME.id, reqId(1), 'bank_account', SUB.hr, NOW, 'HUMAN']);
    const link = proof.s3.find((c) => c.op === 'presign:GetObject')!;
    expect.soft([link.bucket, link.key, link.expiresIn], 'a 5-minute GetObject of the request\'s own proof key').toEqual([BUCKET, proofKeyOf(ME, proofId(1)), 300]);
    expect.soft(link.disposition, 'inline, with the file name cleaned').toBe('inline; filename="Bank letter 10 Dec 2026.pdf"');
    expect.soft(proof.body?.expiresIn, 'expiresIn 300').toBe(300);
    expect.soft(keys(proof.body), 'the answer is { url, expiresIn }').toEqual(['expiresIn', 'url']);
    expect.soft(proof.headers['cache-control'], 'no-store').toBe('no-store');
    const trick = call(hrAsk('hrProof'), { rows: me(request(ME, { n: 1, proof: `${proofId(1)}/../../${OTHER.id}/x`, file: 'x"; y=.pdf' })) });
    if (trick.status === 200) {
      const k = trick.s3.find((c) => c.op === 'presign:GetObject')?.key ?? '';
      expect.soft(k.startsWith(`person-requests/${A}/${ME.id}/`), 'the link stays in the person\'s own folder').toBe(true);
      expect.soft(trick.s3.find((c) => c.op === 'presign:GetObject')?.disposition, 'no quote or semicolon from the file name reaches the header').toMatch(/^inline; filename="[A-Za-z0-9._\- ]*"$/);
    }
    for (const [what, w] of [['a failed bus entry', { eventsPartial: { failIndex: 0 } }], ['a bus that throws', { fail: { service: 'events', message: 'timed out' } }]] as [string, any][]) {
      const r = call(hrAsk('hrProof'), { rows: bankRows, ...w });
      expect.soft([r.status, r.body], `${what}: 500 Something went wrong`).toEqual([500, FAILED]);
      expect.soft(r.s3.length, `${what}: no link`).toBe(0);
    }
    // Lock check M-2 (D-373.6, S-2): one request and its Show are found among an older and a newer one (no Limit on the look-up).
    {
      const crowd = me(...neighbours(ME, 1), request(ME, { n: 1 }));
      const o = call(hrAsk('hrOne'), { rows: crowd });
      expect.soft([o.status, o.body?.request?.request_id, o.body?.request?.status, o.body?.request?.asked], `one request found between an older and a newer one (${asJson(o)})`).toEqual([200, reqId(1), 'waiting', { last4: '9035' }]);
    }
    // Show of the asked-for value.
    const { shapeReveal } = await import(pathToFileURL(join(REPO, 'lambda', 'shared', 'people-reveal.mjs')).href);
    for (const type of SECURE_TYPES) {
      const rows = me(request(ME, { n: 5, type }));
      const r = call(hrAsk('reveal', 5), { rows });
      expect(r.status, `${type}: 200 (${asJson(r)})`).toBe(200);
      const want = await shapeReveal({ field: type, held: ct(NEW[type as 'id_number'].plain), open: async () => NEW[type as 'id_number'].plain, log: () => {} });
      expect.soft([r.status, r.body], `${type}: NH-370's answer shape for the asked value`).toEqual([want.status, want.body]);
      expect.soft(order(r).filter((o) => ['TransactWriteItems', 'PutEvents', 'Decrypt'].includes(o)), `${type}: SHOW item, then the bus entry, then Decrypt`).toEqual(['TransactWriteItems', 'PutEvents', 'Decrypt']);
      const shows = itemsOf(r, 'SHOW').map(plain);
      expect.soft(shows.map((s) => [s.field, s.request_id]), `${type}: one SHOW item naming the field and the request`).toEqual([[type, reqId(5)]]);
      expect.soft(JSON.stringify(shows).match(/ct|last4|9035|3210|2090/g), `${type}: the SHOW item holds no value`).toBeNull();
      expect.soft([r.events[0]?.detailType, r.events[0]?.detail?.request_id, r.events[0]?.detail?.field], `${type}: person.field_shown with the request id`).toEqual(['person.field_shown', reqId(5), type]);
      expect.soft(JSON.stringify(r.events.map((e) => e.detail)).includes(NEW[type as 'id_number'].plain.slice(-6)), `${type}: no value on the bus`).toBe(false);
      expect.soft(r.kms.filter((c) => c.op === 'Decrypt').map((c) => c.keyId), `${type}: Decrypt with KeyId = KMS_KEY_ARN`).toEqual([KEY_ARN]);
      expect.soft(r.headers['cache-control'], `${type}: no-store`).toBe('no-store');
    }
    for (const status of ['APPROVED', 'DECLINED', 'CANCELLED'] as const) {
      const r = call(hrAsk('reveal', 5), { rows: me(request(ME, { n: 5, status })) });
      expect.soft([r.status, r.body], `Show on a ${status} request: 409 NOT_WAITING`).toEqual([409, { error: 'NOT_WAITING' }]);
      expect.soft([r.kms.length, r.writes.length, r.events.length], `${status}: no Decrypt, no SHOW, no bus entry`).toEqual([0, 0, 0]);
    }
    for (const type of ['legal_name', 'date_of_birth'] as const) {
      const r = call(hrAsk('reveal', 5), { rows: me(request(ME, { n: 5, type })) });
      expect.soft([r.status, r.body], `Show on a ${type} request: 400 Unknown field`).toEqual([400, { error: 'Unknown field' }]);
      expect.soft([r.kms.length, r.writes.length, r.events.length], `${type}: nothing`).toEqual([0, 0, 0]);
    }
    {
      const crowd = me(...neighbours(ME, 5), request(ME, { n: 5 }));
      const r = call(hrAsk('reveal', 5), { rows: crowd });
      expect.soft(r.status, `Show finds the named request between an older and a newer one (${asJson(r)})`).toBe(200);
      expect.soft(r.raw.includes(NEW_BANK.account_number), 'Show answers the named request\'s value').toBe(true);
      expect.soft(r.raw.includes('1100000001'), 'never another request\'s value').toBe(false);
      expect.soft(itemsOf(r, 'SHOW').map(plain).map((x) => x.request_id), 'the SHOW item names the named request').toEqual([reqId(5)]);
    }
    const showRows = me(request(ME, { n: 5 }));
    const safe: [string, any, (r: Run) => void][] = [
      ['the SHOW write fails', { failTransactItem: { index: 0 } }, (r) => expect.soft([r.events.length, r.kms.filter((c) => c.op === 'Decrypt').length], 'no bus entry, no Decrypt').toEqual([0, 0])],
      ['the bus entry fails', { eventsPartial: { failIndex: 0 } }, (r) => expect.soft(r.kms.filter((c) => c.op === 'Decrypt').length, 'no Decrypt').toBe(0)],
      ['the bus throws', { fail: { service: 'events', message: 'timed out' } }, (r) => expect.soft(r.kms.filter((c) => c.op === 'Decrypt').length, 'no Decrypt').toBe(0)],
      ['KMS fails', { kmsFail: true }, () => {}],
      ['the ciphertext is under another key', { rows: me(request(ME, { n: 5, value: { ct: ct(NEW.bank_account.plain, OTHER_KEY_ARN), last4: '9035' } })) }, () => {}],
    ];
    for (const [what, w, more] of safe) {
      const r = call(hrAsk('reveal', 5), { rows: showRows, ...w });
      expect.soft([r.status, r.body], `${what}: 500 Something went wrong (${asJson(r)})`).toEqual([500, FAILED]);
      expect.soft(r.raw.includes(NEW_BANK.account_number) || r.raw.includes('9035'), `${what}: no value`).toBe(false);
      more(r);
    }
  });

  test('AC-10 Decide: approve copies the asked value onto SECURE byte for byte with no Decrypt or Encrypt, keeps previous_value, effective_from in UTC+2, version + 1 under the expected-version condition, HIST changed only, origin hr; legal name and date set the PROFILE with old and new; decline needs a reason and changes nothing on the record; own request refused by sub or email; another HR, an Admin and the old admin group allowed; NOT_WAITING, RECORD_CLOSED, CHANGED', async ({}, testInfo) => {
    once(testInfo);
    const waiting = (type: Type, n = 1, p: Parameters<typeof person>[0] = ME, sec?: Row | null) => {
      const rows = person({ ...p, markers: { [type]: reqId(n) } }, [request(p, { n, type })]);
      return sec === undefined ? rows : sec === null ? rows.filter((r) => r['sk']?.S !== 'SECURE') : rows.map((r) => (r['sk']?.S === 'SECURE' ? sec : r));
    };
    const oldSecure = plain(secureOf(ME));
    // Lock check M-2 (D-373.6, S-2): decide finds the named request between an older and a newer one of the same type (no Limit on the look-up).
    {
      const crowd = person({ ...ME, markers: { bank_account: reqId(1) } }, [...neighbours(ME, 1), request(ME, { n: 1 })]);
      const r = call(decide({ decision: 'approve', version: 4 }), { rows: crowd });
      expect.soft([r.status, reqOf(r, 1)?.request_status], `approve finds the named request (${asJson(r)})`).toEqual([200, 'APPROVED']);
      expect.soft(secureAfter(r)?.bank_account, 'SECURE takes the named request\'s value, not a neighbour\'s').toEqual(plain(request(ME, { n: 1 })).new_value);
      expect.soft([reqOf(r, 201)?.request_status, reqOf(r, 301)?.request_status], 'the older and newer requests are untouched').toEqual(['DECLINED', 'CANCELLED']);
    }
    for (const type of SECURE_TYPES) {
      const r = call(decide({ decision: 'approve', version: 4 }), { rows: waiting(type), now: '2026-12-31T22:30:00.000Z' });
      expect(r.status, `${type}: 200 (${asJson(r)})`).toBe(200);
      expect.soft(r.kms.length, `${type}: no Decrypt and no Encrypt`).toBe(0);
      expect.soft(tx(r).length, `${type}: one transaction`).toBe(1);
      expect.soft(r.writes.length, `${type}: and no other write`).toBe(1);
      expect.soft(transactItems(r).length, `${type}: at most 6 items`).toBeLessThanOrEqual(6);
      expect.soft(transactItems(r).some((i) => i.op === 'Delete'), `${type}: no Delete`).toBe(false);
      const q = reqOf(r, 1);
      expect.soft([q.request_status, q.decided_by, q.decided_by_name, q.decided_at, q.effective_from, q.req_open, q.origin], `${type}: APPROVED, by whom, when, from 1 Jan 2027 (22:30 UTC on 31 Dec), req_open gone, origin hr`).toEqual(['APPROVED', SUB.hr, 'Naledi Sithole', '2026-12-31T22:30:00.000Z', '2027-01-01', undefined, 'hr']);
      expect.soft(q.previous_value, `${type}: previous_value is the old SECURE field`).toEqual(oldSecure[type]);
      const s = secureAfter(r);
      expect.soft(s[type], `${type}: the SECURE field is the request's new_value, byte for byte`).toEqual(plain(request(ME, { n: 1, type })).new_value);
      for (const f of SECURE_TYPES.filter((x) => x !== type)) expect.soft(s[f], `${type}: ${f} untouched`).toEqual(oldSecure[f]);
      expect.soft([s.effective_from, s.proof_document_id, type === 'bank_account' ? [oldSecure.bank_hash, undefined].includes(s.bank_hash) : s.bank_hash], `${type}: the item-level effective_from, proof_document_id and bank_hash untouched (check F-8)`).toEqual([oldSecure.effective_from, oldSecure.proof_document_id, type === 'bank_account' ? true : oldSecure.bank_hash]); // child lock nh-374.1: a bank change sets or removes the person's bank_hash with the request's own (nh-374.spec.ts AC-A6 judges it)
      expect.soft(s.origin, `${type}: SECURE origin hr`).toBe('hr');
      const p = profileOf(r);
      expect.soft([p[MARKER[type]], p.version, p.origin], `${type}: marker removed, version 5, origin hr`).toEqual([undefined, 5, 'hr']);
      const upd = transactItems(r).find((i) => i.input?.Key?.sk?.S === 'PROFILE')?.input;
      expect.soft(resolved(upd?.ConditionExpression, upd?.ExpressionAttributeNames), `${type}: the PROFILE condition holds the expected version`).toMatch(/version\s*=/);
      const h = histOf(r);
      expect.soft(h.map((x) => [x.field, x.changed, x.old, x.new, x.origin, x.changed_by_name]), `${type}: one HIST line, changed only`).toEqual([[type, true, undefined, undefined, 'hr', 'Naledi Sithole']]);
      expect.soft(JSON.stringify(r.body).includes('"ct"'), `${type}: the answer holds no ciphertext`).toBe(false);
      expect.soft([r.body?.request?.status, r.body?.person?.version], `${type}: the answer as it now stands`).toEqual(['approved', 5]);
    }
    // SECURE absent, and a field not held.
    const none = call(decide({ decision: 'approve', version: 4 }), { rows: waiting('id_number', 1, ME, null) });
    expect(none.status, asJson(none)).toBe(200);
    const made = secureAfter(none);
    expect.soft([made?.kind, made?.tenant_id, made?.person_id, made?.id_number], 'SECURE is made when absent').toEqual(['SECURE', A, ME.id, plain(request(ME, { n: 1, type: 'id_number' })).new_value]);
    expect.soft(reqOf(none, 1).previous_value, 'no previous_value when none was held').toBeUndefined();
    const notHeld = call(decide({ decision: 'approve', version: 4 }), { rows: waiting('tax_number', 1, ME, secureOf(ME, { bank_account: { plain: BANK, last4: '4417' } })) });
    expect.soft([notHeld.status, reqOf(notHeld, 1)?.previous_value], 'a tax number not held before: no previous_value').toEqual([200, undefined]);
    // Legal name and date of birth.
    const nm = call(decide({ decision: 'approve', version: 4 }), { rows: waiting('legal_name') });
    expect(nm.status, asJson(nm)).toBe(200);
    const np = profileOf(nm);
    expect.soft([np.first_name, np.last_name, np.version], 'legal name: first and last name set, version 5').toEqual(['Thandiwe', 'Dlamini', 5]);
    expect.soft(String(np.list_key).toLowerCase(), 'list_key follows the new last name').toContain('dlamini');
    expect.soft(histOf(nm).map((x) => [x.field, x.old, x.new]), 'HIST: the last name only (the first name did not change), old and new').toEqual([['last_name', 'Mokoena', 'Dlamini']]);
    expect.soft(secureAfter(nm), 'legal name: SECURE untouched').toEqual(oldSecure);
    const dob = call(decide({ decision: 'approve', version: 4 }), { rows: waiting('date_of_birth') });
    expect.soft([dob.status, profileOf(dob)?.date_of_birth, profileOf(dob)?.version], 'date of birth set, version 5').toEqual([200, '1994-07-15', 5]);
    expect.soft(histOf(dob).map((x) => [x.field, x.old, x.new]), 'HIST: date_of_birth old and new').toEqual([['date_of_birth', '1994-07-14', '1994-07-15']]);
    // Decline.
    for (const [what, body] of [['no reason', { decision: 'decline' }], ['spaces', { decision: 'decline', reason: '   ' }], ['501 characters', { decision: 'decline', reason: 'r'.repeat(501) }]] as [string, any][]) {
      const r = call(decide(body), { rows: waiting('bank_account') });
      expect.soft([r.status, r.body], `decline with ${what}: 400 with the card's words`).toEqual([400, DECLINE_WORDS]);
      expect.soft(r.writes.length, `decline with ${what}: nothing written`).toBe(0);
    }
    for (const type of TYPES) {
      const rows = waiting(type);
      const r = call(decide({ decision: 'decline', reason: '  The letter is for another account.  ' }), { rows });
      expect(r.status, `${type} decline: 200 (${asJson(r)})`).toBe(200);
      const q = reqOf(r, 1);
      expect.soft([q.request_status, q.reason, q.req_open, q.decided_by, q.origin, q.effective_from, q.previous_value], `${type} decline: DECLINED with the reason, no day, no previous value`).toEqual(['DECLINED', 'The letter is for another account.', undefined, SUB.hr, 'hr', undefined, undefined]);
      const p = profileOf(r);
      const before = plain(rows.find((x) => x['sk']?.S === 'PROFILE'));
      expect.soft([p[MARKER[type]], p.version, p.first_name, p.last_name, p.date_of_birth], `${type} decline: marker removed; version, names and date unchanged`).toEqual([undefined, 4, before.first_name, before.last_name, before.date_of_birth]);
      expect.soft(secureAfter(r), `${type} decline: SECURE unchanged`).toEqual(oldSecure);
      expect.soft(histOf(r).length, `${type} decline: no HIST`).toBe(0);
      expect.soft(r.kms.length, `${type} decline: no KMS call`).toBe(0);
    }
    const r500 = call(decide({ decision: 'decline', reason: 'r'.repeat(500) }), { rows: waiting('bank_account') });
    expect.soft(r500.status, 'a reason of 500 characters is taken').toBe(200);
    // Who.
    for (const who of ['hrIsMe', 'hrMailMe'] as Who[]) {
      for (const body of [{ decision: 'approve', version: 4 }, { decision: 'decline', reason: 'Mine.' }]) {
        const r = call(decide(body, who), { rows: waiting('bank_account') });
        expect.soft([r.status, r.body], `${who}, ${body.decision}: 403 OWN_REQUEST`).toEqual([403, { error: 'OWN_REQUEST' }]);
        expect.soft(r.writes.length, `${who}: nothing written`).toBe(0);
      }
    }
    for (const who of ['hr2A', 'adminA', 'oldAdminA'] as Who[]) {
      const r = call(decide({ decision: 'approve', version: 4 }, who), { rows: waiting('tax_number') });
      expect.soft(r.status, `${who} decides someone else's request: 200 (${asJson(r)})`).toBe(200);
    }
    const nameless = call(decide({ decision: 'approve', version: 4 }, 'hrNoName'), { rows: waiting('tax_number') });
    expect.soft(reqOf(nameless, 1)?.decided_by_name, 'no name on the token: the email').toBe(MAIL.hr);
    for (const status of ['APPROVED', 'DECLINED', 'CANCELLED'] as const) {
      const r = call(decide({ decision: 'approve', version: 4 }), { rows: me(request(ME, { n: 1, status })) });
      expect.soft([r.status, r.body, r.writes.length], `a ${status} request decided again: 409 NOT_WAITING, nothing written`).toEqual([409, { error: 'NOT_WAITING' }, 0]);
    }
    for (const status of ['LEFT', 'WITHDRAWN']) {
      const rows = waiting('bank_account', 1, { ...ME, status });
      const ap = call(decide({ decision: 'approve', version: 4 }), { rows });
      expect.soft([ap.status, ap.body, ap.writes.length], `${status}: approve 409 RECORD_CLOSED, nothing written`).toEqual([409, { error: 'RECORD_CLOSED' }, 0]);
      const de = call(decide({ decision: 'decline', reason: 'They have left.' }), { rows });
      expect.soft([de.status, reqOf(de, 1)?.request_status], `${status}: decline allowed`).toEqual([200, 'DECLINED']);
    }
    const moved = call(decide({ decision: 'approve', version: 3 }), { rows: waiting('bank_account') });
    expect.soft([moved.status, moved.body, secureAfter(moved), reqOf(moved, 1)?.request_status], 'the version moved: 409 CHANGED, nothing written').toEqual([409, { error: 'CHANGED' }, oldSecure, 'OPEN']);
    const race = call(decide({ decision: 'approve', version: 4 }), { rows: waiting('bank_account'), failTransactItem: { index: 0 } });
    expect.soft([race.status, race.body, reqOf(race, 1)?.request_status], 'a condition fails in the transaction: 409 CHANGED, request still waiting').toEqual([409, { error: 'CHANGED' }, 'OPEN']);
    for (const body of [{ decision: 'approve', version: 4, secure: { bank_account: 'x' } }, { decision: 'approve', version: 4, person_id: OTHER.id }, { decision: 'maybe', version: 4 }]) {
      const r = call(decide(body), { rows: waiting('bank_account') });
      expect.soft([r.status, r.body?.error, r.writes.length], `body ${JSON.stringify(body)}: 400 NOT_ALLOWED, nothing written`).toEqual([400, 'NOT_ALLOWED', 0]);
    }
  });

  test('AC-11 Never a value in the open: across every route, answer, log line, bus detail and error there is no account number, ID, tax number, ciphertext, previous value, file name, reason text, name or sub in a log line and no value in a bus detail; the stream makes request.created for a new REQ, no person.updated for a PROFILE change that only sets or removes an open_*_request marker, and nothing for a REQ msg_* marker change', async ({}, testInfo) => {
    once(testInfo);
    const objects = objectFor(7);
    const REASON = 'Planted decline reason 7731';
    const runs: [string, Run][] = [];
    for (const type of TYPES) runs.push([`send ${type}`, call({ route: 'myCreate', body: goodBody(type) }, { rows: me(), objects })]);
    runs.push(['proof link', call({ route: 'proofLink', body: { request_type: 'bank_account', fileName: 'Proof, 12 Dec 2026.png', contentType: 'image/png', fileSize: 10 } }, { rows: me() })]);
    const rich = me(request(ME, { n: 1 }), request(ME, { n: 2, type: 'legal_name', status: 'DECLINED', reason: REASON }), request(ME, { n: 3, type: 'id_number', status: 'APPROVED', previous: { ct: ct('9407145012088'), last4: '2088' } }));
    runs.push(['list', call({ route: 'myList' }, { rows: rich })]);
    runs.push(['cancel', call({ route: 'myCancel' }, { rows: person({ ...ME, markers: { bank_account: reqId(1) } }, [request(ME, { n: 1 })]) })]);
    runs.push(['hr list', call({ route: 'hrList' }, { rows: rich })]);
    runs.push(['hr one', call(hrAsk('hrOne'), { rows: rich })]);
    runs.push(['hr proof', call(hrAsk('hrProof'), { rows: rich })]);
    runs.push(['reveal', call(hrAsk('reveal'), { rows: rich })]);
    runs.push(['approve', call(decide({ decision: 'approve', version: 4 }), { rows: person({ ...ME, markers: { bank_account: reqId(1) } }, [request(ME, { n: 1 })]) })]);
    runs.push(['decline', call(decide({ decision: 'decline', reason: REASON }), { rows: person({ ...ME, markers: { bank_account: reqId(1) } }, [request(ME, { n: 1 })]) })]);
    runs.push(['failing send', call({ route: 'myCreate', body: goodBody('bank_account') }, { rows: me(), objects, fail: { service: 'dynamodb', ops: ['TransactWriteItems'], message: `boom ${NEW_BANK.account_number} ${REASON}` } })]);
    runs.push(['failing decide', call(decide({ decision: 'decline', reason: REASON }), { rows: me(request(ME, { n: 1 })), fail: { service: 'dynamodb', ops: ['TransactWriteItems'], message: `boom ${REASON} 9407145012088` } })]);
    const NEVER_IN_LOGS = [...VALUES, ct('9407145012088'), '1520099035', '9035', '2090', '3210', '4417', '2088', '7890', 'Proof, 12 Dec 2026.png', 'Bank letter', REASON, 'Thandiwe', 'Thandi', 'Mokoena', 'Dlamini', 'Naledi', 'Sithole', SUB.me, SUB.hr, MAIL.me, MAIL.hr, '1994-07-1'];
    for (const [what, r] of runs) {
      expect.soft(r.status > 0, `${what} ran (${asJson(r)})`).toBe(true);
      for (const l of r.logs) for (const bad of NEVER_IN_LOGS) expect.soft(l.includes(bad), `${what}: no "${bad.slice(0, 30)}" in a log line: ${l.slice(0, 200)}`).toBe(false);
      const bus = JSON.stringify(r.events.map((e) => e.detail));
      for (const bad of [...VALUES, '9035', '2090', '3210', '4417', REASON, 'Proof, 12 Dec', 'Bank letter', 'Dlamini', 'Mokoena']) expect.soft(bus.includes(bad), `${what}: no "${bad.slice(0, 30)}" in a bus detail`).toBe(false);
      if (r.status >= 500) expect.soft(r.body, `${what}: the error says nothing more`).toEqual(FAILED);
      // Show's own answer is the value by design (AC-9); every other answer holds none.
      if (what !== 'reveal') for (const bad of [...VALUES.filter((v) => !v.startsWith('{')), ct('9407145012088')]) expect.soft(r.raw.includes(bad), `${what}: no "${bad.slice(0, 30)}" in the answer`).toBe(false);
    }
    const hrList = runs.find(([w]) => w === 'hr list')![1];
    for (const x of hrList.body?.requests ?? []) expect.soft(keys(x), 'the HR list holds no value').toEqual(HR_LIST_ITEM_KEYS);
    // The stream.
    const { eventFor } = await import(pathToFileURL(join(REPO, 'lambda', 'shared', 'people-events.mjs')).href);
    const created = runs.find(([w]) => w === 'send bank_account')![1];
    const newReq = itemsOf(created, 'REQ')[0]!;
    const ins = eventFor({ eventName: 'INSERT', eventID: 'e-1', dynamodb: { NewImage: newReq } });
    expect.soft([ins?.detailType, ins?.detail?.request_type], 'a new REQ makes request.created').toEqual(['request.created', 'bank_account']);
    const before = profile(ME);
    for (const type of TYPES) {
      const withMarker = { ...before, [MARKER[type]]: { S: reqId(1) }, changed_at: { S: NOW }, changed_by: { S: SUB.me }, origin: { S: 'self' } };
      expect.soft(eventFor({ eventName: 'MODIFY', eventID: 'e-2', dynamodb: { OldImage: before, NewImage: withMarker } }), `${type}: setting ${MARKER[type]} makes no event (check F-5)`).toBeNull();
      expect.soft(eventFor({ eventName: 'MODIFY', eventID: 'e-3', dynamodb: { OldImage: withMarker, NewImage: { ...before, origin: { S: 'hr' } } } }), `${type}: removing ${MARKER[type]} makes no event`).toBeNull();
    }
    const withName = { ...before, last_name: { S: 'Dlamini' }, origin: { S: 'hr' } };
    expect.soft(eventFor({ eventName: 'MODIFY', eventID: 'e-4', dynamodb: { OldImage: before, NewImage: withName } })?.detailType, 'a real name change still makes person.updated').toBe('person.updated');
    const msg = { ...newReq, msg_created: { S: 'SENT' }, msg_created_at: { S: NOW } };
    expect.soft(eventFor({ eventName: 'MODIFY', eventID: 'e-5', dynamodb: { OldImage: newReq, NewImage: msg } }), 'a REQ msg_* marker change makes no event').toBeNull();
    const declined = { ...newReq, request_status: { S: 'DECLINED' } };
    expect.soft(eventFor({ eventName: 'MODIFY', eventID: 'e-6', dynamodb: { OldImage: newReq, NewImage: declined } })?.detailType, 'a decline makes request.declined').toBe('request.declined');
  });

  test('AC-13 Infra: five Lambdas and roles with exactly their lines (D-373.21 and the kit\'s T-1, T-2), the S3-scoped KMS lines with both conditions where they belong, S3 only on person-requests/*, no Scan, no Delete, no * action, no other index; the nine JWT routes and their permissions; log groups; kms.tf untouched; the declaration; the walk rows; OpenAPI and both CI checks; no-store everywhere', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(300_000);
    const pl = policyLines();
    for (const x of ALL) {
      const fns = functionsNamed(x.fn);
      expect(fns.map((f) => `${f.stack}/${f.block.labels[1]}`), `exactly one function ${x.fn}, label ${x.label}, in infra/`).toEqual([`infra/${x.label}`]);
      const fn = fns[0]!.block;
      const a = attributes(fn.body);
      expect.soft([a.get('runtime'), a.get('handler'), a.get('role')], `${x.fn}: nodejs22.x, index.handler, its own role`).toEqual(['"nodejs22.x"', '"index.handler"', `aws_iam_role.${x.label}.arn`]);
      expect.soft(settingNames(fn).filter((n) => !(x.fn === 'myRequests' && n === 'BANK_HASH_SECRET_ID') && !(x.fn === 'personRequestDecide' && n === 'UPLOAD_BUCKET')), `${x.fn}: its settings`).toEqual(x.settings); // child lock nh-374.1: myRequests also names the secret of the bank hash key (judged in nh-374.spec.ts AC-A10)
      const body = squashed(fn);
      expect.soft(body, `${x.fn}: CORE_PEOPLE_TABLE is the table's name`).toContain('CORE_PEOPLE_TABLE=aws_dynamodb_table.core_people.name');
      if (x.settings.includes('UPLOAD_BUCKET')) expect.soft(body, `${x.fn}: UPLOAD_BUCKET is the uploads bucket`).toMatch(/UPLOAD_BUCKET=(local\.document_uploads_bucket|aws_s3_bucket\.document_uploads\.(bucket|id))/);
      if (x.settings.includes('KMS_KEY_ARN')) expect.soft(body, `${x.fn}: KMS_KEY_ARN by reference`).toContain('KMS_KEY_ARN=module.kms_pii.key_arn');
      if (x.settings.includes('EVENT_BUS_NAME')) expect.soft(body, `${x.fn}: EVENT_BUS_NAME by reference`).toContain('EVENT_BUS_NAME=aws_cloudwatch_event_bus.naleko_onboarding.name');
      expect.soft(stripComments(fn.body), `${x.fn}: no reserved concurrency`).not.toMatch(/reserved_concurrent_executions/);
      expect.soft(body, `${x.fn}: JSON logs`).toContain('log_format="JSON"');
      expect.soft(body, `${x.fn}: its own log group`).toContain(`log_group="${x.log}"`);
      expect.soft(body, `${x.fn}: placeholder zip, code changes ignored`).toMatch(/ignore_changes=\[filename,source_code_hash\]/);
      expect.soft(logGroupNames().filter((n) => n === x.log).length, `${x.fn}: in lambda_log_groups once`).toBe(1);
      expect.soft(roleLabelByName(x.role), `the role ${x.role} is aws_iam_role.${x.label}`).toBe(x.label);
      const mine = Object.entries(pl).filter(([, v]) => v.role === x.label);
      expect(mine.map(([k]) => k), `${x.fn}: one inline policy on the role`).toEqual([`infra/${x.label}`]);
      const pairs = mine[0]![1].pairs ?? [];
      expect(isNh373Policy(`infra/${x.label}`, pairs), `${x.fn}: exactly its lines:\n${pairs.join('\n')}\nwanted:\n${EXPECTED[x.label]!.join('\n')}`).toBe(true);
      expect.soft(pairs.filter((l) => /dynamodb:Scan|:Delete|DeleteItem|BatchWrite|Allow \*|Allow [a-z0-9]+:\* /i.test(l)), `${x.fn}: no Scan, no Delete, no * action`).toEqual([]);
      expect.soft(pairs.filter((l) => /\/index\//.test(l) && !/index\/(by_signin|open_requests|bank_account) /.test(l)), `${x.fn}: no other index`).toEqual([]);
      expect.soft(pairs.filter((l) => /Allow s3:/.test(l) && !l.includes('/person-requests/*')), `${x.fn}: S3 only on person-requests/*`).toEqual([]);
      for (const t of ['aws_iam_role_policy_attachment', 'aws_iam_policy_attachment']) expect.soft(blocksOf(t).filter((b) => b.block.raw.includes(`aws_iam_role.${x.label}.`)).length, `${x.fn}: no ${t}`).toBe(0);
      const integ = blocksOf('aws_apigatewayv2_integration').filter((b) => new RegExp(`aws_lambda_function\\.${x.label}\\.`).test(b.block.body));
      expect(integ.length, `${x.fn}: one integration`).toBe(1);
      const ia = attributes(integ[0]!.block.body);
      expect.soft([ia.get('api_id'), ia.get('integration_type'), ia.get('integration_uri'), ia.get('payload_format_version')], `${x.fn}: AWS_PROXY 2.0 on employees_api`).toEqual(['aws_apigatewayv2_api.employees_api.id', '"AWS_PROXY"', `aws_lambda_function.${x.label}.invoke_arn`, '"2.0"']);
      const perms = blocksOf('aws_lambda_permission').filter((b) => new RegExp(`aws_lambda_function\\.${x.label}\\.`).test(b.block.body));
      expect(perms.length, `${x.fn}: one permission`).toBe(1);
      const pa = attributes(perms[0]!.block.body);
      expect.soft([pa.get('action'), pa.get('principal'), pa.get('source_arn')], `${x.fn}: API Gateway from employees_api only`).toEqual(['"lambda:InvokeFunction"', '"apigateway.amazonaws.com"', '"${aws_apigatewayv2_api.employees_api.execution_arn}/*/*"']);
      for (const route of x.routes) {
        const rt = requestRoutes().filter((r) => attributes(r.block.body).get('route_key') === `"${route.replace(/\s+/g, '')}"`);
        expect(rt.length, `${route}: one route`).toBe(1);
        const ra = attributes(rt[0]!.block.body);
        expect.soft([rt[0]!.stack, ra.get('api_id'), ra.get('authorization_type'), ra.get('authorizer_id')], `${route}: employees_api, JWT, its Cognito authorizer`).toEqual(['infra', 'aws_apigatewayv2_api.employees_api.id', '"JWT"', 'aws_apigatewayv2_authorizer.employees_api_cognito.id']);
        expect.soft(ra.get('target'), `${route}: to ${x.fn}'s integration`).toBe(`"integrations/\${aws_apigatewayv2_integration.${integ[0]!.block.labels[1]}.id}"`);
      }
    }
    expect.soft(requestRoutes().map((r) => attributes(r.block.body).get('route_key')).sort(), 'exactly the nine request routes').toEqual(ALL_ROUTES.map((r) => `"${r.replace(/\s+/g, '')}"`).sort());
    // The S3-scoped KMS lines (check F-2) where they belong, and the direct key lines.
    const where = (re: RegExp) => ALL.filter((x) => (pl[`infra/${x.label}`]?.pairs ?? []).some((l) => re.test(l))).map((x) => x.fn);
    const S3_CTX = /kms:ViaService":"s3\.af-south-1\.amazonaws\.com".*kms:EncryptionContext:aws:s3:arn":"aws_s3_bucket\.document_uploads\.arn"|kms:EncryptionContext:aws:s3:arn":"aws_s3_bucket\.document_uploads\.arn".*kms:ViaService":"s3\.af-south-1\.amazonaws\.com"/;
    expect.soft(where(new RegExp(`Allow kms:GenerateDataKey module\\.kms_pii\\.key_arn .*(${S3_CTX.source})`)), 'GenerateDataKey through S3, with both conditions: myRequestProofLink, and (child lock nh-373.4, NH-435) myRequests and personRequestDecide').toEqual(['myRequestProofLink', 'myRequests', 'personRequestDecide']);
    expect.soft(where(new RegExp(`Allow kms:Decrypt module\\.kms_pii\\.key_arn .*(${S3_CTX.source})`)).sort(), 'Decrypt through S3, with both conditions: personRequestsRead (check F-2) and myRequests (the named fallback, kit T-2), and (child lock nh-373.4, NH-435) personRequestDecide').toEqual(['myRequests', 'personRequestDecide', 'personRequestsRead']);
    expect.soft(where(/Allow kms:Encrypt /), 'kms:Encrypt only on myRequests, direct').toEqual(['myRequests']);
    expect.soft(where(/Allow kms:Decrypt module\.kms_pii\.key_arn null/), 'a direct Decrypt only on revealRequestValue').toEqual(['revealRequestValue']);
    const revealPerson = (pl['infra/reveal_person_field']?.pairs ?? []).map((l) => l.replace(/revealPersonField/g, 'X'));
    expect.soft((pl['infra/reveal_request_value']?.pairs ?? []).map((l) => l.replace(/revealRequestValue/g, 'X')).sort(), 'revealRequestValue holds exactly NH-370\'s revealPersonField list (check F-4)').toEqual([...revealPerson].sort());
    expect.soft(Object.entries(pl).filter(([k, v]) => !(k.replace('infra/', '') in EXPECTED) && new RegExp(ALL.map((x) => `${x.label}|${x.fn}`).join('|')).test(JSON.stringify(v))).map(([k]) => k), 'no other role names the new roles or functions').toEqual([]);
    expect.soft(stripComments(read('infra/kms.tf')), 'kms.tf does not name the new roles').not.toMatch(new RegExp(ALL.map((x) => `${x.label}|${x.fn}`).join('|')));
    const api = blocksOf('aws_apigatewayv2_api').find((b) => b.block.labels[1] === 'employees_api')!;
    const methods = /allow_methods\s*=\s*\[([^\]]*)\]/.exec(stripComments(api.block.body))?.[1] ?? '';
    expect.soft(methods, 'GET and POST in employees_api\'s CORS methods').toMatch(/(?=[\s\S]*"GET")(?=[\s\S]*"POST")/);
    // OpenAPI.
    const doc = yamlLoad(read('api/openapi.yaml')) as any;
    for (const route of ALL_ROUTES) {
      const [m, p] = route.split(' ');
      const op = doc.paths?.[p!]?.[m!.toLowerCase()];
      expect(op, `${route} is in api/openapi.yaml`).toBeTruthy();
      const hrRoute = p!.startsWith('/v1/people');
      expect.soft([op.security, op['x-tenant'], [...(op['x-roles'] ?? [])].sort()], `${route}: security, x-tenant, x-roles`).toEqual([[{ CognitoJWT: [] }], 'token', hrRoute ? ['admin', 'hr_staff'] : ['employee']]);
      if (!hrRoute) expect.soft((op.parameters ?? []).filter((x: any) => x.in === 'query' || (x.in === 'path' && x.name !== 'request_id')), `${route}: no person id in the path or the query`).toEqual([]);
    }
    // The handlers' folders.
    for (const l of LAMBDAS) {
      const dir = join(REPO, 'lambda', l);
      const src = readdirSync(dir).filter((f) => /\.(m?js|cjs)$/.test(f)).map((f) => readFileSync(join(dir, f), 'utf8')).join('\n').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
      expect.soft(src, `${l}: calls requireTenant(`).toMatch(/\brequireTenant\s*\(/);
      const imports = [...src.matchAll(/\bfrom\s+['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1] ?? m[2]!);
      expect.soft(imports.filter((i) => !/^@aws-sdk\/(client-dynamodb|util-dynamodb|lib-dynamodb|client-kms|client-eventbridge|client-s3|s3-request-presigner)$/.test(i) && !/^\.\.\/shared\/[\w-]+\.mjs$/.test(i) && !/^node:/.test(i) && !(l === 'myRequests' && i === '@aws-sdk/client-secrets-manager') /* child lock nh-374 */), `${l}: only the SDK, node: and ../shared`).toEqual([]);
      expect.soft(readdirSync(dir).filter((f) => f === 'package.json' || f === 'node_modules'), `${l}: no package of its own`).toEqual([]);
    }
    // The walk rows.
    const rowsJson = JSON.parse(read('scripts/tenancy/ten-04-rows.json'));
    for (const route of ALL_ROUTES) expect.soft(rowsJson[route], `the walk has a row for ${route}`).toBeTruthy();
    for (const route of ALL_ROUTES.filter((r) => r.includes('/v1/people'))) expect.soft(rowsJson[route]?.forbiddenBody, `${route}: the walk expects D-373.12's words`).toEqual(route.endsWith('/decide') ? DECIDE_REFUSED : READ_REFUSED);
    // The declaration, both CI checks and pins.
    const allow = JSON.parse(read('pepla-web/e2e/acceptance/allow/nh-373.json'));
    expect.soft(allow.card, 'allow/nh-373.json is this card\'s declaration').toBe('nh-373');
    expect.soft((allow.files ?? []).map((f: any) => f.path).filter((f: string) => !['lambda/shared/people-items.mjs', 'lambda/shared/people-events.mjs'].includes(f)), 'it declares no watched file but the store builder and the event map').toEqual([]);
    const declared = new Set((allow.iam ?? []).map((l: any) => l.role));
    for (const x of ALL) expect.soft(declared.has(`infra/aws_iam_role_policy.${x.label}`), `it declares ${x.label}'s lines`).toBe(true);
    const routesCheck = spawnSync(process.execPath, [join(REPO, 'scripts', 'ci', 'routes-match-openapi.mjs')], { cwd: REPO, encoding: 'utf8', timeout: 120_000 });
    expect.soft(routesCheck.status, `routes-match-openapi passes (${(routesCheck.stdout + routesCheck.stderr).slice(-600)})`).toBe(0);
    const perm = spawnSync('python3', [join(REPO, 'scripts', 'ci', 'check-permissions.py')], { cwd: REPO, encoding: 'utf8', timeout: 150_000 });
    const out = `${perm.stdout}${perm.stderr}`;
    expect.soft(perm.status, `check-permissions.py exits 0 (${out.slice(-400)})`).toBe(0);
    expect.soft(out.split('\n').filter((l) => /^(MISSING|key missing)/i.test(l) && new RegExp(LAMBDAS.join('|')).test(l)), 'no missing right for the new functions').toEqual([]);
    // The pins check, with time for a busy shard (child lock nh-413: it deepens a one-commit checkout and adds its limit to this test's).
    const pins = runPinsCheck(REPO);
    expect.soft(pins.status, pinsMessage(pins)).toBe(0);
    // no-store on every answer, refusals and failures included.
    const rows = me(request(ME, { n: 1 }));
    const answers: [string, Run][] = [
      ['list 200', call({ route: 'myList' }, { rows })], ['list 403', call({ route: 'myList', who: 'hrA' }, { rows })], ['list 404', call({ route: 'myList', who: 'other' }, { rows })],
      ['send 400', call({ route: 'myCreate', body: { ...goodBody('tax_number'), value: {} } }, { rows })], ['link 200', call({ route: 'proofLink' }, { rows })],
      ['hr list 200', call({ route: 'hrList' }, { rows })], ['hr one 403', call(hrAsk('hrOne', 1, { who: 'me' }), { rows })], ['hr one 404', call(hrAsk('hrOne', 9), { rows })],
      ['reveal 500', call(hrAsk('reveal'), { rows, kmsFail: true })], ['decide 400', call(decide({ decision: 'decline' }), { rows })], ['decide 403', call(decide({ decision: 'approve', version: 4 }, 'me'), { rows })],
      ['hr one no company', call(hrAsk('hrOne', 1, { authorizer: { jwt: { claims: { sub: SUB.hr, token_use: 'id', 'cognito:groups': '[hr_staff]' } } } }), { rows })],
    ];
    for (const [what, r] of answers) expect.soft([r.status > 0, r.headers['cache-control']], `${what}: Cache-Control: no-store (${asJson(r)})`).toEqual([true, 'no-store']);
  });

  test('AC-14 Store builder: openRequestCommand and decideRequestCommand behave as D-373.19 writes them; openBankRequestCommand and decideBankRequestCommand give exactly their old transactions; buildItem(REQ) refuses an unknown type, a previous_value with another key or in plain; no command returns a Delete; the SHOW item takes request_id and still no value', async ({}, testInfo) => {
    once(testInfo);
    const items = await import(pathToFileURL(join(REPO, 'lambda', 'shared', 'people-items.mjs')).href);
    const input = { tenant_id: A, person_id: ME.id, origin: 'self', changed_by: SUB.me, changed_at: NOW };
    const req0 = { request_id: reqId(1), request_type: 'tax_number', created_at: NOW, request_status: 'OPEN', new_value: { ct: ct('9876543210'), last4: '3210' }, display_name: 'Thandi Mokoena', proof_document_id: proofId(1) };
    // The old bank commands: exactly as develop's people-items.mjs gives them (run from git, not copied).
    const base = spawnSync('git', ['merge-base', 'HEAD', 'origin/develop'], { cwd: REPO, encoding: 'utf8' }).stdout.trim() || 'HEAD';
    const oldSrc = spawnSync('git', ['show', `${base}:lambda/shared/people-items.mjs`], { cwd: REPO, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }).stdout;
    expect(oldSrc.length, 'develop\'s people-items.mjs is read from git').toBeGreaterThan(100);
    // A copy outside the repository (so no check sees a stray file), its relative imports pointed back at lambda/shared.
    const dir = mkdtempSync(join(tmpdir(), 'nh-373-old-'));
    const tmp = join(dir, 'people-items.mjs');
    writeFileSync(tmp, oldSrc.replace(/from\s+(['"])\.\/([\w.-]+\.mjs)\1/g, (_m, q, f) => `from ${q}${pathToFileURL(join(REPO, 'lambda', 'shared', f)).href}${q}`));
    let old: any;
    try { old = await import(pathToFileURL(tmp).href); } finally { rmSync(dir, { recursive: true, force: true }); }
    const bankReq = { ...req0, request_type: 'bank_account', new_value: { ct: ct(BANK), last4: '4417' } };
    const fixed = (f: () => unknown) => JSON.stringify(f());
    expect.soft(fixed(() => items.openBankRequestCommand('T', input, { request: bankReq })), 'openBankRequestCommand: the old transaction').toBe(fixed(() => old.openBankRequestCommand('T', input, { request: bankReq })));
    const dec = { request_id: reqId(1), created_at: NOW, decision: 'DECLINED', decided_by: SUB.hr, reason: 'No.' };
    expect.soft(fixed(() => items.decideBankRequestCommand('T', { ...input, origin: 'hr' }, dec)), 'decideBankRequestCommand: the old transaction').toBe(fixed(() => old.decideBankRequestCommand('T', { ...input, origin: 'hr' }, dec)));
    // openRequestCommand: every type, its marker.
    expect.soft([...items.REQUEST_TYPES].sort(), 'REQUEST_TYPES').toEqual([...TYPES].sort());
    for (const type of TYPES) {
      const c = items.openRequestCommand('T', input, { request: { ...req0, request_type: type, ...(SECURE_TYPES.includes(type) ? {} : { new_value: type === 'legal_name' ? { first_name: 'A', last_name: 'B' } : { date: '1994-07-15' } }) } });
      const ti = c.TransactItems as any[];
      expect.soft(ti.map((t) => Object.keys(t)[0]), `${type}: a Put and an Update`).toEqual(['Put', 'Update']);
      expect.soft(ti[0].Put.ConditionExpression, `${type}: the Put has attribute_not_exists(pk)`).toMatch(/attribute_not_exists\(pk\)/);
      expect.soft(ti[0].Put.Item.req_open?.S, `${type}: req_open set`).toBe(NOW);
      const u = ti[1].Update;
      expect.soft(resolved(u.ConditionExpression, u.ExpressionAttributeNames), `${type}: the marker ${MARKER[type]} must not exist`).toMatch(new RegExp(`attribute_not_exists\\(${MARKER[type]}\\)`));
      expect.soft(resolved(u.UpdateExpression, u.ExpressionAttributeNames), `${type}: no version change`).not.toMatch(/\bversion\b/);
    }
    expect(() => items.openRequestCommand('T', input, { request: { ...req0, request_type: 'salary' } }), 'a new OPEN salary request is refused').toThrow();
    expect(() => items.openRequestCommand('T', input, { request: { ...req0, request_type: 'phone' } }), 'an unknown type is refused').toThrow();
    expect(() => items.buildItem('REQ', { ...input, ...req0, request_type: 'phone' }), 'buildItem(REQ) refuses an unknown type').toThrow();
    expect(() => items.buildItem('REQ', { ...input, ...req0, previous_value: { ct: ct('1'), last4: '1', plain: '1' } }), 'previous_value with another key').toThrow();
    expect(() => items.buildItem('REQ', { ...input, ...req0, previous_value: '9876543210' }), 'a plain previous_value').toThrow();
    expect(() => items.buildItem('REQ', { ...input, ...req0, previous_value: { ct: ct('1234567890'), last4: '7890' } }), 'previous_value { ct, last4 } is taken').not.toThrow();
    // decideRequestCommand.
    const approveSecure = items.decideRequestCommand('T', { ...input, origin: 'hr', changed_by: SUB.hr }, {
      request_id: reqId(1), created_at: NOW, request_type: 'tax_number', decision: 'APPROVED', decided_by: SUB.hr, decided_by_name: 'Naledi Sithole', effective_from: '2026-12-12',
      previous_value: { ct: ct('1234567890'), last4: '7890' }, expected_version: 4, secure: { field: 'tax_number', value: req0.new_value }, history: [{ hist_id: 'h-1', field: 'tax_number', changed_by_name: 'Naledi Sithole' }],
    });
    const at = approveSecure.TransactItems as any[];
    expect.soft(at.length, 'approve: REQ, PROFILE, SECURE, HIST (at most 6)').toBeLessThanOrEqual(6);
    expect.soft(at.some((t) => 'Delete' in t), 'no Delete').toBe(false);
    const reqU = at.find((t) => t.Update?.Key?.sk?.S?.startsWith('REQ#'))?.Update;
    expect.soft(resolved(reqU?.ConditionExpression, reqU?.ExpressionAttributeNames), 'REQ: tenant and OPEN').toMatch(/(?=.*tenant_id\s*=)(?=.*request_status\s*=)/);
    expect.soft(resolved(reqU?.UpdateExpression, reqU?.ExpressionAttributeNames), 'REQ: REMOVE req_open').toMatch(/REMOVE[\s\S]*req_open/);
    const secU = at.find((t) => t.Update?.Key?.sk?.S === 'SECURE')?.Update;
    expect.soft(secU, 'SECURE is an Update').toBeTruthy();
    expect.soft(JSON.stringify(secU), 'the SECURE update carries the ciphertext as it is').toContain(req0.new_value.ct);
    expect.soft(resolved(secU?.UpdateExpression, secU?.ExpressionAttributeNames), 'SECURE: never effective_from, proof_document_id or bank_hash').not.toMatch(/effective_from|proof_document_id|bank_hash/);
    expect.soft(resolved(secU?.ConditionExpression, secU?.ExpressionAttributeNames), 'SECURE: made when absent, else the same company').toMatch(/attribute_not_exists\(pk\)\s*OR\s*tenant_id\s*=/);
    const profU = at.find((t) => t.Update?.Key?.sk?.S === 'PROFILE')?.Update;
    expect.soft(resolved(profU?.ConditionExpression, profU?.ExpressionAttributeNames), 'PROFILE: the marker names this request and the version is the expected one').toMatch(/(?=.*open_tax_number_request\s*=)(?=.*version\s*=)/);
    const decl = items.decideRequestCommand('T', { ...input, origin: 'hr' }, { request_id: reqId(1), created_at: NOW, request_type: 'legal_name', decision: 'DECLINED', decided_by: SUB.hr, decided_by_name: 'N', reason: 'No.' });
    expect.soft((decl.TransactItems as any[]).length, 'decline: REQ and PROFILE only').toBe(2);
    expect.soft(resolved((decl.TransactItems as any[])[1].Update.UpdateExpression, (decl.TransactItems as any[])[1].Update.ExpressionAttributeNames), 'decline: no version').not.toMatch(/\bversion\b/);
    const cancel = items.decideRequestCommand('T', input, { request_id: reqId(1), created_at: NOW, request_type: 'bank_account', decision: 'CANCELLED', decided_by: SUB.me, decided_by_name: 'T' });
    expect.soft((cancel.TransactItems as any[]).length, 'cancel: REQ and PROFILE only').toBe(2);
    // SHOW takes request_id.
    const show = items.showCommand('T', { ...input, origin: 'app' }, { show_id: 's-1', field: 'bank_account', shown_by_name: 'N', request_id: reqId(1) });
    const put = (show.TransactItems as any[]).find((t) => t.Put)?.Put?.Item;
    expect.soft(put?.request_id?.S, 'SHOW holds request_id').toBe(reqId(1));
    expect.soft(Object.keys(put ?? {}).filter((k) => /value|ct|last4/.test(k)), 'and no value').toEqual([]);
    for (const [n, c] of Object.entries(items)) if (/Command$/.test(n) && typeof c === 'function') expect.soft(/Delete\s*:/.test(String(c)), `${n}: never a Delete`).toBe(false);
  });
});

type Person2 = { id: string; tenant?: string };

// ---------------------------------------------------------------- AC-12 On pepla-dev (judged after merge)

test('AC-12 @pepla-dev Change requests on the real API: E2E_EMP sends a tax number request with a tiny PNG; HR lists it, opens the proof, declines it; the record\'s Hidden values are unchanged; a second tax request is sent and cancelled; a bank request answers 409 REQUEST_OPEN against the seeded one; the audit log holds request.created and request.declined with no value', async ({ page, signIn, hr, employee }, testInfo) => {
  test.skip(!ON_DEV, 'Runs on pepla-dev only: the other criteria hold the rest before merge.');
  test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once, at one width.');
  test.setTimeout(10 * 60_000);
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
  const send = async (method: 'GET' | 'POST', path: string, t: string, data?: unknown) => {
    const r = await page.request.fetch(`${api}${path}`, { method, headers: { Authorization: `Bearer ${t}`, ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) }, ...(data === undefined ? {} : { data }) });
    const text = await r.text().catch(() => '');
    let body: any = null; try { body = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status(), body, text };
  };
  // A 1x1 PNG.
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==', 'base64');
  const proofFor = async (t: string, type: string) => {
    const link = await send('POST', '/v1/me/requests/proof-link', t, { request_type: type, fileName: 'nh373-dev-proof.png', contentType: 'image/png', fileSize: png.length });
    expect(link.status, `a proof link (${link.text.slice(0, 200)})`).toBe(200);
    const put = await page.request.fetch(link.body.url, { method: 'PUT', headers: link.body.headers, data: png, maxRetries: 3 });
    expect(put.status(), `the PNG is put through the signed link (${(await put.text()).slice(0, 200)})`).toBe(200);
    return link.body.proof_id as string;
  };
  const began = new Date().toISOString();
  const e = await tokenOf(employee);
  // Lock check M-4: a run cut off between a send and its decline or cancel leaves a waiting tax request behind; cancel any first, with the
  // card's own route, so the next run does not get 409 REQUEST_OPEN for good.
  const mine0 = await send('GET', '/v1/me/requests', e);
  expect(mine0.status, `the employee reads their requests (${mine0.text.slice(0, 200)})`).toBe(200);
  for (const left of ((mine0.body?.requests ?? []) as any[]).filter((x) => x.request_type === 'tax_number' && x.status === 'waiting')) {
    const c0 = await send('POST', `/v1/me/requests/${left.request_id}/cancel`, e, {});
    expect(c0.status, `a tax request left waiting by an earlier run is cancelled (${c0.text.slice(0, 200)})`).toBe(200);
  }
  const tax = `9${String(Date.now()).slice(-9)}`;
  const p1 = await proofFor(e, 'tax_number');
  const made = await send('POST', '/v1/me/requests', e, { request_type: 'tax_number', value: { tax_number: tax }, proof_id: p1, file_name: 'nh373-dev-proof.png' });
  expect(made.status, `the tax request is sent (${made.text.slice(0, 300)})`).toBe(201);
  expect.soft(made.text.includes(tax), 'the answer holds no tax number').toBe(false);
  const requestId = made.body.request_id as string;
  // Child lock nh-373.5 (NH-435 D-435.3, one proof for one request): the tax request above now holds p1, so a bank request sent with p1 is 400
  // PROOF_MISSING before the open-request check is reached. The bank request gets a proof of its own, so the 409 against the seeded request is
  // still what this line judges.
  const pBank = await proofFor(e, 'bank_account');
  const bank = await send('POST', '/v1/me/requests', e, { request_type: 'bank_account', value: { bank: 'Test Bank', account_number: '1234567890', type: 'Savings' }, proof_id: pBank, file_name: 'nh373-dev-proof.png' });
  expect.soft([bank.status, bank.body], 'a bank request with its own proof answers 409 REQUEST_OPEN against the seeded one (check F-6)').toEqual([409, { error: 'REQUEST_OPEN' }]);
  const a = await tokenOf(hr);
  const listed = await send('GET', '/v1/people/requests', a);
  expect(listed.status, `HR lists the waiting requests (${listed.text.slice(0, 200)})`).toBe(200);
  const line = (listed.body.requests as any[]).find((x) => x.request_id === requestId);
  expect(line, 'the new tax request is listed').toBeTruthy();
  const personId = line.person_id as string;
  const recordBefore = await send('GET', `/v1/people/${personId}`, a);
  expect(recordBefore.status, 'HR reads the record').toBe(200);
  const one = await send('GET', `/v1/people/${personId}/requests/${requestId}`, a);
  expect.soft([one.status, one.body?.request?.status, one.body?.request?.asked?.last4], 'HR reads the request: waiting, last four only').toEqual([200, 'waiting', tax.slice(-4)]);
  expect.soft(one.text.includes(tax), 'no full tax number').toBe(false);
  const proof = await send('POST', `/v1/people/${personId}/requests/${requestId}/proof-link`, a);
  expect(proof.status, `HR gets the proof link (${proof.text.slice(0, 200)})`).toBe(200);
  const file = await page.request.fetch(proof.body.url, { maxRetries: 3 });
  expect.soft([file.status(), (await file.body()).length], 'the proof opens').toEqual([200, png.length]);
  const declined = await send('POST', `/v1/people/${personId}/requests/${requestId}/decide`, a, { decision: 'decline', reason: 'NH-373 dev check: declined on purpose.' });
  expect.soft([declined.status, declined.body?.request?.status], 'HR declines it').toEqual([200, 'declined']);
  const recordAfter = await send('GET', `/v1/people/${personId}`, a);
  expect.soft(recordAfter.body?.hidden, 'the record\'s Hidden values are unchanged after the decline').toEqual(recordBefore.body?.hidden);
  const e2 = await tokenOf(employee);
  const p2 = await proofFor(e2, 'tax_number');
  const second = await send('POST', '/v1/me/requests', e2, { request_type: 'tax_number', value: { tax_number: tax }, proof_id: p2, file_name: 'nh373-dev-proof.png' });
  expect(second.status, `a second tax request is sent (${second.text.slice(0, 200)})`).toBe(201);
  const cancelled = await send('POST', `/v1/me/requests/${second.body.request_id}/cancel`, e2, {});
  expect.soft([cancelled.status, (cancelled.body?.requests as any[] | undefined)?.find((x) => x.request_id === second.body.request_id)?.status], 'and cancelled').toEqual([200, 'cancelled']);
  const aws = (...args: string[]) => {
    const r = spawnSync('aws', [...args, '--output', 'json'], { encoding: 'utf8', timeout: 120_000, env: process.env, maxBuffer: 64 * 1024 * 1024 });
    return { ok: r.status === 0, out: r.stdout ? (() => { try { return JSON.parse(r.stdout); } catch { return r.stdout; } })() : null, err: String(r.stderr ?? '').slice(-400) };
  };
  const audit = async (type: string) => {
    let items: any[] = [];
    for (let i = 0; i < 12 && !items.length; i++) {
      const r = aws('dynamodb', 'scan', '--table-name', 'onboarding-events', '--filter-expression', '#s = :src AND #t = :t AND contains(#d, :c)', '--expression-attribute-names', JSON.stringify({ '#s': 'source', '#t': 'detailType', '#d': 'detail' }), '--expression-attribute-values', JSON.stringify({ ':src': { S: 'naleko.people' }, ':t': { S: type }, ':c': { S: requestId } }));
      items = ((r.out?.Items ?? []) as any[]).filter((x) => String(x?.timestamp?.S ?? '') >= began);
      if (!items.length) await new Promise((res) => setTimeout(res, 10_000));
    }
    return items;
  };
  for (const type of ['request.created', 'request.declined']) {
    const got = await audit(type);
    expect.soft(got.length, `the audit log holds ${type} for the request`).toBeGreaterThan(0);
    expect.soft(JSON.stringify(got).includes(tax) || JSON.stringify(got).includes('declined on purpose'), `${type}: no value and no reason`).toBe(false);
  }
});
