/**
 * NH-374 (ER-10): the three checks HR sees on a bank change request. They only warn. Nothing here reads the number, the key or a decrypted value:
 * check 1 compares the hash kept on the request with the hashes kept on the company's records, check 2 reads the person's status, check 3 reads the
 * person's own earlier bank requests. A check that cannot run answers "not_checked". Every read is for one company.
 */
import { GetItemCommand, QueryCommand } from '@aws-sdk/client-dynamodb';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import { personKey } from './people-items.mjs';
import { displayName, log } from './person-requests.mjs';

const WINDOW_MS = 30 * 24 * 3600 * 1000;
const YEAR_MS = 366 * 24 * 3600 * 1000;
const NAMES = 5;
const RECENT = 3;
const WORD = { APPROVED: 'approved', DECLINED: 'declined', CANCELLED: 'cancelled' };

// One place sends a Query, so the permission check reads one line for it.
const query = (ddb, params) => ddb.send(new QueryCommand(params));

// One place reads a person's name fields, so the permission check reads one line for it.
async function readProfile(ddb, table, tenantId, id) {
  const got = await ddb.send(new GetItemCommand({
    TableName: table, Key: { pk: { S: personKey(tenantId, id) }, sk: { S: 'PROFILE' } }, ConsistentRead: true,
    ProjectionExpression: '#n, #f, #l, #p', ExpressionAttributeNames: { '#n': 'tenant_id', '#f': 'first_name', '#l': 'last_name', '#p': 'preferred_name' },
  }));
  return got.Item ? unmarshall(got.Item) : null;
}

async function sameAccount(ddb, table, tenantId, personId, request) {
  const hash = request.new_bank_hash;
  if (typeof hash !== 'string' || hash === '') return { result: 'not_checked', people: [], more: 0 };
  try {
    const own = `TENANT#${tenantId}#`;
    const found = [];
    let dropped = 0;
    let start;
    do {
      const out = await query(ddb, {
        TableName: table, IndexName: 'bank_account', KeyConditionExpression: 'tenant_id = :t AND bank_hash = :h',
        ExpressionAttributeValues: { ':t': { S: tenantId }, ':h': { S: hash } }, ...(start ? { ExclusiveStartKey: start } : {}),
      });
      for (const i of (out.Items ?? []).map((x) => unmarshall(x))) {
        if (i.tenant_id !== tenantId || !String(i.pk ?? '').startsWith(own) || i.sk !== 'SECURE') { dropped++; continue; }
        const id = String(i.pk).slice(String(i.pk).indexOf('#PERSON#') + '#PERSON#'.length);
        if (id !== personId && !found.includes(id)) found.push(id);
      }
      start = out.LastEvaluatedKey;
    } while (start);
    if (dropped) log('PERSON_ITEM_DROPPED', { count: dropped });
    found.sort();
    const people = [];
    for (const id of found.slice(0, NAMES)) {
      const p = await readProfile(ddb, table, tenantId, id);
      if (p && p.tenant_id === tenantId) people.push({ person_id: id, name: displayName(p) || null });
    }
    return { result: found.length ? 'found' : 'none', people, more: Math.max(0, found.length - NAMES) };
  } catch {
    return { result: 'not_checked', people: [], more: 0 };
  }
}

function statusCheck(profile) {
  const s = profile?.status;
  return { result: s === 'ON_NOTICE' || s === 'LEFT' || s === 'WITHDRAWN' ? 'found' : 'none', status: s === 'ON_NOTICE' || s === 'LEFT' || s === 'WITHDRAWN' ? s : null };
}

async function recentChanges(ddb, table, tenantId, personId, request) {
  try {
    const created = Date.parse(request.created_at);
    const lo = created - WINDOW_MS;
    const items = [];
    let start;
    do {
      const out = await query(ddb, {
        TableName: table, KeyConditionExpression: 'pk = :pk AND begins_with(sk, :p)', ConsistentRead: true,
        ProjectionExpression: '#n, #k, #t, #s, #c, #d, #i', ExpressionAttributeNames: { '#n': 'tenant_id', '#k': 'kind', '#t': 'request_type', '#s': 'request_status', '#c': 'created_at', '#d': 'decided_at', '#i': 'request_id' },
        ExpressionAttributeValues: { ':pk': { S: personKey(tenantId, personId) }, ':p': { S: 'REQ#' } }, ...(start ? { ExclusiveStartKey: start } : {}),
      });
      items.push(...(out.Items ?? []).map((x) => unmarshall(x)));
      start = out.LastEvaluatedKey;
    } while (start);
    const within = (iso) => { const t = Date.parse(iso); return Number.isFinite(t) && t >= lo && t <= created; };
    const hits = items
      .filter((i) => i.tenant_id === tenantId && i.kind === 'REQ' && i.request_type === 'bank_account' && i.request_id !== request.request_id && WORD[i.request_status] && (within(i.created_at) || within(i.decided_at)))
      .sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0))
      .slice(0, RECENT);
    const inYear = (iso) => { const t = Date.parse(iso); return Number.isFinite(t) && t >= created - YEAR_MS && t <= created; };
    const last = items
      .filter((i) => i.tenant_id === tenantId && i.kind === 'REQ' && i.request_type === 'bank_account' && i.request_id !== request.request_id && i.request_status === 'APPROVED' && inYear(i.decided_at))
      .sort((a, b) => (a.decided_at < b.decided_at ? 1 : a.decided_at > b.decided_at ? -1 : 0))[0];
    return {
      recent: { result: hits.length ? 'found' : 'none', requests: hits.map((i) => ({ request_id: i.request_id, at: i.created_at, status: WORD[i.request_status] })) },
      year: last ? { result: 'found', request_id: last.request_id, at: last.created_at } : { result: 'none', request_id: null, at: null },
    };
  } catch {
    return { recent: { result: 'not_checked', requests: [] }, year: { result: 'not_checked', request_id: null, at: null } };
  }
}

/** The checks of one waiting bank request, worked out now. */
export async function bankChecks({ ddb, table, tenantId, personId, profile, request }) {
  const [same, { recent, year }] = [await sameAccount(ddb, table, tenantId, personId, request), await recentChanges(ddb, table, tenantId, personId, request)];
  const checks = { same_account: same, status: statusCheck(profile), recent, year, kept_at: null };
  log('BANK_GUARD', { tenant_id: tenantId, person_id: personId, request_id: request.request_id, same_account: same.result, matches: same.people.length + same.more, status: checks.status.result, recent: recent.result });
  return checks;
}

/** What is stored with the decision: the same checks, a version and the time. */
export const kept = (checks, at) => ({ v: 1, checked_at: at, same_account: { ...checks.same_account, people: checks.same_account.people.map((p) => ({ person_id: p.person_id })) }, status: checks.status, recent: checks.recent, year: checks.year });

/** Reads one person's name now, in this company only; null when there is no such profile, it is another company's, or it has no name. */
export const nameReader = (ddb, table, tenantId) => async (id) => {
  try {
    const p = await readProfile(ddb, table, tenantId, id);
    return p && p.tenant_id === tenantId ? displayName(p) || null : null;
  } catch { return null; }
};

/** A decided request's answer: the kept checks, never worked out again; null when none were kept. */
export async function keptChecks(r, readName) {
  const g = r.guard_results;
  if (!g || typeof g !== 'object') return null;
  const people = [];
  for (const p of Array.isArray(g.same_account?.people) ? g.same_account.people.slice(0, NAMES) : []) people.push({ person_id: p.person_id, name: await readName(p.person_id) });
  return { same_account: { ...g.same_account, people }, status: g.status, recent: g.recent, ...(g.year ? { year: g.year } : {}), kept_at: g.checked_at ?? null };
}
