import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO, type Failure, type Row, type Run, type Tables } from '../rec-03/lambda-harness';

/**
 * NH-421: runs one real handler in a fresh Node process (a cold Lambda) against this card's own copy of NH-356's fake AWS (./fake-aws), which
 * is REC-03's with NH-356's additions and one of this card's. The runner is NH-356's (../nh-356/run.ts) with the folder changed and `drop` added.
 * `offerAppears` makes a change happen once between a check and a write: an offer (row, lock and counter), a waiting decision that is removed or
 * replaced, a stage that moves, a row that is gone (`drop`). Nothing reaches AWS; any AI client is refused.
 */

const FAKE_AWS = join(__dirname, 'fake-aws');

/** A state-table key as DynamoDB stores it. */
export type Key = { PK: { S: string }; SK: { S: string } };
export const key = (pk: string, sk: string): Key => ({ PK: { S: pk }, SK: { S: sk } });

/** One change that appears once: just before the first write touching `before`, or just after the first GetItem of `after`. */
export type Appear = {
  before?: Key;
  after?: Key;
  table?: string;
  put?: Row[];
  /** NH-421: rows that are deleted. */
  drop?: Key[];
  set?: { key: Key; fields?: Row; remove?: string[] }[];
};
/** The first transaction touching `touches` is cancelled with exactly this shape (reasons null or missing: no CancellationReasons). */
export type CancelTx = { touches: Key; reasons?: string[] | null; message?: string };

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

export type Opts = {
  tables: Tables;
  env: Record<string, string | undefined>;
  secrets?: Record<string, Record<string, string>>;
  fail?: Failure;
  offerAppears?: Appear[];
  cancelTx?: CancelTx;
};

/** Calls `handler` once with `event` in a fresh process, over the nh-421 fake. */
export function runHandler421(handler: string, event: unknown, o: Opts): Run {
  const world = {
    indexes: INDEXES, tables: structuredClone(o.tables), secrets: o.secrets ?? {}, pageSize: 4, cognito: { users: [] },
    ...(o.fail ? { fail: o.fail } : {}), ...(o.offerAppears ? { offerAppears: structuredClone(o.offerAppears) } : {}), ...(o.cancelTx ? { cancelTx: structuredClone(o.cancelTx) } : {}),
  };
  const dir = mkdtempSync(join(tmpdir(), 'nh-421-'));
  const worldFile = join(dir, 'world.json');
  const eventFile = join(dir, 'event.json');
  writeFileSync(worldFile, JSON.stringify(world));
  writeFileSync(eventFile, JSON.stringify(event));
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(o.env)) if (v !== undefined) clean[k] = v;
  const out = execFileSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'run.mjs'), handler, eventFile], {
    cwd: dir, encoding: 'utf8', timeout: 60_000, maxBuffer: 32 * 1024 * 1024,
    env: {
      PATH: process.env['PATH'] ?? '', TEN03_WORLD: worldFile, AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh421-fake', AWS_SECRET_ACCESS_KEY: 'nh421-fake',
      POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', ...clean,
    },
  });
  const line = out.split('\n').find((l) => l.startsWith('@@TEN03@@'));
  if (!line) throw new Error(`the run printed no result:\n${out.slice(-2000)}`);
  const r = JSON.parse(line.slice('@@TEN03@@'.length));
  return { response: r.response, error: r.error, calls: r.calls, tables: r.tables };
}
