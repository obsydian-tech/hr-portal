import { CircleCheck, CircleSlash, CircleX, Clock, Info, UserPlus } from 'lucide';
import type { Locator, Page } from '@playwright/test';
import { expect } from '../fixtures';

/**
 * NH-364 · the employee record parts on /dev/parity, as the test file reads them (cards/nh-364.md, T-364.1 to T-364.4).
 *
 * The builder adds, on /dev/parity, one `<section data-nh364="<name>">` per fixture below. Its first element child is the part's own
 * host element (`pp-section-card`, `pp-repeat-group`, `pp-dated-history`, `pp-request-card`), except the two status fixtures, whose
 * children are the status hosts, one per key, in the order given. Right after a section that needs it, a sibling
 * `<div data-nh364-hooks="<name>">` holds the page's side of the part: an `<output data-nh364-emitted>` whose text is the JSON array of
 * everything the part emitted, oldest first (empty or "[]" before anything), and buttons that call the part's methods, named exactly as
 * HOOKS says. The hooks div is the page, not the part: the word, axe and phone checks read the section only.
 *
 * These are not the design system's examples: the `data-parity="<slug>|<example title>"` sections the parity script compares are separate
 * and still required (D-364.9). Nothing here names a design system class of the new parts: the tests read roles, names, words, boxes and
 * the existing lozenge classes only, so the design system PR may name its classes as it likes.
 */

export const FIXTURES = [
  'section-card', 'section-card-locked', 'repeat-group', 'repeat-group-three', 'repeat-group-max', 'dated-history', 'dated-history-edge',
  'request-card', 'request-card-quiet', 'request-card-declined', 'request-card-compact', 'person-status', 'request-status',
] as const;
export type Fixture = (typeof FIXTURES)[number];

/** The page's buttons in each hooks div, and what each one calls. */
export const HOOKS = {
  'section-card': { saved: 'saved', failed: 'failed', changed: 'changed elsewhere' },
  'request-card': { done: 'done', failed: 'failed' },
} as const;

// ------------------------------------------------------------------ the sample data each fixture is given (cards/nh-364.md table)
export const CONTACT = { heading: 'Contact', edit: 'Edit contact', phoneLabel: 'Phone', emailLabel: 'Personal email', phone: '082 555 0134', email: 'thandi.m@example.com' };
/** What the page passes to changedElsewhere(latest). */
export const LATEST = { phone: '083 444 0199', email: 't.mokoena@example.com' };
export const EMERGENCY = { item: 'emergency contact', heading: 'Emergency contact', add: 'Add another emergency contact', nameLabel: 'Name', phoneLabel: 'Phone' };
export const NAMES_ONE = ['Sipho Mokoena'];
export const NAMES_THREE = ['Sipho Mokoena', 'Lerato Mokoena', 'Ayanda Mokoena'];
export const NAMES_MAX = ['Sipho Mokoena', 'Lerato Mokoena'];
export const JOBS = {
  label: 'Job history', today: '2026-12-11',
  // Given to the part in this order (not sorted): past, future, current.
  lines: [
    { start: '2025-03-01', end: '2026-08-31', title: 'Junior baker', meta: 'Bakery · Hired' },
    { start: '2027-01-01', title: 'Head baker', meta: 'Bakery · Promotion' },
    { start: '2026-09-01', title: 'Baker', meta: 'Bakery · Promotion' },
  ],
};
export const PAY = {
  label: 'Pay history', today: '2026-08-31',
  // Today is the last day of the first line. Each line holds a pp-masked-field: field "Monthly salary", record "Thandi Mokoena".
  lines: [
    { start: '2025-03-01', end: '2026-08-31', title: 'Monthly salary', value: 'R 19 800', masked: 'R •• •••' },
    { start: '2026-09-01', title: 'Monthly salary', value: 'R 24 300', masked: 'R •• •••' },
  ],
};
export const REQUEST = {
  title: 'Thandi Mokoena asked to change the bank account', asked: '2026-12-10T09:14', source: 'My details',
  now: 'FNB, account ending 4821', askedFor: 'Capitec, account ending 7730', proof: 'Bank letter, Capitec',
};
export const DECLINED_REASON = 'The letter is for another account.';
export const COMPACT = { title: 'Bank account change', line: 'Asked 10 Dec 2026', actions: ['View', 'Cancel request'] };
export const STEP = 'Documents to check';

// ------------------------------------------------------------------ words (spec WR-1 to WR-9, D-364.8)
export const WR = {
  failed: 'This could not be saved. Your changes are still here. Try again.',
  changed: 'Someone else changed this. Here is the latest.',
  max: (n: number) => `You can add up to ${n}.`,
  noReason: 'Write a reason to decline.',
  reasonLabel: 'Reason, if you decline',
  reason: (r: string) => `Reason: ${r}`,
};
/** "Asked {date}, {time} · from {source}". The date may carry its year (format.ts writes it when it is not this year). */
export const ASKED_LINE = /^Asked 10 Dec( 2026)?, 09:14 · from My details$/;
export const ASKED_NO_SOURCE = /^Asked 10 Dec( 2026)?, 09:14$/;

type Look = { word: string; status: 'information' | 'success' | 'warning' | 'neutral'; icon: string };
export const PERSON_STATUSES: Look[] = [
  { word: 'New employee', status: 'information', icon: 'user-plus' },
  { word: 'Active', status: 'success', icon: 'circle-check' },
  { word: 'On notice', status: 'warning', icon: 'clock' },
  { word: 'Left', status: 'neutral', icon: 'circle-slash' },
  { word: 'Withdrawn', status: 'neutral', icon: 'circle-x' },
];
export const REQUEST_STATUSES: Look[] = [
  { word: 'Waiting for HR', status: 'information', icon: 'info' },
  { word: 'Approved', status: 'success', icon: 'circle-check' },
  { word: 'Declined', status: 'neutral', icon: 'circle-x' },
  { word: 'Cancelled', status: 'neutral', icon: 'circle-slash' },
];
export const CURRENT: Look = { word: 'Current', status: 'success', icon: 'circle-check' };
export const UPCOMING: Look = { word: 'Upcoming', status: 'information', icon: 'info' };

/** Every string a button, lozenge, legend, message, label or list heading in a fixture may hold (AC-11). */
export const ALLOWED = new Set<string>([
  'Edit', CONTACT.edit, 'Save', 'Cancel', 'View', 'Open', 'Show', 'Hide',
  WR.failed, WR.changed, EMERGENCY.add, 'Remove', WR.max(2), 'Current', 'Upcoming',
  ...PERSON_STATUSES.map((s) => s.word), ...REQUEST_STATUSES.map((s) => s.word),
  'Now', 'Asked for', 'Proof', WR.reasonLabel, 'Approve', 'Decline', 'Cancel request', WR.noReason,
  // the screen's own field labels and list names in the fixtures (sample data the test file lists)
  CONTACT.heading, CONTACT.phoneLabel, CONTACT.emailLabel, EMERGENCY.nameLabel, JOBS.label, PAY.label,
]);
/** The sample data the fixtures show (cards/nh-364.md): with ALLOWED, the only text a fixture may hold (T-364.12). */
export const SAMPLE = [
  CONTACT.phone, CONTACT.email, LATEST.phone, LATEST.email, ...NAMES_THREE,
  ...JOBS.lines.flatMap((l) => [l.title, l.meta]), PAY.lines[0].title, ...PAY.lines.map((l) => l.masked),
  REQUEST.title, REQUEST.now, REQUEST.askedFor, REQUEST.proof, WR.reason(DECLINED_REASON), COMPACT.title, COMPACT.line, STEP,
];
/** Words the fixtures show that are built from sample data: the Asked lines (taken out first), then the ranges. */
export const SAMPLE_PATTERNS = [
  /Asked 10 Dec( 2026)?(, 09:14( · from My details)?)?/g,
  /(From )?\d{1,2} [A-Z][a-z]{2} \d{4}( to \d{1,2} [A-Z][a-z]{2} \d{4})?/g,
];
/** Headings "Emergency contact {n}" and names "Remove emergency contact {n}". */
export const ALLOWED_PATTERNS = [/^Emergency contact [1-9]$/, /^Remove emergency contact [1-9]$/];
export const FORBIDDEN = /masked|work email|\bAI\b|pending/i;
export const BAD_WORDS = /\b(null|undefined|NaN)\b|Invalid Date|\[object Object\]|\{\{|\}\}/;

// ------------------------------------------------------------------ the icon each look must draw: Lucide's own shapes
const LUCIDE: Record<string, unknown> = { 'user-plus': UserPlus, 'circle-check': CircleCheck, clock: Clock, 'circle-slash': CircleSlash, 'circle-x': CircleX, info: Info };
/** A shape signature: each child's tag and its geometry attributes, in order. */
export function lucideShape(name: string): string {
  const node = LUCIDE[name] as Array<[string, Record<string, string | number>]>;
  if (!node) throw new Error(`no Lucide shape for ${name}`);
  return node.map(([tag, a]) => `${tag}(${['d', 'cx', 'cy', 'r', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'points', 'width', 'height', 'rx'].filter((k) => a[k] !== undefined).map((k) => `${k}=${a[k]}`).join(',')})`).join(';');
}
/** The same signature read from an <svg> in the page. */
export async function svgShape(svg: Locator): Promise<string> {
  return svg.evaluate((el) => [...el.children].map((c) => `${c.tagName.toLowerCase()}(${['d', 'cx', 'cy', 'r', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'points', 'width', 'height', 'rx'].filter((k) => c.getAttribute(k) !== null).map((k) => `${k}=${c.getAttribute(k)}`).join(',')})`).join(';'));
}

// ------------------------------------------------------------------ finding things
export const section = (page: Page, name: Fixture): Locator => page.locator(`section[data-nh364="${name}"]`);
/** The part's host: the section's first element child. */
export const part = (page: Page, name: Fixture): Locator => section(page, name).locator(':scope > *').first();
export const hooks = (page: Page, name: Fixture): Locator => page.locator(`[data-nh364-hooks="${name}"]`);
export async function hook(page: Page, name: Fixture, label: string): Promise<void> {
  await hooks(page, name).getByRole('button', { name: label, exact: true }).click();
}
/** What the part has emitted so far, as the page recorded it. */
export async function emitted(page: Page, name: Fixture): Promise<unknown[]> {
  const raw = ((await hooks(page, name).locator('[data-nh364-emitted]').textContent()) ?? '').trim();
  return raw ? (JSON.parse(raw) as unknown[]) : [];
}
export async function expectEmitted(page: Page, name: Fixture, want: unknown[], why: string): Promise<void> {
  await expect.poll(() => emitted(page, name), { message: why }).toEqual(want);
}
/** Presses a button with a plain DOM click, which a CSS `pointer-events: none` does not stop: proves the part itself ignores it. */
export async function pressAnyway(button: Locator): Promise<void> {
  await button.dispatchEvent('click');
}

export async function openParity(page: Page): Promise<void> {
  await page.goto('/dev/parity');
  await expect(section(page, 'section-card'), 'the NH-364 fixtures are on /dev/parity (cards/nh-364.md)').toBeAttached({ timeout: 20_000 });
  await expect(part(page, 'section-card')).toBeVisible();
}

/** Visible text of an element with whitespace folded, leaving out any button inside it (a legend's Remove). */
export async function ownText(el: Locator): Promise<string> {
  return el.evaluate((n) => {
    const c = n.cloneNode(true) as HTMLElement;
    c.querySelectorAll('button, svg').forEach((b) => b.remove());
    return (c.textContent ?? '').replace(/\s+/g, ' ').trim();
  });
}

/** The fieldsets of a repeat group with their legend's own text and the value of their "Name" field. */
export async function readItems(group: Locator): Promise<Array<{ heading: string; name: string }>> {
  return group.locator('fieldset').evaluateAll((sets) => sets.map((f) => {
    const legend = f.querySelector(':scope > legend');
    const c = legend ? (legend.cloneNode(true) as HTMLElement) : null;
    c?.querySelectorAll('button, svg').forEach((b) => b.remove());
    const inputs = [...f.querySelectorAll('input')] as HTMLInputElement[];
    const nameInput = inputs.find((i) => (i.labels?.[0]?.textContent ?? '').trim() === 'Name') ?? inputs[0];
    return { heading: (c?.textContent ?? '').replace(/\s+/g, ' ').trim(), name: nameInput?.value ?? '' };
  }));
}

/** What has focus, said in words: its tag, its text or label, and whether it sits in a legend (and that legend's own text). */
export async function focusOf(page: Page): Promise<{ tag: string; inLegend: string | null; label: string; value: string | null; within: string | null }> {
  return page.evaluate(() => {
    const a = document.activeElement as HTMLElement | null;
    if (!a) return { tag: '', inLegend: null, label: '', value: null, within: null };
    const lg = a.closest('legend');
    let inLegend: string | null = null;
    if (lg) { const c = lg.cloneNode(true) as HTMLElement; c.querySelectorAll('button, svg').forEach((b) => b.remove()); inLegend = (c.textContent ?? '').replace(/\s+/g, ' ').trim(); }
    const input = a as HTMLInputElement;
    const label = (input.labels?.[0]?.textContent ?? a.getAttribute('aria-label') ?? a.textContent ?? '').replace(/\s+/g, ' ').trim();
    const fs = a.closest('fieldset');
    let within: string | null = null;
    if (fs) { const l = fs.querySelector(':scope > legend'); if (l) { const c = l.cloneNode(true) as HTMLElement; c.querySelectorAll('button, svg').forEach((b) => b.remove()); within = (c.textContent ?? '').replace(/\s+/g, ' ').trim(); } }
    return { tag: a.tagName.toLowerCase(), inLegend, label, value: 'value' in input && a.tagName !== 'BUTTON' ? input.value : null, within };
  });
}

/** A description list's terms and their values (dt and the dd after it). */
export async function readDl(el: Locator): Promise<Record<string, string>> {
  return el.evaluate((root) => {
    const out: Record<string, string> = {};
    for (const dt of root.querySelectorAll('dt')) {
      let dd = dt.nextElementSibling;
      while (dd && dd.tagName !== 'DD') dd = dd.nextElementSibling;
      out[(dt.textContent ?? '').replace(/\s+/g, ' ').trim()] = (dd?.textContent ?? '').replace(/\s+/g, ' ').trim();
    }
    return out;
  });
}

/** The lozenges inside an element: word, status class and icon shape. */
export async function readLozenges(el: Locator): Promise<Array<{ word: string; classes: string[]; shape: string }>> {
  const loz = el.locator('.pp-lozenge');
  const n = await loz.count();
  const out: Array<{ word: string; classes: string[]; shape: string }> = [];
  for (let i = 0; i < n; i++) {
    const l = loz.nth(i);
    const svg = l.locator('svg').first();
    out.push({
      word: await ownText(l),
      classes: ((await l.getAttribute('class')) ?? '').split(/\s+/).filter(Boolean),
      shape: (await svg.count()) ? await svgShape(svg) : '',
    });
  }
  return out;
}
const STATUS_CLASSES = ['information', 'success', 'warning', 'danger', 'agent'].map((s) => `pp-lozenge--${s}`);
/** Problems with one lozenge against the look it must have. */
export function lookProblems(got: { word: string; classes: string[]; shape: string }, want: Look, where: string): string[] {
  const out: string[] = [];
  if (got.word !== want.word) out.push(`${where}: lozenge says "${got.word}", not "${want.word}"`);
  const statusClasses = got.classes.filter((c) => STATUS_CLASSES.includes(c));
  const expected = want.status === 'neutral' ? [] : [`pp-lozenge--${want.status}`];
  if (JSON.stringify(statusClasses) !== JSON.stringify(expected)) out.push(`${where}: "${want.word}" has ${statusClasses.join(' ') || 'no status class'}, not ${expected.join(' ') || 'the neutral look (no status class)'}`);
  if (got.shape !== lucideShape(want.icon)) out.push(`${where}: "${want.word}" does not draw the ${want.icon} icon`);
  return out;
}

export type Box = { l: number; r: number; t: number; b: number; w: number; h: number };
export async function box(el: Locator): Promise<Box> {
  return el.evaluate((n) => { const r = n.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height }; });
}
/** How tall the button is to a finger: its box, or the 44px touch area the design system draws with ::after. */
export async function touchHeight(el: Locator): Promise<number> {
  return el.evaluate((n) => {
    const own = n.getBoundingClientRect().height;
    const after = getComputedStyle(n, '::after');
    const extra = after.content && after.content !== 'none' && after.position === 'absolute' ? parseFloat(after.height) || 0 : 0;
    return Math.max(own, extra);
  });
}
export async function setWidth(page: Page, w: number): Promise<void> {
  await page.setViewportSize({ width: w, height: 844 });
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
}
