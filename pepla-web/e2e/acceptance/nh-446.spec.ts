import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { A, B, DOCX, K, PDF, REPO, bodyOf, cvOf, cvPrefixOf, cvRow, deletedOf, everything, keyOf, obj, plain, s3Of, say, signsOf, statusOf, versions, writesOf, type Run } from './support/nh-321/world';
import { badFiles } from './support/nh-321/files';
import { BAD_PDF as OLD_BAD_PDF, BAD_WORD as OLD_BAD_WORD, GOOD_PDF as OLD_GOOD_PDF, GOOD_WORD as OLD_GOOD_WORD } from './support/nh-442/files';
import { FAULT_NAME, FAULT_TEXT, after, leaks, outcomes, outcomesNamed, world, type Faults } from './support/nh-442/world';
import { BAD_PDF, BAD_WORD, GOOD_PDF, GOOD_WORD, KB, SCRIPT, cvDoc, docxOf, packedDoc, rel, rels } from './support/nh-446/files';
import { call, type Faults446 } from './support/nh-446/world';

/**
 * NH-446, lock nh-446: the CV content check before CVs reach prod. Spec: onboarding-cards/specs/NH-446.md (AC-1 to AC-6, D-446.1 to
 * D-446.9, with the spec check's F-1 to F-6, S-1 to S-7 and R2-1 to R2-4 in it). What the tests pin beyond the spec's words: cards/nh-446.md.
 *
 * Each call runs the real candidateCv handler once in a fresh Node process against NH-321's fake AWS, with NH-442's aimed faults and one of
 * this card's own laid over it. They run once, at 1280, before merge. AC-6 @pepla-dev is the one dev test. Every person, company, file and
 * address is invented test data, and every test file is made byte by byte in support/nh-446/files.ts.
 *
 * NH-446.3 ("refuse risky files") moved lines here: the good PDFs are plain files, and files with anything packed, with a field that is not a
 * plain one or with UTF-16 text went from the good lists to the refused ones.
 */
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs handlers.');
const minutes = (n: number) => test.setTimeout(n * 60_000);
const NOT_A_CV = { error: 'Bad request', code: 'NOT_A_CV_FILE' };
const nameFor = (type: string) => (type === PDF ? 'Ayanda Zulu CV.pdf' : 'Ayanda Zulu CV.docx');
const reads = (r: Run) => s3Of(r).filter((c) => c.op === 'GetObject');
const answer = (what: string, r: Run, status: number, body?: unknown) => {
  expect.soft(r.error, `${what}: the handler did not throw (${r.error?.message})`).toBeUndefined();
  expect.soft(statusOf(r), `${what}: ${status} (${say(r)})`).toBe(status);
  if (body !== undefined) expect.soft(bodyOf(r), `${what}: the answer`).toEqual(body);
};
const quiet = (what: string, r: Run) => expect.soft(leaks(r), `${what}: no log line holds a name, id, key, link, email, phone or error text`).toEqual([]);
/** D-446.4: exactly one byte read, of the HeadObject version, of the whole file (bytes=0-<size-1>). */
function oneWholeRead(what: string, r: Run, key: string, version: string, size: number) {
  expect.soft(reads(r).map((c) => [c.key, c.versionId, c.range]), `${what}: exactly one read, of the checked version, bytes=0-${size - 1}`).toEqual([[key, version, `bytes=0-${size - 1}`]]);
}

// ================================================================================================ the save worlds

const k0 = keyOf(A, K.main, 40);
const k = keyOf(A, K.main, 41);
const saved = cvRow(A, K.main, k0, 'v-keep');
const kOther = keyOf(A, K.stale, 42);
const kB = keyOf(B, K.b, 43);
/** A saved CV under k0, another candidate's and company B's files, and the upload k with an older version under it. */
const start = (bytes: Buffer, type: string, older: Buffer = type === PDF ? cvDoc() : docxOf()) =>
  world([obj(k0, 'v-keep', cvDoc()), obj(kOther, 'v-other', cvDoc()), obj(kB, 'v-b', cvDoc()), obj(k, 'v-bad-older', older, type), obj(k, 'v-bad', bytes, type)], [saved]);
const save = (bytes: Buffer, type: string, faults: Faults446 = {}) => call('r1', 'save', K.main, { key: k, file_name: nameFor(type) }, start(bytes, type), faults);
const left = (r: Run) => everything(r).map((o) => `${o.Key === k0 ? 'saved' : o.Key === k ? 'upload' : o.Key === kOther ? 'other' : o.Key === kB ? 'b' : o.Key}@${o.VersionId}`).sort();
const ALL_LEFT_BUT_CHECKED = ['b@v-b', 'other@v-other', 'saved@v-keep', 'upload@v-bad-older'];

/** D-446.3 and AC-3/AC-4: refused, only the checked version deleted, the row unchanged, no write, one whole read, one CV_REFUSED. */
function refused(what: string, bytes: Buffer, type: string) {
  const r = save(bytes, type);
  answer(what, r, 400, NOT_A_CV);
  expect.soft(deletedOf(r), `${what}: exactly the checked version is deleted`).toEqual([`${k}@v-bad`]);
  expect.soft(left(r), `${what}: the older version of the upload, the saved CV and everybody else's files stay`).toEqual(ALL_LEFT_BUT_CHECKED);
  expect.soft(cvOf(r.tables, K.main), `${what}: the CV row is unchanged`).toEqual(plain(saved));
  expect.soft(writesOf(r).map((c) => c.op), `${what}: no table write`).toEqual([]);
  oneWholeRead(what, r, k, 'v-bad', bytes.length);
  expect.soft(outcomes(r).map((o) => o['message']), `${what}: one CV_REFUSED line`).toEqual(['CV_REFUSED']);
  quiet(what, r);
}
/** A passing file: 200, the row names the upload, one whole read. */
function kept(what: string, bytes: Buffer, type: string) {
  const r = save(bytes, type);
  answer(what, r, 200);
  expect.soft([cvOf(r.tables, K.main)?.['key'], cvOf(r.tables, K.main)?.['version_id'], cvOf(r.tables, K.main)?.['size']], `${what}: the row names the upload`).toEqual([k, 'v-bad', bytes.length]);
  oneWholeRead(what, r, k, 'v-bad', bytes.length);
  quiet(what, r);
}

// ================================================================================================ AC-1 one read of the whole file

test.describe('NH-446 · The whole file is read, once', () => {
  test('AC-1 A PDF and a .docx over 100 KB are read in exactly one GetObject, of the HeadObject version, bytes=0-<size-1>; a body of another length is refused', () => {
    once(); minutes(3);
    for (const [what, bytes, older, type] of [['a PDF', cvDoc({ catalog: '/OpenAction [3 0 R /Fit]' }), cvDoc({ image: Buffer.alloc(60 * KB, 1) }), PDF], ['a .docx', docxOf(), docxOf([{ name: 'word/media/image2.png', data: Buffer.alloc(30 * KB, 2), method: 0 }]), DOCX]] as const) {
      expect(bytes.length > 100 * KB && bytes.length !== older.length, `${what}: the test file is over 100 KB and differs in size from the older version`).toBe(true);
      const r = call('r1', 'save', K.main, { key: k, file_name: nameFor(type) }, world([obj(k, 'v-older', older, type), obj(k, 'v-new', bytes, type)]));
      answer(what, r, 200);
      expect.soft(s3Of(r).filter((c) => c.op === 'HeadObject').map((c) => c.key), `${what}: one HeadObject of the key`).toEqual([k]);
      oneWholeRead(what, r, k, 'v-new', bytes.length);
      expect.soft([cvOf(r.tables, K.main)?.['version_id'], cvOf(r.tables, K.main)?.['size']], `${what}: the row names the version that was read`).toEqual(['v-new', bytes.length]);
      for (const [how, body] of [['a byte too few', 'cut'], ['a byte too many', 'pad']] as const) {
        const w = `${what}, the read hands back ${how}`;
        const bad = save(bytes, type, { body });
        answer(w, bad, 400, NOT_A_CV);
        expect.soft(deletedOf(bad), `${w}: exactly the checked version is deleted`).toEqual([`${k}@v-bad`]);
        expect.soft(left(bad), `${w}: everything else stays`).toEqual(ALL_LEFT_BUT_CHECKED);
        expect.soft(outcomes(bad).map((o) => o['message']), `${w}: one CV_REFUSED line`).toEqual(['CV_REFUSED']);
      }
    }
  });

  test('AC-1 GetObject answering 500 or timing out: the upload is kept, no NOT_A_CV_FILE, exactly one CV_FAILED, the error thrown out unchanged; the same upload then saves', () => {
    once(); minutes(3);
    const cases: [string, Buffer, string, Partial<Faults['throwAt']>[number]][] = [
      ['a PDF, GetObject answers 500', cvDoc(), PDF, {}],
      ['a PDF, a timeout with no status', cvDoc(), PDF, { name: 'Nh446TimeoutError', status: 0 }],
      ['a .docx, GetObject answers 500', docxOf(), DOCX, {}],
      ['a .docx, a timeout with no status', docxOf(), DOCX, { name: 'Nh446TimeoutError', status: 0 }],
    ];
    for (const [what, bytes, type, fault] of cases) {
      const r = save(bytes, type, { throwAt: [{ service: 's3', op: 'GetObject', nth: 1, ...fault }] });
      expect.soft(r.response, `${what}: no answer, the error is thrown out`).toBeUndefined();
      expect.soft([r.error?.name, r.error?.message], `${what}: the same error, unchanged`).toEqual([fault?.name ?? FAULT_NAME, FAULT_TEXT]);
      expect.soft(outcomes(r).map((o) => o['message']), `${what}: no outcome line but CV_FAILED`).toEqual(['CV_FAILED']);
      expect.soft(outcomesNamed(r, 'CV_FAILED'), `${what}: exactly one CV_FAILED line, with the company and the route only`).toEqual([{ message: 'CV_FAILED', tenant_id: A, route: 'PUT /v1/candidates/{id}/cv' }]);
      oneWholeRead(`${what}: the read that failed`, r, k, 'v-bad', bytes.length);
      expect.soft(deletedOf(r), `${what}: nothing is deleted`).toEqual([]);
      expect.soft(versions(r, k).map((o) => o.VersionId).sort(), `${what}: the upload is still there`).toEqual(['v-bad', 'v-bad-older']);
      expect.soft(cvOf(r.tables, K.main), `${what}: the CV row is unchanged`).toEqual(plain(saved));
      quiet(what, r);
      const again = call('r1', 'save', K.main, { key: k, file_name: nameFor(type) }, after(r));
      answer(`${what}, tried again without the fault`, again, 200);
      oneWholeRead(`${what}, tried again`, again, k, 'v-bad', bytes.length);
      expect.soft(cvOf(again.tables, K.main)?.['version_id'], `${what}, tried again: the row names the upload`).toBe('v-bad');
    }
  });
});

// ================================================================================================ AC-2 the bad second upload

test.describe('NH-446 · A bad second upload deletes only itself', () => {
  const K_ = keyOf(A, K.main, 50);
  const good = cvRow(A, K.main, K_, 'v-good', { size: cvDoc().length });
  const twice = (bytes: Buffer, type: string) =>
    world([obj(K_, 'v-good', cvDoc()), obj(kOther, 'v-other', cvDoc()), obj(kB, 'v-b', cvDoc()), obj(K_, 'v-bad', bytes, type)], [good]);
  const where = (r: Run) => everything(r).map((o) => `${o.Key === K_ ? 'K' : o.Key === kOther ? 'other' : o.Key === kB ? 'b' : o.Key}@${o.VersionId}`).sort();

  test('AC-2 The CV row names key K at v-good; a bad file put on K as v-bad is refused, only v-bad is deleted, the row is unchanged and the CV still opens at v-good; a delete that fails is still NOT_A_CV_FILE with no CV_FAILED', () => {
    once(); minutes(3);
    for (const [what, bytes, type] of [
      ['a PDF with a script in an object stream', packedDoc({ catalog: '/OpenAction 11 0 R', inStm: [{ n: 11, text: SCRIPT }] }), PDF],
      ['a .docx with an outside template', docxOf([{ name: 'word/_rels/settings.xml.rels', text: rels([rel('rId1', 'attachedTemplate', 'https://templates.example/cv.dotm', 'External')]) }]), DOCX],
    ] as const) {
      const r = call('r1', 'save', K.main, { key: K_, file_name: nameFor(type) }, twice(bytes, type));
      answer(what, r, 400, NOT_A_CV);
      expect.soft(deletedOf(r), `${what}: exactly v-bad is deleted`).toEqual([`${K_}@v-bad`]);
      expect.soft(where(r), `${what}: v-good, another candidate's file and company B's file stay`).toEqual(['K@v-good', 'b@v-b', 'other@v-other']);
      expect.soft(cvOf(r.tables, K.main), `${what}: the CV row is unchanged`).toEqual(plain(good));
      expect.soft(writesOf(r).map((c) => c.op), `${what}: no table write`).toEqual([]);
      expect.soft(outcomes(r).map((o) => o['message']), `${what}: one CV_REFUSED line`).toEqual(['CV_REFUSED']);
      quiet(what, r);
      const open = call('r1', 'open', K.main, undefined, after(r));
      answer(`${what}, then open`, open, 200);
      expect.soft(signsOf(open).filter((c) => c.op === 'presign:GetObject').map((c) => [c.key, c.versionId]), `${what}, then open: the link is signed for K at v-good`).toEqual([[K_, 'v-good']]);
      for (const [how, faults] of [
        ['S3 names v-bad in Errors', { refuseDelete: [{ has: K_, versionId: 'v-bad' }] }],
        ['the delete call itself fails', { throwAt: [{ service: 's3', op: 'DeleteObjects' }] }],
      ] as [string, Faults][]) {
        const w = `${what}, ${how}`;
        const f = call('r1', 'save', K.main, { key: K_, file_name: nameFor(type) }, twice(bytes, type), faults);
        answer(w, f, 400, NOT_A_CV);
        expect.soft(outcomes(f).map((o) => o['message']), `${w}: one CV_REFUSED line and no CV_FAILED`).toEqual(['CV_REFUSED']);
        expect.soft(where(f).filter((x) => x !== 'K@v-bad'), `${w}: nothing else is deleted`).toEqual(['K@v-good', 'b@v-b', 'other@v-other']);
        expect.soft(cvOf(f.tables, K.main), `${w}: the CV row is unchanged`).toEqual(plain(good));
        quiet(w, f);
      }
    }
  });
});

// ================================================================================================ AC-3 and AC-4 the content check

test.describe('NH-446 · PDF content check', () => {
  test('AC-3 Every PDF hole is refused as NOT_A_CV_FILE: scripts and attached files inside object streams, deep in a large file, hidden in stream data, behind a lying /Length, a filter that cannot be checked; and any object stream, harmless ones too', () => {
    once(); minutes(8);
    for (const [what, make] of BAD_PDF) refused(what, make(), PDF);
  });
  test('AC-3 Ordinary PDFs save: a plain file with /OpenAction [3 0 R /Fit], names inside photo and font data, /URI links, a form with no scripts, white space after %%EOF', () => {
    once(); minutes(5);
    for (const [what, make] of GOOD_PDF) kept(what, make(), PDF);
  });
});

test.describe('NH-446 · Word content check', () => {
  test('AC-4 Every Word hole is refused as NOT_A_CV_FILE: outside templates and objects, DDE and include fields however they are written, a main part under another name, parts that lie about their size, a budget past 16 MB; and fields that are not plain ones (TOC, REF, IF, INCLUDEPICTURE) and UTF-16 parts', () => {
    once(); minutes(8);
    for (const [what, make] of BAD_WORD) refused(what, make(), DOCX);
  });
  test('AC-4 Ordinary .docx files save: web links, HYPERLINK, PAGE and NUMPAGES fields, DDE in body text, 15 MB of footers', () => {
    once(); minutes(5);
    for (const [what, make] of GOOD_WORD) kept(what, make(), DOCX);
  });
});

// ================================================================================================ AC-5 older lists

test.describe('NH-446 · The older file lists keep their answers', () => {
  test('AC-5 NH-442\'s and NH-321\'s refused files are still refused and their passing files still save, each in one read of the whole checked version', () => {
    once(); minutes(6);
    for (const [what, make] of OLD_BAD_WORD) refused(`NH-442: ${what}`, make(), DOCX);
    for (const [what, make] of OLD_GOOD_WORD) kept(`NH-442: ${what}`, make(), DOCX);
    for (const [what, make] of OLD_BAD_PDF) refused(`NH-442: ${what}`, make(), PDF);
    for (const [what, make] of OLD_GOOD_PDF) kept(`NH-442: ${what}`, make(), PDF);
    for (const f of badFiles()) refused(`NH-321: ${f.what}`, f.bytes, f.type === 'pdf' ? PDF : DOCX);
  });
});

// ================================================================================================ AC-6 the real bucket

/** The shorter of two files made as long as the other, so both fit one upload link (its length is signed): spaces after %%EOF. */
function sameLength(a: Buffer, b: Buffer): [Buffer, Buffer] {
  const n = Math.max(a.length, b.length);
  const grow = (x: Buffer) => Buffer.concat([x, Buffer.alloc(n - x.length, ' ')]);
  return [grow(a), grow(b)];
}

// The title carries "company B walk on pepla-dev" so the dev run picks it in the walk step, where E2E_HR_B is a company with Recruitment on.
test('AC-6 @pepla-dev On the real bucket a good plain PDF and a good .docx save and open; proof row B and an outside-template .docx are refused; a bad file put on a saved key leaves the good CV opening; company B gets 404 (company B walk on pepla-dev)', async ({ page }) => {
  test.skip(!ON_DEV, 'pepla-dev only: the tests above cover every rule before merge.');
  test.skip(test.info().project.name !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
  minutes(6);
  const { devEnv } = await import('./support/ten-02/dev');
  const { region, clientId } = devEnv();
  const environment = join(REPO, 'hr-portal', 'src', 'environments', 'environment.ts');
  const api = (/talentFlow\s*:\s*\{[^}]*?apiUrl\s*:\s*['"`]([^'"`]+)['"`]/s.exec(existsSync(environment) ? readFileSync(environment, 'utf8') : '')?.[1] ?? '').replace(/\/+$/, '').replace(/\/v1$/, '');
  expect(api, 'the TalentFlow API address is written for pepla-dev').toMatch(/^https:\/\//);
  const signIn = async (who: string) => {
    const [USERNAME, PASSWORD] = [process.env[`${who}_EMAIL`] ?? '', process.env[`${who}_PASSWORD`] ?? ''];
    expect(USERNAME !== '' && PASSWORD !== '', `the ${who} test login is set`).toBe(true);
    const r = await page.request.post(`https://cognito-idp.${region}.amazonaws.com/`, {
      headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'AWSCognitoIdentityProviderService.InitiateAuth' },
      data: JSON.stringify({ AuthFlow: 'USER_PASSWORD_AUTH', ClientId: clientId, AuthParameters: { USERNAME, PASSWORD } }),
    });
    expect(r.status(), `${who} signs in`).toBe(200);
    return ((await r.json()) as any).AuthenticationResult.IdToken as string;
  };
  const ask = (token: string, method: string, at: string, body?: unknown, headers: Record<string, string> = {}) =>
    page.request.fetch(`${api}${at}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...headers }, data: body === undefined ? undefined : JSON.stringify(body), failOnStatusCode: false });
  const hr = await signIn('E2E_HR');
  const other = await signIn('E2E_HR_B');
  const run = `${Date.now()}`;
  const ids = JSON.parse(readFileSync(join(__dirname, 'support', 'rec-08', 'dev-ids.json'), 'utf8')) as Record<string, any>;
  const made = await ask(hr, 'POST', '/v1/candidates', { first_name: 'Rec', last_name: 'Seed-Removal', email: `nh446.${run}@example.com`, role_id: String(ids['role']), phone: '082 555 0446', source: 'Referral', idempotencyKey: `nh446-${run}` });
  expect(made.status(), 'HR adds a robot candidate').toBe(201);
  const id = String(((await made.json()) as any).candidateId);
  const cv = `/v1/candidates/${id}/cv`;
  const link = async (bytes: Buffer, type: string) => {
    const l = await ask(hr, 'POST', `${cv}/upload-link`, { file_name: type === PDF ? 'Robot CV.pdf' : 'Robot CV.docx', content_type: type, file_size: bytes.length });
    expect(l.status(), 'an upload link').toBe(200);
    return (await l.json()) as { upload_url: string; key: string };
  };
  const put = async (url: string, bytes: Buffer, type: string) => expect((await page.request.put(url, { data: bytes, headers: { 'content-type': type }, failOnStatusCode: false })).status(), 'the upload').toBe(200);
  const opens = async (what: string, bytes: Buffer) => {
    const o = await ask(hr, 'POST', `${cv}/open`);
    expect(o.status(), `${what} opens`).toBe(200);
    const got = await page.request.get(String(((await o.json()) as any).url), { failOnStatusCode: false });
    expect.soft(Buffer.from(await got.body()).equals(bytes), `${what}: the link gives the same bytes`).toBe(true);
  };
  try {
    for (const [what, bytes, type, name] of [['a good plain PDF', cvDoc({ catalog: '/OpenAction [3 0 R /Fit]' }), PDF, 'Robot CV.pdf'], ['a good .docx', docxOf(), DOCX, 'Robot CV.docx']] as const) {
      const { upload_url, key } = await link(bytes, type);
      await put(upload_url, bytes, type);
      expect((await ask(hr, 'PUT', cv, { key, file_name: name })).status(), `${what} saves`).toBe(200);
      await opens(what, bytes);
    }
    for (const [what, bytes, type] of [
      ['proof row B (a script in an object stream)', packedDoc({ catalog: '/OpenAction 11 0 R', inStm: [{ n: 11, text: SCRIPT }] }), PDF],
      ['a .docx with an outside template', docxOf([{ name: 'word/_rels/settings.xml.rels', text: rels([rel('rId1', 'attachedTemplate', 'https://templates.example/cv.dotm', 'External')]) }]), DOCX],
    ] as const) {
      const { upload_url, key } = await link(bytes, type);
      await put(upload_url, bytes, type);
      const r = await ask(hr, 'PUT', cv, { key, file_name: type === PDF ? 'Robot CV.pdf' : 'Robot CV.docx' });
      expect.soft([r.status(), ((await r.json()) as any).code], what).toEqual([400, 'NOT_A_CV_FILE']);
    }
    // AC-2 on the real bucket: a good save, then a bad file on the same key (the 15-minute link used twice), refused; the good CV still opens.
    const [goodPdf, badPdf] = sameLength(cvDoc(), cvDoc({ catalog: '/OpenAction 11 0 R', top: [{ n: 11, text: SCRIPT }] }));
    const { upload_url, key } = await link(goodPdf, PDF);
    await put(upload_url, goodPdf, PDF);
    expect((await ask(hr, 'PUT', cv, { key, file_name: 'Robot CV.pdf' })).status(), 'the good PDF saves').toBe(200);
    await put(upload_url, badPdf, PDF);
    const bad = await ask(hr, 'PUT', cv, { key, file_name: 'Robot CV.pdf' });
    expect.soft([bad.status(), ((await bad.json()) as any).code], 'the bad file on the same key').toEqual([400, 'NOT_A_CV_FILE']);
    expect.soft(((await (await ask(hr, 'GET', cv)).json()) as any).cv?.file_name, 'the saved CV is still the good PDF').toBe('Robot CV.pdf');
    await opens('the good PDF, after the bad file on its key', goodPdf);
    for (const [method, at] of [['GET', cv], ['POST', `${cv}/open`]] as const) expect.soft((await ask(other, method, at)).status(), `company B: ${method} ${at.replace(id, '{id}')}`).toBe(404);
  } finally {
    const gone = await ask(hr, 'POST', `/v1/candidates/${id}/remove-now`, { confirm_candidate_id: id }, { 'Idempotency-Key': `nh446-${run}` });
    expect.soft(gone.status(), 'the robot candidate is removed again').toBe(200);
  }
});

