import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';
import * as company from '../fixtures/help-company';
import { ON_DEV } from './support/fixtures';
import { codeOnly, peopleNames } from './support/help-02';
import {
  ESCAPE_URL,
  REPO,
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
  type FrontMode,
  type HelpRun,
  type PageEvent,
  type Run,
  type Width,
} from './support/journey-harness';
import {
  CARD,
  EMPLOYEES_API,
  FOLDER,
  LOCKED_EXPORTS,
  PICTURE,
  SHOWS,
  TALENT_API,
  guestReference,
  watcher,
  type Answer,
  type Call,
  type GuestReference,
} from './support/int-ui-04.3';

/**
 * INT-UI-04.3 · Help pictures: the guest page before the interview (Jira NH-319, INT-UI-04 leftover).
 * One test per acceptance criterion, written from the card before any code.
 * Spec: /mnt/project-files/onboarding-cards/specs/INT-UI-04.3.md (29 Nov 2026).
 *
 * The card's work is a journey, e2e/journeys/guest-before-interview.e2e.ts: a panel guest at the
 * fake company Sunbird Bakery opens their feedback link before the interview starts, and the
 * journey takes one picture per width, with no video. These tests run that journey the way CI does
 * (normal run: `npm run e2e`; help run: `npm run e2e:help`) through support/journey-harness.ts, and
 * check what it does and what it writes. The help run goes through the recorder with
 * support/int-ui-04.3.ts `watcher`, which sees every request the page makes, every answer of the
 * talent-flow API, every scroll, and any form part that ever shows. They run once, in the
 * desktop-1280 project, and check the journey's desktop and phone runs themselves. No-backend run
 * only. Needs ImageMagick (`compare`) and python3, like HELP-01.
 *
 * These files are locked once accepted: see ./README.md and cards/int-ui-04.3.md.
 */

const FILE = 'guest-before-interview.e2e.ts';
const TITLE = 'A guest opens the link before the interview';
const JOURNEY = join(WEB, 'e2e', 'journeys', FILE);
const FIXTURE = join(WEB, 'e2e', 'fixtures', 'help-company.ts');
const HELP_TS = join(WEB, 'e2e', 'support', 'help.ts');
const OTHER_FOLDERS = ['sign-in', 'who-is-starting', 'checks-a-document', 'adds-an-employee'];
const READ = `GET ${TALENT_API}/v1/scoring-links/${CARD.token}`;

// ---------------------------------------------------------------- each run happens once, shared by the tests

const once = <T>(make: () => Promise<T>) => {
  let p: Promise<T> | undefined;
  return () => (p ??= make());
};

function diffSnapshots(a: Record<string, string>, b: Record<string, string>): string[] {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].filter((k) => a[k] !== b[k]).sort();
}

const normalRun = once(async () => {
  const front = await startFront({ kind: 'plain' });
  const before = mediaSnapshot();
  try {
    const run = await runJourney(FILE, { help: false, base: front.url, tag: 'iu43-normal' });
    return { run, wrote: diffSnapshots(before, mediaSnapshot()) };
  } finally {
    await front.close();
  }
});
/** A help run, and every file it left anywhere under help/media once the harness put its folder back. */
const watchedHelpRun = (tag: string) => async () => {
  const before = mediaSnapshot();
  const run = await helpRun(FILE, FOLDER, tag, watcher(TALENT_API));
  return { run, elsewhere: diffSnapshots(before, mediaSnapshot()) };
};
const firstHelpRun = once(watchedHelpRun('iu43-help-1'));
const secondHelpRun = once(async () => {
  await firstHelpRun();
  return watchedHelpRun('iu43-help-2')();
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

/** Requests the journey must not let through (AC-4): another host, Cognito, the employees API, Postmark, an AI route, another link. */
const ESCAPES = [
  ['another host', ESCAPE_URL],
  ['Cognito', 'https://cognito-idp.af-south-1.amazonaws.com/'],
  ['the employees API', `${EMPLOYEES_API}/v1/employees`],
  ['Postmark (an email leaving)', 'https://api.postmarkapp.com/email'],
  ['an AI route on the talent-flow API', `${TALENT_API}/v1/ai/summary`],
  ['a Batsi route on the employees API', `${EMPLOYEES_API}/v1/batsi/chats`],
  ['another link on the talent-flow API', `${TALENT_API}/v1/scoring-links/another-guest-link`],
] as const;
const escapeRuns = ESCAPES.map(([, url], i) => probeRun(`iu43-escape-${i}`, { kind: 'escape', url }));

const source = () => (existsSync(JOURNEY) ? readFileSync(JOURNEY, 'utf8') : '');

function why(run: Run): string {
  const errors = run.results.filter((r) => r.error).map((r) => `[${r.project}] ${r.error}`);
  return errors.length ? errors.join('\n').slice(0, 3000) : run.output.slice(-1500);
}

function expectPassed(run: Run, what: string): void {
  expect(run.results.length, `${what}: the journey ${FILE} exists and ran\n${why(run)}`).toBeGreaterThan(0);
  expect(passedOnBoth(run), `${what}: the journey passes on desktop and phone\n${why(run)}`).toBe(true);
}

const picture = (run: HelpRun, width: Width) => join(run.dir, width, FOLDER, `${PICTURE}.png`);

/** Every file under one width's copy of the card's folder, as paths inside it. */
function filesIn(run: HelpRun, width: Width): string[] {
  const root = join(run.dir, width, FOLDER);
  if (!existsSync(root)) return [];
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => relative(root, join(d.parentPath, d.name)))
    .sort();
}

/** The recorder's events for one width, in the order they happened. */
function eventsFor(run: HelpRun, width: Width): PageEvent[] {
  const phone = (e: PageEvent) => e.width <= projectUse('phone').viewport.width + 10;
  const mine = run.events.filter((e) => (width === 'phone' ? phone(e) : !phone(e)));
  const pages = [...new Set(mine.map((e) => e.page))];
  return pages.flatMap((p) => mine.filter((e) => e.page === p).sort((a, b) => a.seq - b.seq));
}
const named = (run: HelpRun, width: Width, type: string): string[] => eventsFor(run, width).filter((e) => e.type === (type as PageEvent['type'])).map((e) => e.name);
const calls = (run: HelpRun, width: Width) => named(run, width, 'call').map((n) => JSON.parse(n) as Call);
const answers = (run: HelpRun, width: Width) => named(run, width, 'answer').map((n) => JSON.parse(n) as Answer);

const references = new Map<Width, Promise<GuestReference>>();
function reference(browser: Browser, width: Width): Promise<GuestReference> {
  if (!references.has(width)) references.set(width, guestReference(browser, width));
  return references.get(width)!;
}

/** The picture against its reference: each of the card's parts, the whole picture, and no caption bar. */
async function expectLikeReference(page: Page, browser: Browser, run: HelpRun, width: Width, parts: readonly (keyof GuestReference['regions'])[]): Promise<void> {
  const ref = await reference(browser, width);
  const use = projectUse(width);
  const shot = readFileSync(picture(run, width));
  for (const part of parts) {
    const d = await pictureDiff(page, shot, ref.picture, { cssWidth: ref.cssWidth, region: ref.regions[part] });
    expect(d, `[${width}] ${PICTURE}: the ${part} looks as on the card`).toBeLessThanOrEqual(0.03);
  }
  const whole = await pictureDiff(page, shot, ref.picture, { content: true });
  expect(whole, `[${width}] ${PICTURE}: the whole picture is the page before the interview`).toBeLessThanOrEqual(0.03);
  const captionZone = { x: 0, y: use.viewport.height - 110, width: use.viewport.width, height: 110 };
  const caption = await pictureDiff(page, shot, ref.picture, { cssWidth: ref.cssWidth, region: captionZone });
  expect(caption, `[${width}] ${PICTURE}: no caption bar`).toBeLessThanOrEqual(0.01);
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const sha = (v: unknown) => createHash('sha256').update(JSON.stringify(typeof v === 'function' ? (v as () => unknown)() : v)).digest('hex');

// ---------------------------------------------------------------- tests

test.describe('INT-UI-04.3 Help pictures: the guest page before the interview', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(ON_DEV, 'No-backend run only: the journey answers the link read in the browser.');
    test.skip(testInfo.project.name !== 'desktop-1280', 'Runs the journey once; it checks the desktop and phone runs itself.');
    testInfo.setTimeout(20 * 60_000);
  });

  test('AC-1 The journey passes in the normal run on desktop and phone and writes nothing to help/media', async () => {
    const { run, wrote } = await normalRun();
    expectPassed(run, 'normal run (npm run e2e)');
    expect(run.results.map((r) => r.title), 'the journey test is named as on the card').toContain(TITLE);
    expect(wrote, 'the normal run writes nothing to help/media').toEqual([]);
  });

  test('AC-2 One picture per width, at 1440x900 and 390x844, and nothing else: no video, no other folder', async () => {
    const { run, elsewhere } = await firstHelpRun();
    expectPassed(run, 'help run (npm run e2e:help)');
    for (const width of WIDTHS) {
      expect(filesIn(run, width), `help/media/${width}/${FOLDER}/ holds exactly the one picture`).toEqual([`${PICTURE}.png`]);
      const use = projectUse(width);
      expect(use.viewport, `[${width}] the journeys' size`).toEqual(width === 'phone' ? { width: 390, height: 844 } : { width: 1440, height: 900 });
      expect(pngSize(picture(run, width)), `[${width}] ${PICTURE}.png size`).toEqual({
        width: use.viewport.width * use.deviceScaleFactor,
        height: use.viewport.height * use.deviceScaleFactor,
      });
    }
    expect(elsewhere, 'the help run writes nothing under help/media outside the two guest-before-interview folders (no video, no other picture)').toEqual([]);
  });

  test('AC-3 The picture shows the page before the interview: heading, line, expiry, W-12; never a form; no caption bar', async ({ page, browser }) => {
    const { run } = await firstHelpRun();
    expectPassed(run, 'help run (npm run e2e:help)');
    // The reference is taken here from the card's data and checked word for word first
    // (support/int-ui-04.3.ts guestReference): "Interview feedback for Zanele Khumalo",
    // "Shop assistant · Behavioral interview on 3 Mar 2026", "This link expires 9 Mar 2026."
    // and W-12 with 10:00 and 3 Mar 2026, and no form part.
    for (const width of WIDTHS) await expectLikeReference(page, browser, run, width, ['logo', 'heading', 'line', 'expires', 'w12']);
    for (const width of WIDTHS) {
      const headings = named(run, width, 'heading');
      expect(headings.length, `[${width}] the watcher watched the page`).toBeGreaterThan(0);
      expect(headings.at(-1), `[${width}] the page ends on the card's heading`).toBe(SHOWS.heading);
      expect(headings.filter((h) => h && h !== SHOWS.heading), `[${width}] the page never showed another heading (the failed or refused state)`).toEqual([]);
      expect(named(run, width, 'form'), `[${width}] no form, slider, radio, text area, "Submit feedback", Decision or Notes at any moment`).toEqual([]);
      expect(named(run, width, 'caption'), `[${width}] no caption is ever shown`).toEqual([]);
    }
  });

  test('AC-4 One read, nothing else leaves: one GET of the link with no Authorization header, no POST; any other host or route fails the journey', async () => {
    const { run } = await firstHelpRun();
    expectPassed(run, 'help run (npm run e2e:help)');
    for (const width of WIDTHS) {
      const seen = calls(run, width);
      expect(seen.length, `[${width}] the watcher saw the page's requests`).toBeGreaterThan(0);
      const outside: string[] = [];
      for (const c of seen) {
        const u = new URL(c.u);
        if (/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(u.host)) continue; // the app itself
        if (['fonts.googleapis.com', 'fonts.gstatic.com'].includes(u.host)) continue; // the web fonts
        if (/\/v1\/company\/modules$/.test(u.pathname) && c.m === 'GET') continue; // help.ts's standing answer, not judged
        outside.push(`${c.m} ${c.u}${c.auth ? ' (with an Authorization header)' : ''}`);
      }
      expect(outside, `[${width}] the page reaches outside the app exactly once: the link read, with no Authorization header`).toEqual([READ]);
      expect(seen.filter((c) => c.m !== 'GET'), `[${width}] no POST (or any other write) to any route`).toEqual([]);

      // The answer the page got is the card's, so the page is in the before state.
      const got = answers(run, width).filter((a) => `${a.m} ${a.u}` === READ);
      expect(got.map((a) => a.status), `[${width}] the link read answered 200 once`).toEqual([200]);
      expect(JSON.parse(got[0]?.body || '{}'), `[${width}] the link read answered the card's data, open false`).toEqual(CARD.answer);
    }

    // A request to any other host or route fails the journey on both widths.
    const plain = (await normalRun()).run;
    expectPassed(plain, 'normal run');
    for (const [i, [what, url]] of ESCAPES.entries()) {
      const r = await escapeRuns[i]!();
      expect(failedOnBoth(r), `when the page asks ${what} (${url}), the journey fails on desktop and phone\n${r.results.map((x) => `[${x.project}] ${x.status}`).join(', ')}`).toBe(true);
    }
  });

  test('AC-5 Only Sunbird Bakery, nothing retyped: values from HELP_GUEST_LINK and HELP_PEOPLE, older exports unchanged', async () => {
    const all = company as Record<string, unknown>;
    expect(all['HELP_GUEST_LINK'], 'help-company.ts exports HELP_GUEST_LINK exactly as the card\'s Data table').toEqual(CARD);
    const titles = company.HELP_PEOPLE.map((p) => p.title as string);
    expect(titles, 'the role is a Sunbird Bakery title from HELP_PEOPLE').toContain(CARD.answer.role_title);
    // The criteria are the server's default list, keys and labels as recruitment-settings.mjs gives them.
    const settings = (await import(join(REPO, 'lambda', 'shared', 'recruitment-settings.mjs'))) as { DEFAULTS: { SCORING_WEIGHTS: { defaultCriteria: unknown } } };
    expect(CARD.answer.criteria, 'the criteria are the server\'s default list').toEqual(settings.DEFAULTS.SCORING_WEIGHTS.defaultCriteria);
    for (const [name, hash] of Object.entries(LOCKED_EXPORTS)) {
      expect(name in all, `help-company.ts still exports ${name}`).toBe(true);
      expect(sha(all[name]), `${name} is exactly as it was before this card`).toBe(hash);
    }

    // The card's sample values are written in help-company.ts, and not in the journey or in help.ts.
    const fixture = codeOnly(readFileSync(FIXTURE, 'utf8'));
    for (const s of [CARD.token, CARD.answer.candidate_first, CARD.answer.candidate_last, CARD.answer.interview_at, CARD.answer.expires_at]) {
      expect(fixture, `help-company.ts holds "${s}"`).toMatch(new RegExp(`['"\`]${esc(s)}['"\`]`));
    }

    const src = source();
    expect(src, `${FILE} exists`).not.toBe('');
    expect(src, 'data come from e2e/fixtures/help-company.ts').toMatch(/from\s+['"]\.\.\/fixtures\/help-company(\.js|\.ts)?['"]/);
    expect(codeOnly(src), 'the journey reads HELP_GUEST_LINK').toMatch(/\bHELP_GUEST_LINK\b/);
    const code = codeOnly(src);
    const helpTs = codeOnly(readFileSync(HELP_TS, 'utf8'));
    const answer = CARD.answer;
    const samples = [CARD.token, answer.candidate_first, answer.candidate_last, answer.role_title, answer.interview_at, answer.expires_at, ...answer.criteria.map((c) => c.label)];
    const w12Parts = ['You can give feedback', 'when the interview starts', 'Open this link again', 'This link expires'];
    for (const [where, text] of [[FILE, code], ['e2e/support/help.ts', helpTs]] as const) {
      expect(samples.filter((s) => text.toLowerCase().includes(s.toLowerCase())), `no token, name, role, date or criterion is written in ${where}`).toEqual([]);
      expect(peopleNames().filter((n) => new RegExp(`\\b${esc(n)}\\b`).test(text)), `no Sunbird Bakery person's name is written in ${where}`).toEqual([]);
      expect(w12Parts.filter((s) => text.includes(s)), `no part of W-12 or the expiry line is written in ${where}`).toEqual([]);
      expect(text, `no interview type is written in ${where}`).not.toMatch(/behaviou?ral|phone.screen|technical|culture.fit/i);
      expect(text, `no type code is written in ${where}`).not.toMatch(/BEHAVIORAL|PHONE_SCREEN|TECHNICAL|CULTURE_FIT/);
    }
    expect(code.match(/\d{4}-\d{2}-\d{2}|\b\d{1,2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \d{4}/g) ?? [], 'no date is written in the journey').toEqual([]);
    expect(code.match(/\b\d{1,2}:\d{2}\b/g) ?? [], 'no time is written in the journey').toEqual([]);
    expect(code, 'the journey types no title from HELP_PEOPLE').not.toMatch(/baker|Owner|payroll|assistant|driver/i);
  });

  test('AC-6 Phone and desktop fit: on the phone the heading in the top third, all of W-12 in the picture, no sideways scroll; on desktop the whole card', async ({ page, browser }) => {
    const { run } = await firstHelpRun();
    expectPassed(run, 'help run (npm run e2e:help)');
    for (const width of WIDTHS) {
      const ref = await reference(browser, width);
      const { viewport, headingTop, lastWord, w12Box, logoTop, frame, pageWidth, frameOverflowX } = ref.layout;
      expect(viewport, `[${width}] the reference has the journeys' size`).toEqual(projectUse(width).viewport);
      const inPicture = (b: { x: number; y: number; width: number; height: number }) =>
        b.x >= 0 && b.y >= 0 && b.x + b.width <= Math.min(viewport.width, frame.x + frame.width) + 0.5 && b.y + b.height <= Math.min(viewport.height, frame.y + frame.height) + 0.5;
      expect(inPicture(w12Box), `[${width}] the whole W-12 message is inside the picture (${JSON.stringify(w12Box)})`).toBe(true);
      expect(inPicture(lastWord) && lastWord.width > 0, `[${width}] W-12's last word "then." is inside the picture and not clipped (${JSON.stringify(lastWord)})`).toBe(true);
      expect(pageWidth, `[${width}] the page is no wider than the window`).toBeLessThanOrEqual(viewport.width);
      expect(frameOverflowX, `[${width}] the sign-in frame does not scroll sideways`).toBeLessThanOrEqual(0);
      if (width === 'phone') {
        expect(headingTop, `[phone] the heading is in the top third (${Math.round(viewport.height / 3)} px)`).toBeLessThanOrEqual(viewport.height / 3);
      } else {
        expect(logoTop, '[desktop] the card starts with the logo inside the picture').toBeGreaterThanOrEqual(0);
      }
      // The journey's picture is that page as it is: the heading and W-12 where the reference has them.
      await expectLikeReference(page, browser, run, width, ['heading', 'w12']);
      // The journey never scrolled the page or the frame, and the page was never wider than the window.
      expect(named(run, width, 'scroll').filter((s) => s !== '0,0,0,0'), `[${width}] the page and the frame never scroll`).toEqual([]);
      expect(named(run, width, 'wide'), `[${width}] the page is never wider than the window`).toEqual([]);
    }
  });

  test('AC-7 Same pictures every time: two help runs, and the retake script finds no change', async () => {
    expect(missingTools('compare', 'python3'), 'ImageMagick compare and python3 are installed (the retake script needs them)').toEqual([]);
    const one = (await firstHelpRun()).run;
    expectPassed(one, 'first help run');
    const two = (await secondHelpRun()).run;
    expectPassed(two, 'second help run');

    const repo = retakeRepo('iu43-retake-same');
    placeRun(one, FOLDER, repo.media);
    repo.commit('first help run');
    placeRun(two, FOLDER, repo.media);
    expect(repo.script('filter').trim(), 'help-retake.py filter reports no change, so no retake PR opens').toBe('changed=false');
  });

  test('AC-8 Pictures arrive by the retake PR: this PR adds none, and the retake lists exactly two new pictures and no video', async () => {
    const changed = prChanges('pepla-web/help/media');
    if (changed !== null && process.env['GITHUB_HEAD_REF'] !== 'help/retake' && process.env['GITHUB_BASE_REF'] !== 'main') {
      expect(changed, 'the pull request changes no file under pepla-web/help/media').toEqual([]);
    }

    expect(missingTools('python3'), 'python3 is installed').toEqual([]);
    const run = (await firstHelpRun()).run;
    expectPassed(run, 'help run (npm run e2e:help)');
    const repo = retakeRepo('iu43-retake-new');
    const base = repo.commit('develop before the retake');
    placeRun(run, FOLDER, repo.media);
    expect(repo.script('filter').trim(), 'the retake finds a change').toBe('changed=true');
    const head = repo.commit('retake');
    const body = join(repo.root, 'body.md');
    repo.script('body', '--repo', 'obsydian-tech/hr-portal', '--base', base, '--head', head, '--out', body);
    const text = readFileSync(body, 'utf8');

    const expected = WIDTHS.map((w) => `${w}/${FOLDER}/${PICTURE}.png`).sort();
    const pictures = [...text.matchAll(/^\| `([^`]+)` \| \(new\) \|/gm)].map((m) => m[1]).sort();
    expect(pictures, 'the retake PR lists the two pictures as new').toEqual(expected);
    const rows = [...text.matchAll(/^\| `([^`]+)` \|/gm)].map((m) => m[1]!);
    expect(rows.sort(), 'and no other picture').toEqual(expected);
    expect(rows.filter((r) => OTHER_FOLDERS.some((f) => r.includes(`/${f}/`))), 'nothing under sign-in/, who-is-starting/, checks-a-document/ or adds-an-employee/').toEqual([]);
    const videos = [...text.matchAll(/^- (?:\[([^\]]+)\]\([^)]*\)|`([^`]+)`) \((\w+)\)$/gm)].map((m) => `${m[1] ?? m[2]} (${m[3]})`);
    expect(videos, 'the retake PR lists no video').toEqual([]);
    expect(text, 'the retake PR names no .webm file').not.toMatch(/\.webm/);
  });

  test('AC-9 Nothing locked or built moves: no app file, no other journey, no import from src/, the locked suites still here', async () => {
    // The pull request that adds this journey (the card's build) changes no app file and no other journey.
    const journeys = prChanges('pepla-web/e2e/journeys');
    if (journeys !== null && journeys.includes(`pepla-web/e2e/journeys/${FILE}`)) {
      expect(journeys, 'the pull request adds this journey and changes no other journey').toEqual([`pepla-web/e2e/journeys/${FILE}`]);
      expect(prChanges('pepla-web/src'), 'the pull request changes no app file (score.page.ts included)').toEqual([]);
    }
    const src = source();
    if (src) {
      expect(src, 'the journey takes its picture with e2e/support/help.ts').toMatch(/from\s+['"]\.\.\/support\/help(\.js|\.ts)?['"]/);
      expect(src, 'the journey imports nothing from src/').not.toMatch(/from\s+['"][./]*src\//);
      expect(src, 'the journey does not import the app\'s environment or pages').not.toMatch(/environments\/environment|features\/score/);
    }
    // The locked HELP-01 to HELP-04, INT-UI-04, INT-UI-04.1, INT-UI-04.2 and REC-UI-03 tests run in this
    // same acceptance run and must stay green; the "Acceptance tests locked" check, green on the PR, is
    // what proves no file in this folder changed (support/journey-harness.ts included).
    for (const f of ['help-01.spec.ts', 'help-02.spec.ts', 'help-03.spec.ts', 'help-04.spec.ts', 'int-ui-04.spec.ts', 'int-ui-04.1.spec.ts', 'int-ui-04.2.spec.ts', 'rec-ui-03.spec.ts']) {
      expect(existsSync(join(__dirname, f)), `${f} is still here`).toBe(true);
    }
    expect(existsSync(join(WEB, 'src', 'app', 'features', 'score', 'score.page.ts')), 'the guest page is still there').toBe(true);
    const lock = readFileSync(join(REPO, '.github', 'workflows', 'acceptance-lock.yml'), 'utf8');
    expect(lock).toMatch(/name: Acceptance tests locked/);
    expect(lock).toMatch(/pepla-web\/e2e\/acceptance\//);
  });
});
