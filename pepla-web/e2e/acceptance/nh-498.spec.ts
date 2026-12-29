import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ON_DEV, expect, test } from './support/fixtures';
import { ROUTE_PATH } from './support/nh-492/older';
import * as O from './support/onb-07/lambda-harness';
import { LAMBDA, REPO, httpEvent, logLines, runHandler } from './support/ten-02/lambda-harness';
import { A, B, EMP, authorizerOf, bodyOf, pool, settings, tables, type Caller } from './support/ten-02/world';

/**
 * NH-498, lock nh-498: the older document upload route (POST /v1/employees/{employee_id}/documents/upload-url) cleans the file name before it
 * goes into the file's storage path, as the app's own route does, and refuses a name that is not text.
 * Spec: onboarding-cards/specs/NH-498.md (AC-1 to AC-8, D-498.1 to D-498.5), spec check round 1 passed, notes N-1 to N-3 folded in.
 * What the tests pin beyond its words: cards/nh-498.md (T-498.x).
 *
 * The real generateDocumentUploadUrl runs in a fresh Node process per request on TEN-02's stand-ins (two companies); for AC-7 the real
 * processDocumentOCR runs on ONB-07's. They run once, at 1280, before merge. No pepla-dev test: no permission, table or header changes.
 * Every person here is invented.
 */
const CARD = 'nh-498';
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs handlers and reads files.');
const minutes = (n: number) => test.setTimeout(n * 60_000);

const OLD_ROUTE = join(LAMBDA, 'generateDocumentUploadUrl', 'index.mjs');
const APP_RULE = join(LAMBDA, 'shared', 'upload-link.mjs');
const NOT_TEXT = { error: 'fileName must be text' };
const NOT_YOURS = { error: 'You can only upload documents to your own record' };
const MISSING = { error: 'Missing required fields: documentType, fileName' };
const TYPES = { error: 'documentType must be one of: NATIONAL_ID, BANK_CONFIRMATION, MATRIC_CERTIFICATE, TERTIARY_QUALIFICATION' };
const kind = (k: string) => ({ error: `Unsupported content type: ${k}. Allowed: application/pdf, image/jpeg, image/png, image/jpg` });

// ------------------------------------------------------------------------------------------------ one request

type Claims = Record<string, string | undefined>;
type Asked = { who?: Caller | 'nobody'; claims?: Claims; employee?: string | null; body: unknown };
type Ran = ReturnType<typeof runHandler>;

function upload({ who = 'hrA', claims, employee = EMP.a1, body }: Asked): Ran {
  const authorizer = who === 'nobody' ? undefined : (structuredClone(authorizerOf(who)) as any);
  for (const [k, v] of Object.entries(claims ?? {})) if (v === undefined) delete authorizer.jwt.claims[k]; else authorizer.jwt.claims[k] = v;
  const event = httpEvent({ authorizer, path: employee === null ? undefined : { employee_id: employee }, body });
  event.routeKey = event.requestContext.routeKey = `POST ${ROUTE_PATH}`;
  event.requestContext.http.method = 'POST';
  return runHandler(OLD_ROUTE, event, { tables: tables(), cognito: pool(), env: settings() });
}
const named = (fileName: unknown, more: Record<string, unknown> = {}) => ({ documentType: 'NATIONAL_ID', fileName, contentType: 'application/pdf', ...more });
const outside = (r: Ran) => r.calls.filter((c) => c.service !== 'log').map((c) => `${c.service} ${(c as { op?: string }).op ?? ''}`);
const newRows = (r: Ran) => r.tables['documents']!.filter((d) => !tables()['documents']!.some((was) => was['document_id']!['S'] === d['document_id']!['S']));
const said = (r: Ran) => `${r.response?.statusCode} ${r.response?.body ?? ''} ${r.error?.message ?? ''}`.slice(0, 240);
const show = (name: unknown) => JSON.stringify(name).slice(0, 50);
const signedKeys = (r: Ran) => (r.calls.filter((c) => c.service === 's3') as unknown as { op: string; key: string }[]).map((c) => [c.op, c.key]);

/** cleanFileName from the app's own route (lambda/shared/upload-link.mjs), run in its own Node process. Only this test uses that file. */
function appRule(names: string[]): string[] {
  const script = `import { cleanFileName } from ${JSON.stringify(pathToFileURL(APP_RULE).href)};
let s = ''; process.stdin.on('data', (d) => (s += d)).on('end', () => process.stdout.write(JSON.stringify(JSON.parse(s).map((n) => cleanFileName(n)))));`;
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], { input: JSON.stringify(names), encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }));
}

/** One upload that worked: the answer's path, the row's path and the signed link's path agree; the path has four parts. Returns the name part. */
function accepted(what: string, r: Ran, sent: string, employee = EMP.a1): string | undefined {
  expect(r.response?.statusCode, `${what}: 200 (${said(r)})`).toBe(200);
  const b = bodyOf(r);
  const rows = newRows(r);
  expect(rows, `${what}: one row`).toHaveLength(1);
  const row = rows[0]!;
  const key = String(b.s3_key);
  const parts = key.split('/');
  expect.soft(parts, `${what}: the path has exactly four "/" parts (${key.slice(0, 160)})`).toHaveLength(4);
  expect.soft(parts.slice(0, 3), `${what}: the path starts with the person and the type`).toEqual(['uploads', employee, 'NATIONAL_ID']);
  const last = parts[parts.length - 1]!;
  expect.soft(last.startsWith(`${b.document_id}_`), `${what}: the last part starts with the document id (${last.slice(0, 80)})`).toBe(true);
  const part = last.slice(String(b.document_id).length + 1);
  expect.soft(part, `${what}: the name part holds only A-Z a-z 0-9 . _ - (${JSON.stringify(part.slice(0, 80))})`).toMatch(/^[A-Za-z0-9._-]+$/);
  expect.soft(row['s3_key'], `${what}: the row's path is the answer's`).toEqual({ S: key });
  expect.soft(signedKeys(r), `${what}: one link, for the answer's path`).toEqual([['presign:PutObject', key]]);
  expect.soft(String(b.url), `${what}: the link is for that path`).toContain(key);
  expect.soft(row['file_name'], `${what}: the stored name is the name as sent, cut to 200`).toEqual({ S: sent.slice(0, 200) });
  expect.soft([row['tenant_id'], row['employee_id'], row['ocr_status']], `${what}: the row is the person's, PENDING`).toEqual([{ S: employee === EMP.b1 ? B : A }, { S: employee }, { S: 'PENDING' }]);
  return part;
}

// ------------------------------------------------------------------------------------------------ the names

/** Names with odd characters (AC-2). Each ends in .pdf, so the file kind is right with or without a content type. */
const ODD: [string, string][] = [
  ['a slash', 'a/b.pdf'],
  ['a path that climbs into another person\'s folder', '../../other/EMP-x/NATIONAL_ID/doc_1_x.pdf'],
  ['two dots and a slash at the start', '../x.pdf'],
  ['a backslash', 'a\\b.pdf'],
  ['a climb with backslashes', '..\\..\\x.pdf'],
  ['spaces', 'my id copy.pdf'],
  ['brackets', 'my id (1).pdf'],
  ['square and curly brackets', 'id [2] {3}.pdf'],
  ['HTML', '<img src=x onerror=alert(1)>.pdf'],
  ['double quotes', 'my "id".pdf'],
  ['single quotes', "Lindiwe's id.pdf"],
  ['a line break', 'a\nb.pdf'],
  ['a carriage return and line break', 'a\r\nb.pdf'],
  ['a tab', 'a\tb.pdf'],
  ['a percent', '100%.pdf'],
  ['a percent code', 'a%2Fb.pdf'],
  ['a plus', 'a+b.pdf'],
  ['non-English letters', 'Ndébélé Zoë Müller.pdf'],
  ['letters outside the Latin alphabet', '身份证.pdf'],
  ['an emoji', 'id 😀.pdf'],
  ['a hash and a question mark', 'id#1?.pdf'],
  ['an ampersand, an equals sign and a semicolon', 'a&b=c;d.pdf'],
  ['a colon and a star', 'C:*id.pdf'],
  ['a hard space and an unseen character', 'a\u00a0b\u200b.pdf'],
  ['a nul character', 'a\u0000b.pdf'],
];

/** Long names (AC-4). */
const LONG: [string, string][] = [
  ['1,104 letters ending in .pdf', 'x'.repeat(1100) + '.pdf'],
  ['100 characters', 'y'.repeat(96) + '.pdf'],
  ['101 characters', 'y'.repeat(97) + '.pdf'],
  ['99 characters', 'y'.repeat(95) + '.pdf'],
  ['a long name with an extension of 10 letters', 'z'.repeat(150) + '.abcdefghij'],
  ['a long name with an extension of 11 letters', 'z'.repeat(150) + '.abcdefghijk'],
  ['a long name with odd characters and .pdf', 'my id (1) '.repeat(30) + '.pdf'],
  ['a long name with two dots', 'a.b'.repeat(60) + '.pdf'],
  ['200 characters', 'w'.repeat(196) + '.pdf'],
  ['201 characters', 'w'.repeat(197) + '.pdf'],
  ['a long name of emoji', '😀'.repeat(150) + '.pdf'],
];

/** Names of only odd characters (AC-4): each becomes the same number of "_". */
const ONLY_ODD: [string, string][] = [
  ['brackets and signs', '()<>!@#$%^&*'],
  ['spaces', '   '],
  ['slashes', '//\\\\'],
  ['non-English letters', 'éñüçø'],
];

// ------------------------------------------------------------------------------------------------ AC-1

test.describe('NH-498 · Ordinary names', () => {
  test('AC-1 An ordinary name works for HR and for the employee\'s own record, and the row and the answer are as today', () => {
    once(); minutes(2);
    for (const who of ['hrA', 'empA'] as const) {
      const what = `x.pdf, ${who === 'hrA' ? 'HR' : 'the employee'}`;
      const r = upload({ who, body: named('x.pdf') });
      expect(r.response?.statusCode, `${what}: 200 (${said(r)})`).toBe(200);
      const b = bodyOf(r);
      expect.soft(Object.keys(b).sort(), `${what}: the answer's fields`).toEqual(['document_id', 'expires_in', 's3_key', 'url']);
      expect.soft(b.document_id, `${what}: the document id`).toMatch(/^doc_\d{13}$/);
      expect.soft([b.s3_key, b.expires_in], `${what}: the path and how long the link works`).toEqual([`uploads/${EMP.a1}/NATIONAL_ID/${b.document_id}_x.pdf`, 900]);
      expect.soft(signedKeys(r), `${what}: one link, for that path`).toEqual([['presign:PutObject', b.s3_key]]);
      const rows = newRows(r);
      expect(rows, `${what}: one row`).toHaveLength(1);
      const { upload_timestamp: at, ...rest } = rows[0]!;
      expect.soft(String(at?.['S']), `${what}: the time`).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
      expect.soft(rest, `${what}: the row`).toEqual({
        employee_id: { S: EMP.a1 }, document_id: { S: b.document_id }, document_type: { S: 'NATIONAL_ID' }, s3_key: { S: b.s3_key }, file_name: { S: 'x.pdf' },
        ocr_status: { S: 'PENDING' }, verification_id: { NULL: true }, tenant_id: { S: A },
      });
    }
    // Names that are already clean keep their exact spelling, with and without a content type.
    for (const name of ['Scan_2026-12-28.v2.PDF', 'id.jpg', 'a-b_c.png']) {
      const r = upload({ body: { documentType: 'NATIONAL_ID', fileName: name } });
      const b = bodyOf(r);
      expect.soft([r.response?.statusCode, b?.s3_key], `${name}: 200 and the name part as sent (${said(r)})`).toEqual([200, `uploads/${EMP.a1}/NATIONAL_ID/${b?.document_id}_${name}`]);
    }
  });
});

// ------------------------------------------------------------------------------------------------ AC-2, AC-3

test.describe('NH-498 · Odd names are cleaned', () => {
  test('AC-2 Odd characters are cleaned: the path has four parts, only safe characters, and the answer, the row and the link agree', () => {
    once(); minutes(4);
    for (const [what, name] of ODD) accepted(`${what}, HR`, upload({ body: named(name) }), name);
    // The employee on their own record, and HR of company B on its own person, with no content type given.
    for (const [what, name] of ODD.filter((_, i) => i % 3 === 0)) {
      accepted(`${what}, the employee`, upload({ who: 'empA', body: named(name) }), name);
      accepted(`${what}, company B, no content type`, upload({ who: 'hrB', employee: EMP.b1, body: { documentType: 'NATIONAL_ID', fileName: name } }), name, EMP.b1);
    }
  });

  test('AC-3 The name part is what the app\'s own route makes of the same name, for every odd and long name', () => {
    once(); minutes(4);
    const all = [...ODD, ...LONG, ...ONLY_ODD];
    const expected = appRule(all.map(([, n]) => n));
    expect(expected.length, 'the app route\'s rule answered for every name').toBe(all.length);
    all.forEach(([what, name], i) => {
      const r = upload({ body: named(name) });
      expect.soft(r.response?.statusCode, `${what}: 200 (${said(r)})`).toBe(200);
      const b = bodyOf(r);
      const last = String(b?.s3_key ?? '').split('/').pop() ?? '';
      expect.soft(last.slice(String(b?.document_id).length + 1), `${what}: the same name part as the app's own route`).toBe(expected[i]);
    });
    // D-498.1 (onb-06): the rule is copied, not imported. Only this test reads the app's file.
    const code = readFileSync(OLD_ROUTE, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\])\/\/.*$/gm, '$1');
    expect.soft(code, 'the older route does not import shared/upload-link.mjs').not.toMatch(/(from|import)\s*\(?\s*['"`][^'"`]*upload-link/);
  });
});

// ------------------------------------------------------------------------------------------------ AC-4

test.describe('NH-498 · Length', () => {
  test('AC-4 A long name is cut to 100 with a short extension kept, and the stored name is the name as sent, cut to 200', () => {
    once(); minutes(3);
    const part = (name: string) => accepted(show(name), upload({ body: named(name) }), name) ?? '';
    const long = part('x'.repeat(1100) + '.pdf');
    expect.soft([long.length, long.endsWith('.pdf'), long], 'a 1,104-letter name: a name part of exactly 100, ending in .pdf').toEqual([100, true, 'x'.repeat(96) + '.pdf']);
    const r = upload({ body: named('x'.repeat(1100) + '.pdf') });
    expect.soft(Buffer.byteLength(String(bodyOf(r).s3_key)), 'a 1,104-letter name: the path is far under S3\'s 1,024 bytes').toBeLessThan(200);
    expect.soft(part('y'.repeat(96) + '.pdf'), '100 characters: kept whole').toBe('y'.repeat(96) + '.pdf');
    expect.soft(part('y'.repeat(97) + '.pdf'), '101 characters: cut to 100, .pdf kept').toBe('y'.repeat(96) + '.pdf');
    expect.soft(part('z'.repeat(150) + '.abcdefghij'), 'an extension of 10 letters is kept').toBe('z'.repeat(89) + '.abcdefghij');
    const noExt = part('z'.repeat(150) + '.abcdefghijk');
    expect.soft([noExt.length, noExt], 'an extension of 11 letters: cut to 100 without keeping it').toEqual([100, 'z'.repeat(100)]);
    for (const [what, name] of ONLY_ODD) {
      expect.soft(part(name), `${what}: the same number of "_"`).toBe('_'.repeat(name.length));
    }
    // N-1 (spec check): an empty name is still a missing field; the "file" fallback cannot be reached from this route.
    const empty = upload({ body: named('') });
    expect.soft([empty.response?.statusCode, bodyOf(empty)], 'an empty name: missing fields, as today').toEqual([400, MISSING]);
    // The stored name: as sent, cut to 200, never cleaned.
    for (const [what, name] of [...LONG, ['brackets, short', 'my id (1).pdf'], ['HTML, short', '<b>id</b>.pdf']] as [string, string][]) {
      const got = newRows(upload({ body: named(name) }))[0]?.['file_name'];
      expect.soft(got, `${what}: the stored name is the name as sent, cut to 200`).toEqual({ S: name.slice(0, 200) });
    }
  });
});

// ------------------------------------------------------------------------------------------------ AC-5

/** A word no program could hold by itself: it shows up only where the value that was sent is repeated. */
const MARK = 'zq498mark';
const NUMBER_MARK = 49_849_849;
const NON_TEXT: [string, unknown][] = [
  ['a number', 123],
  ['a number carrying the marker', NUMBER_MARK],
  ['an object', { a: 1 }],
  ['an object carrying the marker', { name: `${MARK}.pdf` }],
  ['an object with a marked field', { [MARK]: 'x.pdf' }],
  ['a list holding a good name', ['x.pdf']],
  ['a list holding a marked name', [`${MARK}.pdf`]],
  ['a list of two names', ['x.pdf', 'y.pdf']],
  ['yes (true)', true],
  ['a negative number', -1],
  ['a decimal number', 1.5],
];

test.describe('NH-498 · Names that are not text', () => {
  test('AC-5 A name that is not text gets 400 "fileName must be text", before anything is read, stored or signed', () => {
    once(); minutes(3);
    for (const [what, value] of NON_TEXT) {
      for (const [who, employee] of [['hrA', EMP.a1], ['empA', EMP.a1], ['empA', EMP.a2], ['hrA', EMP.b1]] as const) {
        const w = `${what}, ${who} on ${employee}`;
        const r = upload({ who, employee, body: named(value) });
        expect.soft([r.response?.statusCode, bodyOf(r)], `${w}: 400 and the app route's sentence (${said(r)})`).toEqual([400, NOT_TEXT]);
        expect.soft(outside(r), `${w}: nothing is read, written or signed`).toEqual([]);
        expect.soft(r.tables, `${w}: no row changes`).toEqual(tables());
        expect.soft(r.response?.headers?.['Access-Control-Allow-Origin'], `${w}: a browser may read the answer`).toBe('*');
        expect.soft(r.error, `${w}: nothing is thrown`).toBeUndefined();
      }
    }
  });

  test('AC-5 With no content type given, a name that is not text still gets a 400 with nothing stored, never a 500', () => {
    once(); minutes(2);
    for (const [what, value] of NON_TEXT) {
      const r = upload({ body: { documentType: 'NATIONAL_ID', fileName: value } });
      const k = kind('application/octet-stream');
      expect.soft(r.response?.statusCode, `${what}: 400 (${said(r)})`).toBe(400);
      expect.soft([NOT_TEXT, k].some((e) => JSON.stringify(e) === JSON.stringify(bodyOf(r))), `${what}: the name sentence or the file-kind sentence (${said(r)})`).toBe(true);
      expect.soft(outside(r), `${what}: nothing is read, written or signed`).toEqual([]);
      expect.soft(r.tables, `${what}: no row changes`).toEqual(tables());
    }
  });

  test('AC-5 The value that was sent is not repeated in the answer or in any log line', () => {
    once(); minutes(2);
    const marked = NON_TEXT.filter(([, v]) => JSON.stringify(v).includes(MARK) || v === NUMBER_MARK);
    expect(marked.length, 'the values that carry the marker').toBe(4);
    for (const [what, value] of marked) {
      for (const body of [named(value), { documentType: 'NATIONAL_ID', fileName: value }]) {
        for (const who of ['hrA', 'empA'] as const) {
          const w = `${what}, ${who}${'contentType' in body ? '' : ', no content type'}`;
          const r = upload({ who, body });
          expect.soft(r.response?.statusCode, `${w}: 400`).toBe(400);
          const answer = JSON.stringify(r.response ?? null).toLowerCase();
          const logs = logLines(r.calls).join('\n').toLowerCase();
          expect.soft(logLines(r.calls).length, `${w}: the stand-in did record the program's log`).toBeGreaterThan(0);
          for (const m of [MARK, String(NUMBER_MARK)]) {
            expect.soft(answer, `${w}: not in the answer or its headers`).not.toContain(m);
            expect.soft(logs, `${w}: not in a log line`).not.toContain(m);
          }
        }
      }
    }
  });
});

// ------------------------------------------------------------------------------------------------ AC-6

test.describe('NH-498 · The other refusals stay', () => {
  test('AC-6 Not signed in, company paused, missing fields, a bad type, wrong file kind, someone else\'s record and another company\'s person get today\'s answers', () => {
    once(); minutes(3);
    const good = named('x.pdf');
    const odd = named('../../a b.pdf');
    const paused = { company_paused: 'true' };
    const cases: [string, Asked, number, unknown, boolean][] = [
      // what, the request, status, body, whether the person's row may be read
      ['not signed in', { who: 'nobody', body: good }, 403, NOT_YOURS, false],
      ['no company in the sign-in', { who: 'noTenant', body: good }, 403, { error: 'Forbidden' }, false],
      ['company paused, HR', { claims: paused, body: good }, 403, { error: 'Company paused' }, false],
      ['company paused, the employee', { who: 'empA', claims: paused, body: good }, 403, { error: 'Company paused' }, false],
      ['no type', { body: { fileName: 'x.pdf', contentType: 'application/pdf' } }, 400, MISSING, false],
      ['no file name', { body: { documentType: 'NATIONAL_ID', contentType: 'application/pdf' } }, 400, MISSING, false],
      ['a file name of null', { body: named(null) }, 400, MISSING, false],
      ['a file name of 0', { body: named(0) }, 400, MISSING, false],
      ['a file name of false', { body: named(false) }, 400, MISSING, false],
      ['nothing sent', { body: undefined }, 400, MISSING, false],
      ['no person in the address', { employee: null, body: good }, 400, { error: 'Missing path parameter: employee_id' }, false],
      ['a bad type (NH-492)', { body: named('x.pdf', { documentType: 'ID_DOCUMENT' }) }, 400, TYPES, false],
      ['a bad type and a name that is not text (D-498.5: the type first)', { body: named(123, { documentType: 'ID_DOCUMENT' }) }, 400, TYPES, false],
      ['a wrong file kind', { body: named('x.pdf', { contentType: 'text/html' }) }, 400, kind('text/html'), false],
      ['a wrong file kind read from the name', { body: { documentType: 'NATIONAL_ID', fileName: 'scan.exe' } }, 400, kind('application/octet-stream'), false],
      ['a wrong file kind read from an odd name', { body: { documentType: 'NATIONAL_ID', fileName: 'a/b.pdf.exe' } }, 400, kind('application/octet-stream'), false],
      ['a colleague\'s record', { who: 'empA', employee: EMP.a2, body: good }, 403, NOT_YOURS, true],
      ['a colleague\'s record, an odd name', { who: 'empA', employee: EMP.a2, body: odd }, 403, NOT_YOURS, true],
      ['another company\'s person, the employee', { who: 'empA', employee: EMP.b1, body: good }, 403, NOT_YOURS, true],
      ['the employee, email not verified', { who: 'empA', claims: { email_verified: 'false' }, body: good }, 403, NOT_YOURS, true],
      ['another company\'s person, HR', { employee: EMP.b1, body: good }, 404, { error: 'Not found' }, true],
      ['another company\'s person, HR, an odd name', { employee: EMP.b1, body: odd }, 404, { error: 'Not found' }, true],
      ['HR of company B on a person of A', { who: 'hrB', body: good }, 404, { error: 'Not found' }, true],
      ['nobody\'s record, HR', { employee: 'emp-nobody', body: good }, 404, { error: 'Not found' }, true],
      // A name that is not text does not come before the checks on who is asking.
      ['not signed in, a name that is not text', { who: 'nobody', body: named(123) }, 403, NOT_YOURS, false],
      ['company paused, a name that is not text', { claims: paused, body: named(['x.pdf']) }, 403, { error: 'Company paused' }, false],
    ];
    for (const [what, asked, status, body, reads] of cases) {
      const r = upload(asked);
      expect.soft([r.response?.statusCode, bodyOf(r)], `${what}: today's answer (${said(r)})`).toEqual([status, body]);
      expect.soft(outside(r), `${what}: nothing is stored or signed`).toEqual(reads ? ['dynamodb GetItem'] : []);
      expect.soft(r.tables, `${what}: no row changes`).toEqual(tables());
    }
  });
});

// ------------------------------------------------------------------------------------------------ AC-7

test.describe('NH-498 · The file still gets read', () => {
  test('AC-7 For a cleaned name, the upload event for the answer\'s path runs processDocumentOCR to the same state as for x.pdf, on the same row', () => {
    once(); minutes(3);
    /** Upload, then the stand-in S3 event for the answer's path; what the reader of new files made of the person's documents. */
    const readAfter = (name: string) => {
      const up = upload({ who: 'empA', body: named(name) });
      expect(up.response?.statusCode, `${show(name)}: the upload link (${said(up)})`).toBe(200);
      const b = bodyOf(up);
      const put = newRows(up)[0]!;
      const world = { tables: { employees: up.tables['employees'] ?? [], documents: up.tables['documents'] ?? [], 'document-verification': up.tables['document-verification'] ?? [] } } as unknown as O.World;
      const ocr = O.runHandler(O.OCR, world, O.s3Event('bucket', String(b.s3_key)), { AI_CALLS_ENABLED: 'false', LEGACY_TENANT_ID: String(put['tenant_id']!['S']) });
      expect.soft(ocr.error, `${show(name)}: the reader of new files does not fail (${JSON.stringify(ocr.error ?? '').slice(0, 200)})`).toBeUndefined();
      const docs = ocr.world.tables.documents as any[];
      const doc = docs.find((d) => d.document_id?.S === b.document_id);
      const ver = (ocr.world.tables['document-verification'] as any[]).filter((v) => v.document_id?.S === b.document_id);
      // Ids, times, the path and the name differ between two uploads; the rest must be the same.
      const plain = (row: any) => (row ? Object.fromEntries(Object.entries(O.plain(row) ?? {}).filter(([k]) => !/(_id|_at|timestamp|s3_key|file_name)$/.test(k) || k === 'employee_id' || k === 'tenant_id')) : row);
      return { newRows: docs.length - (up.tables['documents'] ?? []).length, found: Boolean(doc), state: plain(doc), verification: ver.map(plain), answer: { ...(ocr.response ?? {}), body: undefined } };
    };
    const base = readAfter('x.pdf');
    expect(base.state?.['ocr_status'], 'x.pdf: the stand-in reads the file to a state past PENDING').not.toBe('PENDING');
    for (const name of ['../../other/EMP-x/NATIONAL_ID/doc_1_x.pdf', 'my id (1).pdf', 'a\nb.pdf', 'x'.repeat(1100) + '.pdf']) {
      expect.soft(readAfter(name), `${show(name)}: the same state as x.pdf, on the same one row`).toEqual(base);
    }
  });
});

// ------------------------------------------------------------------------------------------------ AC-8

test.describe('NH-498 · Nothing else moves', () => {
  test('AC-8 This card\'s own pull request changes only this program, and keeps NH-492\'s two lines as they are', () => {
    once(); minutes(2);
    const PINS_MJS = join(__dirname, 'support', 'pins', 'pins.mjs');
    const own = spawnSync(process.execPath, [PINS_MJS, 'own-pr-only', '--card', CARD, '--paths', ['lambda/generateDocumentUploadUrl/index.mjs', `pepla-web/e2e/acceptance/${CARD}.spec.ts`].join(','), '--root', REPO], { cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    let judge: unknown;
    try { judge = JSON.parse(own.stdout).judge; } catch { /* fails just below */ }
    expect(typeof judge, `own-pr-only answers (exit ${own.status}): ${own.stdout}${own.stderr}`).toBe('boolean');
    test.skip(judge === false, 'Judged only on this card\'s own pull request.');
    const found = spawnSync(process.execPath, ['--input-type=module', '-e', `import { findStart } from ${JSON.stringify(`file://${PINS_MJS}`)}; process.stdout.write(findStart(${JSON.stringify(REPO)}));`], { cwd: REPO, encoding: 'utf8' });
    expect(found.status, `the start of this pull request is known: ${found.stderr}`).toBe(0);
    const start = found.stdout.trim();
    const git = (...args: string[]) => execFileSync('git', args, { cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    const judged = /^(lambda|infra|talent-flow-infra|bootstrap|api)\/|^pepla-web\/(?!e2e\/)/;
    const changed = git('diff', '--name-only', '--no-renames', start, 'HEAD').split('\n').filter((f) => judged.test(f)).sort();
    expect.soft(changed, 'the server, Terraform, API and app files this pull request changes').toEqual(['lambda/generateDocumentUploadUrl/index.mjs']);
    // NH-492's child locks (onb-10.5, onb-20.3) find its two edits by their text: each is still there, exactly once.
    const nh492 = JSON.parse(readFileSync(join(__dirname, 'support', 'nh-492', 'edits.json'), 'utf8')) as [string, string][];
    const now = readFileSync(OLD_ROUTE, 'utf8');
    nh492.forEach(([mine], i) => expect.soft(now.split(mine).length - 1, `NH-492's edit ${i + 1} is in the program exactly once, unchanged`).toBe(1));
  });
});
