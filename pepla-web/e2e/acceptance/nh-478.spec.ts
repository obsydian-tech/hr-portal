import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ON_DEV, expect, test } from './support/fixtures';
import { REPO } from './support/rec-14/lambda-harness';
import {
  RACE_FILE, changed, guestRead, guestVote, guestVoter, hashOf, interviewRow, linkRow, makeLink, read, token, voteRow, type IvSpec,
} from './support/int-01/world';
import { CLOCK } from './support/rec-15/world';
import {
  HOOKS, H, K4, P, SECRET, TABLE, W, act, av, book, emailsOf, ivRow, plain, rowsOf, withCompanyName, withPanel, withRows, world, type Caller, type Run, type Tables,
} from './support/int-04/world';

/**
 * NH-478 · Guests' email addresses on scoring links are never deleted (red, small). Spec: onboarding-cards/specs/NH-478.md (AC-1 to AC-8,
 * D-478.1 to D-478.6), spec check passed in two rounds. Card notes and pinned choices T-478.x: cards/nh-478.md.
 *
 * Every test but AC-3's table read and AC-8 runs the real handlers (scheduleInterview, generateScoringLink, submitVoteByToken) in a fresh
 * Node process each, against REC-14's fake AWS over INT-04's world (company A's interview emails ON, candidate `book`, a fixed clock).
 * None of those support files is changed. The fake does not delete rows by date, as AWS does: "the row is gone" is a table without it.
 *
 * No screen width: every test runs once, at 1280. No pepla-dev test (spec). Nothing calls AWS or any AI.
 */
const CARD = 'nh-478';
const once = () => {
  test.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS or reads files.');
  test.skip(test.info().project.name !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
  test.setTimeout(240_000);
};

const FIELD = 'view_expires_at';
const DAY = 86_400;
const KEEP = 30 * DAY;
const CAND = K4.book;
const IV = 'a4780000-0000-4000-8000-000000000001';
const RAW = token(4781);
const FUT = H(48);
const PAST = H(-2);
const FAR = H(48 + 60 * 24);
/** Whole seconds of a time. */
const secs = (iso: string) => Math.floor(Date.parse(iso) / 1000);
/** The end of a link for an interview at `at`: 7 days later. */
const endFor = (at: string) => new Date(Date.parse(at) + 7 * DAY * 1000).toISOString();
/** The same time with half a second on it, so a date that is not cut to whole seconds shows. */
const half = (iso: string) => iso.replace(/\.\d{3}Z$/, '.500Z');

const RES = (o: Record<string, unknown>) => ({ action: 'reschedule', ...o });
const CANCEL = { action: 'cancel', reason: 'CANDIDATE_ASKED' };
const DNH = { action: 'did_not_happen', reason: 'CANDIDATE_DID_NOT_COME' };
const DONE = { action: 'complete', reason: 'FEEDBACK_GIVEN_ANOTHER_WAY' };
const BOOKING = (at: string) => ({ type: 'TECHNICAL', at, length_minutes: 60, where: 'IN_PERSON', place: SECRET.place, panel: [P.p1], guest_email: SECRET.guest });

// ---------------------------------------------------------------- the world

const LINK_KEY = (raw: string) => `SCORING_LINK#${hashOf(raw)}`;
/** A guest's link row; `dated` puts the deletion date on it that this card's build writes (30 days after its end). */
function link(raw: string, at: string, dated: boolean, o: { used?: string; iv?: string; cand?: string } = {}) {
  const row = plain(linkRow(raw, o.cand ?? CAND, o.iv ?? IV, at, { email: SECRET.guest, used: o.used ?? null }));
  return av({ ...row, ttl: secs(row['expires_at']) + KEEP, ...(dated ? { [FIELD]: secs(row['expires_at']) + KEEP } : {}) });
}
/** One open interview of `book` with a guest. row: 'dated' (as built), 'old' (saved before this card) or 'gone' (deleted). */
function open(row: 'dated' | 'old' | 'gone', at: string, o: { emails?: 'ON' | 'OFF'; iv?: Partial<IvSpec>; used?: string } = {}): Tables {
  // Two other guests' links that no request here is about: one with a date, one saved before this card.
  const rows = [
    interviewRow({ id: IV, cand: CAND, at, panel: [P.p1], guest: RAW, ...o.iv }),
    link(token(91), FUT, true, { cand: K4.two, iv: 'other-1' }), link(token(92), FUT, false, { cand: K4.two, iv: 'other-2' }),
  ];
  if (row !== 'gone') rows.push(link(RAW, at, row === 'dated', { used: o.used }));
  return withPanel(withRows(world(), rows), { interview_emails: o.emails ?? 'ON' });
}

// ---------------------------------------------------------------- reading a run

const statusOf = (r: Run) => r.response?.statusCode as number | undefined;
const bodyOf = (r: Run) => { try { return JSON.parse(r.response?.body ?? 'null'); } catch { return r.response?.body; } };
const say = (r: Run) => `${statusOf(r)} ${JSON.stringify(bodyOf(r)).slice(0, 300)}${r.error ? ` (threw ${r.error.name}: ${String(r.error.message).slice(0, 200)})` : ''}`;
const linkRowsOf = (t: Tables) => rowsOf(t, TABLE.state).filter((x) => String(x['PK']).startsWith('SCORING_LINK#'));
const linkAt = (t: Tables, pk: string) => linkRowsOf(t).find((x) => x['PK'] === pk);
const ivNow = (t: Tables, id = IV) => ivRow(t, CAND, id) as Record<string, any>;
const without = (row: Record<string, any> | undefined, keys: string[]) => Object.fromEntries(Object.entries(row ?? {}).filter(([k]) => !keys.includes(k)));

/** The one link row a run made; its end and its deletion date are as they should be. */
function madeLink(before: Tables, r: Run, end: string, label: string): Record<string, any> {
  const had = new Set(linkRowsOf(before).map((x) => x['PK']));
  const made = linkRowsOf(r.tables).filter((x) => !had.has(x['PK']));
  expect(made.length, `${label}: one new link row`).toBe(1);
  const row = made[0]!;
  expect.soft(row['guest_email'], `${label}: the new row holds an address`).toBeTruthy();
  expect.soft(row['expires_at'], `${label}: the new link's end`).toBe(end);
  // toBe on a number: a date kept as text, in milliseconds or with a part of a second fails here.
  expect.soft(row[FIELD], `${label}: ${FIELD} is 30 days after the link's own end, in whole seconds`).toBe(secs(end) + KEEP);
  return row;
}
/** No link row other than the ones named moved, came or went. */
function othersStay(before: Tables, r: Run, but: string[], label: string) {
  const rest = (t: Tables) => linkRowsOf(t).filter((x) => !but.includes(String(x['PK']))).map((x) => JSON.stringify(x)).sort();
  expect.soft(rest(r.tables), `${label}: every other link row is as it was`).toEqual(rest(before));
}
/** The raw token in the guest's email of a run (E2: a new guest, E4G: a kept guest). */
function tokenSent(r: Run, label: string): string {
  const all = [...new Set(emailsOf(r).flatMap((m: any) => [...JSON.stringify(m).matchAll(/score#token=([A-Za-z0-9_-]{20,128})/g)].map((x) => x[1]!)))];
  expect(all.length, `${label}: the guest's email holds one link`).toBe(1);
  return all[0]!;
}

/** A guest's score on every criterion the link itself lists, at `now`. */
function scoreWith(raw: string, t: Tables, now: string, listed: Tables = t, listedAt = now): Run {
  const criteria = (bodyOf(guestRead(raw, listed, { now: listedAt }))?.criteria ?? []) as { key: string }[];
  return guestVote(raw, { scores: Object.fromEntries(criteria.map((c) => [c.key, 4])), rating: 'YES' }, t, { now });
}

// ---------------------------------------------------------------- the ways a link is moved or stopped (AC-4 and AC-6)

type Way = { name: string; at: string; body: unknown; emails: 'ON' | 'OFF'; now?: string; end: string; made?: string; tables?: (t: Tables) => Tables };
const NOW_HALF = half(H(0));
const WAYS: Way[] = [
  { name: 'moved 60 days later, emails off', at: FUT, body: RES({ at: half(FAR) }), emails: 'OFF', end: endFor(half(FAR)) },
  { name: 'moved earlier, emails off', at: FUT, body: RES({ at: H(5) }), emails: 'OFF', end: endFor(H(5)) },
  { name: 'moved later, emails on but the guest\'s email cannot be built (no company name)', at: FUT, body: RES({ at: FAR }), emails: 'ON', end: endFor(FAR), tables: (t) => withCompanyName(t, undefined) },
  { name: 'guest removed', at: FUT, body: RES({ guest_email: null }), emails: 'OFF', now: NOW_HALF, end: NOW_HALF },
  { name: 'guest removed and a new time', at: FUT, body: RES({ guest_email: null, at: FAR }), emails: 'ON', now: NOW_HALF, end: NOW_HALF },
  { name: 'guest replaced', at: FUT, body: RES({ guest_email: SECRET.guest2 }), emails: 'ON', now: NOW_HALF, end: NOW_HALF, made: endFor(FUT) },
  { name: 'kept guest sent a new link', at: FUT, body: RES({ at: FAR }), emails: 'ON', now: NOW_HALF, end: NOW_HALF, made: endFor(FAR) },
  { name: 'cancelled', at: FUT, body: CANCEL, emails: 'ON', now: NOW_HALF, end: NOW_HALF },
  { name: 'did not happen', at: PAST, body: DNH, emails: 'ON', now: NOW_HALF, end: NOW_HALF },
  { name: 'marked as done, no guest score', at: PAST, body: DONE, emails: 'ON', now: NOW_HALF, end: NOW_HALF },
];
function goWay(w: Way, row: 'dated' | 'old') {
  const t0 = open(row, w.at, { emails: w.emails });
  const before = w.tables ? w.tables(t0) : t0;
  const r = act(W.recruiter, CAND, IV, w.body, before, w.now ? { now: w.now } : {});
  expect(statusOf(r), `${w.name}: 200 (${say(r)})`).toBe(200);
  const was = linkAt(before, LINK_KEY(RAW));
  const is = linkAt(r.tables, LINK_KEY(RAW));
  expect(is, `${w.name}: the link row is still there`).toBeTruthy();
  expect.soft(is!['expires_at'], `${w.name}: the link's end`).toBe(w.end);
  expect.soft(without(is, ['expires_at', FIELD]), `${w.name}: nothing else on the link row moved`).toEqual(without(was, ['expires_at', FIELD]));
  const madeKeys: string[] = w.made ? [String(madeLinkKey(before, r))] : [];
  othersStay(before, r, [LINK_KEY(RAW), ...madeKeys], w.name);
  if (!w.made) expect.soft(linkRowsOf(r.tables).length, `${w.name}: no link row made`).toBe(linkRowsOf(before).length);
  return { before, r, is: is! };
}
const madeLinkKey = (before: Tables, r: Run) => { const had = new Set(linkRowsOf(before).map((x) => x['PK'])); return linkRowsOf(r.tables).find((x) => !had.has(x['PK']))?.['PK']; };

test.describe('NH-478 · Guest links are deleted 30 days after they end', () => {
  // ================================================================ AC-1

  test('AC-1 A booked guest\'s row gets a deletion date: booking, adding a guest, replacing a guest and a new link for a kept guest each save view_expires_at, whole seconds, 30 days after the row\'s own end', () => {
    once();
    for (const [label, at] of [['booking in 2 days', FUT], ['booking in 62 days, with half a second', half(FAR)]] as const) {
      const t = world();
      const r = book(W.recruiter, CAND, BOOKING(at), t);
      expect(statusOf(r), `${label}: 201 (${say(r)})`).toBe(201);
      madeLink(t, r, endFor(at), label);
    }
    {
      const t = withRows(world(), [interviewRow({ id: IV, cand: CAND, at: FAR, panel: [P.p1] })]);
      const r = act(W.recruiter, CAND, IV, RES({ guest_email: SECRET.guest }), t);
      expect(statusOf(r), `adding a guest: 200 (${say(r)})`).toBe(200);
      madeLink(t, r, endFor(FAR), 'adding a guest');
    }
    for (const [label, body, end] of [
      ['replacing a guest', RES({ guest_email: SECRET.guest2 }), endFor(FUT)],
      ['replacing a guest and a new time', RES({ guest_email: SECRET.guest2, at: half(FAR) }), endFor(half(FAR))],
      ['kept guest, a new time', RES({ at: half(FAR) }), endFor(half(FAR))],
      ['kept guest, a new place only', RES({ place: SECRET.place2 }), endFor(FUT)],
    ] as [string, unknown, string][]) {
      const t = open('dated', FUT);
      const r = act(W.recruiter, CAND, IV, body, t);
      expect(statusOf(r), `${label}: 200 (${say(r)})`).toBe(200);
      const row = madeLink(t, r, end, label);
      expect.soft(ivNow(r.tables)['guest_link_hash'], `${label}: the interview names the new link`).toBe(row['token_hash']);
    }
  });

  // ================================================================ AC-2

  /** The older route: an interview booked the old way (no sequence). */
  const older = (now?: string) => {
    const t = withRows(world(), [interviewRow({ id: IV, cand: CAND, at: PAST, panel: [P.p1], sequence: null })]);
    return { t, r: makeLink(W.recruiter, CAND, { interview_id: IV, guest_email: SECRET.guest }, t, now ? { now } : {}) };
  };
  const newRow = (t: Tables, r: Run) => linkAt(r.tables, String(madeLinkKey(t, r)));

  test('AC-2 The older route saves view_expires_at equal to its expires_at, in whole seconds', () => {
    once();
    for (const now of [H(0), NOW_HALF, H(24 * 40)]) {
      const { t, r } = older(now);
      expect(statusOf(r), `made at ${now}: 201 (${say(r)})`).toBe(201);
      const row = newRow(t, r);
      expect(row, `made at ${now}: a link row`).toBeTruthy();
      expect.soft(row!['expires_at'], `made at ${now}: the link ends 7 days later`).toBe(endFor(now));
      expect.soft(row![FIELD], `made at ${now}: ${FIELD} is the link's end`).toBe(secs(endFor(now)));
      othersStay(t, r, [String(row!['PK'])], `made at ${now}`);
    }
  });

  // ================================================================ AC-3

  test('AC-3 The field is the one the table deletes by, read from the table\'s Terraform block, on a booked guest\'s row and on the older route\'s', () => {
    once();
    const tf = readFileSync(join(REPO, 'talent-flow-infra', 'talent-flow-dynamodb.tf'), 'utf8');
    const block = (text: string, head: RegExp) => {
      const at = text.search(head);
      if (at < 0) return '';
      let depth = 0;
      for (let i = text.indexOf('{', at); i < text.length; i++) {
        if (text[i] === '{') depth++;
        if (text[i] === '}' && --depth === 0) return text.slice(at, i + 1);
      }
      return '';
    };
    const ttl = block(block(tf, /^resource\s+"aws_dynamodb_table"\s+"talent_flow_state"/m), /^\s*ttl\s*\{/m);
    expect(ttl, 'the state table deletes by a date').toMatch(/^\s*enabled\s*=\s*true\s*$/m);
    const field = /^\s*attribute_name\s*=\s*"([^"]+)"/m.exec(ttl)?.[1] ?? '';
    expect(field, 'the block names a field').not.toBe('');
    const t = world();
    const booked = book(W.recruiter, CAND, BOOKING(FUT), t);
    const o = older();
    for (const [label, row] of [['booked', newRow(t, booked)], ['older route', newRow(o.t, o.r)]] as const) {
      expect(row, `${label}: a link row`).toBeTruthy();
      expect.soft(Number.isInteger(row![field]), `${label}: ${field} is a whole number (${JSON.stringify(row![field])})`).toBe(true);
      expect.soft(row![field], `${label}: it is not before the link's end`).toBeGreaterThanOrEqual(secs(row!['expires_at']));
    }
  });

  // ================================================================ AC-4

  test('AC-4 The date follows the link: moved later or earlier it is 30 days after the new end; stopped (guest removed, replaced or sent a new link, cancelled, did not happen, done with no guest score) 30 days after that moment', () => {
    once();
    for (const w of WAYS) {
      const { before, r, is } = goWay(w, 'dated');
      expect.soft(is[FIELD], `${w.name}: ${FIELD} is 30 days after the link's end now`).toBe(secs(w.end) + KEEP);
      if (w.made) madeLink(before, r, w.made, `${w.name}, the new link`);
    }
  });

  test('AC-4 The date follows a really booked link through two moves and a cancel; marked as done with a guest score, the row is unchanged', () => {
    once();
    const t = world();
    const b = book(W.recruiter, CAND, BOOKING(FUT), t);
    expect(statusOf(b), say(b)).toBe(201);
    const id = bodyOf(b).interview_id as string;
    const pk = String(madeLinkKey(t, b));
    let now = withPanel(b.tables, { interview_emails: 'OFF' });
    for (const [label, body, end] of [['first move', RES({ at: FAR }), endFor(FAR)], ['second move', RES({ at: H(30) }), endFor(H(30))], ['cancel', CANCEL, H(0)]] as [string, unknown, string][]) {
      const r = act(W.recruiter, CAND, id, body, now);
      expect(statusOf(r), `${label}: 200 (${say(r)})`).toBe(200);
      const row = linkAt(r.tables, pk);
      expect.soft(row?.['expires_at'], `${label}: the link's end`).toBe(end);
      expect.soft(row?.[FIELD], `${label}: 30 days after it`).toBe(secs(end) + KEEP);
      now = r.tables;
    }
    const scored = withRows(open('dated', PAST, { iv: { votesSubmitted: 1 }, used: H(-1) }), [voteRow(CAND, IV, guestVoter(RAW))]);
    const done = act(W.recruiter, CAND, IV, DONE, scored);
    expect(statusOf(done), `done with a guest score: 200 (${say(done)})`).toBe(200);
    expect.soft(ivNow(done.tables)['status'], 'done with a guest score: saved').toBe('COMPLETED');
    othersStay(scored, done, [], 'done with a guest score');
  });

  // ================================================================ AC-5

  test('AC-5 A missing row blocks nothing: did not happen, mark as done, cancel, a new time and a new guest address each answer 200 and save; no row is made for the old link; the new guest gets a working link with its own date', () => {
    once();
    const cases: { name: string; at: string; body: Record<string, unknown>; emails?: 'ON' | 'OFF'; saved: Record<string, unknown>; made?: string }[] = [
      { name: 'did not happen', at: PAST, body: DNH, saved: { status: 'DID_NOT_HAPPEN', closed_reason: DNH.reason } },
      { name: 'mark as done', at: PAST, body: DONE, saved: { status: 'COMPLETED', closed_reason: DONE.reason } },
      { name: 'cancel', at: FUT, body: CANCEL, saved: { status: 'CANCELLED', closed_reason: CANCEL.reason, sequence: 2 } },
      { name: 'cancel, emails off', at: FUT, body: CANCEL, emails: 'OFF', saved: { status: 'CANCELLED', sequence: 2 } },
      { name: 'a new time, emails on', at: FUT, body: RES({ at: FAR }), saved: { status: 'SCHEDULED', scheduledAt: FAR, sequence: 2 } },
      { name: 'a new time, emails off', at: FUT, body: RES({ at: FAR }), emails: 'OFF', saved: { status: 'SCHEDULED', scheduledAt: FAR, sequence: 2 } },
      { name: 'a new time for a past interview', at: H(-24 * 40), body: RES({ at: FUT }), saved: { status: 'SCHEDULED', scheduledAt: FUT, sequence: 2 } },
      { name: 'a new guest address', at: FUT, body: RES({ guest_email: SECRET.guest2 }), saved: { status: 'SCHEDULED', scheduledAt: FUT, sequence: 2 }, made: endFor(FUT) },
      { name: 'a new guest address and a new time', at: FUT, body: RES({ guest_email: SECRET.guest2, at: FAR }), saved: { status: 'SCHEDULED', scheduledAt: FAR, sequence: 2 }, made: endFor(FAR) },
    ];
    for (const c of cases) {
      const t = open('gone', c.at, { emails: c.emails });
      const r = act(W.recruiter, CAND, IV, c.body, t);
      expect.soft(statusOf(r), `${c.name}: 200 (${say(r)})`).toBe(200);
      if (statusOf(r) !== 200) continue;
      expect.soft(ivNow(r.tables), `${c.name}: the change is saved`).toMatchObject(c.saved);
      expect.soft(linkAt(r.tables, LINK_KEY(RAW)), `${c.name}: no row made for the old link`).toBeUndefined();
      if (!c.made) { othersStay(t, r, [], c.name); continue; }
      const row = madeLink(t, r, c.made, c.name);
      othersStay(t, r, [String(row['PK'])], c.name);
      expect.soft(row['guest_email'], `${c.name}: the new address`).toBe(SECRET.guest2);
      const raw = tokenSent(r, c.name);
      const at = String(c.saved['scheduledAt']);
      const later = new Date(Date.parse(at) + 3_600_000).toISOString();
      expect.soft(statusOf(guestRead(raw, r.tables, { now: later })), `${c.name}: the new link opens`).toBe(200);
      const v = scoreWith(raw, r.tables, later);
      expect.soft(statusOf(v), `${c.name}: the new guest can score (${say(v)})`).toBe(200);
    }
  });

  test('AC-5 No half-empty row: a link row deleted between the read and the save is not made again by the save', () => {
    once();
    // T-478.5: support/nh-478/gone-before-save.mjs deletes the row just before the save, as AWS may.
    const NODE_OPTIONS = [CLOCK, RACE_FILE, HOOKS, join(__dirname, 'support', 'nh-478', 'gone-before-save.mjs')].map((f) => `--import=${pathToFileURL(f).href}`).join(' ');
    for (const [label, at, body] of [['new time', FUT, RES({ at: FAR })], ['cancel', FUT, CANCEL], ['did not happen', PAST, DNH], ['guest removed', FUT, RES({ guest_email: null })]] as [string, string, unknown][]) {
      const t = open('dated', at, { emails: 'OFF' });
      const r = act(W.recruiter, CAND, IV, body, t, { env: { NODE_OPTIONS, NH478_GONE: LINK_KEY(RAW) } });
      expect((r.calls as any[]).filter((c) => c.service === 'nh478-gone').length, `${label}: the row went just before the save`).toBe(1);
      expect.soft(linkAt(r.tables, LINK_KEY(RAW)), `${label}: no row for the link (${say(r)})`).toBeUndefined();
      // L-3 accepts one 409; a build that tries again by itself may answer 200.
      expect.soft([200, 409], `${label}: a plain answer (${say(r)})`).toContain(statusOf(r));
    }
  });

  // ================================================================ AC-6

  test('AC-6 Old rows stay as they are: a link row with no view_expires_at is moved and stopped as today and still has none', () => {
    once();
    for (const w of WAYS) {
      const { is } = goWay(w, 'old');
      expect.soft(FIELD in is, `${w.name}: an old row gets no ${FIELD}`).toBe(false);
    }
  });

  // ================================================================ AC-7

  const VOTE_AT = H(49);

  test('AC-7 The link works as before: a guest opens it and scores once within the 7 days; an ended, used or deleted link gives the same expired answer', () => {
    once();
    const t = world();
    const b = book(W.recruiter, CAND, BOOKING(FUT), t);
    expect(statusOf(b), say(b)).toBe(201);
    const raw = tokenSent(b, 'booking');
    const pk = LINK_KEY(raw);
    expect(linkAt(b.tables, pk), 'the emailed link is the saved one').toBeTruthy();
    const opened = guestRead(raw, b.tables, { now: H(1) });
    expect.soft([statusOf(opened), bodyOf(opened)?.open], 'opens before the interview, not yet open for scores').toEqual([200, false]);
    const early = scoreWith(raw, b.tables, H(1));
    expect.soft([statusOf(early), bodyOf(early)?.code], 'no score before the interview').toEqual([409, 'NOT_STARTED']);
    const last = new Date(Date.parse(endFor(FUT)) - 60_000).toISOString();
    expect.soft(statusOf(scoreWith(raw, b.tables, last)), 'a score in the last minute of the 7 days').toBe(200);
    const v = scoreWith(raw, b.tables, VOTE_AT);
    expect(statusOf(v), `a score (${say(v)})`).toBe(200);

    const over = new Date(Date.parse(endFor(FUT)) + 60_000).toISOString();
    const gone: Tables = { ...b.tables, [TABLE.state]: b.tables[TABLE.state]!.filter((x) => plain(x)['PK'] !== pk) };
    const answers = ([['ended', b.tables, over], ['used', v.tables, VOTE_AT], ['deleted', gone, VOTE_AT]] as [string, Tables, string][])
      .flatMap(([n, tb, now]) => [[`${n}, opened`, guestRead(raw, tb, { now })], [`${n}, scored`, scoreWith(raw, tb, now, b.tables, VOTE_AT)]] as [string, Run][]);
    for (const [n, r] of answers) {
      expect.soft(statusOf(r), `${n}: the expired answer (${say(r)})`).toBe(410);
      expect.soft(r.response?.body, `${n}: the same words as every other expired link`).toBe(answers[0]![1].response?.body);
    }
  });

  test('AC-7 The guest\'s score still shows after the row is gone, with no address; company B sees none of it and cannot act on it', () => {
    once();
    const scored = (row: 'dated' | 'gone') => withRows(open(row, PAST, { iv: { votesSubmitted: 1 }, used: H(-1) }), [voteRow(CAND, IV, guestVoter(RAW))]);
    const guestOf = (r: Run) => {
      const list = bodyOf(r)?.interviews ?? bodyOf(r);
      const iv = (Array.isArray(list) ? list : []).find((x: any) => (x.interviewId ?? x.interview_id) === IV);
      expect(iv, `the interview is listed (${say(r)})`).toBeTruthy();
      const guests = (iv.panel ?? []).filter((p: any) => p.kind === 'GUEST');
      expect(guests.length, 'one guest line').toBe(1);
      return guests[0];
    };
    const there = guestOf(read(W.recruiter, CAND, scored('dated')));
    const gone = guestOf(read(W.recruiter, CAND, scored('gone')));
    expect.soft([there.feedback, there.email], 'with the row: a score and the address').toEqual(['GIVEN', SECRET.guest]);
    expect.soft(there.vote, 'with the row: the score').toBeTruthy();
    expect.soft(gone, 'without the row: the same line, no address').toEqual({ ...there, email: null });

    for (const row of ['dated', 'gone'] as const) {
      const seen = read(W.recruiterB, CAND, scored(row));
      expect.soft(statusOf(seen), `company B reads A's interviews, row ${row} (${say(seen)})`).toBe(404);
      for (const [n, at, body] of [['cancel', FUT, CANCEL], ['did not happen', PAST, DNH], ['mark as done', PAST, DONE], ['a new time', FUT, RES({ at: FAR })], ['a new guest', FUT, RES({ guest_email: SECRET.guest2 })]] as [string, string, unknown][]) {
        const t = open(row, at);
        const r = act(W.recruiterB as Caller, CAND, IV, body, t);
        expect.soft(statusOf(r), `company B, ${n}, row ${row} (${say(r)})`).toBe(404);
        expect.soft(changed(t, r.tables), `company B, ${n}, row ${row}: nothing changed`).toEqual([]);
        expect.soft(emailsOf(r).length, `company B, ${n}, row ${row}: no email`).toBe(0);
        expect.soft(JSON.stringify(r.calls.filter((c: any) => c.service === 'dynamodb')).includes(LINK_KEY(RAW)), `company B, ${n}, row ${row}: A's link is not even read`).toBe(false);
      }
    }
    const t = withRows(world(), [interviewRow({ id: IV, cand: CAND, at: PAST, panel: [P.p1], sequence: null })]);
    const mint = makeLink(W.recruiterB, CAND, { interview_id: IV, guest_email: SECRET.guest2 }, t);
    expect.soft(statusOf(mint), `company B, the older route (${say(mint)})`).toBe(404);
    expect.soft(changed(t, mint.tables), 'company B, the older route: nothing changed').toEqual([]);
  });

  // ================================================================ AC-8

  test('AC-8 This card\'s own pull request changes the two product files and nothing else', () => {
    once();
    const PINS_MJS = join(__dirname, 'support', 'pins', 'pins.mjs');
    const TWO = ['lambda/generateScoringLink/index.js', 'lambda/scheduleInterview/int01.mjs'];
    const own = spawnSync(process.execPath, [PINS_MJS, 'own-pr-only', '--card', CARD, '--paths', [...TWO, `pepla-web/e2e/acceptance/${CARD}.spec.ts`].join(','), '--root', REPO], { cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    let judge: unknown;
    try { judge = JSON.parse(own.stdout).judge; } catch { /* fails just below */ }
    expect(typeof judge, `own-pr-only answers (exit ${own.status}): ${own.stdout}${own.stderr}`).toBe('boolean');
    test.skip(judge === false, 'Judged only on this card\'s own pull request.');
    const at = spawnSync(process.execPath, ['--input-type=module', '-e', `import { findStart } from ${JSON.stringify(`file://${PINS_MJS}`)}; process.stdout.write(findStart(${JSON.stringify(REPO)}));`], { cwd: REPO, encoding: 'utf8' });
    expect(at.status, `the start of this pull request is known: ${at.stderr}`).toBe(0);
    const diff = spawnSync('git', ['diff', '--name-only', '--no-renames', at.stdout.trim(), 'HEAD'], { cwd: REPO, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    expect(diff.status, diff.stderr).toBe(0);
    // The timing list for the test runner (scripts/ci) comes with the tests, not with the product.
    const product = diff.stdout.split('\n').filter((f) => f && !f.startsWith('pepla-web/e2e/acceptance/') && f !== 'scripts/ci/acceptance-spec-seconds.json').sort();
    expect(product, 'the product files this pull request changes').toEqual(TWO);
  });
});
