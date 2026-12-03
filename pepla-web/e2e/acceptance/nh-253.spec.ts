import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { ON_DEV, expect, test } from './support/fixtures';
import { REPO, runModule, runPack, type Failure, type Row, type Run, type Tables } from './support/nh-253/lambda-harness';
import { A, B, COMPANY_NAME, TABLE, ask, av, bodyOf, calls, describe, packTables, statusOf } from './support/nh-253/world';
import { C } from './support/nh-253/callers';
import { activeRow, defaultOf, TYPES, type SettingType } from './support/nh-253/standard';
import { devEnv } from './support/nh-253/dev';
import { withAddedRules } from '../../src/app/features/recruitment/settings/flag-rules';

/**
 * NH-253 · REC-12 before prod: close the gaps in the settings shape check. Amber (D-253.7).
 * One test per acceptance criterion, written from the card before any code. Spec: /mnt/project-files/onboarding-cards/nh-253/NH-253.md
 * (decisions D-253.1 to D-253.8 in onboarding-cards/DECISIONS.md). Notes and the bar ("What these tests must catch"):
 * onboarding-cards/nh-253/NH-253-tests-for-review.md.
 *
 * AC-1 to AC-11 run the real lambda/manageTalentFlowConfig handler and the real lambda/shared/recruitment-settings.mjs, each call in a fresh
 * Node process, against a fake AWS (support/nh-253/fake-aws, NH-250's copy unchanged); the shape cases also call the real `validate`
 * directly (one place for the limits, so NH-248's conversion script agrees). AC-12 runs on pepla-dev only (@pepla-dev). Nothing here
 * calls AWS or any AI.
 *
 * The world: company A holds the real Standard pack (every type at version 1, written by the real pack script); company B holds nothing
 * unless a test gives it rows. Saves are PUTs by A's Admin with the active version as expected_version, unless a test says otherwise.
 *
 * Pinned by the test writer where the card is silent (each is in the review notes for the BA to confirm):
 *  - D-T-253.1 "Refused" is judged as the card says: 400 { error, code } exactly (plus `field` only for REC-17's two gone-quiet fields), no
 *    DynamoDB write call of any kind, the tables byte for byte as before, and exactly one CONFIG_INVALID line, spelled
 *    `CONFIG_INVALID configType=<TYPE> check=<CHECK>`, at any console level.
 *  - D-T-253.2 A save that is both over the size limit and has a bad type name logs `configType=INVALID_NAME check=SIZE`: the size check
 *    runs first (rule 7: "before the type check"), and the name is never printed (rule 9).
 *  - D-T-253.3 Labels may repeat (only keys must be unique, rules 1 to 3): two criteria with one label and different keys are saved, as
 *    rec-12 already saves seven moods all labelled "Extra".
 *  - D-T-253.4 "Today's levels" on a levels save are the active SENIORITY_PROFILES keys, or, when the company has none, JUNIOR, MID and
 *    SENIOR (the levels `validate` already falls back to). So a first version (POST) of the same three keys reads nothing extra, and a
 *    first version of [LEAD] is judged against the four per-level settings.
 *  - D-T-253.5 "A read of one of the four types" is a DynamoDB call on the config table whose key or key condition names CONFIG#<TYPE>
 *    (by the active index or by a version key); a label-only levels save makes none of them.
 *  - D-T-253.6 AC-10's "deep-equal their c320dfd values" compares against support/nh-253/baseline-c320dfd/settings-exports.json, written
 *    from `git archive c320dfd` (the card's rule 10 asks for byte for byte). A later card that changes DEFAULTS on purpose moves that line.
 *  - D-T-253.7 A condition must carry `value` (rule 5 lists what it may be, and every default condition has one).
 */

const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS or reads files.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};
const CONFIG = TABLE.config;
const INVALID = { error: 'Bad request', code: 'INVALID_SETTING' };
const WRITE_OPS = /PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems/;
const PER_LEVEL = ['INTERVIEW_TYPES', 'PANEL_CONFIG', 'REJECTION_RULES', 'SLA_THRESHOLDS'];
const clone = <T>(v: T): T => structuredClone(v);
const S = (v: unknown) => (v as any)?.S as string | undefined;
type Check = 'SHAPE' | 'SIZE' | 'LEVELS';

// ---------------------------------------------------------------- worlds

/** Company A with the real Standard pack, B with nothing (support/nh-253/world.ts builds it once per process). */
const pack = (): Tables => packTables();
const isConfigOf = (r: Row, company: string) => S(r['PK']) === `TENANT#${company}` && String(S(r['SK'])).startsWith('CONFIG#');
const typeOfRow = (r: Row) => String(S(r['SK'])).replace(/^CONFIG#/, '').replace(/#v\d+$/, '');
/** The pack world where company A keeps only the settings types named (every other A settings row taken out). */
function onlyTypes(t: Tables, keep: string[], company = A): Tables {
  const out = clone(t);
  out[CONFIG] = (out[CONFIG] ?? []).filter((r) => !isConfigOf(r, company) || keep.includes(typeOfRow(r)));
  return out;
}
/** A settings version row (active), as the handler writes it. */
const versionRow = (company: string, type: string, v: number, data: unknown): Row =>
  av({ PK: `TENANT#${company}`, SK: `CONFIG#${type}#v${v}`, GSI1PK: `TENANT#${company}#ACTIVE`, GSI1SK: `CONFIG#${type}`, tenant_id: company, configType: type, version: v, isActive: true, data: data as any, createdAt: '2026-12-01T08:00:00.000Z' });
/** Company A's active version of `type` replaced by `data` (same version number). */
function withData(t: Tables, type: string, data: unknown, company = A): Tables {
  const out = onlyTypes(t, (TYPES as readonly string[]).filter((x) => x !== type), company);
  out[CONFIG]!.push(versionRow(company, type, 1, data));
  return out;
}
let bothBuilt: Tables | undefined;
/** Company A and company B both with the real Standard pack. */
function bothPacked(): Tables {
  if (!bothBuilt) {
    const r = runPack(B, 'dev', { tables: pack() });
    if (r.code !== 0) throw new Error(`the Standard pack did not run for company B (exit ${r.code}): ${(r.stdout + r.stderr).slice(-600)}`);
    bothBuilt = r.tables;
  }
  return clone(bothBuilt);
}

// ---------------------------------------------------------------- calls

const seenVersion = (type: string, t: Tables, company: string) =>
  Math.max(0, ...(t[CONFIG] ?? []).filter((r) => S(r['PK']) === `TENANT#${company}` && S(r['configType']) === type && (r['isActive'] as any)?.BOOL === true).map((r) => Number((r['version'] as any)?.N)));
const companyOfCaller = (caller: any) => (caller?.company === 'B' ? B : A);
const manage = (caller: any, method: string, body: unknown, t: Tables, fail?: Failure) =>
  ask('manageTalentFlowConfig', caller, { method, body }, { tables: t, ...(fail ? { fail } : {}) });
/** A PUT with the active version of the caller's company as expected_version. */
const save = (type: unknown, data: unknown, t: Tables, caller: any = C.adminOnly, extra: Record<string, unknown> = {}, fail?: Failure) =>
  manage(caller, 'PUT', { configType: type, data, expected_version: typeof type === 'string' ? seenVersion(type, t, companyOfCaller(caller)) : 0, ...extra }, t, fail);
const create = (type: string, data: unknown, t: Tables, caller: any = C.adminOnly) => manage(caller, 'POST', { configType: type, data }, t);

const logs = (r: { calls: any[] }) => r.calls.filter((c: any) => c.service === 'log').map((c: any) => `${c.message}${c.extra === undefined ? '' : ' ' + JSON.stringify(c.extra)}`);
const invalidLines = (r: { calls: any[] }) => logs(r).filter((l) => l.includes('CONFIG_INVALID'));
const dbWrites = (r: { calls: any[] }) => calls(r).filter((c) => c.service === 'dynamodb' && WRITE_OPS.test(c.op)).map((c) => `${c.op} ${c.table ?? ''}`);
const configCalls = (r: { calls: any[] }) => calls(r).filter((c) => c.service === 'dynamodb' && c.table === CONFIG);
/** The CONFIG#<TYPE> a config-table call names (key condition value, or key), and the company key it names. */
const keyOf = (c: any) => {
  const v = c.input?.ExpressionAttributeValues ?? {};
  const k = c.input?.Key ?? {};
  return { pk: String(S(v[':pk']) ?? S(k['PK']) ?? ''), sk: String(S(v[':sk']) ?? S(v[':skPrefix']) ?? S(k['SK']) ?? '') };
};
const readsOf = (r: { calls: any[] }, types: string[]) => configCalls(r).filter((c) => types.some((t) => keyOf(c).sk.startsWith(`CONFIG#${t}`)));
const same = (a: Tables, b: Tables) => JSON.stringify(a) === JSON.stringify(b);

/** Refused as the card says (D-T-253.1). */
function expectRefused(r: Run, before: Tables, what: string, type: string, check: Check, body: unknown = INVALID) {
  expect.soft(statusOf(r), `${what}: 400 (${describe(r)})`).toBe(400);
  expect.soft(bodyOf(r), `${what}: exactly ${JSON.stringify(body)}`).toEqual(body);
  expect.soft(dbWrites(r), `${what}: no DynamoDB write of any kind (no version, no audit row, no switch-off)`).toEqual([]);
  expect.soft(same(r.tables, before), `${what}: the tables are as before`).toBe(true);
  expect.soft(invalidLines(r), `${what}: one log line CONFIG_INVALID configType=${type} check=${check}`).toEqual([`CONFIG_INVALID configType=${type} check=${check}`]);
}
/** Saved: 200 (201 for a POST), the active version holds what was sent, and no CONFIG_INVALID line. */
function expectSaved(r: Run, what: string, type: string, data: unknown, company = A, want = 200) {
  expect.soft(statusOf(r), `${what}: ${want} (${describe(r)})`).toBe(want);
  // Compared as a yes or no, so a 10 000-letter case does not flood the report.
  expect.soft(isDeepStrictEqual(activeRow(r.tables, company, type)?.['data'], data), `${what}: the active ${type} holds what was sent`).toBe(true);
  expect.soft(invalidLines(r), `${what}: no CONFIG_INVALID line`).toEqual([]);
}
/** The real `validate(type, data)` (today's levels: the defaults), called directly, one process for the list. */
function validates(list: [string, unknown][]): boolean[] {
  const run = runModule(list.map(([type, data]) => ({ fn: 'validate', args: [type, data] })), { tables: {} });
  expect(run.importError, 'recruitment-settings.mjs imports').toBeUndefined();
  return run.results.map((x) => (x.ok ? x.value === true : (`threw ${x.error?.name}` as unknown as boolean)));
}
/** Each case refused through the handler and by `validate`; each `ok` case saved and taken by `validate`. */
function judgeShapes(type: SettingType, bad: [string, unknown][], ok: [string, unknown][]) {
  const base = pack();
  for (const [what, data] of bad) expectRefused(save(type, data, base), base, `${type}, ${what}`, type, 'SHAPE');
  for (const [what, data] of ok) expectSaved(save(type, data, base), `${type}, ${what}`, type, data);
  const direct = validates([...bad, ...ok].map(([, d]) => [type, d]));
  [...bad, ...ok].forEach(([what], i) => expect.soft(direct[i], `validate('${type}', ${what}) itself answers ${i < bad.length ? 'false' : 'true'}`).toBe(i >= bad.length));
}
const D = (t: SettingType) => defaultOf(t);
const mod = (t: SettingType, f: (d: any) => void): any => { const d = D(t); f(d); return d; };
const letters = (n: number, c = 'a') => c.repeat(n);

test.describe('NH-253 · The settings save refuses the shapes the check lets through today', () => {
  // ---------------------------------------------------------------- control

  test('Control: the pack world is as built (A holds all twelve types at version 1, B none), a default save is 200, so the fixtures are good requests', async ({}, testInfo) => {
    once(testInfo.project.name);
    const t = pack();
    for (const type of TYPES) expect.soft(activeRow(t, A, type)?.['version'], `A's ${type} is at version 1`).toBe(1);
    expect.soft((t[CONFIG] ?? []).filter((r) => isConfigOf(r, B)), 'B holds no settings').toEqual([]);
    const r = save('SCORING_WEIGHTS', D('SCORING_WEIGHTS'), t);
    expect.soft([statusOf(r), bodyOf(r)?.version], `the default SCORING_WEIGHTS saves as version 2 (${describe(r)})`).toEqual([200, 2]);
    expect.soft(invalidLines(r), 'a save that passes writes no CONFIG_INVALID line').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-1

  test('AC-1 Criteria: bad, empty, spaced, long or repeated keys, bad or long labels, no criteria and 13 criteria are refused; 12 criteria, team_work and a 40-letter label save', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(5 * 60_000);
    const withC = (f: (c: any[]) => void) => mod('SCORING_WEIGHTS', (d) => f(d.defaultCriteria));
    const many = (n: number) => Array.from({ length: n }, (_x, i) => ({ key: `crit${i + 1}`, label: `Criterion ${i + 1}` }));
    judgeShapes('SCORING_WEIGHTS', [
      ['a key that is an object', withC((c) => { c[0].key = { a: 1 }; })],
      ['a key that is a number', withC((c) => { c[0].key = 7; })],
      ['an empty key', withC((c) => { c[0].key = ''; })],
      ['a key with a space', withC((c) => { c[0].key = 'has space'; })],
      ['a key of 41 letters', withC((c) => { c[0].key = letters(41); })],
      ['a label that is a list', withC((c) => { c[0].label = ['x']; })],
      ['an empty label', withC((c) => { c[0].label = ''; })],
      ['a label of spaces only', withC((c) => { c[0].label = '   '; })],
      ['a label of 41 letters', withC((c) => { c[0].label = letters(41, 'L'); })],
      ['two criteria with one key (different labels)', withC((c) => { c[1].key = c[0].key; })],
      ['no criteria', withC((c) => { c.length = 0; })],
      ['13 criteria', mod('SCORING_WEIGHTS', (d) => { d.defaultCriteria = many(13); })],
    ], [
      ['12 criteria with distinct keys', mod('SCORING_WEIGHTS', (d) => { d.defaultCriteria = many(12); })],
      ['one criterion', mod('SCORING_WEIGHTS', (d) => { d.defaultCriteria = many(1); })],
      ['a snake-case key team_work', withC((c) => { c.push({ key: 'team_work', label: 'Team work' }); })],
      ['a label of exactly 40 letters', withC((c) => { c[0].label = letters(40, 'L'); })],
      ['a key of exactly 40 letters', withC((c) => { c[0].key = letters(40); })],
      ['two criteria with one label and different keys (D-T-253.3)', withC((c) => { c[1].label = c[0].label; })],
    ]);
  });

  // ---------------------------------------------------------------- AC-2

  test('AC-2 Moods: two moods keyed A, an empty or spaced key, a 5 000- or 41-letter label, an empty or spaces-only label are refused; seven moods and a 40-letter label save', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(5 * 60_000);
    const withM = (f: (m: any[]) => void) => mod('SENTIMENT_SCALE', (d) => f(d.moods));
    judgeShapes('SENTIMENT_SCALE', [
      ['two moods keyed A (finding 7)', withM((m) => { m[0].key = 'A'; m[1].key = 'A'; })],
      ['an empty key', withM((m) => { m[0].key = ''; })],
      ['a key with a space', withM((m) => { m[0].key = 'VERY INTERESTED'; })],
      ['a key that is a number', withM((m) => { m[0].key = 3; })],
      ['a label of 5 000 letters', withM((m) => { m[0].label = letters(5000, 'M'); })],
      ['a label of 41 letters', withM((m) => { m[0].label = letters(41, 'M'); })],
      ['an empty label', withM((m) => { m[0].label = ''; })],
      ['a label of spaces only', withM((m) => { m[0].label = '  '; })],
    ], [
      ['seven moods with distinct keys (rec-12\'s EXTRA_n case)', withM((m) => { while (m.length < 7) m.push({ key: `EXTRA_${m.length}`, label: 'Extra', atRisk: false }); })],
      ['a label of exactly 40 letters', withM((m) => { m[0].label = letters(40, 'M'); })],
    ]);
  });

  // ---------------------------------------------------------------- AC-3

  test('AC-3 Interview types: an empty or repeated key, an empty or 41-letter label, 21 types, a type twice in one level\'s list and no types are refused; 20 types, GROUP and the length cases save', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(5 * 60_000);
    const withT = (f: (d: any) => void) => mod('INTERVIEW_TYPES', f);
    const upTo = (n: number) => withT((d) => { while (d.types.length < n) d.types.push({ key: `EXTRA_${d.types.length}`, label: `Extra ${d.types.length}`, optional: true }); });
    judgeShapes('INTERVIEW_TYPES', [
      ['a type key that is empty', withT((d) => { d.types.push({ key: '', label: 'Nameless', optional: true }); })],
      ['a type key with a space', withT((d) => { d.types.push({ key: 'GROUP CHAT', label: 'Group chat', optional: true }); })],
      ['two types with one key', withT((d) => { d.types.push({ key: 'FINAL', label: 'Final again', optional: true }); })],
      ['an empty label', withT((d) => { d.types[4].label = ''; })],
      ['a label of spaces only', withT((d) => { d.types[4].label = '   '; })],
      ['a label of 41 letters', withT((d) => { d.types[4].label = letters(41, 'T'); })],
      ['21 types', upTo(21)],
      ['MID requires PHONE_SCREEN twice', withT((d) => { d.requiredByLevel.MID = ['PHONE_SCREEN', 'PHONE_SCREEN']; })],
      ['no types (and no level requires one)', { types: [], requiredByLevel: { JUNIOR: [], MID: [], SENIOR: [] } }],
    ], [
      ['20 types', upTo(20)],
      ['rec-12\'s GROUP change', withT((d) => { d.types.push({ key: 'GROUP', label: 'Group', optional: true }); d.requiredByLevel.JUNIOR = ['PHONE_SCREEN', 'GROUP']; })],
      ['a length of 15 minutes (int-01 AC-15)', withT((d) => { d.types[0].default_length_minutes = 15; })],
      ['a length of 240 minutes (int-01 AC-15)', withT((d) => { d.types[1].default_length_minutes = 240; })],
      ['a length of 60 minutes (int-01 AC-15)', withT((d) => { d.types[2].default_length_minutes = 60; })],
      ['the same type required at two levels', withT((d) => { d.requiredByLevel.JUNIOR = ['PHONE_SCREEN', 'TECHNICAL']; })],
    ]);
    // Today's length checks stay: 10 and 250 minutes are still refused.
    const base = pack();
    for (const n of [10, 250, 20]) expectRefused(save('INTERVIEW_TYPES', withT((d) => { d.types[0].default_length_minutes = n; }), base), base, `INTERVIEW_TYPES, a length of ${n} minutes (today's check)`, 'INTERVIEW_TYPES', 'SHAPE');
  });

  // ---------------------------------------------------------------- AC-4

  test('AC-4 Levels shape: an empty, spaces-only or 41-letter level label and order 0, 100, 1.5 or "1" are refused; Entry and order 99 save', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(5 * 60_000);
    const withL = (f: (l: any[]) => void) => mod('SENIORITY_PROFILES', (d) => f(d.levels));
    judgeShapes('SENIORITY_PROFILES', [
      ['an empty label', withL((l) => { l[0].label = ''; })],
      ['a label of spaces only', withL((l) => { l[0].label = '    '; })],
      ['a label of 41 letters', withL((l) => { l[0].label = letters(41, 'J'); })],
      ['order 0', withL((l) => { l[0].order = 0; })],
      ['order 100', withL((l) => { l[0].order = 100; })],
      ['order 1.5', withL((l) => { l[0].order = 1.5; })],
      ['order "1" (text)', withL((l) => { l[0].order = '1'; })],
      ['order 1e300', withL((l) => { l[0].order = 1e300; })],
    ], [
      ['the label Entry (rec-12\'s case)', withL((l) => { l[0].label = 'Entry'; })],
      ['order 99', withL((l) => { l[2].order = 99; })],
      ['a label of exactly 40 letters', withL((l) => { l[0].label = letters(40, 'J'); })],
    ]);
  });

  // ---------------------------------------------------------------- AC-5

  test('AC-5 Rule content: repeated ids, bad severity, name, description, category, conditions, operator, signal, value, path, cooldown, template, priority, supersedes and 51 rules are refused; the defaults, the Flags screen\'s list, a full rule and 50 rules save', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(8 * 60_000);
    const R = () => D('INTELLIGENCE_RULES');
    const withR = (f: (rules: any[]) => void) => { const d = R(); f(d.rules); return d; };
    const notify = (rules: any[]) => rules.find((r) => r.action?.type === 'NOTIFY');
    const draft = (rules: any[]) => rules.find((r) => r.action?.type === 'DRAFT_CANDIDATE_MESSAGE');
    const copies = (n: number) => withR((rules) => { const first = rules[0]; for (let i = rules.length; i < n; i++) rules.push({ ...clone(first), id: `RULE-NH253-${String(i).padStart(3, '0')}` }); });
    judgeShapes('INTELLIGENCE_RULES', [
      ['two rules with one id', withR((rules) => { rules[1].id = rules[0].id; })],
      ['severity URGENT', withR((rules) => { rules[0].severity = 'URGENT'; })],
      ['no severity', withR((rules) => { delete rules[0].severity; })],
      ['severity 1', withR((rules) => { rules[0].severity = 1; })],
      ['an empty name', withR((rules) => { rules[0].name = ''; })],
      ['a name of spaces only', withR((rules) => { rules[0].name = '   '; })],
      ['a name of 81 letters', withR((rules) => { rules[0].name = letters(81, 'N'); })],
      ['a description that is a number', withR((rules) => { rules[0].description = 5; })],
      ['a description of 501 letters', withR((rules) => { rules[0].description = letters(501, 'D'); })],
      ['a category of 41 letters', withR((rules) => { rules[0].category = letters(41, 'C'); })],
      ['a category that is a list', withR((rules) => { rules[0].category = ['x']; })],
      ['a rule with no conditions', withR((rules) => { rules[0].conditions = []; })],
      ['a rule with 11 conditions', withR((rules) => { const c = rules[0].conditions[0]; rules[0].conditions = Array.from({ length: 11 }, () => clone(c)); })],
      ['a condition with an extra key', withR((rules) => { rules[0].conditions[0].note = 'x'; })],
      ['operator contains', withR((rules) => { rules[0].conditions[0].operator = 'contains'; })],
      ['signal "sla status"', withR((rules) => { rules[0].conditions[0].signal = 'sla status'; })],
      ['a condition with no value (D-T-253.7)', withR((rules) => { delete rules[0].conditions[0].value; })],
      ['a value that is an object but not { setting }', withR((rules) => { rules[0].conditions[0].value = { a: 1 }; })],
      ['a value that is a nested list', withR((rules) => { rules[0].conditions[0].value = [['BREACHED']]; })],
      ['a value that is a list holding an object', withR((rules) => { rules[0].conditions[0].value = [{ a: 1 }]; })],
      ['a value of 201 letters', withR((rules) => { rules[0].conditions[0].value = letters(201, 'V'); })],
      ['a value list of 51', withR((rules) => { rules[0].conditions[0].operator = 'in'; rules[0].conditions[0].value = Array.from({ length: 51 }, (_x, i) => `S${i}`); })],
      ['a value list holding a 201-letter text', withR((rules) => { rules[0].conditions[0].operator = 'in'; rules[0].conditions[0].value = ['BREACHED', letters(201, 'V')]; })],
      ['a value that is null', withR((rules) => { rules[0].conditions[0].value = null; })],
      ['path "a b"', withR((rules) => { rules[0].conditions[0].path = 'a b'; })],
      ['cooldown 8761', withR((rules) => { notify(rules).action.cooldown = 8761; })],
      ['cooldown 1e300', withR((rules) => { notify(rules).action.cooldown = 1e300; })],
      ['a DRAFT_CANDIDATE_MESSAGE with no template', withR((rules) => { delete draft(rules).action.template; })],
      ['a DRAFT_CANDIDATE_MESSAGE with template welcome_note', withR((rules) => { draft(rules).action.template = 'welcome_note'; })],
      ['a NOTIFY with template welcome_note', withR((rules) => { notify(rules).action.template = 'welcome_note'; })],
      ['priority NOW', withR((rules) => { notify(rules).action.priority = 'NOW'; })],
      ['supersedes ["x"]', withR((rules) => { rules[0].supersedes = ['x']; })],
      ['51 rules', copies(51)],
    ], [
      ['the default list unchanged', R()],
      ['a rule with severity CRITICAL, a 500-letter description, a 40-letter category and a path', withR((rules) => { Object.assign(rules[0], { severity: 'CRITICAL', description: letters(500, 'D'), category: letters(40, 'C') }); rules[0].conditions[0].path = 'status'; })],
      ['each of the eight operators', withR((rules) => {
        rules[0].conditions = [['equals', 'A'], ['notEquals', 'B'], ['greaterThan', 1], ['lessThan', 9], ['greaterThanOrEqual', 2], ['lessThanOrEqual', 8], ['in', ['A', 'B']], ['notIn', [1, 2]]].map(([operator, value]) => ({ signal: 'SLA_STATUS', operator, value }));
      })],
      ['a value of 200 letters, a list of 50, true and a number', withR((rules) => {
        rules[0].conditions = [{ signal: 'SLA_STATUS', operator: 'equals', value: letters(200, 'V') }, { signal: 'SLA_STATUS', operator: 'in', value: Array.from({ length: 50 }, (_x, i) => `S${i}`) }, { signal: 'PANEL_SPLIT_FLAG', operator: 'equals', value: true }, { signal: 'STRONG_NO_COUNT', operator: 'greaterThan', value: 0 }];
      })],
      ['10 conditions', withR((rules) => { const c = rules[0].conditions[0]; rules[0].conditions = Array.from({ length: 10 }, () => clone(c)); })],
      ['a name of 80 letters', withR((rules) => { rules[0].name = letters(80, 'N'); })],
      ['cooldown 8760 and 0, priority HIGH', withR((rules) => { notify(rules).action.cooldown = 8760; rules[1].action.cooldown = 0; rules[1].action.priority = 'HIGH'; })],
      ['the list the Flags screen builds (an older list without the gone-quiet rules, two switched off, then withAddedRules)', withR((rules) => {
        const older = rules.filter((r) => !['RULE-QUIET-001', 'RULE-QUIETSTRONG-001'].includes(r.id)).map((r, i) => (i < 2 ? { ...r, enabled: false } : r));
        rules.length = 0; rules.push(...withAddedRules(older));
      })],
      ['50 rules', copies(50)],
    ]);
  });

  // ---------------------------------------------------------------- AC-6

  test('AC-6 Number and text limits: Time limits over 8 760 hours or 365 days and a 201-letter subject or 10 001-letter body are refused; 8 760, 365, 720, 200 and 10 000 save; REC-17\'s answers are unchanged', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(6 * 60_000);
    const withS = (f: (d: any) => void) => mod('SLA_THRESHOLDS', f);
    judgeShapes('SLA_THRESHOLDS', [
      ['feedbackDueHours 8761', withS((d) => { d.feedbackDueHours = 8761; })],
      ['feedbackDueHours 1e300', withS((d) => { d.feedbackDueHours = 1e300; })],
      ['interviewMissedAfterHours 8761', withS((d) => { d.interviewMissedAfterHours = 8761; })],
      ['the stage key APPLIED at 8761', withS((d) => { d.APPLIED = 8761; })],
      ['the stage key OFFER at 1e300', withS((d) => { d.OFFER = 1e300; })],
      ['stageLimitHours.MID 8761', withS((d) => { d.stageLimitHours.MID = 8761; })],
      ['engagementLimitDays 366', withS((d) => { d.engagementLimitDays = 366; })],
      ['offerExpiryWarningDays 366', withS((d) => { d.offerExpiryWarningDays = 366; })],
    ], [
      ['every hour number at 8760 and every day number at 365', withS((d) => {
        for (const k of ['APPLIED', 'SCREENING', 'INTERVIEW', 'OFFER', 'feedbackDueHours', 'interviewMissedAfterHours']) d[k] = 8760;
        for (const l of Object.keys(d.stageLimitHours)) d.stageLimitHours[l] = 8760;
        d.engagementLimitDays = 365; d.offerExpiryWarningDays = 365;
      })],
      ['the screen\'s 720-hour case', withS((d) => { d.stageLimitHours.MID = 720; d.feedbackDueHours = 720; })],
    ]);
    const withE = (f: (d: any) => void) => mod('EMAIL_TEMPLATES', f);
    judgeShapes('EMAIL_TEMPLATES', [
      ['a subject of 201 letters (known placeholders only)', withE((d) => { d.interviewer_reminder.subject = `{candidate} ${letters(201 - 12, 'S')}`; })],
      ['a body of 10 001 letters (known placeholders only)', withE((d) => { d.candidate_check_in.body = `Hi {first_name} ${letters(10001 - 16, 'B')}`; })],
    ], [
      ['a subject of exactly 200 letters', withE((d) => { d.interviewer_reminder.subject = `{candidate} ${letters(200 - 12, 'S')}`; })],
      ['a body of exactly 10 000 letters', withE((d) => { d.candidate_check_in.body = `Hi {first_name} ${letters(10000 - 16, 'B')}`; })],
    ]);
    // The lengths above are what they say.
    expect(withE((d) => { d.interviewer_reminder.subject = `{candidate} ${letters(201 - 12, 'S')}`; }).interviewer_reminder.subject.length).toBe(201);
    expect(withE((d) => { d.candidate_check_in.body = `Hi {first_name} ${letters(10001 - 16, 'B')}`; }).candidate_check_in.body.length).toBe(10001);
    // REC-17: a gone-quiet field out of range still answers with its field, and logs as a shape refusal.
    const base = pack();
    expectRefused(save('SLA_THRESHOLDS', withS((d) => { d.quietAfterDays = 0; }), base), base, 'quietAfterDays 0 (REC-17)', 'SLA_THRESHOLDS', 'SHAPE', { ...INVALID, field: 'quietAfterDays' });
    expectRefused(save('SLA_THRESHOLDS', withS((d) => { d.strongScoreAtLeast = 5.5; }), base), base, 'strongScoreAtLeast 5.5 (REC-17)', 'SLA_THRESHOLDS', 'SHAPE', { ...INVALID, field: 'strongScoreAtLeast' });
  });

  // ---------------------------------------------------------------- AC-7

  test('AC-7 Size limit: over 100 000 bytes is refused before any settings read, for a covered type and for IT_QUEUES; 99 000 bytes of IT_QUEUES saves; bytes count, not letters', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(5 * 60_000);
    const base = pack();
    const bytes = (d: unknown) => Buffer.byteLength(JSON.stringify(d), 'utf8');
    const big = (what: string, type: string, data: unknown) => {
      const r = save(type, data, base);
      expectRefused(r, base, what, type, 'SIZE');
      expect.soft(configCalls(r).map((c) => `${c.op} ${keyOf(c).sk}`), `${what}: no call on the settings table at all (no active-index read, no transaction)`).toEqual([]);
      expect.soft(calls(r).filter((c) => c.service === 'dynamodb' && c.op === 'TransactWriteItems'), `${what}: no transaction`).toEqual([]);
    };
    const email = mod('EMAIL_TEMPLATES', (d) => { d.candidate_check_in.body = `Hi {first_name} ${letters(120000, 'B')}`; });
    big('EMAIL_TEMPLATES with one 120 000-letter body', 'EMAIL_TEMPLATES', email);
    const moods = mod('SENTIMENT_SCALE', (d) => { d.moods[0].label = letters(100000, 'M'); d.moods.push({ key: 'ONE_MORE', label: 'One more', atRisk: false }); });
    expect(bytes(moods), 'the mood case is over the limit').toBeGreaterThan(100000);
    big('SENTIMENT_SCALE with a 100 000-letter label and one more mood (finding 7)', 'SENTIMENT_SCALE', moods);
    big('IT_QUEUES of 120 000 bytes', 'IT_QUEUES', { queues: [{ id: 'q1', note: letters(120000, 'Q') }] });
    // Two-byte letters: 50 001 of them are 100 002 bytes, but only about 50 000 letters.
    const twoByte = mod('EMAIL_TEMPLATES', (d) => { d.candidate_check_in.body = 'é'.repeat(50001); });
    expect(JSON.stringify(twoByte).length, 'the two-byte body is under 100 000 letters').toBeLessThan(100000);
    expect(bytes(twoByte), 'and over 100 000 bytes').toBeGreaterThan(100000);
    big('EMAIL_TEMPLATES with a body of 50 001 two-byte letters', 'EMAIL_TEMPLATES', twoByte);
    const queuesTwoByte = { note: 'é'.repeat(50001) };
    big('IT_QUEUES of 50 001 two-byte letters', 'IT_QUEUES', queuesTwoByte);
    // Under the limit: an IT_QUEUES of 99 000 bytes saves (a type outside the twelve keeps saving any data under the limit).
    const sized = (n: number) => { const d = { queues: [{ id: 'q1', note: '' }] }; d.queues[0]!.note = letters(n - bytes(d), 'Q'); return d; };
    const under = sized(99000);
    expect(bytes(under), 'the IT_QUEUES case is 99 000 bytes').toBe(99000);
    expectSaved(save('IT_QUEUES', under, base), 'IT_QUEUES of 99 000 bytes', 'IT_QUEUES', under);
    const exact = sized(100000);
    expect(bytes(exact), 'exactly 100 000 bytes').toBe(100000);
    expectSaved(save('IT_QUEUES', exact, base), 'IT_QUEUES of exactly 100 000 bytes', 'IT_QUEUES', exact);
    // One byte over (lock check round 1, M09: a limit of 100 001 must not pass).
    const oneOver = sized(100001);
    expect(bytes(oneOver), 'exactly 100 001 bytes').toBe(100001);
    big('IT_QUEUES of exactly 100 001 bytes', 'IT_QUEUES', oneOver);
  });

  // ---------------------------------------------------------------- AC-8

  test('AC-8 A levels change re-checks the per-level settings: refused on the pack, saved where nothing per-level is saved or what is saved already fails today, label changes read nothing extra, POST too, company B judged on B only', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(8 * 60_000);
    const L = (keys: string[]) => ({ levels: keys.map((key, i) => ({ key, label: key[0] + key.slice(1).toLowerCase(), order: i + 1 })) });
    const TWO = L(['JUNIOR', 'SENIOR']);
    const LEAD = L(['LEAD']);
    // The pack world (rec-12 AC-1's two moved saves, now refusals).
    const base = pack();
    for (const [what, data] of [['[JUNIOR, SENIOR] on the pack', TWO], ['[LEAD] on the pack', LEAD], ['[JUNIOR, MID, LEAD] (as many levels, one key changed) on the pack', L(['JUNIOR', 'MID', 'LEAD'])]] as const) expectRefused(save('SENIORITY_PROFILES', data, base), base, what, 'SENIORITY_PROFILES', 'LEVELS');
    // A label-only change (and a new order) of the same three keys is saved and reads none of the four per-level types.
    const relabel = mod('SENIORITY_PROFILES', (d) => { d.levels[0].label = 'Entry'; d.levels[0].order = 3; d.levels[2].order = 1; d.levels.reverse(); });
    const rl = save('SENIORITY_PROFILES', relabel, base);
    expectSaved(rl, 'a label and order change of the same three keys', 'SENIORITY_PROFILES', relabel);
    expect.soft(readsOf(rl, PER_LEVEL).map((c) => `${c.op} ${keyOf(c).sk}`), 'the label change reads none of INTERVIEW_TYPES, PANEL_CONFIG, REJECTION_RULES, SLA_THRESHOLDS').toEqual([]);

    // A world holding only SENIORITY_PROFILES: both changes save (rec-12's moved lines).
    const levelsOnly = onlyTypes(base, ['SENIORITY_PROFILES']);
    for (const [what, data] of [['[JUNIOR, SENIOR] with only the levels saved', TWO], ['[LEAD] with only the levels saved', LEAD]] as const) expectSaved(save('SENIORITY_PROFILES', data, levelsOnly), what, 'SENIORITY_PROFILES', data);
    // Only REJECTION_RULES (for JUNIOR, MID, SENIOR) saved next to the levels: [LEAD] is refused.
    const rejection = onlyTypes(base, ['SENIORITY_PROFILES', 'REJECTION_RULES']);
    expectRefused(save('SENIORITY_PROFILES', LEAD, rejection), rejection, '[LEAD] with REJECTION_RULES saved', 'SENIORITY_PROFILES', 'LEVELS');
    // Each of the four on its own blocks a change it no longer fits.
    for (const type of PER_LEVEL) {
      const one = onlyTypes(base, ['SENIORITY_PROFILES', type]);
      expectRefused(save('SENIORITY_PROFILES', LEAD, one), one, `[LEAD] with only ${type} saved`, 'SENIORITY_PROFILES', 'LEVELS');
    }
    // A per-level setting that already fails today's check (an old shape) does not block the change.
    const oldPanel = { panelSize: { JUNIOR: 2, MID: 3, SENIOR: 4 }, minimumPanel: 2 };
    const old = withData(onlyTypes(base, ['SENIORITY_PROFILES']), 'PANEL_CONFIG', oldPanel);
    expect(validates([['PANEL_CONFIG', oldPanel]])[0], 'the old PANEL_CONFIG shape fails today\'s check').toBe(false);
    expectSaved(save('SENIORITY_PROFILES', LEAD, old), '[LEAD] with only an old-shape PANEL_CONFIG', 'SENIORITY_PROFILES', LEAD);
    // An old shape next to a fitting REJECTION_RULES still refuses (the old one is skipped, the other one counts).
    const mixed = withData(onlyTypes(base, ['SENIORITY_PROFILES', 'REJECTION_RULES']), 'PANEL_CONFIG', oldPanel);
    expectRefused(save('SENIORITY_PROFILES', LEAD, mixed), mixed, '[LEAD] with an old-shape PANEL_CONFIG and a fitting REJECTION_RULES', 'SENIORITY_PROFILES', 'LEVELS');

    // POST, the first version, on a company with the per-level settings and no SENIORITY_PROFILES (today's levels: the defaults).
    const noLevels = onlyTypes(base, (TYPES as readonly string[]).filter((t) => t !== 'SENIORITY_PROFILES'));
    expectRefused(create('SENIORITY_PROFILES', LEAD, noLevels), noLevels, 'POST [LEAD], per-level settings saved, no levels yet', 'SENIORITY_PROFILES', 'LEVELS');
    expectRefused(create('SENIORITY_PROFILES', TWO, noLevels), noLevels, 'POST [JUNIOR, SENIOR], per-level settings saved, no levels yet', 'SENIORITY_PROFILES', 'LEVELS');
    const same3 = L(['JUNIOR', 'MID', 'SENIOR']);
    const first = create('SENIORITY_PROFILES', same3, noLevels);
    expectSaved(first, 'POST of the three default keys', 'SENIORITY_PROFILES', same3, A, 201);
    expect.soft(readsOf(first, PER_LEVEL).map((c) => keyOf(c).sk), 'the first version of the same three keys reads none of the four (D-T-253.4)').toEqual([]);
    // And PUT with no SENIORITY_PROFILES row (expected_version 0) the same.
    expectRefused(save('SENIORITY_PROFILES', LEAD, noLevels), noLevels, 'PUT [LEAD] with no levels saved yet', 'SENIORITY_PROFILES', 'LEVELS');

    // Company walk: B holds only its levels, A the full pack; B's [LEAD] saves, and every settings read uses B's keys only,
    // whatever the body says.
    const walk = clone(base);
    walk[CONFIG]!.push(versionRow(B, 'SENIORITY_PROFILES', 1, D('SENIORITY_PROFILES')));
    const b = save('SENIORITY_PROFILES', LEAD, walk, C.adminB, { tenantId: A, tenant_id: A, company: A });
    expectSaved(b, 'company B saves [LEAD] (A holds the full pack)', 'SENIORITY_PROFILES', LEAD, B);
    expect.soft(configCalls(b).map((c) => keyOf(c).pk).filter((pk) => !pk.startsWith(`TENANT#${B}`)), 'every settings-table call names company B only').toEqual([]);
    expect.soft(JSON.stringify(configCalls(b)), 'no settings-table call names company A').not.toContain(A);
    // And the other way: B holds the full pack, A only its levels; B's [LEAD] is refused on B's own settings, A's saves.
    const both = onlyTypes(bothPacked(), ['SENIORITY_PROFILES'], A);
    const bRefused = save('SENIORITY_PROFILES', LEAD, both, C.adminB);
    expectRefused(bRefused, both, 'company B saves [LEAD] on its own pack', 'SENIORITY_PROFILES', 'LEVELS');
    expect.soft(configCalls(bRefused).map((c) => keyOf(c).pk).filter((pk) => !pk.startsWith(`TENANT#${B}`)), 'B\'s refused save reads B only').toEqual([]);
    expectSaved(save('SENIORITY_PROFILES', LEAD, both), 'company A saves [LEAD] with only its levels (B holds a pack)', 'SENIORITY_PROFILES', LEAD, A);

    // Control: a DynamoDB error on one of the four reads is the handler's existing 500, and nothing is written.
    const dry = save('SENIORITY_PROFILES', LEAD, rejection);
    const queries = calls(dry).filter((c) => c.service === 'dynamodb' && c.op === 'Query');
    const at = queries.findIndex((c) => c.table === CONFIG && keyOf(c).sk === 'CONFIG#REJECTION_RULES');
    expect(at, 'the levels save reads REJECTION_RULES (the read to fail)').toBeGreaterThanOrEqual(0);
    const failed = save('SENIORITY_PROFILES', LEAD, rejection, C.adminOnly, {}, { service: 'dynamodb', ops: ['Query'], nth: at + 1, message: 'Rate exceeded', name: 'ThrottlingException' });
    expect.soft([statusOf(failed), bodyOf(failed)], `a throttled REJECTION_RULES read: 500 (${describe(failed)})`).toEqual([500, { error: 'Internal server error' }]);
    expect.soft(dbWrites(failed), 'and no write').toEqual([]);
    expect.soft(same(failed.tables, rejection), 'the tables are as before').toBe(true);
  });

  // ---------------------------------------------------------------- AC-9

  test('AC-9 The log line: one CONFIG_INVALID line per refusal with the right check; a bad type name logs INVALID_NAME, never its text; no log holds a saved value, name or email', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(5 * 60_000);
    const base = pack();
    // A type name that fails today's name pattern: refused, logged as INVALID_NAME with check SHAPE, and its text is never printed.
    const names: [string, unknown, string[]][] = [
      ['SCORING_WEIGHTS#v9 (finding 3)', 'SCORING_WEIGHTS#v9', ['#v9', 'SCORING_WEIGHTS']],
      ['a name with markup', 'bad name <b>QZX</b>', ['QZX', '<b>', 'bad name']],
      ['a name of 65 letters', letters(65, 'Q'), [letters(20, 'Q')]],
      ['a number', 7, ['configType=7']],
      ['a list', ['SCORING_WEIGHTS'], ['SCORING_WEIGHTS']],
    ];
    for (const [what, name, never] of names) {
      const r = save(name, { a: 1 }, base);
      expectRefused(r, base, `type name ${what}`, 'INVALID_NAME', 'SHAPE');
      for (const n of never) expect.soft(logs(r).filter((l) => l.includes(n)), `type name ${what}: no log line holds "${n}"`).toEqual([]);
    }
    // Over the size limit with a bad name: the size check runs first (D-T-253.2), and the name is still never printed.
    const both = save('bad name <b>QZX</b>', { note: letters(120000, 'Q') }, base);
    expectRefused(both, base, 'an oversize save with a bad name', 'INVALID_NAME', 'SIZE');
    expect.soft(logs(both).filter((l) => l.includes('QZX')), 'its name is not printed').toEqual([]);

    // Marked refusals of every kind: no log line holds the saved text, a key, a template text, a rule name, the caller's email or a company name.
    const MARK = 'Nh253Mark';
    const cases: [string, string, unknown, Check, Tables][] = [
      ['a marked criterion label of 41 letters', 'SCORING_WEIGHTS', mod('SCORING_WEIGHTS', (d) => { d.defaultCriteria[0].label = `${MARK}${letters(41 - MARK.length)}`; }), 'SHAPE', base],
      ['a marked key with a space', 'SENTIMENT_SCALE', mod('SENTIMENT_SCALE', (d) => { d.moods[0].key = `${MARK} key`; }), 'SHAPE', base],
      ['a marked template subject of 201 letters', 'EMAIL_TEMPLATES', mod('EMAIL_TEMPLATES', (d) => { d.interviewer_reminder.subject = `${MARK}${letters(201 - MARK.length)}`; }), 'SHAPE', base],
      ['a marked rule name of 81 letters', 'INTELLIGENCE_RULES', mod('INTELLIGENCE_RULES', (d) => { d.rules[0].name = `${MARK}${letters(81 - MARK.length)}`; }), 'SHAPE', base],
      ['a marked oversize body', 'EMAIL_TEMPLATES', mod('EMAIL_TEMPLATES', (d) => { d.candidate_check_in.body = `${MARK} ${letters(120000)}`; }), 'SIZE', base],
      ['a marked levels change', 'SENIORITY_PROFILES', { levels: [{ key: 'LEAD', label: MARK, order: 1 }] }, 'LEVELS', base],
    ];
    for (const [what, type, data, check, t] of cases) {
      const r = save(type, data, t);
      expectRefused(r, t, what, type, check);
      const text = logs(r).join('\n');
      for (const never of [MARK, '@example.test', 'sub-admin-a', COMPANY_NAME[A]!]) expect.soft(text.includes(never), `${what}: no log line holds "${never}"`).toBe(false);
    }
  });

  // ---------------------------------------------------------------- AC-10

  test('AC-10 What stays: DEFAULTS, TEMPLATE_TEXTS, REASONS, PLACEHOLDERS, TYPES and the export names as on c320dfd; every default saves; IT_QUEUES saves; a GET reads as before', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(5 * 60_000);
    const baseline = JSON.parse(readFileSync(join(__dirname, 'support', 'nh-253', 'baseline-c320dfd', 'settings-exports.json'), 'utf8'));
    const names = ['DEFAULTS', 'TEMPLATE_TEXTS', 'REASONS', 'PLACEHOLDERS', 'TYPES'];
    const run = runModule(names.map((n) => ({ get: n })), { tables: {} });
    expect(run.importError, 'recruitment-settings.mjs imports').toBeUndefined();
    names.forEach((n, i) => expect.soft(run.results[i]?.value, `${n} deep-equals its c320dfd value (D-T-253.6)`).toEqual(baseline[n]));
    expect.soft(run.exports, 'the exports are the same names as on c320dfd').toEqual(baseline.exports);
    // Every default still saves unchanged, as a new version.
    const base = pack();
    for (const type of TYPES) {
      const r = save(type, D(type), base);
      expect.soft([statusOf(r), bodyOf(r)?.version], `the default ${type} saves as version 2 (${describe(r)})`).toEqual([200, 2]);
    }
    // A type outside the twelve still saves any data under the limit (rec-12's Control and AC-1 last line).
    expectSaved(save('IT_QUEUES', { anything: [1, 2, 3] }, base), 'IT_QUEUES any data', 'IT_QUEUES', { anything: [1, 2, 3] });
    expectSaved(save('WORKFLOW_TEMPLATES', { steps: [{ id: 's1' }] }, base), 'WORKFLOW_TEMPLATES any data', 'WORKFLOW_TEMPLATES', { steps: [{ id: 's1' }] });
    // The GET path reads as before: the active row and the pack, through one active-index read; the list through one key read.
    const get = ask('manageTalentFlowConfig', C.recruiter, { method: 'GET', query: { configType: 'SCORING_WEIGHTS', active: 'true' } }, { tables: base });
    expect.soft(statusOf(get), `a recruiter reads SCORING_WEIGHTS (${describe(get)})`).toBe(200);
    expect.soft([bodyOf(get)?.version, bodyOf(get)?.data, bodyOf(get)?.defaults], 'the active version, its data and the pack').toEqual([1, D('SCORING_WEIGHTS'), baseline.DEFAULTS.SCORING_WEIGHTS]);
    expect.soft(configCalls(get).map((c) => `${c.op} ${keyOf(c).sk}`), 'one active-index read of that type').toEqual(['Query CONFIG#SCORING_WEIGHTS']);
    const list = ask('manageTalentFlowConfig', C.recruiter, { method: 'GET', query: { configType: 'SCORING_WEIGHTS' } }, { tables: base });
    expect.soft([statusOf(list), bodyOf(list)?.count], 'the list of versions: one').toEqual([200, 1]);
    expect.soft(configCalls(list).map((c) => `${c.op} ${keyOf(c).sk}`), 'one key read of that type\'s versions').toEqual(['Query CONFIG#SCORING_WEIGHTS#v']);
    expect.soft([...logs(get), ...logs(list)].filter((l) => l.includes('CONFIG_INVALID')), 'a read logs no CONFIG_INVALID line').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-11

  test('AC-11 The moved rec-12 lines hold on their new world: with only the levels saved, the per-level settings follow the active levels, whatever they are', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(5 * 60_000);
    // The rest of AC-11 is judged by the older locked suites themselves (rec-12, rec-ui-06 AC-10 on its new hash, and the others in the
    // review notes), run on the throwaway build.
    const levelsOnly = onlyTypes(pack(), ['SENIORITY_PROFILES']);
    const two = save('SENIORITY_PROFILES', { levels: [{ key: 'JUNIOR', label: 'Junior', order: 1 }, { key: 'SENIOR', label: 'Senior', order: 2 }] }, levelsOnly);
    expect(statusOf(two), `two levels save (${describe(two)})`).toBe(200);
    const stale = save('REJECTION_RULES', D('REJECTION_RULES'), two.tables);
    expectRefused(stale, two.tables, 'with two levels active, deciders for three', 'REJECTION_RULES', 'SHAPE');
    const fits = mod('REJECTION_RULES', (d) => { delete d.decider.MID; delete d.secondConfirmation.MID; });
    expectSaved(save('REJECTION_RULES', fits, two.tables), 'deciders for exactly the two active levels', 'REJECTION_RULES', fits);
    const lead = save('SENIORITY_PROFILES', { levels: [{ key: 'LEAD', label: 'Lead', order: 1 }] }, levelsOnly);
    expect(statusOf(lead), `[LEAD] saves with only the levels saved (${describe(lead)})`).toBe(200);
    const onlyLead = mod('REJECTION_RULES', (d) => { d.decider = { LEAD: 'HR_ONLY' }; d.secondConfirmation = { LEAD: false }; });
    expectSaved(save('REJECTION_RULES', onlyLead, lead.tables), 'a level the pack never had (LEAD), once it is active', 'REJECTION_RULES', onlyLead);
    // Once LEAD and its deciders are saved, a change back to the three defaults is refused (the saved deciders no longer fit).
    const after = save('REJECTION_RULES', onlyLead, lead.tables).tables;
    expectRefused(save('SENIORITY_PROFILES', D('SENIORITY_PROFILES'), after), after, 'back to the three defaults while deciders hold LEAD', 'SENIORITY_PROFILES', 'LEVELS');
  });

  // ---------------------------------------------------------------- AC-12

  test('AC-12 On pepla-dev the Admin test login: two moods keyed A and levels [LEAD] are refused, and the active version of each is the same before and after @pepla-dev', async ({ page }, testInfo) => {
    test.skip(!ON_DEV, 'pepla-dev only: the no-backend run covers this in AC-1 to AC-11.');
    test.skip(testInfo.project.name !== 'desktop-1280', 'pepla-dev: once, at one width.');
    test.setTimeout(4 * 60_000);
    // Copied from nh-249 AC-11: the Admin test login, Cognito sign-in and the TalentFlow API address. The stand-ins cannot prove that the
    // deployed save reads the four per-level settings through the role's real grant (NH-252 narrowed it), so this is the card's one dev test.
    const env = (k: string) => process.env[k] ?? '';
    const admin = { email: env('E2E_TF_EMAIL'), password: env('E2E_TF_PASSWORD') };
    expect(admin.email && admin.password, 'the admin test login is set (E2E_TF_EMAIL and _PASSWORD)').toBeTruthy();
    const { region, clientId } = devEnv();
    const oldEnv = join(REPO, 'hr-portal', 'src', 'environments', 'environment.ts');
    const tfApi = (/talentFlow\s*:\s*\{[^}]*?apiUrl\s*:\s*['"`]([^'"`]+)['"`]/s.exec(existsSync(oldEnv) ? readFileSync(oldEnv, 'utf8') : '')?.[1] ?? '').replace(/\/+$/, '').replace(/\/v1$/, '');
    expect(tfApi, 'the TalentFlow API address is written for pepla-dev (hr-portal environment.ts, talentFlow.apiUrl)').toMatch(/^https:\/\/[^/]+\.execute-api\./);
    const r = await page.request.post(`https://cognito-idp.${region}.amazonaws.com/`, {
      headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'AWSCognitoIdentityProviderService.InitiateAuth' },
      data: JSON.stringify({ AuthFlow: 'USER_PASSWORD_AUTH', ClientId: clientId, AuthParameters: { USERNAME: admin.email, PASSWORD: admin.password } }),
    });
    expect(r.status(), 'the Admin signs in at Cognito').toBe(200);
    const token = ((await r.json()) as any).AuthenticationResult.IdToken as string;
    const call = async (method: string, path: string, body?: unknown) =>
      page.request.fetch(`${tfApi}${path}`, { method, headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { data: JSON.stringify(body) }) });
    const read = async (type: string) => { const x = await call('GET', `/v1/config?configType=${type}&active=true`); expect(x.status(), `GET ${type} answers 200`).toBe(200); return (await x.json()) as { version: number | null; data: any }; };

    for (const [type, change] of [
      ['SENTIMENT_SCALE', (d: any) => ({ ...d, moods: d.moods.map((m: any, i: number) => (i < 2 ? { ...m, key: 'A' } : m)) })],
      ['SENIORITY_PROFILES', () => ({ levels: [{ key: 'LEAD', label: 'Lead', order: 1 }] })],
    ] as const) {
      const before = await read(type);
      expect(typeof before.version, `company A has ${type} (the Standard pack from the dev seed)`).toBe('number');
      const sent = await call('PUT', `/v1/config/${type}`, { configType: type, data: change(before.data), expected_version: before.version });
      expect([sent.status(), await sent.json()], `${type}: the change is refused`).toEqual([400, INVALID]);
      const after = await read(type);
      expect([after.version, after.data], `${type}: the active version and its data are the same as before`).toEqual([before.version, before.data]);
    }
  });
});
