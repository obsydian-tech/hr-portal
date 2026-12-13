import { CARD as SCHEDULE, TALENT_API, watcher as scheduleWatcher } from './nh-288-help';
import { CARD as MOVE } from './nh-299-help';
import { VOTES } from './nh-295-help';

/**
 * NH-301 step C · Help pictures: The hiring manager's page (lock acceptance-lock/nh-301-help).
 * Spec: /mnt/project-files/onboarding-cards/specs/NH-301.md, "Step C" (9 Dec 2026; spec check passed in 2 rounds), rules B1 to B11 and the
 * words of step B (support/nh-301-b/world.ts `MW`, locked by nh-301.1). Where the spec is silent, cards/nh-301-help.md says what these tests
 * take (T-C1 up).
 *
 * The story: Ayesha Patel, Sunbird Bakery's head baker (HELP_PEOPLE's manager), is the Shop assistant role's hiring manager (NH-299) and the
 * one panel person of Zanele Khumalo's Behavioral interview (NH-288). She has nothing but the manager group. She signs in at the end of
 * that interview (3 Mar 2026 11:00 in Johannesburg), before she gives her feedback (her vote in the panel scores pictures is at 11:30), and
 * reads My tasks, My candidates and Decisions. Nobody waits for her decision yet: a junior still needs a Phone screen (rule A1).
 *
 * This file reuses support/nh-288-help.ts as it is (the recorder's `watcher`, the API addresses) and the cards before it (the schedule's
 * booked interview, the board after the move and the Not hired, the panel scores' votes), and adds only what is new: the five new exports
 * (CARD), the folder and pictures, the words the pictures show, and the signed-in probes of AC-C4. Nothing here calls an AI service or any
 * AWS service.
 */

export const FOLDER = 'hiring-manager-page';
export const PICTURES = ['01-my-tasks', '02-my-candidates', '03-decisions'] as const;
/** Each picture's tab (the page's `?tab=` value is not pinned: only the chosen tab, by its words). */
export const TAB_OF: Record<(typeof PICTURES)[number], string> = { '01-my-tasks': 'My tasks', '02-my-candidates': 'My candidates', '03-decisions': 'Decisions' };

const R = SCHEDULE.HELP_ZANELE_RECORD;
const BOOKED = SCHEDULE.HELP_ZANELE_INTERVIEWS.after.interviews[0];
/** Ayesha as the booked interview names her (her person id and name). */
const AYESHA = BOOKED.panel[0];
const ROWS = MOVE.HELP_SHOP_CANDIDATES.after.candidates.map((r) => ({ ...r, mine: true }));
const COUNTS = { ...MOVE.HELP_SHOP_CANDIDATES.after.counts, mine: 3 };

/**
 * The new exports of e2e/fixtures/help-company.ts, exactly (T-C2).
 * - HELP_MANAGER: her fake sign-in: HELP_PEOPLE's manager, the `manager` group only, a made-up password, Sunbird Bakery's modules (T-C1).
 * - HELP_MANAGER_TODAY: the page clock, the end of the booked interview (T-C3).
 * - HELP_MANAGER_TASKS: GET /v1/feedback-due as lambda/submitVote/feedback-due.mjs answers her: her feedback on the booked interview, due
 *   48 hours after its start (feedbackDueAt with the default settings, nothing saved).
 * - HELP_MANAGER_CANDIDATES: GET /v1/candidates?mine=true&limit=100 as candidate-list.mjs answers her: the Shop assistant board after the move
 *   and the Not hired (HELP_SHOP_CANDIDATES.after), each row hers (`mine` true), the counts worked out before the filters (mine 3).
 * - HELP_MANAGER_DECISIONS: GET /v1/candidates?mine=true&awaiting_decision=true&limit=100: nobody (rule A1; T-C4), the same counts.
 * - HELP_MANAGER_TILES (child lock nh-301-help.1, NH-346): GET /v1/intelligence/tiles as getIntelligenceTiles answers her: no flag.
 */
export const CARD = {
  HELP_MANAGER: {
    email: 'ayesha@example.com',
    givenName: 'Ayesha',
    familyName: 'Patel',
    groups: ['manager'],
    password: 'Seeded-Rye-Crust-6',
    modules: ['onboarding', 'recruitment'],
  },
  HELP_MANAGER_TODAY: new Date('2026-03-03T11:00:00+02:00'),
  HELP_MANAGER_TASKS: {
    items: [{
      kind: 'INTERVIEW_FEEDBACK',
      interview_id: BOOKED.id,
      candidate_first: R.firstName,
      candidate_last: R.lastName,
      role_title: R.role_title,
      type: BOOKED.type,
      at: BOOKED.at,
      due_at: '2026-03-05T08:00:00.000Z',
    }],
    more: false,
  },
  HELP_MANAGER_CANDIDATES: { candidates: ROWS, counts: COUNTS },
  HELP_MANAGER_DECISIONS: { candidates: [], counts: COUNTS },
  /** Child lock nh-301-help.1 (NH-346): GET /v1/intelligence/tiles as getIntelligenceTiles answers her: no flag (`{ tiles, total }`). */
  HELP_MANAGER_TILES: { tiles: [], total: 0 },
};
export { AYESHA, BOOKED };
/** Her vote in the panel scores pictures (NH-295): the clock is before it. */
export const AYESHA_VOTE = VOTES[0];

/** What each picture must read (step B's words, MW, and the card's data). */
export const SHOWS = {
  title: 'My hiring dashboard',
  hello: 'Hello, Ayesha. You have 3 active candidates.',
  tasksHeading: 'My tasks',
  things: '1 thing needs you',
  task: 'Interview feedback: Zanele Khumalo',
  taskMeta: 'Shop assistant · Behavioral interview on 03 Mar',
  capture: 'Capture feedback',
  /** The page's deadline words for a due time 47 hours away (PpDeadline): checked from the picture, never typed in the journey. */
  due: 'Due in 2 days',
  names: ['Ayanda Mthembu', 'Lwazi Ndlovu', 'Zanele Khumalo'],
  stages: ['Screening', 'Applied', 'Interview'],
  notHired: 'Lindiwe Cele',
  decisionsHeading: 'Your candidates waiting for a decision',
  empty: 'No one yet',
  /** The sidebar's group and entry (kit sidebar). */
  hire: 'Hire',
  entry: 'My candidates',
} as const;
/** The lines the pictures must never show: step B's failed lines, Try again, the sign-in refusal, a missing field. */
export const NEVER = ['My tasks could not be loaded.', 'Candidates could not be loaded.', 'Try again', "This account can't use Naleko People yet. Ask your HR team.", 'undefined', 'NaN'] as const;

/**
 * Every export of e2e/fixtures/help-company.ts before this card (develop 747abf5), as the sha256 of its JSON (a function's JSON is that of what
 * it returns, called with no argument). AC-C5: each stays exactly as it is.
 */
export const LOCKED_EXPORTS: Readonly<Record<string, string>> = {
  HELP_CANCEL_ACTION: 'a3e4a346d4b65e0344f6f20baf848d5ccb1e393eb4cdb9ee2acdfb8d1ab00a01',
  HELP_CANCEL_FORM: '3f1c2026029747b30c30d5b53465de994f94387adb081c0e6ebb41ad6ae5db45',
  HELP_COMPANY: '0ed164b43b2a02befaa6b63f24f54226d808b662cc63ed91ebb18fafa920b99f',
  HELP_DOCUMENT_DECIDED_AT: '72e735597d5625155c4e2632a6b0c0cfe5005460203be0c03a6328a97644f719',
  HELP_DOCUMENT_PAGES: 'c932bd66866b6dd0a448b22d7782748efc0eaf1bfb712e0dcbf34447241c2449',
  HELP_DOCUMENT_REASON: 'f3c8599f89b1e325a585c5f8c3176d4b85d074cd82169e8ae0ff483bcad0ef0d',
  HELP_GUEST_FEEDBACK: 'e24166c566e1d96ed76f594d436c249208a1df82b8f841864253e1b43c379560',
  HELP_GUEST_LINK: '1b013beeb31876d421f3431f343de84805050cb046d4dda246cd13e36fb6332a',
  HELP_HR_PARTNERS: '7b439d2b2d6d85abfca8799f80b935bd1534096e0450dd86e0655f5bed0e4207',
  HELP_INTERVIEW_OPTIONS: 'd41c5a0494c71be50513130c6ae8f0a00ff3657bd55bf400b94a376c78b3bca9',
  HELP_INVITE: 'a4db2ccf2689b0f5cbbf604b390b4e59d958239771f6487f41c128bf739c4d1e',
  HELP_JOHAN_DETAIL: 'c027b73732537aebf0d2ef0b80156dca3ab5baf0303c3a4d56e902fe23ea7621',
  HELP_MADE_UP_ID_NUMBERS: 'aaadadc1a355c14e92a8244e9739a0b4d9631beef7ae7213a5ba3a610603a724',
  HELP_MOVE: '8044b471dcd90e0732537e2490243d0adb6126ade64ad0ac8e6d87edfb7dcd6a',
  HELP_MOVE_FORM: '121babe2c6a20c0d973327cef821fc70e14e7e26643de5c65049b5523e0d54eb',
  HELP_NEW_EMPLOYEES: '54eb0a5e632e7a9760577f3cbc9f7f7e337af35020545fa3125f6dbf592b4603',
  HELP_NEW_EMPLOYEE_STEPS: 'beaa5d80ee8ea579eea199352db254fcd72d56ea1f076ac5ed0a928191558801',
  HELP_NOT_HIRED: 'e431d84ceca63ab8da7832022547e5d5b907eafd169721940baab43b247095d6',
  HELP_NOT_HIRED_FORM: '8fbb764bdee1d479ffacf663200a2b834ada47f96ba3141668f3acfec8158a2c',
  HELP_PANEL_MEMBERS: '70d205a26356e3ac535ef500d7c246814f2b5d796ec285a9bc2367928ca4c892',
  HELP_PEOPLE: '23c296ab4d632e3606b93c1841666e86dabc398a266a59a38f4e2bea126a4bf3',
  HELP_RECRUITER: 'f50e01128ffb3679f8630f98a66c3364d03d24a82d19b816041617431c02b334',
  HELP_RECRUITER_EMPTY: '2d2d4a4badbcef69dab51d91d8bc2395a3c27ead87886d78561ba82fc29d1065',
  HELP_REGISTERED: '9729508f4455f24035dedf5ef62601e3fa1da19d117012bd7ab621c65e9874e0',
  HELP_ROLE_OPTIONS: '4f07e67640c0edfacfdc114b62da59bf6e6539b7dd5b61b67dc5e82846b624df',
  HELP_SCHEDULE_BOOKING: '4ffd8672bc0fa87b156ee83470542ccb8941781e85cbc72a025a7b6d77f72ffc',
  HELP_SCHEDULE_FORM: '8f6ea90d5f7021460bd7106ef881bf6936516d337963861a65dfed628aecb173',
  HELP_SCORES_TODAY: '6028ff8bef7b1809078fd4a2da1ac121399baa95348ef6a8941b551e225dac0b',
  HELP_SHOP_CANDIDATES: '0252bc8a19ea32bbf6d73ebf9460e132f46ab2db24131f78ff0e352b3fe80d32',
  HELP_SHOP_ROLE: 'f6336aa7b3e255fc7a6ed075e3b71c945e8dd6d4f46c298ebbba48420a2542e8',
  HELP_THANDI_CONSENTED_AT: '6e1b412b0f4f2a3043db73a32ac79eb7b4759f271c85c26cdc632c9996ba3bf4',
  HELP_THANDI_FILES: 'e3b9f871d8c3f58bf3a2662622e99a931645f21223921000fbdda23cca5e1c93',
  HELP_THANDI_LINK: 'ea115aba47a18eeeda7e7feeae95ab063b4092975748ddfad0d69455613b98ac',
  HELP_THANDI_ME: '79fbc719715acf2c6df6ec96ef92daf574c6791f8402aa80a9cd6e3257554f40',
  HELP_THANDI_PASSWORD: '8652c02de016d3286606e78eaaa41ca04e24af89e829f39cc1f2239d6029e6e5',
  HELP_UPLOAD_HOST: '0cd60513505b449838833645ffe0a8acaa7d647e1187ef62b22a7664a447c896',
  HELP_WAITING_DOCUMENTS: '76b0ac76d489704ac62c7c6275c8d98ce6c0f4240b4689d5967e495694662dc6',
  HELP_ZANELE_INTERVIEWS: 'db30d3dede74ce094aac1f0fe315333b366ecd65ad71360fe8092f40a0aeb863',
  HELP_ZANELE_INTERVIEWS_CANCELLED: 'cc026ab96b5feb389d48d90f366fb64c739171f70e45da6ac7b86ed4e7afa161',
  HELP_ZANELE_INTERVIEWS_DONE: '9a688fa957679adf46637eac0c6c4536a08fc7598bf4444b6891132154865668',
  HELP_ZANELE_RECORD: 'aadc0140eed5c0e35aa6ce41f2bfeac9b608783ede150551b42fb0a2b6d31eec',
  HELP_ZANELE_SCORES: '33441c094edcf5c9fb37333dc95ac132695877320b1eb2935921148b5b73ea9f',
  helpDefaultConfig: '32b1a491274a40b2dd97c6e755bb8c63ef02b3d8b7f042bb4ae2790002d66f93',
  helpNewEmployeeForm: '4fe2cd8fe9ed01a56ce7ac724a1a94b07b668c9936c1fd3b6f6d57a50291e272',
  helpThandiDetail: 'c8b02f7bf9e5dd3006b84b7a6089d3c61ae77b8e60948c48c7b7d9d5aee74b6b',
  helpThandiDocuments: 'b00a97d7f46ba92437d8571112b001f33e2ae79792b8617bd17c5388346cf718',
};

/** The only reads the page may make, besides the Cognito fake's sign-in (T-C5): `api METHOD path?query` with the query in the page's order. */
export const READS = [
  'employees GET /v1/company/modules',
  'talent GET /v1/feedback-due',
  'talent GET /v1/candidates?mine=true&limit=100',
  'talent GET /v1/candidates?mine=true&awaiting_decision=true&limit=100',
  // Child lock nh-301-help.1 (NH-346): My tasks also reads her own flags; the answer is HELP_MANAGER_TILES (no flag, so the pictures stay).
  'talent GET /v1/intelligence/tiles',
  // NH-388 (MT-02): the frame reads the company's name once per sign-in (the help company, "Sunbird Bakery").
  'employees GET /v1/company',
] as const;

/**
 * More recorder script, after nh-288-help's `watcher`: it sends "clock" (the page clock, `Date.now()`, as a number) every time the help
 * caption is taken down, which `help.shot` does right before a picture.
 */
const CLOCK = `
(() => {
  let up = false;
  setInterval(() => {
    if (!document.body) return;
    const c = document.getElementById('__help_caption');
    const now = !!c && c.style.display !== 'none';
    if (up && !now) send('clock', String(Date.now()));
    up = now;
  }, 40);
})();`;

/** The recorder script of the help run: nh-288-help's watcher (requests, answers, facts at each picture, place of each of `texts`) and the clock. */
export const watcher = (texts: readonly string[] = []): string => `${scheduleWatcher(texts)}\n${CLOCK}`;

// ---------------------------------------------------------------- the signed-in probes (AC-C4)

/**
 * A recorder script for one probe: the first time the page itself sends a signed-in request to the talent-flow API, the script sends one
 * more, `method` to `path` on the same API, with the page's own headers (so its sign-in) and `body`. Fetch and XHR both.
 */
export const signedProbe = (method: string, path: string, body?: unknown): string => `
(() => {
  const api = ${JSON.stringify(new URL(TALENT_API).origin)};
  let sent = false;
  const again = (headers) => {
    if (sent) return; sent = true;
    const init = { method: ${JSON.stringify(method)}, headers };
    ${body === undefined ? '' : `init.body = ${JSON.stringify(JSON.stringify(body))}; headers.set('content-type', 'application/json');`}
    setTimeout(() => window.__probeFetch(api + ${JSON.stringify(path)}, init).catch(() => {}), 0);
  };
  window.__probeFetch = window.fetch.bind(window);
  const f = window.fetch;
  window.fetch = function (input, init) {
    try {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
      const h = new Headers((init && init.headers) || (input instanceof Request ? input.headers : undefined));
      if (u.origin === api && h.get('authorization')) again(h);
    } catch (e) {}
    return f.apply(window, arguments);
  };
  const open = XMLHttpRequest.prototype.open;
  const setHeader = XMLHttpRequest.prototype.setRequestHeader;
  const xsend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (m, u) { this.__pu = new URL(u, location.href); this.__ph = new Headers(); return open.apply(this, arguments); };
  XMLHttpRequest.prototype.setRequestHeader = function (k, v) { try { this.__ph.set(k, v); } catch (e) {} return setHeader.apply(this, arguments); };
  XMLHttpRequest.prototype.send = function () { if (this.__pu && this.__pu.origin === api && this.__ph.get('authorization')) again(this.__ph); return xsend.apply(this, arguments); };
})();`;

/**
 * The signed-in probes: reads a hiring manager's page must not make (the Roles list, offers, a candidate's record, the HR count, the
 * candidates list with another filter, a feedback-due read with a query) and one write of each kind.
 */
export const SIGNED: ReadonlyArray<readonly [string, string, string, unknown?]> = [
  ['the Roles list', 'GET', '/v1/roles'],
  ['the offers list', 'GET', '/v1/offers'],
  ['a candidate\'s record', 'GET', `/v1/candidates/${R.id}`],
  ['the HR waiting documents count', 'GET', '/v1/verifications?waiting=true'],
  ['the candidates list without mine', 'GET', '/v1/candidates?limit=100'],
  ['the candidates list with a search', 'GET', '/v1/candidates?mine=true&search=zanele&limit=100'],
  ['the feedback-due list with a query', 'GET', '/v1/feedback-due?limit=5'],
  ['a vote (POST)', 'POST', `/v1/candidates/${R.id}/interviews/${BOOKED.id}/votes`, { scores: {}, rating: 'STRONG_NO' }],
  ['a stage move (PUT)', 'PUT', `/v1/candidates/${R.id}/stage`, { to: 'OFFER', reason: 'probe' }],
  ['a Not hired (POST)', 'POST', `/v1/candidates/${R.id}/not-hired`, { reason: 'NOT_RIGHT_EXPERIENCE' }],
];
