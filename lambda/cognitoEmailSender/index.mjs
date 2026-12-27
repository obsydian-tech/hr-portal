// ONB-24: Cognito custom email sender. Sends the forgot-password code by Postmark.
import { KmsKeyringNode, buildClient, CommitmentPolicy } from '@aws-crypto/client-node';
import { DynamoDBClient, PutItemCommand } from '@aws-sdk/client-dynamodb';
import { Logger } from '@aws-lambda-powertools/logger';
import { Metrics, MetricUnit } from '@aws-lambda-powertools/metrics';
import postmark from 'postmark';
import { companyName } from '../shared/company.mjs';
import { companyOfSignIn } from '../shared/membership.mjs';
import { senderLine } from '../shared/sender.mjs';

const logger = new Logger({ serviceName: 'cognitoEmailSender' });
const metrics = new Metrics({ namespace: 'Naleko', serviceName: 'cognitoEmailSender' });
const { decrypt } = buildClient(CommitmentPolicy.REQUIRE_ENCRYPT_ALLOW_DECRYPT);
const keyring = new KmsKeyringNode({ keyIds: [process.env.KMS_KEY_ARN] });
const dynamo = new DynamoDBClient({});
const BLACKHOLE = /@blackhole\.postmarkapp\.com$/i;

// NH-403: the whole company lookup has this long. The code goes out either way.
const LOOKUP_MS = 2000;
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The one company this sign-in is a member of, by name, or '' (no row, several rows, no name, a failed or slow read). Never throws. */
async function findCompany(sub) {
  if (!sub) return '';
  const look = async () => {
    const id = await companyOfSignIn(sub);
    return id ? companyName(id) : '';
  };
  let timer;
  try {
    return await Promise.race([look(), new Promise((resolve) => { timer = setTimeout(resolve, LOOKUP_MS, ''); })]);
  } catch (e) {
    logger.warn('Company not found for the code email', { sub, error: e?.name ?? 'Error' });
    return '';
  } finally {
    clearTimeout(timer);
  }
}

/** W-388.5 and W-388.6, or W-388.10 when there is no company. A company with no sender name counts as none. */
function words(company, code) {
  const address = process.env.POSTMARK_SENDER_EMAIL;
  const from = senderLine(company, address);
  const named = from ? `${company} ` : '';
  const last = 'If you did not ask for this, ignore this email. Your password has not changed.';
  return {
    From: from || address,
    Subject: from ? `Your ${company} code` : 'Your password reset code',
    TextBody: `Your code to reset your ${named}password is ${code}. It works for 1 hour. ${last}`,
    HtmlBody: `<p>Your code to reset your ${esc(named)}password is <strong>${code}</strong>.</p><p>It works for 1 hour.</p><p>${last}</p>`,
  };
}

export const handler = async (event) => {
  const source = event.triggerSource;
  const sub = event.request?.userAttributes?.sub;
  logger.info('Custom email sender', { triggerSource: source, sub });
  if (source !== 'CustomEmailSender_ForgotPassword') return;
  const email = event.request.userAttributes.email;
  let code;
  let subject;
  try {
    const { plaintext } = await decrypt(keyring, Buffer.from(event.request.code, 'base64'));
    code = Buffer.from(plaintext).toString('utf8');
    const client = new postmark.ServerClient(process.env.POSTMARK_API_TOKEN);
    const w = words(await findCompany(sub), code);
    subject = w.Subject;
    const r = await client.sendEmail({ ...w, To: email, Tag: 'password-reset', MessageStream: 'outbound' });
    logger.info('Reset email sent', { sub, messageId: r.MessageID });
  } catch (e) {
    logger.error('Reset email failed', { sub, error: e?.code ?? e?.name ?? 'Error' });
    metrics.addMetric('ResetEmailFailed', MetricUnit.Count, 1);
    metrics.publishStoredMetrics();
    throw new Error('Reset email failed');
  }
  if (process.env.RESET_TEST_SINK_TABLE && BLACKHOLE.test(email)) {
    await dynamo.send(new PutItemCommand({
      TableName: process.env.RESET_TEST_SINK_TABLE,
      Item: { email: { S: email }, code: { S: code }, subject: { S: subject }, expiresAt: { N: String(Math.floor(Date.now() / 1000) + 900) } },
    }));
  }
};
