import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fileOf } from '../rec-02/world';
import { runHandler } from '../rec-05/lambda-harness';
import { A, B, D, K, TABLE, av, env, plain, poolUsers, type Run, type Tables } from '../rec-05/world';

/**
 * REC-05.5 (NH-328): the hourly job (lambda/monitorTalentFlowSLAs) run once against REC-05's fake AWS and world, which this file reads
 * and does not change. What it adds: offer rows written straight into the state table in the shape the real createOffer writes
 * (offers.mjs: PK OFFER#<id>, SK OFFER, tenant_id, GSI2PK TENANT#<company>#OFFER, GSI2SK <created_at>#<id>) with their live-lock rows,
 * a fourth company row whose id is not a company id, and a run that can set the page sizes and a keyed read failure (./hook.mjs).
 * All names are made up.
 */
const HOOK = join(__dirname, 'hook.mjs');

/** A company row whose id fails TENANT_ID_PATTERN (capital letters). It must never be read for offers or named in a call or a line. */
export const BAD = 'ten_BADBADBADBADBADBADBADBADBA';
export const DAY = 86_400_000;
/** The run's time: 30 Nov 2026, 08:00 UTC (10:00 in Johannesburg, so "today" for expiry is 2026-11-30). */
export const NOW = '2026-11-30T08:00:00.000Z';
export const iso = (ms: number) => new Date(ms).toISOString();
export const ago = (days: number, hours = 0) => iso(Date.parse(NOW) - days * DAY - hours * 3_600_000);

export const companyOf = (candidate: string) => (candidate.includes('REC05B') ? B : A);
export const gsi2 = (company: string) => `TENANT#${company}#OFFER`;

export type OfferSpec = {
  id: string; candidate: string; state: string; company?: string; expiry?: string; submittedAt?: string; createdAt?: string;
  /** The company the index key names, when a test plants a row under another company's key (AC-5 a). */
  indexCompany?: string; lock?: boolean; salary?: number;
};
/** An offer row as createOffer writes it, moved on to `state` (version 3 past DRAFT), and its live-lock row while it is live. */
export function offer(o: OfferSpec): Row[] {
  const company = o.company ?? companyOf(o.candidate);
  const created = o.createdAt ?? ago(10);
  const row = av({
    PK: `OFFER#${o.id}`, SK: 'OFFER', offer_id: o.id, candidate_id: o.candidate, tenant_id: company, state: o.state, version: o.state === 'DRAFT' ? 1 : 3,
    salary: o.salary ?? 465000, currency: 'ZAR', start_date: '2027-02-01', expiry_date: o.expiry ?? '2026-12-20', role_id: company === B ? K.rb : K.ra, role_title: company === B ? 'Driver' : 'Fleet controller',
    candidate_name: 'Made Up', drafted_by: 'sub-rec055-drafter', drafted_by_name: 'Made Up Drafter', created_at: created, updated_at: created,
    ...(o.submittedAt ? { submitted_at: o.submittedAt } : {}), approval_history: [], history: [],
    GSI2PK: gsi2(o.indexCompany ?? company), GSI2SK: `${created}#${o.id}`,
  });
  const live = o.lock ?? ['DRAFT', 'WAITING_APPROVAL', 'APPROVED', 'SENT'].includes(o.state);
  return live ? [row, av({ PK: `TENANT#${company}#OFFER_LIVE#${o.candidate}`, SK: 'LOCK', tenant_id: company, live_offer_id: o.id })] : [row];
}
type Row = Tables[string][number];

/** The world with these rows added to the state table (after the rows already there, in this order). */
export function withState(t: Tables, rows: Row[]): Tables {
  const out = structuredClone(t);
  out[TABLE.state] = [...(out[TABLE.state] ?? []), ...structuredClone(rows)];
  return out;
}
/** The candidate's SAGA row with these fields set (plain values). */
export function withSaga(t: Tables, candidate: string, set: Record<string, unknown>): Tables {
  const out = structuredClone(t);
  let n = 0;
  out[TABLE.state] = (out[TABLE.state] ?? []).map((r) => {
    const x = plain(r);
    if (x['PK'] !== `CANDIDATE#${candidate}` || x['SK'] !== 'SAGA') return r;
    n++;
    return av({ ...x, ...set });
  });
  if (n !== 1) throw new Error(`withSaga: ${n} rows for ${candidate}`);
  return out;
}
/** The company list with a fourth company row whose id is not a company id (Recruitment on, if it were read). */
export function withBadCompany(t: Tables): Tables {
  const out = structuredClone(t);
  out[TABLE.tenants] = [...(out[TABLE.tenants] ?? []), av({ pk: `TENANT#${BAD}`, sk: 'PROFILE', tenant_id: BAD, name: 'Not a company', status: 'ACTIVE', founding: true, country: 'ZA', created_at: '2026-11-16T00:00:00Z' })];
  return out;
}
/** The company list with this company's row moved to the end (so with a page of one row, a run that reads one page never sees it). */
export function companyLast(t: Tables, company: string): Tables {
  const out = structuredClone(t);
  const rows = out[TABLE.tenants] ?? [];
  const mine = rows.filter((r) => plain(r)['pk'] === `TENANT#${company}` && plain(r)['sk'] === 'PROFILE');
  out[TABLE.tenants] = [...rows.filter((r) => !mine.includes(r)), ...mine];
  return out;
}

export type JobOpts = { page?: number; qpage?: number; fail?: { gsi2: string } | { companies: true }; failName?: string; extra?: Parameters<typeof runHandler>[4] };
/** The hourly job once, at `now`, against the fake AWS, with this card's page sizes and keyed failure (./hook.mjs). */
export function job(t: Tables, now = NOW, o: JobOpts = {}): Run {
  const e = env(now);
  const settings = {
    ...e, NODE_OPTIONS: `${e['NODE_OPTIONS']} --import=${pathToFileURL(HOOK).href}`,
    ...(o.page ? { REC055_PAGE: String(o.page) } : {}), ...(o.qpage ? { REC055_QPAGE: String(o.qpage) } : {}),
    ...(o.fail ? { REC055_FAIL: JSON.stringify(o.fail) } : {}), ...(o.failName ? { REC055_FAIL_NAME: o.failName } : {}),
  };
  return runHandler(fileOf('monitorTalentFlowSLAs'), { version: '0', source: 'aws.events', 'detail-type': 'Scheduled Event', time: now, detail: {} }, t, settings, { cognito: { users: poolUsers() }, ...(o.extra ?? {}) });
}

// ---------------------------------------------------------------- reading a run

export const IDS = /ten_[0-9a-zA-Z]{26}/g;
/** Every company id named anywhere in a value. */
export const companiesIn = (v: unknown) => [...new Set(JSON.stringify(v ?? null).match(IDS) ?? [])].sort();
const S = (v: any) => (v && typeof v === 'object' ? (v.S ?? v.N) : v);
/** The values of a call's ExpressionAttributeValues, as strings. */
export const valuesOf = (c: any) => Object.values(c.input?.ExpressionAttributeValues ?? {}).map(S).map(String);
export const dynamoCalls = (r: Run) => r.calls.filter((c: any) => c.service === 'dynamodb');
export const stateScans = (r: Run) => dynamoCalls(r).filter((c: any) => c.op === 'Scan' && c.table === TABLE.state);
export const companyScans = (r: Run) => dynamoCalls(r).filter((c: any) => c.op === 'Scan' && c.table === TABLE.tenants);
export const gsi2Queries = (r: Run) => dynamoCalls(r).filter((c: any) => c.op === 'Query' && c.table === TABLE.state && c.input?.IndexName === 'GSI2');
/** The GSI2PK value a GSI2 Query names (the key value that starts TENANT#), or null. */
export const gsi2KeyOf = (c: any) => valuesOf(c).find((v) => /^TENANT#.*#OFFER$/.test(v)) ?? null;
export const logLines = (r: Run): string[] => r.calls.filter((c: any) => c.service === 'log').map((c: any) => String(c.message));
/** The job's event lines (one JSON object per line, as its other event lines) with this event name. */
export function eventLines(r: Run, name: string): Record<string, unknown>[] {
  return logLines(r).flatMap((l) => {
    if (!l.includes(name)) return [];
    try { const x = JSON.parse(l); return x && x.event === name ? [x] : []; } catch { return [{ unparsed: l }]; }
  });
}
export const OFFER_LINES = ['OFFER_ROW_SKIPPED', 'OFFER_READ_FAILED', 'SLA_MONITOR_COMPLETE', 'OFFER_EXPIRY_FAILED', 'RECRUITMENT_JOBS_FAILED', 'recruitment_offer_mirror_error', 'Module off, skipped'];
export const offerLogLines = (r: Run) => logLines(r).filter((l) => OFFER_LINES.some((n) => l.includes(n)));

export const rows = (t: Tables, table: string = TABLE.state) => (t[table] ?? []).map(plain);
export const offerOf = (t: Tables, id: string) => rows(t).find((r) => r['PK'] === `OFFER#${id}` && r['SK'] === 'OFFER');
export const sagaOf = (t: Tables, candidate: string) => rows(t).find((r) => r['PK'] === `CANDIDATE#${candidate}` && r['SK'] === 'SAGA') ?? {};
export const offerEvents = (r: Run) => r.calls.filter((c: any) => c.service === 'events' && c.detailType === 'OfferAnswered').map((c: any) => c.detail);

/**
 * The company that owns the row a key value names, read from the world before the run: CANDIDATE#<id> is its SAGA row's company,
 * OFFER#<id> is the offer row's tenant_id, TENANT#<id>... is that company. Null for any other value.
 */
export function ownerOf(before: Tables, v: string): string | null {
  const all = rows(before);
  let m = /^CANDIDATE#(.+)$/.exec(v);
  if (m) return (all.find((r) => r['PK'] === v && r['SK'] === 'SAGA')?.['tenant_id'] as string) ?? null;
  m = /^OFFER#(.+)$/.exec(v);
  if (m) return (all.find((r) => r['PK'] === v && r['SK'] === 'OFFER')?.['tenant_id'] as string) ?? null;
  m = /^TENANT#([^#]+)/.exec(v);
  return m ? m[1]! : null;
}
/** The key values one DynamoDB call or one transaction item names: Key, Item key and the key condition's values. */
export function keyValues(i: any): string[] {
  const out: string[] = [];
  for (const k of ['PK', 'pk']) {
    const v = S(i?.Key?.[k]) ?? S(i?.Item?.[k]);
    if (typeof v === 'string') out.push(v);
  }
  if (i?.KeyConditionExpression) out.push(...Object.values(i.ExpressionAttributeValues ?? {}).map(S).filter((v: any) => typeof v === 'string'));
  return out;
}
export { A, B, D, K, TABLE, av, plain, type Run, type Tables };
