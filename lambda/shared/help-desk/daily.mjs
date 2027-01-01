/**
 * NH-472 step A (HD-15), sections 3.4 and 3.5: the daily run, 07:10 in South Africa. It catches a lost person.left, a question handed over in
 * the same second and somebody who never started, then refreshes the private people. The company that waited longest goes first, so one that
 * is slow or fails goes to the back. Companies are found by the day index, never by listing them.
 */
import { DynamoDBClient, QueryCommand, UpdateItemCommand } from '@aws-sdk/client-dynamodb';
import { marshall } from '@aws-sdk/util-dynamodb';
import { TENANT_ID_PATTERN } from '../tenant.mjs';
import { GONE, hrRead, sastDay } from './access.mjs';
import { headsOf } from './hr-questions.mjs';
import * as keys from './keys.mjs';
import { takeAway } from './leavers.mjs';
import { recordsOf } from './people.mjs';
import { refreshPrivate } from './private-refresh.mjs';
import { groupsOf, readActive, standInsOf, topicsOf } from './settings.mjs';

const db = new DynamoDBClient({});
const CLOSED_A_DAY = 500;
const TIME_NEEDED_MS = 5000;
const SETTINGS_PK = /^TENANT#([^#]+)#SETTINGS$/;
const fault = (message, err, more = {}) => console.error(JSON.stringify({ level: 'ERROR', message, error: err?.name ?? 'Error', ...more }));

/** The company ids that saved their private people. The index gives keys only; each id is taken from the row's own key and checked. */
async function companies() {
  const [[field, word]] = Object.entries(keys.dayList('private')); // keys.mjs alone names the field (NH-515)
  const ids = new Set();
  let start;
  do {
    const out = await db.send(new QueryCommand({
      TableName: process.env.HELP_DESK_TABLE, IndexName: 'by_day', KeyConditionExpression: '#d = :d', ExpressionAttributeNames: { '#d': field }, ExpressionAttributeValues: { ':d': { S: word } }, ExclusiveStartKey: start,
    }));
    for (const i of out.Items ?? []) {
      const id = SETTINGS_PK.exec(i.pk?.S ?? '')?.[1];
      if (i.sk?.S === 'PRIVATE#ACTIVE' && TENANT_ID_PATTERN.test(id ?? '')) ids.add(id);
    }
    start = out.LastEvaluatedKey;
  } while (start);
  return [...ids];
}

/** The three notes of the run on the current private row. Its version and confirmation are never touched, and the row must be there. */
async function note(tenantId, fields) {
  const names = {};
  const values = {};
  const set = [];
  const gone = [];
  Object.entries(fields).forEach(([k, v], i) => { names[`#f${i}`] = k; if (v === null) gone.push(`#f${i}`); else { values[`:f${i}`] = v; set.push(`#f${i} = :f${i}`); } });
  await db.send(new UpdateItemCommand({
    TableName: process.env.HELP_DESK_TABLE, Key: marshall(keys.settingActive(tenantId, 'PRIVATE')), UpdateExpression: `SET ${set.join(', ')}${gone.length ? ` REMOVE ${gone.join(', ')}` : ''}`,
    ConditionExpression: 'attribute_exists(pk)', ExpressionAttributeNames: names, ExpressionAttributeValues: marshall(values),
  }));
}

async function oneCompany(tenantId, row, read) {
  const known = new Map(); // this company's records, for this run only
  await note(tenantId, { run_tried: new Date().toISOString() });
  const open = [...await headsOf(tenantId, 'WAITING'), ...await headsOf(tenantId, 'EMPLOYEE')];
  const closed = await headsOf(tenantId, 'CLOSED', { after: typeof row.closed_from === 'string' ? row.closed_from : null, most: CLOSED_A_DAY });
  const [topics, groups, standIns] = await Promise.all(['TOPICS', 'GROUPS', 'STAND_INS'].map(async (type) => (await readActive(tenantId, type))?.value));
  const named = [
    ...[...open, ...closed].map((h) => h.handed_to), ...topicsOf(topics).flatMap((t) => (t.answerers ?? []).filter((a) => a.kind === 'person').map((a) => a.id)),
    ...groupsOf(groups).flatMap((g) => (g.members ?? []).map((m) => m.person_id)), ...standInsOf(standIns).flatMap((s) => [s.away_id, s.person_id]),
  ].filter((id) => typeof id === 'string' && id !== '');
  for (const [personId, record] of await recordsOf(tenantId, named, ['work_email'], known)) {
    if (record && GONE.includes(record.status)) await takeAway(tenantId, { ...record, person_id: personId });
  }
  await refreshPrivate(tenantId, { read, known });
  await note(tenantId, { run_done: sastDay(Date.now()), closed_from: closed.length === CLOSED_A_DAY ? closed.at(-1).hr_sk : null });
}

/** `timeLeft`: the milliseconds the function has left. Throws at the end when a company failed or was not reached, so that the alarm rings. */
export async function dailyRun(timeLeft = () => Infinity) {
  const today = sastDay(Date.now());
  let failed = 0;
  let notReached = 0;
  const failedOn = (tenantId, err) => { failed += 1; fault('HELP_DESK_DAILY_COMPANY', err, { tenant_id: tenantId }); };
  const todo = [];
  for (const id of await companies()) {
    try {
      const row = await readActive(id, 'PRIVATE'); // must be this company's own row
      if (row && row.run_done !== today) todo.push({ id, row });
    } catch (err) { failedOn(id, err); }
  }
  todo.sort((a, b) => String(a.row.run_tried ?? '').localeCompare(String(b.row.run_tried ?? '')));
  const read = hrRead(); // the sign-in list and each person's company, once for the whole run
  for (const { id, row } of todo) {
    if (timeLeft() < TIME_NEEDED_MS) { notReached += 1; continue; }
    try { await oneCompany(id, row, read); } catch (err) { failedOn(id, err); }
  }
  if (failed || notReached) {
    console.error(JSON.stringify({ level: 'ERROR', message: 'HELP_DESK_DAILY_UNFINISHED', failed, not_reached: notReached }));
    throw new Error('The daily run did not finish every company');
  }
  console.log(JSON.stringify({ level: 'INFO', message: 'HELP_DESK_DAILY_DONE', companies: todo.length }));
}
