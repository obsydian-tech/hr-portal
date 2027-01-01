import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { load as readYaml } from 'js-yaml';
import { ON_DEV, expect, test } from './support/fixtures';
import { REPO, attributes, blocks, stripComments, tfFiles } from './support/infra-harness';
import * as my from './support/nh-527/world';
import {
  A, B, DAY, E1, EMP, EMP2, HR, HR2, HR_B, KINDS, LAMBDA, MIN, NEWS, NOW, PEOPLE, WORDS, alertKey, alerted, aws, card, connects, document, employee, has, marks, member, own, phone, requests, result, robot, said, tokenOf,
  user, waiting, world, type Row, type Tables,
} from './support/nh-528/world';
import {
  PASS_CALLS, PROJECT, UNREGISTERED, again, android, androidKey, androids, bearer, both, docs, documentsOf, failedAt, google, googleNo, hasAndroid, idOf, once as play, tell,
  type Done, type GoogleAnswer, type GooglePlan, type Step,
} from './support/nh-553/world';

/**
 * NH-553 (PH-30), step A: the server remembers Android phones and alerts them. Spec: onboarding-cards/specs/NH-553.md, A-1 to A-13. What the tests pin
 * beyond its words: cards/nh-553.md. The real functions run in Node processes of their own against stand-ins for AWS, Apple and Google on this machine;
 * nothing here can reach any of the three. `tell` (support/nh-553/world.ts) checks in EVERY story what Google may be sent, the signed request and the two
 * passes included, and that nothing private stands in a log or an error. A-13, on the test system, is nh-528.spec.ts AC-19, whose employee has an Android phone now.
 */
const CARD = 'nh-553';
const once = (): void => { test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs the functions on stand-ins or reads files.'); test.setTimeout(120_000); };
const git = (...a: string[]) => execFileSync('git', a, { cwd: REPO, encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 });
/** Is this the card's own pull request (its build not merged yet)? */
function ownPr(): boolean {
  const r = spawnSync(process.execPath, [join(__dirname, 'support', 'pins', 'pins.mjs'), 'own-pr-only', '--card', CARD, '--paths', `lambda/shared/google-push.mjs,pepla-web/e2e/acceptance/${CARD}.spec.ts`, '--root', REPO], { cwd: REPO, encoding: 'utf8' });
  const j = JSON.parse(r.stdout || '{}') as { judge?: boolean };
  expect(typeof j.judge, `own-pr-only answers: ${r.stdout}${r.stderr}`).toBe('boolean');
  return j.judge!;
}
const threw = (d: Done) => d.runs.some((r) => Boolean(r.threw));
const reads = (d: Done) => aws(d, 'GetSecretValue').length;
/** Plays each case in a process of its own, several at the same time. */
const each = async <T>(cases: Record<string, T>, run: (c: T) => Promise<Done[]>): Promise<[string, T, Done[]][]> => Promise.all(Object.entries(cases).map(async ([k, c]) => [k, c, await run(c)] as [string, T, Done[]]));
/** Nobody was alerted, neither service was contacted, the key was not read and no mark was left; the run ended by itself. */
function quiet(d: Done, what: string, why: string): void {
  expect.soft([alerted(d), connects(d).length, google(d).length, reads(d), marks(d).length], `${what}: no alert, nobody contacted, no key read, no mark`).toEqual([[], 0, 0, 0, 0]);
  expect.soft([result(d), threw(d)], what).toEqual([why, false]);
}
const mixed = (w = HR) => world({ phones: both(w) });
const onlyAndroid = (w = HR) => world({ phones: [android('a', w)] });
const firstAt = (d: Done, what: 'apple' | 'google') => (what === 'apple' ? requests(d)[0]?.at : google(d, 'send')[0]?.at) ?? Infinity;
/** When the run began, near enough: the first thing it asked AWS. */
const began = (d: Done) => aws(d)[0]!.at;
const SLACK = 1_000;
const LIMIT = 21_500;

// ---------------------------------------------------------------- remembering the phone (myPhones)

const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
const ID = 'cX9_fQ-7Rk2bTzLw0aPq1e';
const field = (name: string) => [400, { error: 'INVALID_FIELD', field: name }];
const FORBIDDEN = [403, { error: 'Forbidden' }];
const REGISTERED = (signedIn: number) => [200, { registered: true, until: my.iso(signedIn + my.DAYS_30) }];
const put = (by: my.Person | null, token: unknown = ID, more: my.More = {}) => my.ask(my.REGISTER, by, { platform: 'android', token }, more);
const drop = (by: my.Person | null, token: unknown = ID, more: my.More = {}) => my.ask(my.REMOVE, by, { platform: 'android', token }, more);
/** Runs the calls one after the other on one table; for every call: one request to AWS at most, the right cache header, and no ID or hash in the answer or a log line. */
function calls(steps: my.Step[]): my.Result[] {
  const { load, results } = my.start(steps);
  expect(load, 'the function starts').toBeNull();
  const bad: string[] = [];
  results.forEach((r, i) => {
    const what = `call ${i + 1} (${my.statusOf(r)})`;
    const text = String(steps[i]!.event['body'] ?? '');
    let token: unknown; try { token = JSON.parse(text).token; } catch { /* not JSON */ }
    const shown = `${JSON.stringify(r.value?.headers ?? {})} ${r.value?.body ?? ''} ${r.lines.join(' ')}`;
    for (const t of typeof token === 'string' && token.length >= 7 ? [token, sha(`android:${token}`), sha(token)] : []) for (let k = 0; k + 7 <= t.length; k++) if (shown.includes(t.slice(k, k + 7))) { bad.push(`${what}: "${t.slice(k, k + 7)}" of the phone is in: ${shown.slice(0, 300)}`); break; }
    if (/PLANTED|@nh527\.example|PHONE#/.test(shown) || shown.includes(String(steps[i]!.event['requestContext']?.authorizer?.jwt?.claims?.sub ?? '\u0000'))) bad.push(`${what}: something private in ${shown.slice(0, 300)}`);
    if (Object.entries(r.value?.headers ?? {}).find(([k]) => k.toLowerCase() === 'cache-control')?.[1] !== 'private, no-store') bad.push(`${what}: may be kept in a cache`);
    const reached = [200, 409, 500].includes(r.value?.statusCode ?? 0);
    if (r.calls.length !== (reached ? 1 : 0)) bad.push(`${what}: ${r.calls.length} AWS calls`);
    if (reached && (r.lines.length !== 1 || !r.lines[0]!.includes('my_phones'))) bad.push(`${what}: ${r.lines.length} log lines`);
    if (r.calls.some((c) => c.error === 'AccessDeniedException')) bad.push(`${what}: the role refuses this call`);
  });
  expect([...new Set(bad)], 'what holds for every call').toEqual([]);
  return results;
}
const judge = (cases: [string, my.Step, unknown[]][]) => { const r = calls(cases.map((c) => c[1])); expect(cases.map(([n], i) => [n, ...my.answerOf(r[i]!)])).toEqual(cases.map(([n, , want]) => [n, ...want])); return r; };
/** The row of section 4.1, as AWS stores it: nine fields, no `service`. */
const rowOf = (tenant: string, p: my.Person, id: string, signedIn: number, now = my.NOW): my.StoredRow => ({
  pk: { S: `PHONE#${sha(`android:${id}`)}` }, tenant_id: { S: tenant }, user_id: { S: my.subOf(p) }, person_key: { S: `TENANT#${tenant}#SIGNIN#${my.subOf(p)}` }, device_token: { S: id }, platform: { S: 'android' },
  registered_at: { S: now }, signed_in_at: { N: String(signedIn) }, expires_at: { N: String(signedIn + my.DAYS_30) },
});
const sorted = (rows: my.StoredRow[]) => [...rows].sort((a, b) => (JSON.stringify(a['pk']) < JSON.stringify(b['pk']) ? -1 : 1));

test.describe('NH-553 The server remembers an Android phone', () => {
  test('A-1 Register stores the exact letters, the platform and no service; two IDs that differ only in capitals are two phones', async () => {
    once();
    const [r] = calls([put(my.sipho)]);
    expect(my.answerOf(r!)).toEqual(REGISTERED(my.SIGNED_IN));
    expect(r!.rows).toEqual([rowOf(my.A, my.sipho, ID, my.SIGNED_IN)]);
    const ids = [ID, ID.toLowerCase(), ID.toUpperCase()];
    const three = calls(ids.map((id) => put(my.sipho, id)));
    expect(sorted(three.at(-1)!.rows), 'three phones').toEqual(sorted(ids.map((id) => rowOf(my.A, my.sipho, id, my.SIGNED_IN))));
    const next = '2027-01-12T09:00:00.001Z';
    const renewed = calls([put(my.sipho), put(my.at(my.sipho, my.LATER), ID, { now: next })]);
    expect(renewed[1]!.rows, 'the same phone again: one row, renewed').toEqual([rowOf(my.A, my.sipho, ID, my.LATER, next)]);
    // The same text as an iPhone's address and as an Android ID is two phones.
    const hex = my.phone();
    const two = calls([my.register(my.sipho, hex), put(my.sipho, hex), drop(my.sipho, hex)]);
    expect(two.map((x) => x.rows.length)).toEqual([1, 2, 1]);
    expect(two[2]!.rows[0]!['platform'], 'the iPhone stays').toEqual({ S: 'ios' });
    // Every length and sign that is allowed.
    const fine = ['aB3-_:.z', 'x'.repeat(400), 'Zz09_-:.'.repeat(30), '--------', `c0:APA91b${'H'.repeat(130)}`];
    const all = calls(fine.flatMap((id) => [put(my.sipho, id), drop(my.sipho, id)]));
    expect(all.map(my.answerOf)).toEqual(fine.flatMap(() => [REGISTERED(my.SIGNED_IN), [200, { removed: true }]]));
    all.forEach((x, i) => { if (i % 2 === 0) expect(x.rows, 'as sent').toEqual([rowOf(my.A, my.sipho, fine[i / 2]!, my.SIGNED_IN)]); });
  });

  test('A-2 Without a platform everything is as before, and "ios" says the same; a wrong platform, a service with android and a bad ID are refused, nothing is asked of AWS and the value is not repeated', async () => {
    once();
    const plain = calls([my.register(my.sipho), my.remove(my.sipho)]);
    const said_ = calls([my.ask(my.REGISTER, my.sipho, { platform: 'ios', token: my.phone().toUpperCase(), service: 'live' }), my.ask(my.REMOVE, my.sipho, { platform: 'ios', token: my.phone() })]);
    expect(said_.map((r) => [r.value, r.rows]), 'byte for byte').toEqual(plain.map((r) => [r.value, r.rows]));
    expect(plain[0]!.rows[0]).toMatchObject({ pk: { S: `PHONE#${my.hashOf(my.phone())}` }, platform: { S: 'ios' }, service: { S: 'live' } });
    // (Every other answer and row of an iPhone: nh-527.spec.ts, which runs as it did.)

    const cases: [string, my.Step, unknown[]][] = [];
    for (const [route, service] of [[my.REGISTER, { service: 'live' }], [my.REMOVE, {}]] as const) {
      const add = (what: string, body: unknown, name: string) => cases.push([`${route}: ${what}`, my.ask(route, my.sipho, body), field(name)]);
      for (const v of ['IOS', 'Android', 'ANDROID', ' android', 'android\n', 'web', 'PLANTED-1', '', null, 1, true, ['android'], { S: 'android' }]) {
        add(`platform ${JSON.stringify(v)}, an ID`, { platform: v, token: ID }, 'platform');
        add(`platform ${JSON.stringify(v)}, an iPhone's address`, { platform: v, token: my.phone(), ...service }, 'platform');
      }
      add('a wrong platform and a bad token', { platform: 'PLANTED-1', token: 'PLANTED-2' }, 'platform');
      add('an unknown field comes before the platform', { platform: 'PLANTED-1', token: ID, fid: ID }, 'fid');
      add('an ID without a platform is no iPhone', { token: ID, ...service }, 'token');
      add('an ID said to be an iPhone', { platform: 'ios', token: ID, ...service }, 'token');
      for (const [what, token] of Object.entries<unknown>({
        '7 characters': 'PLANTED', '401 characters': 'P'.repeat(401), empty: '', missing: undefined, 'a space inside': `${ID} 1`, 'a space at the end': `${ID} `, 'a new line at the end': `${ID}\n`, 'a slash': `${ID}/1`, 'a plus': `${ID}+1`, 'an at sign': `${ID}@1`, 'a percent sign': `${ID}%41`,
        'a hash sign': `${ID}#1`, 'a quote': `${ID}"1`, 'a letter with an accent': `${ID}é`, 'a null sign': `${ID}\u0000`, nothing: null, 'a number': 1234567890, 'a list': [ID], 'an object': { S: ID },
      })) add(`android, ${what}`, { platform: 'android', token }, 'token');
      for (const v of ['live', 'test', '', null, 'PLANTED-3']) add(`android with the service ${JSON.stringify(v)}`, { platform: 'android', token: ID, service: v }, 'service');
    }
    cases.push(['register: android with a bad ID and a service', my.ask(my.REGISTER, my.sipho, { platform: 'android', token: 'PLANTED', service: 'live' }), field('token')]);
    cases.push(['register: an iPhone still needs its service', my.ask(my.REGISTER, my.sipho, { platform: 'ios', token: my.phone() }), field('service')]);
    expect(judge(cases).at(-1)!.rows, 'nothing is stored').toEqual([]);
  });

  test('A-3 The newer sign-in wins, another company takes the phone over, a paused company registers none, and only the person\'s own row is removed, by the platform too', async () => {
    once();
    for (const [what, tenant, other] of [['a colleague', my.A, my.zodwa], ['somebody of another company', my.B, my.bongani]] as const) {
      const r = calls([put(my.sipho), put(my.at(other, my.LATER)), put(my.sipho), drop(my.sipho), drop(my.at(other, my.LATER))]);
      expect.soft(r.map(my.answerOf), what).toEqual([REGISTERED(my.SIGNED_IN), REGISTERED(my.LATER), [409, { error: 'NEWER_SIGN_IN' }], [200, { removed: false }], [200, { removed: true }]]);
      for (const i of [1, 2, 3]) expect.soft(r[i]!.rows, `${what}: one row, theirs`).toEqual([rowOf(tenant, other, ID, my.LATER)]);
    }
    const paused = my.withClaims(my.sipho, { company_paused: 'true' });
    const r = calls([put(my.sipho), put(paused, `${ID}2`), drop(paused)]);
    expect(r.slice(1).map(my.answerOf), 'paused: none registered, one removed').toEqual([[403, { error: 'Company paused' }], [200, { removed: true }]]);
    judge([['nobody', put(null), FORBIDDEN], ['no company', put(my.withClaims(my.sipho, { tenant_id: undefined })), FORBIDDEN], ['no role', put(my.withClaims(my.sipho, { 'cognito:groups': undefined })), FORBIDDEN], ['no sign-in time', put(my.withClaims(my.sipho, { auth_time: undefined })), FORBIDDEN]]);

    // Remove finds an Android row only when it is told that it is one, and only by the exact letters.
    const hex = my.phone();
    const left = calls([put(my.sipho, hex), my.remove(my.sipho, hex), my.ask(my.REMOVE, my.sipho, { platform: 'ios', token: hex }), put(my.sipho), drop(my.sipho, ID.toLowerCase()), drop(my.sipho)]);
    expect(left.map((x) => x.rows.length)).toEqual([1, 1, 1, 2, 2, 1]);
    expect([1, 2, 4, 5].map((i) => my.bodyOf(left[i]!)), 'what remove says').toEqual([{ removed: false }, { removed: false }, { removed: false }, { removed: true }]);
    const broke = calls([put(my.sipho, ID, { fail: { name: 'InternalServerError', message: 'PLANTED' } }), drop(my.sipho, ID, { fail: { name: 'InternalServerError', message: 'PLANTED' } })]);
    expect(broke.map(my.answerOf), 'AWS fails').toEqual([[500, { error: 'Something went wrong' }], [500, { error: 'Something went wrong' }]]);
  });

  test('A-2 The API description says so: platform is optional, ios or android; the made types follow', async () => {
    once();
    const api = readYaml(readFileSync(join(REPO, 'api', 'openapi.yaml'), 'utf8')) as { paths: Record<string, Record<string, any>> };
    const bodies = [api.paths['/v1/me/phones']!['put'], api.paths['/v1/me/phones/remove']!['post']].map((o) => o!.requestBody.content['application/json'].schema);
    for (const s of bodies) {
      expect.soft([...(s.properties.platform?.enum ?? [])].sort()).toEqual(['android', 'ios']);
      expect.soft(s.required, 'only the phone is always needed').toEqual(['token']);
      const t = s.properties.token;
      expect.soft([t.minLength, t.maxLength], 'the lengths of both kinds').toEqual([8, 400]);
      const re = new RegExp(t.pattern);
      expect.soft([ID, 'a:b.c_d-', my.phone(), my.phone().toUpperCase(), `${ID}/1`, `${ID} `].map((x) => re.test(x)), 'its letters').toEqual([true, true, true, true, false, false]);
    }
    const types = readFileSync(join(REPO, 'pepla-web', 'src', 'app', 'core', 'api', 'openapi.d.ts'), 'utf8');
    for (const name of ['registerMyPhone', 'removeMyPhone']) {
      const at = types.indexOf(`    ${name}: {`);
      expect.soft(types.slice(at, types.indexOf('responses: {', at)), `${name} in the made types`).toMatch(/platform\?: ("ios" \| "android"|"android" \| "ios");/);
    }
  });
});

// ---------------------------------------------------------------- sending (sendPhoneAlert)

/** How each of the two calls for Google's pass can go wrong, and what the run says then (section 4.2). */
const PASS_TROUBLE: Record<string, [GoogleAnswer, 'KEY_REFUSED' | 'ERROR']> = {
  ...Object.fromEntries([400, 401, 403, 404].map((s) => [`${s}`, [googleNo(s, 'PERMISSION_DENIED'), 'KEY_REFUSED']])),
  ...Object.fromEntries([429, 500, 503].map((s) => [`${s}`, [googleNo(s, 'UNAVAILABLE'), 'ERROR']])),
  'a cut line': [{ cut: true }, 'ERROR'], silence: [{ hang: true }, 'ERROR'], 'silence half-way': [{ hang: 'body' }, 'ERROR'],
  '200 with nothing in it': [{ json: {} }, 'ERROR'], '200 that is not JSON': [{ raw: '<html>ok</html>' }, 'ERROR'], '200 with an empty pass': [{ json: { access_token: '', accessToken: '' } }, 'ERROR'], '200 with a pass that is no text': [{ json: { access_token: 1, accessToken: { a: 1 } } }, 'ERROR'],
  '200 that says null': [{ raw: 'null' }, 'ERROR'],
};
const troubles = Object.fromEntries((['first', 'second'] as const).flatMap((call) => Object.entries(PASS_TROUBLE).map(([k, [answer, want]]) => [`${call} call, ${k}`, { google: { [call]: answer } as GooglePlan, want }])));
const stillDown = (k: string) => /silence/.test(k);

test.describe('NH-553 Alerts on Android phones', () => {
  test('A-4 Each of the three alerts goes once to the iPhone and once to the Android phone, with the same words, after the mark; only the services the person has a phone for are contacted', async () => {
    once();
    for (const kind of KINDS) {
      const to = NEWS[kind].to;
      const tables = world({ documents: [NEWS[kind].row()], phones: [...both(to), android('other', NEWS[kind].other), android('colleague', to === HR ? HR2 : EMP2), android('b', HR_B)] });
      const event = NEWS[kind].event();
      const [d, second] = await tell([{ events: [event] }, { events: [event] }], { tables }) as [Done, Done];
      expect.soft([alerted(d), androids(d)], kind).toEqual([[tokenOf('i')], [idOf('a')]]);
      const data = JSON.parse(google(d, 'send')[0]!.body!).message.data;
      expect.soft({ title: data.title, body: data.text }, `${kind}: the words`).toEqual(WORDS[kind]);
      expect.soft(JSON.parse(requests(d)[0]!.body!).aps.alert, `${kind}: the same on the iPhone`).toEqual(WORDS[kind]);
      const { raw: _raw, ...line } = said(d)[0]!;
      expect.soft([line, threw(d), failedAt(d)], kind).toEqual([{ result: 'SENT', reason: undefined, kind, found: 2, sent: 2, gone: 0, failed: 0 }, false, []]);
      expect.soft(marks(d).map((m) => m['pk']), `${kind}: one mark`).toEqual([alertKey(NEWS[kind].type, A, E1)]);
      expect.soft(aws(d, 'PutItem')[0]!.done!, `${kind}: the mark is there before the first alert leaves`).toBeLessThan(Math.min(google(d, 'send')[0]!.n, requests(d)[0]!.n));
      expect.soft([result(second), google(second, 'send').length, connects(second).length], `${kind}: the same news again`).toEqual(['ALREADY', 0, 0]);
    }
    const iphone = await play(waiting(), { tables: world({ phones: [phone('i', HR), android('colleague', HR2)] }) });
    expect.soft([result(iphone), alerted(iphone), google(iphone).length], 'only an iPhone: Google hears nothing').toEqual(['SENT', [tokenOf('i')], 0]);
    const droid = await play(waiting(), { tables: onlyAndroid() });
    expect.soft([result(droid), androids(droid), connects(droid).length, reads(droid)], "only an Android phone: Apple hears nothing and its key is not read").toEqual(['SENT', [idOf('a')], 0, 0]);
    const two = await play({ events: [waiting(), waiting()], copies: true }, { tables: mixed() });
    expect.soft([alerted(two).length, androids(two).length, marks(two).length], 'two at the same moment').toEqual([1, 1, 1]);

    const twelve = Array.from({ length: 12 }, (_, i) => (i % 2 ? phone : android)(`n${i}`, HR, { since: (i + 1) * DAY }));
    const d = await play(waiting(), { tables: world({ phones: [...twelve].reverse() }) });
    const newest = twelve.slice(0, 10).map((p) => String(p['device_token']));
    expect.soft([...alerted(d), ...androids(d)].sort(), 'of 12 phones of both kinds the newest 10').toEqual([...newest].sort());
    expect.soft(said(d)[0]?.found).toBe(10);
  });

  test('A-5 What goes to Google is exactly the body of the spec: fixed words, a kind and an id, and nothing about a person in a body, a header or a log', async () => {
    once();
    for (const kind of KINDS) {
      const event = NEWS[kind].event();
      const tables = world({ documents: [NEWS[kind].row()], phones: both(NEWS[kind].to) });
      for (const p of ['Lerato', '9001015800087', HR.email, ...(kind === 'id_waiting' ? [] : ['blurred'])]) expect(JSON.stringify([event, tables]), `${kind}: ${p} is about`).toContain(p);
      const d = await play(event, { tables }); // googleFaults searches every request, in every story
      const [m] = google(d, 'send');
      expect.soft(JSON.parse(m!.body!), kind).toEqual({
        message: {
          fid: idOf('a'), data: { title: WORDS[kind].title, text: WORDS[kind].body, kind, document_id: 'doc_1770715800000' },
          android: { priority: 'HIGH', ttl: '86400s', restricted_package_name: 'com.naleko.peopleMobile' },
        },
      });
      expect.soft(m!.url, kind).toBe(`https://fcm.googleapis.com/v1/projects/${PROJECT.id}/messages:send`);
    }
  });

  test("A-6 The pass: one signed request that Google can check with AWS, a pass for messages only, fetched beside Apple's, used again for 40 minutes and then made new", async () => {
    once();
    // The signature, the headers, the audience, the encoding and both scopes are worked out in googleFaults for every story; here: that they are there, and how often.
    const ids = docs(5);
    const news = ids.map((document_id) => waiting({ document_id }));
    const steps = await tell([{ events: [news[0]!, news[1]!] }, { events: [news[2]!], shift: 39 * MIN }, { events: [news[3]!], shift: 2 * MIN }, { events: [news[4]!], shift: 39 * MIN }], { tables: world({ phones: both(), documents: documentsOf(ids) }) });
    expect.soft(steps.map(PASS_CALLS), 'calls for a pass: now, after 39, 41 and 80 minutes').toEqual([[1, 1], [0, 0], [1, 1], [0, 0]]);
    const used = steps.map((s) => bearer(google(s, 'send').at(-1)!));
    expect.soft([used[1] === used[0], used[2] === used[1], used[3] === used[2]], 'the same pass, a new one, that one again').toEqual([true, false, true]);
    expect.soft(JSON.parse(google(steps[0]!, 'first')[0]!.body!).subjectToken, 'the signed request is there').toContain('Signature');

    // The 40 minutes count from when the pass was asked for; a pass that could not be had is not kept.
    const failed = await tell([{ events: [news[0]!], google: { second: googleNo(403, 'PERMISSION_DENIED') } }, { events: [news[1]!] }], { tables: world({ phones: [android('a', HR)], documents: documentsOf(ids) }) });
    expect.soft([failed.map(result), failed.map(PASS_CALLS)], 'refused once, then given').toEqual([['KEY_REFUSED', 'SENT'], [[1, 1], [1, 1]]]);

    // Both passes at the same time: Apple's key is read while Google still thinks.
    const slow = await play({ events: [waiting()], google: { first: { delay: 800 } } }, { tables: mixed() });
    expect.soft(aws(slow, 'GetSecretValue')[0]!.n, "Apple's key is read before Google answers").toBeLessThan(google(slow, 'first')[0]!.done!);
  });

  test('A-7 No pass from Google, a person with both kinds: the iPhone is alerted, the run fails with the right word, and its retry sends nothing twice', async () => {
    once();
    for (const [what, { want }, [d, retry]] of await each(troubles, ({ google: g }) => tell([{ events: [waiting()], google: g }, { events: [waiting()] }], { tables: mixed() }))) {
      expect.soft([alerted(d!), androids(d!), marks(d!).length], `${what}: the iPhone, the mark`).toEqual([[tokenOf('i')], [], 1]);
      expect.soft([result(d!), threw(d!), said(d!)[0]?.sent, failedAt(d!)], `${what}: the alarm sees it`).toEqual([want, true, 1, ['google']]);
      expect.soft(firstAt(d!, 'apple') - began(d!), `${what}: the iPhone waits 5 seconds at most`).toBeLessThan(5_000 + SLACK);
      expect.soft(hasAndroid(d!, 'a'), `${what}: the phone stays`).toBe(true);
      expect.soft([result(retry!), connects(retry!).length, google(retry!, 'send').length], `${what}: the retry`).toEqual(['ALREADY', 0, 0]);
    }
  });

  test('A-7 No pass from Google, a person with only an Android phone: no mark, the run fails, and the retry still sends', async () => {
    once();
    for (const [what, { want }, [d, retry]] of await each(troubles, ({ google: g }) => tell([{ events: [waiting()], google: g }, { events: [waiting()] }], { tables: onlyAndroid() }))) {
      expect.soft([result(d!), threw(d!), marks(d!).length, androids(d!), failedAt(d!)], what).toEqual([want, true, 0, [], ['google']]);
      expect.soft(d!.took, `${what}: 5 seconds at most`).toBeLessThan(5_000 + SLACK);
      if (stillDown(what)) expect.soft(d!.took, `${what}: and not given up early`).toBeGreaterThan(4_500);
      expect.soft([result(retry!), androids(retry!), marks(retry!).length], `${what}: the retry sends`).toEqual(['SENT', [idOf('a')], 1]);
    }
  });

  test("A-7 The two calls have 5 seconds together; Apple's key missing: the Android phone is alerted and the run fails; neither pass: no mark", async () => {
    once();
    const [near, over, noKey, neither, down] = await Promise.all([
      tell([{ events: [waiting()], google: { first: { delay: 1_900 }, second: { delay: 1_900 } } }], { tables: mixed() }),
      tell([{ events: [waiting()], google: { first: { delay: 3_000 }, second: { delay: 3_000 } } }], { tables: mixed() }),
      tell([{ events: [waiting()], secret: null }, { events: [waiting()] }], { tables: mixed() }),
      tell([{ events: [waiting()], secret: null, google: { first: googleNo(400, 'INVALID_ARGUMENT') } }, { events: [waiting()], secret: undefined }], { tables: mixed() }),
      tell([{ events: [waiting()], secret: null, google: { first: { cut: true } } }], { tables: mixed() }),
    ]);
    expect.soft([result(near[0]!), alerted(near[0]!).length, androids(near[0]!).length], 'under 4 seconds together: both are alerted').toEqual(['SENT', 1, 1]);
    expect.soft([result(over[0]!), threw(over[0]!), alerted(over[0]!).length, androids(over[0]!).length], '6 seconds together: the iPhone only').toEqual(['ERROR', true, 1, 0]);
    expect.soft(firstAt(over[0]!, 'apple') - began(over[0]!), 'and it did not wait for the sixth').toBeLessThan(5_000 + SLACK);
    expect.soft([result(noKey[0]!), threw(noKey[0]!), connects(noKey[0]!).length, androids(noKey[0]!), marks(noKey[0]!).length, failedAt(noKey[0]!)], "Apple's key is missing").toEqual(['KEY_MISSING', true, 0, [idOf('a')], 1, ['apple']]);
    expect.soft(result(noKey[1]!), 'its retry').toBe('ALREADY');
    for (const [what, d, words] of [['key missing, Google refuses', neither[0]!, ['KEY_MISSING', 'KEY_REFUSED']], ['key missing, Google is down', down[0]!, ['KEY_MISSING', 'ERROR']]] as const) {
      expect.soft([threw(d), marks(d).length, connects(d).length, androids(d).length, failedAt(d)], what).toEqual([true, 0, 0, 0, ['apple', 'google']]);
      expect.soft(words as readonly string[], what).toContain(result(d));
    }
  });

  test('A-8 What Google answers for one phone: only "404 UNREGISTERED" deletes a row, and only while it is the same row; the others are still alerted, nothing is tried twice and the run ends well', async () => {
    once();
    const cases: Record<string, { answer: GoogleAnswer; goes?: true; word?: RegExp; taken?: true }> = {
      '404 UNREGISTERED': { answer: UNREGISTERED, goes: true },
      '404 UNREGISTERED among other details': { answer: { status: 404, json: { error: { code: 404, status: 'NOT_FOUND', details: [{ '@type': 'type.googleapis.com/google.rpc.Help' }, { '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError', errorCode: 'UNREGISTERED' }] } } }, goes: true },
      'registered again in between': { answer: { ...UNREGISTERED, land: { phones: [again('p', HR)] } } },
      'taken over by a colleague in between': { answer: { ...UNREGISTERED, land: { phones: [android('p', HR2)] } }, taken: true },
      'taken over in company B in between': { answer: { ...UNREGISTERED, land: { phones: [android('p', { ...HR, company: B })] } }, taken: true },
      'a plain 404': { answer: googleNo(404, 'NOT_FOUND'), word: /NOT_FOUND/ },
      '404 with the word in its message only': { answer: googleNo(404, 'NOT_FOUND', undefined, 'google-message-nobody-may-log UNREGISTERED') },
      '404 that is not JSON': { answer: { status: 404, raw: '<html>UNREGISTERED</html>' } },
      '404 that says null': { answer: { status: 404, raw: 'null' } },
      '404 with details that are no list': { answer: { status: 404, json: { error: { details: 'UNREGISTERED' } } } },
      '400 INVALID_ARGUMENT': { answer: googleNo(400, 'INVALID_ARGUMENT', 'INVALID_ARGUMENT'), word: /INVALID_ARGUMENT/ },
      '400 with UNREGISTERED': { answer: googleNo(400, 'INVALID_ARGUMENT', 'UNREGISTERED') },
      '403 SENDER_ID_MISMATCH': { answer: googleNo(403, 'PERMISSION_DENIED', 'SENDER_ID_MISMATCH'), word: /SENDER_ID_MISMATCH|PERMISSION_DENIED/ },
      '429': { answer: googleNo(429, 'RESOURCE_EXHAUSTED', 'QUOTA_EXCEEDED') }, '500': { answer: googleNo(500, 'INTERNAL', 'INTERNAL') }, '503': { answer: googleNo(503, 'UNAVAILABLE', 'UNAVAILABLE') }, '503 without words': { answer: { status: 503, raw: '' } },
      'a cut line': { answer: { cut: true } }, silence: { answer: { hang: true } }, 'silence half-way': { answer: { hang: 'body' } },
      'a reason in small letters': { answer: googleNo(500, 'Odd reason 9001015800087', 'odd Reason') }, 'a reason of 41 letters': { answer: googleNo(500, 'A'.repeat(41), 'A'.repeat(41)) },
    };
    const tables = world({ phones: [android('p', HR), android('q', HR, { since: 2 * DAY }), phone('i', HR, { since: 3 * DAY })] });
    for (const [what, c, [d]] of await each(cases, ({ answer }) => tell([{ events: [waiting()], google: { phones: { [idOf('p')]: answer } } }], { tables }))) {
      expect.soft([hasAndroid(d!, 'p'), hasAndroid(d!, 'q'), has(d!, 'i')], `${what}: is the row still there`).toEqual([!c.goes, true, true]);
      expect.soft([androids(d!), alerted(d!)], `${what}: each phone once`).toEqual([['p', 'q'].map(idOf).sort(), [tokenOf('i')]]);
      expect.soft([result(d!), threw(d!), said(d!)[0]?.sent, said(d!)[0]?.gone, said(d!)[0]?.failed], `${what}: the run`).toEqual(['SENT', false, 2, c.goes ? 1 : 0, c.goes ? 0 : 1]);
      expect.soft(failedAt(d!), `${what}: which service failed`).toEqual(c.goes ? [] : ['google']);
      if (c.word) expect.soft(JSON.stringify(d!.lines), `${what}: Google's reason is in the log`).toMatch(c.word);
      expect.soft(/A{41}|odd Reason|Odd reason/.test(JSON.stringify(d!.lines)), `${what}: only a plain short reason`).toBe(false);
      expect.soft(d!.took, `${what}: in time`).toBeLessThan(LIMIT);
    }
    const only = { events: [waiting()], google: { send: UNREGISTERED } };
    const [gone, stuck] = await Promise.all([play(only, { tables: onlyAndroid() }), play({ ...only, fail: { op: 'DeleteItem' } }, { tables: mixed() })]);
    expect.soft([result(gone), hasAndroid(gone, 'a'), threw(gone)], 'the only phone is gone').toEqual(['NOT_SENT', false, false]);
    expect.soft([result(stuck), hasAndroid(stuck, 'a'), threw(stuck)], 'the delete fails').toEqual(['SENT', true, false]);
    const apple = await play({ events: [waiting()], normal: { status: 503, reason: 'ServiceUnavailable' } }, { tables: mixed() });
    expect.soft([result(apple), failedAt(apple), said(apple)[0]?.sent], 'Apple fails: the line says apple').toEqual(['SENT', ['apple'], 1]);
  });

  test('A-8 Google refuses the pass (401, or any other 403): no new alert goes to Google, the iPhones get theirs, the run fails as KEY_REFUSED, and the next run asks for a new pass', async () => {
    once();
    const ids = docs(2);
    const phones = [...['p', 'q', 'r'].map((n, i) => android(n, HR, { since: (i + 1) * DAY })), phone('i', HR), phone('j', HR, { since: 5 * DAY })];
    const refusals: Record<string, GoogleAnswer> = {
      '401': googleNo(401, 'UNAUTHENTICATED'), '401 THIRD_PARTY_AUTH_ERROR': googleNo(401, 'UNAUTHENTICATED', 'THIRD_PARTY_AUTH_ERROR'), '403': googleNo(403, 'PERMISSION_DENIED'), '403 that is not JSON': { status: 403, raw: 'SENDER_ID_MISMATCH' }, '401 without words': { status: 401, raw: '' },
    };
    const cases: Record<string, GooglePlan> = { ...Object.fromEntries(Object.entries(refusals).map(([k, a]) => [k, { send: a }])), '401 for one phone only': { phones: { [idOf('q')]: refusals['401']! } } };
    for (const [what, plan, [d, next]] of await each(cases, (g) => tell([{ events: [waiting({ document_id: ids[0] })], google: g }, { events: [waiting({ document_id: ids[1] })] }], { tables: world({ phones, documents: documentsOf(ids) }) }))) {
      expect.soft([alerted(d!), result(d!), threw(d!), failedAt(d!)], what).toEqual([['i', 'j'].map(tokenOf).sort(), 'KEY_REFUSED', true, ['google']]);
      const firstNo = Math.min(...google(d!, 'send').filter((m) => m.status === 401 || m.status === 403).map((m) => m.done!));
      expect.soft(google(d!, 'send').filter((m) => m.n > firstNo).length, `${what}: nothing starts after the refusal`).toBe(0);
      expect.soft(new Set(google(d!, 'send').map((m) => m.fid)).size, `${what}: nobody is tried twice`).toBe(google(d!, 'send').length);
      expect.soft(['p', 'q', 'r'].map((n) => hasAndroid(d!, n)), `${what}: the phones stay`).toEqual([true, true, true]);
      if (plan.phones) expect.soft(said(d!)[0]!.sent, `${what}: the iPhones at least`).toBeGreaterThanOrEqual(2);
      expect.soft([result(next!), PASS_CALLS(next!), androids(next!).length, reads(next!)], `${what}: the next run, with a new pass from Google and the old one of Apple`).toEqual(['SENT', [1, 1], 3, 0]);
    }
    // A mismatch for one phone is no refusal: the pass is kept.
    const [one, two] = await tell([{ events: [waiting({ document_id: ids[0] })], google: { send: googleNo(403, 'PERMISSION_DENIED', 'SENDER_ID_MISMATCH') } }, { events: [waiting({ document_id: ids[1] })] }], { tables: world({ phones, documents: documentsOf(ids) }) });
    expect.soft([result(one!), androids(one!).length, PASS_CALLS(two!)], 'SENDER_ID_MISMATCH').toEqual(['SENT', 3, [0, 0]]);
    // The other way round: Apple refuses its key, Android phones get theirs and Google's pass is kept.
    const [no, then] = await tell([{ events: [waiting({ document_id: ids[0] })], normal: { status: 403, reason: 'InvalidProviderToken' } }, { events: [waiting({ document_id: ids[1] })] }], { tables: world({ phones, documents: documentsOf(ids) }) });
    expect.soft([result(no!), threw(no!), androids(no!).length, failedAt(no!)], 'Apple refuses').toEqual(['KEY_REFUSED', true, 3, ['apple']]);
    expect.soft([result(then!), PASS_CALLS(then!), reads(then!)], 'the next run').toEqual(['SENT', [0, 0], 1]);
  });

  test('A-9 One service slow or silent: the other one\'s phones are alerted at once, and the whole run stays inside its time', async () => {
    once();
    const ten = Array.from({ length: 10 }, (_, i) => android(`s${i}`, HR, { since: (i + 2) * DAY }));
    const five = [1, 2, 3].flatMap((i) => [phone(`l${i}`, HR, { since: i * DAY }), phone(`t${i}`, HR, { since: i * DAY + MIN, service: 'test' })]);
    const [mute, half, apple, all, slow] = await Promise.all([
      play({ events: [waiting()], google: { send: { hang: true } } }, { tables: mixed() }),
      play({ events: [waiting()], google: { send: { hang: 'body' } } }, { tables: mixed() }),
      play({ events: [waiting()], normal: { hang: true } }, { tables: world({ phones: [...five, android('a', HR)] }) }),
      play({ events: [waiting()], normal: { hang: true }, google: { first: { delay: 2_200 }, second: { delay: 2_200 }, send: { hang: true } } }, { tables: world({ phones: [...five, ...ten.slice(0, 4)] }) }),
      play({ events: [waiting()], google: { first: { delay: 2_200 }, second: { delay: 2_200 }, send: { delay: 4_000 } } }, { tables: world({ phones: ten }) }),
    ]);
    for (const [what, d] of [['Google is silent', mute], ['Google is silent half-way', half]] as const) {
      expect.soft([alerted(d), result(d), threw(d), said(d)[0]?.sent, said(d)[0]?.failed, failedAt(d)], what).toEqual([[tokenOf('i')], 'SENT', false, 1, 1, ['google']]);
      expect.soft(firstAt(d, 'apple') - began(d), `${what}: the iPhone at once`).toBeLessThan(SLACK);
    }
    expect.soft([androids(apple), result(apple), threw(apple), said(apple)[0]?.sent, failedAt(apple)], 'Apple is silent').toEqual([[idOf('a')], 'SENT', false, 1, ['apple']]);
    expect.soft(firstAt(apple, 'google') - began(apple), 'Apple is silent: the Android phone at once').toBeLessThan(SLACK);
    expect.soft([result(all), threw(all), marks(all).length], 'nobody answers').toEqual(['NOT_SENT', false, 1]);
    expect.soft(result(slow), 'ten slow answers').toBe('SENT');
    for (const [what, d] of Object.entries({ mute, half, apple, all, slow })) expect.soft(d.took, `${what}: the run ends within 20 seconds`).toBeLessThan(LIMIT);
  });

  test('A-10 Android is off while GOOGLE_PROJECT is empty or malformed: no call to Google, no failed run, iPhones as before; the log says google_off', async () => {
    once();
    const id = PROJECT.id; const n = PROJECT.number;
    const off = ['', id, `${id}/`, `/${n}`, `${n}/${id}`, `${id}/12a`, `${id}/${n}/1`, `${id} / ${n}`, ` ${id}/${n}`, `${id}/${n}\n`, `Naleko-people/${n}`, `1naleko-people/${n}`, `nalek/${n}`, `naleko-people-/${n}`, `${'n'.repeat(31)}/${n}`, `naleko_people/${n}`, `x.example/${id}/${n}`];
    const cases = Object.fromEntries(off.map((v) => [JSON.stringify(v), v]));
    for (const [what, , [d]] of await each(cases, (v) => tell([{ events: [waiting()] }], { tables: mixed(), env: { GOOGLE_PROJECT: v } }))) {
      expect.soft([google(d!).length, alerted(d!), result(d!), threw(d!), said(d!)[0]?.failed], what).toEqual([0, [tokenOf('i')], 'SENT', false, 0]);
      expect.soft(JSON.stringify(said(d!)[0]?.raw), `${what}: said in the log`).toContain('google_off');
    }
    for (const v of ['', 'not a project']) {
      const [d, again_] = await tell([{ events: [waiting()] }, { events: [waiting()], put: { phones: [phone('i', HR)] } }], { tables: onlyAndroid(), env: { GOOGLE_PROJECT: v } });
      quiet(d!, `only an Android phone, GOOGLE_PROJECT "${v}"`, 'NO_PHONE');
      expect.soft(JSON.stringify(said(d!)[0]?.raw), `only an Android phone, GOOGLE_PROJECT "${v}"`).toContain('google_off');
      expect.soft([result(again_!), alerted(again_!)], 'an iPhone registered since still gets the news').toEqual(['SENT', [tokenOf('i')]]);
    }
    const on = await play(waiting(), { tables: mixed() });
    expect.soft(JSON.stringify(on.lines), 'not said while Android is on').not.toContain('google_off');
    // A test login's Android phone is found all the same (the check on the test system needs it).
    const r = robot(HR);
    const d = await play(waiting(), { tables: world({ phones: [android('a', HR)], employees: [employee(E1, { hr_staff_email: r.email })] }), users: PEOPLE.map((p) => user(p === HR ? r : p)), env: { GOOGLE_PROJECT: '' } });
    expect.soft([result(d), said(d)[0]?.found, marks(d).length, google(d).length, threw(d)], 'a test login, Android off').toEqual(['TEST_LOGIN', 1, 1, 0, false]);
  });

  test('A-11 Test logins reach neither Google nor Apple; the wall between companies, leavers and phones passed on hold for Android rows', async () => {
    once();
    for (const [who, w, f] of [['HR', HR, 'hr_staff_email'], ['the employee', EMP, 'email']] as const) {
      const r = robot(w);
      const d = await play(waiting(), { tables: world({ phones: both(), employees: [employee(E1, { [f]: r.email })] }), users: PEOPLE.map((p) => user(p === w ? r : p)), secret: null });
      expect.soft([result(d), google(d).length, connects(d).length, reads(d), marks(d).length, said(d)[0]?.found, threw(d)], `${who} is a test login`).toEqual(['TEST_LOGIN', 0, 0, 0, 1, 2, false]);
    }
    const now = Date.parse(NOW) / 1000;
    const moved = [card(A), card(B), ...PEOPLE.filter((p) => p !== HR).map((p) => member(p, p.company)), member(HR, B)];
    const behind = { phones: [android('a', HR)] }; // what the index still shows
    const cases: Record<string, [Partial<Step>, Tables, string, string?]> = {
      'the HR person is switched off': [{ users: PEOPLE.map((p) => user(p, p === HR ? { enabled: false } : {})) }, onlyAndroid(), 'SKIPPED sign_in_off'],
      'the HR person has left the pool': [{ users: PEOPLE.filter((p) => p !== HR).map((p) => user(p)) }, onlyAndroid(), 'SKIPPED no_sign_in'],
      'the HR person moved to company B': [{}, { ...onlyAndroid(), tenants: moved }, 'SKIPPED other_company'],
      'the company is paused': [{}, { ...onlyAndroid(), tenants: [card(A, { status: 'PAUSED' }), ...PEOPLE.map((p) => member(p, p.company))] }, 'SKIPPED company'],
      "the document is company B's": [{}, { ...onlyAndroid(), documents: [document({ tenant_id: B })] }, 'SKIPPED document'],
      "a row of company B under A's key": [{}, world({ phones: [android('a', HR, { tenant_id: B })] }), 'NO_PHONE'],
      'passed on to a colleague': [{ old: behind }, world({ phones: [android('a', HR2)] }), 'NO_PHONE'],
      'passed on to company B': [{ old: behind }, world({ phones: [android('a', HR_B)] }), 'NO_PHONE'],
      'signed out': [{ old: behind }, world({ phones: [] }), 'NO_PHONE'],
      'ended a minute ago': [{}, world({ phones: [android('a', HR, { expires_at: now - 60 })] }), 'NO_PHONE'],
      'no end date': [{}, world({ phones: [android('a', HR, { expires_at: undefined })] }), 'NO_PHONE'],
      'the platform in capitals': [{}, world({ phones: [android('a', HR, { platform: 'ANDROID' })] }), 'NO_PHONE'],
      'no platform': [{}, world({ phones: [android('a', HR, { platform: undefined })] }), 'NO_PHONE'],
      'an iPhone without its service': [{}, world({ phones: [phone('a', HR, { service: undefined })] }), 'NO_PHONE'],
    };
    for (const [what, [, , why], [d]] of await each(cases, ([step, tables]) => tell([{ events: [waiting()], ...step }], { tables }))) quiet(d!, what, why);
    // The employee is told of the decision on an Android phone; company B's HR on theirs, in the same warm function after A's.
    const [a, b] = await tell([{ events: [waiting()] }, { events: [waiting({ tenant_id: B, employee_id: 'EMP-0528-9' })] }], { tables: world({ phones: [android('a', HR), android('b', HR_B)], documents: [document(), document({ employee_id: 'EMP-0528-9', tenant_id: B })] }) });
    expect.soft([androids(a!), androids(b!)], 'A, then B').toEqual([[idOf('a')], [idOf('b')]]);
    expect.soft([own(HR) === tokenOf('a'), androidKey(idOf('a')) === String(android('a', HR)['pk'])]).toEqual([false, true]);
  });
});

test.describe('NH-553 The files', () => {
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.name === 'node_modules' ? [] : f.isDirectory() ? files(join(dir, f.name)) : /\.(m?js|cjs|ts)$/.test(f.name) && !/\.test\./.test(f.name) ? [join(dir, f.name)] : []));
  const SETTING = /^\s*GOOGLE_PROJECT\s*=\s*var\.(\w+)\s*$/m;
  const variable = () => SETTING.exec(stripComments(readFileSync(join(REPO, 'infra', 'phone-alerts.tf'), 'utf8')))?.[1] ?? 'GOOGLE_PROJECT is not a setting of sendPhoneAlert';

  test("A-12 Google's addresses stand in one file, and only the shared file that picks the sender uses it", async () => {
    once();
    const code = files(LAMBDA).map((f) => [f.slice(LAMBDA.length + 1), readFileSync(f, 'utf8')] as const);
    expect(code.filter(([, t]) => /\b(sts|iamcredentials|fcm)\.googleapis\.com/.test(t)).map(([f]) => f)).toEqual(['shared/google-push.mjs']);
    expect(code.filter(([, t]) => /from\s*['"][^'"]*google-push\.mjs['"]|import\(\s*['"][^'"]*google-push/.test(t)).map(([f]) => f), 'who uses it').toEqual(['shared/phone-push.mjs']);
    const alert = code.find(([f]) => f === 'sendPhoneAlert/index.mjs')![1];
    expect(alert, 'the alert function picks no sender itself').toMatch(/from\s*['"]\.\.\/shared\/phone-push\.mjs['"]/);
    expect(alert).not.toMatch(/apple-push|google-push/);
    const taken = ['google-push', 'phone-push'].flatMap((f) => [...readFileSync(join(LAMBDA, 'shared', `${f}.mjs`), 'utf8').matchAll(/^import\b[^;]*?['"]([^'"\n]+)['"];?$|\bimport\(\s*['"]([^'"]+)['"]/gm)].map((m) => m[1] ?? m[2]!)).filter((m) => !/^(node:|\.\/)/.test(m));
    expect(taken, 'no new package').toEqual([]);
  });

  test('A-12 Terraform: one setting from one new variable, empty unless a stack says otherwise, and its value for the test system empty or well formed', async () => {
    once();
    const name = variable();
    const all = tfFiles(join(REPO, 'infra'));
    const [v, ...more] = blocks(all, 'variable').filter((b) => b.labels[0] === name);
    expect([Boolean(v), more.length], `the variable ${name}`).toEqual([true, 0]);
    expect([attributes(v!.body).get('type'), attributes(v!.body).get('default')], 'empty is the normal value, so production stays off').toEqual(['string', '""']);
    const dev = [...readFileSync(join(REPO, 'infra', 'env', 'dev.tfvars'), 'utf8').matchAll(new RegExp(`^${name}\\s*=\\s*"([^"]*)"\\s*$`, 'gm'))].map((m) => m[1]!);
    expect(dev.length, 'one line for the test system').toBe(1);
    expect(dev[0]!, 'empty, or <project id>/<number>').toMatch(/^([a-z][a-z0-9-]{4,28}[a-z0-9]\/[0-9]+)?$/);
  });

  test('A-12 On its own pull request the Terraform changes by the variable, its value and the setting, and by nothing else; the role is untouched', async () => {
    once();
    expect(existsSync(join(LAMBDA, 'shared', 'google-push.mjs')), 'the build is there').toBe(true);
    test.skip(!ownPr(), 'Already in develop: later cards may change these files.');
    const start = process.env['GITHUB_ACTIONS'] === 'true' ? git('rev-parse', 'HEAD^1').trim() : git('merge-base', 'HEAD', 'origin/develop').trim();
    const changed = [...git('diff', '--name-only', start, '--').split('\n'), ...git('ls-files', '--others', '--exclude-standard').split('\n')].filter((f) => /\.(tf|tfvars|tftpl)$/.test(f));
    expect(changed.filter((f) => !['infra/phone-alerts.tf', 'infra/variables.tf', 'infra/env/dev.tfvars'].includes(f)), 'no other Terraform file').toEqual([]);
    const name = variable();
    const bare = (t: string) => stripComments(t).split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
    const without = (t: string) => bare(t.replace(SETTING, '').replace(new RegExp(`^variable "${name}" \\{[\\s\\S]*?^\\}`, 'm'), '').replace(new RegExp(`^${name}\\s*=.*$`, 'm'), ''));
    for (const f of changed) expect.soft(without(readFileSync(join(REPO, f), 'utf8')), `${f}: what is left is what was there`).toBe(bare(git('show', `${start}:${f}`)));
    // The role's twelve statements are judged by nh-528.spec.ts AC-18, which runs as it did.
  });
});
