import type { Page } from '@playwright/test';
import { ON_DEV } from './support/fixtures';
import { WHO, enter, quiet, test } from './support/rec-ui/harness';
import { W, expect } from './support/rec-ui-02/lists';

/**
 * NH-264 · Filter pickers on Candidates and the Pipeline list: the label sits beside the picker, as the kit draws it. Green,
 * standard lane. Lock acceptance-lock/nh-262 (one lock for NH-262, NH-264, NH-265 and the 14 design system pins). Spec:
 * /mnt/project-files/onboarding-cards/specs/NH-262-264-265.md, AC-264-1 to AC-264-4. Notes: cards/nh-262.md.
 *
 * The two list screens against REC-UI-01's harness (support/rec-ui/harness.ts, A's Recruiter, the seeded world), at 1280 and 390
 * wide. AC-264-3 is the saved PR 504 measuring check (screenshots/filter-row/rec-ui-02.alignment.spec.ts), moved here as the spec
 * asks (D-265.3) and widened to Not hired; it held before this card and must keep holding. No pepla-dev test. Nothing calls Bedrock
 * or any paid AI.
 *
 * Pinned by the test writer where the spec leaves a choice (each is in cards/nh-262.md):
 *  - D-T-264.1 A picker is the `.pp-select` box around the native select that getByLabel reaches; its label is the element the
 *              select is labelled by (`label[for]`, or the `aria-labelledby` element if the builder uses one).
 *  - D-T-264.2 "On one line" for AC-264-3 and AC-264-4 is two boxes whose vertical spans overlap; the row may wrap on a phone.
 */

const SCREENS = [
  { name: 'Candidates', path: '/hire/candidates', pickers: ['Role', 'Stage'], notHired: false },
  { name: 'Pipeline list', path: '/hire/pipeline', pickers: ['Role'], notHired: true },
] as const;
const NOT_HIRED = /^Not hired \d+$/;

type Box = { x: number; y: number; w: number; h: number };
const phone = () => test.info().project.name === 'phone-390';
const cy = (b: Box) => b.y + b.h / 2;
const sameLine = (a: Box, b: Box) => a.y < b.y + b.h && b.y < a.y + a.h;

type Fx = { signIn: Parameters<typeof enter>[1]; cognito: Parameters<typeof enter>[2]; modules: Parameters<typeof enter>[3]; hire: Parameters<typeof enter>[4] };
async function openScreen(page: Page, fx: Fx, path: string): Promise<void> {
  await enter(page, fx.signIn, fx.cognito, fx.modules, fx.hire, WHO.recruiterA);
  await page.goto(path);
  await quiet(page);
  await page.locator('main').getByRole('button', { name: W.moreFilters, exact: true }).waitFor();
  await page.evaluate(() => document.fonts.ready);
}

/** A picker, its label and the facts AC-264-1/2 read. */
async function picker(page: Page, label: string) {
  const select = page.locator('main').getByLabel(label, { exact: true });
  await expect(select, `getByLabel('${label}') reaches one control`).toHaveCount(1);
  return select.evaluate((el) => {
    const s = el as HTMLSelectElement;
    const byFor = s.labels ? [...s.labels] : [];
    const by = (s.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean).map((id) => document.getElementById(id)).filter(Boolean) as HTMLElement[];
    const lab = (byFor[0] ?? by[0] ?? null) as HTMLElement | null;
    const box = (e: Element | null) => { const r = e?.getBoundingClientRect(); return r ? { x: r.x, y: r.y, w: r.width, h: r.height } : null; };
    const pick = s.closest('.pp-select');
    return {
      tag: s.tagName.toLowerCase(), labels: byFor.length + by.length,
      labelTag: lab?.tagName.toLowerCase() ?? null, labelText: (lab?.textContent ?? '').replace(/\s+/g, ' ').trim(),
      labelClasses: lab ? [...lab.classList] : [], label: box(lab), picker: box(pick), pickerClasses: pick ? [...pick.classList] : [],
    };
  });
}

/** Every control of the filter row: the search box, each picker and its label, More filters, Not hired. */
async function row(page: Page, pickers: readonly string[], notHired: boolean): Promise<Record<string, Box>> {
  const m = page.locator('main');
  const out: Record<string, Box> = {};
  const b = async (k: string, loc: ReturnType<Page['locator']>) => { const x = (await loc.first().boundingBox())!; out[k] = { x: x.x, y: x.y, w: x.width, h: x.height }; };
  await b('search', m.locator('.pp-text-field.pp-search').first());
  for (const p of pickers) {
    const f = await picker(page, p);
    out[`${p} picker`] = f.picker!;
    if (f.label) out[`${p} label`] = f.label;
  }
  await b('More filters', m.getByRole('button', { name: W.moreFilters, exact: true }));
  if (notHired) await b('Not hired', m.getByRole('button', { name: NOT_HIRED }));
  return out;
}

for (const s of SCREENS) {
  test.describe(`NH-264 ${s.name}`, () => {
    test.beforeEach(() => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.'));

    test(`AC-264-1 ${s.name} at 1280: ${s.pickers.join(' and ')} each show the label left of the picker on one line, centres within 2 px, a 6 px gap`, async ({ page, signIn, cognito, modules, hire }) => {
      test.skip(phone(), 'Desktop only: AC-264-4 is the phone.');
      await openScreen(page, { signIn, cognito, modules, hire }, s.path);
      for (const p of s.pickers) {
        const f = await picker(page, p);
        expect(f.label, `${p}: the picker has a label`).not.toBeNull();
        const [l, k] = [f.label!, f.picker!];
        const at = JSON.stringify({ label: l, picker: k });
        expect(Math.abs(cy(l) - cy(k)), `${p}: the label's middle is level with the picker's (${at})`).toBeLessThanOrEqual(2);
        expect(l.x + l.w, `${p}: the label ends left of the picker (${at})`).toBeLessThanOrEqual(k.x + 0.5);
        expect(Math.abs(k.x - (l.x + l.w) - 6), `${p}: 6 px (--space-075) between label and picker (${at})`).toBeLessThanOrEqual(1);
      }
    });

    test(`AC-264-2 ${s.name}: each label is the kit's small subtle text label, says only its word, and getByLabel reaches the native picker`, async ({ page, signIn, cognito, modules, hire }) => {
      await openScreen(page, { signIn, cognito, modules, hire }, s.path);
      for (const p of s.pickers) {
        const f = await picker(page, p);
        expect(f.tag, `${p}: getByLabel reaches the native select`).toBe('select');
        expect(f.labels, `${p}: one label`).toBe(1);
        expect(f.labelTag, `${p}: the label is a label element`).toBe('label');
        expect(f.labelText, `${p}: its words`).toBe(p);
        expect(f.labelClasses.sort(), `${p}: the kit's classes, and no field label class`).toEqual(['pp-text', 'pp-text--small', 'pp-text--subtle']);
        expect(f.pickerClasses, `${p}: the small fit picker, as before`).toEqual(expect.arrayContaining(['pp-select', 'pp-select--small', 'pp-select--fit']));
      }
      // The locked rec-ui-02 pick helpers choose by label: choosing through getByLabel still filters.
      const role = page.locator('main').getByLabel('Role', { exact: true });
      const second = await role.locator('option').nth(1).getAttribute('value');
      await role.selectOption(second!);
      await expect(role, 'the Role picker takes the choice').toHaveValue(second!);
    });

    test(`AC-264-3 ${s.name}: search, pickers, More filters${s.notHired ? ' and Not hired' : ''} share one bottom edge on each line`, async ({ page, signIn, cognito, modules, hire }) => {
      await openScreen(page, { signIn, cognito, modules, hire }, s.path);
      const b = await row(page, s.pickers, s.notHired);
      const controls = Object.entries(b).filter(([k]) => !k.endsWith(' label'));
      for (const [ka, a] of controls) for (const [kc, c] of controls) {
        if (ka < kc && sameLine(a, c)) expect(Math.abs(a.y + a.h - (c.y + c.h)), `${ka} and ${kc}: one bottom edge (${JSON.stringify(b)})`).toBeLessThanOrEqual(1);
      }
      if (!phone()) {
        // At 1280 the row is one line.
        for (const [k, x] of controls) expect(sameLine(x, b['search']!), `${k} on the search box's line at 1280 (${JSON.stringify(b)})`).toBe(true);
      }
    });

    test(`AC-264-4 ${s.name} at 390: the row may wrap, nothing is wider than the page, and every label stays on its picker's line, left of it`, async ({ page, signIn, cognito, modules, hire }) => {
      test.skip(!phone(), 'Phone only: AC-264-1 is the desktop.');
      await openScreen(page, { signIn, cognito, modules, hire }, s.path);
      const b = await row(page, s.pickers, s.notHired);
      const width = await page.evaluate(() => document.documentElement.clientWidth);
      const scroll = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth));
      expect(scroll, 'no sideways scroll').toBeLessThanOrEqual(width);
      for (const [k, x] of Object.entries(b)) {
        expect(x.x, `${k} starts on the page (${JSON.stringify(x)})`).toBeGreaterThanOrEqual(-0.5);
        expect(x.x + x.w, `${k} ends on the page (${JSON.stringify(x)})`).toBeLessThanOrEqual(width + 0.5);
      }
      for (const p of s.pickers) {
        const [l, k] = [b[`${p} label`], b[`${p} picker`]!];
        expect(l, `${p}: the picker has a label`).toBeDefined();
        const at = JSON.stringify({ label: l, picker: k });
        expect(Math.abs(cy(l!) - cy(k)), `${p}: the label stays on its picker's line (${at})`).toBeLessThanOrEqual(2);
        expect(l!.x + l!.w, `${p}: left of the picker (${at})`).toBeLessThanOrEqual(k.x + 0.5);
      }
    });
  });
}
