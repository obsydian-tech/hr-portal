import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { ON_DEV } from './support/fixtures';
import {
  ACC, ALWAYS, ALWAYS_RUN, APP_YML, type Ask, type Chosen, DEPLOY_YML, FULL_FILES, type FakeRun, MAIN_RUN, NIGHTLY_YML, SECRET_WORDS, TRIGGERS, choose, deploy, droppedRun, inTurn, mergeRun, only,
  rangeOnly, record, removeSample, sample, shortByHand, splitOffCalls, tested,
} from './support/nh-474/world';
import { type Ctx, REPO, evaluate, places, readWorkflow, runs, switchValues, testJob } from './support/nh-474/workflow';

/**
 * NH-474 · Shorter test run on dev after a merge.
 * Spec: onboarding-cards/specs/NH-474.md (spec check round 2, conditions C-1 to C-3 in). Card notes, with what the builder must keep to: cards/nh-474.md.
 *
 * The card adds scripts/ci/pick-dev-specs.py and changes .github/workflows/app-e2e-dev.yml. These tests run the workflow's own steps in a
 * sample repository (support/nh-474/world.ts): the choosing step with a stand-in for GitHub's API, both halves with a stand-in npm that
 * writes down what it was given, and the record step on made-up reports. So they judge what a run would do, not how the script is written.
 *
 * AC-9 is the by-hand trial on pepla-dev after the merge and AC-10 the replay: neither is a test here (cards/nh-474.md).
 * They run once, at 1280, in the no-backend run. No page is opened; nothing here calls GitHub, AWS or any AI service.
 */

/** The spec files with a dev test that a short run must hold: the always-run ones and these. */
const withAlways = (...ids: string[]): string[] => [...ALWAYS_RUN, ...ids].sort();
/** What a choice really runs: names with no dev test in the main run change nothing, so they may be passed or left out. */
const really = (c: Chosen): string[] => c.files.filter((f) => MAIN_RUN.includes(f));
const told = (c: Chosen): string => `\n--- the step printed:\n${c.out.slice(-1500)}\n--- the summary:\n${c.summary}\n--- calls the stand-in does not know: ${c.unknown.join(', ') || 'none'}`;

function expectShort(c: Chosen, what: string, ids: string[]): void {
  expect.soft(c.code, `${what}: the step ends well${told(c)}`).toBe(0);
  expect.soft(really(c), `${what}: the chosen files${told(c)}`).toEqual(withAlways(...ids));
  expect.soft(c.files.filter((f) => !MAIN_RUN.includes(f) && !ALWAYS.includes(f)), `${what}: nothing besides the always-run list is passed without a dev test in the main run`).toEqual([]);
  expect.soft(c.said.choice, `${what}: the summary says short`).toMatch(/^short\b/i);
}
function expectFull(c: Chosen, what: string, reason?: string | RegExp): void {
  expect.soft(c.code, `${what}: the step ends well${told(c)}`).toBe(0);
  for (const h of c.halves) expect.soft(h.filters, `${what}: no file filter, so everything runs${told(c)}`).toEqual([]);
  expect.soft(c.said.choice, `${what}: the summary says full and why`).toMatch(/^full, because \S+/i);
  if (typeof reason === 'string') expect.soft(c.said.choice, `${what}: the reason names it`).toContain(reason);
  else if (reason) expect.soft(c.said.choice, `${what}: the reason names it`).toMatch(reason);
}

test.describe('NH-474 Shorter test run on dev after a merge', () => {
  test.beforeEach(({}, info) => {
    test.skip(ON_DEV, 'the chooser and the workflow are checked in the no-backend run only');
    test.skip(info.project.name !== 'desktop-1280', 'nothing here has a screen width: once, in desktop-1280');
    test.setTimeout(240_000);
  });
  test.afterAll(() => removeSample());

  const sha = (k: string): string => sample().sha[k]!;
  /** m2 was deployed and tested to the end: the run every "does not count" case falls back to. */
  const good = (): FakeRun => mergeRun(sha('m2'), 2);

  test('AC-1 Only a push or a by-hand run with "short" may be short: the nightly, Monday, and by-hand runs without it run everything', async () => {
    const full: [string, Ask][] = [
      ['the nightly', { trigger: TRIGGERS.nightly }],
      ['the nightly started by hand', { trigger: TRIGGERS.nightlyByHand }],
      ['the Monday run', { trigger: TRIGGERS.monday }],
      ['Deploy Lambdas started by hand', { trigger: TRIGGERS.deployByHand }],
      ['a run by hand without "short"', { trigger: TRIGGERS.byHand }],
      ['a run by hand with a range and no "short"', { trigger: rangeOnly(only('specOnly')) }],
    ];
    const got = await inTurn(full, ([, ask]) => choose({ ...ask, runs: [good()] }));
    full.forEach(([what], i) => expectFull(got[i]!, `${what}, switch on`));

    const short = await inTurn<Ask, Chosen>([{ trigger: TRIGGERS.merge }, { trigger: TRIGGERS.mergeAlone }, { trigger: shortByHand() }], (ask) => choose({ ...ask, runs: [good()] }));
    ['a merge that deployed', 'a merge that did not deploy', 'by hand with "short"'].forEach((what, i) => expectShort(short[i]!, what, ['mrg-03', 'mrg-04', 'mrg-05', 'mrg-06']));

    // the by-hand form, and only there: the called workflow keeps its two inputs (OPS-10 AC-2)
    const on = readWorkflow().on;
    const form = on.workflow_dispatch?.inputs ?? {};
    expect.soft(Object.keys(form).sort(), 'the by-hand form').toEqual(['on_web_address', 'range', 'short']);
    expect.soft([form.short?.type, form.on_web_address?.type, form.range?.type], 'their types').toEqual(['boolean', 'boolean', 'string']);
    for (const [k, v] of Object.entries(form) as [string, { required?: boolean; default?: unknown }][]) {
      expect.soft(v.required ?? false, `${k} may be left alone`).toBe(false);
      expect.soft(v.default ?? '', `${k} is off or empty unless it is filled in`).toBe(k === 'range' ? '' : false);
    }
  });

  test('AC-2 The range starts at the newest run that counts, so the specs of a merge whose waiting run was dropped are chosen', async () => {
    // m3 was tested; m4 and m5 were replaced while they waited; m6 is being tested and its push says "before: m5"
    const c = await choose({ runs: [mergeRun(sha('m2'), 1), mergeRun(sha('m3'), 2), droppedRun(sha('m4'), 3), droppedRun(sha('m5'), 4)] });
    expectShort(c, 'after two dropped merges', ['mrg-04', 'mrg-05', 'mrg-06']);
    expect.soft(c.said.range, 'the summary shows the range, from the tested commit').toContain(sha('m3').slice(0, 7));
    expect.soft(c.said.range, 'to the commit being tested').toContain(sha('m6').slice(0, 7));

    // newest is the place on develop, not the time: m2 was tested again after m4
    const later = await choose({ runs: [mergeRun(sha('m4'), 3), mergeRun(sha('m2'), 7)] });
    expectShort(later, 'an older commit tested later', ['mrg-05', 'mrg-06']);
  });

  test('AC-3 A spec that failed in the run the range starts from is chosen again, from either half; one that passed on a second try is not', async () => {
    const rec = { first: { outcome: 'failure' as const, report: { failed: ['cry-01'], flaky: ['oth-01'] } }, second: { outcome: 'failure' as const, report: { failed: ['cry-02', 'sup-01'] } } };
    const failed = (key: string): FakeRun => mergeRun(sha(key), 5, { conclusion: 'failure' }, rec);
    const [carried, same] = await inTurn([[failed('m4')], [failed('m6')]], (list) => choose({ runs: list }));
    expectShort(carried!, 'the red specs with the new ones, also one whose test is written in a support file', ['mrg-05', 'mrg-06', 'cry-01', 'cry-02', 'sup-01']);
    // S-4: another run already tested this commit, so the range is empty
    expectShort(same!, 'the same commit again', ['cry-01', 'cry-02', 'sup-01']);
  });

  test('AC-4a Every full-run case chooses full and names the reason: the files of rule 8, although each is linked to a spec with a dev test', async () => {
    const got = await inTurn(FULL_FILES, (f) => choose({ trigger: shortByHand(only(`full:${f}`)) }));
    FULL_FILES.forEach((f, i) => expectFull(got[i]!, `${f} changed`, f));
  });

  test('AC-4b Every full-run case chooses full and names the reason: a file linked to no spec with a dev test, a support file nothing reads, dev-ids', async () => {
    const app = (f: string): string => `pepla-web/src/app/${f}.ts`;
    const cases: [string, string, string][] = [
      ['unlinked', app('never-seen'), 'a new file no spec came with'],
      ['unlinkedPicture', 'pepla-web/public/never-seen.png', 'a picture of the app itself (C-3)'],
      ['cardNameOnly', app('e'), 'a file only the merge title ties to a card'],
      ['noDevOnly', app('d'), 'a file linked only to a spec with no dev test (F-3)'],
      ['mentionOnly', app('b'), 'a file linked only to a spec that just talks about @pepla-dev (L-1)'],
      ['oneOfTwo', app('d'), 'one linked file does not cover for another'],
      ['linkedToGoneSpec', app('f'), 'a file linked only to a spec that is gone'],
      ['terraformApply', '.github/workflows/terraform-apply.yml', 'terraform-apply is not one of the ignored workflows'],
      ['orphanSupport', `${ACC}support/orphan/notes.txt`, 'a support file no spec reads'],
      ['devIds', `${ACC}support/ten-04/dev-ids.json`, 'dev-ids.json (C-2)'],
      ['devIdsB', `${ACC}support/ten-04/dev-ids-b.json`, 'dev-ids-b.json (C-2)'],
    ];
    const got = await inTurn(cases, ([key]) => choose({ trigger: shortByHand(only(key)) }));
    cases.forEach(([, file, what], i) => expectFull(got[i]!, what, file));
  });

  test('AC-4c Every full-run case chooses full and names the reason: no run that counts, GitHub does not answer, git does not answer', async () => {
    const [none, broken, noGit, notRange] = await inTurn<Ask, Chosen>([
      { runs: [droppedRun(sha('m5'), 4)] },
      { runs: [good()], broken: true },
      { trigger: shortByHand(`${'0'.repeat(39)}1..${'0'.repeat(39)}2`), runs: [good()] },
      { trigger: shortByHand('last week'), runs: [good()] },
    ], (ask) => choose(ask));
    expectFull(none!, 'no earlier run counts', /\bno\b.*\brun\b/i);
    expectFull(broken!, 'GitHub answers 500', /GitHub/i);
    expectFull(noGit!, 'a range git does not know', /\bgit\b/i);
    expectFull(notRange!, 'a range that is not from..to', /range|\bgit\b/i);
  });

  test('AC-4d What is linked, and how: by merge over all of develop, support files by who reads them, ignored files not at all', async () => {
    const cases: [string, string[], string][] = [
      ['specOnly', ['spc-01'], 'a changed spec picks itself'],
      ['linked', ['lnk-01', 'lnk-02'], 'an app file picks the specs of every merge that touched it, also when they came in separate commits of one branch'],
      ['selfLinked', ['new-01'], 'a new file and its spec in the merge itself'],
      ['viaSupportTest', ['sup-01'], 'a spec whose dev test is written in a support file has a dev test (L-1)'],
      ['appPicture', ['pic-01'], "a picture of the app itself is linked like any file (C-3)"],
      ['ignored', [], "rule 7's ignored files pick nothing and force nothing"],
      ['sharedSupport', ['imp-01', 'imp-02'], 'a support file picks who imports it, directly or through another file'],
      ['lazySupport', ['imp-03'], 'also with import() of an .mjs'],
      ['dataSupport', ['dat-01'], 'a data file picks who imports a file of its folder'],
      ['pictureSupport', ['dat-01'], 'a picture among the support files is a support file (C-3)'],
      ['namedSupport', ['pth-01', 'pth-02', 'pth-03'], 'a support file picks who names its path, directly or through an imported file (C-2)'],
      ['noDevSupport', [], 'a support file only specs with no dev test read adds nothing (T-474.3)'],
      ['goneSupport', [], 'a support file that is gone and that nothing read'],
      ['goneSpec', [], 'a spec that is gone is not passed on'],
    ];
    const got = await inTurn(cases, ([key]) => choose({ trigger: shortByHand(only(key)) }));
    cases.forEach(([, ids, what], i) => expectShort(got[i]!, what, ids));
  });

  test('AC-5 With the switch off a push runs everything and the summary shows what it would have chosen; "short" by hand is short whatever the switch says', async () => {
    for (const v of switchValues()) expect.soft(v, 'the switch is one plain value').toMatch(/^(true|false)$/);
    expect(switchValues().length, 'and it is written once').toBe(1);

    const list = [mergeRun(sha('m4'), 4)];
    const [off, offFull, hand] = await inTurn<Ask, Chosen>([{ switchTo: 'false', runs: list }, { switchTo: 'false', runs: [] }, { switchTo: 'false', trigger: shortByHand(), runs: list }], (ask) => choose(ask));
    expectFull(off!, 'switch off', /switch/i);
    expect.soft(off!.said.would, 'the choice it would have made').toMatch(/^short\b/i);
    expect.soft(off!.said.run?.filter((f) => MAIN_RUN.includes(f)), 'the files it would have run').toEqual(withAlways('mrg-05', 'mrg-06'));
    expect.soft(off!.said.range, 'and the range').toContain(sha('m4').slice(0, 7));
    expectFull(offFull!, 'switch off, no run counts', /switch/i);
    expect.soft(offFull!.said.would, 'it would have run everything, and why').toMatch(/^full, because \S+/i);
    expectShort(hand!, 'by hand with "short", switch off (C-1)', ['mrg-05', 'mrg-06']);
    // nothing on the pull request may say the run was short when it was not (OPS-02 AC-2's line)
    const newApp = (await off!.comment(MAIN_RUN)).split('\n').find((l) => l.startsWith('- New app: '));
    expect.soft(newApp, 'the comment of a full run is unchanged').toMatch(/^- New app: every test that needs pepla-dev \(.+\), desktop width after a merge, both widths nightly\.$/);
  });

  test('AC-6 Both halves get exactly the chosen files, as acceptance/<name>.spec.ts; empty means all; the rest of the command and the split-off steps stay', async () => {
    const { steps } = testJob();
    const at = places(steps);
    expect(at.halves.length, 'the main run is two halves').toBe(2);
    expect(at.chooser.length, 'one step before the first half runs the chooser').toBe(1);
    const [short, full] = await inTurn<Ask, Chosen>([{ trigger: shortByHand(only('prefix')) }, { trigger: TRIGGERS.nightly }], (ask) => choose(ask));
    expectShort(short!, 'rec-02 without ask-rec-02 (S-2)', ['rec-02']);
    expectFull(full!, 'the nightly');
    for (const [what, c] of [['short', short!], ['full', full!]] as const) {
      expect.soft(c.halves.map((h) => h.shard), `${what}: the two halves`).toEqual(['1/2', '2/2']);
      expect.soft(c.halves[1]!.filters, `${what}: both halves get the same files`).toEqual(c.halves[0]!.filters);
      expect.soft(c.halves.map((h) => h.projects), `${what}: the widths`).toEqual(what === 'short' ? [['desktop-1280'], ['desktop-1280']] : [['desktop-1280', 'phone-390'], ['desktop-1280', 'phone-390']]);
      for (const h of c.halves) {
        expect.soft(h.invert, `${what}: the split-off tests are still left out`).toMatch(/company B walk on pepla-dev.*AC-10 The test logins on pepla-dev/);
        expect.soft(h.invert, `${what}: the same in both halves and on every run`).toBe(full!.halves[0]!.invert);
      }
    }
    for (const f of short!.halves.flatMap((h) => h.filters)) expect.soft(f, 'a filter names one file from its folder on').toMatch(/^acceptance\/[\w.-]+\.spec\.ts$/);
    const filters = short!.halves[0]!.filters;
    expect.soft(new Set(filters).size, 'no file twice').toBe(filters.length);

    const plain = await splitOffCalls({}, TRIGGERS.merge);
    expect.soft(plain.length, 'the split-off steps are there').toBeGreaterThanOrEqual(3);
    expect.soft(plain.filter((c) => c.length < 2), 'each of them runs').toEqual([]);
    expect.soft(await splitOffCalls(short!.env, TRIGGERS.merge), 'and gets the same command after a short choice').toEqual(plain);

    // a red journey of the old app earlier in the job does not take the choice away
    const ctx = { trigger: TRIGGERS.merge, status: 'failure', env: {}, steps: {}, sha: '', before: '', runId: 1, attempt: 1, tmp: '', workspace: '', api: '' } satisfies Ctx;
    expect.soft(runs(steps[at.chooser[0]!]!, ctx), 'the choosing step runs after a failed step').toBe(true);
    for (const i of at.halves) expect.soft(runs(steps[i]!, ctx), 'so do the halves').toBe(true);
  });

  test('AC-6 The always-run list is in every short run, and every name on it is a spec file of the app', async () => {
    const c = await choose({ trigger: shortByHand(only('ignored')) });
    expectShort(c, 'nothing to choose', []);
    expect.soft(ALWAYS.filter((id) => !existsSync(join(REPO, ACC, `${id}.spec.ts`))), 'names with no spec file').toEqual([]);
  });

  test('AC-7 A run counts only when it is one of the three workflows, on develop in this repository, on an ancestor, deployed before its test job began, and recorded', async () => {
    const s = { m4: sha('m4'), m5: sha('m5'), m6: sha('m6'), side: sha('side') };
    const nightly = (from: string, more: Partial<FakeRun> = {}): FakeRun => ({ file: NIGHTLY_YML, sha: s.m4, event: 'schedule', created: '04:00', jobs: [tested(NIGHTLY_YML, from, '05:30', { sha: s.m4, trigger: TRIGGERS.nightly })], ...more });
    /** A Deploy Lambdas run of `at` that only deployed (its own test job was cut off before it recorded anything). */
    const deployOnly = (at: string, to: string, conclusion = 'success'): FakeRun => ({ file: DEPLOY_YML, sha: at, created: '04:01', conclusion: 'cancelled', jobs: [deploy('04:20', to, conclusion), tested(DEPLOY_YML, '05:40', '05:45', null, 'cancelled')] });
    const not: [string, FakeRun[]][] = [
      ['on another branch', [mergeRun(s.m4, 4, { file: APP_YML, branch: 'fix/something', event: 'workflow_dispatch' }), deployOnly(s.m4, '04:05')]],
      ['from a fork whose branch is also called develop', [mergeRun(s.m4, 4, { head: 'someone/hr-portal', event: 'pull_request' })]],
      ['on a commit that is not in the history being tested', [mergeRun(s.side, 4)]],
      ['of another workflow', [mergeRun(s.m4, 4, { file: '.github/workflows/pepla-web.yml' })]],
      ['the nightly, started before its commit was deployed', [nightly('04:24'), deployOnly(s.m4, '04:28')]],
      ['the nightly, on a commit whose deploy failed', [nightly('04:40'), deployOnly(s.m4, '04:28', 'failure')]],
      ['the nightly, on a commit nobody deployed (a later one was)', [nightly('04:40'), deployOnly(s.m5, '04:28')]],
      ['this run itself, in an earlier attempt', [mergeRun(s.m6, 6, { id: 9000, status: 'in_progress' })]],
      ['a run that is still testing', [{ ...mergeRun(s.m5, 5), status: 'in_progress', jobs: [deploy('05:05', '05:08'), { name: 'E2E on pepla-dev / App E2E on pepla-dev', status: 'in_progress', from: '05:10' }] }]],
      ['a run that is waiting for pepla-dev', [{ ...mergeRun(s.m5, 5), status: 'in_progress', jobs: [deploy('05:05', '05:08'), { name: 'E2E on pepla-dev / App E2E on pepla-dev', status: 'queued' }] }]],
      ['a run that recorded nothing', [{ ...mergeRun(s.m5, 5), jobs: [deploy('05:05', '05:08'), tested(DEPLOY_YML, '05:10', '05:55', null)] }]],
    ];
    const counts: [string, FakeRun[], string[]][] = [
      ['the nightly, when its test job began after the deploy in another run', [nightly('04:40'), deployOnly(s.m4, '04:28')], ['mrg-05', 'mrg-06']],
      ['a run by hand on develop, after the deploy', [mergeRun(s.m4, 4, { conclusion: 'cancelled', jobs: [deploy('04:05', '04:08')] }), { file: APP_YML, sha: s.m4, event: 'workflow_dispatch', created: '05:00', jobs: [tested(APP_YML, '05:01', '05:50', { sha: s.m4, trigger: TRIGGERS.byHand })] }], ['mrg-05', 'mrg-06']],
      ['a run that was cut off after both halves were recorded', [mergeRun(s.m5, 5, { conclusion: 'cancelled', jobs: [deploy('05:05', '05:08'), tested(DEPLOY_YML, '05:10', '05:55', { sha: s.m5 }, 'cancelled')] })], ['mrg-06']],
    ];
    const got = await inTurn([...not.map(([, l]) => l), ...counts.map(([, l]) => l)], (list) => choose({ runs: [good(), ...list], ...(list.some((r) => r.id === 9000) ? { attempt: 2 } : {}) }));
    not.forEach(([what], i) => expectShort(got[i]!, `does not count: ${what}`, ['mrg-03', 'mrg-04', 'mrg-05', 'mrg-06']));
    counts.forEach(([what, , ids], i) => expectShort(got[not.length + i]!, `counts: ${what}`, ids));
  });

  test('AC-8 The record: a half is finished only by its own result and its own report; a by-hand range does not count; the line holds names only', async () => {
    const m4 = sha('m4');
    const ok = { outcome: 'success' as const, report: {} };
    const red = { outcome: 'failure' as const, report: { failed: ['cry-01'] } };
    const cases: [string, Parameters<typeof record>[0], boolean][] = [
      ['the first half was cut off', { sha: m4, first: { outcome: 'cancelled', report: {} } }, false],
      ['the second half did not run', { sha: m4, second: { outcome: 'skipped', report: null } }, false],
      ['the second half was cut off after a report', { sha: m4, second: { outcome: 'cancelled', report: {} } }, false],
      ['the first half left no report', { sha: m4, first: { outcome: 'failure', report: null }, second: ok }, false],
      ['the second half left no report (the joined one looks whole)', { sha: m4, first: ok, second: { outcome: 'failure', report: null } }, false],
      ['the first half has a run-level error', { sha: m4, first: { outcome: 'failure', report: { errors: ['a spec file could not be read'] } } }, false],
      ['the second half has a run-level error', { sha: m4, second: { outcome: 'failure', report: { errors: ['a spec file could not be read'] } } }, false],
      ['by hand with a range', { sha: m4, trigger: shortByHand(only('specOnly')) }, false],
      ['both halves red but finished', { sha: m4, first: red, second: red }, true],
      ['by hand with "short" and no range', { sha: m4, trigger: shortByHand() }, true],
    ];
    const got = await inTurn(cases, ([, rec]) => choose({ runs: [good(), mergeRun(m4, 4, {}, rec)] }));
    cases.forEach(([what, , counted], i) => {
      const back = i === 8 ? ['cry-01'] : [];
      expectShort(got[i]!, `${what}: ${counted ? 'counts' : 'does not count'}`, counted ? ['mrg-05', 'mrg-06', ...back] : ['mrg-03', 'mrg-04', 'mrg-05', 'mrg-06']);
    });

    const line = await record({ sha: m4, first: { outcome: 'failure', report: { failed: ['cry-01'], passed: ['oth-01'], flaky: ['oth-02'] } }, second: { outcome: 'failure', report: { failed: ['cry-02'] } } });
    expect.soft(line.json.commit, 'the commit').toBe(m4);
    expect.soft(line.json.counts, 'counts').toBe(true);
    const text = JSON.stringify(line.json);
    for (const id of ['cry-01', 'cry-02']) expect.soft(text, `the failed spec ${id}`).toContain(id);
    for (const id of ['oth-01', 'oth-02']) expect.soft(text, `not the passed spec ${id}`).not.toContain(id);
    for (const word of [SECRET_WORDS, 'thandi', 'Tendai', '@', 'AC-1']) expect.soft(line.out, `nothing from a test's title or error is printed: ${word}`).not.toContain(word);
    expect.soft((await record({ sha: m4, trigger: shortByHand(only('specOnly')) })).json.counts, 'counts is false for a range by hand').toBe(false);

    // where it sits: after both halves, before the join, also when a half was red, and with no new upload (nh-398 AC-11 holds the count)
    const { steps, job } = testJob();
    const between = places(steps).between;
    const ctx = { trigger: TRIGGERS.merge, status: 'failure', env: {}, steps: {}, sha: '', before: '', runId: 1, attempt: 1, tmp: '', workspace: '', api: '' } satisfies Ctx;
    expect.soft(between.filter((s) => s.run).every((s) => runs(s, ctx)), 'it runs when the second half was red').toBe(true);
    expect.soft(between.filter((s) => s.uses).map((s) => s.uses), 'nothing is uploaded or downloaded there').toEqual([]);
    expect.soft(job.permissions?.['actions'], 'the job may read earlier runs, and no more').toBe('read');
  });

  test('AC-8 What was typed on the by-hand form reaches the scripts as a value, never as part of a script', () => {
    const { steps } = testJob();
    const typed = /\b(inputs|github\.event\.inputs)\.range\b/;
    expect.soft(steps.some((s) => Object.values(s.env ?? {}).some((v) => typed.test(String(v)))), 'the range reaches a step as a value').toBe(true);
    for (const s of steps) expect.soft(/\$\{\{[^}]*\b(inputs|github\.event\.inputs)\.range\b/.test(`${s.run ?? ''}${String(s.with?.['script'] ?? '')}`), `${s.name}: no by-hand range inside the script`).toBe(false);
  });

  test('AC-9 (its workflow half) By hand with "short" is desktop width and can use the web address; without it both widths, as before', () => {
    const { job, steps } = testJob();
    const ctx = (trigger: Ctx['trigger']): Ctx => ({ trigger, status: 'success', env: { WEB_ADDRESS: 'https://web.example' }, steps: {}, sha: '', before: '', runId: 1, attempt: 1, tmp: '', workspace: '', api: '' });
    const width = (trigger: Ctx['trigger']): string[] => [...String(job.env?.['PW_PROJECT'] ?? '').matchAll(/\$\{\{([\s\S]*?)\}\}/g)].flatMap((m) => [...String(evaluate(m[1]!, ctx(trigger))).matchAll(/--project=(\S+)/g)].map((x) => x[1]!));
    expect.soft(width(shortByHand()), 'short by hand').toEqual(['desktop-1280']);
    for (const t of [TRIGGERS.byHand, TRIGGERS.nightly, TRIGGERS.nightlyByHand, TRIGGERS.monday]) expect.soft(width(t), `${t.workflow}, ${t.event}`).toEqual(['desktop-1280', 'phone-390']);
    for (const t of [TRIGGERS.merge, TRIGGERS.mergeAlone]) expect.soft(width(t), 'a merge').toEqual(['desktop-1280']);
    for (const i of places(steps).halves) {
      const address = (t: Ctx['trigger']) => evaluate(/\$\{\{([\s\S]*)\}\}/.exec(String(steps[i]!.env?.['E2E_BASE_URL']))![1]!, ctx(t));
      expect.soft(address(shortByHand()), 'the web address, when it is ticked').toBe('https://web.example');
      expect.soft(String(address(TRIGGERS.byHand)), 'its own server, when it is not').toMatch(/^http:\/\/127\.0\.0\.1/);
    }
  });

  test('The run summary and the comment say what ran: the range, the files that really run, the files left out, and that the rest run nightly', async () => {
    const c = await choose({ runs: [mergeRun(sha('m4'), 4)] });
    const ran = withAlways('mrg-05', 'mrg-06');
    expectShort(c, 'a short merge run', ['mrg-05', 'mrg-06']);
    expect.soft(c.said.run, 'the files run, without always-run names that have no dev test in the main run (S-3)').toEqual(ran);
    expect.soft(c.said.runCount, 'and their number').toBe(ran.length);
    expect.soft(c.said.leftOut, 'the files left out').toEqual(MAIN_RUN.filter((f) => !ran.includes(f)));
    const newApp = (await c.comment(ran)).split('\n').find((l) => l.startsWith('- New app: ')) ?? '';
    expect.soft(newApp, 'the comment says how many dev spec files ran').toMatch(new RegExp(`\\b${ran.length}\\b`));
    expect.soft(newApp, 'and that the rest run nightly').toMatch(/rest.*night/i);
    expect.soft(newApp, 'and does not say that every test ran').not.toMatch(/every test/i);
  });
});
