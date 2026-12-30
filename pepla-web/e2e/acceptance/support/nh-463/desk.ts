import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { REPO } from '../infra-harness';
import { callOf, type Call } from '../nh-458/calls';
import { CALLERS, ENV, WORLD, company, eventOf, person, type AwsCall, type Caller, type Row, type Send } from '../nh-458/world';
import { A, B, DESK, IN_A_YEAR, NOW, WHO, type Fail } from '../nh-461/world';

/**
 * NH-463 (HD-06), the card's other calls: HR asks for an upload link, saves and publishes a checked document, staff find it and open its file. The stories
 * run against the real helpDeskHr and helpDeskMe on nh-458's stand-in AWS, which refuses whatever the function's own role refuses, with the file store kept
 * between steps (play.mjs). The safety check itself is nh-463-check.spec.ts; here an upload the check has passed is laid down as the check leaves it
 * (spec section 3), so these tests do not depend on how the check is written. Every company, person, file and word is invented.
 */
export { A, B, DESK, IN_A_YEAR, NOW, WHO };
export const PDF = 'application/pdf';
export const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export const DAY_S = 86_400;
export const MB10 = 10_485_760;

export const UPLOAD = callOf('POST', '/hr/uploads');
export const CREATE = callOf('POST', '/hr/items');
export const PUT = callOf('PUT', '/hr/items/{id}');
export const GET = callOf('GET', '/hr/items/{id}');
export const LIST = callOf('GET', '/hr/items');
export const PUBLISH = callOf('POST', '/hr/items/{id}/publish');
export const UNPUBLISH = callOf('POST', '/hr/items/{id}/unpublish');
export const VERSIONS = callOf('GET', '/hr/items/{id}/versions');
export const HR_FILE = callOf('GET', '/hr/items/{id}/file');
export const STAFF_FILE = callOf('GET', '/items/{id}/file');
export const OPEN = callOf('GET', '/items/{id}');
export const SEARCH = callOf('GET', '/search');
export const CHECK = callOf('POST', '/uploads/{id}/check');

export type Files = Record<string, { type: string; base64: string; tag?: string } | null>;
export type FileNow = { sha: string; type: string | null; tag: string | null; size: number };
export type Step = { fn?: string; event: unknown; now?: string; put?: Row[]; remove?: { pk: string; sk: string }[]; pageSize?: number; files?: Files; fail?: Fail; failFile?: { op: string; name: string }; cross?: Step; quiet?: boolean };
export type Played = { value: any; threw?: { name: string; message: string }; calls: AwsCall[]; lines: { level: string; text: string }[]; rows: Row[]; files: Record<string, FileNow>; crossed?: Played };

type More = Omit<Step, 'event' | 'fn'>;
export const at = (c: Call, by: Caller, s: Send = {}, more: More = {}): Step => ({ fn: c.fn, event: eventOf(c, by, s), ...more });
let n = 0;
export const requestId = (): string => `req-463-${String(++n).padStart(6, '0')}`;

export type Body = Record<string, unknown>;
/** What HR's page sends for a new upload. */
export const asked = (more: Body = {}): Body => ({ for: 'document', name: 'Leave policy 2027.pdf', type: PDF, size: 31_744, request_id: requestId(), ...more });
export const upload = (body: Body = asked(), by: Caller = WHO.hr, more: More = {}): Step => at(UPLOAD, by, { body }, more);
/** A document on its form. */
export const doc = (uploadId: string | undefined, more: Body = {}): Body => ({ kind: 'document', title: 'Leave policy', ...(uploadId === undefined ? {} : { upload_id: uploadId }), topic_id: 'leave', audience: { kind: 'all' }, review_on: IN_A_YEAR, ...more });
export const create = (body: Body, by: Caller = WHO.hr, more: More = {}, rid = requestId()): Step => at(CREATE, by, { body: { request_id: rid, ...body } }, more);
export const put = (id: string, version: number, body: Body, by: Caller = WHO.hr, more: More = {}): Step => at(PUT, by, { id, body: { ...body, version } }, more);
export const publish = (id: string, version: number, by: Caller = WHO.hr, more: More = {}): Step => at(PUBLISH, by, { id, body: { version, request_id: `pub-463-${version}-${id.slice(-6)}` } }, more);
export const unpublish = (id: string, version: number, by: Caller = WHO.hr, more: More = {}): Step => at(UNPUBLISH, by, { id, body: { version, request_id: `off-463-${version}-${id.slice(-6)}` } }, more);
export const getOne = (id: string, by: Caller = WHO.hr, more: More = {}): Step => at(GET, by, { id }, more);
export const list = (query: Record<string, string> = {}, by: Caller = WHO.hr, more: More = {}): Step => at(LIST, by, { query }, more);
export const hrFile = (id: string, query: Record<string, string> = {}, by: Caller = WHO.hr, more: More = {}): Step => at(HR_FILE, by, { id, query }, more);
export const staffFile = (id: string, by: Caller, more: More = {}): Step => at(STAFF_FILE, by, { id }, more);
export const open = (id: string, by: Caller, more: More = {}): Step => at(OPEN, by, { id }, more);
export const search = (q: string, by: Caller, more: More = {}): Step => at(SEARCH, by, { query: { q } }, more);
export const byTopic = (topic: string, by: Caller, more: More = {}): Step => { const s = at(SEARCH, by, { query: { topic } }, more); delete (s.event as { queryStringParameters: Record<string, string> }).queryStringParameters['q']; return s; };
export const check = (id: string, by: Caller = WHO.hr, more: More = {}): Step => at(CHECK, by, { id }, more);

// ---------------------------------------------------------------- a checked upload, as the check leaves it

export const gz = (t: string): Buffer => gzipSync(Buffer.from(t, 'utf8'));
export const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');
/** Bytes that stand for a kept file. The safety check is not run here, so they need not be a real PDF. */
export const fileBytes = (id: string): Buffer => Buffer.from(`%PDF-1.7 file of ${id} ${'x'.repeat(40)}`);
export type Ready = {
  id: string; tenant?: string; by?: Caller; type?: string; name?: string; pages?: number; words?: string[] | null; hasWords?: boolean;
  state?: string; created?: string; forWhat?: string; usedBy?: string; noFile?: boolean; fileId?: string; key?: string; code?: string;
};
const tenantOf = (r: Ready) => r.tenant ?? r.by?.tenant ?? A;
export const keyOf = (r: Ready): string => r.key ?? `help-desk/${tenantOf(r)}/${r.fileId ?? `fil_${r.id.replace(/\W/g, '')}0000000000000000`}`;
/** The upload's row and its rows of words (parts as given, `\f` between pages), and the kept file, marked unused. */
export function ready(r: Ready): { rows: Row[]; files: Files } {
  const tenant = tenantOf(r);
  const by = r.by ?? (tenant === B ? WHO.hrB : WHO.hr);
  const type = r.type ?? PDF;
  const parts = r.words === null ? [] : r.words ?? [`Words of ${r.id}.`];
  const hasWords = r.hasWords ?? parts.length > 0;
  const created = r.created ?? NOW;
  const key = keyOf(r);
  const fileId = key.split('/').pop()!;
  const state = r.state ?? 'READY';
  const pk = `TENANT#${tenant}#UPLOADS`;
  let page = 1;
  const words: Row[] = parts.map((w, i) => {
    const lead = /^\s*/.exec(w)![0];
    const first = page + (lead.split('\f').length - 1);
    page += w.split('\f').length - 1;
    return { pk, sk: `UP#${r.id}#WORDS#${i + 1}`, tenant_id: tenant, upload_id: r.id, part: i + 1, ...(type === PDF ? { first_page: first } : {}), words: { gz: w }, expires_at: Math.floor(Date.parse(created) / 1000) + DAY_S };
  });
  const bytes = parts.reduce((s, w) => s + Buffer.byteLength(w), 0);
  const name = r.name ?? (type === PDF ? 'Leave policy 2027.pdf' : 'Leave policy 2027.docx');
  const row: Row = {
    pk, sk: `UP#${r.id}`, tenant_id: tenant, upload_id: r.id, maker_sub: by.sub, for: r.forWhat ?? 'document', name, type, size: fileBytes(r.id).length, state, created_at: created, expires_at: Math.floor(Date.parse(created) / 1000) + DAY_S,
    ...(state === 'READY' ? { file: { file_id: fileId, name, type, size: fileBytes(r.id).length, ...(type === PDF ? { pages: r.pages ?? Math.max(1, page) } : {}), has_words: hasWords, key }, words_bytes: hasWords ? bytes : 0, parts: hasWords ? parts.length : 0 } : {}),
    ...(state === 'REFUSED' ? { code: r.code ?? 'RISKY' } : {}),
    ...(r.usedBy ? { used_by: r.usedBy } : {}),
  };
  return { rows: [row, ...(hasWords ? words : [])], files: r.noFile ? {} : { [key]: { type, base64: fileBytes(r.id).toString('base64'), tag: 'helpdesk=unused' } } };
}
/** Several uploads at once. */
export function readies(...rs: Ready[]): { rows: Row[]; files: Files } {
  const all = rs.map(ready);
  return { rows: all.flatMap((x) => x.rows), files: Object.assign({}, ...all.map((x) => x.files)) };
}

// ---------------------------------------------------------------- the player

const PLAY = join(__dirname, 'play.mjs');
const REGISTER = join(__dirname, '..', 'nh-458', 'stand-in', 'register.mjs');
const MORE = [
  { id: 'packing-a', sub: 'sub-packing-a', department: 'Packing' }, { id: 'dispatch-a', sub: 'sub-dispatch-a', department: 'Dispatch' }, { id: 'nowhere-a', sub: 'sub-nowhere-a', department: null },
];
export function play(steps: Step[], desk: Row[] = DESK, files: Files = {}, repo = REPO): Played[] {
  const world = {
    now: NOW, users: WORLD.users, files,
    tables: {
      help_desk: desk,
      core_people: [...(WORLD.tables.core_people as Row[]), ...MORE.map((p) => person(A, p))],
      tenants: [...(WORLD.tables.tenants as Row[]).filter((r) => r.sk !== 'PROFILE'), company(A, { country: 'ZA' }), company(B, { country: 'ZA' })],
    },
  };
  const r = spawnSync(process.execPath, ['--no-warnings', '--import', REGISTER, PLAY], {
    cwd: REPO, encoding: 'utf8', maxBuffer: 1024 * 1024 * 1024, timeout: 180_000,
    input: JSON.stringify({ repo, env: { ...ENV.helpDeskMe, ...ENV.helpDeskHr, AWS_REGION: 'af-south-1' }, world, steps }),
  });
  const last = r.stdout?.trim().split('\n').at(-1) ?? '';
  try { return JSON.parse(last) as Played[]; } catch { throw new Error(`the stand-in run did not finish: ${(r.stderr ?? '').slice(0, 1500)}`); }
}
/** A story on top of a desk and its uploads. */
export const story = (steps: Step[], ...rs: Ready[]): Played[] => { const u = readies(...rs); return play(steps, [...DESK, ...u.rows], u.files); };

// ---------------------------------------------------------------- reading what came back

export const statusOf = (r: Played): number | string => (r.threw ? `threw ${r.threw.name}` : r.value?.statusCode);
export const bodyOf = (r: Played): any => { try { return JSON.parse(r.value?.body); } catch { return r.value?.body; } };
export const writes = (r: Played): AwsCall[] => r.calls.filter((c) => c.write);
export const dbWrites = (r: Played): AwsCall[] => r.calls.filter((c) => c.write && c.service === 'dynamodb');
export const rowAt = (r: Played, pk: string, sk: string): any => r.rows.find((x) => x.pk === pk && x.sk === sk);
export const uploadRow = (r: Played, id: string, tenant = A): any => rowAt(r, `TENANT#${tenant}#UPLOADS`, `UP#${id}`);
export const itemRow = (r: Played, id: string, tenant = A): any => rowAt(r, `TENANT#${tenant}#ITEMS`, `ITEM#${id}`);
export const versionRows = (r: Played, id: string, tenant = A): any[] => r.rows.filter((x) => x.pk === `TENANT#${tenant}#ITEM#${id}` && String(x.sk).startsWith('V#'));
/** The draft words kept on an item, whatever they are named below the item's own group. */
export const itemWordRows = (r: Played, id: string, tenant = A): any[] => r.rows.filter((x) => x.pk === `TENANT#${tenant}#ITEM#${id}` && !String(x.sk).startsWith('V#'));
export const searchRowsOf = (r: Played, id: string, tenant = A): any[] => r.rows.filter((x) => x.pk === `TENANT#${tenant}#SEARCH` && String(x.sk).startsWith(`${id}#`)).sort((a, b) => Number(a.sk.split('#').pop()) - Number(b.sk.split('#').pop()));
/** What staff can search of one item: its search rows, in order of their number, joined. */
export const searchedText = (r: Played, id: string, tenant = A): string => searchRowsOf(r, id, tenant).map((x) => x.words?.gz ?? '').join('');
export const s3 = (r: Played): AwsCall[] => r.calls.filter((c) => c.service === 's3');
export const linkCalls = (r: Played): any[] => r.calls.filter((c) => c.service === 's3' && String(c.op).startsWith('link:')) as any[];
/** Every field name and value anywhere in an answer. */
export const everything = (v: unknown): string => JSON.stringify(v ?? null);
export const by = CALLERS;
