import type { Route } from '@playwright/test';
import { CognitoFake } from '../acceptance/support/cognito-fake';
import {
  HELP_COMPANY,
  HELP_JOHAN_DETAIL,
  HELP_JOHAN_JOB_CHANGE,
  HELP_JOHAN_RECORD,
  HELP_NEW_EMPLOYEES,
  HELP_NEW_EMPLOYEE_STEPS,
  HELP_PEOPLE_LIST,
  HELP_RECORD_HR,
  HELP_WAITING_REQUESTS,
} from '../fixtures/help-company';
import { HELP_TODAY, expect, test } from '../support/help';
import { environment } from '../../src/environments/environment';

/**
 * NH-377 · Help pictures: HR changes a job. Pieter van Wyk (HR) opens Johan Botha's record, presses Change job, gives the new job title
 * and Save. The one write answered is POST /v1/people/{id}/job-changes with exactly the fixture's body; the record read after it holds the
 * change. Any other write or outside request fails the journey. Three pictures per width, no video.
 */
const FONT_HOSTS = new Set(['fonts.googleapis.com', 'fonts.gstatic.com']);
const EMPLOYEES = new URL(environment.employeesApiUrl).host;
const DOCUMENTS = new URL(environment.documentUploadApiUrl).host;

test('HR changes a job', async ({ page, context, help, baseURL }) => {
  help.noVideo();
  const phone = test.info().project.name === 'phone';
  await page.clock.setFixedTime(HELP_TODAY);
  const johan = HELP_JOHAN_RECORD.before;
  const id = johan.person.person_id;
  const appHost = new URL(baseURL!).host;
  const refused: string[] = [];
  let saved = false;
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
        if (asks !== 'GET' && !(asks === 'POST' && url.pathname === `/v1/people/${id}/job-changes`)) { refused.push(`${asks} ${url.href} (asked before a write)`); return route.fulfill({ status: 403 }); }
        return route.fulfill({ status: 204, headers: cors });
      }
      if (!/^Bearer \S+$/.test(req.headers()['authorization'] ?? '')) { refused.push(`${m} ${url.href} without a sign-in`); return json(route, 401, { message: 'Unauthorized' }); }
      const q = url.searchParams;
      if (m === 'GET' && url.host === EMPLOYEES) {
        if (url.pathname === '/v1/company/modules') return json(route, 200, { modules: ['onboarding'] });
        if (url.pathname === '/v1/company') return json(route, 200, { name: HELP_COMPANY.shortName, paused: false });
        if (url.pathname === '/v1/employees') return json(route, 200, { items: HELP_NEW_EMPLOYEES.map((p) => ({ ...p, step: HELP_NEW_EMPLOYEE_STEPS[p.employee_id], middle_name: '', phone: '', job_title: '', id_number_last4: '', hr_staff_email: HELP_RECORD_HR.email })), count: HELP_NEW_EMPLOYEES.length });
        if (url.pathname === '/v1/people/requests' && ![...q.keys()].length) return json(route, 200, HELP_WAITING_REQUESTS);
        if (url.pathname === '/v1/people' && ![...q.keys()].length) return json(route, 200, HELP_PEOPLE_LIST);
        if (url.pathname === `/v1/people/${id}`) return json(route, 200, saved ? HELP_JOHAN_RECORD.after : johan);
      }
      if (m === 'POST' && url.host === EMPLOYEES && url.pathname === `/v1/people/${id}/job-changes` && !saved) {
        let body: unknown = null;
        try { body = req.postDataJSON(); } catch { body = req.postData(); }
        if (JSON.stringify(body) === JSON.stringify(HELP_JOHAN_JOB_CHANGE.body)) { saved = true; return json(route, 200, HELP_JOHAN_JOB_CHANGE.answer); }
        refused.push(`${m} ${url.href} ${JSON.stringify(body)}`);
        return json(route, 400, { message: 'Not the change in the card' });
      }
      if (m === 'GET' && url.host === DOCUMENTS) {
        if (url.pathname === '/v1/verifications' && q.get('waiting') === 'true') return json(route, 200, { items: [], count: 0, counts: { READING: 0, MATCHES: 0, NEEDS_A_LOOK: 0, DOESNT_MATCH: 0 } });
        if (url.pathname === `/v1/employees/${HELP_JOHAN_DETAIL.employee.employee_id}/verifications`) return json(route, 200, HELP_JOHAN_DETAIL);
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

  if (phone) await help.tap('Open menu');
  await help.open('People');
  await help.open(`${johan.person.first_name} ${johan.person.last_name}`);
  await help.tab('Job and pay');

  // 01 The drawer, nothing changed.
  await help.tap('Change job');
  const drawer = page.getByRole('dialog', { name: 'Change job' });
  await expect(drawer.getByRole('button', { name: 'Save', exact: true })).toBeVisible();
  await page.mouse.move(1, 1);
  await help.shot('hr-changes-a-job/01-change-job');

  // 02 The new job title (the field starts with the current one), the day it takes effect (today, as the drawer opens) and the reason.
  await drawer.getByLabel('Job title', { exact: true }).clear();
  await help.fill('Job title', HELP_JOHAN_JOB_CHANGE.form.job_title, drawer);
  await help.choose('Reason', HELP_JOHAN_JOB_CHANGE.form.reason, drawer);
  // The phone's drawer is too short for every field: scroll it to its end, where the date and the reason are.
  await drawer.getByLabel('Reason', { exact: true }).evaluate((el) => el.scrollIntoView({ block: 'end', behavior: 'instant' }));
  await expect(drawer.getByRole('button', { name: 'Save', exact: true })).toBeEnabled();
  await page.mouse.move(1, 1);
  await help.shot('hr-changes-a-job/02-filled-in');

  // 03 Saved: the record is read again and Job history has the new line.
  await help.tap('Save', drawer);
  await expect(drawer).toBeHidden();
  const history = page.getByRole('heading', { name: 'Job history', exact: true });
  await expect(page.getByText(HELP_JOHAN_JOB_CHANGE.form.job_title, { exact: true }).first()).toBeVisible();
  await help.scrollTo('Job history', page, { inner: true });
  await expect(history).toBeInViewport();
  await page.mouse.move(1, 1);
  await help.shot('hr-changes-a-job/03-job-history');

  expect(saved, 'Save sent the change in the card').toBe(true);
  expect(refused, 'the page asked something other than the app, the Cognito fake, the card reads, the one job change or the font files').toEqual([]);
});
