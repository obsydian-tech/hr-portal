import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { REPO } from './support/infra-harness';
import { CALLS, type Call } from './support/nh-458/calls';
import { isNh458RoleExact } from './support/nh-458/older';
import { CALLERS as OLD_CALLERS, WORLD as OLD_WORLD, eventOf, makeCaller, type Row } from './support/nh-458/world';
import { startOf } from './support/pins/speed';
import { nh460Landing } from './support/nh-460-older/older';
import { devEmployeesApi, watchIdToken } from './support/nh-411/company-name';
import {
  A, B, FIVE, MARK_A, MARK_B, NONE, NOW, WHO, ZM, ZW,
  bodyOf, getAll, getOne, oneOf, partsOf, play, put, putBody, settingRows, standard, statusOf, versions, writes,
  type Desk, type Played, type Step,
} from './support/nh-460/world';

/**
 * NH-460 (HD-03 step A, amber): the nine help desk settings. Standard values read from code when nothing is saved, a shape check on every
 * save, versions that are never changed, a save that refuses an older copy, and back to standard. Spec onboarding-cards/specs/NH-460.md (spec
 * check round 1 PASS ON CONDITION, F-1 to F-7 fixed). What these tests pin beyond the spec is in cards/nh-460.md (T-460.n).
 *
 * AC-1 to AC-10 run the real helpDeskHr in a plain Node process against nh-458's stand-in AWS, which refuses whatever the function's own role
 * would refuse. The tables are kept between the steps of one story (support/nh-460/play.mjs). They run once, at 1280, before merge, with no
 * browser. AC-11 (phone) has no test: there is no screen. AC-12 is the one dev test.
 */
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs a function or reads files.');

// ---------------------------------------------------------------- the standard, pinned once here against spec A.2 (line 14: nowhere else)

const NAMES: [string, string][] = [
  ['leave', 'Leave and sick days'], ['pay', 'Pay and payslips'], ['hours', 'Working hours and overtime'], ['details', 'My details and documents'],
  ['benefits', 'Benefits'], ['letters', 'Letters and certificates'], ['contract', 'Contract and probation'], ['notice', 'Notice and leaving'],
  ['policies', 'Policies and conduct'], ['equipment', 'Equipment and IT'], ['other', 'Something else'],
];
const LETTERS_QUESTIONS = [
  { id: 'who_for', label: 'Who is the letter for?', kind: 'text', required: true },
  { id: 'needed_by', label: 'When do you need it?', kind: 'date', required: true },
];
const topic = (id: string, name: string) => ({ id, name, shown: true, reply_days: null, answerers: [], extra_questions: id === 'letters' ? LETTERS_QUESTIONS : [] });
const STD_TOPICS = { topics: NAMES.map(([id, name]) => topic(id, name)) };
const FIXED = [{ id: 'private', name: 'Something private' }];
const standardFor = (country: 'ZA' | 'ZW' | 'ZM' | null): Record<string, unknown> => ({
  topics: STD_TOPICS,
  groups: { groups: [] },
  times: { reply_days: 2, working_days: ['MON', 'TUE', 'WED', 'THU', 'FRI'], remind_day_before: true },
  'stand-ins': { stand_ins: [] },
  private: { people: [], outside_route: country === 'ZA' },
  page: { welcome: 'Find an answer, or send HR a question.', after_send: 'HR usually replies within {days} working days, so by {date}. We will email you when they do.' },
  emails: { received: true, replied: true, ask_back: true, closed: true },
  keep: { closed_years: 3 },
  open: { open: false },
});
const WORDS = ['topics', 'groups', 'times', 'stand-ins', 'private', 'page', 'emails', 'keep', 'open'];
const STORED: Record<string, string> = { topics: 'TOPICS', groups: 'GROUPS', times: 'TIMES', 'stand-ins': 'STAND_INS', private: 'PRIVATE', page: 'PAGE', emails: 'EMAILS', keep: 'KEEP', open: 'OPEN' };
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

// ---------------------------------------------------------------- rows a story may start with

const SETTINGS_PK = (t: string) => `TENANT#${t}#SETTINGS`;
const six = (n: number) => String(n).padStart(6, '0');
/** A saved setting as HD-01 froze the row (NH-458 2.3): the ACTIVE row and its version rows, saved by company A's Administrator. */
function saved(t: string, type: string, value: unknown, version = 1, olderValues: unknown[] = []): Row[] {
  const row = (sk: string, v: number, val: unknown): Row => ({ pk: SETTINGS_PK(t), sk, tenant_id: t, version: v, saved_by: `sub-admin-${t === A ? 'a' : 'b'}`, saved_at: '2027-01-04T08:00:00.000Z', value: val });
  const all = [...olderValues, value];
  return [row(`${type}#ACTIVE`, version, value), ...all.map((val, i) => row(`${type}#V#${six(version - all.length + 1 + i)}`, version - all.length + 1 + i, val))];
}
/** HD-02's seeded OPEN row: no saved_by, no saved_at. */
const SEEDED_OPEN: Row[] = ['OPEN#ACTIVE', 'OPEN#V#000001'].map((sk) => ({ pk: SETTINGS_PK(A), sk, tenant_id: A, version: 1, value: { open: true } }));

// ---------------------------------------------------------------- what every answer keeps to

const TOKEN = /^(t|x)-[A-Za-z0-9]{10}$/;
function always(results: Played[], marks: string[] = []): void {
  const bad: string[] = [];
  for (const r of results) {
    if (r.value?.statusCode !== undefined && Object.entries(r.value.headers ?? {}).find(([k]) => k.toLowerCase() === 'cache-control')?.[1] !== 'no-store') bad.push(`no "no-store" on ${r.value.statusCode}`);
    for (const c of r.calls) {
      if (c.ai || c.service === 'network') bad.push(`called ${c.service} ${c.op}`);
      if (c.error === 'AccessDeniedException') bad.push(`the role refuses ${c.op} ${JSON.stringify(c.input).slice(0, 300)}`);
      if (c.service === 'dynamodb' && /Delete/.test(c.op)) bad.push(`deletes: ${c.op}`);
    }
    if ([401, 403, 404].includes(r.value?.statusCode) && writes(r).length) bad.push(`a refused call wrote: ${writes(r).map((c) => c.op).join(', ')}`);
    for (const l of r.lines) for (const m of [MARK_A, MARK_B, ...marks]) if (l.text.includes(m)) bad.push(`a log line holds a saved value: ${l.text.slice(0, 200)}`);
  }
  expect([...new Set(bad)], 'what holds for every answer').toEqual([]);
}
const say = (r: Played) => `${statusOf(r)} ${JSON.stringify(bodyOf(r) ?? r.threw ?? '').slice(0, 600)}`;
/** The value of one setting after a save, read from the answer of a PUT or a back to standard. */
const savedValue = (r: Played) => bodyOf(r)?.value;
const topicsOf = (v: any): any[] => v?.topics ?? [];

test.describe('NH-460 help desk settings (runs helpDeskHr once, at 1280)', () => {
  test.describe.configure({ timeout: 300_000 });

  test('AC-1 Nothing set up: all nine settings answer the standard of spec A.2 with version 0, Something private beside the topics, nothing written; a seeded row with no saver answers null', async () => {
    once();
    const r = play([getAll(WHO.admin), getAll(WHO.hr), ...WORDS.map((w) => getOne(w, WHO.admin))]);
    always(r);
    const want = standardFor('ZA');
    for (const [i, who] of [[0, 'the Administrator'], [1, 'HR']] as const) {
      expect(statusOf(r[i]!), `${who} reads all nine: ${say(r[i]!)}`).toBe(200);
      const all = bodyOf(r[i]!).settings;
      expect(Object.keys(all ?? {}).sort(), 'the nine address words, and no other').toEqual([...WORDS].sort());
      for (const w of WORDS) {
        const s = all[w];
        expect.soft({ version: s?.version, standard: s?.standard, saved_by: s?.saved_by, saved_at: s?.saved_at, saved_by_name: s?.saved_by_name }, `${who}: ${w}`)
          .toEqual({ version: 0, standard: true, saved_by: null, saved_at: null, saved_by_name: null });
        expect.soft(s?.value, `${who}: the standard ${w}`).toEqual(want[w]);
      }
      expect(all.topics?.fixed_topics, 'Something private sits beside the topics').toEqual(FIXED);
      expect(topicsOf(all.topics?.value).map((t) => t.id), 'and never inside them').not.toContain('private');
    }
    WORDS.forEach((w, n) => {
      const one = r[2 + n]!;
      expect(statusOf(one), `GET /settings/${w}: ${say(one)}`).toBe(200);
      const s = oneOf(one, w);
      expect.soft({ version: s?.version, standard: s?.standard, value: s?.value }, `GET /settings/${w} gives the same`).toEqual({ version: 0, standard: true, value: want[w] });
      if (w === 'topics') expect.soft(s?.fixed_topics, 'one topic call carries Something private too').toEqual(FIXED);
    });
    expect(r.flatMap(writes).map((c) => c.op), 'nothing was written').toEqual([]);
    expect(r.at(-1)!.rows, 'the table is still empty').toEqual([]);

    // A value sent back unchanged is never refused for Something private (F-7).
    const back = play([put('topics', 0, bodyOf(r[0]!).settings.topics.value)]);
    expect(statusOf(back[0]!), `the topics sent back as read: ${say(back[0]!)}`).toBe(200);

    // HD-02's seeded OPEN row: no saved_by and no saved_at, so null for each, never an error. The other eight stay standard.
    const seeded = play([getAll(WHO.admin), getOne('open', WHO.admin)], SEEDED_OPEN);
    always(seeded);
    expect(statusOf(seeded[0]!), say(seeded[0]!)).toBe(200);
    const open = bodyOf(seeded[0]!).settings.open;
    expect({ ...open }, 'the seeded OPEN row').toEqual({ version: 1, standard: false, value: { open: true }, saved_by: null, saved_at: null, saved_by_name: null });
    expect(oneOf(seeded[1]!, 'open')?.saved_by, 'one setting call: null too').toBeNull();
    for (const w of WORDS.filter((x) => x !== 'open')) expect.soft(bodyOf(seeded[0]!).settings[w]?.version, `${w} beside it is standard`).toBe(0);

    // Switching the help desk on writes nothing (D-460.2): the module seed is called as set-modules calls it.
    const sent = spawnSync(process.execPath, ['--input-type=module', '-e', `
      const m = await import(${JSON.stringify(`file://${join(REPO, 'scripts', 'tenancy', 'module-seeds', 'help_desk.mjs')}`)});
      const asked = [];
      const ddb = { send: async (c) => { asked.push(c?.constructor?.name ?? 'send'); return {}; } };
      await (m.default ?? m.seed)({ ddb, env: 'dev', tenantId: ${JSON.stringify(A)}, table: 'naleko-people-dev-tenants', by: 'nh-460', log: () => {} });
      process.stdout.write(JSON.stringify(asked));`], { encoding: 'utf8', cwd: REPO });
    expect(sent.status, `the seed runs: ${sent.stderr}`).toBe(0);
    expect(JSON.parse(sent.stdout || 'null'), 'switching on sends nothing').toEqual([]);
  });

  test('AC-2 Country: Zimbabwe, Zambia and no country get the same topics with no outside route; South Africa gets it; the country comes from the company card only', async () => {
    once();
    const cases: [string, typeof WHO.admin, 'ZA' | 'ZW' | 'ZM' | null][] = [['South Africa', WHO.admin, 'ZA'], ['Zimbabwe', WHO.adminZW, 'ZW'], ['Zambia', WHO.adminZM, 'ZM'], ['no country', WHO.adminNone, null]];
    for (const [what, who, country] of cases) {
      // The country sent with the call is read before anything is saved, so the answer is the standard itself (a saved row would hide it).
      const r = play([getAll(who), getOne('private', who), getOne('private', who, { query: { country: 'ZA' }, headers: { 'x-country': 'ZA' } }), standard('private', 0, who)]);
      always(r);
      expect(statusOf(r[0]!), `${what}: ${say(r[0]!)}`).toBe(200);
      const all = bodyOf(r[0]!).settings;
      for (const w of WORDS) expect.soft(all[w]?.value, `${what}: ${w}`).toEqual(standardFor(country)[w]);
      expect.soft(all.topics?.fixed_topics, `${what}: Something private`).toEqual(FIXED);
      expect.soft(oneOf(r[1]!, 'private')?.value?.outside_route, `${what}: one setting`).toBe(country === 'ZA');
      expect.soft(statusOf(r[3]!), `${what}: back to standard ${say(r[3]!)}`).toBe(200);
      expect.soft(savedValue(r[3]!), `${what}: back to standard saves the country's own standard`).toEqual(standardFor(country).private);
      expect.soft(oneOf(r[2]!, 'private')?.value?.outside_route, `${what}: a country sent with the call changes nothing`).toBe(country === 'ZA');
    }
    // A save that names South Africa in the body, the query or a header is still judged by the card's own country.
    const r = play([
      { event: eventOf(callOf('PUT', '/settings/{type}'), WHO.adminZM, { type: 'private', body: { expected_version: 0, value: { people: [], outside_route: true }, country: 'ZA', tenant_country: 'ZA' }, query: { country: 'ZA' }, headers: { 'x-country': 'ZA' } }) },
    ]);
    expect(statusOf(r[0]!), `Zambia, "ZA" sent three ways: ${say(r[0]!)}`).toBe(400);
    expect(writes(r[0]!).length, 'nothing written').toBe(0);
  });

  test('AC-3 Save and versions: a rename, a hidden topic and a new topic with a choice question give version 1 with server ids; HR reads it; a second save gives 2; version 1 never changes', async () => {
    once();
    const first = clone(STD_TOPICS) as any;
    first.topics[1].name = 'Pay and wages';
    first.topics[4].shown = false;
    first.topics.push({ name: 'Uniforms', shown: true, reply_days: null, answerers: [], extra_questions: [{ label: 'What size?', kind: 'choice', required: true, choices: ['Small', 'Large'] }] });
    const r = play([put('topics', 0, first), getOne('topics', WHO.admin), getOne('topics', WHO.hr), getAll(WHO.hr), versions('topics')]);
    always(r);
    expect(statusOf(r[0]!), say(r[0]!)).toBe(200);
    expect(bodyOf(r[0]!).version, 'version 1').toBe(1);
    const v1 = savedValue(r[0]!);
    const list = topicsOf(v1);
    expect(list.map((t) => t.name), 'the names in their order').toEqual([...NAMES.map(([, n]) => n).map((n) => (n === 'Pay and payslips' ? 'Pay and wages' : n)), 'Uniforms']);
    expect(list.slice(0, 11).map((t) => t.id), 'renaming keeps the id').toEqual(NAMES.map(([id]) => id));
    expect(list.find((t) => t.id === 'benefits')?.shown, 'benefits hidden, still there').toBe(false);
    const made = list[11];
    expect(made?.id, 'the new topic got an id from the server').toMatch(TOKEN);
    expect(made?.id?.startsWith('t-')).toBe(true);
    expect(made?.extra_questions?.[0]?.id, 'and its question').toMatch(/^x-[A-Za-z0-9]{10}$/);
    expect(made?.extra_questions?.[0], 'the question as sent').toMatchObject({ label: 'What size?', kind: 'choice', required: true, choices: ['Small', 'Large'] });

    // Child lock nh-460.3 (29 Dec 2026, HD-12): the name of the person who saved is given now, from their own record. Never saved stays null.
    const them = OLD_WORLD.tables.core_people.find((p) => p['person_id'] === 'admin-a')!;
    const ADMIN_NAME = `${them['first_name']} ${them['last_name']}`;
    for (const [i, who] of [[1, 'the Administrator'], [2, 'HR']] as const) {
      const s = oneOf(r[i]!, 'topics');
      expect(statusOf(r[i]!), `${who} reads it: ${say(r[i]!)}`).toBe(200);
      expect({ version: s?.version, standard: s?.standard, saved_by: s?.saved_by, saved_by_name: s?.saved_by_name }, who).toEqual({ version: 1, standard: false, saved_by: WHO.admin.sub, saved_by_name: ADMIN_NAME });
      expect(typeof s?.saved_at === 'string' && !Number.isNaN(Date.parse(s.saved_at)) && s.saved_at.endsWith('Z'), `${who}: saved_at is a UTC time (${s?.saved_at})`).toBe(true);
      expect(s?.value, `${who}: the saved value`).toEqual(v1);
      expect(s?.fixed_topics, `${who}: Something private still beside it`).toEqual(FIXED);
    }
    expect(bodyOf(r[3]!).settings.topics.value, 'HR\'s read of all nine shows it too').toEqual(v1);
    expect(bodyOf(r[3]!).settings.times.version, 'the other settings stay standard').toBe(0);
    expect(bodyOf(r[4]!).versions?.map((v: any) => v.version), 'versions lists 1').toEqual([1]);
    expect(bodyOf(r[4]!).versions?.[0]?.value, 'with its value').toEqual(v1);

    const rows1 = settingRows(r[0]!, A);
    expect(Object.keys(rows1).sort(), 'one version row and the ACTIVE row, keys from keys.mjs (six digits)').toEqual(['TOPICS#ACTIVE', 'TOPICS#V#000001']);
    for (const sk of Object.keys(rows1)) expect.soft({ ...rows1[sk], value: undefined }, sk).toEqual({ pk: SETTINGS_PK(A), sk, tenant_id: A, version: 1, saved_by: WHO.admin.sub, saved_at: rows1[sk]!['saved_at'], value: undefined, ...extra(rows1[sk]!) });

    // A second save from version 1.
    const second = clone(v1);
    second.topics[11].reply_days = 3;
    second.topics.push({ name: 'Parking', shown: true, reply_days: null, answerers: [], extra_questions: [] });
    const desk: Desk = r[0]!.rows;
    const s2 = play([put('topics', 1, second), versions('topics'), getOne('topics')], desk);
    always(s2);
    expect(statusOf(s2[0]!), say(s2[0]!)).toBe(200);
    expect(bodyOf(s2[0]!).version, 'version 2').toBe(2);
    const v2 = savedValue(s2[0]!);
    expect(topicsOf(v2)[11]?.id, 'ids never change').toBe(made.id);
    expect(topicsOf(v2)[12]?.id, 'a second new topic gets its own new id').toMatch(/^t-[A-Za-z0-9]{10}$/);
    expect(topicsOf(v2)[12]?.id).not.toBe(made.id);
    expect(bodyOf(s2[1]!).versions?.map((v: any) => v.version), 'versions lists 2 then 1').toEqual([2, 1]);
    expect(bodyOf(s2[1]!).versions?.map((v: any) => v.value), 'each with its own value').toEqual([v2, v1]);
    expect(oneOf(s2[2]!, 'topics')?.version).toBe(2);
    const rows2 = settingRows(s2[0]!, A);
    expect(Object.keys(rows2).sort()).toEqual(['TOPICS#ACTIVE', 'TOPICS#V#000001', 'TOPICS#V#000002']);
    expect(rows2['TOPICS#V#000001'], 'version 1 is exactly as it was').toEqual(rows1['TOPICS#V#000001']);

    // Every one of the eight settings that can be saved here takes its own standard value back as version 1.
    for (const w of WORDS.filter((x) => x !== 'open')) {
      const one = play([put(w, 0, standardFor('ZA')[w]), getOne(w)]);
      always(one);
      expect.soft(statusOf(one[0]!), `${w} saved: ${say(one[0]!)}`).toBe(200);
      expect.soft(Object.keys(settingRows(one[0]!, A)).sort(), `${w}: its two rows`).toEqual([`${STORED[w]}#ACTIVE`, `${STORED[w]}#V#000001`]);
      expect.soft(oneOf(one[1]!, w)?.version, `${w}: read back`).toBe(1);
    }

    // Versions come newest first, at most 50 to a page, with "next" when there are more.
    const many = Array.from({ length: 51 }, (_x, i) => ({ reply_days: (i % 30) + 1, working_days: ['MON'], remind_day_before: false }));
    const paged = play([versions('times')], saved(A, 'TIMES', many.at(-1), 51, many.slice(0, -1)));
    const page = bodyOf(paged[0]!);
    expect(statusOf(paged[0]!), say(paged[0]!)).toBe(200);
    expect(page.versions?.length, 'at most 50').toBeLessThanOrEqual(50);
    expect(page.versions?.[0]?.version, 'newest first').toBe(51);
    expect(page.versions?.map((v: any) => v.version), 'in order').toEqual([...page.versions.map((v: any) => v.version)].sort((a: number, b: number) => b - a));
    expect(!!page.next, 'and "next", because there are more').toBe(true);
    const fifty = play([versions('times')], saved(A, 'TIMES', many[49], 50, many.slice(0, 49)));
    expect(bodyOf(fifty[0]!).versions?.length, 'fifty fit on one page').toBe(50);
    expect(bodyOf(fifty[0]!).next ?? null, 'with no "next"').toBeNull();
    const none = play([versions('times')]);
    expect(bodyOf(none[0]!), 'a company with none saved').toEqual({ versions: [] });
  });

  test('AC-4 Older copy: of two saves from the same version one wins and the other gets 409 STALE_VERSION with the current version and stores nothing; a save that races another stores nothing; a bad expected_version is 400', async () => {
    once();
    const v1 = clone(STD_TOPICS) as any;
    v1.topics[0].name = `Leave ${MARK_A}`;
    const desk = saved(A, 'TOPICS', v1, 1);
    const one = clone(v1); one.topics[1].name = 'Pay one';
    const two = clone(v1); two.topics[1].name = 'Pay two';
    const r = play([put('topics', 1, one), put('topics', 1, two), getOne('topics'), versions('topics'), put('topics', 0, two)], desk);
    always(r);
    expect([statusOf(r[0]!), statusOf(r[1]!)], `${say(r[0]!)} / ${say(r[1]!)}`).toEqual([200, 409]);
    expect(bodyOf(r[1]!), 'the second').toEqual({ error: 'STALE_VERSION', version: 2 });
    expect(Object.keys(settingRows(r[1]!, A)).sort(), 'the second wrote no row').toEqual(['TOPICS#ACTIVE', 'TOPICS#V#000001', 'TOPICS#V#000002']);
    expect(topicsOf(oneOf(r[2]!, 'topics')?.value)[1]?.name, 'the first is stored').toBe('Pay one');
    expect(bodyOf(r[3]!).versions?.map((v: any) => v.version), 'nothing of the second').toEqual([2, 1]);
    expect(JSON.stringify(r[3]!.rows), 'not one word of it').not.toContain('Pay two');
    expect(bodyOf(r[4]!), 'from version 0 once 2 is there').toEqual({ error: 'STALE_VERSION', version: 2 });

    // Back to standard from an older copy: the same 409, nothing stored.
    const b = play([standard('topics', 1), standard('topics', 1), standard('times', 1)], desk);
    expect([statusOf(b[0]!), statusOf(b[1]!), statusOf(b[2]!)], `${say(b[0]!)} / ${say(b[1]!)} / ${say(b[2]!)}`).toEqual([200, 409, 409]);
    expect(bodyOf(b[1]!)).toEqual({ error: 'STALE_VERSION', version: 2 });
    expect(bodyOf(b[2]!), 'times was never saved: its version is 0').toEqual({ error: 'STALE_VERSION', version: 0 });
    expect(Object.keys(settingRows(b[2]!, A)).sort()).toEqual(['TOPICS#ACTIVE', 'TOPICS#V#000001', 'TOPICS#V#000002']);

    // A race: between this save's read and its write another save lands. The transaction's own conditions must refuse it (409) and store nothing.
    const theirs = (v: number, withVersionRow: boolean): Row[] => {
      const val = clone(v1); val.topics[1].name = `Theirs ${v}`;
      const rows = saved(A, 'TOPICS', val, v);
      return withVersionRow ? rows.filter((x) => x.sk === 'TOPICS#ACTIVE' || x.sk === `TOPICS#V#${six(v)}`) : rows.filter((x) => x.sk === 'TOPICS#ACTIVE');
    };
    const races: [string, Desk, number, Row[]][] = [
      ['another save landed whole', desk, 1, theirs(2, true)],
      ['only their ACTIVE row is seen yet', desk, 1, theirs(2, false)],
      ['a first save races a first save', [], 0, theirs(1, false)],
      ['back to standard races a save', desk, 1, theirs(2, false)],
    ];
    for (const [what, start, from, landed] of races) {
      const step: Step = what.startsWith('back') ? standard('topics', from) : put('topics', from, one);
      const raced = play([{ ...step, race: landed }], start);
      const want = [...start.filter((x) => !landed.some((l) => l.sk === x.sk)), ...landed].sort((a, b2) => (a.sk < b2.sk ? -1 : 1));
      expect.soft(statusOf(raced[0]!), `${what}: ${say(raced[0]!)}`).toBe(409);
      expect.soft(bodyOf(raced[0]!)?.version, `${what}: the current version`).toBe(landed[0]!['version']);
      expect.soft(raced[0]!.rows.filter((x) => x.pk === SETTINGS_PK(A)), `${what}: the table holds exactly the other save's rows`).toEqual(want);
    }

    // A version row that is somehow already there is never written over (spec A.4: "only if it is not there").
    const stray = [...desk, { pk: SETTINGS_PK(A), sk: 'TOPICS#V#000002', tenant_id: A, version: 2, saved_by: 'sub-other', saved_at: '2027-01-05T08:00:00.000Z', value: { topics: [] } }];
    const s = play([put('topics', 1, one)], stray);
    expect(statusOf(s[0]!), `a stray version 2: ${say(s[0]!)}`).toBe(409);
    expect(settingRows(s[0]!, A)['TOPICS#V#000002'], 'left exactly as it was').toEqual(stray.at(-1));
    expect(settingRows(s[0]!, A)['TOPICS#ACTIVE']?.['version'], 'ACTIVE still 1').toBe(1);

    // expected_version: missing, or not a whole number 0 or more.
    const odd: [string, unknown][] = [['missing', undefined], ['-1', -1], ['1.5', 1.5], ['"1"', '1'], ['null', null], ['true', true]];
    const bad = play([
      ...odd.map(([, v]) => putBody('topics', v === undefined ? { value: v1 } : { expected_version: v, value: v1 })),
      ...odd.map(([, v]) => ({ event: eventOf(callOf('POST', '/settings/{type}/standard'), WHO.admin, { type: 'topics', body: v === undefined ? {} : { expected_version: v } }) })),
    ], desk);
    always(bad);
    bad.forEach((x, i) => {
      expect.soft(statusOf(x), `${i < odd.length ? 'PUT' : 'back to standard'}, expected_version ${odd[i % odd.length]![0]}: ${say(x)}`).toBe(400);
      expect.soft(bodyOf(x)?.error).toBe('INVALID_FIELD');
    });
    expect(bad.flatMap(writes).length, 'nothing written').toBe(0);
  });

  test('AC-5 Wrong shape: each rule of spec A.3 is refused with 400 INVALID_SETTING, its place and a code, and nothing is written', async () => {
    once();
    const std = standardFor('ZA');
    const T = () => clone(std.topics) as any;
    const newTopic = (name: string, more: Record<string, unknown> = {}) => ({ name, shown: true, reply_days: null, answerers: [], extra_questions: [], ...more });
    const q = (more: Record<string, unknown> = {}) => ({ label: 'A question', kind: 'text', required: false, ...more });
    const with_ = (f: (t: any) => void) => { const t = T(); f(t); return t; };
    type Bad = [string, string, unknown, string[], string?, typeof WHO.admin?];
    const at = (...p: (string | number)[]) => p.map(String);
    const big = with_((t) => {
      for (let n = 0; n < 6; n += 1) {
        t.topics.push(newTopic(`Big ${n}`, { extra_questions: Array.from({ length: 8 }, (_x, j) => q({ label: `Question ${n}-${j}`, kind: 'choice', choices: Array.from({ length: 20 }, (_y, k) => `Choice ${n}-${j}-${k} ${'w'.repeat(40)}`) })) }));
      }
    });
    const thirty = with_((t) => { for (let n = 0; n < 19; n += 1) t.topics.push(newTopic(`Own ${n}`)); });
    const BAD: Bad[] = [
      ['a missing key (times)', 'times', { reply_days: 2, working_days: ['MON'] }, at('remind_day_before')],
      ['a missing key (a topic)', 'topics', with_((t) => { delete t.topics[2].shown; }), at('topics', 2)],
      ['an extra key (page)', 'page', { ...(std.page as object), colour: 'red' }, at('colour')],
      ['an extra key (a topic)', 'topics', with_((t) => { t.topics[3].colour = 'red'; }), at('topics', 3)],
      ['a topic removed', 'topics', with_((t) => { t.topics.splice(6, 1); }), at('topics')],
      ['an extra question of the standard removed', 'topics', with_((t) => { t.topics[5].extra_questions.splice(0, 1); }), at('topics', 5)],
      ['30 stored topics', 'topics', with_((t) => { for (let n = 0; n < 19; n += 1) t.topics.push(newTopic(`Own ${n}`)); }), at('topics')],
      ['a second shown "Benefits", spelled " benefits"', 'topics', with_((t) => { t.topics.push(newTopic(' benefits')); }), at('topics')],
      ['a second shown name that differs only by case and spaces', 'topics', with_((t) => { t.topics.push(newTopic('PAY AND  payslips')); }), at('topics')],
      ['"Something private" as a name', 'topics', with_((t) => { t.topics.push(newTopic('Something private')); }), at('topics', 11)],
      ['"something  PRIVATE" as a hidden topic\'s name', 'topics', with_((t) => { t.topics[10].name = 'something  PRIVATE'; t.topics[10].shown = false; }), at('topics', 10)],
      ['id "private"', 'topics', with_((t) => { t.topics.push(newTopic('Private matters', { id: 'private' })); }), at('topics', 11)],
      ['a topic id the server never gave', 'topics', with_((t) => { t.topics.push(newTopic('Uniforms', { id: 't-chosen0001' })); }), at('topics', 11), 'UNKNOWN_ID'],
      ['a question id the server never gave', 'topics', with_((t) => { t.topics[1].extra_questions.push(q({ id: 'x-chosen0001' })); }), at('topics', 1), 'UNKNOWN_ID'],
      ['a standard question id moved to another topic', 'topics', with_((t) => { t.topics[1].extra_questions.push(q({ id: 'who_for' })); }), at('topics', 1), 'UNKNOWN_ID'],
      ['a name of only spaces', 'topics', with_((t) => { t.topics[0].name = '   '; }), at('topics', 0)],
      ['a name of 61 letters', 'topics', with_((t) => { t.topics[0].name = 'n'.repeat(61); }), at('topics', 0)],
      ['9 extra questions', 'topics', with_((t) => { t.topics[1].extra_questions = Array.from({ length: 9 }, (_x, j) => q({ label: `Q ${j}` })); }), at('topics', 1)],
      ['an unknown kind', 'topics', with_((t) => { t.topics[1].extra_questions = [q({ kind: 'colour' })]; }), at('topics', 1)],
      ['a choice question with one choice', 'topics', with_((t) => { t.topics[1].extra_questions = [q({ kind: 'choice', choices: ['Only'] })]; }), at('topics', 1)],
      ['a choice question with the same choice twice', 'topics', with_((t) => { t.topics[1].extra_questions = [q({ kind: 'choice', choices: ['Yes', 'Yes'] })]; }), at('topics', 1)],
      ['a topic reply time of 0 days', 'topics', with_((t) => { t.topics[0].reply_days = 0; }), at('topics', 0)],
      ['a topic reply time of 31 days', 'topics', with_((t) => { t.topics[0].reply_days = 31; }), at('topics', 0)],
      ['no topic shown', 'topics', with_((t) => { for (const x of t.topics) x.shown = false; }), at('topics')],
      ['reply_days 0', 'times', { ...(std.times as object), reply_days: 0 }, at('reply_days')],
      ['reply_days 31', 'times', { ...(std.times as object), reply_days: 31 }, at('reply_days')],
      ['reply_days 2.5', 'times', { ...(std.times as object), reply_days: 2.5 }, at('reply_days')],
      ['no working days', 'times', { ...(std.times as object), working_days: [] }, at('working_days')],
      ['a working day twice', 'times', { ...(std.times as object), working_days: ['MON', 'MON'] }, at('working_days')],
      ['a day that is not a day', 'times', { ...(std.times as object), working_days: ['MON', 'FUN'] }, at('working_days')],
      ['{name} in after_send', 'page', { ...(std.page as object), after_send: 'Hello {name}, HR replies by {date}.' }, at('after_send')],
      ['a welcome of only spaces', 'page', { ...(std.page as object), welcome: '  ' }, at('welcome')],
      ['an email key missing', 'emails', { received: true, replied: true, ask_back: true }, at('closed')],
      ['an extra email key (due_tomorrow)', 'emails', { ...(std.emails as object), due_tomorrow: true }, at('due_tomorrow')],
      ['an email switch that is not true or false', 'emails', { ...(std.emails as object), replied: 'yes' }, at('replied')],
      ['closed_years 11', 'keep', { closed_years: 11 }, at('closed_years')],
      ['closed_years 0', 'keep', { closed_years: 0 }, at('closed_years')],
      ['outside_route true in Zambia', 'private', { people: [], outside_route: true }, at('outside_route'), undefined, WHO.adminZM],
      ['outside_route true in Zimbabwe', 'private', { people: [], outside_route: true }, at('outside_route'), undefined, WHO.adminZW],
      ['outside_route true with no country', 'private', { people: [], outside_route: true }, at('outside_route'), undefined, WHO.adminNone],
      ['two extra questions with the same id', 'topics', with_((t) => { t.topics[5].extra_questions.push(clone(t.topics[5].extra_questions[0])); }), at('topics', 5)],
      ['two topics with the same id', 'topics', with_((t) => { t.topics.push({ ...clone(t.topics[0]), name: 'Leave again', shown: false }); }), at('topics')],
      ['choices on a question that is not a choice', 'topics', with_((t) => { t.topics[1].extra_questions = [q({ kind: 'text', choices: ['A', 'B'] })]; }), at('topics', 1)],
      ['an extra key on a question', 'topics', with_((t) => { t.topics[1].extra_questions = [q({ colour: 'red' })]; }), at('topics', 1)],
      ['a missing key on a question', 'topics', with_((t) => { const x: any = q(); delete x.required; t.topics[1].extra_questions = [x]; }), at('topics', 1)],
      ['a topic shown that is not true or false', 'topics', with_((t) => { t.topics[0].shown = 'yes'; }), at('topics', 0)],
      ['a question required that is not true or false', 'topics', with_((t) => { t.topics[1].extra_questions = [q({ required: 1 })]; }), at('topics', 1)],
      ['a question label of 121 letters', 'topics', with_((t) => { t.topics[1].extra_questions = [q({ label: 'l'.repeat(121) })]; }), at('topics', 1)],
      ['a question label of only spaces', 'topics', with_((t) => { t.topics[1].extra_questions = [q({ label: '   ' })]; }), at('topics', 1)],
      ['a question label that is not text', 'topics', with_((t) => { t.topics[1].extra_questions = [q({ label: 42 })]; }), at('topics', 1)],
      ['21 choices', 'topics', with_((t) => { t.topics[1].extra_questions = [q({ kind: 'choice', choices: Array.from({ length: 21 }, (_x, k) => `Choice ${k}`) })]; }), at('topics', 1)],
      ['a choice of 61 letters', 'topics', with_((t) => { t.topics[1].extra_questions = [q({ kind: 'choice', choices: ['Yes', 'c'.repeat(61)] })]; }), at('topics', 1)],
      ['a choice of only spaces', 'topics', with_((t) => { t.topics[1].extra_questions = [q({ kind: 'choice', choices: ['Yes', '  '] })]; }), at('topics', 1)],
      ['a topic reply time of 2.5 days', 'topics', with_((t) => { t.topics[0].reply_days = 2.5; }), at('topics', 0)],
      ['a topic reply time written as text', 'topics', with_((t) => { t.topics[0].reply_days = '5'; }), at('topics', 0)],
      ['remind_day_before that is not true or false', 'times', { ...(std.times as object), remind_day_before: 'yes' }, at('remind_day_before')],
      ['a welcome of 201 letters', 'page', { ...(std.page as object), welcome: 'w'.repeat(201) }, at('welcome')],
      ['an after_send of 301 letters', 'page', { ...(std.page as object), after_send: 'a'.repeat(301) }, at('after_send')],
      ['an after_send of only spaces', 'page', { ...(std.page as object), after_send: '   ' }, at('after_send')],
      ['closed_years 2.5', 'keep', { closed_years: 2.5 }, at('closed_years')],
      ['outside_route that is not true or false', 'private', { people: [], outside_route: 'yes' }, at('outside_route')],
      ['a value over 32 KB', 'topics', big, []],
      ['a value that is not an object', 'times', ['MON'], []],
    ];
    expect(Buffer.byteLength(JSON.stringify(big)), 'the big value is over 32 KB').toBeGreaterThan(32 * 1024);
    const results = BAD.map(([, w, value, , , who]) => play([put(w, 0, value, who ?? WHO.admin)])[0]!);
    always(results);
    const seen: Record<string, string> = {};
    const want: Record<string, string> = {};
    BAD.forEach(([what, , , place, code], i) => {
      const r = results[i]!;
      const b = bodyOf(r);
      const problems: { path: unknown; code: unknown }[] = Array.isArray(b?.problems) ? b.problems : [];
      const fits = problems.some((p) => {
        const parts = partsOf(p.path);
        return place.every((x, n) => parts[n] === x) && typeof p.code === 'string' && /^[A-Z][A-Z0-9_]*$/.test(p.code) && (!code || p.code === code);
      });
      const shapeOk = problems.every((p) => typeof p.code === 'string' && /^[A-Z][A-Z0-9_]*$/.test(p.code) && !/[a-z]{2,} [a-z]{2,} [a-z]{2,}/.test(String(p.code)));
      seen[what] = `${statusOf(r)} ${b?.error} ${fits && shapeOk ? 'at its place' : `not at ${place.join('.') || 'any place'}${code ? ` (${code})` : ''}: ${JSON.stringify(problems).slice(0, 300)}`} ${writes(r).length || r.rows.length ? 'WROTE' : 'nothing written'}`;
      want[what] = '400 INVALID_SETTING at its place nothing written';
    });
    expect(seen).toEqual(want);

    // The same shapes, right: each is accepted, so the refusals above are for the one fault each.
    const GOOD: [string, string, unknown, typeof WHO.admin?][] = [
      ['the standard topics', 'topics', std.topics],
      ['29 topics', 'topics', with_((t) => { for (let n = 0; n < 18; n += 1) t.topics.push(newTopic(`Own ${n}`)); })],
      ['a hidden topic with the same name as a shown one', 'topics', with_((t) => { t.topics.push(newTopic(' benefits', { shown: false })); })],
      ['8 extra questions of every kind', 'topics', with_((t) => { t.topics[1].extra_questions = ['text', 'long_text', 'date', 'number', 'yes_no', 'choice', 'text', 'date'].map((kind, j) => q({ label: `Q ${j}`, kind, ...(kind === 'choice' ? { choices: ['A', 'B'] } : {}) })); })],
      ['a topic reply time of 1 and of 30', 'topics', with_((t) => { t.topics[0].reply_days = 1; t.topics[1].reply_days = 30; })],
      ['a name of 60 letters', 'topics', with_((t) => { t.topics[0].name = 'n'.repeat(60); })],
      ['times at both ends', 'times', { reply_days: 30, working_days: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'], remind_day_before: false }],
      ['an after_send with no blanks', 'page', { welcome: 'Hello.', after_send: 'Thank you.' }],
      ['every email off', 'emails', { received: false, replied: false, ask_back: false, closed: false }],
      ['closed_years 10', 'keep', { closed_years: 10 }],
      ['outside_route false in Zambia', 'private', { people: [], outside_route: false }, WHO.adminZM],
      ['outside_route true in South Africa', 'private', { people: [], outside_route: true }],
      ['texts at their longest, with spaces around them (the length is counted after trimming)', 'topics', with_((t) => { t.topics[0].name = `  ${'n'.repeat(60)}  `; t.topics[1].extra_questions = [q({ label: ` ${'l'.repeat(120)} `, kind: 'choice', choices: [` ${'c'.repeat(60)} `, 'B'] })]; })],
      ['a page at its longest, with spaces around it', 'page', { welcome: ` ${'w'.repeat(200)} `, after_send: ` ${'a'.repeat(300)} ` }],
    ];
    expect(Buffer.byteLength(JSON.stringify(thirty))).toBeLessThan(32 * 1024);
    const good = GOOD.map(([, w, value, who]) => play([put(w, 0, value, who ?? WHO.admin)])[0]!);
    always(good);
    expect(Object.fromEntries(GOOD.map(([what], i) => [what, say(good[i]!).slice(0, 3)]))).toEqual(Object.fromEntries(GOOD.map(([what]) => [what, '200'])));
    // Every text is stored trimmed (spec A.3 "every text trimmed").
    const padded = good[GOOD.length - 2]!;
    const rowOf = (r: Played, sk: string): any => r.rows.find((x) => x['pk'] === SETTINGS_PK(A) && x['sk'] === sk)?.['value'];
    const pv: any = rowOf(padded, 'TOPICS#ACTIVE');
    expect.soft(savedValue(padded), 'the answer is what was stored').toEqual(pv);
    expect.soft(pv?.topics?.[0]?.name, 'a topic name is stored trimmed').toBe('n'.repeat(60));
    expect.soft(pv?.topics?.[1]?.extra_questions?.[0]?.label, 'a question label is stored trimmed').toBe('l'.repeat(120));
    expect.soft(pv?.topics?.[1]?.extra_questions?.[0]?.choices, 'choices are stored trimmed').toEqual(['c'.repeat(60), 'B']);
    expect.soft(rowOf(good[GOOD.length - 1]!, 'PAGE#ACTIVE'), 'the page words are stored trimmed').toEqual({ welcome: 'w'.repeat(200), after_send: 'a'.repeat(300) });
  });

  test('AC-6 Back to standard on TOPICS: the eleven standard topics come back named and shown, a company\'s own topics and questions are kept, hidden; it never answers 400; old versions stay', async () => {
    once();
    const v1 = clone(STD_TOPICS) as any;
    v1.topics[1].name = 'Pay and wages';
    v1.topics[4].shown = false;
    v1.topics[0].reply_days = 5;
    v1.topics.push({ id: 't-uniforms01', name: 'Uniforms', shown: true, reply_days: 4, answerers: [], extra_questions: [{ id: 'x-size000001', label: 'What size?', kind: 'choice', required: true, choices: ['Small', 'Large'] }] });
    const v2 = clone(v1); v2.topics[2].name = 'Hours';
    const desk = saved(A, 'TOPICS', v2, 2, [v1]);
    const r = play([standard('topics', 2), getOne('topics'), versions('topics')], desk);
    always(r);
    expect(statusOf(r[0]!), say(r[0]!)).toBe(200);
    expect(bodyOf(r[0]!).version, 'a new version').toBe(3);
    const back = savedValue(r[0]!);
    expect(topicsOf(back).slice(0, 11), 'the eleven standard topics, standard names, shown, standard reply time').toEqual(STD_TOPICS.topics);
    expect(topicsOf(back).slice(11), 'the company\'s own topic is kept, hidden, with its own name and question').toEqual([{ ...v1.topics[11], shown: false }]);
    expect(oneOf(r[1]!, 'topics')?.value).toEqual(back);
    expect(bodyOf(r[2]!).versions?.map((v: any) => v.version)).toEqual([3, 2, 1]);
    expect(bodyOf(r[2]!).versions?.slice(1).map((v: any) => v.value), 'versions 1 and 2 unchanged').toEqual([v2, v1]);
    for (const sk of ['TOPICS#V#000001', 'TOPICS#V#000002']) expect(settingRows(r[0]!, A)[sk], sk).toEqual(desk.find((x) => x.sk === sk));

    // An extra question the company added to pay stays on pay, after the standard ones; letters gets its two back, and keeps its own third.
    const withQ = clone(STD_TOPICS) as any;
    withQ.topics[1].extra_questions = [{ id: 'x-payweek001', label: 'Which week?', kind: 'date', required: false }];
    withQ.topics[5].extra_questions = [{ id: 'needed_by', label: 'By when?', kind: 'date', required: false }, { id: 'who_for', label: 'For whom?', kind: 'long_text', required: false }, { id: 'x-salary0001', label: 'Must it show your salary?', kind: 'yes_no', required: true }];
    const q = play([standard('topics', 1)], saved(A, 'TOPICS', withQ, 1));
    expect(statusOf(q[0]!), `a company question on pay: ${say(q[0]!)}`).toBe(200);
    const qt = topicsOf(savedValue(q[0]!));
    expect(qt[1]?.extra_questions, 'pay keeps it').toEqual(withQ.topics[1].extra_questions);
    expect(qt[5]?.extra_questions, 'letters: the two standard ones in their standard words first, then its own').toEqual([...LETTERS_QUESTIONS, withQ.topics[5].extra_questions[2]]);

    // Benefits renamed "Staff benefits", and the company's own "Benefits" beside it.
    const clash = clone(STD_TOPICS) as any;
    clash.topics[4].name = 'Staff benefits';
    clash.topics.push({ id: 't-benefits01', name: 'Benefits', shown: true, reply_days: null, answerers: [], extra_questions: [] });
    const c = play([standard('topics', 1), getOne('topics')], saved(A, 'TOPICS', clash, 1));
    expect(statusOf(c[0]!), `a name that now clashes: ${say(c[0]!)}`).toBe(200);
    const ct = topicsOf(savedValue(c[0]!));
    expect(ct.find((t) => t.id === 'benefits'), 'benefits is "Benefits" again, shown').toMatchObject({ name: 'Benefits', shown: true });
    expect(ct.find((t) => t.id === 't-benefits01'), 'the company\'s own "Benefits" is kept, hidden').toEqual({ ...clash.topics[11], shown: false });

    // 29 topics: 11 standard and 18 of the company's own.
    const full = clone(STD_TOPICS) as any;
    for (let n = 0; n < 18; n += 1) full.topics.push({ id: `t-own${String(n).padStart(7, '0')}`, name: `Own ${n}`, shown: n % 2 === 0, reply_days: null, answerers: [], extra_questions: [] });
    const f = play([standard('topics', 1)], saved(A, 'TOPICS', full, 1));
    expect(statusOf(f[0]!), `29 topics: ${say(f[0]!)}`).toBe(200);
    const ft = topicsOf(savedValue(f[0]!));
    expect(ft.length, 'still 29').toBe(29);
    expect(ft.slice(11).map((t) => [t.id, t.shown]), 'the 18 kept, in their order, hidden').toEqual(full.topics.slice(11).map((t: any) => [t.id, false]));

    // A company that never saved topics: back to standard gives the standard as version 1.
    const fresh = play([standard('topics', 0)]);
    expect(statusOf(fresh[0]!), say(fresh[0]!)).toBe(200);
    expect(savedValue(fresh[0]!)).toEqual(STD_TOPICS);
    // Every other setting goes back to exactly its standard.
    for (const w of WORDS.filter((x) => x !== 'open' && x !== 'topics')) {
      const other = (standardFor('ZA') as any)[w];
      const changed = w === 'times' ? { ...other, reply_days: 9 } : w === 'page' ? { ...other, welcome: 'Hello.' } : w === 'emails' ? { ...other, closed: false } : w === 'keep' ? { closed_years: 7 } : w === 'private' ? { ...other, outside_route: false } : other;
      const s = play([standard(w, 1)], saved(A, STORED[w]!, changed, 1));
      expect.soft(statusOf(s[0]!), `${w}: ${say(s[0]!)}`).toBe(200);
      expect.soft(savedValue(s[0]!), `${w}: exactly the standard`).toEqual(other);
    }
  });

  test('AC-7 Old copies stay: a topic copy made before a save that renames letters and changes its questions is unchanged after it, and shares nothing with the setting', async () => {
    once();
    const script = `
      await import(${JSON.stringify(`file://${join(__dirname, 'support', 'nh-458', 'stand-in', 'aws.mjs')}`)});
      const m = await import(${JSON.stringify(`file://${join(REPO, 'lambda', 'shared', 'help-desk', 'settings.mjs')}`)});
      const letters = { id: 'letters', name: 'Letters and certificates', shown: true, reply_days: null, answerers: [],
        extra_questions: [{ id: 'who_for', label: 'Who is the letter for?', kind: 'text', required: true }, { id: 'needed_by', label: 'When do you need it?', kind: 'date', required: true }] };
      const copy = m.topicCopy(letters);
      const before = JSON.stringify(copy);
      letters.name = 'Letters';
      letters.extra_questions[0].label = 'Changed';
      letters.extra_questions[1].kind = 'text';
      letters.extra_questions.push({ id: 'x-new0000001', label: 'New', kind: 'text', required: false });
      process.stdout.write(JSON.stringify({ copy, same: JSON.stringify(copy) === before }));`;
    const r = spawnSync(process.execPath, ['--no-warnings', '--import', join(__dirname, 'support', 'nh-458', 'stand-in', 'register.mjs'), '--input-type=module', '-e', script], { encoding: 'utf8', cwd: REPO });
    expect(r.status, `topicCopy runs: ${r.stderr.slice(0, 800)}`).toBe(0);
    const out = JSON.parse(r.stdout.trim().split('\n').at(-1) ?? '{}');
    expect(out.same, 'the copy did not move').toBe(true);
    expect({ id: out.copy?.id, name: out.copy?.name, extra_questions: out.copy?.extra_questions }, 'what a question keeps').toEqual({ id: 'letters', name: 'Letters and certificates', extra_questions: LETTERS_QUESTIONS });

    // Through the function: a save that renames letters and changes its questions leaves the version an old question saw as it was.
    const desk = saved(A, 'TOPICS', STD_TOPICS, 1);
    const next = clone(STD_TOPICS) as any;
    next.topics[5].name = 'Letters';
    next.topics[5].extra_questions[0].label = 'For whom?';
    const s = play([put('topics', 1, next), versions('topics')], desk);
    expect(statusOf(s[0]!), say(s[0]!)).toBe(200);
    expect(topicsOf(bodyOf(s[1]!).versions?.[1]?.value)[5], 'version 1\'s letters').toEqual(STD_TOPICS.topics[5]);
  });

  test('AC-8 Who: HR reads but never saves; versions are the Administrator\'s; employees and managers get 403; a paused company saves nothing; company B never sees company A\'s values or versions', async () => {
    once();
    const mine = clone(STD_TOPICS) as any;
    mine.topics[0].name = `Leave ${MARK_A}`;
    const desk = [...saved(A, 'TOPICS', mine, 1), ...saved(A, 'TIMES', { reply_days: 4, working_days: ['MON'], remind_day_before: false }, 1)];
    const cases: [string, Step, string][] = [
      ['HR reads all nine', getAll(WHO.hr), '200'],
      ['HR reads one', getOne('topics', WHO.hr), '200'],
      ['HR saves', put('times', 1, standardFor('ZA').times, WHO.hr), '403'],
      ['HR goes back to standard', standard('times', 1, WHO.hr), '403'],
      ['HR reads versions', versions('topics', WHO.hr), '403'],
      ['HR and Administrator saves', put('keep', 0, { closed_years: 4 }, WHO.hrAdmin), '200'],
      ...[WHO.emp, WHO.manager].flatMap((who): [string, Step, string][] => [
        [`${who.groups[0]} reads all nine`, getAll(who), '403'], [`${who.groups[0]} reads one`, getOne('topics', who), '403'],
        [`${who.groups[0]} saves`, put('times', 1, standardFor('ZA').times, who), '403'], [`${who.groups[0]} reads versions`, versions('topics', who), '403'],
        [`${who.groups[0]} goes back to standard`, standard('times', 1, who), '403'],
      ]),
      ['a paused company saves', put('times', 1, standardFor('ZA').times, WHO.pausedAdmin), '403'],
      ['a paused company goes back to standard', standard('times', 1, WHO.pausedAdmin), '403'],
      ['a paused company still reads', getOne('times', WHO.pausedAdmin), '200'],
    ];
    const r = play(cases.map((c) => c[1]), desk);
    always(r);
    expect(Object.fromEntries(cases.map(([what], i) => [what, String(statusOf(r[i]!))]))).toEqual(Object.fromEntries(cases.map(([what, , want]) => [what, want])));
    expect(oneOf(r[1]!, 'topics')?.value, 'HR reads the saved value').toEqual(mine);
    cases.forEach(([what, , want], i) => { if (want === '403') expect.soft(writes(r[i]!).length, `${what}: nothing written`).toBe(0); });
    expect(Object.keys(settingRows(r.at(-1)!, A)).sort(), 'only the HR-and-Administrator save was written').toEqual(['KEEP#ACTIVE', 'KEEP#V#000001', 'TIMES#ACTIVE', 'TIMES#V#000001', 'TOPICS#ACTIVE', 'TOPICS#V#000001']);

    // Company B: its own standard, never A's values or versions; its save lands in its own rows only.
    const b = play([getAll(WHO.adminB), getOne('topics', WHO.adminB), versions('topics', WHO.adminB), versions('times', WHO.adminB), put('topics', 0, standardFor('ZA').topics, WHO.adminB), put('times', 1, standardFor('ZA').times, WHO.adminB), getOne('topics', WHO.admin)], desk);
    always(b);
    expect(bodyOf(b[0]!).settings?.topics?.version, 'B reads its own standard').toBe(0);
    expect(bodyOf(b[0]!).settings?.topics?.value).toEqual(STD_TOPICS);
    expect(bodyOf(b[0]!).settings?.times?.version).toBe(0);
    expect(oneOf(b[1]!, 'topics')?.version).toBe(0);
    expect(bodyOf(b[2]!), 'A\'s versions never show').toEqual({ versions: [] });
    expect(bodyOf(b[3]!)).toEqual({ versions: [] });
    for (const x of b.slice(0, 6)) expect(JSON.stringify(x.value ?? ''), 'not a word of A\'s').not.toContain(MARK_A);
    expect(statusOf(b[4]!), `B saves from 0: ${say(b[4]!)}`).toBe(200);
    expect(bodyOf(b[4]!).version, 'its own version 1').toBe(1);
    expect(bodyOf(b[5]!), 'B cannot move on from A\'s version').toEqual({ error: 'STALE_VERSION', version: 0 });
    const keys = b.flatMap((x) => x.calls).filter((c) => c.service === 'dynamodb' && /help-desk/.test(JSON.stringify(c.input.TableName ?? c.input.TransactItems ?? ''))).flatMap((c) => {
      const parts: any[] = c.input.TransactItems ? c.input.TransactItems.flatMap((t: object) => Object.values(t)) : [c.input];
      return parts.map((p) => p.Key?.pk?.S ?? p.Item?.pk?.S ?? p.ExpressionAttributeValues?.[':pk']?.S ?? Object.values(p.ExpressionAttributeValues ?? {}).map((v: any) => v?.S).find((s: any) => typeof s === 'string' && s.startsWith('TENANT#')));
    });
    expect(keys.slice(0, keys.length - 1).filter((k) => k !== SETTINGS_PK(B)), 'every key company B\'s calls touched is its own').toEqual([]);
    expect(Object.keys(settingRows(b.at(-1)!, B)).sort()).toEqual(['TOPICS#ACTIVE', 'TOPICS#V#000001']);
    expect(settingRows(b.at(-1)!, A), 'A\'s rows untouched').toEqual(settingRows(play([getAll(WHO.admin)], desk)[0]!, A));
    expect(oneOf(b[6]!, 'topics')?.value, 'A still reads its own').toEqual(mine);

    // Company B names company A every way it could (body, query, headers, several spellings) on all five calls: the token's company decides alone.
    const AS_A = { tenant_id: A, tenantId: A, tenant: A, company: A, company_id: A, companyId: A };
    const A_HEADERS = { 'x-tenant-id': A, 'X-Tenant-Id': A, 'x-company-id': A, 'tenant-id': A, 'x-tenant': A, 'x-company': A };
    const asA = (method: string, path: string, type: string | undefined, body?: Record<string, unknown>): Step =>
      ({ event: eventOf(callOf(method, path), WHO.adminB, { ...(type ? { type } : {}), ...(body ? { body: { ...body, ...AS_A } } : {}), query: { ...AS_A }, headers: { ...A_HEADERS } }) });
    const named = [
      ['B reads all nine, naming A', asA('GET', '/settings', undefined)],
      ['B reads one, naming A', asA('GET', '/settings/{type}', 'topics')],
      ['B reads versions, naming A', asA('GET', '/settings/{type}/versions', 'topics')],
      ['B saves from 1 (A\'s version), naming A', asA('PUT', '/settings/{type}', 'times', { expected_version: 1, value: { reply_days: 9, working_days: ['SUN'], remind_day_before: true } })],
      ['B goes back to standard from 1 (A\'s version), naming A', asA('POST', '/settings/{type}/standard', 'topics', { expected_version: 1 })],
      ['B saves from 0, naming A', asA('PUT', '/settings/{type}', 'times', { expected_version: 0, value: { reply_days: 9, working_days: ['SUN'], remind_day_before: true } })],
      ['B goes back to standard from 0, naming A', asA('POST', '/settings/{type}/standard', 'topics', { expected_version: 0 })],
    ] as const;
    const n = play(named.map((x) => x[1]), desk);
    always(n);
    const nAnswers = Object.fromEntries(named.map(([what], i) => [what, `${statusOf(n[i]!)}`]));
    expect(nAnswers, 'B is answered as B').toEqual(Object.fromEntries(named.map(([what], i) => [what, i < 3 ? '200' : i < 5 ? '409' : '200'])));
    expect.soft(bodyOf(n[0]!).settings?.topics?.version, 'B reads its own standard, not A\'s version 1').toBe(0);
    expect.soft(bodyOf(n[0]!).settings?.times?.version).toBe(0);
    expect.soft(oneOf(n[1]!, 'topics')?.version).toBe(0);
    expect.soft(bodyOf(n[2]!), 'A\'s versions never show').toEqual({ versions: [] });
    expect.soft(bodyOf(n[3]!), 'B cannot move on from A\'s version').toEqual({ error: 'STALE_VERSION', version: 0 });
    expect.soft(bodyOf(n[4]!)).toEqual({ error: 'STALE_VERSION', version: 0 });
    for (const x of n) expect.soft(JSON.stringify(x.value ?? ''), 'not a word of A\'s').not.toContain(MARK_A);
    const touched = n.flatMap((x) => x.calls).filter((c) => c.service === 'dynamodb' && /help-desk/.test(JSON.stringify(c.input.TableName ?? c.input.TransactItems ?? ''))).flatMap((c) => {
      const parts: any[] = c.input.TransactItems ? c.input.TransactItems.flatMap((t: object) => Object.values(t)) : [c.input];
      return parts.map((p) => p.Key?.pk?.S ?? p.Item?.pk?.S ?? Object.values(p.ExpressionAttributeValues ?? {}).map((v: any) => v?.S).find((x: any) => typeof x === 'string' && x.startsWith('TENANT#')) ?? '(no key)');
    });
    expect.soft(touched.length, 'B\'s calls reach the help desk table').toBeGreaterThan(0);
    expect.soft(touched.filter((k) => k !== SETTINGS_PK(B)), 'every help desk key company B\'s calls touched is its own').toEqual([]);
    expect.soft(settingRows(n.at(-1)!, A), 'A\'s rows untouched').toEqual(settingRows(play([getAll(WHO.admin)], desk)[0]!, A));
    expect.soft(Object.keys(settingRows(n.at(-1)!, B)).sort(), 'B\'s two saves land in B\'s own rows').toEqual(['TIMES#ACTIVE', 'TIMES#V#000001', 'TOPICS#ACTIVE', 'TOPICS#V#000001']);
  });

  test('AC-9 Faults: a failed read of a setting fails the function with one log line that holds no value, never the standard; a failed write that is not a condition fails it too', async () => {
    once();
    const SECRET = 'SECRET-460-NOT-IN-LOGS';
    const desk = saved(A, 'TOPICS', { topics: STD_TOPICS.topics.map((t) => ({ ...t, name: t.id === 'leave' ? `Leave ${MARK_A}` : t.name })) }, 1);
    const failRead = (has: string) => ({ op: 'GetItem', table: 'help_desk', has, secret: SECRET });
    const failCard = { op: 'GetItem', table: 'tenants', secret: SECRET };
    const cases: [string, Step, Desk][] = [
      ['one setting, saved', { ...getOne('topics'), fail: failRead('TOPICS#ACTIVE') }, desk],
      ['one setting, never saved', { ...getOne('times'), fail: failRead('TIMES#ACTIVE') }, desk],
      ['all nine', { ...getAll(), fail: failRead('TIMES#ACTIVE') }, desk],
      ['a save', { ...put('topics', 1, STD_TOPICS), fail: failRead('TOPICS#ACTIVE') }, desk],
      ['back to standard', { ...standard('topics', 1), fail: failRead('TOPICS#ACTIVE') }, desk],
      ['a save whose transaction fails', { ...put('topics', 1, STD_TOPICS), fail: { op: 'TransactWriteItems', secret: SECRET } }, desk],
      ['back to standard whose transaction fails', { ...standard('topics', 1), fail: { op: 'TransactWriteItems', secret: SECRET } }, desk],
      // A failed read of the company card is never "no country" (outside_route false), wherever a standard or the country is needed.
      ['a save of PRIVATE whose company card read fails', { ...put('private', 0, { people: [], outside_route: true }), fail: failCard }, desk],
      ['back to standard on PRIVATE whose company card read fails', { ...standard('private', 0), fail: failCard }, desk],
      ['all nine whose company card read fails', { ...getAll(), fail: failCard }, desk],
      ['versions whose Query fails', { ...versions('topics'), fail: { op: 'Query', table: 'help_desk', secret: SECRET } }, desk],
      // A transaction cancelled for a reason that is not a failed condition (a clash, a throttle) is a fault, never 409.
      ['a save whose transaction is cancelled by a clash', { ...put('topics', 1, STD_TOPICS), fail: { op: 'TransactWriteItems', cancel: ['None', 'TransactionConflict'], secret: SECRET } }, desk],
      ['a save whose transaction is cancelled by a throttle', { ...put('topics', 1, STD_TOPICS), fail: { op: 'TransactWriteItems', cancel: ['ThrottlingError', 'None'], secret: SECRET } }, desk],
      ['back to standard whose transaction is cancelled by a clash', { ...standard('topics', 1), fail: { op: 'TransactWriteItems', cancel: ['TransactionConflict', 'None'], secret: SECRET } }, desk],
    ];
    for (const [what, step, start] of cases) {
      // The first step warms the module check, so a failed company card read in the second is the settings code's own read.
      const both = play([getOne('topics'), step], start);
      expect.soft(statusOf(both[0]!), `${what}: the warm-up read`).toBe(200);
      const r = both[1]!;
      expect.soft(r.threw ? 'threw' : say(r), `${what}: the function fails`).toBe('threw');
      expect.soft(r.lines.length, `${what}: one log line (${JSON.stringify(r.lines).slice(0, 400)})`).toBe(1);
      expect.soft(r.lines.filter((l) => l.text.includes(SECRET) || l.text.includes(MARK_A) || l.text.includes('Leave')).length, `${what}: the line holds no value`).toBe(0);
      expect.soft(r.rows, `${what}: nothing written`).toEqual(start);
    }
    // The country is read only when a standard is needed, and a failed read of it is never "no country" (outside_route false).
    const country = play([getOne('topics'), { ...getOne('private'), fail: { op: 'GetItem', table: 'tenants', secret: SECRET } }], desk);
    expect(country[1]!.threw ? 'threw' : say(country[1]!), 'a failed read of the company card, while the module answer is kept').toBe('threw');
    const read = play([getOne('topics')], desk)[0]!;
    expect(read.calls.filter((c) => c.service === 'dynamodb' && /tenants/.test(String(c.input.TableName))).length, 'a saved setting needs no company card read beyond the module check').toBeLessThanOrEqual(1);
  });

  test('AC-10 Nothing else moves: the five calls are built and the other 28 calls of helpDeskHr and all of helpDeskMe and helpDeskReader answer exactly as at the start of this change; access.mjs and the module seed are untouched; the three roles are as HD-01 froze them', async () => {
    once();
    const start = startOf(REPO);
    const dir = mkdtempSync(join(tmpdir(), 'nh460-start-'));
    try {
      execFileSync('sh', ['-c', `git -C "$1" archive "$2" lambda scripts/tenancy | tar -x -C "$3"`, 'sh', REPO, start, dir]);
      const everyone = makeCaller('hradmin', ['hr_staff', 'admin']);
      // The five are this card's: they no longer answer NOT_READY (so this test cannot pass before the card is built).
      const five = play(FIVE.map((c) => ({ event: eventOf(c, everyone, { type: 'times', body: { expected_version: c.key.endsWith('/standard') ? 1 : 0, value: standardFor('ZA').times } }) })));
      expect(five.map((r) => statusOf(r)), 'the five settings calls answer').toEqual([200, 200, 200, 200, 200]);
      // The rest compares with the start of this change only while this card lands (its base has no nh-460.spec.ts). Later cards (HD-04, HD-12, step B)
      // fill other calls, the roles and the seed on purpose, so this part must not trip them (standing list line 14).
      if (!nh460Landing(REPO, start)) return;
      const others = CALLS.filter((c) => !FIVE.some((f) => f.key === c.key));
      expect(others.filter((c) => c.fn === 'helpDeskHr').length, 'the other calls of helpDeskHr').toBe(28);
      const answer = (r: Played) => `${statusOf(r)} ${r.value?.body ?? ''}`;
      const desk = OLD_WORLD.tables.help_desk as Desk;
      for (const fn of ['helpDeskHr', 'helpDeskMe', 'helpDeskReader'] as const) {
        const mine = others.filter((c) => c.fn === fn);
        const steps = mine.map((c: Call): Step => ({ event: eventOf(c, c.who === 'asker' || c.who === 'maker' ? OLD_CALLERS.emp : everyone) }));
        const now = play(steps, desk, REPO, fn);
        const then = play(steps, desk, dir, fn);
        expect(Object.fromEntries(mine.map((c, i) => [c.key, answer(now[i]!)])), `${fn}: as at the start`).toEqual(Object.fromEntries(mine.map((c, i) => [c.key, answer(then[i]!)])));
        expect(now.flatMap(writes).length, `${fn}: none of them writes`).toBe(then.flatMap(writes).length);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    if (!nh460Landing(REPO, start)) return;
    const changed = spawnSync('git', ['diff', '--name-only', start, '--', 'lambda/shared/help-desk/access.mjs', 'scripts/tenancy/module-seeds/help_desk.mjs'], { cwd: REPO, encoding: 'utf8' });
    expect(changed.stdout.trim(), 'access.mjs and the module seed are not changed by this change').toBe('');
    const seed = spawnSync(process.execPath, ['--input-type=module', '-e', `const m = await import(${JSON.stringify(`file://${join(REPO, 'scripts', 'tenancy', 'module-seeds', 'help_desk.mjs')}`)}); process.stdout.write(String(m.available));`], { encoding: 'utf8', cwd: REPO });
    expect(seed.stdout, 'the module seed is still not available (step B turns it on)').toBe('false');
    for (const role of ['help_desk_me', 'help_desk_hr', 'help_desk_reader']) expect(isNh458RoleExact(role), `${role} holds exactly the lines HD-01 froze`).toBe(true);
  });
});

// ================================================================================================ on the test system

test.describe('NH-460 On the test system', () => {
  test('AC-12 @pepla-dev On Marula Foods the Administrator reads the reply times, saves the same value back from the version read, gets that version plus one, and reads it back', async ({ page, signIn }, testInfo) => {
    test.skip(!ON_DEV, 'Runs on the test system only.');
    test.setTimeout(5 * 60_000);
    const login = { email: process.env['E2E_ADMIN_FACTORY_EMAIL'] ?? '', password: process.env['E2E_ADMIN_FACTORY_PASSWORD'] ?? '' };
    expect(!!login.email && !!login.password, 'the Marula Foods Administrator sign-in is loaded (load-e2e-logins.py)').toBe(true);
    const api = devEmployeesApi();
    const token = watchIdToken(page);
    await signIn.open();
    await signIn.signInAs(login);
    await expect.poll(token, { message: 'the sign-in hands over an ID token', timeout: 60_000 }).not.toBe('');
    const headers = { Authorization: `Bearer ${token()}`, 'content-type': 'application/json' };
    const read = async () => {
      const r = await page.request.get(`${api}/v1/help-desk/settings/times`, { headers });
      expect(r.status(), `GET times: ${await r.text()}`).toBe(200);
      const b = await r.json();
      const s = b && typeof b === 'object' && 'version' in b ? b : b?.setting ?? b?.settings?.times;
      expect(Number.isInteger(s?.version), 'it has a version').toBe(true);
      return s as { version: number; value: unknown };
    };
    // The dev check runs each test at two widths, so the other run may save between this read and this save: then read fresh and try once more (F-6).
    let saved: { status: number; body: any } = { status: 0, body: null };
    let before = await read();
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const r = await page.request.put(`${api}/v1/help-desk/settings/times`, { headers, data: { expected_version: before.version, value: before.value } });
      saved = { status: r.status(), body: await r.json().catch(() => null) };
      if (saved.status !== 409) break;
      testInfo.annotations.push({ type: 'retry', description: `409 at version ${before.version} (${testInfo.project.name})` });
      before = await read();
    }
    expect(saved.status, `PUT times from version ${before.version}: ${JSON.stringify(saved.body)}`).toBe(200);
    expect(saved.body?.version, 'that version plus one').toBe(before.version + 1);
    const after = await read();
    expect(after.version, 'read back: the new version, or a later one from the other width').toBeGreaterThanOrEqual(before.version + 1);
    expect(after.value, 'the value did not change').toEqual(before.value);
  });
});

/** Fields a later card may add to a settings row (NH-458 2.3: "may add fields, never rename these"). */
function extra(row: Row): Record<string, unknown> {
  return Object.fromEntries(Object.entries(row).filter(([k]) => !['pk', 'sk', 'tenant_id', 'version', 'saved_by', 'saved_at', 'value'].includes(k)));
}
function callOf(method: string, path: string): Call {
  const c = CALLS.find((x) => x.method === method && x.path === `/v1/help-desk${path}`);
  if (!c) throw new Error(`no call ${method} ${path}`);
  return c;
}
