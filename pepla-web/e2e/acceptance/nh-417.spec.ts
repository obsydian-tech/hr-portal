import { expect, test, type TestInfo } from '@playwright/test';
import { changedFiles, baseCommit, textAt, textNow } from './support/rec-06.2/terraform';
import { countOf, countsOf, kmsDecrypts, type Out, type Tables } from './support/nh-366/world';
import { L4, NEVER_PRINTED, P } from './support/nh-386/world';
import { A, B, Q, V, caseOf, check, copied, heldCt, histItem, mismatchLines, people, setProfile, setSecure, withHist } from './support/nh-417/world';

/**
 * NH-417 · The two-stores check leaves out only the fields a person's history says were changed, not the whole person. Spec:
 * onboarding-cards/specs/NH-417.md (spec check passed in two rounds, NH-417-spec-check.md and -r2.md). Lock acceptance-lock/nh-417.
 * Amber card. The test writer's pins are T-417.1 to T-417.9 in cards/nh-417.md.
 *
 * No screen: every test runs once, at 1280 (the phone copy skips). Every test runs the real script (scripts/people/copy-employees-to-record.mjs)
 * in a fresh Node process against NH-366's fake AWS (support/nh-366) through NH-386's world (support/nh-386, imported, not changed) plus four people
 * of this card: one world is copied once with --apply, each case is cut out of it (the named people's rows only), a history line or a changed
 * value is added as the case needs, then --check judges it. AC-9 and AC-10 judge only the pull request that brings the fix in
 * (scripts/people/changed-fields.mjs is not at the base), so later cards that change the script do not fail here. No dev test (AC-12: none new).
 * Nothing here calls AWS, Postmark or any AI.
 */

const once = (testInfo: TestInfo) => test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
const NEW_FILE = 'scripts/people/changed-fields.mjs';
const SCRIPT = 'scripts/people/copy-employees-to-record.mjs';
const HELD_FILE = 'scripts/people/held-values.mjs';
const introducing = () => textAt(baseCommit(), NEW_FILE) === null;
const onlyIntroducing = () => test.skip(!introducing(), 'Judged on the pull request that brings the fix in; later pull requests change the script on purpose.');

/** The compared fields of the PROFILE item, each with a value that differs from the row's. */
const PLANT: Record<string, string> = { first_name: 'Planted', last_name: 'Planted', work_email: 'planted@x.example', phone: '000 000 0001', start_date: '2030-01-01', employee_id: 'someone-else', department: 'Planted', job_title: 'Planted' };
const FIELDS = Object.keys(PLANT);

/** Every run: no number, ciphertext or last four printed (also with separators between digits), no write, no KMS call at all. */
function safe(o: Out, label: string) {
  const sep = /(?<=\d)[\s\-./]+(?=\d)/g;
  for (const v of NEVER_PRINTED) expect.soft(o.all, `${label}: no ${v.slice(0, 4)}... in any output`).not.toContain(v);
  const joined = o.all.replace(sep, '');
  for (const v of NEVER_PRINTED) expect.soft(joined, `${label}: no ${v.slice(0, 4)}... in any output, separators removed`).not.toContain(v.replace(sep, ''));
  expect.soft(o.writes, `${label}: writes nothing`).toEqual([]);
  expect.soft(kmsDecrypts(o.calls).length, `${label}: decrypts nothing`).toBe(0);
  expect.soft(o.calls.filter((c) => c.service === 'kms').length, `${label}: no KMS call at all`).toBe(0);
}
const outOf = (o: Out) => o.stdout.split('\n').filter((l) => l.trim()).join(' | ').slice(0, 300);
const diverged = (o: Out) => countOf(countsOf(o.stdout), 'diverged by design') ?? 0;
const named = (o: Out, eid: string) => o.stdout.split('\n').filter((l) => /^mismatch /.test(l) && l.includes(eid)).map((l) => l.trim().split(/\s+/).slice(2).join(' ')).sort();

/** --check: exit 0, no mismatch line at all, and "diverged by design" counted `count` times (people, not lines). */
function passes(label: string, t: Tables, count = 0) {
  const o = check(t);
  expect.soft(o.code, `${label}: exit 0 (${outOf(o)})`).toBe(0);
  expect.soft(o.stdout.split('\n').filter((l) => /^mismatch /.test(l)), `${label}: no mismatch line`).toEqual([]);
  expect.soft(diverged(o), `${label}: "diverged by design" counted ${count}`).toBe(count);
  safe(o, label);
  return o;
}
/** --check: exit 1 and, for this person, a mismatch line for exactly these fields and no other. */
function fails(label: string, t: Tables, eid: string, fields: string[], count?: number) {
  const o = check(t);
  expect.soft(o.code, `${label}: exit 1 (${outOf(o)})`).toBe(1);
  expect.soft(named(o, eid), `${label}: the mismatch lines of the person name exactly ${fields.join(', ')} (${outOf(o)})`).toEqual([...fields].sort());
  if (count !== undefined) expect.soft(diverged(o), `${label}: "diverged by design" counted ${count}`).toBe(count);
  safe(o, label);
  return o;
}
/** A copy of the case with these PROFILE values changed. */
const changed = (eid: string, attrs: Record<string, any>) => setProfile(caseOf(eid), eid, attrs);
/** Plants one compared field wrong, as a table edit. */
const plant = (t: Tables, eid: string, field: string) => setProfile(t, eid, { [field]: PLANT[field] });
/** A value of a field that differs from the row's, standing for a real change. */
const CHANGE: Record<string, string> = { first_name: 'Changed', last_name: 'Changed', work_email: 'changed@x.example', phone: '000 000 0002', start_date: '2031-02-02', employee_id: 'another-id', department: 'Changed dept', job_title: 'Changed title' };

test.describe('NH-417 · The two-stores check skips only the fields that were changed', () => {
  test.beforeAll(() => {
    const c = copied();
    expect(c.code, `the copy ran (${c.stdout.slice(-300)} ${c.stderr.slice(-300)})`).toBe(0);
  });

  test('AC-1 A request alone hides nothing: origin self, no history line: a wrong job title is reported; the clean person is not counted', async ({}, testInfo) => {
    once(testInfo);
    passes('origin self, clean', changed(Q.one, { origin: 'self', changed_by: 'sub-requester' }), 0);
    fails('origin self, job_title planted wrong', plant(changed(Q.one, { origin: 'self', changed_by: 'sub-requester' }), Q.one, 'job_title'), Q.one, ['job_title'], 0);
  });

  test('AC-2 HR changed the name: first_name left out, the other fields still compared; the person counted once', async ({}, testInfo) => {
    once(testInfo);
    const base = () => withHist(changed(Q.one, { origin: 'hr', first_name: CHANGE.first_name }), Q.one, ['first_name']);
    passes('history first_name, first name different from the row', base(), 1);
    fails('history first_name, department planted wrong', plant(base(), Q.one, 'department'), Q.one, ['department'], 1);
    fails('the same name change with no history line', changed(Q.one, { origin: 'hr', first_name: CHANGE.first_name }), Q.one, ['first_name'], 0);
  });

  test('AC-2b Every compared field is freed by its own history line only', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(4 * 60_000);
    for (const f of FIELDS) {
      const t = () => withHist(changed(Q.one, { [f]: CHANGE[f] }), Q.one, [f]);
      passes(`${f}: changed with its history line`, t(), 1);
      fails(`${f}: no history line`, changed(Q.one, { [f]: CHANGE[f] }), Q.one, [f], 0);
      // every other field planted wrong while only this one has a line: only that other field is named (every ordered pair)
      for (const g of FIELDS.filter((x) => x !== f)) {
        fails(`${g}: planted wrong, only ${f} has a history line`, plant(withHist(caseOf(Q.one), Q.one, [f]), Q.one, g), Q.one, [g], 1);
        fails(`${f}: changed with its line, ${g} planted wrong stays reported`, plant(t(), Q.one, g), Q.one, [g], 1);
      }
    }
    // the two SECURE field names free no field of the PROFILE
    for (const f of ['id_number', 'bank_account']) for (const g of FIELDS) fails(`${g}: planted wrong, only an ${f} history line`, plant(withHist(caseOf(Q.one), Q.one, [f]), Q.one, g), Q.one, [g], 1);
  });

  test('AC-3 The employee changed the mobile: phone left out, work_email planted wrong is reported', async ({}, testInfo) => {
    once(testInfo);
    const base = () => withHist(changed(Q.one, { origin: 'self', phone: CHANGE.phone }), Q.one, ['phone'], { origin: 'self', changed_by: 'sub-employee' });
    passes('history phone, phone different from the row', base(), 1);
    fails('history phone, work_email planted wrong', plant(base(), Q.one, 'work_email'), Q.one, ['work_email'], 1);
  });

  test('AC-4 An approved ID or bank change: the SECURE field with its own history line is left out, the other is still judged', async ({}, testInfo) => {
    once(testInfo);
    const badId = (t: Tables) => setSecure(t, Q.one, { id_number: V.planted });
    const badBank = (t: Tables) => setSecure(t, Q.one, { bank_account: { ct: heldCt(Q.one, 'bank_account'), last4: '7777' } });
    // control: with no history line both planted values are reported (the NH-386 rule), and a clean person is clean
    passes('control: clean person', caseOf(Q.one), 0);
    fails('control: ID matching no candidate, no history line', badId(caseOf(Q.one)), Q.one, ['id_number'], 0);
    fails('control: bank last four matching no letter, no history line', badBank(caseOf(Q.one)), Q.one, ['bank_account'], 0);
    passes('history id_number: the ID matching no candidate is not reported', withHist(badId(caseOf(Q.one)), Q.one, ['id_number']), 1);
    fails('history id_number, bank last four planted wrong: only the bank is named', withHist(badBank(badId(caseOf(Q.one))), Q.one, ['id_number']), Q.one, ['bank_account'], 1);
    passes('history bank_account: the bank last four matching no letter is not reported', withHist(badBank(caseOf(Q.one)), Q.one, ['bank_account']), 1);
    fails('history bank_account, ID planted wrong: only the ID is named', withHist(badId(badBank(caseOf(Q.one))), Q.one, ['bank_account']), Q.one, ['id_number'], 1);
    passes('history id_number and bank_account: both planted values left out', withHist(badBank(badId(caseOf(Q.one))), Q.one, ['id_number', 'bank_account']), 1);
    // a planted ciphertext is judged again as soon as the history line is not its own
    fails('history phone only: the ID is still judged', withHist(badId(caseOf(Q.one)), Q.one, ['phone']), Q.one, ['id_number'], 1);
    // a SECURE field left out is left out whatever it holds, also missing
    passes('history id_number, no ID held', withHist(setSecure(caseOf(Q.one), Q.one, { id_number: null }), Q.one, ['id_number']), 1);
  });

  test('AC-5 A job change: job_title and department left out, start_date planted wrong is reported, EMP and JOB still required', async ({}, testInfo) => {
    once(testInfo);
    const base = () => withHist(changed(Q.one, { origin: 'hr', job_title: CHANGE.job_title, department: CHANGE.department }), Q.one, ['job_title', 'department']);
    passes('both lines, both fields different from the row', base(), 1);
    fails('start_date planted wrong', plant(base(), Q.one, 'start_date'), Q.one, ['start_date'], 1);
    for (const sk of ['EMP', 'JOB']) {
      const t = base();
      t['naleko-people-dev-core-people'] = t['naleko-people-dev-core-people']!.filter((r) => !String(r['sk']?.S).startsWith(`${sk}#`));
      fails(`${sk} item missing, history lines present`, t, Q.one, [sk], 1);
    }
  });

  test('AC-5b A rehire\'s new start date: left out only by a line named exactly start_date', async ({}, testInfo) => {
    once(testInfo);
    const moved = () => changed(Q.one, { origin: 'hr', start_date: CHANGE.start_date });
    passes('start_date line (origin hr), PROFILE start_date different from the row', withHist(moved(), Q.one, ['start_date']), 1);
    fails('the same difference, no history line', moved(), Q.one, ['start_date'], 0);
    for (const name of ['startDate', 'start date', 'last_day', 'start_date ', 'Start_date', 'START_DATE']) fails(`a line named "${name}"`, withHist(moved(), Q.one, [name]), Q.one, ['start_date']);
  });

  test('AC-6 Origin means nothing now: hr, self, daily, offer, e2e and anything else, with no history line', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(4 * 60_000);
    for (const origin of ['hr', 'self', 'daily', 'offer', 'e2e', 'person', 'something-new']) {
      passes(`origin ${origin}, clean`, changed(Q.one, { origin }), 0);
      fails(`origin ${origin}, work_email planted wrong`, plant(changed(Q.one, { origin }), Q.one, 'work_email'), Q.one, ['work_email'], 0);
    }
    for (const f of FIELDS) fails(`origin hr, ${f} planted wrong`, plant(changed(Q.one, { origin: 'hr' }), Q.one, f), Q.one, [f], 0);
  });

  test('AC-7 What does not free a field: another field\'s line, another company\'s line, another kind, another spelling; and the clean half', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(4 * 60_000);
    const bad = () => plant(caseOf(Q.one), Q.one, 'phone');
    for (const f of ['status', 'manager', 'address', 'salary', 'tax_number']) fails(`a ${f} history line does not free phone`, withHist(bad(), Q.one, [f]), Q.one, ['phone'], 0);
    fails('all five other lines together do not free phone', withHist(bad(), Q.one, ['status', 'manager', 'address', 'salary', 'tax_number']), Q.one, ['phone'], 0);
    fails('a phone line of another company', withHist(bad(), Q.one, ['phone'], { tenant_id: B }), Q.one, ['phone'], 0);
    const shower = (t: Tables) => { t['naleko-people-dev-core-people']!.push(histItem(Q.one, 'phone', { sk: 'SHOW#2026-12-01T08:00:00.000Z#s-417', kind: 'SHOW', show_id: 's-417', shown_by_name: 'Planted Shower' })); return t; };
    fails('an item with field phone whose kind is not HIST', shower(bad()), Q.one, ['phone'], 0);
    for (const name of ['Phone', 'PHONE', 'phone ', ' phone', 'phone\t', 'ph one']) fails(`a line named "${name}"`, withHist(bad(), Q.one, [name]), Q.one, ['phone'], 0);
    // the clean half: lines for fields that are not compared never count the person
    for (const f of ['status', 'manager', 'address', 'salary']) passes(`clean person, only a ${f} line`, withHist(caseOf(Q.one), Q.one, [f]), 0);
    passes('clean person, status, manager, address and salary lines', withHist(caseOf(Q.one), Q.one, ['status', 'manager', 'address', 'salary']), 0);
    passes('clean person, a phone line of another company', withHist(caseOf(Q.one), Q.one, ['phone'], { tenant_id: B }), 0);
  });

  test('AC-8 One person, many lines: counted once per person, not per line; people without a freeing line not counted', async ({}, testInfo) => {
    once(testInfo);
    const world = () => {
      let t = people(copied().tables, [Q.one, Q.two, Q.three, Q.four]);
      t = withHist(setProfile(t, Q.one, { first_name: CHANGE.first_name, last_name: CHANGE.last_name, phone: CHANGE.phone }), Q.one, ['first_name', 'first_name', 'last_name', 'phone']);
      t = withHist(setProfile(t, Q.two, { job_title: CHANGE.job_title }), Q.two, ['job_title']);
      t = withHist(t, Q.four, ['status', 'manager']);
      return t;
    };
    const o = passes('one person with four lines (one field twice), one with one line, one with no line, one with only lines for fields not compared', world(), 2);
    expect.soft(countOf(countsOf(o.stdout), 'employees read'), 'four people read').toBe(4);
    passes('one person, four lines', withHist(setProfile(caseOf(Q.one), Q.one, { first_name: CHANGE.first_name, last_name: CHANGE.last_name }), Q.one, ['first_name', 'first_name', 'last_name', 'first_name']), 1);
    // a planted fault on the person with no line is reported while the others are counted
    fails('the person with no line has a planted fault', plant(world(), Q.three, 'department'), Q.three, ['department'], 2);
  });

  test('AC-9 Output and safety: the same count lines on a clean world, the same reads, nothing printed, no write, no decrypt', async ({}, testInfo) => {
    once(testInfo);
    onlyIntroducing();
    const whole = copied().tables;
    const o = check(whole);
    safe(o, 'the clean run');
    expect(o.code, `the whole copied world checks clean (${outOf(o)})`).toBe(0);
    // T-417.5: the count lines of today's script for this stand-in (written here, not read from develop); the new function adds none for a world with no history line.
    expect(o.stdout.split('\n').filter((l) => l.trim())).toEqual(EXPECTED_CLEAN);
    expect(o.stderr.trim(), 'nothing on stderr').toBe('');
    const one = check(caseOf(Q.one));
    safe(one, 'one clean person');
    expect(one.stdout.split('\n').filter((l) => l.trim()), 'one clean person prints exactly the one line').toEqual(['employees read: 1']);
    // the world with history lines prints the same kinds of line, and only the count of people
    let t = people(whole, [Q.one, Q.two]);
    t = withHist(setProfile(t, Q.one, { first_name: CHANGE.first_name }), Q.one, ['first_name']);
    const h = check(t);
    safe(h, 'two people, one with a history line');
    expect(h.stdout.split('\n').filter((l) => l.trim()), 'count lines of a world with one freed person').toEqual(['employees read: 2', 'diverged by design: 1']);
    // T-417.6: the same kinds of read as today, the record read once per person
    const kinds = new Set(o.calls.filter((c) => c.service === 'dynamodb').map((c) => `${c.op} ${c.table ?? c.input?.TableName}${c.input?.IndexName ? ` ${c.input.IndexName}` : ''}`));
    const table = 'naleko-people-dev-core-people';
    expect([...kinds].sort()).toEqual(['Query document-verification employeeId-index', 'Query documents', `Query ${table}`, `Query ${table} by_company`, 'Scan employees'].sort());
    const per = (s: string, calls = o.calls) => calls.filter((c) => c.service === 'dynamodb' && `${c.op} ${c.table ?? c.input?.TableName}${c.input?.IndexName ? ` ${c.input.IndexName}` : ''}` === s).length;
    expect(per('Query documents'), 'documents read once per person').toBe(PEOPLE);
    expect(per('Query document-verification employeeId-index'), 'verifications read once per person').toBe(PEOPLE);
    expect(per(`Query ${table}`), 'the record read once per person').toBe(PEOPLE);
    expect(per(`Query ${table}`, h.calls), 'the record read once per person, also with history lines').toBe(2);
  });

  test('AC-10 Nothing else moved: only the script and the new pure file change outside tests; people-mirror, the Lambdas, the seed, the workflow and infra stay', async ({}, testInfo) => {
    once(testInfo);
    onlyIntroducing();
    const base = baseCommit();
    const fresh = textNow(NEW_FILE);
    expect(fresh, `${NEW_FILE} exists`).not.toBeNull();
    const imports = [...(fresh ?? '').matchAll(/(?:^|\n)\s*import\s[^'"]*?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|require\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
    expect(imports.filter((s) => !/^node:/.test(s!) && !/^\.\.?\//.test(s!)), 'the new file imports only Node\'s own modules and local files').toEqual([]);
    expect(/@aws-sdk|aws-sdk|KMSClient|DynamoDBClient|Decrypt/.test(fresh ?? ''), 'the new file names no AWS client').toBe(false);
    const outside = changedFiles(base).filter((f) => !f.startsWith('pepla-web/e2e/acceptance/'));
    expect(outside.filter((f) => ![NEW_FILE, SCRIPT, HELD_FILE, 'scripts/ci/acceptance-spec-seconds.json'].includes(f)), 'outside tests only the script, the new file (and held-values.mjs, the CI seconds file) change').toEqual([]);
    for (const f of ['lambda/shared/people-mirror.mjs', 'lambda/shared/people-items.mjs']) expect(textNow(f), `${f} is unchanged`).toBe(textAt(base, f));
    const script = textNow(SCRIPT) ?? '';
    expect(/from\s+['"]\.\/changed-fields\.mjs['"]/.test(script), 'the script imports the new file').toBe(true);
    expect(/secureFor\(\{[^)]*mode === 'check'/.test(script), 'secureFor still runs in check mode (with the check\'s stand-in encrypt)').toBe(true);
  });

  test('AC-11 NH-386\'s rule still holds for a field that is not left out: the older value held is no mismatch, a planted ciphertext still is', async ({}, testInfo) => {
    once(testInfo);
    const named1 = (eid: string, t: Tables) => withHist(setProfile(t, eid, { first_name: CHANGE.first_name, origin: 'hr' }), eid, ['first_name']);
    passes('app-created, ID approved later: the row\'s value held', named1(P.appLater, setSecure(caseOf(P.appLater), P.appLater, { id_number: V.row })), 1);
    passes('two approved ID documents: the older one held', named1(P.twoIds, setSecure(caseOf(P.twoIds), P.twoIds, { id_number: V.doc1 })), 1);
    const letter = heldCt(P.twoLetters, 'bank_account');
    passes('two approved bank letters: the older one held', named1(P.twoLetters, setSecure(caseOf(P.twoLetters), P.twoLetters, { bank_account: { ct: letter, last4: L4.one } })), 1);
    fails('a planted ciphertext on a person whose name was changed', named1(P.faults, setSecure(caseOf(P.faults), P.faults, { id_number: { ct: V.planted.ct, last4: V.doc1.last4 } })), P.faults, ['id_number'], 1);
    fails('a bank last four matching neither letter on a person whose name was changed', named1(P.twoLetters, setSecure(caseOf(P.twoLetters), P.twoLetters, { bank_account: { ct: letter, last4: '7777' } })), P.twoLetters, ['bank_account'], 1);
  });
});

/** People in the stand-in (one employees row each): NH-386's 31 and this card's four. */
const PEOPLE = 35;
/** T-417.5: what today's script prints for the clean copied stand-in (count lines in the order the script adds them). */
const EXPECTED_CLEAN: string[] = ['employees read: 35', 'unusable: 4', 'ignored: 2', 'noVerification: 1'];
