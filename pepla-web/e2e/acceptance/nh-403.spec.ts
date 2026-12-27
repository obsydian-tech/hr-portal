import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { ON_DEV, expect, test, type Login, type SignInPage } from './support/fixtures';
import { REPO } from './support/infra-harness';
import * as iv from './support/int-04/world';
import * as int01 from './support/int-01/world';
import { settings as tfSettings } from './support/rec-04/world';
import * as signUp from './support/nh-396/world';
import { ADDRESS, CASES, CODE, CODE_ADDRESS, CODE_IDS, CODE_SUB, KEYS, NAME, SINK, TENANTS, caseOf, codeEnv, codeEvent, codeTables, codeWords, fromParts, interviewMessage,
  named, noNameLines, oneLine, queueEvent, reminderTables, run, say, send, sendCode, shown, writes, type CaseKey, type Co, type Run } from './support/nh-403/world';
import * as tf from './support/nh-403/terraform';
import { forgetSignIn } from './support/sign-in-again';
import { baseCommit } from './support/rec-06.2/terraform';

/**
 * NH-403 (MT-02 step C) Emails go out in the company's name, from one sender setting. Lock nh-403.
 * Spec: onboarding-cards/specs/NH-403.md (spec check passed in round 2). Red tier: every email, IAM, a key line.
 *
 * AC-1 to AC-9 run once, at 1280, before merge. They run the real handlers in a fresh Node process each, against stand-ins for AWS and
 * Postmark (support/nh-403/fake-aws), over one table of cases: one case for each kind of company email (support/nh-403/world.ts, CASES).
 * AC-2 and AC-9 read Terraform. Nothing reaches AWS, Postmark or any AI, and every person, company and address is invented. AC-10 is the
 * one dev test, after merge.
 *
 * The choices these tests make where the spec is silent are T-403.1 to T-403.12 in cards/nh-403.md.
 * The address itself is never pinned: the handlers are given ADDRESS, a made-up one, and Terraform is only asked where its address comes from.
 */
const once = (ms = 240_000): void => {
  test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs the handlers and reads files.');
  test.setTimeout(ms);
};

const NAMELESS = undefined;
const ODD_HTML = '<b>A & B</b>';
const titleOf = (k: CaseKey, co: Co = 'A'): string => `${caseOf(k).title}, company ${co}`;
const textOf = (m: any): string => oneLine(m?.TextBody);
const all = (m: any): string => [m?.Subject, m?.TextBody, m?.HtmlBody].map((x) => String(x ?? '')).join('\n');

/** The invitation's moving parts: the link and the footer line (its people and dates), judged by the invitation's own older tests. */
function settled(text: string, company: string): string {
  const at = company.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text.replace(/https?:\/\/\S+#token=\S+/g, '{link}')
    .replace(new RegExp(`Sent by .{1,80}?, HR at ${at}, on \\d{1,2} \\w+ \\d{4}\\. The link works once and expires on \\d{1,2} \\w+ \\d{4}\\. If it has expired, ask .{1,80}? for a new one\\.`), `{footer ${company}}`);
}
/** What is left of an email's words once links are taken out: the address of the app may hold any word. */
const withoutLinks = (text: string): string => text.replace(/https?:\/\/[^\s"'<>)]+/g, '');
/** Q-403.3 (open): the two lines of "document to check" that keep today's words until Iggie gives others. Nothing else may be here. */
const OPEN_LINES: Partial<Record<CaseKey, string[]>> = { documentToCheck: ['Sign in to Naleko People to decide', 'Naleko People'] };
function nalekoLeft(k: CaseKey, m: any): string[] {
  const lines = [String(m?.Subject ?? ''), ...String(m?.TextBody ?? '').split('\n'), ...String(m?.HtmlBody ?? '').replace(/<head[\s\S]*?<\/head>/i, '').split(/<\/(?:p|h\d|td|a|div|li)>|<br\s*\/?>/i).map((x) => shown(x))];
  const open = OPEN_LINES[k] ?? [];
  return lines.map((l) => withoutLinks(l).replace(/[\s:.]+$/, '').trim()).filter((l) => /naleko/i.test(l) && !open.includes(l));
}
/** One email from the case's company, or a failed expectation that says what the run did. */
function theMail(r: Run, label: string): any {
  expect.soft(r.mails.length, `${label}: one email (${say(r)})`).toBe(1);
  return r.mails[0];
}
const cardOf = (k: CaseKey, name: string | undefined, co: Co = 'A') => {
  const c = caseOf(k);
  return named(k === 'reminder' ? reminderTables([co]) : c.tables(), c.ids[co], name);
};

// ---------------------------------------------------------------- AC-1 Sender name

test('AC-1 Sender name: every company email goes out From the company\'s name and the POSTMARK_SENDER_EMAIL address; a name holding a quote, a comma, angle brackets, a backslash, a line break, an invisible character or an email address stays one name with one address', () => {
  once(420_000);
  for (const k of KEYS) {
    const mail = theMail(send(k, 'A'), titleOf(k));
    expect.soft(fromParts(mail?.From), `${titleOf(k)}: From is "<name>" <address>, got ${JSON.stringify(mail?.From)}`).toEqual({ name: NAME.A, address: ADDRESS });
  }
  // The letters of the name that must still be there: spaces and the characters that are taken out are not judged.
  const kept = (v: string): string => v.replace(/["\\<>\s\p{Cc}\p{Cf}]/gu, '');
  const odd: [string, string][] = [
    ['quotes', 'The "Kestrel" Freight Co'],
    ['a comma', 'Kestrel, Baker and Sons'],
    ['angle brackets and an address', 'Kestrel <evil@bad.example>'],
    ['an address that closes the name', 'Kestrel" <evil@bad.example>, "x'],
    ['a backslash at the end', 'Kestrel Freight \\'],
    ['a line break', 'Kestrel\r\nBcc: evil@bad.example'],
    ['an invisible character and accents', 'Kes\u202Etrel Fr\u00e9ight\u200b Bj\u00f6rn'],
  ];
  for (const k of KEYS) {
    for (const [what, name] of odd) {
      const r = send(k, 'A', { tables: cardOf(k, name) });
      // The reply address function may refuse a name it cannot use (as it does today): then nothing is sent (T-403.6).
      if (k === 'replyAddress' && r.mails.length === 0) { expect.soft(r.response?.statusCode, `${titleOf(k)}, ${what}: refused`).toBeGreaterThanOrEqual(400); continue; }
      const from = theMail(r, `${titleOf(k)}, ${what}`)?.From;
      const parts = fromParts(from);
      expect.soft(parts?.address, `${titleOf(k)}, ${what}: one name and one address, got ${JSON.stringify(from)}`).toBe(ADDRESS);
      expect.soft(kept(parts?.name ?? ''), `${titleOf(k)}, ${what}: the name's letters are all there`).toBe(kept(name));
      expect.soft([r.mails[0]?.Cc ?? '', r.mails[0]?.Bcc ?? '', r.mails[0]?.Headers ?? ''], `${titleOf(k)}, ${what}: no other address`).toEqual(['', '', '']);
    }
  }
  // The password code, which has its own words and its own way to find the company.
  for (const [what, name] of [['a plain name', NAME.B], ...odd] as [string, string][]) {
    const r = sendCode({ tables: named(codeTables(['B']), CODE_IDS.B, name) });
    const parts = fromParts(theMail(r, `password code, ${what}`)?.From);
    expect.soft([parts?.address, kept(parts?.name ?? '')], `password code, ${what}: one name and one address, got ${JSON.stringify(r.mails[0]?.From)}`).toEqual([ADDRESS, kept(name)]);
  }
  // The test switches keep working: with a switch on its test value the company's email goes to the test address, never to the person (guard).
  const onTest: Partial<Record<CaseKey, Record<string, string>>> = {
    changeRequest: { PERSON_REQUEST_EMAIL_MODE: 'TEST_ADDRESS' }, itSetUp: { HM_IT_EMAIL_MODE: 'TEST_ADDRESS' }, firstAdministrator: {}, candidateNotice: {}, interview: {}, interviewerReminder: {}, approvedDraft: {}, template: {},
  };
  for (const [k, over] of Object.entries(onTest) as [CaseKey, Record<string, string>][]) {
    const m = theMail(send(k, 'A', { env: { ...caseOf(k).env, ...over } }), `${titleOf(k)}, switch on test`);
    expect.soft(String(m?.To), `${titleOf(k)}, switch on test: only the test address`).toMatch(/^[^@\s,]+@blackhole\.postmarkapp\.com$/);
  }
});

// ---------------------------------------------------------------- AC-2 One setting

test('AC-2 One setting: every POSTMARK_SENDER_EMAIL and the interview organiser come from var.sender_email of their own stack, directly or through a local; both defaults are the same single address; no sender setting holds a typed address', () => {
  once();
  const defaults = tf.STACKS.map((s) => ({ stack: s, ...tf.senderDefault(s) }));
  for (const d of defaults) {
    expect.soft(d.count, `${d.stack} has one variable "sender_email"`).toBe(1);
    expect.soft(d.value, `${d.stack}: its default is one plain address`).toMatch(/^[^\s@"<>,]+@[^\s@"<>,]+\.[^\s@"<>,]+$/);
    expect.soft(tf.senderTfvars(d.stack), `${d.stack}: no .tfvars file sets another`).toEqual([]);
  }
  expect.soft(defaults[0]!.value, 'the two defaults are equal').toBe(defaults[1]!.value);
  for (const stack of tf.STACKS) {
    const found = tf.senderSettings(stack);
    expect.soft(found.length, `${stack} has sender settings to judge`).toBeGreaterThan(0);
    expect.soft(found.filter((x) => tf.followed(stack, x.value) !== 'var.sender_email').map((x) => `${x.where} ${x.name} = ${x.value}`), `${stack}: every sender setting comes to var.sender_email`).toEqual([]);
  }
  // The functions of section 2 of the spec that send email: each has the setting, so none can fall back to something else.
  const senders = [...new Set(KEYS.map((k) => caseOf(k).fn)), 'cognitoEmailSender', 'signUpStart', 'selfSignUpCompany'];
  for (const fn of senders) {
    const f = tf.settingsOf(fn);
    expect.soft(f ? tf.followed(f.stack, f.env.get('POSTMARK_SENDER_EMAIL') ?? '(not set)') : '(no such function)', `${fn}: POSTMARK_SENDER_EMAIL`).toBe('var.sender_email');
  }
  const organiser = tf.settingsOf('scheduleInterview');
  expect.soft(organiser ? tf.followed(organiser.stack, organiser.env.get('INTERVIEW_ORGANISER_EMAIL') ?? '(not set)') : '(no such function)', 'scheduleInterview: INTERVIEW_ORGANISER_EMAIL').toBe('var.sender_email');
});

// ---------------------------------------------------------------- AC-3 Words

test('AC-3 Words: the invitation, document, reminder and code emails have exactly the approved words in subject, text and HTML; no company email says Naleko (the two open lines of "document to check" named here); a company called <b>A & B</b> shows as plain text in every HTML body', () => {
  once();
  for (const k of KEYS) {
    const c = caseOf(k);
    for (const name of [NAME.B, ODD_HTML]) {
      const label = `${titleOf(k, 'B')} "${name}"`;
      const r = send(k, 'B', { tables: cardOf(k, name, 'B') });
      if (k === 'replyAddress' && r.mails.length === 0 && name === ODD_HTML) continue; // T-403.6
      const m = theMail(r, label);
      if (c.words) {
        const want = c.words(name, 'B');
        expect.soft(m?.Subject, `${label}: subject`).toBe(want.subject);
        expect.soft(settled(textOf(m), name), `${label}: text`).toBe(want.text);
        expect.soft(settled(shown(m?.HtmlBody), name), `${label}: HTML as a reader sees it`).toBe(want.html);
      }
      if (c.template) continue; // its words are inside Postmark (Q-403.7)
      expect.soft(nalekoLeft(k, m), `${label}: no line says Naleko`).toEqual([]);
      expect.soft(/<b>\s*A\b/i.test(String(m?.HtmlBody ?? '')), `${label}: the name is escaped in the HTML`).toBe(false);
    }
  }
  // The password code: W-388.5 and W-388.6.
  for (const name of [NAME.B, ODD_HTML]) {
    const m = theMail(sendCode({ tables: named(codeTables(['B']), CODE_IDS.B, name) }), `password code "${name}"`);
    const want = codeWords(name);
    expect.soft([m?.Subject, textOf(m), shown(m?.HtmlBody)], `password code "${name}": subject, text and HTML`).toEqual([want.subject, want.text, want.html]);
    expect.soft(/<b>\s*A\b/i.test(String(m?.HtmlBody ?? '')), `password code "${name}": the name is escaped in the HTML`).toBe(false);
  }
});

const IV_AT = ['2026-12-03T07:30:00.000Z', '2026-12-10T12:15:00.000Z'] as const;
const booking = (o: Record<string, unknown> = {}) => ({ type: 'TECHNICAL', at: IV_AT[0], length_minutes: 75, where: 'IN_PERSON', place: iv.SECRET.place, panel: [iv.P.p1, iv.P.p2], guest_email: iv.SECRET.guest, ...o });
type IvStep = { step: string; r: iv.Run; status: number };
/** Book, reschedule (one panel member out, one in), replace the guest, cancel: together they queue all eleven interview emails. */
function interviews(name: string | undefined): IvStep[] {
  const { recruiter } = iv.W;
  const book = iv.book(recruiter, iv.K4.book, booking(), iv.withCompanyName(iv.withPanel(iv.world(), { candidate_interview_emails: 'ON' }), name));
  const id = (() => { try { return String(JSON.parse(book.response?.body ?? '{}').interview_id); } catch { return 'none'; } })();
  const move = iv.act(recruiter, iv.K4.book, id, { action: 'reschedule', at: IV_AT[1], place: iv.SECRET.place2, panel: [iv.P.p1, iv.P.p3] }, book.tables);
  const guest = iv.act(recruiter, iv.K4.book, id, { action: 'reschedule', guest_email: iv.SECRET.guest2 }, move.tables);
  const cancel = iv.act(recruiter, iv.K4.book, id, { action: 'cancel', reason: 'PANEL_NOT_AVAILABLE' }, guest.tables);
  return [['book', book], ['reschedule', move], ['replace the guest', guest], ['cancel', cancel]].map(([step, r]) => ({ step: step as string, r: r as iv.Run, status: Number((r as iv.Run).response?.statusCode) }));
}

test('AC-3 Interview emails: the eight that ended "Naleko People" end with the company\'s name, in the text and in the HTML; none of the eleven says Naleko; the name is read from the company card', () => {
  once();
  for (const name of [NAME.B, ODD_HTML]) {
    const steps = interviews(name);
    for (const s of steps) expect(s.status, `${s.step} answers (${JSON.stringify(s.r.response).slice(0, 200)})`).toBeLessThan(300);
    const mails = steps.flatMap((s) => iv.emailsOf(s.r));
    expect.soft([...new Set(mails.map((m) => m.template))].sort(), 'all eleven emails were queued').toEqual(['E1', 'E2', 'E3', 'E4C', 'E4G', 'E4P', 'E5C', 'E5G', 'E5P', 'E6G', 'E6P']);
    for (const m of mails) {
      const text = String(m.text);
      expect.soft(/naleko/i.test(withoutLinks(`${m.subject}\n${text}\n${iv.htmlAsText(m.html)}`)), `${m.template}: no Naleko in it`).toBe(false);
      expect.soft(/<b>\s*A\b/i.test(String(m.html)), `${m.template}: the name is escaped in the HTML`).toBe(false);
      if (!['E1', 'E2', 'E4P', 'E4G', 'E5P', 'E5G', 'E6P', 'E6G'].includes(m.template)) continue;
      expect.soft(text.trimEnd().split('\n').at(-1), `${m.template}: the last line of the text`).toBe(name);
      expect.soft(iv.htmlAsText(m.html).trimEnd().split('\n').at(-1), `${m.template}: the last line of the HTML`).toBe(name);
    }
  }
});

// ---------------------------------------------------------------- AC-4 Company B walk

/** Nothing of company A (its name or id) anywhere in what was handed to Postmark. */
function onlyB(m: any, idA: string, label: string): void {
  expect.soft(fromParts(m?.From), `${label}: from company B (got ${JSON.stringify(m?.From)})`).toEqual({ name: NAME.B, address: ADDRESS });
  const whole = JSON.stringify(m ?? '');
  expect.soft([whole.includes(NAME.A), whole.includes(idA)], `${label}: neither A's name nor A's id is in the email`).toEqual([false, false]);
}

test('AC-4 Company B walk: an email caused by company B names B and never A, also straight after one for A in the same warm function; a company id or name planted in a body, a query, a header or an event changes nothing', () => {
  once();
  for (const k of KEYS) {
    const c = caseOf(k);
    const planted = send(k, 'B', { planted: true });
    const m = theMail(planted, `${titleOf(k, 'B')}, company A planted`);
    onlyB(m, c.ids.A, `${titleOf(k, 'B')}, company A planted`);
    const plain = send(k, 'B');
    expect.soft([m?.Subject, settled(textOf(m), NAME.B)], `${titleOf(k, 'B')}: the planted fields change no word`).toEqual([plain.mails[0]?.Subject, settled(textOf(plain.mails[0]), NAME.B)]);

    // One warm process: A, then B, then (where the event may come again) A.
    if (k === 'reminder') {
      const r = send(k, 'B', { tables: reminderTables(['A', 'B']) });
      expect.soft(r.mails.map((x) => fromParts(x.From)?.name).sort(), `${c.title}: one run, one email from each company (${say(r)})`).toEqual([NAME.A, NAME.B].sort());
      for (const x of r.mails) if (fromParts(x.From)?.name === NAME.B) onlyB(x, c.ids.A, `${c.title}, B after A in one run`);
      const people = r.mails.map((x) => `${fromParts(x.From)?.name} ${x.To}`).sort();
      const alone = [send(k, 'A'), send(k, 'B')].map((x) => `${fromParts(x.mails[0]?.From)?.name} ${x.mails[0]?.To}`).sort();
      expect.soft(people, `${c.title}: each person hears from their own company`).toEqual(alone);
      continue;
    }
    const b = c.event('B');
    // createEmployee: the two companies register two different people.
    if (k === 'invitation') { const j = JSON.parse(b.body); b.body = JSON.stringify({ ...j, email: `b-${j.email}`, id_number: undefined }); }
    // The queue: two different interview emails (the same id twice is one email, whoever it is for).
    if (k === 'interview') { const j = JSON.parse(b.Records[0].body); b.Records[0].body = JSON.stringify({ ...j, email_id: 'iv-nh403#1#E1#person-2' }); }
    const r = send(k, 'B', { events: [c.event('A'), b] });
    expect.soft(r.mails.length, `${c.title}: A then B in one warm function, two emails (${say(r)})`).toBe(2);
    expect.soft(fromParts(r.mails[0]?.From)?.name, `${c.title}: the first is A's`).toBe(NAME.A);
    onlyB(r.mails[1], c.ids.A, `${c.title}, B straight after A`);
  }
  // The queue hands over several messages at once: A's and B's in one batch.
  const pair = send('interview', 'B', { events: [queueEvent({ ...interviewMessage(), tenant_id: CASES.interview.ids.A }, { ...interviewMessage({ email_id: 'iv-nh403#1#E1#person-2' }), tenant_id: CASES.interview.ids.B })] });
  expect.soft(pair.mails.map((m) => fromParts(m.From)?.name), 'one batch with a message of A and one of B: each its own name').toEqual([NAME.A, NAME.B]);

  // The interview emails' own words, made by scheduleInterview: company A books, then company B, in one warm function.
  {
    let t = iv.withCompanyName(iv.withCompanyName(iv.world(), NAME.A, iv.A), NAME.B, iv.B);
    t = iv.withPanel(t, { interview_emails: 'ON' }, iv.B);
    const ask = (who: iv.Caller, cand: string, panel: string[], other: string) => int01.apiEvent({
      route: iv.ROUTE.book, who, path: { id: cand }, body: { type: 'TECHNICAL', at: IV_AT[0], length_minutes: 75, where: 'IN_PERSON', place: iv.SECRET.place, panel },
      headers: { 'Idempotency-Key': int01.newKey(), 'x-tenant-id': other }, query: { tenant_id: other },
    });
    const r = run('scheduleInterview', [ask(iv.W.recruiter, iv.K4.book, [iv.P.p1], iv.B), ask(iv.W.recruiterB, iv.K4.bee, [iv.P.pB], iv.A)], {
      tables: t as any, cognito: { users: iv.pool() }, now: iv.NOW,
      env: { ...tfSettings({ ROLES_TABLE_NAME: 'talent-flow-roles', IDEMPOTENCY_TABLE: iv.TABLE.idempotency, TOKEN_TTL_DAYS: '7' }), FRONTEND_URL: iv.FRONT, INTERVIEW_ORGANISER_EMAIL: iv.ORGANISER },
    });
    const got = r.calls.filter((c) => c.service === 'sqs').map((c) => c.body).filter((b) => b?.type === 'INTERVIEW_EMAIL');
    expect.soft(got.map((m) => [m.tenant_id, String(m.text).trimEnd().split('\n').at(-1)]), `interview words: A books, then B, one warm function (${say(r)})`).toEqual([[iv.A, NAME.A], [iv.B, NAME.B]]);
  }

  // The password code: two sign-ins, one warm function; and everything a caller of Cognito can send names A.
  const second = 'sub-nh403-reset-0002';
  const tables = codeTables(['A']);
  tables[TENANTS]!.push(...codeTables(['B'], second)[TENANTS]!.filter((r) => r['pk']?.S === `USER#${second}`));
  const lying = codeEvent({ sub: second, more: { clientMetadata: { tenant_id: CODE_IDS.A, company: NAME.A } } });
  Object.assign(lying.request.userAttributes, { 'custom:tenant_id': CODE_IDS.A, 'custom:company': NAME.A });
  const codes = sendCode({ tables, event: [codeEvent(), lying] });
  expect.soft(codes.mails.map((m) => m.Subject), `password code: A's sign-in, then B's (${say(codes)})`).toEqual([codeWords(NAME.A).subject, codeWords(NAME.B).subject]);
  onlyB(codes.mails[1], CODE_IDS.A, 'password code, B straight after A');
  expect.soft(textOf(codes.mails[1]), 'password code, B\'s words').toBe(codeWords(NAME.B).text);
});

// ---------------------------------------------------------------- AC-5 No name, no email

/** Every name, address and person a NO_COMPANY_NAME line may not hold. */
const PRIVATE = /@|Kestrel|Umoya|Naledi|Dlamini|Bongani|Ndlovu|Amahle|Zulu|Jane|Zanele|Khumalo|Smith|Thandi|Sipho|Thandeka|Mahlaba|Dube|Nkosi|\b(?:John|Mary|Bea|Doe|Sam)\b/;

test('AC-5 No name, no email: with no name on the card, a name with nothing left once cleaned, or a failure of the name\'s own read, nothing is sent, no claim is written and one NO_COMPANY_NAME line holds no name or address; once the name is back the same event sends exactly one email', () => {
  once(420_000);
  for (const k of KEYS) {
    const c = caseOf(k);
    const ways: [string, () => Run][] = [
      ['no name on the card', () => send(k, 'A', { tables: cardOf(k, NAMELESS) })],
      ['a name of only quotes and brackets', () => send(k, 'A', { tables: cardOf(k, ' "<>" ') })],
    ];
    // The first Administrator and reply address functions use the card they have already read, so no read of theirs is only for the name.
    if (k !== 'firstAdministrator' && k !== 'replyAddress') ways.push(['the name\'s own read fails', () => send(k, 'A', { cardFails: { id: c.ids.A, after: c.readsBefore } })]);
    const invitation = k === 'invitation' || k === 'invitationAgain';
    for (const [what, go] of ways) {
      const label = `${titleOf(k)}, ${what}`;
      const r = go();
      expect.soft(r.mails.length, `${label}: nothing is sent (${say(r)})`).toBe(0);
      const lines = noNameLines(r);
      expect.soft(lines.length, `${label}: one NO_COMPANY_NAME line (${say(r)})`).toBe(1);
      expect.soft(lines.filter((l) => PRIVATE.test(l)), `${label}: the line holds no name and no address`).toEqual([]);
      // Invitations keep today's behaviour: the person is registered and the link is made, only the email is missing.
      if (!invitation) expect.soft(writes(r).map((w) => `${w.op} ${w.table}`), `${label}: no claim, no other write`).toEqual([]);
      if (c.noName === 'throws') {
        const again = c.fn === 'sendTalentFlowNotification' ? (r.response?.batchItemFailures ?? []).length === 1 : r.error !== undefined;
        expect.soft(again, `${label}: the run fails, so it is tried again (${say(r)})`).toBe(true);
        expect.soft(PRIVATE.test(r.error?.message ?? ''), `${label}: the error holds no name and no address`).toBe(false);
      }
      if (k === 'invitation') continue; // The person exists now: the invitation is sent again with "send again" (the next case).
      const back = send(k, 'A', { tables: named(r.tables, c.ids.A, NAME.A) });
      expect.soft(back.mails.length, `${label}: once the name is back, the same event sends one email (${say(back)})`).toBe(1);
      expect.soft(fromParts(back.mails[0]?.From)?.name, `${label}: and it is the company's`).toBe(NAME.A);
      const priv = (x: Run): number => x.logs.filter((l) => PRIVATE.test(l)).length;
      expect.soft(priv(r), `${label}: no other line of that run gives a name or address that a normal send does not log`).toBeLessThanOrEqual(priv(back));
      if (k === 'template') expect.soft((back.tables['talent-flow-notifications'] ?? []).length, `${label}: one in-app notice after both runs, not two`).toBe(1);
    }
  }
  // A company with no name does not stop the reminders of the others, and is reminded once it has one.
  const ids = CASES.reminder.ids;
  const r = send('reminder', 'A', { tables: named(reminderTables(['A', 'B']), ids.A, NAMELESS) });
  expect.soft(r.mails.map((m) => fromParts(m.From)?.name), `reminders: A has no name, B's person still hears (${say(r)})`).toEqual([NAME.B]);
  expect.soft(noNameLines(r).length, 'reminders: one NO_COMPANY_NAME line').toBe(1);
  const next = send('reminder', 'A', { tables: named(r.tables, ids.A, NAME.A) });
  expect.soft(next.mails.map((m) => fromParts(m.From)?.name), `reminders: the next run mails A's person once and B's not again (${say(next)})`).toEqual([NAME.A]);
  // One message of a nameless company does not hold up another company's in the same batch.
  const batch = send('interview', 'B', { tables: cardOf('interview', NAMELESS), events: [queueEvent({ ...interviewMessage(), tenant_id: CASES.interview.ids.A }, { ...interviewMessage({ email_id: 'iv-nh403#1#E1#person-2' }), tenant_id: CASES.interview.ids.B })] });
  expect.soft([batch.mails.map((m) => fromParts(m.From)?.name), batch.response?.batchItemFailures], 'one batch: B\'s goes, only A\'s message is tried again').toEqual([[NAME.B], [{ itemIdentifier: 'nh403-m-1' }]]);
});

// ---------------------------------------------------------------- AC-6 The code always goes

test('AC-6 The code always goes: one membership row gives that company\'s words; no row, several rows, no name, a failed read or a slow read give the plain words with the right code, handed to Postmark within two seconds of looking; the code, the address and the company name are never logged', () => {
  once();
  const failed = (message: string, ops: string[]) => ({ service: 'dynamodb', ops, message });
  const code = '204861';
  const event = codeEvent({ code });
  const runs: [string, string | null, Run][] = [
    ['one row', NAME.B, sendCode({ event })],
    ['one row, reads that take 0.3 s', NAME.B, sendCode({ event, slowMs: 300 })],
    ['no row', null, sendCode({ event, tables: codeTables([]) })],
    ['two rows', null, sendCode({ event, tables: codeTables(['A', 'B']) })],
    ['no name on the card', null, sendCode({ event, tables: named(codeTables(['B']), CODE_IDS.B, NAMELESS) })],
    ['a name of only quotes and brackets', null, sendCode({ event, tables: named(codeTables(['B']), CODE_IDS.B, '"<>"') })],
    ['no company card at all', null, sendCode({ event, tables: (() => { const t = codeTables(['B']); t[TENANTS] = t[TENANTS]!.filter((r) => r['pk']?.S !== `TENANT#${CODE_IDS.B}`); return t; })() })],
    ['the row read fails', null, sendCode({ event, fail: failed('fake: no access', ['Query']) })],
    ['the card read fails', null, sendCode({ event, cardFails: { id: CODE_IDS.B, after: 0 } })],
    ['no TENANTS_TABLE setting', null, sendCode({ event, env: { ...codeEnv, TENANTS_TABLE: undefined } })],
    // Two reads of 1.9 s: nearly four seconds when each read has its own limit, or none.
    ['slow reads', null, sendCode({ event, slowMs: 1900 })],
    ['reads that hang', null, sendCode({ event, slowMs: 20_000 })],
  ];
  for (const [what, company, r] of runs) {
    const m = theMail(r, `code, ${what}`);
    const want = codeWords(company, code);
    expect.soft([m?.To, m?.Subject, textOf(m), shown(m?.HtmlBody)], `code, ${what}: the address, subject, text and HTML`).toEqual([CODE_ADDRESS, want.subject, want.text, want.html]);
    if (company) expect.soft(fromParts(m?.From), `code, ${what}: from the company`).toEqual({ name: company, address: ADDRESS });
    else expect.soft(m?.From, `code, ${what}: from the bare address (T-403.3)`).toBe(ADDRESS);
    expect.soft(r.error, `code, ${what}: the function does not fail`).toBeUndefined();
    const logs = r.logs.join('\n');
    expect.soft([logs.includes(code), logs.includes(CODE_ADDRESS), /Umoya|Kestrel/.test(logs), logs.includes(String(event.request.code))], `code, ${what}: no code, address, company name or locked code in the logs`).toEqual([false, false, false, false]);
    if (/slow|hang/.test(what)) {
      const t = Number(r.calls.find((c) => c.service === 'postmark')?.t) - r.t0;
      expect.soft(t, `code, ${what}: handed to Postmark in time (two seconds and some room), took ${Math.round(t)} ms`).toBeLessThan(3_300);
    }
  }
  // The dev test table: the new "subject" field, only where the setting names the table and only for a test address.
  const box = 'zanele.reset@blackhole.postmarkapp.com';
  const sink = (o: { email: string; table?: string; company?: boolean }) =>
    sendCode({ event: codeEvent({ email: o.email }), env: { ...codeEnv, RESET_TEST_SINK_TABLE: o.table }, tables: codeTables(o.company === false ? [] : ['B']) }).tables[SINK] ?? [];
  const row = sink({ email: box, table: SINK });
  expect.soft(row.map((x) => [x['email']?.S, x['code']?.S, x['subject']?.S, Object.keys(x).sort()]), 'the test table row holds the subject that was sent').toEqual([[box, CODE, codeWords(NAME.B).subject, ['code', 'email', 'expiresAt', 'subject']]]);
  expect.soft(sink({ email: box, table: SINK, company: false }).map((x) => x['subject']?.S), 'also when the company is not known').toEqual([codeWords(null).subject]);
  expect.soft([sink({ email: CODE_ADDRESS, table: SINK }), sink({ email: box })], 'no row for a real address, and none without the setting').toEqual([[], []]);
  // The company is found by the sign-in's own id.
  const other = sendCode({ event: codeEvent({ sub: 'sub-nh403-somebody-else' }), tables: codeTables(['B'], CODE_SUB) });
  expect.soft(other.mails[0]?.Subject, 'another sign-in gets the plain words').toBe(codeWords(null).subject);
});

// ---------------------------------------------------------------- AC-7 Interview emails

test('AC-7 Interview emails: with no company name every one of them, the panel\'s too, is skipped as NO_COMPANY_NAME and the booking, the change and the cancel still answer as today; the organiser in the calendar file is the bare address', () => {
  once();
  const withName = interviews(NAME.B);
  const without = interviews(NAMELESS);
  expect(withName.map((s) => s.status), 'the four steps answer').toEqual([201, 200, 200, 200]);
  withName.forEach((s, i) => {
    const bare = without[i]!;
    expect.soft(bare.status, `${s.step}: answers the same with no company name (${JSON.stringify(bare.r.response).slice(0, 200)})`).toBe(s.status);
    expect.soft(iv.emailsOf(bare.r).map((m) => m.template), `${s.step}: nothing is queued`).toEqual([]);
    expect.soft(iv.skips(bare.r), `${s.step}: every email it would have queued is counted as NO_COMPANY_NAME`).toEqual({ NO_COMPANY_NAME: iv.emailsOf(s.r).length });
    for (const m of iv.emailsOf(s.r).filter((x) => x.attachment)) {
      const line = iv.icsLines(iv.fileOf(m)).filter((l) => l.startsWith('ORGANIZER'));
      expect.soft(line.map((l) => l.slice(l.search(/mailto:/i)).toLowerCase()), `${s.step} ${m.template}: the organiser is the bare address`).toEqual([`mailto:${iv.ORGANISER}`]);
    }
  });
  expect.soft(iv.ivRow(without[0]!.r.tables, iv.K4.book, String(JSON.parse(without[0]!.r.response?.body ?? '{}').interview_id)), 'the booking is stored').toBeTruthy();
});

// ---------------------------------------------------------------- AC-8 Naleko's own emails

test('AC-8 Naleko\'s own: the sign-up code and "already have an account" emails come from "Naleko People" with today\'s words; "A company signed up" is as today, from the bare address', () => {
  once();
  const journey = signUp.made();
  const first = journey.s.mails[0];
  expect(journey.s.mails.length, 'the start sends the code email').toBe(1);
  expect.soft(fromParts(first?.From), `the code email, got ${JSON.stringify(first?.From)}`).toEqual({ name: 'Naleko People', address: signUp.SENDER });
  const codeText = `Your code is ${journey.code} It works for 15 minutes. If you did not ask for this, ignore this email.`;
  expect.soft([first?.Subject, textOf(first), shown(first?.HtmlBody)], 'the code email\'s words').toEqual(['Your code to create your company account', codeText, codeText]);

  const known = signUp.start(signUp.form({ email: signUp.MAIL.knownBox }));
  const lead = 'You already have an account Someone asked to create a company account with this email. You already have an account, so we did not make a new one. Sign in, or reset your password if you have forgotten it.';
  expect(known.mails.length, 'a known address gets the other email').toBe(1);
  expect.soft(fromParts(known.mails[0]?.From), `"already have an account", got ${JSON.stringify(known.mails[0]?.From)}`).toEqual({ name: 'Naleko People', address: signUp.SENDER });
  expect.soft([known.mails[0]?.Subject, textOf(known.mails[0]).replace(/https?:\/\/\S+/, '{link}'), shown(known.mails[0]?.HtmlBody)], 'its words').toEqual(['You already have an account', `${lead} Sign in: {link}`, `${lead} Sign in`]);

  const notice = journey.c.mails[0];
  expect(journey.c.mails.length, 'the confirm sends the notice to Naleko').toBe(1);
  expect.soft([notice?.From, notice?.Subject], 'the notice: bare address, today\'s subject').toEqual([signUp.SENDER, 'A company signed up']);
  expect.soft(String(notice?.TextBody).split('\n').filter(Boolean).map((l) => l.replace(/:.*$/, '')), 'the notice: today\'s lines').toEqual(['A company signed up', 'Company', 'Country', 'Administrator', 'Email', 'Company id', 'Time']);
});

// ---------------------------------------------------------------- AC-9 Permissions

const LIST = 'aws_dynamodb_table.tenants.arn';
const keysOf = (l: { cond: Record<string, Record<string, unknown>> | null }): string => JSON.stringify(l.cond);
const only = (k: string): string => JSON.stringify({ 'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': [k] } });
const POLICY = { code: 'infra/aws_iam_role_policy.cognito_email_sender', request: 'infra/aws_iam_role_policy.send_person_request_email' } as const;
const NEW_LINES = [
  `${POLICY.code}\nAllow dynamodb:GetItem ${LIST} ${only('TENANT#*')}`, `${POLICY.code}\nAllow dynamodb:Query ${LIST} ${only('USER#*')}`, `${POLICY.request}\nAllow dynamodb:GetItem ${LIST} ${only('TENANT#*')}`,
].sort();
const KEY_ROLES = ['aws_iam_role.cognito_email_sender.arn', 'aws_iam_role.send_person_request_email.arn'];

test('AC-9 Permissions: the password code role may Query USER# rows and GetItem TENANT# rows of the company list, the change request role may GetItem TENANT# rows, and nothing else on it (no index, wildcard or write); both roles read through the key; both functions have TENANTS_TABLE; allow/nh-403.json declares exactly these, and nothing else moves in IAM or kms.tf', () => {
  once();
  const now = tf.iamOwners();
  const about = (owner: string) => tf.statements(now[owner]).filter((l) => /^dynamodb:/.test(l.action) && (/tenants/.test(l.resource) || l.resource === '*')).map((l) => `${owner}\n${l.effect} ${l.action} ${l.resource} ${keysOf(l)}`);
  expect.soft([...about(POLICY.code), ...about(POLICY.request)].sort(), 'the two roles\' lines on the company list').toEqual(NEW_LINES);
  const reads = tf.readList(now);
  for (const role of KEY_ROLES) expect.soft(reads.filter((x) => x === role).length, `${role} is on the key's read list once`).toBe(1);
  for (const fn of ['cognitoEmailSender', 'sendPersonRequestEmail']) expect.soft(tf.settingsOf(fn)?.env.get('TENANTS_TABLE'), `${fn}: TENANTS_TABLE`).toBe('aws_dynamodb_table.tenants.name');

  expect.soft(tf.settingsOf('cognitoEmailSender')?.env.has('LEGACY_TENANT_ID'), 'cognitoEmailSender has no LEGACY_TENANT_ID: a sign-in with no company gets the plain words, never the first company\'s name (D-403.5)').toBe(false);

  const file = join(__dirname, 'allow', 'nh-403.json');
  const declared = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { card?: string; iam?: { role: string; line: string }[]; files?: Record<string, unknown> | { path?: string }[] }) : {};
  expect.soft(declared.card, 'the declaration is this card\'s').toBe('nh-403');
  const lines = (declared.iam ?? []).map((g) => `${g.role}\n${g.line}`);
  expect.soft(lines.filter((l) => !/dynamodb_read_role_arns/.test(l)).sort(), 'it declares the three lines').toEqual(NEW_LINES);
  expect.soft(lines.filter((l) => /dynamodb_read_role_arns/.test(l)).length, 'and the key\'s read list').toBe(1);

  // On the pull request that brings the build in: compared with develop, only these three lines and two entries are new, and none is gone.
  const base = baseCommit();
  if (!tf.landing(base)) return;
  const was = tf.iamOwners(base);
  const diff = (from: tf.Owners, to: tf.Owners) => Object.entries(to).flatMap(([o, ls]) => ls.filter((l) => !(from[o] ?? []).includes(l) && !/^dynamodb_read_role_arns = /.test(l)).map((l) => `${o}\n${l}`)).sort();
  expect.soft(diff(was, now), 'new IAM lines').toEqual(NEW_LINES);
  expect.soft(diff(now, was), 'IAM lines that are gone').toEqual([]);
  const before = tf.readList(was);
  expect.soft([reads.filter((x) => !before.includes(x)).sort(), before.filter((x) => !reads.includes(x))], 'the key\'s read list: these two in, none out').toEqual([KEY_ROLES, []]);
});

// ---------------------------------------------------------------- AC-10 On pepla-dev, after merge

/** How far the function's clock may be behind this machine's (D: a small margin; a row of an earlier run is minutes older). */
const CLOCK_MARGIN_S = 30;

function devSetting(key: 'employeesApiUrl'): string {
  const text = readFileSync(join(REPO, 'pepla-web', 'src', 'environments', 'environment.ts'), 'utf8');
  const value = new RegExp(`${key}\\s*:\\s*['"\`]([^'"\`]+)['"\`]`).exec(text)?.[1] ?? '';
  expect(value, `environment.ts has pepla-dev's ${key}, not the placeholder`).not.toMatch(/^$|\.invalid\b|not-configured|NotConfigured/);
  return value.replace(/\/+$/, '');
}
/** Signs in on /sign-in and gives back the ID token Cognito handed over. */
async function idToken(page: Page, signIn: SignInPage, login: Login): Promise<string> {
  let token = '';
  const listen = async (r: import('@playwright/test').Response) => {
    if (!/cognito-idp\.[a-z0-9-]+\.amazonaws\.com/.test(r.url()) || r.request().method() !== 'POST') return;
    try { const b = (await r.json()) as { AuthenticationResult?: { IdToken?: string } }; if (b.AuthenticationResult?.IdToken) token = b.AuthenticationResult.IdToken; } catch { /* not JSON */ }
  };
  page.on('response', listen);
  await signIn.open();
  await signIn.signInAs(login);
  await expect.poll(() => token, { message: 'Cognito hands company B\'s HR login an ID token', timeout: 30_000 }).not.toBe('');
  page.off('response', listen);
  return token;
}
/** The dev test table's row for the address: only the subject and the expiry are read, never the code. Dev only. */
function sinkRow(email: string): { subject: string; expiresAt: number } | null {
  const table = process.env['RESET_TEST_SINK_TABLE'] ?? SINK;
  expect(table, 'the test table is a dev table').toMatch(/-dev-/);
  const out = execFileSync('aws', ['dynamodb', 'get-item', '--region', 'af-south-1', '--table-name', table, '--key', JSON.stringify({ email: { S: email } }), '--projection-expression', 'subject, expiresAt', '--consistent-read', '--output', 'json'], { encoding: 'utf8' });
  const item = out.trim() ? (JSON.parse(out) as { Item?: { subject?: { S?: string }; expiresAt?: { N?: string } } }).Item : undefined;
  return item ? { subject: item.subject?.S ?? '', expiresAt: Number(item.expiresAt?.N ?? 0) } : null;
}

test('AC-10 @pepla-dev Company B\'s HR test login asks for a password code: the email went out with the subject "Your {company B\'s name} code", the name as the app itself gives it', async ({ page, signIn }) => {
  test.skip(!ON_DEV, 'Runs on pepla-dev only, after the merge and deploy.');
  test.skip(test.info().project.name !== 'desktop-1280', 'Runs once, at one width.');
  test.setTimeout(240_000);
  const login = { email: process.env['E2E_B_HR_EMAIL'] ?? '', password: process.env['E2E_B_HR_PASSWORD'] ?? '' };
  expect(Boolean(login.email && login.password), 'company B\'s HR login (E2E_B_HR_EMAIL, E2E_B_HR_PASSWORD) is set in the main run').toBe(true);
  expect(/@blackhole\.postmarkapp\.com$/i.test(login.email), 'it is a test address: only those are written to the dev test table').toBe(true);
  const token = await idToken(page, signIn, login);
  const answer = await page.request.get(`${devSetting('employeesApiUrl')}/v1/company`, { headers: { Authorization: `Bearer ${token}` } });
  expect(answer.status(), `GET /v1/company as company B's HR: ${await answer.text()}`).toBe(200);
  const company = String(((await answer.json()) as { name?: string }).name ?? '');
  expect(company, 'the app names company B').not.toBe('');

  // The app's own "forgot password" page. The code is never read or used, so the login keeps its password.
  await forgetSignIn(page);
  await page.goto('/forgot-password');
  await page.getByLabel('Email', { exact: true }).fill(login.email);
  const asked = Math.floor(Date.now() / 1000);
  await page.getByRole('button', { name: 'Send code', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Enter the code', exact: true })).toBeVisible();
  let row: { subject: string; expiresAt: number } | null = null;
  for (const until = Date.now() + 90_000; Date.now() < until; ) {
    const seen = sinkRow(login.email);
    if (seen && seen.expiresAt >= asked + 900 - CLOCK_MARGIN_S) { row = seen; break; }
    await new Promise((r) => setTimeout(r, 3_000));
  }
  expect(row, 'a new row for company B\'s HR login is in the dev test table within 90 seconds (written only after Postmark took the email)').not.toBeNull();
  expect(row!.subject, 'the subject that was sent names company B').toBe(`Your ${company} code`);
});
