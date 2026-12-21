import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import {
  A, ID, KINDS, LABEL, ANSWERER, PAUSED, PAUSED_ANSWER, WHO, agentStatus, answerAs, askAs, awsOf, bodyOf, listAs, logsOf, routeOf, rowOf, say,
  statusOf, world, type Kind, type Run, type Tables, type Verb, type Who,
} from './support/nh-409/world';

/**
 * NH-409 (MT-09 follow-up), lock nh-409: a paused company's HR can no longer approve or decline a Batsi proposal.
 * Spec: onboarding-cards/specs/NH-409.md (spec check round 1 PASS, S-1 to S-3 taken). Notes: cards/nh-409.md.
 *
 * AC-1 to AC-8 run the real lambda/approveAgentAction handler, once per call in a fresh Node process, against REC-10's fake AWS
 * (support/rec-10/harness.ts, imported, not changed; this card's rows and calls are in support/nh-409/world.ts). A caller is
 * "paused" when the token claims carry company_paused: "true", as the sign-in puts it there since NH-395. "No AWS call" means the
 * fake recorded no DynamoDB, EventBridge, Lambda or other call (log lines are not AWS calls). AC-9 runs the Lambda's own unit test;
 * AC-10 reads git. They run once, at 1280, before merge. AC-11 is the one dev test (real sign-in token on the real Agent API).
 * All people, companies and ids are made up.
 */
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs the handler or reads files.');
const T = (n = 3) => test.setTimeout(n * 60_000);
const REPO = join(__dirname, '..', '..', '..');
const VERBS: Verb[] = ['approve', 'reject'];
const DECIDED_FIELDS = ['approved_by', 'approved_by_name', 'approved_at', 'run_status', 'rejected_by', 'rejected_by_name', 'rejected_at', 'error_code', 'result_ref'];

/** The paused refusal and nothing else: 403 "Company paused", no AWS call, the stored proposals exactly as before. */
function refusedPaused(r: Run, before: Tables, how: string): void {
  expect.soft(r.error, `${how}: the handler does not throw`).toBeUndefined();
  expect.soft([statusOf(r), bodyOf(r)], `${how}: 403 "Company paused" (got ${say(r)})`).toEqual([403, PAUSED_ANSWER]);
  expect.soft(awsOf(r), `${how}: no AWS call at all (no read, no write, no event, no run)`).toEqual([]);
  expect.soft(r.tables['naleko-pending-actions'], `${how}: every stored proposal is unchanged`).toEqual(before['naleko-pending-actions']);
}

test.describe('NH-409 a paused company cannot answer a proposal', () => {
  // ===================================================================================================== AC-1

  test('AC-1 Approve refuses while paused: an Accept document proposal (HR) and each Recruitment type (a Recruiter who did not propose it) answer 403 "Company paused", no AWS call, the row still waiting', () => {
    once(); T(4);
    const t = world();
    for (const k of KINDS) {
      const r = answerAs('approve', ANSWERER[k], ID[k], t, PAUSED);
      refusedPaused(r, t, `approve ${LABEL[k]} as ${ANSWERER[k]}, paused`);
      const row = rowOf(r.tables, ID[k]);
      expect.soft(row?.['status'], `approve ${LABEL[k]}: still PENDING_APPROVAL`).toBe('PENDING_APPROVAL');
      for (const f of DECIDED_FIELDS) expect.soft(row?.[f], `approve ${LABEL[k]}: no ${f} on the row`).toBeUndefined();
    }
  });

  // ===================================================================================================== AC-2

  test('AC-2 Decline refuses while paused: the same callers decline the same proposals: 403 "Company paused", no AWS call, no rejected_* on the row, no proposal.rejected event', () => {
    once(); T(4);
    const t = world();
    for (const k of KINDS) {
      const r = answerAs('reject', ANSWERER[k], ID[k], t, PAUSED);
      refusedPaused(r, t, `decline ${LABEL[k]} as ${ANSWERER[k]}, paused`);
      const row = rowOf(r.tables, ID[k]);
      expect.soft(row?.['status'], `decline ${LABEL[k]}: still PENDING_APPROVAL`).toBe('PENDING_APPROVAL');
      for (const f of ['rejected_by', 'rejected_by_name', 'rejected_at']) expect.soft(row?.[f], `decline ${LABEL[k]}: no ${f}`).toBeUndefined();
      expect.soft(r.calls.filter((c) => c.service === 'events'), `decline ${LABEL[k]}: no event published`).toEqual([]);
    }
  });

  // ===================================================================================================== AC-3

  test('AC-3 Nothing used up: after a paused approve and a paused decline, the same person with no mark approves the same proposal: 200, and the row is claimed by that person', () => {
    once(); T(5);
    for (const k of KINDS) {
      const who = ANSWERER[k];
      const t0 = world();
      const pausedApprove = answerAs('approve', who, ID[k], t0, PAUSED);
      const pausedDecline = answerAs('reject', who, ID[k], pausedApprove.tables, PAUSED);
      const lifted = answerAs('approve', who, ID[k], pausedDecline.tables);
      expect.soft(lifted.error, `${LABEL[k]}: the handler does not throw`).toBeUndefined();
      expect.soft([statusOf(lifted), bodyOf(lifted)?.status], `${LABEL[k]}: after the lift, approve answers 200 APPROVED (got ${say(lifted)})`).toEqual([200, 'APPROVED']);
      const row = rowOf(lifted.tables, ID[k]);
      expect.soft([row?.['status'], row?.['approved_by']], `${LABEL[k]}: the row is APPROVED by ${who}`).toEqual(['APPROVED', WHO[who].email]);
      expect.soft(row?.['rejected_by'], `${LABEL[k]}: never declined`).toBeUndefined();
    }
  });

  // ===================================================================================================== AC-4

  test('AC-4 Another company\'s id tells nothing: a paused company B Recruiter approves and declines company A\'s proposals and a made-up id: each 403 "Company paused" with no AWS call', () => {
    once(); T(4);
    const t = world();
    for (const id of [ID.doc, ID.move, ID.add, ID.madeUp]) {
      for (const verb of VERBS) {
        const r = answerAs(verb, 'recB', id, t, PAUSED);
        refusedPaused(r, t, `${verb} ${id} as company B's Recruiter, paused`);
      }
    }
  });

  // ===================================================================================================== AC-5

  test('AC-5 Only the exact mark refuses: with company_paused "false", true (a boolean), "TRUE" or "True", approve and decline answer exactly as with no mark (same status, same answer, same AWS calls, same rows)', () => {
    once(); T(6);
    const t = world();
    const norm = (r: Run) => ({ status: statusOf(r), body: bodyOf(r), aws: awsOf(r), threw: r.error?.name });
    const rowsOf = (r: Run) => JSON.stringify((r.tables['naleko-pending-actions'] ?? []).map((x: any) => ({ ...x, approved_at: undefined, rejected_at: undefined, updatedAt: undefined, expiresAt: undefined })));
    for (const k of ['doc', 'move'] as Kind[]) {
      for (const verb of VERBS) {
        const plainRun = answerAs(verb, ANSWERER[k], ID[k], t);
        expect.soft(statusOf(plainRun), `${verb} ${LABEL[k]} with no mark: 200 (${say(plainRun)})`).toBe(200);
        for (const mark of ['false', true, 'TRUE', 'True'] as unknown[]) {
          const r = answerAs(verb, ANSWERER[k], ID[k], t, { company_paused: mark });
          const how = `${verb} ${LABEL[k]} with company_paused ${JSON.stringify(mark)}`;
          expect.soft(norm(r), `${how}: answers as with no mark`).toEqual(norm(plainRun));
          expect.soft(rowsOf(r), `${how}: the rows end as with no mark`).toBe(rowsOf(plainRun));
        }
      }
    }
  });

  // ===================================================================================================== AC-6

  test('AC-6 Look routes answer a paused company as an active one: HR\'s list (an HR person and a Recruiter) and the agent\'s status read: same status, same items, same AWS calls', () => {
    once(); T(4);
    const t = world();
    for (const who of ['hrA', 'r2'] as Who[]) {
      const active = listAs(who, t);
      const paused = listAs(who, t, PAUSED);
      expect.soft(statusOf(active), `${who}'s list, active: 200 (${say(active)})`).toBe(200);
      expect.soft(bodyOf(active)?.count, `${who}'s list, active: shows proposals`).toBeGreaterThan(0);
      expect.soft([statusOf(paused), bodyOf(paused)], `${who}'s list, paused: the same answer as active`).toEqual([statusOf(active), bodyOf(active)]);
      expect.soft(awsOf(paused), `${who}'s list, paused: the same AWS calls as active`).toEqual(awsOf(active));
    }
    const agent = agentStatus(ID.doc, t);
    expect.soft([statusOf(agent), bodyOf(agent)?.status], `the agent's status read: 200 PENDING_APPROVAL (${say(agent)})`).toEqual([200, 'PENDING_APPROVAL']);
    const agentMarked = agentStatus(ID.doc, t, PAUSED);
    expect.soft([statusOf(agentMarked), bodyOf(agentMarked), awsOf(agentMarked)], 'the agent\'s status read with company_paused in its context: unchanged').toEqual([statusOf(agent), bodyOf(agent), awsOf(agent)]);
  });

  // ===================================================================================================== AC-7

  test('AC-7 Order of refusals kept: a paused caller who is not HR gets "Only HR can answer a proposal"; a paused caller with no company gets the company refusal; a malformed path 400; each with no AWS call', () => {
    once(); T(4);
    const t = world();
    for (const who of ['hmA', 'empA', 'adminA'] as Who[]) {
      for (const verb of VERBS) {
        const r = answerAs(verb, who, ID.doc, t, PAUSED);
        const how = `${verb} as ${who} (not hr_staff), paused`;
        expect.soft([statusOf(r), bodyOf(r)], `${how}: 403 "Only HR can answer a proposal" (got ${say(r)})`).toEqual([403, { error: 'Only HR can answer a proposal' }]);
        expect.soft(awsOf(r), `${how}: no AWS call`).toEqual([]);
      }
    }
    for (const verb of VERBS) {
      const noCompany = answerAs(verb, 'hrA', ID.doc, t, { tenant_id: undefined });
      const r = answerAs(verb, 'hrA', ID.doc, t, { ...PAUSED, tenant_id: undefined });
      const how = `${verb} as hrA with no company claim, paused`;
      expect.soft(statusOf(noCompany), `${verb} with no company claim and no mark: refused (${say(noCompany)})`).toBe(403);
      expect.soft([statusOf(r), bodyOf(r)], `${how}: the company refusal, as with no mark (got ${say(r)})`).toEqual([statusOf(noCompany), bodyOf(noCompany)]);
      expect.soft(bodyOf(r), `${how}: not the paused answer`).not.toEqual(PAUSED_ANSWER);
      expect.soft(awsOf(r), `${how}: no AWS call`).toEqual([]);
    }
    for (const path of ['/agent/v1/act/x/approve', '/agent/v1/actions/a/b/approve']) {
      const r = askAs('hrA', 'POST', path, '/agent/v1/actions/{actionId}/approve', t, PAUSED);
      expect.soft([statusOf(r), bodyOf(r)], `POST ${path}, paused: 400 "Invalid path" (got ${say(r)})`).toEqual([400, { error: 'Invalid path' }]);
      expect.soft(awsOf(r), `POST ${path}, paused: no AWS call`).toEqual([]);
    }
  });

  // ===================================================================================================== AC-8

  test('AC-8 One log line: each paused approve and decline writes exactly one line holding the company id and the route key, and no line holds the caller\'s email, given name or family name', () => {
    once(); T(4);
    const t = world();
    for (const k of ['doc', 'move'] as Kind[]) {
      for (const verb of VERBS) {
        const who = WHO[ANSWERER[k]];
        const r = answerAs(verb, ANSWERER[k], ID[k], t, PAUSED);
        const lines = logsOf(r);
        const how = `${verb} ${LABEL[k]} as ${ANSWERER[k]}, paused`;
        expect.soft(lines.filter((l) => l.includes(A) && l.includes(routeOf(verb))).length, `${how}: one line holds company ${A} and "${routeOf(verb)}" (lines: ${JSON.stringify(lines).slice(0, 400)})`).toBe(1);
        for (const secret of [who.email, who.first, who.last]) {
          expect.soft(lines.filter((l) => l.includes(secret)), `${how}: no line holds "${secret}"`).toEqual([]);
        }
      }
    }
  });

  // ===================================================================================================== AC-9

  test('AC-9 Older tests hold: the Lambda\'s own unit test (node --test lambda/approveAgentAction/index.test.mjs) passes', () => {
    once(); T(2);
    let out = '';
    let code = 0;
    try {
      out = execFileSync(process.execPath, ['--test', 'index.test.mjs'], { cwd: join(REPO, 'lambda', 'approveAgentAction'), encoding: 'utf8', stdio: 'pipe', timeout: 90_000 });
    } catch (e) {
      const err = e as { status?: number; stdout?: string; stderr?: string };
      code = err.status ?? 1;
      out = `${err.stdout ?? ''}${err.stderr ?? ''}`;
    }
    expect(code, `the unit test passes:\n${out.slice(-1500)}`).toBe(0);
    expect(out, 'it ran at least one test and none failed').toMatch(/# fail 0/);
  });

  // ===================================================================================================== AC-10

  const git = (...a: string[]): string => execFileSync('git', a, { cwd: REPO, encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 });
  function baseCommit(): string {
    const g = (...a: string[]) => git(...a).trim();
    for (const ref of ['origin/develop', 'develop']) { try { return g('merge-base', 'HEAD', ref); } catch { /* next */ } }
    if (process.env['GITHUB_ACTIONS'] === 'true') {
      try { g('rev-parse', '--verify', '-q', 'HEAD^1'); } catch { g('fetch', '--no-tags', '--quiet', '--depth=2', 'origin', process.env['GITHUB_SHA'] ?? g('rev-parse', 'HEAD')); }
      try { return g('rev-parse', 'HEAD^1'); } catch { /* none */ }
    }
    throw new Error('develop is not known (git merge-base HEAD origin/develop): no base');
  }
  const atBase = (base: string, path: string): string | null => { try { return git('show', `${base}:${path}`); } catch { return null; } };

  test('AC-10 Only this file: against the base, the only changed paths outside pepla-web/e2e/acceptance/ are lambda/approveAgentAction/index.mjs and (optionally) its index.test.mjs', () => {
    once();
    const base = baseCommit();
    const handlerAtBase = atBase(base, 'lambda/approveAgentAction/index.mjs') ?? '';
    if (atBase(base, 'pepla-web/e2e/acceptance/nh-409.spec.ts') !== null && /shared\/paused\.mjs/.test(handlerAtBase)) {
      test.skip(true, 'NH-409 is already in develop: this criterion judged its own merge (a later card changes files for its own reasons).');
    }
    const changed = git('diff', '--name-only', base).split('\n').filter(Boolean);
    const untracked = git('ls-files', '--others', '--exclude-standard').split('\n').filter(Boolean);
    const allowed = new Set(['lambda/approveAgentAction/index.mjs', 'lambda/approveAgentAction/index.test.mjs']);
    const outside = [...changed, ...untracked].filter((p) => !p.startsWith('pepla-web/e2e/acceptance/') && !allowed.has(p));
    expect(outside, 'no other file changed or added (infra/, talent-flow-infra/, lambda/shared/, pepla-web/src/, scripts/ ...)').toEqual([]);
  });
});

// ===================================================================================================== AC-11: on pepla-dev

test('AC-11 @pepla-dev The seeded paused company\'s HR login, with its real ID token on the Agent API: approve and decline of a made-up id answer 403 "Company paused", the list 200; company A\'s HR declining the same id gets 404', async ({ page }, testInfo) => {
  test.skip(!ON_DEV, 'Runs on pepla-dev only: it needs the deployed sign-in trigger and the real Agent API door.');
  test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once per dev run, at desktop.');
  test.setTimeout(3 * 60_000);
  // Nothing is made or changed on dev; the paused calls read nothing. The control's decline reads one row that is not there.
  const env = (k: string) => process.env[k] ?? '';
  const { devEnv } = await import('./support/ten-02/dev');
  const { region, clientId } = devEnv();
  const agent = env('E2E_AGENT_API_URL').replace(/\/+$/, '');
  expect(agent, 'the agent API address is set (E2E_AGENT_API_URL)').toMatch(/^https:\/\//);
  const signIn = async (p: string): Promise<string> => {
    expect(env(`${p}_EMAIL`) && env(`${p}_PASSWORD`), `the ${p} test login is set`).toBeTruthy();
    const r = await page.request.post(`https://cognito-idp.${region}.amazonaws.com/`, {
      headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'AWSCognitoIdentityProviderService.InitiateAuth' },
      data: JSON.stringify({ AuthFlow: 'USER_PASSWORD_AUTH', ClientId: clientId, AuthParameters: { USERNAME: env(`${p}_EMAIL`), PASSWORD: env(`${p}_PASSWORD`) } }),
    });
    expect(r.status(), `${p} signs in at Cognito`).toBe(200);
    return ((await r.json()) as any).AuthenticationResult.IdToken as string;
  };
  const send = async (token: string, method: 'GET' | 'POST', path: string) => {
    const r = await page.request.fetch(`${agent}${path}`, { method, headers: { authorization: `Bearer ${token}`, ...(method === 'POST' ? { 'content-type': 'application/json' } : {}) }, ...(method === 'POST' ? { data: {} } : {}), failOnStatusCode: false });
    const text = await r.text().catch(() => '');
    let body: unknown = text;
    try { body = JSON.parse(text); } catch { /* text */ }
    return { status: r.status(), body, text };
  };
  const madeUp = ID.madeUp;
  const paused = await signIn('E2E_HR_PAUSED');
  const claims = JSON.parse(Buffer.from(paused.split('.')[1]!, 'base64url').toString('utf8')) as Record<string, unknown>;
  expect(claims['company_paused'], 'the paused login\'s ID token carries company_paused "true" (the real trigger)').toBe('true');
  for (const verb of ['reject', 'approve']) {
    const r = await send(paused, 'POST', `/agent/v1/actions/${madeUp}/${verb}`);
    expect.soft([r.status, r.body], `paused HR ${verb}s a made-up id: 403 "Company paused" (got ${r.status} ${r.text.slice(0, 200)})`).toEqual([403, PAUSED_ANSWER]);
  }
  const list = await send(paused, 'GET', '/agent/v1/actions');
  expect.soft(list.status, `paused HR's list: 200 (${list.text.slice(0, 200)})`).toBe(200);
  const hrA = await signIn('E2E_HR');
  const control = await send(hrA, 'POST', `/agent/v1/actions/${madeUp}/reject`);
  expect.soft(control.status, `company A's HR declines the same made-up id: 404, so the paused answer is the mark, not the id (got ${control.status} ${control.text.slice(0, 200)})`).toBe(404);
});

