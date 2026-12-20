'use strict';

/**
 * lambda/getCandidateEvents/index.js
 *
 * FE-006 — Full event timeline for a candidate
 *
 * Route: GET /v1/candidates/{id}/events
 *
 * Query params:
 *   limit     — max events to return (default 100, max 200)
 *   nextToken — base64-encoded pagination token (LastEvaluatedKey from previous page)
 *   since     — ISO-8601 timestamp; only return events at or after this time
 *
 * Auth: Cognito JWT (validated by talentFlowAuthorizer Lambda on the TF API Gateway)
 *
 * Response:
 * {
 *   events: [{
 *     eventId, eventType, source, candidateId, tenant_id,
 *     actor, timestamp, detail (parsed object)
 *   }],
 *   nextToken?: string,
 *   total: number  ← count of events returned (not total in table)
 * }
 *
 * Env vars:
 *   EVENTS_TABLE_NAME — talent-flow-events
 */

const { DynamoDBClient, QueryCommand } = require('@aws-sdk/client-dynamodb');
const { unmarshall } = require('@aws-sdk/util-dynamodb');
const { tenantHelper, candidateIsOurs } = require('../shared/tf-tenant.js');

const dynamo = new DynamoDBClient({});
const EVENTS_TABLE = process.env.EVENTS_TABLE_NAME || 'talent-flow-events';
const STATE_TABLE  = process.env.STATE_TABLE_NAME  || 'talent-flow-state';

function respond(statusCode, body) {
  return {
    statusCode,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type,Authorization',
    },
    body: JSON.stringify(body),
  };
}

/** The stage moves of one candidate (this company's rows only), oldest first, as events. Reads every page of the history. */
async function stageMoves(candidateId, tenantId, T, withReason, since) {
  // Rows written before REC-03 use the old field names (fromStage, toStage, actor, timestamp) and the old stage names.
  const { normaliseStage } = await import('../shared/recruitment-stages.mjs');
  const moves = [];
  let start;
  do {
    const page = await dynamo.send(new QueryCommand({
      TableName: STATE_TABLE,
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :sk)',
      ExpressionAttributeValues: { ':pk': { S: `CANDIDATE#${candidateId}` }, ':sk': { S: 'STAGE#' } },
      ExclusiveStartKey: start,
    }));
    for (const raw of page.Items ?? []) {
      const row = unmarshall(raw);
      if (!T.ownsRow(row, tenantId)) continue;
      const at = row.at ?? row.timestamp;
      const by = row.by ?? row.actor;
      if (since && String(at ?? '') < since) continue;
      moves.push({
        eventId:     row.SK,
        eventType:   'CandidateMoved',
        source:      'talent-flow.stage-history',
        candidateId,
        tenant_id:   row.tenant_id,
        actor:       by ?? 'SYSTEM',
        timestamp:   at,
        from:        normaliseStage(row.from ?? row.fromStage),
        to:          normaliseStage(row.to ?? row.toStage),
        by,
        by_kind:     row.by_kind,
        ...(row.reason_code !== undefined ? { reason_code: row.reason_code } : {}),
        ...(withReason && row.reason !== undefined ? { reason: row.reason } : {}),
      });
    }
    start = page.LastEvaluatedKey;
  } while (start);
  return moves;
}

/**
 * NH-255: a panel member never learns who decided Not hired. The move to NOT_HIRED has no person on it (null, not 'SYSTEM', which
 * would read as if nobody decided), and a CandidateNotHired event carries no actor and no detail.by. Every other move is untouched.
 */
function hideDecider(events) {
  return events.map((e) => {
    if (e.eventType === 'CandidateNotHired') {
      const detail = e.detail && typeof e.detail === 'object' ? { ...e.detail } : e.detail;
      if (detail && typeof detail === 'object') delete detail.by;
      return { ...e, actor: null, detail };
    }
    if (e.to === 'NOT_HIRED') return { ...e, by: null, actor: null };
    // NH-332: nor who reopened a Not hired candidate (a stage-history move from NOT_HIRED, from already normalised by stageMoves).
    if (e.eventType === 'CandidateMoved' && e.source === 'talent-flow.stage-history' && e.from === 'NOT_HIRED') return { ...e, by: null, actor: null };
    return e;
  });
}

/**
 * NH-385: a hiring manager who may not decide this candidate gets the move to Not hired with no person and no reason, and a
 * CandidateNotHired row with no actor and no detail.by (both people of a two-person decision). Keys are absent or null, never masked.
 * Other moves keep their person and reason.
 */
function hideDecision(events) {
  return events.map((e) => {
    if (e.eventType === 'CandidateNotHired') {
      const detail = e.detail && typeof e.detail === 'object' && !Array.isArray(e.detail) ? { ...e.detail } : e.detail;
      if (detail && typeof detail === 'object') delete detail.by;
      return { ...e, actor: null, detail };
    }
    if (e.to === 'NOT_HIRED') {
      const { reason_code: _code, reason: _reason, ...rest } = e;
      return { ...rest, by: null, actor: null };
    }
    return e;
  });
}

const VOTE_KEYS = new Set(['averageScore', 'finalScore', 'evaluationResult', 'outcome', 'voterId']);
/** The vote facts, by key at every depth: the score, the result, who voted. `result` stays only when it is exactly COMPLETED. */
function withoutVoteFacts(value) {
  if (Array.isArray(value)) return value.map(withoutVoteFacts);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (VOTE_KEYS.has(k) || (k === 'result' && v !== 'COMPLETED')) continue;
      out[k] = withoutVoteFacts(v);
    }
    return out;
  }
  return value;
}
/** NH-385: for a panel member and a manager who may not decide. A detail that is still text after the parse is dropped (fail closed). */
function hideVotes(events) {
  return events.map((e) => {
    if (e.detail === undefined) return e;
    return { ...e, detail: typeof e.detail === 'string' ? null : withoutVoteFacts(e.detail) };
  });
}

exports.handler = async (event) => {
  // REC-01: who may read one candidate's history is judged after the company and module checks. Anyone who may not gets
  // 404, as for a candidate that does not exist.
  const RA = await import('../shared/recruitment-access.mjs');
  // TEN-03: the company is the sign-in's. The candidate must be this company's; another company's is 404.
  const T = await tenantHelper();
  const { tenantId, refusal } = T.requireTenant(event);
  if (refusal) return refusal;
  // MOD-01: Recruitment must be on for the company (after the company check, before any other AWS call).
  const { requireModule } = await import('../shared/modules.mjs');
  const moduleOff = await requireModule(event, 'recruitment');
  if (moduleOff) return moduleOff;

  const candidateId = event.pathParameters?.id;
  if (!candidateId) {
    return respond(400, { message: 'Missing candidateId path parameter' });
  }

  const qs     = event.queryStringParameters || {};
  const limit  = Math.min(parseInt(qs.limit || '100', 10), 200);
  const since  = qs.since ?? null;

  // Decode pagination cursor
  let exclusiveStartKey;
  if (qs.nextToken) {
    try {
      exclusiveStartKey = JSON.parse(Buffer.from(qs.nextToken, 'base64').toString('utf-8'));
    } catch {
      return respond(400, { message: 'Invalid nextToken' });
    }
  }

  // The candidate's own row says whose it is. This role may not read the state table yet (listed for Iggie in the
  // PR): until it can, the answer is limited to event rows that carry this company, so nothing foreign leaks.
  let stateReadable = true;
  try {
    if (!(await candidateIsOurs((c) => dynamo.send(c), QueryCommand, STATE_TABLE, candidateId, tenantId))) {
      return T.notFound();
    }
  } catch (err) {
    if (err && (err.name === 'AccessDeniedException' || err.name === 'AccessDenied')) stateReadable = false;
    else {
      console.error(JSON.stringify({ event: 'get_candidate_events_error', error: err.message }));
      return respond(500, { message: 'Failed to retrieve candidate events' });
    }
  }

  // REC-01: a Recruiter reads the history of any candidate of the company. The hiring manager of the candidate (salary
  // removed) and a panel member of one of its interviews (no offer, no salary) need the candidate's own rows to prove it.
  // Where this role cannot read the state table, that is not proven, so they get 404 (fail closed) until it can.
  let relation = RA.isRecruiter(event) ? 'recruiter' : null;
  let candidateRow = null;
  if (!relation) {
    if (!stateReadable) {
      console.warn(JSON.stringify({ event: 'get_candidate_events_access_not_proven', candidateId }));
      return T.notFound();
    }
    try {
      const saga = await dynamo.send(new QueryCommand({
        TableName: STATE_TABLE,
        KeyConditionExpression: 'PK = :pk AND SK = :sk',
        ExpressionAttributeValues: { ':pk': { S: `CANDIDATE#${candidateId}` }, ':sk': { S: 'SAGA' } },
        Limit: 1,
      }));
      const candidate = saga.Items && saga.Items[0] ? unmarshall(saga.Items[0]) : null;
      if (!candidate || !T.ownsRow(candidate, tenantId)) return T.notFound();
      candidateRow = candidate;
      relation = await RA.relationOf(event, candidate, async () => {
        const res = await dynamo.send(new QueryCommand({
          TableName: STATE_TABLE,
          KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
          ExpressionAttributeValues: { ':pk': { S: `CANDIDATE#${candidateId}` }, ':prefix': { S: 'INTERVIEW#' } },
          ProjectionExpression: 'interviewId, panelMemberIds, tenant_id',
        }));
        return (res.Items || []).map((i) => unmarshall(i)).filter((i) => T.ownsRow(i, tenantId));
      });
    } catch (err) {
      console.warn(JSON.stringify({ event: 'get_candidate_events_access_not_proven', candidateId, error: err.name }));
      return T.notFound();
    }
    if (!relation) return T.notFound();
  }

  // NH-385: a hiring manager's cut depends on whether they may decide this candidate (the same test as can_decide on the record: the
  // candidate's own settings version, the stage does not matter). One settings read for every hiring-manager call; a failed read is a
  // 500, never a fallback to showing the fields. A Recruiter and a panel member never trigger it.
  let mayDecide = true;
  if (relation === 'hiringManager') {
    try {
      const PROG = await import('../shared/recruitment-actions/candidate-progress.mjs');
      const SET = await import('../shared/recruitment-settings.mjs');
      const { settings } = await SET.settingsForRead(tenantId, candidateRow);
      mayDecide = RA.canDecide(event, candidateRow, PROG.decisionDeciderOf(settings, candidateRow));
    } catch (err) {
      console.error(JSON.stringify({ event: 'get_candidate_events_error', error: err && err.name }));
      return respond(500, { message: 'Failed to retrieve candidate events' });
    }
  }

  const PK = `CANDIDATE#${candidateId}`;

  // Build key condition — optionally add SK >= since filter
  let keyCondition = 'PK = :pk';
  const exprValues = { ':pk': { S: PK } };

  if (since) {
    // SK format: EVENT#<timestamp>#<eventId> — prefix filter gives chronological range
    keyCondition += ' AND SK >= :skFrom';
    exprValues[':skFrom'] = { S: `EVENT#${since}` };
  }

  try {
    const params = {
      TableName:                 EVENTS_TABLE,
      KeyConditionExpression:    keyCondition,
      ExpressionAttributeValues: exprValues,
      Limit:                     limit,
      ScanIndexForward:          true,  // ascending = oldest first
      ...(exclusiveStartKey ? { ExclusiveStartKey: exclusiveStartKey } : {}),
    };

    const result = await dynamo.send(new QueryCommand(params));

    let events = (result.Items ?? []).map((item) => unmarshall(item)).filter((rec) => (stateReadable ? T.ownsRow(rec, tenantId) || rec.tenant_id === undefined : T.ownsRow(rec, tenantId))).map((rec) => {
      // Parse detail back from JSON string to object for frontend convenience
      let detail = rec.detail;
      if (typeof detail === 'string') {
        try { detail = JSON.parse(detail); } catch { /* keep as string */ }
      }
      return {
        eventId:     rec.eventId,
        eventType:   rec.eventType,
        source:      rec.source,
        candidateId: rec.candidateId,
        tenant_id:   rec.tenant_id,
        actor:       rec.actor ?? 'SYSTEM',
        timestamp:   rec.timestamp,
        detail,
      };
    });
    // REC-03: a stage move is a history row on the candidate (SK STAGE#..., state table). The moves join the list in time order, on
    // the first page only (there are few of them, and the events table pages by its own cursor). A Recruiter and the hiring manager
    // see the reason; a panel member sees who moved the candidate and between which stages, never the reason.
    if (stateReadable && !exclusiveStartKey) {
      events = events.concat(await stageMoves(candidateId, tenantId, T, relation !== 'panel', since))
        .sort((a, b) => String(a.timestamp ?? '').localeCompare(String(b.timestamp ?? '')));
    }
    // REC-01: the hiring manager's history has no salary; a panel member's has no offer event and no offer or salary field.
    if (relation === 'hiringManager') events = RA.forHiringManager(events);
    if (relation === 'hiringManager' && !mayDecide) events = hideVotes(hideDecision(events));
    if (relation === 'panel') events = hideVotes(hideDecider(RA.forPanelMember(events.filter((e) => !RA.aboutOffer(e)))));

    // REC-15 step D rule 27: every event carries by_name (a sign-in sub's name, else null), at and kind.
    const PN = await import('../shared/people-names.mjs');
    const whoOf = (e) => (e.by !== undefined ? e.by : e.actor);
    const people = events.map(whoOf).filter((x) => typeof x === 'string' && PN.SIGN_IN_ID.test(x));
    const names = people.length ? await PN.namesOf(tenantId, people) : {};
    events = events.map((e) => {
      const who = whoOf(e);
      return { ...e, at: e.timestamp ?? null, kind: e.eventType ?? null, by_name: typeof who === 'string' && PN.SIGN_IN_ID.test(who) ? names[who] ?? null : null };
    });

    // Encode next page cursor
    let nextToken;
    if (result.LastEvaluatedKey) {
      nextToken = Buffer.from(JSON.stringify(result.LastEvaluatedKey)).toString('base64');
    }

    console.log(JSON.stringify({
      event: 'get_candidate_events',
      candidateId,
      returned: events.length,
      hasMore: !!nextToken,
    }));

    return respond(200, {
      events,
      total: events.length,
      ...(nextToken ? { nextToken } : {}),
    });
  } catch (err) {
    console.error(JSON.stringify({ event: 'get_candidate_events_error', candidateId, error: err.message }));
    return respond(500, { message: 'Failed to retrieve candidate events' });
  }
};
