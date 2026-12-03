import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { policyLines, lambdaNamed, roleInfo, roleResourceOf, localsOf, resourcesOf, type PolicyLines } from './iam';
import { REPO, runHandler, httpEvent, type Row, type Run, type Tables } from './lambda-harness';
import { A, B, SUB, TABLE, authorizerOf, av, fileOf, packTables, plain, saga, settings, AGENT_SECRET, type Caller } from './world';
import { attributes } from '../infra-harness';

/**
 * NH-252: the grant walk (AC-6) and the readers of a role's policies (AC-1 to AC-4). Nothing here is application code.
 *
 * The role of a function is found through Terraform: the policies of its role resource in its own stack (inline policies and the
 * mod01 module reads) and the infra/ patches that name the role by its name (`config-table-query`, `state-table-query`), with
 * `${each.key}` expanded from the patch's `for_each` list. Every line is one entry of policyLines(): "Effect action resource condition".
 */

export type Policy = { key: string; pairs: string[] };

const eachKeys = (stack: 'infra' | 'talent-flow-infra', resourceName: string): string[] => {
  const block = resourcesOf(stack, 'aws_iam_role_policy').find((b) => b.labels[1] === resourceName);
  const list = /toset\(local\.(\w+)\)/.exec(attributes(block?.body ?? '').get('for_each') ?? '')?.[1];
  if (!list) return [];
  const src = readFileSync(join(REPO, stack, 'iam-patches.tf'), 'utf8');
  const body = new RegExp(`${list}\\s*=\\s*\\[([^\\]]*)\\]`).exec(src)?.[1] ?? '';
  return [...body.matchAll(/"([^"]+)"/g)].map((m) => m[1]!);
};

/** Every policy (both stacks) that names this function's role: the lines of each, and its key `<stack>/<resource name>`. */
export function policiesOf(fn: string): Policy[] {
  const lam = lambdaNamed(fn);
  if (lam.length !== 1) throw new Error(`one aws_lambda_function named ${fn} is expected, found ${lam.length}`);
  const { stack, block } = lam[0]!;
  const role = roleResourceOf(block)!;
  const roleName = roleInfo(stack, role)?.name;
  const out: Policy[] = [];
  for (const [key, g] of Object.entries(policyLines()) as [string, PolicyLines][]) {
    const text = g.role.replace(/^"|"$/g, '');
    const [gStack, resourceName] = key.split('/') as ['infra' | 'talent-flow-infra', string];
    const named = text === roleName || (text.includes('${each.key}') && eachKeys(gStack, resourceName).some((k) => text.replace('${each.key}', k) === roleName));
    if ((g.stack === stack && g.role === role) || named) out.push({ key, pairs: g.pairs ?? [`unreadable ${g.squash}`] });
  }
  return out.sort((x, y) => x.key.localeCompare(y.key));
}
export const linesOf = (fn: string) => policiesOf(fn).flatMap((p) => p.pairs);

// ---------------------------------------------------------------- reading a line

const TF = localsOf('talent-flow-infra');
export const CONFIG_TABLE = TF['tf_table_config'] ?? 'talent-flow-config';
export const STATE_TABLE = TF['tf_table_state'] ?? 'talent-flow-state';
const resolve = (res: string) => res.replace(/\$\{local\.(\w+)\}/g, (m, k) => TF[k] ?? m);
export type Grant = { effect: string; action: string; resource: string; table?: string; index?: string; condition: string };
/** One line as a grant: the table and index its resource names (undefined for a resource that is not a DynamoDB table). */
export function grantOf(line: string): Grant {
  const m = /^(\S+) (\S+) (\S+) (.*)$/.exec(line) ?? [];
  const resource = resolve(m[3] ?? '');
  const t = /^arn:aws:dynamodb:[^:]*:[^:]*:table\/([^/]+)(?:\/index\/(.+))?$/.exec(resource);
  return { effect: m[1] ?? '', action: m[2] ?? '', resource, table: t?.[1], index: t?.[2], condition: m[4] ?? '' };
}
/** The lines that name this table (the table itself or any index of it), as grants. */
export const onTable = (lines: string[], table: string) => lines.map(grantOf).filter((g) => g.table === table);
/** "Query table" / "Query table/index/NAME", sorted: how a test reads what a role may do on a table. */
export const describeGrants = (lines: string[], table: string) =>
  [...new Set(onTable(lines, table).filter((g) => g.effect === 'Allow').map((g) => `${g.action.replace(/^dynamodb:/, '')} ${g.index === undefined ? 'table' : `index ${g.index}`}`))].sort();

// ---------------------------------------------------------------- the walk

export type Need = { action: string; table: string; index?: string };
/** What AWS would check for one recorded DynamoDB call (a transaction is checked as its items' own actions). */
export function needsOf(call: any): Need[] {
  const i = call.input ?? {};
  const one = (action: string, table: string | undefined, index?: string): Need[] => (table ? [{ action, table, ...(index ? { index } : {}) }] : []);
  switch (call.op) {
    case 'TransactWriteItems':
      return (i.TransactItems ?? []).flatMap((t: any) => {
        const kind = Object.keys(t)[0]!;
        const action = ({ Put: 'PutItem', Update: 'UpdateItem', Delete: 'DeleteItem', ConditionCheck: 'ConditionCheckItem' } as Record<string, string>)[kind] ?? kind;
        return one(action, t[kind]?.TableName);
      });
    case 'TransactGetItems': return (i.TransactItems ?? []).flatMap((t: any) => one('GetItem', t.Get?.TableName));
    case 'BatchGetItem': return Object.keys(i.RequestItems ?? {}).flatMap((tn) => one('GetItem', tn));
    case 'BatchWriteItem': return Object.keys(i.RequestItems ?? {}).flatMap((tn) => one('PutItem', tn));
    default: return one(call.op, call.table ?? i.TableName, i.IndexName);
  }
}
const wild = (pattern: string, value: string) => new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`).test(value);
/** Whether the lines allow this (an Allow whose action and resource match; DynamoDB checks an index against the index's own ARN). */
export function allows(lines: string[], need: Need): boolean {
  return lines.map(grantOf).some((g) => {
    if (g.effect !== 'Allow' || !(g.action === `dynamodb:${need.action}` || g.action === 'dynamodb:*')) return false;
    if (g.resource === '*') return true;
    if (g.table === undefined || !wild(g.table, need.table)) return false;
    return need.index === undefined ? g.index === undefined : g.index !== undefined && wild(g.index, need.index);
  });
}
/** The calls of a run the lines do not allow, on the tables this card narrows (the config table and the state table). */
export function denied(lines: string[], run: { calls: any[] }): string[] {
  const out: string[] = [];
  for (const c of run.calls.filter((x: any) => x.service === 'dynamodb')) {
    for (const n of needsOf(c)) {
      if ((n.table === CONFIG_TABLE || n.table === STATE_TABLE) && !allows(lines, n)) out.push(`${n.action} ${n.table}${n.index ? `/index/${n.index}` : ''}`);
    }
  }
  return [...new Set(out)].sort();
}
/** Every DynamoDB call of a run as "Action table" or "Action table/index/NAME" (a transaction as its items). */
export const dynamoLines = (run: { calls: any[] }) =>
  run.calls.filter((x: any) => x.service === 'dynamodb').flatMap(needsOf).map((n) => `${n.action} ${n.table}${n.index ? `/index/${n.index}` : ''}`);

// ---------------------------------------------------------------- the world of the walk

const NOW = '2026-11-10T08:00:00.000Z';
const LOCK_TYPES = ['STAGE_CONFIG', 'SENIORITY_PROFILES', 'INTERVIEW_TYPES', 'PANEL_CONFIG', 'SCORING_WEIGHTS', 'REJECTION_RULES', 'APPROVAL_RULES', 'SLA_THRESHOLDS', 'SENTIMENT_SCALE', 'EMAIL_TEMPLATES', 'INTELLIGENCE_RULES'];
export const WALK_CANDIDATE = 'CAND-52REC52WALKAAAAAAAAAAA1';
export const WALK_ROLE = 'role-52walkroleAAAAAAAAAA1';
export const ROLES_TABLE = 'talent-flow-roles';

/**
 * Company A with the real Standard pack, one candidate in Applied locked to version 1 of every setting, and one open role. The company has
 * since saved version 2 of every locked setting, so a move reads the candidate's own version 1 row (the versioned GetItem on the config
 * table) next to the active version 2 (the Query on the active index).
 */
export function walkTables(): Tables {
  const t = packTables();
  const newer: Row[] = [];
  t[TABLE.config] = (t[TABLE.config] ?? []).map((r) => {
    const p = plain(r);
    if (p['PK'] !== `TENANT#${A}` || p['isActive'] !== true || !LOCK_TYPES.includes(p['configType'])) return r;
    newer.push(av({ ...p, SK: `CONFIG#${p['configType']}#v2`, version: 2 }));
    const { GSI1PK: _a, GSI1SK: _b, ...off } = { ...p, isActive: false };
    return av(off);
  });
  t[TABLE.config] = [...t[TABLE.config]!, ...newer];
  t[TABLE.state] = [...(t[TABLE.state] ?? []), saga(WALK_CANDIDATE, 'Ayanda', 'Walk', A, SUB.hmA, {
    currentStage: 'APPLIED', positionLevel: 'MID', role_id: WALK_ROLE, settingVersions: Object.fromEntries(LOCK_TYPES.map((x) => [x, 1])),
  })];
  const s = (v: string) => ({ S: v });
  t[ROLES_TABLE] = [...(t[ROLES_TABLE] ?? []), {
    pk: s(`TENANT#${A}`), sk: s(`ROLE#${WALK_ROLE}`), tenant_id: s(A), role_id: s(WALK_ROLE), job_title: s('Baker'), department: s('Operations'), level: s('JUNIOR'),
    hiring_manager_id: s(SUB.hmA), status: s('OPEN'), panel_size: { N: '3' }, opened_at: s('2026-11-01T08:00:00.000Z'), legacy: { BOOL: false },
    criteria: { L: [{ M: { key: s('technical'), label: s('Technical') } }, { M: { key: s('communication'), label: s('Communication') } }] },
  } as Row];
  return t;
}

/** One route of one handler as `caller`, API Gateway's way (HTTP API, payload 2.0): the route key and path are set as the router reads them. */
export function route(handler: string, routeKey: string, caller: Caller, a: { id?: string; query?: Record<string, string>; body?: unknown }, t: Tables, env: Record<string, string> = {}): Run {
  const [method, template] = routeKey.split(' ') as [string, string];
  const path = a.id === undefined ? template : template.replace('{id}', a.id);
  const event = httpEvent({ authorizer: authorizerOf(caller), path: a.id === undefined ? undefined : { id: a.id }, query: a.query, body: a.body });
  event.routeKey = routeKey;
  event.rawPath = path;
  event.requestContext.routeKey = routeKey;
  event.requestContext.http.method = method;
  event.requestContext.http.path = path;
  return runHandler(fileOf(handler), event, { tables: t, secrets: { [AGENT_SECRET]: { AWSCURRENT: 'nh252-agent-key' } }, env: settings(env), cognito: { users: [] } });
}
export const addBody = (key: string) => ({ idempotencyKey: key, first_name: 'Lerato', last_name: 'Mokoena', email: 'lerato@example.test', role_id: WALK_ROLE });
export { A, B };
