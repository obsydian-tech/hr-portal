/**
 * NH-472 step A (HD-15), section 3: somebody leaves. Their questions go back to the list first, their places are taken away last: once the
 * settings are changed nobody can tell which questions were theirs. Any failure is thrown, and doing it again changes nothing that is done.
 * There is no caller here, so the company is believed only once a record in it was read.
 */
import { displayName } from '../people-values.mjs';
import { TENANT_ID_PATTERN } from '../tenant.mjs';
import { mayRead, readNamed, readRow } from './access.mjs';
import { headsOf, takeBack } from './hr-questions.mjs';
import * as keys from './keys.mjs';
import { saveTogether } from './opening.mjs';
import { lastDayOf, recordOf } from './people.mjs';
import { refreshPrivate } from './private-refresh.mjs';
import { peopleOf, save } from './questions.mjs';
import { groupsOf, readActive, standInsOf, topicsOf } from './settings.mjs';

const PERSON = /^[A-Za-z0-9-]{1,64}$/;
const TRIES = 3;
const log = (message, more = {}) => console.log(JSON.stringify({ level: 'INFO', message, ...more }));

/** Who the topic of this question gives it to, by name or through a group: NH-466's rule, with `valid` saying who counts. */
async function topicGivesTo(h, named, valid) {
  const topic = h.topic_id ? named.topics.find((t) => t.id === h.topic_id) : null;
  for (const a of topic?.answerers ?? []) {
    const ids = a.kind === 'person' ? [a.id] : (named.groups.find((g) => g.id === a.id)?.members ?? []).map((m) => m.person_id);
    const alone = { ...named, standIns: [], topics: [{ ...topic, answerers: [a] }] };
    const found = await valid([...new Set(ids)].filter((id) => mayRead(h, alone, { personId: id, isHr: false })));
    if (found.length) return found;
  }
  return [];
}

async function questionsBack(tenantId, who) {
  const named = await readNamed(tenantId);
  const people = peopleOf(tenantId);
  const others = async (ids) => (await people.valid(ids.filter((id) => id !== who.person_id))).map((x) => x.id);
  const asIfStillHere = async (ids) => [...ids.filter((id) => id === who.person_id), ...await others(ids)];
  /** What is still to be done on this row. */
  const judge = async (h) => {
    const handed = h.handed_to === who.person_id;
    if (h.state !== 'WAITING' || h.came_back) return { handed, mark: false };
    const theirs = handed || (!h.handed_to && (await topicGivesTo(h, named, asIfStillHere)).includes(who.person_id));
    return { handed, mark: theirs && !(await topicGivesTo(h, named, others)).length };
  };
  const nothing = ({ handed, mark }) => !handed && !mark;
  for (const state of ['WAITING', 'EMPLOYEE', 'CLOSED']) {
    for (const listed of await headsOf(tenantId, state)) {
      if (nothing(await judge(listed))) continue;
      let done = false;
      for (let i = 0; i < TRIES && !done; i += 1) {
        const h = await readRow(keys.question(tenantId, listed.question_id), tenantId);
        const now = h ? await judge(h) : { handed: false, mark: false };
        done = nothing(now) || await save(takeBack(tenantId, h, who, now));
      }
      if (!done) throw new Error('A question of somebody who left could not be saved');
    }
  }
}

/** The settings without this person, only those that name them. It only takes away: every other entry stays exactly as stored. */
function without(personId, { TOPICS, GROUPS, STAND_INS }, at) {
  const out = {};
  const groups = groupsOf(GROUPS?.value);
  const theirs = (g) => (g.members ?? []).some((m) => m.person_id === personId);
  const emptied = new Set(groups.filter((g) => theirs(g) && g.members.every((m) => m.person_id === personId)).map((g) => g.id));
  if (groups.some(theirs)) out.GROUPS = { ...GROUPS.value, groups: groups.filter((g) => !emptied.has(g.id)).map((g) => (theirs(g) ? { ...g, members: g.members.filter((m) => m.person_id !== personId) } : g)) };
  const goes = (a) => (a.kind === 'person' ? a.id === personId : emptied.has(a.id));
  const topics = topicsOf(TOPICS?.value);
  const named = (t) => (t.answerers ?? []).some(goes);
  if (topics.some(named)) {
    out.TOPICS = { ...TOPICS.value, topics: topics.map((t) => {
      if (!named(t)) return t;
      const answerers = t.answerers.filter((a) => !goes(a));
      return { ...t, answerers, ...(answerers.length ? {} : { hr_since: at }) };
    }) };
  }
  const standIns = standInsOf(STAND_INS?.value);
  const kept = standIns.filter((s) => s.away_id !== personId && s.person_id !== personId);
  if (kept.length !== standIns.length) out.STAND_INS = { ...STAND_INS.value, stand_ins: kept };
  return out;
}
async function placesTaken(tenantId, personId) {
  const types = ['TOPICS', 'GROUPS', 'STAND_INS'];
  for (let i = 0; i < TRIES; i += 1) {
    const rows = Object.fromEntries(await Promise.all(types.map(async (type) => [type, await readActive(tenantId, type)])));
    const at = new Date().toISOString();
    const next = without(personId, rows, at);
    if (!Object.keys(next).length) return;
    // The ones that do not name them are checked too: somebody may be putting them there at this moment.
    if (!(await saveTogether(tenantId, types.map((type) => ({ type, expected: rows[type]?.version ?? 0, value: next[type] })), at))) return;
  }
  throw new Error('The settings of somebody who left could not be saved');
}

/** Sections 3.2 and 3.3 for one person who is gone. `record` was read in this company. */
export async function takeAway(tenantId, record) {
  await questionsBack(tenantId, { person_id: record.person_id, name: displayName(record), left_on: await lastDayOf(tenantId, record.person_id) });
  await placesTaken(tenantId, record.person_id);
}

/** The event person.left says only whom to look at; their own record decides. */
export async function personLeft(event) {
  const { tenant_id: tenantId, person_id: personId } = event?.detail ?? {};
  if (typeof tenantId !== 'string' || !TENANT_ID_PATTERN.test(tenantId) || typeof personId !== 'string' || !PERSON.test(personId)) { log('HELP_DESK_LEFT_BAD_EVENT'); return; }
  const ids = { tenant_id: tenantId, person_id: personId };
  const record = await recordOf(tenantId, personId);
  if (record?.status !== 'LEFT') { log('HELP_DESK_LEFT_SKIPPED', ids); return; }
  await takeAway(tenantId, { ...record, person_id: personId });
  await refreshPrivate(tenantId);
  log('HELP_DESK_LEFT_DONE', ids);
}
