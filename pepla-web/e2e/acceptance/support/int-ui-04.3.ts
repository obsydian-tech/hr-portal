import type { Browser, Locator, Route } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HELP_TODAY } from '../../support/help';
import { settleFonts } from './fonts';
import { WEB, projectUse, type Box, type Width } from './journey-harness';
import { answerDefaultCompany } from './nh-388/titles';

/**
 * INT-UI-04.3 · Help pictures: the guest page before the interview (Jira NH-319).
 *
 * What the card says the fixture holds and the page shows, the reference
 * picture built from it, and the recorder script that watches the journey's
 * page. Nothing here calls an AI service or any AWS service.
 */

const APP = process.env['E2E_BASE_URL'] ?? 'http://localhost:4310'; // acceptance playwright.config.ts

/** The talent-flow API address of the no-backend build (src/environments/environment.ts). */
export const TALENT_API = (() => {
  const env = readFileSync(join(WEB, 'src', 'environments', 'environment.ts'), 'utf8');
  return /talentFlowApiUrl:\s*'([^']+)'/.exec(env)?.[1] ?? 'https://talent-flow-api.invalid';
})();
/** The employees API address of the no-backend build, for the "nothing else leaves" probes. */
export const EMPLOYEES_API = (() => {
  const env = readFileSync(join(WEB, 'src', 'environments', 'environment.ts'), 'utf8');
  return /employeesApiUrl:\s*'([^']+)'/.exec(env)?.[1] ?? 'https://employees-api.invalid';
})();

/**
 * The card's "Data" table: HELP_GUEST_LINK in e2e/fixtures/help-company.ts must be exactly this.
 * Criteria are the server's default list (lambda/shared/recruitment-settings.mjs SCORING_WEIGHTS);
 * AC-5 checks that too.
 */
export const CARD = {
  token: 'sunbird-guest-link',
  answer: {
    candidate_first: 'Zanele',
    candidate_last: 'Khumalo',
    role_title: 'Shop assistant',
    interview_type: 'BEHAVIORAL',
    interview_at: '2026-03-03T08:00:00Z',
    criteria: [
      { key: 'technical', label: 'Technical' },
      { key: 'communication', label: 'Communication' },
      { key: 'culturalFit', label: 'Cultural fit' },
      { key: 'problemSolving', label: 'Problem solving' },
    ],
    expires_at: '2026-03-09T07:00:00Z',
    open: false,
  },
} as const;

/** What the page then shows: the app's own words (REC-UI-03) and W-12 (Iggie, 25 Nov 19:42 SAST). */
export const SHOWS = {
  heading: 'Interview feedback for Zanele Khumalo',
  line: 'Shop assistant · Behavioral interview on 3 Mar 2026',
  expires: 'This link expires 9 Mar 2026.',
  w12: 'You can give feedback from 10:00 on 3 Mar 2026, when the interview starts. Open this link again then.',
} as const;

/** The one picture per width (spec "The journey"). */
export const FOLDER = 'guest-before-interview';
export const PICTURE = '01-before-the-interview';

/**
 * Every export of e2e/fixtures/help-company.ts before this card (develop be70665), as the sha256 of its
 * JSON (a function's JSON is that of what it returns). AC-5: each stays exactly as it is.
 */
export const LOCKED_EXPORTS: Readonly<Record<string, string>> = {
  HELP_COMPANY: '0ed164b43b2a02befaa6b63f24f54226d808b662cc63ed91ebb18fafa920b99f',
  HELP_DOCUMENT_DECIDED_AT: '72e735597d5625155c4e2632a6b0c0cfe5005460203be0c03a6328a97644f719',
  HELP_DOCUMENT_PAGES: 'c932bd66866b6dd0a448b22d7782748efc0eaf1bfb712e0dcbf34447241c2449',
  HELP_DOCUMENT_REASON: 'f3c8599f89b1e325a585c5f8c3176d4b85d074cd82169e8ae0ff483bcad0ef0d',
  HELP_HR_PARTNERS: '7b439d2b2d6d85abfca8799f80b935bd1534096e0450dd86e0655f5bed0e4207',
  HELP_INVITE: 'a4db2ccf2689b0f5cbbf604b390b4e59d958239771f6487f41c128bf739c4d1e',
  HELP_JOHAN_DETAIL: 'c027b73732537aebf0d2ef0b80156dca3ab5baf0303c3a4d56e902fe23ea7621',
  HELP_MADE_UP_ID_NUMBERS: 'aaadadc1a355c14e92a8244e9739a0b4d9631beef7ae7213a5ba3a610603a724',
  HELP_NEW_EMPLOYEES: '54eb0a5e632e7a9760577f3cbc9f7f7e337af35020545fa3125f6dbf592b4603',
  HELP_NEW_EMPLOYEE_STEPS: 'beaa5d80ee8ea579eea199352db254fcd72d56ea1f076ac5ed0a928191558801',
  HELP_PEOPLE: '23c296ab4d632e3606b93c1841666e86dabc398a266a59a38f4e2bea126a4bf3',
  HELP_REGISTERED: '9729508f4455f24035dedf5ef62601e3fa1da19d117012bd7ab621c65e9874e0',
  HELP_WAITING_DOCUMENTS: '76b0ac76d489704ac62c7c6275c8d98ce6c0f4240b4689d5967e495694662dc6',
  helpNewEmployeeForm: '4fe2cd8fe9ed01a56ce7ac724a1a94b07b668c9936c1fd3b6f6d57a50291e272',
  helpThandiDetail: 'c8b02f7bf9e5dd3006b84b7a6089d3c61ae77b8e60948c48c7b7d9d5aee74b6b',
};

// ---------------------------------------------------------------- the watcher, inside the recorder

/**
 * More recorder script (journey-harness FrontMode 'record', `extra`). It sends:
 * - call {"m","u","auth","body"} for every request the page itself makes (fetch and XHR), `auth` when it
 *   carries an Authorization header of any kind;
 * - answer {"m","u","status","body"} for every answer from the talent-flow API;
 * - scroll "x,y,sx,sy" when the window (x,y) or the sign-in frame (pp-sign-in-page: sx,sy) moves;
 * - wide "<scrollWidth>,<width>" once, if the page or the frame is ever wider than the window;
 * - form "<what>" once for each form part ever on the page (form, slider, radio, text area, text box,
 *   "Submit feedback", "Decision", "Notes");
 * - heading "<h1>" each time the page's heading changes.
 * Every 40 ms, from the first script on the page to the last.
 */
export function watcher(talentApi: string): string {
  return `
  const api = ${JSON.stringify(talentApi)};
  const isBeacon = (u) => String(u).includes('/__journey/event');
  const say = (type, o) => send(type, JSON.stringify(o));

  const realFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    const u = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (isBeacon(u)) return realFetch(input, init);
    let auth = false;
    try {
      const h = new Headers((init && init.headers) || (input instanceof Request ? input.headers : undefined));
      auth = h.has('authorization');
    } catch (e) {}
    const m = ((init && init.method) || (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const full = new URL(u, location.href).href;
    say('call', { m, u: full, auth, body: init && typeof init.body === 'string' ? init.body : '' });
    const answer = realFetch(input, init);
    if (full.startsWith(api)) answer.then((r) => r.clone().text().then((body) => say('answer', { m, u: full, status: r.status, body }))).catch(() => {});
    return answer;
  };
  const open = XMLHttpRequest.prototype.open;
  const setHeader = XMLHttpRequest.prototype.setRequestHeader;
  const xsend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (m, u) { this.__m = String(m).toUpperCase(); this.__u = new URL(u, location.href).href; this.__auth = false; return open.apply(this, arguments); };
  XMLHttpRequest.prototype.setRequestHeader = function (k, v) { if (String(k).toLowerCase() === 'authorization') this.__auth = true; return setHeader.apply(this, arguments); };
  XMLHttpRequest.prototype.send = function (body) {
    const x = this;
    if (!isBeacon(x.__u)) {
      say('call', { m: x.__m, u: x.__u, auth: x.__auth, body: typeof body === 'string' ? body : '' });
      if (String(x.__u).startsWith(api)) x.addEventListener('loadend', () => say('answer', { m: x.__m, u: x.__u, status: x.status, body: typeof x.responseText === 'string' ? x.responseText : '' }));
    }
    return xsend.apply(this, arguments);
  };

  let lastScroll = '';
  let lastHeading = null;
  let wide = false;
  const seen = new Set();
  const parts = [
    ['form', 'form'], ['slider', 'input[type=range], [role=slider], pp-slider'], ['radio', 'input[type=radio], [role=radio], pp-radio-group'],
    ['text area', 'textarea'], ['text box', 'input:not([type=hidden])'],
  ];
  setInterval(() => {
    if (!document.body) return;
    const frame = document.querySelector('pp-sign-in-page');
    const at = [window.scrollX, window.scrollY, frame ? frame.scrollLeft : 0, frame ? frame.scrollTop : 0].map(Math.round).join(',');
    if (at !== lastScroll) { lastScroll = at; send('scroll', at); }
    const page = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth);
    const inner = frame ? frame.scrollWidth - frame.clientWidth : 0;
    if (!wide && (page > window.innerWidth + 1 || inner > 1)) { wide = true; send('wide', page + ',' + window.innerWidth + ',' + inner); }
    for (const [name, sel] of parts) if (!seen.has(name) && document.querySelector(sel)) { seen.add(name); send('form', name); }
    for (const b of document.querySelectorAll('button')) if (!seen.has('submit') && /Submit feedback/.test(b.textContent || '')) { seen.add('submit'); send('form', 'Submit feedback'); }
    const text = document.body.innerText || '';
    for (const w of ['Decision', 'Notes']) if (!seen.has(w) && new RegExp('(^|\\\\n)\\\\s*' + w + '\\\\b').test(text)) { seen.add(w); send('form', w); }
    const h1 = document.querySelector('h1');
    const heading = h1 ? h1.textContent.trim() : '';
    if (heading !== lastHeading) { lastHeading = heading; send('heading', heading); }
  }, 40);`;
}

export type Call = { m: string; u: string; auth: boolean; body: string };
export type Answer = { m: string; u: string; status: number; body: string };

// ---------------------------------------------------------------- the reference picture

export type GuestReference = {
  width: Width;
  cssWidth: number;
  picture: Buffer;
  /** Where the card's parts sit, in CSS pixels. */
  regions: Record<'logo' | 'heading' | 'line' | 'expires' | 'w12', Box>;
  /** AC-6 facts, measured on the reference page. */
  layout: {
    viewport: { width: number; height: number };
    headingTop: number;
    /** The box of W-12's last word ("then."). */
    lastWord: Box;
    w12Box: Box;
    logoTop: number;
    /** The visible part of the sign-in frame (pp-sign-in-page). */
    frame: Box;
    pageWidth: number;
    frameOverflowX: number;
  };
};

const textBox = async (loc: Locator): Promise<Box> => {
  const text = await loc.evaluate((el) => {
    const r = document.createRange();
    r.selectNodeContents(el);
    const b = r.getBoundingClientRect();
    return { x: b.x, y: b.y, width: b.width, height: b.height };
  });
  return text.width > 0 && text.height > 0 ? text : (await loc.boundingBox())!;
};

/**
 * The before-the-interview picture as it should look, taken here with the same
 * settings as the journeys (size, scale, clock, locale, time zone), from the
 * card's data (CARD, not the fixture under test), and checked against the card
 * before it is used: the heading, the line, the expiry line and W-12 word for
 * word, and no form part. Fonts settled as in HELP-02.3.
 */
export async function guestReference(browser: Browser, width: Width): Promise<GuestReference> {
  const use = projectUse(width);
  const context = await browser.newContext({ ...use, baseURL: APP });
  await answerDefaultCompany(context); // NH-388 (MT-02): the frame shows the company's name, as in the journey
  try {
    const cors = { 'access-control-allow-origin': '*', 'content-type': 'application/json' };
    const path = `/v1/scoring-links/${CARD.token}`;
    await context.route(
      (url) => url.origin === new URL(TALENT_API).origin,
      (route: Route) => {
        const req = route.request();
        if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { ...cors, 'access-control-allow-methods': 'GET, OPTIONS' } });
        if (req.method() === 'GET' && new URL(req.url()).pathname === path) return route.fulfill({ status: 200, headers: cors, body: JSON.stringify(CARD.answer) });
        return route.fulfill({ status: 404, headers: cors, body: '{}' });
      },
    );
    await context.route((url) => /\/v1\/company\/modules$/.test(url.pathname), (r) => r.fulfill({ status: 200, headers: cors, body: JSON.stringify({ modules: ['onboarding'] }) }));
    const page = await context.newPage();
    await page.clock.setFixedTime(HELP_TODAY);
    await page.goto(`/score#token=${CARD.token}`);

    const heading = page.getByRole('heading', { level: 1, name: SHOWS.heading, exact: true });
    const line = page.locator('.pp-sign-in__company');
    const expires = page.getByText(SHOWS.expires, { exact: true });
    const w12 = page.locator('pp-section-message');
    const logo = page.locator('pp-logo');
    await heading.waitFor({ state: 'visible' });
    await expires.waitFor({ state: 'visible' });
    await w12.waitFor({ state: 'visible' });
    if ((await line.innerText()).trim() !== SHOWS.line) throw new Error(`reference: the line reads "${await line.innerText()}"`);
    if ((await w12.innerText()).replace(/\s+/g, ' ').trim() !== SHOWS.w12) throw new Error(`reference: W-12 reads "${await w12.innerText()}"`);
    const formParts = await page.locator('form, input, textarea, [role=slider], [role=radio], pp-slider, pp-radio-group').count();
    if (formParts > 0 || (await page.getByRole('button', { name: 'Submit feedback' }).count()) > 0) throw new Error('reference: the page shows a form');

    await page.waitForLoadState('networkidle');
    await settleFonts(page);
    const layout = await page.evaluate(() => {
      const h1 = document.querySelector('h1')!.getBoundingClientRect();
      const msg = document.querySelector('pp-section-message')!;
      const box = (r: DOMRect) => ({ x: r.x, y: r.y, width: r.width, height: r.height });
      // The last text node of W-12, and its last word.
      const walk = document.createTreeWalker(msg, NodeFilter.SHOW_TEXT);
      let last: Text | null = null;
      for (let n = walk.nextNode(); n; n = walk.nextNode()) if (n.textContent?.trim()) last = n as Text;
      const t = last!.textContent!;
      const end = t.trimEnd().length;
      const range = document.createRange();
      range.setStart(last!, t.trimEnd().lastIndexOf(' ') + 1);
      range.setEnd(last!, end);
      const frame = document.querySelector('pp-sign-in-page')!;
      return {
        viewport: { width: window.innerWidth, height: window.innerHeight },
        headingTop: h1.top,
        lastWordText: range.toString(),
        lastWord: box(range.getBoundingClientRect()),
        w12Box: box(msg.getBoundingClientRect()),
        logoTop: document.querySelector('pp-logo')!.getBoundingClientRect().top,
        frame: box(frame.getBoundingClientRect()),
        pageWidth: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
        frameOverflowX: frame.scrollWidth - frame.clientWidth,
      };
    });
    if (layout.lastWordText !== 'then.') throw new Error(`reference: W-12's last word is "${layout.lastWordText}"`);
    const regions = { logo: await textBox(logo), heading: await textBox(heading), line: await textBox(line), expires: await textBox(expires), w12: await textBox(w12) };
    const picture = await page.screenshot({ animations: 'disabled', caret: 'hide' });
    const { lastWordText: _, ...rest } = layout;
    return { width, cssWidth: use.viewport.width, picture, regions, layout: rest };
  } finally {
    await context.close();
  }
}
