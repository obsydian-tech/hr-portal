import { CARD as GUEST_CARD } from './int-ui-04.3';
import { CARD as SCHEDULE, TALENT_API, watcher as scheduleWatcher } from './nh-288-help';

/**
 * NH-299 · Help pictures and video: Move a candidate (lock acceptance-lock/nh-299-help).
 * Spec: /mnt/project-files/onboarding-cards/specs/NH-299.md (9 Dec 2026, spec check passed in round 1), D-299.1 to D-299.8, W-299.1.
 * Where the spec is silent, cards/nh-299-help.md says what these tests take (T-M1 up).
 *
 * This file reuses support/nh-288-help.ts as it is (the schedule card's data, the recorder's `watcher`, the API addresses) and adds only
 * what is new here: the card's seven new exports (CARD), the folder, pictures and video, a second recorder script (`BOARD`) that records,
 * at each picture, the Roles table, the board's columns and cards, the Stage picker, the dialog's fields and main button, and, for every
 * write, whether it carried an Idempotency-Key; and the signed-in probes of AC-4. Nothing here calls an AI service or any AWS service.
 */

export const FOLDER = 'move-a-candidate';
export const PICTURES = ['01-roles', '02-board', '03-move-filled', '04-moved', '05-not-hired-filled', '06-not-hired-recorded'] as const;
export const VIDEO = 'move-a-candidate';

const R = SCHEDULE.HELP_ZANELE_RECORD;
const AYESHA = SCHEDULE.HELP_ZANELE_INTERVIEWS.after.interviews[0].panel[0];
const ROLE = R.role_id;
const row = (id: string, name: string, stage: string, entered: string, applied: string, source?: string) => ({
  id, name, stage, stage_entered_at: entered, due_at: null, sla_status: 'ON_TRACK', role_id: ROLE, role_title: R.role_title, level: R.level,
  ...(source !== undefined ? { source } : {}),
  applied_at: applied, hiring_manager_id: AYESHA.person_id, mine: false, not_hired_pending: null,
  interviews_done: stage === 'INTERVIEW' ? 0 : null, interviews_required: stage === 'INTERVIEW' ? 1 : null, offer_sent: null,
});
const AYANDA = row('sunbird-ayanda-mthembu', 'Ayanda Mthembu', 'APPLIED', '2026-02-27T09:00:00+02:00', '2026-02-27T09:00:00+02:00', 'Referral');
const LINDIWE = row('sunbird-lindiwe-cele', 'Lindiwe Cele', 'SCREENING', '2026-02-27T09:00:00+02:00', '2026-02-24T09:00:00+02:00');
const LWAZI = row('sunbird-lwazi-ndlovu', 'Lwazi Ndlovu', 'APPLIED', '2026-03-01T09:00:00+02:00', '2026-03-01T09:00:00+02:00', 'LinkedIn');
const ZANELE = row(R.id, `${R.firstName} ${R.lastName}`, 'INTERVIEW', R.stage_entered_at, R.applied_at);
/** When the move is saved: help mode's clock (HELP_TODAY, 2 Mar 2026 09:00 in Johannesburg), as the server writes it (toISOString). */
const MOVED_AT = '2026-03-02T07:00:00.000Z';
const W299_1 = 'Two years of shop experience. Ready for a phone call.';

/**
 * The new exports of e2e/fixtures/help-company.ts, exactly (T-M2).
 * - HELP_SHOP_ROLE: the Roles row and the role read, api/openapi.yaml `Role` plus `hiring_manager_name`, the one field the pages show that the
 *   contract does not list (T-M3, finding F-A).
 * - HELP_SHOP_CANDIDATES: the board's list before the Not hired and after it, rows as api/openapi.yaml `CandidateRow` (NH-298's three fields
 *   included), in the server's order (candidate-list.mjs: on track with no deadline sorts by id).
 * - HELP_MOVE_FORM / HELP_MOVE: what Pieter picks and types (W-299.1), the body the board sends and move-candidate.mjs's answer.
 * - HELP_NOT_HIRED_FORM / HELP_NOT_HIRED: the approved reason's label, the body and record-not-hired.mjs's final answer (T-M4).
 */
export const CARD = {
  HELP_SHOP_ROLE: {
    role_id: ROLE,
    job_title: R.role_title,
    department: 'Shop',
    level: R.level,
    hiring_manager_id: AYESHA.person_id,
    hiring_manager_name: AYESHA.name,
    criteria: GUEST_CARD.answer.criteria,
    panel_size: 2,
    status: 'OPEN',
    opened_at: '2026-02-16T09:00:00+02:00',
    opened_by: 'sunbird-pieter-van-wyk',
    legacy: false,
    candidate_count: 4,
    overdue_count: 0,
    due_soon_count: 0,
  },
  HELP_MOVE_FORM: { candidate: AYANDA.name, to: 'Screening', reason: W299_1 },
  HELP_MOVE: {
    candidateId: AYANDA.id,
    body: { to: 'SCREENING', reason: W299_1 },
    answer: { candidateId: AYANDA.id, from: 'APPLIED', to: 'SCREENING', at: MOVED_AT },
  },
  HELP_NOT_HIRED_FORM: { candidate: LINDIWE.name, reason: 'Not the right experience' },
  HELP_NOT_HIRED: {
    candidateId: LINDIWE.id,
    body: { reason: 'NOT_RIGHT_EXPERIENCE' },
    answer: { candidateId: LINDIWE.id, stage: 'NOT_HIRED' },
  },
  HELP_SHOP_CANDIDATES: {
    before: { candidates: [AYANDA, LINDIWE, LWAZI, ZANELE], counts: { all: 4, mine: 0, overdue: 0, due_soon: 0, not_hired: 0 } },
    after: {
      candidates: [{ ...AYANDA, stage: 'SCREENING', stage_entered_at: MOVED_AT }, LWAZI, ZANELE],
      counts: { all: 3, mine: 0, overdue: 0, due_soon: 0, not_hired: 1 },
    },
  },
};

/** The new people of the story (D-299.4): made up, used by no other test. */
export const NEW_PEOPLE = [AYANDA.name, LINDIWE.name, LWAZI.name] as const;
/** The board's columns, in order, when screening is on (HELP_ROLE_OPTIONS.screening). */
export const COLUMNS = ['Applied', 'Screening', 'Interview', 'Offer', 'Hired'] as const;
/** The stage words the board and the Move dialog use for each code. */
export const STAGE_WORD: Record<string, string> = { APPLIED: 'Applied', SCREENING: 'Screening', INTERVIEW: 'Interview', OFFER: 'Offer', HIRED: 'Hired' };
/** The lines the pictures must never show (REC-UI-01's failure lines; "undefined" for a missing field). */
export const NEVER = ['Your change could not be saved. Try again.', 'Candidates could not be loaded.', 'Roles could not be loaded.', 'This role could not be found.', 'Try again', 'undefined', 'NaN'] as const;

/** The reads the journey must make, besides the sign-in (step 0, 9 Dec 2026). The list is read twice: before, and after the Not hired. */
export const MUST = [
  'talent GET /v1/roles',
  `talent GET /v1/roles/${ROLE}`,
  'talent GET /v1/roles/options',
  'talent GET /v1/candidates',
] as const;

// ---------------------------------------------------------------- the recorder's second script

/**
 * More recorder script, after nh-288-help's `watcher`. It sends:
 * - "board" (JSON) every time the help caption is taken down, which `help.shot` does right before a picture: the page's top heading and the
 *   line under it, the Roles table's rows (cells and place), each visible board column (name and its cards: name, meta line, place of the
 *   name), the Stage picker's chosen option, the tab "All" and its count, the "Not hired {n}" button, and the open dialog's name, "Move to"
 *   choice, "Why?" text, checked radio buttons and main button (enabled, place);
 * - "wkey" (JSON) for every request the page sends that is not a GET, HEAD or OPTIONS: method, address, and whether it carried a non-empty
 *   Idempotency-Key header (fetch and XHR).
 */
const BOARD = `
(() => {
  const flat = (s) => String(s || '').replace(/\\s+/g, ' ').trim();
  const visible = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
  const place = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const inside = r.left >= -0.5 && r.top >= -0.5 && r.right <= window.innerWidth + 0.5 && r.bottom <= window.innerHeight + 0.5;
    const points = [[r.left + r.width / 2, r.top + Math.min(r.height / 2, 8)], [r.left + r.width / 2, r.bottom - Math.min(r.height / 2, 8)], [r.left + Math.min(8, r.width / 2), r.top + r.height / 2], [r.right - Math.min(8, r.width / 2), r.top + r.height / 2]];
    const uncovered = inside && points.every(([x, y]) => { const hit = document.elementFromPoint(x, y); return !!hit && (hit === el || el.contains(hit)); });
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), inside, uncovered };
  };
  const nameOf = (el) => {
    const by = el.getAttribute('aria-labelledby');
    if (by) return flat(by.split(/\\s+/).map((id) => (document.getElementById(id) || {}).textContent || '').join(' '));
    return flat(el.getAttribute('aria-label'));
  };
  const say = (type, o) => send(type, JSON.stringify(o));
  const keyOf = (h) => { try { return !!(h && h.get('idempotency-key') && h.get('idempotency-key').trim()); } catch (e) { return false; } };
  const f = window.fetch;
  window.fetch = function (input, init) {
    try {
      const m = ((init && init.method) || (input instanceof Request ? input.method : 'GET')).toUpperCase();
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href).href;
      if (!['GET', 'HEAD', 'OPTIONS'].includes(m) && !u.includes('/__journey/event')) say('wkey', { m, u, key: keyOf(new Headers((init && init.headers) || (input instanceof Request ? input.headers : undefined))) });
    } catch (e) {}
    return f.apply(window, arguments);
  };
  const open = XMLHttpRequest.prototype.open;
  const setHeader = XMLHttpRequest.prototype.setRequestHeader;
  const xsend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (m, u) { this.__wm = String(m).toUpperCase(); this.__wu = new URL(u, location.href).href; this.__wk = false; return open.apply(this, arguments); };
  XMLHttpRequest.prototype.setRequestHeader = function (k, v) { if (String(k).toLowerCase() === 'idempotency-key' && String(v).trim()) this.__wk = true; return setHeader.apply(this, arguments); };
  XMLHttpRequest.prototype.send = function () { if (!['GET', 'HEAD', 'OPTIONS'].includes(this.__wm)) say('wkey', { m: this.__wm, u: this.__wu, key: this.__wk }); return xsend.apply(this, arguments); };

  let up = false;
  setInterval(() => {
    if (!document.body) return;
    const c = document.getElementById('__help_caption');
    const now = !!c && c.style.display !== 'none';
    if (up && !now) {
      const main = document.querySelector('main') || document.body;
      const h1 = [...main.querySelectorAll('h1')].find(visible) || null;
      const header = h1 && h1.closest('.pp-page-header');
      const desc = header ? [...header.querySelectorAll('p')].filter(visible).map((p) => flat(p.textContent)) : [];
      const table = [...main.querySelectorAll('table')].find((t) => visible(t) && flat((t.querySelector('caption') || {}).textContent) === 'Open roles') || null;
      const rows = table ? [...table.querySelectorAll('tbody tr')].filter(visible).map((tr) => ({ cells: [...tr.querySelectorAll('td')].map((td) => flat(td.innerText).replace(/^(Role|Hiring manager|Candidates|Opened) /, '')), ...place(tr.querySelector('a')) })) : [];
      const board = main.querySelector('.pp-pipeline__board');
      const columns = board ? [...board.querySelectorAll(':scope > li')].filter(visible).map((li) => ({
        name: nameOf(li),
        head: place(li.querySelector('[role=heading]')),
        cards: [...li.querySelectorAll('.pp-pipeline__card')].filter(visible).map((card) => {
          const a = card.querySelector('a');
          const meta = [...card.querySelectorAll('.pp-person__meta')].filter(visible).map((m) => flat(m.textContent)).join(' ');
          return { name: flat(a ? a.textContent : ''), meta, ...place(a) };
        }),
      })) : [];
      const picker = [...main.querySelectorAll('.pp-pipeline__picker select')].find(visible) || null;
      const allTab = [...main.querySelectorAll('[role=tab]')].filter(visible).map((t) => flat(t.textContent));
      const notHired = [...main.querySelectorAll('button')].filter(visible).map((b) => flat(b.textContent)).filter((t) => /^Not hired \\S+$/.test(t));
      const dialog = [...document.querySelectorAll('[role=dialog]')].find(visible) || null;
      const d = {};
      if (dialog) {
        const sel = [...dialog.querySelectorAll('select')].find(visible) || null;
        const ta = [...dialog.querySelectorAll('textarea')].find(visible) || null;
        const main = [...dialog.querySelectorAll('button.pp-button--primary, button[appearance=primary]')].filter(visible).pop() || null;
        Object.assign(d, {
          name: nameOf(dialog),
          select: sel ? flat(sel.selectedOptions[0] && sel.selectedOptions[0].textContent) : null,
          text: ta ? ta.value : null,
          checked: [...dialog.querySelectorAll('input[type=radio]')].filter((r) => r.checked).map((r) => flat((r.labels && r.labels[0] && r.labels[0].textContent) || r.getAttribute('aria-label'))),
          main: main ? { name: flat(main.textContent), enabled: !main.disabled && main.getAttribute('aria-disabled') !== 'true', ...place(main) } : null,
        });
      }
      say('board', {
        path: location.pathname + location.search,
        h1: h1 ? flat(h1.textContent) : null,
        h1Place: place(h1),
        desc,
        rows,
        columns,
        picker: picker ? flat(picker.selectedOptions[0] && picker.selectedOptions[0].textContent) : null,
        tabs: allTab,
        notHired,
        dialog: dialog ? d : null,
        text: flat(document.body.innerText),
      });
    }
    up = now;
  }, 40);
})();`;

/** The recorder script of the help run: nh-288-help's watcher (requests, answers, facts at each picture) and the board script. */
export const watcher = (texts: readonly string[] = []): string => `${scheduleWatcher(texts)}\n${BOARD}`;

export type Place = { top: number; bottom: number; inside: boolean; uncovered: boolean };
export type Card = Place & { name: string; meta: string };
export type Board = {
  path: string;
  h1: string | null;
  h1Place: Place | null;
  desc: string[];
  rows: Array<Place & { cells: string[] }>;
  columns: Array<{ name: string; head: Place | null; cards: Card[] }>;
  picker: string | null;
  tabs: string[];
  notHired: string[];
  dialog: null | { name: string; select: string | null; text: string | null; checked: string[]; main: null | (Place & { name: string; enabled: boolean }) };
  text: string;
};
export type WriteKey = { m: string; u: string; key: boolean };

// ---------------------------------------------------------------- the signed-in probes (AC-4)

/**
 * A recorder script for one probe. When the page itself sends its first signed-in request to the talent-flow API (`after` null), or its own
 * request `after` (method and address ending), the script sends one more: `method` to `path` on the same API, with the page's own headers
 * (so its sign-in, and its Idempotency-Key when the trigger carried one), plus a fresh Idempotency-Key when `key` is true, and `body`.
 * An unsigned probe only proves the journey refuses a missing sign-in; these prove it refuses the request itself. Fetch and XHR both.
 */
export const signedProbe = (method: string, path: string, body?: unknown, opts: { after?: string; key?: boolean } = {}): string => `
(() => {
  const api = ${JSON.stringify(new URL(TALENT_API).origin)};
  const after = ${JSON.stringify(opts.after ?? null)};
  let sent = false;
  const again = (headers) => {
    if (sent) return; sent = true;
    const h = new Headers(headers);
    ${opts.key ? `h.set('idempotency-key', 'probe-' + Math.random().toString(36).slice(2));` : ''}
    const init = { method: ${JSON.stringify(method)}, headers: h };
    ${body === undefined ? '' : `init.body = ${JSON.stringify(JSON.stringify(body))}; h.set('content-type', 'application/json');`}
    setTimeout(() => window.__probeFetch(api + ${JSON.stringify(path)}, init).catch(() => {}), 0);
  };
  const fits = (m, u, h) => u.origin === api && !!h.get('authorization') && (after === null || (m + ' ' + u.pathname).endsWith(after));
  window.__probeFetch = window.fetch.bind(window);
  const f = window.fetch;
  window.fetch = function (input, init) {
    try {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
      const m = ((init && init.method) || (input instanceof Request ? input.method : 'GET')).toUpperCase();
      const h = new Headers((init && init.headers) || (input instanceof Request ? input.headers : undefined));
      if (fits(m, u, h)) again(h);
    } catch (e) {}
    return f.apply(window, arguments);
  };
  const open = XMLHttpRequest.prototype.open;
  const setHeader = XMLHttpRequest.prototype.setRequestHeader;
  const xsend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (m, u) { this.__pm = String(m).toUpperCase(); this.__pu = new URL(u, location.href); this.__ph = new Headers(); return open.apply(this, arguments); };
  XMLHttpRequest.prototype.setRequestHeader = function (k, v) { try { this.__ph.set(k, v); } catch (e) {} return setHeader.apply(this, arguments); };
  XMLHttpRequest.prototype.send = function () { if (this.__pu && fits(this.__pm, this.__pu, this.__ph)) again(this.__ph); return xsend.apply(this, arguments); };
})();`;

const M = CARD.HELP_MOVE;
const N = CARD.HELP_NOT_HIRED;
const MOVE_PATH = ['/v1/candidates', M.candidateId, 'stage'].join('/');
const NH_PATH = ['/v1/candidates', N.candidateId, ['not', 'hired'].join('-')].join('/');

/**
 * The signed-in probes (AC-4): a second copy of each write, the move with another stage, another reason, no key, or for another candidate,
 * the Not hired with another reason, a third write, an AI route, and the reads the journey must not answer (a candidate record, offers,
 * interviews, the Not hired list, the old system's list).
 */
export const SIGNED: ReadonlyArray<readonly [string, string, string, unknown, { after?: string; key?: boolean }]> = [
  ['a second copy of the move', 'PUT', MOVE_PATH, M.body, { after: `PUT ${MOVE_PATH}` }],
  ['the move to another stage', 'PUT', MOVE_PATH, { ...M.body, to: 'INTERVIEW' }, { key: true }],
  ['the move with another reason', 'PUT', MOVE_PATH, { ...M.body, reason: 'probe' }, { key: true }],
  ['the move without an Idempotency-Key', 'PUT', MOVE_PATH, M.body, {}],
  ['a move of another candidate', 'PUT', ['/v1/candidates', 'sunbird-lwazi-ndlovu', 'stage'].join('/'), M.body, { key: true }],
  ['the Not hired with another reason', 'POST', NH_PATH, { reason: 'NOT_RIGHT_SKILLS' }, { after: `PUT ${MOVE_PATH}` }],
  ['a second copy of the Not hired', 'POST', NH_PATH, N.body, { after: `POST ${NH_PATH}` }],
  ['a third write (close the role)', 'POST', ['/v1/roles', ROLE, 'close'].join('/'), {}, {}],
  ['an AI route', 'GET', '/v1/ai/summary', undefined, {}],
  ['a candidate record', 'GET', `/v1/candidates/${M.candidateId}`, undefined, {}],
  ['an offers read', 'GET', `/v1/offers?candidate_id=${R.id}`, undefined, {}],
  ['an interviews read', 'GET', `/v1/candidates/${R.id}/interviews`, undefined, {}],
  ['the Not hired list', 'GET', `/v1/candidates?role_id=${ROLE}&stage=NOT_HIRED&limit=100`, undefined, {}],
  ['the old system\'s list', 'GET', '/v1/candidates/old-system', undefined, {}],
];
