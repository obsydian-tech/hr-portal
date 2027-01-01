import { spawn } from 'node:child_process';
import { createHash, createHmac } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { REPO } from '../infra-harness';
import {
  A, ENV as ENV_528, HR, KEY, LAMBDA, MIN, NOW, PEOPLE, WORDS, ago, canon, document, faultsOf, phone, said, source, user, world,
  type Answer as AppleAnswer, type Done as Done528, type Key, type Kind, type Moment, type Row, type Step as Step528, type Tables, type User, type Who,
} from '../nh-528/world';

/**
 * NH-553: Android phones in the stories of NH-528. The people, companies, IDs and iPhones are NH-528's; here are the Android phones, the stand-in Google
 * (stand-in/google.mjs) and the reading of what Google was sent. `tell` checks in every story what NH-528 always checks (faultsOf) and, for Google,
 * `googleFaults`: only the two calls for the pass and the alert, each exactly as spec section 4.3 has it, and nothing private in any of them or in a log.
 */
export const PROJECT = { id: 'naleko-people-dev-4f2a1', number: '553553553553' };
/** Shaped like the credentials AWS gives a function; the signs + / = show whether the signed request is encoded as Google wants it. */
const CREDS = { id: 'ASIATESTONLY553EXMPL', secret: 'made/up+secret+of+nh553/for+the+tests+only', token: 'IQoJb3JpZ2lu+made/up+session+token/nh553//EXAMPLE==' };
export const ENV: Record<string, string> = { ...ENV_528, GOOGLE_PROJECT: `${PROJECT.id}/${PROJECT.number}`, AWS_ACCESS_KEY_ID: CREDS.id, AWS_SECRET_ACCESS_KEY: CREDS.secret, AWS_SESSION_TOKEN: CREDS.token };

const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
/** A made-up Firebase Installation ID: 22 characters, capitals and small letters, always the same for one name. */
export const idOf = (name: string) => `c${createHash('sha256').update(`nh553 android ${name}`).digest('base64url').slice(0, 20)}Q`;
export const androidKey = (id: string) => `PHONE#${sha(`android:${id}`)}`;
/** An Android phone as section 4.1 keeps it. */
export function android(name: string, w: Who, o: Row & { since?: number } = {}): Row {
  const { service: _none, ...row } = phone(name, w, o);
  return { ...row, pk: androidKey(idOf(name)), device_token: idOf(name), platform: 'android', ...Object.fromEntries(Object.entries(o).filter(([k]) => k !== 'since')) };
}
export const hasAndroid = (d: Done, name: string) => d.rows.some((r) => r['pk'] === androidKey(idOf(name)));

export type GoogleAnswer = { status?: number; json?: unknown; raw?: string; delay?: number; hang?: true | 'body'; cut?: true; land?: Tables };
export type GooglePlan = { first?: GoogleAnswer; second?: GoogleAnswer; send?: GoogleAnswer; phones?: Record<string, GoogleAnswer> };
export type Step = Step528 & { google?: GooglePlan };
export type GoogleMoment = Moment & { call: 'first' | 'second' | 'send'; method: string; url: string; clock: number; fid?: string; gave?: string; ended?: number };
export type Done = Done528 & { step: Step };

/** What Google says when it will not take an alert. `code` stands in the details, as Google's FcmError does. */
export const googleNo = (status: number, word: string, code?: string, message = 'google-message-nobody-may-log'): GoogleAnswer => ({
  status, json: { error: { code: status, message, status: word, ...(code ? { details: [{ '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError', errorCode: code }] } : {}) } },
});
export const UNREGISTERED = googleNo(404, 'NOT_FOUND', 'UNREGISTERED');

const PLAYER = join(__dirname, 'play.mjs');
const HOOKS = join(__dirname, '..', 'nh-528', 'stand-in', 'register.mjs');
type Options = { tables?: Tables; users?: User[]; env?: Record<string, string>; secret?: string | null };
/** At most eight stories at the same time, so that a slow machine does not stretch the times that are measured. */
let running = 0; const queue: (() => void)[] = [];
async function turn<T>(job: () => Promise<T>): Promise<T> {
  if (running >= 8) await new Promise<void>((ok) => { queue.push(ok); }); else running += 1;
  try { return await job(); } finally { const next = queue.shift(); if (next) next(); else running -= 1; }
}
/** Plays the steps in one warm process and fails on anything that must never be so. */
export const tell = (steps: Step[], o: Options = {}): Promise<Done[]> => turn(async () => {
  for (const f of ['sendPhoneAlert/index.mjs', 'shared/google-push.mjs', 'shared/phone-push.mjs']) if (!existsSync(join(LAMBDA, f))) throw new Error(`lambda/${f} is not there`);
  const keys: Key[] = [KEY];
  const input = JSON.stringify({ repo: REPO, env: { ...ENV, ...o.env }, now: NOW, tables: o.tables ?? world(), users: o.users ?? PEOPLE.map((p) => user(p)), secret: o.secret === undefined ? KEY.secret : o.secret, steps });
  const child = spawn(process.execPath, ['--no-warnings', '--import', HOOKS, PLAYER], { stdio: ['pipe', 'pipe', 'pipe'] });
  let out = ''; let err = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { err += d; });
  const kill = setTimeout(() => child.kill('SIGKILL'), 75_000);
  child.stdin.end(input);
  await new Promise((ok) => { child.on('close', ok); });
  clearTimeout(kill);
  let answer: { asked: string[]; results: Omit<Done, 'step' | 'keys'>[] };
  try { answer = JSON.parse(out.trim().split('\n').pop()!); } catch { throw new Error(`the player gave no answer: ${err.slice(-1500)} ${out.slice(-500)}`); }
  const done = answer.results.map((r, i) => ({ ...r, step: steps[i]!, keys }));
  const faults = [...done.flatMap((d, i) => faultsOf(d, false, alsoOf(d)).map((f) => `step ${i + 1}: ${f}`)), ...googleFaults(done)];
  const odd = answer.asked.filter((k) => !(k in ENV) && !/^AWS_/.test(k) && new RegExp(`\\b${k.replace(/\W/g, '\\$&')}\\b`).test(source()));
  if (odd.length) faults.push(`settings read that the function does not have: ${odd.join(', ')}`);
  if (faults.length) throw new Error(`What must hold in every case does not:\n${[...new Set(faults)].slice(0, 12).join('\n')}`);
  return done;
});
export const once = async (step: Step | Row, o: Options = {}): Promise<Done> => (await tell([(step as Step).events ? (step as Step) : { events: [step] }], o))[0]!;

// ---------------------------------------------------------------- what a step did

export const google = (d: Done, call?: GoogleMoment['call']) => d.time.filter((m): m is GoogleMoment => (m.what as string) === 'google' && (!call || (m as GoogleMoment).call === call));
/** The installation IDs alerted, sorted; one entry for each request. */
export const androids = (d: Done) => google(d, 'send').map((m) => m.fid!).sort();
export const bearer = (m: Moment) => /^Bearer (\S+)$/.exec(m.headers?.['authorization'] ?? '')?.[1] ?? '';
/** The services the line of the run names as failed. The name of the field is free: a text "apple" or "google" that stands in it as a value. */
export const failedAt = (d: Done) => { const found = new Set<string>(); const walk = (v: unknown): void => { if (v === 'apple' || v === 'google') found.add(v); else if (v && typeof v === 'object') Object.values(v).forEach(walk); }; said(d).forEach((l) => walk(l.raw)); return [...found].sort(); };
export const PASS_CALLS = (d: Done) => [google(d, 'first').length, google(d, 'second').length];
/** HR with one iPhone and one Android phone, and the same for the employee. */
export const both = (w: Who = HR): Row[] => [phone('i', w), android('a', w, { since: 90 * MIN })];
export const docs = (n: number) => Array.from({ length: n }, (_, i) => `doc_177071580010${i}`);
export const documentsOf = (ids: string[]) => ids.map((document_id) => document({ document_id }));
export const again = (name: string, w: Who) => android(name, w, { registered_at: ago(0) });

// ---------------------------------------------------------------- what Google may see

const AUDIENCE = `//iam.googleapis.com/projects/${PROJECT.number}/locations/global/workloadIdentityPools/naleko-aws/providers/dev`;
const FIRST = {
  audience: AUDIENCE, grantType: 'urn:ietf:params:oauth:grant-type:token-exchange', requestedTokenType: 'urn:ietf:params:oauth:token-type:access_token',
  scope: 'https://www.googleapis.com/auth/cloud-platform', subjectTokenType: 'urn:ietf:params:aws:token-type:aws4_request',
};
const URLS = {
  first: 'https://sts.googleapis.com/v1/token',
  second: `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/phone-alerts@${PROJECT.id}.iam.gserviceaccount.com:generateAccessToken`,
  send: `https://fcm.googleapis.com/v1/projects/${PROJECT.id}/messages:send`,
};
const MESSAGING = 'https://www.googleapis.com/auth/firebase.messaging';
const HEADERS = ['accept', 'accept-encoding', 'accept-language', 'authorization', 'content-length', 'content-type', 'user-agent'];
const SIGNED = ['host', 'x-amz-date', 'x-amz-security-token', 'x-goog-cloud-target-resource'];
const jsonOf = (t: unknown): Row | null => { try { const j = JSON.parse(String(t)); return j && typeof j === 'object' && !Array.isArray(j) ? j : null; } catch { return null; } };

/** What is wrong with the signed "who am I" (AWS signature version 4), worked out here from AWS's own rules; empty when nothing is. */
export function signedFaults(subject: unknown, clock: number): string[] {
  if (typeof subject !== 'string' || !/^[\w.~!*'()%-]+$/.test(subject)) return ['it is not URL-encoded'];
  let j: Row | null = null;
  try { j = jsonOf(decodeURIComponent(subject)); } catch { /* below */ }
  if (!j || Object.keys(j).sort().join() !== 'headers,method,url') return [`it holds ${Object.keys(j ?? {})}`];
  const out: string[] = [];
  const host = 'sts.af-south-1.amazonaws.com';
  const query = 'Action=GetCallerIdentity&Version=2011-06-15';
  if (j['method'] !== 'POST' || ![`https://${host}?${query}`, `https://${host}/?${query}`].includes(String(j['url']))) out.push(`${j['method']} ${j['url']}`);
  const list = (Array.isArray(j['headers']) ? j['headers'] : []) as { key?: string; value?: string }[];
  if (list.some((h) => Object.keys(h).sort().join() !== 'key,value')) out.push('a header that is not { key, value }');
  const h = new Map(list.map((x) => [String(x.key).toLowerCase(), String(x.value)]));
  if (h.size !== list.length || [...h.keys()].sort().join() !== ['authorization', ...SIGNED].sort().join()) out.push(`the headers are ${[...h.keys()].sort()}`);
  if (h.get('host') !== host) out.push(`the host is ${h.get('host')}`);
  if (h.get('x-amz-security-token') !== CREDS.token) out.push('not the session token of the role');
  if (h.get('x-goog-cloud-target-resource') !== AUDIENCE) out.push(`the target is ${h.get('x-goog-cloud-target-resource')}`);
  const at = h.get('x-amz-date') ?? '';
  const time = Date.parse(at.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, '$1-$2-$3T$4:$5:$6Z'));
  if (!(Math.abs(time - clock) < 60_000)) out.push(`signed for ${at}, not for now`);
  const scope = `${at.slice(0, 8)}/af-south-1/sts/aws4_request`;
  const m = /^AWS4-HMAC-SHA256 Credential=([^,\s]+),\s*SignedHeaders=([^,\s]+),\s*Signature=([0-9a-f]{64})$/.exec(h.get('authorization') ?? '');
  if (!m) return [...out, 'no signature'];
  if (m[1] !== `${CREDS.id}/${scope}`) out.push(`signed as ${m[1]}`);
  if (m[2] !== SIGNED.join(';')) out.push(`the signed headers are ${m[2]}`);
  const mac = (key: string | Buffer, t: string) => createHmac('sha256', key).update(t, 'utf8').digest();
  const text = `POST\n/\n${query}\n${SIGNED.map((k) => `${k}:${h.get(k)}\n`).join('')}\n${SIGNED.join(';')}\n${sha('')}`;
  const key = mac(mac(mac(mac(`AWS4${CREDS.secret}`, at.slice(0, 8)), 'af-south-1'), 'sts'), 'aws4_request');
  if (mac(key, `AWS4-HMAC-SHA256\n${at}\n${scope}\n${sha(text)}`).toString('hex') !== m[3]) out.push('the signature is not right');
  return out;
}

/** What a log or an error may not hold of Google's side, and the plain reasons Google gave. */
function alsoOf(d: Done): { secrets: [string, string][]; reasons: string[] } {
  const secrets: [string, string][] = [['the AWS credentials', CREDS.id], ['the AWS credentials', CREDS.secret.slice(0, 16)], ['the AWS credentials', CREDS.token.slice(0, 20)], ["Google's words", 'google-message-nobody-may-log'], ["Google's pass", 'nobody-may-log-this'],
    ['the signed request', 'AWS4-HMAC'], ['the signed request', 'GetCallerIdentity']];
  for (const r of d.rows) if (r['platform'] === 'android') for (const t of [String(r['device_token']), String(r['pk']).slice(6)]) secrets.push(['an Android phone', t.slice(0, 10)], ['an Android phone', t.slice(-10)]);
  for (const m of google(d, 'send')) secrets.push(['an Android phone', String(m.fid).slice(0, 10)]);
  for (const m of google(d, 'first')) { const s = /Signature(?:=|%3D)([0-9a-f]{64})/.exec(m.body ?? '')?.[1]; if (s) secrets.push(['the signature', s.slice(0, 16)]); }
  const answers = Object.values({ ...d.step.google?.phones, send: d.step.google?.send });
  const words = answers.flatMap((a) => { const e = (a?.json as any)?.error; return [e?.status, ...[e?.details].flat().map((x: any) => x?.errorCode)]; });
  return { secrets, reasons: words.filter((w): w is string => typeof w === 'string' && /^[A-Z_]{1,40}$/.test(w)) };
}

/** What must hold for every request to Google in a whole story. */
export function googleFaults(story: Done[]): string[] {
  const out: string[] = [];
  const firsts = new Set<string>(); const passes = new Map<string, number>();
  story.forEach((d, i) => {
    const events = d.step.events as Row[];
    const about = new Set(events.map((e) => (e?.['detail'] as Row | undefined)?.['document_id']));
    if (google(d, 'first').length > events.length || google(d, 'second').length > google(d, 'first').length) out.push(`step ${i + 1}: ${PASS_CALLS(d)} calls for a pass in ${events.length} runs`);
    for (const m of google(d)) {
      const say = (what: string) => out.push(`step ${i + 1}: Google, ${m.call}: ${what}`);
      if (m.method !== 'POST' || m.url.replace('%40', '@') !== URLS[m.call]) say(`${m.method} ${m.url}`);
      const extra = Object.keys(m.headers ?? {}).filter((k) => !HEADERS.includes(k));
      if (extra.length) say(`headers the spec does not name: ${extra.join(', ')}`);
      if (!/^application\/json(;\s*charset=utf-8)?$/i.test(m.headers?.['content-type'] ?? '')) say(`content-type ${m.headers?.['content-type']}`);
      const body = jsonOf(m.body) ?? {};
      if (m.call === 'first') {
        if ('authorization' in (m.headers ?? {})) say('an authorization header');
        const { subjectToken, ...rest } = body;
        if (canon(rest) !== canon(FIRST)) say(`the body ${JSON.stringify(rest)}`);
        for (const f of signedFaults(subjectToken, m.clock)) say(`the signed request: ${f}`);
        if (m.gave) firsts.add(m.gave);
      } else if (m.call === 'second') {
        if (!firsts.has(bearer(m))) say("not with the first call's pass");
        const { lifetime, ...rest } = body;
        if (canon(rest) !== canon({ scope: [MESSAGING] }) || ![undefined, '3600s'].includes(lifetime as string)) say(`the body ${m.body}`);
        if (m.gave) passes.set(m.gave, m.clock);
      } else {
        const made = passes.get(bearer(m));
        if (made === undefined) say("not with the second call's pass"); else if (m.clock - made > 41 * MIN) say(`with a pass ${Math.round((m.clock - made) / MIN)} minutes old`);
        const data = ((body['message'] as Row | undefined)?.['data'] ?? {}) as Row;
        const words = WORDS[data['kind'] as Kind];
        const right = words && { message: { fid: m.fid, data: { title: words.title, text: words.body, kind: data['kind'], document_id: data['document_id'] }, android: { priority: 'HIGH', ttl: '86400s', restricted_package_name: 'com.naleko.peopleMobile' } } };
        if (!right || !about.has(data['document_id']) || canon(body) !== canon(right)) say(`the body ${m.body}`);
      }
      const open = `${JSON.stringify({ ...m.headers, authorization: '' })} ${m.call === 'first' ? decodeURIComponent(String(body['subjectToken'] ?? '').replace(/%(?![0-9a-f]{2})/gi, '')) : m.body}`;
      for (const s of ['Lerato', 'Mokoena', '9001015800087', 'blurred', 'Thandeka', 'Client One', 'EMP-0528', A, ...PEOPLE.flatMap((p) => [p.sub, p.email])]) if (open.includes(s)) say(`"${s}" in it`);
    }
  });
  return out;
}
export type { AppleAnswer };
