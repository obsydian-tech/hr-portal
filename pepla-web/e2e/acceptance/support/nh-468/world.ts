import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { REPO } from '../infra-harness';
import { callOf } from '../nh-458/calls';
import type { Caller, Row, Send } from '../nh-458/world';
import * as mine from '../nh-465/world';
import { A, B, NOW, REGISTER, WHO, end, pk, q, step, story, type More, type Played, type Step } from '../nh-466/world';

/** NH-468: files on the questions of NH-466's made-up companies, and the five calls that send them. Every person, word and file name is invented. */
export const PLAY = join(__dirname, 'play.mjs');
export const [JPG, PNG, PDF, DOCX] = ['image/jpeg', 'image/png', 'application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'] as const;
export function play(steps: Step[], desk: Row[] = [], people: Row[] = []): Played[] {
  const r = spawnSync(process.execPath, ['--no-warnings', '--import', REGISTER, PLAY], { cwd: REPO, encoding: 'utf8', maxBuffer: 1024 * 1024 * 1024, timeout: 150_000, input: JSON.stringify({ ...story(desk, people), steps }) });
  const last = r.stdout?.trim().split('\n').at(-1) ?? '';
  try { return JSON.parse(last) as Played[]; } catch { throw new Error(`the stand-in run did not finish: ${(r.stderr ?? '').slice(0, 2000)}`); }
}
export const ago = (ms: number, now = NOW) => new Date(Date.parse(now) - ms).toISOString();
export const HOUR = 3_600_000;

// ---------------------------------------------------------------- rows
/** The word in every file name: it may be in no log line. */
export const SECRET = 'Zebra9';
export type Up = { by?: Caller; for?: string; q?: string; state?: string; at?: string; name?: string; type?: string; size?: number; pages?: number; used?: string; tenant?: string; key?: string; more?: Record<string, unknown> };
/** An upload that was checked and is ready: Sipho's, for a question, an hour old. */
export function up(id: string, u: Up = {}): Row {
  const tenant = u.tenant ?? A; const type = u.type ?? JPG; const at = u.at ?? ago(HOUR); const by = u.by ?? (u.q ? WHO.hr : WHO.sipho);
  const name = u.name ?? `${SECRET} ${id}.${{ [JPG]: 'jpg', [PDF]: 'pdf', [DOCX]: 'docx' }[type]}`; const state = u.state ?? 'READY';
  return {
    pk: pk(tenant, 'UPLOADS'), sk: `UP#${id}`, tenant_id: tenant, upload_id: id, maker_sub: by.sub, for: u.for ?? (u.q ? 'reply' : 'question'), ...(u.q ? { question_id: u.q } : {}), name: `as sent ${name}`, type, size: 999_999, state, created_at: at,
    expires_at: Math.floor(Date.parse(at) / 1000) + 86_400, ...(state === 'REFUSED' ? { code: 'BROKEN' } : {}), ...(u.used ? { used_by: u.used } : {}),
    ...(state === 'READY' ? { file: { file_id: `fil_${id}`, name, type, size: u.size ?? 1234, ...(u.pages ? { pages: u.pages } : {}), key: u.key ?? keyOf(id, tenant) } } : {}), ...u.more,
  };
}
export const keyOf = (id: string, tenant = A) => `help-desk/${tenant}/fil_${id}`;
/** What a message, and its answer, say about an upload made by `up`. */
export const said = (row: Row) => { const f = row['file'] as any; return { id: row['upload_id'], name: f.name, type: f.type, size: f.size, ...(f.pages ? { pages: f.pages } : {}) }; };
export type Saved = { tenant?: string; name?: string; type?: string; key?: string; message?: string; more?: Record<string, unknown> };
/** A file that lies on a question already. */
export const fileRow = (question: string, id: string, f: Saved = {}): Row => {
  const tenant = f.tenant ?? A;
  return { pk: pk(tenant, 'Q', question), sk: `FILE#${id}`, tenant_id: tenant, file_id: id, message_id: f.message ?? 'm1', name: f.name ?? `${SECRET} ${id}.jpg`, type: f.type ?? JPG, size: 1234, key: f.key ?? keyOf(id, tenant), at: '2027-01-08T08:00:00.000Z', ...f.more };
};
/** A question with one file on its first message. */
export const withFile = (id: string, fid = 'f1', m: Parameters<typeof q>[1] = {}, f: Saved = {}): Row[] => {
  const tenant = m?.tenant ?? A; const row = fileRow(id, fid, { tenant, ...f }); const rows = q(id, m);
  return [rows[0]!, { ...rows[1]!, files: [{ id: fid, name: row['name'], type: row['type'], size: 1234 }] }, row];
};

// ---------------------------------------------------------------- calls
const C = { up: callOf('POST', '/uploads'), hrUp: callOf('POST', '/hr/uploads'), file: callOf('GET', '/questions/{id}/files/{fileId}'), hrFile: callOf('GET', '/hr/questions/{id}/files/{fileId}') };
type Body = Record<string, unknown>;
const me = (c: typeof C.up, by: Caller, s: Send, more: More = {}): Step => step(c, by, s, { fn: 'helpDeskMe', ...more });
export const start = (by: Caller, b: Body = {}, more: More = {}): Step => me(C.up, by, { body: { for: 'question', name: `${SECRET}.jpg`, type: JPG, size: 5000, request_id: 'upload-0001', ...b } }, more);
export const startHr = (by: Caller, b: Body = {}, more: More = {}): Step => step(C.hrUp, by, { body: { for: 'reply', question_id: 'q1', name: `${SECRET}.pdf`, type: PDF, size: 5000, request_id: 'upload-0001', ...b } }, more);
export const open = (by: Caller, id = 'q1', fileId = 'f1', more: More = {}): Step => me(C.file, by, { id, path: { fileId } }, more);
export const openHr = (by: Caller, id = 'q1', fileId = 'f1', more: More = {}): Step => step(C.hrFile, by, { id, path: { fileId } }, more);

/** The five calls (an outcome both ways) that send files. `before` is what the page read first; `make` sends; `id` is the question afterwards. */
export type Sender = { name: string; hr: boolean; purpose: 'question' | 'reply'; by: Caller; before: Step; make: (b?: Body, more?: More) => Step; words: string; filesOnly: boolean; again: number; first: number };
const asked = mine.one(WHO.sipho, 'q1', { as: 'q', fn: 'helpDeskMe' } as More);
export const SENDERS: Sender[] = [
  { name: 'a new question', hr: false, purpose: 'question', by: WHO.sipho, before: mine.form(WHO.sipho, { fn: 'helpDeskMe' }), make: (b = {}, more = {}) => mine.send(WHO.sipho, { topic_id: 'pay', ...b }, { fn: 'helpDeskMe', as: 'sent', ...more }), words: mine.WORDS, filesOnly: false, again: 200, first: 201 },
  { name: 'writing back', hr: false, purpose: 'question', by: WHO.sipho, before: asked, make: (b = {}, more = {}) => mine.reply(WHO.sipho, b, { fn: 'helpDeskMe', ...more }, 'q1'), words: 'One more thing.', filesOnly: true, again: 200, first: 200 },
  { name: 'sorted', hr: false, purpose: 'question', by: WHO.sipho, before: asked, make: (b = {}, more = {}) => mine.outcome(WHO.sipho, { words: 'Thank you.', seen: '{{q:seen}}', ...b }, { fn: 'helpDeskMe', ...more }, 'q1'), words: 'Thank you.', filesOnly: true, again: 200, first: 200 },
  { name: 'not sorted', hr: false, purpose: 'question', by: WHO.sipho, before: asked, make: (b = {}, more = {}) => mine.outcome(WHO.sipho, { outcome: 'not_sorted', words: 'Not yet.', seen: '{{q:seen}}', ...b }, { fn: 'helpDeskMe', ...more }, 'q1'), words: 'Not yet.', filesOnly: true, again: 200, first: 200 },
  ...(['reply', 'ask-back'] as const).map((path): Sender => ({
    name: path === 'reply' ? "HR's reply" : "HR's question back", hr: true, purpose: 'reply', by: WHO.hr, before: step(callOf('GET', '/hr/questions/{id}'), WHO.hr, { id: 'q1' }, { as: 'q' }),
    make: (b = {}, more = {}) => step(callOf('POST', `/hr/questions/{id}/${path}`), WHO.hr, { id: 'q1', body: { request_id: 'answer-0001', version: 1, words: 'Please look at this.', ...b } }, more), words: 'Please look at this.', filesOnly: false, again: 200, first: 200,
  })),
];
/** An upload that fits this sender. */
export const fits = (s: Sender, id: string, u: Up = {}): Row => up(id, { by: s.by, ...(s.hr ? { q: 'q1' } : {}), ...u });

// ---------------------------------------------------------------- reading a result
export const rowsOf = (r: Played, part: 'MSG#' | 'FILE#' | 'ONCE#', id: string, tenant = A): any[] => (r.rows ?? []).filter((x) => x.pk === pk(tenant, 'Q', id) && x.sk.startsWith(part));
export const opened = (r: Played, id = 'q1', tenant = A): any[] => (r.rows ?? []).filter((x) => x.pk === pk(tenant, 'QHR', id) && x.sk.startsWith('OPEN#'));
export const upload = (r: Played, id: string, tenant = A): any => (r.rows ?? []).find((x) => x.pk === pk(tenant, 'UPLOADS') && x.sk === `UP#${id}`);
export const uploads = (r: Played, tenant = A): any[] => (r.rows ?? []).filter((x) => x.pk === pk(tenant, 'UPLOADS'));
export const marks = (r: Played) => r.calls.filter((c) => c.service === 's3' && /Tagging$/.test(c.op));
export const links = (r: Played) => r.calls.filter((c) => c.op.startsWith('link:'));
export const lines = (r: Played): any[] => r.lines.map((l) => { try { return JSON.parse(l.text); } catch { return { text: l.text }; } });
/** Everything kept about questions, to show that nothing moved. */
export const kept = (r: Played) => JSON.stringify((r.rows ?? []).filter((x) => !x.sk.startsWith('OPEN#')));
export { A, B, NOW, WHO, end, pk, q, type More, type Played, type Step };
