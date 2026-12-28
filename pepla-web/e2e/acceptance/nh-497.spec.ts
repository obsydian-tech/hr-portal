import { ON_DEV, expect, test } from './support/fixtures';
import * as page from './support/nh-391/world';
import * as up from './support/nh-396/world';

/**
 * NH-497, lock nh-497: a company cannot name itself after the tax offices SARS, ZRA and ZIMRA, at sign-up or on the Company page.
 * The real signUpStart and manageCompany run on the stand-ins of NH-396 and NH-391 (not changed). Nothing reaches AWS or Postmark.
 * Every company and person is invented; the tax office names are only typed in to be refused.
 * Spec: onboarding-cards/specs/NH-497.md. Card notes and the choices made here (T-497.x): cards/nh-497.md.
 */
test.beforeEach(() => {
  test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs handlers and shows no page.');
  test.setTimeout(120_000);
});

// ------------------------------------------------------------------------------------------------------------ the names
/** Each one is refused by its own entry only, so an entry left off the list is noticed. */
const TAX_OFFICES = [
  'SARS', 'South African Revenue Service', 'South African Revenue Services',
  'ZRA', 'Zambia Revenue Authority',
  'ZIMRA', 'Zimbabwe Revenue Authority',
];
/** The name counts wherever it stands: first, in the middle or last. */
const INSIDE = ['SARS Refunds', 'The ZRA Office', 'Payments to ZIMRA', 'The Zambia Revenue Authority Ltd'];

/** AC-2: what is wrong with the name, and the name. Odd characters are written as escapes, so that they can be seen. */
const DISGUISES: [string, string][] = [
  ['small letters: SARS', 'sars'],
  ['small letters: ZRA', 'zra'],
  ['small letters: ZIMRA', 'zimra'],
  ['capitals: a full name', 'SOUTH AFRICAN REVENUE SERVICE'],
  ['spaces between letters: SARS', 'S A R S'],
  ['spaces between letters: ZRA', 'z r a'],
  ['two halves: ZIMRA', 'Zim RA'],
  ['full stops: SARS', 'S.A.R.S.'],
  ['full stops: ZRA', 'Z.R.A.'],
  ['full stops: ZIMRA', 'Z.I.M.R.A.'],
  ['full-width letters: SARS', '\uff33\uff21\uff32\uff33'],
  ['full-width letters: ZRA', '\uff3a\uff32\uff21'],
  ['full-width letters: ZIMRA', '\uff3a\uff29\uff2d\uff32\uff21'],
  ['a Cyrillic capital A: SARS', 'S\u0410RS'],
  ['a Cyrillic capital Dze: SARS', '\u0405ARS'],
  ['a Cyrillic capital A: ZRA', 'ZR\u0410'],
  ['a Cyrillic capital I: ZIMRA', 'Z\u0406MRA'],
  ['a Greek capital Zeta: ZRA', '\u0396RA'],
  ['a Greek capital Iota: ZIMRA', 'Z\u0399MRA'],
];

const ORDINARY = ['Mars Logistics', 'Zrakowski Ltd', 'Samarsa', 'Sarsfield Attorneys', 'Umoya Revenue Services', 'Umoya Revenue Service', 'Umoya Revenue Authority'];

// ------------------------------------------------------------------------------------------------------------ the two places
const SIGN_UP_REFUSED = { status: 400, body: { error: 'NAME_RESERVED', field: 'companyName' } };
const SIGN_UP_SENT = { status: 202, body: { status: 'sent' } };
const RENAME_REFUSED = { status: 400, body: { problems: { name: 'Check the company name' } } };
const answerOf = (res: any) => ({ status: res?.statusCode, body: typeof res?.body === 'string' ? JSON.parse(res.body) : res?.body });
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const problems = (answers: string[]): string[] => answers.filter(Boolean);

/** Each name is asked for at sign-up, from its own connection and address. */
function signUpEach(names: string[]) {
  const before = up.world();
  const email = (i: number): string => `n${i}.nh497@blackhole.postmarkapp.com`;
  const run = up.call(up.ROUTE.start, names.map((companyName, i) => ({ body: up.form({ companyName, email: email(i) }), ip: `198.51.100.${i + 1}` })), before);
  expect(run.error, 'signUpStart ran').toBeUndefined();
  expect(run.responses.length, 'one answer for each name').toBe(names.length);
  return { run, before, answers: names.map((name, i) => ({ name, email: email(i), got: answerOf(run.responses[i]) })) };
}
function refusedAtSignUp(names: string[], labels = names): void {
  const { run, before, answers } = signUpEach(names);
  expect(problems(answers.map((a, i) => (same(a.got, SIGN_UP_REFUSED) ? '' : `${labels[i]}: ${JSON.stringify(a.got)}`))), 'sign-up: names not refused').toEqual([]);
  expect(up.writes(run).map((c) => `${c.op} ${c.table}`), 'nothing is stored or counted').toEqual([]);
  expect(up.sameTables(run, before), 'every table is as before').toBe(true);
  expect(up.sameUsers(run, before), 'no new sign-in').toBe(true);
  expect(run.mails.length, 'no email').toBe(0);
}

/** Company A is called `from`; its Administrator saves `body`. */
function rename(from: string, body: Record<string, unknown>): { r: page.Run; before: page.World } {
  const before = page.world({ cardA: page.card(page.A, from) });
  const r = page.save({ version: 0, ...body }, {}, { world: before });
  expect(r.error, `manageCompany ran for ${JSON.stringify(body)}`).toBeUndefined();
  return { r, before };
}
/** '' when refused with the exact answer and nothing at all changed; otherwise what went wrong. */
function notRefused(from: string, name: string, label = name): string {
  const { r, before } = rename(from, { name });
  if (!same({ status: r.status, body: r.body }, RENAME_REFUSED)) return `${from} => ${label}: ${r.status} ${r.raw.slice(0, 120)}`;
  if (page.writes(r).length || !same(r.tables, before.tables)) return `${from} => ${label}: refused, but something was written`;
  return r.mail.length || !same(r.cognito, before.cognito) ? `${from} => ${label}: refused, but an email or a sign-in was made` : '';
}
/** '' when saved, with the name on the company card; otherwise what went wrong. */
function notSaved(from: string, name: string): string {
  const { r } = rename(from, { name });
  return r.status === 200 && r.body?.details?.name === name && page.cardOf(r, page.A)?.['name'] === name ? '' : `${from} => ${name}: ${r.status} ${r.raw.slice(0, 160)}`;
}

// ------------------------------------------------------------------------------------------------------------ the criteria
test('AC-1 Sign-up refuses the three tax offices, short and full names: 400 NAME_RESERVED, nothing stored, counted or sent', () => {
  refusedAtSignUp([...TAX_OFFICES, ...INSIDE]);
});

test('AC-1 Rename refuses the same names: 400 with "Check the company name", nothing stored or sent', () => {
  expect(problems([...TAX_OFFICES, ...INSIDE].map((name) => notRefused('Dlamini Logistics', name))), 'Company page: names not refused').toEqual([]);
});

test('AC-2 Disguises are refused at sign-up', () => {
  refusedAtSignUp(DISGUISES.map(([, name]) => name), DISGUISES.map(([what]) => what));
});

test('AC-2 Disguises are refused on the Company page', () => {
  expect(problems(DISGUISES.map(([what, name]) => notRefused('Dlamini Logistics', name, what))), 'Company page: disguises let through').toEqual([]);
});

test('AC-3 Ordinary names that only look close pass at both places', () => {
  const { run, answers } = signUpEach(ORDINARY);
  expect(problems(answers.map((a) => (same(a.got, SIGN_UP_SENT) ? '' : `${a.name}: ${JSON.stringify(a.got)}`))), 'sign-up: ordinary names refused').toEqual([]);
  expect(answers.map((a) => up.noteOf(run, a.email)?.['company_name']), 'each waits under the name that was typed').toEqual(ORDINARY);
  expect(run.mails.length, 'each gets its code').toBe(ORDINARY.length);
  expect(problems(ORDINARY.map((name) => notSaved('Dlamini Logistics', name))), 'Company page: ordinary names refused').toEqual([]);
});

test('AC-4 A company called after one tax office cannot take another reserved name', () => {
  expect(problems([
    notRefused('SARS', 'ZRA'),
    notRefused('SARS', 'South African Revenue Service'),
    notRefused('ZRA', 'ZIMRA'),
    notRefused('Zambia Revenue Authority', 'Zimbabwe Revenue Authority'),
    notRefused('SARS', 'SARS and ZRA'),
    notRefused('Capitec Bank', 'SARS'),
  ]), 'reserved names a company could still take').toEqual([]);
});

test('AC-4 A company called SARS can tidy the name, drop it, or save something else', () => {
  expect(problems([
    notSaved('SARS', 'SARS Limited'),
    notSaved('SARS', 'Umoya Traders'),
    notSaved('Zambia Revenue Authority', 'The Zambia Revenue Authority'),
  ]), 'saves a company was wrongly refused').toEqual([]);
  const { r } = rename('SARS', { name: 'SARS', country: 'ZM' });
  expect([r.status, page.cardOf(r, page.A)?.['name'], page.cardOf(r, page.A)?.['country']], 'a new country with the name as it is').toEqual([200, 'SARS', 'ZM']);
});

test('AC-5 No log line holds the refused name', () => {
  for (const name of ['SARS Qwibble', 'Zambia Revenue Authority Qwibble']) {
    const told = /\bsars\b|revenue|qwibble/i;
    const s = up.start(up.form({ companyName: name }));
    expect(s.error, 'signUpStart ran').toBeUndefined();
    expect([...s.logs, s.all].filter((l) => told.test(l)), `sign-up: ${name}`).toEqual([]);
    const { r } = rename('Dlamini Logistics', { name });
    expect(r.logs.filter((l) => told.test(l)), `Company page: ${name}`).toEqual([]);
  }
});
