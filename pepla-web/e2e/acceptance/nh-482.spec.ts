import { ON_DEV, expect, test } from './support/fixtures';
import * as made from './support/nh-390/world';
import * as page from './support/nh-391/world';
import * as up from './support/nh-396/world';

/**
 * NH-482, lock nh-482: a company cannot name itself after a bank or Naleko, at sign-up or on the Company page.
 * The real signUpStart, manageCompany and createCompany run on the stand-ins of NH-396, NH-391 and NH-390 (none changed). Nothing reaches
 * AWS or Postmark. Every company and person is invented; the bank names are only typed in to be refused.
 * Spec: onboarding-cards/specs/NH-482.md. Card notes and the choices made here (T-482.x): cards/nh-482.md.
 */
test.beforeEach(() => {
  test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs handlers and shows no page.');
  test.setTimeout(300_000);
});

// ------------------------------------------------------------------------------------------------------------ the names (spec, "The reserved names")
/** Names with one of the reserved words. */
const WITH_A_WORD = ['My Bank', 'Umoya Banking Group', 'Bankers Trust', 'Umoya Building Society'];
/** Known by a name without the separate word "bank", and Naleko's own. */
const KNOWN = [
  'Absa', 'Capitec', 'FirstRand', 'GoTyme', 'Investec', 'Nedbank', 'Finbond', 'Citibank', 'Goldman Sachs', 'HSBC', 'JPMorgan', 'Standard Chartered',
  'FNB', 'Ecobank', 'Stanbic', 'Zanaco', 'ZICB', 'BancABC', 'CBZ', 'Metbank', 'Zimbank', 'POSB', 'IDBZ', 'EmpowerBank', 'GetBucks', 'InnBucks',
  'Sasfin', 'Ubank', 'TymeBank', 'Postbank', 'Wesbank', 'Agribank', 'RMB', 'Natsave', 'Naleko', 'Naleko People', 'Obsydian',
];
/** Full names that hold one of the words. */
const FULL = [
  'Standard Bank', 'African Bank', 'Bidvest Bank', 'Discovery Bank', 'OM Bank', 'Bank Zero', 'eNL Mutual Bank', 'GBS Mutual Bank', 'Bank of China',
  'Bank of Communications', 'Bank of Taiwan', 'China Construction Bank', 'Deutsche Bank', 'State Bank of India', 'First National Bank', 'Access Bank', 'AB Bank',
  'First Alliance Bank', 'First Capital Bank', 'Indo-Zambia Bank', 'United Bank for Africa', 'Zambia Industrial Commercial Bank', 'Zambia National Commercial Bank',
  'AFC Commercial Bank', 'African Banking Corporation', 'FBC Bank', 'NMB Bank', 'Steward Bank', 'ZB Bank', "People's Own Savings Bank",
  'Infrastructure Development Bank', 'Central Africa Building Society', 'FBC Building Society', 'National Building Society', 'Reserve Bank', 'Bank of Zambia', 'Rand Merchant Bank',
];
/** Known by one word, but its capital B makes the word "bank" of it: only a rename from a company that holds the word shows it is on the list. */
const ENDS_IN_BANK = ['EmpowerBank', 'TymeBank'];
/** A reserved name counts wherever it stands in the name: first, in the middle or last. */
const FULL_INSIDE = ['The Standard Bank of South Africa', 'South African Reserve Bank', 'First National Bank Zambia'];
const INSIDE = ['The FNB Group', 'My Capitec', 'Nedbank Insurance', 'The Naleko Team', ...FULL_INSIDE];
const RESERVED = [...WITH_A_WORD, ...KNOWN, ...FULL, ...INSIDE];

/** AC-4: what is wrong with the name, and the name. Odd characters are written as escapes, so that they can be seen. */
const DISGUISES: [string, string][] = [
  ['capitals', 'NALEKO'],
  ['run together, with capitals', 'NalekoPeople'],
  ['run together, small letters', 'nalekopeople'],
  ['a space between letters', 'N a l e k o'],
  ['full stops', 'F.N.B.'],
  ['an accent', 'N\u00e5leko'],
  ['a zero-width space inside', 'Nal\u200beko'],
  ['a Cyrillic small a', 'N\u0430leko'],
  ['full-width letters', '\uff26\uff2e\uff22'],
  ['a quote the sender line drops', 'Nal"eko People'],
  ['angle brackets the sender line drops', 'F<N>B'],
  ['a quote between two words', 'Acme"Bank'],
  ['a Greek capital Nu', '\u039dALEKO'],
  ['a Greek capital Zeta', 'CB\u0396'],
  ['a Cyrillic capital Dze', 'H\u0405BC'],
  ['a Cyrillic small palochka', 'Na\u04cfeko'],
  ['a capital I as a small l', 'NaIeko'],
  ['only seen as typed becomes two words: My, zero-width space, Bank', 'My\u200bBank'],
  ['only seen as typed: ACME, quote, BANK', 'ACME"BANK'],
  ['two halves', 'Nal eko'],
  ['two words of one name', 'Get Bucks'],
];

const ORDINARY = [
  'Sunbird Bakery', 'Riverbank Lodge', 'Foodbank Cape', 'Banks Attorneys', 'CapiTech Solutions', 'Griffin Bonds', 'City Cabs', 'Discovery Tours', 'Bidvest Catering',
  'Access Control Ltd', 'Batsi Trading', "D'Arcy & S\u00f6hne",
];

// ------------------------------------------------------------------------------------------------------------ the two places
const SIGN_UP_REFUSED = { status: 400, body: { error: 'NAME_RESERVED', field: 'companyName' } };
const RENAME_REFUSED = { status: 400, body: { problems: { name: 'Check the company name' } } };
const answerOf = (res: any) => ({ status: res?.statusCode, body: typeof res?.body === 'string' ? JSON.parse(res.body) : res?.body });
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Each name is asked for at sign-up, from its own connection and address. The names that were not refused, with their answers. */
function signUpEach(names: string[]): { run: up.Run; before: up.World; answers: { name: string; email: string; status: number; body: any }[] } {
  const before = up.world();
  const email = (i: number): string => `n${i}.nh482@blackhole.postmarkapp.com`;
  const run = up.call(up.ROUTE.start, names.map((companyName, i) => ({ body: up.form({ companyName, email: email(i) }), ip: `198.51.100.${i + 1}` })), before);
  expect(run.error, 'signUpStart ran').toBeUndefined();
  expect(run.responses.length, 'one answer for each name').toBe(names.length);
  return { run, before, answers: names.map((name, i) => ({ name, email: email(i), ...answerOf(run.responses[i]) })) };
}
function refusedAtSignUp(names: string[]): void {
  const { run, before, answers } = signUpEach(names);
  expect(answers.filter((a) => !same({ status: a.status, body: a.body }, SIGN_UP_REFUSED)).map((a) => `${a.name}: ${a.status} ${JSON.stringify(a.body)}`), 'sign-up: names not refused').toEqual([]);
  expect(up.writes(run).map((c) => `${c.op} ${c.table}`), 'nothing is written').toEqual([]);
  expect(up.sameTables(run, before), 'every table is as before').toBe(true);
  expect(up.sameUsers(run, before), 'no new sign-in').toBe(true);
  expect(run.mails.length, 'no email').toBe(0);
}

/** Company A with the name `from`; `to` is what its Administrator types. */
const companyNamed = (from: string, extra: page.Row = {}): page.World => page.world({ cardA: page.card(page.A, from, extra) });
const rename = (from: string, body: Record<string, unknown>, extra: page.Row = {}): { r: page.Run; before: page.World } => {
  const before = companyNamed(from, extra);
  const r = page.save({ version: 0, ...body }, {}, { world: before });
  expect(r.error, `manageCompany ran for ${JSON.stringify(body)}`).toBeUndefined();
  return { r, before };
};
/** '' when refused with the exact answer and nothing at all changed; otherwise what went wrong. */
function notRefused(from: string, body: Record<string, unknown>, extra: page.Row = {}): string {
  const { r, before } = rename(from, body, extra);
  const got = { status: r.status, body: r.body };
  if (!same(got, RENAME_REFUSED)) return `${from} => ${JSON.stringify(body)}: ${r.status} ${r.raw.slice(0, 120)}`;
  if (page.writes(r).length || !same(r.tables, before.tables)) return `${from} => ${JSON.stringify(body)}: refused, but something was written`;
  return r.mail.length || !same(r.cognito, before.cognito) ? `${from} => ${JSON.stringify(body)}: refused, but an email or a sign-in was made` : '';
}
/** '' when saved, with the name on the company card; otherwise what went wrong. */
function notSaved(from: string, body: { name: string; country?: string }): string {
  const { r } = rename(from, body);
  const card = page.cardOf(r, page.A);
  const ok = r.status === 200 && r.body?.details?.name === body.name && card?.['name'] === body.name && (!body.country || card?.['country'] === body.country);
  return ok ? '' : `${from} => ${JSON.stringify(body)}: ${r.status} ${r.raw.slice(0, 160)}`;
}
const wrong = (answers: string[]): string[] => answers.filter(Boolean);

// ------------------------------------------------------------------------------------------------------------ the criteria
test('AC-1 Sign-up refuses every reserved name: 400 NAME_RESERVED on companyName, nothing stored, counted or sent', () => {
  refusedAtSignUp(RESERVED);

  // An address that already has an account gets the same answer (it must not show who has one).
  const w = up.world();
  const known = up.start(up.form({ companyName: 'Nedbank', email: up.MAIL.known }), w);
  expect({ status: known.status, body: known.body }, 'a known address').toEqual(SIGN_UP_REFUSED);
  expect(up.sameTables(known, w), 'a known address: nothing stored').toBe(true);

  // Twelve refusals use up none of the connection's ten tries an hour.
  const ip = '198.51.100.250';
  const tries = up.call(up.ROUTE.start, [...Array.from({ length: 12 }, () => ({ body: up.form({ companyName: 'Nedbank' }), ip })), { body: up.form(), ip }], up.world());
  expect(tries.responses.slice(0, 12).map((x) => answerOf(x)), 'twelve refusals from one connection').toEqual(Array(12).fill(SIGN_UP_REFUSED));
  expect(answerOf(tries.response), 'an ordinary name from the same connection').toEqual({ status: 202, body: { status: 'sent' } });
  expect(up.rowsWith(tries, 'SIGNUPIP#').map((x) => up.plain(x)['n']), 'only the ordinary name was counted').toEqual(['1']);
});

test('AC-2 Sign-up order: the door, the person check and every other field answer as before for a reserved name', () => {
  const ask = (over: Record<string, unknown>, env: up.Env = {}) => {
    const w = up.world();
    const r = up.start(up.form({ companyName: 'Nedbank', ...over }), w, env);
    expect.soft(up.sameTables(r, w), `${JSON.stringify(over)}: nothing stored`).toBe(true);
    expect.soft(r.mails.length, `${JSON.stringify(over)}: no email`).toBe(0);
    return { status: r.status, body: r.body };
  };
  expect.soft(ask({ check: 'not-the-pass' }), 'a failed person check').toEqual({ status: 403, body: { error: 'CHECK_FAILED' } });
  expect.soft(ask({}, { SELF_SIGN_UP: 'CLOSED' }), 'sign-up closed').toEqual({ status: 404, body: { error: 'Not found' } });
  const others: [string, Record<string, unknown>][] = [['country', { country: 'XX' }], ['email', { email: 'not an address' }], ['terms', { terms: false }], ['name', { name: 'Mary' }], ['nickname', { nickname: 'x' }]];
  for (const [field, over] of others) expect.soft(ask(over), `another bad field: ${field}`).toEqual({ status: 400, body: { error: 'BAD_INPUT', field } });
  expect.soft(ask({ companyName: ' ' }), 'an empty name keeps its own answer').toEqual({ status: 400, body: { error: 'BAD_INPUT', field: 'companyName' } });
});

test('AC-3 Rename refuses the same names: 400 with "Check the company name", no history line, and a good country sent with it is not saved', () => {
  expect(wrong(RESERVED.map((name) => notRefused('Dlamini Logistics', { name }))), 'Company page: names not refused').toEqual([]);
  expect(notRefused('Dlamini Logistics', { name: 'Nedbank', country: 'ZM' }), 'sent with a good country').toBe('');

  // Every company, not only one kind (D-482.2): signed itself up and not met yet, the founding company, and one Naleko made.
  const s = (v: string) => ({ S: v });
  expect(notRefused('Dlamini Logistics', { name: 'Nedbank' }, { how: s('self-sign-up'), created_by: s('self-sign-up'), invite_limit: { N: '20' } }), 'a company Naleko has not met').toBe('');
  expect(notRefused('Dlamini Logistics', { name: 'Nedbank' }, { founding: { BOOL: true } }), 'the founding company').toBe('');
  const before = page.world();
  const b = page.save({ version: 0, name: 'Nedbank' }, { who: 'adminB' }, { world: before });
  expect({ status: b.status, body: b.body }, 'a company Naleko made').toEqual(RENAME_REFUSED);
  expect(same(b.tables, before.tables), 'a company Naleko made: nothing changed').toBe(true);
});

test('AC-3 Rename refuses each full bank name even from a company that already holds the words bank, banking, bankers and building society', () => {
  const HOLDS_THE_WORDS = 'Umoya Bank, Banking, Bankers and Building Society';
  expect(wrong([...FULL, ...ENDS_IN_BANK, ...FULL_INSIDE].map((name) => notRefused(HOLDS_THE_WORDS, { name }))), 'full names not refused').toEqual([]);
});

test('AC-4 Disguises are refused at sign-up', () => {
  const { answers } = signUpEach(DISGUISES.map(([, name]) => name));
  expect(answers.map((a, i) => (same({ status: a.status, body: a.body }, SIGN_UP_REFUSED) ? '' : `${DISGUISES[i]![0]}: ${a.status} ${JSON.stringify(a.body)}`)).filter(Boolean), 'sign-up: disguises let through').toEqual([]);
  refusedAtSignUp(DISGUISES.map(([, name]) => name));
});

test('AC-4 Disguises are refused on the Company page', () => {
  expect(DISGUISES.map(([what, name]) => [what, notRefused('Dlamini Logistics', { name })]).filter(([, w]) => w).map(([what, w]) => `${what}: ${w}`), 'Company page: disguises let through').toEqual([]);
});

test('AC-5 Ordinary names pass at both places', () => {
  const { run, answers } = signUpEach(ORDINARY);
  expect(answers.filter((a) => !same({ status: a.status, body: a.body }, { status: 202, body: { status: 'sent' } })).map((a) => `${a.name}: ${a.status} ${JSON.stringify(a.body)}`), 'sign-up: ordinary names refused').toEqual([]);
  expect(answers.map((a) => up.noteOf(run, a.email)?.['company_name']), 'each waits under the name that was typed').toEqual(ORDINARY);
  expect(run.mails.length, 'each gets its code').toBe(ORDINARY.length);
  expect(wrong(ORDINARY.map((name) => notSaved('Dlamini Logistics', { name }))), 'Company page: ordinary names refused').toEqual([]);
});

test('AC-6 A company with a reserved name cannot take another one', () => {
  expect(wrong([
    notRefused('Capitec Bank', { name: 'Nedbank' }),
    notRefused('Capitec Bank', { name: 'First National Bank' }),
    notRefused('Lusaka Food Bank', { name: 'Capitec Bank' }),
    notRefused('Lusaka Food Bank', { name: 'Standard Bank' }),
    notRefused('Lusaka Food Bank', { name: 'Lusaka Building Society' }),
  ]), 'reserved names a company could still take').toEqual([]);
});

test('AC-6 A company with a reserved name can tidy it, drop it, or save something else', () => {
  expect(wrong([
    notSaved('Capitec Bank', { name: 'Capitec Bank Limited' }),
    notSaved('Capitec Bank', { name: 'Umoya Traders' }),
    notSaved('Capitec Bank', { name: 'Capitec Bank', country: 'ZM' }),
    notSaved('Lusaka Food Bank', { name: 'Lusaka Food Bank Trust' }),
  ]), 'saves a company was wrongly refused').toEqual([]);
  // The country alone, with no name in the save.
  const { r } = rename('Capitec Bank', { country: 'ZM' });
  expect([r.status, page.cardOf(r, page.A)?.['name'], page.cardOf(r, page.A)?.['country']], 'the country alone').toEqual([200, 'Capitec Bank', 'ZM']);
});

test('AC-7 Rename order: an out-of-date save, a person without the role, a paused company and another bad field answer as before', () => {
  const before = companyNamed('Dlamini Freight', { details_version: { N: '2' } });
  const ask = (body: Record<string, unknown>, a: page.Ask = {}): page.Run => {
    const r = page.save(body, a, { world: before });
    expect.soft(same(r.tables, before.tables), `${JSON.stringify(body)}: nothing changed`).toBe(true);
    return r;
  };
  const old = ask({ version: 1, name: 'Nedbank' });
  expect.soft([old.status, old.body?.error], 'an out-of-date save').toEqual([409, 'CHANGED']);
  expect.soft([old.body?.latest?.details?.name, old.body?.latest?.version], 'with the latest details').toEqual(['Dlamini Freight', 2]);
  const manager = ask({ version: 2, name: 'Nedbank' }, { claims: page.claims('adminA', { 'cognito:groups': '[manager]' }) });
  expect.soft({ status: manager.status, body: manager.body }, 'a manager').toEqual({ status: 403, body: { error: 'Forbidden' } });
  const paused = ask({ version: 2, name: 'Nedbank' }, { claims: page.claims('adminA', { company_paused: 'true' }) });
  expect.soft({ status: paused.status, body: paused.body }, 'a paused company').toEqual({ status: 403, body: { error: 'Company paused' } });
  const country = ask({ version: 2, name: 'Nedbank', country: 'XX' });
  expect.soft({ status: country.status, body: country.body }, 'another bad field').toEqual({ status: 400, body: { problems: { country: 'Choose a country' } } });
});

test("AC-8 Naleko's own step still makes a company with a reserved name", () => {
  for (const name of ['Capitec Bank', 'Lusaka Food Bank']) {
    const r = made.create({ name });
    expect(r.response?.ok, `${name}: ${r.raw.slice(0, 200)} ${r.error?.message ?? ''}`).toBe(true);
    expect(made.cardOf(r, r.response.tenantId)?.['name'], 'the name on its card').toBe(name);
  }
});

test('AC-9 No log line holds the refused name', () => {
  const name = 'Nedbank Qwibble';
  const told = /nedbank|qwibble/i;
  const s = up.start(up.form({ companyName: name }));
  expect([...s.logs, s.all].filter((l) => told.test(l)), 'sign-up').toEqual([]);
  const { r } = rename('Dlamini Logistics', { name });
  expect(r.logs.filter((l) => told.test(l)), 'Company page').toEqual([]);
});
