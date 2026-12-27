/**
 * NH-373 (ER-09) step B: the three change request emails. Runs from the people stream's events on the onboarding bus (source
 * naleko.people; request.created, request.approved, request.declined). One email each, sent through Postmark, claim then send, with the
 * marker on the request item (msg_created or msg_decided) so a repeated event never sends a second email. The same pattern as
 * notifyHiringManagerOnHire. Spec: onboarding-cards/specs/NH-373.md D-373.22 to D-373.25.
 *
 * The recipient is the PROFILE's work_email, or the robot test address while PERSON_REQUEST_EMAIL_MODE is TEST_ADDRESS. Logs hold the
 * outcome word and ids only: never an address, a reason, a value or a name.
 */
import { DynamoDBClient, GetItemCommand, UpdateItemCommand } from '@aws-sdk/client-dynamodb';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import postmark from 'postmark';
import { companyOfKey } from '../shared/people-events.mjs';
import { personKey } from '../shared/people-items.mjs';
import { DETAIL_WORDS, REQUEST_ID, REQUEST_TYPES, findRequest } from '../shared/person-requests.mjs';
import { TENANT_ID_PATTERN, ownsRow } from '../shared/tenant.mjs';
import { companyName } from '../shared/company.mjs';
import { CompanyNameMissing, senderLine } from '../shared/sender.mjs';

function requireSetting(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing setting ${name}`);
  return value;
}

requireSetting('CORE_PEOPLE_TABLE');
const TABLE = process.env.CORE_PEOPLE_TABLE;
const MODE = requireSetting('PERSON_REQUEST_EMAIL_MODE');
if (MODE !== 'TEST_ADDRESS' && MODE !== 'EMPLOYEE') throw new Error('Missing setting PERSON_REQUEST_EMAIL_MODE (TEST_ADDRESS or EMPLOYEE)');
const TEST_EMAIL = requireSetting('PERSON_REQUEST_TEST_EMAIL');
if (!/^[^\s@]+@blackhole\.postmarkapp\.com$/i.test(TEST_EMAIL)) throw new Error('Missing setting PERSON_REQUEST_TEST_EMAIL (a @blackhole.postmarkapp.com address)');
const TOKEN = requireSetting('POSTMARK_API_TOKEN');
const SENDER = requireSetting('POSTMARK_SENDER_EMAIL');

const db = new DynamoDBClient({});
const mail = new postmark.ServerClient(TOKEN, { timeout: 20 });

// The event, the status the request must be in, and the marker the message claims.
const EVENTS = {
  'request.created': { status: 'OPEN', kind: 'created' },
  'request.approved': { status: 'APPROVED', kind: 'decided' },
  'request.declined': { status: 'DECLINED', kind: 'decided' },
};
const PERSON_ID = /^[A-Za-z0-9-]{1,64}$/;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;
// eslint-disable-next-line no-control-regex
const HAS_CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
const goodEmail = (e) => typeof e === 'string' && e.length > 0 && (e.match(/@/g) ?? []).length === 1 && !/\s/.test(e) && !HAS_CONTROL.test(e);
const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
/** HR's reason as typed, control characters removed, cut to 500 characters. */
const cleanReason = (s) => (typeof s === 'string' ? Array.from(s.replace(CONTROL, '')).slice(0, 500).join('') : '');

/** The subject and the text body of one message. The bank lines are Iggie's own words; the other four details take the same lines with the pay sentences left out (W-373.1, W-373.2). */
function words(detailType, type, reason) {
  const d = DETAIL_WORDS[type];
  const bank = type === 'bank_account';
  if (detailType === 'request.created') {
    return {
      subject: `Your ${d} change request`,
      body: bank
        ? "We've received your request to change your bank account. HR will check it and let you know. Until then, your pay still goes to your current account. If you didn't ask for this, tell HR straight away."
        : `We've received your request to change your ${d}. HR will check it and let you know. If you didn't ask for this, tell HR straight away.`,
    };
  }
  if (detailType === 'request.approved') {
    return {
      subject: `Your ${d} change is approved`,
      body: bank
        ? "HR has approved your new bank account. Your pay will go to it from the next pay run HR processes. If you didn't ask for this change, tell HR straight away."
        : `HR has approved the change to your ${d}. If you didn't ask for this change, tell HR straight away.`,
    };
  }
  return {
    subject: `Your ${d} change was not approved`,
    body: bank
      ? `HR couldn't approve your bank account change. Reason: ${reason}. Your pay still goes to your current account. You can send a new request from My details.`
      : `HR couldn't approve your ${d} change. Reason: ${reason}. You can send a new request from My details.`,
  };
}

/** One log line: the outcome word and ids that passed their pattern. Nothing else. */
function log(outcome, d) {
  const t = d?.tenant_id;
  const p = d?.person_id;
  const r = d?.request_id;
  const k = d?.request_type;
  console.log(JSON.stringify({
    level: 'INFO',
    message: outcome,
    tenant_id: TENANT_ID_PATTERN.test(String(t ?? '')) ? t : null,
    person_id: PERSON_ID.test(String(p ?? '')) ? p : null,
    request_id: REQUEST_ID.test(String(r ?? '')) ? r : null,
    request_type: REQUEST_TYPES.includes(k) ? k : null,
  }));
}

/** The one place a marker is written: the claim, SENT and FAILED all go through here. */
const update = (key, set, values, condition) => db.send(new UpdateItemCommand({
  TableName: process.env.CORE_PEOPLE_TABLE,
  Key: marshall(key),
  UpdateExpression: `SET ${set}`,
  ConditionExpression: condition,
  ExpressionAttributeValues: marshall(values),
}));
const answeredByPostmark = (e) => Number.isInteger(e?.statusCode) && e.statusCode >= 400 && e.statusCode <= 499;

export const handler = async (event) => {
  const d = event?.detail ?? {};
  const detailType = event?.['detail-type'];
  const wanted = Object.hasOwn(EVENTS, detailType) ? EVENTS[detailType] : null;
  if (event?.source !== 'naleko.people' || !wanted) return log('WRONG_EVENT', d);
  if (!TENANT_ID_PATTERN.test(String(d.tenant_id ?? '')) || !PERSON_ID.test(String(d.person_id ?? '')) || !REQUEST_ID.test(String(d.request_id ?? '')) || !REQUEST_TYPES.includes(d.request_type)) return log('BAD_EVENT', d);
  const tenant = d.tenant_id;
  const pk = personKey(tenant, d.person_id);
  if (companyOfKey(pk) !== tenant) return log('BAD_EVENT', d);

  const request = await findRequest(db, TABLE, pk, tenant, d.request_id);
  if (!request) return log('REQUEST_NOT_FOUND', d);
  if (request.request_type !== d.request_type || request.request_status !== wanted.status) return log('STATE_MISMATCH', d);

  const got = await db.send(new GetItemCommand({ TableName: process.env.CORE_PEOPLE_TABLE, Key: marshall({ pk, sk: 'PROFILE' }), ConsistentRead: true }));
  const profile = got.Item ? unmarshall(got.Item) : undefined;
  if (!profile || !ownsRow(profile, tenant)) return log('PERSON_NOT_FOUND', d);
  if (!goodEmail(profile.work_email)) return log('NO_EMAIL', d);

  // NH-403: the sender is the company's name. No name: no claim, and the run is tried again.
  const from = senderLine(await companyName(tenant), SENDER);
  if (!from) {
    log('NO_COMPANY_NAME', d);
    throw new CompanyNameMissing();
  }

  // Claim before the send: only one run gets past this line for a message, and a FAILED one may be claimed again.
  const marker = `msg_${wanted.kind}`;
  const key = { pk: request.pk, sk: request.sk };
  try {
    await update(key, `${marker} = :sending, ${marker}_at = :now`, { ':sending': 'SENDING', ':now': new Date().toISOString(), ':t': tenant, ':failed': 'FAILED' }, `tenant_id = :t AND (attribute_not_exists(${marker}) OR ${marker} = :failed)`);
  } catch (e) {
    if (e?.name === 'ConditionalCheckFailedException') return log('ALREADY_SENT', d);
    throw e;
  }

  const w = words(detailType, request.request_type, cleanReason(request.reason));
  const to = MODE === 'EMPLOYEE' ? profile.work_email : TEST_EMAIL;
  let res;
  try {
    res = await mail.sendEmail({ From: from, To: to, Subject: w.subject, TextBody: w.body, HtmlBody: `<p>${escapeHtml(w.body)}</p>`, MessageStream: 'outbound' });
  } catch (e) {
    if (answeredByPostmark(e)) {
      try {
        await update(key, `${marker} = :failed`, { ':failed': 'FAILED', ':sending': 'SENDING', ':t': tenant }, `tenant_id = :t AND ${marker} = :sending`);
      } catch { /* the claim stays; no second email */ }
      log('SEND_FAILED', d);
      throw new Error('SEND_FAILED');
    }
    // No answer, or an answer that says nothing: the email may have gone. The claim stays, so it is never sent again.
    return log('SEND_UNKNOWN', d);
  }
  if (!res?.MessageID) return log('SEND_UNKNOWN', d);
  try {
    await update(key, `${marker} = :sent, ${marker}_at = :now, ${marker}_id = :m`, { ':sent': 'SENT', ':now': new Date().toISOString(), ':m': res.MessageID, ':sending': 'SENDING', ':t': tenant }, `tenant_id = :t AND ${marker} = :sending`);
  } catch {
    return log('MARK_FAILED', d);
  }
  return log('REQUEST_EMAIL_SENT', d);
};
