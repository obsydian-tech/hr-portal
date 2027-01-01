/**
 * NH-527 (PH-07): the phone app tells the server "this phone is mine, send my alerts here" (PUT /v1/me/phones) and "forget it" when the
 * person signs out (POST /v1/me/phones/remove). Company and person come from the signed-in token only. Nothing is sent to anyone here.
 * Order of checks and answers: spec NH-527 section 3. Every answer carries Cache-Control: private, no-store.
 */
import { requireTenant } from '../shared/tenant.mjs';
import { holds } from '../shared/roles.mjs';
import { isIdToken, json } from '../shared/hr-group.mjs';
import { refuseWhilePaused } from '../shared/paused.mjs';
import { deletePhone, phonesTable, putPhone, readBody, signedInAt } from '../shared/phones.mjs';

phonesTable(); // a missing setting stops the function here, at the start

const ROLES = ['admin', 'hr_staff', 'manager', 'employee'];
const REGISTER = 'PUT /v1/me/phones';
const REMOVE = 'POST /v1/me/phones/remove';

const answer = (status, body, base) => {
  const r = base ?? json(status, body);
  return { ...r, headers: { ...r.headers, 'Cache-Control': 'private, no-store' } };
};
const forbidden = () => answer(403, { error: 'Forbidden' });
const claimsOf = (event) => event?.requestContext?.authorizer?.jwt?.claims;
const text = (v) => (typeof v === 'string' && v.trim() !== '' ? v : null);

/** One line for a call that reached the table: the event, the company, the route and the result. Never the phone, a hash, the sign-in id or an email. */
function log(event, tenantId, outcome) {
  const name = typeof outcome.error === 'string' && /^\w{1,80}$/.test(outcome.error) ? outcome.error : 'Error';
  console.log(JSON.stringify({ event: 'my_phones', tenant_id: tenantId, route: String(event.routeKey), result: outcome.result, ...(outcome.result === 'ERROR' ? { error: name } : {}) }));
}

async function register(event) {
  if (!holds(event, { roles: ROLES })) return forbidden();
  const { tenantId, refusal } = requireTenant(event);
  if (refusal) return forbidden();
  const claims = claimsOf(event);
  const sub = text(claims?.sub);
  const signedIn = signedInAt(claims?.auth_time);
  if (!sub || signedIn === null) return forbidden();
  const paused = refuseWhilePaused(event);
  if (paused) return answer(403, null, paused);
  const body = readBody(event, { withService: true });
  if (body.field) return answer(400, { error: 'INVALID_FIELD', field: body.field });
  const outcome = await putPhone({ tenantId, sub, token: body.value.token, service: body.value.service, signedIn, now: new Date() });
  log(event, tenantId, outcome);
  if (outcome.result === 'REGISTERED') return answer(200, { registered: true, until: outcome.until });
  if (outcome.result === 'NEWER_SIGN_IN') return answer(409, { error: 'NEWER_SIGN_IN' });
  return answer(500, { error: 'Something went wrong' });
}

// Signing out is allowed for any signed-in person, in any role or none, and for a paused company (D-527.6).
async function remove(event) {
  const claims = claimsOf(event);
  if (!claims || typeof claims !== 'object' || !isIdToken(claims)) return forbidden();
  const { tenantId, refusal } = requireTenant(event);
  if (refusal) return forbidden();
  const sub = text(claims.sub);
  if (!sub) return forbidden();
  const body = readBody(event, { withService: false });
  if (body.field) return answer(400, { error: 'INVALID_FIELD', field: body.field });
  const outcome = await deletePhone({ tenantId, sub, token: body.value.token });
  log(event, tenantId, outcome);
  if (outcome.result === 'REMOVED') return answer(200, { removed: true });
  if (outcome.result === 'NOT_THERE') return answer(200, { removed: false });
  return answer(500, { error: 'Something went wrong' });
}

export const handler = async (event) => {
  if (event?.routeKey === REGISTER) return register(event);
  if (event?.routeKey === REMOVE) return remove(event);
  return answer(404, { error: 'Not found' });
};
