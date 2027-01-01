import { isNh458Policy } from './support/nh-458/older'; // child lock nh-458.1
import { isNh527Policy } from './support/nh-527/older'; // child lock nh-527.1
import { isNh545Policy } from './support/nh-545/older'; // child lock nh-545.1
import { isNh528Policy } from './support/nh-528/older'; // child lock nh-528.1
import { isNh403Grant } from './support/nh-403-older/grants'; // child lock nh-403.1
import { isNh367Grant } from './support/nh-367/grants'; // child lock nh-367.1
import { isNh395Grant } from './support/nh-395/grants'; // child lock nh-395.1
import { isNh396CapGrant } from './support/nh-396-cap-older/grants'; // child lock nh-396-cap.1
import { withoutNh395CardRead } from './support/nh-395/older'; // child lock nh-395.1
import { isNh368Grant } from './support/nh-368/grants'; // child lock nh-368.1
import { isNh366Grant } from './support/nh-366/grants'; // child lock nh-366.1
import { isNh365Policy } from './support/nh-365/terraform'; // child lock nh-365.1
import { isNh369Policy } from './support/nh-369/terraform'; // child lock nh-369.1
import { isNh370Policy } from './support/nh-370/terraform'; // child lock nh-370.1
import { isNh371Policy } from './support/nh-371/terraform'; // child lock nh-371.1
import { isNh372Policy } from './support/nh-372/terraform'; // child lock nh-372.1
import { isNh380Policy } from './support/nh-380/terraform'; // child lock nh-380.1
import { isNh371DailyPolicy, isNh371StreamPolicy } from './support/nh-371-daily/terraform'; // child lock nh-371-daily.1
import { isNh373Policy } from './support/nh-373/terraform'; // child lock nh-373.1
import { isNh391Policy } from './support/nh-391/grants'; // child lock nh-391.1
import { isNh393Policy } from './support/nh-393/grants'; // child lock nh-393.1
import { isNh397Policy } from './support/nh-397/grants'; // child lock nh-397.1
import { isNh394Policy } from './support/nh-394-older/grants'; // child lock nh-394.1
import { isNh396Policy } from './support/nh-396-older/grants'; // child lock nh-396.1
import { isNh373MailPolicy } from './support/nh-373-mail-older/grants'; // child lock nh-373-mail.1
import { isNh376Policy } from './support/nh-376-older/grants'; // child lock nh-376.1
import { isNh379Policy } from './support/nh-379-older/grants'; // child lock ten-03.23
import { isNh375Policy } from './support/nh-375-older/grants'; // child lock nh-375.1
import { isNh321Policy } from './support/nh-321-older/grants'; // child lock nh-321.1
import { isNh302Grant } from './support/nh-302/grants'; // child lock nh-302.1
import { excusedAddr } from './support/nh-261-b/removal'; // child lock ten-03.21
import { isNh298Grant } from './support/nh-298/grants'; // child lock nh-298.1
import { isAskRec02Policy } from './support/ask-rec-02-grants/grants'; // child lock ask-rec-02-grants
import { isNh306Policy } from './support/nh-306/grants'; // child lock nh-306.1
import { isNh289Or374Grant } from './support/nh-374-older/grants'; // child lock nh-374.1 (also stands for nh-289.1's isNh289Grant)
import { isNh388bGrant } from './support/nh-388-b/grants'; // child lock of nh-388-b (NH-388 step B)
import { isNh390Grant, isNh390Policy } from './support/nh-390/grants'; // child lock of nh-390 (NH-390 step A)
import { isNh406Grant } from './support/nh-406/grants'; // child lock of nh-406
import { isD11Policy } from './support/int-ui-07.1/grants'; // child lock int-ui-07.1
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { isRec062Grant, isRec09Policy } from './support/rec-09.1/grants'; // child lock rec-09.1 (REC-09), on top of rec-06.2.1
import { isRec16Role } from './support/rec-16.1/grants'; // child lock rec-16.1
import { isRec054Policy } from './support/rec-05.4/grants'; // child lock rec-05.4
import { isRec10Policy } from './support/rec-10/grants'; // child lock rec-10.1
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { LAMBDA, REPO, logLines, runHandler, runScript, type Row, type Run, type Tables } from './support/ten-03/lambda-harness';
import {
  A, B, ID, NAME, SUB, TABLE, TENANTS, av, ask, authorizerOf, bodyOf, calls, describe, plain, rowsOf, runEvent, sentText, settings, statusOf, tables, type Ask,
} from './support/ten-03/world';
import { ROUTES } from './support/ten-03/routes';
import { attributes, blocks } from './support/infra-harness';
import { isCardGrant } from './support/ten-04.2/grants';
import { policyOf, squash as tfSquash } from './support/onb-15/tf-policy';
import { devEnv } from './support/ten-02/dev';
import { chat02Grant } from './support/ten-02/relock';
import { MARKETPLACE_DEV_KEY, marketplaceDev } from './support/marketplace-dev/grant';
import { ownerLinkGrant } from './support/onb-11/owner-link';
import { legacyWorld } from './support/ten-03/legacy';
import { changed, masked, notReads, sent, withB, wrote } from './support/ten-03/checks';
import { isRec07Grant } from './support/rec-07.1/grants';
import { OLD_ROUTE, isOldOfferWrite, isRec05Grant, isRec05Role } from './support/rec-05.1/grants'; // child lock rec-05.1
import { isOldLinkMint } from './support/int-04.2/old-links'; // child lock int-04.2
import { isRec15bGrant } from './support/rec-15b.1/grants';
import { isRec15cGrant } from './support/rec-15c.1/grants'; // child lock rec-15c.1
import { withBOutsideBody } from './support/rec-15b.1/company';
import { isRec08GetCandidateGrant, isRec08Policy } from './support/rec-08/grants'; // child lock rec-08.1
import { isRec15dGrant } from './support/rec-15d.1/grants'; // child lock rec-15d.1
import { isInt01Grant } from './support/int-01.1/grants'; // child lock int-01.1
import { isNh252Gained, isNh252Lost } from './support/nh-252/grants';
import { isNh433Grant } from './support/nh-433-older/grants'; // child lock ten-03.22
import { isNh385Policy } from './support/nh-385/grants'; // child lock of nh-385

/**
 * TEN-03 · TalentFlow and IT routes take the company only from the sign-in (Jira NH-195, epic NH-192).
 * Red. One test per acceptance criterion, written from the card before any code.
 * Spec: /mnt/project-files/onboarding-cards/specs/TEN-03.md (16 Nov 2026, amended 17 Nov). Notes: TEN-03-tests-for-review.md.
 *
 * The Lambda tests run the real handlers, each call in its own Node process, against a fake AWS (support/ten-03/fake-aws,
 * copied from TEN-02's and added to: SQS, Lambda and Step Functions clients, and the CommonJS hook the TalentFlow,
 * IT and bundle handlers need). Company A is the founding company; B is a second company. No run sets a legacy
 * company: a token without tenant_id belongs to nobody. Any AI client fails; outbound HTTP is refused.
 * AC-2 (second half), AC-9 and AC-10 read code, Terraform and client files as text. AC-11 runs on pepla-dev only.
 *
 * Pinned by the verifier (written down in the notes):
 *  - P1 Order: CORS OPTIONS, the group or role check the route has today, the company check (403 {"error":"Forbidden"}
 *    without tenant_id), then everything else. The tests give every caller every role, so only the company is judged.
 *  - P2 Another company's record, tile, task or bundle answers 404 {"error":"Not found"} to every caller, with no
 *    write and no call to any service but DynamoDB reads. Tiles are judged through the candidate they name.
 *  - P3 A request that names company B (query, body, headers) gets exactly the answer it gets when it names A.
 *  - P4 Rows a route writes carry tenant_id; the TalentFlow keys that embed TENANT#<id> use the token's company.
 *  - P5 The move script: node scripts/tenancy/move-default.mjs --env dev|prod --tenant <id> [--profile x] [--apply | --check].
 *    Dry run by default, counts only on output. Tables are the fixed TalentFlow, IT and bundle table names.
 * Nothing here calls AWS or any AI. Locked once accepted: see cards/ten-03.md.
 */

const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS or reads files.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};
const NOT_FOUND = { error: 'Not found' };
const FORBIDDEN = { error: 'Forbidden' };
/** Pinned (P6): Step 0 cannot be read from the cloud, so the test assumes TalentFlow pool tokens do reach the API (the old app signs in with that pool). Flip only through a re-lock if Step 0 says they never do. */
const TALENTFLOW_TOKENS_REACH_API = true;
const PEOPLE = /John|Doe\b|Jane|Smith|Bea\b|Ndlovu|Sipho|Khumalo|Pia\b|Paul\b|@example\.test/;
/** Events a run put on the bus, as { DetailType, Detail (text) }. */
const putEvents = (r: Run) => (r.calls as any[]).filter((c) => c.service === 'events' && c.op === 'PutEvents').map((c) => ({ DetailType: c.detailType as string, Detail: JSON.stringify(c.detail) }));
const ev = (detail: Record<string, unknown>) => ({ source: 'talent-flow.test', 'detail-type': 'TEN03', detail });
const stream = (image: Record<string, unknown>) => ({ Records: [{ eventID: 'ev-1', eventName: 'MODIFY', dynamodb: { NewImage: image } }] });
/** A candidate SAGA row as a stream hands it over (company A's, or none), with extra attributes. */
function sagaImage(company: string | null, extra: Record<string, string> = {}): Record<string, unknown> {
  const base = (tables()[TABLE.state] ?? []).find((r) => plain(r)['PK'] === `CANDIDATE#${ID.a1}` && plain(r)['SK'] === 'SAGA')!;
  const out: Record<string, unknown> = { ...base, ...Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, { S: v }])) };
  if (company === null) for (const k of ['tenant_id', 'tenantId', 'GSI1PK', 'GSI1SK']) delete out[k];
  return out;
}
/** createItTask's EventBridge detail for a provisioning bundle of company `c` (company under tenant_id only). */
function itDetail(c: string, cand = ID.a1): Record<string, unknown> {
  return { bundleId: c === A ? ID.bundleA : ID.bundleB, candidateId: cand, tenant_id: c, candidateName: NAME.a1, candidateRole: 'Junior baker', seniority: 'MID', department: 'Operations', startDate: '2026-12-01', approvedBy: SUB.hmA, items: [{ type: 'LAPTOP', label: 'Laptop', queue: 'Laptops' }] };
}
const EVERY = [B, NAME.b1, NAME.b2, 'weights of B', ID.b1, ID.b2];

// ---------------------------------------------------------------- AC-1

test.describe('TEN-03 · TalentFlow and IT routes take the company only from the sign-in', () => {
  const AC1 = ['getCandidates', 'createOffer', 'getIntelligenceTiles', 'dismissTile', 'manageTalentFlowConfig', 'getItTasks', 'captureSentiment', 'markNotificationRead', 'generateScoringLink'];

  test('Control: every route works for its own company', async ({}, testInfo) => {
    once(testInfo.project.name);
    // Not an acceptance criterion: it keeps every other test honest. A request that is wrong in itself would make a
    // refusal look right, so each route must answer 2xx for the company that owns the record, today and after the build.
    for (const route of ROUTES) {
      const r = ask(route.handler, route.caller ?? 'staffA', route.own);
      // Child lock rec-05.1 (REC-05 rule 17): the old offer writes pass the company checks, then answer 410 OLD_ROUTE.
      // Child lock int-04.2 (NH-350, D-350.1): so does the old panel-member body of the scoring-links route.
      if (isOldOfferWrite(route.name) || isOldLinkMint(route.name, route.own.body)) expect.soft([statusOf(r), bodyOf(r)], `${route.name} for its own company: 410 OLD_ROUTE (got ${describe(r)})`).toEqual([410, OLD_ROUTE]);
      else expect.soft([200, 201].includes(statusOf(r) ?? 0), `${route.name} for its own company answers 2xx (got ${describe(r)})`).toBe(true);
    }
  });

  test('AC-1 The request cannot choose the company', async ({}, testInfo) => {
    once(testInfo.project.name);
    for (const route of ROUTES.filter((r) => AC1.includes(r.handler))) {
      const caller = route.caller ?? 'staffA';
      const plainAsk = ask(route.handler, caller, route.own);
      const asB = ask(route.handler, caller, withB(route.own));
      const label = `${route.name} as company A naming B`;
      expect.soft(statusOf(asB), `${label}: the answer is the one for A's own request (got ${describe(asB)})`).toBe(statusOf(plainAsk));
      expect.soft(masked(bodyOf(asB)), `${label}: the same answer as when it names A`).toBe(masked(bodyOf(plainAsk)));
      expect.soft(sent(asB), `${label}: no recorded key, filter or value names B`).not.toContain(B);
      for (const w of EVERY) expect.soft(JSON.stringify(bodyOf(asB)), `${label}: the answer holds none of B's data (${w})`).not.toContain(w);
      for (const c of changed(tables(), asB.tables)) {
        expect.soft(JSON.stringify(c.row), `${label}: ${c.table} row written holds nothing of B`).not.toContain(B);
      }
    }
    // The list routes show A's people and nobody of B's.
    const list = ask('getCandidates', 'staffA', { query: { tenantId: B } });
    expect.soft(statusOf(list), `getCandidates naming B: 200 (got ${describe(list)})`).toBe(200);
    expect.soft(JSON.stringify(bodyOf(list)), 'getCandidates naming B lists A\'s candidate').toContain(ID.a1);
    const tasks = ask('getItTasks', 'itA', { query: { tenantId: B } });
    expect.soft(JSON.stringify(bodyOf(tasks)), 'getItTasks naming B lists A\'s tasks').toContain('task-a-0001');
    expect.soft(JSON.stringify(bodyOf(tasks)), 'getItTasks naming B lists none of B\'s').not.toContain('task-b-0001');
    // A caller of B is served B's data from the sign-in alone, with a request that names A.
    const fromB = ask('getCandidates', 'staffB', { query: { tenantId: A } });
    expect.soft(JSON.stringify(bodyOf(fromB)), 'getCandidates as company B naming A lists B\'s own').toContain(ID.b1);
    expect.soft(JSON.stringify(bodyOf(fromB)), 'getCandidates as company B naming A lists none of A\'s').not.toContain(ID.a1);
  });

  // ---------------------------------------------------------------- AC-2

  test('AC-2 No DEFAULT: a token without a company is refused', async ({}, testInfo) => {
    once(testInfo.project.name);
    for (const route of ROUTES) {
      const caller = route.caller === 'itA' ? 'noTenantIt' : 'noTenant';
      const r = ask(route.handler, caller, route.own);
      expect.soft(statusOf(r), `${route.name} without tenant_id: 403 (got ${describe(r)})`).toBe(403);
      expect.soft(bodyOf(r), `${route.name} without tenant_id: {"error":"Forbidden"}`).toEqual(FORBIDDEN);
      expect.soft(calls(r).map((c) => `${c.service} ${c.op}${c.table ? ' ' + c.table : ''}`), `${route.name} without tenant_id: no AWS call`).toEqual([]);
    }
  });

  test('AC-2 No DEFAULT or NALEKO as a company in code or Terraform', async ({}, testInfo) => {
    once(testInfo.project.name);
    const files = handlerFiles();
    expect(files.length, 'the handler files are found').toBeGreaterThan(40);
    for (const f of files) {
      const code = stripComments(readFileSync(f, 'utf8'));
      const rel = f.slice(REPO.length + 1);
      expect.soft(code.match(/['"`]DEFAULT['"`]|TENANT#DEFAULT/g) ?? [], `${rel} names no DEFAULT company`).toEqual([]);
      expect.soft(code.match(/['"`]NALEKO['"`]|TENANT#NALEKO/g) ?? [], `${rel} names no NALEKO company`).toEqual([]);
    }
    for (const must of ['config-reader.js']) {
      const copies = files.filter((f) => f.endsWith(`/${must}`));
      expect(copies.length, 'the config-reader copies are among the files checked').toBeGreaterThanOrEqual(6);
    }
    const toolResolver = stripComments(readFileSync(join(LAMBDA, 'talentFlowAiChat', 'tool-resolver.mjs'), 'utf8'));
    expect.soft(toolResolver.match(/NALEKO/g) ?? [], 'tool-resolver.mjs names no NALEKO company').toEqual([]);
    const tf = readdirSync(join(REPO, 'talent-flow-infra')).filter((f) => f.endsWith('.tf')).map((f) => stripTfComments(readFileSync(join(REPO, 'talent-flow-infra', f), 'utf8'))).join('\n');
    expect.soft(tf.match(/TENANT_ID\s*=\s*"[^"]*NALEKO[^"]*"/g) ?? [], 'no TalentFlow Terraform TENANT_ID is NALEKO').toEqual([]);
    expect.soft(tf.match(/TENANT_ID\s*=\s*"DEFAULT"/g) ?? [], 'no TalentFlow Terraform TENANT_ID is DEFAULT').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-3

  test('AC-3 A record by id of another company is not found', async ({}, testInfo) => {
    once(testInfo.project.name);
    const byId = ROUTES.filter((r) => r.byId);
    expect(byId.length, 'the by-id routes are listed').toBeGreaterThan(20);
    for (const route of byId) {
      const caller = route.caller === 'itA' ? 'staffB' : 'staffB';
      const before = tables();
      const r = ask(route.handler, caller, route.own, { tables: before });
      expect.soft(statusOf(r), `${route.name} by company B aimed at A's record: 404 (got ${describe(r)})`).toBe(404);
      expect.soft(bodyOf(r), `${route.name}: {"error":"Not found"}`).toEqual(NOT_FOUND);
      expect.soft(notReads(r).map((c: any) => `${c.service} ${c.op}`), `${route.name}: no write and no call but DynamoDB reads`).toEqual([]);
      expect.soft(wrote(before, r.tables), `${route.name}: no row changed`).toBe(false);
      for (const w of [NAME.a1, NAME.a2, 'weights of A']) expect.soft(JSON.stringify(bodyOf(r)), `${route.name}: nothing of A's in the answer (${w})`).not.toContain(w);
    }
    // The answer for B's own record is still 2xx (the control: B has records, the route works for B).
    const own = ask('getCandidate', 'staffB', { path: { id: ID.b1 } });
    expect.soft(statusOf(own), `B reads B's own candidate (got ${describe(own)})`).toBe(200);
    const ownTask = ask('getItTask', 'staffB', { path: { taskId: ID.taskB } });
    expect.soft(statusOf(ownTask), `B reads B's own IT task (got ${describe(ownTask)})`).toBe(200);
    const unknown = ask('getCandidate', 'staffA', { path: { id: 'CAND-DOES-NOT-EXIST' } });
    const foreign = ask('getCandidate', 'staffB', { path: { id: ID.a1 } });
    expect.soft(statusOf(foreign), 'another company\'s candidate answers with the status of one that does not exist (no way to tell them apart)').toBe(statusOf(unknown));
    expect.soft(JSON.stringify(bodyOf(foreign)), 'and its answer does not name the candidate').not.toContain(ID.a1);
  });

  test('AC-3 An update that loses the company race answers 404', async ({}, testInfo) => {
    once(testInfo.project.name);
    // The row is A's when the route reads it and B's when it writes: the write's condition must fail and the route answer 404.
    // Routes that write with UpdateItem today; if a build writes another way the row is not flipped and the route is skipped.
    const RACE: { handler: string; table: string }[] = [
      { handler: 'updateCandidate', table: TABLE.state }, { handler: 'captureSentiment', table: TABLE.state }, { handler: 'advanceOfferState', table: TABLE.state },
      { handler: 'claimItTask', table: TABLE.itTasks }, { handler: 'completeItTask', table: TABLE.itTasks }, { handler: 'releaseItTask', table: TABLE.itTasks },
      { handler: 'approveProvisioningBundle', table: TABLE.bundles }, { handler: 'updateProvisioningBundle', table: TABLE.bundles }, { handler: 'markNotificationRead', table: TABLE.notifications },
    ];
    let flipped = 0;
    for (const { handler, table } of RACE) {
      const route = ROUTES.find((r) => r.handler === handler)!;
      const run = ask(handler, route.caller ?? 'staffA', route.own, { flipOnUpdate: { table, set: { tenant_id: { S: B }, tenantId: { S: B } } } });
      const seeded = rowsOf(tables(), table);
      const row = rowsOf(run.tables, table).filter((r) => r['tenant_id'] === B && !seeded.some((x) => JSON.stringify(x) === JSON.stringify(r)));
      if (!row.length) continue;
      flipped++;
      expect.soft(statusOf(run), `${handler}: the row became B's before the write, so 404 (got ${describe(run)})`).toBe(404);
      // The row is as it was seeded but for the company the flip set: the write itself changed nothing.
      const noCompany = (r: Record<string, unknown>) => JSON.stringify(Object.fromEntries(Object.entries(r).filter(([k]) => k !== 'tenant_id' && k !== 'tenantId').sort(([x], [y]) => x.localeCompare(y))));
      for (const r of row) expect.soft(seeded.some((x) => noCompany(x) === noCompany(r)), `${handler}: the write changed nothing of the row but the flip`).toBe(true);
    }
    expect(flipped, 'the race was staged for at least some routes').toBeGreaterThan(0);
  });

  // ---------------------------------------------------------------- AC-4

  test('AC-4 New records carry the company', async ({}, testInfo) => {
    once(testInfo.project.name);
    const rowsOfRun = (r: Run) => changed(tables(), r.tables);
    const eventsOf = (r: Run) => putEvents(r);
    // Every route that writes, as company A, naming B everywhere a client could: every new or changed row, in every table, is A's.
    for (const route of ROUTES.filter((x) => x.writes)) {
      // Child lock rec-15b.1: REC-15 rule 19 refuses a company in the add-candidate body (400, below), so B is named in the query and headers.
      const r = ask(route.handler, route.caller ?? 'staffA', route.handler === 'createCandidate' ? withBOutsideBody(route.own) : withB(route.own));
      for (const c of rowsOfRun(r)) {
        if (c.table === TABLE.idempotency) continue;
        expect.soft(c.row['tenant_id'], `${route.name}: ${c.table} row ${c.row['PK'] ?? c.row['taskId'] ?? c.row['bundleId'] ?? c.row['actionId']}/${c.row['SK'] ?? ''} carries tenant_id A`).toBe(A);
        expect.soft(JSON.stringify(c.row), `${route.name}: ${c.table} row holds no other company`).not.toMatch(/DEFAULT|NALEKO|ten_b/);
      }
      for (const e of eventsOf(r)) {
        const detail = JSON.parse(e.Detail ?? '{}');
        expect.soft(detail['tenant_id'], `${route.name}: the ${e.DetailType} event carries tenant_id A`).toBe(A);
        expect.soft(e.Detail, `${route.name}: the ${e.DetailType} event names no other company`).not.toMatch(/DEFAULT|NALEKO|ten_b/);
      }
    }
    // createCandidate: the key that holds the company is the token's.
    const created = ask('createCandidate', 'staffA', withBOutsideBody(ROUTES.find((x) => x.handler === 'createCandidate')!.own));
    const saga = changed(tables(), created.tables).find((c) => c.row['SK'] === 'SAGA');
    expect.soft(saga?.row['GSI1PK'], 'createCandidate: the new candidate sits under TENANT#<A>').toBe(`TENANT#${A}`);
    // Child lock rec-15b.1: a company in the add-candidate body is refused outright (REC-15 rule 19), and nothing is written.
    const inBody = ask('createCandidate', 'staffA', withB(ROUTES.find((x) => x.handler === 'createCandidate')!.own));
    expect.soft([statusOf(inBody), bodyOf(inBody)?.code], `createCandidate: a body naming a company is 400 INVALID_FIELD (got ${describe(inBody)})`).toEqual([400, 'INVALID_FIELD']);
    expect.soft(changed(tables(), inBody.tables).filter((c) => c.table !== TABLE.idempotency).length, 'createCandidate: and writes nothing').toBe(0);
    // trackUserActions: the user row it touches names the company of the record that was changed.
    const tracked = runEvent('trackUserActions', stream(sagaImage(A, { updatedBy: SUB.staffA })));
    const userRows = changed(tables(), tracked.tables).filter((c) => c.table === TABLE.users);
    expect.soft(userRows.length, `trackUserActions writes the user's last action (got ${describe(tracked)})`).toBeGreaterThan(0);
    for (const c of userRows) expect.soft(c.row['tenant_id'], 'trackUserActions: the user row carries tenant_id A').toBe(A);
    // createItTask (EventBridge): the tasks carry the event's company.
    const made = runEvent('createItTask', ev(itDetail(A)));
    const tasks = changed(tables(), made.tables).filter((c) => c.table === TABLE.itTasks);
    expect.soft(tasks.length, `createItTask makes tasks from the event (got ${describe(made)})`).toBeGreaterThan(0);
    for (const c of tasks) expect.soft(c.row['tenant_id'], 'createItTask: every task carries tenant_id A').toBe(A);
  });

  // ---------------------------------------------------------------- AC-5

  test('AC-5 Events and jobs keep the company', async ({}, testInfo) => {
    once(testInfo.project.name);
    const JOBS: { name: string; handler: string; detail: (c: string, cand: string) => Record<string, unknown>; cand: Record<string, string>; unversioned?: boolean }[] = [
      // REC-03 (child lock rec-03.1, D-T-11): createOffer has no event entry point any more; rec-03 AC-6 checks an event writes nothing.
      { name: 'orchestrateTalentFlowWorkflow', handler: 'orchestrateTalentFlowWorkflow', detail: (c, cand) => ({ candidateId: cand, tenant_id: c, positionLevel: 'MID' }), cand: { [A]: ID.a2, [B]: ID.b2 }, unversioned: true },
      { name: 'completeEvaluation', handler: 'completeEvaluation', detail: (c, cand) => ({ candidateId: cand, tenant_id: c, averageScore: 7.5, result: 'PASS' }), cand: { [A]: ID.a1, [B]: ID.b1 } },
      { name: 'createItTask', handler: 'createItTask', detail: (c, cand) => itDetail(c, cand), cand: { [A]: ID.a1, [B]: ID.b1 } },
    ];
    const world = (j: { unversioned?: boolean }) => {
      const t = tables();
      if (j.unversioned) t[TABLE.state] = t[TABLE.state]!.map((r) => (['SAGA'].includes(plain(r)['SK']) ? Object.fromEntries(Object.entries(r).filter(([k]) => k !== 'configVersion')) : r));
      return t;
    };
    for (const j of JOBS) {
      // Control: today's detail (company under tenantId, as the producers still send it) runs, so the cases below mean something.
      const control = runEvent(j.handler, ev({ ...j.detail(A, j.cand[A]!), tenantId: A }), { tables: world(j) });
      expect.soft(control.error, `${j.name}: control, an event with both names runs (${control.error?.message})`).toBeUndefined();
      // The company only in tenant_id: runs against A's records and writes A's.
      const own = runEvent(j.handler, ev(j.detail(A, j.cand[A]!)), { tables: world(j) });
      expect.soft(own.error, `${j.name}: an event with tenant_id A runs (${own.error?.message})`).toBeUndefined();
      const wrote = changed(world(j), own.tables);
      expect.soft(wrote.length, `${j.name}: an event with tenant_id A writes A's records`).toBeGreaterThan(0);
      for (const c of wrote) expect.soft(JSON.stringify(c.row), `${j.name}: what it wrote holds no other company`).not.toMatch(/DEFAULT|NALEKO|ten_b/);
      for (const c of wrote) expect.soft(c.row['tenant_id'], `${j.name}: ${c.table} row carries tenant_id A`).toBe(A);
      for (const e of putEvents(own)) {
        expect.soft(JSON.parse(e.Detail ?? '{}')['tenant_id'], `${j.name}: the event it sends on carries tenant_id A`).toBe(A);
      }
      // No company: nothing is read, written or sent, and the log holds no name or address.
      const none = runEvent(j.handler, ev(Object.fromEntries(Object.entries(j.detail(A, j.cand[A]!)).filter(([k]) => k !== 'tenant_id'))), { tables: world(j) });
      expect.soft(calls(none).map((c) => `${c.service} ${c.op}`), `${j.name}: an event without a company makes no AWS call`).toEqual([]);
      expect.soft(logLines(none.calls).join('\n'), `${j.name}: and logs no name or address`).not.toMatch(PEOPLE);
      // Another company's record: B's event aimed at A's candidate (or the reverse) writes nothing.
      if (j.name !== 'createItTask') {
        const wrong = runEvent(j.handler, ev(j.detail(B, j.cand[A]!)), { tables: world(j) });
        expect.soft(calls(wrong).filter((c) => c.service !== 'dynamodb').map((c) => `${c.service} ${c.op}`), `${j.name}: B's event aimed at A's candidate sends nothing on`).toEqual([]);
        expect.soft(wrote.length && changed(world(j), wrong.tables).length, `${j.name}: and changes no row`).toBe(0);
      }
    }
    // evaluateIntelligenceRules: a stream record of A reads A's rules and writes A's snapshot; one without a company does nothing.
    const evalOwn = runEvent('evaluateIntelligenceRules', stream(sagaImage(A)));
    expect.soft(evalOwn.error, `evaluateIntelligenceRules: a record of A runs (${evalOwn.error?.message})`).toBeUndefined();
    expect.soft(sent(evalOwn), 'evaluateIntelligenceRules: reads A\'s rules only').toContain(`TENANT#${A}`);
    expect.soft(sent(evalOwn), 'evaluateIntelligenceRules: never DEFAULT or B').not.toMatch(/DEFAULT|NALEKO|ten_b/);
    const snap = changed(tables(), evalOwn.tables).find((c) => String(c.row['PK']).includes('#SNAP'));
    expect.soft(snap?.row['PK'], 'evaluateIntelligenceRules: the snapshot is under A').toBe(`TENANT#${A}#SNAP`);
    expect.soft(snap?.row['tenant_id'], 'evaluateIntelligenceRules: and carries tenant_id A').toBe(A);
    const evalNone = runEvent('evaluateIntelligenceRules', stream(sagaImage(null)));
    expect.soft(calls(evalNone).map((c) => `${c.service} ${c.op}${c.table ? ' ' + c.table : ''}`), 'evaluateIntelligenceRules: a record without a company makes no AWS call (no DEFAULT rules)').toEqual([]);
    expect.soft(logLines(evalNone.calls).join('\n'), 'evaluateIntelligenceRules: logs no name or address').not.toMatch(PEOPLE);
    // trackUserActions: a record without a company changes nothing.
    const trackNone = runEvent('trackUserActions', stream(sagaImage(null, { updatedBy: SUB.staffA })));
    expect.soft(calls(trackNone).map((c) => `${c.service} ${c.op}`), 'trackUserActions: a record without a company makes no AWS call').toEqual([]);
    expect.soft(logLines(trackNone.calls).join('\n'), 'trackUserActions: logs no name or address').not.toMatch(PEOPLE);
    // Notification sender: an SQS message of A writes A's notification and sends the email; one without a company does neither.
    const msg = (company: Record<string, string>) => ({ Records: [{ messageId: 'm-1', body: JSON.stringify({ type: 'INTERVIEW_SCHEDULED', recipientEmail: 'hm.a@example.test', recipientId: SUB.hmA, candidateId: ID.a1, ...company }) }] });
    const sentControl = runEvent('sendTalentFlowNotification', msg({ tenant_id: A, tenantId: A }));
    expect.soft(sentControl.error, `sendTalentFlowNotification: control, a message with both names runs (${sentControl.error?.message})`).toBeUndefined();
    expect.soft((sentControl.calls as any[]).filter((c) => c.service === 'postmark').length, 'sendTalentFlowNotification: control, the email is sent').toBeGreaterThan(0);
    const sentOwn = runEvent('sendTalentFlowNotification', msg({ tenant_id: A }));
    const notif = changed(tables(), sentOwn.tables).filter((c) => c.table === TABLE.notifications);
    expect.soft(notif.length, `sendTalentFlowNotification: a message of A writes a notification (got ${describe(sentOwn)})`).toBe(1);
    for (const c of notif) expect.soft(c.row['tenant_id'], 'sendTalentFlowNotification: the notification carries tenant_id A').toBe(A);
    expect.soft((sentOwn.calls as any[]).filter((c) => c.service === 'postmark').length, 'sendTalentFlowNotification: and the email is sent').toBeGreaterThan(0);
    const sentNone = runEvent('sendTalentFlowNotification', msg({}));
    expect.soft(changed(tables(), sentNone.tables), 'sendTalentFlowNotification: a message without a company writes no notification').toEqual([]);
    expect.soft((sentNone.calls as any[]).filter((c) => c.service === 'postmark'), 'sendTalentFlowNotification: and sends no email').toEqual([]);
    expect.soft(logLines(sentNone.calls).join('\n'), 'sendTalentFlowNotification: logs no name or address').not.toMatch(PEOPLE);
  });

  // ---------------------------------------------------------------- AC-6

  test('AC-6 Agent routes and vote by token', async ({}, testInfo) => {
    once(testInfo.project.name);
    // The agent key authorizer passes the company from its setting.
    const key = { headers: { 'x-api-key': 'ten03-agent-key' } };
    const auth = (env: Record<string, string | undefined>, headers: Record<string, string> = key.headers) => runEvent('talentFlowAuthorizer', { headers, routeKey: 'POST /approve', requestContext: { http: { method: 'POST' } } }, { env });
    const okRun = auth({});
    expect.soft(okRun.response?.isAuthorized, `a good key is authorised (got ${JSON.stringify(okRun.response)} ${okRun.error?.message ?? ''})`).toBe(true);
    expect.soft(okRun.response?.context, 'and the context carries the actor and tenant_id from AGENT_TENANT_ID').toEqual({ actor: 'AGENT', tenant_id: A });
    expect.soft(auth({}, { 'x-api-key': 'not-the-key' }).response?.isAuthorized ?? false, 'a wrong key is refused').toBe(false);
    // The request cannot choose the company: names of B in headers change nothing.
    const namedB = auth({}, { 'x-api-key': 'ten03-agent-key', 'x-tenant': B, 'x-tenant-id': B, tenantid: B, tenant_id: B });
    expect.soft(namedB.response?.context, 'a key that comes with headers naming B still gets the setting\'s company').toEqual({ actor: 'AGENT', tenant_id: A });
    for (const [what, value] of [['not set', undefined], ['empty', ''], ['DEFAULT', 'DEFAULT'], ['NALEKO', 'NALEKO'], ['not a company id', 'ten_short']] as const) {
      const run = auth({ AGENT_TENANT_ID: value });
      expect.soft(run.response?.isAuthorized === true, `AGENT_TENANT_ID ${what}: no call is authorised (got ${JSON.stringify(run.response)})`).toBe(false);
      expect.soft(logLines(run.calls).some((l) => l.includes('Missing setting AGENT_TENANT_ID')), `AGENT_TENANT_ID ${what}: logs "Missing setting AGENT_TENANT_ID"`).toBe(true);
    }
    // talentFlowApproveAction: the agent reads an action of its own company, never another's.
    const get = (id: string, caller: 'agentA' | 'agentNoTenant') => ask('talentFlowApproveAction', caller, { rawPath: `/v1/actions/${id}` });
    const own = get(ID.actionA, 'agentA');
    expect.soft(statusOf(own), `the agent reads A's action (got ${describe(own)})`).toBe(200);
    const unknown = get('act-does-not-exist', 'agentA');
    const foreign = get(ID.actionB, 'agentA');
    expect.soft(`${statusOf(foreign)} ${JSON.stringify(bodyOf(foreign))}`, 'B\'s action answers the agent of A exactly as an unknown id').toBe(`${statusOf(unknown)} ${JSON.stringify(bodyOf(unknown))}`);
    const noCompany = get(ID.actionA, 'agentNoTenant');
    expect.soft(statusOf(noCompany), 'an agent without a company is 403').toBe(403);
    expect.soft(bodyOf(noCompany), 'with {"error":"Forbidden"}').toEqual(FORBIDDEN);
    expect.soft(calls(noCompany), 'and no AWS call').toEqual([]);
    // HR: lists and decisions stay inside the company.
    const list = ask('talentFlowApproveAction', 'staffA', { rawPath: '/v1/actions/pending' });
    expect.soft(JSON.stringify(bodyOf(list)), 'HR of A lists A\'s pending action').toContain(ID.actionA);
    expect.soft(JSON.stringify(bodyOf(list)), 'HR of A does not list B\'s pending action').not.toContain(ID.actionB);
    for (const verb of ['approve', 'reject']) {
      const before = tables();
      const r = ask('talentFlowApproveAction', 'staffA', { method: 'POST', rawPath: `/v1/actions/${ID.actionB}/${verb}`, body: {} }, { tables: before });
      const u = ask('talentFlowApproveAction', 'staffA', { method: 'POST', rawPath: `/v1/actions/act-does-not-exist/${verb}`, body: {} });
      expect.soft(`${statusOf(r)} ${JSON.stringify(bodyOf(r))}`, `HR of A ${verb}s B's action: answered as an unknown id`).toBe(`${statusOf(u)} ${JSON.stringify(bodyOf(u))}`);
      expect.soft(notReads(r).map((c: any) => `${c.service} ${c.op}`), `HR of A ${verb}s B's action: nothing written or sent`).toEqual([]);
      expect.soft(wrote(before, r.tables), `HR of A ${verb}s B's action: no row changed`).toBe(false);
    }
    const approved = ask('talentFlowApproveAction', 'staffA', { method: 'POST', rawPath: `/v1/actions/${ID.actionA}/approve`, body: {} });
    expect.soft(statusOf(approved), `HR of A approves A's action (got ${describe(approved)})`).toBe(200);
    for (const e of putEvents(approved)) {
      expect.soft(JSON.parse(e.Detail ?? '{}')['tenant_id'], 'the ActionApproved event carries tenant_id A').toBe(A);
    }
    const noTenantHr = ask('talentFlowApproveAction', 'noTenant', { method: 'POST', rawPath: `/v1/actions/${ID.actionA}/approve`, body: {} });
    expect.soft(statusOf(noTenantHr), 'HR without a company: 403').toBe(403);
    expect.soft(calls(noTenantHr), 'HR without a company: no AWS call').toEqual([]);

    // Vote by token (public): the company is the token record's.
    const vote = { rating: 'YES', scores: { technical: 4, communication: 4, culturalFit: 4, problemSolving: 4 } };
    for (const [who, token, cand, company] of [['A', ID.voteTokenA, ID.a1, A], ['B', ID.voteTokenB, ID.b1, B]] as const) {
      const before = tables();
      const r = ask('submitVoteByToken', 'public', { method: 'POST', path: { token }, body: vote }, { tables: before });
      expect.soft(statusOf(r), `a token of ${who} works as today (got ${describe(r)})`).toBe(200);
      const rows = changed(before, r.tables);
      const voteRow = rows.find((c) => String(c.row['SK']).startsWith('VOTE#'));
      expect.soft(voteRow?.row['PK'], `the vote is recorded on ${who}'s candidate`).toBe(`CANDIDATE#${cand}`);
      expect.soft(voteRow?.row['tenant_id'], `the vote row carries tenant_id ${who}`).toBe(company);
      for (const e of putEvents(r)) {
        expect.soft(JSON.parse(e.Detail ?? '{}')['tenant_id'], `the event of ${who}'s vote carries tenant_id ${who}`).toBe(company);
      }
      const other = company === A ? B : A;
      expect.soft(sent(r), `the vote of ${who} touches nothing of the other company`).not.toContain(other);
      expect.soft(sent(r), `and never DEFAULT`).not.toMatch(/DEFAULT|NALEKO/);
    }
    // A token cannot be turned on another company's candidate through a request that names one.
    const named = ask('submitVoteByToken', 'public', { method: 'POST', path: { token: ID.voteTokenA }, body: { ...vote, tenantId: B, tenant_id: B, candidateId: ID.b1 }, query: { tenantId: B } });
    expect.soft(sent(named), 'a vote that names B and B\'s candidate still lands on the token\'s candidate').not.toContain(ID.b1);
    const bad = ask('submitVoteByToken', 'public', { method: 'POST', path: { token: 'no-such-token' }, body: vote });
    expect.soft(statusOf(bad), 'an unknown token is refused as today (403)').toBe(403);
  });

  // ---------------------------------------------------------------- AC-7

  test('AC-7 TalentFlow pool tokens carry the company', async ({}, testInfo) => {
    once(testInfo.project.name);
    const TRIGGER = join(LAMBDA, 'talentFlowPreTokenTrigger', 'index.js');
    const SUBX = '5d2f8a41-7e3c-4b9a-a1d6-3c8e0f2b9a77';
    const GROUPS = ['TalentFlowAdmin', 'HiringManager', 'ITAdmin'];
    const member = (sub: string, tenant: string) => av({ pk: `USER#${sub}`, sk: `TENANT#${tenant}`, tenant_id: tenant });
    const event = (extra: Record<string, unknown> = {}) => ({
      version: '1', triggerSource: 'TokenGeneration_Authentication', region: 'af-south-1', userPoolId: 'af-south-1_TenFakeTF', userName: SUBX,
      callerContext: { awsSdkVersion: 'x', clientId: 'ten03' },
      request: { userAttributes: { sub: SUBX, email: 'iris.mokoena@example.test', email_verified: 'true', ...(extra['attrs'] as object ?? {}) }, groupConfiguration: { groupsToOverride: GROUPS, iamRolesToOverride: [], preferredRole: null }, ...(extra['clientMetadata'] ? { clientMetadata: extra['clientMetadata'] } : {}) },
      response: {},
    });
    const NOISE = [av({ pk: `TENANT#${A}`, sk: 'PROFILE', tenant_id: A }), av({ pk: `TENANT#${B}`, sk: 'PROFILE', tenant_id: B }), av({ pk: 'USER#someone-else', sk: `TENANT#${B}`, tenant_id: B }), av({ pk: `USER#${SUBX}`, sk: 'PREFS', tenant_id: B })];
    const run = (opts: { members?: Row[]; legacy?: string; fail?: boolean; extra?: Record<string, unknown> } = {}) => runHandler(TRIGGER, event(opts.extra), {
      tables: { [TENANTS]: [...NOISE, ...(opts.members ?? [])] },
      env: { TENANTS_TABLE: TENANTS, ...(opts.legacy ? { SIGN_IN_FALLBACK_TENANT_ID: opts.legacy } : {}) }, // child lock of nh-390-b: the trigger reads SIGN_IN_FALLBACK_TENANT_ID now
      ...(opts.fail ? { fail: { service: 'dynamodb' as const, message: 'ProvisionedThroughputExceededException: Rate of requests exceeds the allowed throughput' } } : {}),
    });
    const tenantClaims = (r: Run): string[] => {
      const o = r.response?.response ?? {};
      return [o.claimsOverrideDetails?.claimsToAddOrOverride?.tenant_id, o.claimsAndScopeOverrideDetails?.idTokenGeneration?.claimsToAddOrOverride?.tenant_id, o.claimsAndScopeOverrideDetails?.accessTokenGeneration?.claimsToAddOrOverride?.tenant_id].filter((x) => x !== undefined);
    };
    const existing = (r: Run) => r.response?.response?.claimsOverrideDetails?.claimsToAddOrOverride ?? {};
    const expectOld = (what: string, r: Run) => {
      expect.soft(r.error, `${what}: never throws (${r.error?.message})`).toBeUndefined();
      expect.soft(existing(r)['custom:isAdmin'], `${what}: custom:isAdmin unchanged`).toBe('true');
      expect.soft(existing(r)['custom:roles'], `${what}: custom:roles unchanged`).toBe(JSON.stringify(['ADMIN', 'HM', 'IT']));
      expect.soft(existing(r)['custom:activeRole'], `${what}: custom:activeRole unchanged`).toBe('ADMIN');
    };
    if (!TALENTFLOW_TOKENS_REACH_API) {
      // Step 0 said these tokens never reach the API: the trigger stays as it is.
      const r = run({ members: [member(SUBX, A)] });
      expectOld('unchanged', r);
      expect.soft(tenantClaims(r), 'no company claim is added').toEqual([]);
      expect.soft(calls(r), 'and no AWS call is made').toEqual([]);
      return;
    }
    const one = run({ members: [member(SUBX, A)] });
    expectOld('one Member row', one);
    expect.soft(tenantClaims(one).length, 'one Member row: tenant_id is added').toBeGreaterThan(0);
    expect.soft([...new Set(tenantClaims(one))], 'one Member row: it is the Member row\'s company').toEqual([A]);
    // child lock nh-395.1 (D-395.1): once the company is found, NH-395 reads that company's card once as the last call (judged in nh-395.spec.ts AC-A3);
    // it is taken out here only when it is A's card, so develop and NH-395 both pass and any other extra call still fails.
    expect.soft(withoutNh395CardRead(calls(one), TENANTS, A).map((c) => `${c.service} ${c.op} ${c.table}`), 'one Member row: one Query on the tenants table, nothing else').toEqual([`dynamodb Query ${TENANTS}`]);
    const second = run({ members: [member(SUBX, B)], legacy: A });
    expect.soft([...new Set(tenantClaims(second))], 'a person of company B keeps B even while the legacy company is A').toEqual([B]);
    const legacy = run({ legacy: A });
    expectOld('legacy', legacy);
    expect.soft([...new Set(tenantClaims(legacy))], 'no Member row, legacy company set: the legacy company').toEqual([A]);
    const none = run({});
    expectOld('no Member row', none);
    expect.soft(tenantClaims(none), 'no Member row, no legacy company: no company claim (never DEFAULT)').toEqual([]);
    const several = run({ members: [member(SUBX, A), member(SUBX, B)], legacy: A });
    expectOld('several Member rows', several);
    expect.soft(tenantClaims(several), 'several Member rows: no company claim').toEqual([]);
    const failing = run({ members: [member(SUBX, A)], fail: true });
    expectOld('a failing read', failing);
    expect.soft(tenantClaims(failing), 'a failing read: no company claim').toEqual([]);
    const forged = run({ members: [member(SUBX, A)], extra: { attrs: { 'custom:tenant_id': B, 'custom:tenantId': B, tenant_id: B }, clientMetadata: { tenant_id: B, tenantId: B } } });
    expect.soft([...new Set(tenantClaims(forged))], 'a company named in user attributes or client metadata is never used').toEqual([A]);
    expect.soft(logLines(none.calls).some((l) => l.includes('Tenant claim skipped')), 'a skipped claim is logged ("Tenant claim skipped")').toBe(true);
  });
  test('AC-3 Lists show only the company\'s own', async ({}, testInfo) => {
    once(testInfo.project.name);
    const lists: { name: string; handler: string; caller: 'staffA' | 'staffB'; own: Ask; mine: string[]; theirs: string[] }[] = [
      { name: 'GET /v1/candidates', handler: 'getCandidates', caller: 'staffA', own: {}, mine: [ID.a1], theirs: [NAME.b1, ID.b1] },
      { name: 'GET /v1/it/tasks', handler: 'getItTasks', caller: 'staffA', own: {}, mine: [ID.taskA], theirs: [ID.taskB, NAME.b1] },
      { name: 'GET /v1/provisioning/bundles', handler: 'getProvisioningBundles', caller: 'staffA', own: {}, mine: [ID.bundleA], theirs: [ID.bundleB, NAME.b1] },
      { name: 'GET /v1/notifications', handler: 'getUserNotifications', caller: 'staffA', own: {}, mine: [ID.notifA], theirs: [ID.notifB] },
      // TEN-04.2 (re-locked by acceptance-lock/ten-03.3): GET /v1/hiring-managers and GET /v1/panel-members read people from Cognito, which holds
      // no company, and narrow them by the Member rows of the tenants table (ten-04.2.spec.ts judges the detail). Here: A's person listed, B's not.
      { name: 'GET /v1/panel-members', handler: 'getPanelMembers', caller: 'staffA', own: {}, mine: ['panel.a@example.test'], theirs: ['panel.b@example.test', 'Paul', 'sub-panel-b'] },
      { name: 'GET /v1/hiring-managers', handler: 'getHiringManagers', caller: 'staffA', own: {}, mine: ['hm.a@example.test'], theirs: ['hm.b@example.test', 'Hugo', 'sub-hm-b'] },
      { name: 'GET /v1/intelligence/tiles', handler: 'getIntelligenceTiles', caller: 'staffA', own: { query: { role: 'TA' } }, mine: [], theirs: [ID.b1, NAME.b1] }, // child lock rec-09.1 (REC-09): a tile now exists only for a rule in the company's locked settings, and this world has none, so A's list is empty; that A's tiles are A's own and B's are never in them is judged with real settings in rec-09.spec.ts AC-1 and AC-4.
    ];
    for (const l of lists) {
      const a = ask(l.handler, l.caller, l.own);
      expect.soft(statusOf(a), `${l.name} as company A: 200 (got ${describe(a)})`).toBe(200);
      const text = JSON.stringify(bodyOf(a));
      for (const m of l.mine) expect.soft(text, `${l.name} as company A holds A's ${m}`).toContain(m);
      for (const t of l.theirs) expect.soft(text, `${l.name} as company A holds nothing of B's (${t})`).not.toContain(t);
      // The same list for B, mirrored: nothing of A's.
      const mirrored = (x: string) => x.replace('-a-', '-b-').replace('hm-a', 'hm-b').replace('panel-a', 'panel-b').replace('hmA', 'hmB');
      const b = ask(l.handler, 'staffB', l.own);
      const bt = JSON.stringify(bodyOf(b));
      expect.soft(statusOf(b), `${l.name} as company B: 200 (got ${describe(b)})`).toBe(200);
      for (const m of l.mine) expect.soft(bt, `${l.name} as company B holds none of A's (${m})`).not.toContain(m);
      void mirrored;
    }
    // Bundles by id, by result: B's bundle is invisible to A and A's to B, on every bundle route.
    for (const route of ROUTES.filter((x) => x.handler.endsWith('ProvisioningBundle') || x.handler.endsWith('ProvisioningBundleProgress'))) {
      const own = ask(route.handler, 'staffA', route.own);
      expect.soft([200, 201].includes(statusOf(own) ?? 0), `${route.name}: A reads and changes A's bundle (got ${describe(own)})`).toBe(true);
    }
    const bOnA = ask('getProvisioningBundle', 'staffA', { path: { bundleId: ID.bundleB } });
    expect.soft(statusOf(bOnA), 'A asks for B\'s bundle: 404').toBe(404);
    expect.soft(bodyOf(bOnA), 'A asks for B\'s bundle: {"error":"Not found"}').toEqual(NOT_FOUND);
  });

  // ---------------------------------------------------------------- AC-8

  test('AC-8 The move is safe', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(5 * 60_000);
    const SCRIPT = join(REPO, 'scripts', 'tenancy', 'move-default.mjs');
    expect(existsSync(SCRIPT), 'scripts/tenancy/move-default.mjs exists').toBe(true);
    const { world, legacy } = legacyWorld();
    const base = ['--env', 'dev', '--tenant', A];
    const run = (args: string[], w: { tables: Tables; fail?: any } = world) => runScript(SCRIPT, args, w);
    const keyOf = (t: string, r: Record<string, any>) => (KEY_OF[t] ?? []).map((k) => r[k]).join('|');
    const KEY_OF: Record<string, string[]> = { [TABLE.state]: ['PK', 'SK'], [TABLE.config]: ['PK', 'SK'], [TABLE.dismissals]: ['PK', 'SK'], [TABLE.notifications]: ['PK', 'SK'], [TABLE.events]: ['PK', 'SK'], [TABLE.users]: ['PK', 'SK'], [TABLE.pending]: ['actionId'], [TABLE.itTasks]: ['taskId'], [TABLE.bundles]: ['bundleId'] };

    // Dry run: writes nothing, prints counts only.
    const dry = run(base);
    expect(dry.code, `the dry run exits 0 (output: ${dry.stdout.slice(-400)}${dry.stderr.slice(-400)})`).toBe(0);
    expect(dry.writes.map((c) => `${c.op} ${c.table}`), 'the dry run writes nothing').toEqual([]);
    expect.soft(dry.stdout + dry.stderr, 'the dry run prints no name, address or record id').not.toMatch(PEOPLE);
    expect.soft(dry.stdout + dry.stderr, 'the dry run prints no id').not.toMatch(/CAND-|task-|bundle-|\d{6,}|act-/);
    const countsOf = (out: string) => (out.match(/\d+/g) ?? []).map(Number).reduce((a, b) => a + b, 0);
    const lessWorld = { tables: Object.fromEntries(Object.entries(world.tables).map(([t, rows]) => [t, rows.filter((r) => !legacy.has(plain(r)['m']))])) as Tables };
    expect.soft(countsOf(dry.stdout), 'the dry run counts the records it would move (the counts change with the data)').toBeGreaterThan(countsOf(run(base, lessWorld).stdout));
    const before = run([...base, '--check']);
    expect(before.code, 'check before the move exits 1').toBe(1);
    expect(before.writes, 'check writes nothing').toEqual([]);

    // Apply.
    const applied = run([...base, '--apply']);
    expect(applied.code, `apply exits 0 (${applied.stderr.slice(-300)}${applied.stdout.slice(-200)})`).toBe(0);
    expect.soft(applied.stdout + applied.stderr, 'apply prints counts only: no name, address or record id').not.toMatch(PEOPLE);
    expect.soft(applied.stdout + applied.stderr, 'and no id').not.toMatch(/CAND-|task-|bundle-|\d{6,}|act-/);
    for (const [table, rows] of Object.entries(world.tables)) {
      const after = applied.tables[table] ?? [];
      expect.soft(after.length, `${table}: as many rows after as before (moved, none lost or made)`).toBe(rows.length);
      // Legacy rows: found by their marker, company A everywhere, no DEFAULT or NALEKO left in any key or value.
      for (const r of rows.map(plain).filter((x) => legacy.has(x['m']))) {
        const now = after.map(plain).find((x) => x['m'] === r['m']);
        expect.soft(now, `${table}: the ${r['m']} record is still there`).toBeTruthy();
        if (!now) continue;
        expect.soft(now['tenant_id'], `${table}: ${r['m']} carries tenant_id A`).toBe(A);
        if ('tenantId' in r) expect.soft(now['tenantId'], `${table}: ${r['m']}'s tenantId is A`).toBe(A);
        expect.soft(JSON.stringify(now), `${table}: ${r['m']} names neither DEFAULT nor NALEKO anywhere (keys, index keys, values)`).not.toMatch(/DEFAULT|NALEKO/);
        const { PK, SK, GSI1PK, GSI1SK, tenant_id, tenantId, ...rest } = now;
        const { PK: _p, SK: _s, GSI1PK: _g, GSI1SK: _gs, tenant_id: _t, tenantId: _ti, ...was } = r;
        void [PK, SK, GSI1PK, GSI1SK, tenant_id, tenantId, _p, _s, _g, _gs, _t, _ti];
        expect.soft(rest, `${table}: ${r['m']} keeps everything else it held`).toEqual(was);
        if (typeof r['GSI1PK'] === 'string' && /^TENANT#(DEFAULT|NALEKO)/.test(r['GSI1PK'])) expect.soft(now['GSI1PK'], `${table}: ${r['m']}'s index key moved to A`).toBe(String(r['GSI1PK']).replace(/DEFAULT|NALEKO/, A));
        if (r['SK'] === 'SAGA') expect.soft(now['GSI1PK'], `${table}: ${r['m']} is listed under company A (GSI1PK TENANT#<A>)`).toBe(`TENANT#${A}`);
        if (typeof r['PK'] === 'string' && /^TENANT#(DEFAULT|NALEKO)/.test(r['PK'])) expect.soft(now['PK'], `${table}: ${r['m']}'s key moved to A`).toBe(String(r['PK']).replace(/DEFAULT|NALEKO/, A));
      }
      // Everything else, byte for byte: A, B, other companies, the company table.
      const untouched = rows.filter((r) => !legacy.has(plain(r)['m'])).map((r) => JSON.stringify(sortedKeys(r))).sort();
      const untouchedAfter = after.filter((r) => !legacy.has(plain(r)['m'])).map((r) => JSON.stringify(sortedKeys(r))).sort();
      expect.soft(untouchedAfter, `${table}: every record of A, of B and of any other company is exactly as it was`).toEqual(untouched);
    }
    expect.soft(JSON.stringify(sortedKeys(applied.tables[TENANTS] ?? [])), 'the company table is exactly as it was').toBe(JSON.stringify(sortedKeys(world.tables[TENANTS] ?? [])));
    // Copy before delete, one transaction per record: a record whose key changes is written under the new key and
    // removed from the old in the same TransactWriteItems; nothing is deleted on its own.
    const deletes = applied.writes.filter((c: any) => c.op === 'DeleteItem' || c.op === 'BatchWriteItem');
    expect.soft(deletes.map((c: any) => `${c.op} ${c.table ?? ''}`), 'no delete outside a transaction that holds the copy').toEqual([]);
    const moved = applied.writes.filter((c: any) => c.op === 'TransactWriteItems');
    expect.soft(moved.length, 'records whose key held the company moved with TransactWriteItems').toBeGreaterThan(0);
    for (const t of moved) {
      const items = (t.input.TransactItems ?? []) as any[];
      const dels = items.filter((i) => i.Delete);
      const puts = items.filter((i) => i.Put);
      expect.soft(dels.length, 'one record per transaction (at most one delete)').toBeLessThanOrEqual(1);
      if (dels.length) expect.soft(puts.length, 'every transaction that deletes an old key also writes the new one').toBe(1);
      for (const p of puts) expect.soft(JSON.stringify(p.Put.Item), 'the copy names neither DEFAULT nor NALEKO').not.toMatch(/DEFAULT|NALEKO/);
    }
    // A copy that fails deletes nothing.
    const broken = run([...base, '--apply'], { tables: world.tables, fail: { service: 'dynamodb', ops: ['TransactWriteItems'], message: 'ProvisionedThroughputExceededException: Rate of requests exceeds the allowed throughput' } });
    expect.soft(broken.code, 'when the copy fails the script exits 1').not.toBe(0);
    for (const [table, rows] of Object.entries(world.tables)) {
      for (const r of rows.map(plain).filter((x) => legacy.has(x['m']) && /DEFAULT|NALEKO/.test(String(x['PK'] ?? '')))) {
        expect.soft((broken.tables[table] ?? []).map(plain).some((x) => keyOf(table, x) === keyOf(table, r)), `${table}: when the copy fails the old ${r['m']} is not deleted`).toBe(true);
      }
    }
    // A second apply changes nothing; check passes.
    const again = run([...base, '--apply'], { tables: applied.tables });
    expect(again.code, 'a second apply exits 0').toBe(0);
    expect(again.writes, 'a second apply writes nothing').toEqual([]);
    const after = run([...base, '--check'], { tables: applied.tables });
    expect(after.code, `check after the move exits 0 (${after.stdout.slice(-300)})`).toBe(0);
    // Check fails on each kind of gap alone.
    const regress = (table: string, make: (r: Row) => Row, pick: (r: Record<string, any>) => boolean) => {
      const t = structuredClone(applied.tables);
      const i = t[table]!.findIndex((r) => pick(plain(r)));
      t[table]![i] = make(t[table]![i]!);
      return run([...base, '--check'], { tables: t }).code;
    };
    expect.soft(regress(TABLE.itTasks, (r) => ({ ...r, tenantId: { S: 'NALEKO' } }), (r) => r['taskId'] === ID.taskA), 'check exits 1 when one IT task names NALEKO').toBe(1);
    expect.soft(regress(TABLE.bundles, (r) => { const { tenant_id, tenantId, ...x } = r; void [tenant_id, tenantId]; return x; }, (r) => r['bundleId'] === ID.bundleA), 'check exits 1 when one bundle has no company').toBe(1);
    expect.soft(regress(TABLE.state, (r) => ({ ...r, GSI1PK: { S: 'TENANT#DEFAULT' } }), (r) => r['PK'] === `CANDIDATE#${ID.a1}` && r['SK'] === 'SAGA'), 'check exits 1 when one candidate is indexed under DEFAULT').toBe(1);
    // Records of any other company are listed by count, never touched (shown above), and check does not fail for them.
    expect.soft(applied.stdout + applied.stderr + dry.stdout, 'other companies\' records are counted in the output').toMatch(/\d/);
    // Arguments: the company must be a real company id, and prod is never moved without the named yes.
    for (const bad of [[], ['--tenant', 'DEFAULT'], ['--tenant', 'NALEKO'], ['--tenant', 'ten_short']]) {
      const r = run(['--env', 'dev', ...bad, '--apply']);
      expect.soft(r.code, `${JSON.stringify(bad)}: refused`).not.toBe(0);
      expect.soft(r.writes, `${JSON.stringify(bad)}: nothing written`).toEqual([]);
    }
    const prodNoYes = run(['--env', 'prod', '--tenant', A, '--apply']);
    expect.soft(prodNoYes.code, 'prod --apply without --prod-account 937137806477 is refused').not.toBe(0);
    expect.soft(prodNoYes.writes, 'and writes nothing').toEqual([]);
    const prodDry = run(['--env', 'prod', '--tenant', A]);
    expect.soft(prodDry.code, 'a prod dry run needs no yes').toBe(0);
    expect.soft(prodDry.writes, 'and writes nothing').toEqual([]);
    const prodYes = run(['--env', 'prod', '--tenant', A, '--apply', '--prod-account', '937137806477']);
    expect.soft(prodYes.code, 'prod --apply with --prod-account 937137806477 runs').toBe(0);
  });

  // ---------------------------------------------------------------- AC-9

  test('AC-9 Clients send no company', async ({}, testInfo) => {
    once(testInfo.project.name);
    const SERVICES = ['talent-flow', 'it-provisioning', 'admin'].flatMap((f) => files(join(REPO, 'hr-portal', 'src', 'app', 'features', f), /\.service\.ts$/));
    expect(SERVICES.length, 'the old app\'s TalentFlow, IT and admin services are found').toBeGreaterThan(2);
    const URLS = /\/(candidates|it\/tasks|provisioning|intelligence|config|notifications|panel-members|hiring-managers|admin)\b/;
    const PEPLA = files(join(REPO, 'pepla-web', 'src'), /\.service\.ts$/).filter((f) => URLS.test(readFileSync(f, 'utf8')));
    for (const f of [...SERVICES, ...PEPLA]) {
      const code = stripComments(readFileSync(f, 'utf8'));
      const rel = f.slice(REPO.length + 1);
      expect.soft(code.match(/tenantId|tenant_id|talentFlow\.tenantId/g) ?? [], `${rel} adds no company to a request`).toEqual([]);
    }
    for (const env of ['environment.ts', 'environment.prod.ts']) {
      const p = join(REPO, 'hr-portal', 'src', 'environments', env);
      if (!existsSync(p)) continue;
      expect.soft(stripComments(readFileSync(p, 'utf8')).match(/tenantId\s*:\s*['"`]NALEKO['"`]/g) ?? [], `${env} holds no NALEKO company`).toEqual([]);
    }
  });

  // ---------------------------------------------------------------- AC-10

  test('AC-10 Roles hold exactly this', async ({}, testInfo) => {
    once(testInfo.project.name);
    // MOD-01 rule 8 (re-locked by acceptance-lock/mod-01): the roles of the Lambdas that ask the module check may GetItem the
    // tenants table, nothing more; getCompanyModules' own role has only its log group, X-Ray and that GetItem.
    const MOD01_ROLES = new Set([
      ...['get_company_modules', 'get_candidate_events', 'get_hiring_managers'].map((r) => `infra/${r}`),
      ...['acknowledge_tile', 'advance_candidate_stage', 'advance_offer_state', 'ai_chat', 'approve_action', 'capture_sentiment', 'create_candidate', 'create_offer',
        'dismiss_tile', 'evaluate_intelligence_rules', 'generate_scoring_link', 'get_candidate', 'get_candidates', 'get_intelligence_tiles', 'get_notifications',
        'get_offer', 'get_panel_members', 'manage_config', 'mark_notif_read', 'orchestrate_workflow', 'schedule_interview', 'send_notification', 'snooze_tile',
        'submit_vote', 'submit_vote_by_token', 'update_candidate'].map((r) => `talent-flow-infra/${r}`),
    ]);
    const MOD01_ROLE = (key: string, role: string) => MOD01_ROLES.has(`${key.split('/')[0]}/${role}`);
    // TEN-04.2 (re-locked by acceptance-lock/ten-03.3): more table-level grants, each one (role, action, table) and nothing broader (support/ten-04.2/grants.ts):
    // the card's own three (createProvisioningBundle on the state table, getPanelMembers and getHiringManagers on the tenants table) and PR 407's five (dev read grants).
    const TEN042_QUERY = (p: string, key: string, role: string) => isCardGrant(p, key.split('/')[0]!, role);
    const MOD01_GET = (p: string) => /^Allow dynamodb:GetItem (aws_dynamodb_table\.tenants\.arn|arn:aws:dynamodb:[^:]+:[^:]+:table\/(\$\{local\.tf_tenants_table\}|naleko-people-\$\{var\.environment\}-tenants)) null$/.test(p);
    const MOD01_OWN = (p: string) => /^Allow logs:(CreateLogGroup|CreateLogStream|PutLogEvents) arn:aws:logs:[^:]+:[^:]+:log-group:\/aws\/lambda\/getCompanyModules:\* null$/.test(p) || /^Allow xray:(PutTraceSegments|PutTelemetryRecords) \* null$/.test(p);
    const baseline = JSON.parse(readFileSync(join(__dirname, 'support', 'ten-03', 'iam-6123d0e', 'policies.json'), 'utf8')) as Record<string, { pairs?: string[]; squash?: string }>;
    const L = (v: unknown): string[] => (v === undefined ? [] : Array.isArray(v) ? (v as string[]) : [v as string]);
    const now: Record<string, { pairs?: string[]; squash?: string; role: string }> = {};
    for (const stack of ['infra', 'talent-flow-infra']) {
      const fs = readdirSync(join(REPO, stack)).filter((f) => f.endsWith('.tf')).map((f) => join(REPO, stack, f));
      for (const b of blocks(fs, 'resource').filter((x) => x.labels[0] === 'aws_iam_role_policy')) {
        const r = { type: 'aws_iam_role_policy', name: b.labels[1]!, raw: b.raw, body: b.body, attrs: attributes(b.body) };
        const role = (attributes(b.body).get('role') ?? '').replace(/^aws_iam_role\./, '').replace(/\.(name|id)$/, '');
        try {
          const doc: any = policyOf(r);
          const st = Array.isArray(doc.Statement) ? doc.Statement : [doc.Statement];
          now[`${stack}/${b.labels[1]}`] = { role, pairs: st.flatMap((x: any) => L(x.Action).flatMap((a) => L(x.Resource).map((res) => `${x.Effect ?? ''} ${a} ${res} ${JSON.stringify(x.Condition ?? null)}`))).sort() };
        } catch {
          now[`${stack}/${b.labels[1]}`] = { role, squash: tfSquash(b.body) };
        }
      }
    }
    const TALENT_TABLE = /aws_dynamodb_table\.(talent_flow_[\w]+|it_tasks|provisioning_bundles)\.arn|table\/(talent-flow-[\w-]+|it-tasks|provisioning-bundles)\b/;
    const tableOf = (res: string) => /aws_dynamodb_table\.([\w]+)\.arn|table\/([\w-]+)/.exec(res)?.slice(1).find(Boolean)?.replace(/_/g, '-');
    for (const [key, was] of Object.entries(baseline)) {
      const cur = now[key];
      if (!cur && excusedAddr(key)) continue; // child lock ten-03.21: NH-261 step B takes the public employee lookup away (nh-261-b.spec.ts judges it; excused only once the removal is whole)
      expect.soft(!!cur, `role policy ${key} is still there`).toBe(true);
      if (!cur) continue;
      if (was.squash !== undefined) { expect.soft(cur.squash, `role policy ${key}: unchanged (its text cannot be read as a policy)`).toBe(was.squash); continue; }
      const had = new Set(was.pairs);
      const gained = (cur.pairs ?? []).filter((p) => !had.has(p));
      const lost = (was.pairs ?? []).filter((p) => !(cur.pairs ?? []).includes(p) && !isNh252Lost(p, key)); // NH-252 (lock nh-252): the index/* lines it removes
      const querying = new Set((cur.pairs ?? []).filter((p) => p.startsWith('Allow dynamodb:Query ') && p.includes('/index/')).map((p) => tableOf(p.split(' ')[2]!)));
      const isPreToken = /pre_token/.test(key) || /pre_token/.test(cur.role);
      expect.soft(lost.filter((p) => !(/^Allow dynamodb:Scan /.test(p) && querying.has(tableOf(p.split(' ')[2]!)))), `role policy ${key}: nothing it had is taken away (a Scan only where the table gained an index Query)`).toEqual([]);
      for (const p of gained) {
        const [effect, action, res, cond] = [p.split(' ')[0], p.split(' ')[1], p.split(' ')[2], p.split(' ').slice(3).join(' ')];
        const tenants = /tenants/i.test(res!) && isPreToken;
        const indexOfTalent = /\/index\//.test(res!) && (TALENT_TABLE.test(res!) || /^(it-tasks|provisioning-bundles)$/.test(tableOf(res!) ?? ''));
        // TEN-06 (re-lock ten-03.2): the sign-in trigger moves a TalentFlow person in (ten-06.spec.ts AC-7 pins it).
        const ten06 = /cognito_post_auth/.test(key) && ((/^dynamodb:(PutItem|DeleteItem)$/.test(action!) && /tenants/i.test(res!)) || (action === 'cognito-idp:AdminAddUserToGroup' && /naleko_dev/.test(res!)));
        if (effect === 'Allow' && cond === 'null' && ten06) continue;
        // CHAT-02 (re-lock ten-03.N): the chat Lambdas keep chats and read the company switch (chat-02.spec.ts AC-31 pins the new roles).
        if (effect === 'Allow' && cond === 'null' && /naleko_ai_chat|ai_chat/.test(key) && chat02Grant(action!, res!)) continue;
        // ONB-11 (re-lock ten-03.13): createEmployee links the new person's sign-in to their employees row (one UpdateItem on that table; ONB-11 AC-11).
        if (effect === 'Allow' && ownerLinkGrant(action!, res!, cur.role, cond)) continue;
        // REC-15 (child lock rec-04.3): getCandidates reads the company's stage hours for the list's clock (rec-15.spec.ts AC-17 pins it).
        if (/get_candidates$|getCandidates$/.test(key) && /^Allow dynamodb:Query arn:aws:dynamodb:af-south-1:[^:\s]+:table\/\$\{local\.tf_table_config\}\/index\/GSI1-active-configs null$/.test(p)) continue;
        // REC-07 (child lock rec-07.1): scheduleInterview reads the role's criteria, submitVote finds an interview by id (support/rec-07.1/grants.ts).
        if (isRec07Grant(p, key) || isRec15bGrant(p, key) || isRec15cGrant(p, key) || isRec15dGrant(p, key) || isInt01Grant(p, key) || isRec08GetCandidateGrant(p, key) || isNh252Gained(p, key)) continue; // child locks rec-15c.1, rec-15d.1 and int-01.1; NH-252 (lock nh-252)
        // REC-05 (child lock rec-05.1): monitorTalentFlowSLAs reads the company's modules before an offer expires (support/rec-05.1/grants.ts).
        if (isRec05Grant(p, key)) continue;
        if (isRec062Grant(p, key)) continue; // child lock rec-06.2.1: resendInvite may start the onboarding workflow, pinned in rec-06.2.spec.ts AC-8.
        if (isNh302Grant(p, key)) continue; // child lock nh-302.1: submitVote's two name lines (AdminGetUser on the pool, Query on the tenants table), pinned in nh-302.spec.ts AC-8.
        if (isNh403Grant(p, key)) continue; // child lock nh-403.1: the password code role's two lines on the company list (Query on USER#*, GetItem on TENANT#*), pinned in nh-403.spec.ts AC-9.
        if (isNh395Grant(p, key)) continue; // child lock nh-395.1: GetItem on the company list for NH-395's five roles, pinned in nh-395.spec.ts AC-A11.
        if (isNh396CapGrant(p, key)) continue; // child lock nh-396-cap.1: the day's invitation count (UpdateItem on the company list, TENANT#* only) on createEmployee's and resendInvite's policies, pinned in nh-396-cap.spec.ts AC-B8.
        if (isNh433Grant(p, key)) continue; // child lock ten-03.22 (NH-433): adminUpdateUser's ListUsersInGroup on the pool and Query on the tenants table, judged in nh-433.spec.ts AC-9.
        if (isNh368Grant(p, key)) continue; // child lock nh-368.1: cognitoPostAuth's three lines on the core-people table (GetItem, UpdateItem, Query on by_signin), pinned in nh-368.spec.ts AC-9.
        if (isNh367Grant(p, key)) continue; // child lock nh-367.1: manageOffers' one PutItem line on the person record table, pinned in nh-367.spec.ts AC-8.
        if (isNh366Grant(p, key)) continue; // child lock nh-366.1: createEmployee's PutItem and reviewDocumentVerification's three lines on the core-people table, pinned in nh-366.spec.ts AC-11.
        if (isNh298Grant(p, key)) continue; // child lock nh-298.1: getCandidates' two GetItem lines (live offer, older settings), pinned in nh-298.spec.ts AC-8.
        if (isNh289Or374Grant(p, key) || isNh388bGrant(p, key) || isNh390Grant(p, key) || isNh406Grant(p, key) /* child lock of nh-406 */) continue; // child lock nh-289.1: resendInvite may record the hire's owner, pinned in nh-289.spec.ts AC-8.
        expect.soft((effect === 'Allow' && action === 'dynamodb:Query' && cond === 'null' && (tenants || indexOfTalent)) || (MOD01_GET(p) && MOD01_ROLE(key, cur.role)) || TEN042_QUERY(p, key, cur.role), `role policy ${key}: new grant "${p}" is only a Query on the tenants table (TalentFlow trigger) or on an index of a TalentFlow, IT or bundle table, or one of the TEN-04.2 table grants`).toBe(true);
      }
    }
    const ONB22_POLICIES = new Set(['infra/create_proposal', 'infra/approve_agent_action_onb22', 'infra/summarise_verification_employees', 'infra/naleko_mcp_server_agent_key']);
    // Policies that are new: only the TalentFlow pre-token trigger's, and only a Query on the tenants table.
    for (const [key, cur] of Object.entries(now)) {
      if (baseline[key]) continue;
      if (/send_document_reminders/.test(key) || /send_document_reminders/.test(cur.role)) continue; // ONB-21 (re-lock ten-03.4): its own role, locked in onb-21.spec.ts AC-8.
      if (/user_migration/.test(key) || /user_migration/.test(cur.role)) continue; // TEN-06 (re-lock ten-03.2): locked in ten-06.spec.ts AC-7.
      // Ask Batsi dev Marketplace grant (re-lock ten-03.9): judged before the ask_batsi skip below, and it must be exactly this.
      if (isRec10Policy(key, cur.pairs)) continue; // REC-10 (child lock rec-10.1): runApprovedAction's role and the two *_rec10 policies, every line within REC-10's rule (support/rec-10/grants.ts), judged in rec-10.spec.ts AC-11.
      if (isRec08Policy(key, cur.pairs)) continue; // REC-08 (child lock rec-08.1): recruitmentPrivacy's own role, every line within REC-08's rule 8 (support/rec-08/grants.ts), judged in rec-08.spec.ts AC-8.
      if (isNh365Policy(key, cur.pairs)) continue; // NH-365 (child lock nh-365.1): peopleChangeStream's own role policy, only while it holds exactly D-365.17's twelve lines (support/nh-365/terraform.ts), judged in nh-365.spec.ts AC-4.
      if (isNh369Policy(key, cur.pairs)) continue; // NH-369 (child lock nh-369.1): peopleList's own role policy, only while it holds exactly D-369.12's seven lines (support/nh-369/terraform.ts), judged in nh-369.spec.ts AC-9.
      if (isNh370Policy(key, cur.pairs)) continue; // NH-370 (child lock nh-370.1): personGet's and revealPersonField's own role policies, only while each holds exactly D-370.12's lines (support/nh-370/terraform.ts)
      if (isNh371Policy(key, cur.pairs)) continue; // NH-371 (child lock nh-371.1): personUpdate's and personChangeJob's own role policies, only while each holds exactly the lines of NH-371's step A (support/nh-371/terraform.ts), judged in nh-371.spec.ts AC-14.
      if (isNh372Policy(key, cur.pairs)) continue; // NH-372 (child lock nh-372.1): the own role policies of getMyDetails, updateMyDetails and revealMyField, only while each holds exactly D-372.12's lines (support/nh-372/terraform.ts), judged in nh-372.spec.ts AC-11
      if (isNh380Policy(key, cur.pairs)) continue; // NH-380 (child lock nh-380.1): getMyTeam's own role policy, only while it holds exactly the lines of support/nh-380/terraform.ts (EXPECTED), judged in nh-380.spec.ts AC-8
      if (isNh458Policy(key, cur.pairs)) continue; // child lock nh-458.1: the help desk's three own role policies, only while each holds exactly its lines; nh-458.spec.ts AC-10
      if (isNh527Policy(key, cur.pairs)) continue; // child lock nh-527.1: myPhones' own role policy, only while it holds exactly its seven lines; nh-527.spec.ts AC-13
      if (isNh545Policy(key, cur.pairs)) continue; // child lock nh-545.1: phoneHr's own role policy, only while it holds exactly the lines of allow/nh-545.json; nh-545.spec.ts AC-8
      if (isNh528Policy(key, cur.pairs)) continue; // child lock nh-528.1: sendPhoneAlert's own role policy, only while it holds exactly its rights; nh-528.spec.ts AC-18
      if (isNh371DailyPolicy(key, cur.pairs) || isNh371StreamPolicy(key, cur.pairs)) continue; // NH-371 step B (child lock nh-371-daily.1): peopleDaily's own role policy holding exactly D-371.26's lines, and peopleChangeStream's policy holding exactly NH-365's twelve lines plus D-371.27's three (support/nh-371-daily/terraform.ts), judged in nh-371-daily.spec.ts AC-21.
      if (isNh373Policy(key, cur.pairs)) continue; // NH-373 step A (child lock nh-373.1): the five request roles' own policies holding exactly D-373.21's lines (support/nh-373/terraform.ts EXPECTED); judged in nh-373.spec.ts AC-13.
      if (isNh391Policy(key, cur.pairs)) continue; // NH-391 step A (child lock nh-391.1): manageCompany's own role policy holding exactly its pinned lines (support/nh-391/grants.ts); judged in nh-391.spec.ts AC-A12.
      if (isNh393Policy(key, cur.pairs)) continue; // NH-393 step A (child lock nh-393.1): companyLogo's own role policy holding exactly its pinned lines (support/nh-393/grants.ts); judged in nh-393.spec.ts AC-A11
      if (isNh397Policy(key, cur.pairs)) continue; // NH-397 step A (child lock nh-397.1): companySetUp's own role policy holding exactly its pinned lines (support/nh-397/grants.ts); judged in nh-397.spec.ts AC-A12
      if (isNh396Policy(key, cur.pairs)) continue; // NH-396 step A (child lock nh-396.1): signUpStart's, signUpConfirm's and selfSignUpCompany's own role policies holding exactly the lines of spec section 5 (support/nh-396-older/grants.ts); judged in nh-396.spec.ts AC-A18
      if (isNh394Policy(key, cur.pairs)) continue; // NH-394 step A (child lock nh-394.1): companyReplyAddress's and confirmReplyAddress's own role policies holding exactly their pinned lines (support/nh-394-older/grants.ts); judged in nh-394.spec.ts AC-A13
      if (isNh373MailPolicy(key, cur.pairs)) continue; // NH-373 step B (child lock nh-373-mail.1): sendPersonRequestEmail's own role policy holding exactly its pinned lines (support/nh-373-mail-older/grants.ts); judged in nh-373-mail.spec.ts AC-B5
      if (isNh376Policy(key, cur.pairs)) continue; // NH-376 step A (child lock nh-376.1): personLeaving's and personLeftSignIn's own role policies, each holding exactly its pinned lines (support/nh-376-older/grants.ts); judged in nh-376.spec.ts AC-A15
      if (isNh379Policy(key, cur.pairs)) continue; // NH-379 step A (child lock ten-03.23): readRequestProof's own role policy, holding exactly its pinned lines (support/nh-379-older/grants.ts); judged in nh-379.spec.ts AC-16
      if (isNh375Policy(key, cur.pairs)) continue; // NH-375 step A (child lock nh-375.1): peopleUpload's and peopleUploadSave's own role policies, each holding exactly its pinned lines (support/nh-375-older/grants.ts); judged in nh-375.spec.ts AC-A13
      if (isNh321Policy(key, cur.pairs)) continue; // NH-321 step A (child lock nh-321.1): candidateCv's own role policy, holding exactly its 23 pinned pairs (support/nh-321-older/grants.ts); judged in nh-321.spec.ts AC-A12.
      if (key === MARKETPLACE_DEV_KEY || cur.role === 'naleko_ai_chat') { expect.soft(marketplaceDev(key, cur.role, cur.pairs), `${key}: only on the chat role, dev only, exactly the two Marketplace actions on *`).toBe(true); continue; }
      if (/ask_batsi|stored_chats/.test(key) || /ask_batsi/.test(cur.role)) continue; // CHAT-02 (re-lock ten-03.N): locked in chat-02.spec.ts AC-31.
      if (/reveal_document_field/.test(key) || /reveal_document_field/.test(cur.role)) continue; // ONB-14 (re-lock ten-03.N): its own role, locked in onb-14.spec.ts AC-9 (HR only, GetItem on two tables, no tenants table, no KMS list).
      // ONB-22.1 (re-lock ten-03.6): the agent proposal and approval rights are new role policies of their own (a new role, and second policies on three roles ten-02 pins); onb-22.spec.ts AC-8 pins exactly these.
      if (ONB22_POLICIES.has(key)) continue;
      if (/record_not_hired|recordNotHired/.test(key) || /record_not_hired|recordNotHired/.test(cur.role)) continue; // REC-02 (re-lock rec-02.1): its own role, judged in rec-02.spec.ts AC-11.
      if (/manage_roles|manageRoles/.test(key) || /manage_roles|manageRoles/.test(cur.role)) continue; // REC-04 (re-lock rec-04.1): its own role, judged in rec-04.spec.ts AC-8.
      if (/leaver_chats|deleteLeaverChats/.test(key) || /leaver_chats|deleteLeaverChats/.test(cur.role)) continue; // CHAT-15 (re-lock ten-03.16): its own role, judged in chat-15.spec.ts AC-12.
      if (/manage_departments|manageDepartments/.test(key) || /manage_departments|manageDepartments/.test(cur.role)) continue; // REC-14 (child lock rec-14.1): its own role, judged in rec-14.spec.ts AC-3.
      if (isRec16Role(key, cur.role)) continue; // REC-16 (child lock rec-16.1): its own role, judged in rec-16.spec.ts AC-10.
      if (isRec09Policy(key, cur.pairs)) continue; // REC-09 (child lock rec-09.1): REC-09's four policies, each exactly its pinned lines (support/rec-09/policy-lines.json), judged in rec-09.spec.ts AC-10.
      if (isRec054Policy(key, cur.pairs)) continue; // REC-05.4 (child lock rec-05.4): adminOfferApprovers' own policy, exactly its pinned lines (support/rec-05.4/grants.ts), judged in rec-05.4.spec.ts AC-8.
      if (isD11Policy(key, cur.pairs)) continue; // INT-UI-07 D11 (child lock int-ui-07.1): talentFlowAiChat's one global Haiku policy, exactly its pinned lines (support/int-ui-07.1/grants.ts), judged in int-ui-07.spec.ts AC-1.
      if (isAskRec02Policy(key, cur.pairs)) continue; // ASK-REC-02 (child lock ask-rec-02-grants): talentFlowAiChat's roles-table reads and tiles invoke, exactly its pinned lines (support/ask-rec-02-grants/grants.ts), judged in ask-rec-02.spec.ts AC-15.
      if (isNh306Policy(key, cur.pairs)) continue; // NH-306 (child lock nh-306.1): talentFlowAiChat's read of the onboarding Agent API key, exactly its one pinned line (support/nh-306/grants.ts), judged in nh-306.spec.ts AC-10.
      if (isNh390Policy(key, cur.pairs)) continue; // child lock of nh-390: createCompany's own policy, exactly its pinned lines (support/nh-390/grants.ts), judged in nh-390.spec.ts AC-A8.
      if (isNh385Policy(key, cur.pairs, cur.role)) continue; // NH-385 (child lock of nh-385): getCandidateEvents' one new config read policy, exact label and role, exactly its two pinned lines (support/nh-385/grants.ts); judged in nh-385.spec.ts AC-11
      if (isRec05Role(key, cur.role)) { expect.soft((cur.pairs ?? []).filter((p) => !isRec05Grant(p, key)), `${key}: only the lines REC-05 allows`).toEqual([]); continue; } // REC-05 (child lock rec-05.1): its own role, judged in rec-05.spec.ts AC-10.
      // MOD-01 rule 8: a new policy may also be the modules read (GetItem on the tenants table only), or getCompanyModules' own.
      const mod01 = (cur.pairs ?? []).length > 0 && MOD01_ROLE(key, cur.role) && (cur.pairs ?? []).every((p) => MOD01_GET(p) || (key === 'infra/get_company_modules' && MOD01_OWN(p)));
      // TEN-04.2: or it is one of the three table Queries of that card, on its role, and nothing else.
      const ten042 = (cur.pairs ?? []).length > 0 && (cur.pairs ?? []).every((p) => TEN042_QUERY(p, key, cur.role));
      expect.soft(/pre_token/.test(key) || /pre_token/.test(cur.role) || mod01 || ten042, `new role policy ${key} belongs to the TalentFlow pre-token trigger`).toBe(true);
      for (const p of cur.pairs ?? []) {
        const [effect, action, res, cond] = [p.split(' ')[0], p.split(' ')[1], p.split(' ')[2], p.split(' ').slice(3).join(' ')];
        expect.soft((effect === 'Allow' && action === 'dynamodb:Query' && cond === 'null' && /tenants/i.test(res!)) || (mod01 && (MOD01_GET(p) || MOD01_OWN(p))) || (ten042 && TEN042_QUERY(p, key, cur.role)) || isNh395Grant(p, key) /* child lock nh-395.1 */, `new role policy ${key}: "${p}" is only a Query on the tenants table`).toBe(true);
      }
    }
    // The move script's needs go to no Lambda role: no TransactWriteItems anywhere.
    for (const [key, cur] of Object.entries(now)) {
      expect.soft((cur.pairs ?? []).filter((p) => p.includes('dynamodb:TransactWriteItems')), `role policy ${key}: no TransactWriteItems (that is the move script's)`).toEqual([]);
    }
    if (TALENTFLOW_TOKENS_REACH_API) {
      const mine = Object.entries(now).filter(([k, v]) => /pre_token/.test(k) || /pre_token/.test(v.role));
      const withTenants = mine.filter(([, v]) => (v.pairs ?? []).some((p) => /dynamodb:Query .*tenants/i.test(p)));
      expect(withTenants.length, 'the TalentFlow pre-token trigger\'s role may Query the tenants table').toBeGreaterThan(0);
      const kms = readFileSync(join(REPO, 'infra', 'kms.tf'), 'utf8');
      expect(tfSquash(kms), 'the PII key lets the TalentFlow pre-token trigger\'s role read the encrypted tenants table (dynamodb_read_role_arns)').toMatch(/dynamodb_read_role_arns=\[[^\]]*talentFlowPreTokenTrigger[^\]]*\]/);
    }
  });

  // ---------------------------------------------------------------- AC-11

  test('AC-11 Today\'s TalentFlow user still sees their candidates @pepla-dev', async ({ page }, testInfo) => {
    test.skip(!ON_DEV, 'pepla-dev only: the no-backend run covers this in AC-8.');
    test.skip(testInfo.project.name !== 'desktop-1280', 'pepla-dev: once, at one width.');
    const env = (k: string) => process.env[k] ?? '';
    const counts = join(REPO, 'scripts', 'tenancy', 'dev-move-count.json');
    test.skip(!existsSync(counts), 'The merger records the number of candidates the TalentFlow test login saw before the dev move in scripts/tenancy/dev-move-count.json ({ "candidates": <n> }); not recorded yet.');
    const before = (JSON.parse(readFileSync(counts, 'utf8')) as { candidates: number }).candidates;
    // Child lock ten-03.20: the spec's "TalentFlow test login (HR of A)" is the HR login of company A. The tf login holds admin and
    // manager, not HR, so it is no Recruiter and the list shows it only the candidates it manages (none). Only E2E_HR, no fallback.
    const login = { email: env('E2E_HR_EMAIL'), password: env('E2E_HR_PASSWORD') };
    expect(login.email && login.password, 'the HR test login of company A is set (E2E_HR_EMAIL and E2E_HR_PASSWORD)').toBeTruthy();
    const { clientId, region } = devEnv();
    // The TalentFlow API, not the employees API: CI writes its address into the old app's environment file (scripts/ci/dev-frontend-env.sh).
    const oldEnv = join(REPO, 'hr-portal', 'src', 'environments', 'environment.ts');
    const tfApi = (/talentFlow\s*:\s*\{[^}]*?apiUrl\s*:\s*['"`]([^'"`]+)['"`]/s.exec(existsSync(oldEnv) ? readFileSync(oldEnv, 'utf8') : '')?.[1] ?? '').replace(/\/+$/, '');
    expect(tfApi, 'the TalentFlow API address is written for pepla-dev (hr-portal environment.ts, talentFlow.apiUrl)').toMatch(/^https:\/\/[^/]+\.execute-api\./);
    const api = tfApi;
    const r = await page.request.post(`https://cognito-idp.${region}.amazonaws.com/`, {
      headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'AWSCognitoIdentityProviderService.InitiateAuth' },
      data: JSON.stringify({ AuthFlow: 'USER_PASSWORD_AUTH', ClientId: clientId, AuthParameters: { USERNAME: login.email, PASSWORD: login.password } }),
    });
    expect(r.status(), 'signs in at Cognito').toBe(200);
    const token = ((await r.json()) as any).AuthenticationResult.IdToken as string;
    // A Recruiter (HR with the Recruitment tick) sees every candidate of the company; anyone else only their own. Checked first, so a
    // seed change shows as this line and not as a short count. Two names must be there; the rest of the list is not pinned.
    const groups = ([] as string[]).concat((JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')) as any)['cognito:groups'] ?? []);
    expect(groups, 'the login is HR of company A (group hr_staff)').toContain('hr_staff');
    expect(groups, 'the login holds the Recruitment tick (group perm-recruitment)').toContain('perm-recruitment');
    const get = async (path: string) => page.request.get(`${api}${path}`, { headers: { Authorization: `Bearer ${token}` } });
    // Child lock ten-03.19: the list answers at most 100 a page and leaves out Not hired unless asked, while the recorded number
    // counts every candidate row of the company. So both lists are followed to their last page (nextToken) and added up.
    const everyId = async (extra: string) => {
      const ids: string[] = [];
      for (const stage of ['', 'stage=NOT_HIRED&']) {
        const one: string[] = [];
        let next: string | undefined;
        for (let n = 0; ; n++) {
          expect(n, `GET /v1/candidates?${stage}${extra}: fewer than 100 pages`).toBeLessThan(100);
          const res = await get(`/candidates?${stage}${extra}limit=100${next ? `&nextToken=${encodeURIComponent(next)}` : ''}`);
          expect(res.status(), `GET /v1/candidates?${stage}${extra}page ${n + 1}: 200`).toBe(200);
          const body = (await res.json()) as { candidates?: { id?: string }[]; nextToken?: string };
          one.push(...(body.candidates ?? []).map((c) => String(c.id)));
          if (!body.nextToken) break;
          next = body.nextToken;
        }
        // A candidate a parallel test moves to Not hired mid-walk shows in both lists: count each id once, but never twice within one list.
        expect(new Set(one).size, `GET /v1/candidates?${stage}${extra}: no candidate twice across its pages`).toBe(one.length);
        ids.push(...one);
      }
      return [...new Set(ids)];
    };
    const seen = await everyId('');
    testInfo.annotations.push({ type: 'candidates seen', description: `${seen.length} (recorded before the move: ${before})` });
    expect(before, 'there were candidates to see').toBeGreaterThan(0);
    // Other dev tests add candidates to the same company while this runs, so the list may only grow: none recorded is lost.
    expect(seen.length, 'every candidate counted before the move is still listed (all pages, Not hired included)').toBeGreaterThanOrEqual(before);
    const named = await everyId('tenantId=ten_00000000000000000000000000&');
    expect(named.length, 'a made-up tenantId in the query changes nothing: the same full list').toBeGreaterThanOrEqual(before);
  });
});

// ---------------------------------------------------------------- text helpers

function files(dir: string, pattern: RegExp): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const e of readdirSync(dir)) {
    if (e === 'node_modules' || e.startsWith('.')) continue;
    const p = join(dir, e);
    if (statSync(p).isDirectory()) out.push(...files(p, pattern));
    else if (pattern.test(e) && !/\.(spec|test)\./.test(e)) out.push(p);
  }
  return out;
}
const sortedKeys = (o: any): any => (Array.isArray(o) ? o.map(sortedKeys) : o && typeof o === 'object' ? Object.fromEntries(Object.keys(o).sort().map((k) => [k, sortedKeys(o[k])])) : o);
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
}
function stripTfComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*(#|\/\/).*$/gm, '').replace(/\s+#.*$/gm, '');
}
/** Every TalentFlow, IT and bundle handler file (not tests, not node_modules), and every config-reader copy. */
function handlerFiles(): string[] {
  const names = new Set<string>([...ROUTES.map((r) => r.handler), 'createItTask', 'completeEvaluation', 'orchestrateTalentFlowWorkflow', 'evaluateIntelligenceRules', 'talentFlowAiChat',
    'submitVoteByToken', 'trackUserActions', 'talentFlowApproveAction', 'monitorTalentFlowSLAs', 'adminGetDashboard', 'getPanelMembers', 'talentFlowAuthorizer', 'sendTalentFlowNotification']);
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir)) {
      if (e === 'node_modules' || e.startsWith('.')) continue;
      const p = join(dir, e);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(js|mjs|cjs)$/.test(e) && !/\.test\./.test(e)) out.push(p);
    }
  };
  for (const n of names) if (existsSync(join(LAMBDA, n))) walk(join(LAMBDA, n));
  const shared = join(LAMBDA, 'shared', 'config-reader.js');
  if (existsSync(shared)) out.push(shared);
  return [...new Set(out)];
}
void [A, SUB, TENANTS, plain, runEvent, sentText, settings, authorizerOf, logLines, runScript, readFileSync];
type _Ask = Ask;
