import { DynamoDBClient, GetItemCommand, UpdateItemCommand } from '@aws-sdk/client-dynamodb';
import { SFNClient, StartExecutionCommand } from '@aws-sdk/client-sfn';
import { Logger } from '@aws-lambda-powertools/logger';
import postmark from 'postmark';
import { hrOnly, json } from '../shared/hr-group.mjs';
import { requireTenant, ownsRow, notFound, legacyCompany } from '../shared/tenant.mjs';
import { refuseWhilePaused } from '../shared/paused.mjs';
import { takeInviteSlot } from '../shared/invite-limit.mjs';
import { issueInvite } from '../shared/invite.mjs';
import { inviteEmail } from '../shared/invite-email.mjs';
import { companyName } from '../shared/company.mjs';
import { senderLine } from '../shared/sender.mjs';
import { isRobotCaller, isRobotEmail } from '../shared/ai-guard.mjs';

const logger = new Logger({ serviceName: 'resendInvite' });
const ddb = new DynamoDBClient();
const sfn = new SFNClient({ region: process.env.AWS_REGION || 'af-south-1' });
let mail;

/** POST /v1/employees/{id}/invite  HR only, no body. */
export const handler = async (event) => {
  const refused = hrOnly(event, 'Only HR can send a new link');
  if (refused) return refused;
  const { tenantId, refusal } = requireTenant(event);
  if (refusal) return refusal;
  const paused = refuseWhilePaused(event);
  if (paused) return paused;
  const claims = event.requestContext.authorizer.jwt.claims;
  const id = String(event.pathParameters?.id ?? '');
  let item;
  try {
    item = (await ddb.send(new GetItemCommand({ TableName: 'employees', Key: { employee_id: { S: id } } }))).Item;
  } catch (e) {
    logger.error('Invite failed', { employeeId: id, error: e?.name ?? 'Error' });
    return json(502, { status: 'failed' });
  }
  if (!item || !ownsRow({ tenant_id: item.tenant_id?.S }, tenantId)) return notFound();
  // NH-396 B: one slot of the day's invitation limit.
  let full;
  try { full = await takeInviteSlot(tenantId); } catch { return json(502, { status: 'failed' }); }
  if (full) return full;
  if (item.stage?.S !== 'INVITED') return json(409, { status: 'not-invited' });
  const employee = Object.fromEntries(Object.entries(item).map(([k, v]) => [k, v.S ?? v.N ?? null]));
  const sentBy = claims['custom:staff_id'] || claims.sub || 'unknown';
  let invite;
  try {
    invite = await issueInvite({ employee, hrPartner: null, sentBy, tenantId });
  } catch (e) {
    logger.error('Invite failed', { employeeId: id, error: e?.name ?? 'Error' });
    return json(e?.name === 'InviteRefused' ? 409 : 502, { status: e?.name === 'InviteRefused' ? 'refused' : 'failed' });
  }
  // NH-289: the sign-in the invite made or reused owns this record, when it has no owner yet. Best effort.
  if (invite.userSub && item.user_sub?.S !== invite.userSub) {
    const legacy = legacyCompany() !== null && tenantId === legacyCompany();
    try {
      await ddb.send(new UpdateItemCommand({
        TableName: 'employees',
        Key: { employee_id: { S: id } },
        UpdateExpression: 'SET user_sub = :sub',
        ConditionExpression: `attribute_exists(employee_id) AND ${legacy ? '(#tenant_id = :tenant_id OR attribute_not_exists(#tenant_id))' : '#tenant_id = :tenant_id'} AND (attribute_not_exists(user_sub) OR user_sub = :sub)`,
        ExpressionAttributeNames: { '#tenant_id': 'tenant_id' },
        ExpressionAttributeValues: { ':sub': { S: invite.userSub }, ':tenant_id': { S: tenantId } },
      }), { abortSignal: AbortSignal.timeout(3000) });
    } catch (e) {
      logger.warn('Owner not recorded', { employeeId: id, error: e?.name ?? 'Error' });
    }
  }
  const sentAt = invite.sentAt;
  const hrName = employee.hr_staff_name || [claims.given_name, claims.family_name].filter(Boolean).join(' ') || claims.email || '';
  let sent = false;
  let skipped;
  if (isRobotEmail(employee.email) || isRobotCaller(claims)) skipped = 'test';
  else {
    // NH-388: the name is the card of the employee row's company (legacy rows: the legacy company's).
    const company = await companyName(item.tenant_id?.S ?? legacyCompany());
    const from = senderLine(company, process.env.POSTMARK_SENDER_EMAIL);
    if (!from) logger.error('Invite failed', { employeeId: id, step: 'email', reason: 'NO_COMPANY_NAME' });
    else try {
      mail ??= new postmark.ServerClient(process.env.POSTMARK_API_TOKEN);
      const m = inviteEmail({ company, firstName: employee.first_name, hrName, link: invite.link, sentAt, expiresAt: invite.expiresAt });
      await mail.sendEmail({ From: from, To: employee.email, Subject: m.subject, HtmlBody: m.html, TextBody: m.text, MessageStream: 'outbound' });
      sent = true;
    } catch (e) {
      logger.error('Invite failed', { employeeId: id, step: 'email', error: e?.name ?? 'Error' });
    }
  }
  if (item.from_recruitment?.M || !item.sfn_execution_arn?.S) {
    // Recruitment hires, and (NH-490) a person whose registration was cut off before their workflow started: the workflow writes its own ARN on the row. Never fails the invite: no retry, error names only in the log.
    const machine = process.env.SFN_STATE_MACHINE_ARN;
    if (!machine) logger.info('Onboarding workflow not started: SFN_STATE_MACHINE_ARN is not set', { employeeId: id });
    else {
      try {
        await sfn.send(
          new StartExecutionCommand({ stateMachineArn: machine, name: `onboarding-${id}`, input: JSON.stringify({ employeeId: id }) }),
          { abortSignal: AbortSignal.timeout(3000) },
        );
      } catch (e) {
        if (e?.name === 'ExecutionAlreadyExists') logger.info('Onboarding workflow already started', { employeeId: id });
        else logger.warn('Onboarding workflow not started', { employeeId: id, error: e?.name ?? 'Error' });
      }
    }
  }
  const showLink = process.env.INVITE_TEST_LINK === 'true' && isRobotEmail(employee.email) && isRobotCaller(claims);
  return json(200, {
    status: 'ok', sentAt, expiresAt: invite.expiresAt, sentTo: employee.email,
    email: { sent, ...(skipped ? { skipped } : {}) },
    ...(showLink ? { invite: { link: invite.link } } : {}),
  });
};
