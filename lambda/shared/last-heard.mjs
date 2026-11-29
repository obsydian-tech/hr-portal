// REC-17: the date a candidate was last heard from. One writer (markHeardFrom) and the readers every flag uses. No model, no mail.
import { DynamoDBClient, GetItemCommand, UpdateItemCommand } from '@aws-sdk/client-dynamodb';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import { ownsRow } from './tenant.mjs';

export const SOURCES = ['APPLIED', 'OFFER_ANSWERED', 'INTERVIEW_DONE', 'HR_RECORDED'];
export const DAY_MS = 86_400_000;
const db = new DynamoDBClient({});
const STATE = () => process.env.STATE_TABLE_NAME;

/**
 * Moves the candidate's date forward, never back and never into the future. The company is the one of the row the real action already
 * owned (passed in by the caller). Best effort: a failure is one line (source and company only) and the real action stays done.
 * Returns the stored { at, source } or null.
 */
export async function markHeardFrom(tenantId, candidateId, source, at) {
  try {
    if (!SOURCES.includes(source)) return null;
    const now = Date.now();
    const asked = Date.parse(at);
    const when = new Date(Number.isFinite(asked) ? Math.min(asked, now) : now).toISOString();
    const key = marshall({ PK: `CANDIDATE#${candidateId}`, SK: 'SAGA' });
    const got = await db.send(new GetItemCommand({ TableName: STATE(), Key: key, ConsistentRead: true }));
    const row = got.Item ? unmarshall(got.Item) : null;
    if (!row || !ownsRow(row, tenantId)) return null;
    try {
      await db.send(new UpdateItemCommand({
        TableName: STATE(), Key: key,
        UpdateExpression: 'SET last_heard_from_at = :at, last_heard_from_source = :src',
        ConditionExpression: 'tenant_id = :t AND (attribute_not_exists(last_heard_from_at) OR last_heard_from_at < :at)',
        ExpressionAttributeValues: marshall({ ':t': tenantId, ':at': when, ':src': source }),
      }));
      return { at: when, source };
    } catch (err) {
      if (err?.name === 'ConditionalCheckFailedException') return null; // already later: nothing changes
      throw err;
    }
  } catch (err) {
    console.error('Last heard from not saved', { source, tenantId, error: err?.name ?? 'Error' });
    return null;
  }
}

/** The go-live day (an ISO date) as its midnight UTC time, or undefined. */
export function goLiveAt() {
  const day = process.env.LAST_HEARD_COUNTS_FROM;
  if (!day) return undefined;
  const t = Date.parse(`${String(day).slice(0, 10)}T00:00:00.000Z`);
  return Number.isFinite(t) ? new Date(t).toISOString() : undefined;
}

/** { at, source } for a candidate row: as stored, else the later of createdAt and the go-live day (source APPLIED). Reads nothing, writes nothing. */
export function heardFrom(row) {
  if (row?.last_heard_from_at) return { at: row.last_heard_from_at, source: row.last_heard_from_source ?? 'APPLIED' };
  const created = Date.parse(row?.createdAt);
  const live = Date.parse(goLiveAt() ?? '');
  const best = Math.max(Number.isFinite(created) ? created : -Infinity, Number.isFinite(live) ? live : -Infinity);
  return Number.isFinite(best) ? { at: new Date(best).toISOString(), source: 'APPLIED' } : null;
}

/** Whole days since the date, from the clock now. */
export function daysSinceHeard(row, now = Date.now()) {
  const h = heardFrom(row);
  if (!h) return null;
  return Math.floor((now - Date.parse(h.at)) / DAY_MS);
}

export const QUIET_DEFAULTS = { quietAfterDays: 5, strongScoreAtLeast: 4.0 };
/** A company's limit from its SLA_THRESHOLDS, or the default when the version lacks it. */
export const limitOf = (sla, name) => (typeof sla?.[name] === 'number' ? sla[name] : QUIET_DEFAULTS[name]);

/** The signals of the gone-quiet rules, worked out from the row (and its interview rows) at this moment. */
export function quietSignals(row, interviews = [], now = Date.now()) {
  const h = heardFrom(row);
  const out = {};
  if (h) { out.DAYS_SINCE_HEARD_FROM = Math.floor((now - Date.parse(h.at)) / DAY_MS); out.LAST_HEARD_FROM_SOURCE = h.source; }
  out.FINAL_SCORE = typeof row?.finalScore === 'number' ? row.finalScore : null;
  const ahead = interviews.some((i) => i.status === 'SCHEDULED' && Date.parse(i.scheduledAt) > now);
  out.NEXT_INTERVIEW_IN_FUTURE = ahead;
  return out;
}
