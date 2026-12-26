import { expect, test } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { INFRA, REPO, attributes, blocks, tfFiles } from './support/infra-harness';
import { baseRepo, type Repo } from './support/pins/fixture';
import { PINS_MJS, arnOf, denies, owners, writers, type Cond, type Request } from './support/nh-436-b/bus';

/**
 * NH-436 (ER-09 follow-up, S-1) step B, lock nh-436-b, together with child lock pins.4 (one commit, pushed under both names).
 * Spec: onboarding-cards/specs/NH-436.md D-436.6 to D-436.8 and AC-B1 to AC-B5 (spec checks NH-436-spec-check.md and -r2.md).
 * The contract the tests pin beyond the spec's words is in cards/nh-436-b.md (T-436B.1 to T-436B.8).
 *
 * Only the real sender may put request.* events on the onboarding bus: one Deny on the bus (no role is edited). AC-B1 reads the one
 * policy from Terraform, AC-B2 evaluates it on every writer role, AC-B3 reads the apply-role template, AC-B5a and AC-B5b are the
 * pins side (child lock pins.4: pins.mjs reads aws_cloudwatch_event_bus_policy statement by statement; allow/nh-436-b.json declares
 * the policy). Nothing calls AWS or any AI; nothing opens the app. They run once, at 1280, before merge.
 * AC-B4 is the existing dev test nh-373-mail AC-B6 (the real sender gets through the Deny): not a new test. A second dev test that
 * the Deny is live is not written: it would need events:DescribeEventBus on the CI dev login, which the login has not been given
 * (D-436 AC-B4: no new right is granted for it).
 */

const ON_DEV = process.env['ACCEPTANCE_TARGET'] === 'pepla-dev';
const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it reads files and runs the checker.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};

const CARD = 'nh-436-b';
const BUS_FILE = 'infra/people-bus-policy.tf';
const TPL = 'bootstrap/modules/tf-apply-policy/policy.json.tftpl';
const STREAM = 'people_change_stream';
const AUDIT = ['reveal_my_field', 'person_requests_read', 'reveal_request_value', 'reveal_person_field'];
const REQUEST_TYPES = ['request.created', 'request.approved', 'request.declined', 'request.cancelled'];
const TWO = ['events:PutPermission', 'events:RemovePermission'];
const ONBOARDING_BUS = /(?:aws_cloudwatch_event_bus\.naleko_onboarding\.(?:name|id)|"naleko-onboarding")/;

/** Every Terraform file of the two stacks that can name the bus (the root of each, as the other infra tests read them). */
const stackFiles = () => [...tfFiles(INFRA), ...tfFiles(join(REPO, 'talent-flow-infra'))];

/** The bus policies and bus permissions that name the onboarding bus, read from Terraform. */
function onBus(type: string) {
  return blocks(stackFiles(), 'resource').filter((b) => b.labels[0] === type && ONBOARDING_BUS.test(attributes(b.body).get('event_bus_name') ?? ''));
}

/** Should a "this pull request changes only these things" test still judge? (pins.mjs own-pr-only: true until the card's build has merged.) */
function judging(paths: string[]): boolean {
  const r = spawnSync(process.execPath, [PINS_MJS, 'own-pr-only', '--card', CARD, '--paths', [...paths, `pepla-web/e2e/acceptance/${CARD}.spec.ts`].join(','), '--root', REPO], { cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  let j: { judge?: boolean } = {};
  try { j = JSON.parse(r.stdout); } catch { /* fail closed below */ }
  expect(typeof j.judge, `own-pr-only answers (exit ${r.status}): ${r.stdout}${r.stderr}`).toBe('boolean');
  return j.judge !== false;
}

type Stmt = { line: string; resource: string; cond: Cond; principal: string };
/** The one Deny statement of the policy, as pins.mjs prints it ("Deny <action> <resource> <condition> principal=<who>"), and the other lines. */
function readPolicy(): { owner: string; label: string; lines: string[]; stmt: Stmt | undefined; statements: string[] } {
  const found = onBus('aws_cloudwatch_event_bus_policy');
  const label = found.length === 1 ? found[0]!.labels[1]! : '';
  const owner = `infra/aws_cloudwatch_event_bus_policy.${label}`;
  const lines = owners()[owner]?.lines ?? [];
  const statements = lines.filter((l) => /^(Allow|Deny) /.test(l));
  const m = /^Deny events:PutEvents (\S+) (\{.*\}) principal=(.+)$/.exec(statements[0] ?? '');
  const stmt = m ? { line: statements[0]!, resource: m[1]!, cond: JSON.parse(m[2]!) as Cond, principal: m[3]! } : undefined;
  return { owner, label, lines, stmt, statements };
}

/** One value or a one-item list read the same way; keys sorted: so the way the builder writes the same thing does not matter. */
const norm = (v: unknown): unknown => (Array.isArray(v) ? (v.length === 1 ? norm(v[0]) : v.map(norm).sort()) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v as object).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, norm(x)])) : v);

const EXPECTED_COND: Cond = {
  'ForAnyValue:StringEquals': { 'events:source': ['naleko.people'] },
  'ForAnyValue:StringLike': { 'events:detail-type': ['request.*'] },
  ArnNotEquals: { 'aws:PrincipalArn': arnOf(STREAM) },
};

test.describe('NH-436 step B: only the people stream may put request.* events on the onboarding bus (reads files and runs the checker, at 1280)', () => {
  test('AC-B1 One Deny on the onboarding bus, exactly D-436.6: one bus policy in infra/people-bus-policy.tf, no bus permission, one statement (Deny, events:PutEvents, the bus ARN, source naleko.people, detail type request.*, not the people stream role), no Allow', async ({}, ti) => {
    once(ti.project.name);
    test.setTimeout(4 * 60_000);
    const policies = onBus('aws_cloudwatch_event_bus_policy');
    expect.soft(policies.length, 'exactly one aws_cloudwatch_event_bus_policy names the onboarding bus (none, or a second one, fails)').toBe(1);
    expect.soft(onBus('aws_cloudwatch_event_permission').map((b) => relative(REPO, b.file)), 'no aws_cloudwatch_event_permission names the onboarding bus').toEqual([]);
    expect.soft(policies.map((b) => relative(REPO, b.file)), `the policy is in ${BUS_FILE} (a new file, no older file is edited)`).toEqual([BUS_FILE]);
    expect(policies.length, 'a bus policy to read').toBe(1);
    const p = readPolicy();
    expect(existsSync(join(REPO, BUS_FILE)), `${BUS_FILE} is there`).toBe(true);
    expect(p.lines.length, `pins.mjs reads the policy (owner ${p.owner}): its lines\n${Object.keys(owners()).filter((k) => /event_bus|event_permission/.test(k)).join('\n')}`).toBeGreaterThan(0);
    expect.soft(p.statements.length, `exactly one statement, no Allow:\n${p.statements.join('\n')}`).toBe(1);
    expect.soft(p.statements.filter((l) => l.startsWith('Allow ')), 'no Allow statement').toEqual([]);
    expect.soft(p.lines.filter((l) => !/^(Allow|Deny) /.test(l)).map((l) => l.replace(/\.(name|id)$/, '.name')), 'the only other line names the bus').toEqual(['event_bus_name = aws_cloudwatch_event_bus.naleko_onboarding.name']);
    expect(p.stmt, `the statement is a Deny of exactly events:PutEvents:\n${p.statements[0]}`).toBeTruthy();
    expect.soft(p.stmt!.resource, 'on the onboarding bus ARN').toBe('aws_cloudwatch_event_bus.naleko_onboarding.arn');
    expect.soft(norm(p.stmt!.cond), 'the three conditions of D-436.6, nothing more: source naleko.people, detail type request.*, and the principal is not aws_iam_role.people_change_stream.arn (not a name string, not a wildcard)').toEqual(norm(EXPECTED_COND));
    expect.soft(['"*"', '{"AWS":"*"}'], 'Principal is everyone in the account').toContain(p.stmt!.principal);
  });

  test('AC-B2 The Deny refuses the right calls: every other writer role is refused for naleko.people + request.*, the batch that mixes one is refused whole; the people stream, the four audit senders and other sources are not', async ({}, ti) => {
    once(ti.project.name);
    test.setTimeout(4 * 60_000);
    const { stmt } = readPolicy();
    expect(stmt, 'the policy of AC-B1 is there to evaluate').toBeTruthy();
    const cond = stmt!.cond;
    const all = writers();
    // The writers are read from Terraform (every inline policy that allows events:PutEvents on the onboarding bus), so a writer added later is judged too.
    expect.soft(all, 'the people stream is a writer').toContain(STREAM);
    expect.soft(AUDIT.filter((a) => !all.includes(a)), 'the four audit senders are writers').toEqual([]);
    const others = all.filter((r) => r !== STREAM);
    expect.soft(others.length, `the other writer roles read from Terraform (${others.join(', ')})`).toBeGreaterThanOrEqual(10);
    const say = (principal: string, entries: Request['entries']) => denies(cond, { principal, entries });
    let refusals = 0;
    for (const role of others) for (const type of REQUEST_TYPES) {
      const refused = say(arnOf(role), [{ source: 'naleko.people', type }]);
      refusals += refused ? 1 : 0;
      expect.soft(refused, `${role} putting naleko.people ${type} is refused`).toBe(true);
    }
    expect.soft(refusals, 'the refusals were counted (a policy that refuses nothing fails)').toBe(others.length * REQUEST_TYPES.length);
    // A role nobody has made yet is refused too (the policy covers future writers).
    expect.soft(say(arnOf('a_writer_added_later'), [{ source: 'naleko.people', type: 'request.created' }]), 'a role that is not in Terraform yet is refused').toBe(true);
    // The batch: an allowed person.* entry with a request.* entry from another role is refused whole (D-436.6, accepted).
    expect.soft(say(arnOf('reveal_person_field'), [{ source: 'naleko.people', type: 'person.field_shown' }, { source: 'naleko.people', type: 'request.created' }]), 'a two-entry call from reveal_person_field (person.field_shown + request.created) is refused').toBe(true);
    // The people stream puts every type its code makes, request.* and person.* and job.changed.
    const code = readFileSync(join(REPO, 'lambda', 'shared', 'people-events.mjs'), 'utf8');
    const types = [...new Set([...code.matchAll(/'((?:person|request|job)\.[a-z_]+)'/g)].map((m) => m[1]!))].sort();
    expect.soft(REQUEST_TYPES.filter((t) => !types.includes(t)), 'the stream code makes the four request.* types').toEqual([]);
    expect.soft(types.filter((t) => t.startsWith('person.')).length, `and person.* types (${types.join(', ')})`).toBeGreaterThanOrEqual(3);
    for (const type of types) expect.soft(say(arnOf(STREAM), [{ source: 'naleko.people', type }]), `the people stream putting naleko.people ${type} is not refused`).toBe(false);
    expect.soft(say(arnOf(STREAM), [{ source: 'naleko.people', type: 'request.created' }, { source: 'naleko.people', type: 'person.created' }]), 'the people stream putting a mixed batch is not refused').toBe(false);
    // The four audit senders keep sending person.* (what their code sends).
    for (const role of AUDIT) for (const type of ['person.field_shown', 'person.proof_opened']) {
      expect.soft(say(arnOf(role), [{ source: 'naleko.people', type }]), `${role} putting naleko.people ${type} is not refused`).toBe(false);
    }
    // Any writer putting a source of its own (create_employee sends naleko.onboarding), and another source's request.* names, are not refused.
    for (const role of all) {
      expect.soft(say(arnOf(role), [{ source: 'naleko.onboarding', type: 'employee.invited' }]), `${role} putting its own source is not refused`).toBe(false);
      expect.soft(say(arnOf(role), [{ source: 'naleko.hiring', type: 'request.created' }]), `${role} putting request.created from another source is not refused (the source line is checked)`).toBe(false);
    }
  });

  test('AC-B3 The apply role can make the policy and nothing else is added: policy.json.tftpl holds events:PutPermission and events:RemovePermission in the statement that holds the other events: writes, and differs from develop\'s only by those two', async ({}, ti) => {
    once(ti.project.name);
    test.setTimeout(4 * 60_000);
    type Statement = { Sid: string; Effect: string; Action: string | string[]; Resource?: string | string[] };
    const render = (text: string): { Statement: Statement[] } => JSON.parse(text.replace(/(\$?)\$\{([^}]*)\}/g, (all, esc: string) => (esc ? all : 'x')));
    const list = (a: string | string[]) => (Array.isArray(a) ? a : [a]);
    const now = render(readFileSync(join(REPO, TPL), 'utf8'));
    const manage = now.Statement.find((s) => s.Sid === 'ManageStackResources');
    expect(manage, 'the statement ManageStackResources is there').toBeTruthy();
    for (const a of TWO) {
      expect.soft(list(manage!.Action).filter((x) => x === a).length, `${a} is in ManageStackResources once`).toBe(1);
      expect.soft(now.Statement.filter((s) => s.Sid !== 'ManageStackResources' && list(s.Action).includes(a)).map((s) => s.Sid), `${a} is in no other statement`).toEqual([]);
    }
    expect.soft(manage!.Effect, 'the statement is an Allow').toBe('Allow');
    expect.soft(list(manage!.Resource ?? []).filter((r) => /^arn:aws:events:x:x:\*$/.test(r)).length, 'its resources include the account\'s events resources (the bus), as for the other events: writes').toBe(1);
    expect.soft(list(manage!.Action).filter((x) => /^events:(PutRule|PutTargets|CreateEventBus)$/.test(x)).length, 'the other events: writes sit in the same statement').toBe(3);
    expect.soft(now.Statement.filter((s) => s.Effect === 'Deny' && list(s.Action).some((a) => /^events:/.test(a))).map((s) => s.Sid), 'no Deny statement of the template takes the events: actions away').toEqual([]);
    for (const env of ['dev', 'prod']) {
      expect.soft(readFileSync(join(REPO, 'bootstrap', env, 'main.tf'), 'utf8'), `bootstrap/${env} still uses the shared module`).toMatch(/source\s*=\s*"\.\.\/modules\/tf-apply-policy"/);
    }
    // Differs from the start only by the two actions: until the card's build has merged (afterwards the start already holds them).
    if (judging([TPL, BUS_FILE])) {
      const start = spawnSync(process.execPath, ['--input-type=module', '-e', `import { findStart } from ${JSON.stringify(`file://${PINS_MJS}`)}; process.stdout.write(findStart(${JSON.stringify(REPO)}));`], { cwd: REPO, encoding: 'utf8' });
      expect(start.status, `the start of this pull request is known: ${start.stderr}`).toBe(0);
      const was = spawnSync('git', ['show', `${start.stdout.trim()}:${TPL}`], { cwd: REPO, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
      expect(was.status, `the template at the start: ${was.stderr}`).toBe(0);
      const without = (p: { Statement: Statement[] }) => JSON.stringify(p.Statement.map((s) => ({ ...s, Action: list(s.Action).filter((a) => !TWO.includes(a)) })));
      expect(without(now), 'nothing but those two actions differs from the start (no other action, resource, statement or condition)').toBe(without(render(was.stdout)));
    }
  });

  test('AC-B5a This tree: pins.mjs reads the bus policy statement by statement, and allow/nh-436-b.json declares exactly its lines (no files, no permission lines)', async ({}, ti) => {
    once(ti.project.name);
    test.setTimeout(4 * 60_000);
    const known = spawnSync(process.execPath, ['--input-type=module', '-e', `import { IAM_TYPES, NOT_IAM } from ${JSON.stringify(`file://${PINS_MJS}`)}; process.stdout.write(JSON.stringify([IAM_TYPES.has('aws_cloudwatch_event_bus_policy'), NOT_IAM.has('aws_cloudwatch_event_bus_policy'), IAM_TYPES.has('aws_cloudwatch_event_permission')]));`], { encoding: 'utf8' });
    expect.soft(JSON.parse(known.stdout || '[]'), 'the checker lists aws_cloudwatch_event_bus_policy as IAM (and not as "not IAM"), next to aws_cloudwatch_event_permission').toEqual([true, false, true]);
    const p = readPolicy();
    expect.soft(p.statements.length === 1 && /^Deny events:PutEvents /.test(p.statements[0]!), `pins.mjs iam prints the policy as a statement line:\n${p.lines.join('\n')}`).toBe(true);
    const file = join(REPO, 'pepla-web', 'e2e', 'acceptance', 'allow', `${CARD}.json`);
    expect(existsSync(file), `allow/${CARD}.json is in the lock`).toBe(true);
    const d = JSON.parse(readFileSync(file, 'utf8'));
    expect.soft(d.card, 'its card is its file name').toBe(CARD);
    expect.soft(Object.keys(d).filter((k) => !['card', 'iam', 'why'].includes(k)), 'no files, no permission_lines (the permission check line does not move for step B)').toEqual([]);
    if (judging([BUS_FILE, TPL])) {
      const declared = (d.iam ?? []).map((g: { role: string; line: string }) => `${g.role}\n${g.line}`).sort();
      const made = p.lines.map((l) => `${p.owner}\n${l}`).sort();
      expect.soft(declared, 'it declares exactly the lines of the policy as the checker reads them now (no spare allowance, none missing)').toEqual(made);
    }
  });

  test('AC-B5b The checker learns the type under this lock: an undeclared bus policy fails with its lines (not "unknown type"), the same policy declared passes, and any change to a declared policy fails', async ({}, ti) => {
    once(ti.project.name);
    test.setTimeout(6 * 60_000);
    const POLICY = (o: { principal?: string; types?: string; source?: string; extra?: string } = {}) => `resource "aws_cloudwatch_event_bus_policy" "only_stream" {
  event_bus_name = aws_cloudwatch_event_bus.naleko_onboarding.name
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "OnlyThePeopleStreamSendsRequestEvents"
      Effect    = "Deny"
      Principal = "*"
      Action    = "events:PutEvents"
      Resource  = aws_cloudwatch_event_bus.naleko_onboarding.arn
      Condition = {
        "ForAnyValue:StringEquals" = { "events:source" = ["${o.source ?? 'naleko.people'}"] }
        "ForAnyValue:StringLike"   = { "events:detail-type" = ["${o.types ?? 'request.*'}"] }
        ArnNotEquals               = { "aws:PrincipalArn" = ${o.principal ?? 'aws_iam_role.people_change_stream.arn'} }
      }
    }${o.extra ?? ''}]
  })
}
`;
    const repos: Repo[] = [];
    try {
      const make = (text: string) => { const { repo } = baseRepo(); repos.push(repo); repo.write(BUS_FILE, text); return repo; };
      const problems = (r: ReturnType<Repo['check']>) => (r.json?.problems as string[] | undefined) ?? [r.err || r.out];
      const text = (r: ReturnType<Repo['check']>) => problems(r).join('\n').slice(0, 3000);
      // 1. Undeclared: fails, and says what the policy adds line by line.
      const a = make(POLICY());
      const first = a.check();
      expect.soft(first.status, `an undeclared bus policy fails with exit 1\n${text(first)}`).toBe(1);
      expect.soft(problems(first).some((l) => /does not know|looks like IAM/.test(l)), `the checker knows the type (no "does not know")\n${text(first)}`).toBe(false);
      expect.soft(problems(first).some((l) => /new IAM line with no declaration: infra\/aws_cloudwatch_event_bus_policy\.only_stream: Deny events:PutEvents aws_cloudwatch_event_bus\.naleko_onboarding\.arn .*aws_iam_role\.people_change_stream\.arn.*principal="\*"/.test(l)), `the Deny line is named with its conditions and principal\n${text(first)}`).toBe(true);
      expect.soft(problems(first).some((l) => /new IAM line with no declaration: infra\/aws_cloudwatch_event_bus_policy\.only_stream: event_bus_name = aws_cloudwatch_event_bus\.naleko_onboarding\.name/.test(l)), `the bus line is named\n${text(first)}`).toBe(true);
      // 2. Declared with pins.mjs declare (as the test writer made allow/nh-436-b.json): passes.
      const decl = a.declare('card-x');
      expect.soft((decl.iam ?? []).length, 'declare prints two lines for the policy (the Deny statement and the bus)').toBe(2);
      a.allow('card-x', decl);
      const ok = a.check();
      expect.soft([ok.status, problems(ok).filter((l) => !/^$/.test(l) && ok.status !== 0)], `the declared policy passes\n${text(ok)}`).toEqual([0, []]);
      // 3. A change to the declared policy fails: each is a new line the declaration does not hold.
      const changes: [string, string][] = [
        ['the exception names another role', POLICY({ principal: 'aws_iam_role.create_employee.arn' })],
        ['the exception is a wildcard string', POLICY({ principal: '"*"' })],
        ['the detail type is only request.created (misses later request types)', POLICY({ types: 'request.created' })],
        ['the source is another source', POLICY({ source: 'naleko.onboarding' })],
        ['an Allow statement is added', POLICY({ extra: `, { Sid = "LetEveryoneIn", Effect = "Allow", Principal = "*", Action = "events:PutEvents", Resource = aws_cloudwatch_event_bus.naleko_onboarding.arn }` })],
      ];
      for (const [how, tf] of changes) {
        const r = make(tf);
        r.allow('card-x', decl);
        const res = r.check();
        expect.soft(res.status, `${how}: the check fails with exit 1\n${text(res)}`).toBe(1);
        expect.soft(problems(res).some((l) => /new IAM line with no declaration: infra\/aws_cloudwatch_event_bus_policy\.only_stream: /.test(l)), `${how}: the new line is named\n${text(res)}`).toBe(true);
      }
      // 4. A bus policy with a second statement hidden in a list, or a policy that cannot be read, is not passed by a stale declaration.
      const stale = make(POLICY({ extra: `, { Sid = "More", Effect = "Deny", Principal = "*", Action = "events:PutEvents", Resource = aws_cloudwatch_event_bus.naleko_onboarding.arn }` }));
      stale.allow('card-x', decl);
      expect.soft(stale.check().status, 'a second statement beside the declared one fails').toBe(1);
    } finally {
      for (const r of repos) r.cleanup();
    }
  });
});
