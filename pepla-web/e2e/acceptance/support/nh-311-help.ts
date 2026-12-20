import { AGENT_API, CARD as SCHEDULE, TALENT_API, watcher as scheduleWatcher } from './nh-288-help';
import { CARD as SCORES, VOTES as SCORES_VOTES } from './nh-295-help';

/**
 * NH-311 step B · Help pictures: Decide on a candidate (lock acceptance-lock/nh-311-help).
 * Spec: /mnt/project-files/onboarding-cards/specs/NH-311.md, "Step B" (10 Dec 2026, spec check passed in 2 rounds; freshness note 19 Dec),
 * decisions D-311.6 and D-311.10. Where the spec is silent, cards/nh-311-help.md says what these tests take (T-D1 up).
 *
 * The story: the morning of the panel scores pictures (HELP_SCORES_TODAY, 4 Mar 2026 09:00), Zanele Khumalo's Behavioral interview is Done
 * (NH-295) and so is her Phone screen, the one interview a junior must have, with Ayesha Patel, the panel person the schedule chose, who
 * gave feedback. Every required interview is done, so the record's next step is Offer with nothing in the way. Pieter van Wyk presses
 * Decide, picks Move to Offer, and the Move dialog opens with Offer chosen and the "Why?" box empty. Nothing is saved (D-311.6).
 *
 * This file reuses support/nh-288-help.ts (the recorder's `watcher`, the API addresses) and support/nh-295-help.ts (the Done Behavioral
 * interview, its scores, its two votes) as they are, and adds only what is new: the three new exports (CARD), the Phone screen vote they
 * come from (PHONE_VOTE), the folder and pictures, a second recorder script (`STATE`) that records at each picture what Decide and the
 * Move dialog show and where, and the signed-in probes of AC-B4. Nothing here calls an AI service or any AWS service.
 */

export const FOLDER = 'decide-on-a-candidate';
export const PICTURES = ['01-decide', '02-move-to-offer', '03-move-dialog'] as const;

const RECORD = SCHEDULE.HELP_ZANELE_RECORD;
const ZANELE = RECORD.id;
/** The Done Behavioral interview of the panel scores pictures, as NH-295's CARD has it. */
const BEHAVIORAL = SCORES.HELP_ZANELE_INTERVIEWS_DONE.interviews[0]!;
/** Ayesha Patel, the panel person the schedule chose, as the Done Behavioral interview names her (feedback given). */
const CHOSEN = BEHAVIORAL.panel[0] as (typeof BEHAVIORAL.panel)[0] & { person_id: string };
const PHONE_ID = 'sunbird-zanele-phone-screen';
const C = SCORES.HELP_ZANELE_SCORES.interviews[0]!.criteria;
const by = (n: readonly [number, number, number, number]) => ({ [C[0]!.key]: n[0], [C[1]!.key]: n[1], [C[2]!.key]: n[2], [C[3]!.key]: n[3] });

/**
 * Ayesha's vote on the Phone screen (T-D2): Yes, 4 on every criterion, no comment, new format, 2 Mar 2026 14:00 in Johannesburg, an hour
 * after the Phone screen started (13:00) and before the Behavioral interview. Made up.
 */
export const PHONE_VOTE = { voterId: CHOSEN.person_id, rating: 'YES', scores: by([4, 4, 4, 4]), createdAt: '2026-03-02T12:00:00.000Z' } as const;
/** The Phone screen as the interviews read sends it: the Behavioral entry's shape, with its own id, type, time, panel line and vote (T-D3). */
const PHONE = {
  ...BEHAVIORAL,
  id: PHONE_ID,
  type: 'PHONE_SCREEN',
  at: '2026-03-02T13:00:00+02:00',
  panel: [{ ...CHOSEN, vote: { rating: 'YES', overall: 4, on_behalf_by_name: null } }],
  votes: [{ voterId: PHONE_VOTE.voterId, rating: PHONE_VOTE.rating, weightedScore: null, interviewId: PHONE_ID, submittedAt: PHONE_VOTE.createdAt, submittedByTA: null, scores: PHONE_VOTE.scores, comment: null }],
};

/**
 * The new exports of e2e/fixtures/help-company.ts, exactly (T-D2, T-D3).
 * - HELP_ZANELE_RECORD_DECIDE: GET /v1/candidates/{id} once the Phone screen is Done: HELP_ZANELE_RECORD with the next step the server sends
 *   (lambda/getCandidate/index.js: from Interview to Offer, `blocker` null as every required interview is done). Nothing else changes.
 * - HELP_ZANELE_INTERVIEWS_DECIDE: GET /v1/candidates/{id}/interviews, oldest first as the server sorts them: the Phone screen, then the
 *   Done Behavioral interview exactly as the panel scores pictures have it; `required` 1 of 1 (a junior's one required type is done).
 * - HELP_ZANELE_SCORES_DECIDE: GET /v1/candidates/{id}/scores as lambda/submitVote/rec07.mjs sheet() gives it to a Recruiter: both Done
 *   interviews, oldest first; the Behavioral entry exactly as the panel scores pictures have it; the final score over both.
 */
export const CARD = {
  HELP_ZANELE_RECORD_DECIDE: { ...RECORD, next_step: { from: 'INTERVIEW', to: 'OFFER', blocker: null } },
  HELP_ZANELE_INTERVIEWS_DECIDE: { interviews: [PHONE, BEHAVIORAL], required: { done: 1, total: 1 } },
  HELP_ZANELE_SCORES_DECIDE: {
    candidate_id: ZANELE,
    final_score: 4,
    interviews: [
      {
        interview_id: PHONE_ID,
        interview_type: 'PHONE_SCREEN',
        scheduled_at: PHONE.at,
        criteria: C.map((c) => ({ key: c.key, label: c.label, mean: 4 })),
        overall: 4,
        vote_count: 1,
        pending_count: 0,
        split: false,
        consensus: 1,
        votes: [{ voter_id: PHONE_VOTE.voterId, scores: PHONE_VOTE.scores, rating: PHONE_VOTE.rating, comment: null, on_behalf: false, entered_by: null, submitted_at: PHONE_VOTE.createdAt }],
      },
      SCORES.HELP_ZANELE_SCORES.interviews[0]!,
    ],
  },
};
/** The keys of the Phone screen that differ from the Behavioral entry it is shaped on; every other key is the same. */
export const PHONE_DIFFERS = ['id', 'type', 'at', 'panel', 'votes'] as const;
export { BEHAVIORAL, PHONE_ID, SCORES_VOTES };

/** The words the pictures show (spec step B and the INT-UI-06 words, support/int-ui/decide.ts DW; the Move dialog's own words). */
export const SHOWS = {
  title: `Decide on ${RECORD.firstName} ${RECORD.lastName}`,
  required: '1 of 1 required interviews done',
  choices: ['Move to Offer', 'Book another interview', 'Not hired'],
  confirmBefore: 'Decide',
  confirmAfter: 'Move to Offer',
  dialog: `Move ${RECORD.firstName}`,
  moveTo: 'Move to',
  offer: 'Offer',
  why: 'Why? (required)',
  move: 'Move',
  overall: '4.0',
} as const;
/** Lines no picture may show (a loading, failed or refused state, a blocked Move to Offer, an empty word). */
export const NEVER = ['Every required interview must be done first.', 'Loading the panel scores', 'Panel scores could not be loaded.', 'This candidate could not be loaded.', 'Your change could not be saved', 'Try again', 'undefined', 'NaN', 'null'] as const;

/** The reads the journey must make, besides the sign-in: the record, the interviews tab and the scores. */
export const MUST = [
  `talent GET /v1/candidates/${ZANELE}`,
  `talent GET /v1/candidates/${ZANELE}/interviews`,
  `talent GET /v1/candidates/${ZANELE}/scores`,
] as const;

// ---------------------------------------------------------------- the recorder's second script

/**
 * More recorder script, after nh-288-help's `watcher`. It sends "state" (JSON) every time the help caption is taken down, which `help.shot`
 * does right before a picture: the page clock, and
 * - `decide`: Decide as it is open (the dialog named "Decide on …" at desktop, the level 1 heading "Decide on …" in main at phone), or null:
 *   where its title sits, its radios in order (label without description, description, checked, disabled, place), its buttons (words,
 *   disabled, place), whether its "Panel scores" block or scorecard is there (overall words and place), and its whole text;
 * - `move`: the Move dialog ("Move {first name}") or null: its title, the "Move to" choice (the chosen option's words), the "Why?" box (value),
 *   its buttons (words, disabled), each with its place, and its whole text;
 * - `required`: every visible element whose whole text is "{n} of {m} required interviews done", with its text and place.
 * A place is { top, bottom, inside, uncovered }: wholly inside the window, and nothing on top of it (the top bar, a dimming layer, the caption).
 */
const STATE = `
(() => {
  const flat = (s) => String(s || '').replace(/[\\s\\u00a0]+/g, ' ').trim();
  const visible = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
  const place = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const inside = r.left >= -0.5 && r.top >= -0.5 && r.right <= window.innerWidth + 0.5 && r.bottom <= window.innerHeight + 0.5;
    const points = [[r.left + r.width / 2, r.top + Math.min(r.height / 2, 8)], [r.left + r.width / 2, r.bottom - Math.min(r.height / 2, 8)], [r.left + Math.min(8, r.width / 2), r.top + r.height / 2], [r.right - Math.min(8, r.width / 2), r.top + r.height / 2]];
    const mine = (hit) => !!hit && (hit === el || el.contains(hit) || hit.control === el || (hit.closest('label') && (hit.closest('label').control === el || hit.closest('label').contains(el))));
    const uncovered = inside && points.every(([x, y]) => mine(document.elementFromPoint(x, y)));
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), inside, uncovered };
  };
  const nameOf = (el) => {
    const by = el.getAttribute('aria-labelledby');
    if (by) return flat(by.split(/\\s+/).map((id) => (document.getElementById(id) || {}).textContent || '').join(' '));
    return flat(el.getAttribute('aria-label'));
  };
  const labelOf = (input) => {
    const label = (input.id && document.querySelector('label[for="' + input.id + '"]')) || input.closest('label');
    if (!label) return { text: flat(input.getAttribute('aria-label')), el: input };
    const copy = label.cloneNode(true);
    copy.querySelectorAll('.pp-radio__description').forEach((x) => x.remove());
    return { text: flat(copy.textContent), el: label };
  };
  const describedOf = (input) => {
    const ids = (input.getAttribute('aria-describedby') || '').split(/\\s+/).filter(Boolean);
    const label = (input.id && document.querySelector('label[for="' + input.id + '"]')) || input.closest('label');
    const part = label && label.querySelector('.pp-radio__description');
    return [...new Set([...ids.map((id) => flat((document.getElementById(id) || {}).textContent)), ...(part ? [flat(part.textContent)] : [])].filter(Boolean))].join(' ');
  };
  const buttons = (root) => [...root.querySelectorAll('button')].filter(visible).map((b) => ({ words: flat(b.textContent) || flat(b.getAttribute('aria-label')), disabled: b.disabled || b.getAttribute('aria-disabled') === 'true', ...place(b) }));
  const TITLE = /^Decide on /;
  const decideRoot = () => {
    const d = [...document.querySelectorAll('[role=dialog]')].filter(visible).find((x) => TITLE.test(nameOf(x)));
    if (d) return { root: d, title: [...d.querySelectorAll('h1, h2, h3, [role=heading]')].find((h) => visible(h) && TITLE.test(flat(h.textContent))) || null, kind: 'drawer' };
    const main = document.querySelector('main');
    const h = main && [...main.querySelectorAll('h1')].find((x) => visible(x) && TITLE.test(flat(x.textContent)));
    return h ? { root: main, title: h, kind: 'page' } : null;
  };
  let up = false;
  setInterval(() => {
    if (!document.body) return;
    const c = document.getElementById('__help_caption');
    const now = !!c && c.style.display !== 'none';
    if (up && !now) {
      const out = { now: Date.now(), decide: null, move: null, required: [] };
      const d = decideRoot();
      if (d) {
        const radios = [...d.root.querySelectorAll('input[type=radio]')].filter((r) => visible(r) || visible(labelOf(r).el));
        const group = d.root.querySelector('[role=radiogroup]');
        const card = [...d.root.querySelectorAll('[role=group]')].find((g) => visible(g) && nameOf(g) === 'Panel scores') || [...d.root.querySelectorAll('.pp-scorecard')].find(visible) || null;
        const overall = card ? [...card.querySelectorAll('*')].filter((e) => visible(e) && flat(e.textContent) === ${JSON.stringify(SHOWS.overall)} && ![...e.children].some((k) => flat(k.textContent) === ${JSON.stringify(SHOWS.overall)})).pop() || null : null;
        out.decide = {
          kind: d.kind,
          title: d.title ? flat(d.title.textContent) : '',
          titlePlace: place(d.title),
          group: group ? nameOf(group) : null,
          radios: radios.map((r) => { const l = labelOf(r); return { label: l.text, description: describedOf(r), checked: r.checked, disabled: r.disabled, ...place(l.el) }; }),
          buttons: buttons(d.root).filter((b) => !b.words || b.words !== ''),
          scores: !!card,
          scoresPlace: place(card),
          overall: overall ? flat(overall.textContent) : null,
          overallPlace: place(overall),
          text: flat(d.root.innerText),
        };
      }
      const m = [...document.querySelectorAll('[role=dialog]')].filter(visible).find((x) => /^Move /.test(nameOf(x)));
      if (m) {
        const field = (label) => { const l = [...m.querySelectorAll('label')].find((x) => flat(x.textContent) === label); const el = l && (l.control || (l.htmlFor && document.getElementById(l.htmlFor))); return el || null; };
        const sel = field(${JSON.stringify(SHOWS.moveTo)});
        const why = field(${JSON.stringify(SHOWS.why)});
        const heading = [...m.querySelectorAll('h1, h2, h3, [role=heading]')].find(visible) || null;
        out.move = {
          name: nameOf(m),
          title: heading ? flat(heading.textContent) : '',
          titlePlace: place(heading),
          to: sel ? (sel instanceof HTMLSelectElement ? flat(sel.selectedOptions[0] && sel.selectedOptions[0].textContent) : flat(sel.value || sel.textContent)) : null,
          toPlace: place(sel),
          why: why ? why.value : null,
          whyPlace: place(why),
          buttons: buttons(m),
          text: flat(m.innerText),
        };
      }
      out.required = [...document.querySelectorAll('body *')].filter((e) => visible(e) && /^\\d+ of \\d+ required interviews done$/.test(flat(e.textContent)) && ![...e.children].some((k) => flat(k.textContent) === flat(e.textContent))).map((e) => ({ text: flat(e.textContent), inDecide: !!(d && d.root.contains(e)), ...place(e) }));
      send('state', JSON.stringify(out));
    }
    up = now;
  }, 40);
})();`;

/** The recorder script of the help run: nh-288-help's watcher (requests, answers, facts at each picture) and the state script. */
export const watcher = (texts: readonly string[] = []): string => `${scheduleWatcher(texts)}\n${STATE}`;

export type Place = { top: number; bottom: number; inside: boolean; uncovered: boolean };
export type Button = Place & { words: string; disabled: boolean };
export type State = {
  now: number;
  decide: null | {
    kind: 'drawer' | 'page';
    title: string;
    titlePlace: Place | null;
    group: string | null;
    radios: Array<Place & { label: string; description: string; checked: boolean; disabled: boolean }>;
    buttons: Button[];
    scores: boolean;
    scoresPlace: Place | null;
    overall: string | null;
    overallPlace: Place | null;
    text: string;
  };
  move: null | { name: string; title: string; titlePlace: Place | null; to: string | null; toPlace: Place | null; why: string | null; whyPlace: Place | null; buttons: Button[]; text: string };
  required: Array<Place & { text: string; inDecide: boolean }>;
};

// ---------------------------------------------------------------- the signed-in probes (AC-B4)

/**
 * A recorder script for one probe: the first time the page itself sends a signed-in request to the talent-flow API, the script sends one
 * more, `method` to `path` on the same API, with the page's own headers (so its sign-in) and `body`, and an Idempotency-Key as the page's
 * writes carry one. A probe that is not signed in only proves the journey refuses requests without a sign-in; these prove it refuses the
 * request itself. Fetch and XHR both.
 */
export const signedProbe = (method: string, path: string, body?: unknown): string => `
(() => {
  const api = ${JSON.stringify(new URL(TALENT_API).origin)};
  let sent = false;
  const again = (headers) => {
    if (sent) return; sent = true;
    const init = { method: ${JSON.stringify(method)}, headers };
    ${body === undefined ? '' : `init.body = ${JSON.stringify(JSON.stringify(body))}; headers.set('content-type', 'application/json'); headers.set('idempotency-key', 'nh-311-help-probe');`}
    setTimeout(() => window.__probeFetch(${JSON.stringify(path.startsWith('https://') ? path : new URL(TALENT_API).origin + path)}, init).catch(() => {}), 0);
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

/** The signed-in probes: another candidate's record, a people read with candidateId, an AI route, an Ask Batsi chats read (on the agent API), and every write the story comes near. */
export const SIGNED: ReadonlyArray<readonly [string, string, string, unknown?]> = [
  ['the record of another candidate', 'GET', '/v1/candidates/another-candidate'],
  ['a people read with candidateId', 'GET', `/v1/panel-members?candidateId=${ZANELE}`],
  ['an AI route', 'GET', '/v1/ai/summary'],
  ['an Ask Batsi chats read', 'GET', `${AGENT_API}/v1/chats`],
  ['the move to Offer (PUT)', 'PUT', `/v1/candidates/${ZANELE}/stage`, { to: 'OFFER', reason: 'probe' }],
  ['a Not hired (POST)', 'POST', `/v1/candidates/${ZANELE}/not-hired`, { reason: 'NOT_RIGHT_EXPERIENCE' }],
  ['a change to the interview (PATCH)', 'PATCH', `/v1/candidates/${ZANELE}/interviews/${BEHAVIORAL.id}`, { action: 'complete' }],
];
