import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { load as readYaml } from 'js-yaml';
import { ON_DEV, expect, test } from './support/fixtures';
import { REPO, attributes, blocks } from './support/infra-harness';
import { devEmployeesApi } from './support/nh-411/company-name';
import { nested } from './support/nh-435/terraform';
import { baseCommit, changedFiles } from './support/rec-06.2/terraform';
import { STACKS, filesOf, policyLines, resourcesOf, settingsOf } from './support/rec-04/iam';
import { LINES, bare, nh527Landing } from './support/nh-527/older';
import {
  A, B, DAYS_30, LATER, LATEST, NOW, REGISTER, REMOVE, SIGNED_IN, answerOf, ask, at, bodyOf, bongani, hashOf, iso, person, phone, register, remove, sipho, start, statusOf, subOf, withClaims, zodwa,
  type Person, type Result, type Step, type StoredRow,
} from './support/nh-527/world';

/**
 * NH-527 (PH-07, red): the server remembers each signed-in phone for alerts. Spec onboarding-cards/specs/NH-527.md; what these tests pin beyond it is
 * in cards/nh-527.md (T-527.n). AC-1 to AC-12 run the real myPhones in a plain Node process on a stand-in AWS (support/nh-527) that refuses what the
 * function's own role would refuse; AC-13 to AC-15 read the Terraform, the API description and the permission check. They run once, at 1280, before
 * merge, with no browser. AC-16 is the one test on the test system. Nothing here reaches Apple.
 */
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs the function or reads files.');
const FORBIDDEN = [403, { error: 'Forbidden' }];
const PAUSED = [403, { error: 'Company paused' }];
const NEWER = [409, { error: 'NEWER_SIGN_IN' }];
const BROKE = [500, { error: 'Something went wrong' }];
const field = (name: string) => [400, { error: 'INVALID_FIELD', field: name }];

/** Everything a request held that may never be in a log line or an answer. */
function secretsOf(s: Step): string[] {
  const c = s.event['requestContext']?.authorizer?.jwt?.claims ?? {};
  const out = ['sub', 'email', 'user_id', 'given_name', 'cognito:username'].map((k) => c[k]).filter((v) => typeof v === 'string' && v.length > 5) as string[];
  const text = s.event['isBase64Encoded'] ? Buffer.from(String(s.event['body'] ?? ''), 'base64').toString('utf8') : String(s.event['body'] ?? '');
  let token: unknown;
  try { token = JSON.parse(text)?.token; } catch { /* not JSON */ }
  for (const t of [token].flat()) {
    const v = String(t ?? '').trim();
    if (v.length < 16) continue;
    for (const whole of [v, hashOf(v)]) for (let i = 0; i + 6 <= whole.length; i++) out.push(whole.slice(i, i + 6)); // any six in a row count: a shortened one, wherever it is cut
  }
  return [...out, 'PLANTED-SECRET', '@nh527.example', 'PHONE#'];
}
/** What holds for every call, whatever it answers. */
function always(steps: Step[], results: Result[]): void {
  const bad: string[] = [];
  results.forEach((r, i) => {
    const s = steps[i]!;
    const what = `step ${i + 1} (${s.event['routeKey']}, ${statusOf(r)})`;
    if (r.threw) { bad.push(`${what}: threw ${r.threw.name}: ${r.threw.message.slice(0, 200)}`); return; }
    const status = r.value?.statusCode ?? 0;
    const cache = Object.entries(r.value?.headers ?? {}).filter(([k]) => k.toLowerCase() === 'cache-control').map(([, v]) => v);
    if (cache.join('|') !== 'private, no-store') bad.push(`${what}: Cache-Control is "${cache.join('|')}"`);
    const reached = r.calls.length > 0;
    if (reached !== [200, 409, 500].includes(status)) bad.push(`${what}: ${r.calls.length} AWS calls`);
    if (r.calls.length > 1) bad.push(`${what}: more than one AWS call: ${r.calls.map((c) => c.op).join(', ')}`);
    for (const c of r.calls) {
      const want = s.event['routeKey'] === REGISTER ? 'PutItem' : 'DeleteItem';
      if (c.service !== 'dynamodb' || c.op !== want) bad.push(`${what}: called ${c.service} ${c.op}`);
      if (c.error === 'AccessDeniedException' && !s.fail) bad.push(`${what}: the role refuses this ${c.op}`);
      for (const k of ['ReturnValues', 'ReturnValuesOnConditionCheckFailure']) if ((c.input[k] ?? 'NONE') !== 'NONE') bad.push(`${what}: asks AWS for the old row (${k})`);
    }
    const secrets = secretsOf(s);
    for (const [where, text] of [['the answer', `${JSON.stringify(r.value?.headers ?? {})} ${r.value?.body ?? ''}`], ...r.lines.map((l) => ['a log line', l])] as [string, string][]) {
      const closed = text.toLowerCase().replace(/[^0-9a-z]+/g, ''); // and one written with spaces or dashes in it
      for (const x of secrets) if (text.toLowerCase().includes(x.toLowerCase()) || closed.includes(x.toLowerCase())) bad.push(`${what}: ${where} holds "${x}": ${text.slice(0, 200)}`);
    }
    // One line for a call that reached the table, none for a refused one; the pause check writes its own (shared/paused.mjs).
    const paused = r.value?.body?.includes('Company paused') === true;
    if (r.lines.length !== (reached || paused ? 1 : 0)) bad.push(`${what}: ${r.lines.length} log lines: ${r.lines.join(' / ').slice(0, 300)}`);
    if (!reached && r.lines.some((l) => l.includes('my_phones'))) bad.push(`${what}: a my_phones line for a refused call`);
  });
  expect([...new Set(bad)], 'what holds for every call').toEqual([]);
}
function play(steps: Step[]): Result[] {
  const { load, results } = start(steps);
  expect(load, 'the function starts').toBeNull();
  always(steps, results);
  return results;
}
/** Runs a table of cases [what it is, the step, the answer], each on its own row of the report. */
function judge(cases: [string, Step, unknown[]][]): Result[] {
  const results = play(cases.map((c) => c[1]));
  expect(cases.map(([name], i) => [name, ...answerOf(results[i]!)])).toEqual(cases.map(([name, , want]) => [name, ...want]));
  return results;
}
const rowsNow = (rs: Result[]): StoredRow[] => rs.at(-1)!.rows;
const text = (row: StoredRow | undefined, name: string) => (row?.[name] as { S?: string } | undefined)?.S;
const same = (a: Result, b: Result, what: string) => expect(b.rows, what).toEqual(a.rows);
const personKey = (tenant: string, p: Person) => `TENANT#${tenant}#SIGNIN#${subOf(p)}`;
/** The row of spec section 4, as AWS stores it. */
const rowOf = (tenant: string, p: Person, token: string, service: string, signedIn: number, now = NOW): StoredRow => ({
  pk: { S: `PHONE#${hashOf(token)}` }, tenant_id: { S: tenant }, user_id: { S: subOf(p) }, person_key: { S: personKey(tenant, p) }, device_token: { S: token.toLowerCase() }, platform: { S: 'ios' }, service: { S: service },
  registered_at: { S: now }, signed_in_at: { N: String(signedIn) }, expires_at: { N: String(signedIn + DAYS_30) },
});

test.describe('NH-527 The two calls (myPhones, once, at 1280)', () => {
  test.describe.configure({ timeout: 120_000 });

  test('AC-1 Register stores exactly the ten fields with the right values and types, and answers until when; upper and lower case are one phone', async () => {
    once();
    const [r] = play([register(sipho)]) as [Result];
    expect(answerOf(r)).toEqual([200, { registered: true, until: iso(SIGNED_IN + DAYS_30) }]);
    expect(r.rows).toEqual([rowOf(A, sipho, phone(), 'live', SIGNED_IN)]);
    expect(Date.parse(bodyOf(r).until) / 1000, 'until is expires_at').toBe(Number((r.rows[0]!['expires_at'] as { N: string }).N));

    const mixed = phone().split('').map((c, i) => (i % 2 ? c.toUpperCase() : c)).join('');
    const both = play([register(sipho, phone().toUpperCase()), register(sipho, phone()), register(sipho, mixed), remove(sipho, phone().toUpperCase())]);
    expect(both.map((x) => x.rows.length), 'one phone, whatever the case').toEqual([1, 1, 1, 0]);
    expect(text(both[0]!.rows[0], 'device_token'), 'stored in lower case').toBe(phone());
    const two = play([register(sipho), register(sipho, phone('two'))]);
    expect(rowsNow(two), 'two phones of one person are two rows').toEqual([rowOf(A, sipho, phone(), 'live', SIGNED_IN), rowOf(A, sipho, phone('two'), 'live', SIGNED_IN)]);
  });

  test('AC-2 The same person again: one row, renewed; the end date moves with a new sign-in only, never with the clock', async () => {
    once();
    const next = '2027-01-12T09:00:00.001Z';
    const r = play([register(sipho, phone(), 'live'), register(sipho, phone(), 'test', { now: next }), register(at(sipho, LATER), phone(), 'live', { now: '2027-01-13T09:00:00.000Z' })]);
    expect(r[1]!.rows, 'the same sign-in').toEqual([rowOf(A, sipho, phone(), 'test', SIGNED_IN, next)]);
    expect(bodyOf(r[1]!)).toEqual(bodyOf(r[0]!));
    expect(r[2]!.rows, 'a new sign-in').toEqual([rowOf(A, sipho, phone(), 'live', LATER, '2027-01-13T09:00:00.000Z')]);
    expect(bodyOf(r[2]!).until).toBe(iso(LATER + DAYS_30));
  });

  test('AC-3 The test or live mark is stored as sent; anything else is refused, and there is no default', async () => {
    once();
    const ok = play([register(sipho, phone('t'), 'test'), register(sipho, phone('l'), 'live')]);
    expect(rowsNow(ok).map((x) => text(x, 'service'))).toEqual(['test', 'live']);
    const no = judge([
      ['missing', ask(REGISTER, sipho, { token: phone() }), field('service')],
      ...(['sandbox', 'production', 'LIVE', 'Test', ' live', 'live\n', '', 1, true, null, ['live'], { live: true }] as unknown[]).map((v): [string, Step, unknown[]] => [JSON.stringify(v), register(sipho, phone(), v), field('service')]),
    ]);
    expect(rowsNow(no)).toEqual([]);
  });

  test("AC-4 One phone, one person: the next person to sign in takes it over in the same write, in the same company and in another one; nothing of the first person is left", async () => {
    once();
    for (const [who, tenant, by] of [['the same company', A, at(zodwa, LATER)], ['another company', B, at(bongani, LATER)], ['the same person at another company', B, withClaims(at(sipho, LATER), { tenant_id: B })]] as const) {
      const r = play([register(sipho), register(by, phone().toUpperCase(), 'test')]);
      expect.soft(answerOf(r[1]!), who).toEqual([200, { registered: true, until: iso(LATER + DAYS_30) }]);
      expect.soft(rowsNow(r), `${who}: one row, the new person's`).toEqual([rowOf(tenant, by, phone(), 'test', LATER)]);
    }
    const r = play([register(sipho), register(sipho, phone('two')), register(at(bongani, LATER))]);
    expect(rowsNow(r).map((x) => [text(x, 'device_token'), text(x, 'person_key')]).sort(), "the first person's other phone stays").toEqual([[phone(), personKey(B, bongani)], [phone('two'), personKey(A, sipho)]].sort());
  });

  test('AC-5 The newer sign-in wins: an older one is 409, whoever sends it, and changes nothing; the same second is allowed', async () => {
    once();
    for (const [what, other] of [['same company', zodwa], ['another company', bongani]] as const) {
      const r = play([register(sipho), register(at(other, LATER)), register(sipho, phone(), 'test')]);
      expect.soft(answerOf(r[2]!), what).toEqual(NEWER);
      same(r[1]!, r[2]!, `${what}: still the newer person's`);
      const tie = play([register(sipho), register(at(other, SIGNED_IN))]);
      expect.soft([statusOf(tie[1]!), text(tie[1]!.rows[0], 'user_id')], `${what}: the same second`).toEqual([200, subOf(other)]);
    }
    // One person's own older sign-in may not set the time back, or an earlier colleague could take the phone.
    const r = play([register(sipho), register(at(zodwa, LATER)), register(at(sipho, LATEST)), register(sipho), register(at(zodwa, LATER)), register(at(sipho, LATEST - 1)), register(at(sipho, LATEST))]);
    expect(r.map(statusOf)).toEqual([200, 200, 200, 409, 409, 409, 200]);
    for (const i of [3, 4, 5]) same(r[2]!, r[i]!, `late request ${i + 1} changes nothing`);
    // Times are compared as numbers: 999999999 is before 1000000000.
    expect(play([register(at(sipho, 1_000_000_000)), register(at(zodwa, 999_999_999)), register(at(zodwa, 1_000_000_001))]).map(statusOf)).toEqual([200, 409, 200]);
  });

  test("AC-6 Remove takes away the caller's own row only; a missing phone, a colleague's and another company's give the same answer, byte for byte", async () => {
    once();
    const own = play([register(sipho), register(sipho, phone('two')), remove(sipho), remove(sipho)]);
    expect(own.slice(2).map(answerOf), 'twice').toEqual([[200, { removed: true }], [200, { removed: false }]]);
    expect(rowsNow(own), 'the other phone stays').toEqual([rowOf(A, sipho, phone('two'), 'live', SIGNED_IN)]);

    const twin = withClaims(sipho, { tenant_id: B }); // the same sign-in id at company B: the company must match too
    const r = play([register(zodwa, phone('z')), register(bongani, phone('b')), register(twin, phone('t')), remove(sipho, phone('nobody')), remove(sipho, phone('z')), remove(sipho, phone('b')), remove(sipho, phone('t'))]);
    const refused = r.slice(3);
    expect(answerOf(refused[0]!)).toEqual([200, { removed: false }]);
    for (const x of refused) { expect(x.value, 'the same bytes').toEqual(refused[0]!.value); same(r[2]!, x, 'nothing is taken away'); }
    const later = play([register(at(sipho, LATER)), remove(sipho)]);
    expect(answerOf(later[1]!), 'an older sign-in may still remove its own').toEqual([200, { removed: true }]);
  });

  test('AC-7 The company and the person come from the token only', async () => {
    once();
    const claimed = { tenant_id: B, user_id: subOf(bongani), person_key: personKey(B, bongani), email: 'x@nh527.example', sub: subOf(bongani) };
    judge(Object.entries(claimed).flatMap(([k, v]): [string, Step, unknown[]][] => [
      [`register with ${k}`, ask(REGISTER, sipho, { token: phone(), service: 'live', [k]: v }), field(k)], [`remove with ${k}`, ask(REMOVE, sipho, { token: phone(), [k]: v }), field(k)],
    ]));
    const elsewhere = { event: { queryStringParameters: claimed, rawQueryString: `tenant_id=${B}`, pathParameters: claimed, headers: { 'x-tenant-id': B, tenant_id: B, user_id: subOf(bongani) }, cookies: [`tenant_id=${B}`] } };
    const r = play([register(sipho, phone(), 'live', elsewhere), register(bongani, phone('b')), remove(sipho, phone('b'), elsewhere), remove(sipho, phone(), elsewhere)]);
    expect(r[0]!.rows).toEqual([rowOf(A, sipho, phone(), 'live', SIGNED_IN)]);
    expect(r.slice(2).map(answerOf)).toEqual([[200, { removed: false }], [200, { removed: true }]]);
    const moved = withClaims(sipho, { user_id: 'old-talentflow-id-77' });
    const m = play([register(moved), remove(moved)]);
    expect(m[0]!.rows, 'a moved TalentFlow person is stored under their sign-in id').toEqual([rowOf(A, sipho, phone(), 'live', SIGNED_IN)]);
    expect(answerOf(m[1]!)).toEqual([200, { removed: true }]);
  });

  test('AC-8 Who may register and who may remove; the sign-in time is read as text or as a number and stored as a number', async () => {
    once();
    const groups = (g: unknown) => withClaims(sipho, { 'cognito:groups': g });
    const yes = play([...['admin', 'hr_staff', 'manager', 'employee'].map((g) => register(groups(`[${g}]`))), register(groups(['employee'])), register(groups('[guest employee]'))]);
    expect(yes.map(statusOf), 'the four roles').toEqual([200, 200, 200, 200, 200, 200]);

    const agent = ask(REGISTER, null, { token: phone(), service: 'live' });
    agent.event['requestContext'].authorizer = { lambda: { tenant_id: A, actor: 'AGENT', sub: subOf(sipho) } };
    const nobody: [string, Person | null][] = [
      ['no token', null], ['an access token', withClaims(sipho, { token_use: 'access' })], ['an odd token kind', withClaims(sipho, { token_use: '' })], ['no company', withClaims(sipho, { tenant_id: undefined })],
      ['an empty company', withClaims(sipho, { tenant_id: '' })], ['an odd company', withClaims(sipho, { tenant_id: 'ten_x' })], ['no sub', withClaims(sipho, { sub: undefined })], ['an empty sub', withClaims(sipho, { sub: '' })],
    ];
    const times: unknown[] = [undefined, '', '0', '-1', '1.5', '1e9', '12abc', 'abc', [String(SIGNED_IN)], [SIGNED_IN], 0, -5, 1.5, null, true, { a: 1 }];
    judge([
      ...nobody.flatMap(([what, by]): [string, Step, unknown[]][] => [[`register, ${what}`, register(by), FORBIDDEN], [`remove, ${what}`, remove(by), FORBIDDEN]]),
      ['register, an agent', agent, FORBIDDEN],
      ['register, a guest', register(groups('[guest]')), FORBIDDEN], ['register, no role', register(groups(undefined)), FORBIDDEN], ['register, an empty role list', register(groups('[]')), FORBIDDEN],
      ['register, a role that only looks like one', register(groups('[employee_x my-admin]')), FORBIDDEN], ['register, a permission without a role', register(groups('[perm-it]')), FORBIDDEN],
      ...times.map((v): [string, Step, unknown[]] => [`register, auth_time ${JSON.stringify(v)}`, register(withClaims(sipho, { auth_time: v })), FORBIDDEN]),
    ]);

    const [asText, asNumber] = [play([register(sipho)]), play([register(withClaims(sipho, { auth_time: SIGNED_IN }))])];
    expect(asNumber[0]!.rows, 'text and number store the same').toEqual(asText[0]!.rows);
    expect(asNumber[0]!.value).toEqual(asText[0]!.value);
    // Removing needs no role and no sign-in time.
    const plain = play([register(sipho), remove(withClaims(sipho, { auth_time: undefined, 'cognito:groups': '[guest]' })), register(sipho), remove(withClaims(sipho, { 'cognito:groups': undefined }))]);
    expect([answerOf(plain[1]!), answerOf(plain[3]!)]).toEqual([[200, { removed: true }], [200, { removed: true }]]);
  });

  test('AC-9 A paused company: no phone is registered, and signing out still removes one; the checks come in the order of the spec', async () => {
    once();
    const paused = withClaims(sipho, { company_paused: 'true' });
    const r = play([register(sipho), register(paused, phone('two')), remove(withClaims(paused, { 'cognito:groups': undefined }))]);
    expect(r.slice(1).map(answerOf)).toEqual([PAUSED, [200, { removed: true }]]);
    expect(r[1]!.rows, 'nothing was stored').toHaveLength(1);
    expect(JSON.parse(r[1]!.lines[0]!), 'the pause check of the other functions').toMatchObject({ message: 'Company paused', tenant_id: A });
    judge([
      ['paused, a bad body', ask(REGISTER, paused, '{'), PAUSED],
      ['paused, a guest', register(withClaims(paused, { 'cognito:groups': '[guest]' })), FORBIDDEN],
      ['paused, no company', register(withClaims(paused, { tenant_id: undefined })), FORBIDDEN],
      ['paused, no sign-in time', register(withClaims(paused, { auth_time: undefined })), FORBIDDEN],
      ['paused, no sub', register(withClaims(paused, { sub: undefined })), FORBIDDEN],
      ['a guest, a bad body', ask(REGISTER, withClaims(sipho, { 'cognito:groups': '[guest]' }), '{'), FORBIDDEN],
      ['no sign-in time, a bad body', ask(REGISTER, withClaims(sipho, { auth_time: undefined }), '{'), FORBIDDEN],
      ['removing without a company, a bad body', ask(REMOVE, withClaims(sipho, { tenant_id: undefined }), '{'), FORBIDDEN],
      ['removing without a sub, a bad body', ask(REMOVE, withClaims(sipho, { sub: undefined }), '{'), FORBIDDEN],
      ['removing while paused, a bad body', ask(REMOVE, paused, '{'), field('body')],
    ]);
  });

  test('AC-10 Bad bodies are 400 with the first wrong field and never the value; 64 to 200 characters work, and so does base64', async () => {
    once();
    const good = phone();
    const tokens: [string, unknown][] = [
      ['62 characters', phone('x', 62)], ['63 characters', phone('x', 63)], ['65 characters', phone('x', 65)], ['199 characters', phone('x', 199)], ['201 characters', phone('x', 201)], ['202 characters', phone('x', 202)],
      ['a letter outside hex', `${good.slice(0, 63)}g`], ['a dash', `${good.slice(0, 63)}-`], ['a space inside', `${good.slice(0, 30)} ${good.slice(31)}`], ['spaces around', ` ${good} `], ['a new line at the end', `${good}\n`],
      ['a new line and one more', `${good}0\n`], ['Arabic digits', '\u0661'.repeat(64)], ['64 spaces', ' '.repeat(64)], ['empty', ''], ['a number', 1234567890], ['a list', [good]], ['an object', { S: good }], ['nothing', null], ['yes', true],
    ];
    const pad = (body: unknown, length: number) => { const t = JSON.stringify(body); return t + ' '.repeat(length - t.length); };
    const cases: [string, Step, unknown[]][] = [];
    for (const [route, extra] of [[REGISTER, { service: 'live' }], [REMOVE, {}]] as const) {
      const add = (what: string, body: unknown, name: string, more = {}) => cases.push([`${route}: ${what}`, ask(route, sipho, body, more), field(name)]);
      for (const [what, token] of tokens) add(what, { token, ...extra }, 'token');
      add('no token', { ...extra }, 'token');
      for (const [what, body] of [['no body', undefined], ['an empty body', ''], ['broken JSON', `{"token":"${good}"`], ['a list', `["${good}"]`], ['a text', `"${good}"`], ['null', 'null'], ['a number', '7'], ['2,001 characters', pad({ token: good, ...extra }, 2001)]] as const) add(what, body, 'body');
      const encoded = (t: string) => ({ event: { isBase64Encoded: true, body: Buffer.from(t).toString('base64') } });
      add('broken JSON as base64', undefined, 'body', encoded('{"token"'));
      add('2,001 characters as base64', undefined, 'body', encoded(pad({ token: good, ...extra }, 2001)));
      add('a short token as base64', undefined, 'token', encoded(JSON.stringify({ token: good.slice(2), ...extra })));
      add('an unknown field', { token: good, ...extra, platform: 'PLANTED-SECRET' }, 'platform');
      add('an unknown field of 60 letters', { token: good, ...extra, ['k'.repeat(60)]: 'PLANTED-SECRET' }, 'k'.repeat(40));
      for (const odd of ['constructor', 'toString', '__proto__']) add(`the field ${odd}`, `{"token":"${good}",${extra && 'service' in extra ? '"service":"live",' : ''}"${odd}":"PLANTED-SECRET"}`, odd);
      add('an unknown field and a bad token', { token: 'PLANTED-SECRET', other: 1 }, 'other');
    }
    cases.push(['register: a bad token and a bad mark', register(sipho, 'PLANTED-SECRET', 'PLANTED-SECRET'), field('token')], ['remove: the mark does not belong here', ask(REMOVE, sipho, { token: good, service: 'live' }), field('service')]);
    judge(cases);

    const sizes = [64, 66, 160, 200];
    const r = play(sizes.flatMap((n) => [register(sipho, phone(`s${n}`, n)), remove(sipho, phone(`s${n}`, n))]));
    expect(r.map(answerOf)).toEqual(sizes.flatMap(() => [[200, { registered: true, until: iso(SIGNED_IN + DAYS_30) }], [200, { removed: true }]]));
    const b64 = (body: unknown) => ({ event: { isBase64Encoded: true, body: Buffer.from(JSON.stringify(body)).toString('base64') } });
    const e = play([ask(REGISTER, sipho, undefined, b64({ token: good, service: 'test' })), ask(REMOVE, sipho, undefined, b64({ token: good })), ask(REGISTER, sipho, pad({ token: good, service: 'live' }, 2000))]);
    expect(e.map(statusOf), 'base64, and 2,000 characters exactly').toEqual([200, 200, 200]);
    expect(e[0]!.rows).toEqual([rowOf(A, sipho, good, 'test', SIGNED_IN)]);
    expect(bodyOf(e[1]!)).toEqual({ removed: true });
  });

  test('AC-11 An AWS error is 500 in plain words on both calls, and never "not there" or "newer sign-in"', async () => {
    once();
    const errors = ['InternalServerError', 'ProvisionedThroughputExceededException', 'ThrottlingException', 'AccessDeniedException', 'ResourceNotFoundException', 'ValidationException', 'TransactionConflictException', 'TimeoutError', 'KMSAccessDeniedException'];
    const fails = errors.map((name) => ({ name, message: 'PLANTED-SECRET ConditionalCheckFailedException: The conditional request failed' }));
    const steps = [register(sipho), ...fails.flatMap((fail) => [register(sipho, phone(), 'test', { fail }), remove(sipho, phone(), { fail })])];
    const r = play(steps);
    expect(r.slice(1).map((x, i) => [errors[Math.floor(i / 2)], ...answerOf(x)])).toEqual(r.slice(1).map((_x, i) => [errors[Math.floor(i / 2)], ...BROKE]));
    r.slice(1).forEach((x, i) => {
      expect.soft(x.lines[0], `the line names ${errors[Math.floor(i / 2)]}`).toContain(errors[Math.floor(i / 2)]!);
      same(r[0]!, x, 'nothing changed');
    });
    const after = play([register(sipho, phone(), 'live', { fail: fails[0]! }), register(sipho)]);
    expect(answerOf(after[1]!)[0], 'the next try works').toBe(200);
  });

  test('AC-12 One log line for each call that reached the table: the event, the company, the route and the result, and nothing about the person or the phone', async () => {
    once();
    const fail = { name: 'InternalServerError', message: 'PLANTED-SECRET' };
    const steps = [register(sipho), register(at(bongani, LATER)), register(sipho), remove(sipho), remove(bongani), register(zodwa, phone(), 'live', { fail }), remove(zodwa, phone(), { fail })];
    const want = [['REGISTERED', A], ['REGISTERED', B], ['NEWER_SIGN_IN', A], ['NOT_THERE', A], ['REMOVED', B], ['ERROR', A], ['ERROR', A]] as const;
    const r = play(steps); // `always` holds that there is one line, and what may not be in it or in the answer
    r.forEach((x, i) => {
      const line = JSON.parse(x.lines[0]!) as Record<string, unknown>;
      const said = Object.values(line);
      const [result, tenant] = want[i]!;
      expect.soft(said, `call ${i + 1}`).toEqual(expect.arrayContaining(['my_phones', tenant, result]));
      expect.soft(said.some((v) => String(v).endsWith(steps[i]!.event['rawPath'])), `call ${i + 1}: the route in ${x.lines[0]}`).toBe(true);
      if (result === 'ERROR') expect.soft(x.lines[0], 'the name of the error').toContain('InternalServerError');
    });
    expect(play([ask('GET /v1/me/phones', sipho, undefined), ask('DELETE /v1/me/phones', sipho, { token: phone() })]).map(statusOf), 'a route it does not know').toEqual([404, 404]);
  });
});

test.describe('NH-527 The AWS parts and the API description (reads files once, at 1280)', () => {
  test.describe.configure({ timeout: 300_000 });
  const pick = (body: string, ...keys: string[]) => { const a = attributes(body); return Object.fromEntries(keys.map((k) => [k, a.get(k)?.replace(/^"(.*)"$/, '$1')])); };
  /** The one resource of a type whose body matches; its Terraform label is held by the allow file and the older tests, not here. */
  const only = (type: string, re: RegExp, what = type) => { const b = resourcesOf('infra', type).filter((x) => re.test(x.body)); expect(b.length, `one ${what}`).toBe(1); return b[0]!; };
  const inner = (body: string, name: string) => { const b = nested(body, name); expect(b.length, `one ${name}`).toBe(1); return b[0]!; };

  test('AC-13 The table, the function, its role with exactly three statements, two routes behind the sign-in, one alarm', async () => {
    once();
    const table = only('aws_dynamodb_table', /name\s*=\s*"naleko-people-\$\{var\.environment\}-phones"/, 'phones table');
    const T = `aws_dynamodb_table.${table.labels[1]}`;
    expect(pick(table.body, 'hash_key', 'range_key', 'billing_mode', 'deletion_protection_enabled'), 'keyed by the phone alone').toEqual({ hash_key: 'pk', range_key: undefined, billing_mode: 'PAY_PER_REQUEST', deletion_protection_enabled: 'true' });
    expect([undefined, 'false'], 'no change feed').toContain(pick(table.body, 'stream_enabled')['stream_enabled']);
    expect(nested(table.body, 'attribute').map((b) => Object.values(pick(b, 'name', 'type')).join(' ')).sort()).toEqual(['person_key S', 'pk S', 'registered_at S']);
    expect(nested(table.body, 'global_secondary_index').map((b) => pick(b, 'name', 'hash_key', 'range_key', 'projection_type'))).toEqual([{ name: 'by_person', hash_key: 'person_key', range_key: 'registered_at', projection_type: 'ALL' }]);
    expect(pick(inner(table.body, 'ttl'), 'attribute_name', 'enabled')).toEqual({ attribute_name: 'expires_at', enabled: 'true' });
    expect(pick(inner(table.body, 'point_in_time_recovery'), 'enabled')).toEqual({ enabled: 'true' });
    expect(pick(inner(table.body, 'server_side_encryption'), 'enabled', 'kms_key_arn')).toEqual({ enabled: 'true', kms_key_arn: 'module.kms_pii.key_arn' });
    expect(pick(inner(table.body, 'lifecycle'), 'prevent_destroy')).toEqual({ prevent_destroy: 'true' });

    const fn = only('aws_lambda_function', /function_name\s*=\s*"myPhones"/, 'function myPhones');
    const F = `aws_lambda_function.${fn.labels[1]}`;
    expect(pick(fn.body, 'runtime', 'memory_size', 'timeout', 'handler')).toEqual({ runtime: 'nodejs22.x', memory_size: '256', timeout: '10', handler: 'index.handler' });
    expect([...settingsOf(fn)], 'one setting').toEqual([['PHONES_TABLE', `${T}.name`]]);
    const role = /^aws_iam_role\.(\w+)\.arn$/.exec(attributes(fn.body).get('role') ?? '')?.[1] ?? '';
    const r = resourcesOf('infra', 'aws_iam_role').find((b) => b.labels[1] === role)!;
    expect(pick(r.body, 'name', 'path')).toEqual({ name: 'naleko-myPhones-role', path: '/naleko/' });
    expect([attributes(r.body).has('managed_policy_arns'), nested(r.body, 'inline_policy').length], 'nothing more on the role').toEqual([false, 0]);
    expect((attributes(r.body).get('assume_role_policy') ?? '').match(/"[\w.-]+\.amazonaws\.com"|"\*"|"?AWS"?=/g), 'only Lambda takes it on').toEqual(['"lambda.amazonaws.com"']);
    const names = new RegExp(`aws_iam_role\\.${role}\\b|naleko-myPhones-role`);
    const users = STACKS.flatMap((s) => ['aws_lambda_function', 'aws_iam_role_policy_attachment', 'aws_iam_policy_attachment', 'aws_iam_role_policies_exclusive'].flatMap((t) => resourcesOf(s, t))).filter((b) => names.test(b.body)).map((b) => b.labels.join('.'));
    expect(users, 'nothing else uses the role, nothing is attached').toEqual([`aws_lambda_function.${fn.labels[1]}`]);

    const policies = Object.entries(policyLines()).filter(([k, p]) => p.role === role || names.test(resourcesOf(p.stack, 'aws_iam_role_policy').find((b) => `${p.stack}/${b.labels[1]}` === k)?.body ?? ''));
    expect(policies.length, 'one policy').toBe(1);
    const flat = (p: string) => p.replace(/aws_cloudwatch_log_group\.\w+\.arn\}?:\*|arn:aws:logs:[^ ]*:log-group:\/aws\/lambda\/myPhones:\*/, 'OWN-LOG').replace(/\$\{/g, '').replace(/OWN-LOG\}/, 'OWN-LOG');
    const got = (policies[0]![1].pairs ?? []).map((line) => { const m = /^(\w+) (\S+) (\S+) (.*)$/.exec(flat(line))!; return { effect: m[1], action: m[2], on: m[3], rules: JSON.parse(m[4]!) }; });
    const keyRules = { StringEquals: { 'kms:ViaService': 'dynamodb.af-south-1.amazonaws.com', 'kms:EncryptionContext:aws:dynamodb:tableName': `${T}.name` } };
    const rowRules = { 'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': ['PHONE#*'] }, StringEqualsIfExists: { 'dynamodb:ReturnValues': 'NONE' } };
    const line = (action: string, on: string, rules: unknown) => ({ effect: 'Allow', action, on, rules });
    const order = (xs: { action?: string }[]) => [...xs].sort((a, b) => String(a.action).localeCompare(String(b.action)));
    expect(order(got), 'the three statements, line by line: no read, no wildcard').toEqual(order([
      ...['logs:CreateLogStream', 'logs:PutLogEvents'].map((a) => line(a, 'OWN-LOG', null)), ...['kms:Decrypt', 'kms:DescribeKey', 'kms:GenerateDataKey'].map((a) => line(a, 'module.kms_pii.key_arn', keyRules)),
      ...['dynamodb:PutItem', 'dynamodb:DeleteItem'].map((a) => line(a, `${T}.arn`, rowRules)),
    ]));
    expect(pick(only('aws_cloudwatch_log_group', /"\/aws\/lambda\/myPhones"/, 'log group').body, 'retention_in_days')).toEqual({ retention_in_days: '30' });

    const link = only('aws_apigatewayv2_integration', new RegExp(`${F}\\.invoke_arn`), 'link to the API');
    expect(pick(link.body, 'api_id', 'integration_type', 'payload_format_version')).toEqual({ api_id: 'aws_apigatewayv2_api.employees_api.id', integration_type: 'AWS_PROXY', payload_format_version: '2.0' });
    const routes = resourcesOf('infra', 'aws_apigatewayv2_route').filter((b) => new RegExp(`aws_apigatewayv2_integration\\.${link.labels[1]}\\.id`).test(b.body)).map((b) => pick(b.body, 'route_key', 'api_id', 'authorization_type', 'authorizer_id'));
    const guard = { api_id: 'aws_apigatewayv2_api.employees_api.id', authorization_type: 'JWT', authorizer_id: 'aws_apigatewayv2_authorizer.employees_api_cognito.id' };
    expect(routes.sort((a, b) => a['route_key']!.localeCompare(b['route_key']!)), 'two routes, both behind the sign-in').toEqual([REMOVE, REGISTER].map((k) => ({ route_key: k.replace(' ', ''), ...guard })));
    const invoke = only('aws_lambda_permission', new RegExp(`${F}\\.|"myPhones"`), 'permission');
    expect(pick(invoke.body, 'action', 'principal', 'source_arn'), 'only this API, only these addresses').toEqual({ action: 'lambda:InvokeFunction', principal: 'apigateway.amazonaws.com', source_arn: '${aws_apigatewayv2_api.employees_api.execution_arn}/*/*/v1/me/phones*' });
    const alarm = only('aws_cloudwatch_metric_alarm', new RegExp(`${F}\\.function_name|FunctionName\\s*=\\s*"myPhones"`), 'alarm');
    expect(pick(alarm.body, 'namespace', 'metric_name', 'statistic', 'threshold', 'comparison_operator', 'alarm_actions')).toEqual({ namespace: 'AWS/Lambda', metric_name: 'Errors', statistic: 'Sum', threshold: '0', comparison_operator: 'GreaterThanThreshold', alarm_actions: 'module.alarms[*].sns_topic_arn' });

    expect(start([], {}).load, 'without its one setting the function stops at the start').not.toBeNull();
  });

  test('AC-13 On the pull request that brings it in: one new Terraform file and no other one changed, and no other role names the table', async () => {
    once();
    const base = baseCommit();
    test.skip(!nh527Landing(REPO, base) && /myPhones/.test(execFileSync('git', ['ls-tree', '--name-only', `${base}:lambda`], { cwd: REPO, encoding: 'utf8' })), 'Already in develop: later cards may change these files (NH-528 reads the table).');
    expect(changedFiles(base).filter((f) => /\.(tf|tfvars|tftpl)$/.test(f))).toEqual(['infra/phones.tf']);
    const mine = [join(REPO, 'infra', 'phones.tf')];
    const kinds = blocks(mine, 'resource').map((b) => b.labels[0]).sort();
    expect(kinds, 'and nothing else in it').toEqual(['aws_apigatewayv2_integration', 'aws_apigatewayv2_route', 'aws_apigatewayv2_route', 'aws_cloudwatch_log_group', 'aws_cloudwatch_metric_alarm', 'aws_dynamodb_table', 'aws_iam_role', 'aws_iam_role_policy', 'aws_lambda_function', 'aws_lambda_permission']);
    expect(['module', 'data', 'variable', 'import', 'moved', 'removed', 'provider'].flatMap((k) => blocks(mine, k)).length).toBe(0);
    const label = blocks(mine, 'resource').find((b) => b.labels[0] === 'aws_dynamodb_table')!.labels[1];
    const others = STACKS.flatMap((s) => filesOf(s)).filter((f) => f !== mine[0]).filter((f) => new RegExp(`aws_dynamodb_table\\.${label}\\b|-phones\\b`).test(readFileSync(f, 'utf8')));
    expect(others, 'files that name the table').toEqual([]);
  });

  test('AC-14 The API description has both calls with every answer, and matches the Terraform', async () => {
    once();
    const api = readYaml(readFileSync(join(REPO, 'api', 'openapi.yaml'), 'utf8')) as { paths: Record<string, Record<string, any>> };
    const [put, post] = [api.paths['/v1/me/phones']?.['put'], api.paths['/v1/me/phones/remove']?.['post']];
    expect([put, post].map((o) => Object.keys(o?.responses ?? {}).sort())).toEqual([['200', '400', '403', '409', '500'], ['200', '400', '403', '500']]);
    const shape = (o: any) => { const s = o.requestBody.content['application/json'].schema; return [Object.keys(s.properties).sort(), [...s.required].sort()]; };
    expect([put, post].map(shape)).toEqual([[['platform', 'service', 'token'], ['token']], [['platform', 'token'], ['token']]]); // nh-527.2: Android phones (NH-553) send `platform` and no `service`
    expect(put.requestBody.content['application/json'].schema.properties.service.enum.slice().sort()).toEqual(['live', 'test']);
    expect([put, post].map((o) => o.tags), 'the tag of the other "me" calls').toEqual([api.paths['/v1/me/requests']!['get'].tags, api.paths['/v1/me/requests']!['get'].tags]);
    expect([put, post].map((o) => [o['x-tenant'], [...o['x-roles']].sort()]), 'who may call: the four roles, and any signed-in person').toEqual([['token', ['admin', 'employee', 'hr_staff', 'manager']], ['token', []]]);
    // The company B walk on the test system: both rows name company A with a phone address that is good, so only the extra field is refused and nothing is stored.
    const walk = JSON.parse(readFileSync(join(REPO, 'scripts', 'tenancy', 'ten-04-rows.json'), 'utf8')) as Record<string, any>;
    const good = expect.stringMatching(/^[0-9a-f]{64}$/);
    expect([walk[REGISTER], walk[REMOVE]], 'the two walk rows').toEqual([{ kind: 'create', body: { tenantId: '$A', token: good, service: 'test' } }, { kind: 'create', body: { tenantId: '$A', token: good } }]);
    const r = spawnSync(process.execPath, [join(REPO, 'scripts', 'ci', 'routes-match-openapi.mjs')], { encoding: 'utf8' });
    expect([r.status, r.stderr], 'the routes of the Terraform and the description').toEqual([0, '']);
    const types = readFileSync(join(REPO, 'pepla-web', 'src', 'app', 'core', 'api', 'openapi.d.ts'), 'utf8');
    for (const p of ['/v1/me/phones', '/v1/me/phones/remove']) expect(types, `${p} in the made types`).toContain(`"${p}": {`);
  });

  test("AC-15 The permission check: nothing missing, and only myPhones' four lines that it cannot judge", async () => {
    once();
    const r = spawnSync('python3', [join(REPO, 'scripts', 'ci', 'check-permissions.py'), '--root', REPO, '--mode', 'enforce', '--summary', ''], { cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    expect(r.status, `${r.stdout}\n${r.stderr}`.slice(-1500)).toBe(0);
    expect(r.stdout.split('\n').filter((l) => /\bmyPhones\b/.test(l)).map(bare).sort()).toEqual(LINES);
  });
});

test.describe('NH-527 On the test system (after merge, once, at 1280)', () => {
  test.describe.configure({ timeout: 240_000 });

  test('AC-16 @pepla-dev A test employee registers a made-up phone, renews the sign-in, registers again with the same end date, and removes it', async ({ page, signIn, employee }, testInfo) => {
    test.skip(!ON_DEV, 'Runs on pepla-dev, after merge.');
    test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once, at 1280.');
    // Signing in through the app gives the ID token, the renewal token and the app's own client id.
    const seen = { id: '', refresh: '', client: '', url: '' };
    page.on('response', async (r) => {
      if (!/cognito-idp\.[a-z0-9-]+\.amazonaws\.com/.test(r.url()) || r.request().method() !== 'POST') return;
      try {
        const got = ((await r.json()) as any).AuthenticationResult;
        if (got?.IdToken && got.RefreshToken) Object.assign(seen, { id: got.IdToken, refresh: got.RefreshToken, client: (r.request().postDataJSON() as any).ClientId, url: r.url() });
      } catch { /* not JSON */ }
    });
    await signIn.open();
    await signIn.signInAs(employee);
    await expect.poll(() => !!seen.id && !!seen.refresh && !!seen.client, { message: 'the sign-in hands over an ID token and a renewal token', timeout: 60_000 }).toBe(true);

    const api = devEmployeesApi();
    const token = randomBytes(32).toString('hex'); // made up: no phone has it
    const claims = (jwt: string) => JSON.parse(Buffer.from(jwt.split('.')[1]!, 'base64url').toString('utf8')) as { auth_time: number; iat: number; sub: string };
    const call = async (idToken: string, method: string, path: string, data: unknown) => {
      const r = await page.request.fetch(`${api}${path}`, { method, headers: { Authorization: `Bearer ${idToken}`, 'content-type': 'application/json' }, data: data as object });
      return { status: r.status(), body: await r.json().catch(() => null), cache: r.headers()['cache-control'] };
    };
    const keep = (idToken: string) => call(idToken, 'PUT', '/v1/me/phones', { token, service: 'test' });
    const forget = () => call(seen.id, 'POST', '/v1/me/phones/remove', { token });

    let removed = false;
    try {
      const first = await keep(seen.id);
      expect(first, 'the first time').toEqual({ status: 200, body: { registered: true, until: new Date((claims(seen.id).auth_time + 30 * 24 * 3600) * 1000).toISOString() }, cache: 'private, no-store' });

      await page.waitForTimeout(2_500); // so that a renewal that moved the time would show
      const r = await page.request.post(seen.url, {
        headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'AWSCognitoIdentityProviderService.InitiateAuth' },
        data: JSON.stringify({ AuthFlow: 'REFRESH_TOKEN_AUTH', ClientId: seen.client, AuthParameters: { REFRESH_TOKEN: seen.refresh } }),
      });
      expect(r.status(), 'the sign-in is renewed').toBe(200);
      const renewed = String(((await r.json()) as any).AuthenticationResult?.IdToken ?? '');
      expect(claims(renewed).iat, 'it is a new token').toBeGreaterThan(claims(seen.id).iat);
      expect(claims(renewed).auth_time, 'renewing keeps the moment of signing in').toBe(claims(seen.id).auth_time);
      const second = await keep(renewed);
      expect(second, 'again, with the renewed sign-in: the same end date').toEqual(first);

      const gone = await forget();
      removed = gone.status === 200;
      expect([gone.status, gone.body], 'removed').toEqual([200, { removed: true }]);
      const twice = await forget();
      expect([twice.status, twice.body], 'removed already').toEqual([200, { removed: false }]);
    } finally {
      if (!removed) await forget().catch(() => undefined);
    }
  });
});
