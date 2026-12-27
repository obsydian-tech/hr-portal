import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { load as yamlLoad } from 'js-yaml';
import { REPO, blocks, stripComments, tfFiles } from './support/infra-harness';
import { ON_DEV, expect, test } from './support/fixtures';
import { forgetSignIn } from './support/sign-in-again';
import {
  A, ADMIN_FN, APP, B, ENV, LINK_FN, LOGO_BASE, LOGO_ID, MAIL, NAME, NOW, PAUSED, REPLY_FIELDS, ROUTE, SENDER, SUB, TENANTS,
  after, awsCalls, call, card, cardOf, cardRest, confirmedWith, historyOf, linkRows, madeUp, otherRows, put, sha, tokenOf, waitingWith, withStatus, world, writes,
  later, type Run, type Who, type World,
} from './support/nh-394/world';

/**
 * NH-394 (MT-08) step A, lock nh-394: the company's reply address on the server. Spec: onboarding-cards/specs/NH-394.md section 5 step A,
 * AC-A1 to AC-A14 (spec check round 2 passed with three text fixes, applied). Contract the tests pin beyond the spec's words: cards/nh-394.md
 * (T-394A.x).
 *
 * AC-A1 to AC-A12 run the real companyReplyAddress and confirmReplyAddress handlers (and, in AC-A5, the real getCompanyModules "my company"
 * read) once per call in a fresh Node process against a fake AWS and a fake Postmark that records every message (support/nh-394/world.ts).
 * AC-A13 reads the Terraform, the API description, the walk rows, the seed and the packages, and runs the pins and permission checks on the
 * pull request that brings the card in. Nothing reaches AWS, Postmark or any AI. They run once, at 1280, before merge.
 * AC-A14 is the one dev test (the real roles, the encrypted company list and the public route), once per dev run at desktop, on the walk
 * company C; it ends with no reply address.
 * Every address is invented; the ones that get an email are @blackhole.postmarkapp.com. The clock is 21 Dec 2026 08:00 UTC unless moved.
 */
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs handlers or reads files.');
const T = (n = 4) => test.setTimeout(n * 60_000);
const say = (r: Run): string => `${r.status} ${String(r.raw).slice(0, 300)}${r.error ? ` threw ${r.error.name}: ${r.error.message.slice(0, 600)}` : ''}`;
const ops = (r: Run) => awsCalls(r).map((c) => `${c.service}:${c.op}`);
const same = (a: World, b: World) => JSON.stringify(a.tables) === JSON.stringify(b.tables);
const S = (r: Record<string, any> | undefined, k: string): string | undefined => r?.[k]?.S;

// The confirmation email's words (W-394.7, journey 10 step 2, to confirm by Iggie: sent only to test addresses until he says yes).
const W7_SUBJECT = 'Confirm your reply address';
const W7_LEAD = (name: string, company: string) => `${name} asked for replies to ${company} emails to come to this address. If that is right, confirm it. If not, ignore this email and nothing changes.`;
const W7_BUTTON = 'Confirm this address';
const SEVEN_DAYS = 7 * 24 * 60 * 60;
const LINK = new RegExp(`^${APP.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/reply-address#token=[A-Za-z0-9_-]{43}$`);
const textOf = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
const GET_SHAPE = (confirmed: { address: string; at: string } | null, waiting: { address: string; sent_at: string } | null) => ({ confirmed, waiting });

test.describe('NH-394 step A: the reply address server (runs the handlers once per call, at 1280)', () => {
  test('AC-A1 Save sends one link: 200; the card holds the address (trimmed, lower case) as waiting with sent_at; one link row REPLYLINK#<sha256 of the secret> / LINK with company A and expires_at 7 days on, no secret stored; one email to that address holding the link, in the W-394.7 words; one history row with no address; every other card field byte-equal', () => {
    once(); T(3);
    const start = world();
    const r = put(`  ${MAIL.one.toUpperCase().replace('@BLACKHOLE', '@Blackhole')} `, start);
    expect(r.status, `the save (${say(r)})`).toBe(200);
    expect.soft(r.body, 'the answer is the read shape, with the waiting address').toEqual(GET_SHAPE(null, { address: MAIL.one, sent_at: NOW }));
    const w = after(r);
    const c = cardOf(w, A)!;
    expect.soft(S(c, 'reply_address_waiting'), 'the card holds the address, trimmed and in lower case, as waiting').toBe(MAIL.one);
    expect.soft(S(c, 'reply_address_sent_at'), 'with sent_at, the time of the save').toBe(NOW);
    expect.soft(c['reply_address'], 'and no confirmed address').toBeUndefined();
    expect.soft(cardRest(w, A), 'every other card field byte-equal (name, colour keys, logo_id, status, modules, details)').toBe(cardRest(start, A));
    expect.soft(cardOf(w, B), 'B\'s card untouched').toEqual(cardOf(start, B));
    expect.soft(otherRows(w), 'no other row of any table written').toBe(otherRows(start));
    // The email.
    expect(r.mails.length, 'one email').toBe(1);
    const m = r.mails[0];
    expect.soft(m.To, 'to the typed address').toBe(MAIL.one);
    expect.soft(m.From, 'from the company, at the sender setting\'s address (child lock nh-403.1)').toBe(`"${NAME.A}" <${SENDER}>`);
    expect.soft(m.ReplyTo ?? m.Headers?.find?.((h: any) => /reply-to/i.test(h?.Name)), 'no Reply-To on the confirmation email').toBeUndefined();
    expect.soft(m.Subject, 'subject W-394.7').toBe(W7_SUBJECT);
    const html = String(m.HtmlBody ?? '');
    const text = String(m.TextBody ?? '');
    const token = tokenOf(r);
    expect(token, `the link in the text and the HTML, the same secret (${text.slice(0, 300)})`).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const link = `${APP}/reply-address#token=${token}`;
    expect.soft(LINK.test(link), 'the page address is <web>/reply-address#token=<secret>').toBe(true);
    expect.soft(html.includes(`href="${link}"`), 'the HTML button points at the link').toBe(true);
    for (const [what, t] of [['HTML', textOf(html)], ['text', text.replace(/\s+/g, ' ')]] as const) {
      expect.soft(t, `${what}: the heading`).toContain(W7_SUBJECT);
      expect.soft(t, `${what}: the lead, with the Administrator's name and the company's`).toContain(W7_LEAD('Thandi Mokoena', NAME.A));
      expect.soft(t, `${what}: the button words`).toContain(W7_BUTTON);
    }
    expect.soft(/naleko/i.test(`${m.Subject} ${textOf(html)} ${text}`.split(link).join('')), 'no "Naleko" in what the reader sees (the link itself left out: its web address is the setting)').toBe(false);
    // The link row: the hash only.
    const links = linkRows(w).filter((x) => x.sk?.S === 'LINK'); // child lock nh-430.1: link rows only (NH-430's per-address rows REPLYLINK#TO#<hash> / DAY#<day> are not links; judged in nh-430.spec.ts AC-9)
    expect(links.length, 'one link row').toBe(1);
    const row = links[0]!;
    expect.soft([S(row, 'pk'), S(row, 'sk')], 'keyed by the SHA-256 of the secret: REPLYLINK#<hex> / LINK').toEqual([`REPLYLINK#${sha(token)}`, 'LINK']);
    expect.soft(S(row, 'tenant_id'), 'stamped with company A').toBe(A);
    expect.soft(row['expires_at']?.N, 'expires_at is a number (seconds), so the company list\'s time-to-live removes the row').toBeDefined();
    expect.soft(Number(row['expires_at']?.N) - Math.floor(Date.parse(NOW) / 1000), 'expires_at is 7 days on').toBe(SEVEN_DAYS);
    expect.soft(JSON.stringify(w.tables).includes(token), 'the secret itself is stored nowhere').toBe(false);
    // One history row, no address.
    const h = historyOf(w, A);
    expect(h.length, 'one history row').toBe(1);
    expect.soft(S(h[0], 'sk')?.startsWith(`REPLYHISTORY#${NOW}#`), `its sort key is REPLYHISTORY#<iso>#<id> (${S(h[0], 'sk')})`).toBe(true);
    expect.soft([S(h[0], 'kind'), S(h[0], 'change'), S(h[0], 'by'), S(h[0], 'at'), S(h[0], 'tenant_id')], 'kind, change, by (the caller\'s sub), at, company').toEqual(['REPLY_ADDRESS', 'sent', SUB.adminA, NOW, A]);
    expect.soft(Object.keys(h[0]!).sort(), 'and nothing else').toEqual(['at', 'by', 'change', 'kind', 'pk', 'sk', 'tenant_id']);
    expect.soft(JSON.stringify(h[0]).toLowerCase().includes('kestrel-replies'), 'no address on the history row').toBe(false);
    expect.soft(historyOf(w, A).every((x) => !String(S(x, 'sk')).startsWith('HISTORY#')), 'not a HISTORY# row').toBe(true);
    // A second company's save stays in its own card.
    const rb = call(ROUTE.put, { who: 'adminB', body: { address: MAIL.b } }, w);
    expect(rb.status, `B's save (${say(rb)})`).toBe(200);
    expect.soft(S(cardOf(after(rb), B), 'reply_address_waiting'), 'B\'s own card holds B\'s address').toBe(MAIL.b);
    expect.soft(cardOf(after(rb), A), 'A\'s card untouched by B\'s save').toEqual(cardOf(w, A));
  });

  test('AC-A2 Checks: none, two, spaces, comma, angle brackets, quote, line break, 255 characters, not text: 400, nothing written, no email; 254 characters is accepted; a body key other than address is 400 NOT_ALLOWED; a company id in the body, query or headers is never read', () => {
    once(); T(5);
    const start = world();
    const local = 'a'.repeat(64);
    const domain254 = `${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(58)}.co`;
    const ok254 = `${local}@${domain254}`;
    const bad255 = `${local}@${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(59)}.co`;
    expect([ok254.length, bad255.length], 'the two boundary addresses').toEqual([254, 255]);
    const refused: Array<[string, unknown]> = [
      ['no body', undefined], ['empty object', {}], ['empty address', { address: '' }], ['spaces only', { address: '   ' }],
      ['two addresses with a comma', { address: `${MAIL.one},${MAIL.two}` }], ['two with a semicolon', { address: `${MAIL.one};${MAIL.two}` }],
      ['two with a space', { address: `${MAIL.one} ${MAIL.two}` }], ['a space inside', { address: 'kestrel replies@blackhole.postmarkapp.com' }],
      ['angle brackets', { address: `<${MAIL.one}>` }], ['a name and brackets', { address: `Kestrel <${MAIL.one}>` }], ['a quote', { address: `"kestrel"${MAIL.one}` }],
      ['a single quote', { address: `kes'trel@blackhole.postmarkapp.com` }], ['a line break', { address: `${MAIL.one}\nBcc: someone@else.example` }],
      ['a carriage return', { address: `${MAIL.one}\r\nBcc: someone@else.example` }], ['a tab', { address: `kestrel\t@blackhole.postmarkapp.com` }],
      ['255 characters', { address: bad255 }], ['no @', { address: 'kestrel.blackhole.postmarkapp.com' }], ['two @', { address: 'a@b@blackhole.postmarkapp.com' }],
      ['a number', { address: 42 }], ['a list', { address: [MAIL.one] }], ['null', { address: null }], ['a list body', [MAIL.one]], ['a text body', 'kestrel'],
    ];
    for (const [what, body] of refused) {
      const r = body === undefined ? call(ROUTE.put, {}, start) : call(ROUTE.put, { body }, start);
      expect.soft(r.status, `${what}: 400 (${say(r)})`).toBe(400);
      expect.soft(same(after(r), start), `${what}: nothing written`).toBe(true);
      expect.soft(r.mails.length, `${what}: no email`).toBe(0);
    }
    const bad = call(ROUTE.put, { rawBody: '{"address": ' }, start);
    expect.soft([bad.status, same(after(bad), start), bad.mails.length], 'a body that is not JSON: 400, nothing written, no email').toEqual([400, true, 0]);
    for (const extra of [{ address: MAIL.one, tenant_id: B }, { address: MAIL.one, confirmed: true }, { address: MAIL.one, reply_address: MAIL.two }, { email: MAIL.one }]) {
      const r = call(ROUTE.put, { body: extra }, start);
      expect.soft([r.status, r.body?.error], `${JSON.stringify(Object.keys(extra))}: 400 NOT_ALLOWED (${say(r)})`).toEqual([400, 'NOT_ALLOWED']);
      expect.soft([same(after(r), start), r.mails.length], `${JSON.stringify(Object.keys(extra))}: nothing written, no email`).toEqual([true, 0]);
    }
    const long = put(ok254, start);
    expect.soft(long.status, `254 characters is accepted (${say(long)})`).toBe(200);
    expect.soft(S(cardOf(after(long), A), 'reply_address_waiting'), 'and stored whole').toBe(ok254);
    // A company id anywhere but the sign-in is never read.
    const probe = put(MAIL.one, start, { query: { tenant_id: B, tenantId: B, company: B }, headers: { 'x-tenant-id': B, 'x-company-id': B } });
    expect(probe.status, `a save with company B named in the query and headers (${say(probe)})`).toBe(200);
    const named = JSON.stringify(awsCalls(probe).map((c) => c.input ?? {}));
    expect.soft(named.includes(B), 'no AWS call names company B').toBe(false);
    expect.soft(S(cardOf(after(probe), A), 'reply_address_waiting'), 'A\'s card got it').toBe(MAIL.one);
    expect.soft(cardOf(after(probe), B), 'B\'s card untouched').toEqual(cardOf(start, B));
    const read = call(ROUTE.get, { query: { tenant_id: B }, headers: { 'x-tenant-id': B } }, after(probe));
    expect.soft(read.body, 'GET naming B in the query and headers answers A\'s').toEqual(GET_SHAPE(null, { address: MAIL.one, sent_at: NOW }));
  });

  test('AC-A3 Limits: a second address replaces the waiting one (the first link then answers used on check and changes nothing on confirm); the sixth send of a South African day is 429 TOO_MANY with no email, no new link, and the waiting address and its link as they were; DELETE does not reset the count; the next day sends again', () => {
    once(); T(6);
    const first = waitingWith(MAIL.one);
    expect(first.token, 'the first link').toBeTruthy();
    const second = put(MAIL.two, first.w);
    expect(second.status, `the second address (${say(second)})`).toBe(200);
    const w2 = after(second);
    const t2 = tokenOf(second);
    expect.soft(S(cardOf(w2, A), 'reply_address_waiting'), 'the second address is the waiting one').toBe(MAIL.two);
    const old = call(ROUTE.check, { body: { token: first.token } }, w2);
    expect.soft([old.status, old.body], 'the first link answers used on check').toEqual([200, { status: 'used' }]);
    const oldConfirm = call(ROUTE.confirm, { body: { token: first.token } }, w2);
    expect.soft(oldConfirm.status, `the first link's confirm (${say(oldConfirm)})`).toBe(200);
    expect.soft(oldConfirm.body?.status, 'is not confirmed').not.toBe('confirmed');
    expect.soft(same(after(oldConfirm), w2), 'and changes nothing').toBe(true);
    const fresh = call(ROUTE.check, { body: { token: t2 } }, w2);
    expect.soft(fresh.body?.status, 'the second link is ok').toBe('ok');
    // Sending again to the same address (a lost email) makes a new link; the earlier link to that same address then answers used.
    const again = put(MAIL.one, first.w);
    expect(again.status, `the same address again (${say(again)})`).toBe(200);
    const wa = after(again);
    expect.soft(S(cardOf(wa, A), 'reply_address_waiting'), 'still the same address waiting').toBe(MAIL.one);
    const sameOld = call(ROUTE.check, { body: { token: first.token } }, wa);
    expect.soft(sameOld.body, 'the earlier link to the same address answers used on check').toEqual({ status: 'used' });
    const sameOldConfirm = call(ROUTE.confirm, { body: { token: first.token } }, wa);
    expect.soft(sameOldConfirm.body?.status, 'and is not confirmed').not.toBe('confirmed');
    expect.soft(same(after(sameOldConfirm), wa), 'and changes nothing').toBe(true);
    expect.soft(call(ROUTE.check, { body: { token: tokenOf(again) } }, wa).body?.status, 'the newer link to the same address is ok').toBe('ok');
    // Five a day (the two above and three more), then the sixth is refused.
    let w = w2;
    let lastToken = t2;
    for (let i = 3; i <= 5; i++) {
      const r = put(`kestrel-${i}@blackhole.postmarkapp.com`, { tables: w.tables, now: later(i * 600) });
      expect(r.status, `send ${i} of the day (${say(r)})`).toBe(200);
      w = after(r); lastToken = tokenOf(r);
    }
    const sixthAt = later(4 * 3600);
    const sixth = put(MAIL.fresh, { tables: w.tables, now: sixthAt });
    expect.soft([sixth.status, sixth.body], 'the sixth send of the day').toEqual([429, { error: 'TOO_MANY' }]);
    expect.soft(sixth.mails.length, 'no email').toBe(0);
    expect.soft(same(after(sixth), w), 'nothing written: no new link, the waiting address and its link as they were').toBe(true);
    const stillOk = call(ROUTE.check, { body: { token: lastToken } }, { tables: w.tables, now: sixthAt });
    expect.soft(stillOk.body?.status, 'the fifth link still works').toBe('ok');
    // DELETE does not give the day's sends back.
    const removed = call(ROUTE.del, {}, { tables: w.tables, now: sixthAt });
    expect(removed.status, `remove (${say(removed)})`).toBe(200);
    const afterRemove = put(MAIL.fresh, { tables: removed.tables, now: later(5 * 3600) });
    expect.soft([afterRemove.status, afterRemove.body, afterRemove.mails.length], 'after a remove the same day: still 429, no email').toEqual([429, { error: 'TOO_MANY' }, 0]);
    // The day is South Africa's (UTC+2): 21:30 UTC is still the 21st there, 22:30 UTC is the 22nd.
    const lateSame = put(MAIL.fresh, { tables: w.tables, now: '2026-12-21T21:30:00.000Z' });
    expect.soft(lateSame.status, '23:30 in South Africa on the same day: still refused').toBe(429);
    const nextDay = put(MAIL.fresh, { tables: w.tables, now: '2026-12-21T22:30:00.000Z' });
    expect.soft([nextDay.status, nextDay.mails.length], `00:30 in South Africa the next day: sent (${say(nextDay)})`).toEqual([200, 1]);
  });

  test('AC-A4 Test mode: with TEST_ADDRESS an address outside @blackhole.postmarkapp.com is stored waiting and no email is sent (one log line, company id only); with REAL it is sent; companyReplyAddress refuses to start with any other mode value', () => {
    once(); T(3);
    const start = world();
    const held = put(MAIL.outside, start);
    expect(held.status, `TEST_ADDRESS, an outside address (${say(held)})`).toBe(200);
    expect.soft(held.mails.length, 'no email').toBe(0);
    expect.soft(awsCalls(held).filter((c) => c.service === 'postmark').length, 'no Postmark call at all').toBe(0);
    expect.soft(S(cardOf(after(held), A), 'reply_address_waiting'), 'stored as waiting').toBe(MAIL.outside);
    expect.soft(held.logs.some((l) => l.includes(A)), `a log line names the company (${held.logs.join(' | ').slice(0, 300)})`).toBe(true);
    expect.soft(held.logs.some((l) => l.toLowerCase().includes('kestrel-freight')), 'no log line holds the address').toBe(false);
    // Lookalikes: only an address that ends in @blackhole.postmarkapp.com is a test address.
    for (const look of ['x@blackhole.postmarkapp.com.example.org', 'blackhole.postmarkapp.com@example.org']) {
      const r = put(look, start);
      expect.soft(r.status, `TEST_ADDRESS, the lookalike ${look} (${say(r)})`).toBe(200);
      expect.soft(r.mails.length, `${look}: no email`).toBe(0);
      expect.soft(awsCalls(r).filter((c) => c.service === 'postmark').length, `${look}: no Postmark call at all`).toBe(0);
      expect.soft(S(cardOf(after(r), A), 'reply_address_waiting'), `${look}: stored as waiting`).toBe(look);
    }
    const test = put(MAIL.one, start);
    expect.soft([test.status, test.mails.length, test.mails[0]?.To], 'TEST_ADDRESS, a blackhole address: sent').toEqual([200, 1, MAIL.one]);
    const real = put(MAIL.outside, start, {}, { REPLY_CONFIRM_EMAIL_MODE: 'REAL' });
    expect.soft([real.status, real.mails.length, real.mails[0]?.To], `REAL, an outside address: sent to it (${say(real)})`).toEqual([200, 1, MAIL.outside]);
    for (const mode of [undefined, '', 'test_address', 'ADMIN', 'HIRING_MANAGER', 'REAL ', 'TEST']) {
      const r = put(MAIL.outside, start, {}, { REPLY_CONFIRM_EMAIL_MODE: mode });
      const started = r.error === undefined && r.status !== undefined && r.status < 500;
      expect.soft(started, `mode ${JSON.stringify(mode)}: the function refuses to start (${say(r)})`).toBe(false);
      expect.soft([same(after(r), start), r.mails.length], `mode ${JSON.stringify(mode)}: nothing written, no email`).toEqual([true, 0]);
    }
  });

  test('AC-A5 Check: a good link answers ok with the company name and the logo and colour exactly as "my company" gives them, never the address; an unknown or wrong-shaped secret or one past expires_at is expired; a used or replaced link is used; a paused company is unavailable; nothing else in the answer; check never writes', () => {
    once(); T(5);
    const p = waitingWith(MAIL.one);
    const ok = call(ROUTE.check, { body: { token: p.token } }, p.w);
    expect(ok.status, `check (${say(ok)})`).toBe(200);
    const mine = call('GET /v1/company', { who: 'hrA' }, p.w);
    expect(mine.status, `"my company" (${say(mine)})`).toBe(200);
    expect.soft(mine.body?.logo && mine.body?.colour, 'company A has a logo and a colour (the stand-in is right)').toBeTruthy();
    expect.soft(ok.body, 'ok, the name, and the logo and colour as "my company" answers them').toEqual({ status: 'ok', company: NAME.A, logo: mine.body.logo, colour: mine.body.colour });
    expect.soft(ok.raw.toLowerCase().includes('kestrel-replies'), 'the answer never holds the address').toBe(false);
    expect.soft(writes(ok).length, 'check writes nothing').toBe(0);
    expect.soft(same(after(ok), p.w), 'tables unchanged').toBe(true);
    // No logo, a bad logo, no colour, a bad colour: left out.
    const plain = waitingWith(MAIL.one, world({ cardA: card(A, { logo_id: { S: '../x' }, colour_shades: { M: { light: { M: { header: { S: 'blue' } } } } } }) }));
    const plainCheck = call(ROUTE.check, { body: { token: plain.token } }, plain.w);
    expect.soft(plainCheck.body, 'a bad logo id and a bad colour are left out').toEqual({ status: 'ok', company: NAME.A });
    // A colour for the top bar only: the shades "my company" gives for it, no more.
    const headerOnly = waitingWith(MAIL.one, world({ cardA: card(A, { colour_use: { S: 'header' } }) }));
    const hCheck = call(ROUTE.check, { body: { token: headerOnly.token } }, headerOnly.w);
    const hMine = call('GET /v1/company', { who: 'hrA' }, headerOnly.w);
    expect.soft(hMine.body?.colour?.use, 'the stand-in: "my company" answers a top-bar-only colour').toBe('header');
    expect.soft(hCheck.body, 'a top-bar-only colour, as "my company" answers it').toEqual({ status: 'ok', company: NAME.A, logo: hMine.body?.logo, colour: hMine.body?.colour });
    const bare = waitingWith(MAIL.b, world());
    const bCheck = call(ROUTE.check, { body: { token: bare.token } }, bare.w);
    expect.soft(bCheck.body, 'company A\'s link names company A').toEqual({ status: 'ok', company: NAME.A, logo: mine.body.logo, colour: mine.body.colour });
    // Unknown and wrong-shaped secrets.
    for (const [what, token] of [['unknown', madeUp(3)], ['short', 'abc'], ['44 characters', `${p.token}A`], ['a slash', `${p.token.slice(0, 42)}/`], ['the hash itself', sha(p.token)], ['a number', 42], ['empty', ''], ['upper-cased', p.token.toUpperCase() === p.token ? madeUp(4) : p.token.toUpperCase()]] as const) {
      const r = call(ROUTE.check, { body: { token } }, p.w);
      expect.soft([r.status, r.body], `${what}: expired`).toEqual([200, { status: 'expired' }]);
    }
    for (const [what, ask] of [['no body', {}], ['not JSON', { rawBody: '{"token":' }], ['a list', { body: [p.token] }]] as const) {
      const r = call(ROUTE.check, ask, p.w);
      expect.soft(r.status, `${what}: 400`).toBe(400);
      expect.soft(r.raw.includes(p.token), `${what}: the answer holds no secret`).toBe(false);
    }
    // Time.
    const nearly = call(ROUTE.check, { body: { token: p.token } }, { tables: p.w.tables, now: later(SEVEN_DAYS - 60) });
    expect.soft(nearly.body?.status, 'a minute before 7 days: ok').toBe('ok');
    const gone = call(ROUTE.check, { body: { token: p.token } }, { tables: p.w.tables, now: later(SEVEN_DAYS + 1) });
    expect.soft(gone.body, 'a second after 7 days: expired').toEqual({ status: 'expired' });
    // Used and replaced.
    const c = call(ROUTE.confirm, { body: { token: p.token } }, p.w);
    expect(c.body?.status, `confirm (${say(c)})`).toBe('confirmed');
    const used = call(ROUTE.check, { body: { token: p.token } }, after(c));
    expect.soft(used.body, 'after confirm: used').toEqual({ status: 'used' });
    // A link row marked used (used_at) answers used even while the card still points at it.
    const marked: World = { ...p.w, tables: { ...p.w.tables, [TENANTS]: p.w.tables[TENANTS]!.map((r: any) => String(r?.pk?.S ?? '').startsWith('REPLYLINK#') ? { ...r, used_at: { S: later(60) } } : r) } };
    expect.soft(call(ROUTE.check, { body: { token: p.token } }, marked).body, 'a link row marked used: used').toEqual({ status: 'used' });
    const replaced = put(MAIL.two, p.w);
    expect.soft(call(ROUTE.check, { body: { token: p.token } }, after(replaced)).body, 'replaced: used').toEqual({ status: 'used' });
    // Paused.
    const paused = call(ROUTE.check, { body: { token: p.token } }, withStatus(p.w, A, 'PAUSED'));
    expect.soft(paused.body, 'a paused company: unavailable').toEqual({ status: 'unavailable' });
    expect.soft(paused.raw.includes(NAME.A), 'and nothing about the company').toBe(false);
    // A signed-in caller of B or a company named in the query and headers changes nothing.
    const probed = call(ROUTE.check, { body: { token: p.token, tenant_id: B }, claims: { sub: SUB.adminB, tenant_id: B, 'cognito:groups': '[admin]', token_use: 'id' }, query: { tenant_id: B }, headers: { 'x-tenant-id': B } }, p.w);
    expect.soft(probed.body?.company, 'the link\'s own company, whoever asks').toBe(NAME.A);
  });

  test('AC-A6 Confirm: a good link and a press sets reply_address and confirmed_at, takes the waiting fields away, uses the link and writes one history row, all in one transaction; a second press, an expired, replaced or paused company\'s link write nothing; the company comes from the stored row only', () => {
    once(); T(5);
    const p = waitingWith(MAIL.one);
    const at = later(3600);
    const c = call(ROUTE.confirm, { body: { token: p.token }, claims: { sub: SUB.adminB, tenant_id: B, 'cognito:groups': '[admin]', token_use: 'id' }, query: { tenant_id: B }, headers: { 'x-tenant-id': B } }, { tables: p.w.tables, now: at });
    expect(c.status, `confirm (${say(c)})`).toBe(200);
    expect.soft(c.body, 'the answer').toEqual({ status: 'confirmed' });
    const w = after(c, at);
    const k = cardOf(w, A)!;
    expect.soft([S(k, 'reply_address'), S(k, 'reply_address_confirmed_at')], 'the address is confirmed, at the time of the press').toEqual([MAIL.one, at]);
    expect.soft(['reply_address_waiting', 'reply_address_sent_at', 'reply_address_link'].filter((f) => k[f] !== undefined), 'the waiting fields are gone').toEqual([]);
    expect.soft(cardRest(w, A), 'every other card field byte-equal').toBe(cardRest(p.w, A));
    expect.soft(cardOf(w, B), 'B\'s card untouched (a caller signed in as B, B in the query and headers)').toEqual(cardOf(p.w, B));
    const wr = writes(c);
    expect.soft(wr.map((x) => x.op), 'one write: one TransactWriteItems').toEqual(['TransactWriteItems']);
    const items = (wr[0]?.input?.TransactItems ?? []) as any[];
    const keys = items.map((i) => { const x = i.Update ?? i.Put ?? i.ConditionCheck ?? i.Delete; return `${Object.keys(i)[0]} ${(x?.Key?.pk ?? x?.Item?.pk)?.S}`; });
    expect.soft(keys.some((x) => x === `Update TENANT#${A}`), `the card in the transaction (${keys.join(', ')})`).toBe(true);
    expect.soft(keys.some((x) => x.endsWith(`REPLYLINK#${sha(p.token)}`) && !x.startsWith('ConditionCheck')), 'the link marked used in the same transaction').toBe(true);
    const usedRow = linkRows(w).find((r: any) => r?.pk?.S === `REPLYLINK#${sha(p.token)}`) as any;
    expect.soft(usedRow?.used_at?.S, 'the link row is marked used (used_at), at the time of the press').toBe(at);
    expect.soft(keys.some((x) => x === `Put TENANT#${A}`), 'the history row in the same transaction').toBe(true);
    const h = historyOf(w, A).filter((x) => S(x, 'change') === 'confirmed');
    expect.soft(h.map((x) => [S(x, 'by'), S(x, 'at'), S(x, 'kind')]), 'one history row: confirmed, by the link').toEqual([['link', at, 'REPLY_ADDRESS']]);
    expect.soft(JSON.stringify(historyOf(w, A)).toLowerCase().includes('kestrel-replies'), 'no address on any history row').toBe(false);
    expect.soft(c.raw.toLowerCase().includes('kestrel-replies'), 'the answer holds no address').toBe(false);
    // Each refused press writes nothing.
    const cases: Array<[string, World, unknown]> = [
      ['a second press', w, p.token],
      ['an expired link', { tables: p.w.tables, now: later(SEVEN_DAYS + 1) }, p.token],
      ['a replaced link', after(put(MAIL.two, p.w)), p.token],
      ['a paused company', withStatus(p.w, A, 'PAUSED'), p.token],
      ['an unknown secret', p.w, madeUp(5)],
      ['a wrong shape', p.w, 'not-a-secret'],
    ];
    for (const [what, before, token] of cases) {
      const r = call(ROUTE.confirm, { body: { token } }, before);
      expect.soft(r.status, `${what}: 200 (${say(r)})`).toBe(200);
      expect.soft(r.body?.status, `${what}: not confirmed`).not.toBe('confirmed');
      expect.soft(['expired', 'used', 'unavailable'].includes(r.body?.status), `${what}: expired, used or unavailable (${r.raw})`).toBe(true);
      expect.soft(same(after(r), before), `${what}: nothing written`).toBe(true);
    }
    const pausedR = call(ROUTE.confirm, { body: { token: p.token } }, withStatus(p.w, A, 'PAUSED'));
    expect.soft(pausedR.body, 'a paused company: unavailable').toEqual({ status: 'unavailable' });
    const second = call(ROUTE.confirm, { body: { token: p.token } }, w);
    expect.soft(second.body, 'a second press: used').toEqual({ status: 'used' });
    const expired = call(ROUTE.confirm, { body: { token: p.token } }, { tables: p.w.tables, now: later(SEVEN_DAYS + 1) });
    expect.soft(expired.body, 'past 7 days: expired').toEqual({ status: 'expired' });
    // Another save lands between the press's read and its write (new@ replaces one@): the transaction refuses, nothing is confirmed.
    const other = after(put(MAIL.two, p.w));
    const moved = call(ROUTE.confirm, { body: { token: p.token } }, { tables: p.w.tables, now: later(60), land: other.tables });
    expect.soft([moved.status, moved.body], `a press while another save lands: used, never a 500 (${say(moved)})`).toEqual([200, { status: 'used' }]);
    const mk = cardOf(after(moved), A)!;
    expect.soft([mk['reply_address'], S(mk, 'reply_address_waiting')], 'nothing confirmed; new@ still waiting').toEqual([undefined, MAIL.two]);
  });

  test('AC-A7 Keep the old one: with old@ confirmed and new@ waiting, reply_address stays old@ (GET shows both) until new@ is confirmed; then it is new@', () => {
    once(); T(3);
    const old = confirmedWith(MAIL.old);
    expect(S(cardOf(old.w, A), 'reply_address'), 'old@ confirmed').toBe(MAIL.old);
    const at = later(7200);
    const n = put(MAIL.fresh, { tables: old.w.tables, now: at });
    expect(n.status, `new@ saved (${say(n)})`).toBe(200);
    const w = after(n, at);
    expect.soft(S(cardOf(w, A), 'reply_address'), 'reply_address is still old@').toBe(MAIL.old);
    expect.soft(n.body, 'the save answers both').toEqual(GET_SHAPE({ address: MAIL.old, at: NOW }, { address: MAIL.fresh, sent_at: at }));
    const read = call(ROUTE.get, {}, w);
    expect.soft(read.body, 'GET shows old@ confirmed and new@ waiting').toEqual(GET_SHAPE({ address: MAIL.old, at: NOW }, { address: MAIL.fresh, sent_at: at }));
    const confirmAt = later(9000);
    const c = call(ROUTE.confirm, { body: { token: tokenOf(n) } }, { tables: w.tables, now: confirmAt });
    expect(c.body?.status, `new@ confirmed (${say(c)})`).toBe('confirmed');
    expect.soft([S(cardOf(after(c), A), 'reply_address'), S(cardOf(after(c), A), 'reply_address_confirmed_at')], 'now reply_address is new@').toEqual([MAIL.fresh, confirmAt]);
    expect.soft(call(ROUTE.get, {}, after(c)).body, 'GET shows new@ confirmed and nothing waiting').toEqual(GET_SHAPE({ address: MAIL.fresh, at: confirmAt }, null));
  });

  test('AC-A8 Remove: DELETE removes the confirmed and the waiting address at once and writes one history row; open links then change nothing; a body on DELETE is NOT_ALLOWED', () => {
    once(); T(3);
    const old = confirmedWith(MAIL.old);
    const n = put(MAIL.fresh, old.w);
    const w = after(n);
    const token = tokenOf(n);
    const del = call(ROUTE.del, {}, w);
    expect(del.status, `remove (${say(del)})`).toBe(200);
    expect.soft(del.body, 'the answer: none').toEqual(GET_SHAPE(null, null));
    const gone = after(del);
    expect.soft(['reply_address', 'reply_address_confirmed_at', 'reply_address_waiting', 'reply_address_sent_at', 'reply_address_link'].filter((f) => cardOf(gone, A)?.[f] !== undefined), 'confirmed and waiting both gone').toEqual([]);
    expect.soft(cardRest(gone, A), 'every other card field byte-equal').toBe(cardRest(w, A));
    const h = historyOf(gone, A).filter((x) => S(x, 'change') === 'removed');
    expect.soft(h.map((x) => [S(x, 'by'), S(x, 'kind')]), 'one history row: removed, by the caller').toEqual([[SUB.adminA, 'REPLY_ADDRESS']]);
    expect.soft(historyOf(gone, A).length, 'sent, confirmed, sent, removed: four rows').toBe(4);
    const late = call(ROUTE.confirm, { body: { token } }, gone);
    expect.soft(late.body?.status, 'the open link is not confirmed').not.toBe('confirmed');
    expect.soft(same(after(late), gone), 'and changes nothing').toBe(true);
    expect.soft(call(ROUTE.check, { body: { token } }, gone).body?.status, 'and does not check ok').not.toBe('ok');
    expect.soft(call(ROUTE.get, {}, gone).body, 'GET: none').toEqual(GET_SHAPE(null, null));
    const withBody = call(ROUTE.del, { body: { address: MAIL.old } }, w);
    expect.soft([withBody.status, withBody.body?.error], 'a body on DELETE: 400 NOT_ALLOWED').toEqual([400, 'NOT_ALLOWED']);
    expect.soft(same(after(withBody), w), 'and nothing written').toBe(true);
  });

  test('AC-A9 Read: GET answers { confirmed: { address, at } | null, waiting: { address, sent_at } | null } for the caller\'s company only, and writes nothing', () => {
    once(); T(3);
    const none = call(ROUTE.get, {}, world());
    expect.soft([none.status, none.body], 'none').toEqual([200, GET_SHAPE(null, null)]);
    const p = waitingWith(MAIL.one);
    expect.soft(call(ROUTE.get, {}, p.w).body, 'waiting only').toEqual(GET_SHAPE(null, { address: MAIL.one, sent_at: NOW }));
    const c = confirmedWith(MAIL.old);
    const conf = call(ROUTE.get, {}, c.w);
    expect.soft(conf.body, 'confirmed only').toEqual(GET_SHAPE({ address: MAIL.old, at: NOW }, null));
    expect.soft(writes(conf).length, 'GET writes nothing').toBe(0);
    expect.soft(conf.raw.includes('REPLYLINK') || conf.raw.includes(c.token) || conf.raw.includes(sha(c.token)), 'the answer holds no link').toBe(false);
    const forB = call(ROUTE.get, { who: 'adminB' }, c.w);
    expect.soft(forB.body, 'B\'s Administrator reads B\'s (none), not A\'s').toEqual(GET_SHAPE(null, null));
    const probed = call(ROUTE.get, { who: 'adminB', query: { tenant_id: A, tenantId: A }, headers: { 'x-tenant-id': A } }, c.w);
    expect.soft(probed.body, 'B\'s Administrator naming A in the query and headers still reads B\'s (none)').toEqual(GET_SHAPE(null, null));
  });

  test('AC-A10 Company B walk: B\'s Administrator cannot read, set, remove or confirm A\'s reply address; A\'s link used while signed in as B confirms only A\'s own waiting address; HR, manager, employee, guest, an access token and no company get 403 on the three admin routes with no AWS call', () => {
    once(); T(5);
    const a = confirmedWith(MAIL.old);
    const p = put(MAIL.fresh, a.w);
    const w = after(p);
    const tokenA = tokenOf(p);
    const bRead = call(ROUTE.get, { who: 'adminB' }, w);
    expect.soft(bRead.raw.toLowerCase().includes('kestrel'), 'B\'s read holds nothing of A').toBe(false);
    const bPut = call(ROUTE.put, { who: 'adminB', body: { address: MAIL.b } }, w);
    expect.soft(bPut.status, `B's save (${say(bPut)})`).toBe(200);
    expect.soft(cardOf(after(bPut), A), 'A\'s card untouched by B\'s save').toEqual(cardOf(w, A));
    expect.soft(writes(bPut).flatMap((x) => JSON.stringify(x.input)).join('').includes(A), 'no write of B\'s save names A').toBe(false);
    const bDel = call(ROUTE.del, { who: 'adminB' }, w);
    expect.soft(cardOf(after(bDel), A), 'B\'s DELETE leaves A\'s card').toEqual(cardOf(w, A));
    expect.soft(historyOf(after(bDel), A).length, 'and writes no history row for A').toBe(historyOf(w, A).length);
    // A's link pressed by someone signed in as B, naming B: A's card gets A's waiting address, B's card nothing.
    const wb = after(bPut);
    const c = call(ROUTE.confirm, { body: { token: tokenA, tenant_id: B }, claims: { sub: SUB.adminB, tenant_id: B, 'cognito:groups': '[admin]', token_use: 'id' }, query: { tenant_id: B }, headers: { 'x-tenant-id': B } }, wb);
    expect(c.body?.status, `confirm (${say(c)})`).toBe('confirmed');
    expect.soft(S(cardOf(after(c), A), 'reply_address'), 'A\'s own waiting address is now A\'s').toBe(MAIL.fresh);
    expect.soft(cardOf(after(c), B), 'B\'s card untouched').toEqual(cardOf(wb, B));
    // B's link does not touch A.
    const tokenB = tokenOf(bPut);
    const cb = call(ROUTE.confirm, { body: { token: tokenB } }, wb);
    expect.soft([S(cardOf(after(cb), B), 'reply_address'), cardOf(after(cb), A)], 'B\'s link confirms B\'s, A\'s card untouched').toEqual([MAIL.b, cardOf(wb, A)]);
    // Roles.
    for (const who of ['hrA', 'managerA', 'employeeA', 'guestA', 'hrAdminTick', 'adminAccessToken', 'adminNoCompany'] as Who[]) {
      for (const [route, ask] of [[ROUTE.get, {}], [ROUTE.put, { body: { address: MAIL.one } }], [ROUTE.del, {}]] as const) {
        const r = call(route, { who, ...ask }, w);
        expect.soft(r.status, `${who} ${route}: 403 (${say(r)})`).toBe(403);
        expect.soft(ops(r), `${who} ${route}: no AWS call`).toEqual([]);
        expect.soft(r.mails.length, `${who} ${route}: no email`).toBe(0);
      }
    }
    const nobody = call(ROUTE.get, { who: null }, w);
    expect.soft([nobody.status, ops(nobody)], 'no sign-in at all: 403, no AWS call').toEqual([403, []]);
  });

  test('AC-A11 Paused: a paused caller gets 403 { error: "Company paused" } on PUT and DELETE, nothing written, no email; GET answers', () => {
    once(); T(3);
    const a = confirmedWith(MAIL.old);
    for (const [route, ask] of [[ROUTE.put, { body: { address: MAIL.one } }], [ROUTE.del, {}]] as const) {
      const r = call(route, { who: 'adminAPaused', ...ask }, a.w);
      expect.soft([r.status, r.body], `${route}: 403 Company paused`).toEqual([403, PAUSED]);
      expect.soft(writes(r).length, `${route}: nothing written`).toBe(0);
      expect.soft(same(after(r), a.w), `${route}: tables unchanged`).toBe(true);
      expect.soft(r.mails.length, `${route}: no email`).toBe(0);
    }
    const g = call(ROUTE.get, { who: 'adminAPaused' }, a.w);
    expect.soft([g.status, g.body], 'GET answers').toEqual([200, GET_SHAPE({ address: MAIL.old, at: NOW }, null)]);
  });

  test('AC-A12 Nothing leaks: no log line, no answer of the public routes and no history row holds an address, a link or a secret, through saves, a held test address, refusals, checks, confirms, removes, a failed email and a failed write', () => {
    once(); T(5);
    const runs: Array<[string, Run]> = [];
    const first = waitingWith(MAIL.one);
    runs.push(['save', first.run]);
    runs.push(['held', put(MAIL.outside)]);
    runs.push(['real', put(MAIL.outside, world(), {}, { REPLY_CONFIRM_EMAIL_MODE: 'REAL' })]);
    runs.push(['bad', put(`${MAIL.one}\nBcc: x@y.example`)]);
    runs.push(['extra key', call(ROUTE.put, { body: { address: MAIL.one, note: MAIL.two } })]);
    runs.push(['check', call(ROUTE.check, { body: { token: first.token } }, first.w)]);
    runs.push(['check unknown', call(ROUTE.check, { body: { token: madeUp(6) } }, first.w)]);
    runs.push(['check expired', call(ROUTE.check, { body: { token: first.token } }, { tables: first.w.tables, now: later(SEVEN_DAYS + 5) })]);
    const conf = call(ROUTE.confirm, { body: { token: first.token } }, first.w);
    runs.push(['confirm', conf]);
    runs.push(['confirm again', call(ROUTE.confirm, { body: { token: first.token } }, after(conf))]);
    runs.push(['confirm paused', call(ROUTE.confirm, { body: { token: first.token } }, withStatus(first.w, A, 'PAUSED'))]);
    runs.push(['get', call(ROUTE.get, {}, after(conf))]);
    runs.push(['remove', call(ROUTE.del, {}, after(conf))]);
    let five = first.w; // the first save, then four more: five sends today
    for (let i = 0; i < 4; i++) five = after(put(`kestrel-l${i}@blackhole.postmarkapp.com`, five));
    const sixth = put(MAIL.two, five);
    expect.soft(sixth.status, 'the sixth send is refused').toBe(429);
    runs.push(['too many', sixth]);
    runs.push(['failed email', put(MAIL.two, { ...world(), postmarkFail: true })]);
    runs.push(['failed write', put(MAIL.two, { ...world(), fail: { service: 'dynamodb', ops: ['TransactWriteItems'], message: `write failed for ${MAIL.two} ${APP}/reply-address#token=${madeUp(7)}` } })]);
    runs.push(['failed confirm', call(ROUTE.confirm, { body: { token: first.token } }, { ...first.w, fail: { service: 'dynamodb', ops: ['TransactWriteItems'], message: `confirm failed for ${MAIL.one}` } })]);
    runs.push(['failed check read', call(ROUTE.check, { body: { token: first.token } }, { ...first.w, fail: { service: 'dynamodb', ops: ['GetItem'], message: `read failed for ${MAIL.one}` } })]);
    const secrets = [first.token, sha(first.token), madeUp(7), '#token=', 'reply-address#'];
    const addresses = [MAIL.one, MAIL.two, MAIL.outside, 'kestrel-replies', 'kestrel-l', 'replies@kestrel'];
    for (const [what, r] of runs) {
      const logs = r.logs.join('\n').toLowerCase();
      for (const x of [...secrets, ...addresses]) expect.soft(logs.includes(x.toLowerCase()), `${what}: no log line holds "${x.slice(0, 50)}"`).toBe(false);
      if (/^(check|confirm)/.test(what)) {
        for (const x of [...secrets, ...addresses]) expect.soft(r.raw.toLowerCase().includes(x.toLowerCase()), `${what}: the public answer holds no "${x.slice(0, 50)}"`).toBe(false);
      }
      const hist = JSON.stringify(Object.values(r.tables).flat().filter((x: any) => String(x?.sk?.S ?? '').startsWith('REPLYHISTORY#'))).toLowerCase();
      for (const x of [...secrets, ...addresses]) expect.soft(hist.includes(x.toLowerCase()), `${what}: no history row holds "${x.slice(0, 50)}"`).toBe(false);
    }
    for (const [what, r] of runs.filter(([w]) => /^failed/.test(w))) {
      expect.soft([r.status, r.body], `${what}: 500 Something went wrong`).toEqual([500, { error: 'Something went wrong' }]);
    }
    for (const [what, r] of runs.filter(([w]) => ['save', 'held', 'too many', 'failed write'].includes(w))) {
      expect.soft(r.logs.some((l) => l.includes(A)), `${what}: a log line names the company (${r.logs.join(' | ').slice(0, 200)})`).toBe(true);
    }
  });
});

// ---------------------------------------------------------------- AC-A13 permissions, routes, settings, packages (files only)

const git = (...a: string[]): string => execFileSync('git', a, { cwd: REPO, encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 });
function gitOk(base: string, path: string): boolean {
  try { execFileSync('git', ['cat-file', '-e', `${base}:${path}`], { cwd: REPO, stdio: 'pipe' }); return true; } catch { return false; }
}
function landedAt(base: string, file: string): boolean { return gitOk(base, `pepla-web/e2e/acceptance/${file}`); }
function baseCommit(): string {
  const g = (...a: string[]) => git(...a).trim();
  for (const ref of ['origin/develop', 'develop']) { try { return g('merge-base', 'HEAD', ref); } catch { /* next */ } }
  if (process.env['GITHUB_ACTIONS'] === 'true') {
    try { g('rev-parse', '--verify', '-q', 'HEAD^1'); } catch { g('fetch', '--no-tags', '--quiet', '--depth=2', 'origin', process.env['GITHUB_SHA'] ?? g('rev-parse', 'HEAD')); }
    try { return g('rev-parse', 'HEAD^1'); } catch { /* none */ }
  }
  throw new Error('develop is not known (git merge-base HEAD origin/develop): no base');
}

test.describe('NH-394 step A: permissions, routes and settings (reads files, at 1280)', () => {
  test('AC-A13 Permissions exact: two functions with their own roles holding exactly the step A lines (declared); two key read-list lines; three JWT routes and two public routes with the invite throttles; OpenAPI, walk rows, log groups; the test-address mode by default everywhere; the seed clears company C; each function loads only what it ships, with a package-lock.json where it has packages; the pins and permission checks pass', () => {
    once(); T(10);
    const all = blocks(tfFiles(), 'resource');
    const iam = JSON.parse(execFileSync('node', [join(__dirname, 'support', 'pins', 'pins.mjs'), 'iam', '--root', REPO], { cwd: REPO, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }));
    const TEN = 'aws_dynamodb_table.tenants.arn';
    const keysOf = (line: string): string => line.replace(/\{"ForAllValues:StringLike":\{"dynamodb:LeadingKeys":\[([^\]]*)\]\}\}/, (_m, l: string) => `LeadingKeys(${l.split(',').map((x) => x.trim()).sort().join(',')})`);
    const LK = 'LeadingKeys("REPLYLINK#*","TENANT#*")';
    const roleLines = (fnName: string): { label: string; fb: string; lines: string[] } => {
      const fn = all.find((b) => b.labels[0] === 'aws_lambda_function' && new RegExp(`function_name\\s*=\\s*"${fnName}"`).test(b.body));
      expect(fn, `a function named ${fnName}`).toBeTruthy();
      const fb = stripComments(fn!.body);
      const label = /role\s*=\s*aws_iam_role\.([\w-]+)\.arn/.exec(fb)?.[1] ?? '';
      expect.soft(all.filter((b) => b.labels[0] === 'aws_lambda_function' && new RegExp(`aws_iam_role\\.${label}\\.arn`).test(b.body)).length, `${fnName}: no other function uses its role`).toBe(1);
      expect.soft(new RegExp(`name\\s*=\\s*"naleko-${fnName}-role"`).test(stripComments(all.find((b) => b.labels[0] === 'aws_iam_role' && b.labels[1] === label)?.body ?? '')), `${fnName}: its own role naleko-${fnName}-role`).toBe(true);
      const owners = Object.keys(iam.owners).filter((k) => /aws_iam_role_policy(_attachment)?\./.test(k) && (iam.owners[k].lines ?? []).some((l: string) => new RegExp(`role = aws_iam_role\\.${label}\\.(name|id)`).test(l)));
      expect(owners.length, `${fnName}: one policy on the role (${owners.join(', ')})`).toBe(1);
      const lines = (iam.owners[owners[0]!].lines ?? []).filter((l: string) => /^(Allow|Deny) /.test(l)).map(keysOf).sort();
      expect.soft(/runtime\s*=\s*"nodejs22\.x"/.test(fb) && /"x86_64"/.test(fb), `${fnName}: Node 22, x86_64`).toBe(true);
      expect.soft(/TENANTS_TABLE\s*=\s*aws_dynamodb_table\.tenants\.name/.test(fb), `${fnName}: TENANTS_TABLE is the company list`).toBe(true);
      expect.soft(/reserved_concurrent_executions/.test(fb), `${fnName}: no reserved concurrency (dev's account limit)`).toBe(false);
      return { label, fb, lines };
    };
    const logs = (fn: string) => ['CreateLogStream', 'PutLogEvents'].map((a) => `Allow logs:${a} arn:aws:logs:\${var.aws_region}:\${var.aws_account_id}:log-group:/aws/lambda/${fn}:* null`);
    const exact = (fn: string) => [`Allow dynamodb:GetItem ${TEN} ${LK}`, `Allow dynamodb:PutItem ${TEN} ${LK}`, `Allow dynamodb:UpdateItem ${TEN} ${LK}`, ...logs(fn), 'Allow xray:PutTelemetryRecords * null', 'Allow xray:PutTraceSegments * null'];
    for (const fn of ['companyReplyAddress', 'confirmReplyAddress']) {
      const r = roleLines(fn);
      const allowed = new Set([...exact(fn), `Allow logs:CreateLogGroup arn:aws:logs:\${var.aws_region}:\${var.aws_account_id}:log-group:/aws/lambda/${fn}:* null`]);
      expect.soft(r.lines.filter((l) => !allowed.has(l)), `${fn}: no line beyond the step A lines (GetItem, PutItem, UpdateItem on the company list by TENANT#* and REPLYLINK#*, its logs, X-Ray)`).toEqual([]);
      expect.soft(exact(fn).filter((l) => !r.lines.includes(l)), `${fn}: every step A line is there`).toEqual([]);
      expect.soft(Object.keys(iam.owners).filter((k) => /policy|attachment/.test(k) && !/aws_iam_role_policy\./.test(k) && (iam.owners[k].lines ?? []).some((l: string) => new RegExp(`aws_iam_role\\.${r.label}\\.(name|id)`).test(l))), `${fn}: no other policy or attachment on the role`).toEqual([]);
      // The key: on the read list once, never on the encrypt list.
      const kms = Object.entries(iam.owners).find(([k]) => /module\.kms_pii$/.test(k))?.[1] as { lines?: string[] } | undefined;
      const listOf = (name: string) => (kms?.lines ?? []).find((l) => l.startsWith(`${name} = [`)) ?? '';
      expect.soft(listOf('dynamodb_read_role_arns').split(',').filter((x) => x.replace(/[[\]\s]/g, '').endsWith(`aws_iam_role.${r.label}.arn`)).length, `${fn}: once on the key's read list`).toBe(1);
      expect.soft(listOf('allowed_role_arns').includes(`aws_iam_role.${r.label}.arn`), `${fn}: not on the key's encrypt list`).toBe(false);
      expect.soft(stripComments(readFileSync(join(REPO, 'infra', 'cloudwatch.tf'), 'utf8')).match(new RegExp(`"/aws/lambda/${fn}"`, 'g'))?.length ?? 0, `${fn}: its log group on the list in cloudwatch.tf, once`).toBe(1);
      expect.soft(all.filter((b) => /^(aws_lambda_function_url|aws_lambda_event_source_mapping)$/.test(b.labels[0]!) && b.body.includes(`aws_lambda_function.${r.label}`)).length, `${fn}: no function URL or event source`).toBe(0);
    }
    // Settings: the email only on companyReplyAddress, and its mode TEST_ADDRESS unless Iggie sets REAL.
    const admin = roleLines('companyReplyAddress').fb;
    const pub = roleLines('confirmReplyAddress').fb;
    for (const k of ['APP_URL', 'POSTMARK_API_TOKEN', 'POSTMARK_SENDER_EMAIL', 'REPLY_CONFIRM_EMAIL_MODE']) expect.soft(new RegExp(`\\b${k}\\s*=`).test(admin), `companyReplyAddress: setting ${k}`).toBe(true);
    expect.soft(/POSTMARK|REPLY_CONFIRM_EMAIL_MODE/.test(pub), 'confirmReplyAddress has no email setting').toBe(false);
    expect.soft(/LOGO_BASE_URL\s*=\s*"https:\/\/\$\{aws_cloudfront_distribution\.company_logos\.domain_name\}"/.test(pub), 'confirmReplyAddress: LOGO_BASE_URL is the logos distribution (the company look on the page)').toBe(true);
    const modeExpr = /REPLY_CONFIRM_EMAIL_MODE\s*=\s*([^\n]+)/.exec(admin)?.[1]?.trim() ?? '';
    const varName = /^var\.(\w+)$/.exec(modeExpr)?.[1];
    const tfText = tfFiles().map((f) => readFileSync(f, 'utf8')).join('\n');
    const varBody = varName ? new RegExp(`variable\\s+"${varName}"\\s*\\{([\\s\\S]*?)\\n\\}`).exec(tfText)?.[1] ?? '' : '';
    expect.soft(modeExpr === '"TEST_ADDRESS"' || /default\s*=\s*"TEST_ADDRESS"/.test(varBody), `the mode is TEST_ADDRESS by default (${modeExpr})`).toBe(true);
    const tfvars = ['infra/env', 'infra'].flatMap((d) => (existsSync(join(REPO, d)) ? readdirSync(join(REPO, d)).filter((f) => f.endsWith('.tfvars')).map((f) => join(REPO, d, f)) : []));
    for (const f of tfvars) {
      const t = readFileSync(f, 'utf8');
      if (varName) expect.soft(new RegExp(`^\\s*${varName}\\s*=\\s*"REAL"`, 'm').test(t), `${relative(REPO, f)} does not set REAL`).toBe(false);
    }
    for (const wf of readdirSync(join(REPO, '.github', 'workflows'))) {
      const t = readFileSync(join(REPO, '.github', 'workflows', wf), 'utf8');
      expect.soft(/reply_confirm_email_mode\s*=\s*REAL|REPLY_CONFIRM_EMAIL_MODE\s*[:=]\s*["']?REAL/i.test(t), `${wf} does not set REAL`).toBe(false);
    }
    // Routes.
    const route = (key: string) => all.find((b) => b.labels[0] === 'aws_apigatewayv2_route' && new RegExp(`route_key\\s*=\\s*"${key.replace(/[/]/g, '\\/')}"`).test(b.body));
    const integOf = (fnLabel: string) => all.filter((b) => b.labels[0] === 'aws_apigatewayv2_integration' && b.body.includes(`aws_lambda_function.${fnLabel}.invoke_arn`));
    const fnLabel = (n: string) => all.find((b) => b.labels[0] === 'aws_lambda_function' && new RegExp(`function_name\\s*=\\s*"${n}"`).test(b.body))?.labels[1] ?? '';
    const routesTo = (n: string) => { const ig = integOf(fnLabel(n)); expect.soft(ig.length, `${n}: one integration`).toBe(1); return all.filter((b) => b.labels[0] === 'aws_apigatewayv2_route' && ig.some((i) => b.body.includes(`aws_apigatewayv2_integration.${i.labels[1]}.id`))).map((b) => ({ key: /route_key\s*=\s*"([^"]+)"/.exec(b.body)?.[1], body: stripComments(b.body) })); };
    const adminRoutes = routesTo('companyReplyAddress');
    expect.soft(adminRoutes.map((r) => r.key).sort(), 'companyReplyAddress: exactly its three routes').toEqual([ROUTE.del, ROUTE.get, ROUTE.put].sort());
    for (const r of adminRoutes) expect.soft(/api_id\s*=\s*aws_apigatewayv2_api\.employees_api\.id/.test(r.body) && /authorization_type\s*=\s*"JWT"/.test(r.body) && /authorizer_id\s*=\s*aws_apigatewayv2_authorizer\.employees_api_cognito\.id/.test(r.body), `${r.key}: employees API, Cognito authoriser`).toBe(true);
    const pubRoutes = routesTo('confirmReplyAddress');
    expect.soft(pubRoutes.map((r) => r.key).sort(), 'confirmReplyAddress: exactly its two routes').toEqual([ROUTE.check, ROUTE.confirm].sort());
    for (const r of pubRoutes) expect.soft(/api_id\s*=\s*aws_apigatewayv2_api\.employees_api\.id/.test(r.body) && !/authorization_type\s*=\s*"(JWT|CUSTOM|AWS_IAM)"/.test(r.body) && !/authorizer_id/.test(r.body), `${r.key}: employees API, no sign-in`).toBe(true);
    for (const n of ['companyReplyAddress', 'confirmReplyAddress']) {
      const perms = all.filter((b) => b.labels[0] === 'aws_lambda_permission' && b.body.includes(`aws_lambda_function.${fnLabel(n)}.`));
      expect.soft(perms.length === 1 && /source_arn\s*=\s*"\$\{aws_apigatewayv2_api\.employees_api\.execution_arn\}\//.test(perms[0]!.body), `${n}: one invoke permission, the employees API only`).toBe(true);
    }
    expect.soft(Boolean(route(ROUTE.check)) && Boolean(route(ROUTE.confirm)), 'the two public routes exist').toBe(true);
    // The throttles: as the invite routes (10 burst, 5 a second), on the employees API's stage, after the routes exist.
    const stage = stripComments(all.find((b) => b.labels[0] === 'aws_apigatewayv2_stage' && b.labels[1] === 'employees_api_default')?.body ?? '').replace(/\s+/g, ' ');
    for (const k of [ROUTE.check, ROUTE.confirm, 'POST /v1/invites/lookup']) {
      expect.soft(new RegExp(`route_settings \\{ route_key = "${k.replace(/[/]/g, '\\/')}" throttling_burst_limit = 10 throttling_rate_limit = 5 \\}`).test(stage), `${k}: throttled 10 burst, 5 a second`).toBe(true);
    }
    const dep = /depends_on = \[([^\]]*)\]/.exec(stage)?.[1] ?? '';
    for (const k of [ROUTE.check, ROUTE.confirm]) {
      const label = route(k)?.labels[1] ?? '?';
      expect.soft(dep.includes(`aws_apigatewayv2_route.${label}`), `the stage waits for ${k}'s route (${label})`).toBe(true);
    }
    // OpenAPI, the public list, the walk rows.
    const api = yamlLoad(readFileSync(join(REPO, 'api', 'openapi.yaml'), 'utf8')) as any;
    for (const k of [ROUTE.get, ROUTE.put, ROUTE.del]) {
      const [m, p] = k.split(' ') as [string, string];
      const o = api?.paths?.[p]?.[m.toLowerCase()];
      expect.soft([o?.security, o?.['x-tenant'], o?.['x-roles']], `OpenAPI ${k}: signed in, company from the sign-in, Administrators`).toEqual([[{ CognitoJWT: [] }], 'token', ['admin']]);
      expect.soft(JSON.stringify(o?.responses?.['403'] ?? ''), `OpenAPI ${k}: a 403 that says Forbidden`).toMatch(/Forbidden/);
    }
    expect.soft(JSON.stringify(api?.paths?.['/v1/admin/company/reply-address']?.put?.responses?.['429'] ?? null) !== 'null', 'OpenAPI PUT: the 429').toBe(true);
    for (const k of [ROUTE.check, ROUTE.confirm]) {
      const [m, p] = k.split(' ') as [string, string];
      const o = api?.paths?.[p]?.[m.toLowerCase()];
      expect.soft([o?.security, o?.['x-tenant'], o?.['x-roles']], `OpenAPI ${k}: public, company from the stored row`).toEqual([[], 'stored-record', []]);
    }
    const walk = JSON.parse(readFileSync(join(REPO, 'scripts', 'tenancy', 'ten-04-rows.json'), 'utf8'));
    for (const k of [ROUTE.get, ROUTE.put, ROUTE.del, ROUTE.check, ROUTE.confirm]) expect.soft(Boolean(walk[k]), `walk row for ${k}`).toBe(true);
    expect.soft([walk[ROUTE.check]?.kind, walk[ROUTE.confirm]?.kind], 'the public routes walk as stored').toEqual(['stored', 'stored']);
    expect.soft(walk[ROUTE.put]?.body?.tenant_id, 'the PUT walk row names company A in the body').toBe('$A');
    let routesCheck = { status: 0, out: '' };
    try { routesCheck.out = execFileSync('node', [join(REPO, 'scripts', 'ci', 'routes-match-openapi.mjs'), '--root', REPO], { cwd: REPO, encoding: 'utf8', stdio: 'pipe' }); } catch (e) { const x = e as { status?: number; stdout?: string; stderr?: string }; routesCheck = { status: x.status ?? 1, out: `${x.stdout ?? ''}${x.stderr ?? ''}` }; }
    expect.soft(routesCheck.status, `routes-match-openapi passes (public list and descriptions):\n${routesCheck.out.slice(-600)}`).toBe(0);
    // The seed: company C starts each dev run with no reply address (an update of existing fields only).
    const seed = readFileSync(join(REPO, 'scripts', 'ci', 'seed-dev.py'), 'utf8');
    const removes = [...seed.matchAll(/REMOVE[^"\n]*/g)].map((m) => m[0]).join(' ') + ' ' + (/REPLY_ADDRESS_FIELDS\s*=\s*\(([^)]*)\)/.exec(seed)?.[1] ?? '');
    expect.soft(REPLY_FIELDS.filter((f) => !new RegExp(`\\b${f}\\b`).test(seed)), 'seed-dev.py names all six reply address fields').toEqual([]);
    expect.soft(/REMOVE/.test(removes) && /WALK_TENANT_ID/.test(seed.slice(seed.search(/reply_address_sends/) - 2000, seed.search(/reply_address_sends/) + 2000)), 'seed-dev.py removes them from company C\'s card').toBe(true);
    expect.soft(/put_item\([^)]*REPLY|reply_address\s*"\s*:\s*\{\s*"S"/.test(seed), 'the seed writes no reply address').toBe(false);
    // ... and that removal runs: it sits in main() itself, or in a function main() calls (one level).
    const defs = [...seed.matchAll(/^def (\w+)\(/gm)].map((m, i, all) => ({ name: m[1]!, body: seed.slice(m.index!, all[i + 1]?.index ?? seed.length) }));
    const clears = (body: string) => /REMOVE/.test(body) && /reply_address_waiting|REPLY_ADDRESS_FIELDS/.test(body);
    const main = (defs.find((d) => d.name === 'main')?.body ?? '').replace(/#[^\n]*/g, '');
    const called = defs.filter((d) => d.name !== 'main' && clears(d.body)).some((d) => new RegExp(`\\b${d.name}\\(`).test(main));
    expect.soft(clears(main) || called, 'seed-dev.py main() runs the removal').toBe(true);
    // Packages: each function loads only @aws-sdk/*, node:* and what it ships; companyReplyAddress ships postmark with a lock file.
    for (const [fn, file] of [['companyReplyAddress', ADMIN_FN], ['confirmReplyAddress', LINK_FN]] as const) {
      const folder = dirname(file);
      const pkgFile = join(folder, 'package.json');
      expect(existsSync(pkgFile), `lambda/${fn}/package.json`).toBe(true);
      const deps = (JSON.parse(readFileSync(pkgFile, 'utf8')) as { dependencies?: Record<string, string> }).dependencies ?? {};
      if (Object.keys(deps).length) {
        expect.soft(existsSync(join(folder, 'package-lock.json')), `lambda/${fn} has packages, so it has a package-lock.json`).toBe(true);
        const lock = existsSync(join(folder, 'package-lock.json')) ? JSON.parse(readFileSync(join(folder, 'package-lock.json'), 'utf8')) : {};
        for (const n of Object.keys(deps)) expect.soft(Boolean(lock?.packages?.[`node_modules/${n}`]?.version), `the lock file holds ${n}`).toBe(true);
      }
      const seen = new Set<string>();
      const bare = new Set<string>();
      const follow = (f: string): void => {
        if (seen.has(f)) return;
        seen.add(f);
        const src = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
        for (const m of src.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)['"]([^'"]+)['"]/g)) {
          const spec = m[1]!;
          if (spec.startsWith('.')) {
            let p = resolve(dirname(f), spec);
            if (!existsSync(p) && existsSync(`${p}.mjs`)) p = `${p}.mjs`;
            if (!existsSync(p) && existsSync(`${p}.js`)) p = `${p}.js`;
            expect.soft(p.startsWith(join(REPO, 'lambda') + '/') && existsSync(p), `${relative(REPO, f)} imports ${spec}, inside lambda/`).toBe(true);
            if (existsSync(p)) follow(p);
          } else bare.add(spec);
        }
      };
      follow(file);
      const name = (b: string) => b.split('/').slice(0, b.startsWith('@') ? 2 : 1).join('/');
      expect.soft([...bare].filter((b) => !b.startsWith('node:') && !b.startsWith('@aws-sdk/') && !(name(b) in deps)), `${fn}: no package it does not ship`).toEqual([]);
      if (fn === 'confirmReplyAddress') expect.soft([...bare].filter((b) => /postmark/.test(b)), 'confirmReplyAddress sends no email').toEqual([]);
      if (fn === 'companyReplyAddress') expect.soft(['postmark' in deps, [...bare].some((b) => name(b) === 'postmark')], 'companyReplyAddress ships and loads postmark').toEqual([true, true]);
      for (const f of seen) if (/\.(m?js)$/.test(f)) expect.soft(/\bScan(Command)?\b/.test(readFileSync(f, 'utf8')) && f.includes(fn), `${relative(REPO, f)}: no Scan`).toBe(false);
    }
    expect.soft(existsSync(join(REPO, 'lambda', 'shared', 'reply-address-email.mjs')), 'the email is lambda/shared/reply-address-email.mjs').toBe(true);
    const emailSrc = existsSync(join(REPO, 'lambda', 'shared', 'reply-address-email.mjs')) ? readFileSync(join(REPO, 'lambda', 'shared', 'reply-address-email.mjs'), 'utf8') : '';
    expect.soft(/from\s+['"](@aws-sdk|postmark)/.test(emailSrc), 'the email file is pure (no AWS, no Postmark)').toBe(false);
    // On the pull request that brings the card in: API CORS unchanged, the declaration matches, the pins and permission checks pass.
    const base = baseCommit();
    if (landedAt(base, 'nh-394.spec.ts') && gitOk(base, 'lambda/companyReplyAddress/index.mjs')) return;
    const cors = (text: string) => { const m = /resource\s+"aws_apigatewayv2_api"\s+"employees_api"\s*\{[\s\S]*?cors_configuration\s*\{([\s\S]*?)\n\s*\}/.exec(stripComments(text)); return m?.[1]?.replace(/\s+/g, ' ').trim() ?? ''; };
    expect.soft(cors(readFileSync(join(REPO, 'infra', 'apigateway.tf'), 'utf8')), 'API CORS unchanged (no new header)').toBe(cors(git('show', `${base}:infra/apigateway.tf`)));
    // Its list of routes with no sign-in gains exactly the two link routes, nothing else.
    const publicOf = (t: string): string[] => [...(/const PUBLIC\s*=\s*\[([^\]]*)\]/.exec(t)?.[1] ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1]!);
    const pubNow = publicOf(readFileSync(join(REPO, 'scripts', 'ci', 'routes-match-openapi.mjs'), 'utf8'));
    const pubWas = publicOf(git('show', `${base}:scripts/ci/routes-match-openapi.mjs`));
    expect.soft(pubNow.filter((r) => !pubWas.includes(r)).sort(), 'the no-sign-in list gains exactly the two link routes').toEqual(['POST /v1/reply-address/check', 'POST /v1/reply-address/confirm']);
    expect.soft(pubWas.filter((r) => !pubNow.includes(r)), 'and loses none').toEqual([]);
    const declared = JSON.parse(readFileSync(join(__dirname, 'allow', 'nh-394.json'), 'utf8')) as { card: string };
    expect(declared.card, 'the declaration is the card\'s').toBe('nh-394');
    const pins = execFileSync('node', [join(__dirname, 'support', 'pins', 'pins.mjs'), 'check', '--root', REPO], { cwd: REPO, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    expect(pins, 'every guarded change is declared exactly').toMatch(/ok: every guarded change is declared exactly/);
    let check = { status: 0, out: '' };
    try { check.out = execFileSync('python3', [join(REPO, 'scripts', 'ci', 'check-permissions.py'), '--mode', 'enforce', '--base-ref', base], { cwd: REPO, encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 }); } catch (e) {
      const err = e as { status?: number; stdout?: string; stderr?: string };
      check = { status: err.status ?? 1, out: `${err.stdout ?? ''}${err.stderr ?? ''}` };
    }
    expect(check.status, `scripts/ci/check-permissions.py --mode enforce passes:\n${check.out.slice(-1200)}`).toBe(0);
  });
});

// ---------------------------------------------------------------- AC-A14 On pepla-dev (judged after merge)

test('AC-A14 @pepla-dev The real roles, the encrypted company list and the public route on company C: tf-b puts a blackhole address (200, GET shows it waiting); check with a random secret answers expired; DELETE then GET shows none; hr-c gets 403', async ({ page, signIn }, testInfo) => {
  test.skip(!ON_DEV, 'Runs on pepla-dev only: the other criteria hold the rest before merge.');
  test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once per dev run, at desktop.');
  test.setTimeout(6 * 60_000);
  const login = (p: string) => ({ email: process.env[`${p}_EMAIL`] ?? '', password: process.env[`${p}_PASSWORD`] ?? '' });
  const tfB = login('E2E_TF_B');
  const hrC = login('E2E_HR_C');
  expect(tfB.email && tfB.password, 'E2E_TF_B (tf-b, the Administrator of the walk company C) is set').toBeTruthy();
  expect(hrC.email && hrC.password, 'E2E_HR_C (hr-c, HR of company C) is set').toBeTruthy();
  const envText = readFileSync(join(__dirname, '..', '..', 'src', 'environments', 'environment.ts'), 'utf8');
  const apiUrl = /employeesApiUrl\s*:\s*['"]([^'"]+)['"]/.exec(envText)?.[1]?.replace(/\/+$/, '');
  expect(apiUrl, 'environment.ts names employeesApiUrl').toBeTruthy();
  const idToken = async (l: { email: string; password: string }): Promise<string> => {
    let token = '';
    const listen = async (r: import('@playwright/test').Response) => {
      if (!/cognito-idp\.[a-z0-9-]+\.amazonaws\.com/.test(r.url()) || r.request().method() !== 'POST') return;
      try { const b = (await r.json()) as { AuthenticationResult?: { IdToken?: string } }; if (b.AuthenticationResult?.IdToken) token = b.AuthenticationResult.IdToken; } catch { /* not JSON */ }
    };
    page.on('response', listen);
    await forgetSignIn(page);
    await signIn.open();
    await signIn.signInAs(l);
    await expect.poll(() => token, { message: `Cognito hands ${l.email.split('@')[0]} an ID token`, timeout: 30_000 }).not.toBe('');
    page.off('response', listen);
    return token;
  };
  const send = async (method: 'GET' | 'PUT' | 'POST' | 'DELETE', path: string, t: string | null, data?: unknown) => {
    const r = await page.request.fetch(`${apiUrl}${path}`, { method, headers: { ...(t ? { Authorization: `Bearer ${t}` } : {}), ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) }, ...(data === undefined ? {} : { data }) });
    const text = await r.text().catch(() => '');
    let body: any = null; try { body = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status(), body, text };
  };
  const address = `e2e.run-nh394-${Date.now()}@blackhole.postmarkapp.com`;
  const t = await idToken(tfB);
  try {
    const p = await send('PUT', '/v1/admin/company/reply-address', t, { address });
    expect(p.status, `the save (${p.text.slice(0, 300)})`).toBe(200);
    const g = await send('GET', '/v1/admin/company/reply-address', t);
    expect.soft([g.status, g.body?.waiting?.address], `GET shows it waiting (${g.text.slice(0, 300)})`).toEqual([200, address]);
    const c = await send('POST', '/v1/reply-address/check', null, { token: Buffer.alloc(32, 0x39).toString('base64url') });
    expect.soft([c.status, c.body], `check with a random secret (${c.text.slice(0, 300)})`).toEqual([200, { status: 'expired' }]);
  } finally {
    const d = await send('DELETE', '/v1/admin/company/reply-address', t);
    expect.soft(d.status, `remove (${d.text.slice(0, 300)})`).toBe(200);
    const g = await send('GET', '/v1/admin/company/reply-address', t);
    expect.soft([g.status, g.body], 'GET shows none').toEqual([200, { confirmed: null, waiting: null }]);
  }
  const h = await idToken(hrC);
  for (const [m, data] of [['GET', undefined], ['PUT', { address }], ['DELETE', undefined]] as const) {
    const r = await send(m, '/v1/admin/company/reply-address', h, data);
    expect.soft(r.status, `hr-c ${m}: 403`).toBe(403);
  }
});
