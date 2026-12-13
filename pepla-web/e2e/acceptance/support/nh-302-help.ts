import type { Browser, Locator, Route } from '@playwright/test';
import { HELP_TODAY } from '../../support/help';
import { settleFonts } from './fonts';
import { CARD as GUEST_CARD, TALENT_API, watcher as guestWatcher } from './int-ui-04.3';
import { projectUse, type Box, type Width } from './journey-harness';
import { answerDefaultCompany } from './nh-388/titles';

/**
 * NH-302 step B · Help pictures: a guest gives feedback (Jira NH-358; lock name nh-302-help, D-302.15).
 *
 * What the card says the fixture holds and the page shows, the reference pictures built from it, and the
 * recorder script that watches the journey's page. Nothing here calls an AI service or any AWS service.
 */

const APP = process.env['E2E_BASE_URL'] ?? 'http://localhost:4310'; // acceptance playwright.config.ts

export { TALENT_API };
export { EMPLOYEES_API } from './int-ui-04.3';

/** The card's folder and its two pictures per width (spec step B), no video. */
export const FOLDER = 'guest-gives-feedback';
export const PICTURES = ['01-the-form', '02-thank-you'] as const;

/**
 * HELP_GUEST_FEEDBACK in e2e/fixtures/help-company.ts must be exactly this (T-1 to T-4 in cards/nh-302-help.md).
 * - token: the guest's link of the guest-link pictures (HELP_GUEST_LINK), opened again once the interview has started.
 * - at: the page clock, the time the guest's vote was saved in the panel scores pictures (NH-295 VOTES, the GUEST# vote).
 * - answer: the link read once the interview is on: HELP_GUEST_LINK's answer with open true (rec07.mjs read()).
 * - form: what the guest chooses, in the page's own words: the vote's score per criterion, in the criteria's order, and the Decision.
 * - body: the vote the page sends (score.page.ts send()): the scores and the rating, no comment (Notes empty, D-302.5).
 * - saved: the server's answer to a saved vote (lambda/submitVoteByToken/rec07.mjs vote()).
 */
export const CARD = {
  token: 'sunbird-guest-link',
  at: '2026-03-03T10:15:00.000Z',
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
    open: true,
  },
  form: {
    scores: [
      { label: 'Technical', value: 5 },
      { label: 'Communication', value: 4 },
      { label: 'Cultural fit', value: 5 },
      { label: 'Problem solving', value: 4 },
    ],
    decision: 'Strong yes',
  },
  body: { scores: { technical: 5, communication: 4, culturalFit: 5, problemSolving: 4 }, rating: 'STRONG_YES' },
  saved: { saved: true },
} as const;

/** What the page then shows, all of it the app's own words (REC-UI-03); nothing new. */
export const SHOWS = {
  heading: 'Interview feedback for Zanele Khumalo',
  line: 'Shop assistant · Behavioral interview on 3 Mar 2026',
  expires: 'This link expires 9 Mar 2026.',
  scores: ['5 out of 5, excellent', '4 out of 5, strong', '5 out of 5, excellent', '4 out of 5, strong'],
  decision: 'Strong yes',
  // child lock nh-302-help.1 (NH-360): Iggie's guest line, 9 Dec 2026. A guest's feedback is saved without a name.
  thanks: 'Thank you. Your feedback is saved with the time.',
} as const;

/** Never on the page, at any moment of the journey. */
export const NEVER = [
  'Your change could not be saved. Try again.',
  'You can give feedback once the interview has started.',
  'Interview feedback could not be loaded.',
  'This link could not be found.',
  'Try again',
  'undefined',
  'NaN',
] as const;

/**
 * Every export of e2e/fixtures/help-company.ts before this card (develop 0be28c3), as the sha256 of its JSON
 * (a function's JSON is that of what it returns, called with no argument). AC-5: each stays exactly as it is.
 */
export const LOCKED_EXPORTS: Readonly<Record<string, string>> = {
  HELP_CANCEL_ACTION: 'a3e4a346d4b65e0344f6f20baf848d5ccb1e393eb4cdb9ee2acdfb8d1ab00a01',
  HELP_CANCEL_FORM: '3f1c2026029747b30c30d5b53465de994f94387adb081c0e6ebb41ad6ae5db45',
  HELP_COMPANY: '0ed164b43b2a02befaa6b63f24f54226d808b662cc63ed91ebb18fafa920b99f',
  HELP_DOCUMENT_DECIDED_AT: '72e735597d5625155c4e2632a6b0c0cfe5005460203be0c03a6328a97644f719',
  HELP_DOCUMENT_PAGES: 'c932bd66866b6dd0a448b22d7782748efc0eaf1bfb712e0dcbf34447241c2449',
  HELP_DOCUMENT_REASON: 'f3c8599f89b1e325a585c5f8c3176d4b85d074cd82169e8ae0ff483bcad0ef0d',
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

// ---------------------------------------------------------------- the watcher, inside the recorder

/**
 * The INT-UI-04.3 watcher (every request the page makes, with whether it carries an Authorization header; every answer of the
 * talent-flow API; scrolls of the window and of the sign-in frame as "x,y,sx,sy"; the page ever wider than the window; each heading),
 * and more:
 * - now "<ISO time>" once, the page clock when the page's first script runs (sent once the page has a body);
 * - never "<words>" once for each line of NEVER ever on the page (the danger lines, the failed and refused states, Try again, undefined, NaN);
 * - thanks "<words>" each time the thank-you line appears;
 * - notes "<length>" each time the Notes box's length changes from 0.
 * Every 40 ms, from the first script on the page to the last.
 */
export function watcher(): string {
  return `${guestWatcher(TALENT_API)}
  const never = ${JSON.stringify(NEVER)};
  const thanks = ${JSON.stringify(SHOWS.thanks)};
  const told = new Set();
  let thanked = false;
  let notesLength = 0;
  // The clock is read at the first script; it is sent once the page has its width (a phone page is wider before its viewport is read).
  const startedAt = new Date().toISOString();
  let clockSent = false;
  setInterval(() => {
    if (!document.body) return;
    if (!clockSent) { clockSent = true; send('now', startedAt); }
    const text = document.body.innerText || '';
    for (const w of never) if (!told.has(w) && text.includes(w)) { told.add(w); send('never', w); }
    for (const b of document.querySelectorAll('button')) if (!told.has('Try again') && (b.textContent || '').trim() === 'Try again') { told.add('Try again'); send('never', 'Try again'); }
    const has = text.includes(thanks);
    if (has && !thanked) send('thanks', thanks);
    thanked = has;
    const t = document.querySelector('textarea');
    const n = t ? t.value.length : 0;
    if (n !== notesLength) { notesLength = n; send('notes', String(n)); }
  }, 40);`;
}

// ---------------------------------------------------------------- the reference pictures

export type FormParts = 'heading' | 'line' | 'expires' | 'score1' | 'score2' | 'score3' | 'score4' | 'decision' | 'notes' | 'submit';
export type ThanksParts = 'logo' | 'heading' | 'line' | 'thanks';

export type FeedbackReference = {
  width: Width;
  cssWidth: number;
  form: {
    picture: Buffer;
    /** Where the card's parts sit, in CSS pixels, in the picture. */
    regions: Partial<Record<FormParts, Box>>;
    /** The parts that must be wholly in the picture at this width (T-5). */
    inPicture: readonly FormParts[];
    /** The sign-in frame's scroll at the picture ("0,0,0,<frame top>", as the watcher sends it). */
    scroll: string;
    layout: { viewport: { width: number; height: number }; boxes: Record<FormParts, Box>; pageWidth: number; frameOverflowX: number };
  };
  thanks: { picture: Buffer; regions: Record<ThanksParts, Box> };
  /** The vote the reference page sent when Submit feedback was pressed. */
  sent: unknown[];
};

/** T-5: the desktop picture is the top of the form, the phone picture its end. */
export const IN_PICTURE: Record<Width, readonly FormParts[]> = {
  desktop: ['heading', 'line', 'expires', 'score1', 'score2', 'score3', 'score4', 'decision'],
  phone: ['score4', 'decision', 'notes', 'submit'],
};

const box = async (loc: Locator): Promise<Box> => {
  const b = await loc.evaluate((el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; });
  return b;
};

/**
 * The two pictures as they should look, taken here with the same settings as the journeys (size, scale, locale, time zone) and the
 * card's clock, from the card's data (CARD, not the fixture under test), and checked against the card before they are used: the
 * heading, the line, the expiry line, each score's words, the Decision chosen, Notes empty, Submit feedback on, no danger line; then,
 * after Submit feedback, the thank-you line, no form, and the vote sent. Fonts settled as in HELP-02.3.
 */
export async function feedbackReference(browser: Browser, width: Width): Promise<FeedbackReference> {
  const use = projectUse(width);
  const context = await browser.newContext({ ...use, baseURL: APP });
  await answerDefaultCompany(context); // NH-388 (MT-02): the frame shows the company's name, as in the journey
  const sent: unknown[] = [];
  try {
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST, OPTIONS' };
    const json = { ...cors, 'content-type': 'application/json' };
    const path = `/v1/scoring-links/${CARD.token}`;
    await context.route(
      (url) => url.origin === new URL(TALENT_API).origin,
      (route: Route) => {
        const req = route.request();
        const at = new URL(req.url()).pathname;
        if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
        if (req.method() === 'GET' && at === path) return route.fulfill({ status: 200, headers: json, body: JSON.stringify(CARD.answer) });
        if (req.method() === 'POST' && at === path) { sent.push(req.postDataJSON()); return route.fulfill({ status: 200, headers: json, body: JSON.stringify(CARD.saved) }); }
        return route.fulfill({ status: 404, headers: json, body: '{}' });
      },
    );
    await context.route((url) => /\/v1\/company\/modules$/.test(url.pathname), (r) => r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify({ modules: ['onboarding'] }) }));
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date(CARD.at));
    if (new Date(CARD.at).getTime() === HELP_TODAY.getTime()) throw new Error('reference: the card clock is help mode\'s');
    await page.goto(`/score#token=${CARD.token}`);

    const heading = page.getByRole('heading', { level: 1, name: SHOWS.heading, exact: true });
    const line = page.locator('.pp-sign-in__company');
    const expires = page.getByText(SHOWS.expires, { exact: true });
    await heading.waitFor({ state: 'visible' });
    await expires.waitFor({ state: 'visible' });
    if ((await line.innerText()).trim() !== SHOWS.line) throw new Error(`reference: the line reads "${await line.innerText()}"`);

    const sliders = page.getByRole('slider');
    if ((await sliders.count()) !== CARD.form.scores.length) throw new Error('reference: not one slider per criterion');
    for (const s of CARD.form.scores) await page.getByRole('slider', { name: s.label, exact: true }).fill(String(s.value));
    await page.getByRole('radio', { name: new RegExp(`^${CARD.form.decision}\\b`) }).check({ force: true });
    const fields = page.locator('pp-slider');
    const shown = await fields.evaluateAll((els) => els.map((el) => (el.querySelector('output')?.textContent ?? '').trim()));
    if (JSON.stringify(shown) !== JSON.stringify(SHOWS.scores)) throw new Error(`reference: the scores read ${JSON.stringify(shown)}`);
    const chosen = await page.getByRole('radio', { checked: true }).count();
    const decided = await page.getByRole('radio', { checked: true, name: new RegExp(`^${SHOWS.decision}\\b`) }).count();
    if (chosen !== 1 || decided !== 1) throw new Error(`reference: ${chosen} Decisions chosen, ${decided} of them "${SHOWS.decision}"`);
    const notes = page.locator('textarea');
    if ((await notes.inputValue()) !== '') throw new Error('reference: Notes is not empty');
    const submit = page.getByRole('button', { name: 'Submit feedback' });
    if (!(await submit.isEnabled())) throw new Error('reference: Submit feedback is off');
    const text = await page.locator('body').innerText();
    const seen = NEVER.filter((w) => text.includes(w));
    if (seen.length) throw new Error(`reference: the page shows ${JSON.stringify(seen)}`);

    // T-5: the frame at its top on desktop, at its end on the phone.
    const frame = page.locator('pp-sign-in-page');
    const end = width === 'phone';
    await frame.evaluate((f, e) => f.scrollTo({ top: e ? f.scrollHeight : 0, behavior: 'instant' }), end);
    await page.waitForLoadState('networkidle');
    await settleFonts(page);
    const frameTop = await frame.evaluate((f) => Math.round(f.scrollTop));
    if (end && frameTop === 0) throw new Error('reference: the phone form does not scroll; T-5 needs a new look');
    const parts: Record<FormParts, Locator> = {
      heading, line, expires,
      score1: fields.nth(0), score2: fields.nth(1), score3: fields.nth(2), score4: fields.nth(3),
      decision: page.locator('pp-field').filter({ has: page.locator('pp-radio-group') }),
      notes: page.locator('pp-field').filter({ has: notes }),
      submit,
    };
    const boxes = {} as Record<FormParts, Box>;
    for (const [k, l] of Object.entries(parts) as [FormParts, Locator][]) boxes[k] = await box(l);
    const viewport = use.viewport;
    const inside = (b: Box) => b.y >= 0 && b.x >= 0 && b.y + b.height <= viewport.height + 0.5 && b.x + b.width <= viewport.width + 0.5;
    const missing = IN_PICTURE[width].filter((k) => !inside(boxes[k]));
    if (missing.length) throw new Error(`reference: ${missing.join(', ')} not wholly in the ${width} picture`);
    const regions: Partial<Record<FormParts, Box>> = {};
    for (const k of IN_PICTURE[width]) regions[k] = boxes[k];
    const { pageWidth, frameOverflowX } = await frame.evaluate((f) => ({ pageWidth: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), frameOverflowX: f.scrollWidth - f.clientWidth }));
    const formPicture = await page.screenshot({ animations: 'disabled', caret: 'hide' });

    await submit.click();
    const thanks = page.getByText(SHOWS.thanks, { exact: true });
    await thanks.waitFor({ state: 'visible' });
    if ((await page.getByRole('slider').count()) > 0 || (await notes.count()) > 0) throw new Error('reference: the thank-you still shows the form');
    if (JSON.stringify(sent) !== JSON.stringify([CARD.body])) throw new Error(`reference: the page sent ${JSON.stringify(sent)}`);
    await page.waitForLoadState('networkidle');
    await settleFonts(page);
    const thanksRegions = { logo: await box(page.locator('pp-logo')), heading: await box(heading), line: await box(line), thanks: await box(thanks) };
    const thanksPicture = await page.screenshot({ animations: 'disabled', caret: 'hide' });
    return {
      width,
      cssWidth: viewport.width,
      form: { picture: formPicture, regions, inPicture: IN_PICTURE[width], scroll: `0,0,0,${frameTop}`, layout: { viewport, boxes, pageWidth, frameOverflowX } },
      thanks: { picture: thanksPicture, regions: thanksRegions },
      sent,
    };
  } finally {
    await context.close();
  }
}

/** A request the page sends when it opens (an escape probe of AC-4): `fetch` with these options, its answer ignored. */
export const pageSends = (url: string, init: { method: string; body?: unknown }): string =>
  `fetch(${JSON.stringify(url)}, { method: ${JSON.stringify(init.method)}, headers: { 'content-type': 'application/json' }${init.body === undefined ? '' : `, body: ${JSON.stringify(JSON.stringify(init.body))}`} }).catch(() => {});`;

export { GUEST_CARD };
