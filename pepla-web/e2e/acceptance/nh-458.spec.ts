import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { load as readYaml } from 'js-yaml';
import { ON_DEV, expect, test } from './support/fixtures';
import { REPO, attributes, blocks, stripComments, tfFiles } from './support/infra-harness';
import { bucketConfigs, nested } from './support/nh-435/terraform';
import { STACKS, resourcesOf } from './support/rec-04/iam';
import { NH458_WALK_ROWS } from './support/nh-458/older';
import { ROWS } from './support/ten-04/rows';
import { walk, type World } from './support/ten-04/walk';
import { login, runLoader, subOf } from './support/nh-389/world';
import { devEnv } from './support/ten-02/dev';
import { ASKER, CALLS, ITEM, WITH_ID, callOf, type Call } from './support/nh-458/calls';
import DEV from './support/nh-458/dev-ids.json';
import { rowsOf, runSeed } from './support/nh-458/seed';
import {
  A, B, CALLERS, ENV, ONLY_A, USERS, WORLD, allowed, at, bodyOf, byGroup, byName, company, groups, keysOf, makeCaller, mark, open, person, question, run, standIns, statusOf, step, topics, verdict, writes, item,
  type Audience, type Caller, type CallerName, type Head, type Result, type Row, type Send, type Step,
} from './support/nh-458/world';

/**
 * NH-458 (HD-01, red): the HR help desk's AWS parts and the checks in front of its 49 calls. Spec onboarding-cards/specs/NH-458.md; the contract is
 * hr-help-desk/SERVER-DESIGN.md version 2; what these tests pin beyond both is in cards/nh-458.md (T-458.n). One test for each criterion.
 *
 * AC-1 to AC-13, AC-15 and AC-16 run the three real functions in a plain Node process against a stand-in AWS that refuses whatever the function's own
 * role would refuse (support/nh-458), or read the Terraform. They run once, at 1280, before merge, with no browser. AC-14 is the one dev test.
 * "Allowed" is always: not 401, 403 or 404, and nothing thrown (D-458.9). What a call answers once it is built belongs to that call's card.
 */
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs a function or reads files.');
const HR = CALLERS.hr;
const READ_ONE = callOf('GET', '/hr/questions/{id}');
const LIMIT = callOf('POST', '/hr/questions/{id}/limit');
const TODAY = callOf('GET', '/today');
const HR_QUESTION = CALLS.filter((c) => c.fn === 'helpDeskHr' && c.id === 'question');
const read = (rel: string) => readFileSync(join(REPO, rel), 'utf8');
const NO_ROW = { error: 'Not found' };
const say = (c: Call, by: Caller | string, more = '') => `${c.key} by ${typeof by === 'string' ? by : by.name}${more ? ` (${more})` : ''}`;

/** What every answer and every log line must keep to, whatever the case: no-store, no words, names or addresses in a log, no AI, nothing the role refuses. */
function always(results: Result[]): void {
  const bad: string[] = [];
  for (const r of results) {
    if (r.value?.statusCode !== undefined && Object.entries(r.value.headers ?? {}).find(([k]) => k.toLowerCase() === 'cache-control')?.[1] !== 'no-store') bad.push(`no "no-store" on ${r.value.statusCode} ${r.value.body}`);
    for (const l of r.lines) if (/MARK-OF|First-|@nh458|Test (question|reply|answer|note|words)/.test(l.text)) bad.push(`a log line holds content: ${l.text.slice(0, 200)}`);
    for (const c of r.calls) {
      if (c.ai || c.service === 'network') bad.push(`called ${c.service} ${c.op}`);
      if (c.error === 'AccessDeniedException') bad.push(`the role refuses ${c.op} ${JSON.stringify(c.input).slice(0, 300)}`);
    }
    if ([401, 403, 404].includes(r.value?.statusCode) && writes(r).length) bad.push(`a refused call wrote: ${writes(r).map((c) => c.op).join(', ')}`);
  }
  expect([...new Set(bad)], 'what holds for every answer').toEqual([]);
}
/** Runs a table of cases: [what it is, the step, the verdict]. */
type Case = [string, Step, string];
function judge(cases: Case[]): Result[] {
  const results = run(cases.map((c) => c[1]));
  expect(Object.fromEntries(cases.map(([name], i) => [name, verdict(results[i]!)]))).toEqual(Object.fromEntries(cases.map(([name, , want]) => [name, want])));
  always(results);
  return results;
}

/** Spec section 2.2 and 2.3 for the plain world: open to staff, question q-1 asked by emp, handed to handed, topic of named. */
function expected(c: Call, name: CallerName): string {
  if (name === 'noCompany' || name === 'accessToken') return '403';
  const isHr = ['hr', 'hrAdmin', 'hrB'].includes(name);
  const isAdmin = ['admin', 'hrAdmin'].includes(name);
  const noRecord = ['noRecord', 'leaver', 'withdrawn', 'double'].includes(name);
  const yes = (ok: boolean) => (ok ? 'allowed' : '403');
  switch (c.who) {
    case 'employee': return noRecord ? '403 NO_RECORD' : 'allowed';
    case 'asker': return noRecord ? '403 NO_RECORD' : name === 'emp' ? 'allowed' : '404';
    case 'maker': return name === 'emp' || name === 'hrB' ? 'allowed' : '404'; // company B's up-1 is hrB's own
    case 'hr': case 'hrReader': return yes(isHr);
    case 'admin': return yes(isAdmin);
    case 'hrAdmin': return yes(isHr || isAdmin);
    case 'answerers': return yes(isHr || name === 'named');
    case 'reader': case 'upload': return yes(isHr || name === 'named' || name === 'handed');
    case 'limit': return isHr ? 'allowed' : isAdmin ? '404' : '403';
  }
}

test.describe('NH-458 help desk frame (runs the functions once, at 1280)', () => {
  test.describe.configure({ timeout: 180_000 });

  test('AC-1 One list of calls: the 49 calls are the same set in the Terraform, the API file and the three functions, each with the sign-in check and its own function; no DELETE', async () => {
    once();
    const want = CALLS.map((c) => c.key).sort();
    expect(new Set(want).size, 'the design has 49 different calls').toBe(49);

    const routes = resourcesOf('infra', 'aws_apigatewayv2_route').map((b) => ({ file: b.file, a: attributes(b.body) })).filter((r) => (r.a.get('route_key') ?? '').includes('/help-desk'));
    const flat = (s: string) => s.replace(/\s+/g, '');
    expect(routes.map((r) => r.a.get('route_key')!.replace(/"/g, '')).sort(), 'the routes in the Terraform').toEqual(want.map(flat).sort());
    const integrationOf: Record<string, string> = {};
    for (const b of resourcesOf('infra', 'aws_apigatewayv2_integration')) integrationOf[b.labels[1]!] = attributes(b.body).get('integration_uri') ?? '';
    const functionOf: Record<string, string> = {};
    for (const b of resourcesOf('infra', 'aws_lambda_function')) functionOf[b.labels[1]!] = (attributes(b.body).get('function_name') ?? '').replace(/"/g, '');
    const wrong: string[] = [];
    for (const r of routes) {
      const key = r.a.get('route_key')!.replace(/"/g, '');
      const c = CALLS.find((x) => flat(x.key) === key);
      const target = /aws_apigatewayv2_integration\.(\w+)\.id/.exec(r.a.get('target') ?? '')?.[1] ?? '';
      const fn = functionOf[/aws_lambda_function\.(\w+)\.invoke_arn/.exec(integrationOf[target] ?? '')?.[1] ?? ''];
      if (fn !== c?.fn) wrong.push(`${key} goes to ${fn}`);
      if (r.a.get('authorization_type') !== '"JWT"' || r.a.get('authorizer_id') !== 'aws_apigatewayv2_authorizer.employees_api_cognito.id') wrong.push(`${key} has no sign-in check`);
      if (r.a.get('api_id') !== 'aws_apigatewayv2_api.employees_api.id') wrong.push(`${key} is on another API`);
      if (key.startsWith('DELETE')) wrong.push(`${key} deletes`);
    }
    expect(wrong, 'each route has the sign-in check and its own function').toEqual([]);

    const api = readYaml(read('api/openapi.yaml')) as { paths: Record<string, Record<string, any>> };
    const described = Object.entries(api.paths).filter(([p]) => p.startsWith('/v1/help-desk')).flatMap(([p, ops]) => Object.entries(ops).filter(([m]) => /^(get|put|post|delete|patch)$/.test(m)).map(([m, op]) => ({ key: `${m.toUpperCase()} ${p}`, op })));
    expect(described.map((d) => d.key).sort(), 'the calls in api/openapi.yaml').toEqual(want);
    expect(described.filter((d) => JSON.stringify(d.op.security) !== '[{"CognitoJWT":[]}]').map((d) => d.key), 'described without the sign-in check').toEqual([]);

    // Each function knows its own calls and no other's: a call sent to the wrong function never gets through.
    const everyone = makeCaller('hradmin', ['hr_staff', 'admin']);
    const own = run(CALLS.map((c) => step(c, c.who === 'asker' || c.who === 'maker' ? CALLERS.emp : everyone)));
    expect(CALLS.filter((_c, i) => !allowed(own[i]!)).map((c, i) => `${c.key}: ${verdict(own[i]!)}`), 'every function answers its own calls').toEqual([]);
    const strays = CALLS.flatMap((c) => (['helpDeskMe', 'helpDeskHr', 'helpDeskReader'] as const).filter((fn) => fn !== c.fn).map((fn) => ({ c, fn })));
    const others = run(strays.map(({ c, fn }) => ({ ...step(c, c.who === 'asker' || c.who === 'maker' ? CALLERS.emp : everyone), fn })));
    expect(strays.filter((_s, i) => allowed(others[i]!)).map((s) => `${s.fn} answers ${s.c.key}`), "no function answers another's call").toEqual([]);
  });

  test('AC-2 Who may call what: every call for every kind of caller gives the answer of the "Who" column; the nine setting words are read, any other word is 404, and "open" cannot be saved', async () => {
    once();
    const names = Object.keys(CALLERS) as CallerName[];
    const cases: Case[] = CALLS.flatMap((c) => names.map((n): Case => [say(c, n), step(c, CALLERS[n]), expected(c, n)]));
    judge(cases);

    const NINE = ['topics', 'groups', 'times', 'stand-ins', 'private', 'page', 'emails', 'keep', 'open'];
    const OTHER = ['Topics', 'TOPICS', 'stand_ins', 'standins', 'ready', 'colour', 'constructor', '__proto__', 'OPEN#ACTIVE', ''];
    const settings = CALLS.filter((c) => c.setting);
    judge(settings.flatMap((c) => [
      ...NINE.map((type): Case => [say(c, 'admin', type), step(c, CALLERS.admin, { type }), c.setting === 'save' && type === 'open' ? '404' : 'allowed']),
      ...OTHER.map((type): Case => [say(c, 'admin', `"${type}"`), step(c, CALLERS.admin, { type }), '404']),
      [say(c, 'emp', 'an unknown word'), step(c, CALLERS.emp, { type: 'colour' }), '403'] as Case,
    ]));

    // Uploads on the HR side: anything but a reply is HR's alone, and a reply needs a question this person may read (2.3).
    const up = callOf('POST', '/hr/uploads');
    const body = (over: Record<string, unknown>) => ({ body: { ...up.body, ...over } });
    judge([
      ['HR uploads for the library', step(up, HR, body({ for: 'item', question_id: undefined })), 'allowed'],
      ['HR uploads for a missing question', step(up, HR, body({ question_id: 'q-none' })), '404'],
      ['named uploads for the library', step(up, CALLERS.named, body({ for: 'item' })), '403'],
      ['named uploads for a reply with no question', step(up, CALLERS.named, body({ question_id: undefined })), '403'],
      ['named uploads for a question of before', step(up, CALLERS.named, body({ question_id: 'q-old' }), { put: { help_desk: question(A, 'q-old', { since: at('mon') }) } }), '403'],
      ['handed uploads for another question', step(up, CALLERS.handed, body({ question_id: 'q-x' }), { put: { help_desk: question(A, 'q-x') } }), '403'],
      ['handed uploads for the library', step(up, CALLERS.handed, body({ for: 'item' })), '403'],
      ['an Administrator uploads for a reply', step(up, CALLERS.admin), '403'],
    ]);
  });

  test('AC-3 Order of the checks: the earlier refusal answers; a refusal on the token, the company or the pause reads nothing; GET /today tells open from closed; a refused call never writes', async () => {
    once();
    const PAUSED = { claims: { company_paused: 'true' } };
    const off = { tenants: [company(A, { modules: ['onboarding'] })] };
    const closed = { put: { help_desk: open(A, false) } };
    const error = (r: Result) => bodyOf(r)?.error;
    const writesOnly = CALLS.filter((c) => c.method !== 'GET');

    // Steps 1 to 3: nothing is read, whatever else is wrong with the call.
    const first: [string, Step, string][] = [
      ...CALLS.map((c): [string, Step, string] => [say(c, 'no company'), step(c, CALLERS.noCompany, PAUSED, { put: off }), 'Forbidden']),
      ...CALLS.map((c): [string, Step, string] => [say(c, 'access token'), step(c, CALLERS.accessToken, {}, { put: off }), 'Forbidden']),
      ...writesOnly.flatMap((c) => [HR, CALLERS.guest, CALLERS.noRecord].map((by): [string, Step, string] => [say(c, by, 'paused, help desk off'), step(c, by, PAUSED, { put: off }), 'Company paused'])),
    ];
    const r1 = run(first.map((f) => f[1]));
    expect(Object.fromEntries(first.map(([n], i) => [n, [statusOf(r1[i]!), error(r1[i]!), r1[i]!.calls.length]]))).toEqual(Object.fromEntries(first.map(([n, , e]) => [n, [403, e, 0]])));
    always(r1);

    // Step 4 before 5 and 6: with the help desk off nobody hears about a record, a role or a row, and nothing but the company is read.
    const r2 = run(CALLS.flatMap((c) => [CALLERS.noRecord, CALLERS.emp].map((by) => step(c, by, { id: 'none' }, { put: { ...off, ...closed.put } }))));
    expect(r2.map((r) => [statusOf(r), error(r)]).filter((x) => String(x) !== '403,Forbidden'), 'module off answers first').toEqual([]);
    expect(r2.flatMap((r) => r.calls).filter((c) => c.input.TableName !== ENV.helpDeskMe['TENANTS_TABLE']).length, 'only the company is read').toBe(0);
    always(r2);

    judge([
      // Step 5 before 6 and 7: the record before "not open", and both before the row; the role before the row or the setting word.
      ...CALLS.filter((c) => c.fn === 'helpDeskMe').map((c): Case => [say(c, 'noRecord', 'closed, no such row'), step(c, CALLERS.noRecord, { id: 'none' }, closed), '403 NO_RECORD']),
      ...CALLS.filter((c) => c.fn === 'helpDeskMe').map((c): Case => [say(c, 'emp2', 'closed, no such row'), step(c, CALLERS.emp2, { id: 'none' }, closed), '403 NOT_OPEN']),
      ...CALLS.filter((c) => c.fn === 'helpDeskHr').map((c): Case => [say(c, 'guest', 'no such row'), step(c, CALLERS.guest, { id: 'none', type: 'colour' }), '403']),
      // Closed to staff: HR and Administrators still use the employee side, HR's own side goes on, and the file reader does not ask.
      ...CALLS.filter((c) => c.who === 'employee').flatMap((c) => [HR, CALLERS.admin, CALLERS.hrAdmin].map((by): Case => [say(c, by, 'closed'), step(c, by, {}, closed), 'allowed'])),
      [say(READ_ONE, HR, 'closed'), step(READ_ONE, HR, {}, closed), 'allowed'],
      ['the maker checks an upload while closed', step(callOf('POST', '/uploads/{id}/check'), CALLERS.emp, {}, closed), 'allowed'],
    ]);

    // GET /today by itself: the app reads open or closed from it (D-458.11).
    const noOpen = { remove: { help_desk: [{ pk: `TENANT#${A}#SETTINGS`, sk: 'OPEN#ACTIVE' }] } };
    const today = judge([
      ['today: no record', step(TODAY, CALLERS.noRecord), '403 NO_RECORD'],
      ['today: closed', step(TODAY, CALLERS.emp, {}, closed), '403 NOT_OPEN'],
      ['today: closed, a manager', step(TODAY, CALLERS.manager, {}, closed), '403 NOT_OPEN'],
      ['today: never opened', step(TODAY, CALLERS.emp, {}, noOpen), '403 NOT_OPEN'],
      ['today: open is a word, not true', step(TODAY, CALLERS.emp, {}, { put: { help_desk: [{ ...open(A, true)[0]!, value: { open: 'false' } }] } }), '403 NOT_OPEN'],
      ['today: help desk off', step(TODAY, CALLERS.emp, {}, { put: off }), '403'],
      ['today: company paused', step(TODAY, CALLERS.emp, PAUSED, { put: { tenants: [company(A, { status: 'PAUSED' })] } }), '403'],
      ['today: open, an employee', step(TODAY, CALLERS.emp), 'allowed'],
      ['today: open, a manager', step(TODAY, CALLERS.manager), 'allowed'],
      ['today: closed again a moment later', step(TODAY, CALLERS.emp, {}, closed), '403 NOT_OPEN'],
    ]);
    expect(bodyOf(today[0]!), 'the whole body').toEqual({ error: 'NO_RECORD' });
    expect(bodyOf(today[1]!), 'the whole body').toEqual({ error: 'NOT_OPEN' });
  });

  test("AC-4 Company B: another company's id is the 404 of a missing one on all 23 calls with a row id, with nothing of it in the answer or the log; the company comes from the token only; an odd id reads no row", async () => {
    once();
    expect(WITH_ID.length, 'calls with a row id').toBe(23);
    // Company B's right person for each call. Its own row, with the same id as one of A's, is let through; A's id is not.
    const bAsker = makeCaller('emp', ['employee'], { sub: 'sub-emp-b', tenant: B, person: 'emp-b' });
    const rightOne = (c: Call): Caller => (c.who === 'asker' || c.who === 'employee' ? bAsker : CALLERS.hrB);
    const missing = run(WITH_ID.map((c) => step(c, rightOne(c), { id: 'no-such-row' })));
    const elsewhere = { body: (c: Call) => ({ ...c.body, tenant_id: A, company: A, company_id: A }), query: { tenant_id: A, company: A }, headers: { 'x-tenant-id': A, tenant_id: A }, path: { tenant_id: A } };
    const theirs = run(WITH_ID.map((c) => step(c, rightOne(c), { id: ONLY_A[c.id!] })));
    const claimed = run(WITH_ID.map((c) => step(c, rightOne(c), { id: ONLY_A[c.id!], ...elsewhere, body: elsewhere.body(c) })));
    const own = run(WITH_ID.map((c) => step(c, rightOne(c), { ...elsewhere, body: elsewhere.body(c) })));
    WITH_ID.forEach((c, i) => {
      expect.soft([statusOf(missing[i]!), bodyOf(missing[i]!)], `${c.key}: a missing row`).toEqual([404, NO_ROW]);
      expect.soft(theirs[i]!.value, `${c.key}: A's row is answered like a missing one`).toEqual(missing[i]!.value);
      expect.soft(claimed[i]!.value, `${c.key}: a company id sent by the caller changes nothing`).toEqual(missing[i]!.value);
      expect.soft(verdict(own[i]!), `${c.key}: B's own row`).toBe('allowed');
    });
    // A row that sits under this company's key but carries another company's stamp is not this company's.
    const moved = (r: Row): Row => ({ ...r, tenant_id: B });
    const stamped = run(WITH_ID.map((c) => step(c, c.who === 'asker' || c.who === 'maker' || c.who === 'employee' ? CALLERS.emp : HR, {}, {
      put: { help_desk: WORLD.tables.help_desk.filter((r) => r.pk.startsWith(`TENANT#${A}#`) && !r.pk.endsWith('#SETTINGS')).map(moved) },
    })));
    WITH_ID.forEach((c, i) => expect.soft(stamped[i]!.value, `${c.key}: a row stamped with B`).toEqual(missing[i]!.value));

    const ODD = ['q-1#HEAD', `x#Q#q-1`, 'q-1/HEAD', '../q-1', 'q 1', 'q%2D1', '', 'q'.repeat(65), 'i-1\n', 'é1', `TENANT#${A}#Q#q-1`];
    const odd = WITH_ID.flatMap((c) => ODD.map((id) => ({ c, id })));
    const oddResults = run(odd.map(({ c, id }) => step(c, c.who === 'asker' || c.who === 'maker' || c.who === 'employee' ? CALLERS.emp : HR, { id })));
    const oddBad = odd.flatMap(({ c, id }, i) => {
      const r = oddResults[i]!;
      const keys = r.calls.flatMap(keysOf).filter((k) => k.table === ENV.helpDeskMe['HELP_DESK_TABLE'] && !k.value.includes('SETTINGS') && !/#ACTIVE$/.test(k.value));
      return [...(JSON.stringify(r.value) === JSON.stringify(missing[0]!.value) ? [] : [`${c.key} "${id}": ${verdict(r)}`]), ...(keys.length ? [`${c.key} "${id}" reads ${keys.map((k) => k.value).join(' ')}`] : [])];
    });
    expect(oddBad, 'an odd id is the same 404 and reads no row').toEqual([]);
    const noRight = judge([
      ['an odd id from someone with no right', step(READ_ONE, CALLERS.emp2, { id: 'q-1#HEAD' }), '403'],
      ['an odd id from a named answerer', step(READ_ONE, CALLERS.named, { id: 'q-1#HEAD' }), '404'],
      ["A's id from company B's employee on the HR side", step(READ_ONE, bAsker, { id: ONLY_A.question }), '403'],
    ]);

    const asB = [...missing, ...theirs, ...claimed, ...own];
    expect(asB.filter((r) => JSON.stringify([r.value, r.lines]).includes(mark(A))).length, "nothing of A's rows in an answer or a log line").toBe(0);
    for (const [who, list] of [[B, asB], [A, [...stamped, ...oddResults, ...noRight.slice(0, 2)]]] as const) expect([...new Set(strayKeys(list, who))], 'every key read starts with the company of the token').toEqual([]);
    always([...asB, ...stamped, ...oddResults]);
  });

  test('AC-5 Lists: on calls without an id every key starts with the company of the token, and so does every key that keys.mjs builds; the day index is the one exception and only its own helper builds it', async () => {
    once();
    const lists = CALLS.filter((c) => !c.id);
    const seen = run(lists.flatMap((c) => [step(c, CALLERS.hrAdmin, { query: { tenant_id: A } }), step(c, CALLERS.named), step(c, CALLERS.hrB, { body: { ...c.body, tenant_id: A }, query: { tenant_id: A } })]));
    expect([...new Set(seen.flatMap((r, i) => strayKeys([r], i % 3 === 2 ? B : A)))], 'keys of another company').toEqual([]);
    always(seen);

    // T-458.4: the helpers by name. Each gives the key fields themselves.
    const t = `TENANT#${A}#`;
    const HELPERS: [string, unknown[], Record<string, string>][] = [
      ['settingActive', [A, 'OPEN'], { pk: `${t}SETTINGS`, sk: 'OPEN#ACTIVE' }],
      ['settingVersion', [A, 'OPEN', 12], { pk: `${t}SETTINGS`, sk: 'OPEN#V#000012' }],
      ['item', [A, 'i-9'], { pk: `${t}ITEMS`, sk: 'ITEM#i-9' }],
      ['itemVersion', [A, 'i-9', 3], { pk: `${t}ITEM#i-9`, sk: 'V#0003' }],
      ['searchPart', [A, 'i-9', 2], { pk: `${t}SEARCH`, sk: 'i-9#2' }],
      ['question', [A, 'q-9'], { pk: `${t}Q#q-9`, sk: 'HEAD' }],
      ['message', [A, 'q-9', at('wed'), 'm-1'], { pk: `${t}Q#q-9`, sk: `MSG#${at('wed')}#m-1` }],
      ['questionFile', [A, 'q-9', 'f-1'], { pk: `${t}Q#q-9`, sk: 'FILE#f-1' }],
      ['once', [A, 'q-9', 'r-1'], { pk: `${t}Q#q-9`, sk: 'ONCE#r-1' }],
      ['note', [A, 'q-9', at('wed'), 'n-1'], { pk: `${t}QHR#q-9`, sk: `NOTE#${at('wed')}#n-1` }],
      ['opened', [A, 'q-9', 'hr-a', '2027-01-06'], { pk: `${t}QHR#q-9`, sk: 'OPEN#hr-a#2027-01-06' }],
      ['upload', [A, 'up-9'], { pk: `${t}UPLOADS`, sk: 'UP#up-9' }],
      ['uploadWords', [A, 'up-9', 4], { pk: `${t}UPLOADS`, sk: 'UP#up-9#WORDS#4' }],
      ['mail', [A, 'x-9'], { pk: `${t}MAIL`, sk: 'MAIL#x-9' }],
      ['month', [A, '2027-01'], { pk: `${t}STATS`, sk: 'MONTH#2027-01' }],
      ['hrList', [A, 'WAITING', at('wed'), 'q-9'], { hr_pk: `${t}STATE#WAITING`, hr_sk: `${at('wed')}#q-9` }],
      ['byPerson', [A, 'emp-a', at('wed'), 'q-9'], { person_pk: `${t}ASKER#emp-a`, person_sk: `${at('wed')}#q-9` }],
      ['byDay', [A, '2027-01-06', 'q-9'], { day_pk: 'DAY#2027-01-06', day_sk: `${A}#q-9` }],
    ];
    const module = 'lambda/shared/help-desk/keys.mjs';
    const built = run(HELPERS.flatMap(([name, args]): Step[] => [{ fn: 'helpDeskHr', module, call: name, args }, { fn: 'helpDeskHr', module, call: name, args: ['ten_not-a-company', ...args.slice(1)] }, { fn: 'helpDeskHr', module, call: name, args: [undefined, ...args.slice(1)] }]));
    HELPERS.forEach(([name, , want], i) => {
      expect.soft(built[i * 3]!.value, `${name}`).toEqual(want);
      expect.soft([built[i * 3 + 1]!.threw !== undefined, built[i * 3 + 2]!.threw !== undefined], `${name} refuses to build a key without a real company`).toEqual([true, true]);
    });
    // No other file of the help desk writes a key by hand.
    const byHand = helpDeskFiles().filter((f) => f !== module && /['"`](TENANT|DAY)#|day_pk\s*:/.test(noComments(read(f))));
    expect(byHand, 'files that build a key themselves').toEqual([]);
    expect((noComments(read(module)).match(/DAY#/g) ?? []).length, 'the day key is built in one place').toBe(1);
  });

  test('AC-6 Module and pause: help_desk is a known key, off for a founding company with no saved list and on when saved; off or paused is 403 on all 49 calls, reads included', async () => {
    once();
    const keys = run([{ fn: 'helpDeskHr', module: 'lambda/shared/modules.mjs', call: 'MODULE_KEYS' }, { fn: 'helpDeskHr', module: 'lambda/shared/modules.mjs', call: 'FOUNDING_DEFAULT' }]);
    expect(keys[0]!.value).toContain('help_desk');
    expect(keys[1]!.value).not.toContain('help_desk');
    const right = (c: Call) => (c.who === 'asker' || c.who === 'maker' ? CALLERS.emp : CALLERS.hrAdmin);
    const WORLDS: [string, Row[] | null, string][] = [
      ['a founding company with no saved list', [company(A, { founding: true, modules: undefined })], '403'],
      ['a founding company with it saved', [company(A, { founding: true, modules: ['help_desk'] })], 'allowed'],
      ['off', [company(A, { modules: ['onboarding', 'recruitment', 'ask_batsi'] })], '403'],
      ['on, but paused', [company(A, { status: 'PAUSED' })], '403'],
      ['no company row', null, '403'],
    ];
    judge(WORLDS.flatMap(([what, tenants, want]) => CALLS.map((c): Case => [`${c.key}: ${what}`, step(c, right(c), {}, tenants ? { put: { tenants } } : { remove: { tenants: [{ pk: `TENANT#${A}`, sk: 'PROFILE' }] } }), want])));

    // The company B walk (ten-04 AC-7) meets the 49 calls on dev, where neither of its companies has the help desk: it wants 403 from each, and says so when one lets company B in.
    const extra = Object.keys(NH458_WALK_ROWS);
    Object.assign(ROWS, NH458_WALK_ROWS);
    const ops = CALLS.map((c) => ({ key: c.key, method: c.method, path: c.path, tenant: 'token', roles: [], api: 'employees' as const }));
    const world = { ids: {}, tenantA: A, markers: [A], bMarkers: [] } as unknown as World;
    const walked = async (status: number, body: unknown) => (await walk(ops, async () => ({ status, body }), world)).problems;
    try {
      expect(await walked(403, { error: 'Forbidden' }), 'the walk passes 403 on all 49').toEqual([]);
      expect(new Set((await walked(501, { error: 'NOT_READY' })).map((p) => p.split(':')[0])), 'and names every call that lets company B in').toEqual(new Set(extra));
    } finally {
      for (const k of extra) delete ROWS[k]; // the walk's table is shared with ten-04 in one worker
    }
  });

  test('AC-7 Who may read a question: from the moment they were named, removed at once, handed one, topic corrected, limits, HR\'s own question, stand-ins around midnight, and callers with a bad record', async () => {
    once();
    const { named, handed } = CALLERS;
    const other = makeCaller('other', ['employee']);
    const hr2 = makeCaller('hr2', ['hr_staff']);
    const get = (by: Caller, id: string, rows: Row[], more: Partial<Step> = {}) => step(READ_ONE, by, { id }, { put: { help_desk: rows }, ...more });
    const Q = (id: string, h: Head) => question(A, id, h);
    const MON = Q('q-mon', { since: at('mon') });
    const WED = Q('q-wed', { since: at('wed') });
    const both = [...MON, ...WED];
    const OLD = '2026-11-02T08:00:00.000Z';

    // a) from the moment they were named: by name, through a group (the later of the two moments), and as a stand-in.
    const person1 = topics(A, { pay: [byName('named-a', at('tue'))] });
    const newMember = [...topics(A, { pay: [byGroup('g-1', OLD)] }), ...groups(A, { 'g-1': [{ person_id: 'other-a', since: OLD }, { person_id: 'named-a', since: at('tue') }] })];
    const newGroup = [...topics(A, { pay: [byGroup('g-1', at('tue'))] }), ...groups(A, { 'g-1': [{ person_id: 'named-a', since: OLD }] })];
    const away = (over: object = {}) => standIns(A, [{ away_id: 'other-a', person_id: 'named-a', from: '2027-01-05', to: '2027-01-08', since: OLD, ...over }]);
    const stood = [...topics(A, { pay: [byName('other-a', OLD)] }), ...away()];
    const late = [...topics(A, { pay: [byName('other-a', OLD)] }), ...away({ since: at('thu') })];
    const stoodGroup = [...topics(A, { pay: [byGroup('g-1', OLD)] }), ...groups(A, { 'g-1': [{ person_id: 'other-a', since: OLD }] }), ...away()];
    for (const [how, rows] of [['by name', person1], ['a new member of a group', newMember], ['a group newly named', newGroup], ['a stand-in', stood], ['a stand-in for a group member', stoodGroup]] as [string, Row[]][]) {
      judge([
        [`a) ${how}: Monday's question`, get(named, 'q-mon', [...rows, ...both]), '404'],
        [`a) ${how}: Wednesday's question`, get(named, 'q-wed', [...rows, ...both]), 'allowed'],
        [`a) ${how}: a missing question`, get(named, 'q-none', [...rows, ...both]), '404'],
      ]);
    }
    judge([
      ['a) by name: a question of that very moment', get(named, 'q-t', [...person1, ...Q('q-t', { since: at('tue') })]), 'allowed'],
      ['a) by name: a question of just before', get(named, 'q-t', [...person1, ...Q('q-t', { since: '2027-01-05T07:59:59.999Z' })]), '404'],
      ['a) a stand-in entered on Thursday for the days since Tuesday: Wednesday\'s question', get(named, 'q-wed', [...late, ...both]), '404'],
      ['a) the same stand-in: Friday\'s question', get(named, 'q-fri', [...late, ...Q('q-fri', { since: at('fri') })]), 'allowed'],
      ['a) named twice: the earlier one counts', get(named, 'q-wed', [...topics(A, { pay: [byName('named-a', at('thu')), byName('named-a', at('tue'))] }), ...WED]), 'allowed'],
      ['a) a question with no topic', get(named, 'q-0', [...topics(A, { pay: [byName('named-a', OLD)], '': [byName('named-a', OLD)] }), ...Q('q-0', { topic: '' })]), '404'],
    ]);

    // b) removed: at once, on a function that had just let them in. Someone named for nothing at all has no right left, so 403.
    const elsewhere = topics(A, { pay: [], leave: [byName('named-a', OLD)] });
    const nowhere = topics(A, { pay: [], leave: [] });
    judge([
      ['b) before', get(named, 'q-wed', [...topics(A, { pay: [byName('named-a', OLD)] }), ...both]), 'allowed'],
      ['b) removed from the topic: the new question', get(named, 'q-wed', [...elsewhere, ...both]), '404'],
      ['b) removed from the topic: the old question', get(named, 'q-mon', [...elsewhere, ...both]), '404'],
      ['b) removed from the only topic', get(named, 'q-wed', [...nowhere, ...both]), '403'],
      ['b) removed from the group', get(named, 'q-wed', [...topics(A, { pay: [byGroup('g-1', OLD)], leave: [byName('named-a', OLD)] }), ...groups(A, { 'g-1': [] }), ...both]), '404'],
      ['b) no settings saved yet', get(named, 'q-wed', both, { remove: { help_desk: [{ pk: `TENANT#${A}#SETTINGS`, sk: 'TOPICS#ACTIVE' }] } }), '403'],
      ['b) no settings saved yet: HR', get(HR, 'q-wed', both, { remove: { help_desk: [{ pk: `TENANT#${A}#SETTINGS`, sk: 'TOPICS#ACTIVE' }] } }), 'allowed'],
    ]);

    // c) handed Monday's question: that one only, and a question they were not handed looks like none.
    const given = Q('q-mon', { since: at('mon'), handed: 'handed-a' });
    const c = judge([
      ['c) handed: that question', get(handed, 'q-mon', [...given, ...WED]), 'allowed'],
      ['c) handed: another question', get(handed, 'q-wed', [...given, ...WED]), '403'],
      ['c) handed: a missing question', get(handed, 'q-none', [...given, ...WED]), '403'],
      ['c) named since Tuesday and handed Monday\'s', get(named, 'q-mon', [...person1, ...Q('q-mon', { since: at('mon'), handed: 'named-a' })]), 'allowed'],
      ['c) handed on to someone else', get(handed, 'q-mon', [...Q('q-mon', { since: at('mon'), handed: 'other-a' })]), '403'],
    ]);
    expect(c[1]!.value, 'handed: another question and a missing one look the same').toEqual(c[2]!.value);

    // d) the topic was corrected on Thursday.
    const corrected = Q('q-mon', { topic: 'leave', since: at('thu') });
    judge([
      ['d) the new topic\'s answerer', get(other, 'q-mon', [...topics(A, { pay: [byName('named-a', OLD)], leave: [byName('other-a', at('wed'))] }), ...corrected]), 'allowed'],
      ['d) the old topic\'s answerer', get(named, 'q-mon', [...topics(A, { pay: [byName('named-a', OLD)], leave: [byName('other-a', at('wed'))] }), ...corrected]), '404'],
      ['d) named for the new topic only after the correction', get(other, 'q-mon', [...topics(A, { leave: [byName('other-a', at('fri'))] }), ...corrected]), '404'],
    ]);

    // e) a limit comes before every other right.
    const limited = [...topics(A, { pay: [byName('named-a', OLD)] }), ...Q('q-lim', { handed: 'handed-a', limit: ['hr-a'] })];
    judge([
      ['e) HR on the limit', get(HR, 'q-lim', limited), 'allowed'],
      ['e) HR off the limit', get(hr2, 'q-lim', limited), '404'],
      ['e) named, off the limit', get(named, 'q-lim', limited), '404'],
      ['e) handed, off the limit', get(handed, 'q-lim', limited), '404'],
      ['e) named and on the limit', get(named, 'q-lim', [...topics(A, { pay: [byName('named-a', OLD)] }), ...Q('q-lim', { limit: ['named-a'] })]), 'allowed'],
      ['e) on the limit, but named too late for it', get(named, 'q-lim', [...topics(A, { pay: [byName('named-a', at('fri'))] }), ...Q('q-lim', { limit: ['named-a'] })]), '404'],
      ['e) HR with no record, off the limit', get(makeCaller('norecord', ['hr_staff']), 'q-lim', limited), '404'],
    ]);
    // The same on every other call about one question, its files and an upload for a reply included: a limit, and the moment someone was named.
    const reader = HR_QUESTION.filter((x) => x.who === 'reader');
    const sent = (x: Call, by: Caller, id: string, rows: Row[]) => step(x, by, { id }, { put: { help_desk: rows } });
    const UPLOAD = callOf('POST', '/hr/uploads');
    const replyFile = (by: Caller, id: string, rows: Row[]) => step(UPLOAD, by, { body: { ...UPLOAD.body, question_id: id } }, { put: { help_desk: rows } });
    judge([
      ...HR_QUESTION.map((x): Case => [`e) HR on the limit: ${x.key}`, sent(x, HR, 'q-lim', limited), 'allowed']),
      ...HR_QUESTION.map((x): Case => [`e) HR off the limit: ${x.key}`, sent(x, hr2, 'q-lim', limited), '404']),
      ...reader.flatMap((x): Case[] => [[`e) named, off the limit: ${x.key}`, sent(x, named, 'q-lim', limited), '404'], [`e) handed, off the limit: ${x.key}`, sent(x, handed, 'q-lim', limited), '404']]),
      ...reader.map((x): Case => [`a) named on Tuesday, Monday's question: ${x.key}`, sent(x, named, 'q-mon', [...person1, ...MON]), '404']),
      ['e) an upload for a reply: HR on the limit', replyFile(HR, 'q-lim', limited), 'allowed'],
      ['e) an upload for a reply: HR off the limit', replyFile(hr2, 'q-lim', limited), '404'],
      ['e) an upload for a reply: named, off the limit', replyFile(named, 'q-lim', limited), '403'],
      ['e) an upload for a reply: handed, off the limit', replyFile(handed, 'q-lim', limited), '403'],
      ["a) an upload for a reply: named on Tuesday, Monday's question", replyFile(named, 'q-mon', [...person1, ...MON]), '403'],
      ["a) an upload for a reply: named on Tuesday, Wednesday's question", replyFile(named, 'q-wed', [...person1, ...WED]), 'allowed'],
    ]);

    // f) HR's own question: on every HR call.
    const mine = Q('q-hr', { asker: 'hr-a', handed: 'hr-a' });
    judge([
      ...HR_QUESTION.map((x): Case => [`f) own question: ${x.key}`, step(x, HR, { id: 'q-hr' }, { put: { help_desk: mine } }), '404']),
      ...HR_QUESTION.map((x): Case => [`f) another HR person: ${x.key}`, step(x, hr2, { id: 'q-hr' }, { put: { help_desk: mine } }), 'allowed']),
      ['f) own question, on its limit', get(HR, 'q-hr', Q('q-hr', { asker: 'hr-a', limit: ['hr-a', 'hr2-a'] })), '404'],
      ['f) own question, named for the topic', get(named, 'q-n', [...topics(A, { pay: [byName('named-a', OLD)] }), ...Q('q-n', { asker: 'named-a' })]), '404'],
      ['f) own question: an upload for a reply', step(callOf('POST', '/hr/uploads'), HR, { body: { ...callOf('POST', '/hr/uploads').body, question_id: 'q-hr' } }, { put: { help_desk: mine } }), '404'],
    ]);

    // g) a stand-in from Tuesday 5 to Thursday 7 January, both days included, by the clock in South Africa (UTC + 2).
    const days = [...topics(A, { pay: [byName('other-a', OLD)] }), ...away({ from: '2027-01-05', to: '2027-01-07' }), ...Q('q-g', { since: '2027-01-04T22:00:00.000Z' }), ...Q('q-before', { since: '2027-01-04T21:59:59.999Z' })];
    const when = (id: string, now: string) => get(named, id, days, { now });
    const fresh = [...topics(A, { pay: [byName('other-a', at('thu'))] }), ...away({ from: '2027-01-04', to: '2027-01-08' }), ...WED, ...Q('q-fri', { since: at('fri') })];
    judge([
      ['g) Monday 23:59:59', when('q-g', '2027-01-04T21:59:59.000Z'), '403'],
      ['g) Tuesday 00:00', when('q-g', '2027-01-04T22:00:00.000Z'), 'allowed'],
      ['g) Tuesday 01:30, still Monday in UTC', when('q-g', '2027-01-04T23:30:00.000Z'), 'allowed'],
      ['g) Thursday 23:59:59', when('q-g', '2027-01-07T21:59:59.000Z'), 'allowed'],
      ['g) Friday 00:00', when('q-g', '2027-01-07T22:00:00.000Z'), '403'],
      ['g) a question that was waiting before Tuesday 00:00', when('q-before', at('wed')), '404'],
      ['g) the away colleague was named only on Thursday: Wednesday\'s question', get(named, 'q-wed', fresh), '404'],
      ['g) the away colleague was named only on Thursday: Friday\'s question', get(named, 'q-fri', fresh), 'allowed'],
      ['g) the away colleague is not named for this topic', get(named, 'q-wed', [...topics(A, { pay: [], leave: [byName('other-a', OLD)] }), ...away(), ...WED]), '404'],
      ['g) the away colleague asked it: a stand-in never sees more than they could', get(named, 'q-away', [...stood, ...Q('q-away', { asker: 'other-a', since: at('thu') })]), '404'],
    ]);

    // h) and i) the caller's own record.
    const mineToo = [...topics(A, { pay: [byName('named-a', OLD)] }), ...Q('q-h', { handed: 'handed-a' }), ...mine];
    const recordOf = (by: Caller, over: Record<string, unknown>) => ({ put: { help_desk: mineToo, core_people: [{ ...person(A, { id: by.person!, sub: by.sub }), ...over } as Row] } });
    const second = (by: Caller) => ({ put: { help_desk: mineToo, core_people: [person(A, { id: `${by.person}-2`, sub: by.sub })] } });
    const damaged = (by: Caller, over: { key?: string; sk?: string }) => ({
      put: { help_desk: mineToo, core_people: [person(A, { id: by.person!, sub: by.sub, ...over })] }, remove: { core_people: [{ pk: `TENANT#${A}#PERSON#${by.person}`, sk: 'PROFILE' }] },
    });
    const KEYS = [{ key: `TENANT#${B}#PERSON#hr-a` }, { key: `TENANT#${A}#PERSON#hr a!` }, { key: `TENANT#${A}#PERSON#hr-a#X` }, { sk: 'PROFILE#2' }];
    judge([
      ...[HR, named, handed].flatMap((by) => ['LEFT', 'WITHDRAWN'].map((status): Case => [`h) ${by.name}, ${status}`, step(READ_ONE, by, { id: 'q-h' }, recordOf(by, { status })), '403'])),
      ...['LEFT', 'WITHDRAWN'].flatMap((status) => [callOf('GET', '/hr/today'), callOf('GET', '/hr/questions'), callOf('POST', '/hr/questions'), callOf('POST', '/hr/uploads')].map((x): Case => [`h) HR, ${status}: ${x.key}`, step(x, HR, {}, recordOf(HR, { status })), '403'])),
      ...HR_QUESTION.flatMap((x): Case[] => [
        [`h) HR who left: ${x.key}`, step(x, HR, { id: 'q-h' }, recordOf(HR, { status: 'LEFT' })), '403'],
        [`i) HR with two records: ${x.key}`, step(x, HR, { id: 'q-h' }, second(HR)), '403'],
        [`i) HR with a damaged key: ${x.key}`, step(x, HR, { id: 'q-h' }, damaged(HR, { sk: 'PROFILE#2' })), '403'],
        [`i) HR with two records, their own question: ${x.key}`, step(x, HR, { id: 'q-hr' }, second(HR)), '403'],
      ]),
      ...reader.flatMap((x): Case[] => [named, handed].flatMap((by): Case[] => [
        [`h) ${by.name} who left: ${x.key}`, step(x, by, { id: 'q-h' }, recordOf(by, { status: 'LEFT' })), '403'],
        [`i) ${by.name} with two records: ${x.key}`, step(x, by, { id: 'q-h' }, second(by)), '403'],
      ])),
      ['i) an upload for a reply to their own question: HR with two records', step(UPLOAD, HR, { body: { ...UPLOAD.body, question_id: 'q-hr' } }, second(HR)), '403'],
      ['h) HR on notice', step(READ_ONE, HR, { id: 'q-h' }, recordOf(HR, { status: 'ON_NOTICE' })), 'allowed'],
      ['i) HR with two records', step(READ_ONE, HR, { id: 'q-h' }, second(HR)), '403'],
      ['i) HR with two records, their own question', step(READ_ONE, HR, { id: 'q-hr' }, second(HR)), '403'],
      ...KEYS.flatMap((k): Case[] => [[`i) HR, damaged key ${JSON.stringify(k)}`, step(READ_ONE, HR, { id: 'q-h' }, damaged(HR, k)), '403'], [`i) the same, their own question ${JSON.stringify(k)}`, step(READ_ONE, HR, { id: 'q-hr' }, damaged(HR, k)), '403']]),
      ['i) HR with no record at all', step(READ_ONE, HR, { id: 'q-h' }, { put: { help_desk: mineToo }, remove: { core_people: [{ pk: `TENANT#${A}#PERSON#hr-a`, sk: 'PROFILE' }] } }), 'allowed'],
      ['i) an employee with a damaged key, on the employee side', step(TODAY, CALLERS.emp, {}, damaged(CALLERS.emp, { sk: 'PROFILE#2' })), '403 NO_RECORD'],
    ]);
  });

  test('AC-8 A stuck limited question: an Administrator is let through only when nobody on the limit can still read it, and learns nothing about it otherwise or then', async () => {
    once();
    const { admin, hrAdmin } = CALLERS;
    const gone = question(A, 'q-s', { limit: ['leaver-a'] });
    const ask = (limit: string[] | undefined, h: Head = {}, more: Partial<Step> = {}, rows: Row[] = []): Step => step(LIMIT, admin, { id: 'q-s' }, { ...more, put: { ...more.put, help_desk: [...rows, ...question(A, 'q-s', { ...h, ...(limit ? { limit } : {}) })] } });
    const people = (...list: Row[]) => ({ put: { core_people: list } });
    const pay = (id: string, since: string) => topics(A, { pay: [byName(id, since)] });
    const as = (by: Caller, more: Partial<Step> = {}) => step(LIMIT, by, { id: 'q-s' }, { ...more, put: { ...more.put, help_desk: gone } });
    const adminRow = { pk: `TENANT#${A}#PERSON#admin-a`, sk: 'PROFILE' };
    const results = judge([
      ['someone can still read it: HR', ask(['hr-a']), '404'],
      ['someone can still read it: HR, listed after everyone who cannot', ask(['leaver-a', 'nobody', 'hr2-a']), '404'],
      ['someone can still read it: named for the topic', ask(['named-a'], {}, {}, pay('named-a', at('mon'))), '404'],
      ['someone can still read it: handed to them', ask(['handed-a'], { handed: 'handed-a' }), '404'],
      ['no limit on it', ask(undefined), '404'],
      ['no such question', step(LIMIT, admin, { id: 'q-none' }), '404'],
      ['stuck: they left', ask(['leaver-a', 'withdrawn-a']), 'allowed'],
      ['stuck: no record any more', ask(['nobody']), 'allowed'],
      ['stuck: no sign-in', ask(['quiet-a'], { handed: 'quiet-a' }, people(person(A, { id: 'quiet-a', sub: '' }))), 'allowed'],
      ['stuck: HR whose sign-in is switched off', ask(['off-a'], {}, people(person(A, { id: 'off-a', sub: 'sub-off-a' }))), 'allowed'],
      ['stuck: out of HR, not named and not handed', ask(['other-a']), 'allowed'],
      ['stuck: named, but after the question came', ask(['named-a'], {}, {}, pay('named-a', at('fri'))), 'allowed'],
      ['stuck: only the person who asked', ask(['hr-a'], { asker: 'hr-a' }), 'allowed'],
      ["stuck: only company B's HR", ask(['hr-b']), 'allowed'],
      ['stuck: HR who is also Administrator, off the limit', as(hrAdmin), 'allowed'],
      ['not stuck: HR who is also Administrator, off the limit', { ...ask(['hr-a']), event: step(LIMIT, hrAdmin, { id: 'q-s' }).event }, '404'],
      ['stuck: HR who is also Administrator, their own question', { ...ask(['leaver-a'], { asker: 'hradmin-a' }), event: step(LIMIT, hrAdmin, { id: 'q-s' }).event }, '404'],
      ['not stuck: an Administrator who is named and on the limit', ask(['admin-a'], {}, {}, pay('admin-a', at('mon'))), '404'],
      ['no limit on it: an Administrator who is named', ask(undefined, {}, {}, pay('admin-a', at('mon'))), '404'],
      ['no limit on it: an Administrator it was handed to', ask(undefined, { handed: 'admin-a' }), '404'],
      ['stuck a moment later: the one HR person is switched off', ask(['hr-a'], {}, { users: USERS.map((u) => (u.sub === 'sub-hr-a' ? { ...u, enabled: false } : u)) }), 'allowed'],
      // The Administrator's own record (the coordinator's addition): none at all is fine, as for HR; a bad one is refused, as for HR.
      ['stuck: an Administrator with no record', as(admin, { remove: { core_people: [adminRow] } }), 'allowed'],
      ['not stuck: an Administrator with no record', ask(['hr-a'], {}, { remove: { core_people: [adminRow] } }), '404'],
      ['stuck: an Administrator who left', as(admin, people(person(A, { id: 'admin-a', sub: admin.sub, status: 'LEFT' }))), '403'],
      ['stuck: an Administrator with two records', as(admin, people(person(A, { id: 'admin2-a', sub: admin.sub }))), '403'],
      ['stuck: an Administrator with a damaged key', as(admin, { put: { core_people: [person(A, { id: 'admin-a', sub: admin.sub, sk: 'PROFILE#2' })] }, remove: { core_people: [adminRow] } }), '403'],
      ['stuck: their own question', ask(['leaver-a'], { asker: 'admin-a' }), '404'],
      // Nobody else gets in through this door, and it is the only door.
      ['stuck: HR off the limit', as(HR), '404'],
      ['stuck: a named answerer', as(CALLERS.named), '403'],
      ['stuck: an employee', as(CALLERS.emp), '403'],
      ...HR_QUESTION.filter((c) => c !== LIMIT).map((c): Case => [`stuck: an Administrator on ${c.key}`, step(c, admin, { id: 'q-s' }, { put: { help_desk: gone } }), '403']),
    ]);
    const missing = results[5]!.value;
    for (const i of [0, 1, 2, 3, 4]) expect(results[i]!.value, 'the same answer as a missing question').toEqual(missing);
    const told = results.flatMap((r) => [JSON.stringify(r.value ?? null), ...r.lines.map((l) => l.text)]).filter((t) => /MARK-OF|First-|emp-a|"pay"|asker|topic/i.test(t));
    expect(told, 'no answer or log line shows the topic, the asker or a name').toEqual([]);
  });

  test('AC-9 The HR people helper: only this company\'s, only switched-on sign-ins, every page of the list; no other file of the help desk names the sign-in list', async () => {
    once();
    const module = 'lambda/shared/help-desk/access.mjs';
    const [ofA, ofB] = run([{ fn: 'helpDeskHr', module, call: 'hrPeopleOf', args: [A] }, { fn: 'helpDeskHr', module, call: 'hrPeopleOf', args: [B] }]);
    const subs = (r: Result) => ((r.value ?? []) as { sub: string }[]).map((p) => p.sub).sort();
    expect(ofA!.threw).toBeUndefined();
    expect(subs(ofA!), "company A's HR people").toEqual(['sub-hr-a', 'sub-hr2-a', 'sub-hradmin-a']);
    expect(ofA!.calls.filter((c) => c.op === 'ListUsersInGroup').length, 'every page of the list').toBeGreaterThan(1);
    expect(subs(ofB!).length, "company B's HR people, more than one page").toBe(71);
    expect(subs(ofB!).filter((s) => !s.endsWith('-b')), 'nobody else in B').toEqual([]);
    always([ofA!, ofB!]);
    const others = helpDeskFiles().filter((f) => f !== module && /ListUsersInGroup|listHrMembers|ListUsersCommand/.test(noComments(read(f))));
    expect(others, 'other files that read the sign-in list').toEqual([]);
  });

  test('AC-10 The three roles hold exactly the lines of the design and section 2.1, each with its own locks, and nothing else', async () => {
    once();
    const iam = JSON.parse(execFileSync(process.execPath, [join(__dirname, 'support', 'pins', 'pins.mjs'), 'iam', '--root', REPO], { cwd: REPO, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })) as { owners: Record<string, { lines?: string[] }> };
    const LABEL = { helpDeskMe: 'help_desk_me', helpDeskHr: 'help_desk_hr', helpDeskReader: 'help_desk_reader' } as const;
    const unread: string[] = [];
    const have = Object.fromEntries(Object.entries(LABEL).map(([fn, label]) => [fn, (iam.owners[`infra/aws_iam_role_policy.${label}`]?.lines ?? []).filter((l) => !/^(name|role) =/.test(l)).flatMap((raw) => {
      const m = /^Allow (\S+) (\S+) (.*)$/.exec(raw);
      try { if (m) return [{ action: m[1], resource: m[2], cond: JSON.parse(m[3]!) }]; } catch { /* below */ }
      unread.push(`${fn}: ${raw}`);
      return [];
    })]));
    expect(unread, 'lines that are not a plain "Allow action resource locks"').toEqual([]);
    const r = spawnSync(process.execPath, [join(__dirname, 'support', 'nh-458', 'stand-in', 'role.mjs')], { input: JSON.stringify(have), encoding: 'utf8' });
    const verdicts = JSON.parse(r.stdout) as Record<string, { missing: string[]; extra: string[]; count: number }>;
    for (const fn of Object.keys(LABEL)) expect.soft({ missing: verdicts[fn]!.missing, extra: verdicts[fn]!.extra }, fn).toEqual({ missing: [], extra: [] });

    // One inline policy on each role and nothing attached; only Lambda may take the role on, and only its own function has it.
    for (const [fn, label] of Object.entries(LABEL)) {
      const names = new RegExp(`aws_iam_role\\.${label}\\b|naleko-${fn}-role`);
      const policies = STACKS.flatMap((s) => resourcesOf(s, 'aws_iam_role_policy')).filter((b) => names.test(b.body)).map((b) => b.labels[1]);
      expect.soft(policies, `${fn}: one policy`).toEqual([label]);
      const attached = STACKS.flatMap((s) => ['aws_iam_role_policy_attachment', 'aws_iam_policy_attachment', 'aws_iam_role_policies_exclusive'].flatMap((k) => resourcesOf(s, k))).filter((b) => names.test(b.body)).map((b) => b.labels.join('.'));
      expect.soft(attached, `${fn}: nothing attached`).toEqual([]);
      const role = resourcesOf('infra', 'aws_iam_role').find((b) => b.labels[1] === label);
      const a = role ? attributes(role.body) : new Map<string, string>();
      expect.soft([a.get('name'), a.get('path'), a.has('managed_policy_arns'), role ? nested(role.body, 'inline_policy').length : -1], `${fn}: its role`).toEqual([`"naleko-${fn}-role"`, '"/naleko/"', false, 0]);
      expect.soft((a.get('assume_role_policy') ?? '').match(/"[\w.-]+\.amazonaws\.com"|"\*"|"?AWS"?=/g), `${fn}: only Lambda takes it on`).toEqual(['"lambda.amazonaws.com"']);
      const users = STACKS.flatMap((s) => resourcesOf(s, 'aws_lambda_function')).filter((b) => names.test(attributes(b.body).get('role') ?? '')).map((b) => attributes(b.body).get('function_name'));
      expect.soft(users, `${fn}: used by its own function only`).toEqual([`"${fn}"`]);
    }
  });

  test('AC-11 The code fits the roles: every read of an employee record is a Query that names only allowed fields, with Select on a person\'s rows; no request of any call is one the role refuses', async () => {
    once();
    const names = Object.keys(CALLERS) as CallerName[];
    const stuck = question(A, 'q-s', { limit: ['leaver-a', 'other-a'] });
    const results = run([...CALLS.flatMap((c) => names.map((n) => step(c, CALLERS[n]))), step(LIMIT, CALLERS.admin, { id: 'q-s' }, { put: { help_desk: stuck } })]);
    always(results);
    const PERSON = {
      helpDeskMe: ['pk', 'sk', 'tenant_id', 'kind', 'person_id', 'first_name', 'last_name', 'preferred_name', 'status', 'department', 'user_sub'],
      helpDeskHr: ['pk', 'sk', 'tenant_id', 'kind', 'person_id', 'first_name', 'last_name', 'preferred_name', 'status', 'job_title', 'department', 'manager_id', 'manager_name', 'start_date', 'work_type', 'work_email', 'user_sub', 'end_date', 'request_id', 'request_type', 'request_status', 'created_at'],
      helpDeskReader: [] as string[],
    };
    const LIST = ['pk', 'sk', 'tenant_id', 'list_key', 'kind', 'person_id', 'first_name', 'last_name', 'preferred_name', 'status', 'job_title', 'department'];
    const bad: string[] = [];
    let seen = 0;
    const order = [...CALLS.flatMap((c) => names.map(() => c.fn)), LIMIT.fn];
    results.forEach((r, i) => {
      for (const c of r.calls.filter((x) => JSON.stringify(x.input).includes(ENV.helpDeskMe['CORE_PEOPLE_TABLE']!))) {
        seen += 1;
        if (c.op !== 'Query') { bad.push(`${c.op} on employee records`); continue; }
        const asked = String(c.input.ProjectionExpression ?? '').split(',').map((s) => s.trim()).filter(Boolean).map((s) => c.input.ExpressionAttributeNames?.[s] ?? s);
        if (c.input.IndexName === 'by_signin') { if (asked.some((f) => !['pk', 'sk', 'user_sub', 'tenant_id'].includes(f))) bad.push(`by_signin asks ${asked}`); continue; }
        if (c.input.Select !== 'SPECIFIC_ATTRIBUTES' || !asked.length) bad.push(`a read without its list of fields: ${JSON.stringify(c.input).slice(0, 200)}`);
        const may = c.input.IndexName === 'by_company' ? LIST : PERSON[order[i]!];
        if (asked.some((f) => !may.includes(f))) bad.push(`${order[i]} asks ${asked.filter((f) => !may.includes(f))}`);
      }
    });
    expect([...new Set(bad)]).toEqual([]);
    expect(seen, 'employee records were read').toBeGreaterThan(100);
    // The stand-in does refuse: a request outside the role, sent the way the functions send theirs, fails here as it would on AWS.
    const probe = 'pepla-web/e2e/acceptance/support/nh-458/stand-in/probe.mjs';
    const [me, hrSide, reader] = run((['helpDeskMe', 'helpDeskHr', 'helpDeskReader'] as const).map((fn): Step => ({ fn, module: probe, call: 'probe', args: [A] })));
    expect(me!.value).toEqual({ settings: 'ok', question: 'ok', notes: 'refused', upload: 'ok', bank: 'refused', noSelect: 'refused', getPerson: 'refused', person: 'ok', byDay: 'refused', byCompanyTenantKey: 'refused', mailBack: 'refused', scan: 'refused' });
    expect(hrSide!.value).toEqual({ settings: 'ok', question: 'ok', notes: 'ok', upload: 'ok', bank: 'refused', noSelect: 'refused', getPerson: 'refused', person: 'ok', byDay: 'ok', byCompanyTenantKey: 'refused', mailBack: 'ok', scan: 'refused' });
    expect(reader!.value).toEqual({ settings: 'refused', question: 'refused', notes: 'refused', upload: 'ok', bank: 'refused', noSelect: 'refused', getPerson: 'refused', person: 'refused', byDay: 'refused', byCompanyTenantKey: 'refused', mailBack: 'refused', scan: 'refused' });
  });

  test('AC-12 The AWS parts: the table and its indexes, the feed, the queue, the event, the timer, the functions with their settings and alarms, two new cleaning rules beside the four old ones, no table row from Terraform', async () => {
    once();
    const one = (type: string, label: string) => { const b = resourcesOf('infra', type).find((x) => x.labels[1] === label); expect(b, `${type}.${label}`).toBeTruthy(); return b!; };
    const pick = (body: string, ...keys: string[]) => { const a = attributes(body); return Object.fromEntries(keys.map((k) => [k, a.get(k)?.replace(/^"(.*)"$/, '$1')])); };
    const block = (body: string, name: string) => { const b = nested(body, name); expect(b.length, `one ${name}`).toBe(1); return b[0]!; };

    const table = one('aws_dynamodb_table', 'help_desk').body;
    expect(pick(table, 'name', 'hash_key', 'range_key', 'billing_mode', 'stream_enabled', 'stream_view_type', 'deletion_protection_enabled')).toEqual({
      name: 'naleko-people-${var.environment}-help-desk', hash_key: 'pk', range_key: 'sk', billing_mode: 'PAY_PER_REQUEST', stream_enabled: 'true', stream_view_type: 'KEYS_ONLY', deletion_protection_enabled: 'true',
    });
    expect(nested(table, 'attribute').map((b) => pick(b, 'name', 'type')).map((x) => `${x['name']} ${x['type']}`).sort()).toEqual(['day_pk S', 'day_sk S', 'hr_pk S', 'hr_sk S', 'person_pk S', 'person_sk S', 'pk S', 'sk S']);
    expect(nested(table, 'global_secondary_index').map((b) => pick(b, 'name', 'hash_key', 'range_key', 'projection_type', 'non_key_attributes'))).toEqual(expect.arrayContaining([
      { name: 'hr_list', hash_key: 'hr_pk', range_key: 'hr_sk', projection_type: 'ALL', non_key_attributes: undefined },
      { name: 'by_person', hash_key: 'person_pk', range_key: 'person_sk', projection_type: 'ALL', non_key_attributes: undefined },
      { name: 'by_day', hash_key: 'day_pk', range_key: 'day_sk', projection_type: 'KEYS_ONLY', non_key_attributes: undefined },
    ]));
    expect(nested(table, 'global_secondary_index').length).toBe(3);
    expect(pick(block(table, 'ttl'), 'attribute_name', 'enabled')).toEqual({ attribute_name: 'expires_at', enabled: 'true' });
    const backup = pick(block(table, 'point_in_time_recovery'), 'enabled', 'recovery_period_in_days');
    expect([backup['enabled'], backup['recovery_period_in_days'] ?? '35'], '35 days of backup').toEqual(['true', '35']);
    expect(pick(block(table, 'server_side_encryption'), 'enabled', 'kms_key_arn')).toEqual({ enabled: 'true', kms_key_arn: 'module.kms_pii.key_arn' });
    expect(pick(block(table, 'lifecycle'), 'prevent_destroy')).toEqual({ prevent_destroy: 'true' });

    // The feed: new MAIL# rows only, one at a time, with its failures in the queue.
    const feed = one('aws_lambda_event_source_mapping', 'help_desk_mail').body;
    expect(pick(feed, 'event_source_arn', 'function_name', 'function_response_types', 'parallelization_factor')).toEqual({
      event_source_arn: 'aws_dynamodb_table.help_desk.stream_arn', function_name: 'aws_lambda_function.help_desk_hr.arn', function_response_types: '["ReportBatchItemFailures"]', parallelization_factor: expect.stringMatching(/^1$/),
    });
    expect(Number(attributes(feed).get('maximum_retry_attempts')), 'a set number of tries').toBeGreaterThanOrEqual(1);
    const filters = nested(block(feed, 'filter_criteria'), 'filter');
    expect(filters.length, 'one filter').toBe(1);
    expect((attributes(filters[0]!).get('pattern') ?? '').replace(/["\s]/g, '').replace(/:/g, '=').replace(/,(?=[}\]])/g, '').replace(/}(?=\w)/g, '},').replace(/](?=\w)/g, '],')).toBe('jsonencode({eventName=[INSERT],dynamodb={Keys={sk={S=[{prefix=MAIL#}]}}}})');
    expect(pick(block(block(feed, 'destination_config'), 'on_failure'), 'destination_arn')).toEqual({ destination_arn: 'aws_sqs_queue.help_desk_failed.arn' });
    const feeds = resourcesOf('infra', 'aws_lambda_event_source_mapping').filter((b) => /help_desk/.test(b.body));
    expect(feeds.length, 'one link from the feed').toBe(1);

    const retry = one('aws_lambda_function_event_invoke_config', 'help_desk_hr').body;
    expect(pick(retry, 'function_name')).toEqual({ function_name: 'aws_lambda_function.help_desk_hr.function_name' });
    expect(pick(block(block(retry, 'destination_config'), 'on_failure'), 'destination')).toEqual({ destination: 'aws_sqs_queue.help_desk_failed.arn' });
    expect(pick(one('aws_sqs_queue', 'help_desk_failed').body, 'message_retention_seconds'), 'failures are kept 14 days').toEqual({ message_retention_seconds: '1209600' });

    // person.left on the existing bus, and the timer at 07:10 in South Africa.
    const rules = resourcesOf('infra', 'aws_cloudwatch_event_rule').map((b) => ({ label: b.labels[1]!, a: attributes(b.body) }));
    const targets = resourcesOf('infra', 'aws_cloudwatch_event_target').map((b) => attributes(b.body)).filter((a) => a.get('arn') === 'aws_lambda_function.help_desk_hr.arn');
    const mine = targets.map((a) => ({ target: a, rule: rules.find((r) => a.get('rule') === `aws_cloudwatch_event_rule.${r.label}.name`)! }));
    expect(mine.length, 'two things start helpDeskHr by themselves').toBe(2);
    const timer = mine.find((m) => m.rule.a.has('schedule_expression'))!;
    const left = mine.find((m) => m.rule.a.has('event_pattern'))!;
    expect(timer.rule.a.get('schedule_expression')).toBe('"cron(105**?*)"');
    expect((left.rule.a.get('event_pattern') ?? '').replace(/"/g, '').replace(/,(?=[}\]])/g, '')).toMatch(/^jsonencode\(\{source=\[naleko\.people\],?detail-type=\[person\.left\]\}\)$/);
    for (const a of [left.rule.a, left.target]) expect(a.get('event_bus_name')).toMatch(/^aws_cloudwatch_event_bus\.naleko_onboarding\.(name|arn)$/);
    expect([timer, left].map((m) => m.rule.a.get('state')?.replace(/"/g, '') ?? 'ENABLED'), 'both are on').toEqual(['ENABLED', 'ENABLED']);
    const starts = resourcesOf('infra', 'aws_lambda_permission').map((b) => attributes(b.body)).filter((a) => /aws_lambda_function\.help_desk_/.test(a.get('function_name') ?? '')).map((a) => `${/help_desk_\w+/.exec(a.get('function_name')!)![0]} ${a.get('principal')} ${a.get('source_arn')}`).sort();
    const API = '"apigateway.amazonaws.com" "${aws_apigatewayv2_api.employees_api.execution_arn}/*/*"';
    expect(starts, 'who may start the functions').toEqual([
      `help_desk_hr ${API}`, `help_desk_hr "events.amazonaws.com" aws_cloudwatch_event_rule.${left.rule.label}.arn`, `help_desk_hr "events.amazonaws.com" aws_cloudwatch_event_rule.${timer.rule.label}.arn`, `help_desk_me ${API}`, `help_desk_reader ${API}`,
    ].sort());

    const SIZE = { helpDeskMe: ['512', '15'], helpDeskHr: ['512', '29'], helpDeskReader: ['1769', '29'] } as const;
    const VALUE: Record<string, RegExp> = {
      HELP_DESK_TABLE: /^aws_dynamodb_table\.help_desk\.name$/, CORE_PEOPLE_TABLE: /^aws_dynamodb_table\.core_people\.name$/, TENANTS_TABLE: /^aws_dynamodb_table\.tenants\.name$/,
      UPLOAD_BUCKET: /^(local\.document_uploads_bucket|aws_s3_bucket\.document_uploads\.(id|bucket))$/, LEGACY_TENANT_ID: /^var\.legacy_tenant_id$/, COGNITO_POOL_ID: /^aws_cognito_user_pool\.naleko_dev\.id$/,
      POSTMARK_API_TOKEN: /^data\.aws_ssm_parameter\.postmark_token\.value$/, POSTMARK_SENDER_EMAIL: /^\S+$/, HELP_DESK_EMAIL_MODE: /^var\.help_desk_email_mode$/, HELP_DESK_TEST_EMAIL: /^var\.\w+$/,
    };
    for (const [fn, [memory, time]] of Object.entries(SIZE)) {
      const label = fn.replace('helpDesk', 'help_desk_').toLowerCase();
      const f = one('aws_lambda_function', label).body;
      expect.soft(pick(f, 'function_name', 'role', 'memory_size', 'timeout'), fn).toEqual({ function_name: fn, role: `aws_iam_role.${label}.arn`, memory_size: memory, timeout: time });
      expect.soft(nested(f, 'tracing_config').map((b) => attributes(b).get('mode')).filter((m) => m !== '"PassThrough"'), `${fn}: tracing off`).toEqual([]);
      const vars = envOf(block(f, 'environment'));
      expect.soft(Object.keys(vars).sort(), `${fn}: its settings`).toEqual(Object.keys(ENV[fn as keyof typeof ENV]).sort());
      for (const [k, v] of Object.entries(vars)) expect.soft(v, `${fn} ${k}`).toMatch(VALUE[k] ?? /^$/);
      expect.soft(pick(one('aws_cloudwatch_log_group', label).body, 'name', 'retention_in_days'), `${fn}: 30 days of log`).toEqual({ name: `/aws/lambda/${fn}`, retention_in_days: '30' });
      const alarms = resourcesOf('infra', 'aws_cloudwatch_metric_alarm').filter((b) => b.body.includes(`aws_lambda_function.${label}.function_name`) || new RegExp(`FunctionName\\s*=\\s*"${fn}"`).test(b.body));
      expect.soft(alarms.map((b) => pick(b.body, 'namespace', 'metric_name', 'statistic', 'threshold', 'comparison_operator', 'alarm_actions')), `${fn}: one alarm on its errors`).toEqual([
        { namespace: 'AWS/Lambda', metric_name: 'Errors', statistic: 'Sum', threshold: '0', comparison_operator: 'GreaterThanThreshold', alarm_actions: 'module.alarms[*].sns_topic_arn' },
      ]);
    }
    const mode = blocks(tfFiles(join(REPO, 'infra')), 'variable').find((b) => b.labels[0] === 'help_desk_email_mode');
    expect(attributes(mode?.body ?? '').get('default'), 'emails go to the test address until Iggie says otherwise').toBe('"TEST_ADDRESS"');

    // The file store: the two new rules, each with both actions, in the one list of rules that store has; the four older ones as they were.
    const configs = bucketConfigs();
    expect(configs.map((c) => `${c.stack}/${c.label}`), 'one list of rules for the store').toEqual(['infra/document_uploads']);
    const plain = configs[0]!.rules.map((r) => ({ id: r.id, on: r.status, prefix: r.prefix, tags: r.tags, days: r.expirationDays, oldCopies: r.noncurrentDays, marker: r.expiredDeleteMarker, other: [...r.other, ...(r.transitions ? ['transition'] : []), ...(r.ruleLevelPrefix ? ['old shape'] : [])] }));
    const rule = (id: string, prefix: string, tags: string[], days: number | undefined, oldCopies: number | undefined, marker = false) => ({ id, on: 'Enabled', prefix, tags, days, oldCopies, marker, other: [] });
    expect(plain.filter((r) => (r.prefix ?? '').startsWith('help-desk')), 'the two new rules').toEqual([rule('help-desk-incoming', 'help-desk-incoming/', [], 1, 1), rule('help-desk-unused', 'help-desk/', ['helpdesk=unused'], 1, 1)]);
    expect(plain.filter((r) => (r.prefix ?? '').startsWith('person-requests/')), 'the four older rules').toEqual([
      rule('proof-unused', 'person-requests/', ['proof=unused'], 1, undefined), rule('proof-closed', 'person-requests/', ['proof=closed'], 30, undefined),
      rule('proof-five-years', 'person-requests/', [], 1825, undefined), rule('proof-old-copies', 'person-requests/', [], undefined, 30, true),
    ]);
    expect(plain.filter((r) => !r.prefix), 'no rule for the whole store').toEqual([]);
    const rows = STACKS.flatMap((s) => resourcesOf(s, 'aws_dynamodb_table_item')).filter((b) => /help_desk/.test(b.body)).map((b) => b.labels[1]);
    expect(rows, 'no table row from Terraform').toEqual([]);
  });

  test('AC-13 Faults and quiet work: a failed read makes the function itself fail, with one log line that holds the error and the call and no content; an event it does not know fails too; its own three events end well', async () => {
    once();
    const SECRET = 'MARK-OF-A secret words';
    const fail = (op: string, table: 'help_desk' | 'core_people' | undefined, has: string) => ({ fail: { op, ...(table ? { table } : {}), has, secret: SECRET } });
    const limited = { put: { help_desk: question(A, 'q-s', { limit: ['hr-a'] }) } };
    const FAULTS: [string, Call, Step][] = [
      ['the caller\'s sign-in', TODAY, step(TODAY, CALLERS.emp, {}, fail('Query', 'core_people', 'by_signin'))],
      ['the caller\'s record', TODAY, step(TODAY, CALLERS.emp, {}, fail('Query', 'core_people', '#PERSON#'))],
      ['open or closed', TODAY, step(TODAY, CALLERS.emp, {}, fail('GetItem', 'help_desk', 'OPEN#ACTIVE'))],
      ['an item', ITEM[0]!, step(ITEM[0]!, CALLERS.emp, {}, fail('GetItem', 'help_desk', 'ITEM#i-1'))],
      ['a question, for its asker', ASKER[0]!, step(ASKER[0]!, CALLERS.emp, {}, fail('GetItem', 'help_desk', '#Q#q-1'))],
      ['a question, for HR', READ_ONE, step(READ_ONE, HR, {}, fail('GetItem', 'help_desk', '#Q#q-1'))],
      ['the topics, for someone named', READ_ONE, step(READ_ONE, CALLERS.named, {}, fail('GetItem', 'help_desk', 'TOPICS#ACTIVE'))],
      ['the topics, for the list', callOf('GET', '/hr/questions'), step(callOf('GET', '/hr/questions'), CALLERS.named, {}, fail('GetItem', 'help_desk', 'TOPICS#ACTIVE'))],
      ['an HR person\'s own record', READ_ONE, step(READ_ONE, HR, {}, fail('Query', 'core_people', 'by_signin'))],
      ['the sign-in list, for a stuck question', LIMIT, step(LIMIT, CALLERS.admin, { id: 'q-s' }, { ...limited, ...fail('ListUsersInGroup', undefined, '') })],
      ['someone on the limit', LIMIT, step(LIMIT, CALLERS.admin, { id: 'q-s' }, { ...limited, ...fail('Query', 'core_people', 'PERSON#hr-a') })],
      ['an upload', callOf('POST', '/uploads/{id}/check'), step(callOf('POST', '/uploads/{id}/check'), CALLERS.emp, {}, fail('GetItem', 'help_desk', 'UP#up-1'))],
    ];
    const failed = run(FAULTS.map((f) => f[2]));
    FAULTS.forEach(([what, c], i) => {
      const r = failed[i]!;
      expect.soft(r.threw?.name, `${what}: the function itself fails (it answered ${JSON.stringify(r.value ?? null)})`).toBe('InternalServerError');
      expect.soft(r.lines.length, `${what}: one log line`).toBe(1);
      const line = r.lines[0]?.text ?? '';
      expect.soft([line.includes('InternalServerError'), line.includes(c.path)], `${what}: the line names the error and the call: ${line.slice(0, 200)}`).toEqual([true, true]);
      expect.soft(/MARK-OF|secret|q-1|q-s|sub-|emp-a|hr-a|TENANT#/.test(line), `${what}: no content in it: ${line.slice(0, 200)}`).toBe(false);
    });
    // Named, with the groups or the stand-ins unreadable: a fault as well, never "nobody is named".
    const viaGroup = topics(A, { pay: [byGroup('g-1', at('mon'))] });
    const more = run([
      step(READ_ONE, CALLERS.named, {}, { put: { help_desk: [...viaGroup, ...groups(A, { 'g-1': [{ person_id: 'named-a', since: at('mon') }] })] }, ...fail('GetItem', 'help_desk', 'GROUPS#ACTIVE') }),
      step(READ_ONE, CALLERS.named, {}, { put: { help_desk: [...topics(A, { pay: [byName('other-a', at('mon'))] }), ...standIns(A, [{ away_id: 'other-a', person_id: 'named-a', from: '2027-01-04', to: '2027-01-09', since: at('mon') }])] }, ...fail('GetItem', 'help_desk', 'STAND_INS#ACTIVE') }),
    ]);
    expect(more.map((r) => r.threw?.name), 'groups, stand-ins').toEqual(['InternalServerError', 'InternalServerError']);

    const bus = (type: string, source = 'naleko.people') => ({ version: '0', id: 'e-1', source, 'detail-type': type, detail: { tenant_id: A, person_id: 'leaver-a' } });
    const feed = { Records: [{ eventID: '1', eventName: 'INSERT', eventSource: 'aws:dynamodb', dynamodb: { Keys: { pk: { S: `TENANT#${A}#MAIL` }, sk: { S: 'MAIL#x-gone' } }, SequenceNumber: '1' } }] };
    const timer = { version: '0', id: 'e-2', source: 'aws.events', 'detail-type': 'Scheduled Event', detail: {} };
    const UNKNOWN: [string, unknown][] = [
      ['nothing', {}], ['no event', null], ['an empty batch', { Records: [] }], ['a file event', { Records: [{ eventSource: 'aws:s3', s3: {} }] }], ['a queue message', { Records: [{ eventSource: 'aws:sqs', body: '{}' }] }],
      ['another event of the people line', bus('person.joined')], ['person.left from someone else', bus('person.left', 'naleko.recruitment')], ['a timer look-alike', { ...timer, source: 'naleko.people' }],
    ];
    const unknown = run([...UNKNOWN.map(([, event]): Step => ({ fn: 'helpDeskHr', event })), ...(['helpDeskMe', 'helpDeskReader'] as const).flatMap((fn): Step[] => [feed, bus('person.left'), timer, {}].map((event) => ({ fn, event })))]);
    expect(unknown.map((r) => r.threw !== undefined), 'each of these makes the function fail').toEqual(unknown.map(() => true));
    const known = run([feed, bus('person.left'), timer].map((event): Step => ({ fn: 'helpDeskHr', event })));
    expect(known.map((r) => r.threw), 'the feed, person.left and the timer end well').toEqual([undefined, undefined, undefined]);
    expect(Array.isArray(known[0]!.value?.batchItemFailures), 'the feed answers which rows failed').toBe(true);
    always([...failed.map((r) => ({ ...r, calls: [] })), ...known]);
  });

  test("AC-15 A colleague cannot open my question: on the four asker calls anyone but the asker gets the 404 of a missing question; only the maker may have an upload checked", async () => {
    once();
    const others = [CALLERS.emp2, CALLERS.manager, HR, CALLERS.admin, CALLERS.hrAdmin, CALLERS.named, CALLERS.handed, CALLERS.guest];
    const results = run(ASKER.flatMap((c) => [step(c, CALLERS.emp2, { id: 'q-none' }), step(c, CALLERS.emp), ...others.map((by) => step(c, by))]));
    const width = others.length + 2;
    ASKER.forEach((c, i) => {
      const [none, asker, ...rest] = results.slice(i * width, (i + 1) * width);
      expect.soft([statusOf(none!), bodyOf(none!)], `${c.key}: a missing question`).toEqual([404, NO_ROW]);
      expect.soft(verdict(asker!), `${c.key}: the asker`).toBe('allowed');
      rest.forEach((r, n) => expect.soft(r.value, say(c, others[n]!)).toEqual(none!.value));
    });
    always(results);
    const check = callOf('POST', '/uploads/{id}/check');
    const up = run([step(check, CALLERS.emp2, { id: 'up-none' }), step(check, CALLERS.emp), ...[...others, CALLERS.noRecord, CALLERS.hrB].map((by) => step(check, by, { id: ONLY_A.upload }))]);
    expect([statusOf(up[0]!), bodyOf(up[0]!), verdict(up[1]!)]).toEqual([404, NO_ROW, 'allowed']);
    up.slice(2).forEach((r) => expect.soft(r.value, 'someone else\'s upload').toEqual(up[0]!.value));
    always(up);
  });

  test('AC-16 Who may see an item: published, and for all, for exactly their department, or for HR when they are HR; anything else is the 404 of a missing item', async () => {
    once();
    const emp = CALLERS.emp;
    const noDepartment = (department: string | null) => ({ put: { core_people: [person(A, { id: 'emp-a', sub: emp.sub, department })] } });
    const EACH: [string, Caller, string, string, Partial<Step>?][] = [
      ['for all', emp, 'i-1', 'allowed'], ['for their department', emp, 'i-own', 'allowed'], ['for HR, by HR', HR, 'i-hr', 'allowed'], ['for their department, by HR', HR, 'i-own', 'allowed'],
      ['a draft', emp, 'i-draft', '404'], ['taken off', emp, 'i-off', '404'], ['a state it does not know', emp, 'i-oddstate', '404'], ['a draft, by HR', HR, 'i-draft', '404'],
      ['another department', emp, 'i-other', '404'], ['another department, by HR', HR, 'i-other', '404'], ['their department in other letters', emp, 'i-near', '404'],
      ['HR only', emp, 'i-hr', '404'], ['HR only, by a manager', CALLERS.manager, 'i-hr', '404'], ['HR only, by an Administrator', CALLERS.admin, 'i-hr', '404'],
      ['an audience it does not know', emp, 'i-odd', '404'], ['no audience', emp, 'i-noaudience', '404'], ['an audience it does not know, by HR', HR, 'i-odd', '404'],
      ['a department item, by someone with none', emp, 'i-own', '404', noDepartment(null)], ['a department item, by someone with an empty one', emp, 'i-own', '404', noDepartment('')],
      ['an item with no department named, by someone with none', emp, 'i-nodept', '404', noDepartment(null)], ['for all, by someone with no department', emp, 'i-1', 'allowed', noDepartment(null)],
      ['an empty department on both sides', emp, 'i-empty', '404', { put: { core_people: [person(A, { id: 'emp-a', sub: emp.sub, department: '' })], help_desk: item(A, 'i-empty', 'PUBLISHED', { kind: 'department', department: '' } as Audience) } }],
      ['missing', emp, 'i-none', '404'],
    ];
    const results = judge(ITEM.flatMap((c) => EACH.map(([what, by, id, want, more]): Case => [`${c.key}: ${what}`, step(c, by, { id }, more), want])));
    const refused = results.filter((r) => statusOf(r) === 404).map((r) => r.value);
    for (const r of refused) expect(r, 'the same answer each time').toEqual(refused[0]);
    expect(bodyOf({ value: refused[0], calls: [], lines: [] })).toEqual(NO_ROW);
  });

  test('AC-14 (before merge) The seed makes company F so that the dev test can pass: help desk on, closed to staff, three logins, one employee record and one question; a second run changes nothing', async () => {
    once();
    const first = runSeed();
    expect(first.code, `the seed runs (${first.stderr.slice(-600)})`).toBe(0);
    const second = runSeed(first.world);
    expect(second.code, 'and runs again').toBe(0);
    const rows = rowsOf(first, DEV.tenant);
    expect(rowsOf(second, DEV.tenant), 'the second run leaves the same rows').toEqual(rows);
    const subs = Object.fromEntries(['hr-help', 'admin-help', 'employee-help'].map((role) => [role, subOf(role)]));
    expect(rows.tenants.filter((r) => r.pk.startsWith('USER#')).map((r) => r.pk).sort(), 'its three logins and nobody else').toEqual(Object.values(subs).map((s) => `USER#${s}`).sort());
    const card = rows.tenants.find((r) => r.sk === 'PROFILE')!;
    expect([card['name'], card['status'], (card['modules'] as string[]).includes('help_desk')]).toEqual([DEV.name, 'ACTIVE', true]);

    // The dev test's own calls, sent to the real functions with exactly the rows the seed made.
    const f = (role: string, group: string): Caller => ({ name: role, sub: String(subs[role]), tenant: DEV.tenant, groups: [group] });
    const put = { put: rows };
    judge([
      ['HR reads the settings', step(callOf('GET', '/settings'), f('hr-help', 'hr_staff'), {}, put), 'allowed'],
      ['HR reads the question', step(READ_ONE, f('hr-help', 'hr_staff'), { id: DEV.question }, put), 'allowed'],
      ['the Administrator reads one setting', step(callOf('GET', '/settings/{type}'), f('admin-help', 'admin'), {}, put), 'allowed'],
      ['an employee, while it is closed', step(callOf('GET', '/home'), f('employee-help', 'employee'), {}, put), '403 NOT_OPEN'],
      ['an upload that does not exist', step(callOf('POST', '/uploads/{id}/check'), f('employee-help', 'employee'), { id: 'up-0458-none' }, put), '404'],
    ]);
    const loaded = runLoader();
    expect(['E2E_HR_HELP', 'E2E_ADMIN_HELP', 'E2E_EMP_HELP'].map((p) => loaded.env[`${p}_EMAIL`]), 'the logins reach the dev test').toEqual(['hr-help', 'admin-help', 'employee-help'].map(login));
  });
});

test('AC-14 On the test system: the three functions reach their tables with the real key and roles, company B is refused, and AWS itself refuses what the roles leave out @pepla-dev', async ({ page }, testInfo) => {
  test.skip(!ON_DEV || testInfo.project.name !== 'desktop-1280', 'Runs on pepla-dev, once.');
  test.setTimeout(240_000);
  const { api, clientId, region } = devEnv();
  const tokenOf = async (prefix: string): Promise<string> => {
    const [USERNAME, PASSWORD] = [process.env[`${prefix}_EMAIL`], process.env[`${prefix}_PASSWORD`]];
    expect(Boolean(USERNAME && PASSWORD), `${prefix} is loaded`).toBe(true);
    const r = await page.request.post(`https://cognito-idp.${region}.amazonaws.com/`, {
      headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'AWSCognitoIdentityProviderService.InitiateAuth' },
      data: JSON.stringify({ AuthFlow: 'USER_PASSWORD_AUTH', ClientId: clientId, AuthParameters: { USERNAME, PASSWORD } }),
    });
    expect(r.status(), `${prefix} signs in`).toBe(200);
    return ((await r.json()) as any).AuthenticationResult.IdToken as string;
  };
  const send = async (token: string, method: string, path: string, data?: unknown) => {
    const r = await page.request.fetch(`${api}/v1/help-desk${path}`, { method, headers: { Authorization: `Bearer ${token}` }, ...(data === undefined ? {} : { data }) });
    const text = await r.text();
    let body: any = null; try { body = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status(), body };
  };
  const REFUSED = [401, 403, 404, 500, 502, 503, 504];
  const hrF = await tokenOf('E2E_HR_HELP');
  const adminF = await tokenOf('E2E_ADMIN_HELP');
  const empF = await tokenOf('E2E_EMP_HELP');

  // a) and b) The company, the sign-in, the record, the settings and the question are read with the real key.
  for (const [what, token, path] of [['HR reads the settings', hrF, '/settings'], ['HR reads the question', hrF, `/hr/questions/${DEV.question}`], ['the Administrator reads one setting', adminF, '/settings/topics']] as const) {
    const r = await send(token, 'GET', path);
    expect.soft(REFUSED.includes(r.status), `a) ${what}: ${r.status} ${JSON.stringify(r.body)}`).toBe(false);
  }
  const home = await send(empF, 'GET', '/home');
  expect.soft([home.status, home.body], 'b) an employee, while it is closed').toEqual([403, { error: 'NOT_OPEN' }]);
  // c) The file reader reads its table.
  const check = await send(empF, 'POST', '/uploads/up-0458-none/check', {});
  expect.soft([check.status, check.body], 'c) an upload that does not exist').toEqual([404, NO_ROW]);
  // d) HR of company B, where the help desk is off (NH-617: company A has it on).
  const hrB = await send(await tokenOf('E2E_HR_B'), 'GET', `/hr/questions/${DEV.question}`);
  expect.soft([hrB.status, hrB.body], "d) company B's HR").toEqual([403, { error: 'Forbidden' }]);

  // e) AWS's own rule checker, with the live roles. It asks for a verdict; it reads no table.
  const ACCOUNT = '424556617428';
  const table = (name: string) => `arn:aws:dynamodb:${region}:${ACCOUNT}:table/naleko-people-dev-${name}`;
  const verdictOf = (fn: string, action: string, resource: string, has: Record<string, string | string[]>): string => {
    const context = Object.entries(has).map(([k, v]) => ({ ContextKeyName: k, ContextKeyValues: Array.isArray(v) ? v : [v], ContextKeyType: Array.isArray(v) ? 'stringList' : 'string' }));
    const r = spawnSync('aws', ['iam', 'simulate-principal-policy', '--policy-source-arn', `arn:aws:iam::${ACCOUNT}:role/naleko/naleko-${fn}-role`, '--action-names', action, '--resource-arns', resource, '--context-entries', JSON.stringify(context), '--output', 'json'], { encoding: 'utf8', timeout: 60_000 });
    if (r.status !== 0) return `no verdict: ${(r.stderr ?? '').trim().slice(0, 300)}`;
    return JSON.parse(r.stdout).EvaluationResults[0].EvalDecision === 'allowed' ? 'yes' : 'no';
  };
  const KEYS = 'dynamodb:LeadingKeys';
  const FIELDS = 'dynamodb:Attributes';
  const SELECT = 'dynamodb:Select';
  const T = `TENANT#${DEV.tenant}#`;
  const me = [`${T}PERSON#${DEV.person.id}`];
  const some = ['pk', 'sk', 'first_name', 'status'];
  const one = 'SPECIFIC_ATTRIBUTES';
  const asked: [string, string, string, string, Record<string, string | string[]>, string][] = [
    ['the reader on a question', 'helpDeskReader', 'dynamodb:GetItem', table('help-desk'), { [KEYS]: [`${T}Q#q-1`] }, 'no'],
    ['the reader on an upload', 'helpDeskReader', 'dynamodb:GetItem', table('help-desk'), { [KEYS]: [`${T}UPLOADS`] }, 'yes'],
    ["helpDeskMe on HR's notes", 'helpDeskMe', 'dynamodb:Query', table('help-desk'), { [KEYS]: [`${T}QHR#q-1`] }, 'no'],
    ['helpDeskMe on a question', 'helpDeskMe', 'dynamodb:Query', table('help-desk'), { [KEYS]: [`${T}Q#q-1`] }, 'yes'],
    ['helpDeskMe on the day index', 'helpDeskMe', 'dynamodb:Query', `${table('help-desk')}/index/by_day`, { [KEYS]: ['DAY#2027-01-05'] }, 'no'],
    ['helpDeskHr on the day index', 'helpDeskHr', 'dynamodb:Query', `${table('help-desk')}/index/by_day`, { [KEYS]: ['DAY#2027-01-05'] }, 'yes'],
    ...(['helpDeskMe', 'helpDeskHr'] as const).flatMap((fn): typeof asked => [
      [`${fn}: a record, as the code reads it`, fn, 'dynamodb:Query', table('core-people'), { [KEYS]: me, [FIELDS]: some, [SELECT]: one }, 'yes'],
      [`${fn}: a record with the bank account`, fn, 'dynamodb:Query', table('core-people'), { [KEYS]: me, [FIELDS]: [...some, 'bank_account'], [SELECT]: one }, 'no'],
      [`${fn}: a record with no Select`, fn, 'dynamodb:Query', table('core-people'), { [KEYS]: me, [FIELDS]: some }, 'no'],
      [`${fn}: a record with every field`, fn, 'dynamodb:Query', table('core-people'), { [KEYS]: me, [FIELDS]: some, [SELECT]: 'ALL_ATTRIBUTES' }, 'no'],
      [`${fn}: a record read as one row`, fn, 'dynamodb:GetItem', table('core-people'), { [KEYS]: me, [FIELDS]: some }, 'no'],
    ]),
  ];
  expect(Object.fromEntries(asked.map(([what, fn, action, resource, has]) => [what, verdictOf(fn, action, resource, has)])), 'e) what AWS says of the live roles').toEqual(Object.fromEntries(asked.map((a) => [a[0], a[5]])));
});

// ---------------------------------------------------------------- small readers

/** The code files of the help desk: its three functions and its shared folder. */
function helpDeskFiles(): string[] {
  const under = (dir: string): string[] => (existsSync(join(REPO, dir)) ? readdirSync(join(REPO, dir), { withFileTypes: true }).flatMap((e) => (e.name === 'node_modules' ? [] : e.isDirectory() ? under(`${dir}/${e.name}`) : /\.(mjs|js|cjs|ts)$/.test(e.name) && !/\.(test|spec)\./.test(e.name) ? [`${dir}/${e.name}`] : [])) : []);
  const files = ['lambda/helpDeskMe', 'lambda/helpDeskHr', 'lambda/helpDeskReader', 'lambda/shared/help-desk'].flatMap(under);
  expect(files.length, 'the help desk has its code').toBeGreaterThanOrEqual(6);
  return files;
}
const noComments = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
/** The names and values in `environment { variables = { ... } }`. */
function envOf(environment: string): Record<string, string> {
  const inside = /variables\s*=\s*\{([\s\S]*)\}/.exec(stripComments(environment))?.[1] ?? '';
  return Object.fromEntries([...inside.matchAll(/^\s*"?([A-Z_]+)"?\s*=\s*(.+?)\s*,?\s*$/gm)].map((m) => [m[1]!, m[2]!]));
}
/** The keys a run sent that do not belong to the company of the token. */
function strayKeys(results: Result[], tenant: string): string[] {
  const bad: string[] = [];
  for (const r of results) for (const c of r.calls) for (const k of keysOf(c)) {
    if (k.field === 'sk' || k.field.endsWith('_sk') || k.field === 'user_sub' || k.field === 'list_key') continue;
    const ok = k.field === 'day_pk' ? /^DAY#\d{4}-\d\d-\d\d$/.test(k.value)
      : k.field === 'tenant_id' ? k.value === tenant
        : k.table === ENV.helpDeskMe['TENANTS_TABLE'] ? k.value === `TENANT#${tenant}` || k.value.startsWith('USER#')
          : k.value.startsWith(`TENANT#${tenant}#`);
    if (!ok) bad.push(`${c.op} ${k.table}${k.index ? `/${k.index}` : ''} ${k.field} = ${k.value}`);
  }
  return bad;
}
