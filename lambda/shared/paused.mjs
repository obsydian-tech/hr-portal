/**
 * NH-395 (MT-09): a paused company may look at and export its records, never change them.
 * Both sign-in triggers put company_paused: "true" in the token when the company card is not ACTIVE (or cannot be read).
 * Every write route calls refuseWhilePaused right after requireTenant, before any read, write, AI call or email.
 * Only the signed-in token's claims are read: never the body, query, path, headers or an agent's context. No AWS call.
 * (Outsider links read the card with company-active.mjs.)
 */
import { json } from './hr-group.mjs';

export function refuseWhilePaused(event) {
  const claims = event?.requestContext?.authorizer?.jwt?.claims;
  if (claims?.company_paused !== 'true') return null;
  console.warn(JSON.stringify({ message: 'Company paused', tenant_id: String(claims.tenant_id ?? ''), route: String(event?.routeKey ?? '') }));
  return json(403, { error: 'Company paused' });
}
