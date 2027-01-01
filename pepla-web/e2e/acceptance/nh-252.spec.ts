import { isNh458Iam } from './support/nh-458/older'; // child lock nh-458.1
import { isNh527Iam } from './support/nh-527/older'; // child lock nh-527.1
import { isNh545Iam } from './support/nh-545/older'; // child lock nh-545.1
import { isNh528Iam } from './support/nh-528/older'; // child lock nh-528.1
import { isNh365Resource } from './support/nh-365/terraform'; // child lock nh-365.1
import { isNh390Resource } from './support/nh-390/grants'; // child lock of nh-390 (NH-390 step A)
import { isNh369Resource } from './support/nh-369/terraform'; // child lock nh-252.4
import { isNh370Resource } from './support/nh-370/terraform'; // child lock nh-370.1
import { isNh371Resource } from './support/nh-371/terraform'; // child lock nh-252.7
import { isNh372Resource } from './support/nh-372/terraform'; // child lock nh-252.9
import { isNh380Resource } from './support/nh-380/terraform'; // child lock nh-252.15
import { isNh371DailyResource } from './support/nh-371-daily/terraform'; // child lock nh-252.10
import { isNh373Resource } from './support/nh-373/terraform'; // child lock nh-252.11
import { isNh391Resource } from './support/nh-391/grants'; // child lock nh-391.1
import { isNh393Resource } from './support/nh-393/grants'; // child lock nh-393.1
import { isNh397Resource } from './support/nh-397/grants'; // child lock nh-397.1
import { isNh396Resource } from './support/nh-396-older/grants'; // child lock nh-396.1
import { isNh394Resource } from './support/nh-394-older/grants'; // child lock nh-394.1
import { isNh373MailResource } from './support/nh-373-mail-older/grants'; // child lock nh-373-mail.1
import { isNh376Resource } from './support/nh-376-older/grants'; // child lock nh-376.1
import { isNh379Resource } from './support/nh-379-older/grants'; // child lock nh-252.16
import { isNh375Resource } from './support/nh-375-older/grants'; // child lock nh-375.1
import { isNh321Resource } from './support/nh-321-older/grants'; // child lock nh-321.1
import { isNh385Resource } from './support/nh-385/grants'; // child lock of nh-385
import { isNh306Resource } from './support/nh-306/grants'; // child lock nh-252.13
import { NH302_BLOCK, nh302BlockWithout } from './support/nh-302/grants'; // child lock nh-302.1
import { excusedAddr } from './support/nh-261-b/removal'; // child lock nh-252.3
import { NH298_BLOCK, nh298BlockWithout } from './support/nh-298/grants'; // child lock nh-298.1
import { NH406_BLOCK, nh406BlockWithout } from './support/nh-252.12/grants'; // child lock nh-252.12
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { REPO } from './support/nh-252/lambda-harness';
import { resourcesOf } from './support/nh-252/iam';
import { policyLines } from './support/nh-252/iam';
import { A, B, TABLE, ask, bodyOf, describe, statusOf } from './support/nh-252/world';
import { C } from './support/nh-252/callers';
import {
  CONFIG_TABLE, STATE_TABLE, ROLES_TABLE, WALK_CANDIDATE, addBody, denied, describeGrants, dynamoLines, grantOf, linesOf, policiesOf, route, walkTables,
} from './support/nh-252/walk';
import { NH252_GAINED, NH252_LOST, isNh252Gained, isNh252Lost } from './support/nh-252/grants';
import { SCOPED, inventory, scopedText } from './support/nh-252/text';
import { isNh2521New } from './support/nh-252.1/grants'; // child lock nh-252.1
import { attributes } from './support/infra-harness';
import { NH433_BLOCK, nh433BlockWithout } from './support/nh-433-older/grants'; // child lock nh-252.14

/**
 * NH-252 · REC-12 before prod: narrow the wide permissions on the settings functions (NH-252, epic NH-234). Red (D-252.1).
 * One test per acceptance criterion, written from the card before any code. Spec: /mnt/project-files/onboarding-cards/specs/NH-252.md
 * (decisions D-252.1 to D-252.5 in onboarding-cards/DECISIONS.md). Notes: onboarding-cards/specs/NH-252-tests-for-review.md
 * (the bar: "What these tests must catch").
 *
 * AC-1 to AC-5 read both Terraform stacks (infra/ and talent-flow-infra/) as text, the way the older IAM locks do (support/nh-252/iam.ts is
 * policyLines() copied from rec-12). AC-6 runs the three real handlers, each call in a fresh Node process, against a fake AWS (support/nh-252/
 * fake-aws, NH-249's copy unchanged) and judges every recorded DynamoDB call on the config and state tables against the role's policies in
 * Terraform. AC-7 reads the exemption helper (support/nh-252/grants.ts) and the older locks that use it. AC-8 is judged on pepla-dev by tests
 * that already exist: here it is a text check that they are still there and still run. Nothing here calls AWS or any AI.
 *
 * This lock is built on acceptance-lock/nh-249 (rule 3: both locks change rec-12.spec.ts). Its one change to rec-12 is AC-8's line "its role may
 * GetItem and Query the config table" (rule 4); the older IAM checks that compare a role with a frozen baseline are moved through grants.ts (D-252.4).
 *
 * Pinned by the test writer where the card is silent (each is in the review notes for the BA to confirm, D-T-252.1 to D-T-252.6):
 *  - D-T-252.1 The grant walk judges the config table and the state table only (the tables this card narrows). The tenants table, the roles table,
 *    the request-key table and KMS are not narrowed here, so a call on them is not judged.
 *  - D-T-252.2 A line is read as a grant by table and index: a Query on an index needs the index's own resource (`.../index/NAME`), as DynamoDB
 *    checks it; a resource `table/<name>/index/*` or `table/*` allows any index, and is what AC-1 to AC-3 refuse.
 *  - D-T-252.3 AC-5's text diff is read statement by statement for the five resources of rule 6 (statements that name an index, or carry one of the
 *    six develop names, may change; every other statement and the block around them must be as on develop fee10cc), and by address, for_each,
 *    name and role for every IAM resource of both stacks. A later card that adds an IAM resource moves this line with a child lock, as for the
 *    older IAM locks.
 *  - D-T-252.4 "No .js or .mjs file changed" is not a test (a pinned hash would break every later card that changes a handler, NH-249's
 *    build included). The walk runs the real handlers, and the build review reads the diff.
 *  - D-T-252.5 The versioned GetItem of AC-6 is made to run by a world in which company A has saved version 2 of every locked setting while the
 *    candidate is locked to version 1.
 *  - D-T-252.6 AC-8 is a text check: rec-12 AC-9 (a settings save, a candidate added, a candidate moved, one pepla-dev run of all three functions)
 *    and rec-03 AC-11 (moves) are @pepla-dev tests that the pepla-dev workflow still names. rec-15b and rec-01 have no pepla-dev test that adds a candidate.
 */

const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS or reads files.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};

const INDEX = 'GSI1-active-configs';
const ONLY = (xs: string[]) => [...xs].sort();
/** Every line of a role that is wider than a named table or a named index: a `*` action, `index/*`, `table/*`, or a `*` resource that is not X-Ray. */
const tooWide = (lines: string[]) =>
  lines.filter((l) => {
    const g = grantOf(l);
    if (g.effect !== 'Allow') return false;
    if (/\*/.test(g.action.split(':')[1] ?? '') ) return true;
    if (g.resource === '*') return !/^xray:/.test(g.action);
    return /\/index\/\*$/.test(g.resource) || /:table\/\*$/.test(g.resource) || /table\/[^/]*\*/.test(g.resource);
  });

test.describe('NH-252 · Narrow the wide permissions on the settings functions', () => {
  // ---------------------------------------------------------------- control

  test('Control: the three roles are found in Terraform, the walk world answers, and the frozen develop baseline is there', async ({}, testInfo) => {
    once(testInfo.project.name);
    for (const fn of ['manageTalentFlowConfig', 'advanceCandidateStage', 'createCandidate']) {
      expect(linesOf(fn).length, `${fn}: its role has policy lines in Terraform`).toBeGreaterThan(5);
    }
    expect(policiesOf('advanceCandidateStage').map((p) => p.key), 'advanceCandidateStage: its role policy and the two infra patches are all found').toEqual(
      expect.arrayContaining(['infra/advance_stage_state_query', 'infra/config_table_query', 'talent-flow-infra/advance_candidate_stage']));
    expect([CONFIG_TABLE, STATE_TABLE], 'the table names come from the Terraform locals').toEqual(['talent-flow-config', 'talent-flow-state']);
    const t = walkTables();
    const read = ask('manageTalentFlowConfig', C.recruiter, { method: 'GET', query: { configType: 'STAGE_CONFIG', active: 'true' } }, { tables: t });
    expect([statusOf(read), bodyOf(read)?.version], `a recruiter reads company A's STAGE_CONFIG: version 2 is active in the walk world (${describe(read)})`).toEqual([200, 2]);
    const keep = ask('manageTalentFlowConfig', C.recruiter, { method: 'GET', query: { configType: 'RETENTION', active: 'true' } }, { tables: t });
    expect([statusOf(keep), bodyOf(keep)?.version], `and RETENTION (not a locked type) stays at version 1 (${describe(keep)})`).toEqual([200, 1]);
    const base = JSON.parse(readFileSync(join(__dirname, 'support', 'nh-252', 'baseline-fee10cc', 'iam-blocks.json'), 'utf8'));
    expect([base.inventory.length > 250, SCOPED.filter((k) => !(k in base.scoped))], 'the baseline holds every IAM resource of develop fee10cc, and the five resources of rule 6 statement by statement').toEqual([true, []]);
  });

  // ---------------------------------------------------------------- AC-1

  test('AC-1 manageTalentFlowConfig: on the config table GetItem, PutItem, UpdateItem and Query on the table and Query on the one index it uses; nothing on index/* or any other index; no * action, no table/*', async ({}, testInfo) => {
    once(testInfo.project.name);
    const lines = linesOf('manageTalentFlowConfig');
    expect.soft(describeGrants(lines, CONFIG_TABLE), 'on the config table: the four table actions of today, and Query on GSI1-active-configs, nothing else (so no index/*, no other index)').toEqual(
      ONLY(['GetItem table', 'PutItem table', 'Query table', 'UpdateItem table', `Query index ${INDEX}`]));
    expect.soft(tooWide(lines), 'no * action, no index/*, no table/*, no * resource (X-Ray aside) on any policy of its role, in either folder').toEqual([]);
    expect.soft(lines.filter((l) => /^Deny /.test(l)), 'no Deny line (the card narrows by naming, not by denying)').toEqual([]);
    expect.soft(lines.filter((l) => /dynamodb:(Scan|Delete|BatchWrite|BatchGet)/.test(l)), 'no Scan, Delete or Batch action').toEqual([]);
    expect.soft(lines.filter((l) => grantOf(l).table === STATE_TABLE), 'and nothing on the state table (it holds none today)').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-2

  test('AC-2 advanceCandidateStage: across all its policies no index/* and no table/*; the state table Query on the table only, and GetItem, UpdateItem, PutItem; the config table GetItem and Query on the table and Query on the one index', async ({}, testInfo) => {
    once(testInfo.project.name);
    const policies = policiesOf('advanceCandidateStage');
    const lines = policies.flatMap((p) => p.pairs);
    expect.soft(policies.map((p) => p.key), 'its policies: its own, the two infra patches, its modules read, nothing else new').toEqual(
      expect.arrayContaining(['infra/advance_stage_state_query', 'infra/config_table_query', 'talent-flow-infra/advance_candidate_stage', 'talent-flow-infra/advance_candidate_stage_modules_read']));
    expect.soft(tooWide(lines), 'no * action, no index/*, no table/*, no * resource (X-Ray aside) in any of them, in either folder').toEqual([]);
    expect.soft(describeGrants(lines, STATE_TABLE), 'the state table: Query on the table only (no state index), and GetItem, UpdateItem, PutItem as today').toEqual(
      ONLY(['GetItem table', 'PutItem table', 'Query table', 'UpdateItem table']));
    expect.soft(describeGrants(lines, CONFIG_TABLE), 'the config table: GetItem and Query on the table, Query on GSI1-active-configs, nothing else').toEqual(
      ONLY(['GetItem table', 'Query table', `Query index ${INDEX}`]));
    expect.soft(lines.filter((l) => /^Deny /.test(l)), 'no Deny line').toEqual([]);
    expect.soft(lines.filter((l) => /dynamodb:(Scan|Delete|BatchWrite|BatchGet)/.test(l)), 'no Scan, Delete or Batch action').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-3

  test('AC-3 The shared config patch: config_table_query keeps its address, its five for_each keys and its name; each gets Query and GetItem on the config table and Query on the one index, and no index/*', async ({}, testInfo) => {
    once(testInfo.project.name);
    const blocks = resourcesOf('infra', 'aws_iam_role_policy').filter((b) => b.labels[1] === 'config_table_query');
    expect(blocks.length, 'one aws_iam_role_policy "config_table_query" in infra/ (a split per role would be five resources and a delete)').toBe(1);
    const a = attributes(blocks[0]!.body);
    expect.soft(a.get('for_each'), 'it still loops over toset(local.config_query_lambdas)').toBe('toset(local.config_query_lambdas)');
    expect.soft(a.get('name'), 'its name is still "config-table-query"').toBe('"config-table-query"');
    expect.soft(a.get('role'), 'its role is still "talent-flow-role-${each.key}"').toBe('"talent-flow-role-${each.key}"');
    const list = /config_query_lambdas\s*=\s*\[([^\]]*)\]/.exec(readFileSync(join(REPO, 'infra', 'iam-patches.tf'), 'utf8'))?.[1] ?? '';
    expect.soft([...list.matchAll(/"([^"]+)"/g)].map((m) => m[1]), 'config_query_lambdas holds the same five, in the same order').toEqual(
      ['advanceCandidateStage', 'scheduleInterview', 'submitVote', 'completeEvaluation', 'sendTalentFlowNotification']);
    const pairs = policyLines()['infra/config_table_query']?.pairs ?? [];
    expect.soft(describeGrants(pairs, CONFIG_TABLE), 'each of the five: GetItem and Query on the config table, Query on GSI1-active-configs, nothing else').toEqual(
      ONLY(['GetItem table', 'Query table', `Query index ${INDEX}`]));
    expect.soft(pairs.length, 'and no line on any other resource').toBe(3);
    expect.soft(tooWide(pairs), 'no index/*, no table/*').toEqual([]);
    expect.soft(pairs.filter((l) => /dynamodb:GetItem /.test(l) && grantOf(l).index !== undefined), 'no GetItem on the index (nothing reads an index with GetItem)').toEqual([]);
    // The other index-wide patches are not this card's: the state patch keeps its address and name and names the state table only.
    const state = resourcesOf('infra', 'aws_iam_role_policy').filter((b) => b.labels[1] === 'advance_stage_state_query');
    expect.soft([state.length, attributes(state[0]?.body ?? '').get('name'), attributes(state[0]?.body ?? '').get('role')], 'advance_stage_state_query keeps its address, name and role').toEqual([1, '"state-table-query"', '"talent-flow-role-advanceCandidateStage"']);
    expect.soft(describeGrants(policyLines()['infra/advance_stage_state_query']?.pairs ?? [], STATE_TABLE), 'and it holds Query on the state table only (rule 2)').toEqual(['Query table']);
  });

  // ---------------------------------------------------------------- AC-4

  test('AC-4 createCandidate: no GetItem on the config table, and Query on GSI1-active-configs as before; its code makes no GetItem on the config table', async ({}, testInfo) => {
    once(testInfo.project.name);
    const lines = linesOf('createCandidate');
    expect.soft(describeGrants(lines, CONFIG_TABLE), 'its role holds Query on GSI1-active-configs on the config table and nothing else (no GetItem)').toEqual([`Query index ${INDEX}`]);
    expect.soft(tooWide(lines), 'no * action, no index/*, no table/*').toEqual([]);
    // The code does not need the grant (the reason it can go), and a change that makes it need it is caught here and by AC-6.
    const r = route('createCandidate', 'POST /v1/candidates', C.recruiter, { body: addBody('idem-52-ac4') }, walkTables(), { ROLES_TABLE_NAME: ROLES_TABLE });
    expect.soft(statusOf(r), `a Recruiter adds a candidate to the open role (${describe(r)})`).toBe(201);
    expect.soft(dynamoLines(r).filter((l) => l.startsWith('GetItem') && l.endsWith(CONFIG_TABLE)), 'it makes no GetItem on the config table').toEqual([]);
    expect.soft(dynamoLines(r).filter((l) => l === `Query ${CONFIG_TABLE}/index/${INDEX}`).length, 'and it does Query the active index (the lock of the new candidate)').toBeGreaterThan(0);
    // Rule 4: the moved line of rec-12 AC-8 is in the locked file, and says what the rule says.
    const rec12 = readFileSync(join(__dirname, 'rec-12.spec.ts'), 'utf8');
    expect.soft(rec12, 'rec-12.spec.ts AC-8 asks for GetItem only of a reader whose code GetItems the config table (rule 4)').toMatch(/NH-252 \(rule 4\)/);
    expect.soft(rec12, 'and no longer asks every reader for it').not.toMatch(/its role may GetItem and Query the config table`\)\.toEqual\(\[\]\)/);
  });

  // ---------------------------------------------------------------- AC-5

  test('AC-5 No deletes, no new things: the same IAM resources, for_each lists, names and roles as develop fee10cc; nothing outside the six statements and two patches; no table item', async ({}, testInfo) => {
    once(testInfo.project.name);
    const base = JSON.parse(readFileSync(join(__dirname, 'support', 'nh-252', 'baseline-fee10cc', 'iam-blocks.json'), 'utf8')) as { inventory: ReturnType<typeof inventory>; scoped: Record<string, string[]> };
    const now = inventory(REPO);
    const was = new Map(base.inventory.map((e) => [e.addr, e]));
    const is = new Map(now.map((e) => [e.addr, e]));
    expect.soft([...was.keys()].filter((k) => !is.has(k) && !excusedAddr(k)), 'no aws_iam_role or aws_iam_role_policy (or attachment) is gone: nothing to destroy').toEqual([]); // child lock nh-252.3: NH-261 step B takes the public employee lookup away (nh-261-b.spec.ts judges it; excused only once the removal is whole)
    // Child lock nh-252.1: ASK-REC-02 step A's one talentFlowAiChat policy is left out, only while it is exactly as pinned (support/nh-252.1/grants.ts); ask-rec-02.spec.ts AC-15 judges it.
    expect.soft(now.filter((e) => !was.has(e.addr) && !isNh2521New(e) && !isNh458Iam(e.addr) && !isNh527Iam(e.addr) /* child lock nh-527.1 */ && !isNh545Iam(e.addr) /* child lock nh-545.1 */ && !isNh528Iam(e.addr) /* child lock nh-528.1 */ /* child lock nh-458.1: the help desk's three roles and their policies, only while each holds exactly its lines; nh-458.spec.ts AC-10 */ && !isNh379Resource(e.addr) /* child lock nh-252.16: readRequestProof's role and policy, exact labels; nh-379.spec.ts AC-16 judges them */ && !isNh365Resource(e.addr) /* child lock nh-365.1 */ && !isNh369Resource(e.addr) && !isNh370Resource(e.addr) && !isNh371Resource(e.addr) && !isNh371DailyResource(e.addr) /* child lock nh-252.10 */ && !isNh373Resource(e.addr) /* child lock nh-252.11 */ && !isNh391Resource(e.addr) /* child lock nh-391.1 */ && !isNh393Resource(e.addr) && !isNh385Resource(e.addr) /* child lock of nh-385: getCandidateEvents' config read policy, exact label; nh-385.spec.ts AC-11 judges it */ && !isNh397Resource(e.addr) && !isNh396Resource(e.addr) /* child lock nh-396.1: NH-396 step A's three roles and policies, exact labels; nh-396.spec.ts AC-A18 judges them */ && !isNh394Resource(e.addr) /* child lock nh-394.1: NH-394's two roles and policies, exact labels; nh-394.spec.ts AC-A13 judges them */ && !isNh373MailResource(e.addr) /* child lock nh-373-mail.1: step B's role and policy, exact labels; nh-373-mail.spec.ts AC-B5 judges them */ && !isNh376Resource(e.addr) && !isNh375Resource(e.addr) /* child lock nh-375.1 */ && !isNh321Resource(e.addr) /* child lock nh-321.1: candidateCv's role and policy, exact labels, judged in nh-321.spec.ts AC-A12 */ /* child lock nh-376.1: personLeaving's and personLeftSignIn's roles and policies, judged in nh-376.spec.ts AC-A15 */ /* child lock nh-397.1: companySetUp's role and policy, by exact type and label; judged in nh-397.spec.ts AC-A12 */ /* child lock nh-393.1: companyLogo's role and policy, exact labels, judged in nh-393.spec.ts AC-A11 */ && !isNh306Resource(e.addr) /* child lock nh-252.13: NH-306's one talentFlowAiChat policy, exact label and line; nh-306.spec.ts AC-10 judges it */ && !isNh390Resource(e.addr) /* child lock of nh-390: createCompany's role and policy, exact labels; nh-390.spec.ts AC-A8 judges them */ /* child lock nh-252.7: personUpdate's and personChangeJob's own function, role, policy, integration, route and permission, exact labels; nh-371.spec.ts AC-14 judges them */ /* child lock nh-252.4: peopleList's role and policy, exact labels; nh-369.spec.ts AC-9 judges them */ && !isNh372Resource(e.addr) && !isNh380Resource(e.addr) /* child lock nh-252.15: getMyTeam's resources by exact label, judged in nh-380.spec.ts AC-8 */ /* child lock nh-252.9: the roles and policies of getMyDetails, updateMyDetails and revealMyField, exact labels; nh-372.spec.ts AC-11 judges them */).map((e) => e.addr), 'and none is new (no new role, no new policy resource, no managed policy attachment)').toEqual([]);
    expect.soft(now.filter((e) => was.has(e.addr) && JSON.stringify(was.get(e.addr)) !== JSON.stringify(e)).map((e) => `${e.addr}: was ${JSON.stringify(was.get(e.addr))}`), 'every IAM resource keeps its for_each, name and role').toEqual([]);
    const scoped = scopedText(REPO);
    const others = [...new Set([...Object.keys(base.scoped), ...Object.keys(scoped)])].filter((a) => !SCOPED.includes(a) && JSON.stringify(base.scoped[a]) !== JSON.stringify(scoped[a]));
    // Child lock nh-298.1: getCandidates' block is left out only when, with NH-298's two GetItem statements taken out, it is exactly as on develop (support/nh-298/grants.ts); nh-298.spec.ts AC-8 judges the two.
    const nh298 = nh298BlockWithout(REPO);
    // Child lock nh-302.1: submitVote's block is left out only when, with NH-302's two name statements taken out, it is exactly as on develop (support/nh-302/grants.ts); nh-302.spec.ts AC-8 judges the two.
    const nh302 = nh302BlockWithout(REPO);
    // Child lock nh-252.12: adminCreateUser's block is left out only when, with NH-406's Member-row PutItem and its AdminDeleteUser on the pool taken out, it is exactly as on develop (support/nh-252.12/grants.ts); nh-406.spec.ts AC-8 judges the two.
    const nh406 = nh406BlockWithout(REPO);
    // Child lock nh-252.14: adminUpdateUser's block is left out only when, with NH-433's ListUsersInGroup on the pool and its Query-only statement on the tenants table taken out, it is exactly as on develop (support/nh-433-older/grants.ts); nh-433.spec.ts AC-9 judges the two.
    const nh433 = nh433BlockWithout(REPO);
    expect.soft(others.filter((a) => !(a === NH298_BLOCK && nh298 !== null && JSON.stringify(base.scoped[a]) === JSON.stringify([nh298])) && !(a === NH302_BLOCK && nh302 !== null && JSON.stringify(base.scoped[a]) === JSON.stringify([nh302])) && !(a === NH406_BLOCK && nh406 !== null && JSON.stringify(base.scoped[a]) === JSON.stringify([nh406])) /* child lock nh-252.12 */ && !(a === NH433_BLOCK && nh433 !== null && JSON.stringify(base.scoped[a]) === JSON.stringify([nh433])) /* child lock nh-252.14 */), 'every other IAM block of the three files rule 6 names (comments aside) is exactly as on develop: none changed, none new, none gone').toEqual([]);
    for (const addr of SCOPED) {
      const had = base.scoped[addr] ?? [];
      const has = scoped[addr] ?? [];
      expect.soft(has.length > 0, `${addr} is still there`).toBe(true);
      expect.soft(has.filter((s) => !had.includes(s)).map((s) => s.slice(0, 160)), `${addr}: nothing outside the changeable statements is new or changed`).toEqual([]);
      expect.soft(had.filter((s) => !has.includes(s)).map((s) => s.slice(0, 160)), `${addr}: nothing outside the changeable statements is gone`).toEqual([]);
    }
    for (const stack of ['infra', 'talent-flow-infra'] as const) expect.soft(resourcesOf(stack, 'aws_dynamodb_table_item').length, `${stack}: no aws_dynamodb_table_item (Terraform never manages table data)`).toBe(0);
    // Rule 5: the narrowed policies stay in place: the config patch still reaches all five roles, the three role policies still name their tables.
    expect.soft(['talent-flow-infra/manage_config', 'talent-flow-infra/advance_candidate_stage', 'talent-flow-infra/create_candidate', 'infra/config_table_query', 'infra/advance_stage_state_query'].filter((k) => !policyLines()[k]), 'the five policies are still there under their keys').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-6

  test('AC-6 Nothing breaks (the grant walk): the settings API, the candidate mover and the candidate adder run on a fake AWS and every call on the config and state tables is allowed by their role in Terraform', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(3 * 60_000);
    const t = walkTables();
    const manage = (caller: any, method: string, a: { query?: Record<string, string>; body?: unknown }) => ask('manageTalentFlowConfig', caller, { method, ...a }, { tables: t });
    const MOVE = 'PUT /v1/candidates/{id}/stage';
    const manageRuns = [
      ['GET the active RETENTION as company A\'s Admin', manage(C.adminOnly, 'GET', { query: { configType: 'RETENTION', active: 'true' } }), 200],
      ['GET all versions of RETENTION', manage(C.adminOnly, 'GET', { query: { configType: 'RETENTION' } }), 200],
      ['PUT a valid RETENTION with expected_version 1 (one transaction once NH-249 is built)', manage(C.adminOnly, 'PUT', { body: { configType: 'RETENTION', data: { notHiredMonths: 9 }, expected_version: 1 } }), 200],
      ['POST a type company B does not have', manage(C.adminB, 'POST', { body: { configType: 'RETENTION', data: { notHiredMonths: 7 } } }), 201],
    ] as const;
    const toScreening = route('advanceCandidateStage', MOVE, C.recruiter, { id: WALK_CANDIDATE, body: { to: 'SCREENING', reason: 'Phone screen booked with the candidate.' } }, t);
    const back = route('advanceCandidateStage', MOVE, C.recruiter, { id: WALK_CANDIDATE, body: { to: 'APPLIED', reason: 'Moved by mistake.' } }, toScreening.tables);
    const moveRuns = [['move Applied to Screening (candidate locked to version 1, company at version 2)', toScreening, 200], ['move back to Applied with a reason', back, 200]] as const;
    const add = route('createCandidate', 'POST /v1/candidates', C.recruiter, { body: addBody('idem-52-walk') }, t, { ROLES_TABLE_NAME: ROLES_TABLE });
    const addRuns = [['add a candidate to an open role', add, 201]] as const;

    const judge = (fn: string, runs: readonly (readonly [string, any, number])[]) => {
      const mine = linesOf(fn);
      for (const [label, r, status] of runs) {
        expect.soft(statusOf(r), `${fn}: ${label} answers ${status} (${describe(r)})`).toBe(status);
        expect.soft(r.error?.message, `${fn}: ${label} does not throw`).toBeUndefined();
        expect.soft(denied(mine, r), `${fn}: ${label}: every call on the config and state tables is allowed by its role (a denied call is AccessDenied on pepla-dev)`).toEqual([]);
      }
      return runs.flatMap(([, r]) => dynamoLines(r));
    };
    const seenManage = judge('manageTalentFlowConfig', manageRuns);
    const seenMove = judge('advanceCandidateStage', moveRuns);
    const seenAdd = judge('createCandidate', addRuns);
    // The walk is not passing on an empty run.
    const query = `Query ${CONFIG_TABLE}/index/${INDEX}`;
    expect.soft(seenManage.filter((l) => l === query).length, 'the settings API Queried the active index').toBeGreaterThan(0);
    expect.soft(seenManage.filter((l) => l === `Query ${CONFIG_TABLE}`).length, 'and the base table (all versions)').toBeGreaterThan(0);
    expect.soft(seenManage.filter((l) => /^(PutItem|UpdateItem) talent-flow-config$/.test(l)).length, 'and wrote the config table').toBeGreaterThan(1);
    expect.soft(seenMove.filter((l) => l === query).length, 'the mover Queried the active index').toBeGreaterThan(0);
    expect.soft(seenMove.filter((l) => l === `GetItem ${CONFIG_TABLE}`).length, 'and made the versioned GetItem on the config table (the candidate is locked to version 1)').toBeGreaterThan(0);
    expect.soft(seenMove.filter((l) => l === `UpdateItem ${STATE_TABLE}`).length, 'and updated the candidate on the state table').toBeGreaterThan(1);
    expect.soft(seenAdd.filter((l) => l === query).length, 'the adder Queried the active index').toBeGreaterThan(0);
    expect.soft(seenAdd.filter((l) => l === `PutItem ${STATE_TABLE}`).length, 'and wrote the candidate').toBe(1);
    // The judge itself: the narrowed roles refuse a call outside what the code does (so the walk can fail).
    const manageLines = linesOf('manageTalentFlowConfig');
    expect.soft(denied(manageLines, { calls: [{ service: 'dynamodb', op: 'Query', table: CONFIG_TABLE, input: { TableName: CONFIG_TABLE, IndexName: 'GSI2' } }] }), 'the judge refuses a Query on another index').toEqual([`Query ${CONFIG_TABLE}/index/GSI2`]);
    expect.soft(denied(linesOf('createCandidate'), { calls: [{ service: 'dynamodb', op: 'GetItem', table: CONFIG_TABLE, input: { TableName: CONFIG_TABLE } }] }), 'and a GetItem on the config table by createCandidate').toEqual([`GetItem ${CONFIG_TABLE}`]);
    void A; void B; void TABLE;
  });

  // ---------------------------------------------------------------- AC-7

  test('AC-7 The moved locks hold: the exemption helper names exactly the gained and lost lines, and every older lock that compares a baseline uses it', async ({}, testInfo) => {
    once(testInfo.project.name);
    const arn = 'arn:aws:dynamodb:af-south-1:000000000000:table/';
    const tfConfig = `${arn}\${local.tf_table_config}`;
    const tfState = `${arn}\${local.tf_table_state}`;
    const inConfig = `${arn}talent-flow-config`;
    const q = (resource: string, action = 'Query', cond = 'null') => `Allow dynamodb:${action} ${resource} ${cond}`;
    // What the card changes, exactly.
    for (const [key, ls] of Object.entries(NH252_GAINED)) for (const l of ls) expect.soft([isNh252Gained(l, key), isNh252Lost(l, key)], `gained: ${key}: ${l}`).toEqual([true, false]);
    for (const [key, ls] of Object.entries(NH252_LOST)) for (const l of ls) expect.soft([isNh252Lost(l, key), isNh252Gained(l, key)], `lost: ${key}: ${l}`).toEqual([true, false]);
    // The helper agrees with Terraform on the build: every gained line is there, every lost line is gone.
    const now = policyLines();
    for (const [key, ls] of Object.entries(NH252_GAINED)) expect.soft(ls.filter((l) => !(now[key]?.pairs ?? []).includes(l)), `${key}: every line the helper calls gained is in Terraform`).toEqual([]);
    for (const [key, ls] of Object.entries(NH252_LOST)) expect.soft(ls.filter((l) => (now[key]?.pairs ?? []).includes(l)), `${key}: every line the helper calls lost is gone from Terraform`).toEqual([]);
    // Nothing else is exempt: a line outside the two lists, a line on another policy, the same line with a condition.
    const planted: [string, string][] = [
      [q(`${tfConfig}/index/*`), 'talent-flow-infra/manage_config'],
      [q(`${tfConfig}/index/GSI1`), 'talent-flow-infra/manage_config'],
      [q(`${tfConfig}/index/GSI1-active-configs-x`), 'talent-flow-infra/manage_config'],
      [q(`${tfState}/index/GSI1`), 'talent-flow-infra/advance_candidate_stage'],
      [q(tfConfig, 'Scan'), 'talent-flow-infra/advance_candidate_stage'],
      [q(`${tfConfig}/index/GSI1-active-configs`, 'GetItem'), 'talent-flow-infra/advance_candidate_stage'],
      [q(`${tfConfig}/index/GSI1-active-configs`, 'Scan'), 'talent-flow-infra/manage_config'],
      [q(`${tfConfig}/index/GSI1-active-configs`, 'Query', '{"StringEquals":{"a":"b"}}'), 'talent-flow-infra/manage_config'],
      [q(`${tfConfig}/index/GSI1-active-configs`), 'talent-flow-infra/send_notification'],
      [q(`${tfConfig}/index/GSI1-active-configs`), 'talent-flow-infra/get_candidates'],
      [q(`${tfConfig}/index/GSI1-active-configs`), 'talent-flow-infra/create_candidate'],
      [q(`${inConfig}/index/GSI1-active-configs`), 'infra/advance_stage_state_query'],
      [q(`${inConfig}/index/*`, 'Query'), 'infra/orchestrate_config_query'],
      [q(`${inConfig}/index/*`, 'Scan'), 'infra/config_table_query'],
      [q(`${inConfig}/index/GSI1-active-configs`, 'GetItem'), 'infra/config_table_query'],
      [q(`${inConfig}/index/GSI2`), 'infra/config_table_query'],
      [q(`${tfConfig}`, 'GetItem'), 'talent-flow-infra/manage_config'],
      [q(`${tfConfig}`, 'GetItem'), 'talent-flow-infra/capture_sentiment'],
      [q(`${tfConfig}`, 'PutItem'), 'talent-flow-infra/create_candidate'],
    ];
    for (const [l, key] of planted) {
      expect.soft(isNh252Gained(l, key) && !(NH252_GAINED[key] ?? []).includes(l), `a planted line is not called gained: ${key}: ${l}`).toBe(false);
      expect.soft(isNh252Lost(l, key) && !(NH252_LOST[key] ?? []).includes(l), `a planted line is not called lost: ${key}: ${l}`).toBe(false);
    }
    expect.soft(planted.filter(([l, key]) => (isNh252Gained(l, key) || isNh252Lost(l, key)) && !(NH252_GAINED[key] ?? []).concat(NH252_LOST[key] ?? []).includes(l)).length, 'no planted line is exempt').toBe(0);
    expect.soft(planted.filter(([l, key]) => isNh252Gained(l, key)).map(([l, key]) => `${key}: ${l}`), 'only the lines in the helper\'s own lists are exempt (the planted ones that equal them are listed here, and should be none)').toEqual(
      planted.filter(([l, key]) => (NH252_GAINED[key] ?? []).includes(l)).map(([l, key]) => `${key}: ${l}`));
    // Every older lock that reads a frozen IAM baseline uses the helper: a baseline that is not moved goes red on the build.
    const MOVED = readFileSync(join(__dirname, 'support', 'nh-252', 'moved-locks.txt'), 'utf8').split('\n').map((x) => x.trim()).filter(Boolean);
    expect.soft(MOVED.length, 'the list of moved older locks is written (support/nh-252/moved-locks.txt)').toBeGreaterThan(8);
    for (const f of MOVED) {
      const p = join(__dirname, f);
      expect.soft(existsSync(p) && /support\/nh-252\/grants/.test(readFileSync(p, 'utf8')) && /isNh252(Gained|Lost)\(/.test(readFileSync(p, 'utf8')), `${f} uses support/nh-252/grants.ts`).toBe(true);
    }
  });

  // ---------------------------------------------------------------- AC-8

  test('AC-8 On pepla-dev: the tests that run the three functions with their real roles are still there and still run @pepla-dev', async ({}, testInfo) => {
    // The dev judgement is made by the tests that already exist (no new dev test). This one runs with the no-backend run and reads them.
    once(testInfo.project.name);
    const spec = (f: string) => readFileSync(join(__dirname, f), 'utf8');
    const workflow = existsSync(join(REPO, '.github', 'workflows', 'app-e2e-dev.yml')) ? readFileSync(join(REPO, '.github', 'workflows', 'app-e2e-dev.yml'), 'utf8') : '';
    expect.soft(/test\('AC-9 The test logins on pepla-dev: an Admin saves a Time limits change[^']*@pepla-dev'/.test(spec('rec-12.spec.ts')), 'rec-12 AC-9 (a settings save, a candidate added, a candidate moved: all three functions) is a @pepla-dev test').toBe(true);
    expect.soft(/test\('AC-11 The test logins on pepla-dev: HR moves a new candidate to Screening and back[^']*@pepla-dev'/.test(spec('rec-03.spec.ts')), 'rec-03 AC-11 (moves, back with a reason) is a @pepla-dev test').toBe(true);
    expect.soft(workflow, 'the pepla-dev workflow still runs REC-12 AC-9').toMatch(/REC-12 \.\* AC-9 The test logins on pepla-dev/);
    expect.soft(workflow, 'and REC-03 AC-11').toMatch(/REC-03 \.\* AC-11 The test logins on pepla-dev/);
    const rec12 = spec('rec-12.spec.ts');
    expect.soft(/call\(recruiterToken, 'POST', '\/v1\/candidates'/.test(rec12) && /'PUT', `\/v1\/candidates\/\$\{candidateId\}\/stage`/.test(rec12), 'rec-12 AC-9 adds a candidate and moves it (createCandidate and advanceCandidateStage)').toBe(true);
    expect.soft(/call\(adminToken, 'PUT', '\/v1\/config\/SLA_THRESHOLDS'/.test(rec12), 'and saves a setting (manageTalentFlowConfig)').toBe(true);
    // Not found (card names rec-15b and rec-01): reported in the review notes. The final check names the dev tests from the actual dev run.
    expect.soft(ON_DEV, 'this check runs only in the no-backend run').toBe(false);
  });
});
