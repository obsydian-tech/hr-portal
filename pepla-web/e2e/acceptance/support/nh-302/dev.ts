import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { APIRequestContext } from '@playwright/test';

/**
 * NH-302 AC-10, the one dev test: its seeded rows and the two reads it makes on pepla-dev besides the page. Test support only.
 *
 *  - DEV_IDS: one candidate and interview per test width (seed-dev.py `seed_nh302` puts them back every run).
 *  - devName(): the hiring manager login's "given family" name, read from the Naleko pool at test time: the hm-it login signs in at Cognito
 *    (the dev run loads it as E2E_HM_IT_EMAIL / _PASSWORD) and its ID token carries the pool's given_name and family_name. Never typed here.
 *  - activeDecider(): what company A's ACTIVE REJECTION_RULES (talent-flow-config, index GSI1-active-configs) says for a level, read with the
 *    dev run's own AWS login. The built-in default (HR_OR_HM) when the company has no saved version.
 */
export type DevIds = { candidate: string; firstName: string; lastName: string; interview: string };
export const DEV_IDS = (): Record<string, DevIds> => JSON.parse(readFileSync(join(__dirname, 'dev-ids.json'), 'utf8')) as Record<string, DevIds>;

const claimsOf = (token: string): Record<string, unknown> => JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8'));

/** Signs the hm-it login in at Cognito; its name (trimmed, joined by one space) and its company from the token. */
export async function devName(request: APIRequestContext, region: string, clientId: string): Promise<{ name: string; tenant: string }> {
  const email = process.env['E2E_HM_IT_EMAIL'] ?? '';
  const password = process.env['E2E_HM_IT_PASSWORD'] ?? '';
  if (!email || !password) throw new Error('E2E_HM_IT_EMAIL and E2E_HM_IT_PASSWORD must be set (load-e2e-logins.py "hm-it")');
  const r = await request.post(`https://cognito-idp.${region}.amazonaws.com/`, {
    headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'AWSCognitoIdentityProviderService.InitiateAuth' },
    data: JSON.stringify({ AuthFlow: 'USER_PASSWORD_AUTH', ClientId: clientId, AuthParameters: { USERNAME: email, PASSWORD: password } }),
  });
  if (r.status() !== 200) throw new Error(`the hm-it login could not sign in at Cognito (${r.status()})`);
  const c = claimsOf(((await r.json()) as any).AuthenticationResult.IdToken as string);
  const parts = [c['given_name'], c['family_name']].map((x) => (typeof x === 'string' ? x.trim() : '')).filter(Boolean);
  if (parts.length !== 2) throw new Error('the hm-it login has no given and family name in the pool');
  return { name: parts.join(' '), tenant: String(c['tenant_id'] ?? '') };
}

/** Company `tenant`'s active REJECTION_RULES decider for `level` on pepla-dev. */
export function activeDecider(tenant: string, level: string, region: string): string {
  const out = execFileSync('aws', [
    'dynamodb', 'query', '--region', region, '--table-name', 'talent-flow-config', '--index-name', 'GSI1-active-configs',
    '--key-condition-expression', 'GSI1PK = :pk AND GSI1SK = :sk',
    '--expression-attribute-values', JSON.stringify({ ':pk': { S: `TENANT#${tenant}#ACTIVE` }, ':sk': { S: 'CONFIG#REJECTION_RULES' } }), '--output', 'json',
  ], { encoding: 'utf8', timeout: 120_000 });
  const item = (JSON.parse(out).Items ?? [])[0];
  if (!item) return 'HR_OR_HM';
  return String(item?.data?.M?.decider?.M?.[level]?.S ?? '');
}
