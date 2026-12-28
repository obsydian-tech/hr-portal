import { ON_DEV, expect, test } from './support/fixtures';
import * as page from './support/nh-391/world';
import * as up from './support/nh-396/world';

/**
 * NH-495, lock nh-495: a bank, tax office or Naleko name run together with other letters or digits ("FNB24", "ABSAGroup", "CAPITECBANK"),
 * or written with a small l for a capital I ("CAPlTEC"), is refused at sign-up and on the Company page, as NH-482 and NH-497 refuse it as a word.
 * The real signUpStart and manageCompany run on the stand-ins of NH-396 and NH-391 (not changed). Nothing reaches AWS or Postmark.
 * Every company and person is invented; the bank and tax office names are only typed in to be refused.
 * Spec: onboarding-cards/specs/NH-495.md. Card notes and the choices made here (T-495.x): cards/nh-495.md.
 * T-495.1: no test pins the reserved list, the company words list or how a name is split (standing line 14, spec check N-1, N-2).
 */
test.beforeEach(() => {
  test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs handlers and shows no page.');
  test.setTimeout(300_000);
});

// ------------------------------------------------------------------------------------------------------------ the names
/** AC-1: run together with digits. Odd characters are written as escapes, so that they can be seen. */
const WITH_DIGITS: [string, string][] = [
  ['FNB, digits after', 'FNB24'],
  ['FNB, digits before', '24FNB'],
  ['Naleko, digits after', 'Naleko2026'],
  ['SARS, digits after', 'SARS24'],
  ['ZRA, digits after', 'ZRA2026'],
  ['Capitec and bank, small letters, digits after', 'capitecbank24'],
  ['FNB, a digit and a capital after', 'FNB2U'],
  ['Sasfin, digits after', 'Sasfin24'],
  ['FNB with a letter apostrophe (U+02BC) and s', 'FNB\u02bcs Team'],
];
/** AC-2: run together with letters. */
const WITH_LETTERS: [string, string][] = [
  ['ABSA, then a capitalised company word', 'ABSAGroup'],
  ['ABSA, all capitals', 'ABSAGROUP'],
  ['ABSA, all small letters', 'absagroup'],
  ['FNB, then a country', 'FNBZambia'],
  ['FNB, then a country, all small letters', 'fnbzambia'],
  ['FNB between company words', 'MyFNBApp'],
  ['Capitec and bank, all capitals', 'CAPITECBANK'],
  ['Capitec and bank, one capital', 'Capitecbank'],
  ['Capitec, then HR: the "ch" is not Capitech here', 'CAPITECHR'],
  ['Naleko, then HR', 'NALEKOHR'],
  ['Nedbank inside a word', 'mynedbank'],
  ['Nedbank, then online', 'NEDBANKONLINE'],
  ['Standard Bank, then SA', 'STANDARDBANKSA'],
  ['FNB, then bank', 'FNBBANK'],
  ['HSBC, then global', 'HSBCGLOBAL'],
  ['SARS, then eFiling', 'SARSeFiling'],
  ['ZRA, then online', 'ZRAonline'],
  ['ZIMRA, then refunds', 'ZIMRAREFUNDS'],
  ['Capitec between words that are not company words', 'UMOYACAPITECSHOP'],
  ['Naleko (six letters) between words that are not company words', 'UMOYANALEKOSHOP'],
];
/** AC-3: a small l typed for a capital I, alone and with digits or letters run on. */
const SMALL_L: [string, string][] = [
  ['Capitec', 'CAPlTEC'],
  ['Investec', 'lnvestec'],
  ['ZICB', 'ZlCB'],
  ['ZIMRA', 'ZlMRA'],
  ['FirstRand', 'FlRSTRAND'],
  ['building society, with real capital Ls beside the false ones', 'BUlLDlNG SOClETY'],
  ['the full name of SARS', 'South African Revenue Servlce'],
  ['ZIMRA, digits after', 'ZlMRA24'],
  ['Capitec, then bank', 'CAPlTECBANK'],
  ['the other way round, as today: a capital I for a small l', 'NaIeko'],
];
const REFUSED: [string, string][] = [...WITH_DIGITS, ...WITH_LETTERS, ...SMALL_L];

/** AC-4: ordinary names that hold a listed name by chance. */
const ORDINARY = [
  'Riverbank Lodge', 'RIVERBANK24', 'Foodbank Cape', 'Banks Attorneys', 'CapiTech Solutions', 'CAPITECH SOLUTIONS', 'Investech Partners', 'Sarsfield Attorneys',
  'SARSFIELD ATTORNEYS', 'ABSALOM MOTORS', 'Caesars Catering', 'Farmbox Fresh', 'Ezra Foods', 'FNBakery', 'RMBeauty', 'ABSAuto', 'BudgetBucks', 'TexasFinance',
  'Zimrat Traders', 'Zimrakowski Ltd', 'Umoya Revenue Services', 'KwaZulu24',
  // D-495.3: the plain words are found as whole words only, so "MYBANK" in capitals is one word and passes ("MyBank" is refused, as today).
  'MYBANK',
];

/** AC-6: 100 characters each, built from company words around a listed name, so that a comparison which tries every way to split is slow on them. */
const LONG: [string, string][] = [
  ['"my" 48 times, then SARS', 'my'.repeat(48) + 'sars'],
  ['"MY" 46 times, then FNB and digits', 'MY'.repeat(46) + 'FNB20245'],
  ['"sa" 48 times, then Absa', 'sa'.repeat(48) + 'absa'],
  ['Absa, then "sa" 48 times', 'absa' + 'sa'.repeat(48)],
  ['"bank" 23 times around Capitec', 'bank'.repeat(12) + 'capitec' + 'bank'.repeat(11) + '1'],
  ['"groupco" 13 times, then ZIMRA, HQ and ZA', 'groupco'.repeat(13) + 'zimrahqza'],
  ['Capitec with a small l, then "lI" 46 times: a check that tries every way to read each l and I is slow on it', 'CAPlTEC' + 'lI'.repeat(46) + 'X'],
];

// ------------------------------------------------------------------------------------------------------------ the two places
const SIGN_UP_REFUSED = { status: 400, body: { error: 'NAME_RESERVED', field: 'companyName' } };
const SIGN_UP_SENT = { status: 202, body: { status: 'sent' } };
const RENAME_REFUSED = { status: 400, body: { problems: { name: 'Check the company name' } } };
const answerOf = (res: any) => ({ status: res?.statusCode, body: typeof res?.body === 'string' ? JSON.parse(res.body) : res?.body });
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const problems = (answers: string[]): string[] => answers.filter(Boolean);
const shown = (s: string): string => JSON.stringify(s);

/** Each name is asked for at sign-up, in one warm process, from its own connection and address. */
function signUpEach(names: string[]) {
  const before = up.world();
  const email = (i: number): string => `n${i}.nh495@blackhole.postmarkapp.com`;
  const began = Date.now();
  const run = up.call(up.ROUTE.start, names.map((companyName, i) => ({ body: up.form({ companyName, email: email(i) }), ip: `198.51.100.${i + 1}` })), before);
  const ms = Date.now() - began;
  expect(run.error, 'signUpStart ran').toBeUndefined();
  expect(run.responses.length, 'one answer for each name').toBe(names.length);
  return { run, before, ms, answers: names.map((name, i) => ({ name, email: email(i), got: answerOf(run.responses[i]) })) };
}
function refusedAtSignUp(names: string[], labels: string[]): void {
  const { run, before, answers } = signUpEach(names);
  expect(problems(answers.map((a, i) => (same(a.got, SIGN_UP_REFUSED) ? '' : `${labels[i]} ${shown(a.name)}: ${JSON.stringify(a.got)}`))), 'sign-up: names not refused').toEqual([]);
  expect(up.writes(run).map((c) => `${c.op} ${c.table}`), 'nothing is stored or counted').toEqual([]);
  expect(up.sameTables(run, before), 'every table is as before').toBe(true);
  expect(up.sameUsers(run, before), 'no new sign-in').toBe(true);
  expect(run.mails.length, 'no email').toBe(0);
}

/** Company A is called `from`; its Administrator saves `body`. */
function rename(from: string, body: Record<string, unknown>): { r: page.Run; before: page.World; ms: number } {
  const before = page.world({ cardA: page.card(page.A, from) });
  const began = Date.now();
  const r = page.save({ version: 0, ...body }, {}, { world: before });
  const ms = Date.now() - began;
  expect(r.error, `manageCompany ran for ${JSON.stringify(body)}`).toBeUndefined();
  return { r, before, ms };
}
/** '' when refused with the exact answer and nothing at all changed; otherwise what went wrong. */
function notRefused(from: string, name: string, label = ''): string {
  const { r, before } = rename(from, { name });
  const who = `${from} => ${label ? label + ' ' : ''}${shown(name)}`;
  if (!same({ status: r.status, body: r.body }, RENAME_REFUSED)) return `${who}: ${r.status} ${r.raw.slice(0, 120)}`;
  if (page.writes(r).length || !same(r.tables, before.tables)) return `${who}: refused, but something was written`;
  return r.mail.length || !same(r.cognito, before.cognito) ? `${who}: refused, but an email or a sign-in was made` : '';
}
/** '' when saved, with the name on the company card; otherwise what went wrong. */
function notSaved(from: string, name: string): string {
  const { r } = rename(from, { name });
  return r.status === 200 && r.body?.details?.name === name && page.cardOf(r, page.A)?.['name'] === name ? '' : `${from} => ${shown(name)}: ${r.status} ${r.raw.slice(0, 160)}`;
}

// ------------------------------------------------------------------------------------------------------------ the criteria
test('AC-1 Sign-up refuses a listed name run together with digits: 400 NAME_RESERVED, nothing stored, counted or sent', () => {
  refusedAtSignUp(WITH_DIGITS.map(([, n]) => n), WITH_DIGITS.map(([w]) => w));
});

test('AC-1 The Company page refuses the same names: 400 with "Check the company name", nothing stored or sent', () => {
  expect(problems(WITH_DIGITS.map(([what, name]) => notRefused('Dlamini Logistics', name, what))), 'Company page: names not refused').toEqual([]);
});

test('AC-2 Sign-up refuses a listed name run together with letters, in capitals, small letters or both', () => {
  refusedAtSignUp(WITH_LETTERS.map(([, n]) => n), WITH_LETTERS.map(([w]) => w));
});

test('AC-2 The Company page refuses the same names', () => {
  expect(problems(WITH_LETTERS.map(([what, name]) => notRefused('Dlamini Logistics', name, what))), 'Company page: names not refused').toEqual([]);
});

test('AC-3 Sign-up refuses a small l typed for a capital I, alone or with both gaps at once, and still a capital I for a small l', () => {
  refusedAtSignUp(SMALL_L.map(([, n]) => n), SMALL_L.map(([w]) => w));
});

test('AC-3 The Company page refuses the same names', () => {
  expect(problems(SMALL_L.map(([what, name]) => notRefused('Dlamini Logistics', name, what))), 'Company page: names not refused').toEqual([]);
});

test('AC-4 Ordinary names that hold a listed name by chance pass at sign-up and are kept as typed', () => {
  const { run, answers } = signUpEach(ORDINARY);
  expect(problems(answers.map((a) => (same(a.got, SIGN_UP_SENT) ? '' : `${a.name}: ${JSON.stringify(a.got)}`))), 'sign-up: ordinary names refused').toEqual([]);
  expect(answers.map((a) => up.noteOf(run, a.email)?.['company_name']), 'each waits under the name that was typed').toEqual(ORDINARY);
  expect(run.mails.length, 'each gets its code').toBe(ORDINARY.length);
});

test('AC-4 The same ordinary names are saved on the Company page as typed', () => {
  expect(problems(ORDINARY.map((name) => notSaved('Dlamini Logistics', name))), 'Company page: ordinary names refused').toEqual([]);
});

test('AC-5 A company that already has a run-together name can tidy it, drop it, or save its country', () => {
  expect(problems([
    notSaved('FNB', 'FNB24'),
    notSaved('FNB24', 'FNB24 Limited'),
    notSaved('FNB24', 'Umoya Traders'),
    notSaved('CAPlTEC', 'Capitec'),
    notSaved('African Banking Corporation', 'AfricanBankingCorporation'),
  ]), 'saves a company was wrongly refused').toEqual([]);
  const { r } = rename('FNB24', { name: 'FNB24', country: 'ZM' });
  expect([r.status, page.cardOf(r, page.A)?.['name'], page.cardOf(r, page.A)?.['country']], 'a new country with the name as it is').toEqual([200, 'FNB24', 'ZM']);
});

test('AC-5 One listed name does not open the door to another', () => {
  expect(problems([
    notRefused('FNB24', 'ABSAGroup'),
    notRefused('Lusaka Food Bank', 'STANDARDBANKSA'),
  ]), 'reserved names a company could still take').toEqual([]);
});

test('AC-6 A 100-character name of repeated company words with a listed name in it is refused quickly at both places', () => {
  for (const [what, name] of LONG) expect(name.length, `${what} is 100 characters`).toBe(100);
  // The same number of ordinary 100-character names, in the same warm process, sets the time to beat.
  const plain = LONG.map((_, i) => `Umoya Freight and Logistics Company Number ${i} of Lusaka, Harare and Johannesburg, Southern Africa`.padEnd(100, '.').slice(0, 100));
  const base = signUpEach(plain);
  expect(problems(base.answers.map((a) => (same(a.got, SIGN_UP_SENT) ? '' : `${a.name}: ${JSON.stringify(a.got)}`))), 'the ordinary long names are accepted').toEqual([]);
  const long = signUpEach(LONG.map(([, n]) => n));
  expect(problems(long.answers.map((a, i) => (same(a.got, SIGN_UP_REFUSED) ? '' : `${LONG[i]![0]}: ${JSON.stringify(a.got)}`))), 'sign-up: long names not refused').toEqual([]);
  expect(long.ms, `sign-up: ${LONG.length} long names took ${long.ms} ms against ${base.ms} ms for ordinary ones`).toBeLessThan(base.ms + 5_000);

  const plainSave = rename('Dlamini Logistics', { name: plain[0] });
  expect(plainSave.r.status, 'an ordinary long name is saved').toBe(200);
  for (const [what, name] of LONG) {
    const { r, ms } = rename('Dlamini Logistics', { name });
    expect.soft([r.status, r.body], `Company page: ${what}`).toEqual([RENAME_REFUSED.status, RENAME_REFUSED.body]);
    expect.soft(ms, `Company page: ${what} took ${ms} ms against ${plainSave.ms} ms`).toBeLessThan(plainSave.ms + 3_000);
  }
});

test('AC-7 No log line holds a name refused by the new rules', () => {
  const told = /capitec|qwibble|7319|\bfnb|\bsars/i;
  for (const name of ['CAPITECQWIBBLE', 'FNB7319', 'SARSQwibble', 'CAPlTEC7319']) {
    const s = up.start(up.form({ companyName: name }));
    expect(s.error, 'signUpStart ran').toBeUndefined();
    expect(same(answerOf(s.response), SIGN_UP_REFUSED), `sign-up refuses ${name}`).toBe(true);
    expect([...s.logs, s.all].filter((l) => told.test(l)), `sign-up: ${name}`).toEqual([]);
    const { r } = rename('Dlamini Logistics', { name });
    expect([r.status, r.body], `Company page refuses ${name}`).toEqual([RENAME_REFUSED.status, RENAME_REFUSED.body]);
    expect(r.logs.filter((l) => told.test(l)), `Company page: ${name}`).toEqual([]);
  }
});
