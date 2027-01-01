import { nh463Landing, nh463MoveProblems } from './support/nh-463/older'; // child lock nh-463.1
import { nh472Landing, nh472MoveProblems } from './support/nh-472/older'; // child lock nh-472.1
import { nh466Landing, nh466MoveProblems } from './support/nh-466/older'; // child lock nh-466.1
import { nh527Landing, nh527MoveProblems } from './support/nh-527/older'; // child lock nh-527.1
import { nh545Landing, nh545MoveProblems } from './support/nh-545/older'; // child lock nh-545.1
import { nh465Landing, nh465MoveProblems } from './support/nh-465/older'; // child lock nh-465.1
import { nh505Landing, nh505MoveProblems } from './support/nh-505/older'; // child lock nh-505.1
import { nh470Landing, nh470MoveProblems } from './support/nh-470/older'; // child lock nh-470.1
import { nh469Landing, nh469MoveProblems } from './support/nh-469/older'; // child lock nh-469.1
import { nh462Landing, nh462MoveProblems } from './support/nh-462/older'; // child lock nh-462.1
import { nh461Landing, nh461MoveProblems } from './support/nh-461/older'; // child lock nh-461.1
import { nh528Landing, nh528MoveProblems } from './support/nh-528/older'; // child lock nh-528.1
import { nh460Landing, nh460MoveProblems } from './support/nh-460-older/older'; // child lock nh-460.1
import { nh458Landing, nh458MoveProblems } from './support/nh-458/older'; // child lock nh-458.1
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ON_DEV, expect, test } from './support/fixtures';
import { REPO } from './support/infra-harness';
import { pinsMessage, runPinsCheck } from './support/nh-413/pins-check';
import { A, ME, STATUS_OF, TABLE, event, run, world, req, type DetailType, type Run, type Type } from './support/nh-373-mail/world';
import { PINS_MJS, TBL, OWNER, iamLike, keyText, list, namesOfUpdate, partitionOf, roleLines, writeRule, type Line } from './support/nh-436-a/role';
import { isNh403Grant } from './support/nh-403-older/grants'; // child lock nh-403.1
import { nh403Landing, nh403MoveProblems } from './support/nh-403-older/permission-line';
import { NH436A_NEW_LINES, nh436aLanding, nh436aMoveProblems } from './support/nh-436-older/permission-line';
import { nh449LinkLanding, nh449LinkMoveProblems } from './support/nh-449-link-older/permission-line'; // child lock nh-436-a.1
import { nh344Landing, nh344MoveProblems } from './support/nh-344/permission-line'; // child lock nh-436-a.3
import { baseCommit } from './support/rec-06.2/terraform';

/**
 * NH-436 (ER-09 follow-up, S-4) step A, lock nh-436-a, together with child locks nh-373-mail.3, nh-384.14 and nh-448.3 (one commit, pushed
 * under all four names). Spec: onboarding-cards/specs/NH-436.md D-436.1 to D-436.5 and AC-A1 to AC-A6 (spec checks NH-436-spec-check.md and
 * -r2.md: PASS). The contract the tests pin beyond the spec's words is in cards/nh-436-a.md (T-436A.1 to T-436A.9).
 *
 * sendPersonRequestEmail's role may read only a person's partition and may write only the nine marker and key names, with nothing returned.
 * AC-A1 reads the role from Terraform the way the pins check does. AC-A2 to AC-A4 run the real handler (nh-373-mail's stand-ins, a fresh Node
 * process per run) through every path that writes and hold each table call against the role read in AC-A1. AC-A6 is the permission check and
 * the pins check. Nothing calls AWS, Postmark or any AI; nothing opens the app. They run once, at 1280, before merge.
 * AC-A5 is the existing dev test nh-373-mail AC-B6 (one request on dev gets one email under the real role): not a new test.
 */
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it reads files and runs the handler.');
const CARD = 'nh-436-a';
const ROLE_FILE = 'infra/person-request-email.tf';
/** The nine names of D-436.1 (AC-A1 judges the Terraform list against them; AC-A2 and AC-A3 read the list from Terraform, not from here). */
const NINE = ['pk', 'sk', 'tenant_id', 'msg_created', 'msg_created_at', 'msg_created_id', 'msg_decided', 'msg_decided_at', 'msg_decided_id'];
const PERSON = 'TENANT#*#PERSON#*';
const READ_COND = { 'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': [PERSON] } };
const WRITE_KEYS = ['ForAllValues:StringEquals', 'ForAllValues:StringLike', 'Null', 'StringEqualsIfExists'];
const KEY = 'module.kms_pii.key_arn';
const LOG = (a: string) => `Allow logs:${a} arn:aws:logs:\${var.aws_region}:\${var.aws_account_id}:log-group:/aws/lambda/sendPersonRequestEmail:* null`;
const VIA = (ctx: boolean) => (ctx ? '{"StringEquals":{"kms:EncryptionContext:aws:dynamodb:tableName":"aws_dynamodb_table.core_people.name","kms:ViaService":"dynamodb.${var.aws_region}.amazonaws.com"}}' : '{"StringEquals":{"kms:ViaService":"dynamodb.${var.aws_region}.amazonaws.com"}}');
/** The role's lines that are not on the table, as NH-373 step B made them (nh-373-mail AC-B5's four allowed forms): unchanged by step A. */
const OTHER_FORMS = [true, false].flatMap((ctx) => [false, true].map((group) => [
  ...['Decrypt', 'DescribeKey', 'GenerateDataKey'].map((a) => `Allow kms:${a} ${KEY} ${VIA(ctx)}`),
  ...(group ? [LOG('CreateLogGroup')] : []), LOG('CreateLogStream'), LOG('PutLogEvents'),
  'Allow sqs:SendMessage aws_sqs_queue.person_request_email_failed.arn null', 'Allow xray:PutTelemetryRecords * null', 'Allow xray:PutTraceSegments * null',
].sort()));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// ---------------------------------------------------------------- the handler's table calls, every path that writes (T-436A.4)

type Path = { name: string; kind: 'created' | 'decided'; runs: Run[]; updates: number };
const dtOf = { created: 'request.created', approved: 'request.approved', declined: 'request.declined' } as const;
const rowsFor = (dt: DetailType, type: Type, extra: Record<string, unknown> = {}) => world(req(ME, 1, type, STATUS_OF[dt], extra));
const ev = (dt: DetailType, type: Type) => event(dt, { type });
const ups = (r: Run) => r.dynamo.filter((c) => c.op === 'UpdateItem');
let cache: Path[] | undefined;
/** Runs the paths once per test file run; each path names how many UpdateItem calls it must have made (bar line 6). */
function paths(): Path[] {
  if (cache) return cache;
  const out: Path[] = [];
  for (const type of ['bank_account', 'tax_number'] as Type[]) {
    for (const k of ['created', 'approved', 'declined'] as const) {
      const r = run(ev(dtOf[k], type), rowsFor(dtOf[k], type));
      out.push({ name: `${type} ${dtOf[k]}: claim and SENT`, kind: k === 'created' ? 'created' : 'decided', runs: [r], updates: 2 });
    }
  }
  // Postmark refuses (4xx): claim, FAILED, the run throws; the retry claims the FAILED marker again and marks SENT.
  for (const k of ['created', 'declined'] as const) {
    const r1 = run(ev(dtOf[k], 'bank_account'), rowsFor(dtOf[k], 'bank_account'), { postmark: ['answered'] });
    const r2 = run(ev(dtOf[k], 'bank_account'), r1.tables[TABLE] ?? []);
    out.push({ name: `${dtOf[k]}: Postmark 4xx, FAILED`, kind: k === 'created' ? 'created' : 'decided', runs: [r1], updates: 2 });
    out.push({ name: `${dtOf[k]}: the retry after FAILED, claimed again and SENT`, kind: k === 'created' ? 'created' : 'decided', runs: [r2], updates: 2 });
  }
  // An unknown result: claim only (SEND_UNKNOWN); a marker already there: the claim is refused (ALREADY_SENT).
  for (const mode of ['timeout', 'noMessageId'] as const) out.push({ name: `request.approved: Postmark ${mode}, SEND_UNKNOWN`, kind: 'decided', runs: [run(ev('request.approved', 'legal_name'), rowsFor('request.approved', 'legal_name'), { postmark: [mode] })], updates: 1 });
  out.push({ name: 'request.created: msg_created already SENT, the claim is refused', kind: 'created', runs: [run(ev('request.created', 'id_number'), rowsFor('request.created', 'id_number', { msg_created: 'SENT', msg_created_at: '2026-12-12T07:59:00.000Z', msg_created_id: 'm-0' }))], updates: 1 });
  cache = out;
  return out;
}

test.describe('NH-436 step A: sendPersonRequestEmail may read a person\'s partition and write its message markers only (reads files and runs the handler, at 1280)', () => {
  test('AC-A1 The role\'s table rights are exactly D-436.1: GetItem and Query with only the LeadingKeys rule TENANT#*#PERSON#*; UpdateItem alone with exactly the nine names (ForAllValues, no wildcard), LeadingKeys TENANT#*#PERSON#*, ReturnValues only NONE and the Null line; no other DynamoDB action, index or table; the key, logs, X-Ray and queue lines unchanged', () => {
    once(); test.setTimeout(3 * 60_000);
    const lines = roleLines();
    expect(lines.length, `pins.mjs iam reads the role's policy (${OWNER})`).toBeGreaterThan(0);
    const dynamo = lines.filter((l) => /^dynamodb:/i.test(l.action) && !isNh403Grant(l.raw, OWNER)); // child lock nh-403.1: its one GetItem line on the company list (nh-403 AC-9)
    expect.soft(dynamo.map((l) => `${l.effect} ${l.action} ${l.resource}`).sort(), 'exactly GetItem, Query and UpdateItem, each allowed once on the people table itself (no index, no other table, no Put, Delete, BatchWrite, Scan or wildcard)')
      .toEqual([`Allow dynamodb:GetItem ${TBL}`, `Allow dynamodb:Query ${TBL}`, `Allow dynamodb:UpdateItem ${TBL}`]);
    expect.soft(lines.filter((l) => l.effect !== 'Allow').map((l) => l.raw), 'no Deny line (the narrowing is in the Allow lines themselves)').toEqual([]);
    for (const a of ['dynamodb:GetItem', 'dynamodb:Query']) {
      const l = dynamo.find((x) => x.action === a);
      expect.soft(l?.cond, `${a}: only the LeadingKeys rule ${PERSON} (ForAllValues:StringLike, one pattern)`).toEqual(READ_COND);
    }
    const w = writeRule(lines);
    const c = w.line?.cond ?? {};
    expect.soft(Object.keys(c).sort(), 'UpdateItem: exactly four condition operators (ForAllValues:StringEquals, ForAllValues:StringLike, StringEqualsIfExists, Null), no ForAnyValue').toEqual(WRITE_KEYS);
    expect.soft(Object.keys(c['ForAllValues:StringEquals'] ?? {}), 'UpdateItem: ForAllValues:StringEquals holds only dynamodb:Attributes').toEqual(['dynamodb:Attributes']);
    expect.soft([...w.attributes].sort(), 'UpdateItem: the attribute list is exactly the nine names (no wildcard, no extra name)').toEqual([...NINE].sort());
    expect.soft(w.attributes.length, 'UpdateItem: no name twice').toBe(NINE.length);
    expect.soft(w.attributes.filter((a) => /[*?]/.test(a)), 'UpdateItem: no wildcard in the attribute list').toEqual([]);
    expect.soft([Object.keys(c['ForAllValues:StringLike'] ?? {}), w.leading], `UpdateItem: ForAllValues:StringLike holds only dynamodb:LeadingKeys = ${PERSON}`).toEqual([['dynamodb:LeadingKeys'], [PERSON]]);
    expect.soft([Object.keys(c['StringEqualsIfExists'] ?? {}), w.returnValues], 'UpdateItem: ReturnValues may only be NONE (StringEqualsIfExists)').toEqual([['dynamodb:ReturnValues'], ['NONE']]);
    expect.soft([Object.keys(c['Null'] ?? {}), list(c['Null']?.['dynamodb:Attributes'])], 'UpdateItem: the Null line, dynamodb:Attributes = "false" (a call that names no attribute does not pass)').toEqual([['dynamodb:Attributes'], ['false']]);
    const others = lines.filter((l) => !/^dynamodb:/i.test(l.action)).map((l) => l.raw).sort();
    expect.soft(OTHER_FORMS.some((f) => same(f, others)), `the key, logs, X-Ray and queue lines are NH-373 step B's, unchanged:\n${others.join('\n')}`).toBe(true);
    // The statements are in the card's own file (D-436.7: no other file is edited for step A).
    const tf = readFileSync(join(REPO, ROLE_FILE), 'utf8');
    expect.soft(/dynamodb:Attributes/.test(tf) && /TENANT#\*#PERSON#\*/.test(tf), `the rule is written in ${ROLE_FILE}`).toBe(true);
  });

  test('AC-A2 Everything the handler writes fits the rule: on the claim, SENT, FAILED, re-claim after FAILED, SEND_UNKNOWN and refused-claim paths of request.created, approved and declined, every UpdateItem names only attributes on the role\'s list (read from Terraform), asks for no ReturnValues other than NONE and is on a key the LeadingKeys pattern takes; at least one per kind', () => {
    once(); test.setTimeout(8 * 60_000);
    const w = writeRule(roleLines());
    expect(w.attributes.length, 'the role has an attribute list on UpdateItem (AC-A1)').toBeGreaterThan(0);
    expect(w.leading.length, 'the role has a LeadingKeys pattern on UpdateItem (AC-A1)').toBeGreaterThan(0);
    const allowed = new Set(w.attributes);
    const kinds = new Set<string>();
    for (const p of paths()) {
      const calls = p.runs.flatMap(ups);
      expect.soft(calls.length, `${p.name}: the handler sent ${p.updates} UpdateItem call(s) (a run that writes nothing proves nothing)`).toBe(p.updates);
      expect.soft(p.runs.flatMap((r) => r.dynamo.map((c) => c.op)).filter((o) => !['GetItem', 'Query', 'UpdateItem'].includes(String(o))), `${p.name}: no table call the role does not hold`).toEqual([]);
      for (const [i, c] of calls.entries()) {
        const names = namesOfUpdate(c.input);
        const kind = names.some((n) => n.startsWith('msg_created')) ? 'created' : names.some((n) => n.startsWith('msg_decided')) ? 'decided' : '';
        if (kind) kinds.add(kind);
        expect.soft(kind, `${p.name}, UpdateItem ${i + 1}: writes the ${p.kind} marker`).toBe(p.kind);
        expect.soft(names.filter((n) => !allowed.has(n)), `${p.name}, UpdateItem ${i + 1}: every name it names is on the role's list (${names.join(', ')})`).toEqual([]);
        expect.soft(c.input?.ReturnValues === undefined || c.input?.ReturnValues === 'NONE', `${p.name}, UpdateItem ${i + 1}: ReturnValues absent or NONE (${c.input?.ReturnValues})`).toBe(true);
        const pk = c.input?.Key?.pk === undefined ? '' : keyText(c.input.Key.pk);
        expect.soft(w.leading.some((pat) => iamLike(pat, pk)), `${p.name}, UpdateItem ${i + 1}: its partition key ${pk} fits ${w.leading.join(', ')}`).toBe(true);
      }
    }
    expect.soft([...kinds].sort(), 'both markers were written (created and decided)').toEqual(['created', 'decided']);
  });

  test('AC-A3 The list is not wider than the handler: every name on the role\'s attribute list is a key (pk, sk) or is named by an UpdateItem the handler sends on some path, and pk and sk are on it', () => {
    once(); test.setTimeout(8 * 60_000);
    const w = writeRule(roleLines());
    expect(w.attributes.length, 'the role has an attribute list on UpdateItem (AC-A1)').toBeGreaterThan(0);
    const seen = new Set(paths().flatMap((p) => p.runs.flatMap(ups)).flatMap((c) => namesOfUpdate(c.input)));
    expect.soft(seen.size, 'the handler sent UpdateItem calls that name attributes').toBeGreaterThan(2);
    expect.soft(w.attributes.filter((a) => !['pk', 'sk'].includes(a) && !seen.has(a)), `no name on the list that the handler never writes or tests (handler names: ${[...seen].sort().join(', ')})`).toEqual([]);
    expect.soft(['pk', 'sk'].filter((k) => !w.attributes.includes(k)), 'the key names are on the list (AWS asks for them)').toEqual([]);
  });

  test('AC-A4 The reads fit the partition rule: every GetItem and Query the handler sends uses a partition key the role\'s read pattern takes, and that pattern does not take the offer or manager partitions people-items.mjs builds for the same company', async () => {
    once(); test.setTimeout(8 * 60_000);
    const lines = roleLines().filter((l) => !isNh403Grant(l.raw, OWNER)); // child lock nh-403.1: its company-list line is judged there
    const pats = (a: string) => list(lines.find((l) => l.action === a)?.cond?.['ForAllValues:StringLike']?.['dynamodb:LeadingKeys']);
    const reads = paths().flatMap((p) => p.runs.flatMap((r) => r.dynamo.filter((c) => (c.op === 'GetItem' || c.op === 'Query') && c.input?.TableName === TABLE).map((c) => ({ p: p.name, op: c.op!, pk: partitionOf(c.op, c.input) }))));
    expect.soft(['GetItem', 'Query'].filter((o) => !reads.some((r) => r.op === o)), 'the runs made both kinds of read').toEqual([]);
    for (const a of ['dynamodb:GetItem', 'dynamodb:Query']) {
      const ps = pats(a);
      expect.soft(ps.length, `${a} has a LeadingKeys pattern (AC-A1)`).toBeGreaterThan(0);
      for (const r of reads.filter((x) => `dynamodb:${x.op}` === a)) {
        expect.soft(r.pk !== undefined && ps.some((pat) => iamLike(pat, r.pk!)), `${r.p}: ${r.op} on partition ${r.pk} fits ${ps.join(', ')}`).toBe(true);
      }
      const items = await import(pathToFileURL(join(REPO, 'lambda', 'shared', 'people-items.mjs')).href);
      const mine = items.personKey(A, ME.id);
      expect.soft(ps.length > 0 && ps.every((pat) => iamLike(pat, mine)), `${a}: the pattern takes the person's own partition (${mine})`).toBe(true);
      for (const [name, k] of [['offer', items.offerKey(A, 'offer-0001')], ['manager', items.managerKey(A, 'mgr-0001')], ['company', `TENANT#${A}`]] as const) {
        expect.soft(ps.filter((pat) => iamLike(pat, k)), `${a}: no pattern takes the ${name} partition ${k}`).toEqual([]);
      }
    }
  });

  test('AC-A6 The permission check and pins move only by this: allow/nh-436-a.json declares exactly the role\'s three table lines and the two new "could not judge" lines; the pins check passes; the "functions read:" line moves only in "could not judge", by exactly those two lines, and nothing else', () => {
    once(); test.setTimeout(10 * 60_000);
    const file = join(__dirname, 'allow', `${CARD}.json`);
    expect(existsSync(file), `allow/${CARD}.json is in the lock`).toBe(true);
    const d = JSON.parse(readFileSync(file, 'utf8'));
    expect.soft(d.card, 'its card is its file name').toBe(CARD);
    expect.soft(Object.keys(d).filter((k) => !['card', 'iam', 'permission_lines', 'why'].includes(k)), 'no files (step A changes no watched file)').toEqual([]);
    expect.soft([...(d.permission_lines ?? [])].map((l: string) => `${l} (lambda/sendPersonRequestEmail/index.mjs)`).sort(), 'it declares exactly the two new "could not judge" lines').toEqual(NH436A_NEW_LINES);
    if (judging()) {
      const declared = (d.iam ?? []).map((g: { role: string; line: string }) => `${g.role}\n${g.line}`).sort();
      const made = roleLines().filter((l: Line) => /^dynamodb:/.test(l.action) && !isNh403Grant(l.raw, OWNER)).map((l) => `${OWNER}\n${l.raw}`).sort();
      expect.soft(declared, 'it declares exactly the role\'s three table lines as the checker reads them now (no spare allowance, none missing)').toEqual(made);
    }
    const pins = runPinsCheck(REPO);
    expect.soft(pins.status, pinsMessage(pins)).toBe(0);
    const runPerm = (cwd: string, base: string) => {
      try { return { status: 0, out: execFileSync('python3', [join(cwd, 'scripts', 'ci', 'check-permissions.py'), '--mode', 'enforce', '--base-ref', base], { cwd, encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 }) }; } catch (e) {
        const err = e as { status?: number; stdout?: string; stderr?: string };
        return { status: err.status ?? 1, out: `${err.stdout ?? ''}${err.stderr ?? ''}` };
      }
    };
    const base = baseCommit();
    const mine = runPerm(REPO, base);
    expect.soft(mine.status, `check-permissions.py --mode enforce passes:\n${mine.out.slice(-1500)}`).toBe(0);
    const dir = mkdtempSync(join(tmpdir(), 'nh-436-a-base-'));
    try {
      execFileSync('git', ['worktree', 'add', '--detach', '--quiet', dir, base], { cwd: REPO, stdio: 'pipe' });
      const was = runPerm(dir, base);
      const line = (s: string) => s.split('\n').find((x) => x.startsWith('functions read:')) ?? '(no line)';
      if (nh458Landing(REPO, base)) expect.soft(nh458MoveProblems(was.out, mine.out), 'the permission check moved only by the help desk\'s three functions (child lock nh-458.1)').toEqual([]);
      else if (nh436aLanding(REPO, base)) expect.soft(nh436aMoveProblems(was.out, mine.out), 'the permission check moved only by NH-436 step A\'s two conditions').toEqual([]);
      // child lock nh-436-a.1 (27 Dec 2026, NH-449 step B): on the pull request that brings the by_work_email index in, the line may move by exactly
      // cognitoPostAuth's four calls, one allowed and three could not judge, and nothing else (support/nh-449-link-older/permission-line.ts).
      else if (line(mine.out) !== line(was.out) && nh449LinkLanding(REPO, base)) expect.soft(nh449LinkMoveProblems(was.out, mine.out), 'the permission check moved only by NH-449 step B\'s sign-in link by work email').toEqual([]);
      else if (nh403Landing(REPO, base)) expect.soft(nh403MoveProblems(was.out, mine.out), 'the permission check moved only by NH-403\'s two readers (child lock nh-403.1)').toEqual([]);
      else if (line(mine.out) !== line(was.out) && nh344Landing(REPO, base)) {
        // child lock nh-436-a.3 (27 Dec 2026, NH-344): on the pull request that brings manageDrafts' read of the reminder email switch in, the line
        // may move by one call found and one "could not judge" (that Query), and nothing else (support/nh-344/permission-line.ts).
        expect.soft(nh344MoveProblems(was.out, mine.out), 'the permission check equals develop\'s, moved only by NH-344\'s switch read').toEqual([]);
      }
      // child lock nh-460.1 (29 Dec 2026, HD-03 step A): on the pull request that brings the help desk settings in, the output may move only by
      // helpDeskHr's eight "could not judge" lines and their calls (support/nh-460-older/older.ts; exact lines in allow/nh-460.json).
      else if (line(mine.out) !== line(was.out) && nh460Landing(REPO, base)) expect.soft(nh460MoveProblems(was.out, mine.out), 'the permission check moved only by the help desk settings (child lock nh-460.1)').toEqual([]);
      // child lock nh-528.1 (31 Dec 2026, PH-08): on the pull request that brings the iPhone alerts in, the output may move only by the one new function
      // sendPhoneAlert and its lines (support/nh-528/older.ts; exact lines in allow/nh-528.json).
      else if (line(mine.out) !== line(was.out) && nh528Landing(REPO, base)) expect.soft(nh528MoveProblems(was.out, mine.out), 'the permission check moved only by the iPhone alerts (child lock nh-528.1)').toEqual([]);
      // child lock nh-461.1 (29 Dec 2026, HD-04): on the pull request that brings HR's articles, questions and links in, the output may move only by
      // helpDeskHr's own reads, lists and saves of help desk rows (support/nh-461/older.ts; exact lines in allow/nh-461.json).
      else if (line(mine.out) !== line(was.out) && nh461Landing(REPO, base)) expect.soft(nh461MoveProblems(was.out, mine.out), 'the permission check moved only by HR\'s articles, questions and links (child lock nh-461.1)').toEqual([]);
      // child lock nh-462.1 (29 Dec 2026, HD-05): on the pull request that lets an employee find and read an answer, the output may move only by
      // helpDeskMe's own reads and lists and its one count (support/nh-462/older.ts; exact lines in allow/nh-462.json).
      else if (line(mine.out) !== line(was.out) && nh462Landing(REPO, base)) expect.soft(nh462MoveProblems(was.out, mine.out), 'the permission check moved only by finding and reading an answer (child lock nh-462.1)').toEqual([]);
      // child lock nh-527.1 (31 Dec 2026, PH-07): on the pull request that brings myPhones in, the output may move only by one function, its two
      // calls and its four "could not judge" lines (support/nh-527/older.ts; exact lines in allow/nh-527.json).
      else if (line(mine.out) !== line(was.out) && nh527Landing(REPO, base)) expect.soft(nh527MoveProblems(was.out, mine.out), 'the permission check moved only by the phones of signed-in people (child lock nh-527.1)').toEqual([]);
      // child lock nh-545.1 (1 Jan 2027): on the pull request that brings phoneHr in, the output may move only by one function, its calls and its own
      // "could not judge" lines (support/nh-545/older.ts; exact lines in allow/nh-545.json).
      else if (line(mine.out) !== line(was.out) && nh545Landing(REPO, base)) expect.soft(nh545MoveProblems(was.out, mine.out), "the permission check moved only by the phone's read-only function (child lock nh-545.1)").toEqual([]);
      // child lock nh-466.1 (29 Dec 2026, HD-09): on the pull request that lets HR answer questions, the output may move only by helpDeskHr's own
      // lists, reads and saves of questions (support/nh-466/older.ts; exact lines in allow/nh-466.json).
      else if (line(mine.out) !== line(was.out) && nh466Landing(REPO, base)) expect.soft(nh466MoveProblems(was.out, mine.out), 'the permission check moved only by HR answering questions (child lock nh-466.1)').toEqual([]);
      // child lock nh-465.1 (29 Dec 2026, HD-08): on the pull request that lets an employee ask HR, the output may move only by helpDeskMe's own
      // lists and saves of questions (support/nh-465/older.ts; exact lines in allow/nh-465.json).
      else if (line(mine.out) !== line(was.out) && nh465Landing(REPO, base)) expect.soft(nh465MoveProblems(was.out, mine.out), 'the permission check moved only by asking HR (child lock nh-465.1)').toEqual([]);
      // child lock nh-463.1 (30 Dec 2026, HD-06): on the pull request that brings HR's documents in, the output may move only by the three help desk
      // functions' reads and writes of their own rows, their files and the kept mark (support/nh-463/older.ts; exact lines in allow/nh-463.json).
      else if (line(mine.out) !== line(was.out) && nh463Landing(REPO, base)) expect.soft(nh463MoveProblems(was.out, mine.out), 'the permission check moved only by HR\'s documents (child lock nh-463.1)').toEqual([]);
      // child lock nh-469.1 (29 Dec 2026, HD-12): on the pull request that lets topics be answered by named people, the output may move only by
      // helpDeskHr's six "could not judge" lines and their calls (support/nh-469/older.ts; exact lines in allow/nh-469.json).
      else if (line(mine.out) !== line(was.out) && nh469Landing(REPO, base)) expect.soft(nh469MoveProblems(was.out, mine.out), 'the permission check moved only by the help desk\'s reads of people (child lock nh-469.1)').toEqual([]);
      // child lock nh-470.1 (29 Dec 2026, HD-13): on the pull request that brings the private people, opening and stand-ins, the output may move only by
      // helpDeskHr's eight "could not judge" lines and their calls (support/nh-470/older.ts; exact lines in allow/nh-470.json).
      else if (line(mine.out) !== line(was.out) && nh470Landing(REPO, base)) expect.soft(nh470MoveProblems(was.out, mine.out), 'the permission check moved only by opening the help desk (child lock nh-470.1)').toEqual([]);
      // child lock nh-505.1 (1 Jan 2027): on the pull request that brings the daily limit on help desk files in, the output may move only by
      // helpDeskReader's one count (support/nh-505/older.ts; exact lines in allow/nh-505.json).
      else if (line(mine.out) !== line(was.out) && nh505Landing(REPO, base)) expect.soft(nh505MoveProblems(was.out, mine.out), 'the permission check moved only by the day\'s count of files (child lock nh-505.1)').toEqual([]);
      // child lock nh-472.1 (29 Dec 2026, HD-15 step A): on the pull request that takes back what a leaver had, the output may move only by the lines of
      // helpDeskHr's own help desk code (support/nh-472/older.ts; exact new lines in allow/nh-472.json).
      else if (line(mine.out) !== line(was.out) && nh472Landing(REPO, base)) expect.soft(nh472MoveProblems(was.out, mine.out), 'the permission check moved only by the work for people who leave (child lock nh-472.1)').toEqual([]);
      else expect.soft(line(mine.out), 'the "functions read:" line equals develop\'s').toBe(line(was.out));
    } finally {
      try { execFileSync('git', ['worktree', 'remove', '--force', dir], { cwd: REPO, stdio: 'pipe' }); } catch { rmSync(dir, { recursive: true, force: true }); }
    }
    // Guard: the check does read the function (it prints lines for it).
    expect.soft(mine.out.split('\n').filter((l) => /could not judge sendPersonRequestEmail/.test(l)).length, 'the permission check reads sendPersonRequestEmail').toBeGreaterThan(0);
  });
});

/** Should "declares exactly the role's lines" still judge? (pins.mjs own-pr-only: true until the card's build has merged; T-436A.8.) */
function judging(): boolean {
  const r = spawnSync(process.execPath, [PINS_MJS, 'own-pr-only', '--card', CARD, '--paths', [ROLE_FILE, `pepla-web/e2e/acceptance/${CARD}.spec.ts`].join(','), '--root', REPO], { cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  let j: { judge?: boolean } = {};
  try { j = JSON.parse(r.stdout); } catch { /* fail closed below */ }
  expect(typeof j.judge, `own-pr-only answers (exit ${r.status}): ${r.stdout}${r.stderr}`).toBe('boolean');
  return j.judge !== false;
}
