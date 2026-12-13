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
import { CARD as GUEST_CARD, LOCKED_EXPORTS } from './support/int-ui-04.3';
import { SW } from './support/int-ui/summary';
import { IW, sastDay, sastTime, typeWords } from './support/int-ui/interviews';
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
import { AGENT_API, CARD as SCHEDULE, COGNITO, EMPLOYEES_API, FORBIDDEN, TALENT_API, apiOf, type Answer, type Call, type ShotFacts } from './support/nh-288-help';
import { CARD as CANCEL } from './support/nh-290-help';
import { CARD, CHANGED_BY_DONE, FOLDER, MUST, PICTURES, READS, SIGNED, VOTES, signedProbe, watcher, type Place, type State } from './support/nh-295-help';
import { contract } from './support/rec-ui/harness';
import { titleOf as recordTitle } from './support/rec-ui-02/record';

/**
 * NH-295 step B · Help pictures: Read the panel scores (Jira NH-295, INT-UI-05 leftovers, item 1).
 * One test per acceptance criterion, written from the card before any code.
 * Spec: /mnt/project-files/onboarding-cards/specs/NH-295.md, "Step B" (9 Dec 2026), D-295.7, D-295.8 and D-295.10.
 *
 * The card's work is a journey, e2e/journeys/read-the-panel-scores.e2e.ts: Pieter van Wyk, HR at the fake company Sunbird Bakery with the
 * Recruiter tick and Recruitment on, opens Zanele Khumalo's Interviews tab on 4 Mar 2026 at 09:00, the morning after the Behavioral
 * interview the schedule pictures booked. The interview is Done: the panel person the schedule chose and the guest of the guest-link
 * pictures have both given feedback. He reads "Panel scores". One picture per width, no video. These tests run that journey the way CI
 * does (normal run: `npm run e2e`; help run: `npm run e2e:help`) through support/journey-harness.ts, and check what it does and what it
 * writes. The help run goes through the recorder with support/nh-295-help.ts `watcher` (support/nh-288-help.ts's, plus a second script),
 * which sees every request the page makes and, at the picture, where the block and each of its lines sit and what the page clock says.
 * They run once, in the desktop-1280 project, and check the journey's desktop and phone runs themselves. No-backend run only. Needs
 * ImageMagick (`compare`) and python3, like HELP-01.
 *
 * These files are locked once accepted: see ./README.md and cards/nh-295-help.md.
 */

const FILE = 'read-the-panel-scores.e2e.ts';
const TITLE = 'Read the panel scores';
const JOURNEY = join(WEB, 'e2e', 'journeys', FILE);
const FIXTURE = join(WEB, 'e2e', 'fixtures', 'help-company.ts');
const HELP_TS = join(WEB, 'e2e', 'support', 'help.ts');
const OTHER_FOLDERS = ['sign-in', 'who-is-starting', 'checks-a-document', 'adds-an-employee', 'guest-before-interview', 'gets-ready', 'schedule-an-interview', 'cancel-an-interview'];
const RECORD = SCHEDULE.HELP_ZANELE_RECORD;
const ID = RECORD.id;
const NAME = `${RECORD.firstName} ${RECORD.lastName}`;
const BOOKED = SCHEDULE.HELP_ZANELE_INTERVIEWS.after.interviews[0];
const DONE = CARD.HELP_ZANELE_INTERVIEWS_DONE.interviews[0]!;
const SCORES = CARD.HELP_ZANELE_SCORES;
const ENTRY = SCORES.interviews[0]!;
const WHEN = `${sastDay(BOOKED.at)}, ${sastTime(BOOKED.at)}`;
const TYPE = typeWords(BOOKED.type)!;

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
    const run = await runJourney(FILE, { help: false, base: front.url, tag: 'n295h-normal' });
    return { run, wrote: diffSnapshots(before, mediaSnapshot()) };
  } finally {
    await front.close();
  }
});
/** A help run, and every file it left anywhere under help/media once the harness put its folder back. */
const watchedHelpRun = (tag: string) => async () => {
  const before = mediaSnapshot();
  const run = await helpRun(FILE, FOLDER, tag, watcher([NAME, IW.done]));
  return { run, elsewhere: diffSnapshots(before, mediaSnapshot()) };
};
const firstHelpRun = once(watchedHelpRun('n295h-help-1'));
const secondHelpRun = once(async () => {
  await firstHelpRun();
  return watchedHelpRun('n295h-help-2')();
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

/** Requests the journey must not let through, asked without the page's sign-in (AC-B4). Each is asked once by every page the journey opens. */
const ESCAPES = [
  ['another host', ESCAPE_URL],
  ['Cognito beyond the sign-in fake (identity pools)', 'https://cognito-identity.af-south-1.amazonaws.com/'],
  ['Postmark (an email leaving)', 'https://api.postmarkapp.com/email'],
  ['an AI route on the talent-flow API', `${TALENT_API}/v1/ai/summary`],
  ['a Batsi notes summary', `${AGENT_API}/agent/v1/talentflow/interviews/${BOOKED.id}/${['notes', 'summary'].join('-')}`], // two pieces: int-ui-07 AC-11 greps the repo for the joined route word
  ['Ask Batsi', `${AGENT_API}/v1/chats`],
  ['a people read with candidateId (guest link tokens)', `${TALENT_API}/v1/panel-members?candidateId=${ID}`],
  ['another candidate\'s scores', `${TALENT_API}/v1/candidates/another-candidate/scores`],
  ['a /v1/employees route', `${EMPLOYEES_API}/v1/employees/sunbird-thandi-mahlangu/verifications`],
] as const;
const escapeRuns = ESCAPES.map(([, url], i) => probeRun(`n295h-escape-${i}`, { kind: 'escape', url }));
/** The same kind of requests and every kind of write, sent with the page's own sign-in (support/nh-295-help.ts `signedProbe`). */
const signedRuns = SIGNED.map(([, method, path, body], i) => probeRun(`n295h-signed-${i}`, { kind: 'record', extra: signedProbe(method, path, body) }));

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
const states = (run: HelpRun, width: Width) => named(run, width, 'state').map((n) => JSON.parse(n) as State);

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const sha = (v: unknown) => createHash('sha256').update(JSON.stringify(typeof v === 'function' ? (v as () => unknown)() : v)).digest('hex');
const FAILED_LINE = /could not be (loaded|saved)|Try again/i;

function expectInPicture(c: Place | null | undefined, what: string): void {
  expect(c, `${what} is on the page`).toBeTruthy();
  expect(c!.inside, `${what} is wholly inside the picture (top ${c!.top}, bottom ${c!.bottom})`).toBe(true);
  expect(c!.uncovered, `${what} is not under the top bar or anything else`).toBe(true);
}

/** lambda/shared/scoring.mjs, loaded as the server loads it (AC-B5 works the scores answer out with it). */
type Scoring = {
  interviewNumbers: (iv: Record<string, unknown>, criteria: ReadonlyArray<{ key: string; label: string }>, votes: ReadonlyArray<Record<string, unknown>>) => {
    votes: unknown[]; pending: number; criteria: Array<{ key: string; label: string; mean: number | null }>; overall: number | null; split: boolean; consensus: number | null;
  };
  oneDecimal: (x: number | null) => number | null;
  finalScore: (per: ReadonlyArray<{ overall: number | null }>) => number | null;
  SCALE: { min: number; max: number };
};
const scoring = () => import(pathToFileURL(join(REPO, 'lambda', 'shared', 'scoring.mjs')).href) as Promise<Scoring>;

// ---------------------------------------------------------------- tests

test.describe('NH-295 step B Help pictures: Read the panel scores', () => {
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

  test('AC-B2 Exactly one picture per width, read-the-panel-scores/01-panel-scores.png, no video, nothing else; the same every time; it arrives by the retake PR', async () => {
    const { run, elsewhere } = await firstHelpRun();
    expectPassed(run, 'help run (npm run e2e:help)');
    for (const width of WIDTHS) {
      expect(filesIn(run, width), `help/media/${width}/${FOLDER}/ holds exactly the one picture`).toEqual(PICTURES.map((p) => `${p}.png`));
      const use = projectUse(width);
      expect(use.viewport, `[${width}] the journeys' size`).toEqual(width === 'phone' ? { width: 390, height: 844 } : { width: 1440, height: 900 });
      for (const p of PICTURES) {
        expect(pngSize(picture(run, width, p)), `[${width}] ${p}.png size`).toEqual({ width: use.viewport.width * use.deviceScaleFactor, height: use.viewport.height * use.deviceScaleFactor });
      }
    }
    expect(elsewhere, 'the help run writes nothing under help/media outside the two read-the-panel-scores folders (no video, no other picture)').toEqual([]);

    // The same picture every time: a second help run, and the retake script finds no change.
    expect(missingTools('compare', 'python3'), 'ImageMagick compare and python3 are installed (the retake script needs them)').toEqual([]);
    const two = (await secondHelpRun()).run;
    expectPassed(two, 'second help run');
    const same = retakeRepo('n295h-retake-same');
    placeRun(run, FOLDER, same.media);
    same.commit('first help run');
    placeRun(two, FOLDER, same.media);
    expect(same.script('filter').trim(), 'help-retake.py filter reports no change, so no retake PR opens').toBe('changed=false');

    // The pictures arrive by the retake PR: this PR adds none, and the retake lists exactly the two as new, and no video.
    const changed = prChanges('pepla-web/help/media');
    if (changed !== null && process.env['GITHUB_HEAD_REF'] !== 'help/retake' && process.env['GITHUB_BASE_REF'] !== 'main') {
      expect(changed, 'the pull request changes no file under pepla-web/help/media').toEqual([]);
    }
    const repo = retakeRepo('n295h-retake-new');
    const base = repo.commit('develop before the retake');
    placeRun(run, FOLDER, repo.media);
    expect(repo.script('filter').trim(), 'the retake finds a change').toBe('changed=true');
    const head = repo.commit('retake');
    const body = join(repo.root, 'body.md');
    repo.script('body', '--repo', 'obsydian-tech/hr-portal', '--base', base, '--head', head, '--out', body);
    const text = readFileSync(body, 'utf8');
    const expected = WIDTHS.flatMap((w) => PICTURES.map((p) => `${w}/${FOLDER}/${p}.png`)).sort();
    const fresh = [...text.matchAll(/^\| `([^`]+)` \| \(new\) \|/gm)].map((m) => m[1]).sort();
    expect(fresh, 'the retake PR lists the two pictures as new').toEqual(expected);
    const rows = [...text.matchAll(/^\| `([^`]+)` \|/gm)].map((m) => m[1]!);
    expect(rows.sort(), 'and no other picture').toEqual(expected);
    expect(rows.filter((r) => OTHER_FOLDERS.some((f) => r.includes(`/${f}/`))), 'nothing in another journey\'s folder').toEqual([]);
    const videos = [...text.matchAll(/^- (?:\[([^\]]+)\]\([^)]*\)|`([^`]+)`) \((\w+)\)$/gm)].map((m) => `${m[1] ?? m[2]} (${m[3]})`);
    expect(videos, 'the retake PR lists no video').toEqual([]);
    expect(text, 'the retake PR names no .webm file').not.toMatch(/\.webm/);
  });

  test('AC-B3 The picture shows the chosen Done interview and the whole "Panel scores" block, read on 4 Mar 2026: never loading, failed or split, nothing under the top bar, no sideways scroll', async () => {
    const { run } = await firstHelpRun();
    expectPassed(run, 'help run (npm run e2e:help)');
    for (const width of WIDTHS) {
      const all = shots(run, width);
      const st = states(run, width);
      expect(all.length, `[${width}] one picture, right after a caption step (the watcher saw help.shot take the caption down once)`).toBe(1);
      expect(st.length, `[${width}] the state script saw the same one picture`).toBe(1);
      const f = all[0]!;
      const s = st[0]!;
      const p = `[${width}] ${PICTURES[0]}`;

      // Where and when: Zanele's record, the Interviews tab, the page clock at the morning after (not help mode's 2 Mar).
      expect(f.path, `${p}: on Zanele's record`).toBe(`/hire/candidates/${ID}`);
      expect(f.title, `${p}: the record's own title`).toMatch(recordTitle(NAME)); // NH-388: "{page} · {company}"
      expect(f.tabs.filter((t) => t.selected).map((t) => t.name), `${p}: the Interviews tab is the chosen tab`).toEqual([IW.tab]);
      expect(new Date(s.now).toISOString(), `${p}: the page clock reads 4 Mar 2026 09:00 (HELP_SCORES_TODAY), not HELP_TODAY`).toBe(CARD.HELP_SCORES_TODAY.toISOString());
      expect(s.now, `${p}: not help mode's own clock`).not.toBe(HELP_TODAY.getTime());

      // Never a loading, failed or refused state; no dialog; nothing wider than the window.
      expect(f.busy, `${p}: nothing is still loading (no skeleton, nothing busy)`).toBe(false);
      expect(f.mainText, `${p}: no "${SW.loading}"`).not.toContain(SW.loading);
      expect(f.mainText, `${p}: no failed line, no Try again`).not.toMatch(FAILED_LINE);
      expect(f.mainText, `${p}: not "${SW.split}" (the panel agrees)`).not.toContain(SW.split);
      expect(f.dialog, `${p}: no dialog or drawer open`).toBeNull();
      expect(f.errors, `${p}: no field error or error summary`).toEqual([]);
      expect(f.wide, `${p}: the page is no wider than the window`).toBe(false);

      // The chosen interview: the one booked interview, Done, chosen.
      const rows = f.controls.filter((c) => c.kind === 'item');
      expect(rows.length, `${p}: one interview listed`).toBe(1);
      expect(rows[0]!.selected, `${p}: it is the chosen one`).toBe(true);
      expect(rows[0]!.name, `${p}: its row shows the type, "${WHEN}" and "${IW.done}"`).toContain(TYPE);
      expect(rows[0]!.name, `${p}: its row shows "${WHEN}"`).toContain(WHEN);
      expect(rows[0]!.name, `${p}: its row shows "${IW.done}"`).toContain(IW.done);
      expect(rows[0]!.name, `${p}: it is not cancelled`).not.toContain(IW.cancelled);
      if (width === 'desktop') {
        // Desktop: her name, the tab and the interview's row are in the picture with the block (the phone scrolls down to the block, T-S5).
        expectInPicture(f.at[NAME], '[desktop] 01: her name at the top of the record');
        expectInPicture(f.controls.find((c) => c.kind === 'tab' && c.name === IW.tab), '[desktop] 01: the Interviews tab');
        expectInPicture(rows[0], '[desktop] 01: the interview\'s row');
      }

      // The block: one "Panel scores" group, inside the chosen interview's card, whole and uncovered, reading the card's numbers.
      expect(s.groups, `${p}: one "${SW.heading}" block on the page`).toBe(1);
      expect(s.found, `${p}: the "${SW.heading}" block is there`).toBe(true);
      expect(s.cardText, `${p}: the block sits in the chosen interview's card (its type, "${WHEN}" and "${IW.done}")`).toContain(TYPE);
      expect(s.cardText, `${p}: the block's card shows "${WHEN}"`).toContain(WHEN);
      expect(s.cardText, `${p}: the block's card shows "${IW.done}"`).toContain(IW.done);
      expectInPicture(s.block, `${p}: the whole "${SW.heading}" block, from its heading to its last row`);
      expectInPicture(s.heading, `${p}: the heading "${SW.heading}"`);
      expectInPicture(s.overall, `${p}: the overall "${READS.overall}"`);
      expectInPicture(s.outOf, `${p}: "${SW.outOf}"`);
      expectInPicture(s.decisions, `${p}: "${READS.decisions}"`);
      expect(s.rows!.map((r) => r.text), `${p}: the four rows, in the answer's order, each "{label} {mean} out of 5"`).toEqual([...READS.rows]);
      for (const r of s.rows!) expectInPicture(r, `${p}: the row "${r.text}"`);
      expect(s.text, `${p}: the block reads the overall, "out of 5" and the decisions line`).toContain(`${READS.overall} ${SW.outOf} ${READS.decisions}`);
      expect(s.text, `${p}: no loading, failed or split words inside the block`).not.toMatch(new RegExp(`${esc(SW.loading)}|${esc(SW.failed)}|${esc(SW.tryAgain)}|${esc(SW.split)}`));
    }
    for (const width of WIDTHS) expect(named(run, width, 'wide'), `[${width}] the page is never wider than the window`).toEqual([]);
  });

  test('AC-B4 Only signed-in reads leave, no write at all; another host, Cognito, AI or Batsi route, another candidate\'s scores, a people read with candidateId, or any write fails the journey', async () => {
    const { run } = await firstHelpRun();
    expectPassed(run, 'help run (npm run e2e:help)');
    for (const width of WIDTHS) {
      const seen = calls(run, width);
      expect(seen.length, `[${width}] the watcher saw the page's requests`).toBeGreaterThan(0);
      const wrong: string[] = [];
      const reached = new Set<string>();
      const writes: Call[] = [];
      for (const c of seen) {
        const u = new URL(c.u);
        if (/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(u.host)) continue; // the app itself
        if (['fonts.googleapis.com', 'fonts.gstatic.com'].includes(u.host)) continue; // the web fonts
        if (COGNITO.test(c.u)) { if (c.m !== 'POST' || c.auth) wrong.push(`${c.m} ${c.u} (Cognito: POST without an Authorization header only)`); continue; }
        // nh-288-help.3 (NH-260): the HR frame reads the waiting documents count once per sign-in, signed in, as a GET.
        if (u.pathname === '/v1/verifications' && u.search === '?waiting=true') { if (c.m !== 'GET' || c.auth !== 'Bearer token') wrong.push(`${c.m} ${c.u} (the count read: a signed-in GET only)`); continue; }
        const api = apiOf(u);
        if (!api) { wrong.push(`${c.m} ${c.u} (another host)`); continue; }
        for (const [what, re] of FORBIDDEN) if (re.test(u.pathname)) wrong.push(`${c.m} ${c.u} (${what})`);
        if (c.auth !== 'Bearer token') wrong.push(`${c.m} ${c.u} without a Bearer token`);
        if (u.pathname === '/v1/panel-members' && u.searchParams.has('candidateId')) wrong.push(`${c.m} ${c.u} (people read with candidateId)`);
        reached.add(`${api} ${c.m} ${u.pathname}`);
        if (c.m !== 'GET' && c.m !== 'OPTIONS') writes.push(c);
      }
      expect(wrong, `[${width}] nothing leaves but signed-in reads of the three APIs and the Cognito fake's sign-in; no AI or Batsi route, no other candidate`).toEqual([]);
      for (const m of MUST) expect(reached.has(m), `[${width}] the page made "${m}"`).toBe(true);
      expect(writes.map((c) => `${c.m} ${c.u}`), `[${width}] no write at all: these pictures only read`).toEqual([]);

      // The answers the page got are the card's: the interviews read with the Done interview, and the scores.
      const got = answers(run, width);
      const lists = got.filter((a) => a.m === 'GET' && new URL(a.u).pathname === `/v1/candidates/${ID}/interviews`);
      expect(lists.length, `[${width}] the interviews read was answered`).toBeGreaterThan(0);
      for (const a of lists) {
        expect(a.status, `[${width}] the interviews read answered 200`).toBe(200);
        expect(JSON.parse(a.body || '{}'), `[${width}] the interviews read: the Done interview`).toEqual(CARD.HELP_ZANELE_INTERVIEWS_DONE);
      }
      const scores = got.filter((a) => a.m === 'GET' && new URL(a.u).pathname === `/v1/candidates/${ID}/scores`);
      expect(scores.length, `[${width}] the scores read was answered`).toBeGreaterThan(0);
      for (const a of scores) {
        expect(a.status, `[${width}] the scores read answered 200`).toBe(200);
        expect(JSON.parse(a.body || '{}'), `[${width}] the scores read: the card's scores`).toEqual(SCORES);
      }
      const people = got.filter((a) => new URL(a.u).pathname === '/v1/panel-members').map((a) => a.body);
      for (const b of people) expect(b, `[${width}] a people read carries no guest link token`).not.toMatch(/scoringLink|candidateId"\s*:\s*"/);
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

  test('AC-B5 Data only from the new fixture exports, the scores as sheet() works them out from the two votes, built on the schedule exports and not copied, nothing typed in the journey or help.ts, older exports unchanged', async () => {
    const all = company as Record<string, unknown>;
    // The new exports, exactly as the card's data (support/nh-295-help.ts CARD).
    for (const [name, value] of Object.entries(CARD)) expect(all[name], `help-company.ts exports ${name} exactly as the card says`).toEqual(value);
    // The schedule and cancel cards' exports are still there; this card reuses the schedule ones.
    for (const name of [...Object.keys(SCHEDULE), ...Object.keys(CANCEL)]) expect(name in all, `help-company.ts still exports ${name}`).toBe(true);

    // The story holds together: the interview the schedule pictures booked, Done, scored by the panel person it chose and the guest.
    const keep = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([k]) => !(CHANGED_BY_DONE as readonly string[]).includes(k)));
    expect(keep(DONE), 'the Done interview is the booked one: only status, can, panel and votes differ').toEqual(keep(BOOKED));
    expect(DONE.status, 'the interview is Done').toBe('COMPLETED');
    expect(Object.values(DONE.can).every((v) => v === false), 'a Done interview offers nothing').toBe(true);
    expect(CARD.HELP_ZANELE_INTERVIEWS_DONE.interviews.length).toBe(1);
    expect(DONE.panel.map((e) => e.kind), 'the chosen panel person, then the guest').toEqual(['PERSON', 'GUEST']);
    expect({ ...DONE.panel[0], feedback: undefined, vote: undefined }, 'the panel line is the schedule\'s chosen person').toEqual({ ...BOOKED.panel[0], feedback: undefined, vote: undefined });
    expect(DONE.panel.every((e) => e.feedback === 'GIVEN' && e.due_at === null), 'both have given feedback').toBe(true);
    expect(SCHEDULE.HELP_SCHEDULE_FORM.panel, 'the schedule chose this person').toEqual([BOOKED.panel[0].name]);
    expect(Date.parse(BOOKED.at), 'the clock is after the interview').toBeLessThan(CARD.HELP_SCORES_TODAY.getTime());
    expect(CARD.HELP_SCORES_TODAY.getTime() - Date.parse(BOOKED.at), 'the morning after: less than a day later').toBeLessThan(24 * 3600_000);
    expect(GUEST_CARD.answer.interview_at, 'the guest link is for the same interview').toBe(BOOKED.at);
    expect(GUEST_CARD.answer.interview_type).toBe(BOOKED.type);
    for (const v of VOTES) {
      expect(Date.parse(v.createdAt), `${v.voterId}: voted after the interview started`).toBeGreaterThanOrEqual(Date.parse(BOOKED.at));
      expect(Date.parse(v.createdAt), `${v.voterId}: before the guest link expired and before the picture`).toBeLessThan(Math.min(Date.parse(GUEST_CARD.answer.expires_at), CARD.HELP_SCORES_TODAY.getTime()));
    }
    expect(VOTES[0].voterId, 'the first vote is the chosen panel person\'s').toBe(BOOKED.panel[0].person_id);
    expect(VOTES[1].voterId, 'the second is a guest\'s, as the server names a guest voter').toMatch(/^GUEST#.{16}$/);

    // The numbers are the server's: lambda/shared/scoring.mjs on the two votes gives the scores answer (rounded as sheet() rounds).
    const S = await scoring();
    const criteria = GUEST_CARD.answer.criteria;
    const votes = VOTES.map((v) => ({ ...v, interviewId: BOOKED.id, scale: S.SCALE }));
    const iv = { interviewId: BOOKED.id, panelMemberIds: [BOOKED.panel[0].person_id], guest_link_hash: VOTES[1].voterId.slice('GUEST#'.length) };
    const n = S.interviewNumbers(iv, criteria, votes);
    expect(n.votes.length, 'both votes count (new format)').toBe(2);
    expect(n.pending, 'nobody is still to give feedback').toBe(0);
    expect(ENTRY.pending_count).toBe(n.pending);
    expect(ENTRY.criteria, 'each criterion mean, one decimal').toEqual(n.criteria.map((c) => ({ key: c.key, label: c.label, mean: S.oneDecimal(c.mean) })));
    expect(ENTRY.overall, 'the overall').toBe(S.oneDecimal(n.overall));
    expect(ENTRY.overall).toBe(4);
    expect(ENTRY.vote_count).toBe(n.votes.length);
    expect(ENTRY.split, 'not split').toBe(n.split);
    expect(ENTRY.split).toBe(false);
    expect(ENTRY.consensus).toBe(n.consensus);
    expect(SCORES.final_score, 'the final score over the one interview').toBe(S.oneDecimal(S.finalScore([n])));
    expect(SCORES.candidate_id).toBe(ID);
    expect(ENTRY.interview_id).toBe(BOOKED.id);
    expect(ENTRY.interview_type).toBe(BOOKED.type);
    expect(ENTRY.scheduled_at).toBe(BOOKED.at);
    expect(ENTRY.votes, 'the votes as sheet() sends a new vote').toEqual(VOTES.map((v) => ({ voter_id: v.voterId, scores: v.scores, rating: v.rating, comment: null, on_behalf: false, entered_by: null, submitted_at: v.createdAt })));
    expect(VOTES.map((v) => Object.values(v.scores)), 'the card\'s scores (D-295.8)').toEqual([[4, 3, 4, 3], [5, 4, 5, 4]]);
    expect(VOTES.map((v) => v.rating), 'the card\'s ratings').toEqual(['YES', 'STRONG_YES']);
    // Each panel line's vote is what interview-view.mjs voteShape gives: the rating and the mean of that vote's scores, one decimal.
    for (const [i, e] of DONE.panel.entries()) {
      const sc = Object.values(VOTES[i]!.scores);
      expect(e.vote, `panel line ${i + 1}: its vote's rating and overall`).toEqual({ rating: VOTES[i]!.rating, overall: S.oneDecimal(sc.reduce((a, b) => a + b, 0) / sc.length), on_behalf_by_name: null });
    }
    expect(DONE.votes.map((v) => v.voterId)).toEqual(VOTES.map((v) => v.voterId));
    // What the block will read, from the same numbers.
    expect(ENTRY.overall.toFixed(1)).toBe(READS.overall);
    expect(ENTRY.criteria.map((c) => `${c.label} ${c.mean.toFixed(1)} ${SW.outOf}`)).toEqual([...READS.rows]);

    // Every answer matches api/openapi.yaml.
    const doc = contract().doc as { paths: Record<string, Record<string, { responses?: Record<string, { content?: Record<string, { schema?: unknown }> }> }>> };
    const listSchema = doc.paths['/v1/candidates/{id}/interviews']?.['get']?.responses?.['200']?.content?.['application/json']?.schema;
    expect(listSchema, 'api/openapi.yaml describes the interviews read').toBeTruthy();
    expect(contract().check(listSchema, CARD.HELP_ZANELE_INTERVIEWS_DONE).filter((p) => !/must have required property/.test(p)), 'the interviews read the morning after matches api/openapi.yaml').toEqual([]);
    const scoresSchema = doc.paths['/v1/candidates/{id}/scores']?.['get']?.responses?.['200']?.content?.['application/json']?.schema;
    expect(scoresSchema, 'api/openapi.yaml describes the scores read').toBeTruthy();
    expect(contract().check(scoresSchema, SCORES).filter((p) => !/must have required property/.test(p)), 'the scores answer matches api/openapi.yaml').toEqual([]);

    // Older exports stay exactly as they were (INT-UI-04.3's record, the schedule and cancel cards), and nothing is declared twice.
    for (const [name, hash] of Object.entries(LOCKED_EXPORTS)) {
      expect(name in all, `help-company.ts still exports ${name}`).toBe(true);
      expect(sha(all[name]), `${name} is exactly as it was`).toBe(hash);
    }
    expect(company.HELP_GUEST_LINK, 'HELP_GUEST_LINK is unchanged (INT-UI-04.3)').toEqual(GUEST_CARD);
    for (const [name, value] of Object.entries(SCHEDULE)) expect(all[name], `${name} is unchanged (NH-288 step B)`).toEqual(value);
    for (const [name, value] of Object.entries(CANCEL)) expect(all[name], `${name} is unchanged (NH-290 step B)`).toEqual(value);
    expect(HELP_TODAY.toISOString(), 'HELP_TODAY is unchanged').toBe('2026-03-02T07:00:00.000Z');
    const fixture = codeOnly(readFileSync(FIXTURE, 'utf8'));
    for (const literal of [ID, BOOKED.id, BOOKED.panel[0].person_id, BOOKED.place!, SCHEDULE.HELP_RECRUITER.password]) {
      expect(fixture.match(new RegExp(`['"\`]${esc(literal)}['"\`]`, 'g'))?.length ?? 0, `help-company.ts writes "${literal}" once: the new exports use the older ones, they do not copy them`).toBeLessThanOrEqual(1);
    }
    expect(fixture.match(/['"`]Problem solving['"`]/g)?.length ?? 0, 'the criteria are written once (HELP_GUEST_LINK)').toBe(1);

    // The sample values live in help-company.ts, not in the journey or in help.ts.
    const src = source();
    expect(src, `${FILE} exists`).not.toBe('');
    expect(src, 'data come from e2e/fixtures/help-company.ts').toMatch(/from\s+['"]\.\.\/fixtures\/help-company(\.js|\.ts)?['"]/);
    const journey = codeOnly(src);
    for (const name of ['HELP_RECRUITER', 'HELP_ZANELE_RECORD', 'HELP_SCORES_TODAY', 'HELP_ZANELE_INTERVIEWS_DONE', 'HELP_ZANELE_SCORES']) {
      expect(journey, `the journey reads ${name}`).toMatch(new RegExp(`\\b${name}\\b`));
    }
    expect(journey, 'the journey sets the page clock to HELP_SCORES_TODAY').toMatch(/clock\.setFixedTime\(\s*HELP_SCORES_TODAY\s*\)/);
    const helpTs = codeOnly(readFileSync(HELP_TS, 'utf8'));
    const samples = [
      ID, NAME, RECORD.firstName, RECORD.lastName, RECORD.email, RECORD.role_title, SCHEDULE.HELP_RECRUITER.email, SCHEDULE.HELP_RECRUITER.password,
      BOOKED.id, BOOKED.place!, BOOKED.panel[0].person_id, VOTES[1].voterId, 'perm-recruitment', 'recruitment', RECORD.role_id,
      READS.decisions, ...ENTRY.criteria.map((c) => c.label), ...ENTRY.criteria.map((c) => c.key),
    ];
    for (const [where, text] of [[FILE, journey], ['e2e/support/help.ts', helpTs]] as const) {
      expect(samples.filter((s) => new RegExp(`(^|[^\\w-])${esc(s)}($|[^\\w-])`).test(text)), `no name, email, id, password, group, module, place, criterion or score line of the card is written in ${where}`).toEqual([]);
      expect(peopleNames().filter((n) => new RegExp(`\\b${esc(n)}\\b`).test(text)), `no Sunbird Bakery person's name is written in ${where}`).toEqual([]);
      expect(text, `no type, status or rating code is written in ${where}`).not.toMatch(/BEHAVIORAL|PHONE_SCREEN|TECHNICAL|CULTURE_FIT|COMPLETED|STRONG_YES|STRONG_NO|\bYES\b/);
    }
    expect(journey.match(/\d{4}-\d{2}-\d{2}|\b\d{1,2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \d{4}/g) ?? [], 'no date is written in the journey').toEqual([]);
    expect(journey.match(/\b\d{1,2}:\d{2}\b/g) ?? [], 'no time is written in the journey').toEqual([]);
    expect(journey.match(/\bsunbird-[a-z0-9-]+/g) ?? [], 'no id is written in the journey').toEqual([]);
    expect(journey.match(/\b\d\.\d\b/g) ?? [], 'no score is written in the journey (4.0, 4.5, 3.5 come from the fixture)').toEqual([]);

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
      expect(captions, `[${width}] the card's step: "${verb} ${IW.tab}"`).toContain(`${verb} ${IW.tab}`);
    }
  });

  test('AC-B6 Nothing locked or built moves: no app file, no other journey, help.ts and the fixture only added to, the older help suites still here', async () => {
    const git = (...args: string[]) => execFileSync('git', args, { cwd: REPO, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    // These rules are for the pull request that adds the journey (NH-295 step B): once the journey is in develop, a later card may change any of them.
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
    expect(existsSync(join(WEB, 'e2e', 'journeys', 'schedule-an-interview.e2e.ts')), 'the schedule journey this one follows is still here').toBe(true);
    expect(existsSync(join(WEB, 'e2e', 'journeys', 'cancel-an-interview.e2e.ts')), 'the cancel journey is still here').toBe(true);

    const text = source();
    expect(text, `${FILE} exists`).not.toBe('');
    expect(text, 'the journey takes its pictures with e2e/support/help.ts').toMatch(/from\s+['"]\.\.\/support\/help(\.js|\.ts)?['"]/);
    expect(text, 'the journey signs in with the locked Cognito fake, imported, not copied').toMatch(/from\s+['"]\.\.\/acceptance\/support\/cognito-fake(\.js|\.ts)?['"]/);
    const fromSrc = [...text.matchAll(/from\s+['"]([./]*src\/[^'"]+)['"]/g)].map((m) => m[1]!);
    expect(fromSrc.filter((p) => !/src\/environments\/environment(\.ts)?$/.test(p)), 'the journey imports nothing from src/ but the environment\'s addresses').toEqual([]);
    expect(codeOnly(text), 'the journey does not edit help.ts\'s modules answer for everyone: its own route answers for this journey').not.toMatch(/unroute/);

    // The locked tests this card leans on are still here; they run in this same acceptance run and must stay green,
    // and the "Acceptance tests locked" check, green on the PR, proves no file in this folder changed.
    for (const f of ['help-01.spec.ts', 'help-02.spec.ts', 'help-03.spec.ts', 'help-04.spec.ts', 'help-05.spec.ts', 'int-ui-04.3.spec.ts', 'int-ui-05.spec.ts', 'nh-288-help.spec.ts', 'nh-290-help.spec.ts']) {
      expect(existsSync(join(__dirname, f)), `${f} is still here`).toBe(true);
    }
    const lock = readFileSync(join(REPO, '.github', 'workflows', 'acceptance-lock.yml'), 'utf8');
    expect(lock).toMatch(/name: Acceptance tests locked/);
    expect(lock).toMatch(/pepla-web\/e2e\/acceptance\//);
    expect(GUEST_CARD.answer.candidate_first, 'the schedule, guest, cancel and scores pictures tell one story').toBe(RECORD.firstName);
  });
});
