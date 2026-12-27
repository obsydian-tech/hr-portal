import type { Route } from '@playwright/test';
import { CognitoFake } from '../acceptance/support/cognito-fake';
import {
  HELP_COMPANY,
  HELP_NEW_EMPLOYEES,
  HELP_NEW_EMPLOYEE_STEPS,
  HELP_RECRUITER,
  HELP_RECRUITER_EMPTY,
  HELP_ROLE_OPTIONS,
  HELP_SCORES_TODAY,
  HELP_ZANELE_INTERVIEWS_DECIDE,
  HELP_ZANELE_RECORD_DECIDE,
  HELP_ZANELE_SCORES_DECIDE,
} from '../fixtures/help-company';
import { expect, test } from '../support/help';
import { environment } from '../../src/environments/environment';

/**
 * NH-311 step B · Help pictures: Decide on a candidate. Pieter van Wyk (Recruiter, Recruitment on) opens Zanele Khumalo's Interviews tab the
 * morning after her Behavioral interview: it and her Phone screen are Done, so every required interview is done. He presses Decide, picks
 * Move to Offer, and the Move dialog opens with Offer chosen. Nothing is saved. No backend: the browser answers every read from the fixtures
 * in help-company.ts; any other outside request, and any write, fails the journey. Three pictures per width, no video.
 */
const FONT_HOSTS = new Set(['fonts.googleapis.com', 'fonts.gstatic.com']);
const TALENT = new URL(environment.talentFlowApiUrl).host;
const EMPLOYEES = new URL(environment.employeesApiUrl).host;
const AGENT = new URL(environment.agentApiUrl).host;

test('Decide on a candidate', async ({ page, context, help, baseURL }) => {
  help.noVideo();
  const phone = test.info().project.name === 'phone';
  // Help mode set the page clock to HELP_TODAY; these pictures are taken the morning after the interview.
  await page.clock.setFixedTime(HELP_SCORES_TODAY);
  const id = HELP_ZANELE_RECORD_DECIDE.id;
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
      const at = `${url.host} ${m} ${url.pathname}`;
      const q = url.searchParams;
      if (m === 'GET') {
        if (url.host === EMPLOYEES && at.endsWith('GET /v1/company/modules')) return json(route, 200, { modules: HELP_RECRUITER.modules });
        if (url.host === EMPLOYEES && url.pathname === '/v1/company') return json(route, 200, { name: HELP_COMPANY.shortName, paused: false }); // NH-388: the company read
        if (url.host === EMPLOYEES && at.endsWith('GET /v1/employees')) return json(route, 200, { items: HELP_NEW_EMPLOYEES.map((p) => ({ ...p, step: HELP_NEW_EMPLOYEE_STEPS[p.employee_id], middle_name: '', phone: '', job_title: '', id_number_last4: '', hr_staff_email: HELP_RECRUITER.email })), count: HELP_NEW_EMPLOYEES.length });
        if (url.host === AGENT && at.endsWith('GET /agent/v1/actions')) return json(route, 200, HELP_RECRUITER_EMPTY.proposals);
        if (url.host === TALENT) {
          if (at.endsWith('GET /v1/intelligence/tiles')) return json(route, 200, HELP_RECRUITER_EMPTY.tiles);
          if (at.endsWith('GET /v1/drafts')) return json(route, 200, HELP_RECRUITER_EMPTY.drafts);
          if (at.endsWith('GET /v1/candidates') && !q.has('candidateId')) return json(route, 200, HELP_RECRUITER_EMPTY.candidates);
          if (at.endsWith('GET /v1/roles/options')) return json(route, 200, HELP_ROLE_OPTIONS);
          if (at.endsWith('GET /v1/offers') && q.get('candidate_id') === id) return json(route, 200, HELP_RECRUITER_EMPTY.offers);
          if (at.endsWith(`GET /v1/candidates/${id}`)) return json(route, 200, HELP_ZANELE_RECORD_DECIDE);
          if (at.endsWith(`GET /v1/candidates/${id}/cv`)) return json(route, 200, { cv: null });
          if (at.endsWith(`GET /v1/candidates/${id}/interviews`)) return json(route, 200, HELP_ZANELE_INTERVIEWS_DECIDE);
          if (at.endsWith(`GET /v1/candidates/${id}/scores`)) return json(route, 200, HELP_ZANELE_SCORES_DECIDE);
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
  const list = page.getByRole('list', { name: 'Interviews' }).getByRole('listitem');
  await expect(list).toHaveCount(HELP_ZANELE_INTERVIEWS_DECIDE.interviews.length);
  await expect(page.getByRole('group', { name: 'Panel scores', exact: true })).toBeVisible();

  // 01 Decide open, nothing picked.
  const name = `${HELP_ZANELE_RECORD_DECIDE.firstName} ${HELP_ZANELE_RECORD_DECIDE.lastName}`;
  await help.tap('Decide', page.locator('.pp-person-header'));
  const decide = phone
    ? page.getByRole('main').filter({ has: page.getByRole('heading', { level: 1, name: `Decide on ${name}`, exact: true }) })
    : page.getByRole('dialog', { name: `Decide on ${name}`, exact: true });
  await expect(decide).toBeVisible();
  await expect(decide.getByRole('radio')).toHaveCount(3);
  await expect(decide.getByRole('radio', { name: /^Move to Offer/ })).toBeEnabled();
  await expect(decide.getByRole('group', { name: 'Panel scores', exact: true }).or(decide.getByRole('list', { name: 'Scores by criterion' })).first()).toBeVisible();
  await page.mouse.move(1, 1);
  await help.shot('decide-on-a-candidate/01-decide');

  // 02 Move to Offer picked.
  await help.radio('Move to Offer', decide);
  await expect(decide.getByRole('button', { name: 'Move to Offer', exact: true })).toBeEnabled();
  await page.mouse.move(1, 1);
  await help.shot('decide-on-a-candidate/02-move-to-offer');

  // 03 The Move dialog, Offer chosen, the reason box empty. Nothing is sent.
  await help.tap('Move to Offer', decide);
  const dialog = page.getByRole('dialog', { name: `Move ${HELP_ZANELE_RECORD_DECIDE.firstName}`, exact: true });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Why? (required)', { exact: true })).toHaveValue('');
  await page.mouse.move(1, 1);
  await help.shot('decide-on-a-candidate/03-move-dialog');

  expect(refused, 'the page asked something other than the app, the Cognito fake, the card reads or the font files').toEqual([]);
});
