import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page, Response } from '@playwright/test';

/**
 * NH-411: on pepla-dev, company A's name is whatever its company card holds. Iggie renamed it by hand (17 Dec 2026,
 * "Jowo Resources"), and the seed leaves a card named by hand alone (nh-389 AC-8). So dev tests never write the name:
 * they read it through GET /v1/company (NH-388, any signed-in person, own company only) with the same sign-in, and
 * expect the screen to show exactly that.
 */

/** The employees API address the app is built with (pepla-web/src/environments/environment.ts). */
export function devEmployeesApi(): string {
  const file = join(__dirname, '..', '..', '..', '..', 'src', 'environments', 'environment.ts');
  const m = /employeesApiUrl\s*:\s*['"`]([^'"`]+)['"`]/.exec(existsSync(file) ? readFileSync(file, 'utf8') : '');
  if (!m || /\.invalid\b/.test(m[1]!)) throw new Error('pepla-web/src/environments/environment.ts has no pepla-dev employeesApiUrl');
  return m[1]!.replace(/\/+$/, '');
}

/** Starts listening for the ID token Cognito hands this page; call the returned function after the sign-in. */
export function watchIdToken(page: Page): () => string {
  let token = '';
  const listen = async (r: Response) => {
    if (!/cognito-idp\.[a-z0-9-]+\.amazonaws\.com/.test(r.url()) || r.request().method() !== 'POST') return;
    try {
      const b = (await r.json()) as { AuthenticationResult?: { IdToken?: string } };
      if (b.AuthenticationResult?.IdToken) token = b.AuthenticationResult.IdToken;
    } catch {
      /* not JSON */
    }
  };
  page.on('response', listen);
  return () => token;
}

/** GET /v1/company with this sign-in: { status, name }. name is '' unless the answer is 200 with a name. */
export async function ownCompanyName(page: Page, api: string, idToken: string): Promise<{ status: number; name: string }> {
  const r = await page.request.get(`${api}/v1/company`, { headers: { Authorization: `Bearer ${idToken}` } });
  const body = (await r.json().catch(() => null)) as { name?: unknown } | null;
  const name = r.status() === 200 && typeof body?.name === 'string' ? body.name : '';
  return { status: r.status(), name };
}

/** Names company A must never show: the seed's placeholder and company B's name (nh-389). */
export const NOT_COMPANY_A = ['Founding client', 'Mokoena Logistics'];

/** A name as a whole-text regular expression part. */
export const escapeName = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
