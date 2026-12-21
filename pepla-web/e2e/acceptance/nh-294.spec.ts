import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TestInfo } from '@playwright/test';
import { ON_DEV, expect, test } from './support/fixtures';
import { blocks, stripComments, type Block } from './support/infra-harness';
import { baseCommit, changedFiles, textAt } from './support/rec-06.2/terraform';
import { OUTCOMES, accepted, deliver, guardRow, hiredEvent, outcomesOf, putState, withCandidate, type Run } from './support/rec-16/world';
import type { PostmarkMode } from './support/rec-16/lambda-harness';
import { SHAPES, filterMatches, hclString, lambdaEvent } from './support/nh-294/filter';
import { isNh373MailAlarmBlock } from './support/nh-373-mail-older/grants'; // child lock nh-373-mail.1
import {
  ALARM, FILTER, FUNCTION, GROUP, LABEL, LOG_GROUP, MODULE, MODULE_MAIN, REPO, allTf, attrsOf, holdsMine, inModule, nestedBlocks, nestedBody,
  rawValue, read, rel, resources, sourceOf, withoutMine,
} from './support/nh-294/terraform';

/**
 * NH-294 · Warn when a hiring manager email got no answer from Postmark (Jira NH-294, leftover of REC-16.2; red, full lane).
 * Lock acceptance-lock/nh-294. No child lock. Spec: /mnt/project-files/onboarding-cards/specs/NH-294.md (AC-1 to AC-8, decisions
 * D-294.1 to D-294.8), spec check passed in two rounds (specs/NH-294-spec-check-1.md and -2.md). Where the spec is silent, cards/nh-294.md
 * says what these tests take (T-294.1 up).
 *
 * The build is three resources in infra/modules/alarms (prod only, through the module's count): the log group of notifyHiringManagerOnHire,
 * a metric filter on it for the SEND_UNKNOWN line, and an alarm on that metric to the existing ops topic. The alarm exists only on prod,
 * so nothing here runs on pepla-dev.
 *
 * AC-1 to AC-6 read the Terraform as text (support/infra-harness.ts). AC-4 and AC-5 also compare this change with its base (merge-base
 * with origin/develop, as REC-06.2 does) and judge only the change that adds the three resources (T-294.1). AC-7 runs the real
 * notifyHiringManagerOnHire handler against REC-16's fake AWS (support/rec-16/world.ts) for every way it ends, and judges the filter's
 * pattern against each line it logs, written both ways Lambda's JSON log format can write it (support/nh-294/filter.ts). AC-8 (the plan
 * after merge) is read by the final check, not here. Each test runs once, at 1280. Nothing here calls AWS, Terraform, Postmark or any AI.
 *
 * These files are locked once the lock check accepts them: see ./README.md and cards/nh-294.md.
 */

const once = (testInfo: TestInfo) => {
  test.skip(ON_DEV, 'No-backend run only: the alarm exists on prod only, and this reads the repository.');
  test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};

// ---------------------------------------------------------------- what the spec fixes
const WANT = {
  group: `"${GROUP}"`,
  retention: '30',
  groupRef: `aws_cloudwatch_log_group.${LABEL}.name`,
  /** D-294.4: the quoted term, in HCL `"\"SEND_UNKNOWN\""`. */
  pattern: '"SEND_UNKNOWN"',
  metric: '"HmItSendUnknown"',
  namespace: '"Naleko/Recruitment"',
  alarmName: '"naleko-notifyHiringManagerOnHire-SendUnknown"',
  topic: '[aws_sns_topic.naleko_ops.arn]',
};
const ALARM_KEYS = ['alarm_actions', 'alarm_name', 'comparison_operator', 'evaluation_periods', 'metric_name', 'namespace', 'period', 'statistic', 'threshold', 'treat_missing_data'];
const NO_WORDS = ['alarm_description', 'ok_actions', 'insufficient_data_actions'];
/** Anything that names this card's metric or alarm, in any spelling a builder might use. */
const MINE_TEXT = /send_?unknown|HmIt/i;

const where = (bs: Block[]) => bs.map((b) => `${rel(b.file)}: ${b.labels.join('.')}`);
const ofType = (type: string) => resources().filter((b) => b.labels[0] === type);
const strings = (b: Block) => [...stripComments(b.raw).matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]!);
const sorted = (m: Map<string, string>) => [...m.keys()].sort();

function theGroup(): Block | undefined {
  const g = ofType(LOG_GROUP).filter((b) => b.labels[1] === LABEL);
  return g.length === 1 ? g[0] : undefined;
}
function theFilter(): Block | undefined {
  const f = ofType(FILTER).filter((b) => b.labels[1] === LABEL || b.body.includes(FUNCTION) || b.body.includes(LABEL));
  return f.length === 1 ? f[0] : undefined;
}
function theAlarm(): Block | undefined {
  const a = ofType(ALARM).filter((b) => b.labels[1] === LABEL || (MINE_TEXT.test(stripComments(b.raw)) && !isNh373MailAlarmBlock(b) /* child lock nh-373-mail.1 */));
  return a.length === 1 ? a[0] : undefined;
}

/** Base of this change, and whether this is the change that adds the three resources (the base's module has none of them). */
function thisChange(testInfo: TestInfo): { base: string; judged: boolean } {
  const base = baseCommit();
  const judged = !holdsMine(textAt(base, MODULE_MAIN));
  if (!judged) testInfo.annotations.push({ type: 'T-294.1', description: `base ${base.slice(0, 7)} already holds the three resources: this change is not NH-294's, so the base comparison is not run` });
  return { base, judged };
}

test.describe('NH-294 Prod alarm when a hiring manager email got no answer', () => {
  // -------------------------------------------------------------- AC-1
  test('AC-1 One log group /aws/lambda/notifyHiringManagerOnHire, 30 days, label hm_it_send_unknown, in infra/modules/alarms only; no other Terraform makes or lists it', async ({}, testInfo) => {
    once(testInfo);
    const mine = ofType(LOG_GROUP).filter((b) => b.labels[1] === LABEL);
    expect(where(mine), 'exactly one aws_cloudwatch_log_group labelled hm_it_send_unknown').toHaveLength(1);
    const g = mine[0]!;
    expect(inModule(g), `it sits in ${MODULE} (prod only), not in ${rel(g.file)}`).toBe(true);
    const a = attrsOf(g);
    expect(a.get('name'), 'its name').toBe(WANT.group);
    expect(a.get('retention_in_days'), 'retention_in_days = 30 (as every group in cloudwatch.tf)').toBe(WANT.retention);
    expect(sorted(a).filter((k) => !['name', 'retention_in_days', 'tags'].includes(k)), 'nothing else on it (no count, for_each, kms key, skip_destroy, class)').toEqual([]);
    expect(nestedBlocks(g.body), 'no nested block (no lifecycle)').toEqual([]);

    const others = ofType(LOG_GROUP).filter((b) => !(b.file === g.file && b.start === g.start) && (stripComments(b.raw).includes(FUNCTION) || b.labels[1] === LABEL));
    expect(where(others), 'no other log group in infra/ or talent-flow-infra/ names the function').toEqual([]);
    const named = allTf()
      .filter((f) => !rel(f).startsWith(`${MODULE}/`) && rel(f) !== 'infra/rec16-hm-it-email.tf')
      .filter((f) => stripComments(readFileSync(f, 'utf8')).includes(GROUP))
      .map(rel);
    expect(named, `no other file lists ${GROUP} (cloudwatch.tf lambda_log_groups, an import, a module input): D-294.5, the dev apply would fail`).toEqual([]);
    expect(stripComments(read('infra/cloudwatch.tf')).includes(FUNCTION), 'cloudwatch.tf does not name the function at all').toBe(false);
  });

  // -------------------------------------------------------------- AC-2
  test('AC-2 One metric filter on that group (by reference), pattern "SEND_UNKNOWN", making Naleko/Recruitment HmItSendUnknown value "1" default 0 and nothing else', async ({}, testInfo) => {
    once(testInfo);
    const on = ofType(FILTER).filter((b) => b.labels[1] === LABEL || b.body.includes(FUNCTION) || b.body.includes(LABEL) || (MINE_TEXT.test(stripComments(b.raw)) && !isNh373MailAlarmBlock(b) /* child lock nh-373-mail.1 */));
    expect(where(on), 'exactly one metric filter on the group (or making the metric)').toHaveLength(1);
    const f = on[0]!;
    expect(inModule(f), `in ${MODULE}, not ${rel(f.file)}`).toBe(true);
    expect(f.labels[1], 'label hm_it_send_unknown').toBe(LABEL);
    const a = attrsOf(f);
    expect(a.get('log_group_name'), 'log_group_name refers to the group resource, so Terraform makes the group first (never the name typed as text)').toBe(WANT.groupRef);
    expect(sorted(a), 'only name, log_group_name and pattern').toEqual(['log_group_name', 'name', 'pattern']);
    const raw = rawValue(f, 'pattern') ?? '';
    expect(() => hclString(raw), `pattern is one string literal (${raw})`).not.toThrow();
    expect(hclString(raw), 'pattern is the quoted term of D-294.4').toBe(WANT.pattern);
    expect(nestedBlocks(f.body), 'one nested block: metric_transformation').toEqual(['metric_transformation']);
    const mt = attrsOf({ body: nestedBody(f.body, 'metric_transformation') ?? '' });
    expect(sorted(mt), 'metric_transformation has name, namespace, value, default_value only (no unit, no dimensions)').toEqual(['default_value', 'name', 'namespace', 'value']);
    expect(mt.get('name'), 'metric name').toBe(WANT.metric);
    expect(mt.get('namespace'), 'namespace').toBe(WANT.namespace);
    expect(mt.get('value'), 'value').toBe('"1"');
    expect(mt.get('default_value'), 'default_value').toBe('0');
  });

  // -------------------------------------------------------------- AC-3
  test('AC-3 One alarm naleko-notifyHiringManagerOnHire-SendUnknown on HmItSendUnknown: Sum, 300 s, 1 period, >= 1, missing data not breaching, to the ops topic only', async ({}, testInfo) => {
    once(testInfo);
    const on = ofType(ALARM).filter((b) => b.labels[1] === LABEL || (MINE_TEXT.test(stripComments(b.raw)) && !isNh373MailAlarmBlock(b) /* child lock nh-373-mail.1 */));
    expect(where(on), 'exactly one alarm on HmItSendUnknown').toHaveLength(1);
    const al = on[0]!;
    expect(inModule(al), `in ${MODULE}, not ${rel(al.file)}`).toBe(true);
    expect(al.labels[1], 'label hm_it_send_unknown').toBe(LABEL);
    const a = attrsOf(al);
    expect(sorted(a), 'exactly these settings (no description, ok or insufficient-data actions, dimensions, datapoints_to_alarm, actions_enabled, tags)').toEqual(ALARM_KEYS);
    expect(nestedBlocks(al.body), 'no nested block (no metric_query)').toEqual([]);
    expect(a.get('alarm_name'), 'alarm_name').toBe(WANT.alarmName);
    expect(a.get('namespace'), 'namespace (the filter\'s)').toBe(WANT.namespace);
    expect(a.get('metric_name'), 'metric_name (the filter\'s)').toBe(WANT.metric);
    expect(a.get('statistic'), 'statistic').toBe('"Sum"');
    expect(a.get('period'), 'period').toBe('300');
    expect(a.get('evaluation_periods'), 'evaluation_periods').toBe('1');
    expect(a.get('threshold'), 'threshold').toBe('1');
    expect(a.get('comparison_operator'), 'comparison_operator').toBe('"GreaterThanOrEqualToThreshold"');
    expect(a.get('treat_missing_data'), 'treat_missing_data').toBe('"notBreaching"');
    expect(a.get('alarm_actions'), 'alarm_actions: the existing ops topic only').toBe(WANT.topic);
  });

  // -------------------------------------------------------------- AC-4
  test('AC-4 Prod only: the three resources sit in infra/modules/alarms, the module keeps count on enable_prod_monitoring, dev keeps it false, and nothing else in the module moves', async ({}, testInfo) => {
    once(testInfo);
    const mine = resources().filter((b) => b.labels[1] === LABEL);
    expect(where(mine.filter((b) => !inModule(b))), 'no hm_it_send_unknown resource outside infra/modules/alarms (top level lands on dev)').toEqual([]);
    const loose = resources().filter((b) => [LOG_GROUP, FILTER, ALARM].includes(b.labels[0]!) && !inModule(b) && !isNh373MailAlarmBlock(b) /* child lock nh-373-mail.1 */ && (MINE_TEXT.test(stripComments(b.raw)) || (b.labels[0] !== LOG_GROUP && b.body.includes(FUNCTION))));
    expect(where(loose), 'no filter or alarm for this card anywhere but the module').toEqual([]);

    const mod = blocks([join(REPO, 'infra', 'alarms.tf')], 'module').filter((b) => b.labels[0] === 'alarms');
    expect(mod, 'infra/alarms.tf has module "alarms"').toHaveLength(1);
    expect(attrsOf(mod[0]!).get('count'), 'module "alarms" count = var.enable_prod_monitoring ? 1 : 0').toBe('var.enable_prod_monitoring?1:0');
    expect(attrsOf(mod[0]!).get('source'), 'its source').toBe('"./modules/alarms"');
    expect(/^\s*enable_prod_monitoring\s*=\s*false\b/m.test(read('infra/env/dev.tfvars')), 'infra/env/dev.tfvars sets enable_prod_monitoring = false').toBe(true);

    const moduleTf = allTf().filter((f) => rel(f).startsWith(`${MODULE}/`));
    expect(blocks(moduleTf, 'module').map((b) => b.labels.join('.')), 'no module block inside the alarms module').toEqual([]);
    const newInputs = [...blocks(allTf(), 'variable'), ...blocks(allTf(), 'output')].filter((b) => MINE_TEXT.test(b.labels.join(' ')) || MINE_TEXT.test(stripComments(b.raw)));
    expect(where(newInputs), 'no variable or output for this card').toEqual([]);

    // T-294.1: the module's other text is the base's, judged only on the change that adds the three resources.
    const { base, judged } = thisChange(testInfo);
    if (judged) {
      const files = new Set([...moduleTf.map(rel), ...execNames(base)]);
      for (const f of [...files].sort()) {
        const now = (() => { try { return read(f); } catch { return ''; } })();
        expect(withoutMine(now), `${f}: with the three hm_it_send_unknown blocks taken out, the same as at ${base.slice(0, 7)} (comments and spacing aside)`).toBe(withoutMine(textAt(base, f) ?? ''));
      }
    }
  });

  // -------------------------------------------------------------- AC-5
  test('AC-5 Nothing else moves: this change touches only infra/modules/alarms/main.tf and its own test files; the Lambda file and the REC-16 Terraform do not point at the alarm', async ({}, testInfo) => {
    once(testInfo);
    const rec16 = stripComments(read('infra/rec16-hm-it-email.tf'));
    expect(rec16.includes('module.alarms'), 'rec16-hm-it-email.tf has no depends_on on (or reference to) the alarms module').toBe(false);
    expect(rec16.includes(LABEL) || MINE_TEXT.test(rec16), 'rec16-hm-it-email.tf does not name this card\'s resources').toBe(false);
    expect(/resource\s+"aws_cloudwatch_log_group"/.test(rec16), 'rec16-hm-it-email.tf makes no log group').toBe(false);
    const { base, judged } = thisChange(testInfo);
    if (judged) {
      const allowed = (p: string) => p === MODULE_MAIN || p.startsWith('pepla-web/e2e/acceptance/') || p === 'scripts/ci/acceptance-spec-seconds.json';
      expect(changedFiles(base).filter((p) => !allowed(p)), `files changed since ${base.slice(0, 7)} other than ${MODULE_MAIN} and the lock's own test files (no lambda/, no top-level infra/*.tf, no IAM, no talent-flow-infra/)`).toEqual([]);
    }
  });

  // -------------------------------------------------------------- AC-6
  test('AC-6 No words and no addresses: the three blocks hold no email address, description, sentence or new recipient', async ({}, testInfo) => {
    once(testInfo);
    const three = [theGroup(), theFilter(), theAlarm()];
    expect(three.map((b) => (b ? `${b.labels.join('.')}` : 'missing')), 'the log group, the filter and the alarm are each found once').toEqual([`${LOG_GROUP}.${LABEL}`, `${FILTER}.${LABEL}`, `${ALARM}.${LABEL}`]);
    for (const b of three as Block[]) {
      const what = b.labels.join('.');
      expect(sourceOf(b).includes('@'), `${what}: no email address (comments included)`).toBe(false);
      expect(NO_WORDS.filter((k) => attrsOf(b).has(k)), `${what}: no ${NO_WORDS.join(', ')}`).toEqual([]);
      expect(strings(b).filter((s) => /\s/.test(s)), `${what}: no string with a space in it (no sentence)`).toEqual([]);
      expect(/var\.ops_email|aws_sns_topic_subscription|aws_sns_topic\.(?!naleko_ops\.arn)/.test(stripComments(b.raw)), `${what}: no address variable, subscription or other topic`).toBe(false);
    }
    const subs = resources().filter((b) => ['aws_sns_topic', 'aws_sns_topic_subscription'].includes(b.labels[0]!) && (b.labels[1] === LABEL || MINE_TEXT.test(stripComments(b.raw))));
    expect(where(subs), 'no new topic or subscription for this alarm').toEqual([]);
  });

  // -------------------------------------------------------------- AC-7
  test('AC-7 The pattern counts every SEND_UNKNOWN line the real handler logs (timeout, dropped, 502, 504, no message id) and no other line, whether the message is a string or an object', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(240_000);
    const f = theFilter();
    expect(f, 'the filter on the group is found once (AC-2)').toBeTruthy();
    const pattern = hclString(rawValue(f!, 'pattern') ?? '""');

    const { t, a } = accepted();
    const ev = hiredEvent(a.detail);
    const unknown: Array<[string, PostmarkMode, string]> = [
      ['a timeout', 'timeout', 'SEND_UNKNOWN'], ['a dropped connection', 'dropped', 'SEND_UNKNOWN'], ['a 502', 'http502', 'SEND_UNKNOWN'],
      ['a 504', 'http504', 'SEND_UNKNOWN'], ['an answer with no message id', 'noMessageId', 'SEND_UNKNOWN'],
    ];
    const runs: Array<[string, string, Run]> = [
      ...unknown.map(([what, mode, want]) => [what, want, deliver(ev, t, { extra: { postmark: [mode] } })] as [string, string, Run]),
      ['a sent email', 'SENT', deliver(ev, t)],
      ['a refused email (422)', 'SEND_FAILED', deliver(ev, t, { extra: { postmark: ['answered'] } })],
      ['a repeat', 'ALREADY_SENT', deliver(ev, putState(t, guardRow(a, 'SENT')))],
      ['the SENT mark failing', 'MARK_FAILED', deliver(ev, t, { extra: { fail: { service: 'dynamodb', ops: ['UpdateItem'], nth: 1, message: 'fake DynamoDB', name: 'InternalServerError' } } })],
      ['another event', 'WRONG_EVENT', deliver(hiredEvent(a.detail, { 'detail-type': 'OfferAccepted' }), t)],
      ['no hiring manager', 'NO_HIRING_MANAGER', deliver(ev, withCandidate(t, a.candidate, { hiringManagerId: undefined }))],
    ];
    const lines: Array<{ what: string; outcome: string; logged: string }> = [];
    for (const [what, want, r] of runs) {
      expect.soft(outcomesOf(r), `control, ${what}: the handler logs one line, ${want}`).toEqual([want]);
      for (const c of r.calls.filter((x: any) => x.service === 'log')) lines.push({ what, outcome: want, logged: c.extra === undefined ? String(c.message) : `${c.message} ${JSON.stringify(c.extra)}` });
    }
    expect(lines.filter((l) => l.logged.includes('NoMessageID')).length, 'control: the no-message-id line carries NoMessageID').toBe(1);
    // Every other outcome the handler can log, as its log() writes it.
    for (const o of OUTCOMES) lines.push({ what: `the ${o} line`, outcome: o, logged: JSON.stringify({ outcome: o, offer_id: 'offer-nh294-0001', candidate_id: 'CAND-NH294', ...(o.startsWith('SEND_') || o === 'MARK_FAILED' ? { error: 'UnknownError' } : {}) }) });

    for (const l of lines) {
      for (const shape of SHAPES) {
        const want = l.outcome === 'SEND_UNKNOWN';
        expect.soft(filterMatches(pattern, lambdaEvent(l.logged, shape)), `${l.what} (${l.outcome}), ${shape}: the pattern ${pattern} ${want ? 'counts it' : 'does not count it'}`).toBe(want);
      }
    }
  });
});

/** Every .tf path in the module at the base. */
function execNames(base: string): string[] {
  const out = execFileSync('git', ['ls-tree', '--name-only', base, `${MODULE}/`], { cwd: REPO, encoding: 'utf8' });
  return out.split('\n').filter((n) => n.endsWith('.tf'));
}
