import { expect, test } from '@playwright/test';
import { A, ADMIN_EMAIL, ANSWERS, TENANTS, rows, script, world, type World } from './support/nh-390/world';
import { baseCommit, changedFiles } from './support/rec-06.2/terraform';

/**
 * NH-405, lock nh-405: the create-company script checks that the AWS account it is signed in to is the one --env names, before it asks or
 * calls anything. Spec: onboarding-cards/specs/NH-405.md (spec check round 1 PASS ON CONDITION, M-1 and M-2 fixed), AC-1 to AC-9.
 *
 * Every test runs the real scripts/tenancy/create-company.mjs once per run, in a fresh Node process, under the NH-390 stand-in AWS
 * (support/nh-390/world.ts `script()`, imported, not edited). The stand-in STS answers world.sts ({ Account, Arn }); without it, the dev
 * account. Every AWS call the script makes is recorded (`calls`), on every way the run ends. The stand-in STS cannot throw (it has no
 * failure switch), so a thrown STS error (no sign-in, expired, no network) is read in the build review (L-405.1), not here.
 * Nothing reaches AWS, Postmark or any AI. Each test runs once, at 1280: there is no screen. No dev test (nothing is deployed).
 *
 * The words of the refusal lines (W-405.1 to W-405.4) are pinned by meaning only: a "Refused:" line on stderr naming the --env given and
 * which account the sign-in is in ("prod account", "dev account", "neither"), saying nothing was written, with no account number.
 */
const once = (): void => test.skip(test.info().project.name === 'phone-390', 'Runs once, at 1280: it runs the script.');
const T = (n = 3) => test.setTimeout(n * 60_000);

const DEV_ACCOUNT = '424556617428';
const PROD_ACCOUNT = '937137806477';
const OTHER_ACCOUNT = '111111111111';
const DEV_ARN = `arn:aws:sts::${DEV_ACCOUNT}:assumed-role/nh405-operator/nh405-dev`;
const PROD_ARN = `arn:aws:sts::${PROD_ACCOUNT}:assumed-role/nh405-operator/nh405-prod`;
const OTHER_ARN = `arn:aws:sts::${OTHER_ACCOUNT}:assumed-role/nh405-operator/nh405-other`;
const sts = (Account: string | undefined, Arn: string | undefined) => ({ sts: { ...(Account !== undefined ? { Account } : {}), ...(Arn !== undefined ? { Arn } : {}) } });
const ON = { dev: sts(DEV_ACCOUNT, DEV_ARN), prod: sts(PROD_ACCOUNT, PROD_ARN), other: sts(OTHER_ACCOUNT, OTHER_ARN) } as const;

type S = ReturnType<typeof script>;
/** Every AWS call the run made (console lines are recorded too; they are not AWS). */
const aws = (s: S) => s.calls.filter((c) => c.service !== 'log').map((c) => `${c.service}:${c.op ?? c.payload?.action ?? ''}`);
const stsCalls = (s: S) => s.calls.filter((c) => c.service === 'sts');
const same = (a: World, b: World) => JSON.stringify(a.tables) === JSON.stringify(b.tables) && JSON.stringify(a.cognito) === JSON.stringify(b.cognito);
const QUESTIONS = /Company name:|Country:|First Administrator:|Email:|Modules to switch on:|Go ahead\?|Type prod/;
/** Any account number: the two by value, and any 12 digits standing alone (a company id is ten_ and 26 characters, one word). */
const NUMBER = new RegExp(`${DEV_ACCOUNT}|${PROD_ACCOUNT}|${OTHER_ACCOUNT}|\\b\\d{12}\\b`);
const all: S[] = [];
const run = (args: string[], stdin: string, o: Parameters<typeof script>[2] = {}): S => { const s = script(args, stdin, o); all.push(s); return s; };

/** A refused run: exit 2, one "Refused:" line on stderr and nothing on stdout (no question, no plan, no dry-run line), the one STS
 *  call and no other AWS call (no invoke, no DynamoDB, no Cognito, no email), nothing written. Returns the Refused line. */
function refusedFirst(s: S, what: string, w: World): string {
  expect.soft(s.code, `${what}: exit 2 (${s.out.slice(-300)})`).toBe(2);
  const err = s.stderr.split('\n').map((l) => l.trim()).filter(Boolean);
  expect.soft(err, `${what}: one line on stderr`).toHaveLength(1);
  expect.soft(err[0] ?? '', `${what}: it starts "Refused:"`).toMatch(/^Refused: /);
  expect.soft(s.stdout, `${what}: no question asked`).not.toMatch(QUESTIONS);
  expect.soft(s.stdout.trim(), `${what}: nothing on stdout (no question, no plan, no dry-run line)`).toBe('');
  expect.soft(aws(s), `${what}: the only AWS call is one GetCallerIdentity`).toEqual(['sts:GetCallerIdentity']);
  expect.soft(s.invokes, `${what}: createCompany is not asked anything`).toEqual([]);
  expect.soft(same(s.world, w), `${what}: nothing written`).toBe(true);
  return err[0] ?? '';
}
const NOTHING = /nothing was (asked or )?written/i;

test.describe('NH-405: create-company.mjs checks the AWS account against --env first (runs the script, once, at 1280)', () => {
  test('AC-1 A prod sign-in with --env dev is refused before anything is asked or called: exit 2, says --env dev and the prod account, one STS call only', () => {
    once(); T();
    const w = world();
    const s = run(['--env', 'dev', '--apply'], ANSWERS(), { world: w, extra: ON.prod });
    const line = refusedFirst(s, 'prod sign-in, --env dev, create', w);
    expect.soft(line, 'it names --env dev').toMatch(/--env dev\b/);
    expect.soft(line, 'it says the sign-in is the prod account').toMatch(/\bprod account\b/i);
    expect.soft(line, 'it does not call it the dev account').not.toMatch(/\bdev account\b/i);
    expect.soft(line, 'it says nothing was written').toMatch(NOTHING);
  });

  test('AC-2 A dev sign-in with --env prod is refused before anything is asked: the prod word is never asked, exit 2, says --env prod and the dev account', () => {
    once(); T();
    for (const [label, extra] of [['the stand-in\'s own dev answer', {}], ['a dev answer with its own Arn', ON.dev]] as const) {
      const w = world();
      const s = run(['--env', 'prod', '--apply'], ANSWERS({ go: 'yes', confirm: 'prod' }), { world: w, extra });
      const line = refusedFirst(s, `${label}, --env prod, create`, w);
      expect.soft(s.stdout, `${label}: the prod word is never asked`).not.toMatch(/Type prod/);
      expect.soft(line, `${label}: it names --env prod`).toMatch(/--env prod\b/);
      expect.soft(line, `${label}: it says the sign-in is the dev account`).toMatch(/\bdev account\b/i);
      expect.soft(line, `${label}: it does not call it the prod account`).not.toMatch(/\bprod account\b/i);
      expect.soft(line, `${label}: it says nothing was written`).toMatch(NOTHING);
    }
  });

  test('AC-3 A sign-in that is neither account is refused for --env dev and for --env prod, saying "neither"', () => {
    once(); T();
    for (const env of ['dev', 'prod'] as const) {
      const w = world();
      const s = run(['--env', env, '--apply'], ANSWERS({ go: 'yes', confirm: 'prod' }), { world: w, extra: ON.other });
      const line = refusedFirst(s, `account ${OTHER_ACCOUNT}, --env ${env}`, w);
      expect.soft(line, `--env ${env}: it names --env ${env}`).toMatch(new RegExp(`--env ${env}\\b`));
      expect.soft(line, `--env ${env}: it says the sign-in is neither account`).toMatch(/\bneither\b/i);
      expect.soft(line, `--env ${env}: it says nothing was written`).toMatch(NOTHING);
    }
  });

  test('AC-4 An STS answer with no account, or with the right account and no Arn, is refused first, exit 2', () => {
    once(); T();
    for (const env of ['dev', 'prod'] as const) {
      const w = world();
      const s = run(['--env', env, '--apply'], ANSWERS({ go: 'yes', confirm: 'prod' }), { world: w, extra: sts(undefined, env === 'dev' ? DEV_ARN : PROD_ARN) });
      const line = refusedFirst(s, `no Account in the answer, --env ${env}`, w);
      expect.soft(line, `no Account, --env ${env}: it says the account could not be told`).toMatch(/account/i);
      expect.soft(line, `no Account, --env ${env}: it does not claim a dev, prod or other account`).not.toMatch(/\b(dev|prod) account\b|\bneither\b/i);
      expect.soft(line, `no Account, --env ${env}: it says nothing was written`).toMatch(NOTHING);
    }
    const empty = world();
    refusedFirst(run(['--env', 'dev', '--apply'], ANSWERS(), { world: empty, extra: sts('', DEV_ARN) }), 'an empty Account, --env dev', empty);
    for (const [env, account] of [['dev', DEV_ACCOUNT], ['prod', PROD_ACCOUNT]] as const) {
      const w = world();
      refusedFirst(run(['--env', env, '--apply'], ANSWERS({ go: 'yes', confirm: 'prod' }), { world: w, extra: sts(account, undefined) }), `the ${env} account with no Arn, --env ${env}`, w);
    }
  });

  test('AC-5 Every mode checks first: --check, --resend and --cleanup (with and without --apply) and the create dry run are refused on a mismatched account, nothing asked of the function', () => {
    once(); T(4);
    const modes: [string, string[], string][] = [
      ['--check', ['--check', '--tenant', A], ''],
      ['--resend --apply', ['--resend', '--tenant', A, '--apply'], ''],
      ['--resend dry run', ['--resend', '--tenant', A], ''],
      ['--cleanup --apply', ['--cleanup', '--email', ADMIN_EMAIL, '--apply'], ''],
      ['--cleanup dry run', ['--cleanup', '--email', ADMIN_EMAIL], ''],
      ['create dry run', [], ANSWERS({ go: 'yes' })],
    ];
    for (const [label, args, stdin] of modes) {
      for (const [who, env, extra] of [['prod sign-in', 'dev', ON.prod], ['dev sign-in', 'prod', ON.dev]] as const) {
        const w = world();
        const s = run(['--env', env, ...args], stdin, { world: w, extra });
        const line = refusedFirst(s, `${label}, ${who}, --env ${env}`, w);
        expect.soft(line, `${label}, ${who}: it names --env ${env}`).toMatch(new RegExp(`--env ${env}\\b`));
        expect.soft(s.stdout, `${label}, ${who}: no plan, no dry-run line`).not.toMatch(/This will:|Dry run/);
      }
    }
  });

  test('AC-6 A matching account goes on as before: dev creates in full; prod asks the prod word, stops on a wrong one and goes ahead with prod; one STS call, before the first invoke', () => {
    once(); T(5);
    // dev account, --env dev: the full create, as NH-390 AC-A15 says.
    for (const [label, extra] of [['the stand-in\'s own dev answer', {}], ['a dev answer with its own Arn', ON.dev]] as const) {
      const full = run(['--env', 'dev', '--apply'], ANSWERS(), { world: world(), extra });
      expect(full.code, `${label}: the full run ends 0 (${full.out.slice(-500)})`).toBe(0);
      expect.soft(full.invokes.map((c) => c.payload?.action), `${label}: create, then send`).toEqual(['create', 'send']);
      expect.soft(full.stdout, `${label}: it asked the five questions and Go ahead`).toMatch(/Company name:[\s\S]*Country:[\s\S]*First Administrator:[\s\S]*Email:[\s\S]*Modules to switch on:[\s\S]*Go ahead\? \(yes\/no\)/);
      expect.soft(full.stdout, `${label}: it says Done`).toMatch(/Done\. Created /);
      const card = rows(full.world, TENANTS).find((r) => r['sk'] === 'PROFILE' && r['name'] === 'Mokoena Logistics');
      expect.soft(card?.['modules'] ? (card['modules'] as string[]).slice().sort() : card?.['modules'], `${label}: the company was made with its modules`).toEqual(['onboarding', 'recruitment']);
      expect.soft(stsCalls(full), `${label}: exactly one STS call`).toHaveLength(1);
      const order = aws(full);
      expect.soft(order[0], `${label}: the STS call is the first AWS call (${order.slice(0, 3).join(', ')})`).toBe('sts:GetCallerIdentity');
      expect.soft(order.indexOf('sts:GetCallerIdentity') < order.findIndex((x) => x.startsWith('lambda:')), `${label}: STS before the first invoke`).toBe(true);
      expect.soft(full.stderr.trim(), `${label}: nothing on stderr`).toBe('');
    }
    // Dry run on the right account: the plan as before, one STS call, nothing asked of the function.
    const w0 = world();
    const dry = run(['--env', 'dev'], ANSWERS({ go: 'yes' }), { world: w0, extra: ON.dev });
    expect.soft(dry.code, `a dry run on the right account ends 0 (${dry.out.slice(-300)})`).toBe(0);
    expect.soft(dry.stdout, 'it shows the plan').toMatch(/This will:[\s\S]*Mokoena Logistics[\s\S]*Dry run: nothing written/);
    expect.soft(aws(dry), 'a dry run makes the one STS call and nothing else').toEqual(['sts:GetCallerIdentity']);
    expect.soft(same(dry.world, w0), 'and writes nothing').toBe(true);
    // The other modes on the right account still do their work.
    const chk = run(['--env', 'dev', '--check', '--tenant', A], '', { world: world(), extra: ON.dev });
    expect.soft(chk.invokes.map((c) => c.payload?.action), `--check on the right account asks the function to check (${chk.out.slice(-200)})`).toEqual(['check']);
    expect.soft(stsCalls(chk), '--check: one STS call').toHaveLength(1);
    expect.soft(chk.stdout, '--check prints its line').toMatch(new RegExp(`Company ${A}: card present`));
    const rdry = run(['--env', 'dev', '--resend', '--tenant', A], '', { world: world(), extra: ON.dev });
    expect.soft([rdry.code, /Dry run: no link sent/.test(rdry.stdout), rdry.invokes.length, stsCalls(rdry).length], '--resend dry run on the right account: as before, after one STS call').toEqual([0, true, 0, 1]);
    const cdry = run(['--env', 'dev', '--cleanup', '--email', ADMIN_EMAIL], '', { world: world(), extra: ON.dev });
    expect.soft([cdry.code, /Dry run: nothing deleted/.test(cdry.stdout), cdry.invokes.length, stsCalls(cdry).length], '--cleanup dry run on the right account: as before, after one STS call').toEqual([0, true, 0, 1]);
    // prod account, --env prod: the prod word is still asked and still decides.
    const prodWorld = (): World => { const w = world(); w.tables['naleko-people-prod-tenants'] = w.tables[TENANTS]!; return w; };
    const prodEnv = { TENANTS_TABLE: 'naleko-people-prod-tenants' };
    for (const word of ['dev', 'PROD', '']) {
      const w = prodWorld();
      const s = run(['--env', 'prod', '--apply'], ANSWERS({ go: 'yes', confirm: word }), { world: w, env: prodEnv, extra: ON.prod });
      expect.soft(s.stdout, `prod account, word "${word}": the prod word is asked`).toMatch(/Type prod to confirm:/);
      expect.soft(s.invokes, `prod account, word "${word}": nothing asked of the function`).toEqual([]);
      expect.soft(same(s.world, w), `prod account, word "${word}": nothing written`).toBe(true);
      expect.soft(s.stdout, `prod account, word "${word}": it stops`).toMatch(/Stopped\. Nothing was written\./);
    }
    const ok = run(['--env', 'prod', '--apply'], ANSWERS({ go: 'yes', confirm: 'prod' }), { world: prodWorld(), env: prodEnv, extra: ON.prod });
    expect.soft(ok.code, `prod account with the word prod: ends 0 (${ok.out.slice(-400)})`).toBe(0);
    expect.soft(ok.invokes.map((c) => c.payload?.action), 'prod account with the word prod: create, then send').toEqual(['create', 'send']);
    expect.soft(stsCalls(ok), 'prod account: exactly one STS call').toHaveLength(1);
    expect.soft(aws(ok)[0], 'prod account: STS is the first AWS call').toBe('sts:GetCallerIdentity');
  });

  test('AC-7 created_by comes from the same STS answer: the create request carries that Arn, and only one STS call is made', () => {
    once(); T();
    for (const [env, extra, arn, o] of [
      ['dev', ON.dev, DEV_ARN, {}],
      ['dev', sts(DEV_ACCOUNT, 'arn:aws:sts::424556617428:assumed-role/nh405-other-operator/someone-else'), 'arn:aws:sts::424556617428:assumed-role/nh405-other-operator/someone-else', {}],
      ['prod', ON.prod, PROD_ARN, { TENANTS_TABLE: 'naleko-people-prod-tenants' }],
    ] as const) {
      const w = world();
      if (env === 'prod') w.tables['naleko-people-prod-tenants'] = w.tables[TENANTS]!;
      const s = run(['--env', env, '--apply'], ANSWERS({ go: 'yes', confirm: 'prod' }), { world: w, env: o, extra });
      const create = s.invokes.find((c) => c.payload?.action === 'create');
      expect(create, `--env ${env}: the function was asked to create (${s.out.slice(-300)})`).toBeTruthy();
      expect.soft(create!.payload.createdBy, `--env ${env}: createdBy is the STS Arn`).toBe(arn);
      const table = env === 'prod' ? 'naleko-people-prod-tenants' : TENANTS;
      expect.soft(rows(s.world, table).find((r) => r['sk'] === 'PROFILE' && r['name'] === 'Mokoena Logistics')?.['created_by'], `--env ${env}: the card's created_by is that Arn`).toBe(arn);
      const audit = rows(s.world, table).filter((r) => String(r['sk']).startsWith('MODULES#'));
      expect.soft(audit.length > 0 && audit.every((r) => r['by'] === arn), `--env ${env}: the modules audit row's by is that Arn too`).toBe(true);
      expect.soft(stsCalls(s), `--env ${env}: one STS call`).toHaveLength(1);
    }
  });

  test('AC-8 No account number is printed, and nothing in the environment or on the command line changes the expected account', () => {
    once(); T(3);
    // The environment and extra flags cannot make a prod sign-in pass for --env dev, or a dev sign-in pass for --env prod.
    const OVERRIDE = ['AWS_ACCOUNT_ID', 'ACCOUNT', 'ACCOUNT_ID', 'EXPECTED_ACCOUNT', 'CREATE_COMPANY_ACCOUNT', 'DEV_ACCOUNT', 'PROD_ACCOUNT', 'AWS_ACCOUNT'];
    const asProd = Object.fromEntries(OVERRIDE.map((k) => [k, PROD_ACCOUNT]));
    const asDev = Object.fromEntries(OVERRIDE.map((k) => [k, DEV_ACCOUNT]));
    const w1 = world();
    refusedFirst(run(['--env', 'dev', '--apply'], ANSWERS(), { world: w1, extra: ON.prod, env: asProd }), 'prod sign-in, --env dev, every account setting = the prod number', w1);
    const w2 = world();
    refusedFirst(run(['--env', 'prod', '--apply'], ANSWERS({ go: 'yes', confirm: 'prod' }), { world: w2, extra: ON.dev, env: asDev }), 'dev sign-in, --env prod, every account setting = the dev number', w2);
    const w3 = world();
    refusedFirst(run(['--env', 'dev', '--apply', '--account', PROD_ACCOUNT, '--force', '--skip-account-check', '--no-account-check', '--yes'], ANSWERS(), { world: w3, extra: ON.prod }), 'prod sign-in, --env dev, with override-looking flags', w3);
    const w4 = world();
    refusedFirst(run(['--env', 'dev', '--apply'], ANSWERS(), { world: w4, extra: ON.prod, env: { AWS_PROFILE: 'pepla-dev', NALEKO_ENV: 'dev', ENV: 'dev', STAGE: 'dev' } }), 'prod sign-in, --env dev, every setting naming dev', w4);
    // No run in this file printed an account number (refused or matched, every mode).
    expect(all.length, 'this test runs after the others in this file, in one worker; at least its own four runs are here').toBeGreaterThanOrEqual(4);
    for (const [i, s] of all.entries()) {
      expect.soft(s.out, `run ${i + 1}: no account number in stdout or stderr`).not.toMatch(NUMBER);
    }
    // And on its own, a matched run and each refusal.
    const own = [
      run(['--env', 'dev', '--apply'], ANSWERS(), { world: world(), extra: ON.dev }),
      run(['--env', 'dev', '--apply'], ANSWERS(), { world: world(), extra: ON.prod }),
      run(['--env', 'prod', '--apply'], ANSWERS({ go: 'yes', confirm: 'prod' }), { world: world(), extra: ON.dev }),
      run(['--env', 'dev', '--apply'], ANSWERS(), { world: world(), extra: ON.other }),
      run(['--env', 'dev', '--apply'], ANSWERS(), { world: world(), extra: sts(undefined, DEV_ARN) }),
      run(['--env', 'dev', '--check', '--tenant', A], '', { world: world(), extra: ON.dev }),
    ];
    for (const [i, s] of own.entries()) expect.soft(s.out, `own run ${i + 1}: no account number printed`).not.toMatch(NUMBER);
  });

  test('AC-9 Only the script changed: the change that edits create-company.mjs touches no other file outside the acceptance tests', () => {
    once(); T(1);
    const base = baseCommit();
    const changed = changedFiles(base);
    test.skip(!changed.includes('scripts/tenancy/create-company.mjs'), 'judged on the change that edits scripts/tenancy/create-company.mjs: this change does not');
    const outside = changed.filter((f) => f !== 'scripts/tenancy/create-company.mjs' && !f.startsWith('pepla-web/e2e/acceptance/'));
    expect(outside, 'no file outside the script and the locked acceptance tests changed (nothing in lambda/, infra/, talent-flow-infra/, scripts/tenancy/lib/, scripts/package*.json)').toEqual([]);
  });
});
