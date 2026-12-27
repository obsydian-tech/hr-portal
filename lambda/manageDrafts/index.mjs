// REC-09: drafts for HR. A rule writes a draft; a Recruiter edits it and sends it, one at a time. Nothing here sends by itself,
// and nothing calls a model. Role, company and module are checked before any AWS call; the company comes from the sign-in only.
// A draft of another company answers 404, the same as one that does not exist.
import { DynamoDBClient, QueryCommand, UpdateItemCommand, GetItemCommand, PutItemCommand } from '@aws-sdk/client-dynamodb';
import { SQSClient, SendMessageCommand } from '@aws-sdk/client-sqs';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import { requireRecruiter, callerId, forbidden } from '../shared/recruitment-access.mjs';
import { requireTenant, tenantKey, ownsRow } from '../shared/tenant.mjs';
import { requireModule } from '../shared/modules.mjs';
import { json } from '../shared/hr-group.mjs';
import { EMAIL_PATTERN } from '../shared/interview-emails.mjs';
import { FLAG_TITLES, STAGE_LABELS, flagTitle, dayName } from '../shared/flag-titles.mjs';
import { normaliseStage } from '../shared/recruitment-stages.mjs';

const db = new DynamoDBClient({});
const sqs = new SQSClient({});
const STATE = () => process.env.STATE_TABLE_NAME ?? 'talent-flow-state';
const IDEMPOTENCY = () => process.env.IDEMPOTENCY_TABLE_NAME ?? 'talent-flow-idempotency-keys';
const CONFIG = () => process.env.CONFIG_TABLE_NAME ?? 'talent-flow-config';
const MAX_BODY = 5000;
const notFound = () => json(404, { error: 'Not found' });

const bodyOf = (event) => {
  if (!event.body) return {};
  try {
    const p = typeof event.body === 'string' ? JSON.parse(event.body) : event.body;
    return p && typeof p === 'object' && !Array.isArray(p) ? p : {};
  } catch { return {}; }
};

/** REC-17 rule 9: the per-candidate marker of a draft kind is marked cleared (never deleted: no new grant) when its draft is sent or dismissed (best effort: if this fails, the next hourly or stream run replaces a marker that is more than 15 minutes old when no draft is open, and after a send or dismiss only once the days since then have passed). */
async function clearMarker(draft, tenantId) {
  try {
    await db.send(new UpdateItemCommand({
      TableName: STATE(), Key: marshall({ PK: `CANDIDATE#${draft.candidate_id}`, SK: `DRAFTMARK#${draft.kind}` }), UpdateExpression: 'SET cleared_at = :n',
      ConditionExpression: 'tenant_id = :t', ExpressionAttributeValues: marshall({ ':t': tenantId, ':n': new Date().toISOString() }),
    }));
  } catch (err) {
    if (err?.name !== 'ConditionalCheckFailedException') console.error('Draft marker not cleared', { error: err?.name ?? 'Error' });
  }
}

const view = (d) => ({ id: d.draft_id, candidateId: d.candidate_id, candidateName: d.candidate_name, toEmail: d.to_email, kind: d.kind, body: d.body, status: d.status, createdAt: d.created_at });

// NH-344: the company's switch for emailing reminder drafts (PANEL_CONFIG.candidate_draft_emails of the active setting): on only when
// exactly 'ON'. Read fresh every time, one Query; a failed read is null (never taken for "off" by the send, never for "on" by anyone).
async function draftEmailsSwitch(tenantId) {
  try {
    const r = await db.send(new QueryCommand({
      TableName: CONFIG(), IndexName: 'GSI1-active-configs', KeyConditionExpression: 'GSI1PK = :pk AND GSI1SK = :sk',
      ExpressionAttributeValues: marshall({ ':pk': `TENANT#${tenantId}#ACTIVE`, ':sk': 'CONFIG#PANEL_CONFIG' }), Limit: 1,
    }));
    const item = r.Items?.[0];
    return item ? unmarshall(item).data?.candidate_draft_emails === 'ON' : false;
  } catch (err) {
    console.error('Draft email switch not read', { error: err?.name ?? 'Error' });
    return null;
  }
}
const hasSubject = (d) => typeof d.subject === 'string' && d.subject.trim() !== '';

// NH-343: the approved flag title of the rule that made a draft, filled when the list is read. A draft with no title has no title key.
// The rules whose title names a panel member (not the candidate) give none; a value the title needs that is missing gives none.
const NO_DRAFT_TITLE = new Set(['RULE-FEEDBACK-001', 'RULE-STRONGNO-001']);
async function sagaOf(candidateId, tenantId) {
  try {
    const r = await db.send(new GetItemCommand({ TableName: STATE(), Key: marshall({ PK: `CANDIDATE#${candidateId}`, SK: 'SAGA' }) }));
    const saga = r.Item ? unmarshall(r.Item) : null;
    return saga && ownsRow(saga, tenantId) ? saga : null;
  } catch (err) {
    console.error('Draft title not read', { error: err?.name ?? 'Error' });
    return null;
  }
}
async function titlesFor(open, tenantId) {
  const sagas = new Map();
  const titles = new Map();
  for (const d of open) {
    const rule = d.rule_id;
    if (typeof rule !== 'string' || !Object.hasOwn(FLAG_TITLES, rule) || NO_DRAFT_TITLE.has(rule)) continue;
    const template = FLAG_TITLES[rule];
    const values = { name: typeof d.candidate_name === 'string' ? d.candidate_name : '' };
    if (template.includes('{day}') || template.includes('{stage}')) {
      if (!sagas.has(d.candidate_id)) sagas.set(d.candidate_id, sagaOf(d.candidate_id, tenantId));
      const saga = await sagas.get(d.candidate_id);
      if (!saga) continue;
      values.day = dayName(String(saga.expiryDate ?? '').slice(0, 10));
      values.stage = STAGE_LABELS[normaliseStage(saga)] ?? '';
    }
    const needed = [...template.matchAll(/\{(stage|name|day)\}/g)].map((m) => m[1]);
    if (needed.some((k) => String(values[k] ?? '').trim() === '')) continue;
    const title = flagTitle(rule, values);
    if (title) titles.set(d.draft_id, title);
  }
  return titles;
}

async function drafts(tenantId) {
  const rows = [];
  let key;
  do {
    const r = await db.send(new QueryCommand({
      TableName: STATE(), IndexName: 'GSI1', KeyConditionExpression: 'GSI1PK = :pk AND begins_with(GSI1SK, :p)', ExclusiveStartKey: key,
      ExpressionAttributeValues: marshall({ ':pk': `TENANT#${tenantId}`, ':p': 'DRAFT#' }),
    }));
    rows.push(...(r.Items ?? []).map((i) => unmarshall(i)));
    key = r.LastEvaluatedKey;
  } while (key);
  return rows.filter((d) => d.tenant_id === tenantId);
}
const find = async (tenantId, id) => (await drafts(tenantId)).find((d) => d.draft_id === id) ?? null;

export const handler = async (event) => {
  const route = event.routeKey ?? event.requestContext?.routeKey ?? '';
  const roleRefusal = requireRecruiter(event);
  if (roleRefusal) return roleRefusal;
  const { tenantId, refusal } = requireTenant(event);
  if (refusal) return refusal;
  const moduleRefusal = await requireModule(event, 'recruitment');
  if (moduleRefusal) return moduleRefusal;
  const personId = callerId(event);
  if (!personId) return forbidden();

  if (route === 'GET /v1/drafts') {
    const open = (await drafts(tenantId)).filter((d) => d.status === 'DRAFT').sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
    const titles = await titlesFor(open, tenantId);
    const on = (await draftEmailsSwitch(tenantId)) === true;
    return json(200, { drafts: open.map((d) => ({
      ...view(d), ...(titles.has(d.draft_id) ? { title: titles.get(d.draft_id) } : {}), ...(on && hasSubject(d) ? { can_send: true } : {}),
    })) });
  }

  const id = event.pathParameters?.id;
  const draft = typeof id === 'string' && id !== '' ? await find(tenantId, id) : null;
  if (!draft) return notFound();
  const keyOfDraft = { PK: draft.PK, SK: draft.SK };
  const now = new Date().toISOString();

  if (route === 'PATCH /v1/drafts/{id}') {
    const text = bodyOf(event).body;
    if (typeof text !== 'string' || text.trim() === '' || text.length > MAX_BODY) return json(400, { error: 'Bad request', code: 'INVALID_BODY' });
    if (draft.status !== 'DRAFT') return json(409, { error: 'Conflict', code: 'NOT_OPEN' });
    await db.send(new UpdateItemCommand({
      TableName: STATE(), Key: marshall(keyOfDraft), UpdateExpression: 'SET #b = :b, edited_by = :p, edited_at = :n', ConditionExpression: '#s = :d AND tenant_id = :t',
      ExpressionAttributeNames: { '#b': 'body', '#s': 'status' }, ExpressionAttributeValues: marshall({ ':b': text, ':p': personId, ':n': now, ':d': 'DRAFT', ':t': tenantId }),
    }));
    return json(200, view({ ...draft, body: text }));
  }

  if (route === 'POST /v1/drafts/{id}/dismiss') {
    if (draft.status !== 'DRAFT') return json(409, { error: 'Conflict', code: 'NOT_OPEN' });
    await db.send(new UpdateItemCommand({
      TableName: STATE(), Key: marshall(keyOfDraft), UpdateExpression: 'SET #s = :x, dismissed_by = :p, dismissed_at = :n', ConditionExpression: '#s = :d AND tenant_id = :t',
      ExpressionAttributeNames: { '#s': 'status' }, ExpressionAttributeValues: marshall({ ':x': 'DISMISSED', ':p': personId, ':n': now, ':d': 'DRAFT', ':t': tenantId }),
    }));
    await clearMarker(draft, tenantId);
    return json(200, view({ ...draft, status: 'DISMISSED' }));
  }

  if (route === 'POST /v1/drafts/{id}/send') {
    const clientKey = Object.entries(event.headers ?? {}).find(([n]) => n.toLowerCase() === 'idempotency-key')?.[1];
    const key = typeof clientKey === 'string' && clientKey !== '' ? tenantKey(tenantId, 'DRAFT_SEND', personId, clientKey) : null;
    if (key) {
      const got = await db.send(new GetItemCommand({ TableName: IDEMPOTENCY(), Key: marshall({ idempotencyKey: key }) }));
      const stored = got.Item ? unmarshall(got.Item) : null;
      if (stored?.response) return JSON.parse(stored.response);
    }
    if (draft.status !== 'DRAFT') return json(409, { error: 'Conflict', code: 'NOT_OPEN' });
    // NH-344: refused before anything is written or queued, so the draft stays open and the same key works later.
    const on = await draftEmailsSwitch(tenantId);
    if (on === null) return json(500, { error: 'Internal Server Error' });
    if (!on) return json(409, { error: 'Conflict', code: 'CANDIDATE_EMAILS_OFF' });
    if (!hasSubject(draft)) return json(409, { error: 'Conflict', code: 'NO_SUBJECT' });
    // The claim comes first: of two sends at the same moment only one wins, and only the winner queues the email.
    try {
      await db.send(new UpdateItemCommand({
        TableName: STATE(), Key: marshall(keyOfDraft), UpdateExpression: 'SET #s = :x, sent_by = :p, sent_at = :n', ConditionExpression: '#s = :d AND tenant_id = :t',
        ExpressionAttributeNames: { '#s': 'status' }, ExpressionAttributeValues: marshall({ ':x': 'SENT', ':p': personId, ':n': now, ':d': 'DRAFT', ':t': tenantId }),
      }));
    } catch (err) {
      if (err?.name === 'ConditionalCheckFailedException') return json(409, { error: 'Conflict', code: 'NOT_OPEN' });
      throw err;
    }
    const claim = event.requestContext?.authorizer?.jwt?.claims?.email;
    const replyTo = typeof claim === 'string' && EMAIL_PATTERN.test(claim) ? claim : undefined;
    try {
      await sqs.send(new SendMessageCommand({
        QueueUrl: process.env.NOTIFICATION_QUEUE_URL,
        // The subject is the one stored when the draft was made (a draft without one was refused above).
        MessageBody: JSON.stringify({ type: 'DRAFT_EMAIL', tenant_id: tenantId, recipientId: personId, recipientEmail: draft.to_email, candidateId: draft.candidate_id, subject: draft.subject, body: draft.body, draftId: draft.draft_id, ...(replyTo ? { replyTo } : {}) }),
        MessageGroupId: tenantId, MessageDeduplicationId: `draft#${draft.draft_id}`,
      }));
    } catch (err) {
      // The email was not queued, so the draft goes back to open and a retry can work. Only this person's own claim is undone.
      await db.send(new UpdateItemCommand({
        TableName: STATE(), Key: marshall(keyOfDraft), UpdateExpression: 'SET #s = :d REMOVE sent_by, sent_at', ConditionExpression: '#s = :x AND sent_by = :p AND sent_at = :n AND tenant_id = :t',
        ExpressionAttributeNames: { '#s': 'status' }, ExpressionAttributeValues: marshall({ ':d': 'DRAFT', ':x': 'SENT', ':p': personId, ':n': now, ':t': tenantId }),
      }));
      throw err;
    }
    await clearMarker(draft, tenantId);
    const response = json(200, view({ ...draft, status: 'SENT' }));
    if (key) await db.send(new PutItemCommand({ TableName: IDEMPOTENCY(), Item: marshall({ idempotencyKey: key, response: JSON.stringify(response), expiresAt: Math.floor(Date.now() / 1000) + 48 * 3600 }) }));
    return response;
  }
  return notFound();
};
