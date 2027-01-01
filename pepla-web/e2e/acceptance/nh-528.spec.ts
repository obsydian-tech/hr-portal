import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { REPO, attributes, blocks, stripComments, tfFiles } from './support/infra-harness';
import { STACKS, resourcesOf } from './support/rec-04/iam';
import { nested } from './support/nh-435/terraform';
import { DOCUMENT_FIELDS, EMPLOYEE_FIELDS, RULES, SECRET, normal } from './support/nh-528/rules.mjs';
import { dev } from './support/nh-528/dev';
import {
  A, B, DAY, DOC, E1, E2, EB, EMP, EMP2, EMP_B, ENV, HR, HR2, HR_B, KEY, KINDS, LAMBDA, MIN, NEWS, NOW, PEOPLE, SEC, WORDS, ago, alertKey, alerted, aws, card, claimsOf, connects, decided,
  document, employee, has, kindsSent, makeKey, marks, member, once as play, own, passOf, phone, phoneKey, requests, result, reviewed, robot, said, tell, tokenOf, user, waiting, world,
  type Answer, type Done, type Kind, type Row, type Step, type Tables, type User, type Who,
} from './support/nh-528/world';

/**
 * NH-528 (PH-08): iPhone alerts when an ID is waiting or has been decided. Spec: onboarding-cards/specs/NH-528.md, AC-1 to AC-19 (AC-20 is by hand).
 * What the tests pin beyond its words: cards/nh-528.md. The real function runs in a Node process of its own against a stand-in AWS that judges each
 * request by the role of section 7, and a stand-in Apple on this machine; nothing here can reach AWS or Apple. `tell` checks in EVERY story what must
 * always hold (support/nh-528/world.ts, faultsOf): only the fixed words, the right headers, a pass that verifies, nothing private in a log or an error,
 * one line for each run, no other way out, nothing left open. AC-19 is the one test on the test system, after merge.
 */
const CARD = 'nh-528';
const once = (): void => { test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs the function on stand-ins or reads files.'); test.setTimeout(90_000); };
const git = (...a: string[]) => execFileSync('git', a, { cwd: REPO, encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 });
const PINS = join(__dirname, 'support', 'pins', 'pins.mjs');
/** Is this the card's own pull request (its build not merged yet)? */
function ownPr(): boolean {
  const r = spawnSync(process.execPath, [PINS, 'own-pr-only', '--card', CARD, '--paths', ['lambda/sendPhoneAlert/index.mjs', 'infra/phone-alerts.tf', `pepla-web/e2e/acceptance/${CARD}.spec.ts`].join(','), '--root', REPO], { cwd: REPO, encoding: 'utf8' });
  const j = JSON.parse(r.stdout || '{}') as { judge?: boolean };
  expect(typeof j.judge, `own-pr-only answers: ${r.stdout}${r.stderr}`).toBe('boolean');
  return j.judge!;
}
/** The files this pull request changes. */
function changed(): string[] {
  const start = process.env['GITHUB_ACTIONS'] === 'true' ? git('rev-parse', 'HEAD^1').trim() : git('merge-base', 'HEAD', 'origin/develop').trim();
  return [...git('diff', '--name-only', start, '--').split('\n'), ...git('ls-files', '--others', '--exclude-standard').split('\n')].filter(Boolean);
}

/** The world for one kind of news. */
const about = (kind: Kind, o: Tables = {}): Tables => world({ documents: [NEWS[kind].row()], ...o });
/** Nobody was alerted, Apple was not contacted, the key was not read and no mark was left; the run ended by itself. */
function quiet(d: Done, what: string, why: string | RegExp): void {
  expect.soft([alerted(d), connects(d).length, aws(d, 'GetSecretValue').length, marks(d).length], `${what}: no alert, no connection, no key read, no mark`).toEqual([[], 0, 0, 0]);
  expect.soft(d.runs.map((r) => r.threw?.name ?? 'ended'), `${what}: the run ends cleanly`).toEqual(d.runs.map(() => 'ended'));
  if (typeof why === 'string') expect.soft(result(d), what).toBe(why); else expect.soft(result(d), what).toMatch(why);
}
const threw = (d: Done) => d.runs.map((r) => Boolean(r.threw));
/** Plays each case in a world of its own, all at the same time. */
const each = async <T>(cases: Record<string, T>, run: (c: T) => Promise<Done>) => Object.entries(await Promise.all(Object.entries(cases).map(async ([k, c]) => [k, await run(c)] as const)).then(Object.fromEntries)) as [string, Done][];

test.describe('NH-528 iPhone alerts about IDs', () => {
  test('AC-1 An ID waits: every live phone of the HR person on the record gets one alert with the agreed words; the employee and other HR people get none', async () => {
    once();
    const phones = [phone('hr one', HR), phone('hr two', HR, { since: DAY }), phone('hr three', HR, { since: 2 * DAY, service: 'test' }), phone('other hr', HR2), phone('employee', EMP), phone('hr of b', HR_B)];
    const mine = ['hr one', 'hr two', 'hr three'].map(tokenOf).sort();
    const cases: Record<string, Tables> = {
      'as it is': world({ phones }),
      'the address on the record in capitals and with spaces': world({ phones, employees: [employee(E1, { hr_staff_email: `  ${HR.email.toUpperCase()} ` })] }),
    };
    for (const [what, d] of await each(cases, (tables) => play(waiting(), { tables }))) {
      expect.soft(alerted(d), `${what}: one alert for each phone of HR`).toEqual(mine);
      expect.soft(requests(d).map((r) => JSON.parse(r.body!)), what).toEqual(mine.map(() => ({ aps: { alert: { title: 'An ID needs checking', body: 'Open Naleko People to check it.' }, sound: 'default' }, kind: 'id_waiting', document_id: DOC })));
      expect.soft(said(d).map(({ raw: _raw, ...l }) => l), what).toEqual([{ result: 'SENT', reason: undefined, kind: 'id_waiting', found: 3, sent: 3, gone: 0, failed: 0 }]);
      expect.soft(threw(d), what).toEqual([false]);
    }
  });

  test('AC-2 HR asks for a new one or accepts: the employee is told with the matching words, HR is not; any other decision tells nobody', async () => {
    once();
    for (const kind of ['id_sent_back', 'id_accepted'] as const) {
      const phones = [phone('mine', EMP), phone('my other', EMP, { since: DAY }), phone('hr', HR), phone('colleague', EMP2)];
      const d = await play(NEWS[kind].event(), { tables: about(kind, { phones }) });
      expect.soft(alerted(d), kind).toEqual(['mine', 'my other'].map(tokenOf).sort());
      expect.soft(requests(d).map((r) => (JSON.parse(r.body!) as any).aps.alert), kind).toEqual([WORDS[kind], WORDS[kind]]);
      expect.soft(kindsSent(d), kind).toEqual([kind]);
      expect.soft(result(d), kind).toBe('SENT');
    }
    for (const word of ['MANUAL_REVIEW', 'APPROVED', 'failed', 'passed', '', ' PASSED', undefined, null, true]) {
      const d = await play(reviewed(word), { tables: world({ documents: [decided(String(word ?? 'PASSED'))] }) });
      quiet(d, `the decision ${JSON.stringify(word)}`, 'SKIPPED event');
      expect.soft(aws(d).length, `the decision ${JSON.stringify(word)}: nothing is read`).toBe(0);
    }
  });

  test('AC-3 Only the agreed parts go to Apple: with a name, an ID number, an address and a reason in the event and the rows, none is in the body, the headers or a log', async () => {
    once();
    // The search itself runs in every story (faultsOf). Here: that it has something to find, and the body to the letter.
    for (const kind of KINDS) {
      const event = NEWS[kind].event();
      const tables = about(kind);
      const about_ = JSON.stringify([event, tables]);
      for (const p of ['Lerato', '9001015800087', HR.email, ...(kind === 'id_waiting' ? [] : ['blurred'])]) expect(about_, `${kind}: ${p} is about`).toContain(p);
      const d = await play(event, { tables });
      expect.soft(requests(d).length, kind).toBe(1);
      const r = requests(d)[0];
      expect.soft(Object.keys(JSON.parse(r?.body ?? '{}')).sort(), kind).toEqual(['aps', 'document_id', 'kind']);
      expect.soft(r?.headers?.['apns-topic'], kind).toBe('com.naleko.peopleMobile');
      expect.soft(JSON.stringify(d.lines), `${kind}: the run is in the log`).toContain('phone_alert');
    }
  });

  test('AC-4 Never twice: the same event again, the same news as a new event, and two at the same moment give one alert for each phone; two people whose documents share an id each get theirs', async () => {
    once();
    const phones = [phone('one', HR), phone('two', HR, { since: DAY }), phone('mine', EMP), phone('hers', EMP2)];
    for (const kind of KINDS) {
      const same = NEWS[kind].event();
      const { steps } = await tell([{ events: [same] }, { events: [same] }, { events: [NEWS[kind].event()], shift: 20 * MIN }], { tables: about(kind, { phones }) });
      expect.soft(steps.map((s) => requests(s).length), `${kind}: again`).toEqual([kind === 'id_waiting' ? 2 : 1, 0, 0]);
      expect.soft(steps.map(result), kind).toEqual(['SENT', 'ALREADY', 'ALREADY']);
      expect.soft(steps.slice(1).flatMap((s) => [...connects(s).map(() => 'connection'), ...threw(s)]), `${kind}: a repeat contacts nobody and ends cleanly`).toEqual([false, false]);
      const two = await play({ events: [NEWS[kind].event(), NEWS[kind].event()], copies: true }, { tables: about(kind, { phones }) });
      expect.soft(requests(two).length, `${kind}: two at once`).toBe(kind === 'id_waiting' ? 2 : 1);
      expect.soft(result(two).split(', ').sort(), `${kind}: two at once`).toEqual(['ALREADY', 'SENT']);
      expect.soft(marks(two).length, `${kind}: one mark`).toBe(1);
    }
    // The document id is only a time.
    const documents = [decided('PASSED'), decided('PASSED', { employee_id: E2 })];
    const both = await tell([{ events: [reviewed('PASSED')] }, { events: [reviewed('PASSED', { employee_id: E2 })] }], { tables: world({ phones, documents }) });
    expect.soft(both.steps.map(alerted), 'two people, one document id').toEqual([[tokenOf('mine')], [tokenOf('hers')]]);
    // Waiting and decided are two pieces of news about one ID.
    const next = await tell([{ events: [waiting()] }, { events: [reviewed('FAILED')], put: { documents: [decided('FAILED')] } }], { tables: world({ phones }) });
    expect.soft(next.steps.map(result), 'waiting, then decided').toEqual(['SENT', 'SENT']);
  });

  test('AC-5 The mark is written before the first send, holds only what the spec says and lasts seven days; after it a failure is not tried again, before it a failure leaves none and a retry still sends', async () => {
    once();
    for (const kind of KINDS) {
      const d = await play(NEWS[kind].event(), { tables: about(kind) });
      const [mark] = marks(d);
      expect.soft(marks(d).length, kind).toBe(1);
      expect.soft(Object.keys(mark ?? {}).sort(), `${kind}: the mark`).toEqual(['alerted_at', 'expires_at', 'pk', 'tenant_id']);
      expect.soft([mark?.['pk'], mark?.['tenant_id']], `${kind}: the mark`).toEqual([alertKey(NEWS[kind].type, A, E1), A]);
      expect.soft(Math.abs(Number(mark?.['expires_at']) - (Date.parse(NOW) + 7 * DAY) / 1000), `${kind}: seven days, in seconds`).toBeLessThan(60);
      const put = aws(d, 'PutItem')[0];
      expect.soft(put?.done ?? Infinity, `${kind}: the mark is there before the first alert leaves`).toBeLessThan(requests(d)[0]?.n ?? 0);
    }
    // After the mark: Apple is down. The alert is lost, not repeated.
    const event = waiting();
    const down = await tell([{ events: [event], normal: { status: 503, reason: 'ServiceUnavailable' } }, { events: [event] }]);
    expect.soft(down.steps.map((s) => [requests(s).length, result(s), ...threw(s)]), 'Apple is down, then a retry').toEqual([[1, 'NOT_SENT', false], [0, 'ALREADY', false]]);
    // Before it.
    const before: Record<string, Partial<Step>> = {
      'no key yet': { secret: null },
      ...Object.fromEntries([['GetItem', 'employees'], ['GetItem', 'documents'], ['AdminGetUser'], ['Query', 'tenants'], ['Query', 'phones'], ['GetItem', 'phones'], ['PutItem', 'phones'], ['GetSecretValue']]
        .map(([op, table]) => [`${op} ${table ?? ''} fails`, { fail: { op: op!, table } }])),
    };
    const told = await Promise.all(Object.entries(before).map(async ([what, bad]) => [what, (await tell([{ events: [event], ...bad }, { events: [event], secret: KEY.secret }])).steps] as const));
    for (const [what, [first, again]] of told) {
      expect.soft([threw(first!), marks(first!).length, alerted(first!), connects(first!).length], `${what}: the run fails, no mark, no alert`).toEqual([[true], 0, [], 0]);
      expect.soft(result(first!), what).toBe(/key|Secret/.test(what) ? 'KEY_MISSING' : 'ERROR');
      expect.soft([alerted(again!), result(again!)], `${what}: the retry sends`).toEqual([[own(HR)], 'SENT']);
    }
    // A decision carries HR's reason and address: a run that fails about one may not say them either (faultsOf looks).
    for (const [what, d] of await each<Partial<Step>>({ 'the sign-in cannot be read': { fail: { op: 'AdminGetUser' } }, 'no key': { secret: null }, 'the key is refused': { normal: { status: 403, reason: 'InvalidProviderToken' } } },
      (bad) => play({ events: [reviewed('FAILED')], ...bad }, { tables: about('id_sent_back') }))) expect.soft(threw(d), `a decision, ${what}`).toEqual([true]);
    // The company card is different: a failed read counts as "off", as for the emails.
    quiet(await play({ events: [event], fail: { op: 'GetItem', table: 'tenants' } }), 'the company card cannot be read', 'SKIPPED company');
  });

  test('AC-6 The wall between companies: news, a document, an HR address or a sign-in of another company alerts nobody; company B\'s own ID alerts company B\'s HR, straight after A\'s too', async () => {
    once();
    const twoCompanies = [...world().tenants!, member(HR, B), member(EMP, B)];
    const moved = (w: Who) => [card(A), card(B), ...PEOPLE.filter((p) => p !== w).map((p) => member(p, p.company)), member(w, B)];
    const cases: Record<string, [unknown, Tables, string | RegExp]> = {
      "an event of company B about A's employee": [waiting({ tenant_id: B }), world(), 'SKIPPED employee'],
      "a decision of company B about A's employee": [reviewed('PASSED', { tenant_id: B }), about('id_accepted'), 'SKIPPED employee'],
      'a company that does not exist': [waiting({ tenant_id: 'ten_01jnh528x0000000000000000x' }), world(), 'SKIPPED company'],
      'something that is no company id': [waiting({ tenant_id: 'TENANT' }), world(), /^SKIPPED (company|event)$/],
      'the document belongs to company B': [waiting(), world({ documents: [document({ tenant_id: B })] }), 'SKIPPED document'],
      'the decided document belongs to company B': [reviewed('PASSED'), world({ documents: [decided('PASSED', { tenant_id: B })] }), 'SKIPPED document'],
      'the HR address on the record is a sign-in of company B': [waiting(), world({ employees: [employee(E1, { hr_staff_email: HR_B.email })] }), 'SKIPPED other_company'],
      'HR moved to company B': [waiting(), world({ tenants: moved(HR) }), 'SKIPPED other_company'],
      'the employee moved to company B': [reviewed('FAILED'), about('id_sent_back', { tenants: moved(EMP) }), 'SKIPPED other_company'],
      'HR is in two companies': [waiting(), world({ tenants: twoCompanies }), 'SKIPPED other_company'],
      'the employee is in two companies': [reviewed('PASSED'), about('id_accepted', { tenants: twoCompanies }), 'SKIPPED other_company'],
      'HR is in no company': [waiting(), world({ tenants: world().tenants!.filter((r) => r['pk'] !== `USER#${HR.sub}`) }), 'SKIPPED other_company'],
      'no company in the event, and no first company set': [waiting({ tenant_id: undefined }), world(), /^SKIPPED (company|event)$/],
    };
    const told = await Promise.all(Object.entries(cases).map(async ([what, [event, tables, why]]) => [what, why, await play(event, { tables })] as const));
    for (const [what, why, d] of told) quiet(d, what, why);

    // Company B in the same warm function, straight after A; a phone's row with company A's key but B's company is not A's.
    const documents = [document(), document({ employee_id: EB, tenant_id: B })];
    const { steps } = await tell([{ events: [waiting()] }, { events: [waiting({ tenant_id: B, employee_id: EB })] }], { tables: world({ documents }) });
    expect.soft(steps.map(alerted), 'A, then B').toEqual([[own(HR)], [own(HR_B)]]);
    expect.soft(marks(steps[1]!).map((m) => m['tenant_id']).sort(), 'each mark carries its company').toEqual([A, B]);
    quiet(await play(waiting(), { tables: world({ phones: [phone('odd', HR, { tenant_id: B })] }) }), "a phone's row of company B under A's key", 'NO_PHONE');

    // Rows and news from before companies: the first company, and only it.
    const bare = (r: Row) => { const { tenant_id: _t, ...rest } = r; return rest; };
    const old = world({ employees: [bare(employee())], documents: [bare(document())] });
    const first = await play(waiting({ tenant_id: undefined }), { tables: old, env: { LEGACY_TENANT_ID: A } });
    expect.soft([alerted(first), result(first)], 'the first company').toEqual([[own(HR)], 'SENT']);
    quiet(await play(waiting({ tenant_id: B }), { tables: old, env: { LEGACY_TENANT_ID: A } }), "an old row and an event of company B", 'SKIPPED employee');
  });

  test('AC-7 A sign-in that is off, not confirmed, gone, not verified or somebody else\'s gets nothing, though its phone is still on file', async () => {
    once();
    const swap = (w: Who, o: Partial<User>) => PEOPLE.map((p) => (p === w ? user(p, o) : user(p)));
    const OFF = /^SKIPPED (sign_in_off|no_sign_in)$/;
    const change: Record<string, [Partial<User>, string | RegExp]> = {
      'switched off': [{ enabled: false }, 'SKIPPED sign_in_off'],
      ...Object.fromEntries(['UNCONFIRMED', 'FORCE_CHANGE_PASSWORD', 'RESET_REQUIRED', 'ARCHIVED', 'COMPROMISED'].map((status) => [`status ${status}`, [{ status }, 'SKIPPED sign_in_off']])),
    };
    const jobs: [string, Kind, User[], string | RegExp][] = [];
    for (const kind of KINDS) {
      const to = NEWS[kind].to;
      for (const [what, [o, why]] of Object.entries(change)) if (kind !== 'id_accepted' || o.enabled === false) jobs.push([`${kind}: ${what}`, kind, swap(to, o), why]);
      jobs.push([`${kind}: gone`, kind, PEOPLE.filter((p) => p !== to).map((p) => user(p)), 'SKIPPED no_sign_in']);
    }
    jobs.push(['HR address not verified', 'id_waiting', swap(HR, { verified: false }), OFF], ['HR address without a word on verified', 'id_waiting', swap(HR, { verified: null }), OFF]);
    jobs.push(["HR's address now belongs to a sign-in with another address", 'id_waiting', swap(HR, { email: 'someone.else@client-one.example', finds: [HR.email] }), OFF]);
    jobs.push(['another sub comes back for the employee', 'id_accepted', swap(EMP, { says: EMP2.sub }), OFF]);
    const told = await Promise.all(jobs.map(async ([what, kind, users, why]) => [what, why, await play(NEWS[kind].event(), { tables: about(kind), users })] as const));
    for (const [what, why, d] of told) quiet(d, what, why);
    // The employee is found by the sub alone: an address that is not verified, or has changed, does not matter.
    const d = await play(reviewed('PASSED'), { tables: about('id_accepted'), users: swap(EMP, { verified: false, email: 'new.address@home.example' }) });
    expect.soft(alerted(d), 'the employee by sub').toEqual([own(EMP)]);
    expect.soft(aws(d, 'AdminGetUser').map((m) => m.input.Username), 'one look at the sign-in').toEqual([EMP.sub]);
  });

  test('AC-7 Nothing about a person is remembered from the run before: in one warm function a phone passed on, a sign-in switched off, a move to another company and another HR person on the record count at once', async () => {
    once();
    const docs = [1, 2, 3, 4, 5].map((i) => `doc_177071580001${i}`);
    const news = docs.map((document_id) => ({ events: [waiting({ document_id })] }));
    const phones = [phone('x', HR), phone('y', HR, { since: DAY })];
    const inA = member(HR, A); const inB = member(HR, B);
    const { steps } = await tell([
      news[0]!,
      { ...news[1]!, put: { phones: [phone('x', HR2), phone('z', HR)] }, old: { phones: [phone('x', HR)] } },
      { ...news[2]!, users: PEOPLE.map((p) => user(p, p === HR ? { enabled: false } : {})) },
      { ...news[3]!, users: PEOPLE.map((p) => user(p)), remove: { tenants: [inA] }, put: { tenants: [inB] } },
      { ...news[4]!, remove: { tenants: [inB] }, put: { tenants: [inA], employees: [employee(E1, { hr_staff_email: HR2.email })] } },
    ], { tables: world({ phones, documents: docs.map((document_id) => document({ document_id })) }) });
    expect.soft(steps.map(result), 'each run looks again').toEqual(['SENT', 'SENT', 'SKIPPED sign_in_off', 'SKIPPED other_company', 'SENT']);
    expect.soft(steps.map(alerted), 'who is alerted').toEqual([['x', 'y'], ['y', 'z'], [], [], ['x']].map((names) => names.map(tokenOf).sort()));
  });

  test('AC-8 Only phones that are the person\'s now: ended, passed to somebody else, unknown kind or taken away since are left out; of 12 the newest 10', async () => {
    once();
    const good = phone('good', HR, { since: 3 * DAY });
    const now = Date.parse(NOW) / 1000;
    const bad: Record<string, [Row, Tables?]> = {
      'ended a minute ago, still in the table': [phone('p', HR, { expires_at: now - 60 })],
      'no end date': [phone('p', HR, { expires_at: undefined })],
      'ended by the number of milliseconds only': [phone('p', HR, { expires_at: now - 1 })],
      'a colleague of the same company has it now, the index is behind': [phone('p', HR2), { phones: [phone('p', HR)] }],
      'somebody of company B has it now, the index is behind': [phone('p', HR_B), { phones: [phone('p', HR)] }],
      'the same person now in company B, the index is behind': [phone('p', { ...HR, company: B }), { phones: [phone('p', HR)] }],
      'an unknown service': [phone('p', HR, { service: 'beta' })],
      'the service in capitals': [phone('p', HR, { service: 'LIVE' })],
      'no service': [phone('p', HR, { service: undefined })],
      'an unknown kind of phone': [phone('p', HR, { platform: 'web' })], // nh-528.3: an Android phone is alerted since NH-553
      'ended by the fresh row, not by the index': [phone('p', HR, { expires_at: now - 60 }), { phones: [phone('p', HR)] }],
    };
    for (const [what, d] of await each(bad, ([row, old]) => play({ events: [waiting()], old }, { tables: world({ phones: [good, row] }) }))) {
      expect.soft(alerted(d), what).toEqual([tokenOf('good')]);
      expect.soft(said(d)[0]?.found, `${what}: found one`).toBe(1);
    }
    const gone = await play({ events: [waiting()], old: { phones: [phone('p', HR)] } }, { tables: world({ phones: [good] }) });
    expect.soft(alerted(gone), 'signed out since, the index is behind').toEqual([tokenOf('good')]);
    quiet(await play({ events: [waiting()], old: { phones: [phone('p', HR)] } }, { tables: world({ phones: [phone('p', HR2)] }) }), 'the only phone has passed on', 'NO_PHONE');
    quiet(await play(waiting(), { tables: world({ phones: [] }) }), 'no phone at all', 'NO_PHONE');

    const twelve = Array.from({ length: 12 }, (_, i) => phone(`n${i}`, HR, { since: (i + 1) * DAY }));
    const d = await play(waiting(), { tables: world({ phones: [...twelve].sort((a, b) => (String(a['pk']) < String(b['pk']) ? -1 : 1)) }) });
    expect.soft(alerted(d), 'the newest ten').toEqual(Array.from({ length: 10 }, (_, i) => tokenOf(`n${i}`)).sort());
    // No phone, then one: nothing was marked, so a later repeat of the news still arrives.
    const { steps } = await tell([{ events: [waiting()] }, { events: [waiting()], put: { phones: [phone('late', HR)] } }], { tables: world({ phones: [] }) });
    expect.soft(steps.map(result), 'a phone registered in between').toEqual(['NO_PHONE', 'SENT']);
  });

  test('AC-9 A live phone goes to Apple\'s live address and a test phone to its test address, one connection for each, the first alone and the rest together', async () => {
    once();
    const phones = [...[1, 2, 3, 4].map((i) => phone(`live ${i}`, HR, { since: i * DAY })), ...[1, 2, 3].map((i) => phone(`test ${i}`, HR, { since: i * DAY + MIN, service: 'test' }))];
    const d = await play({ events: [waiting()], normal: { delay: 150 } }, { tables: world({ phones }) });
    for (const side of ['live', 'test'] as const) {
      const mine = requests(d).filter((r) => r.side === side);
      expect.soft(mine.map((r) => r.token).sort(), side).toEqual(phones.filter((p) => p['service'] === side).map((p) => p['device_token'] as string).sort());
      expect.soft(connects(d).filter((c) => c.side === side).length, `${side}: one connection`).toBe(1);
      const [first, ...rest] = mine;
      expect.soft(rest.filter((r) => r.n < (first?.done ?? Infinity)).length, `${side}: nothing leaves until the first is answered`).toBe(0);
      expect.soft(rest.filter((r) => r.n > Math.min(...rest.map((x) => x.done ?? Infinity))).length, `${side}: the rest leave together`).toBe(0);
    }
    expect.soft(connects(d).map((c) => c.origin).sort()).toEqual(['https://api.push.apple.com', 'https://api.sandbox.push.apple.com']);
    for (const service of ['live', 'test']) {
      const one = await play(waiting(), { tables: world({ phones: [phone('p', HR, { service })] }) });
      expect.soft([connects(one).map((c) => c.side), requests(one).map((r) => r.side)], `only ${service}`).toEqual([[service], [service]]);
    }
  });

  test('AC-10 A phone Apple calls gone is deleted only when Apple\'s time is after the phone was registered and the row is unchanged; a phone Apple calls bad stays', async () => {
    once();
    const reg = Date.parse(ago(60 * MIN));
    const cases: Record<string, [Answer, boolean]> = {
      'gone since half an hour': [{ status: 410, reason: 'Unregistered', timestamp: reg + 30 * MIN }, true],
      'ended since one millisecond after it registered': [{ status: 410, reason: 'ExpiredToken', timestamp: reg + 1 }, true],
      'gone before it registered': [{ status: 410, reason: 'Unregistered', timestamp: reg - 1 }, false],
      'gone the day before it registered': [{ status: 410, reason: 'Unregistered', timestamp: reg - DAY }, false],
      'gone at the moment it registered': [{ status: 410, reason: 'Unregistered', timestamp: reg }, false],
      'gone, no time given': [{ status: 410, reason: 'Unregistered' }, false],
      'gone, an answer without words': [{ status: 410 }, false],
      'gone, an answer that is not JSON': [{ status: 410, raw: '<html>gone</html>' }, false],
      'registered again in between': [{ status: 410, reason: 'Unregistered', timestamp: reg + 30 * MIN, land: { phones: [phone('p', HR, { registered_at: ago(0) })] } }, false],
      'taken over by a colleague in between': [{ status: 410, reason: 'Unregistered', timestamp: reg + 30 * MIN, land: { phones: [phone('p', HR2)] } }, false],
      'taken over in company B in between': [{ status: 410, reason: 'Unregistered', timestamp: reg + 30 * MIN, land: { phones: [phone('p', { ...HR, company: B })] } }, false],
      'a bad token': [{ status: 400, reason: 'BadDeviceToken' }, false],
      'a bad token, with a time': [{ status: 400, reason: 'BadDeviceToken', timestamp: reg + 30 * MIN }, false],
      'not for this app': [{ status: 400, reason: 'DeviceTokenNotForTopic' }, false],
    };
    const phones = [phone('p', HR), phone('q', HR, { since: 2 * DAY })];
    for (const [what, d] of await each(cases, ([answer]) => play({ events: [waiting()], apple: { [tokenOf('p')]: answer } }, { tables: world({ phones }) }))) {
      const [answer, goes] = cases[what]!;
      expect.soft([has(d, 'p'), has(d, 'q')], `${what}: is the row still there`).toEqual([!goes, true]);
      expect.soft([alerted(d), threw(d), result(d)], `${what}: the other phone is alerted, the run ends well`).toEqual([['p', 'q'].map(tokenOf).sort(), [false], 'SENT']);
      expect.soft([said(d)[0]?.sent, said(d)[0]?.gone], `${what}: the count`).toEqual([1, goes ? 1 : 0]);
      if (answer.status === 400) expect.soft([JSON.stringify(d.lines).includes(answer.reason!), said(d)[0]?.failed], `${what}: in the log`).toEqual([true, 1]);
    }
    // The only phone is gone; a delete that fails does not fail the run.
    const only = { events: [waiting()], apple: { [tokenOf('p')]: { status: 410, reason: 'Unregistered', timestamp: reg + MIN } } };
    const d = await play(only, { tables: world({ phones: [phone('p', HR)] }) });
    expect.soft([result(d), has(d, 'p'), ...threw(d)], 'the only phone').toEqual(['NOT_SENT', false, false]);
    const stuck = await play({ ...only, fail: { op: 'DeleteItem' } }, { tables: world({ phones }) });
    expect.soft([result(stuck), ...threw(stuck)], 'the delete fails').toEqual(['SENT', false]);
  });

  test('AC-11 A busy, broken, silent or cut answer for one phone does not stop the others, deletes nothing, does not fail the run and is not tried again; the whole run stays inside its time', async () => {
    once();
    const names = ['a', 'b', 'c'];
    const phones = names.map((n, i) => phone(n, HR, { since: (i + 1) * DAY }));
    const bad: Record<string, Answer> = {
      'too many (429)': { status: 429, reason: 'TooManyRequests' }, 'broken (500)': { status: 500, reason: 'InternalServerError' }, 'closed (503)': { status: 503, reason: 'Shutdown' },
      'an unknown answer (418)': { status: 418, reason: 'not a word 12345 9001015800087' }, 'a long reason': { status: 500, reason: 'A'.repeat(41) }, 'a cut request': { cut: 'stream' }, silence: { hang: true },
    };
    const cases: Record<string, [string, Answer]> = Object.fromEntries(Object.entries(bad).flatMap(([k, a]) => [[`${k}, the first phone`, ['a', a]], [`${k}, a later phone`, ['b', a]]]));
    cases['a cut line, the first phone'] = ['a', { cut: 'line' }];
    const silent = names.flatMap((n, i) => [phone(n, HR, { since: (i + 1) * DAY }), phone(`${n} test`, HR, { since: (i + 1) * DAY + MIN, service: 'test' })]);
    const [told, mute] = await Promise.all([
      each(cases, ([who, answer]) => play({ events: [waiting()], apple: { [tokenOf(who)]: answer } }, { tables: world({ phones }) })),
      play({ events: [waiting()], normal: { hang: true } }, { tables: world({ phones: silent }) }),
    ]);
    for (const [what, d] of told) {
      expect.soft(alerted(d), `${what}: each phone once`).toEqual(names.map(tokenOf).sort());
      expect.soft([result(d), said(d)[0]?.sent, said(d)[0]?.failed, said(d)[0]?.gone, ...threw(d)], what).toEqual(['SENT', 2, 1, 0, false]);
      expect.soft(names.map((n) => has(d, n)), `${what}: every row stays`).toEqual([true, true, true]);
      expect.soft(aws(d, 'DeleteItem').length, `${what}: no delete`).toBe(0);
      const [who, answer] = cases[what]!;
      const r = requests(d).find((x) => x.token === tokenOf(who))!;
      if (answer.hang) {
        const waited = d.time.find((m) => m.what === 'dropped' && m.token === r.token)!.at - r.at;
        expect.soft(waited > 4_500 && waited < 6_500, `${what}: given up after 5 seconds (${Math.round(waited)} ms)`).toBe(true);
      }
      expect.soft(/A{41}|not a word/.test(JSON.stringify(d.lines)), `${what}: only a plain short reason in the log`).toBe(false);
    }
    expect.soft([result(mute), marks(mute).length, ...threw(mute)], 'Apple says nothing at all').toEqual(['NOT_SENT', 1, false]);
    expect.soft(mute.took, 'and the run ends within 20 seconds of sending').toBeLessThan(21_500);
    expect.soft(new Set(requests(mute).map((r) => r.token)).size, 'nobody is tried twice').toBe(requests(mute).length);
  });

  test('AC-12 The pass to Apple is signed with the key, used again for 40 minutes, then made new from a fresh read; no usable key means KEY_MISSING, a failed run and no mark', async () => {
    once();
    const docs = [1, 2, 3, 4].map((i) => `doc_177071580000${i}`);
    const documents = docs.map((document_id) => document({ document_id }));
    const news = docs.map((document_id) => waiting({ document_id }));
    const next = makeKey('KEYID52802', 'TEAMID5282');
    const { steps } = await tell([{ events: [news[0]] }, { events: [news[1]], shift: 39 * MIN, secret: next.secret }, { events: [news[2]], shift: 2 * MIN }, { events: [news[3]], shift: 5 * MIN }], { tables: world({ documents }), keys: [KEY, next] });
    const pass = steps.map((s) => passOf(requests(s)[0]!));
    expect.soft(claimsOf(pass[0]!).head, 'the head').toMatchObject({ alg: 'ES256', kid: KEY.id });
    expect.soft(claimsOf(pass[0]!).body, 'the claims').toEqual({ iss: KEY.team, iat: expect.any(Number) });
    expect.soft(Math.abs(Number(claimsOf(pass[0]!).body['iat']) - steps[0]!.at / 1000), 'made now, in seconds').toBeLessThan(5);
    expect.soft(pass[1] === pass[0], 'after 39 minutes: the same pass').toBe(true);
    expect.soft(claimsOf(pass[2]!).head['kid'], 'after 41 minutes: a new one, from the key as it is now').toBe(next.id);
    expect.soft(Math.abs(Number(claimsOf(pass[2]!).body['iat']) - steps[2]!.at / 1000), 'made now').toBeLessThan(5);
    expect.soft(pass[3] === pass[2], 'and that one is used again').toBe(true);
    expect.soft(steps.map((s) => aws(s, 'GetSecretValue').length), 'reads of the key').toEqual([1, 0, 1, 0]);

    // The key is taken away while a pass is kept: after 40 minutes the old pass is not used on.
    const taken = await tell([{ events: [news[0]] }, { events: [news[1]], shift: 41 * MIN, secret: null }, { events: [news[1]], secret: KEY.secret }], { tables: world({ documents }) });
    expect.soft(taken.steps.map((s) => [result(s), ...threw(s), requests(s).length, marks(s).length]), 'the key is gone when the pass is too old').toEqual([['SENT', false, 1, 1], ['KEY_MISSING', true, 0, 1], ['SENT', false, 1, 2]]);

    const other = JSON.parse(KEY.secret) as Row;
    const rsa = '-----BEGIN PRIVATE KEY-----\nbm90IGEga2V5\n-----END PRIVATE KEY-----\n';
    const bad: Record<string, string | null> = {
      'no secret': null, 'an empty secret': '', 'broken JSON': KEY.secret.slice(0, -20), 'JSON that is no object': '"text"', nothing: 'null', 'no key id': JSON.stringify({ ...other, key_id: undefined }),
      'no team id': JSON.stringify({ ...other, team_id: undefined }), 'no key': JSON.stringify({ ...other, private_key: undefined }), 'a key that is not one': JSON.stringify({ ...other, private_key: rsa }),
    };
    for (const [what, d] of await each(bad, (secret) => play(waiting(), { secret }))) {
      expect.soft([result(d), threw(d), marks(d).length, connects(d).length], what).toEqual(['KEY_MISSING', [true], 0, 0]);
    }
  });

  test('AC-12 A key Apple refuses: KEY_REFUSED and a failed run, no more sends, the key read again next time; a key refused at one address only does not stop the other', async () => {
    once();
    const event = waiting();
    const phones = ['a', 'b', 'c'].map((n, i) => phone(n, HR, { since: (i + 1) * DAY }));
    const later = waiting({ document_id: 'doc_1770715800009' });
    const documents = [document(), document({ document_id: 'doc_1770715800009' })];
    for (const reason of ['InvalidProviderToken', 'ExpiredProviderToken', 'BadCertificate', undefined]) {
      const { steps } = await tell([{ events: [event], normal: { status: 403, reason } }, { events: [event] }, { events: [later] }], { tables: world({ phones, documents }) });
      expect.soft(steps.map(result), `403 ${reason}`).toEqual(['KEY_REFUSED', 'ALREADY', 'SENT']);
      expect.soft(steps.map((s) => threw(s)[0]), `403 ${reason}: the run fails, its retry does not`).toEqual([true, false, false]);
      expect.soft(steps.map((s) => requests(s).length), `403 ${reason}: no more sends, no second try`).toEqual([1, 0, 3]);
      expect.soft(steps.slice(1).flatMap((s) => aws(s, 'GetSecretValue')).length, `403 ${reason}: the key is read again, once`).toBe(1);
      expect.soft(['a', 'b', 'c'].map((n) => has(steps[2]!, n)), `403 ${reason}: the phones stay`).toEqual([true, true, true]);
    }
    // The first phone is alerted and a later one hears that the key is refused: that counts just as much.
    for (const [reason, reads] of [['ExpiredProviderToken', 1], ['BadEnvironmentKeyIdInToken', 0]] as const) {
      const { steps } = await tell([{ events: [event], apple: { [tokenOf('b')]: { status: 403, reason } } }, { events: [later] }], { tables: world({ phones, documents }) });
      expect.soft([result(steps[0]!), ...threw(steps[0]!), result(steps[1]!)], `403 ${reason} on a later phone`).toEqual(['KEY_REFUSED', true, 'SENT']);
      expect.soft(aws(steps[1]!, 'GetSecretValue').length, `403 ${reason} on a later phone: reads of the key by the next run`).toBe(reads);
    }
    // Refused at the first address: a request to the other one may be on its way already, but none starts after the answer.
    const mixed = [phone('t1', HR, { service: 'test' }), phone('l1', HR, { since: DAY }), phone('t2', HR, { since: 2 * DAY, service: 'test' }), phone('l2', HR, { since: 3 * DAY })];
    const stop = await play({ events: [event], normal: { status: 403, reason: 'InvalidProviderToken' } }, { tables: world({ phones: mixed }) });
    const firstNo = Math.min(...requests(stop).map((r) => r.done!));
    expect.soft(requests(stop).filter((r) => r.n > firstNo).length, 'nothing starts after the refusal').toBe(0);
    expect.soft(result(stop)).toBe('KEY_REFUSED');

    for (const [no, yes] of [['test', 'live'], ['live', 'test']] as const) {
      const rows = [phone('n1', HR, { service: no }), phone('n2', HR, { since: DAY, service: no }), phone('y1', HR, { since: 2 * DAY, service: yes }), phone('y2', HR, { since: 3 * DAY, service: yes })];
      const refusal: Answer = { status: 403, reason: 'BadEnvironmentKeyIdInToken' };
      const { steps } = await tell([{ events: [event], apple: { [tokenOf('n1')]: refusal, [tokenOf('n2')]: refusal } }, { events: [later], put: { phones: [] } }], { tables: world({ phones: rows, documents }) });
      const d = steps[0]!;
      expect.soft(requests(d).filter((r) => r.side === yes).map((r) => r.token).sort(), `refused at ${no}: the ${yes} phones get theirs`).toEqual(['y1', 'y2'].map(tokenOf).sort());
      expect.soft(requests(d).filter((r) => r.side === no).length, `refused at ${no}: no more goes there`).toBe(1);
      expect.soft([result(d), said(d)[0]?.sent, ...threw(d)], `refused at ${no}`).toEqual(['KEY_REFUSED', 2, true]);
      expect.soft(['n1', 'n2', 'y1', 'y2'].map((n) => has(d, n)), `refused at ${no}: every row stays`).toEqual([true, true, true, true]);
      expect.soft(aws(steps[1]!, 'GetSecretValue').length, `refused at ${no}: the pass is kept`).toBe(0);
    }
  });

  test('AC-13 Only IDs, and only while the news is still true: other documents, a late "waiting" for a decided ID and a decision that differs from the record alert nobody', async () => {
    once();
    const cases: Record<string, [unknown, Row[]]> = {
      'a late waiting for an accepted ID': [waiting(), [decided('PASSED')]],
      'a late waiting for an ID sent back': [waiting(), [decided('FAILED')]],
      'accepted, but the record says sent back': [reviewed('PASSED'), [decided('FAILED')]],
      'sent back, but the record says accepted': [reviewed('FAILED'), [decided('PASSED')]],
      'decided at another moment': [reviewed('PASSED'), [decided('PASSED', { hr_reviewed_at: '2027-02-10T09:29:58.124Z' })]],
      'no moment in the event': [reviewed('PASSED', { decided_at: undefined }), [decided('PASSED')]],
      'no moment in the event or on the record': [reviewed('PASSED', { decided_at: undefined }), [document({ ocr_status: 'PASSED' })]],
      'no such document': [waiting(), []],
      "the event says ID, the record says bank letter": [waiting({ document_type: 'NATIONAL_ID' }), [document({ document_type: 'BANK_CONFIRMATION' })]],
    };
    for (const type of ['BANK_CONFIRMATION', 'MATRIC_CERTIFICATE', 'TERTIARY_QUALIFICATION', 'national_id', undefined]) {
      cases[`${type} waits`] = [waiting({ document_type: type }), [document({ document_type: type })]];
      cases[`${type} accepted`] = [reviewed('PASSED'), [decided('PASSED', { document_type: type })]];
      cases[`${type} sent back`] = [reviewed('FAILED'), [decided('FAILED', { document_type: type })]];
    }
    for (const [what, d] of await each(cases, ([event, documents]) => play(event, { tables: world({ documents }) }))) quiet(d, what, 'SKIPPED document');
    // The row is read fresh: what a read that is not fresh still shows does not count.
    quiet(await play({ events: [waiting()], old: { documents: [document()] } }, { tables: world({ documents: [decided('PASSED')] }) }), 'decided a moment ago', 'SKIPPED document');
    const fresh = await play({ events: [reviewed('PASSED')], old: { documents: [document()] } }, { tables: about('id_accepted') });
    expect.soft(result(fresh), 'accepted a moment ago').toBe('SENT');

    const odd: Record<string, unknown> = {
      'another source': waiting({}, { source: 'naleko.people' }), 'another type': waiting({}, { 'detail-type': 'document.uploaded' }), 'no employee': waiting({ employee_id: undefined }), 'an empty employee': waiting({ employee_id: '' }),
      'no document': waiting({ document_id: undefined }), 'an employee that is a list': waiting({ employee_id: [E1] }), 'a document that is a number': waiting({ document_id: 1770715800000 }), 'no detail': waiting({}, { detail: undefined }), 'an empty event': {},
    };
    for (const [what, d] of await each(odd, (event) => play(event))) { quiet(d, what, 'SKIPPED event'); expect.soft(aws(d).length, `${what}: nothing is read`).toBe(0); }
  });

  test('AC-14 No HR person on the record or no sign-in for the employee: nobody is told and the run ends cleanly; a company that is paused or has Onboarding off: nothing is read after its card', async () => {
    once();
    const cases: Record<string, [unknown, Tables, string]> = {
      ...Object.fromEntries([undefined, null, '', '   '].map((v) => [`HR on the record is ${JSON.stringify(v)}`, [waiting(), world({ employees: [employee(E1, { hr_staff_email: v })] }), 'SKIPPED no_hr']])),
      ...Object.fromEntries([undefined, null, ''].map((v) => [`the employee's sign-in is ${JSON.stringify(v)}`, [reviewed('PASSED'), about('id_accepted', { employees: [employee(E1, { user_sub: v })] }), 'SKIPPED no_sign_in']])),
      'no such employee': [waiting(), world({ employees: [] }), 'SKIPPED employee'],
    };
    for (const [what, d] of await each(cases, ([event, tables]) => play(event, { tables }))) {
      quiet(d, what, cases[what]![2]);
      expect.soft(aws(d, 'AdminGetUser').length, `${what}: nobody is looked up`).toBe(0);
    }
    const off: Record<string, Row[]> = { paused: [card(A, { status: 'PAUSED' })], 'Onboarding off': [card(A, { modules: ['recruitment', 'help_desk'] })], 'no company card': [] };
    for (const [what, d] of await each(off, (cards) => play(waiting(), { tables: world({ tenants: [...cards, card(B), ...PEOPLE.map((p) => member(p, p.company))] }) }))) {
      quiet(d, what, 'SKIPPED company');
      expect.soft(aws(d).map((m) => `${m.op} ${m.table} ${m.input.Key?.pk?.S}`), `${what}: only the card is read`).toEqual([`GetItem tenants TENANT#${A}`]);
    }
  });

  test('AC-15 Test logins: with a robot on either side no key is read and no connection opened, the mark is written, the line says TEST_LOGIN; one file only talks to Apple', async () => {
    once();
    const jobs = KINDS.flatMap((kind) => ([['the employee', EMP, 'email'], ['HR', HR, 'hr_staff_email']] as const).flatMap(([who, w, field]) => [false, true].map((loud) => ({ kind, who, w, field, loud }))));
    const told = await Promise.all(jobs.map(async ({ kind, who, w, field, loud }) => {
      const r = robot(w);
      const address = loud ? ` ${r.email.toUpperCase()}` : r.email;
      const d = await play(NEWS[kind].event(), { tables: about(kind, { employees: [employee(E1, { [field]: address })] }), users: PEOPLE.map((p) => user(p === w ? r : p)) });
      return [`${kind}: ${who} is a test login${loud ? ', in capitals' : ''}`, kind, d] as const;
    }));
    for (const [what, kind, d] of told) {
      expect.soft([aws(d, 'GetSecretValue').length, connects(d).length, result(d), ...threw(d)], what).toEqual([0, 0, 'TEST_LOGIN', false]);
      expect.soft([marks(d).map((m) => m['pk']), said(d)[0]?.found, said(d)[0]?.sent, said(d)[0]?.kind], `${what}: the mark and the line`).toEqual([[alertKey(NEWS[kind].type, A, E1)], 1, 0, kind]);
    }
    // A test login's sign-in address counts too, whatever the employee's row says; and it holds with the key missing.
    const d = await play(reviewed('PASSED'), { tables: about('id_accepted'), users: PEOPLE.map((p) => user(p === EMP ? robot(p) : p)), secret: null });
    expect.soft([aws(d, 'GetSecretValue').length, connects(d).length, result(d)], 'only the sign-in shows it').toEqual([0, 0, 'TEST_LOGIN']);

    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.name === 'node_modules' ? [] : f.isDirectory() ? files(join(dir, f.name)) : /\.(m?js|cjs|ts)$/.test(f.name) && !/\.test\./.test(f.name) ? [join(dir, f.name)] : []));
    const code = files(LAMBDA).map((f) => [f.slice(LAMBDA.length + 1), readFileSync(f, 'utf8')] as const);
    expect.soft(code.filter(([, t]) => /push\.apple\.com/.test(t)).map(([f]) => f), "Apple's addresses stand in one file").toEqual(['shared/apple-push.mjs']);
    expect.soft(code.filter(([f, t]) => /['"](node:)?http2['"]/.test(t) && (f.startsWith('sendPhoneAlert/') || f === 'shared/apple-push.mjs' || ownPr())).map(([f]) => f), 'node:http2 in one file').toEqual(['shared/apple-push.mjs']);
  });

  test('AC-16 HR\'s decision, the reading of documents and the emails do not change: their code is untouched and nothing of the alerts is in it', async () => {
    once();
    expect(existsSync(join(LAMBDA, 'sendPhoneAlert', 'index.mjs')), 'the function is there').toBe(true);
    const THREE = ['reviewDocumentVerification', 'processDocumentOCR', 'sendNotificationEmail'];
    for (const f of THREE) expect.soft(readFileSync(join(LAMBDA, f, 'index.mjs'), 'utf8'), f).not.toMatch(/apple-push|sendPhoneAlert|PHONES_TABLE/);
    if (ownPr()) expect.soft(changed().filter((f) => THREE.some((t) => f.startsWith(`lambda/${t}/`))), 'files of the three functions this pull request changes').toEqual([]);
  });

  test('AC-17 The employee and the document are read by exactly the fields of section 7, the document and each phone fresh; a missing setting stops the function before it asks for anything', async () => {
    once();
    for (const kind of KINDS) {
      const d = await play(NEWS[kind].event(), { tables: about(kind) });
      const fields = (table: string) => aws(d, 'GetItem', table).map((m) => String(m.input.ProjectionExpression ?? 'EVERYTHING').split(',').map((p: string) => m.input.ExpressionAttributeNames?.[p.trim()] ?? p.trim()).sort());
      expect.soft(fields('employees'), `${kind}: the employee, once`).toEqual([[...EMPLOYEE_FIELDS].sort()]);
      expect.soft(fields('documents'), `${kind}: the document, once`).toEqual([[...DOCUMENT_FIELDS].sort()]);
      expect.soft([...aws(d, 'GetItem', 'documents'), ...aws(d, 'GetItem', 'phones')].map((m) => m.input.ConsistentRead), `${kind}: read fresh`).toEqual([true, true]);
      expect.soft(aws(d, 'AdminGetUser').length, `${kind}: one look at the sign-in`).toBe(1);
      expect.soft(aws(d).filter((m) => m.error), `${kind}: the role allows every request`).toEqual([]);
    }
    for (const name of Object.keys(ENV).filter((k) => !['LEGACY_TENANT_ID', 'GOOGLE_PROJECT'].includes(k))) {
      const d = await play(waiting(), { env: { [name]: '' }, silent: true });
      expect.soft([threw(d), aws(d).length, connects(d).length], `${name} is missing`).toEqual([[true], 0, 0]);
    }
  });

  test('AC-18 The role holds exactly the twelve statements of section 7, on this function alone; the permission lines are declared', async () => {
    once();
    const iam = JSON.parse(execFileSync(process.execPath, [PINS, 'iam', '--root', REPO], { cwd: REPO, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })) as { owners: Record<string, { lines?: string[] }> };
    const unread: string[] = [];
    const have = (iam.owners['infra/aws_iam_role_policy.send_phone_alert']?.lines ?? []).filter((l) => !/^(name|role) =/.test(l)).flatMap((raw) => {
      const m = /^Allow (\S+) (\S+) (.*)$/.exec(raw);
      try { if (m) return [{ action: m[1], resource: m[2], cond: JSON.parse(m[3]!) }]; } catch { /* below */ }
      unread.push(raw);
      return [];
    });
    expect(unread, 'lines that are not a plain "Allow action resource locks"').toEqual([]);
    const [want, got] = [normal(RULES as any), normal(have as any)] as string[][];
    expect.soft({ missing: want!.filter((l) => !got!.includes(l)), extra: got!.filter((l) => !want!.includes(l)) }, 'the rights').toEqual({ missing: [], extra: [] });

    const names = /aws_iam_role\.send_phone_alert\b|naleko-sendPhoneAlert-role/;
    const of = (type: string) => STACKS.flatMap((s) => resourcesOf(s, type)).filter((b) => names.test(b.body));
    expect.soft(of('aws_iam_role_policy').map((b) => b.labels[1]), 'one policy').toEqual(['send_phone_alert']);
    expect.soft(['aws_iam_role_policy_attachment', 'aws_iam_policy_attachment', 'aws_iam_role_policies_exclusive'].flatMap(of).map((b) => b.labels.join('.')), 'nothing attached').toEqual([]);
    const role = resourcesOf('infra', 'aws_iam_role').find((b) => b.labels[1] === 'send_phone_alert');
    const a = attributes(role?.body ?? '');
    expect.soft([a.get('name'), a.get('path'), a.has('managed_policy_arns'), nested(role?.body ?? '', 'inline_policy').length], 'the role').toEqual(['"naleko-sendPhoneAlert-role"', '"/naleko/"', false, 0]);
    expect.soft((a.get('assume_role_policy') ?? '').match(/"[\w.-]+\.amazonaws\.com"|"\*"|"?AWS"?=/g), 'only Lambda takes it on').toEqual(['"lambda.amazonaws.com"']);
    expect.soft(STACKS.flatMap((s) => resourcesOf(s, 'aws_lambda_function')).filter((b) => names.test(attributes(b.body).get('role') ?? '')).map((b) => attributes(b.body).get('function_name')), 'its one function').toEqual(['"sendPhoneAlert"']);
  });

  test('AC-18 The rest of the Terraform: the function and its settings, one rule for both events with its limits, the retries, the log group, one alarm; no secret and no other file', async () => {
    once();
    const one = (type: string, label: string) => { const b = resourcesOf('infra', type).find((x) => x.labels[1] === label); expect(b, `${type}.${label}`).toBeTruthy(); return b!; };
    const pick = (body: string, ...keys: string[]) => { const a = attributes(body); return Object.fromEntries(keys.map((k) => [k, a.get(k)?.replace(/^"(.*)"$/, '$1')])); };
    const FN = 'aws_lambda_function.send_phone_alert';
    const f = one('aws_lambda_function', 'send_phone_alert').body;
    expect.soft(pick(f, 'function_name', 'role', 'handler', 'runtime', 'memory_size', 'timeout')).toEqual({ function_name: 'sendPhoneAlert', role: 'aws_iam_role.send_phone_alert.arn', handler: 'index.handler', runtime: 'nodejs22.x', memory_size: '256', timeout: '30' });
    expect.soft(nested(f, 'tracing_config').map((b) => attributes(b).get('mode')), 'tracing off').toEqual(['"PassThrough"']);
    const settings = Object.fromEntries([...(/variables\s*=\s*\{([\s\S]*?)\}/.exec(stripComments(f))?.[1] ?? '').matchAll(/^\s*"?([A-Z_]+)"?\s*=\s*(.+?)\s*,?\s*$/gm)].map((m) => [m[1]!, m[2]!]));
    expect.soft(settings, 'its eight settings').toEqual({
      EMPLOYEES_TABLE: 'aws_dynamodb_table.employees.name', DOCUMENTS_TABLE: 'aws_dynamodb_table.documents.name', TENANTS_TABLE: 'aws_dynamodb_table.tenants.name', PHONES_TABLE: 'aws_dynamodb_table.phones.name',
      COGNITO_POOL_ID: 'aws_cognito_user_pool.naleko_dev.id', LEGACY_TENANT_ID: 'var.legacy_tenant_id', PUSH_KEY_SECRET: `"${SECRET}"`,
      GOOGLE_PROJECT: expect.stringMatching(/^var\.\w+$/), // nh-528.3; nh-553.spec.ts A-12 judges the variable
    });
    expect.soft(pick(one('aws_cloudwatch_log_group', 'send_phone_alert').body, 'name', 'retention_in_days')).toEqual({ name: '/aws/lambda/sendPhoneAlert', retention_in_days: '30' });

    const targets = resourcesOf('infra', 'aws_cloudwatch_event_target').filter((b) => attributes(b.body).get('arn') === `${FN}.arn`);
    expect(targets.length, 'one thing wakes it').toBe(1);
    const label = /^aws_cloudwatch_event_rule\.(\w+)\.name$/.exec(attributes(targets[0]!.body).get('rule') ?? '')?.[1] ?? '';
    const rule = one('aws_cloudwatch_event_rule', label).body;
    expect.soft(pick(rule, 'name').name).toBe('naleko-phone-alert');
    expect.soft((attributes(rule).get('state') ?? '"ENABLED"').replace(/"/g, ''), 'on').toBe('ENABLED');
    expect.soft((attributes(rule).get('event_pattern') ?? '').replace(/["\s]/g, '').replace(/,(?=[}\]])/g, '')).toMatch(/^jsonencode\(\{source=\[naleko\.onboarding\],?detail-type=\[(document\.waiting,document\.reviewed|document\.reviewed,document\.waiting)\]\}\)$/);
    for (const b of [rule, targets[0]!.body]) expect.soft(attributes(b).get('event_bus_name')).toMatch(/^aws_cloudwatch_event_bus\.naleko_onboarding\.(name|arn)$/);
    expect.soft(nested(targets[0]!.body, 'retry_policy').map((b) => pick(b, 'maximum_retry_attempts', 'maximum_event_age_in_seconds')), 'its limits').toEqual([{ maximum_retry_attempts: '5', maximum_event_age_in_seconds: '3600' }]);
    expect.soft([nested(targets[0]!.body, 'dead_letter_config').length, nested(targets[0]!.body, 'input_transformer').length], 'no failure queue').toEqual([0, 0]);
    const starts = resourcesOf('infra', 'aws_lambda_permission').filter((b) => (attributes(b.body).get('function_name') ?? '').includes(`${FN}.`) || /"sendPhoneAlert"/.test(b.body)).map((b) => pick(b.body, 'action', 'principal', 'source_arn'));
    expect.soft(starts, 'who may start it').toEqual([{ action: 'lambda:InvokeFunction', principal: 'events.amazonaws.com', source_arn: `aws_cloudwatch_event_rule.${label}.arn` }]);
    const retries = resourcesOf('infra', 'aws_lambda_function_event_invoke_config').filter((b) => (attributes(b.body).get('function_name') ?? '').includes(`${FN}.`));
    expect.soft(retries.map((b) => ({ ...pick(b.body, 'maximum_retry_attempts', 'maximum_event_age_in_seconds'), queues: nested(b.body, 'destination_config').length })), 'its own retries').toEqual([{ maximum_retry_attempts: '2', maximum_event_age_in_seconds: '3600', queues: 0 }]);
    const alarms = resourcesOf('infra', 'aws_cloudwatch_metric_alarm').filter((b) => b.body.includes(`${FN}.function_name`) || /FunctionName\s*=\s*"sendPhoneAlert"/.test(b.body));
    expect.soft(alarms.map((b) => pick(b.body, 'namespace', 'metric_name', 'statistic', 'threshold', 'comparison_operator', 'treat_missing_data', 'alarm_actions')), 'one alarm on its errors').toEqual([
      { namespace: 'AWS/Lambda', metric_name: 'Errors', statistic: 'Sum', threshold: '0', comparison_operator: 'GreaterThanThreshold', treat_missing_data: 'notBreaching', alarm_actions: 'module.alarms[*].sns_topic_arn' },
    ]);

    const like = one('aws_cloudwatch_metric_alarm', 'help_desk_me_errors').body;
    expect.soft(alarms.map((b) => ({ ...pick(b.body, 'period', 'evaluation_periods'), on: attributes(b.body).get('actions_enabled') !== 'false' })), 'as often as the help desk alarm, and switched on').toEqual([{ ...pick(like, 'period', 'evaluation_periods'), on: true }]);

    // Terraform neither makes nor holds Apple's key: its name stands in this one file, as a setting and in the role.
    const all = tfFiles(join(REPO, 'infra')).map((p) => [p.split('/').pop()!, stripComments(readFileSync(p, 'utf8'))] as const);
    expect.soft(all.filter(([, t]) => /apple-push-key/.test(t)).map(([n]) => n), 'the name of the secret').toEqual(['phone-alerts.tf']);
    expect.soft(blocks([join(REPO, 'infra', 'phone-alerts.tf')], 'resource').filter((b) => /^aws_(secretsmanager|ssm|dynamodb|kms|sqs)/.test(b.labels[0]!)).map((b) => b.labels.join('.')), 'no secret, table, key or queue is made').toEqual([]);
    if (ownPr()) expect.soft(changed().filter((p) => /\.tf(vars)?$/.test(p)), 'the Terraform this pull request changes').toEqual(['infra/phone-alerts.tf']);
  });

  test('AC-19 @pepla-dev On the test system: an uploaded ID wakes the alert for HR, and HR\'s "send a new one" the alert for the employee; both stop at TEST_LOGIN with a phone found', async ({ page }, info) => {
    test.skip(!ON_DEV, 'Runs on the test system only: the real role, keys, sign-in list, index and mark.');
    test.skip(info.project.name !== 'desktop-1280', 'Runs once per dev run.');
    test.setTimeout(15 * MIN);
    await dev(page);
  });
});
