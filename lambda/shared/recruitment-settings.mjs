// REC-12: the shape, defaults and validator of every Recruitment setting, the one reader (getRecruitmentSettings) that gives
// a candidate the versions it is locked to, and the template renderer. Pure data in, plain objects out; no company ever
// comes from a request here, only from the caller's own sign-in (TEN-03).
import { STAGE_CODES, normaliseStage } from './recruitment-stages.mjs';
import { TARGETS, ACTIONS } from './intelligence-rules.mjs';
import { ADDED_RULES } from './standard-rules.mjs';

export const TYPES = ['STAGE_CONFIG', 'SENIORITY_PROFILES', 'INTERVIEW_TYPES', 'PANEL_CONFIG', 'SCORING_WEIGHTS', 'REJECTION_RULES', 'APPROVAL_RULES', 'SLA_THRESHOLDS', 'SENTIMENT_SCALE', 'EMAIL_TEMPLATES', 'INTELLIGENCE_RULES', 'RETENTION'];
export const LOCK_TYPES = TYPES.filter((t) => t !== 'RETENTION');
export const REASONS = ['NOT_RIGHT_SKILLS', 'NOT_RIGHT_EXPERIENCE', 'CHOSE_ANOTHER', 'WITHDREW', 'SALARY_MISMATCH', 'DID_NOT_ATTEND', 'ROLE_CLOSED', 'OTHER'];
export const PLACEHOLDERS = ['company', 'role', 'candidate', 'first_name', 'date', 'due', 'link', 'expires', 'start_date'];

export const TEMPLATE_TEXTS = {
  interviewer_reminder: { subject: 'Your feedback on {candidate} is due', body: 'You interviewed {candidate} for {role} on {date}. Your feedback is due {due}. Open: {link}' },
  candidate_notice: { subject: 'Your application at {company}', body: '{company} has added your details to apply for {role}. We keep your name, contact details, CV and interview notes to run this application. If you are not hired, they are removed after 6 months. To see, correct or remove your details, reply to this email.' },
  candidate_check_in: { body: 'Hi {first_name}, checking in on your application for {role} at {company}. Is there anything you need from us before the next step?' },
  offer_follow_up: { body: 'Hi {first_name}, a reminder that your offer for {role} expires on {date}. Let me know if you have any questions.' },
};

const LEVELS = ['JUNIOR', 'MID', 'SENIOR'];
// Hours a candidate may sit in each open stage (the longest of the old stages that now make up each one).
const [S_FIRST, S_SECOND, S_THIRD, S_FOURTH] = STAGE_CODES;
const LEGACY_SLA = { [S_FIRST]: 24, [S_SECOND]: 48, [S_THIRD]: 96, [S_FOURTH]: 72 };
const byLevel = (v) => Object.fromEntries(LEVELS.map((l) => [l, v]));
function rule(id, name, severity, targetRoles, conditions, cooldown, action = { type: 'NOTIFY' }) {
  return { id, name, enabled: true, severity, targetRoles, conditions: conditions.map(([signal, operator, value]) => ({ signal, operator, value })), action: { ...action, cooldown } };
}
export const DEFAULTS = {
  STAGE_CONFIG: { screening: true },
  SENIORITY_PROFILES: { levels: LEVELS.map((key, i) => ({ key, label: key[0] + key.slice(1).toLowerCase(), order: i + 1 })) },
  INTERVIEW_TYPES: {
    types: [['PHONE_SCREEN', 'Phone Screen'], ['TECHNICAL', 'Technical'], ['BEHAVIORAL', 'Behavioral'], ['CULTURE_FIT', 'Culture Fit'], ['FINAL', 'Final']].map(([key, label]) => ({ key, label, optional: false })),
    requiredByLevel: { JUNIOR: ['PHONE_SCREEN'], MID: ['PHONE_SCREEN', 'TECHNICAL'], SENIOR: ['PHONE_SCREEN', 'TECHNICAL', 'BEHAVIORAL'] },
  },
  PANEL_CONFIG: { panelSize: { JUNIOR: 2, MID: 3, SENIOR: 4 }, guestAllowed: true, hrMayEnterForMember: true },
  SCORING_WEIGHTS: { scale: { min: 1, max: 5 }, defaultCriteria: [{ key: 'technical', label: 'Technical' }, { key: 'communication', label: 'Communication' }, { key: 'culturalFit', label: 'Cultural fit' }, { key: 'problemSolving', label: 'Problem solving' }], weights: null },
  REJECTION_RULES: { decider: byLevel('HR_OR_HM'), reasons: REASONS, secondConfirmation: byLevel(false), reviewVoteLevel: 'STRONG_NO', reviewBelowScore: null },
  APPROVAL_RULES: { mode: 'ONE_APPROVER' },
  // The stage-name limits are today's (lambda/shared/config-reader.js): monitorTalentFlowSLAs still reads them by those names until
  // REC-03 moves it to the shared stage file, so the Standard pack keeps them next to the new keys.
  SLA_THRESHOLDS: { ...LEGACY_SLA, stageLimitHours: byLevel(72), riskPoints: [50, 75, 100], engagementLimitDays: 7, feedbackDueHours: 48, interviewMissedAfterHours: 24, offerExpiryWarningDays: 3, quietAfterDays: 5, strongScoreAtLeast: 4.0 },
  SENTIMENT_SCALE: { moods: [['VERY_INTERESTED', 'Very interested', false], ['INTERESTED', 'Interested', false], ['NEUTRAL', 'Neutral', false], ['HESITANT', 'Hesitant', true], ['DISENGAGED', 'Disengaged', true]].map(([key, label, atRisk]) => ({ key, label, atRisk })) },
  EMAIL_TEMPLATES: TEMPLATE_TEXTS,
  INTELLIGENCE_RULES: { rules: [
    rule('RULE-SLA-001', 'Over the time limit', 'HIGH', ['HR_RECRUITMENT', 'HIRING_MANAGER'], [['SLA_STATUS', 'equals', 'BREACHED']], 24),
    rule('RULE-SLA-002', 'Close to the time limit', 'MEDIUM', ['HR_RECRUITMENT'], [['SLA_STATUS', 'equals', 'AT_RISK']], 24),
    rule('RULE-FEEDBACK-001', 'Feedback overdue', 'MEDIUM', ['HR_RECRUITMENT'], [['PANEL_FEEDBACK_PENDING_COUNT', 'greaterThan', 0]], 24),
    rule('RULE-PANEL-001', 'Panel split', 'HIGH', ['DECIDER'], [['PANEL_SPLIT_FLAG', 'equals', true]], 72),
    rule('RULE-DECISION-001', 'Decision needed', 'HIGH', ['DECIDER'], [['DECISION_READY', 'equals', true]], 48),
    rule('RULE-APPROVAL-001', 'Offer approval waiting', 'MEDIUM', ['APPROVER'], [['APPROVAL_STEP_AGE', 'greaterThanOrEqual', 2]], 24),
    rule('RULE-OFFER-001', 'Offer close to expiry', 'HIGH', ['HR_RECRUITMENT'], [['OFFER_DAYS_TO_EXPIRY', 'lessThanOrEqual', 3], ['OFFER_DAYS_TO_EXPIRY', 'greaterThanOrEqual', 0]], 24, { type: 'DRAFT_CANDIDATE_MESSAGE', template: 'offer_follow_up' }),
    rule('RULE-MISSED-001', 'Missed interview', 'HIGH', ['HR_RECRUITMENT'], [['INTERVIEW_MISSED', 'equals', true]], 24),
    rule('RULE-STRONGNO-001', 'Strong no to read', 'HIGH', ['DECIDER'], [['STRONG_NO_COUNT', 'greaterThan', 0]], 72),
    ...ADDED_RULES.map((r) => JSON.parse(JSON.stringify(r))),
  ] },
  RETENTION: { notHiredMonths: 6 },
};

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const only = (o, keys) => isObj(o) && Object.keys(o).every((k) => keys.includes(k));
const sameSet = (a, b) => Array.isArray(a) && a.length === b.length && b.every((x) => a.includes(x));
const sameKeys = (o, keys) => isObj(o) && sameSet(Object.keys(o), keys);
const num = (v) => typeof v === 'number' && Number.isFinite(v);
const placeholdersOk = (s) => typeof s === 'string' && [...s.matchAll(/\{([^{}]*)\}/g)].every((m) => PLACEHOLDERS.includes(m[1]));
// NH-253: a key (criteria, moods, interview types, a condition's path) and a label (the screens' own rule: 1 to 40, not only spaces).
const isKey = (v) => typeof v === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(v);
const isLabel = (v) => typeof v === 'string' && v.length >= 1 && v.length <= 40 && v.trim() !== '';
const unique = (list) => new Set(list).size === list.length;
const text = (v, max) => typeof v === 'string' && v.length <= max;
const HOURS = 8760;
const DAYS = 365;
const SEVERITIES = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];
const OPERATORS = ['equals', 'notEquals', 'greaterThan', 'lessThan', 'greaterThanOrEqual', 'lessThanOrEqual', 'in', 'notIn'];
const TEMPLATE_NAMES = ['interviewer_reminder', 'candidate_notice', 'candidate_check_in', 'offer_follow_up', 'offer_letter'];
const SETTING_VALUES = ['SLA_THRESHOLDS.quietAfterDays', 'SLA_THRESHOLDS.strongScoreAtLeast'];
const scalar = (v) => text(v, 200) || num(v) || typeof v === 'boolean';
const conditionValueOk = (v) => scalar(v) || (Array.isArray(v) && v.length <= 50 && v.every((x) => text(x, 200) || num(x)))
  || (sameKeys(v, ['setting']) && SETTING_VALUES.includes(v.setting));
const conditionOk = (c) => only(c, ['signal', 'operator', 'value', 'path']) && typeof c.signal === 'string' && /^[A-Z][A-Z0-9_]{1,63}$/.test(c.signal)
  && OPERATORS.includes(c.operator) && (c.path === undefined || isKey(c.path)) && 'value' in c && conditionValueOk(c.value);
const actionOk = (a) => only(a, ['type', 'cooldown', 'template', 'priority']) && ACTIONS.includes(a.type)
  && (a.cooldown === undefined || (num(a.cooldown) && a.cooldown >= 0 && a.cooldown <= HOURS))
  && (a.template === undefined ? a.type !== 'DRAFT_CANDIDATE_MESSAGE' : TEMPLATE_NAMES.includes(a.template))
  && (a.priority === undefined || SEVERITIES.includes(a.priority));
const ruleOk = (r) => only(r, ['id', 'name', 'enabled', 'severity', 'targetRoles', 'description', 'category', 'conditions', 'action', 'supersedes'])
  && (r.supersedes === undefined || (Array.isArray(r.supersedes) && r.supersedes.every((x) => typeof x === 'string' && /^RULE-[A-Z0-9-]{2,40}$/.test(x))))
  && typeof r.id === 'string' && /^RULE-[A-Z0-9-]{2,40}$/.test(r.id) && typeof r.name === 'string' && r.name.length >= 1 && r.name.length <= 80 && r.name.trim() !== ''
  && typeof r.enabled === 'boolean' && SEVERITIES.includes(r.severity)
  && (r.description === undefined || text(r.description, 500)) && (r.category === undefined || text(r.category, 40))
  && Array.isArray(r.targetRoles) && r.targetRoles.length > 0 && r.targetRoles.every((t) => TARGETS.includes(t))
  && Array.isArray(r.conditions) && r.conditions.length >= 1 && r.conditions.length <= 10 && r.conditions.every(conditionOk)
  && actionOk(r.action);

/** REC-17: the name of the gone-quiet setting that is out of range, if any (quietAfterDays: whole 1 to 60; strongScoreAtLeast: 1.0 to 5.0, one decimal). */
export function badQuietField(d) {
  if (d?.quietAfterDays !== undefined && !(Number.isInteger(d.quietAfterDays) && d.quietAfterDays >= 1 && d.quietAfterDays <= 60)) return 'quietAfterDays';
  const s = d?.strongScoreAtLeast;
  if (s !== undefined && !(typeof s === 'number' && Number.isFinite(s) && s >= 1 && s <= 5 && Math.abs(s * 10 - Math.round(s * 10)) < 1e-9)) return 'strongScoreAtLeast';
  return undefined;
}

/** ctx = { levels: [keys], typeKeys: [keys] } of the company's active SENIORITY_PROFILES and INTERVIEW_TYPES. */
export function validate(type, d, ctx = {}) {
  const levels = ctx.levels ?? LEVELS;
  switch (type) {
    case 'STAGE_CONFIG': return only(d, ['screening']) && typeof d.screening === 'boolean';
    case 'SENIORITY_PROFILES':
      return only(d, ['levels']) && Array.isArray(d.levels) && d.levels.length >= 1 && d.levels.length <= 8
        && d.levels.every((l) => sameKeys(l, ['key', 'label', 'order']) && /^[A-Z_]{2,20}$/.test(l.key) && isLabel(l.label) && Number.isInteger(l.order) && l.order >= 1 && l.order <= 99)
        && new Set(d.levels.map((l) => l.key)).size === d.levels.length;
    case 'INTERVIEW_TYPES': {
      if (!sameKeys(d, ['types', 'requiredByLevel']) || !Array.isArray(d.types) || d.types.length < 1 || d.types.length > 20 || !sameKeys(d.requiredByLevel, levels)) return false;
      const keys = d.types.map((t) => t?.key);
      const lengthOk = (t) => t.default_length_minutes === undefined || (Number.isInteger(t.default_length_minutes) && t.default_length_minutes >= 15 && t.default_length_minutes <= 240 && t.default_length_minutes % 15 === 0);
      return d.types.every((t) => (sameKeys(t, ['key', 'label', 'optional']) || sameKeys(t, ['key', 'label', 'optional', 'default_length_minutes'])) && lengthOk(t) && isKey(t.key) && isLabel(t.label) && typeof t.optional === 'boolean')
        && unique(keys) && levels.every((l) => Array.isArray(d.requiredByLevel[l]) && d.requiredByLevel[l].every((k) => keys.includes(k)) && unique(d.requiredByLevel[l]));
    }
    case 'PANEL_CONFIG':
      return only(d, ['panelSize', 'guestAllowed', 'hrMayEnterForMember', 'interview_emails', 'candidate_interview_emails'])
        && (d.interview_emails === undefined || d.interview_emails === 'ON' || d.interview_emails === 'OFF')
        && (d.candidate_interview_emails === undefined || d.candidate_interview_emails === 'OFF')
        && (d.panelSize === undefined || (sameKeys(d.panelSize, levels) && levels.every((l) => Number.isInteger(d.panelSize[l]) && d.panelSize[l] >= 1 && d.panelSize[l] <= 20)))
        && (d.guestAllowed === undefined || typeof d.guestAllowed === 'boolean')
        && (d.hrMayEnterForMember === undefined || typeof d.hrMayEnterForMember === 'boolean');
    case 'SCORING_WEIGHTS':
      return only(d, ['scale', 'defaultCriteria', 'weights']) && d.weights === null && sameKeys(d.scale, ['min', 'max']) && d.scale.min === 1 && d.scale.max === 5
        && Array.isArray(d.defaultCriteria) && d.defaultCriteria.length >= 1 && d.defaultCriteria.length <= 12
        && d.defaultCriteria.every((c) => sameKeys(c, ['key', 'label']) && isKey(c.key) && isLabel(c.label)) && unique(d.defaultCriteria.map((c) => c.key));
    case 'REJECTION_RULES':
      return sameKeys(d, ['decider', 'reasons', 'secondConfirmation', 'reviewVoteLevel', 'reviewBelowScore'])
        && sameKeys(d.decider, levels) && levels.every((l) => ['HR_ONLY', 'HR_OR_HM'].includes(d.decider[l]))
        && sameKeys(d.secondConfirmation, levels) && levels.every((l) => typeof d.secondConfirmation[l] === 'boolean')
        && JSON.stringify(d.reasons) === JSON.stringify(REASONS)
        && (d.reviewVoteLevel === null || d.reviewVoteLevel === 'STRONG_NO')
        && (d.reviewBelowScore === null || (num(d.reviewBelowScore) && d.reviewBelowScore >= 1 && d.reviewBelowScore <= 5));
    case 'APPROVAL_RULES': return sameKeys(d, ['mode']) && d.mode === 'ONE_APPROVER';
    case 'SLA_THRESHOLDS':
      // A company's saved limits may still hold the stage names it was saved with: any name the stage file knows is allowed, so a
      // save of those limits is not refused. Each is a number of hours.
      return isObj(d) && Object.keys(d).every((k) => Object.keys(DEFAULTS.SLA_THRESHOLDS).includes(k) || normaliseStage(k) !== undefined)
        && [...Object.keys(d).filter((k) => normaliseStage(k) !== undefined), 'feedbackDueHours', 'interviewMissedAfterHours', 'offerExpiryWarningDays', 'engagementLimitDays'].every((k) => d[k] === undefined || (num(d[k]) && d[k] >= 0 && d[k] <= (k.endsWith('Days') ? DAYS : HOURS)))
        && badQuietField(d) === undefined
        && (d.stageLimitHours === undefined || (sameKeys(d.stageLimitHours, levels) && levels.every((l) => num(d.stageLimitHours[l]) && d.stageLimitHours[l] >= 0 && d.stageLimitHours[l] <= HOURS)))
        && (d.riskPoints === undefined || (Array.isArray(d.riskPoints) && d.riskPoints.length === 3 && d.riskPoints.every((n) => num(n) && n > 0 && n <= 100) && d.riskPoints[0] < d.riskPoints[1] && d.riskPoints[1] < d.riskPoints[2]));
    case 'SENTIMENT_SCALE':
      return sameKeys(d, ['moods']) && Array.isArray(d.moods) && d.moods.length >= 2 && d.moods.length <= 7
        && d.moods.every((m) => sameKeys(m, ['key', 'label', 'atRisk']) && isKey(m.key) && isLabel(m.label) && typeof m.atRisk === 'boolean') && unique(d.moods.map((m) => m.key));
    case 'EMAIL_TEMPLATES':
      return isObj(d) && Object.entries(d).every(([k, t]) => TEMPLATE_NAMES.includes(k)
        && only(t, ['subject', 'body']) && placeholdersOk(t.body) && t.body.length <= 10000 && (t.subject === undefined || (placeholdersOk(t.subject) && t.subject.length <= 200)));
    case 'INTELLIGENCE_RULES':
      return only(d, ['rules']) && Array.isArray(d.rules) && d.rules.length <= 50 && d.rules.every(ruleOk) && unique(d.rules.map((r) => r.id));
    case 'RETENTION': return sameKeys(d, ['notHiredMonths']) && Number.isInteger(d.notHiredMonths) && d.notHiredMonths >= 1 && d.notHiredMonths <= 60;
    default: return true;
  }
}
export const isCovered = (type) => TYPES.includes(type);

const OPEN_CODES = STAGE_CODES.slice(0, 4);
/**
 * REC-03.3: a stored SLA_THRESHOLDS object with every old stage name folded into its code. 'same-as-read' gives the longest of the
 * code and its old names (what the hourly check reads, so a fold changes no limit); 'save' lets a code key win (what the person typed).
 * Old names of a closed stage are dropped; HIRED and NOT_HIRED code keys and keys that are not stages are kept as they are.
 */
export function foldStageLimits(data, mode = 'same-as-read') {
  const out = {};
  const old = new Map();
  for (const [k, v] of Object.entries(data ?? {})) {
    const code = normaliseStage(k);
    if (code === undefined || code === k) { out[k] = v; continue; }
    if (!OPEN_CODES.includes(code)) continue;
    if (typeof v === 'number' && Number.isFinite(v)) old.set(code, Math.max(old.get(code) ?? -Infinity, v));
  }
  for (const [code, hours] of old) {
    const typed = out[code];
    if (typeof typed !== 'number') out[code] = typed === undefined || mode === 'same-as-read' ? hours : typed;
    else if (mode !== 'save') out[code] = Math.max(typed, hours);
  }
  return out;
}
/** True when a stored SLA_THRESHOLDS object still holds an old stage name. */
export const holdsOldStage = (data) => Object.keys(data ?? {}).some((k) => { const c = normaliseStage(k); return c !== undefined && c !== k; });

// The AWS packages load on the first read or write, so the shapes, defaults, validator and renderer above work (and are tested)
// with no AWS package installed, as in the CI job of a Lambda that only checks a save.
let aws;
async function load() {
  if (!aws) {
    const [db, util] = await Promise.all([import('@aws-sdk/client-dynamodb'), import('@aws-sdk/util-dynamodb')]);
    aws = { ...db, ...util, client: new db.DynamoDBClient({}) };
  }
  return aws;
}
/** NH-250: a candidate is locked to a setting version whose row is gone (or holds no data). Never answered from the active setting. */
export class SettingVersionMissingError extends Error {
  constructor(type, version) {
    super(`Setting version missing: ${type} v${version}`);
    this.name = 'SettingVersionMissing';
    this.type = type;
    this.version = version;
  }
}
const candidateIdOf = (c) => c?.candidateId ?? String(c?.PK ?? '').replace(/^CANDIDATE#/, '');
function missingVersion(type, version, candidate) {
  console.error(`SETTING_VERSION_MISSING type=${type} version=${version} candidate=${candidateIdOf(candidate)}`);
  return new SettingVersionMissingError(type, version);
}
const CONFIG = () => process.env.CONFIG_TABLE_NAME ?? 'talent-flow-config';
const STATE = () => process.env.STATE_TABLE_NAME ?? 'talent-flow-state';

async function activeItems(tenantId) {
  const { client, QueryCommand, GetItemCommand, UpdateItemCommand, marshall, unmarshall } = await load();
  const out = {};
  const answers = await Promise.all(TYPES.map((type) => client.send(new QueryCommand({
    TableName: CONFIG(), IndexName: 'GSI1-active-configs', KeyConditionExpression: 'GSI1PK = :pk AND GSI1SK = :sk',
    ExpressionAttributeValues: marshall({ ':pk': `TENANT#${tenantId}#ACTIVE`, ':sk': `CONFIG#${type}` }), Limit: 1,
  }))));
  TYPES.forEach((type, n) => {
    const item = answers[n].Items?.[0];
    if (item) { const i = unmarshall(item); out[type] = { version: i.version, data: i.data }; }
  });
  return out;
}
async function versionItem(tenantId, type, version) {
  const { client, QueryCommand, GetItemCommand, UpdateItemCommand, marshall, unmarshall } = await load();
  const r = await client.send(new GetItemCommand({ TableName: CONFIG(), Key: marshall({ PK: `TENANT#${tenantId}`, SK: `CONFIG#${type}#v${version}` }) }));
  return r.Item ? { version, data: unmarshall(r.Item).data } : undefined;
}

/**
 * A per-request memory for the two read helpers below. Pass one fresh `{}` for the length of one request and every candidate that
 * request works out shares the company's settings reads (12 reads for the active versions, plus one per older locked version)
 * instead of repeating them for each candidate. Keyed by company, never kept between requests, so a changed setting shows next time.
 */
function readActive(tenantId, cache) {
  if (!cache) return activeItems(tenantId);
  cache.active ??= new Map();
  if (!cache.active.has(tenantId)) cache.active.set(tenantId, activeItems(tenantId).catch((e) => { cache.active.delete(tenantId); throw e; }));
  return cache.active.get(tenantId);
}
function readVersion(tenantId, type, version, cache) {
  if (!cache) return versionItem(tenantId, type, version);
  cache.versions ??= new Map();
  const key = `${tenantId}#${type}#${version}`;
  if (!cache.versions.has(key)) cache.versions.set(key, versionItem(tenantId, type, version).catch((e) => { cache.versions.delete(key); throw e; }));
  return cache.versions.get(key);
}

/** The versions to lock a new candidate to: { TYPE: version } for each type the company has. */
export async function activeVersions(tenantId) {
  const items = await activeItems(tenantId);
  return Object.fromEntries(Object.entries(items).filter(([t]) => LOCK_TYPES.includes(t)).map(([t, i]) => [t, i.version]));
}
export async function activeSettings(tenantId) {
  const items = await activeItems(tenantId);
  return Object.fromEntries(Object.entries(items).map(([t, i]) => [t, i.data]));
}

/** With a candidate: the versions it is locked to (locking any that are missing, once). Without: the active versions. */
export async function getRecruitmentSettings(tenantId, candidate) {
  const { client, QueryCommand, GetItemCommand, UpdateItemCommand, marshall, unmarshall } = await load();
  const active = await activeItems(tenantId);
  if (!candidate || (candidate.tenant_id && candidate.tenant_id !== tenantId)) return Object.fromEntries(Object.entries(active).map(([t, i]) => [t, i.data]));
  const lock = { ...(candidate.settingVersions ?? {}) };
  const missing = LOCK_TYPES.filter((t) => lock[t] === undefined && active[t]);
  // NH-250: every older locked version is read before any write; a missing one stops the call.
  const older = {};
  for (const t of Object.keys(active)) {
    if (lock[t] === undefined || lock[t] === active[t].version) continue;
    const data = (await versionItem(tenantId, t, lock[t]))?.data;
    if (data === undefined || data === null) throw missingVersion(t, lock[t], candidate);
    older[t] = data;
  }
  const key = marshall({ PK: candidate.PK, SK: candidate.SK });
  const reread = async () => {
    const row = await client.send(new GetItemCommand({ TableName: STATE(), Key: key, ConsistentRead: true }));
    return row.Item ? (unmarshall(row.Item).settingVersions ?? {}) : null;
  };
  if (missing.length && candidate.settingVersions === undefined) {
    // First lock of an older candidate: one write for every type, once. A loser of the race takes the winner's lock.
    try {
      await client.send(new UpdateItemCommand({
        TableName: STATE(), Key: key, UpdateExpression: 'SET settingVersions = :all',
        ConditionExpression: 'attribute_exists(PK) AND tenant_id = :tenant AND attribute_not_exists(settingVersions)',
        ExpressionAttributeValues: marshall({ ':tenant': tenantId, ':all': Object.fromEntries(missing.map((t) => [t, active[t].version])) }),
      }));
      for (const t of missing) lock[t] = active[t].version;
    } catch (e) {
      if (e.name !== 'ConditionalCheckFailedException') throw e;
      const won = await reread();
      // NH-250: the row is gone, so there is no lock to read: stop. A row that is there with no lock at all (a row with no company, whose
      // lock write can never pass the company condition) reads as an unlocked candidate, as before.
      if (won === null) throw missingVersion(missing[0], active[missing[0]].version, candidate);
      Object.assign(lock, won);
    }
  } else {
    // A candidate part-locked (a type added since): lock each missing type once, never moving one that is set.
    for (const t of missing) {
      try {
        await client.send(new UpdateItemCommand({
          TableName: STATE(), Key: key, UpdateExpression: 'SET settingVersions.#t = :v',
          ConditionExpression: 'tenant_id = :tenant AND attribute_exists(settingVersions) AND attribute_not_exists(settingVersions.#t)',
          ExpressionAttributeNames: { '#t': t }, ExpressionAttributeValues: marshall({ ':tenant': tenantId, ':v': active[t].version }),
        }));
        lock[t] = active[t].version;
      } catch (e) {
        if (e.name !== 'ConditionalCheckFailedException') throw e;
        const won = (await reread())?.[t];
        if (won === undefined) throw missingVersion(t, active[t].version, candidate);
        lock[t] = won;
      }
    }
  }
  const out = {};
  for (const t of Object.keys(active)) {
    if (lock[t] === undefined || lock[t] === active[t].version) { out[t] = active[t].data; continue; }
    if (t in older && candidate.settingVersions?.[t] === lock[t]) { out[t] = older[t]; continue; }
    const data = (await versionItem(tenantId, t, lock[t]))?.data;
    if (data === undefined || data === null) throw missingVersion(t, lock[t], candidate);
    out[t] = data;
  }
  return out;
}

/** REC-09: the version of each setting a candidate is held to (the lock where there is one, else the active version). */
export async function lockedVersions(tenantId, candidate, cache) {
  const active = await readActive(tenantId, cache);
  const lock = candidate?.settingVersions ?? {};
  return Object.fromEntries(Object.keys(active).map((t) => [t, lock[t] ?? active[t].version]));
}

/**
 * REC-15 step C (spec check C-2): the settings a candidate is held to, for a read. The same versions getRecruitmentSettings gives
 * (the lock where there is one, else the active version), but it never writes: an unlocked row stays unlocked. Also gives the active
 * data (the stage clock reads the active SLA_THRESHOLDS, as the list does).
 */
export async function settingsForRead(tenantId, candidate, cache) {
  const active = await readActive(tenantId, cache);
  const lock = candidate?.settingVersions ?? {};
  const settings = {};
  const used = {};
  for (const t of Object.keys(active)) {
    if (lock[t] === undefined || lock[t] === active[t].version) { settings[t] = active[t].data; used[t] = active[t].version; continue; }
    const data = (await readVersion(tenantId, t, lock[t], cache))?.data;
    if (data === undefined || data === null) throw missingVersion(t, lock[t], candidate);
    settings[t] = data; used[t] = lock[t];
  }
  return { settings, active: Object.fromEntries(Object.entries(active).map(([t, i]) => [t, i.data])), used };
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const fill = (text, values, escape) => String(text ?? '').replace(/\{([a-z_]+)\}/g, (_m, k) => { const v = values && Object.prototype.hasOwnProperty.call(values, k) ? values[k] : undefined; return v === undefined || v === null ? '' : escape ? esc(v) : String(v); });
export function renderTemplate(template, values = {}) {
  const out = { body: fill(template.body, values, true) };
  if (template.subject !== undefined) out.subject = fill(template.subject, values, false).replace(/[\r\n]+/g, ' ');
  return out;
}
export { STAGE_CODES };
