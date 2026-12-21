import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { A, DAILY_HANDLER, EMPLOYEES, NOW, SCHEDULED, TABLE, type Call, type Row, type Run, type WorldOpts } from '../nh-371-daily/world';
import { dailyFunctions, settingsOf } from '../nh-371-daily/terraform';

/**
 * NH-408: one night of lambda/peopleDaily with the old-row company setting LEGACY_TENANT_ID (spec onboarding-cards/specs/NH-408.md, D-408.4).
 * support/nh-371-daily/world.ts exports only daily(), which cannot take a setting, and keeps worldFile, parse and runHandler to itself. So
 * the three are copied here unchanged (INDEXES, worldFile, parse, runHandler: same text as world.ts on develop 6f21e70, only the temp folder
 * prefix differs) and run the same handler against the same ../nh-371-daily/fake-aws, with the same two table settings. world.ts is not edited.
 * legacy: the value of LEGACY_TENANT_ID; '' sets it empty; undefined leaves it out (today's settings).
 */
const FAKE_AWS = join(__dirname, '..', 'nh-371-daily', 'fake-aws');

// ---- copied from support/nh-371-daily/world.ts (keep identical) ----
const INDEXES = { due_dates: ['due', 'due_at'], by_manager: ['mgr_key', 'list_key'], by_company: ['tenant_id', 'list_key'], by_signin: ['user_sub', 'tenant_id'] };

function worldFile(w: WorldOpts, tables: Record<string, Row[]>): string {
  const dir = mkdtempSync(join(tmpdir(), 'nh-408-'));
  const file = join(dir, 'world.json');
  writeFileSync(file, JSON.stringify({
    tables, indexes: INDEXES, secrets: {}, cognito: { users: [] }, postmark: { modes: [] }, now: w.now ?? NOW,
    ...(w.msPerCall ? { msPerCall: w.msPerCall } : {}), ...(w.staleDue ? { staleDue: w.staleDue } : {}), ...(w.pageRows ? { queryPageSize: w.pageRows } : {}),
    ...(w.fail ? { fail: w.fail } : {}), ...(w.clashBeforeTransact ? { clashBeforeTransact: w.clashBeforeTransact } : {}), ...(w.raceBeforeWrite ? { raceBeforeWrite: w.raceBeforeWrite } : {}),
    ...(w.sts ? { sts: w.sts } : {}),
  }));
  return file;
}
function parse(stdout: string, stderr: string, base: Partial<Run> = {}): Run {
  const all = `${stdout ?? ''}\n${stderr ?? ''}`;
  const line = (stdout ?? '').split('\n').find((l) => l.startsWith('@@TEN03@@'));
  if (!line) return { response: undefined, error: { name: 'NoResult', message: all.slice(-3000) }, calls: [], logs: [], dynamo: [], tables: {}, tick: 0, all, ...base };
  const out = JSON.parse(line.slice('@@TEN03@@'.length));
  const calls = (out.calls ?? []) as Call[];
  const logs = calls.filter((c) => c.service === 'log').map((c) => String(c.message ?? JSON.stringify(c)));
  return { response: out.response, error: out.error, calls, logs, dynamo: calls.filter((c) => c.service === 'dynamodb'), tables: out.tables ?? {}, tick: Number(out.tick ?? 0), all: [...logs, all.replace(line, '')].join('\n'), ...base };
}
function runHandler(handler: string, event: unknown, w: WorldOpts, tables: Record<string, Row[]>, env: Record<string, string>): Run {
  if (!existsSync(handler)) return { response: undefined, error: { name: 'NotBuilt', message: `${handler} does not exist yet (NH-371 step B builds it)` }, calls: [], logs: [], dynamo: [], tables: {}, tick: 0, all: '' };
  const file = worldFile(w, tables);
  const eventFile = join(file, '..', 'event.json');
  writeFileSync(eventFile, JSON.stringify(event));
  const r = spawnSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'run.mjs'), handler, eventFile], {
    cwd: join(file, '..'), encoding: 'utf8', timeout: 170_000, maxBuffer: 512 * 1024 * 1024,
    env: { PATH: process.env['PATH'] ?? '', TEN03_WORLD: file, AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh371d-fake', AWS_SECRET_ACCESS_KEY: 'nh371d-fake', POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', ...env },
  });
  return parse(r.stdout ?? '', r.stderr ?? '');
}
// ---- end of the copy ----

/** One night of peopleDaily, as daily() in world.ts, plus LEGACY_TENANT_ID = legacy (left out when undefined). */
export function dailyWith(legacy: string | undefined, w: WorldOpts = {}, event: unknown = SCHEDULED): Run {
  return runHandler(DAILY_HANDLER, event, w, { [TABLE]: w.rows ?? [], [EMPLOYEES]: w.employees ?? [], ...(w.extraTables ?? {}) },
    { CORE_PEOPLE_TABLE: TABLE, EMPLOYEES_TABLE: EMPLOYEES, ...(legacy === undefined ? {} : { LEGACY_TENANT_ID: legacy }) });
}

/** A valid company id that is neither A nor B: what a setting pointing anywhere but var.legacy_tenant_id stands for here. */
export const ELSEWHERE = 'ten_zzzzzzzzzzzzzzzzzzzzzzzzzz';
/**
 * LEGACY_TENANT_ID as infra/ gives it to peopleDaily, in this world: var.legacy_tenant_id is the founding client, played by A; a quoted id is
 * passed as written; any other value (var.founding_tenant_id, a new variable, a local) stands for ELSEWHERE; no setting is left out.
 */
export function deployedLegacy(): { legacy?: string; found: string } {
  const fns = dailyFunctions();
  if (fns.length !== 1) return { found: `${fns.length} peopleDaily functions` };
  const v = settingsOf(fns[0]!.block).get('LEGACY_TENANT_ID');
  if (v === undefined) return { found: 'no LEGACY_TENANT_ID' };
  if (v === 'var.legacy_tenant_id') return { legacy: A, found: v };
  const quoted = /^"(.*)"$/.exec(v);
  return { legacy: quoted ? quoted[1] : ELSEWHERE, found: v };
}
/** One night of peopleDaily with the settings infra/ gives it (the two tables, and LEGACY_TENANT_ID as deployedLegacy() reads it). */
export const dailyDeployed = (w: WorldOpts = {}, event: unknown = SCHEDULED): Run => dailyWith(deployedLegacy().legacy, w, event);
