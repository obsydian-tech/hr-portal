import type { Route } from '@playwright/test';
import { CognitoFake } from '../acceptance/support/cognito-fake';
import { NOTICE_2026_11_1, VERSION, filled } from '../acceptance/support/onb-05/notice';
import {
  HELP_COMPANY,
  HELP_BANK_FORM,
  HELP_BANK_SEND,
  HELP_RECORD_EMPLOYEE,
  HELP_SIPHO_ME,
  HELP_UPLOAD_HOST,
} from '../fixtures/help-company';
import { HELP_TODAY, expect, test } from '../support/help';
import { environment } from '../../src/environments/environment';

/**
 * NH-377 · Help pictures: change my bank account. Sipho Mokoena (an employee) opens Change bank account from My details, gives the new
 * account and his bank letter, and sends it to HR. The writes answered, in this order and each with exactly the fixture's body: POST
 * /v1/me/requests/proof-link, the file's PUT to the upload host, POST /v1/me/requests. The next GET /v1/me/requests holds the request. Any
 * other write or outside request fails the journey. Three pictures per width, no video.
 */
const FONT_HOSTS = new Set(['fonts.googleapis.com', 'fonts.gstatic.com']);
const EMPLOYEES = new URL(environment.employeesApiUrl).host;
const DOCUMENTS = new URL(environment.documentUploadApiUrl).host;

test('Change my bank account', async ({ page, context, help, baseURL }) => {
  help.noVideo();
  const phone = test.info().project.name === 'phone';
  await page.clock.setFixedTime(HELP_TODAY);
  const appHost = new URL(baseURL!).host;
  const refused: string[] = [];
  const sent: string[] = [];
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.host === appHost || FONT_HOSTS.has(url.host) || url.host === HELP_UPLOAD_HOST) return route.fallback();
    refused.push(`${route.request().method()} ${url.href}`);
    return route.abort('blockedbyclient');
  });
  // The bank letter is made in memory: a few made-up bytes, never a real document.
  const letter = { ...HELP_BANK_FORM.file, buffer: Buffer.from('%PDF-1.4\n% made-up bank letter for the help pictures\n') };
  await context.route(
    (url) => url.host === HELP_UPLOAD_HOST,
    async (route) => {
      const req = route.request();
      if (req.method() === 'OPTIONS' && /authorization/i.test(req.headers()['access-control-request-headers'] ?? '')) refused.push(`${req.url()} asked to carry the sign-in token`);
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'PUT', 'access-control-allow-headers': 'content-type' } });
      if (req.method() !== 'PUT' || req.headers()['authorization'] || req.url() !== HELP_BANK_SEND.proofLink.answer.url || sent.join() !== 'proof-link') {
        refused.push(`${req.method()} ${req.url()} (bad upload)`);
        return route.fulfill({ status: 403, body: '' });
      }
      sent.push('put');
      return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, body: '' });
    },
  );
  const fake = new CognitoFake([{ email: HELP_RECORD_EMPLOYEE.email, givenName: HELP_RECORD_EMPLOYEE.givenName, familyName: HELP_RECORD_EMPLOYEE.familyName, groups: [...HELP_RECORD_EMPLOYEE.groups] }]);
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
        const writes = ['/v1/me/requests/proof-link', '/v1/me/requests'];
        if (asks !== 'GET' && !(asks === 'POST' && writes.includes(url.pathname))) { refused.push(`${asks} ${url.href} (asked before a write)`); return route.fulfill({ status: 403 }); }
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
        if (url.pathname === '/v1/me/requests' && ![...q.keys()].length) return json(route, 200, sent.includes('create') ? HELP_SIPHO_ME.requests.after : HELP_SIPHO_ME.requests.before);
      }
      if (m === 'POST' && url.host === EMPLOYEES) {
        let body: Record<string, unknown> | null = null;
        try { body = req.postDataJSON(); } catch { body = null; }
        if (url.pathname === '/v1/me/requests/proof-link' && !sent.length && body) {
          const { fileSize, ...rest } = body;
          if (JSON.stringify(rest) === JSON.stringify(HELP_BANK_SEND.proofLink.body) && fileSize === letter.buffer.length) { sent.push('proof-link'); return json(route, 200, HELP_BANK_SEND.proofLink.answer); }
        }
        if (url.pathname === '/v1/me/requests' && sent.join() === 'proof-link,put' && JSON.stringify(body) === JSON.stringify(HELP_BANK_SEND.create.body)) { sent.push('create'); return json(route, 201, HELP_BANK_SEND.create.answer); }
        refused.push(`${m} ${url.href} ${JSON.stringify(body)} after ${sent.join() || 'nothing'}`);
        return json(route, 400, { message: 'Not the write in the card, or not in its order' });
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

  // 01 The empty form, from My details' Bank account card.
  if (phone) await help.tap('Open menu');
  await help.open('My details');
  await help.scrollTo('Bank account');
  await expect(page.getByRole('link', { name: 'Change bank account', exact: true })).toBeInViewport();
  await help.open('Change bank account');
  await help.scrollTo('Change your bank account');
  await page.mouse.move(1, 1);
  await help.shot('change-my-bank-account/01-change-bank-account');

  // 02 Filled in: the bank, the account number and type, and the letter (it goes up as soon as it is chosen).
  await help.fill('Bank', HELP_BANK_FORM.bank);
  await help.fill('Account number', HELP_BANK_FORM.account_number);
  await help.choose('Account type', HELP_BANK_FORM.type);
  await help.give('Take a photo or choose a file', letter);
  await expect(page.getByText(HELP_BANK_FORM.file.name, { exact: false })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send to HR', exact: true })).toBeEnabled();
  await help.scrollTo('Change your bank account');
  await page.mouse.move(1, 1);
  await help.shot('change-my-bank-account/02-filled-in');

  // 03 Sent: back on My details, the request waits for HR.
  await help.tap('Send to HR');
  const ask = page.getByRole('dialog', { name: 'Your password', exact: true });
  await help.fill('Your password', HELP_RECORD_EMPLOYEE.password, ask);
  await help.tap('Send to HR', ask);
  await expect(page.getByText('Your bank account change', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Change bank account', exact: true })).toHaveCount(0);
  await help.scrollTo(`${HELP_SIPHO_ME.details.me.first_name} ${HELP_SIPHO_ME.details.me.last_name}`);
  await page.mouse.move(1, 1);
  await help.shot('change-my-bank-account/03-waiting');

  expect(sent, 'the three writes, in the order in the card').toEqual(['proof-link', 'put', 'create']);
  expect(refused, 'the page asked something other than the app, the Cognito fake, his own reads, the three writes or the font files').toEqual([]);
});
