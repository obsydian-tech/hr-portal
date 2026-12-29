import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { REPO } from './support/infra-harness';
import { CALLS } from './support/nh-458/calls';
import { company, eventOf, keysOf, makeCaller, open, setting, type Caller, type Row } from './support/nh-458/world';
import { devEmployeesApi, watchIdToken } from './support/nh-411/company-name';
import { signOutInApp } from './support/nh-459/world';
import { nh462Landing } from './support/nh-462/older';
import { startOf } from './support/pins/speed';
import {
  A, B, FOUR, HELPED, HOME, HR_NAME, HR_ONLY, OPEN_ONE, SEARCH, WHO, ask, asked, bend, bodyOf, change, dept, find, helped, home, idsOf, inPause, itemRow, libraryReads, library,
  monthRow, moveTo, pk, play, publish, query, read, record, searchRow, statusOf, takeOff, topic, versionRow, without, writes, zip, type Def, type Played, type Step,
} from './support/nh-462/world';

/**
 * NH-462 (HD-05, amber): an employee finds and reads an answer. Spec onboarding-cards/specs/NH-462.md (round 2 PASS; its closing notes L-1 to L-6 are in here).
 * What these tests pin beyond the spec is in cards/nh-462.md (T-462.n). This file: the four server calls, AC-1 to AC-12, run once, at 1280, before merge, with
 * no browser: helpDeskHr's own calls make the rows and helpDeskMe reads them (support/nh-462/play.mjs). The pages (AC-13 to AC-16) are in nh-462-page.spec.ts,
 * the test system (AC-17) in nh-462-dev.spec.ts.
 */
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs the functions.');
const say = (r: Played) => `${statusOf(r)} ${JSON.stringify(r.threw ?? bodyOf(r) ?? '').slice(0, 500)}`;

/** What holds for every answer of an employee call, whatever the case. `secret`: what was typed, and what HR wrote. */
const HIDDEN_FIELDS = /"(audience|version|published_version|rev|review_on|state|tenant_id|pk|sk|searchable|words_bytes|confirmed_by|changed_by|created_by|saved_by|published_by|item_id|topic_id)"\s*:/;
function always(results: Played[], secret: string[] = []): void {
  const bad: string[] = [];
  for (const r of results) {
    if (r.value?.statusCode !== undefined && Object.entries(r.value.headers ?? {}).find(([k]) => k.toLowerCase() === 'cache-control')?.[1] !== 'no-store') bad.push(`no "no-store" on ${r.value.statusCode}`);
    for (const c of r.calls) {
      if (c.ai || c.service === 'network') bad.push(`called ${c.service} ${c.op}`);
      if (c.error === 'AccessDeniedException') bad.push(`the role refuses ${c.op} ${JSON.stringify(c.input).slice(0, 300)}`);
    }
    if (r.value?.statusCode >= 400 && writes(r).length) bad.push(`a refused call wrote: ${writes(r).map((c) => c.op).join(', ')}`);
    const text = String(r.value?.body ?? '');
    if (HIDDEN_FIELDS.test(text)) bad.push(`an answer carries ${HIDDEN_FIELDS.exec(text)![0]}`);
    if (/sub-\w+-[ab]|@nh458\.example|TENANT#|ten_[ab]458/.test(text)) bad.push(`an answer holds a sign-in id, an address or a key: ${text.slice(0, 200)}`);
    for (const l of r.lines) for (const s of ['TENANT#', 'sub-', HR_NAME, ...secret]) if (l.text.toLowerCase().includes(s.toLowerCase())) bad.push(`a log line holds "${s}": ${l.text.slice(0, 200)}`);
  }
  expect([...new Set(bad)], 'what holds for every answer').toEqual([]);
}
/** Each step answers 200; gives the results back. */
function run(steps: Step[], rows: Row[], secret: string[] = []): Played[] {
  const r = play(steps, rows);
  r.forEach((x, i) => { if (steps[i]!.event && statusOf(x) !== 200) throw new Error(`step ${i + 1} answered ${say(x)}`); });
  always(r.filter((_x, i) => steps[i]!.event && steps[i]!.fn !== 'helpDeskHr'), secret);
  return r;
}
const sorted = (xs: string[]) => [...xs].sort();
const names = (lib: { id: Record<string, string> }, ids: string[]) => ids.map((i) => Object.entries(lib.id).find(([, v]) => v === i)?.[0] ?? `? ${i}`);

test.describe('NH-462 The four calls (helpDeskHr writes, helpDeskMe reads, once, at 1280)', () => {
  test.describe.configure({ timeout: 300_000 });

  // ================================================================================================ AC-1

  const WHO_SEES: Def[] = [
    { key: 'all', title: 'Kestrel for all', words: 'Kestrel words.' },
    { key: 'packing', title: 'Kestrel for Packing', words: 'Kestrel words.', audience: dept('Packing') },
    { key: 'lower', title: 'Kestrel for packing', words: 'Kestrel words.', audience: dept('packing') },
    { key: 'part', title: 'Kestrel for Pack', words: 'Kestrel words.', audience: dept('Pack') },
    { key: 'dispatch', title: 'Kestrel for Dispatch', words: 'Kestrel words.', audience: dept('Dispatch') },
    { key: 'office', title: 'Kestrel for Office', words: 'Kestrel words.', audience: dept('Office') },
    { key: 'hr', title: 'Kestrel for HR', words: 'Kestrel words.', audience: HR_ONLY },
    { key: 'draft', title: 'Kestrel draft', words: 'Kestrel words.', state: 'draft' },
    { key: 'off', title: 'Kestrel taken off', words: 'Kestrel words.', state: 'off' },
    { key: 'odd', title: 'Kestrel for managers', words: 'Kestrel words.' },
    { key: 'none', title: 'Kestrel for nobody named', words: 'Kestrel words.' },
  ];
  const SEES: [string, Caller, string[]][] = [
    ['someone in Packing', WHO.packing, ['all', 'packing']],
    ['someone in Dispatch', WHO.dispatch, ['all', 'dispatch']],
    ['someone with no department', WHO.noDepartment, ['all']],
    ['a manager in Site', WHO.manager, ['all']],
    ['HR in Office', WHO.hr, ['all', 'office', 'hr']],
    ['an Administrator who is not HR, in Office', WHO.admin, ['all', 'office']],
  ];
  const whoSees = () => {
    const lib = library(WHO_SEES);
    let rows = bend(lib.rows, itemRow(lib.rows, lib.id['odd']!), { audience: { kind: 'managers' } });
    rows = bend(rows, itemRow(rows, lib.id['none']!), { audience: undefined });
    return { ...lib, rows };
  };

  test('AC-1 Only what is meant for them: for six kinds of people, search, topic, home and opening agree item by item; nothing hidden is counted', async () => {
    once();
    const lib = whoSees();
    const keys = WHO_SEES.map((d) => d.key);
    for (const [what, by, want] of SEES) {
      const opened = play([find(by, 'kestrel'), topic(by, 'pay'), home(by), ...keys.map((k) => read(by, lib.id[k]!))], lib.rows);
      always(opened, ['Kestrel']);
      const [s, t, h, ...one] = opened;
      expect.soft(sorted(names(lib, idsOf(s!))), `${what}: search`).toEqual(sorted(want));
      expect.soft(bodyOf(s!).total, `${what}: the total counts nothing hidden`).toBe(want.length);
      expect.soft(sorted(names(lib, idsOf(t!))), `${what}: the topic`).toEqual(sorted(want));
      expect.soft(bodyOf(t!).total, `${what}: the topic's total`).toBe(want.length);
      expect.soft(sorted(names(lib, bodyOf(h!).often.map((o: any) => o.id))), `${what}: People often ask`).toEqual(sorted(want));
      expect.soft(keys.filter((_k, i) => statusOf(one[i]!) === 200), `${what}: opening`).toEqual(keys.filter((k) => want.includes(k)));
      for (const [i, k] of keys.entries()) if (!want.includes(k)) expect.soft([statusOf(one[i]!), bodyOf(one[i]!)], `${what}: ${k} is the 404 of a missing answer`).toEqual([404, { error: 'Not found' }]);
    }
  });

  test('AC-1 Moved from Packing to Dispatch, a person sees the change on the very next call', async () => {
    once();
    const lib = whoSees();
    const moved = { put: { core_people: [record(A, 'packing', 'Dispatch')] } };
    const r = play([find(WHO.packing, 'kestrel'), home(WHO.packing), find(WHO.packing, 'kestrel', moved), home(WHO.packing), topic(WHO.packing, 'pay'), read(WHO.packing, lib.id['packing']!), read(WHO.packing, lib.id['dispatch']!)], lib.rows);
    expect(sorted(names(lib, idsOf(r[0]!))), 'before').toEqual(['all', 'packing']);
    expect(sorted(names(lib, idsOf(r[2]!))), 'search, after').toEqual(['all', 'dispatch']);
    expect(sorted(names(lib, bodyOf(r[3]!).often.map((o: any) => o.id))), 'home, after').toEqual(['all', 'dispatch']);
    expect(sorted(names(lib, idsOf(r[4]!))), 'the topic, after').toEqual(['all', 'dispatch']);
    expect([statusOf(r[5]!), statusOf(r[6]!)], 'opening, after').toEqual([404, 200]);
    always(r);
  });

  // ================================================================================================ AC-2

  const SHARED: Def[] = [
    { key: 'one', title: 'Alphaco night shift', words: 'Alphaco pays the osprey allowance.' },
    { key: 'two', kind: 'article', title: 'Alphaco osprey guide', words: 'Alphaco guide.' },
    { key: 'three', kind: 'link', title: 'Alphaco osprey site', summary: 'Alphaco line', url: 'https://example.org/alphaco' },
  ];
  const ONLY_A: Def = { key: 'only', title: 'Alphaco osprey only here', words: 'Alphaco words.' };
  const twoCompanies = () => {
    const lib = library([...SHARED, ONLY_A]);
    const shared = lib.rows.filter((r) => r['item_id'] !== lib.id['only']);
    const page = (t: string, word: string) => [...setting(t, 'PAGE', { welcome: `${word} welcome`, after_send: 'x' }), ...setting(t, 'TOPICS', { topics: [{ id: 'pay', name: `${word} pay`, shown: true, answerers: [] }] })];
    return { lib, rows: [...lib.rows, ...moveTo(shared, A, B, [/Alphaco|alphaco/g, 'Bravoco']), ...page(A, 'Alphaco'), ...page(B, 'Bravoco')] };
  };
  /** Every key asked for belongs to the company of the token. */
  const strays = (r: Played, tenant: string) => r.calls.flatMap((c) => keysOf(c)).filter((k) => /^(pk|\w+_pk)$/.test(k.field) && !k.value.startsWith('USER#') && !(k.value === `TENANT#${tenant}` || k.value.startsWith(`TENANT#${tenant}#`))).map((k) => k.value);

  test('AC-2 Another company: the same ids, topics and words on both sides; on one warm function, A then B then A, each finds, lists and opens only its own', async () => {
    once();
    const { lib, rows } = twoCompanies();
    const round = (by: Caller) => [find(by, 'osprey'), topic(by, 'pay'), home(by), read(by, lib.id['one']!), read(by, lib.id['two']!), read(by, lib.id['three']!)];
    const r = play([...round(WHO.packing), ...round(WHO.packingB), ...round(WHO.packing)], rows);
    always(r, ['alphaco', 'bravoco', 'osprey']);
    for (const [n, tenant, own, other, count] of [[0, A, 'Alphaco', /bravoco/i, 4], [6, B, 'Bravoco', /alphaco/i, 3], [12, A, 'Alphaco', /bravoco/i, 4]] as const) {
      const mine = r.slice(n, n + 6);
      expect(mine.map(statusOf), `${own}: every call answers`).toEqual([200, 200, 200, 200, 200, 200]);
      expect.soft([bodyOf(mine[0]!).total, bodyOf(mine[1]!).total], `${own}: search and topic hold its own ${count}`).toEqual([count, count]);
      for (const x of mine) { expect.soft(x.value.body, `${own}: its own words`).toMatch(new RegExp(own, 'i')); expect.soft(x.value.body, `${own}: nothing of the other`).not.toMatch(other); }
      expect.soft([...new Set(mine.flatMap((x) => strays(x, tenant)))], `${own}: every key is its own`).toEqual([]);
    }
    expect(r.slice(12).map((x) => x.value), 'A hears the same after B').toEqual(r.slice(0, 6).map((x) => x.value));
  });

  test("AC-2 A's id sent by B is the 404 of a missing one, on opening and on \"Yes\", and nothing is counted; a company id in the query, the body or the headers changes nothing", async () => {
    once();
    const { lib, rows } = twoCompanies();
    const id = lib.id['only']!;
    const r = play([read(WHO.packingB, id), helped(WHO.packingB, id), read(WHO.packingB, 'itm_none'), helped(WHO.packingB, 'itm_none')], rows);
    expect(r.map((x) => x.value), 'the same answer for both').toEqual([r[2]!.value, r[2]!.value, r[2]!.value, r[2]!.value]);
    expect([statusOf(r[0]!), bodyOf(r[0]!)]).toEqual([404, { error: 'Not found' }]);
    expect(r.flatMap(writes), 'nothing is counted').toEqual([]);
    always(r);

    const names6 = ['tenant_id', 'tenantId', 'tenant', 'company', 'company_id', 'companyId'];
    const extra = {
      query: Object.fromEntries(names6.map((n) => [n, A])), body: Object.fromEntries(names6.map((n) => [n, A])),
      headers: Object.fromEntries(['x-tenant-id', 'X-Tenant-Id', 'x-company-id', 'tenant-id', 'x-tenant', 'x-company'].map((n) => [n, A])),
    };
    const NO_Q = { q: undefined } as unknown as Record<string, string>;
    const pushy = play([
      ask(HOME, WHO.packingB, extra), ask(SEARCH, WHO.packingB, { ...extra, query: { ...extra.query, q: 'osprey' } }), ask(SEARCH, WHO.packingB, { ...extra, query: { ...NO_Q, ...extra.query, topic: 'pay' } }),
      ask(OPEN_ONE, WHO.packingB, { ...extra, id: lib.id['one']! }), ask(HELPED, WHO.packingB, { ...extra, id: lib.id['one']! }), ask(OPEN_ONE, WHO.packingB, { ...extra, id }), ask(HELPED, WHO.packingB, { ...extra, id }),
    ], rows);
    expect(pushy.map(statusOf)).toEqual([200, 200, 200, 200, 200, 404, 404]);
    for (const x of pushy) { expect.soft(String(x.value.body), 'nothing of A').not.toMatch(/alphaco/i); expect.soft(strays(x, B), 'every key is B\'s').toEqual([]); }
    expect(monthRow(pushy.at(-1)!.rows!, '2027-01', A), 'nothing is counted for A').toBeUndefined();
    always(pushy);
  });

  test("AC-2 A row under this company's key that belongs to another company is not used: an item, a search row, a version row, a setting", async () => {
    once();
    const { lib, rows } = twoCompanies();
    const foreign = bend(bend(rows, itemRow(rows, lib.id['one']!), { tenant_id: B }), searchRow(rows, lib.id['two']!), { tenant_id: B, words: zip('A planted pelican.') });
    const bent = [...foreign.filter((r) => !(r.pk === pk(A, 'SETTINGS') && /^PAGE#/.test(r.sk))), ...setting(A, 'PAGE', { welcome: 'Planted welcome', after_send: 'x' }).map((r) => ({ ...r, tenant_id: B }))];
    const r = play([find(WHO.packing, 'osprey'), find(WHO.packing, 'pelican'), find(WHO.packing, 'guide'), topic(WHO.packing, 'pay'), home(WHO.packing), read(WHO.packing, lib.id['one']!)], bent);
    always(r, ['pelican']);
    expect(sorted(names(lib, idsOf(r[0]!))), 'search').toEqual(['only', 'three', 'two']);
    expect(bodyOf(r[1]!), 'the words of a planted search row').toEqual({ total: 0, items: [] });
    expect(bodyOf(r[2]!).items.map((i: any) => [i.id, i.text]), 'found by its title, with no planted text').toEqual([[lib.id['two'], '']]);
    expect(r[3]!.value.body, 'the topic').not.toMatch(/pelican|night shift/i);
    expect(bodyOf(r[4]!).often.map((o: any) => o.id), 'People often ask').toEqual([lib.id['only']]);
    expect(bodyOf(r[4]!).welcome, 'the planted setting').not.toBe('Planted welcome');
    expect(statusOf(r[5]!), 'opening it').toBe(404);
    const version = play([read(WHO.packing, lib.id['two']!)], bend(rows, versionRow(rows, lib.id['two']!), { tenant_id: B }));
    expect(statusOf(version[0]!), 'a version row of another company is a missing one: a fault').toMatch(/^threw /);
  });

  // ================================================================================================ AC-3

  test('AC-3 A waiting change of title, words, topic and audience stays hidden on every call until HR publishes it; then the new one shows and the old words find nothing', async () => {
    once();
    const OLD: Def = { key: 'live', title: 'Old heron title', words: 'The old egret words.', topic: 'pay' };
    const NEW: Def = { key: 'live', title: 'New falcon title', words: 'The new buzzard words.', topic: 'leave', audience: dept('Dispatch') };
    const LINK: Def = { key: 'site', kind: 'link', title: 'Old site heron', summary: 'Old line', url: 'https://example.org/old', topic: 'pay' };
    const LINK2: Def = { ...LINK, title: 'New site falcon', summary: 'New line', url: 'https://example.org/new' };
    const lib = library([OLD, LINK]);
    const [id, site] = [lib.id['live']!, lib.id['site']!];
    const looks = (by: Caller): Step[] => [find(by, 'heron'), find(by, 'egret'), find(by, 'falcon'), find(by, 'buzzard'), topic(by, 'pay'), topic(by, 'leave'), read(by, id), read(by, site), home(by)];
    const steps = [change(id, NEW, 1), change(site, LINK2, 1), ...looks(WHO.packing), ...looks(WHO.dispatch), publish(id, 2, WHO.hr, '2027-01-05T08:00:00.000Z'), publish(site, 2, WHO.hr, '2027-01-05T09:00:00.000Z'), ...looks(WHO.packing), ...looks(WHO.dispatch)];
    const r = play(steps, lib.rows);
    steps.forEach((s, i) => { if (s.fn === 'helpDeskHr') expect(statusOf(r[i]!), `HR's call ${i}: ${say(r[i]!)}`).toBe(200); });
    const at = (n: number) => r.slice(n, n + 9);
    for (const [who, n] of [['Packing', 2], ['Dispatch', 11]] as const) {
      const [heron, egret, falcon, buzzard, pay, leave, one, link, start] = at(n);
      expect.soft([sorted(idsOf(heron!)), idsOf(egret!), idsOf(falcon!), idsOf(buzzard!)], `${who}, waiting: found by the published words only`).toEqual([sorted([id, site]), [id], [], []]);
      expect.soft([sorted(idsOf(pay!)), idsOf(leave!)], `${who}, waiting: in the published topic`).toEqual([sorted([id, site]), []]);
      expect.soft(bodyOf(one!), `${who}, waiting: the published version is read`).toMatchObject({ title: OLD.title, words: OLD.words, topic: { id: 'pay' } });
      expect.soft(bodyOf(link!), `${who}, waiting: the published link`).toMatchObject({ title: LINK.title, summary: 'Old line', url: 'https://example.org/old' });
      expect.soft(bodyOf(start!).often, `${who}, waiting: home`).toEqual([{ id, title: OLD.title }]);
      for (const x of at(n)) expect.soft(x.value.body, `${who}: nothing of the change`).not.toMatch(/falcon|buzzard|New line|example\.org\/new/);
    }
    const [, , falconP, , payP, leaveP, oneP, linkP, startP] = at(22);
    expect.soft([idsOf(falconP!), idsOf(payP!), idsOf(leaveP!), statusOf(oneP!), bodyOf(startP!).often], 'published for Dispatch: Packing no longer has it').toEqual([[site], [site], [], 404, []]);
    expect.soft(bodyOf(linkP!), 'the new link').toMatchObject({ title: LINK2.title, summary: 'New line', url: 'https://example.org/new' });
    const [heron, egret, falcon, buzzard, , leave, one] = at(31);
    expect.soft([idsOf(heron!), idsOf(egret!), sorted(idsOf(falcon!)), idsOf(buzzard!), idsOf(leave!)], 'published: found by the new words, no longer by the old').toEqual([[], [], sorted([id, site]), [id], [id]]);
    expect.soft(bodyOf(one!), 'published: the new one is read').toMatchObject({ title: NEW.title, words: NEW.words, topic: { id: 'leave' }, confirmed_at: '2027-01-05T08:00:00.000Z' });
    always(r.filter((_x, i) => steps[i]!.fn !== 'helpDeskHr'), ['heron', 'egret', 'falcon', 'buzzard']);
  });

  test('AC-3 A search row of another version than the published one is not used, and taking an answer off hides it at once', async () => {
    once();
    const lib = library([{ key: 'x', title: 'Redwing title', words: 'Fieldfare words.' }]);
    const id = lib.id['x']!;
    const stale = bend(lib.rows, searchRow(lib.rows, id), { version: 7 });
    const r = run([find(WHO.packing, 'fieldfare'), find(WHO.packing, 'redwing'), topic(WHO.packing, 'pay')], stale);
    expect(r.map(idsOf), 'found by its title only').toEqual([[], [id], [id]]);
    expect([bodyOf(r[1]!).items[0].text, bodyOf(r[2]!).items[0].text], 'and with none of the words').toEqual(['', '']);
    const off = play([takeOff(id, 1), find(WHO.packing, 'fieldfare'), find(WHO.packing, 'redwing'), topic(WHO.packing, 'pay'), home(WHO.packing), read(WHO.packing, id), helped(WHO.packing, id)], lib.rows);
    expect(off.slice(1).map((x) => [statusOf(x), idsOf(x).length || (bodyOf(x)?.often ?? []).length])).toEqual([[200, 0], [200, 0], [200, 0], [200, 0], [404, 0], [404, 0]]);
  });

  // ================================================================================================ AC-4

  /** Small words of the spec, with L-1's: the ones phones send without an apostrophe. */
  const SMALL = ('a, an, and, any, are, ca, can, do, does, for, from, get, have, how, i, in, is, it, many, me, much, my, of, on, or, the, there, to, we, what, when, where, who, will, with, wo, you, your'
    + ', ain, cant, did, dont, has, im, ive, was, whats, wont').split(', ');
  /** [what, what is typed, the answer's title, its words, found?] */
  type Case = [string, string, string, string, boolean];
  const T = 'Quillwort';
  const CASES: Case[] = [
    ['any case', 'MATERNITY', T, 'Your maternity days.', true], ['any case in the text', 'maternity', T, 'MATERNITY days.', true], ['any case in the title', 'uif', 'UIF claims', 'x', true],
    ['an accent in the text', 'cafe', T, 'The Café opens.', true], ['an accent typed', 'café', T, 'The cafe opens.', true], ['an accent typed as two signs', 'cafe\u0301', T, 'The café opens.', true],
    ['a final s typed', 'payslips', T, 'One payslip.', true], ['a final s in the text', 'payslip', T, 'Two payslips.', true], ['a final s on four letters', 'days', T, 'One day.', true],
    ['a final s on three letters stays', 'gas', T, 'The ga area.', false], ['only one final s goes', 'princess', T, 'A prince.', false],
    ['the start of a word', 'roll', T, 'A rollover.', true], ['not its middle', 'roll', T, 'The payroll.', false], ['not its end', 'time', T, 'All overtime.', false],
    ['two letters, the whole word', 'ot', T, 'Your OT hours.', true], ['two letters, not the start', 'ot', T, 'Our otters.', false], ['one letter, the whole word', 'x', T, 'An x ray.', true], ['one letter, not the start', 'x', T, 'A xylophone.', false],
    ['three letters, the start', 'hou', T, 'The hours.', true], ['a number', '2027', T, 'From 2027 on.', true], ['a number with letters', '13th cheque', T, 'The 13th cheque.', true],
    ['other signs split words', 'sick-leave', T, 'All leave when sick.', true], ['other signs in the text', 'sick leave', T, 'Your sick/leave,days.', true], ['signs that mean something to a machine', '.* [zz (', T, 'Anything.', false],
    ['only small words, all used', 'what is the', T, 'What is the rule.', true], ['only small words, not there', 'what is the', T, 'Zebra crossing.', false],
    ...(["'", '\u2019'].flatMap((q): Case[] => [
      [`I${q}m sick`, `I${q}m sick`, T, 'When sick, call.', true], [`what${q}s my leave`, `what${q}s my leave`, T, 'All leave.', true], [`we${q}re moving`, `we${q}re moving`, T, 'When moving house.', true],
      [`I${q}ve moved`, `I${q}ve moved`, T, 'When you moved.', true], [`they${q}ll`, `robin${q}ll`, T, 'A robin.', true], [`I${q}d like`, `I${q}d robin`, T, 'A robin.', true],
      [`don${q}t alone`, `don${q}t`, T, 'All we do.', true], [`don${q}t alone, not there`, `don${q}t`, T, 'Zebra crossing.', false], [`can${q}t log in`, `can${q}t login`, T, 'Your login.', true], [`won${q}t open`, `won${q}t open`, T, 'It is open.', true],
      [`the ending is dropped in the text (${q})`, 's zebra', T, `The zebra${q}s crossing.`, false], [`and the word before it is found (${q})`, 'company zebra', T, `The company${q}s zebra.`, true],
      [`a quoted word in the text (${q})`, 'medical', T, `The ${q}medical${q} form.`, true], [`a quoted word typed (${q})`, `${q}medical${q} form`, T, 'The medical form.', true], [`a quoted word that starts like an ending (${q})`, `${q}sick${q}`, T, 'When sick, call.', true],
      [`a name with an apostrophe (${q})`, `o${q}maintenance`, T, 'All maintenance.', false],
    ])),
    ['no apostrophe: im sick', 'im sick', T, 'When sick, call.', true], ['no apostrophe: cant login', 'cant login', T, 'Your login.', true], ["I didn't get paid", "I didn't get paid", T, 'How we are paid.', true], ['whats my leave', 'whats my leave', T, 'All leave.', true],
    ['two words, both', 'yellow badge', T, 'A yellow badge.', true], ['two words, one', 'yellow badge', T, 'A yellow card.', false], ['two words, one in the title and one in the text', 'yellow badge', 'Yellow things', 'A badge.', true],
    ['three words, two', 'yellow badge lost', T, 'A yellow badge.', true], ['three words, one', 'yellow badge lost', T, 'A yellow card.', false],
    ['four words, three', 'yellow badge lost today', T, 'Lost a yellow badge.', true], ['four words, two', 'yellow badge lost today', T, 'A yellow badge.', false],
    ['five words, four', 'yellow badge lost today again', T, 'Lost a yellow badge today.', true], ['five words, three', 'yellow badge lost today again', T, 'Lost a yellow badge.', false],
    ['six words, four', 'yellow badge lost today again gate', T, 'Lost a yellow badge today.', true], ['six words, three', 'yellow badge lost today again gate', T, 'Lost a yellow badge.', false],
    ['letter for my bank, only a letter', 'letter for my bank', T, 'Ask for a letter.', false], ['letter for my bank, both', 'letter for my bank', T, 'A letter to the bank.', true],
    ['how many sick days do I have left', 'how many sick days do i have left', T, 'You get sick days each year.', true],
  ];

  test('AC-4 Finding: case, accents, a final s, the start of a word, short words, small words, apostrophes straight and curly, and two thirds of the words', async () => {
    once();
    const defs = CASES.map(([, , title, words], i): Def => ({ key: `c${i}`, title, words }));
    const got: Record<string, boolean> = {};
    // One company for each case would be slow: the cases share one library, and each looks only for its own answer.
    const lib = library(defs);
    const r = run(CASES.map(([, q]) => find(WHO.packing, q)), lib.rows);
    CASES.forEach(([what, q], i) => { got[`${what} (${q})`] = idsOf(r[i]!).includes(lib.id[`c${i}`]!); });
    expect(got).toEqual(Object.fromEntries(CASES.map(([what, q, , , want]) => [`${what} (${q})`, want])));
  });

  test('AC-4 Every small word is dropped, on its own and beside another; any other word counts', async () => {
    once();
    const lib = library([{ key: 'z', title: T, words: 'Zebra crossing.' }]);
    const other = ['not', 'no', 'pay', 'hr', 'sick', 'our', 'be'];
    const r = run([...SMALL, ...other].map((w) => find(WHO.packing, `${w} zebra`)), lib.rows);
    expect([...SMALL, ...other].filter((_w, i) => idsOf(r[i]!).length === 1), 'the words that are dropped').toEqual(SMALL);
  });

  test('AC-4 Only signs: nothing is found and the library is not read', async () => {
    once();
    const lib = library([{ key: 'z', title: 'Why? ...', words: 'Really?!' }]);
    const r = run(['?', '...', '!!! ???', '\u2026', '-', "'", '\u2019', '\u{1F44D}'].map((q) => find(WHO.packing, q)), lib.rows);
    for (const x of r) { expect.soft(bodyOf(x)).toEqual({ total: 0, items: [] }); expect.soft(libraryReads(x).length, 'reads of the library').toBe(0); }
  });

  test('AC-4 A link is found by its title and its one line, not by its address; an answer that cannot be searched by its title only; other kinds are left out', async () => {
    once();
    const lib = library([
      { key: 'link', kind: 'link', title: 'Wheatear website', summary: 'Claim whinchat money', url: 'https://example.org/stonechat' },
      { key: 'big', kind: 'article', title: 'Dunnock rules', words: 'About the linnet.' }, { key: 'file', title: 'Siskin form', words: 'About the brambling.' },
    ]);
    // The words stay in the search row on purpose: only `searchable` says they may not be used.
    const rows = bend(bend(lib.rows, itemRow(lib.rows, lib.id['big']!), { searchable: false }), itemRow(lib.rows, lib.id['file']!), { kind: 'file' });
    const r = run(['wheatear', 'whinchat', 'stonechat', 'dunnock', 'linnet', 'siskin', 'brambling'].map((q) => find(WHO.packing, q)), rows);
    expect(r.map((x) => names(lib, idsOf(x)))).toEqual([['link'], ['link'], [], ['big'], [], [], []]);
    expect(bodyOf(r[3]!).items[0].text, 'no text from an answer that cannot be searched').toBe('');
    expect(bodyOf(r[1]!).items[0], 'a link carries its address and its one line').toMatchObject({ kind: 'link', url: 'https://example.org/stonechat', text: 'Claim whinchat money' });
  });

  test('AC-4 A long document in several parts is read whole and in order (for HD-06)', async () => {
    once();
    const lib = library([{ key: 'doc', kind: 'article', title: T, words: 'first bittern ' }]);
    const one = searchRow(lib.rows, lib.id['doc']!);
    const part = (n: number, words: string): Row => ({ ...one, sk: one.sk.replace(/#1$/, `#${n}`), words: zip(words) });
    const rows = [...lib.rows, part(2, 'second curlew '), part(10, 'tenth dunlin ')];
    for (const pageSize of [1000, 1]) {
      const r = run([find(WHO.packing, 'bittern', { pageSize }), find(WHO.packing, 'curlew', { pageSize }), find(WHO.packing, 'dunlin', { pageSize }), find(WHO.packing, 'bittern curlew dunlin', { pageSize })], rows);
      expect(r.map((x) => idsOf(x).length), 'found in each part').toEqual([1, 1, 1, 1]);
      expect(bodyOf(r[0]!).items[0].text.replace(/\s+/g, ''), 'the parts in order').toBe('firstbitternsecondcurlewtenthdunlin');
    }
  });

  // ================================================================================================ AC-5

  test('AC-5 Order: title before one line before text, everything together in the title first, each word counted once at its best place, then newest confirmed, then id; the same twice', async () => {
    once();
    const at = (d: number, h = '08') => `2026-12-${String(d).padStart(2, '0')}T${h}:00:00.000Z`;
    const lib = library([
      { key: 'text', title: 'Time off', words: 'Your annual leave.', at: at(30) }, //                                                            1 + 1 = 2, newest of all
      { key: 'title+text', title: 'Leave rules', words: 'It is annual.', at: at(10) }, //                                                           5 + 1 = 6
      { key: 'line', kind: 'link', title: 'Time away', summary: 'All annual leave', at: at(11) }, //                                             3 + 3 = 6, newer
      { key: 'title+line', kind: 'link', title: 'Leave site', summary: 'The annual one', at: at(5) }, //                                       5 + 3 = 8
      { key: 'title twice', title: 'Leave that is annual', words: 'Annual leave, annual leave.', at: at(6) }, //                               5 + 5 = 10, not more
      { key: 'title', title: 'Leave, both annual and other', words: 'Nothing.', at: at(7) }, //                                                 5 + 5 = 10, newer
      { key: 'together', title: 'About ANNUAL LEAVE days', words: 'Nothing.', at: at(1) }, //                                                 15, oldest
      { key: 'same 1', title: 'Pay day', words: 'The annual leave one.', at: at(3) }, { key: 'same 2', title: 'Pay day', words: 'The annual leave two.', at: at(3) }, { key: 'same 3', title: 'Pay day', words: 'The annual leave three.', at: at(3) },
    ]);
    const same = ['same 1', 'same 2', 'same 3'].sort((x, y) => (lib.id[x]! < lib.id[y]! ? -1 : 1));
    const want = ['together', 'title', 'title twice', 'title+line', 'line', 'title+text', 'text', ...same];
    const r = run([find(WHO.packing, 'annual leave'), find(WHO.packing, 'annual leave'), find(WHO.packing, 'annual leave', { pageSize: 2 })], lib.rows);
    for (const x of r) expect(names(lib, idsOf(x))).toEqual(want);
  });

  // ================================================================================================ AC-6

  const flat = (s: string) => s.replace(/\s+/g, ' ').trim();
  /** Judges a cut piece against the whole text: one line, 160 at most, cut at spaces, "…" exactly where something is missing. */
  function pieceProblems(text: string, whole: string): string[] {
    const bad: string[] = [];
    const all = flat(whole);
    if ([...text].length > 160) bad.push(`${[...text].length} characters`);
    if (/[\r\n\t]/.test(text)) bad.push('a line break');
    const inner = text.replace(/^\u2026\s?/, '').replace(/\s?\u2026$/, '');
    const i = all.indexOf(inner);
    if (i < 0 || !inner) return [...bad, 'not a piece of the text'];
    const end = i + inner.length;
    if ((i > 0) !== text.startsWith('\u2026')) bad.push(i > 0 ? 'no "…" at the start' : '"…" at the start of the whole text');
    if ((end < all.length) !== text.endsWith('\u2026')) bad.push(end < all.length ? 'no "…" at the end' : '"…" at the end of the whole text');
    if (i > 0 && all[i - 1] !== ' ') bad.push('starts inside a word');
    if (end < all.length && all[end] !== ' ') bad.push('ends inside a word');
    if (all.length > 160 && inner.length < 60) bad.push(`only ${inner.length} characters of a long text`);
    return bad;
  }

  test('AC-6 The short text: around the word found, or the start; one line of at most 160 characters, cut at a space with "…"; a link shows its one line', async () => {
    once();
    const filler = (from: number, n: number) => Array.from({ length: n }, (_x, i) => `w${from + i}ord`).join(' ');
    const LONG = `${filler(0, 60)} nightjar\n\n${filler(100, 60)}`;
    const LAST = `${filler(0, 60)}\nhoopoe`;
    const FIRST = `Firecrest ${filler(0, 60)}`;
    const SHORT = 'A short line.\n\nAnd   another\tone\r\nwith warbler.';
    const lib = library([
      { key: 'long', title: 'Title goshawk', words: LONG }, { key: 'last', title: T, words: LAST }, { key: 'first', title: T, words: FIRST }, { key: 'short', title: T, words: SHORT },
      { key: 'link', kind: 'link', title: 'Site ptarmigan', summary: 'One line. '.repeat(19).trim() }, { key: 'solid', title: 'Solid merlin', words: 'z'.repeat(400) },
    ]);
    const text = (r: Played, key: string) => bodyOf(r).items.find((i: any) => i.id === lib.id[key]).text as string;
    const r = run([find(WHO.packing, 'nightjar'), find(WHO.packing, 'goshawk'), find(WHO.packing, 'hoopoe'), find(WHO.packing, 'firecrest'), find(WHO.packing, 'warbler'), find(WHO.packing, 'ptarmigan'), topic(WHO.packing, 'pay'), find(WHO.packing, 'merlin')], lib.rows);
    const judge = (what: string, t: string, whole: string, has?: RegExp) => { expect.soft(pieceProblems(t, whole), `${what}: ${t}`).toEqual([]); if (has) expect.soft(t, what).toMatch(has); };
    judge('found in the middle', text(r[0]!, 'long'), LONG, /^\u2026.*\bnightjar\b.*\u2026$/);
    judge('found in the title only: the start', text(r[1]!, 'long'), LONG, /^w0ord /);
    judge('found at the very end', text(r[2]!, 'last'), LAST, /^\u2026.*\bhoopoe$/);
    judge('found at the very start', text(r[3]!, 'first'), FIRST, /^Firecrest .*\u2026$/);
    expect.soft(text(r[4]!, 'short'), 'a short text is whole, on one line').toBe('A short line. And another one with warbler.');
    judge('a link, its one line', text(r[5]!, 'link'), 'One line. '.repeat(19));
    judge('a topic: the start', text(r[6]!, 'long'), LONG, /^w0ord /);
    judge('a topic: the start of the last one', text(r[6]!, 'last'), LAST, /^w0ord /);
    expect.soft([...text(r[7]!, 'solid')].length, 'a text with no space in it still fits').toBeLessThanOrEqual(160);
  });

  // ================================================================================================ AC-7

  const topicsOf = (list: [string, string, boolean?][]) => ({ topics: list.map(([id, name, shown = true]) => ({ id, name, shown, reply_days: null, answerers: [{ kind: 'person', id: 'hr-a', since: '2027-01-01T00:00:00.000Z' }], extra_questions: [] })) });

  test("AC-7 Home: the standard when nothing is saved, the company's own words and order when it is; no hidden topic; Something private last; nobody's name with a topic", async () => {
    once();
    const QUESTIONS: Def[] = [{ key: 'q', title: 'How do I start?', words: 'Like this.' }];
    const lib = library(QUESTIONS);
    const std = bodyOf(run([home(WHO.packing)], lib.rows)[0]!);
    expect(Object.keys(std).sort(), 'exactly these').toEqual(['often', 'topics', 'welcome']);
    expect(std.welcome, 'the standard welcome').toBe('Find an answer, or send HR a question.');
    expect(std.topics.at(-1), 'Something private is last').toEqual({ id: 'private', name: 'Something private' });
    expect(std.topics.slice(0, 2), 'the standard topics, in order').toEqual([{ id: 'leave', name: 'Leave and sick days' }, { id: 'pay', name: 'Pay and payslips' }]);
    expect(std.topics.length, 'more than those two').toBeGreaterThan(5);
    expect(std.often).toEqual([{ id: lib.id['q'], title: 'How do I start?' }]);

    const own = [...setting(A, 'PAGE', { welcome: 'Hello from the bakery.', after_send: 'x' }), ...setting(A, 'TOPICS', topicsOf([['t-abcdefghij', 'Night shifts'], ['pay', 'Money'], ['hours', 'Hours', false], ['leave', 'Days off']]))];
    const mine = bodyOf(run([home(WHO.packing)], [...lib.rows, ...own])[0]!);
    expect(mine.welcome).toBe('Hello from the bakery.');
    expect(mine.topics, "the company's own order and names, the hidden one left out, only id and name").toEqual([{ id: 't-abcdefghij', name: 'Night shifts' }, { id: 'pay', name: 'Money' }, { id: 'leave', name: 'Days off' }, { id: 'private', name: 'Something private' }]);
    expect(bodyOf(run([home(WHO.packing)], own)[0]!).often, 'no questions: an empty list').toEqual([]);
  });

  test('AC-7 People often ask: questions only, the newest confirmed of each shown topic in turn, then round again, four at most; ties by id; nothing hidden takes a place', async () => {
    once();
    const at = (d: number) => `2026-12-${String(d).padStart(2, '0')}T08:00:00.000Z`;
    const lib = library([
      { key: 'leave old', title: 'L1', topic: 'leave', at: at(2) }, { key: 'leave new', title: 'L2', topic: 'leave', at: at(9) }, { key: 'leave middle', title: 'L3', topic: 'leave', at: at(5) },
      { key: 'leave article', kind: 'article', title: 'LA', topic: 'leave', at: at(20) }, { key: 'leave link', kind: 'link', title: 'LL', topic: 'leave', at: at(21) },
      { key: 'pay', title: 'P1', topic: 'pay', at: at(1) }, { key: 'pay hr', title: 'P2', topic: 'pay', at: at(28), audience: HR_ONLY }, { key: 'pay dispatch', title: 'P3', topic: 'pay', at: at(27), audience: dept('Dispatch') },
      { key: 'hours', title: 'H1', topic: 'hours', at: at(29) }, { key: 'letters a', title: 'E1', topic: 'letters', at: at(4) }, { key: 'letters b', title: 'E2', topic: 'letters', at: at(4) },
    ]);
    const shown = setting(A, 'TOPICS', topicsOf([['letters', 'Letters'], ['details', 'Details'], ['pay', 'Pay'], ['hours', 'Hours', false], ['leave', 'Leave']]));
    const [tieA, tieB] = ['letters a', 'letters b'].sort((x, y) => (lib.id[x]! < lib.id[y]! ? -1 : 1)) as [string, string];
    const often = (rows: Row[], by = WHO.packing) => { const b = bodyOf(run([home(by, { pageSize: 3 })], rows)[0]!); for (const o of b.often) expect(Object.keys(o).sort()).toEqual(['id', 'title']); return names(lib, b.often.map((o: any) => o.id)); };
    expect(often([...lib.rows, ...shown]), 'three topics, then round again').toEqual([tieA, 'pay', 'leave new', tieB]);
    const noLetters = lib.rows.filter((r) => ![lib.id['letters a'], lib.id['letters b']].includes(String(r['item_id'])));
    expect(often([...noLetters, ...shown]), 'fewer than four topics: the next newest').toEqual(['pay', 'leave new', 'leave middle', 'leave old']);
    expect(often([...lib.rows, ...shown], WHO.hr), 'HR sees the HR one in its place').toEqual([tieA, 'pay hr', 'leave new', tieB]);
    const five = setting(A, 'TOPICS', topicsOf([['leave', 'Leave'], ['pay', 'Pay'], ['hours', 'Hours'], ['letters', 'Letters'], ['details', 'Details']]));
    expect(often([...lib.rows, ...five]), 'one from each').toEqual(['leave new', 'pay', 'hours', tieA]);
  });

  // ================================================================================================ AC-8

  test('AC-8 One topic: its questions, articles and links, newest confirmed first; hidden, unknown and private are empty; an answer in a hidden topic is still found and opens', async () => {
    once();
    const at = (d: number) => `2026-12-${String(d).padStart(2, '0')}T08:00:00.000Z`;
    const lib = library([
      { key: 'old', title: 'Skylark one', at: at(1) }, { key: 'new', kind: 'article', title: 'Skylark two', at: at(9) }, { key: 'site', kind: 'link', title: 'Skylark three', at: at(5) }, { key: 'file', title: 'Skylark form', at: at(10) },
      { key: 'tie 1', title: 'Skylark tie', at: at(3) }, { key: 'tie 2', title: 'Skylark tie', at: at(3) }, { key: 'else', title: 'Skylark other topic', topic: 'leave', at: at(12) }, { key: 'hidden', title: 'Skylark hidden', topic: 'hours', at: at(11) },
    ]);
    const rows = [...bend(lib.rows, itemRow(lib.rows, lib.id['file']!), { kind: 'file' }), ...setting(A, 'TOPICS', topicsOf([['pay', 'Pay'], ['leave', 'Leave'], ['hours', 'Hours', false]]))];
    const ties = ['tie 1', 'tie 2'].sort((x, y) => (lib.id[x]! < lib.id[y]! ? -1 : 1));
    const EMPTY = ['hours', 'nothing', 'private', 'PAY', 'constructor', '__proto__', 'x'.repeat(300)];
    const r = run([topic(WHO.packing, 'pay'), find(WHO.packing, 'skylark hidden'), read(WHO.packing, lib.id['hidden']!), read(WHO.packing, lib.id['old']!), read(WHO.packing, lib.id['file']!), ...EMPTY.map((t) => topic(WHO.packing, t))], rows);
    expect(names(lib, idsOf(r[0]!))).toEqual(['new', 'site', ...ties, 'old']);
    expect([bodyOf(r[0]!).total, bodyOf(r[0]!).topic, Object.keys(bodyOf(r[0]!)).sort()]).toEqual([5, { id: 'pay', name: 'Pay' }, ['items', 'topic', 'total']]);
    expect(names(lib, idsOf(r[1]!)), 'found by search').toContain('hidden');
    expect([bodyOf(r[2]!).title, bodyOf(r[2]!).topic], 'and opens with no topic').toEqual(['Skylark hidden', null]);
    expect(bodyOf(r[3]!).topic).toEqual({ id: 'pay', name: 'Pay' });
    expect(Object.keys(bodyOf(r[4]!)).sort(), 'a kind of a later card opens with what is known').toEqual(['confirmed_at', 'confirmed_by_name', 'id', 'kind', 'title', 'topic']);
    EMPTY.forEach((t, i) => expect.soft(bodyOf(r[5 + i]!), t.slice(0, 20)).toEqual({ topic: null, total: 0, items: [] }));
  });

  test('AC-8 One topic reads only the text of the answers it sends: one row each, never the whole list of words', async () => {
    once();
    const lib = library([{ key: 'a', title: 'A' }, { key: 'b', kind: 'article', title: 'B' }, { key: 'c', title: 'C', audience: HR_ONLY }, { key: 'd', title: 'D', topic: 'leave' }, { key: 'e', title: 'E', state: 'draft' }]);
    const [r] = run([topic(WHO.packing, 'pay')], lib.rows) as [Played];
    expect(asked(r, 'Query', /#SEARCH"/).length, 'the whole list of words').toBe(0);
    const keys = asked(r, 'GetItem', /#SEARCH"/).map((c) => String(c.input.Key.sk.S).replace(/#1$/, ''));
    expect(sorted(keys)).toEqual(sorted([lib.id['a']!, lib.id['b']!]));
  });

  // ================================================================================================ AC-9

  test('AC-9 What the answers carry: exactly the agreed fields on all four calls; no name known is null; never an email or a sign-in id', async () => {
    once();
    const at = '2026-12-15T10:11:12.000Z';
    const lib = library([
      { key: 'q', title: 'Dotterel question', words: 'Line one.\n\nLine two <b>x</b>', at }, { key: 'a', kind: 'article', title: 'Dotterel article', words: 'Article words.', at, by: WHO.hrNoName },
      { key: 'l', kind: 'link', title: 'Dotterel link', summary: 'Link line', url: 'https://example.org/a?b=1&c=2', at },
    ]);
    const r = run([find(WHO.packing, 'dotterel'), topic(WHO.packing, 'pay'), read(WHO.packing, lib.id['q']!), read(WHO.packing, lib.id['a']!), read(WHO.packing, lib.id['l']!), helped(WHO.packing, lib.id['q']!)], lib.rows, ['dotterel']);
    const ROW = {
      q: { id: lib.id['q'], kind: 'question', title: 'Dotterel question', text: 'Line one. Line two <b>x</b>', confirmed_at: at, confirmed_by_name: HR_NAME },
      a: { id: lib.id['a'], kind: 'article', title: 'Dotterel article', text: 'Article words.', confirmed_at: at, confirmed_by_name: null },
      l: { id: lib.id['l'], kind: 'link', title: 'Dotterel link', text: 'Link line', url: 'https://example.org/a?b=1&c=2', confirmed_at: at, confirmed_by_name: HR_NAME },
    };
    const byId = (x: Played) => Object.fromEntries(bodyOf(x).items.map((i: any) => [i.kind[0], i]));
    expect(byId(r[0]!), 'a row of a search').toEqual(ROW);
    expect(byId(r[1]!), 'a row of a topic').toEqual(ROW);
    expect(Object.keys(bodyOf(r[0]!)).sort(), 'a search').toEqual(['items', 'total']);
    const pay = { id: 'pay', name: 'Pay and payslips' };
    expect(bodyOf(r[2]!), 'a question').toEqual({ id: lib.id['q'], kind: 'question', title: 'Dotterel question', words: 'Line one.\n\nLine two <b>x</b>', topic: pay, confirmed_at: at, confirmed_by_name: HR_NAME });
    expect(bodyOf(r[3]!), 'an article, no name known').toEqual({ id: lib.id['a'], kind: 'article', title: 'Dotterel article', words: 'Article words.', topic: pay, confirmed_at: at, confirmed_by_name: null });
    expect(bodyOf(r[4]!), 'a link').toEqual({ id: lib.id['l'], kind: 'link', title: 'Dotterel link', summary: 'Link line', url: 'https://example.org/a?b=1&c=2', topic: pay, confirmed_at: at, confirmed_by_name: HR_NAME });
    expect(bodyOf(r[5]!), '"Yes"').toEqual({});
  });

  test('AC-9 Lists use ordinary reads; opening an answer always reads the latest rows', async () => {
    once();
    const lib = library([{ key: 'q', title: 'Dotterel question' }]);
    const r = run([home(WHO.packing), find(WHO.packing, 'dotterel'), topic(WHO.packing, 'pay'), read(WHO.packing, lib.id['q']!)], lib.rows);
    const lists = r.slice(0, 3).flatMap((x) => libraryReads(x));
    expect(lists.length, 'the lists read the library').toBeGreaterThan(3);
    expect(lists.filter((c) => c.input.ConsistentRead).map((c) => c.op), 'at half the price').toEqual([]);
    const one = [...asked(r[3]!, 'GetItem', /#ITEMS"/), ...asked(r[3]!, 'GetItem', /#ITEM#/)];
    expect(one.length, 'the item, read once, and its version').toBe(2);
    expect(one.every((c) => c.input.ConsistentRead === true), 'the latest rows').toBe(true);
  });

  // ================================================================================================ AC-10

  test('AC-10 Counting: opening and "Yes" each add one to their own count of the month; the row holds its key, its company and the counts, nothing about a person or an answer', async () => {
    once();
    const lib = library([{ key: 'q', title: 'One' }, { key: 'l', kind: 'link', title: 'Two' }]);
    const [q, l] = [lib.id['q']!, lib.id['l']!];
    const base = { pk: pk(A, 'STATS'), sk: 'MONTH#2027-01', tenant_id: A };
    const opened = run([read(WHO.packing, q)], lib.rows);
    expect(monthRow(opened[0]!.rows!, '2027-01'), 'opened once: one count only so far').toEqual({ ...base, answers_opened: 1 });
    const yes = run([helped(WHO.packing, q)], lib.rows);
    expect(monthRow(yes[0]!.rows!, '2027-01'), '"Yes" once').toEqual({ ...base, answers_helped: 1 });
    const many = run([read(WHO.packing, q), read(WHO.dispatch, q), read(WHO.manager, l), helped(WHO.packing, q), helped(WHO.noDepartment, l)], lib.rows);
    expect(monthRow(many.at(-1)!.rows!, '2027-01'), 'three openings, two "Yes"').toEqual({ ...base, answers_opened: 3, answers_helped: 2 });
    for (const r of [...opened, ...yes, ...many]) {
      const w = writes(r);
      expect.soft(w.map((c) => c.op), 'one UpdateItem').toEqual(['UpdateItem']);
      expect.soft(w[0]?.input.ReturnValues ?? 'NONE', 'nothing is asked back').toBe('NONE');
      expect.soft(JSON.stringify(w[0]?.input ?? ''), 'no person, no answer').not.toMatch(/sub-|packing|dispatch|manager|nodept|itm_/i);
    }
    const strange = play([{ ...helped(WHO.packing, q), event: { ...(helped(WHO.packing, q).event as object), body: undefined } }, { ...helped(WHO.packing, q), event: { ...(helped(WHO.packing, q).event as object), body: '{not json' } }, ask(HELPED, WHO.packing, { id: q, body: [1, 2] }), ask(HELPED, WHO.packing, { id: q, body: { helped: false, answers_helped: 50, count: 9, tenant_id: B } })], lib.rows);
    expect(strange.map((r) => [statusOf(r), bodyOf(r)]), 'no body, a broken one and an odd one: the same "Yes"').toEqual(Array(4).fill([200, {}]));
    expect(monthRow(strange.at(-1)!.rows!, '2027-01')).toEqual({ ...base, answers_helped: 4 });
  });

  test('AC-10 The month is the South African one, around midnight on the last day too', async () => {
    once();
    const lib = library([{ key: 'q', title: 'One' }]);
    const id = lib.id['q']!;
    const r = run([
      read(WHO.packing, id, { now: '2027-01-31T21:59:59.000Z' }), helped(WHO.packing, id, { now: '2027-01-31T21:59:59.000Z' }), read(WHO.packing, id, { now: '2027-01-31T22:00:00.000Z' }),
      helped(WHO.packing, id, { now: '2027-01-31T22:30:00.000Z' }), read(WHO.packing, id, { now: '2027-12-31T22:00:00.000Z' }),
    ], lib.rows);
    const rows = r.at(-1)!.rows!.filter((x) => x.pk.endsWith('#STATS')).map((x) => [x.sk, x['answers_opened'], x['answers_helped']]);
    expect(rows).toEqual([['MONTH#2027-01', 1, 1], ['MONTH#2027-02', 1, 1], ['MONTH#2028-01', 1, undefined]]);
  });

  test('AC-10 Not counted: HR, an Administrator, a refused call, home, a search, a topic, and an opening in a paused company, which still shows the answer', async () => {
    once();
    const lib = library([{ key: 'q', title: 'Pipit one' }, { key: 'd', title: 'Pipit two', audience: dept('Dispatch') }]);
    const q = lib.id['q']!;
    const both = makeCaller('hr', ['hr_staff', 'employee'], { tenant: A, sub: 'sub-hr-a', person: 'hr-a' });
    const r = play([
      read(WHO.hr, q), helped(WHO.hr, q), read(WHO.admin, q), helped(WHO.admin, q), read(both, q), home(WHO.packing), find(WHO.packing, 'pipit'), topic(WHO.packing, 'pay'), read(inPause(WHO.packing), q),
      read(WHO.packing, lib.id['d']!), helped(WHO.packing, lib.id['d']!), read(WHO.packing, 'itm_none'), helped(inPause(WHO.packing), q),
    ], lib.rows);
    expect(r.map(statusOf)).toEqual([200, 200, 200, 200, 200, 200, 200, 200, 200, 404, 404, 404, 403]);
    expect(bodyOf(r[8]!).title, 'paused: the answer still shows').toBe('Pipit one');
    expect(r.flatMap(writes).map((c) => c.op)).toEqual([]);
    expect(r.at(-1)!.rows!.filter((x) => x.pk.endsWith('#STATS'))).toEqual([]);
    always(r, ['pipit']);
  });

  test('AC-10 Counting an opening fails: the answer still shows, with one log line and no content in it. Counting a "Yes" fails: the call fails', async () => {
    once();
    const lib = library([{ key: 'q', title: 'Turnstone title', words: 'Turnstone words.' }]);
    const fail = { op: 'UpdateItem', secret: 'Secret turnstone' };
    const r = play([read(WHO.packing, lib.id['q']!, { fail }), helped(WHO.packing, lib.id['q']!, { fail }), read(WHO.packing, lib.id['q']!)], lib.rows);
    expect([statusOf(r[0]!), bodyOf(r[0]!).words]).toEqual([200, 'Turnstone words.']);
    expect(r[0]!.lines.length, 'one log line').toBe(1);
    expect(r[1]!.threw?.name, `"Yes" that is not saved is a fault: ${say(r[1]!)}`).toBe('InternalServerError');
    expect(r[1]!.lines.length, 'one log line').toBe(1);
    expect(r[2]!.lines.length, 'no line when all is well').toBe(0);
    always(r, ['turnstone', lib.id['q']!]);
  });

  // ================================================================================================ AC-11

  test('AC-11 Lists longer than one database page are read to the end: 130 answers, 100 sent, 130 counted, on search, topic and home', async () => {
    once();
    const lib = library(Array.from({ length: 130 }, (_x, i): Def => ({ key: `n${i}`, kind: i === 0 ? 'question' : 'article', title: `Number ${i}`, words: i === 129 ? 'Knot words, dovekie.' : 'Knot words.' })));
    const newest = Array.from({ length: 130 }, (_x, i) => `n${129 - i}`);
    for (const pageSize of [1000, 7]) {
      const r = run([find(WHO.packing, 'knot', { pageSize }), topic(WHO.packing, 'pay', { pageSize }), find(WHO.packing, 'dovekie', { pageSize }), home(WHO.packing, { pageSize })], lib.rows, ['knot', 'dovekie']);
      for (const x of r.slice(0, 2)) { expect.soft([bodyOf(x).total, idsOf(x).length], `pages of ${pageSize}`).toEqual([130, 100]); expect.soft(names(lib, idsOf(x)), 'the newest hundred').toEqual(newest.slice(0, 100)); }
      expect.soft(bodyOf(r[1]!).items.every((i: any) => /^Knot words/.test(i.text)), 'each with its text').toBe(true);
      expect.soft(asked(r[1]!, 'GetItem', /#SEARCH"/).length, 'only the hundred sent are read').toBe(100);
      expect.soft(names(lib, idsOf(r[2]!)), 'found wherever it stands').toEqual(['n129']);
      expect.soft(names(lib, bodyOf(r[3]!).often.map((o: any) => o.id)), 'home').toEqual(['n0']);
    }
  });

  test('AC-11 A failed read makes the call fail, never "no answers": every read of the four calls, the second page too; one log line with the error and the call, and no content', async () => {
    once();
    const lib = library([{ key: 'q', title: 'Sanderling title', words: 'Sanderling words.' }, { key: 'r', title: 'Sanderling two', words: 'Sanderling words.' }]);
    const id = lib.id['q']!;
    const F = (op: string, has: string, more: Partial<Step> = {}): Partial<Step> => ({ ...more, fail: { op, table: 'help_desk', has, secret: 'Secret sanderling' } });
    const two = { pageSize: 1 };
    const CASES11: [string, Step, string][] = [
      ['home: the page words', home(WHO.packing, F('GetItem', 'PAGE#ACTIVE')), '/home'], ['home: the topics', home(WHO.packing, F('GetItem', 'TOPICS#ACTIVE')), '/home'], ['home: the answers', home(WHO.packing, F('Query', '#ITEMS')), '/home'],
      ['home: the second page', home(WHO.packing, F('Query', '"ExclusiveStartKey":{', two)), '/home'],
      ['search: the answers', find(WHO.packing, 'sanderling', F('Query', '#ITEMS')), '/search'], ['search: the words', find(WHO.packing, 'sanderling', F('Query', '#SEARCH')), '/search'],
      ['search: the second page', find(WHO.packing, 'sanderling', F('Query', '"ExclusiveStartKey":{', two)), '/search'],
      ['topic: the topics', topic(WHO.packing, 'pay', F('GetItem', 'TOPICS#ACTIVE')), '/search'], ['topic: the answers', topic(WHO.packing, 'pay', F('Query', '#ITEMS')), '/search'], ['topic: the words of one', topic(WHO.packing, 'pay', F('GetItem', `${id}#1`)), '/search'],
      ['open: the version', read(WHO.packing, id, F('GetItem', '#ITEM#')), '/items/{id}'], ['open: the topics', read(WHO.packing, id, F('GetItem', 'TOPICS#ACTIVE')), '/items/{id}'],
    ];
    const r = play(CASES11.map(([, s]) => s), lib.rows);
    const broken = searchRow(lib.rows, id);
    const damaged: [string, Row[], Step][] = [
      ['words that are not zipped', bend(lib.rows, broken, { words: { $bin: Buffer.from('Sanderling').toString('base64') } }), find(WHO.packing, 'sanderling')],
      ['words cut off', bend(lib.rows, broken, { words: { $bin: (broken['words'] as any).$bin.slice(0, 16) } }), find(WHO.packing, 'sanderling')],
      ['words cut off, in a topic', bend(lib.rows, broken, { words: { $bin: (broken['words'] as any).$bin.slice(0, 16) } }), topic(WHO.packing, 'pay')],
      ['no version row', without(lib.rows, versionRow(lib.rows, id)), read(WHO.packing, id)],
    ];
    const all: [string, Played, string | null][] = [...CASES11.map(([what, , call], i): [string, Played, string | null] => [what, r[i]!, call]), ...damaged.map(([what, rows, s]): [string, Played, string | null] => [what, play([s], rows)[0]!, null])];
    for (const [what, x, call] of all) {
      expect.soft(x.threw, `${what}: the function itself fails (it answered ${say(x)})`).toBeTruthy();
      expect.soft(x.lines.length, `${what}: one log line`).toBe(1);
      const line = x.lines[0]?.text ?? '';
      expect.soft([line.includes(x.threw?.name ?? '?'), call === null || line.includes(call)], `${what}: it names the error and the call: ${line.slice(0, 200)}`).toEqual([true, true]);
      expect.soft(writes(x).length, `${what}: nothing is counted`).toBe(0);
    }
    always(all.map(([, x]) => x), ['sanderling', id]);
  });

  test('AC-11 What is not a proper request: both or neither of the two fields, an empty one, or more than 100 characters is 400 and the library is not read', async () => {
    once();
    const lib = library([{ key: 'q', title: 'Plover title' }]);
    const BAD: [string, Record<string, string>][] = [
      ['neither', {}], ['both', { q: 'plover', topic: 'pay' }], ['an empty q', { q: '' }], ['only spaces', { q: '   ' }], ['101 characters', { q: 'x'.repeat(101) }], ['5000 characters', { q: 'plover '.repeat(700) }], ['another name', { query: 'plover' }],
    ];
    const r = play([...BAD.map(([, q]) => query(WHO.packing, q)), { ...find(WHO.packing, 'x'), event: { ...(find(WHO.packing, 'x').event as object), queryStringParameters: undefined } }], lib.rows);
    r.forEach((x, i) => {
      const what = BAD[i]?.[0] ?? 'no fields at all';
      expect.soft([statusOf(x), bodyOf(x)], what).toEqual([400, { error: 'BAD_QUERY' }]);
      expect.soft(libraryReads(x).length, `${what}: reads of the library`).toBe(0);
    });
    always(r, ['plover']);
    const GOOD = [`  ${'plover '.repeat(14).trim()}  `, 'x'.repeat(100), `   ${'x'.repeat(100)}   `, `${'x'.repeat(99)}\u{1F912}`];
    expect(run(GOOD.map((q) => find(WHO.packing, q)), lib.rows).map(statusOf), 'up to 100 after trimming, a picture sign is one').toEqual([200, 200, 200, 200]);
  });

  // ================================================================================================ AC-12

  test("AC-12 Who may call: the frame's refusals come first on the four calls, before the query is judged or the library is read", async () => {
    once();
    const lib = library([{ key: 'q', title: 'Curlew title' }]);
    const send = (by: Caller, more: Partial<Step> = {}) => FOUR.map((c) => ask(c, by, { id: lib.id['q']!, ...(c === SEARCH ? { query: { q: '' } } : {}) }, more));
    const shut = open(A, false);
    const REFUSED: [string, Caller, Row[], (number | string)[]][] = [
      ['closed to staff', WHO.packing, shut, Array(4).fill('NOT_OPEN')], ['no record', WHO.noRecord, [], Array(4).fill('NO_RECORD')], ['closed, HR passes', WHO.hr, shut, [200, 400, 200, 200]], ['closed, an Administrator passes', WHO.admin, shut, [200, 400, 200, 200]],
      ['paused', inPause(WHO.packing), [], [200, 400, 200, 403]],
    ];
    for (const [what, by, more, want] of REFUSED) {
      const r = play(send(by, { put: { help_desk: more } }), lib.rows);
      expect.soft(r.map((x) => (statusOf(x) === 403 && typeof want[0] === 'string' ? bodyOf(x).error : statusOf(x))), what).toEqual(want);
      if (typeof want[0] === 'string') expect.soft(r.flatMap(libraryReads).length, `${what}: the library is not read`).toBe(0);
      always(r, ['curlew']);
    }
    const off = play(send(WHO.packing, { put: { tenants: [company(A, { country: 'ZA', modules: ['onboarding'] })] } }), lib.rows);
    expect(off.map(statusOf), 'the module is off').toEqual([403, 403, 403, 403]);
    expect(off.flatMap(libraryReads).length).toBe(0);
  });

  test('AC-12 The other eleven employee calls answer as they did before this card', async () => {
    once();
    const base = startOf(REPO);
    test.skip(!nh462Landing(REPO, base), 'Only on the change that brings this card in: later cards build these calls (T-462.9).');
    const dir = mkdtempSync(join(tmpdir(), 'nh-462-before-'));
    try {
      execFileSync('sh', ['-c', `git -C "${REPO}" archive ${base} lambda | tar -x -C "${dir}"`]);
      const lib = library([{ key: 'q', title: 'One' }]);
      const others = CALLS.filter((c) => c.fn === 'helpDeskMe' && !FOUR.includes(c));
      expect(others.length).toBe(11);
      const steps = [WHO.packing, WHO.hr, WHO.noRecord].flatMap((by) => others.map((c): Step => ({ fn: 'helpDeskMe', event: eventOf(c, by, c.id === 'item' ? { id: lib.id['q']! } : {}) })));
      const [now, before] = [play(steps, lib.rows), play(steps, lib.rows, dir)];
      expect(now.map((r) => [statusOf(r), bodyOf(r)])).toEqual(before.map((r) => [statusOf(r), bodyOf(r)]));
      always(now);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test('AC-12 The API file says what the four calls take and answer', async () => {
    once();
    const { load } = await import('js-yaml');
    const { readFileSync } = await import('node:fs');
    const api = load(readFileSync(join(REPO, 'api', 'openapi.yaml'), 'utf8')) as any;
    const op = (p: string, m: string) => api.paths[`/v1/help-desk${p}`][m];
    for (const [p, m] of [['/home', 'get'], ['/search', 'get'], ['/items/{id}', 'get'], ['/items/{id}/helped', 'post']] as const) {
      expect.soft(Object.keys(op(p, m).responses), `${m} ${p}`).toContain('200');
      expect.soft(Object.keys(op(p, m).responses), `${m} ${p}: it is built`).not.toContain('501');
    }
    const search = op('/search', 'get');
    expect.soft((search.parameters ?? []).filter((x: any) => x.in === 'query').map((x: any) => x.name).sort()).toEqual(['q', 'topic']);
    expect.soft(Object.keys(search.responses)).toContain('400');
  });
});

test.describe('NH-462 on the test system', () => {
  test('AC-17 @pepla-dev Marula Foods: the Packing employee finds HR\'s new answer by one word of its text, opens it and says "Yes"; the shop\'s HR finds nothing; taken off, it is gone', async ({ page, signIn }, testInfo) => {
    test.skip(!ON_DEV, 'Runs on the test system only.');
    test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once: two widths would change one article at the same time.');
    test.setTimeout(6 * 60_000);
    const api = devEmployeesApi();
    type Reply = { status: number; body: any };
    /** Signs in through the app and gives that person's calls. The browser stays signed in. */
    const signInAs = async (prefix: string) => {
      const login = { email: process.env[`${prefix}_EMAIL`] ?? '', password: process.env[`${prefix}_PASSWORD`] ?? '' };
      expect(!!login.email && !!login.password, `the ${prefix} sign-in is loaded (load-e2e-logins.py)`).toBe(true);
      const token = watchIdToken(page);
      await signIn.open();
      await signIn.signInAs(login);
      await expect.poll(token, { message: `${prefix}: the sign-in hands over an ID token`, timeout: 60_000 }).not.toBe('');
      const headers = { Authorization: `Bearer ${token()}`, 'content-type': 'application/json' }; // still works for its hour after signing out
      return async (method: string, path: string, data?: unknown): Promise<Reply> => {
        const r = await page.request.fetch(`${api}/v1/help-desk${path}`, { method, headers, ...(data === undefined ? {} : { data }) });
        return { status: r.status(), body: await r.json().catch(() => null) };
      };
    };
    const away = async () => { await signOutInApp(page); await page.context().clearCookies(); };
    const say = (r: Reply) => `${r.status} ${JSON.stringify(r.body)}`;
    const hr = await signInAs('E2E_HR_FACTORY');
    await away();
    const shop = await signInAs('E2E_HR_SHOP');
    await away();
    const packer = await signInAs('E2E_EMP_FACTORY');
    await expect(page).toHaveURL('/start', { timeout: 60_000 });

    // The invented word is in the text only, so finding it proves the read of the search rows.
    const word = 'zorbulanix';
    const title = 'NH-462 check on the test system';
    const reviewOn = new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10);
    const content = { kind: 'article', title, words: `Made by the NH-462 check. The word to find is ${word}. It is taken off again at the end.`, topic_id: 'other', review_on: reviewOn };
    const first = await hr('POST', '/hr/items', { request_id: 'nh-462-ac-17-fixed', ...content, audience: { kind: 'all' } });
    expect([200, 201], `made, or there from an earlier run: ${say(first)}`).toContain(first.status);
    const id = String(first.body?.id);
    expect(id, 'the server made the id').toMatch(/^itm_[A-Za-z0-9]{26}$/);
    let version = Number(first.body?.version);
    /** One change by HR from the version last seen. On a 409 it reads again and tries once more. */
    const change = async (what: string, method: string, tail: string, body: Record<string, unknown> = {}): Promise<any> => {
      let r = await hr(method, `/hr/items/${id}${tail}`, { ...body, version });
      if (r.status === 409) {
        version = Number((await hr('GET', `/hr/items/${id}`)).body?.version);
        r = await hr(method, `/hr/items/${id}${tail}`, { ...body, version });
      }
      expect(r.status, `${what}: ${say(r)}`).toBe(200);
      version = Number(r.body?.version);
      return r.body;
    };
    /** Searches on a page loaded anew each time (the page keeps an answer for five minutes), until it is as wanted or 15 seconds and two tries have passed. */
    const link = page.locator('main a').filter({ hasText: title });
    const finds = async (wanted: boolean, when: string): Promise<void> => {
      const from = Date.now();
      for (let tries = 1; ; tries += 1) {
        await page.goto('/ask-hr');
        const box = page.locator('main').getByRole('searchbox', { name: 'What do you need help with?', exact: true });
        await expect(box).toBeVisible({ timeout: 60_000 });
        const answer = page.waitForResponse((r) => { const u = new URL(r.url()); return u.pathname.endsWith('/v1/help-desk/search') && u.searchParams.get('q') === word && r.request().method() === 'GET'; }, { timeout: 60_000 });
        await box.fill(word);
        await box.press('Enter');
        expect((await answer).status(), `${when}: the search answers`).toBe(200);
        await expect(page.locator('main').getByText(/^(No answers|1 answer|\d+ answers)$/), `${when}: the page shows the outcome`).toBeVisible({ timeout: 30_000 });
        if ((await link.count() > 0) === wanted) return;
        if (tries >= 2 && Date.now() - from > 15_000) break;
        await page.waitForTimeout(1_000);
      }
      expect(await link.count() > 0, `${when}: the employee ${wanted ? 'finds' : 'no longer finds'} it by the word`).toBe(wanted);
    };

    let broke: unknown;
    try {
      if (first.body?.state === 'PUBLISHED') await change('taken off after a broken-off run', 'POST', '/unpublish');
      await change('for everyone', 'PUT', '', { ...content, audience: { kind: 'all' } });
      const live = await change('published for everyone', 'POST', '/publish');
      expect([live.state, live.published_version]).toEqual(['PUBLISHED', version]);

      await finds(true, 'published');
      await link.click();
      await expect(page).toHaveURL(`/ask-hr/answers/${id}`);
      await expect(page.locator('main h1')).toHaveText(title, { timeout: 60_000 });
      await expect(page.locator('main').getByText(/^Confirmed by \S.* in HR, \d{1,2} [A-Z][a-z]{2} \d{4}$/), 'who confirmed it').toBeVisible();
      const helped = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith(`/v1/help-desk/items/${id}/helped`) && r.request().method() === 'POST', { timeout: 60_000 });
      await page.locator('main').getByRole('button', { name: 'Yes', exact: true }).click();
      expect((await helped).status(), '"Yes" is saved').toBe(200);

      const other = await shop('GET', `/search?q=${word}`);
      expect([other.status, other.body?.total, other.body?.items], `the shop's HR finds nothing: ${say(other)}`).toEqual([200, 0, []]);
      expect((await shop('GET', `/items/${id}`)).status, 'the shop\'s HR opens nothing').toBe(404);
    } catch (e) { broke = e; }
    // Taken off whatever happened above; the first thing that went wrong is the one reported.
    version = Number((await hr('GET', `/hr/items/${id}`)).body?.version);
    const off = await hr('POST', `/hr/items/${id}/unpublish`, { version });
    if (broke) throw broke;
    expect([off.status, off.body?.state], `taken off at the end: ${say(off)}`).toEqual([200, 'OFF']);
    await finds(false, 'taken off');
    expect((await packer('GET', `/items/${id}`)).status, 'taken off: the employee opens nothing').toBe(404);
  });
});
