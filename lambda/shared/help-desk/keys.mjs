/**
 * NH-458 (HD-01): every key of the help desk table. Each one starts with the company of the token; the day index is the one exception,
 * and only byDay builds it. Each helper gives the key attributes themselves, ready to put in a row or a read.
 */
import { tenantKey } from '../tenant.mjs';

const part = (v, name) => { if (typeof v !== 'string' || v === '') throw new Error(`Empty key part: ${name}`); return v; };
const num = (n, width) => { if (!Number.isInteger(n) || n < 1) throw new Error('Not a version'); return String(n).padStart(width, '0'); };

export const settingActive = (t, type) => ({ pk: tenantKey(t, 'SETTINGS'), sk: `${part(type, 'type')}#ACTIVE` });
export const settingVersion = (t, type, n) => ({ pk: tenantKey(t, 'SETTINGS'), sk: `${part(type, 'type')}#V#${num(n, 6)}` });
export const item = (t, id) => ({ pk: tenantKey(t, 'ITEMS'), sk: `ITEM#${part(id, 'item')}` });
export const itemVersion = (t, id, n) => ({ pk: tenantKey(t, 'ITEM', id), sk: `V#${num(n, 4)}` });
export const itemWords = (t, id, fileId, n) => ({ pk: tenantKey(t, 'ITEM', id), sk: `WORDS#${part(fileId, 'file')}#${part(String(n), 'part')}` });
export const searchPart = (t, id, n) => ({ pk: tenantKey(t, 'SEARCH'), sk: `${part(id, 'item')}#${part(String(n), 'part')}` });
export const question = (t, id) => ({ pk: tenantKey(t, 'Q', id), sk: 'HEAD' });
export const message = (t, id, time, mid) => ({ pk: tenantKey(t, 'Q', id), sk: `MSG#${part(time, 'time')}#${part(mid, 'message')}` });
export const questionFile = (t, id, fid) => ({ pk: tenantKey(t, 'Q', id), sk: `FILE#${part(fid, 'file')}` });
export const once = (t, id, key) => ({ pk: tenantKey(t, 'Q', id), sk: `ONCE#${part(key, 'once')}` });
export const note = (t, id, time, nid) => ({ pk: tenantKey(t, 'QHR', id), sk: `NOTE#${part(time, 'time')}#${part(nid, 'note')}` });
export const opened = (t, id, person, day) => ({ pk: tenantKey(t, 'QHR', id), sk: `OPEN#${part(person, 'person')}#${part(day, 'day')}` });
export const upload = (t, id) => ({ pk: tenantKey(t, 'UPLOADS'), sk: `UP#${part(id, 'upload')}` });
export const uploadWords = (t, id, n) => ({ pk: tenantKey(t, 'UPLOADS'), sk: `UP#${part(id, 'upload')}#WORDS#${part(String(n), 'part')}` });
export const mail = (t, id) => ({ pk: tenantKey(t, 'MAIL'), sk: `MAIL#${part(id, 'mail')}` });
export const month = (t, m) => ({ pk: tenantKey(t, 'STATS'), sk: `MONTH#${part(m, 'month')}` });
export const hrList = (t, state, since, id) => ({ hr_pk: tenantKey(t, 'STATE', state), hr_sk: `${part(since, 'since')}#${part(id, 'question')}` });
export const byPerson = (t, person, asked, id) => ({ person_pk: tenantKey(t, 'ASKER', person), person_sk: `${part(asked, 'asked')}#${part(id, 'question')}` });
/** One day word of the index, without a company: only the daily run reads it, and it checks the company of every key it gets back. */
export const dayList = (day) => ({ day_pk: `DAY#${part(day, 'day')}` });
export const byDay = (t, day, id) => { tenantKey(t, 'DAY'); return { ...dayList(day), day_sk: `${t}#${part(id, 'row')}` }; };
export const dayCount = (t, day, person, kind) => ({ pk: tenantKey(t, 'UPLOADS'), sk: `COUNT#${part(day, 'day')}#${part(person, 'person')}#${part(kind, 'kind')}` });
/** What takes a row off the day index (byDay's two names, with nothing in them). */
export const OFF_THE_DAY = Object.freeze({ day_pk: undefined, day_sk: undefined });
