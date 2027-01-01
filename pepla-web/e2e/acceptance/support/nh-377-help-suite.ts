import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect, test } from '@playwright/test';
import * as company from '../../fixtures/help-company';
import { HELP_TODAY } from '../../support/help';
import { ON_DEV } from './fixtures';
import { PHONE, codeOnly, fixtureIdNumbers, fixtureStrings, peopleNames } from './help-02';
import { CARD as GUEST_CARD } from './int-ui-04.3';
import {
  ESCAPE_URL,
  REPO,
  WEB,
  WIDTHS,
  failedOnBoth,
  mediaSnapshot,
  missingTools,
  passedOnBoth,
  placeRun,
  pngSize,
  prChanges,
  projectUse,
  retakeRepo,
  startFront,
  type helpRun as harnessHelpRun,
  type runJourney as harnessRunJourney,
  type FrontMode,
  type HelpRun,
  type PageEvent,
  type Run,
  type Width,
} from './journey-harness';
import { CARD as SCHEDULE, COGNITO, EMPLOYEES_API, FORBIDDEN, apiOf, type Call, type ShotFacts } from './nh-288-help';
import { CARD as CANCEL } from './nh-290-help';
import { CARD as SCORES_CARD } from './nh-295-help';
import { CARD as MOVE_CARD } from './nh-299-help';
import { CARD as MANAGER_CARD } from './nh-301-help';
import { CARD as GUEST_FEEDBACK, LOCKED_EXPORTS } from './nh-302-help';
import { CARD as DECIDE_CARD } from './nh-311-help';
import { NOTICE_2026_11_1, VERSION, filled } from './onb-05/notice';
import { contract } from './rec-ui/harness';
import {
  BARE_WAITING,
  CARD,
  DECLINE_REASON,
  DOCUMENTS_API,
  IDS,
  JOURNEYS,
  LERATO_REQUEST_ID,
  NEVER_NUMBERS,
  NEVER_WORDS,
  OLDER_JOURNEYS,
  OTHER_FOLDERS,
  OTHER_WRITES,
  SIGNED,
  SIPHO_PROOF_ID,
  SIPHO_REQUEST_ID,
  UNSIGNED,
  answeredProbe,
  serverAnswers,
  signedProbe,
  startAnswer,
  watcher,
  type JourneyKey,
  type Place,
  type Press,
  type ProbeAnswer,
  type State,
} from './nh-377-help';

/**
 * NH-377 · Help pictures for the employee record: the tests both spec files run (nh-377-help-hr.spec.ts for J1 to J3,
 * nh-377-help-me.spec.ts for J4 and J5). One test per acceptance criterion, each over that file's journeys, at both widths.
 * Same harness as nh-311-help: each journey runs as its own process (support/journey-harness.ts), in a normal run and in help runs
 * watched by the recorder (support/nh-377-help.ts `watcher`). No backend: nothing reaches AWS, Jira, GitHub or any AI service.
 */

// ---------------------------------------------------------------- what the story is, from the card's data

const JOHAN = CARD.HELP_JOHAN_RECORD.before.person;
const JOHAN_NAME = `${JOHAN.first_name} ${JOHAN.last_name}`;
const JOHAN_EID = company.HELP_JOHAN_DETAIL.employee.employee_id;
const SIPHO_REQ = CARD.HELP_SIPHO_BANK_REQUEST;
const LERATO_REQ = CARD.HELP_LERATO_NAME_REQUEST;
const ME = CARD.HELP_SIPHO_ME;
const SEND = CARD.HELP_BANK_SEND;
const FORM = CARD.HELP_BANK_FORM;
const JOB = CARD.HELP_JOHAN_JOB_CHANGE;
const SIPHO_NAME = `${ME.details.me.first_name} ${ME.details.me.last_name}`;
const HR_NAME = `${CARD.HELP_RECORD_HR.givenName} ${CARD.HELP_RECORD_HR.familyName}`;
const LIST = CARD.HELP_PEOPLE_LIST;
const OLD_TITLE = (CARD.HELP_JOHAN_RECORD.before.jobs[0] as { job_title: string }).job_title;
/** "2 Mar 2026": how the pages write HELP_TODAY (never "2 March 2026"). */
const TODAY_WORDS = '2 Mar 2026';
const last4 = (r: unknown, side: 'now' | 'asked') => ((r as { request: Record<string, { last4: string }> }).request[side]!).last4;
const hiddenRe = (digits: string) => new RegExp(`•+\\s*${digits}\\b`);
const reqPath = (person: string, request: string) => `/v1/people/${person}/requests/${request}`;
/** The request page's own address. */
const reqPage = (person: string, request: string) => `/hr/people/${person}/requests/${request}`;

type Show = {
  path: string;
  /** The selected tab (record pages). */
  tab?: string;
  /** The one open dialog, or none. */
  dialog?: string | null;
  /** Words wholly inside the picture and not under the top bar or anything else (at least one place of each). */
  see?: string[];
  /** Headings wholly inside the picture and uncovered. */
  headings?: string[];
  /** Headings on the page (the picture may cut them). */
  pageHeadings?: string[];
  /** Words or patterns on the page. */
  page?: Array<string | RegExp>;
  /** Field label and value, the field wholly inside the picture. */
  fields?: Record<string, string>;
  /** As `fields`, at desktop only (the phone's picture cannot hold them; `pageValues` still checks the value there). */
  desktopFields?: Record<string, string>;
  /** Field label and value, wherever the field is on the page. */
  pageValues?: Record<string, string>;
  /** Steps (captions) that must come before the picture, where the picture alone cannot tell: Reason opens on "Promotion" (T-377.18). */
  after?: string[];
  /** Words that must not be on the page. */
  absent?: RegExp[];
  /** Field labels on the page (any value). */
  pageFields?: string[];
  /** Buttons wholly inside the picture: pressable or waiting. */
  enabled?: string[];
  disabled?: string[];
  /** Buttons and links that must not be on the page. */
  noButtons?: string[];
  noLinks?: string[];
  /** Links wholly inside the picture, by the start of their words. */
  links?: string[];
  /** Links on the page. */
  pageLinks?: string[];
};

const SHOWS: Record<JourneyKey, Record<string, Show>> = {
  J1: {
    '01-people': { path: '/hr/people', headings: ['People'], see: [JOHAN_NAME], page: [`${LIST.counts.people} people · ${LIST.counts.starting_soon} starting soon`, 'Active'], pageFields: ['Search', 'Status', 'Department'] },
    '02-overview': { path: `/hr/people/${IDS.johan}`, tab: 'Overview', headings: ['Key facts'], see: [JOHAN_NAME], pageHeadings: ['Recent changes'] },
    '03-personal': { path: `/hr/people/${IDS.johan}`, tab: 'Personal', headings: ['Contact'], see: [JOHAN_NAME], pageHeadings: ['Bank account'], page: [hiddenRe(CARD.HELP_JOHAN_RECORD.before.hidden.bank_account.last4!)] },
    '04-job-and-pay': { path: `/hr/people/${IDS.johan}`, tab: 'Job and pay', headings: ['Current job'], see: [JOHAN_NAME], pageHeadings: ['Pay', 'Job history'] },
    '05-documents': { path: `/hr/people/${IDS.johan}`, tab: 'Documents', see: [JOHAN_NAME], links: ['Open '] },
  },
  J2: {
    '01-change-job': { path: `/hr/people/${IDS.johan}`, dialog: 'Change job', fields: { 'Job title': OLD_TITLE }, pageFields: ['Department', 'Manager', 'Location', 'Work type'], pageValues: { 'Takes effect': TODAY_WORDS, Reason: JOB.form.reason }, disabled: ['Save'] },
    '02-filled-in': { path: `/hr/people/${IDS.johan}`, dialog: 'Change job', fields: { 'Takes effect': TODAY_WORDS, Reason: JOB.form.reason }, desktopFields: { 'Job title': JOB.form.job_title }, pageValues: { 'Job title': JOB.form.job_title }, after: ['Enter Job title', 'Choose Reason'], enabled: ['Save'] },
    '03-job-history': { path: `/hr/people/${IDS.johan}`, tab: 'Job and pay', dialog: null, headings: ['Job history'], see: [JOB.form.job_title, OLD_TITLE], page: [`From ${TODAY_WORDS}`] },
  },
  J3: {
    '01-bank-request': {
      path: reqPage(IDS.sipho, SIPHO_REQUEST_ID), see: [`${SIPHO_NAME} asked to change the bank account`, 'Waiting for HR', 'Batsi did not read this letter. Compare it with the account yourself.'],
      page: [hiddenRe(last4(SIPHO_REQ.waiting, 'now')), hiddenRe(last4(SIPHO_REQ.waiting, 'asked'))], pageValues: { 'Reason, if you decline': '' }, enabled: ['Approve', 'Decline'],
    },
    '02-approved': { path: reqPage(IDS.sipho, SIPHO_REQUEST_ID), see: [`Approved by ${HR_NAME} on ${TODAY_WORDS}`, 'Update this in your payroll.'], noButtons: ['Approve', 'Decline'] },
    '03-decline': { path: reqPage(IDS.lerato, LERATO_REQUEST_ID), see: [`${LERATO_REQ.waiting.request.person_name} asked to change the legal name`], fields: { 'Reason, if you decline': DECLINE_REASON }, enabled: ['Decline'] },
    '04-declined': { path: reqPage(IDS.lerato, LERATO_REQUEST_ID), see: [`Declined by ${HR_NAME} on ${TODAY_WORDS}`, `Reason: ${DECLINE_REASON}`], noButtons: ['Approve', 'Decline'] },
  },
  J4: {
    '01-my-details': { path: '/me', see: [SIPHO_NAME], headings: ['Contact'], pageHeadings: ['Bank account', 'Identity', 'Job'], pageLinks: ['Change bank account'] },
    '02-edit-contact': { path: '/me', fields: { Mobile: '', 'Personal email': '', 'Home address': '' } },
  },
  J5: {
    '01-change-bank-account': { path: '/me/bank', headings: ['Change your bank account'], fields: { Bank: '', 'Account number': '', 'Account type': 'Choose' }, page: ['Bank letter or statement'], absent: [/\buploaded\b/, /\.(pdf|jpe?g|png)\b/i], disabled: ['Send to HR'] },
    '02-filled-in': { path: '/me/bank', fields: { Bank: FORM.bank, 'Account number': FORM.account_number, 'Account type': FORM.type }, see: [`${FORM.file.name} · uploaded`], enabled: ['Send to HR'] },
    '03-waiting': { path: '/me', see: [SIPHO_NAME, 'Your bank account change', 'Waiting for HR', 'Sent 2 Mar. Your pay still goes to your current account until HR approves it.'], noLinks: ['Change bank account'] },
  },
};
const textsOf = (k: JourneyKey) => [...new Set(Object.values(SHOWS[k]).flatMap((s) => s.see ?? []))];

/** The reads each journey must make (employees or document API, signed in). */
const MUST: Record<JourneyKey, string[]> = {
  J1: ['GET /v1/people', `GET /v1/people/${IDS.johan}`, `GET /v1/employees/${JOHAN_EID}/verifications`],
  J2: [`GET /v1/people/${IDS.johan}`],
  J3: [`GET /v1/people/${IDS.sipho}`, `GET ${reqPath(IDS.sipho, SIPHO_REQUEST_ID)}`, `GET /v1/people/${IDS.lerato}`, `GET ${reqPath(IDS.lerato, LERATO_REQUEST_ID)}`],
  J4: ['GET /v1/me/details'],
  J5: ['GET /v1/me/details', 'GET /v1/me/requests'],
};
/** Every write each journey sends, in order, with its body (the table of the spec). */
const WRITES: Record<JourneyKey, Array<{ m: string; u: string; body: unknown }>> = {
  J1: [],
  J2: [{ m: 'POST', u: `${EMPLOYEES_API}/v1/people/${IDS.johan}/job-changes`, body: JOB.body }],
  J3: [
    { m: 'POST', u: `${EMPLOYEES_API}${reqPath(IDS.sipho, SIPHO_REQUEST_ID)}/decide`, body: SIPHO_REQ.body },
    { m: 'POST', u: `${EMPLOYEES_API}${reqPath(IDS.lerato, LERATO_REQUEST_ID)}/decide`, body: LERATO_REQ.body },
  ],
  J4: [],
  J5: [
    { m: 'POST', u: `${EMPLOYEES_API}/v1/me/requests/proof-link`, body: SEND.proofLink.body },
    { m: 'PUT', u: SEND.proofLink.answer.url, body: null },
    { m: 'POST', u: `${EMPLOYEES_API}/v1/me/requests`, body: SEND.create.body },
  ],
};
/** The captions of each journey's steps, in order ("Tap" on phone, "Click" on desktop). */
const STEPS = (k: JourneyKey, v: string): string[] =>
  ({
    J1: [`${v} People`, `${v} ${JOHAN_NAME}`, `${v} Personal`, `${v} Job and pay`, `${v} Documents`],
    J2: [`${v} People`, `${v} ${JOHAN_NAME}`, `${v} Job and pay`, `${v} Change job`, 'Enter Job title', 'Choose Reason', `${v} Save`, 'Scroll to Job history'],
    J3: [`${v} People`, `${v} ${SIPHO_NAME}`, `${v} Open`, `${v} Approve`, 'Enter Your password', `${v} Approve`, `${v} People`, `${v} ${LERATO_REQ.waiting.request.person_name}`, `${v} Open`, 'Enter Reason, if you decline', `${v} Decline`],
    J4: [`${v} My details`, `${v} Edit contact`],
    J5: [`${v} My details`, 'Scroll to Bank account', `${v} Change bank account`, 'Scroll to Change your bank account', 'Enter Bank', 'Enter Account number', 'Choose Account type', `${v} Take a photo or choose a file`, 'Scroll to Change your bank account', `${v} Send to HR`, 'Enter Your password', `${v} Send to HR`, `Scroll to ${SIPHO_NAME}`],
  })[k];
/** The fixture exports each journey reads by name. */
const READS: Record<JourneyKey, string[]> = {
  J1: ['HELP_RECORD_HR', 'HELP_PEOPLE_LIST', 'HELP_JOHAN_RECORD', 'HELP_JOHAN_DETAIL', 'HELP_WAITING_REQUESTS'],
  J2: ['HELP_RECORD_HR', 'HELP_PEOPLE_LIST', 'HELP_JOHAN_RECORD', 'HELP_JOHAN_JOB_CHANGE'],
  J3: ['HELP_RECORD_HR', 'HELP_PEOPLE_LIST', 'HELP_SIPHO_RECORD', 'HELP_SIPHO_BANK_REQUEST', 'HELP_LERATO_RECORD', 'HELP_LERATO_NAME_REQUEST', 'HELP_WAITING_REQUESTS'],
  J4: ['HELP_RECORD_EMPLOYEE', 'HELP_SIPHO_ME'],
  J5: ['HELP_RECORD_EMPLOYEE', 'HELP_SIPHO_ME', 'HELP_BANK_FORM', 'HELP_BANK_SEND'],
};

// ---------------------------------------------------------------- runs, each once per spec file, shared by its tests

/** What each spec file hands over by name, so its own text says it runs journeys and compares pictures (T-377.17). */
export type Runners = { helpRun: typeof harnessHelpRun; runJourney: typeof harnessRunJourney; pictureTool: 'compare' };

const once = <T>(make: () => Promise<T>) => {
  let p: Promise<T> | undefined;
  return () => (p ??= make());
};
function diffSnapshots(a: Record<string, string>, b: Record<string, string>): string[] {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].filter((k) => a[k] !== b[k]).sort();
}
function runsOf(k: JourneyKey, { helpRun, runJourney }: Runners) {
  const j = JOURNEYS[k];
  const tag = `n377h-${k.toLowerCase()}`;
  const normalRun = once(async () => {
    const front = await startFront({ kind: 'plain' });
    const before = mediaSnapshot();
    try {
      const run = await runJourney(j.file, { help: false, base: front.url, tag: `${tag}-normal` });
      return { run, wrote: diffSnapshots(before, mediaSnapshot()) };
    } finally {
      await front.close();
    }
  });
  const watched = (t: string) => async () => {
    const before = mediaSnapshot();
    const run = await helpRun(j.file, j.folder, t, watcher(textsOf(k)));
    return { run, elsewhere: diffSnapshots(before, mediaSnapshot()) };
  };
  const firstHelpRun = once(watched(`${tag}-help-1`));
  const secondHelpRun = once(async () => {
    await firstHelpRun();
    return watched(`${tag}-help-2`)();
  });
  const probe = (t: string, mode: FrontMode) =>
    once(async () => {
      const front = await startFront(mode);
      try {
        return await runJourney(j.file, { help: false, base: front.url, tag: t });
      } finally {
        await front.close();
      }
    });
  const escapeRun = probe(`${tag}-escape`, { kind: 'escape', url: ESCAPE_URL });
  const signedRuns = SIGNED[k].map(([, method, path, body], i) => probe(`${tag}-signed-${i}`, { kind: 'record', extra: signedProbe(method, path, body) }));
  /** One run whose probes' own answers are kept (support/nh-377-help.ts `answeredProbe`). */
  const answered = (t: string, script: string) =>
    once(async () => {
      const front = await startFront({ kind: 'record', extra: script });
      try {
        const run = await runJourney(j.file, { help: false, base: front.url, tag: t });
        return { ...run, dir: '', events: front.events.slice() } as HelpRun;
      } finally {
        await front.close();
      }
    });
  const unsignedRun = answered(`${tag}-unsigned`, answeredProbe(UNSIGNED[k], false));
  const otherWritesRun = answered(`${tag}-other-writes`, answeredProbe(OTHER_WRITES[k], true));
  return { normalRun, firstHelpRun, secondHelpRun, escapeRun, signedRuns, unsignedRun, otherWritesRun };
}

function why(run: Run): string {
  const errors = run.results.filter((r) => r.error).map((r) => `[${r.project}] ${r.error}`);
  return errors.length ? errors.join('\n').slice(0, 3000) : run.output.slice(-1500);
}
function expectPassed(k: JourneyKey, run: Run, what: string): void {
  expect(run.results.length, `${k} ${what}: the journey ${JOURNEYS[k].file} exists and ran\n${why(run)}`).toBeGreaterThan(0);
  expect(passedOnBoth(run), `${k} ${what}: the journey passes on desktop and phone\n${why(run)}`).toBe(true);
}
function filesIn(run: HelpRun, width: Width, folder: string): string[] {
  const root = join(run.dir, width, folder);
  if (!existsSync(root)) return [];
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => relative(root, join(d.parentPath, d.name)))
    .sort();
}
function eventsFor(run: HelpRun, width: Width): PageEvent[] {
  const phone = (e: PageEvent) => e.width <= projectUse('phone').viewport.width + 10;
  const mine = run.events.filter((e) => (width === 'phone' ? phone(e) : !phone(e)));
  const pages = [...new Set(mine.map((e) => e.page))];
  return pages.flatMap((p) => mine.filter((e) => e.page === p).sort((a, b) => a.seq - b.seq));
}
const named = (run: HelpRun, width: Width, type: string): string[] => eventsFor(run, width).filter((e) => (e.type as string) === type).map((e) => e.name);
const calls = (run: HelpRun, width: Width) => named(run, width, 'call').map((n) => JSON.parse(n) as Call);
const answers = (run: HelpRun, width: Width) => named(run, width, 'eanswer').map((n) => JSON.parse(n) as { m: string; u: string; status: number; body: string });
const shots = (run: HelpRun, width: Width) => named(run, width, 'facts').map((n) => JSON.parse(n) as ShotFacts);
const states = (run: HelpRun, width: Width) => named(run, width, 'state').map((n) => JSON.parse(n) as State);
const presses = (run: HelpRun, width: Width) => named(run, width, 'press').map((n) => JSON.parse(n) as Press);
/** JSON with sorted keys: the same data whatever order the keys were written in. */
const canon = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x));
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const sha = (v: unknown) => createHash('sha256').update(JSON.stringify(typeof v === 'function' ? (v as () => unknown)() : v)).digest('hex');
const git = (...args: string[]) => execFileSync('git', args, { cwd: REPO, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const source = (k: JourneyKey) => {
  const f = join(WEB, 'e2e', 'journeys', JOURNEYS[k].file);
  return existsSync(f) ? readFileSync(f, 'utf8') : '';
};
function inPicture(c: Place | null | undefined, what: string): void {
  expect(c, `${what} is on the page`).toBeTruthy();
  expect(c!.inside, `${what} is wholly inside the picture (top ${c!.top}, bottom ${c!.bottom})`).toBe(true);
  expect(c!.uncovered, `${what} is not under the top bar or anything else`).toBe(true);
}
const bestOf = (places: Place[] | undefined): Place | undefined => (places ?? []).find((p) => p.inside && p.uncovered) ?? (places ?? [])[0];
/** A string leaf of a value, for "never typed": the card's sample data. */
function leaves(v: unknown, out: Set<string> = new Set()): Set<string> {
  if (typeof v === 'string') out.add(v);
  else if (Array.isArray(v)) v.forEach((x) => leaves(x, out));
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => leaves(x, out));
  return out;
}
/** Base of the pull request (the merge base with develop), or null outside git. */
const prBase = (() => {
  let b: string | null | undefined;
  return () => {
    if (b !== undefined) return b;
    try { b = process.env['GITHUB_ACTIONS'] === 'true' ? 'HEAD^1' : git('merge-base', 'origin/develop', 'HEAD'); } catch { b = null; }
    return b;
  };
})();

// ---------------------------------------------------------------- the tests

export function cardSuite(part: 'hr' | 'me', keys: readonly JourneyKey[], specFile: string, runners: Runners): void {
  const runs = Object.fromEntries(keys.map((k) => [k, runsOf(k, runners)])) as Record<JourneyKey, ReturnType<typeof runsOf>>;

  test.describe(`NH-377 Help pictures for the employee record (${part === 'hr' ? 'HR: J1 to J3' : 'My details: J4 and J5'})`, () => {
    test.beforeEach(({}, testInfo) => {
      test.skip(ON_DEV, 'No-backend run only: the journeys answer every read in the browser.');
      test.skip(testInfo.project.name !== 'desktop-1280', 'Runs each journey once; the tests check its desktop and phone runs themselves.');
      testInfo.setTimeout(45 * 60_000);
    });

    test('AC-1 Each journey passes in the normal run on desktop and phone and writes nothing to help/media', async () => {
      for (const k of keys) {
        const { run, wrote } = await runs[k].normalRun();
        expectPassed(k, run, 'normal run (npm run e2e)');
        expect(run.results.map((r) => r.title), `${k}: the journey test is named as the help topic`).toContain(JOURNEYS[k].title);
        expect(wrote, `${k}: the normal run writes nothing to help/media`).toEqual([]);
      }
    });

    test('AC-2 Exactly the pictures in the table per width, at the journeys\' size, no video, nothing else; the same every time; they arrive by the retake PR', async () => {
      // T-377.17: CI knows a help picture spec only by the words in the spec file itself. Asked of the picker's own patterns.
      const picker = ['import importlib.util as u, json, sys', "s = u.spec_from_file_location('picker', 'scripts/ci/pick-acceptance-specs.py')", 'm = u.module_from_spec(s)', 'sys.modules["picker"] = m', 's.loader.exec_module(m)',
        'print(json.dumps({f: [m.runs_alone(f[:-8], t), bool(m.JOURNEY_RE.search(t)), bool(m.MEDIA_RE.search(t))] for f in sys.argv[1:] for t in [open("pepla-web/e2e/acceptance/" + f).read()]}))'].join('\n');
      const files = ['nh-377-help-hr.spec.ts', 'nh-377-help-me.spec.ts'];
      const seen = JSON.parse(execFileSync('python3', ['-B', '-c', picker, ...files], { cwd: REPO, encoding: 'utf8' })) as Record<string, boolean[]>;
      for (const f of files) expect(seen[f], `${f}: CI runs it one test at a time, as a journey, with ImageMagick installed`).toEqual([true, true, true]);
      expect(missingTools(runners.pictureTool, 'python3'), 'ImageMagick compare and python3 are installed (the retake script needs them)').toEqual([]);
      for (const k of keys) {
        const j = JOURNEYS[k];
        const { run, elsewhere } = await runs[k].firstHelpRun();
        expectPassed(k, run, 'help run (npm run e2e:help)');
        for (const width of WIDTHS) {
          expect(filesIn(run, width, j.folder), `${k} help/media/${width}/${j.folder}/ holds exactly its pictures`).toEqual(j.pictures.map((p) => `${p}.png`));
          const use = projectUse(width);
          expect(use.viewport, `[${width}] the journeys' size`).toEqual(width === 'phone' ? { width: 390, height: 844 } : { width: 1440, height: 900 });
          for (const p of j.pictures) {
            expect(pngSize(join(run.dir, width, j.folder, `${p}.png`)), `${k} [${width}] ${p}.png size`).toEqual({ width: use.viewport.width * use.deviceScaleFactor, height: use.viewport.height * use.deviceScaleFactor });
          }
        }
        expect(elsewhere, `${k}: the help run writes nothing under help/media outside its two folders (no video, no other picture)`).toEqual([]);

        const two = (await runs[k].secondHelpRun()).run;
        expectPassed(k, two, 'second help run');
        const same = retakeRepo(`n377h-${k.toLowerCase()}-same`);
        placeRun(run, j.folder, same.media);
        same.commit('first help run');
        placeRun(two, j.folder, same.media);
        expect(same.script('filter').trim(), `${k}: a second help run gives the same pictures (help-retake.py filter: no change)`).toBe('changed=false');

        const repo = retakeRepo(`n377h-${k.toLowerCase()}-new`);
        const base = repo.commit('develop before the retake');
        placeRun(run, j.folder, repo.media);
        expect(repo.script('filter').trim(), `${k}: the retake finds a change`).toBe('changed=true');
        const head = repo.commit('retake');
        const body = join(repo.root, 'body.md');
        repo.script('body', '--repo', 'obsydian-tech/hr-portal', '--base', base, '--head', head, '--out', body);
        const text = readFileSync(body, 'utf8');
        const expected = WIDTHS.flatMap((w) => j.pictures.map((p) => `${w}/${j.folder}/${p}.png`)).sort();
        const fresh = [...text.matchAll(/^\| `([^`]+)` \| \(new\) \|/gm)].map((m) => m[1]).sort();
        expect(fresh, `${k}: the retake PR lists its pictures as new`).toEqual(expected);
        const rows = [...text.matchAll(/^\| `([^`]+)` \|/gm)].map((m) => m[1]!);
        expect(rows.sort(), `${k}: and no other picture`).toEqual(expected);
        expect(rows.filter((r) => OTHER_FOLDERS.some((f) => r.includes(`/${f}/`))), `${k}: nothing in another journey's folder`).toEqual([]);
        expect(text, `${k}: the retake PR names no video`).not.toMatch(/\.webm/);
      }
      const changed = prChanges('pepla-web/help/media');
      if (changed !== null && process.env['GITHUB_HEAD_REF'] !== 'help/retake' && process.env['GITHUB_BASE_REF'] !== 'main') {
        expect(changed, 'the pull request changes no file under pepla-web/help/media').toEqual([]);
      }
    });

    test('AC-3 Each picture shows its step, inside the picture at both widths; never loading, failed or blocked; nothing under the top bar; no sideways scroll; hidden values stay hidden', async () => {
      for (const k of keys) {
        const j = JOURNEYS[k];
        const { run } = await runs[k].firstHelpRun();
        expectPassed(k, run, 'help run (npm run e2e:help)');
        for (const width of WIDTHS) {
          const all = shots(run, width);
          const st = states(run, width);
          expect(all.length, `${k} [${width}] one set of facts per picture`).toBe(j.pictures.length);
          expect(st.length, `${k} [${width}] the state script saw the same pictures`).toBe(j.pictures.length);
          for (const [i, name] of j.pictures.entries()) {
            const f = all[i]!;
            const s = st[i]!;
            const want = SHOWS[k][name]!;
            const p = `${k} [${width}] ${name}`;
            expect(f.path, `${p}: on ${want.path}`).toBe(want.path);
            expect(s.now, `${p}: the page clock reads HELP_TODAY`).toBe(HELP_TODAY.getTime());
            // Never a loading, failed or refused state; nothing wider than the window; not the app's words; no full number.
            expect(f.busy, `${p}: nothing is still loading (no skeleton, nothing busy)`).toBe(false);
            expect(f.errors, `${p}: no field error or error summary`).toEqual([]);
            expect(f.wide, `${p}: the page is no wider than the window`).toBe(false);
            expect(s.scrollX, `${p}: not scrolled sideways`).toBe(0);
            const seen = `${f.mainText} ${f.dialogText}`;
            for (const n of NEVER_WORDS) expect(seen, `${p}: never "${n}"`).not.toContain(n);
            expect(seen, `${p}: "Waiting" only as "Waiting for HR" or "Waiting for you"`).not.toMatch(BARE_WAITING);
            for (const n of NEVER_NUMBERS) {
              expect(seen.replace(/\s/g, ''), `${p}: no full number ${n.slice(0, 2)}… is printed`).not.toContain(n.replace(/\s/g, ''));
            }
            // R6: at 390 wide no heading, button, tab or field is half behind the fixed top bar or half scrolled away (desktop: the named
            // items above and below are checked one by one, as nh-311-help does; T-377.14).
            // In a drawer, a field scrolled wholly behind the drawer's own header does not show, so it is not cut (T-377.18).
            if (width === 'phone') {
              const cut = f.controls.filter((c) => c.kind !== 'item' && ((c.inside && !c.uncovered && c.top < Math.max(f.bar, 1)) || (c.top < 0 && c.bottom > 0)) && !(want.dialog && c.bottom <= f.bar)).map((c) => `${c.kind} "${c.name}" (top ${c.top})`);
              expect(f.bar, `${p}: the phone's top bar is fixed`).toBeGreaterThan(0);
              expect(cut, `${p}: nothing is cut by the top bar`).toEqual([]);
            }
            const headingNames = f.controls.filter((c) => c.kind === 'heading').map((c) => c.name);
            expect(headingNames, `${p}: no heading "My details" (the app has none)`).not.toContain('My details');
            if (want.tab) expect(f.tabs.filter((t) => t.selected).map((t) => t.name), `${p}: the ${want.tab} tab is chosen`).toEqual([want.tab]);
            if (want.dialog !== undefined) expect(f.dialog, `${p}: ${want.dialog ? `the dialog "${want.dialog}" is open` : 'no dialog is open'}`).toBe(want.dialog);
            for (const t of want.see ?? []) inPicture(bestOf(s.at[t]), `${p}: "${t}"`);
            for (const h of want.headings ?? []) inPicture(f.controls.filter((c) => c.kind === 'heading' && c.name === h).find((c) => c.inside && c.uncovered) ?? f.controls.find((c) => c.kind === 'heading' && c.name === h), `${p}: the heading "${h}"`);
            for (const h of want.pageHeadings ?? []) expect(seen, `${p}: the heading "${h}" is on the page`).toContain(h);
            for (const w of want.page ?? []) {
              if (typeof w === 'string') expect(seen, `${p}: "${w}" is on the page`).toContain(w);
              else expect(seen, `${p}: ${w} is on the page`).toMatch(w);
            }
            for (const [label, value] of Object.entries({ ...want.fields, ...(width === 'desktop' ? want.desktopFields : {}) })) {
              const field = s.fields.find((x) => x.label === label);
              inPicture(field, `${p}: the field "${label}"`);
              expect(field!.value, `${p}: "${label}" reads "${value}"`).toBe(value);
            }
            for (const [label, value] of Object.entries(want.pageValues ?? {})) {
              expect(s.fields.filter((x) => x.label === label).map((x) => x.value), `${p}: one field "${label}", and it reads "${value}"`).toEqual([value]);
            }
            if (want.after) {
              const told = eventsFor(run, width).filter((e) => ['caption', 'facts'].includes(e.type as string));
              const shot = told.indexOf(told.filter((e) => (e.type as string) === 'facts')[i]!);
              expect(told.slice(0, shot).map((e) => e.name), `${p}: taken after ${want.after.join(' and ')}`).toEqual(expect.arrayContaining(want.after));
            }
            for (const w of want.absent ?? []) expect(seen, `${p}: ${w} is not on the page`).not.toMatch(w);
            for (const label of want.pageFields ?? []) expect(s.fields.map((x) => x.label), `${p}: the field "${label}" is there`).toContain(label);
            for (const [names, disabled] of [[want.enabled ?? [], false], [want.disabled ?? [], true]] as const) {
              for (const b of names) {
                const mine = s.buttons.filter((x) => x.name === b);
                expect(mine.length, `${p}: one "${b}" button`).toBe(1);
                inPicture(mine[0], `${p}: the button "${b}"`);
                expect(mine[0]!.disabled, `${p}: "${b}" ${disabled ? 'waits' : 'can be pressed'}`).toBe(disabled);
              }
            }
            for (const b of want.noButtons ?? []) expect(s.buttons.filter((x) => x.name === b), `${p}: no "${b}" button`).toEqual([]);
            for (const l of want.noLinks ?? []) expect(s.links.filter((x) => x.name === l), `${p}: no "${l}" link`).toEqual([]);
            for (const l of want.links ?? []) inPicture(s.links.find((x) => x.name.startsWith(l) && x.inside && x.uncovered) ?? s.links.find((x) => x.name.startsWith(l)), `${p}: a link "${l}…"`);
            for (const l of want.pageLinks ?? []) expect(s.links.map((x) => x.name), `${p}: the link "${l}" is on the page`).toContain(l);
          }
          expect(named(run, width, 'wide'), `${k} [${width}] the page is never wider than the window`).toEqual([]);
        }
      }
    });

    test('AC-4 Only signed-in reads of the card leave, and only the writes in the table, in order; another host, an AI or Batsi route, another person\'s record or any other write (a reveal too) fails the journey', async () => {
      for (const k of keys) {
        const { run } = await runs[k].firstHelpRun();
        expectPassed(k, run, 'help run (npm run e2e:help)');
        for (const width of WIDTHS) {
          const seen = calls(run, width);
          expect(seen.length, `${k} [${width}] the watcher saw the page's requests`).toBeGreaterThan(0);
          const wrong: string[] = [];
          const reached = new Set<string>();
          const writes: Call[] = [];
          for (const c of seen) {
            const u = new URL(c.u);
            if (/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(u.host)) continue;
            if (['fonts.googleapis.com', 'fonts.gstatic.com'].includes(u.host)) continue;
            if (COGNITO.test(c.u)) { if (c.m !== 'POST' || c.auth) wrong.push(`${c.m} ${c.u} (Cognito: POST without an Authorization header only)`); continue; }
            if (k === 'J5' && c.u === SEND.proofLink.answer.url) { if (c.auth) wrong.push(`${c.m} ${c.u} carries the sign-in`); writes.push(c); continue; }
            const docs = u.origin === new URL(DOCUMENTS_API).origin;
            const api = docs ? 'documents' : apiOf(u);
            if (!api || api === 'talent' || api === 'agent') { wrong.push(`${c.m} ${c.u} (another host or API)`); continue; }
            for (const [what, re] of FORBIDDEN) if (re.test(u.pathname) && what !== 'another candidate') wrong.push(`${c.m} ${c.u} (${what})`);
            if (/\/reveal$/.test(u.pathname)) wrong.push(`${c.m} ${c.u} (a reveal)`);
            if (c.auth !== 'Bearer token') wrong.push(`${c.m} ${c.u} without a Bearer token`);
            const person = /^\/v1\/people\/(sunbird-[^/]+)/.exec(u.pathname)?.[1];
            const allowed = { J1: [IDS.johan], J2: [IDS.johan], J3: [IDS.sipho, IDS.lerato], J4: [], J5: [] }[k] as string[];
            if (person && !allowed.includes(person)) wrong.push(`${c.m} ${c.u} (another person's record)`);
            if (docs && u.pathname.startsWith('/v1/employees/') && u.pathname !== `/v1/employees/${JOHAN_EID}/verifications`) wrong.push(`${c.m} ${c.u} (another person's documents)`);
            reached.add(`${c.m} ${u.pathname}`);
            if (c.m !== 'GET' && c.m !== 'OPTIONS') writes.push(c);
          }
          expect(wrong, `${k} [${width}] nothing leaves but signed-in reads and the table's writes; no other host, AI or Batsi route, reveal or other person`).toEqual([]);
          for (const m of MUST[k]) expect(reached.has(m), `${k} [${width}] the page made "${m}"`).toBe(true);
          expect(writes.map((c) => `${c.m} ${c.u}`), `${k} [${width}] exactly the writes in the table, in this order`).toEqual(WRITES[k].map((w) => `${w.m} ${w.u}`));
          for (const [i, w] of WRITES[k].entries()) {
            if (w.body === null) continue;
            const got = JSON.parse(writes[i]?.body || 'null') as Record<string, unknown> | null;
            if (k === 'J5' && i === 0 && got) delete got['fileSize'];
            expect(got, `${k} [${width}] ${w.m} ${w.u}: the body in the card`).toEqual(w.body);
          }

          // What the employees and document APIs answered is the card's data.
          const got = answers(run, width).filter((a) => a.m === 'GET' || a.m === 'POST');
          // GET /v1/me carries the current notice, as new-employee-gets-ready answers it (T-377.6).
          const mine: [string, string, unknown[], string] = ['GET', '/v1/me', [{ ...ME.start, notice: { version: VERSION, ...filled(NOTICE_2026_11_1, company.HELP_COMPANY.name) } }], 'his start (GET /v1/me)'];
          const papers: [string, string, unknown[], string] = ['GET', '/v1/me/documents', [ME.documents], 'his documents'];
          const ans = (m: string, path: string) => got.filter((a) => a.m === m && new URL(a.u).pathname === path && !new URL(a.u).search);
          const want: Array<[string, string, unknown[], string]> = {
            J1: [['GET', '/v1/people', [LIST], 'the People list'], ['GET', `/v1/people/${IDS.johan}`, [CARD.HELP_JOHAN_RECORD.before], 'Johan\'s record'], ['GET', `/v1/employees/${JOHAN_EID}/verifications`, [company.HELP_JOHAN_DETAIL], 'Johan\'s documents']],
            J2: [['GET', `/v1/people/${IDS.johan}`, [CARD.HELP_JOHAN_RECORD.before, CARD.HELP_JOHAN_RECORD.after], 'Johan\'s record, before and then after the change'], ['POST', `/v1/people/${IDS.johan}/job-changes`, [JOB.answer], 'the job change']],
            J3: [
              ['GET', `/v1/people/${IDS.sipho}`, [CARD.HELP_SIPHO_RECORD], 'Sipho\'s record'], ['GET', reqPath(IDS.sipho, SIPHO_REQUEST_ID), [SIPHO_REQ.waiting], 'Sipho\'s waiting request'],
              ['POST', `${reqPath(IDS.sipho, SIPHO_REQUEST_ID)}/decide`, [SIPHO_REQ.approved], 'Approve'], ['GET', `/v1/people/${IDS.lerato}`, [CARD.HELP_LERATO_RECORD], 'Lerato\'s record'],
              ['GET', reqPath(IDS.lerato, LERATO_REQUEST_ID), [LERATO_REQ.waiting], 'Lerato\'s waiting request'], ['POST', `${reqPath(IDS.lerato, LERATO_REQUEST_ID)}/decide`, [LERATO_REQ.declined], 'Decline'],
            ],
            J4: [['GET', '/v1/me/details', [ME.details], 'his details'], ['GET', '/v1/me/requests', [ME.requests.before], 'his requests'], mine, papers],
            J5: [['GET', '/v1/me/details', [ME.details], 'his details'], ['GET', '/v1/me/requests', [ME.requests.before, ME.requests.after], 'his requests, before and then after he sends'], ['POST', '/v1/me/requests/proof-link', [SEND.proofLink.answer], 'the proof link'], ['POST', '/v1/me/requests', [SEND.create.answer], 'the request'], mine, papers],
          }[k] as Array<[string, string, unknown[], string]>;
          for (const [m, path, values, what] of want) {
            const list = ans(m, path);
            expect(list.length, `${k} [${width}] ${what} was answered`).toBeGreaterThan(0);
            expect(list.every((a) => a.status >= 200 && a.status < 300), `${k} [${width}] ${what}: answered without an error`).toBe(true);
            const bodies = list.map((a) => JSON.parse(a.body || 'null'));
            // Each answer is one of the card's, in the story's order (before, then after).
            const order = bodies.map((b) => values.findIndex((v) => canon(v) === canon(b)));
            expect(order.every((x) => x >= 0), `${k} [${width}] ${what}: every answer is the card's data`).toBe(true);
            expect(order, `${k} [${width}] ${what}: in the story's order`).toEqual([...order].sort((a, b) => a - b));
            expect(order[order.length - 1], `${k} [${width}] ${what}: the last answer is the card's last`).toBe(values.length - 1);
          }
          // HR's frame reads the waiting requests; J3's answer leaves out those it has decided, in order (T-377.9).
          if (k === 'J1' || k === 'J2' || k === 'J3') {
            const all = CARD.HELP_WAITING_REQUESTS;
            const without = (...ids: string[]) => ({ ...all, requests: all.requests.filter((r) => !ids.includes(r.request_id)) });
            const lists = k === 'J3' ? [all, without(SIPHO_REQUEST_ID), without(SIPHO_REQUEST_ID, LERATO_REQUEST_ID)] : [all];
            const list = ans('GET', '/v1/people/requests');
            expect(list.length, `${k} [${width}] the waiting requests were answered`).toBeGreaterThan(0);
            const order = list.map((a) => (a.status === 200 ? lists.findIndex((v) => canon(v) === canon(JSON.parse(a.body || 'null'))) : -1));
            expect(order.every((x) => x >= 0), `${k} [${width}] the waiting requests: every answer is the card's data`).toBe(true);
            expect(order, `${k} [${width}] the waiting requests: in the story's order`).toEqual([...order].sort((a, b) => a - b));
          }
          if (k === 'J3') {
            for (const path of [reqPath(IDS.sipho, SIPHO_REQUEST_ID), reqPath(IDS.lerato, LERATO_REQUEST_ID)]) {
              expect(ans('GET', path).length, `${k} [${width}] the request is read once: the decision's answer is the whole request, no second read`).toBe(1);
            }
          }
        }

        // Another host without the sign-in, and each signed-in probe, fails the journey on both widths.
        const plain = (await runs[k].normalRun()).run;
        expectPassed(k, plain, 'normal run');
        const r = await runs[k].escapeRun();
        expect(failedOnBoth(r), `${k}: when the page asks another host (${ESCAPE_URL}), the journey fails on desktop and phone\n${r.results.map((x) => `[${x.project}] ${x.status}`).join(', ')}`).toBe(true);
        for (const [i, [what, method, path]] of SIGNED[k].entries()) {
          const s = await runs[k].signedRuns[i]!();
          expect(failedOnBoth(s), `${k}: when the page sends, signed in, ${what} (${method} ${path}), the journey fails on desktop and phone\n${s.results.map((x) => `[${x.project}] ${x.status}`).join(', ')}`).toBe(true);
        }
        // Its own reads without the sign-in, and a signed-in PUT and DELETE: every one is sent, none is answered, and the journey fails.
        for (const [what, list, made] of [['its own reads without the sign-in', UNSIGNED[k], runs[k].unsignedRun], ['a signed-in PUT and DELETE', OTHER_WRITES[k], runs[k].otherWritesRun]] as const) {
          const s = await made();
          for (const width of WIDTHS) {
            const told = named(s, width, 'probe').map((n) => JSON.parse(n) as ProbeAnswer);
            expect([...new Set(told.map((x) => `${x.m} ${x.u}`))].sort(), `${k} [${width}] ${what}: each was sent`).toEqual(list.map(([m, u]) => `${m} ${u}`).sort());
            expect(told.filter((x) => x.status >= 200 && x.status < 400).map((x) => `${x.m} ${x.u} answered ${x.status}`), `${k} [${width}] ${what}: none is answered`).toEqual([]);
          }
          expect(failedOnBoth(s), `${k}: when the page sends ${what}, the journey fails on desktop and phone\n${s.results.map((x) => `[${x.project}] ${x.status}`).join(', ')}`).toBe(true);
        }
      }
    });

    test('AC-5 Data only from the new fixture exports, in the server\'s own form, built on the older ones; nothing typed in a journey; captions only from help.ts; older exports and help.ts unchanged', async () => {
      const all = company as Record<string, unknown>;
      for (const [name, value] of Object.entries(CARD)) expect(all[name], `help-company.ts exports ${name} exactly as the card says`).toEqual(value);
      // The older locked rules on the fixture (HELP-02 and HELP-03 AC-5, HELP-04 AC-11) still hold with the new exports in (T-377.15, T-377.16).
      const strings = fixtureStrings();
      expect(strings.filter((x) => PHONE.test(x)), 'help-company.ts exports no phone number').toEqual([]);
      const ids = fixtureIdNumbers();
      expect(ids, 'help-company.ts still holds exactly one 13-digit ID number').toHaveLength(1);
      expect(strings.flatMap((x) => x.replace(/\s/g, '').match(/\d{7,}/g) ?? []).filter((d) => d !== ids[0]), 'help-company.ts exports no other run of 7 or more digits').toEqual([]);

      // Shapes from the server (R3): the real Lambdas, run on the story's store, answer exactly the card's data.
      const s = serverAnswers();
      expect(s.people.body, 'GET /v1/people (peopleList)').toEqual(LIST);
      expect(s.johan.body, 'GET /v1/people/{johan} (personGet)').toEqual(CARD.HELP_JOHAN_RECORD.before);
      expect(s.jobBody, 'the job change body').toEqual(JOB.body);
      expect(s.job.body, 'POST job-changes (personChangeJob)').toEqual(JOB.answer);
      expect(s.johanAfter.body, 'GET /v1/people/{johan} after the change').toEqual(CARD.HELP_JOHAN_RECORD.after);
      expect(s.details.body, 'GET /v1/me/details (getMyDetails)').toEqual(ME.details);
      expect(s.before.body, 'GET /v1/me/requests before (myRequests)').toEqual(ME.requests.before);
      const { fileSize: _size, ...linkBody } = s.linkBody;
      expect(linkBody, 'the proof link body (the file size is the file\'s own)').toEqual(SEND.proofLink.body);
      const link = s.link.body as { url: string; proof_id: string; expiresIn: number; headers: unknown };
      expect({ expiresIn: link.expiresIn, headers: link.headers }, 'POST proof-link (myRequestProofLink): expiry and headers').toEqual({ expiresIn: SEND.proofLink.answer.expiresIn, headers: SEND.proofLink.answer.headers });
      expect(link.proof_id, 'the server makes a proof id of the same form').toMatch(/^prf_[a-z0-9]+$/);
      expect(SIPHO_PROOF_ID).toMatch(/^prf_[a-z0-9]+$/);
      expect(SIPHO_PROOF_ID.length, 'the made-up proof id is as long as the server\'s').toBe(link.proof_id.length);
      const shape = (u: string) => new URL(u).pathname.split('/').slice(1);
      expect(shape(SEND.proofLink.answer.url).length, 'the upload address has the server\'s path: person-requests/{company}/{person}/{proof id}').toBe(shape(link.url).length);
      expect([shape(SEND.proofLink.answer.url)[0], ...shape(SEND.proofLink.answer.url).slice(-2)], 'the card\'s address').toEqual(['person-requests', IDS.sipho, SIPHO_PROOF_ID]);
      expect([shape(link.url)[0], ...shape(link.url).slice(-2)], 'the server\'s own').toEqual(['person-requests', IDS.sipho, link.proof_id]);
      expect(new URL(SEND.proofLink.answer.url).host, 'the upload host of the help company (HELP-05)').toBe(company.HELP_UPLOAD_HOST);
      expect(new URL(SEND.proofLink.answer.url).searchParams.get('X-Amz-Expires'), 'the same expiry in the address').toBe(String(link.expiresIn));
      expect(s.createBody, 'the request body').toEqual(SEND.create.body);
      expect(s.created.body, 'POST /v1/me/requests (myRequests)').toEqual(SEND.create.answer);
      expect(s.madeId, 'the server makes a request id of the same form').toMatch(/^req_[0-9a-f-]{36}$/);
      expect(SIPHO_REQUEST_ID).toMatch(/^req_[0-9a-f-]{36}$/);
      expect(s.after.body, 'GET /v1/me/requests after').toEqual(ME.requests.after);
      expect(s.waitingList.body, 'GET /v1/people/requests (personRequestsRead)').toEqual(CARD.HELP_WAITING_REQUESTS);
      expect(s.sipho.body, 'GET /v1/people/{sipho}').toEqual(CARD.HELP_SIPHO_RECORD);
      // child lock nh-377-help.2: NH-379 (D-379.10) adds `request.batsi` to HR's one-request answer and to the Approve and Decline answers.
      // The help story's requests were never read by Batsi, so only `batsi: null` is left out; any other value, or any other new key, still fails.
      // nh-379.spec.ts AC-14 judges the field itself.
      const no379 = (b: unknown): unknown => {
        const r = (b as { request?: Record<string, unknown> } | undefined)?.request;
        if (!r || !('batsi' in r) || r.batsi !== null) return b;
        const { batsi: _batsi, ...rest } = r;
        return { ...(b as Record<string, unknown>), request: rest };
      };
      expect(no379(s.bankWaiting.body), 'GET Sipho\'s request').toEqual(SIPHO_REQ.waiting);
      expect(s.approveBody, 'the Approve body').toEqual(SIPHO_REQ.body);
      expect(no379(s.approved.body), 'POST decide, approve (personRequestDecide)').toEqual(SIPHO_REQ.approved);
      expect(s.lerato.body, 'GET /v1/people/{lerato}').toEqual(CARD.HELP_LERATO_RECORD);
      expect(no379(s.nameWaiting.body), 'GET Lerato\'s request').toEqual(LERATO_REQ.waiting);
      expect(s.declineBody, 'the Decline body').toEqual(LERATO_REQ.body);
      expect(no379(s.declined.body), 'POST decide, decline').toEqual(LERATO_REQ.declined);
      const st = startAnswer();
      expect(st.status, 'GET /v1/me (getMyStart) answers Sipho').toBe(200);
      const { notice: _notice, company: _company, ...start } = st.body as Record<string, unknown>;
      const { company: ownCompany, ...mine } = ME.start;
      expect(mine, 'GET /v1/me: the card\'s answer is the server\'s (the company name aside, which is the help company\'s)').toEqual(start);
      expect(ownCompany).toBe(company.HELP_COMPANY.name);

      // Every answer matches api/openapi.yaml.
      const doc = contract().doc as { paths: Record<string, Record<string, { responses?: Record<string, { content?: Record<string, { schema?: unknown }> }> }>> };
      for (const [p, m, code, value] of [
        ['/v1/people', 'get', '200', LIST], ['/v1/people/{id}', 'get', '200', CARD.HELP_JOHAN_RECORD.after], ['/v1/people/{id}', 'get', '200', CARD.HELP_SIPHO_RECORD],
        ['/v1/people/{id}/job-changes', 'post', '200', JOB.answer], ['/v1/people/requests', 'get', '200', CARD.HELP_WAITING_REQUESTS],
        ['/v1/people/{id}/requests/{request_id}', 'get', '200', SIPHO_REQ.waiting], ['/v1/people/{id}/requests/{request_id}', 'get', '200', LERATO_REQ.waiting],
        ['/v1/people/{id}/requests/{request_id}/decide', 'post', '200', SIPHO_REQ.approved], ['/v1/people/{id}/requests/{request_id}/decide', 'post', '200', LERATO_REQ.declined],
        ['/v1/me/details', 'get', '200', ME.details], ['/v1/me/requests', 'get', '200', ME.requests.after], ['/v1/me/requests', 'post', '201', SEND.create.answer],
        ['/v1/me/requests/proof-link', 'post', '200', SEND.proofLink.answer],
      ] as const) {
        const schema = doc.paths[p]?.[m]?.responses?.[code]?.content?.['application/json']?.schema;
        expect(schema, `api/openapi.yaml describes ${m.toUpperCase()} ${p} ${code}`).toBeTruthy();
        // T-377.12: api/openapi.yaml marks checks.status.status nullable but lists no null in its enum, so the checker refuses the null the
        // real server sends for "no notice" (serverAnswers above). That one line is left out here and raised as Q-377.5; nothing else is.
        const quirk = /^\/request\/checks\/status\/status must be equal to one of the allowed values/;
        expect(contract().check(schema, value).filter((x) => !/must have required property/.test(x) && !quirk.test(x)), `${m.toUpperCase()} ${p}: the card's answer matches api/openapi.yaml`).toEqual([]);
      }

      // The story (AC-8) and hidden values (R5): last four only, never a full number in the card's answers.
      for (const n of NEVER_NUMBERS) {
        const answersOnly = JSON.stringify({ ...CARD, HELP_BANK_FORM: null, HELP_BANK_SEND: { ...SEND, create: { ...SEND.create, body: null } } });
        expect(answersOnly.replace(/\s/g, ''), `no answer of the card holds the full number ${n.slice(0, 2)}…`).not.toContain(n.replace(/\s/g, ''));
      }

      // Older exports stay exactly as they were.
      for (const [name, hash] of Object.entries(LOCKED_EXPORTS)) {
        expect(name in all, `help-company.ts still exports ${name}`).toBe(true);
        expect(sha(all[name]), `${name} is exactly as it was`).toBe(hash);
      }
      for (const [card, cardData] of [['NH-288', SCHEDULE], ['NH-290', CANCEL], ['NH-295', SCORES_CARD], ['NH-299', MOVE_CARD], ['NH-301', MANAGER_CARD], ['NH-311', DECIDE_CARD]] as const) {
        for (const [name, value] of Object.entries(cardData)) expect(all[name], `${name} is unchanged (${card})`).toEqual(value);
      }
      expect(all['HELP_GUEST_FEEDBACK'], 'HELP_GUEST_FEEDBACK is unchanged').toEqual(GUEST_FEEDBACK);
      expect(company.HELP_GUEST_LINK, 'HELP_GUEST_LINK is unchanged').toEqual(GUEST_CARD);
      expect(HELP_TODAY.toISOString(), 'HELP_TODAY is unchanged').toBe('2026-03-02T07:00:00.000Z');

      // New sample values are written once in help-company.ts; the rest come from the older exports, not copied.
      const fixture = codeOnly(readFileSync(join(WEB, 'e2e', 'fixtures', 'help-company.ts'), 'utf8'));
      const count = (lit: string) => fixture.match(new RegExp(`['"\`]${esc(lit)}['"\`]`, 'g'))?.length ?? 0;
      for (const lit of [SIPHO_REQUEST_ID, LERATO_REQUEST_ID, SIPHO_PROOF_ID, JOB.form.job_title, DECLINE_REASON, FORM.account_number, FORM.bank, FORM.file.name, CARD.HELP_RECORD_EMPLOYEE.password, LERATO_REQ.waiting.request.file_name!, 'Khoza']) {
        expect(count(lit), `help-company.ts writes "${lit}" once`).toBeLessThanOrEqual(1);
      }
      // What the older exports already hold is not written again in the new block (from the "NH-377 ·" comment on).
      const raw = readFileSync(join(WEB, 'e2e', 'fixtures', 'help-company.ts'), 'utf8');
      const block = raw.indexOf('NH-377 ·') >= 0 ? codeOnly(raw.slice(raw.indexOf('NH-377 ·'))) : '';
      expect(block, 'help-company.ts has the NH-377 block').not.toBe('');
      for (const lit of [CARD.HELP_RECORD_HR.password, CARD.HELP_RECORD_HR.email, ME.details.me.signin_email, JOHAN_NAME, SIPHO_NAME, OLD_TITLE, IDS.johan, IDS.sipho, IDS.lerato, ME.details.me.start_date]) {
        expect(block.match(new RegExp(`['"\`]${esc(lit)}['"\`]`, 'g'))?.length ?? 0, `the new block does not write "${lit}": it comes from the older exports`).toBe(0);
      }

      // Nothing typed in a journey: the data come from help-company.ts; no name, id, number, date, reason or file name is written there.
      // Code words (field names, enum codes such as bank_account, waiting, ACTIVE) are the API's, not sample data.
      const samples = [...leaves(CARD)].filter((x) => x.length >= 3 && !/^[a-z_]+$/.test(x) && !/^[A-Z_]+$/.test(x));
      for (const k of keys) {
        const src = source(k);
        expect(src, `${JOURNEYS[k].file} exists`).not.toBe('');
        expect(src, `${k}: data come from e2e/fixtures/help-company.ts`).toMatch(/from\s+['"]\.\.\/fixtures\/help-company(\.js|\.ts)?['"]/);
        const code = codeOnly(src);
        for (const name of READS[k]) expect(code, `${k}: the journey reads ${name}`).toMatch(new RegExp(`\\b${name}\\b`));
        expect(code, `${k}: the journey sets the page clock to HELP_TODAY itself`).toMatch(/clock\.setFixedTime\(\s*HELP_TODAY\s*\)/);
        const typed = samples.filter((x) => new RegExp(`(^|[^\\w-])${esc(x)}($|[^\\w-])`).test(code));
        expect(typed, `${k}: no sample value of the card is written in the journey`).toEqual([]);
        expect(peopleNames().filter((n) => new RegExp(`\\b${esc(n)}\\b`).test(code)), `${k}: no Sunbird Bakery person's name is written in the journey`).toEqual([]);
        expect(code.match(/\d{4}-\d{2}-\d{2}|\b\d{1,2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \d{4}/g) ?? [], `${k}: no date is written`).toEqual([]);
        expect(code.match(/\b\d{1,2}:\d{2}\b/g) ?? [], `${k}: no time is written`).toEqual([]);
        expect(code.match(/\bsunbird-[a-z0-9-]+|\breq_[0-9a-f-]+|\bprf_[a-z0-9]+/g) ?? [], `${k}: no id is written`).toEqual([]);
        expect(code.match(/\b\d{4,}\b/g)?.filter((d) => d !== '1440' && d !== '1000') ?? [], `${k}: no account, ID or phone digits are written`).toEqual([]);
        expect(code.match(/[\w.-]+@[\w-]+\.[\w.]+/g) ?? [], `${k}: no email is written`).toEqual([]);
        expect(code.match(/['"`][\w-]+\.(pdf|png|jpe?g)['"`]/g) ?? [], `${k}: no file name is written`).toEqual([]);
        expect(code, `${k}: shows no caption of its own (help.step)`).not.toMatch(/\.step\s*\(/);
        expect(code, `${k}: does not touch the caption`).not.toMatch(/__help_caption/);
        expect(code, `${k}: keeps no video (help.noVideo)`).toMatch(/\bhelp\.noVideo\(\s*\)/);
        expect(code, `${k}: names no video`).not.toMatch(/\bhelp\.video\(/);
        expect(code, `${k}: presses no Show`).not.toMatch(/['"`]Show['"`]/);

        const { run } = await runs[k].firstHelpRun();
        expectPassed(k, run, 'help run (npm run e2e:help)');
        for (const width of WIDTHS) {
          const captions = named(run, width, 'caption');
          const verb = width === 'phone' ? 'Tap' : 'Click';
          const other = width === 'phone' ? 'Click' : 'Tap';
          expect(captions.filter((c) => !new RegExp(`^(${verb}|Enter|Choose|Scroll to) \\S`).test(c)), `${k} [${width}] every caption has a help.ts helper's form`).toEqual([]);
          expect(captions.filter((c) => c.startsWith(`${other} `)), `${k} [${width}] no "${other}" caption on this width`).toEqual([]);
          const steps = STEPS(k, verb);
          expect(captions.filter((c) => steps.includes(c)), `${k} [${width}] the steps, in order: ${steps.join(', ')}`).toEqual(steps);
          expect(captions.filter((c) => /^(Tap|Click) Show/.test(c) || /Show$/.test(c)), `${k} [${width}] nobody presses Show`).toEqual([]);
          expect(named(run, width, 'reveal'), `${k} [${width}] nothing is revealed`).toEqual([]);
        }
      }
      if (part === 'hr') {
        const helpTs = join(WEB, 'e2e', 'support', 'help.ts');
        const base = prBase();
        if (base) {
          try {
            expect(git('diff', '--stat', base, '--', helpTs), 'e2e/support/help.ts is unchanged (R7)').toBe('');
          } catch (e) {
            if (e instanceof Error && /unchanged/.test(e.message)) throw e;
          }
        }
      }
    });

    test('AC-6 No app file changes, no other journey, the fixture only added to; the older help suites are still here', async () => {
      const base = prBase();
      const mine = keys.map((k) => `pepla-web/e2e/journeys/${JOURNEYS[k].file}`);
      const isNew = (f: string) => {
        if (!base) return true;
        try { git('cat-file', '-e', `${base}:${f}`); return false; } catch { return true; }
      };
      const journeys = prChanges('pepla-web/e2e/journeys');
      const allFive = Object.values(JOURNEYS).map((j) => `pepla-web/e2e/journeys/${j.file}`);
      if (journeys !== null && mine.some((f) => journeys.includes(f)) && mine.every(isNew)) {
        expect(journeys.filter((f) => !allFive.includes(f)), 'the pull request adds the five journeys and changes no other journey').toEqual([]);
        expect(prChanges('pepla-web/src'), 'the pull request changes no app file (no new word on a screen)').toEqual([]);
        if (base) {
          const f = 'pepla-web/e2e/fixtures/help-company.ts';
          const removed = git('diff', '--numstat', base, '--', f).split('\n').filter(Boolean).map((l) => Number(l.split('\t')[1]));
          expect(removed.every((n) => n === 0), `${f} is only added to (no line removed or changed)`).toBe(true);
        }
      }
      for (const j of OLDER_JOURNEYS) expect(existsSync(join(WEB, 'e2e', 'journeys', j)), `${j} is still here`).toBe(true);
      for (const k of keys) {
        const text = source(k);
        expect(text, `${JOURNEYS[k].file} exists`).not.toBe('');
        expect(text, `${k}: takes its pictures with e2e/support/help.ts`).toMatch(/from\s+['"]\.\.\/support\/help(\.js|\.ts)?['"]/);
        expect(text, `${k}: signs in with the locked Cognito fake, imported`).toMatch(/from\s+['"]\.\.\/acceptance\/support\/cognito-fake(\.js|\.ts)?['"]/);
        const fromSrc = [...text.matchAll(/from\s+['"]([./]*src\/[^'"]+)['"]/g)].map((m) => m[1]!);
        expect(fromSrc.filter((p) => !/src\/environments\/environment(\.ts)?$/.test(p)), `${k}: imports nothing from src/ but the environment's addresses`).toEqual([]);
        expect(codeOnly(text), `${k}: does not take back help.ts's answers for everyone`).not.toMatch(/unroute/);
      }
      for (const f of ['help-01.spec.ts', 'help-02.spec.ts', 'help-03.spec.ts', 'help-04.spec.ts', 'help-05.spec.ts', 'nh-288-help.spec.ts', 'nh-290-help.spec.ts', 'nh-295-help.spec.ts', 'nh-299-help.spec.ts', 'nh-301-help.spec.ts', 'nh-302-help.spec.ts', 'nh-311-help.spec.ts']) {
        expect(existsSync(join(WEB, 'e2e', 'acceptance', f)), `${f} is still here`).toBe(true);
      }
    });

    test('AC-7 Phone first: at 390 wide every control a journey presses is reached without a sideways scroll, and the Change bank account link is on the screen when it is pressed', async () => {
      for (const k of keys) {
        const { run } = await runs[k].firstHelpRun();
        expectPassed(k, run, 'help run (npm run e2e:help)');
        const ps = presses(run, 'phone').filter((p) => /^(Tap|Click) /.test(p.caption));
        expect(ps.length, `${k} [phone] the state script saw each press`).toBeGreaterThan(0);
        for (const p of ps) {
          expect(p.scrollX, `${k} [phone] "${p.caption}": the page is not scrolled sideways`).toBe(0);
          expect(p.places.length, `${k} [phone] "${p.caption}": what it presses is on the page`).toBeGreaterThan(0);
          expect(p.places.some((x) => x.left >= -0.5 && x.right <= p.width + 0.5), `${k} [phone] "${p.caption}": within the width of the window`).toBe(true);
        }
        if (k === 'J5') {
          const link = ps.find((p) => p.caption === 'Tap Change bank account');
          expect(link, 'J5 [phone] presses Change bank account on My details').toBeTruthy();
          expect(link!.places.some((x) => x.inside && x.uncovered), 'J5 [phone] the Change bank account link is on the screen, not under the top bar, when it is pressed').toBe(true);
        }
        expect(named(run, 'phone', 'wide'), `${k} [phone] the page is never wider than the window`).toEqual([]);
      }
      if (keys.includes('J4')) {
        const { run } = await runs['J4'].firstHelpRun();
        const st = states(run, 'phone');
        expect(st[0]?.links.map((l) => l.name), 'J4 [phone] My details carries the Change bank account link (J5 presses it, on screen)').toContain('Change bank account');
      }
    });

    test('AC-8 One story: the request J5 sends is the one J3 decides (same id and last four); J1\'s person is J2\'s', async () => {
      expect(SEND.create.answer.request_id, 'the request Sipho sends').toBe(SIPHO_REQUEST_ID);
      expect(SIPHO_REQ.waiting.request.request_id, 'is the one HR reads').toBe(SIPHO_REQUEST_ID);
      expect(CARD.HELP_SIPHO_RECORD.open_requests.map((r) => r.request_id), 'and the one on his Overview').toEqual([SIPHO_REQUEST_ID]);
      expect(CARD.HELP_WAITING_REQUESTS.requests.map((r) => r.request_id)).toContain(SIPHO_REQUEST_ID);
      expect(last4(SIPHO_REQ.waiting, 'asked'), 'the same last four').toBe(SEND.create.answer.asked_last4);
      expect(SEND.create.answer.asked_last4, 'the last four of the number he types').toBe(FORM.account_number.replace(/\D/g, '').slice(-4));
      expect(last4(SIPHO_REQ.waiting, 'now'), 'his account now is the one My details shows').toBe(ME.details.hidden.bank_account.last4);
      expect(last4(SIPHO_REQ.approved, 'now'), 'after Approve, the new one').toBe(SEND.create.answer.asked_last4);
      expect(SIPHO_REQ.waiting.request.created_at, 'sent when he sent it').toBe(SEND.create.answer.created_at);
      expect(Date.parse(SEND.create.answer.created_at), 'before HR decides it').toBeLessThan(HELP_TODAY.getTime() + 1);
      expect(SEND.proofLink.answer.proof_id, 'the letter he uploads').toBe(SEND.create.body.proof_id);
      expect(SIPHO_REQ.waiting.request.file_name, 'is the letter HR sees').toBe(FORM.file.name);
      expect(CARD.HELP_JOHAN_RECORD.after.person.person_id, 'J2 changes the person J1 reads').toBe(JOHAN.person_id);
      expect(JOHAN_EID, 'Johan\'s documents are HELP-02\'s').toBe(IDS.johan);
      const readsBoth = (k: JourneyKey) => codeOnly(source(k)).includes('HELP_JOHAN_RECORD');
      if (keys.includes('J1')) expect(readsBoth('J1') && readsBoth('J2'), 'J1 and J2 both read HELP_JOHAN_RECORD').toBe(true);
      // In the runs themselves: the id J5's request answer carries is the one J3's Approve goes to.
      if (keys.includes('J3')) {
        const { run } = await runs['J3'].firstHelpRun();
        for (const width of WIDTHS) {
          const approve = calls(run, width).find((c) => c.m === 'POST' && c.u.endsWith('/decide') && c.u.includes(IDS.sipho));
          expect(approve?.u, `J3 [${width}] Approve goes to the request J5 sends`).toBe(`${EMPLOYEES_API}${reqPath(IDS.sipho, SEND.create.answer.request_id)}/decide`);
        }
      }
      if (keys.includes('J5')) {
        const { run } = await runs['J5'].firstHelpRun();
        for (const width of WIDTHS) {
          const sent = answers(run, width).find((a) => a.m === 'POST' && new URL(a.u).pathname === '/v1/me/requests');
          expect(JSON.parse(sent?.body || '{}').request_id, `J5 [${width}] the request sent is the one J3 decides`).toBe(SIPHO_REQ.waiting.request.request_id);
        }
      }
    });

    test('AC-9 Shard room: this spec file\'s timing line is a measured number, not the 600 s default, and the picker\'s own tests pass', async () => {
      const file = join(REPO, 'scripts', 'ci', 'acceptance-spec-seconds.json');
      const seconds = (JSON.parse(readFileSync(file, 'utf8')) as { seconds: Record<string, number> }).seconds;
      for (const f of ['nh-377-help-hr.spec.ts', 'nh-377-help-me.spec.ts']) {
        expect(typeof seconds[f], `${f} has a timing line`).toBe('number');
        expect(seconds[f], `${f}: not the 600 s default`).not.toBe(600);
        expect(seconds[f]!, `${f}: a measured run of five journeys takes more than a minute`).toBeGreaterThan(60);
      }
      expect(specFile in seconds).toBe(true);
      const out = execFileSync('python3', ['-B', 'scripts/ci/test_pick_acceptance_specs.py'], { cwd: REPO, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      expect(out, 'the "Pick acceptance specs" picker tests pass').toBeDefined();
    });
  });
}

