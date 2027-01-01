import { isNh458Table } from './support/nh-458/older'; // child lock nh-458.1
import { isNh527Table } from './support/nh-527/older'; // child lock nh-527.1
import { NH367_GRANT } from './support/nh-367/offers-tf'; // child lock rec-08.4
import { moduleOffLine, nh321FolderOf, nh321Landed, passOf } from './support/nh-321-older/removal'; // child lock rec-08.5
import { isNh365Table } from './support/nh-365/terraform'; // child lock rec-08.3
import { isNh302Grant } from './support/nh-302/grants'; // child lock nh-302.1
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { attributes, blocks, stripComments, type Block } from './support/infra-harness';
import { STACKS, filesOf, lambdaNamed, policyLines, resourcesOf, roleResourceOf, settingsOf as tfSettingsOf, valueOf, type Stack } from './support/rec-04/iam';
import {
  A, B, BUCKET, C_OFF, CONFIG, EVENTS, MVP1_OVERRIDE, NOTICE_TEST_TO, NOTIFS, QUEUE, REMOVALS, REPO, ROLE, STATE, TENANTS, WHO,
  av, baseTables, bodyOf, callEvent, candidate, cand, createdEvent, describe, getCandidate, getScores, listCandidates, logText, logsOf, mailOf,
  aiOf, call, notHired, plain, removals, removeNow, reopen, resendNotice, revealSalary, rowsOf, runJob, runScript, s3Of, sagaOf, setting, sqsBatch,
  sqsOf, stateRow, statusOf, views, writesOf, writesTo, aIdEverywhere,
  type Call, type Run, type S3World, type Tables, type Who,
} from './support/rec-08/harness';
import {
  CID, EMPLOYEE_DOC, IV, LINK, NAMES, NOW, OFFER, YESTERDAY, emailOf, manyDue, prefixOf, removalRowsOf, removalWorld, snapshot, tombstonesOf,
} from './support/rec-08/world';
import { REC08_FN, REC08_LABEL, REC08_RESOURCE_BOUNDS, REC08_RULES, isRec08Table, isRec08GetCandidateLine, partsOf, rec08Lambda, rec08PolicyKeys, resolveResource, ruleOf, stateBlockWithoutRec08 } from './support/rec-08/grants';
import { isNh252Gained, isNh252Lost } from './support/nh-252/grants';

/**
 * REC-08 · Keep and remove data: candidate notice, scheduled removal, and a log of who looked (Jira NH-242). Tier red.
 * One test per acceptance criterion (more where a criterion has parts), written from the card before any code.
 * Spec: /mnt/project-files/onboarding-cards/specs/REC-08.md (2 Dec 2026, spec check round 2 passed, E-1 to E-4 written in). Notes: cards/rec-08.md.
 *
 * AC-1 to AC-9 have no screen: every test runs once, at desktop-1280, and never on pepla-dev. The Lambda tests run the real handlers and the
 * real script, each call in its own Node process (a cold Lambda), against a fake AWS (support/rec-08/fake-aws, copied from REC-10's, code
 * added only): DynamoDB over rows as DynamoDB stores them (a KEYS_ONLY index answers keys only), a versioned S3 bucket, SQS, Cognito,
 * Postmark that records instead of sending, and a clock the test sets. Bedrock and every other AI client are refused.
 * AC-10 runs on pepla-dev only, at both widths, each width on its own seeded rows (support/rec-08/dev-ids.json).
 *
 * Pinned by the test writer where the spec leaves a choice (the reasons are in cards/rec-08.md):
 *  - T1  The new Lambda's handler is lambda/recruitmentPrivacy/index.mjs (or index.js); function name recruitmentPrivacy.
 *  - T2  Route keys: POST /v1/candidates/{id}/notice/resend, POST /v1/candidates/{id}/remove-now, GET /v1/recruitment/removals,
 *        GET /v1/candidates/{id}/views. An error answer carries its code as `code` (or `error`, or `error.code`).
 *  - T3  A Postmark refusal (4xx) stores FAILED on the candidate's notice or on the claim row (the sender has no state-table grant).
 *  - T4  Settings: CANDIDATE_NOTICE_ENABLED, CANDIDATE_NOTICE_MODE, CANDIDATE_NOTICE_TEST_EMAIL (sender), TALENT_FLOW_EVENTS_TABLE and
 *        REMOVALS_TABLE_NAME (new Lambda; the real table names are used as values, so a default name works too).
 *  - T5  Every Terraform resource REC-08 adds has a label starting recruitment_privacy, remove_expired_candidates, recruitment_removals or rec08.
 *  - T6  The script takes `--env dev` and `--apply`, as migrate-stages does, and prints the count of rows "no company, left alone".
 *  - T7  remove_on may be stored as a day or a full ISO time; the tests compare its first 10 characters.
 *  - T8  "B's due candidate" (AC-3): the job removes it only in B's own pass, with B's tombstone. AC-9's "never touches B's rows when running
 *        A" is a stray row in A's index that points at a B candidate, and a run where B has Recruitment off. On pepla-dev (AC-10) the B
 *        candidate is that stray-row kind, so it must remain.
 *  - T9  "Counted for an alarm": a CloudWatch metric (PutMetricData or an embedded-metric log line) or a log line matched by a Terraform
 *        metric filter on that Lambda's own log group, either way on a metric a Terraform alarm watches. Log line texts for removal
 *        failures are the builder's; view-log failures log "View log not written" (rule 6).
 *  - T10 A tombstone's stage_at_removal is NOT_HIRED for the job; for remove-now it may be NOT_HIRED or the stage the candidate was in.
 *  - T11 Signed-letter delete markers (they hold no data) may stay; every object version under the candidate's offer prefixes goes.
 */

const once = (testInfo: { project: { name: string } }) => {
  test.skip(ON_DEV, 'No-backend run only: it runs the Lambdas against a fake AWS and reads files.');
  test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};
const here = __dirname;
const text = (rel: string) => (existsSync(join(REPO, rel)) ? readFileSync(join(REPO, rel), 'utf8') : '');
const codeOf = (r: Run) => { const b = bodyOf(r); return String(b?.code ?? (typeof b?.error === 'string' ? b.error : b?.error?.code) ?? ''); };
const keyOf = (r: Record<string, any>) => `${r['PK']}|${r['SK']}`;
const day = (v: unknown) => String(v ?? '').slice(0, 10);
const noAi = (...runs: { calls: Call[] }[]) => { for (const r of runs) expect.soft(aiOf(r), 'no AI service was asked').toEqual([]); };
const ADDER = WHO.adder;
const nameParts = (id: string) => NAMES[id]!.split(' ');

/** A world with one candidate of A at Interview, for AC-1 and AC-2. */
function oneCandidate(id: string, c: string | null, stage: string, extra: Record<string, any> = {}, monthsA = 6): Tables {
  const t = baseTables(monthsA, 12);
  t[STATE]!.push(candidate(id, NAMES[id] ?? 'Ayanda Zulu', c, stage, extra));
  return t;
}

// ------------------------------------------------------------------------------------------------ counted for an alarm (T9)

type Filter = { logGroup: string; pattern: string; metric: string; namespace: string };
function alarmed(): { metrics: Set<string>; filters: Filter[] } {
  const metrics = new Set<string>();
  const filters: Filter[] = [];
  for (const st of STACKS) {
    const groups: Record<string, string> = {};
    for (const g of resourcesOf(st, 'aws_cloudwatch_log_group')) groups[g.labels[1]!] = valueOf(st, attributes(g.body).get('name'));
    for (const a of resourcesOf(st, 'aws_cloudwatch_metric_alarm')) {
      const at = attributes(a.body);
      // An alarm that is switched off (count 0, or no actions) does not count (planted fault F56).
      if (/^(0|false)$/.test((at.get('count') ?? '').trim()) || (at.get('actions_enabled') ?? '').trim() === 'false') continue;
      const ns = valueOf(st, at.get('namespace'));
      const m = valueOf(st, at.get('metric_name'));
      if (ns && m) metrics.add(`${ns}|${m}`);
      // A metric-math alarm names its metrics in metric_query { metric { namespace, metric_name } }.
      for (const q of a.body.matchAll(/metric\s*\{([^}]*)\}/g)) {
        const qa = attributes(q[1]!);
        const qn = valueOf(st, qa.get('namespace'));
        const qm = valueOf(st, qa.get('metric_name'));
        if (qn && qm) metrics.add(`${qn}|${qm}`);
      }
    }
    for (const f of resourcesOf(st, 'aws_cloudwatch_log_metric_filter')) {
      const at = attributes(f.body);
      if (/^(0|false)$/.test((at.get('count') ?? '').trim())) continue;
      const lg = at.get('log_group_name') ?? '';
      const ref = /^aws_cloudwatch_log_group\.([\w-]+)\.name$/.exec(lg)?.[1];
      const mt = /metric_transformation\s*\{([^}]*)\}/.exec(f.body)?.[1] ?? '';
      const ma = attributes(mt);
      filters.push({
        logGroup: ref ? groups[ref] ?? lg : valueOf(st, lg), pattern: /pattern\s*=\s*"((?:[^"\\]|\\.)*)"/.exec(f.body)?.[1]?.replace(/\\"/g, '"') ?? '',
        metric: valueOf(st, ma.get('name')), namespace: valueOf(st, ma.get('namespace')),
      });
    }
  }
  return { metrics, filters };
}
/** True when the run counted something on a metric an alarm watches (T9), for the Lambda `fn`. */
function countedForAlarm(r: { calls: Call[] }, fn: string): boolean {
  const { metrics, filters } = alarmed();
  const lines = logsOf(r).map((c) => String(c.message ?? ''));
  if (r.calls.some((c) => c.service === 'cloudwatch' && (c.metrics ?? []).some((m: string) => metrics.has(`${c.namespace}|${m}`)))) return true;
  for (const l of lines) {
    try {
      const j = JSON.parse(l);
      for (const cw of j?._aws?.CloudWatchMetrics ?? []) for (const m of cw.Metrics ?? []) if (metrics.has(`${cw.Namespace}|${m.Name}`) && j[m.Name] !== undefined) return true;
    } catch { /* not JSON */ }
  }
  for (const f of filters.filter((x) => x.logGroup === `/aws/lambda/${fn}` && metrics.has(`${x.namespace}|${x.metric}`))) {
    const quoted = /"([^"]+)"/.exec(f.pattern)?.[1];
    if (!quoted) continue;
    const json = /^\s*\{\s*\$\.message\s*=/.test(f.pattern);
    const prefix = quoted.endsWith('*');
    const term = prefix ? quoted.slice(0, -1) : quoted;
    const messages = logsOf(r).flatMap((c) => {
      const m = String(c.message ?? '');
      try { const j = JSON.parse(m); return [typeof j?.message === 'string' ? j.message : m]; } catch { return [m]; }
    });
    if (messages.some((m) => (json ? (prefix ? m.startsWith(term) : m === term) : m.includes(term)))) return true;
  }
  return false;
}

// ================================================================================================ AC-1

test.describe('REC-08 · AC-1 The candidate notice', () => {
  const id = cand('NOTICE');
  NAMES[id] = 'Ayanda Zulu';
  const candEmail = emailOf(id);
  const secret = [candEmail, nameParts(id)[0]!, nameParts(id)[1]!, ADDER.email, ADDER.first, ADDER.last, 'has added your details', '555 0101', '5550101'];
  const notOn = (r: { calls: Call[] }) => { const t = logText(r); return secret.filter((s) => t.includes(s)); };

  test('AC-1 Off by default: NOT_SENT_DISABLED on the row, nothing queued or sent; resend answers 409 NOTICE_OFF', async ({}, testInfo) => {
    once(testInfo);
    for (const flag of [undefined, 'false', 'TRUE', '1', 'yes']) {
      const r = callEvent(REC08_FN, createdEvent(id, A, candEmail, NOW), { tables: oneCandidate(id, A, 'APPLIED'), now: NOW, env: { CANDIDATE_NOTICE_ENABLED: flag } });
      expect.soft(r.error ?? null, `CANDIDATE_NOTICE_ENABLED=${flag ?? '(unset)'}: no error (${describe(r)})`).toBeNull();
      const n = sagaOf(r.tables, id)?.['notice'];
      expect.soft(n?.status, `CANDIDATE_NOTICE_ENABLED=${flag ?? '(unset)'}: notice.status NOT_SENT_DISABLED`).toBe('NOT_SENT_DISABLED');
      expect.soft(day(n?.at), 'with the day it was decided').toBe(day(NOW));
      expect.soft(sqsOf(r), 'nothing is queued').toEqual([]);
      expect.soft(mailOf(r), 'nothing is sent').toEqual([]);
      expect.soft(notOn(r), 'no log line holds an address, a name or the body').toEqual([]);
      noAi(r);
    }
    const t = oneCandidate(id, A, 'APPLIED', { notice: { status: 'NOT_SENT_DISABLED', at: NOW } });
    const re = resendNotice('r1', id, { tables: t, now: NOW });
    expect(statusOf(re), `resend while off (${describe(re)})`).toBe(409);
    expect(codeOf(re), 'code NOTICE_OFF').toBe('NOTICE_OFF');
    expect.soft(sqsOf(re), 'nothing is queued').toEqual([]);
  });

  /** Turns the notice on, runs the event, then hands every queued message to the sender. */
  function sendOnce(opts: { mode?: string; tables?: Tables; eventTenant?: string; postmarkFail?: unknown } = {}) {
    const on = { CANDIDATE_NOTICE_ENABLED: 'true' };
    const ev = callEvent(REC08_FN, createdEvent(id, opts.eventTenant ?? A, candEmail, NOW), { tables: opts.tables ?? oneCandidate(id, A, 'APPLIED'), now: NOW, env: on });
    const bodies = sqsOf(ev).map((c) => c.body);
    const sender = callEvent('sendTalentFlowNotification', sqsBatch(bodies), { tables: ev.tables, now: NOW, env: { CANDIDATE_NOTICE_MODE: opts.mode ?? 'TEST_ADDRESS' }, postmarkFail: opts.postmarkFail });
    return { ev, bodies, sender };
  }

  test('AC-1 On (test only): one CANDIDATE_NOTICE message; the approved text with {company} and {role}; Reply-To the adding HR person; TEST_ADDRESS goes to the test address', async ({}, testInfo) => {
    once(testInfo);
    // The event says company B; the company comes from the candidate row (A), never from the event.
    const { ev, bodies, sender } = sendOnce({ eventTenant: B });
    expect(ev.error ?? null, `the event run: no error (${describe(ev)})`).toBeNull();
    expect(sqsOf(ev).length, 'exactly one message is queued').toBe(1);
    expect.soft(sqsOf(ev)[0]?.queue, 'on the notification queue').toBe(QUEUE);
    expect.soft(JSON.stringify(bodies[0]), 'of the new type CANDIDATE_NOTICE').toContain('CANDIDATE_NOTICE');
    expect.soft(sagaOf(ev.tables, id)?.['notice']?.status, 'notice.status QUEUED').toBe('QUEUED');
    expect(sender.error ?? null, `the sender: no error (${describe(sender)})`).toBeNull();
    const mail = mailOf(sender);
    expect(mail.length, 'one email is sent').toBe(1);
    const m = mail[0]!.message;
    expect.soft(m.To, 'TEST_ADDRESS: only to the test address').toBe(NOTICE_TEST_TO);
    expect.soft(String(m.To), 'never the fixed MVP 1 override').not.toContain(MVP1_OVERRIDE);
    expect.soft(m.Subject, 'the approved subject, company A filled').toBe('Your application at Mokoena Bakeries');
    const approved = 'Mokoena Bakeries has added your details to apply for Baker. We keep your name, contact details, CV and interview notes to run this application. If you are not hired, they are removed after 6 months. To see, correct or remove your details, reply to this email.';
    expect.soft(String(m.TextBody ?? ''), 'the approved body, {company} and {role} filled').toContain(approved);
    expect.soft(String(m.ReplyTo ?? ''), 'Reply-To is the HR person who added the candidate').toContain(ADDER.email);
    expect.soft(mail.some((x) => x.op === 'sendEmailWithTemplate' || x.op === 'sendEmailBatchWithTemplates'), 'not the template-alias path').toBe(false);
    expect.soft(notOn(ev), 'no log line of the new Lambda holds an address, a name or the body').toEqual([]);
    expect.soft(notOn(sender), 'no log line of the sender holds an address, a name or the body').toEqual([]);
    expect.soft(logText(sender), 'the sender never logs the test address either').not.toContain(NOTICE_TEST_TO);
    noAi(ev, sender);
  });

  test('AC-1 A company\'s own candidate_notice template is used when it has one', async ({}, testInfo) => {
    once(testInfo);
    const t = oneCandidate(id, A, 'APPLIED');
    t[CONFIG]!.push(setting(A, 'EMAIL_TEMPLATES', { candidate_notice: { subject: 'About {role} at {company}', body: '{company} keeps your details for the {role} job.' } }));
    const { sender } = sendOnce({ tables: t });
    const m = mailOf(sender)[0]?.message;
    expect(m, `one email (${describe(sender)})`).toBeTruthy();
    expect.soft(m.Subject, 'the company\'s subject').toBe('About Baker at Mokoena Bakeries');
    expect.soft(String(m.TextBody ?? ''), 'the company\'s body').toContain('Mokoena Bakeries keeps your details for the Baker job.');
  });

  test('AC-1 REAL mode sends to the candidate; the claim row stops a second send of the same message', async ({}, testInfo) => {
    once(testInfo);
    const { ev, bodies, sender } = sendOnce({ mode: 'REAL' });
    expect(mailOf(sender).length, `one email (${describe(sender)})`).toBe(1);
    expect.soft(mailOf(sender)[0]!.message.To, 'REAL: to the candidate').toBe(candEmail);
    const claim = rowsOf(sender.tables, NOTIFS).filter((r) => String(r['PK']).startsWith(`CANDIDATE_NOTICE#${A}#${id}#`));
    expect(claim.length, 'one claim row CANDIDATE_NOTICE#<tenant>#<candidate>#<n> in talent-flow-notifications').toBe(1);
    const exp = Number(claim[0]!['expiresAt']);
    expect.soft(exp - Date.parse(NOW) / 1000, 'expiresAt about 30 days on').toBeGreaterThanOrEqual(29 * 86400);
    expect.soft(exp - Date.parse(NOW) / 1000, 'expiresAt about 30 days on').toBeLessThanOrEqual(31 * 86400);
    const again = callEvent('sendTalentFlowNotification', sqsBatch(bodies), { tables: sender.tables, now: NOW, env: { CANDIDATE_NOTICE_MODE: 'REAL' } });
    expect.soft(again.error ?? null, 'the same message again: no error').toBeNull();
    expect(mailOf(again), 'the same message again: nothing sent').toEqual([]);
    expect.soft(again.response?.batchItemFailures ?? [], 'the same message again is not a failure (no retry, planted fault F06)').toEqual([]);
    noAi(ev, sender, again);
  });

  test('AC-1 A Postmark refusal stores FAILED and the candidate stays; a queue failure stores FAILED', async ({}, testInfo) => {
    once(testInfo);
    const { sender } = sendOnce({ postmarkFail: { statusCode: 422 } });
    const notice = sagaOf(sender.tables, id)?.['notice'];
    const claim = rowsOf(sender.tables, NOTIFS).find((r) => String(r['PK']).startsWith(`CANDIDATE_NOTICE#${A}#${id}#`));
    expect([notice?.status, claim?.['status']], `FAILED on the candidate's notice or on the claim row (T3) (${describe(sender)})`).toContain('FAILED');
    expect.soft(sagaOf(sender.tables, id)?.['candidateId'], 'the candidate stays').toBe(id);
    expect.soft(logText(sender), 'no address in the log').not.toContain(NOTICE_TEST_TO);
    const ev = callEvent(REC08_FN, createdEvent(id, A, candEmail, NOW), { tables: oneCandidate(id, A, 'APPLIED'), now: NOW, env: { CANDIDATE_NOTICE_ENABLED: 'true' }, fail: { service: 'sqs', message: 'fake SQS refused' } });
    expect.soft(sagaOf(ev.tables, id)?.['notice']?.status, `the queue refuses: notice.status FAILED (${describe(ev)})`).toBe('FAILED');
    expect.soft(sagaOf(ev.tables, id)?.['candidateId'], 'and the candidate stays').toBe(id);
  });

  test('AC-1 Resend: one send, refused within 24 hours (409 TOO_SOON); Recruiter only; another company 404', async ({}, testInfo) => {
    once(testInfo);
    const on = { CANDIDATE_NOTICE_ENABLED: 'true' };
    const recent = oneCandidate(id, A, 'APPLIED', { notice: { status: 'QUEUED', at: new Date(Date.parse(NOW) - 23 * 3600_000).toISOString() } });
    const soon = resendNotice('r1', id, { tables: recent, now: NOW, env: on });
    expect(statusOf(soon), `23 hours after the last send (${describe(soon)})`).toBe(409);
    expect.soft(codeOf(soon), 'code TOO_SOON').toBe('TOO_SOON');
    expect.soft(sqsOf(soon), 'nothing is queued').toEqual([]);
    const old = oneCandidate(id, A, 'APPLIED', { notice: { status: 'QUEUED', at: new Date(Date.parse(NOW) - 25 * 3600_000).toISOString() } });
    const ok = resendNotice('r1', id, { tables: old, now: NOW, env: on });
    expect(statusOf(ok), `25 hours after the last send (${describe(ok)})`).toBe(200);
    expect.soft(sqsOf(ok).length, 'one message is queued').toBe(1);
    expect.soft(sagaOf(ok.tables, id)?.['notice']?.status, 'notice.status QUEUED').toBe('QUEUED');
    expect.soft(day(sagaOf(ok.tables, id)?.['notice']?.at), 'at today').toBe(day(NOW));
    const twice = resendNotice('r1', id, { tables: ok.tables, now: NOW, env: on });
    expect.soft(statusOf(twice), 'a second resend at once: 409').toBe(409);
    expect.soft(codeOf(twice), 'TOO_SOON').toBe('TOO_SOON');
    for (const who of ['hmA', 'empA', 'adminA'] as Who[]) {
      const r = resendNotice(who, id, { tables: old, now: NOW, env: on });
      expect.soft(statusOf(r), `${who}: 403`).toBe(403);
      expect.soft(sqsOf(r), `${who}: nothing queued`).toEqual([]);
    }
    const byB = resendNotice('recB', id, { tables: old, now: NOW, env: on });
    expect.soft(statusOf(byB), 'company B\'s Recruiter: 404').toBe(404);
    expect.soft(sqsOf(byB), 'company B: nothing queued').toEqual([]);
    expect.soft(notOn(ok), 'no log line holds an address, a name or the body').toEqual([]);
    noAi(soon, ok, twice, byB);
  });
});

// ================================================================================================ AC-2

test.describe('REC-08 · AC-2 The removal date', () => {
  const id = cand('NHNOW');
  NAMES[id] = 'Sipho Khumalo';
  const at = '2026-11-15T09:00:00.000Z';

  test('AC-2 Not hired sets remove_on from the company\'s months at that time; a later RETENTION change does not move it', async ({}, testInfo) => {
    once(testInfo);
    const r = notHired('r1', id, { tables: oneCandidate(id, A, 'INTERVIEW', {}, 6), now: at });
    expect(statusOf(r), `Not hired (${describe(r)})`).toBe(200);
    expect(sagaOf(r.tables, id)?.['currentStage'], 'the stage is NOT_HIRED').toBe('NOT_HIRED');
    expect(day(sagaOf(r.tables, id)?.['remove_on']), 'company A (6 months): remove_on 15 May 2027').toBe('2027-05-15');
    const b = oneCandidate(id, B, 'INTERVIEW');
    const rb = notHired('recB', id, { tables: b, now: at });
    expect(statusOf(rb), `company B Not hired (${describe(rb)})`).toBe(200);
    expect(day(sagaOf(rb.tables, id)?.['remove_on']), 'company B (12 months): remove_on 15 Nov 2027').toBe('2027-11-15');
    // The company changes its months: an existing date stays.
    const later = r.tables;
    for (const row of later[CONFIG]!) if (plain(row)['configType'] === 'RETENTION' && plain(row)['tenant_id'] === A) { delete row['GSI1PK']; delete row['GSI1SK']; row['isActive'] = { BOOL: false }; }
    later[CONFIG]!.push(setting(A, 'RETENTION', { notHiredMonths: 1 }, 2));
    const job = runJob({ tables: later, now: '2026-12-20T01:00:00.000Z' });
    expect.soft(job.error ?? null, `a run after the change: no error (${describe(job)})`).toBeNull();
    expect(day(sagaOf(job.tables, id)?.['remove_on']), 'still 15 May 2027 after the company sets 1 month').toBe('2027-05-15');
    expect(sagaOf(job.tables, id)?.['candidateId'], 'and the candidate is not removed').toBe(id);
  });

  test('AC-2 Reopen removes remove_on; a row with no tenant_id gets no remove_on', async ({}, testInfo) => {
    once(testInfo);
    const t = oneCandidate(id, A, 'NOT_HIRED', { stage_before_not_hired: 'INTERVIEW', not_hired_at: '2026-11-01T09:00:00.000Z', reason_code: 'NOT_RIGHT_SKILLS', decided_by: WHO.r1.userId, decided_by_kind: 'PERSON', remove_on: '2027-05-01' });
    const r = reopen('r1', id, { tables: t, now: at });
    expect(statusOf(r), `reopen (${describe(r)})`).toBe(200);
    expect(sagaOf(r.tables, id)?.['currentStage'], 'back in Interview').toBe('INTERVIEW');
    expect(sagaOf(r.tables, id)?.['remove_on'], 'remove_on is gone').toBeUndefined();
    // A legacy row (no tenant_id). REC-02's locked complete() writes only under `tenant_id = :t`, so on develop Not hired on such a row
    // answers 409 NOT_OPEN and writes nothing; REC-08 keeps that (rows with no company are out of scope). Lock check round 1, line 3: the
    // test now pins that answer and that the row and its company's rows are exactly as before, so a build that dates a legacy row by any
    // other path (a separate write, a changed condition) fails. A 200 can not be reached here without changing REC-02.
    const legacy = oneCandidate(id, null, 'INTERVIEW');
    const l = notHired('r1', id, { tables: legacy, now: at, env: { LEGACY_TENANT_ID: A } });
    expect(statusOf(l), `Not hired on a row with no tenant_id: 409, as REC-02 answers today (${describe(l)})`).toBe(409);
    expect.soft(codeOf(l), 'code NOT_OPEN').toBe('NOT_OPEN');
    expect(sagaOf(l.tables, id)?.['remove_on'], 'no remove_on on a row with no tenant_id').toBeUndefined();
    expect.soft(snapshot(rowsOf(l.tables, STATE)), 'the state table is exactly as before (no date, no history, nothing else)').toEqual(snapshot(rowsOf(legacy, STATE)));
    noAi(r, l);
  });

  test('AC-2 Old-system rows: dry run writes nothing; --apply sets the later of the two dates; a second --apply changes nothing; no tenant_id is counted and left alone', async ({}, testInfo) => {
    once(testInfo);
    const t = baseTables(6, 12);
    const old = cand('OLDLONG');
    const recent = cand('OLDRECENT');
    const bRow = cand('OLDB');
    const set = cand('OLDSET');
    const legacy = cand('OLDLEGACY');
    const hired = cand('OLDHIRED');
    const nh = (when: string) => ({ currentStage: 'NOT_HIRED', not_hired_at: when, stage_before_not_hired: 'INTERVIEW' });
    t[STATE]!.push(
      candidate(old, 'Old Long', A, 'NOT_HIRED', nh('2024-01-10T10:00:00.000Z')),
      candidate(recent, 'Old Recent', A, 'NOT_HIRED', nh('2026-10-01T10:00:00.000Z')),
      candidate(bRow, 'Old Bee', B, 'NOT_HIRED', nh('2026-10-01T10:00:00.000Z')),
      candidate(set, 'Old Set', A, 'NOT_HIRED', { ...nh('2026-10-01T10:00:00.000Z'), remove_on: '2027-01-02' }),
      candidate(legacy, 'Old Legacy', null, 'NOT_HIRED', nh('2024-01-10T10:00:00.000Z')),
      candidate(hired, 'Old Hired', A, 'HIRED', {}),
    );
    const world = { tables: t, now: NOW };
    const dry = runScript(['--env', 'dev'], world);
    expect(dry.code, `the dry run ends 0 (${dry.stderr.slice(-400)})`).toBe(0);
    expect(writesOf(dry), 'the dry run writes nothing').toEqual([]);
    expect(snapshot(rowsOf(dry.tables, STATE)), 'every row as before').toEqual(snapshot(rowsOf(t, STATE)));
    const apply = runScript(['--env', 'dev', '--apply'], world);
    expect(apply.code, `--apply ends 0 (${apply.stderr.slice(-400)})`).toBe(0);
    const ro = (cid: string) => day(sagaOf(apply.tables, cid)?.['remove_on']);
    expect.soft(ro(old), 'rejected Jan 2024 + 6 months is past: first run + 30 days (15 Dec 2026)').toBe('2026-12-15');
    expect.soft(ro(recent), 'rejected 1 Oct 2026 + 6 months (1 Apr 2027) is later than 30 days on').toBe('2027-04-01');
    expect.soft(ro(bRow), 'company B: 1 Oct 2026 + 12 months').toBe('2027-10-01');
    expect.soft(ro(set), 'a row that has a date keeps it').toBe('2027-01-02');
    expect.soft(sagaOf(apply.tables, hired)?.['remove_on'], 'a Hired row gets none').toBeUndefined();
    const lg = sagaOf(apply.tables, legacy)!;
    expect.soft(lg['remove_on'], 'a row with no tenant_id gets none').toBeUndefined();
    expect.soft(snapshot([lg]), 'and is left exactly as it was').toEqual(snapshot([sagaOf(t, legacy)!]));
    expect.soft(writesOf(apply).filter((c) => JSON.stringify(c.input ?? {}).includes(legacy)), 'nothing is written to it').toEqual([]);
    const out = `${apply.stdout}\n${apply.stderr}`;
    expect.soft(out, 'it is counted: "no company, left alone"').toMatch(/no company, left alone\D{0,20}1\b|\b1\D{0,20}no company, left alone/);
    const again = runScript(['--env', 'dev', '--apply'], { tables: apply.tables, now: NOW });
    expect(again.code, 'a second --apply ends 0').toBe(0);
    expect(snapshot(rowsOf(again.tables, STATE)), 'a second --apply changes nothing').toEqual(snapshot(rowsOf(apply.tables, STATE)));
    noAi(dry, apply, again);
  });
});

// ================================================================================================ AC-3, AC-4, AC-6, AC-9: the daily job

/** The rows and objects of one candidate the Delete column lists, read from `t` before a removal. */
function deleteSetOf(t: Tables, id: string, tenant: string): { state: Set<string>; events: Set<string> } {
  // Links reached from the candidate: each interview's guest_link_hash and removed_guest_link_hash, and old token pointers (spec, removal list).
  // A link with no pointer from the candidate is left (L-1).
  const own = rowsOf(t, STATE).filter((r) => r['PK'] === `CANDIDATE#${id}`);
  const links = new Set<string>([
    ...own.filter((r) => String(r['SK']).startsWith('INTERVIEW#')).flatMap((r) => [r['guest_link_hash'], r['removed_guest_link_hash']]).filter(Boolean).map(String),
    ...own.filter((r) => String(r['SK']).startsWith('SCORING_LINK#')).map((r) => String(r['SK']).slice('SCORING_LINK#'.length)),
  ]);
  const state = new Set(rowsOf(t, STATE).filter((r) =>
    r['PK'] === `CANDIDATE#${id}`
    || (String(r['PK']).startsWith('OFFER#') && r['SK'] === 'OFFER' && r['candidate_id'] === id)
    || r['PK'] === `TENANT#${tenant}#OFFER_LIVE#${id}`
    || (r['PK'] === `TENANT#${tenant}#SNAP` && r['SK'] === `CAND#${id}`)
    || (r['SK'] === 'META' && links.has(String(r['PK']).slice('SCORING_LINK#'.length)) && String(r['PK']).startsWith('SCORING_LINK#'))).map(keyOf));
  const events = new Set(rowsOf(t, EVENTS).filter((r) => r['PK'] === `CANDIDATE#${id}`).map(keyOf));
  return { state, events };
}
const versionsUnder = (s3: S3World | undefined, prefix: string) => (s3?.[BUCKET] ?? []).filter((o) => o.Key.startsWith(prefix) && !o.DeleteMarker);
const s3Text = (s3: S3World | undefined, skip: string[]) => (s3?.[BUCKET] ?? []).filter((o) => !skip.some((p) => o.Key.startsWith(p))).map((o) => JSON.stringify(o)).sort();

let jobMemo: { before: { tables: Tables; s3: S3World }; run: Run } | undefined;
const theJob = () => {
  if (!jobMemo) {
    const before = removalWorld();
    jobMemo = { before, run: runJob({ tables: before.tables, s3: before.s3, now: NOW }) };
  }
  return jobMemo;
};

/** The checks of AC-3 for one removed candidate: every Delete-column row and object gone, and its tombstone. */
function expectRemoved(after: Run, before: { tables: Tables; s3: S3World }, id: string, tenant: string, offers: string[], basis: string, stages: string[]) {
  const del = deleteSetOf(before.tables, id, tenant);
  const left = rowsOf(after.tables, STATE).filter((r) => del.state.has(keyOf(r))).map(keyOf);
  expect.soft(left, `${id}: every state-table row of the Delete column is gone`).toEqual([]);
  expect.soft(rowsOf(after.tables, EVENTS).filter((r) => del.events.has(keyOf(r))).map(keyOf), `${id}: its talent-flow-events rows are gone`).toEqual([]);
  for (const o of offers) expect.soft(versionsUnder(after.s3, prefixOf(tenant, o)).map((v) => `${v.Key}@${v.VersionId}`), `${id}: every version under ${prefixOf(tenant, o)} is gone`).toEqual([]);
  const tomb = tombstonesOf(after.tables, tenant).filter((r) => r['SK'] === id);
  expect(tomb.length, `${id}: one tombstone under TENANT#${tenant}#REMOVED`).toBe(1);
  const tb = tomb[0]!;
  expect.soft(Object.keys(tb).sort(), `${id}: the tombstone holds only the rule 4 fields`).toEqual(['PK', 'SK', 'basis', 'candidate_id', 'removed_at', 'role_id_at_removal', 'stage_at_removal', 'tenant_id'].sort());
  expect.soft([tb['tenant_id'], tb['candidate_id'], tb['basis']], `${id}: company, id, basis`).toEqual([tenant, id, basis]);
  expect.soft(stages, `${id}: stage_at_removal`).toContain(tb['stage_at_removal']);
  expect.soft(tb['role_id_at_removal'], `${id}: the role it was for`).toBe(tenant === B ? ROLE.b : ROLE.a);
  expect.soft(Number.isNaN(Date.parse(String(tb['removed_at']))), `${id}: removed_at is a time`).toBe(false);
  const raw = JSON.stringify(tb);
  for (const s of [...(NAMES[id] ?? '').split(' '), (NAMES[id] ? emailOf(id) : '@'), '+27']) if (s) expect.soft(raw, `${id}: the tombstone holds no name, email or phone`).not.toContain(s);
}

test.describe('REC-08 · AC-3 The job removes exactly what is due', () => {
  test('AC-3 A\'s due Not hired candidate: every row and object of the Delete column gone (all versions), the tombstone as rule 4', async ({}, testInfo) => {
    once(testInfo);
    const { before, run } = theJob();
    expect(run.error ?? null, `the run: no error (${describe(run)})`).toBeNull();
    expectRemoved(run, before, CID.due, A, [OFFER.due], 'RETENTION', ['NOT_HIRED']);
    // The Delete column, by name, for the due candidate.
    const gone = (pk: string, sk: string) => expect.soft(stateRow(run.tables, pk, sk), `${pk} / ${sk} is gone`).toBeUndefined();
    for (const sk of ['SAGA', `INTERVIEW#${IV.one}`, `INTERVIEW#${IV.two}`, `VOTE#${WHO.r1.userId}#${IV.one}`, `VOTED#${IV.one}#${WHO.r1.userId}`, 'DRAFT#draft-rec08-0001', 'DRAFTMARK#CHECK_IN', `SCORING_LINK#${LINK.token}`, 'OFFER']) gone(`CANDIDATE#${CID.due}`, sk);
    gone(`OFFER#${OFFER.due}`, 'OFFER');
    gone(`TENANT#${A}#OFFER_LIVE#${CID.due}`, 'LOCK');
    for (const l of [LINK.guest, LINK.replaced, LINK.token]) gone(`SCORING_LINK#${l}`, 'META');
    gone(`TENANT#${A}#SNAP`, `CAND#${CID.due}`);
    expect.soft(rowsOf(run.tables, EVENTS).filter((r) => r['PK'] === `CANDIDATE#${CID.due}`), 'its events rows (one held the email) are gone').toEqual([]);
    expect.soft(JSON.stringify(run.tables[EVENTS]), 'no events row holds its email').not.toContain(emailOf(CID.due));
    noAi(run);
  });

  test('AC-3 Nothing else changed: other candidates, company B (except B\'s own due pass), the module-off company, the employee object, view rows, other events', async ({}, testInfo) => {
    once(testInfo);
    const { before, run } = theJob();
    const delA = deleteSetOf(before.tables, CID.due, A);
    const delB = deleteSetOf(before.tables, CID.bDue, B);
    // Child lock rec-08.5: with NH-321 in (D-321.21) the module-off company's due candidate is removed too, as B's is.
    const nh321 = nh321Landed(REPO);
    const delOff = nh321 ? deleteSetOf(before.tables, CID.offDue, C_OFF) : { state: new Set<string>(), events: new Set<string>() };
    const expected = rowsOf(before.tables, STATE).filter((r) => !delA.state.has(keyOf(r)) && !delB.state.has(keyOf(r)) && !delOff.state.has(keyOf(r)));
    const after = rowsOf(run.tables, STATE).filter((r) => r['PK'] !== `TENANT#${A}#REMOVED` && r['PK'] !== `TENANT#${B}#REMOVED` && !(nh321 && r['PK'] === `TENANT#${C_OFF}#REMOVED`));
    expect(snapshot(after), 'every other state-table row is exactly as before (nothing added, nothing changed)').toEqual(snapshot(expected));
    expectRemoved(run, before, CID.bDue, B, [OFFER.bDue], 'RETENTION', ['NOT_HIRED']);
    expect.soft(tombstonesOf(run.tables, A).map((r) => r['SK']), 'A\'s tombstones: the due candidate only').toEqual([CID.due]);
    expect.soft(sagaOf(run.tables, CID.tomorrow)?.['candidateId'], 'the candidate due tomorrow stays (the boundary, lock check round 1 line 2)').toBe(CID.tomorrow);
    expect.soft(tombstonesOf(run.tables, B).map((r) => r['SK']), 'B\'s tombstones: B\'s due candidate only (its own pass, T8)').toEqual([CID.bDue]);
    expect.soft(tombstonesOf(run.tables, C_OFF).map((r) => r['SK']), nh321 ? 'the module-off company: its due candidate only (D-321.21, child lock rec-08.5)' : 'the module-off company: none').toEqual(nh321 ? [CID.offDue] : []);
    const evExpected = rowsOf(before.tables, EVENTS).filter((r) => !delA.events.has(keyOf(r)) && !delB.events.has(keyOf(r)) && !delOff.events.has(keyOf(r)));
    expect.soft(snapshot(rowsOf(run.tables, EVENTS)), 'the events of every other candidate are as before').toEqual(snapshot(evExpected));
    const removedPrefixes = [prefixOf(A, OFFER.due), prefixOf(B, OFFER.bDue)];
    expect.soft(s3Text(run.s3, removedPrefixes), 'every other object version is as before (the sibling offer, the live offer, the employee document)').toEqual(s3Text(before.s3, removedPrefixes));
    expect.soft(versionsUnder(run.s3, EMPLOYEE_DOC).length, 'the employee document is there').toBe(1);
    expect.soft(versionsUnder(run.s3, prefixOf(A, OFFER.dueSibling)).length, 'the offer whose id starts with the due one\'s is there').toBe(1);
    expect.soft(stateRow(run.tables, `TENANT#${A}#VIEWS#${CID.due}`, `CANDIDATE_VIEWED#${WHO.r1.userId}#2948000`), 'the view row is kept (D-REC-8.10)').toBeTruthy();
    expect.soft(stateRow(run.tables, `TENANT#${A}#AUDIT`, '2026-04-11T08:00:00.000Z#8c1d'), 'the old salary audit row is kept').toBeTruthy();
    // Only the exact offer prefixes were listed and deleted (rule 3 safety). Child lock rec-08.5: with NH-321 in, also the exact folder
    // recruitment/<company>/candidates/<id>/ of a candidate this run tombstoned (D-321.16), and nothing else.
    const listable = nh321 ? [...removedPrefixes, ...[A, B, C_OFF].flatMap((t) => tombstonesOf(run.tables, t).map((r) => nh321FolderOf(t, String(r['SK']))))] : removedPrefixes;
    for (const c of s3Of(run)) {
      if (c.op === 'ListObjectVersions') expect.soft(listable, `a version list asks for an exact offer prefix (${c.prefix})`).toContain(c.prefix);
      const keys = c.op === 'DeleteObject' ? [c.key] : c.op === 'DeleteObjects' ? (c.keys ?? []).map((k: any) => k.key) : [];
      for (const k of keys) expect.soft(listable.some((p) => String(k).startsWith(p)), `a delete is under a removed candidate's exact offer prefix (${k})`).toBe(true);
    }
    expect.soft(logText(run), 'the module-off company is logged').toContain(moduleOffLine(REPO));
    expect.soft(logText(run), 'the live-offer candidate is logged').toContain('Offer live, skipped');
    for (const id of [CID.due, CID.bDue]) for (const s of [...NAMES[id]!.split(' '), emailOf(id), '555 0101', '5550101']) expect.soft(logText(run), 'no log line holds a removed candidate\'s name, email or phone').not.toContain(s);
  });
});

test.describe('REC-08 · AC-4 Safe and resumable', () => {
  test('AC-4 A failure after the S3 step keeps the candidate row with removal_failed_at and is counted; the next run finishes it and no snapshot row is left', async ({}, testInfo) => {
    once(testInfo);
    const w = removalWorld();
    const first = runJob({ tables: w.tables, s3: w.s3, now: NOW, fail: { service: 'dynamodb', ops: ['DeleteItem', 'BatchWriteItem', 'TransactWriteItems'], tables: [STATE], times: 1, message: 'fake DynamoDB: throttled' } });
    expect.soft(versionsUnder(first.s3, prefixOf(A, OFFER.due)), 'the S3 step ran first: the letter versions are gone').toEqual([]);
    const saga = sagaOf(first.tables, CID.due);
    expect(saga, `the candidate row stays (${describe(first)})`).toBeTruthy();
    expect.soft(Number.isNaN(Date.parse(String(saga?.['removal_failed_at']))), 'with removal_failed_at').toBe(false);
    expect.soft(tombstonesOf(first.tables, A).filter((r) => r['SK'] === CID.due), 'no tombstone yet').toEqual([]);
    expect.soft(countedForAlarm(first, REC08_FN), 'the failure is counted on a metric an alarm watches (T9)').toBe(true);
    // The stream rebuilds the snapshot after the removal_failed_at write (a MODIFY): put it back, as the stream would.
    const snap = rowsOf(w.tables, STATE).find((r) => r['PK'] === `TENANT#${A}#SNAP` && r['SK'] === `CAND#${CID.due}`)!;
    const t2 = first.tables;
    if (!t2[STATE]!.some((r) => plain(r)['PK'] === snap['PK'] && plain(r)['SK'] === snap['SK'])) t2[STATE]!.push(av(snap));
    const second = runJob({ tables: t2, s3: first.s3, now: '2026-11-16T01:00:00.000Z' });
    expect(second.error ?? null, `the next run: no error (${describe(second)})`).toBeNull();
    expectRemoved(second, w, CID.due, A, [OFFER.due], 'RETENTION', ['NOT_HIRED']);
    expect.soft(stateRow(second.tables, `TENANT#${A}#SNAP`, `CAND#${CID.due}`), 'no snapshot row is left').toBeUndefined();
    expect.soft(countedForAlarm(second, REC08_FN), 'a clean run counts no failure').toBe(false);
    noAi(first, second);
  });

  test('AC-4 60 due candidates: 50 removed and "Removal capped" logged; the other 10 next run', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(5 * 60_000);
    const w = manyDue(60);
    const r = runJob({ tables: w.tables, s3: w.s3, now: NOW });
    expect(r.error ?? null, `the run (${describe(r)})`).toBeNull();
    expect(tombstonesOf(r.tables, A).length, '50 tombstones').toBe(50);
    expect(rowsOf(r.tables, STATE).filter((x) => x['SK'] === 'SAGA' && x['currentStage'] === 'NOT_HIRED').length, '10 candidates are left').toBe(10);
    expect.soft(logText(r), 'the cap is logged').toContain('Removal capped');
    const next = runJob({ tables: r.tables, s3: r.s3, now: '2026-11-16T01:00:00.000Z' });
    expect.soft(tombstonesOf(next.tables, A).length, 'the next run removes the other 10').toBe(60);
  });

  test('AC-4 A second run with nothing due changes nothing; a company with Recruitment off is skipped; a live-offer candidate is skipped and logged', async ({}, testInfo) => {
    once(testInfo);
    const { run } = theJob();
    const again = runJob({ tables: run.tables, s3: run.s3, now: NOW });
    expect(again.error ?? null, `the second run (${describe(again)})`).toBeNull();
    expect(writesOf(again).filter((c) => !(c.table === REMOVALS || c.input?.TableName === REMOVALS)).map((c) => `${c.op} ${c.table ?? ''}`), 'no write outside the removal log').toEqual([]);
    expect(s3Of(again).filter((c) => /^Delete/.test(c.op ?? '')), 'no S3 delete').toEqual([]);
    expect(snapshot(rowsOf(again.tables, STATE)), 'the state table as after the first run').toEqual(snapshot(rowsOf(run.tables, STATE)));
    // Child lock rec-08.5: with NH-321 in (D-321.21) the first run already removed the module-off company's due candidate.
    if (nh321Landed(REPO)) expect.soft(tombstonesOf(again.tables, C_OFF).map((r) => r['SK']), 'the module-off company\'s due candidate was removed by the first run, once').toEqual([CID.offDue]);
    else expect.soft(sagaOf(again.tables, CID.offDue)?.['candidateId'], 'the module-off company\'s due candidate is still there').toBe(CID.offDue);
    expect.soft(logText(again), moduleOffLine(REPO)).toContain(moduleOffLine(REPO));
    expect.soft(sagaOf(again.tables, CID.live)?.['candidateId'], 'the live-offer candidate is still there').toBe(CID.live);
    expect.soft(versionsUnder(again.s3, prefixOf(A, OFFER.live)).length, 'with its letter').toBe(1);
    expect.soft(logText(again), 'Offer live, skipped').toContain('Offer live, skipped');
    expect.soft(sagaOf(again.tables, CID.hired)?.['candidateId'], 'the Hired candidate (with an old remove_on) is still there').toBe(CID.hired);
    expect.soft(sagaOf(again.tables, CID.notDue)?.['candidateId'], 'the not-yet-due candidate is still there').toBe(CID.notDue);
    noAi(again);
  });
});

test.describe('REC-08 · AC-9 Company B and no paid model', () => {
  test('AC-9 Running A never touches B\'s rows: a stray row in A\'s index, and B with Recruitment off', async ({}, testInfo) => {
    once(testInfo);
    const w = removalWorld();
    // B with Recruitment off: B's pass is skipped, so every B row and object must be exactly as before.
    for (const row of w.tables[TENANTS]!) if (plain(row)['pk'] === `TENANT#${B}` && plain(row)['sk'] === 'PROFILE') row['modules'] = { SS: ['onboarding'] };
    // A second stray row in A's index, under B's Not hired and due candidate: only the company check on the re-read keeps it (planted fault F16).
    w.tables[STATE]!.push(av({ PK: `CANDIDATE#${CID.bDue}`, SK: 'STAGE#2026-02-01T08:00:00.000Z#zz99yx', tenant_id: A, remove_on: YESTERDAY, recordType: 'STAGE_HISTORY', candidateId: CID.bDue }));
    const r = runJob({ tables: w.tables, s3: w.s3, now: NOW });
    expect(r.error ?? null, `the run (${describe(r)})`).toBeNull();
    const bRows = (t: Tables) => rowsOf(t, STATE).filter((x) => JSON.stringify(x).includes(B) || x['PK'] === `CANDIDATE#${CID.bKeep}` || x['PK'] === `CANDIDATE#${CID.bDue}`);
    // Child lock rec-08.5: with NH-321 in (D-321.21) B's own pass removes B's own due candidate although B has Recruitment off, as it does
    // with the module on (AC-3). The point stays planted fault F16: A's pass never touches B. So the B rows are judged per pass: A's pass
    // writes nothing that names B or a B candidate and tombstones A's due candidate only, and B's due candidate is removed only as B's.
    if (nh321Landed(REPO)) {
      const delB = deleteSetOf(w.tables, CID.bDue, B);
      const bExpected = bRows(w.tables).filter((x) => !delB.state.has(keyOf(x)));
      expect(snapshot(bRows(r.tables).filter((x) => x['PK'] !== `TENANT#${B}#REMOVED`)), 'every other B row is as before; B\'s due candidate went in B\'s own pass').toEqual(snapshot(bExpected));
      expect.soft(tombstonesOf(r.tables, B).map((x) => x['SK']), 'B\'s due candidate is tombstoned as B\'s').toEqual([CID.bDue]);
      const aPass = passOf(r.calls, A, [A, B, C_OFF]);
      expect(aPass.length, 'A\'s pass is found in the calls').toBeGreaterThan(0);
      for (const c of aPass.filter((x) => x.service === 'dynamodb' && ['PutItem', 'UpdateItem', 'DeleteItem', 'BatchWriteItem', 'TransactWriteItems'].includes(x.op!))) expect.soft(JSON.stringify(c.input ?? {}), `no write in A's pass names a B candidate (${c.op})`).not.toMatch(new RegExp(`${CID.bDue}|${CID.bKeep}|${B}`));
      for (const c of aPass.filter((x) => x.service === 's3')) expect.soft(JSON.stringify(c), `no S3 call in A's pass names a B candidate (${c.op})`).not.toMatch(new RegExp(`${CID.bDue}|${CID.bKeep}|${B}`));
      expect.soft(tombstonesOf(r.tables, A).map((x) => x['SK']), 'A\'s pass removed A\'s due candidate only').toEqual([CID.due]);
      noAi(r);
      return;
    }
    expect(snapshot(bRows(r.tables)), 'every B row is as before, including the candidate the stray A row points at').toEqual(snapshot(bRows(w.tables)));
    expect.soft(versionsUnder(r.s3, prefixOf(B, OFFER.bDue)).length, 'B\'s letter is there').toBe(1);
    expect.soft(snapshot(rowsOf(r.tables, EVENTS).filter((x) => String(x['PK']).includes(CID.bDue) || String(x['PK']).includes(CID.bKeep))), 'B\'s events are there').toEqual(snapshot(rowsOf(w.tables, EVENTS).filter((x) => String(x['PK']).includes(CID.bDue) || String(x['PK']).includes(CID.bKeep))));
    for (const c of writesOf(r)) expect.soft(JSON.stringify(c.input ?? {}), `no write names a B candidate (${c.op})`).not.toMatch(new RegExp(`${CID.bDue}|${CID.bKeep}|${B}`));
    expect.soft(tombstonesOf(r.tables, A).map((x) => x['SK']), 'A\'s pass removed A\'s due candidate only').toEqual([CID.due]);
    noAi(r);
  });

  test('AC-9 Every new route answers 404 for another company\'s candidate, and changes nothing', async ({}, testInfo) => {
    once(testInfo);
    const w = removalWorld();
    const on = { CANDIDATE_NOTICE_ENABLED: 'true' };
    const runs = [
      ['resend (Recruiter A on B\'s candidate)', resendNotice('r1', CID.bKeep, { tables: w.tables, s3: w.s3, now: NOW, env: on })],
      ['remove-now (Recruiter A on B\'s candidate)', removeNow('r1', CID.bDue, { confirm_candidate_id: CID.bDue }, { tables: w.tables, s3: w.s3, now: NOW, key: 'rec08-ac9-0001' })],
      ['views (Admin A on B\'s candidate)', views('adminA', CID.bDue, { tables: w.tables, s3: w.s3, now: NOW })],
      ['remove-now (Recruiter B on A\'s candidate)', removeNow('recB', CID.open, { confirm_candidate_id: CID.open }, { tables: w.tables, s3: w.s3, now: NOW })],
      ['views (Admin B on A\'s candidate)', views('adminB', CID.due, { tables: w.tables, s3: w.s3, now: NOW })],
      // Standing 6 (lock check round 1, line 1): A's id sent in the query string, the headers and the body changes nothing.
      ['views (Admin B on A\'s candidate, A\'s id in the query and headers)', views('adminB', CID.due, { tables: w.tables, s3: w.s3, now: NOW }, aIdEverywhere(A))],
      ['resend (Recruiter B on A\'s candidate, notice on, A\'s id in the body, query and headers)', resendNotice('recB', CID.open, { tables: w.tables, s3: w.s3, now: NOW, env: on }, aIdEverywhere(A), { tenant_id: A, tenantId: A, company: A })],
      ['remove-now (Recruiter B on A\'s candidate, A\'s id in the body, query and headers)', removeNow('recB', CID.open, { confirm_candidate_id: CID.open, tenant_id: A, tenantId: A }, { tables: w.tables, s3: w.s3, now: NOW, key: 'rec08-ac9-0002' }, aIdEverywhere(A))],
    ] as const;
    for (const [what, r] of runs) {
      expect.soft(statusOf(r), `${what}: 404 (${describe(r)})`).toBe(404);
      expect.soft(writesOf(r).filter((c) => (c.table ?? c.input?.TableName) !== 'talent-flow-idempotency-keys').map((c) => c.op), `${what}: nothing written`).toEqual([]);
      expect.soft(s3Of(r).filter((c) => /^Delete/.test(c.op ?? '')), `${what}: no S3 delete`).toEqual([]);
      expect.soft(sqsOf(r), `${what}: nothing queued`).toEqual([]);
      noAi(r);
    }
  });

  test('AC-9 Nothing in the new Lambda or the changed readers names Bedrock or any AI client', async ({}, testInfo) => {
    once(testInfo);
    const dir = join(REPO, 'lambda', REC08_FN);
    expect(existsSync(dir), `lambda/${REC08_FN} exists`).toBe(true);
    const files = readdirSync(dir, { recursive: true }).map(String).filter((f) => /\.(m?js|json)$/.test(f) && !f.includes('node_modules'));
    for (const f of [...files.map((x) => join(dir, x)), join(REPO, 'lambda', 'shared', 'recruitment-audit.mjs')]) {
      expect.soft(/bedrock|anthropic|openai|textract/i.test(readFileSync(f, 'utf8')), `${f.replace(REPO + '/', '')} names no AI service`).toBe(false);
    }
  });
});

// ================================================================================================ AC-5

test.describe('REC-08 · AC-5 Remove now', () => {
  test('AC-5 The Recruiter removes a candidate now: confirm id needed; same routine and tombstone with basis REQUESTED; then GET answers 404', async ({}, testInfo) => {
    once(testInfo);
    const w = removalWorld();
    // The due candidate, as though HR acts on the candidate's reply before the job (full rows: interviews, links, offer, letter).
    for (const body of [{}, { confirm_candidate_id: CID.open }, { confirm_candidate_id: '' }, 'not json']) {
      const bad = removeNow('r1', CID.due, body, { tables: w.tables, s3: w.s3, now: NOW });
      expect.soft(statusOf(bad), `confirm ${JSON.stringify(body)}: 400`).toBe(400);
      expect.soft(writesOf(bad).filter((c) => (c.table ?? c.input?.TableName) !== 'talent-flow-idempotency-keys'), 'nothing written').toEqual([]);
      expect.soft(s3Of(bad).filter((c) => /^Delete/.test(c.op ?? '')), 'no S3 delete').toEqual([]);
    }
    const r = removeNow('r1', CID.due, { confirm_candidate_id: CID.due }, { tables: w.tables, s3: w.s3, now: NOW, key: 'rec08-ac5-0001' });
    expect(statusOf(r), `remove now (${describe(r)})`).toBe(200);
    expectRemoved(r, w, CID.due, A, [OFFER.due], 'REQUESTED', ['NOT_HIRED']);
    const row = removalRowsOf(r.tables, A);
    expect(row.length, 'one removal log row').toBe(1);
    expect.soft([row[0]!['basis'], row[0]!['by']], 'basis REQUESTED, by the Recruiter\'s person id').toEqual(['REQUESTED', WHO.r1.userId]);
    const only = deleteSetOf(w.tables, CID.due, A);
    const others = (t: Tables) => snapshot(rowsOf(t, STATE).filter((x) => !only.state.has(keyOf(x)) && x['PK'] !== `TENANT#${A}#REMOVED`));
    expect.soft(others(r.tables), 'nothing else in the state table changed').toEqual(others(w.tables));
    const repeat = removeNow('r1', CID.due, { confirm_candidate_id: CID.due }, { tables: r.tables, s3: r.s3, now: NOW, key: 'rec08-ac5-0001' });
    expect.soft(statusOf(repeat), `the same Idempotency-Key again (${describe(repeat)})`).toBe(200);
    expect.soft(snapshot(rowsOf(repeat.tables, STATE)), 'changes nothing in the state table').toEqual(snapshot(rowsOf(r.tables, STATE)));
    expect.soft(snapshot(rowsOf(repeat.tables, REMOVALS)), 'and writes no second log row').toEqual(snapshot(rowsOf(r.tables, REMOVALS)));
    // Someone else re-sending the Recruiter's key gets no saved answer (standing line 8): another Recruiter of A, and B's Recruiter.
    for (const who of ['adder', 'recB'] as Who[]) {
      const stranger = removeNow(who, CID.due, { confirm_candidate_id: CID.due }, { tables: r.tables, s3: r.s3, now: NOW, key: 'rec08-ac5-0001' });
      expect.soft(statusOf(stranger), `${who} re-sending the Recruiter's Idempotency-Key: 404, not the saved 200 (${describe(stranger)})`).toBe(404);
      expect.soft(snapshot(rowsOf(stranger.tables, REMOVALS)), `${who}: no log row`).toEqual(snapshot(rowsOf(r.tables, REMOVALS)));
    }
    const read = getCandidate('r1', CID.due, { tables: r.tables, now: NOW });
    expect(statusOf(read), 'GET /v1/candidates/{id} for the removed candidate').toBe(404);
    // Any stage: a candidate in Screening.
    const s = removeNow('r1', CID.open, { confirm_candidate_id: CID.open }, { tables: w.tables, s3: w.s3, now: NOW, key: 'rec08-ac5-0002' });
    expect(statusOf(s), `a Screening candidate (${describe(s)})`).toBe(200);
    expectRemoved(s, w, CID.open, A, [], 'REQUESTED', ['NOT_HIRED', 'SCREENING']);
    noAi(r, repeat, read, s);
  });

  test('AC-5 Refused: Hired 409 HIRED, live offer 409 OFFER_LIVE; hiring manager and Employee 403; B\'s Recruiter 404', async ({}, testInfo) => {
    once(testInfo);
    const w = removalWorld();
    const opts = { tables: w.tables, s3: w.s3, now: NOW };
    const cases: [string, Run, number, string?][] = [
      ['Hired', removeNow('r1', CID.hired, { confirm_candidate_id: CID.hired }, opts), 409, 'HIRED'],
      ['live offer', removeNow('r1', CID.live, { confirm_candidate_id: CID.live }, opts), 409, 'OFFER_LIVE'],
      ['hiring manager', removeNow('hmA', CID.open, { confirm_candidate_id: CID.open }, opts), 403],
      ['Employee', removeNow('empA', CID.open, { confirm_candidate_id: CID.open }, opts), 403],
      ['company B\'s Recruiter', removeNow('recB', CID.open, { confirm_candidate_id: CID.open }, opts), 404],
      ['an Admin who is not a Recruiter', removeNow('adminA', CID.open, { confirm_candidate_id: CID.open }, opts), 403],
      ['a Recruiter whose recruitment tick was just taken away', call(REC08_FN, 'r1', { method: 'POST', path: `/v1/candidates/${CID.open}/remove-now`, route: '/v1/candidates/{id}/remove-now', pathParameters: { id: CID.open }, body: { confirm_candidate_id: CID.open }, claims: { 'cognito:groups': '[hr_staff]' } }, opts), 403],
    ];
    for (const [what, r, status, code] of cases) {
      expect.soft(statusOf(r), `${what}: ${status} (${describe(r)})`).toBe(status);
      if (code) expect.soft(codeOf(r), `${what}: code ${code}`).toBe(code);
      expect.soft(writesOf(r).filter((c) => (c.table ?? c.input?.TableName) !== 'talent-flow-idempotency-keys').map((c) => c.op), `${what}: nothing written`).toEqual([]);
      expect.soft(s3Of(r).filter((c) => /^Delete/.test(c.op ?? '')), `${what}: no S3 delete`).toEqual([]);
      noAi(r);
    }
  });
});

// ================================================================================================ AC-6

test.describe('REC-08 · AC-6 The removal log', () => {
  test('AC-6 One recruitment-removals row per company run, counts only, no candidate id; Admin reads it; Recruiter 403; B\'s Admin sees none of A\'s', async ({}, testInfo) => {
    once(testInfo);
    const { run } = theJob();
    const a = removalRowsOf(run.tables, A);
    expect(a.length, 'one row for company A\'s run').toBe(1);
    const row = a[0]!;
    expect.soft(String(row['SK']).startsWith(day(NOW)), 'SK starts with the run time').toBe(true);
    expect.soft([row['tenant_id'], row['basis'], row['by']], 'company, RETENTION, SYSTEM').toEqual([A, 'RETENTION', 'SYSTEM']);
    const counts = row['counts'] ?? {};
    for (const k of ['rows', 'events', 'files']) expect.soft(Number.isInteger(counts[k]) && counts[k] >= 0, `counts.${k} is a number`).toBe(true);
    expect.soft(counts['events'], 'the two events rows').toBe(2);
    expect.soft([2, 3], 'the files: two objects or three versions').toContain(counts['files']);
    expect.soft(counts['rows'] >= deleteSetOf(theJob().before.tables, CID.due, A).state.size - 1, 'the rows removed are counted').toBe(true);
    const raw = JSON.stringify(row);
    expect.soft(raw, 'no candidate id').not.toMatch(/CAND-/);
    for (const s of [...NAMES[CID.due]!.split(' '), emailOf(CID.due)]) expect.soft(raw, 'no name or email').not.toContain(s);
    expect.soft(removalRowsOf(run.tables, B).length, 'one row for company B\'s run').toBe(1);
    expect.soft(removalRowsOf(run.tables, C_OFF).length, nh321Landed(REPO) ? 'one row for the module-off company\'s run (D-321.21, child lock rec-08.5)' : 'none for the module-off company').toBe(nh321Landed(REPO) ? 1 : 0);
    const admin = removals('adminA', { tables: run.tables, now: NOW });
    expect(statusOf(admin), `Admin A reads the log (${describe(admin)})`).toBe(200);
    expect.soft(JSON.stringify(bodyOf(admin)), 'with A\'s row').toContain(String(row['at']));
    expect.soft(JSON.stringify(bodyOf(admin)), 'and no candidate id').not.toMatch(/CAND-/);
    expect.soft(statusOf(removals('r1', { tables: run.tables, now: NOW })), 'the Recruiter: 403').toBe(403);
    expect.soft(statusOf(removals('hmA', { tables: run.tables, now: NOW })), 'the hiring manager: 403').toBe(403);
    const b = removals('adminB', { tables: run.tables, now: NOW });
    expect.soft(statusOf(b), 'Admin B reads B\'s log').toBe(200);
    expect.soft(JSON.stringify(bodyOf(b)), 'and sees none of A\'s rows').not.toContain(String(row['SK']));
    expect.soft(JSON.stringify(bodyOf(b)), 'nor A\'s company').not.toContain(A);
    // Standing 6 (lock check round 1, line 1): B's Admin sends A's id in the query string and the headers; the company still comes from
    // B's own sign-in, so B sees B's log only (or is refused), never A's rows.
    const sneaky = removals('adminB', { tables: run.tables, now: NOW }, aIdEverywhere(A));
    expect.soft([200, 400, 403], `Admin B with A's id in the query and headers: B's own log or a refusal (${describe(sneaky)})`).toContain(statusOf(sneaky));
    // The answer has no SK or company in it, so compare whole answers: A's log and B's log differ (B's run counts differ from A's), and
    // the sneaky call answers exactly B's own log, never A's.
    expect(JSON.stringify(bodyOf(admin)), 'precondition: A\'s log and B\'s log are not the same answer').not.toEqual(JSON.stringify(bodyOf(b)));
    if (statusOf(sneaky) === 200) expect.soft(bodyOf(sneaky), 'B\'s own log, exactly').toEqual(bodyOf(b));
    expect.soft(JSON.stringify(bodyOf(sneaky) ?? ''), 'not A\'s log').not.toEqual(JSON.stringify(bodyOf(admin)));
    expect.soft(JSON.stringify(bodyOf(sneaky) ?? ''), 'and none of A\'s rows').not.toContain(String(row['SK']));
    expect.soft(JSON.stringify(bodyOf(sneaky) ?? ''), 'nor A\'s company').not.toContain(A);
    expect.soft(writesOf(sneaky), 'and nothing is written').toEqual([]);
    noAi(admin, b, sneaky);
  });
});

// ================================================================================================ AC-7

test.describe('REC-08 · AC-7 The view log', () => {
  const T0 = '2026-11-15T09:01:00.000Z';
  const viewRowsOf = (t: Tables, id: string) => rowsOf(t, STATE).filter((r) => r['PK'] === `TENANT#${A}#VIEWS#${id}`);
  const auditRows = (t: Tables) => rowsOf(t, STATE).filter((r) => r['PK'] === `TENANT#${A}#AUDIT`);
  function expectView(r: Run, before: Tables, id: string, kind: string, offerId?: string) {
    expect(statusOf(r), `${kind}: 200 (${describe(r)})`).toBe(200);
    const rows = viewRowsOf(r.tables, id).filter((x) => x['kind'] === kind && !viewRowsOf(before, id).some((y) => keyOf(y) === keyOf(x)));
    expect(rows.length, `${kind}: one new row under TENANT#<t>#VIEWS#<candidate>`).toBe(1);
    const v = rows[0]!;
    expect.soft(String(v['SK']).startsWith(`${kind}#${WHO.r1.userId}#`), `${kind}: SK <kind>#<person>#<slot>`).toBe(true);
    expect.soft([v['tenant_id'], v['person_id'], v['candidate_id']], `${kind}: company, person, candidate`).toEqual([A, WHO.r1.userId, id]);
    if (offerId) expect.soft(v['offer_id'], `${kind}: the offer id`).toBe(offerId);
    const ttl = Number(v['view_expires_at']) - Date.parse(T0) / 1000;
    expect.soft(ttl >= 729 * 86400 && ttl <= 732 * 86400, `${kind}: view_expires_at 24 months on, in seconds (${v['view_expires_at']})`).toBe(true);
    expect.soft(day(v['at']), `${kind}: at`).toBe(day(T0));
    const allowed = ['PK', 'SK', 'tenant_id', 'person_id', 'kind', 'candidate_id', 'offer_id', 'at', 'view_expires_at'];
    expect.soft(Object.keys(v).filter((k) => !allowed.includes(k)), `${kind}: no other field (no name, no salary)`).toEqual([]);
    expect.soft(snapshot(auditRows(r.tables)), `${kind}: no AUDIT row is written`).toEqual(snapshot(auditRows(before)));
  }

  test('AC-7 The candidate record, the scores and the salary reveal each write one row with view_expires_at 24 months on; the reveal writes no AUDIT row', async ({}, testInfo) => {
    once(testInfo);
    const w = removalWorld();
    const opts = { tables: w.tables, s3: w.s3, now: T0 };
    expectView(getCandidate('r1', CID.notDue, opts), w.tables, CID.notDue, 'CANDIDATE_VIEWED');
    expectView(getScores('r1', CID.due, opts), w.tables, CID.due, 'SCORES_VIEWED');
    const rv = revealSalary('r1', OFFER.due, opts);
    expectView(rv, w.tables, CID.due, 'OFFER_SALARY_VIEWED', OFFER.due);
    expect.soft(writesTo(rv, STATE).length, 'the reveal writes exactly one row').toBe(1);
  });

  test('AC-7 Two reads by the same person in one 10-minute slot write one row', async ({}, testInfo) => {
    once(testInfo);
    const w = removalWorld();
    const one = getCandidate('r1', CID.notDue, { tables: w.tables, now: T0 });
    const two = getCandidate('r1', CID.notDue, { tables: one.tables, now: '2026-11-15T09:03:00.000Z' });
    expect(statusOf(two), `the second read: 200 (${describe(two)})`).toBe(200);
    expect(viewRowsOf(two.tables, CID.notDue).filter((x) => x['kind'] === 'CANDIDATE_VIEWED').length, 'one row for both').toBe(1);
  });

  test('AC-7 A failed write does not block the record or scores read and is counted; the salary stays hidden (REC-05); lists write none; 403 and another company\'s 404 write none', async ({}, testInfo) => {
    once(testInfo);
    const w = removalWorld();
    const fail = { service: 'dynamodb', ops: ['PutItem'], tables: [STATE], message: 'fake DynamoDB: throttled' };
    // T12: the salary reveal keeps REC-05's locked rule (rec-05 AC-8): no salary when its row cannot be written. D-REC-8.1 covers the
    // record and the scores.
    const reveal = revealSalary('r1', OFFER.due, { tables: w.tables, now: T0, fail });
    expect.soft(statusOf(reveal), `OFFER_SALARY_VIEWED with the view write failing: 500, as REC-05 (${describe(reveal)})`).toBe(500);
    const readers: [string, string, (o: any) => Run][] = [
      ['getCandidate', 'CANDIDATE_VIEWED', (o) => getCandidate('r1', CID.notDue, o)],
      ['submitVote', 'SCORES_VIEWED', (o) => getScores('r1', CID.due, o)],
    ];
    for (const [fn, kind, read] of readers) {
      const r = read({ tables: w.tables, now: T0, fail });
      expect.soft(statusOf(r), `${kind} with the view write failing: still 200 (${describe(r)})`).toBe(200);
      expect.soft(logText(r), `${kind}: "View log not written" is logged`).toContain('View log not written');
      const line = logsOf(r).filter((c) => String(c.message).includes('View log not written')).map((c) => `${c.message} ${JSON.stringify(c.extra ?? '')}`).join(' ');
      expect.soft(line, `${kind}: with no ids`).not.toMatch(new RegExp(`${CID.notDue}|${CID.due}|${OFFER.due}|${WHO.r1.userId}|${A}`));
      expect.soft(countedForAlarm(r, fn), `${kind}: counted on a metric an alarm watches (T9, ${fn}'s log group)`).toBe(true);
    }
    const list = listCandidates('r1', { tables: w.tables, now: T0 });
    expect.soft(statusOf(list), `the list (${describe(list)})`).toBe(200);
    expect.soft(writesTo(list, STATE), 'a list writes no view row').toEqual([]);
    const denied: [string, Run, number][] = [
      ['company B\'s Recruiter reads A\'s candidate', getCandidate('recB', CID.notDue, { tables: w.tables, now: T0 }), 404],
      ['company B\'s Recruiter reads A\'s scores', getScores('recB', CID.due, { tables: w.tables, now: T0 }), 404],
      ['company B\'s Recruiter reveals A\'s salary', revealSalary('recB', OFFER.due, { tables: w.tables, now: T0 }), 404],
      ['an Employee reads a candidate', getCandidate('empA', CID.notDue, { tables: w.tables, now: T0 }), 403],
      ['a removed or unknown candidate', getCandidate('r1', cand('NOSUCH'), { tables: w.tables, now: T0 }), 404],
    ];
    for (const [what, r, status] of denied) {
      expect.soft([403, 404], `${what}: refused (${describe(r)})`).toContain(statusOf(r));
      if (status === 404) expect.soft(statusOf(r), `${what}: 404`).toBe(404);
      expect.soft(writesTo(r, STATE), `${what}: no view row`).toEqual([]);
    }
  });

  test('AC-7 Admin reads a candidate\'s views; Recruiter 403; B\'s Admin 404', async ({}, testInfo) => {
    once(testInfo);
    const w = removalWorld();
    const read = getCandidate('r1', CID.notDue, { tables: w.tables, now: T0 });
    const a = views('adminA', CID.notDue, { tables: read.tables, now: T0 });
    expect(statusOf(a), `Admin A (${describe(a)})`).toBe(200);
    const raw = JSON.stringify(bodyOf(a));
    expect.soft(raw, 'the Recruiter\'s person id').toContain(WHO.r1.userId);
    expect.soft(raw, 'the kind').toContain('CANDIDATE_VIEWED');
    const older = views('adminA', CID.due, { tables: read.tables, now: T0 });
    expect.soft(JSON.stringify(bodyOf(older)), 'an older view of another candidate is listed under that candidate').toContain('2026-01-20T08:00:00.000Z');
    expect.soft(statusOf(views('r1', CID.notDue, { tables: read.tables, now: T0 })), 'the Recruiter: 403').toBe(403);
    expect.soft(statusOf(views('hmA', CID.notDue, { tables: read.tables, now: T0 })), 'the hiring manager: 403').toBe(403);
    expect.soft(statusOf(views('adminB', CID.notDue, { tables: read.tables, now: T0 })), 'company B\'s Admin: 404').toBe(404);
    noAi(read, a);
  });
});

// ================================================================================================ AC-8

test.describe('REC-08 · AC-8 Terraform', () => {
  const base = () => JSON.parse(readFileSync(join(here, 'support', 'rec-08', 'baseline-b48d946.json'), 'utf8')) as { lines: Record<string, string[]>; env: Record<string, Record<string, string>>; stateHash: string };
  const linesOfFn = (fn: string) => {
    const found = lambdaNamed(fn);
    if (found.length !== 1) return { stack: 'talent-flow-infra' as Stack, lines: [`${found.length} functions named ${fn}`] };
    const role = roleResourceOf(found[0]!.block);
    return { stack: found[0]!.stack, lines: Object.values(policyLines()).filter((x) => x.stack === found[0]!.stack && x.role === role).flatMap((x) => x.pairs ?? [`unreadable ${x.squash}`]).sort() };
  };

  test('AC-8 talent_flow_state: the remove-on-index GSI (tenant_id, remove_on, KEYS_ONLY) and TTL on view_expires_at only, no other change', async ({}, testInfo) => {
    once(testInfo);
    const state = blocks([join(REPO, 'talent-flow-infra', 'talent-flow-dynamodb.tf')], 'resource').find((b) => b.labels[0] === 'aws_dynamodb_table' && b.labels[1] === 'talent_flow_state');
    expect(state, 'the talent_flow_state block is found').toBeTruthy();
    const body = stripComments(state!.body);
    const gsi = [...body.matchAll(/global_secondary_index\s*\{([^}]*)\}/g)].map((m) => attributes(m[1]!)).find((a) => a.get('name') === '"remove-on-index"');
    expect(gsi, 'a global_secondary_index named remove-on-index').toBeTruthy();
    expect.soft([gsi?.get('hash_key'), gsi?.get('range_key'), gsi?.get('projection_type')], 'hash tenant_id, range remove_on, KEYS_ONLY').toEqual(['"tenant_id"', '"remove_on"', '"KEYS_ONLY"']);
    const attrs = [...body.matchAll(/attribute\s*\{([^}]*)\}/g)].map((m) => attributes(m[1]!));
    for (const n of ['tenant_id', 'remove_on']) expect.soft(attrs.find((a) => a.get('name') === `"${n}"`)?.get('type'), `attribute ${n} is a string`).toBe('"S"');
    const ttl = [...body.matchAll(/ttl\s*\{([^}]*)\}/g)].map((m) => attributes(m[1]!));
    expect(ttl.length, 'one ttl block').toBe(1);
    expect.soft([ttl[0]?.get('attribute_name'), ttl[0]?.get('enabled')], 'on view_expires_at, enabled').toEqual(['"view_expires_at"', 'true']);
    const sha = createHash('sha256').update(stateBlockWithoutRec08(state!.raw).replace(/\s+/g, ' ').trim()).digest('hex');
    expect(sha, 'with those two additions taken out, the block is as on develop b48d946').toBe(base().stateHash);
  });

  test('AC-8 The recruitment-removals table, the two rules (schedule cron(0 1 * * ? *), state from the variable; CandidateCreated), their targets and invoke permissions; the four routes', async ({}, testInfo) => {
    once(testInfo);
    const l = rec08Lambda();
    expect(l, `one aws_lambda_function named ${REC08_FN}`).toBeTruthy();
    expect(lambdaNamed(REC08_FN).length, 'exactly one').toBe(1);
    const st = l!.stack;
    const tables = STACKS.flatMap((s) => resourcesOf(s, 'aws_dynamodb_table').map((b) => ({ s, b, a: attributes(b.body) }))).filter((x) => valueOf(x.s, x.a.get('name')) === 'recruitment-removals');
    expect(tables.length, 'one table named recruitment-removals').toBe(1);
    // Lock check round 1, line 4: the exact set REC-08 adds. Every resource under a REC-08 label, by type, within its bounds; no other type;
    // the one REC-08 table is recruitment-removals; and both stacks hold exactly one table more than develop's 31.
    const mine = STACKS.flatMap((s) => blocks(filesOf(s), 'resource').filter((b) => REC08_LABEL.test(b.labels[1] ?? '')).map((b) => ({ s, b })));
    const byType: Record<string, number> = {};
    for (const { b } of mine) byType[b.labels[0]!] = (byType[b.labels[0]!] ?? 0) + 1;
    expect.soft(Object.keys(byType).filter((k) => !REC08_RESOURCE_BOUNDS[k]).sort(), `no other resource type under a REC-08 label (${JSON.stringify(byType)})`).toEqual([]);
    for (const [k, [lo, hi]] of Object.entries(REC08_RESOURCE_BOUNDS)) expect.soft((byType[k] ?? 0) >= lo && (byType[k] ?? 0) <= hi, `${k}: ${lo} to ${hi} under REC-08 labels (found ${byType[k] ?? 0})`).toBe(true);
    expect.soft(mine.filter(({ b }) => b.labels[0] === 'aws_dynamodb_table').map(({ b }) => isRec08Table(b)), 'the one REC-08 table is recruitment-removals').toEqual([true]);
    expect.soft(STACKS.flatMap((s) => resourcesOf(s, 'aws_dynamodb_table')).filter((b) => !isNh365Table(b) /* NH-365 (child lock rec-08.3): core-people, judged in nh-365.spec.ts AC-1 */ && !isNh458Table(b) && !isNh527Table(b) /* child lock nh-527.1 */ /* child lock nh-458.1: the help desk's table, judged in nh-458.spec.ts AC-12 */).length, 'both stacks: 32 tables (develop\'s 31 and recruitment-removals)').toBe(32);
    const t = tables[0]!;
    expect.soft([t.a.get('hash_key'), t.a.get('range_key')], 'keys PK, SK').toEqual(['"PK"', '"SK"']);
    const tb = stripComments(t.b.body);
    expect.soft(/point_in_time_recovery\s*\{[^}]*enabled\s*=\s*true/.test(tb), 'point-in-time recovery on').toBe(true);
    expect.soft(/server_side_encryption\s*\{[^}]*enabled\s*=\s*true[^}]*kms_key_arn\s*=\s*(aws_kms_key\.talent_flow_state\.arn|data\.aws_kms_key\.talent_flow\.arn)/.test(tb), 'encrypted with the talent-flow key').toBe(true);
    const rules = STACKS.flatMap((s) => resourcesOf(s, 'aws_cloudwatch_event_rule').map((b) => ({ s, b, a: attributes(b.body) })));
    const sched = rules.filter((r) => valueOf(r.s, r.a.get('name')) === 'remove-expired-candidates');
    expect(sched.length, 'one rule named remove-expired-candidates').toBe(1);
    expect.soft(/schedule_expression\s*=\s*"([^"]*)"/.exec(stripComments(sched[0]!.b.body))?.[1], 'cron(0 1 * * ? *)').toBe('cron(0 1 * * ? *)');
    expect.soft(sched[0]!.a.get('state')?.replace(/\s+/g, ''), 'state from remove_expired_candidates_enabled').toBe('var.remove_expired_candidates_enabled?"ENABLED":"DISABLED"');
    const created = rules.filter((r) => /CandidateCreated/.test(r.b.body) && /talent-flow\.candidates/.test(r.b.body) && REC08_LABEL.test(r.b.labels[1]!));
    expect(created.length, 'one new rule on CandidateCreated from talent-flow.candidates').toBe(1);
    expect.soft(valueOf(created[0]!.s, created[0]!.a.get('name')), 'not named talent-flow-candidate-created').not.toBe('talent-flow-candidate-created');
    const targets = STACKS.flatMap((s) => resourcesOf(s, 'aws_cloudwatch_event_target').map((b) => attributes(b.body)));
    const perms = STACKS.flatMap((s) => resourcesOf(s, 'aws_lambda_permission').map((b) => attributes(b.body)));
    const fnRef = `aws_lambda_function.${l!.label}`;
    for (const r of [sched[0]!, created[0]!]) {
      const ref = `aws_cloudwatch_event_rule.${r.b.labels[1]}`;
      expect.soft(targets.some((a) => a.get('rule') === `${ref}.name` && a.get('arn') === `${fnRef}.arn`), `${r.b.labels[1]}: a target that is the new Lambda`).toBe(true);
      expect.soft(perms.some((a) => a.get('principal') === '"events.amazonaws.com"' && a.get('source_arn') === `${ref}.arn` && a.get('function_name') === `${fnRef}.function_name`), `${r.b.labels[1]}: an invoke permission for that rule only`).toBe(true);
      if (r === created[0]!) expect.soft(/event_bus_name\s*=/.test(r.b.body), 'the CandidateCreated rule is on the TalentFlow bus').toBe(true);
    }
    const integ = STACKS.flatMap((s) => resourcesOf(s, 'aws_apigatewayv2_integration').map((b) => ({ b, a: attributes(b.body) }))).filter((x) => x.a.get('integration_uri') === `${fnRef}.invoke_arn`);
    expect(integ.length, 'one API integration for the new Lambda').toBe(1);
    const routes = STACKS.flatMap((s) => resourcesOf(s, 'aws_apigatewayv2_route').map((b) => attributes(b.body))).filter((a) => a.get('target') === `"integrations/\${aws_apigatewayv2_integration.${integ[0]!.b.labels[1]}.id}"`);
    expect.soft(routes.map((a) => a.get('route_key')).sort(), 'the four routes, nothing else').toEqual(['"GET /v1/candidates/{id}/views"', '"GET /v1/recruitment/removals"', '"POST /v1/candidates/{id}/notice/resend"', '"POST /v1/candidates/{id}/remove-now"'].map((k) => k.replace(/\s+/g, '')).sort());
    for (const a of routes) expect.soft([a.get('authorization_type'), a.get('authorizer_id')], `${a.get('route_key')}: behind the Cognito authorizer`).toEqual(['"JWT"', 'aws_apigatewayv2_authorizer.talent_flow_api_cognito.id']);
    expect.soft(perms.some((a) => a.get('principal') === '"apigateway.amazonaws.com"' && a.get('function_name') === `${fnRef}.function_name`), 'an API invoke permission').toBe(true);
    const env = tfSettingsOf(lambdaNamed(REC08_FN)[0]!.block);
    expect.soft(env.get('CANDIDATE_NOTICE_ENABLED')?.replace(/\s+/g, ''), 'CANDIDATE_NOTICE_ENABLED from candidate_notice_enabled').toMatch(/^(var\.candidate_notice_enabled|tostring\(var\.candidate_notice_enabled\)|var\.candidate_notice_enabled\?"true":"false"|"\$\{var\.candidate_notice_enabled\}")$/);
    expect.soft(st, 'in a known stack').toMatch(/^(infra|talent-flow-infra)$/);
  });

  test('AC-8 The three variables and their defaults; remove_expired_candidates_enabled = true only in talent-flow-infra/env/dev.tfvars; candidate_notice_enabled in no tfvars file', async ({}, testInfo) => {
    once(testInfo);
    const vars = STACKS.flatMap((s) => blocks(readdirSync(join(REPO, s)).filter((f) => f.endsWith('.tf')).map((f) => join(REPO, s, f)), 'variable').map((b) => ({ s, b })));
    const v = (n: string) => vars.filter((x) => x.b.labels[0] === n);
    for (const [n, def] of [['candidate_notice_enabled', 'false'], ['candidate_notice_mode', '"TEST_ADDRESS"'], ['remove_expired_candidates_enabled', 'false']] as const) {
      expect(v(n).length, `one variable ${n}`).toBe(1);
      expect.soft(attributes(v(n)[0]!.b.body).get('default'), `${n} defaults to ${def}`).toBe(def);
    }
    const mode = stripComments(v('candidate_notice_mode')[0]?.b.body ?? '');
    expect.soft(/validation\s*\{/.test(mode) && /TEST_ADDRESS/.test(mode.replace(/default\s*=.*$/m, '')) && /REAL/.test(mode), 'candidate_notice_mode is validated to TEST_ADDRESS or REAL').toBe(true);
    const tfvars = execFileSync('git', ['ls-files', '*.tfvars'], { cwd: REPO, encoding: 'utf8' }).split('\n').filter(Boolean);
    const withRemove = tfvars.filter((f) => /^\s*remove_expired_candidates_enabled\s*=/m.test(stripComments(text(f))));
    expect.soft(withRemove, 'remove_expired_candidates_enabled is set only in talent-flow-infra/env/dev.tfvars').toEqual(['talent-flow-infra/env/dev.tfvars']);
    expect.soft(/^\s*remove_expired_candidates_enabled\s*=\s*true\s*$/m.test(stripComments(text('talent-flow-infra/env/dev.tfvars'))), 'to true').toBe(true);
    expect.soft(tfvars.filter((f) => /candidate_notice_enabled/.test(stripComments(text(f)))), 'candidate_notice_enabled is in no tfvars file').toEqual([]);
    expect.soft(tfvars.filter((f) => /candidate_notice_mode\s*=\s*"REAL"/.test(stripComments(text(f)))), 'no tfvars file sets the notice to REAL').toEqual([]);
  });

  test('AC-8 The new role holds exactly the rule 8 actions: S3 deletes only on .../recruitment/*, ListBucketVersions only with the recruitment/* prefix condition, no "*" action', async ({}, testInfo) => {
    once(testInfo);
    const l = rec08Lambda();
    expect(l?.role, 'the new Lambda runs as its own role').toBeTruthy();
    const sharing = resourcesOf(l!.stack, 'aws_lambda_function').filter((b) => roleResourceOf(b) === l!.role).length;
    expect.soft(sharing, 'no other Lambda shares the role').toBe(1);
    const keys = rec08PolicyKeys();
    expect(keys.length, 'the role has its policy').toBeGreaterThan(0);
    const lines = keys.flatMap((k) => policyLines()[k]!.pairs ?? [`unreadable ${policyLines()[k]!.squash}`]);
    const bad = lines.filter((x) => !ruleOf(x, l!.stack));
    expect(bad, 'every line is one rule 8 allows (support/rec-08/grants.ts REC08_RULES)').toEqual([]);
    for (const rule of REC08_RULES.filter((r) => r.required)) {
      const have = lines.filter((x) => ruleOf(x, l!.stack) === rule).map((x) => partsOf(x).action.split(':')[1]);
      for (const a of rule.required!) expect.soft(have, `${rule.what}: ${a}`).toContain(a);
    }
    expect.soft(lines.filter((x) => /^\S+ (\*|[a-z0-9-]+:\*)\s/.test(x)), 'no "*" action').toEqual([]);
    expect.soft(lines.filter((x) => /^Deny /.test(x) || /NotAction|NotResource/.test(x)), 'plain Allow lines only').toEqual([]);
    expect.soft(lines.filter((x) => /^Allow s3:/.test(x) && /Delete/.test(x) && !/\/recruitment\/\*$/.test(resolveResource(l!.stack, partsOf(x).resource))), 'no S3 delete outside recruitment/').toEqual([]);
    const attach = STACKS.flatMap((s) => [...resourcesOf(s, 'aws_iam_role_policy_attachment'), ...resourcesOf(s, 'aws_iam_policy_attachment')]).filter((b) => new RegExp(`aws_iam_role\\.${l!.role}\\.`).test(b.body));
    expect.soft(attach.map((b) => b.labels[1]), 'no managed policy on the role').toEqual([]);
  });

  test('AC-8 getCandidate gains exactly one line (PutItem on the state table); submitVote, manageOffers and the sender keep theirs; the sender gets the two notice settings', async ({}, testInfo) => {
    once(testInfo);
    const b = base();
    const gc = linesOfFn('getCandidate');
    const added = gc.lines.filter((x) => !b.lines['getCandidate']!.includes(x));
    const removed = b.lines['getCandidate']!.filter((x) => !gc.lines.includes(x));
    expect(removed, 'getCandidate loses no line').toEqual([]);
    expect(added.length, 'getCandidate gains one line').toBe(1);
    expect(isRec08GetCandidateLine(added[0] ?? '', gc.stack), `that line is PutItem on talent-flow-state (${added[0]})`).toBe(true);
    for (const fn of ['submitVote', 'manageOffers', 'sendTalentFlowNotification', 'recordNotHired', 'createCandidate']) {
      expect.soft(linesOfFn(fn).lines.filter((x) => !(fn === 'submitVote' && isNh302Grant(x, 'submit_vote'))) /* child lock nh-302.1 */.filter((x) => !(fn === 'manageOffers' && x === NH367_GRANT)) /* child lock rec-08.4: NH-367's one exact line */, `${fn}: the same grants as on develop b48d946`).toEqual([...b.lines[fn]!].filter((x) => !isNh252Lost(x, `${linesOfFn(fn).stack}/${fn === 'createCandidate' ? 'create_candidate' : fn}`)).sort()); // NH-252 (lock nh-252): createCandidate's config GetItem is removed (rule 4)
    }
    const env = Object.fromEntries(tfSettingsOf(lambdaNamed('sendTalentFlowNotification')[0]!.block));
    const before = b.env['sendTalentFlowNotification']!;
    expect.soft(Object.fromEntries(Object.entries(env).filter(([k]) => k in before)), 'the sender\'s other settings are unchanged').toEqual(before);
    const added2 = Object.keys(env).filter((k) => !(k in before)).sort();
    expect.soft(added2, 'two new settings').toEqual(['CANDIDATE_NOTICE_MODE', 'CANDIDATE_NOTICE_TEST_EMAIL']);
    expect.soft(env['CANDIDATE_NOTICE_MODE'], 'the mode from the variable').toBe('var.candidate_notice_mode');
    expect.soft(env['CANDIDATE_NOTICE_TEST_EMAIL'], 'a blackhole test address').toMatch(/^"[^"@]+@blackhole\.postmarkapp\.com"$/);
    expect.soft(Object.fromEntries(tfSettingsOf(lambdaNamed('createCandidate')[0]!.block)), 'createCandidate\'s settings are unchanged').toEqual(b.env['createCandidate']);
  });

  test('AC-8 No aws_dynamodb_table_item; the Lambda on the alarm and dashboard lists; alarms on removal failures and view-log failures', async ({}, testInfo) => {
    once(testInfo);
    expect.soft(STACKS.flatMap((s) => resourcesOf(s, 'aws_dynamodb_table_item').map((x) => x.labels[1])), 'no table rows in Terraform').toEqual([]);
    for (const f of ['infra/alarms.tf', 'infra/dashboards.tf']) {
      const m = blocks([join(REPO, f)], 'module')[0];
      expect.soft(/"recruitmentPrivacy"/.test(stripComments(/lambda_names\s*=\s*\[[^\]]*\]/.exec(m?.body ?? '')?.[0] ?? '')), `${f}: recruitmentPrivacy is on lambda_names`).toBe(true);
    }
    const { metrics, filters } = alarmed();
    const own = filters.filter((f) => f.logGroup === `/aws/lambda/${REC08_FN}` && metrics.has(`${f.namespace}|${f.metric}`));
    const viaMetric = [...metrics].some((m) => /remov/i.test(m));
    expect.soft(own.length > 0 || viaMetric, 'an alarm counts removal failures (a filter on the new Lambda\'s log group, or a metric)').toBe(true);
    for (const fn of ['getCandidate', 'submitVote', 'manageOffers']) {
      const f = filters.filter((x) => x.logGroup === `/aws/lambda/${fn}` && metrics.has(`${x.namespace}|${x.metric}`) && /View log not written/.test(x.pattern));
      const emf = [...metrics].some((m) => /view/i.test(m));
      expect.soft(f.length > 0 || emf, `${fn}: an alarm counts "View log not written"`).toBe(true);
    }
  });
});

// ================================================================================================ AC-10 on pepla-dev

test.describe('REC-08 · On pepla-dev', () => {
  test('AC-10 The job removes the seeded due candidate (rows, object versions, tombstone) and leaves the rest; remove-now; the view log; a new candidate shows NOT_SENT_DISABLED @pepla-dev', async ({ page }, testInfo) => {
    test.skip(!ON_DEV, 'pepla-dev only: the no-backend run covers every rule above.');
    test.setTimeout(6 * 60_000);
    const devIds = JSON.parse(readFileSync(join(here, 'support', 'rec-08', 'dev-ids.json'), 'utf8')) as Record<string, any>;
    const mine = devIds[testInfo.project.name === 'desktop-1280' ? 'desktop' : 'phone'] as Record<string, string>;
    expect(mine, `the seed rows for ${testInfo.project.name} (support/rec-08/dev-ids.json)`).toBeTruthy();
    const env = (k: string) => process.env[k] ?? '';
    const { devEnv } = await import('./support/ten-02/dev');
    const { region, clientId } = devEnv();
    const oldEnv = join(REPO, 'hr-portal', 'src', 'environments', 'environment.ts');
    const tfApi = (/talentFlow\s*:\s*\{[^}]*?apiUrl\s*:\s*['"`]([^'"`]+)['"`]/s.exec(existsSync(oldEnv) ? readFileSync(oldEnv, 'utf8') : '')?.[1] ?? '').replace(/\/+$/, '').replace(/\/v1$/, '');
    expect(tfApi, 'the TalentFlow API address is written for pepla-dev').toMatch(/^https:\/\//);
    const signIn = async (p: string) => {
      expect(env(`${p}_EMAIL`) && env(`${p}_PASSWORD`), `the ${p} test login is set`).toBeTruthy();
      const r = await page.request.post(`https://cognito-idp.${region}.amazonaws.com/`, {
        headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'AWSCognitoIdentityProviderService.InitiateAuth' },
        data: JSON.stringify({ AuthFlow: 'USER_PASSWORD_AUTH', ClientId: clientId, AuthParameters: { USERNAME: env(`${p}_EMAIL`), PASSWORD: env(`${p}_PASSWORD`) } }),
      });
      expect(r.status(), `${p} signs in at Cognito`).toBe(200);
      return ((await r.json()) as any).AuthenticationResult.IdToken as string;
    };
    const claims = (token: string) => JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString('utf8'));
    const ask = (token: string, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
      page.request.fetch(`${tfApi}${path}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...headers }, data: body === undefined ? undefined : JSON.stringify(body), failOnStatusCode: false });
    const aws = (args: string[]) => JSON.parse(execFileSync('aws', [...args, '--region', region, '--output', 'json'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }) || '{}');
    const query = (pk: string) => (aws(['dynamodb', 'query', '--table-name', 'talent-flow-state', '--consistent-read', '--key-condition-expression', 'PK = :p', '--expression-attribute-values', JSON.stringify({ ':p': { S: pk } })]).Items ?? []) as any[];
    const getItem = (pk: string, sk: string) => aws(['dynamodb', 'get-item', '--table-name', 'talent-flow-state', '--consistent-read', '--key', JSON.stringify({ PK: { S: pk }, SK: { S: sk } })]).Item;
    const hr = await signIn('E2E_HR');
    const tenant = String(claims(hr).tenant_id ?? '');
    const person = String(claims(hr).user_id ?? claims(hr).sub);
    expect(tenant, 'the Recruiter login carries its company').toMatch(/^ten_/);
    const bucket = String(devIds['bucket']);
    const letterPrefix = `recruitment/${tenant}/offers/${mine['offer']}/`;

    // The job, invoked as the schedule would (the CI deploy role may invoke it: bootstrap/dev/main.tf denies only the six AI Lambdas).
    mkdirSync(testInfo.outputDir, { recursive: true });
    const out = join(testInfo.outputDir, 'rec08-invoke.json');
    execFileSync('aws', ['lambda', 'invoke', '--region', region, '--function-name', REC08_FN, '--cli-binary-format', 'raw-in-base64-out', '--payload',
      JSON.stringify({ version: '0', id: `rec08-dev-${Date.now()}`, 'detail-type': 'Scheduled Event', source: 'aws.events', time: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'), region, resources: [], detail: {} }), out], { encoding: 'utf8' });
    const answer = readFileSync(out, 'utf8');
    expect(answer, 'the run did not fail').not.toMatch(/errorMessage|errorType/);
    expect(query(`CANDIDATE#${mine['due']}`), 'the due candidate\'s rows are gone').toEqual([]);
    expect(getItem(`OFFER#${mine['offer']}`, 'OFFER'), 'its offer row is gone').toBeUndefined();
    const versions = aws(['s3api', 'list-object-versions', '--bucket', bucket, '--prefix', letterPrefix]);
    expect(versions.Versions ?? [], 'every version of its letter is gone').toEqual([]);
    const tomb = getItem(`TENANT#${tenant}#REMOVED`, mine['due']!);
    expect(tomb, 'its tombstone exists').toBeTruthy();
    expect.soft(tomb?.basis?.S, 'basis RETENTION').toBe('RETENTION');
    for (const k of ['notDue', 'hired', 'removeNow']) expect(getItem(`CANDIDATE#${mine[k]}`, 'SAGA'), `the ${k} candidate remains`).toBeTruthy();
    const bSaga = getItem(`CANDIDATE#${mine['bKeep']}`, 'SAGA');
    expect(bSaga, 'company B\'s candidate remains').toBeTruthy();
    expect(query(`CANDIDATE#${mine['bKeep']}`).length, 'with its rows, including the stray row in A\'s index').toBeGreaterThanOrEqual(2);

    // Remove now, by the Recruiter login.
    const rn = await ask(hr, 'POST', `/v1/candidates/${mine['removeNow']}/remove-now`, { confirm_candidate_id: mine['removeNow'] }, { 'Idempotency-Key': `rec08-dev-${testInfo.project.name}-${Date.now()}` });
    expect(rn.status(), `remove-now by the Recruiter (${await rn.text()})`).toBe(200);
    expect(query(`CANDIDATE#${mine['removeNow']}`), 'its rows are gone').toEqual([]);
    expect((await ask(hr, 'GET', `/v1/candidates/${mine['removeNow']}`)).status(), 'and GET answers 404').toBe(404);
    expect(getItem(`TENANT#${tenant}#REMOVED`, mine['removeNow']!)?.basis?.S, 'its tombstone says REQUESTED').toBe('REQUESTED');

    // The view log shows the Recruiter's read of a remaining candidate.
    const read = await ask(hr, 'GET', `/v1/candidates/${mine['notDue']}`);
    expect(read.status(), 'the Recruiter reads the not-due candidate').toBe(200);
    const seen = query(`TENANT#${tenant}#VIEWS#${mine['notDue']}`);
    expect(seen.some((v) => v.person_id?.S === person && v.kind?.S === 'CANDIDATE_VIEWED' && Number(v.view_expires_at?.N) > Date.now() / 1000 + 700 * 86400), 'a view row for the Recruiter, 24 months to live').toBe(true);

    // A new candidate: the notice is off on pepla-dev.
    const run = `${testInfo.project.name === 'desktop-1280' ? 'd' : 'p'}${Date.now()}`;
    const made = await ask(hr, 'POST', '/v1/candidates', { first_name: 'Rec', last_name: 'Seed-Removal', email: `rec08.${run}@example.com`, role_id: String(devIds['role']), phone: '082 555 0108', source: 'Referral', idempotencyKey: `rec08-${run}` });
    expect(made.status(), `HR adds a candidate (${await made.text()})`).toBe(201);
    const newId = String(((await made.json()) as any).candidateId);
    let status = '';
    for (let i = 0; i < 30 && status !== 'NOT_SENT_DISABLED'; i++) {
      status = String(getItem(`CANDIDATE#${newId}`, 'SAGA')?.notice?.M?.status?.S ?? '');
      if (status !== 'NOT_SENT_DISABLED') await page.waitForTimeout(2000);
    }
    expect(status, 'the new candidate shows NOT_SENT_DISABLED').toBe('NOT_SENT_DISABLED');
    // Leave nothing behind: remove the new candidate the same way.
    const clean = await ask(hr, 'POST', `/v1/candidates/${newId}/remove-now`, { confirm_candidate_id: newId }, { 'Idempotency-Key': `rec08-clean-${run}` });
    expect.soft(clean.status(), 'the new candidate is removed again').toBe(200);
  });

  test('AC-10 The pepla-dev seed writes the rows the test above reads, one set per width (text)', async ({}, testInfo) => {
    once(testInfo);
    const devIds = JSON.parse(readFileSync(join(here, 'support', 'rec-08', 'dev-ids.json'), 'utf8')) as Record<string, any>;
    for (const width of ['desktop', 'phone']) {
      expect(devIds[width], `dev-ids.json has the ${width} rows`).toBeTruthy();
      for (const k of ['due', 'notDue', 'hired', 'bKeep', 'removeNow', 'offer']) expect.soft(devIds[width][k], `${width}: ${k}`).toBeTruthy();
    }
    const seed = text('scripts/ci/seed-dev.py');
    const fn = /def seed_rec08\([\s\S]*?(?=\ndef )/.exec(seed)?.[0] ?? '';
    expect(fn !== '', 'seed-dev.py has seed_rec08').toBe(true);
    expect(/seed_rec08\(/.test(seed.replace(fn, '')), 'and main() calls it').toBe(true);
    expect.soft(fn.includes('"rec-08" / "dev-ids.json"'), 'it reads support/rec-08/dev-ids.json').toBe(true);
    expect.soft(fn.includes('Seed-Removal'), 'seeded candidates use the Seed-Removal surname').toBe(true);
    for (const field of ['tenant_id', 'currentStage', 'remove_on', 'not_hired_at', 'guest_link_hash', 'candidate_id', 'offer_id']) expect.soft(fn.includes(`"${field}"`), `it writes ${field}`).toBe(true);
    expect.soft(/put_object\(/.test(fn) && /recruitment\/\{?/.test(fn) && /\/offers\//.test(fn), 'it puts the letter object under recruitment/<tenant>/offers/<offer_id>/').toBe(true);
    expect.soft(/"HIRED"/.test(fn) && /"NOT_HIRED"/.test(fn), 'Hired and Not hired candidates').toBe(true);
    expect.soft(text('scripts/ci/reset-dev-rec04.py').includes('Seed-Removal'), 'reset-dev-rec04.py cleans Seed-Removal leftovers').toBe(true);
  });
});
