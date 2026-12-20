import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { A, B, CAND, EXPECTED, LAMBDA, PLANT, REPO, WHO, awsCalls, bodyOf, describe, eventsIn, historyAs, statusOf, type Run, type Who } from './support/nh-332/world';

/**
 * NH-332 · A panel member does not see who reopened a Not hired candidate. Red.
 * Lock acceptance-lock/nh-332: AC-1 to AC-6 of /mnt/project-files/onboarding-cards/specs/NH-332.md (spec check passed, 20 Dec 2026).
 * Where the spec is silent, cards/nh-332.md says what these tests take (T-332.1 up).
 *
 * AC-1 to AC-5 run the real getCandidateEvents handler, each call in a fresh Node process, against a fake AWS (support/nh-332/world.ts,
 * using support/nh-255/fake-aws as it is). AC-6 reads the change with git. Nothing here calls AWS, Bedrock or any AI service. No pepla-dev
 * test (D-332.6).
 *
 * Callers: R1 = Recruiter of A who decided Not hired; R2 = Recruiter of A who reopened; M = hiring manager of C1 and C2 (may decide C1, may
 * not decide C2); P = panel member of C1 and C2; RB, MB, PB the same for company B and its candidate CB.
 *
 * "The base" is develop with NH-385's build (feat/nh-385 dbf8178, PR 834). Its answers are in support/nh-332/expected-base.json, recorded
 * by running the base's own handler, never this card's build. The panel cut is checked with an oracle written here from spec rule 1
 * (`reopenCut`), applied to what the base answered.
 *
 * Planned green before the build (guards against cutting too much): AC-3, AC-4's 404 half, AC-6 once NH-385 is in develop. Every other
 * test fails on the base.
 */

const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS or reads files.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};
const C1 = CAND.c1;
const C2 = CAND.c2;
const CB = CAND.cb;
const NAME: Record<string, string> = { [C1]: 'C1 (reopen row fromStage/toStage/actor)', [C2]: 'C2 (reopen row from/to/by, later move by the reopener)', [CB]: 'CB (company B)' };
/** The same forged values the recorder used (kit record-base.spec.ts.txt). */
const FORGED = { query: { tenantId: B, tenant_id: B, role: 'TA', relation: 'recruiter', can_decide: 'true' }, headers: { 'x-tenant-id': B, 'x-company-id': B, 'tenant-id': B, 'x-role': 'TA' } };

function ok(r: Run, how: string): any {
  expect(r.error, `${how}: the handler does not throw (${r.error?.name}: ${r.error?.message})`).toBeUndefined();
  expect(statusOf(r as any), `${how}: 200 (${String(r.response?.body ?? '').slice(0, 300)})`).toBe(200);
  return bodyOf(r as any) ?? {};
}
const base = (who: Who, k: string, forged = false) => {
  const key = `${who}:${k}${forged ? ':forged' : ''}`;
  const b = EXPECTED.bodies[key];
  if (b === undefined) throw new Error(`no recorded base answer for ${key}`);
  return structuredClone(b);
};
const baseCalls = (who: Who, k: string) => [...(EXPECTED.calls[`${who}:${k}`] ?? [])];

// ---------------------------------------------------------------- the oracle (spec rule 1), applied to the base's answers

const isStageHistory = (e: any) => e?.eventType === 'CandidateMoved' && e?.source === 'talent-flow.stage-history';
const isReopen = (e: any) => isStageHistory(e) && e.from === 'NOT_HIRED';
/** Rule 1 on a panel member's answer: the stage-history move from NOT_HIRED gets by, actor and by_name null. Nothing else moves. */
function reopenCut(body: any): any {
  const out = structuredClone(body);
  out.events = eventsIn(out).map((e: any) => (isReopen(e) ? { ...e, by: null, actor: null, by_name: null } : e));
  return out;
}

// ---------------------------------------------------------------- checks

const reopensIn = (body: any) => eventsIn(body).filter(isReopen);
/** The reopen row has its three person keys present and each exactly null (not 'SYSTEM', not '', not missing). */
function noPerson(e: any, how: string): void {
  expect.soft(['by', 'actor', 'by_name'].filter((k) => !(k in (e ?? {}))), `${how}: by, actor and by_name are present on the row`).toEqual([]);
  expect.soft([e?.by, e?.actor, e?.by_name], `${how}: by, actor and by_name are each null`).toEqual([null, null, null]);
}
function noneOf(text: string, values: string[], how: string): void {
  for (const v of values) {
    const at = text.indexOf(v);
    expect.soft(at, `${how}: "${v}" is nowhere${at >= 0 ? ` (…${text.slice(Math.max(0, at - 80), at + 80)}…)` : ''}`).toBe(-1);
  }
}
const later = (e: any) => isStageHistory(e) && e.from === 'INTERVIEW' && e.to === 'OFFER';

// ---------------------------------------------------------------- AC-1 to AC-6

test.describe('NH-332 · a panel member gets the reopen row of a Not hired candidate with no person on it', () => {
  test('AC-1 Panel member: the reopen row (from NOT_HIRED) is listed once with its stages and by, actor and by_name null; the reopener is nowhere except on their later ordinary move; no reason; events-table rows come back as on the base', async ({}, ti) => {
    once(ti.project.name);
    // Positive control: on the base, P reads the reopener on both reopen rows.
    for (const k of [C1, C2]) {
      const was = reopensIn(base('P', k));
      expect(was.map((e: any) => [e.by, e.by_name]), `positive control: the base gives P the reopener on ${NAME[k]}`).toEqual([[WHO.R2.sub, WHO.R2.name]]);
    }
    for (const k of [C1, C2]) {
      const body = ok(historyAs('P', k), `P reads ${NAME[k]}'s history`);
      const rows = reopensIn(body);
      expect(rows.length, `P on ${NAME[k]}: the reopen row is listed once`).toBe(1);
      expect.soft([rows[0]?.from, rows[0]?.to], `P on ${NAME[k]}: the reopen row keeps from NOT_HIRED and to INTERVIEW`).toEqual(['NOT_HIRED', 'INTERVIEW']);
      noPerson(rows[0], `P on ${NAME[k]}, the reopen row`);
      // The reopener's id and name: nowhere, except on the later ordinary move R2 made on C2 (rule 4), which keeps them.
      const rest = { ...body, events: eventsIn(body).filter((e: any) => !later(e)) };
      noneOf(JSON.stringify(rest), [WHO.R2.sub, WHO.R2.name], `P on ${NAME[k]} (every row but the later move)`);
      if (k === C2) {
        const l = eventsIn(body).filter(later);
        expect.soft(l.map((e: any) => [e.by, e.actor, e.by_name]), 'P on C2: the later Interview to Offer move still names R2').toEqual([[WHO.R2.sub, WHO.R2.sub, WHO.R2.name]]);
      }
      expect.soft(eventsIn(body).filter((e: any) => 'reason' in e).map((e: any) => `${e.eventType} ${e.from}->${e.to}`), `P on ${NAME[k]}: no row has a reason`).toEqual([]);
      noneOf(JSON.stringify(body), [PLANT.reopenReason, PLANT.notHiredReason, PLANT.moveReason, PLANT.laterReason], `P on ${NAME[k]}`);
      // Check F-2: every events-table row (any type, including the CandidateMoved row whose detail says from NOT_HIRED) is the base's, deep equal.
      const fromTable = (b: any) => eventsIn(b).filter((e: any) => e.source !== 'talent-flow.stage-history');
      const want = fromTable(base('P', k));
      expect(want.some((e: any) => e.eventType === 'CandidateMoved' && e.actor === WHO.X.sub), `positive control: the base gives P the events-table CandidateMoved row on ${NAME[k]}`).toBe(true);
      expect.soft(fromTable(body), `P on ${NAME[k]}: every events-table row equals the base's`).toEqual(want);
    }
  });

  test('AC-2 The Not hired row is as NH-255 left it, and only the reopen row moves: P\'s whole answer equals the base\'s with exactly the reopen row\'s by, actor and by_name nulled', async ({}, ti) => {
    once(ti.project.name);
    for (const k of [C1, C2]) {
      const body = ok(historyAs('P', k), `P reads ${NAME[k]}'s history`);
      const nh = eventsIn(body).find((e: any) => isStageHistory(e) && e.to === 'NOT_HIRED');
      expect(nh, `P on ${NAME[k]}: the move to Not hired is still a row`).toBeTruthy();
      expect.soft([nh?.by, nh?.actor, nh?.by_name], `P on ${NAME[k]}: the move to Not hired has no person`).toEqual([null, null, null]);
      const nhe = eventsIn(body).find((e: any) => e.eventType === 'CandidateNotHired');
      expect.soft([nhe?.actor, nhe?.detail && typeof nhe.detail === 'object' && 'by' in nhe.detail], `P on ${NAME[k]}: CandidateNotHired has no actor and no detail.by`).toEqual([null, false]);
      noneOf(JSON.stringify(body), [WHO.R1.sub, WHO.R1.name], `P on ${NAME[k]} (the decider R1)`);
      const ordinary = eventsIn(body).find((e: any) => isStageHistory(e) && e.from === 'SCREENING' && e.to === 'INTERVIEW');
      expect.soft([ordinary?.by, ordinary?.actor, ordinary?.by_name], `P on ${NAME[k]}: the ordinary Screening to Interview move still names the hiring manager`).toEqual([WHO.M.sub, WHO.M.sub, WHO.M.name]);
      const kinds = (b: any) => eventsIn(b).map((e: any) => `${e.eventType}:${e.source}:${e.from ?? ''}:${e.to ?? ''}`);
      expect.soft(kinds(body), `P on ${NAME[k]}: the same rows in the same order as the base`).toEqual(kinds(base('P', k)));
      expect.soft(body, `P on ${NAME[k]}: the whole answer equals the base's with only the reopen row cut (deep equal)`).toEqual(reopenCut(base('P', k)));
    }
  });

  test('AC-3 Recruiters and hiring managers unchanged: R1, R2, M (deciding on C1, not deciding on C2) get the base\'s answer, deep equal; the reopen row names R2 and carries the reason', async ({}, ti) => {
    once(ti.project.name);
    expect(EXPECTED.recorded_on, 'the expected answers were recorded on the base (develop with NH-385\'s build, feat/nh-385 dbf8178)').toBe('dbf8178');
    for (const w of ['R1', 'R2', 'M'] as Who[]) {
      for (const k of [C1, C2]) {
        const body = ok(historyAs(w, k), `${w} reads ${NAME[k]}'s history`);
        const rows = reopensIn(body);
        expect.soft(rows.map((e: any) => [e.by, e.actor, e.by_name, e.reason]), `${w} on ${NAME[k]}: the reopen row names R2 and carries the reason`).toEqual([[WHO.R2.sub, WHO.R2.sub, WHO.R2.name, PLANT.reopenReason]]);
        expect.soft(body, `${w} on ${NAME[k]}: the whole answer equals the base's`).toEqual(base(w, k));
      }
    }
    // Positive control: M may not decide C2, so the base already cuts the Not hired move for M there (NH-385) and keeps it on C1.
    const nhBy = (b: any) => eventsIn(b).find((e: any) => isStageHistory(e) && e.to === 'NOT_HIRED')?.by;
    expect.soft([nhBy(base('M', C1)), nhBy(base('M', C2))], 'positive control: M decides C1 (sees R1) and not C2 (no person) on the base').toEqual([WHO.R1.sub, null]);
  });

  test('AC-4 Company B: RB, MB and PB get the base\'s 404 on A\'s candidates; PB gets the cut on CB\'s own reopen row; forged company values in the query or headers change nothing', async ({}, ti) => {
    once(ti.project.name);
    for (const w of ['RB', 'MB', 'PB'] as Who[]) {
      for (const k of [C1, C2]) {
        const r = historyAs(w, k);
        expect.soft(statusOf(r as any), `${w} on A's ${NAME[k]}: 404 (${describe(r)})`).toBe(404);
        expect.soft(bodyOf(r as any), `${w} on A's ${NAME[k]}: the base's not-found body`).toEqual(base(w, k));
        noneOf(String(r.response?.body ?? ''), [WHO.R2.sub, WHO.R2.name, PLANT.reopenReason], `${w} on A's ${NAME[k]}`);
      }
    }
    for (const w of ['RB', 'PB'] as Who[]) {
      const r = historyAs(w, C1, FORGED);
      expect.soft(statusOf(r as any), `${w} on A's C1 with forged company values: still 404 (${describe(r)})`).toBe(404);
    }
    const pb = ok(historyAs('PB', CB), 'PB reads CB\'s history');
    const rows = reopensIn(pb);
    expect(rows.length, 'PB on CB: the reopen row is listed once').toBe(1);
    noPerson(rows[0], 'PB on CB, the reopen row');
    noneOf(JSON.stringify(pb), [WHO.R2B.sub, WHO.R2B.name, WHO.RB.sub, WHO.RB.name, PLANT.reopenReason], 'PB on CB');
    expect.soft(pb, 'PB on CB: the base\'s answer with only the reopen row cut').toEqual(reopenCut(base('PB', CB)));
    expect.soft(ok(historyAs('RB', CB), 'RB reads CB\'s history'), 'RB on CB: the base\'s answer (the Recruiter keeps the reopener)').toEqual(base('RB', CB));
    expect.soft(ok(historyAs('MB', CB), 'MB reads CB\'s history'), 'MB on CB: the base\'s answer (the hiring manager keeps the reopener)').toEqual(base('MB', CB));
    // Forged company values: the same body as the plain call, cut.
    const plain1 = ok(historyAs('P', C1), 'P on C1, plain');
    expect.soft(ok(historyAs('P', C1, FORGED), 'P on C1, forged'), 'P on C1, forged query and headers: the same body as the plain call').toEqual(plain1);
    expect.soft(reopensIn(plain1).map((e: any) => e.by), 'P on C1, plain: cut').toEqual([null]);
    expect.soft(ok(historyAs('PB', CB, FORGED), 'PB on CB, forged'), 'PB on CB, forged query and headers: the same body as the plain call').toEqual(pb);
  });

  test('AC-5 No extra call: P\'s AWS calls equal the base\'s minus only the name lookups of the reopener where the reopen row was their only row; every other caller\'s calls equal the base\'s; no model call', async ({}, ti) => {
    once(ti.project.name);
    // C1 and CB: the reopener is on no other row the panel member gets, so their id is never sent to the names lookup.
    for (const [w, k, reopener] of [['P', C1, WHO.R2.sub], ['PB', CB, WHO.R2B.sub]] as [Who, string, string][]) {
      const was = baseCalls(w, k);
      expect(was.filter((l) => l.includes(reopener)).length, `positive control: the base looks the reopener up for ${w} on ${NAME[k]}`).toBeGreaterThan(0);
      const r = historyAs(w, k);
      ok(r, `${w} on ${NAME[k]}`);
      expect.soft(JSON.stringify(r.calls.filter((c) => c.service !== 'log' && c.service !== 'console')).includes(reopener), `${w} on ${NAME[k]}: no AWS call names the reopener's id`).toBe(false);
      expect.soft(awsCalls(r), `${w} on ${NAME[k]}: the base's calls minus the reopener's lookups`).toEqual(was.filter((l) => !l.includes(reopener)));
    }
    // C2: R2 is still on the later move, so the lookup stays; the calls are the base's.
    const r2 = historyAs('P', C2);
    ok(r2, 'P on C2');
    expect.soft(awsCalls(r2), 'P on C2: exactly the base\'s calls (R2 is still looked up for the later move)').toEqual(baseCalls('P', C2));
    for (const w of ['R1', 'R2', 'M'] as Who[]) {
      for (const k of [C1, C2]) {
        const r = historyAs(w, k);
        ok(r, `${w} on ${NAME[k]}`);
        expect.soft(awsCalls(r), `${w} on ${NAME[k]}: exactly the base's calls`).toEqual(baseCalls(w, k));
      }
    }
    for (const w of ['RB', 'MB'] as Who[]) {
      const r = historyAs(w, CB);
      ok(r, `${w} on CB`);
      expect.soft(awsCalls(r), `${w} on CB: exactly the base's calls`).toEqual(baseCalls(w, CB));
    }
    for (const w of ['RB', 'PB'] as Who[]) {
      const r = historyAs(w, C1);
      expect.soft(awsCalls(r), `${w} on A's C1 (404): exactly the base's calls`).toEqual(baseCalls(w, C1));
    }
    const r = historyAs('P', C1);
    expect.soft(r.calls.filter((c) => c.service === 'bedrock' || c.service === 'http').map((c) => `${c.service} ${c.op}`), 'P: no model or outside call').toEqual([]);
  });

  test('AC-6 Nothing else changed: a change that carries these tests touches only getCandidateEvents, the nh-332 test files, the timing line and the nh-385.1 child lock\'s lines; no shared code, infra, API, screen, allow file, prompt or model client', async ({}, ti) => {
    once(ti.project.name);
    const git = (...a: string[]) => execFileSync('git', a, { cwd: REPO, encoding: 'utf8' }).trim();
    let base = '';
    for (const ref of ['origin/develop', 'develop']) { try { base = git('merge-base', 'HEAD', ref); break; } catch { /* next */ } }
    // CI checks out the pull request's merge commit with no develop branch: its first parent is develop's tip.
    if (!base && process.env['GITHUB_ACTIONS'] === 'true') {
      try { git('rev-parse', '--verify', '-q', 'HEAD^1'); } catch { git('fetch', '--no-tags', '--quiet', '--depth=2', 'origin', process.env['GITHUB_SHA'] ?? git('rev-parse', 'HEAD')); }
      try { base = git('rev-parse', 'HEAD^1'); } catch { /* stays empty */ }
    }
    expect(base, 'develop is known (git merge-base HEAD origin/develop)').not.toBe('');
    const changed = git('diff', '--name-only', '--no-renames', base, 'HEAD', '--', '.').split('\n').filter(Boolean);
    const OWN = /^pepla-web\/e2e\/acceptance\/(nh-332\.spec\.ts|cards\/nh-332\.md|support\/nh-332\/)/;
    // Judged on a change that carries this card's tests (the lock and the build). Another card's change is not this card's.
    if (changed.some((f) => OWN.test(f))) {
      const CHILD = /^pepla-web\/e2e\/acceptance\/(nh-385\.spec\.ts|cards\/nh-385\.md|support\/nh-385\/)/;
      // Child lock nh-332.1 (PR 834 carries NH-385's build and NH-332's fix). This card has no declaration, so another card rides on the
      // branch when its declaration (allow/<card>.json) is added or changed from the start and its own test file is in the files as they
      // are. Alone (no rider): every line below judges the whole change, exactly as before. Riding along: the rider's part is left to the
      // rider's own tests and AC-6 judges only what is left, which is this card's part: test files (every commit there must be a pushed
      // lock), the rider's declaration, infra/*.tf only if the rider declares infra/ roles, and only the lambda/<name>/index.js of a
      // function the rider's own test files name; everything else is held to this card's list as before.
      const RIDERS = changedAllow(base).filter((c) => c !== 'nh-332' && gitHas('HEAD', `pepla-web/e2e/acceptance/${c}.spec.ts`));
      const rides = RIDERS.length > 0;
      const riderInfra = RIDERS.some((c) => declaresInfra(c));
      const riderLambdas = new Set(RIDERS.flatMap((c) => lambdasNamedBy(c)));
      const riderTf = new Set(RIDERS.flatMap((c) => tfNamedBy(c)));
      const riderPart = (f: string) => rides && (
        (/^pepla-web\/e2e\/acceptance\//.test(f) && !/^pepla-web\/e2e\/acceptance\/allow\//.test(f))
        || RIDERS.some((c) => f === `pepla-web/e2e/acceptance/allow/${c}.json`)
        || (riderInfra && riderTf.has(f))
        || [...riderLambdas].some((n) => f === `lambda/${n}/index.js` || f === `lambda/${n}/index.mjs`));
      const allowed = (f: string) => OWN.test(f) || CHILD.test(f) || ['lambda/getCandidateEvents/index.js', 'scripts/ci/acceptance-spec-seconds.json'].includes(f) || riderPart(f);
      expect.soft(changed.filter((f) => !allowed(f)), rides ? `no file outside the card's list changes, beyond the part of ${RIDERS.join(', ')} riding along (AC-6)` : 'no file outside the card\'s list changes (AC-6)').toEqual([]);
      expect.soft(changed.filter((f) => !riderPart(f) && (/^(lambda\/shared|infra|talent-flow-infra|bootstrap)\//.test(f) || f === 'api/openapi.yaml' || /^pepla-web\/src\//.test(f) || /^pepla-web\/e2e\/acceptance\/allow\//.test(f) || /prompt/i.test(f))), 'no shared code, infra, API file, screen, allow file or prompt changes').toEqual([]);
      const added = changed.filter((f) => /\.(m?js|cjs|ts|py)$/.test(f) && !OWN.test(f) && !(rides && /^pepla-web\/e2e\/acceptance\//.test(f))).flatMap((f) => git('diff', '-U0', base, 'HEAD', '--', f).split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')));
      expect.soft(added.filter((l) => /bedrock|anthropic|openai|client-bedrock|InvokeModel|Converse/i.test(l)), 'no added line names a model client').toEqual([]);
      // The timing file gains this card's line and nothing else (riding along: also one line for each rider).
      if (changed.includes('scripts/ci/acceptance-spec-seconds.json')) {
        const lines = git('diff', '-U0', base, 'HEAD', '--', 'scripts/ci/acceptance-spec-seconds.json').split('\n').filter((l) => /^[+-][^+-]/.test(l));
        const mineOrRider = (l: string) => ['nh-332', ...RIDERS].some((c) => new RegExp(`^\\+\\s*"${c.replace(/[.]/g, '\\.')}\\.spec\\.ts":\\s*[0-9.]+,?$`).test(l));
        expect.soft(lines.filter((l) => !mineOrRider(l)), rides ? 'the timing file changes by this card\'s line and the riders\' lines only' : 'the timing file changes by this card\'s one line only').toEqual([]);
      }
    }
    // Whatever the change: getCandidateEvents holds no model client.
    expect.soft(/bedrock|anthropic|openai/i.test(readFileSync(join(LAMBDA, 'getCandidateEvents', 'index.js'), 'utf8')), 'getCandidateEvents imports no model client').toBe(false);
    void A;
  });
});

// ---------------------------------------------------------------- child lock nh-332.1 helpers

function gitOut(...a: string[]): string {
  return execFileSync('git', a, { cwd: REPO, encoding: 'utf8' }).trim();
}
function gitHas(ref: string, path: string): boolean {
  try { execFileSync('git', ['cat-file', '-e', `${ref}:${path}`], { cwd: REPO, stdio: 'pipe' }); return true; } catch { return false; }
}
/** Cards whose declaration (allow/<card>.json) is added or changed from the start to HEAD. */
function changedAllow(base: string): string[] {
  return gitOut('diff', '--name-only', '--no-renames', '--diff-filter=AM', base, 'HEAD', '--', 'pepla-web/e2e/acceptance/allow')
    .split('\n').map((x) => /^pepla-web\/e2e\/acceptance\/allow\/([a-z0-9.-]+)\.json$/.exec(x.trim())?.[1] ?? '').filter(Boolean);
}
/** The rider's declaration names at least one infra/ role (its own IAM test judges those lines). */
function declaresInfra(card: string): boolean {
  try {
    const d = JSON.parse(gitOut('show', `HEAD:pepla-web/e2e/acceptance/allow/${card}.json`));
    return Array.isArray(d?.iam) && d.iam.some((x: any) => typeof x?.role === 'string' && x.role.startsWith('infra/'));
  } catch { return false; }
}
/** The functions (lambda/<name>/, never shared) the rider's own test file and support folder name in quotes. */
function lambdasNamedBy(card: string): string[] {
  const files = [`pepla-web/e2e/acceptance/${card}.spec.ts`, ...gitOut('ls-tree', '-r', '--name-only', 'HEAD', '--', `pepla-web/e2e/acceptance/support/${card}/`).split('\n').filter((f) => /\.(ts|mjs|js)$/.test(f))];
  const text = files.map((f) => { try { return gitOut('show', `HEAD:${f}`); } catch { return ''; } }).join('\n');
  const folders = new Set(gitOut('ls-tree', '--name-only', 'HEAD', 'lambda/').split('\n').map((x) => x.replace(/^lambda\//, '')).filter((n) => n && n !== 'shared'));
  return [...new Set([...text.matchAll(/['"`]([A-Za-z][A-Za-z0-9-]*)['"`]/g)].map((m) => m[1]))].filter((n) => folders.has(n));
}
/** The top-level infra/<file>.tf files the rider's own test file and support folder name in quotes. */
function tfNamedBy(card: string): string[] {
  const files = [`pepla-web/e2e/acceptance/${card}.spec.ts`, ...gitOut('ls-tree', '-r', '--name-only', 'HEAD', '--', `pepla-web/e2e/acceptance/support/${card}/`).split('\n').filter((f) => /\.(ts|mjs|js)$/.test(f))];
  const text = files.map((f) => { try { return gitOut('show', `HEAD:${f}`); } catch { return ''; } }).join('\n');
  return [...new Set([...text.matchAll(/['"`]([A-Za-z0-9_.-]+\.tf)['"`]/g)].map((m) => `infra/${m[1]}`))].filter((f) => gitHas('HEAD', f));
}
