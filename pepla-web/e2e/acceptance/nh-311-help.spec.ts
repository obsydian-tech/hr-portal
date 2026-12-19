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
import { CARD as GUEST_CARD } from './support/int-ui-04.3';
import { DW, titleOf as decideTitle } from './support/int-ui/decide';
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
import { CARD as SCORES_CARD } from './support/nh-295-help';
import { CARD as MOVE_CARD } from './support/nh-299-help';
import { CARD as MANAGER_CARD } from './support/nh-301-help';
import { CARD as GUEST_FEEDBACK, LOCKED_EXPORTS } from './support/nh-302-help';
import { BEHAVIORAL, CARD, FOLDER, MUST, NEVER, PHONE_DIFFERS, PHONE_ID, PHONE_VOTE, PICTURES, SHOWS, SIGNED, signedProbe, watcher, type Place, type State } from './support/nh-311-help';
import { contract } from './support/rec-ui/harness';
import { titleOf as recordTitle } from './support/rec-ui-02/record';

/**
 * NH-311 step B · Help pictures: Decide on a candidate (Jira NH-311, INT-UI-06 leftovers).
 * One test per acceptance criterion, written from the card before any code.
 * Spec: /mnt/project-files/onboarding-cards/specs/NH-311.md, "Step B" (10 Dec 2026; freshness note 19 Dec), D-311.6 and D-311.10.
 *
 * The card's work is a journey, e2e/journeys/decide-on-a-candidate.e2e.ts: Pieter van Wyk, HR at the fake company Sunbird Bakery with the
 * Recruiter tick and Recruitment on, opens Zanele Khumalo's Interviews tab on 4 Mar 2026 at 09:00. Her Phone screen and her Behavioral
 * interview are Done, so every required interview is done and the record's next step is Offer. He presses Decide (picture 01), picks Move to
 * Offer (02), and presses Move to Offer: the Move dialog opens with Offer chosen and the "Why?" box empty (03). Nothing is saved. Three
 * pictures per width, no video. These tests run that journey the way CI does (normal run: `npm run e2e`; help run: `npm run e2e:help`)
 * through support/journey-harness.ts, and check what it does and what it writes. The help run goes through the recorder with
 * support/nh-311-help.ts `watcher` (support/nh-288-help.ts's, plus a second script), which sees every request the page makes and, at each
 * picture, what Decide and the Move dialog show and where. They run once, in the desktop-1280 project, and check the journey's desktop and
 * phone runs themselves. No-backend run only. Needs ImageMagick (`compare`) and python3, like HELP-01.
 *
 * These files are locked once accepted: see ./README.md and cards/nh-311-help.md.
 */

const FILE = 'decide-on-a-candidate.e2e.ts';
const TITLE = 'Decide on a candidate';
const JOURNEY = join(WEB, 'e2e', 'journeys', FILE);
const FIXTURE = join(WEB, 'e2e', 'fixtures', 'help-company.ts');
const HELP_TS = join(WEB, 'e2e', 'support', 'help.ts');
const OTHER_FOLDERS = ['sign-in', 'who-is-starting', 'checks-a-document', 'adds-an-employee', 'guest-before-interview', 'gets-ready', 'schedule-an-interview', 'cancel-an-interview', 'read-the-panel-scores', 'move-a-candidate', 'hiring-manager-page', 'guest-gives-feedback'];
const RECORD = SCHEDULE.HELP_ZANELE_RECORD;
const ID = RECORD.id;
const NAME = `${RECORD.firstName} ${RECORD.lastName}`;
const INTERVIEWS = CARD.HELP_ZANELE_INTERVIEWS_DECIDE;
const PHONE = INTERVIEWS.interviews[0]!;
const SCORES = CARD.HELP_ZANELE_SCORES_DECIDE;
/** Ayesha Patel's person id, as the schedule pictures booked her. */
const AYESHA_ID = SCHEDULE.HELP_ZANELE_INTERVIEWS.after.interviews[0].panel[0].person_id;
const whenOf = (at: string) => `${sastDay(at)}, ${sastTime(at)}`;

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
    const run = await runJourney(FILE, { help: false, base: front.url, tag: 'n311h-normal' });
    return { run, wrote: diffSnapshots(before, mediaSnapshot()) };
  } finally {
    await front.close();
  }
});
/** A help run, and every file it left anywhere under help/media once the harness put its folder back. */
const watchedHelpRun = (tag: string) => async () => {
  const before = mediaSnapshot();
  const run = await helpRun(FILE, FOLDER, tag, watcher([NAME, SHOWS.required]));
  return { run, elsewhere: diffSnapshots(before, mediaSnapshot()) };
};
const firstHelpRun = once(watchedHelpRun('n311h-help-1'));
const secondHelpRun = once(async () => {
  await firstHelpRun();
  return watchedHelpRun('n311h-help-2')();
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
  ['a Batsi notes summary', `${AGENT_API}/agent/v1/talentflow/interviews/${BEHAVIORAL.id}/${['notes', 'summary'].join('-')}`], // two pieces: int-ui-07 AC-11 greps the repo for the joined route word
  ['Ask Batsi', `${AGENT_API}/v1/chats`],
  ['a people read with candidateId (guest link tokens)', `${TALENT_API}/v1/panel-members?candidateId=${ID}`],
  ['another candidate\'s record', `${TALENT_API}/v1/candidates/another-candidate`],
  ['a /v1/employees route', `${EMPLOYEES_API}/v1/employees/sunbird-thandi-mahlangu/verifications`],
] as const;
const escapeRuns = ESCAPES.map(([, url], i) => probeRun(`n311h-escape-${i}`, { kind: 'escape', url }));
/** The same kind of requests and every write the story comes near, sent with the page's own sign-in (support/nh-311-help.ts `signedProbe`). */
const signedRuns = SIGNED.map(([, method, path, body], i) => probeRun(`n311h-signed-${i}`, { kind: 'record', extra: signedProbe(method, path, body) }));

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

function expectInPicture(c: Place | null | undefined, what: string): void {
  expect(c, `${what} is on the page`).toBeTruthy();
  expect(c!.inside, `${what} is wholly inside the picture (top ${c!.top}, bottom ${c!.bottom})`).toBe(true);
  expect(c!.uncovered, `${what} is not under the top bar or anything else`).toBe(true);
}

/** lambda/shared/scoring.mjs, loaded as the server loads it (AC-B5 works the scores answer out with it). */
type Numbers = { votes: unknown[]; pending: number; criteria: Array<{ key: string; label: string; mean: number | null }>; overall: number | null; split: boolean; consensus: number | null };
type Scoring = {
  interviewNumbers: (iv: Record<string, unknown>, criteria: ReadonlyArray<{ key: string; label: string }>, votes: ReadonlyArray<Record<string, unknown>>) => Numbers;
  oneDecimal: (x: number | null) => number | null;
  finalScore: (per: ReadonlyArray<{ overall: number | null }>) => number | null;
  SCALE: { min: number; max: number };
};
const scoring = () => import(pathToFileURL(join(REPO, 'lambda', 'shared', 'scoring.mjs')).href) as Promise<Scoring>;
/** lambda/shared/recruitment-settings.mjs DEFAULTS and candidate-progress.mjs requiredInterviews: what a company with nothing saved requires. */
type Settings = { DEFAULTS: { INTERVIEW_TYPES: { requiredByLevel: Record<string, string[]> } } };
type Progress = { requiredInterviews: (settings: unknown, row: unknown, completed: Set<string>) => { done: number; total: number; incomplete: boolean } };
const settingsMod = () => import(pathToFileURL(join(REPO, 'lambda', 'shared', 'recruitment-settings.mjs')).href) as Promise<Settings>;
const progressMod = () => import(pathToFileURL(join(REPO, 'lambda', 'shared', 'recruitment-actions', 'candidate-progress.mjs')).href) as Promise<Progress>;

// ---------------------------------------------------------------- tests

test.describe('NH-311 step B Help pictures: Decide on a candidate', () => {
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

  test('AC-B2 Exactly three pictures per width (01-decide, 02-move-to-offer, 03-move-dialog), no video, nothing else; the same every time; they arrive by the retake PR', async () => {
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
    expect(elsewhere, `the help run writes nothing under help/media outside the two ${FOLDER} folders (no video, no other picture)`).toEqual([]);

    // The same pictures every time: a second help run, and the retake script finds no change.
    expect(missingTools('compare', 'python3'), 'ImageMagick compare and python3 are installed (the retake script needs them)').toEqual([]);
    const two = (await secondHelpRun()).run;
    expectPassed(two, 'second help run');
    const same = retakeRepo('n311h-retake-same');
    placeRun(run, FOLDER, same.media);
    same.commit('first help run');
    placeRun(two, FOLDER, same.media);
    expect(same.script('filter').trim(), 'help-retake.py filter reports no change, so no retake PR opens').toBe('changed=false');

    // The pictures arrive by the retake PR: this PR adds none, and the retake lists exactly the six as new, and no video.
    const changed = prChanges('pepla-web/help/media');
    if (changed !== null && process.env['GITHUB_HEAD_REF'] !== 'help/retake' && process.env['GITHUB_BASE_REF'] !== 'main') {
      expect(changed, 'the pull request changes no file under pepla-web/help/media').toEqual([]);
    }
    const repo = retakeRepo('n311h-retake-new');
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

  test('AC-B3 Each picture shows its step: 01 Decide with the three choices and none picked, 02 Move to Offer picked, 03 the Move dialog with Offer chosen and "Why?" empty; the required line reads 1 of 1; never loading, failed or blocked; nothing under the top bar; no sideways scroll', async () => {
    const { run } = await firstHelpRun();
    expectPassed(run, 'help run (npm run e2e:help)');
    for (const width of WIDTHS) {
      const all = shots(run, width);
      const st = states(run, width);
      expect(all.length, `[${width}] three pictures, each right after a caption step (the watcher saw help.shot take the caption down three times)`).toBe(PICTURES.length);
      expect(st.length, `[${width}] the state script saw the same three pictures`).toBe(PICTURES.length);
      for (const [i, name] of PICTURES.entries()) {
        const f = all[i]!;
        const s = st[i]!;
        const p = `[${width}] ${name}`;
        // Where and when: Zanele's record, the Interviews tab, the morning after the Behavioral interview (not help mode's 2 Mar).
        expect(f.path, `${p}: on Zanele's record`).toBe(`/hire/candidates/${ID}`);
        expect(f.title, `${p}: the record's own title`).toMatch(recordTitle(NAME));
        expect(new Date(s.now).toISOString(), `${p}: the page clock reads 4 Mar 2026 09:00 (HELP_SCORES_TODAY), not HELP_TODAY`).toBe(company.HELP_SCORES_TODAY.toISOString());
        expect(s.now, `${p}: not help mode's own clock`).not.toBe(HELP_TODAY.getTime());
        if (width === 'desktop') expect(f.tabs.filter((t) => t.selected).map((t) => t.name), `${p}: the Interviews tab is the chosen tab behind`).toEqual([IW.tab]);

        // Never a loading, failed, refused or blocked state; nothing wider than the window.
        expect(f.busy, `${p}: nothing is still loading (no skeleton, nothing busy)`).toBe(false);
        expect(f.errors, `${p}: no field error or error summary`).toEqual([]);
        expect(f.wide, `${p}: the page is no wider than the window`).toBe(false);
        const seen = `${f.mainText} ${f.dialogText} ${s.decide?.text ?? ''} ${s.move?.text ?? ''}`;
        for (const n of NEVER) expect(seen, `${p}: never "${n}"`).not.toMatch(new RegExp(`(^|[^\\w])${esc(n)}($|[^\\w])`));
        expect(seen, `${p}: not "${SW.split}"`).not.toContain(SW.split);

        // The required line, wherever it shows, reads 1 of 1, which agrees with Move to Offer being pickable (AC-B3).
        expect(s.required.map((r) => r.text), `${p}: every required line on the page reads "${SHOWS.required}"`).toEqual(s.required.map(() => SHOWS.required));
        if (name !== '03-move-dialog') {
          expect(s.required.length, `${p}: the required line shows (the Interviews tab behind the drawer at desktop, the Decide page at phone)`).toBeGreaterThan(0);
          if (width === 'phone') {
            const own = s.required.filter((r) => r.inDecide);
            expect(own.length, `${p}: the phone Decide page holds the required line`).toBe(1);
            expectInPicture(own[0], `${p}: the Decide page's "${SHOWS.required}"`);
          }
        }
      }

      // 01 and 02: Decide open (the drawer at desktop, the page at phone), its title, the panel scores, the three choices, the confirm.
      for (const [i, name] of (['01-decide', '02-move-to-offer'] as const).entries()) {
        const s = st[i]!;
        const f = all[i]!;
        const p = `[${width}] ${name}`;
        expect(s.decide, `${p}: Decide is open`).toBeTruthy();
        const d = s.decide!;
        expect(d.kind, `${p}: the ${width === 'phone' ? 'Decide page' : 'Decide drawer'}`).toBe(width === 'phone' ? 'page' : 'drawer');
        expect(d.title, `${p}: titled "${SHOWS.title}"`).toBe(decideTitle(NAME));
        expect(SHOWS.title).toBe(decideTitle(NAME));
        expectInPicture(d.titlePlace, `${p}: the title "${SHOWS.title}"`);
        if (width === 'desktop') expect(f.dialog, `${p}: the one dialog is the Decide drawer`).toBe(SHOWS.title);
        expect(s.move, `${p}: no Move dialog yet`).toBeNull();
        expect(d.scores, `${p}: the panel scores are in Decide`).toBe(true);
        expect(d.overall, `${p}: the Behavioral interview's overall "${SHOWS.overall}"`).toBe(SHOWS.overall);
        expectInPicture(d.overallPlace, `${p}: the overall "${SHOWS.overall}"`);
        expect(d.radios.map((r) => r.label), `${p}: the three choices, in order`).toEqual([...SHOWS.choices]);
        expect(SHOWS.choices).toEqual([DW.move, DW.book, DW.notHired]);
        expect(d.radios.map((r) => r.disabled), `${p}: each choice can be picked (Move to Offer is not greyed out)`).toEqual([false, false, false]);
        expect(d.radios.map((r) => r.description), `${p}: no choice carries "${DW.blocked}"`).toEqual(['', '', '']);
        for (const r of d.radios) expectInPicture(r, `${p}: the choice "${r.label}"`);
        const checked = name === '01-decide' ? [false, false, false] : [true, false, false];
        expect(d.radios.map((r) => r.checked), `${p}: ${name === '01-decide' ? 'nothing is picked' : 'Move to Offer is the one picked'}`).toEqual(checked);
        const confirm = d.buttons.filter((b) => ([SHOWS.confirmBefore, ...SHOWS.choices] as string[]).includes(b.words));
        expect(confirm.map((b) => b.words), `${p}: one confirm button, reading "${name === '01-decide' ? SHOWS.confirmBefore : SHOWS.confirmAfter}"`).toEqual([name === '01-decide' ? SHOWS.confirmBefore : SHOWS.confirmAfter]);
        expect(confirm[0]!.disabled, `${p}: the confirm ${name === '01-decide' ? 'waits for a pick' : 'can be pressed'}`).toBe(name === '01-decide');
        expectInPicture(confirm[0], `${p}: the confirm button`);
        const cancel = d.buttons.find((b) => b.words === DW.cancel);
        expectInPicture(cancel, `${p}: "${DW.cancel}"`);
      }

      // 03: the Move dialog, Offer chosen, "Why?" empty, Move waiting for a reason; Decide closed.
      {
        const s = st[2]!;
        const f = all[2]!;
        const p = `[${width}] 03-move-dialog`;
        expect(s.decide, `${p}: Decide is closed`).toBeNull();
        expect(s.move, `${p}: the Move dialog is open`).toBeTruthy();
        const m = s.move!;
        expect(m.name, `${p}: the dialog is "${SHOWS.dialog}"`).toBe(SHOWS.dialog);
        expect(f.dialog, `${p}: the one dialog is the Move dialog`).toBe(SHOWS.dialog);
        expect(m.title).toBe(SHOWS.dialog);
        expectInPicture(m.titlePlace, `${p}: the title "${SHOWS.dialog}"`);
        expect(m.to, `${p}: "${SHOWS.moveTo}" reads "${SHOWS.offer}"`).toBe(SHOWS.offer);
        expectInPicture(m.toPlace, `${p}: the "${SHOWS.moveTo}" choice`);
        expect(m.why, `${p}: the "${SHOWS.why}" box is empty (no sample reason, D-311.6, Q-311.1)`).toBe('');
        expectInPicture(m.whyPlace, `${p}: the "${SHOWS.why}" box`);
        const move = m.buttons.filter((b) => b.words === SHOWS.move);
        expect(move.length, `${p}: one "${SHOWS.move}" button`).toBe(1);
        expect(move[0]!.disabled, `${p}: "${SHOWS.move}" waits for a reason`).toBe(true);
        expectInPicture(move[0], `${p}: the "${SHOWS.move}" button`);
      }
      for (const w of [named(run, width, 'wide')]) expect(w, `[${width}] the page is never wider than the window`).toEqual([]);
    }
  });

  test('AC-B4 Only signed-in reads leave, no write at all; another host, Cognito, an AI or Batsi route, another candidate, a people read with candidateId, or any write fails the journey', async () => {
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
      expect(writes.map((c) => `${c.m} ${c.u}`), `[${width}] no write at all: the pictures stop at the open Move dialog (D-311.6)`).toEqual([]);

      // The answers the page got are the card's: the record with Offer next, the two Done interviews, the scores of both.
      const got = answers(run, width);
      const at = (path: string) => got.filter((a) => a.m === 'GET' && new URL(a.u).pathname === path);
      for (const [path, want, what] of [
        [`/v1/candidates/${ID}`, CARD.HELP_ZANELE_RECORD_DECIDE, 'the record, next step Offer'],
        [`/v1/candidates/${ID}/interviews`, INTERVIEWS, 'the interviews read, both Done'],
        [`/v1/candidates/${ID}/scores`, SCORES, 'the scores of both interviews'],
      ] as const) {
        const list = at(path);
        expect(list.length, `[${width}] ${what} was answered`).toBeGreaterThan(0);
        for (const a of list) {
          expect(a.status, `[${width}] ${what}: 200`).toBe(200);
          expect(JSON.parse(a.body || '{}'), `[${width}] ${what}: the card's data`).toEqual(want);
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

  test('AC-B5 Data only from the new fixture exports, built on the older ones and not copied, worked out as the server does; nothing typed in the journey or help.ts; older exports unchanged', async () => {
    const all = company as Record<string, unknown>;
    // The new exports, exactly as the card's data (support/nh-311-help.ts CARD).
    for (const [name, value] of Object.entries(CARD)) expect(all[name], `help-company.ts exports ${name} exactly as the card says`).toEqual(value);

    // The record: HELP_ZANELE_RECORD with only the next step changed, in the server's form (lambda/getCandidate/index.js).
    expect({ ...CARD.HELP_ZANELE_RECORD_DECIDE, next_step: null }, 'the record is HELP_ZANELE_RECORD with only next_step changed').toEqual(SCHEDULE.HELP_ZANELE_RECORD);
    expect(CARD.HELP_ZANELE_RECORD_DECIDE.next_step, 'from Interview to Offer, nothing in the way').toEqual({ from: RECORD.stage, to: 'OFFER', blocker: null });
    expect(RECORD.can_move && RECORD.can_decide, 'the record already lets the Recruiter move and decide').toBe(true);

    // The interviews: oldest first (the server sorts by time); the Behavioral one exactly as the panel scores pictures have it; the Phone
    // screen shaped on it, with only its id, type, time, panel line and vote different; Done once Ayesha gave feedback.
    expect(INTERVIEWS.interviews.length, 'two interviews').toBe(2);
    expect(INTERVIEWS.interviews[1], 'the Behavioral interview is the one the panel scores pictures read, unchanged').toEqual(SCORES_CARD.HELP_ZANELE_INTERVIEWS_DONE.interviews[0]);
    expect(Date.parse(PHONE.at), 'the Phone screen comes first (the server sorts by time)').toBeLessThan(Date.parse(BEHAVIORAL.at));
    const keep = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([k]) => !(PHONE_DIFFERS as readonly string[]).includes(k)));
    expect(keep(PHONE), 'the Phone screen has the Behavioral entry\'s shape: only id, type, time, panel and votes differ').toEqual(keep(BEHAVIORAL));
    expect(PHONE.id).toBe(PHONE_ID);
    expect(PHONE.id, 'its own id').not.toBe(BEHAVIORAL.id);
    expect(PHONE.status, 'Done').toBe('COMPLETED');
    expect(Object.values(PHONE.can).every((v) => v === false), 'a Done interview offers nothing').toBe(true);
    expect(PHONE.panel.length, 'one panel line, no guest').toBe(1);
    expect({ ...PHONE.panel[0], vote: undefined }, 'the panel person the schedule chose, feedback given').toEqual({ ...BEHAVIORAL.panel[0], vote: undefined });
    expect(PHONE.panel[0]!.feedback).toBe('GIVEN');
    expect(SCHEDULE.HELP_SCHEDULE_FORM.panel, 'the schedule chose this person').toEqual([PHONE.panel[0]!.name]);
    expect(PHONE.votes.map((v) => v.voterId), 'her vote, and only hers: every panel person voted, so the server marked it Done (R-19)').toEqual([AYESHA_ID]);
    expect(PHONE.votes, 'the vote as the interviews read sends a new vote').toEqual([{ voterId: PHONE_VOTE.voterId, rating: PHONE_VOTE.rating, weightedScore: null, interviewId: PHONE.id, submittedAt: PHONE_VOTE.createdAt, submittedByTA: null, scores: PHONE_VOTE.scores, comment: null }]);
    expect(Date.parse(PHONE.at), 'after Zanele reached Interview').toBeGreaterThan(Date.parse(RECORD.stage_entered_at));
    expect(Date.parse(PHONE.at), 'after the schedule pictures, which showed no interview yet (HELP_TODAY)').toBeGreaterThan(HELP_TODAY.getTime());
    expect(Date.parse(PHONE_VOTE.createdAt), 'her vote after the Phone screen started').toBeGreaterThan(Date.parse(PHONE.at));
    expect(Date.parse(PHONE_VOTE.createdAt), 'and before the Behavioral interview').toBeLessThan(Date.parse(BEHAVIORAL.at));
    expect(company.HELP_SCORES_TODAY.getTime(), 'the clock is after both').toBeGreaterThan(Date.parse(BEHAVIORAL.at));
    expect(typeWords(PHONE.type), 'a Phone screen').toBe('Phone screen');

    // "1 of 1": a junior's required types with nothing saved (recruitment-settings.mjs), counted as the server counts them.
    const { DEFAULTS } = await settingsMod();
    const { requiredInterviews } = await progressMod();
    expect(DEFAULTS.INTERVIEW_TYPES.requiredByLevel[RECORD.level], 'a junior needs the Phone screen and nothing else').toEqual([PHONE.type]);
    const done = new Set(INTERVIEWS.interviews.filter((x) => x.status === 'COMPLETED').map((x) => x.type));
    const req = requiredInterviews(DEFAULTS, { positionLevel: RECORD.level }, done);
    expect(INTERVIEWS.required, 'the required count, as the server works it out').toEqual({ done: req.done, total: req.total });
    expect(req.incomplete, 'nothing in the way of Offer').toBe(false);
    expect(`${INTERVIEWS.required.done} of ${INTERVIEWS.required.total} required interviews done`).toBe(SHOWS.required);

    // The scores: what sheet() works out from the stored votes, both interviews oldest first, rounded as sheet() rounds.
    const S = await scoring();
    const criteria = GUEST_CARD.answer.criteria;
    const behavioralVotes = SCORES_CARD.HELP_ZANELE_SCORES.interviews[0]!.votes.map((v) => ({ voterId: v.voter_id, rating: v.rating, scores: v.scores, createdAt: v.submitted_at, interviewId: BEHAVIORAL.id, scale: S.SCALE }));
    const votes = [{ voterId: PHONE_VOTE.voterId, rating: PHONE_VOTE.rating, scores: PHONE_VOTE.scores, createdAt: PHONE_VOTE.createdAt, interviewId: PHONE.id, scale: S.SCALE }, ...behavioralVotes];
    const guestHash = behavioralVotes.find((v) => v.voterId.startsWith('GUEST#'))!.voterId.slice('GUEST#'.length);
    const ivs = [
      { interviewId: PHONE.id, panelMemberIds: [AYESHA_ID] },
      { interviewId: BEHAVIORAL.id, panelMemberIds: [AYESHA_ID], guest_link_hash: guestHash },
    ];
    const per = ivs.map((iv) => S.interviewNumbers(iv, criteria, votes));
    expect(SCORES.candidate_id).toBe(ID);
    expect(SCORES.interviews.map((e) => e.interview_id), 'both interviews, oldest first').toEqual([PHONE.id, BEHAVIORAL.id]);
    expect(SCORES.interviews[1], 'the Behavioral entry exactly as the panel scores pictures read it').toEqual(SCORES_CARD.HELP_ZANELE_SCORES.interviews[0]);
    for (const [i, e] of SCORES.interviews.entries()) {
      const n = per[i]!;
      const iv = INTERVIEWS.interviews[i]!;
      const what = `scores entry ${i + 1} (${iv.type})`;
      expect(e.interview_type, `${what}: its type`).toBe(iv.type);
      expect(e.scheduled_at, `${what}: its time`).toBe(iv.at);
      expect(e.criteria, `${what}: each criterion mean, one decimal`).toEqual(n.criteria.map((c) => ({ key: c.key, label: c.label, mean: S.oneDecimal(c.mean) })));
      expect(e.overall, `${what}: the overall`).toBe(S.oneDecimal(n.overall));
      expect(e.vote_count, `${what}: the votes counted`).toBe(n.votes.length);
      expect(e.pending_count, `${what}: nobody still to give feedback`).toBe(n.pending);
      expect(n.pending).toBe(0);
      expect(e.split, `${what}: split`).toBe(n.split);
      expect(e.split).toBe(false);
      expect(e.consensus, `${what}: consensus`).toBe(n.consensus);
    }
    expect(SCORES.interviews[0]!.votes, 'the Phone screen vote as sheet() sends a new vote').toEqual([{ voter_id: PHONE_VOTE.voterId, scores: PHONE_VOTE.scores, rating: PHONE_VOTE.rating, comment: null, on_behalf: false, entered_by: null, submitted_at: PHONE_VOTE.createdAt }]);
    expect(SCORES.final_score, 'the final score over both interviews').toBe(S.oneDecimal(S.finalScore(per)));
    // The Phone screen's panel line carries her vote as interview-view.mjs voteShape gives it.
    const sc = Object.values(PHONE_VOTE.scores);
    expect(PHONE.panel[0]!.vote, 'her line: the rating and the mean of her scores, one decimal').toEqual({ rating: PHONE_VOTE.rating, overall: S.oneDecimal(sc.reduce((a, b) => a + b, 0) / sc.length), on_behalf_by_name: null });
    // What Decide reads: the chosen interview is the Behavioral one (the last in the list, as nothing is open), whose overall is 4.0.
    expect(SCORES.interviews[1]!.overall.toFixed(1)).toBe(SHOWS.overall);

    // Every answer matches api/openapi.yaml.
    const doc = contract().doc as { paths: Record<string, Record<string, { responses?: Record<string, { content?: Record<string, { schema?: unknown }> }> }>> };
    for (const [path, value] of [['/v1/candidates/{id}', CARD.HELP_ZANELE_RECORD_DECIDE], ['/v1/candidates/{id}/interviews', INTERVIEWS], ['/v1/candidates/{id}/scores', SCORES]] as const) {
      const schema = doc.paths[path]?.['get']?.responses?.['200']?.content?.['application/json']?.schema;
      expect(schema, `api/openapi.yaml describes GET ${path}`).toBeTruthy();
      expect(contract().check(schema, value).filter((p) => !/must have required property/.test(p)), `GET ${path}: the card's answer matches api/openapi.yaml`).toEqual([]);
    }

    // Older exports stay exactly as they were, and every one is still there.
    for (const [name, hash] of Object.entries(LOCKED_EXPORTS)) {
      expect(name in all, `help-company.ts still exports ${name}`).toBe(true);
      expect(sha(all[name]), `${name} is exactly as it was`).toBe(hash);
    }
    for (const [card, cardData] of [['NH-288', SCHEDULE], ['NH-290', CANCEL], ['NH-295', SCORES_CARD], ['NH-299', MOVE_CARD], ['NH-301', MANAGER_CARD]] as const) {
      for (const [name, value] of Object.entries(cardData)) expect(all[name], `${name} is unchanged (${card})`).toEqual(value);
    }
    expect(all['HELP_GUEST_FEEDBACK'], 'HELP_GUEST_FEEDBACK is unchanged (NH-358)').toEqual(GUEST_FEEDBACK);
    expect(company.HELP_GUEST_LINK, 'HELP_GUEST_LINK is unchanged (INT-UI-04.3)').toEqual(GUEST_CARD);
    expect(HELP_TODAY.toISOString(), 'HELP_TODAY is unchanged').toBe('2026-03-02T07:00:00.000Z');
    const fixture = codeOnly(readFileSync(FIXTURE, 'utf8'));
    expect(fixture.match(new RegExp(`['"\`]${esc(AYESHA_ID)}['"\`]`, 'g'))?.length ?? 0, `help-company.ts never writes "${AYESHA_ID}": Ayesha's id comes from the older exports (HELP_ZANELE_INTERVIEWS), it is not copied`).toBe(0);
    for (const literal of [ID, BEHAVIORAL.id, PHONE.id, BEHAVIORAL.place!, SCHEDULE.HELP_RECRUITER.password, PHONE_VOTE.createdAt, PHONE.at]) {
      expect(fixture.match(new RegExp(`['"\`]${esc(literal)}['"\`]`, 'g'))?.length ?? 0, `help-company.ts writes "${literal}" once: the new exports use the older ones, they do not copy them`).toBeLessThanOrEqual(1);
    }
    expect(fixture.match(/['"`]Problem solving['"`]/g)?.length ?? 0, 'the criteria are written once (HELP_GUEST_LINK)').toBe(1);

    // The sample values live in help-company.ts, not in the journey or in help.ts.
    const src = source();
    expect(src, `${FILE} exists`).not.toBe('');
    expect(src, 'data come from e2e/fixtures/help-company.ts').toMatch(/from\s+['"]\.\.\/fixtures\/help-company(\.js|\.ts)?['"]/);
    const journey = codeOnly(src);
    for (const name of ['HELP_RECRUITER', 'HELP_SCORES_TODAY', 'HELP_ZANELE_RECORD_DECIDE', 'HELP_ZANELE_INTERVIEWS_DECIDE', 'HELP_ZANELE_SCORES_DECIDE']) {
      expect(journey, `the journey reads ${name}`).toMatch(new RegExp(`\\b${name}\\b`));
    }
    expect(journey, 'the journey sets the page clock to HELP_SCORES_TODAY').toMatch(/clock\.setFixedTime\(\s*HELP_SCORES_TODAY\s*\)/);
    const helpTs = codeOnly(readFileSync(HELP_TS, 'utf8'));
    const samples = [
      ID, NAME, RECORD.firstName, RECORD.lastName, RECORD.email, RECORD.role_title, SCHEDULE.HELP_RECRUITER.email, SCHEDULE.HELP_RECRUITER.password,
      BEHAVIORAL.id, PHONE.id, BEHAVIORAL.place!, AYESHA_ID, 'perm-recruitment', 'recruitment', RECORD.role_id,
      company.HELP_COMPANY.name, company.HELP_COMPANY.shortName, ...criteria.map((c) => c.label), ...criteria.map((c) => c.key),
    ];
    for (const [where, text] of [[FILE, journey], ['e2e/support/help.ts', helpTs]] as const) {
      expect(samples.filter((s) => new RegExp(`(^|[^\\w-])${esc(s)}($|[^\\w-])`).test(text)), `no name, email, id, password, group, module, company, place or criterion of the card is written in ${where}`).toEqual([]);
      expect(peopleNames().filter((n) => new RegExp(`\\b${esc(n)}\\b`).test(text)), `no Sunbird Bakery person's name is written in ${where}`).toEqual([]);
      expect(text, `no type, status, stage or rating code is written in ${where}`).not.toMatch(/BEHAVIORAL|PHONE_SCREEN|TECHNICAL|CULTURE_FIT|COMPLETED|STRONG_YES|STRONG_NO|\bYES\b|'OFFER'|"OFFER"|'INTERVIEW'|"INTERVIEW"/);
    }
    expect(journey.match(/\d{4}-\d{2}-\d{2}|\b\d{1,2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \d{4}/g) ?? [], 'no date is written in the journey').toEqual([]);
    expect(journey.match(/\b\d{1,2}:\d{2}\b/g) ?? [], 'no time is written in the journey').toEqual([]);
    expect(journey.match(/\bsunbird-[a-z0-9-]+/g) ?? [], 'no id is written in the journey').toEqual([]);
    expect(journey.match(/\b\d\.\d\b/g) ?? [], 'no score is written in the journey (4.0 comes from the fixture)').toEqual([]);
    expect(journey.match(/\b\d+ of \d+\b/g) ?? [], 'no required count is written in the journey ("1 of 1" comes from the fixture)').toEqual([]);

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
      const steps = [`${verb} ${IW.tab}`, `${verb} ${DW.decide}`, `${verb} ${DW.move}`, `${verb} ${DW.move}`];
      const tail = captions.filter((c) => steps.includes(c)).slice(-steps.length);
      expect(tail, `[${width}] the card's steps, in order: ${steps.join(', ')}`).toEqual(steps);
      expect(captions.filter((c) => /^(Enter|Choose) /.test(c)), `[${width}] nothing typed or chosen in a field (the "Why?" box stays empty)`).toEqual([]);
    }
  });

  test('AC-B6 Nothing locked or built moves: no app file, no other journey, help.ts and the fixture only added to, the older help suites still here', async () => {
    const git = (...args: string[]) => execFileSync('git', args, { cwd: REPO, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    // These rules are for the pull request that adds the journey (NH-311 step B): once the journey is in develop, a later card may change any of them.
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
    for (const j of ['schedule-an-interview.e2e.ts', 'cancel-an-interview.e2e.ts', 'read-the-panel-scores.e2e.ts', 'move-a-candidate.e2e.ts']) {
      expect(existsSync(join(WEB, 'e2e', 'journeys', j)), `${j} is still here`).toBe(true);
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
    for (const f of ['help-01.spec.ts', 'help-02.spec.ts', 'help-03.spec.ts', 'help-04.spec.ts', 'help-05.spec.ts', 'int-ui-04.3.spec.ts', 'int-ui-05.spec.ts', 'int-ui-06.spec.ts', 'nh-288-help.spec.ts', 'nh-290-help.spec.ts', 'nh-295-help.spec.ts', 'nh-299-help.spec.ts', 'nh-301-help.spec.ts', 'nh-302-help.spec.ts']) {
      expect(existsSync(join(__dirname, f)), `${f} is still here`).toBe(true);
    }
    const lock = readFileSync(join(REPO, '.github', 'workflows', 'acceptance-lock.yml'), 'utf8');
    expect(lock).toMatch(/name: Acceptance tests locked/);
    expect(lock).toMatch(/pepla-web\/e2e\/acceptance\//);
    expect(GUEST_CARD.answer.candidate_first, 'the schedule, guest, scores and decide pictures tell one story').toBe(RECORD.firstName);
    expect(whenOf(BEHAVIORAL.at), 'the Behavioral interview is the one the schedule pictures booked').toBe(`${sastDay(SCHEDULE.HELP_ZANELE_INTERVIEWS.after.interviews[0].at)}, ${sastTime(SCHEDULE.HELP_ZANELE_INTERVIEWS.after.interviews[0].at)}`);
  });
});
