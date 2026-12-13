import { execFileSync } from 'node:child_process'; // child lock nh-288-help.2
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect, test } from '@playwright/test';
import * as company from '../fixtures/help-company';
import { ON_DEV } from './support/fixtures';
import { codeOnly, peopleNames } from './support/help-02';
import { LOCKED_JOURNEYS } from './support/help-05';
import { CARD as GUEST_CARD, LOCKED_EXPORTS } from './support/int-ui-04.3';
import { IW, sastDay, sastTime, typeWords } from './support/int-ui/interviews';
import { SW, lengthWords, w3 } from './support/int-ui/schedule';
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
import {
  AGENT_API,
  CARD,
  COGNITO,
  CONTRACT_OF,
  EMPLOYEES_API,
  FOLDER,
  FORBIDDEN,
  MUST,
  PICTURES,
  TALENT_API,
  apiOf,
  defaultConfig,
  watcher,
  type Answer,
  type Call,
  type Control,
  type ShotFacts,
} from './support/nh-288-help';
import { contract } from './support/rec-ui/harness';
import { titleOf } from './support/rec-ui-02/record';

/**
 * NH-288 step B · Help pictures: Schedule an interview (Jira NH-288, INT-UI-02 leftovers, item 1).
 * One test per acceptance criterion, written from the card before any code.
 * Spec: /mnt/project-files/onboarding-cards/specs/NH-288.md, "Step B" (6 Dec 2026), D-288.6 to D-288.9.
 *
 * The card's work is a journey, e2e/journeys/schedule-an-interview.e2e.ts: Pieter van Wyk, HR at the fake company
 * Sunbird Bakery with the Recruiter tick and Recruitment on, opens Zanele Khumalo's Interviews tab, fills the Schedule
 * drawer (Behavioral, 3 Mar 2026, 10:00, 1 hour, in person, Ayesha Patel) and books it. Three pictures per width, no
 * video. These tests run that journey the way CI does (normal run: `npm run e2e`; help run: `npm run e2e:help`)
 * through support/journey-harness.ts, and check what it does and what it writes. The help run goes through the
 * recorder with support/nh-288-help.ts `watcher`, which sees every request the page makes and, at each picture, where
 * every heading, field and button sits. They run once, in the desktop-1280 project, and check the journey's desktop and
 * phone runs themselves. No-backend run only. Needs ImageMagick (`compare`) and python3, like HELP-01.
 *
 * These files are locked once accepted: see ./README.md and cards/nh-288-help.md.
 */

const FILE = 'schedule-an-interview.e2e.ts';
const TITLE = 'Schedule an interview';
const JOURNEY = join(WEB, 'e2e', 'journeys', FILE);
const FIXTURE = join(WEB, 'e2e', 'fixtures', 'help-company.ts');
const HELP_TS = join(WEB, 'e2e', 'support', 'help.ts');
const OTHER_FOLDERS = ['sign-in', 'who-is-starting', 'checks-a-document', 'adds-an-employee', 'guest-before-interview', 'gets-ready'];
const ID = CARD.HELP_ZANELE_RECORD.id;
const NAME = `${CARD.HELP_ZANELE_RECORD.firstName} ${CARD.HELP_ZANELE_RECORD.lastName}`;
const FORM = CARD.HELP_SCHEDULE_FORM;
const BOOKED = CARD.HELP_ZANELE_INTERVIEWS.after.interviews[0];
const WHEN = `${sastDay(BOOKED.at)}, ${sastTime(BOOKED.at)}`;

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
    const run = await runJourney(FILE, { help: false, base: front.url, tag: 'n288h-normal' });
    return { run, wrote: diffSnapshots(before, mediaSnapshot()) };
  } finally {
    await front.close();
  }
});
/** A help run, and every file it left anywhere under help/media once the harness put its folder back. */
const watchedHelpRun = (tag: string) => async () => {
  const before = mediaSnapshot();
  const run = await helpRun(FILE, FOLDER, tag, watcher([NAME, IW.empty]));
  return { run, elsewhere: diffSnapshots(before, mediaSnapshot()) };
};
const firstHelpRun = once(watchedHelpRun('n288h-help-1'));
const secondHelpRun = once(async () => {
  await firstHelpRun();
  return watchedHelpRun('n288h-help-2')();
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

/** Requests the journey must not let through (AC-B4, T-H4). Each is asked once by every page the journey opens. */
const ESCAPES = [
  ['another host', ESCAPE_URL],
  ['Cognito beyond the sign-in fake (identity pools)', 'https://cognito-identity.af-south-1.amazonaws.com/'],
  ['Postmark (an email leaving)', 'https://api.postmarkapp.com/email'],
  ['an AI route on the talent-flow API', `${TALENT_API}/v1/ai/summary`],
  ['a Batsi notes summary', `${AGENT_API}/agent/v1/talentflow/interviews/${BOOKED.id}/${['notes', 'summary'].join('-')}`], // two pieces: int-ui-07 AC-11 greps the repo for the joined route word
  ['Ask Batsi', `${AGENT_API}/v1/chats`],
  ['a people read with candidateId (guest link tokens)', `${TALENT_API}/v1/panel-members?candidateId=${ID}`],
  ['another candidate', `${TALENT_API}/v1/candidates/another-candidate`],
  ['a /v1/employees route', `${EMPLOYEES_API}/v1/employees/sunbird-thandi-mahlangu/verifications`],
] as const;
const escapeRuns = ESCAPES.map(([, url], i) => probeRun(`n288h-escape-${i}`, { kind: 'escape', url }));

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
const named = (run: HelpRun, width: Width, type: string): string[] => eventsFor(run, width).filter((e) => e.type === (type as PageEvent['type'])).map((e) => e.name);
const calls = (run: HelpRun, width: Width) => named(run, width, 'call').map((n) => JSON.parse(n) as Call);
const answers = (run: HelpRun, width: Width) => named(run, width, 'answer').map((n) => JSON.parse(n) as Answer);
const shots = (run: HelpRun, width: Width) => named(run, width, 'facts').map((n) => JSON.parse(n) as ShotFacts);

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const sha = (v: unknown) => createHash('sha256').update(JSON.stringify(typeof v === 'function' ? (v as () => unknown)() : v)).digest('hex');
const FAILED_LINE = /could not be (loaded|saved)|Try again/i;

/** One control of a picture's facts by kind and exact name (labels lose "(optional)" and "*" in the recorder). */
function control(f: ShotFacts, kind: Control['kind'], name: string, opts: { footer?: boolean } = {}): Control | undefined {
  return f.controls.find((c) => c.kind === kind && c.name === name && (opts.footer === undefined || c.footer === opts.footer));
}
function expectInPicture(c: Control | undefined, what: string): void {
  expect(c, `${what} is on the page`).toBeTruthy();
  expect(c!.inside, `${what} is wholly inside the picture (top ${c!.top}, bottom ${c!.bottom})`).toBe(true);
  expect(c!.uncovered, `${what} is not under the top bar or anything else`).toBe(true);
}

// ---------------------------------------------------------------- tests

test.describe('NH-288 step B Help pictures: Schedule an interview', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(ON_DEV, 'No-backend run only: the journey answers every read in the browser.');
    test.skip(testInfo.project.name !== 'desktop-1280', 'Runs the journey once; it checks the desktop and phone runs itself.');
    testInfo.setTimeout(25 * 60_000);
  });

  test('AC-B1 The journey passes in the normal run on desktop and phone and writes nothing to help/media', async () => {
    const { run, wrote } = await normalRun();
    expectPassed(run, 'normal run (npm run e2e)');
    expect(run.results.map((r) => r.title), 'the journey test is named as the card\'s help topic').toContain(TITLE);
    expect(wrote, 'the normal run writes nothing to help/media').toEqual([]);
  });

  test('AC-B2 Exactly three pictures per width, in schedule-an-interview/, no video, nothing else; the same every time; they arrive by the retake PR', async () => {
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
    expect(elsewhere, 'the help run writes nothing under help/media outside the two schedule-an-interview folders (no video, no other picture)').toEqual([]);

    // The same pictures every time: a second help run, and the retake script finds no change.
    expect(missingTools('compare', 'python3'), 'ImageMagick compare and python3 are installed (the retake script needs them)').toEqual([]);
    const two = (await secondHelpRun()).run;
    expectPassed(two, 'second help run');
    const same = retakeRepo('n288h-retake-same');
    placeRun(run, FOLDER, same.media);
    same.commit('first help run');
    placeRun(two, FOLDER, same.media);
    expect(same.script('filter').trim(), 'help-retake.py filter reports no change, so no retake PR opens').toBe('changed=false');

    // The pictures arrive by the retake PR: this PR adds none, and the retake lists exactly the six as new, and no video.
    const changed = prChanges('pepla-web/help/media');
    if (changed !== null && process.env['GITHUB_HEAD_REF'] !== 'help/retake' && process.env['GITHUB_BASE_REF'] !== 'main') {
      expect(changed, 'the pull request changes no file under pepla-web/help/media').toEqual([]);
    }
    const repo = retakeRepo('n288h-retake-new');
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

  test('AC-B3 Each picture shows its state: the empty tab, the filled drawer, the booked interview chosen; headings, fields and the main button in the picture; never loading or failed', async () => {
    const { run } = await firstHelpRun();
    expectPassed(run, 'help run (npm run e2e:help)');
    for (const width of WIDTHS) {
      const all = shots(run, width);
      expect(all.length, `[${width}] three pictures, each right after a caption step (the watcher saw help.shot take the caption down three times)`).toBe(3);
      const [one, two, three] = all as [ShotFacts, ShotFacts, ShotFacts];
      for (const [i, f] of all.entries()) {
        const p = `[${width}] ${PICTURES[i]}`;
        expect(f.path, `${p}: on Zanele's record`).toBe(`/hire/candidates/${ID}`);
        expect(f.title, `${p}: the record's own title`).toMatch(titleOf(NAME));
        expect(f.busy, `${p}: nothing is still loading (no skeleton, nothing busy)`).toBe(false);
        expect(f.mainText + ' ' + f.dialogText, `${p}: no failed or not-saved line, no Try again`).not.toMatch(FAILED_LINE);
        expect(f.errors, `${p}: no field error or error summary`).toEqual([]);
        expect(f.wide, `${p}: the page is no wider than the window`).toBe(false);
        expect(f.tabs.filter((t) => t.selected).map((t) => t.name), `${p}: the Interviews tab is the chosen tab`).toEqual([IW.tab]);
      }

      // 01: the Interviews tab, empty, with its "Schedule an interview" button.
      expect(one.dialog, `[${width}] 01: no drawer open`).toBeNull();
      expect(one.mainText, `[${width}] 01: the tab's empty line`).toContain(IW.empty);
      expect(one.controls.filter((c) => c.kind === 'item'), `[${width}] 01: no interview listed`).toEqual([]);
      expectInPicture(one.at[NAME] as Control | undefined, `[${width}] 01: her name at the top of the record`);
      expectInPicture(one.at[IW.empty] as Control | undefined, `[${width}] 01: "${IW.empty}"`);
      expectInPicture(control(one, 'tab', IW.tab), `[${width}] 01: the Interviews tab`);
      expectInPicture(control(one, 'button', SW.schedule), `[${width}] 01: the "${SW.schedule}" button`);

      // 02: the Schedule drawer, every field filled with the card's choices, the main button in reach.
      expect(two.dialog, `[${width}] 02: the Schedule drawer is open`).toBe(SW.schedule);
      const value = (label: string) => control(two, 'field', label)?.value;
      expect(value(SW.type), `[${width}] 02: Interview type`).toBe(FORM.type);
      // child lock nh-288-help.4 (NH-349): one "Date and time" field, "Tue 3 Mar 2026, 10:00", built from FORM.date, FORM.time and the true weekday.
      const weekday = new Date(BOOKED.at).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'Africa/Johannesburg' });
      expect(value(SW.dateTime), `[${width}] 02: Date and time`).toBe(`${weekday} ${FORM.date}, ${FORM.time}`);
      expect(value(SW.length), `[${width}] 02: Length`).toBe(FORM.length);
      expect(value(FORM.where), `[${width}] 02: ${FORM.where} is chosen`).toBe('checked');
      expect(value(SW.place), `[${width}] 02: Place`).toBe(FORM.place);
      const panel = two.controls.filter((c) => c.kind === 'field' && c.name === SW.panel);
      expect(panel.length, `[${width}] 02: the Panel field`).toBeGreaterThan(0);
      expect(panel.some((c) => FORM.panel.every((n) => c.value.includes(n))), `[${width}] 02: Panel shows ${FORM.panel.join(', ')}`).toBe(true);
      // Default settings (D-288.7): no guest field, no W-2, no W-3 or W-5 line.
      expect(control(two, 'field', SW.guest), `[${width}] 02: no guest field`).toBeUndefined();
      for (const line of [SW.guestHelp, w3(CARD.HELP_ZANELE_RECORD.firstName, false), w3(CARD.HELP_ZANELE_RECORD.firstName, true), SW.w5Line]) {
        expect(two.dialogText, `[${width}] 02: no "${line}"`).not.toContain(line);
      }
      expectInPicture(control(two, 'button', SW.schedule, { footer: true }), `[${width}] 02: the drawer's main button "${SW.schedule}"`);
      expectInPicture(control(two, 'field', SW.panel), `[${width}] 02: the Panel field`);
      if (width === 'desktop') {
        // T-H5: at 1440x900 the whole drawer fits; on the phone it scrolls, so the phone picture is judged on the
        // last field and the main button, and the values of every field above.
        expectInPicture(control(two, 'heading', SW.schedule), '[desktop] 02: the drawer\'s heading');
        for (const label of [SW.type, SW.dateTime, SW.length, FORM.where, SW.place]) expectInPicture(control(two, 'field', label), `[desktop] 02: the field "${label}"`);
      }

      // 03: the drawer closed, the booked interview listed and chosen.
      expect(three.dialog, `[${width}] 03: the drawer has closed`).toBeNull();
      const items = three.controls.filter((c) => c.kind === 'item');
      expect(items.length, `[${width}] 03: one interview listed`).toBe(1);
      expect(items[0]!.selected, `[${width}] 03: the new interview is the chosen one`).toBe(true);
      expect(items[0]!.name, `[${width}] 03: its row shows the type and the time`).toContain(typeWords(BOOKED.type)!);
      expect(items[0]!.name, `[${width}] 03: its row shows "${WHEN}"`).toContain(WHEN);
      expectInPicture(items[0], `[${width}] 03: the new interview's row`);
      expect(three.mainText, `[${width}] 03: the chosen interview shows the place and the panel`).toContain(FORM.place);
      for (const n of FORM.panel) expect(three.mainText, `[${width}] 03: the chosen interview shows ${n}`).toContain(n);
      expectInPicture(control(three, 'tab', IW.tab), `[${width}] 03: the Interviews tab`);
    }
    for (const width of WIDTHS) expect(named(run, width, 'wide'), `[${width}] the page is never wider than the window`).toEqual([]);
  });

  test('AC-B4 Only signed-in reads and one booking leave; any other host, Cognito, AI or Batsi route, or a people read with candidateId fails the journey', async () => {
    const { run } = await firstHelpRun();
    expectPassed(run, 'help run (npm run e2e:help)');
    for (const width of WIDTHS) {
      const seen = calls(run, width);
      expect(seen.length, `[${width}] the watcher saw the page's requests`).toBeGreaterThan(0);
      const wrong: string[] = [];
      const reached = new Set<string>();
      const posts: Call[] = [];
      for (const c of seen) {
        const u = new URL(c.u);
        if (/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(u.host)) continue; // the app itself
        if (['fonts.googleapis.com', 'fonts.gstatic.com'].includes(u.host)) continue; // the web fonts
        if (COGNITO.test(c.u)) { if (c.m !== 'POST' || c.auth) wrong.push(`${c.m} ${c.u} (Cognito: POST without an Authorization header only)`); continue; }
        // nh-288-help.3 (NH-260): the HR frame reads the waiting documents count once per sign-in, signed in, as a GET.
        if (u.pathname === '/v1/verifications' && u.search === '?waiting=true') { if (c.m !== 'GET' || c.auth !== 'Bearer token') wrong.push(`${c.m} ${c.u} (the count read: a signed-in GET only)`); continue; }
        const api = apiOf(u);
        if (!api) { wrong.push(`${c.m} ${c.u} (another host)`); continue; }
        const key = `${api} ${c.m} ${u.pathname}`;
        for (const [what, re] of FORBIDDEN) if (re.test(u.pathname)) wrong.push(`${c.m} ${c.u} (${what})`);
        if (c.auth !== 'Bearer token') wrong.push(`${c.m} ${c.u} without a Bearer token`);
        if (u.pathname === '/v1/panel-members' && u.searchParams.has('candidateId')) wrong.push(`${c.m} ${c.u} (people read with candidateId)`);
        reached.add(key);
        if (u.pathname === '/v1/config') reached.add(`${api} ${c.m} ${u.pathname}${u.search}`);
        if (c.m === 'POST') posts.push(c);
      }
      expect(wrong, `[${width}] nothing leaves but signed-in reads of the three APIs, the booking and the Cognito fake's sign-in; no AI or Batsi route, no other candidate`).toEqual([]);
      for (const m of MUST) expect(reached.has(m), `[${width}] the page made "${m}"`).toBe(true);
      expect(posts.map((c) => new URL(c.u).pathname), `[${width}] exactly one write: the booking`).toEqual([`/v1/candidates/${ID}/interviews`]);
      expect(JSON.parse(posts[0]?.body || '{}'), `[${width}] the booking carries the card's choices, nothing more (no guest, no note)`).toEqual(CARD.HELP_SCHEDULE_BOOKING.body);
      expect(seen.filter((c) => !['GET', 'POST', 'OPTIONS'].includes(c.m)).map((c) => `${c.m} ${c.u}`), `[${width}] no other write`).toEqual([]);

      // The answers the page got are the card's: the booking 201, then the interviews read with the new interview.
      const got = answers(run, width);
      const booking = got.filter((a) => a.m === 'POST');
      expect(booking.map((a) => a.status), `[${width}] the booking answered 201 once`).toEqual([201]);
      expect(JSON.parse(booking[0]?.body || '{}'), `[${width}] the booking's answer`).toEqual(CARD.HELP_SCHEDULE_BOOKING.answer);
      const lists = got.filter((a) => a.m === 'GET' && new URL(a.u).pathname === `/v1/candidates/${ID}/interviews`).map((a) => JSON.parse(a.body || '{}'));
      expect(lists[0], `[${width}] the first interviews read: none yet`).toEqual(CARD.HELP_ZANELE_INTERVIEWS.before);
      expect(lists.at(-1), `[${width}] the last interviews read: the booked one`).toEqual(CARD.HELP_ZANELE_INTERVIEWS.after);
      const people = got.filter((a) => new URL(a.u).pathname === '/v1/panel-members').map((a) => a.body);
      expect(people.length, `[${width}] the people read answered`).toBeGreaterThan(0);
      for (const b of people) expect(b, `[${width}] the people read carries no guest link token`).not.toMatch(/scoringLink|candidateId"\s*:\s*"/);
    }

    // A request to any other host or route fails the journey on both widths.
    const plain = (await normalRun()).run;
    expectPassed(plain, 'normal run');
    for (const [i, [what, url]] of ESCAPES.entries()) {
      const r = await escapeRuns[i]!();
      expect(failedOnBoth(r), `when the page asks ${what} (${url}), the journey fails on desktop and phone\n${r.results.map((x) => `[${x.project}] ${x.status}`).join(', ')}`).toBe(true);
    }
  });

  test('AC-B5 Data only from the new fixture exports, nothing typed in the journey or help.ts, captions only from help.ts, older exports unchanged', async () => {
    const all = company as Record<string, unknown>;
    // The new exports, exactly as the card's data (support/nh-288-help.ts CARD).
    for (const [name, value] of Object.entries(CARD)) expect(all[name], `help-company.ts exports ${name} exactly as the card says`).toEqual(value);
    expect(typeof all['helpDefaultConfig'], 'help-company.ts exports helpDefaultConfig').toBe('function');
    const cfg = all['helpDefaultConfig'] as (t: string) => unknown;
    for (const t of ['INTERVIEW_TYPES', 'PANEL_CONFIG'] as const) expect(cfg(t), `helpDefaultConfig('${t}') is the server's answer when nothing is saved`).toEqual(defaultConfig(t));

    // The card's data holds together: Sunbird Bakery people, the guest picture's story, the drawer's own words, the server's defaults.
    const people = company.HELP_PEOPLE;
    const hr = people.find((p) => p.key === 'hr')!;
    expect(`${CARD.HELP_RECRUITER.givenName} ${CARD.HELP_RECRUITER.familyName}`, 'the Recruiter is HELP_PEOPLE\'s HR person').toBe(hr.name);
    expect(CARD.HELP_RECRUITER.email).toBe(hr.email);
    for (const m of CARD.HELP_PANEL_MEMBERS.members) expect(people.some((p) => p.name === m.name && p.email === m.email), `${m.name} is a Sunbird Bakery person`).toBe(true);
    expect(FORM.panel.every((n) => CARD.HELP_PANEL_MEMBERS.members.some((m) => m.name === n)), 'the panel comes from the people read').toBe(true);
    expect(CARD.HELP_SCHEDULE_BOOKING.body.panel, 'the booking names the panel by the people read\'s ids').toEqual(FORM.panel.map((n) => CARD.HELP_PANEL_MEMBERS.members.find((m) => m.name === n)!.id));
    expect(company.HELP_GUEST_LINK, 'HELP_GUEST_LINK is unchanged (INT-UI-04.3)').toEqual(GUEST_CARD);
    expect(NAME, 'the same candidate as the guest picture').toBe(`${GUEST_CARD.answer.candidate_first} ${GUEST_CARD.answer.candidate_last}`);
    expect(CARD.HELP_ZANELE_RECORD.role_title).toBe(GUEST_CARD.answer.role_title);
    expect(CARD.HELP_SCHEDULE_BOOKING.body.type, 'the same type as the guest picture').toBe(GUEST_CARD.answer.interview_type);
    expect(Date.parse(CARD.HELP_SCHEDULE_BOOKING.body.at), 'the same time as the guest picture').toBe(Date.parse(GUEST_CARD.answer.interview_at));
    expect(BOOKED.at).toBe(GUEST_CARD.answer.interview_at);
    expect(FORM.type, 'the type in the drawer\'s words').toBe(typeWords(CARD.HELP_SCHEDULE_BOOKING.body.type));
    expect(FORM.date, 'the date in the date picker\'s words').toBe(sastDay(GUEST_CARD.answer.interview_at));
    expect(FORM.time).toBe(sastTime(GUEST_CARD.answer.interview_at));
    expect(FORM.length, 'the length in W-17').toBe(lengthWords(CARD.HELP_SCHEDULE_BOOKING.body.length_minutes));
    expect(FORM.where).toBe(IW.inPerson);
    const settings = (await import(join(REPO, 'lambda', 'shared', 'recruitment-settings.mjs'))) as { DEFAULTS: Record<string, Record<string, unknown>> };
    const D = settings.DEFAULTS;
    expect(CARD.HELP_ROLE_OPTIONS.levels, 'the role choices\' levels are the server\'s defaults').toEqual(D['SENIORITY_PROFILES']!['levels']);
    expect(CARD.HELP_ROLE_OPTIONS.criteria).toEqual(D['SCORING_WEIGHTS']!['defaultCriteria']);
    expect(CARD.HELP_ROLE_OPTIONS.panel_size_by_level).toEqual(D['PANEL_CONFIG']!['panelSize']);
    const required = (D['INTERVIEW_TYPES']!['requiredByLevel'] as Record<string, string[]>)[CARD.HELP_ZANELE_RECORD.level]!;
    expect(CARD.HELP_ZANELE_INTERVIEWS.before.required.total, 'a junior\'s required interviews are the server\'s default').toBe(required.length);
    expect(required, 'the booked behavioral interview is not one of them, so "0 of 1" stays').not.toContain(BOOKED.type);
    expect((D['PANEL_CONFIG'] as Record<string, unknown>)['interview_emails'], 'with nothing saved, interview emails are not on, so no guest field shows (D-288.7)').not.toBe('ON');
    // child lock nh-288-help.2 (NH-348): the drawer's options answer is the server's answer with nothing saved (S2, D-348.3): built-in keys in order, no company names, the level's size.
    const OPT = CARD.HELP_INTERVIEW_OPTIONS;
    expect(OPT.types.map((t) => t.key), 'the options types are the server\'s built-in keys, in order').toEqual((D['INTERVIEW_TYPES']!['types'] as Array<{ key: string }>).map((t) => t.key));
    expect(OPT.types.every((t) => t.label === null), 'no company names with nothing saved, so the drawer keeps its own words').toBe(true);
    expect(OPT.panel_size, 'a junior\'s panel size').toBe((D['PANEL_CONFIG']!['panelSize'] as Record<string, number>)[CARD.HELP_ZANELE_RECORD.level]);
    expect(OPT.guest_allowed).toBe((D['PANEL_CONFIG'] as Record<string, unknown>)['guestAllowed']);
    expect([OPT.interview_emails, OPT.candidate_interview_emails], 'both switches off with nothing saved').toEqual(['OFF', 'OFF']);
    expect(OPT.types.some((t) => t.key === CARD.HELP_SCHEDULE_BOOKING.body.type), 'the booked type is one of the options').toBe(true);

    // Every answer the file describes matches api/openapi.yaml (it describes no booking body; AC-B4 checks that against the drawer).
    // The answers carry every field the file requires today (checked when this lock was written, develop 37ed8e9).
    const doc = contract().doc as { paths: Record<string, Record<string, { responses?: Record<string, { content?: Record<string, { schema?: unknown }> }> }>> };
    for (const [name, route, status, value] of CONTRACT_OF) {
      const [method, path] = route.split(' ') as [string, string];
      const op = doc.paths[path]?.[method.toLowerCase()];
      const schema = op?.responses?.[status]?.content?.['application/json']?.schema;
      expect(schema, `api/openapi.yaml describes ${route} ${status}`).toBeTruthy();
      // T-H6: a field the file does not have, or a wrong type, fails; a required field a later card adds does not (standing line 14).
      const problems = contract().check(schema, value).filter((p) => !/must have required property/.test(p));
      expect(problems, `${name} matches api/openapi.yaml ${route} ${status}`).toEqual([]);
    }

    // Older exports stay exactly as they were (INT-UI-04.3's record; HELP-05's own exports are its own test's).
    for (const [name, hash] of Object.entries(LOCKED_EXPORTS)) {
      expect(name in all, `help-company.ts still exports ${name}`).toBe(true);
      expect(sha(all[name]), `${name} is exactly as it was`).toBe(hash);
    }

    // The sample values live in help-company.ts, not in the journey or in help.ts.
    const fixture = codeOnly(readFileSync(FIXTURE, 'utf8'));
    expect(fixture, 'help-company.ts holds the made-up password').toMatch(new RegExp(`['"\`]${esc(CARD.HELP_RECRUITER.password)}['"\`]`));
    expect(fixture, 'help-company.ts holds the place').toMatch(new RegExp(`['"\`]${esc(FORM.place)}['"\`]`));
    const src = source();
    expect(src, `${FILE} exists`).not.toBe('');
    expect(src, 'data come from e2e/fixtures/help-company.ts').toMatch(/from\s+['"]\.\.\/fixtures\/help-company(\.js|\.ts)?['"]/);
    const code = codeOnly(src);
    // child lock nh-288-help.2 (NH-348): the journey answers the drawer's options read from HELP_INTERVIEW_OPTIONS; it no longer needs helpDefaultConfig.
    for (const name of ['HELP_RECRUITER', 'HELP_ZANELE_RECORD', 'HELP_ZANELE_INTERVIEWS', 'HELP_PANEL_MEMBERS', 'HELP_SCHEDULE_FORM', 'HELP_SCHEDULE_BOOKING', 'HELP_INTERVIEW_OPTIONS']) {
      expect(code, `the journey reads ${name}`).toMatch(new RegExp(`\\b${name}\\b`));
    }
    const helpTs = codeOnly(readFileSync(HELP_TS, 'utf8'));
    const samples = [
      ID, NAME, CARD.HELP_ZANELE_RECORD.firstName, CARD.HELP_ZANELE_RECORD.lastName, CARD.HELP_ZANELE_RECORD.email, CARD.HELP_ZANELE_RECORD.role_title,
      CARD.HELP_RECRUITER.email, CARD.HELP_RECRUITER.password, FORM.type, FORM.date, FORM.time, FORM.length, FORM.where, FORM.place,
      BOOKED.id, ...CARD.HELP_SCHEDULE_BOOKING.body.panel, CARD.HELP_ZANELE_RECORD.role_id, 'perm-recruitment', 'recruitment',
    ];
    for (const [where, text] of [[FILE, code], ['e2e/support/help.ts', helpTs]] as const) {
      expect(samples.filter((s) => new RegExp(`(^|[^\\w-])${esc(s)}($|[^\\w-])`).test(text)), `no name, email, id, password, group, module or choice of the card is written in ${where}`).toEqual([]);
      expect(peopleNames().filter((n) => new RegExp(`\\b${esc(n)}\\b`).test(text)), `no Sunbird Bakery person's name is written in ${where}`).toEqual([]);
      expect(text, `no type code is written in ${where}`).not.toMatch(/BEHAVIORAL|PHONE_SCREEN|TECHNICAL|CULTURE_FIT|IN_PERSON/);
    }
    expect(code.match(/\d{4}-\d{2}-\d{2}|\b\d{1,2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \d{4}/g) ?? [], 'no date is written in the journey').toEqual([]);
    expect(code.match(/\b\d{1,2}:\d{2}\b/g) ?? [], 'no time is written in the journey').toEqual([]);
    expect(code.match(/\bsunbird-[a-z0-9-]+/g) ?? [], 'no id is written in the journey').toEqual([]);

    // No caption is typed: the journey uses the help.ts helpers, never help.step or the caption element, and keeps no video.
    expect(code, 'the journey shows no caption of its own (help.step)').not.toMatch(/\.step\s*\(/);
    expect(code, 'the journey does not touch the caption').not.toMatch(/__help_caption/);
    expect(code, 'the journey keeps no video (help.noVideo)').toMatch(/\bhelp\.noVideo\(\s*\)/);
    expect(code, 'the journey names no video').not.toMatch(/\bhelp\.video\(/);
    const { run } = await firstHelpRun();
    expectPassed(run, 'help run (npm run e2e:help)');
    for (const width of WIDTHS) {
      const captions = named(run, width, 'caption');
      expect(captions.length, `[${width}] the journey shows captions`).toBeGreaterThan(0);
      const verb = width === 'phone' ? 'Tap' : 'Click';
      const other = width === 'phone' ? 'Click' : 'Tap';
      expect(captions.filter((c) => !new RegExp(`^(${verb}|Enter|Choose|Scroll to) \\S`).test(c)), `[${width}] every caption has a help.ts helper's form ("${verb} …", "Enter …", "Choose …", "Scroll to …")`).toEqual([]);
      expect(captions.filter((c) => c.startsWith(`${other} `)), `[${width}] no "${other}" caption on this width`).toEqual([]);
    }
  });

  test('AC-B6 Nothing locked or built moves: no app file, no other journey, the older help suites still here', async () => {
    const journeys = prChanges('pepla-web/e2e/journeys');
    // child lock nh-288-help.2 (NH-348): these two rules are for the pull request that adds the journey (NH-288 step B). A later card that changes
    // the drawer's reads also changes the journey's answers (NH-348: the options read), so it changes this journey and app files together.
    const isNew = (() => {
      const git = (...args: string[]) => execFileSync('git', args, { cwd: REPO, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      try {
        const base = process.env['GITHUB_ACTIONS'] === 'true' ? 'HEAD^1' : git('merge-base', 'origin/develop', 'HEAD');
        git('cat-file', '-e', `${base}:pepla-web/e2e/journeys/${FILE}`);
        return false;
      } catch { return true; }
    })();
    if (journeys !== null && journeys.includes(`pepla-web/e2e/journeys/${FILE}`) && isNew) {
      expect(journeys, 'the pull request adds this journey and changes no other journey').toEqual([`pepla-web/e2e/journeys/${FILE}`]);
      expect(prChanges('pepla-web/src'), 'the pull request changes no app file').toEqual([]);
    }
    const hash = (f: string) => createHash('sha256').update(existsSync(f) ? readFileSync(f) : Buffer.from('')).digest('hex');
    for (const [file, pin] of Object.entries(LOCKED_JOURNEYS)) expect(hash(join(WEB, 'e2e', 'journeys', file)), `${file} is unchanged (HELP-05's record)`).toBe(pin);
    expect(existsSync(join(WEB, 'e2e', 'journeys', 'new-employee-gets-ready.e2e.ts')), 'the HELP-05 journey is still here').toBe(true);

    const src = source();
    expect(src, `${FILE} exists`).not.toBe('');
    expect(src, 'the journey takes its pictures with e2e/support/help.ts').toMatch(/from\s+['"]\.\.\/support\/help(\.js|\.ts)?['"]/);
    expect(src, 'the journey signs in with the locked Cognito fake, imported, not copied').toMatch(/from\s+['"]\.\.\/acceptance\/support\/cognito-fake(\.js|\.ts)?['"]/);
    const fromSrc = [...src.matchAll(/from\s+['"]([./]*src\/[^'"]+)['"]/g)].map((m) => m[1]!);
    expect(fromSrc.filter((p) => !/src\/environments\/environment(\.ts)?$/.test(p)), 'the journey imports nothing from src/ but the environment\'s addresses').toEqual([]);
    expect(codeOnly(src), 'the journey does not edit help.ts\'s modules answer for everyone: its own route answers for this journey').not.toMatch(/unroute/);

    // The locked tests this card leans on are still here; they run in this same acceptance run and must stay green,
    // and the "Acceptance tests locked" check, green on the PR, proves no file in this folder changed.
    for (const f of ['help-01.spec.ts', 'help-02.spec.ts', 'help-03.spec.ts', 'help-04.spec.ts', 'help-05.spec.ts', 'int-ui-04.3.spec.ts', 'int-ui-02.spec.ts', 'nh-288.spec.ts']) {
      expect(existsSync(join(__dirname, f)), `${f} is still here`).toBe(true);
    }
    const lock = readFileSync(join(REPO, '.github', 'workflows', 'acceptance-lock.yml'), 'utf8');
    expect(lock).toMatch(/name: Acceptance tests locked/);
    expect(lock).toMatch(/pepla-web\/e2e\/acceptance\//);
  });
});
