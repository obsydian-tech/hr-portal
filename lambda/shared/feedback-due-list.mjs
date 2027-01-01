// REC-UI-03 server (NH-293): GET /v1/feedback-due, the interviews the caller owes feedback on. Reads only.
// NH-305 rule 6: moved here from submitVote/feedback-due.mjs (which re-exports it), so Ask Batsi's my_feedback_due uses the same code.
import { DynamoDBClient, GetItemCommand, QueryCommand } from '@aws-sdk/client-dynamodb';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import * as T from './tenant.mjs';
import * as RA from './recruitment-access.mjs';
import { requireModule } from './modules.mjs';
import { settingsForRead } from './recruitment-settings.mjs';
import { voteRefusalOf } from './interview-lifecycle.mjs';
import { feedbackDueAt } from './feedback-due.mjs';
import { duePk } from './feedback-due-rows.mjs';
import * as S from './scoring.mjs';

const db = new DynamoDBClient({});
const STATE = () => process.env.STATE_TABLE_NAME;
const LIMIT = 200;
const ROW_BUDGET = 1000;
const AT_ONCE = 10;

async function get(Key, consistent = false) {
  const r = await db.send(new GetItemCommand({ TableName: STATE(), Key: marshall(Key), ...(consistent ? { ConsistentRead: true } : {}) }));
  return r.Item ? unmarshall(r.Item) : null;
}

async function voted(candidateId, interviewId, me) {
  let start;
  do {
    const r = await db.send(new QueryCommand({
      TableName: STATE(), KeyConditionExpression: 'PK = :pk AND begins_with(SK, :sk)',
      ExpressionAttributeValues: marshall({ ':pk': `CANDIDATE#${candidateId}`, ':sk': `VOTE#${me}#` }), ...(start ? { ExclusiveStartKey: start } : {}),
    }));
    if ((r.Items ?? []).map((i) => unmarshall(i)).some((v) => v.interviewId === interviewId)) return true;
    start = r.LastEvaluatedKey;
  } while (start);
  return Boolean(await get({ PK: `CANDIDATE#${candidateId}`, SK: `VOTED#${interviewId}#${me}` }));
}

export async function feedbackDue(event) {
  const t = T.requireTenant(event);
  if (t.refusal) return t.refusal;
  const off = await requireModule(event, 'recruitment');
  if (off) return off;
  return feedbackDueOf(t.tenantId, RA.callerId(event));
}

/** The list itself, for a caller whose company and module were already decided (NH-545). */
export async function feedbackDueOf(tenantId, me) {
  if (!me || typeof me !== 'string') return S.json(403, { error: 'Forbidden' });
  try {
    const nowMs = Date.now();
    const settingsBySaga = new Map();
    const one = async (row) => {
      const m = /^CANDIDATE#(.+)#INTERVIEW#(.+)$/.exec(String(row.SK));
      if (!m) return null;
      const [, candidateId, interviewId] = m;
      const iv = await get({ PK: `CANDIDATE#${candidateId}`, SK: `INTERVIEW#${interviewId}` }, true);
      if (!iv || !T.ownsRow(iv, tenantId)) return null;
      if (!RA.panelMemberOf(iv, me) || voteRefusalOf(iv, nowMs) !== null) return null;
      const saga = await get({ PK: `CANDIDATE#${candidateId}`, SK: 'SAGA' });
      if (!saga || !T.ownsRow(saga, tenantId)) return null;
      if (await voted(candidateId, interviewId, me)) return null;
      if (!settingsBySaga.has(candidateId)) settingsBySaga.set(candidateId, settingsForRead(tenantId, saga));
      let settings;
      try {
        ({ settings } = await settingsBySaga.get(candidateId));
      } catch (e) {
        // NH-250: a candidate locked to a setting version that is gone is left out of the list; the other rows still show.
        if (e?.name === 'SettingVersionMissing') return null;
        throw e;
      }
      return {
        kind: 'INTERVIEW_FEEDBACK', interview_id: iv.interviewId ?? interviewId, candidate_first: saga.firstName ?? null, candidate_last: saga.lastName ?? null,
        role_title: saga.positionTitle ?? null, type: iv.interviewType ?? null, at: iv.scheduledAt ?? null, due_at: feedbackDueAt(iv.scheduledAt, settings.SLA_THRESHOLDS),
      };
    };
    // FEEDBACK-DUE-200-CUT Card B: 200 owed items (not 200 rows), and at most ROW_BUDGET OPEN rows read per call.
    const page = async (from) => db.send(new QueryCommand({
      TableName: STATE(), KeyConditionExpression: 'PK = :pk', FilterExpression: '#s = :open',
      ExpressionAttributeNames: { '#s': 'state' }, ExpressionAttributeValues: marshall({ ':pk': duePk(tenantId, me), ':open': 'OPEN' }),
      ...(from ? { ExclusiveStartKey: from } : {}),
    }));
    const items = [];
    let buf = [];
    let start;
    let first = true;
    let read = 0;
    let more = false;
    while (items.length < LIMIT && read < ROW_BUDGET) {
      if (!buf.length) {
        if (!first && !start) break;
        const r = await page(start);
        first = false;
        buf = (r.Items ?? []).map((i) => unmarshall(i));
        start = r.LastEvaluatedKey;
        continue;
      }
      const batch = buf.splice(0, Math.min(AT_ONCE, ROW_BUDGET - read));
      read += batch.length;
      const judged = await Promise.all(batch.map(one));
      for (let k = 0; k < judged.length; k += 1) {
        if (!judged[k]) continue;
        items.push(judged[k]);
        if (items.length === LIMIT) { if (k < judged.length - 1) more = true; break; }
      }
    }
    if (!more && (items.length === LIMIT || read >= ROW_BUDGET)) {
      if (buf.length) more = true;
      while (!more && start) {
        const r = await page(start);
        if ((r.Items ?? []).length) more = true;
        start = r.LastEvaluatedKey;
      }
    }
    const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
    items.sort((a, b) => cmp(a.due_at ?? '', b.due_at ?? '') || cmp(a.at ?? '', b.at ?? '') || cmp(a.interview_id, b.interview_id));
    return S.json(200, { items, more });
  } catch (err) {
    console.error('submitVote: feedback-due read failed', { error: err.name });
    return S.json(500, { error: 'Internal error' });
  }
}
