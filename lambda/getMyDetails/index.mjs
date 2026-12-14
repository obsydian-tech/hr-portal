/**
 * NH-372 (ER-08): GET /v1/me/details. An employee reads their own record: found by their sign-in and the company in their token,
 * never by an id from the request. One index Query, one Query of the person's partition that never names a Hidden value.
 */
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { noStore, FAILED, answerOf, findMe, json, log, readPartition, employeeOnly, NOT_FOUND } from '../shared/my-details.mjs';
import { requireTenant } from '../shared/tenant.mjs';

const ddb = new DynamoDBClient({});

export const handler = async (event) => {
  const who = employeeOnly(event);
  if (who.refusal) return who.refusal;
  const { tenantId, refusal } = requireTenant(event);
  if (refusal) return noStore(refusal);
  try {
    const me = await findMe(ddb, tenantId, who.claims.sub);
    if (me.refusal) return me.refusal;
    const read = await readPartition(ddb, tenantId, me.personId);
    if (!read.profile) return json(404, NOT_FOUND);
    log('MY_DETAILS_READ', { tenant_id: tenantId, person_id: me.personId, counts: Object.fromEntries(['PROFILE', 'SECURE', 'JOB', 'PAY'].map((k) => [k, read.own.filter((i) => i.kind === k).length])) });
    return json(200, answerOf(read));
  } catch (err) {
    console.error(JSON.stringify({ level: 'ERROR', message: 'MY_DETAILS_READ_FAILED', name: err?.name }));
    return json(500, FAILED);
  }
};
