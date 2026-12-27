import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO, blocks, stripComments, tfFiles, type Block } from './support/infra-harness';
import { ON_DEV, expect, test } from './support/fixtures';
import { forgetSignIn } from './support/sign-in-again';
import { pinsMessage, runPinsCheck } from './support/nh-413/pins-check';
import { COMPANY, TENANTS,
  A, B, BANK_LINES, DETAIL_TYPES, EMPLOYEE_ENV, FN, HANDLER, LAMBDA_DIR, MAIL, MARKER_OF, ME, NEW, NEW_BANK, OTHER, PERSONAL, REASON, SENDER, STATUS_OF, SUB, TABLE, TEST_EMAIL, TYPES,
  addressesOf, changed, cipher, event, expectedWords, load, logged, neighbours, othersOf, profileWith, req, reqAfter, reqId, reqRow, run, say, squeeze, textOfHtml, world,
  type DetailType, type Row, type Run, type Type,
} from './support/nh-373-mail/world';
import { NH403_SETTING, isNh403Grant, withoutNh403KmsLines } from './support/nh-403-older/grants'; // child lock nh-403.1

/**
 * NH-373 (ER-09) step B, lock nh-373-mail: the three change-request emails (sendPersonRequestEmail). Spec:
 * onboarding-cards/specs/NH-373.md D-373.22 to D-373.25 and AC-B1 to AC-B6, read with NH-373-HR-side.md D-373B.14 to D-373B.18 and its
 * section 4 additions. The contract the tests pin beyond the spec's words is in cards/nh-373-mail.md (T-373M.1 to T-373M.10).
 *
 * AC-B1 to AC-B4 run the real handler once per call in a fresh Node process against step A's stand-ins with REC-16's Postmark
 * (support/nh-373-mail/world.ts). AC-B5 reads the Terraform, the package and the code, and runs the pins and permission checks.
 * Nothing reaches AWS, Postmark or any AI. They run once, at 1280, before merge. AC-B6 is the one dev test (@pepla-dev): a tax request
 * on company A's employee gets its "received" email, marked SENT with a message id on the request item, and the decline its own.
 * Every address is invented; the emails go to @blackhole.postmarkapp.com addresses only.
 */
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs the handler or reads files.');
const T = (n = 4) => test.setTimeout(n * 60_000);
const P = (r: Run) => reqAfter(r);
/** Everything a person reads in one email. */
const readable = (m: any) => `${m?.Subject ?? ''}\n${m?.TextBody ?? ''}\n${m?.HtmlBody ?? ''}`;
/** The plain values step A plants (support/nh-373/world.ts): never in an email or a log line. */
const VALUES = [
  NEW.bank_account.plain, NEW_BANK.account_number, NEW.id_number.plain, NEW.tax_number.plain, '62001234417', '9407145012088', '1234567890',
  cipher(NEW.bank_account.plain), cipher(NEW.id_number.plain), cipher(NEW.tax_number.plain), NEW.bank_account.last4, NEW.id_number.last4, NEW.tax_number.last4, '4417', '7890',
  'Thandiwe', 'Dlamini', '1994-07-15', '1994-07-14', 'Capitec', 'Bank letter, 10 Dec 2026.pdf',
];
/** The records for a message of type `type`: the request in the event's status, the person (PROFILE, SECURE, job lines). */
const rowsFor = (dt: DetailType, type: Type, extra: Record<string, unknown> = {}, reason = REASON) => world(req(ME, 1, type, STATUS_OF[dt], extra, reason));
const ev = (dt: string, type: Type = 'bank_account', o: Parameters<typeof event>[1] = {}) => event(dt, { type, ...o });
/** Nothing read, nothing written, nothing sent. */
const quiet = (r: Run) => [r.dynamo.length, r.writes.length, r.attempts.length];
/** Nothing written, nothing sent (a read is allowed). */
const noSend = (r: Run) => [r.writes.length, r.attempts.length];
/** The addresses each Postmark attempt of a run carries, From left out (T-373M.11: To, Cc, Bcc, ReplyTo, Headers, any other field). */
const sentTo = (r: Run) => r.attempts.map((a) => addressesOf(a.message));
/** The log lines of the runs that hold an @ (T-373M.1: an address in Postmark's own error text included). */
const atInLogs = (runs: Run[]) => runs.flatMap((r) => r.logs).filter((l) => l.includes('@'));

test.describe('NH-373 step B: the change-request emails (runs the handler once per call, at 1280)', () => {
  test('AC-B1 Only after the save: the rule takes exactly source naleko.people and request.created, request.approved and request.declined (not request.cancelled); each event the stream makes from a saved request is emailed; request.cancelled, another source, a request that is not stored, another type and a decision event whose request is not in that status (STATE_MISMATCH) send nothing and write nothing; request.created for a request no longer OPEN is message 1 once or STATE_MISMATCH; the request is found among the person\'s other requests, page by page', async () => {
    once(); T(6);
    // The rule, read from Terraform.
    const all = blocks(tfFiles(), 'resource');
    const fn = all.find((b) => b.labels[0] === 'aws_lambda_function' && /function_name\s*=\s*"sendPersonRequestEmail"/.test(stripComments(b.body)));
    expect(fn, 'a function named sendPersonRequestEmail in infra/').toBeTruthy();
    const label = fn!.labels[1]!;
    const targets = all.filter((b) => b.labels[0] === 'aws_cloudwatch_event_target' && new RegExp(`arn\\s*=\\s*aws_lambda_function\\.${label}\\.arn`).test(stripComments(b.body)));
    expect(targets.length, 'one bus target names the function').toBe(1);
    const ruleLabel = /rule\s*=\s*aws_cloudwatch_event_rule\.([\w-]+)\.name/.exec(stripComments(targets[0]!.body))?.[1];
    expect.soft(/event_bus_name\s*=\s*aws_cloudwatch_event_bus\.naleko_onboarding\.name/.test(stripComments(targets[0]!.body)), 'the target is on the onboarding bus').toBe(true);
    const rule = all.find((b) => b.labels[0] === 'aws_cloudwatch_event_rule' && b.labels[1] === ruleLabel);
    expect(rule, 'the target\'s rule').toBeTruthy();
    const rb = stripComments(rule!.body);
    expect.soft(/event_bus_name\s*=\s*aws_cloudwatch_event_bus\.naleko_onboarding\.name/.test(rb), 'the rule is on the onboarding bus').toBe(true);
    expect.soft(/state\s*=\s*"DISABLED"/.test(rb), 'the rule is not switched off').toBe(false);
    const pattern = /event_pattern\s*=\s*jsonencode\(\{([\s\S]*?)\}\)/.exec(rb)?.[1] ?? '';
    const listOf = (key: string) => [...(new RegExp(`(?:^|\\n)\\s*"?${key.replace(/[-]/g, '\\-')}"?\\s*=\\s*\\[([^\\]]*)\\]`).exec(pattern)?.[1] ?? '').matchAll(/"([^"]*)"/g)].map((m) => m[1]!).sort();
    expect.soft(listOf('source'), 'the rule takes the source naleko.people only').toEqual(['naleko.people']);
    expect.soft(listOf('detail-type'), 'the rule takes exactly the three detail types (not request.cancelled)').toEqual([...DETAIL_TYPES].sort());
    expect.soft([...pattern.matchAll(/(?:^|\n)\s*"?([\w-]+)"?\s*=/g)].map((m) => m[1]).sort(), 'the pattern has no other key').toEqual(['detail-type', 'source']);
    const perms = all.filter((b) => b.labels[0] === 'aws_lambda_permission' && new RegExp(`aws_lambda_function\\.${label}\\.`).test(stripComments(b.body)));
    expect.soft(perms.map((p) => [/principal\s*=\s*"events\.amazonaws\.com"/.test(p.body), new RegExp(`source_arn\\s*=\\s*aws_cloudwatch_event_rule\\.${ruleLabel}\\.arn`).test(stripComments(p.body))]), 'one invoke permission: the bus, from that rule only').toEqual([[true, true]]);

    // The stream's own events, from saved requests, end to end (people-events.mjs eventFor makes the detail).
    const { eventFor } = await import(pathToFileURL(join(REPO, 'lambda', 'shared', 'people-events.mjs')).href);
    const busEvent = (rec: any) => { const e = eventFor(rec); return e ? { version: '0', id: 'evt-1', 'detail-type': e.detailType, source: 'naleko.people', account: '0', time: '2026-12-12T08:00:00Z', region: 'af-south-1', resources: [], detail: e.detail } : null; };
    for (const type of TYPES) {
      const open = req(ME, 1, type, 'OPEN');
      const created = busEvent({ eventName: 'INSERT', eventID: 's-1', dynamodb: { NewImage: open } });
      expect(created?.['detail-type'], `${type}: the stream makes request.created`).toBe('request.created');
      const r1 = run(created, world(open));
      expect.soft([r1.mails.length, r1.mails[0]?.Subject], `${type}: the saved request gets message 1 (${say(r1)})`).toEqual([1, expectedWords('request.created', type).subject]);
      for (const [to, dt] of [['APPROVED', 'request.approved'], ['DECLINED', 'request.declined']] as const) {
        const decided = req(ME, 1, type, to);
        const e = busEvent({ eventName: 'MODIFY', eventID: 's-2', dynamodb: { OldImage: open, NewImage: decided } });
        expect(e?.['detail-type'], `${type}: the stream makes ${dt}`).toBe(dt);
        const r = run(e, world(decided));
        expect.soft([r.mails.length, r.mails[0]?.Subject], `${type}: ${dt} is emailed (${say(r)})`).toEqual([1, expectedWords(dt, type).subject]);
      }
      const cancelled = req(ME, 1, type, 'CANCELLED');
      const c = busEvent({ eventName: 'MODIFY', eventID: 's-3', dynamodb: { OldImage: open, NewImage: cancelled } });
      expect(c?.['detail-type'], `${type}: the stream makes request.cancelled`).toBe('request.cancelled');
      const rc = run(c, world(cancelled));
      expect.soft(quiet(rc), `${type}: request.cancelled reads, writes and sends nothing (${say(rc)})`).toEqual([0, 0, 0]);
    }
    // Another source, an unknown detail type: nothing read, written or sent.
    for (const [what, e] of [['another source', ev('request.created', 'bank_account', { source: 'naleko.onboarding' })], ['a person event', ev('person.updated')], ['no detail type', { source: 'naleko.people', detail: event('request.created').detail }]] as const) {
      const r = run(e, rowsFor('request.created', 'bank_account'));
      expect.soft(quiet(r), `${what}: nothing read, written or sent (${say(r)})`).toEqual([0, 0, 0]);
    }
    // A request that is not stored; the event names another type than the stored one.
    const missing = run(ev('request.created', 'bank_account', { request: reqId(9) }), rowsFor('request.created', 'bank_account'));
    expect.soft(noSend(missing), `a request that is not stored: nothing written or sent (${say(missing)})`).toEqual([0, 0]);
    const otherType = run(ev('request.approved', 'id_number'), rowsFor('request.approved', 'bank_account'));
    expect.soft(noSend(otherType), `the event names id_number, the request is bank_account: nothing written or sent (${say(otherType)})`).toEqual([0, 0]);
    expect.soft(logged(otherType, 'STATE_MISMATCH'), 'and STATE_MISMATCH is logged').toBe(true);
    // A decision event whose request is not in that status (D-373.22): STATE_MISMATCH, no email, no marker.
    const mismatches: [DetailType, 'OPEN' | 'APPROVED' | 'DECLINED' | 'CANCELLED'][] = [
      ['request.approved', 'OPEN'], ['request.approved', 'DECLINED'], ['request.approved', 'CANCELLED'],
      ['request.declined', 'OPEN'], ['request.declined', 'APPROVED'], ['request.declined', 'CANCELLED'],
    ];
    for (const [dt, status] of mismatches) {
      for (const type of ['bank_account', 'legal_name'] as Type[]) {
        const r = run(ev(dt, type), world(req(ME, 1, type, status)));
        expect.soft(noSend(r), `${dt} for a ${status} ${type} request: nothing written or sent (${say(r)})`).toEqual([0, 0]);
        expect.soft(logged(r, 'STATE_MISMATCH'), `${dt} for a ${status} ${type} request: STATE_MISMATCH logged`).toBe(true);
      }
    }
    // T-373M.2 (lock check round 1, F-1): request.created for a request that is no longer OPEN when the event is handled. D-373.22 and
    // AC-B1 make it STATE_MISMATCH; sending message 1 anyway is allowed too. Either message 1 goes once (its words, marker SENT, only the
    // msg_created fields change), or STATE_MISMATCH is logged with nothing written or sent. Nothing else: no other words, no marker
    // without the email, no email without the marker, no other outcome.
    for (const status of ['CANCELLED', 'DECLINED', 'APPROVED'] as const) {
      const rows = world(req(ME, 1, 'bank_account', status));
      const r = run(ev('request.created'), rows);
      const w = expectedWords('request.created', 'bank_account');
      const sentOnce = !r.error && r.attempts.length === 1 && r.mails.length === 1 && r.mails[0]?.Subject === w.subject && r.mails[0]?.TextBody === BANK_LINES.created
        && P(r)?.['msg_created'] === 'SENT' && JSON.stringify(changed(reqRow(rows), reqRow(r.tables[TABLE]))) === JSON.stringify(['msg_created', 'msg_created_at', 'msg_created_id']) && logged(r, 'REQUEST_EMAIL_SENT');
      const mismatch = !r.error && r.writes.length === 0 && r.attempts.length === 0 && logged(r, 'STATE_MISMATCH') && !logged(r, 'REQUEST_EMAIL_SENT');
      expect.soft(sentOnce || mismatch, `request.created for a request already ${status}: message 1 once (marker SENT), or STATE_MISMATCH with nothing written or sent (${say(r)})`).toBe(true);
    }
    // D-373.6 (every request look-up in the card has no Limit and reads on, S-2): the request sits between an older decided request and a
    // newer cancelled one of the same type, read whole and one item a page (DynamoDB's 1 MB page). It gets its own email and marker.
    for (const dt of DETAIL_TYPES) {
      for (const pageSize of [0, 1]) {
        const rows = world(...neighbours(ME, 1), req(ME, 1, 'bank_account', STATUS_OF[dt]));
        const r = run(ev(dt), rows, pageSize ? { pageSize } : {});
        const w = expectedWords(dt, 'bank_account', REASON);
        expect.soft([r.mails.length, r.mails[0]?.Subject, r.mails[0]?.TextBody, P(r)?.[MARKER_OF[dt]]], `${dt} among an older and a newer request${pageSize ? ', one item a page' : ''}: its own email and marker (${say(r)})`).toEqual([1, w.subject, w.body, 'SENT']);
        expect.soft(othersOf(r.tables[TABLE]), `${dt} among other requests${pageSize ? ', one item a page' : ''}: the other requests do not change`).toBe(othersOf(rows));
      }
    }
  });

  test('AC-B2 Never twice: the marker is claimed on the request item before the send; the same event twice sends one email; SENDING or SENT already there sends nothing; another run\'s claim landing first sends nothing; a Postmark 4xx marks FAILED and throws, and the retry sends once; an unknown result (timeout, dropped, 5xx, no message id) logs SEND_UNKNOWN and is never sent again; the run changes only the message markers and makes no stream event', async () => {
    once(); T(8);
    const { eventFor } = await import(pathToFileURL(join(REPO, 'lambda', 'shared', 'people-events.mjs')).href);
    for (const dt of DETAIL_TYPES) {
      const m = MARKER_OF[dt];
      const rows = rowsFor(dt, 'bank_account');
      const before = reqRow(rows);
      const r1 = run(ev(dt), rows);
      expect(r1.mails.length, `${dt}: one email (${say(r1)})`).toBe(1);
      // The claim comes first: an UpdateItem on the request item setting the marker to SENDING, before Postmark is asked.
      const order = r1.calls.filter((c) => c.service === 'postmark' || (c.service === 'dynamodb' && c.op === 'UpdateItem')).map((c) => (c.service === 'postmark' ? 'send' : 'update'));
      expect.soft(order[0], `${dt}: a write comes before the send (${order.join(',')})`).toBe('update');
      const claim = r1.writes[0];
      expect.soft(claim?.op, `${dt}: the first write is an UpdateItem`).toBe('UpdateItem');
      expect.soft(JSON.stringify(claim?.input?.Key), `${dt}: on the request item`).toBe(JSON.stringify({ pk: before!['pk'], sk: before!['sk'] }));
      expect.soft(JSON.stringify(claim?.input?.ExpressionAttributeValues ?? {}), `${dt}: the claim writes SENDING`).toContain('SENDING');
      const after = P(r1)!;
      expect.soft([after[m], typeof after[`${m}_id`], after[`${m}_id`]], `${dt}: ${m} is SENT with Postmark's message id`).toEqual(['SENT', 'string', 'rec16-msg-1']);
      expect.soft(Number.isNaN(Date.parse(String(after[`${m}_at`]))), `${dt}: ${m}_at is a time`).toBe(false);
      // Only the message markers change (D-373B.16), nothing else in the table, and no stream event comes of it (D-373.20).
      expect.soft(changed(before, reqRow(r1.tables[TABLE])), `${dt}: the request item changes only ${m}, ${m}_at and ${m}_id`).toEqual([m, `${m}_at`, `${m}_id`].sort());
      expect.soft(othersOf(r1.tables[TABLE]), `${dt}: no other item changes`).toBe(othersOf(rows));
      expect.soft(r1.writes.map((w) => w.op).filter((o) => o !== 'UpdateItem'), `${dt}: UpdateItem only (no Put, Delete or transaction)`).toEqual([]);
      expect.soft(eventFor({ eventName: 'MODIFY', eventID: 'm-1', dynamodb: { OldImage: before, NewImage: reqRow(r1.tables[TABLE]) } }), `${dt}: the marker writes make no stream event`).toBeNull();
      // The same event again: no second email.
      const r2 = run(ev(dt), r1.tables[TABLE]!);
      expect.soft([r2.attempts.length, P(r2)![m]], `${dt}: the same event again sends nothing (${say(r2)})`).toEqual([0, 'SENT']);
      expect.soft(logged(r2, 'ALREADY_SENT'), `${dt}: ALREADY_SENT logged`).toBe(true);
      // A marker already there.
      for (const v of ['SENDING', 'SENT']) {
        const r = run(ev(dt), rowsFor(dt, 'bank_account', { [m]: v, [`${m}_at`]: '2026-12-12T07:59:00.000Z' }));
        expect.soft([r.attempts.length, P(r)![m]], `${dt}: ${m} already ${v}: nothing sent, the marker stays (${say(r)})`).toEqual([0, v]);
      }
      // Another run's claim lands just before this run's claim.
      const landed = rowsFor(dt, 'bank_account', { [m]: 'SENDING', [`${m}_at`]: '2026-12-12T08:00:04.000Z' });
      const raced = run(ev(dt), rows, { landBeforeOp: { op: 'UpdateItem', rows: landed } });
      expect.soft(raced.attempts.length, `${dt}: another run's claim lands first: nothing sent (${say(raced)})`).toBe(0);
    }
    // The two markers are apart: message 1 already sent does not stop the decision email, and the other way round.
    const both = run(ev('request.approved'), rowsFor('request.approved', 'bank_account', { msg_created: 'SENT', msg_created_at: '2026-12-10T16:01:00.000Z', msg_created_id: 'm-0' }));
    expect.soft([both.mails.length, P(both)!['msg_created'], P(both)!['msg_decided']], `message 1 sent before: the approval still goes (${say(both)})`).toEqual([1, 'SENT', 'SENT']);
    const late = run(ev('request.created'), rowsFor('request.created', 'bank_account', { msg_decided: 'SENT', msg_decided_at: '2026-12-11T09:01:00.000Z', msg_decided_id: 'm-1' }));
    expect.soft([late.mails.length, P(late)!['msg_created'], P(late)!['msg_decided']], `msg_decided already SENT: message 1 still goes once (${say(late)})`).toEqual([1, 'SENT', 'SENT']);
    // Postmark refused it (4xx): FAILED and a thrown error; the retry sends once.
    for (const mode of ['answered', 'answered401', 'http400', 'http404', 'http429'] as const) {
      const rows = rowsFor('request.created', 'bank_account');
      const r1 = run(ev('request.created'), rows, { postmark: [mode] });
      expect.soft([Boolean(r1.error), r1.attempts.length, P(r1)!['msg_created']], `Postmark ${mode}: thrown, one attempt, FAILED (${say(r1)})`).toEqual([true, 1, 'FAILED']);
      expect.soft(logged(r1, 'SEND_FAILED'), `Postmark ${mode}: SEND_FAILED logged`).toBe(true);
      expect.soft([REASON, MAIL.me, TEST_EMAIL, SENDER, ...VALUES].filter((v) => r1.logs.join('\n').includes(v)), `Postmark ${mode}: no reason, address or value in a log line`).toEqual([]);
      expect.soft(atInLogs([r1]), `Postmark ${mode}: no @ in any log line (Postmark's error text can name an address)`).toEqual([]);
      const r2 = run(ev('request.created'), r1.tables[TABLE]!);
      expect.soft([r2.error?.message ?? null, r2.mails.length, P(r2)!['msg_created'], P(r2)!['msg_created_id']], `Postmark ${mode}, then the retry: one email, SENT (${say(r2)})`).toEqual([null, 1, 'SENT', 'rec16-msg-1']);
      const r3 = run(ev('request.created'), r2.tables[TABLE]!);
      expect.soft(r3.attempts.length, `Postmark ${mode}: a third delivery sends nothing`).toBe(0);
    }
    // An unknown result: the email may have gone. SEND_UNKNOWN, never sent again.
    for (const mode of ['timeout', 'dropped', 'http500', 'http503', 'noMessageId'] as const) {
      const r1 = run(ev('request.declined'), rowsFor('request.declined', 'bank_account'), { postmark: [mode] });
      expect.soft(r1.attempts.length, `Postmark ${mode}: one attempt (${say(r1)})`).toBe(1);
      expect.soft(logged(r1, 'SEND_UNKNOWN'), `Postmark ${mode}: SEND_UNKNOWN logged`).toBe(true);
      expect.soft([REASON, MAIL.me, TEST_EMAIL, SENDER, ...VALUES].filter((v) => r1.logs.join('\n').includes(v)), `Postmark ${mode}: no reason, address or value in a log line`).toEqual([]);
      expect.soft(atInLogs([r1]), `Postmark ${mode}: no @ in any log line (Postmark's error text can name an address)`).toEqual([]);
      expect.soft(P(r1)!['msg_decided'], `Postmark ${mode}: the marker is not FAILED or SENT`).toBe('SENDING');
      const r2 = run(ev('request.declined'), r1.tables[TABLE]!);
      expect.soft(r2.attempts.length, `Postmark ${mode}, then the event again: nothing sent (${say(r2)})`).toBe(0);
    }
    // The claim write itself fails (throttled): nothing sent, and the run fails so the event is retried.
    const throttled = run(ev('request.created'), rowsFor('request.created', 'bank_account'), { failUpdate: [{ sets: 'msg_created', name: 'ProvisionedThroughputExceededException', times: 1 }] });
    expect.soft([throttled.attempts.length, Boolean(throttled.error)], `the claim fails: nothing sent, the run fails (${say(throttled)})`).toEqual([0, true]);
  });

  test('AC-B3 Exact words: for the five types and three messages the subject and the body are exactly D-373.23 (bank: Iggie\'s lines character for character; the others W-373.1 and W-373.2); the HTML body reads the same; the reason is HR\'s text with control characters removed, cut to 500, HTML-escaped in the HTML body; From is the company\'s name at POSTMARK_SENDER_EMAIL and only its card is read from the company list (child lock nh-403.1); no value, last-4, new name, date, file name or address anywhere in an email or a log line', async () => {
    once(); T(6);
    const seen: Run[] = [];
    for (const type of TYPES) {
      for (const dt of DETAIL_TYPES) {
        const r = run(ev(dt, type), rowsFor(dt, type));
        seen.push(r);
        expect(r.mails.length, `${type} ${dt}: one email (${say(r)})`).toBe(1);
        const m = r.mails[0];
        const w = expectedWords(dt, type, REASON);
        expect.soft(m.Subject, `${type} ${dt}: the subject`).toBe(w.subject);
        expect.soft(m.TextBody, `${type} ${dt}: the body`).toBe(w.body);
        expect.soft(typeof m.HtmlBody === 'string' && textOfHtml(m.HtmlBody), `${type} ${dt}: the HTML body reads the same (both sides squeezed, nh-373-mail.2)`).toBe(squeeze(w.body));
        expect.soft(m.From, `${type} ${dt}: From is the company's name at POSTMARK_SENDER_EMAIL (child lock nh-403.1)`).toBe(`"${COMPANY[A]}" <${SENDER}>`);
        expect.soft([...new Set(r.dynamo.map((c) => c.input?.TableName))].filter((t) => t !== TENANTS), `${type} ${dt}: only the core-people table is read or written, the company's card aside`).toEqual([TABLE]);
        expect.soft([...new Set(r.dynamo.filter((c) => c.input?.TableName === TENANTS).map((c) => `${c.op} ${JSON.stringify(c.input?.Key)}`))], `${type} ${dt}: from the company list, its own company's card only, by GetItem`).toEqual([`GetItem ${JSON.stringify({ pk: { S: `TENANT#${A}` }, sk: { S: 'PROFILE' } })}`]);
        expect.soft(VALUES.filter((v) => readable(m).includes(v)), `${type} ${dt}: no value, last-4, name change, date or file name in the email`).toEqual([]);
        expect.soft([MAIL.me, PERSONAL, SUB.me, SUB.hr, 'Naledi Sithole'].filter((v) => readable(m).includes(v)), `${type} ${dt}: no address, sign-in id or decider in the words`).toEqual([]);
        expect.soft([MAIL.me, PERSONAL].filter((v) => JSON.stringify(r.attempts.map((a) => a.message)).toLowerCase().includes(v.toLowerCase())), `${type} ${dt}: TEST_ADDRESS: the employee's addresses are nowhere in the message (To, Cc, Bcc, ReplyTo, Headers, any field)`).toEqual([]);
      }
    }
    // Iggie's bank lines, word for word, once more as written in the spec (a copy kept apart from the helper).
    expect(BANK_LINES.created).toBe("We've received your request to change your bank account. HR will check it and let you know. Until then, your pay still goes to your current account. If you didn't ask for this, tell HR straight away.");
    // The reason: HTML in it is escaped in the HTML body, control characters go, 500 characters at most.
    const cases: [string, string, string][] = [
      ['HTML in the reason', '<b>Proof</b> & "letter" isn\'t clear', '<b>Proof</b> & "letter" isn\'t clear'],
      ['control characters', 'Letter\u0000 is\u0007 blurred\u001b', 'Letter is blurred'],
      ['a line break and a tab', 'Wrong\nbank\tletter', 'Wrongbankletter'],
      ['600 characters', 'a'.repeat(600), 'a'.repeat(500)],
      ['a script', '<script>alert(1)</script>', '<script>alert(1)</script>'],
      ['entities typed by HR', 'Tom &amp; Jerry &lt;b&gt; &#39;x&#39;', 'Tom &amp; Jerry &lt;b&gt; &#39;x&#39;'],
    ];
    for (const type of ['bank_account', 'tax_number'] as Type[]) {
      for (const [what, given, shown] of cases) {
        const r = run(ev('request.declined', type), rowsFor('request.declined', type, {}, given));
        seen.push(r);
        const m = r.mails[0];
        expect.soft(m?.TextBody, `${type}, ${what}: the body holds the reason as cleaned`).toBe(expectedWords('request.declined', type, shown).body);
        expect.soft(textOfHtml(String(m?.HtmlBody ?? '')), `${type}, ${what}: the HTML body reads the same (both sides squeezed, nh-373-mail.2)`).toBe(squeeze(expectedWords('request.declined', type, shown).body));
        if (/[<>&"]/.test(shown)) expect.soft(String(m?.HtmlBody ?? '').includes(shown), `${type}, ${what}: the reason is escaped in the HTML body`).toBe(false);
        // T-373M.4: HR's quotes are escaped too (& < > " and '), so the reason is safe wherever the HTML puts it.
        if (what === 'HTML in the reason') expect.soft(['"letter"', "isn't clear"].filter((x) => String(m?.HtmlBody ?? '').includes(x)), `${type}, ${what}: HR's " and ' are escaped in the HTML body`).toEqual([]);
        expect.soft(/<script/i.test(String(m?.HtmlBody ?? '')), `${type}, ${what}: no script tag in the HTML body`).toBe(false);
      }
    }
    // Log lines: the outcome and ids only (D-373.18 for this Lambda), across every run above.
    const lines = seen.flatMap((r) => r.logs).join('\n');
    expect.soft(seen.every((r) => r.logs.length > 0), 'every run logs a line').toBe(true);
    expect.soft([...VALUES, MAIL.me, PERSONAL, TEST_EMAIL, SENDER, SUB.me, SUB.hr, 'Naledi Sithole', REASON, 'blurred', 'Proof', 'a'.repeat(50), 'Thandi', 'Mokoena'].filter((v) => lines.includes(v)), 'no value, address, name, reason or sign-in id in any log line').toEqual([]);
    expect.soft(seen.filter((r) => !logged(r, 'REQUEST_EMAIL_SENT')).length, 'each sent email logs REQUEST_EMAIL_SENT').toBe(0);
    expect.soft(atInLogs(seen), 'no @ in any log line').toEqual([]);
    expect.soft(seen.flatMap(sentTo).filter((a) => JSON.stringify(a) !== JSON.stringify([TEST_EMAIL])), 'TEST_ADDRESS: every message carries the test address and no other (From aside)').toEqual([]);
  });

  test('AC-B3 reader (child lock nh-373-mail.2, NH-437 AC-1): the HTML reader AC-B3 uses reads what a person sees: a block tag or <br> is a space, an inline tag is nothing, the named set and numeric escapes are put back in one pass, every run of spaces, line breaks and no-break spaces is one space; it still tells different words apart', async () => {
    once();
    // Fixed inputs: the reader and the squeeze together, the same function AC-B3 calls.
    const reads: [string, string, string][] = [
      ['two paragraphs', '<p>One.</p><p>Two.</p>', 'One. Two.'],
      ['a line break tag', 'One.<br>Two.', 'One. Two.'],
      ['a closed line break tag', 'One.<br />Two.', 'One. Two.'],
      ['a paragraph with attributes, then a div', '<p class="x">One.</p><div>Two.</div>', 'One. Two.'],
      ['list items', '<ul><li>One</li><li>Two</li></ul>', 'One Two'],
      ['a heading then a paragraph', '<h1>Title</h1><p>Text</p>', 'Title Text'],
      ['a right quote and a no-break space', '<p>It&rsquo;s&nbsp;here</p>', 'It\u2019s here'],
      ['the other named quotes and dashes', '&lsquo;a&rsquo; &ldquo;b&rdquo; c&ndash;d e&mdash;f g&hellip;', '\u2018a\u2019 \u201cb\u201d c\u2013d e\u2014f g\u2026'],
      ['one paragraph', '<p>a</p>', 'a'],
      ['an inline tag adds no space', '<b>x</b>y', 'xy'],
      ['a tag whose name only starts like a block tag', '<pre>x</pre><param>y', 'xy'],
      ['the five old names', '&lt;b&gt; &quot;q&quot; &apos;a&apos; &amp;', '<b> "q" \'a\' &'],
      ['decimal and hex escapes', '&#39;x&#039; &#x27;y&#X27;', "'x' 'y'"],
      ['one pass only', '&amp;lt;b&amp;gt; &amp;nbsp;', '&lt;b&gt; &nbsp;'],
      ['an escaped tag is text, not a tag', '&lt;p&gt;One.&lt;/p&gt;Two.', '<p>One.</p>Two.'],
      ['a name outside the set stays as written', 'a&copy;b &zzz; c', 'a&copy;b &zzz; c'],
      ['runs of spaces, tabs and line breaks', '  <p>One.\n\n\tTwo.   Three.</p>  ', 'One. Two. Three.'],
      ['a no-break space next to spaces', '<p>a &nbsp; b</p>', 'a b'],
    ];
    for (const [what, html, text] of reads) expect.soft(textOfHtml(html), `the reader: ${what}`).toBe(text);
    // The squeeze on the other side: the same runs become one space, no-break spaces included.
    expect.soft(squeeze(' One.\n Two.\u00a0\u00a0Three. '), 'squeeze: runs of \\s (U+00A0 included) are one space, ends trimmed').toBe('One. Two. Three.');
    // It is not loosened: different words, a dropped word, a moved space inside a word and a raw tag still read differently.
    const body = expectedWords('request.created', 'tax_number').body;
    expect.soft(textOfHtml(`<p>${body}</p>`), 'the right words in one paragraph read the same').toBe(squeeze(body));
    expect.soft(textOfHtml(`<p>${body.replace('HR', 'Payroll')}</p>`) === squeeze(body), 'different words do not read the same').toBe(false);
    expect.soft(textOfHtml(`<p>${body.replace(' straight away', '')}</p>`) === squeeze(body), 'a dropped word does not read the same').toBe(false);
    expect.soft(textOfHtml(`<p>${body.replace('request', 're quest')}</p>`) === squeeze(body), 'a space inside a word does not read the same').toBe(false);
    expect.soft(textOfHtml('<p>One.</p><p>Two.</p>') === 'One.Two.', 'two paragraphs do not run together').toBe(false);
  });

  test('AC-B4 Recipient and switch: TEST_ADDRESS sends only to the robot test address, with no other address in any recipient field; EMPLOYEE sends to the PROFILE\'s work_email only, never personal_email; no or a broken work_email is NO_EMAIL in both modes; a missing or unknown mode, or a test address that is not a robot one, stops the Lambda at start with no read, no marker and no send; a request or PROFILE of another company than the event\'s sends nothing', async () => {
    once(); T(6);
    // TEST_ADDRESS: the robot address only, whoever the person is.
    for (const dt of DETAIL_TYPES) {
      const r = run(ev(dt, 'tax_number'), rowsFor(dt, 'tax_number'));
      expect.soft(r.mails.map((m) => m.To), `TEST_ADDRESS ${dt}: only the test address (${say(r)})`).toEqual([TEST_EMAIL]);
      expect.soft(sentTo(r), `TEST_ADDRESS ${dt}: no other address in To, Cc, Bcc, ReplyTo, Headers or any field`).toEqual([[TEST_EMAIL]]);
      expect.soft(atInLogs([r]), `TEST_ADDRESS ${dt}: no @ in any log line`).toEqual([]);
    }
    // EMPLOYEE: the sign-in email on the PROFILE, never the personal one.
    for (const dt of DETAIL_TYPES) {
      const r = run(ev(dt, 'id_number'), rowsFor(dt, 'id_number'), { env: EMPLOYEE_ENV });
      expect.soft(r.mails.map((m) => m.To), `EMPLOYEE ${dt}: the PROFILE's work_email (${say(r)})`).toEqual([MAIL.me]);
      expect.soft(JSON.stringify(r.mails).includes(PERSONAL), `EMPLOYEE ${dt}: never the personal email`).toBe(false);
      expect.soft(sentTo(r), `EMPLOYEE ${dt}: the work_email and no other address in To, Cc, Bcc, ReplyTo, Headers or any field`).toEqual([[MAIL.me.toLowerCase()]]);
      expect.soft(atInLogs([r]), `EMPLOYEE ${dt}: no @ in any log line`).toEqual([]);
    }
    const robot = 'thandi.robot@blackhole.postmarkapp.com';
    const rr = run(ev('request.created'), [profileWith({ work_email: robot }), ...world(req(ME, 1, 'bank_account', 'OPEN')).filter((x) => (x as any).sk?.S !== 'PROFILE')], { env: EMPLOYEE_ENV });
    expect.soft(rr.mails.map((m) => m.To), 'EMPLOYEE, a robot employee: their own (blackhole) address').toEqual([robot]);
    expect.soft(sentTo(rr), 'EMPLOYEE, a robot employee: that address and no other').toEqual([[robot]]);
    // No work_email, or one that is broken: NO_EMAIL, no marker, no send, in both modes.
    const withoutProfile = (rows: Row[]) => rows.filter((x) => (x as any).sk?.S !== 'PROFILE');
    for (const [what, wm] of [['no work_email', null], ['an empty one', ''], ['two @', 'a@b@sunbirdbakery.example'], ['a space', 'thandi mokoena@sunbirdbakery.example'], ['a line break', 'thandi@sunbirdbakery.example\nBcc: x@evil.example']] as const) {
      for (const [mode, env] of [['TEST_ADDRESS', {}], ['EMPLOYEE', EMPLOYEE_ENV]] as const) {
        const rows = [profileWith({ work_email: wm, extra: { personal_email: PERSONAL } }), ...withoutProfile(rowsFor('request.created', 'bank_account'))];
        const r = run(ev('request.created'), rows, { env });
        expect.soft(noSend(r), `${mode}, ${what}: nothing written or sent (${say(r)})`).toEqual([0, 0]);
        expect.soft(logged(r, 'NO_EMAIL'), `${mode}, ${what}: NO_EMAIL logged`).toBe(true);
        expect.soft(atInLogs([r]), `${mode}, ${what}: no @ in any log line`).toEqual([]);
      }
    }
    // The mode and the test address are checked at start.
    const badStart: [string, Record<string, string | undefined>][] = [
      ['no mode', { PERSON_REQUEST_EMAIL_MODE: undefined }], ['an empty mode', { PERSON_REQUEST_EMAIL_MODE: '' }], ['mode REAL', { PERSON_REQUEST_EMAIL_MODE: 'REAL' }],
      ['mode employee (lower case)', { PERSON_REQUEST_EMAIL_MODE: 'employee' }], ['mode HIRING_MANAGER', { PERSON_REQUEST_EMAIL_MODE: 'HIRING_MANAGER' }],
      ['no test address', { PERSON_REQUEST_TEST_EMAIL: undefined }], ['a real test address', { PERSON_REQUEST_TEST_EMAIL: 'iggie@obsydiantechnologies.com' }],
      ['a look-alike test address', { PERSON_REQUEST_TEST_EMAIL: 'x@blackhole.postmarkapp.com.example.org' }], ['another look-alike', { PERSON_REQUEST_TEST_EMAIL: 'blackhole.postmarkapp.com@example.org' }],
    ];
    for (const [what, env] of badStart) {
      const l = load(env);
      expect.soft(Boolean(l.error) && !l.loaded, `${what}: the Lambda does not start (${JSON.stringify(l.error ?? l.loaded)})`).toBe(true);
      for (const extra of [{}, EMPLOYEE_ENV]) {
        const r = run(ev('request.created'), rowsFor('request.created', 'bank_account'), { env: { ...extra, ...env } });
        expect.soft(quiet(r), `${what}: nothing read, written or sent (${say(r)})`).toEqual([0, 0, 0]);
      }
    }
    const good = load({});
    expect.soft([good.loaded, good.error ?? null], 'with good settings it starts').toEqual([true, null]);
    // Another company.
    const asB = run(ev('request.created', 'bank_account', { tenant: B }), rowsFor('request.created', 'bank_account'));
    expect.soft(noSend(asB), `the event names company B, the request is company A's: nothing written or sent (${say(asB)})`).toEqual([0, 0]);
    const reqOfB = run(ev('request.created'), world(req(ME, 1, 'bank_account', 'OPEN', { tenant_id: B })));
    expect.soft(noSend(reqOfB), `the request item says company B under company A's key: nothing written or sent (${say(reqOfB)})`).toEqual([0, 0]);
    const profileOfB = run(ev('request.created'), [profileWith({ tenant: B }), ...withoutProfile(rowsFor('request.created', 'bank_account'))]);
    expect.soft(noSend(profileOfB), `the PROFILE says company B: nothing written or sent (${say(profileOfB)})`).toEqual([0, 0]);
    const otherPerson = run(ev('request.created', 'bank_account', { person: OTHER.id }), rowsFor('request.created', 'bank_account'));
    expect.soft(noSend(otherPerson), `the event names another person of company A: nothing written or sent (${say(otherPerson)})`).toEqual([0, 0]);
    for (const [what, o] of [['a malformed company', { tenant: 'ten_' }], ['a company with a #', { tenant: `${A}#PERSON#x` }], ['a person id with a #', { person: `${ME.id}#REQ` }], ['no request id', { request: '' }]] as const) {
      const r = run(ev('request.created', 'bank_account', o), rowsFor('request.created', 'bank_account'));
      expect.soft(noSend(r), `${what}: nothing written or sent (${say(r)})`).toEqual([0, 0]);
    }
  });
});

// ---------------------------------------------------------------- AC-B5 infra, package, code (files only)

test.describe('NH-373 step B: role, rule, queue, alarm, package (reads files, at 1280)', () => {
  test('AC-B5 Infra: the role holds exactly D-373.25\'s lines (GetItem, Query, UpdateItem on the table; the key through DynamoDB; SendMessage on its own failure queue; logs; X-Ray); the function\'s settings; TEST_ADDRESS on dev and prod; the failure queue and the alarm on SEND_FAILED and SEND_UNKNOWN in the card\'s own file, made and with actions; a package-lock.json; no id_number or account_number key in the code; the declaration, the pins and permission checks', () => {
    once(); T(10);
    const all = blocks(tfFiles(), 'resource');
    const S = (b: Block | undefined) => stripComments(b?.body ?? '');
    const fn = all.find((b) => b.labels[0] === 'aws_lambda_function' && /function_name\s*=\s*"sendPersonRequestEmail"/.test(S(b)));
    expect(fn, 'one function named sendPersonRequestEmail').toBeTruthy();
    expect.soft(all.filter((b) => b.labels[0] === 'aws_lambda_function' && /function_name\s*=\s*"sendPersonRequestEmail"/.test(S(b))).length, 'exactly one').toBe(1);
    const fb = S(fn);
    const label = /role\s*=\s*aws_iam_role\.([\w-]+)\.arn/.exec(fb)?.[1] ?? '';
    expect.soft([/runtime\s*=\s*"nodejs22\.x"/.test(fb), /handler\s*=\s*"index\.handler"/.test(fb), /log_format\s*=\s*"JSON"/.test(fb), /log_group\s*=\s*("\/aws\/lambda\/sendPersonRequestEmail"|aws_cloudwatch_log_group\.send_person_request_email\.name)/.test(fb), /ignore_changes\s*=\s*\[\s*filename\s*,\s*source_code_hash\s*\]/.test(fb), /reserved_concurrent_executions/.test(fb)], 'Node 22, index.handler, JSON logs in its own group, placeholder code ignored, no reserved concurrency').toEqual([true, true, true, true, true, false]);
    expect.soft(all.filter((b) => b.labels[0] === 'aws_lambda_function' && new RegExp(`aws_iam_role\\.${label}\\.arn`).test(S(b))).length, 'no other function uses its role').toBe(1);
    expect.soft(new RegExp('name\\s*=\\s*"naleko-sendPersonRequestEmail-role"').test(S(all.find((b) => b.labels[0] === 'aws_iam_role' && b.labels[1] === label))), 'its role is naleko-sendPersonRequestEmail-role').toBe(true);
    const cw = stripComments(readFileSync(join(REPO, 'infra', 'cloudwatch.tf'), 'utf8'));
    // Its log group is made once (T-373M.10): on the list in cloudwatch.tf as every Lambda's is, or (D-373B.17's list) as
    // aws_cloudwatch_log_group.send_person_request_email in the card's own file; never both (the second create fails the apply).
    const onList = cw.match(/"\/aws\/lambda\/sendPersonRequestEmail"/g)?.length ?? 0;
    const groups = all.filter((b) => b.labels[0] === 'aws_cloudwatch_log_group' && /"\/aws\/lambda\/sendPersonRequestEmail"/.test(S(b)));
    const own = groups.length === 1 && groups[0]!.labels[1] === 'send_person_request_email' && relative(REPO, groups[0]!.file) === 'infra/person-request-email.tf';
    expect.soft([onList, groups.length], 'its log group is made exactly once').toEqual(own ? [0, 1] : [1, 0]);
    // Settings (D-373.25; child lock nh-403.1: the company list, for the company's name).
    const vars = /variables\s*=\s*\{([\s\S]*?)\n\s*\}/.exec(fb)?.[1] ?? '';
    const setting = (k: string) => new RegExp(`(?:^|\\n)\\s*${k}\\s*=\\s*([^\\n]+)`).exec(vars)?.[1]?.trim();
    expect.soft([...vars.matchAll(/(?:^|\n)\s*([A-Z][A-Z0-9_]*)\s*=/g)].map((m) => m[1]).sort(), 'exactly its six settings').toEqual(['CORE_PEOPLE_TABLE', 'PERSON_REQUEST_EMAIL_MODE', 'PERSON_REQUEST_TEST_EMAIL', 'POSTMARK_API_TOKEN', 'POSTMARK_SENDER_EMAIL', NH403_SETTING]);
    expect.soft(setting(NH403_SETTING), 'TENANTS_TABLE is the company list\'s name').toBe('aws_dynamodb_table.tenants.name');
    expect.soft(setting('CORE_PEOPLE_TABLE'), 'CORE_PEOPLE_TABLE is the table\'s name').toBe('aws_dynamodb_table.core_people.name');
    expect.soft(/^"[a-z0-9._+-]+@blackhole\.postmarkapp\.com"$/.test(setting('PERSON_REQUEST_TEST_EMAIL') ?? ''), `PERSON_REQUEST_TEST_EMAIL is a blackhole address (${setting('PERSON_REQUEST_TEST_EMAIL')})`).toBe(true);
    const sne = S(all.find((b) => b.labels[0] === 'aws_lambda_function' && /function_name\s*=\s*"sendNotificationEmail"/.test(S(b))));
    for (const k of ['POSTMARK_API_TOKEN', 'POSTMARK_SENDER_EMAIL']) expect.soft(setting(k), `${k} as sendNotificationEmail has it`).toBe(new RegExp(`(?:^|\\n)\\s*${k}\\s*=\\s*([^\\n]+)`).exec(sne)?.[1]?.trim());
    // The mode: TEST_ADDRESS on dev and prod until Iggie says yes (D-373.24).
    const modeExpr = setting('PERSON_REQUEST_EMAIL_MODE') ?? '';
    const varName = /^var\.(\w+)$/.exec(modeExpr)?.[1];
    const tfText = tfFiles().map((f) => readFileSync(f, 'utf8')).join('\n');
    const varBody = varName ? new RegExp(`variable\\s+"${varName}"\\s*\\{([\\s\\S]*?)\\n\\}`).exec(stripComments(tfText))?.[1] ?? '' : '';
    expect.soft(modeExpr === '"TEST_ADDRESS"' || /default\s*=\s*"TEST_ADDRESS"/.test(varBody), `the mode is TEST_ADDRESS by default (${modeExpr})`).toBe(true);
    if (varName) expect.soft([...(/contains\(\s*\[([^\]]*)\]/.exec(varBody)?.[1] ?? '').matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort(), 'the setting takes only TEST_ADDRESS or EMPLOYEE').toEqual(['EMPLOYEE', 'TEST_ADDRESS']);
    const tfvars = ['infra/env', 'infra'].flatMap((d) => (existsSync(join(REPO, d)) ? readdirSync(join(REPO, d)).filter((f) => /\.tfvars(\.json)?$/.test(f)).map((f) => join(REPO, d, f)) : []));
    for (const f of tfvars) if (varName) expect.soft(new RegExp(`${varName}"?\\s*[=:]\\s*"EMPLOYEE"`).test(readFileSync(f, 'utf8')), `${relative(REPO, f)} does not set EMPLOYEE`).toBe(false);
    for (const wf of readdirSync(join(REPO, '.github', 'workflows'))) {
      const t = readFileSync(join(REPO, '.github', 'workflows', wf), 'utf8');
      expect.soft(/person_request_email_mode\s*[=:]\s*["']?EMPLOYEE|PERSON_REQUEST_EMAIL_MODE\s*[:=]\s*["']?EMPLOYEE/i.test(t), `${wf} does not set EMPLOYEE`).toBe(false);
    }
    // The role, exactly (pins.mjs iam prints each line as the declaration holds it).
    const iam = JSON.parse(spawnSync(process.execPath, [join(__dirname, 'support', 'pins', 'pins.mjs'), 'iam', '--root', REPO], { cwd: REPO, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }).stdout || '{"owners":{}}');
    const owners = Object.keys(iam.owners).filter((k) => /aws_iam_role_policy(_attachment)?\.|aws_iam_policy_attachment\./.test(k) && (iam.owners[k].lines ?? []).some((l: string) => new RegExp(`aws_iam_role\\.${label}\\.(name|id)`).test(l)));
    expect(owners, 'one inline policy on the role, no attachment').toEqual([`infra/aws_iam_role_policy.${label}`]);
    const lines = (iam.owners[owners[0]!].lines ?? []).filter((l: string) => /^(Allow|Deny) /.test(l) && !isNh403Grant(l, label)).sort(); // child lock nh-403.1: its one GetItem line on the company list (nh-403 AC-9)
    const queue = /^Allow sqs:SendMessage aws_sqs_queue\.([\w-]+)\.arn null$/.exec(lines.find((l: string) => l.startsWith('Allow sqs:')) ?? '')?.[1] ?? '';
    const TBL = 'aws_dynamodb_table.core_people.arn';
    const KEY = 'module.kms_pii.key_arn';
    const VIA = (ctx: boolean) => (ctx ? '{"StringEquals":{"kms:EncryptionContext:aws:dynamodb:tableName":"aws_dynamodb_table.core_people.name","kms:ViaService":"dynamodb.${var.aws_region}.amazonaws.com"}}' : '{"StringEquals":{"kms:ViaService":"dynamodb.${var.aws_region}.amazonaws.com"}}');
    // Child lock nh-373-mail.3 (NH-436 step A, D-436.1): the three table lines are step B's (no condition) or, exactly, NH-436 step A's narrowed
    // ones as pins.mjs prints them (reads on a person's partition; UpdateItem on the nine names, a person's partition, nothing returned).
    // nh-436-a.spec.ts AC-A1 judges the narrowed form itself; nothing else of the role may change.
    const R436 = '{"ForAllValues:StringLike":{"dynamodb:LeadingKeys":["TENANT#*#PERSON#*"]}}';
    const W436 = '{"ForAllValues:StringEquals":{"dynamodb:Attributes":["pk","sk","tenant_id","msg_created","msg_created_at","msg_created_id","msg_decided","msg_decided_at","msg_decided_id"]},"ForAllValues:StringLike":{"dynamodb:LeadingKeys":["TENANT#*#PERSON#*"]},"Null":{"dynamodb:Attributes":"false"},"StringEqualsIfExists":{"dynamodb:ReturnValues":["NONE"]}}';
    const narrowed = lines.some((l: string) => l.startsWith('Allow dynamodb:UpdateItem ') && !l.endsWith(' null'));
    const exact = (ctx: boolean) => [
      ...(narrowed ? [`Allow dynamodb:GetItem ${TBL} ${R436}`, `Allow dynamodb:Query ${TBL} ${R436}`, `Allow dynamodb:UpdateItem ${TBL} ${W436}`] : [`Allow dynamodb:GetItem ${TBL} null`, `Allow dynamodb:Query ${TBL} null`, `Allow dynamodb:UpdateItem ${TBL} null`]),
      ...['Decrypt', 'DescribeKey', 'GenerateDataKey'].map((a) => `Allow kms:${a} ${KEY} ${VIA(ctx)}`),
      ...['CreateLogStream', 'PutLogEvents'].map((a) => `Allow logs:${a} arn:aws:logs:\${var.aws_region}:\${var.aws_account_id}:log-group:/aws/lambda/sendPersonRequestEmail:* null`),
      `Allow sqs:SendMessage aws_sqs_queue.${queue}.arn null`, 'Allow xray:PutTelemetryRecords * null', 'Allow xray:PutTraceSegments * null',
    ].sort();
    const withGroup = (ctx: boolean) => [...exact(ctx), `Allow logs:CreateLogGroup arn:aws:logs:\${var.aws_region}:\${var.aws_account_id}:log-group:/aws/lambda/sendPersonRequestEmail:* null`].sort();
    expect.soft([exact(true), exact(false), withGroup(true), withGroup(false)].some((x) => JSON.stringify(x) === JSON.stringify(lines)), `exactly D-373.25's lines:\n${lines.join('\n')}`).toBe(true);
    // The failure queue is the function's own: where a failed run goes, in the card's own file, not in the alarms module.
    expect(queue, 'the role may send to a queue').not.toBe('');
    const q = all.find((b) => b.labels[0] === 'aws_sqs_queue' && b.labels[1] === queue);
    expect.soft(q?.file && relative(REPO, q.file).startsWith('infra/') && !relative(REPO, q.file).startsWith('infra/modules/'), 'the queue is in the infra root').toBe(true);
    const invoke = all.filter((b) => b.labels[0] === 'aws_lambda_function_event_invoke_config' && new RegExp(`aws_lambda_function\\.${fn!.labels[1]}\\.`).test(S(b)));
    const onFailure = invoke.some((b) => new RegExp(`on_failure\\s*\\{\\s*destination\\s*=\\s*aws_sqs_queue\\.${queue}\\.arn`).test(S(b))) || new RegExp(`dead_letter_config\\s*\\{\\s*target_arn\\s*=\\s*aws_sqs_queue\\.${queue}\\.arn`).test(fb);
    expect.soft(onFailure, 'a failed run is kept in that queue (on_failure destination or dead_letter_config)').toBe(true);
    // The alarm on SEND_FAILED and SEND_UNKNOWN (D-373.22), in the card's own file (D-373B.17).
    const filters = all.filter((b) => b.labels[0] === 'aws_cloudwatch_log_metric_filter' && /log_group_name\s*=\s*"\/aws\/lambda\/sendPersonRequestEmail"/.test(S(b)));
    const patterns = filters.map((b) => /pattern\s*=\s*"([^"\n]*)"/.exec(S(b))?.[1] ?? '').join(' ');
    expect.soft(['SEND_FAILED', 'SEND_UNKNOWN'].filter((w) => !patterns.includes(w)), `the log filters name SEND_FAILED and SEND_UNKNOWN (${patterns})`).toEqual([]);
    for (const f of filters) {
      const name = /metric_transformation\s*\{[\s\S]*?name\s*=\s*"([^"]+)"/.exec(S(f))?.[1];
      const alarms = all.filter((b) => b.labels[0] === 'aws_cloudwatch_metric_alarm' && new RegExp(`metric_name\\s*=\\s*"${name}"`).test(S(b)));
      expect.soft(alarms.length, `an alarm on the metric ${name}`).toBeGreaterThan(0);
      // Lock check round 1, F-5: the alarm is made and tells someone: no count = 0, no empty for_each, actions not switched off,
      // alarm_actions not empty (the HM email's alarm names module.alarms[*].sns_topic_arn).
      const live = alarms.filter((b) => {
        const t = S(b);
        return !/(?:^|\n)\s*count\s*=\s*0\s*(?:\n|$)/.test(t) && !/(?:^|\n)\s*for_each\s*=\s*(?:\[\s*\]|\{\s*\}|toset\(\s*\[\s*\]\s*\))/.test(t)
          && !/(?:^|\n)\s*actions_enabled\s*=\s*false\b/.test(t) && /(?:^|\n)\s*alarm_actions\s*=\s*(?!\[\s*\])\S/.test(t);
      });
      expect.soft(live.map((b) => b.labels[1]), `an alarm on the metric ${name} that is made and tells someone (no count = 0, actions on, alarm_actions not empty)`).not.toEqual([]);
    }
    const mine = new RegExp(`sendPersonRequestEmail|aws_lambda_function\\.${fn!.labels[1]}\\b|aws_sqs_queue\\.${queue}\\b`);
    expect.soft(tfFiles(join(REPO, 'infra', 'modules')).filter((f) => mine.test(readFileSync(f, 'utf8'))).map((f) => relative(REPO, f)), 'nothing of the card in infra/modules').toEqual([]);
    expect.soft(stripComments(withoutNh403KmsLines(readFileSync(join(REPO, 'infra', 'kms.tf'), 'utf8'))).includes(label), 'kms.tf does not name the role but for NH-403\'s one read-list line (the other key lines are on the role, D-373.25)').toBe(false);
    // The package: postmark with its lock file (LESSONS 4 Dec), an ES module, only the SDK, postmark, node: and ../shared.
    const pkg = existsSync(join(LAMBDA_DIR, 'package.json')) ? JSON.parse(readFileSync(join(LAMBDA_DIR, 'package.json'), 'utf8')) : {};
    const lock = existsSync(join(LAMBDA_DIR, 'package-lock.json')) ? JSON.parse(readFileSync(join(LAMBDA_DIR, 'package-lock.json'), 'utf8')) : {};
    expect.soft([pkg.type, Object.keys(pkg.dependencies ?? {})], 'package.json: an ES module that needs postmark only').toEqual(['module', ['postmark']]);
    expect.soft(Boolean(lock.packages?.['node_modules/postmark']?.version) && lock.packages?.['']?.dependencies?.postmark === pkg.dependencies?.postmark, 'package-lock.json locks postmark').toBe(true);
    const files = existsSync(LAMBDA_DIR) ? readdirSync(LAMBDA_DIR).filter((f) => /\.(m?js|cjs)$/.test(f)) : [];
    expect(files, 'the handler file').toContain('index.mjs');
    const src = files.map((f) => readFileSync(join(LAMBDA_DIR, f), 'utf8')).join('\n');
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
    const imports = [...code.matchAll(/\bfrom\s+['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1] ?? m[2]!);
    expect.soft(imports.filter((i) => !/^@aws-sdk\/(client-dynamodb|util-dynamodb|lib-dynamodb)$/.test(i) && i !== 'postmark' && !/^node:/.test(i) && !/^\.\.\/shared\/[\w-]+\.mjs$/.test(i)), 'it imports only DynamoDB, postmark, node: and ../shared').toEqual([]);
    expect.soft(/id_number|account_number/.test(src), 'its own files name no id_number or account_number key (D-373B.15)').toBe(false);
    expect.soft(/bedrock|textract|anthropic|openai/i.test(code), 'no AI client').toBe(false);
    expect.soft(imports.some((m) => /ai-guard/.test(m)), 'no AI guard import (rec-10 AC-8 pins the files that import it; the test-address check is kept in the file, as companyReplyAddress does)').toBe(false);
    // The declaration (LOCK-PINS), the permission check and the pins check.
    const allowFile = join(__dirname, 'allow', 'nh-373-mail.json');
    expect(existsSync(allowFile), 'allow/nh-373-mail.json').toBe(true);
    const allow = JSON.parse(readFileSync(allowFile, 'utf8'));
    expect.soft(allow.card, 'it is this card\'s declaration').toBe('nh-373-mail');
    const declared = new Set((allow.iam ?? []).filter((l: any) => l.role === `infra/aws_iam_role_policy.${label}`).map((l: any) => l.line));
    // Child lock nh-373-mail.3: NH-436 step A's narrowed table lines are declared in its own file, allow/nh-436-a.json (LOCK-PINS: one card, one file).
    const file436 = join(__dirname, 'allow', 'nh-436-a.json');
    const allow436 = existsSync(file436) ? JSON.parse(readFileSync(file436, 'utf8')) : {};
    if (allow436.card === 'nh-436-a') for (const l of (allow436.iam ?? []).filter((x: any) => x.role === `infra/aws_iam_role_policy.${label}` && /^Allow dynamodb:/.test(x.line))) declared.add(l.line);
    expect.soft(lines.filter((l: string) => !declared.has(l)), 'every line of the role is declared').toEqual([]);
    const perm = spawnSync('python3', [join(REPO, 'scripts', 'ci', 'check-permissions.py')], { cwd: REPO, encoding: 'utf8', timeout: 150_000 });
    const out = `${perm.stdout}${perm.stderr}`;
    expect.soft(perm.status, `check-permissions.py exits 0 (${out.slice(-400)})`).toBe(0);
    expect.soft(out.split('\n').filter((l) => /^(MISSING|key missing)/i.test(l) && l.includes(FN)), 'no missing right for the new function').toEqual([]);
    const pins = runPinsCheck(REPO);
    expect.soft(pins.status, pinsMessage(pins)).toBe(0);
    expect.soft(existsSync(HANDLER), 'the handler is lambda/sendPersonRequestEmail/index.mjs').toBe(true);
  });
});

// ---------------------------------------------------------------- AC-B6 On pepla-dev (judged after merge)

test('AC-B6 @pepla-dev One request on dev gets exactly one email: E2E_EMP sends a tax number request; within 3 minutes its request item holds msg_created = SENT with a message id; HR declines it and msg_decided becomes SENT too; the function\'s log holds one REQUEST_EMAIL_SENT line for each message and no value', async ({ page, signIn, hr, employee }, testInfo) => {
  test.skip(!ON_DEV, 'Runs on pepla-dev only: the other criteria hold the rest before merge.');
  test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once, at one width.');
  test.setTimeout(12 * 60_000);
  const envText = readFileSync(join(__dirname, '..', '..', 'src', 'environments', 'environment.ts'), 'utf8');
  const api = /employeesApiUrl\s*:\s*['"]([^'"]+)['"]/.exec(envText)?.[1]?.replace(/\/+$/, '');
  expect(api, 'environment.ts names employeesApiUrl').toBeTruthy();
  const tokenOf = async (login: { email: string; password: string }): Promise<string> => {
    let token = '';
    const listen = async (r: import('@playwright/test').Response) => {
      if (!/cognito-idp\.[a-z0-9-]+\.amazonaws\.com/.test(r.url()) || r.request().method() !== 'POST') return;
      try { const b = (await r.json()) as { AuthenticationResult?: { IdToken?: string } }; if (b.AuthenticationResult?.IdToken) token = b.AuthenticationResult.IdToken; } catch { /* not JSON */ }
    };
    page.on('response', listen);
    await forgetSignIn(page);
    await signIn.open();
    await signIn.signInAs(login);
    await expect.poll(() => token, { message: `Cognito hands ${login.email.split('@')[0]} an ID token`, timeout: 30_000 }).not.toBe('');
    page.off('response', listen);
    return token;
  };
  const send = async (method: 'GET' | 'POST', path: string, t: string, data?: unknown) => {
    const r = await page.request.fetch(`${api}${path}`, { method, headers: { Authorization: `Bearer ${t}`, ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) }, ...(data === undefined ? {} : { data }) });
    const text = await r.text().catch(() => '');
    let body: any = null; try { body = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status(), body, text };
  };
  const aws = (...args: string[]) => {
    const r = spawnSync('aws', [...args, '--output', 'json'], { encoding: 'utf8', timeout: 120_000, env: process.env, maxBuffer: 64 * 1024 * 1024 });
    return { ok: r.status === 0, out: r.stdout ? (() => { try { return JSON.parse(r.stdout); } catch { return r.stdout; } })() : null, err: String(r.stderr ?? '').slice(-400) };
  };
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==', 'base64');
  const began = Date.now();
  const e = await tokenOf(employee);
  // A tax request left waiting by a cut-off run is cancelled first (step A's AC-12 does the same), so this run can send one.
  const mine0 = await send('GET', '/v1/me/requests', e);
  expect(mine0.status, `the employee reads their requests (${mine0.text.slice(0, 200)})`).toBe(200);
  for (const left of ((mine0.body?.requests ?? []) as any[]).filter((x) => x.request_type === 'tax_number' && x.status === 'waiting')) {
    expect((await send('POST', `/v1/me/requests/${left.request_id}/cancel`, e, {})).status, 'a tax request left waiting is cancelled').toBe(200);
  }
  const link = await send('POST', '/v1/me/requests/proof-link', e, { request_type: 'tax_number', fileName: 'nh373-mail-dev-proof.png', contentType: 'image/png', fileSize: png.length });
  expect(link.status, `a proof link (${link.text.slice(0, 200)})`).toBe(200);
  const put = await page.request.fetch(link.body.url, { method: 'PUT', headers: link.body.headers, data: png });
  expect(put.status(), 'the PNG is put through the signed link').toBe(200);
  const tax = `8${String(Date.now()).slice(-9)}`;
  const made = await send('POST', '/v1/me/requests', e, { request_type: 'tax_number', value: { tax_number: tax }, proof_id: link.body.proof_id, file_name: 'nh373-mail-dev-proof.png' });
  expect(made.status, `the tax request is sent (${made.text.slice(0, 300)})`).toBe(201);
  const requestId = made.body.request_id as string;
  const a = await tokenOf(hr);
  const listed = await send('GET', '/v1/people/requests', a);
  const line = ((listed.body?.requests ?? []) as any[]).find((x) => x.request_id === requestId);
  expect(line, 'HR sees the new request (to find the person)').toBeTruthy();
  const claimsOf = (t: string) => JSON.parse(Buffer.from(t.split('.')[1]!, 'base64url').toString('utf8')) as Record<string, any>;
  const pk = `TENANT#${claimsOf(a)['tenant_id']}#PERSON#${line.person_id}`;
  const reqItem = () => {
    const r = aws('dynamodb', 'query', '--table-name', 'naleko-people-dev-core-people', '--consistent-read', '--key-condition-expression', 'pk = :pk AND begins_with(sk, :r)', '--filter-expression', 'request_id = :id', '--expression-attribute-values', JSON.stringify({ ':pk': { S: pk }, ':r': { S: 'REQ#' }, ':id': { S: requestId } }));
    expect(r.ok, `the dev role reads core-people (${r.err})`).toBe(true);
    return ((r.out?.Items ?? []) as any[])[0];
  };
  const waitFor = async (marker: string) => {
    let item: any;
    for (let i = 0; i < 18; i++) { item = reqItem(); if (item?.[marker]?.S === 'SENT') break; await new Promise((r) => setTimeout(r, 10_000)); }
    return item;
  };
  const created = await waitFor('msg_created');
  expect.soft([created?.msg_created?.S, /\S/.test(created?.msg_created_id?.S ?? '')], 'within 3 minutes: msg_created SENT with a message id').toEqual(['SENT', true]);
  const declined = await send('POST', `/v1/people/${line.person_id}/requests/${requestId}/decide`, a, { decision: 'decline', reason: 'NH-373 step B dev check: declined on purpose.' });
  expect.soft([declined.status, declined.body?.request?.status], 'HR declines it').toEqual([200, 'declined']);
  const decided = await waitFor('msg_decided');
  expect.soft([decided?.msg_decided?.S, /\S/.test(decided?.msg_decided_id?.S ?? '')], 'within 3 minutes: msg_decided SENT with a message id').toEqual(['SENT', true]);
  expect.soft(created?.msg_created_id?.S === decided?.msg_decided_id?.S, 'two different messages').toBe(false);
  // The function's log: exactly one REQUEST_EMAIL_SENT line per message for this request, and no value in any of its lines.
  const lines: string[] = [];
  for (let i = 0; i < 12; i++) {
    lines.length = 0;
    let next: string | undefined;
    do {
      const r = aws('logs', 'filter-log-events', '--log-group-name', '/aws/lambda/sendPersonRequestEmail', '--start-time', String(began - 60_000), '--filter-pattern', `"${requestId}"`, ...(next ? ['--next-token', next] : []));
      expect(r.ok, `the dev role reads the function's log (${r.err})`).toBe(true);
      lines.push(...((r.out?.events ?? []) as any[]).map((x) => String(x.message)));
      next = r.out?.nextToken;
    } while (next);
    if (lines.filter((l) => l.includes('REQUEST_EMAIL_SENT')).length >= 2) break;
    await new Promise((r) => setTimeout(r, 10_000));
  }
  expect.soft(lines.filter((l) => l.includes('REQUEST_EMAIL_SENT')).length, 'one REQUEST_EMAIL_SENT line for each of the two messages').toBe(2);
  expect.soft(lines.filter((l) => l.includes(tax) || l.includes('declined on purpose') || /@/.test(l)), 'no tax number, reason or address in its log').toEqual([]);
});
