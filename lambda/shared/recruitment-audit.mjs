/**
 * REC-05 rule 9 and REC-08 rule 6: one view row each time a person reads a candidate's record, scores or an offer's salary.
 * Row: PK TENANT#<t>#VIEWS#<candidate>, SK <kind>#<person>#<10-minute slot>, written once per slot. It never holds the value seen.
 * A failed write is logged with no ids and never blocks the read (D-REC-8.1), except the salary reveal (required: true),
 * which keeps REC-05's rule: no salary when its row cannot be written.
 */
import { DynamoDBClient, PutItemCommand } from '@aws-sdk/client-dynamodb';
import { marshall } from '@aws-sdk/util-dynamodb';
import { tenantKey } from './tenant.mjs';

const db = new DynamoDBClient({});
const STATE = () => process.env.STATE_TABLE_NAME ?? 'talent-flow-state';
const SLOT_MS = 10 * 60 * 1000;
const KEEP_SECONDS = 730 * 24 * 3600;

export async function recordView({ tenantId, personId, kind, candidateId, offerId, at = new Date().toISOString(), required = false }) {
  try {
    const ms = Date.parse(at);
    await db.send(new PutItemCommand({
      TableName: STATE(),
      Item: marshall({
        PK: tenantKey(tenantId, 'VIEWS', candidateId), SK: `${kind}#${personId}#${Math.floor(ms / SLOT_MS)}`,
        tenant_id: tenantId, person_id: personId, kind, candidate_id: candidateId, ...(offerId ? { offer_id: offerId } : {}), at,
        view_expires_at: Math.floor(ms / 1000) + KEEP_SECONDS,
      }),
      ConditionExpression: 'attribute_not_exists(PK)',
    }));
  } catch (e) {
    if (e?.name === 'ConditionalCheckFailedException') return;
    console.error('View log not written', { error: e?.name ?? 'Error' });
    if (required) throw e;
  }
}
