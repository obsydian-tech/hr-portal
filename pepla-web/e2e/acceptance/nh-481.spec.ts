import { ON_DEV, expect, test } from './support/fixtures';
import { ADDRESS, NAME, caseOf, oneLine, run, say, shown, type CaseKey, type Co, type Tables } from './support/nh-403/world';
import * as copies from './support/onb-20/email';

/**
 * NH-481, lock nh-481: a name or a document type shows as plain text in the "document approved" and "onboarding complete" emails.
 * The real sendNotificationEmail runs on NH-403's stand-ins (support/nh-403/world.ts, not changed). Nothing reaches AWS or Postmark.
 * Spec: onboarding-cards/specs/NH-481.md. Card notes: cards/nh-481.md.
 */
test.beforeEach(() => {
  test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs the handler and shows no page.');
  test.setTimeout(180_000);
});

type Kind = Extract<CaseKey, 'documentApproved' | 'onboardingComplete' | 'newCopy' | 'documentToCheck'>;
/** What is stored. `first` null: the row has no first name at all. `type` undefined: the stand-in's own (BANK_CONFIRMATION). */
type Stored = { first?: string | null; last?: string; type?: string; co?: Co; noDocument?: boolean };
type Mail = { From: string; To: string; Subject: string; TextBody: string; HtmlBody: string; Cc?: unknown; Bcc?: unknown };

const LOGIN = copies.LOGIN_URL;
const EMAIL = { A: 'naledi.dlamini@people-a.example', B: 'bongani.ndlovu@people-b.example' };
/** The names NH-403's stand-in rows hold. */
const OWN = { A: { first: 'Naledi', last: 'Dlamini' }, B: { first: 'Bongani', last: 'Ndlovu' } };

/** Every email the event makes with these values in the employees and documents tables. */
function mailsOf(kind: Kind, o: Stored = {}): Mail[] {
  const co = o.co ?? 'A';
  const c = caseOf(kind);
  const event = c.event(co);
  const id = event.detail.employee_id as string;
  const tables: Tables = c.tables();
  const person = tables['employees']!.find((r) => r['employee_id']?.['S'] === id)!;
  if (o.first === null) delete person['first_name'];
  else if (o.first !== undefined) person['first_name'] = { S: o.first };
  if (o.last !== undefined) person['last_name'] = { S: o.last };
  if (o.type !== undefined) {
    for (const d of tables['documents']!) if (d['employee_id']?.['S'] === id) d['document_type'] = { S: o.type };
    if (kind === 'documentToCheck') event.detail.document_type = o.type; // this event carries the type itself
  }
  if (o.noDocument) delete event.detail.document_id;
  const r = run(c.fn, event, { env: c.env, tables });
  expect(r.errors.filter(Boolean), `${kind} with ${JSON.stringify(o)} runs: ${say(r)}`).toEqual([]);
  return r.mails as Mail[];
}
/** The one email. */
function mailOf(kind: Kind, o: Stored = {}): Mail {
  const mails = mailsOf(kind, o);
  expect(mails.length, `${kind} with ${JSON.stringify(o)}: one email`).toBe(1);
  return mails[0]!;
}

const plain = new Map<Kind, string>();
/** The HTML of the same email for Naledi Dlamini. */
const plainHtml = (kind: Kind): string => {
  if (!plain.has(kind)) plain.set(kind, mailOf(kind).HtmlBody);
  return plain.get(kind)!;
};

/** Reads what the HTML holds where the ordinary email holds `ordinary`; everything around it must be the ordinary email's. */
function rawIn(html: string, base: string, ordinary: string, what: string): string {
  const parts = base.split(ordinary);
  expect(parts.length, `${what}: the ordinary email says "${ordinary}" once`).toBe(2);
  const [before, after] = parts as [string, string];
  expect.soft(html.startsWith(before) && html.endsWith(after), `${what}: the HTML around the value is the ordinary email's. Got: ${html}`).toBe(true);
  return html.slice(before.length, html.length - after.length);
}
const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
/** `raw` holds none of the characters HTML reads as its own, and is `value` once it is read (one time). Any correct spelling of an entity is fine. */
function expectEscapedOnce(raw: string, value: string, what: string): void {
  expect.soft(raw, `${what}: no raw < > or quote in the HTML`).not.toMatch(/[<>"']/);
  expect.soft(raw, `${what}: every & in the HTML starts an escaped character`).not.toMatch(/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);)/i);
  const read = raw.replace(/&(?:(amp|lt|gt|quot|apos)|#(\d+)|#x([0-9a-f]+));/gi, (_, n?: string, d?: string, h?: string) =>
    n ? ENTITY[n.toLowerCase()]! : String.fromCodePoint(d ? Number(d) : parseInt(h!, 16)));
  expect.soft(read, `${what}: a reader sees the characters as they are stored`).toBe(value);
}
const tags = (html: string): string[] => html.match(/<[^>]*>/g) ?? [];

/** Odd values, as somebody could type them in a name. */
const ODD: [what: string, value: string][] = [
  ['a link', '<a href="https://bad.example">Sign in again</a>'],
  ['a picture tag', '<img src=x>'],
  ['bold tags', '<b>Naledi</b>'],
  ['a tag that is not closed', 'Naledi <a href=https://bad.example'],
  ['two & signs', 'Tom & Ann & Jo'],
  ['single quotes', "D'Arcy O'Neil"],
  ['double quotes', 'Naledi "Nal" M'],
  ['text already escaped', 'A &amp; B'],
  ['a tag already escaped', '&lt;b&gt;Naledi&lt;/b&gt;'],
];
/** Stored document types, and how `formatDocType` writes them today (typed out here, not worked out). */
const TYPES: [stored: string, label: string][] = [
  ['<b>x</b>_&_y', '<B>X</B> & Y'],
  ['a<img_src=x>', 'A<Img Src=X>'],
  ['<a href="https://bad.example">sign_in</a>', '<A Href="Https://Bad.Example">Sign In</A>'],
  ["director's_\"id\"", 'Director\'S "Id"'],
  ['A_&amp;_B', 'A &Amp; B'],
];

// ---------------------------------------------------------------- today's words

const approvedSubject = (label: string) => `✓ Your ${label} has been approved`;
const approvedText = (name: string, label: string, company = NAME.A) => [
  `Hi ${name},`, '', `Great news — your ${label} has been reviewed and approved.`, '',
  'If you have any remaining documents to upload, please log in to continue your onboarding.', '', `Login: ${LOGIN}`, '', `${company} HR`,
].join('\n');
const approvedShown = (name: string, label: string, company = NAME.A) =>
  `Hi ${name}, Great news — your ${label} has been reviewed and approved ✓. If you have any remaining documents to upload, please log in to continue your onboarding. Log in to HR Portal ${company} HR`;
const completeSubject = '🎉 Onboarding complete — welcome to the team!';
const completeText = (name: string, company = NAME.A) => [
  `Hi ${name},`, '', 'Congratulations — your onboarding is complete! All your documents have been verified and you are good to go.', '',
  `You can log in to the HR portal at any time here: ${LOGIN}`, '', 'Welcome aboard,', `${company} HR`,
].join('\n');
const completeShown = (name: string, company = NAME.A) =>
  `Hi ${name}, 🎉 Congratulations — your onboarding is complete! All your documents have been verified and you are good to go. Log in to HR Portal Welcome aboard, ${company} HR`;
const BANK = 'BANK CONFIRMATION';

/** The HTML of `mail` shows `value` where the ordinary email shows `ordinary`, as plain characters, with no tag of its own. */
function expectShownPlain(kind: Kind, mail: Mail, ordinary: string, value: string, what: string): void {
  const base = plainHtml(kind);
  expect.soft(tags(mail.HtmlBody), `${what}: the email has only the ordinary email's tags and links`).toEqual(tags(base));
  expectEscapedOnce(rawIn(mail.HtmlBody, base, ordinary, what), value, what);
}

// ---------------------------------------------------------------- the criteria

test('AC-1 Document approved: an odd first name is shown as it is stored, never as a link, a picture or bold', () => {
  for (const [what, first] of ODD) {
    const mail = mailOf('documentApproved', { first });
    expectShownPlain('documentApproved', mail, 'Naledi', first, what);
    expect.soft(shown(mail.HtmlBody), `${what}: the email as a reader sees it`).toBe(approvedShown(first, BANK));
  }
});

test('AC-2 Document approved, no first name: an odd last name is shown as it is stored, and with no name at all it says "Hi Employee,"', () => {
  for (const [what, last] of ODD) {
    const mail = mailOf('documentApproved', { first: '', last });
    expectShownPlain('documentApproved', mail, 'Naledi', last, `last name, ${what}`);
    expect.soft(shown(mail.HtmlBody), `last name, ${what}: the email as a reader sees it`).toBe(approvedShown(last, BANK));
  }
  const missing = mailOf('documentApproved', { first: null, last: '<i>Dlamini</i>' });
  expectShownPlain('documentApproved', missing, 'Naledi', '<i>Dlamini</i>', 'the row has no first name');
  for (const first of ['', null]) {
    const mail = mailOf('documentApproved', { first, last: '' });
    expect.soft(shown(mail.HtmlBody), 'no name at all').toBe(approvedShown('Employee', BANK));
    expect.soft(mail.TextBody, 'no name at all, plain text').toBe(approvedText('Employee', BANK));
  }
});

test('AC-3 Document approved: an odd document type is shown as plain characters, with the capitals it has today', () => {
  for (const [type, label] of TYPES) {
    const mail = mailOf('documentApproved', { type });
    expectShownPlain('documentApproved', mail, BANK, label, `type ${type}`);
    expect.soft(shown(mail.HtmlBody), `type ${type}: the email as a reader sees it`).toBe(approvedShown('Naledi', label));
  }
});

test('AC-4 Onboarding complete: an odd first name is shown as it is stored, and with no first name it says "Hi there,"', () => {
  for (const [what, first] of ODD) {
    const mail = mailOf('onboardingComplete', { first });
    expectShownPlain('onboardingComplete', mail, 'Naledi', first, what);
    expect.soft(shown(mail.HtmlBody), `${what}: the email as a reader sees it`).toBe(completeShown(first));
  }
  for (const first of ['', null]) {
    const mail = mailOf('onboardingComplete', { first });
    expect.soft(shown(mail.HtmlBody), 'no first name').toBe(completeShown('there'));
    expect.soft(mail.TextBody, 'no first name, plain text').toBe(completeText('there'));
  }
});

test('AC-5 The subject and the plain text hold every value as it is, with nothing escaped', () => {
  for (const [what, value] of ODD) {
    const approved = mailOf('documentApproved', { first: value });
    expect.soft(approved.Subject, `approved, ${what}: subject`).toBe(approvedSubject(BANK));
    expect.soft(approved.TextBody, `approved, ${what}: plain text`).toBe(approvedText(value, BANK));
    const byLast = mailOf('documentApproved', { first: '', last: value });
    expect.soft(byLast.TextBody, `approved, last name, ${what}: plain text`).toBe(approvedText(value, BANK));
    const complete = mailOf('onboardingComplete', { first: value });
    expect.soft(complete.Subject, `complete, ${what}: subject`).toBe(completeSubject);
    expect.soft(complete.TextBody, `complete, ${what}: plain text`).toBe(completeText(value));
  }
  for (const [type, label] of TYPES) {
    const mail = mailOf('documentApproved', { type });
    expect.soft(mail.Subject, `type ${type}: subject`).toBe(approvedSubject(label));
    expect.soft(mail.TextBody, `type ${type}: plain text`).toBe(approvedText('Naledi', label));
  }
});

test("AC-6 For an ordinary name and each document type, both emails keep today's words, sender and recipient, and it is one email", () => {
  const expectSent = (mail: Mail, co: Co, what: string) => {
    expect.soft(mail.From, `${what}: sender`).toBe(`"${NAME[co]}" <${ADDRESS}>`);
    expect.soft(mail.To, `${what}: recipient`).toBe(EMAIL[co]);
    expect.soft([mail.Cc, mail.Bcc], `${what}: nobody else gets it`).toEqual([undefined, undefined]);
    expect.soft(mail.HtmlBody.match(/<a\s[^>]*>/gi), `${what}: one link, to the sign-in page`).toEqual([`<a href="${LOGIN}">`]);
  };
  for (const co of ['A', 'B'] as const) {
    const { first } = OWN[co];
    for (const [type, label] of [
      ['NATIONAL_ID', 'NATIONAL ID'], ['BANK_CONFIRMATION', BANK], ['MATRIC_CERTIFICATE', 'MATRIC CERTIFICATE'], ['TERTIARY_QUALIFICATION', 'TERTIARY QUALIFICATION'],
    ] as const) {
      const what = `approved, company ${co}, ${type}`;
      const mail = mailOf('documentApproved', { co, type });
      expect.soft(mail.Subject, `${what}: subject`).toBe(approvedSubject(label));
      expect.soft(mail.TextBody, `${what}: plain text`).toBe(approvedText(first, label, NAME[co]));
      expect.soft(shown(mail.HtmlBody), `${what}: HTML`).toBe(approvedShown(first, label, NAME[co]));
      expectSent(mail, co, what);
    }
    const mail = mailOf('onboardingComplete', { co });
    expect.soft(mail.Subject, `complete, company ${co}: subject`).toBe(completeSubject);
    expect.soft(mail.TextBody, `complete, company ${co}: plain text`).toBe(completeText(first, NAME[co]));
    expect.soft(shown(mail.HtmlBody), `complete, company ${co}: HTML`).toBe(completeShown(first, NAME[co]));
    expectSent(mail, co, `complete, company ${co}`);
  }
  const unnamed = mailOf('documentApproved', { noDocument: true });
  expect.soft(unnamed.Subject, 'the event names no document: subject').toBe(approvedSubject('document'));
  expect.soft(shown(unnamed.HtmlBody), 'the event names no document: HTML').toBe(approvedShown('Naledi', 'document'));
});

test('AC-7 "Needs a new copy" and "document to check" still show an odd name as plain characters', () => {
  for (const [what, value] of ODD) {
    const copy = mailOf('newCopy', { first: value });
    expectShownPlain('newCopy', copy, 'Naledi', value, `new copy, ${what}`);
    expect.soft(oneLine(copy.TextBody), `new copy, ${what}: plain text`).toContain(`Hi ${value}. HR asked for a new copy`);
    const check = mailOf('documentToCheck', { first: value });
    expectShownPlain('documentToCheck', check, 'Naledi Dlamini', `${value} Dlamini`, `document to check, ${what}`);
    expect.soft(check.Subject, `document to check, ${what}: subject`).toBe(`Document to check: ${value} Dlamini, Bank confirmation`);
    expect.soft(oneLine(check.TextBody), `document to check, ${what}: plain text`).toContain(`${value} Dlamini uploaded a Bank confirmation.`);
  }
  for (const [type, label] of TYPES) {
    expectShownPlain('documentToCheck', mailOf('documentToCheck', { type }), 'Bank confirmation', label, `document to check, type ${type}`);
    expect.soft(mailsOf('newCopy', { type }).length, `new copy, type ${type}: no words exist for it, so nothing is sent`).toBe(0);
  }
});
