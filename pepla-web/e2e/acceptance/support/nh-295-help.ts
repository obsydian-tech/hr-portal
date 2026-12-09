import { CARD as GUEST_CARD } from './int-ui-04.3';
import { CARD as SCHEDULE, TALENT_API, watcher as scheduleWatcher } from './nh-288-help';

/**
 * NH-295 step B · Help pictures: Read the panel scores (lock acceptance-lock/nh-295-help).
 * Spec: /mnt/project-files/onboarding-cards/specs/NH-295.md, "Step B" (9 Dec 2026, spec check passed in 2 rounds), D-295.7, D-295.8, D-295.10.
 * Where the spec is silent, cards/nh-295-help.md says what these tests take (T-S1 up).
 *
 * This file reuses support/nh-288-help.ts as it is (the schedule card's data, the recorder's `watcher`, the forbidden routes, the API
 * addresses) and adds only what is new here: the card's three new exports (CARD), the two votes they come from (VOTES), the folder and
 * picture, a second recorder script (`STATE`) that records, at the picture, where the "Panel scores" block and each of its lines sit and
 * what the page clock says, and the signed-in probes of AC-B4. Nothing here calls an AI service or any AWS service.
 */

export const FOLDER = 'read-the-panel-scores';
export const PICTURES = ['01-panel-scores'] as const;

const ZANELE = SCHEDULE.HELP_ZANELE_RECORD.id;
/** The interview the schedule pictures booked: it has happened and is Done (D-295.7). */
const BOOKED = SCHEDULE.HELP_ZANELE_INTERVIEWS.after.interviews[0];
/** The panel person the schedule chose (Ayesha Patel), as the booked interview names her. */
const CHOSEN = BOOKED.panel[0];
/** The guest of the guest-link pictures, as the server names a guest voter (`GUEST#` and 16 characters; made up, never shown). */
const GUEST_VOTER = 'GUEST#sunbird-guest-01';
const C = GUEST_CARD.answer.criteria;
const by = (n: readonly [number, number, number, number]) => ({ [C[0].key]: n[0], [C[1].key]: n[1], [C[2].key]: n[2], [C[3].key]: n[3] });

/**
 * The two votes of the story (D-295.8), new format (scale 1 to 5, no `legacy`), no comment, given on 3 Mar 2026 after the interview's start
 * (11:30 and 12:15 in Johannesburg). AC-B5 works the scores answer out from these with lambda/shared/scoring.mjs, as `sheet()` does.
 */
export const VOTES = [
  { voterId: CHOSEN.person_id, rating: 'YES', scores: by([4, 3, 4, 3]), createdAt: '2026-03-03T09:30:00.000Z' },
  { voterId: GUEST_VOTER, rating: 'STRONG_YES', scores: by([5, 4, 5, 4]), createdAt: '2026-03-03T10:15:00.000Z' },
] as const;

/**
 * The new exports of e2e/fixtures/help-company.ts, exactly (T-S2).
 * - HELP_SCORES_TODAY: the page clock of the picture, the morning after the interview. HELP_TODAY (2 Mar) is not changed.
 * - HELP_ZANELE_INTERVIEWS_DONE: the interviews read the morning after, as lambda/scheduleInterview/index.js and interview-view.mjs give it to
 *   a Recruiter: the booked interview, `COMPLETED` by itself when the last vote came in (interview-scoring.mjs R-19: nobody closed it, so
 *   no reason, closer or close time; the sequence stays 1), every `can` false (it is Done), the panel person's line and the guest's line
 *   each with feedback given and their vote's rating and overall, the raw votes as the read sends them, and `required` unchanged (T-S3).
 * - HELP_ZANELE_SCORES: the scores read (GET /v1/candidates/{id}/scores), as lambda/submitVote/rec07.mjs `sheet()` gives it to a Recruiter.
 */
export const CARD = {
  HELP_SCORES_TODAY: new Date('2026-03-04T09:00:00+02:00'),
  HELP_ZANELE_INTERVIEWS_DONE: {
    interviews: [{
      ...BOOKED,
      status: 'COMPLETED',
      can: { reschedule: false, cancel: false, did_not_happen: false, mark_done: false, capture_feedback: false },
      panel: [
        { ...CHOSEN, feedback: 'GIVEN', due_at: null, vote: { rating: 'YES', overall: 3.5, on_behalf_by_name: null } },
        { kind: 'GUEST', name: null, feedback: 'GIVEN', due_at: null, email: null, vote: { rating: 'STRONG_YES', overall: 4.5, on_behalf_by_name: null } },
      ],
      votes: VOTES.map((v) => ({ voterId: v.voterId, rating: v.rating, weightedScore: null, interviewId: BOOKED.id, submittedAt: v.createdAt, submittedByTA: null, scores: v.scores, comment: null })),
    }],
    required: SCHEDULE.HELP_ZANELE_INTERVIEWS.after.required,
  },
  HELP_ZANELE_SCORES: {
    candidate_id: ZANELE,
    final_score: 4,
    interviews: [{
      interview_id: BOOKED.id,
      interview_type: BOOKED.type,
      scheduled_at: BOOKED.at,
      criteria: [
        { key: C[0].key, label: C[0].label, mean: 4.5 },
        { key: C[1].key, label: C[1].label, mean: 3.5 },
        { key: C[2].key, label: C[2].label, mean: 4.5 },
        { key: C[3].key, label: C[3].label, mean: 3.5 },
      ],
      overall: 4,
      vote_count: 2,
      pending_count: 0,
      split: false,
      consensus: 0.5,
      votes: VOTES.map((v) => ({ voter_id: v.voterId, scores: v.scores, rating: v.rating, comment: null, on_behalf: false, entered_by: null, submitted_at: v.createdAt })),
    }],
  },
};
/** The keys of the booked interview that its being done changes; every other key stays as the schedule pictures left it. */
export const CHANGED_BY_DONE = ['status', 'can', 'panel', 'votes'] as const;

/** What the block must read (spec step B "Numbers"): the overall, the decisions line, and one row per criterion in the answer's order. */
export const READS = {
  overall: '4.0',
  decisions: '1 Strong yes · 1 Yes',
  rows: ['Technical 4.5 out of 5', 'Communication 3.5 out of 5', 'Cultural fit 4.5 out of 5', 'Problem solving 3.5 out of 5'],
} as const;

/** The reads the journey must make, besides the sign-in: the record, the interviews tab and the scores (step 0, 9 Dec 2026). */
export const MUST = [
  `talent GET /v1/candidates/${ZANELE}`,
  `talent GET /v1/candidates/${ZANELE}/interviews`,
  `talent GET /v1/candidates/${ZANELE}/scores`,
] as const;

// ---------------------------------------------------------------- the recorder's second script

/**
 * More recorder script, after nh-288-help's `watcher`. It sends "state" (JSON) every time the help caption is taken down, which `help.shot`
 * does right before a picture: the page clock (`Date.now()`), and for the group named "Panel scores" (its heading, by aria-labelledby):
 * where it sits, the text of the card it is in, where its heading, its overall number, "out of 5" and the decisions line sit, and each row
 * of its criteria list (text and place). `found` is false when no such group is visible.
 */
const STATE = `
(() => {
  const flat = (s) => String(s || '').replace(/\\s+/g, ' ').trim();
  const visible = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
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
  const textAt = (root, t) => [...root.querySelectorAll('*')].filter((e) => visible(e) && flat(e.textContent) === t && ![...e.children].some((k) => flat(k.textContent) === t)).pop() || null;
  const words = ${JSON.stringify({ overall: READS.overall, outOf: 'out of 5', decisions: READS.decisions })};
  let up = false;
  setInterval(() => {
    if (!document.body) return;
    const c = document.getElementById('__help_caption');
    const now = !!c && c.style.display !== 'none';
    if (up && !now) {
      const groups = [...document.querySelectorAll('[role=group]')].filter((g) => visible(g) && nameOf(g) === 'Panel scores');
      const g = groups[0] || null;
      const out = { now: Date.now(), groups: groups.length, found: !!g };
      if (g) {
        const heading = [...g.querySelectorAll('h1, h2, h3, h4, h5, h6, [role=heading]')].find((h) => visible(h) && flat(h.textContent) === 'Panel scores') || null;
        const card = g.parentElement && g.parentElement.closest('.pp-card');
        const list = [...g.querySelectorAll('ul, ol, [role=list]')].find((l) => visible(l) && l.getAttribute('aria-label') === 'Scores by criterion') || null;
        Object.assign(out, {
          block: place(g),
          text: flat(g.innerText),
          cardText: card ? flat(card.innerText) : '',
          heading: place(heading),
          overall: place(textAt(g, words.overall)),
          outOf: place(textAt(g, words.outOf)),
          decisions: place(textAt(g, words.decisions)),
          rows: list ? [...list.querySelectorAll('li')].filter(visible).map((li) => ({ text: flat(li.innerText), ...place(li) })) : [],
        });
      }
      send('state', JSON.stringify(out));
    }
    up = now;
  }, 40);
})();`;

/** The recorder script of the help run: nh-288-help's watcher (requests, answers, facts at each picture) and the state script. */
export const watcher = (texts: readonly string[] = []): string => `${scheduleWatcher(texts)}\n${STATE}`;

export type Place = { top: number; bottom: number; inside: boolean; uncovered: boolean };
export type State = {
  now: number;
  groups: number;
  found: boolean;
  block?: Place;
  text?: string;
  cardText?: string;
  heading?: Place | null;
  overall?: Place | null;
  outOf?: Place | null;
  decisions?: Place | null;
  rows?: Array<Place & { text: string }>;
};

// ---------------------------------------------------------------- the signed-in probes (AC-B4)

/**
 * A recorder script for one probe: the first time the page itself sends a signed-in request to the talent-flow API, the script sends one
 * more, `method` to `path` on the same API, with the page's own headers (so its sign-in) and `body`. A probe that is not signed in only
 * proves the journey refuses requests without a sign-in; these prove it refuses the request itself. Fetch and XHR both.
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

/** The signed-in probes: a scores read for another candidate, a people read with candidateId, an AI route, and one write of each kind. */
export const SIGNED: ReadonlyArray<readonly [string, string, string, unknown?]> = [
  ['the scores of another candidate', 'GET', '/v1/candidates/another-candidate/scores'],
  ['a people read with candidateId', 'GET', `/v1/panel-members?candidateId=${ZANELE}`],
  ['an AI route', 'GET', '/v1/ai/summary'],
  ['a vote (POST)', 'POST', `/v1/candidates/${ZANELE}/interviews/${BOOKED.id}/votes`, { scores: by([1, 1, 1, 1]), rating: 'STRONG_NO' }],
  ['a change to the interview (PATCH)', 'PATCH', `/v1/candidates/${ZANELE}/interviews/${BOOKED.id}`, { action: 'complete' }],
  ['a stage move (PUT)', 'PUT', `/v1/candidates/${ZANELE}/stage`, { to: 'OFFER', reason: 'probe' }],
];
