/** REC-10 / NH-545: the proposals of a company and how HR's list shows them. Moved out of approveAgentAction; the phone's list uses them too. Reads only. */
import { DynamoDBClient, QueryCommand } from '@aws-sdk/client-dynamodb';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import { ownsItem } from './tenant.mjs';

const db = new DynamoDBClient({});
/** REC-10: the types proposeAction writes. Anything else but ACCEPT_DOCUMENT is answered 409. */
const RECRUITMENT_TYPES = new Set(['MOVE_STAGE', 'NOT_HIRED', 'DRAFT_OFFER', 'ADD_CANDIDATE']);
export const isRecruitment = (a) => RECRUITMENT_TYPES.has(a?.type);
export const expired = (a) => a.status === 'PENDING_APPROVAL' && Number(a.expiresAt) <= Math.floor(Date.now() / 1000);
export const statusOf = (a) => (expired(a) ? 'EXPIRED' : a.status);
const iso = (epoch) => (Number.isFinite(Number(epoch)) ? new Date(Number(epoch) * 1000).toISOString() : undefined);

/** Every proposal of the company, newest first. */
export async function actionsOf(tenantId) {
  const rows = [];
  let start;
  do {
    const page = await db.send(new QueryCommand({
      TableName: process.env.PENDING_ACTIONS_TABLE ?? 'naleko-pending-actions',
      IndexName: 'tenant-index',
      KeyConditionExpression: 'tenant_id = :t',
      ExpressionAttributeValues: { ':t': { S: tenantId } },
      ScanIndexForward: false,
      ...(start ? { ExclusiveStartKey: start } : {}),
    }));
    for (const item of page.Items ?? []) if (ownsItem(item, tenantId)) rows.push(unmarshall(item));
    start = page.LastEvaluatedKey;
  } while (start);
  return rows;
}

/** One row as HR's list shows it: what HR needs to decide, no file link and no number. */
export function listItem(a) {
  return {
    action_id: a.actionId,
    type: a.type,
    status: statusOf(a),
    document_id: a.document_id,
    employee_id: a.employee_id,
    employee_name: a.employee_name,
    document_type: a.document_type,
    check: a.check,
    proposed_by: { kind: a.proposed_by_kind, id: a.proposed_by_id },
    created_at: a.createdAt,
    expires_at: iso(a.expiresAt),
    run_status: a.run_status,
    error_code: a.error_code,
    approved_by_name: a.approved_by_name,
    approved_at: a.approved_at,
    rejected_by_name: a.rejected_by_name,
    rejected_at: a.rejected_at,
  };
}

/** REC-10: a Recruitment row as the list shows it: today's fields, then the data a screen builds its words from (no title, no body). */
export function recruitmentItem(a, me) {
  return {
    ...listItem(a),
    params: a.params,
    candidate_id: a.candidate_id,
    candidate_name: a.candidate_name,
    source: { kind: a.proposed_by_kind },
    proposed_by_me: me !== undefined && a.proposed_by_person === me,
    result_ref: a.result_ref,
  };
}
