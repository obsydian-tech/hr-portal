import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { REPO } from './support/rec-14/lambda-harness';
import { answerSchema, checker, readDoc, type Doc } from './support/rec-14/schema';
import { attributes } from './support/infra-harness';
import { STACKS, filesOf, policyLines, resourcesOf, valueOf } from './support/rec-04/iam';
import { awsOf, bodyOf, book, changed, describe, logsOf, read, statusOf } from './support/int-01/world';
import {
  A, B, DEFAULT_KEYS, H, N, OWN_ANSWER, ROUTE_OPTIONS as R_OPT, inOneProcess, OWN_TYPES, P, ROUTE_OPTIONS, ROUTE_READ, SECRET, TABLE, WHO, ivRow, options, plain, withNewVersion, withOldPanelRow,
  lockedCand, withPanelConfig, withRows, withTypes, withoutSettings, world, type Run, type Tables,
} from './support/nh-348/world';
import { pageTests } from './support/nh-348/page';

/**
 * NH-348 · Schedule drawer: one booking options read (INT-UI-02 follow-ups F-2 and F-5). Red tier. Jira NH-348, epic NH-223.
 * Spec: /mnt/project-files/onboarding-cards/specs/NH-348.md (S1-S8, P1-P6, AC-1 to AC-13, D-348.1 to D-348.9; spec check round 2 passed).
 * Notes for the builder and the pinned choices (T-348.1 up, D-348.10): cards/nh-348.md. Review page: onboarding-cards/nh-348/NH-348-tests-for-review.md.
 *
 * Server criteria (AC-1 to AC-6) run the real lambda/scheduleInterview handler in a fresh Node process for each call, against REC-14's
 * fake AWS over INT-01's world plus this card's candidates (support/nh-348/world.ts), at INT-01's fixed time NOW. Terraform and
 * api/openapi.yaml are read as text. They have no screen width: each runs once, at 1280.
 * Page criteria (AC-7 to AC-12) run at 1280 and 390 wide against the INT-UI fakes (support/int-ui/schedule.ts, which child lock
 * int-ui-02.4 gives an options answer from the same per-company settings its booking check uses); see support/nh-348/page.ts.
 * AC-13 runs on pepla-dev only, in the "Company walk (TEN-04)" step.
 *
 * Expected red before the build: AC-1 to AC-11 (no route, no type_label, the drawer still reads /v1/config). AC-12 is red too, because
 * the fakes answer type_label and the options read only through api/openapi.yaml. AC-13 is judged on pepla-dev after merge.
 * Nothing here calls Bedrock or any paid AI.
 */

const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS or reads files.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};
const ANSWER_KEYS = ['candidate_interview_emails', 'guest_allowed', 'interview_emails', 'panel_size', 'types'];
const sorted = <T>(a: Iterable<T>) => [...a].sort();
let docCache: Doc | undefined;
const doc = () => (docCache ??= readDoc());
const fitsDoc = (route: string, r: Run, label: string) => {
  const s = statusOf(r)!;
  expect.soft(checker(doc()).check(answerSchema(doc(), route, s), bodyOf(r)), `${label}: the ${s} answer passes api/openapi.yaml`).toEqual([]);
};
/** A 200 options answer with exactly the S2 keys, checked against api/openapi.yaml. */
function answer(r: Run, label: string): any {
  expect(statusOf(r), `${label}: 200 (got ${describe(r)})`).toBe(200);
  const b = bodyOf(r) as any;
  expect.soft(sorted(Object.keys(b ?? {})), `${label}: exactly the S2 keys`).toEqual(ANSWER_KEYS);
  for (const t of (b?.types ?? []) as any[]) {
    expect.soft(Object.keys(t).filter((k) => !['key', 'label', 'default_length_minutes'].includes(k)), `${label}: a type has only key, label and maybe default_length_minutes (${JSON.stringify(t)})`).toEqual([]);
    expect.soft('label' in t, `${label}: every type carries label (string or null)`).toBe(true);
  }
  fitsDoc(ROUTE_OPTIONS, r, label);
  return b;
}
const dbCalls = (r: Run) => awsOf(r).filter((c: any) => c.service === 'dynamodb');
const onTable = (r: Run, table: string) => dbCalls(r).filter((c: any) => JSON.stringify(c.input ?? {}).includes(`"${table}"`) || c.table === table || c.input?.TableName === table);
/** The interview rows and votes a call read (the list branch): a Query on INTERVIEW# or VOTE#. */
const listReads = (r: Run) => dbCalls(r).filter((c: any) => /INTERVIEW#|VOTE#/.test(JSON.stringify(c.input ?? {})) && /^(Query|Scan)$/.test(c.op));
const panelOf = (n: number) => [P.p1, P.p2, P.p3].slice(0, n);
const bookBody = (type: string, panel: string[]) => ({ type, at: '2026-11-25T10:00:00+02:00', length_minutes: 60, where: 'IN_PERSON', place: 'Boardroom 3', panel });

// ================================================================ server
test.describe('NH-348 · Schedule drawer: one booking options read (server)', () => {
  // ---------------------------------------------------------------- AC-1
  test('AC-1 With no settings rows (company B): the five built-in keys in order, every label null, no length, panel size 3 for MID, guest allowed, both switches OFF', ({}, testInfo) => {
    once(testInfo.project.name);
    const b = answer(options(WHO.recruiterB, N.bee, withoutSettings(world(), B)), 'B, no settings rows, on B\'s MID candidate');
    expect.soft(b.types, 'the built-in list, labels null, no length (D-348.3)').toEqual(DEFAULT_KEYS.map((key) => ({ key, label: null })));
    expect.soft(b.panel_size, 'MID: 3').toBe(3);
    expect.soft(b.guest_allowed, 'guest allowed').toBe(true);
    expect.soft(b.interview_emails, 'emails off').toBe('OFF');
    expect.soft(b.candidate_interview_emails, 'candidate emails off').toBe('OFF');
  });

  test('AC-1 The Standard pack\'s copy of the built-in list (company A): the five keys in order, labels null (D-348.10), panel size 2/3/4 for JUNIOR/MID/SENIOR and 3 for an unknown or missing level; A\'s interview_emails ON shows', ({}, testInfo) => {
    once(testInfo.project.name);
    const t = world();
    for (const [cand, size] of [[N.junior, 2], [N.mid, 3], [N.senior, 4], [N.odd, 3], [N.bare, 3]] as const) {
      const b = answer(options(WHO.recruiter, cand, t), `level of ${cand}`);
      expect.soft(b.panel_size, `${cand}: panel size ${size}`).toBe(size);
      expect.soft(b.types, `${cand}: the pack's five types, the pack's copies of the built-in names are null`).toEqual(DEFAULT_KEYS.map((key) => ({ key, label: null })));
      expect.soft([b.guest_allowed, b.interview_emails, b.candidate_interview_emails], `${cand}: guest allowed, emails ON (A's setting), candidate emails OFF`).toEqual([true, 'ON', 'OFF']);
    }
  });

  test('AC-1 With the company\'s own rows: its types in its order with its own names (trimmed) and lengths, its panel sizes, its switches', ({}, testInfo) => {
    once(testInfo.project.name);
    let t = withTypes(world(), OWN_TYPES);
    t = withPanelConfig(t, { panelSize: { JUNIOR: 1, MID: 5, SENIOR: 6 }, guestAllowed: false, interview_emails: 'OFF' });
    const b = answer(options(WHO.recruiter, N.mid, t), 'A, own rows');
    expect.soft(b.types, 'A\'s own list, in its order, names trimmed, lengths only where saved').toEqual(OWN_ANSWER);
    expect.soft([b.panel_size, b.guest_allowed, b.interview_emails, b.candidate_interview_emails], 'MID 5, no guest, emails OFF, candidate emails OFF').toEqual([5, false, 'OFF', 'OFF']);
    expect.soft(answer(options(WHO.recruiter, N.junior, t), 'junior').panel_size, 'JUNIOR 1').toBe(1);
    const on = withPanelConfig(world(), { candidate_interview_emails: 'ON' });
    expect.soft(answer(options(WHO.recruiter, N.mid, on), 'candidate emails stored ON').candidate_interview_emails, 'a stored ON shows ON').toBe('ON');
    const odd = withPanelConfig(world(), { candidate_interview_emails: 'YES', interview_emails: 'on' });
    const ob = answer(options(WHO.recruiter, N.mid, odd), 'odd switch values');
    expect.soft([ob.interview_emails, ob.candidate_interview_emails], 'anything but \'ON\' is OFF').toEqual(['OFF', 'OFF']);
    const bRow = withTypes(world(), [{ key: 'PANEL_TALK', label: 'Panel talk', optional: false }], B);
    expect.soft(answer(options(WHO.recruiterB, N.bee, bRow), 'B with its own row').types, 'B\'s own row').toEqual([{ key: 'PANEL_TALK', label: 'Panel talk' }]);
    expect.soft(answer(options(WHO.recruiter, N.mid, bRow), 'A when B has a row').types.map((x: any) => x.key), 'A still gets its own list').toEqual(DEFAULT_KEYS);
  });

  // ---------------------------------------------------------------- AC-2
  test('AC-2 Same rules as the booking: an old row with rules.votesRequired.MID 2 and panelSize.MID 4 answers 2 for MID; booking 3 people is refused 400 INVALID_FIELD panel and 2 is accepted', ({}, testInfo) => {
    once(testInfo.project.name);
    const t = withOldPanelRow(world(), { MID: 2, SENIOR: 5 }, { JUNIOR: 2, MID: 4, SENIOR: 3 });
    expect.soft(answer(options(WHO.recruiter, N.mid, t), 'MID').panel_size, 'MID: votesRequired wins (2)').toBe(2);
    expect.soft(answer(options(WHO.recruiter, N.senior, t), 'SENIOR').panel_size, 'SENIOR: votesRequired wins (5)').toBe(5);
    expect.soft(answer(options(WHO.recruiter, N.junior, t), 'JUNIOR').panel_size, 'JUNIOR: no votesRequired, panelSize 2').toBe(2);
    const three = book(WHO.recruiter, N.mid, bookBody('TECHNICAL', panelOf(3)), t);
    expect.soft([statusOf(three), bodyOf(three)], `3 people refused (${describe(three)})`).toEqual([400, { error: 'Bad request', code: 'INVALID_FIELD', field: 'panel' }]);
    const two = book(WHO.recruiter, N.mid, bookBody('TECHNICAL', panelOf(2)), t);
    expect.soft(statusOf(two), `2 people booked (${describe(two)})`).toBe(201);
  });

  test('AC-2 A candidate locked to older panel and type versions: the answer and the booking both follow the active rows (D-348.2): the active size and types, n + 1 people refused, n accepted, a type only the old version has refused', ({}, testInfo) => {
    once(testInfo.project.name);
    // lock check round 1, fix 1: an options read on the candidate's locked settings (settingsForRead) must fail here.
    let t = withPanelConfig(world(), { panelSize: { JUNIOR: 3, MID: 3, SENIOR: 3 } });
    t = withTypes(t, [{ key: 'PHONE_SCREEN', label: 'Old screening', optional: false }, { key: 'CASE_STUDY', label: 'Old case study', optional: false }, { key: 'TECHNICAL', label: 'Old tech', optional: false }]);
    const panel = withNewVersion(t, A, 'PANEL_CONFIG', (d) => ({ ...d, panelSize: { JUNIOR: 1, MID: 1, SENIOR: 1 } }));
    const types = withNewVersion(panel.t, A, 'INTERVIEW_TYPES', (d) => ({ ...d, types: [{ key: 'PHONE_SCREEN', label: 'New screening', optional: false }, { key: 'FINAL', label: 'Final panel', optional: false }] }));
    t = withRows(types.t, [lockedCand({ PANEL_CONFIG: panel.version - 1, INTERVIEW_TYPES: types.version - 1 })]);
    const b = answer(options(WHO.recruiter, N.lockedAll, t), 'locked to older versions');
    expect.soft(b.panel_size, 'the active size (1), not the locked one (3)').toBe(1);
    expect.soft(b.types, 'the active types and names, not the locked ones').toEqual([{ key: 'PHONE_SCREEN', label: 'New screening' }, { key: 'FINAL', label: 'Final panel' }]);
    const over = book(WHO.recruiter, N.lockedAll, bookBody('PHONE_SCREEN', panelOf(2)), t);
    expect.soft([statusOf(over), bodyOf(over)?.field], `2 people refused on panel (${describe(over)})`).toEqual([400, 'panel']);
    const old = book(WHO.recruiter, N.lockedAll, bookBody('CASE_STUDY', panelOf(1)), t);
    expect.soft([statusOf(old), bodyOf(old)?.field], `CASE_STUDY, only in the locked version, refused (${describe(old)})`).toEqual([400, 'type']);
    const fits = book(WHO.recruiter, N.lockedAll, bookBody('FINAL', panelOf(1)), t);
    expect.soft(statusOf(fits), `FINAL with 1 person booked (${describe(fits)})`).toBe(201);
  });

  test('AC-2 The answer and the booking agree in every world: panel_size n is accepted and n + 1 refused; every type in the answer books and a key not in it is refused', ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(240_000);
    const worlds: Array<[string, Tables, string]> = [
      ['pack, JUNIOR', world(), N.junior],
      ['own sizes, MID', withPanelConfig(world(), { panelSize: { JUNIOR: 1, MID: 1, SENIOR: 2 } }), N.mid],
      ['old rules row, SENIOR', withOldPanelRow(world(), { SENIOR: 1 }, { JUNIOR: 2, MID: 3, SENIOR: 3 }), N.senior],
      ['old rules row, unknown level', withOldPanelRow(world(), { EXEC: 2 }, { JUNIOR: 3, MID: 3, SENIOR: 3 }), N.odd],
    ];
    for (const [name, t, cand] of worlds) {
      const n = answer(options(WHO.recruiter, cand, t), name).panel_size as number;
      expect(n >= 1 && n <= 2, `${name}: a size the three people of A can test (got ${n})`).toBe(true);
      const over = book(WHO.recruiter, cand, bookBody('PHONE_SCREEN', panelOf(n + 1)), t);
      expect.soft(bodyOf(over)?.field, `${name}: ${n + 1} people refused on panel (${describe(over)})`).toBe('panel');
      const fits = book(WHO.recruiter, cand, bookBody('PHONE_SCREEN', panelOf(n)), t);
      expect.soft(statusOf(fits), `${name}: ${n} people booked (${describe(fits)})`).toBe(201);
    }
    const t = withTypes(world(), OWN_TYPES);
    const keys = (answer(options(WHO.recruiter, N.mid, t), 'own types').types as any[]).map((x) => x.key);
    for (const k of keys) {
      const r = book(WHO.recruiter, N.mid, bookBody(k, panelOf(1)), t);
      expect.soft(statusOf(r), `${k} from the answer books (${describe(r)})`).toBe(201);
    }
    for (const k of ['BEHAVIORAL', 'CULTURE_FIT']) {
      const r = book(WHO.recruiter, N.mid, bookBody(k, panelOf(1)), t);
      expect.soft([statusOf(r), bodyOf(r)?.field], `${k} is not in the answer and is refused`).toEqual([400, 'type']);
    }
  });

  // ---------------------------------------------------------------- AC-3
  test('AC-3 403 before any AWS call for a hiring manager, a panel member, HR without the Recruitment tick, an admin who is not HR, no group, an employee', ({}, testInfo) => {
    once(testInfo.project.name);
    const t = withRows(world(), [ivRow(N.mid, 'iv-nh348-1', 'TECHNICAL', { panel: [P.p1] })]);
    for (const who of [WHO.hm, WHO.p1, WHO.hrNoTick, WHO.adminOnly, WHO.noGroups, WHO.employee]) {
      const r = options(who, N.mid, t);
      expect.soft([statusOf(r), bodyOf(r)], `${who.name}: 403 Forbidden (${describe(r)})`).toEqual([403, { error: 'Forbidden' }]);
      expect.soft(awsOf(r).map((c: any) => `${c.service} ${c.op}`), `${who.name}: no AWS call at all`).toEqual([]);
      expect.soft(changed(t, r.tables, true), `${who.name}: nothing written`).toEqual([]);
    }
  });

  test('AC-3 Company B\'s Recruiter on A\'s candidate: 404, no settings read for A, nothing written; a missing candidate is 404 too; Recruitment off gives the module answer the list read gives', ({}, testInfo) => {
    once(testInfo.project.name);
    const t = world();
    for (const [label, r] of [['B on A\'s candidate', options(WHO.recruiterB, N.mid, t)], ['A on a missing candidate', options(WHO.recruiter, 'CAND-NH348MISSINGAAAAAAAAA1', t)]] as const) {
      expect.soft([statusOf(r), bodyOf(r)], `${label}: 404 Not found (${describe(r)})`).toEqual([404, { error: 'Not found' }]);
      expect.soft(onTable(r, TABLE.config).filter((c: any) => JSON.stringify(c.input ?? {}).includes(A)), `${label}: no read of A's settings`).toEqual([]);
      expect.soft(changed(t, r.tables, true), `${label}: nothing written`).toEqual([]);
      expect.soft(JSON.stringify(bodyOf(r)).includes(SECRET.first), `${label}: no candidate data`).toBe(false);
    }
    const off = options(WHO.recruiterD, N.mid, t);
    const listOff = read(WHO.recruiterD, N.mid, t);
    expect.soft(statusOf(off), `Recruitment off: refused (${describe(off)})`).toBe(403);
    expect.soft([statusOf(off), bodyOf(off)], 'the same answer as the interviews read gives when Recruitment is off').toEqual([statusOf(listOff), bodyOf(listOff)]);
    expect.soft(dbCalls(off).filter((c: any) => JSON.stringify(c.input ?? {}).includes('CANDIDATE#')), 'Recruitment off: no candidate read').toEqual([]);
  });

  test('AC-3 and AC-6 One warm process, company A then company B: B\'s options read gets only B\'s answer, and B\'s interviews read gets B\'s type_label (null), never A\'s settings or names (standing line 6)', ({}, testInfo) => {
    once(testInfo.project.name);
    // lock check round 1, fix 2: an answer kept between calls (a warm Lambda) and not keyed by company must fail here.
    let t = withPanelConfig(withTypes(world(), OWN_TYPES), { panelSize: { JUNIOR: 1, MID: 1, SENIOR: 1 } });
    t = withoutSettings(t, B);
    t = withRows(t, [
      ivRow(N.mid, 'iv-nh348-warm-a', 'PHONE_SCREEN', { panel: [P.p1] }),
      ivRow(N.bee, 'iv-nh348-warm-b', 'PHONE_SCREEN', { company: B, panel: [] }),
    ]);
    const { run, answers } = inOneProcess([
      { route: R_OPT, who: WHO.recruiter, path: { id: N.mid } },
      { route: R_OPT, who: WHO.recruiterB, path: { id: N.bee } },
      { route: ROUTE_READ, who: WHO.recruiter, path: { id: N.mid } },
      { route: ROUTE_READ, who: WHO.recruiterB, path: { id: N.bee } },
    ], t);
    expect(answers.length, `four answers from one process (${run.error ? `threw ${run.error.name}: ${run.error.message.slice(0, 200)}` : 'ran'})`).toBe(4);
    const [aOpt, bOpt, aRead, bRead] = answers;
    expect.soft([aOpt!.status, aOpt!.body?.types, aOpt!.body?.panel_size], 'A first: A\'s own types and size').toEqual([200, OWN_ANSWER, 1]);
    expect.soft(bOpt!.status, 'B second: 200').toBe(200);
    expect.soft((bOpt!.body?.types ?? []) as any[], 'B: the built-in keys, no names, nothing of A').toEqual(DEFAULT_KEYS.map((key) => ({ key, label: null })));
    expect.soft(bOpt!.body?.panel_size, 'B: B\'s size for MID (3), not A\'s (1)').toBe(3);
    expect.soft([bOpt!.body?.interview_emails, bOpt!.body?.candidate_interview_emails], 'B: both switches off (A has interview emails on)').toEqual(['OFF', 'OFF']);
    expect.soft(JSON.stringify(bOpt!.body ?? {}), 'B\'s answer holds no A name').not.toMatch(/Screening call|Case study chat|Tech deep dive|CASE_STUDY/);
    const labelsOf = (b: any) => ((b?.interviews ?? []) as any[]).map((x) => [x.id, x.type_label]);
    expect.soft([aRead!.status, labelsOf(aRead!.body)], 'A\'s read first: A\'s name').toEqual([200, [['iv-nh348-warm-a', 'Screening call']]]);
    expect.soft([bRead!.status, labelsOf(bRead!.body)], 'B\'s read second: B has no name, so null, never A\'s').toEqual([200, [['iv-nh348-warm-b', null]]]);
  });

  test('AC-3 The company comes from the sign-in only: a tenant_id in the query, a header or the body changes nothing for A or B', ({}, testInfo) => {
    once(testInfo.project.name);
    const t = withTypes(world(), OWN_TYPES);
    const plainA = bodyOf(options(WHO.recruiter, N.mid, t));
    for (const [label, o] of [
      ['query', { query: { tenant_id: B, tenantId: B } }], ['header', { headers: { 'x-tenant-id': B, 'tenant_id': B } }], ['body', { body: { tenant_id: B } }],
    ] as const) {
      const a = options(WHO.recruiter, N.mid, t, o as any);
      expect.soft([statusOf(a), bodyOf(a)], `A with B named in the ${label}: A's own answer`).toEqual([200, plainA]);
      const b = options(WHO.recruiterB, N.mid, t, { [label === 'query' ? 'query' : label === 'header' ? 'headers' : 'body']: label === 'body' ? { tenant_id: A } : { tenant_id: A, tenantId: A, 'x-tenant-id': A } } as any);
      expect.soft(statusOf(b), `B with A named in the ${label}: still 404 (${describe(b)})`).toBe(404);
    }
  });

  test('AC-3 Routing: the interviews read still answers the hiring manager and a panel member of its interviews as today; the options read never runs the list branch', ({}, testInfo) => {
    once(testInfo.project.name);
    const t = withRows(world(), [ivRow(N.mid, 'iv-nh348-2', 'TECHNICAL', { panel: [P.p1] })]);
    for (const who of [WHO.hm, WHO.p1, WHO.recruiter]) {
      const r = read(who, N.mid, t);
      expect.soft(statusOf(r), `${who.name}: the interviews read answers 200 (${describe(r)})`).toBe(200);
      expect.soft(((bodyOf(r) as any)?.interviews ?? []).map((x: any) => x.id), `${who.name}: sees the interview`).toEqual(['iv-nh348-2']);
    }
    const o = options(WHO.recruiter, N.mid, t);
    expect.soft(statusOf(o), 'the options read answers').toBe(200);
    expect.soft(listReads(o).map((c: any) => c.op), 'no interview or vote rows read').toEqual([]);
    expect.soft('interviews' in ((bodyOf(o) as any) ?? {}), 'no interviews in the answer').toBe(false);
  });

  // ---------------------------------------------------------------- AC-4
  test('AC-4 Nothing extra: an old row\'s rules, hrMayEnterForMember, optional, requiredByLevel, a version, PK, SK, tenant_id and the candidate\'s name or email never reach the answer', ({}, testInfo) => {
    once(testInfo.project.name);
    let t = withOldPanelRow(world(), { MID: 2 }, { JUNIOR: 2, MID: 4, SENIOR: 4 });
    t = withTypes(t, OWN_TYPES);
    const r = options(WHO.recruiter, N.mid, t);
    answer(r, 'old rows');
    const text = JSON.stringify(bodyOf(r));
    for (const word of ['rules', 'votesRequired', 'quorum', 'hrMayEnterForMember', 'optional', 'requiredByLevel', 'version', 'PK', 'SK', 'tenant_id', 'tenantId', 'GSI1', 'isActive', 'configType', A, SECRET.first, SECRET.last, SECRET.email, 'positionLevel', 'currentStage', 'MID', 'Interview'])
      expect.soft(text.includes(word), `the answer holds no "${word}"`).toBe(false);
  });

  test('AC-4 A settings read failure is 500 { "error": "Internal error" } with a log line that names the error only; a candidate read failure likewise', ({}, testInfo) => {
    once(testInfo.project.name);
    const t = world();
    for (const [label, table] of [['settings', TABLE.config], ['candidate', TABLE.state]] as const) {
      const r = options(WHO.recruiter, N.mid, t, { failTable: table });
      expect.soft([statusOf(r), bodyOf(r)], `${label} read fails: 500 Internal error (${describe(r)})`).toEqual([500, { error: 'Internal error' }]);
      const logs = logsOf(r).join('\n');
      expect.soft(logs.includes('InternalServerError'), `${label}: the log names the error`).toBe(true);
      for (const word of ['zz-int01-store-fault-message', N.mid, A, SECRET.first, SECRET.email]) expect.soft(logs.includes(word), `${label}: the log holds no "${word.slice(0, 30)}"`).toBe(false);
      expect.soft(r.error, `${label}: the handler does not throw`).toBeFalsy();
    }
  });

  // ---------------------------------------------------------------- AC-5
  test('AC-5 Terraform: exactly one new route, get_interview_options, GET /v1/candidates/{id}/interview-options on the schedule_interview integration with the TalentFlow JWT authorizer; no second integration or permission for scheduleInterview, no IAM line naming the route, no table data, CORS unchanged for a GET with only Authorization', ({}, testInfo) => {
    once(testInfo.project.name);
    const routes = STACKS.flatMap((s) => resourcesOf(s, 'aws_apigatewayv2_route').map((b) => ({ s, name: b.labels[1]!, a: attributes(b.body) })));
    const mine = routes.filter((r) => valueOf(r.s, r.a.get('route_key')).replace(/\s+/g, '') === ROUTE_OPTIONS.replace(/\s+/g, ''));
    expect(mine.map((r) => `${r.s}/${r.name}`), 'one route for the options read, named get_interview_options, in talent-flow-infra').toEqual(['talent-flow-infra/get_interview_options']);
    const a = mine[0]!.a;
    expect.soft(a.get('target'), 'on the schedule_interview integration').toBe('"integrations/${aws_apigatewayv2_integration.schedule_interview.id}"');
    expect.soft(a.get('authorization_type'), 'JWT').toBe('"JWT"');
    expect.soft(a.get('authorizer_id'), 'the TalentFlow Cognito authorizer').toBe('aws_apigatewayv2_authorizer.talent_flow_api_cognito.id');
    expect.soft(a.get('api_id'), 'on the TalentFlow API').toBe('aws_apigatewayv2_api.talent_flow_api.id');
    const integrations = STACKS.flatMap((s) => resourcesOf(s, 'aws_apigatewayv2_integration').filter((b) => /aws_lambda_function\.schedule_interview\.invoke_arn/.test(b.body)).map((b) => `${s}/${b.labels[1]}`));
    // infra/ has its own integration and permission for the older GET interviews route (talentflow-interviews.tf); it may not gain one.
    expect.soft(integrations.filter((x) => x.startsWith('talent-flow-infra/')), 'one TalentFlow integration for scheduleInterview, as today').toEqual(['talent-flow-infra/schedule_interview']);
    expect.soft(integrations.filter((x) => x.startsWith('infra/')).length, 'infra/ gains no integration for scheduleInterview').toBeLessThanOrEqual(1);
    const perms = STACKS.flatMap((s) => resourcesOf(s, 'aws_lambda_permission').filter((b) => /aws_lambda_function\.schedule_interview\.function_name/.test(b.body)).map((b) => ({ id: `${s}/${b.labels[1]}`, arn: attributes(b.body).get('source_arn') ?? '' })));
    const tfPerms = perms.filter((p) => p.id.startsWith('talent-flow-infra/'));
    expect.soft(tfPerms.map((p) => p.id), 'one TalentFlow API permission for scheduleInterview, as today').toEqual(['talent-flow-infra/schedule_interview_talent_flow_api']);
    expect.soft(perms.filter((p) => p.id.startsWith('infra/')).length, 'infra/ gains no permission for scheduleInterview').toBeLessThanOrEqual(1);
    expect.soft(/\/\*\/\*"$/.test(tfPerms[0]?.arn ?? ''), 'its source_arn already covers every route of the API (/*/*)').toBe(true);
    const lines = JSON.stringify(policyLines());
    expect.soft(/interview-options|get_interview_options/.test(lines), 'no IAM policy line names the new route').toBe(false);
    for (const stack of STACKS) expect.soft(resourcesOf(stack, 'aws_dynamodb_table_item'), `${stack}: no table data in Terraform (standing line 12)`).toEqual([]);
    const tf = filesOf('talent-flow-infra').map((f) => readFileSync(f, 'utf8')).join('\n');
    const cors = /cors_configuration\s*\{[^}]*allow_headers\s*=\s*\[([^\]]*)\][^}]*allow_methods\s*=\s*\[([^\]]*)\]/.exec(tf);
    expect.soft(!!cors && /"authorization"/.test(cors[1]!) && /"GET"/.test(cors[2]!), 'the API already lets a GET with an Authorization header through (no CORS line needed)').toBe(true);
  });

  test('AC-5 api/openapi.yaml: the new path with a closed InterviewOptions (every key required, label string or null, default_length_minutes optional) and 403, 404, 500; InterviewList gains type_label, still closed, required', ({}, testInfo) => {
    once(testInfo.project.name);
    const d = doc();
    const op = d.paths?.['/v1/candidates/{id}/interview-options']?.get;
    expect(op, 'GET /v1/candidates/{id}/interview-options is described').toBeTruthy();
    expect.soft(Object.keys(op.responses ?? {}).sort(), 'answers 200, 403, 404, 500').toEqual(expect.arrayContaining(['200', '403', '404', '500']));
    expect.soft(op.responses['200']?.content?.['application/json']?.schema?.$ref, '200 is InterviewOptions').toBe('#/components/schemas/InterviewOptions');
    expect.soft(op.security, 'signed in (JWT)').toEqual([{ CognitoJWT: [] }]);
    expect.soft(op['x-tenant'], 'the company comes from the token').toBe('token');
    const s = d.components?.schemas?.['InterviewOptions'];
    expect(s, 'InterviewOptions exists').toBeTruthy();
    expect.soft(s.additionalProperties, 'closed').toBe(false);
    expect.soft(sorted(s.required ?? []), 'every key required').toEqual(ANSWER_KEYS);
    const item = s.properties?.types?.items;
    expect.soft(item?.additionalProperties, 'a type is closed').toBe(false);
    expect.soft(sorted(item?.required ?? []), 'a type requires key and label only').toEqual(['key', 'label']);
    expect.soft([item?.properties?.label?.type, item?.properties?.label?.nullable], 'label: string or null').toEqual(['string', true]);
    expect.soft(item?.properties?.default_length_minutes?.type, 'default_length_minutes: an optional integer').toBe('integer');
    const c = checker(d);
    const good = { types: [{ key: 'A1', label: null }, { key: 'B1', label: 'x', default_length_minutes: 30 }], panel_size: 2, guest_allowed: true, interview_emails: 'OFF', candidate_interview_emails: 'OFF' };
    expect.soft(c.check({ $ref: '#/components/schemas/InterviewOptions' }, good), 'a right answer passes').toEqual([]);
    expect.soft(c.check({ $ref: '#/components/schemas/InterviewOptions' }, { ...good, rules: {} }).length, 'an extra key fails').toBeGreaterThan(0);
    expect.soft(c.check({ $ref: '#/components/schemas/InterviewOptions' }, { ...good, types: [{ key: 'A1', label: null, optional: true }] }).length, 'an extra type key fails').toBeGreaterThan(0);
    const list = d.components?.schemas?.['InterviewList']?.properties?.interviews?.items;
    expect.soft(list?.additionalProperties, 'InterviewList items stay closed').toBe(false);
    expect.soft((list?.required ?? []).includes('type_label'), 'type_label is required').toBe(true);
    expect.soft([list?.properties?.type_label?.type, list?.properties?.type_label?.nullable], 'type_label: string or null').toEqual(['string', true]);
  });

  // ---------------------------------------------------------------- AC-6
  /** Company A: INTERVIEW_TYPES v1 (the candidate `locked` is locked to it) and an active v2. */
  function labelWorld(): Tables {
    let t = withTypes(world(), [
      { key: 'PHONE_SCREEN', label: 'Screening call', optional: false }, { key: 'FINAL', label: 'Final panel', optional: false },
    ]);
    t = withNewVersion(t, A, 'INTERVIEW_TYPES', () => ({
      types: [
        { key: 'PHONE_SCREEN', label: 'Screening call v2', optional: false }, { key: 'TECHNICAL', label: 'Tech deep dive', optional: false },
        { key: 'FINAL', label: 'Final panel v2', optional: false }, { key: 'CULTURE_FIT', label: 'Culture Fit', optional: false },
      ],
      requiredByLevel: { JUNIOR: [], MID: [], SENIOR: [] },
    })).t;
    const ivs = [['PHONE_SCREEN', 1], ['TECHNICAL', 2], ['FINAL', 3], ['CULTURE_FIT', 4], ['BEHAVIORAL', 5], ['CASE_STUDY', 6]] as const;
    return withRows(t, [N.locked, N.mid].flatMap((c) => ivs.map(([type, n]) => ivRow(c, `iv-nh348-${c.slice(10, 14)}-${n}`, type, { panel: [P.p1], at: H(20 + n) }))));
  }
  const labels = (b: any) => Object.fromEntries(((b?.interviews ?? []) as any[]).map((x) => [x.type, x.type_label]));

  test('AC-6 type_label for the Recruiter, the hiring manager and a panel member: the locked version\'s label, else the active one\'s, else null; never a built-in name', ({}, testInfo) => {
    once(testInfo.project.name);
    const t = labelWorld();
    const want = {
      locked: { PHONE_SCREEN: 'Screening call', TECHNICAL: 'Tech deep dive', FINAL: 'Final panel', CULTURE_FIT: null, BEHAVIORAL: null, CASE_STUDY: null },
      mid: { PHONE_SCREEN: 'Screening call v2', TECHNICAL: 'Tech deep dive', FINAL: 'Final panel v2', CULTURE_FIT: null, BEHAVIORAL: null, CASE_STUDY: null },
    };
    for (const [c, w] of [[N.locked, want.locked], [N.mid, want.mid]] as const) {
      for (const who of [WHO.recruiter, WHO.hm, WHO.p1]) {
        const r = read(who, c, t);
        expect(statusOf(r), `${who.name} on ${c}: 200 (${describe(r)})`).toBe(200);
        fitsDoc(ROUTE_READ, r, `${who.name} on ${c}`);
        const b = bodyOf(r) as any;
        expect.soft((b.interviews as any[]).every((x) => 'type_label' in x), `${who.name}: every interview carries type_label`).toBe(true);
        expect.soft(labels(b), `${who.name} on ${c}: locked, then active, then null`).toEqual(w);
      }
    }
  });

  test('AC-6 No company label: the pack\'s copy and company B\'s defaults give null on every interview; the Recruiter and the hiring manager get the same keys; an unreadable types row gives null labels and still 200', ({}, testInfo) => {
    once(testInfo.project.name);
    const pack = withRows(world(), ['PHONE_SCREEN', 'CULTURE_FIT', 'BEHAVIORAL'].map((type, i) => ivRow(N.mid, `iv-nh348-pack-${i}`, type, { panel: [P.p1], at: H(10 + i) })));
    for (const who of [WHO.recruiter, WHO.hm, WHO.p1]) expect.soft(Object.values(labels(bodyOf(read(who, N.mid, pack)))), `${who.name}: the pack's names are null`).toEqual([null, null, null]);
    const keysOf = (who: typeof WHO.recruiter) => sorted(Object.keys(((bodyOf(read(who, N.mid, pack)) as any).interviews ?? [])[0] ?? {}));
    expect.soft(keysOf(WHO.hm), 'the hiring manager gets the Recruiter\'s keys (rec-15d)').toEqual(keysOf(WHO.recruiter).filter((k) => !['candidate_note', 'closed_note'].includes(k)));
    const bee = withRows(withoutSettings(world(), B), [ivRow(N.bee, 'iv-nh348-bee', 'PHONE_SCREEN', { company: B, panel: [] })]);
    expect.soft(labels(bodyOf(read(WHO.recruiterB, N.bee, bee))), 'company B (no rows): null').toEqual({ PHONE_SCREEN: null });
    for (const [label, types] of [['types not a list', 'broken'], ['entries without a key or with a number label', [null, 7, { key: 'PHONE_SCREEN', label: 42 }, { key: 'CULTURE_FIT' }]]] as const) {
      const t = withTypes(pack, types);
      const r = read(WHO.recruiter, N.mid, t);
      expect.soft(statusOf(r), `${label}: still 200 (${describe(r)})`).toBe(200);
      expect.soft(Object.values(labels(bodyOf(r))), `${label}: null labels`).toEqual([null, null, null]);
    }
  });
});

// ================================================================ page (AC-7 to AC-12) and pepla-dev (AC-13)
pageTests();
