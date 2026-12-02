import type { Route } from '@playwright/test';
import { CognitoFake } from '../acceptance/support/cognito-fake';
import { NOTICE_2026_11_1, VERSION, filled } from '../acceptance/support/onb-05/notice';
import {
  HELP_COMPANY,
  HELP_PEOPLE,
  HELP_THANDI_CONSENTED_AT,
  HELP_THANDI_FILES,
  HELP_THANDI_LINK,
  HELP_THANDI_ME,
  HELP_THANDI_PASSWORD,
  HELP_UPLOAD_HOST,
  helpThandiDocuments,
} from '../fixtures/help-company';
import { expect, test } from '../support/help';
import { environment } from '../../src/environments/environment';

/** HELP-05: the new employee gets ready. Help pictures and one video per width; every answer comes from the browser, nothing leaves. */

const FONT_HOSTS = new Set(['fonts.googleapis.com', 'fonts.gstatic.com']);
const EMPLOYEES = new URL(environment.employeesApiUrl).host;
const thandi = HELP_PEOPLE.find((p) => p.key === 'new')!;
const [givenName = '', ...family] = thandi.name.split(' ');
const pdf = (name: string) => ({ name, mimeType: 'application/pdf', buffer: Buffer.from(`%PDF-1.4\n% ${name.replace(/\.pdf$/, '')}\n%%EOF\n`) });

test('A new employee gets ready', async ({ page, context, help, baseURL }) => {
  help.video('gets-ready/new-employee-gets-ready');
  const phone = test.info().project.name === 'phone';
  const appHost = new URL(baseURL!).host;
  const refused: string[] = [];
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.host === appHost || FONT_HOSTS.has(url.host)) return route.fallback();
    refused.push(url.href);
    return route.abort('blockedbyclient');
  });

  const fake = new CognitoFake([{ email: thandi.email, givenName, familyName: family.join(' '), groups: ['employee'] }]);
  await fake.install(context);

  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST, PUT, OPTIONS' };
  const json = (route: Route, status: number, body: unknown) => route.fulfill({ status, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const bearer = (route: Route) => /^Bearer \S+$/.test(route.request().headers()['authorization'] ?? '');

  let consent: { version: string; acceptedAt: string } | null = null;
  let stage: 'start' | 'sent-back' = 'start';
  let consents = 0;
  const notice = filled(NOTICE_2026_11_1, HELP_COMPANY.name);
  await context.route(
    (url) => url.host === EMPLOYEES,
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const m = req.method();
      if (m === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      const at = `${m} ${url.pathname}`;
      if (at === 'POST /v1/invites/lookup' || at === 'POST /v1/invites/redeem') {
        if (req.headers()['authorization']) {
          refused.push(`${at} with an Authorization header`);
          return json(route, 400, {});
        }
        if ((req.postDataJSON() as { token?: string }).token !== HELP_THANDI_LINK.token) return json(route, 200, { status: 'invalid' });
        if (at.endsWith('lookup')) return json(route, 200, HELP_THANDI_LINK.lookup);
        return route.fulfill({ status: 204, headers: cors });
      }
      const known = ['GET /v1/me', 'POST /v1/me/consent', 'GET /v1/me/documents', 'POST /v1/me/documents/upload-url'];
      if (!known.includes(at)) {
        refused.push(`${at}`);
        return json(route, 404, { message: 'Not found' });
      }
      if (!bearer(route)) {
        refused.push(`${at} without a Bearer token`);
        return json(route, 401, { message: 'Unauthorized' });
      }
      if (at === 'GET /v1/me') return json(route, 200, { ...HELP_THANDI_ME, notice: { version: VERSION, ...notice }, consent });
      if (at === 'POST /v1/me/consent') {
        consents++;
        consent = { version: VERSION, acceptedAt: HELP_THANDI_CONSENTED_AT };
        return json(route, 200, consent);
      }
      if (at === 'GET /v1/me/documents') return json(route, 200, helpThandiDocuments(stage));
      const body = req.postDataJSON() as { documentType: string; fileName: string; contentType: string };
      return json(route, 200, { url: `https://${HELP_UPLOAD_HOST}/${body.documentType}/${body.fileName}`, headers: { 'Content-Type': body.contentType } });
    },
  );
  await context.route(
    (url) => url.host === HELP_UPLOAD_HOST,
    async (route) => {
      const req = route.request();
      if (req.method() === 'OPTIONS' && /authorization/i.test(req.headers()['access-control-request-headers'] ?? '')) refused.push(`${req.url()} asked to carry the sign-in token`);
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'PUT', 'access-control-allow-headers': 'content-type' } });
      if (req.method() !== 'PUT' || req.headers()['authorization']) {
        refused.push(`${req.method()} ${req.url()} (bad upload)`);
        return route.fulfill({ status: 403, body: '' });
      }
      return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, body: '' });
    },
  );

  await page.goto(`/set-password#token=${HELP_THANDI_LINK.token}`);
  await expect(page.getByRole('heading', { name: 'Set your password', exact: true })).toBeVisible();
  await expect(page.getByLabel('New password', { exact: true })).toBeVisible();
  if (help.on) await page.waitForTimeout(800);
  await help.fill('New password', HELP_THANDI_PASSWORD);
  await page.mouse.move(1, 1);
  await help.shot('gets-ready/01-set-password');
  await help.tap('Set password and continue');

  await expect(page.getByRole('heading', { name: notice.title, exact: true })).toBeVisible();
  await help.scrollTo(notice.title);
  await page.mouse.move(1, 1);
  await help.shot('gets-ready/02-privacy-notice');
  await help.tick('I have read and agree to the declaration above');
  await help.tap('Accept and continue');

  await expect(page.getByRole('heading', { name: 'Upload your documents', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Upload ID', exact: true })).toBeVisible();
  await help.scrollTo('Upload your documents');
  await page.mouse.move(1, 1);
  await help.shot('gets-ready/03-checklist');
  await help.open('Upload ID');

  await expect(page.getByRole('heading', { name: 'National ID', exact: true })).toBeVisible();
  await expect(page.getByText('Take a photo or choose a file', { exact: true })).toBeVisible();
  await page.mouse.move(1, 1);
  await help.shot('gets-ready/04-upload');
  await help.give('Take a photo or choose a file', pdf(HELP_THANDI_FILES.id));
  await expect(page.getByText('With HR', { exact: true })).toBeVisible();
  await page.mouse.move(1, 1);
  await help.shot('gets-ready/05-with-hr');
  await help.open('Back to your documents');

  await help.open('Upload bank letter');
  await expect(page.getByRole('heading', { name: 'Bank account confirmation letter', exact: true })).toBeVisible();
  await help.give('Take a photo or choose a file', pdf(HELP_THANDI_FILES.bank));
  await expect(page.getByText('With HR', { exact: true })).toBeVisible();
  await help.open('Back to your documents');
  await expect(page.getByText('With HR', { exact: true })).toHaveCount(2);

  stage = 'sent-back';
  await page.goto('/start');
  await expect(page.getByText('Needs a new copy', { exact: true })).toBeVisible();
  await help.scrollTo('Upload your documents');
  await page.mouse.move(1, 1);
  await help.shot('gets-ready/06-sent-back');

  if (phone) await help.tap('Open menu');
  await help.open('My onboarding');
  await expect(page.getByRole('heading', { name: 'Getting started', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Upload bank letter', exact: true })).toBeVisible();
  await page.mouse.move(1, 1);
  await help.shot('gets-ready/07-four-steps');

  await help.open('Upload bank letter');
  await expect(page.getByRole('heading', { name: 'Bank account confirmation letter', exact: true })).toBeVisible();
  await help.give('Take a photo or choose a file', pdf(HELP_THANDI_FILES.bankAgain));
  await expect(page.getByText(HELP_THANDI_FILES.bankAgain, { exact: true })).toBeVisible();
  await expect(page.getByText('With HR', { exact: true })).toBeVisible();
  await page.mouse.move(1, 1);
  if (help.on) await page.waitForTimeout(2000);

  expect(consents, 'one consent').toBe(1);
  expect(refused, 'the page asked something other than the app, the Cognito fake, the fake API, the upload address or the font files').toEqual([]);
});
