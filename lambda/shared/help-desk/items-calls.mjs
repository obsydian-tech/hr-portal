/**
 * NH-461 (HD-04): the seven item calls of helpDeskHr. Who may call them is in access.mjs, unchanged; the work is in items.mjs.
 * The company comes from the token only.
 */
import { requireTenant } from '../tenant.mjs';
import { noStore, refusalFor } from './access.mjs';
import { checkSheet, create, get, list, publish, save, saveSheet, unpublish, versions } from './items.mjs';
import { createUpload } from './documents.mjs';
import { hrFile } from './file-link.mjs';

const ITEM_CALLS = [
  'GET /v1/help-desk/hr/items',
  'POST /v1/help-desk/hr/items',
  'GET /v1/help-desk/hr/items/{id}',
  'PUT /v1/help-desk/hr/items/{id}',
  'POST /v1/help-desk/hr/items/{id}/publish',
  'POST /v1/help-desk/hr/items/{id}/unpublish',
  'GET /v1/help-desk/hr/items/{id}/versions',
  'GET /v1/help-desk/hr/items/{id}/file',
  'POST /v1/help-desk/hr/uploads',
  'POST /v1/help-desk/hr/sheets/check',
  'POST /v1/help-desk/hr/sheets/save',
];
export const isItemsCall = (routeKey) => ITEM_CALLS.includes(routeKey);

/** A body that is not a JSON object counts as an empty one. */
function bodyOf(event) {
  try {
    const body = JSON.parse(event.isBase64Encoded ? Buffer.from(event.body ?? '', 'base64').toString('utf8') : event.body ?? '{}');
    return body !== null && typeof body === 'object' && !Array.isArray(body) ? body : {};
  } catch { return {}; }
}

/** Never the email: with no name on the token the confirmer is null. */
const nameOf = (claims) => [claims.given_name, claims.family_name].map((n) => String(n ?? '').trim()).filter(Boolean).join(' ') || null;

/** Each call by name, not looked up in a table, so check-permissions.py can follow every AWS request to this function. */
async function work(routeKey, call) {
  switch (routeKey) {
    case 'GET /v1/help-desk/hr/items': return list(call);
    case 'POST /v1/help-desk/hr/items': return create(call);
    case 'GET /v1/help-desk/hr/items/{id}': return get(call);
    case 'PUT /v1/help-desk/hr/items/{id}': return save(call);
    case 'POST /v1/help-desk/hr/items/{id}/publish': return publish(call);
    case 'POST /v1/help-desk/hr/items/{id}/unpublish': return unpublish(call);
    case 'GET /v1/help-desk/hr/items/{id}/versions': return versions(call);
    case 'GET /v1/help-desk/hr/items/{id}/file': return hrFile(call);
    case 'POST /v1/help-desk/hr/uploads': return createUpload(call);
    case 'POST /v1/help-desk/hr/sheets/check': return checkSheet(call);
    case 'POST /v1/help-desk/hr/sheets/save': return saveSheet(call);
    default: throw new Error('Unknown event');
  }
}

/** As access.mjs serve(), with the call's own work in place of NOT_READY. `rule` is the call's own line of the function's table. */
export async function serveItems(event, rule) {
  try {
    const refusal = await refusalFor(event, rule);
    if (refusal) return noStore(refusal);
    const claims = event.requestContext.authorizer.jwt.claims;
    return noStore(await work(event.routeKey, {
      tenantId: requireTenant(event).tenantId,
      sub: String(claims.sub ?? ''),
      name: nameOf(claims),
      id: String(event.pathParameters?.id ?? ''),
      body: bodyOf(event),
      query: event.queryStringParameters ?? {},
    }));
  } catch (err) {
    console.error(JSON.stringify({ level: 'ERROR', message: 'HELP_DESK_FAILED', error: err?.name ?? 'Error', call: event.routeKey }));
    throw err;
  }
}
