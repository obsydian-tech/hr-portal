import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO, SEED, nalekoGroups, type Tables } from '../nh-389/world';
import { A, B, CALLERS, NOW, makeCaller, type Caller, type Row } from '../nh-458/world';
import { answerOf, said } from '../nh-463/world';
import { check, type Answer, type Ask, type Checked, type Run } from '../nh-468/photo-world';

/**
 * NH-505: a day's count of files. The files go through the real "check it" call as NH-468's tests send them (../nh-468/photo-world.ts: the function as the build script makes
 * it, on a stand-in AWS that refuses what its role would refuse); here the counts stay from file to file. Every person and company is invented.
 */
export const TODAY = '2027-01-08';
export type Kind = 'files-own' | 'files-hr';
export const MOST: Record<Kind, number> = { 'files-own': 20, 'files-hr': 100 };
export const WORDS = (n: number) => `You have sent ${n} files today. You can send more tomorrow.`;
const sk = (sub: string, kind: string, day: string) => `COUNT#${day}#${sub}#${kind}`;
/** The row of spec 4.2, as it stands after `n` files. */
export const had = (by: Caller, kind: Kind, n: number, day = TODAY): Row => ({ pk: `TENANT#${by.tenant}#UPLOADS`, sk: sk(by.sub, kind, day), tenant_id: by.tenant!, n, expires_at: Math.floor(Date.parse(`${day}T06:00:00.000Z`) / 1000) + 172_800 });

export const ONE = CALLERS.emp;
export const TWO = CALLERS.emp2;
export const HR = CALLERS.hr;
/** The same sign-in as ONE, in company B. */
export const ONE_IN_B = makeCaller('emp', ['employee'], { tenant: B, person: 'emp-b' });
export const HR_IN_B = makeCaller('hr', ['hr_staff'], { tenant: B, person: 'hr-b' });

const FOR: Record<string, Record<string, unknown>> = { question: { for: 'question' }, reply: { for: 'reply', question_id: 'q-1' }, document: { for: 'document' }, sheet: { for: 'sheet' } };
/** A file for this purpose. `null`: it never arrived, the quickest way to use one up. */
export const send = (by: Caller, purpose: keyof typeof FOR | string, bytes: Buffer | null = null, more: Partial<Ask> = {}): Ask => ({ name: `${purpose} of ${by.sub}`, by, bytes, size: bytes?.length ?? 5000, ...more, row: { ...FOR[purpose], ...more.row } });
export const times = (n: number, make: (i: number) => Ask): Ask[] => Array.from({ length: n }, (_x, i) => make(i));
export const day = (asks: Ask[], rows: Row[] = [], atOnce = 1): Promise<Run> => check(asks, atOnce, Infinity, { rows });

/** Each count as "A sub-emp-a files-own 2027-01-08: 20". */
export const tally = (c: Checked | undefined): string[] => (c?.counts ?? []).map((r) => { const [, d, sub, kind] = r.sk.split('#'); return `${{ [`TENANT#${A}#UPLOADS`]: 'A', [`TENANT#${B}#UPLOADS`]: 'B' }[r.pk] ?? r.pk} ${sub} ${kind} ${d}: ${r['n']}`; }).sort();
export const line = (by: Caller, kind: Kind, n: number, d = TODAY): string => `${by.tenant === A ? 'A' : 'B'} ${by.sub} ${kind} ${d}: ${n}`;
export const isCount = (k: { op: string; key: unknown }): boolean => k.op === 'UpdateItem' && String((k.key as { sk?: { S?: string } } | null)?.sk?.S).startsWith('COUNT#');
/** What an answer was, in one line: "READY", "BROKEN", "409 {…}", "429 {…}", "threw …". */
export { said, answerOf };
export const LIMIT = (n: number): string => `429 {"error":"DAILY_LIMIT","limit":${n}}`;
/** Everything that is wrong with the answer to somebody at the limit: the exact body, nothing fetched, nothing written, the upload as it was. */
export function stopped(c: Checked, limit: number, a: Answer = c.answers[0]!): string[] {
  const bad: string[] = []; const no = (why: string) => bad.push(`${c.ask.name}: ${why}`);
  if (a.value?.statusCode !== 429 || JSON.stringify(Object.entries(answerOf(a) ?? {}).sort()) !== JSON.stringify([['error', 'DAILY_LIMIT'], ['limit', limit]])) no(said(a));
  if (!/no-store/i.test(JSON.stringify(a.value?.headers ?? {}))) no('the answer may be stored');
  for (const k of a.calls) if (k.service !== 'dynamodb') no(`asked ${k.service} for ${k.op}`); else if (k.write && (!isCount(k) || k.error !== 'ConditionalCheckFailedException')) no(`wrote: ${k.op} ${JSON.stringify(k.key)}`);
  if (c.row['state'] !== 'WAITING' || ['code', 'file', 'words_bytes', 'parts'].some((k) => k in c.row)) no(`the row changed: ${JSON.stringify(c.row)}`);
  if (c.files.length || c.words.length) no('something of the file was kept');
  return bad;
}
/** True of every run: no request outside a call, nothing private in the log, and no count in any answer but the 429. */
export function always(r: Run): string[] {
  const bad = r.stray.map((c) => `a request outside any call: ${c}`);
  for (const s of ['Zanele-private', 'help-desk-incoming/', 'help-desk/ten_', 'COUNT#', 'upl_nh468', ...new Set(r.checked.map((c) => (c.ask.by ?? ONE).sub)), '@nh458.example']) if (r.printed.includes(s)) bad.push(`the log holds "${s}": ${r.printed.slice(Math.max(0, r.printed.indexOf(s) - 150)).slice(0, 300)}`);
  for (const c of r.checked) for (const a of c.answers) {
    if (a.calls.some((k) => k.error === 'AccessDeniedException' && k.service === 'dynamodb')) bad.push(`${c.ask.name}: the role refuses it`);
    if (a.calls.filter(isCount).length > 1) bad.push(`${c.ask.name}: counted more than once`);
    if (a.value && a.value.statusCode !== 429 && /limit|count|files-(own|hr)|"n"|left/i.test(JSON.stringify(Object.keys({ ...answerOf(a), ...answerOf(a)?.file })) + (answerOf(a)?.error ?? ''))) bad.push(`${c.ask.name}: the answer tells of a count: ${a.value.body}`);
  }
  return bad;
}
export const limitLines = (r: Run): any[] => r.printed.split('\n').filter((l) => l.includes('HELP_DESK_FILE_LIMIT')).map((l) => JSON.parse(l));
export { NOW, type Run };

/** The dev seed, run at a given moment. */
export function seedAt(at: string, tables: Tables = {}): { code: number; stderr: string; tables: Tables; calls: { op: string; table?: string }[] } {
  const dir = mkdtempSync(join(tmpdir(), 'nh-505-seed-'));
  try {
    writeFileSync(join(dir, 'world.json'), JSON.stringify({ tables, cognito: { groups: { naleko: nalekoGroups(), tf: [] }, users: { naleko: {}, tf: {} }, nosub: [] }, secrets: {}, missing: [] }));
    const r = spawnSync('python3', ['-I', join(__dirname, 'seed-at.py'), String(Date.parse(at) / 1000), join(__dirname, '..', 'nh-459', 'seed-run.py'), SEED, join(dir, 'world.json'), join(dir, 'after.json')], { cwd: REPO, encoding: 'utf8', timeout: 180_000, maxBuffer: 64 * 1024 * 1024 });
    const stderr = r.stderr ?? '';
    let after; try { after = JSON.parse(readFileSync(join(dir, 'after.json'), 'utf8')); } catch { throw new Error(`the seed did not finish: ${stderr.slice(-1500)}`); }
    return { code: r.status === 0 ? Number(after.code) : (r.status ?? 1), stderr, tables: after.tables, calls: after.calls };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
