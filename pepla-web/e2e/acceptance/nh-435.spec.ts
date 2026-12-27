import { isNh458Rule } from './support/nh-458/older'; // child lock nh-458.1
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { forgetSignIn } from './support/sign-in-again';
import { NEW, NEW_BANK, SECURE_TYPES, TYPES, order, secureOf } from './support/nh-373/world';
import {
  A, B, BANK, BUCKET, SUB, FILE_BAD, FILE_OK, KEY_ARN, ME, OTHER, PNG, REPO, TABLE, asJson, call, createBody, ctFor, ctWith, ctxOf, goodBody, held, itemsOf, logObjects, person, plain, proofId,
  proofKeyOf, reqId, request, s3Writes, tagOf, upload, av, type Person, type Row, type Run, type Type, type Who,
} from './support/nh-435/world';
import { S3_EXPECTED, KEY_OTHER_EXPECTED, allLifecycleResources, bucketConfigs, keyOtherLines, policyLines, read, s3Lines, resourcesOf } from './support/nh-435/terraform';
import { attributes } from './support/infra-harness';

/**
 * NH-435 (the NH-373 leftovers N-1 to N-4, red): how long a proof file is kept, one proof for one request, clean file names, and a value tied to
 * its person (spec onboarding-cards/specs/NH-435.md). One test per criterion. AC-1 to AC-11 run the real handlers in a fresh Node process against
 * support/nh-435/fake-aws (nh-373's stand-ins plus tags, copy and a KMS that ties a ciphertext to its encryption context) or read the Terraform;
 * they run once, at 1280, with no browser. AC-12 is the one dev test (@pepla-dev). AC-13 (the older suites still pass) is the child locks
 * nh-373.4, nh-374.4, nh-425.1, nh-395.4, nh-370.9 and nh-372.6. Nothing here calls Bedrock, Textract or any paid AI, and no value is ever read from a log.
 */
const once = (t: import('@playwright/test').TestInfo) => test.skip(t.project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at one width, before merge: it runs a handler or reads files.');
const me = (...extra: Row[]) => person(ME, extra);
const FILE = 'Proof, 12 Dec 2026.png';
const keys = (o: unknown) => Object.keys((o ?? {}) as object).sort();
const reqsOf = (r: Run) => itemsOf(r as any, 'REQ').map(plain);
const requestKey = proofKeyOf(ME, proofId(7));
const logsOf = (r: Run, name: string) => logObjects(r as any).filter((l) => l['message'] === name);
const FAILED = { error: 'Something went wrong' };
/** Nothing was tagged, copied, encrypted or written, and no link was signed. */
const untouched = (r: Run, what: string) => {
  expect.soft(s3Writes(r), `${what}: no tag call, no copy`).toEqual([]);
  expect.soft(r.kms.filter((c) => c.op === 'Encrypt').length, `${what}: no Encrypt`).toBe(0);
  expect.soft(r.writes.length, `${what}: nothing written to any table`).toBe(0);
};

test.describe('NH-435 proof files (runs the handlers once, at 1280)', () => {
  test('AC-1 Upload link tags the file: the answer\'s headers are { Content-Type, x-amz-tagging: proof=unused }, the signed PutObject carries Tagging proof=unused and signs x-amz-tagging with content-type and content-length, and the tag header is built to stay a signed header (unhoistable), never a query parameter', async ({}, testInfo) => {
    once(testInfo);
    for (const [contentType, size] of [['application/pdf', 120_000], ['image/png', 2048], ['image/jpeg', 10 * 1024 * 1024]] as const) {
      for (const type of TYPES) {
        const r = call({ route: 'proofLink', body: { request_type: type, fileName: 'Bank letter.pdf', contentType, fileSize: size } }, { rows: me() });
        const how = `${type} ${contentType}`;
        expect(r.status, `${how}: 200 (${asJson(r)})`).toBe(200);
        expect.soft(r.body.headers, `${how}: the headers the app must send`).toEqual({ 'Content-Type': contentType, 'x-amz-tagging': 'proof=unused' });
        expect.soft([keys(r.body), r.body.expiresIn, r.body.proof_id], `${how}: the rest of the answer as today`).toEqual([['expiresIn', 'headers', 'proof_id', 'url'], 900, expect.stringMatching(/^prf_[a-z2-7]{26}$/)]);
        expect(r.presigned.length, `${how}: one signed link`).toBe(1);
        const s = r.presigned[0] as any;
        expect.soft([s.op, s.bucket, s.key, s.expiresIn, s.putContentType, s.putContentLength], `${how}: a 15-minute PutObject into the caller's own folder, type and size bound as today`).toEqual(['presign:PutObject', BUCKET, proofKeyOf(ME, r.body.proof_id), 900, contentType, size]);
        expect.soft(s.putTagging, `${how}: the PutObject carries Tagging "proof=unused"`).toBe('proof=unused');
        expect.soft([...(s.signableHeaders ?? [])].map((h: string) => h.toLowerCase()).sort(), `${how}: signs content-type, content-length and x-amz-tagging, nothing else`).toEqual(['content-length', 'content-type', 'x-amz-tagging']);
        // Spec check C-2 / N-r2-1: the SDK moves an unsigned-by-default x-amz-* header into the query string unless it is listed as unhoistable. The acceptance
        // suite loads a fake signer (the real @aws-sdk/s3-request-presigner is installed only for lambda/getDocumentPresignedUrl, so it is not here), so the
        // option is pinned on the fake; AC-12 on pepla-dev (real signer: a PUT with the header works, a PUT without it is 403) carries the rest of C-2.
        expect.soft([...(s.unhoistableHeaders ?? [])].map((h: string) => h.toLowerCase()), `${how}: x-amz-tagging is unhoistable, so it travels as a signed header`).toEqual(['x-amz-tagging']);
        expect.soft(String(r.body.url), `${how}: no tag in the link's query string`).not.toMatch(/x-amz-tagging|proof=unused/i);
        expect.soft(r.s3.filter((c) => !String(c.op).startsWith('presign')).length, `${how}: no other S3 call`).toBe(0);
        expect.soft(r.writes.length, `${how}: nothing written`).toBe(0);
      }
    }
  });

  test('AC-2 Create tags before it writes: a good create sets the file\'s tags to exactly proof=on-request (own key only) before Encrypt and the write; a failed tag call is a 500 with nothing written; a refused write sets proof=unused back (a failing put-back still answers 409 and logs PROOF_TAG_FAILED, no file name); every earlier refusal makes no tag call and no Encrypt', async ({}, testInfo) => {
    once(testInfo);
    const objects = upload(7);
    for (const type of TYPES) {
      const r = call({ route: 'myCreate', body: createBody(type, 7) }, { rows: me(), objects });
      expect(r.status, `${type}: 201 (${asJson(r)})`).toBe(201);
      expect.soft(s3Writes(r), `${type}: exactly one tag call, on the caller's own key, tags exactly proof=on-request, and no copy`).toEqual([`tag ${requestKey} proof=on-request`]);
      expect.soft(tagOf(r, 7), `${type}: the file ends tagged on-request`).toBe('on-request');
      const o = order(r as any);
      const tag = o.indexOf('PutObjectTagging');
      const write = o.indexOf('TransactWriteItems');
      expect.soft(tag, `${type}: the proof is read first (${o.join(' > ')})`).toBeGreaterThan(o.indexOf('GetObject'));
      expect.soft(write, `${type}: the tag is set before the request is written (${o.join(' > ')})`).toBeGreaterThan(tag);
      if (SECURE_TYPES.includes(type)) expect.soft(tag, `${type}: and before the value is encrypted`).toBeLessThan(o.indexOf('Encrypt'));
      expect.soft(reqsOf(r).length, `${type}: one request written`).toBe(1);
    }
    // The tag call fails: 500, nothing written, nothing encrypted after it.
    for (const type of ['bank_account', 'legal_name'] as Type[]) {
      const r = call({ route: 'myCreate', body: createBody(type, 7) }, { rows: me(), objects, fail: { service: 's3', ops: ['PutObjectTagging'], message: 'tag refused: SECRET-TAG-WORDS', name: 'AccessDenied' } });
      expect.soft([r.status, r.body], `${type}: the tag call fails: 500, today's words (${asJson(r)})`).toEqual([500, FAILED]);
      expect.soft(r.writes.length, `${type}: nothing written`).toBe(0);
      expect.soft(r.kms.filter((c) => c.op === 'Encrypt').length, `${type}: nothing encrypted`).toBe(0);
      expect.soft(r.raw.includes('SECRET-TAG-WORDS'), `${type}: the answer carries no S3 words`).toBe(false);
    }
    // The write is refused (a request of that type waits): the tag goes back to unused.
    const waiting = person({ ...ME, markers: { bank_account: reqId(1) } }, [request(ME, { n: 1, type: 'bank_account', proof: proofId(50) })]);
    const refused = call({ route: 'myCreate', body: createBody('bank_account', 7) }, { rows: waiting, objects });
    expect.soft([refused.status, refused.body], `a refused write: 409 REQUEST_OPEN (${asJson(refused)})`).toEqual([409, { error: 'REQUEST_OPEN' }]);
    expect.soft(s3Writes(refused), 'a refused write: on-request, then unused again, on the same key').toEqual([`tag ${requestKey} proof=on-request`, `tag ${requestKey} proof=unused`]);
    expect.soft(tagOf(refused, 7), 'a refused write: the file ends unused').toBe('unused');
    expect.soft(reqsOf(refused).length, 'a refused write: still one request').toBe(1);
    // The put-back fails too: still 409, and one PROOF_TAG_FAILED line with no file name.
    const lost = call({ route: 'myCreate', body: createBody('bank_account', 7) }, { rows: waiting, objects, fail: { service: 's3', ops: ['PutObjectTagging'], nth: 2, message: 'tag back refused', name: 'InternalError' } });
    expect.soft([lost.status, lost.body], `the put-back fails: still 409 REQUEST_OPEN (${asJson(lost)})`).toEqual([409, { error: 'REQUEST_OPEN' }]);
    const failed = logsOf(lost, 'PROOF_TAG_FAILED');
    expect.soft(failed.length, 'the put-back fails: one PROOF_TAG_FAILED line').toBe(1);
    expect.soft(JSON.stringify(failed) + lost.all, 'the put-back fails: no file name in any log line').not.toContain(FILE);
    // Every refusal before the tag: no tag call, no Encrypt, nothing written (S-1).
    const none = (what: string, r: Run) => untouched(r, what);
    none('RECORD_CLOSED', call({ route: 'myCreate', body: createBody('bank_account', 7) }, { rows: person({ ...ME, status: 'LEFT' }), objects }));
    none('SAME_AS_NOW', call({ route: 'myCreate', body: { ...goodBody('legal_name', 7), value: { first_name: 'Thandiwe', last_name: 'Mokoena' } } }, { rows: me(), objects }));
    none('a bad bank value', call({ route: 'myCreate', body: { ...createBody('bank_account', 7), value: { bank: '', account_number: '12', type: 'Gold' } } }, { rows: me(), objects }));
    none('PROOF_MISSING (no such file)', call({ route: 'myCreate', body: createBody('bank_account', 7) }, { rows: me(), objects: {} }));
    none('PROOF_MISSING (a bad proof id)', call({ route: 'myCreate', body: { ...createBody('bank_account', 7), proof_id: 'prf_nope' } }, { rows: me(), objects }));
    none('NOT_ALLOWED (a bad file name)', call({ route: 'myCreate', body: createBody('bank_account', 7, 'a\u202Eb.pdf') }, { rows: me(), objects }));
    none('NOT_ALLOWED (a body that names a person)', call({ route: 'myCreate', body: { ...createBody('bank_account', 7), person_id: OTHER.id } }, { rows: me(), objects }));
    none('Not found (no record of this sign-in)', call({ route: 'myCreate', body: createBody('bank_account', 7) }, { rows: [], objects }));
    none('a person who is not an employee', call({ route: 'myCreate', body: createBody('bank_account', 7), who: 'hrA' }, { rows: me(), objects }));
  });

  test('AC-3 Cancel and decline close the file: after the write lands the request\'s file has a new current version on the same key, tagged exactly proof=closed, with the same ContentType (one CopyObject onto itself); a failed read or copy still answers 200 and logs PROOF_TAG_FAILED; approve makes no S3 and no KMS call; a refused cancel or decide makes no S3 call', async ({}, testInfo) => {
    once(testInfo);
    const waiting = (p: Person = ME) => person({ ...p, markers: { bank_account: reqId(1) } }, [request(p, { n: 1, type: 'bank_account', proof: proofId(7), file: FILE })]);
    const cancel = (w: Parameters<typeof call>[1] = {}, who: Who = 'me') => call({ route: 'myCancel', who }, { rows: waiting(), objects: upload(7, ME, 'on-request'), ...w });
    const decline = (w: Parameters<typeof call>[1] = {}, body: unknown = { decision: 'decline', reason: 'The letter is unreadable.' }, who: Who = 'hrA') => call({ route: 'decide', who, body }, { rows: waiting(), objects: upload(7, ME, 'on-request'), ...w });
    const closes = (r: Run, how: string, type = 'image/png') => {
      expect.soft(r.status, `${how}: 200 (${asJson(r)})`).toBe(200);
      expect.soft(r.heads.map((c) => [c.key, (c as any).range]), `${how}: one one-byte read of the file's own key`).toEqual([[requestKey, 'bytes=0-0']]);
      expect.soft(r.copies.length, `${how}: one copy`).toBe(1);
      const c = r.copies[0] as any;
      expect.soft([c?.key, c?.bucket, c?.copySource], `${how}: the file onto itself`).toEqual([requestKey, BUCKET, `${BUCKET}/${requestKey}`]);
      expect.soft([c?.metadataDirective, c?.taggingDirective, c?.tagging, c?.contentType], `${how}: REPLACE both ways, tag exactly proof=closed, the type read from the file`).toEqual(['REPLACE', 'REPLACE', 'proof=closed', type]);
      expect.soft(r.objects[requestKey], `${how}: a new current version, tagged closed, type kept`).toMatchObject({ version: 2, tags: { proof: 'closed' }, contentType: type });
      expect.soft([...new Set(r.s3.map((x) => x.key))], `${how}: no other key read or written`).toEqual([requestKey]);
      const o = order(r as any);
      expect.soft(o.indexOf('CopyObject'), `${how}: the copy comes after the request is written (${o.join(' > ')})`).toBeGreaterThan(o.lastIndexOf('TransactWriteItems'));
      expect.soft(s3Writes(r), `${how}: nothing else tagged`).toEqual([`copy ${requestKey} proof=closed`]);
    };
    const pdf = { [requestKey]: { size: 4096, contentType: 'application/pdf', tags: { proof: 'on-request' }, version: 1 } };
    const done = cancel();
    closes(done, 'cancel');
    expect.soft(reqsOf(done)[0]?.request_status, 'cancel: the request is cancelled').toBe('CANCELLED');
    closes(decline(), 'decline');
    closes(cancel({ objects: pdf }), 'cancel of a PDF', 'application/pdf');
    closes(decline({ objects: pdf }), 'decline of a PDF', 'application/pdf');
    // A person of company B: the file is in B's folder.
    // Approve: no S3 call, no KMS call, the file keeps its tag.
    for (const type of ['bank_account', 'id_number', 'tax_number', 'legal_name', 'date_of_birth'] as Type[]) {
      const r = call({ route: 'decide', body: { decision: 'approve', version: 4 } }, { rows: person({ ...ME, markers: { [type]: reqId(1) } }, [request(ME, { n: 1, type, proof: proofId(7), file: FILE })]), objects: upload(7, ME, 'on-request') });
      expect.soft(r.status, `approve ${type}: 200 (${asJson(r)})`).toBe(200);
      expect.soft([r.s3.length, r.kms.length], `approve ${type}: no S3 call and no KMS call`).toEqual([0, 0]);
      expect.soft(r.objects[requestKey], `approve ${type}: the file is left as it was`).toEqual({ ...PNG, tags: { proof: 'on-request' }, version: 1 });
    }
    // The read or the copy fails: the decision stands, 200, today's body, PROOF_TAG_FAILED, no file name.
    for (const op of ['GetObject', 'CopyObject']) {
      for (const [how, run] of [['cancel', (w: any) => cancel(w)], ['decline', (w: any) => decline(w)]] as const) {
        const r = run({ fail: { service: 's3', ops: [op], message: 'S3 down', name: 'InternalError' } });
        const base = run({});
        expect.soft([r.status, r.body], `${how} with ${op} failing: 200 and the body as when it works (${asJson(r)})`).toEqual([base.status, base.body]);
        expect.soft(reqsOf(r)[0]?.request_status, `${how} with ${op} failing: the decision stands`).toBe(how === 'cancel' ? 'CANCELLED' : 'DECLINED');
        const lines = logsOf(r, 'PROOF_TAG_FAILED');
        expect.soft(lines.length, `${how} with ${op} failing: one PROOF_TAG_FAILED line`).toBe(1);
        expect.soft(JSON.stringify(lines) + r.all, `${how} with ${op} failing: no file name`).not.toContain(FILE);
        expect.soft(r.objects[requestKey], `${how} with ${op} failing: the file is left as it was`).toMatchObject({ version: 1, tags: { proof: 'on-request' } });
      }
    }
    // Refused: no S3 call.
    const refusedRuns: [string, Run][] = [
      ['cancel of a request already cancelled', call({ route: 'myCancel' }, { rows: person(ME, [request(ME, { n: 1, status: 'CANCELLED', proof: proofId(7) })]), objects: upload(7, ME, 'closed') })],
      ['cancel of an approved request', call({ route: 'myCancel' }, { rows: person(ME, [request(ME, { n: 1, status: 'APPROVED', proof: proofId(7) })]), objects: upload(7) })],
      ['cancel of a request that is not there', call({ route: 'myCancel', path: { request_id: reqId(9) } }, { rows: waiting(), objects: upload(7, ME, 'on-request') })],
      ['cancel by a person of another company', call({ route: 'myCancel', who: 'meB' }, { rows: waiting(), objects: upload(7, ME, 'on-request') })],
      ['cancel on a closed record', call({ route: 'myCancel' }, { rows: person({ ...ME, status: 'LEFT', markers: { bank_account: reqId(1) } }, [request(ME, { n: 1, proof: proofId(7) })]), objects: upload(7, ME, 'on-request') })],
      ['decline of a request already declined (NOT_WAITING)', call({ route: 'decide', body: { decision: 'decline', reason: 'r' } }, { rows: person(ME, [request(ME, { n: 1, status: 'DECLINED', proof: proofId(7) })]), objects: upload(7, ME, 'closed') })],
      ['decline without a reason', call({ route: 'decide', body: { decision: 'decline' } }, { rows: waiting(), objects: upload(7, ME, 'on-request') })],
      ['approve on a changed record (CHANGED)', call({ route: 'decide', body: { decision: 'approve', version: 3 } }, { rows: waiting(), objects: upload(7, ME, 'on-request') })],
      ['decline when the write is turned down (CHANGED)', call({ route: 'decide', body: { decision: 'decline', reason: 'r' } }, { rows: waiting(), objects: upload(7, ME, 'on-request'), failTransactItem: { index: 0 } })],
      ['decide on your own request (OWN_REQUEST), by id', call({ route: 'decide', who: 'hrIsMe', body: { decision: 'decline', reason: 'Mine.' } }, { rows: waiting(), objects: upload(7, ME, 'on-request') })],
      ['decide on your own request (OWN_REQUEST), by email', call({ route: 'decide', who: 'hrMailMe', body: { decision: 'decline', reason: 'Mine.' } }, { rows: waiting(), objects: upload(7, ME, 'on-request') })],
      ['decide on another company\'s request (404)', call({ route: 'decide', who: 'hrB', body: { decision: 'decline', reason: 'r' } }, { rows: waiting(), objects: upload(7, ME, 'on-request') })],
      ['decide by someone who is not HR', call({ route: 'decide', who: 'me', body: { decision: 'decline', reason: 'r' } }, { rows: waiting(), objects: upload(7, ME, 'on-request') })],
    ];
    for (const [how, r] of refusedRuns) {
      expect.soft(r.status, `${how}: refused (${asJson(r)})`).toBeGreaterThanOrEqual(400);
      expect.soft(r.s3.length, `${how}: no S3 call`).toBe(0);
    }
  });

  test('AC-4 The bucket rules: infra holds ONE lifecycle configuration for aws_s3_bucket.document_uploads with exactly four rules, each filtered to the prefix person-requests/ (with the slash): unused 1 day, closed 30 days, any 1825 days, old copies 30 days; no empty filter, no rule-level prefix, no other prefix, none anywhere else for that bucket', async ({}, testInfo) => {
    once(testInfo);
    const configs = bucketConfigs();
    expect(configs.map((c) => `${c.stack}/${c.label}`), 'exactly one lifecycle configuration for the documents bucket, in infra/ (talent-flow-infra/ declares none for it)').toEqual(['infra/document_uploads']);
    const rules = configs[0]!.rules.filter((r) => !isNh458Rule(r)); // child lock nh-458.1: the help desk's two rules, by name and prefix; nh-458.spec.ts AC-12
    expect(rules.length, 'exactly four rules').toBe(4);
    for (const x of rules) {
      expect.soft(x.status, `${x.id}: Enabled`).toBe('Enabled');
      expect.soft(x.emptyFilter, `${x.id}: no empty filter {} (it would take in the whole bucket)`).toBe(false);
      // N-r2-2: "top-level prefix" is the old rule-level `prefix = ...` OUTSIDE filter {}; `filter { prefix }` and `filter { and { prefix } }` are the right shapes.
      expect.soft(x.ruleLevelPrefix, `${x.id}: no rule-level prefix outside filter {}`).toBeUndefined();
      expect.soft(x.prefix, `${x.id}: the filter's prefix is exactly person-requests/`).toBe('person-requests/');
      expect.soft(x.transitions, `${x.id}: no storage-class change`).toBe(0);
      expect.soft(x.other, `${x.id}: nothing else`).toEqual([]);
    }
    const byTag = (t: string) => rules.filter((x) => x.tags.length === 1 && x.tags[0] === t);
    const noTag = rules.filter((x) => x.tags.length === 0);
    expect.soft(byTag('proof=unused').map((x) => [x.expirationDays, x.noncurrentDays]), 'one rule for proof=unused: expire after 1 day').toEqual([[1, undefined]]);
    expect.soft(byTag('proof=closed').map((x) => [x.expirationDays, x.noncurrentDays]), 'one rule for proof=closed: expire after 30 days').toEqual([[30, undefined]]);
    expect.soft(rules.filter((x) => x.tags.length > 1).length, 'no rule with two tags').toBe(0);
    expect.soft(noTag.length, 'two rules that need no tag').toBe(2);
    expect.soft(noTag.filter((x) => x.expirationDays === 1825 && x.noncurrentDays === undefined).length, 'one rule for any file: expire after 1825 days (5 years)').toBe(1);
    expect.soft(noTag.filter((x) => x.noncurrentDays === 30 && x.expirationDays === undefined).length, 'one rule for old copies: noncurrent versions removed after 30 days').toBe(1);
    expect.soft(rules.map((x) => x.expirationDays).filter((d) => d !== undefined).sort((p, q) => p! - q!), 'the only expiry days anywhere are 1, 30 and 1825').toEqual([1, 30, 1825]);
    // Nowhere else: no other lifecycle resource of either stack points at the documents bucket.
    const others = allLifecycleResources().filter((x) => !(x.stack === 'infra' && x.label === 'document_uploads')).filter((x) => /document_uploads|document-uploads|document-ocr-verification/.test(x.bucket));
    expect.soft(others, 'no second lifecycle configuration for the documents bucket').toEqual([]);
    // It is on the right bucket resource.
    const res = resourcesOf('infra', 'aws_s3_bucket_lifecycle_configuration').find((b) => b.labels[1] === 'document_uploads')!;
    expect.soft(attributes(res.body).get('bucket'), 'the configuration is on aws_s3_bucket.document_uploads').toBe('aws_s3_bucket.document_uploads.id');
  });

  test('AC-5 One proof, one request: a create naming a proof already held by any request of the person (waiting, approved, declined, cancelled) is refused (waiting and same type: 409 REQUEST_OPEN, otherwise 400 PROOF_MISSING) before anything is tagged, encrypted or written; a proof only a failed create used is accepted; every page is read; another company\'s item and another person\'s proof are ignored', async ({}, testInfo) => {
    once(testInfo);
    const objects = upload(7, ME, 'on-request');
    const rowsWith = (...reqs: Row[]) => person({ ...ME, markers: reqs.some((x) => plain(x).request_status === 'OPEN') ? { bank_account: reqId(1) } : {} }, reqs);
    for (const status of ['OPEN', 'APPROVED', 'DECLINED', 'CANCELLED'] as const) {
      for (const type of ['bank_account', 'id_number'] as Type[]) {
        const same = type === 'bank_account';
        const r = call({ route: 'myCreate', body: createBody('bank_account', 7) }, { rows: rowsWith(request(ME, { n: 1, type, status, proof: proofId(7) })), objects });
        const want: [number, unknown] = status === 'OPEN' && same ? [409, { error: 'REQUEST_OPEN' }] : [400, { error: 'PROOF_MISSING' }];
        expect.soft([r.status, r.body], `a ${status} ${type} request holds the proof: ${want[0]} ${JSON.stringify(want[1])} (${asJson(r)})`).toEqual(want);
        untouched(r, `a ${status} ${type} request holds the proof`);
        expect.soft(reqsOf(r).length, `a ${status} ${type} request holds the proof: still one request`).toBe(1);
      }
    }
    // A proof that only a failed create used (the file is tagged on-request, there is no request item) is accepted.
    const afterFailure = call({ route: 'myCreate', body: createBody('bank_account', 7) }, { rows: me(), objects });
    expect.soft([afterFailure.status, s3Writes(afterFailure)], 'a proof with no request on it is accepted').toEqual([201, [`tag ${requestKey} proof=on-request`]]);
    // Every page is read: the match is on the third page.
    const many = me(request(ME, { n: 1, type: 'id_number', proof: proofId(11) }), request(ME, { n: 2, type: 'tax_number', proof: proofId(12) }), request(ME, { n: 3, type: 'legal_name', status: 'DECLINED', proof: proofId(7) }));
    const paged = call({ route: 'myCreate', body: createBody('bank_account', 7) }, { rows: many, objects, pageRows: 1 });
    expect.soft([paged.status, paged.body], `a match on a later page is found (${asJson(paged)})`).toEqual([400, { error: 'PROOF_MISSING' }]);
    untouched(paged, 'a match on a later page');
    expect.soft(paged.queries.filter((q) => !q.input?.IndexName && q.input?.Limit !== undefined).length, 'the look-up sets no Limit').toBe(0);
    // Another company's item in the partition and another person's proof are ignored; the look-up stays in the person's own partition.
    const foreign = call({ route: 'myCreate', body: createBody('bank_account', 7) }, { rows: me(request(ME, { n: 1, type: 'bank_account', status: 'DECLINED', proof: proofId(7), extra: { tenant_id: B } })), objects });
    expect.soft(foreign.status, `an item of another company in the partition is ignored (${asJson(foreign)})`).toBe(201);
    const others = call({ route: 'myCreate', body: createBody('bank_account', 7) }, { rows: [...me(), ...person({ ...OTHER, sub: SUB.other }, [request(OTHER, { n: 5, type: 'bank_account', status: 'DECLINED', proof: proofId(7) })])], objects });
    expect.soft(others.status, `another person's request with that proof id is ignored (${asJson(others)})`).toBe(201);
    const strings = [...new Set(others.dynamo.flatMap((c) => JSON.stringify(c.input).match(/TENANT#[^"]+/g) ?? []))];
    expect.soft(strings.filter((s) => !s.startsWith(`TENANT#${A}#PERSON#${ME.id}`)), 'every key the create used is the caller\'s own partition').toEqual([]);
    // A different proof is still fine after a refusal (no leftover state).
    const second = call({ route: 'myCreate', body: createBody('bank_account', 8) }, { rows: rowsWith(request(ME, { n: 1, type: 'bank_account', status: 'DECLINED', proof: proofId(7) })), objects: { ...objects, ...upload(8) } });
    expect.soft(second.status, `a new proof after a declined request is accepted (${asJson(second)})`).toBe(201);
  });

  test('AC-6 File names: proof-link and create refuse a name holding U+0000 to U+001F, U+007F or any format character (U+202E, U+200B, U+FEFF ...) and a name over 200 characters, signing, tagging, encrypting and writing nothing; ordinary punctuation, accents and spaces are stored exactly', async ({}, testInfo) => {
    once(testInfo);
    const objects = upload(7);
    const link = (fileName: unknown) => call({ route: 'proofLink', body: { request_type: 'bank_account', fileName, contentType: 'application/pdf', fileSize: 120_000 } }, { rows: me() });
    for (const [what, name] of [...FILE_BAD, ['201 characters', 'x'.repeat(201)] as [string, string]]) {
      const l = link(name);
      expect.soft(l.status, `proof-link, ${what}: 400 (${asJson(l)})`).toBe(400);
      if (what !== '201 characters') expect.soft(l.body, `proof-link, ${what}: NOT_ALLOWED naming fileName`).toEqual({ error: 'NOT_ALLOWED', fields: ['fileName'] });
      expect.soft([l.presigned.length, l.s3.length, l.writes.length], `proof-link, ${what}: nothing signed, no S3 call, nothing written`).toEqual([0, 0, 0]);
      const c = call({ route: 'myCreate', body: createBody('bank_account', 7, name) }, { rows: me(), objects });
      expect.soft(c.status, `create, ${what}: 400 (${asJson(c)})`).toBe(400);
      expect.soft(c.body, `create, ${what}: NOT_ALLOWED naming file_name`).toEqual({ error: 'NOT_ALLOWED', fields: ['file_name'] });
      untouched(c, `create, ${what}`);
    }
    for (const name of FILE_OK) {
      const l = link(name);
      expect.soft([l.status, l.presigned.length], `proof-link takes "${name.slice(0, 40)}" (${asJson(l)})`).toEqual([200, 1]);
      const c = call({ route: 'myCreate', body: createBody('bank_account', 7, name) }, { rows: me(), objects });
      expect.soft(c.status, `create takes "${name.slice(0, 40)}" (${asJson(c)})`).toBe(201);
      expect.soft(reqsOf(c)[0]?.proof_file_name, `create stores "${name.slice(0, 40)}" exactly (no cut, no change)`).toBe(name);
    }
    // A file name that is not text keeps today's behaviour: the request is made with no name.
    const odd = call({ route: 'myCreate', body: { ...goodBody('bank_account', 7), file_name: 123 } }, { rows: me(), objects });
    expect.soft([odd.status, reqsOf(odd)[0]?.proof_file_name], 'a file_name that is not text: 201, no name stored').toEqual([201, undefined]);
    const none = call({ route: 'myCreate', body: createBody('bank_account', 7, null) }, { rows: me(), objects });
    expect.soft([none.status, reqsOf(none)[0]?.proof_file_name], 'no file_name: 201, no name stored').toEqual([201, undefined]);
  });

  test('AC-7 Encrypt with the person\'s context: the one Encrypt of a bank, ID or tax create carries EncryptionContext exactly { tenant_id: the caller\'s company, person_id: the caller\'s person } besides KeyId and the plain text; a body naming a person or company is still refused first', async ({}, testInfo) => {
    once(testInfo);
    const plainOf: Record<string, string> = { bank_account: JSON.stringify(NEW_BANK), id_number: NEW.id_number.plain, tax_number: NEW.tax_number.plain };
    for (const [who, p] of [['me', ME], ['meB', { ...ME, tenant: B }]] as [Who, Person][]) {
      for (const type of SECURE_TYPES) {
        const r = call({ route: 'myCreate', who, body: createBody(type, 7) }, { rows: person(p), objects: upload(7, p) });
        const how = `${type} for ${who}`;
        expect(r.status, `${how}: 201 (${asJson(r)})`).toBe(201);
        const enc = r.kms.filter((c) => c.op === 'Encrypt');
        expect.soft(enc.length, `${how}: one Encrypt`).toBe(1);
        expect.soft([enc[0]?.keyId, enc[0]?.plain], `${how}: KeyId and the plain text as before`).toEqual([KEY_ARN, plainOf[type]]);
        expect.soft(enc[0]?.context, `${how}: EncryptionContext exactly the caller's company and person (no request id, no other key)`).toEqual(ctxOf(p));
        expect.soft(reqsOf(r)[0]?.new_value?.ct, `${how}: the stored ciphertext is the one made with that context`).toBe(ctFor(plainOf[type]!, p));
      }
    }
    for (const type of ['legal_name', 'date_of_birth'] as Type[]) {
      const r = call({ route: 'myCreate', body: createBody(type, 7) }, { rows: me(), objects: upload(7) });
      expect.soft([r.status, r.kms.length], `${type}: nothing is encrypted`).toEqual([201, 0]);
    }
    for (const field of ['person_id', 'employee_id', 'tenant_id', 'tenantId', 'user_sub']) {
      const r = call({ route: 'myCreate', body: { ...createBody('bank_account', 7), [field]: OTHER.id } }, { rows: me(), objects: upload(7) });
      expect.soft([r.status, r.body], `a body naming ${field}: 400 NOT_ALLOWED first`).toEqual([400, { error: 'NOT_ALLOWED', fields: [field] }]);
      expect.soft([r.s3.length, r.kms.length, r.dynamo.length, r.writes.length], `a body naming ${field}: no S3, KMS or table call`).toEqual([0, 0, 0, 0]);
    }
  });

  test('AC-8 Open with the context, fall back once: revealRequestValue, revealPersonField and revealMyField open a value made for the person with one Decrypt carrying their context; the same ciphertext on another person or company does not open (500, no value anywhere); a value made with no context opens with two Decrypts and one VALUE_OPENED_WITHOUT_CONTEXT line; another KMS error makes one Decrypt and a 500; salary opens with one context-free Decrypt', async ({}, testInfo) => {
    once(testInfo);
    const PLAIN: Record<string, string> = { bank_account: BANK, id_number: '9407145012088', tax_number: '1234567890' };
    const last4: Record<string, string> = { bank_account: '4417', id_number: '2088', tax_number: '7890' };
    const BANK_OBJ = JSON.parse(BANK) as Record<string, string>;
    const shown = (field: string) => (field === 'bank_account' ? { field, bank: BANK_OBJ['bank'], branch: BANK_OBJ['branch'], type: BANK_OBJ['type'], account_number: BANK_OBJ['account_number'] } : { field, value: PLAIN[field] });
    /** The ciphertext's text, made for the person (bound), for nobody (null) or for a given context. */
    type Made = { person: Person; ctx: Record<string, string> | null };
    const ctOf = (field: string, m: Made) => ctWith(PLAIN[field]!, m.ctx);
    const secureWith = (p: Person, field: string, ct: string): Row => { const s = secureOf(p); s[field] = av({ ct, last4: last4[field] }); return s; };
    const routes: { name: string; field: string; ask: (p: Person) => Parameters<typeof call>[0]; rows: (p: Person, ct: string, field: string) => Row[]; who: (p: Person) => Who }[] = [];
    for (const field of ['bank_account', 'id_number', 'tax_number']) {
      routes.push({
        name: `revealRequestValue ${field}`, field, who: (p) => (p.tenant === B ? 'hrB' : 'hrA'),
        ask: (p) => ({ route: 'reveal', who: p.tenant === B ? 'hrB' : 'hrA', path: { id: p.id, request_id: reqId(1) }, body: {} }),
        rows: (p, ct) => person(p, [request(p, { n: 1, type: field as Type, value: { ct, last4: last4[field] } })]),
      });
      routes.push({
        name: `revealPersonField ${field}`, field, who: (p) => (p.tenant === B ? 'hrB' : 'hrA'),
        ask: (p) => ({ route: 'revealPerson', who: p.tenant === B ? 'hrB' : 'hrA', path: { id: p.id }, body: { field } }),
        rows: (p, ct) => [...person(p).filter((x) => x['sk']?.S !== 'SECURE'), secureWith(p, field, ct)],
      });
      routes.push({
        name: `revealMyField ${field}`, field, who: (p) => (p.tenant === B ? 'meB' : 'me'),
        ask: (p) => ({ route: 'revealMe', who: p.tenant === B ? 'meB' : 'me', body: { field } }),
        rows: (p, ct) => [...person(p).filter((x) => x['sk']?.S !== 'SECURE'), secureWith(p, field, ct)],
      });
    }
    const MEB: Person = { ...ME, tenant: B };
    for (const rt of routes) {
      const decrypts = (r: Run) => r.kms.filter((c) => c.op === 'Decrypt');
      const noPlain = (r: Run, how: string) => expect.soft(r.raw + r.all, `${rt.name}, ${how}: no value, digits or ciphertext in the answer or any log`).not.toMatch(/62001234417|9407145012088|1234567890|FNB|kms:/);
      // (a) a value made for this person opens for them: one Decrypt with their context.
      const a = call(rt.ask(ME), { rows: rt.rows(ME, ctOf(rt.field, { person: ME, ctx: ctxOf(ME) }), rt.field) });
      expect.soft([a.status, a.body], `${rt.name} (a): opens, the body as today (${asJson(a)})`).toEqual([200, shown(rt.field)]);
      expect.soft(decrypts(a).map((c) => [c.keyId, c.context]), `${rt.name} (a): one Decrypt with the person's context`).toEqual([[KEY_ARN, ctxOf(ME)]]);
      expect.soft(logsOf(a, 'VALUE_OPENED_WITHOUT_CONTEXT').length, `${rt.name} (a): no without-context line`).toBe(0);
      // (b) the same ciphertext on another person of the company, and on a person of company B: not opened.
      const base = call(rt.ask(ME), { rows: rt.rows(ME, ctOf(rt.field, { person: ME, ctx: ctxOf(ME) }), rt.field), kmsFail: true });
      for (const [how, p, made] of [['another person of the company', OTHER, ctxOf(ME)], ['a person of company B', MEB, ctxOf(ME)], ['company B\'s own context, read as company A', ME, ctxOf(MEB)]] as [string, Person, Record<string, string>][]) {
        const b = call(rt.ask(p), { rows: rt.rows(p, ctWith(PLAIN[rt.field]!, made), rt.field) });
        expect.soft([b.status, b.body], `${rt.name} (b) ${how}: 500, today's words (${asJson(b)})`).toEqual([500, FAILED]);
        noPlain(b, `(b) ${how}`);
        expect.soft([b.writes.length, b.events.length], `${rt.name} (b) ${how}: the Show record and audit entry behave as for any failed decrypt`).toEqual([base.writes.length, base.events.length]);
        expect.soft(decrypts(b).map((c) => c.context).slice(0, 1), `${rt.name} (b) ${how}: first tried with the caller's own context`).toEqual([ctxOf(p)]);
      }
      // (c) a value made with no context opens: two Decrypts (context, then none) and one line with no value.
      const c = call(rt.ask(ME), { rows: rt.rows(ME, ctWith(PLAIN[rt.field]!, null), rt.field) });
      expect.soft([c.status, c.body], `${rt.name} (c): a value with no context opens (${asJson(c)})`).toEqual([200, shown(rt.field)]);
      expect.soft(decrypts(c).map((x) => x.context), `${rt.name} (c): two Decrypts, the person's context and then none`).toEqual([ctxOf(ME), undefined]);
      const lines = logsOf(c, 'VALUE_OPENED_WITHOUT_CONTEXT');
      expect.soft(lines.length, `${rt.name} (c): one VALUE_OPENED_WITHOUT_CONTEXT line`).toBe(1);
      expect.soft([lines[0]?.['tenant_id'], lines[0]?.['person_id'], lines[0]?.['field']], `${rt.name} (c): company, person and field`).toEqual([A, ME.id, rt.field]);
      expect.soft(JSON.stringify(lines), `${rt.name} (c): no value in the line`).not.toMatch(/62001234417|9407145012088|1234567890|FNB/);
      // (d) any other KMS error: one Decrypt, 500.
      const d = call(rt.ask(ME), { rows: rt.rows(ME, ctOf(rt.field, { person: ME, ctx: ctxOf(ME) }), rt.field), kmsFail: true });
      expect.soft([d.status, d.body, decrypts(d).length], `${rt.name} (d): another KMS error is one Decrypt and a 500`).toEqual([500, FAILED, 1]);
    }
    // (e) salary: one Decrypt per amount, with no context, no without-context line, no second try.
    const payRow = (p: Person, ctSalary: string, ctAlt?: string): Row => { const r = person(p).find((x) => x['sk']?.S?.startsWith('PAY#'))!; r['salary'] = av({ ct: ctSalary }); if (ctAlt) r['salary_alt'] = av({ ct: ctAlt }); return r; };
    const withPay = (p: Person, row: Row) => [...person(p).filter((x) => !x['sk']?.S?.startsWith('PAY#')), row];
    for (const [name, ask] of [['revealPersonField', (who: Who) => ({ route: 'revealPerson', who, path: { id: ME.id }, body: { field: 'salary' } } as const)], ['revealMyField', (who: Who) => ({ route: 'revealMe', who, body: { field: 'salary' } } as const)]] as const) {
      const who: Who = name === 'revealPersonField' ? 'hrA' : 'me';
      const one = call(ask(who), { rows: withPay(ME, payRow(ME, ctWith('3200000', null))) });
      expect.soft(one.status, `${name} salary: 200 (${asJson(one)})`).toBe(200);
      expect.soft(one.kms.filter((c) => c.op === 'Decrypt').map((c) => c.context), `${name} salary: one Decrypt, no EncryptionContext`).toEqual([undefined]);
      expect.soft(logsOf(one, 'VALUE_OPENED_WITHOUT_CONTEXT').length, `${name} salary: no without-context line`).toBe(0);
      const both = call(ask(who), { rows: withPay(ME, payRow(ME, ctWith('3200000', null), ctWith('38400000', null))) });
      expect.soft(both.kms.filter((c) => c.op === 'Decrypt').map((c) => c.context), `${name} salary with an annual line: one Decrypt each, no context`).toEqual([undefined, undefined]);
      expect.soft(logsOf(both, 'VALUE_OPENED_WITHOUT_CONTEXT').length, `${name} salary with an annual line: no without-context line`).toBe(0);
      // A salary that carries a context is not opened, and is not tried a second time.
      const bound = call(ask(who), { rows: withPay(ME, payRow(ME, ctWith('3200000', ctxOf(ME)))) });
      expect.soft([bound.status, bound.kms.filter((c) => c.op === 'Decrypt').length], `${name} salary made with a context: 500 after exactly one Decrypt (salary has no fallback)`).toEqual([500, 1]);
    }
  });

  test('AC-9 An approved value still opens: create (bank, ID, tax) then approve, then the record\'s Show (HR and the employee) opens the value through the context path with one Decrypt, using the approved ciphertext byte for byte', async ({}, testInfo) => {
    once(testInfo);
    const PLAIN: Record<string, string> = { bank_account: JSON.stringify(NEW_BANK), id_number: NEW.id_number.plain, tax_number: NEW.tax_number.plain };
    for (const type of SECURE_TYPES) {
      const made = call({ route: 'myCreate', body: createBody(type, 7) }, { rows: me(), objects: upload(7) });
      expect(made.status, `${type}: created (${asJson(made)})`).toBe(201);
      const requestId = made.body.request_id as string;
      const ct = reqsOf(made)[0]?.new_value?.ct as string;
      const approved = call({ route: 'decide', body: { decision: 'approve', version: 4 }, path: { id: ME.id, request_id: requestId } }, { rows: made.tables[TABLE] as Row[], objects: made.objects });
      expect(approved.status, `${type}: approved (${asJson(approved)})`).toBe(200);
      const secure = plain((approved.tables[TABLE] as Row[]).find((i) => i['sk']?.S === 'SECURE'));
      expect.soft(secure?.[type]?.ct, `${type}: the record holds the approved ciphertext byte for byte`).toBe(ct);
      for (const [name, ask, who] of [['HR', { route: 'revealPerson', who: 'hrA', path: { id: ME.id }, body: { field: type } }, 'hrA'], ['the employee', { route: 'revealMe', who: 'me', body: { field: type } }, 'me']] as const) {
        const r = call(ask as any, { rows: approved.tables[TABLE] as Row[] });
        expect.soft(r.status, `${type}, ${name}: Show opens it (${asJson(r)})`).toBe(200);
        expect.soft(r.raw.includes(type === 'bank_account' ? NEW_BANK.account_number : PLAIN[type]!), `${type}, ${name}: it is the value that was asked for`).toBe(true);
        expect.soft(r.kms.filter((c) => c.op === 'Decrypt').map((c) => c.context), `${type}, ${name}: one Decrypt, with the person's context`).toEqual([ctxOf(ME)]);
        expect.soft(logsOf(r, 'VALUE_OPENED_WITHOUT_CONTEXT').length, `${type}, ${name}: no without-context line`).toBe(0);
        void who;
      }
    }
  });

  test('AC-10 HR proof link for a gone file: when the one-byte read finds no object (NoSuchKey, 404 or 416) /proof-link answers 404 with today\'s NOT_FOUND body and no link, after the audit entry; a present file answers as today', async ({}, testInfo) => {
    once(testInfo);
    const rows = me(request(ME, { n: 1, proof: proofId(7), file: FILE }));
    const ask = { route: 'hrProof', who: 'hrA', path: { id: ME.id, request_id: reqId(1) } } as const;
    const ok = call(ask, { rows, objects: upload(7, ME, 'on-request') });
    expect.soft([ok.status, keys(ok.body), ok.body.expiresIn], `a present file: 200, { url, expiresIn: 300 } as today (${asJson(ok)})`).toEqual([200, ['expiresIn', 'url'], 300]);
    expect.soft(ok.presigned.map((c) => [c.op, c.key, c.expiresIn]), 'a present file: one 5-minute GetObject link on the file').toEqual([['presign:GetObject', requestKey, 300]]);
    expect.soft(ok.heads.map((c) => [c.key, (c as any).range]), 'a present file: looked at with a one-byte read of the same key').toEqual([[requestKey, 'bytes=0-0']]);
    expect.soft(ok.events.length, 'a present file: one audit entry').toBe(1);
    for (const [how, objects] of [['no such file (NoSuchKey)', {}], ['an empty file (416)', { [requestKey]: { size: 0, contentType: 'image/png' } }]] as const) {
      const r = call(ask, { rows, objects });
      expect.soft([r.status, r.body], `${how}: 404, today's NOT_FOUND body (${asJson(r)})`).toEqual([404, { error: 'Not found' }]);
      expect.soft(r.raw, `${how}: no link, no key`).not.toMatch(/https?:|amazonaws|person-requests/);
      expect.soft(r.presigned.length, `${how}: nothing signed`).toBe(0);
      expect.soft(r.events.map((e) => e.detailType), `${how}: the audit entry went first and is still there`).toEqual(['person.proof_opened']);
      const o = order(r as any);
      expect.soft(o.indexOf('PutEvents'), `${how}: the entry comes before the read (${o.join(' > ')})`).toBeLessThan(o.indexOf('GetObject'));
    }
    // Each signal alone gives 404 (a builder may not rely on the others), and any other S3 failure is still a 500 with no link.
    for (const [how, f, want] of [
      ['S3 says NoSuchKey (status 500)', { name: 'NoSuchKey' }, 404], ['S3 answers 404 under another name', { name: 'Odd', status: 404 }, 404],
      ['S3 answers 416 under another name', { name: 'Odd', status: 416 }, 404], ['S3 fails with a server error', { name: 'InternalError' }, 500],
    ] as const) {
      const r = call(ask, { rows, objects: upload(7, ME, 'on-request'), fail: { service: 's3', ops: ['GetObject'], message: 'S3 said no', ...f } });
      expect.soft([r.status, r.body], `${how}: ${want} (${asJson(r)})`).toEqual([want, want === 404 ? { error: 'Not found' } : { error: 'Something went wrong' }]);
      expect.soft(r.presigned.length, `${how}: nothing signed`).toBe(0);
      expect.soft(r.raw, `${how}: no link, no key`).not.toMatch(/https?:|amazonaws|person-requests/);
    }
    // Still refused for those who may not open it, with no S3 call; a request with no proof id is still 404.
    const notHr = call({ ...ask, who: 'me' }, { rows, objects: upload(7) });
    expect.soft([notHr.status, notHr.s3.length], 'an employee: 403, no S3 call').toEqual([403, 0]);
    const otherCompany = call({ ...ask, who: 'hrB' }, { rows, objects: upload(7) });
    expect.soft([otherCompany.status, otherCompany.s3.length], 'HR of company B: 404, no S3 call').toEqual([404, 0]);
  });

  test('AC-11 Grants, exactly the new ones: myRequestProofLink gains s3:PutObjectTagging; myRequests gains s3:PutObjectTagging, s3:PutObject and kms:GenerateDataKey through S3; personRequestDecide gains s3:GetObject, s3:PutObject, s3:PutObjectTagging and kms:Decrypt and kms:GenerateDataKey through S3 (and its UPLOAD_BUCKET setting); all on person-requests/* or the key through S3; nothing else, no delete, no direct key line; declared in allow/nh-435.json', async ({}, testInfo) => {
    once(testInfo);
    for (const [label, want] of Object.entries(S3_EXPECTED)) {
      expect.soft(s3Lines(label), `${label}: the lines that touch S3 or the key through S3, exactly (today's and the new ones)`).toEqual([...want].sort());
      expect.soft(keyOtherLines(label), `${label}: the lines that reach the key any other way are what NH-373 gave it (nothing direct is added)`).toEqual([...(KEY_OTHER_EXPECTED[label] ?? [])].sort());
    }
    // No role gets a delete, a tag read, a wildcard, or a write to person-requests/ beyond the three above.
    const all = policyLines();
    const writers = Object.entries(all).filter(([, v]) => (v.pairs ?? []).some((l) => /^Allow s3:(PutObject|PutObjectTagging|DeleteObject|DeleteObjectVersion|GetObjectTagging|\*)\b/.test(l) && /person-requests/.test(l))).map(([k]) => k.replace('infra/', '')).sort();
    expect.soft(writers, 'the only roles that write or tag under person-requests/ are the three').toEqual(['my_request_proof_link', 'my_requests', 'person_request_decide']);
    const wide = Object.entries(all).filter(([k]) => /my_request_proof_link|my_requests|person_request_decide|person_requests_read|reveal_request_value|reveal_person_field|reveal_my_field/.test(k))
      .flatMap(([k, v]) => (v.pairs ?? []).filter((l) => /^Allow (s3:(Delete\w*|GetObjectTagging|GetObjectVersion\w*|\*)|kms:\*|s3:Put\w+ (?!\$\{aws_s3_bucket\.document_uploads\.arn\}\/person-requests\/\*))/.test(l)).map((l) => `${k}: ${l}`));
    expect.soft(wide, 'no delete, no tag read, no wildcard, no write outside person-requests/*').toEqual([]);
    // personRequestsRead and the reveal roles gain nothing: still read-only on the prefix.
    expect.soft(s3Lines('person_requests_read'), 'personRequestsRead: still only GetObject on the prefix and Decrypt through S3').toEqual([`Allow kms:Decrypt ${S3_EXPECTED['my_requests']![3]!.split(' ').slice(2).join(' ')}`, `Allow s3:GetObject ${S3_EXPECTED['my_requests']![0]!.split(' ')[2]} null`].sort());
    for (const label of ['reveal_request_value', 'reveal_person_field', 'reveal_my_field']) expect.soft(s3Lines(label), `${label}: no S3 line`).toEqual([]);
    // personRequestDecide needs to know the bucket to close a file.
    const decide = resourcesOf('infra', 'aws_lambda_function').find((b) => b.labels[1] === 'person_request_decide')!;
    const env = /variables\s*=\s*\{([\s\S]*?)\}/.exec(decide.body)?.[1] ?? '';
    expect.soft([...env.matchAll(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.+)$/gm)].map((m) => `${m[1]}=${m[2]!.trim()}`).sort(), 'personRequestDecide: CORE_PEOPLE_TABLE and UPLOAD_BUCKET (the bucket it closes files in)').toEqual(['CORE_PEOPLE_TABLE=aws_dynamodb_table.core_people.name', 'UPLOAD_BUCKET=local.document_uploads_bucket']);
    // The declaration (LOCK-PINS) exists and names exactly the new IAM lines.
    const decl = JSON.parse(read('pepla-web/e2e/acceptance/allow/nh-435.json')) as { card: string; iam?: { role: string; line: string }[]; why?: string };
    expect.soft(decl.card, 'allow/nh-435.json is this card\'s').toBe('nh-435');
    const declared = (decl.iam ?? []).map((x) => `${x.role.replace('infra/aws_iam_role_policy.', '')}: ${x.line}`).sort();
    const added = [
      ...['my_request_proof_link: s3:PutObjectTagging'], ...['my_requests: s3:PutObjectTagging', 'my_requests: s3:PutObject', 'my_requests: kms:GenerateDataKey'],
      ...['person_request_decide: s3:GetObject', 'person_request_decide: s3:PutObject', 'person_request_decide: s3:PutObjectTagging', 'person_request_decide: kms:Decrypt', 'person_request_decide: kms:GenerateDataKey'],
    ];
    expect.soft(declared.map((x) => x.replace(/^(\w+): Allow ([\w:]+) .*$/, '$1: $2')).sort(), 'the declaration holds exactly the nine new lines, by role and action').toEqual([...added].sort());
    expect.soft(declared.filter((x) => /\bnull$|kms:ViaService/.test(x) === false).length, 'every declared line has its resource and condition').toBe(0);
    expect.soft(existsSync(join(REPO, 'pepla-web', 'e2e', 'acceptance', 'allow', 'nh-435.json')), 'the declaration file is in the lock').toBe(true);
  });
});

// ---------------------------------------------------------------- AC-12 On pepla-dev (judged after merge)

test('AC-12 @pepla-dev Proof files on the real API: the proof link answers x-amz-tagging, a PNG is put with the answer\'s headers (200), a tax request is created (201), HR Shows the asked value (200, the 10 digits: the real KMS round trip with the context), HR opens the proof and downloads it, the employee cancels, HR\'s link still downloads the file with its type after the cancel (the copy kept it), a second create with the same proof id is 400 PROOF_MISSING, and a PUT to a fresh link without the x-amz-tagging header is refused (403)', async ({ page, signIn, hr, employee }, testInfo) => {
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
  const link = async (t: string) => {
    const l = await send('POST', '/v1/me/requests/proof-link', t, { request_type: 'tax_number', fileName: 'nh435-dev-proof.png', contentType: 'image/png', fileSize: png.length });
    expect(l.status, `a proof link (${l.text.slice(0, 200)})`).toBe(200);
    return l.body as { url: string; proof_id: string; headers: Record<string, string> };
  };
  const e = await tokenOf(employee);
  // A run cut off between a create and its cancel leaves a waiting tax request behind: cancel any first, as nh-373 AC-12 does.
  const mine0 = await send('GET', '/v1/me/requests', e);
  expect(mine0.status, `the employee reads their requests (${mine0.text.slice(0, 200)})`).toBe(200);
  for (const left of ((mine0.body?.requests ?? []) as any[]).filter((x) => x.request_type === 'tax_number' && x.status === 'waiting')) {
    const c0 = await send('POST', `/v1/me/requests/${left.request_id}/cancel`, e, {});
    expect(c0.status, `a tax request left waiting by an earlier run is cancelled (${c0.text.slice(0, 200)})`).toBe(200);
  }
  // 1. The link names the tag header; the PNG goes up with the answer's headers.
  const first = await link(e);
  expect.soft(first.headers, 'the answer\'s headers: Content-Type and x-amz-tagging proof=unused').toEqual({ 'Content-Type': 'image/png', 'x-amz-tagging': 'proof=unused' });
  const put = await page.request.fetch(first.url, { method: 'PUT', headers: first.headers, data: png });
  expect(put.status(), `the PNG is put with the answer's headers: the tag is signed and the grant is there (${(await put.text()).slice(0, 300)})`).toBe(200);
  // 2. The create tags the file (needs s3:PutObjectTagging) and writes the request.
  const tax = `9${String(Date.now()).slice(-9)}`;
  const made = await send('POST', '/v1/me/requests', e, { request_type: 'tax_number', value: { tax_number: tax }, proof_id: first.proof_id, file_name: 'nh435-dev-proof.png' });
  expect(made.status, `the tax request is created (${made.text.slice(0, 300)})`).toBe(201);
  const requestId = made.body.request_id as string;
  const a = await tokenOf(hr);
  const listed = await send('GET', '/v1/people/requests', a);
  const line = ((listed.body?.requests ?? []) as any[]).find((x) => x.request_id === requestId);
  expect(line, 'HR lists the new request').toBeTruthy();
  const personId = line.person_id as string;
  // 3. HR Shows the asked value: the real key, with the context, and back.
  const shown = await send('POST', `/v1/people/${personId}/requests/${requestId}/reveal`, a, {});
  expect.soft([shown.status, shown.body?.value], `HR Shows the asked value: the ${tax.length} digits that were sent (the real KMS round trip with the context)`).toEqual([200, tax]);
  // 4. HR opens the proof and downloads it.
  const proof = await send('POST', `/v1/people/${personId}/requests/${requestId}/proof-link`, a);
  expect(proof.status, `HR gets the proof link (${proof.text.slice(0, 200)})`).toBe(200);
  const file = await page.request.fetch(proof.body.url, { maxRetries: 3 });
  expect.soft([file.status(), (await file.body()).length], 'HR downloads the proof').toEqual([200, png.length]);
  // 5. The employee cancels.
  const cancelled = await send('POST', `/v1/me/requests/${requestId}/cancel`, e, {});
  expect.soft([cancelled.status, (cancelled.body?.requests as any[] | undefined)?.find((x) => x.request_id === requestId)?.status], 'the employee cancels it (the file is closed by a copy: needs the new grants)').toEqual([200, 'cancelled']);
  // 6. After the cancel the file is still there, with its type.
  const proof2 = await send('POST', `/v1/people/${personId}/requests/${requestId}/proof-link`, a);
  expect(proof2.status, `HR's proof link after the cancel still answers (${proof2.text.slice(0, 200)})`).toBe(200);
  const file2 = await page.request.fetch(proof2.body.url, { maxRetries: 3 });
  expect.soft([file2.status(), (await file2.body()).length, file2.headers()['content-type']], 'after the cancel HR still downloads the file, with its type').toEqual([200, png.length, 'image/png']);
  // 7. The same proof cannot start a second request.
  const again = await send('POST', '/v1/me/requests', e, { request_type: 'tax_number', value: { tax_number: tax }, proof_id: first.proof_id, file_name: 'nh435-dev-proof.png' });
  expect.soft([again.status, again.body], 'a second create with the same proof id: 400 PROOF_MISSING').toEqual([400, { error: 'PROOF_MISSING' }]);
  // 8. The tag header is signed and required: a PUT without it is refused. (The link is never used again; the file is never made.)
  const fresh = await link(e);
  const bare = await page.request.fetch(fresh.url, { method: 'PUT', headers: { 'Content-Type': 'image/png' }, data: png });
  expect.soft(bare.status(), 'a PUT to a fresh link without the x-amz-tagging header is refused (403)').toBe(403);
  // Nothing of this test's is left waiting: its tax request was cancelled in step 5. Child lock nh-435.1: only tax requests are counted. The
  // dev seed keeps one waiting bank request for the employee on purpose (nh-373 AC-12 needs it for its 409 REQUEST_OPEN), so a count of every
  // type was 1 on every run, and cancelling it here would break nh-373.
  const mine1 = await send('GET', '/v1/me/requests', e);
  expect.soft(((mine1.body?.requests ?? []) as any[]).filter((x) => x.request_type === 'tax_number' && x.status === 'waiting').length, 'no tax request is left waiting').toBe(0);
});
