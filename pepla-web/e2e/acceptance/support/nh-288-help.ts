import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CARD as GUEST_CARD } from './int-ui-04.3';
import { WEB } from './journey-harness';

/**
 * NH-288 step B · Help pictures: Schedule an interview (lock acceptance-lock/nh-288-help).
 * Spec: /mnt/project-files/onboarding-cards/specs/NH-288.md, "Step B" (6 Dec 2026, spec check passed in 2 rounds),
 * decisions D-288.6 to D-288.9. Where the spec is silent, cards/nh-288-help.md says what these tests take (T-H1 up).
 *
 * What the card says the fixture holds (CARD), the routes no request may reach (FORBIDDEN), and the recorder script
 * that watches the journey's page (`watcher`). Nothing here calls an AI service or any AWS service.
 */

const ENV = readFileSync(join(WEB, 'src', 'environments', 'environment.ts'), 'utf8');
const envUrl = (key: string, fallback: string) => new RegExp(`${key}:\\s*'([^']+)'`).exec(ENV)?.[1] ?? fallback;
/** The API addresses of the no-backend build (src/environments/environment.ts). */
export const TALENT_API = envUrl('talentFlowApiUrl', 'https://talent-flow-api.invalid');
export const EMPLOYEES_API = envUrl('employeesApiUrl', 'https://employees-api.invalid');
export const AGENT_API = envUrl('agentApiUrl', 'https://agent-api.invalid');

/** The one folder and the three pictures per width (spec step B). */
export const FOLDER = 'schedule-an-interview';
export const PICTURES = ['01-interviews-tab', '02-drawer-filled', '03-interview-booked'] as const;

// ---------------------------------------------------------------- the card's data (T-H2)

const G = GUEST_CARD.answer;
const ZANELE = 'sunbird-zanele-khumalo';
const AYESHA = 'sunbird-ayesha-patel';
const PLACE = 'Sunbird Bakery, Main Road shop';

/**
 * Every new export of e2e/fixtures/help-company.ts, exactly. Zanele, the role, the type and the time are HELP_GUEST_LINK's
 * (D-288.6: one story with the guest picture). The settings reads are the server's answer when nothing is saved
 * (lambda/manageTalentFlowConfig), so candidate and guest emails are off and no guest field shows (D-288.7). The role
 * choices are the server's defaults (lambda/shared/recruitment-settings.mjs), and the required interviews of a junior
 * are its default (one, Phone screen), so the booked behavioral interview leaves "0 of 1". AC-B5 checks both.
 */
export const CARD = {
  HELP_RECRUITER: {
    email: 'pieter@example.com',
    givenName: 'Pieter',
    familyName: 'van Wyk',
    groups: ['hr_staff', 'perm-recruitment'],
    password: 'Rye-Loaf-Morning-4',
    modules: ['onboarding', 'recruitment'],
  },
  HELP_ZANELE_RECORD: {
    id: ZANELE,
    candidateId: ZANELE,
    firstName: G.candidate_first,
    lastName: G.candidate_last,
    email: 'zanele@example.com',
    stage: 'INTERVIEW',
    role_id: 'sunbird-role-shop-assistant',
    role_title: G.role_title,
    level: 'JUNIOR',
    applied_at: '2026-02-23T09:00:00+02:00',
    stage_entered_at: '2026-02-27T09:00:00+02:00',
    next_step: null,
    can_move: true,
    can_decide: true,
  },
  HELP_ROLE_OPTIONS: {
    departments: [],
    levels: [{ key: 'JUNIOR', label: 'Junior', order: 1 }, { key: 'MID', label: 'Mid', order: 2 }, { key: 'SENIOR', label: 'Senior', order: 3 }],
    criteria: G.criteria,
    panel_size_by_level: { JUNIOR: 2, MID: 3, SENIOR: 4 },
    screening: true,
    hiring_managers: [],
  },
  /** The people read (GET /v1/panel-members, never with candidateId): Sunbird Bakery's admin, HR and manager from HELP_PEOPLE. */
  HELP_PANEL_MEMBERS: {
    members: [
      { id: 'sunbird-nomsa-dlamini', name: 'Nomsa Dlamini', email: 'nomsa@example.com', role: 'System User', tenantId: 'sunbird-bakery', accessType: 'SYSTEM_ACCOUNT' },
      { id: 'sunbird-pieter-van-wyk', name: 'Pieter van Wyk', email: 'pieter@example.com', role: 'System User', tenantId: 'sunbird-bakery', accessType: 'SYSTEM_ACCOUNT' },
      { id: AYESHA, name: 'Ayesha Patel', email: 'ayesha@example.com', role: 'System User', tenantId: 'sunbird-bakery', accessType: 'SYSTEM_ACCOUNT' },
    ],
    total: 3,
    candidateId: null,
  },
  /** child lock nh-288-help.2 (NH-348): the drawer's options read for Zanele (GET /v1/candidates/{id}/interview-options) when Sunbird Bakery has
   *  nothing saved: the five built-in types in order with no company name, a junior's panel size, guest allowed, both email switches off. */
  HELP_INTERVIEW_OPTIONS: {
    types: [{ key: 'PHONE_SCREEN', label: null }, { key: 'TECHNICAL', label: null }, { key: 'BEHAVIORAL', label: null }, { key: 'CULTURE_FIT', label: null }, { key: 'FINAL', label: null }],
    panel_size: 2,
    guest_allowed: true,
    interview_emails: 'OFF',
    candidate_interview_emails: 'OFF',
  },
  /** What Pieter chooses in the drawer, in the drawer's own words (the type word, W-17 length, "In person"). */
  HELP_SCHEDULE_FORM: { type: 'Behavioral', date: '3 Mar 2026', time: '10:00', length: '1 hour', where: 'In person', place: PLACE, panel: ['Ayesha Patel'] },
  /** The booking: the body the drawer sends (schedule.drawer.ts scheduleBody) and the server's 201 (int01.mjs). */
  HELP_SCHEDULE_BOOKING: {
    candidateId: ZANELE,
    body: { type: G.interview_type, at: '2026-03-03T10:00:00+02:00', length_minutes: 60, where: 'IN_PERSON', place: PLACE, panel: [AYESHA] },
    answer: { interview_id: 'sunbird-zanele-behavioral', status: 'SCHEDULED', sequence: 1 },
  },
  /** Zanele's interviews read before and after the booking. */
  HELP_ZANELE_INTERVIEWS: {
    before: { interviews: [], required: { done: 0, total: 1 } },
    after: {
      interviews: [{
        id: 'sunbird-zanele-behavioral', type: G.interview_type, at: G.interview_at, status: 'SCHEDULED',
        length_minutes: 60, where: 'IN_PERSON', place: PLACE, video_link: null, sequence: 1, closed_reason: null, closed_by_name: null, closed_at: null,
        can: { reschedule: true, cancel: true, did_not_happen: false, mark_done: false, capture_feedback: false },
        panel: [{ kind: 'PERSON', name: 'Ayesha Patel', feedback: 'WAITING', due_at: null, person_id: AYESHA }],
        votes: [],
      }],
      required: { done: 0, total: 1 },
    },
  },
  /** What the Recruiter's home and the record page read besides the card's own reads: nothing (no Batsi flags, drafts, proposals or offers). */
  HELP_RECRUITER_EMPTY: {
    tiles: { tiles: [] },
    drafts: { drafts: [] },
    proposals: { items: [] },
    candidates: { candidates: [], counts: { all: 0, mine: 0, overdue: 0, due_soon: 0, not_hired: 0 } },
    offers: { offers: [] },
  },
} as const;
/** `helpDefaultConfig(configType)`: the settings read when nothing is saved (manageTalentFlowConfig handleGet). */
export const defaultConfig = (configType: 'INTERVIEW_TYPES' | 'PANEL_CONFIG') => ({ configType, version: null, isActive: false, data: {}, createdAt: null, updatedAt: null });

/** The contract file's name for each answer export (AC-B5: each matches api/openapi.yaml). */
export const CONTRACT_OF: ReadonlyArray<readonly [string, string, string, unknown]> = [
  ['HELP_ZANELE_RECORD', 'GET /v1/candidates/{id}', '200', CARD.HELP_ZANELE_RECORD],
  ['HELP_ZANELE_INTERVIEWS.before', 'GET /v1/candidates/{id}/interviews', '200', CARD.HELP_ZANELE_INTERVIEWS.before],
  ['HELP_ZANELE_INTERVIEWS.after', 'GET /v1/candidates/{id}/interviews', '200', CARD.HELP_ZANELE_INTERVIEWS.after],
  ['HELP_SCHEDULE_BOOKING.answer', 'POST /v1/candidates/{id}/interviews', '201', CARD.HELP_SCHEDULE_BOOKING.answer],
  ['HELP_ROLE_OPTIONS', 'GET /v1/roles/options', '200', CARD.HELP_ROLE_OPTIONS],
  ['HELP_INTERVIEW_OPTIONS', 'GET /v1/candidates/{id}/interview-options', '200', CARD.HELP_INTERVIEW_OPTIONS], // child lock nh-288-help.2 (NH-348)
  ['HELP_RECRUITER_EMPTY.drafts', 'GET /v1/drafts', '200', CARD.HELP_RECRUITER_EMPTY.drafts],
  ['HELP_RECRUITER_EMPTY.candidates', 'GET /v1/candidates', '200', CARD.HELP_RECRUITER_EMPTY.candidates],
];

// ---------------------------------------------------------------- what the page may ask (AC-B4, T-H4)

/**
 * Routes no request of the journey's page may reach (AC-B4, T-H4): an AI or Batsi route (summaries, Ask Batsi chats,
 * anything under /ai/), and another candidate's data. The journey itself refuses every route it does not answer, which
 * the escape probes prove; this list is judged on the requests the page really made, so a read a later card adds to the
 * record page does not break this lock (standing line 14).
 */
export const FORBIDDEN: ReadonlyArray<readonly [string, RegExp]> = [
  ['an AI route', /\/ai(\/|$)/i],
  ['a Batsi summary', /summary/i],
  ['Ask Batsi chats', /\/chats?(\/|$)/i],
  ['another candidate', new RegExp(`/v1/candidates/(?!${ZANELE}(/|$))[^/]+`)],
];
/** The reads the journey must make (the record page and the drawer on open, step 0). */
export const MUST = [
  `talent GET /v1/candidates/${ZANELE}`,
  `talent GET /v1/candidates/${ZANELE}/interviews`,
  `talent GET /v1/candidates/${ZANELE}/interview-options`, // child lock nh-288-help.2: the drawer reads its options here, not /v1/config (NH-348)
  'talent GET /v1/panel-members',
] as const;
export const COGNITO = /^https:\/\/cognito-idp\.[a-z0-9-]+\.amazonaws\.com\/?$/;

/** "talent", "employees", "agent" or null for the host of a request. */
export function apiOf(u: URL): 'talent' | 'employees' | 'agent' | null {
  if (u.origin === new URL(TALENT_API).origin) return 'talent';
  if (u.origin === new URL(EMPLOYEES_API).origin) return 'employees';
  if (u.origin === new URL(AGENT_API).origin) return 'agent';
  return null;
}

// ---------------------------------------------------------------- the watcher, inside the recorder

/**
 * More recorder script (journey-harness FrontMode 'record', `extra`). It sends:
 * - call {"m","u","auth","body"} for every request the page itself makes (fetch and XHR); `auth` is the Authorization
 *   header ('' when there is none);
 * - answer {"m","u","status","body"} for every answer of the talent-flow API;
 * - shot "<n>" when the help caption is taken down, which help.shot does right before a picture, and right after it
 *   facts (ShotFacts) about the page at that moment;
 * - wide "<scrollWidth>,<width>" once, if the page is ever wider than the window.
 * `texts`: words whose place the facts give (the smallest visible element whose whole text is that).
 * Every 40 ms, from the first script on the page to the last.
 */
export function watcher(texts: readonly string[] = []): string {
  return `
  const texts = ${JSON.stringify(texts)};
  const isBeacon = (u) => String(u).includes('/__journey/event');
  const say = (type, o) => send(type, JSON.stringify(o));

  const realFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    const u = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (isBeacon(u)) return realFetch(input, init);
    let auth = '';
    try {
      const h = new Headers((init && init.headers) || (input instanceof Request ? input.headers : undefined));
      auth = h.get('authorization') || '';
    } catch (e) {}
    const m = ((init && init.method) || (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const full = new URL(u, location.href).href;
    say('call', { m, u: full, auth: auth ? auth.split(' ')[0] + (auth.split(' ')[1] ? ' token' : '') : '', body: init && typeof init.body === 'string' ? init.body : '' });
    const answer = realFetch(input, init);
    if (full.startsWith(${JSON.stringify(TALENT_API)})) answer.then((r) => r.clone().text().then((body) => say('answer', { m, u: full, status: r.status, body }))).catch(() => {});
    return answer;
  };
  const open = XMLHttpRequest.prototype.open;
  const setHeader = XMLHttpRequest.prototype.setRequestHeader;
  const xsend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (m, u) { this.__m = String(m).toUpperCase(); this.__u = new URL(u, location.href).href; this.__auth = ''; return open.apply(this, arguments); };
  XMLHttpRequest.prototype.setRequestHeader = function (k, v) { if (String(k).toLowerCase() === 'authorization') this.__auth = String(v).split(' ')[0] + (String(v).split(' ')[1] ? ' token' : ''); return setHeader.apply(this, arguments); };
  XMLHttpRequest.prototype.send = function (body) {
    const x = this;
    if (!isBeacon(x.__u)) {
      say('call', { m: x.__m, u: x.__u, auth: x.__auth, body: typeof body === 'string' ? body : '' });
      if (String(x.__u).startsWith(${JSON.stringify(TALENT_API)})) x.addEventListener('loadend', () => say('answer', { m: x.__m, u: x.__u, status: x.status, body: typeof x.responseText === 'string' ? x.responseText : '' }));
    }
    return xsend.apply(this, arguments);
  };

  const flat = (s) => String(s || '').replace(/\\s+/g, ' ').trim();
  const visible = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
  const nameOf = (el) => {
    const by = el.getAttribute('aria-labelledby');
    if (by) return flat(by.split(/\\s+/).map((id) => (document.getElementById(id) || {}).textContent || '').join(' '));
    if (el.getAttribute('aria-label')) return flat(el.getAttribute('aria-label'));
    if (el.labels && el.labels[0]) return flat(el.labels[0].textContent);
    return flat(el.textContent);
  };
  const bar = () => Math.max(0, ...[...document.querySelectorAll('[role=banner]')].filter((b) => visible(b) && ['fixed', 'sticky'].includes(getComputedStyle(b).position)).map((b) => b.getBoundingClientRect().bottom));
  /** Where an element sits: wholly inside the window, and not covered by anything (the top bar, a sheet, the caption). */
  const place = (el) => {
    const r = el.getBoundingClientRect();
    const inside = r.left >= -0.5 && r.top >= -0.5 && r.right <= window.innerWidth + 0.5 && r.bottom <= window.innerHeight + 0.5;
    const points = [[r.left + r.width / 2, r.top + Math.min(r.height / 2, 8)], [r.left + r.width / 2, r.bottom - Math.min(r.height / 2, 8)], [r.left + Math.min(8, r.width / 2), r.top + r.height / 2], [r.right - Math.min(8, r.width / 2), r.top + r.height / 2]];
    const uncovered = inside && points.every(([x, y]) => { const hit = document.elementFromPoint(x, y); return !!hit && (hit === el || el.contains(hit) || (hit.control === el) || (hit.closest('label') && hit.closest('label').control === el)); });
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), inside, uncovered };
  };
  const valueOf = (el) => {
    if (el instanceof HTMLSelectElement) return el.value === '' ? '' : flat(el.selectedOptions[0] && el.selectedOptions[0].textContent);
    if (el instanceof HTMLInputElement && (el.type === 'radio' || el.type === 'checkbox')) return el.checked ? 'checked' : '';
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return el.value;
    return flat(el.textContent);
  };
  const facts = () => {
    const dialog = [...document.querySelectorAll('[role=dialog]')].find(visible) || null;
    const main = document.querySelector('main') || document.body;
    const controls = [];
    const root = dialog || main;
    for (const el of root.querySelectorAll('input:not([type=hidden]), select, textarea, button, [role=combobox], [role=tab], [role=radio], h1, h2, h3, h4, [role=heading], li')) {
      if (!visible(el)) continue;
      const kind = el.matches('h1, h2, h3, h4, [role=heading]') ? 'heading' : el.matches('li') ? 'item' : el.matches('[role=tab]') ? 'tab' : el.matches('button') ? 'button' : 'field';
      if (kind === 'item' && !el.closest('ul[aria-label="Interviews"], ol[aria-label="Interviews"]')) continue;
      controls.push({ kind, name: kind === 'item' ? flat(el.innerText) : nameOf(el), value: kind === 'field' ? valueOf(el) : '', selected: el.getAttribute('aria-selected') === 'true' || el.getAttribute('aria-current') === 'true', footer: !!el.closest('.pp-drawer__footer'), ...place(el) });
    }
    const page = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth);
    const busy = [...document.querySelectorAll('.pp-skeleton, [aria-busy="true"]')].some(visible);
    const at = {};
    for (const t of texts) {
      const el = [...document.querySelectorAll('body *')].filter((e) => visible(e) && flat(e.textContent) === t && ![...e.children].some((k) => flat(k.textContent) === t)).pop();
      if (el) at[t] = place(el);
    }
    return {
      path: location.pathname,
      title: document.title,
      at,
      dialog: dialog ? nameOf(dialog) : null,
      dialogText: dialog ? flat(dialog.innerText) : '',
      mainText: flat(main.innerText),
      tabs: [...document.querySelectorAll('[role=tab]')].filter(visible).map((t) => ({ name: flat(t.textContent), selected: t.getAttribute('aria-selected') === 'true' })),
      bar: Math.round(bar()),
      wide: page > window.innerWidth + 1,
      busy,
      errors: [...root.querySelectorAll('.pp-field__error, .pp-form-error-summary')].filter(visible).map((e) => flat(e.textContent)),
      controls,
    };
  };

  let captionUp = false;
  let shots = 0;
  let wide = false;
  setInterval(() => {
    if (!document.body) return;
    const c = document.getElementById('__help_caption');
    const up = !!c && c.style.display !== 'none';
    if (captionUp && !up) { shots++; send('shot', String(shots)); say('facts', facts()); }
    captionUp = up;
    const page = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth);
    if (!wide && page > window.innerWidth + 1) { wide = true; send('wide', page + ',' + window.innerWidth); }
  }, 40);`;
}

export type Control = { kind: 'heading' | 'item' | 'tab' | 'button' | 'field'; name: string; value: string; selected: boolean; footer: boolean; top: number; bottom: number; inside: boolean; uncovered: boolean };
export type ShotFacts = {
  path: string;
  title: string;
  /** Where each of the watcher's `texts` sits, when the page shows it. */
  at: Record<string, { top: number; bottom: number; inside: boolean; uncovered: boolean }>;
  dialog: string | null;
  dialogText: string;
  mainText: string;
  tabs: Array<{ name: string; selected: boolean }>;
  bar: number;
  wide: boolean;
  busy: boolean;
  errors: string[];
  controls: Control[];
};
export type Call = { m: string; u: string; auth: string; body: string };
export type Answer = { m: string; u: string; status: number; body: string };
