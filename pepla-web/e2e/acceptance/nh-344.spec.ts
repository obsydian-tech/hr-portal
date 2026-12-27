import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { ON_DEV, expect as serverExpect, test as server } from './support/fixtures';
import { REPO, SETTINGS_HELPER, runModule } from './support/rec-14/lambda-harness';
import { answerSchema, checker, readDoc } from './support/rec-14/schema';
import { lambdaNamed, policyLines, settingsOf } from './support/rec-02/iam';
import { companyIdIn, enter, watchErrors } from './support/rec-ui/harness';
import { D as F, P, W as WORDS, draftCards, expect, main, norm, seedDrafts, test, type FlagRefusal, type FlagsFake } from './support/rec-ui-05/flags-fake';
import { reachProblems } from './support/nh-344/reach';
import { WAITING_PAGE, draftSendFiles } from './support/nh-344/send-files';
import {
  A, B, C, D, DRAFT, K, NO_USABLE_SUBJECT, OFFER_SUBJECT, OPEN_A, PRIVATE, REC_MAIL, REC_MAIL_B, SETTINGS_FAIL, STORE_ERROR, STORE_MESSAGE, TABLE, WITH_SUBJECT,
  bodyOf, draftEmailsOn, drafts, effects, engineDraft, itemOf, listAs, listed, logsOf, mails, recA, recB, rowOf, say, sendAs, statusOf, switchReads, twoSends, warm,
  withDraftEmails, withNewVersion, withSetting, withoutPanelConfig, world, type Run, type Tables,
} from './support/nh-344/world';

/**
 * NH-344 Approve and send on a reminder draft (red). Lock acceptance-lock/nh-344. Spec: onboarding-cards/specs/NH-344.md (AC-1 to AC-14; spec
 * check passed). Notes for the builder: cards/nh-344.md. Child locks in the same commit: see that file.
 *
 * NO EMAIL REACHES ANYONE. The server tests run the real manageDrafts in a fresh Node process against a fake AWS (the queue only records what
 * it is given); the screen tests run the app against a fake API. The one pepla-dev test (AC-14) sends to a draft whose company has the switch
 * off, and stops first if that draft's address is not a seeded one. Nothing calls Bedrock or any paid AI.
 *
 * Pinned by the test writer where the spec leaves a choice:
 *  - D-T-344.1  "Unchanged, nothing queued, no key stored" is read as: every table is the same before and after, and the run makes no write and
 *               queues nothing at all (so a claim that is taken and given back fails too).
 *  - D-T-344.2  "The other buttons do nothing meanwhile" (rule 5) is every button of every draft card on the page, as the proposals on the same
 *               page already do. How a button does nothing (disabled, or ignored) is free.
 *  - D-T-344.3  Approve shows only when `can_send` is exactly true; false, "true" and 1 are not.
 *  - D-T-344.4  "Nothing about the candidate, address, subject or company" (rule 5): the send has no query and no body, or an empty object.
 *  - D-T-344.5  AC-11's key: the same one for every press on that card while the page is open, whatever was pressed on another card between.
 *  - D-T-344.6  "Read fresh each time": two requests in one warm process, the setting changed between them.
 */

const read = (...p: string[]) => readFileSync(join(REPO, ...p), 'utf8');
const ids = JSON.parse(read('pepla-web', 'e2e', 'acceptance', 'support', 'rec-ui-05', 'dev-ids.json')) as Record<string, string>;
const OFF = { error: 'Conflict', code: 'CANDIDATE_EMAILS_OFF' };
const NO_SUBJECT = { error: 'Conflict', code: 'NO_SUBJECT' };
const NOT_OPEN = { error: 'Conflict', code: 'NOT_OPEN' };
const NOT_FOUND = { error: 'Not found' };
const has = (o: unknown, k: string) => Object.prototype.hasOwnProperty.call(o ?? {}, k);

// ================================================================ the server

server.describe('NH-344 server', () => {
  const check = serverExpect;
  server.beforeEach(({}, testInfo) => {
    server.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS or reads files.');
    server.skip(testInfo.project.name !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
    server.setTimeout(180_000);
  });
  /** The send was refused with exactly this answer, and left nothing behind (D-T-344.1). */
  const refused = (r: Run, t: Tables, status: number, body: unknown, what: string) => {
    check.soft([statusOf(r), bodyOf(r)], `${what}: the answer`).toEqual([status, body]);
    check.soft(effects(r), `${what}: nothing written, nothing queued`).toEqual([]);
    check.soft(JSON.stringify(r.tables) === JSON.stringify(t), `${what}: every table is as it was (the draft, and no key stored)`).toBe(true);
  };
  const sentOnce = (r: Run, id: string, what: string) => {
    check.soft([statusOf(r), bodyOf(r)?.status, mails(r).map((m) => m.draftId)], `${what}: 200 SENT, one email`).toEqual([200, 'SENT', [id]]);
    check.soft(rowOf(r.tables, id)['status'], `${what}: the draft is marked sent`).toBe('SENT');
  };

  server('AC-1 Off means refused: whatever the setting holds but exactly ON, a send answers 409 CANDIDATE_EMAILS_OFF, changes nothing, queues nothing and stores no key; once it is ON the same key sends', async () => {
    const t0 = world();
    const cases: Array<[string, Tables]> = [
      ['the setting is missing', t0],
      ...(['OFF', 'on', 'On', 'ON ', 'true', '', true, 1, null, ['ON'], { value: 'ON' }] as unknown[]).map((v): [string, Tables] => [`the setting is ${JSON.stringify(v)}`, withDraftEmails(t0, A, v)]),
      ['the company has no PANEL_CONFIG', withoutPanelConfig(t0, A)],
      ['only candidate_interview_emails is ON', withSetting(t0, A, 'PANEL_CONFIG', (d) => ({ ...d, interview_emails: 'ON', candidate_interview_emails: 'ON' }))],
      ['another setting of the company holds the name', withSetting(t0, A, 'STAGE_CONFIG', (d) => ({ ...d, candidate_draft_emails: 'ON' }))],
      ['an older version had it ON', withNewVersion(draftEmailsOn(t0, A), A, 'PANEL_CONFIG', (d) => ({ ...d, candidate_draft_emails: 'OFF' })).t],
    ];
    for (const [what, t] of cases) {
      const r = sendAs(recA, D.offer, t, 'k-off');
      refused(r, t, 409, OFF, what);
      sentOnce(sendAs(recA, D.offer, draftEmailsOn(what.includes('no PANEL_CONFIG') ? t0 : r.tables, A), 'k-off'), D.offer, `${what}, then switched ON, the same key`);
    }
    // The key is optional on this route: without one the switch counts just the same.
    refused(drafts(DRAFT.send, recA, { id: D.offer }, t0), t0, 409, OFF, 'the setting is missing and the send has no Idempotency-Key');
    // Nothing in this card can put it on: Settings still refuse the name, and the dev seed does not write it.
    const base = { panelSize: { JUNIOR: 2, MID: 3, SENIOR: 4 }, guestAllowed: true, hrMayEnterForMember: true };
    const saves = runModule([{}, { candidate_draft_emails: 'ON' }, { candidate_draft_emails: 'OFF' }].map((x) => ({ fn: 'validate', args: ['PANEL_CONFIG', { ...base, ...x }] })), { module: SETTINGS_HELPER });
    check.soft([0, 1, 2].map((i) => saves.results[i]?.value), 'Settings take the setting without the name, and refuse it as ON and as OFF').toEqual([true, false, false]);
    check.soft(read('scripts', 'ci', 'seed-dev.py'), 'the dev seed does not name the switch').not.toContain('candidate_draft_emails');
    // Off comes before the subject.
    for (const [what, id] of NO_USABLE_SUBJECT) refused(sendAs(recA, id, t0, 'k-off-2'), t0, 409, OFF, `off, and the subject is ${what}`);
  });

  server('AC-1 The setting is read fresh for every request: in one warm process, off then ON sends, and ON then off refuses and lists no can_send', async () => {
    const t = world();
    const up = warm(t, [{ on: false, id: D.offer, key: 'k-warm' }, { on: true, id: D.offer, key: 'k-warm' }]);
    check(up.run.error, say(up.run)).toBeUndefined();
    check.soft(up.answers.map((a) => [a.status, a.body?.code ?? a.body?.status]), 'off, then ON').toEqual([[409, 'CANDIDATE_EMAILS_OFF'], [200, 'SENT']]);
    const down = warm(t, [{ on: true }, { on: true, id: D.offer, key: 'k-1' }, { on: false, id: D.checkIn, key: 'k-2' }, { on: false }]);
    check.soft(down.answers.map((a) => a.status), 'ON: the list and a send; off: a send and the list').toEqual([200, 200, 409, 200]);
    check.soft(down.answers[2]?.body, 'switched off, the next send is refused').toEqual(OFF);
    check.soft(mails(down.run).map((m) => m.draftId), 'one email in all').toEqual([D.offer]);
    const can = (n: number) => ((down.answers[n]?.body?.drafts ?? []) as any[]).filter((d) => has(d, 'can_send')).map((d) => d.id);
    check.soft([can(0), can(3)], 'and the list follows').toEqual([WITH_SUBJECT, []]);
  });

  server('AC-2 On sends once: one message with the stored subject, the stored body, the candidate\'s address and the Recruiter\'s Reply-To; the same key again gives the same answer and nothing more; a new key is 409 NOT_OPEN', async () => {
    const t = draftEmailsOn(world(), A);
    const row = rowOf(t, D.offer);
    const s = sendAs(recA, D.offer, t, 'k-1');
    sentOnce(s, D.offer, 'the send');
    const m = mails(s)[0] ?? {};
    check.soft([m.subject, m.body, m.recipientEmail, m.replyTo, m.tenant_id, m.candidateId], 'the message: subject, body, address, Reply-To, company, candidate').toEqual([OFFER_SUBJECT, row['body'], row['to_email'], REC_MAIL, A, K.offer]);
    check.soft(bodyOf(s), 'the answer is the draft as today, now SENT').toEqual({ id: D.offer, candidateId: K.offer, candidateName: 'Amahle Zulu', toEmail: row['to_email'], kind: 'offer_follow_up', body: row['body'], status: 'SENT', createdAt: row['created_at'] });
    check.soft([rowOf(s.tables, D.offer)['subject'], rowOf(s.tables, D.offer)['body']], 'the stored words did not change').toEqual([OFFER_SUBJECT, row['body']]);
    for (const [what, w] of [['', s.tables], [', the switch now off', withDraftEmails(s.tables, A, 'OFF')]] as const) {
      const again = sendAs(recA, D.offer, w, 'k-1');
      check.soft([statusOf(again), bodyOf(again), effects(again)], `the same key again${what}: the same answer, nothing more`).toEqual([200, bodyOf(s), []]);
      refused(sendAs(recA, D.offer, w, 'k-2'), w, 409, NOT_OPEN, `a new key${what}`);
    }
    refused(sendAs(recA, D.dismissed, t, 'k-3'), t, 409, NOT_OPEN, 'a dismissed draft');
    refused(sendAs(recA, 'drf_nothere', t, 'k-4'), t, 404, NOT_FOUND, 'a draft that does not exist');
    // A reminder the rules engine itself made, not one written by this test.
    const real = engineDraft();
    check(real.id, 'the engine made an offer reminder').not.toBe('');
    refused(sendAs(recA, real.id, real.t, 'k-5'), real.t, 409, OFF, 'the engine\'s own draft, the switch off');
    sentOnce(sendAs(recA, real.id, draftEmailsOn(real.t, A), 'k-5'), real.id, 'the engine\'s own draft, the switch on');
  });

  server('AC-2 Two sends of one draft at the same moment: one email, one 200 and one 409 NOT_OPEN', async () => {
    const t = draftEmailsOn(world(), A);
    for (const [when, wins] of [['before', 'second'], ['after', 'first']] as const) {
      const { first, second } = twoSends(t, D.offer, when);
      check(second, `${when}: the second request ran in the middle of the first`).toBeTruthy();
      check(first.error ?? second.error, `${when}: neither threw`).toBeUndefined();
      const answers = { first: [statusOf(first), bodyOf(first)?.code ?? bodyOf(first)?.status], second: [second.response?.statusCode, JSON.parse(second.response?.body ?? '{}').code ?? JSON.parse(second.response?.body ?? '{}').status] };
      check.soft(answers, `${when}: one wins`).toEqual(wins === 'first' ? { first: [200, 'SENT'], second: [409, 'NOT_OPEN'] } : { first: [409, 'NOT_OPEN'], second: [200, 'SENT'] });
      check.soft(mails(first).map((m) => m.draftId), `${when}: one email`).toEqual([D.offer]);
    }
  });

  server('AC-3 No subject: missing, empty or only spaces is refused with 409 NO_SUBJECT and nothing changes; Edit and Decline still work on it', async () => {
    const t = draftEmailsOn(world(), A);
    for (const [what, id] of NO_USABLE_SUBJECT) {
      refused(sendAs(recA, id, t, 'k-ns'), t, 409, NO_SUBJECT, `subject ${what}`);
      refused(drafts(DRAFT.send, recA, { id }, t), t, 409, NO_SUBJECT, `subject ${what}, no Idempotency-Key`);
      const edited = drafts(DRAFT.edit, recA, { id, body: { body: 'New words.' } }, t);
      check.soft([statusOf(edited), bodyOf(edited)?.body, rowOf(edited.tables, id)['body']], `subject ${what}: Edit works`).toEqual([200, 'New words.', 'New words.']);
      refused(sendAs(recA, id, edited.tables, 'k-ns'), edited.tables, 409, NO_SUBJECT, `subject ${what}, after an edit`);
      const gone = drafts(DRAFT.dismiss, recA, { id }, t);
      check.soft([statusOf(gone), bodyOf(gone)?.status, mails(gone)], `subject ${what}: Decline works, no email`).toEqual([200, 'DISMISSED', []]);
      refused(sendAs(recA, id, gone.tables, 'k-ns'), gone.tables, 409, NOT_OPEN, `subject ${what}, after a decline`);
    }
  });

  server('AC-4 The switch cannot be read: a send answers 500 and changes nothing (the same key works later); the list answers 200 with every draft and no can_send; one log line each, with the error\'s name and nothing about anyone', async () => {
    const t = draftEmailsOn(world(), A);
    const quietLog = (r: Run, what: string) => {
      const logs = logsOf(r);
      check.soft(logs.filter((l) => l.includes(STORE_ERROR)).length, `${what}: one log line names the error (got ${JSON.stringify(logs)})`).toBe(1);
      check.soft(logs.filter((l) => [...PRIVATE, STORE_MESSAGE].some((x) => l.includes(x))), `${what}: no line holds a name, address, words, id or the error's message`).toEqual([]);
      check.soft(JSON.stringify(bodyOf(r) ?? ''), `${what}: the answer does not show the error`).not.toMatch(new RegExp(`${STORE_MESSAGE}|${STORE_ERROR}`));
    };
    const s = sendAs(recA, D.offer, t, 'k-500', {}, SETTINGS_FAIL);
    check.soft(s.error, 'the send answers, it does not throw').toBeUndefined();
    check.soft([statusOf(s), has(bodyOf(s), 'code')], 'send: 500, not one of the refusals').toEqual([500, false]);
    check.soft([effects(s), JSON.stringify(s.tables) === JSON.stringify(t)], 'nothing written or queued, nothing changed').toEqual([[], true]);
    quietLog(s, 'send');
    const noKey = drafts(DRAFT.send, recA, { id: D.offer }, t, SETTINGS_FAIL);
    check.soft([statusOf(noKey), effects(noKey), JSON.stringify(noKey.tables) === JSON.stringify(t)], 'no Idempotency-Key: 500 too, nothing written, queued or changed').toEqual([500, [], true]);
    sentOnce(sendAs(recA, D.offer, s.tables, 'k-500'), D.offer, 'the store answers again, the same key');
    const l = listAs(recA, t, {}, SETTINGS_FAIL);
    check.soft([statusOf(l), listed(l).map((d) => d.id), listed(l).filter((d) => has(d, 'can_send')).length], 'list: 200, every draft, no can_send').toEqual([200, OPEN_A, 0]);
    check.soft(listed(l), 'and otherwise the answer of a company with the switch off, titles too').toEqual(listed(listAs(recA, world())));
    quietLog(l, 'list');
  });

  server('AC-5 The list: off, today\'s answer to the letter; on, can_send true on the drafts with a subject and no key on the others; one switch read however many drafts; api/openapi.yaml and the app\'s types describe it', async () => {
    const t = world();
    const on = draftEmailsOn(t, A);
    const TITLE: Record<string, string> = { [D.offer]: `Offer expires`, [D.checkIn]: 'Lerato Late has gone quiet', [D.noSubject]: 'Ivy Interview has gone quiet', [D.empty]: 'Split Panel has gone quiet', [D.spaces]: 'Strong Noone has gone quiet' };
    const today = (id: string) => { const r = rowOf(t, id); return { id, candidateId: r['candidate_id'], candidateName: r['candidate_name'], toEmail: r['to_email'], kind: r['kind'], body: r['body'], status: 'DRAFT', createdAt: r['created_at'] }; };
    const plainOf = (r: Run) => listed(r).map(({ title: _t, ...d }) => d);
    for (const [what, w] of [['missing', t], ['OFF', withDraftEmails(t, A, 'OFF')], ['on (small letters)', withDraftEmails(t, A, 'on')], ['no PANEL_CONFIG', withoutPanelConfig(t, A)]] as const) {
      const r = listAs(recA, w);
      check.soft([statusOf(r), plainOf(r)], `the switch is ${what}: today's answer, no new key`).toEqual([200, OPEN_A.map(today)]);
      check.soft(effects(r), `${what}: a list writes nothing`).toEqual([]);
    }
    const l = listAs(recA, on);
    check.soft([statusOf(l), plainOf(l)], 'on: can_send on the drafts with a subject only, nothing else moves').toEqual([200, OPEN_A.map((id) => (WITH_SUBJECT.includes(id) ? { ...today(id), can_send: true } : today(id)))]);
    for (const [id, title] of Object.entries(TITLE)) if (id !== D.offer) check.soft(itemOf(l, id)?.title, `the title of ${id} stays`).toBe(title);
    check.soft(switchReads(l).length, `one switch read for ${OPEN_A.length} drafts`).toBe(1);
    check.soft(effects(l), 'on: a list writes nothing').toEqual([]);
    // The contract.
    const doc = readDoc();
    const c = checker(doc);
    const ok = answerSchema(doc, DRAFT.list, 200);
    const item = ok?.properties?.drafts?.items;
    const itemSchema = item?.$ref ? doc.components?.schemas?.[String(item.$ref).split('/').pop()!] : item;
    check.soft(itemSchema?.properties?.can_send?.type, 'openapi.yaml: can_send is a boolean on a listed draft').toBe('boolean');
    check.soft((itemSchema?.required ?? []).includes('can_send'), 'and is not always there').toBe(false);
    check.soft([c.check(ok, bodyOf(l)), c.check(ok, bodyOf(listAs(recA, t)))], 'the real answers, on and off, fit the file').toEqual([[], []]);
    const conflict = answerSchema(doc, DRAFT.send, 409);
    const said = JSON.stringify(doc.paths?.['/v1/drafts/{id}/send']?.post?.responses?.['409'] ?? {});
    for (const [code, r] of [['CANDIDATE_EMAILS_OFF', sendAs(recA, D.offer, t, 'k')], ['NO_SUBJECT', sendAs(recA, D.empty, on, 'k')], ['NOT_OPEN', sendAs(recA, D.dismissed, on, 'k')]] as const) {
      check.soft([bodyOf(r)?.code, c.check(conflict, bodyOf(r))], `the real 409 ${code} fits the file`).toEqual([code, []]);
      check.soft(said, `openapi.yaml: the send's 409 names ${code}`).toContain(code);
    }
    check.soft(conflict?.properties?.code, 'openapi.yaml: the send\'s 409 has a code').toBeTruthy();
    check.soft(/\bcan_send\?: boolean/.test(read('pepla-web', 'src', 'app', 'core', 'api', 'openapi.d.ts')), 'the app\'s generated types have it (npm run api:types; nh-261-b AC-5 compares the whole file)').toBe(true);
  });

  server('AC-6 Company and role: each company\'s own switch counts; B gets 409 on its own draft and 404 on A\'s; naming another company in headers, query or body changes nothing; an Approver, an Employee and HR without Recruitment get 403', async () => {
    const t = world();
    const onA = draftEmailsOn(t, A);
    const onB = draftEmailsOn(t, B);
    const forged = (c: string) => ({ headers: { 'x-tenant-id': c, 'X-Tenant-Id': c, 'tenant-id': c, tenant_id: c, 'x-company-id': c }, query: { tenant_id: c, tenantId: c, company_id: c, companyId: c }, body: { tenant_id: c, tenantId: c, company_id: c, candidate_draft_emails: 'ON', can_send: true } });
    // A on, B off.
    refused(sendAs(recB, D.b, onA, 'k-b'), onA, 409, OFF, 'A on, B off: B\'s own draft');
    refused(sendAs(recB, D.b, onA, 'k-b', forged(A)), onA, 409, OFF, 'A on, B off: B\'s own draft, naming A');
    for (const [what, x] of [['', {}], [', naming A', forged(A)]] as const) refused(sendAs(recB, D.offer, onA, 'k-b2', x), onA, 404, NOT_FOUND, `B on A's draft${what}`);
    check.soft(listed(listAs(recB, onA)).map((d) => [d.id, has(d, 'can_send')]), 'A on, B off: B lists its own draft, no can_send').toEqual([[D.b, false]]);
    check.soft(listed(listAs(recB, onA, forged(A))).map((d) => [d.id, has(d, 'can_send')]), 'the same when B names A').toEqual([[D.b, false]]);
    const own = sendAs(recA, D.offer, onA, 'k-a', forged(B));
    sentOnce(own, D.offer, 'A on: A\'s own draft, naming B');
    check.soft([mails(own)[0]?.tenant_id, mails(own)[0]?.replyTo], 'as company A').toEqual([A, REC_MAIL]);
    // B on, A off.
    refused(sendAs(recA, D.offer, onB, 'k-a2', forged(B)), onB, 409, OFF, 'B on, A off: A\'s own draft, naming B');
    refused(sendAs(recA, D.b, onB, 'k-a3', forged(B)), onB, 404, NOT_FOUND, 'B on, A off: B\'s draft, naming B');
    const bOwn = sendAs(recB, D.b, onB, 'k-b3');
    sentOnce(bOwn, D.b, 'B on: B\'s own draft');
    check.soft([mails(bOwn)[0]?.tenant_id, mails(bOwn)[0]?.replyTo], 'as company B').toEqual([B, REC_MAIL_B]);
    check.soft(listed(listAs(recB, onB)).map((d) => [d.id, d.can_send]), 'B on: B lists its own draft with can_send').toEqual([[D.b, true]]);
    for (const [what, who] of [['an Approver', C.approver], ['an Employee', C.employee], ['HR without Recruitment', C.hrNoTick]] as const) {
      for (const [route, r] of [['send', sendAs(who, D.offer, onA, 'k-role')], ['list', listAs(who, onA)]] as const) {
        refused(r, onA, 403, { error: 'Forbidden' }, `${what}: ${route}`);
        check.soft(r.calls.filter((c: any) => c.service === 'dynamodb'), `${what}: ${route}: nothing is read`).toEqual([]);
      }
    }
  });

  server('AC-7 Rights: the role gains exactly one line, Query on the settings table\'s index of active settings; the function is told the table\'s name and uses it; the email sender\'s fixed address stays', async () => {
    const NEW = 'Allow dynamodb:Query arn:aws:dynamodb:af-south-1:000000000000:table/${local.tf_table_config}/index/GSI1-active-configs null';
    const pinned = (JSON.parse(read('pepla-web', 'e2e', 'acceptance', 'support', 'rec-09', 'policy-lines.json')) as Record<string, string[]>)['manage_drafts']!;
    const mine = Object.entries(policyLines()).filter(([, p]) => p.role === 'manage_drafts');
    check.soft(mine.map(([k]) => k), 'the role still has one policy of its own').toEqual(['talent-flow-infra/manage_drafts']);
    const lines = mine[0]?.[1]?.pairs ?? [];
    check.soft(lines.filter((l) => /tf_table_config|talent-flow-config/.test(l)), 'the settings table: one line, one action, one index').toEqual([NEW]);
    check.soft(lines.filter((l) => l !== NEW), 'every other line is today\'s (support/rec-09/policy-lines.json)').toEqual(pinned.filter((l) => l !== NEW).sort());
    const fn = lambdaNamed('manageDrafts');
    check(fn.length, 'one manageDrafts function').toBe(1);
    check.soft(settingsOf(fn[0]!.block).get('CONFIG_TABLE_NAME'), 'its CONFIG_TABLE_NAME').toBe('local.tf_table_config');
    // The function reads the table it is told of, by the index it has the right for, and nothing wider.
    const reads = switchReads(sendAs(recA, D.offer, draftEmailsOn(world(), A), 'k'));
    check.soft(reads.map((c: any) => [c.op, c.table, c.input?.IndexName]), 'a send reads the switch once, by that index').toEqual([['Query', TABLE.config, 'GSI1-active-configs']]);
    const other = sendAs(recA, D.offer, draftEmailsOn(world(), A), 'k', {}, { env: { CONFIG_TABLE_NAME: 'zz-nh344-other-table' } });
    check.soft(other.calls.some((c: any) => c.service === 'dynamodb' && (c.table === 'zz-nh344-other-table' || c.input?.TableName === 'zz-nh344-other-table')), 'the table name comes from CONFIG_TABLE_NAME').toBe(true);
    check.soft(mails(other), 'and a table that is not there sends nothing').toEqual([]);
    // Rule 7: the sender still puts the fixed address in place of the candidate's.
    const sender = lambdaNamed('sendTalentFlowNotification');
    check.soft(settingsOf(sender[0]!.block).get('MVP1_RECIPIENT_OVERRIDE') ?? '', 'the sender\'s fixed address is still set, as plain text').toMatch(/^"[^"$]+@[^"$]+"$/);
  });
});

// ================================================================ the screen

type Args = { page: Page; signIn: Parameters<typeof enter>[1]; cognito: Parameters<typeof enter>[2]; modules: Parameters<typeof enter>[3]; hire: Parameters<typeof enter>[4]; flags: FlagsFake | null };
const btn = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });
const seedOf = (id: string) => seedDrafts().find((d) => d.id === id)!;
const card = (page: Page, id: string) => draftCards(page).filter({ hasText: seedOf(id).body.slice(0, 24) });
/** The words of a card's visible buttons and links, in the order they stand in. */
const buttons = (c: Locator): Promise<string[]> => c.locator('button, a').evaluateAll((els) => els
  .filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; })
  .map((e) => ({ t: (e.getAttribute('aria-label') ?? e.textContent ?? '').replace(/\s+/g, ' ').trim(), r: e.getBoundingClientRect() }))
  .sort((a, b) => (Math.abs(a.r.top - b.r.top) > 8 ? a.r.top - b.r.top : a.r.left - b.r.left)).map((x) => x.t));
const ALL = [F.lwazi, F.kagiso, F.amahle]; // newest first
const THREE = [WORDS.approve, WORDS.edit, WORDS.decline];
const TWO = [WORDS.edit, WORDS.decline];
const sendPath = (id: string) => `/v1/drafts/${id}/send`;
/** Presses a button even when it is disabled or covered: nothing may happen then. */
const force = (l: Locator) => l.evaluateAll((els) => els.forEach((e) => (e as HTMLElement).click()));

test.describe('NH-344 screen', () => {
  test.beforeEach(() => { test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.'); });

  /** Signs in as A's Recruiter and opens Waiting for you. `on`: A's reminder emails are on. Lwazi's draft has no subject. */
  async function open(a: Args, on: boolean): Promise<{ page: Page; flags: FlagsFake }> {
    if (on) a.flags!.draftEmails.add('A');
    a.flags!.draftEmails.add('B'); // another company's switch is never A's
    await enter(a.page, a.signIn, a.cognito, a.modules, a.hire, P.recruiter);
    await waiting(a.page);
    return { page: a.page, flags: a.flags! };
  }
  async function waiting(page: Page, n = 3): Promise<void> {
    await page.goto('/hire/waiting');
    await expect(main(page).locator('h1').first()).toHaveText(WORDS.waiting);
    await expect(draftCards(page)).toHaveCount(n);
  }

  test('AC-8 Off: no Approve on any draft, the page\'s words are today\'s, no send request; an answer that is not exactly true does not count', async ({ page, signIn, cognito, modules, hire, flags }) => {
    const errors = watchErrors(page);
    await open({ page, signIn, cognito, modules, hire, flags }, false);
    for (const id of ALL) expect(await buttons(card(page, id)), id).toEqual(TWO);
    const words = [WORDS.waiting, ...ALL.flatMap((id) => [WORDS.suggested, seedOf(id).body, ...TWO]), WORDS.note].join(' ');
    expect(norm(await main(page).innerText()), 'the page\'s words, to the letter').toBe(norm(words));
    for (const v of [false, 'true', 1, 'ON', null]) {
      for (const d of flags!.drafts) d.canSend = v;
      await waiting(page);
      for (const id of ALL) expect(await buttons(card(page, id)), `can_send: ${JSON.stringify(v)}`).toEqual(TWO);
    }
    expect(flags!.sends, 'no send request').toEqual([]);
    expect(errors, 'no console error').toEqual([]);
  });

  test('AC-9 On: Approve, Edit, Decline in that order on a draft that can be sent, Edit and Decline on one that cannot; no Approve while editing; Approve is back after a cancel and after a saved edit', async ({ page, signIn, cognito, modules, hire, flags }) => {
    await open({ page, signIn, cognito, modules, hire, flags }, true);
    await expect(btn(card(page, F.kagiso), WORDS.approve)).toBeVisible();
    for (const id of [F.kagiso, F.amahle]) expect(await buttons(card(page, id)), id).toEqual(THREE);
    expect(await buttons(card(page, F.lwazi)), 'a draft with no subject: no Approve and no word about it').toEqual(TWO);
    const look = btn(card(page, F.amahle), WORDS.approve);
    await expect(look, 'as the kit draws it').toHaveClass(/pp-button--agent/);
    await expect(look.locator('svg'), 'with its tick').toHaveCount(1);
    const editing = draftCards(page).filter({ has: page.locator('textarea') });
    await btn(card(page, F.amahle), WORDS.edit).click();
    await expect(editing).toHaveCount(1);
    expect(await buttons(editing), 'while editing').toEqual([WORDS.save, WORDS.cancel]);
    await btn(editing, WORDS.cancel).click();
    await expect(editing).toHaveCount(0);
    expect(await buttons(card(page, F.amahle)), 'after a cancel').toEqual(THREE);
    await btn(card(page, F.amahle), WORDS.edit).click();
    const words = 'Hi Amahle, we have a date for the next step.';
    await editing.locator('textarea').fill(words);
    await btn(editing, WORDS.save).click();
    const saved = draftCards(page).filter({ hasText: words });
    await expect(saved).toHaveCount(1);
    await expect(btn(saved, WORDS.approve), 'back after a saved edit, with no reload').toBeVisible();
    expect(await buttons(saved)).toEqual(THREE);
    expect(flags!.sends, 'nothing was sent by any of this').toEqual([]);
    await btn(saved, WORDS.approve).click();
    await expect(draftCards(page)).toHaveCount(2);
    expect(flags!.sends.map((c) => c.path), 'the edited draft can be approved').toEqual([sendPath(F.amahle)]);
  });

  test('AC-10 One press, one request: the draft\'s own path, one key and nothing else; while it waits every button does nothing; the card leaves on the 200, not before; the others stay', async ({ page, signIn, cognito, modules, hire, flags }) => {
    const dialogs: string[] = [];
    page.on('dialog', (d) => { dialogs.push(d.message()); void d.dismiss(); });
    await open({ page, signIn, cognito, modules, hire, flags }, true);
    await expect(btn(card(page, F.kagiso), WORDS.approve)).toBeVisible();
    flags!.refuse({ method: 'POST', path: /\/send$/, hold: true });
    await btn(card(page, F.kagiso), WORDS.approve).click();
    await expect.poll(() => flags!.sends.length).toBe(1);
    const before = flags!.requests.length;
    await expect(btn(card(page, F.kagiso), WORDS.approve), 'busy until the answer').toHaveAttribute('aria-busy', 'true');
    expect(await page.locator('[role="dialog"], [role="alertdialog"]').filter({ visible: true }).count(), 'no question asked first').toBe(0);
    for (const w of THREE) await force(btn(card(page, F.kagiso), w));
    for (const id of [F.amahle, F.lwazi]) for (const w of THREE) await force(btn(card(page, id), w));
    await page.waitForTimeout(500);
    expect(flags!.requests.slice(before).map((c) => `${c.method} ${c.path}`), 'no button sends anything meanwhile').toEqual([]);
    await expect(page.locator('main textarea'), 'and none opens an edit').toHaveCount(0);
    await expect(draftCards(page), 'the card is still there: no answer yet').toHaveCount(3);
    flags!.release();
    await expect(draftCards(page), 'on the 200 the card leaves').toHaveCount(2);
    await expect(card(page, F.kagiso)).toHaveCount(0);
    for (const id of [F.amahle, F.lwazi]) await expect(card(page, id), 'the others stay').toHaveCount(1);
    expect(flags!.sends.map((c) => c.path), 'one request').toEqual([sendPath(F.kagiso)]);
    const s = flags!.sends[0]!;
    expect(s.idempotencyKey ?? '', 'with a key').toMatch(/^\S{8,}$/);
    expect(s.query, 'no query').toEqual({});
    expect([null, '{}'], 'no body, or an empty one').toContain(s.body === null ? null : JSON.stringify(s.body));
    expect(companyIdIn(s), 'no company in it').toEqual([]);
    for (const x of [seedOf(F.kagiso).toEmail, seedOf(F.kagiso).candidateId, seedOf(F.kagiso).subject!, 'Kagiso', 'offer-expiry']) expect(s.raw, `no "${x}" in it`).not.toContain(x);
    await expect(main(page).getByText(WORDS.saveFail, { exact: true })).toHaveCount(0);
    // The page is free again, and the next card is one press too.
    // It is pressed twice at once, the second before anything on the page could change.
    await btn(card(page, F.amahle), WORDS.approve).evaluate((e) => { (e as HTMLElement).click(); (e as HTMLElement).click(); });
    await expect(card(page, F.amahle)).toHaveCount(0);
    await page.waitForTimeout(500);
    expect(flags!.sends.map((c) => c.path), 'a double press is one request').toEqual([sendPath(F.kagiso), sendPath(F.amahle)]);
    expect(flags!.emailed, 'one email each').toEqual([F.kagiso, F.amahle]);
    expect(flags!.sends[1]!.idempotencyKey, 'each with its own key').not.toBe(s.idempotencyKey);
    await waiting(page, 1);
    expect(dialogs).toEqual([]);
  });

  const conflict = (code: string): Partial<FlagRefusal> => ({ status: 409, body: { error: 'Conflict', code } });
  const FAILURES: Array<[string, Partial<FlagRefusal>]> = [
    ['409 CANDIDATE_EMAILS_OFF', conflict('CANDIDATE_EMAILS_OFF')], ['409 NO_SUBJECT', conflict('NO_SUBJECT')], ['409 NOT_OPEN', conflict('NOT_OPEN')],
    ['403', { status: 403, body: { error: 'Forbidden' } }], ['404', { status: 404, body: { error: 'Not found' } }], ['500', { status: 500, body: { error: 'Internal Server Error' } }],
    ['no connection', { abort: true }],
  ];
  test('AC-11 Failures: for each refusal, an error and a dropped connection the card stays with the words the app already has and no code; the next press on that card carries the same key; another card has its own', async ({ page, signIn, cognito, modules, hire, flags }) => {
    test.setTimeout(180_000);
    await open({ page, signIn, cognito, modules, hire, flags }, true);
    await expect(btn(card(page, F.kagiso), WORDS.approve)).toBeVisible();
    for (const [what, f] of FAILURES) {
      flags!.drafts = seedDrafts();
      await waiting(page);
      const from = flags!.sends.length;
      const keys = () => flags!.sends.slice(from).map((c) => c.idempotencyKey);
      const k = card(page, F.kagiso);
      const am = card(page, F.amahle);
      const fail = (l: Locator) => l.getByText(WORDS.saveFail, { exact: true });
      flags!.refuse({ method: 'POST', path: /\/send$/, ...f });
      await btn(k, WORDS.approve).click();
      await expect(fail(k), `${what}: the words, on that card`).toBeVisible();
      await expect(main(page).getByText(WORDS.saveFail, { exact: true }), `${what}: once`).toHaveCount(1);
      await expect(draftCards(page), `${what}: every card stays`).toHaveCount(3);
      expect(await buttons(k), `${what}: with its three buttons`).toEqual(THREE);
      const text = await main(page).innerText();
      expect(text, `${what}: no code on screen`).not.toMatch(/CANDIDATE_EMAILS_OFF|NO_SUBJECT|NOT_OPEN|Conflict|Forbidden|Not found|Internal Server|\b(403|404|409|500)\b/);
      // Another card fails too: its key is its own, and Kagiso's stays Kagiso's.
      flags!.refuse({ method: 'POST', path: /\/send$/, ...f });
      await btn(am, WORDS.approve).click();
      await expect(fail(am), `${what}: the other card`).toBeVisible();
      await btn(k, WORDS.approve).click();
      await expect(k, `${what}: the next press goes through and the card leaves`).toHaveCount(0);
      await btn(am, WORDS.approve).click();
      await expect(am).toHaveCount(0);
      const [k1, a1, k2, a2] = keys();
      expect(keys().length, `${what}: four presses, four requests`).toBe(4);
      expect([k2, a2], `${what}: the same key per card`).toEqual([k1, a1]);
      expect(!!k1 && !!a1 && k1 !== a1, `${what}: two cards, two keys`).toBe(true);
    }
  });

  test('AC-11 A lost answer never sends twice: the send went through but the answer was dropped; the next press gets the first answer, the card leaves and one email went', async ({ page, signIn, cognito, modules, hire, flags }) => {
    await open({ page, signIn, cognito, modules, hire, flags }, true);
    await expect(btn(card(page, F.kagiso), WORDS.approve)).toBeVisible();
    flags!.refuse({ method: 'POST', path: /\/send$/, abort: true, after: true });
    await btn(card(page, F.kagiso), WORDS.approve).click();
    await expect(card(page, F.kagiso).getByText(WORDS.saveFail, { exact: true })).toBeVisible();
    expect(flags!.emailed, 'the email did go').toEqual([F.kagiso]);
    await btn(card(page, F.kagiso), WORDS.approve).click();
    await expect(card(page, F.kagiso)).toHaveCount(0);
    expect(flags!.emailed, 'and went once').toEqual([F.kagiso]);
  });

  test('AC-12 Nothing leaks: the candidate\'s address, ids, the kind, the status and the subject stay off the page, before a press and after a failed one', async ({ page, signIn, cognito, modules, hire, flags }) => {
    await open({ page, signIn, cognito, modules, hire, flags }, true);
    const clean = async (when: string) => {
      const html = await page.content();
      const text = await main(page).innerText();
      for (const d of seedDrafts().filter((x) => x.company === 'A')) for (const x of [d.toEmail, d.candidateId, d.id, d.kind, d.subject]) if (x) expect(html, `${when}: "${x}"`).not.toContain(x);
      expect(text, `${when}: no status and no switch`).not.toMatch(/\b(DRAFT|SENT|DISMISSED|can_send|canSend)\b/);
    };
    await clean('before');
    flags!.refuse({ method: 'POST', path: /\/send$/, ...conflict('NO_SUBJECT') });
    await btn(card(page, F.kagiso), WORDS.approve).or(btn(card(page, F.kagiso), WORDS.edit)).first().click();
    await page.waitForTimeout(500);
    await clean('after a press');
    // The fixture refuses and counts every call to a model or to Ask Batsi's chat, and fails the test on one.
    expect(flags!.modelCalls).toEqual([]);
  });

  test('AC-12 The only code in pepla-web/src that sends a draft is the "Waiting for you" page', async ({}, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once: it reads files.');
    expect(draftSendFiles()).toEqual([WAITING_PAGE]);
  });

  test('AC-13 Phone: at 390 wide the heading, the three buttons and the failure words can all be seen and pressed, none under the top bar, nothing scrolls sideways', async ({ page, signIn, cognito, modules, hire, flags }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone-390', 'Phone only: 1280 is covered by AC-9 to AC-11.');
    await open({ page, signIn, cognito, modules, hire, flags }, true);
    await expect(btn(card(page, F.kagiso), WORDS.approve)).toBeVisible();
    expect(await reachProblems(page), 'as it opens').toEqual([]);
    flags!.refuse({ method: 'POST', path: /\/send$/, status: 500 });
    await btn(card(page, F.kagiso), WORDS.approve).tap();
    await expect(card(page, F.kagiso).getByText(WORDS.saveFail, { exact: true })).toBeVisible();
    expect(await reachProblems(page), 'with the failure words').toEqual([]);
  });
});

// ================================================================ pepla-dev

test.describe('NH-344 pepla-dev', () => {
  test('AC-14 @pepla-dev (company B walk on pepla-dev) With the switch off the Recruiter\'s seeded draft has no Approve; a direct send is refused with 409 CANDIDATE_EMAILS_OFF and the draft stays; company B gets 404; no email', async ({ page, signIn, hr }, testInfo) => {
    test.skip(!ON_DEV, 'pepla-dev only: the no-backend run covers this in AC-1, AC-6 and AC-8.');
    test.skip(testInfo.project.name !== 'desktop-1280', 'pepla-dev: once, at one width.');
    test.setTimeout(6 * 60_000);
    const login = (p: string) => ({ email: process.env[`${p}_EMAIL`] ?? '', password: process.env[`${p}_PASSWORD`] ?? '' });
    const logins = { hr: login('E2E_HR'), companyB: login('E2E_HR_B') };
    for (const [who, l] of Object.entries(logins)) expect(l.email && l.password, `the ${who} test login is set`).toBeTruthy();
    const { devEnv } = await import('./support/ten-02/dev');
    const { region, clientId } = devEnv();
    const api = (/talentFlowApiUrl\s*:\s*['"`]([^'"`]+)['"`]/.exec(read('pepla-web', 'src', 'environments', 'environment.ts'))?.[1] ?? '').replace(/\/+$/, '').replace(/\/v1$/, '');
    expect(api, 'pepla-web\'s talentFlowApiUrl points at pepla-dev\'s TalentFlow API').toMatch(/^https:\/\/[^/]+\.execute-api\./);
    const token = async (l: { email: string; password: string }) => {
      const r = await page.request.post(`https://cognito-idp.${region}.amazonaws.com/`, {
        headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'AWSCognitoIdentityProviderService.InitiateAuth' },
        data: JSON.stringify({ AuthFlow: 'USER_PASSWORD_AUTH', ClientId: clientId, AuthParameters: { USERNAME: l.email, PASSWORD: l.password } }),
      });
      expect(r.status(), 'signs in at Cognito').toBe(200);
      return ((await r.json()) as { AuthenticationResult: { IdToken: string } }).AuthenticationResult.IdToken;
    };
    const call = (t: string, method: string, path: string, key?: string) => page.request.fetch(`${api}${path}`, { method, headers: { Authorization: `Bearer ${t}`, ...(key ? { 'Idempotency-Key': key } : {}) } });
    const [a, b] = await Promise.all([token(logins.hr), token(logins.companyB)]);
    const seeded = async () => {
      const r = await call(a, 'GET', '/v1/drafts');
      expect(r.status(), 'A reads its drafts').toBe(200);
      return ((await r.json()) as { drafts: any[] }).drafts.find((d) => d.candidateId === ids['draftDesktop']);
    };
    const d = await seeded();
    expect(d, 'A has the seeded reminder draft').toBeTruthy();
    // The guard: nothing is sent, not even as a try, unless the draft is the seed's own made-up person and the list says it cannot be sent.
    expect(String(d.toEmail), 'the draft\'s address is a seeded one').toMatch(/^pepla-demo-recui05\./);
    expect(has(d, 'can_send'), 'the list does not offer to send it').toBe(false);
    // The screen.
    await signIn.open();
    await signIn.signInAs(hr);
    await expect(page).toHaveURL('/hr');
    await page.goto('/hire/waiting');
    const c = draftCards(page).filter({ hasText: norm(String(d.body)) }).first();
    await expect(c).toBeVisible({ timeout: 30_000 });
    expect(await buttons(c), 'no Approve').toEqual(TWO);
    // The direct sends.
    const s = await call(a, 'POST', `/v1/drafts/${encodeURIComponent(d.id)}/send`, `nh344-${Date.now()}`);
    expect([s.status(), await s.json()], 'A\'s Recruiter: refused because the switch is off (a failed read would be 500)').toEqual([409, OFF]);
    const other = await call(b, 'POST', `/v1/drafts/${encodeURIComponent(d.id)}/send`, `nh344-b-${Date.now()}`);
    expect(other.status(), 'company B: not found').toBe(404);
    expect(await seeded(), 'the draft is still open, as it was').toEqual(d);
  });
});
