import { expect, ON_DEV, test } from './support/fixtures';
import { NAMES, voteRow, awsOf, bodyOf, describe, logsOf, read, statusOf } from './support/int-01/world';
import { A, N, P, SECRET, TABLE, WHO, av, ivRow, lockedCand, plain, withRows, withTypes, world, type Run, type Tables } from './support/nh-348/world';
import { pageTests } from './support/nh-353/page';

/**
 * NH-353 · Reschedule drawer type field shows the company's own name; the interviews list when the settings read fails. Green tier.
 * Jira NH-353 (NH-348 follow-up, build review notes 1 and 2). Spec: /mnt/project-files/onboarding-cards/specs/NH-353.md (AC-1 to AC-10,
 * D-353.1 to D-353.6; spec checks 1 and 2 passed). Notes for the builder: cards/nh-353.md.
 *
 * Page criteria (AC-1 to AC-7) run at 1280 and 390 wide against the INT-UI fakes (support/int-ui/schedule.ts as child lock int-ui-02.5
 * left it), with `type_label` on the interviews list rows; see support/nh-353/page.ts.
 * Server criteria (AC-8, AC-9) run the real lambda/scheduleInterview handler in a fresh Node process for each call, against REC-14's
 * fake AWS over INT-01's world plus NH-348's candidates (support/nh-348/world.ts), at INT-01's fixed time. They have no screen width:
 * each runs once, at 1280. AC-10 is int-ui-01 AC-7 (already locked); nothing new here.
 *
 * Expected red before the build: AC-1, AC-2, AC-4, AC-5, AC-6, AC-7 (the type field shows the built-in words). Green before the build (guards):
 * AC-3, AC-8, AC-9. Nothing is judged on pepla-dev (D-353.5). Nothing here calls Bedrock or any paid AI.
 */

const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};

const IV = 'iv-nh353-1';
/** support/int-01/race.mjs FAIL_MESSAGE: the store error's own text (not imported: that file patches the AWS clients). */
const FAIL_MESSAGE = 'zz-int01-store-fault-message';
const COMMENT = 'zz-nh353-vote-comment';
const NAME = 'Screening call';
/** A vote row with a comment in it (the answer and the log must never hold it). */
const voteWithComment = (cand: string, iv: string, voter: string) => av({ ...plain(voteRow(cand, iv, voter)), comment: COMMENT });
/** Company A names PHONE_SCREEN "Screening call"; candidate `cand` has one interview of that type with p1 and p2, and p1's vote. */
function listWorld(cand: string, base: Tables = world()): Tables {
  const t = withTypes(base, [{ key: 'PHONE_SCREEN', label: NAME, optional: false }, { key: 'TECHNICAL', label: 'Technical', optional: false }]);
  return withRows(t, [ivRow(cand, IV, 'PHONE_SCREEN', { panel: [P.p1, P.p2] }), voteWithComment(cand, IV, P.p1)]);
}
const CALLERS = [WHO.recruiter, WHO.hm, WHO.p1] as const;
const dbCalls = (r: Run) => awsOf(r).filter((c: any) => c.service === 'dynamodb');
const onTable = (r: Run, table: string) => dbCalls(r).filter((c: any) => c.table === table || c.input?.TableName === table || JSON.stringify(c.input ?? {}).includes(`"${table}"`));
/** What a 500 answer and its log may never hold. */
const NEVER_IN = (cand: string) => [
  IV, NAME, COMMENT, SECRET.first, SECRET.last, SECRET.email, FAIL_MESSAGE, P.p1, P.p2, ...Object.values(NAMES), '"interviews"', 'votes', 'type_label', 'panel', 'score', 'rating', 'YES',
].filter((w) => w !== cand);

/** The 500 the list must give: exactly { error }, no throw, the catch's log line, nothing private in the log. */
function failsClosed(r: Run, label: string, cand: string): string {
  expect.soft([statusOf(r), bodyOf(r)], `${label}: 500 { "error": "Failed to fetch interviews" } (${describe(r)})`).toEqual([500, { error: 'Failed to fetch interviews' }]);
  const text = r.response?.body ?? '';
  for (const w of NEVER_IN(cand)) expect.soft(text.includes(w), `${label}: the answer holds no "${w.slice(0, 30)}"`).toBe(false);
  expect.soft(r.error, `${label}: the handler does not throw`).toBeFalsy();
  const logs = logsOf(r).join('\n');
  expect.soft(logs.includes('GET interviews: query failed'), `${label}: the log has "GET interviews: query failed" (the handler's own catch)`).toBe(true);
  for (const w of [IV, NAME, COMMENT, SECRET.first, SECRET.last, SECRET.email, ...Object.values(NAMES), FAIL_MESSAGE]) expect.soft(logs.includes(w), `${label}: the log holds no (name, email, vote, comment or store error text) "${w.slice(0, 30)}"`).toBe(false);
  return logs;
}

// ================================================================ server
test.describe('NH-353 · The interviews list when the settings read fails (server)', () => {
  test('Control: with nothing failing, the list answers 200 for the Recruiter, the hiring manager and the panel member, with the interview, its "Screening call" label, and the Recruiter sees p1\'s vote; so a 500 below is the fault and not the world', ({}, testInfo) => {
    once(testInfo.project.name);
    const t = listWorld(N.mid);
    for (const who of CALLERS) {
      const r = read(who, N.mid, t);
      expect(statusOf(r), `${who.name}: 200 (${describe(r)})`).toBe(200);
      const b = bodyOf(r) as any;
      expect.soft((b.interviews ?? []).map((x: any) => [x.id, x.type_label]), `${who.name}: the interview with its label`).toEqual([[IV, NAME]]);
      expect.soft(onTable(r, TABLE.config).length, `${who.name}: the read reads the settings table`).toBeGreaterThan(0);
    }
    const rec = bodyOf(read(WHO.recruiter, N.mid, t)) as any;
    expect.soft((rec.interviews?.[0]?.votes ?? []).length, 'the Recruiter sees p1\'s vote').toBeGreaterThan(0);
    const locked = listWorld(N.lockedAll, withRows(world(), [lockedCand({})]));
    expect.soft(statusOf(read(WHO.recruiter, N.lockedAll, locked)), 'the locked candidate with no lock answers 200 (AC-9\'s control)').toBe(200);
  });

  // ---------------------------------------------------------------- AC-8
  test('AC-8 Settings table failing: GET /v1/candidates/{id}/interviews is 500 { "error": "Failed to fetch interviews" } for the Recruiter, the hiring manager and a panel member; no interview, vote, name, score or type_label; no throw; the fault reached the settings read; the log has "GET interviews: query failed" and holds no name, email, vote or comment', ({}, testInfo) => {
    once(testInfo.project.name);
    const t = listWorld(N.mid);
    for (const who of CALLERS) {
      const r = read(who, N.mid, t, { failTable: TABLE.config });
      failsClosed(r, `${who.name}, settings table failing`, N.mid);
      // Every call on TABLE.config fails in this run, so any recorded call there is a failed one (support/int-01/race.mjs).
      expect.soft(onTable(r, TABLE.config).length, `${who.name}: the settings read was tried and failed (a recorded call on ${TABLE.config})`).toBeGreaterThan(0);
      expect.soft(dbCalls(r).some((c: any) => c.op === 'GetItem' && JSON.stringify(c.input ?? {}).includes(`CANDIDATE#${N.mid}`)), `${who.name}: the candidate was read first (the fault is past the ownership check)`).toBe(true);
    }
  });

  // ---------------------------------------------------------------- AC-9
  for (const type of ['INTERVIEW_TYPES', 'REJECTION_RULES'] as const) {
    test(`AC-9 A candidate locked to a ${type} version that no longer exists: the same 500 for all three callers, never the built-in settings; the log has SETTING_VERSION_MISSING with the type and version, then "GET interviews: query failed", and no name, email, vote or comment`, ({}, testInfo) => {
      once(testInfo.project.name);
      const t = listWorld(N.lockedAll, withRows(world(), [lockedCand({ [type]: 99 })]));
      for (const who of CALLERS) {
        const r = read(who, N.lockedAll, t);
        const logs = failsClosed(r, `${who.name}, ${type} v99 missing`, N.lockedAll);
        const lines = logs.split('\n');
        const missing = lines.findIndex((l) => l.includes('SETTING_VERSION_MISSING'));
        const caught = lines.findIndex((l) => l.includes('GET interviews: query failed'));
        expect.soft(missing, `${who.name}: a SETTING_VERSION_MISSING line`).toBeGreaterThanOrEqual(0);
        expect.soft(lines[missing] ?? '', `${who.name}: it names the type and the version`).toMatch(new RegExp(`type=${type} version=99`));
        expect.soft(missing < caught, `${who.name}: then the catch's line`).toBe(true);
      }
    });
  }
});

pageTests();
