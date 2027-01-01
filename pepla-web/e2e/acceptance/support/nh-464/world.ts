import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { REPO } from '../infra-harness';
import { callOf } from '../nh-458/calls';
import { A, B, ENV, WORLD, company, eventOf, person, type Caller, type Row, type Send } from '../nh-458/world';
import { DESK, NOW, WHO, bodyOf, requestId, statusOf, type Played, type Step } from '../nh-461/world';
import { answerOf, check, type Answer, type Ask, type Checked, type Run } from '../nh-463/world';
import { CSV, XLSX } from './sheet';

/**
 * NH-464 (HD-07): sheets through the real reader (NH-463's way of running it: the function as the build script makes it) and rows through the real sheet calls (NH-461's player:
 * the tables are kept between the steps of a story). Both stand on NH-458's stand-in AWS, which refuses what the function's own role would refuse.
 */
export const UPLOAD = callOf('POST', '/hr/uploads');
export const CHECK = callOf('POST', '/hr/sheets/check');
export const SAVE = callOf('POST', '/hr/sheets/save');
export const READ = callOf('POST', '/uploads/{id}/check');

// ---------------------------------------------------------------- the reader

export type Line = { row: number; question: string; answer: string; topic: string };
export const line = (row: number, question: string, answer: string, topic = 'Pay'): Line => ({ row, question, answer, topic });
/** A sheet as HR sends it: the type and the file's name go with its kind. */
export const ask = (name: string, bytes: Buffer | string, more: Partial<Ask> = {}): Ask => {
  const b = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes, 'utf8'); const type = more.type ?? (b.subarray(0, 4).toString('latin1') === 'PK\x03\x04' ? XLSX : CSV);
  return { name, bytes: b, type, called: `Zanele-private-${name.replace(/\W+/g, '-')}.${type === CSV ? 'csv' : 'xlsx'}`, ...more, row: { for: 'sheet', ...more.row } };
};
/** One line for what an answer was: READY, a code (with the columns), or what went wrong. */
export const word = (a: Answer): string => { if (a.threw) return `threw ${a.threw}`; const b = answerOf(a); return a.value?.statusCode !== 200 ? `${a.value?.statusCode} ${b?.error ?? b?.message ?? ''}` : b.state === 'REFUSED' ? [b.code, ...(b.columns ?? [])].join(' ') : String(b.state); };
export const first = (c: Checked): any => answerOf(c.answers[0]!);
/** NH-505: one more file of the day. */
export const counts = (c: { op: string; key: unknown }): boolean => c.op === 'UpdateItem' && String((c.key as { sk?: { S?: string } } | null)?.sk?.S).startsWith('COUNT#');
/** What holds for every look at a sheet: nothing is written but the day's count (NH-505), the row of the upload stays as it was, and no word of it is in a log. */
export function reads(r: Run, secret: string[] = []): string[] {
  const bad: string[] = [];
  for (const c of r.checked) {
    if (c.answers.some((a) => { const w = a.calls.filter((x) => x.write); return w.filter(counts).length > 1 || w.some((x) => !counts(x)); })) bad.push(`${c.ask.name}: something was written`);
    if (c.answers.some((a) => a.calls.some((x) => x.error))) bad.push(`${c.ask.name}: the role refused something`);
    if (c.words.length || c.files.length) bad.push(`${c.ask.name}: words or a file were kept`);
    if (c.row['state'] !== 'WAITING' || ['code', 'file', 'rows', 'words_bytes', 'parts'].some((k) => k in c.row)) bad.push(`${c.ask.name}: the upload's row changed`);
    for (const a of c.answers) if (a.value && Object.entries(a.value.headers ?? {}).find(([k]) => k.toLowerCase() === 'cache-control')?.[1] !== 'no-store') bad.push(`${c.ask.name}: no "no-store"`);
  }
  for (const s of ['Zanele-private', 'help-desk-incoming/', ...secret]) if (r.printed.includes(s)) bad.push(`the log holds "${s}"`);
  if (r.stray.length) bad.push(`called ${r.stray.join(', ')}`);
  return bad;
}
export { check };

// ---------------------------------------------------------------- the sheet calls

type More = Omit<Step, 'event' | 'fn'>;
const at = (c: typeof SAVE, by: Caller, s: Send, more: More): Step => ({ fn: c.fn, event: eventOf(c, by, s), ...more });
export const judge = (rows: unknown, by: Caller = WHO.hr, more: More = {}, s: Send = {}): Step => at(CHECK, by, { body: { rows }, ...s }, more);
export const save = (rows: unknown, by: Caller = WHO.hr, more: More = {}, s: Send = {}): Step => at(SAVE, by, { body: { rows }, ...s }, more);
export const file = (more: Record<string, unknown> = {}) => ({ for: 'sheet', name: 'Answers.xlsx', type: XLSX, size: 4096, request_id: requestId(), ...more });
/** With `null` the call's own body is sent: a file with a reply (nh-458). */
export const upload = (body: unknown = file(), by: Caller = WHO.hr, more: More = {}, s: Send = {}): Step => at(UPLOAD, by, { ...(body === null ? {} : { body }), ...s }, more);

/** `n` good rows from row 2 on, each with its own question. */
export const many = (n: number, from = 2, word = 'Question'): Line[] => Array.from({ length: n }, (_x, i) => line(from + i, `${word} number ${from + i}?`, `Answer to number ${from + i}.`, i % 2 ? 'Leave' : 'Pay'));
/** The item rows of a company. */
export const itemsOf = (r: Played, tenant = A): any[] => r.rows.filter((x) => x.pk === `TENANT#${tenant}#ITEMS`);
export const titlesOf = (r: Played, tenant = A): string[] => itemsOf(r, tenant).map((x) => x.title).sort();
/** Each row of an answer as "row: exists" or "row: field CODE, …" or "row: ready". */
export const verdicts = (r: Played): string[] => (bodyOf(r)?.rows ?? []).map((x: any) => `${x.row}: ${x.exists ? ['exists', ...x.problems.map((p: any) => `${p.field} ${p.code}`)].join(', ') : x.problems.length ? x.problems.map((p: any) => `${p.field} ${p.code}`).sort().join(', ') : 'ready'}`);
export const said = (r: Played): string => { const b = bodyOf(r); return `${statusOf(r)}${b?.error ? ` ${b.error}` : ''}${b?.field ? ` ${b.field}` : ''}${b?.added !== undefined ? ` added ${b.added} already ${b.already}` : ''}`; };

const PLAY = join(__dirname, '..', 'nh-461', 'play.mjs');
const REGISTER = join(__dirname, '..', 'nh-458', 'stand-in', 'register.mjs');
/** NH-461's player, with what a signed link was made with written down (link.mjs). */
export function play(steps: Step[], desk: Row[] = DESK): Played[] {
  const world = {
    now: NOW, users: WORLD.users,
    tables: {
      help_desk: desk, core_people: [...(WORLD.tables.core_people as Row[]), person(A, { id: 'packing-a', sub: 'sub-packing-a', department: 'Packing' })],
      tenants: [...(WORLD.tables.tenants as Row[]).filter((r) => r.sk !== 'PROFILE'), company(A, { country: 'ZA' }), company(B, { country: 'ZA' })],
    },
  };
  const r = spawnSync(process.execPath, ['--no-warnings', '--import', REGISTER, '--import', join(__dirname, 'link.mjs'), PLAY], {
    cwd: REPO, encoding: 'utf8', maxBuffer: 1024 * 1024 * 1024, timeout: 120_000, input: JSON.stringify({ repo: REPO, env: { ...ENV.helpDeskMe, ...ENV.helpDeskHr, AWS_REGION: 'af-south-1' }, world, steps }),
  });
  const last = r.stdout?.trim().split('\n').at(-1) ?? '';
  try { return JSON.parse(last) as Played[]; } catch { throw new Error(`the stand-in run did not finish: ${(r.stderr ?? '').slice(0, 1500)}`); }
}
