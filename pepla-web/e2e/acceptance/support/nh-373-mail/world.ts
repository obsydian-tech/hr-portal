import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO } from '../infra-harness';
import { A, B, TENANTS } from '../ten-02/world';
import { av, ct, pid, type Person, type Row } from '../nh-370/world';
import { ME, MAIL, NEW, NEW_BANK, OTHER, SUB, TABLE, TYPES, neighbours, person, profile, reqId, request, secureOf, type Type } from '../nh-373/world';

/**
 * NH-373 (ER-09) step B, lock nh-373-mail: the three change-request emails. Runs the real lambda/sendPersonRequestEmail/index.mjs once per
 * call, in a fresh Node process (a cold Lambda), against ./fake-aws: step A's stand-ins (support/nh-373/fake-aws: the core-people table
 * under its test name, queries in sort-key order, a projection that follows a path, conditions that fail as DynamoDB fails them, another
 * run's write landing between two of this run's calls) with REC-16's Postmark (sent, refused 4xx, timeout, dropped, no MessageID, each as
 * the real 4.0.7 client answers) and a load-only run. The people and requests are step A's (support/nh-373/world.ts). Nothing reaches
 * AWS, Postmark or any AI. Spec: onboarding-cards/specs/NH-373.md D-373.22 to D-373.25, AC-B1 to AC-B6, and NH-373-HR-side.md D-373B.14
 * to D-373B.18; the contract the tests pin beyond the spec's words is in cards/nh-373-mail.md (T-373M.n).
 */
export { REPO, A, B, ME, OTHER, MAIL, SUB, TABLE, TYPES, NEW, NEW_BANK, av, ct, neighbours, pid, person, profile, reqId, request, secureOf };
export type { Person, Row, Type };
export const FN = 'sendPersonRequestEmail';
export const LAMBDA_DIR = join(REPO, 'lambda', FN);
export const HANDLER = join(LAMBDA_DIR, 'index.mjs');
const FAKE_AWS = join(__dirname, 'fake-aws');

export const SENDER = 'sender@obsydian-test.example';
export const TEST_EMAIL = 'nh373-requests@blackhole.postmarkapp.com';
/** A full, good set of settings (TEST_ADDRESS mode). */
export const ENV: Record<string, string> = {
  CORE_PEOPLE_TABLE: TABLE, PERSON_REQUEST_EMAIL_MODE: 'TEST_ADDRESS', PERSON_REQUEST_TEST_EMAIL: TEST_EMAIL,
  POSTMARK_API_TOKEN: 'nh373-mail-fake-token', POSTMARK_SENDER_EMAIL: SENDER,
  TENANTS_TABLE: TENANTS, // child lock nh-403.1: the company's name, for From
};
/** Child lock nh-403.1: the two companies' cards, so an email has a company name to come from (NH-403 AC-5: no name, no email). */
export const COMPANY: Record<string, string> = { [A]: 'Sunbird Bakery', [B]: 'Kestrel Freight' };
export { TENANTS };
const CARDS: Row[] = Object.entries(COMPANY).map(([t, name]) => ({ pk: av(`TENANT#${t}`), sk: av('PROFILE'), tenant_id: av(t), name: av(name), status: av('ACTIVE') }) as Row);
export const EMPLOYEE_ENV: Record<string, string> = { ...ENV, PERSON_REQUEST_EMAIL_MODE: 'EMPLOYEE' };
/** The PROFILE's other address, which must never get an email (D-373.24). */
export const PERSONAL = 'thandi.private@mail.example';

export const DETAIL_TYPES = ['request.created', 'request.approved', 'request.declined'] as const;
export type DetailType = (typeof DETAIL_TYPES)[number];
/** The status a request has when its decision event is sent (D-373.22: the REQ's status must match the event). */
export const STATUS_OF: Record<DetailType, 'OPEN' | 'APPROVED' | 'DECLINED'> = { 'request.created': 'OPEN', 'request.approved': 'APPROVED', 'request.declined': 'DECLINED' };
/** The marker each message claims on the request item (D-373.22, D-373B.16). */
export const MARKER_OF: Record<DetailType, 'msg_created' | 'msg_decided'> = { 'request.created': 'msg_created', 'request.approved': 'msg_decided', 'request.declined': 'msg_decided' };

// ---------------------------------------------------------------- the words (D-373.23, W-373.1, W-373.2)

export const DETAIL: Record<Type, string> = { bank_account: 'bank account', legal_name: 'legal name', id_number: 'ID number', tax_number: 'tax number', date_of_birth: 'date of birth' };
/** Iggie's three bank lines (Q-4), character for character. */
export const BANK_LINES = {
  created: "We've received your request to change your bank account. HR will check it and let you know. Until then, your pay still goes to your current account. If you didn't ask for this, tell HR straight away.",
  approved: "HR has approved your new bank account. Your pay will go to it from the next pay run HR processes. If you didn't ask for this change, tell HR straight away.",
  declined: (reason: string) => `HR couldn't approve your bank account change. Reason: ${reason}. Your pay still goes to your current account. You can send a new request from My details.`,
};
/** The subject and text body of one message: the bank lines are Iggie's; the other four types are W-373.1 and W-373.2 (to confirm). */
export function expectedWords(dt: DetailType, type: Type, reason = ''): { subject: string; body: string } {
  const d = DETAIL[type];
  const bank = type === 'bank_account';
  if (dt === 'request.created') return { subject: `Your ${d} change request`, body: bank ? BANK_LINES.created : `We've received your request to change your ${d}. HR will check it and let you know. If you didn't ask for this, tell HR straight away.` };
  if (dt === 'request.approved') return { subject: `Your ${d} change is approved`, body: bank ? BANK_LINES.approved : `HR has approved the change to your ${d}. If you didn't ask for this change, tell HR straight away.` };
  return { subject: `Your ${d} change was not approved`, body: bank ? BANK_LINES.declined(reason) : `HR couldn't approve your ${d} change. Reason: ${reason}. You can send a new request from My details.` };
}
/**
 * The text a person reads in an HTML body (child lock nh-373-mail.2, NH-437 D-437.2, spec check F-1), in four steps, in this order:
 * 1. a block tag becomes a line break: `<br>`, and the opening or closing tag of `p`, `div`, `li`, `ul`, `ol`, `tr`, `td`, `th`, `table`,
 *    `blockquote` and `h1` to `h6` (any attributes); every other tag is removed with nothing in its place, so `<b>x</b>y` reads `xy`;
 * 2. entities are put back in one pass (`&amp;lt;` reads as the text `&lt;`, as in a browser): every decimal (`&#39;`, `&#039;`) and hex
 *    (`&#x27;`) entity, and exactly these names: `lt gt quot apos amp nbsp rsquo lsquo rdquo ldquo ndash mdash hellip`. Any other name
 *    stays as written;
 * 3. and 4. `squeeze`: every run of JavaScript `\s` (spaces, tabs, line breaks, and U+00A0, which `&nbsp;` gives) becomes one space, and
 *    the ends are trimmed.
 * AC-B3 compares `textOfHtml(HtmlBody)` with `squeeze(the expected words)`. The reader is tested on fixed inputs in nh-373-mail.spec.ts
 * ("AC-B3 reader").
 */
const NAMED: Record<string, string> = {
  lt: '<', gt: '>', quot: '"', apos: "'", amp: '&',
  nbsp: '\u00a0', rsquo: '\u2019', lsquo: '\u2018', rdquo: '\u201d', ldquo: '\u201c', ndash: '\u2013', mdash: '\u2014', hellip: '\u2026',
};
const BLOCK_TAG = /<br\s*\/?>|<\/?(?:p|div|li|ul|ol|tr|td|th|table|blockquote|h[1-6])(?:\s[^>]*)?>/gi;
const codePoint = (n: number, all: string) => (Number.isInteger(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all);
/** Every run of `\s` (U+00A0 included) as one space, ends trimmed. */
export const squeeze = (s: string) => s.replace(/\s+/g, ' ').trim();
export const textOfHtml = (html: string) => squeeze(html.replace(BLOCK_TAG, '\n').replace(/<[^>]+>/g, '')
  .replace(/&(?:#([0-9]+)|#[xX]([0-9a-fA-F]+)|([A-Za-z]+));/g, (all, dec?: string, hex?: string, name?: string) => (dec ? codePoint(Number(dec), all) : hex ? codePoint(parseInt(hex, 16), all) : (name !== undefined && Object.hasOwn(NAMED, name) ? NAMED[name]! : all))));
/**
 * Every address one Postmark message carries other than From (T-373M.11, lock check round 1, F-3): To, Cc, Bcc and ReplyTo (comma lists
 * and "Name <a@b>" read), any Headers value, and any other string in it, at any depth, that holds an @. Lower case, each once, sorted.
 */
export function addressesOf(m: unknown): string[] {
  const found = new Set<string>();
  const walk = (v: unknown, key: string): void => {
    if (key === 'From') return;
    if (typeof v === 'string') { for (const x of v.matchAll(/[^\s,;:<>"'()[\]]+@[^\s,;:<>"'()[\]]+/g)) found.add(x[0].toLowerCase()); return; }
    if (Array.isArray(v)) { for (const x of v) walk(x, ''); return; }
    if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, k);
  };
  walk(m, '');
  return [...found].sort();
}

// ---------------------------------------------------------------- the store

export const REASON = 'The letter is not from your bank';
/** One request of `type` in `status`, as step A stores it (with HR's reason and decision fields when decided). */
export function req(p: Person, n: number, type: Type, status: 'OPEN' | 'APPROVED' | 'DECLINED' | 'CANCELLED', extra: Record<string, unknown> = {}, reason = REASON): Row {
  const decided = status !== 'OPEN';
  return request(p, {
    n, type, status,
    ...(decided ? { decidedAt: '2026-12-11T09:00:00.000Z', decidedBy: status === 'CANCELLED' ? SUB.me : SUB.hr, decidedByName: status === 'CANCELLED' ? undefined : 'Naledi Sithole' } : {}),
    ...(status === 'DECLINED' ? { reason } : {}), ...(status === 'APPROVED' ? { effective: '2026-12-11' } : {}),
    extra,
  });
}
/** The person (PROFILE, SECURE, job lines) with the given requests. */
export const world = (...reqs: Row[]) => person(ME, reqs);
/** A PROFILE with `work_email` changed (null: no work_email), the rest as step A plants it. */
export function profileWith(o: { work_email?: string | null; tenant?: string; extra?: Record<string, unknown> } = {}, p: Person = ME): Row {
  const row = profile({ ...p, extra: o.extra ?? {} });
  if (o.work_email === null) delete row['work_email'];
  else if (o.work_email !== undefined) row['work_email'] = av(o.work_email);
  if (o.tenant) row['tenant_id'] = av(o.tenant);
  return row;
}

// ---------------------------------------------------------------- the event

/** The bus event the people stream puts for a request (people-events.mjs: source naleko.people, the ids only in the detail). */
export function event(dt: string, o: { tenant?: string; person?: string; request?: string; type?: string; source?: string; detail?: Record<string, unknown> } = {}): Record<string, unknown> {
  return {
    version: '0', id: `evt-${dt}-${o.request ?? reqId(1)}`, 'detail-type': dt, source: o.source ?? 'naleko.people', account: '000000000000', time: '2026-12-12T08:00:00Z', region: 'af-south-1', resources: [],
    detail: {
      tenant_id: o.tenant ?? A, person_id: o.person ?? ME.id, change_id: 'stream-event-0001', origin: dt === 'request.created' ? 'self' : 'hr',
      actor: dt === 'request.created' ? SUB.me : SUB.hr, at: '2026-12-12T08:00:00.000Z', request_id: o.request ?? reqId(1), request_type: o.type ?? 'bank_account',
      ...(o.detail ?? {}),
    },
  };
}

// ---------------------------------------------------------------- one run

export type PostmarkMode = 'ok' | 'answered' | 'answered401' | 'timeout' | 'dropped' | 'noMessageId' | 'http400' | 'http404' | 'http408' | 'http429' | 'http499' | 'http500' | 'http502' | 'http503' | 'http504';
export type Call = { service: string; op?: string; input?: any; message?: any; outcome?: string; level?: string };
export type Run = {
  response?: unknown; error?: { name?: string; message: string }; calls: Call[]; tables: Record<string, Row[]>;
  mails: any[]; attempts: Call[]; logs: string[]; dynamo: Call[]; writes: Call[]; all: string;
};
export type Opts = {
  postmark?: PostmarkMode[]; env?: Record<string, string | undefined>; now?: string;
  /** Another run's write that lands just before this run's nth call of `op` (fake-aws landBeforeOp). */
  landBeforeOp?: { op: string; nth?: number; rows: Row[] };
  failUpdate?: { sets?: string; removes?: string; name?: string; times?: number }[];
  fail?: unknown;
  /** A Query with no Limit answers this many key matches a page and a LastEvaluatedKey (fake-aws world.queryPageSize, DynamoDB's 1 MB page). */
  pageSize?: number;
};
const WRITE = /^(PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems)$/;

function exec(script: string, args: string[], world: unknown, env: Record<string, string | undefined>) {
  const dir = mkdtempSync(join(tmpdir(), 'nh-373-mail-'));
  const worldFile = join(dir, 'world.json');
  writeFileSync(worldFile, JSON.stringify(world));
  const files = args.map((a, i) => { if (!a.startsWith('{')) return a; const f = join(dir, `arg${i}.json`); writeFileSync(f, a); return f; });
  const clean = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined)) as Record<string, string>;
  const out = execFileSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, script), ...files], {
    cwd: dir, encoding: 'utf8', timeout: 60_000, maxBuffer: 64 * 1024 * 1024,
    env: { PATH: process.env['PATH'] ?? '', TEN03_WORLD: worldFile, AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh373mail-fake', AWS_SECRET_ACCESS_KEY: 'nh373mail-fake', POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', ...clean },
  });
  const line = out.split('\n').find((l) => l.startsWith('@@TEN03@@'));
  if (!line) throw new Error(`the run printed no result:\n${out.slice(-2000)}`);
  return { out: JSON.parse(line.slice('@@TEN03@@'.length)), all: out };
}

/** Runs the handler once with `ev` over `rows` (the core-people table). Settings: ENV with `o.env` laid over it (undefined removes one). */
export function run(ev: unknown, rows: Row[], o: Opts = {}): Run {
  const env = { ...ENV, ...(o.env ?? {}) };
  const world = {
    tables: { [TABLE]: structuredClone(rows), [TENANTS]: structuredClone(CARDS) }, indexes: {}, secrets: {}, cognito: { users: [] }, s3: { bucket: 'nh373-mail-no-bucket', objects: {} },
    postmark: { modes: o.postmark ?? [] }, now: o.now ?? '2026-12-12T08:00:05.000Z',
    ...(o.landBeforeOp ? { landBeforeOp: { op: o.landBeforeOp.op, nth: o.landBeforeOp.nth ?? 1, table: TABLE, tables: { [TABLE]: o.landBeforeOp.rows } } } : {}),
    ...(o.failUpdate ? { failUpdate: o.failUpdate } : {}), ...(o.fail ? { fail: o.fail } : {}), ...(o.pageSize ? { queryPageSize: o.pageSize } : {}),
  };
  if (!existsSync(HANDLER)) {
    return { error: { name: 'NotBuilt', message: `${HANDLER} does not exist yet (NH-373 step B builds it)` }, calls: [], tables: { [TABLE]: rows }, mails: [], attempts: [], logs: [], dynamo: [], writes: [], all: '' };
  }
  const { out, all } = exec('run.mjs', [HANDLER, JSON.stringify(ev)], world, env);
  const calls = (out.calls ?? []) as Call[];
  const attempts = calls.filter((c) => c.service === 'postmark');
  return {
    response: out.response, error: out.error, calls, tables: out.tables ?? {}, all,
    attempts, mails: attempts.filter((c) => c.outcome === 'ok' || c.outcome === undefined).map((c) => c.message),
    logs: calls.filter((c) => c.service === 'log').map((c) => String(c.message ?? '')),
    dynamo: calls.filter((c) => c.service === 'dynamodb'), writes: calls.filter((c) => c.service === 'dynamodb' && WRITE.test(c.op ?? '')),
  };
}

/** Loads the handler once with these settings (ENV with `env` laid over it) and calls nothing: a cold start. */
export function load(env: Record<string, string | undefined>): { loaded?: boolean; error?: { name?: string; message: string }; calls: Call[] } {
  if (!existsSync(HANDLER)) return { error: { name: 'NotBuilt', message: 'not built' }, calls: [] };
  return exec('load.mjs', [HANDLER], { tables: {}, secrets: {}, cognito: { users: [] }, postmark: { modes: [] } }, { ...ENV, ...env }).out;
}

// ---------------------------------------------------------------- reading a run

/** Plain values of one stored item. */
export function plain(row: Row | undefined): Record<string, any> | undefined {
  if (!row) return undefined;
  const one = (v: any): any => (v == null ? v : 'S' in v ? v.S : 'N' in v ? Number(v.N) : 'BOOL' in v ? v.BOOL : 'NULL' in v ? null : 'M' in v ? Object.fromEntries(Object.entries(v.M).map(([k, x]) => [k, one(x)])) : 'L' in v ? v.L.map(one) : v);
  return Object.fromEntries(Object.entries(row).map(([k, v]) => [k, one(v)]));
}
/** The request item `n` after the run (raw). */
export const reqRow = (rows: Row[] | undefined, n = 1): Row | undefined => (rows ?? []).find((i) => (i as any)['kind']?.S === 'REQ' && (i as any)['request_id']?.S === reqId(n));
export const reqAfter = (r: Run, n = 1) => plain(reqRow(r.tables[TABLE], n));
/** The names of attributes whose value differs between two stored items. */
export function changed(before: Row | undefined, after: Row | undefined): string[] {
  const b = (before ?? {}) as Record<string, unknown>;
  const a = (after ?? {}) as Record<string, unknown>;
  return [...new Set([...Object.keys(b), ...Object.keys(a)])].filter((k) => JSON.stringify(b[k] ?? null) !== JSON.stringify(a[k] ?? null)).sort();
}
/** Every item of the table other than the request `n`, keyed, for "nothing else changed". */
export const othersOf = (rows: Row[] | undefined, n = 1) => JSON.stringify((rows ?? []).filter((i) => i !== reqRow(rows, n)).map((i) => JSON.stringify(i)).sort());
/** The parsed JSON log lines (a line that is not JSON is kept as { raw }). */
export const logObjects = (r: Run): Record<string, unknown>[] => r.logs.map((l) => { try { const o = JSON.parse(l); return o && typeof o === 'object' ? o : { raw: l }; } catch { return { raw: l }; } });
/** True when some log line of the run names `word` as one of its values (an outcome word such as STATE_MISMATCH). */
export const logged = (r: Run, word: string) => logObjects(r).some((o) => Object.values(o).includes(word));
export const say = (r: Run) => `${r.error ? `threw ${r.error.name}: ${r.error.message.slice(0, 400)} ` : ''}mails=${r.mails.length} attempts=${r.attempts.map((a) => a.outcome).join(',')} logs=${r.logs.join(' | ').slice(0, 600)}`;
export { ct as cipher };
export { secureOf as secureRow };
