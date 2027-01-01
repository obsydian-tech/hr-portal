/** NH-472 step A (HD-15), section 4: the copies of the two private people kept as they are now, and what an Administrator should know about them. */
import { displayName } from '../people-values.mjs';
import { GONE, hrPeopleOf, sastDay } from './access.mjs';
import { writePrivate } from './opening.mjs';
import { lastDayOf, recordsOf, refusalOf } from './people.mjs';
import { readActive } from './settings.mjs';

const TRIES = 3;
/** How far the daily run came, on the current row. A new version carries it along. */
const OF_THE_RUN = ['run_tried', 'run_done', 'closed_from'];
/** The saved people, or none when one of them is saved without an id: nothing can be looked up for such a row. */
const saved = (row) => {
  const people = Array.isArray(row?.value?.people) ? row.value.people : [];
  return people.every((p) => typeof p?.person_id === 'string' && p.person_id !== '') ? people : [];
};

/** Daily and on person.left. A failed read is thrown, never taken as "not in HR". */
export async function refreshPrivate(tenantId, { read, known } = {}) {
  for (let i = 0; i < TRIES; i += 1) {
    const row = await readActive(tenantId, 'PRIVATE');
    const people = saved(row);
    if (!people.length) return;
    const found = await recordsOf(tenantId, people.map((p) => p.person_id), ['work_email'], known);
    const hr = new Set((await hrPeopleOf(tenantId, { switchedOff: true, read })).map((u) => u.sub));
    const next = people.map((p) => {
      const r = found.get(p.person_id);
      if (!r || GONE.includes(r.status)) return p; // somebody who left keeps their last copies
      // Without a sign-in there is nothing to look up, so "in HR" stays as it was.
      return { ...p, name: displayName(r), job_title: r.job_title ?? null, email: r.work_email || null, in_hr: r.user_sub ? hr.has(r.user_sub) : p.in_hr };
    });
    // The rule of NH-470 3.2.
    const holds = next.length === 2 && next[0].person_id !== next[1].person_id && next.every((p) => refusalOf(found.get(p.person_id)) === null) && !next.every((p) => p.in_hr);
    if (JSON.stringify(next) === JSON.stringify(people) && (holds || row.confirmed !== true)) return;
    const stays = row.confirmed === true && holds && next.every((p, n) => p.email === people[n].email);
    const confirmation = stays ? { confirmed: true, confirmed_by: row.confirmed_by ?? row.saved_by, confirmed_at: row.confirmed_at ?? row.saved_at } : {};
    const onRow = Object.fromEntries(OF_THE_RUN.filter((k) => row[k] !== undefined).map((k) => [k, row[k]]));
    if (!(await writePrivate(tenantId, row.version, new Date().toISOString(), { ...row.value, people: next }, confirmation, onRow))) return;
  }
  throw new Error('The private people could not be refreshed');
}

/** For Administrators only, worked out at each read and stored nowhere: at most one for each of the two. */
export async function noticesOf(tenantId, row, { read } = {}) {
  const people = saved(row).slice(0, 2);
  if (!people.length) return [];
  const found = await recordsOf(tenantId, people.map((p) => p.person_id), ['work_email']);
  const signIns = new Map((await hrPeopleOf(tenantId, { switchedOff: true, read })).map((u) => [u.sub, u.on]));
  const today = sastDay(Date.now());
  const inHr = people.map((p) => p.in_hr === true || signIns.has(found.get(p.person_id)?.user_sub));
  const out = [];
  for (const [i, p] of people.entries()) {
    const r = found.get(p.person_id);
    const last = await lastDayOf(tenantId, p.person_id);
    let code = null;
    if (!r || GONE.includes(r.status)) code = 'LEFT';
    else if (last && last >= today) code = 'LEAVES';
    else if (people.length === 2 && inHr[i] && inHr[1 - i]) code = 'JOINED_HR';
    else if (!r.user_sub || signIns.get(r.user_sub) === false) code = 'NO_SIGN_IN';
    if (code) out.push({ code, person_id: p.person_id, name: (r && displayName(r)) || p.name || null, on: code === 'LEFT' || code === 'LEAVES' ? last : null, place: i ? 'second' : 'first' });
  }
  return out;
}
