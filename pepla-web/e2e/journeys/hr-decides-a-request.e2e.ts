import type { Route } from '@playwright/test';
import { CognitoFake } from '../acceptance/support/cognito-fake';
import {
  HELP_COMPANY,
  HELP_LERATO_NAME_REQUEST,
  HELP_LERATO_RECORD,
  HELP_NEW_EMPLOYEES,
  HELP_NEW_EMPLOYEE_STEPS,
  HELP_PEOPLE_LIST,
  HELP_RECORD_HR,
  HELP_SIPHO_BANK_REQUEST,
  HELP_SIPHO_RECORD,
  HELP_WAITING_REQUESTS,
} from '../fixtures/help-company';
import { HELP_TODAY, expect, test } from '../support/help';
import { environment } from '../../src/environments/environment';

/**
 * NH-377 · Help pictures: HR decides a change request. Pieter van Wyk (HR) opens Sipho Mokoena's waiting bank account change from his
 * Overview and approves it, then opens Lerato Nkosi's legal name change from hers, gives the reason and declines it. The only writes answered
 * are those two POST …/decide calls, each with exactly the fixture's body; each answers the whole decided request. Any other write or outside
 * request fails the journey. Four pictures per width, no video.
 */
const FONT_HOSTS = new Set(['fonts.googleapis.com', 'fonts.gstatic.com']);
const EMPLOYEES = new URL(environment.employeesApiUrl).host;
const DOCUMENTS = new URL(environment.documentUploadApiUrl).host;

test('HR decides a change request', async ({ page, context, help, baseURL }) => {
  help.noVideo();
  const phone = test.info().project.name === 'phone';
  await page.clock.setFixedTime(HELP_TODAY);
  const sipho = HELP_SIPHO_RECORD.person;
  const lerato = HELP_LERATO_RECORD.person;
  const decide = (p: { person_id: string }, r: { request: { request_id: string } }) => `/v1/people/${p.person_id}/requests/${r.request.request_id}/decide`;
  const writes = new Map<string, { body: unknown; answer: unknown }>([
    [decide(sipho, HELP_SIPHO_BANK_REQUEST.waiting), { body: HELP_SIPHO_BANK_REQUEST.body, answer: HELP_SIPHO_BANK_REQUEST.approved }],
    [decide(lerato, HELP_LERATO_NAME_REQUEST.waiting), { body: HELP_LERATO_NAME_REQUEST.body, answer: HELP_LERATO_NAME_REQUEST.declined }],
  ]);
  const decided = new Set<string>();
  const appHost = new URL(baseURL!).host;
  const refused: string[] = [];
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.host === appHost || FONT_HOSTS.has(url.host)) return route.fallback();
    refused.push(`${route.request().method()} ${url.href}`);
    return route.abort('blockedbyclient');
  });
  const fake = new CognitoFake([{ email: HELP_RECORD_HR.email, givenName: HELP_RECORD_HR.givenName, familyName: HELP_RECORD_HR.familyName, groups: [...HELP_RECORD_HR.groups] }]);
  await fake.install(context);

  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST, OPTIONS' };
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
        if (asks !== 'GET' && !(asks === 'POST' && writes.has(url.pathname))) { refused.push(`${asks} ${url.href} (asked before a write)`); return route.fulfill({ status: 403 }); }
        return route.fulfill({ status: 204, headers: cors });
      }
      if (!/^Bearer \S+$/.test(req.headers()['authorization'] ?? '')) { refused.push(`${m} ${url.href} without a sign-in`); return json(route, 401, { message: 'Unauthorized' }); }
      const q = url.searchParams;
      if (m === 'GET' && url.host === EMPLOYEES) {
        if (url.pathname === '/v1/company/modules') return json(route, 200, { modules: ['onboarding'] });
        if (url.pathname === '/v1/company') return json(route, 200, { name: HELP_COMPANY.shortName, paused: false });
        if (url.pathname === '/v1/employees') return json(route, 200, { items: HELP_NEW_EMPLOYEES.map((p) => ({ ...p, step: HELP_NEW_EMPLOYEE_STEPS[p.employee_id], middle_name: '', phone: '', job_title: '', id_number_last4: '', hr_staff_email: HELP_RECORD_HR.email })), count: HELP_NEW_EMPLOYEES.length });
        if (url.pathname === '/v1/people/requests' && ![...q.keys()].length) return json(route, 200, { ...HELP_WAITING_REQUESTS, requests: HELP_WAITING_REQUESTS.requests.filter((r) => !decided.has(r.request_id)) });
        if (url.pathname === '/v1/people' && ![...q.keys()].length) return json(route, 200, HELP_PEOPLE_LIST);
        if (url.pathname === `/v1/people/${sipho.person_id}` && !decided.has(HELP_SIPHO_BANK_REQUEST.waiting.request.request_id)) return json(route, 200, HELP_SIPHO_RECORD);
        if (url.pathname === `/v1/people/${lerato.person_id}` && decided.has(HELP_SIPHO_BANK_REQUEST.waiting.request.request_id) && !decided.has(HELP_LERATO_NAME_REQUEST.waiting.request.request_id)) return json(route, 200, HELP_LERATO_RECORD);
        if (url.pathname === `/v1/people/${sipho.person_id}/requests/${HELP_SIPHO_BANK_REQUEST.waiting.request.request_id}` && !decided.has(HELP_SIPHO_BANK_REQUEST.waiting.request.request_id)) return json(route, 200, HELP_SIPHO_BANK_REQUEST.waiting);
        if (url.pathname === `/v1/people/${lerato.person_id}/requests/${HELP_LERATO_NAME_REQUEST.waiting.request.request_id}` && decided.has(HELP_SIPHO_BANK_REQUEST.waiting.request.request_id) && !decided.has(HELP_LERATO_NAME_REQUEST.waiting.request.request_id)) return json(route, 200, HELP_LERATO_NAME_REQUEST.waiting);
      }
      const w = writes.get(url.pathname);
      if (m === 'POST' && url.host === EMPLOYEES && w && !decided.has(url.pathname)) {
        let body: unknown = null;
        try { body = req.postDataJSON(); } catch { body = req.postData(); }
        if (JSON.stringify(body) === JSON.stringify(w.body)) {
          decided.add(url.pathname);
          decided.add((w.answer as { request: { request_id: string } }).request.request_id);
          return json(route, 200, w.answer);
        }
        refused.push(`${m} ${url.href} ${JSON.stringify(body)}`);
        return json(route, 400, { message: 'Not the decision in the card' });
      }
      if (m === 'GET' && url.host === DOCUMENTS) {
        if (url.pathname === '/v1/verifications' && q.get('waiting') === 'true') return json(route, 200, { items: [], count: 0, counts: { READING: 0, MATCHES: 0, NEEDS_A_LOOK: 0, DOESNT_MATCH: 0 } });
      }
      refused.push(`${m} ${url.href}`);
      return json(route, 404, { message: 'Not found' });
    },
  );

  await page.goto('/sign-in');
  await page.getByLabel('Email', { exact: true }).fill(HELP_RECORD_HR.email);
  await page.getByLabel('Password', { exact: true }).fill(HELP_RECORD_HR.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: `Welcome back, ${HELP_RECORD_HR.givenName}`, exact: true })).toBeVisible();

  // 01 Sipho's bank account change, from his Overview "Waiting for you".
  if (phone) await help.tap('Open menu');
  await help.open('People');
  await help.open(HELP_SIPHO_BANK_REQUEST.waiting.request.person_name);
  await help.tap('Open', page.locator('pp-card').filter({ has: page.getByRole('heading', { name: 'Waiting for you', exact: true }) }));
  await expect(page.getByRole('button', { name: 'Approve', exact: true })).toBeVisible();
  // The phone's window ends just above Decline: scroll until both buttons are in the picture.
  if (phone) await page.getByRole('button', { name: 'Decline', exact: true }).evaluate((el) => el.scrollIntoView({ block: 'end', behavior: 'instant' }));
  await page.mouse.move(1, 1);
  await help.shot('hr-decides-a-request/01-bank-request');

  // 02 Approved: the answer is the decided request, the page reads nothing again.
  await help.tap('Approve');
  const ask = page.getByRole('dialog', { name: 'Approve new account?', exact: true });
  await help.fill('Your password', HELP_RECORD_HR.password, ask);
  await help.tap('Approve', ask);
  await expect(ask).toBeHidden();
  await expect(page.getByRole('button', { name: 'Approve', exact: true })).toBeHidden();
  await expect(page.getByText(`Approved by ${HELP_SIPHO_BANK_REQUEST.approved.request.decided_by_name}`, { exact: false })).toBeVisible();
  await page.mouse.move(1, 1);
  await help.shot('hr-decides-a-request/02-approved');

  // 03 Lerato's legal name change, from her Overview, with the reason given.
  if (phone) await help.tap('Open menu');
  await help.open('People');
  await help.open(HELP_LERATO_NAME_REQUEST.waiting.request.person_name);
  await help.tap('Open', page.locator('pp-card').filter({ has: page.getByRole('heading', { name: 'Waiting for you', exact: true }) }));
  await expect(page.getByRole('button', { name: 'Decline', exact: true })).toBeVisible();
  await help.fill('Reason, if you decline', HELP_LERATO_NAME_REQUEST.reason);
  await expect(page.getByRole('button', { name: 'Decline', exact: true })).toBeEnabled();
  await page.mouse.move(1, 1);
  await help.shot('hr-decides-a-request/03-decline');

  // 04 Declined, with the reason shown.
  await help.tap('Decline');
  await expect(page.getByRole('button', { name: 'Decline', exact: true })).toBeHidden();
  await expect(page.getByText(`Declined by ${HELP_LERATO_NAME_REQUEST.declined.request.decided_by_name}`, { exact: false })).toBeVisible();
  await page.mouse.move(1, 1);
  await help.shot('hr-decides-a-request/04-declined');

  expect([...decided].filter((d) => d.endsWith('/decide')).length, 'both decisions were sent, each with the body in the card').toBe(2);
  expect(refused, 'the page asked something other than the app, the Cognito fake, the card reads, the two decisions or the font files').toEqual([]);
});
