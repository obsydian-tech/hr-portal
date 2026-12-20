import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import {
  A, APP, B, MAIL, NAME, NOW, REPO, ROUTE, TENANTS, after, card, cardOf, claims, rowsOf, sha, tokenOf, world,
  type Ask, type Row, type Run, type World,
} from './support/nh-394/world';
import { run430, type World430 } from './support/nh-430/world';

/**
 * NH-430 (MT-08 follow-up), lock nh-430: three fixes to the reply address save before the confirmation email may go to real addresses.
 * Spec: onboarding-cards/specs/NH-430.md (spec check round 2 passed), AC-1 to AC-13. Card notes (choices beyond the spec's words, the bar):
 * cards/nh-430.md (T-430.x).
 *
 * AC-1 to AC-12 run the real companyReplyAddress handler once per call in a fresh Node process against NH-394's fake AWS and fake Postmark
 * (support/nh-394/, read-only), through the thin runner support/nh-430/world.ts, which also passes the fake's three ways of refusing a
 * transaction. "Another save lands" is the fake's landBeforeTransact: another request's whole write lands between this save's read and its
 * transaction. AC-13 reads git and runs the pins and permission checks on the pull request that brings the card in (a guard).
 * Nothing reaches AWS, Postmark or any AI. They run once, at 1280, before merge. No dev test (spec section 4: NH-394 AC-A14 covers the role).
 * Every company, person and address is invented; the ones that get an email are @blackhole.postmarkapp.com. The clock is Monday
 * 21 Dec 2026 08:00 UTC (10:00 in South Africa) unless a test moves it.
 */
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs the handler or reads git.');
const T = (n = 4) => test.setTimeout(n * 60_000);
const say = (r: Run): string => `${r.status} ${String(r.raw).slice(0, 300)}${r.error ? ` threw ${r.error.name}: ${r.error.message.slice(0, 600)}` : ''}`;
const S = (r: Record<string, any> | undefined, k: string): string | undefined => r?.[k]?.S;
const txt = (w: { tables: Record<string, Row[]> }): string => JSON.stringify(w.tables);
const unchanged = (r: Run, before: { tables: Record<string, Row[]> }): boolean => txt(after(r)) === txt(before);
const transactions = (r: Run): number => r.calls.filter((c) => c.service === 'dynamodb' && c.op === 'TransactWriteItems').length;

// The confirmation email's words (W-394.7, as NH-394 locked them; NH-430 D-430.8 adds no word).
const W7_SUBJECT = 'Confirm your reply address';
const W7_LEAD = (name: string, company: string) => `${name} asked for replies to ${company} emails to come to this address. If that is right, confirm it. If not, ignore this email and nothing changes.`;
const W7_BUTTON = 'Confirm this address';
const TOO_MANY = { error: 'TOO_MANY' };
const NOT_USABLE = (field: 'name' | 'company') => ({ error: 'NOT_USABLE', field });
const FAILED = { error: 'Something went wrong' };

const TODAY = '2026-12-21';
const YESTERDAY = '2026-12-20';
/** A third company, for "across all companies". */
const C = 'ten_cccc0430cccccccccccccccccc';
const SUB_C = '0430c000-0000-4000-8000-00000000c001';
const ADMIN_A_EMAIL = 'thandi.mokoena@kestrel.example';
/** The shared receiving address X, another address Y, and an address outside the test domain (held in TEST_ADDRESS mode). */
const X = 'nh430-shared@blackhole.postmarkapp.com';
const Y = 'nh430-other@blackhole.postmarkapp.com';
const OUT = 'replies@nh430-outside.example';

const sends = (day: string, count: number) => ({ M: { day: { S: day }, count: { N: String(count) } } });
const s = (v: string) => ({ S: v });
/** The same world with a card's fields set (a null value removes the field). */
function withCard(w: World, id: string, over: Record<string, any>): World {
  const t = structuredClone(w.tables);
  const c = t[TENANTS]!.find((x) => x.pk?.S === `TENANT#${id}` && x.sk?.S === 'PROFILE')!;
  for (const [k, v] of Object.entries(over)) { if (v === null) delete c[k]; else c[k] = v; }
  return { tables: t, now: w.now };
}
/** The same world with rows added to the company list. */
const withRows = (w: World, ...rows: Row[]): World => ({ tables: { ...structuredClone(w.tables), [TENANTS]: [...structuredClone(w.tables[TENANTS]!), ...rows] }, now: w.now });
/** Companies A, B and C. */
const world3 = (): World => withRows(world(), card(C), { pk: s(`USER#${SUB_C}`), sk: s(`TENANT#${C}`), tenant_id: s(C), created_at: s('2026-11-16T08:00:00.000Z') });
const toKey = (address: string, day = TODAY) => ({ pk: `REPLYLINK#TO#${sha(address)}`, sk: `DAY#${day}` });
const toRow = (address: string, n: number, day = TODAY): Row => ({ pk: s(toKey(address, day).pk), sk: s(toKey(address, day).sk), n: { N: String(n) }, expires_at: { N: String(Math.floor(Date.parse(`${day}T00:00:00+02:00`) / 1000) + 2 * 86400) } });
/** Another save's write, landed: the card's count set and that save's own link row. */
const otherLink = (n: number): Row => ({ pk: s(`REPLYLINK#${'f'.repeat(63)}${n}`), sk: s('LINK'), tenant_id: s(A), address: s('other-save@blackhole.postmarkapp.com'), expires_at: { N: '1798185600' }, created_at: s(NOW) });
function landed(w: World, id: string, day: string, count: number): World {
  return withRows(withCard(w, id, { reply_address_sends: sends(day, count), reply_address_waiting: s('other-save@blackhole.postmarkapp.com'), reply_address_sent_at: s(NOW), reply_address_link: s(`${'f'.repeat(63)}${count}`) }), otherLink(count));
}

const callerOf = (id: string): Ask => id === A ? { who: 'adminA' } : id === B ? { who: 'adminB' } : { claims: { ...claims('adminB'), sub: SUB_C, tenant_id: C, email: 'admin-c@nh430-c.example', given_name: 'Lindiwe', family_name: 'Zulu' } };
const withName = (given?: string, family?: string): Ask => {
  const c: Record<string, unknown> = { ...claims('adminA') };
  delete c['given_name']; delete c['family_name'];
  if (given !== undefined) c['given_name'] = given;
  if (family !== undefined) c['family_name'] = family;
  return { claims: c };
};
/** One save of `address` by company `id`'s Administrator (A unless named), at `w`'s clock or `at`. */
function save(address: string, w: World430, o: { by?: string; ask?: Ask; env?: Record<string, string | undefined>; at?: string } = {}): Run {
  return run430(ROUTE.put, { body: { address }, ...(o.ask ?? callerOf(o.by ?? A)) }, o.at ? { ...w, now: o.at } : w, o.env ?? {});
}
const countOf = (w: { tables: Record<string, Row[]> }, id: string): number | undefined => {
  const m = cardOf(w, id)?.['reply_address_sends']?.M;
  return m ? Number(m.count?.N) : undefined;
};
const dayOf = (w: { tables: Record<string, Row[]> }, id: string): string | undefined => cardOf(w, id)?.['reply_address_sends']?.M?.day?.S;
const links = (w: { tables: Record<string, Row[]> }): Row[] => rowsOf(w).filter((x) => String(x.pk?.S ?? '').startsWith('REPLYLINK#') && x.sk?.S === 'LINK');
const toRows = (w: { tables: Record<string, Row[]> }): Row[] => rowsOf(w).filter((x) => String(x.pk?.S ?? '').startsWith('REPLYLINK#TO#'));
const nOf = (w: { tables: Record<string, Row[]> }, address: string, day = TODAY): number | undefined => {
  const k = toKey(address, day);
  const r = rowsOf(w).find((x) => x.pk?.S === k.pk && x.sk?.S === k.sk);
  return r ? Number(r['n']?.N) : undefined;
};
const textOf = (html: string) => html.replace(/<head>[\s\S]*?<\/head>/i, ' ').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
const bodies = (r: Run): string => r.mails.map((m) => `${m.Subject}\n${m.TextBody}\n${m.HtmlBody}`).join('\n');
/** A refusal: status and body, no email, nothing written. */
function refused(r: Run, before: { tables: Record<string, Row[]> }, status: number, body: unknown, what: string): void {
  expect.soft([r.status, r.body], `${what}: ${status} ${JSON.stringify(body)} (${say(r)})`).toEqual([status, body]);
  expect.soft(r.mails.length, `${what}: no email`).toBe(0);
  expect.soft(unchanged(r, before), `${what}: nothing written`).toBe(true);
}

test.describe('NH-430: the reply address save, its limits, the name in the email and the words check (runs the handler once per call, at 1280)', () => {
  test('AC-1 Two at once, over the limit: the card shows 4 sends today and another save makes it 5 before this save\'s transaction: 429 TOO_MANY, no email, nothing written; a card refusal on today\'s count is not tried again', () => {
    once(); T(3);
    const start = withCard(world(), A, { reply_address_sends: sends(TODAY, 4) });
    const land = landed(start, A, TODAY, 5);
    const r = save(MAIL.one, { ...start, land: land.tables });
    refused(r, land, 429, TOO_MANY, 'the save that lost the race');
    expect.soft(countOf(after(r), A), 'the count stays 5').toBe(5);
    // The card's own condition refused (today's shape): answered 429 at once, no second try.
    const two = withCard(world(), A, { reply_address_sends: sends(TODAY, 2) });
    const r2 = save(MAIL.one, { ...two, failTransactItem: { index: 1 } });
    refused(r2, two, 429, TOO_MANY, 'the card refused in the transaction (today\'s count)');
    expect.soft(transactions(r2), 'one transaction, no retry on today\'s count').toBe(1);
  });

  test('AC-2 Two at once, under the limit: the card shows 2 today and another save lands making it 3: 200, one email, one new link row, and the count is 4', () => {
    once(); T(3);
    const start = withCard(world(), A, { reply_address_sends: sends(TODAY, 2) });
    const land = landed(start, A, TODAY, 3);
    const r = save(MAIL.one, { ...start, land: land.tables });
    expect(r.status, `the save (${say(r)})`).toBe(200);
    expect.soft(r.mails.length, 'one email').toBe(1);
    const w = after(r);
    expect.soft(links(w).length - links(land).length, 'one new link row').toBe(1);
    expect.soft([dayOf(w, A), countOf(w, A)], 'the card counts both saves: 4 today').toEqual([TODAY, 4]);
    expect.soft(S(cardOf(w, A), 'reply_address_waiting'), 'this save\'s address is the waiting one').toBe(MAIL.one);
  });

  test('AC-3 Two at once at the start of a day: the card shows yesterday\'s sends and another save\'s first send of today lands: 200, one email, one new link row, count 2; with a landed count of 5: 429, nothing written; a second refusal after the one retry is 429 (two transactions at most) and an unreadable one is 500', () => {
    once(); T(4);
    for (const [what, before] of [['yesterday\'s sends on the card', withCard(world(), A, { reply_address_sends: sends(YESTERDAY, 5) })], ['no sends on the card', world()]] as const) {
      const land = landed(before, A, TODAY, 1);
      const r = save(MAIL.one, { ...before, land: land.tables });
      expect.soft(r.status, `${what}, another first send of today landed: 200 (${say(r)})`).toBe(200);
      expect.soft(r.mails.length, `${what}: one email`).toBe(1);
      const w = after(r);
      expect.soft(links(w).length - links(land).length, `${what}: one new link row`).toBe(1);
      expect.soft([dayOf(w, A), countOf(w, A)], `${what}: count 2 today, not reset to 1`).toEqual([TODAY, 2]);
      expect.soft(nOf(w, MAIL.one), `${what}: the address counted once`).toBe(1);
    }
    const start = withCard(world(), A, { reply_address_sends: sends(YESTERDAY, 3) });
    const five = landed(start, A, TODAY, 5);
    const r5 = save(MAIL.one, { ...start, land: five.tables });
    refused(r5, five, 429, TOO_MANY, 'another save landed today\'s fifth');
    expect.soft(countOf(after(r5), A), 'the count stays 5').toBe(5);
    // The retry is bounded: the card refused twice on the new-day shape is 429 after exactly two transactions.
    const twice = save(MAIL.one, { ...start, failTransactItem: { index: 1, times: 2 } });
    refused(twice, start, 429, TOO_MANY, 'the card refused twice on the new-day shape');
    expect.soft(transactions(twice), 'two transactions: one retry, no more').toBe(2);
    // A second refusal follows the same rule: one that cannot be read is 500, no email.
    const land1 = landed(start, A, TODAY, 1);
    const odd = save(MAIL.one, { ...start, land: land1.tables, fail: { service: 'dynamodb', ops: ['TransactWriteItems'], nth: 2, name: 'TransactionCanceledException', message: 'Transaction cancelled' } });
    refused(odd, land1, 500, FAILED, 'the retry refused with no reasons');
  });

  test('AC-4 Other refusals are not 429: the link row (0) or history row (3) refused, TransactionConflict at the card or the per-address row, the card and the per-address row together, a reasons list of the wrong length or none, any other error: 500 Something went wrong, no email, nothing written', () => {
    once(); T(4);
    const today = withCard(world(), A, { reply_address_sends: sends(TODAY, 2) });
    const fresh = world();
    const cases: Array<[string, World430, World]> = [
      ['the link row refused (position 0)', { ...today, failTransactItem: { index: 0 } }, today],
      ['the history row refused (position 3)', { ...today, failTransactItem: { index: 3 } }, today],
      ['TransactionConflict at the card (position 1)', { ...today, cancelTransactItem: { index: 1, code: 'TransactionConflict' } }, today],
      ['TransactionConflict at the card on the new-day shape', { ...fresh, cancelTransactItem: { index: 1, code: 'TransactionConflict' } }, fresh],
      ['TransactionConflict at the per-address row (position 2)', { ...today, cancelTransactItem: { index: 2, code: 'TransactionConflict' } }, today],
      ['the card and the per-address row refused together', { ...today, cancelUnreadable: { reasons: ['None', 'ConditionalCheckFailed', 'ConditionalCheckFailed', 'None'] } }, today],
      ['a reasons list of three', { ...today, cancelUnreadable: { reasons: ['None', 'ConditionalCheckFailed', 'None'] } }, today],
      ['a reasons list of five', { ...today, cancelUnreadable: { reasons: ['None', 'ConditionalCheckFailed', 'None', 'None', 'None'] } }, today],
      ['no reasons list', { ...today, cancelUnreadable: {} }, today],
      ['another error on the transaction', { ...today, fail: { service: 'dynamodb', ops: ['TransactWriteItems'], message: 'the table is not answering' } }, today],
    ];
    for (const [what, w, before] of cases) refused(save(MAIL.one, w), before, 500, FAILED, what);
  });

  test('AC-5 No name: a sign-in with no given or family name, or only white space, is 409 NOT_USABLE name in TEST_ADDRESS and in REAL, nothing written, no email; a given name alone sends with that name in the lead; no email ever holds the Administrator\'s own address', () => {
    once(); T(4);
    const start = withCard(world(), A, { reply_address_sends: sends(TODAY, 2) });
    const mails: Run[] = [];
    for (const mode of ['TEST_ADDRESS', 'REAL']) {
      for (const [what, ask] of [['no names', withName()], ['white space only', withName('   ', '\t\n ')], ['empty names', withName('', '')]] as const) {
        for (const to of mode === 'REAL' ? [MAIL.one, OUT] : [MAIL.one]) {
          const r = save(to, start, { ask, env: { REPLY_CONFIRM_EMAIL_MODE: mode } });
          refused(r, start, 409, NOT_USABLE('name'), `${mode}, ${what}, to ${to}`);
          mails.push(r);
        }
      }
    }
    for (const mode of ['TEST_ADDRESS', 'REAL']) {
      const r = save(MAIL.one, start, { ask: withName('Thandi'), env: { REPLY_CONFIRM_EMAIL_MODE: mode } });
      expect.soft([r.status, r.mails.length], `${mode}, a given name only: sent (${say(r)})`).toEqual([200, 1]);
      const m = r.mails[0] ?? {};
      expect.soft(String(m.TextBody ?? '').replace(/\s+/g, ' '), `${mode}: the text lead names Thandi alone`).toContain(W7_LEAD('Thandi', NAME.A));
      expect.soft(textOf(String(m.HtmlBody ?? '')), `${mode}: the HTML lead names Thandi alone`).toContain(W7_LEAD('Thandi', NAME.A));
      mails.push(r);
    }
    mails.push(save(OUT, start, { env: { REPLY_CONFIRM_EMAIL_MODE: 'REAL' } }));
    expect.soft(mails.at(-1)!.mails.length, 'REAL, full name, outside address: sent').toBe(1);
    for (const r of mails) expect.soft(bodies(r).toLowerCase().includes(ADMIN_A_EMAIL), 'no email (subject, text or HTML) holds the Administrator\'s own address').toBe(false);
  });

  test('AC-6 Name and company length: a name of 121 characters after trimming and collapsing sends and 122 is 409 NOT_USABLE name; a company of 100 sends and 101, empty or missing is 409 NOT_USABLE company; a line break or tab becomes one space; a C0 (\\u0007) or C1 (\\u0090) control character is refused; every refusal writes nothing and sends nothing', () => {
    once(); T(5);
    const start = world();
    const G60 = 'G'.repeat(60), F60 = 'F'.repeat(60);
    const sends121: Array<[string, Ask, string]> = [
      ['60 + 60 with spaces round it', withName(`  ${G60} `, ` ${F60}  `), `${G60} ${F60}`],
      ['80 + 40 (the cap is on the whole name)', withName('G'.repeat(80), 'F'.repeat(40)), `${'G'.repeat(80)} ${'F'.repeat(40)}`],
      ['60 + 60 with line breaks and tabs round them (collapsed before the cap)', withName(`${G60}\n\n\t`, `\r\n  ${F60}`), `${G60} ${F60}`],
      ['a line break and a tab inside', withName('Thandi\nMarie', 'Mo\tkoena'), 'Thandi Marie Mo koena'],
    ];
    for (const [what, ask, name] of sends121) {
      const r = save(MAIL.one, start, { ask });
      expect.soft([r.status, r.mails.length], `name ${what}: sent (${say(r)})`).toEqual([200, 1]);
      const m = r.mails[0] ?? {};
      const leadLine = String(m.TextBody ?? '').split('\n').find((l: string) => l.includes(' asked for replies to ')) ?? '';
      expect.soft(leadLine, `name ${what}: the lead line holds the cleaned name, on one line`).toBe(W7_LEAD(name, NAME.A));
      expect.soft(textOf(String(m.HtmlBody ?? '')), `name ${what}: the HTML lead too`).toContain(W7_LEAD(name, NAME.A));
    }
    const nameRefused: Array<[string, Ask]> = [
      ['122 characters (61 + 60)', withName('G'.repeat(61), F60)],
      ['122 characters (122 + none)', withName('G'.repeat(122))],
      ['a C0 control character (\\u0007)', withName('Tha\u0007ndi', 'Mokoena')],
      ['a C1 control character (\\u0090)', withName('Thandi', 'Mo\u0090koena')],
    ];
    for (const [what, ask] of nameRefused) refused(save(MAIL.one, start, { ask }), start, 409, NOT_USABLE('name'), `name ${what}`);
    const K100 = 'K'.repeat(100);
    for (const [what, name, shown] of [['100 characters', K100, K100], ['100 characters with spaces round it', `  ${K100}  `, K100], ['a line break inside', 'Kestrel\nFreight', 'Kestrel Freight']] as const) {
      const w = withCard(start, A, { name: s(name) });
      const r = save(MAIL.one, w);
      expect.soft([r.status, r.mails.length], `company ${what}: sent (${say(r)})`).toEqual([200, 1]);
      expect.soft(String(r.mails[0]?.TextBody ?? '').split('\n'), `company ${what}: the lead line holds the cleaned company`).toContain(W7_LEAD('Thandi Mokoena', shown));
    }
    for (const [what, name] of [['101 characters', s('K'.repeat(101))], ['empty', s('')], ['white space only', s('   ')], ['missing', null], ['a C0 control character', s('Kestrel\u0007 Freight')]] as const) {
      const w = withCard(start, A, { name });
      refused(save(MAIL.one, w), w, 409, NOT_USABLE('company'), `company ${what}`);
    }
  });

  test('AC-7 Per address, across companies: A sends to X twice and B once (all 200); the fourth send to X that day, by A, B or a third company, is 429 TOO_MANY byte-equal to the company limit, no email, nothing written; the same company then sends to Y; X in capitals or with spaces counts as X; held test-mode saves count', () => {
    once(); T(5);
    const w0 = world3();
    const r1 = save(X, w0);
    expect(r1.status, `A to X (${say(r1)})`).toBe(200);
    const r2 = save(`  ${X.toUpperCase()} `, after(r1));
    expect(r2.status, `A to X in capitals with spaces (${say(r2)})`).toBe(200);
    const r3 = save(X, after(r2), { by: B });
    expect(r3.status, `B to X (${say(r3)})`).toBe(200);
    const w3 = after(r3);
    const limitA = save(Y, withCard(w0, A, { reply_address_sends: sends(TODAY, 5) }));
    expect(limitA.status, `the company limit answer (${say(limitA)})`).toBe(429);
    for (const by of [A, B, C]) {
      const r = save(by === B ? `${X.toUpperCase()}` : X, w3, { by });
      refused(r, w3, 429, TOO_MANY, `the fourth send to X, by ${by}`);
      expect.soft(r.raw, `by ${by}: the answer is byte-equal to the company limit's`).toBe(limitA.raw);
      expect.soft(JSON.stringify(r.response?.headers), `by ${by}: with the same headers`).toBe(JSON.stringify(limitA.response?.headers));
    }
    const y = save(Y, w3);
    expect.soft([y.status, y.mails.length, y.mails[0]?.To], `A then sends to Y (${say(y)})`).toEqual([200, 1, Y]);
    // Held saves (an address outside the test domain, TEST_ADDRESS mode) count too.
    let w: World = world3();
    for (const by of [A, B, C]) {
      const r = save(OUT, w, { by });
      expect.soft([r.status, r.mails.length], `held save to the outside address by ${by}`).toEqual([200, 0]);
      w = after(r);
    }
    refused(save(OUT, w, { by: A }), w, 429, TOO_MANY, 'the fourth held save to the outside address');
  });

  test('AC-8 Per-address day: after X\'s third send at 23:30 in South Africa, a send at 23:45 is 429 and one at 00:30 the next South African day is 200', () => {
    once(); T(3);
    let w: World = world3();
    for (const [by, at] of [[A, '2026-12-21T19:00:00.000Z'], [B, '2026-12-21T20:00:00.000Z'], [C, '2026-12-21T21:30:00.000Z']] as const) {
      const r = save(X, w, { by, at });
      expect(r.status, `send to X by ${by} at ${at} (${say(r)})`).toBe(200);
      w = { tables: after(r).tables, now: at };
    }
    refused(save(X, w, { at: '2026-12-21T21:45:00.000Z' }), w, 429, TOO_MANY, '23:45 in South Africa, the same day');
    const next = save(X, w, { at: '2026-12-21T22:30:00.000Z' });
    expect.soft([next.status, next.mails.length], `00:30 in South Africa the next day: sent (${say(next)})`).toEqual([200, 1]);
  });

  test('AC-9 Per-address row: one send to X makes one row REPLYLINK#TO#<sha256 hex of x in lower case> / DAY#<South African day> holding only pk, sk, n (1) and expires_at (a Number, 24 hours after the end of that day up to 3 days after the send); nothing in it holds the address, a company id or a name; a row landed at 3 between read and transaction gives 429, nothing written', () => {
    once(); T(3);
    const w0 = world3();
    const r = save(`  ${X.toUpperCase().replace('@BLACKHOLE', '@Blackhole')} `, w0);
    expect(r.status, `the save (${say(r)})`).toBe(200);
    const w = after(r);
    const rows = toRows(w);
    expect(rows.length, 'one per-address row').toBe(1);
    const row = rows[0]!;
    expect.soft([S(row, 'pk'), S(row, 'sk')], 'keyed by the hash of the address in lower case and the South African day').toEqual([`REPLYLINK#TO#${sha(X)}`, `DAY#${TODAY}`]);
    expect.soft(Object.keys(row).sort(), 'only pk, sk, n and expires_at').toEqual(['expires_at', 'n', 'pk', 'sk']);
    expect.soft(row['n'], 'n is the Number 1').toEqual({ N: '1' });
    expect.soft(typeof row['expires_at']?.N, 'expires_at is a Number (the table\'s time-to-live removes it)').toBe('string');
    const exp = Number(row['expires_at']?.N);
    const endOfDay = Date.parse('2026-12-22T00:00:00+02:00') / 1000;
    expect.soft(exp >= endOfDay + 86400 && exp <= Date.parse(NOW) / 1000 + 3 * 86400, `expires_at ${exp} is from 24 hours after the end of ${TODAY} (SAST) to 3 days after the send`).toBe(true);
    const flat = JSON.stringify(row).toLowerCase();
    for (const x of [X, 'nh430-shared', A, B, C, NAME.A.toLowerCase(), 'thandi', 'mokoena', ADMIN_A_EMAIL]) expect.soft(flat.includes(x.toLowerCase()), `the row holds no "${x}"`).toBe(false);
    const r2 = save(X, w, { by: B });
    expect.soft([r2.status, toRows(after(r2)).length, nOf(after(r2), X)], 'a second send to X counts on the same row').toEqual([200, 1, 2]);
    const late = save(X, w0, { at: '2026-12-21T22:30:00.000Z' });
    expect.soft(toRows(after(late)).map((x) => S(x, 'sk')), '00:30 in South Africa on the 22nd is that day\'s row').toEqual(['DAY#2026-12-22']);
    const land = withRows(w0, toRow(X, 3));
    const rl = save(X, { ...w0, land: land.tables });
    refused(rl, land, 429, TOO_MANY, 'a per-address row at 3 landed between read and transaction');
    expect.soft(transactions(rl), 'one transaction: a per-address refusal is not tried again').toBe(1);
  });

  test('AC-10 A save refused by either limit leaves both counts as they were (early or in the transaction); a failed email after the write leaves both counted', () => {
    once(); T(4);
    const w0 = world3();
    const atFive = withRows(withCard(w0, A, { reply_address_sends: sends(TODAY, 5) }), toRow(X, 1));
    const a = save(X, atFive);
    refused(a, atFive, 429, TOO_MANY, 'company limit (early)');
    expect.soft(nOf(after(a), X), 'company limit (early): X\'s count stays 1').toBe(1);
    const atFour = withRows(withCard(w0, A, { reply_address_sends: sends(TODAY, 4) }), toRow(X, 1));
    const landFive = landed(atFour, A, TODAY, 5);
    const b = save(X, { ...atFour, land: landFive.tables });
    refused(b, landFive, 429, TOO_MANY, 'company limit (in the transaction)');
    expect.soft(nOf(after(b), X), 'company limit (in the transaction): X\'s count stays 1').toBe(1);
    const xFull = withRows(withCard(w0, A, { reply_address_sends: sends(TODAY, 2) }), toRow(X, 3));
    const c = save(X, xFull);
    refused(c, xFull, 429, TOO_MANY, 'address limit (early or in the transaction)');
    expect.soft(countOf(after(c), A), 'address limit: A\'s count stays 2').toBe(2);
    const two = withCard(w0, A, { reply_address_sends: sends(TODAY, 2) });
    const landX = withRows(two, toRow(X, 3));
    const d = save(X, { ...two, land: landX.tables });
    refused(d, landX, 429, TOO_MANY, 'address limit (landed in the transaction)');
    expect.soft(countOf(after(d), A), 'address limit (landed): A\'s count stays 2').toBe(2);
    const e = save(X, { ...two, postmarkFail: true });
    expect.soft([e.status, e.body], `the email fails after the write (${say(e)})`).toEqual([500, FAILED]);
    expect.soft([countOf(after(e), A), nOf(after(e), X)], 'both counts used: A 3, X 1').toEqual([3, 1]);
  });

  test('AC-11 Words check: the text part has "Confirm this address" on its own line with no colon, then the link; the HTML title is "Confirm your reply address" and not the company name; subject, heading, lead and button are exactly W-394.7, with no word added', () => {
    once(); T(2);
    const r = save(MAIL.one, world());
    expect(r.mails.length, `one email (${say(r)})`).toBe(1);
    const m = r.mails[0]!;
    const token = tokenOf(r);
    expect(token, 'the link').toMatch(/^[A-Za-z0-9_-]{43}$/);
    const link = `${APP}/reply-address#token=${token}`;
    const lead = W7_LEAD('Thandi Mokoena', NAME.A);
    const lines = String(m.TextBody ?? '').split('\n').map((l: string) => l.trimEnd());
    const at = lines.indexOf(W7_BUTTON);
    expect.soft(at, `"${W7_BUTTON}" on a line of its own (${JSON.stringify(lines)})`).toBeGreaterThanOrEqual(0);
    expect.soft(lines[at + 1], 'then the link on the next line').toBe(link);
    expect.soft(lines.some((l: string) => /^Confirm this address\s*:/.test(l)), 'no colon after the button words').toBe(false);
    expect.soft(String(m.TextBody ?? '').replace(/\s+/g, ' ').trim(), 'the text part is the heading, the lead, the button words and the link, nothing else').toBe(`${W7_SUBJECT} ${lead} ${W7_BUTTON} ${link}`);
    const html = String(m.HtmlBody ?? '');
    const title = /<title>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '(none)';
    expect.soft(title.trim(), 'the HTML title is the subject').toBe(W7_SUBJECT);
    expect.soft(title.includes(NAME.A) || title.includes('Kestrel'), 'the company name is not in the title').toBe(false);
    expect.soft(m.Subject, 'subject W-394.7').toBe(W7_SUBJECT);
    expect.soft(textOf(/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] ?? ''), 'heading W-394.7').toBe(W7_SUBJECT);
    expect.soft(textOf(new RegExp(`<a [^>]*href="${link.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*>([\\s\\S]*?)</a>`).exec(html)?.[1] ?? ''), 'the button W-394.7, on the link').toBe(W7_BUTTON);
    expect.soft(textOf(html), 'the HTML body says the heading, the lead and the button, nothing else').toBe(`${W7_SUBJECT} ${lead} ${W7_BUTTON}`);
  });

  test('AC-12 Logs: over the saves, refusals and limits of AC-1 to AC-9, no log line holds an address, the hash of an address, a name or a secret; each refusal logs the company id and TOO_MANY or NOT_USABLE', () => {
    once(); T(5);
    const w0 = world3();
    const today = (n: number) => withCard(w0, A, { reply_address_sends: sends(TODAY, n) });
    const runs: Array<[string, Run, 'TOO_MANY' | 'NOT_USABLE' | null]> = [];
    runs.push(['save', save(X, w0), null]);
    runs.push(['held save', save(OUT, w0), null]);
    runs.push(['company limit (early)', save(X, today(5)), 'TOO_MANY']);
    runs.push(['company limit (landed)', save(X, { ...today(4), land: landed(today(4), A, TODAY, 5).tables }), 'TOO_MANY']);
    const yday = withCard(w0, A, { reply_address_sends: sends(YESTERDAY, 2) });
    runs.push(['new day, landed 5', save(X, { ...yday, land: landed(yday, A, TODAY, 5).tables }), 'TOO_MANY']);
    runs.push(['new day refused twice', save(X, { ...yday, failTransactItem: { index: 1, times: 2 } }), 'TOO_MANY']);
    runs.push(['address limit (early)', save(X, withRows(w0, toRow(X, 3))), 'TOO_MANY']);
    runs.push(['address limit (landed)', save(X, { ...w0, land: withRows(w0, toRow(X, 3)).tables }), 'TOO_MANY']);
    runs.push(['held address limit', save(OUT, withRows(w0, toRow(OUT, 3))), 'TOO_MANY']);
    runs.push(['no name', save(X, w0, { ask: withName() }), 'NOT_USABLE']);
    runs.push(['no name, REAL', save(OUT, w0, { ask: withName(' ', ' '), env: { REPLY_CONFIRM_EMAIL_MODE: 'REAL' } }), 'NOT_USABLE']);
    runs.push(['name too long', save(X, w0, { ask: withName('Thandi'.repeat(12), 'Mokoena'.repeat(8)) }), 'NOT_USABLE']);
    runs.push(['name with a control character', save(X, w0, { ask: withName('Thandi\u0007', 'Mokoena') }), 'NOT_USABLE']);
    runs.push(['company too long', save(X, withCard(w0, A, { name: s(`${NAME.A} `.repeat(5)) })), 'NOT_USABLE']);
    runs.push(['company missing', save(X, withCard(w0, A, { name: null })), 'NOT_USABLE']);
    runs.push(['history row refused', save(X, { ...w0, failTransactItem: { index: 3 } }), null]);
    runs.push(['the next day', save(X, withRows(w0, toRow(X, 3, YESTERDAY)), { at: '2026-12-21T22:30:00.000Z' }), null]);
    const secrets = runs.map(([, r]) => tokenOf(r)).filter(Boolean);
    const forbidden = [X, X.toUpperCase(), 'nh430-shared', sha(X), OUT, 'nh430-outside', sha(OUT), ADMIN_A_EMAIL, 'thandi', 'mokoena', 'nh394-fake-token', '#token=', ...secrets, ...secrets.map(sha)];
    for (const [what, r, word] of runs) {
      const logs = r.logs.join('\n').toLowerCase();
      for (const x of forbidden) expect.soft(logs.includes(x.toLowerCase()), `${what}: no log line holds "${x.slice(0, 64)}"`).toBe(false);
      if (word) {
        expect.soft(r.status, `${what}: refused (${say(r)})`).toBe(word === 'TOO_MANY' ? 429 : 409);
        expect.soft(r.logs.some((l) => l.includes(A) && l.includes(word)), `${what}: a log line with the company id and ${word} (${r.logs.join(' | ').slice(0, 300)})`).toBe(true);
      }
    }
  });
});

// ---------------------------------------------------------------- AC-13 nothing outside the function changes (a guard)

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

test.describe('NH-430: nothing outside the function changes (reads git, at 1280)', () => {
  test('AC-13 Nothing outside the function changes: no declaration for this card and the pins check passes; no file in infra/ or talent-flow-infra/ changed (no IAM, key, route, setting or table item); the whole "functions read:" line of the permission check equals develop\'s', () => {
    once(); T(10);
    expect.soft(existsSync(join(__dirname, 'allow', 'nh-430.json')), 'no allow/nh-430.json: this card declares no guarded change').toBe(false);
    // Only on the pull request that brings the card in: after it lands, develop is the base and other cards may change these files.
    const base = baseCommit();
    if (gitOk(base, 'pepla-web/e2e/acceptance/nh-430.spec.ts')) return;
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
    const dir = mkdtempSync(join(tmpdir(), 'nh-430-base-'));
    try {
      git(REPO, 'worktree', 'add', '--detach', '--quiet', dir, base);
      const was = permissions(dir, base);
      expect.soft(line(mine.out), 'the whole "functions read:" line equals develop\'s (no new AWS call site)').toBe(line(was.out));
    } finally {
      try { git(REPO, 'worktree', 'remove', '--force', dir); } catch { rmSync(dir, { recursive: true, force: true }); }
    }
  });
});
