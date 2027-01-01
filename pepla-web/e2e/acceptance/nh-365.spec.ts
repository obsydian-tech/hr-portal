import { isNh545PolicyBlock } from './support/nh-545/older'; // child lock nh-545.1
import { isNh458PolicyBlock } from './support/nh-458/older'; // child lock nh-458.1
import { isNh369PolicyBlock } from './support/nh-369/terraform'; // child lock nh-365.6
import { isNh370PolicyBlock } from './support/nh-370/terraform'; // child lock nh-365.7
import { isNh371PolicyBlock } from './support/nh-371/terraform'; // child lock nh-365.9
import { isNh372PolicyBlock } from './support/nh-372/terraform'; // child lock nh-365.11
import { isNh380PolicyBlock } from './support/nh-380/terraform'; // child lock nh-365.14
import { isNh371DailyPolicyBlock, isNh371StreamPolicy } from './support/nh-371-daily/terraform'; // child lock nh-365.12
import { isNh373PolicyBlock } from './support/nh-373/terraform'; // child lock nh-365.13
import { isNh373MailPolicyBlock } from './support/nh-373-mail-older/grants'; // child lock nh-373-mail.1
import { isNh367Policy } from './support/nh-367/grants'; // child lock nh-365.5
import { expect, test, type TestInfo } from '@playwright/test';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { attributes, blocks, stripComments } from './support/infra-harness';
import { policyLines, settingsOf } from './support/rec-04/iam';
import { baseCommit, changedFiles, ROOT as REPO_ROOT } from './support/rec-06.2/terraform';
import { Store, plain, unmarshall, type Item } from './support/nh-365/store';
import { isNh366Policy } from './support/nh-366/grants';
import { isNh368Policy } from './support/nh-368/grants'; // child lock nh-365.4
import { isNh397PolicyBlock } from './support/nh-397/grants'; // child lock nh-397.1
import { isNh376PolicyBlock } from './support/nh-376-older/grants'; // child lock nh-376.1
import { isNh379PolicyBlock } from './support/nh-379-older/grants'; // child lock nh-365.15
import { isNh375PolicyBlock } from './support/nh-375-older/grants'; // child lock nh-375.1
import {
  FUNCTION_NAME, NEW_FILE, QUEUE_NAME, ROLE_NAME, STACKS, TABLE_NAME_TF, attributeDecls, coreTables, filesOf, gsisOf, isNh365Table, lambdaFn,
  naming, read, resourcesOf, rolePolicies, statementsOf, subBlocks, valueOf,
} from './support/nh-365/terraform';
import {
  A, B, BUS, NOW, PLANTED, REPO, SECRET, TABLE, builder, empInput, events, handlerFile, jobInput, marshal, profileInput, putEntries, record, runHandler,
  triedEntries, who,
} from './support/nh-365/world';

/**
 * NH-365 · ER-01 The new employee record store (table, six indexes, change stream, item builder). Spec: onboarding-cards/specs/NH-365.md
 * (spec check passed in two rounds). Lock acceptance-lock/nh-365. Red card. Test writer's pins (spec silent) are T-365.1 to T-365.12 in
 * cards/nh-365.md: the builder's function names and inputs, the `kind` values, the attribute set of each kind.
 *
 * No screen: every test here runs once, at 1280 (the phone copy skips). AC-1 to AC-4 and AC-13 read Terraform and the repository as
 * text (there is no Terraform here; the PR's required Terraform check runs the real plan). AC-5 to AC-12 run the builder, the mapping and
 * the stream handler on stand-ins (a DynamoDB table that judges conditions, an EventBridge that can refuse an entry). AC-14 is the one dev
 * test (@pepla-dev): the real table, stream, decrypt grant and bus. Nothing here calls AWS (except AC-14 on dev) or any AI.
 */

const ON_DEV = process.env['ACCEPTANCE_TARGET'] === 'pepla-dev';
/**
 * nh-365.2: the "this pull request changes only ..." checks (AC-4 kms line, AC-13 scope lines) belong to NH-365's own change. Once this file is on
 * develop (the merge base carries it) NH-365 has landed and later cards may change those files; only a change cut from a develop without this file
 * (NH-365's own) is held to them. The marker is the locked file itself, which the lock workflow refuses to delete, so the guard cannot come back by accident.
 */
const nh365Landed = (): boolean => {
  try { execFileSync('git', ['cat-file', '-e', `${baseCommit()}:pepla-web/e2e/acceptance/nh-365.spec.ts`], { cwd: REPO_ROOT, stdio: 'ignore' }); return true; } catch { return false; }
};
const once = (testInfo: TestInfo) => test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
const ID_A = '0190f0e0-0000-7000-8000-00000000a001';
const ID_A2 = '0190f0e0-0000-7000-8000-00000000a002';
const ID_B = '0190f0e0-0000-7000-8000-00000000b001';

/** D-365.3, the six indexes (hash, range, projection). */
const INDEXES: Record<string, { hash: string; range: string | undefined; projection: string }> = {
  by_company: { hash: 'tenant_id', range: 'list_key', projection: 'INCLUDE' },
  by_manager: { hash: 'mgr_key', range: 'list_key', projection: 'INCLUDE' },
  open_requests: { hash: 'tenant_id', range: 'req_open', projection: 'INCLUDE' },
  due_dates: { hash: 'due', range: 'due_at', projection: 'KEYS_ONLY' },
  by_signin: { hash: 'user_sub', range: 'tenant_id', projection: 'KEYS_ONLY' },
  bank_account: { hash: 'tenant_id', range: 'bank_hash', projection: 'KEYS_ONLY' },
  by_work_email: { hash: 'email_key', range: undefined, projection: 'KEYS_ONLY' }, // child lock nh-365.16 (NH-449 step B, D-449.2): the seventh index
};
/** D-365.4 directory fields (by_company, by_manager INCLUDE lists). */
const DIRECTORY = ['kind', 'person_id', 'first_name', 'last_name', 'preferred_name', 'status', 'job_title', 'department', 'manager_name', 'location', 'start_date', 'work_email', 'staff_number', 'work_type', 'version', 'manager_id'];
const OPEN_REQ_FIELDS = ['kind', 'person_id', 'request_id', 'request_type', 'display_name', 'created_at'];
/** D-365.4 "never in any index". */
const NEVER_IN_INDEX = ['phone', 'personal_email', 'address', 'emergency_contact', 'date_of_birth', 'id_number', 'tax_number', 'bank_account', 'salary', 'new_value', 'reason', 'last4', 'ct', 'batsi_line', 'guard_results', 'leave_reason'];
const COMMON = ['pk', 'sk', 'tenant_id', 'kind', 'person_id', 'origin', 'changed_by', 'changed_at'];

/** Which of the six indexes an item lands in (an item is in a GSI only when it carries the index's hash and range attributes). */
const indexesOf = (item: Record<string, unknown>) => Object.entries(INDEXES).filter(([, k]) => item[k.hash] !== undefined && (k.range === undefined || item[k.range] !== undefined)).map(([n]) => n).sort();
const sec = (ct: string, last4?: string) => (last4 ? { ct, last4 } : { ct });
const throws = (f: () => unknown) => { try { f(); return false; } catch { return true; } };
const itemsOf = (cmd: any): any[] => (cmd?.TransactItems ?? [{ Update: cmd }]);
const kindOf = (op: any) => { const k = Object.keys(op)[0]!; const p = op[k]; return `${k} ${plain((p.Item ?? {})['kind']) ?? (p.Key?.sk?.S ?? '').split('#')[0]}`; };
const valueText = (p: any, re: RegExp) => { const m = re.exec(p.ConditionExpression ?? ''); return m ? p.ExpressionAttributeValues?.[m[1]!] : undefined; };
/** The value the condition compares tenant_id with, if the condition holds `tenant_id = :x`. */
const tenantGuard = (p: any) => plain(valueText(p, /\btenant_id\s*=\s*(:[\w]+)/));
/** The value the condition compares version with, through a name (#v = :x where #v is version). */
const versionGuard = (p: any) => {
  const name = Object.entries(p.ExpressionAttributeNames ?? {}).find(([, v]) => v === 'version')?.[0];
  if (!name) return undefined;
  const m = new RegExp(`${name}\\s*=\\s*(:[\\w]+)`).exec(p.ConditionExpression ?? '');
  return m ? plain(p.ExpressionAttributeValues?.[m[1]!]) : undefined;
};

/** A person of company `t` written to `store` through the builder's new-person command. */
async function addPerson(store: Store, t: string, id: string, extra: { profile?: Record<string, unknown>; job?: Record<string, unknown>; offer_id?: string; origin?: string } = {}) {
  const b = await builder();
  const cmd = b.newPersonCommand(TABLE, who(t, id, extra.origin ?? 'app'), {
    profile: profileInput(extra.profile), employment: empInput(), job: jobInput(extra.job),
    history: [{ hist_id: 'h-new', field: 'status', new: 'NEW' }], ...(extra.offer_id ? { offer_id: extra.offer_id } : {}),
  });
  await store.run(cmd);
  return cmd;
}
const profileOf = (store: Store, t: string, id: string) => store.get(`TENANT#${t}#PERSON#${id}`, 'PROFILE');
/** Runs a command that must be refused: true when it threw and the table did not change. */
async function refused(store: Store, cmd: any): Promise<boolean> {
  const before = store.snapshot();
  try { await store.run(cmd); } catch { return store.snapshot() === before; }
  return false;
}

test.describe('NH-365 · ER-01 The new employee record store', () => {
  // ---------------------------------------------------------------- AC-1 Table

  test('AC-1 One core-people table in infra/ with every D-365.1 setting, ten key attributes, no TTL, no table item', async ({}, testInfo) => {
    once(testInfo);
    const tables = coreTables();
    expect(tables.map((t) => `${t.stack}/${t.block.labels[1]}`), 'exactly one aws_dynamodb_table named naleko-people-${var.environment}-core-people, in infra/, label core_people').toEqual(['infra/core_people']);
    const t = tables[0]!.block;
    expect.soft(isNh365Table(t), 'the label core_people and that name').toBe(true);
    const a = attributes(t.body);
    expect.soft(a.get('billing_mode'), 'PAY_PER_REQUEST').toBe('"PAY_PER_REQUEST"');
    expect.soft([a.get('hash_key'), a.get('range_key')], 'keys pk, sk').toEqual(['"pk"', '"sk"']);
    expect.soft(a.get('deletion_protection_enabled'), 'deletion protection').toBe('true');
    expect.soft(a.get('stream_enabled'), 'stream on').toBe('true');
    expect.soft(a.get('stream_view_type'), 'NEW_AND_OLD_IMAGES').toBe('"NEW_AND_OLD_IMAGES"');
    const pitr = subBlocks(t.body, 'point_in_time_recovery').map((x) => attributes(x).get('enabled'));
    expect.soft(pitr, 'point-in-time recovery on').toEqual(['true']);
    const sse = subBlocks(t.body, 'server_side_encryption').map((x) => attributes(x));
    expect.soft(sse.map((x) => [x.get('enabled'), x.get('kms_key_arn')]), 'encrypted with the PII key').toEqual([['true', 'module.kms_pii.key_arn']]);
    expect.soft(subBlocks(t.body, 'lifecycle').map((x) => attributes(x).get('prevent_destroy')), 'lifecycle { prevent_destroy = true }').toEqual(['true']);
    expect.soft(subBlocks(t.body, 'ttl').length, 'no ttl block: nothing disappears by itself (FR-11)').toBe(0);
    expect.soft(attributeDecls(t.body).sort(), 'exactly the ten key attributes, all S').toEqual(
      ['pk', 'sk', 'tenant_id', 'list_key', 'mgr_key', 'req_open', 'due', 'due_at', 'user_sub', 'bank_hash', 'email_key' /* child lock nh-365.16 */].map((n) => `${n}:S`).sort(),
    );
    for (const s of STACKS) expect.soft(resourcesOf(s, 'aws_dynamodb_table_item').length, `${s}/ has no aws_dynamodb_table_item`).toBe(0);
    const pd = spawnSync('python3', ['-I', '-B', join(REPO, 'scripts', 'ci', 'check-prevent-destroy.py')], { cwd: REPO, encoding: 'utf8', timeout: 60_000, env: { PATH: process.env['PATH'] ?? '/usr/bin:/bin', LANG: 'C.UTF-8' } });
    expect.soft(pd.status, `check-prevent-destroy.py passes\n${pd.stdout}${pd.stderr}`).toBe(0);
  });

  // ---------------------------------------------------------------- AC-2 Indexes

  test('AC-2 Exactly the six indexes of D-365.3 with their keys and projections; INCLUDE lists exactly D-365.3/D-365.4; nothing personal or secure projected', async ({}, testInfo) => {
    once(testInfo);
    const t = coreTables()[0]?.block;
    expect(t, 'the core-people table exists').toBeTruthy();
    const g = gsisOf(t!.body);
    expect(g.map((x) => x.name).sort(), 'exactly the six indexes').toEqual(Object.keys(INDEXES).sort());
    for (const [name, k] of Object.entries(INDEXES)) {
      const x = g.find((y) => y.name === name);
      expect.soft([x?.hash, x?.range, x?.projection], `${name}: hash ${k.hash}, range ${k.range}, ${k.projection}`).toEqual([k.hash, k.range, k.projection]);
    }
    const inc = (n: string) => [...(g.find((y) => y.name === n)?.include ?? [])].sort();
    expect.soft(inc('by_company'), 'by_company projects the directory fields exactly (order free)').toEqual([...DIRECTORY].sort());
    expect.soft(inc('by_manager'), 'by_manager projects the directory fields exactly (order free)').toEqual([...DIRECTORY].sort());
    expect.soft(inc('open_requests'), 'open_requests projects the request summary exactly, no values').toEqual([...OPEN_REQ_FIELDS].sort());
    for (const n of ['due_dates', 'by_signin', 'bank_account', 'by_work_email' /* child lock nh-365.16 */]) expect.soft(inc(n), `${n} is KEYS_ONLY: no non-key attributes`).toEqual([]);
    for (const x of g) expect.soft(x.include.filter((f) => NEVER_IN_INDEX.includes(f)), `${x.name} projects no personal or secure field`).toEqual([]);
    expect.soft(g.filter((x) => !['tenant_id', 'mgr_key', 'email_key' /* child lock nh-365.16: TENANT#<company>#EMAIL#<address> */].includes(x.hash) && x.range !== 'tenant_id').map((x) => x.name), 'due_dates is the only index without a company in its keys (F-2)').toEqual(['due_dates']);
  });

  // ---------------------------------------------------------------- AC-3 Handler infra

  test('AC-3 peopleChangeStream: function, log group, one setting, the stream mapping, the DLQ, two alarms; no reserved concurrency; nothing routes to it', async ({}, testInfo) => {
    once(testInfo);
    const fns = lambdaFn();
    expect(fns.map((f) => f.stack), 'one aws_lambda_function named peopleChangeStream, in infra/').toEqual(['infra']);
    const fn = fns[0]!.block;
    const fa = attributes(fn.body);
    const label = fn.labels[1]!;
    expect.soft([fa.get('runtime'), fa.get('handler'), fa.get('filename')], 'nodejs22.x, index.handler, the placeholder zip').toEqual(['"nodejs22.x"', '"index.handler"', 'local.placeholder_zip']);
    expect.soft(subBlocks(fn.body, 'lifecycle').map((x) => (attributes(x).get('ignore_changes') ?? '').replace(/\s/g, '')), 'code ships through deploy-lambdas.sh').toEqual(['[filename,source_code_hash]']);
    const lc = subBlocks(fn.body, 'logging_config').map((x) => attributes(x));
    expect.soft(lc.map((x) => [x.get('log_format'), x.get('log_group')]), 'JSON logs in its own group').toEqual([['"JSON"', '"/aws/lambda/peopleChangeStream"']]);
    expect.soft(fa.has('reserved_concurrent_executions'), 'no reserved concurrency (dev floor)').toBe(false);
    const s = settingsOf(fn);
    // Child lock nh-365.12 (NH-371 step B): the manager-name refresh may name its table in one more setting, CORE_PEOPLE_TABLE, a reference to
    // the core-people table's name (nh-371-daily.spec.ts AC-21 allows exactly these two); nothing else.
    const settings = [...s.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    const bus = ['EVENT_BUS_NAME', 'aws_cloudwatch_event_bus.naleko_onboarding.name'];
    expect.soft([[bus], [['CORE_PEOPLE_TABLE', 'aws_dynamodb_table.core_people.name'], bus]].some((w) => JSON.stringify(w) === JSON.stringify(settings)), `one setting: EVENT_BUS_NAME, a reference to the onboarding bus (or with NH-371's CORE_PEOPLE_TABLE) (${JSON.stringify(settings)})`).toBe(true);
    const cw = stripComments(read('infra/cloudwatch.tf'));
    const groups = /lambda_log_groups\s*=\s*toset\(\[([\s\S]*?)\]\)/.exec(cw)?.[1] ?? '';
    expect.soft(groups.includes('"/aws/lambda/peopleChangeStream"'), 'its log group is in lambda_log_groups (30-day retention)').toBe(true);

    const maps = resourcesOf('infra', 'aws_lambda_event_source_mapping').filter((b) => (attributes(b.body).get('event_source_arn') ?? '') === 'aws_dynamodb_table.core_people.stream_arn');
    expect(maps.length, 'one event source mapping on aws_dynamodb_table.core_people.stream_arn').toBe(1);
    const m = attributes(maps[0]!.body);
    expect.soft(m.get('function_name'), 'to peopleChangeStream').toMatch(new RegExp(`^aws_lambda_function\\.${label}\\.(arn|function_name)$`));
    expect.soft({
      starting_position: m.get('starting_position'), batch_size: m.get('batch_size'), window: m.get('maximum_batching_window_in_seconds'),
      bisect: m.get('bisect_batch_on_function_error'), responses: m.get('function_response_types'), retries: m.get('maximum_retry_attempts'), parallel: m.get('parallelization_factor'),
    }, 'every D-365.16 setting').toEqual({ starting_position: '"TRIM_HORIZON"', batch_size: '10', window: '5', bisect: 'true', responses: '["ReportBatchItemFailures"]', retries: '5', parallel: '1' });
    const dest = subBlocks(maps[0]!.body, 'destination_config').flatMap((d) => subBlocks(d, 'on_failure')).map((x) => attributes(x).get('destination_arn'));
    expect.soft(dest.length, 'an on-failure destination').toBe(1);
    const qLabel = /^aws_sqs_queue\.([\w-]+)\.arn$/.exec(dest[0] ?? '')?.[1];
    const q = resourcesOf('infra', 'aws_sqs_queue').find((b) => b.labels[1] === qLabel);
    expect.soft(q && [attributes(q.body).get('name'), attributes(q.body).get('message_retention_seconds'), attributes(q.body).get('kms_master_key_id')], 'the DLQ: naleko-people-stream-dlq, 14 days, alias/aws/sqs').toEqual([`"${QUEUE_NAME}"`, '1209600', '"alias/aws/sqs"']);

    const alarms = (n: string) => resourcesOf('infra', 'aws_cloudwatch_metric_alarm').filter((b) => attributes(b.body).get('alarm_name') === `"${n}"`).map((b) => attributes(b.body));
    const behind = alarms('naleko-people-stream-behind');
    expect.soft(behind.length, 'one alarm naleko-people-stream-behind').toBe(1);
    const fnRef = new RegExp(`^\\{FunctionName=(aws_lambda_function\\.${label}\\.function_name|"peopleChangeStream")\\}$`);
    if (behind[0]) {
      const x = behind[0];
      expect.soft([x.get('namespace'), x.get('metric_name'), x.get('statistic'), x.get('period'), x.get('evaluation_periods'), x.get('threshold'), x.get('comparison_operator'), x.get('treat_missing_data')], 'IteratorAge Maximum over 300 s, 1 period, above 1 hour').toEqual(['"AWS/Lambda"', '"IteratorAge"', '"Maximum"', '300', '1', '3600000', '"GreaterThanThreshold"', '"notBreaching"']);
      expect.soft(x.get('dimensions') ?? '', 'for peopleChangeStream').toMatch(fnRef);
      expect.soft([x.get('alarm_actions'), x.get('ok_actions')], 'to the ops topic').toEqual(['module.alarms[*].sns_topic_arn', 'module.alarms[*].sns_topic_arn']);
    }
    const dlq = alarms('naleko-people-stream-dlq-not-empty');
    expect.soft(dlq.length, 'one alarm naleko-people-stream-dlq-not-empty').toBe(1);
    if (dlq[0]) {
      const x = dlq[0];
      expect.soft([x.get('namespace'), x.get('metric_name'), x.get('threshold'), x.get('comparison_operator'), x.get('treat_missing_data')], 'queue depth above 0').toEqual(['"AWS/SQS"', '"ApproximateNumberOfMessagesVisible"', '0', '"GreaterThanThreshold"', '"notBreaching"']);
      expect.soft(x.get('dimensions') ?? '', 'for the DLQ').toMatch(new RegExp(`^\\{QueueName=(aws_sqs_queue\\.${qLabel}\\.name|"${QUEUE_NAME}")\\}$`));
      expect.soft([x.get('alarm_actions'), x.get('ok_actions')], 'to the ops topic').toEqual(['module.alarms[*].sns_topic_arn', 'module.alarms[*].sns_topic_arn']);
    }
    const reach = new RegExp(`peopleChangeStream|aws_lambda_function\\.${label}\\b`);
    for (const type of ['aws_apigatewayv2_integration', 'aws_apigatewayv2_route', 'aws_lambda_permission', 'aws_api_gateway_integration', 'aws_cloudwatch_event_target', 'aws_lambda_function_url']) {
      expect.soft(naming(type, reach).map((r) => `${r.stack}/${r.block.labels[1]}`), `no ${type} reaches peopleChangeStream`).toEqual([]);
    }
  });

  // ---------------------------------------------------------------- AC-4 Role

  test('AC-4 The role holds exactly D-365.17 (decrypt with BOTH conditions); nothing else names the table or its stream; kms.tf untouched', async ({}, testInfo) => {
    once(testInfo);
    const fn = lambdaFn()[0]?.block;
    expect(fn, 'peopleChangeStream exists').toBeTruthy();
    const roleLabel = /^aws_iam_role\.([\w-]+)\.arn$/.exec(attributes(fn!.body).get('role') ?? '')?.[1];
    const role = resourcesOf('infra', 'aws_iam_role').find((b) => b.labels[1] === roleLabel);
    expect(role, 'its role is an aws_iam_role in infra/').toBeTruthy();
    const ra = attributes(role!.body);
    expect.soft([ra.get('name'), ra.get('path')], 'naleko-peopleChangeStream-role under /naleko/').toEqual([`"${ROLE_NAME}"`, '"/naleko/"']);
    expect.soft(stripComments(role!.body).replace(/\s/g, ''), 'assumed by Lambda only').toMatch(/Principal=\{Service="lambda\.amazonaws\.com"\}/);
    for (const s of STACKS) {
      for (const type of ['aws_iam_role_policy_attachment', 'aws_iam_policy_attachment']) {
        expect.soft(resourcesOf(s, type).filter((b) => new RegExp(`aws_iam_role\\.${roleLabel}\\b`).test(b.body)).length, `no ${type} on the role`).toBe(0);
      }
    }
    expect.soft(stripComments(role!.body), 'no managed policies on the role').not.toMatch(/managed_policy_arns|inline_policy/);
    const pols = rolePolicies(roleLabel!);
    expect(pols.length, 'one inline policy (aws_iam_role_policy)').toBe(1);
    const raw = stripComments(pols[0]!.block.body);
    expect.soft(raw, 'written out in full: no locals, concat, merge, for or dynamic').not.toMatch(/\blocal\.|concat\(|merge\(|\bfor\b|dynamic\s/);
    const key = `${pols[0]!.stack}/${pols[0]!.block.labels[1]}`;
    const lines = policyLines()[key]?.pairs ?? [];
    expect(lines.length, 'the IAM readers can read the policy as lines').toBeGreaterThan(0);
    const want = [
      'Allow logs:CreateLogStream arn:aws:logs:af-south-1:000000000000:log-group:/aws/lambda/peopleChangeStream:* null',
      'Allow logs:PutLogEvents arn:aws:logs:af-south-1:000000000000:log-group:/aws/lambda/peopleChangeStream:* null',
      'Allow xray:PutTraceSegments * null',
      'Allow xray:PutTelemetryRecords * null',
      ...['GetRecords', 'GetShardIterator', 'DescribeStream', 'ListStreams'].map((x) => `Allow dynamodb:${x} aws_dynamodb_table.core_people.stream_arn null`),
      ...['Decrypt', 'DescribeKey'].map((x) => `Allow kms:${x} module.kms_pii.key_arn {"StringEquals":{"kms:ViaService":"dynamodb.af-south-1.amazonaws.com","kms:EncryptionContext:aws:dynamodb:tableName":"aws_dynamodb_table.core_people.name"}}`),
      'Allow events:PutEvents aws_cloudwatch_event_bus.naleko_onboarding.arn null',
      `Allow sqs:SendMessage aws_sqs_queue.${/^aws_sqs_queue\.([\w-]+)\.arn$/.exec(lines.find((l) => l.startsWith('Allow sqs:SendMessage'))?.split(' ')[2] ?? '')?.[1] ?? 'people_stream_dlq'}.arn null`,
    ].sort();
    // Conditions compared as a set of keys (order inside StringEquals free).
    const norm = (l: string) => l.replace(/\{"StringEquals":\{(.*)\}\}$/, (_m, inner: string) => `{"StringEquals":{${inner.split(/,(?=")/).sort().join(',')}}}`);
    // Child lock nh-365.12 (NH-371 step B): the policy may instead hold exactly these twelve lines plus D-371.27's three (Query on by_manager,
    // UpdateItem on the table, GenerateDataKey in the same KMS statement with both conditions), judged in nh-371-daily.spec.ts AC-21.
    const step371b = isNh371StreamPolicy(key, lines);
    if (!step371b) expect.soft(lines.map(norm).sort(), 'exactly the D-365.17 lines: logs, X-Ray, stream read, decrypt with both conditions, PutEvents on the bus, SendMessage on its own queue').toEqual(want.map(norm).sort());
    const st = statementsOf(pols[0]!.block);
    const dec = st.filter((x) => JSON.stringify(x['Action']).includes('kms:Decrypt'));
    expect.soft(dec.length, 'one decrypt statement').toBe(1);
    const cond = (dec[0]?.['Condition'] ?? {}) as Record<string, Record<string, unknown>>;
    expect.soft(Object.keys(cond), 'the decrypt condition is StringEquals (not ...IfExists, not Like)').toEqual(['StringEquals']);
    expect.soft(cond['StringEquals']?.['kms:ViaService'], 'kms:ViaService = DynamoDB in this region').toBe('dynamodb.af-south-1.amazonaws.com');
    expect.soft(cond['StringEquals']?.['kms:EncryptionContext:aws:dynamodb:tableName'], 'the table-name condition names the core-people table by reference, never a wildcard').toBe('aws_dynamodb_table.core_people.name');
    expect.soft(lines.filter((l) => /^kms:(Encrypt|GenerateDataKey|ReEncrypt|CreateGrant|\*)/.test(l.split(' ')[1] ?? '') && !(step371b && l.startsWith('Allow kms:GenerateDataKey '))), 'no kms Encrypt, GenerateDataKey (NH-371 step B: its one line only), ReEncrypt or grant').toEqual([]);
    expect.soft(lines.filter((l) => /^dynamodb:(GetItem|PutItem|UpdateItem|DeleteItem|Query|Scan|Batch|Transact|PartiQL|\*)/.test(l.split(' ')[1] ?? '') && !(step371b && /^Allow dynamodb:(Query \$\{aws_dynamodb_table\.core_people\.arn\}\/index\/by_manager|UpdateItem aws_dynamodb_table\.core_people\.arn) null$/.test(l))), 'no DynamoDB data action (NH-371 step B: its Query on by_manager and UpdateItem only)').toEqual([]);
    expect.soft(lines.filter((l) => /^\w+ (\*|[\w-]+:\*|[\w-]+:[\w]*\*)\s/.test(l)), 'no wildcard action').toEqual([]);
    // Nothing else names the table or its stream, in either stack (no policy, no key, no grant, no policy document, no module input).
    const mine = `${pols[0]!.stack}/aws_iam_role_policy.${pols[0]!.block.labels[1]}`;
    const POLICY_TYPES = ['aws_iam_role_policy', 'aws_iam_policy', 'aws_iam_role', 'aws_kms_key', 'aws_kms_key_policy', 'aws_kms_grant', 'aws_dynamodb_resource_policy'];
    // Child lock nh-365.5 (NH-367): manageOffers' policy, when its only statement naming the table is exactly NH-367's CorePeopleWrite (PutItem), is left out too, judged in nh-367.spec.ts AC-8.
    // Child lock nh-365.4 (NH-368): cognitoPostAuth's policy, when its only statements naming the table are D-368.11's (GetItem, UpdateItem, Query on by_signin), is left out too, judged in nh-368.spec.ts AC-9.
    // Child lock nh-365.3 (NH-366; nh-365.2 is the scope lock): a policy whose only statement naming the table is exactly D-366.15's (createEmployee's PutItem, reviewDocumentVerification's three) is left out, judged in nh-366.spec.ts AC-11.
    const others = STACKS.flatMap((s) => [
      ...blocks(filesOf(s), 'resource').filter((b) => POLICY_TYPES.includes(b.labels[0]!)),
      ...blocks(filesOf(s), 'data').filter((b) => b.labels[0] === 'aws_iam_policy_document'),
      ...blocks(filesOf(s), 'module'),
    ].filter((b) => /core_people|core-people|people_stream|peopleChangeStream/.test(stripComments(b.raw)) && !isNh366Policy(b) && !isNh545PolicyBlock(b) /* child lock nh-545.1: phoneHr's own policy, only while it holds exactly the lines of allow/nh-545.json; nh-545.spec.ts AC-8 */ && !isNh458PolicyBlock(b) /* child lock nh-458.1: helpDeskMe's and helpDeskHr's own policies, only while each holds exactly its lines; nh-458.spec.ts AC-10 */ && !isNh368Policy(b) /* child lock nh-365.4 */ && !isNh367Policy(b) /* child lock nh-365.5 */ && !isNh369PolicyBlock(b) && !isNh370PolicyBlock(b) /* child lock nh-365.7 */ && !isNh371DailyPolicyBlock(b) /* child lock nh-365.12 */ && !isNh373PolicyBlock(b) /* child lock nh-365.13 */ && !isNh373MailPolicyBlock(b) /* child lock nh-373-mail.1: sendPersonRequestEmail's own policy, exactly D-373.25's lines; nh-373-mail.spec.ts AC-B5 */ && !isNh397PolicyBlock(b) && !isNh376PolicyBlock(b) && !isNh379PolicyBlock(b) /* child lock nh-365.15: readRequestProof's own policy, exactly its pinned lines; nh-379.spec.ts AC-16 */ && !isNh375PolicyBlock(b) /* child lock nh-375.1 */ /* child lock nh-376.1: personLeaving's and personLeftSignIn's own policies, exactly as pinned in support/nh-376-older/grants.ts; nh-376.spec.ts AC-A15 */ /* child lock nh-397.1: companySetUp's own policy, exactly spec A3's lines (Query on index/by_company); nh-397.spec.ts AC-A12 judges it */ && !isNh371PolicyBlock(b) /* child lock nh-365.9: personUpdate's and personChangeJob's own role policy blocks, only while each holds exactly the lines of NH-371 step A; nh-371.spec.ts AC-14 judges them */ && !isNh372PolicyBlock(b) && !isNh380PolicyBlock(b) /* child lock nh-365.14: getMyTeam's role policy, only while it holds exactly the lines of support/nh-380/terraform.ts, judged in nh-380.spec.ts AC-8 */ /* child lock nh-365.11: the own policies of getMyDetails, updateMyDetails and revealMyField, exactly D-372.12's lines; nh-372.spec.ts AC-11 judges them */ /* child lock nh-365.6: peopleList's own policy, exactly D-369.12's seven lines; nh-369.spec.ts AC-9 judges it */).map((b) => `${s}/${b.labels.join('.')}`))
      .filter((k) => k !== mine && k !== `infra/aws_iam_role.${roleLabel}`);
    expect.soft(others, 'no other policy, key policy or policy document names the core-people table or its stream').toEqual([]);
    expect.soft(stripComments(read('infra/kms.tf')), 'infra/kms.tf names nothing of NH-365 (no read-list line for the role)').not.toMatch(/people_change_stream|peopleChangeStream|core_people|core-people/);
    if (!nh365Landed()) expect.soft(changedFiles().filter((f) => f === 'infra/kms.tf' || f.startsWith('infra/modules/kms/')), 'infra/kms.tf and the kms module are not changed by this pull request').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-5 Keys and ids

  test('AC-5 Keys are TENANT#<t>#PERSON#<id> (offer link TENANT#<t>#OFFER#<offer>/PERSON); ids are UUID v7, rise with time, differ by random; bad company or id refused', async ({}, testInfo) => {
    once(testInfo);
    const b = await builder();
    const w = who(A, ID_A);
    const pk = `TENANT#${A}#PERSON#${ID_A}`;
    const items = {
      PROFILE: b.buildItem('PROFILE', { ...w, ...profileInput() }),
      SECURE: b.buildItem('SECURE', { ...w, id_number: sec(SECRET.idCt, SECRET.idLast4) }),
      EMP: b.buildItem('EMP', { ...w, ...empInput() }),
      JOB: b.buildItem('JOB', { ...w, ...jobInput() }),
      PAY: b.buildItem('PAY', { ...w, effective_from: '2027-01-04', salary: sec(SECRET.salaryCt), currency: 'ZAR', period: 'month' }),
      REQ: b.buildItem('REQ', { ...w, request_id: 'req-1', request_type: 'date_of_birth', created_at: NOW, request_status: 'OPEN', new_value: '1990-01-01' }), // child lock nh-365.13: NH-373 D-373.19 (a) refuses a REQ of any type outside its five
      HIST: b.buildItem('HIST', { ...w, hist_id: 'h-1', field: 'phone', old: 'a', new: 'b' }),
    };
    for (const [k, it] of Object.entries(items)) expect.soft(it.pk, `${k}: pk is TENANT#<company>#PERSON#<id>`).toBe(pk);
    expect.soft(Object.fromEntries(Object.entries(items).map(([k, it]) => [k, it.sk])), 'sort keys as D-365.2').toEqual({
      PROFILE: 'PROFILE', SECURE: 'SECURE', EMP: 'EMP#2027-01-04', JOB: 'JOB#2027-01-04#1', PAY: 'PAY#2027-01-04', REQ: `REQ#${NOW}#req-1`, HIST: `HIST#${NOW}#h-1`,
    });
    const link = b.buildItem('OFFER_LINK', { ...w, offer_id: 'offer-77' });
    expect.soft([link.pk, link.sk, link.person_id], 'offer link: TENANT#<t>#OFFER#<offer> / PERSON, holding the person id').toEqual([`TENANT#${A}#OFFER#offer-77`, 'PERSON', ID_A]);

    const v7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    const r1 = new Uint8Array(10).fill(0x11);
    const r2 = new Uint8Array(10).fill(0x22);
    const t1 = Date.parse('2026-12-11T08:00:00.000Z');
    const id1 = b.newPersonId({ now: t1, random: r1 });
    const id2 = b.newPersonId({ now: t1 + 1, random: r1 });
    const id3 = b.newPersonId({ now: t1, random: r2 });
    const id4 = b.newPersonId({ now: t1 + 86_400_000, random: r2 });
    expect.soft([id1, id2, id3, id4].every((x: string) => v7.test(x)), `valid UUID v7 (${id1})`).toBe(true);
    expect.soft(id1.replace(/-/g, '').slice(0, 12), 'the first 48 bits are the milliseconds').toBe(t1.toString(16).padStart(12, '0'));
    expect.soft([id1 < id2, id2 < id4, id3 < id4], 'later ids sort after earlier ones').toEqual([true, true, true]);
    expect.soft(id1 !== id3, 'the same now with other random bytes gives another id').toBe(true);
    expect.soft(b.newPersonId({ now: t1, random: r1 }), 'the same inputs give the same id (tests are fixed)').toBe(id1);
    expect.soft(v7.test(b.newPersonId()), 'with no inputs: now and random bytes of its own').toBe(true);

    for (const bad of ['ten_bad', '', undefined, 'TEN_AAAAAAAAAAAAAAAAAAAAAAAAAA', `${A}#x`]) {
      expect.soft(throws(() => b.buildItem('PROFILE', { ...w, tenant_id: bad, ...profileInput() })), `company ${String(bad)} refused`).toBe(true);
    }
    for (const bad of ['', undefined, '  ']) expect.soft(throws(() => b.buildItem('PROFILE', { ...w, person_id: bad, ...profileInput() })), `person id ${JSON.stringify(bad)} refused`).toBe(true);
    expect.soft(throws(() => b.buildItem('PROFILE', { ...w, ...profileInput(), pk: `TENANT#${B}#PERSON#${ID_A}` })), 'an input carrying its own key (another company\'s) is refused').toBe(true);
    expect.soft(throws(() => b.buildItem('PROFILE', { ...w, ...profileInput(), sk: 'SECURE' })), 'an input carrying its own sort key is refused').toBe(true);
    expect.soft(throws(() => b.newPersonCommand(TABLE, who('ten_x', ID_A), { profile: profileInput(), employment: empInput(), job: jobInput() })), 'a command for a bad company is refused').toBe(true);
  });

  // ---------------------------------------------------------------- AC-6 Items

  test('AC-6 Each kind holds exactly its attribute set; index keys only on their kinds; secure fields take { ct, last4? } only; nothing secret in plain text', async ({}, testInfo) => {
    once(testInfo);
    const b = await builder();
    const w = who(A, ID_A);
    const keys = (o: Record<string, unknown>) => Object.keys(o).filter((k) => o[k] !== undefined).sort();
    const full = b.buildItem('PROFILE', { ...w, ...profileInput({ job_title: 'Baker', department: 'Kitchen', manager_id: 'mgr-7', manager_name: 'Lindiwe Mokoena', location: 'Soweto', work_type: 'permanent', employee_id: 'emp-1', user_sub: 'sub-1', retain_until: '2040-01-01' }) });
    expect.soft(keys(full), 'PROFILE: its fields (pack 3.1), the common fields, version and its index keys').toEqual([...COMMON, 'first_name', 'last_name', 'preferred_name', 'status', 'start_date', 'work_email', 'phone', 'personal_email', 'address', 'emergency_contact', 'date_of_birth', 'staff_number', 'job_title', 'department', 'manager_id', 'manager_name', 'location', 'work_type', 'employee_id', 'user_sub', 'retain_until', 'version', 'list_key', 'mgr_key', 'due', 'due_at', 'email_key' /* child lock nh-365.16 */].sort());
    expect.soft([full.kind, full.version, full.origin, full.changed_by, full.changed_at], 'kind PROFILE, version 1, who and when').toEqual(['PROFILE', 1, 'app', 'sub-hr-1', NOW]);
    expect.soft(full.mgr_key, 'mgr_key is TENANT#<own company>#MGR#<manager id>').toBe(`TENANT#${A}#MGR#mgr-7`);
    expect.soft([full.due, full.due_at], 'a future start date is due: DUE, <date>#<pk>#<sk>').toEqual(['DUE', `2027-01-04#TENANT#${A}#PERSON#${ID_A}#PROFILE`]);
    expect.soft(full.list_key.startsWith('NEW#'), 'list_key starts with the status').toBe(true);
    expect.soft(indexesOf(full), 'PROFILE with a manager, a future start, a sign-in and a work email: by_company, by_manager, due_dates, by_signin, by_work_email').toEqual(['by_company', 'by_manager', 'by_signin', 'by_work_email' /* child lock nh-365.16 */, 'due_dates']);
    const plainP = b.buildItem('PROFILE', { ...w, ...profileInput({ status: 'ACTIVE', start_date: '2020-02-01' }) });
    expect.soft(indexesOf(plainP), 'PROFILE with no manager, a past start, no sign-in: by_company, and by_work_email for its work email').toEqual(['by_company', 'by_work_email' /* child lock nh-365.16 */]);
    expect.soft([plainP.mgr_key, plainP.due, plainP.due_at, plainP.user_sub], 'no manager key, no due date').toEqual([undefined, undefined, undefined, undefined]);
    // list_key sorts by last name, then first name, inside a status.
    const lk = (first: string, last: string) => b.buildItem('PROFILE', { ...w, ...profileInput({ first_name: first, last_name: last, status: 'ACTIVE' }) }).list_key as string;
    expect.soft([lk('Zola', 'Mokoena') < lk('Anele', 'Ndlovu'), lk('Anele', 'Ndlovu') < lk('Bheki', 'Ndlovu')], 'list_key sorts by last name then first name').toEqual([true, true]);

    const secure = b.buildItem('SECURE', { ...w, id_number: sec(SECRET.idCt, SECRET.idLast4), tax_number: sec(SECRET.taxCt, SECRET.taxLast4), bank_account: sec(SECRET.bankCt, SECRET.bankLast4), bank_hash: SECRET.bankHash, proof_document_id: 'doc-9', effective_from: '2026-12-01' });
    expect.soft(keys(secure), 'SECURE: the three secure fields, the bank hash, proof and date').toEqual([...COMMON, 'id_number', 'tax_number', 'bank_account', 'bank_hash', 'proof_document_id', 'effective_from'].sort());
    expect.soft([secure.kind, secure.id_number, secure.bank_account], 'kind SECURE; values stay { ct, last4 }').toEqual(['SECURE', { ct: SECRET.idCt, last4: SECRET.idLast4 }, { ct: SECRET.bankCt, last4: SECRET.bankLast4 }]);
    expect.soft(indexesOf(secure), 'SECURE is only in bank_account (never in by_company: no list_key)').toEqual(['bank_account']);
    expect.soft(indexesOf(b.buildItem('SECURE', { ...w, id_number: sec(SECRET.idCt, SECRET.idLast4) })), 'SECURE without a bank account is in no index').toEqual([]);
    for (const [name, v] of [['a plain string', SECRET.idLast4 + '123456789'], ['a number', 9001015009087], ['extra keys', { ct: SECRET.idCt, last4: '0871', plain: '9001015009087' }], ['no ct', { last4: '0871' }], ['null', null], ['a list', [SECRET.idCt]]] as const) {
      expect.soft(throws(() => b.buildItem('SECURE', { ...w, id_number: v })), `SECURE id_number refuses ${name}`).toBe(true);
      expect.soft(throws(() => b.buildItem('SECURE', { ...w, bank_account: v })), `SECURE bank_account refuses ${name}`).toBe(true);
    }
    expect.soft(throws(() => b.buildItem('SECURE', { ...w, id_number: { ct: SECRET.idCt, last4: '87' } })), 'last4 is four digits').toBe(true);

    const emp = b.buildItem('EMP', { ...w, ...empInput({ end_date: '2027-03-31', leave_reason: 'RESIGNATION' /* child lock nh-376.1: EMP leave_reason is one of NH-376's five codes (D-376.18) */ }) });
    expect.soft(keys(emp), 'EMP: start, end, leave reason, source, and due for a future last day').toEqual([...COMMON, 'start_date', 'end_date', 'leave_reason', 'source', 'due', 'due_at'].sort());
    expect.soft([emp.kind, indexesOf(emp), indexesOf(b.buildItem('EMP', { ...w, ...empInput({ start_date: '2020-01-01' }) }))], 'EMP: in due_dates only while a date is ahead').toEqual(['EMP', ['due_dates'], []]);

    const job = b.buildItem('JOB', { ...w, ...jobInput({ effective_to: '2027-06-30', reason: 'promotion' }) });
    expect.soft(keys(job).filter((k) => k !== 'seq'), 'JOB: the job line fields (seq may be kept), due for a future date, no mgr_key').toEqual([...COMMON, 'effective_from', 'effective_to', 'job_title', 'department', 'manager_id', 'manager_name', 'location', 'work_type', 'reason', 'due', 'due_at'].sort());
    expect.soft([job.kind, indexesOf(job), indexesOf(b.buildItem('JOB', { ...w, ...jobInput({ effective_from: '2026-01-01' }) }))], 'JOB: in due_dates only while ahead; never in by_manager').toEqual(['JOB', ['due_dates'], []]);

    const pay = b.buildItem('PAY', { ...w, effective_from: '2027-01-04', salary: sec(SECRET.salaryCt), currency: 'ZAR', period: 'month', reason: 'start', approved_by: 'sub-hr-1' });
    expect.soft(keys(pay), 'PAY: salary { ct }, currency, period beside it (FR-12)').toEqual([...COMMON, 'effective_from', 'salary', 'currency', 'period', 'reason', 'approved_by'].sort());
    expect.soft([pay.kind, pay.salary, pay.currency, pay.period, indexesOf(pay)], 'PAY values').toEqual(['PAY', { ct: SECRET.salaryCt }, 'ZAR', 'month', []]);
    const payIn = { ...w, effective_from: '2027-01-04', salary: sec(SECRET.salaryCt), currency: 'ZAR', period: 'month' };
    for (const [name, v] of [['plain salary', { ...payIn, salary: '35000.00' }], ['a number', { ...payIn, salary: 3500000 }], ['salary with last4', { ...payIn, salary: { ct: SECRET.salaryCt, last4: '0000' } }], ['no currency', { ...payIn, currency: undefined }], ['lower-case currency', { ...payIn, currency: 'zar' }], ['no period', { ...payIn, period: undefined }]] as const) {
      expect.soft(throws(() => b.buildItem('PAY', v)), `PAY refuses ${name}`).toBe(true);
    }

    const reqIn = { ...w, request_id: 'req-1', request_type: 'bank_account', created_at: NOW, request_status: 'OPEN', new_value: sec(SECRET.reqCt, SECRET.reqLast4), display_name: 'Nomvula Z.', proof_document_id: 'doc-1', guard_results: 'ok', batsi_line: SECRET.batsi, reason: SECRET.reason, decided_by: 'sub-hr-2' };
    const req = b.buildItem('REQ', reqIn);
    expect.soft(keys(req), 'REQ: type, value { ct }, proof, guards, Batsi line, status, decider, reason; req_open while open').toEqual([...COMMON, 'request_id', 'request_type', 'created_at', 'request_status', 'new_value', 'display_name', 'proof_document_id', 'guard_results', 'batsi_line', 'reason', 'decided_by', 'req_open'].sort());
    expect.soft([req.kind, req.req_open, indexesOf(req)], 'open REQ: in open_requests').toEqual(['REQ', NOW, ['open_requests']]);
    const closed = b.buildItem('REQ', { ...reqIn, request_status: 'APPROVED' });
    expect.soft([closed.req_open, indexesOf(closed)], 'a closed REQ never has req_open').toEqual([undefined, []]);
    expect.soft(throws(() => b.buildItem('REQ', { ...reqIn, new_value: '12345678901' })), 'a restricted request refuses a plain new value').toBe(true);
    expect.soft(throws(() => b.buildItem('REQ', { ...reqIn, request_type: 'salary', new_value: 4200000 })), 'a salary request refuses a plain number').toBe(true);
    expect.soft(b.buildItem('REQ', { ...reqIn, request_type: 'date_of_birth', new_value: '1990-01-01' }).new_value, 'a date-of-birth request may hold its new value in plain text').toBe('1990-01-01'); // child lock nh-365.13: NH-373 D-373.19 (a) refuses a REQ of any type outside its five

    const hidden = b.buildItem('HIST', { ...w, hist_id: 'h-1', field: 'bank_account', old: sec(SECRET.bankCt, SECRET.bankLast4), new: sec(SECRET.reqCt, SECRET.reqLast4) });
    expect.soft([hidden.kind, hidden.field, hidden.changed, hidden.old, hidden.new], 'HIST of a hidden field: field and changed: true only').toEqual(['HIST', 'bank_account', true, undefined, undefined]);
    for (const f of ['id_number', 'tax_number', 'bank_account', 'salary']) {
      let h: any;
      try { h = b.buildItem('HIST', { ...w, hist_id: 'h-2', field: f, old: '9001015009087', new: '8001015009087' }); } catch { h = undefined; }
      expect.soft(h === undefined || (h.old === undefined && h.new === undefined && h.changed === true), `HIST of ${f} never holds its old or new value`).toBe(true);
    }
    const shown = b.buildItem('HIST', { ...w, hist_id: 'h-3', field: 'phone', old: '082 000 0000', new: '083 000 0000' });
    expect.soft([shown.field, shown.old, shown.new, indexesOf(shown)], 'HIST of a plain field holds old and new').toEqual(['phone', '082 000 0000', '083 000 0000', []]);
    let leaky: any;
    try { leaky = b.buildItem('HIST', { ...w, hist_id: 'h-4', field: 'phone', old: sec(SECRET.bankCt, SECRET.bankLast4) }); } catch { leaky = undefined; }
    expect.soft(leaky === undefined || !/"ct"|last4/.test(JSON.stringify(leaky)), 'HIST never carries a { ct } object or a last-4').toBe(true);

    for (const bad of ['salary', 'id_number', 'tax_number', 'bank_account', 'notes', 'score', 'scores', 'cv_key', 'cv', 'interview_notes']) {
      expect.soft(throws(() => b.buildItem('PROFILE', { ...w, ...profileInput(), [bad]: bad === 'salary' ? '35000' : 'x' })), `PROFILE refuses ${bad} (no salary, ID, tax or bank in plain text; no candidate notes, scores or CV)`).toBe(true);
    }
    for (const kind of ['PROFILE', 'EMP', 'JOB', 'PAY', 'REQ', 'HIST', 'OFFER_LINK']) {
      expect.soft(throws(() => b.buildItem(kind, { ...w, bogus_field: 'x' })), `${kind} refuses a field it does not hold`).toBe(true);
    }
    expect.soft(throws(() => b.buildItem('PROFILE', { ...w, ...profileInput(), origin: 'robot' })), 'an unknown origin is refused').toBe(true);
    for (const o of ['app', 'offer', 'migration', 'upload', 'daily', 'e2e']) expect.soft(b.buildItem('PROFILE', { ...w, ...profileInput(), origin: o }).origin, `origin ${o} is allowed`).toBe(o);
    expect.soft(throws(() => b.buildItem('PROFILE', { ...w, ...profileInput(), changed_by: '' })), 'changed_by is needed').toBe(true);
    expect.soft(throws(() => b.buildItem('PROFILE', { ...w, ...profileInput(), status: 'FIRED' })), 'an unknown status is refused').toBe(true);
  });

  // ---------------------------------------------------------------- AC-7 Write commands

  test('AC-7 Each D-365.8 command has its items, order and conditions; version only through a name; no delete; at most 25 items', async ({}, testInfo) => {
    once(testInfo);
    const b = await builder();
    const w = who(A, ID_A);
    const pkA = `TENANT#${A}#PERSON#${ID_A}`;
    const all: [string, any][] = [];
    const np = b.newPersonCommand(TABLE, w, { profile: profileInput(), employment: empInput(), job: jobInput(), history: [{ hist_id: 'h-1', field: 'status', new: 'NEW' }], offer_id: 'offer-1' });
    all.push(['new person', np]);
    expect.soft(itemsOf(np).map(kindOf), 'new person: Put PROFILE, Put EMP, Put JOB, Put HIST, Put offer link (one transaction)').toEqual(['Put PROFILE', 'Put EMP', 'Put JOB', 'Put HIST', 'Put OFFER_LINK']);
    const npP = itemsOf(np)[0].Put;
    expect.soft(npP.ConditionExpression ?? '', 'PROFILE Put: attribute_not_exists(pk)').toMatch(/^\s*attribute_not_exists\s*\(\s*pk\s*\)\s*$/);
    expect.soft(plain(npP.Item.open_employment), 'PROFILE carries open_employment = the EMP sort key').toBe('EMP#2027-01-04');
    expect.soft([plain(npP.Item.job_title), plain(npP.Item.manager_id), plain(npP.Item.mgr_key)], 'PROFILE carries the current-job copy from the first JOB line (D-365.10)').toEqual(['Baker', 'mgr-7', `TENANT#${A}#MGR#mgr-7`]);
    expect.soft(itemsOf(np)[4].Put.ConditionExpression ?? '', 'offer link Put: attribute_not_exists(pk)').toMatch(/^\s*attribute_not_exists\s*\(\s*pk\s*\)\s*$/);
    expect.soft(itemsOf(np).every((op: any) => Object.values(op).every((p: any) => p.TableName === TABLE)), 'every item on the table given').toBe(true);
    expect.soft(itemsOf(b.newPersonCommand(TABLE, w, { profile: profileInput(), employment: empInput(), job: jobInput() })).map(kindOf), 'without an offer: no link').toEqual(['Put PROFILE', 'Put EMP', 'Put JOB']);

    const pu = b.profileUpdateCommand(TABLE, w, { expected_version: 3, set: { phone: '083 111 2222', preferred_name: 'Vee' }, history: [{ hist_id: 'h-2', field: 'phone', old: SECRET.phone, new: '083 111 2222' }] });
    all.push(['profile update', pu]);
    expect.soft(itemsOf(pu).map(kindOf), 'profile update: Update PROFILE, then Put HIST').toEqual(['Update PROFILE', 'Put HIST']);
    const puU = itemsOf(pu)[0].Update;
    expect.soft([puU.Key.pk.S, tenantGuard(puU), versionGuard(puU)], 'guarded by tenant_id = :t (the caller\'s company) AND version = :expected').toEqual([pkA, A, 3]);
    const vName = Object.entries(puU.ExpressionAttributeNames ?? {}).find(([, v]) => v === 'version')?.[0] ?? '#none';
    const setTo = new RegExp(`${vName}\\s*=\\s*(:[\\w]+)`).exec(puU.UpdateExpression.replace(/^.*?SET/s, ''))?.[1];
    expect.soft(setTo ? plain(puU.ExpressionAttributeValues[setTo]) : undefined, 'SET version = expected + 1').toBe(4);

    const oe = b.openEmploymentCommand(TABLE, w, { employment: empInput({ start_date: '2028-01-01' }) });
    all.push(['open employment', oe]);
    const oeU = itemsOf(oe).find((x: any) => x.Update && x.Update.Key.sk.S === 'PROFILE')?.Update;
    expect.soft(itemsOf(oe).map(kindOf).slice(0, 2).sort(), 'open employment: Put EMP and Update PROFILE').toEqual(['Put EMP', 'Update PROFILE']);
    expect.soft(oeU?.ConditionExpression ?? '', 'condition attribute_not_exists(open_employment)').toMatch(/attribute_not_exists\s*\(\s*open_employment\s*\)/);
    expect.soft(tenantGuard(oeU ?? {}), 'and tenant_id = :t').toBe(A);
    const ce = b.closeEmploymentCommand(TABLE, w, { start_date: '2027-01-04', end_date: '2027-12-31', leave_reason: 'RESIGNATION' /* child lock nh-376.1: EMP leave_reason is one of NH-376's five codes (D-376.18) */ });
    all.push(['close employment', ce]);
    const ceU = itemsOf(ce).find((x: any) => x.Update && x.Update.Key.sk.S === 'PROFILE')?.Update;
    expect.soft(ceU?.UpdateExpression ?? '', 'close: REMOVE open_employment').toMatch(/REMOVE[^]*\bopen_employment\b/);
    expect.soft(tenantGuard(ceU ?? {}), 'and tenant_id = :t').toBe(A);

    const jl = b.jobLineCommand(TABLE, w, { expected_version: 2, job: jobInput({ effective_from: '2027-03-01', seq: '1', job_title: 'Head baker', manager_id: 'mgr-9', manager_name: 'Sizwe Dube' }), shorten: { effective_from: '2027-01-04', seq: '1', effective_to: '2027-02-28' } });
    all.push(['job line', jl]);
    expect.soft(itemsOf(jl).map(kindOf).slice(0, 3), 'job line: Put JOB, Update PROFILE, Update the line before (shortened)').toEqual(['Put JOB', 'Update PROFILE', 'Update JOB']);
    const jlU = itemsOf(jl)[1].Update;
    expect.soft([tenantGuard(jlU), versionGuard(jlU)], 'PROFILE copy guarded by company and version').toEqual([A, 2]);
    const jlVals = JSON.stringify(jlU.ExpressionAttributeValues);
    expect.soft([jlVals.includes('"Head baker"'), jlVals.includes(`"TENANT#${A}#MGR#mgr-9"`)], 'the copy takes the new title and the new manager key of the caller\'s company').toEqual([true, true]);
    expect.soft(JSON.stringify(itemsOf(jl)[2].Update.ExpressionAttributeValues).includes('"2027-02-28"'), 'the line before ends the day before').toBe(true);

    const ob = b.openBankRequestCommand(TABLE, w, { request: { request_id: 'req-9', request_type: 'bank_account', created_at: NOW, request_status: 'OPEN', new_value: sec(SECRET.reqCt, SECRET.reqLast4) } });
    all.push(['open bank request', ob]);
    expect.soft(itemsOf(ob).map(kindOf), 'open bank request: Put REQ, Update PROFILE').toEqual(['Put REQ', 'Update PROFILE']);
    expect.soft(itemsOf(ob)[1].Update.ConditionExpression ?? '', 'attribute_not_exists(open_bank_request)').toMatch(/attribute_not_exists\s*\(\s*open_bank_request\s*\)/);
    for (const decision of ['APPROVED', 'DECLINED', 'CANCELLED']) {
      const d = b.decideBankRequestCommand(TABLE, w, { request_id: 'req-9', created_at: NOW, decision, decided_by: 'sub-hr-2' });
      all.push([`bank request ${decision}`, d]);
      const kinds = itemsOf(d).map(kindOf);
      expect.soft(kinds.sort(), `${decision}: the REQ status change and the PROFILE in one transaction`).toEqual(['Update PROFILE', 'Update REQ']);
      const prof = itemsOf(d).find((x: any) => x.Update.Key.sk.S === 'PROFILE').Update;
      expect.soft(prof.UpdateExpression, `${decision}: REMOVE open_bank_request`).toMatch(/REMOVE[^]*\bopen_bank_request\b/);
      const reqU = itemsOf(d).find((x: any) => x.Update.Key.sk.S !== 'PROFILE').Update;
      expect.soft([reqU.Key.sk.S, JSON.stringify(reqU.ExpressionAttributeValues).includes(`"${decision}"`), /REMOVE[^]*\breq_open\b/.test(reqU.UpdateExpression)], `${decision}: the REQ gets its status and leaves open_requests`).toEqual([`REQ#${NOW}#req-9`, true, true]);
    }

    const sm = b.statusMoveCommand(TABLE, w, { to: 'ACTIVE', expected_version: 1, first_name: SECRET.firstName, last_name: SECRET.lastName });
    all.push(['status move', sm]);
    const smU = itemsOf(sm)[0].Update;
    const sName = Object.entries(smU.ExpressionAttributeNames ?? {}).find(([, v]) => v === 'status')?.[0];
    expect.soft(!!sName && new RegExp(`${sName}\\s+IN\\s*\\(`).test(smU.ConditionExpression), 'status move: condition #s IN (...) through a name').toBe(true);
    expect.soft(tenantGuard(smU), 'and tenant_id = :t').toBe(A);
    for (const [from, to] of [['NEW', 'LEFT'], ['ACTIVE', 'NEW'], ['ACTIVE', 'WITHDRAWN'], ['LEFT', 'ACTIVE'], ['WITHDRAWN', 'ACTIVE'], ['ON_NOTICE', 'NEW']]) {
      expect.soft(throws(() => b.statusMoveCommand(TABLE, w, { from, to, expected_version: 1, first_name: 'a', last_name: 'b' })), `${from} to ${to} is refused before writing`).toBe(true);
    }
    expect.soft(throws(() => b.statusMoveCommand(TABLE, w, { to: 'FIRED', expected_version: 1, first_name: 'a', last_name: 'b' })), 'an unknown status is refused').toBe(true);

    for (const [name, cmd] of all) {
      const ops = itemsOf(cmd);
      expect.soft(ops.length, `${name}: at most 25 items`).toBeLessThanOrEqual(25);
      expect.soft(ops.filter((x: any) => x.Delete).length, `${name}: no Delete`).toBe(0);
      for (const op of ops) {
        const p = Object.values(op)[0] as any;
        for (const text of [p.ConditionExpression, p.UpdateExpression]) {
          if (text) expect.soft(/(^|[^#:\w])(version|status)\b/.test(text), `${name}: "version" and "status" only through ExpressionAttributeNames (${text})`).toBe(false);
        }
        // Lock check round 1, F-1: every Update item, not only PROFILE (the shortened line before, the request), carries the caller's company.
        if (op.Update) expect.soft(tenantGuard(p), `${name}: every update (${p.Key?.sk?.S}) carries tenant_id = :t of the caller`).toBe(A);
      }
    }
    expect.soft(Object.keys(b).filter((k) => /delete|remove|purge|erase/i.test(k)), 'the builder offers no delete').toEqual([]);
    const many = Array.from({ length: 30 }, (_x, i) => ({ hist_id: `h-${i}`, field: 'phone', old: 'a', new: 'b' }));
    let big: any;
    try { big = b.newPersonCommand(TABLE, w, { profile: profileInput(), employment: empInput(), job: jobInput(), history: many }); } catch { big = undefined; }
    expect.soft(big === undefined, 'a transaction over 25 items is refused, never built').toBe(true);
  });

  // ---------------------------------------------------------------- AC-8 Conditions hold

  test('AC-8 On a stand-in table: second person, second offer link, stale version, second open employment, second bank request, a bad status move and another company\'s update are refused and write nothing; allowed paths bump version by one', async ({}, testInfo) => {
    once(testInfo);
    const b = await builder();
    const s = new Store(TABLE);
    await addPerson(s, A, ID_A, { offer_id: 'offer-1' });
    expect(plain(profileOf(s, A, ID_A)?.['version']), 'the new person is written, version 1').toBe(1);
    expect.soft(await refused(s, b.newPersonCommand(TABLE, who(A, ID_A), { profile: profileInput(), employment: empInput(), job: jobInput() })), 'a second new-person write for the same id is refused').toBe(true);
    expect.soft(await refused(s, b.newPersonCommand(TABLE, who(A, ID_A2), { profile: profileInput(), employment: empInput(), job: jobInput(), offer_id: 'offer-1' })), 'a second person for the same offer is refused (the offer link exists)').toBe(true);
    expect.soft(s.get(`TENANT#${A}#PERSON#${ID_A2}`, 'PROFILE'), 'and that person was not written').toBeUndefined();

    const w = who(A, ID_A);
    await s.run(b.profileUpdateCommand(TABLE, w, { expected_version: 1, set: { phone: '083 111 2222' }, history: [{ hist_id: 'h-2', field: 'phone', old: SECRET.phone, new: '083 111 2222' }] }));
    expect.soft([plain(profileOf(s, A, ID_A)?.['version']), plain(profileOf(s, A, ID_A)?.['phone'])], 'a profile update with the right version: version 2').toEqual([2, '083 111 2222']);
    expect.soft(s.get(`TENANT#${A}#PERSON#${ID_A}`, `HIST#${NOW}#h-2`), 'with its history line').toBeTruthy();
    expect.soft(await refused(s, b.profileUpdateCommand(TABLE, w, { expected_version: 1, set: { phone: '000' } })), 'a stale version is refused').toBe(true);

    expect.soft(await refused(s, b.openEmploymentCommand(TABLE, w, { employment: empInput({ start_date: '2028-01-01' }) })), 'a second open employment is refused').toBe(true);
    await s.run(b.closeEmploymentCommand(TABLE, w, { start_date: '2027-01-04', end_date: '2027-12-31' }));
    expect.soft(profileOf(s, A, ID_A)?.['open_employment'], 'closing removes open_employment').toBeUndefined();
    await s.run(b.openEmploymentCommand(TABLE, w, { employment: empInput({ start_date: '2028-01-01' }) }));
    expect.soft(plain(profileOf(s, A, ID_A)?.['open_employment']), 'then a new one may open').toBe('EMP#2028-01-01');

    const req = (id: string) => ({ request: { request_id: id, request_type: 'bank_account', created_at: NOW, request_status: 'OPEN', new_value: sec(SECRET.reqCt, SECRET.reqLast4) } });
    await s.run(b.openBankRequestCommand(TABLE, w, req('req-1')));
    expect.soft(await refused(s, b.openBankRequestCommand(TABLE, w, req('req-2'))), 'a second open bank request is refused').toBe(true);
    expect.soft(await refused(s, b.decideBankRequestCommand(TABLE, w, { request_id: 'req-2', created_at: NOW, decision: 'APPROVED', decided_by: 'sub-hr-2' })), 'deciding a request that is not the open one is refused').toBe(true);
    await s.run(b.decideBankRequestCommand(TABLE, w, { request_id: 'req-1', created_at: NOW, decision: 'DECLINED', decided_by: 'sub-hr-2' }));
    const r1 = s.get(`TENANT#${A}#PERSON#${ID_A}`, `REQ#${NOW}#req-1`)!;
    expect.soft([plain(r1['request_status']), r1['req_open'], profileOf(s, A, ID_A)?.['open_bank_request']], 'declined: status set, out of open_requests, the person may ask again').toEqual(['DECLINED', undefined, undefined]);
    expect.soft(await refused(s, b.decideBankRequestCommand(TABLE, w, { request_id: 'req-1', created_at: NOW, decision: 'APPROVED', decided_by: 'sub-hr-2' })), 'a decided request cannot be decided again').toBe(true);
    await s.run(b.openBankRequestCommand(TABLE, w, req('req-3')));
    expect.soft(plain(profileOf(s, A, ID_A)?.['open_bank_request']), 'a new request may open after the decision').toBe('req-3');

    // Status moves: NEW -> LEFT refused on the table even when the builder is asked for "to LEFT" only.
    const nm = (to: string, v: number) => b.statusMoveCommand(TABLE, w, { to, expected_version: v, first_name: SECRET.firstName, last_name: SECRET.lastName });
    expect.soft(await refused(s, nm('LEFT', 2)), 'NEW to LEFT is refused by the condition').toBe(true);
    expect.soft(await refused(s, nm('ON_NOTICE', 2)), 'NEW to ON_NOTICE is refused by the condition').toBe(true);
    await s.run(nm('ACTIVE', 2));
    const p = profileOf(s, A, ID_A)!;
    expect.soft([plain(p['status']), plain(p['version']), p['due'], p['due_at'], String(plain(p['list_key'])).startsWith('ACTIVE#')], 'NEW to ACTIVE: version 3, no longer due, list key under ACTIVE').toEqual(['ACTIVE', 3, undefined, undefined, true]);
    expect.soft(await refused(s, nm('LEFT', 3)), 'ACTIVE to LEFT is refused (on notice first)').toBe(true);
    expect.soft(await refused(s, nm('ON_NOTICE', 2)), 'a stale version on a status move is refused').toBe(true);
    await s.run(nm('ON_NOTICE', 3));
    await s.run(nm('LEFT', 4));
    await s.run(nm('NEW', 5));
    expect.soft(plain(profileOf(s, A, ID_A)!['version']), 'ACTIVE to ON_NOTICE to LEFT to NEW (rehire): one bump each').toBe(6);

    await s.run(b.jobLineCommand(TABLE, w, { expected_version: 6, job: jobInput({ effective_from: '2028-01-01', job_title: 'Head baker', manager_id: 'mgr-9', manager_name: 'Sizwe Dube' }) }));
    const p2 = profileOf(s, A, ID_A)!;
    expect.soft([plain(p2['version']), plain(p2['job_title']), plain(p2['mgr_key'])], 'a job line bumps version and moves the copy and manager key').toEqual([7, 'Head baker', `TENANT#${A}#MGR#mgr-9`]);
    expect.soft(await refused(s, b.jobLineCommand(TABLE, w, { expected_version: 6, job: jobInput({ effective_from: '2028-02-01' }) })), 'a job line on a stale version is refused').toBe(true);
    expect.soft(s.get(`TENANT#${A}#PERSON#${ID_A}`, 'JOB#2028-02-01#1'), 'and its JOB item is not written').toBeUndefined();

    // Another company's update on A's item: refused, nothing written.
    await addPerson(s, B, ID_B);
    const forged = b.profileUpdateCommand(TABLE, who(B, ID_B), { expected_version: 7, set: { phone: '000' } });
    for (const op of itemsOf(forged)) { const p3 = Object.values(op)[0] as any; if (p3.Key) p3.Key.pk = { S: `TENANT#${A}#PERSON#${ID_A}` }; if (p3.Item) p3.Item.pk = { S: `TENANT#${A}#PERSON#${ID_A}` }; }
    expect.soft(await refused(s, forged), 'company B\'s update aimed at A\'s key (with A\'s version) is refused').toBe(true);
  });

  // ---------------------------------------------------------------- AC-9 Event mapping

  test('AC-9 people-events.mjs maps each D-365.11 row to exactly that event or none, with the common detail; migration makes none', async ({}, testInfo) => {
    once(testInfo);
    const b = await builder();
    const e = await events();
    const w = who(A, ID_A, 'app', 'sub-hr-1');
    const prof = b.buildItem('PROFILE', { ...w, ...profileInput({ employee_id: 'emp-77' }) });
    const active = { ...prof, status: 'ACTIVE', list_key: 'ACTIVE#x#y', version: 2, due: undefined, due_at: undefined };
    const secure = b.buildItem('SECURE', { ...w, id_number: sec(SECRET.idCt, SECRET.idLast4), bank_account: sec(SECRET.bankCt, SECRET.bankLast4), bank_hash: SECRET.bankHash });
    const job = b.buildItem('JOB', { ...w, ...jobInput() });
    const pay = b.buildItem('PAY', { ...w, effective_from: '2027-01-04', salary: sec(SECRET.salaryCt), currency: 'ZAR', period: 'month' });
    const req = b.buildItem('REQ', { ...w, request_id: 'req-1', request_type: 'bank_account', created_at: NOW, request_status: 'OPEN', new_value: sec(SECRET.reqCt, SECRET.reqLast4), reason: SECRET.reason });
    const emp = b.buildItem('EMP', { ...w, ...empInput() });
    const hist = b.buildItem('HIST', { ...w, hist_id: 'h', field: 'phone', old: SECRET.phone, new: '083' });
    const link = b.buildItem('OFFER_LINK', { ...w, offer_id: 'offer-1' });
    const later = (x: Record<string, unknown>, more: Record<string, unknown>) => ({ ...x, changed_at: '2026-12-12T09:00:00.000Z', changed_by: 'sub-hr-2', ...more });

    const common = (r: any, img: Record<string, unknown>, emp?: string) => ({ tenant_id: A, person_id: ID_A, change_id: r.eventID, origin: img['origin'], actor: img['changed_by'], at: img['changed_at'], ...(emp ? { employee_id: emp } : {}) });
    const cases: [string, any, string | null, (r: any, img: any) => Record<string, unknown>][] = [];
    const add = (name: string, r: any, type: string | null, detail: (r: any, img: any) => Record<string, unknown> = () => ({})) => cases.push([name, r, type, detail]);
    add('PROFILE INSERT', record('INSERT', prof), 'person.created', (r, i) => ({ ...common(r, i, 'emp-77'), status: 'NEW' }));
    const onNotice = later(active, { status: 'ON_NOTICE', version: 3 });
    add('PROFILE MODIFY to LEFT', record('MODIFY', later(onNotice, { status: 'LEFT', version: 4, list_key: 'LEFT#x#y' }), onNotice), 'person.left', (r, i) => ({ ...common(r, i, 'emp-77'), status_from: 'ON_NOTICE' }));
    add('PROFILE MODIFY phone', record('MODIFY', later(active, { phone: '083 999 0000', version: 3 }), active), 'person.updated', (r, i) => ({ ...common(r, i, 'emp-77'), fields: ['phone'] }));
    add('PROFILE MODIFY NEW to ACTIVE', record('MODIFY', later(active, {}), prof), 'person.updated', null as any);
    add('PROFILE MODIFY version, changed_*, due and the job copy only', record('MODIFY', later(active, { version: 3, job_title: 'Head baker', department: 'Bakery', manager_id: 'mgr-9', manager_name: 'Sizwe', mgr_key: `TENANT#${A}#MGR#mgr-9`, location: 'Soweto 2', work_type: 'contract', due: 'DUE', due_at: `2027-02-01#${prof.pk}#PROFILE` }), active), null);
    add('SECURE INSERT', record('INSERT', secure), 'person.updated', null as any);
    add('SECURE MODIFY bank', record('MODIFY', later(secure, { bank_account: sec(SECRET.reqCt, SECRET.reqLast4), bank_hash: 'beef' }), secure), 'person.updated', null as any);
    add('JOB INSERT', record('INSERT', job), 'job.changed', (r, i) => ({ ...common(r, i), effective_from: '2027-01-04', line: 'job' }));
    add('JOB MODIFY title', record('MODIFY', later(job, { job_title: 'Head baker' }), job), 'job.changed', (r, i) => ({ ...common(r, i), effective_from: '2027-01-04', line: 'job' }));
    add('JOB MODIFY effective_to only', record('MODIFY', later(job, { effective_to: '2027-02-28' }), job), null);
    add('PAY INSERT', record('INSERT', pay), 'job.changed', (r, i) => ({ ...common(r, i), effective_from: '2027-01-04', line: 'pay' }));
    add('PAY MODIFY', record('MODIFY', later(pay, { salary: sec(SECRET.reqCt) }), pay), 'job.changed', (r, i) => ({ ...common(r, i), effective_from: '2027-01-04', line: 'pay' }));
    add('REQ INSERT', record('INSERT', req), 'request.created', (r, i) => ({ ...common(r, i), request_id: 'req-1', request_type: 'bank_account' }));
    for (const [s, t] of [['APPROVED', 'request.approved'], ['DECLINED', 'request.declined'], ['CANCELLED', 'request.cancelled']]) {
      add(`REQ MODIFY to ${s}`, record('MODIFY', later(req, { request_status: s, req_open: undefined, decided_by: 'sub-hr-2' }), req), t!, (r, i) => ({ ...common(r, i), request_id: 'req-1', request_type: 'bank_account' }));
    }
    add('REQ MODIFY guard results only', record('MODIFY', later(req, { guard_results: 'checked' }), req), null);
    add('EMP INSERT', record('INSERT', emp), null);
    add('EMP MODIFY', record('MODIFY', later(emp, { end_date: '2027-12-31' }), emp), null);
    add('HIST INSERT', record('INSERT', hist), null);
    add('offer link INSERT', record('INSERT', link), null);
    add('PROFILE REMOVE', record('REMOVE', undefined, prof), null);
    add('REQ REMOVE', record('REMOVE', undefined, req), null);
    for (const [name, img] of [['PROFILE', prof], ['JOB', job], ['REQ', req], ['SECURE', secure], ['PAY', pay]] as const) {
      add(`${name} INSERT with origin migration`, record('INSERT', { ...img, origin: 'migration' }), null);
    }
    add('PROFILE MODIFY with origin migration', record('MODIFY', later(active, { phone: '000', origin: 'migration' }), active), null);
    add('PROFILE INSERT with origin upload', record('INSERT', { ...prof, origin: 'upload' }), 'person.created', (r, i) => ({ ...common(r, i, 'emp-77'), status: 'NEW' }));
    add('PROFILE INSERT with origin e2e', record('INSERT', { ...prof, origin: 'e2e' }), 'person.created', (r, i) => ({ ...common(r, i, 'emp-77'), status: 'NEW' }));

    for (const [name, r, type, detail] of cases) {
      let got: any;
      try { got = e.eventFor(r); } catch (err) { got = { threw: String(err) }; }
      if (type === null) { expect.soft(got ?? null, `${name}: no event`).toBeNull(); continue; }
      expect.soft(got?.detailType, `${name}: ${type}`).toBe(type);
      const img = unmarshall(r.dynamodb.NewImage);
      if (detail) { expect.soft(got?.detail, `${name}: exactly the common detail and its own`).toEqual(detail(r, img)); continue; }
      // person.updated: the common part, then fields (names only) and the status move.
      const d = got?.detail ?? {};
      const base = common(r, img, img['kind'] === 'PROFILE' ? 'emp-77' : undefined);
      for (const [k, v] of Object.entries(base)) expect.soft(d[k], `${name}: ${k}`).toEqual(v);
      expect.soft(Array.isArray(d.fields) && d.fields.every((f: unknown) => typeof f === 'string'), `${name}: fields are names`).toBe(true);
      expect.soft((d.fields ?? []).filter((f: string) => ['version', 'changed_by', 'changed_at', 'origin', 'due', 'due_at', 'list_key', 'mgr_key', 'pk', 'sk', 'tenant_id', 'kind', 'person_id'].includes(f)), `${name}: no bookkeeping or key field named`).toEqual([]);
      if (name === 'PROFILE MODIFY NEW to ACTIVE') expect.soft([d.fields?.includes('status'), d.status_from, d.status_to], `${name}: status named, from NEW to ACTIVE`).toEqual([true, 'NEW', 'ACTIVE']);
      if (name === 'SECURE INSERT') expect.soft([d.fields?.includes('id_number'), d.fields?.includes('bank_account')], `${name}: the secure field names`).toEqual([true, true]);
      if (name === 'SECURE MODIFY bank') expect.soft([d.fields?.includes('bank_account'), d.fields?.includes('id_number')], `${name}: the changed field only`).toEqual([true, false]);
      expect.soft(Object.keys(d).filter((k) => !['tenant_id', 'person_id', 'change_id', 'origin', 'actor', 'at', 'employee_id', 'fields', 'status_from', 'status_to'].includes(k)), `${name}: nothing else in the detail`).toEqual([]);
    }
  });

  // ---------------------------------------------------------------- AC-10 Handler

  test('AC-10 The handler puts one entry per mapped record, in order, on EVENT_BUS_NAME; reports the first failed record only; retries resend nothing before it; a mismatch is logged, not sent, not failed', async ({}, testInfo) => {
    once(testInfo);
    expect(existsSync(handlerFile()), 'lambda/peopleChangeStream/index.mjs exists').toBe(true);
    const b = await builder();
    const w = who(A, ID_A);
    const prof = b.buildItem('PROFILE', { ...w, ...profileInput() });
    const job = b.buildItem('JOB', { ...w, ...jobInput() });
    const hist = b.buildItem('HIST', { ...w, hist_id: 'h', field: 'phone', old: 'a', new: 'b' });
    const req = b.buildItem('REQ', { ...w, request_id: 'req-1', request_type: 'date_of_birth', created_at: NOW, request_status: 'OPEN', new_value: '1990-01-01' }); // child lock nh-365.13: NH-373 D-373.19 (a)
    const secure = b.buildItem('SECURE', { ...w, id_number: sec(SECRET.idCt, SECRET.idLast4) });
    const batch = [record('INSERT', prof), record('INSERT', hist), record('INSERT', job), record('INSERT', { ...prof, person_id: ID_A2, pk: `TENANT#${A}#PERSON#${ID_A2}`, origin: 'migration' }), record('INSERT', req), record('MODIFY', { ...secure, id_number: sec(SECRET.taxCt, SECRET.taxLast4) }, secure)];
    const bus = 'bus-from-env-nh365';
    const ok = runHandler(batch, {}, { EVENT_BUS_NAME: bus });
    expect(ok.error, `the handler runs (${JSON.stringify(ok.error)})`).toBeUndefined();
    const put = putEntries(ok);
    expect.soft(put.map((c) => c.detailType), 'one entry per mapped record, in order').toEqual(['person.created', 'job.changed', 'request.created', 'person.updated']);
    expect.soft(put.map((c) => c.detail.change_id), 'each from its record').toEqual([batch[0]!.eventID, batch[2]!.eventID, batch[4]!.eventID, batch[5]!.eventID]);
    expect.soft([...new Set(put.map((c) => `${c.bus}|${c.source}`))], 'on the bus from EVENT_BUS_NAME, source naleko.people').toEqual([`${bus}|naleko.people`]);
    expect.soft(ok.response?.batchItemFailures ?? null, 'no failures: batchItemFailures is empty').toEqual([]);

    for (const k of [0, 1, 3]) {
      const mappedIdx = [0, 2, 4, 5][k]!;
      const r1 = runHandler(batch, { eventsFailAt: [k] }, { EVENT_BUS_NAME: bus });
      expect.soft(r1.response?.batchItemFailures, `entry ${k + 1} refused: batchItemFailures names that record only`).toEqual([{ itemIdentifier: batch[mappedIdx]!.dynamodb.SequenceNumber }]);
      // Lambda retries from the reported record; together every change goes out exactly once.
      const r2 = runHandler(batch.slice(mappedIdx), {}, { EVENT_BUS_NAME: bus });
      expect.soft(r2.response?.batchItemFailures, 'the retry succeeds').toEqual([]);
      const ids = [...putEntries(r1), ...putEntries(r2)].map((c) => c.detail.change_id);
      expect.soft(ids, `entry ${k + 1} refused then retried: each change once, in order, none before it resent`).toEqual([batch[0]!.eventID, batch[2]!.eventID, batch[4]!.eventID, batch[5]!.eventID]);
    }
    const thrown = runHandler(batch, { eventsThrowAt: 0 }, { EVENT_BUS_NAME: bus });
    expect.soft(thrown.response?.batchItemFailures, 'PutEvents throws on the first entry: the first record is reported').toEqual([{ itemIdentifier: batch[0]!.dynamodb.SequenceNumber }]);

    const again = [runHandler([batch[0]!]), runHandler([batch[0]!])].map((r) => putEntries(r).map((c) => c.detail.change_id));
    expect.soft(again, 'the same record twice gives the same change_id').toEqual([[batch[0]!.eventID], [batch[0]!.eventID]]);

    const mismatch = record('INSERT', { ...prof, tenant_id: B }, undefined, 'evt-mismatch-365');
    const mm = runHandler([mismatch, batch[2]!]);
    expect.soft(putEntries(mm).map((c) => c.detail.change_id), 'a record whose tenant_id is not its key\'s company makes no event; the next still goes').toEqual([batch[2]!.eventID]);
    expect.soft(mm.response?.batchItemFailures, 'and is not a failure').toEqual([]);
    const lines = mm.output.split('\n').filter((l) => l.includes('PEOPLE_STREAM_MISMATCH'));
    expect.soft(lines.length, 'one log line PEOPLE_STREAM_MISMATCH').toBe(1);
    expect.soft([lines[0]?.includes('evt-mismatch-365'), /ten_|TENANT#|Nomvula/.test(lines[0] ?? '')], 'naming the eventID only, no company, key or name').toEqual([true, false]);
    const other = runHandler([record('INSERT', { ...job, tenant_id: B })]);
    expect.soft(triedEntries(other).length, 'a JOB record whose tenant_id is not its key\'s company: nothing sent').toBe(0);
  });

  // ---------------------------------------------------------------- AC-11 Nothing secret leaves

  test('AC-11 No event detail and no log line holds a value: ciphertext, last-4, names, emails, phone, address, request values or reasons, Batsi lines', async ({}, testInfo) => {
    once(testInfo);
    const b = await builder();
    const e = await events();
    const w = who(A, ID_A);
    const prof = b.buildItem('PROFILE', { ...w, ...profileInput({ manager_id: 'mgr-7', manager_name: 'Lindiwe Mokoena', employee_id: 'emp-1' }) });
    const secure = b.buildItem('SECURE', { ...w, id_number: sec(SECRET.idCt, SECRET.idLast4), tax_number: sec(SECRET.taxCt, SECRET.taxLast4), bank_account: sec(SECRET.bankCt, SECRET.bankLast4), bank_hash: SECRET.bankHash });
    const req = b.buildItem('REQ', { ...w, request_id: 'req-1', request_type: 'bank_account', created_at: NOW, request_status: 'OPEN', new_value: sec(SECRET.reqCt, SECRET.reqLast4), reason: SECRET.reason, batsi_line: SECRET.batsi, guard_results: SECRET.note, display_name: `${SECRET.firstName} ${SECRET.lastName}` });
    const pay = b.buildItem('PAY', { ...w, effective_from: '2027-01-04', salary: sec(SECRET.salaryCt), currency: 'ZAR', period: 'month', reason: SECRET.reason });
    const job = b.buildItem('JOB', { ...w, ...jobInput({ reason: SECRET.reason, manager_name: SECRET.preferred }) });
    const moved = { ...prof, phone: '083 999 0000', personal_email: 'new.private@gmail.example', address: '1 New Road', changed_at: '2026-12-12T09:00:00.000Z' };
    const left = { ...prof, status: 'LEFT' };
    const batch = [
      record('INSERT', prof), record('MODIFY', moved, prof), record('MODIFY', left, { ...prof, status: 'ON_NOTICE' }), record('INSERT', secure),
      record('MODIFY', { ...secure, bank_account: sec(SECRET.reqCt, SECRET.reqLast4) }, secure), record('INSERT', req),
      record('MODIFY', { ...req, request_status: 'DECLINED', reason: SECRET.reason }, req), record('INSERT', pay), record('INSERT', job),
      record('INSERT', { ...prof, tenant_id: B }),
    ];
    const planted = [...PLANTED, '083 999 0000', 'new.private@gmail.example', '1 New Road'];
    const leaks = (text: string) => planted.filter((v) => text.includes(String(v)));
    for (const r of batch) {
      let got: any = null;
      try { got = e.eventFor(r); } catch { got = null; }
      expect.soft(leaks(JSON.stringify(got ?? {})), `${r.eventName} ${unmarshall(r.dynamodb.NewImage ?? r.dynamodb.OldImage ?? {})['kind']}: no value in the event`).toEqual([]);
      expect.soft(/"ct"|last4/.test(JSON.stringify(got ?? {})), 'no { ct } or last-4 in the event').toBe(false);
    }
    const run = runHandler(batch);
    expect(putEntries(run).length, 'the handler sent the mapped records').toBeGreaterThanOrEqual(8);
    expect.soft(leaks(putEntries(run).map((c) => c.detailText).join('\n')), 'no planted value in any detail put on the bus').toEqual([]);
    expect.soft(leaks(run.output), 'no planted value in any log line').toEqual([]);
    expect.soft(/TENANT#|"pk"|NewImage|OldImage/.test(run.output), 'no key or image in the logs').toBe(false);
    const failing = runHandler(batch, { eventsFailAt: [2] });
    expect.soft(leaks(failing.output), 'nor when an entry fails').toEqual([]);
    expect.soft(/TENANT#|"pk"|NewImage|OldImage/.test(failing.output), 'no key or image in the failure logs').toBe(false);
  });

  // ---------------------------------------------------------------- AC-12 Company walk

  test('AC-12 Company B cannot touch or find company A: every update carries tenant_id = :t; B aimed at A\'s key is refused; by_manager with B\'s key finds none of A; indexes keyed by company except due_dates', async ({}, testInfo) => {
    once(testInfo);
    const b = await builder();
    const s = new Store(TABLE);
    // A and B each have a person under the SAME manager id string, and (forged) the same person id.
    await addPerson(s, A, ID_A, { profile: { user_sub: 'sub-shared' } });
    await addPerson(s, A, ID_A2);
    await addPerson(s, B, ID_B, { profile: { user_sub: 'sub-shared' } });
    await addPerson(s, B, ID_A);
    const before = JSON.stringify([profileOf(s, A, ID_A), profileOf(s, A, ID_A2)]);
    const wB = who(B, ID_B);
    const forgedCmds: [string, any][] = [
      ['profile update', b.profileUpdateCommand(TABLE, wB, { expected_version: 1, set: { phone: '000' } })],
      ['status move', b.statusMoveCommand(TABLE, wB, { to: 'WITHDRAWN', expected_version: 1, first_name: 'x', last_name: 'y' })],
      ['job line', b.jobLineCommand(TABLE, wB, { expected_version: 1, job: jobInput({ effective_from: '2027-05-01' }) })],
      ['open bank request', b.openBankRequestCommand(TABLE, wB, { request: { request_id: 'rq', request_type: 'bank_account', created_at: NOW, request_status: 'OPEN', new_value: sec(SECRET.reqCt) } })],
      ['close employment', b.closeEmploymentCommand(TABLE, wB, { start_date: '2027-01-04', end_date: '2027-12-31' })],
    ];
    for (const [name, cmd] of forgedCmds) {
      for (const op of itemsOf(cmd)) {
        const p = Object.values(op)[0] as any;
        if (p.Key) p.Key.pk = { S: p.Key.pk.S.replace(`TENANT#${B}#PERSON#${ID_B}`, `TENANT#${A}#PERSON#${ID_A}`) };
        if (p.Item) p.Item.pk = { S: p.Item.pk.S.replace(`TENANT#${B}#PERSON#${ID_B}`, `TENANT#${A}#PERSON#${ID_A}`) };
      }
      expect.soft(await refused(s, cmd), `company B's ${name} aimed at A's key is refused and writes nothing`).toBe(true);
    }
    // Lock check round 1, F-1: B's own job line is valid in B's partition; only its "line before" (shorten) is aimed at A's first JOB line.
    // The rest of the transaction would pass, so only the tenant check on that one item can refuse it.
    const shortB = b.jobLineCommand(TABLE, wB, { expected_version: 1, job: jobInput({ effective_from: '2027-03-01', seq: '1' }), shorten: { effective_from: '2027-01-04', seq: '1', effective_to: '2027-02-28' } });
    const lineBefore = itemsOf(shortB).filter((op: any) => op.Update && /^JOB#/.test(op.Update.Key?.sk?.S ?? ''));
    expect(lineBefore.length, 'B\'s job line with shorten has one Update on the line before').toBe(1);
    const jobSk = String(lineBefore[0].Update.Key.sk.S);
    const jobA = () => JSON.stringify(s.get(`TENANT#${A}#PERSON#${ID_A}`, jobSk) ?? null);
    const jobABefore = jobA();
    expect(jobABefore, `A has its first JOB line (${jobSk}) on the stand-in`).not.toBe('null');
    lineBefore[0].Update.Key.pk = { S: `TENANT#${A}#PERSON#${ID_A}` };
    expect.soft(await refused(s, shortB), 'company B\'s shortened line before, aimed at A\'s JOB line, is refused and writes nothing').toBe(true);
    expect.soft(jobA(), 'A\'s JOB line keeps its effective_to').toBe(jobABefore);
    // B's own commands for A's person id land in B's own partition and never touch A's.
    await s.run(b.profileUpdateCommand(TABLE, who(B, ID_A), { expected_version: 1, set: { phone: '000' } }));
    expect.soft(JSON.stringify([profileOf(s, A, ID_A), profileOf(s, A, ID_A2)]), 'B writing "the same person id" changes nothing of A').toBe(before);
    expect.soft(throws(() => b.profileUpdateCommand(TABLE, { ...wB, tenant_id: undefined }, { expected_version: 1, set: { phone: '0' } })), 'no company, no command').toBe(true);

    const table = coreTables()[0]?.block;
    expect(table, 'the core-people table exists in Terraform').toBeTruthy();
    const g = gsisOf(table!.body);
    const byManager = g.find((x) => x.name === 'by_manager');
    expect(byManager, 'Terraform has by_manager').toBeTruthy();
    const keyB = plain(profileOf(s, B, ID_B)?.[byManager!.hash]);
    const found = s.queryIndex(byManager!.hash, byManager!.range, String(keyB)).map((i) => `${plain(i['tenant_id'])}/${plain(i['person_id'])}`).sort();
    expect.soft(found, 'by_manager with company B\'s key (same manager id string as A) finds only B\'s people').toEqual([`${B}/${ID_A}`, `${B}/${ID_B}`].sort());
    const keyA = plain(profileOf(s, A, ID_A)?.[byManager!.hash]);
    expect.soft(s.queryIndex(byManager!.hash, byManager!.range, String(keyA)).every((i) => plain(i['tenant_id']) === A), 'and A\'s key only A\'s').toBe(true);
    const bySignin = g.find((x) => x.name === 'by_signin');
    expect.soft(s.queryIndex(bySignin!.hash, bySignin!.range, 'sub-shared').filter((i) => plain(i[bySignin!.range!]) === B).map((i) => plain(i['tenant_id'])), 'by_signin: "this sign-in in company B" finds only B').toEqual([B]);

    // Every index key the builder writes, except due_dates, has the item's own company in its hash or range; due_dates keys carry pk.
    const w = who(A, ID_A);
    const samples = [
      b.buildItem('PROFILE', { ...w, ...profileInput({ manager_id: 'mgr-7', user_sub: 'sub-1' }) }),
      b.buildItem('SECURE', { ...w, bank_account: sec(SECRET.bankCt, SECRET.bankLast4), bank_hash: SECRET.bankHash }),
      b.buildItem('EMP', { ...w, ...empInput({ end_date: '2027-06-30' }) }),
      b.buildItem('JOB', { ...w, ...jobInput() }),
      b.buildItem('REQ', { ...w, request_id: 'r', request_type: 'date_of_birth', created_at: NOW, request_status: 'OPEN', new_value: '1990-01-01' }), // child lock nh-365.13: NH-373 D-373.19 (a)
      ...s.all().map(unmarshall),
    ];
    for (const it of samples) {
      for (const x of g) {
        if (it[x.hash] === undefined || (x.range && it[x.range] === undefined)) continue;
        if (x.name === 'due_dates') { expect.soft(String(it[x.range!]).includes(`#${it['pk']}#`), `${it['kind']}: due_at carries the item's own pk (its company)`).toBe(true); continue; }
        const own = String(it['tenant_id']);
        expect.soft(String(it[x.hash]).includes(own) || String(it[x.range ?? '']).includes(own), `${it['kind']} in ${x.name}: its own company is in the index key`).toBe(true);
      }
    }
    // The handler's event tenant_id is the item's own.
    const run = runHandler(s.all().filter((i) => plain(i['tenant_id']) === B).map((i) => record('INSERT', unmarshall(i))));
    const sent = putEntries(run);
    expect.soft(sent.length > 0 && sent.every((c) => c.detail.tenant_id === B), 'company B\'s items make events with tenant_id B only').toBe(true);
  });

  // ---------------------------------------------------------------- AC-13 Scope

  test('AC-13 Only the store\'s files change outside tests; the frozen files do not; no model client; the Lambda imports only @aws-sdk and local files', async ({}, testInfo) => {
    once(testInfo);
    const mustExist = ['infra/core-people.tf', 'lambda/shared/people-items.mjs', 'lambda/shared/people-events.mjs', 'lambda/peopleChangeStream/index.mjs'];
    for (const f of mustExist) expect.soft(existsSync(join(REPO, f)), `${f} exists`).toBe(true);
    const allowed = (f: string) => f.startsWith('pepla-web/e2e/acceptance/') || ['infra/core-people.tf', 'infra/cloudwatch.tf', 'lambda/shared/people-items.mjs', 'lambda/shared/people-events.mjs'].includes(f) || f.startsWith('lambda/peopleChangeStream/');
    const changed = changedFiles();
    const landed = nh365Landed();
    if (!landed) expect.soft(changed.filter((f) => !allowed(f)), 'nothing else changes outside the acceptance tests').toEqual([]);
    const frozen = ['lambda/shared/employee-row.mjs', 'lambda/shared/recruitment-actions/offers.mjs', 'infra/apigateway.tf', 'infra/kms.tf', 'infra/dynamodb.tf', 'scripts/ci/seed-dev.py', 'lambda/shared/tenant.mjs'];
    if (!landed) expect.soft(changed.filter((f) => frozen.includes(f) || f.startsWith('lambda/cognitoPostAuth/')), 'employee-row, offers, cognitoPostAuth, apigateway, kms, dynamodb, seed-dev and tenant.mjs are unchanged').toEqual([]);
    const code = mustExist.filter((f) => f.endsWith('.mjs')).concat(existsSync(join(REPO, 'lambda/peopleChangeStream')) ? readdirSync(join(REPO, 'lambda/peopleChangeStream')).filter((f) => /\.(m?js|cjs)$/.test(f)).map((f) => `lambda/peopleChangeStream/${f}`) : []);
    const texts = [...new Set(code)].filter((f) => existsSync(join(REPO, f))).map((f) => [f, readFileSync(join(REPO, f), 'utf8')] as const);
    for (const [f, t] of texts) {
      expect.soft(/bedrock|anthropic|openai|claude|BedrockRuntime|InvokeModel/i.test(stripComments(t)), `${f}: names no model client`).toBe(false);
      const imports = [...t.matchAll(/(?:^|\n)\s*import\s[^'"]*?from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|require\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1] ?? m[2] ?? m[3]!);
      const ok = (s: string) => s.startsWith('@aws-sdk/') || s.startsWith('./') || s.startsWith('../shared/') || s.startsWith('node:');
      expect.soft(imports.filter((s) => !ok(s)), `${f}: imports only @aws-sdk/*, node: and local files`).toEqual([]);
      if (f.startsWith('lambda/shared/')) expect.soft(imports.filter((s) => s.startsWith('@aws-sdk/')), `${f}: the shared builder ships no SDK (Node's own modules only)`).toEqual([]);
    }
    expect.soft(existsSync(join(REPO, 'lambda/peopleChangeStream/package-lock.json')) || !existsSync(join(REPO, 'lambda/peopleChangeStream/package.json')) || !/"dependencies"\s*:\s*\{\s*"[^@]/.test(readFileSync(join(REPO, 'lambda/peopleChangeStream/package.json'), 'utf8')), 'no non-SDK package without a lock (lesson of 4 Dec)').toBe(true);
    if (existsSync(join(REPO, NEW_FILE))) expect.soft(/aws_dynamodb_table_item/.test(stripComments(read(NEW_FILE))), 'no table item in the new file').toBe(false);
  });

  // ---------------------------------------------------------------- AC-14 On pepla-dev

  test('AC-14 @pepla-dev The live table, its stream and the decrypt grant: an e2e person is announced in the audit log with no values, a migration person is not', async ({}, testInfo) => {
    test.skip(!ON_DEV, 'pepla-dev only: AC-1 to AC-13 prove the rest before merge.');
    once(testInfo);
    test.setTimeout(10 * 60_000);
    const aws = (...args: string[]) => {
      const r = spawnSync('aws', [...args, '--output', 'json'], { encoding: 'utf8', timeout: 120_000, env: process.env, maxBuffer: 64 * 1024 * 1024 });
      return { ok: r.status === 0, out: r.stdout ? (() => { try { return JSON.parse(r.stdout); } catch { return r.stdout; } })() : null, err: String(r.stderr ?? '').slice(-400) };
    };
    const tableName = 'naleko-people-dev-core-people';
    const d = aws('dynamodb', 'describe-table', '--table-name', tableName);
    expect(d.ok, `the dev table exists (${d.err})`).toBe(true);
    const t = d.out.Table;
    expect.soft([t.StreamSpecification?.StreamEnabled, t.StreamSpecification?.StreamViewType], 'stream on, new and old images').toEqual([true, 'NEW_AND_OLD_IMAGES']);
    expect.soft([t.SSEDescription?.SSEType, typeof t.SSEDescription?.KMSMasterKeyArn], 'encrypted with a customer KMS key').toEqual(['KMS', 'string']);
    expect.soft((t.GlobalSecondaryIndexes ?? []).map((x: any) => `${x.IndexName}:${x.IndexStatus}`).sort(), 'six active indexes').toEqual(Object.keys(INDEXES).map((n) => `${n}:ACTIVE`).sort());
    const pitr = aws('dynamodb', 'describe-continuous-backups', '--table-name', tableName);
    expect.soft(pitr.out?.ContinuousBackupsDescription?.PointInTimeRecoveryDescription?.PointInTimeRecoveryStatus, 'PITR on').toBe('ENABLED');
    const maps = aws('lambda', 'list-event-source-mappings', '--function-name', FUNCTION_NAME);
    expect.soft((maps.out?.EventSourceMappings ?? []).filter((m: any) => m.EventSourceArn === t.LatestStreamArn).map((m: any) => m.State), 'the mapping on the table\'s stream is Enabled').toEqual(['Enabled']);

    const tfvars = read('infra/env/dev.tfvars');
    const companyA = /^\s*founding_tenant_id\s*=\s*"(ten_[0-9a-z]{26})"/m.exec(tfvars)?.[1];
    expect(companyA, 'company A from infra/env/dev.tfvars').toBeTruthy();
    const b = await builder();
    const quiet = b.newPersonId();
    const loud = b.newPersonId();
    const item = (id: string, origin: string) => b.buildItem('PROFILE', { ...who(companyA!, id, origin, 'e2e-nh-365', new Date().toISOString()), ...profileInput({ start_date: '2020-01-01', status: 'ACTIVE' }) });
    const put = (it: Record<string, unknown>) => aws('dynamodb', 'put-item', '--table-name', tableName, '--item', JSON.stringify(marshal(it)));
    const removeAll = () => { for (const id of [quiet, loud]) aws('dynamodb', 'delete-item', '--table-name', tableName, '--key', JSON.stringify({ pk: { S: `TENANT#${companyA}#PERSON#${id}` }, sk: { S: 'PROFILE' } })); };
    try {
      expect(put(item(quiet, 'migration')).ok, 'writes the migration person').toBe(true);
      expect(put(item(loud, 'e2e')).ok, 'writes the e2e person').toBe(true);
      const find = (id: string) => {
        const r = aws('dynamodb', 'scan', '--table-name', 'onboarding-events', '--filter-expression', '#s = :src AND contains(#d, :id)', '--expression-attribute-names', JSON.stringify({ '#s': 'source', '#d': 'detail' }), '--expression-attribute-values', JSON.stringify({ ':src': { S: 'naleko.people' }, ':id': { S: id } }));
        return (r.out?.Items ?? []) as any[];
      };
      let rows: any[] = [];
      for (let i = 0; i < 30 && !rows.length; i++) { rows = find(loud); if (!rows.length) await new Promise((r) => setTimeout(r, 10_000)); }
      expect.soft(rows.map((r) => r.detailType?.S), 'within 5 minutes the audit log holds person.created for the e2e person').toEqual(['person.created']);
      expect.soft(PLANTED.filter((v) => String(rows[0]?.detail?.S ?? '').includes(String(v))), 'with no value fields').toEqual([]);
      await new Promise((r) => setTimeout(r, 60_000));
      expect.soft(find(quiet).length, '60 seconds later: nothing for the migration person').toBe(0);
    } finally {
      removeAll();
    }
  });
});

// Keep the imported helpers that only some runs use from being flagged.
void [BUS, valueOf, TABLE_NAME_TF];
