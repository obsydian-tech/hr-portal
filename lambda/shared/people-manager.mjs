/**
 * NH-376 (moved from lambda/personChangeJob, NH-371 D-371.12): the manager check of a job line. The manager must be a person of the
 * same company, not Left or Withdrawn, and the chain of managers above them must not come back to the person (at most 10 reads).
 * Answers { row } (the manager's PROFILE) or { problem: 'MANAGER_NOT_FOUND' | 'MANAGER_NOT_ACTIVE' | 'MANAGER_LOOP' }.
 */
import { GetItemCommand } from '@aws-sdk/client-dynamodb';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import { personKey } from './people-items.mjs';

export async function managerCheck(ddb, table, tenantId, personId, managerId) {
  if (managerId === personId) return { problem: 'MANAGER_LOOP' };
  let reads = 0;
  let next = managerId;
  let chosen;
  while (next && reads < 10) {
    reads++;
    const got = await ddb.send(new GetItemCommand({ TableName: table, Key: { pk: { S: personKey(tenantId, next) }, sk: { S: 'PROFILE' } }, ConsistentRead: true }));
    const row = got.Item && got.Item.tenant_id?.S === tenantId ? unmarshall(got.Item) : null;
    if (!row) return chosen ? { row: chosen } : { problem: 'MANAGER_NOT_FOUND' };
    if (!chosen) { chosen = row; if (row.status === 'LEFT' || row.status === 'WITHDRAWN') return { problem: 'MANAGER_NOT_ACTIVE' }; }
    next = row.manager_id;
    if (next === personId) return { problem: 'MANAGER_LOOP' };
  }
  return { row: chosen };
}
