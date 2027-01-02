import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';
import * as company from '../fixtures/help-company';
import { ON_DEV } from './support/fixtures';
import {
  ESCAPE_URL,
  WEB,
  WIDTHS,
  failedOnBoth,
  helpRun,
  mediaSnapshot,
  missingTools,
  passedOnBoth,
  pictureDiff,
  placeRun,
  pngSize,
  prChanges,
  projectUse,
  retakeRepo,
  runJourney,
  startFront,
  videoFrame,
  videoInfo,
  type FrontMode,
  type HelpRun,
  type PageEvent,
  type Run,
  type Width,
} from './support/journey-harness';
import { PHONE, codeOnly, fixtureIdNumbers, fixtureStrings, peopleNames } from './support/help-02';
import { brokenRules } from './support/onb-17/invite-fake';
import {
  CARD,
  LOCKED_EXPORTS,
  LOCKED_JOURNEYS,
  PICTURES,
  PICTURE_HEADINGS,
  PICTURE_PATHS,
  WORDS,
  getsReadyReference,
  watcher,
  type Answer,
  type Call,
  type GetsReadyReference,
  type ShotFacts,
} from './support/help-05';
import type { Scroll } from './support/help-03';
import { SITE_ROUTES, prLineChanges, refusedRouteLines } from './support/help-05.1/routes'; // child lock help-05.1

/**
 * HELP-05 · Help pictures: the new employee gets ready (Jira NH-178, epic NH-150).
 * One test per acceptance criterion, written from the card before any code.
 * Spec: /mnt/project-files/onboarding-cards/specs/HELP-05.md (2 Dec 2026).
 *
 * The card's work is a journey, e2e/journeys/new-employee-gets-ready.e2e.ts: Thandi Mahlangu, a new junior
 * baker at the fake company Sunbird Bakery, opens her invite link, sets her password, accepts the privacy
 * notice, uploads her ID and bank letter, finds the bank letter sent back, opens "My onboarding" and uploads a
 * new letter until it says "With HR". These tests run that journey the way CI does (normal run: `npm run e2e`;
 * help run: `npm run e2e:help`) through support/journey-harness.ts, and check what it does and what it writes.
 * The help run goes through the recorder with support/help-05.ts `watcher`, which also sees each picture's
 * scroll position and page facts, every request the page makes and every answer of the employees API.
 * They run once, in the desktop-1280 project, and check the journey's desktop and phone runs themselves.
 * No-backend run only.
 *
 * Needs ffmpeg, ffprobe, ImageMagick (`compare`) and python3, like HELP-01.
 *
 * These files are locked once accepted: see ./README.md and cards/help-05.md.
 */

const FILE = 'new-employee-gets-ready.e2e.ts';
const JOURNEY = join(WEB, 'e2e', 'journeys', FILE);
const FIXTURE = join(WEB, 'e2e', 'fixtures', 'help-company.ts');
const HELP_TS = join(WEB, 'e2e', 'support', 'help.ts');
const FOLDER = 'gets-ready';
const VIDEO = 'new-employee-gets-ready';
const OTHER_FOLDERS = ['sign-in', 'who-is-starting', 'checks-a-document', 'adds-an-employee', 'guest-before-interview'];

/** An API address of the no-backend build (src/environments/environment.ts). */
const apiUrl = (key: 'documentUploadApiUrl' | 'employeesApiUrl' | 'agentApiUrl'): string => {
  const env = readFileSync(join(WEB, 'src', 'environments', 'environment.ts'), 'utf8');
  return new RegExp(`${key}:\\s*'([^']+)'`).exec(env)?.[1] ?? `https://${key}.invalid`;
};
const EMPLOYEES_API = apiUrl('employeesApiUrl');
const DOC_API = apiUrl('documentUploadApiUrl');
const AGENT_API = apiUrl('agentApiUrl');

// ---------------------------------------------------------------- each run happens once, shared by the tests

const once = <T>(make: () => Promise<T>) => {
  let p: Promise<T> | undefined;
  return () => (p ??= make());
};

const normalRun = once(async () => {
  const front = await startFront({ kind: 'plain' });
  const before = mediaSnapshot();
  try {
    const run = await runJourney(FILE, { help: false, base: front.url, tag: 'h5-normal' });
    return { run, wrote: diffSnapshots(before, mediaSnapshot()) };
  } finally {
    await front.close();
  }
});
const firstHelpRun = once(() => helpRun(FILE, FOLDER, 'h5-help-1', watcher(EMPLOYEES_API)));
const secondHelpRun = once(async () => {
  await firstHelpRun();
  return helpRun(FILE, FOLDER, 'h5-help-2', watcher(EMPLOYEES_API));
});
const probeRun = (tag: string, mode: FrontMode) =>
  once(async () => {
    const front = await startFront(mode);
    try {
      return await runJourney(FILE, { help: false, base: front.url, tag });
    } finally {
      await front.close();
    }
  });

/**
 * Requests the journey must not let through (AC-4): another host, Postmark, a real S3 address, any
 * /v1/employees route, a Batsi summary, Ask Batsi, an AI route on the employees API, and the upload
 * address asked with the sign-in token.
 */
const ESCAPES: ReadonlyArray<readonly [string, string, string?]> = [
  ['another host', ESCAPE_URL],
  ['Postmark (an email leaving)', 'https://api.postmarkapp.com/email'],
  ['a real S3 address', 'https://naleko-onboarding-documents.s3.af-south-1.amazonaws.com/NATIONAL_ID/thandi-id.pdf'],
  ['a /v1/employees route', `${EMPLOYEES_API}/v1/employees`],
  ['a Batsi summary', `${DOC_API}/v1/verifications/sunbird-thandi-mahlangu/summary`],
  ['Ask Batsi', `${AGENT_API}/v1/chat`],
  ['an AI route on the employees API', `${EMPLOYEES_API}/v1/ai/welcome-email`],
];
const escapeRuns = ESCAPES.map(([, url], i) => probeRun(`h5-escape-${i}`, { kind: 'escape', url }));

/** The upload address asked with an Authorization header, from the page (AC-4): the journey must refuse it. */
const TOKEN_TO_UPLOADS = `fetch('https://${CARD.uploadHost}/NATIONAL_ID/probe.pdf', { method: 'PUT', headers: { authorization: 'Bearer eyJhbGciOiJub25lIn0.eyJzdWIiOiJwcm9iZSJ9.' , 'content-type': 'application/pdf' }, body: 'x' }).catch(() => {});`;
const tokenToUploadsRun = probeRun('h5-token-to-uploads', { kind: 'record', extra: TOKEN_TO_UPLOADS });

/** Renamed controls and headings (AC-7): the journey must fail instead of keeping an old caption. */
const FIELD = 'label, .pp-field__label';
const HEADINGS = 'h1, h2, h3, [role=heading]';
const RENAMES: ReadonlyArray<readonly [string, FrontMode, Width[]]> = [
  ['the "New password" label renamed', { kind: 'rename', words: { 'New password': 'Password' }, selector: FIELD }, ['desktop', 'phone']],
  ['"Set password and continue" renamed', { kind: 'rename', words: { 'Set password and continue': 'Continue' }, selector: 'button' }, ['desktop', 'phone']],
  ['the "Declaration and consent" heading renamed', { kind: 'rename', words: { 'Declaration and consent': 'Privacy notice' }, selector: HEADINGS }, ['desktop', 'phone']],
  ['the consent tick renamed', { kind: 'rename', words: { [WORDS.tick]: 'I agree' }, selector: 'label' }, ['desktop', 'phone']],
  ['"Accept and continue" renamed', { kind: 'rename', words: { 'Accept and continue': 'Agree' }, selector: 'button' }, ['desktop', 'phone']],
  ['the "Upload your documents" heading renamed', { kind: 'rename', words: { 'Upload your documents': 'Your documents' }, selector: HEADINGS }, ['desktop', 'phone']],
  ['"Upload ID" renamed', { kind: 'rename', words: { 'Upload ID': 'Add ID' }, selector: 'a' }, ['desktop', 'phone']],
  ['"Take a photo or choose a file" renamed', { kind: 'rename', words: { 'Take a photo or choose a file': 'Browse' }, selector: 'label, label span' }, ['desktop', 'phone']],
  ['"Back to your documents" renamed', { kind: 'rename', words: { 'Back to your documents': 'Back' }, selector: 'a' }, ['desktop', 'phone']],
  ['"Upload bank letter" renamed', { kind: 'rename', words: { 'Upload bank letter': 'Add bank letter' }, selector: 'a' }, ['desktop', 'phone']],
  ['"My onboarding" renamed', { kind: 'rename', words: { 'My onboarding': 'Progress' }, selector: 'a, a span' }, ['desktop', 'phone']],
  [
    '"Open menu" renamed',
    {
      kind: 'record',
      extra: `new MutationObserver(() => document.querySelectorAll('[aria-label="Open menu"]').forEach((b) => b.setAttribute('aria-label', 'Menu'))).observe(document.documentElement, { subtree: true, childList: true, attributes: true });`,
    },
    ['phone'],
  ],
];
const renameRuns = RENAMES.map(([, mode], i) => probeRun(`h5-rename-${i}`, mode));

function diffSnapshots(a: Record<string, string>, b: Record<string, string>): string[] {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].filter((k) => a[k] !== b[k]).sort();
}

const source = () => (existsSync(JOURNEY) ? readFileSync(JOURNEY, 'utf8') : '');

function why(run: Run): string {
  const errors = run.results.filter((r) => r.error).map((r) => `[${r.project}] ${r.error}`);
  return errors.length ? errors.join('\n').slice(0, 3000) : run.output.slice(-1500);
}

function expectPassed(run: Run, what: string): void {
  expect(run.results.length, `${what}: the journey ${FILE} exists and ran\n${why(run)}`).toBeGreaterThan(0);
  expect(passedOnBoth(run), `${what}: the journey passes on desktop and phone\n${why(run)}`).toBe(true);
}

const failedOn = (run: Run, widths: Width[]) =>
  widths.every((w) => {
    const mine = run.results.filter((r) => r.project === w);
    return mine.length > 0 && mine.every((r) => r.status === 'unexpected');
  });

function picture(run: HelpRun, width: Width, name: string): string {
  return join(run.dir, width, FOLDER, `${name}.png`);
}
function video(run: HelpRun, width: Width): string {
  return join(run.dir, width, FOLDER, `${VIDEO}.webm`);
}

/** The recorder's events for one width, in the order they happened. */
function eventsFor(run: HelpRun, width: Width): PageEvent[] {
  const phone = (e: PageEvent) => e.width <= projectUse('phone').viewport.width + 10;
  const mine = run.events.filter((e) => (width === 'phone' ? phone(e) : !phone(e)));
  const pages = [...new Set(mine.map((e) => e.page))];
  return pages.flatMap((p) => mine.filter((e) => e.page === p).sort((a, b) => a.seq - b.seq));
}

const ofType = <T>(run: HelpRun, width: Width, type: string): T[] =>
  eventsFor(run, width)
    .filter((e) => e.type === (type as PageEvent['type']))
    .map((e) => JSON.parse(e.name) as T);

const toScroll = (name: string): Scroll => {
  const [x = 0, y = 0, mx = 0, my = 0] = name.split(',').map(Number);
  return { x, y, mx, my };
};
/** Where the window was at each picture (the watcher's "shot" events). */
const shots = (run: HelpRun, width: Width): Scroll[] =>
  eventsFor(run, width).filter((e) => e.type === ('shot' as PageEvent['type'])).map((e) => toScroll(e.name));
/** Where the window was when the journey ended. */
const lastScroll = (run: HelpRun, width: Width): Scroll => toScroll(eventsFor(run, width).filter((e) => e.type === 'scroll').at(-1)?.name ?? '0,0,0,0');
const facts = (run: HelpRun, width: Width) => ofType<ShotFacts>(run, width, 'facts');
const calls = (run: HelpRun, width: Width) => ofType<Call>(run, width, 'call');
const answers = (run: HelpRun, width: Width) => ofType<Answer>(run, width, 'answer');
const typed = (run: HelpRun, width: Width) => eventsFor(run, width).filter((e) => e.type === ('typed' as PageEvent['type'])).map((e) => e.name);

/** "employees GET /v1/me" style name of a call to the employees API or the upload address, or null for anything else. */
function apiCall(c: { m: string; u: string }): string | null {
  const u = new URL(c.u);
  if (u.origin === new URL(EMPLOYEES_API).origin) return `employees ${c.m} ${u.pathname}`;
  if (u.host === CARD.uploadHost) return `uploads ${c.m}`;
  return null;
}

/** What the page asked the upload-url route for, in order. */
const uploadAsks = (run: HelpRun, width: Width) =>
  calls(run, width)
    .filter((c) => apiCall(c) === 'employees POST /v1/me/documents/upload-url')
    .map((c) => JSON.parse(c.body || '{}') as { documentType?: string; fileName?: string; contentType?: string; fileSize?: number });

const references = new Map<Width, Promise<GetsReadyReference>>();
function reference(browser: Browser, run: HelpRun, width: Width): Promise<GetsReadyReference> {
  if (!references.has(width)) {
    const length = facts(run, width)[0]?.password?.length ?? 0;
    const files = uploadAsks(run, width).map((a) => a.fileName ?? '');
    references.set(width, getsReadyReference(browser, width, shots(run, width), lastScroll(run, width), { employeesApi: EMPLOYEES_API, passwordLength: length, files }));
  }
  return references.get(width)!;
}

/** Each picture is its reference: the important parts, the whole picture, and no caption bar. */
async function expectLikeReference(page: Page, browser: Browser, run: HelpRun): Promise<void> {
  await dbgDump(page, browser, run);
  for (const width of WIDTHS) {
    const ref = await reference(browser, run, width);
    const use = projectUse(width);
    const captionZone = { x: 0, y: use.viewport.height - 110, width: use.viewport.width, height: 110 };
    for (const [i, name] of PICTURES.entries()) {
      const shot = readFileSync(picture(run, width, name));
      const opts = { cssWidth: ref.cssWidth };
      for (const [part, region] of Object.entries(ref.regions[i]!)) {
        const d = await pictureDiff(page, shot, ref.pictures[i]!, { ...opts, region });
        expect(d, `[${width}] ${name}: ${part} looks as on the card`).toBeLessThanOrEqual(0.03);
      }
      const whole = await pictureDiff(page, shot, ref.pictures[i]!, { content: true });
      expect(whole, `[${width}] ${name}: the whole picture is this step`).toBeLessThanOrEqual(0.03);
      const caption = await pictureDiff(page, shot, ref.pictures[i]!, { ...opts, region: captionZone });
      expect(caption, `[${width}] ${name}: no caption bar`).toBeLessThanOrEqual(0.01);
    }
  }
}

/** DEBUG BRANCH ONLY: keep the 03 pictures the test compares, and take the reference again a few times. */
async function dbgDump(page: Page, browser: Browser, run: HelpRun): Promise<void> {
  const fs = await import('node:fs');
  const out = join(WEB, 'dbg-out');
  fs.mkdirSync(out, { recursive: true });
  for (const width of WIDTHS) {
    const shot = readFileSync(picture(run, width, PICTURES[2]!));
    fs.writeFileSync(join(out, `${width}-shot.png`), shot);
    references.delete(width);
    const ref = await reference(browser, run, width);
    const d = await pictureDiff(page, shot, ref.pictures[2]!, { content: true });
    console.log(`DBG ${width} d=${d}`);
    if (d > 0.01 || process.env['DBG_KEEP'] === '1') {
      console.log(`B64 ${width} shot ${shot.toString('base64')}`);
      console.log(`B64 ${width} ref ${ref.pictures[2]!.toString('base64')}`);
    }
    references.delete(width);
  }
}

/** The captions the card's journey shows, in order (spec AC-7). */
function expectedCaptions(width: Width): string[] {
  const act = width === 'phone' ? 'Tap' : 'Click';
  return [
    'Enter New password',
    `${act} Set password and continue`,
    'Scroll to Declaration and consent',
    `${act} ${WORDS.tick}`,
    `${act} Accept and continue`,
    'Scroll to Upload your documents',
    `${act} Upload ID`,
    `${act} Take a photo or choose a file`,
    `${act} Back to your documents`,
    `${act} Upload bank letter`,
    `${act} Take a photo or choose a file`,
    `${act} Back to your documents`,
    'Scroll to Upload your documents',
    ...(width === 'phone' ? ['Tap Open menu'] : []),
    `${act} My onboarding`,
    `${act} Upload bank letter`,
    `${act} Take a photo or choose a file`,
  ];
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const sha = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');

// ---------------------------------------------------------------- tests

test.describe('HELP-05 Help pictures: the new employee gets ready', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(ON_DEV, 'No-backend run only: the journey answers Cognito, the employees API and the upload address in the browser.');
    test.skip(testInfo.project.name !== 'desktop-1280', 'Runs the journey once; it checks the desktop and phone runs itself.');
    testInfo.setTimeout(30 * 60_000);
  });

  test('AC-1 The journey passes in the normal run on desktop and phone and writes nothing to help/media', async () => {
    const { run, wrote } = await normalRun();
    expectPassed(run, 'normal run (npm run e2e)');
    expect(run.results.map((r) => r.title), 'the journey test is named as on the card').toContain('A new employee gets ready');
    expect(wrote, 'the normal run writes nothing to help/media').toEqual([]);
  });

  test('AC-2 Exactly seven pictures per width, at 1440x900 and 390x844', async () => {
    const run = await firstHelpRun();
    expectPassed(run, 'help run (npm run e2e:help)');
    for (const width of WIDTHS) {
      const folder = join(run.dir, width, FOLDER);
      const pngs = existsSync(folder) ? readdirSync(folder).filter((f) => f.endsWith('.png')).sort() : [];
      expect(pngs, `help/media/${width}/${FOLDER}/ holds exactly these pictures`).toEqual(PICTURES.map((p) => `${p}.png`));
      const use = projectUse(width);
      expect(use.viewport, `[${width}] the journeys' size`).toEqual(width === 'phone' ? { width: 390, height: 844 } : { width: 1440, height: 900 });
      for (const name of PICTURES) {
        expect(pngSize(picture(run, width, name)), `[${width}] ${name}.png size`).toEqual({
          width: use.viewport.width * use.deviceScaleFactor,
          height: use.viewport.height * use.deviceScaleFactor,
        });
      }
    }
  });

  test('AC-3 Each picture shows its step: set password, the notice, the checklist due 9 Mar, the upload, With HR, sent back, the four steps; no caption bar', async ({ page, browser }) => {
    const run = await firstHelpRun();
    expectPassed(run, 'help run (npm run e2e:help)');
    for (const width of WIDTHS) expect(shots(run, width), `[${width}] the journey took a picture at each of the seven steps`).toHaveLength(PICTURES.length);
    // The references are taken here with the app's own pages and checked against the card first
    // (support/help-05.ts getsReadyReference): 01 "Set your password", Thandi's email read-only, the company
    // line with "Starts 16 Mar 2026", the password as dots; 02 the "Declaration and consent" card with its
    // terms, nothing ticked; 03 the consent record, both required rows "Not uploaded yet", Required, the due
    // chip and date line for 9 Mar 2026 as the app's own deadline code words them on 2 Mar 2026; 04 the
    // National ID page with no file; 05 thandi-id.pdf "With HR"; 06 the bank row "Needs a new copy",
    // "Returned by Pieter van Wyk, 2 Mar", HR's reason, its chip and "Upload a new letter", the ID row "With HR";
    // 07 "Getting started", "Step 2 of 4: Documents. 1 of 4 steps done.", what is left for the bank letter,
    // and the four steps with Invited done and Documents current. On the phone the parts below the fold are
    // left to the desktop picture (AC-8 keeps the heading in the top third there).
    await expectLikeReference(page, browser, run);
    for (const width of WIDTHS) {
      const f = facts(run, width);
      expect(f.map((x) => x.path), `[${width}] the page at each picture`).toEqual([...PICTURE_PATHS]);
      expect(f[0]?.password, `[${width}] 01: the password field is filled and hidden (dots)`).toEqual({ type: 'password', length: expect.any(Number) });
      expect(f[0]!.password!.length, `[${width}] 01: the password field is filled`).toBeGreaterThan(0);
      // 05 shows the file the card names, the first one uploaded.
      expect(uploadAsks(run, width)[0], `[${width}] 05: the National ID file is ${CARD.idFile}`).toMatchObject({ documentType: 'NATIONAL_ID', fileName: CARD.idFile });
      expect(answers(run, width).filter((a) => apiCall(a) === 'employees GET /v1/me/documents').map((a) => (JSON.parse(a.body || '{}') as { documents?: { type: string; files?: Record<string, unknown>[] }[] }).documents?.find((d) => d.type === 'BANK_CONFIRMATION')?.files?.find((x) => x['state'] === 'SENT_BACK')).filter(Boolean), `[${width}] 06: the letter sent back is the card's: uploaded 09:02 and returned 09:05 on 2 Mar by ${CARD.partner}, with HR's reason`).toContainEqual(expect.objectContaining({ uploadedAt: CARD.uploaded.bank, returnedAt: CARD.returnedAt, returnedBy: CARD.partner, reason: CARD.reason }));
    }
  });

  test('AC-4 Only the fake calls, no secret leaves, no AI: the card\'s calls with the right token, three uploads without it; anything else fails the journey', async () => {
    const run = await firstHelpRun();
    expectPassed(run, 'help run (npm run e2e:help)');
    const exact: Record<string, number> = {
      'employees POST /v1/invites/lookup': 1,
      'employees POST /v1/invites/redeem': 1,
      'employees POST /v1/me/consent': 1,
      'employees POST /v1/me/documents/upload-url': 3,
      'uploads PUT': 3,
    };
    const atLeastOnce = ['employees GET /v1/me/documents'];
    // help-05.3 (NH-334): after the last required upload the app asks GET /v1/me again, a few times (D-334.1), so the
    // journey's two page loads are joined by however many of those asks fit before it ends: a range, not an exact count.
    const meAsks = { name: 'employees GET /v1/me', least: 2, most: 12 };
    const shell = ['employees GET /v1/company/modules', 'employees GET /v1/company']; // MOD-02: the app shell asks which modules the company has, on every page. NH-388: and the company's name.
    const noToken = ['employees POST /v1/invites/lookup', 'employees POST /v1/invites/redeem', 'uploads PUT'];
    for (const width of WIDTHS) {
      const seen = calls(run, width);
      expect(seen.length, `[${width}] the watcher saw the page's requests`).toBeGreaterThan(0);
      const unexpected: string[] = [];
      const api: string[] = [];
      for (const c of seen) {
        const u = new URL(c.u);
        if (/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(u.host)) continue; // the app itself
        if (['fonts.googleapis.com', 'fonts.gstatic.com'].includes(u.host)) continue; // the web fonts
        if (/^cognito-idp\.[a-z0-9-]+\.amazonaws\.com$/.test(u.host)) continue; // the Cognito fake
        const name = apiCall(c);
        if (!name) {
          unexpected.push(`${c.m} ${c.u}`);
          continue;
        }
        if (noToken.includes(name)) {
          if (c.authAny) unexpected.push(`${name} with an Authorization header (${c.u})`);
        } else if (!c.auth) unexpected.push(`${name} without a Bearer token`);
        api.push(name);
      }
      expect(unexpected, `[${width}] the page asks nothing else; every API call but the invite calls and the uploads carries a Bearer token, and those carry none`).toEqual([]);
      const allowed = [...Object.keys(exact), meAsks.name, ...atLeastOnce, ...shell];
      expect(api.filter((a) => !allowed.includes(a)), `[${width}] only the card's routes (and the shell's modules GET); no /v1/employees route`).toEqual([]);
      for (const [name, n] of Object.entries(exact)) expect(api.filter((a) => a === name), `[${width}] ${name} exactly ${n} time(s)`).toHaveLength(n);
      for (const name of atLeastOnce) expect(api.includes(name), `[${width}] the page made the call ${name}`).toBe(true);
      const asked = api.filter((a) => a === meAsks.name).length;
      expect(asked, `[${width}] ${meAsks.name} at least ${meAsks.least} times (the two page loads)`).toBeGreaterThanOrEqual(meAsks.least);
      expect(asked, `[${width}] ${meAsks.name} at most ${meAsks.most} times (two page loads and at most five asks after each of the two last uploads)`).toBeLessThanOrEqual(meAsks.most);

      // The invite calls carry the card's link token in the body, the redeem the typed password; the uploads go to the card's address.
      const invites = seen.filter((c) => /\/v1\/invites\/(lookup|redeem)$/.test(new URL(c.u).pathname)).map((c) => JSON.parse(c.body || '{}') as { token?: string; password?: string });
      expect(new Set(invites.map((b) => b.token)).size, `[${width}] lookup and redeem use the same link`).toBe(1);
      expect(invites[0]?.token, `[${width}] the link token is the card's made-up one, not a real token shape`).not.toMatch(/^[A-Za-z0-9_-]{43}$/);
      // Each upload: a PDF of the size asked for, to the address the link gave.
      const asks = uploadAsks(run, width);
      expect(asks.map((a) => a.documentType), `[${width}] the uploads are the ID, the bank letter, the bank letter again`).toEqual(['NATIONAL_ID', 'BANK_CONFIRMATION', 'BANK_CONFIRMATION']);
      const puts = seen.filter((c) => apiCall(c) === 'uploads PUT');
      const links = answers(run, width).filter((a) => apiCall(a) === 'employees POST /v1/me/documents/upload-url').map((a) => (JSON.parse(a.body || '{}') as { url?: string }).url);
      expect(puts.map((p) => p.u), `[${width}] each file goes to the link the API gave for it`).toEqual(links);
      expect(puts.map((p) => [p.size, p.type]), `[${width}] each upload sends the size and type it asked a link for`).toEqual(asks.map((a) => [a.fileSize, a.contentType]));
      expect(asks.every((a) => a.contentType === 'application/pdf' && (a.fileSize ?? 0) > 0 && (a.fileSize ?? 0) < 2048), `[${width}] each file is a few bytes of PDF made in memory`).toBe(true);
      // The step the API gives is Documents on both answers.
      const me = answers(run, width).filter((a) => apiCall(a) === 'employees GET /v1/me').map((a) => (JSON.parse(a.body || '{}') as { step?: string }).step);
      expect(me.length, `[${width}] GET /v1/me answered at least twice`).toBeGreaterThanOrEqual(2);
      expect(me.filter((s) => s !== 'DOCUMENTS'), `[${width}] GET /v1/me answers step DOCUMENTS every time`).toEqual([]);
    }

    // A request to any other host or route fails the journey on both widths.
    const plain = (await normalRun()).run;
    expectPassed(plain, 'normal run');
    for (const [i, [what, url]] of ESCAPES.entries()) {
      const r = await escapeRuns[i]!();
      expect(failedOnBoth(r), `when the page asks ${what} (${url}), the journey fails on desktop and phone\n${r.results.map((x) => `[${x.project}] ${x.status}`).join(', ')}`).toBe(true);
    }
    const t = await tokenToUploadsRun();
    expect(failedOnBoth(t), `when the page sends the sign-in token to the upload address, the journey fails on desktop and phone\n${t.results.map((x) => `[${x.project}] ${x.status}`).join(', ')}`).toBe(true);
  });

  test('AC-5 Only Sunbird Bakery, nothing private: data from help-company.ts, existing exports unchanged, no ID, phone or account number, Show never pressed, the password never shown', async () => {
    // Every existing export of the fixture is unchanged (HELP-05 only adds).
    for (const [name, pin] of Object.entries(LOCKED_EXPORTS)) {
      const v = (company as Record<string, unknown>)[name];
      expect(v, `help-company.ts still exports ${name}`).toBeDefined();
      const value = typeof v === 'function' ? (v as () => unknown)() : v;
      expect(sha(JSON.stringify(value)), `help-company.ts ${name} is exactly as on develop`).toBe(pin);
    }

    const src = source();
    expect(src, `${FILE} exists`).not.toBe('');
    expect(src, 'people and data come from e2e/fixtures/help-company.ts').toMatch(/from\s+['"]\.\.\/fixtures\/help-company(\.js|\.ts)?['"]/);
    const code = codeOnly(src);
    const helpTs = codeOnly(readFileSync(HELP_TS, 'utf8'));
    for (const [where, text] of [[FILE, code], ['e2e/support/help.ts', helpTs]] as const) {
      expect(text.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) ?? [], `no email address is written in ${where}`).toEqual([]);
      expect(peopleNames().filter((n) => new RegExp(`\\b${n}\\b`).test(text)), `no person's name is written in ${where}`).toEqual([]);
      expect(text.match(new RegExp(PHONE.source, 'g')) ?? [], `no phone number is written in ${where}`).toEqual([]);
      expect(text, `no company name is written in ${where}`).not.toMatch(/Sunbird|Bakery/);
      expect(text, `no upload address is written in ${where}`).not.toMatch(/sunbird-uploads|example\.com/);
    }
    expect(code.match(/\d{4}-\d{2}-\d{2}|\b\d{1,2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \d{4}|\b\d{1,2}:\d{2}\b/g) ?? [], 'no date or time is written in the journey').toEqual([]);
    expect(code.match(/\d{6,}/g) ?? [], 'no run of digits is written in the journey').toEqual([]);
    expect(code.match(/['"`][^'"`\n]*\.(pdf|png|jpe?g)['"`]/gi) ?? [], 'no file name is written in the journey').toEqual([]);
    expect(code, 'the journey types no job title or department').not.toMatch(/baker|Operations/i);
    // The notice is ONB-05's locked text, imported, not retyped.
    for (const s of [WORDS.notice.intro, ...WORDS.notice.terms.flatMap((t) => [t.term, t.text])]) expect(code.includes(s.split('{company}')[0]!.slice(0, 40)), `the journey does not retype the notice ("${s.slice(0, 30)}...")`).toBe(false);
    // No password, link token or made-up value that passes the password rules is written in the journey.
    const literals = [...code.matchAll(/(['"`])((?:(?!\1)[^\\\n]|\\.)*)\1/g)].map((m) => m[2]!);
    expect(literals.filter((l) => !/\s|\$\{|^\//.test(l) && brokenRules(l).length === 0), 'no password (a word that passes the app\'s rules) is written in the journey').toEqual([]);
    expect(literals.filter((l) => /^sunbird-/.test(l)), 'no link token or record id is written in the journey').toEqual([]);

    const fixture = codeOnly(readFileSync(FIXTURE, 'utf8'));
    const run = await firstHelpRun();
    expectPassed(run, 'help run (npm run e2e:help)');
    const emails = new Set<string>(company.HELP_PEOPLE.map((p) => p.email));
    for (const width of WIDTHS) {
      const events = eventsFor(run, width);
      const text = events.filter((e) => e.type === 'text').map((e) => e.name);
      expect(events.filter((e) => e.type === 'scroll').length, `[${width}] the watcher watched the page`).toBeGreaterThan(0);
      expect(text.filter((t) => t.startsWith('email:') && !emails.has(t.slice(6))), `[${width}] every email on the page is a Sunbird Bakery person's`).toEqual([]);
      expect(text.filter((t) => t.startsWith('email:')), `[${width}] Thandi's email shows (the watcher reads the page)`).toContain(`email:${CARD.person.email}`);
      expect(text.filter((t) => t.startsWith('phone:')), `[${width}] no phone number on any page`).toEqual([]);
      expect(text.filter((t) => t.startsWith('digits:')), `[${width}] no ID number, account number or run of 9 or more digits on any page`).toEqual([]);
      expect(text.filter((t) => t === 'hidden'), `[${width}] nothing named Hidden appears`).toEqual([]);
      expect(text.filter((t) => t === 'password'), `[${width}] the password's text appears on no page`).toEqual([]);
      expect(events.filter((e) => e.type === 'reveal'), `[${width}] the show-password control is never pressed and the password never shown`).toEqual([]);
      expect(events.filter((e) => e.type === 'click' && /^(Show|Hide)\b/.test(e.name)), `[${width}] nothing named Show is pressed`).toEqual([]);
      const f = facts(run, width);
      expect(f, `[${width}] the watcher saw the page at every picture`).toHaveLength(PICTURES.length);
      expect(f.flatMap((x, i) => [...x.digits, ...x.phones].map((d) => `${PICTURES[i]}: ${d}`)), `[${width}] no ID, account or phone number in any picture's page text`).toEqual([]);
      expect(f.filter((x) => x.hidden || x.passwordShown).map((x) => x.path), `[${width}] no picture shows Hidden or the password`).toEqual([]);

      // What was typed and sent comes from help-company.ts.
      const pw = typed(run, width);
      expect(pw, `[${width}] one password was typed`).toHaveLength(1);
      expect(brokenRules(pw[0]!), `[${width}] the typed password passes the app's rules`).toEqual([]);
      expect(fixture.includes(`'${pw[0]}'`) || fixture.includes(`"${pw[0]}"`) || fixture.includes(`\`${pw[0]}\``), `[${width}] the typed password is written in help-company.ts`).toBe(true);
      const files = uploadAsks(run, width).map((a) => a.fileName ?? '');
      expect(files.length, `[${width}] three files were given`).toBe(3);
      for (const f2 of files) {
        expect(fixture.includes(`'${f2}'`) || fixture.includes(`"${f2}"`), `[${width}] the file name ${f2} is written in help-company.ts`).toBe(true);
        expect(f2.replace(/[\s_-]/g, ''), `[${width}] the file name ${f2} holds no run of digits`).not.toMatch(/\d{3,}/);
        expect(f2, `[${width}] the file name ${f2} is a made-up name in the HELP-02 style (thandi-...)`).toMatch(/^thandi-[a-z-]+\.pdf$/);
      }
      expect(new Set(files).size, `[${width}] three different file names`).toBe(3);
      const token = calls(run, width).find((c) => /\/v1\/invites\/lookup$/.test(c.u));
      const t = (JSON.parse(token?.body || '{}') as { token?: string }).token ?? '';
      expect(t !== '' && (fixture.includes(`'${t}'`) || fixture.includes(`"${t}"`)), `[${width}] the link token "${t}" is written in help-company.ts`).toBe(true);
      // The answers the page was given name only Sunbird Bakery's people: the HR partner by name, never an email.
      const got = answers(run, width).map((a) => a.body).join('\n');
      const names = got.match(/"(?:hrPartnerName|returnedBy)":"([^"]*)"/g) ?? [];
      expect(names.length, `[${width}] the answers name the HR partner`).toBeGreaterThan(0);
      expect(names.filter((n) => !n.endsWith(`"${CARD.partner}"`)), `[${width}] the only HR person named is ${CARD.partner}`).toEqual([]);
      expect(got.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g)?.filter((e) => e !== CARD.person.email) ?? [], `[${width}] no email but Thandi's in any answer`).toEqual([]);
      const lookup = answers(run, width).find((a) => apiCall(a) === 'employees POST /v1/invites/lookup');
      expect(JSON.parse(lookup?.body || '{}'), `[${width}] the lookup answer is the card's`).toEqual({
        status: 'ok', company: CARD.company, firstName: CARD.person.first, email: CARD.person.email, startDate: CARD.person.start, hrPartnerName: CARD.partner,
      });
    }

    // HELP-02 and HELP-03 AC-5 (locked): the fixture's exported strings hold no phone number and no run of 7 or
    // more digits but the one made-up ID number.
    const strings = fixtureStrings();
    expect(strings.filter((s) => PHONE.test(s)), 'help-company.ts exports no phone number as a string').toEqual([]);
    const ids = fixtureIdNumbers();
    expect(ids, 'help-company.ts still holds exactly one 13-digit ID number').toHaveLength(1);
    expect(strings.flatMap((s) => s.replace(/\s/g, '').match(/\d{7,}/g) ?? []).filter((d) => d !== ids[0]), 'help-company.ts exports no other run of 7 or more digits').toEqual([]);
  });

  test('AC-6 One silent video per width, under 90 seconds, from the set-password page to the new bank letter "With HR"', async ({ page, browser }) => {
    expect(missingTools('ffmpeg', 'ffprobe'), 'ffmpeg and ffprobe are installed (the help run trims videos with them)').toEqual([]);
    const run = await firstHelpRun();
    expectPassed(run, 'help run (npm run e2e:help)');
    for (const width of WIDTHS) {
      const folder = join(run.dir, width, FOLDER);
      const videos = existsSync(folder) ? readdirSync(folder).filter((f) => f.endsWith('.webm')) : [];
      expect(videos, `help/media/${width}/${FOLDER}/ holds exactly one video`).toEqual([`${VIDEO}.webm`]);
      const file = video(run, width);
      const info = videoInfo(file);
      expect(info.streams, `[${width}] the video has a picture and no sound`).toEqual(['video']);
      expect(info.seconds, `[${width}] the video runs under 90 seconds`).toBeLessThan(90);

      const ref = await reference(browser, run, width);
      // Lossy video: compare only what the reference shows, with a wide margin.
      const first = await pictureDiff(page, videoFrame(file, 'first'), ref.start, { threshold: 48, content: true });
      expect(first, `[${width}] the first frame is the set-password page, not a blank or a loading screen`).toBeLessThanOrEqual(0.25);
      const frame = videoFrame(file, 'last');
      const last = await pictureDiff(page, frame, ref.end, { threshold: 48, content: true });
      expect(last, `[${width}] the last frame is the bank letter page with the new letter`).toBeLessThanOrEqual(0.25);
      // The newest file's row decides "With HR" against the letter sent back: it sits closer to the end than to before the pick.
      const opts = { region: ref.endRow, cssWidth: ref.cssWidth, threshold: 48 };
      const toEnd = await pictureDiff(page, frame, ref.end, opts);
      const toBefore = await pictureDiff(page, frame, ref.bankBefore, opts);
      expect(toEnd, `[${width}] the last frame shows the new letter "With HR" (diff to the end ${toEnd.toFixed(4)}, to before the pick ${toBefore.toFixed(4)})`).toBeLessThan(toBefore);
    }
  });

  test('AC-7 Captions use the real names, in order, right before each action; a rename fails the journey', async () => {
    const run = await firstHelpRun();
    expectPassed(run, 'help run (npm run e2e:help)');
    for (const width of WIDTHS) {
      const want = expectedCaptions(width);
      const seen = eventsFor(run, width).filter((e) => ['caption', 'click', 'input', 'scroll'].includes(e.type));
      const story = seen.map((e) => `${e.type}:${e.name}`).join(' → ');
      const captions = seen.filter((e) => e.type === 'caption').map((e) => e.name);
      expect(captions, `[${width}] the video's captions, in order. Seen: ${story}`).toEqual(want);

      // Each caption comes right before its own action.
      const at = seen.map((e, i) => (e.type === 'caption' ? i : -1)).filter((i) => i >= 0);
      for (const [n, i] of at.entries()) {
        const caption = seen[i]!.name;
        const until = at[n + 1] ?? seen.length;
        const between = seen.slice(i + 1, until);
        const acts = between.filter((e) => e.type !== 'scroll');
        const first = acts[0] && `${acts[0].type}:${acts[0].name}`;
        if (caption.startsWith('Scroll to ')) {
          expect(acts, `[${width}] nothing is clicked or typed after "${caption}". Seen: ${story}`).toEqual([]);
        } else if (caption.startsWith('Enter ')) {
          expect(first, `[${width}] "${caption}" comes right before typing in that field. Seen: ${story}`).toBe(`input:${caption.slice(6)}`);
        } else {
          const name = caption.replace(/^(Click|Tap) /, '');
          expect(first, `[${width}] "${caption}" comes right before the click on it. Seen: ${story}`).toBe(`click:${name}`);
        }
      }
      // Nothing is clicked without its caption.
      const clicks = seen.slice(at[0] ?? 0).filter((e) => e.type === 'click').map((e) => e.name);
      expect(clicks, `[${width}] only the captioned controls are pressed. Seen: ${story}`).toEqual(
        want.filter((c) => /^(Click|Tap) /.test(c)).map((c) => c.replace(/^(Click|Tap) /, '')),
      );
      // Only the words earlier journeys use: Tap or Click, Enter, Scroll to.
      expect(captions.filter((c) => !/^(Tap|Click|Enter|Scroll to) /.test(c)), `[${width}] no new caption word`).toEqual([]);
      // The "Scroll to" headings are the pictures' headings (AC-8 judges where they land).
      const f = facts(run, width);
      expect(f.length, `[${width}] the watcher saw every picture`).toBe(PICTURES.length);
    }

    // Renamed controls: the journey fails instead of keeping an old caption.
    const normal = (await normalRun()).run;
    expectPassed(normal, 'normal run with nothing renamed');
    for (const [i, [label, , widths]] of RENAMES.entries()) {
      const r = await renameRuns[i]!();
      expect(failedOn(r, widths), `${label}: the journey fails on ${widths.join(' and ')}\n${r.results.map((x) => `[${x.project}] ${x.status}`).join(', ')}`).toBe(true);
    }
  });

  test('AC-8 Phone headings visible: in every picture the heading it is about is in the top third, below the top bar, uncovered', async () => {
    const run = await firstHelpRun();
    expectPassed(run, 'help run (npm run e2e:help)');
    const third = projectUse('phone').viewport.height / 3;
    const f = facts(run, 'phone');
    expect(f, '[phone] the watcher saw the page at each of the seven pictures').toHaveLength(PICTURES.length);
    for (const [i, x] of f.entries()) {
      const name = PICTURES[i];
      const heading = PICTURE_HEADINGS[i]!;
      const h = x.headings.list[heading];
      expect(h, `[phone] ${name}: "${heading}" is on the page. Headings: ${Object.keys(x.headings.list).join(' | ')}`).toBeDefined();
      expect(h!.uncovered, `[phone] ${name}: "${heading}" is in the picture with nothing over it`).toBe(true);
      expect(h!.top, `[phone] ${name}: "${heading}" is below the top bar (bar ends at ${Math.round(x.headings.bar)} px)`).toBeGreaterThanOrEqual(x.headings.bar);
      expect(h!.top, `[phone] ${name}: "${heading}" is in the top third (${Math.round(third)} px)`).toBeLessThanOrEqual(third);
    }
  });

  test('AC-9 Same pictures every time: two help runs, and the retake script finds no change', async () => {
    expect(missingTools('compare', 'python3'), 'ImageMagick compare and python3 are installed (the retake script needs them)').toEqual([]);
    const one = await firstHelpRun();
    expectPassed(one, 'first help run');
    const two = await secondHelpRun();
    expectPassed(two, 'second help run');

    const repo = retakeRepo('h5-retake-same');
    placeRun(one, FOLDER, repo.media);
    repo.commit('first help run');
    placeRun(two, FOLDER, repo.media);
    const out = repo.script('filter');
    expect(out.trim(), 'help-retake.py filter reports no change, so no retake PR opens').toBe('changed=false');
  });

  test('AC-10 Pictures arrive by the retake PR: this PR adds none, and the retake lists fourteen new pictures and two videos', async () => {
    const changed = prChanges('pepla-web/help/media');
    if (changed !== null && process.env['GITHUB_HEAD_REF'] !== 'help/retake' && process.env['GITHUB_BASE_REF'] !== 'main') {
      expect(changed, 'the pull request changes no file under pepla-web/help/media').toEqual([]);
    }
    // Child lock help-05.1: site.routes.ts may gain public page lines (SITE-12, SITE-13); nothing in it is removed or changed.
    expect(prChanges('pepla-web/src/app/features/public') ?? [], 'nothing is added under the public site\'s pages').toEqual([]);
    expect(refusedRouteLines(prLineChanges(SITE_ROUTES)), `${SITE_ROUTES} only gains page lines ({ path: '...', ... canActivate: [siteStyles] }); no line is removed or changed`).toEqual([]);

    expect(missingTools('python3'), 'python3 is installed').toEqual([]);
    const run = await firstHelpRun();
    expectPassed(run, 'help run (npm run e2e:help)');
    const repo = retakeRepo('h5-retake-new');
    const base = repo.commit('develop before the retake');
    placeRun(run, FOLDER, repo.media);
    expect(repo.script('filter').trim(), 'the retake finds a change').toBe('changed=true');
    const head = repo.commit('retake');
    const body = join(repo.root, 'body.md');
    repo.script('body', '--repo', 'obsydian-tech/hr-portal', '--base', base, '--head', head, '--out', body);
    const text = readFileSync(body, 'utf8');

    const pictures = [...text.matchAll(/^\| `([^`]+)` \| \(new\) \|/gm)].map((m) => m[1]).sort();
    const expectedPictures = WIDTHS.flatMap((w) => PICTURES.map((p) => `${w}/${FOLDER}/${p}.png`)).sort();
    expect(pictures, 'the retake PR lists the fourteen pictures as new').toEqual(expectedPictures);
    const rows = [...text.matchAll(/^\| `([^`]+)` \|/gm)].map((m) => m[1]!);
    expect(rows.sort(), 'and no other picture').toEqual(expectedPictures);
    expect(rows.filter((r) => OTHER_FOLDERS.some((f) => r.includes(`/${f}/`))), `nothing under ${OTHER_FOLDERS.join('/, ')}/`).toEqual([]);
    const videos = [...text.matchAll(/^- (?:\[([^\]]+)\]\([^)]*\)|`([^`]+)`) \((\w+)\)$/gm)].map((m) => `${m[1] ?? m[2]} (${m[3]})`).sort();
    expect(videos, 'the retake PR lists the two videos as new, and no other video').toEqual(WIDTHS.map((w) => `${w}/${FOLDER}/${VIDEO}.webm (new)`).sort());
  });

  test('AC-11 Nothing locked moves: the five journeys unchanged, the Cognito fake, settleFonts and the ONB-05 notice imported, not copied', async () => {
    const hash = (f: string) => sha(existsSync(f) ? readFileSync(f) : Buffer.from(''));
    for (const [file, pin] of Object.entries(LOCKED_JOURNEYS)) expect(hash(join(WEB, 'e2e', 'journeys', file)), `${file} is unchanged`).toBe(pin);

    const src = source();
    expect(src, `${FILE} exists`).not.toBe('');
    expect(src, 'imports the fake from e2e/acceptance/support/cognito-fake.ts').toMatch(/from\s+['"]\.\.\/acceptance\/support\/cognito-fake(\.js|\.ts)?['"]/);
    expect(src, 'imports the privacy notice from e2e/acceptance/support/onb-05/notice.ts').toMatch(/from\s+['"]\.\.\/acceptance\/support\/onb-05\/notice(\.js|\.ts)?['"]/);
    expect(src, 'takes its pictures with e2e/support/help.ts').toMatch(/from\s+['"]\.\.\/support\/help(\.js|\.ts)?['"]/);
    const helpTs = readFileSync(HELP_TS, 'utf8');
    expect(helpTs, 'help pictures still wait for the fonts with the locked settleFonts').toMatch(/import\s*\{[^}]*\bsettleFonts\b[^}]*\}\s*from\s+['"]\.\.\/acceptance\/support\/fonts(\.js|\.ts)?['"]/);
    expect(codeOnly(helpTs), 'help.shot calls settleFonts').toMatch(/await\s+settleFonts\(\s*this\.page\s*\)/);
    const outside = readdirSync(join(WEB, 'e2e'), { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts') && !f.startsWith('acceptance') && !f.includes('node_modules'));
    const copies = outside.filter((f) => {
      const t = readFileSync(join(WEB, 'e2e', f), 'utf8');
      return /class\s+CognitoFake\b|function\s+settleFonts\b|settleFonts\s*=|NOTICE_2026_11_1\s*[:=]/.test(t) || t.includes(WORDS.notice.terms[0]!.text);
    });
    expect(copies, 'no copy of the Cognito fake, settleFonts or the notice outside e2e/acceptance/').toEqual([]);
    // The help.ts helpers the five journeys use keep their captions.
    for (const verb of ['Tap', 'Click', 'Enter', 'Scroll to', 'Choose']) expect(helpTs, `help.ts still captions with "${verb}"`).toMatch(new RegExp(esc(verb)));

    // The locked tests this card leans on are still here; they run in this same acceptance run and must stay
    // green, and the "Acceptance tests locked" check, green on the PR, proves no file in this folder changed
    // (journey-harness.ts included).
    for (const f of ['help-01.spec.ts', 'help-02.spec.ts', 'help-03.spec.ts', 'help-04.spec.ts', 'int-ui-04.3.spec.ts', 'onb-05.spec.ts', 'onb-06.spec.ts', 'onb-10.spec.ts', 'onb-17.spec.ts', 'onb-19.spec.ts', 'onb-20.spec.ts']) {
      expect(existsSync(join(__dirname, f)), `${f} is still here`).toBe(true);
    }
    const lock = readFileSync(join(WEB, '..', '.github', 'workflows', 'acceptance-lock.yml'), 'utf8');
    expect(lock).toMatch(/name: Acceptance tests locked/);
    expect(lock).toMatch(/pepla-web\/e2e\/acceptance\//);
  });
});
