import { spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { ChatFake } from './support/chat-01/chat-fake';
import { DocumentsFake } from './support/documents-fake';
import { EmployeesFake } from './support/employees-fake';
import { ON_DEV, expect, test as base, type Login, type SignInPage } from './support/fixtures';

/**
 * NH-340 · Take the internal "pepla" names out of everything the public build ships.
 * Spec: /mnt/project-files/onboarding-cards/nh-340/NH-340-spec.md (AC-1 to AC-7). Notes: cards/nh-340.md.
 *
 * In this file: AC-3 (the app sends and draws `agent`), AC-4 (no "Specs" link on the gallery), AC-5 (no "pepla" in the production
 * output), AC-6 (the public name check catches it in every text file). AC-1 and AC-2 are judged by the build review and by the existing
 * sync checks (SITE-01 AC-5, ang-01); AC-7 is the ref move in the 14 pinned files of this same commit.
 * No backend: the signed-in panel uses the CHAT-01 stand-ins. Nothing here calls an AI service. Screen tests run at 1280 and 390 wide;
 * the build tests run once, in desktop-1280.
 */

type Fixtures = { chat: ChatFake | null; docs: DocumentsFake | null; list: EmployeesFake | null };

const test = base.extend<Fixtures>({
  chat: [
    async ({ context, baseURL }, use) => {
      if (ON_DEV) return use(null);
      const fake = new ChatFake(new URL(baseURL!).origin);
      await fake.install(context);
      await use(fake);
    },
    { auto: true },
  ],
  docs: [
    async ({ context, baseURL }, use) => {
      if (ON_DEV) return use(null);
      const fake = new DocumentsFake(new URL(baseURL!).origin);
      await fake.install(context);
      await use(fake);
    },
    { auto: true },
  ],
  list: [
    async ({ context, baseURL }, use) => {
      if (ON_DEV) return use(null);
      const fake = new EmployeesFake(new URL(baseURL!).origin);
      await fake.install(context);
      await use(fake);
    },
    { auto: true },
  ],
});

const PEPLA_WEB = join(__dirname, '..', '..');
const BROWSER_OUT = join(PEPLA_WEB, 'dist', 'pepla-web', 'browser');
const SCRIPT = join(PEPLA_WEB, 'scripts', 'verify-public-names.mjs');
const WORD = /pepla/i;
/** align-self at the start or the end of the row: Chromium may give back flex-start as flow-start. */
const START = ['flex-start', 'flow-start', 'start'];
const END = ['flex-end', 'flow-end', 'end'];

const noBackendOnly = () => test.skip(ON_DEV, 'NH-340 is judged in the no-backend run only: nothing in this card runs on pepla-dev.');
const once = (why: string) => test.skip(test.info().project.name !== 'desktop-1280', `Runs once, in desktop-1280: ${why}`);

// ---------------------------------------------------------------- helpers

const GALLERY = '/dev/design-system';
const PARITY = '/dev/parity';
const GALLERY_HELLO = 'Hi. This is a preview: I answer with a fixed line and change nothing.';
const GALLERY_REPLY = 'In the app I would answer here. In this preview I only show how the panel behaves.';
const GREETING_END = 'Pick a question or ask me.';
const ERROR_WORDS = 'I could not answer that. Try again in a few minutes.';

const log = (scope: Page | Locator): Locator => scope.getByRole('log', { name: 'Conversation with Batsi' });
const composer = (scope: Page | Locator): Locator => scope.getByRole('form', { name: 'Message Batsi' }).locator('textarea');
const sendButton = (scope: Page | Locator): Locator => scope.getByRole('button', { name: 'Send', exact: true });
/** The message element (`.pp-agent-panel__message`) that holds this text. */
const messageWith = (scope: Locator, text: string | RegExp): Locator => scope.locator('.pp-agent-panel__message').filter({ hasText: text }).last();

type Drawn = { classes: string[]; alignSelf: string; border: string; borderStyle: string; background: string; raised: string };

/** How a message element is drawn: its classes, its align-self, and its bubble's border and background next to the raised surface colour. */
async function drawn(message: Locator): Promise<Drawn> {
  return message.evaluate((el) => {
    const bubble = el.querySelector('.pp-agent-panel__bubble') as HTMLElement | null;
    const probe = document.createElement('div');
    probe.style.background = 'var(--elevation-surface-raised)';
    el.appendChild(probe);
    const raised = getComputedStyle(probe).backgroundColor;
    probe.remove();
    const b = bubble ? getComputedStyle(bubble) : undefined;
    return {
      classes: [...el.classList],
      alignSelf: getComputedStyle(el).alignSelf,
      border: b?.borderTopWidth ?? '',
      borderStyle: b?.borderTopStyle ?? '',
      background: b?.backgroundColor ?? '',
      raised,
    };
  });
}

/** Batsi's message: the `--agent` class, at the start of the row, in a bordered bubble on the raised surface. */
async function expectAgentMessage(message: Locator, what: string): Promise<void> {
  await expect(message, `${what} is on screen`).toBeVisible();
  const d = await drawn(message);
  expect(d.classes, `${what}: the message element has the class pp-agent-panel__message--agent`).toContain('pp-agent-panel__message--agent');
  expect(d.classes.filter((c) => WORD.test(c)), `${what}: no class with "pepla"`).toEqual([]);
  expect(START, `${what}: drawn at the start of the row (align-self is ${d.alignSelf})`).toContain(d.alignSelf);
  expect(d.border, `${what}: its bubble has a 1px border`).toBe('1px');
  expect(d.borderStyle, `${what}: the border is solid`).toBe('solid');
  expect(d.raised, 'the raised surface colour resolves to a colour').not.toBe('rgba(0, 0, 0, 0)');
  expect(d.background, `${what}: its bubble is on the raised surface`).toBe(d.raised);
}

/** The "Try again" row: the `--agent` class, at the start of the row. */
async function expectAgentRow(message: Locator, what: string): Promise<void> {
  await expect(message, `${what} is on screen`).toBeVisible();
  const d = await drawn(message);
  expect(d.classes, `${what}: the message element has the class pp-agent-panel__message--agent`).toContain('pp-agent-panel__message--agent');
  expect(d.classes.filter((c) => WORD.test(c)), `${what}: no class with "pepla"`).toEqual([]);
  expect(START, `${what}: drawn at the start of the row (align-self is ${d.alignSelf})`).toContain(d.alignSelf);
}

async function expectPersonMessage(message: Locator, what: string): Promise<void> {
  await expect(message, `${what} is on screen`).toBeVisible();
  const d = await drawn(message);
  expect(d.classes, `${what}: the message element has the class pp-agent-panel__message--person`).toContain('pp-agent-panel__message--person');
  expect(END, `${what}: drawn at the end of the row (align-self is ${d.alignSelf})`).toContain(d.alignSelf);
}

/** Every element under `root` (the whole page when absent) whose attribute name or value holds "pepla", any case. */
async function peplaAttributes(page: Page, root?: Locator): Promise<string[]> {
  const scan = (el: Element) => {
    const out: string[] = [];
    for (const e of [el, ...el.querySelectorAll('*')]) {
      for (const a of [...e.attributes]) {
        if (/pepla/i.test(a.name) || /pepla/i.test(a.value)) out.push(`<${e.tagName.toLowerCase()} ${a.name}="${a.value.slice(0, 120)}">`);
      }
    }
    return out;
  };
  return root ? root.evaluate(scan) : page.locator('html').evaluate(scan);
}

async function openGallery(page: Page): Promise<void> {
  await page.goto(GALLERY);
  await page.locator('section').first().waitFor();
  await page.waitForLoadState('networkidle');
}

async function enter(page: Page, signIn: SignInPage, hr: Login): Promise<void> {
  await signIn.open();
  await signIn.signInAs(hr);
  await expect(page).toHaveURL(/\/hr$/);
  await expect(page.locator('main h1').first()).toBeVisible();
}

// ---------------------------------------------------------------- the production build (built once per run)

type Built = { dir: string; log: string; code: number | null };
let built: Built | undefined;
/** `ng build` in production (the default configuration), without npm's pre and post scripts, so AC-5 judges the output itself. */
function productionBuild(): Built {
  if (built) return built;
  rmSync(join(PEPLA_WEB, 'dist', 'pepla-web'), { recursive: true, force: true });
  const r = spawnSync('npx', ['ng', 'build', '--configuration', 'production'], {
    cwd: PEPLA_WEB, encoding: 'utf8', timeout: 15 * 60_000, maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1', NG_CLI_ANALYTICS: 'false' },
  });
  built = { dir: BROWSER_OUT, log: `${r.stdout ?? ''}${r.stderr ?? ''}`, code: r.status };
  return built;
}

type Entry = { rel: string; path: string; dir: boolean };
function walk(root: string): Entry[] {
  const out: Entry[] = [];
  const visit = (d: string) => {
    for (const name of readdirSync(d).sort()) {
      const path = join(d, name);
      const dir = statSync(path).isDirectory();
      out.push({ rel: relative(root, path).split(sep).join('/'), path, dir });
      if (dir) visit(path);
    }
  };
  visit(root);
  return out;
}

function run(cmd: string, args: string[]): { code: number | null; out: string } {
  const r = spawnSync(cmd, args, { cwd: PEPLA_WEB, encoding: 'utf8', timeout: 5 * 60_000, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' } });
  return { code: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

// ================================================================ AC-3

test.describe('NH-340 AC-3 The app sends and draws the new name', () => {
  test.beforeEach(() => noBackendOnly());

  test('AC-3 /dev/design-system, Ask Batsi: the preview reply is --agent (start of the row, bordered bubble on the raised surface); a sent line is --person (end of the row); the canned answer is --agent; no "pepla" in any class or attribute', async ({ page }) => {
    await openGallery(page);
    await page.getByRole('button', { name: 'Ask Batsi', exact: true }).click();
    const conversation = log(page);
    await expect(conversation).toBeVisible();
    await expectAgentMessage(messageWith(conversation, GALLERY_HELLO), 'the preview reply');

    await composer(page).fill('Who starts on Monday?');
    await sendButton(page).click();
    await expectPersonMessage(messageWith(conversation, 'Who starts on Monday?'), 'the line just sent');
    await expect(conversation.getByText(GALLERY_REPLY), 'the canned answer arrives').toBeVisible({ timeout: 10_000 });
    await expectAgentMessage(messageWith(conversation, GALLERY_REPLY), 'the canned answer');

    expect(await peplaAttributes(page), 'no element on /dev/design-system has "pepla" in an attribute name or value (class, href, anything)').toEqual([]);
  });

  test('AC-3 /dev/parity: every Batsi message of the panel examples is --agent at the start of the row, and no element has "pepla" in a class', async ({ page }) => {
    await page.goto(PARITY);
    await page.locator('section').first().waitFor();
    await page.waitForLoadState('networkidle');
    const hellos = [
      'Hi Tariro. Two things left before your first day',
      'Hi Thandeka. Choose a task, or ask me anything about onboarding.',
    ];
    for (const h of hellos) {
      const m = page.locator('.pp-agent-panel__message').filter({ hasText: h }).first();
      await m.scrollIntoViewIfNeeded();
      await expectAgentMessage(m, `the parity example "${h.slice(0, 30)}..."`);
    }
    const leftOver = await page.locator('html').evaluate((root) =>
      [...root.querySelectorAll('*')].filter((e) => /pepla/i.test(e.getAttribute('class') ?? '')).map((e) => `<${e.tagName.toLowerCase()} class="${e.getAttribute('class')}">`));
    expect(leftOver, 'no element on /dev/parity has "pepla" in its class').toEqual([]);
    const unstyled = await page.locator('.pp-agent-panel__message').evaluateAll((els) =>
      els.filter((e) => !/pp-agent-panel__message--(agent|person|proposal)\b/.test(e.className)).map((e) => e.className));
    expect(unstyled, 'every panel message on /dev/parity is agent, person or proposal').toEqual([]);
    expect(await page.locator('.pp-agent-panel__message--agent').count(), '/dev/parity draws Batsi messages with --agent').toBeGreaterThanOrEqual(3);
  });

  test('AC-3 The signed-in Ask Batsi panel: the greeting, an answer and the "Try again" row are --agent at the start of the row, the question --person; no "pepla" in the panel', async ({ page, signIn, hr, chat }) => {
    await enter(page, signIn, hr);
    await page.getByRole('button', { name: /^Ask Batsi/ }).click();
    const panel = page.getByRole('dialog', { name: 'Ask Batsi', exact: true }); // NH-387 moved the panel title to "Ask Batsi" (W-1)
    await expect(panel).toBeVisible();
    const conversation = log(panel);
    await expectAgentMessage(messageWith(conversation, GREETING_END), 'Batsi\'s greeting');

    chat!.reply = () => ({ message: 'Nobody is on leave this week.' });
    await composer(panel).fill('Who is on leave this week?');
    await sendButton(panel).click();
    await expectPersonMessage(messageWith(conversation, 'Who is on leave this week?'), 'the question');
    await expectAgentMessage(messageWith(conversation, 'Nobody is on leave this week.'), 'Batsi\'s answer');

    chat!.mode = 'failed';
    await composer(panel).fill('And next week?');
    await sendButton(panel).click();
    await expect(conversation.getByText(ERROR_WORDS, { exact: true }), 'the failed answer shows the error words').toBeVisible();
    await expectAgentMessage(messageWith(conversation, ERROR_WORDS), 'the error message');
    const retry = conversation.getByRole('button', { name: 'Try again', exact: true });
    await expect(retry).toBeVisible();
    await expectAgentRow(conversation.locator('.pp-agent-panel__message').filter({ has: page.getByRole('button', { name: 'Try again', exact: true }) }), 'the "Try again" row');

    expect(await peplaAttributes(page, panel), 'no element in the panel has "pepla" in an attribute').toEqual([]);
  });
});

// ================================================================ AC-4

test.describe('NH-340 AC-4 The gallery has no "Specs" link', () => {
  test.beforeEach(() => noBackendOnly());

  test('AC-4 /dev/design-system: no link or button whose href holds "pepla", no "Specs" control, still at least 12 sections', async ({ page }) => {
    await openGallery(page);
    const hrefs = await page.locator('[href]').evaluateAll((els) => els.map((e) => e.getAttribute('href') ?? '').filter((h) => /pepla/i.test(h)));
    expect(hrefs, 'no href on the page holds "pepla"').toEqual([]);
    await expect(page.getByRole('link', { name: /specs/i }), 'no "Specs" link').toHaveCount(0);
    await expect(page.getByRole('button', { name: /specs/i }), 'no "Specs" button').toHaveCount(0);
    expect(await page.locator('section').count(), '/dev/design-system still shows its sections').toBeGreaterThanOrEqual(12);
  });
});

// ================================================================ AC-5 and AC-6

test.describe('NH-340 AC-5 and AC-6 The production output', () => {
  test.beforeEach(() => noBackendOnly());

  test('AC-5 No file or folder name and no file content (every file read as text) in the production output holds "pepla", any case', async () => {
    once('it builds the app; the output does not depend on the window width.');
    test.setTimeout(20 * 60_000);
    const b = productionBuild();
    expect(b.code, `the production build passes:\n${b.log.slice(-3000)}`).toBe(0);
    expect(existsSync(join(b.dir, 'index.html')), 'the production output has index.html').toBe(true);
    const all = walk(b.dir);
    const files = all.filter((e) => !e.dir);
    test.info().annotations.push({ type: 'files read', description: String(files.length) });
    console.log(`NH-340 AC-5: read ${files.length} files under dist/pepla-web/browser`);
    expect(files.length, 'files read').toBeGreaterThan(0);
    const names = all.filter((e) => WORD.test(e.rel.split('/').pop()!)).map((e) => `${e.dir ? 'folder' : 'file'} name ${e.rel}`);
    const inside: string[] = [];
    for (const f of files) {
      const text = readFileSync(f.path).toString('latin1');
      const hits = text.match(/.{0,40}pepla.{0,40}/gi);
      if (hits) inside.push(`${f.rel} (${hits.length}): ${hits.slice(0, 3).join(' | ')}`);
    }
    expect(names, 'no file or folder name holds "pepla"').toEqual([]);
    expect(inside, `no file in the output holds "pepla" (${files.length} files read)`).toEqual([]);
  });

  test('AC-6 verify-public-names on copies of the real build: the clean copy passes and says how many files it read; "pepla" in a stylesheet, a script chunk, a .json and a .txt file each fail naming the file and the text; npm run test:design passes', async () => {
    once('it builds the app; the output does not depend on the window width.');
    test.setTimeout(20 * 60_000);
    expect(existsSync(SCRIPT), 'scripts/verify-public-names.mjs exists').toBe(true);
    const b = productionBuild();
    expect(b.code, `the production build passes:\n${b.log.slice(-3000)}`).toBe(0);

    const work = mkdtempSync(join(tmpdir(), 'nh-340-ac6-'));
    try {
      const copy = (name: string) => {
        const dir = join(work, name);
        cpSync(b.dir, dir, { recursive: true });
        return dir;
      };
      const clean = copy('clean');
      const ok = run('node', [SCRIPT, clean]);
      expect(ok.code, `the clean copy of the real build passes:\n${ok.out.slice(-2000)}`).toBe(0);
      expect(ok.out, 'it says how many files it read').toMatch(/\b[1-9]\d*\s+(?:\w+\s+)?files?\b/i);

      const top = readdirSync(clean);
      const styles = top.find((n) => /^styles-.*\.css$/.test(n));
      const chunk = top.find((n) => /^chunk-.*\.js$/.test(n));
      expect(styles, 'the build has a styles-*.css file').toBeTruthy();
      expect(chunk, 'the build has a chunk-*.js file').toBeTruthy();
      const plants: Array<{ name: string; file: string; text: string; plant: (dir: string) => void }> = [
        { name: 'a class in the stylesheet', file: styles!, text: '.pp-x--pepla', plant: (d) => appendFileSync(join(d, styles!), '\n.pp-x--pepla{}\n') },
        { name: 'a sender in a script chunk', file: chunk!, text: 'from:"pepla"', plant: (d) => appendFileSync(join(d, chunk!), '\nvar nh340={from:"pepla"};\n') },
        { name: '"PEPLA" in a .json file', file: 'nh-340-planted.json', text: 'PEPLA', plant: (d) => writeFileSync(join(d, 'nh-340-planted.json'), '{"name":"PEPLA"}\n') },
        { name: 'pepla in a .txt file', file: 'nh-340-planted.txt', text: 'pepla', plant: (d) => writeFileSync(join(d, 'nh-340-planted.txt'), 'made by pepla\n') },
      ];
      for (const p of plants) {
        const dir = copy(p.name.replace(/[^a-z]+/gi, '-'));
        p.plant(dir);
        const r = run('node', [SCRIPT, dir]);
        expect(r.code, `${p.name}: exits 1\n${r.out.slice(-2000)}`).toBe(1);
        expect(r.out, `${p.name}: names the file`).toContain(p.file);
        expect(r.out, `${p.name}: names the text`).toContain(p.text);
      }
    } finally {
      rmSync(work, { recursive: true, force: true });
    }

    const unit = run('npm', ['run', 'test:design']);
    expect(unit.code, `npm run test:design passes:\n${unit.out.slice(-3000)}`).toBe(0);
  });
});
