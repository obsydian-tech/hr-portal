/** NH-458 (HD-01): the nine settings, and the shapes the access rules read (they sit in the row's `value`). */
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
