import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PoolUser, Row, Run, Tables } from '../rec-14/lambda-harness';
import { REPO } from '../rec-06/lambda-harness';
import type { Extra as Extra061 } from '../rec-06.1/lambda-harness';
import { offersWithoutNh367 } from './offers-lines';

/**
 * NH-367: runs the real manageOffers in a fresh Node process per call (a cold Lambda) against this card's fake AWS (./fake-aws, copied from
 * ../rec-06.1/fake-aws with code added only, each piece marked "NH-367": the core-people tables' keys, and a transaction that names one
 * item twice or holds more than 100 items is refused as DynamoDB refuses it). Every switch of REC-06.1's fake works here too
 * (cancelTransactItem, cancelUnreadable, failTransactItem, landBeforeTransact, landBeforeOp, fail). Nothing reaches AWS.
 *
 * `asBefore: true` runs the same call on a scratch copy of lambda/manageOffers and lambda/shared whose offers.mjs has exactly NH-367's
 * lines taken out again (support/nh-367/offers-lines.ts), so a test can compare an accept with and without this card's change.
 */
export { REPO };
const FAKE_AWS = join(__dirname, 'fake-aws');

function terraformIndexes(): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const dir of [join(REPO, 'infra'), join(REPO, 'talent-flow-infra')]) {
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.tf'))) {
      const text = readFileSync(join(dir, f), 'utf8');
      for (const m of text.matchAll(/global_secondary_index\s*\{([^}]*)\}/g)) {
        const name = /name\s*=\s*"([^"]+)"/.exec(m[1]!)?.[1];
        const hash = /hash_key\s*=\s*"([^"]+)"/.exec(m[1]!)?.[1];
        const range = /range_key\s*=\s*"([^"]+)"/.exec(m[1]!)?.[1];
        if (name && hash) out[name] = range ? [hash, range] : [hash];
      }
    }
  }
  return out;
}
const INDEXES = terraformIndexes();

export type Extra = Extra061 & { failTransactItem?: { index: number; times?: number }; landBeforeTransact?: { tables: Tables }; fail?: { service: string; ops?: string[]; name?: string; message: string; nth?: number } };

function worldOf(tables: Tables, extra: Extra) {
  const { cognito, ...rest } = extra;
  return { indexes: INDEXES, tables: structuredClone(tables), secrets: {}, pageSize: 4, cognito: structuredClone(cognito ?? { users: [] }), ...structuredClone(rest) };
}
const clean = (env: Record<string, string | undefined>) => Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined)) as Record<string, string>;

let beforeDir: string | undefined;
/** A scratch copy of the Lambda with NH-367's offers.mjs lines taken out (made once per test process). */
function beforeCopy(handlerFile: string): string {
  if (!beforeDir) {
    const dir = mkdtempSync(join(tmpdir(), 'nh-367-before-'));
    for (const d of ['manageOffers', 'shared']) cpSync(join(REPO, 'lambda', d), join(dir, 'lambda', d), { recursive: true });
    const offers = join(dir, 'lambda', 'shared', 'recruitment-actions', 'offers.mjs');
    writeFileSync(offers, offersWithoutNh367(readFileSync(offers, 'utf8')));
    rmSync(join(dir, 'lambda', 'shared', 'people-hand-over.mjs'), { force: true });
    beforeDir = dir;
  }
  const rel = handlerFile.slice(join(REPO, 'lambda').length);
  return join(beforeDir, 'lambda', rel);
}

/** Calls `handler` once with `event` in a fresh process. Only the settings given in `env` are set. */
export function runHandler(handler: string, event: unknown, tables: Tables, env: Record<string, string | undefined>, extra: Extra = {}, asBefore = false): Run & { cognito?: { users: PoolUser[] } } {
  const dir = mkdtempSync(join(tmpdir(), 'nh-367-'));
  const worldFile = join(dir, 'world.json');
  writeFileSync(worldFile, JSON.stringify(worldOf(tables, extra)));
  const eventFile = join(dir, 'event.json');
  writeFileSync(eventFile, JSON.stringify(event));
  const file = asBefore ? beforeCopy(handler) : handler;
  const out = execFileSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'run.mjs'), file, eventFile], {
    cwd: dir, encoding: 'utf8', timeout: 30_000, maxBuffer: 32 * 1024 * 1024,
    env: { PATH: process.env['PATH'] ?? '', TEN03_WORLD: worldFile, AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh367-fake', AWS_SECRET_ACCESS_KEY: 'nh367-fake', POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', ...clean(env) },
  });
  const line = out.split('\n').find((l) => l.startsWith('@@TEN03@@'));
  if (!line) throw new Error(`the run printed no result:\n${out.slice(-2000)}`);
  const r = JSON.parse(line.slice('@@TEN03@@'.length));
  return { response: r.response, error: r.error, calls: r.calls, tables: r.tables, cognito: r.cognito };
}
