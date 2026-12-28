import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { FOUR, ROUTE_PATH, isTheFour, typesOf } from './support/nh-492/older';
import * as app from './support/onb-06/lambda-harness';
import { ROWS } from './support/ten-04/rows';
import { LAMBDA, REPO, httpEvent, logLines, runHandler } from './support/ten-02/lambda-harness';
import { A, B, EMP, authorizerOf, bodyOf, pool, settings, tables, type Caller } from './support/ten-02/world';

/**
 * NH-492, lock nh-492: the older document upload route (POST /v1/employees/{employee_id}/documents/upload-url) accepts only the four document types.
 * Spec: onboarding-cards/specs/NH-492.md (AC-1 to AC-6, D-492.1 to D-492.3), spec check round 1 corrected. What the tests pin beyond its words:
 * cards/nh-492.md (T-492.x).
 *
 * The real generateDocumentUploadUrl runs in a fresh Node process per request on TEN-02's stand-ins (two companies); for AC-3 it and the app's own
 * route (createMyUploadLink) run on ONB-06's. They run once, at 1280, before merge. No pepla-dev test: no permission, table or header changes.
 * Every person here is invented.
 */
const CARD = 'nh-492';
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs handlers and reads files.');
const minutes = (n: number) => test.setTimeout(n * 60_000);

const OLD_ROUTE = join(LAMBDA, 'generateDocumentUploadUrl', 'index.mjs');
const REFUSED = { error: 'documentType must be one of: NATIONAL_ID, BANK_CONFIRMATION, MATRIC_CERTIFICATE, TERTIARY_QUALIFICATION' };
const NOT_YOURS = { error: 'You can only upload documents to your own record' };
const MISSING = { error: 'Missing required fields: documentType, fileName' };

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
const file = (documentType: unknown, more: Record<string, unknown> = {}) => ({ documentType, fileName: 'scan.pdf', contentType: 'application/pdf', ...more });
const outside = (r: Ran) => r.calls.filter((c) => c.service !== 'log').map((c) => `${c.service} ${(c as { op?: string }).op ?? ''}`);
const newRows = (r: Ran) => r.tables['documents']!.filter((d) => !tables()['documents']!.some((was) => was['document_id']!['S'] === d['document_id']!['S']));
const said = (r: Ran) => `${r.response?.statusCode} ${r.response?.body ?? ''} ${r.error?.message ?? ''}`.slice(0, 240);

/** The refusal of a wrong type: 400, the app route's sentence and nothing else, before anything outside is read or written. */
function refused(what: string, r: Ran) {
  expect.soft([r.response?.statusCode, bodyOf(r)], `${what}: 400 and only the list of types (${said(r)})`).toEqual([400, REFUSED]);
  expect.soft(outside(r), `${what}: nothing is read, written or signed`).toEqual([]);
  expect.soft(r.tables, `${what}: no row changes`).toEqual(tables());
  expect.soft(r.response?.headers?.['Access-Control-Allow-Origin'], `${what}: a browser may read the answer, as with the route's other refusals`).toBe('*');
}

// ------------------------------------------------------------------------------------------------ AC-1

test.describe('NH-492 · The four types', () => {
  test('AC-1 Each of the four types works for HR and for the employee\'s own record, and the row and the answer are as today', () => {
    once(); minutes(2);
    const kinds = [['scan.pdf', 'application/pdf', 'application/pdf'], ['photo.jpg', 'image/jpeg', 'image/jpeg'], ['photo.png', undefined, 'image/png'], ['old.jpeg', 'image/jpg', 'image/jpg']] as const;
    for (const who of ['hrA', 'empA'] as const) {
      FOUR.forEach((type, i) => {
        const [fileName, contentType] = kinds[i]!;
        const what = `${type}, ${who === 'hrA' ? 'HR' : 'the employee'}`;
        const r = upload({ who, body: { documentType: type, fileName, ...(contentType ? { contentType } : {}) } });
        expect(r.response?.statusCode, `${what}: 200 (${said(r)})`).toBe(200);
        const b = bodyOf(r);
        expect.soft(Object.keys(b).sort(), `${what}: the answer's fields`).toEqual(['document_id', 'expires_in', 's3_key', 'url']);
        expect.soft(b.document_id, `${what}: the document id`).toMatch(/^doc_\d{13}$/);
        expect.soft([b.s3_key, b.expires_in], `${what}: the path and how long the link works`).toEqual([`uploads/${EMP.a1}/${type}/${b.document_id}_${fileName}`, 900]);
        const signed = r.calls.filter((c) => c.service === 's3') as unknown as { op: string; key: string; expiresIn: number }[];
        expect.soft(signed.map((c) => [c.op, c.key, c.expiresIn]), `${what}: one link, for that path`).toEqual([['presign:PutObject', b.s3_key, 900]]);
        expect.soft(String(b.url), `${what}: the link is for that path`).toContain(b.s3_key);
        const rows = newRows(r);
        expect(rows, `${what}: one row`).toHaveLength(1);
        const { upload_timestamp: at, ...rest } = rows[0]!;
        expect.soft(String(at?.['S']), `${what}: the time`).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
        expect.soft(rest, `${what}: the row`).toEqual({
          employee_id: { S: EMP.a1 }, document_id: { S: b.document_id }, document_type: { S: type }, s3_key: { S: b.s3_key }, file_name: { S: fileName },
          ocr_status: { S: 'PENDING' }, verification_id: { NULL: true }, tenant_id: { S: A },
        });
      });
    }
  });
});

// ------------------------------------------------------------------------------------------------ AC-2

/** A word no program could hold by itself: it shows up only where the text that was sent is repeated. */
const MARK = 'zq492mark';
/** Wrong types, each with its name for the message. None is empty: an empty one is a missing field (AC-4). */
const WRONG: [string, unknown][] = [
  ['an HTML picture', `<img src=x alt=${MARK}>`],
  ['an HTML link', `<a href="https://bad.example/${MARK}">Sign in</a>`],
  ['an HTML link, the other spelling', `<a href=https:\\\\bad.example\\${MARK}>Sign in again<b>`],
  ['HTML after a good type', `NATIONAL_ID<b>${MARK}`],
  ['a slash after a good type', `NATIONAL_ID/${MARK}`],
  ['a slash before a good type', `${MARK}/NATIONAL_ID`],
  ['a path that climbs', `../${MARK}/NATIONAL_ID`],
  ['a very long text', MARK.repeat(2_000)],
  ['a list holding a made-up type', [MARK]],
  ['an object holding text', { S: MARK }],
  ['an object with a made-up field', { [MARK]: 'NATIONAL_ID' }],
  ['a good type in a second line', `${MARK}\nNATIONAL_ID`],
  ['a good type and a second line', `NATIONAL_ID\n${MARK}`],
  ['lower case', 'national_id'],
  ['a capital and lower case', 'National_Id'],
  ['one small letter', 'BANK_CONFIRMATIOn'],
  ['a space before', ' NATIONAL_ID'],
  ['a space after', 'NATIONAL_ID '],
  ['a tab after', 'TERTIARY_QUALIFICATION\t'],
  ['a new line after', 'NATIONAL_ID\n'],
  ['a hard space after', 'MATRIC_CERTIFICATE\u00a0'],
  ['an unseen character after', 'NATIONAL_ID\u200b'],
  ['only a space', ' '],
  ['QUALIFICATION', 'QUALIFICATION'],
  ['ID_DOCUMENT', 'ID_DOCUMENT'],
  ['the start of a good type', 'NATIONAL'],
  ['the end of a good type', 'CERTIFICATE'],
  ['one letter', 'N'],
  ['two good types', 'NATIONAL_ID,BANK_CONFIRMATION'],
  ['two good types with the space of the sentence', 'NATIONAL_ID, BANK_CONFIRMATION'],
  ['a hyphen for the underscore', 'NATIONAL-ID'],
  ['constructor', 'constructor'],
  ['__proto__', '__proto__'],
  ['length', 'length'],
  ['a number', 7],
  ['the number one', 1],
  ['yes (true)', true],
  ['a list holding a good type', ['NATIONAL_ID']],
  ['a list in a list', [['NATIONAL_ID']]],
  ['a list of all four', [...FOUR]],
  ['an empty list', []],
  ['an object', { type: 'NATIONAL_ID' }],
  ['an empty object', {}],
];

test.describe('NH-492 · Anything else', () => {
  test('AC-2 Any other type gets 400 with the list of types, before anything is read, stored or signed', () => {
    once(); minutes(3);
    for (const [name, type] of WRONG) refused(`${name}, HR`, upload({ body: file(type) }));
  });

  test('AC-2 The same for an employee\'s own record, someone else\'s, another company\'s, and with no file kind given', () => {
    once(); minutes(3);
    for (const [name, type] of WRONG.filter((_, i) => i % 4 === 0)) refused(`${name}, the employee`, upload({ who: 'empA', body: file(type) }));
    const html = WRONG[0]![1];
    const list = ['NATIONAL_ID'];
    for (const [name, type] of [['HTML', html], ['a list holding a good type', list]] as const) {
      refused(`${name}, on a colleague's record`, upload({ who: 'empA', employee: EMP.a2, body: file(type) }));
      refused(`${name}, HR on another company's person`, upload({ employee: EMP.b1, body: file(type) }));
      refused(`${name}, HR on nobody's record`, upload({ employee: 'emp-nobody', body: file(type) }));
      refused(`${name}, no file kind given`, upload({ body: { documentType: type, fileName: 'scan.pdf' } }));
    }
  });

  test('AC-2 The text that was sent is not repeated in the answer or in any log line', () => {
    once(); minutes(2);
    const marked = WRONG.filter(([, type]) => JSON.stringify(type).includes(MARK));
    expect(marked.length, 'the wrong types that carry the marker').toBe(13);
    for (const [name, type] of marked) {
      for (const who of ['hrA', 'empA'] as const) {
        const r = upload({ who, body: file(type) });
        expect.soft(r.response?.statusCode, `${name}, ${who}: 400`).toBe(400);
        expect.soft(JSON.stringify(r.response ?? null).toLowerCase(), `${name}, ${who}: not in the answer or its headers`).not.toContain(MARK);
        const logs = logLines(r.calls);
        expect.soft(logs.length, `${name}, ${who}: the stand-in did record the program's log`).toBeGreaterThan(0);
        expect.soft(logs.join('\n').toLowerCase(), `${name}, ${who}: not in a log line`).not.toContain(MARK);
        expect.soft(r.error, `${name}, ${who}: nothing is thrown`).toBeUndefined();
      }
    }
  });
});

// ------------------------------------------------------------------------------------------------ AC-3

test.describe('NH-492 · One list', () => {
  test('AC-3 Both upload routes accept exactly the same types, and name the same types when they refuse', () => {
    once(); minutes(3);
    // Every word in capitals in either program or in the app route's list is tried too, so a fifth type added to one of them is found.
    const APP_LIST = join(LAMBDA, 'shared', 'upload-link.mjs');
    const words = [OLD_ROUTE, app.CREATE_LINK, APP_LIST].flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/['"`]([A-Z][A-Z0-9_]+)['"`]/g)].map((m) => m[1]!));
    const tries: unknown[] = [...new Set<unknown>([...FOUR, ...words, ...WRONG.map(([, t]) => t)])];
    const version = String(app.exportsOf(app.NOTICE_MODULE)['CURRENT_NOTICE_VERSION']);
    const world = () => app.world({ consents: [app.consentRow(app.LINDIWE_ID, version, app.T0)] });
    const oldEvent = (t: unknown) => app.event('POST', ROUTE_PATH, app.HR, { pathParameters: { employee_id: app.LINDIWE_ID }, body: file(t) });
    const appEvent = (t: unknown) => app.linkEvent(app.LINDIWE, file(t, { fileSize: 120_000 }));
    // One process per request: the stand-in's clock stands still, so two documents in one process would get the same id.
    const older = tries.map((t) => app.runModule(OLD_ROUTE, world(), [oldEvent(t)]));
    const apps = tries.map((t) => app.runModule(app.CREATE_LINK, world(), [appEvent(t)]));
    const accepted = (runs: app.Run[]) => tries.filter((_, i) => runs[i]!.status === 200);
    expect(accepted(apps), 'the app\'s own route accepts the four (the stand-in is set up right)').toEqual(FOUR);
    expect.soft(accepted(older), 'the older route accepts exactly what the app\'s own route accepts').toEqual(accepted(apps));
    tries.forEach((t, i) => {
      if (apps[i]!.status === 200) return;
      expect.soft([older[i]!.status, older[i]!.body], `${JSON.stringify(t).slice(0, 60)}: the same refusal on both routes`).toEqual([apps[i]!.status, apps[i]!.body]);
    });
  });
});

// ------------------------------------------------------------------------------------------------ AC-4

test.describe('NH-492 · The other refusals stay', () => {
  test('AC-4 Not signed in, company paused, missing fields, wrong file kind, someone else\'s record and another company\'s person get today\'s answers', () => {
    once(); minutes(3);
    const good = file('NATIONAL_ID');
    const access = { token_use: 'access' };
    const paused = { company_paused: 'true' };
    const kind = (k: string) => ({ error: `Unsupported content type: ${k}. Allowed: application/pdf, image/jpeg, image/png, image/jpg` });
    const cases: [string, Asked, number, unknown, boolean][] = [
      // what, the request, status, body, whether the person's row may be read first
      ['not signed in', { who: 'nobody', body: good }, 403, NOT_YOURS, false],
      ['no company in the sign-in', { who: 'noTenant', body: good }, 403, { error: 'Forbidden' }, false],
      ['company paused, HR', { claims: paused, body: good }, 403, { error: 'Company paused' }, false],
      ['company paused, the employee', { who: 'empA', claims: paused, body: good }, 403, { error: 'Company paused' }, false],
      ['no type', { body: { fileName: 'scan.pdf', contentType: 'application/pdf' } }, 400, MISSING, false],
      ['an empty type', { body: file('') }, 400, MISSING, false],
      ['a type of null', { body: file(null) }, 400, MISSING, false],
      ['no file name', { body: { documentType: 'NATIONAL_ID', contentType: 'application/pdf' } }, 400, MISSING, false],
      ['no file name and a wrong type', { body: { documentType: '<b>', contentType: 'application/pdf' } }, 400, MISSING, false],
      ['nothing sent', { body: undefined }, 400, MISSING, false],
      ['no person in the address', { employee: null, body: good }, 400, { error: 'Missing path parameter: employee_id' }, false],
      ['a wrong file kind', { body: file('BANK_CONFIRMATION', { contentType: 'text/html' }) }, 400, kind('text/html'), false],
      ['a wrong file kind read from the name', { body: { documentType: 'MATRIC_CERTIFICATE', fileName: 'scan.exe' } }, 400, kind('application/octet-stream'), false],
      ['a colleague\'s record', { who: 'empA', employee: EMP.a2, body: good }, 403, NOT_YOURS, true],
      ['another company\'s person, the employee', { who: 'empA', employee: EMP.b1, body: good }, 403, NOT_YOURS, true],
      ['an access token', { claims: access, body: good }, 403, NOT_YOURS, true],
      ['the employee, email not verified', { who: 'empA', claims: { email_verified: 'false' }, body: good }, 403, NOT_YOURS, true],
      ['another company\'s person, HR', { employee: EMP.b1, body: good }, 404, { error: 'Not found' }, true],
      ['HR of company B on a person of A', { who: 'hrB', body: good }, 404, { error: 'Not found' }, true],
      ['nobody\'s record, HR', { employee: 'emp-nobody', body: good }, 404, { error: 'Not found' }, true],
      // A wrong type does not come before the checks on who is asking.
      ['not signed in, wrong type', { who: 'nobody', body: file('<b>') }, 403, NOT_YOURS, false],
      ['no company in the sign-in, wrong type', { who: 'noTenant', body: file('<b>') }, 403, { error: 'Forbidden' }, false],
      ['company paused, wrong type', { claims: paused, body: file('<b>') }, 403, { error: 'Company paused' }, false],
    ];
    for (const [what, asked, status, body, reads] of cases) {
      const r = upload(asked);
      expect.soft([r.response?.statusCode, bodyOf(r)], `${what}: today's answer (${said(r)})`).toEqual([status, body]);
      expect.soft(outside(r), `${what}: nothing is stored or signed`).toEqual(reads ? ['dynamodb GetItem'] : []);
      expect.soft(r.tables, `${what}: no row changes`).toEqual(tables());
    }
  });

  test('AC-4 The company B walk\'s own request for this route still reaches the company check (ten-04 AC-7 sends it on pepla-dev)', () => {
    once();
    const row = ROWS[`POST ${ROUTE_PATH}`]!;
    const r = upload({ who: 'hrB', employee: EMP.a1, body: row.body });
    expect.soft([r.response?.statusCode, bodyOf(r)], `company B on company A's person: 404, as the walk expects (${said(r)})`).toEqual([404, { error: 'Not found' }]);
    expect.soft(outside(r), 'it got as far as the person\'s row').toEqual(['dynamodb GetItem']);
    const own = upload({ who: 'hrB', employee: EMP.b1, body: row.body });
    expect.soft([own.response?.statusCode, newRows(own).map((d) => d['tenant_id']!['S'])], `on its own person the same request works (${said(own)})`).toEqual([200, [B]]);
  });
});

// ------------------------------------------------------------------------------------------------ AC-5, AC-6

const API = 'api/openapi.yaml';
const DOCS = 'lambda/serveDocs/spec.yaml';
const APP_TYPES = 'pepla-web/src/app/core/api/openapi.d.ts';
const yaml = (input: string): any => JSON.parse(execFileSync('python3', ['-I', join(__dirname, 'support', 'nh-492', 'yaml_json.py'), '-'], { input, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));
const now = (f: string) => readFileSync(join(REPO, f), 'utf8');
/** This route's documentType in the app's generated types: the whole `documentType: ...;` of the operation. */
const APP_LINE = /(\n {4}generateDocumentUploadUrl: \{(?:(?!\n {4}\};)[\s\S])*?\n\s+documentType: )([^;]+)(;)/;

test.describe('NH-492 · The API description and the rest', () => {
  test('AC-5 The API description lists the four types for this route in all three files', () => {
    once();
    for (const f of [API, DOCS]) {
      const types = typesOf(yaml(now(f)).paths);
      expect.soft(isTheFour(types), `${f}: the four types, each once (now ${JSON.stringify(types)})`).toBe(true);
    }
    const line = APP_LINE.exec(now(APP_TYPES))?.[2];
    expect(line, `${APP_TYPES}: this route's documentType is found`).toBeTruthy();
    expect.soft(isTheFour(line!.split('|').map((t) => t.trim().replace(/^"(.*)"$/, '$1'))), `${APP_TYPES}: the four types, each once (now ${line})`).toBe(true);
  });

  test('AC-6 This card\'s own pull request changes the program and this route\'s list of types in the three descriptions, and nothing else', () => {
    once(); minutes(2);
    const PINS_MJS = join(__dirname, 'support', 'pins', 'pins.mjs');
    const THESE = [API, 'lambda/generateDocumentUploadUrl/index.mjs', DOCS, APP_TYPES].sort();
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
    expect.soft(changed, 'the server, Terraform, API and app files this pull request changes').toEqual(THESE);

    // Outside this route's list, each description says what it said (QUALIFICATION stays where stored documents are described).
    for (const f of [API, DOCS]) {
      const [was, is] = [yaml(git('show', `${start}:${f}`)), yaml(git('show', `HEAD:${f}`))];
      for (const d of [was, is]) d.paths[ROUTE_PATH].post.requestBody.content['application/json'].schema.properties.documentType.enum = [];
      const moved = Object.keys({ ...was, ...is }).flatMap((k) => Object.keys({ ...was[k], ...is[k] }).filter((n) => JSON.stringify(was[k]?.[n]) !== JSON.stringify(is[k]?.[n])).map((n) => `${k} ${n}`));
      expect.soft(moved, `${f}: only this route's list of types changes`).toEqual([]);
      expect.soft(is, `${f}: only this route's list of types changes`).toEqual(was);
    }
    const plain = (text: string) => text.replace(APP_LINE, '$1$3');
    expect.soft(plain(git('show', `HEAD:${APP_TYPES}`)) === plain(git('show', `${start}:${APP_TYPES}`)), `${APP_TYPES}: only this route's list of types changes`).toBe(true);
  });
});
