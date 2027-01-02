import type { Browser, BrowserContext, Locator, Page, Route } from '@playwright/test';
import { deadlineOf } from '../../../src/app/core/deadline';
import { HELP_TODAY } from '../../support/help';
import { CognitoFake } from './cognito-fake';
import { settleFonts } from './fonts';
import { PHONE } from './help-02';
import { REASON, scrollAs, type Scroll } from './help-03';
import { projectUse, type Box, type Width } from './journey-harness';
import { NOTICE_2026_11_1, VERSION, filled } from './onb-05/notice';
import { dueLine } from './onb-10/words';
import { CARD as STEPS_CARD, HEADING as ONBOARDING_HEADING, LEFT, NAV_LABEL, STEP_LABELS, UPLOAD_BANK, UPLOAD_ID, describe } from './onb-19/words';
import { DEFAULT_COMPANY, answerDefaultCompany } from './nh-388/titles';
import { staticFonts } from './help-05.5/static-fonts'; // child lock help-05.5

/**
 * HELP-05 · Help pictures: the new employee gets ready (Jira NH-178).
 *
 * What the card says the seven pictures show, the reference pictures built from it with the app's own
 * pages, and the recorder script that watches the journey's page.
 * Spec: /mnt/project-files/onboarding-cards/specs/HELP-05.md (2 Dec 2026).
 * Nothing here calls an AI service or any AWS service.
 */

const APP = process.env['E2E_BASE_URL'] ?? 'http://localhost:4310'; // acceptance playwright.config.ts

// ---------------------------------------------------------------- the card's tables

/** The help clock's day in South Africa (HELP_TODAY, 2 Mar 2026 09:00). */
export const TODAY = '2026-03-02';

/** "Data" in the card. Typed here from the card, not taken from the builder's fixture exports. */
export const CARD = {
  company: 'Sunbird Bakery (Pty) Ltd',
  person: { first: 'Thandi', last: 'Mahlangu', email: 'thandi@example.com', department: 'Operations', start: '2026-03-16', startWords: '16 Mar 2026' },
  partner: 'Pieter van Wyk',
  documentsDue: '2026-03-09',
  consentAt: '2026-03-02T09:00:00+02:00',
  /** HELP-03's reason, locked there. */
  reason: REASON,
  /** The one file name a picture shows (AC-3, 05). */
  idFile: 'thandi-id.pdf',
  uploadHost: 'sunbird-uploads.example.com',
  uploaded: { id: '2026-03-02T09:01:00+02:00', bank: '2026-03-02T09:02:00+02:00' },
  returnedAt: '2026-03-02T09:05:00+02:00',
} as const;

/** The words the pictures show, from the app's own deadline code and the locked ONB-10, ONB-19 and ONB-05 words. */
export const WORDS = (() => {
  const due = deadlineOf(CARD.documentsDue, TODAY);
  if (!due) throw new Error('help-05: the card\'s due date is not a date');
  return {
    setPassword: 'Set your password',
    companyLine: `${CARD.company} · Starts ${CARD.person.startWords}`,
    notice: filled(NOTICE_2026_11_1, CARD.company),
    tick: 'I have read and agree to the declaration above',
    consentRecord: `You agreed to the privacy notice (version ${VERSION}).`,
    checklist: 'Upload your documents',
    idName: 'National ID',
    bankName: 'Bank account confirmation letter',
    required: 'Required',
    notUploaded: 'Not uploaded yet',
    withHr: 'With HR',
    needsNewCopy: LEFT.needsNewCopy,
    uploadNewLetter: 'Upload a new letter',
    returned: `Returned by ${CARD.partner}, 2 Mar`,
    uploadedOn: 'Uploaded 2 Mar 2026',
    chip: due.words,
    dueLine: dueLine(due.dateText),
    fileButton: 'Take a photo or choose a file',
    back: 'Back to your documents',
    uploadId: UPLOAD_ID,
    uploadBank: UPLOAD_BANK,
    nav: NAV_LABEL,
    onboarding: ONBOARDING_HEADING,
    describe: describe('DOCUMENTS'),
    left: LEFT.bank,
    stepsCard: STEPS_CARD,
    steps: STEP_LABELS,
  };
})();

export const PICTURES = ['01-set-password', '02-privacy-notice', '03-checklist', '04-upload', '05-with-hr', '06-sent-back', '07-four-steps'] as const;

/** The heading each picture is about (AC-8). */
export const PICTURE_HEADINGS = [
  WORDS.setPassword,
  WORDS.notice.title,
  WORDS.checklist,
  WORDS.idName,
  WORDS.idName,
  WORDS.checklist,
  WORDS.onboarding,
] as const;

/** The page's address at each picture. */
export const PICTURE_PATHS = ['/set-password', '/start', '/start', '/start/documents/national-id', '/start/documents/national-id', '/start', '/start/onboarding'] as const;

// ---------------------------------------------------------------- the watcher, inside the recorder

/**
 * More recorder script (journey-harness FrontMode 'record', `extra`). It sends:
 * - scroll "x,y,mx,my" when the window (x,y) or the app's main area (#main: mx,my) moves (every 40 ms);
 * - shot "x,y,mx,my" when the help caption is taken down, which help.shot does right before a picture, and right
 *   after it facts (ShotFacts) about the page at that moment;
 * - click "<name>" for a click on a label, a checkbox or a file field (the recorder itself sees only buttons and links);
 * - typed "<value>" once: what was typed in a password field (made-up sample data), to check it never shows;
 * - text "email:<address>", "phone:<number>", "digits:<run>" when the page text or a field's value shows one, "hidden" and "password" when the page shows them;
 * - call {"m","u","auth","authAny","body","size","type"} for every request the page itself makes (fetch and XHR);
 * - answer {"m","u","status","body"} for every answer from the employees API.
 */
export function watcher(employeesApi: string): string {
  return `
  const api = ${JSON.stringify(employeesApi)};
  const phone = new RegExp(${JSON.stringify(PHONE.source)}, 'g');
  const isBeacon = (u) => String(u).includes('/__journey/event');
  const bearer = (v) => /^Bearer \\S+$/.test(String(v || ''));
  const say = (type, o) => send(type, JSON.stringify(o));
  const bodyOf = (b) => typeof b === 'string' ? { body: b, size: b.length, type: '' } : b instanceof Blob ? { body: '', size: b.size, type: b.type } : { body: '', size: -1, type: '' };

  const realFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    const u = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (isBeacon(u)) return realFetch(input, init);
    let auth = false, authAny = false, ctype = '';
    try {
      const h = new Headers((init && init.headers) || (input instanceof Request ? input.headers : undefined));
      auth = bearer(h.get('authorization'));
      authAny = h.has('authorization');
      ctype = h.get('content-type') || '';
    } catch (e) {}
    const m = ((init && init.method) || (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const full = new URL(u, location.href).href;
    const b = bodyOf(init && init.body);
    say('call', { m, u: full, auth, authAny, body: b.body, size: b.size, type: ctype || b.type });
    const answer = realFetch(input, init);
    if (full.startsWith(api)) answer.then((r) => r.clone().text().then((body) => say('answer', { m, u: full, status: r.status, body }))).catch(() => {});
    return answer;
  };
  const open = XMLHttpRequest.prototype.open;
  const setHeader = XMLHttpRequest.prototype.setRequestHeader;
  const xsend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (m, u) { this.__m = String(m).toUpperCase(); this.__u = new URL(u, location.href).href; this.__auth = false; this.__authAny = false; this.__type = ''; return open.apply(this, arguments); };
  XMLHttpRequest.prototype.setRequestHeader = function (k, v) {
    const key = String(k).toLowerCase();
    if (key === 'authorization') { this.__authAny = true; this.__auth = bearer(v); }
    if (key === 'content-type') this.__type = String(v);
    return setHeader.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function (body) {
    const x = this;
    if (!isBeacon(x.__u)) {
      const b = bodyOf(body);
      say('call', { m: x.__m, u: x.__u, auth: x.__auth, authAny: x.__authAny, body: b.body, size: b.size, type: x.__type || b.type });
      if (x.__u.startsWith(api)) x.addEventListener('loadend', () => say('answer', { m: x.__m, u: x.__u, status: x.status, body: typeof x.responseText === 'string' ? x.responseText : '' }));
    }
    return xsend.apply(this, arguments);
  };

  // Clicks the recorder does not see: a label (the file button, a checkbox's words), a checkbox or a file field.
  const words = (el) => {
    const c = el.cloneNode(true);
    c.querySelectorAll('[class*="description"]').forEach((d) => d.remove());
    return c.textContent || '';
  };
  let lastLabel = null;
  document.addEventListener('click', (e) => {
    const t = e.target instanceof Element ? e.target : null;
    if (!t || t.closest('button, a, [role=button]')) return;
    const label = t.closest('label');
    if (label) { lastLabel = { control: label.control, at: Date.now() }; send('click', words(label)); return; }
    if (t instanceof HTMLInputElement && (t.type === 'checkbox' || t.type === 'file')) {
      if (lastLabel && lastLabel.control === t && Date.now() - lastLabel.at < 1000) return;
      send('click', t.labels && t.labels[0] ? words(t.labels[0]) : (t.getAttribute('aria-label') || ''));
    }
  }, true);

  let typed = '';
  let typedSent = false;
  document.addEventListener('input', (e) => {
    const t = e.target;
    if (t instanceof HTMLInputElement && t.type === 'password') typed = t.value;
  }, true);

  const headings = () => {
    const bar = Math.max(0, ...[...document.querySelectorAll('[role=banner]')]
      .filter((b) => ['fixed', 'sticky'].includes(getComputedStyle(b).position))
      .map((b) => b.getBoundingClientRect().bottom));
    const out = {};
    for (const h of document.querySelectorAll('h1, h2, h3, h4, [role=heading]')) {
      const name = (h.textContent || '').replace(/\\s+/g, ' ').trim();
      const r = h.getBoundingClientRect();
      if (!name || r.height === 0 || name in out) continue;
      const hit = document.elementFromPoint(r.left + Math.min(8, r.width / 2), r.top + r.height / 2);
      const uncovered = r.top >= 0 && r.bottom <= window.innerHeight && !!hit && (h === hit || h.contains(hit));
      out[name] = { top: r.top, bottom: r.bottom, uncovered };
    }
    return { bar, list: out };
  };

  let lastScroll = '';
  let captionUp = false;
  const said = new Set();
  const once = (key, type, name) => { if (!said.has(key)) { said.add(key); send(type, name); } };
  setInterval(() => {
    const main = document.getElementById('main');
    const at = [window.scrollX, window.scrollY, main ? main.scrollLeft : 0, main ? main.scrollTop : 0].map(Math.round).join(',');
    if (at !== lastScroll) { lastScroll = at; send('scroll', at); }
    const c = document.getElementById('__help_caption');
    const up = !!c && c.style.display !== 'none';
    const text = document.body ? document.body.innerText : '';
    const squeezed = text.replace(/[ \\t\\u00a0-]/g, '');
    const values = [...document.querySelectorAll('input')].filter((i) => i.type !== 'password').map((i) => i.value).join('\\n');
    if (captionUp && !up) {
      send('shot', at);
      const h1 = document.querySelector('h1');
      const pw = document.querySelector('input[autocomplete="new-password"], input[type="password"]');
      say('facts', {
        path: location.pathname,
        heading: h1 ? h1.textContent.replace(/\\s+/g, ' ').trim() : '',
        headings: headings(),
        digits: ((squeezed + '\\n' + values.replace(/[ \\t\\u00a0-]/g, '')).match(/\\d{9,}/g) || []),
        phones: ((text + '\\n' + values).match(phone) || []),
        hidden: /\\bHidden\\b/.test(text),
        password: pw ? { type: pw.type, length: pw.value.length } : null,
        passwordShown: !!typed && (text.includes(typed) || values.includes(typed)),
      });
    }
    captionUp = up;
    if (typed && !typedSent && !document.querySelector('input[type="password"]')) { typedSent = true; send('typed', typed); }
    const all = text + '\\n' + values;
    for (const m of all.match(/[\\w.+-]+@[\\w-]+(\\.[\\w-]+)+/g) || []) once('e' + m, 'text', 'email:' + m);
    for (const m of all.match(phone) || []) once('p' + m, 'text', 'phone:' + m);
    for (const m of all.replace(/[ \\t\\u00a0-]/g, '').match(/\\d{9,}/g) || []) once('d' + m, 'text', 'digits:' + m);
    if (/\\bHidden\\b/.test(text)) once('hidden', 'text', 'hidden');
    if (typed && (text.includes(typed) || values.includes(typed))) once('pw', 'text', 'password');
  }, 40);`;
}

/** What the watcher's "facts" event says about the page at a picture. */
export type ShotFacts = {
  path: string;
  heading: string;
  headings: { bar: number; list: Record<string, { top: number; bottom: number; uncovered: boolean }> };
  digits: string[];
  phones: string[];
  hidden: boolean;
  password: { type: string; length: number } | null;
  passwordShown: boolean;
};
export type Call = { m: string; u: string; auth: boolean; authAny: boolean; body: string; size: number; type: string };
export type Answer = { m: string; u: string; status: number; body: string };

// ---------------------------------------------------------------- the employees API and the upload address, from the card

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST, OPTIONS' };
const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(body) });
const REFERENCE_TOKEN = 'reference-link';

type Stage = 'start' | 'sent-back';
type Doc = { type: string; required: boolean; state: string; files: Record<string, unknown>[] };

/** GET /v1/me/documents as the card describes it, before the jump (as the uploads leave it) and after. */
function documentsAnswer(stage: Stage, uploads: Record<string, string>): { documents: Doc[] } {
  const up = (type: string): Doc => {
    const name = uploads[type];
    return name
      ? { type, required: true, state: 'WITH_HR', files: [{ fileName: name, uploadedAt: CARD.uploaded.id, state: 'WITH_HR' }] }
      : { type, required: true, state: 'NOT_UPLOADED', files: [] };
  };
  const optional = (type: string): Doc => ({ type, required: false, state: 'NOT_UPLOADED', files: [] });
  if (stage === 'start') return { documents: [up('NATIONAL_ID'), up('BANK_CONFIRMATION'), optional('MATRIC_CERTIFICATE'), optional('TERTIARY_QUALIFICATION')] };
  return {
    documents: [
      { type: 'NATIONAL_ID', required: true, state: 'WITH_HR', files: [{ fileName: CARD.idFile, uploadedAt: CARD.uploaded.id, state: 'WITH_HR' }] },
      {
        type: 'BANK_CONFIRMATION', required: true, state: 'SENT_BACK',
        files: [{ fileName: 'reference-bank-letter.pdf', uploadedAt: CARD.uploaded.bank, state: 'SENT_BACK', returnedAt: CARD.returnedAt, returnedBy: CARD.partner, reason: CARD.reason }],
      },
      optional('MATRIC_CERTIFICATE'),
      optional('TERTIARY_QUALIFICATION'),
    ],
  };
}

/** The card's employees API and upload address, for the reference. */
async function answerApis(context: BrowserContext, employeesApi: string): Promise<{ jump: () => void }> {
  const employees = new URL(employeesApi).host;
  let consent: { version: string; acceptedAt: string } | null = null;
  let stage: Stage = 'start';
  const uploads: Record<string, string> = {};
  const notice = { version: VERSION, ...WORDS.notice };
  await context.route(
    (url) => url.host === employees,
    (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const m = req.method();
      if (m === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
      const at = `${m} ${url.pathname}`;
      if (at === 'POST /v1/invites/lookup') {
        return json(route, 200, { status: 'ok', company: CARD.company, firstName: CARD.person.first, email: CARD.person.email, startDate: CARD.person.start, hrPartnerName: CARD.partner });
      }
      if (at === 'POST /v1/invites/redeem') return route.fulfill({ status: 204, headers: CORS });
      if (!/^Bearer \S+$/.test(req.headers()['authorization'] ?? '')) return json(route, 401, { message: 'Unauthorized' });
      if (at === 'GET /v1/company/modules') return json(route, 200, { modules: ['onboarding'] }); // MOD-02, as e2e/support/help.ts answers it
      if (at === 'GET /v1/company') return json(route, 200, { name: DEFAULT_COMPANY, paused: false }); // NH-388 (MT-02), as e2e/support/help.ts answers it
      if (at === 'GET /v1/me') {
        return json(route, 200, {
          firstName: CARD.person.first, company: CARD.company, department: CARD.person.department, startDate: CARD.person.start,
          documentsDue: CARD.documentsDue, step: 'DOCUMENTS', notice, consent,
        });
      }
      if (at === 'POST /v1/me/consent') {
        consent = { version: VERSION, acceptedAt: CARD.consentAt };
        return json(route, 200, consent);
      }
      if (at === 'GET /v1/me/documents') return json(route, 200, documentsAnswer(stage, uploads));
      if (at === 'POST /v1/me/documents/upload-url') {
        const b = req.postDataJSON() as { documentType: string; fileName: string; contentType: string };
        uploads[b.documentType] = b.fileName;
        return json(route, 200, { url: `https://${CARD.uploadHost}/${b.documentType}/${b.fileName}`, headers: { 'Content-Type': b.contentType } });
      }
      return json(route, 404, { message: 'Not found' });
    },
  );
  await context.route(
    (url) => url.host === CARD.uploadHost,
    (route) =>
      route.request().method() === 'OPTIONS'
        ? route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'PUT', 'access-control-allow-headers': 'content-type' } })
        : route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, body: '' }),
  );
  return { jump: () => (stage = 'sent-back') };
}

// ---------------------------------------------------------------- reference pictures

export type GetsReadyReference = {
  width: Width;
  cssWidth: number;
  /** The set-password page before anything is typed: the video's first frame. */
  start: Buffer;
  /** The bank letter page opened from My onboarding, before the new letter is picked. */
  bankBefore: Buffer;
  /** The bank letter page with the new letter "With HR": the video's last frame. */
  end: Buffer;
  /** Where the newest file sits on the bank letter page, in CSS pixels. */
  endRow: Box;
  pictures: Buffer[];
  regions: Record<string, Box>[];
};

async function box(loc: Locator, what: string): Promise<Box> {
  const b = await loc.boundingBox();
  if (!b) throw new Error(`reference: ${what} has no box`);
  return b;
}

async function isUncovered(loc: Locator): Promise<boolean> {
  return loc.evaluate((el) => {
    const r = el.getBoundingClientRect();
    if (r.top < 0 || r.bottom > window.innerHeight || r.height === 0) return false;
    const hit = document.elementFromPoint(r.left + Math.min(8, r.width / 2), r.top + r.height / 2);
    return !!hit && (el === hit || el.contains(hit) || hit.contains(el));
  });
}

async function uncovered(loc: Locator, what: string): Promise<void> {
  let ok = false;
  for (let i = 0; i < 30 && !ok; i++) {
    ok = await isUncovered(loc);
    if (!ok) await loc.page().waitForTimeout(100);
  }
  if (!ok) throw new Error(`reference: ${what} is not fully in the picture and uncovered`);
}

const pdf = (name: string) => ({ name, mimeType: 'application/pdf', buffer: Buffer.from(`%PDF-1.4\n%%EOF\n`) });

/**
 * The seven pictures as they should look, taken here with the journeys' own settings (size, scale, clock,
 * locale), the locked Cognito fake, and the employees API answered from the card's tables (not from the
 * builder's fixture exports). Each step is checked against the card before its picture is used.
 *
 * `shots` are where the journey's window was at each picture, `last` where it was at the end; the reference
 * scrolls to the same place. `files` are the names the journey uploaded, in order (the third is the new
 * bank letter the last frame shows). `passwordLength` is the length of what the journey typed, so the dots match.
 * Parts marked "desktop" are required in view on the desktop only: on the phone a picture whose heading sits in
 * the top third (AC-8) cannot hold them.
 */
export async function getsReadyReference(
  browser: Browser,
  width: Width,
  shots: Scroll[],
  last: Scroll,
  opts: { employeesApi: string; passwordLength: number; files: string[] },
): Promise<GetsReadyReference> {
  if (shots.length !== PICTURES.length) throw new Error(`reference: the journey took ${shots.length} pictures, not ${PICTURES.length}`);
  const use = projectUse(width);
  const desktop = width === 'desktop';
  const context = await browser.newContext({ ...use, baseURL: APP });
  await answerDefaultCompany(context); // NH-388 (MT-02): the frame shows the company's name, as in the journey
  await staticFonts(context); // child lock help-05.5: the same plain font files as the journey's pictures
  try {
    const fake = new CognitoFake([{ email: CARD.person.email, givenName: CARD.person.first, familyName: CARD.person.last, groups: ['employee'] }]);
    await fake.install(context);
    const api = await answerApis(context, opts.employeesApi);
    const page = await context.newPage();
    page.setDefaultTimeout(20_000);
    await page.clock.setFixedTime(HELP_TODAY);
    const main = page.locator('main');
    const heading = (name: string) => page.getByRole('heading', { name, exact: true });
    const text = (s: string) => page.getByText(s, { exact: true });
    const still = async (at: Scroll) => {
      await page.mouse.move(1, 1);
      await scrollAs(page, at);
      await page.waitForLoadState('networkidle');
      await settleFonts(page);
      return page.screenshot({ animations: 'disabled', caret: 'hide' });
    };
    const regions: Record<string, Box>[] = [];
    const pictures: Buffer[] = [];
    const take = async (i: number, parts: Record<string, Locator>, desktopOnly: Record<string, Locator> = {}) => {
      await scrollAs(page, shots[i]!);
      await page.mouse.move(1, 1);
      const r: Record<string, Box> = {};
      for (const [part, loc] of Object.entries({ ...parts, ...(desktop ? desktopOnly : {}) })) {
        await uncovered(loc, `${PICTURES[i]} ${part}`);
        r[part] = await box(loc, part);
      }
      regions.push(r);
      pictures.push(await still(shots[i]!));
    };
    const rowOf = (name: string) => main.locator('li').filter({ has: page.getByText(name, { exact: true }) }).first();
    const expectText = async (loc: Locator, parts: string[], what: string) => {
      const t = (await loc.innerText()).replace(/\s+/g, ' ');
      for (const p of parts) if (!t.includes(p)) throw new Error(`reference ${what}: "${p}" is not shown (${t.slice(0, 400)})`);
    };

    // 01: the set-password page, the password filled but hidden.
    await page.goto(`/set-password#token=${REFERENCE_TOKEN}`);
    await heading(WORDS.setPassword).waitFor({ state: 'visible' });
    const password = page.getByLabel('New password', { exact: true });
    const email = page.getByLabel('Email', { exact: true });
    await password.waitFor({ state: 'visible' });
    if ((await email.inputValue()) !== CARD.person.email || (await email.getAttribute('readonly')) === null) throw new Error('reference 01: the email is not Thandi\'s, read-only');
    const companyLine = text(WORDS.companyLine);
    await companyLine.waitFor({ state: 'visible' });
    const start = await still({ x: 0, y: 0, mx: 0, my: 0 });
    await password.fill(`Aa1!${'x'.repeat(Math.max(8, opts.passwordLength - 4))}`); // passes the rules; same number of dots
    if ((await password.getAttribute('type')) !== 'password') throw new Error('reference 01: the password is readable');
    await take(0, { heading: heading(WORDS.setPassword), company: companyLine, email, password, button: page.getByRole('button', { name: 'Set password and continue', exact: true }) });

    // 02: Today asks for consent: the notice card with its terms, nothing ticked.
    await page.getByRole('button', { name: 'Set password and continue', exact: true }).click();
    await heading(WORDS.notice.title).waitFor({ state: 'visible' });
    const box2 = page.getByRole('checkbox', { name: new RegExp(`^${WORDS.tick}`) });
    if (await box2.isChecked()) throw new Error('reference 02: the box is ticked');
    await expectText(main, [WORDS.notice.intro, ...WORDS.notice.terms.flatMap((t) => [t.term, t.text])], '02');
    await take(1, { heading: heading(WORDS.notice.title), 'first term': text(WORDS.notice.terms[0]!.term) }, { checkbox: page.locator('label').filter({ hasText: WORDS.tick }).first(), accept: page.getByRole('button', { name: 'Accept and continue', exact: true }) });

    // 03: the consent record and the checklist: both required documents not uploaded, each with its due chip and date line.
    await box2.check();
    await page.getByRole('button', { name: 'Accept and continue', exact: true }).click();
    await heading(WORDS.checklist).waitFor({ state: 'visible' });
    await text(WORDS.consentRecord).waitFor({ state: 'visible' });
    const idRow = rowOf(WORDS.idName);
    const bankRow = rowOf(WORDS.bankName);
    for (const [row, name] of [[idRow, WORDS.idName], [bankRow, WORDS.bankName]] as const) await expectText(row, [name, WORDS.required, WORDS.notUploaded, WORDS.chip, WORDS.dueLine], `03 ${name}`);
    await take(2, { heading: heading(WORDS.checklist), 'National ID row': idRow, 'Bank letter row': bankRow }, { 'consent record': text(WORDS.consentRecord) });

    // 04: the National ID page, no file yet.
    await page.getByRole('link', { name: WORDS.uploadId, exact: true }).click();
    await heading(WORDS.idName).waitFor({ state: 'visible' });
    const fileButton = text(WORDS.fileButton);
    await fileButton.waitFor({ state: 'visible' });
    if ((await page.locator('pp-file').count()) !== 0) throw new Error('reference 04: a file is listed already');
    await take(3, { heading: heading(WORDS.idName), 'file button': fileButton, back: page.getByRole('link', { name: WORDS.back, exact: true }) });

    // 05: the same page with thandi-id.pdf, With HR.
    await page.locator('input[type=file]').setInputFiles(pdf(CARD.idFile));
    const idFile = page.locator('pp-file').filter({ hasText: CARD.idFile });
    await idFile.getByText(WORDS.withHr, { exact: true }).waitFor({ state: 'visible' });
    await expectText(idFile, [CARD.idFile, WORDS.uploadedOn, WORDS.withHr], '05');
    await take(4, { heading: heading(WORDS.idName), file: idFile });

    // The bank letter goes in too (no picture), then HR sends it back and the page loads again.
    await page.getByRole('link', { name: WORDS.back, exact: true }).click();
    await page.getByRole('link', { name: WORDS.uploadBank, exact: true }).click();
    await heading(WORDS.bankName).waitFor({ state: 'visible' });
    await page.locator('input[type=file]').setInputFiles(pdf('reference-bank-letter.pdf'));
    await text(WORDS.withHr).waitFor({ state: 'visible' });
    api.jump();
    await page.goto('/start');

    // 06: the bank row sent back with Pieter's name, the reason, its chip and "Upload a new letter"; the ID row With HR.
    await heading(WORDS.checklist).waitFor({ state: 'visible' });
    const bank6 = rowOf(WORDS.bankName);
    await bank6.getByText(WORDS.needsNewCopy, { exact: true }).waitFor({ state: 'visible' });
    await expectText(bank6, [WORDS.needsNewCopy, WORDS.returned, CARD.reason, WORDS.chip, WORDS.dueLine, WORDS.uploadNewLetter], '06 bank letter');
    const id6 = rowOf(WORDS.idName);
    await expectText(id6, [WORDS.withHr], '06 National ID');
    if ((await id6.innerText()).includes(WORDS.chip)) throw new Error('reference 06: the ID row still has a due chip');
    await take(5, { heading: heading(WORDS.checklist), 'National ID row': id6, 'Bank letter row': bank6, reason: bank6.getByText(CARD.reason, { exact: true }) });

    // 07: My onboarding at Documents: what is left for the bank letter and the four steps.
    if (!desktop) await page.getByRole('button', { name: 'Open menu', exact: true }).click();
    await page.getByRole('link', { name: WORDS.nav, exact: true }).click();
    await heading(WORDS.onboarding).waitFor({ state: 'visible' });
    const describeLine = text(WORDS.describe);
    await describeLine.waitFor({ state: 'visible' });
    const left = page.locator('pp-section-message').filter({ hasText: WORDS.left });
    await left.waitFor({ state: 'visible' });
    await expectText(left, [WORDS.left, WORDS.uploadBank, WORDS.needsNewCopy], '07 what is left');
    const tracker = page.locator('ol.pp-progress-tracker--vertical');
    const states = await tracker.locator('li').evaluateAll((lis) => lis.map((li) => ({ label: li.querySelector('.pp-progress-tracker__label')?.textContent ?? '', cls: li.className, current: li.getAttribute('aria-current') })));
    const want = WORDS.steps.map((s, i) => [s, i === 0 ? 'done' : i === 1 ? 'current' : 'upcoming']);
    const got = states.map((s) => [WORDS.steps.find((w) => s.label.endsWith(w)) ?? s.label, /--done/.test(s.cls) ? 'done' : s.current === 'step' ? 'current' : 'upcoming']);
    if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`reference 07: the four steps are ${JSON.stringify(got)}`);
    await take(6, { heading: heading(WORDS.onboarding), describe: describeLine, 'what is left': left }, { 'four steps': tracker });

    // The video's end: from My onboarding to the bank letter page, the new letter With HR.
    await left.getByRole('link', { name: WORDS.uploadBank, exact: true }).click();
    await heading(WORDS.bankName).waitFor({ state: 'visible' });
    await page.locator('pp-file').first().waitFor({ state: 'visible' });
    const bankBefore = await still(last);
    const newest = opts.files[2] ?? 'reference-new-letter.pdf';
    await page.locator('input[type=file]').setInputFiles(pdf(newest));
    const endFile = page.locator('pp-file').filter({ hasText: newest });
    await endFile.getByText(WORDS.withHr, { exact: true }).waitFor({ state: 'visible' });
    const end = await still(last);
    const endRow = await box(endFile, 'the new letter');

    return { width, cssWidth: use.viewport.width, start, bankBefore, end, endRow, pictures, regions };
  } finally {
    await context.close();
  }
}

// ---------------------------------------------------------------- what must not move (AC-5, AC-11)

/** The five help journeys before this card, as develop 379cfc1 holds them (SHA-256 of each file). */
// help-05.2 (NH-260): the HR journeys answer the HR frame's count read (GET /v1/verifications?waiting=true, count 0), so their pins moved.
// help-05.4 (NH-373 step D): the HR journeys answer HR Today's change request read (GET /v1/people/requests, none waiting), so their pins moved.
export const LOCKED_JOURNEYS: Record<string, string> = {
  'sign-in.e2e.ts': 'c31e5dcaf9cb7b087bb0fdd9160cc49ed5a827ece6139f5f917ecd45f46a1a1b',
  'who-is-starting.e2e.ts': 'fe944fff93f7ba7fb52153a01e365cc872b9f80a79911efa6041ee07a7b90241',
  'hr-checks-a-document.e2e.ts': 'b5eea1491b4e480208f2810dfec20527847e5b17c14fbcb4f9e1a7883d80dbf7',
  'hr-adds-an-employee.e2e.ts': '4618c6eebaccb6ca1c35be10200c0f0f9b4870da546831294e947c494681b04e',
  'guest-before-interview.e2e.ts': 'c93df6d731a9bb548b58cf26514fddd9402239976861158aa8d4ae38f422f1de',
};

/**
 * Every export of e2e/fixtures/help-company.ts on develop 379cfc1, as SHA-256 of JSON.stringify of its value
 * (a function's: of what it returns). HELP-05 only adds exports; none of these may change.
 */
export const LOCKED_EXPORTS: Record<string, string> = {
  HELP_COMPANY: '0ed164b43b2a02befaa6b63f24f54226d808b662cc63ed91ebb18fafa920b99f',
  HELP_DOCUMENT_DECIDED_AT: '72e735597d5625155c4e2632a6b0c0cfe5005460203be0c03a6328a97644f719',
  HELP_DOCUMENT_PAGES: 'c932bd66866b6dd0a448b22d7782748efc0eaf1bfb712e0dcbf34447241c2449',
  HELP_DOCUMENT_REASON: 'f3c8599f89b1e325a585c5f8c3176d4b85d074cd82169e8ae0ff483bcad0ef0d',
  HELP_GUEST_LINK: '1b013beeb31876d421f3431f343de84805050cb046d4dda246cd13e36fb6332a',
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
