import type { Route } from '@playwright/test';
import { CognitoFake } from '../acceptance/support/cognito-fake';
import {
  HELP_MOVE,
  HELP_MOVE_FORM,
  HELP_NEW_EMPLOYEES,
  HELP_NEW_EMPLOYEE_STEPS,
  HELP_NOT_HIRED,
  HELP_NOT_HIRED_FORM,
  HELP_RECRUITER,
  HELP_RECRUITER_EMPTY,
  HELP_ROLE_OPTIONS,
  HELP_SHOP_CANDIDATES,
  HELP_SHOP_ROLE,
} from '../fixtures/help-company';
import { expect, test } from '../support/help';
import { environment } from '../../src/environments/environment';

/**
 * NH-299 · Help pictures and video: Move a candidate. Pieter van Wyk (Recruiter, Recruitment on) opens Roles, opens the Shop assistant
 * role's board, moves Ayanda from Applied to Screening with a reason, and records Lindiwe as Not hired. No backend: the browser answers
 * every read and the two writes from the fixtures in help-company.ts; any other outside request, any other write, a second copy of a write
 * or a write with another body fails the journey. Six pictures and one captioned video per width.
 */
const FONT_HOSTS = new Set(['fonts.googleapis.com', 'fonts.gstatic.com']);
const TALENT = new URL(environment.talentFlowApiUrl).host;
const EMPLOYEES = new URL(environment.employeesApiUrl).host;
const AGENT = new URL(environment.agentApiUrl).host;
const first = (name: string) => name.split(' ')[0]!;

test('Move a candidate', async ({ page, context, help, baseURL }) => {
  help.video('move-a-candidate/move-a-candidate');
  const phone = test.info().project.name === 'phone';
  const role = HELP_SHOP_ROLE;
  const appHost = new URL(baseURL!).host;
  const refused: string[] = [];
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.host === appHost || FONT_HOSTS.has(url.host)) return route.fallback();
    refused.push(`${route.request().method()} ${url.href}`);
    return route.abort('blockedbyclient');
  });
  const fake = new CognitoFake([{ email: HELP_RECRUITER.email, givenName: HELP_RECRUITER.givenName, familyName: HELP_RECRUITER.familyName, groups: [...HELP_RECRUITER.groups] }]);
  await fake.install(context);

  // NH-260: the HR frame reads the waiting documents count once per sign-in. The help company has none waiting.
  await context.route(
    (url) => url.host !== appHost && url.pathname === '/v1/verifications' && url.searchParams.get('waiting') === 'true',
    (route) => {
      const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, OPTIONS' };
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
      return route.fulfill({ status: 200, headers: { ...h, 'content-type': 'application/json' }, body: JSON.stringify({ items: [], count: 0, counts: { READING: 0, MATCHES: 0, NEEDS_A_LOOK: 0, DOESNT_MATCH: 0 } }) });
    },
  );

  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type, idempotency-key', 'access-control-allow-methods': 'GET, PUT, POST, OPTIONS' };
  const json = (route: Route, status: number, body: unknown) => route.fulfill({ status, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const movePath = `/v1/candidates/${HELP_MOVE.candidateId}/stage`;
  const notHiredPath = `/v1/candidates/${HELP_NOT_HIRED.candidateId}/not-hired`;
  const done = { move: 0, notHired: 0 };
  await context.route(
    (url) => [TALENT, EMPLOYEES, AGENT].includes(url.host),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const m = req.method();
      if (m === 'OPTIONS') {
        // Only the two writes of the story may ask first; any other write is refused here.
        const asks = req.headers()['access-control-request-method'] ?? 'GET';
        const fine = asks === 'GET' || (url.host === TALENT && ((asks === 'PUT' && url.pathname === movePath) || (asks === 'POST' && url.pathname === notHiredPath)));
        if (!fine) { refused.push(`${asks} ${url.href} (asked before a write)`); return route.fulfill({ status: 403 }); }
        return route.fulfill({ status: 204, headers: cors });
      }
      if (!/^Bearer \S+$/.test(req.headers()['authorization'] ?? '')) { refused.push(`${m} ${url.href} without a sign-in`); return json(route, 401, { message: 'Unauthorized' }); }
      const at = `${m} ${url.pathname}`;
      const q = url.searchParams;
      if (m === 'GET') {
        if (url.host === EMPLOYEES && at === 'GET /v1/company/modules') return json(route, 200, { modules: HELP_RECRUITER.modules });
        if (url.host === EMPLOYEES && url.pathname === '/v1/company') return json(route, 200, { name: 'Sunbird Bakery', paused: false }); // NH-388 practice
        if (url.host === EMPLOYEES && at === 'GET /v1/employees') return json(route, 200, { items: HELP_NEW_EMPLOYEES.map((p) => ({ ...p, step: HELP_NEW_EMPLOYEE_STEPS[p.employee_id], middle_name: '', phone: '', job_title: '', id_number_last4: '', hr_staff_email: HELP_RECRUITER.email })), count: HELP_NEW_EMPLOYEES.length });
        if (url.host === AGENT && at === 'GET /agent/v1/actions') return json(route, 200, HELP_RECRUITER_EMPTY.proposals);
        if (url.host === TALENT) {
          if (at === 'GET /v1/intelligence/tiles') return json(route, 200, HELP_RECRUITER_EMPTY.tiles);
          if (at === 'GET /v1/drafts') return json(route, 200, HELP_RECRUITER_EMPTY.drafts);
          if (at === 'GET /v1/roles/options') return json(route, 200, HELP_ROLE_OPTIONS);
          if (at === 'GET /v1/roles' && q.get('status') === 'OPEN' && [...q.keys()].length === 1) return json(route, 200, { roles: [role] });
          if (at === `GET /v1/roles/${role.role_id}`) return json(route, 200, role);
          // The home page reads the company's whole list: the Shop assistant role is its only open role, so it holds the same four.
          if (at === 'GET /v1/candidates' && q.get('limit') === '100' && [...q.keys()].length === 1) return json(route, 200, HELP_SHOP_CANDIDATES.before);
          if (at === 'GET /v1/candidates' && q.get('role_id') === role.role_id && q.get('limit') === '100' && [...q.keys()].length === 2) {
            return json(route, 200, done.notHired ? HELP_SHOP_CANDIDATES.after : HELP_SHOP_CANDIDATES.before);
          }
        }
      }
      if (url.host === TALENT && at === `PUT ${movePath}` && !done.move && !done.notHired) {
        const key = req.headers()['idempotency-key'] ?? '';
        if (key.trim() && same(req.postDataJSON(), HELP_MOVE.body)) { done.move++; return json(route, 200, HELP_MOVE.answer); }
      }
      if (url.host === TALENT && at === `POST ${notHiredPath}` && done.move && !done.notHired) {
        if (same(req.postDataJSON(), HELP_NOT_HIRED.body)) { done.notHired++; return json(route, 200, HELP_NOT_HIRED.answer); }
      }
      refused.push(`${m} ${url.href} ${req.postData() ?? ''}`.trim());
      return json(route, 404, { message: 'Not found' });
    },
  );
  // Recruitment is on for Sunbird Bakery in this journey: answered after help.ts's own modules answer, so this one answers first.
  await page.route((u) => u.host === EMPLOYEES && u.pathname === '/v1/company/modules', (r) => {
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    return json(r, 200, { modules: HELP_RECRUITER.modules });
  });

  // NH-373 step D: HR Today reads the waiting change requests once. The help company has none waiting, so Today shows no request card
  // and the pictures stay as they are.
  await context.route(
    (url) => url.host !== appHost && url.pathname === '/v1/people/requests',
    (route) => {
      const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, OPTIONS' };
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
      return route.fulfill({ status: 200, headers: { ...h, 'content-type': 'application/json' }, body: JSON.stringify({ requests: [], next: null }) });
    },
  );

  await page.goto('/sign-in');
  await page.getByLabel('Email', { exact: true }).fill(HELP_RECRUITER.email);
  await page.getByLabel('Password', { exact: true }).fill(HELP_RECRUITER.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: `Welcome back, ${HELP_RECRUITER.givenName}`, exact: true })).toBeVisible();
  // Let the home page settle so the trimmed video's first frame is the home page, not the sign-in page.
  await page.waitForLoadState('networkidle');
  if (help.on) await page.waitForTimeout(1500);

  // 01 Roles.
  if (phone) await help.tap('Open menu');
  await help.open('Roles', page.getByRole('navigation', { name: 'Main' }));
  await expect(page.getByRole('heading', { name: 'Roles', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: role.job_title, exact: true })).toBeVisible();
  await page.mouse.move(1, 1);
  await help.shot('move-a-candidate/01-roles');

  // 02 The role's board.
  const before = HELP_SHOP_CANDIDATES.before;
  await help.open(role.job_title, page.getByRole('main'));
  await expect(page.getByRole('heading', { name: role.job_title, exact: true, level: 1 })).toBeVisible();
  await expect(page.getByText(`${before.counts.all} candidates · Hiring manager ${role.hiring_manager_name}`, { exact: true })).toBeVisible();
  const moved = first(HELP_MOVE_FORM.candidate);
  await expect(page.getByRole('button', { name: `Move ${moved}`, exact: true })).toBeVisible();
  await page.mouse.move(1, 1);
  await help.shot('move-a-candidate/02-board');

  // 03 The Move dialog, filled in.
  await help.tap(`Move ${moved}`);
  const moveDialog = page.getByRole('dialog', { name: `Move ${moved}` });
  await expect(moveDialog).toBeVisible();
  await help.choose('Move to', HELP_MOVE_FORM.to, moveDialog);
  await help.fill('Why? (required)', HELP_MOVE_FORM.reason, moveDialog);
  await expect(moveDialog.getByRole('button', { name: 'Move', exact: true })).toBeEnabled();
  await page.mouse.move(1, 1);
  await help.shot('move-a-candidate/03-move-filled');

  // 04 Moved: the card is in Screening (on the phone, pick that stage to see it).
  await help.tap('Move', moveDialog);
  await expect(moveDialog).toBeHidden();
  await expect.poll(() => done.move).toBe(1);
  if (phone) {
    const inStage = before.candidates.filter((c) => c.stage === HELP_MOVE.body.to).length + 1;
    await help.choose('Stage', `${HELP_MOVE_FORM.to} (${inStage})`);
  }
  const screening = page.getByRole('listitem', { name: HELP_MOVE_FORM.to, exact: true });
  await expect(screening.getByRole('link', { name: HELP_MOVE_FORM.candidate, exact: true })).toBeVisible();
  await page.mouse.move(1, 1);
  await help.shot('move-a-candidate/04-moved');

  // 05 The Not hired dialog, with a reason chosen.
  const out = first(HELP_NOT_HIRED_FORM.candidate);
  await help.tap(`More actions for ${out}`);
  await help.menuItem('Not hired');
  const nhDialog = page.getByRole('dialog', { name: `${out} not hired` });
  await expect(nhDialog).toBeVisible();
  await help.radio(HELP_NOT_HIRED_FORM.reason, nhDialog);
  await expect(nhDialog.getByRole('button', { name: 'Record not hired', exact: true })).toBeEnabled();
  await page.mouse.move(1, 1);
  await help.shot('move-a-candidate/05-not-hired-filled');

  // 06 Recorded: the board read again, Lindiwe gone, "Not hired 1".
  await help.tap('Record not hired', nhDialog);
  await expect(nhDialog).toBeHidden();
  const after = HELP_SHOP_CANDIDATES.after;
  await expect(page.getByRole('button', { name: `Not hired ${after.counts.not_hired}`, exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: HELP_NOT_HIRED_FORM.candidate, exact: true })).toHaveCount(0);
  await page.mouse.move(1, 1);
  await help.shot('move-a-candidate/06-not-hired-recorded');
  if (help.on) await page.waitForTimeout(2000);

  expect(done, 'the move and the Not hired were each sent once').toEqual({ move: 1, notHired: 1 });
  expect(refused, 'the page asked something other than the app, the Cognito fake, the card reads and writes or the font files').toEqual([]);
});
