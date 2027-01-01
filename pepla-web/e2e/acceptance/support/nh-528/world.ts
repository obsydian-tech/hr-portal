import { spawn } from 'node:child_process';
import { createHash, createPublicKey, generateKeyPairSync, verify } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO } from '../infra-harness';

/**
 * NH-528: the people, companies, IDs and phones of the tests, and the reading of what the function did. Everybody is invented; the push key is made
 * new for each run. `tell` plays a story against the real function and, for every step, checks what must hold in every case (`faultsOf`): only
 * the fixed words to Apple with the right headers and a pass that verifies, nothing private in a log or a thrown error, one line per run, no
 * other way out, nothing left open.
 */
export const LAMBDA = join(REPO, 'lambda');
export const NOW = '2027-02-10T09:30:00.000Z';
export const SEC = 1000;
export const MIN = 60 * SEC;
export const DAY = 24 * 60 * MIN;
export const A = 'ten_01jnh528a0000000000000000a';
export const B = 'ten_01jnh528b0000000000000000b';
export const ENV: Record<string, string> = {
  EMPLOYEES_TABLE: 'test-employees', DOCUMENTS_TABLE: 'test-documents', TENANTS_TABLE: 'test-tenants', PHONES_TABLE: 'test-phones',
  COGNITO_POOL_ID: 'af-south-1_test528', LEGACY_TENANT_ID: '', PUSH_KEY_SECRET: 'naleko/phones/apple-push-key',
  GOOGLE_PROJECT: '', // nh-528.3: Android is off in every story of NH-528; support/nh-553 switches it on
};
const ROBOT = '@blackhole.postmarkapp.com';

export type Row = Record<string, unknown>;
export type Tables = Partial<Record<'employees' | 'documents' | 'tenants' | 'phones', Row[]>>;
export type Who = { sub: string; email: string; company: string };
export type User = { sub: string; email: string; enabled?: boolean; status?: string; verified?: boolean | null; finds?: string[]; says?: string };
const sub = (n: number) => `5280000${n}-aaaa-4bbb-8ccc-00000000052${n}`;
export const HR: Who = { sub: sub(1), email: 'thandeka.hr@client-one.example', company: A };
export const HR2: Who = { sub: sub(2), email: 'pieter.hr@client-one.example', company: A };
export const EMP: Who = { sub: sub(3), email: 'lerato.mokoena@home.example', company: A };
export const EMP2: Who = { sub: sub(4), email: 'sipho.dube@home.example', company: A };
export const HR_B: Who = { sub: sub(5), email: 'hr@client-two.example', company: B };
export const EMP_B: Who = { sub: sub(6), email: 'anna.botha@home.example', company: B };
export const PEOPLE = [HR, HR2, EMP, EMP2, HR_B, EMP_B];
export const robot = (w: Who): Who => ({ ...w, email: `e2e-${w.sub.slice(0, 8)}${ROBOT}` });

/** Planted in the event and the rows; none of it may leave. */
const REASON = 'The photo is blurred, Lerato must take it again';
const PLANTED = ['Lerato', 'Mokoena', '9001015800087', REASON, 'Thandeka Zulu', 'Client One', 'EMP-0528'];

export const DOC = 'doc_1770715800000';
export const E1 = 'EMP-0528-1';
export const E2 = 'EMP-0528-2';
export const EB = 'EMP-0528-9';
export const employee = (id = E1, o: Row = {}): Row => ({ employee_id: id, tenant_id: A, email: EMP.email, user_sub: EMP.sub, hr_staff_email: HR.email, first_name: 'Lerato', last_name: 'Mokoena', id_number: '9001015800087', stage: 'DOCUMENTS', ...o });
export const document = (o: Row = {}): Row => ({ employee_id: E1, document_id: DOC, tenant_id: A, document_type: 'NATIONAL_ID', ocr_status: 'MANUAL_REVIEW', id_number: '9001015800087', full_name: 'Lerato Mokoena', ...o });
export const DECIDED = '2027-02-10T09:29:58.123Z';
export const decided = (decision: string, o: Row = {}): Row => document({ ocr_status: decision, hr_reviewed_at: DECIDED, notes: REASON, hr_decided_by: HR.email, ...o });
export const card = (id: string, o: Row = {}): Row => ({ pk: `TENANT#${id}`, sk: 'PROFILE', tenant_id: id, name: 'Client One', status: 'ACTIVE', modules: ['onboarding'], ...o });
export const member = (w: { sub: string }, company: string): Row => ({ pk: `USER#${w.sub}`, sk: `TENANT#${company}`, tenant_id: company });
export const user = (w: Who, o: Partial<User> = {}): User => ({ sub: w.sub, email: w.email, ...o });

const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
/** A made-up phone token: 64 hex characters, always the same for one name. */
export const tokenOf = (name: string) => sha(`nh528 phone ${name}`);
export const phoneKey = (name: string) => `PHONE#${sha(tokenOf(name))}`;
export const ago = (ms: number) => new Date(Date.parse(NOW) - ms).toISOString();
/** A phone as NH-527 keeps it. `since`: how long ago it was registered (ms). */
export function phone(name: string, w: Who, { since = 60 * MIN, ...o }: Row & { since?: number } = {}): Row {
  const registered = ago(since);
  return {
    pk: phoneKey(name), tenant_id: w.company, user_id: w.sub, person_key: `TENANT#${w.company}#SIGNIN#${w.sub}`, device_token: tokenOf(name), platform: 'ios', service: 'live',
    registered_at: registered, signed_in_at: Math.floor(Date.parse(registered) / 1000), expires_at: Math.floor(Date.parse(registered) / 1000) + 30 * 86_400, ...o,
  };
}
export const alertKey = (type: string, company: string, employeeId: string, documentId = DOC) => `ALERT#${sha(JSON.stringify([type, company, employeeId, documentId]))}`;

/** Company A with HR and an employee, company B with its own; one phone for everybody unless other phones are given. */
export const world = (o: Tables = {}): Tables => ({
  employees: [employee(), employee(E2, { user_sub: EMP2.sub, email: EMP2.email }), employee(EB, { tenant_id: B, user_sub: EMP_B.sub, email: EMP_B.email, hr_staff_email: HR_B.email })],
  documents: [document()],
  tenants: [card(A), card(B), ...PEOPLE.map((p) => member(p, p.company))],
  phones: PEOPLE.map((p) => phone(p.email, p)),
  ...o,
});
/** The phone each person has in `world()`. */
export const own = (w: Who) => tokenOf(w.email);

let count = 0;
const event = (type: string, detail: Row, o: Row = {}): Row => ({
  version: '0', id: `00000528-0000-4000-8000-${String(++count).padStart(12, '0')}`, 'detail-type': type, source: 'naleko.onboarding', account: '000000000000', time: NOW, region: 'af-south-1', resources: [],
  detail: { employee_id: E1, document_id: DOC, tenant_id: A, employee_name: 'Lerato Mokoena', id_number: '9001015800087', hr_email: HR.email, ...detail }, ...o,
});
export const waiting = (detail: Row = {}, o: Row = {}) => event('document.waiting', { document_type: 'NATIONAL_ID', actor: 'AI', ...detail }, o);
export const reviewed = (decision: unknown, detail: Row = {}, o: Row = {}) => event('document.reviewed', { decision, notes: REASON, decided_by: HR.email, decided_by_name: 'Thandeka Zulu', decided_at: DECIDED, actor: 'HUMAN', ...detail }, o);
/** The three kinds of news: the event, the document's row that goes with it, and who is told. */
export const NEWS = {
  id_waiting: { event: (d: Row = {}, o: Row = {}) => waiting(d, o), row: (o: Row = {}) => document(o), to: HR, other: EMP, type: 'document.waiting' },
  id_sent_back: { event: (d: Row = {}, o: Row = {}) => reviewed('FAILED', d, o), row: (o: Row = {}) => decided('FAILED', o), to: EMP, other: HR, type: 'document.reviewed' },
  id_accepted: { event: (d: Row = {}, o: Row = {}) => reviewed('PASSED', d, o), row: (o: Row = {}) => decided('PASSED', o), to: EMP, other: HR, type: 'document.reviewed' },
} as const;
export type Kind = keyof typeof NEWS;
export const KINDS = Object.keys(NEWS) as Kind[];
/** Spec section 4, word for word. */
export const WORDS: Record<Kind, { title: string; body: string }> = {
  id_waiting: { title: 'An ID needs checking', body: 'Open Naleko People to check it.' },
  id_sent_back: { title: 'New ID photo needed', body: 'Open the app to see why.' },
  id_accepted: { title: 'Your ID is accepted', body: 'Open Naleko People to see your documents.' },
};

export type Key = { id: string; team: string; pem: string; secret: string; open: ReturnType<typeof createPublicKey> };
export function makeKey(id = 'KEYID52801', team = 'TEAMID5281'): Key {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  return { id, team, pem, open: publicKey, secret: JSON.stringify({ key_id: id, team_id: team, private_key: pem }) };
}
export const KEY = makeKey();

export type Answer = { status?: number; reason?: string; timestamp?: unknown; raw?: string; delay?: number; hang?: boolean; cut?: 'line' | 'stream'; land?: Tables };
export type Step = {
  events: unknown[]; copies?: boolean; shift?: number; put?: Tables; remove?: Tables; old?: Tables; secret?: string | null; users?: User[];
  fail?: { op: string; table?: string } | { op: string; table?: string }[]; apple?: Record<string, Answer>; normal?: Answer;
};
export type Moment = {
  n: number; at: number; done?: number; what: 'aws' | 'connect' | 'request' | 'answer' | 'dropped' | 'outside'; service?: string; op?: string; table?: string; input?: any; error?: string;
  side?: 'live' | 'test' | null; origin?: string; openNow?: number; unsafe?: string[]; headers?: Record<string, string>; token?: string; body?: string; status?: unknown; to?: string; connection?: number;
};
export type Done = {
  at: number; took: number; runs: { value?: unknown; threw?: { name: string; text: string; said: string } }[]; time: Moment[]; lines: { level: string; text: string }[];
  open: string[]; late: string[]; loose: string[]; rows: Row[]; step: Step; keys: Key[];
};
export type Told = { there: boolean; asked: string[]; steps: Done[] };

const PLAYER = join(__dirname, 'play.mjs');
const HOOKS = join(__dirname, 'stand-in', 'register.mjs');
/** Plays the steps in one warm process and fails on anything that must never be so. */
export async function tell(steps: Step[], o: { tables?: Tables; users?: User[]; env?: Record<string, string>; keys?: Key[]; secret?: string | null; /** The function may stop before its first line. */ silent?: boolean } = {}): Promise<Told> {
  if (!existsSync(join(LAMBDA, 'sendPhoneAlert', 'index.mjs'))) throw new Error('lambda/sendPhoneAlert/index.mjs is not there');
  const keys = o.keys ?? [KEY];
  const input = JSON.stringify({ repo: REPO, env: { ...ENV, ...o.env }, now: NOW, tables: o.tables ?? world(), users: o.users ?? PEOPLE.map((p) => user(p)), secret: o.secret === undefined ? keys[0]!.secret : o.secret, steps });
  const child = spawn(process.execPath, ['--no-warnings', '--import', HOOKS, PLAYER], { stdio: ['pipe', 'pipe', 'pipe'] });
  let out = ''; let err = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { err += d; });
  const kill = setTimeout(() => child.kill('SIGKILL'), 75_000);
  child.stdin.end(input);
  await new Promise((ok) => { child.on('close', ok); });
  clearTimeout(kill);
  let said: { there: boolean; asked: string[]; results: Omit<Done, 'step' | 'keys'>[] };
  try { said = JSON.parse(out.trim().split('\n').pop()!); } catch { throw new Error(`the player gave no answer: ${err.slice(-1500)} ${out.slice(-500)}`); }
  const done = said.results.map((r, i) => ({ ...r, step: steps[i]!, keys }));
  const faults = done.flatMap((d, i) => faultsOf(d, o.silent).map((f) => `step ${i + 1}: ${f}`));
  // Node itself reads settings of its own; only names that stand in our code count.
  const code = source();
  const odd = said.asked.filter((k) => !(k in ENV) && !/^AWS_/.test(k) && new RegExp(`\\b${k.replace(/\W/g, '\\$&')}\\b`).test(code));
  if (odd.length) faults.push(`settings read that the function does not have: ${odd.join(', ')}`);
  if (faults.length) throw new Error(`What must hold in every case does not:\n${[...new Set(faults)].slice(0, 12).join('\n')}`);
  return { there: said.there, asked: said.asked, steps: done };
}
export const once = async (step: Step | unknown, o: Parameters<typeof tell>[1] = {}): Promise<Done> => (await tell([(step as Step).events ? (step as Step) : { events: [step] }], o)).steps[0]!;

// ---------------------------------------------------------------- what a step did

export const requests = (d: Done) => d.time.filter((m) => m.what === 'request');
export const connects = (d: Done) => d.time.filter((m) => m.what === 'connect');
export const aws = (d: Done, op?: string, table?: string) => d.time.filter((m) => m.what === 'aws' && (!op || m.op === op) && (!table || m.table === table));
/** The tokens alerted, sorted; one entry for each request. */
export const alerted = (d: Done) => requests(d).map((r) => r.token!).sort();
export const kindsSent = (d: Done) => [...new Set(requests(d).map((r) => (JSON.parse(r.body || '{}') as Row)['kind']))];
export const marks = (d: Done) => d.rows.filter((r) => String(r['pk']).startsWith('ALERT#'));
export const has = (d: Done, name: string) => d.rows.some((r) => r['pk'] === phoneKey(name));
const jsonOf = (t: string): Row | null => { try { const j = JSON.parse(t); return j && typeof j === 'object' && !Array.isArray(j) ? j : null; } catch { return null; } };
export type Line = { result: unknown; reason: unknown; kind: unknown; found: number; sent: number; gone: number; failed: number; raw: Row };
/** The `phone_alert` line of each run. */
export const said = (d: Done): Line[] => d.lines.map((l) => jsonOf(l.text)).filter((j): j is Row => j?.['event'] === 'phone_alert').map((raw) => {
  const n = (k: string) => Number(raw[k] ?? 0);
  return { result: raw['result'], reason: raw['reason'], kind: raw['kind'], found: n('found'), sent: n('sent'), gone: n('gone'), failed: n('failed'), raw };
});
export const result = (d: Done) => said(d).map((l) => (l.result === 'SKIPPED' ? `SKIPPED ${l.reason}` : l.result)).join(', ');
export const passOf = (m: Moment) => String(m.headers?.['authorization'] ?? '').replace(/^bearer /i, '');
export const claimsOf = (pass: string): { head: Row; body: Row } => { const [h, b] = pass.split('.'); return { head: jsonOf(Buffer.from(h ?? '', 'base64url').toString()) ?? {}, body: jsonOf(Buffer.from(b ?? '', 'base64url').toString()) ?? {} }; };

const HEADERS = new Set([':method', ':path', ':scheme', ':authority', 'host', 'authorization', 'content-type', 'content-length', 'user-agent', 'accept', 'apns-topic', 'apns-push-type', 'apns-priority', 'apns-expiration', 'apns-id']);
const HOST = { live: 'api.push.apple.com', test: 'api.sandbox.push.apple.com' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RESULTS = ['SENT', 'NOT_SENT', 'NO_PHONE', 'TEST_LOGIN', 'ALREADY', 'KEY_MISSING', 'KEY_REFUSED', 'ERROR', 'SKIPPED'];
const REASONS = ['event', 'company', 'employee', 'document', 'no_hr', 'no_sign_in', 'sign_in_off', 'other_company'];
/** The function's own fixed texts: a string in a log line may be one of these. */
const SOURCES = ['sendPhoneAlert/index.mjs', 'shared/apple-push.mjs', 'shared/phone-push.mjs', 'shared/google-push.mjs', 'shared/modules.mjs'];
export const source = () => SOURCES.map((f) => join(LAMBDA, f)).filter(existsSync).map((f) => readFileSync(f, 'utf8')).join('\n');

/** Everything private that was about in a step. */
function secretsOf(d: Done): [string, string][] {
  const out: [string, string][] = PLANTED.filter((p) => p !== 'EMP-0528').map((p) => ['something planted', p]);
  for (const p of PEOPLE) out.push(['an address', p.email], ['a sub', p.sub]);
  out.push(['an address', '@'], ['an employee number', 'EMP-0528'], ['an AWS message', 'aws-message-nobody-may-log'], ['an AWS message', 'arn:aws']);
  for (const k of d.keys) out.push(['the key', k.pem.split('\n')[1]!], ['the key', 'PRIVATE KEY'], ['the key ID', k.id], ['the team ID', k.team]);
  for (const r of requests(d)) { const parts = passOf(r).split('.'); out.push(["Apple's pass", parts[2] || 'no pass'], ["Apple's pass", parts[1] || 'no pass']); }
  const tokens = new Set([...d.rows.map((r) => r['device_token']), ...requests(d).map((r) => r.token)].filter((t): t is string => typeof t === 'string'));
  for (const t of tokens) for (const s of [t, sha(t)]) out.push(['a phone', s.slice(0, 12)], ['a phone', s.slice(-12)]);
  for (const w of Object.values(WORDS)) out.push(['the words', w.title], ['the words', w.body]);
  return out;
}
/** The names of all fields, at any depth: a private detail may not stand there either. */
const fieldsOf = (v: unknown): string[] => (v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => [...(Array.isArray(v) ? [] : [k]), ...fieldsOf(x)]) : []);
const strings = (v: unknown, key = ''): [string, string][] => (typeof v === 'string' ? [[key, v]] : v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => strings(x, Array.isArray(v) ? key : k)) : []);

/** What must hold in every step of every story. `also` (NH-553): more that is private, and the plain reasons another service gave. */
export function faultsOf(d: Done, silent = false, also: { secrets?: [string, string][]; reasons?: string[] } = {}): string[] {
  const out: string[] = [];
  const secrets = [...secretsOf(d), ...(also.secrets ?? [])];
  const events = d.step.events as Row[];
  const detail = (k: string) => new Set(events.map((e) => (e?.['detail'] as Row | undefined)?.[k]));
  const docs = detail('document_id');
  const companies = detail('tenant_id');

  // To Apple.
  for (const m of d.time.filter((x) => x.what === 'outside')) out.push(`another way out: ${m.to}`);
  for (const c of connects(d)) {
    if (!c.side) out.push(`a connection to ${c.origin}`);
    if (c.openNow) out.push(`a second connection open to the ${c.side} address`);
    if (c.unsafe?.length) out.push(`a connection with changed safety settings: ${c.unsafe.join(', ')}`);
  }
  if (d.open.length) out.push(`connections left open: ${d.open.join(', ')}`);
  if (d.late.length) out.push(`work that went on after the answer: ${d.late.join(', ')}`);
  if (d.loose.length) out.push(`an error nobody caught: ${d.loose.join(', ')}`);
  const ids = new Set<string>();
  for (const r of requests(d)) {
    const h = r.headers!;
    const say = (what: string) => out.push(`a request to Apple: ${what}`);
    const extra = Object.keys(h).filter((k) => !HEADERS.has(k));
    if (extra.length) say(`headers the spec does not name: ${extra.join(', ')}`);
    if (h[':method'] !== 'POST' || !/^\/3\/device\/[0-9a-f]{64}$/.test(h[':path'] ?? '')) say(`${h[':method']} ${h[':path']}`);
    if (!/^127\.0\.0\.1:/.test(h[':authority'] ?? '127.0.0.1:') && h[':authority'] !== HOST[r.side!]) say(`authority ${h[':authority']}`);
    const fixed = { 'apns-topic': 'com.naleko.peopleMobile', 'apns-push-type': 'alert', 'apns-priority': '10' };
    for (const [k, v] of Object.entries(fixed)) if (h[k] !== v) say(`${k} is ${h[k]}`);
    if (Math.abs(Number(h['apns-expiration']) - (d.at / 1000 + 86_400)) > 60 || !/^\d+$/.test(h['apns-expiration'] ?? '')) say(`apns-expiration is ${h['apns-expiration']}, not a day from now`);
    if (!UUID.test(h['apns-id'] ?? '') || ids.has(h['apns-id']!)) say(`apns-id is ${h['apns-id']}, not a new UUID`);
    ids.add(h['apns-id']!);
    if (!/^bearer \S+$/.test(h['authorization'] ?? '')) say('no pass');
    const { head, body } = claimsOf(passOf(r));
    const key = d.keys.find((k) => k.id === head['kid']);
    const [a, b, s] = passOf(r).split('.');
    if (!key || head['alg'] !== 'ES256' || Object.keys(head).some((k) => !['alg', 'kid', 'typ'].includes(k))) say(`the pass has the head ${JSON.stringify(head)}`);
    else if (!verify('sha256', Buffer.from(`${a}.${b}`), { key: key.open, dsaEncoding: 'ieee-p1363' }, Buffer.from(s ?? '', 'base64url'))) say('the signature of the pass does not verify');
    if (key && (body['iss'] !== key.team || Object.keys(body).sort().join() !== 'iat,iss')) say(`the pass says ${Object.keys(body)}`);
    const age = d.at / 1000 - Number(body['iat']);
    if (!Number.isInteger(body['iat']) || age > 41 * 60 || age < -30) say(`the pass says it was made ${age} seconds ago`);
    const sent = jsonOf(r.body ?? '') ?? {};
    const words = WORDS[sent['kind'] as Kind];
    const right = words && { aps: { alert: words, sound: 'default' }, kind: sent['kind'], document_id: sent['document_id'] };
    if (!right || !docs.has(sent['document_id']) || canon(sent) !== canon(right)) say(`the body ${r.body}`);
    const all = `${JSON.stringify({ ...h, authorization: '', ':path': '' })} ${r.body}`;
    for (const [what, s2] of secrets) if (!['the words', 'a phone', "Apple's pass"].includes(what) && all.includes(s2)) say(`${what} in it (${s2})`);
  }

  // The logs and what Lambda itself logs of a thrown error.
  const lines = said(d);
  if (!silent && lines.length !== events.length) out.push(`${lines.length} phone_alert lines for ${events.length} runs (${JSON.stringify(d.lines).slice(0, 500)})`);
  const own_ = source();
  const words = new Set(`${own_}\n${['membership', 'tenant'].map((f) => readFileSync(join(LAMBDA, 'shared', `${f}.mjs`), 'utf8')).join('\n')}`.match(/\w+/g));
  const spoken = new Set(Object.values({ ...d.step.apple, normal: d.step.normal }).map((x) => x?.reason).filter(Boolean));
  for (const l of lines) {
    if (!RESULTS.includes(String(l.result))) out.push(`the result ${l.result}`);
    if ((l.result === 'SKIPPED') !== (l.reason !== undefined) || (l.reason !== undefined && !REASONS.includes(String(l.reason)))) out.push(`${l.result} with the reason ${l.reason}`);
    if (l.kind !== undefined && l.kind !== null && !(String(l.kind) in WORDS)) out.push(`the kind ${l.kind}`);
    if (!['SKIPPED', 'ERROR'].includes(String(l.result))) {
      const text = JSON.stringify(l.raw);
      if (!l.kind || ![...docs].some((x) => text.includes(String(x))) || !/ten_[0-9a-z]{26}/.test(text)) out.push(`a line without its kind, company or document: ${text}`);
    }
  }
  const spill = (where: string, text: string) => { for (const [what, s] of secrets) if (text.includes(s)) out.push(`${what} in ${where}: ${text.slice(0, 300)}`); };
  for (const l of d.lines) {
    spill('a log line', l.text);
    const j = jsonOf(l.text) ?? jsonOf(/^Modules read failed (\{.*\})$/.exec(l.text)?.[1] ?? '');
    if (!j) { out.push(`a log line that is not JSON: ${l.text.slice(0, 200)}`); continue; }
    const plain = (k: string, v: string): boolean => v === A || v === B || (/^ten_[0-9a-z]{26}$/.test(v) && companies.has(v)) || docs.has(v) || RESULTS.includes(v) || REASONS.includes(v) || v in WORDS || (/^error/i.test(k) && /^[A-Za-z]{1,60}$/.test(v))
        || (spoken.has(v) && /^[A-Za-z]{1,40}$/.test(v)) || also.reasons?.includes(v) || own_.includes(`'${v}'`) || own_.includes(`"${v}"`);
    for (const [k, v] of strings(j)) if (!plain(k, v)) out.push(`a log line holds ${k}: ${v.slice(0, 200)}`);
    for (const k of fieldsOf(j)) if (!/^\d{1,3}$/.test(k) && !words.has(k) && !plain('', k)) out.push(`a log line has a field named ${k.slice(0, 200)}`);
  }
  for (const r of d.runs) if (r.threw) {
    spill('a thrown error', r.threw.text.replaceAll(REPO, ''));
    // In its own words an error says only what our code says, the plain name of an error, a small number, the company or the document: so half a phone's token or half a reason shows too.
    const strange = (r.threw.said.match(/\w+/g) ?? []).filter((w) => !words.has(w) && !/^\d{1,3}$/.test(w) && !/^([A-Z][a-z]+)+$/.test(w) && !docs.has(w) && w !== A && w !== B && !companies.has(w) && !spoken.has(w) && !(w in ENV));
    if (strange.length) out.push(`a thrown error says ${strange.join(', ').slice(0, 200)}`);
  }
  return out;
}
export const canon = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
