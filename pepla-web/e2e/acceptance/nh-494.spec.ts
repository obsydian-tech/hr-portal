import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ON_DEV, expect, test } from './support/fixtures';
import { INFRA, REPO, attributes, blocks, stripComments, tfFiles } from './support/infra-harness';
import * as page from './support/nh-391/world';

/**
 * NH-494, lock nh-494: Naleko is told when a company it has not met yet changes its name.
 * The real manageCompany runs on NH-391's stand-ins (support/nh-391, not changed; its Postmark stand-in records every send and fails
 * every send when world.postmarkFail is set). Nothing reaches AWS or Postmark. Every company, person and address is invented.
 * Spec: onboarding-cards/specs/NH-494.md (AC-1 to AC-9). Choices made here (T-494.x): onboarding-cards/nh-494/NH-494-tests-for-review.md.
 *
 * No word of the email is approved (Q-494.1), so no test pins its subject, its labels or any text of the new file (standing line 14).
 * The email is judged by the four facts it must hold, by what it must not hold, and by being exactly what the new pure
 * renameNoticeEmail({ oldName, newName, tenantId, at }) (spec, "What to build" 1) gives for the saved rename.
 * "A not-met company" is company B on a self sign-up card that holds invite_limit 20 (lambda/shared/create-company.mjs).
 */
test.beforeEach(() => {
  test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs handlers and shows no page.');
  test.setTimeout(300_000);
});

// ------------------------------------------------------------------------------------------------------------ the world
const OLD = 'Dlamini Logistics';
const NEW = 'Umoya Traders';
const BLACKHOLE = '@blackhole.postmarkapp.com';
const SENDER = 'nh494-sender@naleko-test.example';
const NALEKO_BOX = 'nh494-naleko-office@naleko-test.example';
/** What Terraform gives manageCompany after the build, less the mode (each test sets or leaves out the mode itself). */
const MAILENV = { POSTMARK_API_TOKEN: 'nh494-fake-token', POSTMARK_SENDER_EMAIL: SENDER };
const s = (v: string) => ({ S: v });
const SELF = { created_by: s('self-sign-up'), how: s('self-sign-up'), terms_version: s('2026-12-01'), terms_accepted_at: s('2026-12-20T08:00:00.000Z') };
/** Company B signed itself up and Naleko has not met it yet. */
const notMet = (name = OLD, extra: page.Row = {}) => page.world({ cardB: page.card(page.B, name, { ...SELF, invite_limit: { N: '20' }, ...extra }) });
/** Company B signed itself up and Naleko has met it (the lift script removed invite_limit and set met_at). */
const met = () => page.world({ cardB: page.card(page.B, OLD, { ...SELF, met_at: s('2026-12-22T08:00:00.000Z') }) });
/** Company B made by Naleko (never held invite_limit). */
const nalekoMade = () => page.world({ cardB: page.card(page.B, OLD, { modules: { SS: ['onboarding'] }, created_by: s(page.OPERATOR), how: s('naleko-script') }) });

type Env = Record<string, string>;
type Go = { env?: Env; claims?: Record<string, unknown>; fail?: unknown; extra?: Record<string, unknown> };
/** B's Administrator saves `body` (version 0 unless given), with the mail settings unless `env` replaces them. */
function renameB(w: page.World, body: Record<string, unknown>, go: Go = {}): page.Run {
  return page.save({ version: 0, ...body }, go.claims ? { claims: go.claims } : { who: 'adminB' }, { world: w, env: go.env ?? MAILENV, fail: go.fail, extra: go.extra });
}
const say = (r: page.Run) => `${r.status} ${r.error ? `${r.error.name}: ${r.error.message.slice(0, 300)}` : r.raw.slice(0, 200)}`;
const sent = (r: page.Run): any[] => r.mail as any[];
const toOf = (r: page.Run) => sent(r).map((m) => String(m?.To ?? ''));
/** Every address field of every email: To, Cc, Bcc and ReplyTo (a copy to a real address is a send to a real address). */
const everyAddress = (r: page.Run) => sent(r).flatMap((m) => ['To', 'Cc', 'Bcc', 'ReplyTo'].map((k) => String(m?.[k] ?? '')).filter((v) => v !== ''));
/** History lines the run added for B. */
const newLines = (r: page.Run, before: page.World) => {
  const had = new Set(page.historyOf(before, page.B).map((l) => l['sk']));
  return page.historyOf(r, page.B).filter((l) => !had.has(l['sk']));
};
/** Text with HTML entities read back (&amp; &lt; &gt; &quot; &#39; &#NN; &#xNN;), to find a value the HTML holds escaped. */
const decode = (html: string) => html
  .replace(/&#x([0-9a-f]+);/gi, (_m, h: string) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_m, d: string) => String.fromCodePoint(Number(d)))
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
const failLines = (r: page.Run) => r.logs.filter((l) => l.includes('Rename notice failed'));
const wordsOf = (name: string) => name.split(/[^A-Za-z]+/).filter((w) => w.length >= 4);

/** The new pure file, if it exists (it does not before the build). */
const NOTICE_FILE = join(REPO, 'lambda', 'shared', 'rename-notice.mjs');
type Notice = (a: { oldName: string; newName: string; tenantId: string; at: string }) => { subject: string; html: string; text: string };
async function noticeFn(): Promise<Notice> {
  expect(existsSync(NOTICE_FILE), 'lambda/shared/rename-notice.mjs exists').toBe(true);
  const m = (await import(pathToFileURL(NOTICE_FILE).href)) as { renameNoticeEmail?: Notice };
  expect(typeof m.renameNoticeEmail, 'it exports renameNoticeEmail').toBe('function');
  return m.renameNoticeEmail!;
}

/** The one saved rename of a not-met company, with the email it sent. Fails when there is not exactly one email. */
function oneNotice(r: page.Run, before: page.World, oldName: string, newName: string): { m: any; at: string } {
  expect(r.error, `manageCompany ran (${say(r)})`).toBeUndefined();
  expect(r.status, `the save is answered as today (${say(r)})`).toBe(200);
  expect(r.body?.details?.name, 'the answer holds the new name').toBe(newName);
  expect(page.cardOf(r, page.B)?.['name'], 'the card holds the new name').toBe(newName);
  const lines = newLines(r, before);
  expect(lines.length, 'one new history line').toBe(1);
  expect(page.changesOf(lines[0]!).find((c) => c.field === 'name'), 'the line holds the rename').toEqual({ field: 'name', from: oldName, to: newName });
  expect(sent(r).length, `exactly one email (sends: ${JSON.stringify(toOf(r))})`).toBe(1);
  return { m: sent(r)[0], at: String(lines[0]!['at']) };
}

// ================================================================================================================ AC-1
test('AC-1 Told: a not-met company renames itself; 200 as today and one email to the test mailbox holding the old name, the new name, the company id and the save\'s time', async () => {
  const before = notMet();
  const r = renameB(before, { name: NEW });
  const { m, at } = oneNotice(r, before, OLD, NEW);
  expect.soft(at, 'the history line has a time').toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  expect.soft(String(m.To).endsWith(BLACKHOLE), `to the test mailbox only (${m.To})`).toBe(true);
  expect.soft(everyAddress(r).every((a) => a.endsWith(BLACKHOLE)), `no Cc, Bcc or Reply-To to a real address (${JSON.stringify(everyAddress(r))})`).toBe(true);
  expect.soft(m.From, 'from the bare sender address (D-494.8)').toBe(SENDER);
  const text = String(m.TextBody ?? '');
  const html = decode(String(m.HtmlBody ?? ''));
  for (const [what, v] of [['the old name', OLD], ['the new name', NEW], ['the company id', page.B], ['the time of the save', at]] as const) {
    expect.soft(text.includes(v), `the text part holds ${what} (${v})`).toBe(true);
    expect.soft(html.includes(v), `the HTML part holds ${what} (${v})`).toBe(true);
  }
  // Only the four facts (D-494.5): not the Administrator who saved, nor their address, nor the other company.
  for (const v of [page.PERSON.adminB, page.MAIL.adminB, page.SUB.adminB, page.NAME.A, page.A]) {
    expect.soft(`${text}\n${html}\n${m.Subject ?? ''}`.includes(v), `the email does not hold ${v}`).toBe(false);
  }
  // Old and new the right way round: the email is exactly what the new pure file gives for this rename, and that file tells the two apart.
  const notice = await noticeFn();
  const want = notice({ oldName: OLD, newName: NEW, tenantId: page.B, at });
  expect.soft({ Subject: m.Subject, HtmlBody: m.HtmlBody, TextBody: m.TextBody }, 'the email is renameNoticeEmail({ oldName, newName, tenantId, at }) of the saved rename').toEqual({ Subject: want.subject, HtmlBody: want.html, TextBody: want.text });
  const swapped = notice({ oldName: NEW, newName: OLD, tenantId: page.B, at });
  expect.soft(swapped.text === want.text || swapped.html === want.html, 'renameNoticeEmail tells the old name from the new one').toBe(false);
  expect.soft(typeof want.subject === 'string' && want.subject.trim().length > 0, 'it has a subject').toBe(true);
});

// ================================================================================================================ AC-2
test('AC-2 Only on a rename: no email for a not-met company\'s country-only save, a save that changes nothing, a reserved or bad name, an out-of-date save, a manager, a paused company, or a save whose transaction fails', () => {
  const before = notMet();
  const cases: [string, page.Run, number][] = [
    ['a save that changes only the country', renameB(before, { country: 'ZM' }), 200],
    ['a save that changes nothing (the same name)', renameB(before, { name: OLD }), 200],
    ['a reserved name (NH-482)', renameB(before, { name: 'Nedbank Logistics' }), 400],
    ['a bad name (digits only)', renameB(before, { name: '12345' }), 400],
    ['an empty name', renameB(before, { name: '' }), 400],
    ['an out-of-date save', renameB(before, { version: 7, name: NEW }), 409],
    ['a manager', renameB(before, { name: NEW }, { claims: page.claims('adminB', { 'cognito:groups': '[manager]' }) }), 403],
    ['an HR person who is not an Administrator', renameB(before, { name: NEW }, { claims: page.claims('adminB', { 'cognito:groups': '[hr_staff]' }) }), 403],
    ['a paused company', renameB(before, { name: NEW }, { claims: page.claims('adminB', { company_paused: 'true' }) }), 403],
    ['a save whose transaction fails', renameB(before, { name: NEW }, { fail: { service: 'dynamodb', ops: ['TransactWriteItems'], name: 'InternalServerError', message: 'nh494 failed write' } }), 500],
  ];
  for (const [what, r, status] of cases) {
    expect.soft(r.error, `${what}: manageCompany ran`).toBeUndefined();
    expect.soft(r.status, `${what}: answered as today (${say(r)})`).toBe(status);
    expect.soft(toOf(r), `${what}: no email, not even a failed one`).toEqual([]);
    expect.soft(failLines(r), `${what}: no notice was tried`).toEqual([]);
  }
  // The country-only save really saved, and the failed one wrote nothing: the cases are what they say.
  expect.soft(page.cardOf(cases[0]![1], page.B)?.['country'], 'the country-only save saved').toBe('ZM');
  expect.soft(page.cardOf(cases[9]![1], page.B)?.['name'], 'the failed save left the old name').toBe(OLD);
  expect.soft(newLines(cases[9]![1], before).length, 'the failed save wrote no history line').toBe(0);
  // Proof the same world does send for a real rename (so the silence above is not a world that never sends).
  const control = renameB(before, { name: NEW });
  expect(sent(control).length, `control: the same company's rename sends one email (${say(control)})`).toBe(1);
});

// ================================================================================================================ AC-3
test('AC-3 Met and Naleko-made companies: the same rename on a met card, on a Naleko-made card and on the founding company is saved with 200 and sends no email', () => {
  const cases: [string, page.World, 'adminA' | 'adminB'][] = [
    ['a met company (met_at, no invite_limit)', met(), 'adminB'],
    ['a Naleko-made company', nalekoMade(), 'adminB'],
  ];
  for (const [what, w, who] of cases) {
    const r = page.save({ version: 0, name: NEW }, { who }, { world: w, env: MAILENV });
    expect.soft(r.error, `${what}: manageCompany ran`).toBeUndefined();
    expect.soft([r.status, r.body?.details?.name, page.cardOf(r, page.B)?.['name']], `${what}: saved as today (${say(r)})`).toEqual([200, NEW, NEW]);
    expect.soft(newLines(r, w).length, `${what}: the rename is in the history`).toBe(1);
    expect.soft(toOf(r), `${what}: no email`).toEqual([]);
    expect.soft(failLines(r), `${what}: no notice was tried`).toEqual([]);
  }
  const founding = page.world();
  const f = page.save({ version: 0, name: 'Kestrel Freight Holdings' }, { who: 'adminA' }, { world: founding, env: MAILENV });
  expect.soft([f.status, page.cardOf(f, page.A)?.['name']], `the founding company: saved (${say(f)})`).toEqual([200, 'Kestrel Freight Holdings']);
  expect.soft(toOf(f), 'the founding company: no email').toEqual([]);
  // Control: only invite_limit makes the difference.
  const control = renameB(notMet(), { name: NEW });
  expect(sent(control).length, `control: the not-met card sends one (${say(control)})`).toBe(1);
});

// ================================================================================================================ AC-4
test('AC-4 Name and other fields together: a not-met company changes its name and its country in one save; one email, with the names, and the country is not in it', async () => {
  const before = notMet();
  const r = renameB(before, { name: NEW, country: 'ZM' });
  expect(page.cardOf(r, page.B)?.['country'], `the country was saved too (${say(r)})`).toBe('ZM');
  const { m, at } = oneNotice(r, before, OLD, NEW);
  const all = `${m.Subject ?? ''}\n${m.TextBody ?? ''}\n${decode(String(m.HtmlBody ?? ''))}`;
  expect.soft([all.includes(OLD), all.includes(NEW)], 'the email holds both names').toEqual([true, true]);
  expect.soft(/\bZM\b|Zambia/.test(all), 'the new country is not in it').toBe(false);
  expect.soft(/\bZA\b|South Africa/.test(all), 'the old country is not in it').toBe(false);
  const want = (await noticeFn())({ oldName: OLD, newName: NEW, tenantId: page.B, at });
  expect.soft({ Subject: m.Subject, HtmlBody: m.HtmlBody, TextBody: m.TextBody }, 'the same email a rename alone sends').toEqual({ Subject: want.subject, HtmlBody: want.html, TextBody: want.text });
});

// ================================================================================================================ AC-5
test('AC-5 A failed notice keeps the save: Postmark throws; 200 with the new name, card and history line written, and one log line with "Rename notice failed", the company id and the error name, and neither name', () => {
  const before = notMet();
  const r = renameB(before, { name: NEW }, { extra: { postmarkFail: true } });
  expect(r.error, `manageCompany ran (${say(r)})`).toBeUndefined();
  expect.soft([r.status, r.body?.details?.name], `answered 200 with the new name (${say(r)})`).toEqual([200, NEW]);
  expect.soft(page.cardOf(r, page.B)?.['name'], 'the card holds the new name').toBe(NEW);
  const lines = newLines(r, before);
  expect.soft(lines.map((l) => page.changesOf(l).find((c) => c.field === 'name')), 'the history line is written').toEqual([{ field: 'name', from: OLD, to: NEW }]);
  expect.soft(sent(r).length, 'the send was tried once').toBe(1);
  const fl = failLines(r);
  expect(fl.length, `one "Rename notice failed" line (logs: ${JSON.stringify(r.logs).slice(0, 600)})`).toBe(1);
  const line = fl[0]!;
  expect.soft(line.includes(page.B), 'it holds the company id').toBe(true);
  expect.soft(line.includes('PostmarkError'), 'it holds the error name').toBe(true);
  for (const v of [OLD, NEW, ...wordsOf(OLD), ...wordsOf(NEW), SENDER, BLACKHOLE, 'nh494-fake-token', 'the server is unavailable', page.MAIL.adminB]) {
    expect.soft(line.includes(v), `it does not hold ${v}`).toBe(false);
  }
});

// ================================================================================================================ AC-6
test('AC-6 Mode: unset, empty or TEST_ADDRESS sends only to the test mailbox; NALEKO only to SIGN_UP_NOTICE_EMAIL; NALEKO with no address fails the notice and keeps the save; an unknown value stops the function; SIGN_UP_NOTICE_MODE does not count; a missing Postmark setting breaks no save', () => {
  const before = notMet();
  const toTest = (what: string, r: page.Run) => {
    expect.soft(r.status, `${what}: 200 (${say(r)})`).toBe(200);
    const to = toOf(r);
    expect.soft(to.length === 1 && to[0]!.endsWith(BLACKHOLE) && to[0] !== NALEKO_BOX, `${what}: only the test mailbox (${JSON.stringify(to)})`).toBe(true);
    expect.soft(everyAddress(r).every((a) => a.endsWith(BLACKHOLE) && a !== NALEKO_BOX), `${what}: no Cc, Bcc or Reply-To outside the test mailbox (${JSON.stringify(everyAddress(r))})`).toBe(true);
  };
  toTest('the mode not set at all', renameB(before, { name: NEW }, { env: { ...MAILENV, SIGN_UP_NOTICE_EMAIL: NALEKO_BOX } }));
  toTest('the mode empty', renameB(before, { name: NEW }, { env: { ...MAILENV, RENAME_NOTICE_MODE: '', SIGN_UP_NOTICE_EMAIL: NALEKO_BOX } }));
  toTest('TEST_ADDRESS', renameB(before, { name: NEW }, { env: { ...MAILENV, RENAME_NOTICE_MODE: 'TEST_ADDRESS', SIGN_UP_NOTICE_EMAIL: NALEKO_BOX } }));
  toTest('SIGN_UP_NOTICE_MODE NALEKO alone', renameB(before, { name: NEW }, { env: { ...MAILENV, SIGN_UP_NOTICE_MODE: 'NALEKO', SIGN_UP_NOTICE_EMAIL: NALEKO_BOX } }));
  toTest('SIGN_UP_NOTICE_MODE NALEKO with RENAME_NOTICE_MODE TEST_ADDRESS', renameB(before, { name: NEW }, { env: { ...MAILENV, SIGN_UP_NOTICE_MODE: 'NALEKO', RENAME_NOTICE_MODE: 'TEST_ADDRESS', SIGN_UP_NOTICE_EMAIL: NALEKO_BOX } }));

  const naleko = renameB(before, { name: NEW }, { env: { ...MAILENV, RENAME_NOTICE_MODE: 'NALEKO', SIGN_UP_NOTICE_EMAIL: NALEKO_BOX } });
  expect.soft(naleko.status, `NALEKO: 200 (${say(naleko)})`).toBe(200);
  expect.soft(toOf(naleko), 'NALEKO: only to SIGN_UP_NOTICE_EMAIL').toEqual([NALEKO_BOX]);
  expect.soft(everyAddress(naleko), 'NALEKO: no Cc, Bcc or Reply-To').toEqual([NALEKO_BOX]);

  const noBox = renameB(before, { name: NEW }, { env: { ...MAILENV, RENAME_NOTICE_MODE: 'NALEKO' } });
  expect.soft(noBox.error, 'NALEKO, no address: manageCompany ran').toBeUndefined();
  expect.soft([noBox.status, noBox.body?.details?.name, page.cardOf(noBox, page.B)?.['name'], newLines(noBox, before).length], `NALEKO, no address: the save stands (${say(noBox)})`).toEqual([200, NEW, NEW, 1]);
  expect.soft(toOf(noBox), 'NALEKO, no address: no email').toEqual([]);
  expect.soft(failLines(noBox).length, 'NALEKO, no address: one "Rename notice failed" line').toBe(1);
  const emptyBox = renameB(before, { name: NEW }, { env: { ...MAILENV, RENAME_NOTICE_MODE: 'NALEKO', SIGN_UP_NOTICE_EMAIL: '' } });
  expect.soft([emptyBox.status, toOf(emptyBox).length, failLines(emptyBox).length], `NALEKO, an empty address: 200, no email, one failed line (${say(emptyBox)})`).toEqual([200, 0, 1]);

  // A non-empty unknown value: the function does not start; no answer, no AWS call, no email, for a save or a read.
  for (const v of ['REAL', 'naleko', 'test_address', ' ']) {
    for (const [what, r] of [
      ['a save', renameB(before, { name: NEW }, { env: { ...MAILENV, RENAME_NOTICE_MODE: v, SIGN_UP_NOTICE_EMAIL: NALEKO_BOX } })],
      ['a read', page.read({ who: 'adminB' }, { world: before, env: { ...MAILENV, RENAME_NOTICE_MODE: v } })],
    ] as const) {
      expect.soft([r.error !== undefined, r.response === undefined, page.awsCalls(r).length, toOf(r).length], `RENAME_NOTICE_MODE ${JSON.stringify(v)}, ${what}: refuses to start (${say(r)})`).toEqual([true, true, 0, 0]);
    }
  }

  // No Postmark settings at all (every older test runs this way): nothing breaks at load; a not-met rename keeps its save and logs the failure.
  const bare = page.save({ version: 0, name: NEW }, { who: 'adminB' }, { world: before });
  expect.soft(bare.error, 'no Postmark settings: manageCompany ran').toBeUndefined();
  expect.soft([bare.status, page.cardOf(bare, page.B)?.['name'], toOf(bare).length, failLines(bare).length], `no Postmark settings, a not-met rename: 200, saved, no email, one failed line (${say(bare)})`).toEqual([200, NEW, 0, 1]);
  const bareMet = page.save({ version: 0, name: NEW }, { who: 'adminB' }, { world: met() });
  expect.soft([bareMet.status, toOf(bareMet).length, failLines(bareMet).length], `no Postmark settings, a met rename: 200, no email, nothing tried (${say(bareMet)})`).toEqual([200, 0, 0]);
  const bareRead = page.read({ who: 'adminB' }, { world: before });
  expect.soft(bareRead.status, `no Postmark settings, a read: 200 (${say(bareRead)})`).toBe(200);
  const noToken = renameB(before, { name: NEW }, { env: { POSTMARK_SENDER_EMAIL: SENDER } });
  expect.soft([noToken.status, page.cardOf(noToken, page.B)?.['name'], toOf(noToken).length, failLines(noToken).length], `no Postmark token: 200, saved, no email, one failed line (${say(noToken)})`).toEqual([200, NEW, 0, 1]);
});

// ================================================================================================================ AC-7
test('AC-7 Escaped: names with < > & and quotes are escaped in the HTML part and no link holds any part of either name', () => {
  const oldName = "Dlamini's & Sons";
  const newName = '<b>Acme</b> & "Coastal"';
  const before = notMet(oldName);
  const r = renameB(before, { name: newName });
  const { m } = oneNotice(r, before, oldName, newName);
  const html = String(m.HtmlBody ?? '');
  expect.soft(/<\/?b>/i.test(html), 'the <b> of the name is not markup').toBe(false);
  expect.soft(html.includes('<b>Acme'), 'the new name is not there raw').toBe(false);
  expect.soft(html.match(/&(?!(?:#\d+|#x[0-9a-f]+|[a-z]+);)/gi) ?? [], 'every & in the HTML is escaped').toEqual([]);
  const read = decode(html);
  expect.soft([read.includes(oldName), read.includes(newName)], 'read back, the HTML holds both names').toEqual([true, true]);
  expect.soft([String(m.TextBody).includes(oldName), String(m.TextBody).includes(newName)], 'the text part holds both names as typed').toEqual([true, true]);
  const links = [...html.matchAll(/\b(?:href|src|action|formaction|xlink:href)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi)].map((x) => decode(x[1]!));
  for (const w of [...wordsOf(oldName), ...wordsOf(newName)]) {
    expect.soft(links.filter((l) => l.toLowerCase().includes(w.toLowerCase())), `no link holds "${w}"`).toEqual([]);
  }
});

// ================================================================================================================ AC-8
test('AC-8 Nothing leaks: no log line of a sent, failed, refused, unsent or no-address run holds the old or the new name, or an address', () => {
  const before = notMet();
  const runs: [string, page.Run][] = [
    ['sent', renameB(before, { name: NEW })],
    ['sent to Naleko', renameB(before, { name: NEW }, { env: { ...MAILENV, RENAME_NOTICE_MODE: 'NALEKO', SIGN_UP_NOTICE_EMAIL: NALEKO_BOX } })],
    ['Postmark failed', renameB(before, { name: NEW }, { extra: { postmarkFail: true } })],
    ['NALEKO, no address', renameB(before, { name: NEW }, { env: { ...MAILENV, RENAME_NOTICE_MODE: 'NALEKO' } })],
    ['no Postmark settings', page.save({ version: 0, name: NEW }, { who: 'adminB' }, { world: before })],
    ['name and country', renameB(before, { name: NEW, country: 'ZM' })],
    ['reserved', renameB(before, { name: 'Nedbank Logistics' })],
    ['out of date', renameB(before, { version: 7, name: NEW })],
    ['failed save', renameB(before, { name: NEW }, { fail: { service: 'dynamodb', ops: ['TransactWriteItems'], name: 'InternalServerError', message: 'nh494 failed write' } })],
    ['met', page.save({ version: 0, name: NEW }, { who: 'adminB' }, { world: met(), env: MAILENV })],
  ];
  expect(sent(runs[0]![1]).length, `the first run did send (${say(runs[0]![1])})`).toBe(1);
  for (const [what, r] of runs) {
    expect.soft(r.error, `${what}: manageCompany ran`).toBeUndefined();
    for (const v of [OLD, NEW, 'Nedbank Logistics', NALEKO_BOX, SENDER, BLACKHOLE]) {
      expect.soft(r.logs.filter((l) => l.includes(v)), `${what}: no log line holds ${v}`).toEqual([]);
    }
  }
});

// ================================================================================================================ AC-9
test('AC-9 Settings and alarm: manageCompany gets the four settings, the mode is TEST_ADDRESS by default and turned on nowhere, the role gains nothing, postmark is shipped, and the alarms module watches "Rename notice failed"', () => {
  const all = blocks(tfFiles(), 'resource');
  const fn = all.find((b) => b.labels[0] === 'aws_lambda_function' && /function_name\s*=\s*"manageCompany"/.test(b.body));
  expect(fn, 'a function named manageCompany').toBeTruthy();
  const fb = stripComments(fn!.body);
  const setting = (k: string) => new RegExp(`\\b${k}\\s*=\\s*([^\\n]+)`).exec(fb)?.[1]?.trim() ?? '';
  expect.soft(setting('POSTMARK_API_TOKEN'), 'POSTMARK_API_TOKEN from the Postmark parameter, as for the other senders').toBe('data.aws_ssm_parameter.postmark_token.value');
  expect.soft(setting('POSTMARK_SENDER_EMAIL'), 'POSTMARK_SENDER_EMAIL is the bare sender address').toBe('var.sender_email');
  expect.soft(setting('SIGN_UP_NOTICE_EMAIL'), 'SIGN_UP_NOTICE_EMAIL is the sign-up notice\'s address').toBe('var.sign_up_notice_email');
  const modeExpr = setting('RENAME_NOTICE_MODE');
  const modeVar = /^var\.(\w+)$/.exec(modeExpr)?.[1];
  expect(modeVar, `RENAME_NOTICE_MODE is a variable (${modeExpr})`).toBeTruthy();
  expect.soft(modeVar, 'its own variable, not the sign-up notice\'s mode').not.toBe('sign_up_notice_mode');
  const v = blocks(tfFiles(), 'variable').find((b) => b.labels[0] === modeVar);
  expect(v, `variable "${modeVar}" exists`).toBeTruthy();
  const vb = stripComments(v!.body);
  expect.soft(attributes(vb).get('default'), 'its default is TEST_ADDRESS').toBe('"TEST_ADDRESS"');
  const cond = /validation\s*\{[\s\S]*?condition\s*=\s*([^\n]+)/.exec(vb)?.[1] ?? '';
  expect.soft(/"TEST_ADDRESS"/.test(cond) && /"NALEKO"/.test(cond) && cond.includes(`var.${modeVar}`), `it is checked against TEST_ADDRESS and NALEKO (${cond})`).toBe(true);
  // Turned on nowhere: no tfvars file and no workflow sets it.
  const tfvars = ['infra/env', 'infra'].flatMap((d) => (existsSync(join(REPO, d)) ? readdirSync(join(REPO, d)).filter((f) => f.endsWith('.tfvars')).map((f) => join(REPO, d, f)) : []));
  expect(tfvars.some((f) => /(^|\/)dev\.tfvars$/.test(f)), 'infra/env/dev.tfvars is read').toBe(true);
  for (const f of tfvars) expect.soft(new RegExp(`^\\s*${modeVar}\\s*=`, 'm').test(readFileSync(f, 'utf8')), `${relative(REPO, f)} does not set ${modeVar}`).toBe(false);
  for (const wf of readdirSync(join(REPO, '.github', 'workflows'))) {
    const t = readFileSync(join(REPO, '.github', 'workflows', wf), 'utf8');
    expect.soft(new RegExp(`${modeVar}\\s*=|RENAME_NOTICE_MODE\\s*[:=]`, 'i').test(t), `${wf} does not set the rename notice mode`).toBe(false);
  }
  // The role gains nothing for the notice: Postmark is an HTTPS call with the token passed as a setting.
  const roleLabel = /role\s*=\s*aws_iam_role\.([\w-]+)\.arn/.exec(fb)?.[1] ?? '';
  expect(roleLabel, 'manageCompany has its own role').toBeTruthy();
  const onRole = all.filter((b) => /^aws_iam_(role_policy|role_policy_attachment|policy_attachment)$/.test(b.labels[0]!) && new RegExp(`aws_iam_role\\.${roleLabel}\\.(name|id|arn)`).test(b.body));
  expect.soft(onRole.map((b) => b.labels[0]), 'one inline policy and no attached policy on the role').toEqual(['aws_iam_role_policy']);
  const pol = stripComments(onRole.map((b) => b.body).join('\n'));
  expect.soft(pol.match(/"(ssm|secretsmanager|kms|ses|sns|sqs|lambda|events|states):[A-Za-z*]+"/g) ?? [], 'no Parameter Store, Secrets Manager, KMS, SES, SNS, SQS, Lambda, EventBridge or Step Functions action').toEqual([]);
  // Shipped: postmark is a dependency of manageCompany, in the range selfSignUpCompany ships.
  const deps = (f: string) => (JSON.parse(readFileSync(join(REPO, 'lambda', f, 'package.json'), 'utf8')) as { dependencies?: Record<string, string> }).dependencies ?? {};
  expect.soft(deps('manageCompany')['postmark'], 'manageCompany ships postmark, in selfSignUpCompany\'s range').toBe(deps('selfSignUpCompany')['postmark']);
  expect.soft(typeof deps('manageCompany')['postmark'], 'it is under dependencies').toBe('string');
  // The alarm: a filter on manageCompany's log group for the exact words of the log line, and an alarm on its metric to the ops topic.
  const alarmFiles = readdirSync(join(INFRA, 'modules', 'alarms')).filter((f) => f.endsWith('.tf')).map((f) => join(INFRA, 'modules', 'alarms', f));
  const res = blocks(alarmFiles, 'resource');
  const filters = res.filter((b) => b.labels[0] === 'aws_cloudwatch_log_metric_filter' && /log_group_name\s*=\s*"\/aws\/lambda\/manageCompany"/.test(b.body) && /pattern\s*=\s*"[^\n]*Rename notice failed/.test(b.body));
  expect(filters.length, 'one log filter on /aws/lambda/manageCompany for "Rename notice failed"').toBe(1);
  const fbody = stripComments(filters[0]!.body);
  expect.soft(/\bname\s*=\s*"RenameNoticeFailed"/.test(fbody), 'the filter is RenameNoticeFailed').toBe(true);
  const metric = /metric_transformation\s*\{[\s\S]*?\bname\s*=\s*"([^"]+)"/.exec(fbody)?.[1];
  const ns = /metric_transformation\s*\{[\s\S]*?namespace\s*=\s*"([^"]+)"/.exec(fbody)?.[1];
  const alarm = res.find((b) => b.labels[0] === 'aws_cloudwatch_metric_alarm' && /alarm_name\s*=\s*"naleko-manageCompany-RenameNoticeFailed"/.test(b.body));
  expect(alarm, 'an alarm naleko-manageCompany-RenameNoticeFailed').toBeTruthy();
  const a = attributes(stripComments(alarm!.body));
  expect.soft([a.get('metric_name'), a.get('namespace')], 'the alarm reads the filter\'s metric').toEqual([`"${metric}"`, `"${ns}"`]);
  expect.soft(a.get('alarm_actions'), 'it goes to the ops topic').toBe('[aws_sns_topic.naleko_ops.arn]');
  expect.soft([a.get('threshold'), a.get('comparison_operator')], 'one failure is enough').toEqual(['1', '"GreaterThanOrEqualToThreshold"']);
});
