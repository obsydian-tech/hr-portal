import { marshall, unmarshall } from './support/nh-435/fake-aws/util-dynamodb.mjs';
import { ON_DEV, expect, test } from './support/fixtures';
import { company, eventOf, item, makeCaller, mark, question, type Row } from './support/nh-458/world';
import { callOf } from './support/nh-458/calls';
import { FACTORY, HELP_DESK, PEOPLE, runSeed } from './support/nh-459/seed';
import { devEmployeesApi, watchIdToken } from './support/nh-411/company-name';
import {
  A, B, GOOD, GOOD_KEPT, OLD, PHONE, T, WHO,
  active, always, ask, bodyOf, confirm, copy, gate, getAll, getOne, hrList, library, limitCall, list, mine, neverHalfOpen, ok, one, oneOf, openRows, opening, pair, play, privateRows, problems, put, questions, read,
  readyCall, refusal, refusedAt, saved, say, send, settingRows, signInReads, someone, standIn, standard, statusOf, today, uploadFor, versions, writes,
  type Desk, type Entry, type Played, type Step,
} from './support/nh-470/world';

/**
 * NH-470 (HD-13, red): the two private people, opening the help desk to staff and closing it, the checklist before it, and who stands in when HR is
 * away. Spec onboarding-cards/specs/NH-470.md (spec check round 2 PASS). What these tests pin beyond the spec is in cards/nh-470.md (T-470.n).
 *
 * This file: AC-1 to AC-15, the server, and the test system's seed. They run the real helpDeskHr and helpDeskMe in one plain Node process against
 * nh-458's stand-in AWS, which refuses whatever the calling function's own role would refuse. They run once, at 1280, before merge, with no browser.
 * AC-16 to AC-20, the pages, are in nh-470-page.spec.ts. AC-21, the one dev test, is at the end here.
 */
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs a function.');
const clone = <V>(v: V): V => JSON.parse(JSON.stringify(v)) as V;
const people = (r: Played): any[] => active(r, 'PRIVATE')?.value.people;
const NOT_THERE = 'nobody-a';
const [SAME, STRANGER, NO_SIGN_IN, BOTH_HR, TWO, NOT_CONFIRMED] = ['people.1.person_id SAME_PERSON', 'UNKNOWN_PERSON', 'NO_SIGN_IN', 'people ONE_OUTSIDE_HR', 'people TWO_NEEDED', 'people NOT_CONFIRMED'];

test.describe('NH-470 private people, opening and stand-ins (runs helpDeskHr and helpDeskMe once, at 1280)', () => {
  test.describe.configure({ timeout: 300_000 });

  // ------------------------------------------------------------------------------------------------ AC-1
  test('AC-1 Two people: the server keeps its own copy of name, job, email and "in HR"; copies in the body are ignored; none or one saves while closed', async () => {
    once();
    const lies = { name: 'Marked liar', job_title: 'Marked job', email: 'marked@else.example', in_hr: false };
    const swapped = pair({ ...one('hr-a'), ...lies }, { ...one('other-a'), ...lies, in_hr: true });
    const steps = [
      put('private', 0, GOOD), getOne('private'), getAll(), put('private', 1, swapped), put('private', 2, pair(one('titled-a'), one('other-a', ' +27 82 555 0134 '))),
      put('private', 3, pair(one('hr2-a'), one('nomail-a'))), put('private', 4, pair(one('other-a'))), put('private', 5, pair(one('hr-a'))), put('private', 6, pair()), standard('private', 7),
      versions('private'),
    ];
    const r = play(steps);
    always(r, ['Marked']);
    steps.slice(0, -1).forEach((_s, i) => ok(r[i]!, `step ${i + 1}`));
    expect(active(r[0]!, 'PRIVATE').value, 'one in HR, one outside').toEqual(GOOD_KEPT);
    expect(oneOf(r[1]!, 'private'), 'read back, not confirmed, and "confirmed" stands beside the value').toMatchObject({ version: 1, value: GOOD_KEPT, confirmed: false });
    expect(bodyOf(r[2]!).settings.private, 'the same among all nine').toMatchObject({ value: GOOD_KEPT, confirmed: false });
    expect(Object.keys(bodyOf(r[2]!).settings).filter((w) => 'confirmed' in bodyOf(r[2]!).settings[w]), 'only this setting is ever confirmed').toEqual(['private']);
    expect(active(r[3]!, 'PRIVATE').value, 'the page sends back what it read: never what the body says').toEqual(GOOD_KEPT);
    expect(people(r[4]!), 'two outside HR, one of them with an HR job title').toEqual([copy('titled-a', false, { job_title: 'HR manager' }), copy('other-a', false, { phone: '+27 82 555 0134' })]);
    expect(people(r[5]!), 'in HR though they work at the front desk; someone with no email and no job').toEqual([copy('hr2-a', true, { job_title: 'Receptionist' }), copy('nomail-a', false, { email: null, job_title: null })]);
    expect([r[6]!, r[7]!].map((x) => people(x)), 'one person, outside HR or in it').toEqual([[copy('other-a', false)], [copy('hr-a', true)]]);
    expect([people(r[8]!), people(r[9]!)], 'nobody').toEqual([[], []]);
    expect(bodyOf(r[10]!).versions.map((v: any) => [v.version, v.confirmed]), 'every version says it was not confirmed').toEqual([8, 7, 6, 5, 4, 3, 2, 1].map((n) => [n, false]));
    // Beside the four copies the page sends back, no other key.
    const odd: [string, unknown, (string | number)[]][] = [
      ['confirmed on the value', { ...GOOD, confirmed: true }, ['confirmed']], ['confirmed on a person', pair({ ...one('hr-a'), confirmed: true }, one('other-a')), ['people', 0]],
      ['a sign-in on a person', pair(one('hr-a'), { ...one('other-a'), user_sub: 'sub-other-a' }), ['people', 1]], ['one more key', { ...GOOD, note: 'x' }, ['note']],
    ];
    const no = play(odd.map(([, v]) => put('private', 0, v)));
    always(no);
    odd.forEach(([what, , where], i) => expect.soft(refusedAt(no[i]!, where), what).toBe('refused'));
    expect(settingRows(no.at(-1)!), 'nothing written').toEqual([]);
  });

  // ------------------------------------------------------------------------------------------------ AC-2
  test('AC-2 Refusals: each row of the table with its path and code, all of them said at once, and nothing written', async () => {
    once();
    const other = one('other-a');
    const cases: [string, unknown, string[]][] = [
      ['the same person twice', pair(other, one('other-a', '083 555 0199')), [SAME]],
      ['a leaver', pair(one('leaver-a'), other), [`people.0.person_id ${STRANGER}`]], ['someone withdrawn', pair(other, one('withdrawn-a')), [`people.1.person_id ${STRANGER}`]],
      ['a stranger', pair(one(NOT_THERE), other), [`people.0.person_id ${STRANGER}`]], ['company B\'s person', pair(one('second-b'), other), [`people.0.person_id ${STRANGER}`]],
      ['no sign-in', pair(other, one('nosign-a')), [`people.1.person_id ${NO_SIGN_IN}`]],
      ['both unfit', pair(one('leaver-a'), one('nosign-a')), [`people.0.person_id ${STRANGER}`, `people.1.person_id ${NO_SIGN_IN}`]],
      ['a stranger alone', pair(one(NOT_THERE)), [`people.0.person_id ${STRANGER}`]],
      ['both in HR', pair(one('hr-a'), one('hr2-a')), [BOTH_HR]], ['both in HR, one switched off', pair(one('hr-a'), one('off-a')), [BOTH_HR]],
    ];
    const phones: [string, unknown, string][] = [
      ['empty', '', 'REQUIRED'], ['only spaces', '   ', 'REQUIRED'], ['missing', undefined, 'REQUIRED'], ['8 digits', '1234 5678', 'BAD_PHONE'], ['16 digits', '1234567890123456', 'BAD_PHONE'], ['letters', '082 555 01AB', 'BAD_PHONE'],
      ['a dash', '082-555-0134', 'BAD_PHONE'], ['a plus in the middle', '082+5550134', 'BAD_PHONE'], ['a number, not words', 825550134, 'BAD_PHONE'],
    ];
    const ids: [string, unknown][] = [['empty', ''], ['too long', 'x'.repeat(65)], ['a space', 'a b'], ['a hash', 'x#PROFILE'], ['a number', 7], ['missing', undefined]];
    const steps = [
      ...cases.map(([, v]) => put('private', 0, v)), ...phones.map(([, p]) => put('private', 0, pair(one('hr-a'), { person_id: 'other-a', phone: p }))),
      ...ids.map(([, id]) => put('private', 0, pair(one('hr-a'), { person_id: id, phone: PHONE }))), put('private', 0, pair(one('hr-a'), other, one('titled-a'))),
      ...['123456789', '+123456789012345'].map((p) => put('private', 0, pair(one('other-a', p)))),
    ];
    const r = play(steps);
    always(r);
    cases.forEach(([what, , want], i) => expect.soft(refusal(r[i]!), what).toBe(`400 INVALID_SETTING ${want.join(', ')}`));
    phones.forEach(([what, , code], i) => expect.soft(refusal(r[cases.length + i]!), `phone: ${what}`).toBe(`400 INVALID_SETTING people.1.phone ${code}`));
    const shapes = r.slice(cases.length + phones.length, -2);
    shapes.slice(0, -1).forEach((x, i) => expect.soft(refusedAt(x, ['people', 1, 'person_id']), `id: ${ids[i]![0]}`).toBe('refused'));
    expect.soft(refusedAt(shapes.at(-1)!, ['people']), 'three people').toBe('refused');
    for (const x of shapes) expect.soft(x.calls.filter((c) => /#PERSON#/.test(JSON.stringify(c.input))).length, 'nobody\'s record is read for a bad list').toBe(0);
    ok(r.at(-2)!, '9 digits'); expect(refusal(r.at(-1)!), '15 digits fit too, but the version moved').toBe('409 STALE_VERSION');
    // A stranger and company B's person: exactly the same answer.
    expect(r[4]!.value.body, 'company B\'s person is answered like nobody').toBe(r[3]!.value.body);
    expect(settingRows(r.at(-3)!), 'nothing written by any of them').toEqual([]);
  });

  test('AC-2 Everyone is checked at every save, also someone already in the list; an outside route outside South Africa is refused; company B cannot name company A\'s person', async () => {
    once();
    const desk = privateRows(GOOD_KEPT);
    const left = { core_people: [someone(A, 'other-a', { status: 'LEFT' })] };
    const r = play([
      put('private', 1, GOOD_KEPT, WHO.admin, { put: left }), put('private', 1, GOOD_KEPT),
      put('private', 0, { people: [], outside_route: true }, WHO.adminB, { put: { tenants: [company(B, { country: 'ZW' })] } }),
      put('private', 0, { people: [one('other-a')], outside_route: false }, WHO.adminB), put('private', 0, { people: [one(NOT_THERE)], outside_route: false }, WHO.adminB),
    ], desk);
    always(r);
    expect(refusal(r[0]!), 'someone already named who left').toBe(`400 INVALID_SETTING people.1.person_id ${STRANGER}`);
    expect(refusal(r[1]!), 'and again at the next save').toBe(`400 INVALID_SETTING people.1.person_id ${STRANGER}`);
    expect(refusedAt(r[2]!, ['outside_route']), 'the CCMA is South African').toBe('refused');
    expect(r[3]!.value.body, 'company B naming A\'s person').toBe(r[4]!.value.body);
    expect(active(r.at(-1)!, 'PRIVATE').version, 'company A\'s list did not move').toBe(1);
  });

  // ------------------------------------------------------------------------------------------------ AC-3
  test('AC-3 The help desk cannot be opened without two people who are right at this moment and confirmed; each time an employee still gets 403 NOT_OPEN', async () => {
    once();
    const confirmed = { confirmed: true };
    const kept = (...p: unknown[]) => privateRows(pair(...p), confirmed);
    const [hr, out] = GOOD_KEPT.people;
    const cases: [string, Desk, Partial<Step>, string[]][] = [
      ['nobody saved', [], {}, [NOT_CONFIRMED, TWO]], ['none', kept(), {}, [TWO]], ['one', kept(out), {}, [TWO]], ['two in HR', kept(hr, copy('hr2-a', true)), {}, [BOTH_HR]],
      ['two in HR, though the copy says one is outside', kept(hr, copy('hr2-a', false)), {}, [BOTH_HR]], ['two in HR, one switched off', kept(hr, copy('off-a', false)), {}, [BOTH_HR]],
      ['the same person twice', kept(out, out), {}, [SAME]],
      ['one left since', kept(hr, out), { put: { core_people: [someone(A, 'other-a', { status: 'LEFT' })] } }, [`people.1.person_id ${STRANGER}`]],
      ['one was withdrawn since', kept(hr, out), { put: { core_people: [someone(A, 'hr-a', { status: 'WITHDRAWN' })] } }, [`people.0.person_id ${STRANGER}`]],
      ['one lost their record', kept(hr, out), { remove: { core_people: [{ pk: `TENANT#${A}#PERSON#other-a`, sk: 'PROFILE' }] } }, [`people.1.person_id ${STRANGER}`]],
      ['one lost their sign-in', kept(hr, out), { put: { core_people: [someone(A, 'other-a', { sub: '' })] } }, [`people.1.person_id ${NO_SIGN_IN}`]],
      ['the outside one joined HR', kept(hr, out), { users: hrList({ 'other-a': 'in' }) }, [BOTH_HR]], ['and is switched off', kept(hr, out), { users: hrList({ 'other-a': 'off' }) }, [BOTH_HR]],
      ['two good people nobody confirmed', privateRows(GOOD_KEPT), {}, [NOT_CONFIRMED]], ['"confirmed" inside the value', privateRows({ ...GOOD_KEPT, confirmed: true }), {}, [NOT_CONFIRMED]],
      ['"confirmed" that is not true', privateRows(GOOD_KEPT).map((x) => ({ ...x, confirmed: 'true' })), {}, [NOT_CONFIRMED]],
    ];
    for (const [what, desk, change, want] of cases) {
      const r = play([opening(0, true, WHO.admin, change), mine(), opening(1, true, WHO.admin), mine()], [...desk, ...(what === 'none' ? openRows(false) : [])]);
      always(r);
      neverHalfOpen(r);
      const by = what === 'none' ? r[2]! : r[0]!; // Once with an OPEN row that says closed, else with none yet.
      expect.soft(refusal(by), what).toBe(`409 NOT_READY_TO_OPEN ${[...want].sort().join(', ')}`);
      for (const x of [r[1]!, r[3]!]) expect.soft([gate(x), bodyOf(x)?.error], `${what}: an employee`).toEqual(['403', 'NOT_OPEN']);
      expect.soft(settingRows(r.at(-1)!).length, `${what}: nothing written`).toBe(settingRows({ rows: [...desk, ...(what === 'none' ? openRows(false) : [])] } as Played).length);
    }
  });

  // ------------------------------------------------------------------------------------------------ AC-4
  test('AC-4 Confirm: a new version with fresh copies, by whoever confirms; any later save or back to standard clears it; confirmed again it is one more version', async () => {
    once();
    const stale = pair(copy('hr-a', true, { name: 'Old name', email: 'old@nh458.example' }), copy('other-a', false, { job_title: 'Old job' }));
    const r = play([
      confirm(1), getOne('private'), getAll(), confirm(2, WHO.hrAdmin), put('private', 3, GOOD_KEPT), confirm(4), standard('private', 5), versions('private'), getOne('private', WHO.hr),
    ], privateRows(stale));
    always(r);
    ok(r[0]!, 'confirm');
    expect(bodyOf(r[0]!), 'what it answers').toEqual({ version: 2, value: GOOD_KEPT, confirmed: true, saved_at: T.save, saved_by_name: `First-admin-a ${mark(A)}-admin-a` });
    const row = active(r[0]!, 'PRIVATE');
    expect([row.version, row.confirmed, row.saved_by, row.value], 'the row').toEqual([2, true, WHO.admin.sub, GOOD_KEPT]);
    expect(oneOf(r[1]!, 'private')).toMatchObject({ version: 2, confirmed: true, value: GOOD_KEPT });
    expect(bodyOf(r[2]!).settings.private).toMatchObject({ version: 2, confirmed: true });
    ok(r[3]!, 'confirmed again, by another Administrator');
    ok(r[4]!, 'the same two saved again'); expect(!!active(r[4]!, 'PRIVATE').confirmed, 'a save clears it, though nothing changed').toBe(false);
    ok(r[5]!, 'confirm'); ok(r[6]!, 'back to standard'); expect(!!active(r[6]!, 'PRIVATE').confirmed).toBe(false);
    expect(bodyOf(r[7]!).versions.map((v: any) => [v.version, v.confirmed, v.saved_by]), 'the history says who confirmed').toEqual([
      [6, false, WHO.admin.sub], [5, true, WHO.admin.sub], [4, false, WHO.admin.sub], [3, true, WHO.hrAdmin.sub], [2, true, WHO.admin.sub], [1, false, WHO.admin.sub]]);
    expect(bodyOf(r[7]!).versions.every((v: any) => !('confirmed' in v.value)), 'beside the value, never inside it').toBe(true);
    expect(oneOf(r[8]!, 'private').confirmed, 'HR reads it too').toBe(false);
  });

  test('AC-4 Confirm by one of the two people themselves; refused for anyone who is not right now, for an older copy and for an odd version', async () => {
    once();
    const mineToo = pair(copy('admin-a', false), copy('hr-a', true));
    const [hr, out] = GOOD_KEPT.people;
    const cases: [string, unknown, Partial<Step>, string][] = [
      ['nobody', pair(), {}, TWO], ['one', pair(out), {}, TWO], ['two in HR', pair(hr, copy('hr2-a', true)), {}, BOTH_HR], ['two in HR, one switched off', pair(hr, copy('off-a', false)), {}, BOTH_HR], ['the same twice', pair(out, out), {}, SAME],
      ['one left', GOOD_KEPT, { put: { core_people: [someone(A, 'other-a', { status: 'LEFT' })] } }, `people.1.person_id ${STRANGER}`], ['one lost their sign-in', GOOD_KEPT, { put: { core_people: [someone(A, 'hr-a', { sub: '' })] } }, `people.0.person_id ${NO_SIGN_IN}`],
      ['one joined HR', GOOD_KEPT, { users: hrList({ 'other-a': 'in' }) }, BOTH_HR],
    ];
    for (const [what, value, change, want] of cases) {
      const [r] = play([confirm(1, WHO.admin, change)], privateRows(value));
      always([r!]);
      expect.soft(refusal(r!), what).toBe(`409 NOT_READY_TO_CONFIRM ${want}`);
      expect.soft(settingRows(r!).length, `${what}: nothing written`).toBe(2);
    }
    const odd = [undefined, null, '1', 1.5, -1, true];
    const r = play([...odd.map((v) => confirm(v)), confirm(0), confirm(2), confirm(1)], privateRows(mineToo));
    always(r);
    odd.forEach((v, i) => expect.soft([statusOf(r[i]!), bodyOf(r[i]!).error, bodyOf(r[i]!).field], `expected_version ${v}`).toEqual([400, 'INVALID_FIELD', 'expected_version']));
    for (const x of r.slice(odd.length, -1)) expect.soft(bodyOf(x), 'an older or newer copy').toEqual({ error: 'STALE_VERSION', version: 1 });
    ok(r.at(-1)!, 'one of the two confirms');
    const [none] = play([confirm(0)]);
    expect(refusal(none!), 'never saved').toBe(`409 NOT_READY_TO_CONFIRM ${TWO}`);
  });

  // ------------------------------------------------------------------------------------------------ AC-5
  test('AC-5 Open and close: an employee is in at their next call and out at the next after closing; closing works whatever the two people are; nothing is deleted; HR and someone named still read', async () => {
    once();
    const q = [...ask('q-old', 'pay', T.before), ...ask('q-other', 'leave', T.before)];
    const named = topicsWith({ pay: [{ kind: 'person', id: 'named-a', since: OLD }] });
    const desk = [...privateRows(GOOD_KEPT), ...saved(A, 'TOPICS', named), ...q];
    const steps = [
      mine(), opening(0), confirm(1), opening(0), mine(), today(WHO.named), mine(WHO.manager), opening(1), // 0-7: opened again while open
      opening(2, false, WHO.admin, { put: { core_people: [someone(A, 'other-a', { status: 'LEFT' })] } }), mine(), today(WHO.named), today(WHO.hr), // 8-11
      read('q-old', WHO.hr), read('q-old', WHO.named), read('q-other', WHO.named), opening(3, false), opening(4), mine(), getOne('open'), // 12-18
    ];
    const r = play(steps, desk);
    always(r);
    neverHalfOpen(r);
    expect([gate(r[0]!), refusal(r[1]!)], 'before').toEqual(['403', `409 NOT_READY_TO_OPEN ${NOT_CONFIRMED}`]);
    ok(r[2]!, 'confirm'); ok(r[3]!, 'open');
    expect(bodyOf(r[3]!)).toEqual({ version: 1, open: true });
    expect([active(r[3]!, 'OPEN').value, active(r[3]!, 'OPEN').saved_by], 'who opened it').toEqual([{ open: true }, WHO.admin.sub]);
    expect([gate(r[4]!), statusOf(r[5]!), bodyOf(r[5]!), gate(r[6]!)], 'staff are in').toEqual(['open', 200, { answers: true }, 'open']);
    expect(bodyOf(r[7]!), 'opened again: a new version').toEqual({ version: 2, open: true });
    expect(bodyOf(r[8]!), 'closed, though one of the two has left').toEqual({ version: 3, open: false });
    expect([r[9]!, r[10]!].map((x) => [gate(x), bodyOf(x)?.error]), 'staff are out at once, someone named too').toEqual([['403', 'NOT_OPEN'], ['403', 'NOT_OPEN']]);
    expect(statusOf(r[11]!), 'HR is not').toBe(200);
    expect([r[12]!, r[13]!, r[14]!].map(gate), 'HR reads the older question; the named person theirs by its address, no other').toEqual(['open', 'open', '404']);
    expect(bodyOf(r[15]!), 'closing what is closed').toEqual({ version: 4, open: false });
    expect(refusal(r[16]!), 'and not open again with someone who left').toBe(`409 NOT_READY_TO_OPEN people.1.person_id ${STRANGER}`);
    expect(oneOf(r[18]!, 'open')).toMatchObject({ version: 4, value: { open: false }, saved_by_name: `First-admin-a ${mark(A)}-admin-a` });
    const key = (x: Row) => `${x.pk} ${x.sk}`;
    const after = new Set(r.at(-1)!.rows.map(key));
    expect(desk.map(key).filter((k) => !after.has(k)), 'no row is gone').toEqual([]);
    expect(settingRows(r.at(-1)!).filter((x) => /^OPEN#V/.test(x.sk)).map((x: any) => x.value.open), 'every version is kept').toEqual([true, true, false, false]);
  });

  test('AC-5 "open" must be true or false and the version a whole number; the ordinary save and back to standard never open anything', async () => {
    once();
    const odd = [undefined, null, 'true', 1, 0, {}];
    const raw = (body: object): Step => send('POST', '/settings/open', WHO.admin, { body });
    const r = play([
      ...odd.map((v) => raw({ expected_version: 0, open: v })), ...[undefined, '0', -1, 0.5].map((v) => raw({ expected_version: v, open: true })), opening(3), opening(3, false),
      put('open', 0, { open: true }), standard('open', 0), mine(),
    ], privateRows(GOOD_KEPT, { confirmed: true }));
    always(r);
    odd.forEach((v, i) => expect.soft([statusOf(r[i]!), bodyOf(r[i]!).error, bodyOf(r[i]!).field], `open: ${JSON.stringify(v)}`).toEqual([400, 'INVALID_FIELD', 'open']));
    r.slice(6, 10).forEach((x) => expect.soft([statusOf(x), bodyOf(x).error, bodyOf(x).field], 'expected_version').toEqual([400, 'INVALID_FIELD', 'expected_version']));
    for (const x of [r[10]!, r[11]!]) expect.soft(bodyOf(x), 'an older copy').toEqual({ error: 'STALE_VERSION', version: 0 });
    expect([r[12]!, r[13]!].map(gate)).toEqual(['404', '404']);
    expect(gate(r[14]!)).toBe('403');
    expect(settingRows(r.at(-1)!).some((x) => x.sk.startsWith('OPEN#')), 'no OPEN row').toBe(false);
  });

  // ------------------------------------------------------------------------------------------------ AC-6
  test('AC-6 Crossing: the two people change between the check and the write of opening; it is judged again by what is there, once', async () => {
    once();
    const start = privateRows(GOOD_KEPT, { confirmed: true, version: 2 });
    const third = (value: unknown, confirmed: boolean) => [privateRows(value, { confirmed, version: 3 })];
    const joined = pair(copy('titled-a', false), copy('other-a', false));
    const cases: [string, Row[][], string][] = [
      ['one person left on the list', third(pair(GOOD_KEPT.people[0]), false), `409 NOT_READY_TO_OPEN ${NOT_CONFIRMED}, ${TWO}`], ['nobody left', third(pair(), false), `409 NOT_READY_TO_OPEN ${NOT_CONFIRMED}, ${TWO}`],
      ['another good pair nobody confirmed', third(joined, false), `409 NOT_READY_TO_OPEN ${NOT_CONFIRMED}`], ['another good pair, confirmed', third(joined, true), '200'],
      ['the same version, no longer confirmed', [privateRows(GOOD_KEPT, { version: 2 })], `409 NOT_READY_TO_OPEN ${NOT_CONFIRMED}`],
      ['changed twice', [...third(joined, true), privateRows(GOOD_KEPT, { confirmed: true, version: 4 })], '409 STALE_VERSION'], ['opened by somebody else', [openRows(true)], '409 STALE_VERSION'],
    ];
    for (const [what, races, want] of cases) {
      const r = play([opening(0, true, WHO.admin, { races }), mine()], start);
      always(r); neverHalfOpen(r);
      expect.soft(refusal(r[0]!), what).toBe(want);
      expect.soft(gate(r[1]!), `${what}: an employee`).toBe(want === '200' || /somebody/.test(what) ? 'open' : '403');
      if (want === '200') expect.soft([bodyOf(r[0]!), active(r[0]!, 'OPEN').version]).toEqual([{ version: 1, open: true }, 1]);
    }
    // The other way round, with an OPEN row that is there already.
    const [closed] = play([opening(1, true, WHO.admin, { races: third(pair(GOOD_KEPT.people[0]), false) })], [...start, ...openRows(false)]);
    expect(refusal(closed!)).toBe(`409 NOT_READY_TO_OPEN ${NOT_CONFIRMED}, ${TWO}`);
    expect(active(closed!, 'OPEN').value.open).toBe(false);
  });

  test('AC-6 Crossing: the help desk opens while a save would leave fewer than two people, or back to standard nobody; with and without an OPEN row, no order ends open with fewer than two', async () => {
    once();
    const start = privateRows(GOOD_KEPT, { confirmed: true });
    const fewer: [string, (more: Partial<Step>) => Step][] = [
      ['one person', (m) => put('private', 1, pair(one('other-a')), WHO.admin, m)], ['nobody', (m) => put('private', 1, pair(), WHO.admin, m)], ['back to standard', (m) => standard('private', 1, WHO.admin, m)],
    ];
    for (const [what, step] of fewer) {
      for (const [had, rows, n] of [['no OPEN row yet', [], 1], ['a closed OPEN row', openRows(false), 2]] as [string, Row[], number][]) {
        const r = play([step({ races: [openRows(true, n)] })], [...start, ...rows]);
        always(r); neverHalfOpen(r);
        expect.soft(refusal(r[0]!), `${what}, ${had}: opened in between`).toBe(`400 INVALID_SETTING ${TWO}`);
        expect.soft(active(r[0]!, 'PRIVATE').version, 'nothing written').toBe(1);
        const [again] = play([step({ races: [openRows(false, n)] })], [...start, ...rows]);
        expect.soft(refusal(again!), `${what}, ${had}: opened and closed again in between`).toBe('200');
        expect.soft(active(again!, 'PRIVATE').version).toBe(2);
        const [twice] = play([step({ races: [openRows(false, n), openRows(false, n + 1)] })], [...start, ...rows]);
        expect.soft(refusal(twice!), `${what}, ${had}: and once more`).toBe('409 STALE_VERSION');
        expect.soft(active(twice!, 'PRIVATE').version, 'nothing written').toBe(1);
      }
    }
    // Two good people never wait for that check: the swap goes through though it opens in between.
    const [swap] = play([put('private', 1, pair(one('titled-a'), one('other-a')), WHO.admin, { races: [openRows(true)] })], start);
    neverHalfOpen([swap!]); ok(swap!, 'a valid swap');
  });

  test('AC-6 Two writes that meet (TransactionConflict): once, then right; twice, 409 STALE_VERSION and nothing written; and the second look sees what changed', async () => {
    once();
    const start = privateRows(GOOD_KEPT, { confirmed: true });
    const calls: [string, (more: Partial<Step>) => Step, Row[], string][] = [
      ['open', (m) => opening(0, true, WHO.admin, m), [], 'OPEN'], ['open, with a row', (m) => opening(1, true, WHO.admin, m), openRows(false), 'OPEN'], ['close', (m) => opening(1, false, WHO.admin, m), openRows(true), 'OPEN'],
      ['confirm', (m) => confirm(1, WHO.admin, m), [], 'PRIVATE'], ['save one person', (m) => put('private', 1, pair(one('other-a')), WHO.admin, m), [], 'PRIVATE'],
      ['save nobody, with a closed row', (m) => put('private', 1, pair(), WHO.admin, m), openRows(false), 'PRIVATE'], ['back to standard', (m) => standard('private', 1, WHO.admin, m), [], 'PRIVATE'],
    ];
    for (const [what, step, rows, type] of calls) {
      const was = settingRows({ rows: [...start, ...rows] } as Played).find((x) => x.sk === `${type}#ACTIVE`)?.['version'] ?? 0;
      const [a] = play([step({ conflicts: 1 })], [...start, ...rows]);
      const [b] = play([step({ conflicts: 2 })], [...start, ...rows]);
      always([a!, b!]);
      expect.soft(refusal(a!), `${what}: met once`).toBe('200');
      expect.soft(active(a!, type)?.version, `${what}: one new version`).toBe(Number(was) + 1);
      expect.soft(refusal(b!), `${what}: met twice`).toBe('409 STALE_VERSION');
      expect.soft(active(b!, type)?.version ?? 0, `${what}: nothing written`).toBe(was);
    }
    // The first write meets another one; by the second look the world has moved.
    const race = (step: (m: Partial<Step>) => Step, rows: Row[], desk: Desk = start) => { const [r] = play([step({ conflicts: 1, races: [rows] })], desk); always([r!]); neverHalfOpen([r!]); return refusal(r!); };
    const [open, , , sure, save] = calls.map((c) => c[1]) as ((m: Partial<Step>) => Step)[];
    expect.soft(race(open!, privateRows(pair(GOOD_KEPT.people[0]), { version: 2 })), 'open: the list lost one').not.toBe('200');
    expect.soft(race(sure!, privateRows(GOOD_KEPT, { version: 2 })), 'confirm: saved again by somebody else').toBe('409 STALE_VERSION');
    expect.soft(race(save!, openRows(true)), 'save one: opened').not.toBe('200');
  });

  test('AC-6 An older copy, or somebody else\'s save between the read and the write: 409 with the version now, nothing written over it', async () => {
    once();
    const start = [...privateRows(GOOD_KEPT, { confirmed: true, version: 3 }), ...openRows(false, 2)];
    const r = play([confirm(2), opening(1), opening(1, false), put('private', 2, GOOD), put('private', 2, pair()), standard('private', 2)], start);
    always(r);
    expect(r.map((x) => [statusOf(x), bodyOf(x).error, bodyOf(x).version])).toEqual([3, 2, 2, 3, 3, 3].map((v) => [409, 'STALE_VERSION', v]));
    expect(settingRows(r.at(-1)!).length).toBe(settingRows({ rows: start } as Played).length);
    const theirs = privateRows(pair(copy('titled-a', false), copy('other-a', false)), { version: 4 });
    for (const [what, step] of [['confirm', confirm(3, WHO.admin, { races: [theirs] })], ['save two', put('private', 3, GOOD, WHO.admin, { races: [theirs] })], ['save one', put('private', 3, pair(one('other-a')), WHO.admin, { races: [theirs] })]] as [string, Step][]) {
      const [x] = play([step], start);
      expect.soft(bodyOf(x!), what).toEqual({ error: 'STALE_VERSION', version: 4 });
      expect.soft([active(x!, 'PRIVATE').value.people[0].person_id, active(x!, 'PRIVATE').confirmed], `${what}: theirs stands, not confirmed`).toEqual(['titled-a', undefined]);
    }
    const [x] = play([opening(2, false, WHO.admin, { races: [openRows(true, 3)] })], start);
    expect(bodyOf(x!), 'close').toEqual({ error: 'STALE_VERSION', version: 3 });
  });

  // ------------------------------------------------------------------------------------------------ AC-7
  test('AC-7 While open: fewer than two and back to standard are refused; a valid swap saves, clears "confirmed" and leaves it open', async () => {
    once();
    const start = [...privateRows(GOOD_KEPT, { confirmed: true }), ...openRows(true)];
    const r = play([put('private', 1, pair(one('other-a'))), put('private', 1, pair()), standard('private', 1), put('private', 1, pair(one('hr-a'), one('hr2-a'))), put('private', 1, pair(one('titled-a'), one('hr-a'))), mine(), getOne('private'), confirm(2), mine()], start);
    always(r); neverHalfOpen(r);
    expect(r.slice(0, 4).map(refusal)).toEqual([TWO, TWO, TWO, BOTH_HR].map((c) => `400 INVALID_SETTING ${c}`));
    ok(r[4]!, 'a valid swap');
    expect(gate(r[5]!), 'still open').toBe('open');
    expect(oneOf(r[6]!, 'private')).toMatchObject({ version: 2, confirmed: false });
    ok(r[7]!, 'confirm'); expect(gate(r[8]!)).toBe('open');
    // Closing asks nothing of the two people: not confirmed, or nobody there at all.
    for (const [what, rows] of [['not confirmed', privateRows(GOOD_KEPT)], ['no list', []]] as [string, Row[]][]) { const [x] = play([opening(1, false)], [...rows, ...openRows(true)]); expect.soft(refusal(x!), `closed with ${what}`).toBe('200'); }
  });

  // ------------------------------------------------------------------------------------------------ AC-8
  const TYPES = ['topics', 'answerers', 'private', 'answer', 'test'] as const;
  const done = (r: Played): Record<string, boolean> => Object.fromEntries(TYPES.map((t) => [t, bodyOf(r)?.checks?.[t]?.done]));
  const nameOf = (id: string) => `First-${id} ${mark(A)}-${id}`;
  /** A published answer as NH-461 keeps it: who confirmed it is a sign-in, with their name from the token. */
  const answer = (id: string, state = 'PUBLISHED', tenant = A): Row[] => item(tenant, id, state).map((x) => ({ ...x, confirmed_at: OLD, confirmed_by: 'sub-hr-a', confirmed_by_name: nameOf('hr-a') }));

  test('AC-8 Ready: a new company, then each of the five rows done for its own reason, with who did it; nobody is ever named for the test question', async () => {
    once();
    const std = standardTopics();
    const all: Desk = [...saved(A, 'TOPICS', std, { by: 'sub-hradmin-a' }), ...privateRows(GOOD_KEPT, { confirmed: true }), ...openRows(true), ...answer('i-1'), ...ask('q-1', 'pay', T.before)];
    const without = (re: RegExp) => all.filter((x) => !re.test(`${x.pk} ${x.sk}`));
    const cases: [string, Desk, Partial<Step>, Partial<Record<(typeof TYPES)[number], boolean>>][] = [
      ['everything', all, {}, {}], ['topics never saved', without(/TOPICS#/), {}, { topics: false }],
      ['nobody in HR', all.map((x) => (/PRIVATE#/.test(x.sk) ? { ...x, value: pair(copy('titled-a', false), copy('other-a', false)) } : x)), { users: hrList({ 'hr-a': 'out', 'hr2-a': 'out', 'hradmin-a': 'out' }) }, { answerers: false }],
      ['private not confirmed', [...without(/PRIVATE#/), ...privateRows(GOOD_KEPT)], {}, { private: false }], ['one of the two left', all, { put: { core_people: [someone(A, 'other-a', { status: 'LEFT' })] } }, { private: false }],
      ['only a draft and one taken off', [...without(/ITEM/), ...answer('i-1', 'DRAFT'), ...answer('i-2', 'OFF')], {}, { answer: false }], ['company B\'s answer', [...without(/ITEM/), ...answer('i-1', 'PUBLISHED', B)], {}, { answer: false }],
      ['no question', without(/#Q(HR)?#/), {}, { test: false }], ['company B\'s question', [...without(/#Q(HR)?#/), ...question(B, 'q-1')], {}, { test: false }],
    ];
    for (const [what, desk, change, not] of cases) {
      const [r] = play([readyCall(WHO.admin, change)], desk);
      ok(r!, what); always([r!]);
      expect.soft(done(r!), what).toEqual({ topics: true, answerers: true, private: true, answer: true, test: true, ...not });
      expect.soft(bodyOf(r!).checks.test.by, `${what}: never who asked`).toBeNull();
      expect.soft(bodyOf(r!).checks.private.done ? 'problems' in bodyOf(r!).checks.private && bodyOf(r!).checks.private.problems.length : bodyOf(r!).checks.private.problems.length > 0, `${what}: why the private row is not done`).toBe(!bodyOf(r!).checks.private.done);
      expect.soft(writes(r!), 'it only reads').toEqual([]);
    }
    const [r, none, odd] = [play([readyCall()], all)[0]!, play([readyCall()])[0]!, play([readyCall()], [...without(/PRIVATE#/), ...privateRows(pair(copy('hr-a', true), copy('hr2-a', true)))])[0]!];
    const b = bodyOf(r);
    expect([b.open, b.version, b.private_confirmed, b.topics], 'the whole').toEqual([true, 1, true, std.topics.length + 1]);
    expect(TYPES.map((t) => b.checks[t].by), 'who').toEqual([nameOf('hradmin-a'), nameOf('hradmin-a'), nameOf('admin-a'), nameOf('hr-a'), null]);
    expect(['topics', 'private', 'answer'].map((t) => b.checks[t].at), 'when').toEqual([OLD, OLD, OLD]);
    const n = bodyOf(none);
    expect([n.open, n.version, n.private_confirmed, n.topics], 'a new company').toEqual([false, 0, false, std.topics.length + 1]);
    expect(done(none)).toEqual({ topics: false, answerers: true, private: false, answer: false, test: false });
    expect(TYPES.map((t) => n.checks[t].by), 'nobody did anything yet').toEqual([null, null, null, null, null]);
    const codes = (x: any) => x.checks.private.problems.map((p: any) => p.code).sort();
    expect([codes(n), codes(bodyOf(odd))], 'the codes of opening').toEqual([['NOT_CONFIRMED', 'TWO_NEEDED'], ['NOT_CONFIRMED', 'ONE_OUTSIDE_HR']]);
    expect(bodyOf(odd).checks.private.by, 'not confirmed: nobody did').toBeNull();
    // Not one id, address, asker, sign-in or word of a question.
    const text = r.value.body.replace(new RegExp(`First-(hradmin|admin|hr)-a ${mark(A)}-(hradmin|admin|hr)-a`, 'g'), '');
    expect(['-a', '@', 'emp2', 'q-1', 'i-1', 'sub-', 'Words', mark(A), PHONE].filter((w) => text.includes(w)), 'nothing else of anybody').toEqual([]);
  });

  test('AC-8 Ready: a question counts in every state, read by its keys alone, at most one row of each; "who answers" goes by each shown topic, its people and its groups', async () => {
    once();
    const lots = (state: string) => ['q-1', 'q-2', 'q-3'].flatMap((q) => ask(q, 'pay', T.before)).map((x) => (x.sk === 'HEAD' ? { ...x, state, hr_pk: `TENANT#${A}#STATE#${state}` } : x));
    for (const state of ['WAITING', 'EMPLOYEE', 'CLOSED']) {
      const [r] = play([readyCall()], lots(state));
      ok(r!, state); expect.soft(bodyOf(r!).checks.test.done, `a question that is ${state}`).toBe(true);
      // child lock nh-470.2 (29 Dec 2026, HD-15 step A): the same call also looks through the questions for the ones nobody can open; that read has no limit of one.
      const asked = r!.calls.filter((c) => c.input?.IndexName === 'hr_list' && c.input.Limit === 1);
      expect.soft([asked.length > 0 && asked.length <= 3, asked.every((c) => c.input.Limit === 1 && c.input.ProjectionExpression)], `${state}: one row of each state, named fields only`).toEqual([true, true]);
      const names = asked.flatMap((c) => String(c.input.ProjectionExpression).split(',').map((f) => c.input.ExpressionAttributeNames?.[f.trim()] ?? f.trim()));
      expect.soft(names.filter((f) => !/^(pk|sk|hr_pk|hr_sk|tenant_id)$/.test(f)), 'its keys alone').toEqual([]);
      expect.soft(r!.calls.filter((c) => /#Q(HR)?#/.test(JSON.stringify(c.input.Key ?? c.input.ExpressionAttributeValues ?? {}))).length, 'no question is opened').toBe(0);
    }
    const person = (id: string) => [{ kind: 'person', id, since: OLD }];
    const team = [{ kind: 'group', id: 'g-aaaaaaaaa1', since: OLD }];
    const group = (...ids: string[]) => saved(A, 'GROUPS', { groups: [{ id: 'g-aaaaaaaaa1', name: 'Marked', members: ids.map((person_id) => ({ person_id, since: OLD })) }] });
    const cases: [string, Desk, boolean][] = [
      ['a leaver', saved(A, 'TOPICS', topicsWith({ pay: person('leaver-a') })), false], ['someone with no sign-in', saved(A, 'TOPICS', topicsWith({ pay: person('nosign-a') })), false], ['someone good', saved(A, 'TOPICS', topicsWith({ pay: person('named-a') })), true],
      ['a leaver on a hidden topic', saved(A, 'TOPICS', topicsWith({ pay: person('leaver-a') }, (v) => { at(v, 'pay').shown = false; })), true],
      ['a group with one good person', [...saved(A, 'TOPICS', topicsWith({ pay: team })), ...group('leaver-a', 'named-a')], true], ['a group with nobody left', [...saved(A, 'TOPICS', topicsWith({ pay: team })), ...group('leaver-a', 'nosign-a')], false],
      ['a group that is gone', saved(A, 'TOPICS', topicsWith({ pay: team })), false],
    ];
    for (const [what, desk, want] of cases) {
      const [r] = play([readyCall()], desk);
      always([r!]); expect.soft(bodyOf(r!)?.checks?.answerers.done, what).toBe(want);
    }
    const [hidden] = play([readyCall()], saved(A, 'TOPICS', topicsWith({}, (v) => { v.topics.slice(0, 3).forEach((t: any) => { t.shown = false; }); })));
    expect(bodyOf(hidden!).topics, 'shown topics and Something private').toBe(standardTopics().topics.length - 3 + 1);
    // Every topic answered by a person: no one in HR is needed for it.
    const everyOne = topicsWith({}, (v) => { v.topics.forEach((t: any) => { t.answerers = person('named-a'); }); });
    const [alone] = play([readyCall(WHO.admin, { users: hrList({ 'hr-a': 'out', 'hr2-a': 'out', 'hradmin-a': 'out' }) })], saved(A, 'TOPICS', everyOne));
    expect(bodyOf(alone!).checks.answerers.done).toBe(true);
  });

  test('AC-8 Ready: how many have an email, have none, and have one but never signed in; leavers left out; 20 records at a time; past 5,000 one log line with the count only', async () => {
    once();
    const folk = [
      ...['admin-a', 'hr-a', 'other-a'].map((id) => someone(A, id)), ...Array.from({ length: 60 }, (_x, i) => someone(A, `m${i}-a`)), ...Array.from({ length: 4 }, (_x, i) => someone(A, `new${i}-a`, { sub: '' })),
      ...Array.from({ length: 7 }, (_x, i) => someone(A, `paper${i}-a`, { sub: '', work_email: undefined })), someone(A, 'odd-a', { work_email: '' }),
      someone(A, 'left-a', { status: 'LEFT' }), someone(A, 'left2-a', { status: 'LEFT', work_email: undefined }), someone(A, 'drawn-a', { status: 'WITHDRAWN', sub: '' }),
      { ...someone(A, 'm0-a'), sk: 'REQUEST#1', kind: 'REQUEST' } as Row, someone(B, 'm0-b'), someone(B, 'm1-b', { sub: '' }),
    ];
    const r = play([readyCall(), readyCall(WHO.admin, { pageSize: 9 })], [], { folk, only: true });
    always(r);
    for (const x of r) expect.soft(bodyOf(x)?.people, 'the counts, also when the list comes in small pages').toEqual({ with_email: 67, without_email: 8, not_signed_in: 4 });
    expect(r[0]!.most, 'records read at once').toBeLessThanOrEqual(20);
    expect(r[0]!.most, 'and not one by one').toBeGreaterThan(5);
    const many = [someone(A, 'admin-a'), ...Array.from({ length: 5100 }, (_x, i) => someone(A, `p${i}-a`))];
    const [big] = play([readyCall()], [], { folk: many, only: true });
    ok(big!, '5,101 people'); always([big!]);
    expect(bodyOf(big!).people.with_email, 'at most 5,000 are counted').toBe(5000);
    expect(big!.lines.length, 'one log line').toBe(1);
    expect(big!.lines[0]!.text).toContain('5000');
    const [one_] = play([send('GET', '/settings/ready', WHO.adminB)], [...privateRows(GOOD_KEPT, { confirmed: true }), ...openRows(true), ...answer('i-1'), ...ask('q-1', 'pay', T.before), ...saved(A, 'TOPICS', standardTopics())]);
    expect([bodyOf(one_!).open, done(one_!)], 'company B sees none of company A\'s').toEqual([false, { topics: false, answerers: true, private: false, answer: false, test: false }]);
    expect(one_!.calls.some((c) => JSON.stringify(c.input).includes(A)), 'and reads none').toBe(false);
  });

  // ------------------------------------------------------------------------------------------------ AC-9
  /** 11 to 13 January in South Africa, to the last thousandth of a second. */
  const [FIRST, LAST] = ['2027-01-10T22:00:00.000Z', '2027-01-13T21:59:59.999Z'];
  const [JUST_BEFORE, JUST_AFTER] = ['2027-01-10T21:59:59.999Z', '2027-01-13T22:00:00.000Z'];
  test('AC-9 A stand-in\'s dates, by the clock in South Africa: closed the second before, open from the first to the last moment, closed after; for someone named and for HR, in the same warm function', async () => {
    once();
    const TOP = saved(A, 'TOPICS', topicsWith({ pay: [{ kind: 'person', id: 'named-a', since: OLD }] }));
    const qs = [...ask('q-pay', 'pay', FIRST), ...ask('q-leave', 'leave', FIRST), ...ask('q-pay-old', 'pay', JUST_BEFORE), ...ask('q-leave-old', 'leave', JUST_BEFORE)];
    const entries = list(standIn('named-a', 'second-a', '2027-01-11', '2027-01-13'), standIn('hr-a', 'other-a', '2027-01-11', '2027-01-13'));
    const other = { ...WHO.other };
    const second = makeCaller('second', ['employee']);
    const moments = [JUST_BEFORE, FIRST, LAST, JUST_AFTER];
    const steps = [put('stand-ins', 0, entries), ...moments.flatMap((now) => [read('q-pay', second, { now }), read('q-leave', other, { now }), questions(second, { now }), questions(other, { now }), read('q-pay-old', second, { now }), read('q-leave-old', other, { now }), read('q-leave', second, { now }), read('q-pay', other, { now })])];
    const r = play(steps, [...openRows(true), ...TOP, ...qs]);
    always(r);
    ok(r[0]!, 'the save');
    const seen = moments.map((_m, i) => r.slice(1 + i * 8, 9 + i * 8).map((x) => gate(x)));
    const shut = Array(8).fill('403');
    const open = ['open', 'open', 'open', 'open', '404', '404', '404', '404'];
    expect(seen, 'before, first, last, after: theirs, theirs, the two lists, then an older one each and each other\'s').toEqual([shut, open, open, shut]);
  });

  // ------------------------------------------------------------------------------------------------ AC-10
  const WEEK: [string, string] = ['2027-01-08', '2027-01-15'];
  /** hr-a is away from today and other-a stands in, saved at 09:00 (11:00 in South Africa). */
  const HR_AWAY = (more: Partial<Entry> = {}) => standIn('hr-a', 'other-a', ...WEEK, more);
  const KEPT = (more: Partial<Entry> = {}) => saved(A, 'STAND_INS', list(HR_AWAY({ since: '2027-01-08T06:00:00.000Z', away_in_hr: true, ...more })));
  const NAMED_PAY = topicsWith_({ pay: [{ kind: 'person', id: 'named-a', since: OLD }] });

  test('AC-10 HR\'s stand-in reads what comes in for "everyone in HR" and nothing else: not older, not before the save, not a topic with its own answerer, not limited to others, not their own or the away person\'s', async () => {
    once();
    const qs = [
      ...ask('q-none', '', T.after), ...ask('q-leave', 'leave', T.after), ...ask('q-day', 'leave', '2027-01-07T21:59:59.999Z'), ...ask('q-before', 'leave', T.before), ...ask('q-none-before', '', T.before), ...ask('q-pay', 'pay', T.after),
      ...ask('q-limited', 'leave', T.after, { limit: ['hr2-a'] }), ...ask('q-limited-me', 'leave', T.after, { limit: ['hr2-a', 'other-a'] }), ...ask('q-own', 'leave', T.after, { asker: 'other-a' }), ...ask('q-theirs', 'leave', T.after, { asker: 'hr-a' }),
      ...ask('q-gone', 'x-not-a-topic', T.after), ...ask('q-no-time', 'leave', undefined), ...ask('q-at-save', 'leave', T.save),
    ];
    const want = {
      'q-none': 'open', 'q-leave': 'open', 'q-day': '404', 'q-before': '404', 'q-none-before': '404', 'q-pay': '404', 'q-limited': '404', 'q-limited-me': 'open', 'q-own': '404', 'q-theirs': '404', 'q-gone': '404', 'q-no-time': '404', 'q-at-save': 'open',
    };
    const ids = Object.keys(want);
    // A new company (its topics never saved, so the standard ones hold) and one with a named answerer on Pay.
    for (const [what, top] of [['topics saved', saved(A, 'TOPICS', NAMED_PAY())], ['topics never saved', []]] as [string, Row[]][]) {
      const later = { now: T.end };
      const hrOnly = [library(WHO.other), send('POST', '/hr/questions/{id}/assign', WHO.other, { id: 'q-leave' }, later), send('POST', '/hr/questions/{id}/limit', WHO.other, { id: 'q-leave' }, later), send('POST', '/hr/questions', WHO.other, {}, later), getAll(WHO.other)];
      const r = play([
        questions(WHO.other), read('q-leave', WHO.other), put('stand-ins', 0, list(HR_AWAY())), ...ids.map((q) => read(q, WHO.other, later)), questions(WHO.other, later), ...ids.map((q) => uploadFor(q, WHO.other, later)), ...hrOnly,
        send('POST', '/hr/questions/{id}/reply', WHO.other, { id: 'q-leave' }, later), send('POST', '/hr/questions/{id}/reply', WHO.other, { id: 'q-before' }, later),
      ], [...openRows(true), ...top, ...qs]);
      always(r);
      ok(r[2]!, `${what}: the save`);
      expect([gate(r[0]!), gate(r[1]!)], `${what}: before they stand in`).toEqual(['403', '403']);
      expect(active(r[2]!, 'STAND_INS').value.stand_ins, 'the server\'s own time and mark').toEqual([HR_AWAY({ since: T.save, away_in_hr: true })]);
      const expected = { ...want, ...(top.length ? {} : { 'q-pay': 'open' }) };
      expect.soft(Object.fromEntries(ids.map((q, i) => [q, gate(r[3 + i]!)])), what).toEqual(expected);
      const n = 3 + ids.length;
      expect.soft(gate(r[n]!), `${what}: the list`).toBe('open');
      expect.soft(Object.fromEntries(ids.map((q, i) => [q, gate(r[n + 1 + i]!)])), `${what}: a file for a reply, as reading`).toEqual(Object.fromEntries(Object.entries(expected).map(([q, v]) => [q, v === 'open' ? 'open' : '403'])));
      expect.soft(r.slice(n + 1 + ids.length, n + 1 + ids.length + hrOnly.length).map(gate), `${what}: the library, hand over, limit, asking for someone and settings stay HR's`).toEqual(hrOnly.map(() => '403'));
      expect.soft(r.slice(-2).map(gate), `${what}: a reply, as reading`).toEqual(['open', '404']);
    }
  });

  test('AC-10 An away person who is not in HR and not named gives nothing; a stand-in\'s stand-in gets nothing; an Administrator with no HR role who names themselves gets only what is new', async () => {
    once();
    const third = makeCaller('third', ['employee']);
    const qs = [...ask('q-new', 'leave', T.after), ...ask('q-old', 'leave', T.before), ...ask('q-limited', '', T.after, { limit: ['hr-a'] }), ...ask('q-mine', 'leave', T.after, { asker: 'admin-a' }), ...ask('q-theirs', '', T.after, { asker: 'hr-a' })];
    const later = { now: T.end };
    const r = play([
      put('stand-ins', 0, list(standIn('second-a', 'fourth-a', ...WEEK), HR_AWAY(), standIn('other-a', 'third-a', ...WEEK), standIn('hr2-a', 'admin-a', ...WEEK), standIn('hr-a', 'admin-a', '2027-02-01', '2027-02-02'))),
      questions(makeCaller('fourth', ['employee']), later), read('q-new', makeCaller('fourth', ['employee']), later), questions(third, later), read('q-new', third, later),
      ...['q-new', 'q-old', 'q-limited', 'q-mine'].map((q) => read(q, WHO.admin, later)), library(WHO.admin), read('q-theirs', WHO.other, later), read('q-new', WHO.other, later),
    ], [...openRows(true), ...qs]);
    always(r);
    ok(r[0]!, 'the save');
    expect(active(r[0]!, 'STAND_INS').value.stand_ins.map((s: Entry) => s.away_in_hr), 'who is in HR').toEqual([false, true, false, true, true]);
    expect(r.slice(1, 5).map(gate), 'two people who get nothing').toEqual(['403', '403', '403', '403']);
    expect(r.slice(5, 10).map(gate), 'the Administrator: new yes; older, limited, their own no; the library no').toEqual(['open', '404', '404', '404', '403']);
    expect(r.slice(10).map(gate), 'and the first stand-in still reads').toEqual(['404', 'open']);
  });

  test('AC-10 A topic answered by a group, also one with nobody left or a group that is gone, stays closed to HR\'s stand-in; two people away are judged each on their own', async () => {
    once();
    const group = (id: string) => [{ kind: 'group', id, since: OLD }];
    const hidden = standardTopics().topics.map((t) => t.id as string).find((id) => !['pay', 'leave'].includes(id))!;
    const own = [...saved(A, 'GROUPS', { groups: [{ id: 'g-aaaaaaaaa1', name: 'Marked', members: [{ person_id: 'named-a', since: OLD }] }, { id: 'g-aaaaaaaaa2', name: 'Marked two', members: [{ person_id: 'leaver-a', since: OLD }] }] })];
    for (const [what, id] of [['a group', 'g-aaaaaaaaa1'], ['a group with nobody left', 'g-aaaaaaaaa2'], ['a group that is gone', 'g-aaaaaaaaa3']] as const) {
      const top = saved(A, 'TOPICS', topicsWith({ pay: group(id) }, (v) => { at(v, hidden).shown = false; }));
      const r = play([read('q-pay', WHO.other, { now: T.end }), uploadFor('q-pay', WHO.other, { now: T.end }), read('q-leave', WHO.other, { now: T.end }), read('q-hidden', WHO.other, { now: T.end })],
        [...openRows(true), ...own, ...top, ...KEPT(), ...ask('q-pay', 'pay', T.after), ...ask('q-leave', 'leave', T.after), ...ask('q-hidden', hidden, T.after)]);
      always(r);
      expect.soft(r.map(gate), `${what}: not theirs to read; a topic with no answerer is, hidden or not`).toEqual(['404', '403', 'open', 'open']);
    }
    // One stand-in for two people, the first since longer ago: once that one leaves HR, only what the second entry gives is left.
    const both = saved(A, 'STAND_INS', list(standIn('hr2-a', 'other-a', '2027-01-04', '2027-01-15', { since: OLD, away_in_hr: true }), HR_AWAY({ since: T.save, away_in_hr: true })));
    const qs = [...ask('q-1', 'leave', '2027-01-06T09:00:00.000Z'), ...ask('q-2', 'leave', T.after)];
    const r = play([read('q-1', WHO.other), read('q-2', WHO.other), read('q-1', WHO.other, { users: hrList({ 'hr2-a': 'out' }) }), read('q-2', WHO.other)].map((s) => ({ ...s, now: T.end })), [...openRows(true), ...both, ...qs]);
    always(r);
    expect(r.map(gate), 'both in HR, then the first one out of it').toEqual(['open', 'open', '404', 'open']);
  });

  test('AC-10 The mark: someone who joins HR after the save opens nothing; the next save marks it with a new "since", and only later questions open', async () => {
    once();
    const entry = standIn('titled-a', 'other-a', ...WEEK);
    const users = hrList({ 'titled-a': 'in' });
    const qs = [...ask('q-1', 'leave', T.after), ...ask('q-2', 'leave', T.last)];
    const second = standIn('second-a', 'third-a', '2027-03-01', '2027-03-02');
    const r = play([
      put('stand-ins', 0, list(entry)), read('q-1', WHO.other, { now: T.later }), read('q-1', WHO.other, { now: T.later, users }), questions(WHO.other, { now: T.later }),
      put('stand-ins', 1, list(entry, second), WHO.admin, { now: T.later }), read('q-1', WHO.other, { now: T.end }), read('q-2', WHO.other, { now: T.end }),
    ], [...openRows(true), ...qs]);
    always(r);
    ok(r[0]!, 'the save'); ok(r[4]!, 'an unrelated save');
    expect(active(r[0]!, 'STAND_INS').value.stand_ins[0]).toEqual({ ...entry, since: T.save, away_in_hr: false });
    expect(r.slice(1, 4).map(gate), 'joining HR alone opens nothing').toEqual(['403', '403', '403']);
    expect(active(r[4]!, 'STAND_INS').value.stand_ins[0], 'marked now, since now').toEqual({ ...entry, since: T.later, away_in_hr: true });
    expect([gate(r[5]!), gate(r[6]!)], 'what came in before the mark stays closed').toEqual(['404', 'open']);
    // An older row without the mark: the same.
    const old = play([read('q-1', WHO.other, { now: T.end }), put('stand-ins', 1, list(HR_AWAY()), WHO.admin, { now: T.later }), read('q-1', WHO.other, { now: T.end }), read('q-2', WHO.other, { now: T.end })],
      [...openRows(true), ...qs, ...saved(A, 'STAND_INS', list(HR_AWAY({ since: OLD })))]);
    expect([gate(old[0]!), gate(old[2]!), gate(old[3]!)], 'a row from before this card').toEqual(['403', '404', 'open']);
    expect(active(old[1]!, 'STAND_INS').value.stand_ins[0].since, 'a new "since"').toBe(T.later);
  });

  test('AC-10 The live list: when the away person leaves HR or the company, loses their record or sign-in, or has it switched off, the stand-in is refused at the next call, though the mark is still there', async () => {
    once();
    const qs = ask('q-1', 'leave', T.after);
    const gone: [string, Partial<Step>][] = [
      ['out of HR', { users: hrList({ 'hr-a': 'out' }) }], ['switched off', { users: hrList({ 'hr-a': 'off' }) }], ['left', { put: { core_people: [someone(A, 'hr-a', { status: 'LEFT' })] } }],
      ['withdrawn', { put: { core_people: [someone(A, 'hr-a', { status: 'WITHDRAWN' })] } }], ['no sign-in', { put: { core_people: [someone(A, 'hr-a', { sub: '' })] } }], ['no record', { remove: { core_people: [{ pk: `TENANT#${A}#PERSON#hr-a`, sk: 'PROFILE' }] } }],
    ];
    for (const [what, change] of gone) {
      const r = play([read('q-1', WHO.other, { now: T.end }), questions(WHO.other), read('q-1', WHO.other, change), questions(WHO.other), uploadFor('q-1', WHO.other), read('q-1', WHO.hr2 ?? WHO.hrAdmin)], [...openRows(true), ...KEPT(), ...qs]);
      always(r);
      expect.soft(r.map(gate), `${what}: before, before, then refused three times; HR still reads`).toEqual(['open', 'open', '403', '403', '403', 'open']);
      const [saveIt] = play([put('stand-ins', 1, list(HR_AWAY({ to: '2027-01-14' })), WHO.admin, change)], KEPT());
      expect.soft([statusOf(saveIt!), active(saveIt!, 'STAND_INS').value.stand_ins[0].away_in_hr], `${what}: the next save takes the mark off`).toEqual([200, false]);
    }
    // The mark alone, and the list alone, decide nothing; an odd mark is no mark.
    for (const [what, rows] of [['a mark on someone outside HR', saved(A, 'STAND_INS', list(standIn('second-a', 'other-a', ...WEEK, { since: OLD, away_in_hr: true })))], ['no mark', KEPT({ away_in_hr: undefined })], ['marked false', KEPT({ away_in_hr: false })], ['marked "true"', KEPT({ away_in_hr: 'true' })]] as [string, Row[]][]) {
      const r = play([read('q-1', WHO.other), questions(WHO.other)], [...openRows(true), ...rows, ...qs]);
      expect.soft(r.map(gate), what).toEqual(['403', '403']);
    }
  });

  test('AC-10 The HR list is read only when an entry of today for this person has the mark', async () => {
    once();
    const qs = ask('q-1', 'leave', T.after);
    const reads = (rows: Row[], by = WHO.other) => play([read('q-1', by), questions(by), today(by)], [...openRows(true), ...rows, ...qs]).map((x) => signInReads(x).length > 0);
    expect(reads(KEPT()), 'marked and today; /today never asks').toEqual([true, true, false]);
    expect(reads(KEPT({ away_in_hr: undefined })), 'no mark').toEqual([false, false, false]);
    expect(reads(KEPT({ from: '2027-01-11' })), 'not yet').toEqual([false, false, false]);
    expect(reads(KEPT({ from: '2027-01-04', to: '2027-01-07' })), 'over').toEqual([false, false, false]);
    expect(reads(KEPT(), WHO.emp), 'somebody else').toEqual([false, false, false]);
    expect(reads(KEPT(), WHO.hr), 'HR themselves').toEqual([false, false, false]);
  });

  test('AC-10 "hr_since": what employees sent while only somebody named answered the topic stays closed after that person comes off; the server sets the moment, keeps it and never takes it from the body', async () => {
    once();
    const top = NAMED_PAY();
    const sent = clone(top); at(sent, 'pay').answerers = []; at(sent, 'pay').hr_since = '2020-01-01T00:00:00.000Z'; at(sent, 'leave').hr_since = '2020-01-01T00:00:00.000Z';
    const qs = [...ask('q-pay-1', 'pay', T.before), ...ask('q-pay-2', 'pay', T.after), ...ask('q-pay-3', 'pay', T.last), ...ask('q-leave', 'leave', T.before)];
    const seen = () => ['q-pay-1', 'q-pay-2', 'q-pay-3', 'q-leave'].map((q) => read(q, WHO.other, { now: T.end }));
    const topics = (r: Played, id: string) => active(r, 'TOPICS').value.topics.find((t: any) => t.id === id);
    const again = (change: (v: any) => void) => { const v = clone(sent); change(v); return v; };
    const r = play([
      ...seen(), put('topics', 1, sent, WHO.admin, { now: T.save }), ...seen(), // 0-3, 4, 5-8
      put('topics', 2, again((v) => { at(v, 'leave').reply_days = 5; at(v, 'pay').hr_since = undefined; }), WHO.admin, { now: T.later }), ...seen(), // 9, 10-13
      standard('topics', 3, WHO.admin, { now: T.later }), ...seen(), // 14, 15-18
      put('topics', 4, again((v) => { at(v, 'pay').answerers = [{ kind: 'person', id: 'named-a' }]; }), WHO.admin, { now: T.later }), ...seen(), // 19, 20-23
      put('topics', 5, again(() => {}), WHO.admin, { now: T.later }), ...seen(), getOne('topics'), // 24, 25-28, 29
    ], [...openRows(true), ...KEPT(), ...saved(A, 'TOPICS', top), ...qs]);
    always(r);
    for (const i of [4, 9, 14, 19, 24]) ok(r[i]!, `save at step ${i}`);
    const gates = (i: number) => r.slice(i, i + 4).map(gate);
    expect(gates(0), 'while Pay has its own answerer; Leave always was everyone\'s').toEqual(['404', '404', '404', 'open']);
    expect(topics(r[4]!, 'pay').hr_since, 'the moment the last answerer came off').toBe(T.save);
    expect('hr_since' in topics(r[4]!, 'leave') && topics(r[4]!, 'leave').hr_since !== undefined, 'a topic that always was everyone\'s has none, whatever the body says').toBe(false);
    expect(gates(5)).toEqual(['404', 'open', 'open', 'open']);
    expect(topics(r[9]!, 'pay').hr_since, 'an unrelated save keeps it').toBe(T.save);
    expect(gates(10)).toEqual(['404', 'open', 'open', 'open']);
    expect(topics(r[14]!, 'pay').hr_since, 'back to standard keeps it').toBe(T.save);
    expect(gates(15)).toEqual(['404', 'open', 'open', 'open']);
    expect(topics(r[19]!, 'pay').hr_since, 'gone with a new answerer').toBeUndefined();
    expect(gates(20)).toEqual(['404', '404', '404', 'open']);
    expect(topics(r[24]!, 'pay').hr_since, 'off again: a new moment').toBe(T.later);
    expect(gates(25)).toEqual(['404', '404', 'open', 'open']);
    // A question's own frozen copy of its topic does not carry it.
    const [copied] = play([{ fn: 'helpDeskHr', module: 'lambda/shared/help-desk/settings.mjs', call: 'topicCopy', args: [topics(r[24]!, 'pay')] }]);
    expect(Object.keys(copied!.value)).not.toContain('hr_since');
    // The company's own topic keeps its moment too, also when back to standard hides it.
    const mineOwn = topicsWith({}, (v) => { v.topics.push({ ...clone(at(v, 'leave')), id: 't-aaaaaaaaa1', name: 'Marked own', extra_questions: [], hr_since: T.save }); });
    const [kept_] = play([standard('topics', 1, WHO.admin, { now: T.later })], saved(A, 'TOPICS', mineOwn));
    ok(kept_!, 'back to standard'); expect(topics(kept_!, 't-aaaaaaaaa1')?.hr_since, 'the company\'s own topic').toBe(T.save);
    // A group taken off is the same as a person, and back to standard after that too.
    const g = topicsWith({ pay: [{ kind: 'group', id: 'g-aaaaaaaaa1', since: OLD }] });
    const r2 = play([put('topics', 1, sent)], [...saved(A, 'GROUPS', { groups: [{ id: 'g-aaaaaaaaa1', name: 'Marked', members: [{ person_id: 'named-a', since: OLD }] }] }), ...saved(A, 'TOPICS', g)]);
    expect(topics(r2[0]!, 'pay').hr_since).toBe(T.save);
  });

  test('AC-10 A question limited to the stand-in alone: not stuck during the dates, so an Administrator has no way in; stuck the day after, or when the away person left HR', async () => {
    once();
    const qs = [...ask('q-1', 'leave', T.after, { limit: ['other-a'] }), ...ask('q-2', 'leave', T.before, { limit: ['other-a'] }), ...ask('q-3', '', T.after, { limit: ['second-a', 'other-a'] })];
    const desk = [...openRows(true), ...saved(A, 'STAND_INS', list(HR_AWAY({ since: T.save, away_in_hr: true }))), ...qs];
    const all = (more: Partial<Step>) => ['q-1', 'q-2', 'q-3'].map((q) => limitCall(q, WHO.admin, more));
    // Each moment on its own desk: a question that is let in is given to somebody else, and is not stuck any more.
    const r = [{ now: '2027-01-15T21:59:59.999Z' }, { now: '2027-01-15T22:00:00.000Z' }, { now: T.end, users: hrList({ 'hr-a': 'out' }) }].flatMap((more) => play(all(more), desk));
    always(r);
    expect(r.map(gate), 'during, after, and with the away person out of HR').toEqual(['404', 'open', '404', 'open', 'open', 'open', 'open', 'open', 'open']);
  });

  // ------------------------------------------------------------------------------------------------ AC-11
  test('AC-11 "since" and the mark are the server\'s: kept on an unrelated save and when a running entry is made longer; new for another person, another first day, put back, or an ended entry made longer', async () => {
    once();
    const was = HR_AWAY({ since: OLD, away_in_hr: true });
    const ended = standIn('second-a', 'third-a', '2027-01-04', '2027-01-07', { since: OLD, away_in_hr: false });
    const first = (r: Played, i = 0) => active(r, 'STAND_INS').value.stand_ins[i];
    const body = (e: Entry) => ({ ...e, since: '2020-01-01T00:00:00.000Z', away_in_hr: true });
    const cases: [string, Entry[], number, string, boolean][] = [
      ['nothing of it changed', [body(was), ended, standIn('fourth-a', 'third-a', '2027-04-01', '2027-04-02')], 0, OLD, true], ['a running entry made longer', [body({ ...was, to: '2027-01-29' }), ended], 0, OLD, true], ['or shorter', [body({ ...was, to: '2027-01-08' }), ended], 0, OLD, true],
      ['another stand-in', [body({ ...was, person_id: 'fourth-a' }), ended], 0, T.save, true], ['another away person', [body({ ...was, away_id: 'hr2-a' }), ended], 0, T.save, true], ['another first day', [body({ ...was, from: '2027-01-07' }), ended], 0, T.save, true],
      ['an ended entry as it was', [was, body(ended)], 1, T.save, false], ['an ended entry made longer', [was, body({ ...ended, to: '2027-01-09' })], 1, T.save, false], ['a new entry', [was, body(standIn('named-a', 'third-a', '2027-02-01', '2027-02-02'))], 1, T.save, false],
    ];
    for (const [what, entries, i, since, inHr] of cases) {
      const [r] = play([put('stand-ins', 1, list(...entries))], saved(A, 'STAND_INS', list(was, ended)));
      always([r!]); ok(r!, what);
      expect.soft(first(r!, i), what).toEqual({ away_id: entries[i]!.away_id, person_id: entries[i]!.person_id, from: entries[i]!.from, to: entries[i]!.to, since, away_in_hr: inHr });
    }
    const [off, back, reset, empty] = play([put('stand-ins', 1, list(ended)), put('stand-ins', 2, list(was, ended)), standard('stand-ins', 3), getOne('stand-ins')], saved(A, 'STAND_INS', list(was, ended)));
    ok(off!, 'taken off'); expect(first(back!).since, 'put back').toBe(T.save); ok(reset!, 'back to standard'); expect(oneOf(empty!, 'stand-ins').value).toEqual(list());
    // The day turns at midnight in South Africa: an entry that ended at 24:00 there has ended, though it is still that day by UTC.
    const last = HR_AWAY({ since: OLD, away_in_hr: true, to: '2027-01-08' });
    const night = play([put('stand-ins', 1, list({ ...last, to: '2027-01-20' }), WHO.admin, { now: '2027-01-08T21:59:59.999Z' })], saved(A, 'STAND_INS', list(last)));
    const past = play([put('stand-ins', 1, list({ ...last, to: '2027-01-20' }), WHO.admin, { now: '2027-01-08T22:00:00.000Z' })], saved(A, 'STAND_INS', list(last)));
    expect([first(night[0]!).since, first(past[0]!).since]).toEqual([OLD, '2027-01-08T22:00:00.000Z']);
  });

  test('AC-11 The names of both people stand beside the entries, for one setting and among all nine, and nothing else of them', async () => {
    once();
    const rows = saved(A, 'STAND_INS', list(HR_AWAY({ since: OLD, away_in_hr: true }), standIn('leaver-a', 'nosign-a', '2027-01-04', '2027-01-05', { since: OLD, away_in_hr: false }), standIn(NOT_THERE, 'other-a', '2027-01-01', '2027-01-02', { since: OLD, away_in_hr: false })));
    const r = play([getOne('stand-ins'), getAll(WHO.hr)], rows);
    always(r);
    const named = (id: string, on: boolean) => ({ name: nameOf(id), job_title: 'Baker', active: on });
    for (const x of r) expect(oneOf(x, 'stand-ins').people).toEqual({ 'hr-a': named('hr-a', true), 'other-a': named('other-a', true), 'leaver-a': named('leaver-a', false), 'nosign-a': named('nosign-a', false) });
  });

  // ------------------------------------------------------------------------------------------------ AC-12
  test('AC-12 Stand-in refusals: each row of the table with its code, and nothing written; 366 days and 50 entries fit, 367 and 51 do not', async () => {
    once();
    const E = (away: string, by: string, from: string, to: string) => standIn(away, by, from, to);
    const cases: [string, Entry[], number, string | undefined][] = [
      ['a stand-in who left', [E('hr-a', 'leaver-a', ...WEEK)], 0, 'UNKNOWN_PERSON'], ['a stand-in who was withdrawn', [E('hr-a', 'withdrawn-a', ...WEEK)], 0, 'UNKNOWN_PERSON'], ['a stranger stands in', [E('hr-a', NOT_THERE, ...WEEK)], 0, 'UNKNOWN_PERSON'], ['company B\'s person stands in', [E('hr-a', 'second-b', ...WEEK)], 0, 'UNKNOWN_PERSON'],
      ['someone away who left', [E('leaver-a', 'other-a', ...WEEK)], 0, 'UNKNOWN_PERSON'], ['a stranger away', [E('named-a', 'other-a', ...WEEK), E(NOT_THERE, 'other-a', ...WEEK)], 1, 'UNKNOWN_PERSON'], ['company B\'s person away', [E('second-b', 'other-a', ...WEEK)], 0, 'UNKNOWN_PERSON'],
      ['a stand-in with no sign-in', [E('hr-a', 'nosign-a', ...WEEK)], 0, 'NO_SIGN_IN'], ['the same person', [E('hr-a', 'hr-a', ...WEEK)], 0, 'SAME_PERSON'],
      ['29 February in 2027', [E('hr-a', 'other-a', '2027-02-29', '2027-03-02')], 0, 'BAD_DATES'], ['31 April as the last day', [E('hr-a', 'other-a', '2027-04-01', '2027-04-31')], 0, 'BAD_DATES'], ['no such month', [E('hr-a', 'other-a', '2027-13-01', '2027-13-02')], 0, 'BAD_DATES'],
      ['another way to write a day', [E('hr-a', 'other-a', '2027-1-9', '2027-01-12')], 0, 'BAD_DATES'], ['a time with the day', [E('hr-a', 'other-a', '2027-01-09T00:00:00Z', '2027-01-12')], 0, 'BAD_DATES'], ['no last day', [E('hr-a', 'other-a', '2027-01-09', '')], 0, 'BAD_DATES'],
      ['the last day before the first', [E('hr-a', 'other-a', '2027-01-12', '2027-01-11')], 0, 'BAD_DATES'], ['over yesterday', [E('hr-a', 'other-a', '2027-01-04', '2027-01-07')], 0, 'BAD_DATES'], ['367 days', [E('hr-a', 'other-a', '2027-01-08', '2028-01-09')], 0, 'BAD_DATES'],
    ];
    const odd: [string, unknown, (string | number)[]][] = [
      ['an odd id away', list({ ...HR_AWAY(), away_id: 'a#b' }), ['stand_ins', 0]], ['an empty id', list({ ...HR_AWAY(), person_id: '' }), ['stand_ins', 0]], ['a long id', list({ ...HR_AWAY(), person_id: 'x'.repeat(65) }), ['stand_ins', 0]], ['a number', list({ ...HR_AWAY(), person_id: 5 }), ['stand_ins', 0]],
      ['one more key', list({ ...HR_AWAY(), note: 'x' }), ['stand_ins', 0]], ['not a list', { stand_ins: 'x' }, ['stand_ins']], ['not an entry', list('x'), ['stand_ins', 0]],
    ];
    const r = play([...cases.map(([, v]) => put('stand-ins', 0, list(...v))), ...odd.map(([, v]) => put('stand-ins', 0, v))]);
    always(r);
    cases.forEach(([what, , i, code], n) => expect.soft(refusedAt(r[n]!, ['stand_ins', i], code), what).toBe('refused'));
    expect(r[3]!.value.body, 'company B\'s person is answered like nobody').toBe(r[2]!.value.body);
    odd.forEach(([what, , where], n) => {
      const x = r[cases.length + n]!;
      expect.soft(refusedAt(x, where), what).toBe('refused');
      expect.soft(x.calls.filter((c) => /#PERSON#/.test(JSON.stringify(c.input))).length, `${what}: nobody's record is read`).toBe(0);
    });
    expect(settingRows(r.at(-1)!), 'nothing written').toEqual([]);
    // Two entries for one person away that share a day, on either side; side by side is fine, and so are two people away at once.
    const overlap = (a: Entry, b: Entry) => play([put('stand-ins', 0, list(a, b))])[0]!;
    const base = E('hr-a', 'other-a', '2027-01-11', '2027-01-15');
    for (const [from, to] of [['2027-01-15', '2027-01-20'], ['2027-01-08', '2027-01-11'], ['2027-01-12', '2027-01-13'], ['2027-01-08', '2027-01-30'], ['2027-01-11', '2027-01-15']] as const) {
      const x = overlap(base, E('hr-a', 'second-a', from, to));
      expect.soft([refusedAt(x, ['stand_ins']), problems(x).some((p) => p.endsWith(' OVERLAP'))], `${from} to ${to}`).toEqual(['refused', true]);
    }
    ok(overlap(base, E('hr-a', 'second-a', '2027-01-16', '2027-01-20')), 'the day after'); ok(overlap(base, E('hr2-a', 'other-a', '2027-01-11', '2027-01-15')), 'one person for two away');
    ok(play([put('stand-ins', 0, list(E('hr-a', 'other-a', '2027-01-08', '2028-01-08')))])[0]!, '366 days, both days counted'); ok(play([put('stand-ins', 0, list(E('hr-a', 'other-a', '2028-02-29', '2028-02-29')))])[0]!, '29 February 2028, one day');
    // "Before today" is by the day in South Africa.
    const late = (now: string) => play([put('stand-ins', 0, list(E('hr-a', 'other-a', '2027-01-08', '2027-01-08')), WHO.admin, { now })])[0]!;
    ok(late('2027-01-08T21:59:59.000Z'), 'today, just before midnight'); expect(refusedAt(late('2027-01-08T22:00:00.000Z'), ['stand_ins', 0], 'BAD_DATES'), 'over at midnight there').toBe('refused');
    const day = (n: number) => new Date(Date.parse('2027-02-01T00:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);
    const many = (n: number) => list(...Array.from({ length: n }, (_x, i) => E('hr-a', 'other-a', day(i), day(i))));
    ok(play([put('stand-ins', 0, many(50))])[0]!, '50'); expect(refusedAt(play([put('stand-ins', 0, many(51))])[0]!, ['stand_ins']), '51').toBe('refused');
  });

  test('AC-12 An entry that has not changed never blocks a save: ended, with a leaver, or with someone whose record is gone; changed it is judged by its dates', async () => {
    once();
    const old = [standIn('leaver-a', 'other-a', '2026-12-01', '2026-12-10', { since: OLD, away_in_hr: false }), standIn('hr-a', 'nosign-a', ...WEEK, { since: OLD, away_in_hr: true }), standIn('hr2-a', NOT_THERE, ...WEEK, { since: OLD, away_in_hr: true })];
    const add = standIn('named-a', 'second-a', '2027-02-01', '2027-02-02');
    const r = play([put('stand-ins', 1, list(...old, add)), put('stand-ins', 2, list({ ...old[0]!, to: '2026-12-20' }, old[1], old[2], add))], saved(A, 'STAND_INS', list(...old)));
    always(r);
    ok(r[0]!, 'beside three old ones'); expect(active(r[0]!, 'STAND_INS').value.stand_ins.length).toBe(4);
    expect(refusedAt(r[1]!, ['stand_ins', 0], 'BAD_DATES'), 'an ended one changed to another past day').toBe('refused');
    // A new one is judged against those already there, which nobody changed.
    const beside = (from: string) => play([put('stand-ins', 1, list(...old, standIn('hr-a', 'second-a', from, '2027-01-20')))], saved(A, 'STAND_INS', list(...old)))[0]!;
    expect(refusedAt(beside('2027-01-15'), ['stand_ins'], 'OVERLAP'), 'shares a day with one already there').toBe('refused'); ok(beside('2027-01-16'), 'from the day after it');
    // A running one made longer keeps to 366 days, both days counted.
    const longer = (to: string) => play([put('stand-ins', 1, list(HR_AWAY({ to })))], KEPT())[0]!;
    ok(longer('2028-01-08'), 'made 366 days long'); expect(refusedAt(longer('2028-01-09'), ['stand_ins', 0], 'BAD_DATES'), 'made 367 days long').toBe('refused');
  });

  // ------------------------------------------------------------------------------------------------ AC-13
  test('AC-13 "today": true for HR\'s stand-in and for a named person\'s on the days it holds, false the day before and after; 403 while closed to staff', async () => {
    once();
    const TOP = saved(A, 'TOPICS', NAMED_PAY());
    const entries = saved(A, 'STAND_INS', list(standIn('hr-a', 'other-a', '2027-01-11', '2027-01-13', { since: OLD, away_in_hr: true }), standIn('named-a', 'second-a', '2027-01-11', '2027-01-13', { since: OLD, away_in_hr: false }), standIn('fourth-a', 'third-a', '2027-01-11', '2027-01-13', { since: OLD, away_in_hr: false })));
    const [second, third] = ['second', 'third'].map((n) => makeCaller(n, ['employee']));
    const moments = [JUST_BEFORE, FIRST, LAST, JUST_AFTER];
    const steps = moments.flatMap((now) => [WHO.other, second!, third!].map((by) => today(by, { now })));
    const r = play(steps, [...openRows(true), ...TOP, ...entries]);
    always(r);
    expect(moments.map((_m, i) => r.slice(i * 3, i * 3 + 3).map((x) => bodyOf(x)?.answers))).toEqual([[false, false, false], [true, true, false], [true, true, false], [false, false, false]]);
    const shut = play([WHO.other, second!, WHO.named].map((by) => today(by, { now: FIRST })), [...openRows(false), ...TOP, ...entries]);
    expect(shut.map((x) => [gate(x), bodyOf(x)?.error])).toEqual(Array(3).fill(['403', 'NOT_OPEN']));
  });

  // ------------------------------------------------------------------------------------------------ AC-14
  test('AC-14 Who may: only an Administrator changes, confirms, opens, closes or reads the checklist; anyone else gets 403 with nothing read or written; paused or switched off nobody can', async () => {
    once();
    const desk = [...privateRows(GOOD_KEPT, { confirmed: true }), ...openRows(false)];
    const calls = (by: typeof WHO.hr, more: Partial<Step> = {}): Step[] => [put('private', 1, GOOD, by, more), standard('private', 1, by, more), put('stand-ins', 0, list(HR_AWAY()), by, more), standard('stand-ins', 0, by, more), confirm(1, by, more), opening(1, true, by, more), opening(1, false, by, more), readyCall(by, more), versions('private', by, more)];
    for (const by of [WHO.hr, WHO.manager, WHO.emp, WHO.named, WHO.noRecord, WHO.leaver]) {
      const r = play(calls(by), desk);
      always(r);
      expect.soft(r.map((x) => gate(x)), by.sub).toEqual(r.map(() => '403'));
      expect.soft(r.flatMap((x) => x.calls.filter((c) => /help-desk|core-people/.test(String(c.input?.TableName ?? '')) || c.op === 'ListUsersInGroup' || c.write)), `${by.sub}: nothing of the company is read, nothing written`).toEqual([]);
    }
    // The same calls by an Administrator, each on its own: this is what the refusals above keep from the others.
    const admin = calls(WHO.admin).filter((_c, i) => i !== 6).map((c) => statusOf(play([c], desk)[0]!));
    expect(admin, 'an Administrator may do each of them').toEqual(admin.map(() => 200));
    const paused = play(calls({ ...WHO.admin, claims: { company_paused: 'true' } }), desk);
    expect(paused.map(gate).slice(0, 7), 'a paused company changes nothing').toEqual(Array(7).fill('403'));
    const off = play(calls(WHO.admin, { put: { tenants: [company(A, { modules: ['onboarding'] })] } }), desk);
    expect(off.map(gate), 'the help desk is off').toEqual(off.map(() => '403'));
    expect([...paused, ...off].flatMap((x) => writes(x))).toEqual([]);
  });

  test('AC-14 Company B can see or change none of company A\'s: the same calls, with company A sent every other way, move only B\'s own rows', async () => {
    once();
    const desk = [...privateRows(GOOD_KEPT, { confirmed: true }), ...openRows(true), ...KEPT()];
    const else_ = { headers: { 'x-tenant-id': A, 'x-company': A }, query: { tenant_id: A, company: A } };
    const body = (more: object) => ({ ...more, tenant_id: A, tenantId: A, company: A });
    const adminB = WHO.adminB;
    const r = play([
      send('POST', '/settings/private/confirm', adminB, { body: body({ expected_version: 1 }), ...else_ }), send('POST', '/settings/open', adminB, { body: body({ expected_version: 1, open: false }), ...else_ }), send('POST', '/settings/open', adminB, { body: body({ expected_version: 0, open: true }), ...else_ }),
      { fn: 'helpDeskHr', event: eventOf(callOf('PUT', '/settings/{type}'), adminB, { type: 'private', body: body({ expected_version: 0, value: { people: [one('second-b')], outside_route: true } }), ...else_ }) }, getOne('private', adminB, {}, else_), getOne('stand-ins', adminB, {}, else_), send('GET', '/settings/ready', adminB, else_),
    ], desk);
    always(r);
    expect(r.slice(0, 3).map(refusal)).toEqual(['409 STALE_VERSION', '409 STALE_VERSION', `409 NOT_READY_TO_OPEN ${NOT_CONFIRMED}, ${TWO}`]);
    ok(r[3]!, 'B\'s own save');
    expect(oneOf(r[4]!, 'private').value.people.map((p: any) => p.person_id)).toEqual(['second-b']);
    expect(oneOf(r[5]!, 'stand-ins').value).toEqual(list());
    expect(bodyOf(r[6]!).open).toBe(false);
    for (const x of r) expect.soft([x.value.body.includes(mark(A)), x.calls.some((c) => JSON.stringify(c.input).includes(A))], 'no row of A is read or answered').toEqual([false, false]);
    expect(settingRows(r.at(-1)!, A), 'A\'s rows did not move').toEqual(desk.filter((x) => x.pk.includes(A)).sort((a, b) => (a.sk < b.sk ? -1 : 1)));
  });

  // ------------------------------------------------------------------------------------------------ AC-15
  test('AC-15 Faults: a failed read or write in each call, the sign-in list included, fails the function with one log line and no name, phone, email or value in it; nothing is saved', async () => {
    once();
    const desk = [...saved(A, 'TOPICS', NAMED_PAY()), ...privateRows(GOOD_KEPT, { confirmed: true }), ...openRows(false), ...KEPT(), ...answer('i-1'), ...ask('q-1', 'leave', T.after, { limit: ['other-a'] })];
    const secret = 'Marked-secret';
    const f = (op: string, table?: 'help_desk' | 'core_people' | 'tenants', has?: string): Partial<Step> => ({ fail: { op, ...(table ? { table } : {}), ...(has ? { has } : {}), secret } });
    const row = (name: string) => f('GetItem', 'help_desk', `${name}#ACTIVE`);
    const rec = (id: string) => f('Query', 'core_people', `#PERSON#${id}"`);
    const hr = f('ListUsersInGroup');
    const write = f('TransactWriteItems');
    const save = (more: Partial<Step>) => put('private', 1, GOOD, WHO.admin, more);
    const few = (more: Partial<Step>) => put('private', 1, pair(one('other-a')), WHO.admin, more);
    const stand = (more: Partial<Step>) => put('stand-ins', 1, list(HR_AWAY(), standIn('named-a', 'second-a', '2027-02-01', '2027-02-02')), WHO.admin, more);
    const cases: [string, Step][] = [
      ['save two: the row', save(row('PRIVATE'))], ['save two: a record', save(rec('other-a'))], ['save two: the HR list', save(hr)], ['save two: the write', save(write)], ['save one: is it open', few(row('OPEN'))], ['save one: the HR list', few(hr)], ['save one: the write', few(write)], ['back to standard: is it open', standard('private', 1, WHO.admin, row('OPEN'))],
      ['confirm: the row', confirm(1, WHO.admin, row('PRIVATE'))], ['confirm: a record', confirm(1, WHO.admin, rec('hr-a'))], ['confirm: the HR list', confirm(1, WHO.admin, hr)], ['confirm: the write', confirm(1, WHO.admin, write)],
      ['open: the row', opening(1, true, WHO.admin, row('OPEN'))], ['open: the two people', opening(1, true, WHO.admin, row('PRIVATE'))], ['open: a record', opening(1, true, WHO.admin, rec('other-a'))], ['open: the HR list', opening(1, true, WHO.admin, hr)], ['open: the write', opening(1, true, WHO.admin, write)], ['close: the write', opening(1, false, WHO.admin, write)],
      ['ready: the topics', readyCall(WHO.admin, row('TOPICS'))], ['ready: the groups', readyCall(WHO.admin, row('GROUPS'))], ['ready: the two people', readyCall(WHO.admin, row('PRIVATE'))], ['ready: is it open', readyCall(WHO.admin, row('OPEN'))], ['ready: the HR list', readyCall(WHO.admin, hr)], ['ready: who answers', readyCall(WHO.admin, rec('named-a'))],
      ['ready: the answers', readyCall(WHO.admin, f('Query', 'help_desk', '#ITEMS'))], ['ready: the questions', readyCall(WHO.admin, f('Query', 'help_desk', 'hr_list'))], ['ready: the people', readyCall(WHO.admin, f('Query', 'core_people', 'by_company'))], ['ready: one person\'s record', readyCall(WHO.admin, rec('manager-a'))], ['ready: who did it', readyCall(WHO.admin, f('Query', 'core_people', 'by_signin'))],
      ['stand-ins: the row', stand(row('STAND_INS'))], ['stand-ins: a new person', stand(rec('second-a'))], ['stand-ins: the away person', stand(rec('hr-a'))], ['stand-ins: the HR list', stand(hr)], ['stand-ins: the write', stand(write)], ['stand-ins read: a name', getOne('stand-ins', WHO.admin, rec('hr-a'))],
      ['read as a stand-in: the HR list', read('q-1', WHO.other, hr)], ['the list as a stand-in: the HR list', questions(WHO.other, hr)], ['read as a stand-in: the away person', read('q-1', WHO.other, rec('hr-a'))], ['a file as a stand-in: the HR list', uploadFor('q-1', WHO.other, hr)], ['is it stuck: the HR list', limitCall('q-1', WHO.admin, hr)],
    ];
    const r = play(cases.map(([, s]) => s), desk);
    always(r, [secret, 'Marked', 'hr-a', 'other', 'Baker']);
    cases.forEach(([what], i) => {
      expect.soft(r[i]!.threw ? 'failed' : say(r[i]!), what).toBe('failed');
      expect.soft(r[i]!.lines.length, `${what}: one log line`).toBe(1);
    });
    expect(settingRows(r.at(-1)!), 'nothing was saved').toEqual(desk.filter((x) => x.pk === `TENANT#${A}#SETTINGS`).sort((a, b) => (a.sk < b.sk ? -1 : 1)));
    // The second page of the sign-in list too: the first is full of company B's people.
    const page2 = play([put('private', 1, GOOD, WHO.admin, f('ListUsersInGroup', undefined, 'NextToken"')), read('q-1', WHO.other, f('ListUsersInGroup', undefined, 'NextToken"'))], desk);
    expect(page2.map((x) => (x.threw ? 'failed' : say(x)))).toEqual(['failed', 'failed']);
  });

  // ------------------------------------------------------------------------------------------------ the test system's seed
  test('AC-21 The seed leaves an opened Marula Foods as it is: seeded, opened again (version 2), seeded once more, opened once more', async () => {
    once();
    const tenant = FACTORY.tenant;
    const admin = makeCaller('admin', ['admin'], { tenant, sub: 'sub-pepla-e2e-admin-factory@blackhole.postmarkapp.com' });
    const of = (login: string) => FACTORY.people.find((p) => p.login === login)!.id;
    const both = { people: [one(of('hr-factory')), one(of('manager-factory'))], outside_route: true };
    const first = runSeed();
    expect(first.code, first.stderr.slice(-300)).toBe(0);
    const rowsOf = (t: Record<string, unknown[]>, name: string) => (t[name] ?? []).map((x) => unmarshall(x as never)) as Row[];
    const story = (o: typeof first) => ({
      folk: rowsOf(o.tables as never, PEOPLE), only: true, tenants: [company(tenant, { country: 'ZA', modules: ['help_desk'] }), { pk: 'USER#sub-pepla-e2e-hr-factory@blackhole.postmarkapp.com', sk: `TENANT#${tenant}`, tenant_id: tenant }],
      users: [{ sub: 'sub-pepla-e2e-hr-factory@blackhole.postmarkapp.com', email: 'hr@nh458.example', groups: ['hr_staff'] }],
    });
    const r = play([put('private', 0, both, admin), confirm(1, admin), opening(1, true, admin)], rowsOf(first.tables as never, HELP_DESK), story(first));
    r.forEach((x, i) => ok(x, `after the first seed, step ${i + 1}`));
    const world = clone(first.world) as any;
    world.tables[HELP_DESK] = r.at(-1)!.rows.map((x) => marshall(x));
    const second = runSeed(world);
    expect(second.code, second.stderr.slice(-300)).toBe(0);
    const now = rowsOf(second.tables as never, HELP_DESK).filter((x) => x.pk === `TENANT#${tenant}#SETTINGS`);
    const version = (sk: string) => (now.find((x) => x.sk === sk) as any)?.version;
    expect([version('OPEN#ACTIVE'), version('PRIVATE#ACTIVE')], 'the seed puts nothing back').toEqual([2, 2]);
    const again = play([opening(2, true, admin), mine({ ...admin, groups: ['employee'], sub: 'sub-pepla-e2e-employee-factory@blackhole.postmarkapp.com' })], rowsOf(second.tables as never, HELP_DESK), story(second));
    ok(again[0]!, 'opened once more'); expect(bodyOf(again[0]!)).toEqual({ version: 3, open: true });
    expect(gate(again[1]!), 'staff are in').toBe('open');
    // What the test below asks of the test system holds for the seeded people.
    const [ready] = play([readyCall(admin)], rowsOf(second.tables as never, HELP_DESK), story(second));
    ok(ready!, 'the checklist');
    expect([bodyOf(ready!).private_confirmed, bodyOf(ready!).checks.private.done, bodyOf(ready!).people.with_email > 0, bodyOf(ready!).people.without_email > 0], JSON.stringify(bodyOf(ready!).people)).toEqual([true, true, true, true]);
    // A company closed by hand stays closed, and a table with no rows is still opened (NH-459 AC-10).
    world.tables[HELP_DESK] = r.at(-1)!.rows.map((x) => marshall(x.sk === 'OPEN#ACTIVE' ? { ...x, value: { open: false } } : x));
    const shut = rowsOf(runSeed(world).tables as never, HELP_DESK).find((x) => x.pk === `TENANT#${tenant}#SETTINGS` && x.sk === 'OPEN#ACTIVE') as any;
    expect(shut.value.open, 'closed by hand').toBe(false);
  });

  // ------------------------------------------------------------------------------------------------ AC-21
  test('AC-21 @pepla-dev On Marula Foods the Administrator saves two people for private matters, confirms them and opens the help desk again; "ready" says the private row is done and counts people', async ({ page, signIn }, testInfo) => {
    test.skip(!ON_DEV, 'Runs on the test system only.');
    test.skip(testInfo.project.name !== 'desktop-1280', 'It writes at one width only: a second one at the same moment would clear the first one\'s confirm.');
    test.setTimeout(5 * 60_000);
    const api = devEmployeesApi();
    const heard = watchIdToken(page);
    const login = { email: process.env['E2E_ADMIN_FACTORY_EMAIL'] ?? '', password: process.env['E2E_ADMIN_FACTORY_PASSWORD'] ?? '' };
    expect(!!login.email && !!login.password, 'the E2E_ADMIN_FACTORY sign-in is loaded (load-e2e-logins.py)').toBe(true);
    await signIn.open();
    await signIn.signInAs(login);
    await expect.poll(() => heard() !== '', { message: 'the sign-in hands over an ID token', timeout: 60_000 }).toBe(true);
    const headers = { Authorization: `Bearer ${heard()}`, 'content-type': 'application/json' };
    const call = async (method: 'GET' | 'PUT' | 'POST', path: string, data?: unknown): Promise<{ status: number; body: any; said: string }> => {
      const r = await page.request.fetch(`${api}/v1/help-desk${path}`, { method, headers, ...(data === undefined ? {} : { data }) });
      const text = await r.text();
      return { status: r.status(), body: (() => { try { return JSON.parse(text); } catch { return null; } })(), said: `${method} ${path}: ${r.status()} ${text.slice(0, 300)}` };
    };
    const versionOf = async (word: string): Promise<number> => { const r = await call('GET', `/settings/${word}`); expect(r.status, r.said).toBe(200); return (r.body.setting ?? r.body.settings?.[word] ?? r.body).version; };
    /** Sends a change from the version read just before; on a 409 reads and sends once more. */
    const change = async (word: string, act: (version: number) => ReturnType<typeof call>) => {
      let r = await act(await versionOf(word));
      if (r.status === 409 && r.body?.error === 'STALE_VERSION') r = await act(await versionOf(word));
      expect(r.status, r.said).toBe(200);
      return r.body;
    };
    const of = (seat: string) => FACTORY.people.find((p) => p.login === seat)!;
    const [hr, manager] = [of('hr-factory'), of('manager-factory')];
    const value = { people: [{ person_id: hr.id, phone: '082 555 0134' }, { person_id: manager.id, phone: '082 555 0178' }], outside_route: true };
    await change('private', (expected_version) => call('PUT', '/settings/private', { expected_version, value }));
    const sure = await change('private', (expected_version) => call('POST', '/settings/private/confirm', { expected_version }));
    expect(sure, 'confirmed, with the server\'s copies from the real records and the real sign-in list').toMatchObject({
      confirmed: true, value: { people: [{ person_id: hr.id, name: `${hr.first} ${hr.last}`, email: hr.email, in_hr: true }, { person_id: manager.id, name: `${manager.first} ${manager.last}`, email: manager.email, in_hr: false }] },
    });
    // Marula Foods is open and stays open: this only ever sends "open": true.
    expect((await change('open', (expected_version) => call('POST', '/settings/open', { expected_version, open: true }))).open).toBe(true);
    const ready = await call('GET', '/settings/ready');
    expect(ready.status, ready.said).toBe(200);
    expect([ready.body.open, ready.body.private_confirmed, ready.body.checks.private.done]).toEqual([true, true, true]);
    expect([ready.body.people.with_email, ready.body.people.without_email, ready.body.topics].every((n: number) => n > 0), JSON.stringify(ready.body.people)).toBe(true);
  });
});

// ---------------------------------------------------------------- the topics a story starts with

let std: { topics: any[] } | null = null;
/** The standard topics as the code itself answers them. NH-460 pins their words; nothing here does. */
function standardTopics(): { topics: any[] } {
  std ??= oneOf(play([getOne('topics')])[0]!, 'topics')?.value;
  expect(std?.topics?.length, 'the standard topics could be read').toBeGreaterThan(5);
  return clone(std!);
}
function at(v: { topics: any[] }, id: string): any { return v.topics.find((t) => t.id === id); }
function topicsWith(by: Record<string, unknown[]>, change: (v: { topics: any[] }) => void = () => {}): { topics: any[] } {
  const v = standardTopics();
  for (const [id, a] of Object.entries(by)) at(v, id).answerers = a;
  change(v);
  return v;
}
function topicsWith_(by: Record<string, unknown[]>) { return () => topicsWith(by); }
