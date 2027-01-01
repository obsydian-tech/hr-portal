/**
 * getIntelligenceTiles Lambda — Phase 6.2.5
 *
 * Fetches signal snapshots and returns intelligence tiles for dashboard display.
 * Tiles are projections over precomputed signal snapshots (§10.2).
 *
 * Query patterns:
 *   - By tenant: PK = TENANT#{tenantId}#SNAP
 *   - By owner (via GSI1): GSI1PK = OWNER#{ownerId}#{role}
 *
 * INTEL-002 Phase 6.2.5
 */

const { DynamoDBClient, QueryCommand, ScanCommand, GetItemCommand } = require('@aws-sdk/client-dynamodb');
const { unmarshall } = require('@aws-sdk/util-dynamodb');
const { getConfig } = require('./config-reader');
const { tenantHelper } = require('../shared/tf-tenant.js');

const dynamoDB = new DynamoDBClient({});
const STATE_TABLE = process.env.STATE_TABLE_NAME || 'talent-flow-state';
const DISMISSALS_TABLE = process.env.DISMISSALS_TABLE_NAME || 'talent-flow-intelligence-dismissals';

// Default tile generation thresholds (fallback if config unavailable)
// EPIC 1 Task 1.3: Now loaded from config; these are safe defaults
const DEFAULT_THRESHOLDS = {
  OFFER_EXPIRY_URGENT: 3,    // Days - urgent if expiring in 3 days
  FINAL_SCORE_HIGH: 85,      // Score - high performer threshold
  DAYS_STALE: 14,            // Days - candidate stale threshold
};

// Stage labels for human-readable display
const STAGE_LABELS = {
  APPLIED: 'Applied',
  SCREENING: 'Screening',
  INTERVIEW: 'Interview',
  OFFER: 'Offer',
  HIRED: 'Hired',
  NOT_HIRED: 'Not hired',
};

// REC-03: a snapshot may still hold an old stage name until its company's stage move has run, so stages are read through the one
// list. The shared file is an ES module: it is loaded once per run, before any tile is made. Until then a stage reads as stored.
let normaliseStage = (value) => (value && typeof value === 'object' ? value.currentStage : value);
const stageOf = (snapshot) => normaliseStage(snapshot);

/**
 * Lambda handler
 */
exports.handler = async (event) => {
  ({ normaliseStage } = await import('../shared/recruitment-stages.mjs'));
  // REC-01: a Recruiter reads every tile of the company; a manager only the tiles of the candidates they are hiring for;
  // everyone else gets 403. The role answer comes first, before any AWS call.
  const RA = await import('../shared/recruitment-access.mjs');
  const notAllowed = RA.requireRecruiterOrManager(event);
  if (notAllowed) return notAllowed;
  // TEN-03: the company comes from the sign-in only. tenantId in the query string is not read.
  const T = await tenantHelper();
  const { tenantId, refusal } = T.requireTenant(event);
  if (refusal) return refusal;
  // MOD-01: Recruitment must be on for the company (after the company check, before any other AWS call).
  const { requireModule } = await import('../shared/modules.mjs');
  const moduleOff = await requireModule(event, 'recruitment');
  if (moduleOff) return moduleOff;

  console.info('[getIntelligenceTiles] Invoked', { path: event.path });

  try {
    const params = event.queryStringParameters || {};
    const role = params.role; // TA | HM | IT
    const ownerId = params.ownerId;
    const limit = parseInt(params.limit, 10) || 100; // Increased from 20 to 100

    // EPIC 1 Task 1.3: Load config-driven thresholds
    let thresholds = DEFAULT_THRESHOLDS;
    try {
      const config = await getConfig(tenantId, 'INTELLIGENCE_RULES');
      if (config?.thresholds) {
        thresholds = { ...DEFAULT_THRESHOLDS, ...config.thresholds };
        console.info('[getIntelligenceTiles] Using config thresholds', { thresholds });
      }
    } catch (configError) {
      console.warn('[getIntelligenceTiles] Config load failed, using defaults', { error: configError.message });
    }

    // Fetch signal snapshots
    // A manager's tiles are picked from the company's snapshots afterwards, so they are read without the small page limit.
    let snapshots = await fetchSnapshots(T, tenantId, { ownerId, role, limit: RA.isRecruiter(event) ? limit : Math.max(limit, 1000) });

    // REC-01: a manager who is not a Recruiter sees only the tiles of the candidates they are the hiring manager of.
    // The candidate rows decide it, so nothing in the query (ownerId, role) can widen it.
    if (!RA.isRecruiter(event)) {
      const mine = await managedCandidateIds(T, tenantId, RA.callerId(event));
      snapshots = snapshots.filter((s) => s.entityType === 'CANDIDATE' && mine.has(s.entityId));
    }

    // Generate tiles from snapshots (with role filtering and config thresholds)
    const rawTiles = await tilesFromRules(T, tenantId, snapshots, RA.callerId(event), event);
    console.info('[DEBUG] After generateTiles', { rawTileCount: rawTiles.length });

    // EPIC 1 Task 1.4: Aggregate-and-route tile model
    // Group tiles → aggregate by rule, promote top 1-3 CRITICAL to per-entity
    const tiles = applyAggregationModel(rawTiles, tenantId, role);
    console.info('[DEBUG] After aggregation', { tileCount: tiles.length });

    // EPIC 1 Task 1.2: Apply dismissal/snooze overlay
    // Extract userId from JWT claims
    const userId = T.userIdOf(event);

    // Fetch user's dismissal overlay (single query, no N+1)
    const dismissalOverlay = userId ? await fetchDismissalOverlay(T, tenantId, userId) : new Map();
    console.info('[DEBUG] Dismissal overlay', { userId, dismissedCount: dismissalOverlay.size });

    // Filter tiles based on dismissal overlay
    const visibleTiles = applyDismissalFilter(tiles, dismissalOverlay);
    console.info('[DEBUG] After dismissal filter', { visibleTileCount: visibleTiles.length });

    // Sort by priority (CRITICAL > HIGH > MEDIUM > LOW)
    const sortedTiles = sortTilesByPriority(visibleTiles);

    console.info('[getIntelligenceTiles] Generated tiles', {
      role,
      snapshotCount: snapshots.length,
      tileCount: sortedTiles.length,
    });

    return response(200, {
      tiles: sortedTiles.slice(0, limit),
      total: sortedTiles.length,
    });
  } catch (err) {
    console.error('[getIntelligenceTiles] Error', { error: err.message });
    return response(500, { error: 'Failed to fetch intelligence tiles' });
  }
};

/**
 * REC-01: the ids of the candidates of this company whose hiring manager is this person (the candidates' own rows).
 * An empty set when the caller has no person id.
 */
async function managedCandidateIds(T, tenantId, managerId) {
  const ids = new Set();
  if (!managerId) return ids;
  let startKey;
  do {
    const res = await dynamoDB.send(new QueryCommand({
      TableName: STATE_TABLE,
      IndexName: 'GSI1',
      KeyConditionExpression: 'GSI1PK = :pk AND begins_with(GSI1SK, :saga)',
      FilterExpression: 'hiringManagerId = :hm',
      ExpressionAttributeValues: {
        ':pk': { S: T.tenantKey(tenantId) },
        ':saga': { S: 'SAGA#' },
        ':hm': { S: managerId },
      },
      ...(startKey ? { ExclusiveStartKey: startKey } : {}),
    }));
    for (const item of res.Items || []) {
      const row = unmarshall(item);
      if (T.ownsRow(row, tenantId) && row.candidateId) ids.add(row.candidateId);
    }
    startKey = res.LastEvaluatedKey;
  } while (startKey);
  return ids;
}

/**
 * Fetch signal snapshots from DynamoDB
 */
async function fetchSnapshots(T, tenantId, opts = {}) {
  const { ownerId, role, limit = 50 } = opts;

  // If ownerId provided, use GSI1 for scoped query
  if (ownerId && role) {
    const result = await dynamoDB.send(new QueryCommand({
      TableName: STATE_TABLE,
      IndexName: 'GSI1',
      KeyConditionExpression: 'GSI1PK = :gsi1pk',
      ExpressionAttributeValues: {
        ':gsi1pk': { S: `OWNER#${ownerId}#${role}` },
      },
      Limit: limit,
      ScanIndexForward: false, // Most recent first
    }));

    return (result.Items || []).map(item => unmarshall(item)).filter(row => T.ownsRow(row, tenantId));
  }

  // Otherwise, query by tenant snapshot partition.
  // Rows come back in candidate-id order, so read every page first and only then sort by computedAt
  // and cut to the limit; cutting first would drop the newest rows whose ids sort late.
  const MAX_SNAPSHOT_ROWS = 5000; // safety stop so one company cannot run the Lambda out of time
  const rows = [];
  let startKey;
  do {
    const result = await dynamoDB.send(new QueryCommand({
      TableName: STATE_TABLE,
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :sk)',
      ExpressionAttributeValues: {
        ':pk': { S: T.tenantKey(tenantId, 'SNAP') },
        ':sk': { S: 'CAND#' },
      },
      ExclusiveStartKey: startKey,
    }));
    for (const item of result.Items || []) rows.push(unmarshall(item));
    startKey = rows.length < MAX_SNAPSHOT_ROWS ? result.LastEvaluatedKey : undefined;
    if (startKey === undefined && result.LastEvaluatedKey) {
      console.warn('[getIntelligenceTiles] Snapshot read stopped at the safety cap; newer rows may be missing', { rowsRead: rows.length, cap: MAX_SNAPSHOT_ROWS });
    }
  } while (startKey);

  // Sort by computedAt (most recent first) since DynamoDB sorts by SK (alphabetical)
  const snapshots = rows.filter(row => T.ownsRow(row, tenantId));
  snapshots.sort((a, b) => {
    const timeA = new Date(a.computedAt || 0).getTime();
    const timeB = new Date(b.computedAt || 0).getTime();
    return timeB - timeA; // Descending (newest first)
  });
  return snapshots.slice(0, limit);
}

// Exported for the unit test only (paging); the handler is the one entry point at run time.
exports.fetchSnapshots = fetchSnapshots;

/**
 * Fetch user's dismissal overlay (EPIC 1 Task 1.2)
 * Returns Map of tileKey → { action, snoozeUntil, snapshotSignature }
 * Single query per request (no N+1)
 */
async function fetchDismissalOverlay(T, tenantId, userId) {
  try {
    const result = await dynamoDB.send(new QueryCommand({
      TableName: DISMISSALS_TABLE,
      KeyConditionExpression: 'PK = :pk',
      ExpressionAttributeValues: {
        ':pk': { S: `USER#${userId}` },
      },
      Limit: 100, // Most users won't have more than 100 dismissals
    }));

    const overlay = new Map();
    for (const item of result.Items || []) {
      const record = unmarshall(item);
      if (!T.ownsRow(record, tenantId)) continue;
      // Extract tileKey from SK: "TILEDISMISS#{tileKey}"
      const tileKey = record.SK?.replace(/^TILEDISMISS#/, '');
      if (tileKey) {
        overlay.set(tileKey, {
          action: record.action,
          snoozeUntil: record.snoozeUntil,
          snapshotSignature: record.snapshotSignature,
        });
      }
    }

    return overlay;
  } catch (error) {
    console.warn('[fetchDismissalOverlay] Failed to fetch dismissals - showing all tiles', { error: error.message });
    return new Map(); // Fail open - show all tiles if dismissals unavailable
  }
}

/**
 * Apply aggregate-and-route tile model (EPIC 1 Task 1.4)
 * Groups tiles by rule → creates aggregate tiles with count + routeTarget
 * Promotes top 1-3 CRITICAL tiles to per-entity mode
 */
function applyAggregationModel(rawTiles, tenantId, role) {
  // Group tiles by ruleId
  const ruleGroups = new Map();
  for (const tile of rawTiles) {
    const ruleId = tile.ruleId || 'UNKNOWN';
    if (!ruleGroups.has(ruleId)) {
      ruleGroups.set(ruleId, []);
    }
    ruleGroups.get(ruleId).push(tile);
  }

  const resultTiles = [];

  // Process each rule group
  for (const [ruleId, tiles] of ruleGroups.entries()) {
    // If only 1-2 tiles, or all non-CRITICAL, keep as-is (per-entity)
    if (tiles.length <= 2) {
      for (const tile of tiles) {
        tile.mode = 'per-entity';
      }
      resultTiles.push(...tiles);
      continue;
    }

    // Multiple tiles (3+): every candidate keeps its own tile (REC-09 rule 5: a tile for every rule that holds), and one summary
    // tile is added after them. 28 Nov, rule 6: before this, only the top CRITICAL ones kept a tile and the rest were folded into
    // the summary, so a Recruiter with three over-time candidates saw "3 items require attention" and no names.
    for (const tile of tiles) tile.mode = 'per-entity';
    resultTiles.push(...tiles);
    const aggregateCandidates = tiles;

    if (aggregateCandidates.length > 0) {
      // Create aggregate tile
      const firstTile = aggregateCandidates[0];
      const ruleName = ruleId;

      const aggregateTile = {
        id: `tile-aggregate-${ruleId}`,
        mode: 'aggregate',
        priority: firstTile.priority,
        title: ruleName,
        description: `${aggregateCandidates.length} items require attention`,
        entityType: firstTile.entityType,
        entityId: null, // No specific entity for aggregate
        entityName: null,
        currentStage: null,
        signals: [],
        actions: [
          {
            id: 'view-all',
            label: 'View All',
            icon: 'pi pi-list',
            type: 'primary',
            route: `/platform/talentflow/candidates`, // Will be enhanced with filters
          },
        ],
        // The newest of the tiles it holds, so the same list reads the same twice (a company's list must not change because
        // another company wrote: TEN-04 compares it before and after).
        createdAt: aggregateCandidates.map((t) => String(t.createdAt ?? '')).sort().pop() || firstTile.createdAt,
        ruleId,
        count: aggregateCandidates.length,
        routeTarget: {
          view: 'candidates',
          filters: {
            ruleId,
            role,
          },
        },
      };

      resultTiles.push(aggregateTile);
    }
  }

  return resultTiles;
}

/**
 * Rank tiles by scoring function (§4.4 design)
 * score = severityWeight + businessImpactWeight + actionabilityWeight - ageDecay
 */
function rankTiles(tiles) {
  return [...tiles].sort((a, b) => {
    const scoreA = calculateTileScore(a);
    const scoreB = calculateTileScore(b);
    return scoreB - scoreA; // Descending
  });
}

/**
 * Calculate tile ranking score (§4.4 design)
 */
function calculateTileScore(tile) {
  // Severity weight
  const severityWeights = { CRITICAL: 100, HIGH: 60, MEDIUM: 30, LOW: 10 };
  let score = severityWeights[tile.priority] || 0;

  // Business impact weight (based on ruleId pattern)
  if (tile.ruleId?.includes('OFFER') || tile.ruleId?.includes('ONBOARD')) {
    score += 40; // Offer/onboarding highest impact
  } else if (tile.ruleId?.includes('SLA') || tile.ruleId?.includes('PROVISION')) {
    score += 30; // Time-sensitive operations
  } else if (tile.ruleId?.includes('EVAL') || tile.ruleId?.includes('DECISION')) {
    score += 20; // Decision points
  } else {
    score += 10; // Housekeeping/general
  }

  // Actionability weight (tiles with primary actions score higher)
  if (tile.actions?.some(a => a.type === 'primary')) {
    score += 15;
  }

  // Age decay (tiles older than 24h get slight penalty)
  const ageHours = (Date.now() - new Date(tile.createdAt).getTime()) / (1000 * 60 * 60);
  if (ageHours > 24) {
    score -= Math.min(20, Math.floor(ageHours / 24) * 2); // -2 per day, max -20
  }

  return score;
}

/**
 * Apply dismissal/snooze filter to tiles (EPIC 1 Task 1.2)
 * Filters out dismissed/snoozed tiles based on user's overlay
 */
function applyDismissalFilter(tiles, dismissalOverlay) {
  const now = new Date().toISOString();

  return tiles.filter(tile => {
    // Compute tileKey from tile.entityId and tile.ruleId
    const tileKey = `${tile.entityId}#${tile.ruleId}`;

    // Check if user has a dismissal record for this tileKey
    const dismissal = dismissalOverlay.get(tileKey);
    if (!dismissal) {
      return true; // No dismissal → show tile
    }

    // Compute current snapshotSignature (for now, use tileKey)
    // In future: hash of actual condition so recurring issues resurface
    const currentSignature = tileKey;

    // Check action type
    if (dismissal.action === 'DISMISS') {
      // Skip if signature matches (same condition still active)
      if (dismissal.snapshotSignature === currentSignature) {
        return false; // Hide tile
      }
      // If signature changed (condition cleared and re-triggered), show tile
      return true;
    }

    if (dismissal.action === 'SNOOZE') {
      // Skip if snooze window hasn't expired yet
      if (dismissal.snoozeUntil && now < dismissal.snoozeUntil) {
        return false; // Hide tile until snoozeUntil
      }
      // Snooze expired → show tile
      return true;
    }

    if (dismissal.action === 'ACKNOWLEDGE') {
      // Acknowledge doesn't hide the tile (just records user saw it)
      // Future: could add "don't show again" behavior for ACK
      return true;
    }

    // Unknown action → show tile
    return true;
  });
}

/**
 * REC-09 rule 1 and 5: a tile for every rule the candidate's locked INTELLIGENCE_RULES version holds and whose conditions hold now.
 * Numbers that depend on the time are worked out from the candidate's own row at this moment, never taken from a saved snapshot.
 */
async function tilesFromRules(T, tenantId, snapshots, callerId, event = null) {
  const S = await import('../shared/recruitment-settings.mjs');
  const { judge, RETIRED, TIME_RULE_STATUS, OFFER_RULE_STATE } = await import('../shared/intelligence-rules.mjs');
  const { flagTitle, dayName } = await import('../shared/flag-titles.mjs');
  const { withAddedRules } = await import('../shared/standard-rules.mjs');
  const { quietSignals } = await import('../shared/last-heard.mjs');
  const { missedNow } = await import('../shared/interview-missed.mjs');
  const { flagPersonName, namesAPerson, flagDueAt, showsVotes, withoutScoreNumbers } = await import('../shared/flag-people.mjs');
  const RA = await import('../shared/recruitment-access.mjs');
  const { decisionDeciderOf } = await import('../shared/recruitment-actions/candidate-progress.mjs');
  // Each snapshot needs a handful of reads of its own (its row, the company's active settings, its own rows), one after the other.
  // Done one candidate at a time, 100 candidates took about 10 s on dev. A few candidates run together; the tiles still come back
  // in snapshot order, so the answer is the same as before.
  // The company's settings are read once for the whole request, not again for each candidate (that was about 24 reads each).
  const settingsCache = {};
  const perSnapshot = await mapWithLimit(snapshots, TILE_CONCURRENCY, async (snapshot) => {
    const made = [];
    if (snapshot.entityType !== 'CANDIDATE' || !snapshot.signals) return made;
    const got = await dynamoDB.send(new GetItemCommand({ TableName: STATE_TABLE, Key: { PK: { S: `CANDIDATE#${snapshot.entityId}` }, SK: { S: 'SAGA' } } }));
    const saga = got.Item ? unmarshall(got.Item) : null;
    if (!saga || !T.ownsRow(saga, tenantId)) return made;
    // REC-17: the gone-quiet signals come from the row and its interview rows at this moment (one Query of the candidate's own rows).
    let read;
    try {
      read = await Promise.all([
        S.settingsForRead(tenantId, saga, settingsCache),
        S.lockedVersions(tenantId, saga, settingsCache),
        // NH-570: only the two kinds of row this works from (interviews and votes), not every row of the candidate's partition.
        ownRows(snapshot.entityId),
      ]);
    } catch (e) {
      // NH-250: a candidate locked to a setting version that is gone gets no tiles; the others still do.
      if (e?.name === 'SettingVersionMissing') return made;
      throw e;
    }
    const [{ settings, used }, versions, ownRead] = read;
    const own = ownRead;
    const ownInterviews = own.filter((r) => String(r.SK).startsWith('INTERVIEW#') && T.ownsRow(r, tenantId));
    const ownVotes = own.filter((r) => String(r.SK).startsWith('VOTE#'));
    // REC-09.4: the Missed interview signal is judged now from the marker and the candidate's own rows, never taken from the snapshot.
    const signals = { ...snapshot.signals, ...freshSignals(saga, settings), ...quietSignals(saga, ownInterviews, Date.now()), INTERVIEW_MISSED: missedNow(saga, ownInterviews, ownVotes) };
    // NH-363: a hiring manager who may not decide this candidate gets no vote flag and no score number (same test as the record's can_decide).
    const hideVotes = !!event && !RA.isRecruiter(event) && !RA.canDecide(event, saga, decisionDeciderOf(settings, saga));
    const superseded = new Set();
    const ordered = [...withAddedRules(settings.INTELLIGENCE_RULES?.rules ?? [])].sort((a, b) => (b.supersedes?.length ? 1 : 0) - (a.supersedes?.length ? 1 : 0));
    for (const rule of ordered) {
      if (!rule.enabled || RETIRED.includes(rule.id) || superseded.has(rule.id)) continue;
      const { matched, seen } = judge(rule, signals, settings);
      if (!matched) continue;
      for (const id of rule.supersedes ?? []) superseded.add(id);
      if (hideVotes && showsVotes(rule)) continue;
      let name = snapshot.entityName || [saga.firstName, saga.lastName].filter(Boolean).join(' ');
      if (namesAPerson(rule.id)) {
        // The candidate's own rows were read just above; they are the same rows this needs.
        const person = await flagPersonName(tenantId, rule.id, { interviews: own.filter((r) => String(r.SK).startsWith('INTERVIEW#')), votes: own.filter((r) => String(r.SK).startsWith('VOTE#')), slaThresholds: settings.SLA_THRESHOLDS });
        if (person !== null) name = person;
      }
      const title = flagTitle(rule.id, { stage: STAGE_LABELS[stageOf(snapshot)] ?? '', name, day: dayName(String(saga.expiryDate ?? '').slice(0, 10)) }) ?? rule.name;
      const tile = {
        ...createTile(snapshot, { priority: rule.severity ?? 'MEDIUM', title, description: title, ruleId: rule.id }),
        why: { rule_id: rule.id, signals_seen: seen, rule_version: versions.INTELLIGENCE_RULES ?? null, ...withFacts(TIME_RULE_STATUS, rule.id, saga, settings, used, snapshot) },
      };
      // NH-345: the live offer the two offer flags are about (top level, never in why), checked for company, candidate and state.
      if (OFFER_RULE_STATE[rule.id]) {
        const offer = await liveOffer(T, tenantId, snapshot.entityId, OFFER_RULE_STATE[rule.id], callerId);
        if (offer) tile.offer = offer;
      }
      // NH-345: when the feedback the title names fell due.
      const due = flagDueAt(rule.id, { interviews: own.filter((r) => String(r.SK).startsWith('INTERVIEW#')), votes: own.filter((r) => String(r.SK).startsWith('VOTE#')), slaThresholds: settings.SLA_THRESHOLDS });
      if (due) tile.dueAt = due;
      made.push(hideVotes ? withoutScoreNumbers(tile) : tile);
    }
    return made;
  });
  return perSnapshot.flat();
}

/** NH-570: the candidate's interview rows and vote rows (every page of each), read side by side. Nothing else in the partition is read. */
async function ownRows(candidateId) {
  const kind = async (prefix) => {
    const items = [];
    let startKey;
    do {
      const res = await dynamoDB.send(new QueryCommand({
        TableName: STATE_TABLE,
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :sk)',
        ExpressionAttributeValues: { ':pk': { S: `CANDIDATE#${candidateId}` }, ':sk': { S: prefix } },
        ...(startKey ? { ExclusiveStartKey: startKey } : {}),
      }));
      for (const i of res.Items || []) items.push(unmarshall(i));
      startKey = res.LastEvaluatedKey;
    } while (startKey);
    return items;
  };
  const [interviews, votes] = await Promise.all([kind('INTERVIEW#'), kind('VOTE#')]);
  return [...interviews, ...votes];
}

/** NH-345: { id, requestedBy, draftedByMe } of the candidate's live offer when it is this company's, this candidate's and in `state`; else null. */
async function liveOffer(T, tenantId, candidateId, state, callerId) {
  try {
    const { mapState } = await import('../shared/offer-states.mjs');
    const lock = await dynamoDB.send(new GetItemCommand({ TableName: STATE_TABLE, Key: { PK: { S: T.tenantKey(tenantId, 'OFFER_LIVE', candidateId) }, SK: { S: 'LOCK' } } }));
    const id = lock.Item ? unmarshall(lock.Item).live_offer_id : undefined;
    if (typeof id !== 'string' || id === '') return null;
    const got = await dynamoDB.send(new GetItemCommand({ TableName: STATE_TABLE, Key: { PK: { S: `OFFER#${id}` }, SK: { S: 'OFFER' } } }));
    const row = got.Item ? unmarshall(got.Item) : null;
    if (!row || !T.ownsRow(row, tenantId) || row.candidate_id !== candidateId || mapState(row.state) !== state) return null;
    return { id, requestedBy: typeof row.drafted_by_name === 'string' && row.drafted_by_name !== '' ? row.drafted_by_name : null, draftedByMe: !!callerId && row.drafted_by === callerId };
  } catch (e) {
    console.warn('[getIntelligenceTiles] Live offer not read', { error: e?.name });
    return null;
  }
}

// How many candidates are worked out at the same time. Small on purpose.
const TILE_CONCURRENCY = 8;

/** Runs fn over items, at most `limit` at a time, and gives the results back in the order of items. */
async function mapWithLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const at = next++;
      results[at] = await fn(items[at]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

// Exported for the unit test only.
exports.tilesFromRules = tilesFromRules;

const DAY_MS = 86_400_000;
/** The stage hours freshSignals uses for this row (largest top-level number for the row's stage), or undefined. */
function stageHours(saga, settings) {
  const code = normaliseStage(saga);
  let hours;
  for (const [k, h] of Object.entries(settings.SLA_THRESHOLDS ?? {})) if (typeof h === 'number' && normaliseStage(k) === code) hours = Math.max(hours ?? 0, h);
  return hours || undefined;
}
/** REC-UI-05.2: the values the two time rules judged, worked out now; {} when any of them is not fresh. */
// factStatus (TIME_RULE_STATUS in lambda/shared/intelligence-rules.mjs) names the two rules and the fresh status each is about; this file names no rule id.
function withFacts(factStatus, ruleId, saga, settings, used, snapshot) {
  if (!factStatus[ruleId]) return {};
  const entered = Date.parse(saga.stageEnteredAt);
  const hours = stageHours(saga, settings);
  if (!Number.isFinite(entered) || !hours) return {};
  const stage = normaliseStage(saga);
  if (stage !== stageOf(snapshot)) return {};
  const now = Date.now();
  const share = (now - entered) / 3_600_000 / hours;
  const status = share >= 1 ? 'BREACHED' : share >= 0.75 ? 'AT_RISK' : 'ON_TRACK';
  if (status !== factStatus[ruleId]) return {};
  const facts = {
    stage, daysInStage: Math.floor((now - entered) / DAY_MS), enteredStageOn: new Date(entered + 2 * 3_600_000).toISOString().slice(0, 10),
    limitHours: hours, dueAt: new Date(entered + hours * 3_600_000).toISOString(),
  };
  const v = used?.SLA_THRESHOLDS;
  if (v !== undefined && v !== null) facts.limitVersion = v;
  return { facts };
}
/** The signals that move with the clock, from the candidate's row and settings, at this moment. */
function freshSignals(saga, settings) {
  const out = {};
  const now = Date.now();
  const entered = Date.parse(saga.stageEnteredAt);
  if (Number.isFinite(entered)) {
    out.DAYS_IN_CURRENT_STAGE = Math.floor((now - entered) / DAY_MS);
    const code = normaliseStage(saga);
    const limits = settings.SLA_THRESHOLDS ?? {};
    let hours;
    for (const [k, h] of Object.entries(limits)) if (typeof h === 'number' && normaliseStage(k) === code) hours = Math.max(hours ?? 0, h);
    if (hours) {
      const used = (now - entered) / 3_600_000 / hours;
      out.SLA_STATUS = used >= 1 ? 'BREACHED' : used >= 0.75 ? 'AT_RISK' : 'ON_TRACK';
    }
  }
  const expiry = Date.parse(saga.expiryDate);
  if (Number.isFinite(expiry)) out.OFFER_DAYS_TO_EXPIRY = Math.floor((expiry - now) / DAY_MS);
  const approvalSince = Date.parse(saga.approvalStartedAt);
  if (!saga.currentApprovalStep) out.APPROVAL_STEP_AGE = null;
  else if (Number.isFinite(approvalSince)) out.APPROVAL_STEP_AGE = Math.floor((now - approvalSince) / DAY_MS);
  return out;
}

/**
 * Create a tile object from snapshot and rule metadata
 */
function createTile(snapshot, opts) {
  const signals = snapshot.signals || {};

  const tile = {
    id: `tile-${snapshot.entityId}-${opts.ruleId}`,
    priority: opts.priority,
    title: opts.title,
    description: opts.description,
    entityType: snapshot.entityType,
    entityId: snapshot.entityId,
    entityName: snapshot.entityName || 'Unknown',
    currentStage: stageOf(snapshot),
    signals: extractDisplaySignals(snapshot),
    actions: getDefaultActions(snapshot),
    createdAt: snapshot.computedAt,
    ruleId: opts.ruleId,
  };

  // Add acknowledgeOnly flag if specified
  if (opts.acknowledgeOnly) {
    tile.acknowledgeOnly = true;
  }

  return tile;
}

/**
 * Extract displayable signal pills for tile
 */
function extractDisplaySignals(snapshot) {
  const signals = [];
  const s = snapshot.signals || {};

  if (snapshot.currentStage) {
    signals.push({
      label: 'Stage',
      value: STAGE_LABELS[stageOf(snapshot)] || snapshot.currentStage,
      type: 'info',
    });
  }

  if (s.SLA_STATUS) {
    signals.push({
      label: 'SLA',
      value: s.SLA_STATUS,
      type: s.SLA_STATUS === 'BREACHED' ? 'error' : s.SLA_STATUS === 'AT_RISK' ? 'warning' : 'success',
    });
  }

  if (s.FINAL_SCORE !== null && s.FINAL_SCORE !== undefined) {
    const score = s.FINAL_SCORE;
    signals.push({
      label: 'Score',
      value: `${score}%`,
      type: score >= 85 ? 'success' : score >= 60 ? 'info' : 'warning',
    });
  }

  // 28 Nov: the 0 to 100 risk score is gone from the pack, so no tile shows it (REC-09 changes, item 2).

  if (s.DAYS_IN_CURRENT_STAGE !== null && s.DAYS_IN_CURRENT_STAGE !== undefined && s.DAYS_IN_CURRENT_STAGE >= 7) {
    signals.push({
      label: 'In Stage',
      value: `${s.DAYS_IN_CURRENT_STAGE}d`,
      type: s.DAYS_IN_CURRENT_STAGE >= 14 ? 'warning' : 'info',
    });
  }

  if (s.ONBOARDING_READINESS !== null && s.ONBOARDING_READINESS !== undefined) {
    signals.push({
      label: 'Ready',
      value: `${s.ONBOARDING_READINESS}%`,
      type: s.ONBOARDING_READINESS >= 75 ? 'success' : s.ONBOARDING_READINESS >= 50 ? 'warning' : 'error',
    });
  }

  return signals;
}

/**
 * Get default actions for a tile
 */
function getDefaultActions(snapshot) {
  return [
    {
      id: 'view',
      label: 'View',
      icon: 'pi pi-eye',
      type: 'primary',
      route: `/platform/talentflow/candidates/${snapshot.entityId}`,
    },
  ];
}

/**
 * Sort tiles by priority
 */
function sortTilesByPriority(tiles) {
  const priorityOrder = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
  return [...tiles].sort((a, b) =>
    (priorityOrder[a.priority] ?? 4) - (priorityOrder[b.priority] ?? 4)
  );
}

/**
 * Build HTTP response
 */
function response(statusCode, body) {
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
