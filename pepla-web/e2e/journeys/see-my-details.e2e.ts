import type { Route } from '@playwright/test';
import { CognitoFake } from '../acceptance/support/cognito-fake';
import { NOTICE_2026_11_1, VERSION, filled } from '../acceptance/support/onb-05/notice';
import {
  HELP_COMPANY,
  HELP_RECORD_EMPLOYEE,
  HELP_SIPHO_ME,
} from '../fixtures/help-company';
import { HELP_TODAY, expect, test } from '../support/help';
import { environment } from '../../src/environments/environment';

/**
 * NH-377 · Help pictures: see my details. Sipho Mokoena (an employee) opens My details and presses Edit on the Contact card. Nothing is
 * saved. No backend: the browser answers his own reads from the fixtures in help-company.ts; any other outside request, and any write, fails
 * the journey. Two pictures per width, no video.
 */
const FONT_HOSTS = new Set(['fonts.googleapis.com', 'fonts.gstatic.com']);
const EMPLOYEES = new URL(environment.employeesApiUrl).host;
const DOCUMENTS = new URL(environment.documentUploadApiUrl).host;

test('See my details', async ({ page, context, help, baseURL }) => {
  help.noVideo();
  const phone = test.info().project.name === 'phone';
  await page.clock.setFixedTime(HELP_TODAY);
  const appHost = new URL(baseURL!).host;
  const refused: string[] = [];
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.host === appHost || FONT_HOSTS.has(url.host)) return route.fallback();
    refused.push(`${route.request().method()} ${url.href}`);
    return route.abort('blockedbyclient');
  });
  const fake = new CognitoFake([{ email: HELP_RECORD_EMPLOYEE.email, givenName: HELP_RECORD_EMPLOYEE.givenName, familyName: HELP_RECORD_EMPLOYEE.familyName, groups: [...HELP_RECORD_EMPLOYEE.groups] }]);
  await fake.install(context);

  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, OPTIONS' };
  const json = (route: Route, status: number, body: unknown) => route.fulfill({ status, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  await context.route(
    (url) => [EMPLOYEES, DOCUMENTS].includes(url.host),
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
      if (m === 'GET' && url.host === EMPLOYEES) {
        if (url.pathname === '/v1/company/modules') return json(route, 200, { modules: ['onboarding'] });
        if (url.pathname === '/v1/company') return json(route, 200, { name: HELP_COMPANY.shortName, paused: false });
        if (url.pathname === '/v1/me' && ![...q.keys()].length) return json(route, 200, { ...HELP_SIPHO_ME.start, notice: { version: VERSION, ...filled(NOTICE_2026_11_1, HELP_COMPANY.name) } });
        if (url.pathname === '/v1/me/details' && ![...q.keys()].length) return json(route, 200, HELP_SIPHO_ME.details);
        if (url.pathname === '/v1/me/documents' && ![...q.keys()].length) return json(route, 200, HELP_SIPHO_ME.documents);
        if (url.pathname === '/v1/me/requests' && ![...q.keys()].length) return json(route, 200, HELP_SIPHO_ME.requests.before);
      }
      refused.push(`${m} ${url.href}`);
      return json(route, 404, { message: 'Not found' });
    },
  );

  await page.goto('/sign-in');
  await page.getByLabel('Email', { exact: true }).fill(HELP_RECORD_EMPLOYEE.email);
  await page.getByLabel('Password', { exact: true }).fill(HELP_RECORD_EMPLOYEE.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).not.toHaveURL(/sign-in/);

  // 01 My details.
  if (phone) await help.tap('Open menu');
  await help.open('My details');
  await expect(page.getByRole('heading', { name: 'Contact', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Change bank account', exact: true })).toBeVisible();
  await page.mouse.move(1, 1);
  await help.shot('see-my-details/01-my-details');

  // 02 The Contact card open for editing. Nothing is saved.
  await help.tap('Edit contact');
  await expect(page.getByLabel('Mobile', { exact: true })).toBeVisible();
  await page.mouse.move(1, 1);
  await help.shot('see-my-details/02-edit-contact');

  expect(refused, 'the page asked something other than the app, the Cognito fake, his own reads or the font files').toEqual([]);
});
