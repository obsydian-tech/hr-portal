/** NH-458 (HD-01): the nine settings, and the shapes the access rules read (they sit in the row's `value`). NH-460 (HD-03) adds the rest. */
import { DynamoDBClient, GetItemCommand } from '@aws-sdk/client-dynamodb';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import { ownsRow, tenantKey } from '../tenant.mjs';
import * as keys from './keys.mjs';
import { PRIVATE_TOPIC, standardValue } from './pack/standard.mjs';

export const SETTINGS = Object.freeze({
  topics: 'TOPICS', groups: 'GROUPS', times: 'TIMES', 'stand-ins': 'STAND_INS', private: 'PRIVATE', page: 'PAGE', emails: 'EMAILS', keep: 'KEEP', open: 'OPEN',
});
/** The stored name for a word in the address, or null. "open" is read here and saved only by POST /settings/open. */
export const settingName = (word, { saving = false } = {}) =>
  (Object.prototype.hasOwnProperty.call(SETTINGS, word) && !(saving && word === 'open') ? SETTINGS[word] : null);

const list = (v) => (Array.isArray(v) ? v : []);
export const topicsOf = (value) => list(value?.topics);
export const groupsOf = (value) => list(value?.groups);
export const standInsOf = (value) => list(value?.stand_ins);
export const isOpen = (value) => value?.open === true;

// ---------------------------------------------------------------- NH-460 (HD-03) step A: the standard, the shape check, the read

export { PRIVATE_TOPIC, standardValue };
export const STANDARD = (country) => Object.fromEntries(Object.values(SETTINGS).map((type) => [type, standardValue(type, country)]));
/** The only setting whose standard depends on the company's country, and the only one checked against it. */
export const needsCountry = (type) => type === 'PRIVATE';

const db = new DynamoDBClient({});
const COUNTRIES = ['ZA', 'ZW', 'ZM'];

/** From the company's own row, never from the caller. A failed read is thrown. */
export async function countryOf(tenantId) {
  const out = await db.send(new GetItemCommand({ TableName: process.env.TENANTS_TABLE, Key: { pk: { S: tenantKey(tenantId) }, sk: { S: 'PROFILE' } }, ConsistentRead: true }));
  const country = out.Item?.country?.S;
  return COUNTRIES.includes(country) ? country : null;
}

/** The saved row in force, or null when nothing was saved. A failed read is thrown, never read as "standard". */
export async function readActive(tenantId, type) {
  const { pk, sk } = keys.settingActive(tenantId, type);
  const out = await db.send(new GetItemCommand({ TableName: process.env.HELP_DESK_TABLE, Key: { pk: { S: pk }, sk: { S: sk } }, ConsistentRead: true }));
  const row = out.Item ? unmarshall(out.Item) : null;
  return ownsRow(row, tenantId) ? row : null;
}

/** A row as answered. No name is looked up in step A: HD-12 turns saved_by into one. */
export const answerOf = (row) => ({ version: row.version, value: row.value, saved_by: row.saved_by ?? null, saved_at: row.saved_at ?? null, saved_by_name: null });

export async function readSetting(tenantId, type) {
  const row = await readActive(tenantId, type);
  if (row) return { ...answerOf(row), standard: false };
  const country = needsCountry(type) ? await countryOf(tenantId) : null;
  return { version: 0, standard: true, value: standardValue(type, country), saved_by: null, saved_at: null, saved_by_name: null };
}

/** The frozen copy a question keeps of its topic (A.5): later saves never change it. */
export const topicCopy = (topic) => structuredClone({ id: topic.id, name: topic.name, extra_questions: topic.extra_questions ?? [] });

const KEYS = {
  TOPICS: ['topics'],
  GROUPS: ['groups'],
  TIMES: ['reply_days', 'working_days', 'remind_day_before'],
  STAND_INS: ['stand_ins'],
  PRIVATE: ['people', 'outside_route'],
  PAGE: ['welcome', 'after_send'],
  EMAILS: ['received', 'replied', 'ask_back', 'closed'],
  KEEP: ['closed_years'],
};
const TOPIC_KEYS = ['id', 'name', 'shown', 'reply_days', 'answerers', 'extra_questions'];
const QUESTION_KEYS = ['id', 'label', 'kind', 'required'];
const DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
const KINDS = ['text', 'long_text', 'date', 'number', 'choice', 'yes_no'];
const MAX_BYTES = 32 * 1024;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
export const MAX_GROUPS = 15;
export const MAX_MEMBERS = 20;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const has = (v, k) => Object.prototype.hasOwnProperty.call(v, k);
const isWhole = (n, from, to) => Number.isInteger(n) && n >= from && n <= to;
/** Names are compared without case and without spaces. */
const sameName = (s) => String(s).toLowerCase().replace(/\s+/g, '');
const trim = (v) => (typeof v === 'string' ? v.trim() : v);
const mapList = (v, fn) => (Array.isArray(v) ? v.map(fn) : v);
const mapField = (v, field, fn) => (isObject(v) && has(v, field) ? { ...v, [field]: fn(v[field]) } : v);

/** Every text the company writes, trimmed: what is checked is what is stored. */
export function trimmed(type, value) {
  if (type === 'PAGE') return mapField(mapField(value, 'welcome', trim), 'after_send', trim);
  if (type === 'GROUPS') return mapField(value, 'groups', (list) => mapList(list, (g) => mapField(g, 'name', trim)));
  if (type !== 'TOPICS') return value;
  const question = (q) => mapField(mapField(q, 'label', trim), 'choices', (c) => mapList(c, trim));
  const topic = (t) => mapField(mapField(t, 'name', trim), 'extra_questions', (q) => mapList(q, question));
  return mapField(value, 'topics', (list) => mapList(list, topic));
}

/**
 * The problems of one value, as [{ path, code }]; none means it may be saved. `value` is already trimmed, `current` is the value in force
 * (saved or standard) and `country` the company's, which only PRIVATE needs.
 */
export function check(type, value, current, { country = null } = {}) {
  const problems = [];
  const bad = (path, code) => problems.push({ path, code });
  const join = (path, key) => (path ? `${path}.${key}` : key);

  /** An object with exactly these keys. `id` may be left out: that marks something new. */
  const shape = (v, want, path) => {
    if (!isObject(v)) { bad(path, 'NOT_OBJECT'); return false; }
    for (const k of want) if (k !== 'id' && !has(v, k)) bad(join(path, k), 'MISSING');
    for (const k of Object.keys(v)) if (!want.includes(k)) bad(join(path, k), 'EXTRA');
    return true;
  };
  const text = (v, path, max) => {
    if (typeof v !== 'string') bad(path, 'NOT_TEXT');
    else if (v === '') bad(path, 'EMPTY');
    else if (v.length > max) bad(path, 'TOO_LONG');
  };
  const flag = (v, path) => { if (typeof v !== 'boolean') bad(path, 'NOT_BOOLEAN'); };
  const range = (v, path, from, to) => { if (!isWhole(v, from, to)) bad(path, 'OUT_OF_RANGE'); };
  const emptyUntilLater = (v, path) => {
    if (!Array.isArray(v)) bad(path, 'NOT_LIST');
    else if (v.length) bad(path, 'NOT_YET'); // naming people changes who reads questions: HD-12 and HD-13
  };

  const choices = (list, path) => {
    if (!Array.isArray(list)) return bad(path, 'NOT_LIST');
    if (list.length < 2 || list.length > 20) bad(path, 'WRONG_COUNT');
    list.forEach((c, i) => text(c, `${path}.${i}`, 60));
    if (new Set(list).size !== list.length) bad(path, 'DUPLICATE');
  };

  const questions = (list, before, path) => {
    if (!Array.isArray(list)) return bad(path, 'NOT_LIST');
    if (list.length > 8) bad(path, 'WRONG_COUNT');
    const known = new Set((before?.extra_questions ?? []).map((q) => q.id));
    const sent = new Set();
    list.forEach((q, i) => {
      const at = `${path}.${i}`;
      if (!shape(q, q?.kind === 'choice' ? [...QUESTION_KEYS, 'choices'] : QUESTION_KEYS, at)) return;
      if (has(q, 'id')) {
        if (!known.has(q.id)) bad(`${at}.id`, 'UNKNOWN_ID'); // a caller never chooses an id
        else if (sent.has(q.id)) bad(`${at}.id`, 'DUPLICATE');
        sent.add(q.id);
      }
      text(q.label, `${at}.label`, 120);
      if (!KINDS.includes(q.kind)) bad(`${at}.kind`, 'UNKNOWN_KIND');
      flag(q.required, `${at}.required`);
      if (q.kind === 'choice') choices(q.choices, `${at}.choices`);
    });
    for (const id of known) if (!sent.has(id) && !String(id).startsWith('x-')) bad(path, 'REMOVED');
  };

  const topics = (list) => {
    if (!Array.isArray(list)) return bad('topics', 'NOT_LIST');
    if (list.length < 1 || list.length > 29) bad('topics', 'WRONG_COUNT'); // 29 and Something private make 30
    const known = new Map((current?.topics ?? []).map((t) => [t.id, t]));
    const sent = new Set();
    const shownNames = new Set();
    list.forEach((t, i) => {
      const at = `topics.${i}`;
      if (!shape(t, TOPIC_KEYS, at)) return;
      if (has(t, 'id')) {
        if (t.id === PRIVATE_TOPIC.id) bad(`${at}.id`, 'RESERVED');
        else if (!known.has(t.id)) bad(`${at}.id`, 'UNKNOWN_ID');
        else if (sent.has(t.id)) bad(`${at}.id`, 'DUPLICATE');
        sent.add(t.id);
      }
      text(t.name, `${at}.name`, 60);
      flag(t.shown, `${at}.shown`);
      if (typeof t.name === 'string') {
        const name = sameName(t.name);
        if (name === sameName(PRIVATE_TOPIC.name)) bad(`${at}.name`, 'RESERVED');
        if (t.shown === true) {
          if (shownNames.has(name)) bad(`${at}.name`, 'DUPLICATE');
          shownNames.add(name);
        }
      }
      if (t.reply_days !== null) range(t.reply_days, `${at}.reply_days`, 1, 30);
      if (!Array.isArray(t.answerers)) bad(`${at}.answerers`, 'NOT_LIST');
      else if (t.answerers.length > 1) bad(`${at}.answerers`, 'WRONG_COUNT');
      else t.answerers.forEach((a) => {
        if (!isObject(a) || Object.keys(a).some((k) => !['kind', 'id', 'since'].includes(k)) || !['person', 'group'].includes(a.kind) || typeof a.id !== 'string' || !ID.test(a.id)) bad(`${at}.answerers`, 'BAD_ANSWERER');
      });
      questions(t.extra_questions, known.get(t.id), `${at}.extra_questions`);
    });
    for (const id of known.keys()) if (!sent.has(id)) bad('topics', 'REMOVED'); // hidden, never deleted
    if (!list.some((t) => t?.shown === true)) bad('topics', 'NONE_SHOWN');
  };

  if (!shape(value, KEYS[type], '')) return problems;
  if (Buffer.byteLength(JSON.stringify(value)) > MAX_BYTES) bad('', 'TOO_BIG');
  switch (type) {
    case 'TOPICS': topics(value.topics); break;
    case 'GROUPS': {
      if (!Array.isArray(value.groups)) { bad('groups', 'NOT_LIST'); break; }
      if (value.groups.length > MAX_GROUPS) bad('groups', 'WRONG_COUNT');
      const was = new Set((current?.groups ?? []).map((g) => g.id));
      const ids = new Set();
      const names = new Set();
      value.groups.forEach((g, i) => {
        const p = `groups.${i}`;
        if (!shape(g, ['id', 'name', 'members'], p)) return;
        if (has(g, 'id')) {
          if (typeof g.id !== 'string' || !ID.test(g.id)) bad(`${p}.id`, 'UNKNOWN_ID');
          else if (!was.has(g.id)) bad(`${p}.id`, 'UNKNOWN_ID');
          else if (ids.has(g.id)) bad(`${p}.id`, 'DUPLICATE');
          ids.add(g.id);
        }
        text(g.name, `${p}.name`, 60);
        if (typeof g.name === 'string') { if (names.has(sameName(g.name))) bad(`${p}.name`, 'DUPLICATE'); names.add(sameName(g.name)); }
        if (!Array.isArray(g.members)) { bad(`${p}.members`, 'NOT_LIST'); return; }
        if (g.members.length < 1 || g.members.length > MAX_MEMBERS) bad(`${p}.members`, 'WRONG_COUNT');
        const seen = new Set();
        g.members.forEach((m, j) => {
          const mp = `${p}.members.${j}`;
          if (!isObject(m)) { bad(mp, 'NOT_OBJECT'); return; }
          for (const k of Object.keys(m)) if (!['person_id', 'since'].includes(k)) bad(`${mp}.${k}`, 'EXTRA');
          if (typeof m.person_id !== 'string' || !ID.test(m.person_id)) { bad(`${mp}.person_id`, 'MISSING'); return; }
          if (seen.has(m.person_id)) bad(`${mp}.person_id`, 'DUPLICATE');
          seen.add(m.person_id);
        });
      });
      break;
    }
    case 'STAND_INS': emptyUntilLater(value.stand_ins, 'stand_ins'); break;
    case 'TIMES': {
      range(value.reply_days, 'reply_days', 1, 30);
      const days = value.working_days;
      if (!Array.isArray(days) || days.length < 1 || new Set(days).size !== days.length || !days.every((d) => DAYS.includes(d))) bad('working_days', 'BAD_DAYS');
      flag(value.remind_day_before, 'remind_day_before');
      break;
    }
    case 'PRIVATE':
      emptyUntilLater(value.people, 'people');
      flag(value.outside_route, 'outside_route');
      if (value.outside_route === true && country !== 'ZA') bad('outside_route', 'NOT_IN_THIS_COUNTRY');
      break;
    case 'PAGE':
      text(value.welcome, 'welcome', 200);
      text(value.after_send, 'after_send', 300);
      if (typeof value.after_send === 'string' && [...value.after_send.matchAll(/\{([^}]*)\}/g)].some(([, blank]) => blank !== 'days' && blank !== 'date')) bad('after_send', 'UNKNOWN_BLANK');
      break;
    case 'EMAILS':
      for (const k of KEYS.EMAILS) if (has(value, k)) flag(value[k], k);
      break;
    case 'KEEP': range(value.closed_years, 'closed_years', 1, 10); break;
    default: break;
  }
  return problems;
}
