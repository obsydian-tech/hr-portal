import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { REPO } from './support/rec-14/lambda-harness';
import {
  A, B, C, CAND_EMAIL, DRAFT, K, OFFER, TABLE, TENANTS, W, X, av, bodyOf, describe as say, draftRows, drafts, evaluate, liveLock, monitor, offerRowOf, plain, postmarkOf,
  queued, rowsOf, send, statusOf, withRows, world,
  type Caller, type Run, type Tables,
} from './support/rec-09/world';
import { ROLES_TABLE, R, withRole } from './support/rec-15/world';
import { draftEmailsOn } from './support/nh-344/switch'; // child lock rec-09.12 (NH-344)
import { K as K17, checkIns, pass, sagaOf as sagaOf17, world as world17 } from './support/rec-17/world';

/**
 * REC-09.10 (NH-317, leftover C4 of NH-243 REC-09) Draft emails to candidates carry the approved subject and reply to the Recruiter who sent
 * them. Red (recommended in the spec). Child lock rec-09.10, a NEW file: no locked file is edited. Spec: onboarding-cards/specs/NH-317.md
 * (spec check round 2 passed: onboarding-cards/specs/NH-317-spec-check-2.md). Review page: onboarding-cards/rec-09.10/REC-09.10-tests-for-review.md.
 *
 * Lambda tests: the real evaluateIntelligenceRules, manageDrafts and sendTalentFlowNotification run in a fresh Node process each call against
 * REC-14's fake AWS, over REC-09's world (companies A and B) and REC-17's world for the check-in draft. Nothing calls AWS or any AI. Each test
 * runs once, at 1280. There is no dev test: the only thing the stand-ins cannot show is whether the dev sign-in token of a Recruiter carries an
 * `email` claim (open question Q-1); the tests read it from the token the way the other Lambdas read claims.email.
 *
 * Child lock rec-09.12 (NH-344, onboarding-cards/specs/NH-344.md): a draft is sent only while the company's reminder email switch is on, so
 * every send here runs with it on; and AC-8 reverses (D-344.2): a draft with no stored subject is refused, not sent with an empty one.
 *
 * Pinned by the test writer where the spec leaves a choice:
 *  - D-T-10.1  "The stored subject" is the field `subject` on the draft row (PK CANDIDATE#<id>, SK DRAFT#<id>), as the spec's rule 2 says.
 *  - D-T-10.2  The sign-in address is the claim `email` of the caller's token (event.requestContext.authorizer.jwt.claims.email); the queued
 *              message carries it as `replyTo`; with no usable address the key `replyTo` is absent (not empty, not null).
 *  - D-T-10.3  "A line break" in a company or role is tested as \n and as \r\n (the second is one space, not two).
 *  - D-T-10.4  Cut at 200 characters is tested with letters only (no spaces near the cut), so the exact text is the same whether the cut or the
 *              trim comes first.
 *  - D-T-10.5  AC-1 to AC-9 all fail on today's develop (the spec expected AC-9 to pass; its B-subject line fails today, which is what a new
 *              test must do). AC-10(a) and (b) hold today; AC-10(c) and (d) fail today (the shared file does not exist).
 */

const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS or reads files.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};
const read = (...p: string[]) => readFileSync(join(REPO, ...p), 'utf8');
const NOT_FOUND = { error: 'Not found' };
const forged = (c: string) => ({ headers: { 'x-tenant-id': c, 'X-Tenant-Id': c, 'tenant-id': c, tenant_id: c }, query: { tenant_id: c, tenantId: c, companyId: c } });

const COMPANY_A = 'Mokoena Bakeries'; // the name of company A in every world of this suite
const COMPANY_B = 'Bontle Logistics';
const ROLE_A = 'Fleet controller'; // the title of the role of the offer candidate and the quiet candidate
const REC_MAIL = 'recruiter.a@example.test';
const REC_MAIL_2 = 'second.recruiter@example.test';
const REC_MAIL_B = 'recruiter.b@example.test';
const ATTACKER = 'attacker@evil.test';
const asUser = (c: Caller, email: string | undefined): Caller => ({ ...c, claims: { ...(c.claims ?? {}), email } });

// ---------------------------------------------------------------- worlds

type Mod = { company?: string; role?: string };
/** The company's name in the Companies table changed (A unless given). */
const withCompanyName = (t: Tables, company: string, name: string): Tables => {
  const out = structuredClone(t);
  out[TENANTS] = (out[TENANTS] ?? []).map((r) => (r['pk']?.['S'] === `TENANT#${company}` && r['sk']?.['S'] === 'PROFILE' ? av({ ...plain(r), name }) : r));
  return out;
};
const withMod = (t: Tables, roleId: string, mod: Mod): Tables => {
  let out = t;
  if (mod.company !== undefined) out = withCompanyName(out, A, mod.company);
  if (mod.role !== undefined) out = withRole(out, A, roleId, { job_title: mod.role });
  return out;
};
const sagaRoleOf = (t: Tables, id: string) => String(rowsOf(t, TABLE.state).find((r) => r['PK'] === `CANDIDATE#${id}` && r['SK'] === 'SAGA')?.['role_id']);

/** The world with a SENT offer for Amahle Zulu that expires in two days, run through the hourly job and the engine: one offer reminder draft. */
function offerDraft(mod: Mod = {}) {
  const t0 = withMod(withRows(world(), [offerRowOf(OFFER.main, K.offer), liveLock(A, K.offer, OFFER.main)]), R.fleet, mod);
  const e = evaluate(monitor(t0).tables, [K.offer]);
  const rows = draftRows(e.tables);
  return { run: e, t: draftEmailsOn(e.tables, A), rows, row: rows[0], id: String(rows[0]?.['SK'] ?? '').replace('DRAFT#', '') };
}
/** REC-17's world with the quiet candidate: one check-in draft. */
function checkInDraft(mod: Mod = {}) {
  const w = world17();
  const t0 = withMod(w, sagaRoleOf(w, K17.quiet), mod);
  const p = pass(t0, { also: [K17.quiet] });
  const rows = checkIns(p.t, K17.quiet);
  return { run: p.e, t: draftEmailsOn(p.t, A), rows, row: rows[0], id: String(rows[0]?.['SK'] ?? '').replace('DRAFT#', '') };
}
/** The draft row changed in place (a key set to undefined is removed). */
function withDraftRow(t: Tables, id: string, change: Record<string, any>): Tables {
  const out = structuredClone(t);
  out[TABLE.state] = (out[TABLE.state] ?? []).map((r) => {
    if (r['SK']?.['S'] !== `DRAFT#${id}`) return r;
    const m: Record<string, any> = { ...plain(r), ...change };
    for (const [k, v] of Object.entries(change)) if (v === undefined) delete m[k];
    return av(m);
  });
  return out;
}
const sendAs = (who: Caller, id: string, t: Tables, key = 'k-1', extra: { body?: unknown; headers?: Record<string, string>; query?: Record<string, string> } = {}) =>
  drafts(DRAFT.send, who, { id, body: extra.body, headers: { 'Idempotency-Key': key, ...(extra.headers ?? {}) }, query: extra.query }, t);
const mailOf = (r: Run): any => queued(r).filter((q: any) => q?.type === 'DRAFT_EMAIL')[0];
const mailsOf = (r: Run): any[] => queued(r).filter((q: any) => q?.type === 'DRAFT_EMAIL');
const ok = (r: Run) => expect(r.error, say(r)).toBeUndefined();

test.describe('REC-09.10 draft email subject and Reply-To', () => {
  // ---------------------------------------------------------------- AC-1

  test('AC-1 Check-in subject: a new candidate_check_in draft stores "Your application at {company}" with the company\'s own name', async ({}, testInfo) => {
    once(testInfo.project.name);
    const d = checkInDraft();
    ok(d.run!);
    expect(d.rows.length, 'exactly one check-in draft').toBe(1);
    expect.soft(d.row?.['subject'], 'the draft stores the approved words with company A\'s name').toBe(`Your application at ${COMPANY_A}`);
    const named = checkInDraft({ company: 'Sunbird Bakery', role: 'Analyst' });
    expect.soft(named.row?.['subject'], 'another name fills in the same way, and the role plays no part').toBe('Your application at Sunbird Bakery');
    expect.soft([d.row?.['kind'], d.row?.['status'], d.row?.['tenant_id']], 'the rest of the row is a normal open draft of A').toEqual(['candidate_check_in', 'DRAFT', A]);
  });

  // ---------------------------------------------------------------- AC-2

  test('AC-2 Offer reminder subject: a new offer_follow_up draft stores "Your offer for {role} at {company}" with the role\'s title and the company\'s name', async ({}, testInfo) => {
    once(testInfo.project.name);
    const d = offerDraft();
    ok(d.run);
    expect(d.rows.length, 'exactly one offer reminder draft').toBe(1);
    expect.soft(d.row?.['subject'], 'the draft stores the approved words').toBe(`Your offer for ${ROLE_A} at ${COMPANY_A}`);
    const named = offerDraft({ company: 'Sunbird Bakery', role: 'Analyst' });
    expect.soft(named.row?.['subject'], 'another role and company').toBe('Your offer for Analyst at Sunbird Bakery');
    expect.soft([d.row?.['kind'], d.row?.['status'], d.row?.['tenant_id']], 'the rest of the row is a normal open draft of A').toEqual(['offer_follow_up', 'DRAFT', A]);
    // The two kinds do not borrow each other's words.
    const c = checkInDraft();
    expect.soft([String(d.row?.['subject']).startsWith('Your offer for '), String(c.row?.['subject']).startsWith('Your application at ')], 'each kind has its own subject').toEqual([true, true]);
  });

  // ---------------------------------------------------------------- AC-3

  test('AC-3 Fill and one line: line breaks become one space, no {..} is left, an empty role or company gives exactly the spec\'s text with no word added, long names are cut at 200', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(240_000);
    const longCompany = 'x'.repeat(300);
    const longRole = 'r'.repeat(300);
    const offers: [string, Mod, string][] = [
      ['company with a line break', { company: 'Sunbird\nBakery', role: 'Analyst' }, 'Your offer for Analyst at Sunbird Bakery'],
      ['company with a Windows line break', { company: 'Sunbird\r\nBakery', role: 'Analyst' }, 'Your offer for Analyst at Sunbird Bakery'],
      ['role with a line break', { company: 'Sunbird Bakery', role: 'Senior\nAnalyst' }, 'Your offer for Senior Analyst at Sunbird Bakery'],
      ['empty role', { company: 'Sunbird Bakery', role: '' }, 'Your offer for at Sunbird Bakery'],
      ['empty company', { company: '', role: 'Analyst' }, 'Your offer for Analyst at'],
      ['both empty', { company: '', role: '' }, 'Your offer for at'],
      ['company with two spaces in a row', { company: 'Sunbird  Bakery', role: 'Analyst' }, 'Your offer for Analyst at Sunbird Bakery'],
      ['company with a space at the end', { company: 'Sunbird Bakery ', role: 'Analyst' }, 'Your offer for Analyst at Sunbird Bakery'],
      ['company longer than the limit', { company: longCompany, role: 'Analyst' }, `Your offer for Analyst at ${'x'.repeat(174)}`],
      ['role longer than the limit', { company: 'Sunbird Bakery', role: longRole }, `Your offer for ${'r'.repeat(185)}`],
    ];
    for (const [what, mod, want] of offers) {
      const d = offerDraft(mod);
      expect.soft(d.rows.length, `offer reminder, ${what}: one draft`).toBe(1);
      const s = d.row?.['subject'];
      expect.soft(s, `offer reminder, ${what}`).toBe(want);
      expect.soft(String(s ?? '').length <= 200 && !/[{}\r\n]/.test(String(s ?? '')), `offer reminder, ${what}: one line, at most 200, no braces`).toBe(true);
    }
    const checkIn: [string, Mod, string][] = [
      ['company with a line break', { company: 'Sunbird\nBakery' }, 'Your application at Sunbird Bakery'],
      ['company with a Windows line break', { company: 'Sunbird\r\nBakery' }, 'Your application at Sunbird Bakery'],
      ['empty company', { company: '' }, 'Your application at'],
      ['empty role (not used)', { company: 'Sunbird Bakery', role: '' }, 'Your application at Sunbird Bakery'],
      ['role with a line break (not used)', { company: 'Sunbird Bakery', role: 'Senior\nAnalyst' }, 'Your application at Sunbird Bakery'],
      ['company with two spaces and a space at the end', { company: 'Sunbird  Bakery ' }, 'Your application at Sunbird Bakery'],
      ['company longer than the limit', { company: longCompany }, `Your application at ${'x'.repeat(180)}`],
    ];
    for (const [what, mod, want] of checkIn) {
      const d = checkInDraft(mod);
      expect.soft(d.rows.length, `check-in, ${what}: one draft`).toBe(1);
      const s = d.row?.['subject'];
      expect.soft(s, `check-in, ${what}`).toBe(want);
      expect.soft(String(s ?? '').length <= 200 && !/[{}\r\n]/.test(String(s ?? '')), `check-in, ${what}: one line, at most 200, no braces`).toBe(true);
    }
  });

  // ---------------------------------------------------------------- AC-4

  test('AC-4 Send queues the stored subject: exactly the stored text (not empty, not built again at send), whatever the body was edited to', async ({}, testInfo) => {
    once(testInfo.project.name);
    const d = offerDraft({ company: 'Sunbird Bakery', role: 'Analyst' });
    ok(d.run);
    const edited = drafts(DRAFT.edit, W.recU, { id: d.id, body: { body: 'Hi Amahle, new words about the offer for Someone Else at Another Company.' } }, d.t);
    expect.soft(statusOf(edited), 'the Recruiter edits the body').toBe(200);
    const s = sendAs(asUser(W.recU, REC_MAIL), d.id, edited.tables);
    expect.soft([statusOf(s), bodyOf(s).status], 'send: 200 SENT').toEqual([200, 'SENT']);
    expect.soft(mailsOf(s).length, 'exactly one email is queued').toBe(1);
    expect.soft(mailOf(s)?.subject, 'its subject is the stored one, not empty, and not changed by the edited body').toBe('Your offer for Analyst at Sunbird Bakery');
    expect.soft(mailOf(s)?.body, 'and the body is the edited one').toBe('Hi Amahle, new words about the offer for Someone Else at Another Company.');
    // The text that is stored is the text that is sent: a stored subject that no company or role could make is sent word for word.
    const odd = withDraftRow(d.t, d.id, { subject: 'zz stored subject, not made from the company or the role' });
    const s2 = sendAs(asUser(W.recU, REC_MAIL), d.id, odd);
    expect.soft(mailOf(s2)?.subject, 'the subject comes from the stored field, nothing is built at send time').toBe('zz stored subject, not made from the company or the role');
    // A check-in draft sends its own stored subject.
    const c = checkInDraft();
    const s3 = sendAs(asUser(W.recU, REC_MAIL), c.id, c.t);
    expect.soft([statusOf(s3), mailOf(s3)?.subject], 'a check-in draft sends its stored subject').toEqual([200, `Your application at ${COMPANY_A}`]);
    // Nothing else of the message moves.
    expect.soft([mailOf(s)?.type, mailOf(s)?.tenant_id, mailOf(s)?.recipientEmail, mailOf(s)?.candidateId, mailOf(s)?.draftId], 'type, company, address, candidate and draft id are as before').toEqual(['DRAFT_EMAIL', A, CAND_EMAIL, K.offer, d.id]);
  });

  // ---------------------------------------------------------------- AC-5

  test('AC-5 Reply-To is the sender: the address in the Recruiter\'s own sign-in, never one from the draft row, the request body, headers or query', async ({}, testInfo) => {
    once(testInfo.project.name);
    const d = offerDraft();
    ok(d.run);
    const one = sendAs(asUser(W.recU, REC_MAIL), d.id, d.t);
    expect.soft([statusOf(one), mailOf(one)?.replyTo], 'the Recruiter\'s sign-in address is the Reply-To').toEqual([200, REC_MAIL]);
    const two = sendAs(asUser(C.recruiter, REC_MAIL_2), d.id, d.t);
    expect.soft([statusOf(two), mailOf(two)?.replyTo], 'another Recruiter of the company sending the same draft gets their own address').toEqual([200, REC_MAIL_2]);
    const plus = sendAs(asUser(W.recU, 'recruiter+hr@example.test'), d.id, d.t);
    expect.soft(mailOf(plus)?.replyTo, 'an address with a plus sign is kept as it is').toBe('recruiter+hr@example.test');
    // Nothing the draft row or the caller's request holds can set it.
    const planted = withDraftRow(d.t, d.id, { reply_to: 'row.address@example.test', replyTo: 'row.address@example.test', created_by: 'row.creator@example.test', edited_by: 'row.editor@example.test' });
    const forgedBody = { replyTo: ATTACKER, reply_to: ATTACKER, email: ATTACKER, ReplyTo: ATTACKER };
    const f = sendAs(asUser(W.recU, REC_MAIL), d.id, planted, 'k-forge', { body: forgedBody, headers: { 'Reply-To': ATTACKER, 'X-Reply-To': ATTACKER, 'X-Email': ATTACKER, 'reply-to': ATTACKER, 'x-reply-to': ATTACKER, 'x-email': ATTACKER, replyto: ATTACKER }, query: { replyTo: ATTACKER, email: ATTACKER } });
    expect.soft([statusOf(f), mailOf(f)?.replyTo], 'a forged body, header, query or row field changes nothing: still the sign-in address').toEqual([200, REC_MAIL]);
    expect.soft(JSON.stringify(queued(f)), 'no forged or stored address is anywhere in the message').not.toMatch(/evil\.test|row\.address|row\.creator|row\.editor/);
    expect.soft(mailOf(f)?.replyTo === CAND_EMAIL, 'and the Reply-To is never the candidate\'s own address').toBe(false);
    // The same for a check-in draft: both kinds carry the sender's address.
    const c = checkInDraft();
    const cs = sendAs(asUser(W.recU, REC_MAIL), c.id, c.t);
    expect.soft([statusOf(cs), mailOf(cs)?.replyTo], 'a check-in draft: the Recruiter\'s sign-in address is the Reply-To').toEqual([200, REC_MAIL]);
    const cs2 = sendAs(asUser(C.recruiter, REC_MAIL_2), c.id, c.t);
    expect.soft(mailOf(cs2)?.replyTo, 'a check-in draft sent by another Recruiter: their own address').toBe(REC_MAIL_2);
  });

  // ---------------------------------------------------------------- AC-6

  test('AC-6 No usable address: no email claim, an empty one, text that is not an address, or an address with a line break: the send still works and the message has no replyTo', async ({}, testInfo) => {
    once(testInfo.project.name);
    const d = offerDraft();
    ok(d.run);
    const bad: [string, string | undefined][] = [
      ['no email claim', undefined],
      ['an empty claim', ''],
      ['text that is not an address', 'not an address'],
      ['an address with a line break and a second header', `${REC_MAIL}\nBcc: spy@evil.test`],
      ['an address with a Windows line break', `${REC_MAIL}\r\nBcc: spy@evil.test`],
      ['two addresses', `${REC_MAIL}, spy@evil.test`],
    ];
    for (const [what, claim] of bad) {
      const r = sendAs(asUser(W.recU, claim), d.id, d.t, `k-${what.length}`);
      expect.soft([statusOf(r), bodyOf(r)?.status, mailsOf(r).length], `${what}: the send still gives 200 SENT and queues one message`).toEqual([200, 'SENT', 1]);
      expect.soft(Object.prototype.hasOwnProperty.call(mailOf(r) ?? {}, 'replyTo'), `${what}: the message has no replyTo key`).toBe(false);
      expect.soft(JSON.stringify(queued(r)), `${what}: nothing of the bad value is in the message`).not.toMatch(/spy@evil\.test|not an address/);
    }
    const c = checkInDraft();
    const cb = sendAs(asUser(W.recU, 'not an address'), c.id, c.t, 'k-checkin');
    expect.soft([statusOf(cb), mailsOf(cb).length, Object.prototype.hasOwnProperty.call(mailOf(cb) ?? {}, 'replyTo')], 'a check-in draft with a bad address: sent, one message, no replyTo').toEqual([200, 1, false]);
    // The reverse also holds: with a good address the key is there (so "left out" above is the rule, not a missing feature).
    const good = sendAs(asUser(W.recU, REC_MAIL), d.id, d.t, 'k-good');
    expect.soft(mailOf(good)?.replyTo, 'a good address is sent').toBe(REC_MAIL);
  });

  // ---------------------------------------------------------------- AC-7

  test('AC-7 Sender shape check: a good replyTo and the queued subject reach Postmark; a bad replyTo is left off and the mail still goes; To is still the dev override address', async ({}, testInfo) => {
    once(testInfo.project.name);
    const d = offerDraft();
    ok(d.run);
    const msg = (o: Record<string, unknown>) => ({ type: 'DRAFT_EMAIL', tenant_id: A, recipientEmail: CAND_EMAIL, candidateId: K.offer, body: 'Hi Amahle', subject: 'Your offer for Analyst at Sunbird Bakery', ...o });
    const good = send([msg({ replyTo: REC_MAIL })], d.t);
    ok(good);
    const g = postmarkOf(good).map((c: any) => c.message);
    expect.soft(g.length, 'one mail is sent').toBe(1);
    expect.soft([g[0]?.Subject, g[0]?.ReplyTo, g[0]?.To], 'Subject is the queued subject, ReplyTo the queued address, To the override address').toEqual(['Your offer for Analyst at Sunbird Bakery', REC_MAIL, 'zz.override@rec09.example']);
    for (const [what, value] of [['text that is not an address', 'not an address'], ['an address with a line break', `${REC_MAIL}\r\nBcc: spy@evil.test`], ['two addresses', `${REC_MAIL}, spy@evil.test`], ['an empty string', '']] as const) {
      const r = send([msg({ replyTo: value })], d.t);
      ok(r);
      const m = postmarkOf(r).map((c: any) => c.message);
      expect.soft(m.length, `${what}: the mail still goes`).toBe(1);
      expect.soft(Object.prototype.hasOwnProperty.call(m[0] ?? {}, 'ReplyTo'), `${what}: no ReplyTo`).toBe(false);
      expect.soft([m[0]?.Subject, m[0]?.To], `${what}: subject and To are as before`).toEqual(['Your offer for Analyst at Sunbird Bakery', 'zz.override@rec09.example']);
      expect.soft(JSON.stringify(m), `${what}: nothing of it is in the mail`).not.toMatch(/spy@evil\.test|not an address|Bcc/);
    }
    const none = send([msg({})], d.t);
    expect.soft(Object.prototype.hasOwnProperty.call(postmarkOf(none).map((c: any) => c.message)[0] ?? {}, 'ReplyTo'), 'no replyTo queued: no ReplyTo').toBe(false);
    // Reply-To is only for drafts: a reminder to an interviewer that carries one is sent without it.
    const reminder = send([{ type: 'INTERVIEWER_REMINDER', tenant_id: A, recipientEmail: 'iv@rec09.example', subject: 'Your feedback is due', body: 'x', replyTo: REC_MAIL }], d.t);
    expect.soft(Object.prototype.hasOwnProperty.call(postmarkOf(reminder).map((c: any) => c.message)[0] ?? {}, 'ReplyTo'), 'an interviewer reminder never gets a ReplyTo').toBe(false);
  });

  // ---------------------------------------------------------------- AC-8

  test('AC-8 Old draft (reversed by NH-344, D-344.2): a draft made before this card (no stored subject) is refused with 409 NO_SUBJECT, nothing is queued and it stays open; with its subject it still sends', async ({}, testInfo) => {
    once(testInfo.project.name);
    const d = offerDraft();
    ok(d.run);
    const old = withDraftRow(d.t, d.id, { subject: undefined });
    expect.soft(draftRows(old)[0]?.['subject'], 'the old draft has no subject field').toBeUndefined();
    const s = sendAs(asUser(W.recU, REC_MAIL), d.id, old);
    expect.soft([statusOf(s), bodyOf(s)], 'send: 409 NO_SUBJECT').toEqual([409, { error: 'Conflict', code: 'NO_SUBJECT' }]);
    expect.soft(queued(s), 'nothing is queued').toEqual([]);
    expect.soft(JSON.stringify(s.tables) === JSON.stringify(old), 'and nothing changed: the draft is still open').toBe(true);
    const whole = sendAs(asUser(W.recU, REC_MAIL), d.id, d.t);
    expect.soft([statusOf(whole), mailsOf(whole).length], 'the same draft with its subject: 200, one message').toEqual([200, 1]);
  });

  // ---------------------------------------------------------------- AC-9

  test('AC-9 Company walk: company B\'s Recruiter cannot send, list or edit A\'s draft; A\'s address never reaches B\'s mail; B\'s own draft carries B\'s company name', async ({}, testInfo) => {
    once(testInfo.project.name);
    const t0 = withRows(world(), [
      offerRowOf(OFFER.main, K.offer), liveLock(A, K.offer, OFFER.main),
      offerRowOf(OFFER.b, K.offerB, { company: B, drafter: X.apB }), liveLock(B, K.offerB, OFFER.b),
    ]);
    const e = evaluate(monitor(t0).tables, [K.offer, K.offerB]);
    ok(e);
    const rows = draftRows(e.tables);
    const aRow = rows.find((r) => r['tenant_id'] === A)!;
    const bRow = rows.find((r) => r['tenant_id'] === B)!;
    expect(!!aRow && !!bRow, 'one draft each for A and B').toBe(true);
    const aId = String(aRow['SK']).replace('DRAFT#', '');
    const bId = String(bRow['SK']).replace('DRAFT#', '');
    const bRoleTitle = String(rowsOf(e.tables, ROLES_TABLE).find((r) => r['role_id'] === R.b && r['tenant_id'] === B)?.['job_title']);
    expect.soft(aRow['subject'], 'A\'s draft: A\'s company name').toBe(`Your offer for ${ROLE_A} at ${COMPANY_A}`);
    expect.soft(bRow['subject'], 'B\'s draft: B\'s role and company name, nothing of A\'s').toBe(`Your offer for ${bRoleTitle} at ${COMPANY_B}`);
    expect.soft(JSON.stringify(bRow), 'nothing of A\'s company name is in B\'s draft').not.toContain(COMPANY_A);

    const t = draftEmailsOn(e.tables, A, B); // rec-09.12: reminder emails on for both
    const recB = asUser(C.recruiterB, REC_MAIL_B);
    const recA = asUser(W.recU, REC_MAIL);
    for (const [what, extra] of [['plainly', {}], ['naming A in headers and query', forged(A)]] as const) {
      const sBA = sendAs(recB, aId, t, `b-${what.length}`, extra as any);
      expect.soft([statusOf(sBA), bodyOf(sBA), mailsOf(sBA).length, JSON.stringify(sBA.tables) === JSON.stringify(t)], `B's Recruiter sending A's draft ${what}: 404, nothing queued, nothing changed`).toEqual([404, NOT_FOUND, 0, true]);
      const eBA = drafts(DRAFT.edit, recB, { id: aId, body: { body: 'Hi' }, headers: { 'Idempotency-Key': `e-${what.length}`, ...((extra as any).headers ?? {}) }, query: (extra as any).query }, t);
      expect.soft([statusOf(eBA), bodyOf(eBA), JSON.stringify(eBA.tables) === JSON.stringify(t)], `B's Recruiter editing A's draft ${what}: 404, nothing changed`).toEqual([404, NOT_FOUND, true]);
    }
    const listB = drafts(DRAFT.list, recB, {}, t);
    expect.soft(bodyOf(listB).drafts.map((x: any) => x.id), 'B\'s Recruiter lists only B\'s draft').toEqual([bId]);
    const sAB = sendAs(recA, bId, t, 'a-b');
    expect.soft([statusOf(sAB), bodyOf(sAB), mailsOf(sAB).length], 'A\'s Recruiter sending B\'s draft: 404, nothing queued').toEqual([404, NOT_FOUND, 0]);
    const own = sendAs(recB, bId, t, 'b-own');
    expect.soft([statusOf(own), mailOf(own)?.tenant_id, mailOf(own)?.subject, mailOf(own)?.replyTo], 'B\'s own draft: B\'s subject, and B\'s Recruiter\'s address').toEqual([200, B, `Your offer for ${bRoleTitle} at ${COMPANY_B}`, REC_MAIL_B]);
    expect.soft(JSON.stringify(queued(own)), 'A\'s Recruiter\'s address and A\'s company name are not in B\'s message').not.toMatch(new RegExp(`${REC_MAIL.replace(/\./g, '\\.')}|${COMPANY_A}`));
    const ownA = sendAs(recA, aId, t, 'a-own');
    expect.soft([statusOf(ownA), mailOf(ownA)?.tenant_id, mailOf(ownA)?.replyTo], 'A\'s own draft still goes with A\'s Recruiter\'s address').toEqual([200, A, REC_MAIL]);
    expect.soft(JSON.stringify(queued(ownA)), 'B\'s Recruiter\'s address is not in A\'s message').not.toContain(REC_MAIL_B);
  });

  // ---------------------------------------------------------------- AC-10

  test('AC-10 Nothing else moves (text checks): the two default templates hold no subject, the drafts Lambda gets no sign-in-directory grant, no model client or system address, and the shared file holds exactly the two approved subjects', async ({}, testInfo) => {
    once(testInfo.project.name);
    // (a) the defaults of the company's email settings hold no subject for the two kinds (rec-12 pins the words themselves).
    const settings = read('lambda', 'shared', 'recruitment-settings.mjs');
    for (const kind of ['candidate_check_in', 'offer_follow_up']) {
      const line = settings.split('\n').find((l) => new RegExp(`^\\s*${kind}\\s*:`).test(l)) ?? '';
      expect.soft(line, `recruitment-settings.mjs has a TEMPLATE_TEXTS line for ${kind}`).not.toBe('');
      expect.soft(line, `${kind} has no subject in the settings defaults`).not.toMatch(/subject/i);
    }
    // (b) the drafts Lambda gets no Cognito action (no lookup, so no IAM change). The grants file of NH-316 is not read.
    const tf = read('talent-flow-infra', 'talent-flow-manage-drafts.tf');
    expect.soft(tf.match(/cognito-idp:[A-Za-z*]*/g) ?? [], 'talent-flow-manage-drafts.tf grants no cognito-idp action').toEqual([]);
    // (c) no model client and no system address or DEFAULT company in the three files.
    const MODEL = /bedrock|anthropic|openai|invokemodel|converse(stream)?command|textract|comprehend|sagemaker|rekognition|nalekoai|talentflowaichat/i;
    const files = ['lambda/manageDrafts/index.mjs', 'lambda/shared/draft-subjects.mjs', 'lambda/sendTalentFlowNotification/index.js'];
    for (const f of files) {
      expect.soft(existsSync(join(REPO, f)), `${f} exists`).toBe(true);
      const src = existsSync(join(REPO, f)) ? read(...f.split('/')) : '';
      expect.soft(src.match(MODEL) ?? [], `${f} names no model client`).toEqual([]);
      expect.soft(src, `${f} has no system@talentflow.internal`).not.toMatch(/system@talentflow\.internal/);
      expect.soft(src, `${f} has no DEFAULT company`).not.toMatch(/['"`]DEFAULT['"`]/);
    }
    // (d) the shared file holds the two approved texts, word for word, and no other sentence in a string.
    const shared = existsSync(join(REPO, 'lambda', 'shared', 'draft-subjects.mjs')) ? read('lambda', 'shared', 'draft-subjects.mjs') : '';
    const APPROVED = ['Your application at {company}', 'Your offer for {role} at {company}'];
    const code = shared.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').map((l) => l.replace(/(^|\s)\/\/.*$/, '$1')).join('\n');
    const literals = [...code.matchAll(/'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)].map((m) => m[1] ?? m[2] ?? m[3] ?? '');
    for (const a of APPROVED) expect.soft(literals, `draft-subjects.mjs holds "${a}"`).toContain(a);
    expect.soft(literals.filter((s) => /[A-Za-z]{2,}\s+[A-Za-z]{2,}/.test(s) && !APPROVED.includes(s)), 'and no other sentence (two words or more) in a string').toEqual([]);
  });
});
