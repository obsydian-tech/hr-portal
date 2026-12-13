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
import { CW, REASONS, lower, menuName, titleOf } from './support/int-ui/close';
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
import { AGENT_API, CARD as SCHEDULE, COGNITO, EMPLOYEES_API, FORBIDDEN, TALENT_API, apiOf, type Answer, type Call, type Control, type ShotFacts } from './support/nh-288-help';
import { CARD, CHANGED_BY_CANCEL, FOLDER, MUST, PATCH_PROBE, PICTURES, watcher, type State } from './support/nh-290-help';
import { contract } from './support/rec-ui/harness';
import { titleOf as recordTitle } from './support/rec-ui-02/record';

/**
 * NH-290 step B · Help pictures: Cancel an interview (Jira NH-290, INT-UI-03 leftovers, item 1).
 * One test per acceptance criterion, written from the card before any code.
 * Spec: /mnt/project-files/onboarding-cards/specs/NH-290.md, "Step B" (8 Dec 2026), D-290.12 and D-290.13.
 *
 * The card's work is a journey, e2e/journeys/cancel-an-interview.e2e.ts: Pieter van Wyk, HR at the fake company Sunbird Bakery with the
 * Recruiter tick and Recruitment on, opens Zanele Khumalo's Interviews tab, where the interview the schedule pictures booked is chosen,
 * opens "Cancel interview" (desktop: from the More actions menu; phone: the plain button), chooses "Candidate asked" and cancels. Three
 * pictures per width, no video. These tests run that journey the way CI does (normal run: `npm run e2e`; help run: `npm run e2e:help`)
 * through support/journey-harness.ts, and check what it does and what it writes. The help run goes through the recorder with
 * support/nh-290-help.ts `watcher` (support/nh-288-help.ts's, plus a second script), which sees every request the page makes and, at
 * each picture, where every heading, field and button sits and what is off. They run once, in the desktop-1280 project, and check the
 * journey's desktop and phone runs themselves. No-backend run only. Needs ImageMagick (`compare`) and python3, like HELP-01.
 *
 * These files are locked once accepted: see ./README.md and cards/nh-290-help.md.
 */

const FILE = 'cancel-an-interview.e2e.ts';
const TITLE = 'Cancel an interview';
const JOURNEY = join(WEB, 'e2e', 'journeys', FILE);
const FIXTURE = join(WEB, 'e2e', 'fixtures', 'help-company.ts');
const HELP_TS = join(WEB, 'e2e', 'support', 'help.ts');
const OTHER_FOLDERS = ['sign-in', 'who-is-starting', 'checks-a-document', 'adds-an-employee', 'guest-before-interview', 'gets-ready', 'schedule-an-interview'];
const RECORD = SCHEDULE.HELP_ZANELE_RECORD;
const ID = RECORD.id;
const NAME = `${RECORD.firstName} ${RECORD.lastName}`;
const BOOKED = SCHEDULE.HELP_ZANELE_INTERVIEWS.after.interviews[0];
const AFTER = CARD.HELP_ZANELE_INTERVIEWS_CANCELLED.interviews[0];
const REASON = CARD.HELP_CANCEL_FORM.reason;
const ACTION = CARD.HELP_CANCEL_ACTION;
const WHEN = `${sastDay(BOOKED.at)}, ${sastTime(BOOKED.at)}`;
const TYPE = typeWords(BOOKED.type)!;
const DIALOG = titleOf('cancel', BOOKED.type);
const MENU = menuName(BOOKED.type);
const PATCH_PATH = `/v1/candidates/${ID}/interviews/${BOOKED.id}`;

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
    const run = await runJourney(FILE, { help: false, base: front.url, tag: 'n290h-normal' });
    return { run, wrote: diffSnapshots(before, mediaSnapshot()) };
  } finally {
    await front.close();
  }
});
/** A help run, and every file it left anywhere under help/media once the harness put its folder back. */
const watchedHelpRun = (tag: string) => async () => {
  const before = mediaSnapshot();
  const run = await helpRun(FILE, FOLDER, tag, watcher([NAME, IW.empty, REASON]));
  return { run, elsewhere: diffSnapshots(before, mediaSnapshot()) };
};
const firstHelpRun = once(watchedHelpRun('n290h-help-1'));
const secondHelpRun = once(async () => {
  await firstHelpRun();
  return watchedHelpRun('n290h-help-2')();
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

/** Requests the journey must not let through (AC-B4). Each is asked once by every page the journey opens. */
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
const escapeRuns = ESCAPES.map(([, url], i) => probeRun(`n290h-escape-${i}`, { kind: 'escape', url }));
/** The page's own cancel is followed by a second PATCH to the same interview with another reason (a PATCH with any other body). */
const otherBodyRun = probeRun('n290h-other-body', { kind: 'record', extra: PATCH_PROBE });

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

/** One control of a picture's facts by kind and exact name (labels lose "(optional)" and "*" in the recorder). */
function control(f: ShotFacts, kind: Control['kind'], name: string, opts: { footer?: boolean } = {}): Control | undefined {
  return f.controls.find((c) => c.kind === kind && c.name === name && (opts.footer === undefined || c.footer === opts.footer));
}
function expectInPicture(c: { inside: boolean; uncovered: boolean; top: number; bottom: number } | undefined, what: string): void {
  expect(c, `${what} is on the page`).toBeTruthy();
  expect(c!.inside, `${what} is wholly inside the picture (top ${c!.top}, bottom ${c!.bottom})`).toBe(true);
  expect(c!.uncovered, `${what} is not under the top bar or anything else`).toBe(true);
}

// ---------------------------------------------------------------- tests

test.describe('NH-290 step B Help pictures: Cancel an interview', () => {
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

  test('AC-B2 Exactly three pictures per width, in cancel-an-interview/, no video, nothing else; the same every time; they arrive by the retake PR', async () => {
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
    expect(elsewhere, 'the help run writes nothing under help/media outside the two cancel-an-interview folders (no video, no other picture)').toEqual([]);

    // The same pictures every time: a second help run, and the retake script finds no change.
    expect(missingTools('compare', 'python3'), 'ImageMagick compare and python3 are installed (the retake script needs them)').toEqual([]);
    const two = (await secondHelpRun()).run;
    expectPassed(two, 'second help run');
    const same = retakeRepo('n290h-retake-same');
    placeRun(run, FOLDER, same.media);
    same.commit('first help run');
    placeRun(two, FOLDER, same.media);
    expect(same.script('filter').trim(), 'help-retake.py filter reports no change, so no retake PR opens').toBe('changed=false');

    // The pictures arrive by the retake PR: this PR adds none, and the retake lists exactly the six as new, and no video.
    const changed = prChanges('pepla-web/help/media');
    if (changed !== null && process.env['GITHUB_HEAD_REF'] !== 'help/retake' && process.env['GITHUB_BASE_REF'] !== 'main') {
      expect(changed, 'the pull request changes no file under pepla-web/help/media').toEqual([]);
    }
    const repo = retakeRepo('n290h-retake-new');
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

  test('AC-B3 Each picture shows its state: the close actions, the dialog with its reason chosen, the interview cancelled; headings, reasons and the main button in the picture; never loading or failed', async () => {
    const { run } = await firstHelpRun();
    expectPassed(run, 'help run (npm run e2e:help)');
    for (const width of WIDTHS) {
      const all = shots(run, width);
      const st = states(run, width);
      expect(all.length, `[${width}] three pictures, each right after a caption step (the watcher saw help.shot take the caption down three times)`).toBe(3);
      expect(st.length, `[${width}] the state script saw the same three pictures`).toBe(3);
      const [one, two, three] = all as [ShotFacts, ShotFacts, ShotFacts];
      const [s1, s2, s3] = st as [State, State, State];
      for (const [i, f] of all.entries()) {
        const p = `[${width}] ${PICTURES[i]}`;
        expect(f.path, `${p}: on Zanele's record`).toBe(`/hire/candidates/${ID}`);
        expect(f.title, `${p}: the record's own title`).toMatch(recordTitle(NAME)); // NH-388: "{page} · {company}"
        expect(f.busy, `${p}: nothing is still loading (no skeleton, nothing busy)`).toBe(false);
        expect(f.mainText + ' ' + f.dialogText, `${p}: no failed or not-saved line, no Try again`).not.toMatch(FAILED_LINE);
        expect(f.mainText + ' ' + f.dialogText, `${p}: none of the dialog's refusal lines (changed, feedback given, not saved)`).not.toContain(CW.changed);
        expect(f.mainText + ' ' + f.dialogText, `${p}: no "${CW.hasFeedback}"`).not.toContain(CW.hasFeedback);
        expect(f.errors, `${p}: no field error or error summary`).toEqual([]);
        expect(f.wide, `${p}: the page is no wider than the window`).toBe(false);
        expect(f.tabs.filter((t) => t.selected).map((t) => t.name), `${p}: the Interviews tab is the chosen tab`).toEqual([IW.tab]);
      }

      // 01: the interview chosen, its close actions in reach: desktop the More actions menu open, phone the button under "Reschedule".
      expect(one.dialog, `[${width}] 01: no dialog open`).toBeNull();
      expect(s1.dialog, `[${width}] 01: the state script sees no dialog`).toBe(false);
      const row1 = one.controls.filter((c) => c.kind === 'item');
      expect(row1.length, `[${width}] 01: one interview listed`).toBe(1);
      expect(row1[0]!.selected, `[${width}] 01: it is the chosen one`).toBe(true);
      expect(row1[0]!.name, `[${width}] 01: its row shows the type and "${WHEN}"`).toContain(TYPE);
      expect(row1[0]!.name).toContain(WHEN);
      expect(row1[0]!.name, `[${width}] 01: it is not cancelled yet`).not.toContain(IW.cancelled);
      expect(one.mainText, `[${width}] 01: it is not cancelled yet (no "${REASON}")`).not.toContain(REASON);
      // The phone scrolls down to the button (T-C3), so her name is above the picture there; on desktop it is at the top.
      if (width === 'desktop') expectInPicture(one.at[NAME] as Control | undefined, '[desktop] 01: her name at the top of the record');
      expectInPicture(control(one, 'tab', IW.tab), `[${width}] 01: the Interviews tab`);
      expectInPicture(row1[0], `[${width}] 01: the interview's row`);
      const reschedule = s1.buttons.find((b) => b.name === 'Reschedule');
      expectInPicture(reschedule, `[${width}] 01: the "Reschedule" button`);
      if (width === 'phone') {
        // On the phone the close action is a plain button, under "Reschedule".
        expect(s1.menus, '[phone] 01: no menu on the phone').toEqual([]);
        const cancel = s1.buttons.filter((b) => b.name === CW.cancel && b.role !== 'menuitem');
        expect(cancel.length, `[phone] 01: one "${CW.cancel}" button`).toBe(1);
        expectInPicture(cancel[0], `[phone] 01: the "${CW.cancel}" button`);
        expect(cancel[0]!.off, '[phone] 01: the button is on').toBe(false);
        expect(cancel[0]!.top, '[phone] 01: the button is under "Reschedule"').toBeGreaterThan(reschedule!.bottom - 1);
      } else {
        // On desktop it is an item of the More actions menu, which is open.
        const opener = s1.buttons.find((b) => b.name === MENU);
        expectInPicture(opener, `[desktop] 01: the "${MENU}" button`);
        expect(opener!.expanded, '[desktop] 01: the menu button says it is open').toBe('true');
        expect(s1.menus.length, '[desktop] 01: one menu is open').toBe(1);
        expectInPicture(s1.menus[0], '[desktop] 01: the menu');
        expect(s1.menus[0]!.items.map((i) => i.name), `[desktop] 01: the menu offers "${CW.cancel}" (this interview can only be cancelled)`).toEqual([CW.cancel]);
        expectInPicture(s1.menus[0]!.items[0], `[desktop] 01: the "${CW.cancel}" item`);
        expect(s1.buttons.filter((b) => b.name === CW.cancel && b.role !== 'menuitem').length, '[desktop] 01: no plain "Cancel interview" button beside the menu').toBe(0);
      }

      // 02: the dialog with the reason chosen and the main button on, the reason group and both buttons in the picture.
      expect(two.dialog, `[${width}] 02: the dialog is open`).toBe(DIALOG);
      expect(s2.dialog, `[${width}] 02: the state script sees the dialog`).toBe(true);
      expect(s2.menus, `[${width}] 02: no menu left open behind it`).toEqual([]);
      expectInPicture(control(two, 'heading', DIALOG), `[${width}] 02: the dialog's heading`);
      const words = REASONS.cancel.map((r) => r[1]);
      expect(s2.radios.map((r) => r.name), `[${width}] 02: the reasons, in the dialog's order`).toEqual(words);
      expect(s2.radios.filter((r) => r.checked).map((r) => r.name), `[${width}] 02: only "${REASON}" is chosen`).toEqual([REASON]);
      for (const r of s2.radios) expectInPicture(r, `[${width}] 02: the reason "${r.name}"`);
      const main = s2.buttons.find((b) => b.footer && b.name === CW.cancel);
      expectInPicture(main, `[${width}] 02: the dialog's main button "${CW.cancel}"`);
      expect(main!.off, `[${width}] 02: the main button is on`).toBe(false);
      const keep = s2.buttons.find((b) => b.footer && b.name === CW.keep);
      expectInPicture(keep, `[${width}] 02: the "${CW.keep}" button`);
      expect(control(two, 'field', CW.describe), `[${width}] 02: no "${CW.describe}" field (Other is not chosen)`).toBeUndefined();
      // This interview has no guest, so the dialog says nothing about guests or emails (INT-UI-03 rule 4; Iggie's answer of 6 Dec: nothing about emails yet).
      for (const line of [CW.cancelGuest, CW.cancelFirst]) expect(two.dialogText, `[${width}] 02: no "${line}"`).not.toContain(line);
      expect(two.dialogText, `[${width}] 02: no sentence about emails`).not.toMatch(/e-?mail/i);

      // 03: the dialog closed, the interview cancelled and chosen, with its reason; no close action left.
      expect(three.dialog, `[${width}] 03: the dialog has closed`).toBeNull();
      expect(s3.dialog, `[${width}] 03: the state script sees no dialog`).toBe(false);
      expect(s3.menus, `[${width}] 03: no menu open`).toEqual([]);
      const row3 = three.controls.filter((c) => c.kind === 'item');
      expect(row3.length, `[${width}] 03: one interview listed`).toBe(1);
      expect(row3[0]!.selected, `[${width}] 03: it is still the chosen one`).toBe(true);
      expect(row3[0]!.name, `[${width}] 03: its row shows the type, "${WHEN}" and "${IW.cancelled}"`).toContain(TYPE);
      expect(row3[0]!.name).toContain(WHEN);
      expect(row3[0]!.name).toContain(IW.cancelled);
      expectInPicture(row3[0], `[${width}] 03: the interview's row`);
      expect(three.mainText, `[${width}] 03: the chosen interview shows "${IW.cancelled}"`).toContain(IW.cancelled);
      expectInPicture(three.at[REASON] as Control | undefined, `[${width}] 03: the reason "${REASON}" in the chosen interview`);
      expectInPicture(control(three, 'tab', IW.tab), `[${width}] 03: the Interviews tab`);
      expect(three.controls.filter((c) => c.kind === 'button' && (c.name === CW.cancel || c.name === 'Reschedule' || c.name.startsWith('More actions'))).map((c) => c.name), `[${width}] 03: no cancel, reschedule or More actions button on a cancelled interview`).toEqual([]);
    }
    for (const width of WIDTHS) expect(named(run, width, 'wide'), `[${width}] the page is never wider than the window`).toEqual([]);
  });

  test('AC-B4 Only signed-in reads and one cancel leave; any other host, Cognito, AI or Batsi route, a people read with candidateId, or a PATCH with another body fails the journey', async () => {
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
      expect(wrong, `[${width}] nothing leaves but signed-in reads of the three APIs, the cancel and the Cognito fake's sign-in; no AI or Batsi route, no other candidate`).toEqual([]);
      for (const m of MUST) expect(reached.has(m), `[${width}] the page made "${m}"`).toBe(true);
      expect(writes.map((c) => `${c.m} ${new URL(c.u).pathname}`), `[${width}] exactly one write: the cancel`).toEqual([`PATCH ${PATCH_PATH}`]);
      expect(JSON.parse(writes[0]?.body || '{}'), `[${width}] the cancel carries the card's reason, nothing more (no note)`).toEqual(ACTION.body);

      // The answers the page got are the card's: the cancel 200, then the interviews read with the cancelled interview.
      const got = answers(run, width);
      const cancel = got.filter((a) => a.m === 'PATCH');
      expect(cancel.map((a) => a.status), `[${width}] the cancel answered 200 once`).toEqual([200]);
      expect(JSON.parse(cancel[0]?.body || '{}'), `[${width}] the cancel's answer`).toEqual(ACTION.answer);
      const lists = got.filter((a) => a.m === 'GET' && new URL(a.u).pathname === `/v1/candidates/${ID}/interviews`).map((a) => JSON.parse(a.body || '{}'));
      expect(lists[0], `[${width}] the first interviews read: the booked interview`).toEqual(SCHEDULE.HELP_ZANELE_INTERVIEWS.after);
      expect(lists.at(-1), `[${width}] the last interviews read: the cancelled one`).toEqual(CARD.HELP_ZANELE_INTERVIEWS_CANCELLED);
      const people = got.filter((a) => new URL(a.u).pathname === '/v1/panel-members').map((a) => a.body);
      for (const b of people) expect(b, `[${width}] a people read carries no guest link token`).not.toMatch(/scoringLink|candidateId"\s*:\s*"/);
    }

    // A request to any other host or route, or a second PATCH with another body, fails the journey on both widths.
    const plain = (await normalRun()).run;
    expectPassed(plain, 'normal run');
    for (const [i, [what, url]] of ESCAPES.entries()) {
      const r = await escapeRuns[i]!();
      expect(failedOnBoth(r), `when the page asks ${what} (${url}), the journey fails on desktop and phone\n${r.results.map((x) => `[${x.project}] ${x.status}`).join(', ')}`).toBe(true);
    }
    const other = await otherBodyRun();
    expect(failedOnBoth(other), `when the page also sends a PATCH to the interview with another reason, the journey fails on desktop and phone\n${other.results.map((x) => `[${x.project}] ${x.status}`).join(', ')}`).toBe(true);
  });

  test('AC-B5 Data only from the new fixture exports, built on the schedule exports and not copied from them, nothing typed in the journey or help.ts, captions only from help.ts, older exports unchanged', async () => {
    const all = company as Record<string, unknown>;
    // The new exports, exactly as the card's data (support/nh-290-help.ts CARD).
    for (const [name, value] of Object.entries(CARD)) expect(all[name], `help-company.ts exports ${name} exactly as the card says`).toEqual(value);
    // The schedule card's exports are still there (NH-288 step B); this card reuses them.
    for (const name of Object.keys(SCHEDULE)) expect(name in all, `help-company.ts still exports ${name}, which this card reuses`).toBe(true);

    // The card's data holds together.
    expect(ACTION.interviewId, 'the cancel is of the interview the schedule pictures booked').toBe(BOOKED.id);
    expect(ACTION.candidateId).toBe(ID);
    expect(ACTION.answer.interview_id).toBe(BOOKED.id);
    expect(ACTION.answer.status, 'the answer says cancelled').toBe(AFTER.status);
    expect(ACTION.answer.sequence, 'a cancel raises the sequence by one (int01.mjs)').toBe(BOOKED.sequence + 1);
    const code = REASONS.cancel.find((r) => r[0] === ACTION.body.reason);
    expect(code, 'the reason is one of the cancel reasons the server takes').toBeTruthy();
    expect(REASON, 'the reason the dialog shows is the dialog\'s word for the code sent').toBe(code![1]);
    expect(CARD.HELP_ZANELE_INTERVIEWS_CANCELLED.interviews.length).toBe(1);
    expect(AFTER.closed_reason, 'the read after carries the reason that was sent').toBe(ACTION.body.reason);
    expect(AFTER.closed_by_name, 'closed by the Recruiter who signed in').toBe(`${SCHEDULE.HELP_RECRUITER.givenName} ${SCHEDULE.HELP_RECRUITER.familyName}`);
    expect(AFTER.sequence).toBe(ACTION.answer.sequence);
    expect(Object.values(AFTER.can).every((v) => v === false), 'a cancelled interview offers nothing').toBe(true);
    const keep = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([k]) => !(CHANGED_BY_CANCEL as readonly string[]).includes(k)));
    expect(keep(AFTER), 'the cancelled interview is the booked one: only status, sequence, reason, closed by, closed at and can differ').toEqual(keep(BOOKED));
    expect(CARD.HELP_ZANELE_INTERVIEWS_CANCELLED.required, 'the required count is as before (a cancelled interview counts for nothing)').toEqual(SCHEDULE.HELP_ZANELE_INTERVIEWS.after.required);
    expect(Date.parse(BOOKED.at), 'the page clock is before the start, so the booked interview can be cancelled').toBeGreaterThan(HELP_TODAY.getTime());
    expect(BOOKED.can.cancel, 'the booked interview offers cancel').toBe(true);
    expect(Date.parse(AFTER.closed_at), 'it was closed at the page clock').toBe(HELP_TODAY.getTime());

    // Every answer and the body match api/openapi.yaml (the PATCH's request body is described since NH-290 step A).
    const doc = contract().doc as { paths: Record<string, Record<string, { requestBody?: { content?: Record<string, { schema?: unknown }> }; responses?: Record<string, { content?: Record<string, { schema?: unknown }> }> }>> };
    const patch = doc.paths['/v1/candidates/{id}/interviews/{interviewId}']?.['patch'];
    const bodySchema = patch?.requestBody?.content?.['application/json']?.schema;
    expect(bodySchema, 'api/openapi.yaml describes the PATCH request body').toBeTruthy();
    expect(contract().check(bodySchema, ACTION.body), 'the cancel body matches the PATCH request body in api/openapi.yaml').toEqual([]);
    const answerSchema = patch?.responses?.['200']?.content?.['application/json']?.schema;
    expect(answerSchema, 'api/openapi.yaml describes the PATCH 200').toBeTruthy();
    expect(contract().check(answerSchema, ACTION.answer).filter((p) => !/must have required property/.test(p)), 'the cancel answer matches api/openapi.yaml').toEqual([]);
    const listSchema = doc.paths['/v1/candidates/{id}/interviews']?.['get']?.responses?.['200']?.content?.['application/json']?.schema;
    expect(listSchema, 'api/openapi.yaml describes the interviews read').toBeTruthy();
    expect(contract().check(listSchema, CARD.HELP_ZANELE_INTERVIEWS_CANCELLED).filter((p) => !/must have required property/.test(p)), 'the interviews read after the cancel matches api/openapi.yaml').toEqual([]);

    // Older exports stay exactly as they were (INT-UI-04.3's record), and nothing the schedule card made is declared twice.
    for (const [name, hash] of Object.entries(LOCKED_EXPORTS)) {
      expect(name in all, `help-company.ts still exports ${name}`).toBe(true);
      expect(sha(all[name]), `${name} is exactly as it was`).toBe(hash);
    }
    expect(company.HELP_GUEST_LINK, 'HELP_GUEST_LINK is unchanged (INT-UI-04.3)').toEqual(GUEST_CARD);
    const fixture = codeOnly(readFileSync(FIXTURE, 'utf8'));
    for (const literal of [ID, BOOKED.id, BOOKED.place!, SCHEDULE.HELP_RECRUITER.password, SCHEDULE.HELP_RECRUITER.givenName]) {
      expect(fixture.match(new RegExp(`['"\`]${esc(literal)}['"\`]`, 'g'))?.length ?? 0, `help-company.ts writes "${literal}" once: the cancel exports use the schedule ones, they do not copy them`).toBe(1);
    }

    // The sample values live in help-company.ts, not in the journey or in help.ts.
    const src = source();
    expect(src, `${FILE} exists`).not.toBe('');
    expect(src, 'data come from e2e/fixtures/help-company.ts').toMatch(/from\s+['"]\.\.\/fixtures\/help-company(\.js|\.ts)?['"]/);
    const journey = codeOnly(src);
    for (const name of ['HELP_RECRUITER', 'HELP_ZANELE_RECORD', 'HELP_ZANELE_INTERVIEWS', 'HELP_ZANELE_INTERVIEWS_CANCELLED', 'HELP_CANCEL_FORM', 'HELP_CANCEL_ACTION']) {
      expect(journey, `the journey reads ${name}`).toMatch(new RegExp(`\\b${name}\\b`));
    }
    const helpTs = codeOnly(readFileSync(HELP_TS, 'utf8'));
    const samples = [
      ID, NAME, RECORD.firstName, RECORD.lastName, RECORD.email, RECORD.role_title, SCHEDULE.HELP_RECRUITER.email, SCHEDULE.HELP_RECRUITER.password,
      BOOKED.id, BOOKED.place!, REASON, ACTION.body.reason, AFTER.closed_by_name, 'perm-recruitment', 'recruitment', RECORD.role_id,
    ];
    for (const [where, text] of [[FILE, journey], ['e2e/support/help.ts', helpTs]] as const) {
      expect(samples.filter((s) => new RegExp(`(^|[^\\w-])${esc(s)}($|[^\\w-])`).test(text)), `no name, email, id, password, group, module, place or reason of the card is written in ${where}`).toEqual([]);
      expect(peopleNames().filter((n) => new RegExp(`\\b${esc(n)}\\b`).test(text)), `no Sunbird Bakery person's name is written in ${where}`).toEqual([]);
      expect(text, `no type or reason code is written in ${where}`).not.toMatch(/BEHAVIORAL|PHONE_SCREEN|TECHNICAL|CULTURE_FIT|IN_PERSON|CANDIDATE_ASKED|PANEL_NOT_AVAILABLE|CANDIDATE_WITHDREW/);
    }
    expect(journey.match(/\d{4}-\d{2}-\d{2}|\b\d{1,2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \d{4}/g) ?? [], 'no date is written in the journey').toEqual([]);
    expect(journey.match(/\b\d{1,2}:\d{2}\b/g) ?? [], 'no time is written in the journey').toEqual([]);
    expect(journey.match(/\bsunbird-[a-z0-9-]+/g) ?? [], 'no id is written in the journey').toEqual([]);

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
      // The steps the card tells: the close action (desktop: the menu, then its item), the reason, the main button.
      const want = width === 'phone' ? [`${verb} ${CW.cancel}`, `${verb} ${REASON}`, `${verb} ${CW.cancel}`] : [`${verb} ${MENU}`, `${verb} ${CW.cancel}`, `${verb} ${REASON}`, `${verb} ${CW.cancel}`];
      const tail = captions.slice(-want.length);
      expect(tail, `[${width}] the last captions are the card's steps, in order`).toEqual(want);
    }
    expect(lower(BOOKED.type), 'the menu\'s name uses the lower-case type word (W-N3)').toBe(MENU.replace('More actions for the ', '').replace(' interview', ''));
  });

  test('AC-B6 Nothing locked or built moves: no app file, no other journey, help.ts and the fixture only added to, the older help suites still here', async () => {
    const git = (...args: string[]) => execFileSync('git', args, { cwd: REPO, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    // These rules are for the pull request that adds the journey (NH-290 step B): once the journey is in develop, a later card may change any of them.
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
    const hash = (f: string) => createHash('sha256').update(existsSync(f) ? readFileSync(f) : Buffer.from('')).digest('hex');
    expect(existsSync(join(WEB, 'e2e', 'journeys', 'schedule-an-interview.e2e.ts')), 'the schedule journey this one follows is still here').toBe(true);
    expect(hash(join(WEB, 'e2e', 'journeys', 'guest-before-interview.e2e.ts')), 'guest-before-interview.e2e.ts is unchanged (HELP-05\'s record)').toBe('c93df6d731a9bb548b58cf26514fddd9402239976861158aa8d4ae38f422f1de');

    const text = source();
    expect(text, `${FILE} exists`).not.toBe('');
    expect(text, 'the journey takes its pictures with e2e/support/help.ts').toMatch(/from\s+['"]\.\.\/support\/help(\.js|\.ts)?['"]/);
    expect(text, 'the journey signs in with the locked Cognito fake, imported, not copied').toMatch(/from\s+['"]\.\.\/acceptance\/support\/cognito-fake(\.js|\.ts)?['"]/);
    const fromSrc = [...text.matchAll(/from\s+['"]([./]*src\/[^'"]+)['"]/g)].map((m) => m[1]!);
    expect(fromSrc.filter((p) => !/src\/environments\/environment(\.ts)?$/.test(p)), 'the journey imports nothing from src/ but the environment\'s addresses').toEqual([]);
    expect(codeOnly(text), 'the journey does not edit help.ts\'s modules answer for everyone: its own route answers for this journey').not.toMatch(/unroute/);

    // The locked tests this card leans on are still here; they run in this same acceptance run and must stay green,
    // and the "Acceptance tests locked" check, green on the PR, proves no file in this folder changed.
    for (const f of ['help-01.spec.ts', 'help-02.spec.ts', 'help-03.spec.ts', 'help-04.spec.ts', 'help-05.spec.ts', 'int-ui-04.3.spec.ts', 'int-ui-03.spec.ts', 'nh-288-help.spec.ts', 'nh-290.spec.ts']) {
      expect(existsSync(join(__dirname, f)), `${f} is still here`).toBe(true);
    }
    const lock = readFileSync(join(REPO, '.github', 'workflows', 'acceptance-lock.yml'), 'utf8');
    expect(lock).toMatch(/name: Acceptance tests locked/);
    expect(lock).toMatch(/pepla-web\/e2e\/acceptance\//);
    expect(GUEST_CARD.answer.candidate_first, 'the schedule and guest pictures tell one story').toBe(RECORD.firstName);
  });
});
