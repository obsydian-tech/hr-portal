/**
 * NH-396 A: selfSignUpCompany. No web address and no function URL: only signUpConfirm starts it, with { noteKey } and nothing else.
 * It makes the company from the stored, confirmed waiting note. Nothing in its event names a name, an address or a company.
 */
import { DynamoDBClient, UpdateItemCommand } from '@aws-sdk/client-dynamodb';
import { Logger } from '@aws-lambda-powertools/logger';
import postmark from 'postmark';
import { isRobotEmail } from '../shared/ai-guard.mjs';
import { CompanyRefused, createSelfSignUpCompany, issueFirstLink } from '../shared/create-company.mjs';
import { noticeEmail } from '../shared/sign-up-notice.mjs';
import { DAY_MS, capOf, need, oneOf, sastDay } from '../shared/sign-up.mjs';

const NOTICE_MODE = oneOf('SIGN_UP_NOTICE_MODE', ['TEST_ADDRESS', 'NALEKO']);
const TABLE = need('TENANTS_TABLE');
const NOTICE_TEST_ADDRESS = 'sign-up-notice-test@blackhole.postmarkapp.com';
const CONFIRMED_FOR_MS = 5 * 60 * 1000;
const logger = new Logger({ serviceName: 'selfSignUpCompany' });
const db = new DynamoDBClient({});
// One call site for each DynamoDB action, so the permission check can name each once (T-396A.9).
const update = (input) => db.send(new UpdateItemCommand(input));
let mail;

const plainOf = (item) => Object.fromEntries(Object.entries(item).map(([k, v]) => [k, v.S ?? v.N]));

export const handler = async (event) => {
  const keys = event && typeof event === 'object' ? Object.keys(event) : [];
  if (keys.length !== 1 || keys[0] !== 'noteKey' || typeof event.noteKey !== 'string' || !/^SIGNUP#[0-9a-f]{64}$/.test(event.noteKey)) {
    return { ok: false, refused: 'BAD_INPUT' };
  }
  const key = { pk: { S: event.noteKey }, sk: { S: 'PENDING' } };
  try {
    const nowMs = Date.now();
    // 1. Claim the note: CONFIRMED to USED, only if it was confirmed under 5 minutes ago. A second call finds USED and stops.
    let claimed;
    try {
      claimed = await update({
        TableName: TABLE, Key: key, UpdateExpression: 'SET #s = :used', ConditionExpression: '#s = :confirmed AND confirmed_at > :cutoff',
        ExpressionAttributeNames: { '#s': 'state' }, ReturnValues: 'ALL_OLD',
        ExpressionAttributeValues: { ':used': { S: 'USED' }, ':confirmed': { S: 'CONFIRMED' }, ':cutoff': { S: new Date(nowMs - CONFIRMED_FOR_MS).toISOString() } },
      });
    } catch (e) {
      if (e?.name === 'ConditionalCheckFailedException') return { ok: false, refused: 'NOT_CONFIRMED' };
      throw e;
    }
    if (!claimed.Attributes) return { ok: false, refused: 'NOT_CONFIRMED' };
    const note = plainOf(claimed.Attributes);

    // 2. The day's company count.
    try {
      await update({
        TableName: TABLE, Key: { pk: { S: `SIGNUPDAY#${sastDay(nowMs)}` }, sk: { S: 'COUNT' } },
        UpdateExpression: 'ADD companies :one SET expires_at = :exp', ConditionExpression: 'attribute_not_exists(companies) OR companies < :cap',
        ExpressionAttributeValues: { ':one': { N: '1' }, ':cap': { N: String(capOf('SIGN_UP_DAILY_COMPANIES', 20)) }, ':exp': { N: String(Math.floor((nowMs + 3 * DAY_MS) / 1000)) } },
      });
    } catch (e) {
      if (e?.name === 'ConditionalCheckFailedException') {
        logger.warn('Sign-up cap reached', { cap: 'companies' });
        return { ok: false, capped: true };
      }
      throw e;
    }

    // 3. The company, from the note only. A failure inside leaves nothing (the shared piece removes the sign-in it made).
    const made = await createSelfSignUpCompany(note);
    // 4. The first Administrator's link, with no email. A failure here leaves a company without a link; Naleko's --resend sends one.
    const token = await issueFirstLink({ tenantId: made.tenantId, sub: made.adminSub, email: note.email, firstName: note.first_name });
    logger.info('Company created', { tenantId: made.tenantId, result: 'created' });

    // 5. Naleko is told. A failed notice is logged (an alarm counts it) and never undoes the company.
    try {
      const m = noticeEmail({
        company: note.company_name, country: note.country, adminName: `${note.first_name} ${note.last_name}`, adminEmail: note.email, tenantId: made.tenantId, at: new Date(nowMs).toISOString(),
      });
      const to = NOTICE_MODE === 'NALEKO' ? need('SIGN_UP_NOTICE_EMAIL') : NOTICE_TEST_ADDRESS;
      if (NOTICE_MODE === 'NALEKO' || isRobotEmail(to)) {
        mail ??= new postmark.ServerClient(need('POSTMARK_API_TOKEN'), { timeout: 5 });
        await mail.sendEmail({ From: need('POSTMARK_SENDER_EMAIL'), To: to, Subject: m.subject, HtmlBody: m.html, TextBody: m.text, MessageStream: 'outbound' });
      }
    } catch (e) {
      logger.error('Sign-up notice failed', { tenantId: made.tenantId, errorName: e?.name ?? 'Error' });
    }
    return { ok: true, token };
  } catch (e) {
    if (e instanceof CompanyRefused) return { ok: false, refused: e.code };
    logger.error('Self sign-up company failed', { errorName: e?.name ?? 'Error' });
    return { ok: false, failed: true };
  }
};
