/**
 * NH-553: the only file that talks to Google (alerts on Android). Only phone-push.mjs uses it.
 *
 * No key file (D-553.1): Google trusts this function's AWS role. We sign AWS's "who am I" request without sending it, Google checks it
 * with AWS and gives a first pass, and that pass gets a second one that can only send messages. Neither pass, the signed request nor
 * the AWS credentials is ever logged, stored or put in an error. The second pass lives in this process's memory for 40 minutes.
 */
import { createHash, createHmac } from 'node:crypto';

const STS = 'https://sts.googleapis.com/v1/token';
const ACCOUNTS = 'https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts';
const MESSAGES = 'https://fcm.googleapis.com/v1/projects';
const APP = 'com.naleko.peopleMobile';
const PASS_MS = 40 * 60_000;
const PASS_CALLS_MS = 5_000; // both calls together
const EACH_MS = 5_000;
const PROJECT = /^([a-z][a-z0-9-]{4,28}[a-z0-9])\/([0-9]+)$/;
const WORD = /^[A-Z_]{1,40}$/;
let kept = null;

/** The project from the one setting, `<project id>/<number>`. null (Android is off) when it is empty or not of that form. */
export function googleProject() {
  const found = PROJECT.exec(process.env.GOOGLE_PROJECT ?? '');
  return found ? { id: found[1], number: found[2] } : null;
}

/** No pass. `refused`: Google said no, so the set-up is wrong. Otherwise Google is down or gave no usable answer. */
export class NoPass extends Error { constructor(refused) { super('No pass from Google'); this.name = 'NoPass'; this.refused = refused; } }

const sha256 = (text) => createHash('sha256').update(text, 'utf8').digest('hex');
const hmac = (key, text) => createHmac('sha256', key).update(text, 'utf8').digest();

/** AWS's GetCallerIdentity, signed (signature version 4) and not sent, in the form Google takes it. */
function signedWhoAmI(target) {
  const { AWS_REGION: region, AWS_ACCESS_KEY_ID: id, AWS_SECRET_ACCESS_KEY: secret, AWS_SESSION_TOKEN: token } = process.env;
  if (![region, id, secret, token].every(Boolean)) throw new NoPass(false);
  const host = `sts.${region}.amazonaws.com`;
  const query = 'Action=GetCallerIdentity&Version=2011-06-15';
  const at = new Date().toISOString().replace(/[-:]|\.\d{3}/g, '');
  // These four and no others: Google refuses a request with a header missing or an extra one signed.
  const headers = [['host', host], ['x-amz-date', at], ['x-amz-security-token', token], ['x-goog-cloud-target-resource', target]];
  const names = headers.map(([k]) => k).join(';');
  const request = `POST\n/\n${query}\n${headers.map(([k, v]) => `${k}:${v}\n`).join('')}\n${names}\n${sha256('')}`;
  const scope = `${at.slice(0, 8)}/${region}/sts/aws4_request`;
  const key = hmac(hmac(hmac(hmac(`AWS4${secret}`, at.slice(0, 8)), region), 'sts'), 'aws4_request');
  const signature = hmac(key, `AWS4-HMAC-SHA256\n${at}\n${scope}\n${sha256(request)}`).toString('hex');
  headers.push(['authorization', `AWS4-HMAC-SHA256 Credential=${id}/${scope}, SignedHeaders=${names}, Signature=${signature}`]);
  return encodeURIComponent(JSON.stringify({ url: `https://${host}?${query}`, method: 'POST', headers: headers.map(([k, value]) => ({ key: k, value })) }));
}

/** One POST of JSON. The time limit covers reading the answer too; a redirect is not followed. */
async function post(url, body, signal, pass) {
  const res = await fetch(url, {
    method: 'POST', redirect: 'error', signal,
    headers: { 'content-type': 'application/json', ...(pass ? { authorization: `Bearer ${pass}` } : {}) }, body: JSON.stringify(body),
  });
  const text = await res.text();
  let said = null;
  try { said = JSON.parse(text); } catch { /* no JSON */ }
  return { status: res.status, said };
}

async function passCall(url, body, signal, field, pass) {
  const { status, said } = await post(url, body, signal, pass);
  if (status !== 200) throw new NoPass([400, 401, 403, 404].includes(status));
  const given = said?.[field];
  if (typeof given !== 'string' || !given) throw new NoPass(false);
  return given;
}

/** The pass for sending messages, kept for 40 minutes from when it was asked for. A failure is not kept. */
export async function googlePass(project) {
  if (kept && Date.now() - kept.at < PASS_MS) return kept.pass;
  kept = null;
  const at = Date.now();
  try {
    const signal = AbortSignal.timeout(PASS_CALLS_MS);
    const audience = `//iam.googleapis.com/projects/${project.number}/locations/global/workloadIdentityPools/naleko-aws/providers/dev`;
    const first = await passCall(STS, {
      audience, grantType: 'urn:ietf:params:oauth:grant-type:token-exchange', requestedTokenType: 'urn:ietf:params:oauth:token-type:access_token',
      scope: 'https://www.googleapis.com/auth/cloud-platform', subjectTokenType: 'urn:ietf:params:aws:token-type:aws4_request', subjectToken: signedWhoAmI(audience),
    }, signal, 'access_token');
    const second = await passCall(
      `${ACCOUNTS}/phone-alerts@${project.id}.iam.gserviceaccount.com:generateAccessToken`,
      { scope: ['https://www.googleapis.com/auth/firebase.messaging'] }, signal, 'accessToken', first,
    );
    kept = { at, pass: second };
    return second;
  } catch (e) {
    throw e instanceof NoPass ? e : new NoPass(false); // nothing of the request or the answer goes further
  }
}

async function one(project, phone, pass, data, until) {
  const message = { fid: phone.device_token, data, android: { priority: 'HIGH', ttl: '86400s', restricted_package_name: APP } };
  try {
    const signal = AbortSignal.timeout(Math.max(1, Math.round(Math.min(EACH_MS, until - performance.now()))));
    const { status, said } = await post(`${MESSAGES}/${project.id}/messages:send`, { message }, signal, pass);
    if (status === 200) return { status };
    const details = Array.isArray(said?.error?.details) ? said.error.details : [];
    const codes = details.map((d) => d?.errorCode).filter((c) => typeof c === 'string');
    const reason = [...codes, said?.error?.status].find((w) => typeof w === 'string' && WORD.test(w));
    const mismatch = status === 403 && codes.includes('SENDER_ID_MISMATCH');
    return { status, reason, gone: status === 404 && codes.includes('UNREGISTERED'), refused: status === 401 || (status === 403 && !mismatch) };
  } catch { return { status: 0 }; } // a cut line or a timeout
}

/**
 * Sends one data message to each Android phone, once, by `until` (on the performance.now() clock). The first phone goes alone, so that
 * a refused pass is not used on the others. Gives one answer for each phone tried; `refused` when Google refused the pass.
 */
export async function sendAndroid(project, phones, pass, data, until) {
  let refused = false;
  const answers = [];
  const send = async (phone) => {
    if (refused || performance.now() >= until) { answers.push({ phone, status: 0 }); return; }
    const answer = await one(project, phone, pass, data, until);
    if (answer.refused) { refused = true; kept = null; }
    answers.push({ phone, ...answer });
  };
  if (phones.length) await send(phones[0]);
  await Promise.all(phones.slice(1).map(send));
  return { answers, refused };
}
