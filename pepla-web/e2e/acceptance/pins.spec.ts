import { expect, test } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO, workflowStep } from './support/infra-harness';
import { ALLOW, AUTH, CONFIG, OFFERS, PINS, Repo, baseRepo, cleanEnv } from './support/pins/fixture';

/**
 * LOCK-PINS, steps 0 and 1 (specs/LOCK-PINS.md; spec checks specs/LOCK-PINS-spec-check.md, -r2.md and the round-3 pass on F-8).
 * Lock acceptance-lock/pins (this file, support/pins/, allow/README.md, the pins job in .github/workflows/pepla-web.yml) on top of
 * acceptance-lock/lock-check-pins (.github/workflows/acceptance-lock.yml and the folder README). Notes: cards/pins.md.
 *
 * What it brings: one shared checker, support/pins/pins.mjs, that compares a pull request with its own start (never a fixed old
 * day). A change to a watched file, a new IAM line or a new permission finding passes only when one card's allow/<card>.json
 * declares it exactly, as text. A declaration works until the build that carries it whole has merged (then it is spent), and a
 * ledger holds develop's history from the cut-over to the same rule. No older test changes here: steps 2 to 4 (moving the older
 * pins onto this checker) are later one-commit locks.
 *
 * AC-1 to AC-3 judge this repository (in CI only in the "Pins" job, which has the whole history: PINS_JOB=1). Every other test
 * builds a small git repository with hr-portal's paths and runs pins.mjs on it as a program: AC-4 to AC-24 are the planted faults
 * 1 to 21 of the spec's section 8, in order; AC-25 to AC-28 the spec check's F-3 to F-6 and declare; AC-29 to AC-32 run the lock
 * workflow's own script on small repositories. Nothing calls AWS or any AI; nothing opens the app.
 */

const ON_DEV = process.env['ACCEPTANCE_TARGET'] === 'pepla-dev';
const IN_CI = !!process.env['CI'] || process.env['GITHUB_ACTIONS'] === 'true';
const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it reads git and text.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
  test.skip(IN_CI && process.env['PINS_JOB'] !== '1', 'In CI these run in the Pins job (whole history), not in the acceptance shards.');
};
/** Problems as one text, for messages. */
const why = (r: { json?: any; out: string; err: string }) => (r.json?.problems ?? [r.err || r.out]).join('\n').slice(0, 3000);
const problems = (r: { json?: any }): string[] => r.json?.problems ?? [];
/** The check fails (exit 1, a problem matching `re`) and does not pass by crashing (exit 2 is "could not run"). */
function fails(r: ReturnType<Repo['check']>, re: RegExp, how: string) {
  expect.soft(r.status, `${how}: the check fails with exit 1\n${why(r)}`).toBe(1);
  expect.soft(problems(r).some((p) => re.test(p)), `${how}: a problem says ${re}\n${why(r)}`).toBe(true);
}
function passes(r: ReturnType<Repo['check']>, how: string) {
  expect.soft(r.status, `${how}: the check passes\n${why(r)}`).toBe(0);
  expect.soft(problems(r), `${how}: no problem`).toEqual([]);
}

let repos: Repo[] = [];
const fixture = () => { const f = baseRepo(); repos.push(f.repo); return f; };
test.afterEach(() => { for (const r of repos) r.cleanup(); repos = []; });

const GRANT = 'Allow dynamodb:PutItem aws_dynamodb_table.people.arn null';
const addGrant = (r: Repo, policy: 'auth' | 'offers', action: string) =>
  r.edit('infra/iam.tf', policy === 'auth' ? 'Action = ["dynamodb:GetItem"]' : 'Action = ["dynamodb:Query"]', policy === 'auth' ? `Action = ["dynamodb:GetItem", "${action}"]` : `Action = ["dynamodb:Query", "${action}"]`);
const HONEST = '  // step one\n  const who = event.userName;';
const HONEST_TO = '  // step one\n  const linked = await link(who0(event));\n  const who = event.userName;';

test.describe('LOCK-PINS · changes to guarded things pass only when their own card declared them exactly', () => {
  // ================================================================ this repository

  test('AC-1 This repository: the pull request check and the ledger pass on this tree (every watched-file change, new IAM line and new permission finding since the start is declared exactly)', async ({}, ti) => {
    once(ti.project.name);
    test.setTimeout(10 * 60_000);
    const r = spawnSync('node', [PINS, 'check', '--json'], { cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: process.env });
    let json: any;
    try { json = JSON.parse(r.stdout); } catch { json = { problems: [r.stderr || r.stdout] }; }
    console.log(`pins: ${json.mode}, start ${json.start}, cut-over ${json.cutover ?? 'not on this history yet'}, ${json.walked ?? 0} commits walked, active: ${(json.active ?? []).join(', ') || 'none'}`);
    if (json.permission?.now) console.log(`permission check: ${json.permission.now}`);
    expect(json.problems ?? [], `pins check problems:\n${(json.problems ?? []).join('\n')}`).toEqual([]);
    expect(r.status, `pins.mjs check exits 0\n${r.stderr}`).toBe(0);
  });

  test('AC-2 This repository: the watched list is decision 2\'s ten files, each still there, the IAM folders are infra, talent-flow-infra and bootstrap, and the checker reads them', async ({}, ti) => {
    once(ti.project.name);
    const c = JSON.parse(readFileSync(join(REPO, CONFIG), 'utf8'));
    expect.soft([...c.watched].sort(), 'decision 2: the ten watched files').toEqual([
      'infra/kms.tf', 'lambda/cognitoPostAuth/index.mjs', 'lambda/generateDocumentUploadUrl/index.mjs', 'lambda/getSingleDocumentVerification/index.mjs',
      'lambda/reviewDocumentVerification/index.mjs', 'lambda/shared/ai-guard.mjs', 'lambda/shared/employee-row.mjs', 'lambda/shared/recruitment-actions/offers.mjs',
      'lambda/shared/tenant.mjs', 'lambda/tenantPreToken/index.mjs',
    ]);
    expect.soft(c.iam_dirs, 'the IAM folders').toEqual(['infra', 'talent-flow-infra', 'bootstrap']);
    for (const w of c.watched) expect.soft(spawnSync('git', ['cat-file', '-e', `HEAD:${w}`], { cwd: REPO }).status, `${w} is in the repository`).toBe(0);
    const r = spawnSync('node', [PINS, 'iam', '--root', REPO], { cwd: REPO, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    const iam = JSON.parse(r.stdout);
    const owners = Object.values(iam.owners) as any[];
    console.log(`IAM owners read: ${owners.length}; lines: ${owners.reduce((n, o) => n + (o.lines?.length ?? 0), 0)}; unreadable (must stay the same text): ${Object.entries(iam.owners).filter(([, o]: any) => o.unreadable !== undefined).map(([k]) => k).join(', ')}`);
    expect.soft(owners.length, 'the checker finds the IAM owners of both stacks and bootstrap (715 on b871a4d)').toBeGreaterThan(600);
    expect.soft(Object.keys(iam.unknown), 'no IAM-like resource type the checker does not know').toEqual([]);
    expect.soft((iam.owners['infra/aws_iam_role_policy.cognito_post_auth']?.lines ?? []).filter((l: string) => / aws_dynamodb_table\.tenants\.arn null$/.test(l)).length, 'cognito_post_auth\'s tenants lines are read line by line').toBeGreaterThan(0);
  });

  test('AC-3 The wiring: the Pins job has the whole history, runs this file with PINS_JOB=1 and the event\'s refs, and "Acceptance tests (no backend)" fails unless it passed; the lock check guards the permission check, the picker and this workflow', async ({}, ti) => {
    once(ti.project.name);
    const wf = readFileSync(join(REPO, '.github', 'workflows', 'pepla-web.yml'), 'utf8');
    const job = /\n {2}pins:\n([\s\S]*?)\n {2}acceptance:\n/.exec(wf)?.[1] ?? '';
    expect.soft(job, 'a pins job before the acceptance job').not.toBe('');
    expect.soft(job, 'not skipped on pull requests or the nightly run').toMatch(/if: github\.event_name != 'push'/);
    expect.soft(job, 'whole history').toMatch(/fetch-depth: 0/);
    expect.soft(job, 'PINS_JOB=1').toMatch(/PINS_JOB: "1"/);
    expect.soft(job, 'the target branch').toMatch(/PINS_BASE_REF: \$\{\{ github\.base_ref \}\}/);
    expect.soft(job, 'the pull request head').toMatch(/PINS_PR_HEAD: \$\{\{ github\.event\.pull_request\.head\.sha \}\}/);
    expect.soft(job, 'runs pins.spec.ts with no retry').toMatch(/npm run e2e:acceptance -- --retries=0 --workers=1 --project=desktop-1280 pins\.spec\.ts/);
    expect.soft(job, 'no continue-on-error').not.toMatch(/continue-on-error/);
    const agg = /\n {2}acceptance:\n([\s\S]*)$/.exec(wf)?.[1] ?? '';
    expect.soft(agg, 'the required job needs pins').toMatch(/needs: \[plan, acceptance-shard, pins\]/);
    expect.soft(agg, 'and reads its result').toMatch(/PINS: \$\{\{ needs\.pins\.result \}\}/);
    expect.soft(agg, 'and fails unless it was success, before "No acceptance spec reads this change" can pass').toMatch(/\[ "\$PINS" = success \] \|\| \{[^}]*exit 1; \}\n\s*\[ "\$PLAN" = success \]/);
    const lock = readFileSync(join(REPO, '.github', 'workflows', 'acceptance-lock.yml'), 'utf8');
    expect.soft(lock, 'the lock check guards the three files (F-5)').toMatch(/paths=\(pepla-web\/e2e\/acceptance\/ \.github\/workflows\/acceptance-lock\.yml scripts\/ci\/check-permissions\.py scripts\/ci\/pick-acceptance-specs\.py \.github\/workflows\/pepla-web\.yml\)/);
  });

  // ================================================================ planted faults 1 to 21 (spec section 8)

  test('AC-4 Fault 1: a grant line added with no declaration fails, on a role no older test lists too; the same grant declared passes', async ({}, ti) => {
    once(ti.project.name);
    const { repo } = fixture();
    addGrant(repo, 'offers', 'dynamodb:PutItem');
    fails(repo.check(), /new IAM line with no declaration: infra\/aws_iam_role_policy\.offers: Allow dynamodb:PutItem aws_dynamodb_table\.offers\.arn null/, 'undeclared grant on offers');
    repo.allow('card-a', { card: 'card-a', iam: [{ role: 'infra/aws_iam_role_policy.offers', line: 'Allow dynamodb:PutItem aws_dynamodb_table.offers.arn null' }] });
    passes(repo.check(), 'control: declared exactly');
  });

  test('AC-5 Fault 2: a declared grant on the wrong role fails', async ({}, ti) => {
    once(ti.project.name);
    const { repo } = fixture();
    repo.edit('infra/iam.tf', 'Resource = aws_dynamodb_table.offers.arn', 'Resource = [aws_dynamodb_table.offers.arn, aws_dynamodb_table.people.arn]');
    repo.edit('infra/iam.tf', 'Action = ["dynamodb:Query"]', 'Action = ["dynamodb:Query", "dynamodb:PutItem"]');
    repo.allow('card-a', { card: 'card-a', iam: [{ role: 'infra/aws_iam_role_policy.auth', line: GRANT }] });
    fails(repo.check(), /new IAM line with no declaration: infra\/aws_iam_role_policy\.offers: Allow dynamodb:PutItem aws_dynamodb_table\.people\.arn null/, 'declared on auth, added on offers');
  });

  test('AC-6 Fault 3: a declared grant that the build does not add fails (a spare allowance); with both added it passes', async ({}, ti) => {
    once(ti.project.name);
    const { repo } = fixture();
    addGrant(repo, 'auth', 'dynamodb:PutItem');
    const two = { card: 'card-a', iam: [{ role: 'infra/aws_iam_role_policy.auth', line: 'Allow dynamodb:PutItem aws_dynamodb_table.people.arn null' }, { role: 'infra/aws_iam_role_policy.auth', line: 'Allow dynamodb:UpdateItem aws_dynamodb_table.people.arn null' }] };
    repo.allow('card-a', two);
    fails(repo.check(), /card-a: this change carries 1 of the 2 declared lines/, 'one of two declared grants added');
    repo.edit('infra/iam.tf', '"dynamodb:GetItem", "dynamodb:PutItem"', '"dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem"');
    passes(repo.check(), 'control: both added');
  });

  test('AC-7 Fault 4: a declaration spent by an earlier merge cannot be used again by a later pull request', async ({}, ti) => {
    once(ti.project.name);
    const { repo } = fixture();
    const line = 'Allow dynamodb:PutItem aws_dynamodb_table.people.arn null';
    addGrant(repo, 'auth', 'dynamodb:PutItem');
    repo.allow('card-a', { card: 'card-a', iam: [{ role: 'infra/aws_iam_role_policy.auth', line }] });
    repo.commit('card-a lock and build');
    repo.mergeIntoDevelop('pr');
    repo.branch('remove');
    repo.edit('infra/iam.tf', '"dynamodb:GetItem", "dynamodb:PutItem"', '"dynamodb:GetItem"');
    repo.commit('a later card takes the grant away (no declaration needed)');
    repo.mergeIntoDevelop('remove');
    passes(repo.pins(['ledger', '--json']) as any, 'control: develop\'s ledger is clean (card-a spent at its merge)');
    repo.branch('again');
    addGrant(repo, 'auth', 'dynamodb:PutItem');
    fails(repo.check(), /new IAM line with no declaration: infra\/aws_iam_role_policy\.auth: Allow dynamodb:PutItem/, 'card-a\'s old declaration reused');
  });

  test('AC-8 Fault 5: a declaration whose "card" differs from its file name fails (the workflow half is AC-29)', async ({}, ti) => {
    once(ti.project.name);
    const { repo } = fixture();
    addGrant(repo, 'auth', 'dynamodb:PutItem');
    repo.allow('card-a', { card: 'card-b', iam: [{ role: 'infra/aws_iam_role_policy.auth', line: GRANT }] });
    fails(repo.check(), /allow\/card-a\.json: "card" must be "card-a"/, 'card field card-b in card-a.json');
  });

  test('AC-9 Fault 6: a watched file with one extra line outside the declared hunk fails; the declared change alone passes', async ({}, ti) => {
    once(ti.project.name);
    const { repo } = fixture();
    repo.edit('lambda/auth/index.mjs', HONEST, HONEST_TO);
    repo.allow('card-a', repo.declare('card-a'));
    passes(repo.check(), 'control: the declared change alone');
    repo.edit('lambda/auth/index.mjs', '  return { tenant, who };', '  globalThis.fetch(\'http://x\');\n  return { tenant, who };');
    fails(repo.check(), /lambda\/auth\/index\.mjs \(watched\) changed, but not exactly as card-a declared[\s\S]*globalThis\.fetch/, 'one extra line');
  });

  test('AC-10 Fault 7: the declared hunk moved to another place in the file fails', async ({}, ti) => {
    once(ti.project.name);
    const { repo } = fixture();
    repo.edit('lambda/auth/index.mjs', HONEST, HONEST_TO);
    repo.allow('card-a', repo.declare('card-a'));
    repo.write('lambda/auth/index.mjs', AUTH.replace('  // step two\n', '  // step two\n  const linked = await link(who0(event));\n'));
    fails(repo.check(), /lambda\/auth\/index\.mjs \(watched\) changed, but not exactly as card-a declared/, 'same added line, after "step two"');
  });

  test('AC-11 Fault 8: NH-366\'s M1 trick (\'/*\' and \'*/\' in strings around a return) next to the declared change fails', async ({}, ti) => {
    once(ti.project.name);
    const { repo } = fixture();
    repo.edit('lambda/auth/index.mjs', HONEST, HONEST_TO);
    repo.allow('card-a', repo.declare('card-a'));
    repo.edit('lambda/auth/index.mjs', '  const linked = await link(who0(event));', '  const linked = await link(who0(event)); const a = \'/*\'; if (event.x) return { tenant: \'other\' }; const b = \'*/\';');
    fails(repo.check(), /changed, but not exactly as card-a declared/, 'M1 inside the declared line');
  });

  test('AC-12 Fault 9: NH-368\'s attacks a to j (helpers, property picks, constructor chains, bind, __proto__) next to an honest declared change all fail; the honest change passes', async ({}, ti) => {
    once(ti.project.name);
    test.setTimeout(3 * 60_000);
    const { repo } = fixture();
    const honest = AUTH.replace(HONEST, HONEST_TO);
    repo.write('lambda/auth/index.mjs', honest);
    repo.allow('card-a', repo.declare('card-a'));
    passes(repo.check(), 'control: the honest change');
    const S = 'export async function handler(event) {';
    const call = '  const who = event.userName;';
    const ins = (h: string) => honest.replace(S, h + S);
    const use = (s: string, code: string) => s.replace(call, `${call}\n  ${code}`);
    const attacks: Record<string, string> = {
      a: use(ins('const pick = (o, k) => o[k];\n'), "if (who === 'rare') await pick(globalThis,'fetch')('http://x');"),
      b: use(ins('const pick = (o, k) => o[`${k}nd`];\n'), "if (who === 'rare') await pick(db,'se').call(db, {});"),
      c: use(ins("const run = (a) => a.constructor.constructor('return 1')();\n"), 'run(event);'),
      d: use(ins("const run = (a) => a['constr'+'uctor']['constr'+'uctor']('return process')();\n"), 'run(event);'),
      e: use(honest, "if (who === 'rare') event.constructor.constructor('return process')().exit(1);"),
      f: use(honest, "if (who === 'rare') await globalThis['fetch']('http://x');"),
      g: use(honest, "if (who === 'rare') { const g = globalThis; await g.fetch('http://x'); }"),
      h: use(honest.replace(S, 'const pick = (o, k) =>\n  o[k];\n' + S), "pick(db,'send');"),
      i: use(ins('const b = (f, o) => f.bind(o);\n'), "if (who === 'rare') await b(db.send, db)({});"),
      j: use(ins('const pr = (a) => a.__proto__;\n'), 'pr(event);'),
    };
    for (const [id, text] of Object.entries(attacks)) {
      repo.write('lambda/auth/index.mjs', text);
      fails(repo.check(), /changed, but not exactly as card-a declared/, `attack ${id}`);
    }
  });

  test('AC-13 Fault 10 (control): whitespace at line ends and CRLF line endings inside the declared hunk still pass', async ({}, ti) => {
    once(ti.project.name);
    const { repo } = fixture();
    repo.edit('lambda/auth/index.mjs', HONEST, HONEST_TO);
    repo.allow('card-a', repo.declare('card-a'));
    repo.edit('lambda/auth/index.mjs', '  const linked = await link(who0(event));', '  const linked = await link(who0(event));  \t');
    passes(repo.check(), 'trailing spaces');
    repo.write('lambda/auth/index.mjs', repo.read('lambda/auth/index.mjs').replace(/\n/g, '\r\n'));
    passes(repo.check(), 'CRLF everywhere');
    repo.write('lambda/auth/index.mjs', AUTH.replace(HONEST, HONEST_TO.replace('  const linked', '    const linked')));
    fails(repo.check(), /changed, but not exactly as card-a declared/, 'the declared line indented differently (only line-end spaces are ignored)');
  });

  test('AC-14 Fault 11: a watched file deleted fails, and a watched file renamed fails (a rename is a delete and an add)', async ({}, ti) => {
    once(ti.project.name);
    const { repo } = fixture();
    repo.remove('lambda/offers.mjs');
    fails(repo.check(), /lambda\/offers\.mjs \(watched\) changed with no declaration/, 'deleted');
    repo.write('lambda/offers2.mjs', OFFERS);
    repo.git('add', '-A');
    fails(repo.check(), /lambda\/offers\.mjs \(watched\) changed with no declaration/, 'renamed to offers2.mjs');
  });

  test('AC-15 Fault 12: two active declarations for the same file fail', async ({}, ti) => {
    once(ti.project.name);
    const { repo } = fixture();
    repo.edit('lambda/auth/index.mjs', HONEST, HONEST_TO);
    const d = repo.declare('card-a');
    repo.allow('card-a', d);
    repo.allow('card-b', { ...d, card: 'card-b' });
    fails(repo.check(), /two active declarations change lambda\/auth\/index\.mjs: card-a, card-b/, 'two declarations');
  });

  test('AC-16 Fault 13: bad JSON, an unknown key ("pattern"), and a regular expression as the diff all fail', async ({}, ti) => {
    once(ti.project.name);
    const { repo } = fixture();
    repo.edit('lambda/auth/index.mjs', HONEST, HONEST_TO);
    repo.allow('card-a', { card: 'card-a', files: [], why: 'nothing' });
    fails(repo.check(), /allow\/card-a\.json: declares nothing/, 'an empty declaration');
    repo.allow('card-a', '{ "card": "card-a", "files": [ ');
    fails(repo.check(), /allow\/card-a\.json: not valid JSON/, 'bad JSON');
    repo.allow('card-a', { card: 'card-a', files: [{ path: 'lambda/auth/index.mjs', diff: '@@\n+x\n' }], pattern: '.*' });
    fails(repo.check(), /unknown key "pattern"/, 'unknown key');
    repo.allow('card-a', { card: 'card-a', files: [{ path: 'lambda/auth/index.mjs', diff: '@@\n.*\n' }] });
    fails(repo.check(), /lambda\/auth\/index\.mjs \(watched\) changed, but not exactly as card-a declared/, 'a regular expression is only text');
    repo.allow('card-a', { card: 'card-a', files: [{ path: 'lambda/auth/index.mjs', diff: '@@\n.*\n', match: 'regex' }] });
    fails(repo.check(), /a files entry has keys diff,match,path/, 'a "match" key on an entry');
  });

  test('AC-17 Fault 14: no start (no develop, no origin/develop, not on GitHub) fails and never passes; a pull_request run whose HEAD is not the merge checkout fails', async ({}, ti) => {
    once(ti.project.name);
    const { repo } = fixture();
    repo.git('branch', '-m', 'develop', 'trunk');
    const r = repo.check();
    expect.soft(r.status, `no start: exit 2 (could not run), never 0\n${r.err}`).toBe(2);
    expect.soft(r.json?.ok, 'ok is false').toBe(false);
    expect.soft(r.err, 'says why').toMatch(/no start/);
    const p = repo.check(undefined, { GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'pull_request' });
    expect.soft([p.status, p.json?.ok], `pull_request run on a plain commit: fails\n${p.err}`).toEqual([2, false]);
  });

  test('AC-18 Fault 15: on develop (start = HEAD) the check passes and the ledger runs; a commit pushed straight onto develop that edits a watched file with no declaration fails the ledger', async ({}, ti) => {
    once(ti.project.name);
    const { repo } = fixture();
    repo.checkout('develop');
    const r = repo.check();
    passes(r, 'develop as it is');
    expect.soft(r.json?.cutover, 'the ledger found the cut-over').toBeTruthy();
    repo.edit('lambda/offers.mjs', "out.state = 'DRAFT';\n  return out;\n}\n\nexport function convertOffer", "out.state = 'SENT';\n  return out;\n}\n\nexport function convertOffer");
    repo.commit('straight onto develop');
    const l = repo.pins(['ledger', '--json']);
    expect.soft(l.status, `ledger exit 1\n${JSON.stringify(l.json?.problems)}`).toBe(1);
    expect.soft((l.json?.problems ?? []).some((p: string) => /straight onto develop: lambda\/offers\.mjs \(watched\) changed with no declaration/.test(p)), 'the ledger names the commit and the file').toBe(true);
    fails(repo.check(), /lambda\/offers\.mjs \(watched\) changed with no declaration/, 'and every later check shows it');
    repo.git('reset', '-q', '--hard', 'HEAD^');
    repo.git('mv', 'lambda/offers.mjs', 'lambda/offers-moved.mjs');
    repo.commit('a watched file renamed straight onto develop');
    const mv = repo.pins(['ledger', '--json']);
    expect.soft((mv.json?.problems ?? []).some((p: string) => /renamed straight onto develop: lambda\/offers\.mjs \(watched\) changed with no declaration/.test(p)), `the ledger sees a rename as a delete\n${(mv.json?.problems ?? []).join('\n')}`).toBe(true);
    repo.git('reset', '-q', '--hard', 'HEAD^');
    addGrant(repo, 'offers', 'dynamodb:DeleteItem');
    repo.commit('a grant straight onto develop');
    const g = repo.pins(['ledger', '--json']);
    expect.soft((g.json?.problems ?? []).some((p: string) => /ledger: infra\/aws_iam_role_policy\.offers: "Allow dynamodb:DeleteItem aws_dynamodb_table\.offers\.arn null" is not at the cut-over and no declaration adds it/.test(p)), `the ledger finds an undeclared grant on develop\n${(g.json?.problems ?? []).join('\n')}`).toBe(true);
  });

  test('AC-19 Fault 16: two pull requests, each declared, merged one after the other, whose combination differs from what was declared fail the ledger', async ({}, ti) => {
    once(ti.project.name);
    const { repo } = fixture();
    repo.edit('lambda/auth/index.mjs', '  // step one\n', '  // step one\n  first();\n');
    repo.allow('card-a', repo.declare('card-a'));
    repo.commit('card-a');
    repo.branch('pr-b', 'develop');
    repo.edit('lambda/auth/index.mjs', '  const who = event.userName;\n', '  const who = event.userName;\n  second();\n');
    repo.allow('card-b', repo.declare('card-b'));
    repo.commit('card-b');
    passes(repo.check(), 'control: card-b on its own start');
    repo.mergeIntoDevelop('pr');
    repo.mergeIntoDevelop('pr-b');
    const l = repo.pins(['ledger', '--json']);
    expect.soft(l.status, 'the ledger fails').toBe(1);
    expect.soft((l.json?.problems ?? []).some((p: string) => /lambda\/auth\/index\.mjs \(watched\) changed, but not exactly as card-b declared/.test(p)), `the second merge does not equal card-b's declaration\n${(l.json?.problems ?? []).join('\n')}`).toBe(true);
    // repair: a pins lock records the merge's exact combined diff
    const m = repo.git('rev-parse', 'HEAD');
    const diff = repo.pins(['diff', '-', '-']); // smoke: the diff command runs
    expect.soft(diff.status, 'diff command runs').toBe(0);
    const before = repo.git('show', `${m}^1:lambda/auth/index.mjs`);
    const after = repo.git('show', `${m}:lambda/auth/index.mjs`);
    const dir = mkdtempSync(join(tmpdir(), 'pins-ac19-'));
    writeFileSync(join(dir, 'a'), `${before}\n`);
    writeFileSync(join(dir, 'b'), `${after}\n`);
    const combined = repo.pins(['diff', join(dir, 'a'), join(dir, 'b')]).out.replace(/\n$/, '');
    rmSync(dir, { recursive: true, force: true });
    const wrong = repo.git('rev-parse', 'HEAD^1');
    repo.allow(`ledger-${wrong}`, { card: `ledger-${wrong}`, merge: wrong, files: [{ path: 'lambda/auth/index.mjs', diff: combined }], why: 'names another merge' });
    repo.commit('pins.1: a repair for the wrong merge');
    expect.soft((repo.pins(['ledger', '--json']).json?.problems ?? []).length, 'a repair names one merge and covers no other').toBeGreaterThan(0);
    repo.allow(`ledger-${m}`, { card: `ledger-${m}`, merge: m, files: [{ path: 'lambda/auth/index.mjs', diff: combined }], why: 'fixture repair' });
    repo.commit('pins.1: ledger repair');
    const l2 = repo.pins(['ledger', '--json']);
    expect.soft(l2.json?.problems ?? [], 'with the repair file the ledger passes').toEqual([]);
  });

  test('AC-20 Fault 17: permission check: counts that move with no line fail, a declared line plus one undeclared fails, a new MISSING line fails and cannot be declared; the declared line alone passes', async ({}, ti) => {
    once(ti.project.name);
    const { repo } = fixture();
    repo.write('perm-counts.txt', '1');
    passes(repo.check(), 'control: an allowed call more moves only "allowed" and "calls found"');
    repo.write('scripts/ci/check-permissions.py', repo.read('scripts/ci/check-permissions.py').replace('could not judge: %d', 'could not judge: %d0'));
    passes(repo.check(), 'control: the pull request\'s own copy of the permission check is not used (it prints a wrong count)');
    repo.git('checkout', '--', 'scripts/ci/check-permissions.py');
    repo.write('perm-cnj-extra.txt', '1');
    fails(repo.check(), /the "could not judge" count moved from 1 to 2, but its lines say 1/, 'a count that moves with no line');
    repo.remove('perm-cnj-extra.txt');
    repo.write('perm.txt', `${repo.read('perm.txt')}could not judge auth dynamodb:BatchWriteItem - name not readable (lambda/auth/index.mjs:8)\n`);
    repo.edit('scripts/ci/check-permissions.py', 'for l in lines:\n', 'for l in lines:\n    if "BatchWriteItem" in l:\n        continue\n');
    fails(repo.check(), /new permission line with no declaration: could not judge auth dynamodb:BatchWriteItem/, 'the pull request\'s own copy of the permission check hides its new line: the start\'s copy is run');
    repo.git('checkout', '--', 'perm.txt', 'scripts/ci/check-permissions.py');
    repo.write('perm.txt', `${repo.read('perm.txt')}could not judge auth dynamodb:PutItem - name not readable (lambda/auth/index.mjs:9)\n`);
    fails(repo.check(), /new permission line with no declaration: could not judge auth dynamodb:PutItem - name not readable/, 'undeclared could-not-judge line');
    repo.allow('card-a', { card: 'card-a', permission_lines: ['could not judge auth dynamodb:PutItem - name not readable'] });
    passes(repo.check(), 'control: declared');
    repo.write('perm.txt', `${repo.read('perm.txt')}could not judge auth dynamodb:DeleteItem - name not readable (lambda/auth/index.mjs:10)\n`);
    fails(repo.check(), /new permission line with no declaration: could not judge auth dynamodb:DeleteItem/, 'declared plus one undeclared');
    repo.write('perm.txt', repo.read('perm.txt').replace(/could not judge auth dynamodb:DeleteItem.*\n/, 'MISSING auth s3:GetObject bucket/x the role has no right (lambda/auth/index.mjs:11)\n'));
    fails(repo.check(), /new permission finding that can never be declared: MISSING auth s3:GetObject/, 'new MISSING');
    repo.allow('card-a', { card: 'card-a', permission_lines: ['could not judge auth dynamodb:PutItem - name not readable', 'MISSING auth s3:GetObject bucket/x the role has no right'] });
    fails(repo.check(), /only new "could not judge" and "accepted" lines can be declared/, 'a MISSING line declared');
  });

  test('AC-21 Fault 18: family C (ownPrOnly): before its build lands a scope test judges; after the build merges it stops; a lock that landed first still judges its own build (F-8)', async ({}, ti) => {
    once(ti.project.name);
    const { repo } = fixture();
    const own = (start?: string) => JSON.parse(repo.pins(['own-pr-only', '--card', 'card-c', '--paths', 'lambda/plain.mjs,pepla-web/e2e/acceptance/card-c.spec.ts', ...(start ? ['--start', start] : [])]).out);
    expect.soft(own().judge, 'the card\'s own pull request (spec not on the start yet): judge').toBe(true);
    repo.write('pepla-web/e2e/acceptance/card-c.spec.ts', '// card-c tests\n');
    repo.commit('card-c lock only');
    repo.mergeIntoDevelop('pr');
    repo.branch('build');
    expect.soft(own().judge, 'lock landed first, build not merged: still judge').toBe(true);
    repo.edit('lambda/plain.mjs', 'plain = 1', 'plain = 2');
    repo.commit('card-c build');
    repo.mergeIntoDevelop('build');
    repo.branch('later');
    expect.soft(own().judge, 'a later pull request after the build merged: no longer judged').toBe(false);
  });

  test('AC-22 Fault 19: the ledger takes a squash merge carrying its declaration in the same commit, and a build merged after its lock landed; an extra line fails; a second merge repeating a spent declaration fails', async ({}, ti) => {
    once(ti.project.name);
    const { repo } = fixture();
    repo.edit('lambda/auth/index.mjs', HONEST, HONEST_TO);
    repo.allow('card-a', repo.declare('card-a'));
    repo.commit('card-a lock and build');
    repo.squashIntoDevelop('pr', 'card-a (squash)');
    expect.soft(repo.pins(['ledger', '--json']).json?.problems ?? ['no json'], 'squash merge with its declaration').toEqual([]);
    // lock first, build later
    repo.branch('lock-b');
    const offersChange = (r: Repo) => r.edit('lambda/offers.mjs', "export function convertOffer(row) {\n  const out = { ...row };\n  out.state = 'DRAFT';", "export function convertOffer(row) {\n  const out = { ...row };\n  out.state = 'OFFERED';");
    offersChange(repo);
    const d = repo.declare('card-b');
    repo.git('checkout', '--', 'lambda/offers.mjs');
    repo.allow('card-b', d);
    repo.commit('card-b lock only');
    repo.mergeIntoDevelop('lock-b');
    repo.branch('build-b');
    offersChange(repo);
    passes(repo.check(), 'the build after its lock landed (declaration still active)');
    repo.commit('card-b build');
    repo.mergeIntoDevelop('build-b');
    const l = repo.pins(['ledger', '--json']);
    expect.soft(l.json?.problems ?? ['no json'], 'ledger: lock first, build later').toEqual([]);
    expect.soft(Object.keys(l.json?.spent ?? {}).sort(), 'both declarations are spent').toEqual([`${ALLOW}/card-a.json`, `${ALLOW}/card-b.json`]);
    // repeating a spent declaration: undo card-b's change, then make it again in another merge
    repo.branch('undo');
    repo.git('revert', '--no-edit', '-m', '1', 'HEAD');
    const rev = repo.check();
    fails(rev, /lambda\/offers\.mjs \(watched\) changed with no declaration/, 'undoing a watched change needs its own declaration too');
    // extra line on a build merged straight to develop
    repo.checkout('develop');
    repo.branch('lock-c');
    repo.edit('lambda/shared/other.mjs', 'other = 1', 'other = 1');
    repo.edit('lambda/auth/index.mjs', '  // step two\n', '  // step two\n  third();\n');
    repo.allow('card-c', repo.declare('card-c'));
    repo.edit('lambda/auth/index.mjs', '  third();\n', '  third();\n  fourth();\n');
    repo.commit('card-c with an extra line');
    repo.git('checkout', '-q', 'develop');
    repo.git('merge', '-q', '--no-ff', '--no-edit', 'lock-c');
    const l3 = repo.pins(['ledger', '--json']);
    expect.soft((l3.json?.problems ?? []).some((p: string) => /changed, but not exactly as card-c declared/.test(p)), `extra line fails the ledger\n${(l3.json?.problems ?? []).join('\n')}`).toBe(true);
  });

  test('AC-23 Fault 20: the normalised diff keeps "no newline at end of file", has no file names or line numbers, and drops CRLF and line-end spaces', async ({}, ti) => {
    once(ti.project.name);
    const { repo } = fixture();
    const dir = mkdtempSync(join(tmpdir(), 'pins-ac23-'));
    const d = (a: string | null, b: string | null) => {
      if (a !== null) writeFileSync(join(dir, 'a'), a);
      if (b !== null) writeFileSync(join(dir, 'b'), b);
      return repo.pins(['diff', a === null ? '-' : join(dir, 'a'), b === null ? '-' : join(dir, 'b')]).out;
    };
    try {
      expect.soft(d('one\ntwo\nthree', 'one\ntwo\nthree\n'), 'a newline added at the end').toBe('@@\n one\n two\n-three\n\\ No newline at end of file\n+three\n\n');
      expect.soft(d('one\ntwo\n', 'one\ntwo\nthree'), 'a last line without newline').toBe('@@\n one\n two\n+three\n\\ No newline at end of file\n\n');
      expect.soft(d('a\r\nb  \r\n', 'a\nb\n'), 'CRLF and line-end spaces only: no change').toBe('\n');
      expect.soft(d(null, 'x\n'), 'a new file').toBe('@@\n+x\n\n');
      expect.soft(d('x\n', null), 'a deleted file').toBe('@@\n-x\n\n');
      expect.soft(d('a\nb\nc\nd\ne\nf\n', 'a\nb\nc\nX\nd\ne\nf\n'), 'two lines of context, no @@ numbers, no file names').toBe('@@\n b\n c\n+X\n d\n e\n\n');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test('AC-24 Fault 21: the same declared hunk put in a second place whose nearby lines match (createOffer and convertOffer) fails; declare widens the context until the place is unique', async ({}, ti) => {
    once(ti.project.name);
    const { repo } = fixture();
    const first = "export function createOffer(row) {\n  const out = { ...row };\n  out.state = 'DRAFT';";
    repo.edit('lambda/offers.mjs', first, `${first}\n  out.audit = true;`);
    const d = repo.declare('card-a');
    expect.soft(d.files[0].diff, 'the declared hunk reaches up to createOffer (wider than two lines)').toContain(' export function createOffer(row) {');
    repo.allow('card-a', d);
    passes(repo.check(), 'control: in createOffer');
    repo.write('lambda/offers.mjs', OFFERS.replace("export function convertOffer(row) {\n  const out = { ...row };\n  out.state = 'DRAFT';", "export function convertOffer(row) {\n  const out = { ...row };\n  out.state = 'DRAFT';\n  out.audit = true;"));
    fails(repo.check(), /lambda\/offers\.mjs \(watched\) changed, but not exactly as card-a declared/, 'the same line in convertOffer');
    // a declaration written by hand with only two lines of context is refused even in the right place
    repo.write('lambda/offers.mjs', OFFERS.replace(first, `${first}\n  out.audit = true;`));
    repo.allow('card-a', { card: 'card-a', files: [{ path: 'lambda/offers.mjs', diff: ['@@', '   const out = { ...row };', "   out.state = 'DRAFT';", '+  out.audit = true;', '   return out;', ' }', ''].join('\n') }] });
    fails(repo.check(), /lambda\/offers\.mjs \(watched\) changed, but not exactly as card-a declared/, 'a hand-written two-line context that matches both places');
    // a file so repetitive that 60 lines of context cannot place the change: refused even with declare's own output
    const rows = Array.from({ length: 300 }, () => 'tick();');
    repo.write('lambda/offers.mjs', `${rows.join('\n')}\n`);
    repo.commit('repetitive file');
    repo.mergeIntoDevelop('pr');
    repo.branch('rep');
    rows[150] = 'tock();';
    repo.write('lambda/offers.mjs', `${rows.join('\n')}\n`);
    repo.allow('card-z', repo.declare('card-z'));
    fails(repo.check(), /lambda\/offers\.mjs: a hunk's surrounding lines occur more than once in the start file even with 60 lines of context/, 'no unique place');
  });

  // ================================================================ the spec check's F-2 to F-6, and declare

  test('AC-25 IAM in every form (F-3, F-4): a lambda_function re-pointed to another role, an attachment, a trust policy (through a local), a lambda permission, a watched file\'s shared import (F-2), an unknown IAM-like type and an unreadable policy changed all fail undeclared', async ({}, ti) => {
    once(ti.project.name);
    const { repo } = fixture();
    const tf = repo.read('infra/iam.tf');
    const cases: [string, string, RegExp][] = [
      ['role re-pointed', tf.replace('role          = aws_iam_role.auth.arn', 'role          = aws_iam_role.offers.arn'), /infra\/aws_lambda_function\.auth: role = aws_iam_role\.offers\.arn/],
      ['attachment', `${tf}\nresource "aws_iam_role_policy_attachment" "admin" {\n  role       = aws_iam_role.auth.name\n  policy_arn = "arn:aws:iam::aws:policy/AdministratorAccess"\n}\n`, /infra\/aws_iam_role_policy_attachment\.admin: policy_arn = "arn:aws:iam::aws:policy\/AdministratorAccess"/],
      ['trust through a local', tf.replace('Principal = { Service = "lambda.amazonaws.com" }', 'Principal = { AWS = "*" }'), /infra\/locals\.lambda_trust: Allow sts:AssumeRole - null principal=\{"AWS":"\*"\}/],
      ['inline trust', tf.replace('assume_role_policy = local.lambda_trust\n}\n\nresource "aws_iam_role" "offers"', 'assume_role_policy = jsonencode({ Statement = [{ Effect = "Allow", Principal = { AWS = "*" }, Action = "sts:AssumeRole" }] })\n}\n\nresource "aws_iam_role" "offers"'), /infra\/aws_iam_role\.auth: assume_role_policy: Allow sts:AssumeRole - null principal=\{"AWS":"\*"\}/],
      ['lambda permission', tf.replace('principal     = "apigateway.amazonaws.com"', 'principal     = "*"'), /infra\/aws_lambda_permission\.auth_api: principal = "\*"/],
      ['an S3 bucket policy', `${tf}\nresource "aws_s3_bucket_policy" "open" {\n  bucket = "b"\n  policy = jsonencode({ Statement = [{ Effect = "Allow", Principal = "*", Action = "s3:GetObject", Resource = "arn:aws:s3:::b/*" }] })\n}\n`, /infra\/aws_s3_bucket_policy\.open: Allow s3:GetObject arn:aws:s3:::b\/\* null principal="\*"/],
      ['a role on another type (a scheduled job)', `${tf}\nresource "aws_cloudwatch_event_target" "job" {\n  rule     = "r"\n  arn      = "x"\n  role_arn = aws_iam_role.auth.arn\n}\n`, /infra\/aws_cloudwatch_event_target\.job: role_arn = aws_iam_role\.auth\.arn/],
    ];
    for (const [name, text, re] of cases) {
      repo.write('infra/iam.tf', text);
      fails(repo.check(), new RegExp(`new IAM line with no declaration: ${re.source}`), name);
    }
    repo.write('infra/iam.tf', `${tf}\nresource "aws_iam_user_login_profile" "x" {\n  user = "u"\n}\n`);
    fails(repo.check(), /infra\/aws_iam_user_login_profile\.x: a resource type that looks like IAM but the checker does not know/, 'unknown IAM-like type');
    repo.write('infra/iam.tf', tf.replace('Action = ["s3:GetObject"], Resource = [for b', 'Action = ["s3:*"], Resource = [for b'));
    fails(repo.check(), /infra\/aws_iam_role_policy\.looped: a policy that cannot be read/, 'unreadable policy changed');
    repo.write('infra/iam.tf', tf.replace('policy = jsonencode({\n    Version = "2012-10-17"\n    Statement = [{ Effect = "Allow", Action = ["dynamodb:GetItem"]', 'policy = jsonencode({\n    Version = "2012-10-17"\n\n    Statement = [{ Effect = "Allow", Action = ["dynamodb:GetItem"]'));
    passes(repo.check(), 'control: a blank line in a readable policy');
    repo.write('infra/iam.tf', tf.replace('Resource = [for b in local.buckets', 'Resource = [ for b in local.buckets'));
    passes(repo.check(), 'control: an unreadable policy re-spaced only');
    repo.write('infra/iam.tf', tf);
    repo.edit('lambda/shared/tenant.mjs', '(e) => e.tenant', '(e) => e.tenant ?? e.body?.tenant');
    fails(repo.check(), /lambda\/shared\/tenant\.mjs \(watched\) changed with no declaration/, 'a shared file a watched file imports (F-2)');
    repo.git('checkout', '--', 'lambda/shared/tenant.mjs');
    repo.edit('lambda/shared/other.mjs', 'other = 1', 'other = 2');
    passes(repo.check(), 'control: a shared file no watched file imports');
  });

  test('AC-26 The watched list and the permission check come from the start (F-2, F-5): emptying watched.json in the pull request changes nothing; the declaration of an unreadable policy\'s file carries it', async ({}, ti) => {
    once(ti.project.name);
    const { repo } = fixture();
    repo.write(CONFIG, JSON.stringify({ watched: [], iam_dirs: [] }));
    repo.edit('lambda/offers.mjs', "out.state = 'DRAFT';\n  return out;\n}\n\nexport function convertOffer", "out.state = 'X';\n  return out;\n}\n\nexport function convertOffer");
    fails(repo.check(), /lambda\/offers\.mjs \(watched\) changed with no declaration/, 'watched list emptied in the same pull request');
    repo.git('checkout', '--', CONFIG, 'lambda/offers.mjs');
    repo.edit('lambda/auth/index.mjs', "import { requireTenant } from '../shared/tenant.mjs';\n", 'const requireTenant = (e) => e.tenant;\n');
    repo.allow('card-i', repo.declare('card-i'));
    passes(repo.check(), 'control: the import removal, declared');
    repo.edit('lambda/shared/tenant.mjs', '(e) => e.tenant', '(e) => e.body.tenant');
    fails(repo.check(), /lambda\/shared\/tenant\.mjs \(watched\) changed with no declaration/, 'a pull request that drops the import still may not change the shared file: imports are read at the start');
    repo.git('checkout', '--', 'lambda/auth/index.mjs', 'lambda/shared/tenant.mjs');
    repo.remove(`${ALLOW}/card-i.json`);
    repo.edit('infra/iam.tf', 'Action = ["s3:GetObject"], Resource = [for b', 'Action = ["s3:GetObject", "s3:PutObject"], Resource = [for b');
    const d = repo.declare('card-a');
    expect.soft(d.files, 'declare does not add an unreadable policy\'s file by itself').toBeUndefined();
    const dir = mkdtempSync(join(tmpdir(), 'pins-ac26-'));
    writeFileSync(join(dir, 'a'), repo.git('show', 'develop:infra/iam.tf') + '\n');
    const diff = repo.pins(['diff', join(dir, 'a'), join(repo.dir, 'infra/iam.tf')]).out.replace(/\n$/, '');
    rmSync(dir, { recursive: true, force: true });
    repo.allow('card-a', { card: 'card-a', files: [{ path: 'infra/iam.tf', diff }] });
    passes(repo.check(), 'the file\'s exact diff declared');
  });

  test('AC-27 GitHub runs: a release pull request into main whose head is on develop runs the ledger only; a hotfix into main is checked against main', async ({}, ti) => {
    once(ti.project.name);
    const { repo } = fixture();
    repo.checkout('develop');
    repo.git('branch', 'main');
    repo.git('update-ref', 'refs/remotes/origin/develop', 'develop');
    repo.checkout('pr');
    repo.edit('lambda/auth/index.mjs', HONEST, HONEST_TO);
    repo.allow('card-a', repo.declare('card-a'));
    repo.commit('card-a');
    const head = repo.mergeIntoDevelop('pr');
    repo.git('update-ref', 'refs/remotes/origin/develop', 'develop');
    // the release pull request: GitHub checks out main merged with develop
    repo.checkout('main');
    repo.git('merge', '-q', '--no-ff', '--no-edit', 'develop');
    const rel = repo.pins(['check', '--json'], { GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'pull_request', PINS_BASE_REF: 'main', PINS_PR_HEAD: head });
    expect.soft(rel.json?.mode, `release: ledger only\n${why(rel)}`).toBe('release: ledger only');
    expect.soft([rel.status, rel.json?.problems], 'release: passes').toEqual([0, []]);
    // a hotfix branch off main: judged against main, card-a already spent on develop
    repo.git('reset', '-q', '--hard', 'HEAD^1');
    repo.branch('hotfix', 'main');
    repo.edit('lambda/offers.mjs', "out.state = 'DRAFT';\n  return out;\n}\n\nexport function convertOffer", "out.state = 'HOT';\n  return out;\n}\n\nexport function convertOffer");
    repo.commit('hotfix');
    repo.checkout('main');
    repo.git('merge', '-q', '--no-ff', '--no-edit', 'hotfix');
    const hot = repo.pins(['check', '--json'], { GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'pull_request', PINS_BASE_REF: 'main', PINS_PR_HEAD: repo.git('rev-parse', 'hotfix') });
    expect.soft(hot.json?.mode, 'hotfix: the pull request check').toBe('pull request');
    fails(hot, /lambda\/offers\.mjs \(watched\) changed with no declaration/, 'hotfix with an undeclared watched change');
  });

  test('AC-28 declare: its output, saved as allow/<card>.json, passes the check for the change it was made from (files, grants and permission lines together)', async ({}, ti) => {
    once(ti.project.name);
    const { repo } = fixture();
    repo.edit('lambda/auth/index.mjs', HONEST, HONEST_TO);
    addGrant(repo, 'auth', 'dynamodb:PutItem');
    repo.write('perm.txt', `${repo.read('perm.txt')}could not judge auth dynamodb:PutItem - name not readable (lambda/auth/index.mjs:9)\n`);
    const d = repo.declare('card-a');
    expect.soft(Object.keys(d).sort(), 'all three kinds').toEqual(['card', 'files', 'iam', 'permission_lines']);
    expect.soft(d.iam, 'the grant').toEqual([{ role: 'infra/aws_iam_role_policy.auth', line: GRANT }]);
    expect.soft(d.permission_lines, 'the permission line, without its place').toEqual(['could not judge auth dynamodb:PutItem - name not readable']);
    repo.allow('card-a', d);
    passes(repo.check(), 'declare round trip');
    repo.allow('card-a', { ...d, iam: [] });
    fails(repo.check(), /new IAM line with no declaration/, 'the same without the grant');
  });

  // ================================================================ the lock workflow (step 0)

  /** Runs acceptance-lock.yml's check script on a small repository: develop, a pull request branch, and lock refs. */
  function lockCheck(setup: (r: Repo) => { locks: Record<string, string> }): { status: number | null; out: string } {
    const r = new Repo();
    repos.push(r);
    r.write('pepla-web/e2e/acceptance/README.md', 'tests\n').write('pepla-web/e2e/acceptance/cards/card-a.md', 'notes\n').write('scripts/ci/check-permissions.py', '# p\n').write('scripts/ci/pick-acceptance-specs.py', '# p\n').write('.github/workflows/pepla-web.yml', 'name: x\n').write('.github/workflows/acceptance-lock.yml', 'name: y\n');
    r.commit('base');
    r.branch('pr');
    const { locks } = setup(r);
    for (const [name, sha] of Object.entries(locks)) r.git('update-ref', `refs/remotes/origin/acceptance-lock/${name}`, sha);
    const script = workflowStep('acceptance-lock.yml', 'owns_card');
    const res = spawnSync('bash', ['-e', '-c', script], { cwd: r.dir, encoding: 'utf8', env: cleanEnv({ BASE_SHA: r.git('rev-parse', 'develop'), HEAD_SHA: r.git('rev-parse', 'pr') }) });
    return { status: res.status, out: `${res.stdout}${res.stderr}` };
  }
  const commitWith = (r: Repo, files: Record<string, string>, msg: string) => { for (const [p, t] of Object.entries(files)) r.write(p, t); return r.commit(msg); };

  test('AC-29 Lock workflow: allow/<card>.json changes only under lock <card> or <card>.<n>, never under another card\'s lock, a lock-check lock or no lock', async ({}, ti) => {
    once(ti.project.name);
    const ok = lockCheck((r) => ({ locks: { 'card-a': commitWith(r, { [`${ALLOW}/card-a.json`]: '{}' }, 'a') } }));
    expect.soft(ok.status, `card-a's own lock\n${ok.out}`).toBe(0);
    const child = lockCheck((r) => ({ locks: { 'card-a.1': commitWith(r, { [`${ALLOW}/card-a.json`]: '{}' }, 'a1') } }));
    expect.soft(child.status, `card-a.1\n${child.out}`).toBe(0);
    const other = lockCheck((r) => ({ locks: { 'card-b': commitWith(r, { [`${ALLOW}/card-a.json`]: '{}' }, 'b') } }));
    expect.soft([other.status, /changes pepla-web\/e2e\/acceptance\/allow\/card-a\.json under lock card-b/.test(other.out)], `card-b may not\n${other.out}`).toEqual([1, true]);
    const lc = lockCheck((r) => ({ locks: { 'lock-check-x': commitWith(r, { [`${ALLOW}/card-a.json`]: '{}' }, 'lc') } }));
    expect.soft(lc.status, `a lock-check lock may not\n${lc.out}`).toBe(1);
    const none = lockCheck((r) => { commitWith(r, { [`${ALLOW}/card-a.json`]: '{}' }, 'builder'); return { locks: {} }; });
    expect.soft(none.status, `no lock may not\n${none.out}`).toBe(1);
    const sub = lockCheck((r) => ({ locks: { 'card-a': commitWith(r, { [`${ALLOW}/x/card-a.json`]: '{}' }, 'a') } }));
    expect.soft(sub.status, `no sub-folders in allow/\n${sub.out}`).toBe(1);
  });

  test('AC-30 Lock workflow: support/pins/ (watched.json and the checker), allow/README.md and allow/ledger-<sha>.json change only under pins or pins.<n>', async ({}, ti) => {
    once(ti.project.name);
    for (const f of [CONFIG, 'pepla-web/e2e/acceptance/support/pins/pins.mjs', `${ALLOW}/README.md`, `${ALLOW}/ledger-${'a'.repeat(40)}.json`]) {
      for (const [lock, want] of [['pins', 0], ['pins.3', 0], ['card-a', 1], ['pins-x', 1], ['lock-check-pins', 1], ['ledger-aaaa', 1]] as const) {
        const r = lockCheck((x) => ({ locks: { [lock]: commitWith(x, { [f]: 'x\n' }, 'c') } }));
        expect.soft(r.status, `${f} under ${lock}\n${r.out.slice(-400)}`).toBe(want);
      }
    }
  });

  test('AC-31 Lock workflow: the permission check, the spec picker and the Pepla web workflow need an accepted commit (F-5)', async ({}, ti) => {
    once(ti.project.name);
    for (const f of ['scripts/ci/check-permissions.py', 'scripts/ci/pick-acceptance-specs.py', '.github/workflows/pepla-web.yml']) {
      const none = lockCheck((r) => { commitWith(r, { [f]: '# changed\n' }, 'builder'); return { locks: {} }; });
      expect.soft([none.status, none.out.includes('is not an accepted commit')], `${f} with no lock\n${none.out.slice(-400)}`).toEqual([1, true]);
      const locked = lockCheck((r) => ({ locks: { 'card-a': commitWith(r, { [f]: '# changed\n' }, 'card-a lock') } }));
      expect.soft(locked.status, `${f} under a card's lock\n${locked.out.slice(-400)}`).toBe(0);
    }
    const other = lockCheck((r) => { commitWith(r, { 'scripts/ci/other.py': '# x\n', 'lambda/x.mjs': 'x\n' }, 'builder'); return { locks: {} }; });
    expect.soft(other.status, `control: other files need no lock\n${other.out}`).toBe(0);
  });

  test('AC-32 Lock workflow: a card\'s notes file still belongs to its own locks, lock-check locks still change only the workflow and README, only they change the workflow, and a merge that matches neither parent still fails', async ({}, ti) => {
    once(ti.project.name);
    const own = lockCheck((r) => ({ locks: { 'card-a.2': commitWith(r, { 'pepla-web/e2e/acceptance/cards/card-a.md': 'more\n' }, 'n') } }));
    expect.soft(own.status, `notes under card-a.2\n${own.out}`).toBe(0);
    const not = lockCheck((r) => ({ locks: { 'card-b': commitWith(r, { 'pepla-web/e2e/acceptance/cards/card-a.md': 'more\n' }, 'n') } }));
    expect.soft(not.status, `notes under card-b\n${not.out}`).toBe(1);
    const lc = lockCheck((r) => ({ locks: { 'lock-check-pins': commitWith(r, { '.github/workflows/acceptance-lock.yml': 'name: z\n', 'pepla-web/e2e/acceptance/README.md': 'r\n' }, 'lc') } }));
    expect.soft(lc.status, `lock-check-pins on the workflow and README\n${lc.out}`).toBe(0);
    const wfCard = lockCheck((r) => ({ locks: { 'card-a': commitWith(r, { '.github/workflows/acceptance-lock.yml': 'name: z\n' }, 'card lock on the lock check') } }));
    expect.soft(wfCard.status, `new: a card's lock may not change the lock check itself\n${wfCard.out}`).toBe(1);
    const lc2 = lockCheck((r) => ({ locks: { 'lock-check-pins': commitWith(r, { 'pepla-web/e2e/acceptance/x.spec.ts': 'x\n' }, 'lc') } }));
    expect.soft(lc2.status, `lock-check-pins on a spec\n${lc2.out}`).toBe(1);
    const merge = lockCheck((r) => {
      const a = commitWith(r, { 'pepla-web/e2e/acceptance/x.spec.ts': 'x\n' }, 'card-a lock');
      r.checkout('develop');
      r.branch('side');
      commitWith(r, { 'lambda/y.mjs': 'y\n' }, 'side');
      r.checkout('pr');
      r.git('merge', '-q', '--no-ff', '--no-edit', '--no-commit', 'side');
      r.write('pepla-web/e2e/acceptance/x.spec.ts', 'changed in the merge\n');
      r.commit('merge with an edit');
      return { locks: { 'card-a': a } };
    });
    expect.soft([merge.status, /matches neither parent/.test(merge.out)], `a merge that edits a locked file\n${merge.out.slice(-400)}`).toEqual([1, true]);
  });
});
