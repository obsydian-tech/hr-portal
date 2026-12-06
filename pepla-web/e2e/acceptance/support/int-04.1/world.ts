import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CLOCK } from '../rec-15/world';
import { runHandler } from '../rec-14/lambda-harness';
import { AGENT_SECRET, fileOf as handlerFile, settings } from '../rec-04/world';
import { RACE_FILE, apiEvent, makeLink } from '../int-01/world';
import { HOOKS, TABLE, act, pool, type Caller, type Run, type Tables, type O4 } from '../int-04/world';

/**
 * NH-287 (INT-04.1): this card's additions to INT-04's world. Nothing here is application code.
 *
 * Every run gets INT-04's preloads (REC-15's clock, INT-01's race.mjs, INT-04's hooks.mjs) and then ./hooks.mjs, which does nothing
 * unless a test sets one of its settings (INT041_SQS_FAIL_E4G, INT041_BREAK_TYPES_AFTER_WRITE, INT041_STEP_MS; see its header).
 * The producer runs are INT-04's `act` with the extra preload; the guest vote is REC-07's public route
 * POST /v1/scoring-links/{token} run as INT-04's guestRead is (no sign-in), at the time the test gives.
 */
export const HOOKS41 = join(__dirname, 'hooks.mjs');
export const NODE41 = [CLOCK, RACE_FILE, HOOKS, HOOKS41].map((f) => `--import=${pathToFileURL(f).href}`).join(' ');

/** INT-04's reschedule/cancel run with this card's preload added. */
export const act41 = (who: Caller, cand: string, iv: string, body: unknown, t: Tables, o: O4 = {}) =>
  act(who, cand, iv, body, t, { ...o, env: { NODE_OPTIONS: NODE41, ...(o.env ?? {}) } });

/** A guest vote with a raw link token, at `now`. */
export function guestVote41(raw: string, body: unknown, t: Tables, o: { now: string; env?: Record<string, string | undefined> }): Run {
  const event = apiEvent({ route: 'POST /v1/scoring-links/{token}', path: { token: raw }, body });
  const env = { ...settings({ ROLES_TABLE_NAME: 'talent-flow-roles', IDEMPOTENCY_TABLE: TABLE.idempotency, TOKEN_TTL_DAYS: '7' }), REC15_NOW: o.now, NODE_OPTIONS: NODE41, ...(o.env ?? {}) };
  return runHandler(handlerFile('submitVoteByToken'), event, { tables: t, secrets: { [AGENT_SECRET]: { AWSCURRENT: 'int01-agent-key' } }, cognito: { users: pool() }, env });
}

/** REC-07's guest link route (generateScoringLink, no panelMemberId), as INT-01's tests call it. */
export { makeLink };
