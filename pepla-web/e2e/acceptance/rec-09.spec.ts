import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { REPO } from './support/rec-14/lambda-harness';
import { policyLines } from './support/rec-02/iam';
import { ask } from './support/rec-04/world';
import { draftEmailsOn } from './support/nh-344/switch'; // child lock rec-09.12 (NH-344)
import {
  A, B, C, DRAFT, EXPIRY, EXPIRY_DAY, H, K, NOW, OFFER, P, R, REC_U, SUB, TABLE, TENANTS, X, CAND_EMAIL,
  W, token, av, bodyOf, describe as say, interviewRowPlain, seedRow, candidateRowForD, draftRows, drafts, evaluate, firings, flagsFor, idsOf, interviewRow, invoke, linkRow, liveLock, logsOf, monitor, notifRows, offerRowOf, plain,
  pool, postmarkOf, queued, recipients, rowsOf, send, stateRow, statusOf, stream, tiles, voteRow, withNewVersion, withRows, withSetting, world,
  type Run, type Tables,
} from './support/rec-09/world';
import { withThresholds } from './support/rec-15/world';
import { FACT_KEYS, activeVersion, factsOf, hoursBefore, readSettings, sagaPlain } from './support/rec-09.8/facts';

/**
 * REC-09 (NH-243) Rules reach real people, interviewers are reminded from a template, HR gets drafts. Amber. Spec:
 * /mnt/project-files/onboarding-cards/specs/REC-09.md (patched 28 Nov: RULE-DROP-001 is gone, RULE-QUIET-001 and RULE-QUIETSTRONG-001 come in
 * REC-17). Notes and the pinned choices: cards/rec-09.md. Review page: onboarding-cards/rec-09/REC-09-tests-for-review.md.
 *
 * Lambda tests: the real evaluateIntelligenceRules, getIntelligenceTiles, monitorTalentFlowSLAs, sendTalentFlowNotification and manageDrafts
 * (and lambda/shared/recipients.mjs) run in a fresh Node process each call, against REC-14's fake AWS (DynamoDB, Cognito, SQS, Postmark; the
 * fakes are unchanged), over INT-01's world (companies A and B with the real Standard pack) plus this card's people and candidates
 * (support/rec-09/world.ts), at REC-15's fixed clock (2026-11-23 12:00 UTC unless a test moves it). Nothing calls AWS or any AI. Nothing here
 * has a screen width: each test runs once, at 1280. AC-10's dev part runs on pepla-dev only.
 *
 * Pinned by the test writer where the spec leaves a choice (each is in cards/rec-09.md):
 *  - D-T-9.1  The nine rules of the pack and their titles: SLA-002 "Waiting too long in {stage}", SLA-001 "Over time in {stage}", FEEDBACK-001
 *             "Feedback overdue from {name}", MISSED-001 "Missed interview", PANEL-001 "Panel split on {name}", STRONGNO-001 "Strong no from
 *             {name}: read before deciding", DECISION-001 "Decision needed on {name}", APPROVAL-001 "Offer approval waiting", OFFER-001 "Offer
 *             expires {day}". {stage} is Applied, Screening, Interview or Offer; {name} is the candidate's name, except FEEDBACK-001 (the first
 *             panel member who owes feedback) and STRONGNO-001 (the person who voted Strong no); {day} is the weekday of the offer's expiry.
 *  - D-T-9.2  A flag is an in-app row in the notifications table: PK USER#<sub>, SK NOTIF#<time>#<rule>#<candidate>, type FLAG, title, candidateId,
 *             ruleId, settingsVersion, severity, tenant_id, read false. Cooldown is per person, rule and candidate, in hours (action.cooldown).
 *  - D-T-9.3  The event row of rule 5 is in the events table (EVENTS_TABLE_NAME): PK TENANT#<company>, SK INTEL#<time>#<id>, with the fields of
 *             the spec (rule_id, rule_version, candidate_id, signals_seen, severity, recipients_count, at) and tenant_id.
 *  - D-T-9.4  The tile's `why` is { rule_id, signals_seen, rule_version }. A tile carries no risk score.
 *  - D-T-9.5  Where the missed interview is kept: the job sets interviewMissedAt on the candidate's row (signal INTERVIEW_MISSED). The job also
 *             copies an offer's expiry (a SENT offer inside offerExpiryWarningDays, default 3) and its waiting-for-approval time onto the
 *             candidate's row, so the engine judges them.
 *  - D-T-9.6  The reminder is queued as { type INTERVIEWER_REMINDER, tenant_id, recipientId, recipientEmail, candidateId, interviewId, subject,
 *             body } with the template filled ({candidate} first and last name, {role} the role's title, {date} and {due} as "22 Nov 2026" in
 *             South African time, {link} FRONTEND_URL/hire/feedback/<interview id>). The sender mails it as plain words (HTML escaped).
 *             One guard row per member, interview and day (notifications table, PK INTERVIEWER_REMINDER#...). A guest is not a panel member and
 *             REC-07 keeps only a hash of a guest link, so a guest is never emailed; the person who owes feedback is flagged to HR instead.
 *  - D-T-9.7  A draft is a row in the state table: PK CANDIDATE#<id>, SK DRAFT#<id>, status DRAFT, SENT or DISMISSED, kind, body, to_email,
 *             candidate_name, tenant_id; the routes answer { id, candidateId, candidateName, toEmail, kind, body, status, createdAt }. A send
 *             queues { type DRAFT_EMAIL, tenant_id, recipientEmail, candidateId, subject, body } and marks the draft SENT in one conditional write.
 *  - D-T-9.8  An unlocked candidate reads the active settings; a candidate locked to an older version (settingVersions) reads that version.
 *
 * REC-09.4 (NH-314, child lock rec-09.4), AC-11: the Missed interview flag holds only while the marked interview is still booked for the same
 * time, unscored and the same company's (spec onboarding-cards/specs/NH-314.md). Review page: onboarding-cards/rec-09.4/REC-09.4-tests-for-review.md.
 *  - D-T-9.4.1 "The flag on the tile" is a RULE-MISSED-001 tile for that candidate in the caller's GET /v1/intelligence/tiles answer.
 *  - D-T-9.4.2 A reschedule or a close is the interview row changed in place (withIvRow); the Lambdas that write it are not run here.
 *  - D-T-9.4.3 With two missed interviews in one run, either may be marked first; the line pins one write and the move to the other.
 *
 * REC-09.5 (NH-315, child lock rec-09.5), AC-12: Offer approval waiting is raised by the clock while the offer waits, and goes once the offer
 * stops waiting (spec onboarding-cards/specs/NH-315.md). Review page: onboarding-cards/rec-09.5/REC-09.5-tests-for-review.md.
 *  - D-T-9.5.1 "The flag on the tile" is a RULE-APPROVAL-001 tile for that candidate in a Recruiter's tiles answer (approvers cannot read tiles);
 *              approvers are judged by their in-app rows. A's approvers for these offers are ap2 only (ap1 drafted them, apNoRow has no
 *              Member row, as AC-2); B's is apB.
 *  - D-T-9.5.2 "No write" and "one write" are judged on the candidate's row as stored, less the SLA loop's and REC-17's own fields (slaStatus,
 *              slaBreachedAt, slaBreachedStage, quiet_checked_at), not by counting UpdateItem calls tried: today's job already tries one every
 *              hour and lets the condition fail.
 *  - D-T-9.5.3 Approve, send back, withdraw, send and submit again are the offer row changed in place (withOffer); manageOffers is not run.
 *              A withdrawn offer followed by a new one is two offer rows, checked in both orders the scan can read them.
 *  - D-T-9.5.4 "Not flagged 2 days after the old time" (AC-12.4): right after the re-submit the engine counts from the new time and does not
 *              flag, although the old time would give 3 days.
 */

const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS or reads files.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};
const FORBIDDEN = { error: 'Forbidden' };
const NOT_FOUND = { error: 'Not found' };
/** What a caller who wants to act for company `c` would put in headers and query. Each call below sends the OTHER company's. */
const forged = (c: string) => ({
  headers: { 'x-tenant-id': c, 'X-Tenant-Id': c, 'x-company-id': c, 'tenant-id': c, tenant_id: c },
  query: { tenant_id: c, tenantId: c, company_id: c, companyId: c },
});
const FORGED_A = forged(A); // sent by company B's people
const FORGED_B = forged(B); // sent by company A's people
const read = (...p: string[]) => readFileSync(join(REPO, ...p), 'utf8');
/** The people a set of notification rows belong to, sorted. */
const who = (rows: Record<string, any>[]) => rows.map((n) => String(n['PK']).replace(/^USER#/, '')).sort();
const sorted = (...s: string[]) => [...s].sort();
const RECRUITERS_A = sorted(SUB.recA, REC_U, X.rec2);
/** The saga row of a candidate in a world, as plain values. */
const sagaOf = (t: Tables, id: string) => rowsOf(t, TABLE.state).find((r) => r['PK'] === `CANDIDATE#${id}` && r['SK'] === 'SAGA')!;
const sagaRow = (t: Tables, id: string) => (t[TABLE.state] ?? []).find((r) => r['PK']?.['S'] === `CANDIDATE#${id}` && r['SK']?.['S'] === 'SAGA')!;
const withSaga = (t: Tables, id: string, change: Record<string, any>): Tables => {
  const out = structuredClone(t);
  out[TABLE.state] = (out[TABLE.state] ?? []).map((r) => {
    if (r['PK']?.['S'] !== `CANDIDATE#${id}` || r['SK']?.['S'] !== 'SAGA') return r;
    const m: Record<string, any> = { ...plain(r), ...change };
    for (const [k, v] of Object.entries(change)) if (v === undefined) delete m[k];
    return av(m);
  });
  return out;
};
/** REC-09.4: a candidate's interview row changed in place (a reschedule moves scheduledAt; closing it changes status). */
const withIvRow = (t: Tables, cand: string, ivId: string, change: Record<string, any>): Tables => {
  const out = structuredClone(t);
  let found = 0;
  out[TABLE.state] = (out[TABLE.state] ?? []).map((r) => {
    if (r['PK']?.['S'] !== `CANDIDATE#${cand}` || r['SK']?.['S'] !== `INTERVIEW#${ivId}`) return r;
    found++;
    return av({ ...plain(r), ...change });
  });
  if (found !== 1) throw new Error(`withIvRow: ${found} rows for ${cand} ${ivId}`);
  return out;
};
/** REC-09.4: the arguments of every call of `name(` in a file's text, split at the top level (strings and brackets kept whole). */
const argsOf = (text: string, name: string): string[][] => {
  const out: string[][] = [];
  const re = new RegExp(`(?<![\\w$.])${name}\\s*\\(`, 'g');
  for (let m = re.exec(text); m; m = re.exec(text)) {
    let i = m.index + m[0].length, depth = 0, cur = '', quote = '';
    const args: string[] = [];
    for (; i < text.length; i++) {
      const ch = text[i]!;
      if (quote) { cur += ch; if (ch === '\\') { cur += text[++i] ?? ''; continue; } if (ch === quote) quote = ''; continue; }
      if (ch === '"' || ch === "'" || ch === '`') { quote = ch; cur += ch; continue; }
      if ('([{'.includes(ch)) depth++;
      if (')]}'.includes(ch)) { if (depth === 0) break; depth--; }
      if (ch === ',' && depth === 0) { args.push(cur.trim()); cur = ''; continue; }
      cur += ch;
    }
    if (cur.trim()) args.push(cur.trim());
    out.push(args);
  }
  return out;
};
/** A candidate's interview with votes, as rows. */
const iv = (id: string, cand: string, o: { at: string; type?: string; status?: string; panel?: string[]; company?: string; sequence?: number | null }) =>
  interviewRow({ id, cand, at: o.at, ...(o.type ? { type: o.type } : {}), ...(o.status ? { status: o.status } : {}), ...(o.panel ? { panel: o.panel } : {}), ...(o.company ? { company: o.company } : {}), ...(o.sequence !== undefined ? { sequence: o.sequence } : {}) });
/** The company's rule set replaced (a new active version); answers the world and the version. */
const withRules = (t: Tables, company: string, rules: unknown[]) => withNewVersion(t, company, 'INTELLIGENCE_RULES', () => ({ rules }));
const ALWAYS = [{ signal: 'CANDIDATE_STAGE', operator: 'equals', value: 'APPLIED' }];
const noteRule = (id: string, over: Record<string, unknown> = {}) => ({ id, name: id, enabled: true, severity: 'MEDIUM', targetRoles: ['HR_RECRUITMENT'], conditions: ALWAYS, action: { type: 'NOTIFY', cooldown: 24 }, ...over });

const TITLES: Record<string, string> = {
  'RULE-SLA-002': 'Waiting too long in Interview', 'RULE-SLA-001': 'Over time in Interview', 'RULE-FEEDBACK-001': 'Feedback overdue from Thandi Mokoena', 'RULE-MISSED-001': 'Missed interview',
  'RULE-PANEL-001': 'Panel split on Ivy Interview', 'RULE-STRONGNO-001': 'Strong no from Sizwe: read before deciding', 'RULE-DECISION-001': 'Decision needed on Ivy Interview',
  'RULE-APPROVAL-001': 'Offer approval waiting', 'RULE-OFFER-001': `Offer expires ${EXPIRY_DAY}`,
};
const NINE = Object.keys(TITLES);

test.describe('REC-09 rules reach people, reminders, drafts', () => {
  // ---------------------------------------------------------------- AC-1

  test('AC-1 Rules come from data: the hard-coded rule map is gone, a tile exists only for a rule the locked version holds, RULE-EVAL-001 fires for nobody, a rule for TA, HM or IT is refused on save', async ({}, testInfo) => {
    once(testInfo.project.name);
    const tilesSrc = read('lambda', 'getIntelligenceTiles', 'index.js');
    const engineSrc = read('lambda', 'evaluateIntelligenceRules', 'index.js');
    expect.soft(tilesSrc, 'the tiles file has no RULE_CONFIG map').not.toMatch(/\bRULE_CONFIG\b/);
    expect.soft(tilesSrc, 'and no role gate by TA, HM or IT').not.toMatch(/isRuleVisibleToRole/);
    expect.soft(tilesSrc.match(/['"`]RULE-[A-Z]+-\d+['"`]/g) ?? [], 'the tiles file names no rule id in code').toEqual([]);
    expect.soft(engineSrc, 'the engine no longer reads the rules from the old config reader').not.toMatch(/loadIntelligenceConfig\(tenantId\)\s*;/);
    // The pack holds the nine rules and none of the retired ones.
    const t = world();
    const ruleIds = (rowsOf(t, TABLE.config).find((r) => r['PK'] === `TENANT#${A}` && String(r['SK']).startsWith('CONFIG#INTELLIGENCE_RULES#') && r['isActive'] === true)?.['data']?.rules ?? []).map((r: any) => r.id).sort();
    expect(ruleIds, 'the Standard pack holds the nine rules of this card and, since child lock rec-09.3 (REC-17), the two gone-quiet rules').toEqual([...NINE, 'RULE-QUIET-001', 'RULE-QUIETSTRONG-001'].sort());
    // A tile exists only for a rule of the candidate's locked version.
    const only = withRules(t, A, [noteRule('RULE-SLA-002', { conditions: [{ signal: 'SLA_STATUS', operator: 'equals', value: 'AT_RISK' }] })]);
    const ran = evaluate(t, [K.late]);
    expect(ran.error, say(ran)).toBeUndefined();
    const v1 = tiles(C.recruiter, ran.tables);
    expect.soft(bodyOf(v1).tiles.map((x: any) => x.ruleId), 'the pack version: the Over time tile').toEqual(['RULE-SLA-001']);
    const world2 = { ...ran.tables, [TABLE.config]: only.t[TABLE.config]! };
    const unlocked = tiles(C.recruiter, world2);
    expect.soft(bodyOf(unlocked).tiles, 'an unlocked candidate reads the new version, which has no rule for BREACHED: no tile').toEqual([]);
    const lockedWorld = withSaga(world2, K.late, { settingVersions: { INTELLIGENCE_RULES: 1 } });
    expect.soft(bodyOf(tiles(C.recruiter, lockedWorld)).tiles.map((x: any) => x.ruleId), 'a candidate locked to version 1 still reads version 1').toEqual(['RULE-SLA-001']);
    // RULE-EVAL-001 (and the rules 28 Nov removed) fire for nobody, wherever they appear.
    const retired = ['RULE-EVAL-001', 'RULE-DROP-001', 'RULE-COOLING-001', 'RULE-HIPO-001', 'RULE-FASTTRACK-001', 'RULE-RISK-001'];
    const withRetired = withRules(t, A, retired.map((id) => noteRule(id)));
    const gone = evaluate(withRetired.t, [K.late]);
    expect.soft(notifRows(gone.tables), 'a retired rule id sends no flag').toEqual([]);
    expect.soft(firings(gone.tables), 'and writes no event row').toEqual([]);
    expect.soft(bodyOf(tiles(C.recruiter, { ...gone.tables })).tiles, 'and makes no tile').toEqual([]);
    // A rule for TA, HM or IT is refused on save (an Admin saves).
    // Lock nh-249 (NH-249 rule 1): each save sends the version its company holds.
    const saved = (rule: unknown, caller: any = C.adminOnly) => ask('manageTalentFlowConfig', caller, { method: 'PUT', body: { configType: 'INTELLIGENCE_RULES', data: { rules: [rule] }, expected_version: activeVersion(world(), caller?.company === 'B' ? B : A, 'INTELLIGENCE_RULES') } }, { tables: world() });
    for (const target of ['TA', 'HM', 'IT', 'HR', '']) {
      const r = saved(noteRule('RULE-X-001', { targetRoles: [target] }));
      expect.soft([statusOf(r), bodyOf(r)], `a rule for "${target}" is refused on save`).toEqual([400, { error: 'Bad request', code: 'INVALID_SETTING' }]);
    }
    const mixed = saved(noteRule('RULE-X-001', { targetRoles: ['HR_RECRUITMENT', 'TA'] }));
    expect.soft(statusOf(mixed), 'one bad target among good ones is refused').toBe(400);
    const good = saved(noteRule('RULE-X-001', { targetRoles: ['HR_RECRUITMENT', 'HIRING_MANAGER', 'PANEL_MEMBER', 'DECIDER', 'APPROVER'] }));
    expect.soft(statusOf(good), `all five internal names are accepted (${say(good)})`).toBe(200);
    // B's admin saves to B only; A is untouched.
    const forB = ask('manageTalentFlowConfig', C.adminB, { method: 'PUT', body: { configType: 'INTELLIGENCE_RULES', data: { rules: [noteRule('RULE-B-001')] }, expected_version: activeVersion(world(), B, 'INTELLIGENCE_RULES') /* lock nh-249 */ }, headers: FORGED_A.headers, query: FORGED_A.query }, { tables: world() });
    expect.soft(statusOf(forB), 'B\'s admin saves for B').toBe(200);
    expect.soft(rowsOf(forB.tables, TABLE.config).filter((r) => r['tenant_id'] === A && String(r['SK']).startsWith('CONFIG#INTELLIGENCE_RULES#')).map((r) => r['SK']), 'and A\'s settings are not touched').toEqual(['CONFIG#INTELLIGENCE_RULES#v1']);
    // The tiles read B's own rules for B's candidate, never A's.
    const lateB = evaluate(world(), [K.lateB]);
    expect.soft(bodyOf(tiles(C.recruiterB, lateB.tables)).tiles.map((x: any) => [x.entityId, x.priority]), 'B\'s Recruiter sees B\'s overdue candidate, at B\'s own severity (LOW; A\'s rule says HIGH)').toEqual([[K.lateB, 'LOW']]);
    expect.soft(bodyOf(tiles(C.recruiterB, lateB.tables, FORGED_A)).tiles.map((x: any) => [x.entityId, x.priority]), 'B\'s Recruiter forging A\'s company: the same, B\'s').toEqual([[K.lateB, 'LOW']]);
    expect.soft(bodyOf(tiles(C.recruiter, lateB.tables, FORGED_B)).tiles, 'A\'s Recruiter forging B\'s company: still none of B\'s').toEqual([]);
    expect.soft(bodyOf(tiles(C.recruiter, lateB.tables)).tiles, 'A\'s Recruiter sees none of B\'s').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-2

  test('AC-2 Recipients: for each target the right people of A and none of B; the drafter is not an approver; with no match nothing is written and one "No recipient" line with ids only; no system address and no DEFAULT', async ({}, testInfo) => {
    once(testInfo.project.name);
    const t = world();
    const cand = (id: string) => sagaOf(t, id);
    const ids = (target: string, context: unknown, company = A, tw = t) => idsOf(recipients(company, target, context, tw));
    expect(ids('HR_RECRUITMENT', {}), 'HR_RECRUITMENT: the Recruiters of A (hr_staff with perm-recruitment, confirmed, enabled, a Member of A only)').toEqual(RECRUITERS_A);
    expect.soft(ids('HR_RECRUITMENT', {}, B), 'B\'s Recruiters are B\'s own').toEqual([SUB.recB]);
    // The role's hiring manager; else the candidate's own.
    expect.soft(ids('HIRING_MANAGER', { candidate: cand(K.late) }), 'a Fleet candidate: the Fleet role\'s hiring manager').toEqual([SUB.hmA]);
    expect.soft(ids('HIRING_MANAGER', { candidate: cand(K.lateHm2) }), 'a Warehouse candidate: that role\'s hiring manager').toEqual([SUB.hm2A]);
    const noRole = withSaga(t, K.late, { role_id: undefined, hiringManagerId: SUB.hm2A });
    expect.soft(ids('HIRING_MANAGER', { candidate: sagaOf(noRole, K.late) }, A, noRole), 'no role: the candidate\'s hiringManagerId').toEqual([SUB.hm2A]);
    const offMgr = withSaga(t, K.late, { role_id: undefined, hiringManagerId: X.hmOff });
    expect.soft(ids('HIRING_MANAGER', { candidate: sagaOf(offMgr, K.late) }, A, offMgr), 'a disabled hiring manager gets nothing').toEqual([]);
    const strangerMgr = withSaga(t, K.late, { role_id: undefined, hiringManagerId: SUB.hmB });
    expect.soft(ids('HIRING_MANAGER', { candidate: sagaOf(strangerMgr, K.late) }, A, strangerMgr), 'a hiring manager who belongs to B is never a recipient of A').toEqual([]);
    expect.soft(ids('HIRING_MANAGER', { candidate: cand(K.lateB) }, B), 'B\'s own candidate: B\'s hiring manager').toEqual([SUB.hmB]);
    expect.soft(ids('HIRING_MANAGER', { candidate: cand(K.lateB) }, A), 'B\'s candidate asked in A\'s name: nobody').toEqual([]);
    // The panel members who have not voted.
    const panel = interviewRowPlain(t, 'iv-09-panel', K.iv, [P.p1, P.p2, P.p3, SUB.hmB, X.recOff]);
    const votes = [{ interviewId: 'iv-09-panel', voterId: P.p1 }];
    expect.soft(ids('PANEL_MEMBER', { candidate: cand(K.iv), interview: panel, votes }), 'PANEL_MEMBER: members who have not voted; a person of B and a disabled one are left out').toEqual(sorted(P.p2, P.p3));
    expect.soft(ids('PANEL_MEMBER', { candidate: cand(K.iv), interview: panel, votes: [] }), 'with no votes: every member of A on the panel').toEqual(sorted(P.p1, P.p2, P.p3));
    // The deciders.
    const level = (v: string) => ({ decider: { JUNIOR: v, MID: v, SENIOR: v } });
    const dec = (v: string) => ids('DECIDER', { candidate: cand(K.late), rejectionRules: level(v) });
    expect.soft(dec('HR_OR_HM'), 'DECIDER under HR_OR_HM: the Recruiters and the hiring manager').toEqual(sorted(...RECRUITERS_A, SUB.hmA));
    expect.soft(dec('HR_ONLY'), 'DECIDER under HR_ONLY: the Recruiters only').toEqual(RECRUITERS_A);
    // The approvers, never the drafter.
    const offer = (drafted: string) => ({ drafted_by: drafted, tenant_id: A });
    expect.soft(ids('APPROVER', { candidate: cand(K.late), offer: offer(X.ap1) }), 'APPROVER: people with perm-approve-offers, never the drafter').toEqual([X.ap2]);
    expect.soft(ids('APPROVER', { candidate: cand(K.late), offer: offer(SUB.recA) }), 'another drafter: both approvers').toEqual(sorted(X.ap1, X.ap2));
    expect.soft(ids('APPROVER', { candidate: cand(K.late) }, B), 'B\'s approver is B\'s own').toEqual([X.apB]);
    expect.soft(ids('APPROVER', { candidate: cand(K.late), offer: offer(X.ap1) }, B), 'B is not given A\'s drafter\'s exclusion or A\'s people').toEqual([X.apB]);
    // An unknown target gives nobody.
    expect.soft(ids('TA', {}), 'a target that is not one of the five gives nobody').toEqual([]);
    expect.soft(ids('HR_RECRUITMENT', {}, 'ten_zzzzzzzzzzzzzzzzzzzzzzzzzz'), 'a company with no people gives nobody').toEqual([]);

    // No match: nothing written, one line with ids only.
    const nobody = pool().filter((u) => !(u.groups.includes('perm-recruitment')));
    const soft = evaluate(t, [K.soon], { pool: nobody });
    expect.soft(notifRows(soft.tables), 'no Recruiter: no flag row').toEqual([]);
    expect.soft(firings(soft.tables), 'and no event row').toEqual([]);
    const lines = logsOf(soft).filter((l) => /No recipient/.test(l));
    expect.soft(lines.length, 'one "No recipient" line').toBe(1);
    expect.soft(lines[0], 'it names the rule and the company').toMatch(new RegExp(`RULE-SLA-002[\\s\\S]*${A}|${A}[\\s\\S]*RULE-SLA-002`));
    expect.soft(lines.join('\n'), 'and no name, address or candidate').not.toMatch(/@|Soon|Person|CAND-/);

    // No system address and no DEFAULT in any of the files.
    const files = ['lambda/evaluateIntelligenceRules/index.js', 'lambda/getIntelligenceTiles/index.js', 'lambda/monitorTalentFlowSLAs/index.js', 'lambda/sendTalentFlowNotification/index.js', 'lambda/shared/recipients.mjs', 'lambda/manageDrafts/index.mjs'];
    for (const f of files) {
      expect.soft(existsSync(join(REPO, f)), `${f} exists`).toBe(true);
      const src = existsSync(join(REPO, f)) ? read(...f.split('/')) : '';
      expect.soft(src, `${f} has no system@talentflow.internal`).not.toMatch(/system@talentflow\.internal/);
      expect.soft(src, `${f} has no DEFAULT company`).not.toMatch(/['"`]DEFAULT['"`]/);
    }
  });

  // ---------------------------------------------------------------- AC-3

  test('AC-3 Titles: each rule\'s flag carries the approved title, placeholders filled, in the app and on the tile; no flag email is queued', async ({}, testInfo) => {
    once(testInfo.project.name);
    const AT = 'iv-09-titles';
    const interviewing = [{ signal: 'CANDIDATE_STAGE', operator: 'equals', value: 'INTERVIEW' }];
    let { t } = withRules(world(), A, NINE.map((id) => noteRule(id, { conditions: interviewing })));
    t = withRows(t, [iv(AT, K.iv, { at: H(-30), panel: [P.p1, P.p2, P.p3] }), voteRow(K.iv, AT, P.p2, { rating: 'STRONG_NO' })]);
    t = withSaga(t, K.iv, { expiryDate: EXPIRY });
    const r = evaluate(t, [K.iv]);
    expect(r.error, say(r)).toBeUndefined();
    const mine = notifRows(r.tables).filter((n) => n['PK'] === `USER#${REC_U}`);
    expect(Object.fromEntries(mine.map((n) => [n['ruleId'], n['title']])), 'the Recruiter\'s flag for each rule has the approved title').toEqual(TITLES);
    for (const n of mine) {
      expect.soft([n['type'], n['candidateId'], n['tenant_id'], n['read'], n['settingsVersion']], `${n['ruleId']}: a flag row for this candidate, unread, with the settings version`).toEqual(['FLAG', K.iv, A, false, 2]);
      expect.soft(typeof n['severity'], `${n['ruleId']}: has a severity`).toBe('string');
    }
    expect.soft(notifRows(r.tables).filter((n) => n['tenant_id'] !== A), 'every row carries A\'s company').toEqual([]);
    // Flags are not emailed: nothing queued, nothing sent, no Lambda called.
    expect.soft(queued(r), 'no message is queued').toEqual([]);
    expect.soft(postmarkOf(r), 'no email is sent').toEqual([]);
    expect.soft(r.calls.filter((c: any) => c.service === 'lambda' || c.service === 'sqs'), 'no Lambda is invoked and no queue is used').toEqual([]);
    // The tile says the same words.
    const tl = bodyOf(tiles(C.recruiter, r.tables)).tiles as any[];
    expect.soft(Object.fromEntries(tl.map((x) => [x.ruleId, x.title])), 'the tiles carry the same titles').toEqual(TITLES);
    // A disabled rule makes no flag; a rule that names its own words is still given the approved title.
    const off = withRules(world(), A, [noteRule('RULE-SLA-001', { enabled: false, conditions: interviewing }), noteRule('RULE-SLA-002', { name: 'Anything the admin typed', conditions: interviewing })]);
    const r2 = evaluate(off.t, [K.iv]);
    expect.soft(notifRows(r2.tables).filter((n) => n['PK'] === `USER#${REC_U}`).map((n) => [n['ruleId'], n['title']]), 'a disabled rule sends nothing; the other keeps the approved title').toEqual([['RULE-SLA-002', 'Waiting too long in Interview']]);
    // B's Recruiters get B's flags only, with B's candidate\'s name.
    const lateB = evaluate(world(), [K.lateB]);
    expect.soft(who(notifRows(lateB.tables)), 'B\'s flags go to B\'s people only').toEqual(sorted(SUB.recB, SUB.hmB));
    expect.soft(notifRows(lateB.tables).every((n) => n['tenant_id'] === B), 'and carry B\'s company').toBe(true);
    expect.soft(notifRows(lateB.tables).map((n) => n['severity']), 'at B\'s own severity for RULE-SLA-001 (LOW; A\'s rule says HIGH)').toEqual(['LOW', 'LOW']);
    expect.soft(flagsFor(evaluate(world(), [K.late]).tables, 'RULE-SLA-001').map((n) => n['severity']).filter((v, i, a) => a.indexOf(v) === i), 'and A\'s own stays HIGH').toEqual(['HIGH']);
    // A new rule version for A changes nothing for B: A switches RULE-SLA-001 off, B's candidate is still flagged by B's rule.
    const aOff = withNewVersion(world(), A, 'INTELLIGENCE_RULES', (d: any) => ({ ...d, rules: d.rules.map((r: any) => (r.id === 'RULE-SLA-001' ? { ...r, enabled: false } : r)) })).t;
    expect.soft(notifRows(evaluate(aOff, [K.lateB]).tables).length, 'A saves a new version with Over time off: B\'s candidate is still flagged by B\'s rules').toBeGreaterThan(0);
    expect.soft(flagsFor(evaluate(aOff, [K.late]).tables, 'RULE-SLA-001'), 'and A\'s own candidate is not').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-4

  test('AC-4 Why: every firing writes the event row of rule 5 with the settings version, no names or addresses; the tile carries why; time-based numbers are fresh, not saved', async ({}, testInfo) => {
    once(testInfo.project.name);
    const t = world();
    const r = evaluate(t, [K.late]);
    const rows = firings(r.tables);
    expect(rows.map((x) => x['rule_id']), 'one event row for the one rule that fired').toEqual(['RULE-SLA-001']);
    const row = rows[0]!;
    expect.soft(Object.keys(row).sort(), 'the row holds the fields of rule 5 and its keys, nothing else').toEqual(['GSI1PK', 'GSI1SK', 'PK', 'SK', 'at', 'candidate_id', 'expiresAt', 'recipients_count', 'rule_id', 'rule_version', 'severity', 'signals_seen', 'SK', 'tenant_id'].filter((k, i, a) => a.indexOf(k) === i).sort());
    expect.soft([row['tenant_id'], row['candidate_id'], row['rule_version'], row['severity'], row['at'], row['signals_seen']], 'company, candidate, version, severity, time and what it saw').toEqual([A, K.late, 1, 'HIGH', NOW, [{ signal: 'SLA_STATUS', value: 'BREACHED' }]]);
    expect.soft(row['recipients_count'], 'recipients_count is the number of people told').toBe(notifRows(r.tables).length);
    expect.soft(String(row['PK']), 'the row is kept under the company').toBe(`TENANT#${A}`);
    const text = JSON.stringify(row);
    expect.soft(text, 'no name, address or phone in the row').not.toMatch(/Lerato|Late|@|candidate\.test|\+27|CAND-.*@/);
    expect.soft(text, 'none of the recipients\' ids either').not.toMatch(new RegExp([SUB.recA, SUB.hmA, REC_U].join('|')));
    // The settings version of the candidate: a locked one keeps its version; an unlocked one reads the active.
    const v2 = withRules(t, A, [noteRule('RULE-SLA-001', { conditions: [{ signal: 'SLA_STATUS', operator: 'equals', value: 'BREACHED' }] })]);
    const lockedV1 = withSaga(v2.t, K.late, { settingVersions: { INTELLIGENCE_RULES: 1 } });
    expect.soft(firings(evaluate(lockedV1, [K.late]).tables).map((x) => x['rule_version']), 'a candidate locked to version 1 fires with version 1').toEqual([1]);
    expect.soft(firings(evaluate(v2.t, [K.late]).tables).map((x) => x['rule_version']), 'an unlocked one fires with the active version 2').toEqual([2]);
    expect.soft(notifRows(evaluate(v2.t, [K.late]).tables).map((x) => x['settingsVersion']).filter((v, i, a) => a.indexOf(v) === i), 'and the flag rows say the same').toEqual([2]);
    // Company B\'s firing is B\'s.
    const b = evaluate(t, [K.lateB]);
    expect.soft(firings(b.tables).map((x) => [x['tenant_id'], x['PK']]), 'B\'s firing is stamped and kept under B').toEqual([[B, `TENANT#${B}`]]);
    // The tile carries why.
    const tl = bodyOf(tiles(C.recruiter, r.tables)).tiles as any[];
    expect.soft(tl.map((x) => x.why), 'the tile has why: rule, what it saw, version, and (REC-UI-05.2, rec-09.8) the facts the time rule judged').toEqual([{ rule_id: 'RULE-SLA-001', signals_seen: [{ signal: 'SLA_STATUS', value: 'BREACHED' }], rule_version: 1, facts: factsOf(t, K.late, { stage: 'APPLIED', limitHours: 24 }) }]);
    expect.soft(JSON.stringify(tl.map((x) => x.signals)), 'no tile shows a risk score').not.toMatch(/Risk/);
    // Fresh numbers: a candidate that was on track when saved is over time when read two days later.
    const fine = evaluate(t, [K.fine]);
    expect.soft(bodyOf(tiles(C.recruiter, fine.tables)).tiles, 'on track now: no tile').toEqual([]);
    const later = tiles(C.recruiter, fine.tables, { now: '2026-11-25T12:00:00.000Z' });
    expect.soft((bodyOf(later).tiles as any[]).map((x) => [x.entityId, x.ruleId, x.title]), 'read 48 hours later the same saved row gives the Over time tile (worked out from the clock, not from the snapshot)').toEqual([[K.fine, 'RULE-SLA-001', 'Over time in Applied']]);
    // A hiring manager sees only the tiles of their own candidates; B sees none of A\'s.
    const both = evaluate(world(), [K.late, K.lateHm2]);
    expect.soft((bodyOf(tiles(C.hmC1, both.tables)).tiles as any[]).map((x) => x.entityId), 'hmA: only hmA\'s candidate').toEqual([K.late]);
    expect.soft((bodyOf(tiles(C.recruiter, both.tables)).tiles as any[]).map((x) => x.entityId).sort(), 'the Recruiter: both').toEqual([K.late, K.lateHm2].sort());
    expect.soft(bodyOf(tiles(C.recruiterB, both.tables, FORGED_A)).tiles, 'B\'s Recruiter, with A\'s company forged in headers and query: none of A\'s').toEqual([]);
    const bothCompanies = evaluate(evaluate(world(), [K.late, K.lateHm2]).tables, [K.lateB]);
    expect.soft((bodyOf(tiles(C.recruiterB, bothCompanies.tables, FORGED_A)).tiles as any[]).map((x) => x.entityId), 'B\'s Recruiter forging A: B\'s own tile only').toEqual([K.lateB]);
    expect.soft((bodyOf(tiles(C.recruiter, bothCompanies.tables, FORGED_B)).tiles as any[]).map((x) => x.entityId).sort(), 'A\'s Recruiter forging B: A\'s own tiles only, none of B\'s').toEqual([K.late, K.lateHm2].sort());
    expect.soft((bodyOf(tiles(C.recruiter, bothCompanies.tables, FORGED_B)).tiles as any[]).some((x) => x.entityId === K.lateB), 'and not B\'s overdue candidate').toBe(false);
    expect.soft(statusOf(tiles(C.employee, both.tables)), 'an employee: 403').toBe(403);
  });

  // ---------------------------------------------------------------- AC-5

  test('AC-5 New signals: a missed interview marks the candidate and flags HR; a rescheduled, cancelled or scored one does not; a Strong no flags the deciders and changes nothing on the candidate; Decision needed fires when every required interview and vote is in', async ({}, testInfo) => {
    once(testInfo.project.name);
    const base = world();
    const mk = (rows: any[], extra: Record<string, any> = {}) => withSaga(withRows(base, rows), K.iv, extra);
    const marker = (r: Run) => sagaOf(r.tables, K.iv)['interviewMissedAt'];
    // 25 hours past, nobody scored: missed.
    const missed = monitor(mk([iv('iv-m1', K.iv, { at: H(-25) })]));
    expect.soft(missed.error, say(missed)).toBeUndefined();
    expect.soft(marker(missed), 'a 25 hour old interview with no vote marks the candidate').toBe(NOW);
    expect.soft(sagaOf(missed.tables, K.iv)['interviewMissedId'], 'with the interview\'s id').toBe('iv-m1');
    const flagged = evaluate(missed.tables, [K.iv]);
    expect.soft(who(flagsFor(flagged.tables, 'RULE-MISSED-001', K.iv)), 'RULE-MISSED-001 flags the Recruiters of A').toEqual(RECRUITERS_A);
    expect.soft(flagsFor(flagged.tables, 'RULE-MISSED-001').map((n) => n['title']).filter((v, i, a) => a.indexOf(v) === i), 'with the approved title').toEqual(['Missed interview']);
    const again = monitor(missed.tables, '2026-11-23T13:00:00.000Z');
    expect.soft(marker(again), 'the next hour the marker is not moved').toBe(NOW);
    // The same hour, the other cases: none marks anything.
    const cases: [string, any[]][] = [
      ['23 hours past (not yet 24)', [iv('iv-m2', K.iv, { at: H(-23) })]],
      ['a cancelled interview', [iv('iv-m3', K.iv, { at: H(-30), status: 'CANCELLED' })]],
      ['a rescheduled one (the old slot cancelled, a new one ahead)', [iv('iv-m4', K.iv, { at: H(-30), status: 'CANCELLED' }), iv('iv-m5', K.iv, { at: H(48) })]],
      ['one member scored', [iv('iv-m6', K.iv, { at: H(-30) }), voteRow(K.iv, 'iv-m6', P.p1)]],
      ['a completed interview', [iv('iv-m7', K.iv, { at: H(-30), status: 'COMPLETED' })]],
    ];
    for (const [what, rows] of cases) expect.soft(marker(monitor(mk(rows))), `${what}: not marked`).toBeUndefined();
    const hired = monitor(withSaga(withRows(base, [iv('iv-m8', K.hired, { at: H(-30) })]), K.hired, {}));
    expect.soft(sagaOf(hired.tables, K.hired)['interviewMissedAt'], 'a Hired candidate is not marked').toBeUndefined();
    // Another company\'s missed interview marks B\'s candidate and flags B\'s people only.
    const bMissed = monitor(withRows(base, [iv('iv-mb', K.ivB, { at: H(-25), company: B, panel: [P.pB] })]));
    expect.soft([sagaOf(bMissed.tables, K.ivB)['interviewMissedAt'], sagaOf(bMissed.tables, K.iv)['interviewMissedAt']], 'B\'s candidate is marked, A\'s is not').toEqual([NOW, undefined]);
    expect.soft(who(flagsFor(evaluate(bMissed.tables, [K.ivB]).tables, 'RULE-MISSED-001')), 'and only B\'s Recruiter is told').toEqual([SUB.recB]);
    // The company\'s own limit: 12 hours makes a 13 hour old interview missed.
    const own = withSetting(mk([iv('iv-m9', K.iv, { at: H(-13) })]), A, 'SLA_THRESHOLDS', (d) => ({ ...d, interviewMissedAfterHours: 12 }));
    expect.soft(marker(monitor(own)), 'SLA_THRESHOLDS.interviewMissedAfterHours is the company\'s own limit').toBe(NOW);
    // Each company's own limit: A's 12 hours does not make B's 13 hour old interview missed (B keeps 24), and B's 12 does not touch A's.
    const twoCos = (aHours?: number, bHours?: number) => {
      let t = withRows(base, [iv('iv-m9', K.iv, { at: H(-13) }), iv('iv-m9b', K.ivB, { at: H(-13), company: B, panel: [P.pB] })]);
      if (aHours) t = withSetting(t, A, 'SLA_THRESHOLDS', (d) => ({ ...d, interviewMissedAfterHours: aHours }));
      if (bHours) t = withSetting(t, B, 'SLA_THRESHOLDS', (d) => ({ ...d, interviewMissedAfterHours: bHours }));
      const r = monitor(t);
      return [sagaOf(r.tables, K.iv)['interviewMissedAt'], sagaOf(r.tables, K.ivB)['interviewMissedAt']];
    };
    expect.soft(twoCos(12, undefined), 'A at 12 hours: A\'s 13 hour old interview is missed, B\'s (24 hours) is not').toEqual([NOW, undefined]);
    expect.soft(twoCos(undefined, 12), 'B at 12 hours: B\'s is missed, A\'s (24 hours) is not').toEqual([undefined, NOW]);

    // A Strong no: the deciders are told; the candidate is not changed.
    const strong = withSaga(base, K.strong, { strong_no_count: 1, score_under_review_level: 'STRONG_NO' });
    const sBefore = sagaOf(strong, K.strong);
    const sr = evaluate(strong, [K.strong]);
    expect.soft(who(flagsFor(sr.tables, 'RULE-STRONGNO-001', K.strong)), 'RULE-STRONGNO-001 goes to the Recruiters and the hiring manager (HR_OR_HM)').toEqual(sorted(...RECRUITERS_A, SUB.hmA));
    expect.soft(sagaOf(sr.tables, K.strong), 'the candidate row is exactly as it was: no stage, status or score changed').toEqual(sBefore);
    expect.soft(flagsFor(evaluate(base, [K.strong]).tables, 'RULE-STRONGNO-001'), 'no Strong no, no flag').toEqual([]);
    const hrOnly = withSetting(strong, A, 'REJECTION_RULES', (d) => ({ ...d, decider: { JUNIOR: 'HR_ONLY', MID: 'HR_ONLY', SENIOR: 'HR_ONLY' } }));
    expect.soft(who(flagsFor(evaluate(hrOnly, [K.strong]).tables, 'RULE-STRONGNO-001')), 'under HR_ONLY the hiring manager is not told').toEqual(RECRUITERS_A);

    // Decision needed: PHONE_SCREEN and TECHNICAL (MID) completed, every member scored.
    const done = (id: string, type: string) => iv(id, K.ready, { at: H(-30), type, status: 'COMPLETED', panel: [P.p1, P.p2] });
    const scored = (id: string) => [voteRow(K.ready, id, P.p1), voteRow(K.ready, id, P.p2)];
    const allIn = withRows(base, [done('iv-d1', 'PHONE_SCREEN'), done('iv-d2', 'TECHNICAL'), ...scored('iv-d1'), ...scored('iv-d2')]);
    expect.soft(who(flagsFor(evaluate(allIn, [K.ready]).tables, 'RULE-DECISION-001', K.ready)), 'all required interviews done and every vote in: the deciders are told').toEqual(sorted(...RECRUITERS_A, SUB.hmA));
    expect.soft(flagsFor(evaluate(allIn, [K.ready]).tables, 'RULE-DECISION-001').map((n) => n['title'])[0], 'with the approved title').toBe('Decision needed on Ready Decision');
    const oneMissing = withRows(base, [done('iv-d1', 'PHONE_SCREEN'), done('iv-d2', 'TECHNICAL'), ...scored('iv-d1'), voteRow(K.ready, 'iv-d2', P.p1)]);
    expect.soft(flagsFor(evaluate(oneMissing, [K.ready]).tables, 'RULE-DECISION-001'), 'a vote still missing: no flag').toEqual([]);
    const noTech = withRows(base, [done('iv-d1', 'PHONE_SCREEN'), ...scored('iv-d1')]);
    expect.soft(flagsFor(evaluate(noTech, [K.ready]).tables, 'RULE-DECISION-001'), 'a required interview not held: no flag').toEqual([]);
    const notDone = withRows(base, [done('iv-d1', 'PHONE_SCREEN'), iv('iv-d2', K.ready, { at: H(5), type: 'TECHNICAL', panel: [P.p1, P.p2] }), ...scored('iv-d1')]);
    expect.soft(flagsFor(evaluate(notDone, [K.ready]).tables, 'RULE-DECISION-001'), 'a required interview still ahead: no flag').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-6

  const dmy = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Johannesburg', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(iso)).replace('Sept', 'Sep');
  const reminders = (r: { calls: any[] }) => queued(r).filter((m: any) => m?.type === 'INTERVIEWER_REMINDER' && (Object.values(K) as string[]).includes(m.candidateId));
  const NEXT_DAY = '2026-11-24T12:00:00.000Z';

  test('AC-6 Reminders: one email per member who has not scored, the template filled and escaped; none for one who scored; none twice in a day; nothing for a guest or for another company\'s person; none for a Hired or Not hired candidate', async ({}, testInfo) => {
    once(testInfo.project.name);
    const base = world();
    const IV = 'iv-r1';
    const due = withRows(base, [iv(IV, K.iv, { at: H(-30), panel: [P.p1, P.p2, P.p3] }), voteRow(K.iv, IV, P.p1)]);
    const r = monitor(due);
    expect(r.error, say(r)).toBeUndefined();
    const sent = reminders(r);
    const want = (to: string, id: string) => ({
      type: 'INTERVIEWER_REMINDER', tenant_id: A, recipientId: id, recipientEmail: to, candidateId: K.iv, interviewId: IV,
      subject: 'Your feedback on Ivy Interview is due',
      body: `You interviewed Ivy Interview for Fleet controller on ${dmy(H(-30))}. Your feedback is due ${dmy(H(-6))}. Open: https://rec01.example/hire/feedback/${IV}`,
    });
    expect(sent.sort((a: any, b: any) => a.recipientId.localeCompare(b.recipientId)), 'one reminder each for Sizwe and Ndlovu, who have not scored; none for Thandi, who has').toEqual(
      [want('sizwe@mokoena.test', P.p2), want('ndlovu@mokoena.test', P.p3)].sort((a, b) => a.recipientId.localeCompare(b.recipientId)));
    expect.soft(postmarkOf(r), 'the monitor queues the mail; it does not send it').toEqual([]);
    // Not yet due: nothing. Moved past due: as above.
    expect.soft(reminders(monitor(withRows(base, [iv('iv-r0', K.iv, { at: H(-20), panel: [P.p2] })]))), 'feedback not yet due (20 of 24 hours): no reminder').toEqual([]);
    // Once a day.
    expect.soft(reminders(monitor(r.tables, '2026-11-23T15:00:00.000Z')), 'three hours later, the same day: none again').toEqual([]);
    expect.soft(reminders(monitor(r.tables, NEXT_DAY)).map((m: any) => m.recipientId).sort(), 'the next day: one more each, still not scored').toEqual(sorted(P.p2, P.p3));
    const voted = withRows(r.tables, [voteRow(K.iv, IV, P.p2)]);
    expect.soft(reminders(monitor(voted, NEXT_DAY)).map((m: any) => m.recipientId), 'the next day, Sizwe has scored: only Ndlovu').toEqual([P.p3]);
    // Escaped and one line.
    const odd = withSaga(due, K.iv, { firstName: 'Ivy\r\nBcc: x@y.test', lastName: "<b>O'Neil & Sons</b>" });
    const oddSent = reminders(monitor(odd))[0];
    expect.soft(oddSent.subject, 'the subject is one line').not.toMatch(/[\r\n]/);
    expect.soft(oddSent.body, 'markup, quotes and ampersands in a name are escaped in the words').toContain("&lt;b&gt;O&#39;Neil &amp; Sons&lt;/b&gt;");
    expect.soft(oddSent.body, 'and no raw tag is left').not.toMatch(/<b>/);
    // People who must not be mailed: a person of B on the panel, a disabled one, one with no address.
    const mixed = withRows(base, [iv('iv-r2', K.iv, { at: H(-30), panel: [P.pB, X.recOff, X.recNoRow, P.p2] })]);
    expect.soft(reminders(monitor(mixed)).map((m: any) => m.recipientId), 'only the member of A with an address is mailed').toEqual([P.p2]);
    // Hired and Not hired candidates get none; a cancelled interview gets none.
    for (const [what, cand] of [['Hired', K.hired], ['Not hired', K.notHired]] as const) {
      expect.soft(reminders(monitor(withRows(base, [iv(`iv-${what}`, cand, { at: H(-30), panel: [P.p2] })]))), `a ${what} candidate: no reminder`).toEqual([]);
    }
    expect.soft(reminders(monitor(withRows(base, [iv('iv-r3', K.iv, { at: H(-30), status: 'CANCELLED', panel: [P.p2] })]))), 'a cancelled interview: no reminder').toEqual([]);
    // A guest whose link has expired is not mailed; the person who owes feedback is flagged to HR instead.
    const GUEST = token(91);
    const guest = withRows(base, [iv('iv-r4', K.iv, { at: H(-300), panel: [P.p2] }), linkRow(GUEST, K.iv, 'iv-r4', H(-300), { expires: H(-130) })]);
    const gm = monitor(guest);
    expect.soft(JSON.stringify(queued(gm)), 'the guest\'s address gets nothing').not.toContain('outside.test');
    expect.soft(who(flagsFor(evaluate(gm.tables, [K.iv]).tables, 'RULE-FEEDBACK-001', K.iv)), 'HR is flagged (RULE-FEEDBACK-001) for the feedback still owed').toEqual(RECRUITERS_A);
    // Company B\'s interview: B\'s own panel member only, stamped B.
    const bDue = withRows(base, [iv('iv-rb', K.ivB, { at: H(-60), company: B, panel: [P.pB, P.p2] })]);
    const bm = reminders(monitor(bDue));
    expect.soft(bm.map((m: any) => [m.tenant_id, m.recipientId]), 'B\'s interview: B\'s member only, never a person of A').toEqual([[B, P.pB]]);
    // The sender: the override address in dev; the person\'s own address when none is set (prod).
    const dev = send(sent, base);
    expect.soft(postmarkOf(dev).map((c: any) => [c.op, c.message.To, c.message.Subject]), 'dev: every reminder goes to the override address').toEqual(sent.map(() => ['sendEmail', 'zz.override@rec09.example', 'Your feedback on Ivy Interview is due']));
    expect.soft(postmarkOf(dev)[0].message.HtmlBody, 'the mail carries the filled words').toContain('You interviewed Ivy Interview for Fleet controller');
    const prod = send(sent, base, { env: { MVP1_RECIPIENT_OVERRIDE: undefined } });
    expect.soft(postmarkOf(prod).map((c: any) => c.message.To).sort(), 'prod, no override: each goes to the member\'s own address').toEqual(['ndlovu@mokoena.test', 'sizwe@mokoena.test']);
    const html = send([{ ...sent[0], body: 'x <script>alert(1)</script> & y' }], base);
    expect.soft(postmarkOf(html)[0].message.HtmlBody, 'the sender escapes the words again').not.toContain('<script>');
  });

  // ---------------------------------------------------------------- AC-7

  /** The world with a SENT offer for Amahle Zulu that expires in two days, run through the hourly job and the engine: one draft is made. */
  function withDraft() {
    const t = withRows(world(), [offerRowOf(OFFER.main, K.offer), liveLock(A, K.offer, OFFER.main)]);
    const m = monitor(t);
    const e = evaluate(m.tables, [K.offer]);
    return { m, e, t: e.tables };
  }
  const DEV_TEXT = `Hi Amahle, a reminder that your offer for Fleet controller expires on ${dmy('2026-11-25T12:00:00Z')}. Let me know if you have any questions.`;

  test('AC-7 Drafts: an offer close to expiry makes one draft from the template; a Recruiter edits it, sends it once, or dismisses it; an employee and a manager are refused; B\'s Recruiter gets 404; nothing sends by itself', async ({}, testInfo) => {
    once(testInfo.project.name);
    const { m, e, t } = withDraft();
    expect(e.error, say(e)).toBeUndefined();
    expect(who(flagsFor(t, 'RULE-OFFER-001', K.offer)), 'the Recruiters are told').toEqual(RECRUITERS_A);
    expect.soft(flagsFor(t, 'RULE-OFFER-001')[0]!['title'], 'with the approved title').toBe(`Offer expires ${EXPIRY_DAY}`);
    const made = draftRows(t);
    expect.soft(made.length, 'one draft').toBe(1);
    const d = made[0]!;
    expect.soft([d['status'], d['kind'], d['tenant_id'], d['candidate_id'], d['to_email'], d['body']], 'a draft of offer_follow_up for A, to the candidate\'s address, from the template').toEqual(['DRAFT', 'offer_follow_up', A, K.offer, CAND_EMAIL, DEV_TEXT]);
    const id = String(d['SK']).replace('DRAFT#', '');
    expect.soft(draftRows(evaluate(t, [K.offer], { now: '2026-11-24T14:00:00.000Z' }).tables).length, 'a second firing a day later makes no second open draft').toBe(1);
    expect.soft([...queued(m), ...queued(e)].filter((q: any) => q?.type === 'DRAFT_EMAIL'), 'nothing is sent by itself').toEqual([]);
    expect.soft(draftRows(evaluate(world(), [K.noEmail]).tables), 'a candidate with no address gets no draft').toEqual([]);
    // List.
    const list = drafts(DRAFT.list, W.recU, {}, t);
    expect.soft([statusOf(list), bodyOf(list).drafts.map((x: any) => [x.id, x.candidateId, x.candidateName, x.toEmail, x.kind, x.body, x.status])], 'GET /v1/drafts: the open draft').toEqual([200, [[id, K.offer, 'Amahle Zulu', CAND_EMAIL, 'offer_follow_up', DEV_TEXT, 'DRAFT']]]);
    // Roles and companies, before any AWS call.
    for (const [what, caller] of [['an employee', C.employee], ['a hiring manager', C.hmC1], ['an approver', C.approver], ['someone with no groups', C.noGroups]] as const) {
      for (const route of Object.values(DRAFT)) {
        const r = drafts(route, caller, { id, body: { body: 'x' } }, t);
        expect.soft([statusOf(r), bodyOf(r)], `${what}: ${route} is 403`).toEqual([403, FORBIDDEN]);
        expect.soft(r.calls.filter((c: any) => c.service === 'dynamodb'), `${what}: ${route}: no row is read`).toEqual([]);
      }
    }
    const bList = drafts(DRAFT.list, C.recruiterB, {}, t);
    expect.soft(bodyOf(bList).drafts, 'B\'s Recruiter lists none of A\'s').toEqual([]);
    expect.soft(bodyOf(drafts(DRAFT.list, C.recruiterB, { headers: FORGED_A.headers, query: FORGED_A.query }, t)).drafts, 'B\'s Recruiter naming A in headers and query: still none of A\'s').toEqual([]);
    for (const route of [DRAFT.edit, DRAFT.send, DRAFT.dismiss]) {
      for (const [what, extra] of [['plainly', {}], ['naming A in headers and query', { ...FORGED_A }]] as const) {
        const r = drafts(route, C.recruiterB, { id, body: { body: 'Hi' }, headers: { 'Idempotency-Key': 'b-1', ...(extra as any).headers }, query: (extra as any).query }, t);
        expect.soft([statusOf(r), bodyOf(r)], `B's Recruiter ${what}: ${route} on A's draft is 404`).toEqual([404, NOT_FOUND]);
        expect.soft(JSON.stringify(r.tables), 'and nothing changed').toBe(JSON.stringify(t));
      }
    }
    const unknown = drafts(DRAFT.send, W.recU, { id: 'drf_nothere', headers: { 'Idempotency-Key': 'u-1' } }, t);
    expect.soft([statusOf(unknown), bodyOf(unknown)], 'a draft that does not exist is 404').toEqual([404, NOT_FOUND]);
    // Edit.
    for (const bad of ['', '   ', 'x'.repeat(5001), 7, null, undefined]) {
      const r = drafts(DRAFT.edit, W.recU, { id, body: { body: bad } }, t);
      expect.soft(statusOf(r), `edit with ${JSON.stringify(bad)?.slice(0, 20) ?? 'nothing'}: 400`).toBe(400);
    }
    // Child lock rec-09.12 (NH-344): an email leaves only while the company's reminder email switch is on, so the sends below run with it on.
    const edited = drafts(DRAFT.edit, W.recU, { id, body: { body: 'Hi Amahle, <b>new</b> words & more.' } }, draftEmailsOn(t, A));
    expect.soft([statusOf(edited), bodyOf(edited).body], 'an edit keeps plain text as typed').toEqual([200, 'Hi Amahle, <b>new</b> words & more.']);
    expect.soft(draftRows(edited.tables)[0]!['body'], 'and is stored').toBe('Hi Amahle, <b>new</b> words & more.');
    expect.soft(statusOf(drafts(DRAFT.edit, W.recU, { id, body: { body: 'x'.repeat(5000) } }, t)), '5000 characters is allowed').toBe(200);
    // Send: one email, the sender recorded, never twice.
    const s1 = drafts(DRAFT.send, W.recU, { id, headers: { 'Idempotency-Key': 'send-1' } }, edited.tables);
    expect.soft([statusOf(s1), bodyOf(s1).status], 'send: 200 SENT').toEqual([200, 'SENT']);
    const mails = queued(s1).filter((q: any) => q?.type === 'DRAFT_EMAIL');
    expect.soft(mails.map((q: any) => [q.tenant_id, q.recipientEmail, q.candidateId, q.body]), 'exactly one email is queued, to the candidate\'s address, with the edited words').toEqual([[A, CAND_EMAIL, K.offer, 'Hi Amahle, <b>new</b> words & more.']]);
    const row = draftRows(s1.tables)[0]!;
    expect.soft([row['status'], row['sent_by'], row['sent_at']], 'the row records who sent it and when').toEqual(['SENT', REC_U, NOW]);
    const same = drafts(DRAFT.send, W.recU, { id, headers: { 'Idempotency-Key': 'send-1' } }, s1.tables);
    expect.soft([statusOf(same), queued(same).length], 'the same key again: the same answer, nothing more queued').toEqual([200, 0]);
    const second = drafts(DRAFT.send, W.recU, { id, headers: { 'Idempotency-Key': 'send-2' } }, s1.tables);
    expect.soft([statusOf(second), bodyOf(second), queued(second).length], 'a second send with a new key is refused, nothing queued').toEqual([409, { error: 'Conflict', code: 'NOT_OPEN' }, 0]);
    expect.soft(statusOf(drafts(DRAFT.edit, W.recU, { id, body: { body: 'late' } }, s1.tables)), 'a sent draft cannot be edited').toBe(409);
    expect.soft(statusOf(drafts(DRAFT.dismiss, W.recU, { id }, s1.tables)), 'or dismissed').toBe(409);
    expect.soft(bodyOf(drafts(DRAFT.list, W.recU, {}, s1.tables)).drafts, 'and is no longer listed as open').toEqual([]);
    // The sender mails it as the person\'s words, escaped, to the override in dev.
    const out = send(mails, t);
    expect.soft(postmarkOf(out).map((c: any) => [c.message.To, c.message.HtmlBody.includes('&lt;b&gt;new&lt;/b&gt;')]), 'the sender writes the words escaped, to the override address in dev').toEqual([['zz.override@rec09.example', true]]);
    // Dismiss.
    const dis = drafts(DRAFT.dismiss, W.recU, { id }, t);
    expect.soft([statusOf(dis), bodyOf(dis).status, queued(dis).length], 'dismiss: 200 DISMISSED, nothing sent').toEqual([200, 'DISMISSED', 0]);
    expect.soft(statusOf(drafts(DRAFT.send, W.recU, { id, headers: { 'Idempotency-Key': 'send-3' } }, dis.tables)), 'a dismissed draft cannot be sent').toBe(409);
    expect.soft(bodyOf(drafts(DRAFT.list, W.recU, {}, dis.tables)).drafts, 'and is not listed').toEqual([]);
    // Company B\'s offer makes B\'s draft only.
    const bT = withRows(world(), [offerRowOf(OFFER.b, K.offerB, { company: B, drafter: X.apB }), liveLock(B, K.offerB, OFFER.b)]);
    const bE = evaluate(monitor(bT).tables, [K.offerB]);
    expect.soft(draftRows(bE.tables).map((x) => x['tenant_id']), 'B\'s offer makes a draft of B').toEqual([B]);
    expect.soft(bodyOf(drafts(DRAFT.list, W.recU, {}, bE.tables)).drafts, 'A\'s Recruiter does not see it').toEqual([]);
    expect.soft(bodyOf(drafts(DRAFT.list, C.recruiterB, {}, bE.tables)).drafts.length, 'B\'s Recruiter does').toBe(1);
    // A's Recruiter naming B in headers and query cannot see or act on B's draft.
    const bId = String(draftRows(bE.tables)[0]!['SK']).replace('DRAFT#', '');
    expect.soft(bodyOf(drafts(DRAFT.list, W.recU, { headers: FORGED_B.headers, query: FORGED_B.query }, bE.tables)).drafts, 'A\'s Recruiter naming B: none of B\'s drafts').toEqual([]);
    for (const route of [DRAFT.edit, DRAFT.send, DRAFT.dismiss]) {
      const r = drafts(route, W.recU, { id: bId, body: { body: 'Hi' }, headers: { 'Idempotency-Key': 'a-forge', ...FORGED_B.headers }, query: FORGED_B.query }, bE.tables);
      expect.soft([statusOf(r), bodyOf(r), JSON.stringify(r.tables) === JSON.stringify(bE.tables), queued(r).length], `A's Recruiter naming B: ${route} on B's draft is 404, nothing changed or queued`).toEqual([404, NOT_FOUND, true, 0]);
    }
    // A request key belongs to the company and the person who made it: B's Recruiter sending with A's key gets no answer of A's.
    const bKey = drafts(DRAFT.send, C.recruiterB, { id, headers: { 'Idempotency-Key': 'send-1' } }, s1.tables);
    expect.soft([statusOf(bKey), bodyOf(bKey), queued(bKey).length], 'B\'s Recruiter re-sending A\'s key "send-1" on A\'s draft: 404 Not found, nothing of A\'s, nothing queued').toEqual([404, NOT_FOUND, 0]);
    expect.soft(JSON.stringify(bodyOf(bKey)), 'the body has nothing of A\'s (not the candidate, address or words)').not.toMatch(/Amahle|amahle|candidate\.test|Hi Amahle/);
    const bKeyUnknown = drafts(DRAFT.send, C.recruiterB, { id: 'drf_nothere', headers: { 'Idempotency-Key': 'send-1' } }, s1.tables);
    expect.soft([statusOf(bKeyUnknown), bodyOf(bKeyUnknown)], 'and on an id that does not exist: 404 as well').toEqual([404, NOT_FOUND]);
    // The same company, another person, the same key: also not A's saved answer.
    const otherPerson = drafts(DRAFT.send, C.recruiter, { id, headers: { 'Idempotency-Key': 'send-1' } }, s1.tables);
    expect.soft(JSON.stringify(bodyOf(otherPerson)).includes('Amahle') && statusOf(otherPerson) === 200, 'another Recruiter of A with the same key is not handed the first person\'s saved answer').toBe(false);
  });

  // ---------------------------------------------------------------- AC-8

  const SERVICES = ['evaluateIntelligenceRules/index.js', 'getIntelligenceTiles/index.js', 'monitorTalentFlowSLAs/index.js', 'sendTalentFlowNotification/index.js', 'manageDrafts/index.mjs'];
  const SHARED = ['recipients.mjs', 'flag-titles.mjs', 'flag-people.mjs', 'intelligence-rules.mjs'];
  const MODEL = /bedrock|anthropic|openai|invokemodel|converse(stream)?command|textract|comprehend|sagemaker|rekognition|nalekoai|talentflowaichat/i;

  test('AC-8 No paid model: no model client in any file of this card, Bedrock is refused, and every run made no model call', async ({}, testInfo) => {
    once(testInfo.project.name);
    for (const f of SERVICES) {
      expect.soft(existsSync(join(REPO, 'lambda', f)), `lambda/${f} exists`).toBe(true);
      const src = existsSync(join(REPO, 'lambda', f)) ? read('lambda', ...f.split('/')) : '';
      expect.soft(src.match(MODEL) ?? [], `lambda/${f} names no model client`).toEqual([]);
    }
    for (const f of SHARED) {
      expect.soft(existsSync(join(REPO, 'lambda', 'shared', f)), `lambda/shared/${f} exists`).toBe(true);
      const src = existsSync(join(REPO, 'lambda', 'shared', f)) ? read('lambda', 'shared', f) : '';
      expect.soft(src.match(MODEL) ?? [], `lambda/shared/${f} names no model client`).toEqual([]);
    }
    const tf = ['talent-flow-manage-drafts.tf', 'talent-flow-rec09-grants.tf'].map((f) => read('talent-flow-infra', f)).join('\n');
    expect.soft(tf.match(/bedrock/i) ?? [], 'no Terraform of this card grants Bedrock').toEqual([]);
    // Every run of a whole round (rules, tiles, hourly job, drafts, sender) calls no model and no outside web address.
    const { m, e, t } = withDraft();
    const runs: Run[] = [m, e, tiles(C.recruiter, t), drafts(DRAFT.list, W.recU, {}, t), send([{ type: 'DRAFT_EMAIL', tenant_id: A, recipientEmail: CAND_EMAIL, body: 'x', subject: 's' }], t)];
    for (const r of runs) {
      expect.soft(r.error, say(r)).toBeUndefined();
      expect.soft(r.calls.filter((c: any) => /bedrock|http|textract|comprehend/i.test(String(c.service))), 'no model or web call').toEqual([]);
      expect.soft(logsOf(r).filter((l) => /import.*(bedrock|anthropic)/i.test(l)), 'no model client was loaded').toEqual([]);
    }
  });

  // ---------------------------------------------------------------- AC-9

  test('AC-9 Module and cooldown: a company with Recruitment off is skipped with one line; a rule inside its cooldown does not fire again, and fires again after it', async ({}, testInfo) => {
    once(testInfo.project.name);
    const D = 'ten_dddddddddddddddddddddddddd';
    const base = withRows(world(), [seedRow('CAND-09REC09DOFFAAAAAAAAAA1', 'Dube', 'Late', 'APPLIED', 30, { company: D, role: R.b, hm: SUB.hmB, sla: 'BREACHED' }),
      iv('iv-d-off', 'CAND-09REC09DOFFAAAAAAAAAA1', { at: H(-30), company: D, panel: [P.p2] })]);
    const off = evaluate(base, ['CAND-09REC09DOFFAAAAAAAAAA1']);
    expect.soft([notifRows(off.tables), firings(off.tables), draftRows(off.tables)], 'the engine: nothing is written for a company with Recruitment off').toEqual([[], [], []]);
    const skip = logsOf(off).filter((l) => /Module off, skipped/.test(l));
    expect.soft(skip.length, 'one "Module off, skipped" line').toBe(1);
    expect.soft(skip[0], 'with the company id and no names').toMatch(new RegExp(D));
    expect.soft(skip[0], 'and no name or address').not.toMatch(/Dube|@/);
    const mon = monitor(base);
    expect.soft(sagaOf(mon.tables, 'CAND-09REC09DOFFAAAAAAAAAA1')['interviewMissedAt'], 'the hourly job marks nothing for it').toBeUndefined();
    expect.soft(reminders(mon).filter((m: any) => m.tenant_id === D), 'and queues no reminder for it').toEqual([]);
    expect.soft(logsOf(mon).filter((l) => /Module off, skipped/.test(l)).length, 'and says so').toBeGreaterThan(0);
    expect.soft(sagaOf(mon.tables, K.late)['slaStatus'], 'the other companies are judged as usual').toBeDefined();
    // Cooldown: 24 hours for Over time; 72 for Strong no.
    const first = evaluate(world(), [K.late]);
    const n1 = notifRows(first.tables).length;
    expect(n1, 'the first firing tells people').toBeGreaterThan(0);
    const soon = evaluate(first.tables, [K.late], { now: '2026-11-23T13:00:00.000Z' });
    expect.soft(notifRows(soon.tables).length, 'an hour later: no repeat').toBe(n1);
    expect.soft(firings(soon.tables).length, 'and no second event row').toBe(1);
    expect.soft(logsOf(soon).filter((l) => /within cooldown/i.test(l)).length, 'it says why').toBeGreaterThan(0);
    const day = evaluate(first.tables, [K.late], { now: '2026-11-24T13:00:00.000Z' });
    expect.soft(notifRows(day.tables).length, 'after 25 hours: told again').toBe(n1 * 2);
    const strong = withSaga(world(), K.strong, { strong_no_count: 1 });
    const s1 = evaluate(strong, [K.strong]);
    const sn = notifRows(s1.tables).length;
    expect.soft(notifRows(evaluate(s1.tables, [K.strong], { now: '2026-11-24T13:00:00.000Z' }).tables).length, 'Strong no after 25 hours: not again (72)').toBe(sn);
    expect.soft(notifRows(evaluate(s1.tables, [K.strong], { now: '2026-11-26T13:00:00.000Z' }).tables).length, 'after 73 hours: again').toBe(sn * 2);
    // Another rule or another candidate is not held back by this one.
    const both = evaluate(first.tables, [K.lateHm2], { now: '2026-11-23T13:00:00.000Z' });
    expect.soft(who(notifRows(both.tables).filter((n) => n['candidateId'] === K.lateHm2)), 'another candidate: told at once, the Recruiters of A and that candidate\'s hiring manager').toEqual(sorted(...RECRUITERS_A, SUB.hm2A));
    // B\'s own firing of the same rule is not held back by A\'s cooldown.
    const bFire = evaluate(first.tables, [K.lateB], { now: '2026-11-23T13:00:00.000Z' });
    expect.soft(who(notifRows(bFire.tables).filter((n) => n['candidateId'] === K.lateB)), 'B\'s people are told').toEqual(sorted(SUB.recB, SUB.hmB));
  });

  // ---------------------------------------------------------------- AC-11 (REC-09.4, NH-314)

  test('AC-11 Missed interview clears: the flag holds only while the marked interview is still booked for the same time, unscored and the same company\'s; a later miss is flagged again', async ({}, testInfo) => {
    once(testInfo.project.name);
    const base = world();
    const MISSED = 'RULE-MISSED-001';
    const markerOf = (t: Tables, id = K.iv) => { const s = sagaOf(t, id); return { at: s['interviewMissedAt'], id: s['interviewMissedId'], slot: s['interviewMissedSlot'] }; };
    /** The candidates the caller's tiles answer flags "Missed interview" for. */
    const missedTiles = (r: Run) => ((bodyOf(r)?.tiles ?? []) as any[]).filter((x) => x.ruleId === MISSED).map((x) => x.entityId);
    const flagCount = (t: Tables, id = K.iv) => flagsFor(t, MISSED, id).length;
    /** The marker writes of a monitor run on this candidate's row (an UpdateItem that sets interviewMissedAt), tried or done. */
    const markWrites = (r: { calls: any[] }, id = K.iv) => r.calls.filter((c: any) => c.service === 'dynamodb' && c.op === 'UpdateItem' && /interviewMissedAt/.test(String(c.input?.UpdateExpression ?? '')) && JSON.stringify(c.input?.Key ?? {}).includes(`CANDIDATE#${id}`));
    const T25 = H(25); // a day and an hour on: past RULE-MISSED-001's 24 hour cooldown

    // AC-11.1 Marked, then rescheduled.
    const m = monitor(withRows(base, [iv('iv-r1', K.iv, { at: H(-25) })]));
    expect.soft(m.error, say(m)).toBeUndefined();
    expect.soft(markerOf(m.tables), 'AC-11.1 the marker names the interview and its time').toEqual({ at: NOW, id: 'iv-r1', slot: H(-25) });
    const e1 = evaluate(m.tables, [K.iv]);
    expect.soft(who(flagsFor(e1.tables, MISSED, K.iv)), 'AC-11.1 the Recruiters of A are told').toEqual(RECRUITERS_A);
    expect.soft(missedTiles(tiles(C.recruiter, e1.tables)), 'AC-11.1 the tile shows the flag').toEqual([K.iv]);
    const moved = withIvRow(e1.tables, K.iv, 'iv-r1', { scheduledAt: H(48) });
    expect.soft(missedTiles(tiles(C.recruiter, moved)), 'AC-11.1 rescheduled: the tile no longer shows the flag').toEqual([]);
    const e1b = evaluate(moved, [K.iv], { now: T25 });
    expect.soft(flagCount(e1b.tables), 'AC-11.1 rescheduled: the engine a day later makes no new flag').toBe(flagCount(e1.tables));
    expect.soft(missedTiles(tiles(C.recruiter, e1b.tables, { now: T25 })), 'AC-11.1 rescheduled: and after that engine run the tile has no flag').toEqual([]);
    const m1b = monitor(moved, T25);
    expect.soft(markWrites(m1b), 'AC-11.1 rescheduled: the next run does not mark it').toEqual([]);
    expect.soft(markerOf(m1b.tables), 'AC-11.1 the marker stays as a record').toEqual({ at: NOW, id: 'iv-r1', slot: H(-25) });

    // AC-11.2 Missed again after the reschedule: 25 hours past the new time, still no vote.
    const T73 = H(73);
    const m2 = monitor(e1b.tables, T73);
    expect.soft(markerOf(m2.tables), 'AC-11.2 re-marked with the new time and the new run\'s time').toEqual({ at: T73, id: 'iv-r1', slot: H(48) });
    const e2 = evaluate(m2.tables, [K.iv], { now: T73 });
    const new2 = flagsFor(e2.tables, MISSED, K.iv).slice(flagCount(e1b.tables));
    expect.soft(who(new2), 'AC-11.2 the Recruiters of A are told once more, once each').toEqual(RECRUITERS_A);
    expect.soft(new2.map((n) => n['title']).filter((v, i, a) => a.indexOf(v) === i), 'AC-11.2 with the approved title').toEqual(['Missed interview']);
    expect.soft(missedTiles(tiles(C.recruiter, e2.tables, { now: T73 })), 'AC-11.2 the tile shows it').toEqual([K.iv]);

    // AC-11.3 Scored after being marked; a vote on another interview of the same candidate does not count.
    const other = withRows(e1.tables, [iv('iv-r3x', K.iv, { at: H(-50), type: 'PHONE_SCREEN', status: 'COMPLETED' }), voteRow(K.iv, 'iv-r3x', P.p1)]);
    expect.soft(missedTiles(tiles(C.recruiter, other)), 'AC-11.3 a vote on a different interview: the flag stays').toEqual([K.iv]);
    const scored = withRows(e1.tables, [voteRow(K.iv, 'iv-r1', P.p2)]);
    expect.soft(missedTiles(tiles(C.recruiter, scored)), 'AC-11.3 one panel member scored it: no flag on the tile').toEqual([]);
    const e3 = evaluate(scored, [K.iv], { now: T25 });
    expect.soft(flagCount(e3.tables), 'AC-11.3 scored: the engine a day later makes no new flag').toBe(flagCount(e1.tables));
    const guest = withRows(e1.tables, [voteRow(K.iv, 'iv-r1', 'GUEST#g-rec094')]);
    expect.soft(missedTiles(tiles(C.recruiter, guest)), 'AC-11.3 a guest\'s score counts too').toEqual([]);

    // AC-11.4 Closed after being marked.
    for (const status of ['COMPLETED', 'DID_NOT_HAPPEN']) {
      const closed = withIvRow(e1.tables, K.iv, 'iv-r1', { status });
      expect.soft(missedTiles(tiles(C.recruiter, closed)), `AC-11.4 ${status}: no flag on the tile`).toEqual([]);
      expect.soft(flagCount(evaluate(closed, [K.iv], { now: T25 }).tables), `AC-11.4 ${status}: the engine a day later makes no new flag`).toBe(flagCount(e1.tables));
    }

    // AC-11.5 Two missed interviews of the same candidate, both in one run: one marker, kept while it holds, moved once it is dealt with.
    const two = withRows(base, [iv('iv-r5a', K.iv, { at: H(-25), type: 'TECHNICAL' }), iv('iv-r5b', K.iv, { at: H(-26), type: 'PHONE_SCREEN' })]);
    const m5 = monitor(two);
    expect.soft(markWrites(m5).length, 'AC-11.5 one run with two missed interviews writes the marker once').toBe(1);
    const first = markerOf(m5.tables);
    const slotOf: Record<string, string> = { 'iv-r5a': H(-25), 'iv-r5b': H(-26) };
    expect.soft(first.id !== undefined && first.slot === slotOf[String(first.id)] && first.at === NOW, `AC-11.5 the marker names one of them with its own time (${JSON.stringify(first)})`).toBe(true);
    const m5b = monitor(m5.tables, H(1));
    expect.soft(markWrites(m5b), 'AC-11.5 an hour later: no write').toEqual([]);
    expect.soft(markerOf(m5b.tables), 'AC-11.5 an hour later: the marker stays on the first').toEqual(first);
    const e5 = evaluate(m5b.tables, [K.iv], { now: H(1) });
    const second = first.id === 'iv-r5a' ? 'iv-r5b' : 'iv-r5a';
    const firstScored = withRows(e5.tables, [voteRow(K.iv, String(first.id), P.p1)]);
    const m5c = monitor(firstScored, T25);
    expect.soft(markerOf(m5c.tables), 'AC-11.5 the first scored, a day later: the marker moves to the second').toEqual({ at: T25, id: second, slot: slotOf[second] });
    const e5c = evaluate(m5c.tables, [K.iv], { now: T25 });
    expect.soft(who(flagsFor(e5c.tables, MISSED, K.iv).slice(flagCount(e5.tables))), 'AC-11.5 exactly one new flag per Recruiter of A').toEqual(RECRUITERS_A);
    expect.soft(missedTiles(tiles(C.recruiter, e5c.tables, { now: T25 })), 'AC-11.5 the tile shows the flag').toEqual([K.iv]);

    // AC-11.6 An old marker (written before this card: no slot).
    const old = withSaga(withRows(base, [iv('iv-r6', K.iv, { at: H(-30) })]), K.iv, { interviewMissedAt: H(-6), interviewMissedId: 'iv-r6' });
    const e6 = evaluate(old, [K.iv]);
    expect.soft(flagCount(e6.tables), 'AC-11.6 an old marker: the engine fires nothing').toBe(0);
    expect.soft(missedTiles(tiles(C.recruiter, e6.tables)), 'AC-11.6 an old marker: no flag on the tile').toEqual([]);
    const m6 = monitor(e6.tables);
    expect.soft(markerOf(m6.tables), 'AC-11.6 still missed: the next run writes the full marker').toEqual({ at: NOW, id: 'iv-r6', slot: H(-30) });
    expect.soft(who(flagsFor(evaluate(m6.tables, [K.iv]).tables, MISSED, K.iv)), 'AC-11.6 and then the Recruiters of A are told').toEqual(RECRUITERS_A);

    // AC-11.7 Two companies. B's candidate with an interview row stamped with company A, planted under B's candidate.
    const planted = iv('iv-r7a', K.ivB, { at: H(-25), company: A, panel: [P.pB] });
    const bMarked = withSaga(withRows(base, [planted]), K.ivB, { interviewMissedAt: NOW, interviewMissedId: 'iv-r7a', interviewMissedSlot: H(-25) });
    const e7 = evaluate(bMarked, [K.ivB]);
    expect.soft(flagCount(e7.tables, K.ivB), 'AC-11.7 a marker naming another company\'s interview: the engine fires nothing').toBe(0);
    expect.soft(missedTiles(tiles(C.recruiterB, e7.tables)), 'AC-11.7 and B\'s tiles show no flag').toEqual([]);
    const m7 = monitor(withRows(base, [planted]));
    expect.soft(markerOf(m7.tables, K.ivB), 'AC-11.7 the monitor does not mark B\'s candidate for an interview stamped A').toEqual({ at: undefined, id: undefined, slot: undefined });
    // Each company's own missed interview: each Recruiter sees only their own company's flag.
    const both = monitor(withRows(base, [iv('iv-r7', K.iv, { at: H(-25) }), iv('iv-r7b', K.ivB, { at: H(-25), company: B, panel: [P.pB] })]));
    expect.soft(markerOf(both.tables, K.ivB), 'AC-11.7 B\'s own missed interview marks B\'s candidate').toEqual({ at: NOW, id: 'iv-r7b', slot: H(-25) });
    const e7b = evaluate(both.tables, [K.iv, K.ivB]);
    expect.soft(who(flagsFor(e7b.tables, MISSED, K.ivB)), 'AC-11.7 only B\'s Recruiter is told of B\'s').toEqual([SUB.recB]);
    expect.soft(missedTiles(tiles(C.recruiterB, e7b.tables)), 'AC-11.7 B\'s Recruiter: B\'s candidate only').toEqual([K.ivB]);
    expect.soft(missedTiles(tiles(C.recruiterB, e7b.tables, FORGED_A)), 'AC-11.7 B\'s Recruiter forging A: still B\'s only').toEqual([K.ivB]);
    expect.soft(missedTiles(tiles(C.recruiter, e7b.tables)), 'AC-11.7 A\'s Recruiter: A\'s candidate only').toEqual([K.iv]);
    expect.soft(missedTiles(tiles(C.recruiter, e7b.tables, FORGED_B)), 'AC-11.7 A\'s Recruiter forging B: still A\'s only').toEqual([K.iv]);

    // AC-11.8 Text check: the one helper in all three, called with no limit or clock, the old line gone.
    const HELPER = /(?:from\s+|import\(\s*)['"]\.\.\/shared\/interview-missed\.mjs['"]/;
    for (const f of ['evaluateIntelligenceRules', 'getIntelligenceTiles', 'monitorTalentFlowSLAs']) {
      const text = read('lambda', f, 'index.js');
      expect.soft(HELPER.test(text), `AC-11.8 ${f} loads ../shared/interview-missed.mjs`).toBe(true);
      const calls = argsOf(text, 'missedNow');
      expect.soft(calls.length, `AC-11.8 ${f} calls missedNow`).toBeGreaterThan(0);
      expect.soft(calls.filter((a) => a.length !== 3), `AC-11.8 ${f}: every missedNow call has exactly three arguments (row, interviews, votes)`).toEqual([]);
      expect.soft(text.includes('INTERVIEW_MISSED: (item) => (item.interviewMissedAt ? true : null)'), `AC-11.8 ${f}: the old "marker present" signal is gone`).toBe(false);
    }
    const helperFile = join(REPO, 'lambda', 'shared', 'interview-missed.mjs');
    expect.soft(existsSync(helperFile), 'AC-11.8 lambda/shared/interview-missed.mjs exists').toBe(true);
    if (existsSync(helperFile)) {
      const def = /export\s+(?:async\s+)?function\s+missedNow\s*\(([^)]*)\)|export\s+const\s+missedNow\s*=\s*(?:async\s*)?\(([^)]*)\)/.exec(readFileSync(helperFile, 'utf8'));
      expect.soft(def ? (def[1] ?? def[2] ?? '').split(',').filter((p) => p.trim()).length : -1, 'AC-11.8 missedNow takes three inputs: no limit, no clock').toBe(3);
    }
  });

  // ---------------------------------------------------------------- AC-12 (REC-09.5, NH-315)

  test('AC-12 Offer approval waiting by the clock: the approvers are told on the day the wait reaches two days, once a day at most, and the flag goes once the offer is approved, sent back, withdrawn or sent; each company\'s own only', async ({}, testInfo) => {
    once(testInfo.project.name);
    const APPR = 'RULE-APPROVAL-001';
    const S1 = H(-1); // the offer was submitted an hour before NOW
    const DAY2 = H(47.5); // S1 + 48 h 30 min: the wait has reached two days
    const FIVE = H(119); // S1 + 5 days: more than 24 h after the day-2 flag, so RULE-APPROVAL-001's cooldown has passed
    const APPROVERS_A = [X.ap2]; // perm-approve-offers in A, never the drafter (ap1); apNoRow has no Member row (AC-2)
    const NEW_OFFER = 'offer-09rec095new0001';
    const FIELDS = ['offerStatus', 'currentApprovalStep', 'approvalStartedAt', 'approvalAgeDays'];
    /** The approval fields of a candidate's row as stored. */
    const approvalOf = (t: Tables, id = K.appr) => { const s = sagaOf(t, id); return Object.fromEntries(FIELDS.map((f) => [f, s[f]])); };
    /** The candidate's row as stored, less the SLA loop's and REC-17's own fields (not counted, spec AC-12.2). */
    const NOT_COUNTED = ['slaStatus', 'slaBreachedAt', 'slaBreachedStage', 'quiet_checked_at'];
    const rowOf = (t: Tables, id = K.appr) => { const s: Record<string, any> = { ...sagaOf(t, id) }; for (const f of NOT_COUNTED) delete s[f]; return s; };
    const flags = (t: Tables, id = K.appr) => flagsFor(t, APPR, id);
    /** The candidates the caller's tiles answer flags "Offer approval waiting" for. */
    const apprTiles = (r: Run) => ((bodyOf(r)?.tiles ?? []) as any[]).filter((x) => x.ruleId === APPR).map((x) => x.entityId);
    /** An offer row changed in place (approve, send back, withdraw, send, submit again); throws unless exactly one row matches. */
    const withOffer = (t: Tables, id: string, change: Record<string, any>): Tables => {
      const out = structuredClone(t);
      let found = 0;
      out[TABLE.state] = (out[TABLE.state] ?? []).map((r) => {
        if (r['PK']?.['S'] !== `OFFER#${id}` || r['SK']?.['S'] !== 'OFFER') return r;
        found++;
        return av({ ...plain(r), ...change });
      });
      if (found !== 1) throw new Error(`withOffer: ${found} rows for ${id}`);
      return out;
    };
    /** The same world with these offer rows moved to the end of the table, in this order (the order the scan reads them). */
    const offersLast = (t: Tables, ids: string[]): Tables => {
      const out = structuredClone(t);
      const rows = out[TABLE.state] ?? [];
      const moved = ids.map((id) => rows.find((r) => r['PK']?.['S'] === `OFFER#${id}` && r['SK']?.['S'] === 'OFFER')!);
      out[TABLE.state] = [...rows.filter((r) => !moved.includes(r)), ...moved];
      return out;
    };
    const waitingOffer = (o: { cand?: string; id?: string; company?: string; sub?: string; drafter?: string } = {}) => {
      const company = o.company ?? A, cand = o.cand ?? K.appr, id = o.id ?? OFFER.appr;
      return [offerRowOf(id, cand, { company, state: 'WAITING_APPROVAL', submittedAt: o.sub ?? S1, ...(o.drafter ? { drafter: o.drafter } : {}) }), liveLock(company, cand, id)];
    };
    const offerRows = (t: Tables) => JSON.stringify(rowsOf(t, TABLE.state).filter((r) => String(r['PK']).startsWith('OFFER#')));
    // Every run of this test, for AC-12.7.
    const runs: { kind: 'monitor' | 'engine' | 'tiles'; r: Run; before: Tables }[] = [];
    const mon = (t: Tables, now: string) => { const r = monitor(t, now); runs.push({ kind: 'monitor', r, before: t }); return r; };
    const eng = (t: Tables, ids: string[], now: string) => { const r = evaluate(t, ids, { now }); runs.push({ kind: 'engine', r, before: t }); return r; };
    const tl = (who: any, t: Tables, now: string, o: Record<string, any> = {}) => { const r = tiles(who, t, { now, ...o }); runs.push({ kind: 'tiles', r, before: t }); return r; };
    /** Submitted at S1, the monitor and the engine at NOW, then at DAY2: the snapshot holds an age of 2 and the approvers are told. */
    const day2 = (t0: Tables, ids = [K.appr]) => {
      const m0 = mon(t0, NOW);
      const e0 = eng(m0.tables, ids, NOW);
      const m2 = mon(e0.tables, DAY2);
      const e2 = eng(m2.tables, ids, DAY2);
      return { m0, e0, m2, e2 };
    };
    const base = withRows(world(), waitingOffer());

    // AC-12.1 Raised on the day.
    const { m0, e0, m2, e2 } = day2(base);
    expect(m0.error, say(m0)).toBeUndefined();
    expect.soft(approvalOf(m0.tables), 'AC-12.1 the first run copies the wait onto the candidate\'s row, age 0').toEqual({ offerStatus: 'WAITING_APPROVAL', currentApprovalStep: 'APPROVER', approvalStartedAt: S1, approvalAgeDays: 0 });
    expect.soft(flags(e0.tables), 'AC-12.1 the engine at NOW: no Offer approval waiting flag').toEqual([]);
    expect.soft(apprTiles(tl(C.recruiter, e0.tables, NOW)), 'AC-12.1 and no flag on the tile').toEqual([]);
    expect.soft(rowOf(m2.tables), 'AC-12.1 at S1 + 48 h 30 min the run writes the row once: approvalAgeDays 2, nothing else of it changed').toEqual({ ...rowOf(e0.tables), approvalAgeDays: 2 });
    const told = flags(e2.tables);
    expect.soft(who(told), 'AC-12.1 the engine on that row: exactly one flag per approver of A, never the drafter').toEqual(APPROVERS_A);
    expect.soft(told.map((n) => n['title']).filter((v, i, a) => a.indexOf(v) === i), 'AC-12.1 with the approved title').toEqual(['Offer approval waiting']);
    expect.soft(told.filter((n) => n['tenant_id'] !== A), 'AC-12.1 every flag is A\'s; nobody of B gets one').toEqual([]);
    expect.soft(apprTiles(tl(C.recruiter, e2.tables, DAY2)), 'AC-12.1 A\'s Recruiter sees the flag on the tile').toEqual([K.appr]);

    // AC-12.2 One touch a day: no approval write from S1 + 49 h to S1 + 71 h, one at S1 + 72 h 30 min.
    let t2 = e2.tables;
    const changed: string[] = [];
    for (let h = 48; h <= 70; h++) {
      const m = mon(t2, H(h));
      if (JSON.stringify(rowOf(m.tables)) !== JSON.stringify(rowOf(t2))) changed.push(`${H(h)} ${JSON.stringify(approvalOf(m.tables))}`);
      t2 = m.tables;
    }
    expect.soft(changed, 'AC-12.2 hourly runs from S1 + 49 h to S1 + 71 h write nothing on the candidate\'s row (SLA and quiet fields not counted)').toEqual([]);
    const m72 = mon(t2, H(71.5));
    expect.soft(rowOf(m72.tables), 'AC-12.2 the run at S1 + 72 h 30 min writes once: approvalAgeDays 3').toEqual({ ...rowOf(t2), approvalAgeDays: 3 });

    // AC-12.3 Approved: the next run takes the waiting step off, the tile stops showing it before and after the engine, nothing comes back.
    const cleared = (t: Tables, now: string, label: string, status: string, start = S1) => {
      const before = sagaOf(t, K.appr);
      const m = mon(t, now);
      expect.soft(m.error, say(m)).toBeUndefined();
      const a = approvalOf(m.tables);
      expect.soft([a['offerStatus'], a['currentApprovalStep'], a['approvalStartedAt']], `${label}: the next run writes currentApprovalStep null and offerStatus ${status}, and keeps approvalStartedAt`).toEqual([status, null, start]);
      expect.soft(Object.keys(before).filter((k) => !(k in sagaOf(m.tables, K.appr))), `${label}: nothing is removed from the row`).toEqual([]);
      return m;
    };
    const afterClear = (m: Run, label: string, flagsBefore: number) => {
      expect.soft(apprTiles(tl(C.recruiter, m.tables, FIVE)), `${label}: at S1 + 5 days, before the engine runs on the cleared row, no flag on the tile`).toEqual([]);
      const e = eng(m.tables, [K.appr], FIVE);
      expect.soft(flags(e.tables).length, `${label}: the engine on the cleared row, cooldown passed, makes no new flag`).toBe(flagsBefore);
      expect.soft(apprTiles(tl(C.recruiter, e.tables, FIVE)), `${label}: and after it, still no flag on the tile`).toEqual([]);
      return e;
    };
    const approved = withOffer(e2.tables, OFFER.appr, { state: 'APPROVED', approval: { approver_id: X.ap2, approver_name: 'Pat', at: H(48), mode: 'ONE_APPROVER' }, updated_at: H(48) });
    const m3 = cleared(approved, H(48.5), 'AC-12.3 approved', 'APPROVED');
    const e3 = afterClear(m3, 'AC-12.3 approved', told.length);
    let t3 = e3.tables;
    const later: string[] = [];
    for (const h of [120, 144, 168]) {
      const m = mon(t3, H(h));
      if (JSON.stringify(rowOf(m.tables)) !== JSON.stringify(rowOf(t3))) later.push(`${H(h)} ${JSON.stringify(approvalOf(m.tables))}`);
      t3 = m.tables;
    }
    expect.soft(later, 'AC-12.3 later runs make no approval write for this offer').toEqual([]);

    // AC-12.4 Sent back, withdrawn, sent (expiry outside offerExpiryWarningDays).
    const SENT_BACK = { state: 'DRAFT', updated_at: H(48), approval_history: [{ kind: 'SENT_BACK', by: X.ap2, by_name: 'Pat', note: 'Check the start date', at: H(48) }] };
    const closings: [string, Record<string, any>, string][] = [
      ['AC-12.4 sent back', SENT_BACK, 'DRAFT'],
      ['AC-12.4 withdrawn', { state: 'WITHDRAWN', updated_at: H(48) }, 'WITHDRAWN'],
      ['AC-12.4 sent', { state: 'SENT', sent_at: H(48), updated_at: H(48), expiry_date: '2027-01-29' }, 'SENT'],
    ];
    for (const [label, change, status] of closings) afterClear(cleared(withOffer(e2.tables, OFFER.appr, change), H(48.5), label, status), label, told.length);
    // Sent back, then submitted again (new submitted_at) more than 24 h after the first flag.
    const S2 = H(80);
    const sentBack = mon(withOffer(e2.tables, OFFER.appr, SENT_BACK), H(48.5));
    const resub = withOffer(sentBack.tables, OFFER.appr, { state: 'WAITING_APPROVAL', submitted_at: S2, updated_at: S2 });
    const m4 = mon(resub, H(80.5));
    expect.soft(approvalOf(m4.tables), 'AC-12.4 submitted again: mirrored again with the new time').toEqual({ offerStatus: 'WAITING_APPROVAL', currentApprovalStep: 'APPROVER', approvalStartedAt: S2, approvalAgeDays: 0 });
    const e4 = eng(m4.tables, [K.appr], H(80.5));
    expect.soft(flags(e4.tables).length, 'AC-12.4 right after the re-submit the age counts from the new time: no flag (the old time would give 3 days)').toBe(told.length);
    expect.soft(apprTiles(tl(C.recruiter, e4.tables, H(80.5))), 'AC-12.4 and no flag on the tile').toEqual([]);
    const m4b = mon(e4.tables, H(128.5));
    expect.soft(approvalOf(m4b.tables)['approvalAgeDays'], 'AC-12.4 two days after the new time: approvalAgeDays 2').toBe(2);
    const e4b = eng(m4b.tables, [K.appr], H(128.5));
    expect.soft(who(flags(e4b.tables).slice(told.length)), 'AC-12.4 and the approvers of A are told once more, once each').toEqual(APPROVERS_A);
    expect.soft(apprTiles(tl(C.recruiter, e4b.tables, H(128.5))), 'AC-12.4 the tile shows it').toEqual([K.appr]);
    // Withdrawn, and a new offer submitted for the same candidate before the next run: the old offer never clears the new wait, in either scan order.
    const withdrawnThenNew = withRows(withOffer(e2.tables, OFFER.appr, { state: 'WITHDRAWN', updated_at: H(48) }), [offerRowOf(NEW_OFFER, K.appr, { state: 'WAITING_APPROVAL', submittedAt: S2 })]);
    for (const [order, ids] of [['old offer read first', [OFFER.appr, NEW_OFFER]], ['new offer read first', [NEW_OFFER, OFFER.appr]]] as const) {
      const t = offersLast(withSaga(withdrawnThenNew, K.appr, {}), [...ids]);
      const relocked = { ...t, [TABLE.state]: (t[TABLE.state] ?? []).map((r) => (r['PK']?.['S'] === `TENANT#${A}#OFFER_LIVE#${K.appr}` ? liveLock(A, K.appr, NEW_OFFER) : r)) };
      const m = mon(relocked, H(80.5));
      expect.soft(approvalOf(m.tables), `AC-12.4 withdrawn, new offer waiting (${order}): the row names the new wait`).toEqual({ offerStatus: 'WAITING_APPROVAL', currentApprovalStep: 'APPROVER', approvalStartedAt: S2, approvalAgeDays: 0 });
      const mb = mon(m.tables, H(81.5));
      expect.soft(approvalOf(mb.tables), `AC-12.4 withdrawn, new offer waiting (${order}): an hour later, still the new wait`).toEqual(approvalOf(m.tables));
    }

    // AC-12.5 Two companies.
    const bothWaiting = withRows(base, waitingOffer({ cand: K.offerB, id: OFFER.b, company: B, drafter: SUB.recB }));
    const both = day2(bothWaiting, [K.appr, K.offerB]).e2;
    expect.soft(who(flags(both.tables, K.offerB)), 'AC-12.5 B\'s waiting offer flags only B\'s approver').toEqual([X.apB]);
    expect.soft(who(flags(both.tables, K.appr)), 'AC-12.5 and A\'s only A\'s').toEqual(APPROVERS_A);
    expect.soft(apprTiles(tl(C.recruiter, both.tables, DAY2)), 'AC-12.5 A\'s Recruiter: A\'s candidate only').toEqual([K.appr]);
    expect.soft(apprTiles(tl(C.recruiter, both.tables, DAY2, FORGED_B)), 'AC-12.5 A\'s Recruiter forging B: still A\'s only').toEqual([K.appr]);
    expect.soft(apprTiles(tl(C.recruiterB, both.tables, DAY2)), 'AC-12.5 B\'s Recruiter: B\'s candidate only').toEqual([K.offerB]);
    expect.soft(apprTiles(tl(C.recruiterB, both.tables, DAY2, FORGED_A)), 'AC-12.5 B\'s Recruiter forging A: still B\'s only').toEqual([K.offerB]);
    // An offer row stamped with company B that names A's candidate, waiting: no touch on A's row.
    const forgedWait = withRows(world(), waitingOffer({ id: 'offer-09rec095bxa0001', company: B, drafter: SUB.recB }));
    const fw = day2(forgedWait);
    expect.soft(rowOf(fw.m2.tables), 'AC-12.5 a B-stamped waiting offer naming A\'s candidate: the monitor writes nothing on A\'s row').toEqual(rowOf(world()));
    expect.soft(flags(fw.e2.tables), 'AC-12.5 and nobody is told').toEqual([]);
    // A B-stamped approved offer with A's wait time, next to A's own waiting offer: no clear on A's row; A's flag stays.
    const forgedClear = withRows(e2.tables, [offerRowOf('offer-09rec095bxa0002', K.appr, { company: B, state: 'APPROVED', submittedAt: S1, drafter: SUB.recB })]);
    const fc = mon(forgedClear, H(48.5));
    expect.soft(rowOf(fc.tables), 'AC-12.5 a B-stamped approved offer with A\'s wait time: the monitor writes nothing on A\'s row (no clear)').toEqual(rowOf(e2.tables));
    expect.soft(apprTiles(tl(C.recruiter, fc.tables, H(48.5))), 'AC-12.5 and A\'s flag stays on A\'s tile').toEqual([K.appr]);
    const fcLast = mon(offersLast(forgedClear, [OFFER.appr]), H(48.5));
    expect.soft(rowOf(fcLast.tables), 'AC-12.5 the same with A\'s own offer read last: nothing written on A\'s row').toEqual(rowOf(e2.tables));
    // Across every run of this test: B's approver never has an A candidate's row, A's approvers never a B candidate's; B's Recruiter never sees A's tile.
    const allNotifs = runs.flatMap(({ r }) => notifRows(r.tables));
    expect.soft(allNotifs.filter((n) => n['ruleId'] === APPR && n['PK'] === `USER#${X.apB}` && n['candidateId'] !== K.offerB).map((n) => n['candidateId']), 'AC-12.5 B\'s approver never gets an in-app row for an A candidate').toEqual([]);
    expect.soft(allNotifs.filter((n) => n['ruleId'] === APPR && n['candidateId'] === K.offerB && n['PK'] !== `USER#${X.apB}`).map((n) => n['PK']), 'AC-12.5 nobody but B\'s approver gets one for B\'s candidate').toEqual([]);
    expect.soft(runs.filter((x) => x.kind === 'tiles').flatMap(({ r }) => apprTiles(r)).filter((id) => id !== K.appr && id !== K.offerB), 'AC-12.5 no tile names anyone else').toEqual([]);

    // AC-12.6 A row written by REC-09 before this card (no approvalAgeDays).
    const H73 = H(-73);
    const oldShape = { offerStatus: 'WAITING_APPROVAL', currentApprovalStep: 'APPROVER', approvalStartedAt: H73 };
    const oldWait = withSaga(withRows(world(), waitingOffer({ sub: H73 })), K.appr, oldShape);
    const m6 = mon(oldWait, NOW);
    expect.soft(approvalOf(m6.tables), 'AC-12.6 an old row, offer waiting 3 days: the next run writes approvalAgeDays 3').toEqual({ ...oldShape, approvalAgeDays: 3 });
    expect.soft(who(flags(eng(m6.tables, [K.appr], NOW).tables)), 'AC-12.6 and the engine on the row flags A\'s approvers once').toEqual(APPROVERS_A);
    const oldApproved = withOffer(oldWait, OFFER.appr, { state: 'APPROVED', approval: { approver_id: X.ap2, approver_name: 'Pat', at: H(-2), mode: 'ONE_APPROVER' } });
    const e6 = eng(oldApproved, [K.appr], NOW);
    const m6b = mon(e6.tables, H(1));
    const a6 = approvalOf(m6b.tables);
    expect.soft([a6['offerStatus'], a6['currentApprovalStep'], a6['approvalStartedAt']], 'AC-12.6 an old row whose offer is already approved: the next run clears it').toEqual(['APPROVED', null, H73]);
    expect.soft(apprTiles(tl(C.recruiter, m6b.tables, H(25))), 'AC-12.6 and the tile shows no flag before the engine runs').toEqual([]);
    expect.soft(flags(eng(m6b.tables, [K.appr], H(25)).tables).length, 'AC-12.6 the engine a day later makes no new flag').toBe(flags(e6.tables).length);

    // AC-12.7 Nothing else, in every run above.
    const WRITES = ['PutItem', 'UpdateItem', 'DeleteItem', 'BatchWriteItem', 'TransactWriteItems'];
    for (const { kind, r, before } of runs) {
      const label = `AC-12.7 ${kind} run`;
      expect.soft(r.error, say(r)).toBeUndefined();
      expect.soft(r.calls.filter((c: any) => c.service === 'dynamodb' && WRITES.includes(c.op) && /"OFFER#/.test(JSON.stringify(c.input?.Key ?? c.input?.Item ?? c.input?.RequestItems ?? c.input?.TransactItems ?? {}))).length, `${label}: no write to any OFFER# row`).toBe(0);
      expect.soft(offerRows(r.tables) === offerRows(before), `${label}: the offer rows are as they were`).toBe(true);
      // The base world's interviews get their own interviewer reminders (REC-09 rule 6, AC-6); nothing else is queued, and nothing for an offer.
      const mail = queued(r).filter((q: any) => q?.type !== 'INTERVIEWER_REMINDER' || [K.appr, K.offerB].includes(q?.candidateId));
      expect.soft([mail.map((q: any) => q?.type), postmarkOf(r).length], `${label}: no email queued or sent (interviewer reminders of the base world aside)`).toEqual([[], 0]);
      expect.soft(r.calls.filter((c: any) => c.service === 'lambda' || /bedrock|anthropic/i.test(String(c.service))).length, `${label}: no Lambda invoked, no model call`).toBe(0);
      if (kind === 'monitor') {
        const ops = r.calls.filter((c: any) => c.service === 'dynamodb' && c.table === TABLE.state).map((c: any) => c.op).filter((v: string, i: number, a: string[]) => a.indexOf(v) === i).sort();
        expect.soft(ops.filter((op: string) => !['Query', 'Scan', 'UpdateItem'].includes(op)), `${label}: on the state table only Scan, Query and UpdateItem`).toEqual([]);
      }
    }
  });

  // ---------------------------------------------------------------- AC-14 (REC-UI-05.2, NH-331, child lock rec-09.8)
  // The two time rules' tiles carry why.facts: the values the server judged, worked out fresh in this request (spec
  // onboarding-cards/specs/REC-UI-05.2.md, R-1 and AC-14.1 to .9). Expected values come from support/rec-09.8/facts.ts, worked out from the
  // candidate row and the clock. Pinned by the test writer (cards/rec-09.8.md):
  //  - D-T-9.8.1 A world's limits are set by a new SLA_THRESHOLDS version (withNewVersion), so each test knows the version that holds them.
  //  - D-T-9.8.2 "The same AWS calls as before this card" (AC-14.9) is the list develop 8eec199 makes for AC-14.1's request, pinned here.

  /** The tiles of one rule for one candidate in `who`'s answer. */
  const timeTiles = (who: any, t: Tables, rule: string, cand: string, o: Record<string, any> = {}) =>
    (bodyOf(tiles(who, t, o)).tiles as any[]).filter((x) => x.ruleId === rule && x.entityId === cand);
  /** Company `c`'s time limits changed by a new active version; answers the world and the version. */
  const withLimits = (t: Tables, c: string, change: Record<string, number>) => withNewVersion(t, c, 'SLA_THRESHOLDS', (d: any) => ({ ...d, ...change }));
  const WHY_KEYS = ['rule_id', 'rule_version', 'signals_seen'];
  const BREACHED = [{ signal: 'SLA_STATUS', value: 'BREACHED' }];
  const AT_RISK = [{ signal: 'SLA_STATUS', value: 'AT_RISK' }];

  test('AC-14.1 Over time carries the facts: stage, days in stage, the SAST day it entered, the limit in hours, the due time and the version of the time limits', async ({}, testInfo) => {
    once(testInfo.project.name);
    const t = world();
    expect(activeVersion(t, A, 'SLA_THRESHOLDS'), 'the world: A\'s time limits are version 1').toBe(1);
    expect(sagaPlain(t, K.late)['settingVersions'], 'and K.late is not locked to any version').toBeUndefined();
    const r = evaluate(t, [K.late]);
    const tl = timeTiles(C.recruiter, r.tables, 'RULE-SLA-001', K.late);
    expect(tl.length, 'one Over time tile for K.late').toBe(1);
    const facts = factsOf(r.tables, K.late, { stage: 'APPLIED', limitHours: 24 });
    expect.soft(facts, 'worked out by the test: 30 hours in Applied under the 24 hour limit').toEqual({ stage: 'APPLIED', daysInStage: 1, enteredStageOn: '2026-11-22', limitHours: 24, dueAt: '2026-11-23T06:00:00.000Z', limitVersion: 1 });
    expect.soft(tl[0].why, 'why: rule, what it saw, the rules\' version and the facts, nothing else').toEqual({ rule_id: 'RULE-SLA-001', signals_seen: BREACHED, rule_version: 1, facts });
    expect.soft(Object.values(tl[0].why.facts ?? {}).filter((v) => v === null || v === '' || v === 'Unknown'), 'no empty fact').toEqual([]);
    // The day it entered is the South African day: 23:30 UTC on the 20th is the 21st in South Africa.
    const late = withSaga(t, K.late, { stageEnteredAt: '2026-11-20T23:30:00.000Z' });
    const lt = timeTiles(C.recruiter, evaluate(late, [K.late]).tables, 'RULE-SLA-001', K.late);
    expect.soft(lt.map((x) => x.why.facts), 'entered 23:30 UTC on 20 Nov: enteredStageOn is 21 Nov (SAST), 2 whole days, due 24 hours after').toEqual([
      { stage: 'APPLIED', daysInStage: 2, enteredStageOn: '2026-11-21', limitHours: 24, dueAt: '2026-11-21T23:30:00.000Z', limitVersion: 1 },
    ]);
    // An old stage name on the row is read through the stage list: facts.stage is the code.
    const old = evaluate(withSaga(t, K.late, { currentStage: 'APPLICATION_REVIEW' }), [K.late]);
    expect.soft(timeTiles(C.recruiter, old.tables, 'RULE-SLA-001', K.late).map((x) => x.why.facts?.stage), 'a row still saying APPLICATION_REVIEW: stage APPLIED').toEqual(['APPLIED']);
  });

  test('AC-14.2 Waiting too long carries the facts: at 80 % of a 96 hour Interview limit, stage INTERVIEW, 96 hours, 3 days, the right due time', async ({}, testInfo) => {
    once(testInfo.project.name);
    const v = withLimits(world(), A, { INTERVIEW: 96 });
    const t = withSaga(v.t, K.iv, { stageEnteredAt: hoursBefore(76.8) });
    const r = evaluate(t, [K.iv]);
    expect.soft(timeTiles(C.recruiter, r.tables, 'RULE-SLA-001', K.iv), 'not over time').toEqual([]);
    const tl = timeTiles(C.recruiter, r.tables, 'RULE-SLA-002', K.iv);
    expect(tl.length, 'one Waiting too long tile').toBe(1);
    const facts = factsOf(r.tables, K.iv, { stage: 'INTERVIEW', limitHours: 96, limitVersion: v.version });
    expect.soft(facts, 'worked out by the test').toEqual({ stage: 'INTERVIEW', daysInStage: 3, enteredStageOn: '2026-11-20', limitHours: 96, dueAt: '2026-11-24T07:12:00.000Z', limitVersion: 2 });
    expect.soft(tl[0].why, 'why with the facts').toEqual({ rule_id: 'RULE-SLA-002', signals_seen: AT_RISK, rule_version: 1, facts });
    // K.soon of the shared world (19 hours of 24 in Applied) gets them too.
    const soon = evaluate(world(), [K.soon]);
    expect.soft(timeTiles(C.recruiter, soon.tables, 'RULE-SLA-002', K.soon).map((x) => x.why.facts), 'K.soon: 0 days, due 24 hours after it entered').toEqual([factsOf(soon.tables, K.soon, { stage: 'APPLIED', limitHours: 24 })]);
  });

  test('AC-14.3 Hours that are not whole days: an Interview limit of 36 hours is sent as 36, not rounded', async ({}, testInfo) => {
    once(testInfo.project.name);
    const v = withLimits(world(), A, { INTERVIEW: 36 });
    const over = evaluate(withSaga(v.t, K.iv, { stageEnteredAt: hoursBefore(40) }), [K.iv]);
    const o = timeTiles(C.recruiter, over.tables, 'RULE-SLA-001', K.iv);
    expect.soft(o.map((x) => x.why.facts), '40 hours in: Over time, limitHours 36, due 36 hours after it entered').toEqual([factsOf(over.tables, K.iv, { stage: 'INTERVIEW', limitHours: 36, limitVersion: v.version })]);
    expect.soft(o.map((x) => x.why.facts?.dueAt), 'due 4 hours ago').toEqual([hoursBefore(4)]);
    const near = evaluate(withSaga(v.t, K.iv, { stageEnteredAt: hoursBefore(30) }), [K.iv]);
    expect.soft(timeTiles(C.recruiter, near.tables, 'RULE-SLA-002', K.iv).map((x) => [x.why.facts?.limitHours, x.why.facts?.dueAt]), '30 hours in: Waiting too long, 36 hours, due in 6 hours').toEqual([[36, hoursBefore(-6)]]);
    // A limit stored under an old stage name next to the new one: the largest number for the stage is the limit (as the flag judges).
    const both = withLimits(world(), A, { INTERVIEW: 36, PANEL_INTERVIEW: 30 });
    const b = evaluate(withSaga(both.t, K.iv, { stageEnteredAt: hoursBefore(40) }), [K.iv]);
    expect.soft(timeTiles(C.recruiter, b.tables, 'RULE-SLA-001', K.iv).map((x) => x.why.facts?.limitHours), 'INTERVIEW 36 and PANEL_INTERVIEW 30: 36').toEqual([36]);
  });

  test('AC-14.4 The version of the limit, not of the rules: active, locked, and a lock that cannot be read; settingsForRead answers used with no extra read', async ({}, testInfo) => {
    once(testInfo.project.name);
    // A's time limits: v1 says Interview 48, v2 and v3 say 96. A's rules: v2.
    let t = withSetting(world(), A, 'SLA_THRESHOLDS', (d: any) => ({ ...d, INTERVIEW: 48 }));
    t = withLimits(t, A, { INTERVIEW: 96 }).t;
    const v3 = withLimits(t, A, {});
    t = v3.t;
    const rules = withNewVersion(t, A, 'INTELLIGENCE_RULES', (d: any) => d);
    t = rules.t;
    expect([v3.version, rules.version], 'the world: time limits v3 and rules v2 are active').toEqual([3, 2]);
    // An unlocked candidate: the active versions.
    const un = timeTiles(C.recruiter, evaluate(t, [K.late]).tables, 'RULE-SLA-001', K.late);
    expect.soft(un.map((x) => [x.why.rule_version, x.why.facts?.limitVersion, x.why.facts?.limitHours]), 'unlocked: rule_version 2, limitVersion 3, 24 hours').toEqual([[2, 3, 24]]);
    // Locked to time limits v1 (Interview 48): 100 hours in, over both limits.
    const at = hoursBefore(100);
    const lockedT = withSaga(t, K.iv, { stageEnteredAt: at, settingVersions: { SLA_THRESHOLDS: 1 } });
    const locked = timeTiles(C.recruiter, evaluate(lockedT, [K.iv]).tables, 'RULE-SLA-001', K.iv);
    expect.soft(locked.map((x) => x.why), 'locked to v1: limitHours 48 and limitVersion 1; the rules\' version stays the active 2').toEqual([
      { rule_id: 'RULE-SLA-001', signals_seen: BREACHED, rule_version: 2, facts: factsOf(lockedT, K.iv, { stage: 'INTERVIEW', limitHours: 48, limitVersion: 1 }) },
    ]);
    // Locked to v9, which does not exist. Lock nh-250 (NH-250 rule 1, D-250.1): a lock that cannot be read stops the read with
    // SettingVersionMissing; it is never answered from the active data, so that candidate gets no tile (the tiles list skips it, D-250.9).
    const goneT = withSaga(t, K.iv, { stageEnteredAt: at, settingVersions: { SLA_THRESHOLDS: 9 } });
    const gone = timeTiles(C.recruiter, evaluate(goneT, [K.iv]).tables, 'RULE-SLA-001', K.iv);
    expect.soft(gone.map((x) => [x.why.facts?.limitHours, x.why.facts?.limitVersion]), 'NH-250: a lock that cannot be read gives no tile (not 96 hours from the active data)').toEqual([]);
    const g = readSettings(goneT, A, K.iv);
    expect.soft([g.run.results[1]?.ok, g.run.results[1]?.error?.name], 'NH-250: settingsForRead of a lock that cannot be read rejects SettingVersionMissing').toEqual([false, 'SettingVersionMissing']);
    expect.soft(g.readReads.filter((c: any) => c.op !== 'Query').map((c: any) => `${c.op} ${c.input?.Key?.SK?.S}`), 'NH-250: it tried the one GetItem of the locked version').toEqual(['GetItem CONFIG#SLA_THRESHOLDS#v9']);
    expect.soft(g.run.calls.filter((c: any) => c.service === 'dynamodb' && !['Query', 'GetItem'].includes(c.op)), 'NH-250: nothing written').toEqual([]);
    // settingsForRead: the added field `used` names the version whose data it gave, and it reads no more than before.
    for (const [label, world0, cand, want, extra] of [
      ['unlocked', t, K.late, 3, []],
      ['locked to v1', lockedT, K.iv, 1, ['GetItem CONFIG#SLA_THRESHOLDS#v1']],
    ] as [string, Tables, string, number, string[]][]) {
      const s = readSettings(world0, A, cand);
      expect.soft(s.run.importError, `${label}: the settings file loads`).toBeUndefined();
      expect.soft(s.read?.used?.SLA_THRESHOLDS, `${label}: used.SLA_THRESHOLDS`).toBe(want);
      expect.soft(s.read?.used?.INTELLIGENCE_RULES, `${label}: used.INTELLIGENCE_RULES is the active 2`).toBe(2);
      expect.soft(Object.keys(s.read?.used ?? {}).sort(), `${label}: used names every type it returns`).toEqual(Object.keys(s.read?.settings ?? {}).sort());
      expect.soft(Object.keys(s.read ?? {}).sort(), `${label}: settings and active as before, plus used`).toEqual(['active', 'settings', 'used']);
      expect.soft(s.read?.settings?.SLA_THRESHOLDS?.INTERVIEW, `${label}: the data it gave`).toBe(want === 1 ? 48 : 96);
      // The reads: the same active reads lockedVersions makes, plus one GetItem of the locked version when there is a lock.
      expect.soft(s.readReads.length, `${label}: config-table reads`).toBe(s.activeReads + extra.length);
      expect.soft(s.readReads.filter((c: any) => c.op !== 'Query').map((c: any) => `${c.op} ${c.input?.Key?.SK?.S}`), `${label}: the only read besides the active ones`).toEqual(extra);
      expect.soft(s.run.calls.filter((c: any) => c.service === 'dynamodb' && !['Query', 'GetItem'].includes(c.op)), `${label}: nothing written`).toEqual([]);
    }
  });

  test('AC-14.5 Fresh, not saved: the same snapshot read 48 hours later gives two more days and the same due time', async ({}, testInfo) => {
    once(testInfo.project.name);
    const r = evaluate(world(), [K.late]);
    const later = '2026-11-25T12:00:00.000Z';
    const now = timeTiles(C.recruiter, r.tables, 'RULE-SLA-001', K.late).map((x) => x.why.facts);
    const then = timeTiles(C.recruiter, r.tables, 'RULE-SLA-001', K.late, { now: later }).map((x) => x.why.facts);
    expect.soft(then, 'read at 25 Nov 12:00: worked out at that time').toEqual([factsOf(r.tables, K.late, { stage: 'APPLIED', limitHours: 24, now: later })]);
    expect.soft([now[0]?.daysInStage, then[0]?.daysInStage], 'daysInStage 1 then 3').toEqual([1, 3]);
    expect.soft(then[0]?.dueAt, 'the due time does not move').toBe(now[0]?.dueAt);
    // A snapshot whose own numbers say something else is not read for the facts.
    const lying = structuredClone(r.tables);
    for (const tbl of Object.values(lying)) for (const row of tbl) {
      const sig = (row as any)['signals']?.['M'];
      if (sig && (row as any)['entityId']?.['S'] === K.late) { sig['DAYS_IN_CURRENT_STAGE'] = { N: '77' }; sig['SLA_LIMIT_HOURS'] = { N: '5' }; }
    }
    expect.soft(timeTiles(C.recruiter, lying, 'RULE-SLA-001', K.late).map((x) => x.why.facts), 'a snapshot saying 77 days: the facts still come from the row and the clock').toEqual(now);
  });

  test('AC-14.6 No facts when they are not fresh: no time limits, no readable entry time, a rule firing on another status, a snapshot from another stage', async ({}, testInfo) => {
    once(testInfo.project.name);
    const r = evaluate(world(), [K.late]);
    const today = { rule_id: 'RULE-SLA-001', signals_seen: BREACHED, rule_version: 1 };
    const whyOf = (t: Tables, rule = 'RULE-SLA-001', cand = K.late) => timeTiles(C.recruiter, t, rule, cand).map((x) => x.why);
    const exactlyToday = (t: Tables, label: string) => {
      const w = whyOf(t);
      expect.soft(w, `${label}: the Over time tile with why as today`).toEqual([today]);
      expect.soft(w.map((x) => Object.keys(x).sort()), `${label}: no facts key at all`).toEqual([WHY_KEYS]);
    };
    // The snapshot says BREACHED; the company has no time limits now, so nothing fresh set the status.
    exactlyToday(withThresholds(r.tables, A, null), 'no SLA_THRESHOLDS');
    // The row has no readable stageEnteredAt.
    exactlyToday(withSaga(r.tables, K.late, { stageEnteredAt: 'not a time' }), 'stageEnteredAt unreadable');
    exactlyToday(withSaga(r.tables, K.late, { stageEnteredAt: undefined }), 'stageEnteredAt missing');
    // The stage has no limit (only other stages are set).
    exactlyToday(withNewVersion(r.tables, A, 'SLA_THRESHOLDS', (d: any) => { const { APPLIED: _x, ...rest } = d; return rest; }).t, 'no Applied limit');
    // A company's RULE-SLA-001 that does not test SLA_STATUS fires for an on-track candidate: no facts.
    const odd = withRules(world(), A, [noteRule('RULE-SLA-001', { conditions: ALWAYS }), noteRule('RULE-SLA-002', { conditions: ALWAYS })]);
    const oddRun = evaluate(odd.t, [K.fine, K.late]);
    const noFacts = (rule: string, cand: string, label: string) => {
      const w = whyOf(oddRun.tables, rule, cand);
      expect.soft(w.length, `${label}: the tile fires`).toBe(1);
      expect.soft(w.map((x) => Object.keys(x).sort()), `${label}: no facts`).toEqual([WHY_KEYS]);
    };
    noFacts('RULE-SLA-001', K.fine, 'RULE-SLA-001 firing for K.fine (on track)');
    noFacts('RULE-SLA-002', K.fine, 'RULE-SLA-002 firing for K.fine (on track)');
    noFacts('RULE-SLA-002', K.late, 'RULE-SLA-002 firing for K.late (over time)');
    // RULE-SLA-001 firing while the fresh status is AT_RISK: no facts.
    const soon = evaluate(odd.t, [K.soon]);
    expect.soft(whyOf(soon.tables, 'RULE-SLA-001', K.soon).map((x) => Object.keys(x).sort()), 'RULE-SLA-001 firing for K.soon (at risk): no facts').toEqual([WHY_KEYS]);
    // A snapshot saved in Applied, the row now in Interview (over the Interview limit too): no facts.
    const moved = withSaga(r.tables, K.late, { currentStage: 'INTERVIEW', stageEnteredAt: hoursBefore(120) });
    const m = timeTiles(C.recruiter, moved, 'RULE-SLA-001', K.late);
    expect.soft(m.map((x) => [x.title, Object.keys(x.why).sort()]), 'the Applied snapshot, the row in Interview: the tile, no facts').toEqual([['Over time in Applied', WHY_KEYS]]);
    // Once the snapshot is saved again in Interview, the facts come back (for Interview).
    const again = evaluate(moved, [K.late]);
    expect.soft(timeTiles(C.recruiter, again.tables, 'RULE-SLA-001', K.late).map((x) => x.why.facts), 'saved again in Interview: Interview\'s facts').toEqual([factsOf(again.tables, K.late, { stage: 'INTERVIEW', limitHours: 100 })]);
  });

  test('AC-14.7 Only the two time rules: every other rule\'s tile has no facts; the event rows and the flag rows carry no facts, limit or due time', async ({}, testInfo) => {
    once(testInfo.project.name);
    // A's rules with four more rules that fire for an Applied candidate, one of them testing SLA_STATUS itself.
    const fire: Record<string, unknown[]> = {
      'RULE-PANEL-001': [{ signal: 'SLA_STATUS', operator: 'equals', value: 'BREACHED' }],
      'RULE-DECISION-001': ALWAYS, 'RULE-MISSED-001': ALWAYS, 'RULE-APPROVAL-001': [{ signal: 'SLA_STATUS', operator: 'equals', value: 'AT_RISK' }],
    };
    const v = withNewVersion(world(), A, 'INTELLIGENCE_RULES', (d: any) => ({ ...d, rules: d.rules.map((x: any) => (fire[x.id] ? { ...x, conditions: fire[x.id] } : x)) }));
    const r = evaluate(v.t, [K.late, K.soon]);
    const tl = bodyOf(tiles(C.recruiter, r.tables)).tiles as any[];
    const ids = (cand: string) => tl.filter((x) => x.entityId === cand).map((x) => x.ruleId).sort();
    expect.soft(ids(K.late), 'K.late: Over time and the three other rules').toEqual(['RULE-DECISION-001', 'RULE-MISSED-001', 'RULE-PANEL-001', 'RULE-SLA-001']);
    expect.soft(ids(K.soon), 'K.soon: Waiting too long and the three other rules').toEqual(['RULE-APPROVAL-001', 'RULE-DECISION-001', 'RULE-MISSED-001', 'RULE-SLA-002']);
    const other = tl.filter((x) => !['RULE-SLA-001', 'RULE-SLA-002'].includes(x.ruleId));
    expect.soft(other.filter((x) => 'facts' in (x.why ?? {})).map((x) => x.ruleId), 'no other rule\'s tile has facts').toEqual([]);
    expect.soft(other.map((x) => Object.keys(x.why ?? {}).sort()).filter((k) => k.join() !== WHY_KEYS.join()), 'their why is as today').toEqual([]);
    expect.soft(tl.filter((x) => ['RULE-SLA-001', 'RULE-SLA-002'].includes(x.ruleId) && !x.why?.facts).map((x) => x.ruleId), 'both time tiles have facts').toEqual([]);
    // The rows written: the same keys as AC-4 and the flag rows' own keys; no fact anywhere in them.
    const events = firings(r.tables);
    expect.soft(events.length, 'an event row for each firing').toBe(8);
    expect.soft(events.map((x) => Object.keys(x).sort().join()).filter((k, i, a) => a.indexOf(k) === i), 'event rows: the keys of rule 5 only').toEqual([['GSI1PK', 'GSI1SK', 'PK', 'SK', 'at', 'candidate_id', 'expiresAt', 'recipients_count', 'rule_id', 'rule_version', 'severity', 'signals_seen', 'tenant_id'].join()]);
    const flags = notifRows(r.tables);
    expect.soft(flags.map((x) => Object.keys(x).sort().join()).filter((k, i, a) => a.indexOf(k) === i), 'flag rows: their own keys only').toEqual([['GSI1PK', 'GSI1SK', 'PK', 'SK', 'candidateId', 'createdAt', 'expiresAt', 'notifId', 'read', 'ruleId', 'settingsVersion', 'severity', 'tenant_id', 'title', 'type'].join()]);
    const text = JSON.stringify([events, flags, rowsOf(r.tables, TABLE.state).filter((x) => x['SK'] === 'SAGA')]);
    for (const k of FACT_KEYS) expect.soft(text, `no ${k} in the event, flag or candidate rows`).not.toContain(`"${k}"`);
    // The tiles request itself writes nothing.
    const call = tiles(C.recruiter, r.tables);
    expect.soft(call.calls.filter((c: any) => c.service === 'dynamodb' && !['Query', 'GetItem', 'Scan', 'BatchGetItem'].includes(c.op)).map((c: any) => `${c.op} ${c.table}`), 'the tiles request writes nothing').toEqual([]);
  });

  test('AC-14.8 Company walk: each company\'s facts carry its own limit and version; a forged company in headers and query changes nothing', async ({}, testInfo) => {
    once(testInfo.project.name);
    // A: Applied 24 at version 1. B: Applied 72 at version 2. B's candidate 80 hours in.
    const v = withLimits(world(), B, { APPLIED: 72 });
    const t = withSaga(v.t, K.lateB, { stageEnteredAt: hoursBefore(80) });
    const r = evaluate(evaluate(t, [K.late]).tables, [K.lateB]);
    const factsA = factsOf(r.tables, K.late, { stage: 'APPLIED', limitHours: 24, limitVersion: 1 });
    const factsB = factsOf(r.tables, K.lateB, { stage: 'APPLIED', limitHours: 72, limitVersion: v.version });
    expect([factsA.limitHours, factsA.limitVersion, factsB.limitHours, factsB.limitVersion], 'the world: A 24 hours v1, B 72 hours v2').toEqual([24, 1, 72, 2]);
    const of = (who: any, o: Record<string, any> = {}) => (bodyOf(tiles(who, r.tables, o)).tiles as any[]).filter((x) => x.ruleId === 'RULE-SLA-001').map((x) => [x.entityId, x.why?.facts]);
    expect.soft(of(C.recruiter), 'A\'s Recruiter: A\'s candidate with A\'s limit and version').toEqual([[K.late, factsA]]);
    expect.soft(of(C.recruiterB), 'B\'s Recruiter: B\'s candidate with B\'s limit and version').toEqual([[K.lateB, factsB]]);
    expect.soft(of(C.recruiterB, FORGED_A), 'B\'s Recruiter forging A in headers and query: B\'s tile and B\'s facts only').toEqual([[K.lateB, factsB]]);
    expect.soft(of(C.recruiter, FORGED_B), 'A\'s Recruiter forging B: A\'s tile and A\'s facts only').toEqual([[K.late, factsA]]);
    const seenByA = JSON.stringify(bodyOf(tiles(C.recruiter, r.tables, FORGED_B)));
    expect.soft(seenByA, 'nothing of B\'s candidate in A\'s answer').not.toContain(K.lateB);
    expect.soft(seenByA, 'and not B\'s limit').not.toContain('"limitHours":72');
  });

  test('AC-14.9 No new reads, writes or calls: the tiles request for AC-14.1 makes the same AWS calls as before this card, writes nothing, calls no model', async ({}, testInfo) => {
    once(testInfo.project.name);
    const r = evaluate(world(), [K.late]);
    const call = tiles(C.recruiter, r.tables);
    expect(statusOf(call), say(call)).toBe(200);
    // Child lock nh-570: the VOTE# half of the candidate's own-rows read is the other half of develop's one read, not counted again.
    const list = call.calls.filter((c: any) => c.service !== 'log' && !(c.op === 'Query' && c.input?.ExpressionAttributeValues?.[':sk']?.S === 'VOTE#' && String(c.input?.ExpressionAttributeValues?.[':pk']?.S).startsWith('CANDIDATE#'))).map((c: any) => `${c.service} ${c.op}${c.table ? ' ' + c.table : ''}`);
    const count = (xs: string[]) => Object.entries(xs.reduce<Record<string, number>>((m, x) => ({ ...m, [x]: (m[x] ?? 0) + 1 }), {})).sort(([a], [b]) => a.localeCompare(b));
    // Develop 8eec199, the same request (D-T-9.8.2).
    expect.soft(count(list), 'the same calls as before this card').toEqual(count([
      'dynamodb GetItem naleko-people-dev-tenants',
      'dynamodb Query talent-flow-state', 'dynamodb Query talent-flow-state',
      'dynamodb GetItem talent-flow-state', 'dynamodb GetItem talent-flow-state', 'dynamodb GetItem talent-flow-state',
      ...Array.from({ length: 13 }, () => 'dynamodb Query talent-flow-config'),
      'dynamodb Query talent-flow-intelligence-dismissals',
    ]));
    expect.soft(call.calls.filter((c: any) => c.service !== 'log' && c.service !== 'dynamodb').map((c: any) => `${c.service} ${c.op}`), 'no model, queue, Lambda or other service').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-13 (REC-09.6, NH-316, child lock rec-09.6)
  // The hourly job holds no right to add rows to the recruitment state table (spec onboarding-cards/specs/NH-316.md). Text checks of the
  // Terraform and of two source files; no AWS, no fakes, no screen. Pinned by the test writer (cards/rec-09.6.md):
  //  - D-T-9.6.1 "The job's policies" are every aws_iam_role_policy whose role is aws_iam_role.monitor_slas, read by policyLines() (today
  //              `monitor_slas` and `monitor_slas_rec09`); a policy of that role that cannot be read line by line fails the test.
  //  - D-T-9.6.2 "A right to add rows" is dynamodb:PutItem, dynamodb:BatchWriteItem or any wildcard that covers them (`*`, `dynamodb:*`,
  //              `dynamodb:Put*`, `dynamodb:Batch*`, `dynamodb:B*`, `dynamodb:P*`). The job keeps exactly one such line: PutItem on the notifications table.
  //  - D-T-9.6.3 The list of the base policy is pinned below as read on develop 3aca71c; the eight statement names of monitor_slas_rec09 are pinned.
  //  - D-T-9.6.4 "The branch changes no other .tf file" (spec AC-13.4) cannot be read from a test; the test pins what it can (no `moved` or
  //              `removed` block in the stack, the policy keeps its resource name, name and role), and the build review reads the diff.
  test('AC-13 The hourly job cannot add rows to the state table: no PutItem, BatchWriteItem or wildcard write on it, the other eight statements stay, the code and expireOffers only write what the grants allow', async ({}, testInfo) => {
    once(testInfo.project.name);
    const all = policyLines() as Record<string, { role: string; pairs?: string[]; squash?: string }>;
    const mine = Object.entries(all).filter(([k, p]) => k.startsWith('talent-flow-infra/') && p.role === 'monitor_slas');
    const STATE = '${local.tf_table_state}';
    const NOTIF = 'arn:aws:dynamodb:af-south-1:000000000000:table/${local.tf_table_notifications}';
    const strip = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1').replace(/^[ \t]*#[^\n]*/gm, '');

    // AC-13.1 Grant gone: no right to add rows on the state table, in any policy of the job's role.
    expect.soft(mine.map(([k]) => k).sort(), 'the job\'s role has its base policy and the REC-09 policy, and no other').toEqual(['talent-flow-infra/monitor_slas', 'talent-flow-infra/monitor_slas_rec09']);
    expect.soft(mine.filter(([, p]) => p.pairs === undefined || p.squash !== undefined).map(([k]) => k), 'every policy of the job is readable line by line').toEqual([]);
    const lines = mine.flatMap(([k, p]) => (p.pairs ?? []).map((l) => ({ k, l, effect: l.split(' ')[0]!, action: l.split(' ')[1]!, resource: l.split(' ')[2]! })));
    const writes = lines.filter((x) => /^(\*|dynamodb:(\*|P\*|Put\*|PutItem|B\*|Batch\*|BatchWriteItem))$/i.test(x.action));
    expect.soft(writes.filter((x) => x.resource.includes(STATE) || x.resource === '*' || x.resource.includes('talent_flow_state')).map((x) => `${x.k}: ${x.l}`), 'AC-13.1 no right to add rows (or batch write) on the state table or its indexes, by name or by wildcard').toEqual([]);
    expect.soft(writes.map((x) => x.l), 'AC-13.1 the only right to add rows the job keeps is PutItem on the notifications table').toEqual([`Allow dynamodb:PutItem ${NOTIF} null`]);
    expect.soft(lines.filter((x) => /^(\*|dynamodb:\*)$/i.test(x.action)).map((x) => x.l), 'AC-13.1 no wildcard DynamoDB action at all').toEqual([]);
    expect.soft(lines.filter((x) => x.resource.includes(STATE) && x.action.startsWith('dynamodb:')).map((x) => `${x.action} ${x.resource.slice(x.resource.indexOf('table/'))}`).sort(), 'AC-13.1 on the state table the job can do exactly Query, Scan and UpdateItem (as AC-12 pins at run time)').toEqual([
      'dynamodb:Query table/${local.tf_table_state}', 'dynamodb:Query table/${local.tf_table_state}/index/*',
      'dynamodb:Scan table/${local.tf_table_state}', 'dynamodb:Scan table/${local.tf_table_state}/index/*',
      'dynamodb:UpdateItem table/${local.tf_table_state}',
    ]);
    const grants = read('talent-flow-infra', 'talent-flow-rec09-grants.tf');
    const iam = read('talent-flow-infra', 'talent-flow-iam.tf');
    expect.soft(strip(grants) + strip(iam), 'AC-13.1 no statement named ReminderGuardWrite is left').not.toMatch(/ReminderGuardWrite/);

    // AC-13.2 The rest stays: the REC-09 policy holds exactly the pinned lines and eight named statements; the base policy is as on develop 3aca71c.
    const rec09 = all['talent-flow-infra/monitor_slas_rec09']?.pairs ?? [];
    const pinned = JSON.parse(read('pepla-web', 'e2e', 'acceptance', 'support', 'rec-09', 'policy-lines.json')) as Record<string, string[]>;
    expect.soft([...rec09].sort(), 'AC-13.2 monitor_slas_rec09 holds exactly the pinned monitor_slas lines').toEqual([...pinned['monitor_slas']!].sort());
    expect.soft(rec09.length, 'AC-13.2 twelve lines: the thirteen of before, less the one').toBe(12);
    expect.soft(rec09.filter((l) => l === `Allow dynamodb:PutItem ${NOTIF} null`), 'AC-13.2 the notifications PutItem stays (the reminder guard row and the flag rows use it)').toHaveLength(1);
    const start = grants.indexOf('resource "aws_iam_role_policy" "monitor_slas_rec09"');
    expect(start, 'the REC-09 policy of the job is in talent-flow-rec09-grants.tf').toBeGreaterThan(-1);
    const rest = grants.slice(start + 10);
    const block = grants.slice(start, rest.search(/\nresource "/) === -1 ? undefined : start + 10 + rest.search(/\nresource "/));
    expect.soft([...strip(block).matchAll(/\bSid\s*=\s*"([^"]+)"/g)].map((m) => m[1]).sort(), 'AC-13.2 eight statements, by name').toEqual(
      ['CompaniesListScan', 'FlagNotificationsWrite', 'RecipientsMembersQuery', 'RecipientsPool', 'RecipientsRolesRead', 'ReminderQueueKey', 'ReminderQueueSend', 'RolesKey'].sort());
    expect.soft(block, 'AC-13.2 the policy keeps its name').toMatch(/name\s*=\s*"rec09-reminders-and-flags-monitor-slas"/);
    expect.soft(block, 'AC-13.2 and its role').toMatch(/role\s*=\s*aws_iam_role\.monitor_slas\.id/);
    expect.soft([...(all['talent-flow-infra/monitor_slas']?.pairs ?? [])].sort(), 'AC-13.2 the base policy of the job is as on develop 3aca71c').toEqual([
      'Allow dynamodb:GetItem arn:aws:dynamodb:af-south-1:000000000000:table/${local.tf_table_config} null',
      'Allow dynamodb:GetItem arn:aws:dynamodb:af-south-1:000000000000:table/${local.tf_table_config}/index/* null',
      'Allow dynamodb:GetItem arn:aws:dynamodb:af-south-1:000000000000:table/${local.tf_tenants_table} null',
      'Allow dynamodb:Query arn:aws:dynamodb:af-south-1:000000000000:table/${local.tf_table_config} null',
      'Allow dynamodb:Query arn:aws:dynamodb:af-south-1:000000000000:table/${local.tf_table_config}/index/* null',
      'Allow dynamodb:Query arn:aws:dynamodb:af-south-1:000000000000:table/${local.tf_table_state} null',
      'Allow dynamodb:Query arn:aws:dynamodb:af-south-1:000000000000:table/${local.tf_table_state}/index/* null',
      'Allow dynamodb:Scan arn:aws:dynamodb:af-south-1:000000000000:table/${local.tf_table_state} null',
      'Allow dynamodb:Scan arn:aws:dynamodb:af-south-1:000000000000:table/${local.tf_table_state}/index/* null',
      'Allow dynamodb:UpdateItem arn:aws:dynamodb:af-south-1:000000000000:table/${local.tf_table_state} null',
      'Allow events:PutEvents aws_cloudwatch_event_bus.talent_flow.arn null',
      'Allow local.tf_kms_actions aws_kms_key.talent_flow_state.arn null',
      'Allow logs:CreateLogGroup arn:aws:logs:af-south-1:000000000000:log-group:/aws/lambda/${local.tf_lambda_monitor_slas}:* null',
      'Allow logs:CreateLogStream arn:aws:logs:af-south-1:000000000000:log-group:/aws/lambda/${local.tf_lambda_monitor_slas}:* null',
      'Allow logs:PutLogEvents arn:aws:logs:af-south-1:000000000000:log-group:/aws/lambda/${local.tf_lambda_monitor_slas}:* null',
      'Allow xray:PutTelemetryRecords * null',
      'Allow xray:PutTraceSegments * null',
    ]);

    // AC-13.3 The code still fits the grants (and a later card cannot add a Put the grants no longer cover).
    const job = strip(read('lambda', 'monitorTalentFlowSLAs', 'index.js'));
    const sends = [...job.matchAll(/new\s+(\w*(?:PutItem|BatchWriteItem|TransactWriteItems|PutCommand|BatchWriteCommand|TransactWriteCommand)\w*)\s*\(/g)];
    expect.soft(sends.map((m) => m[1]), 'AC-13.3 the job sends one write that adds a row, a PutItemCommand, and no batch or transaction write').toEqual(['PutItemCommand']);
    const putAt = job.indexOf('new PutItemCommand');
    const putText = putAt === -1 ? '' : job.slice(putAt, putAt + 400);
    expect.soft(putText, 'AC-13.3 that PutItemCommand names the notifications table').toMatch(/TableName:\s*process\.env\.NOTIFICATIONS_TABLE_NAME/);
    expect.soft(putText, 'AC-13.3 and not the state table').not.toMatch(/STATE_TABLE|STATE_TABLE_NAME/);
    expect.soft(job, 'AC-13.3 no PutRequest (batch write) in the job').not.toMatch(/PutRequest/);
    const offers = strip(read('lambda', 'shared', 'recruitment-actions', 'offers.mjs'));
    const eo = offers.indexOf('export async function expireOffers');
    expect(eo, 'expireOffers is in offers.mjs').toBeGreaterThan(-1);
    const after = offers.slice(eo + 10);
    const next = after.search(/\n(export )?(async )?function /);
    const expire = offers.slice(eo, next === -1 ? undefined : eo + 10 + next);
    expect.soft(expire, 'AC-13.3 expireOffers writes with one transaction').toMatch(/new TransactWriteItemsCommand\(/);
    expect.soft((expire.match(/\bUpdate\s*:/g) ?? []).length, 'AC-13.3 of two Update items').toBe(2);
    expect.soft(expire, 'AC-13.3 and no Put, Delete, batch write or single PutItem').not.toMatch(/\bPut\s*:|\bDelete\s*:|PutItemCommand|BatchWriteItemCommand|PutRequest|\.put\(/);

    // AC-13.4 Nothing else (what a test can read; the diff is read by the review, D-T-9.6.4).
    const files = readdirSync(join(REPO, 'talent-flow-infra')).filter((f) => f.endsWith('.tf'));
    const movedIn = files.flatMap((f) => [...strip(read('talent-flow-infra', f)).matchAll(/^\s*(moved|removed)\s*\{[^}]*\}/gm)].map((m) => ({ f, text: m[0] })));
    expect.soft([...new Set(movedIn.map((m) => m.f))], 'AC-13.4 no new moved or removed block: only github-ci-removed.tf has them, as on develop 3aca71c').toEqual(['github-ci-removed.tf']);
    expect.soft(movedIn.length, 'AC-13.4 and it still has its six').toBe(6);
    expect.soft(movedIn.filter((m) => /monitor_slas/.test(m.text)).map((m) => m.text), 'AC-13.4 none of them names the job\'s role or its policies').toEqual([]);
    expect.soft((grants.match(/resource "aws_iam_role_policy" "monitor_slas_rec09"/g) ?? []).length, 'AC-13.4 the REC-09 policy of the job is still one resource of that name').toBe(1);
    const attached = files.flatMap((f) => strip(read('talent-flow-infra', f)).split(/\n(?=resource ")/)
      .filter((c) => (/^resource "aws_iam_role_policy_attachment"/.test(c) && /aws_iam_role\.monitor_slas\b/.test(c)) || (/^resource "aws_iam_role" "monitor_slas"/.test(c) && /inline_policy/.test(c))).map(() => f));
    expect.soft(attached, 'AC-13.4 the job\'s role gets its rights only from its two inline policies (no attached policy, no inline_policy block)').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-10

  test('AC-10 pepla-dev: the seed puts the overdue candidate, the missed interview, the Strong no and the offer back each run (text check), and Terraform grants only what the card needs', async ({}, testInfo) => {
    once(testInfo.project.name);
    const ids = JSON.parse(read('pepla-web', 'e2e', 'acceptance', 'support', 'rec-09', 'dev-ids.json')) as Record<string, string>;
    expect.soft(Object.keys(ids).sort(), 'dev-ids.json names the seeded candidates').toEqual(['draftOffer', 'missed', 'overdue', 'strongNo'].sort().concat([]).sort());
    expect.soft(Object.values(ids).every((v) => /^CAND-REC09DEV[0-9A-Z]{14,}$/.test(v)), 'each is a made-up candidate id').toBe(true);
    const src = read('scripts', 'ci', 'seed-dev.py');
    const start = src.indexOf('def seed_rec09(');
    expect(start, 'seed-dev.py has seed_rec09').toBeGreaterThan(-1);
    const end = src.indexOf('\ndef ', start + 10);
    const fn = src.slice(start, end === -1 ? undefined : end);
    expect.soft(src.slice(src.indexOf('def main(')), 'main() calls seed_rec09').toMatch(/seed_rec09\(\s*ddb\s*,/);
    expect.soft(fn, 'it reads support/rec-09/dev-ids.json').toMatch(/rec-09[\s\S]*dev-ids\.json/);
    expect.soft(fn, 'the overdue candidate entered Applied long ago').toMatch(/stageEnteredAt/);
    expect.soft(fn, 'it writes an interview 26 hours past with no vote').toMatch(/INTERVIEW#/);
    expect.soft(fn, 'it sets a Strong no on one candidate').toMatch(/strong_no_count/);
    expect.soft(fn, 'it writes an offer close to expiry').toMatch(/expiry_date/);
    expect.soft(fn, 'the overdue candidate is written as BREACHED, with the time it breached, so the engine fires on the write').toMatch(/slaStatus["']\]?\s*=\s*\{"S": "BREACHED"\}[\s\S]*slaBreachedAt/);
    expect.soft(fn, 'it removes the HR login\'s earlier flag rows for these candidates, by a query on that person\'s key, so a green is today\'s firing').toMatch(/talent-flow-notifications[\s\S]*USER#\{hr_sub\}[\s\S]*NOTIF#[\s\S]*delete_item/);
    expect.soft(src.slice(src.indexOf('def main(')), 'main() passes the HR login\'s sub').toMatch(/seed_rec09\(\s*ddb\s*,[^\n]*"hr"/);
    expect.soft(fn, 'it clears what the last run made (flags, drafts, guard rows) so the check can run again').toMatch(/delete_item/);
    expect.soft(fn.includes('scan(') || fn.includes('Scan'), 'it scans nothing (the ids are known)').toBe(false);
    // Terraform: own role, no wildcard action, only the X-Ray statement may name every resource, four JWT routes.
    const drafts = read('talent-flow-infra', 'talent-flow-manage-drafts.tf');
    const grants = read('talent-flow-infra', 'talent-flow-rec09-grants.tf');
    for (const [name, text] of [['talent-flow-manage-drafts.tf', drafts], ['talent-flow-rec09-grants.tf', grants]] as const) {
      const actions = [...text.matchAll(/Action\s*=\s*(\[[^\]]*\]|"[^"]*")/g)].map((m) => m[1]!);
      expect.soft(actions.length, `${name} lists actions`).toBeGreaterThan(0);
      expect.soft(actions.filter((a) => /\*/.test(a)), `${name}: no wildcard action`).toEqual([]);
      const stars = text.split(/\bSid\s*=\s*/).slice(1).filter((st) => /^[^]*?Resource\s*=\s*"\*"/.test(st.split(/\bSid\s*=\s*/)[0]!.split('\n}')[0]!.slice(0, 600).split(/\n\s*\},?\s*\n/)[0]!)).map((st) => /^"([^"]+)"/.exec(st)?.[1]);
      expect.soft(stars.filter((s) => s !== 'XRay'), `${name}: only the X-Ray statement names every resource`).toEqual([]);
    }
    // Rule 11, exactly: the four policies REC-09 adds are written out in full (the IAM reader must be able to read every line: no locals, no
    // concat) and hold these lines and no others (support/rec-09/policy-lines.json, in the reader's "Allow <action> <resource> <condition>" form).
    const pinned = JSON.parse(read('pepla-web', 'e2e', 'acceptance', 'support', 'rec-09', 'policy-lines.json')) as Record<string, string[]>;
    const all = policyLines() as Record<string, { role: string; pairs?: string[]; squash?: string }>;
    for (const [key, role, owner] of [['manage_drafts', 'manage_drafts', 'manage_drafts'], ['evaluate_intelligence_rules_rec09', 'evaluate_intelligence_rules', 'evaluate_intelligence_rules'],
      ['monitor_slas_rec09', 'monitor_slas', 'monitor_slas'], ['get_intelligence_tiles_rec09', 'get_intelligence_tiles', 'get_intelligence_tiles']] as const) {
      const got = all[`talent-flow-infra/${key}`];
      expect.soft(got, `talent-flow-infra/${key} is a policy of talent-flow-infra`).toBeDefined();
      expect.soft(got?.role, `${key}: on the ${role} role`).toBe(role);
      expect.soft(got?.squash, `${key}: written out in full, readable line by line (no locals, no concat)`).toBeUndefined();
      expect.soft([...(got?.pairs ?? [])].sort(), `${key}: exactly the pinned lines, no other action, table, key or queue`).toEqual([...pinned[owner]!].sort());
    }
    expect.soft(drafts, 'the drafts Lambda has its own role').toMatch(/resource "aws_iam_role" "manage_drafts"/);
    for (const route of ['GET /v1/drafts', 'PATCH /v1/drafts/{id}', 'POST /v1/drafts/{id}/send', 'POST /v1/drafts/{id}/dismiss']) {
      const block = new RegExp(`route_key\\s*=\\s*"${route.replace(/[{}/]/g, '\\$&')}"[\\s\\S]*?\\n\\}`).exec(drafts)?.[0] ?? '';
      expect.soft(block, `${route} is a route`).not.toBe('');
      expect.soft(block, `${route} is behind the JWT authorizer`).toMatch(/authorization_type\s*=\s*"JWT"/);
    }
    expect.soft(drafts, 'the drafts Lambda writes no drafts without the state table only').not.toMatch(/dynamodb:DeleteItem/);
    const openapi = read('api', 'openapi.yaml');
    for (const path of ['/v1/drafts:', '/v1/drafts/{id}:', '/v1/drafts/{id}/send:', '/v1/drafts/{id}/dismiss:']) expect.soft(openapi, `openapi describes ${path}`).toContain(`  ${path}`);
    expect.soft(grants, 'the monitor may queue reminders and write guard rows').toMatch(/sqs:SendMessage/);
    expect.soft(grants, 'the engine and tiles name people through the pool, one pool').toMatch(/cognito-idp:ListUsersInGroup/);
  });

  test('AC-10 The test logins on pepla-dev: the founding Recruiter has the Over time flag for the seeded overdue candidate with the approved title and a why showing the rule and version; B\'s login has none of A\'s @pepla-dev', async ({ page }, testInfo) => {
    test.skip(!ON_DEV, 'pepla-dev only: the no-backend run covers this in AC-1 to AC-9.');
    test.skip(testInfo.project.name !== 'desktop-1280', 'pepla-dev: once, at one width.');
    test.setTimeout(6 * 60_000);
    const envOf = (k: string) => process.env[k] ?? '';
    const login = (p: string) => ({ email: envOf(`${p}_EMAIL`), password: envOf(`${p}_PASSWORD`) });
    const logins = { hr: login('E2E_HR'), companyB: login('E2E_HR_B') };
    for (const [who2, l] of Object.entries(logins)) expect(l.email && l.password, `the ${who2} test login is set`).toBeTruthy();
    const { devEnv } = await import('./support/ten-02/dev');
    const { region, clientId } = devEnv();
    const appEnv = readFileSync(join(REPO, 'pepla-web', 'src', 'environments', 'environment.ts'), 'utf8');
    const tfApi = (/talentFlowApiUrl\s*:\s*['"`]([^'"`]+)['"`]/.exec(appEnv)?.[1] ?? '').replace(/\/+$/, '').replace(/\/v1$/, '');
    expect(tfApi, 'pepla-web\'s talentFlowApiUrl points at pepla-dev\'s TalentFlow API').toMatch(/^https:\/\/[^/]+\.execute-api\./);
    const signIn = async (l: { email: string; password: string }) => {
      const r = await page.request.post(`https://cognito-idp.${region}.amazonaws.com/`, {
        headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'AWSCognitoIdentityProviderService.InitiateAuth' },
        data: JSON.stringify({ AuthFlow: 'USER_PASSWORD_AUTH', ClientId: clientId, AuthParameters: { USERNAME: l.email, PASSWORD: l.password } }),
      });
      expect(r.status(), 'signs in at Cognito').toBe(200);
      return ((await r.json()) as any).AuthenticationResult.IdToken as string;
    };
    const get = async (token: string, path: string) => page.request.fetch(`${tfApi}${path}`, { method: 'GET', headers: { Authorization: `Bearer ${token}` } });
    const ids = JSON.parse(read('pepla-web', 'e2e', 'acceptance', 'support', 'rec-09', 'dev-ids.json')) as Record<string, string>;
    const [hr, companyB] = await Promise.all([signIn(logins.hr), signIn(logins.companyB)]);
    // rec-09.11: the flag is found on the Recruiter's tiles (worked out when read), because GET /v1/notifications returns only the newest
    // 100 rows with no next page, so a busy dev list can hide the seeded row. The list stays as a second look (below).
    const overTime = (x: any, key: 'entityId' | 'candidateId') => x[key] === ids['overdue'] && x.ruleId === 'RULE-SLA-001';
    const listRows = async (q: string) => {
      const n = await get(hr, `/v1/notifications?${q}`);
      expect(n.status(), `GET /v1/notifications?${q}`).toBe(200);
      const all = ((await n.json()) as any).notifications as any[];
      const newest = all.map((x) => Date.parse(x.createdAt)).filter(Number.isFinite).reduce((a, b) => Math.max(a, b), 0);
      return { count: all.length, mine: all.filter((x) => overTime(x, 'candidateId')), newest };
    };
    // The seed writes the candidate; the stream job flags it within a minute or two. Once the tile is there, the list gets six more looks.
    let tile: any;
    let listed = { count: 0, mine: [] as any[], newest: 0 };
    let unread = { count: 0, mine: [] as any[], newest: 0 };
    let looksAfterTile = 0;
    for (let i = 0; i < 24 && !(tile && (listed.mine.length > 0 || unread.mine.length > 0)) && looksAfterTile <= 6; i++) {
      const tl = await get(hr, '/v1/intelligence/tiles?limit=1000');
      expect(tl.status(), 'GET /v1/intelligence/tiles').toBe(200);
      tile ??= ((await tl.json()) as any).tiles.find((x: any) => overTime(x, 'entityId'));
      [listed, unread] = [await listRows('limit=100'), await listRows('unreadOnly=true&limit=100')];
      if (tile) looksAfterTile++;
      if (!(tile && (listed.mine.length > 0 || unread.mine.length > 0)) && looksAfterTile <= 6) await page.waitForTimeout(10_000);
    }
    expect(tile, 'the Recruiter has the Over time flag for the seeded overdue candidate').toBeTruthy();
    expect.soft(tile?.title, 'with the approved title').toBe('Over time in Applied');
    expect.soft(tile?.why?.rule_id, 'the tile\'s why names the rule').toBe('RULE-SLA-001');
    expect.soft(typeof tile?.why?.rule_version, 'and the settings version').toBe('number');
    // Second look: the flag row in the list. When it is there it must be right. When the newest 100 rows do not hold it, that is noted, not failed,
    // as long as flags still reach the Recruiter: a row newer than 3 hours in either list (a row 100 deep under newer ones still leaves the newest recent).
    const row = listed.mine[0] ?? unread.mine[0];
    if (row) {
      expect.soft(row.title, 'the list row has the approved title').toBe('Over time in Applied');
      expect.soft(typeof row.settingsVersion, 'and the settings version').toBe('number');
    } else {
      const note = `no list row for the seeded overdue candidate in the newest ${listed.count} rows (unread: ${unread.count}); the tile above is the proof`;
      testInfo.annotations.push({ type: 'rec-09.11', description: note });
      console.log(`rec-09.11: ${note}`);
      expect(Math.max(listed.newest, unread.newest), 'flags still reach the Recruiter: a list holds a row from the last 3 hours').toBeGreaterThan(Date.now() - 3 * 3600_000);
    }
    const bn = await get(companyB, '/v1/notifications?limit=100');
    expect(bn.status(), 'B: GET /v1/notifications').toBe(200);
    expect.soft(((await bn.json()) as any).notifications.filter((x: any) => Object.values(ids).includes(x.candidateId)), 'B\'s login has none of A\'s flags').toEqual([]);
    const bt = await get(companyB, '/v1/intelligence/tiles');
    expect.soft(((await bt.json()) as any).tiles.filter((x: any) => Object.values(ids).includes(x.entityId)), 'and none of A\'s tiles').toEqual([]);
    const drafts2 = await get(hr, '/v1/drafts');
    expect.soft(drafts2.status(), 'the Recruiter reads the drafts').toBe(200);
    const bd = await get(companyB, '/v1/drafts');
    expect.soft(((await bd.json()) as any).drafts.filter((x: any) => Object.values(ids).includes(x.candidateId)), 'B\'s login sees none of A\'s drafts').toEqual([]);
  });
});
