import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { conditionsHold, runModule } from './support/rec-03/lambda-harness';
import { recruitmentCode } from './support/rec-03/move';
import { ask, bodyOf, describe as describeRun, statusOf } from './support/rec-04/world';
import { C } from './support/rec-04/callers';
import {
  A as A15, B as B15, FIX, K as K15, THRESHOLDS_OLD, list, monitorVerdicts, runMonitor, withCandidate, withThresholds, world as world15,
} from './support/rec-15/world';
import {
  A, B, K, P, REC_U, SUB, TABLE, X, evaluate, notifRows, plain, rowsOf, seedRow, tiles, voteRow, withNewVersion, withRows, world as world09,
  bodyOf as bodyOf09, describe as describe09, type Tables,
} from './support/rec-09/world';
import {
  CONFIG, DEV_STS, FOLD_SCRIPT, LAMBDA, NOT_STAGES, OLD_NAMES, OLD_ONBOARD_RULE, OLD_ONLY, OLD_ONLY_FOLDED, OLD_PANEL_RULE, OLD_SEED_RULES, OLD_STAGE_RULE,
  OTHER_STS, PROD_ACCOUNT, PROD_STS, REPO, RULES_FILE, SETTINGS_FILE, SIX, STAGES_FILE, UNAPPROVED_TITLES, activeOf, askedAccount, auditsOf, codeOf, codesIn,
  configRow, devIds, oldNamesIn, panelRuleForHr, printed, rowsText, runFold, say, versionsOf, withLimits, withSnapshot,
} from './support/rec-03.3/world';

/**
 * REC-03.3 · Stored time limits and alert rules use the six stages (Jira NH-257, follow-up of REC-03 NH-237). Amber.
 * One test per acceptance criterion, written from the card before any code. Spec: /mnt/project-files/onboarding-cards/specs/REC-03.3.md
 * (spec check: REC-03.3-spec-check.md, round 2 passed). Notes: cards/rec-03.3.md. Review page:
 * /mnt/project-files/onboarding-cards/specs/REC-03.3-tests-for-review.md (the bar: "What these tests must catch").
 *
 * AC-1 runs the real foldStageLimits (lambda/shared/recruitment-settings.mjs) in a fresh Node process. AC-2 and AC-3 run the real fold script
 * (scripts/recruitment/fold-stage-limits.mjs) against REC-03's fake AWS (used as it is) with a stand-in `aws` command (support/rec-03.3). AC-3
 * and AC-4 run the real hourly SLA job, candidate list and settings Lambda over REC-15's world (companies A and B, REC-04's callers). AC-5
 * runs the real judge() and the real rule engine and tiles over REC-09's world. AC-6 reads files as text. AC-7 runs on pepla-dev only
 * (@pepla-dev), with a no-backend check of its wiring. Nothing calls AWS or any AI. Nothing here but AC-7 has a screen, so the rest runs once,
 * at 1280.
 *
 * Pinned by the test writer where the spec leaves a choice (each is in cards/rec-03.3.md):
 *  - D-T-3.3.1 foldStageLimits(data, mode) takes the mode as its second argument, 'same-as-read' or 'save', and gives a new object.
 *  - D-T-3.3.2 In the fold, a stage value that is not a number counts for nothing (as the hourly job reads it, monitorTalentFlowSLAs:50);
 *              its old key is still removed.
 *  - D-T-3.3.3 The script's write is one TransactWriteItems (rule 4 "one transaction"): the new version, the old version turned off and the
 *              audit row. The guard on the new version is judged by what it does (a second writer of N+1 is refused), not by its words.
 *  - D-T-3.3.4 "No account answer" is any answer that is not a 12-digit account: the aws command failing, an empty line, or "None" (spec
 *              check R2-3). The tests give the same answer to the aws command line and to the SDK, so either way of asking works.
 *  - D-T-3.3.5 A CANDIDATE_STAGE signal the stage file does not know (an old snapshot holding HM_REVIEW or ACCEPTED) matches no stage
 *              condition, as a missing signal does today (spec check R2-8).
 *  - D-T-3.3.6 The save validates first, then folds (spec check R2-4): what today's validator refuses is still refused (400, no write);
 *              both save routes fold (PUT, including its first-version path, and POST).
 *  - D-T-3.3.7 AC-7's dev data is all in the walk company C (support/rec-03.3/dev-ids.json): no other dev check reads C's time limits, and
 *              A's limits, tiles and Interview candidates are read by other dev checks (spec check R2-5). C's Admin login is tf-b
 *              (E2E_TF_B), its Recruiter login hr-c (E2E_HR_C).
 */

const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS or reads files.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};
const FORBIDDEN = { error: 'Forbidden' };
const INVALID = { error: 'Bad request', code: 'INVALID_SETTING' };
const read = (...p: string[]) => readFileSync(join(REPO, ...p), 'utf8');
const sorted = (a: string[]) => [...a].sort();

/** Runs foldStageLimits on each case in one fresh process. */
function fold(cases: [unknown, string][]) {
  const r = runModule(cases.map(([data, mode]) => ({ fn: 'foldStageLimits', args: [data, mode] })), { module: SETTINGS_FILE });
  return { exports: r.exports ?? [], importError: r.importError, results: r.results.map((x) => (x.ok ? x.value : { threw: x.error?.message ?? 'not a function' })) };
}
/** Runs judge(rule, signals) for each case in one fresh process; true when the rule matches. */
function judged(cases: [unknown, Record<string, unknown>][]): (boolean | string)[] {
  const r = runModule(cases.map(([rule, signals]) => ({ fn: 'judge', args: [rule, signals, {}] })), { module: RULES_FILE });
  return r.results.map((x) => (x.ok ? x.value?.matched === true : `threw ${x.error?.message}`));
}

// ---------------------------------------------------------------- AC-2 fixture

const D = 'ten_dddddddddddddddddddddddddd';
const E = 'ten_eeeeeeeeeeeeeeeeeeeeeeeeee';
/** Codes plus only old names of a closed stage (lock check round 1, F-2): still an old name stored. */
const F = 'ten_ffffffffffffffffffffffffff';
const F_V2 = { APPLIED: 1213, INTERVIEW: 1303, CONTRACT_SIGNING: 1289, PRE_BOARDING: 1229, feedbackDueHours: 48 };
const F_V3 = { APPLIED: 1213, INTERVIEW: 1303, feedbackDueHours: 48 };
/** Hours no count or version number in the script's output could be: if one shows, the output holds hours. */
const HOURS = [1213, 1229, 1301, 1303, 1307, 1319, 1279, 1289, 1291, 1327, 1361];
const A_V2 = { APPLICATION_REVIEW: 1213, PHONE_SCREENING: 1229, TECHNICAL_INTERVIEW: 1307, PANEL_INTERVIEW: 1319, INTERVIEW: 1303, OFFER_DELIVERY: 1279, CONTRACT_SIGNING: 1289, HIRED: 1291, ...NOT_STAGES };
const A_V3 = { APPLIED: 1213, SCREENING: 1229, INTERVIEW: 1319, OFFER: 1279, HIRED: 1291, ...NOT_STAGES };
const B_V1 = { PANEL_INTERVIEW: 1327, APPLICATION_REVIEW: 1361, feedbackDueHours: 48 };
function scriptWorld(): Tables {
  return {
    [CONFIG]: [
      configRow(A, 'SLA_THRESHOLDS', 1, { APPLICATION_REVIEW: 1213, INTERVIEWING: 1301 }, false),
      configRow(A, 'SLA_THRESHOLDS', 2, A_V2, true),
      configRow(A, 'INTELLIGENCE_RULES', 1, { rules: [] }, true),
      plain2row({ PK: `TENANT#${A}`, SK: 'AUDIT#SLA_THRESHOLDS#2026-11-12T08:00:00.000Z#v2', tenant_id: A, type: 'SLA_THRESHOLDS', from_version: 1, to_version: 2, by: 'sub-admin-a', at: '2026-11-12T08:00:00.000Z' }),
      configRow(B, 'SLA_THRESHOLDS', 1, B_V1, true),
      configRow(D, 'SLA_THRESHOLDS', 4, { APPLIED: 10, INTERVIEW: 20, HIRED: 5, feedbackDueHours: 48 }, true),
      configRow(F, 'SLA_THRESHOLDS', 2, F_V2, true),
    ],
  };
}
/** A plain row in DynamoDB attribute form (numbers as N, the rest as S). */
function plain2row(v: Record<string, unknown>): any { return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, typeof x === 'number' ? { N: String(x) } : { S: String(x) }])); }
const dev = (tenant: string, ...more: string[]) => ['--env', 'dev', '--tenant', tenant, ...more];
/** Output holds no hours and no stage name (old or new). */
function quiet(what: string, r: ReturnType<typeof runFold>) {
  const out = printed(r);
  expect.soft(HOURS.filter((h) => out.includes(String(h))), `${what}: the output holds no hours`).toEqual([]);
  expect.soft([...oldNamesIn(out), ...codesIn(out)], `${what}: the output names no stage`).toEqual([]);
}

test.describe('REC-03.3 · Stored time limits and alert rules use the six stages', () => {
  // ---------------------------------------------------------------- AC-1

  test('AC-1 Fold rule: foldStageLimits turns old names into the six codes, longest wins when read and the typed code wins when saved, drops closed old names, keeps HIRED and every other key', async ({}, testInfo) => {
    once(testInfo.project.name);
    const both = (data: unknown): [unknown, string][] => [[data, 'same-as-read'], [data, 'save']];
    const r = fold([
      ...both(OLD_ONLY), // 0, 1
      ...both({ INTERVIEW: 20, PANEL_INTERVIEW: 100 }), // 2, 3
      ...both({ PANEL_INTERVIEW: 100, INTERVIEW: 20 }), // 4, 5: the order of the keys does not matter
      ...both({ CONTRACT_SIGNING: 48, PRE_BOARDING: 12, ONBOARDING: 6, APPLIED: 5 }), // 6, 7
      ...both({ HIRED: 5, NOT_HIRED: 7, CONTRACT_SIGNING: 48 }), // 8, 9
      ...both({ ...OLD_ONLY, ...NOT_STAGES, note: 'kept as it is' }), // 10, 11
      ...both({ TECHNICAL_INTERVIEW: 60, PANEL_INTERVIEW: 100, EVALUATION: 48, INTERVIEWING: 90 }), // 12, 13: several old names, no code
      ...both({ INTERVIEW: 120, PANEL_INTERVIEW: 100 }), // 14, 15: the code is the longest
      ...both({ PANEL_INTERVIEW: 100, TECHNICAL_INTERVIEW: '300' }), // 16, 17: a value that is not a number (D-T-3.3.2)
      ...both({}), // 18, 19
      ...both({ BACKGROUND_CHECK: 10, OFFER_PREPARATION: 30, OFFER_APPROVAL: 20, OFFER_DELIVERY: 25 }), // 20, 21
    ]);
    expect(r.importError, 'lambda/shared/recruitment-settings.mjs imports').toBeUndefined();
    expect(r.exports, 'recruitment-settings.mjs exports foldStageLimits').toContain('foldStageLimits');
    const [readOld, saveOld, readMixed, saveMixed, readMixed2, saveMixed2, readClosed, saveClosed, readHired, saveHired, readRest, saveRest,
      readMany, saveMany, readCodeLong, saveCodeLong, readText, saveText, readEmpty, saveEmpty, readOffer, saveOffer] = r.results;
    expect.soft(readOld, 'old-only, same-as-read: Applied 24, Screening 30, Interview 100 (the longest), Offer 72').toEqual(OLD_ONLY_FOLDED);
    expect.soft(saveOld, 'old-only, save: the same').toEqual(OLD_ONLY_FOLDED);
    expect.soft(readMixed, 'INTERVIEW 20 with PANEL_INTERVIEW 100, same-as-read: 100, as the hourly job reads it').toEqual({ INTERVIEW: 100 });
    expect.soft(saveMixed, 'and on a save: 20, the code the person typed').toEqual({ INTERVIEW: 20 });
    expect.soft([readMixed2, saveMixed2], 'the same with the keys the other way round').toEqual([{ INTERVIEW: 100 }, { INTERVIEW: 20 }]);
    expect.soft([readClosed, saveClosed], 'old names of a closed stage (CONTRACT_SIGNING, PRE_BOARDING, ONBOARDING) are dropped: no clock on Hired').toEqual([{ APPLIED: 5 }, { APPLIED: 5 }]);
    expect.soft([readHired, saveHired], 'a stored HIRED or NOT_HIRED code is a code: kept as it is (not raised by CONTRACT_SIGNING)').toEqual([{ HIRED: 5, NOT_HIRED: 7 }, { HIRED: 5, NOT_HIRED: 7 }]);
    const rest = { ...OLD_ONLY_FOLDED, ...NOT_STAGES, note: 'kept as it is' };
    expect.soft([readRest, saveRest], 'keys that are not stages come out unchanged').toEqual([rest, rest]);
    expect.soft([readMany, saveMany], 'several old names and no code: the longest, in both modes').toEqual([{ INTERVIEW: 100 }, { INTERVIEW: 100 }]);
    expect.soft([readCodeLong, saveCodeLong], 'a code longer than the old names: the code, in both modes').toEqual([{ INTERVIEW: 120 }, { INTERVIEW: 120 }]);
    expect.soft([readText, saveText], 'a value that is not a number counts for nothing, and its old key goes (D-T-3.3.2)').toEqual([{ INTERVIEW: 100 }, { INTERVIEW: 100 }]);
    expect.soft([readEmpty, saveEmpty], 'nothing in, nothing out').toEqual([{}, {}]);
    expect.soft([readOffer, saveOffer], 'the four old Offer names: Offer, the longest').toEqual([{ OFFER: 30 }, { OFFER: 30 }]);
    for (const [i, out] of r.results.entries()) expect.soft(oldNamesIn(Object.keys(out ?? {}).join(' ')), `case ${i}: the output holds no old name`).toEqual([]);
    // Folding twice changes nothing.
    const again = fold([[readRest, 'save'], [readRest, 'same-as-read'], [readHired, 'save']]).results;
    expect.soft(again, 'a folded object folds to itself').toEqual([rest, rest, { HIRED: 5, NOT_HIRED: 7 }]);
  });

  // ---------------------------------------------------------------- AC-2

  test('AC-2 Script: a dry run writes nothing; --apply writes version N+1 with no old name, turns N off, writes one audit row, keeps N; B untouched; a second apply writes nothing; --check; refusals before any read', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(5 * 60_000);
    expect(existsSync(FOLD_SCRIPT), 'scripts/recruitment/fold-stage-limits.mjs exists').toBe(true);
    const base = scriptWorld();

    // Dry run: counts, no write.
    const dry = runFold(dev(A), { tables: base, sts: DEV_STS });
    expect(dry.code, `the dry run exits 0 (${say(dry)})`).toBe(0);
    expect.soft(dry.writes, 'the dry run writes nothing').toEqual([]);
    expect.soft(JSON.stringify(dry.tables), 'and the tables are as they were').toBe(JSON.stringify(base));
    expect.soft(printed(dry), 'it prints a count').toMatch(/\d/);
    quiet('dry run', dry);

    // --check before: 1.
    const check1 = runFold(dev(A, '--check'), { tables: base, sts: DEV_STS });
    expect.soft(check1.code, `--check exits 1 while A's active version holds an old name (${say(check1)})`).toBe(1);
    expect.soft(check1.writes, '--check writes nothing').toEqual([]);
    quiet('--check before', check1);

    // --apply.
    const ap = runFold(dev(A, '--apply'), { tables: base, sts: DEV_STS });
    expect(ap.code, `--apply exits 0 (${say(ap)})`).toBe(0);
    quiet('--apply', ap);
    const v = versionsOf(ap.tables, A);
    expect(v.map((x) => x['version']), 'A holds versions 1, 2 and 3: version 2 is kept').toEqual([1, 2, 3]);
    const [v1, v2, v3] = v as [Record<string, any>, Record<string, any>, Record<string, any>];
    expect.soft(v3['data'], 'version 3 holds the folded limits (same-as-read: no limit changes) and every other key').toEqual(A_V3);
    expect.soft(oldNamesIn(Object.keys(v3['data'] ?? {}).join(' ')), 'version 3 holds no old name').toEqual([]);
    expect.soft([v3['isActive'], v3['GSI1PK'], v3['GSI1SK'], v3['tenant_id'], v3['SK'], v3['configType']], 'version 3 is active, in GSI1, stamped with A').toEqual([true, `TENANT#${A}#ACTIVE`, 'CONFIG#SLA_THRESHOLDS', A, 'CONFIG#SLA_THRESHOLDS#v3', 'SLA_THRESHOLDS']);
    expect.soft([v2['isActive'], 'GSI1PK' in v2, 'GSI1SK' in v2], 'version 2 is off and out of GSI1').toEqual([false, false, false]);
    expect.soft(v2['data'], 'version 2 keeps its data (candidates locked to it read it)').toEqual(A_V2);
    for (const key of ['expiresAt', 'expires_at', 'ttl', 'TTL', 'expiry']) expect.soft(key in v2, `version 2 carries no ${key}`).toBe(false);
    expect.soft(JSON.stringify(v1), 'version 1 is untouched').toBe(JSON.stringify(versionsOf(base, A)[0]));
    expect.soft(activeOf(ap.tables, A).map((x) => x['version']), 'exactly one active version: 3').toEqual([3]);
    const audits = auditsOf(ap.tables, A);
    const added = audits.filter((x) => !auditsOf(base, A).some((y) => y['SK'] === x['SK']));
    expect.soft(added.length, 'one new audit row').toBe(1);
    const au = added[0] ?? {};
    expect.soft([String(au['SK']).endsWith('#v3'), au['type'], au['from_version'], au['to_version'], au['by'], au['tenant_id'], typeof au['at']], 'the audit row the settings screen writes, by the script')
      .toEqual([true, 'SLA_THRESHOLDS', 2, 3, 'script:fold-stage-limits', A, 'string']);
    expect.soft(ap.writes.map((w) => w.op), 'one transaction (D-T-3.3.3)').toEqual(['TransactWriteItems']);
    // B and every other company: byte for byte unchanged. A's other settings too.
    for (const c of [B, D, F]) expect.soft(rowsText(ap.tables, c), `company ${c.slice(0, 6)}…'s rows are byte for byte unchanged`).toBe(rowsText(base, c));
    expect.soft(JSON.stringify(versionsOf(ap.tables, A, 'INTELLIGENCE_RULES')), 'A\'s rules setting is untouched').toBe(JSON.stringify(versionsOf(base, A, 'INTELLIGENCE_RULES')));
    // Reads and writes are A's rows only, never a Scan.
    expect.soft(ap.ddb.filter((c) => c.op === 'Scan').length, 'the script never Scans the table').toBe(0);
    expect.soft(ap.ddb.filter((c) => !JSON.stringify(c.input ?? {}).includes(`TENANT#${A}`) || JSON.stringify(c.input ?? {}).includes(B)).map((c) => c.op), 'every call is keyed on A\'s rows').toEqual([]);

    // The guards in the transaction: the new version is never written over, version N is turned off only while it is on.
    const tx = ap.writes[0]?.input?.TransactItems ?? [];
    const put = tx.map((x: any) => x.Put).find((p: any) => p?.Item?.SK?.S === 'CONFIG#SLA_THRESHOLDS#v3');
    const off = tx.map((x: any) => x.Update).find((u: any) => u?.Key?.SK?.S === 'CONFIG#SLA_THRESHOLDS#v2');
    expect.soft(off?.ConditionExpression, 'turning version 2 off carries a condition').toBeTruthy();
    if (off?.ConditionExpression) {
      const held = conditionsHold([
        { expr: off.ConditionExpression, names: off.ExpressionAttributeNames, values: off.ExpressionAttributeValues, row: configRow(A, 'SLA_THRESHOLDS', 2, {}, true) },
        { expr: off.ConditionExpression, names: off.ExpressionAttributeNames, values: off.ExpressionAttributeValues, row: configRow(A, 'SLA_THRESHOLDS', 2, {}, false) },
      ]);
      expect.soft(held, 'that holds while version 2 is on, and not once it is off').toEqual([true, false]);
    }
    expect.soft(put?.ConditionExpression, 'the put of version 3 carries a condition').toBeTruthy();
    for (const key of ['expiresAt', 'expires_at', 'ttl', 'TTL']) expect.soft(JSON.stringify(off ?? {}).includes(key) || JSON.stringify(put ?? {}).includes(key), `nothing in the transaction sets ${key}`).toBe(false);
    // Two runs at once: another run already wrote version 3 (and its version 2 is still active in what this run read). Nothing is written over.
    const raced: Tables = structuredClone(base);
    raced[CONFIG]!.push(configRow(A, 'SLA_THRESHOLDS', 3, { APPLIED: 7 }, false, { by_other_run: 'yes' }));
    const second = runFold(dev(A, '--apply'), { tables: raced, sts: DEV_STS });
    expect.soft(JSON.stringify(versionsOf(second.tables, A)), `a second writer of version 3 is refused: every version of A is as it was (${say(second)})`).toBe(JSON.stringify(versionsOf(raced, A)));
    expect.soft(auditsOf(second.tables, A).length, 'and no audit row is added').toBe(auditsOf(raced, A).length);

    // A second apply changes nothing; --check after is 0.
    const again = runFold(dev(A, '--apply'), { tables: ap.tables, sts: DEV_STS });
    expect.soft(again.code, `a second --apply exits 0 (${say(again)})`).toBe(0);
    expect.soft(again.writes, 'and writes nothing').toEqual([]);
    expect.soft(JSON.stringify(again.tables), 'the tables are as the first apply left them').toBe(JSON.stringify(ap.tables));
    quiet('second --apply', again);
    const check2 = runFold(dev(A, '--check'), { tables: ap.tables, sts: DEV_STS });
    expect.soft(check2.code, `--check exits 0 after the apply (${say(check2)})`).toBe(0);
    quiet('--check after', check2);
    const checkB = runFold(dev(B, '--check'), { tables: ap.tables, sts: DEV_STS });
    expect.soft(checkB.code, 'B was not folded by A\'s run: B\'s --check still exits 1').toBe(1);
    // F-2: a company whose limits hold the codes plus only old names of a closed stage still holds an old name: --check 1, the fold writes
    // version 3 without them (no clock on Hired), --check 0 after; nobody else changes.
    expect.soft(runFold(dev(F, '--check'), { tables: base, sts: DEV_STS }).code, 'codes plus only CONTRACT_SIGNING and PRE_BOARDING: --check exits 1 before the fold').toBe(1);
    const apF = runFold(dev(F, '--apply'), { tables: base, sts: DEV_STS });
    expect.soft([apF.code, apF.writes.map((w) => w.op)], `and --apply writes one transaction (${say(apF)})`).toEqual([0, ['TransactWriteItems']]);
    expect.soft(versionsOf(apF.tables, F).map((x) => [x['version'], x['isActive'], x['data']]), 'version 3 holds the codes and the other keys, the closed old names dropped; version 2 is off and kept')
      .toEqual([[2, false, F_V2], [3, true, F_V3]]);
    expect.soft(runFold(dev(F, '--check'), { tables: apF.tables, sts: DEV_STS }).code, 'and --check exits 0 after').toBe(0);
    for (const c of [A, B, D]) expect.soft(rowsText(apF.tables, c), `F's fold leaves company ${c.slice(0, 6)}… byte for byte unchanged`).toBe(rowsText(base, c));
    quiet('--apply on F', apF);
    // A company whose active version holds no old name, and a company with no time limits at all, are left alone.
    for (const c of [D, E]) {
      const left = runFold(dev(c, '--apply'), { tables: base, sts: DEV_STS });
      expect.soft([left.code, left.writes.length], `company ${c.slice(0, 6)}… (${c === D ? 'codes only' : 'no time limits'}): --apply exits 0 and writes nothing (${say(left)})`).toEqual([0, 0]);
      expect.soft(runFold(dev(c, '--check'), { tables: base, sts: DEV_STS }).code, `and --check exits 0`).toBe(0);
    }

    // Refused before any AWS call: a bad --tenant or --env.
    for (const args of [
      ['--env', 'dev', '--tenant', 'ten_short'], ['--env', 'dev', '--tenant', A.toUpperCase()], ['--env', 'dev', '--tenant', `${A};echo`], ['--env', 'dev', '--tenant', `${A} `],
      ['--env', 'dev'], ['--env', 'dev', '--tenant', `TENANT#${A}`], ['--tenant', A, '--apply'], ['--env', 'staging', '--tenant', A, '--apply'],
    ]) {
      const bad = runFold(args, { tables: base, sts: DEV_STS });
      expect.soft([bad.code, bad.ddb.length, askedAccount(bad)], `${JSON.stringify(args)}: exit 2, no table call, no account asked (${say(bad)})`).toEqual([2, 0, false]);
      expect.soft(JSON.stringify(bad.tables), `${JSON.stringify(args)}: nothing changed`).toBe(JSON.stringify(base));
    }

    // The account check, before any read.
    const noAnswer = { ...DEV_STS, Account: '' };
    for (const [what, args, w] of [
      ['--env dev, but the sign-in reaches the prod account', dev(A, '--apply'), { sts: PROD_STS }],
      ['--env dev dry run, but the sign-in reaches the prod account', dev(A), { sts: PROD_STS }],
      ['--env dev --check, but the sign-in reaches the prod account', dev(A, '--check'), { sts: PROD_STS }],
      ['--env prod, but the sign-in reaches the dev account', ['--env', 'prod', '--tenant', A, '--apply', '--prod-account', PROD_ACCOUNT], { sts: DEV_STS }],
      ['--env prod (dry run), but the sign-in reaches another account', ['--env', 'prod', '--tenant', A], { sts: OTHER_STS }],
      ['no answer: the aws command fails and STS gives no account', dev(A, '--apply'), { sts: noAnswer, awsFails: true }],
      ['no answer: an empty account', dev(A, '--apply'), { sts: noAnswer }],
      ['no answer: "None"', dev(A, '--apply'), { sts: { ...DEV_STS, Account: 'None' } }],
    ] as [string, string[], { sts: any; awsFails?: boolean }][]) {
      const r = runFold(args, { tables: base, ...w });
      expect.soft([r.code, r.ddb.length], `${what}: exit 2 with no table read (${say(r)})`).toEqual([2, 0]);
      expect.soft(JSON.stringify(r.tables), `${what}: nothing written`).toBe(JSON.stringify(base));
    }
    expect.soft(askedAccount(runFold(dev(A, '--apply'), { tables: base, sts: PROD_STS })), 'the refusal of a dev run on prod comes from asking the account').toBe(true);
    // L-1: the company comes from --tenant only, whatever the environment holds.
    const envB = runFold(dev(A, '--apply'), { tables: base, sts: DEV_STS, env: { TENANT_ID: B, TENANT: B, tenant_id: B, TENANT_ID_OVERRIDE: B } });
    expect.soft([envB.code, activeOf(envB.tables, A).map((x) => x['version'])], `with another company in the environment, --tenant A still folds A (${say(envB)})`).toEqual([0, [3]]);
    expect.soft(rowsText(envB.tables, B), 'and B is byte for byte unchanged').toBe(rowsText(base, B));
    // Prod --apply needs --prod-account with the prod account number.
    for (const [what, args] of [
      ['--env prod --apply with no --prod-account', ['--env', 'prod', '--tenant', A, '--apply']],
      ['--env prod --apply with another --prod-account', ['--env', 'prod', '--tenant', A, '--apply', '--prod-account', '123456789012']],
    ] as [string, string[]][]) {
      const r = runFold(args, { tables: base, sts: PROD_STS });
      expect.soft([r.code, r.writes.length], `${what}: exit 2, nothing written (${say(r)})`).toEqual([2, 0]);
      expect.soft(JSON.stringify(r.tables), `${what}: the tables are as they were`).toBe(JSON.stringify(base));
    }
    // Controls: the same prod runs with the right number go ahead, so the refusals above are about the account and the number.
    const prodDry = runFold(['--env', 'prod', '--tenant', A], { tables: base, sts: PROD_STS });
    expect.soft([prodDry.code, prodDry.writes.length], `a prod dry run on the prod account reads and writes nothing (${say(prodDry)})`).toEqual([0, 0]);
    const prodApply = runFold(['--env', 'prod', '--tenant', A, '--apply', '--prod-account', PROD_ACCOUNT], { tables: base, sts: PROD_STS });
    expect.soft([prodApply.code, activeOf(prodApply.tables, A).map((x) => x['version'])], `a prod --apply with the prod account number folds (${say(prodApply)})`).toEqual([0, [3]]);
  });

  // ---------------------------------------------------------------- AC-3

  test('AC-3 The script changes no limit: on REC-15\'s old-name hours the hourly job and the candidate list give the same verdicts and due times before and after --apply', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(5 * 60_000);
    let t = withThresholds(world15(), A15, THRESHOLDS_OLD);
    for (const id of Object.keys(FIX)) t = withCandidate(t, id, { slaStatus: 'ON_TRACK' });
    const ap = runFold(dev(A15, '--apply'), { tables: t, sts: DEV_STS });
    expect(ap.code, `the fold runs on A (${say(ap)})`).toBe(0);
    const after = ap.tables;
    const act = activeOf(after, A15)[0] ?? {};
    expect(oldNamesIn(Object.keys(act['data'] ?? {}).join(' ')), 'after the apply, A\'s active time limits hold no old name (the comparison is not empty)').toEqual([]);
    expect(act['version'], 'and they are a new version').toBe(2);
    const jobBefore = monitorVerdicts(runMonitor(t));
    const jobAfter = monitorVerdicts(runMonitor(after));
    expect.soft(Object.keys(jobBefore).length, 'the hourly job marks some candidates (the comparison is not empty)').toBeGreaterThan(2);
    expect.soft(jobAfter, 'the hourly job marks the same candidates the same way').toEqual(jobBefore);
    for (const [who, company] of [[C.recruiter, 'A'], [C.recruiterB, 'B']] as const) {
      const before = list(who, {}, t);
      const now = list(who, {}, after);
      expect.soft([statusOf(before), statusOf(now)], `${company}: the list answers both times (${describeRun(now)})`).toEqual([200, 200]);
      const pick = (r: any) => ((bodyOf(r)?.candidates ?? []) as any[]).map((x) => `${x.id} ${x.sla_status} ${x.due_at}`).sort();
      expect.soft(pick(now), `${company}: every candidate has the same status and due time`).toEqual(pick(before));
      expect.soft(bodyOf(now)?.counts, `${company}: the same counts`).toEqual(bodyOf(before)?.counts);
    }
    const i2 = ((bodyOf(list(C.recruiter, {}, after))?.candidates ?? []) as any[]).find((x) => x.id === K15.i2);
    expect.soft(Date.parse(i2?.due_at) - Date.parse(i2?.stage_entered_at), 'i2 (Interview) still has 100 hours, the longest old name').toBe(100 * 3_600_000);
  });

  // ---------------------------------------------------------------- AC-4

  test('AC-4 A save cannot store an old name: the typed Interview 48 wins over a stored INTERVIEWING 240 and the hourly job uses it; old names alone store their codes; a Recruiter and a manager are refused; B\'s save stays B\'s', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(5 * 60_000);
    const stored = { INTERVIEWING: 240, APPLICATION_REVIEW: 24, PHONE_SCREENING: 48, OFFER_DELIVERY: 72, ...NOT_STAGES };
    let t = withThresholds(world15(), A15, stored);
    t = withCandidate(t, K15.i1, { slaStatus: 'ON_TRACK' });
    // Lock nh-249 (NH-249 rule 1): a PUT sends the version the caller's company holds (0 when none); POST takes none.
    const seen = (who: any, tables: Tables) => activeOf(tables, who?.company === 'B' ? B15 : A15)[0]?.['version'] ?? 0;
    const save = (who: any, data: unknown, tables: Tables, method = 'PUT') => ask('manageTalentFlowConfig', who, { method, body: { configType: 'SLA_THRESHOLDS', data, ...(method === 'PUT' ? { expected_version: seen(who, tables) } : {}) } }, { tables });

    // The screen sends the whole stored object with the changed key on top.
    const s = save(C.adminOnly, { ...stored, INTERVIEW: 48 }, t);
    expect(statusOf(s), `A's Admin saves (${describeRun(s)})`).toBe(200);
    const v2 = activeOf(s.tables, A15)[0] ?? {};
    expect.soft(v2['version'], 'a new version').toBe(2);
    expect.soft(v2['data'], 'it holds the codes only: Interview 48 (typed), Applied 24, Screening 48, Offer 72, and every other key').toEqual({ INTERVIEW: 48, APPLIED: 24, SCREENING: 48, OFFER: 72, ...NOT_STAGES });
    expect.soft(versionsOf(s.tables, A15)[0]?.['data'], 'version 1 is kept as it was').toEqual(stored);
    const job = monitorVerdicts(runMonitor(s.tables));
    expect.soft(job[K15.i1], 'the hourly job then uses 48: i1, 74 hours into Interview, is over time').toBe('BREACHED');
    expect.soft(monitorVerdicts(runMonitor(t))[K15.i1], 'control: before the save, with 240 hours, i1 is not marked').toBeUndefined();
    const i1 = ((bodyOf(list(C.recruiter, {}, s.tables))?.candidates ?? []) as any[]).find((x) => x.id === K15.i1);
    expect.soft([i1?.sla_status, Date.parse(i1?.due_at) - Date.parse(i1?.stage_entered_at)], 'and the list says overdue, due 48 hours after i1 entered Interview').toEqual(['OVERDUE', 48 * 3_600_000]);

    // Old names only: their codes, longest.
    const old = save(C.adminOnly, { APPLICATION_REVIEW: 24, TECHNICAL_INTERVIEW: 60, PANEL_INTERVIEW: 100, OFFER_DELIVERY: 72, CONTRACT_SIGNING: 12, feedbackDueHours: 48 }, t);
    expect(statusOf(old), `a save of old names only is taken, not refused (${describeRun(old)})`).toBe(200);
    expect.soft(activeOf(old.tables, A15)[0]?.['data'], 'it stores their codes, the longest for Interview, and drops the closed one').toEqual({ APPLIED: 24, INTERVIEW: 100, OFFER: 72, feedbackDueHours: 48 });

    // Both other save paths fold too: the first version by PUT, and POST (D-T-3.3.6).
    const none = withThresholds(t, B15, null);
    const firstPut = save(C.adminB, OLD_ONLY, none);
    expect.soft([statusOf(firstPut), activeOf(firstPut.tables, B15)[0]?.['data']], `B has no time limits: the first PUT stores codes (${describeRun(firstPut)})`).toEqual([200, OLD_ONLY_FOLDED]);
    const post = save(C.adminB, OLD_ONLY, none, 'POST');
    expect.soft([statusOf(post), activeOf(post.tables, B15)[0]?.['data']], `and so does a POST (${describeRun(post)})`).toEqual([201, OLD_ONLY_FOLDED]);

    // Refused as today, before any write.
    for (const [who, name] of [[C.recruiter, 'a Recruiter of A'], [C.hmC1, 'a hiring manager of A'], [C.recruiterB, 'a Recruiter of B']] as const) {
      const r = save(who, { ...stored, INTERVIEW: 48 }, t);
      expect.soft([statusOf(r), bodyOf(r)], `${name}: 403`).toEqual([403, FORBIDDEN]);
      expect.soft(JSON.stringify(r.tables), `${name}: nothing is written`).toBe(JSON.stringify(t));
    }
    // What today's check refuses is still refused (validate, then fold).
    for (const [what, data] of [['an old name holding text', { INTERVIEW: 48, INTERVIEWING: 'x' }], ['text', 'x'], ['a list', [1, 2]], ['null', null], ['a negative hour', { PANEL_INTERVIEW: -1 }], ['a key that is no stage and no setting', { HM_REVIEW: 10 }]] as const) {
      const r = save(C.adminOnly, data, t);
      expect.soft([statusOf(r), bodyOf(r)], `${what}: 400 INVALID_SETTING, as today (${describeRun(r)})`).toEqual([400, INVALID]);
      expect.soft(JSON.stringify(r.tables), `${what}: nothing is written`).toBe(JSON.stringify(t));
    }

    // Company walk: B's Admin saves B's; A's rows do not move, and A's save left B's alone.
    const b = save(C.adminB, { PANEL_INTERVIEW: 30, INTERVIEW: 12, APPLIED: 10 }, t);
    expect(statusOf(b), `B's Admin saves (${describeRun(b)})`).toBe(200);
    expect.soft(activeOf(b.tables, B15)[0]?.['data'], 'B\'s new version: B\'s typed code wins').toEqual({ INTERVIEW: 12, APPLIED: 10 });
    expect.soft(rowsText(b.tables, A15), 'A\'s rows are byte for byte as they were').toBe(rowsText(t, A15));
    expect.soft(rowsText(s.tables, B15), 'and A\'s save left B\'s rows as they were').toBe(rowsText(t, B15));
    // A forged company in the body changes nothing: A's Admin naming B still saves A's.
    const forged = ask('manageTalentFlowConfig', C.adminOnly, { method: 'PUT', body: { configType: 'SLA_THRESHOLDS', data: { INTERVIEWING: 99 }, tenantId: B15, tenant_id: B15, expected_version: seen(C.adminOnly, t) /* lock nh-249 */ }, query: { tenant_id: B15 }, headers: { 'x-tenant-id': B15 } }, { tables: t });
    expect.soft(activeOf(forged.tables, A15)[0]?.['data'], `a forged company: A's own new version, folded (${describeRun(forged)})`).toEqual({ INTERVIEW: 99 });
    expect.soft(rowsText(forged.tables, B15), 'and B is untouched').toBe(rowsText(t, B15));
  });

  // ---------------------------------------------------------------- AC-5

  test('AC-5 Old-name rules match by stage code: judge() reads both sides through the stage file; in/equals count only open stages, notIn/notEquals map every old name; unknown names match nothing', async ({}, testInfo) => {
    once(testInfo.project.name);
    const split = (stage: unknown) => ({ PANEL_SPLIT_FLAG: true, CANDIDATE_STAGE: stage });
    const stale = (stage: unknown) => ({ DAYS_IN_CURRENT_STAGE: 11, CANDIDATE_STAGE: stage });
    const prep = (stage: unknown) => ({ ONBOARDING_READINESS: 10, DAYS_TO_START_DATE: 3, CANDIDATE_STAGE: stage });
    const cond = (operator: string, value: unknown, signal = 'CANDIDATE_STAGE') => ({ id: 'RULE-T-0333', name: 't', enabled: true, conditions: [{ signal, operator, value }] });
    const cases: [string, unknown, Record<string, unknown>, boolean][] = [
      // RULE-PANEL-001 as stored (in EVALUATION, OFFER).
      ...SIX.map((s): [string, unknown, Record<string, unknown>, boolean] => [`PANEL-001 as stored, ${s}`, OLD_PANEL_RULE, split(s), s === 'INTERVIEW' || s === 'OFFER']),
      ['PANEL-001 as stored, INTERVIEW but no split', OLD_PANEL_RULE, { PANEL_SPLIT_FLAG: false, CANDIDATE_STAGE: 'INTERVIEW' }, false],
      // RULE-STAGE-001 as stored (notIn OFFER, ACCEPTED, ONBOARDING; more than 10 days).
      ...SIX.map((s): [string, unknown, Record<string, unknown>, boolean] => [`STAGE-001 as stored, ${s}`, OLD_STAGE_RULE, stale(s), !['OFFER', 'HIRED'].includes(s)]),
      ['STAGE-001 as stored, APPLIED, 10 days', OLD_STAGE_RULE, { DAYS_IN_CURRENT_STAGE: 10, CANDIDATE_STAGE: 'APPLIED' }, false],
      // RULE-ONBOARD-001 as stored (in ACCEPTED, ONBOARDING), its other conditions met: nothing.
      ...SIX.map((s): [string, unknown, Record<string, unknown>, boolean] => [`ONBOARD-001 as stored, ${s}`, OLD_ONBOARD_RULE, prep(s), false]),
      ['control: ONBOARD-001 with HIRED written as a code, HIRED', { ...OLD_ONBOARD_RULE, conditions: [...OLD_ONBOARD_RULE.conditions.slice(0, 2), { signal: 'CANDIDATE_STAGE', operator: 'in', value: ['HIRED'] }] }, prep('HIRED'), true],
      // A name that was never a stage.
      ...SIX.map((s): [string, unknown, Record<string, unknown>, boolean] => [`in [HM_REVIEW], ${s}`, cond('in', ['HM_REVIEW']), { CANDIDATE_STAGE: s }, false]),
      // An old snapshot still holding an old name.
      ['snapshot INTERVIEWING, in [INTERVIEW]', cond('in', ['INTERVIEW']), { CANDIDATE_STAGE: 'INTERVIEWING' }, true],
      ['snapshot INTERVIEWING, in [EVALUATION]', cond('in', ['EVALUATION']), { CANDIDATE_STAGE: 'INTERVIEWING' }, true],
      ['snapshot INTERVIEWING, PANEL-001 as stored', OLD_PANEL_RULE, split('INTERVIEWING'), true],
      ['snapshot ONBOARDING, notIn [OFFER, ACCEPTED, ONBOARDING] (STAGE-001)', OLD_STAGE_RULE, stale('ONBOARDING'), false],
      ['snapshot OFFER_DELIVERY, equals OFFER', cond('equals', 'OFFER'), { CANDIDATE_STAGE: 'OFFER_DELIVERY' }, true],
      // D-T-3.3.5: a snapshot stage the stage file does not know matches nothing.
      ['snapshot HM_REVIEW, notIn [OFFER]', cond('notIn', ['OFFER']), { CANDIDATE_STAGE: 'HM_REVIEW' }, false],
      ['snapshot ACCEPTED, STAGE-001 as stored', OLD_STAGE_RULE, stale('ACCEPTED'), false],
      ['snapshot ACCEPTED, in [ACCEPTED]', cond('in', ['ACCEPTED']), { CANDIDATE_STAGE: 'ACCEPTED' }, false],
      // equals and notEquals.
      ['equals EVALUATION, INTERVIEW', cond('equals', 'EVALUATION'), { CANDIDATE_STAGE: 'INTERVIEW' }, true],
      ['equals ONBOARDING (closed), HIRED', cond('equals', 'ONBOARDING'), { CANDIDATE_STAGE: 'HIRED' }, false],
      ['equals HIRED (a code), HIRED', cond('equals', 'HIRED'), { CANDIDATE_STAGE: 'HIRED' }, true],
      ['notEquals ONBOARDING, HIRED', cond('notEquals', 'ONBOARDING'), { CANDIDATE_STAGE: 'HIRED' }, false],
      ['notEquals ONBOARDING, INTERVIEW', cond('notEquals', 'ONBOARDING'), { CANDIDATE_STAGE: 'INTERVIEW' }, true],
      ['notEquals PANEL_INTERVIEW, INTERVIEW', cond('notEquals', 'PANEL_INTERVIEW'), { CANDIDATE_STAGE: 'INTERVIEW' }, false],
      ['notIn [CONTRACT_SIGNING], HIRED', cond('notIn', ['CONTRACT_SIGNING']), { CANDIDATE_STAGE: 'HIRED' }, false],
      ['notIn [CONTRACT_SIGNING], NOT_HIRED', cond('notIn', ['CONTRACT_SIGNING']), { CANDIDATE_STAGE: 'NOT_HIRED' }, true],
      ['in [NOT_HIRED] (a code), NOT_HIRED', cond('in', ['NOT_HIRED']), { CANDIDATE_STAGE: 'NOT_HIRED' }, true],
      ['in [] , INTERVIEW', cond('in', []), { CANDIDATE_STAGE: 'INTERVIEW' }, false],
      // Only CANDIDATE_STAGE is read through the stage file.
      ['another signal named like a stage: SOME_STATUS in [ONBOARDING], ONBOARDING', cond('in', ['ONBOARDING'], 'SOME_STATUS'), { SOME_STATUS: 'ONBOARDING' }, true],
      ['another signal: SOME_STATUS in [HIRED], ONBOARDING', cond('in', ['HIRED'], 'SOME_STATUS'), { SOME_STATUS: 'ONBOARDING' }, false],
      ['another signal: EQUIPMENT_REQUEST_STATUS in [PENDING, NOT_STARTED], PENDING', cond('in', ['PENDING', 'NOT_STARTED'], 'EQUIPMENT_REQUEST_STATUS'), { EQUIPMENT_REQUEST_STATUS: 'PENDING' }, true],
      ['no stage signal at all', cond('notIn', ['OFFER']), {}, false],
    ];
    const got = judged(cases.map(([, rule, signals]) => [rule, signals]));
    for (const [i, [what, , , want]] of cases.entries()) expect.soft(got[i], what).toBe(want);
    // The stored rule is read, never changed.
    const stored = JSON.stringify(OLD_SEED_RULES());
    expect.soft(JSON.stringify([OLD_STAGE_RULE, OLD_ONBOARD_RULE, OLD_PANEL_RULE]), 'judge() does not change the rule it reads').toBe(stored);
  });

  test('AC-5 Old-name rules on the tiles and in the engine: Panel split shows on Interview and Offer with the approved title, Stalled stops on Hired, Onboarding shows nowhere; a rule with valid targets notifies A\'s Recruiters only; a locked old version gives the same; B\'s rule never fires for A', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(6 * 60_000);
    const IV = 'iv-0333-split';
    const S = { app: 'CAND-0333STALEAPPLIEDAAAA1', iv: 'CAND-0333STALEINTERVIEWAA1', off: 'CAND-0333STALEOFFERAAAAAA1', hired: 'CAND-0333STALEHIREDAAAAAA1', nh: 'CAND-0333STALENOTHIREDAAA1', fine: 'CAND-0333SPLITAPPLIEDAAAA1' };
    const splitVotes = (cand: string, company = A) => [voteRow(cand, IV, P.p1, { rating: 'STRONG_YES', company }), voteRow(cand, IV, P.p2, { rating: 'STRONG_NO', company })];
    let t = withRows(world09(), [
      seedRow(S.app, 'Stale', 'Applied', 'APPLIED', 300), seedRow(S.iv, 'Stale', 'Interview', 'INTERVIEW', 300), seedRow(S.off, 'Stale', 'Offer', 'OFFER', 300),
      seedRow(S.hired, 'Stale', 'Hired', 'HIRED', 300), seedRow(S.nh, 'Stale', 'Nothired', 'NOT_HIRED', 300), seedRow(S.fine, 'Split', 'Applied', 'APPLIED', 2),
      ...splitVotes(K.split), ...splitVotes(K.offer), ...splitVotes(S.fine), ...splitVotes(K.ivB, B),
    ]);
    const old = withNewVersion(t, A, 'INTELLIGENCE_RULES', () => ({ rules: OLD_SEED_RULES() }));
    const ALL = [K.split, K.offer, S.fine, S.app, S.iv, S.off, S.hired, S.nh];
    const ev = evaluate(old.t, ALL);
    expect(ev.error, describe09(ev)).toBeUndefined();
    const tl = tiles(C.recruiter, ev.tables);
    const list = (bodyOf09(tl)?.tiles ?? []) as any[];
    expect(list.length, `the Recruiter gets tiles (${describe09(tl)})`).toBeGreaterThan(0);
    // Per-candidate tiles only: three or more matches also give one aggregate tile (entityId null) for the rule.
    const on = (rule: string) => sorted(list.filter((x) => x.ruleId === rule && x.mode !== 'aggregate').map((x) => x.entityId));
    expect.soft(on('RULE-PANEL-001'), 'Panel split (stored as EVALUATION, OFFER): a tile on the Interview and the Offer candidate with a split panel, not on Applied').toEqual(sorted([K.split, K.offer]));
    expect.soft(list.filter((x) => x.ruleId === 'RULE-PANEL-001' && x.mode !== 'aggregate').map((x) => x.title).sort(), 'with the approved title').toEqual(['Panel split on Amahle Zulu', 'Panel split on Split Panel']);
    expect.soft(on('RULE-STAGE-001'), 'Stalled in stage: Applied, Interview and Not hired as today; no longer Hired; never Offer').toEqual(sorted([S.app, S.iv, S.nh]));
    expect.soft(on('RULE-ONBOARD-001'), 'Onboarding preparation: no tile').toEqual([]);
    expect.soft(list.filter((x) => UNAPPROVED_TITLES.some((w) => String(x.title).includes(w))).map((x) => x.title), 'no tile shows "Onboarding Preparation Incomplete" or "Split Panel - Document Rationale"').toEqual([]);
    // Old-seed targets reach nobody: no flag row for any of the three rules.
    expect.soft(notifRows(ev.tables).filter((n) => ['RULE-PANEL-001', 'RULE-STAGE-001', 'RULE-ONBOARD-001'].includes(n['ruleId'])).length, 'TA, HM and IT reach nobody: no notification for the old-seed rules').toBe(0);
    // ONBOARD-001 with its other signals on the Hired candidate's snapshot: still no tile.
    const snapTable = Object.keys(ev.tables).find((k) => (ev.tables[k] ?? []).some((r) => String(plain(r)['PK']).endsWith('#SNAP'))) ?? TABLE.state;
    const prepped = withSnapshot(ev.tables, snapTable, A, S.hired, { ONBOARDING_READINESS: 10, DAYS_TO_START_DATE: 3 });
    expect.soft(((bodyOf09(tiles(C.recruiter, prepped))?.tiles ?? []) as any[]).filter((x) => x.ruleId === 'RULE-ONBOARD-001').length, 'Onboarding preparation on a Hired candidate whose readiness is low and start is near: still no tile').toBe(0);
    // A snapshot written before REC-03 that still holds INTERVIEWING.
    const oldSnap = withSnapshot(ev.tables, snapTable, A, K.split, { CANDIDATE_STAGE: 'INTERVIEWING' });
    expect.soft(((bodyOf09(tiles(C.recruiter, oldSnap))?.tiles ?? []) as any[]).filter((x) => x.ruleId === 'RULE-PANEL-001' && x.entityId === K.split).map((x) => x.title), 'a snapshot still holding INTERVIEWING: the Panel split tile shows').toEqual(['Panel split on Split Panel']);

    // A rule with valid targets (rec-ui-06.1's shape, with an old name): one notification per Recruiter of A, none for B's people.
    const RECRUITERS_A = sorted([SUB.recA, REC_U, X.rec2]);
    const hr = withNewVersion(t, A, 'INTELLIGENCE_RULES', () => ({ rules: [panelRuleForHr(['EVALUATION'])] }));
    const e2 = evaluate(hr.t, [K.split]);
    expect(e2.error, describe09(e2)).toBeUndefined();
    const flags = notifRows(e2.tables).filter((n) => n['ruleId'] === 'RULE-PANEL-001' && n['candidateId'] === K.split);
    expect.soft(sorted(flags.map((n) => String(n['PK']).replace(/^USER#/, ''))), 'one flag per Recruiter of A for the Interview candidate').toEqual(RECRUITERS_A);
    expect.soft(flags.map((n) => n['title']), 'each with the approved title').toEqual(RECRUITERS_A.map(() => 'Panel split on Split Panel'));
    expect.soft(notifRows(e2.tables).filter((n) => n['tenant_id'] !== A || String(n['PK']).includes(SUB.recB)).length, 'nothing for B\'s people, every row A\'s').toBe(0);
    expect.soft(notifRows(evaluate(hr.t, [S.fine]).tables).filter((n) => n['ruleId'] === 'RULE-PANEL-001').length, 'control: the Applied candidate with a split panel gets none').toBe(0);

    // A candidate locked to an old rules version gets the same answers, while the active version holds no stage rule.
    const lockedOld = withNewVersion(hr.t, A, 'INTELLIGENCE_RULES', () => ({ rules: [] }));
    const lockedT = withCandidate(lockedOld.t, K.split, { settingVersions: { INTELLIGENCE_RULES: hr.version } });
    const e3 = evaluate(lockedT, [K.split]);
    expect.soft(sorted(notifRows(e3.tables).filter((n) => n['ruleId'] === 'RULE-PANEL-001' && n['candidateId'] === K.split).map((n) => String(n['PK']).replace(/^USER#/, ''))), `locked to version ${hr.version}: the same flags`).toEqual(RECRUITERS_A);
    const lockedTiles = withCandidate(withNewVersion(old.t, A, 'INTELLIGENCE_RULES', () => ({ rules: [] })).t, K.split, { settingVersions: { INTELLIGENCE_RULES: old.version } });
    const e4 = evaluate(lockedTiles, [K.split]);
    expect.soft(((bodyOf09(tiles(C.recruiter, e4.tables))?.tiles ?? []) as any[]).filter((x) => x.ruleId === 'RULE-PANEL-001' && x.entityId === K.split).map((x) => x.title), `locked to the old-seed version ${old.version}: the same Panel split tile`).toEqual(['Panel split on Split Panel']);

    // A company-B rule never fires for A's candidate (and does fire for B's own).
    const bRule = withNewVersion(t, B, 'INTELLIGENCE_RULES', () => ({ rules: [panelRuleForHr(['EVALUATION'], 'RULE-PANELB-001')] }));
    const forA = evaluate(bRule.t, [K.split]);
    expect.soft(notifRows(forA.tables).filter((n) => n['ruleId'] === 'RULE-PANELB-001').length, 'B\'s rule: nothing for A\'s Interview candidate').toBe(0);
    expect.soft(((bodyOf09(tiles(C.recruiter, forA.tables))?.tiles ?? []) as any[]).filter((x) => x.ruleId === 'RULE-PANELB-001').length, 'and no tile for A').toBe(0);
    const forB = notifRows(evaluate(bRule.t, [K.ivB]).tables).filter((n) => n['ruleId'] === 'RULE-PANELB-001');
    expect.soft(forB.length > 0 && forB.every((n) => n['tenant_id'] === B) && !forB.some((n) => RECRUITERS_A.some((s) => String(n['PK']) === `USER#${s}`)), 'control: B\'s rule fires for B\'s own Interview candidate, to B\'s people only').toBe(true);
  });

  // ---------------------------------------------------------------- AC-6

  test('AC-6 Text checks: no old name outside the stage file, the fold script names none and uses the one fold, the two old seeds are gone, no table row or new grant in Terraform', async ({}, testInfo) => {
    once(testInfo.project.name);
    // REC-03 AC-1's list, plus the two files this card changes that REC-03 does not scan.
    const files = [...new Set([...recruitmentCode(), RULES_FILE, SETTINGS_FILE, join(LAMBDA, 'manageTalentFlowConfig', 'index.js')])].filter((f) => f !== STAGES_FILE && existsSync(f));
    expect(files.length, 'the scan reads the Recruitment code').toBeGreaterThan(10);
    const hits = files.map((f) => ({ file: f.slice(REPO.length + 1), names: oldNamesIn(codeOf(f)) })).filter((h) => h.names.length);
    expect.soft(hits, 'no old stage name in Recruitment code outside lambda/shared/recruitment-stages.mjs').toEqual([]);
    // The fold script.
    expect.soft(existsSync(FOLD_SCRIPT), 'scripts/recruitment/fold-stage-limits.mjs exists').toBe(true);
    const script = existsSync(FOLD_SCRIPT) ? codeOf(FOLD_SCRIPT) : '';
    expect.soft(oldNamesIn(script), 'the fold script names no old stage').toEqual([]);
    expect.soft(/import\s*\{[^}]*\bfoldStageLimits\b[^}]*\}\s*from\s*['"](\.\.\/)+lambda\/shared\/recruitment-settings\.mjs['"]/.test(script), 'it takes foldStageLimits from lambda/shared/recruitment-settings.mjs (one fold rule)').toBe(true);
    expect.soft(/\bTENANT_ID\b/.test(script) && /scripts\/tenancy\/lib\/set-modules\.mjs|\.\/\.\.\/tenancy\/lib\/set-modules\.mjs|\.\.\/tenancy\/lib\/set-modules\.mjs/.test(script), 'it checks --tenant with TENANT_ID of scripts/tenancy/lib/set-modules.mjs').toBe(true);
    // The two old seeds.
    expect.soft(existsSync(join(REPO, 'scripts', 'seed-talent-flow-config.js')), 'scripts/seed-talent-flow-config.js is gone').toBe(false);
    expect.soft(existsSync(join(LAMBDA, 'seed-intelligence-rules')), 'lambda/seed-intelligence-rules/ is gone').toBe(false);
    const walk = (dir: string, out: string[] = []): string[] => {
      if (!existsSync(dir)) return out;
      for (const n of readdirSync(dir)) {
        if (n === 'node_modules' || n === '.terraform') continue;
        const p = join(dir, n);
        if (statSync(p).isDirectory()) walk(p, out); else if (/\.(m?js|cjs|ts|json|ya?ml|tf|tfvars|py|sh)$/.test(n)) out.push(p);
      }
      return out;
    };
    const callers = ['lambda', 'scripts', '.github', 'infra', 'talent-flow-infra'].flatMap((d) => walk(join(REPO, d)))
      .filter((f) => /seed-talent-flow-config|seed-intelligence-rules/.test(readFileSync(f, 'utf8'))).map((f) => f.slice(REPO.length + 1));
    expect.soft(callers, 'nothing in code, scripts, workflows or Terraform names the removed seeds').toEqual([]);
    // Terraform: no table rows, nothing for this card.
    const tf = ['infra', 'talent-flow-infra'].flatMap((d) => walk(join(REPO, d))).filter((f) => f.endsWith('.tf'));
    expect.soft(tf.filter((f) => /aws_dynamodb_table_item/.test(readFileSync(f, 'utf8'))).map((f) => f.slice(REPO.length + 1)), 'no Terraform file writes a table row').toEqual([]);
    expect.soft(tf.filter((f) => /fold-stage-limits|fold_stage_limits|REC-03\.3|rec-03\.3|NH-257/.test(readFileSync(f, 'utf8'))).map((f) => f.slice(REPO.length + 1)), 'no Terraform file names this card or its script (no new role or grant)').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-7

  test('AC-7 Dev wiring: the workflow folds company C\'s time limits after the stage move and before the tests, apply then check; the seed reads this card\'s dev ids', async ({}, testInfo) => {
    once(testInfo.project.name);
    const ids = devIds();
    const yml = read('.github', 'workflows', 'app-e2e-dev.yml');
    const steps = yml.split(/\n(?=\s*- name: )/);
    const at = (re: RegExp) => steps.findIndex((s) => re.test(s));
    const move = at(/- name: Move the first company's candidates to the six stages/);
    const seed = at(/python3 scripts\/ci\/seed-dev\.py/);
    const foldStep = at(/scripts\/recruitment\/fold-stage-limits\.mjs/);
    const tests = at(/npx playwright test|npm run e2e:acceptance/);
    expect(foldStep, 'a step runs scripts/recruitment/fold-stage-limits.mjs').toBeGreaterThan(-1);
    expect.soft([seed < foldStep, move < foldStep, foldStep < tests], 'after the seed and the stage move, before any test runs').toEqual([true, true, true]);
    const text = steps[foldStep] ?? '';
    expect.soft(/- name: Fold old stage names in company C's time limits/.test(text), 'named as the spec names it').toBe(true);
    const runs = [...text.matchAll(/node scripts\/recruitment\/fold-stage-limits\.mjs([^\n]*)/g)].map((m) => m[1]!);
    const tenantOf = (line: string) => { const v = /--tenant\s+("?)([^"\s]+)\1/.exec(line)?.[2] ?? ''; return v.startsWith('$') ? (new RegExp(`${v.replace(/^\$\{?|\}$/g, '')}="?([^"\\s]+)"?`).exec(text)?.[1] ?? v) : v; };
    expect.soft(runs.map((l) => [/--env dev\b/.test(l), tenantOf(l), /--apply\b/.test(l) ? 'apply' : /--check\b/.test(l) ? 'check' : 'dry']), 'two runs, both --env dev on company C: --apply, then --check')
      .toEqual([[true, ids.tenant, 'apply'], [true, ids.tenant, 'check']]);
    expect.soft(/rec-03\.3/.test(read('scripts', 'ci', 'seed-dev.py')) && /dev-ids\.json/.test(read('scripts', 'ci', 'seed-dev.py')), 'scripts/ci/seed-dev.py reads support/rec-03.3/dev-ids.json (one place for the dev ids)').toBe(true);
  });

  test('AC-7 @pepla-dev The dev fold ran: --check is 0 for company C, C\'s Admin sees First contact and Interview filled, the version before holds the old names, and C\'s Recruiter has the Panel split tile on the seeded Interview candidate', async ({ page, signIn }, testInfo) => {
    test.skip(!ON_DEV, 'pepla-dev only: the no-backend run covers this in AC-1 to AC-6 and the wiring check.');
    test.setTimeout(8 * 60_000);
    const ids = devIds();
    // 1. --check on dev: the fold step ran (read only; the dev job's own sign-in).
    const check = spawnSync(process.execPath, [FOLD_SCRIPT, '--env', 'dev', '--tenant', ids.tenant, '--check'], { cwd: REPO, encoding: 'utf8', timeout: 120_000, env: process.env });
    expect(check.status, `fold-stage-limits --check exits 0 for company C (${(check.stdout + check.stderr).slice(-300)})`).toBe(0);
    const envOf = (k: string) => process.env[k] ?? '';
    const login = (p: string) => ({ email: envOf(`${p}_EMAIL`), password: envOf(`${p}_PASSWORD`) });
    const admin = login('E2E_TF_B');
    const recruiter = login('E2E_HR_C');
    for (const [k, l] of Object.entries({ E2E_TF_B: admin, E2E_HR_C: recruiter })) expect(l.email && l.password, `${k}_EMAIL and _PASSWORD are set`).toBeTruthy();
    // 2. The screen: C's Admin opens Time limits.
    await signIn.open();
    await signIn.signInAs(admin);
    await expect(page).not.toHaveURL(/\/sign-in/);
    await page.goto('/hire/settings/time-limits');
    const main = page.locator('main');
    await expect(main.getByRole('heading', { level: 1 })).toHaveText('Time limits', { timeout: 30_000 });
    const first = main.getByRole('textbox', { name: 'First contact', exact: true });
    const interview = main.getByRole('textbox', { name: 'Interview', exact: true });
    await expect(first, 'First contact is filled from the folded limits').toHaveValue(String(ids.limits.firstContact));
    await expect(interview, 'Interview is filled: the longest of the old Interview names').toHaveValue(String(ids.limits.interview));
    for (const f of [first, interview]) await expect(f).toBeInViewport({ ratio: 0.5 });
    // 3. Through the API: the active version holds codes only; the version before it is this run's seed, with the old names.
    const { devEnv } = await import('./support/ten-02/dev');
    const { region, clientId } = devEnv();
    const appEnv = read('pepla-web', 'src', 'environments', 'environment.ts');
    const tfApi = (/talentFlowApiUrl\s*:\s*['"`]([^'"`]+)['"`]/.exec(appEnv)?.[1] ?? '').replace(/\/+$/, '').replace(/\/v1$/, '');
    expect(tfApi, 'pepla-web\'s talentFlowApiUrl points at pepla-dev\'s TalentFlow API').toMatch(/^https:\/\/[^/]+\.execute-api\./);
    const token = async (l: { email: string; password: string }) => {
      const r = await page.request.post(`https://cognito-idp.${region}.amazonaws.com/`, {
        headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'AWSCognitoIdentityProviderService.InitiateAuth' },
        data: JSON.stringify({ AuthFlow: 'USER_PASSWORD_AUTH', ClientId: clientId, AuthParameters: { USERNAME: l.email, PASSWORD: l.password } }),
      });
      expect(r.status(), 'signs in at Cognito').toBe(200);
      return ((await r.json()) as any).AuthenticationResult.IdToken as string;
    };
    const get = async (tk: string, path: string) => { const r = await page.request.get(`${tfApi}${path}`, { headers: { Authorization: `Bearer ${tk}` } }); return { status: r.status(), body: (await r.json().catch(() => null)) as any }; };
    const [adminTk, recTk] = await Promise.all([token(admin), token(recruiter)]);
    const tenantOf = (tk: string) => String(JSON.parse(Buffer.from(tk.split('.')[1]!, 'base64url').toString('utf8'))['tenant_id'] ?? '');
    expect([tenantOf(adminTk), tenantOf(recTk)], 'both logins belong to company C').toEqual([ids.tenant, ids.tenant]);
    const all = await get(adminTk, '/v1/config?configType=SLA_THRESHOLDS');
    expect(all.status, 'C\'s Admin lists the time limit versions').toBe(200);
    const versions = ((all.body?.items ?? []) as any[]).sort((a, b) => a.version - b.version);
    const active = versions.filter((v) => v.isActive === true);
    expect.soft(active.length, 'one active version').toBe(1);
    const act = active[0] ?? {};
    expect.soft(oldNamesIn(Object.keys(act.data ?? {}).join(' ')), 'the active version holds no old name').toEqual([]);
    expect.soft([act.data?.APPLIED, act.data?.INTERVIEW], 'and holds First contact and Interview as codes').toEqual([ids.limits.firstContact, ids.limits.interview]);
    const prev = versions.find((v) => v.version === act.version - 1) ?? {};
    expect.soft(sorted(oldNamesIn(Object.keys(prev.data ?? {}).join(' '))), 'the version before it is the seed\'s: the eight old names').toEqual(sorted(['APPLICATION_REVIEW', 'PHONE_SCREENING', 'TECHNICAL_INTERVIEW', 'PANEL_INTERVIEW', 'EVALUATION', 'OFFER_PREPARATION', 'OFFER_APPROVAL', 'OFFER_DELIVERY']));
    expect.soft(['APPLIED', 'SCREENING', 'INTERVIEW', 'OFFER'].filter((k) => k in (prev.data ?? {})), 'and no open-stage code next to them (so the screen could only be filled by the fold)').toEqual([]);
    expect.soft(Date.now() - Date.parse(prev.createdAt ?? ''), 'written by this run\'s seed (less than 6 hours ago), so every run folds fresh input').toBeLessThan(6 * 3_600_000);
    // 4. The Recruiter of C: the seeded Interview candidate, locked to an old-name rules version, has the Panel split tile.
    const cand = await get(recTk, `/v1/candidates/${ids.candidate.id}`);
    expect(cand.status, 'hr-c reads the seeded candidate').toBe(200);
    expect.soft(cand.body?.currentStage ?? cand.body?.stage, 'it is in Interview').toBe('INTERVIEW');
    const locked = cand.body?.settingVersions?.INTELLIGENCE_RULES;
    expect(typeof locked === 'number' || typeof locked === 'string', 'it is locked to a rules version').toBe(true);
    const rules = await get(recTk, '/v1/config?configType=INTELLIGENCE_RULES');
    const lockedRules = ((rules.body?.items ?? []) as any[]).find((v) => String(v.version) === String(locked).replace(/^v/, ''))?.data?.rules ?? [];
    const panel = (lockedRules as any[]).find((r) => r.id === 'RULE-PANEL-001');
    const stageCond = (panel?.conditions ?? []).find((c: any) => c.signal === 'CANDIDATE_STAGE');
    expect.soft([stageCond?.operator, stageCond?.value], 'that version\'s Panel split rule names the old stage EVALUATION, not INTERVIEW').toEqual(['in', ['EVALUATION']]);
    let tile: any;
    for (let i = 0; i < 24 && !tile; i++) {
      const r = await get(recTk, '/v1/intelligence/tiles');
      expect(r.status, 'GET /v1/intelligence/tiles').toBe(200);
      tile = ((r.body?.tiles ?? []) as any[]).find((x) => x.entityId === ids.candidate.id && x.ruleId === 'RULE-PANEL-001');
      if (!tile) await page.waitForTimeout(10_000);
    }
    expect(tile, 'C\'s Recruiter has the Panel split tile for the seeded Interview candidate').toBeTruthy();
    expect.soft(tile?.title, 'with the approved words').toBe(ids.title);
  });
});
