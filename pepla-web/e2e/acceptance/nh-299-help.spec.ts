import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect, test } from '@playwright/test';
import * as company from '../fixtures/help-company';
import { HELP_TODAY } from '../support/help';
import { ON_DEV } from './support/fixtures';
import { codeOnly, peopleNames } from './support/help-02';
import { CARD as GUEST_CARD, LOCKED_EXPORTS } from './support/int-ui-04.3';
import { sastDay } from './support/int-ui/interviews';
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
  pictureDiff,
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
import { AGENT_API, CARD as SCHEDULE, COGNITO, EMPLOYEES_API, TALENT_API, apiOf, type Answer, type Call } from './support/nh-288-help';
import { CARD as CANCEL } from './support/nh-290-help';
import { CARD as SCORES } from './support/nh-295-help';
import { CARD, COLUMNS, FOLDER, MUST, NEVER, NEW_PEOPLE, PICTURES, SIGNED, STAGE_WORD, VIDEO, signedProbe, watcher, type Board, type Card, type Place, type WriteKey } from './support/nh-299-help';
import { contract } from './support/rec-ui/harness';

/**
 * NH-299 · Help pictures and video: Move a candidate (Jira NH-299, split off from REC-UI-01.6).
 * One test per acceptance criterion, written from the card before any code.
 * Spec: /mnt/project-files/onboarding-cards/specs/NH-299.md (9 Dec 2026), D-299.1 to D-299.8, W-299.1.
 *
 * The card's work is a journey, e2e/journeys/move-a-candidate.e2e.ts: Pieter van Wyk, HR at the fake company Sunbird Bakery with the
 * Recruiter tick and Recruitment on, opens Roles, opens the Shop assistant role's board, moves Ayanda Mthembu from Applied to Screening
 * with a reason, and records Lindiwe Cele as Not hired ("Not the right experience"). Six pictures and one captioned video per width.
 * These tests run that journey the way CI does (normal run: `npm run e2e`; help run: `npm run e2e:help`) through
 * support/journey-harness.ts, and check what it does and what it writes. The help run goes through the recorder with
 * support/nh-299-help.ts `watcher` (support/nh-288-help.ts's, plus a board script), which sees every request the page makes and, at each
 * picture, the table, the board, the picker and the dialog. They run once, in the desktop-1280 project, and check the journey's desktop and
 * phone runs themselves. No-backend run only. Needs ffmpeg, ffprobe, ImageMagick (`compare`) and python3, like HELP-03.
 *
 * These files are locked once accepted: see ./README.md and cards/nh-299-help.md.
 */

const FILE = 'move-a-candidate.e2e.ts';
const TITLE = 'Move a candidate';
const JOURNEY = join(WEB, 'e2e', 'journeys', FILE);
const FIXTURE = join(WEB, 'e2e', 'fixtures', 'help-company.ts');
const HELP_TS = join(WEB, 'e2e', 'support', 'help.ts');
const OTHER_FOLDERS = ['sign-in', 'who-is-starting', 'checks-a-document', 'adds-an-employee', 'guest-before-interview', 'gets-ready', 'schedule-an-interview', 'cancel-an-interview', 'read-the-panel-scores'];
const ROLE = CARD.HELP_SHOP_ROLE;
const BEFORE = CARD.HELP_SHOP_CANDIDATES.before;
const AFTER = CARD.HELP_SHOP_CANDIDATES.after;
const MOVE = CARD.HELP_MOVE;
const NH = CARD.HELP_NOT_HIRED;
const first = (name: string) => name.split(' ')[0]!;
const MOVED = first(CARD.HELP_MOVE_FORM.candidate);
const OUT = first(CARD.HELP_NOT_HIRED_FORM.candidate);
const ZANELE = `${SCHEDULE.HELP_ZANELE_RECORD.firstName} ${SCHEDULE.HELP_ZANELE_RECORD.lastName}`;
const header = (n: number) => `${n} candidates · Hiring manager ${ROLE.hiring_manager_name}`;
const MOVE_PATH = `/v1/candidates/${MOVE.candidateId}/stage`;
const NH_PATH = `/v1/candidates/${NH.candidateId}/${['not', 'hired'].join('-')}`;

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
    const run = await runJourney(FILE, { help: false, base: front.url, tag: 'n299h-normal' });
    return { run, wrote: diffSnapshots(before, mediaSnapshot()) };
  } finally {
    await front.close();
  }
});
/** A help run, and every file it left anywhere under help/media once the harness put its folder back. */
const watchedHelpRun = (tag: string) => async () => {
  const before = mediaSnapshot();
  const run = await helpRun(FILE, FOLDER, tag, watcher());
  return { run, elsewhere: diffSnapshots(before, mediaSnapshot()) };
};
const firstHelpRun = once(watchedHelpRun('n299h-help-1'));
const secondHelpRun = once(async () => {
  await firstHelpRun();
  return watchedHelpRun('n299h-help-2')();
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

/** Requests the journey must not let through, asked without the page's sign-in (AC-4). Each is asked once by every page the journey opens. */
const ESCAPES = [
  ['another host', ESCAPE_URL],
  ['Cognito beyond the sign-in fake (identity pools)', 'https://cognito-identity.af-south-1.amazonaws.com/'],
  ['Postmark (an email leaving)', 'https://api.postmarkapp.com/email'],
  ['an AI route on the talent-flow API', `${TALENT_API}/v1/ai/summary`],
  ['a Batsi notes summary', `${AGENT_API}/agent/v1/talentflow/interviews/sunbird-zanele-behavioral/${['notes', 'summary'].join('-')}`], // two pieces: int-ui-07 AC-11 greps the repo for the joined route word
  ['Ask Batsi', `${AGENT_API}/v1/chats`],
  ['a /v1/employees route', `${EMPLOYEES_API}/v1/employees/sunbird-thandi-mahlangu/verifications`],
] as const;
const escapeRuns = ESCAPES.map(([, url], i) => probeRun(`n299h-escape-${i}`, { kind: 'escape', url }));
/** The writes and reads of support/nh-299-help.ts SIGNED, sent with the page's own sign-in. */
const signedRuns = SIGNED.map(([, method, path, body, opts], i) => probeRun(`n299h-signed-${i}`, { kind: 'record', extra: signedProbe(method, path, body, opts) }));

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
const video = (run: HelpRun, width: Width) => join(run.dir, width, FOLDER, `${VIDEO}.webm`);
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
const boards = (run: HelpRun, width: Width) => named(run, width, 'board').map((n) => JSON.parse(n) as Board);
const keys = (run: HelpRun, width: Width) => named(run, width, 'wkey').map((n) => JSON.parse(n) as WriteKey);

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const sha = (v: unknown) => createHash('sha256').update(JSON.stringify(typeof v === 'function' ? (v as () => unknown)() : v)).digest('hex');

function expectInPicture(c: Place | null | undefined, what: string): void {
  expect(c, `${what} is on the page`).toBeTruthy();
  expect(c!.inside, `${what} is wholly inside the picture (top ${c!.top}, bottom ${c!.bottom})`).toBe(true);
  expect(c!.uncovered, `${what} is not under the top bar or anything else`).toBe(true);
}
/** The names on the board's cards, column by column, for a list (desktop: every column; phone: only the chosen stage). */
const byColumn = (rows: ReadonlyArray<{ name: string; stage: string }>) => COLUMNS.map((col) => ({ name: col, cards: rows.filter((r) => STAGE_WORD[r.stage] === col).map((r) => r.name) }));
/** The board as it stands after the move and before the Not hired: the before list with the moved candidate in the new stage, appended. */
const afterMove = () => {
  const rows = BEFORE.candidates.filter((r) => r.id !== MOVE.candidateId);
  const moved = { ...BEFORE.candidates.find((r) => r.id === MOVE.candidateId)!, stage: MOVE.body.to };
  return [...rows, moved];
};
function expectColumns(b: Board, width: Width, rows: ReadonlyArray<{ name: string; stage: string }>, stage: string | null, p: string): void {
  const want = byColumn(rows);
  if (width === 'desktop') {
    expect(b.columns.map((c) => c.name), `${p}: the board shows the five stages in order`).toEqual([...COLUMNS]);
    expect(b.columns.map((c) => ({ name: c.name, cards: c.cards.map((x) => x.name) })), `${p}: each card in its stage`).toEqual(want);
    for (const c of b.columns.slice(0, 4)) expectInPicture(c.head, `${p}: the "${c.name}" column's heading`);
  } else {
    const col = STAGE_WORD[stage!]!;
    const count = want.find((w) => w.name === col)!.cards.length;
    expect(b.picker, `${p}: the Stage picker is on "${col} (${count})"`).toBe(`${col} (${count})`);
    expect(b.columns.map((c) => ({ name: c.name, cards: c.cards.map((x) => x.name) })), `${p}: the phone shows the one stage and its cards`).toEqual(want.filter((w) => w.name === col));
  }
  for (const c of b.columns.flatMap((x) => x.cards)) {
    expectInPicture(c, `${p}: ${c.name}'s card`);
    expect(c.meta, `${p}: ${c.name}'s card line is filled in`).not.toMatch(/undefined|NaN|^$/);
  }
}

// ---------------------------------------------------------------- tests

test.describe('NH-299 Help pictures and video: Move a candidate', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(ON_DEV, 'No-backend run only: the journey answers every read in the browser.');
    test.skip(testInfo.project.name !== 'desktop-1280', 'Runs the journey once; it checks the desktop and phone runs itself.');
    testInfo.setTimeout(30 * 60_000);
  });

  test('AC-1 The journey passes in the normal run on desktop and phone and writes nothing to help/media', async () => {
    const { run, wrote } = await normalRun();
    expectPassed(run, 'normal run (npm run e2e)');
    expect(run.results.map((r) => r.title), 'the journey test is named as the card\'s help topic').toContain(TITLE);
    expect(wrote, 'the normal run writes nothing to help/media').toEqual([]);
  });

  test('AC-2 Six pictures and one video per width under move-a-candidate/, nothing else; the same pictures every time; they arrive by the retake PR', async ({ page }) => {
    const { run, elsewhere } = await firstHelpRun();
    expectPassed(run, 'help run (npm run e2e:help)');
    for (const width of WIDTHS) {
      expect(filesIn(run, width), `help/media/${width}/${FOLDER}/ holds exactly the six pictures and the video`).toEqual([...PICTURES.map((p) => `${p}.png`), `${VIDEO}.webm`].sort());
      const use = projectUse(width);
      expect(use.viewport, `[${width}] the journeys' size`).toEqual(width === 'phone' ? { width: 390, height: 844 } : { width: 1440, height: 900 });
      for (const p of PICTURES) {
        expect(pngSize(picture(run, width, p)), `[${width}] ${p}.png size`).toEqual({ width: use.viewport.width * use.deviceScaleFactor, height: use.viewport.height * use.deviceScaleFactor });
      }
    }
    expect(elsewhere, 'the help run writes nothing under help/media outside the two move-a-candidate folders').toEqual([]);

    // The video: silent, short, starts after the sign-in (on the home page) and ends on the board after the Not hired.
    expect(missingTools('ffmpeg', 'ffprobe', 'compare', 'python3'), 'ffmpeg, ffprobe, ImageMagick compare and python3 are installed').toEqual([]);
    for (const width of WIDTHS) {
      const info = videoInfo(video(run, width));
      expect(info.streams, `[${width}] the video has a picture and no sound`).toEqual(['video']);
      expect(info.seconds, `[${width}] the video runs under 60 seconds`).toBeLessThan(60);
      expect(info.seconds, `[${width}] the video shows the whole story (over 10 seconds)`).toBeGreaterThan(10);
      const last = await pictureDiff(page, videoFrame(video(run, width), 'last'), readFileSync(picture(run, width, PICTURES[5])), { threshold: 48, content: true });
      expect(last, `[${width}] the video ends on the board after the Not hired (picture 06)`).toBeLessThanOrEqual(0.25);
      const start = await pictureDiff(page, videoFrame(video(run, width), 'first'), readFileSync(picture(run, width, PICTURES[0])), { threshold: 48, content: true });
      expect(start, `[${width}] the video does not start on the Roles page: it starts before the first step`).toBeGreaterThan(0.05);
    }

    // The same pictures every time: a second help run, and the retake script finds no change.
    const two = (await secondHelpRun()).run;
    expectPassed(two, 'second help run');
    const same = retakeRepo('n299h-retake-same');
    placeRun(run, FOLDER, same.media);
    same.commit('first help run');
    placeRun(two, FOLDER, same.media);
    expect(same.script('filter').trim(), 'help-retake.py filter reports no change, so no retake PR opens').toBe('changed=false');

    // The pictures arrive by the retake PR: this PR adds none, and the retake lists exactly the twelve pictures and the two videos as new.
    const changed = prChanges('pepla-web/help/media');
    if (changed !== null && process.env['GITHUB_HEAD_REF'] !== 'help/retake' && process.env['GITHUB_BASE_REF'] !== 'main') {
      expect(changed, 'the pull request changes no file under pepla-web/help/media').toEqual([]);
    }
    const repo = retakeRepo('n299h-retake-new');
    const base = repo.commit('develop before the retake');
    placeRun(run, FOLDER, repo.media);
    expect(repo.script('filter').trim(), 'the retake finds a change').toBe('changed=true');
    const head = repo.commit('retake');
    const body = join(repo.root, 'body.md');
    repo.script('body', '--repo', 'obsydian-tech/hr-portal', '--base', base, '--head', head, '--out', body);
    const text = readFileSync(body, 'utf8');
    const expected = WIDTHS.flatMap((w) => PICTURES.map((p) => `${w}/${FOLDER}/${p}.png`)).sort();
    const fresh = [...text.matchAll(/^\| `([^`]+)` \| \(new\) \|/gm)].map((m) => m[1]).sort();
    expect(fresh, 'the retake PR lists the twelve pictures as new').toEqual(expected);
    const rows = [...text.matchAll(/^\| `([^`]+)` \|/gm)].map((m) => m[1]!);
    expect(rows.sort(), 'and no other picture').toEqual(expected);
    expect(rows.filter((r) => OTHER_FOLDERS.some((f) => r.includes(`/${f}/`))), 'nothing in another journey\'s folder').toEqual([]);
    const videos = [...text.matchAll(/^- (?:\[([^\]]+)\]\([^)]*\)|`([^`]+)`) \((\w+)\)$/gm)].map((m) => `${m[1] ?? m[2]} (${m[3]})`).sort();
    expect(videos, 'the retake PR lists the two videos as new, and no other video').toEqual(WIDTHS.map((w) => `${w}/${FOLDER}/${VIDEO}.webm (new)`).sort());
  });

  test('AC-3 Each picture shows its state at both widths: Roles, the board, the filled Move dialog, the moved card, the filled Not hired dialog, the board after; never loading, failed or undefined; no sideways scroll', async () => {
    const { run } = await firstHelpRun();
    expectPassed(run, 'help run (npm run e2e:help)');
    for (const width of WIDTHS) {
      const all = boards(run, width);
      expect(all.length, `[${width}] six pictures, each right after a caption step (the board script saw help.shot take the caption down six times)`).toBe(PICTURES.length);
      const [roles, board, moveDialog, moved, nhDialog, recorded] = all as [Board, Board, Board, Board, Board, Board];
      for (const [i, b] of all.entries()) {
        const p = `[${width}] ${PICTURES[i]}`;
        for (const n of NEVER) expect(b.text, `${p}: no "${n}"`).not.toContain(n);
        expect(b.text, `${p}: nothing is still loading`).not.toMatch(/\bLoading\b/);
      }
      expect(named(run, width, 'wide'), `[${width}] the page is never wider than the window`).toEqual([]);

      // 01 Roles: the one open role, its manager, its candidates and when it opened.
      let p = `[${width}] 01-roles`;
      expect(roles.path, `${p}: on Roles`).toBe('/hire/roles');
      expect(roles.h1, `${p}: the heading "Roles"`).toBe('Roles');
      expect(roles.dialog, `${p}: no dialog`).toBeNull();
      expect(roles.rows.map((r) => r.cells.slice(0, 4)), `${p}: one row: the role, its hiring manager, ${ROLE.candidate_count} candidates, opened ${sastDay(ROLE.opened_at)}`).toEqual([[ROLE.job_title, ROLE.hiring_manager_name, String(ROLE.candidate_count), sastDay(ROLE.opened_at)]]);
      expectInPicture(roles.rows[0], `${p}: the role's title link`);

      // 02 The board as the list sends it.
      p = `[${width}] 02-board`;
      expect(board.path, `${p}: on the role's board`).toBe(`/hire/pipeline?role=${ROLE.role_id}&view=board`);
      expect(board.h1, `${p}: the heading is the role's title`).toBe(ROLE.job_title);
      expect(board.desc, `${p}: "${header(BEFORE.counts.all)}"`).toContain(header(BEFORE.counts.all));
      expectInPicture(board.h1Place, `${p}: the heading`);
      expect(board.tabs[0]?.replace(/\s+/g, ''), `${p}: the All tab counts ${BEFORE.counts.all}`).toBe(`All${BEFORE.counts.all}`);
      expect(board.notHired, `${p}: "Not hired ${BEFORE.counts.not_hired}"`).toEqual([`Not hired ${BEFORE.counts.not_hired}`]);
      expect(board.dialog, `${p}: no dialog`).toBeNull();
      expectColumns(board, width, BEFORE.candidates, 'APPLIED', p);
      if (width === 'desktop') {
        const meta = Object.fromEntries(board.columns.flatMap((c) => c.cards).map((c: Card) => [c.name, c.meta]));
        for (const r of BEFORE.candidates.filter((x) => x.stage === 'APPLIED')) expect(meta[r.name], `${p}: ${r.name}'s card shows the source`).toBe((r as { source?: string }).source);
        expect(meta[CARD.HELP_NOT_HIRED_FORM.candidate], `${p}: ${OUT}'s card shows her day in Screening (entered 27 Feb, today 2 Mar)`).toBe('Day 4');
      }

      // 03 The Move dialog, filled in, Move on and in view.
      p = `[${width}] 03-move-filled`;
      expect(moveDialog.dialog?.name, `${p}: the "Move ${MOVED}" dialog is open`).toBe(`Move ${MOVED}`);
      expect(moveDialog.dialog?.select, `${p}: "Move to" is on "${CARD.HELP_MOVE_FORM.to}"`).toBe(CARD.HELP_MOVE_FORM.to);
      expect(moveDialog.dialog?.text, `${p}: the reason is typed in "Why? (required)"`).toBe(CARD.HELP_MOVE_FORM.reason);
      expect(moveDialog.dialog?.main?.name, `${p}: the main button is Move`).toBe('Move');
      expect(moveDialog.dialog?.main?.enabled, `${p}: Move is on`).toBe(true);
      expectInPicture(moveDialog.dialog?.main, `${p}: the Move button`);

      // 04 Moved: the card in Screening, nothing failed.
      p = `[${width}] 04-moved`;
      expect(moved.dialog, `${p}: the dialog closed`).toBeNull();
      expectColumns(moved, width, afterMove(), MOVE.body.to, p);
      expect(moved.desc, `${p}: the header still counts ${BEFORE.counts.all}`).toContain(header(BEFORE.counts.all));

      // 05 The Not hired dialog, the reason chosen, Record not hired on and in view.
      p = `[${width}] 05-not-hired-filled`;
      expect(nhDialog.dialog?.name, `${p}: the "${OUT} not hired" dialog is open`).toBe(`${OUT} not hired`);
      expect(nhDialog.dialog?.checked, `${p}: "${CARD.HELP_NOT_HIRED_FORM.reason}" is the one reason chosen`).toEqual([CARD.HELP_NOT_HIRED_FORM.reason]);
      expect(nhDialog.dialog?.main?.name, `${p}: the main button is Record not hired`).toBe('Record not hired');
      expect(nhDialog.dialog?.main?.enabled, `${p}: Record not hired is on`).toBe(true);
      expectInPicture(nhDialog.dialog?.main, `${p}: the Record not hired button`);

      // 06 After the list is read again: Lindiwe gone, "Not hired 1", All 3.
      p = `[${width}] 06-not-hired-recorded`;
      expect(recorded.dialog, `${p}: the dialog closed`).toBeNull();
      expect(recorded.desc, `${p}: "${header(AFTER.counts.all)}"`).toContain(header(AFTER.counts.all));
      expect(recorded.tabs[0]?.replace(/\s+/g, ''), `${p}: the All tab counts ${AFTER.counts.all}`).toBe(`All${AFTER.counts.all}`);
      expect(recorded.notHired, `${p}: "Not hired ${AFTER.counts.not_hired}"`).toEqual([`Not hired ${AFTER.counts.not_hired}`]);
      expect(recorded.text, `${p}: ${CARD.HELP_NOT_HIRED_FORM.candidate} is not on the board`).not.toContain(CARD.HELP_NOT_HIRED_FORM.candidate);
      expectColumns(recorded, width, AFTER.candidates, MOVE.body.to, p);
    }
  });

  test('AC-4 Exactly the two writes, once each, with their bodies and the key; only signed-in reads besides; every escape, unasked write or unanswered read fails the journey', async () => {
    const { run } = await firstHelpRun();
    expectPassed(run, 'help run (npm run e2e:help)');
    for (const width of WIDTHS) {
      const seen = calls(run, width);
      expect(seen.length, `[${width}] the watcher saw the page's requests`).toBeGreaterThan(0);
      const wrong: string[] = [];
      const reached: string[] = [];
      const writes: Call[] = [];
      for (const c of seen) {
        const u = new URL(c.u);
        if (/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(u.host)) continue; // the app itself
        if (['fonts.googleapis.com', 'fonts.gstatic.com'].includes(u.host)) continue; // the web fonts
        if (COGNITO.test(c.u)) { if (c.m !== 'POST' || c.auth) wrong.push(`${c.m} ${c.u} (Cognito: POST without an Authorization header only)`); continue; }
        // NH-260: the HR frame reads the waiting documents count once per sign-in, signed in, as a GET.
        if (u.pathname === '/v1/verifications' && u.search === '?waiting=true') { if (c.m !== 'GET' || c.auth !== 'Bearer token') wrong.push(`${c.m} ${c.u} (the count read: a signed-in GET only)`); continue; }
        const api = apiOf(u);
        if (!api) { wrong.push(`${c.m} ${c.u} (another host)`); continue; }
        if (/\/ai(\/|$)|summary|\/chats?(\/|$)/i.test(u.pathname)) wrong.push(`${c.m} ${c.u} (an AI or Batsi route)`);
        if (/^\/v1\/candidates\/[^/]+/.test(u.pathname) && ![MOVE_PATH, NH_PATH].includes(u.pathname)) wrong.push(`${c.m} ${c.u} (a candidate's own data: never read here)`);
        if (u.pathname === '/v1/candidates' && (u.searchParams.has('stage') || u.searchParams.has('candidateId'))) wrong.push(`${c.m} ${c.u} (the Not hired list or a filtered read)`);
        if (/^\/v1\/(offers|interviews)/.test(u.pathname)) wrong.push(`${c.m} ${c.u} (offers or interviews)`);
        if (c.auth !== 'Bearer token') wrong.push(`${c.m} ${c.u} without a Bearer token`);
        reached.push(`${api} ${c.m} ${u.pathname}`);
        if (c.m !== 'GET' && c.m !== 'OPTIONS') writes.push(c);
      }
      expect(wrong, `[${width}] nothing leaves but signed-in reads of the three APIs, the two writes and the Cognito fake's sign-in`).toEqual([]);
      for (const m of MUST) expect(reached.includes(m), `[${width}] the page made "${m}"`).toBe(true);
      expect(writes.map((c) => `${c.m} ${new URL(c.u).pathname} ${c.body}`), `[${width}] exactly two writes, in order, with the card's bodies`).toEqual([
        `PUT ${MOVE_PATH} ${JSON.stringify(MOVE.body)}`,
        `POST ${NH_PATH} ${JSON.stringify(NH.body)}`,
      ]);
      for (const w of writes) expect(JSON.parse(w.body), `[${width}] ${w.m} body`).toEqual(w.m === 'PUT' ? MOVE.body : NH.body);
      const k = keys(run, width).filter((x) => apiOf(new URL(x.u)) === 'talent'); // the Cognito fake's sign-in POSTs are not the card's writes
      expect(k.map((x) => `${x.m} ${new URL(x.u).pathname}`), `[${width}] the key script saw the same two writes`).toEqual([`PUT ${MOVE_PATH}`, `POST ${NH_PATH}`]);
      expect(k[0]?.key, `[${width}] the move carries an Idempotency-Key`).toBe(true);

      // The answers the page got are the card's: the role, the list before, then after.
      const got = answers(run, width);
      const lists = got.filter((a) => a.m === 'GET' && new URL(a.u).pathname === '/v1/candidates' && new URL(a.u).searchParams.get('role_id') === ROLE.role_id);
      expect(lists.map((a) => [a.status, JSON.parse(a.body || '{}')]), `[${width}] the board read the role's list twice: before, then after the Not hired`).toEqual([[200, BEFORE], [200, AFTER]]);
      for (const a of lists) expect(new URL(a.u).searchParams.get('limit'), `[${width}] the board reads up to 100`).toBe('100');
      const roleReads = got.filter((a) => a.m === 'GET' && new URL(a.u).pathname === `/v1/roles/${ROLE.role_id}`);
      expect(roleReads.map((a) => JSON.parse(a.body || '{}')), `[${width}] the role read answered with the role`).toEqual([ROLE]);
      const roleList = got.filter((a) => a.m === 'GET' && new URL(a.u).pathname === '/v1/roles');
      for (const a of roleList) expect(JSON.parse(a.body || '{}'), `[${width}] Roles read the one open role`).toEqual({ roles: [ROLE] });
      const w = got.filter((a) => a.m !== 'GET');
      expect(w.map((a) => [a.status, JSON.parse(a.body || '{}')]), `[${width}] the two writes were answered with the server's answers`).toEqual([[200, MOVE.answer], [200, NH.answer]]);
    }

    // A request to any other host or route, without or with the page's sign-in, or any other write, fails the journey on both widths.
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

  test('AC-5 The video is captioned from the help.ts helpers with the real control names, in order; no caption is typed in the journey', async () => {
    const src = codeOnly(source());
    expect(src, `${FILE} exists`).not.toBe('');
    expect(src, 'the journey shows no caption of its own (help.step)').not.toMatch(/\.step\s*\(/);
    expect(src, 'the journey does not touch the caption').not.toMatch(/__help_caption/);
    expect(src, 'the journey keeps its video (no help.noVideo)').not.toMatch(/\bhelp\.noVideo\(/);
    expect(src, `the journey names its video ${FOLDER}/${VIDEO}`).toMatch(new RegExp(`\\bhelp\\.video\\(\\s*['"\`]${FOLDER}/${VIDEO}['"\`]\\s*\\)`));
    const { run } = await firstHelpRun();
    expectPassed(run, 'help run (npm run e2e:help)');
    for (const width of WIDTHS) {
      const verb = width === 'phone' ? 'Tap' : 'Click';
      const want = [
        ...(width === 'phone' ? [`${verb} Open menu`] : []),
        `${verb} Roles`,
        `${verb} ${ROLE.job_title}`,
        `${verb} Move ${MOVED}`,
        'Choose Move to',
        'Enter Why? (required)',
        `${verb} Move`,
        ...(width === 'phone' ? ['Choose Stage'] : []),
        `${verb} More actions for ${OUT}`,
        `${verb} Not hired`,
        `${verb} ${CARD.HELP_NOT_HIRED_FORM.reason}`,
        `${verb} Record not hired`,
      ];
      const captions = named(run, width, 'caption');
      expect(captions, `[${width}] the video's captions, in order, each naming a control on screen`).toEqual(want);
      // Each "Click/Tap" caption is followed by a click on that control before the next caption (the radio is a label, not a button).
      const seen = eventsFor(run, width).filter((e) => e.type === 'caption' || e.type === 'click');
      for (const [i, e] of seen.entries()) {
        if (e.type !== 'caption' || !/^(Click|Tap) /.test(e.name) || e.name.endsWith(CARD.HELP_NOT_HIRED_FORM.reason)) continue;
        const name = e.name.replace(/^(Click|Tap) /, '');
        const next = seen.slice(i + 1).find((x) => x.type === 'caption' || x.type === 'click');
        expect(next && `${next.type}:${next.name}`, `[${width}] "${e.name}" comes right before the click on it`).toMatch(new RegExp(`^click:${esc(name)}(\\s?\\d+)?$`));
      }
    }
  });

  test('AC-6 Data only from the new fixture exports, the after list worked out from the before list, built on the older exports and not copied; nothing typed in the journey or help.ts; older exports unchanged', async () => {
    const all = company as Record<string, unknown>;
    for (const [name, value] of Object.entries(CARD)) expect(all[name], `help-company.ts exports ${name} exactly as the card says`).toEqual(value);

    // One story: the role and Zanele are the interview pictures'; Ayesha is HELP_PEOPLE's manager with the schedule's id (spec check nit 1).
    const Z = SCHEDULE.HELP_ZANELE_RECORD;
    const ayesha = SCHEDULE.HELP_PANEL_MEMBERS.members.find((m) => m.name === ROLE.hiring_manager_name);
    expect(ayesha, 'the hiring manager is a Sunbird Bakery person on the people read').toBeTruthy();
    expect(ROLE.hiring_manager_id, 'the hiring manager id is the one the schedule pictures use').toBe(ayesha!.id);
    expect(ROLE.opened_by, 'Pieter opened the role').toBe(SCHEDULE.HELP_PANEL_MEMBERS.members.find((m) => m.email === SCHEDULE.HELP_RECRUITER.email)!.id);
    expect([ROLE.role_id, ROLE.job_title, ROLE.level], 'the role is Zanele\'s').toEqual([Z.role_id, Z.role_title, Z.level]);
    expect(ROLE.criteria, 'the role\'s criteria are the guest link\'s').toEqual(GUEST_CARD.answer.criteria);
    expect(ROLE.panel_size, 'a junior\'s panel size').toBe(SCHEDULE.HELP_ROLE_OPTIONS.panel_size_by_level.JUNIOR);
    expect(Date.parse(ROLE.opened_at), 'the role opened before anyone applied').toBeLessThan(Math.min(...BEFORE.candidates.map((c) => Date.parse(c.applied_at))));
    const zanele = BEFORE.candidates.find((c) => c.id === Z.id)!;
    expect(zanele, 'Zanele is on the board').toBeTruthy();
    expect([zanele.name, zanele.stage, zanele.stage_entered_at, zanele.applied_at], 'Zanele\'s row is her record').toEqual([ZANELE, Z.stage, Z.stage_entered_at, Z.applied_at]);
    expect([zanele.interviews_done, zanele.interviews_required], 'Zanele\'s board line (NH-298) is her interviews read').toEqual([SCHEDULE.HELP_ZANELE_INTERVIEWS.after.required.done, SCHEDULE.HELP_ZANELE_INTERVIEWS.after.required.total]);
    expect(BEFORE.candidates.filter((c) => c.stage !== 'INTERVIEW').every((c) => c.interviews_done === null && c.interviews_required === null), 'only the Interview row has interview numbers').toBe(true);
    expect(BEFORE.candidates.every((c) => c.offer_sent === null && c.not_hired_pending === null && c.due_at === null && c.sla_status === 'ON_TRACK' && c.mine === false), 'nothing waits, nothing is late, nobody is Pieter\'s').toBe(true);
    expect(BEFORE.candidates.every((c) => c.role_id === ROLE.role_id && c.role_title === ROLE.job_title && c.level === ROLE.level && c.hiring_manager_id === ROLE.hiring_manager_id), 'every row is of the role').toBe(true);
    expect(BEFORE.candidates.map((c) => c.id), 'the server\'s order: on track with no deadline sorts by id').toEqual(BEFORE.candidates.map((c) => c.id).sort());
    expect(NEW_PEOPLE.filter((n) => peopleNames().includes(n)), 'the three new people are not Sunbird Bakery staff').toEqual([]);
    expect(BEFORE.candidates.map((c) => c.id), 'ids follow the help company\'s form').toEqual(BEFORE.candidates.map((c) => `sunbird-${c.name.toLowerCase().replace(/ /g, '-')}`));
    expect(BEFORE.candidates.filter((c) => c.stage === 'APPLIED').map((c) => (c as { source?: string }).source), 'the two sources the app offers').toEqual(['Referral', 'LinkedIn']);

    // Counts are the list's; the Roles row counts the same.
    const count = (rows: ReadonlyArray<{ sla_status: string | null; mine: boolean }>, nh: number) => ({ all: rows.length, mine: rows.filter((r) => r.mine).length, overdue: rows.filter((r) => r.sla_status === 'OVERDUE').length, due_soon: rows.filter((r) => r.sla_status === 'DUE_SOON').length, not_hired: nh });
    expect(BEFORE.counts, 'the counts before are the list\'s').toEqual(count(BEFORE.candidates, 0));
    expect([ROLE.candidate_count, ROLE.overdue_count, ROLE.due_soon_count], 'the Roles row counts the list').toEqual([BEFORE.counts.all, BEFORE.counts.overdue, BEFORE.counts.due_soon]);

    // The move and the Not hired.
    const ayanda = BEFORE.candidates.find((c) => c.id === MOVE.candidateId)!;
    expect(ayanda.name, 'the Move form names the moved candidate').toBe(CARD.HELP_MOVE_FORM.candidate);
    expect([MOVE.answer.candidateId, MOVE.answer.from, MOVE.answer.to], 'the move answer: from her stage to the body\'s').toEqual([ayanda.id, ayanda.stage, MOVE.body.to]);
    expect(STAGE_WORD[MOVE.body.to], 'the form\'s stage word is the body\'s stage').toBe(CARD.HELP_MOVE_FORM.to);
    expect(Math.abs(COLUMNS.indexOf(STAGE_WORD[MOVE.body.to] as never) - COLUMNS.indexOf(STAGE_WORD[ayanda.stage] as never)), 'one step, as move-candidate.mjs allows').toBe(1);
    expect(MOVE.body.reason, 'the reason typed is the form\'s (W-299.1)').toBe(CARD.HELP_MOVE_FORM.reason);
    expect(MOVE.answer.at, 'saved at help mode\'s clock').toBe(HELP_TODAY.toISOString());
    const lindiwe = BEFORE.candidates.find((c) => c.id === NH.candidateId)!;
    expect([lindiwe.name, lindiwe.stage], 'the Not hired form names Lindiwe, in Screening').toEqual([CARD.HELP_NOT_HIRED_FORM.candidate, 'SCREENING']);
    expect(NH.answer, 'the final answer of record-not-hired.mjs').toEqual({ candidateId: lindiwe.id, stage: 'NOT_HIRED' });

    // The list after is the list before less Lindiwe, with Ayanda in Screening since the move (worked out here, not typed twice).
    const worked = BEFORE.candidates.filter((c) => c.id !== NH.candidateId).map((c) => (c.id === MOVE.candidateId ? { ...c, stage: MOVE.answer.to, stage_entered_at: MOVE.answer.at } : c));
    expect(AFTER.candidates, 'the list after, worked out from the list before').toEqual(worked);
    expect(AFTER.counts, 'the counts after').toEqual(count(AFTER.candidates, 1));

    // Every answer matches api/openapi.yaml (the role's hiring_manager_name is the one field the contract does not list: T-M3, finding F-A).
    const doc = contract().doc as { paths: Record<string, Record<string, { responses?: Record<string, { content?: Record<string, { schema?: unknown }> }> }>> };
    const schema = (path: string, m: string) => doc.paths[path]?.[m]?.responses?.['200']?.content?.['application/json']?.schema;
    const { hiring_manager_name: _shown, ...roleByContract } = ROLE;
    for (const [what, s, v] of [
      ['the role read', schema('/v1/roles/{id}', 'get'), roleByContract],
      ['the Roles read', schema('/v1/roles', 'get'), { roles: [roleByContract] }],
      ['the list before', schema('/v1/candidates', 'get'), BEFORE],
      ['the list after', schema('/v1/candidates', 'get'), AFTER],
      ['the move answer', schema('/v1/candidates/{id}/stage', 'put'), MOVE.answer],
    ] as const) {
      expect(s, `api/openapi.yaml describes ${what}`).toBeTruthy();
      expect(contract().check(s, v), `${what} matches api/openapi.yaml`).toEqual([]);
    }

    // Older exports stay exactly as they were, and nothing is declared twice.
    for (const [name, hash] of Object.entries(LOCKED_EXPORTS)) {
      expect(name in all, `help-company.ts still exports ${name}`).toBe(true);
      expect(sha(all[name]), `${name} is exactly as it was`).toBe(hash);
    }
    expect(company.HELP_GUEST_LINK, 'HELP_GUEST_LINK is unchanged (INT-UI-04.3)').toEqual(GUEST_CARD);
    for (const [name, value] of Object.entries(SCHEDULE)) expect(all[name], `${name} is unchanged (NH-288 step B)`).toEqual(value);
    for (const [name, value] of Object.entries(CANCEL)) expect(all[name], `${name} is unchanged (NH-290 step B)`).toEqual(value);
    for (const [name, value] of Object.entries(SCORES)) expect(all[name], `${name} is unchanged (NH-295 step B)`).toEqual(value);
    expect(HELP_TODAY.toISOString(), 'HELP_TODAY is unchanged').toBe('2026-03-02T07:00:00.000Z');
    const fixture = codeOnly(readFileSync(FIXTURE, 'utf8'));
    for (const literal of [ROLE.role_id, ROLE.hiring_manager_id, ROLE.opened_by, Z.id, MOVE.candidateId, NH.candidateId, CARD.HELP_MOVE_FORM.reason, ...NEW_PEOPLE]) {
      expect(fixture.match(new RegExp(`['"\`]${esc(literal)}['"\`]`, 'g'))?.length ?? 0, `help-company.ts writes "${literal}" at most once: the new exports use the older ones`).toBeLessThanOrEqual(1);
    }

    // The sample values live in help-company.ts, not in the journey or in help.ts.
    const src = source();
    expect(src, `${FILE} exists`).not.toBe('');
    expect(src, 'data come from e2e/fixtures/help-company.ts').toMatch(/from\s+['"]\.\.\/fixtures\/help-company(\.js|\.ts)?['"]/);
    const journey = codeOnly(src);
    for (const name of ['HELP_RECRUITER', 'HELP_SHOP_ROLE', 'HELP_SHOP_CANDIDATES', 'HELP_MOVE_FORM', 'HELP_MOVE', 'HELP_NOT_HIRED_FORM', 'HELP_NOT_HIRED']) {
      expect(journey, `the journey reads ${name}`).toMatch(new RegExp(`\\b${name}\\b`));
    }
    expect(journey, 'the journey keeps help mode\'s clock (no clock of its own)').not.toMatch(/clock\.(setFixedTime|install|setSystemTime)/);
    const helpTs = codeOnly(readFileSync(HELP_TS, 'utf8'));
    const samples = [
      ...NEW_PEOPLE, ...NEW_PEOPLE.map(first), ZANELE, ROLE.job_title, ROLE.role_id, ROLE.hiring_manager_name, ROLE.hiring_manager_id, ROLE.department,
      MOVE.candidateId, NH.candidateId, CARD.HELP_MOVE_FORM.reason, CARD.HELP_NOT_HIRED_FORM.reason, 'Referral', 'LinkedIn', SCHEDULE.HELP_RECRUITER.email, SCHEDULE.HELP_RECRUITER.password,
    ];
    for (const [where, text] of [[FILE, journey], ['e2e/support/help.ts', helpTs]] as const) {
      expect(samples.filter((s) => new RegExp(`(^|[^\\w-])${esc(s)}($|[^\\w-])`).test(text)), `no name, id, role, reason or source of the card is written in ${where}`).toEqual([]);
      expect(peopleNames().filter((n) => new RegExp(`\\b${esc(n)}\\b`).test(text)), `no Sunbird Bakery person's name is written in ${where}`).toEqual([]);
      expect(text, `no stage or reason code is written in ${where}`).not.toMatch(/\b(APPLIED|SCREENING|INTERVIEW|OFFER|HIRED|NOT_HIRED|NOT_RIGHT_EXPERIENCE|NOT_RIGHT_SKILLS|ON_TRACK)\b/);
    }
    expect(journey.match(/\d{4}-\d{2}-\d{2}|\b\d{1,2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \d{4}/g) ?? [], 'no date is written in the journey').toEqual([]);
    expect(journey.match(/\bsunbird-[a-z0-9-]+/g) ?? [], 'no id is written in the journey').toEqual([]);
    expect(journey.match(/['"`][^'"`]*\b\d+ candidates\b/g) ?? [], 'no count is written in the journey').toEqual([]);
    expect(journey.match(/\b(Screening|Applied|Interview|Offer) \(\d+\)/g) ?? [], 'no picker count is written in the journey').toEqual([]);
    expect(journey.match(/Not hired \d/g) ?? [], 'no Not hired count is written in the journey').toEqual([]);
  });

  test('AC-7 Nothing locked or built moves: no app file, no other journey, help.ts and the fixture only added to, the older help suites still here', async () => {
    const git = (...args: string[]) => execFileSync('git', args, { cwd: REPO, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    // These rules are for the pull request that adds the journey (NH-299): once the journey is in develop, a later card may change any of them.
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
    for (const j of ['schedule-an-interview.e2e.ts', 'cancel-an-interview.e2e.ts', 'read-the-panel-scores.e2e.ts', 'hr-checks-a-document.e2e.ts']) {
      expect(existsSync(join(WEB, 'e2e', 'journeys', j)), `${j} is still here`).toBe(true);
    }

    const text = source();
    expect(text, `${FILE} exists`).not.toBe('');
    expect(text, 'the journey takes its pictures with e2e/support/help.ts').toMatch(/from\s+['"]\.\.\/support\/help(\.js|\.ts)?['"]/);
    expect(text, 'the journey signs in with the locked Cognito fake, imported, not copied').toMatch(/from\s+['"]\.\.\/acceptance\/support\/cognito-fake(\.js|\.ts)?['"]/);
    const fromSrc = [...text.matchAll(/from\s+['"]([./]*src\/[^'"]+)['"]/g)].map((m) => m[1]!);
    expect(fromSrc.filter((p) => !/src\/environments\/environment(\.ts)?$/.test(p)), 'the journey imports nothing from src/ but the environment\'s addresses').toEqual([]);
    expect(codeOnly(text), 'the journey does not edit help.ts\'s modules answer for everyone: its own route answers for this journey').not.toMatch(/unroute/);

    for (const f of ['help-01.spec.ts', 'help-02.spec.ts', 'help-03.spec.ts', 'help-04.spec.ts', 'help-05.spec.ts', 'int-ui-04.3.spec.ts', 'nh-288-help.spec.ts', 'nh-290-help.spec.ts', 'nh-295-help.spec.ts']) {
      expect(existsSync(join(__dirname, f)), `${f} is still here`).toBe(true);
    }
    const lock = readFileSync(join(REPO, '.github', 'workflows', 'acceptance-lock.yml'), 'utf8');
    expect(lock).toMatch(/name: Acceptance tests locked/);
    expect(lock).toMatch(/pepla-web\/e2e\/acceptance\//);
  });
});
