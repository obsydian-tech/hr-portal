import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { REPO } from '../infra-harness';
import { callOf, type Call } from '../nh-458/calls';
import { A, B, CALLERS, ENV, WORLD, company, eventOf, makeCaller, type Caller, type Result, type Row, type Send } from '../nh-458/world';

/**
 * NH-460 (HD-03 step A): the made-up companies the settings calls run against, and a player that keeps the tables between steps
 * (play.mjs), so a save, a second save and a read of the versions are one story. Every company, person and word is invented.
 * The stand-in AWS is nh-458's: it refuses whatever helpDeskHr's own role refuses.
 */
export { A, B, CALLERS };
export const ZW = 'ten_z4600c0mpanyzw00000000000w';
export const ZM = 'ten_m4600c0mpanyzm00000000000m';
export const NONE = 'ten_n4600c0mpanyn0000000000000';
export const NOW = '2027-01-08T09:00:00.000Z';

/** Words only in company A's saved settings, or only in B's: they may never turn up in the other's answer or in a log line. */
export const MARK_A = 'Marked-460-A';
export const MARK_B = 'Marked-460-B';

/** An Administrator (not HR) of each company. The company comes from the token only. */
const adminOf = (tenant: string, end: string): Caller => makeCaller('admin', ['admin'], { tenant, sub: `sub-admin-${end}`, person: `admin-${end}` });
export const WHO = {
  admin: CALLERS.admin,
  hr: CALLERS.hr,
  hrAdmin: CALLERS.hrAdmin,
  emp: CALLERS.emp,
  manager: CALLERS.manager,
  adminB: adminOf(B, 'b'),
  adminZW: adminOf(ZW, 'zw'),
  adminZM: adminOf(ZM, 'zm'),
  adminNone: adminOf(NONE, 'none'),
  pausedAdmin: makeCaller('admin', ['admin'], { claims: { company_paused: 'true' } }),
} satisfies Record<string, Caller>;

export type Desk = Row[];
/** The companies: A and B in South Africa, one in Zimbabwe, one in Zambia, one with no country. The help desk is on for each. */
export function worldOf(desk: Desk = []): Record<string, unknown> {
  const tenants = (WORLD.tables.tenants as Row[]).filter((r) => r.sk !== 'PROFILE');
  return {
    now: NOW,
    tables: {
      help_desk: desk,
      core_people: WORLD.tables.core_people,
      tenants: [
        ...tenants,
        company(A, { country: 'ZA' }), company(B, { country: 'ZA' }), company(ZW, { country: 'ZW' }), company(ZM, { country: 'ZM' }), company(NONE),
      ],
    },
    users: WORLD.users,
  };
}

// ---------------------------------------------------------------- the five calls

export const GET_ALL = callOf('GET', '/settings');
export const GET_ONE = callOf('GET', '/settings/{type}');
export const PUT = callOf('PUT', '/settings/{type}');
export const VERSIONS = callOf('GET', '/settings/{type}/versions');
export const STANDARD = callOf('POST', '/settings/{type}/standard');
export const FIVE: Call[] = [GET_ALL, GET_ONE, PUT, VERSIONS, STANDARD];

/** `race`: rows another save writes just before this step's first write reaches the table (between its read and its write). */
export type Step = { event?: unknown; race?: Row[]; fail?: { op: string; table?: string; has?: string; secret?: string; cancel?: string[] }; now?: string; module?: string; call?: string; args?: unknown[] };
export type Played = Result & { rows: Row[] };
const at = (c: Call, by: Caller, s: Send = {}): Step => ({ event: eventOf(c, by, s) });
export const getAll = (by: Caller = WHO.admin): Step => at(GET_ALL, by);
export const getOne = (type: string, by: Caller = WHO.admin, s: Send = {}): Step => at(GET_ONE, by, { type, ...s });
export const put = (type: string, expected: unknown, value: unknown, by: Caller = WHO.admin, s: Send = {}): Step =>
  at(PUT, by, { type, body: { expected_version: expected, value }, ...s });
export const putBody = (type: string, body: unknown, by: Caller = WHO.admin): Step => at(PUT, by, { type, body });
export const versions = (type: string, by: Caller = WHO.admin, s: Send = {}): Step => at(VERSIONS, by, { type, ...s });
export const standard = (type: string, expected: unknown, by: Caller = WHO.admin, s: Send = {}): Step => at(STANDARD, by, { type, body: { expected_version: expected }, ...s });

const PLAY = join(__dirname, 'play.mjs');
const REGISTER = join(__dirname, '..', 'nh-458', 'stand-in', 'register.mjs');
/** Runs the steps in order, in one warm helpDeskHr, on one set of tables that each step may change. `repo` is the tree whose lambda/ runs. */
export function play(steps: Step[], desk: Desk = [], repo = REPO, fn: 'helpDeskHr' | 'helpDeskMe' | 'helpDeskReader' = 'helpDeskHr'): Played[] {
  const r = spawnSync(process.execPath, ['--no-warnings', '--import', REGISTER, PLAY], {
    cwd: REPO, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024, timeout: 150_000,
    input: JSON.stringify({ fn, repo, env: { ...ENV[fn], AWS_REGION: 'af-south-1', AWS_LAMBDA_FUNCTION_NAME: fn }, world: worldOf(desk), steps }),
  });
  const last = r.stdout?.trim().split('\n').at(-1) ?? '';
  try { return JSON.parse(last) as Played[]; } catch { throw new Error(`the stand-in run did not finish: ${(r.stderr ?? '').slice(0, 1500)}`); }
}

// ---------------------------------------------------------------- reading an answer

export const statusOf = (r: Played): number | string => (r.threw ? `threw ${r.threw.name}` : r.value?.statusCode);
export const bodyOf = (r: Played): any => { try { return JSON.parse(r.value?.body); } catch { return r.value?.body; } };
export const writes = (r: Played) => r.calls.filter((c) => c.write);
/** One setting out of a one-setting answer. The spec says only "the same for one": the setting itself, or under `setting`, or under `settings.<word>`. */
export function oneOf(r: Played, word: string): any {
  const b = bodyOf(r);
  if (b && typeof b === 'object' && 'version' in b && 'value' in b) return b;
  if (b?.setting && typeof b.setting === 'object') return b.setting;
  return b?.settings?.[word];
}
/** A problem's place as a list of parts: "topics.3.name", "topics[3].name", "/topics/3/name" and ["topics", 3, "name"] are the same. A leading "value" is dropped. */
export function partsOf(path: unknown): string[] {
  const parts = Array.isArray(path) ? path.map(String) : String(path ?? '').split(/[.[\]/]+/).filter((p) => p !== '');
  return parts[0] === 'value' ? parts.slice(1) : parts;
}
/** The settings rows of one company in the table after a step, by sort key. */
export const settingRows = (r: Played, tenant: string): Record<string, Row> =>
  Object.fromEntries(r.rows.filter((x) => x.pk === `TENANT#${tenant}#SETTINGS`).map((x) => [x.sk, x]));
