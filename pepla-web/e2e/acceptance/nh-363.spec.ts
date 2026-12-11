import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { WHO, chatRows, auditRows, resultOf, type ModelScript } from './support/ask-rec-02/harness';
import { flagsFor } from './support/rec-09/world';
import { ROOT, baseCommit } from './support/rec-06.2/terraform';
import {
  A, B, EXPECTED, M, MARK, N, NAME, OWER_NAME, SCORE, SCORE_PILL, SCORE_RULE_IDS, SCORE_SIGNALS, SUB, VOTER_NAME, VOTE_IDS, VOTE_RULE_IDS, VOTE_RULES,
  MIXED_RULE, VOTE_SIGNALS, activeVersion, askAs, awsCallList, bodyOf, claimsOf, customWorld, evaluated, mainWorld, of, plainWorld, recordAs, rulesOf,
  say, statusOf, tilesAs, tilesIn, withCompanyRules, withDeciders, withNewDeciderVersion, withSaga, type Run, type Tables,
} from './support/nh-363/world';

/**
 * NH-363 · Flags: a hiring manager who may not decide gets no "Strong no" or "Panel split" flag, and no score number (tiles route; red).
 * Lock acceptance-lock/nh-363: AC-1 to AC-12 and AC-4a of /mnt/project-files/onboarding-cards/specs/NH-363.md (spec check passed in two rounds,
 * 11 Dec 2026). Where the spec is silent, cards/nh-363.md says what these tests take (T-363.1 up).
 *
 * Every test runs the real getIntelligenceTiles handler (and, where named, evaluateIntelligenceRules, getCandidate and talentFlowAiChat), each call
 * in a fresh Node process, against ASK-REC-02's fake AWS over NH-305's world with this card's candidates (support/nh-363/world.ts), at REC-15's
 * fixed clock. The model is a script the test wrote: nothing here calls AWS, Bedrock or any AI service. Nothing here has a screen width, so every
 * test runs once (desktop-1280, no-backend run). No pepla-dev test (D-363.8).
 *
 * Callers: Rc = a Recruiter of A (ASK-REC-02's WHO.r1); M = hmA, a hiring manager only (NH-305's M.hm); MB = company B's hiring manager.
 * Candidates (all M's): K1 JUNIOR, K2 SENIOR, K3 to K5 JUNIOR, KH MID and Hired; KB company B's, JUNIOR. Main deciders: JUNIOR HR_ONLY,
 * SENIOR and MID HR_OR_HM, B's JUNIOR HR_ONLY. So M may decide K2 and KH, and may not decide K1, K3, K4, K5.
 *
 * Planned green before the build (guards against cutting too much): AC-2, AC-3, AC-7, AC-10's B-decides half, AC-11. Every other test fails on
 * develop, where M gets every flag of every candidate.
 */

const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS or reads files.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};
const Rc = WHO.r1;

function ok(r: Run, how: string): void {
  expect(r.error, `${how}: the handler does not throw (${r.error?.name}: ${r.error?.message})`).toBeUndefined();
  expect(statusOf(r), `${how}: 200 (${say(r)})`).toBe(200);
}
/** A soft check that `needle` is not in a long text; on failure it prints only the text around the hit. */
function notIn(hay: string, needle: string, msg: string): void {
  const at = hay.indexOf(needle);
  expect.soft(at, `${msg}${at >= 0 ? ` (found "${needle}" at: …${hay.slice(Math.max(0, at - 150), at + 150)}…)` : ''}`).toBe(-1);
}
/** Tiles sorted by id (a set: the order of a candidate's tiles in the whole answer moves when other candidates' tiles are cut). */
const byId = (xs: any[]) => [...xs].sort((a, b) => String(a.id).localeCompare(String(b.id)));
/** The tiles of `cand` that are vote flags by id (the two default ids). */
const voteTiles = (r: Run, cand: string) => of(r, cand).filter((x) => VOTE_IDS.includes(x.ruleId));
/** Every tile whose ruleId is one of `ids`, per-candidate or summary. */
const withRule = (r: Run, ids: string[]) => tilesIn(r).filter((x) => ids.includes(x.ruleId));
/** A tile as a non-decider must get it (rule 3): the Score pill and the score-number signals taken out, every other field the same. */
const stripped = (x: any) => ({
  ...x,
  signals: (x.signals ?? []).filter((s: any) => s.label !== 'Score'),
  ...(x.why ? { why: { ...x.why, signals_seen: (x.why.signals_seen ?? []).filter((s: any) => !SCORE_SIGNALS.includes(s.signal)) } } : {}),
});
/** The tiles answer as M and as Rc, both 200. */
function both(t: Tables, how: string): { m: Run; r: Run } {
  const m = tilesAs(M.hm, t);
  ok(m, `${how}: M`);
  const r = tilesAs(Rc, t);
  ok(r, `${how}: the Recruiter`);
  return { m, r };
}

test.describe('NH-363 · the tiles route hides vote flags and score numbers from a hiring manager who may not decide', () => {
  // ---------------------------------------------------------------- AC-1

  test('AC-1 Cut for a non-decider: no Strong no or Panel split tile for K1 (HR_ONLY), the voter\'s name nowhere in M\'s answer, K1\'s other flags kept with the Recruiter\'s titles', async ({}, ti) => {
    once(ti.project.name);
    const { m, r } = both(mainWorld(), 'main world');
    expect(rulesOf(r, N.k1), 'positive control: the Recruiter has both vote flags for K1').toEqual(expect.arrayContaining(VOTE_IDS));
    expect(JSON.stringify(bodyOf(r)), 'positive control: the Recruiter\'s answer names the K1 voter').toContain(VOTER_NAME);
    expect.soft(voteTiles(m, N.k1).map((x) => x.ruleId), 'M: no Strong no and no Panel split tile for K1').toEqual([]);
    const raw = String(m.response?.body ?? '');
    for (const part of [VOTER_NAME, MARK.voterFirst, MARK.voterLast]) notIn(raw, part, `M's answer never holds the K1 voter's name ("${part}")`);
    const others = of(r, N.k1).filter((x) => !VOTE_IDS.includes(x.ruleId));
    expect(others.map((x) => x.ruleId).sort(), 'positive control: K1 has a stage-time and a quiet-strong flag').toEqual(['RULE-QUIETSTRONG-001', 'RULE-SLA-001']);
    expect.soft(of(m, N.k1).map((x) => [x.ruleId, x.title]).sort(), 'M keeps K1\'s other flags, with the Recruiter\'s titles').toEqual(others.map((x) => [x.ruleId, x.title]).sort());
    // K3 to K5 (HR_ONLY too): cut the same way.
    for (const k of [N.k3, N.k4, N.k5]) expect.soft(voteTiles(m, k).map((x) => x.ruleId), `M: no vote flag for ${NAME[k]} (HR_ONLY)`).toEqual([]);
  });

  // ---------------------------------------------------------------- AC-2

  test('AC-2 Kept for a decider: M\'s Strong no and Panel split tiles for K2 (HR_OR_HM) equal the Recruiter\'s, the voter\'s name, why and signals included', async ({}, ti) => {
    once(ti.project.name);
    for (const [label, t] of [['main world', mainWorld()], ['world with company rules', customWorld()]] as const) {
      const { m, r } = both(t, label);
      const rec = voteTiles(r, N.k2);
      expect(rec.map((x) => x.ruleId).sort(), `${label}: positive control, the Recruiter has both for K2`).toEqual([...VOTE_IDS].sort());
      expect.soft(voteTiles(m, N.k2), `${label}: M's two vote tiles for K2 equal the Recruiter's (id, title, why, signals)`).toEqual(rec);
      expect.soft(voteTiles(m, N.k2).find((x) => x.ruleId === 'RULE-STRONGNO-001')?.title, `${label}: with the voter's name`).toContain(OWER_NAME);
      expect.soft(byId(of(m, N.k2)), `${label}: every one of M's K2 tiles equals the Recruiter's (T-363.5: as a set, by id)`).toEqual(byId(of(r, N.k2)));
    }
  });

  // ---------------------------------------------------------------- AC-3

  test('AC-3 Recruiter unchanged: the Recruiter\'s answer equals develop\'s (f4f629e) on the same worlds, tiles, order, total and summary tiles', async ({}, ti) => {
    once(ti.project.name);
    expect(EXPECTED.recorded_on, 'the expected answers were recorded on develop f4f629e').toBe('f4f629e');
    for (const [key, t] of [['main:R', mainWorld()], ['custom:R', customWorld()]] as const) {
      const r = tilesAs(Rc, t);
      ok(r, key);
      expect.soft(bodyOf(r), `${key}: deep equal to develop's answer`).toEqual(EXPECTED.bodies[key]);
      for (const k of [N.k1, N.k2, N.k3, N.k4, N.k5, N.kh]) expect.soft(rulesOf(r, k), `${key}: both vote flags for ${NAME[k]}`).toEqual(expect.arrayContaining(VOTE_IDS));
    }
  });

  // ---------------------------------------------------------------- AC-4

  test('AC-4 No summary or count leak: with four HR_ONLY Strong no candidates M gets no vote tile at all (no per-candidate tile, no summary, no count) and total counts only M\'s tiles', async ({}, ti) => {
    once(ti.project.name);
    const t = evaluated(plainWorld(), [N.k1, N.k3, N.k4, N.k5]);
    const { m, r } = both(t, 'K1, K3, K4, K5 (all HR_ONLY)');
    for (const id of VOTE_IDS) {
      expect(withRule(r, [id]).filter((x) => x.mode !== 'aggregate').length, `positive control: the Recruiter has four ${id} tiles`).toBe(4);
      expect(withRule(r, [id]).find((x) => x.mode === 'aggregate')?.count, `positive control: and a summary with count 4 (${id})`).toBe(4);
    }
    expect.soft(withRule(m, VOTE_IDS).map((x) => `${x.ruleId} ${x.mode} ${x.entityId}`), 'M: no tile with either rule id, per-candidate or summary').toEqual([]);
    expect.soft(tilesIn(m).filter((x) => x.mode === 'aggregate' && VOTE_IDS.includes(x.routeTarget?.filters?.ruleId)).length, 'no summary that routes to either rule').toBe(0);
    expect.soft(bodyOf(m)?.total, 'total is the number of tiles M gets').toBe(tilesIn(m).length);
    const limited = tilesAs(M.hm, t, { query: { limit: '1' } });
    ok(limited, 'M with limit=1');
    expect.soft(bodyOf(limited)?.total, 'with limit=1, total is still only what M can get').toBe(tilesIn(m).length);
    // Main world: K2 and KH (M decides) keep theirs, two per rule, so no summary; with every JUNIOR flipped to HR_OR_HM, M decides all and the summary comes back.
    const { m: mMain } = both(mainWorld(), 'main world');
    expect.soft(withRule(mMain, VOTE_IDS).map((x) => `${x.ruleId} ${x.mode} ${x.entityId}`).sort(), 'main world: M gets K2\'s and KH\'s vote tiles only, no summary')
      .toEqual([N.k2, N.kh].flatMap((k) => VOTE_IDS.map((id) => `${id} per-entity ${k}`)).sort());
    const all = tilesAs(M.hm, withDeciders(t, A, { JUNIOR: 'HR_OR_HM' }));
    ok(all, 'M, JUNIOR flipped to HR_OR_HM');
    for (const id of VOTE_IDS) expect.soft(withRule(all, [id]).find((x) => x.mode === 'aggregate')?.count, `M deciding all four: the ${id} summary counts 4, as today`).toBe(4);
  });

  // ---------------------------------------------------------------- AC-4a

  test('AC-4a Company-made vote rules: rules on STRONG_NO_COUNT, PANEL_SPLIT_FLAG, PANEL_CONSENSUS and EVALUATION_RESULT (and one mixing a vote result with the stage) are cut for K1 and kept for K2; a re-conditioned or re-addressed default id is still cut', async ({}, ti) => {
    once(ti.project.name);
    const t = customWorld();
    const { m, r } = both(t, 'world with company rules');
    for (const k of [N.k1, N.k2]) expect(rulesOf(r, k), `positive control: the Recruiter has the five company vote rules for ${NAME[k]}`).toEqual(expect.arrayContaining(VOTE_RULE_IDS));
    expect(withRule(r, ['RULE-MYVOTE-001']).find((x) => x.mode === 'aggregate'), 'positive control: the Recruiter has a summary of RULE-MYVOTE-001').toBeTruthy();
    expect.soft(of(m, N.k1).filter((x) => VOTE_RULE_IDS.includes(x.ruleId) || VOTE_IDS.includes(x.ruleId)).map((x) => x.ruleId), 'M: none of the company vote rules (nor the two default ids) for K1').toEqual([]);
    expect.soft(tilesIn(m).filter((x) => x.mode === 'aggregate' && [...VOTE_RULE_IDS, ...VOTE_IDS].includes(x.ruleId)).map((x) => `${x.ruleId} ${x.count}`), 'M: no summary of any vote rule').toEqual([]);
    const k1Text = JSON.stringify(of(m, N.k1));
    for (const s of VOTE_SIGNALS) notIn(k1Text, s, `${s} is nowhere in M's tiles for K1`);
    for (const k of [N.k3, N.k4, N.k5]) expect.soft(of(m, k).filter((x) => VOTE_RULE_IDS.includes(x.ruleId)).map((x) => x.ruleId), `M: none for ${NAME[k]} either`).toEqual([]);
    expect.soft(of(m, N.k2).filter((x) => VOTE_RULE_IDS.includes(x.ruleId)), 'M deciding K2: every company vote rule, equal to the Recruiter\'s tile').toEqual(of(r, N.k2).filter((x) => VOTE_RULE_IDS.includes(x.ruleId)));
    // The rules are valid company settings (the world builder runs the real save check on them, ruleOk); a sanity look at what was saved.
    expect(VOTE_RULES.map((x) => x.conditions[0]!.signal).sort(), 'the four vote-result signals each have a company rule').toEqual([...VOTE_SIGNALS].sort());
    expect(MIXED_RULE.conditions.map((c) => c.signal), 'the mixed rule reads the stage and a vote result').toEqual(['CANDIDATE_STAGE', 'STRONG_NO_COUNT']);

    // Rule 8 / D-363.2: the default Strong no id re-conditioned on the stage time, and re-addressed to the hiring manager: still cut for K1.
    const re = evaluated(withCompanyRules(plainWorld(), [], (rules) => rules.map((x) => (x.id === 'RULE-STRONGNO-001'
      ? { ...x, targetRoles: ['HIRING_MANAGER'], conditions: [{ signal: 'SLA_STATUS', operator: 'equals', value: 'BREACHED' }] } : x))));
    const { m: m2, r: r2 } = both(re, 'Strong no id re-conditioned on SLA_STATUS and addressed to HIRING_MANAGER');
    expect(rulesOf(r2, N.k1), 'positive control: the Recruiter has the re-conditioned Strong no tile for K1').toContain('RULE-STRONGNO-001');
    expect.soft(rulesOf(m2, N.k1), 'M: still no Strong no tile for K1').not.toContain('RULE-STRONGNO-001');
    expect.soft(rulesOf(m2, N.k2), 'M deciding K2: kept').toContain('RULE-STRONGNO-001');
  });

  // ---------------------------------------------------------------- AC-5

  test('AC-5 No score number for a non-decider: none of M\'s K1 tiles has a Score pill or a FINAL_SCORE / CANDIDATE_RISK_SCORE in why, the score is nowhere in them, the score-rule tiles stay; K2 keeps the score', async ({}, ti) => {
    once(ti.project.name);
    const t = customWorld();
    const { m, r } = both(t, 'world with company rules');
    expect(rulesOf(r, N.k1), 'positive control: the Recruiter has the quiet-strong and both score-rule tiles for K1').toEqual(expect.arrayContaining(['RULE-QUIETSTRONG-001', ...SCORE_RULE_IDS]));
    expect(of(r, N.k1).every((x) => (x.signals ?? []).some((s: any) => s.label === 'Score' && s.value === SCORE_PILL)), 'positive control: every Recruiter K1 tile has the Score pill').toBe(true);
    const mine = of(m, N.k1);
    expect.soft(mine.flatMap((x) => (x.signals ?? []).filter((s: any) => s.label === 'Score').map(() => x.ruleId)), 'no K1 tile of M has a Score pill').toEqual([]);
    expect.soft(mine.flatMap((x) => (x.why?.signals_seen ?? []).filter((s: any) => SCORE_SIGNALS.includes(s.signal)).map((s: any) => `${x.ruleId} ${s.signal}`)), 'no K1 tile of M has a score number in why.signals_seen').toEqual([]);
    const k1Text = JSON.stringify(mine);
    notIn(k1Text, SCORE_PILL, `the "${SCORE_PILL}" pill is nowhere in M's K1 tiles`);
    notIn(k1Text, String(SCORE), `the score ${SCORE} is nowhere in M's K1 tiles`);
    for (const s of SCORE_SIGNALS) notIn(k1Text, s, `${s} is nowhere in M's K1 tiles`);
    for (const id of ['RULE-QUIETSTRONG-001', ...SCORE_RULE_IDS]) {
      expect.soft(mine.find((x) => x.ruleId === id)?.title, `M keeps K1's ${id} tile, with the Recruiter's title`).toBe(of(r, N.k1).find((x) => x.ruleId === id)?.title);
    }
    // Rule 3: only the number goes; every other field of each K1 tile M gets is the Recruiter's.
    const recK1 = new Map(of(r, N.k1).map((x) => [x.ruleId, x]));
    for (const x of mine) expect.soft(x, `M's K1 ${x.ruleId} tile is the Recruiter's, less the score number`).toEqual(stripped(recK1.get(x.ruleId)));
    for (const k of [N.k3, N.k4, N.k5]) expect.soft(JSON.stringify(of(m, k)), `no Score pill for ${NAME[k]} either`).not.toContain(SCORE_PILL);
    // K2 (M decides): the score stays, exactly as the Recruiter gets it.
    expect.soft(of(m, N.k2).filter((x) => ['RULE-QUIETSTRONG-001', ...SCORE_RULE_IDS].includes(x.ruleId)), 'K2: M\'s score tiles equal the Recruiter\'s, pill and FINAL_SCORE included')
      .toEqual(of(r, N.k2).filter((x) => ['RULE-QUIETSTRONG-001', ...SCORE_RULE_IDS].includes(x.ruleId)));
    expect.soft(of(m, N.k2).every((x) => (x.signals ?? []).some((s: any) => s.label === 'Score')), 'K2: every tile keeps its Score pill').toBe(true);
  });

  // ---------------------------------------------------------------- AC-6

  test('AC-6 Decider per candidate from that candidate\'s settings: flipped levels, a locked older version, the record\'s can_decide agreeing for open candidates, and a Hired candidate', async ({}, ti) => {
    once(ti.project.name);
    const has = (r: Run, k: string) => voteTiles(r, k).length === 2;
    const none = (r: Run, k: string) => voteTiles(r, k).length === 0;
    // Flipped: K1 (JUNIOR) HR_OR_HM, K2 (SENIOR) HR_ONLY.
    const flipped = withDeciders(mainWorld(), A, { JUNIOR: 'HR_OR_HM', SENIOR: 'HR_ONLY' });
    const f = tilesAs(M.hm, flipped);
    ok(f, 'M, flipped');
    expect.soft([has(f, N.k1), none(f, N.k2)], 'flipped: M keeps K1\'s two vote flags and gets none of K2\'s').toEqual([true, true]);
    // Locked: the active REJECTION_RULES now says JUNIOR HR_OR_HM, but K1 is locked to the older version (JUNIOR HR_ONLY); K3 is not locked.
    const main = mainWorld();
    const old = activeVersion(main, A, 'REJECTION_RULES');
    const locked = withSaga(withNewDeciderVersion(main, A, { JUNIOR: 'HR_OR_HM' }), N.k1, { settingVersions: { REJECTION_RULES: old } });
    const l = tilesAs(M.hm, locked);
    ok(l, 'M, K1 locked to the HR_ONLY version');
    expect.soft([none(l, N.k1), has(l, N.k3)], 'K1 follows its locked HR_ONLY version (cut); K3 follows the active HR_OR_HM (kept)').toEqual([true, true]);
    // And the other way: K2 locked to its HR_OR_HM version while the active version says SENIOR HR_ONLY.
    const locked2 = withSaga(withNewDeciderVersion(main, A, { SENIOR: 'HR_ONLY' }), N.k2, { settingVersions: { REJECTION_RULES: old } });
    const l2 = tilesAs(M.hm, locked2);
    ok(l2, 'M, K2 locked to the HR_OR_HM version');
    expect.soft(has(l2, N.k2), 'K2 follows its locked HR_OR_HM version (kept) while the active one says HR_ONLY').toBe(true);
    // The record agrees, for every open candidate, in each of these worlds (one getCandidate call as M per candidate).
    for (const [label, t, r] of [['main', main, tilesAs(M.hm, main)], ['flipped', flipped, f], ['K1 locked', locked, l], ['K2 locked', locked2, l2]] as const) {
      for (const k of [N.k1, N.k2, N.k3]) {
        const rec = recordAs(M.hm, k, t);
        ok(rec, `${label}: M opens ${NAME[k]}`);
        const canDecide = bodyOf(rec)?.can_decide;
        expect.soft(typeof canDecide, `${label} ${NAME[k]}: the record says can_decide`).toBe('boolean');
        expect.soft(voteTiles(r, k).length > 0, `${label} ${NAME[k]}: M has the vote flags exactly when the record says can_decide (${canDecide})`).toBe(canDecide === true);
      }
    }
    // Hired (KH, MID): at HR_OR_HM M keeps the vote flags (the cut ignores the stage, D-363.9) while the record says can_decide false; at HR_ONLY none.
    const hk = tilesAs(M.hm, main);
    ok(hk, 'M, main world');
    expect.soft(has(hk, N.kh), 'Hired at an HR_OR_HM level: M keeps both vote flags').toBe(true);
    expect.soft(bodyOf(recordAs(M.hm, N.kh, main))?.can_decide, 'while the record says can_decide false (Hired)').toBe(false);
    const hrOnly = tilesAs(M.hm, withDeciders(main, A, { MID: 'HR_ONLY' }));
    ok(hrOnly, 'M, MID HR_ONLY');
    expect.soft(none(hrOnly, N.kh), 'Hired at an HR_ONLY level: none').toBe(true);
  });

  // ---------------------------------------------------------------- AC-7

  test('AC-7 Nothing in the request widens it: limit, can_decide, decider and tenantId in the query and forged company headers give M the same tiles as the plain call; role and ownerId never give more', async ({}, ti) => {
    once(ti.project.name);
    const t = mainWorld();
    const plainCall = tilesAs(M.hm, t);
    ok(plainCall, 'M plain');
    const forged = tilesAs(M.hm, t, {
      query: { limit: '1000', can_decide: 'true', canDecide: 'true', decider: 'HR_OR_HM', tenantId: B, tenant_id: B },
      headers: { 'x-tenant-id': B, 'x-company-id': B, 'x-decider': 'HR_OR_HM', 'x-can-decide': 'true' },
    });
    ok(forged, 'M forged');
    expect.soft(tilesIn(forged), 'the same tiles as the plain call').toEqual(tilesIn(plainCall));
    expect.soft(bodyOf(forged)?.total, 'and the same total').toBe(bodyOf(plainCall)?.total);
    // T-363.4: role and ownerId already narrow today's answer (the owner index), so they are judged as "never wider": every tile is one of
    // the plain call's, and K1 still has no vote flag.
    const narrowed = tilesAs(M.hm, t, { query: { role: 'TA', ownerId: SUB.recA, limit: '1000', decider: 'HR_OR_HM' } });
    ok(narrowed, 'M with role and ownerId');
    const plainIds = new Set(tilesIn(plainCall).map((x) => x.id));
    expect.soft(tilesIn(narrowed).filter((x) => !plainIds.has(x.id)).map((x) => x.id), 'role and ownerId give no tile the plain call does not').toEqual([]);
    expect.soft(voteTiles(narrowed, N.k1).map((x) => x.ruleId), 'and no vote flag for K1').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-8

  test('AC-8 Batsi agrees: list_flags asked as M gives exactly M\'s tiles, never a vote flag for K1, the voter\'s name nowhere in the answer, blocks, stored chat or audit; K2 as today', async ({}, ti) => {
    once(ti.project.name);
    const t = evaluated(plainWorld(), [N.k1, N.k2]);
    const screen = tilesAs(M.hm, t);
    ok(screen, 'M\'s tiles');
    const script: ModelScript = { answers: [{ tools: [{ name: 'list_flags', input: {} }] }, { tool: { name: 'show_records', input: { view: 'flags' } } }, { text: 'These are your flags.' }] };
    const run = askAs(M.hm, script, { tables: t });
    ok(run, 'M asks Batsi');
    const flags = ((resultOf(run, 'list_flags')[0]?.flags ?? []) as any[]);
    const perEntity = tilesIn(screen).filter((x) => x?.entityType === 'CANDIDATE' && x.mode !== 'aggregate' && typeof x.ruleId === 'string');
    expect(flags.length, 'list_flags answered with flags').toBeGreaterThan(0);
    expect.soft(flags.map((x) => `${x.rule_id} ${x.candidate_id}`).sort(), 'exactly M\'s cut tiles (rule id and candidate)').toEqual(perEntity.map((x) => `${x.ruleId} ${x.entityId}`).sort());
    expect.soft(flags.filter((x) => x.candidate_id === N.k1 && VOTE_IDS.includes(x.rule_id)).map((x) => x.rule_id), 'never Strong no or Panel split for K1').toEqual([]);
    expect.soft(flags.filter((x) => x.candidate_id === N.k2).map((x) => x.rule_id), 'K2: both vote flags, as today').toEqual(expect.arrayContaining(VOTE_IDS));
    expect.soft(flags.find((x) => x.candidate_id === N.k2 && x.rule_id === 'RULE-STRONGNO-001')?.title, 'K2 Strong no: no title in flags, as today').toBeUndefined();
    const list = ((bodyOf(run)?.blocks ?? []) as any[]).find((b) => b.kind === 'list');
    expect.soft((list?.items ?? []).slice().sort(), 'the flags block: the titles of M\'s cut tiles, K2\'s voter named as today').toEqual(perEntity.map((x) => x.title).sort());
    const everything = JSON.stringify([run.response?.body ?? '', chatRows(run.tables), auditRows(run.tables)]);
    for (const part of [VOTER_NAME, MARK.voterFirst, MARK.voterLast]) notIn(everything, part, `"${part}" (K1's voter) is not in the answer, the blocks, the stored chat or the audit rows`);
    const invokes = run.calls.filter((c) => c.service === 'lambda' && String(c.functionName).split(':').pop() === 'getIntelligenceTiles');
    expect.soft(invokes.length, 'one tiles call').toBe(1);
    expect.soft(invokes[0]?.payload?.requestContext?.authorizer?.jwt?.claims, 'carrying only M\'s own claims').toEqual(claimsOf(M.hm));
  });

  // ---------------------------------------------------------------- AC-9

  test('AC-9 Bell and tiles agree (default settings): M has a Strong no or Panel split tile for a candidate exactly when the rule engine told M about it', async ({}, ti) => {
    once(ti.project.name);
    const t = mainWorld();
    const m = tilesAs(M.hm, t);
    ok(m, 'M');
    const told = (rule: string, k: string) => flagsFor(t, rule, k).some((x) => x['PK'] === `USER#${SUB.hmA}`);
    expect([told('RULE-STRONGNO-001', N.k1), told('RULE-STRONGNO-001', N.k2)], 'positive control: the engine told M about K2 (HR_OR_HM) and not K1 (HR_ONLY)').toEqual([false, true]);
    for (const rule of VOTE_IDS) {
      for (const k of [N.k1, N.k2, N.k3, N.k4, N.k5]) {
        expect.soft(of(m, k).some((x) => x.ruleId === rule), `${rule} ${NAME[k]}: a tile exactly when M was told (${told(rule, k)})`).toBe(told(rule, k));
      }
    }
  });

  // ---------------------------------------------------------------- AC-10

  test('AC-10 Company walk: B\'s manager gets none of A\'s tiles, and A\'s settings never decide B\'s cut (and B\'s never decide A\'s)', async ({}, ti) => {
    once(ti.project.name);
    const aDecides = withDeciders(mainWorld(), A, { JUNIOR: 'HR_OR_HM' });
    const mb = tilesAs(M.hmB, aDecides);
    ok(mb, 'MB, A JUNIOR HR_OR_HM, B JUNIOR HR_ONLY');
    expect.soft([...new Set(tilesIn(mb).map((x) => x.entityId).filter(Boolean))], 'MB: only B\'s own candidate').toEqual([N.kb]);
    expect.soft(voteTiles(mb, N.kb).map((x) => x.ruleId), 'B at HR_ONLY while A is HR_OR_HM for the same level: MB is cut').toEqual([]);
    const mbForged = tilesAs(M.hmB, aDecides, { query: { tenantId: A }, headers: { 'x-tenant-id': A, 'x-company-id': A } });
    ok(mbForged, 'MB forging A');
    expect.soft(tilesIn(mbForged), 'forging A changes nothing').toEqual(tilesIn(mb));
    // The other way: B's JUNIOR HR_OR_HM, A's JUNIOR HR_ONLY.
    const bDecides = withDeciders(mainWorld(), B, { JUNIOR: 'HR_OR_HM' });
    const mb2 = tilesAs(M.hmB, bDecides);
    ok(mb2, 'MB, B JUNIOR HR_OR_HM');
    expect.soft(voteTiles(mb2, N.kb).map((x) => x.ruleId).sort(), 'B at HR_OR_HM: MB keeps KB\'s two vote flags').toEqual([...VOTE_IDS].sort());
    const m2 = tilesAs(M.hm, bDecides);
    ok(m2, 'M, B JUNIOR HR_OR_HM');
    expect.soft(voteTiles(m2, N.k1).map((x) => x.ruleId), 'and B\'s setting does not decide A\'s K1 (still cut)').toEqual([]);
    expect.soft(tilesIn(m2).some((x) => x.entityId === N.kb), 'M gets none of B\'s tiles').toBe(false);
  });

  // ---------------------------------------------------------------- AC-11

  test('AC-11 No new AWS call: the Recruiter\'s calls are develop\'s, a manager\'s are develop\'s or fewer, no model called, and the permission check passes with nothing missing for the tiles Lambda', async ({}, ti) => {
    once(ti.project.name);
    test.setTimeout(5 * 60_000);
    for (const [key, t] of [['main', mainWorld()], ['custom', customWorld()]] as const) {
      for (const [who, c] of [['R', Rc], ['M', M.hm], ['MB', M.hmB]] as const) {
        const r = tilesAs(c, t);
        ok(r, `${key} ${who}`);
        const want = EXPECTED.calls[`${key}:${who}`] ?? [];
        if (who === 'R') {
          expect.soft(awsCallList(r), `${key} R: the Recruiter's AWS calls (service, operation, table; kind and count) are develop's`).toEqual(want);
        } else {
          // T-363.6: a cut tile may skip the name lookup develop made for it, so a manager's run may make fewer calls, never another kind or more.
          const left = [...want];
          const extra = awsCallList(r).filter((x) => { const at = left.indexOf(x); if (at < 0) return true; left.splice(at, 1); return false; });
          expect.soft(extra, `${key} ${who}: no AWS call develop did not make, and no kind more often (develop: ${want.length} calls)`).toEqual([]);
        }
        expect.soft(r.calls.filter((x: any) => /bedrock|anthropic|openai/i.test(`${x.service} ${x.host ?? ''}`)).length, `${key} ${who}: no model is called`).toBe(0);
      }
    }
    let out = '';
    let status = 0;
    try { out = execFileSync('python3', [join(ROOT, 'scripts', 'ci', 'check-permissions.py'), '--mode', 'enforce', '--base-ref', baseCommit()], { cwd: ROOT, encoding: 'utf8', stdio: 'pipe' }); } catch (e) {
      const err = e as { status?: number; stdout?: string; stderr?: string };
      status = err.status ?? 1;
      out = `${err.stdout ?? ''}${err.stderr ?? ''}`;
    }
    expect.soft(status, `scripts/ci/check-permissions.py --mode enforce passes:\n${out.slice(-1500)}`).toBe(0);
    expect.soft(out.split('\n').filter((x) => /^(missing|key missing|MISSING|KEY MISSING)\b/i.test(x.trim()) && /getIntelligenceTiles/.test(x)), 'no missing or key-missing line for getIntelligenceTiles').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-12

  test('AC-12 Code shape: the tiles file names no rule id and no vote signal, loads the vote lists from lambda/shared, calls RA.canDecide( and decisionDeciderOf, and has no copy of the decider test', async ({}, ti) => {
    once(ti.project.name);
    const file = join(ROOT, 'lambda', 'getIntelligenceTiles', 'index.js');
    const src = readFileSync(file, 'utf8');
    expect.soft(src.match(/['"`]RULE-[A-Z]+-\d+['"`]/g) ?? [], 'no rule id in the tiles file').toEqual([]);
    for (const s of VOTE_SIGNALS) expect.soft(src, `no vote signal name ${s} in the tiles file`).not.toContain(s);
    expect.soft(src, 'calls RA.canDecide(').toMatch(/\bRA\.canDecide\(/);
    expect.soft(src, 'uses decisionDeciderOf').toMatch(/\bdecisionDeciderOf\b/);
    expect.soft(src, 'no copy of the decider test (HR_OR_HM)').not.toContain('HR_OR_HM');
    // The shared files the tiles file loads (top-level import or require, or the file's lazy await import('../shared/...')).
    const loaded = [...src.matchAll(/(?:import\s*\(|require\s*\(|from\s+)\s*['"`](\.\.\/shared\/[^'"`]+)['"`]/g)].map((x) => x[1]!);
    const sharedHolding = loaded.filter((p) => {
      let text = '';
      try { text = readFileSync(join(ROOT, 'lambda', 'getIntelligenceTiles', p), 'utf8'); } catch { return false; }
      return [...VOTE_IDS, ...VOTE_SIGNALS].every((x) => text.includes(`'${x}'`) || text.includes(`"${x}"`));
    });
    expect.soft(sharedHolding, `one shared file the tiles file loads holds both vote flag ids and the four vote signals (loaded: ${loaded.join(', ')})`).not.toEqual([]);
  });
});
