import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { developBase } from './support/ask-rec-02.1/world';
import {
  BAD_PART, GLOBAL_HAIKU, OWN_SPEC, REPO, SMART_NOW, SMART_WAS, aiChat, globalLines, hasAt, invokeProblems, modelIds, roleInvokeLines, settings, tfAt, tfHere,
} from './support/nh-450/models';

/**
 * NH-450 · Ask Batsi on dev says "I could not answer" to look-up questions: the bigger model name is wrong (amber, standard lane, small).
 * Lock acceptance-lock/nh-450 (one commit with the child locks int-ui-07.6 and nh-306.2). Spec: onboarding-cards/specs/NH-450.md (spec
 * check rounds 1 and 2 passed). What the tests take where the spec is silent: cards/nh-450.md (T-450.1 up).
 *
 * The build is one line in talent-flow-infra/talent-flow-lambdas.tf: the talentFlowAiChat function's BEDROCK_MODEL_SMART points at the
 * global Haiku id (local.tf_model_fast_global), as its BEDROCK_MODEL_FAST and the Onboarding chat already do, plus the prod plan check's
 * allowance for that one change (T-450.3). Every test reads files or runs the repo's own checks: nothing runs Terraform, calls AWS, Bedrock
 * or any AI service. They run once, at 1280, before merge. AC-4 (a look-up question answered on dev) is judged after merge by a read of
 * the talentFlowAiChat log, not by a test here (spec AC-4).
 *
 * Expected red before the build: both AC-1 tests and AC-2. Planned green on develop (guards): AC-3 and its own-pull-request half.
 */
test.beforeEach(({}, ti) => {
  test.skip(ON_DEV, 'No-backend run only: it reads files.');
  test.skip(ti.project.name !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
});

const base = () => developBase();
/** True while this lock's own spec is not on develop yet, i.e. on the pull request that brings NH-450 in. */
const ownPullRequest = (b: string) => !hasAt(b, OWN_SPEC);

// ================================================================ AC-1
test.describe('NH-450 the bigger model setting names a model that exists', () => {
  test('AC-1 The talentFlowAiChat function\'s BEDROCK_MODEL_SMART and BEDROCK_MODEL_FAST both resolve to global.anthropic.claude-haiku-4-5-20251001-v1:0, BEDROCK_MODEL_SMART by reference to a local', () => {
    expect(aiChat().length, 'exactly one aws_lambda_function "ai_chat" (talentFlowAiChat) in talent-flow-infra').toBe(1);
    const s = settings();
    for (const key of ['BEDROCK_MODEL_FAST', 'BEDROCK_MODEL_SMART']) {
      expect.soft(s.get(key)?.values, `${key} resolves to the global Haiku id (it is "${s.get(key)?.raw ?? '(not set)'}")`).toEqual([GLOBAL_HAIKU]);
    }
    // T-450.1: the setting names a local, as BEDROCK_MODEL_FAST and the Onboarding settings do; a quoted id would be a second copy of the name.
    expect.soft(s.get('BEDROCK_MODEL_SMART')?.raw ?? '', 'BEDROCK_MODEL_SMART is a reference (local.<name>), not a quoted id').toMatch(/^local\.\w+$/);
  });

  test('AC-1 The prod plan check (scripts/ci/check-lambda-settings.py plan) lets exactly this change through: talentFlowAiChat\'s BEDROCK_MODEL_SMART to the global Haiku id passes, to any other id fails, and no other function or setting gains a way through', () => {
    const fn = (name: string, before: Record<string, string>, after: Record<string, string>) => ({
      address: `aws_lambda_function.${name}`, type: 'aws_lambda_function',
      change: { actions: ['update'], before: { function_name: name, environment: [{ variables: before }] }, after: { function_name: name, environment: [{ variables: after }] }, after_unknown: {} },
    });
    const PROD_FAST = 'us.anthropic.claude-haiku-4-5-20251001-v1:0';
    const PROD_SMART = 'us.anthropic.claude-sonnet-4-5-20251001-v1:0';
    const dir = mkdtempSync(join(tmpdir(), 'nh-450-plan-'));
    const run = (changes: object[]) => {
      const p = join(dir, `plan-${Math.random().toString(36).slice(2)}.json`);
      writeFileSync(p, JSON.stringify({ format_version: '1.2', resource_changes: changes }));
      const r = spawnSync('python3', ['-B', join(REPO, 'scripts', 'ci', 'check-lambda-settings.py'), 'plan', p], { cwd: REPO, encoding: 'utf8' });
      return { status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
    };
    try {
      const only = run([fn('ai_chat', { BEDROCK_MODEL_FAST: GLOBAL_HAIKU, BEDROCK_MODEL_SMART: PROD_SMART, OTHER: 'x' }, { BEDROCK_MODEL_FAST: GLOBAL_HAIKU, BEDROCK_MODEL_SMART: GLOBAL_HAIKU, OTHER: 'x' })]);
      expect.soft(only.status, `ai_chat BEDROCK_MODEL_SMART from the made-up Sonnet name to the global Haiku id passes:\n${only.out.slice(-600)}`).toBe(0);
      // Prod has neither change yet (last release 13 Nov): both move in the same plan.
      const both = run([fn('ai_chat', { BEDROCK_MODEL_FAST: PROD_FAST, BEDROCK_MODEL_SMART: PROD_SMART }, { BEDROCK_MODEL_FAST: GLOBAL_HAIKU, BEDROCK_MODEL_SMART: GLOBAL_HAIKU })]);
      expect.soft(both.status, `with BEDROCK_MODEL_FAST moving in the same plan (prod today) it still passes:\n${both.out.slice(-600)}`).toBe(0);
      for (const other of ['global.anthropic.claude-sonnet-4-5-20250929-v1:0', 'us.anthropic.claude-haiku-4-5-20251001-v1:0', `${GLOBAL_HAIKU} `]) {
        const r = run([fn('ai_chat', { BEDROCK_MODEL_SMART: PROD_SMART }, { BEDROCK_MODEL_SMART: other })]);
        expect.soft([r.status, /BEDROCK_MODEL_SMART would change/.test(r.out)], `ai_chat BEDROCK_MODEL_SMART to "${other}" still fails`).toEqual([1, true]);
        expect.soft(r.out.includes(other.trim()), 'the check prints setting names, never a value').toBe(false);
      }
      for (const [name, key] of [['naleko_ai_chat', 'BEDROCK_MODEL_SMART'], ['ai_chat', 'ONBOARDING_MODEL_SMART'], ['ai_chat', 'BEDROCK_MODEL_ID']] as const) {
        const r = run([fn(name, { [key]: PROD_SMART }, { [key]: GLOBAL_HAIKU })]);
        expect.soft([r.status, new RegExp(`${key} would change`).test(r.out)], `${name} ${key} to the global Haiku id still fails (the allowance is for one function and one setting)`).toEqual([1, true]);
      }
      const back = run([fn('ai_chat', { BEDROCK_MODEL_SMART: PROD_SMART }, {})]);
      expect.soft([back.status, /BEDROCK_MODEL_SMART would be removed/.test(back.out)], 'removing BEDROCK_MODEL_SMART still fails').toEqual([1, true]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // ================================================================ AC-2
  test('AC-2 Neither BEDROCK_MODEL_SMART nor BEDROCK_MODEL_FAST of the function resolves to an id containing claude-sonnet-4-5-20251001 (a name that does not exist), nor does any other setting of it', () => {
    expect(aiChat().length, 'exactly one aws_lambda_function "ai_chat" in talent-flow-infra').toBe(1);
    const s = settings();
    for (const key of ['BEDROCK_MODEL_FAST', 'BEDROCK_MODEL_SMART']) {
      expect.soft(s.has(key), `${key} is still set (the code reads it)`).toBe(true);
      expect.soft((s.get(key)?.values ?? []).filter((v) => v.includes(BAD_PART)), `${key} names no id with ${BAD_PART}`).toEqual([]);
    }
    // T-450.2: no other setting of the function carries the made-up name either (aliases, a new key).
    const named = [...s].filter(([, v]) => v.values.some((x) => x.includes(BAD_PART)) || v.raw.includes(BAD_PART)).map(([k]) => k);
    expect.soft(named, `no setting of talentFlowAiChat resolves to an id with ${BAD_PART}`).toEqual([]);
  });

  // ================================================================ AC-3
  test('AC-3 Every Bedrock model id the function\'s settings name is one its role may invoke (a global id needs its three profile lines on the role); the three global Haiku lines are there', () => {
    const ids = modelIds();
    const keys = ids.map((x) => x.key);
    expect.soft(keys, 'BEDROCK_MODEL_FAST names a model id').toContain('BEDROCK_MODEL_FAST');
    expect.soft(keys, 'BEDROCK_MODEL_SMART names a model id').toContain('BEDROCK_MODEL_SMART');
    const lines = roleInvokeLines();
    expect.soft(globalLines(GLOBAL_HAIKU).filter((l) => !lines.includes(l)), 'the role holds the three global Haiku InvokeModel lines').toEqual([]);
    for (const { key, id } of ids) expect.soft(invokeProblems(id, lines), `${key} (${id}): the role may invoke it`).toEqual([]);
  });

  test('AC-3 On the pull request that brings NH-450 in: no IAM, Lambda code or other Terraform moves (D-450.1: tf_model_smart and its permission line stay), and the permission check passes with develop\'s "functions read:" line', () => {
    const b = base();
    expect(b, 'develop is known').not.toBe('');
    test.skip(!ownPullRequest(b), 'Only on the pull request that brings NH-450 in; later cards are judged by their own locks.');
    // Files: no Lambda code, page, API, bootstrap or infra/ change.
    const changed = execFileSync('git', ['diff', '--name-only', '--no-renames', b, '--', '.'], { cwd: REPO, encoding: 'utf8' }).split('\n').filter(Boolean);
    expect.soft(changed.filter((f) => /^(lambda|pepla-web\/src|api|bootstrap|infra)\//.test(f)), 'no file under lambda/, pepla-web/src/, api/, bootstrap/ or infra/ changes').toEqual([]);
    // Terraform: comments aside, the only change in both stacks is BEDROCK_MODEL_SMART's value, from local.tf_model_smart to local.tf_model_fast_global.
    const was = tfAt(b);
    const now = tfHere();
    const moved = [...new Set([...Object.keys(was), ...Object.keys(now)])].filter((f) => was[f] !== now[f]).sort();
    const f = 'talent-flow-infra/talent-flow-lambdas.tf';
    expect.soft(moved.filter((x) => x !== f), 'no Terraform file but talent-flow-infra/talent-flow-lambdas.tf changes (comments aside)').toEqual([]);
    if (moved.includes(f)) {
      const from = `BEDROCK_MODEL_SMART=${SMART_WAS}`;
      const to = `BEDROCK_MODEL_SMART=${SMART_NOW}`;
      expect.soft((now[f] ?? '').split(to).length - 1, `the file holds "${to}" once`).toBe(1);
      expect.soft((now[f] ?? '').replace(to, from), 'with that one value put back, the file is as on develop (no other setting, role, timeout or function moves)').toBe(was[f]);
    }
    // The permission check.
    const check = (cwd: string) => {
      try { return { status: 0, out: execFileSync('python3', [join(cwd, 'scripts', 'ci', 'check-permissions.py'), '--mode', 'enforce', '--base-ref', b], { cwd, encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 }) }; } catch (e) {
        const x = e as { status?: number; stdout?: string; stderr?: string };
        return { status: x.status ?? 1, out: `${x.stdout ?? ''}${x.stderr ?? ''}` };
      }
    };
    const line = (s: string) => s.split('\n').find((x) => x.startsWith('functions read:')) ?? '(no line)';
    const mine = check(REPO);
    expect.soft(mine.status, `scripts/ci/check-permissions.py --mode enforce passes:\n${mine.out.slice(-1200)}`).toBe(0);
    const dir = mkdtempSync(join(tmpdir(), 'nh-450-base-'));
    try {
      execFileSync('git', ['worktree', 'add', '--detach', '--quiet', dir, b], { cwd: REPO, stdio: 'pipe' });
      expect.soft(line(mine.out), 'the "functions read:" line equals develop\'s (no AWS call or permission moves)').toEqual(line(check(dir).out));
    } finally {
      try { execFileSync('git', ['worktree', 'remove', '--force', dir], { cwd: REPO, stdio: 'pipe' }); } catch { rmSync(dir, { recursive: true, force: true }); }
    }
  });
});
