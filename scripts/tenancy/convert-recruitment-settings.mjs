#!/usr/bin/env node
/**
 * NH-248 (REC-12 before prod): turns every Recruitment company's settings into the shapes REC-12 checks, and builds each company's
 * interview rules (INTERVIEW_TYPES) from the interview requirements it stored on the old settings page, so no company loses its
 * interview gate when REC-12 and REC-UI-06 reach prod. A one-off script. Output is company ids, type names, versions and field
 * names only, never a setting value.
 *
 *   node scripts/tenancy/convert-recruitment-settings.mjs --tenant <id> [--env dev|prod] --phase before-deploy|after-deploy [--apply]
 *   node scripts/tenancy/convert-recruitment-settings.mjs --all --env dev|prod --phase before-deploy|after-deploy [--apply]
 *
 * Without --apply nothing is written and the script says what it would do. Only companies that are ACTIVE with Recruitment on are
 * converted (--tenant for any other company is refused). Exit 0: all done. Exit 1: a company stopped or failed, or --tenant refused.
 * Exit 2: bad arguments (nothing read).
 *
 * The prod order (a prod release is Iggie's; see the P-item in process/PROD-CATCH-UP-LIST.md):
 *   1. --all --env prod --phase before-deploy               (dry run; read it; any "stopped" holds the release for a fix)
 *   2. the same with --apply                                 (adds only the five types prod's old code never reads)
 *   3. deploy REC-12, REC-02 (item 4) and the REC-UI-06 pages together
 *   4. --all --env prod --phase after-deploy                (dry run), then with --apply (adds what is missing, replaces old shapes)
 *   5. scripts/tenancy/upgrade-intelligence-rules.mjs (P-29) for the founding company
 *
 * Each company is written in ONE transaction per phase (all or nothing). Old versions are never deleted: only switched off, so a
 * candidate locked to one keeps reading it. Anything the rules do not cover stops that company with nothing written.
 */
import { DynamoDBClient, QueryCommand, GetItemCommand, ScanCommand, TransactWriteItemsCommand } from '@aws-sdk/client-dynamodb';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import { DEFAULTS, TYPES, validate } from '../../lambda/shared/recruitment-settings.mjs';
import { modulesOfRow } from '../../lambda/shared/modules.mjs';
import { TENANT_ID, tenantsTable } from './lib/set-modules.mjs';

const TABLE = process.env.CONFIG_TABLE_NAME ?? 'talent-flow-config';
const BY = 'script:convert-recruitment-settings';
const LEVELS = DEFAULTS.SENIORITY_PROFILES.levels.map((l) => l.key);
const IV_KEYS = DEFAULTS.INTERVIEW_TYPES.types.map((t) => t.key);
// Types prod's old code (main) never reads: the only ones before-deploy may add.
const NEW_FIVE = ['SENIORITY_PROFILES', 'INTERVIEW_TYPES', 'REJECTION_RULES', 'SENTIMENT_SCALE', 'RETENTION'];
// Old shapes that are replaced after the deploy, and what each becomes (old values are read only for PANEL_CONFIG, below).
const REPLACED = ['PANEL_CONFIG', 'STAGE_CONFIG', 'SCORING_WEIGHTS', 'APPROVAL_RULES'];
const PANEL_OLD_TOP = ['rules', 'interviewRequirements'];
const PANEL_NEW_TOP = ['panelSize', 'guestAllowed', 'hrMayEnterForMember', 'interview_emails', 'candidate_interview_emails'];

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const clone = (v) => structuredClone(v);
// Deep compare that ignores map key order (DynamoDB does not promise to return map keys in the order they were written).
const canon = (v) => (Array.isArray(v) ? v.map(canon) : isObj(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v);
const same = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));

// ---------------------------------------------------------------- arguments

const args = process.argv.slice(2);
const valueOf = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
const refuse = (message, code = 2) => { console.error(`Refused: ${message}`); process.exit(code); };
const tenantArg = valueOf('--tenant');
const hasTenant = args.includes('--tenant');
const all = args.includes('--all');
const phase = valueOf('--phase');
const env = valueOf('--env');
const apply = args.includes('--apply');
if (hasTenant === all) refuse('give --tenant <id> or --all, not neither and not both');
if (hasTenant && !TENANT_ID.test(tenantArg ?? '')) refuse('--tenant must be a company id (ten_ and 26 letters or digits)');
if (!['before-deploy', 'after-deploy'].includes(phase)) refuse('--phase must be before-deploy or after-deploy');
if (all && !['dev', 'prod'].includes(env)) refuse('--all needs --env dev or --env prod');
if (env !== undefined && !['dev', 'prod'].includes(env)) refuse('--env must be dev or prod');
const afterDeploy = phase === 'after-deploy';

// ---------------------------------------------------------------- reading the old interview requirements

/** What the old settings page stored under PANEL_CONFIG, read into the new shapes. { stop: [field names] } when it cannot be read. */
function readOldPanel(data) {
  const unknownTop = Object.keys(data).filter((k) => ![...PANEL_OLD_TOP, ...PANEL_NEW_TOP].includes(k));
  if (unknownTop.length) return { stop: unknownTop };
  if (!PANEL_OLD_TOP.some((k) => k in data)) return { stop: ['PANEL_CONFIG'] };
  const required = Object.fromEntries(LEVELS.map((l) => [l, []]));
  const req = data.interviewRequirements;
  if (req !== undefined) {
    if (!isObj(req)) return { stop: ['interviewRequirements'] };
    for (const [level, entries] of Object.entries(req)) {
      const path = `interviewRequirements.${level}`;
      if (!LEVELS.includes(level) || !Array.isArray(entries)) return { stop: [path] };
      const wanted = new Set();
      for (const e of entries) {
        const ok = isObj(e) && Object.keys(e).every((k) => k === 'type' || k === 'required') && IV_KEYS.includes(e.type) && (e.required === undefined || typeof e.required === 'boolean');
        if (!ok) return { stop: [path] };
        if (e.required !== false) wanted.add(e.type);
      }
      required[level] = IV_KEYS.filter((k) => wanted.has(k));
    }
  }
  const votes = data.rules?.votesRequired;
  const good = isObj(votes) && LEVELS.every((l) => Number.isInteger(votes[l]) && votes[l] >= 1 && votes[l] <= 20);
  const panel = {
    panelSize: good ? Object.fromEntries(LEVELS.map((l) => [l, votes[l]])) : clone(DEFAULTS.PANEL_CONFIG.panelSize),
    guestAllowed: DEFAULTS.PANEL_CONFIG.guestAllowed,
    hrMayEnterForMember: DEFAULTS.PANEL_CONFIG.hrMayEnterForMember,
  };
  if (data.interview_emails === 'ON' || data.interview_emails === 'OFF') panel.interview_emails = data.interview_emails;
  if (data.candidate_interview_emails === 'OFF') panel.candidate_interview_emails = data.candidate_interview_emails;
  return { required, panel };
}
const interviewTypesOf = (required) => ({ types: clone(DEFAULTS.INTERVIEW_TYPES.types), requiredByLevel: required });

// ---------------------------------------------------------------- one company

/** The company's settings rows -> what this phase does. Pure: nothing is read or written here. */
function plan(rows) {
  const versions = new Map();
  let marker = false;
  for (const r of rows) {
    if (r.SK === 'PACK#RECRUITMENT') marker = true;
    const m = /^CONFIG#([A-Z_0-9]+)#v(\d+)$/.exec(String(r.SK ?? ''));
    if (!m || !TYPES.includes(m[1])) continue; // a row whose type is not one of the twelve is not this script's (T-1)
    if (!versions.has(m[1])) versions.set(m[1], []);
    versions.get(m[1]).push(r);
  }
  const stops = [];
  const stop = (type, fields) => stops.push(`${type}: ${fields.join(', ')}`);
  const active = {};
  for (const [type, list] of versions) {
    const onList = list.filter((r) => r.isActive === true).sort((a, b) => b.version - a.version);
    if (!onList.length) stop(type, ['no active version']);
    else if (onList.length > 1) stop(type, ['more than one active version']);
    else active[type] = onList[0];
  }
  const levelsOf = (d) => (Array.isArray(d?.levels) ? d.levels.map((l) => l.key) : LEVELS);
  const ctxFor = (interview) => ({ levels: active.SENIORITY_PROFILES ? levelsOf(active.SENIORITY_PROFILES.data) : LEVELS, typeKeys: (interview?.types ?? []).map((t) => t.key) });
  const ctx = ctxFor(active.INTERVIEW_TYPES?.data);
  const fits = (type) => validate(type, active[type].data, ctx);

  // PANEL_CONFIG: the old interview requirements and panel size.
  let oldPanel;
  if (active.PANEL_CONFIG && !fits('PANEL_CONFIG')) {
    oldPanel = readOldPanel(active.PANEL_CONFIG.data ?? {});
    if (oldPanel.stop) { stop('PANEL_CONFIG', oldPanel.stop); oldPanel = undefined; }
  }
  const noGate = Object.fromEntries(LEVELS.map((l) => [l, []]));
  const built = interviewTypesOf(oldPanel?.required ?? noGate);

  // Anything present that fails the check and is not one of the four old shapes: stop.
  for (const type of Object.keys(active)) if (!REPLACED.includes(type) && !fits(type)) stop(type, ['value']);

  const adds = [];
  const replaces = [];
  const oldShapes = [];
  let leftAlone = 0;
  for (const type of TYPES) {
    if (!versions.has(type)) {
      if (!afterDeploy && !NEW_FIVE.includes(type)) continue;
      adds.push({ type, data: type === 'INTERVIEW_TYPES' ? built : clone(DEFAULTS[type]) });
      continue;
    }
    if (!active[type]) continue;
    if (!REPLACED.includes(type) || fits(type)) { leftAlone += 1; continue; }
    oldShapes.push(`${type} v${active[type].version}`);
    const data = type === 'PANEL_CONFIG' ? oldPanel?.panel : clone(DEFAULTS[type]);
    if (data && afterDeploy) replaces.push({ type, from: active[type].version, to: active[type].version + 1, data });
  }

  // After the deploy: someone may have changed the interview requirements on the old page since before-deploy wrote INTERVIEW_TYPES.
  const it = versions.get('INTERVIEW_TYPES');
  if (afterDeploy && oldPanel && it?.length === 1 && it[0].version === 1 && active.INTERVIEW_TYPES && !same(active.INTERVIEW_TYPES.data, built)) {
    stop('INTERVIEW_TYPES', ['no longer matches PANEL_CONFIG interviewRequirements']);
  }
  if (stops.length) return { stops };

  // Every value written must pass the check for the company's own levels (the ones written in this run included).
  const written = Object.fromEntries([...adds, ...replaces].map((w) => [w.type, w.data]));
  const finalCtx = ctxFor(written.INTERVIEW_TYPES ?? active.INTERVIEW_TYPES?.data);
  if (written.SENIORITY_PROFILES) finalCtx.levels = levelsOf(written.SENIORITY_PROFILES);
  for (const w of [...adds, ...replaces]) if (!validate(w.type, w.data, finalCtx)) stop(w.type, ['value']);
  if (stops.length) return { stops };
  return { adds, replaces, oldShapes, leftAlone, markerMissing: afterDeploy && !marker };
}

function transactionOf(tenantId, p, at) {
  const base = (type, version, data) => ({ PK: `TENANT#${tenantId}`, SK: `CONFIG#${type}#v${version}`, GSI1PK: `TENANT#${tenantId}#ACTIVE`, GSI1SK: `CONFIG#${type}`, tenant_id: tenantId, configType: type, version, isActive: true, data, createdAt: at });
  const put = (item) => ({ Put: { TableName: TABLE, ConditionExpression: 'attribute_not_exists(PK)', Item: marshall(item) } });
  const items = p.adds.map((a) => put(base(a.type, 1, a.data)));
  if (p.markerMissing) items.push(put({ PK: `TENANT#${tenantId}`, SK: 'PACK#RECRUITMENT', tenant_id: tenantId, completedAt: at }));
  for (const r of p.replaces) {
    items.push(put(base(r.type, r.to, r.data)));
    items.push(put({ PK: `TENANT#${tenantId}`, SK: `AUDIT#${r.type}#${at}#v${r.to}`, tenant_id: tenantId, type: r.type, from_version: r.from, to_version: r.to, by: BY, at }));
    items.push({ Update: { TableName: TABLE, Key: marshall({ PK: `TENANT#${tenantId}`, SK: `CONFIG#${r.type}#v${r.from}` }),
      ConditionExpression: 'isActive = :on', UpdateExpression: 'SET isActive = :off REMOVE GSI1PK, GSI1SK',
      ExpressionAttributeValues: marshall({ ':on': true, ':off': false }) } });
  }
  return items;
}

/** The line for one company (T-2): its id, then what was or would be added, replaced, reported, left alone. */
function lineOf(tenantId, p) {
  const parts = [];
  if (p.adds.length || p.markerMissing) parts.push(`${apply ? 'added' : 'would add'} ${p.adds.length} (${p.adds.map((a) => a.type).join(', ')})${p.markerMissing ? ' with the pack marker' : ''}`);
  if (p.replaces.length) parts.push(`${apply ? 'replaced' : 'would replace'} ${p.replaces.length} (${p.replaces.map((r) => `${r.type} v${r.from} to v${r.to}`).join(', ')})`);
  if (!afterDeploy && p.oldShapes.length) parts.push(`old shape: ${p.oldShapes.join(', ')}`);
  if (p.leftAlone || !parts.length) parts.push(`left alone ${p.leftAlone}`);
  return `${tenantId}: ${parts.join('; ')}`;
}

async function convert(ddb, tenantId) {
  const rows = [];
  let key;
  do {
    const r = await ddb.send(new QueryCommand({ TableName: TABLE, KeyConditionExpression: 'PK = :pk', ConsistentRead: true, ExclusiveStartKey: key, ExpressionAttributeValues: marshall({ ':pk': `TENANT#${tenantId}` }) }));
    rows.push(...(r.Items ?? []).map((x) => unmarshall(x)));
    key = r.LastEvaluatedKey;
  } while (key);
  const p = plan(rows);
  if (p.stops) { console.log(`${tenantId}: stopped, nothing written (${p.stops.join('; ')})`); return false; }
  const todo = p.adds.length || p.replaces.length || p.markerMissing;
  if (apply && todo) {
    const items = transactionOf(tenantId, p, new Date().toISOString());
    if (items.length > 25) throw Object.assign(new Error('too many items'), { name: 'TooManyItems' });
    await ddb.send(new TransactWriteItemsCommand({ TransactItems: items }));
  }
  console.log(lineOf(tenantId, p));
  return true;
}

// ---------------------------------------------------------------- which companies

async function companies(ddb, table) {
  const ids = [];
  let key;
  do {
    const r = await ddb.send(new ScanCommand({ TableName: table, ConsistentRead: true, ExclusiveStartKey: key, FilterExpression: 'sk = :p', ExpressionAttributeValues: marshall({ ':p': 'PROFILE' }) }));
    for (const item of r.Items ?? []) {
      const id = /^TENANT#(.+)$/.exec(item.pk?.S ?? '')?.[1];
      if (id && TENANT_ID.test(id) && item.sk?.S === 'PROFILE' && modulesOfRow(item)?.includes('recruitment')) ids.push(id);
    }
    key = r.LastEvaluatedKey;
  } while (key);
  return ids;
}

try {
  const ddb = new DynamoDBClient({ region: process.env.AWS_REGION ?? 'af-south-1' });
  const table = tenantsTable(env ?? 'dev');
  let ids;
  if (all) ids = await companies(ddb, table);
  else {
    const res = await ddb.send(new GetItemCommand({ TableName: table, ConsistentRead: true, Key: { pk: { S: `TENANT#${tenantArg}` }, sk: { S: 'PROFILE' } } }));
    if (!modulesOfRow(res.Item)?.includes('recruitment')) {
      console.error(`Refused: ${tenantArg}: Recruitment is not on for this company (or it is missing or not ACTIVE); nothing written`);
      process.exit(1);
    }
    ids = [tenantArg];
  }
  let bad = 0;
  for (const id of ids) {
    try {
      if (!(await convert(ddb, id))) bad += 1;
    } catch (err) {
      bad += 1;
      console.log(`${id}: Failed: ${err?.name ?? 'Error'} (check the company again; a re-run writes only what is still missing)`);
    }
  }
  console.log(`${apply ? 'Applied' : 'Dry run'} (${phase}): ${ids.length} compan${ids.length === 1 ? 'y' : 'ies'}, ${bad} stopped or failed.${apply ? '' : ' Add --apply to write.'}`);
  process.exit(bad ? 1 : 0);
} catch (err) {
  console.error(`Failed, nothing changed: ${err?.name ?? 'Error'}`);
  process.exit(1);
}
