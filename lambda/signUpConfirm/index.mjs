/**
 * NH-396 A: POST /v1/sign-up/confirm (public, no sign-in). A right code marks the waiting note CONFIRMED and asks selfSignUpCompany
 * (no web address) to make the company from that stored note. This function touches only SIGNUP# and SIGNUPDAY# rows.
 */
import { DynamoDBClient, GetItemCommand, UpdateItemCommand } from '@aws-sdk/client-dynamodb';
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import { Logger } from '@aws-lambda-powertools/logger';
import { LOCK_MS, MAX_TRIES, answer, bodyOf, doorOpen, hashCode, need, noteKeyOf, sameHash } from '../shared/sign-up.mjs';

const TABLE = need('TENANTS_TABLE');
const COMPANY_FUNCTION = process.env.SELF_SIGN_UP_FUNCTION || 'selfSignUpCompany';
const logger = new Logger({ serviceName: 'signUpConfirm' });
const db = new DynamoDBClient({});
const lambda = new LambdaClient({});
// One call site for each DynamoDB action, so the permission check can name each once (T-396A.9). UpdateItem goes through this helper.
const update = (input) => db.send(new UpdateItemCommand(input));

const expired = () => answer(410, { status: 'expired' });
const failed = () => answer(500, { error: 'Something went wrong' });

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

    let tries = Number(note.tries?.N ?? 0);
    if (note.locked_until) {
      if (Date.parse(note.locked_until.S) > nowMs) return answer(429, { status: 'locked' });
      tries = 0; // the lock has ended
      await update({ TableName: TABLE, Key: key, UpdateExpression: 'SET tries = :zero REMOVE locked_until', ExpressionAttributeValues: { ':zero': { N: '0' } } });
    }
    if (Date.parse(note.code_expires?.S ?? '') <= nowMs) return expired();
    const state = note.state?.S;
    if (state !== 'CODE' && state !== 'KNOWN') return expired(); // CONFIRMED and USED notes never make a company here

    // A known address has a note too, with a code hash nobody holds: it fails like any wrong code.
    const right = state === 'CODE' && sameHash(hashCode(note.code_salt.S, body.code), note.code_hash.S);
    if (!right) {
      // The try is counted by DynamoDB itself (ADD), so two requests at once never lose one.
      const counted = await update({ TableName: TABLE, Key: key, UpdateExpression: 'ADD tries :one', ExpressionAttributeValues: { ':one': { N: '1' } }, ReturnValues: 'ALL_NEW' });
      tries = Number(counted?.Attributes?.tries?.N ?? tries + 1);
      if (tries >= MAX_TRIES) {
        try {
          await update({
            TableName: TABLE, Key: key, UpdateExpression: 'SET locked_until = :until', ConditionExpression: 'attribute_not_exists(locked_until)',
            ExpressionAttributeValues: { ':until': { S: new Date(nowMs + LOCK_MS).toISOString() } },
          });
        } catch (e) {
          if (e?.name !== 'ConditionalCheckFailedException') throw e;
        }
        return answer(429, { status: 'locked' });
      }
      return answer(400, { status: 'wrong', triesLeft: MAX_TRIES - tries });
    }

    // Confirm only if nobody counted a try or locked the note since it was read.
    try {
      await update({
        TableName: TABLE, Key: key, UpdateExpression: 'SET #s = :confirmed, confirmed_at = :at',
        ConditionExpression: '#s = :code AND tries = :tries AND attribute_not_exists(locked_until)',
        ExpressionAttributeNames: { '#s': 'state' },
        ExpressionAttributeValues: { ':confirmed': { S: 'CONFIRMED' }, ':at': { S: new Date(nowMs).toISOString() }, ':code': { S: 'CODE' }, ':tries': { N: String(tries) } },
      });
    } catch (e) {
      if (e?.name === 'ConditionalCheckFailedException') return expired();
      throw e;
    }

    // selfSignUpCompany gets the note key and nothing else.
    const res = await lambda.send(new InvokeCommand({ FunctionName: COMPANY_FUNCTION, InvocationType: 'RequestResponse', Payload: JSON.stringify({ noteKey: key.pk.S }) }));
    let out = null;
    try { out = JSON.parse(Buffer.from(res.Payload ?? '').toString('utf8')); } catch { out = null; }
    if (res.FunctionError || !out) throw Object.assign(new Error('The company function failed'), { name: 'CompanyFunctionFailed' });
    if (out.ok && typeof out.token === 'string') return answer(201, { status: 'created', token: out.token });
    if (out.capped) return answer(503, { error: 'CLOSED_TODAY' });
    return failed();
  } catch (e) {
    logger.error('Sign-up confirm failed', { errorName: e?.name ?? 'Error' });
    return failed();
  }
};
