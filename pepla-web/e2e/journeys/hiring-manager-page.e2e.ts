import type { Route } from '@playwright/test';
import { CognitoFake } from '../acceptance/support/cognito-fake';
import {
  HELP_MANAGER,
  HELP_MANAGER_CANDIDATES,
  HELP_MANAGER_DECISIONS,
  HELP_MANAGER_TILES,
  HELP_MANAGER_TASKS,
  HELP_MANAGER_TODAY,
} from '../fixtures/help-company';
import { expect, test } from '../support/help';
import { environment } from '../../src/environments/environment';

/**
 * NH-301 step C · Help pictures: The hiring manager's page. Ayesha Patel (the manager group only, Recruitment on) signs in right after the
 * Behavioral interview she sat on and reads My tasks, My candidates and Decisions. No backend: the browser answers every read from the
 * fixtures in help-company.ts; any other outside request, and any write, fails the journey. Three pictures per width, no video.
 */
const FONT_HOSTS = new Set(['fonts.googleapis.com', 'fonts.gstatic.com']);
const TALENT = new URL(environment.talentFlowApiUrl).host;
const EMPLOYEES = new URL(environment.employeesApiUrl).host;
const AGENT = new URL(environment.agentApiUrl).host;

test('The hiring manager\'s page', async ({ page, context, help, baseURL }) => {
  help.noVideo();
  // Help mode set the page clock to HELP_TODAY; these pictures are taken right after the interview.
  await page.clock.setFixedTime(HELP_MANAGER_TODAY);
  const appHost = new URL(baseURL!).host;
  const refused: string[] = [];
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.host === appHost || FONT_HOSTS.has(url.host)) return route.fallback();
    refused.push(`${route.request().method()} ${url.href}`);
    return route.abort('blockedbyclient');
  });
  const fake = new CognitoFake([{ email: HELP_MANAGER.email, givenName: HELP_MANAGER.givenName, familyName: HELP_MANAGER.familyName, groups: [...HELP_MANAGER.groups] }]);
  await fake.install(context);

  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, OPTIONS' };
  const json = (route: Route, status: number, body: unknown) => route.fulfill({ status, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  await context.route(
    (url) => [TALENT, EMPLOYEES, AGENT].includes(url.host),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const m = req.method();
      if (m === 'OPTIONS') {
        // These pictures only read: a write asks first, and is refused here.
        const asks = req.headers()['access-control-request-method'] ?? 'GET';
        if (asks !== 'GET') { refused.push(`${asks} ${url.href} (asked before a write)`); return route.fulfill({ status: 403 }); }
        return route.fulfill({ status: 204, headers: cors });
      }
      if (!/^Bearer \S+$/.test(req.headers()['authorization'] ?? '')) { refused.push(`${m} ${url.href} without a sign-in`); return json(route, 401, { message: 'Unauthorized' }); }
      const q = url.searchParams;
      const list = url.host === TALENT && url.pathname === '/v1/candidates' && q.get('mine') === 'true' && q.get('limit') === '100' && !q.has('search') && !q.has('nextToken');
      if (m === 'GET') {
        if (url.host === EMPLOYEES && url.pathname === '/v1/company/modules') return json(route, 200, { modules: HELP_MANAGER.modules });
        if (url.host === EMPLOYEES && url.pathname === '/v1/company') return json(route, 200, { name: 'Sunbird Bakery', paused: false }); // NH-388 practice
        if (url.host === TALENT && url.pathname === '/v1/feedback-due' && [...q.keys()].length === 0) return json(route, 200, HELP_MANAGER_TASKS);
        if (url.host === TALENT && url.pathname === '/v1/intelligence/tiles' && [...q.keys()].length === 0) return json(route, 200, HELP_MANAGER_TILES);
        if (list && q.get('awaiting_decision') === 'true' && [...q.keys()].length === 3) return json(route, 200, HELP_MANAGER_DECISIONS);
        if (list && [...q.keys()].length === 2) return json(route, 200, HELP_MANAGER_CANDIDATES);
      }
      refused.push(`${m} ${url.href}`);
      return json(route, 404, { message: 'Not found' });
    },
  );
  // Recruitment is on for Sunbird Bakery in this journey: answered after help.ts's own modules answer, so this one answers first.
  await page.route((u) => u.host === EMPLOYEES && u.pathname === '/v1/company/modules', (r) => {
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    return json(r, 200, { modules: HELP_MANAGER.modules });
  });

  await page.goto('/sign-in');
  await page.getByLabel('Email', { exact: true }).fill(HELP_MANAGER.email);
  await page.getByLabel('Password', { exact: true }).fill(HELP_MANAGER.password);
  await help.tap('Sign in');
  await expect(page).toHaveURL(/\/hire\/mine(\?|$)/);
  const tasks = page.getByRole('list', { name: 'My tasks' });
  await expect(tasks.getByRole('listitem')).toHaveCount(HELP_MANAGER_TASKS.items.length);
  await page.mouse.move(1, 1);
  await help.shot('hiring-manager-page/01-my-tasks');

  // The tab's name carries its count, as the page shows it.
  await help.tab(`My candidates ${HELP_MANAGER_CANDIDATES.counts.mine}`);
  await expect(page.getByRole('link', { name: HELP_MANAGER_CANDIDATES.candidates[0]!.name })).toBeVisible();
  await page.mouse.move(1, 1);
  await help.shot('hiring-manager-page/02-my-candidates');

  await help.tab('Decisions');
  await expect(page.getByRole('heading', { name: 'Your candidates waiting for a decision', exact: true })).toBeVisible();
  await page.mouse.move(1, 1);
  await help.shot('hiring-manager-page/03-decisions');

  expect(refused, 'the page asked something other than the app, the Cognito fake, the card reads or the font files').toEqual([]);
});
