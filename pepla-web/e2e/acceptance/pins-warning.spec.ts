import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO } from './support/infra-harness';
import { ALLOW, Repo, baseRepo } from './support/pins/fixture';

/**
 * pins.5 (NH-379 spec, D-379.17 and section 10; Q-379.9 option a, taken by recommendation 22 Dec): a card may declare one exact
 * Marketplace warning line in its allow/<card>.json, as it already can a "could not judge" or "accepted" line. The line is the
 * one the permission check prints when a role may call a model but lacks aws-marketplace:ViewSubscriptions and Subscribe:
 *
 *   warning <function> <bedrock:InvokeModel | bedrock:InvokeModelWithResponseStream> - <MARKETPLACE text below, exactly>
 *
 * It is compared character for character, like every declared line. A new MISSING or KEY MISSING line, and any other new warning
 * line, is still refused and can still never be declared. Nothing here gives a right to anyone.
 *
 * Every test builds a small git repository with hr-portal's paths (support/pins/fixture.ts) and runs support/pins/pins.mjs on it as
 * a program, with the fixture's fake permission check. AC-8 reads this repository's allow/README.md, check-permissions.py and the Pins job. Nothing calls AWS or any AI.
 * Runs once at 1280, in CI only in the Pins job (PINS_JOB=1). Notes: cards/pins.md, section "NH-379: pins.5".
 */

const ON_DEV = process.env['ACCEPTANCE_TARGET'] === 'pepla-dev';
const IN_CI = !!process.env['CI'] || process.env['GITHUB_ACTIONS'] === 'true';
const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it reads git and text.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
  test.skip(IN_CI && process.env['PINS_JOB'] !== '1', 'In CI these run in the Pins job (whole history), not in the acceptance shards.');
};
const why = (r: { json?: any; out: string; err: string }) => (r.json?.problems ?? [r.err || r.out]).join('\n').slice(0, 3000);
const problems = (r: { json?: any }): string[] => r.json?.problems ?? [];
function fails(r: ReturnType<Repo['check']>, re: RegExp, how: string) {
  expect.soft(r.status, `${how}: the check fails with exit 1\n${why(r)}`).toBe(1);
  expect.soft(problems(r).some((p) => re.test(p)), `${how}: a problem says ${re}\n${why(r)}`).toBe(true);
}
function passes(r: ReturnType<Repo['check']>, how: string) {
  expect.soft(r.status, `${how}: the check passes\n${why(r)}`).toBe(0);
  expect.soft(problems(r), `${how}: no problem`).toEqual([]);
}
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The text check-permissions.py prints after a model call by a role without the two Marketplace rights (MARKETPLACE there). */
const MARKETPLACE = "could not judge: depends on the account's model subscription; the role lacks aws-marketplace:ViewSubscriptions and Subscribe";
/** A line as the real permission check prints it ("%-15s %s  %s  %s  %s  (%s)"), place in the code included. */
const printed = (kind: string, fn: string, action: string, detail: string, where: string) => `${kind.padEnd(15)} ${fn}  ${action}  -  ${detail}  (${where})`;
/** NH-379 section 10, word for word: the three lines allow/nh-379.json will hold. */
const W379 = `warning readRequestProof bedrock:InvokeModel - ${MARKETPLACE}`;
const A379_T = 'accepted readRequestProof textract:DetectDocumentText - off until NH-379 step C';
const A379_B = 'accepted readRequestProof bedrock:InvokeModel - off until NH-379 step C';
const WHERE = 'lambda/readRequestProof/index.mjs';

let repos: Repo[] = [];
const fixture = () => { const f = baseRepo(); repos.push(f.repo); return f; };
test.afterEach(() => { for (const r of repos) r.cleanup(); repos = []; });

/** Adds lines to the fake permission check's findings (perm.txt) on the working folder. */
const addPerm = (r: Repo, ...lines: string[]) => r.write('perm.txt', `${r.read('perm.txt')}${lines.join('\n')}\n`);
/** The three NH-379 lines as the real check prints them. */
const nh379Printed = () => [
  printed('warning', 'readRequestProof', 'bedrock:InvokeModel', MARKETPLACE, `${WHERE}:41`),
  printed('accepted', 'readRequestProof', 'textract:DetectDocumentText', 'off until NH-379 step C', `${WHERE}:30`),
  printed('accepted', 'readRequestProof', 'bedrock:InvokeModel', 'off until NH-379 step C', `${WHERE}:41`),
];

test.describe.configure({ timeout: 240_000 });

test.describe('pins.5 · one exact Marketplace warning line may be declared; every other new MISSING, KEY MISSING or warning line is still refused', () => {
  test('AC-1 NH-379\'s three lines (the Marketplace warning and two accepted lines), declared word for word as its spec gives them, pass; the declaration alone, before the build prints them, passes too', async ({}, ti) => {
    once(ti.project.name);
    const { repo } = fixture();
    repo.allow('nh-379', { card: 'nh-379', permission_lines: [W379, A379_T, A379_B], why: 'D-379.17' });
    passes(repo.check(), 'the lock lands before its build: an allow file holding the warning line is a valid declaration');
    addPerm(repo, ...nh379Printed());
    passes(repo.check(), 'the build prints the three lines (padded, with their place in the code) and the declaration carries them');
  });

  test('AC-2 The same Marketplace warning with no declaration fails as an undeclared line (it is declarable now), not as a finding that can never be declared', async ({}, ti) => {
    once(ti.project.name);
    const { repo } = fixture();
    addPerm(repo, nh379Printed()[0]);
    const r = repo.check();
    fails(r, new RegExp(`new permission line with no declaration: ${esc(W379)}$`), 'undeclared Marketplace warning');
    expect.soft(problems(r).some((p) => /can never be declared/.test(p)), `the warning is not called undeclarable\n${why(r)}`).toBe(false);
    repo.allow('nh-379', { card: 'nh-379', permission_lines: [A379_T], why: 'D-379.17' });
    addPerm(repo, nh379Printed()[1]);
    fails(repo.check(), new RegExp(`new permission line with no declaration: ${esc(W379)}$`), 'one accepted line declared, the warning beside it not');
  });

  test('AC-3 Character for character: a declared warning for another function, another model action, another case, one more character, the "-" left out or the text cut short, or declared by two cards, does not carry the printed line', async ({}, ti) => {
    once(ti.project.name);
    const variants: Array<[string, string]> = [
      ['another function', `warning readRequestProof2 bedrock:InvokeModel - ${MARKETPLACE}`],
      ['another model action', `warning readRequestProof bedrock:InvokeModelWithResponseStream - ${MARKETPLACE}`],
      ['another case', `warning readRequestProof bedrock:InvokeModel - ${MARKETPLACE.replace('Subscribe', 'subscribe')}`],
      ['one more character', `${W379}.`],
      ['the "-" left out', `warning readRequestProof bedrock:InvokeModel ${MARKETPLACE}`],
      ['the text cut short', W379.replace(' and Subscribe', '')],
    ];
    for (const [how, line] of variants) {
      const { repo } = fixture();
      addPerm(repo, nh379Printed()[0]);
      repo.allow('nh-379', { card: 'nh-379', permission_lines: [line], why: 'D-379.17' });
      const r = repo.check();
      expect.soft(r.status, `${how}: the check fails\n${why(r)}`).toBe(1);
    }
    const { repo } = fixture();
    addPerm(repo, nh379Printed()[0]);
    repo.allow('nh-379', { card: 'nh-379', permission_lines: [W379], why: 'D-379.17' });
    repo.allow('nh-380', { card: 'nh-380', permission_lines: [W379], why: 'other' });
    fails(repo.check(), /two active declarations add permission line "warning readRequestProof bedrock:InvokeModel/, 'two cards declare the same warning line');
    repo.remove(`${ALLOW}/nh-380.json`);
    passes(repo.check(), 'control: one card declares it');
  });

  test('AC-4 Any other warning is still refused and can never be declared, even word for word: another text, the Marketplace text on a call that is not a model call, with more after it, in another case, with a resource or no "-", or for a function name of two words', async ({}, ti) => {
    once(ti.project.name);
    const others: Array<[string, string, string]> = [
      ['another warning text (the fixture\'s own kind)', printed('warning', 'offers2', 'bedrock:InvokeModel', 'depends on the subscription', 'lambda/offers.mjs:12'), 'warning offers2 bedrock:InvokeModel - depends on the subscription'],
      ['the Marketplace text on a non-model call', printed('warning', 'auth', 's3:GetObject', MARKETPLACE, 'lambda/auth/index.mjs:12'), `warning auth s3:GetObject - ${MARKETPLACE}`],
      ['the Marketplace text with more after it', printed('warning', 'readRequestProof', 'bedrock:InvokeModel', `${MARKETPLACE}; and more`, `${WHERE}:41`), `warning readRequestProof bedrock:InvokeModel - ${MARKETPLACE}; and more`],
      ['the Marketplace text in another case', printed('warning', 'readRequestProof', 'bedrock:InvokeModel', MARKETPLACE.replace('Subscribe', 'subscribe'), `${WHERE}:41`), `warning readRequestProof bedrock:InvokeModel - ${MARKETPLACE.replace('Subscribe', 'subscribe')}`],
      ['no "-" where the resource goes', `warning         readRequestProof  bedrock:InvokeModel  ${MARKETPLACE}  (${WHERE}:41)`, `warning readRequestProof bedrock:InvokeModel ${MARKETPLACE}`],
      ['a function name of two words', printed('warning', 'read RequestProof', 'bedrock:InvokeModel', MARKETPLACE, `${WHERE}:41`), `warning read RequestProof bedrock:InvokeModel - ${MARKETPLACE}`],
      ['the Marketplace text on a bedrock action that is not one of the two model calls', printed('warning', 'readRequestProof', 'bedrock:InvokeModelAsync', MARKETPLACE, `${WHERE}:41`), `warning readRequestProof bedrock:InvokeModelAsync - ${MARKETPLACE}`],
      ['a resource where the Marketplace warning has none', `warning         readRequestProof  bedrock:InvokeModel  arn:aws:bedrock:*  ${MARKETPLACE}  (${WHERE}:41)`, `warning readRequestProof bedrock:InvokeModel arn:aws:bedrock:* ${MARKETPLACE}`],
    ];
    for (const [how, raw, line] of others) {
      const { repo } = fixture();
      addPerm(repo, raw);
      fails(repo.check(), new RegExp(`new permission finding that can never be declared: ${esc(line)}$`), `${how}, undeclared`);
      repo.allow('card-a', { card: 'card-a', permission_lines: [line] });
      const r = repo.check();
      fails(r, new RegExp(`card-a\\.json: permission line "${esc(line)}"`), `${how}, declared: the allow file is refused`);
      const d = repo.declare('card-x');
      expect.soft(d.permission_lines ?? [], `${how}: declare leaves it out`).not.toContain(line);
    }
  });

  test('AC-5 MISSING and KEY MISSING are unchanged: a new one fails, can never be declared, and an allow file that declares one is refused', async ({}, ti) => {
    once(ti.project.name);
    const lines: Array<[string, string]> = [
      ['MISSING         readRequestProof  s3:GetObject  bucket/x  the role has no right  (lambda/readRequestProof/index.mjs:20)', 'MISSING readRequestProof s3:GetObject bucket/x the role has no right'],
      [`MISSING         readRequestProof  bedrock:InvokeModel  -  ${MARKETPLACE}  (lambda/readRequestProof/index.mjs:41)`, `MISSING readRequestProof bedrock:InvokeModel - ${MARKETPLACE}`],
      ['KEY MISSING     readRequestProof  s3:GetObject  bucket/x  key k: the role may not use kms:Decrypt  (lambda/readRequestProof/index.mjs:20)', 'KEY MISSING readRequestProof s3:GetObject bucket/x key k: the role may not use kms:Decrypt'],
    ];
    for (const [raw, line] of lines) {
      const { repo } = fixture();
      addPerm(repo, raw);
      fails(repo.check(), new RegExp(`new permission finding that can never be declared: ${esc(line)}$`), `${line.split(' ')[0]} undeclared`);
      repo.allow('card-a', { card: 'card-a', permission_lines: [line] });
      fails(repo.check(), new RegExp(`card-a\\.json: permission line "${esc(line)}"`), `${line.split(' ')[0]} declared`);
      repo.allow('card-a', { card: 'card-a', permission_lines: [W379, line] });
      fails(repo.check(), new RegExp(`card-a\\.json: permission line "${esc(line)}"`), `${line.split(' ')[0]} declared beside a valid warning line`);
    }
  });

  test('AC-6 The warnings count moves exactly as its lines: one declared warning line with the count moving by two fails; by one passes', async ({}, ti) => {
    once(ti.project.name);
    const { repo } = fixture();
    // The start's fake permission check learns to add hidden warnings from perm-warn-extra.txt (the start's copy is the one run).
    repo.checkout('develop');
    repo.edit('scripts/ci/check-permissions.py', 'cnj = pathlib.Path(a.root, "perm-cnj-extra.txt")', 'wx = pathlib.Path(a.root, "perm-warn-extra.txt")\nkinds["warning"] += int(wx.read_text()) if wx.exists() else 0\ncnj = pathlib.Path(a.root, "perm-cnj-extra.txt")');
    repo.git('commit', '-q', '-a', '--amend', '--no-edit');
    repo.git('checkout', '-q', '-B', 'pr', 'develop');
    repo.allow('nh-379', { card: 'nh-379', permission_lines: [W379], why: 'D-379.17' });
    addPerm(repo, nh379Printed()[0]);
    passes(repo.check(), 'control: one line, count up by one');
    repo.write('perm-warn-extra.txt', '1');
    fails(repo.check(), /the "warnings" count moved from 1 to 3, but its lines say 2/, 'count up by two with one line');
  });

  test('AC-7 declare puts the Marketplace warning in permission_lines with no "cannot be declared" note, and its output saved as the allow file passes; the merge then spends it in the ledger', async ({}, ti) => {
    once(ti.project.name);
    const { repo } = fixture();
    addPerm(repo, ...nh379Printed());
    repo.write(`${WHERE}`, 'export const handler = async () => ({});\n'); // the build's own code (the ledger runs the permission check only for a change under lambda/, infra/ or scripts/ci/)
    const r = repo.pins(['declare', '--card', 'nh-379', '--why', 'D-379.17']);
    expect.soft(r.status, `declare runs\n${r.err}`).toBe(0);
    expect.soft(r.err, 'no note says the warning cannot be declared').not.toMatch(/cannot be declared/);
    const d = JSON.parse(r.out || '{}');
    expect.soft([...(d.permission_lines ?? [])].sort(), 'the three lines, as the spec gives them').toEqual([W379, A379_T, A379_B].sort());
    repo.allow('nh-379', r.out);
    passes(repo.check(), 'declare\'s output passes');
    repo.commit('nh-379: build and declaration');
    const m = repo.mergeIntoDevelop('pr');
    const l = repo.pins(['ledger', '--json']);
    expect.soft(l.status, `the ledger passes\n${(l.json?.problems ?? [l.err]).join('\n')}`).toBe(0);
    expect.soft(l.json?.spent?.[`${ALLOW}/nh-379.json`], 'the merge spends the declaration').toBe(m);
  });

  test('AC-8 This repository: allow/README.md no longer says a warning can never be declared and names the one that can, in the permission check\'s exact words; the Pins job runs this file', async ({}, ti) => {
    once(ti.project.name);
    const readme = readFileSync(join(REPO, 'pepla-web', 'e2e', 'acceptance', 'allow', 'README.md'), 'utf8');
    expect.soft(readme, 'the old rule is gone').not.toContain('A new MISSING, KEY MISSING or warning finding can never be declared.');
    expect.soft(readme, 'the Marketplace text, as the permission check prints it').toContain(MARKETPLACE);
    const py = readFileSync(join(REPO, 'scripts', 'ci', 'check-permissions.py'), 'utf8');
    expect.soft(py, 'the permission check still prints that text (else this lock declares a line that never comes)').toContain(`"${MARKETPLACE}"`);
    const wf = readFileSync(join(REPO, '.github', 'workflows', 'pepla-web.yml'), 'utf8');
    const job = /\n {2}pins:\n([\s\S]*?)\n {2}acceptance:\n/.exec(wf)?.[1] ?? '';
    const cmd = /npm run e2e:acceptance -- [^\n]*/.exec(job)?.[0] ?? '';
    expect.soft(cmd.split(/\s+/), `the Pins job's test command runs pins-warning.spec.ts ("${cmd}")`).toContain('pins-warning.spec.ts');
  });

  // Child lock pins.7 (NH-545, 1 Jan 2027): a function that reuses shared reads prints one line for each place in the code, often the same words. Notes: cards/pins.md.
  const J = 'could not judge phoneHr dynamodb:Query - name not readable';
  const places = (...at: string[]) => at.map((where) => printed('could not judge', 'phoneHr', 'dynamodb:Query', 'name not readable', where));
  test('AC-9 pins.7: a line printed three times is declared three times: exactly three passes; one, two or four fail, and so does a third that nobody declared', async ({}, ti) => {
    once(ti.project.name);
    const check = (declared: number, print: number) => {
      const { repo } = fixture();
      repo.allow('nh-545', { card: 'nh-545', permission_lines: Array(declared).fill(J), why: 'pins.7' });
      if (print) addPerm(repo, ...places('lambda/a.mjs:1', 'lambda/b.mjs:2', 'lambda/c.mjs:3', 'lambda/d.mjs:4').slice(0, print));
      return repo.check();
    };
    passes(check(3, 0), 'the lock lands before its build');
    passes(check(3, 3), 'declared as often as printed');
    passes(check(1, 1), 'control: once and once');
    fails(check(1, 3), /declared once and printed more often: could not judge phoneHr/, 'declared once, printed three times');
    fails(check(2, 3), /declared 2 times and printed more often: could not judge phoneHr/, 'declared twice, printed three times');
    fails(check(4, 3), /nh-545: this change carries 3 of the 4 declared lines/, 'declared four times, printed three times');
  });

  test('AC-10 pins.7: a repeated line of one card does not lend itself to another line, or to a second card', async ({}, ti) => {
    once(ti.project.name);
    const other = 'could not judge phoneHr dynamodb:Scan - input not readable';
    const { repo } = fixture();
    repo.allow('nh-545', { card: 'nh-545', permission_lines: [J, J, other], why: 'pins.7' });
    addPerm(repo, ...places('lambda/a.mjs:1', 'lambda/b.mjs:2', 'lambda/c.mjs:3'));
    fails(repo.check(), /printed more often: could not judge phoneHr dynamodb:Query/, 'three of one line in place of two and one other');
    const two = fixture().repo;
    two.allow('nh-545', { card: 'nh-545', permission_lines: [J], why: 'pins.7' });
    two.allow('nh-546', { card: 'nh-546', permission_lines: [J], why: 'pins.7' });
    addPerm(two, ...places('lambda/a.mjs:1', 'lambda/b.mjs:2'));
    fails(two.check(), /two active declarations add permission line "could not judge phoneHr/, 'two cards, one line each');
  });

  test('AC-11 pins.7: what declare prints for a repeated line passes as it is, and the merge spends it whole', async ({}, ti) => {
    once(ti.project.name);
    const { repo } = fixture();
    addPerm(repo, ...places('lambda/a.mjs:1', 'lambda/b.mjs:2'));
    repo.write('lambda/phoneHr/index.mjs', 'export const handler = async () => ({});\n');
    const r = repo.pins(['declare', '--card', 'nh-545', '--why', 'pins.7']);
    expect.soft(JSON.parse(r.out || '{}').permission_lines, `declare lists both\n${r.err}`).toEqual([J, J]);
    repo.allow('nh-545', r.out);
    passes(repo.check(), "declare's output passes");
    repo.commit('nh-545: build and declaration');
    const m = repo.mergeIntoDevelop('pr');
    const l = repo.pins(['ledger', '--json']);
    expect.soft(l.status, `the ledger passes\n${(l.json?.problems ?? [l.err]).join('\n')}`).toBe(0);
    expect.soft(l.json?.spent?.[`${ALLOW}/nh-545.json`], 'the merge spends the declaration').toBe(m);
  });
});
