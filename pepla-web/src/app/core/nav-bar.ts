import type { BarPlace, BarPlaces, BarWord } from '../ds';
import { GROUPS, allowed, type NavEntry, type Who } from './nav';
import { ROLE } from './roles';

export type BarSection = 'Company' | 'Recruitment' | 'Help desk';
type Line = { word?: string; section?: BarSection; withHr?: { last: true; label?: string } };
/** What the top bar adds to a row of the navigation table, by the row's id. A row with no line works by the defaults. */
export const BAR_LINES: Readonly<Record<string, Line>> = {
  'hr-documents': { word: 'Documents' },
  'employee-today': { withHr: { last: true, label: 'My start page' } },
  'employee-onboarding': { withHr: { last: true } },
  'employee-my-details': { withHr: { last: true } },
  'hd-topics': { section: 'Help desk' },
  'hd-times': { section: 'Help desk' },
  'hd-private': { section: 'Help desk' },
  'hd-open': { section: 'Help desk' },
};
const sectionOf = (e: NavEntry): BarSection | undefined => BAR_LINES[e.id]?.section ?? (e.group === 'Settings' ? 'Company' : e.group === 'Recruitment settings' ? 'Recruitment' : undefined);
const SECTIONS: readonly BarSection[] = ['Company', 'Recruitment', 'Help desk'];
const MAX = 7;
const under = (at: string, route: string) => at === route || at.startsWith(`${route}/`);

export function placesFor(entries: readonly NavEntry[], who: Who, _numbers: Readonly<Record<string, number | null>>, address: string): BarPlaces {
  const at = address.split(/[?#]/)[0];
  const hr = who.roles.includes(ROLE.hrStaff);
  const mine = entries.map((e, i) => ({ e, i })).filter(({ e }) => allowed(e, who))
    .sort((a, b) => GROUPS.indexOf(a.e.group) - GROUPS.indexOf(b.e.group) || (a.e.order ?? 0) - (b.e.order ?? 0) || a.i - b.i).map(({ e }) => e);
  const place = (e: NavEntry): BarPlace => {
    const line = BAR_LINES[e.id];
    const label = (hr && line?.withHr?.label) || e.label;
    return { id: e.id, label, word: label === e.label ? line?.word ?? label : label, link: e.route, current: null };
  };
  const settings = SECTIONS.flatMap((section) => mine.filter((e) => sectionOf(e) === section).map((e) => ({ ...place(e), section })));
  const words: BarWord[] = [];
  const last: BarWord[] = [];
  for (const e of mine) {
    if (sectionOf(e)) continue;
    if (hr && BAR_LINES[e.id]?.withHr) { last.push({ ...place(e), places: [] }); continue; }
    if (e.group === 'Today' || e.group === 'Records') { words.push({ ...place(e), places: [] }); continue; }
    const g = words.find((w) => w.id === e.group);
    if (g) g.places.push(place(e));
    else words.push({ id: e.group, label: e.group, word: e.group, link: e.route, current: null, places: [place(e)] });
  }
  const all = [...words.map((w) => (w.places.length === 1 ? { ...w.places[0], places: [] } : w)), ...last];

  let band: BarPlaces['band'] = { name: '', places: [] };
  let inSettings = false;
  if (at === '/hr/ask-batsi') band = { name: 'Ask Batsi', places: [] };
  else if (at === '/admin/settings' || settings.some((s) => under(at, s.link))) {
    inSettings = true;
    const open = settings.filter((s) => under(at, s.link)).sort((a, b) => b.link.length - a.link.length)[0];
    if (open) open.current = 'page';
    band = { name: 'Settings', places: open ? [{ id: 'settings', label: 'Settings', word: 'Settings', link: settings[0].link, current: null }, { ...open }] : [] };
  } else {
    const spots = all.flatMap((w) => (w.places.length ? w.places.map((p) => ({ w, p })) : [{ w, p: w as BarPlace }]));
    const hit = spots.filter(({ p }) => under(at, p.link)).sort((a, b) => b.p.link.length - a.p.link.length)[0];
    const first = (s: string) => s.split('/')[1];
    const word = hit?.w ?? all.find((w) => w.places.some((p) => first(p.link) === first(at)));
    if (hit) hit.p.current = 'page';
    if (word?.places.length) { word.current = 'true'; band = { name: word.label, places: word.places }; }
    else if (word) band = { name: word.label, places: [] };
  }
  const cut = all.length > MAX ? MAX - 1 : all.length;
  return { words: all.slice(0, cut), more: all.slice(cut), settings: settings.length ? { link: settings[0].link, current: inSettings ? 'true' : null, places: settings } : null, band };
}
