import { ON_DEV, expect, test } from './support/fixtures';
import { KNOWN, PERM_APPROVE, PERM_RECRUITMENT, TABLE, type Group } from './support/nh-573/people';
import { allowed, navEntries, type NavEntry, type Who } from '../../src/app/core/nav';
import { registerHelpDeskNav } from '../../src/app/core/help-desk-nav';
import { registerRecruitmentNav } from '../../src/app/core/recruitment-nav';

/**
 * NH-573 (NAV-02+04), the table and its rules: which words a person gets, what is in a group, in More and in Settings, and which word is marked.
 * Spec: onboarding-cards/specs/NH-571.md section 5, check C-3 without the parts about numbers (those are NAV-03). Names of the function, its file and
 * its answer: cards/nh-573.md T-573.1. No browser page is opened; each test runs once.
 */
type Mark = 'page' | 'true' | null;
type Place = { id: string; label: string; word: string; link: string; current: Mark };
type Word = Place & { places: Place[] };
type Bar = { words: Word[]; more: Word[]; settings: { link: string; current: Mark; places: Array<Place & { section: string }> } | null; band: { name: string; places: Place[] } };
type NavBar = { placesFor: (entries: readonly NavEntry[], who: Who, numbers: Record<string, number | null>, address: string) => Bar; BAR_LINES: Record<string, { word?: string; section?: string; withHr?: unknown }> };

let app: NavBar;
let entries: readonly NavEntry[] = [];
test.beforeEach(async () => {
  test.skip(ON_DEV || test.info().project.name !== 'desktop-1280', 'Runs once, without a server: it calls one function.');
  registerRecruitmentNav();
  registerHelpDeskNav();
  entries = navEntries();
  const file = '../../src/app/core/nav-bar';
  app = (await import(file)) as unknown as NavBar;
});
const known = (): NavEntry[] => entries.filter((e) => KNOWN.includes(e.id));
const FACT = { open: 'help-desk-open', answers: 'help-desk-answers' };
const MODULES = ['onboarding', 'recruitment', 'help_desk'];
const person = (groups: readonly Group[], o: { modules?: string[]; facts?: string[]; paused?: boolean } = {}): Who => ({
  roles: groups.filter((g) => !g.startsWith('perm-')), perms: groups.filter((g) => g.startsWith('perm-')),
  modules: new Set(o.modules ?? MODULES), facts: new Set(o.facts ?? [FACT.open]), paused: !!o.paused,
});
const all = (b: Bar): Word[] => [...b.words, ...b.more];
/** Every place the bar leads to, by id: a group counts as its places. */
const reach = (b: Bar): string[] => [...all(b).flatMap((w) => (w.places.length ? w.places.map((p) => p.id) : [w.id])), ...(b.settings?.places.map((p) => p.id) ?? [])];
const AWAY = '/nowhere';

test('C-3 The known places are all still in the menu, so the written-out lists below judge something', () => {
  expect(known().map((e) => e.id).sort()).toEqual([...KNOWN].sort());
});

for (const t of TABLE) {
  test(`C-3 What each person gets: ${t.label}`, () => {
    const facts = [...(t.open === false ? [] : [FACT.open]), ...(t.answers ? [FACT.answers] : [])];
    const b = app.placesFor(known(), person(t.groups, { facts, paused: t.paused }), {}, AWAY);
    expect(b.words.map((w) => w.word), 'the words in the row').toEqual(t.words);
    expect(b.more.map((w) => w.word), 'the words in More').toEqual(t.more ?? []);
    const sections = b.settings?.places.map((p) => p.section) ?? null;
    const [c, r, d] = t.settings ?? [0, 0, 0];
    expect(sections, 'the Settings lines, Company first, then Recruitment, then Help desk').toEqual(t.settings ? [...Array(c).fill('Company'), ...Array(r).fill('Recruitment'), ...Array(d).fill('Help desk')] : null);
    if (b.settings) expect(b.settings.link, 'Settings opens the first settings page (NAV-07a: its own page)').toMatch(/^\/admin\/(set-up|settings)$/);
    for (const [g, holds] of Object.entries(t.groupsHold ?? {})) expect(all(b).find((w) => w.word === g)?.places.map((p) => p.word), `${g} holds`).toEqual(holds);
    for (const [g, to] of Object.entries(t.lands ?? {})) expect(all(b).find((w) => w.word === g)?.link, `${g} opens`).toBe(to);
  });
}

test('C-3 Every mix of roles, ticks, modules, help desk answers and pause: the bar leads to exactly the places the person may open, each once', () => {
  const pick = <T,>(xs: readonly T[]): T[][] => xs.reduce<T[][]>((o, x) => [...o, ...o.map((s) => [...s, x])], [[]]);
  const wrong: string[] = [];
  let n = 0;
  for (const groups of pick<Group>(['hr_staff', 'admin', 'manager', 'employee', PERM_RECRUITMENT, PERM_APPROVE])) for (const modules of pick(MODULES)) for (const facts of pick(Object.values(FACT))) for (const paused of [false, true]) {
    const who = person(groups, { modules, facts, paused });
    const b = app.placesFor(entries, who, {}, AWAY);
    const say = `${groups.join('+') || 'nobody'} / ${modules.join('+') || 'no modules'} / ${facts.join('+') || 'no answers'}${paused ? ' / paused' : ''}`;
    const may = entries.filter((e) => allowed(e, who)).map((e) => e.id).sort();
    const got = reach(b).sort();
    if (JSON.stringify(got) !== JSON.stringify(may)) wrong.push(`${say}: extra [${got.filter((g) => !may.includes(g))}] missing [${may.filter((m) => !got.includes(m))}]${new Set(got).size !== got.length ? ' twice' : ''}`);
    for (const p of [...all(b), ...all(b).flatMap((w) => w.places), ...(b.settings?.places ?? [])]) {
      if (!p.label.startsWith(p.word) || !p.word) wrong.push(`${say}: the seen word "${p.word}" is not the start of "${p.label}"`);
      const e = entries.find((x) => x.id === p.id);
      if (e && e.route !== p.link) wrong.push(`${say}: ${p.id} leads to ${p.link}`);
      if (p.current) wrong.push(`${say}: ${p.word} is marked on a page that is nowhere`);
    }
    for (const w of all(b)) {
      if (w.places.length === 1) wrong.push(`${say}: ${w.word} is a group of one`);
      if (w.places.length && w.link !== w.places[0]!.link) wrong.push(`${say}: ${w.word} does not open its first place`);
    }
    const names = all(b).map((w) => w.word);
    if (new Set(names).size !== names.length) wrong.push(`${say}: a word stands twice: ${names}`);
    if (b.words.length + (b.more.length ? 1 : 0) > 7) wrong.push(`${say}: more than seven words`);
    if (b.more.length && b.words.length !== 6) wrong.push(`${say}: ${b.words.length} words stand before More`);
    if (b.settings && !b.settings.places.length) wrong.push(`${say}: Settings with no line`);
    n++;
  }
  expect(wrong.slice(0, 12), `${wrong.length} faults over ${n} people`).toEqual([]);
});

test('C-3 The separate table: every line belongs to a row of the menu, short words start their label, and a row without a line works by the defaults', () => {
  const ids = entries.map((e) => e.id);
  expect(Object.keys(app.BAR_LINES).filter((id) => !ids.includes(id)), 'lines that match no row').toEqual([]);
  for (const [id, line] of Object.entries(app.BAR_LINES)) if (line.word) expect(entries.find((e) => e.id === id)!.label.startsWith(line.word), `${id}: "${line.word}"`).toBe(true);
  const row = (id: string, group: NavEntry['group'], route: string): NavEntry => ({ id, group, label: id, icon: 'house' as NavEntry['icon'], route, roles: ['hr_staff'] });
  const more = [row('Own page', 'Records', '/x/own'), row('Leave list', 'Leave', '/x/leave'), row('Comply one', 'Comply', '/x/c1'), row('Comply two', 'Comply', '/x/c2'), row('Company line', 'Settings', '/x/s1'), row('Recruitment line', 'Recruitment settings', '/x/s2')];
  const b = app.placesFor([...known(), ...more], person(['hr_staff'], { modules: [] }), {}, AWAY);
  expect(b.words.map((w) => w.word), 'its own word in Records; a group of one is its place; a group of two is the group').toEqual(['Today', 'Documents', 'People', 'Own page', 'Leave list', 'Comply']);
  expect(b.words.at(-1)!.places.map((p) => p.word)).toEqual(['Comply one', 'Comply two']);
  expect(b.settings?.places.map((p) => `${p.section}: ${p.word}`)).toEqual(['Company: Company line', 'Recruitment: Recruitment line']);
});

/** `mark`: the word and, in a group, the place. */
const AT: Array<{ at: string; groups: Group[]; mark: string[]; band: string; why: string }> = [
  { at: '/hr', groups: ['hr_staff'], mark: ['Today (page)'], band: 'Today', why: 'rule 3' },
  { at: '/hr/documents/doc-1', groups: ['hr_staff'], mark: ['Documents (page)'], band: 'Documents to check', why: 'rule 3, under the route' },
  { at: '/hr/people?tab=leavers#top', groups: ['hr_staff'], mark: ['People (page)'], band: 'People', why: 'rule 3, the question mark and hash do not count' },
  { at: '/hr/employees/emp-1', groups: ['hr_staff'], mark: ['Today (page)'], band: 'Today', why: 'rule 3, as today: the longest route it sits under is /hr' },
  { at: '/hr/documentsx', groups: ['hr_staff'], mark: ['Today (page)'], band: 'Today', why: 'rule 3: a longer word is not "under"' },
  { at: '/hr/ask-batsi', groups: ['hr_staff'], mark: [], band: 'Ask Batsi', why: 'rule 1' },
  { at: '/hire/pipeline', groups: ['hr_staff', PERM_RECRUITMENT], mark: ['Hire (true)', 'Pipeline (page)'], band: 'Hire', why: 'rule 3 and its group' },
  { at: '/ask-hr/questions/q-1', groups: ['employee'], mark: ['Help desk (true)', 'My questions (page)'], band: 'Help desk', why: 'rule 3: the longer route wins over /ask-hr' },
  { at: '/hire/offers/o-1', groups: ['hr_staff', PERM_APPROVE], mark: ['Offers (page)'], band: 'Offers', why: 'a group of one' },
  { at: '/hire/waiting', groups: ['hr_staff', 'admin', PERM_RECRUITMENT], mark: ['Hire (true)'], band: 'Hire', why: 'rule 4' },
  { at: '/help-desk/numbers', groups: ['hr_staff', 'admin', PERM_RECRUITMENT], mark: ['Help desk (true)'], band: 'Help desk', why: 'rule 4' },
  { at: '/hire/settings/stages', groups: ['hr_staff', 'admin', PERM_RECRUITMENT], mark: ['Settings', 'Stages (page)'], band: 'Settings', why: 'rule 2' },
  { at: '/help-desk/settings/topics/t-1', groups: ['hr_staff', 'admin'], mark: ['Settings', 'Topics (page)'], band: 'Settings', why: 'rule 2, under the route' },
  { at: '/admin/settings', groups: ['admin'], mark: ['Settings'], band: 'Settings', why: 'rule 2' },
  { at: '/admin/requests', groups: ['hr_staff', 'admin'], mark: [], band: '', why: 'rule 5: Settings is never guessed' },
  { at: '/admin/requests/emp-1/r-1', groups: ['admin'], mark: ['Change requests (page)'], band: 'Change requests', why: 'rule 3' },
  { at: '/start/onboarding', groups: ['hr_staff', 'employee', PERM_RECRUITMENT], mark: ['My onboarding (page)'], band: 'My onboarding', why: 'rule 3, inside More' },
  { at: '/start', groups: ['hr_staff', 'employee'], mark: ['My start page (page)'], band: 'My start page', why: 'D-571.15' },
  { at: '/start', groups: ['employee'], mark: ['Today (page)'], band: 'Today', why: 'D-571.15 is for HR staff only' },
];
for (const t of AT) {
  test(`C-3 Which word is marked: ${t.at} for ${t.groups.join(' + ')} (${t.why})`, () => {
    const b = app.placesFor(known(), person(t.groups), {}, t.at);
    const marked = [
      ...all(b).filter((w) => w.current).map((w) => `${w.word} (${w.current})`), ...all(b).flatMap((w) => w.places).filter((p) => p.current).map((p) => `${p.word} (${p.current})`),
      // Whether Settings itself says "page" or "true" follows from its own page (NAV-07a).
      ...(b.settings?.current ? ['Settings'] : []), ...(b.settings?.places ?? []).filter((p) => p.current).map((p) => `${p.word} (${p.current})`),
    ];
    expect(marked, 'marked').toEqual(t.mark);
    expect(b.band.name, 'the name of the band').toBe(t.band);
    const group = all(b).find((w) => w.places.length && w.current);
    if (group) expect(b.band.places.map((p) => [p.word, p.link, p.current]), 'the band holds every place of the group').toEqual(group.places.map((p) => [p.word, p.link, p.current]));
    else if (t.band !== 'Settings') expect(b.band.places, 'outside a group the band is words only').toEqual([]);
  });
}
