import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { REPO, conditionsHold } from './support/rec-14/lambda-harness';
import { bodyOf, describe, statusOf } from './support/rec-04/world';
import {
  A, B, C, COUNTS, GROUPS, INACTIVE_CRITERIA, L, LABELS, LATE, LATE_ROW, LEGACY, PERSONAL, PROD_ACCOUNT, R, ROLES_TABLE, SCRIPT, SEED, STS, SUB, TABLE, WORKFLOW,
  A_CRITERIA, A_PANEL, BUILT_IN_PANEL, CODE_CRITERIA, noSettingsWorld, attach, av, changedRows, countsIn, devIds, devRoles, groupOf, legacyRoleId, listRoles, oneRole, plain, roleOf, roleRaw, rowsOf, sagaOf,
  sagaRaw, settingOf, snapshot, tableCalls, withRow, withoutRole, world, type Group, type ScriptRun, type Tables,
} from './support/rec-13b/world';

/**
 * REC-13 step B · Attach old candidates to roles: scripts/recruitment/attach-roles.mjs (Jira NH-258, parent NH-234). Amber.
 * Spec: /mnt/project-files/onboarding-cards/specs/REC-13.md (rules 10 to 17, AC-9 to AC-13). Step A (change a role) is lock rec-13.
 * Notes: cards/rec-13b.md (D-T-13B.1 onwards). Review page: onboarding-cards/rec-13/REC-13B-tests-for-review.md (the bar).
 *
 * The script runs for real, each run in a fresh Node process, against REC-14's fake AWS (support/rec-14/fake-aws, unchanged) over
 * REC-13 step A's world with this card's legacy candidates (support/rec-13b/world.ts). The role routes (GET /v1/roles, GET /v1/roles/{id})
 * run the real manageRoles handler on the world the script left. AC-12 and AC-13 also read the script, the dev workflow and the dev seed as
 * text. AC-13 runs on pepla-dev (@pepla-dev): it reads what the workflow's attach step did, through the API and with the script's own
 * read-only modes. Nothing calls a model or sends an email.
 */

const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it runs the script against a fake AWS or reads files.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const DEV = ['--env', 'dev', '--tenant', A];
const how = (r: ScriptRun) => `exit ${r.code}; output: ${r.output.trim().slice(-600)}`;
const tablesOf = (r: ScriptRun) => [...new Set(tableCalls(r).map((c) => String(c.table)))];
/** The fields a role made by the script holds (rule 13), and no others. */
const ROLE_FIELDS = ['pk', 'sk', 'tenant_id', 'role_id', 'job_title', 'department', 'level', 'hiring_manager_id', 'criteria', 'panel_size', 'status', 'legacy', 'opened_at', 'opened_by'];

/** Words of the fixture that the output must never hold (rule 10: counts and role ids only). */
function personalWords(): string[] {
  const words = new Set<string>([PERSONAL.firstName, PERSONAL.lastName, PERSONAL.phone, PERSONAL.phone.replace(/\s/g, ''), PERSONAL.idNumber, '@example.test', B]);
  for (const c of LEGACY) {
    if (c.title && c.title.trim()) words.add(c.title.trim());
    if (c.department) words.add(c.department);
    if (c.hm) words.add(c.hm);
    words.add(c.id);
  }
  return [...words];
}
function nothingPersonal(label: string, r: ScriptRun) {
  const text = r.output.toLowerCase();
  const found = personalWords().filter((w) => text.includes(w.toLowerCase()));
  expect.soft(found, `${label}: the output holds no name, email, phone or ID number, title, department, hiring manager or candidate id`).toEqual([]);
}
function nothingRead(label: string, before: Tables, r: ScriptRun) {
  expect.soft(r.code, `${label}: refused (${how(r)})`).not.toBe(0);
  expect.soft(tableCalls(r).map((c) => `${c.op} ${c.table ?? ''}`), `${label}: no table read or written`).toEqual([]);
  expect.soft(changedRows(before, r.tables), `${label}: no row changed`).toEqual([]);
}
function nothingWritten(label: string, before: Tables, r: ScriptRun) {
  expect.soft(r.writes.filter((c) => c.service !== 'dynamodb' || c.op !== 'PutItem').map((c) => `${c.service} ${c.op} ${c.table ?? ''}`), `${label}: no write call (beyond a conditional role put that finds the row there)`).toEqual([]);
  expect.soft(changedRows(before, r.tables), `${label}: no row of any table changed`).toEqual([]);
}
/** The role row of group `g` as rule 13 gives it, against the stored row. `t0` and `t1` bracket the run (for the run-time fields). */
function judgeRole(label: string, t: Tables, g: Group, t0: number, t1: number, criteria = A_CRITERIA, panel = g.panel) {
  const role = roleOf(t, A, g.id);
  expect(role, `${label}: the role ${g.id} is there, keyed TENANT#<company> / ROLE#<role id>`).toBeTruthy();
  if (!role) return;
  const keys = [...ROLE_FIELDS, ...(g.status === 'CLOSED' ? ['closed_at', 'closed_by'] : [])].sort();
  expect.soft(Object.keys(role).sort(), `${label}: the row holds exactly the fields of rule 13 (no department_id)`).toEqual(keys);
  const want: Record<string, unknown> = {
    pk: `TENANT#${A}`, sk: `ROLE#${g.id}`, tenant_id: A, role_id: g.id, job_title: g.job_title, department: g.department, level: g.level, hiring_manager_id: g.hm,
    criteria: criteria.map((c) => ({ key: c.key, label: c.label })), panel_size: panel, status: g.status, legacy: true, opened_by: 'attach-roles',
    ...(g.status === 'CLOSED' ? { closed_by: 'attach-roles' } : {}),
  };
  for (const [k, v] of Object.entries(want)) expect.soft(role[k], `${label}: ${k}`).toEqual(v);
  const inRun = (v: unknown) => typeof v === 'string' && ISO.test(v) && Date.parse(v) >= t0 - 1000 && Date.parse(v) <= t1 + 1000;
  if (g.opened_at) expect.soft(role['opened_at'], `${label}: opened_at is the oldest candidate's appliedDate or createdAt`).toBe(g.opened_at);
  else expect.soft(inRun(role['opened_at']), `${label}: opened_at is the run time when no candidate has a date (${role['opened_at']})`).toBe(true);
  if (g.status === 'CLOSED') expect.soft(inRun(role['closed_at']), `${label}: closed_at is the run time (${role['closed_at']})`).toBe(true);
}
/** A candidate's row after the run is the row before plus role_id = `roleId`, and nothing else. */
function onlyRoleAdded(label: string, before: Tables, after: Tables, id: string, roleId: string) {
  const was = sagaOf(before, id);
  const now = sagaOf(after, id);
  expect.soft(now, `${label}: ${id} gets only role_id ${roleId}`).toEqual({ ...was, role_id: roleId });
}
const untouched = (label: string, before: Tables, after: Tables, id: string) =>
  expect.soft(JSON.stringify(sagaRaw(after, id)), `${label}: ${id} is byte for byte as before`).toBe(JSON.stringify(sagaRaw(before, id)));

/** JavaScript with comments blanked out; strings kept (as rec-13.spec.ts). */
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

/** The dev workflow's steps: name and the whole text of each step (app-e2e-dev.yml, the job's steps in order). */
function workflowSteps(): { name: string; text: string }[] {
  const yml = readFileSync(WORKFLOW, 'utf8');
  return yml.split(/\n(?=\s{6}- (?:name|uses|id):)/).slice(1).map((text) => ({ name: /- name:\s*(.+)/.exec(text)?.[1]?.trim() ?? '', text }));
}
/** The shell lines of a step that run the attach script, with line continuations joined and comments left out. */
function attachLines(text: string): string[] {
  return text.replace(/\\\n\s*/g, ' ').split('\n').map((l) => l.trim()).filter((l) => !l.startsWith('#') && /attach-roles\.mjs/.test(l));
}
/** The value given to `--name` on a shell line, quotes and ${ } taken off ("$tenant" -> "tenant" as a variable). */
function argOf(line: string, name: string): string | undefined {
  const m = new RegExp(`${name}(?:=|\\s+)("[^"]*"|'[^']*'|\\S+)`).exec(line);
  return m ? m[1]!.replace(/^["']|["']$/g, '') : undefined;
}

// ---------------------------------------------------------------- tests

test.describe('REC-13 step B · Attach old candidates to roles', () => {
  test('Control: the world is good: only the fixture\'s rows have no role, A\'s own settings and the inactive versions are there, the role routes answer, no legacy role exists yet', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(3 * 60_000);
    const t = world();
    const roleless = rowsOf(t, TABLE.state).filter((r) => r['SK'] === 'SAGA' && !r['role_id']).map((r) => String(r['candidateId'])).sort();
    expect.soft(roleless, 'the only SAGA rows with no role_id are the fixture\'s').toEqual(LEGACY.filter((c) => !c.extra?.['role_id']).map((c) => c.id).sort());
    expect.soft(sagaOf(t, L.noHm)['hiringManagerId'], 'the no-hiring-manager row has no hiringManagerId').toBeUndefined();
    expect.soft(sagaOf(t, L.noTitle)['positionTitle'], 'the no-title row has no positionTitle').toBeUndefined();
    expect.soft(sagaOf(t, L.trainee)['department'], 'the trainee row has no department').toBeUndefined();
    expect.soft([sagaOf(t, L.trainee)['appliedDate'], sagaOf(t, L.trainee)['createdAt']], 'the trainee row has no dates').toEqual([undefined, undefined]);
    expect.soft([sagaOf(t, L.bInA)['tenant_id'], sagaOf(t, L.bInA)['GSI1PK']], 'B\'s row with A\'s index key').toEqual([B, `TENANT#${A}`]);
    expect.soft(settingOf(t, A, 'PANEL_CONFIG')?.panelSize, 'A\'s active panel sizes').toEqual(A_PANEL);
    expect.soft(settingOf(t, A, 'SCORING_WEIGHTS')?.defaultCriteria, 'A\'s active default criteria').toEqual(A_CRITERIA);
    const inactive = rowsOf(t, TABLE.config).filter((r) => r['PK'] === `TENANT#${A}` && r['isActive'] === false).map((r) => r['configType']).sort();
    expect.soft(inactive, 'A holds older inactive versions of the two settings').toEqual(['PANEL_CONFIG', 'SCORING_WEIGHTS']);
    expect.soft(rowsOf(t, TABLE.config).find((r) => r['isActive'] === false && r['configType'] === 'SCORING_WEIGHTS')?.['data']?.defaultCriteria, 'with other criteria').toEqual(INACTIVE_CRITERIA);
    // The expected groups (worked out from the fixture by the spec's rules).
    expect.soft(GROUPS.length, 'eight groups').toBe(8);
    expect.soft(COUNTS, 'the counts the dry run must print').toEqual({ open: 7, close: 1, attach: 13, noRole: 2, noTitle: 2 });
    expect.soft(new Set(GROUPS.map((g) => g.id)).size, 'eight different role ids').toBe(8);
    expect.soft(groupOf(L.driver1).job_title, 'G1 takes the first spelling in id order, trimmed').toBe('Driver');
    expect.soft(groupOf(L.forkHm).id, 'the same title and level under two hiring managers are two roles').not.toBe(groupOf(L.forkHm2a).id);
    // The role routes run on this world.
    const list = listRoles(C.recruiter, t);
    expect(statusOf(list), `A's Recruiter lists roles (${describe(list)})`).toBe(200);
    const ids = ((bodyOf(list)?.roles ?? []) as any[]).map((r) => r.role_id);
    expect.soft(ids, 'REC-04\'s Fleet controller is listed').toContain(R.fleet);
    expect.soft(ids.filter((id: string) => id.startsWith('role-legacy-')), 'no legacy role yet').toEqual([]);
    expect.soft(statusOf(oneRole(C.recruiterB, R.fleet, t)), 'B cannot read A\'s role').toBe(404);
    expect.soft(legacyRoleId(A, ' Driver ', 'MID', 'Depot', SUB.hmA), 'the role id ignores case and spaces around the title').toBe(legacyRoleId(A, 'DRIVER', 'MID', 'Depot', SUB.hmA));
  });

  // ---------------------------------------------------------------- AC-9

  test('AC-9 Dry run: nothing is written; it prints the five counts and nothing that names a person, email, title or department', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(3 * 60_000);
    expect(existsSync(SCRIPT), 'scripts/recruitment/attach-roles.mjs exists').toBe(true);
    const t = world();
    const r = attach(DEV, { tables: t });
    expect(r.code, `the dry run ends well (${how(r)})`).toBe(0);
    expect.soft(r.writes.map((c) => `${c.service} ${c.op} ${c.table ?? ''}`), 'the dry run makes no write call').toEqual([]);
    expect.soft(changedRows(t, r.tables), 'no row of any table changed').toEqual([]);
    expect.soft(countsIn(r.output), `it prints each count as "<label>: <n>" (${Object.values(LABELS).join(', ')})`).toEqual(COUNTS);
    nothingPersonal('dry run', r);
    // Company B's own dry run counts B's rows only, by tenant_id (B's row that A's index key points at is B's).
    const rb = attach(['--env', 'dev', '--tenant', B], { tables: t });
    expect.soft(rb.code, `B's dry run ends well (${how(rb)})`).toBe(0);
    expect.soft(countsIn(rb.output), 'B: two roles to open (its own row, and its row with A\'s hiring manager), two to attach, none left').toEqual({ open: 2, close: 0, attach: 2, noRole: 0, noTitle: 0 });
    expect.soft(changedRows(t, rb.tables), 'B\'s dry run changes nothing').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-10

  test('AC-10 Apply: one role per group with the fields of rule 13, each grouped candidate gets only role_id; the others, B and the old roles are untouched; the routes show the new roles', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(4 * 60_000);
    expect(existsSync(SCRIPT), 'scripts/recruitment/attach-roles.mjs exists').toBe(true);
    const t = world();
    const t0 = Date.now();
    const r = attach([...DEV, '--apply'], { tables: t });
    const t1 = Date.now();
    expect(r.code, `the apply ends well (${how(r)})`).toBe(0);
    nothingPersonal('apply', r);
    const after = r.tables;
    for (const g of GROUPS) judgeRole(`${g.job_title} ${g.level} ${g.department || '(no department)'} ${g.hm}`, after, g, t0, t1);
    for (const g of GROUPS) for (const id of g.members) onlyRoleAdded(`${g.job_title} ${g.level}`, t, after, id, g.id);
    for (const id of [L.noHm, L.blankHm, L.noTitle, L.blankTitle, L.hasRole, L.b1, L.bInA]) untouched('left as it is', t, after, id);
    // Exactly these rows changed: the grouped candidates' SAGA rows, and the new roles. Nothing of B, no other row of any table.
    const want = [
      ...GROUPS.flatMap((g) => g.members.map((id) => `${TABLE.state} CANDIDATE#${id} SAGA`)),
      ...GROUPS.map((g) => `added: ${ROLES_TABLE} TENANT#${A} ROLE#${g.id}`),
    ].sort();
    expect.soft(changedRows(t, after), 'only the grouped candidates and the new role rows changed').toEqual(want);
    // How it wrote: a conditional PutItem per role, a conditional UpdateItem per candidate.
    const puts = r.aws.filter((c) => c.service === 'dynamodb' && c.op === 'PutItem');
    const updates = r.aws.filter((c) => c.service === 'dynamodb' && c.op === 'UpdateItem');
    expect.soft(puts.every((c) => c.table === ROLES_TABLE), 'every PutItem is on the roles table').toBe(true);
    expect.soft(updates.every((c) => c.table === TABLE.state), 'every UpdateItem is on the state table').toBe(true);
    expect.soft(r.writes.filter((c) => !['PutItem', 'UpdateItem'].includes(c.op)).map((c) => `${c.service} ${c.op}`), 'no other kind of write').toEqual([]);
    const someRole = roleRaw(after, A, GROUPS[0]!.id)!;
    const putHolds = conditionsHold(puts.map((c) => ({ expr: c.input.ConditionExpression ?? 'attribute_not_exists(nothing_at_all)', names: c.input.ExpressionAttributeNames, values: c.input.ExpressionAttributeValues, row: someRole })));
    expect.soft(puts.length > 0 && putHolds.every((h) => h === false), 'each role PutItem has a condition that refuses a row already there (attribute_not_exists)').toBe(true);
    const cand = sagaRaw(t, L.driver1)!;
    const cases = updates.flatMap((c) => [
      { expr: c.input.ConditionExpression ?? 'attribute_exists(PK)', names: c.input.ExpressionAttributeNames, values: c.input.ExpressionAttributeValues, row: cand },
      { expr: c.input.ConditionExpression ?? 'attribute_exists(PK)', names: c.input.ExpressionAttributeNames, values: c.input.ExpressionAttributeValues, row: { ...cand, role_id: { S: 'role-someone-else' } } },
      { expr: c.input.ConditionExpression ?? 'attribute_exists(PK)', names: c.input.ExpressionAttributeNames, values: c.input.ExpressionAttributeValues, row: { ...cand, tenant_id: { S: B } } },
    ]);
    const held = conditionsHold(cases);
    const verdicts = updates.map((_c, i) => held.slice(i * 3, i * 3 + 3));
    expect.soft(updates.length > 0 && verdicts.every((v) => JSON.stringify(v) === JSON.stringify([true, false, false])), `each candidate UpdateItem holds only while the row has no role_id and is the company's (${JSON.stringify(verdicts.slice(0, 3))})`).toBe(true);
    // The routes: A's Recruiter sees every new role with its open count; each hiring manager sees only theirs; B sees none.
    const list = listRoles(C.recruiter, after);
    expect(statusOf(list), `A's Recruiter lists roles (${describe(list)})`).toBe(200);
    const shown = new Map(((bodyOf(list)?.roles ?? []) as any[]).map((x) => [x.role_id, x]));
    for (const g of GROUPS) {
      const x = shown.get(g.id);
      expect.soft(x ? [x.job_title, x.level, x.hiring_manager_id, x.status, x.legacy, x.candidate_count] : 'not listed', `GET /v1/roles shows ${g.job_title} ${g.level} (${g.hm})`).toEqual([g.job_title, g.level, g.hm, g.status, true, g.open]);
    }
    for (const [who, hm] of [[C.hmC1, SUB.hmA], [C.hmOther, SUB.hm2A]] as const) {
      const mine = ((bodyOf(listRoles(who, after))?.roles ?? []) as any[]).map((x) => x.role_id).filter((id: string) => id.startsWith('role-legacy-')).sort();
      expect.soft(mine, `the hiring manager ${hm} lists only their legacy roles`).toEqual(GROUPS.filter((g) => g.hm === hm).map((g) => g.id).sort());
    }
    const one = oneRole(C.recruiter, groupOf(L.driver1).id, after);
    expect.soft([statusOf(one), bodyOf(one)?.candidate_count, bodyOf(one)?.legacy], 'GET /v1/roles/{id} reads the Driver role: two open candidates (the Hired one is not counted)').toEqual([200, 2, true]);
    const bList = ((bodyOf(listRoles(C.recruiterB, after))?.roles ?? []) as any[]).map((x) => x.role_id);
    expect.soft(bList.filter((id: string) => id.startsWith('role-legacy-')), 'B\'s Recruiter sees none of A\'s legacy roles').toEqual([]);
    expect.soft(statusOf(oneRole(C.recruiterB, groupOf(L.driver1).id, after)), 'and gets 404 on one').toBe(404);
    // A company with no saved settings of its own (rule 13): criteria are the code's own, panel size the built-in size of the level, else 3.
    const bare = noSettingsWorld();
    expect(rowsOf(bare, TABLE.config).filter((x) => x['PK'] === `TENANT#${A}` && ['SCORING_WEIGHTS', 'PANEL_CONFIG'].includes(String(x['configType']))), 'the bare world: A has no scoring or panel settings').toEqual([]);
    const s0 = Date.now();
    const rb = attach([...DEV, '--apply'], { tables: bare });
    const s1 = Date.now();
    expect(rb.code, `the apply on a company with no saved settings ends well (${how(rb)})`).toBe(0);
    expect.soft(GROUPS.some((g) => BUILT_IN_PANEL[g.level] !== undefined && BUILT_IN_PANEL[g.level] !== 3) && GROUPS.some((g) => BUILT_IN_PANEL[g.level] === undefined), 'the fixture has built-in levels sized other than 3 and a level with no built-in size').toBe(true);
    for (const g of GROUPS) judgeRole(`no saved settings: ${g.job_title} ${g.level}`, rb.tables, g, s0, s1, CODE_CRITERIA, BUILT_IN_PANEL[g.level] ?? 3);
  });

  // ---------------------------------------------------------------- AC-11

  test('AC-11 Again and check: a second apply writes nothing and prints zeros; a deleted role is not made again; --check is 1 before and 0 after; a late candidate joins its role', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(5 * 60_000);
    expect(existsSync(SCRIPT), 'scripts/recruitment/attach-roles.mjs exists').toBe(true);
    const t = world();
    const before = attach([...DEV, '--check'], { tables: t });
    expect.soft(before.code, `--check before any apply exits 1 (${how(before)})`).toBe(1);
    nothingWritten('--check before', t, before);
    const first = attach([...DEV, '--apply'], { tables: t });
    expect(first.code, `the first apply ends well (${how(first)})`).toBe(0);
    const t1 = first.tables;
    const after = attach([...DEV, '--check'], { tables: t1 });
    expect.soft(after.code, `--check after the apply exits 0 (${how(after)})`).toBe(0);
    nothingWritten('--check after', t1, after);
    // A second apply.
    const second = attach([...DEV, '--apply'], { tables: t1 });
    expect.soft(second.code, `the second apply ends well (${how(second)})`).toBe(0);
    nothingWritten('second apply', t1, second);
    expect.soft(second.aws.filter((c) => c.op === 'UpdateItem').length, 'the second apply sends no UpdateItem').toBe(0);
    const c2 = countsIn(second.output);
    expect.soft([c2.open, c2.close, c2.attach], 'the second apply prints zeros for roles to open, roles to close and candidates to attach').toEqual([0, 0, 0]);
    // A role row deleted between runs is not made again: its candidates carry its id, so they are not legacy rows.
    const g1 = groupOf(L.driver1);
    const gone = withoutRole(t1, A, g1.id);
    const third = attach([...DEV, '--apply'], { tables: gone });
    expect.soft(third.code, `an apply after the role was deleted ends well (${how(third)})`).toBe(0);
    expect.soft(roleOf(third.tables, A, g1.id), 'the deleted role is not made again').toBeUndefined();
    expect.soft(changedRows(gone, third.tables), 'nothing changes').toEqual([]);
    for (const id of g1.members) expect.soft(sagaOf(third.tables, id)['role_id'], `${id} keeps its role_id`).toBe(g1.id);
    // A candidate added after the first apply joins the same role; the role row stays as it was.
    const late = withRow(t1, LATE_ROW);
    const dryLate = attach(DEV, { tables: late });
    const cl = countsIn(dryLate.output);
    expect.soft([dryLate.code, cl.open, cl.close, cl.attach], 'a dry run then counts no role to open or close and one candidate to attach').toEqual([0, 0, 0, 1]);
    const lateCheck = attach([...DEV, '--check'], { tables: late });
    expect.soft(lateCheck.code, '--check exits 1 again while the late candidate has no role').toBe(1);
    const fourth = attach([...DEV, '--apply'], { tables: late });
    expect.soft(fourth.code, `the apply with the late candidate ends well (${how(fourth)})`).toBe(0);
    expect.soft(legacyRoleId(A, LATE_ROW.title!, 'MID', 'Depot', SUB.hmA), 'the late candidate\'s values give G1\'s role id').toBe(g1.id);
    onlyRoleAdded('late candidate', late, fourth.tables, LATE, g1.id);
    expect.soft(JSON.stringify(roleRaw(fourth.tables, A, g1.id)), 'G1\'s role row is byte for byte as before (its opened_at is not moved to the late date)').toBe(JSON.stringify(roleRaw(late, A, g1.id)));
    expect.soft(changedRows(late, fourth.tables), 'only the late candidate changed').toEqual([`${TABLE.state} CANDIDATE#${LATE} SAGA`]);
    expect.soft(attach([...DEV, '--check'], { tables: fourth.tables }).code, '--check exits 0 again').toBe(0);
  });

  // ---------------------------------------------------------------- AC-12

  test('AC-12 Safety: wrong account, missing prod yes, bad company id are refused with nothing read; a concurrent writer wins; a failed write leaves no candidate on a missing role; no delete, no other Scan, no model', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(6 * 60_000);
    expect(existsSync(SCRIPT), 'scripts/recruitment/attach-roles.mjs exists').toBe(true);
    const t = world();
    const refusals: [string, string[], (typeof STS)['dev']][] = [
      ['--env prod, signed in to the dev account', ['--env', 'prod', '--tenant', A], STS.dev],
      ['--env prod --apply --prod-account, signed in to the dev account', ['--env', 'prod', '--tenant', A, '--apply', '--prod-account', PROD_ACCOUNT], STS.dev],
      ['--env dev, signed in to the prod account', ['--env', 'dev', '--tenant', A], STS.prod],
      ['--env dev --apply, signed in to the prod account', ['--env', 'dev', '--tenant', A, '--apply'], STS.prod],
      ['an account that cannot be found out (empty)', ['--env', 'dev', '--tenant', A, '--apply'], { ...STS.dev, Account: '' }],
      ['an account that is not an account number', ['--env', 'dev', '--tenant', A, '--apply'], { ...STS.dev, Account: 'unknown' }],
      ['--apply on prod without --prod-account', ['--env', 'prod', '--tenant', A, '--apply'], STS.prod],
      ['--apply on prod with another number', ['--env', 'prod', '--tenant', A, '--apply', '--prod-account', '111111111111'], STS.prod],
      ['no --tenant', ['--env', 'dev', '--apply'], STS.dev],
      ['--tenant with capitals', ['--env', 'dev', '--tenant', 'ten_AAAAAAAAAAAAAAAAAAAAAAAAAA', '--apply'], STS.dev],
      ['--tenant one short', ['--env', 'dev', '--tenant', A.slice(0, -1), '--apply'], STS.dev],
      ['--tenant one long', ['--env', 'dev', '--tenant', `${A}a`, '--apply'], STS.dev],
      ['--tenant without ten_', ['--env', 'dev', '--tenant', A.slice(4), '--apply'], STS.dev],
      ['--tenant with no value', ['--env', 'dev', '--tenant', '--apply'], STS.dev],
      ['no --env', ['--tenant', A, '--apply'], STS.dev],
      ['--env staging', ['--env', 'staging', '--tenant', A, '--apply'], STS.dev],
    ];
    for (const [label, args, sts] of refusals) nothingRead(label, t, attach(args, { tables: t, sts }));

    // The allowed prod runs (so a refusal above is not a script that refuses prod altogether): a dry run, and an apply with the yes.
    const prodDry = attach(['--env', 'prod', '--tenant', A], { tables: t, sts: STS.prod });
    expect.soft([prodDry.code, countsIn(prodDry.output).attach], `a prod dry run on the prod account runs and counts (${how(prodDry)})`).toEqual([0, COUNTS.attach]);
    expect.soft(changedRows(t, prodDry.tables), 'and writes nothing').toEqual([]);
    const prodApply = attach(['--env', 'prod', '--tenant', A, '--apply', '--prod-account', PROD_ACCOUNT], { tables: t, sts: STS.prod });
    expect.soft(prodApply.code, `a prod apply with --prod-account ${PROD_ACCOUNT} on the prod account runs (${how(prodApply)})`).toBe(0);
    expect.soft(sagaOf(prodApply.tables, L.driver1)['role_id'], 'and attaches').toBe(groupOf(L.driver1).id);

    // A concurrent writer: the row the script's first candidate write aims at gets another role_id just before that write.
    const other = 'role-other-writer-rec13b';
    const race = attach([...DEV, '--apply'], { tables: t, flipOnUpdate: { table: TABLE.state, set: { role_id: { S: other } } } });
    const raced = rowsOf(race.tables, TABLE.state).filter((x) => x['role_id'] === other);
    expect.soft(raced.length, `exactly one row carries the other writer's role (${how(race)})`).toBe(1);
    if (raced[0]) {
      const id = String(raced[0]['candidateId']);
      expect.soft(sagaOf(race.tables, id), 'that row is as the other writer left it').toEqual({ ...sagaOf(t, id), role_id: other });
    }
    const wrong = GROUPS.flatMap((g) => g.members.filter((id) => ![undefined, g.id, other].includes(sagaOf(race.tables, id)['role_id'])));
    expect.soft(wrong, 'no other candidate got a role that is not its group\'s').toEqual([]);

    // A role row already there (made by an earlier run, or by hand) is kept as it is; its candidates join it.
    const g1 = groupOf(L.driver1);
    const planted = structuredClone(t);
    planted[ROLES_TABLE] = [...(planted[ROLES_TABLE] ?? []), av({ pk: `TENANT#${A}`, sk: `ROLE#${g1.id}`, tenant_id: A, role_id: g1.id, job_title: 'Planted earlier', department: 'Depot', level: 'MID', hiring_manager_id: SUB.hmA, criteria: [{ key: 'kept', label: 'Kept' }], panel_size: 2, status: 'OPEN', legacy: true, opened_at: '2020-01-01T00:00:00.000Z', opened_by: 'someone-earlier' })];
    const kept = attach([...DEV, '--apply'], { tables: planted });
    expect.soft(kept.code, `the apply runs with the role already there (${how(kept)})`).toBe(0);
    expect.soft(JSON.stringify(roleRaw(kept.tables, A, g1.id)), 'the existing role row is byte for byte as it was').toBe(JSON.stringify(roleRaw(planted, A, g1.id)));
    for (const id of g1.members) expect.soft(sagaOf(kept.tables, id)['role_id'], `${id} joins the existing role`).toBe(g1.id);

    // A role write that fails (not a condition): none of that group's candidates gets the role id, nothing is printed but counts and
    // ids, and the run does not end as a success.
    const failed = attach([...DEV, '--apply'], { tables: t, fail: { service: 'dynamodb', ops: ['PutItem'], nth: 1, name: 'ProvisionedThroughputExceededException', message: `Throughput exceeded while writing ${PERSONAL.firstName} ${PERSONAL.lastName}` } });
    const firstPut = failed.aws.find((c) => c.service === 'dynamodb' && c.op === 'PutItem');
    const lost = GROUPS.find((g) => firstPut && JSON.stringify(firstPut.input?.Item ?? {}).includes(g.id));
    expect.soft(lost, `the first role write names one of the groups (${how(failed)})`).toBeTruthy();
    if (lost) for (const id of lost.members) expect.soft(sagaOf(failed.tables, id)['role_id'], `${id} is not attached to a role that was not written`).toBeUndefined();
    expect.soft(failed.code, 'a run with a failed write does not end as a success').not.toBe(0);
    nothingPersonal('failed write', failed);

    // What the script may touch, as it runs (the full apply above) and as text.
    const r = attach([...DEV, '--apply'], { tables: t });
    expect.soft([...new Set(r.aws.map((c) => c.service))].filter((s) => s !== 'dynamodb' && s !== 'sts'), 'it calls DynamoDB (and STS, through the SDK or the aws command) only').toEqual([]);
    expect.soft(r.aws.filter((c) => c.service === 'dynamodb' && !['Scan', 'Query', 'GetItem', 'BatchGetItem', 'PutItem', 'UpdateItem'].includes(c.op)).map((c) => c.op), 'no DeleteItem, BatchWriteItem or transaction').toEqual([]);
    expect.soft([...new Set(r.aws.filter((c) => c.op === 'Scan').map((c) => c.table))], 'a Scan, if any, is of the candidate table only').toEqual(r.aws.some((c) => c.op === 'Scan') ? [TABLE.state] : []);
    expect.soft(tablesOf(r).filter((x) => ![TABLE.state, TABLE.config, ROLES_TABLE].includes(x) && !/tenants$/.test(x)), 'it reads only the candidate, settings, roles and company tables').toEqual([]);
    expect.soft([...new Set(r.writes.map((c) => c.table))].sort(), 'it writes the candidate and roles tables only').toEqual([ROLES_TABLE, TABLE.state].sort());
    const code = existsSync(SCRIPT) ? stripJs(readFileSync(SCRIPT, 'utf8')) : '';
    expect.soft(/DeleteItem|BatchWriteItem|DeleteCommand/.test(code), 'the script holds no DeleteItem').toBe(false);
    expect.soft(/bedrock|anthropic|openai|InvokeModel|ai-guard|ai_calls/i.test(code), 'the script holds no call to a model').toBe(false);
    const scans = [...code.matchAll(/ScanCommand\s*\(\s*\{[\s\S]{0,200}?TableName\s*:\s*([^,}\n]+)/g)].map((m) => m[1]!.trim());
    expect.soft(scans.every((s) => /STATE|talent-flow-state/i.test(s)), `every Scan in the script names the candidate table (${scans.join(', ')})`).toBe(true);
    // The dev workflow never runs it against prod.
    const lines = workflowSteps().flatMap((s) => attachLines(s.text));
    expect.soft(lines.length, 'the dev workflow runs the attach script').toBeGreaterThan(0);
    expect.soft(lines.filter((l) => /--env(=|\s+)["']?prod\b|--prod-account/.test(l)), 'no line of the dev workflow passes --env prod or --prod-account').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-13 (no backend: the dev step, the seed rows)

  test('AC-13 (no backend) The dev step: after the stage move and before the tests, a dry run on company A and --apply then --check on the walk company C only; the seed writes C\'s four rows', async ({}, testInfo) => {
    once(testInfo.project.name);
    const steps = workflowSteps();
    const at = (re: RegExp) => steps.findIndex((s) => re.test(s.text));
    const attachAt = at(/attach-roles\.mjs/);
    expect(attachAt, 'a step of app-e2e-dev.yml runs scripts/recruitment/attach-roles.mjs').toBeGreaterThanOrEqual(0);
    expect.soft(attachAt > at(/seed-dev\.py/) && attachAt > at(/migrate-stages\.mjs/), 'it comes after the seed and after the stage move').toBe(true);
    expect.soft(attachAt < at(/npm run e2e:acceptance/), 'and before the acceptance tests run').toBe(true);
    const step = steps[attachAt]!.text;
    const lines = attachLines(step);
    const WALK = devIds().tenant;
    const vars = new Map([...step.matchAll(/(\w+)=["']?(ten_[0-9a-z]{26})["']?/g)].map((m) => [m[1]!, m[2]!]));
    const tenantOf = (l: string) => { const v = argOf(l, '--tenant') ?? ''; const name = v.replace(/^\$\{?|\}$/g, ''); return v.startsWith('$') ? (vars.get(name) ?? `$${name}`) : v; };
    const isC = (l: string) => tenantOf(l) === WALK;
    expect.soft(lines.every((l) => argOf(l, '--env') === 'dev'), 'every run passes --env dev').toBe(true);
    expect.soft(lines.filter((l) => /--env(=|\s+)["']?prod\b|--prod-account/.test(l)), 'no run passes --env prod or --prod-account').toEqual([]);
    const dry = lines.filter((l) => !/--apply|--check/.test(l));
    expect.soft(dry.length >= 1 && dry.every((l) => !isC(l) && tenantOf(l).startsWith('$')), 'a dry run on the company read from the tfvars').toBe(true);
    expect.soft(/founding_tenant_id/.test(step) && /infra\/env\/dev\.tfvars/.test(step), 'the dry run\'s company is founding_tenant_id of infra/env/dev.tfvars').toBe(true);
    const apply = lines.findIndex((l) => /--apply/.test(l));
    const check = lines.findIndex((l) => /--check/.test(l));
    expect.soft(apply >= 0 && check > apply, '--apply, then --check').toBe(true);
    expect.soft(lines.filter((l) => /--apply|--check/.test(l)).every(isC), `--apply and --check run on the walk company ${WALK} only`).toBe(true);
    expect.soft(lines.filter((l) => /--apply/.test(l)).length, 'one --apply').toBe(1);
    // The seed writes the four rows of support/rec-13b/dev-ids.json in company C.
    const seed = readFileSync(SEED, 'utf8').replace(/"""[\s\S]*?"""|'''[\s\S]*?'''/g, '').replace(/^\s*#.*$/gm, '');
    expect.soft(/rec-13b/.test(seed) && /dev-ids\.json/.test(seed), 'seed-dev.py reads support/rec-13b/dev-ids.json').toBe(true);
    // The rows carry none of the walk's company A markers (the walk reads hr-c's answers for them), and robot addresses only.
    const ids = devIds();
    const walk = JSON.parse(readFileSync(join(__dirname, 'support', 'ten-04', 'dev-ids.json'), 'utf8')) as Record<string, any>;
    const markers = [...Object.entries(walk).filter(([k]) => k !== 'names' && k !== '_note').map(([, v]) => String(v)), ...(walk['names'] as string[])];
    const text = JSON.stringify(ids.candidates);
    expect.soft(markers.filter((m) => text.includes(m)), 'no company A walk marker in C\'s rows').toEqual([]);
    expect.soft(Object.values(ids.candidates).every((c) => c.email.endsWith('@blackhole.postmarkapp.com')), 'robot addresses only').toBe(true);
    expect.soft(ids.tenant, 'company C is the walk company of seed-dev.py').toBe('ten_c3w4lkc0mpanyc0000000000ab');
    const roles = devRoles(ids);
    expect.soft(roles.open, 'open1 and open2 share one role').toBe(legacyRoleId(ids.tenant, ids.candidates.open2.title, 'MID', 'Yard', ids.hiringManagerId));
    expect.soft(roles.closed, 'Hired is its own role').not.toBe(roles.open);
  });

  // ---------------------------------------------------------------- AC-13 (pepla-dev)

  test('AC-13 The dev step ran on pepla-dev: company A is untouched by the dry run; C is attached (--check 0); hr-c lists C\'s legacy roles with the seeded counts and the no-manager row has no role; A cannot see C\'s roles @pepla-dev', async ({ page }, testInfo) => {
    test.skip(!ON_DEV, 'pepla-dev only: the no-backend run covers this in AC-9 to AC-12 and the AC-13 text check.');
    test.skip(testInfo.project.name !== 'desktop-1280', 'pepla-dev: once, at one width.');
    test.setTimeout(6 * 60_000);
    const env = (k: string) => process.env[k] ?? '';
    const login = (p: string) => ({ email: env(`${p}_EMAIL`), password: env(`${p}_PASSWORD`) });
    const logins = { hr: login('E2E_HR'), walkC: login('E2E_HR_C') };
    for (const [who, l] of Object.entries(logins)) expect(l.email && l.password, `the ${who} test login is set`).toBeTruthy();
    const ids = devIds();
    const roles = devRoles(ids);
    const tfvars = readFileSync(join(REPO, 'infra', 'env', 'dev.tfvars'), 'utf8');
    const founding = /^\s*founding_tenant_id\s*=\s*"(ten_[0-9a-z]{26})"/m.exec(tfvars)?.[1] ?? '';
    expect(founding, 'infra/env/dev.tfvars names the founding company').not.toBe('');

    // The script's read-only modes, run here with the run's own dev sign-in: C has nothing left; A's dry run still runs and counts.
    const run = (args: string[]) => {
      try { return { code: 0, out: execFileSync(process.execPath, [SCRIPT, ...args], { cwd: REPO, encoding: 'utf8', timeout: 120_000, stdio: ['ignore', 'pipe', 'pipe'] }) }; } catch (e: any) { return { code: typeof e.status === 'number' ? e.status : 1, out: `${e.stdout ?? ''}${e.stderr ?? ''}` }; }
    };
    const check = run(['--env', 'dev', '--tenant', ids.tenant, '--check']);
    expect.soft(check.code, `--check on company C exits 0 after the workflow's apply (${check.out.slice(-300)})`).toBe(0);
    const dryA = run(['--env', 'dev', '--tenant', founding]);
    expect.soft(dryA.code, `a dry run on company A exits 0 (${dryA.out.slice(-300)})`).toBe(0);
    expect.soft(Object.keys(countsIn(dryA.out)).sort(), 'it prints the five counts').toEqual(Object.keys(LABELS).sort());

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
    const get = async (token: string, path: string) => {
      const r = await page.request.fetch(`${tfApi}${path}`, { method: 'GET', headers: { Authorization: `Bearer ${token}` }, failOnStatusCode: false });
      let body: any = {};
      try { body = await r.json(); } catch { /* not JSON */ }
      return { status: r.status(), body };
    };
    const [hr, walkC] = await Promise.all([signIn(logins.hr), signIn(logins.walkC)]);
    expect(claimsOf(walkC).tenant_id, 'hr-c belongs to the walk company C').toBe(ids.tenant);

    // Company A's role-less seed row with a hiring manager and a title (INT-UI-05's candidate) still has no role.
    const intUi05 = String((JSON.parse(readFileSync(join(__dirname, 'support', 'int-ui', 'dev-ids-05.json'), 'utf8')) as Record<string, unknown>)['candidate']);
    const a = await get(hr, `/v1/candidates/${encodeURIComponent(intUi05)}`);
    expect.soft([a.status, a.body?.role_id ?? null], `company A's legacy candidate ${intUi05} still has no role_id (A is never applied)`).toEqual([200, null]);

    // Company C, as hr-c: the two legacy roles with the seeded counts.
    const list = await get(walkC, '/v1/roles');
    expect(list.status, 'hr-c lists C\'s roles').toBe(200);
    const byId = new Map(((list.body?.roles ?? []) as any[]).map((x) => [x.role_id, x]));
    const open = byId.get(roles.open);
    const closed = byId.get(roles.closed);
    expect.soft(open ? [open.legacy, open.status, open.candidate_count, open.level] : 'not listed', `the Yard picker role ${roles.open}: legacy, OPEN, two open candidates`).toEqual([true, 'OPEN', 2, 'MID']);
    expect.soft(closed ? [closed.legacy, closed.status, closed.candidate_count] : 'not listed', `the Gate clerk role ${roles.closed}: legacy, CLOSED, none open`).toEqual([true, 'CLOSED', 0]);
    for (const [k, want] of [['open1', roles.open], ['open2', roles.open], ['hired', roles.closed]] as const) {
      const c = await get(walkC, `/v1/candidates/${encodeURIComponent(ids.candidates[k].id)}`);
      expect.soft([c.status, c.body?.role_id], `${k} carries its role`).toEqual([200, want]);
    }
    const all = await get(walkC, '/v1/candidates?limit=100');
    expect(all.status, 'hr-c lists C\'s candidates').toBe(200);
    const rows = (Array.isArray(all.body) ? all.body : all.body?.candidates ?? all.body?.items ?? []) as any[];
    const noHm = rows.find((x) => (x.candidateId ?? x.id ?? x.candidate_id) === ids.candidates.noHm.id);
    expect.soft(noHm ? noHm.role_id ?? null : 'not listed', 'the no-hiring-manager row shows with no role_id').toBeNull();

    // Company A's HR does not see C's legacy roles.
    const aList = await get(hr, '/v1/roles');
    expect.soft(((aList.body?.roles ?? []) as any[]).map((x) => x.role_id).filter((id: string) => id === roles.open || id === roles.closed), 'A\'s HR lists none of C\'s roles').toEqual([]);
    for (const id of [roles.open, roles.closed]) expect.soft((await get(hr, `/v1/roles/${encodeURIComponent(id)}`)).status, `A's HR gets 404 on ${id}`).toBe(404);
  });
});
