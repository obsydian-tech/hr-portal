import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './support/fixtures';
import { headStyles, lateStyles, linkedStyles, standInFaces } from './support/nh-455/first-paint';
import { builtSite, serveStatic, stop } from './support/site-05/build';

/**
 * NH-455 · The landing page headline does not move on a phone when the stylesheet arrives after the first paint. See cards/nh-455.md.
 * Runs on the production build served as static files. No dev test: SITE-05's own dev test measures the shift on the test system.
 */

// Drawn the same way on every machine, as in SITE-05.
test.use({ launchOptions: { args: ['--disable-lcd-text', '--font-render-hinting=none'] } });

/**
 * The page's own limit is 0.1 (SITE-05). With the order fixed nothing else varies: today's page gives 0.101 and the fixed page about 0.03, so the
 * line sits between them. It also leaves room under 0.1 for the small late shifts seen on the test system.
 */
const LIMIT = 0.07;

const phoneOnly = () => test.skip(test.info().project.name !== 'phone-390', 'a phone check');
const once = () => test.skip(test.info().project.name === 'phone-390', 'reads the build once');

let site: Awaited<ReturnType<typeof serveStatic>> | undefined;
async function origin(): Promise<string> {
  if (!site) site = await serveStatic(builtSite().dir);
  return site.origin;
}
test.afterAll(async () => { if (site) await stop(site.server); site = undefined; });

/** Every page of the build that is drawn before the app starts (it holds a headline). */
const drawnPages = (dir: string): string[] => (readdirSync(dir, { recursive: true, encoding: 'utf8' }) as string[]).filter((f) => f.endsWith('.html')).map((f) => join(dir, f)).filter((f) => /<h1[\s>]/.test(readFileSync(f, 'utf8')));

/** The one stand-in a set of stylesheets agrees on; more than one different face is an error. */
async function agreed(page: Page, css: string[], where: string) {
  const faces = (await Promise.all(css.map((c) => standInFaces(page, c)))).flat();
  const different = [...new Set(faces.map((f) => JSON.stringify(f)))];
  expect(different.length, `${where} declares "Manrope Fallback" in one way (found ${different.length}): ${different.join(' | ')}`).toBe(1);
  return faces[0]!;
}

test.describe('NH-455 Landing page headline stays still on a phone', () => {
  test('AC-1 at 390 wide, when the stylesheets arrive after the first paint, no line of the headline moves or changes height', async ({ browser }) => {
    phoneOnly();
    test.setTimeout(20 * 60_000);
    const url = `${await origin()}/`;
    const v = await lateStyles(browser, url, { still: true, slow: false });
    expect(v.held.length, 'the build has stylesheets that were held until after the first paint').toBeGreaterThan(0);
    expect(v.standIn, 'this machine can draw the stand-in font (it needs Arial Bold or Liberation Sans Bold), else the check would prove nothing').toBe(true);
    expect(v.before.map((l) => l.text).join(' '), 'the headline is on the page at the first paint').toContain('Every employee');
    expect(v.after.map((l) => l.text), 'the headline has the same lines before and after').toEqual(v.before.map((l) => l.text));
    const moved = v.before.map((b, i) => ({ b, a: v.after[i]! })).filter(({ b, a }) => Math.abs(a.y - b.y) > 0.5 || Math.abs(a.h - b.h) > 0.5).map(({ b, a }) => `"${b.text}" y ${b.y} -> ${a.y}, height ${b.h} -> ${a.h}`);
    expect(moved, 'headline lines that moved or changed height when the stylesheets arrived').toEqual([]);
  });

  test('AC-2 at 390 wide on a slow phone, when the stylesheets arrive after the first paint, the layout shift of / is at most 0.07 on each of three loads', async ({ browser }) => {
    phoneOnly();
    test.setTimeout(20 * 60_000);
    const url = `${await origin()}/`;
    const loads = [];
    for (let i = 0; i < 3; i++) loads.push(await lateStyles(browser, url, { still: false, slow: true }));
    const runs = loads.map((l) => `${l.cls} (${l.shifts.filter((s) => s.v > 0.002).map((s) => `${s.v.toFixed(4)} ${s.what}`).join('; ')})`).join(' | ');
    test.info().annotations.push({ type: 'info', description: `NH-455: layout shift at 390 with late stylesheets: ${runs}` });
    expect(loads.every((l) => l.held.length > 0 && l.standIn), 'the stylesheets were held and this machine can draw the stand-in font').toBe(true);
    expect(loads.filter((l) => l.cls > LIMIT).map((l) => l.cls), `loads over ${LIMIT}: ${runs}`).toEqual([]);
  });

  test('AC-3 every page the build draws ahead of time carries the stand-in font in its head, the same as the design system declares it', async ({ page }) => {
    once();
    test.setTimeout(20 * 60_000);
    const { dir } = builtSite();
    const pages = drawnPages(dir);
    expect(pages.map((f) => relative(dir, f)), 'the landing page is one of them').toContain('index.html');
    const fails: string[] = [];
    for (const file of pages) {
      const name = relative(dir, file);
      const html = readFileSync(file, 'utf8');
      const design = await agreed(page, await linkedStyles(page, dir, html), `${name}: the design system stylesheet`);
      const inHead = (await Promise.all((await headStyles(page, html)).map((c) => standInFaces(page, c)))).flat();
      if (!inHead.length) fails.push(`${name}: no "Manrope Fallback" in the head, so the first paint uses another font`);
      for (const f of inHead) if (JSON.stringify(f) !== JSON.stringify(design)) fails.push(`${name}: the head has ${JSON.stringify(f)}, the design system has ${JSON.stringify(design)}`);
    }
    expect(fails, 'pages whose first paint cannot use the design system\'s stand-in font').toEqual([]);
  });
});
