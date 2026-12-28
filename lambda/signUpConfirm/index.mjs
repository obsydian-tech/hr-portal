/**
 * NH-396 A: POST /v1/sign-up/confirm (public, no sign-in). A right code marks the waiting note CONFIRMED and asks selfSignUpCompany
 * (no web address) to make the company from that stored note. This function touches only SIGNUP# and SIGNUPDAY# rows.
 * NH-441: the try is counted before the code is compared (D-441.6), and the third lock in a South African day lasts until midnight (D-441.7).
 */
import { DynamoDBClient, GetItemCommand, UpdateItemCommand } from '@aws-sdk/client-dynamodb';
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import { Logger } from '@aws-lambda-powertools/logger';
import { DAY_LOCKS, LOCK_MS, MAX_TRIES, answer, bodyOf, doorOpen, hashCode, need, nextSastMidnight, noteKeyOf, sameHash, sastDay } from '../shared/sign-up.mjs';

const TABLE = need('TENANTS_TABLE');
const COMPANY_FUNCTION = process.env.SELF_SIGN_UP_FUNCTION || 'selfSignUpCompany';
const logger = new Logger({ serviceName: 'signUpConfirm' });
const db = new DynamoDBClient({});
const lambda = new LambdaClient({});
// One call site for each DynamoDB action, so the permission check can name each once (T-396A.9). UpdateItem goes through this helper.
const update = (input) => db.send(new UpdateItemCommand(input));

const expired = () => answer(410, { status: 'expired' });
const failed = () => answer(500, { error: 'Something went wrong' });
const locked = () => answer(429, { status: 'locked' });
const conditionFailed = (e) => e?.name === 'ConditionalCheckFailedException';

/** The lock write (D-441.7): counts one lock for the day, under the lock count as `item` holds it. `extra` adds to the condition. */
async function lock(key, item, nowMs, extra = '') {
  const today = sastDay(nowMs);
  const n = (item?.locks_day?.S === today ? Number(item?.locks_today?.N ?? 0) : 0) + 1;
  const until = n >= DAY_LOCKS ? Math.max(nextSastMidnight(nowMs), nowMs + LOCK_MS) : nowMs + LOCK_MS;
  const asRead = item?.locks_today ? 'locks_today = :n0' : 'attribute_not_exists(locks_today)';
  try {
    await update({
      TableName: TABLE, Key: key,
      UpdateExpression: 'SET locked_until = :until, locks_day = :day, locks_today = :n',
      ConditionExpression: `attribute_not_exists(locked_until) AND ${asRead}${extra}`,
      ExpressionAttributeValues: {
        ':until': { S: new Date(until).toISOString() }, ':day': { S: today }, ':n': { N: String(n) },
        ...(item?.locks_today ? { ':n0': item.locks_today } : {}), ...(extra ? { ':max': { N: String(MAX_TRIES) } } : {}),
      },
    });
  } catch (e) {
    if (!conditionFailed(e)) throw e;
  }
}

export const handler = async (event) => {
  if (!doorOpen()) return answer(404, { error: 'Not found' });
  const body = bodyOf(event);
  const exactKeys = body && Object.keys(body).sort().join(',') === 'code,email';
  if (!exactKeys || typeof body.email !== 'string' || typeof body.code !== 'string' || !/^\d{6}$/.test(body.code) || body.email.length > 254) {
    return answer(400, { error: 'BAD_INPUT' });
  }
  try {
    const nowMs = Date.now();
    const key = { pk: { S: noteKeyOf(body.email.trim()) }, sk: { S: 'PENDING' } };
    const note = (await db.send(new GetItemCommand({ TableName: TABLE, Key: key, ConsistentRead: true }))).Item;
    // DynamoDB may remove a note up to about two days late, so the time is checked here.
    if (!note || Number(note.expires_at?.N ?? 0) * 1000 <= nowMs) return expired();

    if (note.locked_until) {
      if (Date.parse(note.locked_until.S) > nowMs) return locked();
      // The lock has ended: tries go back to 0, but only if the lock is still the one read (F-1). Otherwise the count decides.
      try {
        await update({
          TableName: TABLE, Key: key, UpdateExpression: 'SET tries = :zero REMOVE locked_until', ConditionExpression: 'locked_until = :read',
          ExpressionAttributeValues: { ':zero': { N: '0' }, ':read': note.locked_until },
        });
      } catch (e) {
        if (!conditionFailed(e)) throw e;
      }
    }
    if (Date.parse(note.code_expires?.S ?? '') <= nowMs) return expired();
    const state = note.state?.S;
    if (state !== 'CODE' && state !== 'KNOWN') return expired(); // CONFIRMED and USED notes never make a company here

    // Count the try first (D-441.6): only a try that DynamoDB counted under five, with no lock, is compared.
    let counted;
    try {
      counted = (await update({
        TableName: TABLE, Key: key, UpdateExpression: 'ADD tries :one',
        ConditionExpression: 'attribute_not_exists(locked_until) AND (attribute_not_exists(tries) OR tries < :max)',
        ExpressionAttributeValues: { ':one': { N: '1' }, ':max': { N: String(MAX_TRIES) } }, ReturnValues: 'ALL_NEW',
      }))?.Attributes;
    } catch (e) {
      if (!conditionFailed(e)) throw e;
      // A note left at five tries with no lock (its lock write failed) is locked here (F-3).
      await lock(key, note, nowMs, ' AND tries >= :max');
      return locked();
    }
    const tries = Number(counted?.tries?.N ?? 0);

    // A known address has a note too, with a code hash nobody holds: it fails like any wrong code.
    const right = state === 'CODE' && sameHash(hashCode(note.code_salt.S, body.code), note.code_hash.S);
    if (!right) {
      if (tries >= MAX_TRIES) {
        await lock(key, counted, nowMs);
        return locked();
      }
      return answer(400, { status: 'wrong', triesLeft: MAX_TRIES - tries });
    }

    // Confirm only if nobody counted a try or locked the note since this try was counted.
    try {
      await update({
        TableName: TABLE, Key: key, UpdateExpression: 'SET #s = :confirmed, confirmed_at = :at',
        ConditionExpression: '#s = :code AND tries = :tries AND attribute_not_exists(locked_until)',
        ExpressionAttributeNames: { '#s': 'state' },
        ExpressionAttributeValues: { ':confirmed': { S: 'CONFIRMED' }, ':at': { S: new Date(nowMs).toISOString() }, ':code': { S: 'CODE' }, ':tries': { N: String(tries) } },
      });
    } catch (e) {
      if (conditionFailed(e)) return expired();
      throw e;
    }

    // selfSignUpCompany gets the note key and nothing else.
    const res = await lambda.send(new InvokeCommand({ FunctionName: COMPANY_FUNCTION, InvocationType: 'RequestResponse', Payload: JSON.stringify({ noteKey: key.pk.S }) }));
    let out = null;
    try { out = JSON.parse(Buffer.from(res.Payload ?? '').toString('utf8')); } catch { out = null; }
    if (res.FunctionError || !out) throw Object.assign(new Error('The company function failed'), { name: 'CompanyFunctionFailed' });
    if (out.ok && typeof out.token === 'string') return answer(201, { status: 'created', token: out.token });
    if (out.capped) return answer(503, { error: 'CLOSED_TODAY' });
    // The right code proved the mailbox, so its owner may know the address has a sign-in already (W-396.21).
    if (out.refused === 'ADDRESS_IN_USE') return answer(409, { error: 'ADDRESS_IN_USE' });
    return failed();
  } catch (e) {
    logger.error('Sign-up confirm failed', { errorName: e?.name ?? 'Error' });
    return failed();
  }
};
