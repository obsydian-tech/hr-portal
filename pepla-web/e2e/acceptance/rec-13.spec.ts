import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { REPO, conditionsHold } from './support/rec-14/lambda-harness';
import { answerSchema, checker, operation, readDoc, refName, type Doc } from './support/rec-14/schema';
import { attributes, blocks } from './support/infra-harness';
import { STACKS, filesOf, lambdaNamed, policyLines, resourcesOf, roleResourceOf, valueOf } from './support/rec-04/iam';
import { C, NOT_RECRUITERS, RECRUITERS } from './support/rec-04/callers';
import { bodyOf, describe, isModulesRead, statusOf } from './support/rec-04/world';
import { KINDS } from './support/ten-04/rows';
import {
  A, B, DEP, OFF_LIST_LEVEL, R, R13, ROLES_TABLE, ROUTE, STAGES, SUB, TABLE, X, add, av, awsOf, candidate, candidatesOf, changedRows, close, defaultCriteriaOf, levelsOf, one, open, patch,
  plain, rawRole, roleOf, sagaOf, sagaRaw, withCandidate, world, writesOf, call as run13, type Failure, type Run, type Tables,
  A_CRITERIA, A_LEVELS, DROPPED_CRITERION, DROPPED_LEVEL,
} from './support/rec-13/world';
import { logsOf } from './support/rec-04/roles';

/**
 * REC-13 step A · Change a role: PATCH /v1/roles/{id} on the roles Lambda (Jira NH-258, parent NH-234). Amber.
 * Spec: /mnt/project-files/onboarding-cards/specs/REC-13.md (rules 1 to 9, AC-1 to AC-8; checked twice, REC-13-spec-check.md).
 * Notes: cards/rec-13.md. Review page: onboarding-cards/rec-13/REC-13-tests-for-review.md (the bar).
 *
 * Child locks that carry this step: rec-14.2.1 (rec-14.2 AC-5 counts four routes below /v1/roles/) and ten-04.11 (the company walk's
 * `role` id kind). Step B (the attach script) is its own lock, rec-13b.
 *
 * The Lambda tests run the real handlers (manageRoles, createCandidate, getCandidates) and the real shared files, each call in a fresh
 * Node process, against REC-14's fake AWS over REC-14 step B's world with three more roles (support/rec-13/world.ts). AC-7 reads Terraform,
 * api/openapi.yaml and the walk's files as text and runs the route check script. AC-8 runs on pepla-dev only (@pepla-dev); its clean-up line
 * in reset-dev-rec04.py is read as text in the no-backend run. Nothing calls AWS, a model, or sends an email: the fake records every call,
 * and the dev candidate's address is a robot address.
 *
 * Pinned by the test writer where the spec is silent (each is in cards/rec-13.md, D-T-13.1 to D-T-13.9).
 */

const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS or reads files.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};
const FORBIDDEN = { error: 'Forbidden' };
const NOT_FOUND = { error: 'Not found' };
const conflict = (code: string) => ({ error: 'Conflict', code });
const bad = (code: string, field?: string) => ({ error: 'Bad request', code, ...(field ? { field } : {}) });
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const answer = (r: Run) => [statusOf(r), bodyOf(r)];
/** The fields of a role row that a change never touches (rule 5). */
const FIXED = ['pk', 'sk', 'role_id', 'tenant_id', 'opened_at', 'opened_by', 'status', 'legacy'];
/** A good POST /v1/roles body (the open route) to compare a field's refusal with. */
const GOOD_OPEN = { job_title: 'Night dispatcher', department_id: DEP.opsA.id, level: 'MID', hiring_manager_id: SUB.hmA };

/** Nothing written: no write call, and no row of any table is different (the role row byte for byte). */
function nothingWritten(label: string, before: Tables, r: Run, roleId?: string) {
  expect.soft(writesOf(r).map((c: any) => `${c.service} ${c.op} ${c.table ?? ''}`), `${label}: no write call`).toEqual([]);
  expect.soft(changedRows(before, r.tables), `${label}: no row of any table is different`).toEqual([]);
  if (roleId) expect.soft(JSON.stringify(rawRole(r.tables, roleId)), `${label}: the role row is byte for byte as before`).toBe(JSON.stringify(rawRole(before, roleId)));
}
/** A 200 change: the answer is GET /v1/roles/{id}'s, the row is changed only where asked, plus who and when. */
function changed(label: string, before: Tables, r: Run, id: string, want: Record<string, unknown>, t0: number) {
  expect(statusOf(r), `${label}: 200 (${describe(r)})`).toBe(200);
  const got = bodyOf(r) ?? {};
  const read = one(C.recruiter, id, r.tables);
  expect.soft(got, `${label}: the answer is what GET /v1/roles/{id} then reads`).toEqual(bodyOf(read));
  for (const k of ['candidate_count', 'overdue_count', 'due_soon_count']) expect.soft(typeof got[k], `${label}: the answer has ${k}`).toBe('number');
  const was = roleOf(before, id);
  const now = roleOf(r.tables, id);
  for (const [k, v] of Object.entries(want)) {
    expect.soft(now[k], `${label}: stored ${k}`).toEqual(v);
    expect.soft(got[k], `${label}: answered ${k}`).toEqual(v);
  }
  for (const k of FIXED) expect.soft(now[k], `${label}: ${k} does not change`).toEqual(was[k]);
  const untouched = Object.keys(was).filter((k) => !(k in want) && !FIXED.includes(k) && k !== 'updated_at' && k !== 'updated_by');
  for (const k of untouched) expect.soft(now[k], `${label}: ${k} (not sent) does not change`).toEqual(was[k]);
  expect.soft(Object.keys(now).filter((k) => !(k in was) && !(k in want)).sort(), `${label}: the only new fields are updated_at and updated_by`).toEqual(['updated_at', 'updated_by'].filter((k) => !(k in was)));
  expect.soft(String(now['updated_at']), `${label}: updated_at is a time`).toMatch(ISO);
  const at = Date.parse(String(now['updated_at']));
  expect.soft(at >= t0 - 1000 && at <= Date.now() + 1000, `${label}: updated_at is now (${now['updated_at']})`).toBe(true);
  expect.soft(now['updated_by'], `${label}: updated_by is the caller's person id`).toBe(SUB.recA);
}

/** What POST /v1/roles (openRole's own checks) answers for this field in an otherwise good body. */
const openAnswer = (t: Tables, field: string, value: unknown) => answer(open(C.recruiter, { ...GOOD_OPEN, [field]: value }, t));

let docCache: Doc | undefined;
const doc = () => (docCache ??= readDoc());
const misfit = (route: string, r: Run): string[] => {
  const s = statusOf(r);
  if (s === undefined) return [`no answer (${describe(r)})`];
  return checker(doc()).check(answerSchema(doc(), route, s), bodyOf(r)).map((p) => `${route} ${s}: ${p}`);
};

/** JavaScript with comments blanked out; strings kept (as rec-04.spec.ts). */
function stripJs(src: string): string {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    const two = src.slice(i, i + 2);
    if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      while (j < src.length && src[j] !== c) j += src[j] === '\\' ? 2 : 1;
      out += src.slice(i, j + 1);
      i = j + 1;
    } else if (two === '//') {
      while (i < src.length && src[i] !== '\n') { out += ' '; i++; }
    } else if (two === '/*') {
      const end = src.indexOf('*/', i + 2);
      const stop = end < 0 ? src.length : end + 2;
      out += src.slice(i, stop).replace(/[^\n]/g, ' ');
      i = stop;
    } else { out += c; i++; }
  }
  return out;
}
const code = (p: string) => (existsSync(p) ? stripJs(readFileSync(p, 'utf8')) : '');
const LAMBDA = join(REPO, 'lambda');

// ---------------------------------------------------------------- tests

test.describe('REC-13 step A · Change a role', () => {
  test('Control: the world is good: today\'s role routes answer, the three new roles are there, the legacy level is off A\'s list, B cannot read A', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(3 * 60_000);
    const t = world();
    for (const id of [R13.empty, R13.legacy, R13.lock, R.fleet, R.closed]) expect.soft(statusOf(one(C.recruiter, id, t)), `A's Recruiter reads ${id}`).toBe(200);
    expect.soft(statusOf(one(C.recruiterB, R13.empty, t)), 'B cannot read A\'s role').toBe(404);
    expect.soft(statusOf(one(C.recruiterB, R.b, t)), 'B reads its own role').toBe(200);
    const levels = levelsOf(t, A);
    expect.soft(levels, 'A\'s levels hold MID and SENIOR').toEqual(expect.arrayContaining(['MID', 'SENIOR']));
    expect.soft(levels, `${OFF_LIST_LEVEL} is not one of A's levels`).not.toContain(OFF_LIST_LEVEL);
    expect.soft(levels, 'TRAINEE is not one of A\'s levels').not.toContain('TRAINEE');
    // Lock check round 1 (1): A's own settings are not the built-in defaults.
    expect.soft(levels, 'A\'s own levels: MID, SENIOR, LEAD (no JUNIOR)').toEqual(A_LEVELS.map((l) => l.key));
    expect.soft(defaultCriteriaOf(t, A), 'A\'s own default criteria').toEqual(A_CRITERIA);
    expect.soft(answer(open(C.recruiter, { ...GOOD_OPEN, level: 'LEAD' }, t))[0], 'opening a role at A\'s own level LEAD works today').toBe(201);
    expect.soft(answer(open(C.recruiter, { ...GOOD_OPEN, level: DROPPED_LEVEL }, t)), `opening a role at ${DROPPED_LEVEL} (a built-in level A dropped) is refused today`).toEqual([400, bad('INVALID_FIELD', 'level')]);
    expect.soft(bodyOf(one(C.recruiter, R13.empty, t))?.candidate_count, 'Route planner has no candidate').toBe(0);
    expect.soft(bodyOf(one(C.recruiter, R.warehouse, t))?.candidate_count, 'Warehouse supervisor has two open candidates').toBe(2);
  });

  // ---------------------------------------------------------------- AC-1

  test('AC-1 Change each field: title, department (id and current name), criteria (text and { key, label }), panel size, hiring manager, and level on a role with no candidate; one at a time and all at once', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(6 * 60_000);
    const t = world();
    const levels = levelsOf(t, A);
    const newLevel = levels.includes('SENIOR') ? 'SENIOR' : levels.find((l) => l !== 'MID')!;
    const d0 = defaultCriteriaOf(t, A)[0]!;
    // Criteria are stored exactly as POST /v1/roles stores the same list (one check, rule 2).
    const asOpened = (criteria: unknown) => {
      const r = open(C.recruiter, { ...GOOD_OPEN, criteria }, t);
      expect(statusOf(r), `POST /v1/roles takes the same criteria (${describe(r)})`).toBe(201);
      return bodyOf(r).criteria;
    };
    const textCriteria = [d0.key, 'Safety first'];
    const objectCriteria = [{ key: 'driving', label: 'Driving' }, { key: 'maps', label: ' Maps ' }];
    const cases: [string, Record<string, unknown>, Record<string, unknown>][] = [
      ['title', { job_title: 'Route planner lead' }, { job_title: 'Route planner lead' }],
      ['title of 120 characters', { job_title: 'T'.repeat(120) }, { job_title: 'T'.repeat(120) }],
      ['department', { department_id: DEP.finA.id }, { department_id: DEP.finA.id, department: 'Finance' }],
      ['department written in lower case', { department_id: DEP.aviationA.id }, { department_id: DEP.aviationA.id, department: 'aviation' }],
      ['criteria as text', { criteria: textCriteria }, { criteria: asOpened(textCriteria) }],
      ['criteria as { key, label }', { criteria: objectCriteria }, { criteria: asOpened(objectCriteria) }],
      ['panel size', { panel_size: 5 }, { panel_size: 5 }],
      ['panel size 1 and 12', { panel_size: 12 }, { panel_size: 12 }],
      ['hiring manager', { hiring_manager_id: X.zodwa }, { hiring_manager_id: X.zodwa }],
      ['level (no candidate)', { level: newLevel }, { level: newLevel }],
      ['level LEAD, one of A\'s own levels and not a built-in one', { level: 'LEAD' }, { level: 'LEAD' }],
      ['criteria by A\'s own default keys take A\'s labels', { criteria: ['safety', 'teamwork'] }, { criteria: [A_CRITERIA[0], A_CRITERIA[2]] }],
      [`criteria "${DROPPED_CRITERION}" (a built-in key A does not have) is a new criterion, not the built-in Technical`, { criteria: [DROPPED_CRITERION] }, { criteria: [{ key: DROPPED_CRITERION, label: DROPPED_CRITERION }] }],
      ['every field at once', { job_title: 'Depot lead', department_id: DEP.pplA.id, level: newLevel, criteria: textCriteria, panel_size: 4, hiring_manager_id: X.thabo },
        { job_title: 'Depot lead', department_id: DEP.pplA.id, department: 'People', level: newLevel, criteria: asOpened(textCriteria), panel_size: 4, hiring_manager_id: X.thabo }],
    ];
    expect.soft(asOpened(textCriteria)[0], 'a default criterion\'s key keeps its default label').toEqual(d0);
    expect.soft(d0, 'that default is A\'s own').toEqual(A_CRITERIA[0]);
    expect.soft(asOpened(['safety', 'teamwork']), 'POST /v1/roles stores A\'s own labels the same way').toEqual([A_CRITERIA[0], A_CRITERIA[2]]);
    expect.soft(asOpened([DROPPED_CRITERION]), `POST /v1/roles stores "${DROPPED_CRITERION}" the same way`).toEqual([{ key: DROPPED_CRITERION, label: DROPPED_CRITERION }]);
    for (const [label, body, want] of cases) {
      const t0 = Date.now();
      const r = patch(C.recruiter, R13.empty, body, t);
      changed(label, t, r, R13.empty, want, t0);
    }
    const p1 = patch(C.recruiter, R13.empty, { panel_size: 1 }, t);
    changed('panel size 1', t, p1, R13.empty, { panel_size: 1 }, Date.now() - 60_000);
    // A changed role reads the same in the list.
    const r = patch(C.recruiter, R13.empty, { job_title: 'Depot lead' }, t);
    const listed = (bodyOf(call(r.tables, 'list')).roles ?? []).find((x: any) => x.role_id === R13.empty);
    expect.soft(listed?.job_title, 'GET /v1/roles shows the new title').toBe('Depot lead');
    // A repeat gives the same role (no request key, D-13.4).
    const again = patch(C.recruiter, R13.empty, { job_title: 'Depot lead' }, r.tables);
    expect.soft(statusOf(again), 'the same change again: 200').toBe(200);
    const { updated_at: _a, ...first } = roleOf(r.tables, R13.empty);
    const { updated_at: _b, ...second } = roleOf(again.tables, R13.empty);
    expect.soft(second, 'the same change again leaves the same role').toEqual(first);
  });

  // ---------------------------------------------------------------- AC-2

  test('AC-2 Bad input writes nothing: every field check is POST /v1/roles\'s own, other keys are INVALID_FIELD with the key, a body with none of the six is INVALID_BODY', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(10 * 60_000);
    const t = world();
    const eleven = Array.from({ length: 11 }, (_, i) => `Criterion ${i + 1}`);
    // Field checks: [field, value, expected]. Each must also be what POST /v1/roles answers for the same value (the same function).
    const fields: [string, unknown, ReturnType<typeof bad>][] = [
      ['job_title', '', bad('INVALID_FIELD', 'job_title')], ['job_title', '   ', bad('INVALID_FIELD', 'job_title')], ['job_title', 'x'.repeat(121), bad('INVALID_FIELD', 'job_title')],
      ['job_title', null, bad('INVALID_FIELD', 'job_title')], ['job_title', 7, bad('INVALID_FIELD', 'job_title')],
      ['department_id', 'dep_01REC13ZZ999999999999999999', bad('INVALID_DEPARTMENT')], ['department_id', DEP.storesA.id, bad('INVALID_DEPARTMENT')],
      ['department_id', DEP.engB.id, bad('INVALID_DEPARTMENT')], ['department_id', '', bad('INVALID_DEPARTMENT')], ['department_id', 5, bad('INVALID_DEPARTMENT')], ['department_id', null, bad('INVALID_DEPARTMENT')],
      ['level', DROPPED_LEVEL, bad('INVALID_FIELD', 'level')], ['level', 'PRINCIPAL', bad('INVALID_FIELD', 'level')], ['level', 'senior', bad('INVALID_FIELD', 'level')], ['level', 3, bad('INVALID_FIELD', 'level')], ['level', null, bad('INVALID_FIELD', 'level')],
      ['criteria', [], bad('INVALID_FIELD', 'criteria')], ['criteria', eleven, bad('INVALID_FIELD', 'criteria')], ['criteria', [{ key: 'a', label: 'x'.repeat(61) }], bad('INVALID_FIELD', 'criteria')],
      ['criteria', [{ key: 'a', label: 'A' }, { key: 'a', label: 'B' }], bad('INVALID_FIELD', 'criteria')], ['criteria', 'Technical', bad('INVALID_FIELD', 'criteria')],
      ['criteria', [{ key: '', label: 'A' }], bad('INVALID_FIELD', 'criteria')], ['criteria', [5], bad('INVALID_FIELD', 'criteria')], ['criteria', [{ key: 'a', label: '  ' }], bad('INVALID_FIELD', 'criteria')],
      ['panel_size', 0, bad('INVALID_FIELD', 'panel_size')], ['panel_size', 13, bad('INVALID_FIELD', 'panel_size')], ['panel_size', 2.5, bad('INVALID_FIELD', 'panel_size')],
      ['panel_size', '3', bad('INVALID_FIELD', 'panel_size')], ['panel_size', null, bad('INVALID_FIELD', 'panel_size')],
      ['hiring_manager_id', SUB.hmB, bad('INVALID_HIRING_MANAGER')], ['hiring_manager_id', X.twoB, bad('INVALID_HIRING_MANAGER')], ['hiring_manager_id', X.hrOnly, bad('INVALID_HIRING_MANAGER')],
      ['hiring_manager_id', 'sub-employee-a', bad('INVALID_HIRING_MANAGER')], ['hiring_manager_id', 'sub-made-up-person', bad('INVALID_HIRING_MANAGER')], ['hiring_manager_id', '', bad('INVALID_HIRING_MANAGER')],
      ['hiring_manager_id', null, bad('INVALID_HIRING_MANAGER')],
    ];
    for (const [field, value, want] of fields) {
      const label = `${field} ${JSON.stringify(value).slice(0, 40)}`;
      const r = patch(C.recruiter, R13.empty, { [field]: value }, t);
      expect.soft(answer(r), `${label}: 400 with the code and field of rule 2`).toEqual([400, want]);
      expect.soft(answer(r), `${label}: the same answer as POST /v1/roles (openRole's own check)`).toEqual(openAnswer(t, field, value));
      nothingWritten(label, t, r, R13.empty);
    }
    // A good field next to a bad one: still nothing written.
    const mixed = patch(C.recruiter, R13.empty, { job_title: 'A fine title', level: 'PRINCIPAL' }, t);
    expect.soft(answer(mixed), 'a good title with a bad level: 400 level').toEqual([400, bad('INVALID_FIELD', 'level')]);
    nothingWritten('a good title with a bad level', t, mixed, R13.empty);
    // Any key outside the six: INVALID_FIELD naming that key, even next to a good one.
    const others: [string, unknown][] = [
      ['department', 'Finance'], ['status', 'CLOSED'], ['tenant_id', B], ['legacy', true], ['role_id', R13.lock], ['opened_by', SUB.recB], ['opened_at', '2020-01-01T00:00:00.000Z'],
      ['closed_at', '2026-11-30T08:00:00.000Z'], ['updated_by', SUB.recB], ['pk', `TENANT#${B}`], ['candidate_count', 0], ['jobTitle', 'Camel case'],
    ];
    for (const [key, value] of others) {
      for (const body of [{ [key]: value }, { job_title: 'A fine title', [key]: value }]) {
        const r = patch(C.recruiter, R13.empty, body, t);
        expect.soft(answer(r), `${JSON.stringify(body)}: 400 INVALID_FIELD ${key}`).toEqual([400, bad('INVALID_FIELD', key)]);
        nothingWritten(JSON.stringify(body), t, r, R13.empty);
      }
    }
    // Not a JSON object, or none of the six keys: INVALID_BODY.
    const bodies: [string, unknown][] = [['{}', {}], ['a list', []], ['a list of a good body', [{ job_title: 'x' }]], ['text that is not JSON', 'job_title=Depot lead'], ['"null"', 'null'],
      ['a JSON string', '"Depot lead"'], ['a number', '42'], ['no body', undefined]];
    for (const [label, body] of bodies) {
      const r = patch(C.recruiter, R13.empty, body, t);
      expect.soft(answer(r), `${label}: 400 INVALID_BODY`).toEqual([400, bad('INVALID_BODY')]);
      nothingWritten(label, t, r, R13.empty);
    }
    // 400 comes before 404 and 409 (rule 4): a bad body on a made-up id, a closed role and a role with candidates.
    for (const [label, id] of [['a made-up id', R13.none], ['a closed role', R.closed], ['a role with candidates', R.fleet]] as const) {
      const r = patch(C.recruiter, id, { job_title: '' }, t);
      expect.soft(answer(r), `a blank title on ${label}: 400 first`).toEqual([400, bad('INVALID_FIELD', 'job_title')]);
      nothingWritten(`a blank title on ${label}`, t, r);
    }
  });

  // ---------------------------------------------------------------- AC-3

  test('AC-3 The level locks with the first candidate in any stage (Hired and Not hired too); the same level with another change and other fields still change; a legacy role keeps its off-list level', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(12 * 60_000);
    const base = world();
    const other = levelsOf(base, A).includes('SENIOR') ? 'SENIOR' : levelsOf(base, A).find((l) => l !== 'MID')!;
    for (const s of STAGES) {
      const t = withCandidate(base, candidate(A, R13.lock, s.extra));
      const label = `one candidate in ${s.label}`;
      const refused = patch(C.recruiter, R13.lock, { level: other }, t);
      expect.soft(answer(refused), `${label}: a different level is 409 LEVEL_LOCKED`).toEqual([409, conflict('LEVEL_LOCKED')]);
      nothingWritten(`${label}, level`, t, refused, R13.lock);
      const refusedWithMore = patch(C.recruiter, R13.lock, { level: other, job_title: 'Yard marshal lead' }, t);
      expect.soft(answer(refusedWithMore), `${label}: a different level next to a title is 409 LEVEL_LOCKED`).toEqual([409, conflict('LEVEL_LOCKED')]);
      nothingWritten(`${label}, level and title`, t, refusedWithMore, R13.lock);
      changed(`${label}: the same level with a new title`, t, patch(C.recruiter, R13.lock, { level: 'MID', job_title: 'Yard marshal lead' }, t), R13.lock, { level: 'MID', job_title: 'Yard marshal lead' }, Date.now() - 60_000);
      changed(`${label}: panel size and hiring manager`, t, patch(C.recruiter, R13.lock, { panel_size: 4, hiring_manager_id: X.thabo }, t), R13.lock, { panel_size: 4, hiring_manager_id: X.thabo }, Date.now() - 60_000);
    }
    // Through the real add route (REC-15 step B).
    const added = add(C.recruiter, R13.lock, base);
    expect(statusOf(added), `a candidate is added to Yard marshal (${describe(added)})`).toBe(201);
    const afterAdd = patch(C.recruiter, R13.lock, { level: other }, added.tables);
    expect.soft(answer(afterAdd), 'after a real add: a different level is 409 LEVEL_LOCKED').toEqual([409, conflict('LEVEL_LOCKED')]);
    nothingWritten('after a real add', added.tables, afterAdd, R13.lock);
    // Another company's row that carries this role's id is not this role's candidate.
    const stray = withCandidate(base, candidate(B, R13.lock, { currentStage: 'APPLIED' }));
    changed('a company B row carrying the role id does not lock the level', stray, patch(C.recruiter, R13.lock, { level: other }, stray), R13.lock, { level: other }, Date.now() - 60_000);

    // A legacy role whose level is not on the company's list (rule 2 exception).
    changed('legacy: the same off-list level with a new title', base, patch(C.recruiter, R13.legacy, { level: OFF_LIST_LEVEL, job_title: 'Depot driver' }, base), R13.legacy,
      { level: OFF_LIST_LEVEL, job_title: 'Depot driver' }, Date.now() - 60_000);
    const offList = patch(C.recruiter, R13.legacy, { level: 'TRAINEE' }, base);
    expect.soft(answer(offList), 'legacy, no candidate: another off-list level is 400 INVALID_FIELD level').toEqual([400, bad('INVALID_FIELD', 'level')]);
    nothingWritten('legacy, another off-list level', base, offList, R13.legacy);
    changed('legacy, no candidate: a level from the list', base, patch(C.recruiter, R13.legacy, { level: other }, base), R13.legacy, { level: other }, Date.now() - 60_000);
    const legacyWith = withCandidate(base, candidate(A, R13.legacy, { currentStage: 'HIRED', positionLevel: OFF_LIST_LEVEL }));
    changed('legacy with a candidate: the same off-list level with a new title', legacyWith, patch(C.recruiter, R13.legacy, { level: OFF_LIST_LEVEL, job_title: 'Depot driver' }, legacyWith), R13.legacy,
      { level: OFF_LIST_LEVEL, job_title: 'Depot driver' }, Date.now() - 60_000);
    const lockedLegacy = patch(C.recruiter, R13.legacy, { level: other }, legacyWith);
    expect.soft(answer(lockedLegacy), 'legacy with a candidate: a list level is 409 LEVEL_LOCKED').toEqual([409, conflict('LEVEL_LOCKED')]);
    nothingWritten('legacy with a candidate, a list level', legacyWith, lockedLegacy, R13.legacy);
    const offListWith = patch(C.recruiter, R13.legacy, { level: 'TRAINEE' }, legacyWith);
    expect.soft(answer(offListWith), 'legacy with a candidate: another off-list level is 400 first (400 before 409)').toEqual([400, bad('INVALID_FIELD', 'level')]);
    nothingWritten('legacy with a candidate, another off-list level', legacyWith, offListWith, R13.legacy);
  });

  // ---------------------------------------------------------------- AC-4

  test('AC-4 A closed role cannot change: 409 ROLE_CLOSED before the level lock, nothing written; a close that lands between the read and the write also ends in 409 ROLE_CLOSED', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(5 * 60_000);
    const t = world();
    const other = levelsOf(t, A).includes('SENIOR') ? 'SENIOR' : levelsOf(t, A).find((l) => l !== 'MID')!;
    for (const body of [{ job_title: 'Reopened till' }, { level: other }, { panel_size: 4 }, { hiring_manager_id: X.zodwa }, { department_id: DEP.finA.id }, { job_title: 'x', level: other, criteria: ['Speed'], panel_size: 2, hiring_manager_id: X.zodwa, department_id: DEP.finA.id }]) {
      const r = patch(C.recruiter, R.closed, body, t);
      expect.soft(answer(r), `Old till role (closed, one Hired): ${JSON.stringify(body)} is 409 ROLE_CLOSED`).toEqual([409, conflict('ROLE_CLOSED')]);
      nothingWritten(`closed: ${JSON.stringify(body)}`, t, r, R.closed);
    }
    // Closed through the route, then changed.
    const closed = close(C.recruiter, R13.empty, t);
    expect(answer(closed)[0], `Route planner closes (${describe(closed)})`).toBe(200);
    const late = patch(C.recruiter, R13.empty, { job_title: 'Too late' }, closed.tables);
    expect.soft(answer(late), 'after close: 409 ROLE_CLOSED').toEqual([409, conflict('ROLE_CLOSED')]);
    nothingWritten('after close', closed.tables, late, R13.empty);
    // The race: the row is closed by someone else after the route read it and before its write.
    const closedAt = '2026-11-30T10:00:00.000Z';
    const raced = patch(C.recruiter, R13.empty, { job_title: 'Raced title', panel_size: 6 }, t, {
      flipOnUpdate: { table: ROLES_TABLE, set: av({ status: 'CLOSED', closed_at: closedAt, closed_by: SUB.recB }) as any },
    });
    expect.soft(answer(raced), 'a close between the read and the write: 409 ROLE_CLOSED').toEqual([409, conflict('ROLE_CLOSED')]);
    const after = roleOf(raced.tables, R13.empty);
    expect.soft([after['status'], after['closed_at'], after['job_title'], after['panel_size'], after['updated_at']], 'the role is as the close left it, not changed').toEqual(['CLOSED', closedAt, 'Route planner', 3, undefined]);
    expect.soft(awsOf(raced).filter((c: any) => c.op === 'PutItem' && c.table === ROLES_TABLE).length, 'no PutItem over the role row').toBe(0);
  });

  // ---------------------------------------------------------------- AC-5

  test('AC-5 Who may change: Recruiters only, refused before any AWS call; Recruitment off is refused as the other role routes; B, a made-up id and an empty id get one identical 404; the company never comes from the request', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(12 * 60_000);
    const t = world();
    const body = { job_title: 'Walk B' };
    for (const who of [C.hmC1, C.hmOther, C.employee, ...NOT_RECRUITERS]) {
      const r = patch(who, R13.empty, body, t);
      expect.soft(answer(r), `${who.name}: 403`).toEqual([403, FORBIDDEN]);
      expect.soft(awsOf(r).map((c: any) => `${c.service} ${c.op}`), `${who.name}: refused before any AWS call`).toEqual([]);
      nothingWritten(who.name, t, r, R13.empty);
    }
    for (const who of RECRUITERS) {
      const r = patch(who, R13.empty, body, t);
      expect.soft(statusOf(r), `${who.name} is a Recruiter: 200 (${describe(r)})`).toBe(200);
    }
    const none = patch(C.recruiterNoCompany, R13.empty, body, t);
    expect.soft(answer(none), 'a Recruiter with no company: 403').toEqual([403, FORBIDDEN]);
    expect.soft(awsOf(none).length, 'with no AWS call').toBe(0);
    const offD = patch(C.recruiterD, R13.empty, body, t);
    const offRead = call(t, 'one', C.recruiterD);
    expect.soft(answer(offD), 'Recruitment off (company D): 403, as GET /v1/roles/{id} answers it').toEqual(answer(offRead));
    expect.soft(answer(offD), 'which is 403 Forbidden').toEqual([403, FORBIDDEN]);
    expect.soft(awsOf(offD).every(isModulesRead), 'it reads only the company\'s modules').toBe(true);
    nothingWritten('Recruitment off', t, offD);

    // Another company's role, a made-up id and an empty id: one identical 404, nothing written, A's role as it was.
    const asB = patch(C.recruiterB, R13.empty, body, t);
    const madeUp = patch(C.recruiter, R13.none, body, t);
    const empty = patch(C.recruiter, '', body, t);
    for (const [label, r] of [['B\'s Recruiter on A\'s role', asB], ['a made-up id', madeUp], ['an empty id', empty]] as const) {
      expect.soft(answer(r), `${label}: 404`).toEqual([404, NOT_FOUND]);
      nothingWritten(label, t, r, R13.empty);
    }
    expect.soft(asB.response?.body, 'B\'s answer is the made-up id\'s, byte for byte').toBe(madeUp.response?.body);
    expect.soft(patch(C.recruiterB, R.fleet, body, t).response?.body, 'B on A\'s Fleet controller: the same answer').toBe(madeUp.response?.body);
    // B's caller sending the off-list level A's legacy role holds gets what a made-up id gets (the role is read with B's own company key).
    const bLegacy = patch(C.recruiterB, R13.legacy, { level: OFF_LIST_LEVEL, job_title: 'x' }, t);
    const madeUpLegacy = patch(C.recruiterB, R13.none, { level: OFF_LIST_LEVEL, job_title: 'x' }, t);
    expect.soft(answer(bLegacy), 'B sending A\'s legacy level to A\'s legacy role: the same as to a made-up id').toEqual(answer(madeUpLegacy));
    nothingWritten('B with A\'s legacy level', t, bLegacy, R13.legacy);
    // The company never comes from the request: headers, query or claims that name A change nothing for B.
    const named = patch(C.recruiterB, R13.empty, body, t, {
      headers: { 'x-tenant-id': A, 'tenant-id': A, 'x-company-id': A, tenant_id: A }, query: { tenant_id: A, tenantId: A, company: A },
    });
    expect.soft(answer(named), 'B naming A in headers and query: 404').toEqual([404, NOT_FOUND]);
    nothingWritten('B naming A', t, named, R13.empty);
    const aNamingB = patch(C.recruiter, R13.empty, body, t, { headers: { 'x-tenant-id': B, tenant_id: B }, query: { tenant_id: B } });
    expect.soft(statusOf(aNamingB), 'A naming B in headers and query still changes A\'s role (the sign-in decides)').toBe(200);
    expect.soft(roleOf(aNamingB.tables, R13.empty)['job_title'], 'A\'s role has the new title').toBe('Walk B');
    expect.soft(roleOf(aNamingB.tables, R.b)['job_title'], 'B\'s role is untouched').toBe(roleOf(t, R.b)['job_title']);
    const bBody = patch(C.recruiterB, R13.empty, { ...body, tenant_id: A }, t);
    expect.soft(answer(bBody), 'B naming A in the body: 400 INVALID_FIELD tenant_id').toEqual([400, bad('INVALID_FIELD', 'tenant_id')]);
    nothingWritten('B naming A in the body', t, bBody);
    // B changes its own role.
    const own = patch(C.recruiterB, R.b, { job_title: 'Dispatch lead two' }, t);
    expect.soft(statusOf(own), `B's Recruiter changes B's own role (${describe(own)})`).toBe(200);
    expect.soft(changedRows(t, own.tables), 'only B\'s role row changes').toEqual([`${ROLES_TABLE} TENANT#${B} ROLE#${R.b}`]);
  });

  // ---------------------------------------------------------------- AC-6

  test('AC-6 Nothing else is written: one UpdateItem on the role row with the open-and-own-company condition; later candidates copy the new values, earlier ones keep theirs, lists show the new title', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(6 * 60_000);
    const t = world();
    const levels = levelsOf(t, A);
    const newLevel = levels.includes('SENIOR') ? 'SENIOR' : levels.find((l) => l !== 'MID')!;
    const all = { job_title: 'Depot lead', department_id: DEP.pplA.id, level: newLevel, criteria: ['Speed', 'Care'], panel_size: 4, hiring_manager_id: X.thabo };
    const r = patch(C.recruiter, R13.empty, all, t);
    expect(statusOf(r), `every field changes (${describe(r)})`).toBe(200);
    const w = writesOf(r);
    expect.soft(w.map((c: any) => `${c.service} ${c.op} ${c.table ?? ''}`), 'exactly one write: an UpdateItem on the roles table').toEqual([`dynamodb UpdateItem ${ROLES_TABLE}`]);
    const input = w[0]?.input ?? {};
    expect.soft(plain(input.Key ?? {}), 'on the role row').toEqual({ pk: `TENANT#${A}`, sk: `ROLE#${R13.empty}` });
    expect.soft(typeof input.ConditionExpression, 'with a condition').toBe('string');
    const stored = rawRole(t, R13.empty)!;
    const asIf = (extra: Record<string, unknown>) => ({ ...stored, ...av(extra as any) });
    const holds = input.ConditionExpression ? conditionsHold([
      { expr: input.ConditionExpression, names: input.ExpressionAttributeNames, values: input.ExpressionAttributeValues, row: stored },
      { expr: input.ConditionExpression, names: input.ExpressionAttributeNames, values: input.ExpressionAttributeValues, row: asIf({ status: 'CLOSED' }) },
      { expr: input.ConditionExpression, names: input.ExpressionAttributeNames, values: input.ExpressionAttributeValues, row: asIf({ tenant_id: B }) },
      { expr: input.ConditionExpression, names: input.ExpressionAttributeNames, values: input.ExpressionAttributeValues, row: {} },
    ]) : [];
    expect.soft(holds, 'the condition holds for the open row of the caller\'s company, and fails for a closed row, another company\'s row and no row').toEqual([true, false, false, false]);
    expect.soft(changedRows(t, r.tables), 'only the role row is different').toEqual([`${ROLES_TABLE} TENANT#${A} ROLE#${R13.empty}`]);
    expect.soft(awsOf(r).filter((c: any) => c.service !== 'dynamodb' && c.service !== 'cognito-idp' && c.service !== 'cognito').map((c: any) => `${c.service} ${c.op}`), 'no event, queue, email or other service').toEqual([]);

    // A candidate added afterwards copies the new values.
    const later = add(C.recruiter, R13.empty, r.tables, 'Later');
    expect(statusOf(later), `a candidate is added afterwards (${describe(later)})`).toBe(201);
    const s = sagaOf(later.tables, bodyOf(later).candidateId) ?? {};
    const role = roleOf(r.tables, R13.empty);
    expect.soft([s['positionTitle'], s['positionLevel'], s['department_id'], s['department'], s['hiringManagerId'], s['criteria']], 'it copies the new title, level, department, hiring manager and criteria')
      .toEqual(['Depot lead', newLevel, DEP.pplA.id, 'People', X.thabo, role['criteria']]);

    // Warehouse supervisor has two open candidates of hm2A: a change keeps their rows; the list shows the new title for every row.
    const wh = patch(C.recruiter, R.warehouse, { job_title: 'Warehouse lead', hiring_manager_id: X.adaeze, department_id: DEP.fleetA.id, criteria: ['Stock control'] }, t);
    expect(statusOf(wh), `Warehouse supervisor changes (${describe(wh)})`).toBe(200);
    for (const k of ['CAND-04REC04WAREHOUSE1AAAAA1', 'CAND-04REC04WAREHOUSE2AAAAA1']) {
      expect.soft(JSON.stringify(sagaRaw(wh.tables, k)), `${k}: the candidate row is byte for byte as before`).toBe(JSON.stringify(sagaRaw(t, k)));
    }
    expect.soft(changedRows(t, wh.tables), 'only the role row is different').toEqual([`${ROLES_TABLE} TENANT#${A} ROLE#${R.warehouse}`]);
    const newer = add(C.recruiter, R.warehouse, wh.tables, 'Newer');
    expect(statusOf(newer), `a candidate is added to Warehouse lead (${describe(newer)})`).toBe(201);
    const ns = sagaOf(newer.tables, bodyOf(newer).candidateId) ?? {};
    expect.soft([ns['positionTitle'], ns['hiringManagerId'], ns['department']], 'the new one has the new title, hiring manager and department').toEqual(['Warehouse lead', X.adaeze, 'Fleet']);
    expect.soft(sagaOf(newer.tables, 'CAND-04REC04WAREHOUSE1AAAAA1')?.['positionTitle'], 'an older one keeps its stored title').toBe(sagaOf(t, 'CAND-04REC04WAREHOUSE1AAAAA1')?.['positionTitle']);
    const listed = candidatesOf(C.recruiter, R.warehouse, newer.tables);
    expect(statusOf(listed), `the role's candidates list (${describe(listed)})`).toBe(200);
    const rows = (bodyOf(listed).candidates ?? []) as any[];
    expect.soft(rows.length, 'three candidates').toBe(3);
    expect.soft(rows.map((x) => x.role_title), 'every row shows the new title').toEqual(rows.map(() => 'Warehouse lead'));
    expect.soft(rows.map((x) => [x.name.split(' ')[1] ?? x.name, x.hiring_manager_id]).sort(), 'older candidates keep their hiring manager; the new one has the new one').toEqual(
      rows.map((x) => [x.name.split(' ')[1] ?? x.name, x.name.endsWith('Newer') ? X.adaeze : SUB.hm2A]).sort());
  });

  test('AC-6 A failed read or save: a plain 500 Something went wrong, the role unchanged, nothing written, the log names the error only (lock check round 1)', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(6 * 60_000);
    const t = world();
    const SECRET = 'zz-rec13-planted-detail';
    const sent = { job_title: 'Zz private title thirteen', level: 'LEAD' };
    const fail = (ops: string[], nth?: number): Failure => ({ service: 'dynamodb', ops, message: `${SECRET} ${sent.job_title}`, name: 'ProvisionedThroughputExceededException', ...(nth ? { nth } : {}) });
    const failed = (label: string, r: Run) => {
      expect.soft(answer(r), `${label}: 500 Something went wrong (not ROLE_CLOSED, no error text)`).toEqual([500, { error: 'Something went wrong' }]);
      expect.soft(JSON.stringify(rawRole(r.tables, R13.empty)), `${label}: the role row is byte for byte as before`).toBe(JSON.stringify(rawRole(t, R13.empty)));
      expect.soft(changedRows(t, r.tables), `${label}: no row of any table is different`).toEqual([]);
      const lines = logsOf(r).join('\n');
      expect.soft(lines, `${label}: the log names the error`).toContain('ProvisionedThroughputExceededException');
      for (const w of [SECRET, sent.job_title]) expect.soft(lines.toLowerCase().includes(w.toLowerCase()), `${label}: no log line holds "${w}"`).toBe(false);
    };
    // The save fails with an error that is not the condition: not a closed role, so not ROLE_CLOSED.
    failed('the save (UpdateItem) fails', patch(C.recruiter, R13.empty, sent, t, { fail: fail(['UpdateItem']) }));
    // Each read the change makes before its save fails in turn: from the role's own read on (the module read is MOD-01's and stays as it is),
    // in whatever order the build reads (the role, the settings, the candidates of the role, ...).
    const ok = patch(C.recruiter, R13.empty, sent, t);
    expect(statusOf(ok), `the change itself works (${describe(ok)})`).toBe(200);
    const dynamo = (awsOf(ok) as any[]).filter((c) => c.service === 'dynamodb');
    const saveAt = dynamo.findIndex((c) => c.op === 'UpdateItem');
    const roleReadAt = dynamo.findIndex((c) => c.table === ROLES_TABLE);
    expect(saveAt > roleReadAt && roleReadAt >= 0, 'the role is read before it is saved').toBe(true);
    const tried: string[] = [];
    for (const op of ['GetItem', 'Query', 'BatchGetItem', 'Scan']) {
      let nth = 0;
      dynamo.slice(0, saveAt).forEach((c, i) => {
        if (c.op !== op || isModulesRead(c)) { if (c.op === op) nth++; return; }
        nth++;
        if (i < roleReadAt) return;
        tried.push(`${op} ${c.table}`);
        failed(`read ${nth} (${op} ${c.table}) fails`, patch(C.recruiter, R13.empty, sent, t, { fail: fail([op], nth) }));
      });
    }
    expect.soft(tried.some((x) => x.startsWith('GetItem') && x.endsWith(ROLES_TABLE)), `the role's own read was failed (${tried.join(', ')})`).toBe(true);
    expect.soft(tried.length, `at least the role, the settings and the role's candidates were each failed (${tried.join(', ')})`).toBeGreaterThanOrEqual(3);
    // On a role with candidates and a level change the lock read fails: 500, not LEVEL_LOCKED and not a change.
    const t2 = withCandidate(t, candidate(A, R13.lock, STAGES[0]!.extra));
    const okLock = patch(C.recruiter, R13.lock, { level: 'LEAD' }, t2);
    expect.soft(answer(okLock), 'a level change on a role with a candidate is LEVEL_LOCKED').toEqual([409, { error: 'Conflict', code: 'LEVEL_LOCKED' }]);
    const queries = (awsOf(okLock) as any[]).filter((c) => c.service === 'dynamodb' && c.op === 'Query');
    const lockRead = queries.findIndex((c) => /role-id-index/.test(JSON.stringify(c.input ?? {})));
    if (lockRead >= 0) {
      const r = patch(C.recruiter, R13.lock, { level: 'LEAD' }, t2, { fail: fail(['Query'], lockRead + 1) });
      expect.soft(answer(r), 'the lock read fails: 500 Something went wrong').toEqual([500, { error: 'Something went wrong' }]);
      expect.soft(changedRows(t2, r.tables), 'the lock read fails: nothing written').toEqual([]);
    }
  });

  // ---------------------------------------------------------------- AC-7

  test('AC-7 Terraform and contract: one PATCH route on the TalentFlow API (JWT, manageRoles), manageRoles\' policy unchanged, no table item; api/openapi.yaml describes it and real answers fit; routes match; the company walk rows aim a role', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(5 * 60_000);
    // Terraform: the route.
    const fn = lambdaNamed('manageRoles');
    expect(fn.length, 'one aws_lambda_function named manageRoles').toBe(1);
    const { stack, block } = fn[0]!;
    const integrations = resourcesOf(stack, 'aws_apigatewayv2_integration').filter((b) => (attributes(b.body).get('integration_uri') ?? '').includes(`aws_lambda_function.${block.labels[1]}.invoke_arn`)).map((b) => b.labels[1]);
    const routes = resourcesOf(stack, 'aws_apigatewayv2_route').map((b) => ({ key: valueOf(stack, attributes(b.body).get('route_key')).replace(/\s+/g, ''), auth: valueOf(stack, attributes(b.body).get('authorization_type')), target: attributes(b.body).get('target') ?? '', api: attributes(b.body).get('api_id') ?? '', authorizer: attributes(b.body).get('authorizer_id') ?? '' }));
    const r = routes.filter((x) => x.key === 'PATCH/v1/roles/{id}');
    expect.soft(stack, 'manageRoles is in the TalentFlow stack').toBe('talent-flow-infra');
    expect.soft(r.length, 'PATCH /v1/roles/{id}: one route').toBe(1);
    expect.soft(r[0]?.auth, 'signed in (JWT)').toBe('JWT');
    expect.soft(r[0]?.authorizer, 'with the TalentFlow API\'s authorizer').toContain('aws_apigatewayv2_authorizer.talent_flow_api_cognito');
    expect.soft(integrations.some((n) => r[0]?.target.includes(`aws_apigatewayv2_integration.${n}.id`)), 'on manageRoles').toBe(true);
    expect.soft(r[0]?.api, 'on the TalentFlow API').toContain('aws_apigatewayv2_api.talent_flow_api');
    expect.soft(resourcesOf('infra', 'aws_apigatewayv2_route').map((b) => valueOf('infra', attributes(b.body).get('route_key'))).filter((k) => /\/v1\/roles/.test(k)), 'no role route on another API').toEqual([]);
    expect.soft(routes.filter((x) => /^PATCH/.test(x.key) && /\/v1\/roles/.test(x.key)).length, 'one PATCH role route in the TalentFlow stack').toBe(1);
    // IAM: manageRoles' own policy is exactly what it was on develop 023485a (no new grant, no wildcard).
    const pinned = JSON.parse(readFileSync(join(__dirname, 'support', 'rec-13', 'manage-roles-policy.json'), 'utf8')) as { role: string; policies: Record<string, { pairs?: string[]; squash?: string }> };
    const role = roleResourceOf(block);
    expect.soft(role, 'manageRoles keeps its own role').toBe(pinned.role);
    const mine = Object.fromEntries(Object.entries(policyLines()).filter(([, p]) => p.stack === stack && p.role === role).map(([k, p]) => [k, { pairs: p.pairs, squash: p.squash }]));
    const want = Object.fromEntries(Object.entries(pinned.policies).map(([k, p]) => [k, { pairs: p.pairs, squash: p.squash }]));
    expect.soft(mine, 'manageRoles\' policy has the same statements and actions as before this card').toEqual(want);
    expect.soft(blocks(filesOf(stack), 'resource').filter((b) => b.labels[0] === 'aws_iam_role_policy_attachment' && (attributes(b.body).get('role') ?? '').includes(`aws_iam_role.${role}.`)).map((b) => b.labels[1]), 'no managed policy is attached to it').toEqual([]);
    for (const s of STACKS) expect.soft(resourcesOf(s, 'aws_dynamodb_table_item').map((b) => b.labels[1]), `${s}: no table item (LESSONS 17 Nov)`).toEqual([]);
    // CORS already lets PATCH in (rule 1: no change needed).
    const api = blocks(filesOf('talent-flow-infra'), 'resource').find((b) => b.labels[0] === 'aws_apigatewayv2_api' && b.labels[1] === 'talent_flow_api');
    expect.soft((/allow_methods\s*=\s*\[([^\]]*)\]/.exec(api?.body ?? '')?.[1] ?? ''), 'the TalentFlow API allows PATCH').toMatch(/"PATCH"/);

    // The contract (rule 8).
    const d = doc();
    const op = operation(d, ROUTE.patch);
    expect(op, 'api/openapi.yaml has PATCH /v1/roles/{id}').toBeTruthy();
    expect.soft([op?.['x-tenant'], op?.['x-roles']], 'the company comes from the sign-in; the Recruitment tick (as the close route)').toEqual([operation(d, ROUTE.close)?.['x-tenant'], operation(d, ROUTE.close)?.['x-roles']]);
    expect.soft(op?.['x-roles'], 'x-roles [perm-recruitment]').toEqual(['perm-recruitment']);
    expect.soft(op?.security, 'signed in (CognitoJWT)').toEqual([{ CognitoJWT: [] }]);
    const reqBody = op?.requestBody?.content?.['application/json']?.schema;
    const shape = reqBody?.$ref ? d.components?.schemas?.[refName(reqBody) ?? ''] : reqBody;
    expect.soft(Object.keys(shape?.properties ?? {}).sort(), 'the body holds the six fields').toEqual(['criteria', 'department_id', 'hiring_manager_id', 'job_title', 'level', 'panel_size']);
    expect.soft([...(shape?.required ?? [])], 'none is required').toEqual([]);
    expect.soft([shape?.additionalProperties, shape?.minProperties], 'closed, and at least one field').toEqual([false, 1]);
    expect.soft(refName(answerSchema(d, ROUTE.patch, 200)), '200 is Role (as GET /v1/roles/{id})').toBe('Role');
    for (const s of [400, 403, 404, 409, 500]) expect.soft(answerSchema(d, ROUTE.patch, s), `${s} has a JSON schema`).toBeTruthy();
    const c = checker(d);
    for (const [label, good] of [['a body with one field', { job_title: 'x' }], ['a body with every field', { job_title: 'x', department_id: DEP.opsA.id, level: 'MID', criteria: ['a'], panel_size: 3, hiring_manager_id: 'sub-hm-a' }]] as const) {
      expect.soft(c.check(shape, good), `${label} passes the file's body schema`).toEqual([]);
    }
    for (const [label, wrong] of [['an empty body', {}], ['the old department text', { department: 'Ops' }], ['a status', { status: 'CLOSED' }]] as const) {
      expect.soft(c.check(shape, wrong).length > 0, `${label} fails the file's body schema`).toBe(true);
    }
    // Real answers fit, and the validator fails planted ones.
    const t = world();
    const ok = patch(C.recruiter, R13.empty, { job_title: 'Depot lead', panel_size: 4 }, t);
    const legacy = patch(C.recruiter, R13.legacy, { job_title: 'Depot driver' }, t);
    const runs: [string, Run][] = [['200', ok], ['200 on a legacy role (no department_id)', legacy], ['400', patch(C.recruiter, R13.empty, { level: 'PRINCIPAL' }, t)], ['403', patch(C.employee, R13.empty, { job_title: 'x' }, t)],
      ['404', patch(C.recruiterB, R13.empty, { job_title: 'x' }, t)], ['409', patch(C.recruiter, R.closed, { job_title: 'x' }, t)]];
    for (const [label, run] of runs) expect.soft(misfit(ROUTE.patch, run), `${label}: the real answer (${describe(run).slice(0, 100)}) passes api/openapi.yaml`).toEqual([]);
    const good = bodyOf(ok) ?? {};
    const { role_id: _id, ...noId } = good;
    expect.soft(c.check(answerSchema(d, ROUTE.patch, 200), { ...good, secret: 'x' }).length > 0, 'the validator fails a planted answer: an extra field').toBe(true);
    expect.soft(c.check(answerSchema(d, ROUTE.patch, 200), noId).length > 0, 'the validator fails a planted answer: no role_id').toBe(true);
    // The route check script (TEN-04).
    const check = (() => { try { return { code: 0, out: execFileSync('node', [join(REPO, 'scripts', 'ci', 'routes-match-openapi.mjs')], { encoding: 'utf8', timeout: 60_000 }) }; } catch (e: any) { return { code: e.status ?? 1, out: `${e.stdout ?? ''}${e.stderr ?? ''}` }; } })();
    expect.soft(check.code, `routes-match-openapi passes (${check.out.slice(-400)})`).toBe(0);

    // The company walk (rule 9): the role rows aim a role (child lock ten-04.11 adds the kind and the dev id).
    const walk = JSON.parse(readFileSync(join(REPO, 'scripts', 'tenancy', 'ten-04-rows.json'), 'utf8')) as Record<string, any>;
    expect.soft(walk['GET /v1/roles/{id}']?.ids, 'GET /v1/roles/{id} aims a role').toEqual({ id: 'role' });
    expect.soft(walk['POST /v1/roles/{id}/close']?.ids, 'POST /v1/roles/{id}/close aims a role').toEqual({ id: 'role' });
    expect.soft(walk['POST /v1/roles/{id}/close']?.kind, 'and is a byId row').toBe('byId');
    expect.soft(walk['PATCH /v1/roles/{id}'], 'PATCH /v1/roles/{id}: a write on A\'s role, read back by A').toEqual({ kind: 'byId', ids: { id: 'role' }, body: { job_title: 'Walk B' }, read: { op: 'GET /v1/roles/{id}', ids: { id: 'role' } } });
    expect.soft((KINDS as readonly string[]).includes('role'), 'the walk knows the role kind').toBe(true);
    const devIds = JSON.parse(readFileSync(join(__dirname, 'support', 'ten-04', 'dev-ids.json'), 'utf8')) as Record<string, unknown>;
    expect.soft(String(devIds['role'] ?? ''), 'dev-ids.json names A\'s walk role').toMatch(/^role-/);
    const ten04 = readFileSync(join(__dirname, 'ten-04.spec.ts'), 'utf8');
    expect.soft((ten04.match(/role: ids\['role'\]!/g) ?? []).length, 'both id maps of ten-04.spec.ts carry the role id (dev and no backend)').toBe(2);
    // The seed writes that role (the dev walk reads it back as A; a missing row fails the dev walk with A's read-back 404).
    const seedText = readFileSync(join(REPO, 'scripts', 'ci', 'seed-dev.py'), 'utf8');
    expect.soft(seedText.includes(String(devIds['role'])) || /TEN04\[["']role["']\]|ids\[["']role["']\]/.test(seedText), 'seed-dev.py writes the walk role named in dev-ids.json').toBe(true);
    // No model client in the route's files.
    for (const f of [join(LAMBDA, 'manageRoles', 'index.mjs'), join(LAMBDA, 'shared', 'recruitment-actions', 'roles.mjs')]) {
      expect.soft(code(f).match(/client-bedrock|bedrock-runtime|@anthropic-ai|anthropic|openai|InvokeModel|Converse(Stream)?Command/gi) ?? [], `${f.replace(REPO, '')}: no model client`).toEqual([]);
    }
  });

  test('AC-8 (no backend) The dev clean-up: reset-dev-rec04.py also removes company A roles titled "REC-13 dev check" and their candidates, and still leaves INT-03\'s rows alone', async ({}, testInfo) => {
    once(testInfo.project.name);
    const reset = readFileSync(join(REPO, 'scripts', 'ci', 'reset-dev-rec04.py'), 'utf8');
    // Read as code: docstrings and comments are left out, so a title named only in words does not count.
    const code = reset.replace(/"""[\s\S]*?"""|'''[\s\S]*?'''/g, '').replace(/^\s*#.*$/gm, '').replace(/ {2}# .*$/gm, ''); // whole-line and PEP 8 inline comments (a # inside a string stays)
    const defs = code.split(/^(?=def )/m).filter((d) => d.startsWith('def '));
    const nameOf = (d: string) => /^def (\w+)/.exec(d)![1]!;
    const clear = defs.find((d) => /["']REC-13 dev check["']/.test(d) && nameOf(d) !== 'main');
    expect.soft(clear ? nameOf(clear) : '', 'a function (not main) queries by the dev check\'s title "REC-13 dev check" in code').not.toBe('');
    const main = defs.find((d) => nameOf(d) === 'main') ?? '';
    expect.soft(clear !== undefined && new RegExp(`\\b${nameOf(clear)}\\(`).test(main), 'main() calls that function').toBe(true);
    expect.soft(clear ?? '', 'it deletes from the roles table').toMatch(/delete_item\([^)]*(talent-flow-roles|ROLES_TABLE)/);
    expect.soft(clear ?? '', 'it deletes the candidates of those roles (found by role_id)').toMatch(/role_id[\s\S]*delete_item\([^)]*STATE_TABLE/);
    expect.soft(reset.includes('int-03'), 'it does not name INT-03 (int-03.spec.ts AC-4)').toBe(false);
  });

  // ---------------------------------------------------------------- AC-8 (pepla-dev)

  test('AC-8 The test logins on pepla-dev: HR changes a new role\'s title and panel size and reads them back, a candidate locks its level; the walk company\'s HR gets 404, the hiring manager 403; the preflight passes; the role is cleaned up @pepla-dev', async ({ page }, testInfo) => {
    test.skip(!ON_DEV, 'pepla-dev only: the no-backend run covers this in AC-1 to AC-7.');
    test.skip(testInfo.project.name !== 'desktop-1280', 'pepla-dev: once, at one width.');
    test.setTimeout(8 * 60_000);
    const env = (k: string) => process.env[k] ?? '';
    const login = (p: string) => ({ email: env(`${p}_EMAIL`), password: env(`${p}_PASSWORD`) });
    const logins = { hr: login('E2E_HR'), manager: login('E2E_MANAGER'), walkC: login('E2E_HR_C') };
    for (const [who, l] of Object.entries(logins)) expect(l.email && l.password, `the ${who} test login is set`).toBeTruthy();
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
    const claimsOf = (token: string) => JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString('utf8'));
    const api = async (token: string, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
      page.request.fetch(`${tfApi}${path}`, { method, headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json', ...headers }, ...(body === undefined ? {} : { data: JSON.stringify(body) }), failOnStatusCode: false });
    const json = async (r: Awaited<ReturnType<typeof api>>) => { try { return (await r.json()) as any; } catch { return {}; } };
    const [hr, manager, walkC] = await Promise.all([signIn(logins.hr), signIn(logins.manager), signIn(logins.walkC)]);
    const managerId = String(claimsOf(manager).user_id ?? claimsOf(manager).sub);
    expect(claimsOf(walkC).tenant_id, 'hr-c belongs to the walk company C').toBe('ten_c3w4lkc0mpanyc0000000000ab');
    const run = `${env('GITHUB_RUN_ID') || Date.now()}`;
    const title = `REC-13 dev check ${run}`;

    // A level that needs no second confirmation for Not hired (as seed-dev.py seed_rec_ui_02_9 picks it), and another level to refuse.
    const opts = await json(await api(hr, 'GET', '/v1/roles/options'));
    const levels = ((opts.levels ?? []) as { key: string }[]).map((l) => l.key);
    expect(levels.length, 'company A has levels').toBeGreaterThan(1);
    const rules = await json(await api(hr, 'GET', '/v1/config?configType=REJECTION_RULES&active=true'));
    const second = (rules?.data?.secondConfirmation ?? {}) as Record<string, unknown>;
    const free = ['JUNIOR', 'MID', 'SENIOR'].find((l) => levels.includes(l) && second[l] !== true);
    const level = free ?? (levels.includes('JUNIOR') ? 'JUNIOR' : levels[0]!);
    const otherLevel = levels.find((l) => l !== level)!;
    const devDepartmentId = String((JSON.parse(readFileSync(join(__dirname, 'support', 'ten-04', 'dev-ids.json'), 'utf8')) as Record<string, unknown>)['department']);

    const made = await api(hr, 'POST', '/v1/roles', { job_title: title, department_id: devDepartmentId, level, hiring_manager_id: managerId }, { 'Idempotency-Key': `rec13-${run}-${Date.now()}` });
    expect(made.status(), `HR opens a role (${await made.text()})`).toBe(201);
    const opened = await json(made);
    const id = String(opened.role_id);
    const path = `/v1/roles/${encodeURIComponent(id)}`;
    let candidateId: string | undefined;
    try {
      const panel = opened.panel_size === 5 ? 6 : 5;
      const changedTitle = `${title} changed`;
      const p = await api(hr, 'PATCH', path, { job_title: changedTitle, panel_size: panel });
      const pb = await json(p);
      expect([p.status(), pb.job_title, pb.panel_size, pb.level], 'HR changes the title and the panel size: 200 with the new values').toEqual([200, changedTitle, panel, level]);
      const got = await json(await api(hr, 'GET', path));
      expect([got.job_title, got.panel_size, got.opened_by, got.status], 'they read back').toEqual([changedTitle, panel, opened.opened_by, 'OPEN']);

      // The walk company's HR and the hiring manager.
      const c = await api(walkC, 'PATCH', path, { job_title: 'Walk C' });
      expect([c.status(), await json(c)], 'the walk company\'s HR (company C) gets 404').toEqual([404, NOT_FOUND]);
      const m = await api(manager, 'PATCH', path, { job_title: 'Manager' });
      expect([m.status(), await json(m)], 'the hiring manager login gets 403').toEqual([403, FORBIDDEN]);
      expect((await json(await api(hr, 'GET', path))).job_title, 'the role is unchanged by them').toBe(changedTitle);

      // A candidate locks the level (a robot address: nothing is delivered).
      const added = await api(hr, 'POST', '/v1/candidates', { first_name: 'Rec', last_name: 'Thirteen-Check', email: `pepla-e2e-rec13-${run}@blackhole.postmarkapp.com`, role_id: id }, { 'Idempotency-Key': `rec13-cand-${run}-${Date.now()}` });
      expect(added.status(), `HR adds a candidate (${await added.text()})`).toBe(201);
      candidateId = String((await json(added)).candidateId);
      const locked = await api(hr, 'PATCH', path, { level: otherLevel });
      expect([locked.status(), (await json(locked)).code], 'a level change is 409 LEVEL_LOCKED').toEqual([409, 'LEVEL_LOCKED']);
      const after = await json(await api(hr, 'GET', path));
      expect([after.level, after.candidate_count], 'the level stays; one candidate').toEqual([level, 1]);

      // The real preflight for PATCH from the new app's address.
      const origins = [...new Set([new URL(env('E2E_BASE_URL') || 'http://127.0.0.1:4300').origin, 'http://localhost:4300'])];
      for (const origin of origins) {
        const pre = await page.request.fetch(`${tfApi}${path}`, { method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'PATCH', 'Access-Control-Request-Headers': 'authorization,content-type' } });
        expect(pre.status(), `the PATCH preflight from ${origin} passes`).toBeLessThan(300);
        const h = pre.headers();
        expect(h['access-control-allow-origin'], `it lets ${origin} in`).toBe(origin);
        expect((h['access-control-allow-methods'] ?? '').toUpperCase(), 'with PATCH').toMatch(/PATCH|\*/);
      }
    } finally {
      // Clean-up: Not hired, then close. A Not hired that waits for a second person is left to reset-dev-rec04.py.
      let closeIt = candidateId === undefined;
      if (candidateId !== undefined) {
        const nh = await api(hr, 'POST', `/v1/candidates/${encodeURIComponent(candidateId)}/not-hired`, { reason: 'WITHDREW' }, { 'Idempotency-Key': `rec13-nh-${run}-${Date.now()}` });
        const nb = await json(nh);
        closeIt = nh.status() === 200 && nb.stage === 'NOT_HIRED';
        if (!closeIt) testInfo.annotations.push({ type: 'clean-up', description: `Not hired answered ${nh.status()} ${JSON.stringify(nb).slice(0, 120)}; reset-dev-rec04.py removes the role` });
      }
      if (closeIt) {
        const done = await api(hr, 'POST', `${path}/close`, {});
        expect.soft([done.status(), (await json(done)).status], 'and the role closes').toEqual([200, 'CLOSED']);
      }
    }
  });
});

/** A read of A's roles, or of Route planner, as a given caller (A's Recruiter by default). */
function call(t: Tables, what: 'list' | 'one', who = C.recruiter): Run {
  return what === 'list' ? run13(ROUTE.list, who, {}, t) : one(who, R13.empty, t);
}
void [TABLE];
