import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { LAMBDA, REPO, conditionsHold, httpEvent, runHandler, runProbe, runScript, type Failure, type ProbeStep, type Row, type Tables } from './support/nh-250/lambda-harness';
import { A, AGENT_SECRET, B, ID, SUB, TABLE, ask, authorizerOf, av, bodyOf, calls, describe, fileOf, interview, packTables, plain, rowsOf, settings, statusOf, writes } from './support/nh-250/world';
import { C } from './support/nh-250/callers';
import { LOCKED_TYPES, defaultOf } from './support/nh-250/standard';

/**
 * NH-250 · REC-12 before prod: a missing locked setting version must stop, and old versions must not expire. Amber (D-250.5).
 * One test per acceptance criterion, written from the card before any code. Spec: /mnt/project-files/onboarding-cards/specs/NH-250.md
 * (decisions D-250.1 to D-250.9 in onboarding-cards/DECISIONS.md). Notes and the bar ("What these tests must catch"):
 * onboarding-cards/specs/NH-250-tests-for-review.md.
 *
 * AC-1 to AC-7 and AC-14 run the real lambda/shared/recruitment-settings.mjs and the real handlers, each call in a fresh Node process, against
 * a fake AWS (support/nh-250/fake-aws, NH-252's copy unchanged). AC-8 to AC-10 run the real script scripts/recruitment/remove-config-expiry.mjs
 * as a child process on the same fake. AC-11 reads code and Terraform as text. AC-12 is judged by the older locked suites themselves (named
 * below) plus a text check here. AC-13 runs on pepla-dev only (@pepla-dev, read only). Nothing here calls AWS or any AI.
 *
 * The world: company A with the real Standard pack (every type at version 1), then SLA_THRESHOLDS and INTELLIGENCE_RULES at versions 1, 3, 4
 * and 5 (5 active, 1, 3 and 4 kept inactive), and NO version 2 row: that is the missing locked row of the card. Candidates are locked
 * (settingVersions) to the active version of every type except the one a test names.
 *
 * Pinned by the test writer where the card is silent (each is in the review notes for the BA to confirm):
 *  - D-T-250.1 The error's own fields are judged as the probe reads them: name 'SettingVersionMissing', type and version from the lock, an
 *    instance of the exported SettingVersionMissingError, and no other own field than name, message, stack, type and version.
 *  - D-T-250.2 "One line per stopped read" is judged per run: a run that stops on one candidate writes exactly one SETTING_VERSION_MISSING
 *    line for it, whichever file writes it (the shared reader or the caller's catch); a second request in a run that hits the same cached
 *    stopped read (AC-2's cache, AC-14's second interview of one candidate) is not a second read and may log at most once more.
 *  - D-T-250.3 A "DynamoDB error on the same read" (AC-5, AC-6, AC-14 controls) is a ThrottlingException thrown by the fake on the
 *    GetItem of the missing version row (found by its key in the run that stops), in the same world.
 *  - D-T-250.4 monitorTalentFlowSLAs is judged on its gone-quiet pass (touchQuiet): with c2 locked to a missing row, c1's quiet_checked_at is
 *    set exactly as in the same run with c2 whole, c2's is not, its existing quiet_touch_error line names c2, and the run completes.
 *  - D-T-250.5 submitVote (AC-5) is the candidate's own route POST /candidates/{id}/votes with a Strong No (it reads REJECTION_RULES before it
 *    writes). The REC-07 route POST /v1/interviews/{id}/votes reads the settings after its write; it is on the leftover list, not tested here.
 *  - D-T-250.7 Rule 3's re-read stops when the re-read finds no candidate row (the row is gone). A row that is there but holds no lock at all
 *    after the first-lock write lost (a row with no company: the write's company condition can never pass) reads as an unlocked candidate,
 *    as today, so REC-02's locked answer on such a row (rec-08 AC-2: 409 NOT_OPEN) stays. The part-locked path stops on any re-read with no
 *    version for that type.
 *  - D-T-250.6 The script's output has one line per count, the number last on the line, named by these words: "scanned", "with an expiry",
 *    "changed" or "would change", "past their expiry", "left alone", "stopped", "failed".
 */

const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS or reads files.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};
const CONFIG = TABLE.config;
const SCRIPT = join(REPO, 'scripts', 'recruitment', 'remove-config-expiry.mjs');
const SETTINGS_FILE = join(LAMBDA, 'shared', 'recruitment-settings.mjs');
const MISSING = 'SettingVersionMissing';
const LINE = /SETTING_VERSION_MISSING type=([A-Z_]+) version=(\d+) candidate=(\S+)/;
const WRITE_OPS = /PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems/;
const env = { STATE_TABLE_NAME: TABLE.state, CONFIG_TABLE_NAME: CONFIG };
const clone = <T>(v: T): T => structuredClone(v);
const read = (...p: string[]) => readFileSync(join(REPO, ...p), 'utf8');

// ---------------------------------------------------------------- the world

/** The marker each built version's data carries, so a test can tell which version it got. */
const slaOf = (v: number) => ({ ...defaultOf('SLA_THRESHOLDS'), feedbackDueHours: 40 + v, quietAfterDays: v + 1 });
const rulesOf = (v: number) => {
  const d = defaultOf('INTELLIGENCE_RULES');
  return { ...d, rules: d.rules.map((r: any, n: number) => (n === 0 ? { ...r, description: `NH250 rules version ${v}` } : r)) };
};
const DATA: Record<string, (v: number) => any> = { SLA_THRESHOLDS: slaOf, INTELLIGENCE_RULES: rulesOf };
const TOP = 5;
const versionRow = (company: string, type: string, v: number, data: any, active: boolean): Row =>
  av({
    PK: `TENANT#${company}`, SK: `CONFIG#${type}#v${v}`, ...(active ? { GSI1PK: `TENANT#${company}#ACTIVE`, GSI1SK: `CONFIG#${type}` } : {}),
    tenant_id: company, configType: type, version: v, isActive: active, data, createdAt: `2026-11-1${v}T08:00:00.000Z`,
  });
/**
 * Company A with SLA_THRESHOLDS and INTELLIGENCE_RULES at 1, 3, 4, 5 (5 active) and no version 2. `v2` adds the version 2 row of
 * `v2.type`: with its data, or with data null (`null`), or with no data attribute at all (`absent`).
 */
let built: Tables | undefined;
function world(v2?: { type: string; data: 'real' | 'null' | 'absent' }): Tables {
  if (!built) {
    const t = packTables();
    const rows = t[CONFIG]!.filter((r) => !['SLA_THRESHOLDS', 'INTELLIGENCE_RULES'].some((type) => (r['SK'] as any)?.S === `CONFIG#${type}#v1` && (r['PK'] as any)?.S === `TENANT#${A}`));
    for (const type of ['SLA_THRESHOLDS', 'INTELLIGENCE_RULES']) for (const v of [1, 3, 4, 5]) rows.push(versionRow(A, type, v, DATA[type]!(v), v === TOP));
    t[CONFIG] = rows;
    built = t;
  }
  const t = clone(built);
  if (v2) {
    const r = versionRow(A, v2.type, 2, v2.data === 'real' ? DATA[v2.type]!(2) : null, false);
    if (v2.data === 'absent') delete r['data'];
    t[CONFIG]!.push(r);
  }
  return t;
}
/** The active version of every locked type in world(): the pack's 1, and 5 for the two built types. */
const ACTIVE_LOCK = (): Record<string, number> => Object.fromEntries(LOCKED_TYPES.map((t) => [t, ['SLA_THRESHOLDS', 'INTELLIGENCE_RULES'].includes(t) ? TOP : 1]));
const lockWith = (over: Record<string, number>) => ({ ...ACTIVE_LOCK(), ...over });
const sagaRow = (t: Tables, id: string) => t[TABLE.state]!.find((r) => (r['PK'] as any)?.S === `CANDIDATE#${id}` && (r['SK'] as any)?.S === 'SAGA')!;
/** The world with candidate `id`'s row locked to `lock` (undefined: no settingVersions at all). */
function withLock(t: Tables, id: string, lock: Record<string, number> | undefined): Tables {
  const out = clone(t);
  const r = sagaRow(out, id);
  if (lock === undefined) delete r['settingVersions'];
  else r['settingVersions'] = { M: Object.fromEntries(Object.entries(lock).map(([k, v]) => [k, { N: String(v) }])) };
  return out;
}
/** The candidate as a handler holds it (plain values), from the world. */
const candidate = (t: Tables, id: string) => plain(sagaRow(t, id));
const probe = (steps: ProbeStep[], t: Tables, fail?: Failure) => runProbe(steps, { tables: t, env, ...(fail ? { fail } : {}) });
const stepCalls = (calls0: any[], n: number) => {
  const out: any[] = [];
  let on = false;
  for (const c of calls0) {
    if (c.service === 'step') { on = c.n === n; continue; }
    if (on) out.push(c);
  }
  return out;
};
const logLines = (r: { calls: any[] }) => r.calls.filter((c: any) => c.service === 'log').map((c: any) => `${c.message}${c.extra === undefined ? '' : ' ' + JSON.stringify(c.extra)}`);
const missingLines = (r: { calls: any[] }) => logLines(r).filter((l) => l.includes('SETTING_VERSION_MISSING'));
const dbWrites = (r: { calls: any[] }) => calls(r).filter((c) => c.service === 'dynamodb' && WRITE_OPS.test(c.op));
const configGets = (r: { calls: any[] }) => calls(r).filter((c) => c.service === 'dynamodb' && c.op === 'GetItem' && c.table === CONFIG).map((c) => String(c.input?.Key?.SK?.S));
/** What a stopped read's error may never carry: any saved setting value of the active (or any) version. */
const SECRETS = ['NH250 rules version', '"feedbackDueHours"', 'quietAfterDays', 'RULE-SLA-001', 'interviewer_reminder'];
const carries = (e: any) => SECRETS.filter((s) => JSON.stringify({ message: e?.message, own: e?.own, stack: e?.stack }).includes(s));

/** The nth GetItem (any table) of a run that reads `sk` of the config table: the call a DynamoDB error is planted on (D-T-250.3). */
function nthGetOf(r: { calls: any[] }, sk: string): number {
  const gets = calls(r).filter((c) => c.service === 'dynamodb' && c.op === 'GetItem');
  const at = gets.findIndex((c) => c.table === CONFIG && c.input?.Key?.SK?.S === sk);
  expect(at, `the run reads ${sk} (the read to throttle)`).toBeGreaterThanOrEqual(0);
  return at + 1;
}
const throttleNth = (nth: number): Failure => ({ service: 'dynamodb', ops: ['GetItem'], nth, message: 'Rate exceeded', name: 'ThrottlingException' });

const env250 = () => settings({ ROLES_TABLE_NAME: 'talent-flow-roles' });
const invoke = (handler: string, event: unknown, t: Tables, fail?: Failure) =>
  runHandler(fileOf(handler), event, { tables: t, secrets: { [AGENT_SECRET]: { AWSCURRENT: 'nh250-agent-key' } }, env: env250(), cognito: { users: [] }, ...(fail ? { fail } : {}) });
const stream = (t: Tables, ids: string[]) => ({ Records: ids.map((id, i) => ({ eventID: `nh250-${i}`, eventName: 'MODIFY', dynamodb: { NewImage: sagaRow(t, id) } })) });
const SCHEDULED = { source: 'aws.events', 'detail-type': 'Scheduled Event', detail: {} };
const tilesAsk = (t: Tables, fail?: Failure) => ask('getIntelligenceTiles', C.recruiter, { rawPath: '/v1/intelligence/tiles' }, { tables: t, ...(fail ? { fail } : {}) });
const tilesOf = (r: any, id: string) => (bodyOf(r)?.tiles ?? []).filter((x: any) => x.entityId === id);

// ---------------------------------------------------------------- the script

const counts = (out: string) => {
  const lines = out.split('\n');
  const n = (re: RegExp) => {
    const l = lines.find((x) => re.test(x));
    const m = l ? /(\d+)\D*$/.exec(l) : null;
    return m ? Number(m[1]) : undefined;
  };
  return { scanned: n(/scanned/i), withExpiry: n(/with an expiry/i), change: n(/would change|changed/i), past: n(/past their expiry/i), leftAlone: n(/left alone/i), stopped: n(/stopped/i), failed: n(/failed/i) };
};
const FUTURE = 4102444800; // 2100-01-01
const PAST = 1000000000; // 2001-09-09
/** The script world (AC-9): company A and B, versions 1 and 2 inactive with expiresAt, version 3 active with none; other rows. */
function scriptWorld(): Tables {
  const rows: Row[] = [];
  const inactive = (c: string, type: string, v: number, exp: number) => {
    const r = versionRow(c, type, v, { n: v, note: `${type} ${v}` }, false);
    r['expiresAt'] = { N: String(exp) };
    return r;
  };
  // Order matters: the fake scans in pages of 3 rows, and every page holds a row to change (AC-9's three pages).
  rows.push(inactive(A, 'RETENTION', 1, FUTURE), versionRow(A, 'RETENTION', 3, { n: 3 }, true), av({ PK: `TENANT#${A}`, SK: 'AUDIT#RETENTION#2026-11-12T08:00:00.000Z', tenant_id: A, to_version: 3, expiresAt: FUTURE }));
  rows.push(inactive(A, 'RETENTION', 2, PAST), av({ PK: `TENANT#${A}`, SK: 'PACK#RECRUITMENT', tenant_id: A, expiresAt: FUTURE }), inactive(B, 'RETENTION', 1, FUTURE));
  rows.push(inactive(B, 'RETENTION', 2, FUTURE), versionRow(B, 'RETENTION', 3, { n: 3 }, true), av({ PK: 'GLOBAL', SK: 'CONFIG#RETENTION#v1', expiresAt: FUTURE }));
  rows.push(inactive(A, 'SLA_THRESHOLDS', 1, FUTURE));
  // Lock check round 1 (spec rule 5): a version row with an expiry and NO isActive attribute and no GSI1PK is not active, so it is changed.
  const bare = versionRow(B, 'SLA_THRESHOLDS', 1, { n: 1, note: 'SLA_THRESHOLDS 1' }, false);
  delete bare['isActive'];
  bare['expiresAt'] = { N: String(FUTURE) };
  rows.push(bare);
  return { [CONFIG]: rows, [TABLE.state]: [] };
}
/** The six rows of scriptWorld() that the script must change (inactive CONFIG versions of a company, with expiresAt; the last has no isActive at all). */
const TO_CHANGE = [`TENANT#${A}|CONFIG#RETENTION#v1`, `TENANT#${A}|CONFIG#RETENTION#v2`, `TENANT#${B}|CONFIG#RETENTION#v1`, `TENANT#${B}|CONFIG#RETENTION#v2`, `TENANT#${A}|CONFIG#SLA_THRESHOLDS#v1`, `TENANT#${B}|CONFIG#SLA_THRESHOLDS#v1`];
const keyOf = (r: Row) => `${(r['PK'] as any)?.S}|${(r['SK'] as any)?.S}`;
const rowMap = (t: Tables) => new Map((t[CONFIG] ?? []).map((r) => [keyOf(r), r]));
const script = (args: string[], t: Tables, more: { fail?: Failure; flipOnUpdate?: { table: string; set: Row } } = {}) =>
  runScript(SCRIPT, args, { tables: t, ...more });
const outOf = (r: { stdout: string; stderr: string }) => `${r.stdout}\n${r.stderr}`;
const anyAws = (r: { calls: any[] }) => r.calls.filter((c: any) => c.service !== 'log');

/** The whole .tf file with every comment line (and trailing comment) removed, for "only comments changed". */
const tfCode = (src: string) => src.split('\n').map((l) => l.replace(/\s*(#|\/\/).*$/, '')).filter((l) => l.trim() !== '').join('\n');

test.describe('NH-250 · A missing locked setting version stops, and old versions stop expiring', () => {
  // ---------------------------------------------------------------- control

  test('Control: the world reads as built (versions 1, 3, 4, 5 of the two types, 5 active, no version 2; the candidates and the script world)', async ({}, testInfo) => {
    once(testInfo.project.name);
    const t = world();
    for (const type of ['SLA_THRESHOLDS', 'INTELLIGENCE_RULES']) {
      const rows = rowsOf(t, CONFIG).filter((r) => r['PK'] === `TENANT#${A}` && String(r['SK']).startsWith(`CONFIG#${type}#v`));
      expect(rows.map((r) => [r['version'], r['isActive'], r['GSI1PK'] !== undefined]).sort(), `${type}: 1, 3, 4 inactive, 5 active, no 2`).toEqual([[1, false, false], [3, false, false], [4, false, false], [5, true, true]]);
    }
    const r = probe([{ fn: 'getRecruitmentSettings', args: [A] }], t);
    expect(r.importError, 'the settings file imports').toBeUndefined();
    expect(r.results[0]?.value?.SLA_THRESHOLDS?.feedbackDueHours, 'with no candidate the active version 5 is read').toBe(45);
    expect(sagaRow(t, ID.c1) && sagaRow(t, ID.c2), 'candidates c1 and c2 of company A exist').toBeTruthy();
    expect(existsSync(fileOf('getIntelligenceTiles')) && existsSync(fileOf('monitorTalentFlowSLAs')), 'the handlers exist').toBe(true);
    const tiles = tilesAsk(withLock(withLock(t, ID.c1, ACTIVE_LOCK()), ID.c2, ACTIVE_LOCK()));
    expect([statusOf(tiles), tilesOf(tiles, ID.c1).length > 0, tilesOf(tiles, ID.c2).length > 0], `both candidates get tiles in the whole world (${describe(tiles)})`).toEqual([200, true, true]);
    expect(scriptWorld()[CONFIG]!.length, 'the script world holds eleven rows (four pages of three)').toBe(11);
    const bare = scriptWorld()[CONFIG]!.find((r) => keyOf(r) === `TENANT#${B}|CONFIG#SLA_THRESHOLDS#v1`)!;
    expect(['isActive' in bare, 'GSI1PK' in bare, 'expiresAt' in bare], 'one version row has an expiry and no isActive and no GSI1PK').toEqual([false, false, true]);
  });

  // ---------------------------------------------------------------- AC-1

  test('AC-1 A missing locked row stops getRecruitmentSettings: SettingVersionMissing with the type and version, no active data, nothing written', async ({}, testInfo) => {
    once(testInfo.project.name);
    for (const type of ['SLA_THRESHOLDS', 'INTELLIGENCE_RULES']) {
      for (const how of ['no row', 'data null', 'no data attribute'] as const) {
        const t = how === 'no row' ? world() : world({ type, data: how === 'data null' ? 'null' : 'absent' });
        const label = `${type} locked to 2 (${how}), 5 active`;
        // Fully locked, and part-locked (only this type named): the error comes before any write (rule 1).
        for (const [shape, lock] of [['fully locked', lockWith({ [type]: 2 })], ['part-locked', { [type]: 2 }]] as const) {
          const tt = withLock(t, ID.c1, lock);
          const r = probe([{ fn: 'getRecruitmentSettings', args: [A, candidate(tt, ID.c1)] }], tt);
          const e = r.results[0]?.error;
          expect.soft(r.results[0]?.ok, `${label}, ${shape}: the call rejects (it gave ${JSON.stringify(r.results[0]?.value?.[type])?.slice(0, 80)})`).toBe(false);
          expect.soft([e?.name, e?.type, e?.version], `${label}, ${shape}: name, type and version`).toEqual([MISSING, type, 2]);
          expect.soft([e?.isError, e?.exported], `${label}, ${shape}: an Error, an instance of the exported SettingVersionMissingError`).toEqual([true, true]);
          expect.soft(Object.keys(e?.own ?? {}).filter((k) => !['name', 'message', 'stack', 'type', 'version'].includes(k)), `${label}, ${shape}: no other field on the error (D-T-250.1)`).toEqual([]);
          expect.soft(carries(e), `${label}, ${shape}: the error holds no setting value`).toEqual([]);
          expect.soft(dbWrites(r), `${label}, ${shape}: nothing written (no lock, no config row)`).toEqual([]);
          expect.soft(JSON.stringify(r.tables), `${label}, ${shape}: the tables are as before`).toBe(JSON.stringify(tt));
        }
      }
    }
    const r = probe([], world());
    expect.soft(r.exports, 'recruitment-settings.mjs exports SettingVersionMissingError').toContain('SettingVersionMissingError');
  });

  // ---------------------------------------------------------------- AC-2

  test('AC-2 A missing locked row stops settingsForRead: with and without the per-request cache, and again on a second call with the cache kept', async ({}, testInfo) => {
    once(testInfo.project.name);
    for (const type of ['SLA_THRESHOLDS', 'INTELLIGENCE_RULES']) {
      for (const how of ['no row', 'data null'] as const) {
        const t = withLock(how === 'no row' ? world() : world({ type, data: 'null' }), ID.c1, lockWith({ [type]: 2 }));
        const cand = candidate(t, ID.c1);
        const r = probe([
          { fn: 'settingsForRead', args: [A, cand] },
          { fn: 'settingsForRead', args: [A, cand], cache: true },
          { fn: 'settingsForRead', args: [A, cand], cache: true },
        ], t);
        const label = `${type} locked to 2 (${how})`;
        for (const [n, what] of [[0, 'no cache'], [1, 'with a cache {}'], [2, 'the same cache, second call']] as const) {
          const x = r.results[n];
          expect.soft([x?.ok, x?.error?.name, x?.error?.type, x?.error?.version], `${label}, ${what}: rejects SettingVersionMissing (gave ${JSON.stringify(x?.value?.used ?? null)})`).toEqual([false, MISSING, type, 2]);
          expect.soft(x?.error?.exported, `${label}, ${what}: an instance of the exported error`).toBe(true);
          expect.soft(carries(x?.error), `${label}, ${what}: the error holds no setting value`).toEqual([]);
        }
        expect.soft(dbWrites(r), `${label}: settingsForRead never writes`).toEqual([]);
      }
    }
  });

  // ---------------------------------------------------------------- AC-3

  test('AC-3 Present rows read as before (control): locked to 2 with the row, a lock equal to the active version, no lock, a type the company lacks', async ({}, testInfo) => {
    once(testInfo.project.name);
    for (const type of ['SLA_THRESHOLDS', 'INTELLIGENCE_RULES']) {
      const t = withLock(world({ type, data: 'real' }), ID.c1, lockWith({ [type]: 2 }));
      const r = probe([{ fn: 'getRecruitmentSettings', args: [A, candidate(t, ID.c1)] }, { fn: 'settingsForRead', args: [A, candidate(t, ID.c1)] }], t);
      expect.soft(r.results[0]?.value?.[type], `${type} locked to 2 with its row: getRecruitmentSettings gives version 2's data`).toEqual(DATA[type]!(2));
      expect.soft(r.results[1]?.value?.settings?.[type], `${type} locked to 2 with its row: settingsForRead gives version 2's data`).toEqual(DATA[type]!(2));
      expect.soft(r.results[1]?.value?.used?.[type], `${type}: used names 2`).toBe(2);
      expect.soft(dbWrites(r), `${type} locked to 2 with its row: nothing written`).toEqual([]);
    }
    // A lock equal to the active version: the active data, and no GetItem of any version row.
    const eq = withLock(world(), ID.c1, ACTIVE_LOCK());
    const e = probe([{ fn: 'getRecruitmentSettings', args: [A, candidate(eq, ID.c1)] }, { fn: 'settingsForRead', args: [A, candidate(eq, ID.c1)] }], eq);
    expect.soft([e.results[0]?.ok, e.results[0]?.value?.SLA_THRESHOLDS], `locked to the active 5: getRecruitmentSettings gives 5 (${e.results[0]?.error?.name ?? ''})`).toEqual([true, slaOf(5)]);
    expect.soft([e.results[1]?.ok, e.results[1]?.value?.settings?.INTELLIGENCE_RULES], `locked to the active 5: settingsForRead gives 5 (${e.results[1]?.error?.name ?? ''})`).toEqual([true, rulesOf(5)]);
    expect.soft(e.results[1]?.value?.used, 'used holds the locked (active) versions').toEqual({ ...ACTIVE_LOCK(), RETENTION: 1 });
    expect.soft(configGets(e), 'a lock equal to the active version reads no version row (no extra read)').toEqual([]);
    expect.soft(dbWrites(e), 'nothing written').toEqual([]);
    // No lock at all: the active data (getRecruitmentSettings locks it, as today; settingsForRead does not).
    const none = withLock(world(), ID.c2, undefined);
    const n = probe([{ fn: 'settingsForRead', args: [A, candidate(none, ID.c2)] }, { fn: 'getRecruitmentSettings', args: [A, candidate(none, ID.c2)] }], none);
    expect.soft([n.results[0]?.value?.settings?.SLA_THRESHOLDS, n.results[1]?.value?.SLA_THRESHOLDS], 'no lock: both give the active 5').toEqual([slaOf(5), slaOf(5)]);
    expect.soft(stepCalls(n.calls, 0).filter((c) => c.service === 'dynamodb' && WRITE_OPS.test(c.op)), 'no lock: settingsForRead writes nothing').toEqual([]);
    // A type the company does not have (PANEL_CONFIG removed), locked to 3: skipped as today, no error.
    const lacks = withLock(world(), ID.c1, lockWith({ PANEL_CONFIG: 3 }));
    lacks[CONFIG] = lacks[CONFIG]!.filter((r) => !String((r['SK'] as any)?.S).startsWith('CONFIG#PANEL_CONFIG#'));
    const l = probe([{ fn: 'getRecruitmentSettings', args: [A, candidate(lacks, ID.c1)] }, { fn: 'settingsForRead', args: [A, candidate(lacks, ID.c1)] }], lacks);
    expect.soft([l.results[0]?.ok, 'PANEL_CONFIG' in (l.results[0]?.value ?? {})], `a type the company lacks: getRecruitmentSettings skips it (${l.results[0]?.error?.name ?? ''})`).toEqual([true, false]);
    expect.soft([l.results[1]?.ok, 'PANEL_CONFIG' in (l.results[1]?.value?.settings ?? {})], `a type the company lacks: settingsForRead skips it (${l.results[1]?.error?.name ?? ''})`).toEqual([true, false]);
  });

  // ---------------------------------------------------------------- AC-4

  test('AC-4 The re-read hole: the lock write loses because the row is gone, the re-read gives no lock: SettingVersionMissing (first lock and part-locked); a winner\'s lock still wins', async ({}, testInfo) => {
    once(testInfo.project.name);
    // The handler holds c2 (no lock) but the row is gone by the time it writes: the first-lock write loses its condition, the re-read finds nothing.
    const gone = (t: Tables, id: string) => { const out = clone(t); out[TABLE.state] = out[TABLE.state]!.filter((r) => (r['PK'] as any)?.S !== `CANDIDATE#${id}`); return out; };
    const base = withLock(world(), ID.c2, undefined);
    const held = candidate(base, ID.c2);
    const first = probe([{ fn: 'getRecruitmentSettings', args: [A, held] }], gone(base, ID.c2));
    const e1 = first.results[0]?.error;
    expect.soft([first.results[0]?.ok, e1?.name], `first lock, row gone: rejects (gave ${JSON.stringify(first.results[0]?.value?.SLA_THRESHOLDS ?? null)})`).toEqual([false, MISSING]);
    expect.soft(LOCKED_TYPES.includes(e1?.type as any) && e1?.version === ACTIVE_LOCK()[e1?.type as string], `first lock: type is one it was locking and version the active one it tried to lock (${e1?.type} ${e1?.version})`).toBe(true);
    expect.soft(carries(e1), 'first lock: the error holds no setting value').toEqual([]);
    // Part-locked: the held row names every type but one; that one's write loses and the re-read finds no row.
    const partLock = Object.fromEntries(Object.entries(ACTIVE_LOCK()).filter(([k]) => k !== 'SLA_THRESHOLDS'));
    const partBase = withLock(world(), ID.c2, partLock);
    const part = probe([{ fn: 'getRecruitmentSettings', args: [A, candidate(partBase, ID.c2)] }], gone(partBase, ID.c2));
    const e2 = part.results[0]?.error;
    expect.soft([part.results[0]?.ok, e2?.name, e2?.type, e2?.version], `part-locked, row gone: SettingVersionMissing SLA_THRESHOLDS 5 (gave ${JSON.stringify(part.results[0]?.value?.SLA_THRESHOLDS ?? null)})`).toEqual([false, MISSING, 'SLA_THRESHOLDS', 5]);
    // Control: the race loser that finds the winner's lock (SLA_THRESHOLDS 3, its row present) gets the winner's versions and their data.
    const winner = withLock(base, ID.c2, lockWith({ SLA_THRESHOLDS: 3 }));
    const lost = probe([{ fn: 'getRecruitmentSettings', args: [A, held] }], winner);
    expect.soft([lost.results[0]?.ok, lost.results[0]?.value?.SLA_THRESHOLDS], `the loser takes the winner's version 3 (${lost.results[0]?.error?.name ?? ''})`).toEqual([true, slaOf(3)]);
    const partWin = withLock(partBase, ID.c2, lockWith({ SLA_THRESHOLDS: 4 }));
    const lost2 = probe([{ fn: 'getRecruitmentSettings', args: [A, candidate(partBase, ID.c2)] }], partWin);
    expect.soft([lost2.results[0]?.ok, lost2.results[0]?.value?.SLA_THRESHOLDS], `part-locked loser takes the winner's version 4 (${lost2.results[0]?.error?.name ?? ''})`).toEqual([true, slaOf(4)]);
    // Control (D-T-250.7): a row that is there but carries no company and no lock (a legacy row: its lock write can never pass the company
    // condition) reads as an unlocked candidate, as today (rec-08 AC-2 pins REC-02's answer on such a row): the active data, nothing written.
    const legacy = withLock(world(), ID.c2, undefined);
    const lrow = sagaRow(legacy, ID.c2);
    delete lrow['tenant_id'];
    delete lrow['tenantId'];
    const lr = probe([{ fn: 'getRecruitmentSettings', args: [A, candidate(legacy, ID.c2)] }], legacy);
    expect.soft([lr.results[0]?.ok, lr.results[0]?.value?.SLA_THRESHOLDS], `a row with no company and no lock: the active data, as today (${lr.results[0]?.error?.name ?? ''})`).toEqual([true, slaOf(5)]);
    expect.soft(JSON.stringify(lr.tables), 'a row with no company: nothing written').toBe(JSON.stringify(legacy));
  });

  // ---------------------------------------------------------------- AC-5

  test('AC-5 Direct callers write nothing and answer as for any failed read: move a candidate, a Strong No vote, getCandidate', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(3 * 60_000);
    const SK2 = 'CONFIG#REJECTION_RULES#v2';
    const t0 = world();
    // REJECTION_RULES is read by the vote; the move and getCandidate read every type. Lock c1 to a REJECTION_RULES version 2 that is gone (1 active).
    const t = withLock(t0, ID.c1, lockWith({ REJECTION_RULES: 2 }));
    t[TABLE.state]!.push(interview(ID.c1, 'iv-a-nh250', A, [SUB.panelA]));
    const cases: [string, () => ReturnType<typeof ask>, (f?: Failure) => ReturnType<typeof ask>][] = [
      ['move to Screening', () => ask('advanceCandidateStage', C.recruiter, { method: 'PUT', path: { id: ID.c1 }, body: { to: 'SCREENING', reason: 'NH-250 check' } }, { tables: t }),
        (f) => ask('advanceCandidateStage', C.recruiter, { method: 'PUT', path: { id: ID.c1 }, body: { to: 'SCREENING', reason: 'NH-250 check' } }, { tables: t, fail: f })],
      ['Strong No vote (POST /candidates/{id}/votes)', () => ask('submitVote', C.panelA, { method: 'POST', path: { id: ID.c1 }, body: { interviewId: 'iv-a-nh250', rating: 'STRONG_NO', scores: { technical: 1, communication: 1, culturalFit: 1, problemSolving: 1 } } }, { tables: t }),
        (f) => ask('submitVote', C.panelA, { method: 'POST', path: { id: ID.c1 }, body: { interviewId: 'iv-a-nh250', rating: 'STRONG_NO', scores: { technical: 1, communication: 1, culturalFit: 1, problemSolving: 1 } } }, { tables: t, fail: f })],
      ['getCandidate', () => ask('getCandidate', C.recruiter, { path: { id: ID.c1 } }, { tables: t }),
        (f) => ask('getCandidate', C.recruiter, { path: { id: ID.c1 } }, { tables: t, fail: f })],
    ];
    for (const [label, run, runFail] of cases) {
      const r = run();
      expect.soft(configGets(r), `${label}: the call reads the locked REJECTION_RULES version 2`).toContain(SK2);
      const failed = runFail(throttleNth(nthGetOf(r, SK2)));
      expect.soft([statusOf(r), bodyOf(r)], `${label}: the answer equals the answer when that read is throttled (${describe(failed)}); it gave ${describe(r)}`).toEqual([statusOf(failed), bodyOf(failed)]);
      expect.soft(statusOf(r) === undefined || statusOf(r)! >= 500, `${label}: not a success (${describe(r)})`).toBe(true);
      expect.soft(dbWrites(r).map((c) => `${c.op} ${c.table}`), `${label}: no write (no TransactWriteItems, no vote, no audit or event row)`).toEqual([]);
      expect.soft(writes(r).map((c) => `${c.service} ${c.op}`), `${label}: nothing sent (no event, no email, no queue)`).toEqual([]);
      expect.soft(JSON.stringify(r.tables), `${label}: every table as before`).toBe(JSON.stringify(t));
      expect.soft(JSON.stringify(bodyOf(r) ?? '').includes('Lerato') || JSON.stringify(bodyOf(r) ?? '').includes('Dlamini'), `${label}: no data of the candidate returned`).toBe(false);
      const lines = missingLines(r);
      expect.soft(lines.length, `${label}: one SETTING_VERSION_MISSING line (${lines.join(' | ')})`).toBe(1);
      expect.soft(LINE.exec(lines[0] ?? '')?.slice(1), `${label}: the line names REJECTION_RULES 2 and c1`).toEqual(['REJECTION_RULES', '2', ID.c1]);
    }
  });

  // ---------------------------------------------------------------- AC-6

  test('AC-6 Background and list callers skip that candidate only: the rule engine, the hourly job (gone-quiet pass), the tiles list (and a throttle is still a 500)', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(4 * 60_000);
    const SK2 = 'CONFIG#INTELLIGENCE_RULES#v2';
    const good = withLock(withLock(world(), ID.c1, ACTIVE_LOCK()), ID.c2, ACTIVE_LOCK());
    const bad = withLock(good, ID.c2, lockWith({ INTELLIGENCE_RULES: 2, SLA_THRESHOLDS: 2 }));

    // The rule engine: c2 is skipped with its existing warn line and fires no rule; c1 in the same batch fires as with c2 whole.
    const engGood = invoke('evaluateIntelligenceRules', stream(good, [ID.c1, ID.c2]), good);
    const engBad = invoke('evaluateIntelligenceRules', stream(bad, [ID.c1, ID.c2]), bad);
    // What the engine wrote for a candidate (its signal snapshot, a flag, a firing), by call and key.
    const wroteFor = (r: { calls: any[] }, id: string) => dbWrites(r).filter((c) => JSON.stringify(c.input).includes(id)).map((c) => `${c.op} ${c.table} ${JSON.stringify(c.input?.Item ? { PK: c.input.Item.PK, SK: c.input.Item.SK } : c.input?.Key ?? '')}`).sort();
    expect.soft(wroteFor(engGood, ID.c2).length > 0, 'control: with c2 whole the engine writes for c2 (its snapshot)').toBe(true);
    expect.soft(wroteFor(engBad, ID.c2), 'c2 locked to a missing rules version: nothing written for c2, no rule judged').toEqual([]);
    expect.soft(wroteFor(engBad, ID.c1), 'c1 is handled exactly as before').toEqual(wroteFor(engGood, ID.c1));
    expect.soft((engBad.response as any)?.failed, `the batch has no failed record (${JSON.stringify(engBad.response)})`).toBe(0);
    expect.soft(logLines(engBad).some((l) => l.includes('Config read failed') && l.includes(MISSING)), 'the engine writes its existing warn line, naming the error').toBe(true);
    expect.soft(engBad.error, 'the engine run does not throw').toBeUndefined();
    expect.soft(missingLines(engBad).filter((l) => l.includes(ID.c2)).length, 'one SETTING_VERSION_MISSING line for c2').toBe(1);

    // The hourly job (D-T-250.4): the gone-quiet pass skips c2 only.
    const quiet = (r: { tables: Tables }, id: string) => rowsOf(r.tables, TABLE.state).find((x) => x['PK'] === `CANDIDATE#${id}` && x['SK'] === 'SAGA')?.['quiet_checked_at'] !== undefined;
    const monGood = invoke('monitorTalentFlowSLAs', SCHEDULED, good);
    const monBad = invoke('monitorTalentFlowSLAs', SCHEDULED, bad);
    expect.soft([quiet(monGood, ID.c1), quiet(monGood, ID.c2)], 'control: with both whole, both get quiet_checked_at').toEqual([true, true]);
    expect.soft([quiet(monBad, ID.c1), quiet(monBad, ID.c2)], 'c2 locked to a missing row: c1 still gets quiet_checked_at, c2 does not').toEqual([true, false]);
    expect.soft(monBad.error, 'the hourly run does not fail').toBeUndefined();
    expect.soft(logLines(monBad).some((l) => /SLA_MONITOR_COMPLETE/.test(l)), 'the hourly run completes').toBe(true);
    expect.soft(logLines(monBad).filter((l) => /quiet_touch_error/.test(l) && l.includes(ID.c2) && l.includes(MISSING)).length, 'its existing quiet_touch_error line names c2 and the error').toBe(1);
    expect.soft(logLines(monBad).filter((l) => /quiet_touch_error/.test(l) && l.includes(ID.c1)), 'no error line for c1').toEqual([]);

    // The tiles list: 200, c1's tiles exactly as with c2 whole, none for c2, one log line; not "Failed to fetch intelligence tiles".
    const tGood = tilesAsk(good);
    const tBad = tilesAsk(bad);
    expect.soft(statusOf(tBad), `tiles with c2 missing a row: 200 (${describe(tBad)})`).toBe(200);
    expect.soft(tilesOf(tBad, ID.c1), 'c1\'s tiles exactly as before').toEqual(tilesOf(tGood, ID.c1));
    expect.soft(tilesOf(tGood, ID.c1).length > 0 && tilesOf(tGood, ID.c2).length > 0, 'control: both have tiles when whole').toBe(true);
    expect.soft(tilesOf(tBad, ID.c2), 'no tiles for c2').toEqual([]);
    expect.soft(missingLines(tBad).map((l) => LINE.exec(l)?.[3]), 'the rule 4 line once, for c2').toEqual([ID.c2]);
    expect.soft(dbWrites(tBad), 'the tiles read writes nothing').toEqual([]);
    // Control: a different read error (throttling on the same row read) is still the 500.
    const firstV2 = configGets(tBad).find((x) => /#v2$/.test(x)) ?? SK2;
    const thr = tilesAsk(bad, throttleNth(nthGetOf(tBad, firstV2)));
    expect.soft([statusOf(thr), bodyOf(thr)?.error], `a throttled read is still 500 "Failed to fetch intelligence tiles" (${describe(thr)})`).toEqual([500, 'Failed to fetch intelligence tiles']);
  });

  // ---------------------------------------------------------------- AC-7

  test('AC-7 The log line: SETTING_VERSION_MISSING type= version= candidate=, once per stopped read, and no setting value, name or email in any log', async ({}, testInfo) => {
    once(testInfo.project.name);
    const t = withLock(world(), ID.c1, lockWith({ SLA_THRESHOLDS: 2 }));
    const one = probe([{ fn: 'getRecruitmentSettings', args: [A, candidate(t, ID.c1)] }], t);
    expect.soft(missingLines(one).map((l) => LINE.exec(l)?.slice(1)), 'getRecruitmentSettings: one line, SLA_THRESHOLDS 2 c1').toEqual([['SLA_THRESHOLDS', '2', ID.c1]]);
    const two = probe([{ fn: 'settingsForRead', args: [A, candidate(t, ID.c1)] }], t);
    expect.soft(missingLines(two).map((l) => LINE.exec(l)?.slice(1)), 'settingsForRead: one line, SLA_THRESHOLDS 2 c1').toEqual([['SLA_THRESHOLDS', '2', ID.c1]]);
    const ir = withLock(world(), ID.c2, lockWith({ INTELLIGENCE_RULES: 2 }));
    const three = probe([{ fn: 'settingsForRead', args: [A, candidate(ir, ID.c2)] }], ir);
    expect.soft(missingLines(three).map((l) => LINE.exec(l)?.slice(1)), 'INTELLIGENCE_RULES 2 c2').toEqual([['INTELLIGENCE_RULES', '2', ID.c2]]);
    for (const [label, r] of [['getRecruitmentSettings', one], ['settingsForRead', two], ['rules', three]] as const) {
      const all = logLines(r).join('\n');
      expect.soft(SECRETS.filter((s) => all.includes(s)), `${label}: no setting value in the logs`).toEqual([]);
      expect.soft(/Lerato|Dlamini|Sipho|Khumalo|@/.test(all), `${label}: no name or email in the logs`).toBe(false);
      expect.soft(missingLines(r).every((l) => /^SETTING_VERSION_MISSING type=[A-Z_]+ version=\d+ candidate=CAND-[A-Z0-9]+$/.test(l.trim())), `${label}: the line holds only those three fields (${missingLines(r).join(' | ')})`).toBe(true);
    }
  });

  // ---------------------------------------------------------------- AC-14

  test('AC-14 The feedback-due list skips that row only: 200 with the fine row, none for the bad one, a throttle is still 500', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(3 * 60_000);
    // panelX owes feedback on two interviews: one of c1 (whole) and one of c2 (locked to a missing SLA_THRESHOLDS 2); then two of c2.
    const past = '2026-11-20T09:00:00.000Z';
    const due = (cand: string, iv: string) => av({ PK: `FEEDBACK_DUE#${A}#${SUB.panelX}`, SK: `CANDIDATE#${cand}#INTERVIEW#${iv}`, tenant_id: A, state: 'OPEN', at: past });
    const ivRow = (cand: string, iv: string) => { const r = interview(cand, iv, A, [SUB.panelX]); r['scheduledAt'] = { S: past }; return r; };
    const build = (pairs: [string, string][], lockC2: Record<string, number>) => {
      const t = withLock(withLock(world(), ID.c1, ACTIVE_LOCK()), ID.c2, lockC2);
      for (const [cand, iv] of pairs) t[TABLE.state]!.push(ivRow(cand, iv), due(cand, iv));
      return t;
    };
    const two: [string, string][] = [[ID.c1, 'iv-a-fd01'], [ID.c2, 'iv-a-fd02']];
    const goodT = build(two, ACTIVE_LOCK());
    const badT = build(two, lockWith({ SLA_THRESHOLDS: 2 }));
    const g = feedbackDue(goodT);
    const b = feedbackDue(badT);
    const items = (r: any) => bodyOf(r)?.items ?? [];
    expect.soft([statusOf(g), items(g).map((x: any) => x.interview_id).sort()], `control: both rows when whole (${describe(g)})`).toEqual([200, ['iv-a-fd01', 'iv-a-fd02']]);
    expect.soft(statusOf(b), `c2 locked to a missing row: 200 (${describe(b)})`).toBe(200);
    expect.soft(items(b), 'the fine row exactly as before, none for c2').toEqual(items(g).filter((x: any) => x.interview_id === 'iv-a-fd01'));
    expect.soft(bodyOf(b)?.more, 'more as before').toBe(bodyOf(g)?.more);
    expect.soft(missingLines(b).map((l) => LINE.exec(l)?.slice(1)), 'the rule 4 line once, for c2').toEqual([['SLA_THRESHOLDS', '2', ID.c2]]);
    expect.soft(dbWrites(b), 'nothing written').toEqual([]);
    // Both rows belong to the same bad candidate: both are skipped, 200.
    const sameT = build([[ID.c2, 'iv-a-fd02'], [ID.c2, 'iv-a-fd03']], lockWith({ SLA_THRESHOLDS: 2 }));
    const s = feedbackDue(sameT);
    expect.soft([statusOf(s), items(s)], `two rows of the same bad candidate: 200 and no items (${describe(s)})`).toEqual([200, []]);
    expect.soft(missingLines(s).length >= 1 && missingLines(s).length <= 2, `the line for c2 is written (once per stopped read: ${missingLines(s).length})`).toBe(true);
    // Control: a different read error on the same row read is still 500 { error: 'Internal error' }.
    const thr = feedbackDue(badT, throttleNth(nthGetOf(b, 'CONFIG#SLA_THRESHOLDS#v2')));
    expect.soft([statusOf(thr), bodyOf(thr)], `a throttled read is still the 500 (${describe(thr)})`).toEqual([500, { error: 'Internal error' }]);
  });

  // ---------------------------------------------------------------- AC-8

  test('AC-8 Script dry run: --env dev and --env prod write nothing, counts only, exit 0; no --env, a bad --env or an unknown argument: exit 2, no AWS call', async ({}, testInfo) => {
    once(testInfo.project.name);
    expect(existsSync(SCRIPT), 'scripts/recruitment/remove-config-expiry.mjs exists').toBe(true);
    for (const e of ['dev', 'prod']) {
      const t = scriptWorld();
      const r = script(['--env', e], t);
      const out = outOf(r);
      expect.soft(r.code, `--env ${e} dry run exits 0 (${out.slice(-400)})`).toBe(0);
      expect.soft(r.writes.map((c: any) => c.op), `--env ${e}: no write call of any kind`).toEqual([]);
      expect.soft(JSON.stringify(r.tables), `--env ${e}: the table is as before`).toBe(JSON.stringify(t));
      expect.soft(counts(out), `--env ${e}: the counts`).toEqual({ scanned: 11, withExpiry: 9, change: 6, past: 1, leftAlone: counts(out).leftAlone, stopped: 0, failed: 0 });
      expect.soft(/RETENTION|SLA_THRESHOLDS|ten_|TENANT#|CONFIG#|note|Lerato|@/.test(out), `--env ${e}: no type, company, key or value in the output`).toBe(false);
    }
    for (const args of [[], ['--env'], ['--env', 'staging'], ['--env', 'DEV'], ['--apply'], ['--env', 'dev', '--all'], ['--env', 'dev', '--force'], ['--env', 'dev', 'extra']]) {
      const r = script(args, scriptWorld());
      expect.soft(r.code, `${JSON.stringify(args)}: exit 2 (${outOf(r).slice(-200)})`).toBe(2);
      expect.soft(anyAws(r).map((c: any) => `${c.service} ${c.op}`), `${JSON.stringify(args)}: no AWS call`).toEqual([]);
    }
  });

  // ---------------------------------------------------------------- AC-9

  test('AC-9 Script apply: only REMOVE expiresAt on inactive config versions, with the rule 5 condition, across every page and both companies; a second run changes nothing', async ({}, testInfo) => {
    once(testInfo.project.name);
    const t = scriptWorld();
    const r = script(['--env', 'dev', '--apply'], t);
    const out = outOf(r);
    expect.soft(r.code, `--apply exits 0 (${out.slice(-400)})`).toBe(0);
    const scans = r.calls.filter((c: any) => c.service === 'dynamodb' && c.op === 'Scan');
    expect.soft(scans.length, 'the scan goes through every page (eleven rows, pages of three: four Scan calls)').toBe(4);
    const before = rowMap(t);
    const after = rowMap(r.tables);
    expect.soft([...after.keys()].sort(), 'no row added or deleted').toEqual([...before.keys()].sort());
    for (const [k, row] of before) {
      const now = after.get(k)!;
      if (TO_CHANGE.includes(k)) {
        expect.soft('expiresAt' in now, `${k}: expiresAt removed`).toBe(false);
        const { expiresAt: _e, ...rest } = row as any;
        expect.soft(JSON.stringify(now), `${k}: every other attribute byte for byte as before`).toBe(JSON.stringify(rest));
      } else {
        expect.soft(JSON.stringify(now), `${k}: unchanged`).toBe(JSON.stringify(row));
      }
    }
    expect.soft(r.writes.map((c: any) => c.op), 'only UpdateItem calls, one per row to change').toEqual(TO_CHANGE.map(() => 'UpdateItem'));
    expect.soft(r.writes.map((c: any) => keyOf(c.input.Key)).sort(), 'each names one of the rows to change').toEqual([...TO_CHANGE].sort());
    for (const w of r.writes) {
      const i = w.input;
      expect.soft(String(i.UpdateExpression ?? '').replace(/\s+/g, ' ').trim().replace(/#\w+/g, (n: string) => i.ExpressionAttributeNames?.[n] ?? n), `${keyOf(i.Key)}: the update is REMOVE expiresAt and nothing else`).toBe('REMOVE expiresAt');
      const rowsToJudge: [string, Row, boolean][] = [
        ['inactive with an expiry', av({ PK: 'p', SK: 's', isActive: false, expiresAt: 1 }), true],
        ['no isActive, no GSI1PK, with an expiry', av({ PK: 'p', SK: 's', expiresAt: 1 }), true],
        ['active (isActive true, no GSI1PK)', av({ PK: 'p', SK: 's', isActive: true, expiresAt: 1 }), false],
        ['in the active index (GSI1PK, isActive false)', av({ PK: 'p', SK: 's', isActive: false, GSI1PK: 'x', expiresAt: 1 }), false],
        ['no expiresAt', av({ PK: 'p', SK: 's', isActive: false }), false],
      ];
      const held = conditionsHold(rowsToJudge.map(([, row]) => ({ expr: i.ConditionExpression ?? '', names: i.ExpressionAttributeNames, values: i.ExpressionAttributeValues, row })));
      expect.soft(held, `${keyOf(i.Key)}: the condition holds only for an inactive row with an expiry (${rowsToJudge.map(([l, , w]) => `${l}: ${w}`).join('; ')})`).toEqual(rowsToJudge.map(([, , w]) => w));
    }
    expect.soft([counts(out).change, counts(out).stopped], 'the output says 6 changed and 0 stopped (the row with no isActive is changed, not stopped)').toEqual([6, 0]);
    const again = script(['--env', 'dev', '--apply'], r.tables);
    expect.soft([again.code, counts(outOf(again)).change, again.writes.length], 'a second run: exit 0, 0 to change, no write').toEqual([0, 0, 0]);
    expect.soft(JSON.stringify(again.tables), 'a second run leaves the table as the first left it').toBe(JSON.stringify(r.tables));
  });

  // ---------------------------------------------------------------- AC-10

  test('AC-10 Script edge cases: an active row with an expiry is stopped (exit 1); a throttled update fails, the re-run finishes; a past row is counted; a lost condition is left alone', async ({}, testInfo) => {
    once(testInfo.project.name);
    // An active row that holds expiresAt (it should not exist).
    const t = scriptWorld();
    const act = t[CONFIG]!.find((r) => keyOf(r) === `TENANT#${A}|CONFIG#RETENTION#v3`)!;
    act['expiresAt'] = { N: String(FUTURE) };
    const s = script(['--env', 'dev', '--apply'], t);
    expect.soft(s.code, `an active row with an expiry: exit 1 (${outOf(s).slice(-300)})`).toBe(1);
    expect.soft(counts(outOf(s)).stopped, 'it is counted as stopped').toBe(1);
    expect.soft(JSON.stringify(rowMap(s.tables).get(`TENANT#${A}|CONFIG#RETENTION#v3`)), 'the active row is not changed').toBe(JSON.stringify(act));
    expect.soft(s.writes.map((c: any) => keyOf(c.input.Key)).includes(`TENANT#${A}|CONFIG#RETENTION#v3`), 'no write is even sent for it').toBe(false);
    expect.soft(counts(outOf(s)).change, 'the others are still changed').toBe(6);
    // The same in a dry run: stopped, exit 1, nothing written.
    const sd = script(['--env', 'prod'], t);
    expect.soft([sd.code, counts(outOf(sd)).stopped, sd.writes.length], 'dry run with an active row with an expiry: exit 1, stopped 1, no write').toEqual([1, 1, 0]);
    // A throttled update, once: that row failed, the others changed, exit 1; the re-run changes it and exits 0.
    const th = script(['--env', 'dev', '--apply'], scriptWorld(), { fail: { service: 'dynamodb', ops: ['UpdateItem'], nth: 2, message: 'Rate exceeded', name: 'ThrottlingException' } });
    expect.soft([th.code, counts(outOf(th)).failed, counts(outOf(th)).change], `a throttled update: exit 1, failed 1, changed 5 (${outOf(th).slice(-300)})`).toEqual([1, 1, 5]);
    const left = TO_CHANGE.filter((k) => 'expiresAt' in (rowMap(th.tables).get(k) ?? {}));
    expect.soft(left.length, 'exactly one row still holds its expiry').toBe(1);
    const re = script(['--env', 'dev', '--apply'], th.tables);
    expect.soft([re.code, counts(outOf(re)).change, counts(outOf(re)).failed], 'the re-run: exit 0, changes the one, no failure').toEqual([0, 1, 0]);
    expect.soft(TO_CHANGE.filter((k) => 'expiresAt' in (rowMap(re.tables).get(k) ?? {})), 'after the re-run no row to change holds an expiry').toEqual([]);
    // A row already past its expiry is changed and counted.
    const p = script(['--env', 'dev', '--apply'], scriptWorld());
    expect.soft(counts(outOf(p)).past, 'the row past its expiry is counted as already past').toBe(1);
    expect.soft('expiresAt' in (rowMap(p.tables).get(`TENANT#${A}|CONFIG#RETENTION#v2`) ?? {}), 'and it is changed').toBe(false);
    // The row became active between scan and write: the condition fails, it is left alone, not a failure.
    const flip = script(['--env', 'dev', '--apply'], scriptWorld(), { flipOnUpdate: { table: CONFIG, set: av({ isActive: true, GSI1PK: `TENANT#${A}#ACTIVE` }) } });
    const fc = counts(outOf(flip));
    expect.soft([flip.code, fc.failed, fc.leftAlone, fc.change], `a lost condition: exit 0, failed 0, left alone 1, changed 5 (${outOf(flip).slice(-300)})`).toEqual([0, 0, 1, 5]);
    const flipped = flip.writes[0] ? keyOf(flip.writes[0].input.Key) : '';
    expect.soft('expiresAt' in (rowMap(flip.tables).get(flipped) ?? {}), 'the row that became active keeps its expiry (the write did not happen)').toBe(true);
  });

  // ---------------------------------------------------------------- AC-11

  test('AC-11 Text checks: no expiry left in the settings handler, the two fallbacks gone from the reader, the .tf TTL block kept and only comments changed, the script writes only UpdateItem', async ({}, testInfo) => {
    once(testInfo.project.name);
    const handler = read('lambda', 'manageTalentFlowConfig', 'index.js');
    expect.soft(handler.includes('TTL_365_DAYS_S'), 'manageTalentFlowConfig/index.js: no TTL_365_DAYS_S').toBe(false);
    expect.soft(handler.includes('expiresAt'), 'manageTalentFlowConfig/index.js: no expiresAt').toBe(false);
    expect.soft(/365\s*days/i.test(handler), 'manageTalentFlowConfig/index.js: no "365 days"').toBe(false);
    expect.soft(/NH-250/.test(handler), 'manageTalentFlowConfig/index.js: a comment names NH-250').toBe(true);
    const reader = read('lambda', 'shared', 'recruitment-settings.mjs');
    const flat = reader.replace(/\s+/g, ' ');
    expect.soft(/(versionItem|readVersion)\([^;]*\?\?\s*active\[t\]\.data/.test(flat), 'recruitment-settings.mjs: no "?? active[t].data" after a version read').toBe(false);
    expect.soft(/reread\([^;]*\?\?\s*active\[t\]\.version/.test(flat), 'recruitment-settings.mjs: no "?? active[t].version" after a reread()').toBe(false);
    expect.soft(/else\s*\{\s*settings\[t\]\s*=\s*active\[t\]\.data/.test(flat), 'recruitment-settings.mjs: settingsForRead\'s "else { settings[t] = active[t].data" fallback is gone').toBe(false);
    expect.soft(/export\s+class\s+SettingVersionMissingError|export\s*\{[^}]*SettingVersionMissingError/.test(reader), 'recruitment-settings.mjs exports SettingVersionMissingError').toBe(true);
    // Terraform: the config table keeps ttl { attribute_name = "expiresAt", enabled = true }; the file differs from develop 5e2bbc2 only in comments.
    const tf = read('talent-flow-infra', 'talent-flow-dynamodb.tf');
    const block = /resource\s+"aws_dynamodb_table"\s+"talent_flow_config"\s*\{([\s\S]*?)\n\}/.exec(tf)?.[1] ?? '';
    const ttl = /ttl\s*\{([^}]*)\}/.exec(tfCode(block))?.[1] ?? '';
    expect.soft(/attribute_name\s*=\s*"expiresAt"/.test(ttl) && /enabled\s*=\s*true/.test(ttl), `the config table's ttl block still reads expiresAt, enabled = true (${ttl.trim()})`).toBe(true);
    const base = readFileSync(join(__dirname, 'support', 'nh-250', 'baseline-5e2bbc2', 'talent-flow-dynamodb.tf'), 'utf8');
    expect.soft(tfCode(tf), 'talent-flow-dynamodb.tf: identical to develop 5e2bbc2 apart from comment lines').toBe(tfCode(base));
    expect.soft(/expiresAt.*(inactive|365|purge)|(inactive|365|purge).*expiresAt/i.test(tf.split('\n').filter((l) => /#/.test(l) && /config|expiresAt|365|purge/i.test(l) && !/cache|action|window|audit|rate|idempot/i.test(l)).join('\n')) && !/NH-250/.test(tf), 'talent-flow-dynamodb.tf: the config comments no longer say expiry is set on inactive versions (and name NH-250)').toBe(false);
    expect.soft(/NH-250/.test(tf), 'talent-flow-dynamodb.tf: a comment names NH-250').toBe(true);
    // The script: no Put, Delete, batch or transaction; one UpdateItem.
    const src = existsSync(SCRIPT) ? readFileSync(SCRIPT, 'utf8') : '';
    expect.soft(src.length > 0, 'the script exists').toBe(true);
    for (const w of ['PutItem', 'DeleteItem', 'BatchWrite', 'TransactWrite', 'PutCommand', 'DeleteCommand', 'UpdateCommand']) expect.soft(src.includes(w), `the script holds no ${w}`).toBe(false);
    expect.soft((src.match(/new\s+UpdateItemCommand\s*\(/g) ?? []).length, 'the script makes one kind of write: one UpdateItemCommand').toBe(1);
    expect.soft(/--apply/.test(src) && /--env/.test(src), 'the script takes --env and --apply').toBe(true);
  });

  // ---------------------------------------------------------------- AC-12

  test('AC-12 The moved locks hold: the moved older lines name NH-250, and rec-ui-06 AC-10 pins the new index.js hash', async ({}, testInfo) => {
    once(testInfo.project.name);
    // The older locked suites themselves run on the build (the list is in support/nh-250/moved-locks.txt); here only that each moved line
    // is the card's own and names NH-250, so a later reader sees why the line changed.
    const moved = read('pepla-web', 'e2e', 'acceptance', 'support', 'nh-250', 'moved-locks.txt').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
    expect.soft(moved.length > 0, 'the moved locks are listed').toBe(true);
    for (const l of moved) {
      const file = l.split(/\s+/)[0]!;
      const text = read('pepla-web', 'e2e', 'acceptance', file);
      expect.soft(/NH-250/.test(text), `${file}: the moved line names NH-250`).toBe(true);
    }
  });

  // ---------------------------------------------------------------- AC-13

  test('AC-13 @pepla-dev The script\'s dry run on dev: exit 0, writes nothing, the config table is the same before and after', async ({}, testInfo) => {
    test.skip(!ON_DEV, 'pepla-dev only: the no-backend run covers the script in AC-8 to AC-10.');
    test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
    test.setTimeout(6 * 60_000);
    const scan = () => {
      const r = spawnSync('aws', ['dynamodb', 'scan', '--table-name', 'talent-flow-config', '--consistent-read', '--output', 'json'], { encoding: 'utf8', timeout: 180_000, env: process.env, maxBuffer: 256 * 1024 * 1024 });
      expect(r.status, `reads the dev config table (${String(r.stderr).slice(-300)})`).toBe(0);
      return ((JSON.parse(r.stdout).Items ?? []) as unknown[]).map((x) => JSON.stringify(x)).sort();
    };
    const before = scan();
    const run = spawnSync(process.execPath, [SCRIPT, '--env', 'dev'], { cwd: REPO, encoding: 'utf8', timeout: 180_000, env: process.env });
    const out = `${run.stdout}${run.stderr}`;
    const after = scan();
    // Child lock nh-250.1: other dev tests save settings in the same minute (NH-249 AC-11 saves Time limits twice; each save adds a version row
    // and an audit row), so the whole table moves while this test runs when several workers run at once (nightly run 47124384371, 3 Dec 2026:
    // 635 rows before, 639 after). The dry run can only ever write one thing, REMOVE expiresAt on a row that held an expiry date (the script's
    // one UpdateItemCommand, AC-8 to AC-10), so "writes nothing" is judged on the rows that held an expiry date before: each is unchanged after,
    // or is gone because DynamoDB purged it once its date passed. "How many rows it scanned" may differ from the first read only by the rows
    // other tests added or DynamoDB purged between the two reads, and equals it exactly when nothing else wrote.
    const keyOf = (row: string) => { const r = JSON.parse(row) as { PK?: { S?: string }; SK?: { S?: string } }; return `${r.PK?.S}|${r.SK?.S}`; };
    const expiresAt = (row: string) => (JSON.parse(row) as { expiresAt?: { N?: string } }).expiresAt?.N;
    const was = new Map(before.map((r) => [keyOf(r), r] as const));
    const now = new Map(after.map((r) => [keyOf(r), r] as const));
    const moved = [...now.keys()].filter((k) => !was.has(k)).length + [...was.keys()].filter((k) => !now.has(k)).length;
    expect.soft(run.status, `dry run on dev exits 0 (${out.slice(-500)})`).toBe(0);
    expect.soft(Math.abs((counts(out).scanned ?? Number.NaN) - before.length), `it says how many rows it scanned (${String(counts(out).scanned)}; ${before.length} rows before, ${after.length} after, ${moved} added or purged between)`).toBeLessThanOrEqual(moved);
    expect.soft(/ten_|TENANT#|CONFIG#|@/.test(out), 'no company, key or address in the output').toBe(false);
    const nowSeconds = Math.floor(Date.now() / 1000);
    const touched = before.filter((r) => expiresAt(r) !== undefined).map(keyOf).filter((k) => {
      const kept = now.get(k);
      return kept === undefined ? !(Number(expiresAt(was.get(k)!)) <= nowSeconds) : kept !== was.get(k);
    });
    expect.soft(touched, 'the config table is the same before and after: no row that held an expiry date was changed or removed by the dry run').toEqual([]);
  });
});

/** AC-14: the feedback-due list of panel member X (GET /v1/feedback-due, a route of submitVote), in the world `t`. */
function feedbackDue(t: Tables, fail?: Failure) {
  const event = httpEvent({ authorizer: authorizerOf({ name: 'Panel member X (employee)', groups: ['employee'], sub: SUB.panelX }) });
  event.routeKey = 'GET /v1/feedback-due';
  event.requestContext.routeKey = 'GET /v1/feedback-due';
  return runHandler(fileOf('submitVote'), event, { tables: t, secrets: { [AGENT_SECRET]: { AWSCURRENT: 'nh250-agent-key' } }, env: settings(), cognito: { users: [] }, ...(fail ? { fail } : {}) });
}
