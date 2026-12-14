/**
 * NH-371 (ER-07) step B: the daily job. Each night (22:10 UTC = 00:10 in South Africa) it reads the one "due" list (index due_dates,
 * the only cross-company index) up to today, oldest first, and moves what is due:
 *  - PROFILE: a New employee whose start date has come and whose documents are verified (or who has no onboarding case) becomes Active;
 *    a New employee still waiting for documents is re-armed to tomorrow (no version change); a start date still ahead is re-armed to it.
 *  - JOB#...: the line in force today is copied onto the PROFILE (the header), and the due keys of every line up to today go.
 *  - EMP#...: a person on notice whose last day has come becomes Left.
 * Every write is conditional, origin "daily", changed_by "peopleDaily", so a second run changes nothing. The company of each key is the
 * one inside its pk. Logs hold counts only. Never a Scan, never a Delete, never another index.
 */
import { randomUUID } from 'node:crypto';
import { DynamoDBClient, GetItemCommand, QueryCommand, TransactWriteItemsCommand, UpdateItemCommand } from '@aws-sdk/client-dynamodb';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import { companyOfKey } from '../shared/people-events.mjs';
import { JOB_COPY_FIELDS, managerKey, statusMoveCommand, toAttr } from '../shared/people-items.mjs';
import { sastToday } from '../shared/people-values.mjs';
import { ownsRow } from '../shared/tenant.mjs';

const ddb = new DynamoDBClient({});
const MAX_KEYS = 2000;
const MARGIN_MS = 15_000;
const TIMEOUT_MS = 120_000;
const log = (message, extra = {}) => console.log(JSON.stringify({ level: 'INFO', message, ...extra }));
const dayAfter = (day) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };
const S = (v) => ({ S: v });
/** One place sends every transaction (the job's writes in one transaction each). */
const transact = (TransactItems) => ddb.send(new TransactWriteItemsCommand({ TransactItems }));
const failedCondition = (e) => e?.name === 'ConditionalCheckFailedException' || e?.name === 'TransactionCanceledException';

export const handler = async (_event, context) => {
  const table = process.env.CORE_PEOPLE_TABLE;
  const employees = process.env.EMPLOYEES_TABLE;
  const started = Date.now();
  const remaining = () => (typeof context?.getRemainingTimeInMillis === 'function' ? context.getRemainingTimeInMillis() : TIMEOUT_MS - (Date.now() - started));
  const today = sastToday();
  const tomorrow = dayAfter(today);
  const now = () => new Date().toISOString();
  const c = { read: 0, activated: 0, jobs_current: 0, left: 0, waiting: 0, rearmed: 0, cleared: 0, already: 0, skipped: 0, waiting_last_day: 0, failed: 0 };
  let badKeys = 0;
  let noCase = 0;
  let retries = 0;
  const who = (t, id) => ({ tenant_id: t, person_id: id, origin: 'daily', changed_by: 'peopleDaily', changed_at: now() });

  async function rearm(pk, sk, oldDueAt, day, t, extra) {
    const names = { '#da': 'due_at', ...(extra ? { '#s': 'status' } : {}) };
    const values = { ':old': S(oldDueAt), ':new': S(`${day}#${pk}#${sk}`), ':t': S(t), ...(extra ? { ':st': S('NEW') } : {}) };
    try {
      await ddb.send(new UpdateItemCommand({ TableName: table, Key: { pk: S(pk), sk: S(sk) }, UpdateExpression: 'SET #da = :new', ConditionExpression: `tenant_id = :t AND #da = :old${extra ? ' AND #s = :st' : ''}`, ExpressionAttributeNames: names, ExpressionAttributeValues: values }));
      return true;
    } catch (e) { if (failedCondition(e)) { c.already++; return false; } throw e; }
  }
  async function clear(pk, sk, oldDueAt, t) {
    try {
      await ddb.send(new UpdateItemCommand({ TableName: table, Key: { pk: S(pk), sk: S(sk) }, UpdateExpression: 'REMOVE #d, #da', ConditionExpression: 'tenant_id = :t AND #da = :old', ExpressionAttributeNames: { '#d': 'due', '#da': 'due_at' }, ExpressionAttributeValues: { ':old': S(oldDueAt), ':t': S(t) } }));
      return true;
    } catch (e) { if (failedCondition(e)) { c.already++; return false; } throw e; }
  }
  const removeDue = (pk, sk, oldDueAt, t) => ({ Update: { TableName: table, Key: { pk: S(pk), sk: S(sk) }, UpdateExpression: 'REMOVE #d, #da', ConditionExpression: 'tenant_id = :t AND #da = :old', ExpressionAttributeNames: { '#d': 'due', '#da': 'due_at' }, ExpressionAttributeValues: { ':old': S(oldDueAt), ':t': S(t) } } });
  const hist = (from, to) => [{ hist_id: randomUUID(), field: 'status', old: from, new: to, changed_by_name: 'Naleko' }];
  const getItem = async (pk, sk) => { const got = await ddb.send(new GetItemCommand({ TableName: table, Key: { pk: S(pk), sk: S(sk) }, ConsistentRead: true })); return got.Item ? unmarshall(got.Item) : undefined; };

  async function newEmployee(pk, dueAt, t, id) {
    const p = await getItem(pk, 'PROFILE');
    if (!p || p.due_at !== dueAt) { c.already++; return; }
    if (p.tenant_id !== t) { c.skipped++; return; }
    if (p.status !== 'NEW') { if (await clear(pk, 'PROFILE', dueAt, t)) c.cleared++; return; }
    if (p.start_date > today) { if (await rearm(pk, 'PROFILE', dueAt, p.start_date, t, true)) c.rearmed++; return; }
    let verified = true;
    if (p.employee_id) {
      const got = await ddb.send(new GetItemCommand({ TableName: employees, Key: { employee_id: S(p.employee_id) }, ProjectionExpression: '#st, tenant_id', ExpressionAttributeNames: { '#st': 'stage' }, ConsistentRead: true }));
      const row = got.Item ? unmarshall(got.Item) : undefined;
      if (!ownsRow(row, t)) { noCase++; log('PEOPLE_DAILY_NO_CASE'); } else verified = row.stage === 'VERIFIED';
    }
    if (!verified) { if (await rearm(pk, 'PROFILE', dueAt, tomorrow, t, true)) c.waiting++; return; }
    try {
      await transact(statusMoveCommand(table, who(t, id), { to: 'ACTIVE', from: 'NEW', expected_version: p.version, first_name: p.first_name, last_name: p.last_name, history: hist('NEW', 'ACTIVE') }).TransactItems);
      c.activated++;
    } catch (e) { if (failedCondition(e)) c.already++; else throw e; }
  }

  async function jobLine(pk, sk, dueAt, t, attempt = 1) {
    const items = [];
    let start;
    do {
      const page = await ddb.send(new QueryCommand({ TableName: table, KeyConditionExpression: 'pk = :pk', ExpressionAttributeValues: { ':pk': S(pk) }, ConsistentRead: true, ExclusiveStartKey: start }));
      items.push(...(page.Items ?? []).map((i) => unmarshall(i)));
      start = page.LastEvaluatedKey;
    } while (start);
    const p = items.find((i) => i.sk === 'PROFILE');
    const mine = items.find((i) => i.sk === sk);
    if (!p || !mine || mine.due_at !== dueAt) { c.already++; return; }
    if (p.tenant_id !== t || mine.tenant_id !== t) { c.skipped++; return; }
    if (mine.effective_from > today) { if (await rearm(pk, sk, dueAt, mine.effective_from, t, false)) c.rearmed++; return; }
    const lines = items.filter((i) => i.kind === 'JOB' && i.tenant_id === t).sort((a, b) => (a.effective_from < b.effective_from ? -1 : a.effective_from > b.effective_from ? 1 : Number(String(a.sk).split('#')[2] ?? 0) - Number(String(b.sk).split('#')[2] ?? 0)));
    const inForce = lines.filter((l) => l.effective_from <= today).pop();
    const dueLines = lines.filter((l) => l.due_at && l.effective_from <= today && l.due_at.slice(0, 10) <= today);
    const removes = dueLines.map((l) => removeDue(pk, l.sk, l.due_at, t));
    const holds = JOB_COPY_FIELDS.every((f) => (p[f] ?? null) === (inForce[f] ?? null)) && (p.mgr_key ?? null) === (inForce.manager_id ? managerKey(t, inForce.manager_id) : null);
    try {
      if (holds) {
        await transact(removes);
        c.cleared++;
        return;
      }
      const names = { '#v': 'version' };
      const values = { ':t': S(t), ':expected': { N: String(p.version) }, ':next': { N: String(p.version + 1) }, ':o': S('daily'), ':cb': S('peopleDaily'), ':ca': S(now()) };
      const set = ['#v = :next', 'origin = :o', 'changed_by = :cb', 'changed_at = :ca'];
      const remove = [];
      JOB_COPY_FIELDS.forEach((f, i) => { names[`#j${i}`] = f; if (inForce[f] !== undefined && inForce[f] !== null) { values[`:j${i}`] = toAttr(inForce[f]); set.push(`#j${i} = :j${i}`); } else remove.push(`#j${i}`); });
      if (inForce.manager_id) { values[':mk'] = S(managerKey(t, inForce.manager_id)); set.push('mgr_key = :mk'); } else remove.push('mgr_key');
      await transact([
        { Update: { TableName: table, Key: { pk: S(pk), sk: S('PROFILE') }, ConditionExpression: 'tenant_id = :t AND #v = :expected', UpdateExpression: `SET ${set.join(', ')}${remove.length ? ` REMOVE ${remove.join(', ')}` : ''}`, ExpressionAttributeNames: names, ExpressionAttributeValues: values } },
        ...removes,
      ]);
      c.jobs_current++;
    } catch (e) {
      if (!failedCondition(e)) throw e;
      if (attempt === 1) { await jobLine(pk, sk, dueAt, t, 2); return; }
      retries++;
      log('PEOPLE_DAILY_RETRY');
    }
  }

  async function lastDay(pk, sk, dueAt, t, id) {
    const e = await getItem(pk, sk);
    if (!e || e.due_at !== dueAt) { c.already++; return; }
    const p = await getItem(pk, 'PROFILE');
    if (!p || p.tenant_id !== t || e.tenant_id !== t) { c.skipped++; return; }
    if (e.end_date > today) { if (await rearm(pk, sk, dueAt, e.end_date, t, false)) c.rearmed++; return; }
    if (p.status === 'LEFT') { if (await clear(pk, sk, dueAt, t)) c.cleared++; return; }
    if (p.status !== 'ON_NOTICE') { c.waiting_last_day++; return; }
    const move = statusMoveCommand(table, who(t, id), { to: 'LEFT', from: 'ON_NOTICE', expected_version: p.version, first_name: p.first_name, last_name: p.last_name, history: hist('ON_NOTICE', 'LEFT') });
    try {
      await transact([...move.TransactItems, removeDue(pk, sk, dueAt, t)]);
      c.left++;
    } catch (err) { if (failedCondition(err)) c.already++; else throw err; }
  }

  let startKey;
  let capped = false;
  read: do {
    const page = await ddb.send(new QueryCommand({
      TableName: table, IndexName: 'due_dates', KeyConditionExpression: '#d = :due AND #da <= :upto',
      ExpressionAttributeNames: { '#d': 'due', '#da': 'due_at' }, ExpressionAttributeValues: { ':due': S('DUE'), ':upto': S(`${today}#~`) },
      ScanIndexForward: true, ExclusiveStartKey: startKey,
    }));
    for (const k of page.Items ?? []) {
      if (c.read >= MAX_KEYS || remaining() < MARGIN_MS) { capped = true; break read; }
      c.read++;
      const pk = k.pk?.S ?? '';
      const sk = k.sk?.S ?? '';
      const dueAt = k.due_at?.S ?? '';
      const t = companyOfKey(pk);
      const id = t ? (new RegExp(`^TENANT#${t}#PERSON#([^#]+)$`).exec(pk) ?? [])[1] : undefined;
      if (!t || !id) { badKeys++; c.skipped++; continue; }
      try {
        if (sk === 'PROFILE') await newEmployee(pk, dueAt, t, id);
        else if (sk.startsWith('JOB#')) await jobLine(pk, sk, dueAt, t);
        else if (sk.startsWith('EMP#')) await lastDay(pk, sk, dueAt, t, id);
        else c.skipped++;
      } catch (e) {
        c.failed++;
        log('PEOPLE_DAILY_KEY_FAILED', { error: e?.name ?? 'Error' });
      }
    }
    startKey = page.LastEvaluatedKey;
  } while (startKey);
  if (badKeys) log('PEOPLE_DAILY_BADKEY', { count: badKeys });
  if (capped) log('PEOPLE_DAILY_CAPPED', { count: c.read });
  log('PEOPLE_DAILY_DONE', { ...c, no_case: noCase, retry: retries, ms: Date.now() - started });
  return { ...c };
};
