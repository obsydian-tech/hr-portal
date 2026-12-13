import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO } from '../infra-harness';
import { unmarshall } from '../nh-365/store';
import { A, B, SUB, MAIL, STAFF, authorizerOf } from '../ten-02/world';
import { httpEvent, jwtAuthorizer } from '../ten-02/lambda-harness';

/**
 * NH-369 (ER-05): HR's People list. The server half of the tests runs the real handler (lambda/peopleList/index.mjs) once per call, in a
 * fresh Node process, against ./fake-aws (nh-367's copy plus: an index answers in its sort key's order, pages cut at 1 MB of real item
 * sizes, planted rows in an index answer, a stand-in that ignores ProjectionExpression, and a set clock). Nothing reaches AWS or any AI.
 * Spec: onboarding-cards/specs/NH-369.md. Card notes: ../../cards/nh-369.md.
 */
export { REPO, A, B, SUB, MAIL, STAFF };
export const HANDLER = join(REPO, 'lambda', 'peopleList', 'index.mjs');
export const HANDLER_DIR = join(REPO, 'lambda', 'peopleList');
/** The name the tests give CORE_PEOPLE_TABLE: no code can guess it. */
export const TABLE = 'nh369-core-people-under-test';
export const INDEX = 'by_company';
/** The fields D-369.4 reads, exactly. */
export const PROJECTED = ['kind', 'tenant_id', 'person_id', 'first_name', 'last_name', 'preferred_name', 'status', 'job_title', 'department', 'manager_name', 'start_date', 'location', 'work_type', 'staff_number', 'work_email'];
/** The nine keys of a person in the list answer (D-369.5). */
export const LIST_KEYS = ['person_id', 'first_name', 'last_name', 'preferred_name', 'job_title', 'department', 'manager_name', 'status', 'start_date'].sort();
export const ANSWER_KEYS = ['people', 'total', 'page', 'page_size', 'departments', 'counts', 'capped'].sort();
export const REFUSED = { error: 'Only HR can see the people list' };
export const HEADERS = ['First name', 'Last name', 'Preferred name', 'Job title', 'Department', 'Manager', 'Status', 'Start date', 'Email', 'Location', 'Work type', 'Staff number'];
export const WORDS: Record<string, string> = { NEW: 'New employee', ACTIVE: 'Active', ON_NOTICE: 'On notice', LEFT: 'Left', WITHDRAWN: 'Withdrawn' };
const FAKE_AWS = join(__dirname, 'fake-aws');
export const ONE_MB = 1024 * 1024;

// ---------------------------------------------------------------- people as the by_company index holds them

type AV = Record<string, any>;
export type Row = Record<string, AV>;
export type P = {
  id: string; first: string; last: string; preferred?: string; status?: string; job?: string | null; department?: string | null; manager?: string | null;
  start?: string | null; email?: string; location?: string; workType?: string; staff?: string; tenant?: string; kind?: string; extra?: Record<string, unknown>;
};
const av = (v: unknown): AV => (v === null ? { NULL: true } : typeof v === 'number' ? { N: String(v) } : typeof v === 'boolean' ? { BOOL: v }
  : typeof v === 'object' ? { M: Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, av(x)])) } : { S: String(v) });

/** A uuid v7 shaped id: n in the last part. */
export const pid = (n: number, tag = 'a') => `0193b3c0-${tag.padEnd(4, '0').slice(0, 4)}-7000-8000-${String(n).padStart(12, '0')}`;

/** A PROFILE item as NH-365's builder writes it (people-items.mjs), with the index's projected fields and real-size values. */
export function person(p: P): Row {
  const tenant = p.tenant ?? A;
  const status = p.status ?? 'ACTIVE';
  const item: Record<string, unknown> = {
    pk: `TENANT#${tenant}#PERSON#${p.id}`, sk: 'PROFILE', kind: p.kind ?? 'PROFILE', tenant_id: tenant, person_id: p.id,
    list_key: `${status}#${p.last.toLowerCase()}#${p.first.toLowerCase()}`,
    first_name: p.first, last_name: p.last, status,
    job_title: p.job === undefined ? 'Senior Sales Consultant' : p.job,
    department: p.department === undefined ? 'Sales' : p.department,
    manager_name: p.manager === undefined ? 'Pieter van Wyk' : p.manager,
    manager_id: '0193b3c0-mgr0-7000-8000-000000000001',
    location: p.location ?? 'Johannesburg head office', start_date: p.start === undefined ? '2025-03-01' : p.start,
    work_email: p.email ?? `${p.first.toLowerCase()}.${p.last.toLowerCase().replace(/[^a-z]/g, '')}@${tenant === B ? 'company-b' : 'company-a'}.example`,
    staff_number: p.staff ?? `SB-${p.id.slice(-5)}`, work_type: p.workType ?? 'Full time', version: 3,
    ...(p.preferred !== undefined ? { preferred_name: p.preferred } : {}),
    ...(p.extra ?? {}),
  };
  for (const k of Object.keys(item)) if (item[k] === null) delete item[k];
  return Object.fromEntries(Object.entries(item).map(([k, v]) => [k, av(v)]));
}

const FIRST = ['Thandi', 'Sipho', 'Lerato', 'Pieter', 'Ayesha', 'Johan', 'Nomsa', 'Kagiso', 'Fatima', 'Bongani', 'Zanele', 'Willem', 'Naledi', 'Ruan', 'Palesa'];
const LAST = ['Mokoena', 'Dube', 'Naidoo', 'Botha', 'Khumalo', 'Pillay', 'Nkosi', 'Van der Merwe', 'Mahlangu', 'Smit', 'Ndlovu', 'Govender', 'Zulu', 'Pretorius', 'Molefe', 'Jacobs'];
/** n people of one company, names that repeat (so ties happen), all ACTIVE unless `status` says otherwise. */
export function crowd(n: number, o: { tenant?: string; tag?: string; status?: (i: number) => string; department?: (i: number) => string } = {}): Row[] {
  return Array.from({ length: n }, (_x, i) => person({
    id: pid(i + 1, o.tag ?? (o.tenant === B ? 'b' : 'a')), first: FIRST[i % FIRST.length]!, last: LAST[(i * 7) % LAST.length]!, tenant: o.tenant,
    status: o.status?.(i) ?? 'ACTIVE', department: o.department?.(i) ?? ['Sales', 'Production', 'Transport', 'Finance'][i % 4]!,
  }));
}

// ---------------------------------------------------------------- callers

export type Who = 'hrA' | 'hrB' | 'empA' | 'agentA' | 'noTenant' | 'accessHrA' | 'adminA' | 'managerA' | 'guestA' | 'noGroupsA' | 'oldAdminA' | 'hrAWithTenantInBodyB';
export function authorizer(who: Who): unknown {
  const base = { sub: 'sub-nh369-a', email: 'someone@company-a.example', email_verified: 'true', tenant_id: A };
  switch (who) {
    case 'hrA': case 'hrB': case 'empA': case 'agentA': case 'noTenant': return authorizerOf(who);
    case 'accessHrA': return jwtAuthorizer({ ...base, sub: SUB.hrA, token_use: 'access', 'cognito:groups': '[hr_staff]', 'custom:staff_id': STAFF.hrA });
    case 'adminA': return jwtAuthorizer({ ...base, 'cognito:groups': '[admin]' });
    case 'oldAdminA': return jwtAuthorizer({ ...base, 'cognito:groups': '[TalentFlowAdmin]', 'custom:isAdmin': 'true' });
    case 'managerA': return jwtAuthorizer({ ...base, 'cognito:groups': '[manager perm-recruitment]' });
    case 'guestA': return jwtAuthorizer({ ...base, 'cognito:groups': '[guest]' });
    case 'noGroupsA': return jwtAuthorizer({ ...base, 'cognito:groups': undefined });
    default: throw new Error(who);
  }
}
/** Every caller that must be refused with the people-list words (D-369.1). */
export const NOT_HR: Who[] = ['accessHrA', 'empA', 'managerA', 'adminA', 'oldAdminA', 'guestA', 'noGroupsA', 'agentA'];

// ---------------------------------------------------------------- one call of the real handler

export type Call = { service: string; op?: string; table?: string; input?: any; level?: string; message?: string };
export type Run = { status: number; body: any; raw: string; headers: Record<string, string>; response: any; error?: { name?: string; message: string }; calls: Call[]; logs: string[]; queries: Call[]; dynamo: Call[]; all: string };
export type WorldOpts = {
  /** Rows of the core-people table (index items; the index holds those with tenant_id and list_key). */
  rows?: Row[];
  /** Cut each Query page at this many bytes (default 1 MB, DynamoDB's own page). */
  pageBytes?: number | null;
  /** Cut each Query page at this many rows instead (spreads a small company over pages). */
  pageRows?: number;
  plant?: Row[];
  ignoreProjection?: boolean;
  fail?: unknown;
  now?: string;
};
export type Ask = { route?: 'list' | 'export'; query?: Record<string, string>; headers?: Record<string, string>; body?: unknown; who?: Who; authorizer?: unknown };

export const NOW = '2026-12-12T08:00:00.000Z';

export function call(a: Ask, w: WorldOpts = {}, env: Record<string, string> = { CORE_PEOPLE_TABLE: TABLE }): Run {
  const path = a.route === 'export' ? '/v1/people/export' : '/v1/people';
  const event = httpEvent({ authorizer: a.authorizer ?? authorizer(a.who ?? 'hrA'), query: a.query, headers: a.headers, body: a.body });
  event.routeKey = `GET ${path}`;
  event.rawPath = path;
  event.requestContext.routeKey = `GET ${path}`;
  event.requestContext.http.path = path;
  const dir = mkdtempSync(join(tmpdir(), 'nh-369-'));
  const worldFile = join(dir, 'world.json');
  const eventFile = join(dir, 'event.json');
  const world = {
    tables: { [TABLE]: w.rows ?? [] }, indexes: { [INDEX]: ['tenant_id', 'list_key'] }, secrets: {}, cognito: { users: [] }, tablesOut: false,
    ...(w.pageRows ? { queryPageSize: w.pageRows } : w.pageBytes === null ? {} : { queryPageBytes: w.pageBytes ?? ONE_MB }),
    ...(w.plant ? { indexPlant: { index: INDEX, rows: w.plant } } : {}),
    ...(w.ignoreProjection ? { ignoreProjection: true } : {}),
    ...(w.fail ? { fail: w.fail } : {}),
    now: w.now ?? NOW,
  };
  writeFileSync(worldFile, JSON.stringify(world));
  writeFileSync(eventFile, JSON.stringify(event));
  if (!existsSync(HANDLER)) return { status: NaN, body: null, raw: '', headers: {}, response: undefined, error: { name: 'NotBuilt', message: 'lambda/peopleList/index.mjs does not exist yet (NH-369 builds it)' }, calls: [], logs: [], queries: [], dynamo: [], all: '' };
  const r = spawnSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'run.mjs'), HANDLER, eventFile], {
    cwd: dir, encoding: 'utf8', timeout: 120_000, maxBuffer: 256 * 1024 * 1024,
    env: { PATH: process.env['PATH'] ?? '', TEN03_WORLD: worldFile, AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh369-fake', AWS_SECRET_ACCESS_KEY: 'nh369-fake', POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', ...env },
  });
  const all = `${r.stdout ?? ''}\n${r.stderr ?? ''}`;
  const line = (r.stdout ?? '').split('\n').find((l) => l.startsWith('@@TEN03@@'));
  if (!line) return { status: NaN, body: null, raw: '', headers: {}, response: undefined, error: { name: 'NoResult', message: all.slice(-3000) }, calls: [], logs: [], queries: [], dynamo: [], all };
  const out = JSON.parse(line.slice('@@TEN03@@'.length));
  const response = out.response;
  const raw = typeof response?.body === 'string' ? response.body : JSON.stringify(response?.body ?? null);
  let body: unknown = raw;
  try { body = JSON.parse(raw); } catch { /* the CSV */ }
  const calls = (out.calls ?? []) as Call[];
  const logs = calls.filter((c) => c.service === 'log').map((c) => String(c.message ?? JSON.stringify(c)));
  const headers = Object.fromEntries(Object.entries((response?.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), String(v)]));
  const dynamo = calls.filter((c) => c.service === 'dynamodb');
  return { status: Number(response?.statusCode), body, raw, headers, response, error: out.error, calls, logs, queries: dynamo.filter((c) => c.op === 'Query'), dynamo, all: [...logs, all.replace(line, '')].join('\n') };
}

/** The person_ids of a list answer, in order. */
export const idsOf = (r: Run): string[] => ((r.body?.people ?? []) as { person_id: string }[]).map((p) => p.person_id);
/** Every row of a CSV body (RFC 4180), the header row first. Throws on a malformed file. */
export function csvRows(raw: string): string[][] {
  let s = raw.startsWith('﻿') ? raw.slice(1) : raw;
  const rows: string[][] = [];
  let row: string[] = []; let cell = ''; let i = 0; let quoted = false; let started = false;
  while (i < s.length) {
    const c = s[i]!;
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i += 2; continue; }
      if (c === '"') { quoted = false; i++; continue; }
      cell += c; i++; continue;
    }
    if (c === '"' && cell === '') { quoted = true; started = true; i++; continue; }
    if (c === ',') { row.push(cell); cell = ''; i++; started = true; continue; }
    if (c === '\r' && s[i + 1] === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; started = false; i += 2; continue; }
    if (c === '\n' || c === '\r') throw new Error(`a bare line break at ${i} (lines must end CRLF; breaks inside a value must be quoted)`);
    if (c === '"') throw new Error(`a quote inside an unquoted value at ${i}`);
    cell += c; i++; started = true;
  }
  if (started || cell !== '' || row.length) { row.push(cell); rows.push(row); }
  s = '';
  return rows;
}
/** The log lines a run wrote, parsed where they are JSON. */
export const logObjects = (r: Run): Record<string, any>[] => r.logs.map((l) => { try { return JSON.parse(l); } catch { return { message: l }; } });
export const logsNamed = (r: Run, name: string) => logObjects(r).filter((l) => JSON.stringify(l).includes(name));
export { unmarshall };
