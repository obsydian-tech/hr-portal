/**
 * MOD-01: GET /v1/company/modules. Any signed-in person whose sign-in carries a company (no role needed, guests
 * included) gets { "modules": [...] }, sorted, from lambda/shared/modules.mjs. No company name, plan or status.
 * No company on the sign-in: 403. A read error is [] (modulesOf logs it), never a 500.
 *
 * NH-388 (MT-02): GET /v1/company, the "my company" read, on the same Lambda (its role already reads the card). It answers
 * { name, paused } from the company card of the sign-in's company: the name on one trimmed line, paused when the card's status
 * is not ACTIVE. No card, no name, or a card stamped for another company: 404. A read error: 500, logged with the company id and
 * the error name only. NH-393 adds `logo: { header, large }` when the card holds a valid logo_id. Any other event answers { modules } as before.
 */
import { DynamoDBClient, GetItemCommand } from '@aws-sdk/client-dynamodb';
import { requireTenant } from '../shared/tenant.mjs';
import { modulesOf } from '../shared/modules.mjs';
import { json } from '../shared/hr-group.mjs';

let client;
const dynamo = () => (client ??= new DynamoDBClient({}));
const noStore = (res) => ({ ...res, headers: { ...res.headers, 'Cache-Control': 'private, no-store' } });
const isCompanyRoute = (event) => event?.routeKey === 'GET /v1/company' || event?.requestContext?.routeKey === 'GET /v1/company';

// NH-393: the logo's two addresses, only for a logo_id of exactly 32 lower-case hex characters.
function logoOf(item, tenantId) {
  if (item.logo_id === undefined) return null;
  const id = item.logo_id?.S;
  if (typeof id !== 'string' || !/^[0-9a-f]{32}$/.test(id)) {
    console.log(JSON.stringify({ event: 'company_logo_unreadable', message: 'Company logo unreadable', tenant_id: tenantId }));
    return null;
  }
  const base = `${process.env.LOGO_BASE_URL}/logos/${tenantId}/${id}`;
  return { header: `${base}/header.png`, large: `${base}/large.png` };
}

async function company(tenantId) {
  let item;
  try {
    const res = await dynamo().send(new GetItemCommand({
      TableName: process.env.TENANTS_TABLE,
      Key: { pk: { S: `TENANT#${tenantId}` }, sk: { S: 'PROFILE' } },
      ProjectionExpression: 'tenant_id, #name, #status, logo_id',
      ExpressionAttributeNames: { '#name': 'name', '#status': 'status' },
    }));
    item = res.Item;
  } catch (err) {
    console.error('Company read failed', { tenantId, error: err?.name ?? 'Error' });
    return json(500, { error: 'Something went wrong' });
  }
  const name = typeof item?.name?.S === 'string' ? item.name.S.replace(/\s+/g, ' ').trim() : '';
  if (!item || item.tenant_id?.S !== tenantId || !name) return json(404, { error: 'Not found' });
  const logo = logoOf(item, tenantId);
  return json(200, { name, paused: item.status?.S !== 'ACTIVE', ...(logo ? { logo } : {}) });
}

export const handler = async (event) => {
  const { tenantId, refusal } = requireTenant(event);
  if (refusal) return refusal;
  if (isCompanyRoute(event)) return noStore(await company(tenantId));
  const modules = [...(await modulesOf(tenantId))].sort();
  return noStore(json(200, { modules }));
};
