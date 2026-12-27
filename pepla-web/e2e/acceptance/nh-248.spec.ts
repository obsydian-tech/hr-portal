import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import {
  A, BE, CANDIDATE, CONFIG, DL, E, GONE, K, L, LEVELS, MAIN_SEVEN, N, NEW_FIVE, OFF, OUTPUTS, P, PACK_IV_TYPES, PACK_SEED, PROGRESS_HELPER, P_PANEL_V2, P_REQUIRED,
  R, REPO, SCRIPT, SECRET_VALUES, SETTINGS_HELPER, STATE, SUS, T, TENANTS, TENANTS_PROD, TYPES, V0, VM, W, X,
  activeOf, addsIn, auditRows, av, candidateRow, companyRow, configRow, convert, linesOf, mainWorld, markerOf, oneWorld, packDefaults, plain, rawVersion,
  replacesIn, rowsOf, rowsOfCompany, runHelper, transactions, validates, versionsOf, type Row, type ScriptRun, type Tables,
} from './support/nh-248/harness';

/**
 * NH-248 · REC-12 before prod: convert the Recruitment settings that existing companies stored in the old shape (Jira NH-248). Amber.
 * One test per acceptance criterion, written from the card before any code. Spec: /mnt/project-files/onboarding-cards/specs/NH-248.md
 * (spec check round 1 passed after three fixes, 2 Dec 2026). Notes for the builder: cards/nh-248.md.
 *
 * AC-1 to AC-9 run scripts/tenancy/convert-recruitment-settings.mjs as a child process, each run a fresh Node process, against a fake
 * AWS (support/nh-248/fake-aws, REC-12's copy with code added only). The fake keeps the company table (read three rows a page) and the
 * settings table (a Query answers four rows a page). Company A's settings are written by the real Standard pack seed. AC-2, AC-3,
 * AC-5 and AC-6 also call the real lambda/shared helpers (validate, requiredInterviews, getRecruitmentSettings) against the same fake.
 * AC-10 reads the outputs and the script as text. AC-11 runs on pepla-dev only (@pepla-dev), read only. Nothing calls AWS or any AI.
 *
 * Pinned by the test writer where the card is silent (each is in cards/nh-248.md):
 *  - T-1 A settings row whose type is not one of the twelve is not the script's: it is neither converted nor a reason to stop. Dev
 *    company A holds one (`TEN04A_cfg-ten04-a-0001`, written by scripts/ci/seed-dev.py), and AC-11 needs A "left alone".
 *  - T-2 The line of a company: its id, then "would add" / "added" followed by the type names, "would replace" / "replaced" followed
 *    by `TYPE vN to vN+1` pairs, "left alone", "stopped" or "Failed". Before-deploy reports an old shape with the words "old shape",
 *    never "would replace" (it replaces nothing).
 *  - T-3 A refused run (bad id, neither or both of --tenant and --all, a bad --phase or --env) reads nothing and writes nothing.
 *  - T-4 --tenant reads the Company row from the company table of --env when given, else dev's (AC-11 runs --tenant with no --env).
 */

const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it runs the script against a fake AWS or reads files.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};
const BEFORE = ['--phase', 'before-deploy'];
const AFTER = ['--phase', 'after-deploy'];
const all = (...more: string[]) => ['--all', '--env', 'dev', ...more];
const one = (c: string, ...more: string[]) => ['--tenant', c, ...more];
const said = (r: ScriptRun) => `exit ${r.code}: ${r.out.slice(-500)}`;
const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const req = (types: string[], required: string[]) => types.map((type) => ({ type, required: required.includes(type) }));
const ALL_IV = ['PHONE_SCREEN', 'TECHNICAL', 'BEHAVIORAL', 'CULTURE_FIT', 'FINAL'];
const sorted = (xs: readonly string[]) => [...xs].sort();
/** Every config row of one company, as stored (key order kept), for byte-for-byte comparison. */
const configOf = (t: Tables, c: string) => (t[CONFIG] ?? []).filter((r) => (r['PK'] as any)?.S === `TENANT#${c}`).map((r) => JSON.stringify(r)).sort();
/** The active data of every type one company has: what a reader of the settings gets. */
const activeData = (t: Tables, c: string) => Object.fromEntries(TYPES.map((type) => [type, activeOf(t, c, type)?.['data']]).filter(([, d]) => d !== undefined));
/** A stored row as it must look once switched off: isActive false and no active-index keys, nothing else changed. */
const switchedOff = (row: Row) => { const r = structuredClone(row); delete r['GSI1PK']; delete r['GSI1SK']; r['isActive'] = { BOOL: false }; return plain(r); };
const noValues = (out: string) => SECRET_VALUES.filter((v) => out.includes(v));

test.describe('NH-248 convert old-shape Recruitment settings', () => {
  // ---------------------------------------------------------------- AC-1

  test('AC-1 Dry run writes nothing, and says what each company would get', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(3 * 60_000);
    const world = mainWorld();
    const before = convert(all(...BEFORE), { tables: world });
    const after = convert(all(...AFTER), { tables: world });
    for (const [phase, r] of [['before-deploy', before], ['after-deploy', after]] as const) {
      expect.soft(r.writes.map((w) => w.op), `${phase} dry run: no write call of any kind (${said(r)})`).toEqual([]);
      expect.soft(sameJson(r.tables, world), `${phase} dry run: every table as it was`).toBe(true);
      expect.soft(r.code, `${phase} dry run: exit 1, because X stopped (${said(r)})`).toBe(1);
      expect.soft(linesOf(r.out, OFF), `${phase}: the company with Recruitment off is not listed`).toBe('');
      expect.soft(linesOf(r.out, SUS), `${phase}: a company that is not ACTIVE is not listed`).toBe('');
      const x = linesOf(r.out, X);
      expect.soft(/stopped/i.test(x), `${phase}: X is stopped (${x})`).toBe(true);
      expect.soft(x.includes('PANEL_CONFIG') && x.includes('interviewRequirements.SENIOR'), `${phase}: X's line names PANEL_CONFIG and the field path interviewRequirements.SENIOR (${x})`).toBe(true);
      expect.soft(x.includes('ROLE_PLAY'), `${phase}: X's line never shows the stored value`).toBe(false);
      const a = linesOf(r.out, A);
      expect.soft(/left alone/i.test(a), `${phase}: A is left alone (${a})`).toBe(true);
      expect.soft([addsIn(a), replacesIn(a)], `${phase}: A would get nothing added or replaced`).toEqual([[], []]);
      for (const c of [P, N]) expect.soft(/would add/i.test(linesOf(r.out, c)), `${phase}: ${c === P ? 'P' : 'N'}'s dry-run line says "would add" (${linesOf(r.out, c)})`).toBe(true);
    }
    const pb = linesOf(before.out, P);
    expect.soft(addsIn(pb), `before-deploy: P would add the five types the old code never reads (${pb})`).toEqual(sorted(NEW_FIVE));
    expect.soft(replacesIn(pb), 'before-deploy: P would replace nothing').toEqual([]);
    expect.soft(addsIn(linesOf(before.out, N)), `before-deploy: N would add the same five (${linesOf(before.out, N)})`).toEqual(sorted(NEW_FIVE));
    const pa = linesOf(after.out, P);
    expect.soft(addsIn(pa), `after-deploy: P would add six (${pa})`).toEqual(sorted([...NEW_FIVE, 'INTELLIGENCE_RULES']));
    expect.soft(replacesIn(pa), 'after-deploy: P would replace four old shapes, each to the next version').toEqual(sorted(['PANEL_CONFIG v2 to v3', 'STAGE_CONFIG v1 to v2', 'SCORING_WEIGHTS v1 to v2', 'APPROVAL_RULES v1 to v2']));
    expect.soft(addsIn(linesOf(after.out, N)), `after-deploy with nothing applied yet: N would add all twelve (${linesOf(after.out, N)})`).toEqual(sorted(TYPES));
  });

  // ---------------------------------------------------------------- AC-2

  test('AC-2 The interview rules come from what each company stored', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(3 * 60_000);
    const p = convert(one(P, ...BEFORE, '--apply'), { tables: mainWorld() });
    expect(p.code, `before-deploy --apply for P (${said(p)})`).toBe(0);
    const it = activeOf(p.tables, P, 'INTERVIEW_TYPES');
    expect.soft(it?.['version'], 'P: INTERVIEW_TYPES version 1').toBe(1);
    expect.soft(it?.['data']?.requiredByLevel, 'P: the required types are the stored ones with required not false, in the pack\'s order, no repeats').toEqual(P_REQUIRED);
    expect.soft(it?.['data']?.types, 'P: the five types of the old page and the pack, same keys and labels').toEqual(PACK_IV_TYPES);
    expect.soft(validates([{ type: 'INTERVIEW_TYPES', data: it?.['data'], ctx: { levels: [...LEVELS] } }]), 'P: the value passes validate').toEqual([true]);

    const n = convert(one(N, ...BEFORE, '--apply'), { tables: mainWorld() });
    expect.soft(n.code, `before-deploy --apply for N (${said(n)})`).toBe(0);
    expect.soft(activeOf(n.tables, N, 'INTERVIEW_TYPES')?.['data']?.requiredByLevel, 'N (no PANEL_CONFIG at all): no level has a gate').toEqual({ JUNIOR: [], MID: [], SENIOR: [] });

    // A level with an empty list, or no list, gets [] (D-248.1), not the pack's lists.
    const panelL = { rules: { votesRequired: { JUNIOR: 2, MID: 3, SENIOR: 4 } }, interviewRequirements: { JUNIOR: req(ALL_IV, ['PHONE_SCREEN', 'CULTURE_FIT']), MID: [] } };
    const l = convert(one(L, ...BEFORE, '--apply'), { tables: oneWorld(L, [configRow(L, 'PANEL_CONFIG', 1, true, panelL)]) });
    expect.soft(l.code, `L (${said(l)})`).toBe(0);
    expect.soft(activeOf(l.tables, L, 'INTERVIEW_TYPES')?.['data']?.requiredByLevel, 'L: an empty MID list and a missing SENIOR list both give []').toEqual({ JUNIOR: ['PHONE_SCREEN', 'CULTURE_FIT'], MID: [], SENIOR: [] });
    const r = convert(one(R, ...BEFORE, '--apply'), { tables: oneWorld(R, [configRow(R, 'PANEL_CONFIG', 1, true, { rules: { votesRequired: { JUNIOR: 2, MID: 3, SENIOR: 4 } } })]) });
    expect.soft(r.code, `R (${said(r)})`).toBe(0);
    expect.soft(activeOf(r.tables, R, 'INTERVIEW_TYPES')?.['data']?.requiredByLevel, 'R (PANEL_CONFIG with no interviewRequirements): no level has a gate').toEqual({ JUNIOR: [], MID: [], SENIOR: [] });

    // A company that already holds an INTERVIEW_TYPES keeps it, in both phases.
    const own = { types: PACK_IV_TYPES, requiredByLevel: { JUNIOR: ['CULTURE_FIT'], MID: ['CULTURE_FIT'], SENIOR: ['FINAL'] } };
    const kWorld = oneWorld(K, [configRow(K, 'PANEL_CONFIG', 1, true, P_PANEL_V2), configRow(K, 'INTERVIEW_TYPES', 1, false, { types: PACK_IV_TYPES, requiredByLevel: { JUNIOR: [], MID: [], SENIOR: [] } }), configRow(K, 'INTERVIEW_TYPES', 2, true, own)]);
    const kept = (t: Tables) => [rawVersion(t, K, 'INTERVIEW_TYPES', 1), rawVersion(t, K, 'INTERVIEW_TYPES', 2), versionsOf(t, K, 'INTERVIEW_TYPES').length];
    const kb = convert(one(K, ...BEFORE, '--apply'), { tables: kWorld });
    expect.soft(kb.code, `K before-deploy (${said(kb)})`).toBe(0);
    expect.soft(kept(kb.tables), 'K: before-deploy keeps its own INTERVIEW_TYPES, both versions as they were, no new one').toEqual(kept(kWorld));
    const ka = convert(one(K, ...AFTER, '--apply'), { tables: kb.tables });
    expect.soft(ka.code, `K after-deploy (${said(ka)})`).toBe(0);
    expect.soft(kept(ka.tables), 'K: after-deploy keeps it too').toEqual(kept(kWorld));
    expect.soft(activeOf(ka.tables, K, 'PANEL_CONFIG')?.['version'], 'K: and its old PANEL_CONFIG is still replaced').toBe(2);
  });

  // ---------------------------------------------------------------- AC-3

  test('AC-3 The interview gate holds again, using develop\'s own requiredInterviews', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(3 * 60_000);
    const world = mainWorld();
    const b = convert(one(P, ...BEFORE, '--apply'), { tables: world });
    expect(b.code, `before-deploy --apply for P (${said(b)})`).toBe(0);
    const a = convert(one(P, ...AFTER, '--apply'), { tables: b.tables });
    expect(a.code, `after-deploy --apply for P (${said(a)})`).toBe(0);
    const gate = (settings: unknown, level: string, done: string[]) => ({ fn: 'requiredInterviews', args: [settings, { positionLevel: level }, { $set: done }] });
    const was = activeData(world, P);
    const mid = activeData(b.tables, P);
    const end = activeData(a.tables, P);
    const res = runHelper(PROGRESS_HELPER, [
      gate(was, 'SENIOR', ['TECHNICAL']),
      gate(mid, 'SENIOR', ['TECHNICAL']),
      gate(mid, 'SENIOR', ['TECHNICAL', 'BEHAVIORAL', 'FINAL']),
      gate(mid, 'JUNIOR', []),
      gate(end, 'SENIOR', ['TECHNICAL']),
      gate(end, 'MID', ['PHONE_SCREEN', 'TECHNICAL']),
    ]).results;
    expect(res.every((x) => x.ok), `requiredInterviews ran (${JSON.stringify(res.filter((x) => !x.ok))})`).toBe(true);
    const inc = res.map((x) => x.value?.incomplete);
    expect.soft(inc[0], 'before the run (no INTERVIEW_TYPES): a SENIOR candidate with only TECHNICAL done passes the gate (the hole the card fixes)').toBe(false);
    expect.soft(inc[1], 'after before-deploy: the same SENIOR candidate is incomplete').toBe(true);
    expect.soft(inc[2], 'with TECHNICAL, BEHAVIORAL and FINAL done it is not').toBe(false);
    expect.soft(inc[3], 'a JUNIOR candidate with nothing done is incomplete').toBe(true);
    expect.soft(inc[4], 'after after-deploy too: SENIOR with only TECHNICAL is incomplete').toBe(true);
    expect.soft(inc[5], 'MID with PHONE_SCREEN and TECHNICAL done is complete').toBe(false);
  });

  // ---------------------------------------------------------------- AC-4

  test('AC-4 Before-deploy changes nothing prod\'s old code reads', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(3 * 60_000);
    const world = mainWorld();
    const defaults = packDefaults();
    const r = convert(one(P, ...BEFORE, '--apply'), { tables: world });
    expect(r.code, `before-deploy --apply for P (${said(r)})`).toBe(0);
    for (const type of ['PANEL_CONFIG', 'STAGE_CONFIG', 'SCORING_WEIGHTS', 'APPROVAL_RULES', 'SLA_THRESHOLDS', 'EMAIL_TEMPLATES']) {
      const rows = (t: Tables) => (t[CONFIG] ?? []).filter((x) => (x['PK'] as any)?.S === `TENANT#${P}` && String((x['SK'] as any)?.S).startsWith(`CONFIG#${type}#`)).map((x) => JSON.stringify(x));
      expect.soft(rows(r.tables), `P: ${type} byte for byte as seeded, same active version`).toEqual(rows(world));
    }
    const added = configOf(r.tables, P).filter((x) => !configOf(world, P).includes(x)).map((x) => JSON.parse(x) as Row).map((x) => plain(x)!);
    expect.soft(added.map((x) => x['SK']).sort(), 'P: only the five new types are written, each at version 1 (no INTELLIGENCE_RULES, no marker, nothing else)').toEqual(NEW_FIVE.map((t) => `CONFIG#${t}#v1`).sort());
    for (const x of added) {
      expect.soft([x['isActive'], x['GSI1PK'], x['GSI1SK'], x['tenant_id'], x['configType'], x['version']], `${x['SK']}: active, in the active index, stamped with P`).toEqual([true, `TENANT#${P}#ACTIVE`, `CONFIG#${x['configType']}`, P, String(x['SK']).split('#')[1], 1]);
      if (x['configType'] !== 'INTERVIEW_TYPES') expect.soft(x['data'], `${x['configType']}: the pack's value`).toEqual(defaults[x['configType']]);
    }
    expect.soft(markerOf(r.tables, P), 'P: no PACK#RECRUITMENT marker yet').toBeUndefined();
    expect.soft(r.writes.map((w) => w.op), 'P: one write, a TransactWriteItems').toEqual(['TransactWriteItems']);
    expect.soft(transactions(r).every((t) => t.items.length <= 5), 'at most 5 items before-deploy').toBe(true);

    const n = convert(one(N, ...BEFORE, '--apply'), { tables: world });
    expect.soft(n.code, `before-deploy --apply for N (${said(n)})`).toBe(0);
    const nTypes = rowsOf(n.tables, CONFIG).filter((x) => x['PK'] === `TENANT#${N}`).map((x) => String(x['SK']));
    expect.soft(nTypes.sort(), 'N: the same five types at version 1, none of the seven the old code reads, no marker').toEqual(NEW_FIVE.map((t) => `CONFIG#${t}#v1`).sort());
    for (const t of MAIN_SEVEN) expect.soft(versionsOf(n.tables, N, t).length, `N: no ${t}`).toBe(0);

    const again = convert(one(P, ...BEFORE, '--apply'), { tables: r.tables });
    expect.soft(again.code, `a second before-deploy --apply exits 0 (${said(again)})`).toBe(0);
    expect.soft(again.writes.length, 'and writes nothing').toBe(0);
    expect.soft(sameJson(again.tables, r.tables), 'and changes nothing').toBe(true);
  });

  // ---------------------------------------------------------------- AC-5

  test('AC-5 After-deploy replaces the old shapes, adds what is missing, and keeps every old version', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(4 * 60_000);
    const world = mainWorld();
    const defaults = packDefaults();
    const b = convert(one(P, ...BEFORE, '--apply'), { tables: world });
    expect(b.code, `before-deploy --apply for P (${said(b)})`).toBe(0);
    const a = convert(one(P, ...AFTER, '--apply'), { tables: b.tables });
    expect(a.code, `after-deploy --apply for P (${said(a)})`).toBe(0);
    const act = (type: string) => activeOf(a.tables, P, type);
    expect.soft([act('PANEL_CONFIG')?.['version'], act('PANEL_CONFIG')?.['data']], 'P: PANEL_CONFIG v3, panel size from the old votesRequired, no rules, no interviewRequirements, no DIRECTOR').toEqual([3, { panelSize: { JUNIOR: 1, MID: 2, SENIOR: 3 }, guestAllowed: true, hrMayEnterForMember: true }]);
    expect.soft([act('STAGE_CONFIG')?.['version'], act('STAGE_CONFIG')?.['data']], 'P: STAGE_CONFIG v2, Screening on').toEqual([2, { screening: true }]);
    expect.soft([act('SCORING_WEIGHTS')?.['version'], act('SCORING_WEIGHTS')?.['data']], 'P: SCORING_WEIGHTS v2, the pack\'s value').toEqual([2, defaults['SCORING_WEIGHTS']]);
    expect.soft([act('APPROVAL_RULES')?.['version'], act('APPROVAL_RULES')?.['data']], 'P: APPROVAL_RULES v2, one approver').toEqual([2, { mode: 'ONE_APPROVER' }]);
    expect.soft(TYPES.map((t) => versionsOf(a.tables, P, t).filter((x) => x['isActive'] === true).length), 'P: every one of the twelve types has exactly one active version').toEqual(TYPES.map(() => 1));
    const levels = (act('SENIORITY_PROFILES')?.['data']?.levels ?? []).map((l: any) => l.key);
    const typeKeys = (act('INTERVIEW_TYPES')?.['data']?.types ?? []).map((t: any) => t.key);
    expect.soft(validates(TYPES.map((t) => ({ type: t, data: act(t)?.['data'], ctx: { levels, typeKeys } }))), 'P: every active version passes validate').toEqual(TYPES.map(() => true));
    expect.soft(TYPES.map((t) => [act(t)?.['GSI1PK'], act(t)?.['GSI1SK']]), 'P: every active version is in the active index the new code reads').toEqual(TYPES.map((t) => [`TENANT#${P}#ACTIVE`, `CONFIG#${t}`]));
    // Old versions are kept, only switched off.
    for (const [type, v] of [['PANEL_CONFIG', 2], ['STAGE_CONFIG', 1], ['SCORING_WEIGHTS', 1], ['APPROVAL_RULES', 1]] as const) {
      expect.soft(plain(rawVersion(a.tables, P, type, v)), `P: ${type} v${v} kept, unchanged except isActive false and no active-index keys`).toEqual(switchedOff(rawVersion(world, P, type, v)!));
    }
    expect.soft(rawVersion(a.tables, P, 'PANEL_CONFIG', 1), 'P: PANEL_CONFIG v1 untouched').toEqual(rawVersion(world, P, 'PANEL_CONFIG', 1));
    for (const type of ['SLA_THRESHOLDS', 'EMAIL_TEMPLATES']) expect.soft(versionsOf(a.tables, P, type), `P: ${type} left alone`).toEqual(versionsOf(world, P, type));
    for (const type of NEW_FIVE) expect.soft(rawVersion(a.tables, P, type, 1), `P: ${type} v1 from before-deploy unchanged`).toEqual(rawVersion(b.tables, P, type, 1));
    expect.soft([act('INTELLIGENCE_RULES')?.['version'], act('INTELLIGENCE_RULES')?.['data']], 'P: INTELLIGENCE_RULES v1, the pack\'s rules').toEqual([1, defaults['INTELLIGENCE_RULES']]);
    expect.soft(markerOf(a.tables, P)?.['tenant_id'], 'P: the PACK#RECRUITMENT marker, stamped with P').toBe(P);
    // One audit row per replaced type.
    const audits = auditRows(a.tables, P);
    expect.soft(audits.map((x) => [x['type'], x['from_version'], x['to_version']]).sort(), 'P: one audit row per replaced type, right from and to versions').toEqual([['APPROVAL_RULES', 1, 2], ['PANEL_CONFIG', 2, 3], ['SCORING_WEIGHTS', 1, 2], ['STAGE_CONFIG', 1, 2]]);
    for (const x of audits) {
      expect.soft([x['by'], x['tenant_id'], x['SK']], `audit row of ${x['type']}: by the script, stamped with P, keyed AUDIT#<type>#<at>#v<N+1>`).toEqual(['script:convert-recruitment-settings', P, `AUDIT#${x['type']}#${x['at']}#v${x['to_version']}`]);
      expect.soft(Number.isFinite(Date.parse(String(x['at']))), `audit row of ${x['type']}: at is a time`).toBe(true);
    }
    expect.soft(a.writes.map((w) => w.op), 'P: one write, a TransactWriteItems').toEqual(['TransactWriteItems']);
    expect.soft(transactions(a).every((t) => t.items.length <= 25), 'at most 25 items').toBe(true);
    const line = linesOf(a.out, P);
    expect.soft(/replaced/i.test(line) && replacesIn(line).length === 4, `P's apply line says what was replaced (${line})`).toBe(true);
    const again = convert(one(P, ...AFTER, '--apply'), { tables: a.tables });
    expect.soft([again.code, again.writes.length, sameJson(again.tables, a.tables)], `a second after-deploy --apply exits 0, writes nothing, changes nothing (${said(again)})`).toEqual([0, 0, true]);

    // N, in the prod order and with after-deploy alone: all twelve types, its interview lists all [], the marker.
    for (const [how, start] of [['after before-deploy', convert(one(N, ...BEFORE, '--apply'), { tables: world }).tables], ['after-deploy alone', world]] as const) {
      const n = convert(one(N, ...AFTER, '--apply'), { tables: start });
      expect.soft(n.code, `N ${how} (${said(n)})`).toBe(0);
      expect.soft(TYPES.map((t) => versionsOf(n.tables, N, t).map((x) => [x['version'], x['isActive']])), `N ${how}: every type at version 1, active`).toEqual(TYPES.map(() => [[1, true]]));
      expect.soft(activeOf(n.tables, N, 'INTERVIEW_TYPES')?.['data'], `N ${how}: INTERVIEW_TYPES with the five types and no gate`).toEqual({ types: PACK_IV_TYPES, requiredByLevel: { JUNIOR: [], MID: [], SENIOR: [] } });
      for (const t of TYPES.filter((x) => x !== 'INTERVIEW_TYPES')) expect.soft(activeOf(n.tables, N, t)?.['data'], `N ${how}: ${t} is the pack's`).toEqual(defaults[t]);
      expect.soft(markerOf(n.tables, N)?.['tenant_id'], `N ${how}: the marker`).toBe(N);
      expect.soft(TYPES.map((t) => [activeOf(n.tables, N, t)?.['GSI1PK'], activeOf(n.tables, N, t)?.['GSI1SK']]), `N ${how}: every type is in the active index the new code reads`).toEqual(TYPES.map((t) => [`TENANT#${N}#ACTIVE`, `CONFIG#${t}`]));
    }

    // Panel size: a 0 or a missing votesRequired gives the pack's { 2, 3, 4 }; the interview email switches are kept.
    const PACK_PANEL = { panelSize: { JUNIOR: 2, MID: 3, SENIOR: 4 }, guestAllowed: true, hrMayEnterForMember: true };
    const cases: [string, Record<string, any>, Record<string, any>][] = [
      [V0, { rules: { votesRequired: { JUNIOR: 0, MID: 2, SENIOR: 3 } }, interviewRequirements: {} }, PACK_PANEL],
      [VM, { rules: { strongNoVeto: false } }, PACK_PANEL],
      [W, { rules: { votesRequired: { JUNIOR: 2, MID: 2, SENIOR: 5 } }, interview_emails: 'ON', candidate_interview_emails: 'OFF' }, { panelSize: { JUNIOR: 2, MID: 2, SENIOR: 5 }, guestAllowed: true, hrMayEnterForMember: true, interview_emails: 'ON', candidate_interview_emails: 'OFF' }],
    ];
    for (const [c, old, want] of cases) {
      const r = convert(one(c, ...AFTER, '--apply'), { tables: oneWorld(c, [configRow(c, 'PANEL_CONFIG', 1, true, old)]) });
      expect.soft(r.code, `${c} (${said(r)})`).toBe(0);
      expect.soft(activeOf(r.tables, c, 'PANEL_CONFIG')?.['data'], `${c}: PANEL_CONFIG v2`).toEqual(want);
    }
  });

  // ---------------------------------------------------------------- AC-6

  test('AC-6 The candidate keeps the old version it is locked to', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(3 * 60_000);
    const b = convert(one(P, ...BEFORE, '--apply'), { tables: mainWorld() });
    expect(b.code, `before-deploy --apply for P (${said(b)})`).toBe(0);
    const a = convert(one(P, ...AFTER, '--apply'), { tables: b.tables });
    expect(a.code, `after-deploy --apply for P (${said(a)})`).toBe(0);
    expect.soft(a.tables[STATE], 'the candidate\'s row is unchanged by the run').toEqual([candidateRow()]);
    expect.soft(a.calls.filter((c) => c.service === 'dynamodb' && c.table === STATE).length + b.calls.filter((c) => c.service === 'dynamodb' && c.table === STATE).length, 'the script never touches the candidates\' table').toBe(0);
    const got = runHelper(SETTINGS_HELPER, [{ fn: 'getRecruitmentSettings', args: [P, plain(candidateRow())] }], a.tables).results[0];
    expect(got?.ok, `getRecruitmentSettings ran (${JSON.stringify(got?.error)})`).toBe(true);
    expect.soft(got?.value?.PANEL_CONFIG, 'the candidate still reads PANEL_CONFIG v2\'s data').toEqual(P_PANEL_V2);
    expect.soft(got?.value?.STAGE_CONFIG, 'and STAGE_CONFIG v1\'s').toEqual(plain(rawVersion(mainWorld(), P, 'STAGE_CONFIG', 1))?.['data']);
    expect.soft(got?.value?.APPROVAL_RULES, 'and APPROVAL_RULES v1\'s').toEqual(plain(rawVersion(mainWorld(), P, 'APPROVAL_RULES', 1))?.['data']);
  });

  // ---------------------------------------------------------------- AC-7

  test('AC-7 All or nothing for each company', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(5 * 60_000);
    const b = convert(all(...BEFORE, '--apply'), { tables: mainWorld() });
    expect(b.code, `before-deploy --all --apply (exit 1: X stops) (${said(b)})`).toBe(1);
    const outage = { service: 'dynamodb' as const, ops: ['TransactWriteItems'], match: `TENANT#${P}`, nth: 1, name: 'InternalServerError', message: 'NH248 fake outage: the table is unavailable' };
    const failed = convert(all(...AFTER, '--apply'), { tables: b.tables, fail: outage });
    expect.soft(failed.code, `a company that failed makes the run exit 1 (${said(failed)})`).toBe(1);
    expect.soft(configOf(failed.tables, P), 'P: nothing changed').toEqual(configOf(b.tables, P));
    const pl = linesOf(failed.out, P);
    expect.soft(/Failed/.test(pl) && pl.includes('InternalServerError'), `P's line says Failed with the error name (${pl})`).toBe(true);
    expect.soft(failed.out.includes('NH248 fake outage'), 'the error message itself is not printed').toBe(false);
    expect.soft(TYPES.every((t) => activeOf(failed.tables, N, t)) && !!markerOf(failed.tables, N), 'N is converted in the same run').toBe(true);
    expect.soft(configOf(failed.tables, A), 'A is left alone').toEqual(configOf(b.tables, A));
    const rerun = convert(all(...AFTER, '--apply'), { tables: failed.tables });
    expect.soft(rerun.code, `the re-run: exit 1 (X still stops) (${said(rerun)})`).toBe(1);
    expect.soft(activeOf(rerun.tables, P, 'PANEL_CONFIG')?.['data'], 'the re-run converts P fully: PANEL_CONFIG v3').toEqual({ panelSize: { JUNIOR: 1, MID: 2, SENIOR: 3 }, guestAllowed: true, hrMayEnterForMember: true });
    expect.soft([TYPES.every((t) => activeOf(rerun.tables, P, t)), !!markerOf(rerun.tables, P), auditRows(rerun.tables, P).length], 'all twelve types, the marker, four audit rows').toEqual([true, true, 4]);
    const txs = transactions(rerun);
    expect.soft(txs.map((t) => t.companies), 'each transaction holds one company\'s rows; P is written in exactly one').toEqual([[P]]);
    const first = transactions(failed);
    expect.soft(first.every((t) => t.companies.length === 1), 'no transaction mixes companies').toBe(true);
    expect.soft(first.filter((t) => t.companies[0] === N).length, 'N is written in exactly one transaction').toBe(1);

    // Someone writes version N+1 between the script's read and its write: the whole company's transaction is cancelled.
    const raced = configRow(P, 'PANEL_CONFIG', 3, false, { raced: true });
    const race = convert(one(P, ...AFTER, '--apply'), { tables: b.tables, beforeTransact: { match: `TENANT#${P}`, rows: { [CONFIG]: [raced] } } });
    expect.soft(race.code, `a lost condition: exit 1 (${said(race)})`).toBe(1);
    expect.soft(configOf(race.tables, P), 'nothing of P changed (only the other writer\'s row is new)').toEqual([...configOf(b.tables, P), JSON.stringify(raced)].sort());
    expect.soft(/Failed/.test(linesOf(race.out, P)), `P's line says Failed (${linesOf(race.out, P)})`).toBe(true);
  });

  // ---------------------------------------------------------------- AC-8

  test('AC-8 Stop, don\'t guess: nothing written, field names only', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(5 * 60_000);
    const stops = (label: string, c: string, r: ScriptRun, names: string[]) => {
      const line = linesOf(r.out, c);
      expect.soft([r.code, r.writes.length], `${label}: exit 1, nothing written (${said(r)})`).toEqual([1, 0]);
      expect.soft(/stopped/i.test(line), `${label}: the line says stopped (${line})`).toBe(true);
      for (const n of names) expect.soft(line.includes(n), `${label}: the line names ${n} (${line})`).toBe(true);
      expect.soft(noValues(r.out), `${label}: no stored value is printed`).toEqual([]);
    };
    for (const phase of [BEFORE, AFTER]) {
      stops(`X ${phase[1]}`, X, convert(one(X, ...phase, '--apply'), { tables: mainWorld() }), ['PANEL_CONFIG', 'interviewRequirements.SENIOR']);
      const dl = { rules: { votesRequired: { JUNIOR: 2, MID: 3, SENIOR: 4 } }, interviewRequirements: { JUNIOR: req(ALL_IV, ['PHONE_SCREEN']), DIRECTOR: [{ type: 'FINAL', required: true }] } };
      stops(`DIRECTOR level ${phase[1]}`, DL, convert(one(DL, ...phase, '--apply'), { tables: oneWorld(DL, [configRow(DL, 'PANEL_CONFIG', 1, true, dl)]) }), ['PANEL_CONFIG', 'DIRECTOR']);
      const be = { rules: { votesRequired: { JUNIOR: 2, MID: 3, SENIOR: 4 } }, interviewRequirements: { MID: [{ type: 'TECHNICAL', required: true, weight: 3 }] } };
      stops(`odd entry ${phase[1]}`, BE, convert(one(BE, ...phase, '--apply'), { tables: oneWorld(BE, [configRow(BE, 'PANEL_CONFIG', 1, true, be)]) }), ['PANEL_CONFIG']);
    }
    const top = { rules: { votesRequired: { JUNIOR: 2, MID: 3, SENIOR: 4 } }, interviewRequirements: { JUNIOR: req(ALL_IV, ['PHONE_SCREEN']) }, panelNotes: 'NH248-PANEL-NOTE' };
    stops('unknown top-level PANEL_CONFIG key, after-deploy', T, convert(one(T, ...AFTER, '--apply'), { tables: oneWorld(T, [configRow(T, 'PANEL_CONFIG', 1, true, top)]) }), ['PANEL_CONFIG', 'panelNotes']);
    const mail = { candidate_notice: { subject: 'Your application', body: 'Dear {nme}, NH248-TEMPLATE-TEXT. Write to nh248-recruiter@pityana.example' } };
    const e = convert(one(E, ...AFTER, '--apply'), { tables: oneWorld(E, [configRow(E, 'PANEL_CONFIG', 1, true, P_PANEL_V2), configRow(E, 'EMAIL_TEMPLATES', 1, true, mail)]) });
    stops('EMAIL_TEMPLATES that fails the check, after-deploy', E, e, ['EMAIL_TEMPLATES']);
    expect.soft(e.out.includes('@'), 'no address is printed').toBe(false);

    // Between the phases someone changed the interview requirements on the old page (P's PANEL_CONFIG v3, old shape).
    const b = convert(one(P, ...BEFORE, '--apply'), { tables: mainWorld() });
    expect(b.code, `before-deploy --apply for P (${said(b)})`).toBe(0);
    const resaved = (panel: unknown): Tables => {
      const t = structuredClone(b.tables);
      t[CONFIG] = t[CONFIG]!.map((r) => ((r['SK'] as any)?.S === 'CONFIG#PANEL_CONFIG#v2' && (r['PK'] as any)?.S === `TENANT#${P}` ? (av({ ...plain(r), isActive: false, GSI1PK: undefined, GSI1SK: undefined } as any)) : r));
      t[CONFIG]!.push(configRow(P, 'PANEL_CONFIG', 3, true, panel as any));
      return t;
    };
    const changed = { ...P_PANEL_V2, interviewRequirements: { ...P_PANEL_V2.interviewRequirements, SENIOR: req(ALL_IV, ['TECHNICAL']) } };
    stops('interview requirements changed between the phases', P, convert(one(P, ...AFTER, '--apply'), { tables: resaved(changed) }), []);
    const dry = convert(one(P, ...AFTER), { tables: resaved(changed) });
    const moved = linesOf(dry.out, P);
    expect.soft([dry.code, dry.writes.length, /stopped/i.test(moved), /INTERVIEW_TYPES|PANEL_CONFIG/.test(moved), addsIn(moved), replacesIn(moved)], `the dry run stops too: exit 1, says stopped, names the setting that no longer matches, nothing it would add or replace (${moved})`).toEqual([1, 0, true, true, [], []]);
    // A change that leaves the interview requirements as they were (only the votes) is not a reason to stop.
    const votes = { ...P_PANEL_V2, rules: { ...P_PANEL_V2.rules, votesRequired: { JUNIOR: 2, MID: 2, SENIOR: 4 } } };
    const ok = convert(one(P, ...AFTER, '--apply'), { tables: resaved(votes) });
    expect.soft(ok.code, `only the votes changed: P is converted (${said(ok)})`).toBe(0);
    expect.soft(activeOf(ok.tables, P, 'PANEL_CONFIG')?.['data']?.panelSize, 'from the votes saved last').toEqual({ JUNIOR: 2, MID: 2, SENIOR: 4 });
  });

  // ---------------------------------------------------------------- AC-9

  test('AC-9 One company at a time, from the argument only', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(5 * 60_000);
    const world = mainWorld();
    const others = [A, N, X, OFF, SUS];
    const b = convert(one(P, ...BEFORE, '--apply'), { tables: world });
    const a = convert(one(P, ...AFTER, '--apply'), { tables: b.tables });
    expect([b.code, a.code], `--tenant P, both phases (${said(b)} | ${said(a)})`).toEqual([0, 0]);
    for (const r of [b, a]) {
      for (const t of transactions(r)) {
        for (const i of t.items) {
          const body = i.Put ?? i.Update ?? i.Delete ?? i.ConditionCheck;
          const key = body?.Item ?? body?.Key ?? {};
          expect.soft(key.PK?.S, 'every row written is P\'s').toBe(`TENANT#${P}`);
          if (i.Put) expect.soft(i.Put.Item?.tenant_id?.S, 'every row put carries tenant_id P').toBe(P);
        }
      }
      expect.soft(r.calls.some((c) => c.service === 'dynamodb' && c.op === 'Scan' && c.table === CONFIG), 'no Scan of the settings table').toBe(false);
    }
    for (const c of others) expect.soft(rowsOfCompany(a.tables, c), `no row of ${c} changes when only P is converted`).toEqual(rowsOfCompany(world, c));
    expect.soft([a.tables[TENANTS], a.tables[STATE]], 'the company table and the candidates\' table are unchanged').toEqual([world[TENANTS], world[STATE]]);

    // --all never converts a company with Recruitment off, or one that is not ACTIVE.
    const ab = convert(all(...BEFORE, '--apply'), { tables: world });
    const aa = convert(all(...AFTER, '--apply'), { tables: ab.tables });
    for (const c of [OFF, SUS]) {
      expect.soft(rowsOfCompany(aa.tables, c), `--all, both phases: ${c} unchanged`).toEqual(rowsOfCompany(world, c));
      expect.soft(linesOf(ab.out + aa.out, c), `--all: ${c} not listed`).toBe('');
    }
    expect.soft(ab.calls.concat(aa.calls).some((c) => c.service === 'dynamodb' && c.op === 'Scan' && c.table === CONFIG), '--all: no Scan of the settings table').toBe(false);

    // --tenant for a company with Recruitment off, not ACTIVE, or with no Company row: refused, nothing written, exit 1.
    for (const c of [OFF, SUS, GONE]) {
      for (const phase of [BEFORE, AFTER]) {
        const r = convert(one(c, ...phase, '--apply'), { tables: world });
        expect.soft([r.code, r.writes.length], `--tenant ${c} ${phase[1]}: exit 1, nothing written (${said(r)})`).toEqual([1, 0]);
      }
    }
    // Refused before anything is read (T-3).
    const refused: [string, string[], number | null][] = [
      ['an id that fails the pattern', ['--tenant', 'ten_P', ...AFTER, '--apply'], 2],
      ['an id with a capital letter', ['--tenant', P.replace('ten_p', 'ten_P'), ...AFTER, '--apply'], 2],
      ['--tenant with no id', ['--tenant', ...AFTER, '--apply'], 2],
      ['neither --tenant nor --all', [...AFTER, '--apply'], 2],
      ['both --tenant and --all', ['--tenant', P, '--all', '--env', 'dev', ...AFTER, '--apply'], 2],
      ['no --phase', ['--tenant', P, '--apply'], null],
      ['an unknown --phase', ['--tenant', P, '--phase', 'during-deploy', '--apply'], null],
      ['--all with no --env', ['--all', ...AFTER, '--apply'], null],
      ['--all with an unknown --env', ['--all', '--env', 'staging', ...AFTER, '--apply'], null],
    ];
    for (const [label, args, code] of refused) {
      const r = convert(args, { tables: world });
      if (code === null) expect.soft(r.code, `${label}: refused (${said(r)})`).not.toBe(0);
      else expect.soft(r.code, `${label}: exit ${code} (${said(r)})`).toBe(code);
      expect.soft(r.calls.filter((c) => c.service === 'dynamodb').map((c) => c.op), `${label}: nothing read, nothing written`).toEqual([]);
    }

    // --env prod reads the prod company table, and only it.
    const split: Tables = { ...world, [TENANTS]: [companyRow(N, { founding: true })], [TENANTS_PROD]: [companyRow(P, { modules: ['onboarding', 'recruitment'] })] };
    const prod = convert(['--all', '--env', 'prod', ...BEFORE], { tables: split });
    expect.soft([linesOf(prod.out, P) !== '', linesOf(prod.out, N)], `--env prod lists the prod companies only (${said(prod)})`).toEqual([true, '']);
    expect.soft([...new Set(prod.calls.filter((c) => c.service === 'dynamodb' && /tenants$/.test(String(c.table))).map((c) => c.table))], 'and reads only the prod company table').toEqual([TENANTS_PROD]);
  });

  // ---------------------------------------------------------------- AC-10

  test('AC-10 Output holds no values, and the script uses the one copy of the defaults', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(4 * 60_000);
    // Runs of its own, so this test stands alone; the outputs of the tests above (same worker) are read too.
    const world = mainWorld();
    const ab = convert(all(...BEFORE, '--apply'), { tables: world });
    convert(all(...AFTER), { tables: ab.tables });
    convert(all(...AFTER, '--apply'), { tables: ab.tables });
    for (const out of OUTPUTS) {
      expect.soft(noValues(out), `no seeded value is printed (${out.slice(0, 300)})`).toEqual([]);
      expect.soft(/@/.test(out), 'no email address is printed').toBe(false);
      expect.soft(/Phone Screen|Very interested|Culture Fit|Problem solving|Cultural fit/.test(out), 'no setting label or other setting value is printed').toBe(false);
    }
    expect(existsSync(SCRIPT), 'scripts/tenancy/convert-recruitment-settings.mjs exists').toBe(true);
    const tenancy = join(REPO, 'scripts', 'tenancy');
    const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? files(p) : /\.(mjs|js|cjs|ts)$/.test(f) ? [p] : []; });
    const code = (f: string) => readFileSync(f, 'utf8');
    const own = [SCRIPT, ...files(join(tenancy, 'lib'))];
    const imported = new Set(own.flatMap((f) => [...code(f).matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g)].filter((m) => /lambda\/shared\/recruitment-settings\.mjs$/.test(m[2]!)).flatMap((m) => m[1]!.split(',').map((s) => s.trim().split(/\s+as\s+/)[0]))));
    expect.soft(['DEFAULTS', 'TYPES', 'validate'].filter((n) => !imported.has(n)), 'the script (or its lib helper) imports DEFAULTS, TYPES and validate from lambda/shared/recruitment-settings.mjs').toEqual([]);
    for (const f of files(tenancy)) {
      expect.soft(/Phone Screen|Very interested|Problem solving|notHiredMonths:\s*6/.test(code(f)), `${f.slice(REPO.length + 1)}: no second copy of the pack's values`).toBe(false);
      expect.soft(/bedrock|anthropic|openai|comprehend|sagemaker/i.test(code(f)), `${f.slice(REPO.length + 1)}: no model client`).toBe(false);
    }
    const seed = code(PACK_SEED);
    expect.soft(/export default async function seed\(\{ ddb, tenantId, log \}\)/.test(seed), 'module-seeds/recruitment.mjs: seed({ ddb, tenantId, log }) as before').toBe(true);
    expect.soft(seed.includes('INTERVIEW_TYPES'), 'module-seeds/recruitment.mjs takes no INTERVIEW_TYPES input').toBe(false);
  });

  // ---------------------------------------------------------------- AC-11

  test('AC-11 @pepla-dev Dry run on dev company A: exit 0, left alone, nothing written', async ({}, testInfo) => {
    test.skip(!ON_DEV, 'pepla-dev only: the no-backend run covers the script in AC-1 to AC-10.');
    test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
    test.setTimeout(4 * 60_000);
    const tfvars = readFileSync(join(REPO, 'infra', 'env', 'dev.tfvars'), 'utf8');
    const tenant = /^\s*founding_tenant_id\s*=\s*"(ten_[0-9a-z]{26})"/m.exec(tfvars)?.[1] ?? '';
    expect(tenant, 'infra/env/dev.tfvars names dev company A').toMatch(/^ten_[0-9a-z]{26}$/);
    // Another worker's settings save on company A may write audit rows while this test runs. A row stamped (`at`) at or after
    // the start by anyone but a script is left out of both reads; a row from a script (`by` starting "script:", as this
    // script's own rows) or without an `at` is always kept, so a write by the run itself still shows.
    // Company A's audit rows grow with every settings save, so the read is let past Node's 1 MB output limit (nh-248.3).
    const startedAt = new Date().toISOString();
    const audits = () => {
      const r = spawnSync('aws', ['dynamodb', 'query', '--table-name', 'talent-flow-config', '--consistent-read', '--key-condition-expression', 'PK = :pk AND begins_with(SK, :a)', '--expression-attribute-values', JSON.stringify({ ':pk': { S: `TENANT#${tenant}` }, ':a': { S: 'AUDIT#' } }), '--output', 'json'], { encoding: 'utf8', timeout: 120_000, maxBuffer: 256 * 1024 * 1024, env: process.env });
      expect(r.status, `reads company A's audit rows on dev (${String(r.stderr).slice(-300)}${r.error ? ` ${r.error.message}` : ''})`).toBe(0);
      const later = (x: { at?: { S?: string }; by?: { S?: string } }) => typeof x.at?.S === 'string' && x.at.S >= startedAt && !String(x.by?.S ?? '').startsWith('script:');
      return ((JSON.parse(r.stdout).Items ?? []) as { at?: { S?: string }; by?: { S?: string } }[]).filter((x) => !later(x)).map((x) => JSON.stringify(x)).sort();
    };
    const before = audits();
    const run = spawnSync(process.execPath, [SCRIPT, '--tenant', tenant, ...AFTER], { cwd: REPO, encoding: 'utf8', timeout: 180_000, env: process.env });
    const out = `${run.stdout}${run.stderr}`;
    expect.soft(run.status, `after-deploy dry run exits 0 (${out.slice(-500)})`).toBe(0);
    const line = linesOf(out, tenant);
    expect.soft(/left alone/i.test(line), `company A is left alone (${line})`).toBe(true);
    expect.soft([addsIn(line), replacesIn(line), /stopped|Failed/i.test(line)], 'nothing to add, nothing to replace, not stopped').toEqual([[], [], false]);
    expect.soft(audits(), 'company A\'s audit rows are the same before and after').toEqual(before);
    expect.soft(out.includes(CANDIDATE) || /@/.test(out), 'no address in the output').toBe(false);
  });
});
