import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { expect } from '../fixtures';
import { devEnv } from '../ten-02/dev';

/**
 * NH-528 AC-19, and since nh-528.3 also NH-553 A-13, on the test system. Both test logins register a made-up phone (NH-527's call): HR an iPhone, the employee an Android phone; the employee login uploads an ID, HR asks for a new
 * one, and the alert function's own log says both times that it found a phone and stopped because these are test logins. The phones are removed
 * whatever happens. The ID stays on the employee login as "sent back": onb-08 AC-9, the next test that looks at that login's ID, uploads a newer one.
 */
const GROUP = '/aws/lambda/sendPhoneAlert';
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n% NH-528 alert check\n'), Buffer.alloc(1024, 32), Buffer.from('\n%%EOF\n')]);

export async function dev(page: Page): Promise<void> {
  const { api, docApi, clientId, region } = devEnv();
  const env = (k: string): string => process.env[k] ?? '';
  const signIn = async (who: 'E2E_HR' | 'E2E_EMP') => {
    expect(env(`${who}_EMAIL`) && env(`${who}_PASSWORD`), `the login ${who} is loaded`).toBeTruthy();
    const r = await page.request.post(`https://cognito-idp.${region}.amazonaws.com/`, {
      headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'AWSCognitoIdentityProviderService.InitiateAuth' },
      data: JSON.stringify({ AuthFlow: 'USER_PASSWORD_AUTH', ClientId: clientId, AuthParameters: { USERNAME: env(`${who}_EMAIL`), PASSWORD: env(`${who}_PASSWORD`) } }),
    });
    expect(r.status(), `${who} signs in`).toBe(200);
    const token = ((await r.json()) as { AuthenticationResult: { IdToken: string } }).AuthenticationResult.IdToken;
    return { auth: { Authorization: `Bearer ${token}` }, claims: JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString('utf8')) as Record<string, unknown> };
  };
  const [hr, employee] = [await signIn('E2E_HR'), await signIn('E2E_EMP')];
  const employeeId = String(employee.claims['custom:employee_id'] ?? '');
  expect(employeeId, 'the employee login has its employee number').not.toBe('');
  const phones = [{ who: hr, body: { token: randomBytes(32).toString('hex') }, more: { service: 'test' } }, { who: employee, body: { platform: 'android', token: `E2E-${randomBytes(16).toString('base64url')}` }, more: {} }];

  const from = Date.now() - 30_000;
  /** The function's lines about one document, waiting at most 6 minutes for the one of this kind. No line means red. */
  const line = async (documentId: string, kind: string): Promise<Record<string, unknown>> => {
    const until = Date.now() + 6 * 60_000;
    for (;;) {
      const found: Record<string, unknown>[] = [];
      let next: string | undefined;
      do {
        const raw = execFileSync('aws', ['logs', 'filter-log-events', '--region', region, '--log-group-name', GROUP, '--start-time', String(from), '--filter-pattern', `"${documentId}"`, ...(next ? ['--next-token', next] : []), '--output', 'json'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
        const answer = JSON.parse(raw) as { events?: { message: string }[]; nextToken?: string };
        for (const e of answer.events ?? []) {
          // Lambda keeps a printed JSON line as it is, or puts it in "message" as text or as an object.
          let j: any = null;
          try { j = JSON.parse(e.message); if (j.event !== 'phone_alert' && j.message !== undefined) j = typeof j.message === 'string' ? JSON.parse(j.message) : j.message; } catch { /* another line */ }
          if (j?.event === 'phone_alert') found.push(j);
        }
        next = answer.nextToken;
      } while (next);
      const mine = found.find((j) => j['kind'] === kind);
      if (mine) return mine;
      expect(Date.now(), `within 6 minutes ${GROUP} says ${kind} for the uploaded ID (it said: ${JSON.stringify(found)})`).toBeLessThan(until);
      await page.waitForTimeout(10_000);
    }
  };

  try {
    for (const { who, body, more } of phones) {
      const r = await page.request.put(`${api}/v1/me/phones`, { headers: { ...who.auth, 'Content-Type': 'application/json' }, data: { ...body, ...more } });
      expect(r.status(), `a made-up phone is registered: ${(await r.text()).slice(0, 200)}`).toBe(200);
    }
    const link = await page.request.post(`${docApi}/v1/employees/${encodeURIComponent(employeeId)}/documents/upload-url`, {
      headers: { ...employee.auth, 'Content-Type': 'application/json' }, data: { documentType: 'NATIONAL_ID', fileName: 'nh528-id.pdf', contentType: 'application/pdf' },
    });
    expect(link.status(), `the employee gets an upload link: ${(await link.text()).slice(0, 200)}`).toBe(200);
    const { url, document_id: documentId } = (await link.json()) as { url: string; document_id: string };
    const put = await page.request.put(url, { headers: { 'Content-Type': 'application/pdf' }, data: PDF });
    expect(put.ok(), `the ID uploads (${put.status()})`).toBe(true);

    const first = await line(documentId, 'id_waiting');
    expect(first['result'], `HR's alert: ${JSON.stringify(first)}`).toBe('TEST_LOGIN');
    expect(Number(first['found']), "at least HR's phone is found").toBeGreaterThanOrEqual(1);

    const r = await page.request.patch(`${docApi}/v1/verifications/${encodeURIComponent(documentId)}/review`, {
      headers: { ...hr.auth, 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() }, data: { decision: 'FAILED', employee_id: employeeId, notes: 'NH-528 check: please send a new photo.' },
    });
    expect(r.status(), `HR asks for a new one: ${(await r.text()).slice(0, 200)}`).toBe(200);
    const second = await line(documentId, 'id_sent_back');
    expect(second['result'], `the employee's alert: ${JSON.stringify(second)}`).toBe('TEST_LOGIN');
    expect(Number(second['found']), "at least the employee's Android phone is found").toBeGreaterThanOrEqual(1);
  } finally {
    for (const { who, body } of phones) await page.request.post(`${api}/v1/me/phones/remove`, { headers: { ...who.auth, 'Content-Type': 'application/json' }, data: body }).catch(() => undefined);
  }
}
