/**
 * NH-391 (MT-05): GET and PATCH /v1/admin/company/details. An Administrator reads and edits the company's name, country,
 * registration number, address and size, with a history of changes.
 *
 * Order: the admin role on an ID token (403, no AWS call), then requireTenant (403), then the work. The company comes only from
 * the sign-in; nothing in the body, query, path or headers is read as a company. A save updates the company card and adds one
 * HISTORY# line in one transaction, and never creates a card. A save that changes nothing writes nothing. Logs hold the company
 * id, the route and a result word or error name only, never a typed value.
 */
import { DynamoDBClient, GetItemCommand, QueryCommand, TransactWriteItemsCommand } from '@aws-sdk/client-dynamodb';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import { json } from '../shared/hr-group.mjs';
import { holds } from '../shared/roles.mjs';
import { requireTenant } from '../shared/tenant.mjs';
import { refuseWhilePaused } from '../shared/paused.mjs';
import { ulid } from '../shared/departments.mjs';
import { namesOf } from '../shared/people-names.mjs';
import { checkColour } from '../shared/brand-colour.mjs';
import { reservedIn } from '../shared/reserved-names.mjs';
import postmark from 'postmark';
import { renameNoticeEmail } from '../shared/rename-notice.mjs';
import { SAVE_FIELDS, WORDS, HISTORY_LIMIT, checkBody, detailsOf, historyLine, versionOf } from '../shared/company-details.mjs';

const dynamo = new DynamoDBClient({});
const RENAME_MODE = (() => {
  const v = process.env.RENAME_NOTICE_MODE ?? '';
  if (v === '') return 'TEST_ADDRESS';
  if (v === 'TEST_ADDRESS' || v === 'NALEKO') return v;
  throw new Error('RENAME_NOTICE_MODE must be TEST_ADDRESS or NALEKO');
})();
const RENAME_TEST_ADDRESS = 'rename-notice-test@blackhole.postmarkapp.com';
// The test mailbox check, written here and not imported from ai-guard.mjs: locked rec-10 AC-8 pins which files import the AI guard.
const isTestMailbox = (email) => typeof email === 'string' && email.trim().toLowerCase().endsWith('@blackhole.postmarkapp.com');
let mail;
async function tellNaleko({ tenantId, oldName, newName, at }) {
  try {
    const m = renameNoticeEmail({ oldName, newName, tenantId, at });
    const to = RENAME_MODE === 'NALEKO' ? process.env.SIGN_UP_NOTICE_EMAIL : RENAME_TEST_ADDRESS;
    if (!to) throw Object.assign(new Error('no address'), { name: 'NoAddress' });
    if (RENAME_MODE !== 'NALEKO' && !isTestMailbox(to)) return;
    mail ??= new postmark.ServerClient(process.env.POSTMARK_API_TOKEN, { timeout: 5 });
    await mail.sendEmail({ From: process.env.POSTMARK_SENDER_EMAIL, To: to, Subject: m.subject, HtmlBody: m.html, TextBody: m.text, MessageStream: 'outbound' });
  } catch (e) {
    console.error(JSON.stringify({ message: 'Rename notice failed', tenant_id: tenantId, error: e?.name ?? 'Error' }));
  }
}
const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'private, no-store' };
const answer = (statusCode, body) => ({ statusCode, headers: HEADERS, body: JSON.stringify(body) });
const notFound = () => json(404, { error: 'Not found' });
const cardKey = (tenantId) => ({ pk: { S: `TENANT#${tenantId}` }, sk: { S: 'PROFILE' } });
const log = (tenantId, route, result) => console.log(JSON.stringify({ event: 'company_details', tenant_id: tenantId, route, result }));
const text = (value) => (value === null ? { NULL: true } : { S: value });

function bodyOf(event) {
  let raw = event?.body ?? '';
  if (event?.isBase64Encoded) raw = Buffer.from(raw, 'base64').toString('utf8');
  try { return JSON.parse(raw); } catch { return undefined; }
}

/** The company's own card, read consistently; null for no card or a card whose tenant_id is not this company's. */
async function readCard(tenantId) {
  const read = await dynamo.send(new GetItemCommand({ TableName: process.env.TENANTS_TABLE, Key: cardKey(tenantId), ConsistentRead: true }));
  const card = read.Item ? unmarshall(read.Item) : null;
  return card && card.tenant_id === tenantId ? card : null;
}

/** Newest first, 50 at most; only kinds the page shows. `who` is a name from the caller's own company, never a sub. */
async function historyOf(tenantId) {
  const read = await dynamo.send(new QueryCommand({
    TableName: process.env.TENANTS_TABLE,
    KeyConditionExpression: 'pk = :pk AND begins_with(sk, :history)',
    ExpressionAttributeValues: { ':pk': { S: `TENANT#${tenantId}` }, ':history': { S: 'HISTORY#' } },
    ScanIndexForward: false,
    Limit: HISTORY_LIMIT,
    ConsistentRead: true,
  }));
  const rows = (read.Items ?? []).map((item) => unmarshall(item)).filter((row) => row.tenant_id === tenantId);
  const subs = rows.filter((row) => row.kind === 'DETAILS' && typeof row.by === 'string').map((row) => row.by);
  const names = subs.length ? await namesOf(tenantId, subs) : {};
  return rows.map((row) => historyLine(row, names)).filter(Boolean);
}

/** NH-392: the card's colour as the admin answers carry it, only when the card holds one. */
const colourOf = (card) => (typeof card?.colour === 'string' && card.colour_use && card.colour_shades
  ? { hex: card.colour, use: card.colour_use, light: card.colour_shades.light, dark: card.colour_shades.dark }
  : null);
/** The five details plus the colour, as the save compares and writes them. */
const fieldsOf = (card) => ({ ...detailsOf(card), colour: typeof card?.colour === 'string' && card.colour !== '' ? card.colour : null });
const shades = (side) => ({ M: Object.fromEntries(Object.entries(side).map(([k, v]) => [k, { S: v }])) });

const whole = async (tenantId, card) => {
  const colour = colourOf(card);
  return { details: detailsOf(card), version: versionOf(card), ...(colour ? { colour } : {}), history: await historyOf(tenantId) };
};

/** The card Update (only changed fields; a cleared one is removed; version + 1) and the history line, in one transaction. */
async function save({ tenantId, sub, card, changed, wanted, version }) {
  const before = fieldsOf(card);
  const verdict = typeof wanted.colour === 'string' ? checkColour(wanted.colour) : null;
  const at = new Date();
  const iso = at.toISOString();
  const names = { '#version': 'details_version', '#tenant': 'tenant_id' };
  const values = { ':next': { N: String(version + 1) }, ':tenant': { S: tenantId } };
  const sets = ['#version = :next'];
  const removes = [];
  changed.forEach((field, i) => {
    names[`#f${i}`] = field;
    if (wanted[field] === null) {
      removes.push(`#f${i}`);
      if (field === 'colour') { names[`#u${i}`] = 'colour_use'; names[`#s${i}`] = 'colour_shades'; removes.push(`#u${i}`, `#s${i}`); }
      return;
    }
    values[`:f${i}`] = { S: wanted[field] };
    sets.push(`#f${i} = :f${i}`);
    if (field === 'colour') {
      names[`#u${i}`] = 'colour_use'; names[`#s${i}`] = 'colour_shades';
      values[`:u${i}`] = { S: verdict.use };
      values[`:s${i}`] = { M: { light: shades(verdict.light), dark: shades(verdict.dark) } };
      sets.push(`#u${i} = :u${i}`, `#s${i} = :s${i}`);
    }
  });
  let condition = 'attribute_exists(pk) AND #tenant = :tenant AND ';
  if (version === 0) condition += 'attribute_not_exists(#version)';
  else { condition += '#version = :version'; values[':version'] = { N: String(version) }; }
  const line = {
    pk: { S: `TENANT#${tenantId}` },
    sk: { S: `HISTORY#${iso}#${ulid(at.getTime())}` },
    tenant_id: { S: tenantId },
    kind: { S: 'DETAILS' },
    by: { S: sub },
    at: { S: iso },
    changes: { L: changed.map((field) => ({ M: { field: { S: field }, from: text(before[field]), to: text(wanted[field]) } })) },
  };
  await dynamo.send(new TransactWriteItemsCommand({
    TransactItems: [
      {
        Update: {
          TableName: process.env.TENANTS_TABLE,
          Key: cardKey(tenantId),
          UpdateExpression: `SET ${sets.join(', ')}${removes.length ? ` REMOVE ${removes.join(', ')}` : ''}`,
          ConditionExpression: condition,
          ExpressionAttributeNames: names,
          ExpressionAttributeValues: values,
        },
      },
      { Put: { TableName: process.env.TENANTS_TABLE, Item: line, ConditionExpression: 'attribute_not_exists(pk)' } },
    ],
  }));
  const after = { ...card, details_version: version + 1 };
  for (const field of changed) {
    if (wanted[field] === null) {
      delete after[field];
      if (field === 'colour') { delete after.colour_use; delete after.colour_shades; }
    } else {
      after[field] = wanted[field];
      if (field === 'colour') { after.colour_use = verdict.use; after.colour_shades = { light: verdict.light, dark: verdict.dark }; }
    }
  }
  return { after, iso };
}

export const handler = async (event) => {
  const method = event?.requestContext?.http?.method ?? '';
  const route = `${method} /v1/admin/company/details`;
  if (!holds(event, { roles: ['admin'] })) return json(403, { error: 'Forbidden' });
  const { tenantId, refusal } = requireTenant(event);
  if (refusal) return refusal;
  if (method !== 'GET') {
    const paused = refuseWhilePaused(event);
    if (paused) return paused;
  }
  try {
    if (method === 'GET') {
      const card = await readCard(tenantId);
      if (!card) { log(tenantId, route, 'NOT_FOUND'); return notFound(); }
      return answer(200, await whole(tenantId, card));
    }
    if (method !== 'PATCH') return notFound();

    const checked = checkBody(bodyOf(event));
    if (checked.refusal) { log(tenantId, route, 'REFUSED'); return json(checked.refusal.status, checked.refusal.body); }
    const card = await readCard(tenantId);
    if (!card) { log(tenantId, route, 'NOT_FOUND'); return notFound(); }

    const now = fieldsOf(card);
    const changed = SAVE_FIELDS.filter((field) => field in checked.changes && checked.changes[field] !== now[field]);
    if (!changed.length) return answer(200, await whole(tenantId, card));
    const version = versionOf(card);
    if (checked.version !== version) { log(tenantId, route, 'CHANGED'); return answer(409, { error: 'CHANGED', latest: await whole(tenantId, card) }); }
    if (changed.includes('name')) {
      const had = reservedIn(now.name);
      if (reservedIn(checked.changes.name).some((n) => !had.includes(n))) { log(tenantId, route, 'REFUSED'); return json(400, { problems: { name: WORDS.nameBad } }); }
    }

    let after, iso;
    try {
      ({ after, iso } = await save({ tenantId, sub: String(event.requestContext.authorizer.jwt.claims.sub), card, changed, wanted: checked.changes, version }));
    } catch (err) {
      if (err?.name !== 'TransactionCanceledException') throw err;
      // Cancelled: if the card moved or went, say so; any other cancel is a failure and nothing was written.
      const again = await readCard(tenantId);
      if (!again) { log(tenantId, route, 'NOT_FOUND'); return notFound(); }
      if (versionOf(again) !== version) { log(tenantId, route, 'CHANGED'); return answer(409, { error: 'CHANGED', latest: await whole(tenantId, again) }); }
      throw err;
    }
    log(tenantId, route, 'SAVED');
    if (changed.includes('name') && card.invite_limit !== undefined) await tellNaleko({ tenantId, oldName: now.name, newName: after.name, at: iso });
    return answer(200, await whole(tenantId, after));
  } catch (err) {
    console.error(JSON.stringify({ event: 'company_details_failed', tenant_id: tenantId, route, error: err?.name ?? 'Error' }));
    return json(500, { error: 'Something went wrong' });
  }
};
