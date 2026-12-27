import type { Route } from '@playwright/test';
import { CognitoFake } from '../acceptance/support/cognito-fake';
import {
  HELP_NEW_EMPLOYEES,
  HELP_NEW_EMPLOYEE_STEPS,
  HELP_PANEL_MEMBERS,
  HELP_RECRUITER,
  HELP_RECRUITER_EMPTY,
  HELP_ROLE_OPTIONS,
  HELP_SCHEDULE_FORM,
  HELP_ZANELE_INTERVIEWS,
  HELP_ZANELE_RECORD,
  HELP_INTERVIEW_OPTIONS,
  HELP_CANCEL_ACTION,
  HELP_CANCEL_FORM,
  HELP_ZANELE_INTERVIEWS_CANCELLED,
} from '../fixtures/help-company';
import { HELP_TODAY, expect, test } from '../support/help';
import { environment } from '../../src/environments/environment';

/**
 * NH-290 step B · Help pictures: Cancel an interview. Pieter van Wyk (Recruiter, Recruitment on) cancels the Behavioral interview the schedule pictures booked for Zanele Khumalo.
 * No backend: the browser answers every read from the fixtures in help-company.ts; any other outside request fails the journey. Pictures only, no video.
 */
const FONT_HOSTS = new Set(['fonts.googleapis.com', 'fonts.gstatic.com']);
const TALENT = new URL(environment.talentFlowApiUrl).host;
const EMPLOYEES = new URL(environment.employeesApiUrl).host;
const AGENT = new URL(environment.agentApiUrl).host;

test('Cancel an interview', async ({ page, context, help, baseURL }) => {
  help.noVideo();
  await page.clock.setFixedTime(HELP_TODAY);
  const id = HELP_ZANELE_RECORD.id;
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

  // NH-260: the HR frame reads the waiting documents count once per sign-in. The help company has none waiting, so the sidebar
  // shows no number and the pictures stay as they are.
  await context.route(
    (url) => url.host !== appHost && url.pathname === '/v1/verifications' && url.searchParams.get('waiting') === 'true',
    (route) => {
      const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, OPTIONS' };
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
      return route.fulfill({ status: 200, headers: { ...h, 'content-type': 'application/json' }, body: JSON.stringify({ items: [], count: 0, counts: { READING: 0, MATCHES: 0, NEEDS_A_LOOK: 0, DOESNT_MATCH: 0 } }) });
    },
  );

  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type, idempotency-key', 'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS' };
  const json = (route: Route, status: number, body: unknown) => route.fulfill({ status, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  let cancelled = false;
  let cancels = 0;
  await context.route(
    (url) => [TALENT, EMPLOYEES, AGENT].includes(url.host),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const m = req.method();
      if (m === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      if (!/^Bearer \S+$/.test(req.headers()['authorization'] ?? '')) { refused.push(`${m} ${url.href} without a sign-in`); return json(route, 401, { message: 'Unauthorized' }); }
      const at = `${url.host} ${m} ${url.pathname}`;
      const q = url.searchParams;
      if (url.host === EMPLOYEES && at.endsWith('GET /v1/company/modules')) return json(route, 200, { modules: HELP_RECRUITER.modules });
      if (url.host === EMPLOYEES && url.pathname === '/v1/company') return json(route, 200, { name: 'Sunbird Bakery', paused: false }); // NH-388 practice
      if (url.host === EMPLOYEES && at.endsWith('GET /v1/employees')) return json(route, 200, { items: HELP_NEW_EMPLOYEES.map((p) => ({ ...p, step: HELP_NEW_EMPLOYEE_STEPS[p.employee_id], middle_name: '', phone: '', job_title: '', id_number_last4: '', hr_staff_email: HELP_RECRUITER.email })), count: HELP_NEW_EMPLOYEES.length });
      if (url.host === AGENT && at.endsWith('GET /agent/v1/actions')) return json(route, 200, HELP_RECRUITER_EMPTY.proposals);
      if (url.host === TALENT) {
        if (at.endsWith('GET /v1/intelligence/tiles')) return json(route, 200, HELP_RECRUITER_EMPTY.tiles);
        if (at.endsWith('GET /v1/drafts')) return json(route, 200, HELP_RECRUITER_EMPTY.drafts);
        if (at.endsWith('GET /v1/candidates') && !q.has('candidateId')) return json(route, 200, HELP_RECRUITER_EMPTY.candidates);
        if (at.endsWith('GET /v1/roles/options')) return json(route, 200, HELP_ROLE_OPTIONS);
        if (at.endsWith('GET /v1/offers') && q.get('candidate_id') === id) return json(route, 200, HELP_RECRUITER_EMPTY.offers);
        if (at.endsWith(`GET /v1/candidates/${id}`)) return json(route, 200, HELP_ZANELE_RECORD);
        if (at.endsWith(`GET /v1/candidates/${id}/cv`)) return json(route, 200, { cv: null });
        if (at.endsWith(`GET /v1/candidates/${id}/interviews`)) return json(route, 200, cancelled ? HELP_ZANELE_INTERVIEWS_CANCELLED : HELP_ZANELE_INTERVIEWS.after);
        if (at.endsWith(`GET /v1/candidates/${id}/interview-options`)) return json(route, 200, HELP_INTERVIEW_OPTIONS);
        if (at.endsWith('GET /v1/panel-members') && !q.has('candidateId')) return json(route, 200, HELP_PANEL_MEMBERS);
        if (at.endsWith(`PATCH /v1/candidates/${id}/interviews/${HELP_CANCEL_ACTION.interviewId}`)) {
          cancels++;
          if (JSON.stringify(req.postDataJSON()) !== JSON.stringify(HELP_CANCEL_ACTION.body) || !req.headers()['idempotency-key']) { refused.push(`cancel with ${req.postData()}`); return json(route, 400, { error: 'Bad request' }); }
          cancelled = true;
          return json(route, 200, HELP_CANCEL_ACTION.answer);
        }
      }
      refused.push(`${m} ${url.href}`);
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
  await page.goto(`/hire/candidates/${id}`);
  await expect(page.getByRole('tab', { name: 'Interviews', exact: true })).toBeVisible();
  await help.tab('Interviews');
  const phone = test.info().project.name === 'phone';
  const words = HELP_SCHEDULE_FORM.type.toLowerCase();
  await expect(page.getByRole('list', { name: 'Interviews' }).getByRole('listitem')).toHaveCount(1);
  if (!phone) {
    await help.tap(`More actions for the ${words} interview`);
    await expect(page.getByRole('menu')).toBeVisible();
  }
  else await page.getByRole('button', { name: 'Cancel interview', exact: true }).scrollIntoViewIfNeeded();
  await page.mouse.move(1, 1);
  await help.shot('cancel-an-interview/01-close-actions');

  if (phone) await help.tap('Cancel interview');
  else await help.menuItem('Cancel interview');
  const dialog = page.getByRole('dialog', { name: `Cancel the ${words} interview?`, exact: true });
  await expect(dialog).toBeVisible();
  await help.radio(HELP_CANCEL_FORM.reason, dialog);
  await page.mouse.move(1, 1);
  await help.shot('cancel-an-interview/02-dialog-filled');

  await help.tap('Cancel interview', dialog);
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText(HELP_CANCEL_FORM.reason, { exact: true })).toBeVisible();
  await page.mouse.move(1, 1);
  await help.shot('cancel-an-interview/03-interview-cancelled');

  expect(cancels, 'one cancel').toBe(1);
  expect(refused, 'the page asked something other than the app, the Cognito fake, the card reads or the font files').toEqual([]);
});
