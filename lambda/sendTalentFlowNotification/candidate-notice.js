'use strict';
// REC-08 rule 1: the send-only path for CANDIDATE_NOTICE messages, copied from interview-email.js. Claims a once-only row, sends one
// Postmark email (to the test address unless CANDIDATE_NOTICE_MODE is REAL), records the outcome. Logs only { outcome, template, error? }.
const { PutItemCommand } = require('@aws-sdk/client-dynamodb');
const { marshall } = require('@aws-sdk/util-dynamodb');

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const log = (outcome, error) => console.info(JSON.stringify({ outcome, template: 'candidate_notice', ...(error ? { error } : {}) }));

class SendFailed extends Error { constructor() { super('SEND_FAILED'); this.name = 'SendFailed'; } }

async function sendCandidateNotice(body, tenantId, deps) {
  const mode = process.env.CANDIDATE_NOTICE_MODE;
  const testTo = String(process.env.CANDIDATE_NOTICE_TEST_EMAIL ?? '').trim();
  if (!['TEST_ADDRESS', 'REAL'].includes(mode) || !/@blackhole\.postmarkapp\.com$/.test(testTo)) { log('SETTINGS_BAD'); throw new Error('SETTINGS_BAD'); }
  const ok = typeof body.candidate_id === 'string' && /^CAND-[0-9A-Z]{26}$/.test(body.candidate_id) && Number.isInteger(body.n)
    && typeof body.recipientEmail === 'string' && EMAIL.test(body.recipientEmail) && typeof body.subject === 'string' && body.subject
    && typeof body.text === 'string' && (body.reply_to === undefined || (typeof body.reply_to === 'string' && EMAIL.test(body.reply_to)));
  if (!ok) { log('BAD_MESSAGE'); return; }
  const table = process.env.NOTIFICATIONS_TABLE_NAME;
  const key = { PK: `CANDIDATE_NOTICE#${tenantId}#${body.candidate_id}#${body.n}`, SK: 'NOTICE' };
  const claimedAt = new Date().toISOString();
  const expiresAt = Math.floor(Date.now() / 1000) + 30 * 86400;
  const row = (status, extra = {}) => ({ ...key, status, tenant_id: tenantId, template: 'candidate_notice', claimed_at: claimedAt, expiresAt, ...extra });
  const db = deps.db();
  const client = deps.postmark();
  try {
    await db.send(new PutItemCommand({ TableName: table, Item: marshall(row('SENDING')), ConditionExpression: 'attribute_not_exists(PK) OR #s = :failed', ExpressionAttributeNames: { '#s': 'status' }, ExpressionAttributeValues: marshall({ ':failed': 'FAILED' }) }));
  } catch (err) {
    if (err?.name === 'ConditionalCheckFailedException') { log('ALREADY_SENT'); return; }
    throw err;
  }
  const to = mode === 'REAL' ? body.recipientEmail : testTo;
  const mark = (status, extra) => db.send(new PutItemCommand({ TableName: table, Item: marshall(row(status, extra)), ConditionExpression: '#s = :sending', ExpressionAttributeNames: { '#s': 'status' }, ExpressionAttributeValues: marshall({ ':sending': 'SENDING' }) }));
  const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  let res;
  try {
    res = await client.sendEmail({
      From: process.env.POSTMARK_SENDER_EMAIL, To: to, Subject: body.subject, TextBody: body.text, HtmlBody: `<p>${esc(body.text)}</p>`,
      ...(body.reply_to ? { ReplyTo: body.reply_to } : {}), MessageStream: 'outbound', TrackOpens: false, TrackLinks: 'None',
    });
  } catch (err) {
    const status = Number(err?.statusCode);
    if (Number.isInteger(status) && status >= 400 && status <= 499) {
      await mark('FAILED');
      log('SEND_FAILED', err?.name ?? 'Error');
      throw new SendFailed();
    }
    log('SEND_UNKNOWN', err?.name ?? 'Error');
    return;
  }
  await mark('SENT', { message_id: String(res?.MessageID ?? '') });
  log('SENT');
}

module.exports = { sendCandidateNotice };
