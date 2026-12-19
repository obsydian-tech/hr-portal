import { expect, test, type TestInfo } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { changedFiles, baseCommit, textAt, textNow } from './support/rec-06.2/terraform';
import { E as E366, oldStores as oldStores366, runScript, kmsDecrypts, countOf, countsOf, type Out, type Tables } from './support/nh-366/world';
import { withHist } from './support/nh-417/world'; // child lock nh-386.1 (NH-417)
import { A, ACC, DEV_ACCOUNT, L4, NEVER_PRINTED, P, TABLE, V, check, copied, heldOf, mismatchLines, only, setProfile, setSecure, type Held } from './support/nh-386/world';

/**
 * NH-386 · Fix the two-stores check for people created in the app and approved later. Spec: onboarding-cards/specs/NH-386.md (spec check
 * passed in two rounds, NH-386-spec-check.md). Lock acceptance-lock/nh-386. Amber card. Test writer's pins are T-386.1 to T-386.8 in
 * cards/nh-386.md.
 *
 * No screen: every test runs once, at 1280 (the phone copy skips). Every test runs the real script (scripts/people/copy-employees-to-record.mjs)
 * in a fresh Node process against NH-366's fake AWS (support/nh-366, imported, not changed): one world is copied once with --apply, each case
 * is cut out of it (that person's rows only) and its held SECURE value is set as the case needs, then --check judges that one person.
 * AC-8's exact output and read list and AC-9 judge only the pull request that brings the fix in (scripts/people/held-values.mjs is not at the
 * base), so later cards that change the script do not fail here. No dev test (AC-10: none new). Nothing here calls AWS, Postmark or any AI.
 */

const once = (testInfo: TestInfo) => test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
const HELD_FILE = 'scripts/people/held-values.mjs';
const SCRIPT = 'scripts/people/copy-employees-to-record.mjs';
const MIRROR = 'lambda/shared/people-mirror.mjs';
/** AC-8 (exact output, read list) and AC-9 judge the pull request that brings the fix in: the new file is not at its base yet. */
const introducing = () => textAt(baseCommit(), HELD_FILE) === null;
const onlyIntroducing = () => test.skip(!introducing(), 'Judged on the pull request that brings the fix in; later pull requests change the script on purpose.');

/** Every run: nothing printed of a number, ciphertext or last four; no write; no KMS call (no decrypt, nothing encrypted). */
function safe(o: Out, label: string) {
  for (const v of NEVER_PRINTED) expect.soft(o.all, `${label}: no ${v.slice(0, 4)}... in any output`).not.toContain(v);
  // lock check M-1: a number printed with spaces, dashes, dots or slashes between its digits is caught too
  const joined = o.all.replace(/(?<=\d)[\s\-./]+(?=\d)/g, '');
  for (const v of NEVER_PRINTED) expect.soft(joined, `${label}: no ${v.slice(0, 4)}... in any output, separators between digits removed`).not.toContain(v.replace(/(?<=\d)[\s\-./]+(?=\d)/g, ''));
  expect.soft(o.writes, `${label}: writes nothing`).toEqual([]);
  expect.soft(kmsDecrypts(o.calls).length, `${label}: decrypts nothing`).toBe(0);
  expect.soft(o.calls.filter((c) => c.service === 'kms').length, `${label}: no KMS call at all`).toBe(0);
}
const outOf = (o: Out) => o.stdout.split('\n').filter((l) => l.trim()).join(' | ').slice(0, 300);
/** --check on one person with a held value: exit 0 and no mismatch line at all. */
function passes(label: string, t: Tables) {
  const o = check(t);
  expect.soft(o.code, `${label}: exit 0 (${outOf(o)})`).toBe(0);
  expect.soft(o.stdout.split('\n').filter((l) => /^mismatch /.test(l)), `${label}: no mismatch line`).toEqual([]);
  safe(o, label);
  return o;
}
/** --check on one person: exit 1 and a line naming the person and the field. */
function fails(label: string, t: Tables, eid: string, field: 'id_number' | 'bank_account' | string) {
  const o = check(t);
  expect.soft(o.code, `${label}: exit 1 (${outOf(o)})`).toBe(1);
  expect.soft(mismatchLines(o, eid, field).length, `${label}: a line "mismatch <person> ${field}" (${outOf(o)})`).toBe(1);
  safe(o, label);
  return o;
}
/** That person's part of the copied world, with its held values set. */
const caseOf = (eid: string, held: { id_number?: Held; bank_account?: Held } = {}, profile?: Record<string, any>) => {
  const c = copied();
  const t = setSecure(only(c.tables, eid), eid, held);
  return profile ? setProfile(t, eid, profile) : t;
};

test.describe('NH-386 · The two-stores check accepts a value the case has had', () => {
  test.beforeAll(() => {
    const c = copied();
    expect(c.code, `the copy ran (${c.stdout.slice(-300)} ${c.stderr.slice(-300)})`).toBe(0);
  });

  test('AC-1 Created in the app with an ID number, ID document approved later: the held row value is not a mismatch', async ({}, testInfo) => {
    once(testInfo);
    passes('origin app, held = the row\'s value, an approved document with another value', caseOf(P.appLater, { id_number: V.row }, { origin: 'app' }));
    passes('the same with the copy\'s origin', caseOf(P.appLater, { id_number: V.row }));
  });

  test('AC-2 Copy first, the row holds another value: no mismatch (today\'s behaviour, kept)', async ({}, testInfo) => {
    once(testInfo);
    expect(heldOf(copied().tables, P.copyFirst).id_number, 'the copy took the approved document\'s value').toEqual(V.doc1);
    passes('held = the document, row = another', caseOf(P.copyFirst));
  });

  test('AC-3 Two approved ID documents: the older document\'s value held is not a mismatch; the newer one\'s neither', async ({}, testInfo) => {
    once(testInfo);
    expect(heldOf(copied().tables, P.twoIds).id_number, 'the copy took the newer document').toEqual(V.doc2);
    passes('held = the older document', caseOf(P.twoIds, { id_number: V.doc1 }));
    passes('held = the newer document', caseOf(P.twoIds));
  });

  test('AC-4 Real faults are still caught: a value matching nothing, a pair taken from two candidates, a changed last four, a missing value', async ({}, testInfo) => {
    once(testInfo);
    passes('control: held = the row', caseOf(P.faults, { id_number: V.row }));
    passes('control: held = the document', caseOf(P.faults, { id_number: V.doc1 }));
    fails('ciphertext matching nothing', caseOf(P.faults, { id_number: { ct: V.planted.ct, last4: V.doc1.last4 } }), P.faults, 'id_number');
    fails('ct of the row, last four of the document', caseOf(P.faults, { id_number: { ct: V.row.ct, last4: V.doc1.last4 } }), P.faults, 'id_number');
    fails('ct of the document, last four of the row', caseOf(P.faults, { id_number: { ct: V.doc1.ct, last4: V.row.last4 } }), P.faults, 'id_number');
    fails('last four changed to 0000', caseOf(P.faults, { id_number: { ct: V.doc1.ct, last4: '0000' } }), P.faults, 'id_number');
    fails('last four left out', caseOf(P.faults, { id_number: { ct: V.doc1.ct } }), P.faults, 'id_number');
    fails('id_number missing while the chosen source has a usable value', caseOf(P.faults, { id_number: null }), P.faults, 'id_number');
    // T-386.3: a held value that matches no candidate is a mismatch also when the chosen source (newest document) is unusable but an older one is usable (D-386.2 a).
    fails('held value matching nothing, newest document unusable, an older one usable', caseOf(P.olderUsable, { id_number: V.planted }), P.olderUsable, 'id_number');
    fails('held bank last four matching nothing, newest letter unusable, an older one usable', caseOf(P.olderUsable, { bank_account: { ct: V.planted.ct, last4: '7777' } }), P.olderUsable, 'bank_account');
  });

  test('AC-4b No false "missing": newest approved document unusable, an older one usable, row empty, nothing held (ID and bank)', async ({}, testInfo) => {
    once(testInfo);
    const held = heldOf(copied().tables, P.olderUsable);
    expect(held, 'the copy wrote nothing (it can never fill these)').toEqual({ id_number: undefined, bank_account: undefined });
    passes('nothing held', caseOf(P.olderUsable));
    passes('the older document\'s value held', caseOf(P.olderUsable, { id_number: V.doc1, bank_account: { ct: V.planted.ct, last4: L4.one } }));
  });

  test('AC-4c Nothing to compare: a held value while no candidate is usable is not compared (ID and bank)', async ({}, testInfo) => {
    once(testInfo);
    passes('unusable row and document, unusable letter, planted values held', caseOf(P.noCandidate, { id_number: V.planted, bank_account: { ct: V.planted.ct, last4: '7777' } }));
    passes('no row number, no documents, planted values held', caseOf(P.noCandidateBank, { id_number: V.planted, bank_account: { ct: V.planted.ct, last4: '7777' } }));
  });

  test('AC-5 Bank: two approved letters with different last fours, the first letter\'s held; a last four matching neither is caught; no letter is not compared', async ({}, testInfo) => {
    once(testInfo);
    const held = heldOf(copied().tables, P.twoLetters).bank_account;
    expect(held?.last4, 'the copy took the newer letter').toBe(L4.two);
    expect(L4.one, 'the two letters end differently').not.toBe(L4.two);
    passes('held = the older letter\'s last four', caseOf(P.twoLetters, { bank_account: { ct: held!.ct, last4: L4.one } }));
    passes('held = the newer letter\'s last four', caseOf(P.twoLetters));
    fails('held last four matching neither letter', caseOf(P.twoLetters, { bank_account: { ct: held!.ct, last4: '7777' } }), P.twoLetters, 'bank_account');
    fails('held bank value missing while the chosen letter has a value', caseOf(P.twoLetters, { bank_account: null }), P.twoLetters, 'bank_account');
    passes('no letter: a held bank value is not compared', caseOf(P.noLetter, { bank_account: { ct: V.planted.ct, last4: '7777' } }));
  });

  test('AC-6 Not candidates: another company\'s document or verification, a not-approved document, an unusable value, a verification no approved document names, an ID in a bank letter', async ({}, testInfo) => {
    once(testInfo);
    // each case also holds a usable candidate (the row, or an approved letter) that passes on its own
    const id = [
      ['a document of another company', P.otherCoDoc, V.otherDoc],
      ['a document with no HR approval', P.unapprovedDoc, V.unapproved],
      ['a document HR approved whose status is not PASSED', P.manualReviewDoc, V.unapproved],
      ['a verification of another company', P.otherCoVer, V.otherVer],
      ['a verification no approved document names', P.orphanVer, V.orphan],
      ['a verification of an approved document that names no verification', P.noVerifId, V.orphan],
      ['a second verification of the same document id that the document does not name', P.sameDocId, V.sameDocId],
      ['the ID number in an approved bank letter\'s verification', P.idInBankLetter, V.inBank],
      ['the ID number in an approved document of another type', P.otherType, V.otherType],
    ] as const;
    for (const [label, eid, value] of id) {
      passes(`${label}: control, held = the row`, caseOf(eid, { id_number: V.row }));
      fails(`${label}: held = its value`, caseOf(eid, { id_number: value }), eid, 'id_number');
    }
    passes('an unusable row value: control, held = the document', caseOf(P.unusableRow, { id_number: V.doc1 }));
    fails('an unusable row value (not base64) held', caseOf(P.unusableRow, { id_number: { ct: 'not base64 !!', last4: V.row.last4 } }), P.unusableRow, 'id_number');
    fails('KMS_UNAVAILABLE held', caseOf(P.unusableRow, { id_number: { ct: 'KMS_UNAVAILABLE', last4: V.row.last4 } }), P.unusableRow, 'id_number');
    const bank = [
      ['a letter that was not approved (FAILED)', P.bankUnapproved, L4.unapproved],
      ['a letter whose verification is another company\'s', P.bankOtherCoVer, L4.other],
      ['a bank verification no approved letter names', P.bankOrphan, L4.orphan],
      ['a letter document of another company', P.bankOtherCoDoc, L4.otherCoDoc],
      ['a letter with status PASSED that HR never reviewed', P.bankNotReviewed, L4.notReviewed],
    ] as const;
    for (const [label, eid, last4] of bank) {
      const ct = heldOf(copied().tables, eid).bank_account?.ct ?? V.planted.ct;
      passes(`${label}: control, held = the approved letter`, caseOf(eid, { bank_account: { ct, last4: L4.one } }));
      fails(`${label}: held = its last four`, caseOf(eid, { bank_account: { ct, last4 } }), eid, 'bank_account');
    }
  });

  test('AC-6b Shapes: candidates are shaped as the copy shapes them (trimmed ciphertext, a last four only when four digits); the held value is compared as stored', async ({}, testInfo) => {
    once(testInfo);
    // created in the app with a bad last four: the app held the ID without one; the ID document approved later
    passes('app person with a bad last four, held without one', caseOf(P.badLast4App, { id_number: { ct: V.row.ct } }, { origin: 'app' }));
    fails('the raw bad last four is not a candidate\'s', caseOf(P.badLast4App, { id_number: { ct: V.row.ct, last4: 'AB12' } }, { origin: 'app' }), P.badLast4App, 'id_number');
    // a document ciphertext with spaces around it is a candidate once trimmed; a held one with spaces is not trimmed
    passes('older document\'s ciphertext (stored with spaces) held trimmed', caseOf(P.spacedCt, { id_number: V.doc1 }));
    fails('held ciphertext with spaces around it', caseOf(P.spacedCt, { id_number: { ct: `  ${V.doc1.ct}  `, last4: V.doc1.last4 } }), P.spacedCt, 'id_number');
    // a document last four with a space in it means no last four
    passes('older document with a spaced last four: held without a last four', caseOf(P.spacedLast4, { id_number: { ct: V.doc1.ct } }));
    fails('older document with a spaced last four: held with the digits', caseOf(P.spacedLast4, { id_number: { ct: V.doc1.ct, last4: V.doc1.last4 } }), P.spacedLast4, 'id_number');
    fails('held last four with a space in it', caseOf(P.spacedLast4, { id_number: { ct: V.doc1.ct, last4: ` ${V.doc1.last4}` } }), P.spacedLast4, 'id_number');
    fails('held last four with a space in it that, trimmed, is a candidate\'s', caseOf(P.faults, { id_number: { ct: V.doc1.ct, last4: ` ${V.doc1.last4}` } }), P.faults, 'id_number');
    fails('held ciphertext with spaces that, trimmed, is the row\'s', caseOf(P.faults, { id_number: { ct: ` ${V.row.ct}`, last4: V.row.last4 } }), P.faults, 'id_number');
    // bank: the last four of the trimmed number, only when digits
    const ct = heldOf(copied().tables, P.spacedAccount).bank_account?.ct ?? V.planted.ct;
    passes('older letter whose number has spaces around it', caseOf(P.spacedAccount, { bank_account: { ct, last4: L4.spaced } }));
    passes('older letter whose number does not end in four digits: held without a last four', caseOf(P.lettersAccount, { bank_account: { ct } }));
    fails('older letter whose number does not end in four digits: its last four characters held', caseOf(P.lettersAccount, { bank_account: { ct, last4: 'ABCD' } }), P.lettersAccount, 'bank_account');
  });

  test('AC-7 Other compared fields unchanged; people changed by HR or by themselves still skipped and counted; NH-366\'s world still checks clean', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(4 * 60_000);
    const fields: [string, Record<string, any>][] = [['first_name', { first_name: 'Planted' }], ['last_name', { last_name: 'Planted' }], ['work_email', { work_email: 'planted@x.example' }], ['phone', { phone: '000 000 0001' }],
      ['start_date', { start_date: '2030-01-01' }], ['employee_id', { employee_id: 'someone-else' }], ['department', { department: 'Planted' }], ['job_title', { job_title: 'Planted' }]];
    for (const [f, attrs] of fields) fails(`${f} planted wrong on the app-created person`, caseOf(P.appLater, { id_number: V.row }, { origin: 'app', ...attrs }), P.appLater, f);
    for (const sk of ['EMP', 'JOB']) {
      const t = caseOf(P.appLater, { id_number: V.row }, { origin: 'app' });
      t[TABLE] = t[TABLE]!.filter((r) => !String(r['sk']?.S).startsWith(`${sk}#`));
      fails(`${sk} item missing`, t, P.appLater, sk);
    }
    for (const [label, eid, origin] of [['changed by HR', P.diverged, 'hr'], ['changed by the person', P.self, 'self'], ['changed by a person', P.diverged, 'person']] as const) {
      // child lock nh-386.1 (NH-417): the two fields are left out because the person has a history line for each (first_name, id_number); the origin alone hides nothing
      const o = passes(`${label}: a planted value held, with history lines for the name and the ID number`, withHist(caseOf(eid, { id_number: V.planted }, { origin, first_name: 'Changed' }), eid, ['first_name', 'id_number']));
      expect.soft(countOf(countsOf(o.stdout), 'diverged by design'), `${label}: counted as diverged by design`).toBe(1);
      const n = check(caseOf(eid, { id_number: V.planted }, { origin, first_name: 'Changed' }));
      expect.soft(n.code, `${label}: the same with no history line: exit 1`).toBe(1);
      for (const f of ['first_name', 'id_number']) expect.soft(mismatchLines(n, eid, f).length, `${label}: no history line, ${f} is named`).toBe(1);
    }
    // NH-366's own world (its badLast4 person 'AB12' among them), copied and checked: still clean
    const w366 = oldStores366();
    w366['employees'] = w366['employees']!.filter((r) => r['tenant_id'] !== undefined);
    const sts = { Account: DEV_ACCOUNT, Arn: `arn:aws:sts::${DEV_ACCOUNT}:assumed-role/nh386/nh386` };
    const c366 = runScript(['--env', 'dev', '--apply'], { tables: w366, sts });
    expect(c366.code, `NH-366's world copies (${c366.stdout.slice(-200)})`).toBe(0);
    const k366 = runScript(['--env', 'dev', '--check'], { tables: c366.tables, sts });
    expect(k366.code, `NH-366's world checks clean (${outOf(k366)})`).toBe(0);
    expect(k366.stdout.split('\n').filter((l) => /^mismatch /.test(l)), 'no mismatch line').toEqual([]);
    expect(E366.badLast4, 'the world had the bad-last-four person').toBeTruthy();
  });

  test('AC-8 Output and safety: a clean run prints exactly the expected count lines; the same reads; no write, no decrypt, nothing printed', async ({}, testInfo) => {
    once(testInfo);
    onlyIntroducing();
    const o = check(copied().tables);
    safe(o, 'the clean run');
    expect(o.code, `the whole copied world checks clean (${outOf(o)})`).toBe(0);
    // T-386.6: the count lines of today's script for this stand-in (written here, not read from develop); the new function adds none.
    expect(o.stdout.split('\n').filter((l) => l.trim())).toEqual(EXPECTED_CLEAN);
    expect(o.stderr.trim(), 'nothing on stderr').toBe('');
    // lock check M-4: the card's own cases print exactly the clean one-person lines (no count line only when an older value is held)
    const onePerson = [
      ['AC-2: held = the document (clean on develop too)', caseOf(P.copyFirst)],
      ['AC-1: the row held, origin app', caseOf(P.appLater, { id_number: V.row }, { origin: 'app' })],
      ['AC-3: the older document held', caseOf(P.twoIds, { id_number: V.doc1 })],
      ['AC-5: the older letter held', caseOf(P.twoLetters, { bank_account: { ct: heldOf(copied().tables, P.twoLetters).bank_account!.ct, last4: L4.one } })],
    ] as const;
    for (const [label, t] of onePerson) {
      const r = check(t);
      safe(r, label);
      expect.soft(r.code, `${label}: exit 0`).toBe(0);
      expect.soft(r.stdout.split('\n').filter((l) => l.trim()), `${label}: exactly the clean one-person lines`).toEqual(['employees read: 1']);
      expect.soft(r.stderr.trim(), `${label}: nothing on stderr`).toBe('');
    }
    // T-386.7: the same kinds of read as today: employees scanned, per person documents, verifications and the record, the company list; nothing else.
    const kinds = new Set(o.calls.filter((c) => c.service === 'dynamodb').map((c) => `${c.op} ${c.table ?? c.input?.TableName}${c.input?.IndexName ? ` ${c.input.IndexName}` : ''}`));
    expect([...kinds].sort()).toEqual(['Query document-verification employeeId-index', 'Query documents', `Query ${TABLE}`, `Query ${TABLE} by_company`, 'Scan employees'].sort());
    const per = (s: string) => o.calls.filter((c) => c.service === 'dynamodb' && `${c.op} ${c.table ?? c.input?.TableName}${c.input?.IndexName ? ` ${c.input.IndexName}` : ''}` === s).length;
    expect(per('Query documents'), 'documents read once per person (no extra read)').toBe(PEOPLE);
    expect(per('Query document-verification employeeId-index'), 'verifications read once per person').toBe(PEOPLE);
    expect(per(`Query ${TABLE}`), 'the record read once per person').toBe(PEOPLE);
  });

  test('AC-9 Nothing else moved: people-mirror unchanged; the new file is pure; only the new file and the script change outside tests; secureFor still runs in check mode', async ({}, testInfo) => {
    once(testInfo);
    onlyIntroducing();
    const base = baseCommit();
    expect(textNow(MIRROR), `${MIRROR} is unchanged`).toBe(textAt(base, MIRROR));
    const held = textNow(HELD_FILE);
    expect(held, `${HELD_FILE} exists`).not.toBeNull();
    const imports = [...(held ?? '').matchAll(/(?:^|\n)\s*import\s[^'"]*?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|require\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
    expect(imports.filter((s) => !/^node:/.test(s!) && !/^\.\.?\//.test(s!)), 'the new file imports only Node\'s own modules and local files').toEqual([]);
    expect(/@aws-sdk|aws-sdk|KMSClient|DynamoDBClient|Decrypt/.test(held ?? ''), 'the new file names no AWS client').toBe(false);
    const changed = changedFiles(base).filter((f) => !f.startsWith('pepla-web/e2e/acceptance/'));
    expect(changed.filter((f) => ![HELD_FILE, SCRIPT, 'scripts/ci/acceptance-spec-seconds.json'].includes(f)), 'outside tests only the new file and the script change').toEqual([]);
    const script = textNow(SCRIPT) ?? '';
    expect(/from\s+['"]\.\/held-values\.mjs['"]/.test(script), 'the script imports the new file').toBe(true);
    expect(/secureFor\(\{[^)]*mode === 'check'/.test(script), 'secureFor still runs in check mode (with the check\'s stand-in encrypt)').toBe(true);
  });
});

/** People in the stand-in (one employees row each). */
const PEOPLE = Object.keys(P).length;
/** T-386.6: what today's script prints for the clean copied stand-in (count lines in the order the script adds them). */
const EXPECTED_CLEAN: string[] = ['employees read: 31', 'unusable: 4', 'ignored: 2', 'noVerification: 1'];
