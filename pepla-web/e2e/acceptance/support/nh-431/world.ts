import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ADMIN_FN, ENV, FAKE_AWS, NOW, REPO, eventOf, type Ask, type Call, type Run } from '../nh-394/world';
import { type World430 } from '../nh-430/world';

/**
 * NH-431: a thin runner over NH-394's harness (support/nh-394/ and support/nh-430/ used read-only). It runs the real
 * companyReplyAddress handler once per call in a fresh Node process, exactly as NH-430's run430 does (the same world file, the same
 * settings, the same result line), with one more --import: ./register.mjs, whose hook gives the handler ./refuse-plan.mjs as its
 * DynamoDB client. That file is NH-394's fake client unchanged plus one thing the fake cannot do alone (spec NH-431 section 6):
 *   refusePlan [{ index, code }, ...]   the nth transaction is refused at that position with that reason code (the fake's own refusal),
 *                                       so the first can be ConditionalCheckFailed at the card and the retry a TransactionConflict.
 * With no refusePlan the stand-in passes every call through. No handler logic is copied here.
 * Every company, person and address here is invented test data. Nothing reaches AWS, Postmark or any AI.
 */
export type Refusal = { index: number; code: string } | null;
export type World431 = World430 & { refusePlan?: Refusal[] };
const HERE = __dirname;

/** PUT, GET or DELETE on companyReplyAddress against `w`. `env` replaces ENV keys (undefined drops one). */
export function run431(route: string, ask: Ask, w: World431, env: Record<string, string | undefined> = {}): Run {
  const dir = mkdtempSync(join(tmpdir(), 'nh-431-'));
  writeFileSync(join(dir, 'event.json'), JSON.stringify(eventOf(route, ask)));
  writeFileSync(join(dir, 'world.json'), JSON.stringify({
    tables: structuredClone(w.tables), now: w.now ?? NOW, pageSize: 25, secrets: {}, cognito: { users: [] },
    ...(w.postmarkFail ? { postmarkFail: true } : {}), ...(w.fail ? { fail: w.fail } : {}), ...(w.land ? { landBeforeTransact: { tables: structuredClone(w.land) } } : {}),
    ...(w.failTransactItem ? { failTransactItem: w.failTransactItem } : {}), ...(w.cancelTransactItem ? { cancelTransactItem: w.cancelTransactItem } : {}),
    ...(w.cancelUnreadable ? { cancelUnreadable: w.cancelUnreadable } : {}), ...(w.refusePlan ? { refusePlan: w.refusePlan } : {}),
  }));
  const merged: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...ENV, ...env })) if (v !== undefined) merged[k] = v;
  const r = spawnSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), '--import', join(HERE, 'register.mjs'), join(FAKE_AWS, 'run.mjs'), ADMIN_FN, join(dir, 'event.json')], {
    cwd: dir, encoding: 'utf8', timeout: 60_000, maxBuffer: 64 * 1024 * 1024,
    env: { PATH: `${join(FAKE_AWS, 'bin')}:${process.env['PATH'] ?? ''}`, TEN03_WORLD: join(dir, 'world.json'), AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh431-fake', AWS_SECRET_ACCESS_KEY: 'nh431-fake', POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', ...merged },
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
    error: out.error, calls, tables: out.tables ?? {}, logs: calls.filter((c) => c.service === 'log').map(said),
    mails: calls.filter((c) => c.service === 'postmark' && !c.failed).map((c) => c.message),
  };
}
