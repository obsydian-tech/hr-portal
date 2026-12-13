import { test as base, expect, type Locator, type Page, type TestInfo } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { settleFonts } from '../acceptance/support/fonts';
import { HELP_COMPANY } from '../fixtures/help-company';

/**
 * Help mode for journey tests.
 *
 * Write a journey once, with its help steps in it:
 *
 *   test('HR adds a new employee', async ({ page, help }) => {
 *     await page.goto('/people');
 *     await help.tap('Add employee');                  // caption: "Tap Add employee"
 *     await help.fill('First name', 'Thandi');         // caption: "Enter First name"
 *     await help.shot('onboard/add-employee/01-details');
 *   });
 *
 * Normal run: tap/fill/step just do the action and shot() does nothing.
 * Help mode (HELP_SHOTS=1): each step shows its caption on screen first, then
 * acts; shot() saves a clean picture; the whole journey is saved as a video.
 *
 * Captions use the same name the test uses to find the button or field, so a
 * renamed button fails the test instead of leaving a stale caption.
 */

export const HELP = process.env['HELP_SHOTS'] === '1';
const MEDIA = join(__dirname, '..', '..', 'help', 'media');
const NAME = /^[a-z0-9-]+(\/[a-z0-9-]+)*$/;
/** "Today" in every help picture, so dates never change between retakes. */
export const HELP_TODAY = new Date('2026-03-02T09:00:00+02:00');
const CAPTION_MS = 1200;
/**
 * Help mode asks Google Fonts for one plain (static) font file per weight instead of the one variable file
 * a current Chrome gets. Chrome draws a variable font's in-between weights (Inter 500 to 700, Manrope 700) in
 * one of two slightly different ways after a page load, so a retake of the same page could differ by a few
 * thousand edge pixels on every bold word and open a retake pull request for nothing (HELP-05 AC-9, 12 Dec).
 * Plain files draw the same way every time. Same fonts, same weights, from the same Google host; only the
 * stylesheet request carries an older browser name, so Google answers with the plain files.
 */
const STATIC_FONTS_BROWSER = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/61.0.3163.100 Safari/537.36';

export class Help {
  readonly on = HELP;
  private firstStepAt: number | null = null;
  private videoName: string | null = null;
  private keepNoVideo = false;

  constructor(
    private readonly page: Page,
    private readonly info: TestInfo,
    readonly startedAt: number,
  ) {}

  private get phone(): boolean {
    return this.info.project.name === 'phone';
  }

  /** Show a caption (help mode only), then run the action. */
  async step(caption: string, action?: () => Promise<unknown>): Promise<void> {
    if (this.on) {
      this.firstStepAt ??= Date.now();
      await this.showCaption(caption);
    }
    if (action) await action();
  }

  /** Press a button by its exact visible name. Caption: "Tap <name>" / "Click <name>". */
  async tap(name: string, within: Page | Locator = this.page): Promise<void> {
    const button = within.getByRole('button', { name, exact: true });
    await expect(button).toBeVisible();
    await this.step(`${this.phone ? 'Tap' : 'Click'} ${name}`, () => button.click());
  }

  /** Follow a link by its exact visible name. Caption: "Tap <name>" / "Click <name>". */
  async open(name: string, within: Page | Locator = this.page): Promise<void> {
    // NH-260: a sidebar link can carry a number after its words (its accessible name is then "<name> waiting"), so the link is the one
    // whose name is these words, alone or followed by more.
    const words = name.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&');
    const link = within.getByRole('link', { name: new RegExp('^' + words + '(\\s|$)') }).first();
    await expect(link).toBeVisible();
    await this.step(`${this.phone ? 'Tap' : 'Click'} ${name}`, () => link.click());
  }

  /**
   * Scroll a heading, by its exact name, to the top of the window. Caption: "Scroll to <name>".
   * A fixed or sticky top bar (the phone's) would hide it, so it stops just below that bar.
   */
  async scrollTo(heading: string, within: Page | Locator = this.page, opts: { inner?: boolean } = {}): Promise<void> {
    const target = within.getByRole('heading', { name: heading, exact: true });
    await expect(target).toBeVisible();
    await this.step(`Scroll to ${heading}`, async () => {
      await target.evaluate((el, inner) => {
        const bar = Math.max(
          0,
          ...[...document.querySelectorAll('[role=banner]')]
            .filter((b) => ['fixed', 'sticky'].includes(getComputedStyle(b).position))
            .map((b) => b.getBoundingClientRect().bottom),
        );
        // inner: the page scrolls inside the app's main area on desktop, not the window.
        let box: HTMLElement | null = inner ? el.parentElement : null;
        while (box && !(/(auto|scroll)/.test(getComputedStyle(box).overflowY) && box.scrollHeight > box.clientHeight)) box = box.parentElement;
        if (box) box.scrollTo({ top: box.scrollTop + el.getBoundingClientRect().top - Math.max(bar, box.getBoundingClientRect().top) - 16, behavior: 'instant' });
        else window.scrollTo({ top: window.scrollY + el.getBoundingClientRect().top - bar - 16, behavior: 'instant' });
      }, !!opts.inner);
      await this.page.waitForTimeout(200);
    });
  }

  /** Type into a field by its exact label. Caption: "Enter <label>". */
  async fill(label: string, value: string, within: Page | Locator = this.page): Promise<void> {
    const field = within.getByLabel(label, { exact: true });
    await expect(field).toBeVisible();
    await this.step(`Enter ${label}`, () => (this.on ? field.pressSequentially(value, { delay: 60 }) : field.fill(value)));
  }

  /** Tick a checkbox by its exact label. Caption: "Tap <label>" / "Click <label>". */
  async tick(label: string, within: Page | Locator = this.page): Promise<void> {
    const box = within.getByRole('checkbox', { name: label, exact: false });
    const text = within.locator('label').filter({ hasText: label }).first();
    await expect(box).toBeVisible();
    await this.step(`${this.phone ? 'Tap' : 'Click'} ${label}`, () => text.click({ position: { x: 4, y: 8 } }));
    await expect(box).toBeChecked();
  }

  /** Press the file button by its exact name and give the page a file made in memory. */
  async give(name: string, file: { name: string; mimeType: string; buffer: Buffer }, within: Page | Locator = this.page): Promise<void> {
    const button = within.getByText(name, { exact: true });
    await expect(button).toBeVisible();
    await this.step(`${this.phone ? 'Tap' : 'Click'} ${name}`, async () => {
      const chooser = this.page.waitForEvent('filechooser');
      await button.click();
      await (await chooser).setFiles(file);
    });
  }

  /** Pick an option of a native select, by the field's exact label and the option's label. Caption: "Choose <label>". */
  async choose(label: string, option: string, within: Page | Locator = this.page): Promise<void> {
    const field = within.getByLabel(label, { exact: true });
    await expect(field).toBeVisible();
    await this.step(`Choose ${label}`, () => field.selectOption({ label: option }));
  }

  /** Choose a tab by its exact name. Caption: "Tap <name>" / "Click <name>" (NH-288). */
  async tab(name: string, within: Page | Locator = this.page): Promise<void> {
    const tab = within.getByRole('tab', { name, exact: true });
    await expect(tab).toBeVisible();
    await this.step(`${this.phone ? 'Tap' : 'Click'} ${name}`, () => tab.click());
    await expect(tab).toHaveAttribute('aria-selected', 'true');
  }

  /** Choose a radio button by its exact name. Caption: "Tap <name>" / "Click <name>" (NH-288). */
  async radio(name: string, within: Page | Locator = this.page): Promise<void> {
    const radio = within.getByRole('radio', { name, exact: true });
    await expect(radio).toBeVisible();
    await this.step(`${this.phone ? 'Tap' : 'Click'} ${name}`, () => radio.check());
  }

  /** Choose people in a list that opens from a field, by the field's exact label and each option's exact name, then close it. Caption: "Choose <label>" (NH-288). */
  async pickFromList(label: string, options: readonly string[], within: Page | Locator = this.page): Promise<void> {
    const field = within.getByLabel(label, { exact: true });
    await expect(field).toBeVisible();
    await this.step(`Choose ${label}`, async () => {
      await field.click();
      for (const o of options) await this.page.getByRole('listbox').getByRole('option', { name: o, exact: true }).click();
      await field.click();
      await expect(this.page.getByRole('listbox')).toHaveCount(0);
    });
  }

  /** Choose an item of an open menu by its exact name. Caption: "Tap <name>" / "Click <name>" (NH-290). */
  async menuItem(name: string, within: Page | Locator = this.page): Promise<void> {
    const item = within.getByRole('menuitem', { name, exact: true });
    await expect(item).toBeVisible();
    await this.step(`${this.phone ? 'Tap' : 'Click'} ${name}`, () => item.click());
  }

  /** Save a help picture as help/media/<desktop|phone>/<name>.png (help mode only). */
  async shot(name: string): Promise<void> {
    if (!NAME.test(name)) throw new Error(`help.shot: "${name}" must be lower-case words with - and /`);
    if (!this.on) return;
    await this.hideCaption();
    await this.page.waitForLoadState('networkidle');
    // Every web font the text uses is loaded and painted, so retakes draw the same letters.
    await settleFonts(this.page);
    const path = join(MEDIA, this.info.project.name, `${name}.png`);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, await this.steadyScreenshot(name));
  }

  /**
   * A screenshot of a page that has stopped changing: take one, take another 150 ms later, and
   * keep going until two in a row are byte for byte the same (at most 6 more). A picture taken
   * mid-change (a row arriving, a menu sliding, a hover easing) differs between help runs and
   * made the "same pictures every time" checks flaky. If the page never settles the last picture
   * is used and the name is logged, so nothing fails that did not fail before.
   */
  private async steadyScreenshot(name: string): Promise<Buffer> {
    const take = () => this.page.screenshot({ animations: 'disabled', caret: 'hide' });
    let previous = await take();
    for (let i = 0; i < 6; i++) {
      await this.page.waitForTimeout(150);
      const next = await take();
      if (next.equals(previous)) return next;
      previous = next;
    }
    console.warn(`[help] ${name}: the page was still changing after 7 pictures, using the last one`);
    return previous;
  }

  /** Name this journey's walkthrough video (defaults to the test title). */
  video(name: string): void {
    if (!NAME.test(name)) throw new Error(`help.video: "${name}" must be lower-case words with - and /`);
    this.videoName = name;
  }

  /** This journey keeps no video: it has no steps to show (INT-UI-04.3). Default unchanged. */
  noVideo(): void {
    this.keepNoVideo = true;
  }

  /** Called after the test: keep the video from the first step onwards. */
  async saveVideo(): Promise<void> {
    const video = this.page.video();
    if (!this.on || this.keepNoVideo || !video || this.info.status !== 'passed') return;
    const name = this.videoName ?? slug(this.info.title);
    await this.page.close();
    const raw = await video.path();
    const out = join(MEDIA, this.info.project.name, `${name}.webm`);
    mkdirSync(dirname(out), { recursive: true });
    // Start on the page, not the blank tab or loading screen.
    const skip = Math.max(0, ((this.firstStepAt ?? this.startedAt) - this.startedAt) / 1000 - 0.3);
    if (hasFfmpeg()) {
      rmSync(out, { force: true });
      execFileSync('ffmpeg', ['-loglevel', 'error', '-ss', skip.toFixed(2), '-i', raw, '-c:v', 'libvpx-vp9', '-crf', '40', '-b:v', '0', '-an', out]);
    } else {
      await video.saveAs(out);
      console.warn(`[help] ffmpeg not found: ${name}.webm keeps its first ${skip.toFixed(1)} s of loading`);
    }
  }

  private async showCaption(text: string): Promise<void> {
    await this.page.evaluate((t) => {
      let el = document.getElementById('__help_caption');
      if (!el) {
        el = document.createElement('div');
        el.id = '__help_caption';
        el.setAttribute('aria-hidden', 'true');
        Object.assign(el.style, {
          position: 'fixed', left: '50%', bottom: '24px', transform: 'translateX(-50%)', zIndex: '2147483647',
          maxWidth: 'calc(100vw - 32px)', padding: '10px 16px', borderRadius: '8px', pointerEvents: 'none',
          background: 'rgba(20, 20, 24, 0.88)', color: '#fff', font: '600 16px/1.35 system-ui, sans-serif', textAlign: 'center',
        });
        document.body.appendChild(el);
      }
      el.textContent = t;
      el.style.display = 'block';
    }, text);
    await this.page.waitForTimeout(CAPTION_MS);
  }

  private async hideCaption(): Promise<void> {
    await this.page.evaluate(() => {
      const el = document.getElementById('__help_caption');
      if (el) el.style.display = 'none';
    });
  }
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
let ffmpeg: boolean | undefined;
const hasFfmpeg = () => (ffmpeg ??= (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })());

export const test = base.extend<{ help: Help }>({
  help: async ({ page }, use, testInfo) => {
    if (HELP) await page.clock.setFixedTime(HELP_TODAY);
    if (HELP) {
      await page.route(
        (u) => u.hostname === 'fonts.googleapis.com' && u.pathname === '/css2',
        async (r) => r.fulfill({ response: await r.fetch({ headers: { ...r.request().headers(), 'user-agent': STATIC_FONTS_BROWSER } }) }),
      );
    }
    // MOD-02: the app asks which modules the company has. A page route answers before the journeys' own catch-all.
    await page.route((u) => /\/v1\/company\/modules$/.test(u.pathname), (r) => r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'content-type': 'application/json' }, body: JSON.stringify({ modules: ['onboarding'] }) }));
    // NH-388 (practice): the signed-in frames ask the company's name. Answered like the modules read.
    await page.route((u) => /\/v1\/company$/.test(u.pathname), (r) => r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'content-type': 'application/json' }, body: JSON.stringify({ name: HELP_COMPANY.shortName, paused: false }) }));
    const help = new Help(page, testInfo, Date.now());
    await use(help);
    await help.saveVideo();
  },
});

export { expect };
