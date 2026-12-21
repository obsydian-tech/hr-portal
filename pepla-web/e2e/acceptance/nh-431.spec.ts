import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import {
  A, B, MAIL, NAME, NOW, REPO, ROUTE, TENANTS, after, card, cardOf, claims, rowsOf, sha, tokenOf, world,
  type Ask, type Row, type Run, type World,
} from './support/nh-394/world';
import { run431, type World431 } from './support/nh-431/world';

/**
 * NH-431 (MT-08 follow-up 2), lock nh-431: the leftovers of the NH-430 security review before the confirmation email goes to real
 * addresses: the midnight edge (a stale clock), invisible characters and web-address text in the name and company, plus-tags and Gmail
 * dots counted as one receiving address, and the refusals on the retry.
 * Spec: onboarding-cards/specs/NH-431.md (spec check round 1 fixes applied), AC-1 to AC-11. Card notes (choices beyond the spec's words,
 * the stand-in, the bar): cards/nh-431.md (T-431.x).
 *
 * AC-1 to AC-10 run the real companyReplyAddress handler once per call in a fresh Node process against NH-394's fake AWS and fake Postmark
 * (support/nh-394/, read-only), through the thin runner support/nh-431/world.ts. "Another save lands" is the fake's landBeforeTransact.
 * AC-9 (b) and (c) use the stand-in support/nh-431/refuse-plan.mjs (a refusal plan by transaction number). AC-11 reads git and runs the
 * pins and permission checks on the pull request that brings the card in (a guard).
 * Guards (pass before and after the build, spec section 4): AC-2, AC-6, AC-9, AC-11. The others are red on develop dc5bc06.
 * Nothing reaches AWS, Postmark or any AI. They run once, at 1280, before merge. No dev test (spec section 4: NH-394 AC-A14 covers the role).
 * Every company, person and address is invented; the ones that get an email are @blackhole.postmarkapp.com; the Gmail forms start with
 * nh431 and run only as held saves in TEST_ADDRESS mode. The clock is Monday 21 Dec 2026 08:00 UTC (10:00 in South Africa) unless a test
 * moves it.
 */
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs the handler or reads git.');
const T = (n = 4) => test.setTimeout(n * 60_000);
const say = (r: Run): string => `${r.status} ${String(r.raw).slice(0, 300)}${r.error ? ` threw ${r.error.name}: ${r.error.message.slice(0, 600)}` : ''}`;
const S = (r: Record<string, any> | undefined, k: string): string | undefined => r?.[k]?.S;
const txt = (w: { tables: Record<string, Row[]> }): string => JSON.stringify(w.tables);
const unchanged = (r: Run, before: { tables: Record<string, Row[]> }): boolean => txt(after(r)) === txt(before);
const transactions = (r: Run): number => r.calls.filter((c) => c.service === 'dynamodb' && c.op === 'TransactWriteItems').length;

// The lead sentence of the confirmation email (W-394.7, as NH-394 and NH-430 locked it; NH-431 adds no word).
const W7_LEAD = (name: string, company: string) => `${name} asked for replies to ${company} emails to come to this address. If that is right, confirm it. If not, ignore this email and nothing changes.`;
const TOO_MANY = { error: 'TOO_MANY' };
const NOT_USABLE = (field: 'name' | 'company') => ({ error: 'NOT_USABLE', field });
const FAILED = { error: 'Something went wrong' };

const TODAY = '2026-12-21';
const YESTERDAY = '2026-12-20';
/** One tenth of a second before midnight in South Africa (21:59:59.9 UTC), on the 21st and on 31 Dec. */
const STALE = '2026-12-21T21:59:59.900Z';
const STALE_YE = '2026-12-31T21:59:59.900Z';
const OUT = 'replies@nh431-outside.example';

const sends = (day: string, count: number) => ({ M: { day: { S: day }, count: { N: String(count) } } });
const s = (v: string) => ({ S: v });
/** The same world with a card's fields set (a null value removes the field). */
function withCard(w: World, id: string, over: Record<string, any>): World {
  const t = structuredClone(w.tables);
  const c = t[TENANTS]!.find((x) => x.pk?.S === `TENANT#${id}` && x.sk?.S === 'PROFILE')!;
  for (const [k, v] of Object.entries(over)) { if (v === null) delete c[k]; else c[k] = v; }
  return { tables: t, now: w.now };
}
const withRows = (w: World, ...rows: Row[]): World => ({ tables: { ...structuredClone(w.tables), [TENANTS]: [...structuredClone(w.tables[TENANTS]!), ...rows] }, now: w.now });

/** Companies C to K (invented ids, the TENANT_ID_PATTERN shape), each with an Administrator. A and B are NH-394's. */
const L = ['c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k'] as const;
type Letter = 'a' | 'b' | (typeof L)[number];
const idOf = (l: Letter): string => (l === 'a' ? A : l === 'b' ? B : `ten_${l.repeat(4)}0431${l.repeat(18)}`);
const subOf = (l: Letter): string => `0431${l.repeat(4)}-0000-4000-8000-00000000${l}001`;
/** Companies A to K: every card with no sends. */
const worldAK = (): World => withRows(world(), ...L.flatMap((l) => [card(idOf(l)), { pk: s(`USER#${subOf(l)}`), sk: s(`TENANT#${idOf(l)}`), tenant_id: s(idOf(l)), created_at: s('2026-11-16T08:00:00.000Z') }]));
const callerOf = (id: string): Ask => {
  if (id === A) return { who: 'adminA' };
  if (id === B) return { who: 'adminB' };
  const l = L.find((x) => idOf(x) === id)!;
  return { claims: { ...claims('adminB'), sub: subOf(l), tenant_id: id, email: `admin-${l}@nh431-${l}.example`, given_name: 'Lindiwe', family_name: 'Zulu' } };
};
const withName = (given?: string, family?: string): Ask => {
  const c: Record<string, unknown> = { ...claims('adminA') };
  delete c['given_name']; delete c['family_name'];
  if (given !== undefined) c['given_name'] = given;
  if (family !== undefined) c['family_name'] = family;
  return { claims: c };
};
/** One save of `address` by company `id`'s Administrator (A unless named), at `w`'s clock or `at`. */
function save(address: string, w: World431, o: { by?: string; ask?: Ask; env?: Record<string, string | undefined>; at?: string } = {}): Run {
  return run431(ROUTE.put, { body: { address }, ...(o.ask ?? callerOf(o.by ?? A)) }, o.at ? { ...w, now: o.at } : w, o.env ?? {});
}
const sendsOf = (w: { tables: Record<string, Row[]> }, id: string): [string | undefined, number | undefined] => {
  const m = cardOf(w, id)?.['reply_address_sends']?.M;
  return [m?.day?.S, m ? Number(m.count?.N) : undefined];
};
const links = (w: { tables: Record<string, Row[]> }): Row[] => rowsOf(w).filter((x) => String(x.pk?.S ?? '').startsWith('REPLYLINK#') && x.sk?.S === 'LINK');
const toRows = (w: { tables: Record<string, Row[]> }): Row[] => rowsOf(w).filter((x) => String(x.pk?.S ?? '').startsWith('REPLYLINK#TO#'));
const keyOf = (x: Row): string => `${S(x, 'pk')}|${S(x, 'sk')}`;
/** The per-address rows of `now` that `before` did not have (by key). */
const newToRows = (before: { tables: Record<string, Row[]> }, now: { tables: Record<string, Row[]> }): Row[] => {
  const had = new Set(toRows(before).map(keyOf));
  return toRows(now).filter((x) => !had.has(keyOf(x)));
};
const rowByKey = (w: { tables: Record<string, Row[]> }, k: string): Row | undefined => toRows(w).find((x) => keyOf(x) === k);
const textOf = (html: string) => html.replace(/<head>[\s\S]*?<\/head>/i, ' ').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
/** Another save's write, landed: the card's count set and that save's own link row. */
const otherLink = (n: number): Row => ({ pk: s(`REPLYLINK#${'e'.repeat(63)}${n}`), sk: s('LINK'), tenant_id: s(A), address: s('other-save@blackhole.postmarkapp.com'), expires_at: { N: '1798185600' }, created_at: s(NOW) });
function landed(w: World, id: string, day: string, count: number): World {
  return withRows(withCard(w, id, { reply_address_sends: sends(day, count), reply_address_waiting: s('other-save@blackhole.postmarkapp.com'), reply_address_sent_at: s(NOW), reply_address_link: s(`${'e'.repeat(63)}${count}`) }), otherLink(count));
}
/** A per-address row of `n` sends today for an address, keyed the way NH-430 AC-9 locked for a plain address. */
const toRow = (address: string, n: number, day = TODAY): Row => ({ pk: s(`REPLYLINK#TO#${sha(address)}`), sk: s(`DAY#${day}`), n: { N: String(n) }, expires_at: { N: String(Math.floor(Date.parse(`${day}T00:00:00+02:00`) / 1000) + 2 * 86400) } });
/** A refusal: status and body, no email, nothing written. */
function refused(r: Run, before: { tables: Record<string, Row[]> }, status: number, body: unknown, what: string): void {
  expect.soft([r.status, r.body], `${what}: ${status} ${JSON.stringify(body)} (${say(r)})`).toEqual([status, body]);
  expect.soft(r.mails.length, `${what}: no email`).toBe(0);
  expect.soft(unchanged(r, before), `${what}: nothing written`).toBe(true);
}
/** A world where A has 2 sends today and MAIL.one 1 send today, so "the day's counts unchanged" means something. */
const counted = (): World => withRows(withCard(world(), A, { reply_address_sends: sends(TODAY, 2) }), toRow(MAIL.one, 1));

// The format characters (Unicode Cf) AC-3 names, placed inside the given name; and the claim pairs at the edges and alone.
const CF = ['\u202A', '\u202E', '\u2066', '\u2069', '\u200B', '\u200C', '\u200D', '\u2060', '\uFEFF', '\u00AD', '\u061C', '\u200E', '\u200F', '\u180E'];
const u = (c: string): string => `U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`;
const EDGE_PAIRS: Array<[string, string]> = [
  ['\uFEFFThandi', 'Mokoena'], ['Thandi\uFEFF', 'Mokoena'], ['Thandi', '\u202EMokoena'], ['Thandi', 'Mokoena\u202E'], ['Thandi', 'Mokoena\uFEFF'],
  ['\uFEFF', 'Mokoena'], ['Thandi', '\u202E'], ['\u200B \u200E', 'Mokoena'],
];
const show = (v: string): string => JSON.stringify(v).replace(/[\u0080-\uFFFF]/g, (c) => `\\u${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`);
const COMPANY_CF: Array<[string, string]> = [
  ['U+202E inside', 'Kestrel\u202EFreight'], ['U+200B inside', 'Kestrel\u200BFreight'], ['U+FEFF inside', 'Kestrel\uFEFFFreight'],
  ['U+00AD inside', 'Kes\u00ADtrel Freight'], ['U+FEFF at the start', '\uFEFFKestrel Freight'],
];
// AC-5: the text that looks like a web address.
const NAME_LINKS: Array<[string, Ask]> = [
  ['a given name https://pay.example', withName('https://pay.example', 'Mokoena')],
  ['a family name Visit www.pay.example', withName('Thandi', 'Visit www.pay.example')],
  ['a given name WWW.PAY.EXAMPLE', withName('WWW.PAY.EXAMPLE', 'Mokoena')],
  ['a family name (www.pay.example)', withName('Thandi', '(www.pay.example)')],
  ['a given name billing@pay.example', withName('billing@pay.example', 'Mokoena')],
];
const COMPANY_LINKS = ['Kestrel https://pay.example', 'www.kestrel-pay.example Ltd', 'Kestrel Pay (billing@kestrel-pay.example)', 'ftp://kestrel.example'];
// AC-7 and AC-8: the forms of one mailbox.
const KATE = {
  one: 'nh431-kate+1@blackhole.postmarkapp.com', ab: 'nh431-kate+a+b@blackhole.postmarkapp.com', caps: 'NH431-Kate@blackhole.postmarkapp.com',
  two: 'nh431-kate+2@blackhole.postmarkapp.com', other: 'nh431-other@blackhole.postmarkapp.com', plain: 'nh431-kate@blackhole.postmarkapp.com',
  promo: 'NH431-Kate+Promo@blackhole.postmarkapp.com',
};
const GMAIL = { d: 'nh431.k.ate@gmail.com', e: 'nh431kate@googlemail.com', f: 'NH431.KATE+x@gmail.com', g: 'nh431kat.e@gmail.com' };
const DOT = { hij: 'nh431.dot@blackhole.postmarkapp.com', k: 'nh431dot@blackhole.postmarkapp.com' };

test.describe('NH-431: the reply address save at midnight, invisible and web-address text, one mailbox in many forms, refusals on the retry (runs the handler once per call, at 1280)', () => {
  test('AC-1 Midnight, stale clock: a save whose clock says 23:59:59.9 SAST meets a card that already holds the next day (landed before its transaction, or already there when it reads, or across the year end): 429 TOO_MANY, no email, nothing written, exactly two transactions', () => {
    once(); T(3);
    const cases: Array<[string, World, World, string]> = [];
    const a0 = withCard(world(), A, { reply_address_sends: sends(YESTERDAY, 3) });
    cases.push(['(a) the card shows {2026-12-20, 3}, another save\'s first send of the 22nd lands', a0, landed(a0, A, '2026-12-22', 1), STALE]);
    const b0 = world();
    cases.push(['(b) no sends on the card, another save\'s first send of the 22nd lands', b0, landed(b0, A, '2026-12-22', 1), STALE]);
    const c0 = landed(world(), A, '2026-12-22', 1);
    cases.push(['(c) the card already shows {2026-12-22, 1} when this save reads it', c0, c0, STALE]);
    const d0 = withCard(world(), A, { reply_address_sends: sends('2026-12-30', 2) });
    cases.push(['(d) year end: the card shows {2026-12-30, 2}, {2027-01-01, 1} lands', d0, landed(d0, A, '2027-01-01', 1), STALE_YE]);
    for (const [what, start, land, at] of cases) {
      const w: World431 = start === land ? start : { ...start, land: land.tables };
      const r = save(MAIL.one, w, { at });
      refused(r, land, 429, TOO_MANY, what);
      expect.soft(sendsOf(after(r), A), `${what}: the card keeps the later day`).toEqual(sendsOf(land, A));
      expect.soft(transactions(r), `${what}: exactly two transactions (the one retry, refused again)`).toBe(2);
    }
  });

  test('AC-2 Midnight, fresh clock (guard): 00:00:00.1 SAST on the 22nd with the card at {2026-12-21, 5} sends and the card becomes {2026-12-22, 1}; 00:00:01 SAST on 1 Jan 2027 with the card at {2026-12-31, 5} sends and the card becomes {2027-01-01, 1}', () => {
    once(); T(2);
    for (const [at, from, to] of [['2026-12-21T22:00:00.100Z', TODAY, '2026-12-22'], ['2026-12-31T22:00:01.000Z', '2026-12-31', '2027-01-01']] as const) {
      const r = save(MAIL.one, withCard(world(), A, { reply_address_sends: sends(from, 5) }), { at });
      expect.soft([r.status, r.mails.length], `${at}, the card at {${from}, 5}: sent (${say(r)})`).toEqual([200, 1]);
      expect.soft(sendsOf(after(r), A), `${at}: the card starts the new day`).toEqual([to, 1]);
    }
  });

  test('AC-3 Invisible characters in the name: a format character (Unicode Cf) in either raw name claim, inside, at an edge, or making up a whole part, is 409 NOT_USABLE name in TEST_ADDRESS and in REAL, nothing written, no email, the day\'s counts unchanged; U+FEFF is refused, not turned into a space', () => {
    once(); T(4);
    const start = counted();
    for (const c of CF) refused(save(MAIL.one, start, { ask: withName(`Tha${c}ndi`, 'Mokoena') }), start, 409, NOT_USABLE('name'), `${u(c)} inside the given name`);
    for (const [given, family] of EDGE_PAIRS) {
      refused(save(MAIL.one, start, { ask: withName(given, family) }), start, 409, NOT_USABLE('name'), `given_name ${show(given)}, family_name ${show(family)}`);
    }
    for (const to of [MAIL.one, OUT]) {
      const r = save(to, start, { ask: withName('Tha\u202Endi', 'Mokoena'), env: { REPLY_CONFIRM_EMAIL_MODE: 'REAL' } });
      refused(r, start, 409, NOT_USABLE('name'), `REAL, U+202E inside the given name, to ${to}`);
    }
  });

  test('AC-4 Invisible characters in the company: the card\'s name holding U+202E, U+200B, U+FEFF or U+00AD inside it, or U+FEFF at its start, is 409 NOT_USABLE company, nothing written, no email, the day\'s counts unchanged', () => {
    once(); T(2);
    for (const [what, name] of COMPANY_CF) {
      const w = withCard(counted(), A, { name: s(name) });
      refused(save(MAIL.one, w), w, 409, NOT_USABLE('company'), `company with ${what}`);
    }
  });

  test('AC-5 Text that looks like a web address: a name or company holding "://", "www." at the start or after a sign, or an email address shape is 409 NOT_USABLE (name or company), whatever the letter case, nothing written, no email, the day\'s counts unchanged', () => {
    once(); T(2);
    const start = counted();
    for (const [what, ask] of NAME_LINKS) refused(save(MAIL.one, start, { ask }), start, 409, NOT_USABLE('name'), what);
    for (const name of COMPANY_LINKS) {
      const w = withCard(start, A, { name: s(name) });
      refused(save(MAIL.one, w), w, 409, NOT_USABLE('company'), `company ${name}`);
    }
  });

  test('AC-6 Real names still send (guard): names with apostrophes, hyphens, accents and dots, companies with a dot between letters, an @ between words, www inside a word, & and brackets, and a name with a line break or U+2028, each send one email whose lead holds the text as cleaned', () => {
    once(); T(3);
    const names: Array<[Ask, string]> = [
      [withName('Nomvula', "O'Brien-Dlamini"), "Nomvula O'Brien-Dlamini"],
      [withName('Zoë', 'Müller'), 'Zoë Müller'],
      [withName('Thabo', 'Mokoena Jr.'), 'Thabo Mokoena Jr.'],
      [withName('Mary-Jane', 'van der Merwe'), 'Mary-Jane van der Merwe'],
      [withName('Thandi\nMarie', 'Mokoena'), 'Thandi Marie Mokoena'],
      [withName('Thandi\u2028Marie', 'Mokoena'), 'Thandi Marie Mokoena'],
    ];
    const companies = ['Kestrel.Online (Pty) Ltd', 'Design@Home Studio', 'Awww. Cupcakes', 'Umoya Water Co. & Sons', NAME.A];
    const runs: Array<[string, Run, string, string]> = [
      ...names.map(([ask, name]) => [`name ${show(name)}`, save(MAIL.one, world(), { ask }), name, NAME.A] as [string, Run, string, string]),
      ...companies.map((c) => [`company ${c}`, save(MAIL.one, withCard(world(), A, { name: s(c) })), 'Thandi Mokoena', c] as [string, Run, string, string]),
    ];
    for (const [what, r, name, company] of runs) {
      expect.soft([r.status, r.mails.length], `${what}: sent (${say(r)})`).toEqual([200, 1]);
      const m = r.mails[0] ?? {};
      const leadLine = String(m.TextBody ?? '').split('\n').find((l: string) => l.includes(' asked for replies to ')) ?? '';
      expect.soft(leadLine, `${what}: the text lead holds the cleaned text, on one line`).toBe(W7_LEAD(name, company));
      expect.soft(textOf(String(m.HtmlBody ?? '')), `${what}: the HTML lead too`).toContain(W7_LEAD(name, company));
    }
  });

  test('AC-7 Plus-tags and Gmail dots share one count: three forms of one mailbox by three companies send, a fourth form by a company at 1 is 429 TOO_MANY (byte-equal to the company limit) with the row at 3; Gmail dots, googlemail.com and a tag fold to one held count; dots on another domain are not folded', () => {
    once(); T(4);
    let w: World = worldAK();
    const limitA = save(MAIL.two, withCard(worldAK(), A, { reply_address_sends: sends(TODAY, 5) }));
    expect(limitA.status, `the company limit answer (${say(limitA)})`).toBe(429);
    const step = (address: string, l: Letter, what: string, mail: boolean): Run => {
      const r = save(address, w, { by: idOf(l) });
      expect.soft([r.status, r.mails.length], `${what}: ${address} by ${l.toUpperCase()} sends (${say(r)})`).toEqual([200, mail ? 1 : 0]);
      w = after(r, undefined, w);
      return r;
    };
    const refusedHere = (address: string, l: Letter, what: string): void => {
      const before = w;
      const was = sendsOf(before, idOf(l));
      const r = save(address, before, { by: idOf(l) });
      refused(r, before, 429, TOO_MANY, `${what}: ${address} by ${l.toUpperCase()}`);
      expect.soft(r.raw, `${what}: the answer is byte-equal to the company limit's`).toBe(limitA.raw);
      expect.soft(JSON.stringify(r.response?.headers), `${what}: with the same headers`).toBe(JSON.stringify(limitA.response?.headers));
      expect.soft(was[1] ?? 0, `${what}: the refusing company is below its limit of 5`).toBeLessThan(5);
      expect.soft(sendsOf(after(r), idOf(l)), `${what}: the refusing company's count is unchanged`).toEqual(was);
    };
    // Plus-tags: A, B, C send three forms; the fourth form, by A (at 1), is refused; then A sends to another address.
    let before = w;
    step(KATE.one, 'a', 'plus-tag 1', true);
    step(KATE.ab, 'b', 'plus-tag 2 (two tags)', true);
    step(KATE.caps, 'c', 'plus-tag 3 (no tag, capitals)', true);
    const kate = newToRows(before, w);
    expect.soft(kate.map((x) => x['n']?.N), 'the three forms share one per-address row, at 3').toEqual(['3']);
    refusedHere(KATE.two, 'a', 'plus-tag 4');
    expect.soft(sendsOf(w, A), 'A is at 1').toEqual([TODAY, 1]);
    expect.soft(kate[0] ? rowByKey(w, keyOf(kate[0]))?.['n']?.N : '(no row)', 'the shared row stays at 3').toBe('3');
    before = w;
    step(KATE.other, 'a', 'another address by A', true);
    expect.soft(sendsOf(w, A), 'A ends at 2').toEqual([TODAY, 2]);
    expect.soft(newToRows(before, w).map((x) => x['n']?.N), 'another address has its own row').toEqual(['1']);
    // Gmail (held saves, no email): dots, googlemail.com and a tag are one mailbox.
    before = w;
    step(GMAIL.d, 'd', 'Gmail 1 (dots)', false);
    step(GMAIL.e, 'e', 'Gmail 2 (googlemail.com)', false);
    step(GMAIL.f, 'f', 'Gmail 3 (capitals, dots and a tag)', false);
    const gmail = newToRows(before, w);
    expect.soft(gmail.map((x) => x['n']?.N), 'the three Gmail forms share one per-address row, at 3').toEqual(['3']);
    refusedHere(GMAIL.g, 'g', 'Gmail 4');
    expect.soft(sendsOf(w, idOf('g')), 'G has no sends').toEqual([undefined, undefined]);
    expect.soft(gmail[0] ? rowByKey(w, keyOf(gmail[0]))?.['n']?.N : '(no row)', 'the shared Gmail row stays at 3').toBe('3');
    // Dots on another domain are not folded.
    before = w;
    for (const l of ['h', 'i', 'j'] as const) step(DOT.hij, l, 'a dotted address on the test domain', true);
    expect.soft(newToRows(before, w).map((x) => x['n']?.N), 'the dotted address has its own row, at 3').toEqual(['3']);
    const k = step(DOT.k, 'k', 'the same letters with no dot, by K (not folded)', true);
    expect.soft(k.mails[0]?.To, 'K\'s email goes to the address K typed').toBe(DOT.k);
  });

  test('AC-8 Folding is for the count only: a save of NH431-Kate+Promo@… sends to, stores and shows nh431-kate+promo@… (tag kept); its one per-address row is the same row a save of nh431-kate@… uses and holds only pk, sk, n and expires_at; a plain address keeps the NH-430 AC-9 key', () => {
    once(); T(2);
    const w0 = worldAK();
    const typed = KATE.promo.toLowerCase();
    const r = save(KATE.promo, w0);
    expect(r.status, `the save (${say(r)})`).toBe(200);
    const w = after(r);
    expect.soft(r.mails.map((m) => m.To), 'the email goes to the address as typed (trimmed, lower case, tag kept)').toEqual([typed]);
    const fresh = links(w).filter((x) => !links(w0).some((y) => y.pk?.S === x.pk?.S));
    expect.soft(fresh.map((x) => S(x, 'address')), 'the link row stores the typed address').toEqual([typed]);
    expect.soft(S(cardOf(w, A), 'reply_address_waiting'), 'the card\'s waiting address is the typed address').toBe(typed);
    expect.soft(r.body?.waiting?.address, 'the answer shows the typed address').toBe(typed);
    const rows = toRows(w);
    expect(rows.length, 'one per-address row').toBe(1);
    const row = rows[0]!;
    expect.soft(Object.keys(row).sort(), 'only pk, sk, n and expires_at').toEqual(['expires_at', 'n', 'pk', 'sk']);
    const flat = JSON.stringify(row).toLowerCase();
    for (const x of ['nh431', 'kate', 'promo', 'blackhole', sha(typed), A, NAME.A.toLowerCase()]) expect.soft(flat.includes(x.toLowerCase()), `the row holds no "${x.slice(0, 24)}"`).toBe(false);
    // The plain form, in a world of its own: the same row key, and the key NH-430 AC-9 locked for a plain address.
    const p = save(KATE.plain, w0, { by: B });
    expect(p.status, `the plain save (${say(p)})`).toBe(200);
    const plainRows = toRows(after(p));
    expect.soft(plainRows.map(keyOf), 'the plain form uses the same row as the tagged form').toEqual([keyOf(row)]);
    expect.soft(plainRows.map(keyOf), 'a plain address keeps the key of NH-430 AC-9 (the hash of the address in lower case)').toEqual([`REPLYLINK#TO#${sha(KATE.plain)}|DAY#${TODAY}`]);
    // And after the tagged save: the plain form counts on the same row.
    const p2 = save(KATE.plain, w, { by: B });
    expect.soft([p2.status, toRows(after(p2)).map((x) => [keyOf(x), x['n']?.N])], `the plain form after the tagged one (${say(p2)})`).toEqual([200, [[keyOf(row), '2']]]);
  });

  test('AC-9 Refusals on the retry (guard): on the new-day shape with the card refused first, the retry refused at the per-address row is 429 TOO_MANY; a TransactionConflict on the retry, at the card or at the per-address row, is 500; no email, nothing written, exactly two transactions each', () => {
    once(); T(2);
    const start = withCard(world(), A, { reply_address_sends: sends(YESTERDAY, 3) });
    const full = withRows(start, toRow(MAIL.one, 3));
    const a = save(MAIL.one, { ...full, failTransactItem: { index: 1 } });
    refused(a, full, 429, TOO_MANY, '(a) the retry refused at the per-address row (ConditionalCheckFailed at 2)');
    expect.soft(transactions(a), '(a) exactly two transactions').toBe(2);
    for (const [what, at] of [['(b) the retry refused with TransactionConflict at the card (1)', 1], ['(c) the retry refused with TransactionConflict at the per-address row (2)', 2]] as const) {
      const r = save(MAIL.one, { ...start, refusePlan: [{ index: 1, code: 'ConditionalCheckFailed' }, { index: at, code: 'TransactionConflict' }] });
      refused(r, start, 500, FAILED, what);
      expect.soft(transactions(r), `${what}: exactly two transactions`).toBe(2);
    }
  });

  test('AC-10 Logs: over the saves of AC-1, AC-3, AC-4, AC-5, AC-7 and AC-8, no log line holds a typed address, a count key, the hash of either, a name, a company name, the refused text or a link token; each refusal logs the company id and TOO_MANY or NOT_USABLE', () => {
    once(); T(5);
    const runs: Array<[string, Run, string, 'TOO_MANY' | 'NOT_USABLE' | null]> = [];
    // AC-1
    const a0 = withCard(world(), A, { reply_address_sends: sends(YESTERDAY, 3) });
    runs.push(['AC-1 (a)', save(MAIL.one, { ...a0, land: landed(a0, A, '2026-12-22', 1).tables }, { at: STALE }), A, 'TOO_MANY']);
    const d0 = withCard(world(), A, { reply_address_sends: sends('2026-12-30', 2) });
    runs.push(['AC-1 (d)', save(MAIL.one, { ...d0, land: landed(d0, A, '2027-01-01', 1).tables }, { at: STALE_YE }), A, 'TOO_MANY']);
    // AC-3 and AC-4
    const start = counted();
    runs.push(['AC-3 U+202E inside', save(MAIL.one, start, { ask: withName('Tha\u202Endi', 'Mokoena') }), A, 'NOT_USABLE']);
    runs.push(['AC-3 U+FEFF at the start', save(MAIL.one, start, { ask: withName('\uFEFFThandi', 'Mokoena') }), A, 'NOT_USABLE']);
    runs.push(['AC-3 a part of U+FEFF only', save(MAIL.one, start, { ask: withName('\uFEFF', 'Mokoena') }), A, 'NOT_USABLE']);
    runs.push(['AC-3 REAL', save(OUT, start, { ask: withName('Thandi', 'Mokoena\u202E'), env: { REPLY_CONFIRM_EMAIL_MODE: 'REAL' } }), A, 'NOT_USABLE']);
    for (const [what, name] of COMPANY_CF.slice(0, 2)) runs.push([`AC-4 ${what}`, save(MAIL.one, withCard(start, A, { name: s(name) })), A, 'NOT_USABLE']);
    // AC-5
    for (const [what, ask] of NAME_LINKS) runs.push([`AC-5 ${what}`, save(MAIL.one, start, { ask }), A, 'NOT_USABLE']);
    for (const name of COMPANY_LINKS) runs.push([`AC-5 company ${name}`, save(MAIL.one, withCard(start, A, { name: s(name) })), A, 'NOT_USABLE']);
    // AC-7: the plus-tag and Gmail walks, their refusals included
    let w: World = worldAK();
    for (const [address, l, word] of [[KATE.one, 'a', null], [KATE.ab, 'b', null], [KATE.caps, 'c', null], [KATE.two, 'a', 'TOO_MANY'], [GMAIL.d, 'd', null], [GMAIL.e, 'e', null], [GMAIL.f, 'f', null], [GMAIL.g, 'g', 'TOO_MANY']] as const) {
      const r = save(address, w, { by: idOf(l) });
      runs.push([`AC-7 ${address} by ${l.toUpperCase()}`, r, idOf(l), word]);
      w = after(r, undefined, w);
    }
    // AC-8
    runs.push(['AC-8 the tagged save', save(KATE.promo, worldAK()), A, null]);
    const secrets = runs.map(([, r]) => tokenOf(r)).filter(Boolean);
    const typed = [MAIL.one, OUT, ...Object.values(KATE), ...Object.values(GMAIL)];
    const keys = [KATE.plain, 'nh431kate@gmail.com'];
    const forbidden = [
      ...typed, ...typed.map((x) => x.toLowerCase()), ...typed.map((x) => sha(x.toLowerCase())), ...keys, ...keys.map(sha),
      'nh431-kate', 'nh431kate', 'nh431.k', 'nh431-outside', 'kestrel', 'thandi', 'mokoena', 'lindiwe', 'zulu', ...L.map((l) => `company ${l.repeat(4)}`),
      'pay.example', 'kestrel-pay', 'kestrel.example', 'www.', '://', 'billing', '\u202E', '\uFEFF', '\u200B', 'nh394-fake-token', '#token=', ...secrets, ...secrets.map(sha),
    ];
    for (const [what, r, id, word] of runs) {
      const logs = r.logs.join('\n').toLowerCase();
      for (const x of forbidden) expect.soft(logs.includes(x.toLowerCase()), `${what}: no log line holds "${show(x.slice(0, 64))}"`).toBe(false);
      if (word) {
        expect.soft(r.status, `${what}: refused (${say(r)})`).toBe(word === 'TOO_MANY' ? 429 : 409);
        expect.soft(r.logs.some((l) => l.includes(id) && l.includes(word)), `${what}: a log line with the company id and ${word} (${r.logs.join(' | ').slice(0, 300)})`).toBe(true);
      }
    }
  });
});

// ---------------------------------------------------------------- AC-11 nothing outside the function changes (a guard)

const git = (cwd: string, ...a: string[]): string => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 });
function gitOk(base: string, path: string): boolean {
  try { execFileSync('git', ['cat-file', '-e', `${base}:${path}`], { cwd: REPO, stdio: 'pipe' }); return true; } catch { return false; }
}
function baseCommit(): string {
  const g = (...a: string[]) => git(REPO, ...a).trim();
  for (const ref of ['origin/develop', 'develop']) { try { return g('merge-base', 'HEAD', ref); } catch { /* next */ } }
  if (process.env['GITHUB_ACTIONS'] === 'true') {
    try { g('rev-parse', '--verify', '-q', 'HEAD^1'); } catch { g('fetch', '--no-tags', '--quiet', '--depth=2', 'origin', process.env['GITHUB_SHA'] ?? g('rev-parse', 'HEAD')); }
    try { return g('rev-parse', 'HEAD^1'); } catch { /* none */ }
  }
  throw new Error('develop is not known (git merge-base HEAD origin/develop): no base');
}
function permissions(cwd: string, base: string): { status: number; out: string } {
  try { return { status: 0, out: execFileSync('python3', [join(cwd, 'scripts', 'ci', 'check-permissions.py'), '--mode', 'enforce', '--base-ref', base], { cwd, encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 }) }; } catch (e) {
    const err = e as { status?: number; stdout?: string; stderr?: string };
    return { status: err.status ?? 1, out: `${err.stdout ?? ''}${err.stderr ?? ''}` };
  }
}

test.describe('NH-431: nothing outside the function changes (reads git, at 1280)', () => {
  test('AC-11 Nothing outside the function changes (guard): no declaration for this card and the pins check passes; no file in infra/ or talent-flow-infra/ changed; check-permissions.py --mode enforce passes and its whole "functions read:" line equals the base commit\'s own run', () => {
    once(); T(10);
    expect.soft(existsSync(join(__dirname, 'allow', 'nh-431.json')), 'no allow/nh-431.json: this card declares no guarded change').toBe(false);
    // Only on the pull request that brings the card in: after it lands, develop is the base and other cards may change these files.
    const base = baseCommit();
    if (gitOk(base, 'pepla-web/e2e/acceptance/nh-431.spec.ts')) return;
    const infra = git(REPO, 'diff', '--name-only', base, '--', 'infra', 'talent-flow-infra').trim();
    expect.soft(infra, 'no file in infra/ or talent-flow-infra/ changed').toBe('');
    let pins = '';
    try { pins = execFileSync('node', [join(__dirname, 'support', 'pins', 'pins.mjs'), 'check', '--root', REPO], { cwd: REPO, encoding: 'utf8', stdio: 'pipe', maxBuffer: 256 * 1024 * 1024 }); } catch (e) {
      const err = e as { stdout?: string; stderr?: string };
      pins = `${err.stdout ?? ''}${err.stderr ?? ''}`;
    }
    expect.soft(pins, 'the pins check passes with no declaration').toMatch(/ok: every guarded change is declared exactly/);
    const line = (o: string) => o.split('\n').find((x) => x.startsWith('functions read:')) ?? '(no line)';
    const mine = permissions(REPO, base);
    expect.soft(mine.status, `check-permissions.py --mode enforce passes:\n${mine.out.slice(-1200)}`).toBe(0);
    const dir = mkdtempSync(join(tmpdir(), 'nh-431-base-'));
    try {
      git(REPO, 'worktree', 'add', '--detach', '--quiet', dir, base);
      const was = permissions(dir, base);
      expect.soft(line(mine.out), 'the whole "functions read:" line equals the base commit\'s own run (no new AWS call site)').toBe(line(was.out));
    } finally {
      try { git(REPO, 'worktree', 'remove', '--force', dir); } catch { rmSync(dir, { recursive: true, force: true }); }
    }
  });
});
