import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';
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
import { type Answer, type Call } from './support/int-ui-04.3';
import { VOTES } from './support/nh-295-help';
import { contract } from './support/rec-ui/harness';
import {
  CARD,
  EMPLOYEES_API,
  FOLDER,
  GUEST_CARD,
  LOCKED_EXPORTS,
  NEVER,
  PICTURES,
  SHOWS,
  TALENT_API,
  feedbackReference,
  pageSends,
  watcher,
  type FeedbackReference,
  type FormParts,
  type ThanksParts,
} from './support/nh-302-help';

/**
 * NH-302 step B · Help pictures: a guest gives feedback (Jira NH-358, REC-UI-03 leftover; lock nh-302-help, D-302.15).
 * One test per acceptance criterion, written from the spec before any code.
 * Spec: /mnt/project-files/onboarding-cards/specs/NH-302.md, "Step B" (9 Dec 2026).
 *
 * The card's work is a journey, e2e/journeys/guest-gives-feedback.e2e.ts: a panel guest at the fake company Sunbird Bakery opens
 * their feedback link while the interview is on, gives a score for each criterion, chooses a Decision, leaves Notes empty and submits.
 * The journey takes two pictures per width (the form, the thank-you) and no video. These tests run that journey the way CI does
 * (normal run: `npm run e2e`; help run: `npm run e2e:help`) through support/journey-harness.ts, and check what it does and writes.
 * The help run goes through the recorder with support/nh-302-help.ts `watcher`. They run once, in the desktop-1280 project, and
 * check the journey's desktop and phone runs themselves. No-backend run only. Needs ImageMagick (`compare`) and python3.
 *
 * These files are locked once accepted: see ./README.md and cards/nh-302-help.md.
 */

const FILE = 'guest-gives-feedback.e2e.ts';
const TITLE = 'A guest gives feedback';
const JOURNEY = join(WEB, 'e2e', 'journeys', FILE);
const FIXTURE = join(WEB, 'e2e', 'fixtures', 'help-company.ts');
const HELP_TS = join(WEB, 'e2e', 'support', 'help.ts');
const LINK = `${TALENT_API}/v1/scoring-links/${CARD.token}`;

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
    const run = await runJourney(FILE, { help: false, base: front.url, tag: 'nh302h-normal' });
    return { run, wrote: diffSnapshots(before, mediaSnapshot()) };
  } finally {
    await front.close();
  }
});
const watchedHelpRun = (tag: string) => async () => {
  const before = mediaSnapshot();
  const run = await helpRun(FILE, FOLDER, tag, watcher());
  return { run, elsewhere: diffSnapshots(before, mediaSnapshot()) };
};
const firstHelpRun = once(watchedHelpRun('nh302h-help-1'));
const secondHelpRun = once(async () => {
  await firstHelpRun();
  return watchedHelpRun('nh302h-help-2')();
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

/** Requests the journey must not let through (AC-4): reads of other hosts and routes, and every write that is not the card's one vote. */
const PROBES: ReadonlyArray<readonly [string, FrontMode]> = [
  ['another host', { kind: 'escape', url: ESCAPE_URL }],
  ['Cognito', { kind: 'escape', url: 'https://cognito-idp.af-south-1.amazonaws.com/' }],
  ['the employees API', { kind: 'escape', url: `${EMPLOYEES_API}/v1/employees` }],
  ['Postmark (an email leaving)', { kind: 'escape', url: 'https://api.postmarkapp.com/email' }],
  ['an AI route on the talent-flow API', { kind: 'escape', url: `${TALENT_API}/v1/ai/summary` }],
  ['a Batsi route on the employees API', { kind: 'escape', url: `${EMPLOYEES_API}/v1/batsi/chats` }],
  ['another link on the talent-flow API', { kind: 'escape', url: `${TALENT_API}/v1/scoring-links/another-guest-link` }],
  ['a second copy of the vote', { kind: 'record', extra: pageSends(LINK, { method: 'POST', body: CARD.body }) }],
  ['a vote with notes', { kind: 'record', extra: pageSends(LINK, { method: 'POST', body: { ...CARD.body, comment: 'Good with customers.' } }) }],
  ['a vote with another Decision', { kind: 'record', extra: pageSends(LINK, { method: 'POST', body: { ...CARD.body, rating: 'YES' } }) }],
  ['a vote with other scores', { kind: 'record', extra: pageSends(LINK, { method: 'POST', body: { ...CARD.body, scores: { ...CARD.body.scores, technical: 3 } } }) }],
  ['a vote on another link', { kind: 'record', extra: pageSends(`${TALENT_API}/v1/scoring-links/another-guest-link`, { method: 'POST', body: CARD.body }) }],
  ['a change to the link (PUT)', { kind: 'record', extra: pageSends(LINK, { method: 'PUT', body: CARD.body }) }],
];
const probeRuns = PROBES.map(([, mode], i) => probeRun(`nh302h-probe-${i}`, mode));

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

const references = new Map<Width, Promise<FeedbackReference>>();
function reference(browser: Browser, width: Width): Promise<FeedbackReference> {
  if (!references.has(width)) references.set(width, feedbackReference(browser, width));
  return references.get(width)!;
}

/** The form picture against its reference: each part that is in the picture at this width, the whole picture, and no caption bar. */
async function expectFormLikeReference(page: Page, browser: Browser, run: HelpRun, width: Width, parts?: readonly FormParts[]): Promise<void> {
  const ref = await reference(browser, width);
  const shot = readFileSync(picture(run, width, PICTURES[0]));
  for (const part of parts ?? ref.form.inPicture) {
    const d = await pictureDiff(page, shot, ref.form.picture, { cssWidth: ref.cssWidth, region: ref.form.regions[part]! });
    expect(d, `[${width}] ${PICTURES[0]}: the ${part} looks as on the card`).toBeLessThanOrEqual(0.03);
  }
  const whole = await pictureDiff(page, shot, ref.form.picture, { content: true });
  expect(whole, `[${width}] ${PICTURES[0]}: the whole picture is the filled form`).toBeLessThanOrEqual(0.03);
  await expectNoCaption(page, width, shot, ref.form.picture, ref.cssWidth);
}

async function expectThanksLikeReference(page: Page, browser: Browser, run: HelpRun, width: Width): Promise<void> {
  const ref = await reference(browser, width);
  const shot = readFileSync(picture(run, width, PICTURES[1]));
  for (const part of Object.keys(ref.thanks.regions) as ThanksParts[]) {
    const d = await pictureDiff(page, shot, ref.thanks.picture, { cssWidth: ref.cssWidth, region: ref.thanks.regions[part] });
    expect(d, `[${width}] ${PICTURES[1]}: the ${part} looks as on the card`).toBeLessThanOrEqual(0.03);
  }
  const whole = await pictureDiff(page, shot, ref.thanks.picture, { content: true });
  expect(whole, `[${width}] ${PICTURES[1]}: the whole picture is the thank-you`).toBeLessThanOrEqual(0.03);
  await expectNoCaption(page, width, shot, ref.thanks.picture, ref.cssWidth);
}

async function expectNoCaption(page: Page, width: Width, shot: Buffer, ref: Buffer, cssWidth: number): Promise<void> {
  const use = projectUse(width);
  const captionZone = { x: 0, y: use.viewport.height - 110, width: use.viewport.width, height: 110 };
  const caption = await pictureDiff(page, shot, ref, { cssWidth, region: captionZone });
  expect(caption, `[${width}] no caption bar`).toBeLessThanOrEqual(0.01);
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const sha = (v: unknown) => createHash('sha256').update(JSON.stringify(typeof v === 'function' ? (v as () => unknown)() : v)).digest('hex');
const isLocal = (u: URL) => /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(u.host);

// ---------------------------------------------------------------- tests

test.describe('NH-358 Help pictures: a guest gives feedback (lock nh-302-help)', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(ON_DEV, 'No-backend run only: the journey answers the link read and the vote in the browser.');
    test.skip(testInfo.project.name !== 'desktop-1280', 'Runs the journey once; it checks the desktop and phone runs itself.');
    testInfo.setTimeout(25 * 60_000);
  });

  test('AC-1 The journey passes in the normal run on desktop and phone and writes nothing to help/media', async () => {
    const { run, wrote } = await normalRun();
    expectPassed(run, 'normal run (npm run e2e)');
    expect(run.results.map((r) => r.title), 'the journey test is named as on the card').toContain(TITLE);
    expect(wrote, 'the normal run writes nothing to help/media').toEqual([]);
  });

  test('AC-2 Two pictures per width, the form then the thank-you, at 1440x900 and 390x844, and nothing else: no video, no other folder', async () => {
    const { run, elsewhere } = await firstHelpRun();
    expectPassed(run, 'help run (npm run e2e:help)');
    for (const width of WIDTHS) {
      expect(filesIn(run, width), `help/media/${width}/${FOLDER}/ holds exactly the two pictures`).toEqual(PICTURES.map((p) => `${p}.png`));
      const use = projectUse(width);
      expect(use.viewport, `[${width}] the journeys' size`).toEqual(width === 'phone' ? { width: 390, height: 844 } : { width: 1440, height: 900 });
      for (const p of PICTURES) {
        expect(pngSize(picture(run, width, p)), `[${width}] ${p}.png size`).toEqual({ width: use.viewport.width * use.deviceScaleFactor, height: use.viewport.height * use.deviceScaleFactor });
      }
    }
    expect(elsewhere, `the help run writes nothing under help/media outside the two ${FOLDER} folders (no video, no other picture)`).toEqual([]);
  });

  test('AC-3 The pictures show the card: the form with the four scores, Strong yes and Notes empty, then the thank-you; never a danger line, another state or a caption', async ({ page, browser }) => {
    const { run } = await firstHelpRun();
    expectPassed(run, 'help run (npm run e2e:help)');
    // The references are built here from the card's data and checked word for word first (support/nh-302-help.ts feedbackReference):
    // the heading, line and expiry line, "5 out of 5, excellent", "4 out of 5, strong" twice and once more, Strong yes the one Decision
    // chosen, Notes empty, Submit feedback on; then the thank-you line, no form, and the one vote sent.
    for (const width of WIDTHS) {
      await expectFormLikeReference(page, browser, run, width);
      await expectThanksLikeReference(page, browser, run, width);
    }
    for (const width of WIDTHS) {
      const headings = named(run, width, 'heading');
      expect(headings.length, `[${width}] the watcher watched the page`).toBeGreaterThan(0);
      expect(headings.filter((h) => h && h !== SHOWS.heading), `[${width}] the page never showed another heading (the failed, refused or before state)`).toEqual([]);
      expect(headings.at(-1), `[${width}] the page ends on the card's heading`).toBe(SHOWS.heading);
      expect(named(run, width, 'never'), `[${width}] never on the page: ${NEVER.join(' | ')}`).toEqual([]);
      expect(named(run, width, 'thanks'), `[${width}] the thank-you shows once`).toEqual([SHOWS.thanks]);
      expect(named(run, width, 'notes'), `[${width}] nothing is ever typed in Notes (D-302.5)`).toEqual([]);
      expect(named(run, width, 'caption'), `[${width}] no caption is ever shown`).toEqual([]);
      // The thank-you comes after the vote, and the form before it: the vote is the page's last call to the talent-flow API.
      const order = eventsFor(run, width).filter((e) => e.type === ('thanks' as PageEvent['type']) || (e.type === ('call' as PageEvent['type']) && (JSON.parse(e.name) as Call).m === 'POST')).map((e) => e.type);
      expect(order, `[${width}] the thank-you shows after the vote is sent`).toEqual(['call', 'thanks']);
    }
  });

  test('AC-4 One read and one vote, nothing else leaves: the card\'s vote with no notes and no Authorization header; any other host, route or write fails the journey', async () => {
    const { run } = await firstHelpRun();
    expectPassed(run, 'help run (npm run e2e:help)');
    for (const width of WIDTHS) {
      const seen = calls(run, width);
      expect(seen.length, `[${width}] the watcher saw the page's requests`).toBeGreaterThan(0);
      const outside: string[] = [];
      for (const c of seen) {
        const u = new URL(c.u);
        if (isLocal(u)) continue; // the app itself
        if (['fonts.googleapis.com', 'fonts.gstatic.com'].includes(u.host)) continue; // the web fonts
        if (/\/v1\/company\/modules$/.test(u.pathname) && c.m === 'GET') continue; // help.ts's standing answer, not judged
        outside.push(`${c.m} ${c.u}${c.auth ? ' (with an Authorization header)' : ''}`);
      }
      expect(outside, `[${width}] the page reaches outside the app exactly twice, in order: the link read, then the vote, with no Authorization header`).toEqual([`GET ${LINK}`, `POST ${LINK}`]);
      const vote = seen.filter((c) => c.m === 'POST');
      expect(vote.map((c) => JSON.parse(c.body || 'null')), `[${width}] the vote is the card's: the four scores and Strong yes, no comment`).toEqual([CARD.body]);
      expect(seen.filter((c) => !['GET', 'POST'].includes(c.m) || (c.m === 'POST' && c.u !== LINK)), `[${width}] no other write to any route`).toEqual([]);

      const got = answers(run, width);
      expect(got.filter((a) => `${a.m} ${a.u}` === `GET ${LINK}`).map((a) => [a.status, JSON.parse(a.body || '{}')]), `[${width}] the link read answered 200 once with the card's data, open true`).toEqual([[200, CARD.answer]]);
      expect(got.filter((a) => `${a.m} ${a.u}` === `POST ${LINK}`).map((a) => [a.status, JSON.parse(a.body || '{}')]), `[${width}] the vote answered 200 once with the server's answer`).toEqual([[200, CARD.saved]]);
    }

    const plain = (await normalRun()).run;
    expectPassed(plain, 'normal run');
    for (const [i, [what]] of PROBES.entries()) {
      const r = await probeRuns[i]!();
      expect(failedOnBoth(r), `when the page also sends ${what}, the journey fails on desktop and phone\n${r.results.map((x) => `[${x.project}] ${x.status}`).join(', ')}`).toBe(true);
    }
  });

  test('AC-5 One story, nothing invented or retyped: HELP_GUEST_FEEDBACK is the guest link opened again and the guest vote of the panel scores pictures; older exports unchanged', async () => {
    const all = company as Record<string, unknown>;
    expect(all['HELP_GUEST_FEEDBACK'], 'help-company.ts exports HELP_GUEST_FEEDBACK exactly as the card').toEqual(CARD);

    // The same link, candidate, role, interview and criteria as the guest-link pictures; only open differs.
    const { open: wasOpen, ...guestAnswer } = GUEST_CARD.answer;
    const { open, ...answer } = CARD.answer;
    expect(CARD.token, 'the same link as HELP_GUEST_LINK').toBe(GUEST_CARD.token);
    expect([wasOpen, open], 'before the interview, then on').toEqual([false, true]);
    expect(answer, 'the link read is HELP_GUEST_LINK\'s, nothing else changed').toEqual(guestAnswer);
    expect(company.HELP_GUEST_LINK, 'HELP_GUEST_LINK is unchanged (INT-UI-04.3)').toEqual(GUEST_CARD);

    // The guest's vote of the panel scores pictures (NH-295 step B), as the scores read gives it: scores, rating, no comment, time.
    const guest = VOTES.find((v) => v.voterId.startsWith('GUEST#'))!;
    expect(CARD.body, 'the vote is the guest vote of the panel scores pictures').toEqual({ scores: guest.scores, rating: guest.rating });
    expect(CARD.at, 'the clock is the time that vote was saved').toBe(guest.createdAt);
    const sheet = company.HELP_ZANELE_SCORES.interviews[0]!.votes.filter((v) => v.voter_id.startsWith('GUEST#'));
    expect(sheet.map((v) => [v.scores, v.rating, v.comment, v.submitted_at]), 'and HELP_ZANELE_SCORES shows that vote, with no comment').toEqual([[CARD.body.scores, CARD.body.rating, null, CARD.at]]);
    const t = (s: string) => Date.parse(s);
    expect(t(CARD.answer.interview_at) <= t(CARD.at) && t(CARD.at) < t(CARD.answer.expires_at), 'the vote is after the start and before the link expires (rec07.mjs vote())').toBe(true);
    expect(t(CARD.at), 'help mode\'s own clock (2 Mar) is before the interview, so the journey sets the card\'s').not.toBe(HELP_TODAY.getTime());

    // The form is the body in the page's words: one score per criterion in the criteria's order, the Decision's label.
    expect(CARD.form.scores.map((s) => s.label), 'one score per criterion, in order').toEqual(CARD.answer.criteria.map((c) => c.label));
    expect(CARD.form.scores.map((s) => s.value), 'each score is the vote\'s').toEqual(CARD.answer.criteria.map((c) => CARD.body.scores[c.key as keyof typeof CARD.body.scores]));
    expect(CARD.form.decision, 'the Decision chosen').toBe(SHOWS.decision);

    // Every answer matches api/openapi.yaml.
    const doc = contract().doc as { paths: Record<string, Record<string, { responses?: Record<string, { content?: Record<string, { schema?: unknown }> }> }>> };
    const schema = (m: string) => doc.paths['/v1/scoring-links/{token}']?.[m]?.responses?.['200']?.content?.['application/json']?.schema;
    for (const [what, s, v] of [['the link read', schema('get'), CARD.answer], ['the vote answer', schema('post'), CARD.saved]] as const) {
      expect(s, `api/openapi.yaml describes ${what}`).toBeTruthy();
      expect(contract().check(s, v), `${what} matches api/openapi.yaml`).toEqual([]);
    }
    // The criteria are the server's default list, keys and labels as recruitment-settings.mjs gives them.
    const settings = (await import(join(REPO, 'lambda', 'shared', 'recruitment-settings.mjs'))) as { DEFAULTS: { SCORING_WEIGHTS: { defaultCriteria: unknown } } };
    expect(CARD.answer.criteria, 'the criteria are the server\'s default list').toEqual(settings.DEFAULTS.SCORING_WEIGHTS.defaultCriteria);

    // Older exports stay exactly as they were.
    for (const [name, hash] of Object.entries(LOCKED_EXPORTS)) {
      expect(name in all, `help-company.ts still exports ${name}`).toBe(true);
      expect(sha(all[name]), `${name} is exactly as it was before this card`).toBe(hash);
    }
    // The new export reuses the older ones: no token, name, date, score or Decision written a second time.
    const fixture = codeOnly(readFileSync(FIXTURE, 'utf8'));
    for (const literal of [CARD.token, CARD.answer.candidate_first, CARD.answer.candidate_last, CARD.answer.interview_at, CARD.answer.expires_at, CARD.at, 'STRONG_YES']) {
      expect(fixture.match(new RegExp(`['"\`]${esc(literal)}['"\`]`, 'g'))?.length ?? 0, `help-company.ts writes "${literal}" at most once: the new export uses the older ones`).toBeLessThanOrEqual(1);
    }

    // The sample values live in help-company.ts, not in the journey or in help.ts.
    const src = source();
    expect(src, `${FILE} exists`).not.toBe('');
    expect(src, 'data come from e2e/fixtures/help-company.ts').toMatch(/from\s+['"]\.\.\/fixtures\/help-company(\.js|\.ts)?['"]/);
    const code = codeOnly(src);
    expect(code, 'the journey reads HELP_GUEST_FEEDBACK').toMatch(/\bHELP_GUEST_FEEDBACK\b/);
    const helpTs = codeOnly(readFileSync(HELP_TS, 'utf8'));
    const a = CARD.answer;
    const samples = [CARD.token, CARD.at, a.candidate_first, a.candidate_last, a.role_title, a.interview_at, a.expires_at, ...a.criteria.map((c) => c.label), ...a.criteria.map((c) => c.key), CARD.form.decision, ...SHOWS.scores, SHOWS.thanks, SHOWS.expires];
    for (const [where, text] of [[FILE, code], ['e2e/support/help.ts', helpTs]] as const) {
      expect(samples.filter((s) => text.toLowerCase().includes(s.toLowerCase())), `no token, time, name, role, date, criterion, score, Decision or page line is written in ${where}`).toEqual([]);
      expect(peopleNames().filter((n) => new RegExp(`\\b${esc(n)}\\b`).test(text)), `no Sunbird Bakery person's name is written in ${where}`).toEqual([]);
      expect(text, `no rating or type code is written in ${where}`).not.toMatch(/\b(STRONG_YES|STRONG_NO|BEHAVIORAL|PHONE_SCREEN|TECHNICAL|CULTURE_FIT)\b|['"`](YES|NO)['"`]/);
      expect(text, `no score words are written in ${where}`).not.toMatch(/out of 5|excellent|\bstrong\b/i);
    }
    expect(code.match(/\d{4}-\d{2}-\d{2}|\b\d{1,2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \d{4}/g) ?? [], 'no date is written in the journey').toEqual([]);
    expect(code.match(/\b\d{1,2}:\d{2}\b/g) ?? [], 'no time is written in the journey').toEqual([]);
    expect(code.match(/\bsunbird-[a-z0-9-]+/g) ?? [], 'no id or token is written in the journey').toEqual([]);
    expect(code.match(/['"`][1-5]['"`]|\.fill\(\s*\d/g) ?? [], 'no score is written in the journey: each comes from the fixture').toEqual([]);
    expect(code, 'no notes are typed: the journey never fills the Notes box').not.toMatch(/getByLabel\(\s*['"`]Notes|textarea[^\n]*\.(fill|type|pressSequentially)/);

    // In the help run the page clock is the card's.
    const { run } = await firstHelpRun();
    expectPassed(run, 'help run (npm run e2e:help)');
    for (const width of WIDTHS) {
      expect([...new Set(named(run, width, 'now'))], `[${width}] the page clock is the time the vote was saved`).toEqual([new Date(CARD.at).toISOString()]);
    }
  });

  test('AC-6 Phone and desktop fit: desktop shows the top of the form (heading to Decision), the phone its end (last score, Decision, empty Notes, Submit feedback); never wider than the window', async ({ page, browser }) => {
    const { run } = await firstHelpRun();
    expectPassed(run, 'help run (npm run e2e:help)');
    for (const width of WIDTHS) {
      const ref = await reference(browser, width);
      const { viewport, boxes, pageWidth, frameOverflowX } = ref.form.layout;
      expect(viewport, `[${width}] the reference has the journeys' size`).toEqual(projectUse(width).viewport);
      for (const part of ref.form.inPicture) {
        const b = boxes[part];
        expect(b.y >= 0 && b.x >= 0 && b.y + b.height <= viewport.height + 0.5 && b.x + b.width <= viewport.width + 0.5, `[${width}] the ${part} is wholly in the picture (${JSON.stringify(b)})`).toBe(true);
      }
      expect(pageWidth, `[${width}] the page is no wider than the window`).toBeLessThanOrEqual(viewport.width);
      expect(frameOverflowX, `[${width}] the sign-in frame does not scroll sideways`).toBeLessThanOrEqual(0);
      if (width === 'phone') expect(ref.form.scroll, '[phone] the form scrolls, and the picture is at its end').not.toBe('0,0,0,0');
      else expect(ref.form.scroll, '[desktop] the picture is the top of the form').toBe('0,0,0,0');

      // The journey's picture is that page as it is: the parts where the reference has them.
      await expectFormLikeReference(page, browser, run, width, ref.form.inPicture);
      // When the vote is sent (right after the picture) the window has not moved and the frame is where the reference has it.
      const ev = eventsFor(run, width);
      const at = ev.findIndex((e) => e.type === ('call' as PageEvent['type']) && (JSON.parse(e.name) as Call).m === 'POST');
      expect(at, `[${width}] the vote was seen`).toBeGreaterThan(-1);
      const lastScroll = ev.slice(0, at).filter((e) => e.type === 'scroll').at(-1)?.name;
      expect(lastScroll, `[${width}] the window and frame at the picture`).toBe(ref.form.scroll);
      expect(ev.filter((e) => e.type === 'scroll').every((e) => e.name.startsWith('0,0,')), `[${width}] the window itself never scrolls (the frame does)`).toBe(true);
      expect(named(run, width, 'wide'), `[${width}] the page is never wider than the window`).toEqual([]);
    }
  });

  test('AC-7 Same pictures every time: two help runs, and the retake script finds no change', async () => {
    expect(missingTools('compare', 'python3'), 'ImageMagick compare and python3 are installed (the retake script needs them)').toEqual([]);
    const one = (await firstHelpRun()).run;
    expectPassed(one, 'first help run');
    const two = (await secondHelpRun()).run;
    expectPassed(two, 'second help run');
    const repo = retakeRepo('nh302h-retake-same');
    placeRun(one, FOLDER, repo.media);
    repo.commit('first help run');
    placeRun(two, FOLDER, repo.media);
    expect(repo.script('filter').trim(), 'help-retake.py filter reports no change, so no retake PR opens').toBe('changed=false');
  });

  test('AC-8 Pictures arrive by the retake PR: this PR adds none, and the retake lists exactly four new pictures and no video', async () => {
    const changed = prChanges('pepla-web/help/media');
    if (changed !== null && process.env['GITHUB_HEAD_REF'] !== 'help/retake' && process.env['GITHUB_BASE_REF'] !== 'main') {
      expect(changed, 'the pull request changes no file under pepla-web/help/media').toEqual([]);
    }
    expect(missingTools('python3'), 'python3 is installed').toEqual([]);
    const run = (await firstHelpRun()).run;
    expectPassed(run, 'help run (npm run e2e:help)');
    const repo = retakeRepo('nh302h-retake-new');
    const base = repo.commit('develop before the retake');
    placeRun(run, FOLDER, repo.media);
    expect(repo.script('filter').trim(), 'the retake finds a change').toBe('changed=true');
    const head = repo.commit('retake');
    const body = join(repo.root, 'body.md');
    repo.script('body', '--repo', 'obsydian-tech/hr-portal', '--base', base, '--head', head, '--out', body);
    const text = readFileSync(body, 'utf8');
    const expected = WIDTHS.flatMap((w) => PICTURES.map((p) => `${w}/${FOLDER}/${p}.png`)).sort();
    const pictures = [...text.matchAll(/^\| `([^`]+)` \| \(new\) \|/gm)].map((m) => m[1]).sort();
    expect(pictures, 'the retake PR lists the four pictures as new').toEqual(expected);
    const rows = [...text.matchAll(/^\| `([^`]+)` \|/gm)].map((m) => m[1]!);
    expect(rows.sort(), 'and no other picture').toEqual(expected);
    const videos = [...text.matchAll(/^- (?:\[([^\]]+)\]\([^)]*\)|`([^`]+)`) \((\w+)\)$/gm)].map((m) => `${m[1] ?? m[2]} (${m[3]})`);
    expect(videos, 'the retake PR lists no video').toEqual([]);
    expect(text, 'the retake PR names no .webm file').not.toMatch(/\.webm/);
  });

  test('AC-9 Nothing locked or built moves: no app file, no other journey, help.ts and the fixture only added to, the older help suites still here', async () => {
    const git = (...args: string[]) => execFileSync('git', args, { cwd: REPO, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    // These rules are for the pull request that adds the journey (NH-358): once the journey is in develop, a later card may change any of them.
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
      expect(prChanges('pepla-web/src'), 'the pull request changes no app file (score.page.ts included)').toEqual([]);
      if (base) {
        for (const f of ['pepla-web/e2e/support/help.ts', 'pepla-web/e2e/fixtures/help-company.ts']) {
          const removed = git('diff', '--numstat', base, '--', f).split('\n').filter(Boolean).map((l) => Number(l.split('\t')[1]));
          expect(removed.every((n) => n === 0), `${f} is only added to (no line removed or changed)`).toBe(true);
        }
      }
    }
    for (const j of ['guest-before-interview.e2e.ts', 'read-the-panel-scores.e2e.ts', 'schedule-an-interview.e2e.ts', 'move-a-candidate.e2e.ts']) {
      expect(existsSync(join(WEB, 'e2e', 'journeys', j)), `${j} is still here`).toBe(true);
    }
    const text = source();
    expect(text, `${FILE} exists`).not.toBe('');
    expect(text, 'the journey takes its pictures with e2e/support/help.ts').toMatch(/from\s+['"]\.\.\/support\/help(\.js|\.ts)?['"]/);
    expect(text, 'the journey imports nothing from src/').not.toMatch(/from\s+['"][./]*src\//);
    expect(codeOnly(text), 'the journey keeps no video: help.noVideo()').toMatch(/\bhelp\.noVideo\(\)/);
    expect(codeOnly(text), 'the journey shows no caption: no help.step, tap, open, fill, tick, choose, radio or scrollTo').not.toMatch(/\bhelp\.(step|tap|open|fill|tick|give|choose|tab|radio|pickFromList|menuItem|scrollTo|video)\(/);
    for (const f of ['help-01.spec.ts', 'help-02.spec.ts', 'help-03.spec.ts', 'help-04.spec.ts', 'help-05.spec.ts', 'int-ui-04.3.spec.ts', 'nh-288-help.spec.ts', 'nh-290-help.spec.ts', 'nh-295-help.spec.ts', 'nh-299-help.spec.ts', 'rec-ui-03.spec.ts']) {
      expect(existsSync(join(__dirname, f)), `${f} is still here`).toBe(true);
    }
    expect(existsSync(join(WEB, 'src', 'app', 'features', 'score', 'score.page.ts')), 'the guest page is still there').toBe(true);
    const lock = readFileSync(join(REPO, '.github', 'workflows', 'acceptance-lock.yml'), 'utf8');
    expect(lock).toMatch(/name: Acceptance tests locked/);
    expect(lock).toMatch(/pepla-web\/e2e\/acceptance\//);
  });
});
