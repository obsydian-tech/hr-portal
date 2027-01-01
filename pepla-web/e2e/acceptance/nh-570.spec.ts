import { ON_DEV, expect, test } from './support/fixtures';
import { WHO, eventOf, runHandler } from './support/ask-rec-02/harness';
import { fileOf } from './support/rec-04/world';
import { A, EXPECTED, M, N, TABLE, av, bodyOf, mainWorld, say, statusOf, tilesAs, tilesIn, type Run, type Tables } from './support/nh-363/world';

/**
 * NH-570 (COST-2): the Today flags server reads fewer rows. Spec: onboarding-cards/specs/NH-570.md. What the tests pin beyond its words: cards/nh-570.md.
 * Every test runs the real getIntelligenceTiles handler against ASK-REC-02's fake AWS over NH-363's world (support/nh-363/world.ts), so each runs once.
 */
const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};
const Rc = WHO.r1;
const STATE = TABLE.state;
/** A row of the candidate's partition that the tiles never use, of every kind found in it. */
const JUNK_KINDS = ['INTERVIEW_EMAIL#x1', 'INTERVIEWER_REMINDER#x1', 'VOTED#x1', 'NOTE#x1', 'MSG#x1', 'STAGE#x1', 'AUDIT#x1', 'EVENT#x1'];
function withJunk(t: Tables, cands: string[]): Tables {
  const out = structuredClone(t);
  out[STATE] = [...(out[STATE] ?? []), ...cands.flatMap((c) => JUNK_KINDS.map((k) => av({ PK: `CANDIDATE#${c}`, SK: k, tenant_id: A, note: 'junk' })))];
  return out;
}
const ALL = [N.k1, N.k2, N.k3, N.k4, N.k5, N.kh];
/** The Queries of a candidate's own partition in a run. */
const ownQueries = (r: Run) => r.calls.filter((c: any) => c.service === 'dynamodb' && c.op === 'Query' && String(c.input?.ExpressionAttributeValues?.[':pk']?.S ?? '').startsWith('CANDIDATE#')) as any[];
function ok(r: Run, how: string): void {
  expect(r.error, `${how}: the handler does not throw (${r.error?.name}: ${r.error?.message})`).toBeUndefined();
  expect(statusOf(r), `${how}: 200 (${say(r)})`).toBe(200);
}

test.describe('NH-570 Today flags read fewer rows', () => {
  test('AC-1 For each candidate the server Queries only the interview rows and the vote rows of its partition, each with a key condition on the row name', async ({}, ti) => {
    once(ti.project.name);
    const r = tilesAs(Rc, withJunk(mainWorld(), ALL));
    ok(r, 'Recruiter');
    const qs = ownQueries(r);
    expect(qs.length, 'the own-rows reads were found').toBeGreaterThan(0);
    for (const q of qs) {
      expect.soft(String(q.input.KeyConditionExpression).replace(/\s+/g, ' '), `Query of ${q.input.ExpressionAttributeValues[':pk'].S}: the row name is limited`).toMatch(/^PK = :pk AND begins_with\(SK, :sk\)$/);
      expect.soft(['INTERVIEW#', 'VOTE#'], 'the row name asked for').toContain(q.input.ExpressionAttributeValues[':sk'].S);
    }
    for (const c of ALL) {
      const mine = qs.filter((q) => q.input.ExpressionAttributeValues[':pk'].S === `CANDIDATE#${c}`).map((q) => q.input.ExpressionAttributeValues[':sk'].S).sort();
      expect.soft(mine, `${c}: exactly one read of the interview rows and one of the vote rows`).toEqual(['INTERVIEW#', 'VOTE#']);
    }
    expect.soft(r.calls.filter((c: any) => c.service === 'dynamodb' && c.op === 'Scan').length, 'no Scan').toBe(0);
  });

  test('AC-2 The answer is develop\'s: the same tiles, in the same order, with rows of other kinds in every candidate\'s partition', async ({}, ti) => {
    once(ti.project.name);
    // develop's recorded answer exists for the Recruiter (support/nh-363/expected-develop.json); for the managers the answer must not move when other rows are there.
    const r0 = tilesAs(Rc, mainWorld());
    ok(r0, 'R');
    expect.soft(bodyOf(r0), 'R: deep equal to develop\'s recorded answer').toEqual(EXPECTED.bodies['main:R']);
    expect(tilesIn(r0).length, 'the recruiter gets tiles (the comparison is not empty)').toBeGreaterThan(0);
    for (const [who, c] of [['R', Rc], ['M', M.hm], ['MB', M.hmB]] as const) {
      const plain = tilesAs(c, mainWorld());
      const junk = tilesAs(c, withJunk(mainWorld(), [...ALL, N.kb]));
      ok(plain, who); ok(junk, `${who} with other rows`);
      expect.soft(bodyOf(junk), `${who}: other rows in the partition change nothing`).toEqual(bodyOf(plain));
    }
    expect(tilesIn(tilesAs(M.hm, mainWorld())).length, 'the manager gets tiles too').toBeGreaterThan(0);
  });

  test('AC-3 An interview or vote list longer than one page is read to its end: the answer is the same as with no paging', async ({}, ti) => {
    once(ti.project.name);
    const t = structuredClone(mainWorld());
    // The rows that decide the answer come after the padding, so they sit on a later page: a real panel vote, and a booked interview still to come (it takes the gone-quiet flag away).
    const pad = [...Array.from({ length: 6 }, (_, i) => av({ PK: `CANDIDATE#${N.k3}`, SK: `INTERVIEW#00-page-${i}`, tenant_id: A, status: 'CANCELLED', type: 'TECHNICAL', scheduledAt: '2026-01-01T10:00:00Z' })), ...Array.from({ length: 6 }, (_, i) => av({ PK: `CANDIDATE#${N.k3}`, SK: `VOTE#00-page-${i}`, tenant_id: A }))];
    t[STATE] = [...pad, ...(t[STATE] ?? []), av({ PK: `CANDIDATE#${N.k3}`, SK: 'INTERVIEW#zz-to-come', tenant_id: A, status: 'SCHEDULED', type: 'TECHNICAL', scheduledAt: '2099-01-01T10:00:00Z' })];
    const event = eventOf(Rc as any, 'GET /v1/intelligence/tiles');
    const whole = runHandler(fileOf('getIntelligenceTiles'), event, { tables: t });
    const paged = runHandler(fileOf('getIntelligenceTiles'), event, { tables: t, queryPageSize: 2 });
    ok(whole, 'no paging'); ok(paged, 'pages of two rows');
    const k3 = (r: Run) => tilesIn(r).filter((x: any) => x.entityId === N.k3).map((x: any) => x.ruleId).sort();
    expect.soft(k3(whole), 'the vote on a later page gives its flag').toContain('RULE-PANEL-001');
    expect.soft(k3(whole), 'the interview on a later page takes the gone-quiet flag away').not.toContain('RULE-QUIETSTRONG-001');
    const mine = ownQueries(paged).filter((q) => q.input.ExpressionAttributeValues[':pk'].S === `CANDIDATE#${N.k3}`);
    for (const prefix of ['INTERVIEW#', 'VOTE#']) {
      const pages = mine.filter((q) => q.input.ExpressionAttributeValues[':sk'].S === prefix);
      expect.soft(pages.length, `${prefix}: more than one page was asked for`).toBeGreaterThan(1);
      expect.soft(pages.slice(1).every((q) => !!q.input.ExclusiveStartKey), `${prefix}: every later page starts where the last ended`).toBe(true);
    }
    expect.soft(bodyOf(paged), 'the same answer as with no paging').toEqual(bodyOf(whole));
  });

  test('AC-4 Company and role rules stand: company B\'s candidate gives no tile to A, a manager sees only their own candidates, a manager who may not decide gets no vote flag', async ({}, ti) => {
    once(ti.project.name);
    const t = withJunk(mainWorld(), [...ALL, N.kb]);
    // A trap: a snapshot of B's candidate filed under company A. The candidate's own row says B, so A gets no tile and its rows are not read.
    const snap = (t[STATE] as any[]).concat(...Object.values(t).filter((x) => x !== t[STATE]) as any[]).find((r: any) => String(r.PK?.S).includes('#SNAP') && String(r.SK?.S).includes(N.k1));
    const home = Object.keys(t).find((x) => (t[x] as any[]).includes(snap))!;
    t[home] = [...(t[home] as any[]), JSON.parse(JSON.stringify(snap).replaceAll(N.k1, N.kb))];
    const r = tilesAs(Rc, t);
    ok(r, 'A recruiter');
    expect.soft(tilesIn(r).filter((x: any) => x.entityId === N.kb).length, 'A recruiter gets no tile of B\'s candidate').toBe(0);
    expect.soft(ownQueries(r).filter((q) => q.input.ExpressionAttributeValues[':pk'].S === `CANDIDATE#${N.kb}`).length, 'B\'s candidate\'s partition is not read for A').toBe(0);
    const m = tilesAs(M.hm, t);
    ok(m, 'manager');
    expect.soft(tilesIn(m).filter((x: any) => x.entityId === N.kb).length, 'a manager of A gets no tile of B\'s candidate').toBe(0);
    expect.soft(tilesIn(m).filter((x: any) => (x.entityId === N.k1 || x.entityId === N.k3) && /STRONGNO|PANEL-001/.test(x.ruleId)).length, 'no vote flag for a candidate the manager may not decide').toBe(0);
    const b = tilesAs(M.hmB, t);
    ok(b, 'B manager');
    expect.soft(tilesIn(b).filter((x: any) => ALL.includes(x.entityId)).length, 'B\'s manager gets none of A\'s').toBe(0);
  });

  test('AC-5 A failed read of a candidate\'s interview or vote rows fails the request as today: 500 with the same words', async ({}, ti) => {
    once(ti.project.name);
    const event = eventOf(Rc as any, 'GET /v1/intelligence/tiles');
    const normal = runHandler(fileOf('getIntelligenceTiles'), event, { tables: mainWorld() });
    ok(normal, 'normal');
    const queries = normal.calls.filter((c: any) => c.service === 'dynamodb' && c.op === 'Query') as any[];
    const first = queries.findIndex((q) => String(q.input?.ExpressionAttributeValues?.[':pk']?.S ?? '').startsWith('CANDIDATE#'));
    expect(first, 'an own-rows read was found').toBeGreaterThanOrEqual(0);
    for (const prefix of ['INTERVIEW#', 'VOTE#']) {
      const at = queries.findIndex((q) => q.input?.ExpressionAttributeValues?.[':sk']?.S === prefix && String(q.input?.ExpressionAttributeValues?.[':pk']?.S ?? '').startsWith('CANDIDATE#'));
      const fail = runHandler(fileOf('getIntelligenceTiles'), event, { tables: mainWorld(), fail: { service: 'dynamodb', ops: ['Query'], message: 'boom', name: 'ProvisionedThroughputExceededException', nth: at + 1 } });
      expect.soft(statusOf(fail), `${prefix} read fails: 500`).toBe(500);
      expect.soft(bodyOf(fail), `${prefix} read fails: the same words as today`).toEqual({ error: 'Failed to fetch intelligence tiles' });
    }
  });
});
