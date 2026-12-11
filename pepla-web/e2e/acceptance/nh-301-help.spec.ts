import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';
import * as company from '../fixtures/help-company';
import { HELP_TODAY } from '../support/help';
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
import { AGENT_API, CARD as SCHEDULE, COGNITO, EMPLOYEES_API, TALENT_API, apiOf, type Answer, type Call, type ShotFacts } from './support/nh-288-help';
import { CARD as MOVE } from './support/nh-299-help';
import { AYESHA, AYESHA_VOTE, BOOKED, CARD, FOLDER, LOCKED_EXPORTS, NEVER, PICTURES, READS, SHOWS, SIGNED, TAB_OF, signedProbe, watcher } from './support/nh-301-help';
import { MW } from './support/nh-301-b/world';
import { contract } from './support/rec-ui/harness';

/**
 * NH-301 step C · Help pictures: The hiring manager's page (Jira NH-301, REC-UI-03 step 5).
 * One test per acceptance criterion, written from the card before any code.
 * Spec: /mnt/project-files/onboarding-cards/specs/NH-301.md, "Step C" (9 Dec 2026): journey e2e/journeys/hiring-manager-page.e2e.ts, no
 * backend, Sunbird Bakery, a manager-only login, every other outside host refused, no video, pictures 01-my-tasks, 02-my-candidates and
 * 03-decisions at 1440x900 and 390x844. Where the spec is silent, cards/nh-301-help.md says what these tests take (T-C1 up).
 *
 * The card's work is that journey: Ayesha Patel (the `manager` group only, Recruitment on) signs in at the end of Zanele Khumalo's
 * Behavioral interview and reads her three tabs. These tests run it the way CI does (normal run: `npm run e2e`; help run: `npm run e2e:help`)
 * through support/journey-harness.ts, and check what it does and what it writes. The help run goes through the recorder with
 * support/nh-288-help.ts's `watcher`, which sees every request the page makes and, at each picture, the page's facts. They run once, in the
 * desktop-1280 project, and check the journey's desktop and phone runs themselves. No-backend run only. Needs ImageMagick (`compare`) and
 * python3, like HELP-01.
 *
 * These files are locked once accepted: see ./README.md and cards/nh-301-help.md.
 * Child lock nh-301-help.1 (NH-346, onboarding-cards/specs/NH-346.md): My tasks also reads her own flags, so AC-C4 allows five signed-in
 * reads (READS gains `talent GET /v1/intelligence/tiles`) and checks that answer is the card's HELP_MANAGER_TILES, an empty list, so the
 * pictures do not change. Nothing else in this file changed.
 */

const FILE = 'hiring-manager-page.e2e.ts';
const TITLE = 'The hiring manager\'s page';
const JOURNEY = join(WEB, 'e2e', 'journeys', FILE);
const FIXTURE = join(WEB, 'e2e', 'fixtures', 'help-company.ts');
const HELP_TS = join(WEB, 'e2e', 'support', 'help.ts');
const OTHER_FOLDERS = ['sign-in', 'who-is-starting', 'checks-a-document', 'adds-an-employee', 'guest-before-interview', 'gets-ready', 'schedule-an-interview', 'cancel-an-interview', 'read-the-panel-scores', 'move-a-candidate', 'guest-gives-feedback'];
const R = SCHEDULE.HELP_ZANELE_RECORD;
const M = CARD.HELP_MANAGER;
const FULL = `${M.givenName} ${M.familyName}`;
const TEXTS = [SHOWS.title, SHOWS.hello, SHOWS.things, SHOWS.task, SHOWS.taskMeta, SHOWS.capture, SHOWS.due, ...SHOWS.names, SHOWS.decisionsHeading, SHOWS.empty, SHOWS.hire];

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
    const run = await runJourney(FILE, { help: false, base: front.url, tag: 'n301h-normal' });
    return { run, wrote: diffSnapshots(before, mediaSnapshot()) };
  } finally {
    await front.close();
  }
});
/** A help run, and every file it left anywhere under help/media once the harness put its folder back. */
const watchedHelpRun = (tag: string) => async () => {
  const before = mediaSnapshot();
  const run = await helpRun(FILE, FOLDER, tag, watcher(TEXTS));
  return { run, elsewhere: diffSnapshots(before, mediaSnapshot()) };
};
const firstHelpRun = once(watchedHelpRun('n301h-help-1'));
const secondHelpRun = once(async () => {
  await firstHelpRun();
  return watchedHelpRun('n301h-help-2')();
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

/** Requests the journey must not let through, asked without the page's sign-in (AC-C4). Each is asked once by every page the journey opens. */
const ESCAPES = [
  ['another host', ESCAPE_URL],
  ['Cognito beyond the sign-in fake (identity pools)', 'https://cognito-identity.af-south-1.amazonaws.com/'],
  ['Postmark (an email leaving)', 'https://api.postmarkapp.com/email'],
  ['an AI route on the talent-flow API', `${TALENT_API}/v1/ai/summary`],
  ['Ask Batsi', `${AGENT_API}/v1/chats`],
  ['the agent API\'s proposals', `${AGENT_API}/agent/v1/actions`],
  ['the Roles list', `${TALENT_API}/v1/roles`],
  ['a candidate\'s record', `${TALENT_API}/v1/candidates/${R.id}`],
  ['a /v1/employees route', `${EMPLOYEES_API}/v1/employees`],
] as const;
const escapeRuns = ESCAPES.map(([, url], i) => probeRun(`n301h-escape-${i}`, { kind: 'escape', url }));
/** The same kind of requests and every kind of write, sent with the page's own sign-in (support/nh-301-help.ts `signedProbe`). */
const signedRuns = SIGNED.map(([, method, path, body], i) => probeRun(`n301h-signed-${i}`, { kind: 'record', extra: signedProbe(method, path, body) }));

const source = () => (existsSync(JOURNEY) ? readFileSync(JOURNEY, 'utf8') : '');
function why(run: Run): string {
  const errors = run.results.filter((r) => r.error).map((r) => `[${r.project}] ${r.error}`);
  return errors.length ? errors.join('\n').slice(0, 3000) : run.output.slice(-1500);
}
function expectPassed(run: Run, what: string): void {
  expect(run.results.length, `${what}: the journey ${FILE} exists and ran\n${why(run)}`).toBeGreaterThan(0);
  expect(passedOnBoth(run), `${what}: the journey passes on desktop and phone\n${why(run)}`).toBe(true);
}
const picture = (run: HelpRun, width: Width, name: string) => join(run.dir, width, FOLDER, `${name}.png`);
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
const named = (run: HelpRun, width: Width, type: string): string[] => eventsFor(run, width).filter((e) => (e.type as string) === type).map((e) => e.name);
const calls = (run: HelpRun, width: Width) => named(run, width, 'call').map((n) => JSON.parse(n) as Call);
const answers = (run: HelpRun, width: Width) => named(run, width, 'answer').map((n) => JSON.parse(n) as Answer);
const shots = (run: HelpRun, width: Width) => named(run, width, 'facts').map((n) => JSON.parse(n) as ShotFacts);

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const sha = (v: unknown) => createHash('sha256').update(JSON.stringify(typeof v === 'function' ? (v as () => unknown)() : v)).digest('hex');
type Place = { top: number; bottom: number; inside: boolean; uncovered: boolean };
function expectInPicture(c: Place | null | undefined, what: string): void {
  expect(c, `${what} is on the page`).toBeTruthy();
  expect(c!.inside, `${what} is wholly inside the picture (top ${c!.top}, bottom ${c!.bottom})`).toBe(true);
  expect(c!.uncovered, `${what} is not under the top bar or anything else`).toBe(true);
}
/** A tab's words without its count (the page shows "My candidates 3"; the count is checked on its own). */
const tabWords = (name: string) => name.replace(/\s*\d+$/, '').trim();

/** The server's own rules, loaded as the server loads them (AC-C5). */
type Due = { feedbackDueAt: (at: string, sla?: unknown) => string | null };
type Progress = { requiredInterviews: (settings: unknown, row: unknown, done: Set<string>) => { done: number; total: number; incomplete: boolean }; decisionDeciderOf: (settings: unknown, row: unknown) => string };
type Settings = { DEFAULTS: Record<string, unknown> };
const load = <T>(...p: string[]) => import(pathToFileURL(join(REPO, 'lambda', ...p)).href) as Promise<T>;

// ---------------------------------------------------------------- tests

test.describe('NH-301 step C Help pictures: The hiring manager\'s page', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(ON_DEV, 'No-backend run only: the journey answers every read in the browser.');
    test.skip(testInfo.project.name !== 'desktop-1280', 'Runs the journey once; it checks the desktop and phone runs itself.');
    testInfo.setTimeout(25 * 60_000);
  });

  test('AC-C1 The journey passes in the normal run on desktop and phone and writes nothing to help/media', async () => {
    const { run, wrote } = await normalRun();
    expectPassed(run, 'normal run (npm run e2e)');
    expect(run.results.map((r) => r.title), 'the journey test is named as the card\'s help topic').toContain(TITLE);
    expect(wrote, 'the normal run writes nothing to help/media').toEqual([]);
  });

  test('AC-C2 Exactly three pictures per width, hiring-manager-page/01-my-tasks, 02-my-candidates and 03-decisions, no video, nothing else; the same every time; they arrive by the retake PR', async () => {
    const { run, elsewhere } = await firstHelpRun();
    expectPassed(run, 'help run (npm run e2e:help)');
    for (const width of WIDTHS) {
      expect(filesIn(run, width), `help/media/${width}/${FOLDER}/ holds exactly the three pictures`).toEqual(PICTURES.map((p) => `${p}.png`));
      const use = projectUse(width);
      expect(use.viewport, `[${width}] the journeys' size`).toEqual(width === 'phone' ? { width: 390, height: 844 } : { width: 1440, height: 900 });
      for (const p of PICTURES) {
        expect(pngSize(picture(run, width, p)), `[${width}] ${p}.png size`).toEqual({ width: use.viewport.width * use.deviceScaleFactor, height: use.viewport.height * use.deviceScaleFactor });
      }
    }
    expect(elsewhere, 'the help run writes nothing under help/media outside the two hiring-manager-page folders (no video, no other picture)').toEqual([]);

    // The same pictures every time: a second help run, and the retake script finds no change.
    expect(missingTools('compare', 'python3'), 'ImageMagick compare and python3 are installed (the retake script needs them)').toEqual([]);
    const two = (await secondHelpRun()).run;
    expectPassed(two, 'second help run');
    const same = retakeRepo('n301h-retake-same');
    placeRun(run, FOLDER, same.media);
    same.commit('first help run');
    placeRun(two, FOLDER, same.media);
    expect(same.script('filter').trim(), 'help-retake.py filter reports no change, so no retake PR opens').toBe('changed=false');

    // The pictures arrive by the retake PR: this PR adds none, and the retake lists exactly the six as new, and no video.
    const changed = prChanges('pepla-web/help/media');
    if (changed !== null && process.env['GITHUB_HEAD_REF'] !== 'help/retake' && process.env['GITHUB_BASE_REF'] !== 'main') {
      expect(changed, 'the pull request changes no file under pepla-web/help/media').toEqual([]);
    }
    const repo = retakeRepo('n301h-retake-new');
    const base = repo.commit('develop before the retake');
    placeRun(run, FOLDER, repo.media);
    expect(repo.script('filter').trim(), 'the retake finds a change').toBe('changed=true');
    const head = repo.commit('retake');
    const body = join(repo.root, 'body.md');
    repo.script('body', '--repo', 'obsydian-tech/hr-portal', '--base', base, '--head', head, '--out', body);
    const text = readFileSync(body, 'utf8');
    const expected = WIDTHS.flatMap((w) => PICTURES.map((p) => `${w}/${FOLDER}/${p}.png`)).sort();
    const fresh = [...text.matchAll(/^\| `([^`]+)` \| \(new\) \|/gm)].map((m) => m[1]).sort();
    expect(fresh, 'the retake PR lists the six pictures as new').toEqual(expected);
    const rows = [...text.matchAll(/^\| `([^`]+)` \|/gm)].map((m) => m[1]!);
    expect(rows.sort(), 'and no other picture').toEqual(expected);
    expect(rows.filter((r) => OTHER_FOLDERS.some((f) => r.includes(`/${f}/`))), 'nothing in another journey\'s folder').toEqual([]);
    const videos = [...text.matchAll(/^- (?:\[([^\]]+)\]\([^)]*\)|`([^`]+)`) \((\w+)\)$/gm)].map((m) => `${m[1] ?? m[2]} (${m[3]})`);
    expect(videos, 'the retake PR lists no video').toEqual([]);
    expect(text, 'the retake PR names no .webm file').not.toMatch(/\.webm/);
  });

  test('AC-C3 Each picture shows her page on its own tab, read on 3 Mar 2026 at 11:00: the card\'s rows, never loading or failed, nothing under the top bar, no sideways scroll, the phone\'s menu closed', async () => {
    const { run } = await firstHelpRun();
    expectPassed(run, 'help run (npm run e2e:help)');
    for (const width of WIDTHS) {
      const all = shots(run, width);
      expect(all.length, `[${width}] three pictures, each right after a caption step (the watcher saw help.shot take the caption down three times)`).toBe(PICTURES.length);
      const clocks = named(run, width, 'clock').map(Number);
      expect(clocks.length, `[${width}] the clock script saw the same three pictures`).toBe(PICTURES.length);
      for (const c of clocks) expect(new Date(c).toISOString(), `[${width}] the page clock reads 3 Mar 2026 11:00 (HELP_MANAGER_TODAY), not HELP_TODAY`).toBe(CARD.HELP_MANAGER_TODAY.toISOString());
      for (const [i, p] of PICTURES.entries()) {
        const f = all[i]!;
        const w = `[${width}] ${p}`;
        // Where: her page, her own frame, the picture's tab chosen.
        expect(f.path, `${w}: on her page`).toBe('/hire/mine');
        expect(f.dialog, `${w}: no dialog, drawer or open menu`).toBeNull();
        expect(f.busy, `${w}: nothing is still loading (no skeleton, nothing busy)`).toBe(false);
        expect(f.errors, `${w}: no field error or error summary`).toEqual([]);
        expect(f.wide, `${w}: the page is no wider than the window`).toBe(false);
        for (const n of NEVER) expect(f.mainText, `${w}: never "${n}"`).not.toContain(n);
        const chosen = f.tabs.filter((t) => t.selected).map((t) => tabWords(t.name));
        expect(chosen, `${w}: the "${TAB_OF[p]}" tab is the chosen tab`).toEqual([TAB_OF[p]]);
        expect(f.tabs.map((t) => tabWords(t.name)), `${w}: her three tabs, in order`).toEqual([...MW.tabs]);
        const tab = f.controls.find((c) => c.kind === 'tab' && tabWords(c.name) === TAB_OF[p]);
        expectInPicture(tab, `${w}: the chosen tab`);
        expectInPicture(f.at[SHOWS.title], `${w}: the heading "${SHOWS.title}"`);
        expectInPicture(f.at[SHOWS.hello], `${w}: "${SHOWS.hello}"`);
        expect(f.mainText, `${w}: no HR words (her own frame)`).not.toMatch(/Ask Batsi|Documents to check|New employees/);

        if (p === '01-my-tasks') {
          for (const t of [SHOWS.things, SHOWS.task, SHOWS.taskMeta, SHOWS.capture, SHOWS.due]) expectInPicture(f.at[t], `${w}: "${t}"`);
          expect(f.mainText, `${w}: "${SHOWS.tasksHeading}" card with one row`).toContain(`${SHOWS.tasksHeading} ${SHOWS.things}`);
          expect(f.mainText, `${w}: the empty line is not shown`).not.toContain(SHOWS.empty);
        }
        if (p === '02-my-candidates') {
          const order = SHOWS.names.map((n) => f.mainText.indexOf(n));
          expect(order.every((x) => x >= 0), `${w}: her three candidates are listed`).toBe(true);
          expect([...order].sort((a, b) => a - b), `${w}: in the server's order`).toEqual(order);
          expect(f.mainText, `${w}: the candidate who was not hired is not listed`).not.toContain(SHOWS.notHired);
          expectInPicture(f.at[SHOWS.names[0]], `${w}: the first candidate, "${SHOWS.names[0]}"`);
          if (width === 'desktop') for (const n of SHOWS.names) expectInPicture(f.at[n], `${w}: "${n}"`);
          for (const s of SHOWS.stages) expect(f.mainText, `${w}: the stage "${s}"`).toContain(s);
          expect(f.mainText, `${w}: no task row on this tab`).not.toContain(SHOWS.task);
        }
        if (p === '03-decisions') {
          expectInPicture(f.at[SHOWS.decisionsHeading], `${w}: the heading "${SHOWS.decisionsHeading}"`);
          expectInPicture(f.at[SHOWS.empty], `${w}: "${SHOWS.empty}"`);
          for (const n of SHOWS.names) expect(f.mainText, `${w}: nobody is listed ("${n}" is not)`).not.toContain(n);
        }
        // The sidebar: open beside the page on desktop, closed behind the menu button on the phone.
        if (width === 'desktop') expectInPicture(f.at[SHOWS.hire], `${w}: the sidebar's "${SHOWS.hire}" group`);
        else expect(f.at[SHOWS.hire]?.inside ?? false, `${w}: the sidebar is closed on the phone`).toBe(false);
      }
      expect(named(run, width, 'wide'), `[${width}] the page is never wider than the window`).toEqual([]);
    }
    // The tab counts the page shows are the card's.
    for (const width of WIDTHS) {
      const f = shots(run, width)[0]!;
      expect(f.tabs.map((t) => t.name.replace(/\s*(\d+)$/, ' $1').trim()), `[${width}] the counts: 1 task, 3 candidates, none at 0`).toEqual(['My tasks 1', 'My candidates 3', 'Decisions']);
    }
  });

  test('AC-C4 Only her five signed-in reads leave, no write at all; another host, Cognito, AI or Batsi route, the Roles list, offers, a record, the HR count, another list filter, or any write fails the journey', async () => {
    const { run } = await firstHelpRun();
    expectPassed(run, 'help run (npm run e2e:help)');
    for (const width of WIDTHS) {
      const seen = calls(run, width);
      expect(seen.length, `[${width}] the watcher saw the page's requests`).toBeGreaterThan(0);
      const wrong: string[] = [];
      const reached = new Set<string>();
      for (const c of seen) {
        const u = new URL(c.u);
        if (/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(u.host)) continue; // the app itself
        if (['fonts.googleapis.com', 'fonts.gstatic.com'].includes(u.host)) continue; // the web fonts
        if (COGNITO.test(c.u)) { if (c.m !== 'POST' || c.auth) wrong.push(`${c.m} ${c.u} (Cognito: POST without an Authorization header only)`); continue; }
        const api = apiOf(u);
        if (!api) { wrong.push(`${c.m} ${c.u} (another host)`); continue; }
        const key = `${api} ${c.m} ${u.pathname}${u.search}`;
        if (c.auth !== 'Bearer token') wrong.push(`${key} without a Bearer token`);
        if (!(READS as readonly string[]).includes(key)) wrong.push(`${key} (not one of her five reads)`);
        reached.add(key);
      }
      expect(wrong, `[${width}] nothing leaves but her five signed-in reads and the Cognito fake's sign-in`).toEqual([]);
      for (const m of READS) expect(reached.has(m), `[${width}] the page made "${m}"`).toBe(true);

      // The answers the page got are the card's.
      const got = answers(run, width);
      const of = (path: string, search: string) => got.filter((a) => a.m === 'GET' && new URL(a.u).pathname === path && new URL(a.u).search === search);
      for (const [what, list, want] of [
        ['the feedback-due read', of('/v1/feedback-due', ''), CARD.HELP_MANAGER_TASKS],
        ['her candidates', of('/v1/candidates', '?mine=true&limit=100'), CARD.HELP_MANAGER_CANDIDATES],
        ['her decisions', of('/v1/candidates', '?mine=true&awaiting_decision=true&limit=100'), CARD.HELP_MANAGER_DECISIONS],
        ['her flags (child lock nh-301-help.1)', of('/v1/intelligence/tiles', ''), CARD.HELP_MANAGER_TILES],
      ] as const) {
        expect(list.length, `[${width}] ${what} was answered`).toBeGreaterThan(0);
        for (const a of list) {
          expect(a.status, `[${width}] ${what} answered 200`).toBe(200);
          expect(JSON.parse(a.body || '{}'), `[${width}] ${what}: the card's answer`).toEqual(want);
        }
      }
    }

    // A request to any other host or route, without or with the page's sign-in, or any write, fails the journey on both widths.
    const plain = (await normalRun()).run;
    expectPassed(plain, 'normal run');
    for (const [i, [what, url]] of ESCAPES.entries()) {
      const r = await escapeRuns[i]!();
      expect(failedOnBoth(r), `when the page asks ${what} (${url}), the journey fails on desktop and phone\n${r.results.map((x) => `[${x.project}] ${x.status}`).join(', ')}`).toBe(true);
    }
    for (const [i, [what, method, path]] of SIGNED.entries()) {
      const r = await signedRuns[i]!();
      expect(failedOnBoth(r), `when the page sends, signed in, ${what} (${method} ${path}), the journey fails on desktop and phone\n${r.results.map((x) => `[${x.project}] ${x.status}`).join(', ')}`).toBe(true);
    }
  });

  test('AC-C5 Data only from the new fixture exports, built on the older ones and as the server answers her; nothing typed in the journey or help.ts; older exports unchanged; no caption of its own, no video', async () => {
    const all = company as Record<string, unknown>;
    for (const [name, value] of Object.entries(CARD)) expect(all[name], `help-company.ts exports ${name} exactly as the card says`).toEqual(value);

    // The story holds together: Ayesha is HELP_PEOPLE's manager, the role's hiring manager and the booked interview's panel person.
    const people = company.HELP_PEOPLE as ReadonlyArray<{ key: string; name: string; role: string; email: string }>;
    const manager = people.find((p) => p.key === 'manager')!;
    expect(FULL, 'she is HELP_PEOPLE\'s manager').toBe(manager.name);
    expect(M.email).toBe(manager.email);
    expect(manager.role).toBe('Manager');
    expect(M.groups, 'the manager group and nothing else (a manager-only login)').toEqual(['manager']);
    expect(M.modules, 'Sunbird Bakery\'s modules, Recruitment on').toEqual([...SCHEDULE.HELP_RECRUITER.modules]);
    expect(M.modules).toContain('recruitment');
    expect(M.password, 'her own made-up password').not.toBe(SCHEDULE.HELP_RECRUITER.password);
    expect(AYESHA.name, 'the booked interview\'s panel person').toBe(FULL);
    expect(MOVE.HELP_SHOP_ROLE.hiring_manager_id, 'the Shop assistant role\'s hiring manager').toBe(AYESHA.person_id);
    expect(MOVE.HELP_SHOP_ROLE.hiring_manager_name).toBe(FULL);

    // The clock: the end of the booked interview, after help mode's day and before her vote in the panel scores pictures.
    const today = CARD.HELP_MANAGER_TODAY.getTime();
    expect(today, 'the clock is the interview\'s start plus its length').toBe(Date.parse(BOOKED.at) + BOOKED.length_minutes * 60_000);
    expect(today, 'before she gives her feedback').toBeLessThan(Date.parse(AYESHA_VOTE.createdAt));
    expect(AYESHA_VOTE.voterId, 'the first vote of the panel scores is hers').toBe(AYESHA.person_id);
    expect(today, 'not help mode\'s own clock').toBeGreaterThan(HELP_TODAY.getTime());

    // My tasks: feedback-due.mjs's item for the booked interview, due when feedbackDueAt says with nothing saved.
    const { feedbackDueAt } = await load<Due>('shared', 'feedback-due.mjs');
    const settings = await load<Settings>('shared', 'recruitment-settings.mjs');
    const item = CARD.HELP_MANAGER_TASKS.items[0]!;
    expect(CARD.HELP_MANAGER_TASKS.items.length, 'one thing needs her').toBe(1);
    expect(item.due_at, 'due as the server works it out (feedbackDueAt, default settings)').toBe(feedbackDueAt(BOOKED.at, (settings.DEFAULTS as { SLA_THRESHOLDS: unknown }).SLA_THRESHOLDS));
    expect(item.due_at, 'and with no setting saved at all').toBe(feedbackDueAt(BOOKED.at, undefined));
    expect(Date.parse(item.due_at), 'still open at the picture').toBeGreaterThan(today);
    expect(BOOKED.panel.map((p) => p.person_id), 'she is on its panel').toEqual([AYESHA.person_id]);
    expect(BOOKED.status, 'the interview is still Scheduled until the votes are in').toBe('SCHEDULED');

    // My candidates: the board after the move and the Not hired, each row hers; the counts before the filters.
    const after = MOVE.HELP_SHOP_CANDIDATES.after;
    expect(CARD.HELP_MANAGER_CANDIDATES.candidates, 'the board\'s rows after the Not hired, mine true').toEqual(after.candidates.map((r) => ({ ...r, mine: true })));
    expect(CARD.HELP_MANAGER_CANDIDATES.candidates.every((r) => r.hiring_manager_id === AYESHA.person_id), 'each row is a candidate of hers').toBe(true);
    expect(CARD.HELP_MANAGER_CANDIDATES.counts, 'the counts: the board\'s, mine = every live row').toEqual({ ...after.counts, mine: after.candidates.length });
    expect(CARD.HELP_MANAGER_CANDIDATES.candidates.map((r) => r.name)).toEqual([...SHOWS.names]);
    expect(MOVE.HELP_NOT_HIRED_FORM.candidate).toBe(SHOWS.notHired);

    // Decisions: nobody, by the server's own rule A1 (a junior needs a Phone screen; the Behavioral is not done), with the same counts.
    const P = await load<Progress>('shared', 'recruitment-actions', 'candidate-progress.mjs');
    const zanele = { positionLevel: R.level };
    expect(P.decisionDeciderOf(settings.DEFAULTS, zanele), 'with nothing saved the hiring manager may decide (HR_OR_HM)').toBe('HR_OR_HM');
    expect(P.requiredInterviews(settings.DEFAULTS, zanele, new Set()).incomplete, 'Zanele still needs her required interview').toBe(true);
    expect(P.requiredInterviews(settings.DEFAULTS, zanele, new Set([BOOKED.type])).incomplete, 'even once the Behavioral is done').toBe(true);
    expect(CARD.HELP_MANAGER_DECISIONS, 'nobody waits for her decision').toEqual({ candidates: [], counts: CARD.HELP_MANAGER_CANDIDATES.counts });
    expect(after.candidates.filter((r) => r.stage === 'INTERVIEW').map((r) => r.id), 'Zanele is the only one at Interview').toEqual([R.id]);

    // Every answer matches api/openapi.yaml.
    const doc = contract().doc as { paths: Record<string, Record<string, { responses?: Record<string, { content?: Record<string, { schema?: unknown }> }> }>> };
    for (const [path, body] of [['/v1/feedback-due', CARD.HELP_MANAGER_TASKS], ['/v1/candidates', CARD.HELP_MANAGER_CANDIDATES], ['/v1/candidates', CARD.HELP_MANAGER_DECISIONS]] as const) {
      const schema = doc.paths[path]?.['get']?.responses?.['200']?.content?.['application/json']?.schema;
      expect(schema, `api/openapi.yaml describes GET ${path}`).toBeTruthy();
      expect(contract().check(schema, body), `the answer to GET ${path} matches api/openapi.yaml`).toEqual([]);
    }

    // Older exports stay exactly as they were, and nothing is declared twice.
    for (const [name, hash] of Object.entries(LOCKED_EXPORTS)) {
      expect(name in all, `help-company.ts still exports ${name}`).toBe(true);
      expect(sha(all[name]), `${name} is exactly as it was`).toBe(hash);
    }
    expect(HELP_TODAY.toISOString(), 'HELP_TODAY is unchanged').toBe('2026-03-02T07:00:00.000Z');
    const fixture = codeOnly(readFileSync(FIXTURE, 'utf8'));
    for (const literal of [R.id, BOOKED.id, AYESHA.person_id, M.email, FULL, M.givenName, 'INTERVIEW_FEEDBACK']) {
      expect(fixture.match(new RegExp(`['"\`]${esc(literal)}['"\`]`, 'g'))?.length ?? 0, `help-company.ts writes "${literal}" at most once: the new exports use the older ones, they do not copy them`).toBeLessThanOrEqual(1);
    }
    for (const t of [BOOKED.at, CARD.HELP_MANAGER_TODAY.toISOString(), item.due_at, '2026-03-03T11:00:00+02:00', '2026-03-05T10:00:00+02:00']) {
      expect(fixture.match(new RegExp(`['"\`]${esc(t)}['"\`]`, 'g'))?.length ?? 0, `help-company.ts writes the time "${t}" at most once (the clock and the due time are worked out from the booked interview)`).toBeLessThanOrEqual(t === BOOKED.at ? 1 : 0);
    }

    // The sample values live in help-company.ts, not in the journey or in help.ts.
    const src = source();
    expect(src, `${FILE} exists`).not.toBe('');
    expect(src, 'data come from e2e/fixtures/help-company.ts').toMatch(/from\s+['"]\.\.\/fixtures\/help-company(\.js|\.ts)?['"]/);
    const journey = codeOnly(src);
    for (const name of Object.keys(CARD)) expect(journey, `the journey reads ${name}`).toMatch(new RegExp(`\\b${name}\\b`));
    expect(journey, 'the journey sets the page clock to HELP_MANAGER_TODAY').toMatch(/clock\.setFixedTime\(\s*HELP_MANAGER_TODAY\s*\)/);
    const helpTs = codeOnly(readFileSync(HELP_TS, 'utf8'));
    const samples = [
      R.id, FULL, M.givenName, M.familyName, M.email, M.password, R.firstName, R.lastName, R.role_title, BOOKED.id, AYESHA.person_id,
      'perm-recruitment', 'recruitment', 'hr_staff', R.role_id, ...SHOWS.names, SHOWS.notHired, SHOWS.task, SHOWS.taskMeta, SHOWS.hello, SHOWS.due,
    ];
    for (const [where, text] of [[FILE, journey], ['e2e/support/help.ts', helpTs]] as const) {
      expect(samples.filter((s) => new RegExp(`(^|[^\\w-])${esc(s)}($|[^\\w-])`).test(text)), `no name, email, id, password, group, module, role or row of the card is written in ${where}`).toEqual([]);
      expect(peopleNames().filter((n) => new RegExp(`\\b${esc(n)}\\b`).test(text)), `no Sunbird Bakery person's name is written in ${where}`).toEqual([]);
      expect(text, `no type, stage or kind code is written in ${where}`).not.toMatch(/BEHAVIORAL|PHONE_SCREEN|INTERVIEW_FEEDBACK|\bAPPLIED\b|\bSCREENING\b|\bINTERVIEW\b|NOT_HIRED|HR_OR_HM/);
    }
    expect(journey, 'the journey does not write the manager group (it signs in with HELP_MANAGER.groups)').not.toMatch(/['"`]manager['"`]/);
    expect(journey.match(/\d{4}-\d{2}-\d{2}|\b\d{1,2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \d{4}|\b\d{2} (Jan|Feb|Mar)\b/g) ?? [], 'no date is written in the journey').toEqual([]);
    expect(journey.match(/\b\d{1,2}:\d{2}\b/g) ?? [], 'no time is written in the journey').toEqual([]);
    expect(journey.match(/\bsunbird-[a-z0-9-]+/g) ?? [], 'no id is written in the journey').toEqual([]);
    expect(journey.match(/['"`](My tasks|My candidates|Decisions) \d+['"`]/g) ?? [], 'no tab count is written in the journey (it comes from the fixture)').toEqual([]);
    expect(journey.match(/\b\d+ (things? needs? you|active candidates?)\b|Due in/g) ?? [], 'no count line or due words are written in the journey').toEqual([]);

    // No caption is typed: the journey uses the help.ts helpers, never help.step or the caption element, and keeps no video.
    expect(journey, 'the journey shows no caption of its own (help.step)').not.toMatch(/\.step\s*\(/);
    expect(journey, 'the journey does not touch the caption').not.toMatch(/__help_caption/);
    expect(journey, 'the journey keeps no video (help.noVideo)').toMatch(/\bhelp\.noVideo\(\s*\)/);
    expect(journey, 'the journey names no video').not.toMatch(/\bhelp\.video\(/);
    const { run } = await firstHelpRun();
    expectPassed(run, 'help run (npm run e2e:help)');
    for (const width of WIDTHS) {
      const captions = named(run, width, 'caption');
      expect(captions.length, `[${width}] the journey shows captions`).toBeGreaterThan(0);
      const verb = width === 'phone' ? 'Tap' : 'Click';
      const other = width === 'phone' ? 'Click' : 'Tap';
      expect(captions.filter((c) => !new RegExp(`^(${verb}|Enter|Choose|Scroll to) \\S`).test(c)), `[${width}] every caption has a help.ts helper's form ("${verb} …", "Enter …", "Choose …", "Scroll to …")`).toEqual([]);
      expect(captions.filter((c) => c.startsWith(`${other} `)), `[${width}] no "${other}" caption on this width`).toEqual([]);
      expect(captions.some((c) => c.startsWith(`${verb} My candidates`)), `[${width}] the step to the second tab: "${verb} My candidates"`).toBe(true);
      expect(captions.some((c) => c.startsWith(`${verb} Decisions`)), `[${width}] the step to the third tab: "${verb} Decisions"`).toBe(true);
    }
  });

  test('AC-C6 Nothing locked or built moves: no app file, no other journey, help.ts and the fixture only added to, the older help suites still here', async () => {
    const git = (...args: string[]) => execFileSync('git', args, { cwd: REPO, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    // These rules are for the pull request that adds the journey (NH-301 step C): once the journey is in develop, a later card may change any of them.
    const base = (() => {
      try { return process.env['GITHUB_ACTIONS'] === 'true' ? 'HEAD^1' : git('merge-base', 'origin/develop', 'HEAD'); } catch { return null; }
    })();
    const isNew = (() => {
      if (!base) return true;
      try { git('cat-file', '-e', `${base}:pepla-web/e2e/journeys/${FILE}`); return false; } catch { return true; }
    })();
    const journeys = prChanges('pepla-web/e2e/journeys');
    if (journeys !== null && journeys.includes(`pepla-web/e2e/journeys/${FILE}`) && isNew) {
      expect(journeys, 'the pull request adds this journey and changes no other journey').toEqual([`pepla-web/e2e/journeys/${FILE}`]);
      expect(prChanges('pepla-web/src'), 'the pull request changes no app file').toEqual([]);
      if (base) {
        for (const f of ['pepla-web/e2e/support/help.ts', 'pepla-web/e2e/fixtures/help-company.ts']) {
          const removed = git('diff', '--numstat', base, '--', f).split('\n').filter(Boolean).map((l) => Number(l.split('\t')[1]));
          expect(removed.every((n) => n === 0), `${f} is only added to (no line removed or changed)`).toBe(true);
        }
      }
    }
    for (const j of ['schedule-an-interview.e2e.ts', 'read-the-panel-scores.e2e.ts', 'move-a-candidate.e2e.ts']) {
      expect(existsSync(join(WEB, 'e2e', 'journeys', j)), `the journey ${j} this story follows is still here`).toBe(true);
    }

    const text = source();
    expect(text, `${FILE} exists`).not.toBe('');
    expect(text, 'the journey takes its pictures with e2e/support/help.ts').toMatch(/from\s+['"]\.\.\/support\/help(\.js|\.ts)?['"]/);
    expect(text, 'the journey signs in with the locked Cognito fake, imported, not copied').toMatch(/from\s+['"]\.\.\/acceptance\/support\/cognito-fake(\.js|\.ts)?['"]/);
    const fromSrc = [...text.matchAll(/from\s+['"]([./]*src\/[^'"]+)['"]/g)].map((m) => m[1]!);
    expect(fromSrc.filter((p) => !/src\/environments\/environment(\.ts)?$/.test(p)), 'the journey imports nothing from src/ but the environment\'s addresses').toEqual([]);
    expect(codeOnly(text), 'the journey does not edit help.ts\'s modules answer for everyone: its own route answers for this journey').not.toMatch(/unroute/);

    // The locked tests this card leans on are still here; they run in this same acceptance run and must stay green,
    // and the "Acceptance tests locked" check, green on the PR, proves no file in this folder changed.
    for (const f of ['help-01.spec.ts', 'help-02.spec.ts', 'help-03.spec.ts', 'help-04.spec.ts', 'help-05.spec.ts', 'int-ui-04.3.spec.ts', 'nh-288-help.spec.ts', 'nh-290-help.spec.ts', 'nh-295-help.spec.ts', 'nh-299-help.spec.ts', 'nh-302-help.spec.ts', 'nh-301-page.spec.ts']) {
      expect(existsSync(join(__dirname, f)), `${f} is still here`).toBe(true);
    }
    const lock = readFileSync(join(REPO, '.github', 'workflows', 'acceptance-lock.yml'), 'utf8');
    expect(lock).toMatch(/name: Acceptance tests locked/);
    expect(lock).toMatch(/pepla-web\/e2e\/acceptance\//);
  });
});
