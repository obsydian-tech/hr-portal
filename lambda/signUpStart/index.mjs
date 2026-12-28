/**
 * NH-396 A: POST /v1/sign-up/start (public, no sign-in). Order: the door, the person check (before any read or write), the form, the
 * per-connection count, whether the address has an account, the codes this hour, the day's email count, the waiting note, one email.
 * Touches only SIGNUP#, SIGNUPIP# and SIGNUPDAY# rows and asks Cognito one thing (AdminGetUser). It never reads or writes a company.
 */
import { randomBytes } from 'node:crypto';
import { DynamoDBClient, GetItemCommand, PutItemCommand, UpdateItemCommand } from '@aws-sdk/client-dynamodb';
import { CognitoIdentityProviderClient, AdminGetUserCommand } from '@aws-sdk/client-cognito-identity-provider';
import { Logger } from '@aws-lambda-powertools/logger';
import postmark from 'postmark';
import { isRobotEmail } from '../shared/ai-guard.mjs';
import { SecretUnreadable, personCheckMode, personPasses } from '../shared/person-check.mjs';
import { alreadyEmail, codeEmail } from '../shared/sign-up-email.mjs';
import { senderLine } from '../shared/sender.mjs';
import {
  CODE_MS, DAY_MS, HOUR_MS, answer, bodyOf, capOf, checkStart, connectionOf, doorOpen, hashCode, need, newCode, newSalt, noteKeyOf, oneOf, sastDay, sha256,
} from '../shared/sign-up.mjs';

// Settings are read when the function starts: a wrong or missing mode stops it here (AC-A4, AC-A14).
const CHECK_MODE = personCheckMode();
const EMAIL_MODE = oneOf('SIGN_UP_EMAIL_MODE', ['TEST_ADDRESS', 'REAL']);
const TABLE = need('TENANTS_TABLE');
const POOL = need('COGNITO_POOL_ID');
const TERMS = need('SIGN_UP_TERMS_VERSION');
const IP_SECRET = need('SIGN_UP_IP_SECRET');

const logger = new Logger({ serviceName: 'signUpStart' });
const db = new DynamoDBClient({});
const cognito = new CognitoIdentityProviderClient({ region: 'af-south-1' });
// One call site for each DynamoDB action, so the permission check can name each once (T-396A.9). UpdateItem goes through this helper;
// the read and the note write stay inline so the check can read their table and key.
const update = (input) => db.send(new UpdateItemCommand(input));
let mail;

const sent = (extra = {}) => answer(202, { status: 'sent', ...extra });
const conditionFailed = (e) => e?.name === 'ConditionalCheckFailedException';
const inSeconds = (ms) => String(Math.floor(ms / 1000));

export const handler = async (event) => {
  if (!doorOpen()) return answer(404, { error: 'Not found' });
  const body = bodyOf(event);
  if (!body) return answer(400, { error: 'BAD_INPUT' });
  try {
    // The person check comes first: nothing is read, written or sent for a failed check.
    let passes;
    try {
      passes = await personPasses(CHECK_MODE, body.check);
    } catch (e) {
      if (!(e instanceof SecretUnreadable)) throw e;
      logger.error('Person check secret unreadable', { errorName: e.errorName });
      return answer(500, { error: 'Something went wrong' });
    }
    if (!passes) return answer(403, { error: 'CHECK_FAILED' });
    const checked = checkStart(body);
    if (checked.field) return answer(400, { error: checked.error ?? 'BAD_INPUT', field: checked.field });
    const v = checked.v;
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    // At most 10 starts an hour per connection. Only the address the request came from counts, never a header; it is kept only as a hash.
    const source = connectionOf(event?.requestContext?.http?.sourceIp ?? '');
    try {
      await update({
        TableName: TABLE,
        Key: { pk: { S: `SIGNUPIP#${sha256(`${IP_SECRET}:${source}`)}#${nowIso.slice(0, 13)}` }, sk: { S: 'COUNT' } },
        UpdateExpression: 'ADD n :one SET expires_at = :exp',
        ConditionExpression: 'attribute_not_exists(n) OR n < :max',
        ExpressionAttributeValues: { ':one': { N: '1' }, ':max': { N: '10' }, ':exp': { N: inSeconds(nowMs + 2 * HOUR_MS) } },
      });
    } catch (e) {
      if (conditionFailed(e)) return answer(429, { error: 'TOO_MANY' });
      throw e;
    }

    // Does the address have an account? The answer to the person is the same either way (D-396.5).
    let known = false;
    try {
      await cognito.send(new AdminGetUserCommand({ UserPoolId: POOL, Username: v.email }));
      known = true;
    } catch (e) {
      if (e?.name !== 'UserNotFoundException') throw e;
    }

    const key = { pk: { S: noteKeyOf(v.email) }, sk: { S: 'PENDING' } };
    const old = (await db.send(new GetItemCommand({ TableName: TABLE, Key: key, ConsistentRead: true }))).Item;
    let tries = Number(old?.tries?.N ?? 0);
    let lockedUntil = old?.locked_until?.S ?? '';
    if (lockedUntil) {
      if (Date.parse(lockedUntil) > nowMs) return sent(); // locked: no new code, and the same answer
      tries = 0; // the lock has ended; this is the only place tries go back to 0
      lockedUntil = '';
    }
    let hourStart = Number(old?.hour_started?.N ?? 0);
    let codes = Number(old?.codes_this_hour?.N ?? 0);
    if (!hourStart || nowMs - hourStart >= HOUR_MS) { hourStart = nowMs; codes = 0; }
    if (codes >= 3) return sent(); // a fourth start in the hour sends nothing

    // The day's sign-up email count (codes and "already" emails together).
    try {
      await update({
        TableName: TABLE,
        Key: { pk: { S: `SIGNUPDAY#${sastDay(nowMs)}` }, sk: { S: 'COUNT' } },
        UpdateExpression: 'ADD emails :one SET expires_at = :exp',
        ConditionExpression: 'attribute_not_exists(emails) OR emails < :cap',
        ExpressionAttributeValues: { ':one': { N: '1' }, ':cap': { N: String(capOf('SIGN_UP_DAILY_EMAILS', 200)) }, ':exp': { N: inSeconds(nowMs + 3 * DAY_MS) } },
      });
    } catch (e) {
      if (conditionFailed(e)) {
        logger.warn('Sign-up cap reached', { cap: 'emails' });
        return answer(503, { error: 'CLOSED_TODAY' });
      }
      throw e;
    }

    // The waiting note. A known address gets a code hash nobody holds. The write only lands if the note is still as it was read, so a
    // try, a lock or a code counted by another request in between is never undone.
    const code = known ? randomBytes(8).toString('hex') : newCode();
    const salt = newSalt();
    const asRead = old
      ? {
          ConditionExpression: `tries = :t0 AND codes_this_hour = :c0 AND ${old.locked_until ? 'locked_until = :l0' : 'attribute_not_exists(locked_until)'}`,
          ExpressionAttributeValues: { ':t0': old.tries ?? { N: '0' }, ':c0': old.codes_this_hour ?? { N: '0' }, ...(old.locked_until ? { ':l0': old.locked_until } : {}) },
        }
      : { ConditionExpression: 'attribute_not_exists(pk)' };
    try {
      await db.send(new PutItemCommand({
        ...asRead,
        TableName: TABLE,
        Item: {
          ...key,
          state: { S: known ? 'KNOWN' : 'CODE' },
          company_name: { S: v.name }, country: { S: v.country }, first_name: { S: v.firstName }, last_name: { S: v.lastName }, email: { S: v.email },
          terms_version: { S: TERMS }, terms_accepted_at: { S: nowIso },
          code_salt: { S: salt }, code_hash: { S: hashCode(salt, code) }, code_expires: { S: new Date(nowMs + CODE_MS).toISOString() },
          tries: { N: String(tries) }, ...(lockedUntil ? { locked_until: { S: lockedUntil } } : {}),
          hour_started: { N: String(hourStart) }, codes_this_hour: { N: String(codes + 1) },
          expires_at: { N: inSeconds(nowMs + DAY_MS) },
          ...(old?.locks_day ? { locks_day: old.locks_day } : {}), ...(old?.locks_today ? { locks_today: old.locks_today } : {}),
        },
      }));
    } catch (e) {
      if (conditionFailed(e)) return sent();
      throw e;
    }

    const m = known ? alreadyEmail({ signInUrl: `${process.env.APP_URL ?? ''}/sign-in` }) : codeEmail({ code });
    if (EMAIL_MODE === 'TEST_ADDRESS' && !isRobotEmail(v.email)) {
      logger.info('Sign-up email held (test address mode)', { result: 'held' });
    } else {
      mail ??= new postmark.ServerClient(need('POSTMARK_API_TOKEN'), { timeout: 10 });
      await mail.sendEmail({ From: senderLine('Naleko People', need('POSTMARK_SENDER_EMAIL')), To: v.email, Subject: m.subject, HtmlBody: m.html, TextBody: m.text, MessageStream: 'outbound' });
    }
    // Dev only: the code in the answer, for a blackhole address in state CODE (D-396.15).
    return sent(process.env.SIGN_UP_TEST_CODE === 'true' && !known && isRobotEmail(v.email) ? { code } : {});
  } catch (e) {
    logger.error('Sign-up start failed', { errorName: e?.name ?? 'Error' });
    return answer(500, { error: 'Something went wrong' });
  }
};
