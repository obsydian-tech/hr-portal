/** NH-528: the only file that talks to Apple (node:http2). */
import http2 from 'node:http2';
import { createPrivateKey, randomUUID, sign } from 'node:crypto';

const ADDRESS = { live: 'https://api.push.apple.com', test: 'https://api.sandbox.push.apple.com' };
const TOPIC = 'com.naleko.peopleMobile';
const PASS_MS = 40 * 60_000;
const EACH_MS = 5_000;
const ALL_MS = 20_000;
let kept = null;

export class KeyMissing extends Error { constructor() { super('The push key is missing or cannot be read'); this.name = 'KeyMissing'; } }
const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');

/** Apple's pass, kept for 40 minutes. `readSecret` gives the secret's text. */
export async function passFrom(readSecret) {
  if (kept && Date.now() - kept.at < PASS_MS) return kept.pass;
  kept = null;
  try {
    const { key_id: kid, team_id: iss, private_key: pem } = JSON.parse(await readSecret());
    if (![kid, iss, pem].every((v) => typeof v === 'string' && v)) throw new Error();
    const at = Date.now();
    const text = `${part({ alg: 'ES256', kid })}.${part({ iss, iat: Math.floor(at / 1000) })}`;
    const key = createPrivateKey(pem);
    if (key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') throw new Error();
    kept = { at, pass: `${text}.${sign('sha256', Buffer.from(text), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}` };
    return kept.pass;
  } catch { throw new KeyMissing(); }
}
export const forgetPass = () => { kept = null; };

const plainReason = (r) => (typeof r === 'string' && /^[A-Za-z]{1,40}$/.test(r) ? r : undefined);

function one(session, phone, pass, body, until) {
  return new Promise((done) => {
    let status; let text = ''; let over = false;
    let stream; let timer;
    const end = (o) => { if (over) return; over = true; clearTimeout(timer); done(o); };
    try {
      stream = session.request({
        ':method': 'POST', ':path': `/3/device/${phone.device_token}`, authorization: `bearer ${pass}`, 'content-type': 'application/json',
        'apns-topic': TOPIC, 'apns-push-type': 'alert', 'apns-priority': '10', 'apns-expiration': String(Math.floor(Date.now() / 1000) + 86_400), 'apns-id': randomUUID(),
      });
    } catch { end({ status: 0 }); return; }
    timer = setTimeout(() => { stream.close(http2.constants.NGHTTP2_CANCEL); end({ status: 0 }); }, Math.max(1, Math.min(EACH_MS, until - performance.now())));
    stream.setEncoding('utf8');
    stream.on('response', (h) => { status = h[':status']; });
    stream.on('data', (d) => { text += d; });
    stream.on('error', () => end({ status: 0 }));
    stream.on('close', () => end({ status: 0 }));
    stream.on('end', () => {
      if (!status) return;
      let said = {};
      try { said = JSON.parse(text) ?? {}; } catch { /* no body */ }
      end({ status, reason: plainReason(said.reason), refusedHere: said.reason === 'BadEnvironmentKeyIdInToken', timestamp: typeof said.timestamp === 'number' ? said.timestamp : undefined });
    });
    stream.end(body);
  });
}

/**
 * Sends one alert to each phone, once. Gives one answer for each phone tried; `refused` when Apple refused the key.
 * `until` is a time on the performance.now() clock, for a caller that shares its time limit with another service (NH-553).
 */
export async function sendAlerts(phones, pass, message, until = performance.now() + ALL_MS) {
  const body = JSON.stringify(message);
  let stop = false; let refused = false;
  const answers = [];
  await Promise.all(Object.keys(ADDRESS).map(async (service) => {
    const mine = phones.filter((p) => p.service === service);
    let session; let stopHere = false;
    const open = () => { if (!session || session.closed || session.destroyed) { session = http2.connect(ADDRESS[service]); session.on('error', () => {}); } return session; };
    const send = async (phone) => {
      if (stop || stopHere || performance.now() >= until) { answers.push({ phone, status: 0 }); return; }
      const a = await one(open(), phone, pass, body, until);
      if (a.status === 403) { refused = true; if (a.refusedHere) stopHere = true; else { stop = true; forgetPass(); } }
      answers.push({ phone, ...a });
    };
    try {
      if (mine.length) await send(mine[0]);
      await Promise.all(mine.slice(1).map(send));
    } finally { session?.destroy(); }
  }));
  return { answers, refused };
}
