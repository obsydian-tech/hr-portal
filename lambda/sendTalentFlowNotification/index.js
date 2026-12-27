'use strict';

/**
 * sendTalentFlowNotification Lambda
 * NH-123 — BE-007
 *
 * Trigger: SQS ESM on talent-flow-notification-queue.fifo (batch_size=10)
 *
 * Per-record logic:
 *   1. Parse SQS message body: { type, recipientEmail, recipientId, candidateId, tenant_id, ...eventData }
 *   2. Validate required fields (tenant_id, recipientEmail, type)
 *   3. Write in-app notification to talent-flow-notifications DynamoDB table
 *   4. getConfig(tenantId, 'EMAIL_TEMPLATES') — ACTIVE read — returns config-driven Postmark alias map
 *   5. Resolve templateAlias: config[type] or fallback 'talent-flow-{type-kebab}'
 *   6. Send Postmark email — To address overridden by MVP1_RECIPIENT_OVERRIDE for MVP 1
 *   7. Any failure → add record.messageId to batchItemFailures; process remaining records
 *   8. Return { batchItemFailures }
 *
 * Postmark template alias convention (fallback):
 *   INTERVIEW_SCHEDULED  → talent-flow-interview-scheduled
 *   CANDIDATE_CREATED    → talent-flow-candidate-created
 *   EVALUATION_COMPLETED → talent-flow-evaluation-completed
 *   OFFER_APPROVED       → talent-flow-offer-approved
 *   SLA_BREACHED         → talent-flow-sla-breached
 *
 * Hard-Won Invariants referenced:
 *   Invariant #6: notification sends go through SQS queue — never SES directly from workflow Lambdas
 *
 * Implementation notes:
 *   - POSTMARK_API_TOKEN is read from env; lazy-init client so Lambda cold-start is not blocked
 *   - POSTMARK_SENDER_EMAIL is read from env
 *   - MVP1_RECIPIENT_OVERRIDE: if set, all Postmark emails are sent to this address (single-recipient MVP)
 *   - NOTIFICATIONS_TABLE_NAME: DynamoDB table for in-app notifications
 *   - Does NOT call Cognito or query talent-flow-state — recipientEmail must be in the SQS message body
 */

const postmark = require('postmark');
const { DynamoDBClient, PutItemCommand } = require('@aws-sdk/client-dynamodb');
const { marshall } = require('@aws-sdk/util-dynamodb');
const { getConfig } = require('../shared/config-reader');
const { eventTenant } = require('../shared/tf-tenant.js');
const { sendInterviewEmail } = require('./interview-email.js');
const { sendCandidateNotice } = require('./candidate-notice.js');

// BE-15: a setting that names one environment has no fallback value. A missing
// one stops the Lambda when it starts, with one clear line in the log.
function requireSetting(name) {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing setting ${name}`);
    throw new Error(`Missing setting ${name}`);
  }
  return value;
}

const SENDER_EMAIL = requireSetting('POSTMARK_SENDER_EMAIL');
const MVP1_RECIPIENT = process.env.MVP1_RECIPIENT_OVERRIDE || null;
const NOTIFICATIONS_TABLE = process.env.NOTIFICATIONS_TABLE_NAME;

// ── Lazy-init DynamoDB client ─────────────────────────────────────────────────
let _ddbClient = null;

function getDdbClient() {
  if (!_ddbClient) {
    _ddbClient = new DynamoDBClient({ region: 'af-south-1' });
  }
  return _ddbClient;
}

// ── Lazy-init Postmark client ────────────────────────────────────────────────
let _postmarkClient = null;

function getPostmarkClient() {
  if (!_postmarkClient) {
    const token = process.env.POSTMARK_API_TOKEN;
    if (!token) throw new Error('POSTMARK_API_TOKEN environment variable is not set');
    _postmarkClient = new postmark.ServerClient(token);
  }
  return _postmarkClient;
}

// ── Exported for test injection ───────────────────────────────────────────────
function _setPostmarkClient(client) {
  _postmarkClient = client;
}

// ── Template alias resolution ─────────────────────────────────────────────────
/**
 * Resolve the Postmark template alias for a given event type.
 * If the config table has an entry for this type, use it.
 * Otherwise fall back to 'talent-flow-{type-lowercased-kebab}'.
 *
 * @param {string} type  - e.g. 'INTERVIEW_SCHEDULED'
 * @param {object} templates - EMAIL_TEMPLATES config data, e.g. { INTERVIEW_SCHEDULED: 'tf-interview-v2' }
 * @returns {string} Postmark template alias
 */
function resolveTemplateAlias(type, templates) {
  if (templates && templates[type]) return templates[type];
  return 'talent-flow-' + type.toLowerCase().replace(/_/g, '-');
}

// ── Per-record processor ──────────────────────────────────────────────────────
/**
 * Process a single SQS record.
 * Returns null on success, throws on failure.
 */
async function processRecord(record) {
  let body;
  try {
    body = JSON.parse(record.body);
  } catch (err) {
    throw new Error(`Invalid JSON in message body: ${err.message}`);
  }

  const { type, recipientEmail, recipientId, candidateId, tenant_id, tenantId: _legacyTenantId, ...eventData } = body;
  void _legacyTenantId; // the old name is not read

  // ── Validate required fields ─────────────────────────────────────────────
  // TEN-03: the company is the message's tenant_id. No company, no AWS call: the message is dropped with one line.
  const tenantId = await eventTenant({ tenant_id });
  if (!tenantId) {
    console.warn('Notification skipped: the message carries no company');
    return;
  }
  // MOD-01: a company with Recruitment off is skipped, never thrown.
  const { modulesOf } = await import('../shared/modules.mjs');
  if (!(await modulesOf(tenantId)).includes('recruitment')) {
    console.warn('Module off, skipped', { tenantId });
    return;
  }
  // NH-403: every email on this queue is from the company, by name. No name: nothing is claimed or written (not the in-app notice
  // either), and the message is tried again.
  const { companyName } = await import('../shared/company.mjs');
  const { CompanyNameMissing, senderLine } = await import('../shared/sender.mjs');
  const from = senderLine(await companyName(tenantId), SENDER_EMAIL);
  if (!from) {
    console.warn('NO_COMPANY_NAME', { tenantId });
    throw new CompanyNameMissing();
  }
  // REC-08: the candidate notice takes its own send-only path (no override address, no template alias).
  if (type === 'CANDIDATE_NOTICE') {
    await sendCandidateNotice(body, tenantId, { db: getDdbClient, postmark: getPostmarkClient, from });
    return;
  }
  // INT-04: interview emails take their own send-only path (rule 10).
  if (type === 'INTERVIEW_EMAIL') {
    await sendInterviewEmail(body, tenantId, { db: getDdbClient, postmark: getPostmarkClient, from });
    return;
  }
  // REC-09: interviewer reminders and approved drafts carry their own words; no template, no in-app row.
  if (type === 'INTERVIEWER_REMINDER' || type === 'DRAFT_EMAIL') {
    if (!recipientEmail) throw new Error('Missing required field: recipientEmail');
    const to = MVP1_RECIPIENT || recipientEmail;
    const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const text = String(body.body ?? '');
    const mail = { From: from, To: to, Subject: String(body.subject ?? ''), HtmlBody: text.split('\n').map((l) => `<p>${esc(l)}</p>`).join(''), TextBody: text };
    if (type === 'DRAFT_EMAIL' && body.replyTo) {
      const { EMAIL_PATTERN } = await import('../shared/interview-emails.mjs');
      if (typeof body.replyTo === 'string' && EMAIL_PATTERN.test(body.replyTo)) mail.ReplyTo = body.replyTo;
    }
    try {
      await getPostmarkClient().sendEmail(mail);
    } catch (err) {
      // A mail provider's message can carry the address it refused: only the error's name leaves this function.
      throw new Error(err?.name ?? 'SendFailed');
    }
    console.info('Notification sent', { type, candidateId: candidateId || null, tenant_id: tenantId });
    return;
  }
  if (!recipientEmail) throw new Error('Missing required field: recipientEmail');
  if (!type) throw new Error('Missing required field: type');

  const now = new Date();
  const isoNow = now.toISOString();
  // 30-day TTL (seconds)
  const ttl = Math.floor(now.getTime() / 1000) + 30 * 24 * 60 * 60;

  // ── Write in-app notification to DynamoDB ─────────────────────────────────
  if (NOTIFICATIONS_TABLE && recipientId) {
    const notifId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const item = {
      PK:         `USER#${recipientId}`,
      SK:         `NOTIF#${isoNow}`,
      notifId,
      type,
      candidateId: candidateId || null,
      tenant_id:  tenantId,
      read:       false,
      createdAt:  isoNow,
      expiresAt:  ttl,
      // Sparse GSI attributes — present only on unread items so markNotificationRead
      // evicts them from UnreadIndex by removing these attributes via UpdateItem.
      GSI1PK: `USER#${recipientId}#UNREAD`,
      GSI1SK: `NOTIF#${isoNow}`,
      payload: { ...eventData },
    };
    await getDdbClient().send(new PutItemCommand({
      TableName: NOTIFICATIONS_TABLE,
      Item: marshall(item, { removeUndefinedValues: true }),
    }));
    console.info('In-app notification written', { recipientId, type, notifId });
  }

  // ── Resolve template alias via config ─────────────────────────────────────
  const templates = await getConfig(tenantId, 'EMAIL_TEMPLATES');
  const templateAlias = resolveTemplateAlias(type, templates);

  // ── Build template model ──────────────────────────────────────────────────
  const templateModel = {
    type,
    candidateId: candidateId || null,
    recipientId: recipientId || null,
    ...eventData,
  };

  // ── Send via Postmark (MVP1: all emails go to the override address) ────────
  const toAddress = MVP1_RECIPIENT || recipientEmail;
  const client = getPostmarkClient();
  await client.sendEmailWithTemplate({
    From:          from,
    To:            toAddress,
    TemplateAlias: templateAlias,
    TemplateModel: templateModel,
  });

  console.info('Notification sent', {
    type,
    templateAlias,
    toAddress,
    originalRecipient: recipientEmail,
    candidateId: candidateId || null,
    tenant_id: tenantId,
  });
}

// ── Main handler ──────────────────────────────────────────────────────────────
exports.handler = async (event) => {
  const batchItemFailures = [];

  for (const record of event.Records) {
    try {
      await processRecord(record);
    } catch (err) {
      console.error('Failed to process notification record', {
        messageId: record.messageId,
        error: err.message,
      });
      batchItemFailures.push({ itemIdentifier: record.messageId });
    }
  }

  return { batchItemFailures };
};

// ── Test helpers ──────────────────────────────────────────────────────────────
exports._setPostmarkClient = _setPostmarkClient;
exports._setDdbClient = (c) => { _ddbClient = c; };
exports._resolveTemplateAlias = resolveTemplateAlias;
