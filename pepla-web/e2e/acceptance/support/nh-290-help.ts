import { CARD as SCHEDULE, watcher as scheduleWatcher } from './nh-288-help';

/**
 * NH-290 step B · Help pictures: Cancel an interview (lock acceptance-lock/nh-290-help).
 * Spec: /mnt/project-files/onboarding-cards/specs/NH-290.md, "Step B" (8 Dec 2026, spec check passed in 2 rounds), D-290.12 and D-290.13.
 * Where the spec is silent, cards/nh-290-help.md says what these tests take (T-C1 up).
 *
 * This file reuses support/nh-288-help.ts as it is (the schedule card's data, the recorder's `watcher`, the forbidden routes, the API
 * addresses) and adds only what is new here: the card's three new exports (CARD), the folder and pictures, and a second recorder
 * script (`STATE`) that records, at each picture, what `watcher` does not: which buttons are off and what menu is open.
 * Nothing here calls an AI service or any AWS service.
 */

export const FOLDER = 'cancel-an-interview';
export const PICTURES = ['01-close-actions', '02-dialog-filled', '03-interview-cancelled'] as const;

const ZANELE = SCHEDULE.HELP_ZANELE_RECORD.id;
/** The interview the schedule pictures booked: Pieter cancels this one (D-290.12). */
const BOOKED = SCHEDULE.HELP_ZANELE_INTERVIEWS.after.interviews[0];

/**
 * The new exports of e2e/fixtures/help-company.ts, exactly. The reason is the dialog's word for `CANDIDATE_ASKED` (approved 25 Nov; AC-B5
 * checks it against the dialog's own table). The answer is the server's: `{ interview_id, status, sequence }` with the sequence raised by
 * one (lambda/scheduleInterview/int01.mjs). After the cancel the same interview is `CANCELLED`, its reason and the name of the person
 * who closed it are set, and every `can` is false.
 */
export const CARD = {
  HELP_CANCEL_FORM: { reason: 'Candidate asked' },
  HELP_CANCEL_ACTION: {
    candidateId: ZANELE,
    interviewId: BOOKED.id,
    body: { action: 'cancel', reason: 'CANDIDATE_ASKED' },
    answer: { interview_id: BOOKED.id, status: 'CANCELLED', sequence: 2 },
  },
  HELP_ZANELE_INTERVIEWS_CANCELLED: {
    interviews: [{
      ...BOOKED,
      status: 'CANCELLED',
      sequence: 2,
      closed_reason: 'CANDIDATE_ASKED',
      closed_by_name: 'Pieter van Wyk',
      closed_at: '2026-03-02T09:00:00+02:00',
      can: { reschedule: false, cancel: false, did_not_happen: false, mark_done: false, capture_feedback: false },
    }],
    required: { done: 0, total: 1 },
  },
};
/** The keys of the interview that the cancel changes; every other key stays as the schedule pictures left it. */
export const CHANGED_BY_CANCEL = ['status', 'sequence', 'closed_reason', 'closed_by_name', 'closed_at', 'can'] as const;

/** The reads the journey must make, besides the sign-in: the record and the interviews tab (step 0, 8 Dec 2026). */
export const MUST = [`talent GET /v1/candidates/${ZANELE}`, `talent GET /v1/candidates/${ZANELE}/interviews`] as const;

// ---------------------------------------------------------------- the recorder's second script

/**
 * More recorder script, after nh-288-help's `watcher`. It sends "state" (JSON) every time the help caption is taken down, which
 * `help.shot` does right before a picture: the visible buttons (name, role, whether off, whether open, where), the open menus with their
 * items, the radio buttons with their choice, and whether a dialog is open. When the dialog is open only its own buttons are listed.
 * `probe` (AC-B4): the first time the page itself sends a PATCH to an interview, the script sends one more, with the page's own
 * Authorization header, carrying `PROBE_BODY`: a cancel with another reason.
 */
const STATE = `
(() => {
  const flat = (s) => String(s || '').replace(/\\s+/g, ' ').trim();
  const visible = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
  const place = (el) => {
    const r = el.getBoundingClientRect();
    const inside = r.left >= -0.5 && r.top >= -0.5 && r.right <= window.innerWidth + 0.5 && r.bottom <= window.innerHeight + 0.5;
    const points = [[r.left + r.width / 2, r.top + Math.min(r.height / 2, 8)], [r.left + r.width / 2, r.bottom - Math.min(r.height / 2, 8)], [r.left + Math.min(8, r.width / 2), r.top + r.height / 2], [r.right - Math.min(8, r.width / 2), r.top + r.height / 2]];
    const uncovered = inside && points.every(([x, y]) => { const hit = document.elementFromPoint(x, y); return !!hit && (hit === el || el.contains(hit) || (hit.control === el) || (hit.closest('label') && hit.closest('label').control === el)); });
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), inside, uncovered };
  };
  const nameOf = (el) => flat(el.getAttribute('aria-label') || el.textContent);
  let up = false;
  setInterval(() => {
    if (!document.body) return;
    const c = document.getElementById('__help_caption');
    const now = !!c && c.style.display !== 'none';
    if (up && !now) {
      const dialog = [...document.querySelectorAll('[role=dialog]')].find(visible) || null;
      const root = dialog || document;
      const buttons = [...root.querySelectorAll('button')].filter(visible).map((b) => ({ name: nameOf(b), off: b.disabled || b.getAttribute('aria-disabled') === 'true', expanded: b.getAttribute('aria-expanded'), role: b.getAttribute('role'), footer: !!b.closest('.pp-modal-dialog__footer'), ...place(b) }));
      const menus = [...document.querySelectorAll('[role=menu]')].filter(visible).map((m) => ({ ...place(m), items: [...m.querySelectorAll('[role^=menuitem]')].filter(visible).map((i) => ({ name: nameOf(i), ...place(i) })) }));
      const radios = [...root.querySelectorAll('input[type=radio]')].filter(visible).map((r) => ({ name: flat(r.labels && r.labels[0] ? r.labels[0].textContent : ''), checked: r.checked, ...place(r) }));
      send('state', JSON.stringify({ dialog: !!dialog, buttons, menus, radios }));
    }
    up = now;
  }, 40);
})();`;

const PROBE_BODY = JSON.stringify({ action: 'cancel', reason: 'PANEL_NOT_AVAILABLE' });
/** Runs on every page: the page's own interview PATCH is followed by a second one with another body (fetch and XHR both). */
export const PATCH_PROBE = `
(() => {
  const isPatch = (m, u) => String(m).toUpperCase() === 'PATCH' && /\\/v1\\/candidates\\/[^/]+\\/interviews\\/[^/?]+$/.test(new URL(u, location.href).pathname);
  let sent = false;
  const again = (u, headers) => { if (sent) return; sent = true; window.__realFetch(u, { method: 'PATCH', headers, body: ${JSON.stringify(PROBE_BODY)} }).catch(() => {}); };
  window.__realFetch = window.fetch.bind(window);
  const f = window.fetch;
  window.fetch = function (input, init) {
    const u = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const m = (init && init.method) || (input instanceof Request ? input.method : 'GET');
    if (isPatch(m, u)) { const h = new Headers((init && init.headers) || (input instanceof Request ? input.headers : undefined)); again(new URL(u, location.href).href, h); }
    return f.apply(window, arguments);
  };
  const open = XMLHttpRequest.prototype.open;
  const setHeader = XMLHttpRequest.prototype.setRequestHeader;
  const xsend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (m, u) { this.__m = m; this.__u = new URL(u, location.href).href; this.__h = new Headers(); return open.apply(this, arguments); };
  XMLHttpRequest.prototype.setRequestHeader = function (k, v) { try { this.__h.set(k, v); } catch (e) {} return setHeader.apply(this, arguments); };
  XMLHttpRequest.prototype.send = function () { if (isPatch(this.__m, this.__u)) again(this.__u, this.__h); return xsend.apply(this, arguments); };
})();`;

/** The recorder script of the help run: nh-288-help's watcher (requests, answers, facts at each picture) and the state script. */
export const watcher = (texts: readonly string[] = []): string => `${scheduleWatcher(texts)}\n${STATE}`;

export type Place = { top: number; bottom: number; inside: boolean; uncovered: boolean };
export type State = {
  dialog: boolean;
  buttons: Array<Place & { name: string; off: boolean; expanded: string | null; role: string | null; footer: boolean }>;
  menus: Array<Place & { items: Array<Place & { name: string }> }>;
  radios: Array<Place & { name: string; checked: boolean }>;
};
