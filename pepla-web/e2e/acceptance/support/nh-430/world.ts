import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ADMIN_FN, ENV, FAKE_AWS, NOW, REPO, eventOf, type Ask, type Call, type Run, type Tables, type World } from '../nh-394/world';

/**
 * NH-430: a thin runner over NH-394's harness (support/nh-394/, used read-only: FAKE_AWS, ENV and eventOf). It runs the real
 * companyReplyAddress handler once per call in a fresh Node process, as NH-394's call() does, and also hands the fake the three ways to
 * refuse a transaction that call() does not pass on (spec NH-430 section 6, round 1 F-3):
 *   failTransactItem   { index, times? }          the item at that position fails its condition (ConditionalCheckFailed, the rest None)
 *   cancelTransactItem { index, code, times? }    the item at that position is refused with that reason code (for example TransactionConflict)
 *   cancelUnreadable   { reasons?, times? }       refused with the given list of codes, or with no list at all
 * Every company, person and address here is invented test data. Nothing reaches AWS, Postmark or any AI.
 */
export type Refuse = {
  failTransactItem?: { index: number; times?: number };
  cancelTransactItem?: { index: number; code: string; times?: number };
  cancelUnreadable?: { reasons?: string[]; times?: number };
};
export type World430 = World & Refuse;

/** PUT, GET or DELETE on companyReplyAddress against `w` (the refusals included). `env` replaces ENV keys (undefined drops one). */
export function run430(route: string, ask: Ask, w: World430, env: Record<string, string | undefined> = {}): Run {
  const dir = mkdtempSync(join(tmpdir(), 'nh-430-'));
  writeFileSync(join(dir, 'event.json'), JSON.stringify(eventOf(route, ask)));
  writeFileSync(join(dir, 'world.json'), JSON.stringify({
    tables: structuredClone(w.tables), now: w.now ?? NOW, pageSize: 25, secrets: {}, cognito: { users: [] },
    ...(w.postmarkFail ? { postmarkFail: true } : {}), ...(w.fail ? { fail: w.fail } : {}), ...(w.land ? { landBeforeTransact: { tables: structuredClone(w.land) } } : {}),
    ...(w.failTransactItem ? { failTransactItem: w.failTransactItem } : {}), ...(w.cancelTransactItem ? { cancelTransactItem: w.cancelTransactItem } : {}),
    ...(w.cancelUnreadable ? { cancelUnreadable: w.cancelUnreadable } : {}),
  }));
  const merged: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...ENV, ...env })) if (v !== undefined) merged[k] = v;
  const r = spawnSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'run.mjs'), ADMIN_FN, join(dir, 'event.json')], {
    cwd: dir, encoding: 'utf8', timeout: 60_000, maxBuffer: 64 * 1024 * 1024,
    env: { PATH: `${join(FAKE_AWS, 'bin')}:${process.env['PATH'] ?? ''}`, TEN03_WORLD: join(dir, 'world.json'), AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh430-fake', AWS_SECRET_ACCESS_KEY: 'nh430-fake', POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', ...merged },
  });
  const line = (r.stdout ?? '').split('\n').find((l) => l.startsWith('@@TEN03@@'));
  if (!line) throw new Error(`the run of ${ADMIN_FN.replace(REPO + '/', '')} printed no result:\n${((r.stdout ?? '') + (r.stderr ?? '')).slice(-3000)}`);
  const out = JSON.parse(line.slice('@@TEN03@@'.length));
  const response = out.response;
  let body: any = response?.body;
  try { body = typeof body === 'string' && body ? JSON.parse(body) : body; } catch { /* not JSON */ }
  const calls: Call[] = out.calls ?? [];
  const said = (c: Call): string => `${typeof c.message === 'string' ? c.message : JSON.stringify(c.message)}${c.extra === undefined ? '' : ' ' + JSON.stringify(c.extra)}`;
  return {
    status: response?.statusCode, body, raw: typeof response?.body === 'string' ? response.body : JSON.stringify(response?.body ?? null), response, responses: [response],
    error: out.error, calls, tables: (out.tables ?? {}) as Tables, logs: calls.filter((c) => c.service === 'log').map(said),
    mails: calls.filter((c) => c.service === 'postmark' && !c.failed).map((c) => c.message),
  };
}
