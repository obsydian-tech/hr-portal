import { execFileSync } from 'node:child_process';
import type { TestInfo } from '@playwright/test';
import { ON_DEV, expect, test } from './support/fixtures';
import { blocks, stripComments, type Block } from './support/infra-harness';
import { baseCommit, changedFiles, textAt } from './support/rec-06.2/terraform';
import { filterMatches, hclString, lambdaEvent } from './support/nh-294/filter';
import { REPO, allTf, attrsOf, nestedBlocks, nestedBody, rawValue, read, rel, resources, sourceOf } from './support/nh-294/terraform';
import { create, type Call, type Run } from './support/nh-390/world';

/**
 * NH-404 · Warn when making a company fails (Jira NH-404, NH-390 follow-up; red, full lane). Lock acceptance-lock/nh-404. No child lock.
 * Spec: /mnt/project-files/onboarding-cards/specs/NH-404.md (AC-1 to AC-9, decisions D-404.1 to D-404.7), spec check passed in two rounds
 * (specs/NH-404-spec-check.md and -r2.md). Where the spec is silent, cards/nh-404.md says what these tests take (T-404.1 up).
 *
 * The build is three blocks in infra/modules/alarms/main.tf (prod only, through the module's count): a metric filter on
 * /aws/lambda/createCompany for the "Create company failed" line, its alarm, and an alarm on the function's own AWS/Lambda Errors. All go
 * to the existing ops topic. Nothing exists on pepla-dev, so nothing here runs there.
 *
 * AC-1 to AC-5 and AC-7 read the Terraform as text (support/infra-harness.ts, support/nh-294/terraform.ts). AC-4 and AC-5 also compare
 * this change with its base (merge-base with origin/develop, the REC-06.2 helper) and judge only the change that adds the blocks (T-404.1).
 * AC-6 runs the real createCompany handler against NH-390's fake AWS (support/nh-390/world.ts) four times and judges the filter's pattern
 * against each line it logs, in the shapes the log group can hold (support/nh-294/filter.ts). AC-8 (the builder's test-metric-filter proof)
 * and AC-9 (the plan) are not tests. Each test runs once, at 1280. Nothing here calls AWS, Terraform, Postmark or any AI.
 *
 * These files are locked once the lock check accepts them: see ./README.md and cards/nh-404.md.
 */

const once = (testInfo: TestInfo) => {
  test.skip(ON_DEV, 'No-backend run only: the alarms exist on prod only, and this reads the repository.');
  test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};

// ---------------------------------------------------------------- what the spec fixes
const FUNCTION = 'createCompany';
const GROUP = `/aws/lambda/${FUNCTION}`;
const MODULE = 'infra/modules/alarms';
const MODULE_MAIN = `${MODULE}/main.tf`;
const FILTER = 'aws_cloudwatch_log_metric_filter';
const ALARM = 'aws_cloudwatch_metric_alarm';
const LOG_GROUP = 'aws_cloudwatch_log_group';
const LABEL = { filter: 'create_company_failed', failedAlarm: 'create_company_failed', errorsAlarm: 'create_company_errors' };
const WANT = {
  group: `"${GROUP}"`,
  filterName: '"CreateCompanyFailed"',
  /** D-404.3: the quoted term, in HCL `"\"Create company failed\""`. */
  pattern: '"Create company failed"',
  metric: '"CreateCompanyFailed"',
  namespace: '"Naleko/Onboarding"',
  failedAlarm: '"naleko-createCompany-CreateCompanyFailed"',
  errorsAlarm: '"naleko-createCompany-Errors"',
  topic: '[aws_sns_topic.naleko_ops.arn]',
};
const ALARM_KEYS = ['alarm_actions', 'alarm_name', 'comparison_operator', 'evaluation_periods', 'metric_name', 'namespace', 'period', 'statistic', 'threshold', 'treat_missing_data'];
const NO_WORDS = ['alarm_description', 'ok_actions', 'insufficient_data_actions'];
/** Anything that names this card's metric, alarms or function, in any spelling a builder might use. */
const MINE_TEXT = /create_?company/i;

const where = (bs: Block[]) => bs.map((b) => `${rel(b.file)}: ${b.labels.join('.')}`);
const ofType = (type: string) => resources().filter((b) => b.labels[0] === type);
const inModule = (b: Block) => rel(b.file).startsWith(`${MODULE}/`);
const strings = (b: Block) => [...stripComments(b.raw).matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]!);
const sorted = (m: Map<string, string>) => [...m.keys()].sort();
const mine = (b: Block) => MINE_TEXT.test(b.labels[1] ?? '') || MINE_TEXT.test(stripComments(b.raw));

/** Filters that are this card's: on the createCompany group, or making CreateCompanyFailed, or labelled so. */
const myFilters = () => ofType(FILTER).filter(mine);
/** Alarms on CreateCompanyFailed (not AWS/Lambda). */
const failedAlarms = () => ofType(ALARM).filter((b) => mine(b) && !/AWS\/Lambda/.test(stripComments(b.raw)) && b.labels[1] !== LABEL.errorsAlarm);
/** Alarms on AWS/Lambda that name createCompany, or labelled as the crash alarm. */
const errorsAlarms = () => ofType(ALARM).filter((b) => b.labels[1] === LABEL.errorsAlarm || (/AWS\/Lambda/.test(stripComments(b.raw)) && stripComments(b.raw).includes(FUNCTION)));

/** The `{ k = "v", ... }` map of an attribute value (whitespace already removed by attributes()), or null if it is anything else. */
function mapOf(value: string | undefined): Record<string, string> | null {
  if (!value) return null;
  const m = /^\{(.*)\}$/s.exec(value);
  if (!m) return null;
  const out: Record<string, string> = {};
  const rest = m[1]!.replace(/([A-Za-z_][A-Za-z0-9_]*|"[^"]*")=("(?:[^"\\]|\\.)*")[,]?/g, (_x, k: string, v: string) => {
    out[k.replace(/^"|"$/g, '')] = v;
    return '';
  });
  return rest === '' ? out : null;
}

function checkAlarmNumbers(a: Map<string, string>, what: string) {
  expect.soft(a.get('statistic'), `${what}: statistic`).toBe('"Sum"');
  expect.soft(a.get('period'), `${what}: period`).toBe('300');
  expect.soft(a.get('evaluation_periods'), `${what}: evaluation_periods`).toBe('1');
  expect.soft(a.get('threshold'), `${what}: threshold`).toBe('1');
  expect.soft(a.get('comparison_operator'), `${what}: comparison_operator`).toBe('"GreaterThanOrEqualToThreshold"');
  expect.soft(a.get('treat_missing_data'), `${what}: treat_missing_data (missing data is not a failure)`).toBe('"notBreaching"');
  expect.soft(a.get('alarm_actions'), `${what}: alarm_actions, the existing ops topic only`).toBe(WANT.topic);
}

// ---------------------------------------------------------------- this change and its base (T-404.1)
const git = (...a: string[]) => execFileSync('git', a, { cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
/** Does this module text already hold one of this card's blocks? */
const holdsMine = (source: string | null) => source !== null && (/"\/aws\/lambda\/createCompany"|CreateCompanyFailed|naleko-createCompany-/.test(stripComments(source)));

function thisChange(testInfo: TestInfo): { base: string; judged: boolean } {
  const base = baseCommit();
  const judged = !holdsMine(textAt(base, MODULE_MAIN));
  if (!judged) testInfo.annotations.push({ type: 'T-404.1', description: `base ${base.slice(0, 7)} already holds NH-404's blocks: this change is not NH-404's, so the base comparison is not run` });
  return { base, judged };
}

/** Every `variable`, `output` and `module` block in infra/ and talent-flow-infra/ at a commit (or the working tree when `at` is null). */
function declarations(at: string | null): string[] {
  const files = at === null
    ? allTf().map(rel)
    : git('ls-tree', '-r', '--name-only', at, 'infra/', 'talent-flow-infra/').split('\n').filter((n) => n.endsWith('.tf'));
  const out: string[] = [];
  for (const f of files) {
    const text = at === null ? read(f) : textAt(at, f) ?? '';
    for (const m of stripComments(text).matchAll(/^[ \t]*(variable|output|module)[ \t]+"([^"]+)"/gm)) out.push(`${f}: ${m[1]} ${m[2]}`);
  }
  return out.sort();
}

/** The top-level blocks of a .tf text (any kind: resource, data, locals, variable, output, module, ...), each as `kind "label" ...` and its text
 * without comments and spacing, in file order. Used by AC-5 to see which blocks a change added, removed or changed (lock check M-1). */
function topBlocks(source: string): Array<{ key: string; text: string }> {
  const src = stripComments(source);
  const out: Array<{ key: string; text: string }> = [];
  const re = /^[ \t]*([A-Za-z_][A-Za-z0-9_-]*)((?:[ \t]+"[^"]*")*)[ \t]*\{/gm;
  for (let m = re.exec(src); m; m = re.exec(src)) {
    let depth = 0;
    let end = src.length;
    for (let i = m.index + m[0].length - 1; i < src.length; i++) {
      const c = src[i];
      if (c === '"') {
        i++;
        while (i < src.length && src[i] !== '"') i += src[i] === '\\' ? 2 : 1;
      } else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) {
        end = i + 1;
        break;
      }
    }
    out.push({ key: `${m[1]}${m[2]!.replace(/\s+/g, ' ')}`, text: src.slice(m.index, end).replace(/\s+/g, '') });
    re.lastIndex = end;
  }
  return out;
}
const ADDED_KEYS = [`resource "${FILTER}" "${LABEL.filter}"`, `resource "${ALARM}" "${LABEL.failedAlarm}"`, `resource "${ALARM}" "${LABEL.errorsAlarm}"`].sort();

// ---------------------------------------------------------------- AC-6: the lines the handler logs, as the log group holds them
const TRACE = '1-6761a0b0-0d4c3b2a19087f6e5d4c3b2a';
const AT = '2026-12-14T08:00:00.000Z';
type Line = { kind: 'powertools' | 'console'; text: string };
/** Each recorded log call as the line the real function would write (cards/nh-404.md T-404.4). Never JSON.stringify of the record itself. */
function linesOf(r: Run): Line[] {
  return r.calls
    .filter((c: Call) => c.service === 'log')
    .map((c: any): Line => {
      if (String(c.level).startsWith('console.')) return { kind: 'console', text: String(c.message) };
      const extra = Array.isArray(c.extra) && c.extra[0] && typeof c.extra[0] === 'object' ? c.extra[0] : {};
      return { kind: 'powertools', text: JSON.stringify({ level: String(c.level).toUpperCase(), message: c.message, timestamp: AT, service: FUNCTION, sampling_rate: 0, xray_trace_id: TRACE, ...extra }) };
    });
}
/** The two log groups the function can leave: the dev shape (a powertools line is the event itself; console lines are wrapped by Lambda), and every line wrapped as a string `message`. */
const GROUP_SHAPES = {
  'powertools line as the event (dev shape)': (l: Line) => (l.kind === 'powertools' ? l.text : lambdaEvent(l.text, 'message is a string')),
  'every line wrapped by Lambda, message a string': (l: Line) => lambdaEvent(l.text, 'message is a string'),
} as const;

test.describe('NH-404 Prod alarms when making a company fails (createCompany)', () => {
  // -------------------------------------------------------------- AC-1
  test('AC-1 One metric filter on /aws/lambda/createCompany in infra/modules/alarms: pattern "Create company failed", making Naleko/Onboarding CreateCompanyFailed value "1" default 0 and nothing else', async ({}, testInfo) => {
    once(testInfo);
    const on = myFilters();
    expect(where(on), 'exactly one metric filter on createCompany (or making CreateCompanyFailed), anywhere in infra/ or talent-flow-infra/').toHaveLength(1);
    const f = on[0]!;
    expect(rel(f.file), `it sits in ${MODULE_MAIN} (prod only)`).toBe(MODULE_MAIN);
    expect(f.labels[1], `label ${LABEL.filter}`).toBe(LABEL.filter);
    const a = attrsOf(f);
    expect(sorted(a), 'only name, log_group_name and pattern').toEqual(['log_group_name', 'name', 'pattern']);
    expect(a.get('log_group_name'), 'log_group_name is the createCompany group').toBe(WANT.group);
    expect(a.get('name'), 'the filter\'s name').toBe(WANT.filterName);
    const raw = rawValue(f, 'pattern') ?? '';
    expect(() => hclString(raw), `pattern is one string literal (${raw})`).not.toThrow();
    expect(hclString(raw), 'pattern is the quoted term of D-404.3, not a JSON selector').toBe(WANT.pattern);
    expect(nestedBlocks(f.body), 'one nested block: metric_transformation').toEqual(['metric_transformation']);
    const mt = attrsOf({ body: nestedBody(f.body, 'metric_transformation') ?? '' });
    expect(sorted(mt), 'metric_transformation has name, namespace, value, default_value only (no unit, no dimensions)').toEqual(['default_value', 'name', 'namespace', 'value']);
    expect.soft(mt.get('name'), 'metric name').toBe(WANT.metric);
    expect.soft(mt.get('namespace'), 'namespace').toBe(WANT.namespace);
    expect.soft(mt.get('value'), 'value').toBe('"1"');
    expect.soft(mt.get('default_value'), 'default_value').toBe('0');
  });

  // -------------------------------------------------------------- AC-2
  test('AC-2 One alarm naleko-createCompany-CreateCompanyFailed on that metric: Sum, 300 s, 1 period, >= 1, missing data not breaching, to the ops topic only', async ({}, testInfo) => {
    once(testInfo);
    const on = failedAlarms();
    expect(where(on), 'exactly one alarm on CreateCompanyFailed').toHaveLength(1);
    const al = on[0]!;
    expect(rel(al.file), `it sits in ${MODULE_MAIN}`).toBe(MODULE_MAIN);
    expect(al.labels[1], `label ${LABEL.failedAlarm}`).toBe(LABEL.failedAlarm);
    const a = attrsOf(al);
    expect(sorted(a), 'exactly these settings (no description, ok or insufficient-data actions, dimensions, datapoints_to_alarm, actions_enabled, tags)').toEqual(ALARM_KEYS);
    expect(nestedBlocks(al.body), 'no nested block (no metric_query)').toEqual([]);
    expect.soft(a.get('alarm_name'), 'alarm_name').toBe(WANT.failedAlarm);
    expect.soft(a.get('namespace'), 'namespace (the filter\'s)').toBe(WANT.namespace);
    expect.soft(a.get('metric_name'), 'metric_name (the filter\'s)').toBe(WANT.metric);
    checkAlarmNumbers(a, 'the failed alarm');
  });

  // -------------------------------------------------------------- AC-3
  test('AC-3 One alarm naleko-createCompany-Errors on AWS/Lambda Errors for createCompany only: dimensions exactly FunctionName, the same numbers and single action', async ({}, testInfo) => {
    once(testInfo);
    const on = errorsAlarms();
    expect(where(on), 'exactly one AWS/Lambda alarm that names createCompany').toHaveLength(1);
    const al = on[0]!;
    expect(rel(al.file), `it sits in ${MODULE_MAIN}`).toBe(MODULE_MAIN);
    expect(al.labels[1], `label ${LABEL.errorsAlarm}`).toBe(LABEL.errorsAlarm);
    const a = attrsOf(al);
    expect(sorted(a), 'exactly these settings plus dimensions (no description, ok or insufficient-data actions, datapoints_to_alarm, actions_enabled, tags)').toEqual([...ALARM_KEYS, 'dimensions'].sort());
    expect(nestedBlocks(al.body), 'no nested block (no metric_query)').toEqual([]);
    expect.soft(a.get('alarm_name'), 'alarm_name').toBe(WANT.errorsAlarm);
    expect.soft(a.get('namespace'), 'namespace').toBe('"AWS/Lambda"');
    expect.soft(a.get('metric_name'), 'metric_name').toBe('"Errors"');
    expect.soft(mapOf(a.get('dimensions')), `dimensions exactly { FunctionName = "createCompany" } (no Resource, which never has data; not all functions) (${a.get('dimensions')})`).toEqual({ FunctionName: `"${FUNCTION}"` });
    checkAlarmNumbers(a, 'the crash alarm');
  });

  // -------------------------------------------------------------- AC-4
  test('AC-4 Prod only, dev untouched: the blocks sit only in the module file, the module keeps its count and depends_on, dev keeps false, the log group is listed once, no new variable, output or module', async ({}, testInfo) => {
    once(testInfo);
    const loose = [...ofType(FILTER), ...ofType(ALARM)].filter((b) => mine(b) && rel(b.file) !== MODULE_MAIN);
    expect(where(loose), 'no filter or alarm for this card outside infra/modules/alarms/main.tf (a top-level file lands on dev)').toEqual([]);

    const mod = blocks([`${REPO}/infra/alarms.tf`], 'module').filter((b) => b.labels[0] === 'alarms');
    expect(mod, 'infra/alarms.tf has module "alarms"').toHaveLength(1);
    const ma = attrsOf(mod[0]!);
    expect(ma.get('count'), 'module "alarms" count = var.enable_prod_monitoring ? 1 : 0').toBe('var.enable_prod_monitoring?1:0');
    expect(ma.get('depends_on'), 'module "alarms" depends_on = [aws_cloudwatch_log_group.lambda]').toBe('[aws_cloudwatch_log_group.lambda]');
    expect(ma.get('source'), 'its source').toBe('"./modules/alarms"');
    expect(/^\s*enable_prod_monitoring\s*=\s*false\b/m.test(read('infra/env/dev.tfvars')), 'infra/env/dev.tfvars sets enable_prod_monitoring = false').toBe(true);

    const listed = stripComments(read('infra/cloudwatch.tf')).split(`"${GROUP}"`).length - 1;
    expect(listed, `${GROUP} is on the cloudwatch.tf list exactly once`).toBe(1);
    const groups = ofType(LOG_GROUP).filter((b) => stripComments(b.raw).includes(GROUP) || MINE_TEXT.test(b.labels[1] ?? ''));
    expect(where(groups), `no .tf file declares a log group named ${GROUP} (the dev and prod applies would fail: it exists)`).toEqual([]);

    const moduleTf = allTf().filter((f) => rel(f).startsWith(`${MODULE}/`));
    expect(blocks(moduleTf, 'module').map((b) => b.labels.join('.')), 'no module block inside the alarms module').toEqual([]);

    const { base, judged } = thisChange(testInfo);
    if (judged) expect(declarations(null), `no variable, output or module block added or removed since ${base.slice(0, 7)}`).toEqual(declarations(base));
  });

  // -------------------------------------------------------------- AC-5
  test('AC-5 Nothing else moves: under infra/, lambda/, talent-flow-infra/, scripts/ and api/ this change touches only infra/modules/alarms/main.tf, and only adds the three blocks to it', async ({}, testInfo) => {
    once(testInfo);
    const { base, judged } = thisChange(testInfo);
    test.skip(!judged, 'T-404.1: the base already holds NH-404\'s blocks, so this is not NH-404\'s change.');
    const watched = (p: string) => /^(infra|lambda|talent-flow-infra|scripts|api)\//.test(p);
    const lockOwn = (p: string) => p === 'scripts/ci/acceptance-spec-seconds.json';
    expect(changedFiles(base).filter((p) => watched(p) && p !== MODULE_MAIN && !lockOwn(p)), `files changed since ${base.slice(0, 7)} under infra/, lambda/, talent-flow-infra/, scripts/ or api/ other than ${MODULE_MAIN} (and this lock's line in acceptance-spec-seconds.json)`).toEqual([]);
    // Lock check M-1: inside the module file the change adds exactly the three named blocks; every block of the base stays, with the same text.
    const before = topBlocks(textAt(base, MODULE_MAIN) ?? '');
    const after = topBlocks(read(MODULE_MAIN));
    const left = after.slice();
    const gone: string[] = [];
    for (const b of before) {
      const i = left.findIndex((a) => a.key === b.key && a.text === b.text);
      if (i < 0) gone.push(b.key);
      else left.splice(i, 1);
    }
    expect(gone, `${MODULE_MAIN}: every block that was there at ${base.slice(0, 7)} is still there, unchanged (comments and spacing aside)`).toEqual([]);
    // Only the three named blocks may be added, each at most once (that they are there is AC-1 to AC-3's job, so this stays a guard before the build).
    const added = left.map((b) => b.key).sort();
    expect(added.filter((k, i) => !ADDED_KEYS.includes(k) || added.indexOf(k) !== i), `${MODULE_MAIN}: the only blocks added are the filter and the two alarms, once each (no IAM, subscription, table row, other alarm, data, locals, variable, output or module); added: ${added.join(', ') || 'none'}`).toEqual([]);
    for (const f of [MODULE_MAIN, 'scripts/ci/acceptance-spec-seconds.json']) {
      const stat = git('diff', '--numstat', '--no-renames', base, 'HEAD', '--', f).trim();
      const removed = stat === '' ? 0 : Number(stat.split('\t')[1]);
      expect(removed, `${f}: this change only adds lines (${stat || 'unchanged'})`).toBe(0);
    }
  });

  // -------------------------------------------------------------- AC-6
  test('AC-6 The pattern counts the real handler\'s failure line once: a failed company write 1, the same with a failed undo 1, a refused address 0, a good create 0, in both log shapes', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(240_000);
    const on = myFilters();
    expect(on, 'the filter on createCompany is found once (AC-1)').toHaveLength(1);
    const pattern = hclString(rawValue(on[0]!, 'pattern') ?? '""');

    const runs: Array<{ what: string; want: number; r: Run; control: (r: Run) => void }> = [
      {
        what: '(a) the company write fails', want: 1,
        r: create({}, { fail: { service: 'dynamodb', ops: ['TransactWriteItems'], name: 'InternalServerError', message: 'x' } }),
        control: (r) => expect.soft(r.response, '(a) control: the handler answers failed').toMatchObject({ ok: false, failed: true }),
      },
      {
        what: '(b) the company write fails and the undo fails too', want: 1,
        r: create({}, { fail: { service: 'dynamodb', ops: ['TransactWriteItems'], name: 'InternalServerError', message: 'x' }, extra: { cognitoFail: ['AdminDeleteUser'] } }),
        control: (r) => {
          expect.soft(r.response, '(b) control: the handler answers failed').toMatchObject({ ok: false, failed: true });
          expect.soft(r.calls.filter((c: any) => c.service === 'log' && c.level === 'console.error' && String(c.message).includes('Undo failed')).length, '(b) control: the undo failure is logged as its own line').toBe(1);
        },
      },
      {
        what: '(c) the address already has a sign-in', want: 0,
        r: create({ email: 'thandi.hr@company-a.example' }),
        control: (r) => expect.soft(r.response, '(c) control: a refusal, not a failure').toMatchObject({ ok: false, refused: 'ADDRESS_IN_USE' }),
      },
      {
        what: '(d) a good create', want: 0,
        r: create(),
        control: (r) => expect.soft(r.response?.ok, '(d) control: ok').toBe(true),
      },
    ];
    for (const { what, want, r, control } of runs) {
      control(r);
      const lines = linesOf(r);
      expect.soft(lines.length, `${what}: control, the handler logged at least one line or none was expected (${r.error?.message?.slice(0, 300) ?? ''})`).toBeGreaterThanOrEqual(want);
      for (const [shape, eventOf] of Object.entries(GROUP_SHAPES)) {
        const hits = lines.filter((l) => filterMatches(pattern, eventOf(l)));
        expect.soft(hits.length, `${what}, ${shape}: the pattern ${pattern} counts ${want} (lines: ${lines.map((l) => l.text.slice(0, 120)).join(' | ')})`).toBe(want);
      }
    }
    // Control: the good create did log (so (d)'s 0 is not an empty log).
    expect.soft(linesOf(runs[3]!.r).some((l) => l.text.includes('Company created')), '(d) control: "Company created" was logged').toBe(true);
  });

  // -------------------------------------------------------------- AC-7
  test('AC-7 No words and no addresses: the three blocks hold no email address, description, sentence or new recipient', async ({}, testInfo) => {
    once(testInfo);
    // Judges whatever of this card's blocks exist (AC-1 to AC-3 say they exist), so it is a guard: green before the build too.
    const three = [...myFilters(), ...failedAlarms(), ...errorsAlarms()];
    for (const b of three) {
      const what = b.labels.join('.');
      expect.soft(sourceOf(b).includes('@'), `${what}: no email address (comments included)`).toBe(false);
      expect.soft(NO_WORDS.filter((k) => attrsOf(b).has(k)), `${what}: no ${NO_WORDS.join(', ')}`).toEqual([]);
      expect.soft(strings(b).filter((s) => /\s/.test(s) && s !== '\\"Create company failed\\"'), `${what}: no string with a space in it (no sentence) other than the pattern`).toEqual([]);
      expect.soft(/var\.ops_email|aws_sns_topic_subscription|aws_sns_topic\.(?!naleko_ops\.arn)/.test(stripComments(b.raw)), `${what}: no address variable, subscription or other topic`).toBe(false);
    }
    const subs = resources().filter((b) => ['aws_sns_topic', 'aws_sns_topic_subscription'].includes(b.labels[0]!) && mine(b));
    expect(where(subs), 'no new topic or subscription for these alarms').toEqual([]);
  });
});
