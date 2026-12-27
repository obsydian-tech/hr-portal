/**
 * NH-458: the 49 calls (Design section 4) and who may make each. `who` is the "Who" column read with spec section 2.2 and 2.3:
 *   employee   anyone with a good record, once the help desk is open to staff (HR and Administrators before that too)
 *   asker      the same, and only the person who asked the question
 *   maker      only the person who uploaded the file
 *   hr         HR                     admin      Administrator             hrAdmin   HR or Administrator
 *   answerers  HR, or someone named for a topic (a list)
 *   reader     HR, named or handed: whoever may read this one question
 *   hrReader   HR who may read this one question                           limit     hrReader, or an Administrator when the limit is stuck
 *   upload     HR; someone else only for a reply to a question they may read
 */
export type Who = 'employee' | 'asker' | 'maker' | 'hr' | 'admin' | 'hrAdmin' | 'answerers' | 'reader' | 'hrReader' | 'limit' | 'upload';
export type Fn = 'helpDeskMe' | 'helpDeskHr' | 'helpDeskReader';
export type Id = 'item' | 'question' | 'upload';
export type Call = { fn: Fn; method: string; path: string; key: string; who: Who; id?: Id; setting?: 'read' | 'save'; body?: Record<string, unknown> };

const BASE = '/v1/help-desk';
const call = (fn: Fn, method: string, path: string, who: Who, more: Partial<Call> = {}): Call => ({ fn, method, path: `${BASE}${path}`, key: `${method} ${BASE}${path}`, who, ...more });
const me = (method: string, path: string, who: Who, more: Partial<Call> = {}) => call('helpDeskMe', method, path, who, more);
const hr = (method: string, path: string, who: Who, more: Partial<Call> = {}) => call('helpDeskHr', method, path, who, more);
const item = { id: 'item' } as const;
const question = { id: 'question' } as const;
const ONCE = 'once-458-0001';
const SHEET = { upload_id: 'up-1', request_id: ONCE };
const DRAFT = { kind: 'article', title: 'Test article', words: 'Test words', topic_id: 'pay', audience: { kind: 'all' }, version: 1, request_id: ONCE };
const TOPICS = { value: { topics: [{ id: 'pay', name: 'Pay', answerers: [] }] }, version: 1, request_id: ONCE };

export const CALLS: Call[] = [
  me('GET', '/home', 'employee'),
  me('GET', '/search', 'employee'),
  me('GET', '/items/{id}', 'employee', item),
  me('GET', '/items/{id}/file', 'employee', item),
  me('POST', '/items/{id}/helped', 'employee', { ...item, body: { helped: true, request_id: ONCE } }),
  me('GET', '/ask-form', 'employee'),
  me('GET', '/private-contacts', 'employee'),
  me('POST', '/questions', 'employee', { body: { topic_id: 'pay', words: 'Test question', request_id: ONCE } }),
  me('GET', '/questions', 'employee'),
  me('GET', '/questions/{id}', 'asker', question),
  me('POST', '/questions/{id}/reply', 'asker', { ...question, body: { words: 'Test reply', request_id: ONCE } }),
  me('POST', '/questions/{id}/outcome', 'asker', { ...question, body: { outcome: 'answered', request_id: ONCE } }),
  me('POST', '/uploads', 'employee', { body: { name: 'payslip.pdf', type: 'application/pdf', size: 1024, for: 'question', request_id: ONCE } }),
  me('GET', '/questions/{id}/files/{fileId}', 'asker', question),
  me('GET', '/today', 'employee'),

  hr('GET', '/hr/items', 'hr'),
  hr('POST', '/hr/items', 'hr', { body: DRAFT }),
  hr('GET', '/hr/items/{id}', 'hr', item),
  hr('PUT', '/hr/items/{id}', 'hr', { ...item, body: DRAFT }),
  hr('POST', '/hr/items/{id}/publish', 'hr', { ...item, body: { version: 1, request_id: ONCE } }),
  hr('POST', '/hr/items/{id}/unpublish', 'hr', { ...item, body: { version: 1, request_id: ONCE } }),
  hr('POST', '/hr/items/{id}/reviewed', 'hr', { ...item, body: { version: 1, request_id: ONCE } }),
  hr('GET', '/hr/items/{id}/versions', 'hr', item),
  hr('GET', '/hr/items/{id}/file', 'hr', item),
  hr('POST', '/hr/uploads', 'upload', { body: { name: 'answer.pdf', type: 'application/pdf', size: 1024, for: 'reply', question_id: 'q-1', request_id: ONCE } }),
  hr('POST', '/hr/sheets/check', 'hr', { body: SHEET }),
  hr('POST', '/hr/sheets/save', 'hr', { body: SHEET }),
  hr('GET', '/hr/questions', 'answerers'),
  hr('POST', '/hr/questions', 'hr', { body: { person_id: 'emp-a', topic_id: 'pay', words: 'Test question', request_id: ONCE } }),
  hr('GET', '/hr/questions/{id}', 'reader', question),
  hr('POST', '/hr/questions/{id}/reply', 'reader', { ...question, body: { words: 'Test answer', version: 1, request_id: ONCE } }),
  hr('POST', '/hr/questions/{id}/ask-back', 'reader', { ...question, body: { words: 'Test question back', version: 1, request_id: ONCE } }),
  hr('POST', '/hr/questions/{id}/notes', 'reader', { ...question, body: { words: 'Test note', request_id: ONCE } }),
  hr('POST', '/hr/questions/{id}/assign', 'hrReader', { ...question, body: { person_id: 'handed-a', version: 1, request_id: ONCE } }),
  hr('POST', '/hr/questions/{id}/limit', 'limit', { ...question, body: { people: ['hr-a'], version: 1, request_id: ONCE } }),
  hr('POST', '/hr/questions/{id}/close', 'reader', { ...question, body: { version: 1, request_id: ONCE } }),
  hr('GET', '/hr/questions/{id}/files/{fileId}', 'reader', question),
  hr('GET', '/hr/today', 'answerers'),
  hr('GET', '/hr/numbers', 'hrAdmin'),
  hr('GET', '/people', 'hrAdmin'),
  hr('GET', '/settings', 'hrAdmin'),
  hr('GET', '/settings/{type}', 'hrAdmin', { setting: 'read' }),
  hr('PUT', '/settings/{type}', 'admin', { setting: 'save', body: TOPICS }),
  hr('GET', '/settings/{type}/versions', 'admin', { setting: 'read' }),
  hr('POST', '/settings/{type}/standard', 'admin', { setting: 'save', body: { version: 1, request_id: ONCE } }),
  hr('GET', '/settings/ready', 'admin'),
  hr('POST', '/settings/private/confirm', 'admin', { body: { version: 1, request_id: ONCE } }),
  hr('POST', '/settings/open', 'admin', { body: { open: true, version: 1, request_id: ONCE } }),

  call('helpDeskReader', 'POST', '/uploads/{id}/check', 'maker', { id: 'upload', body: { request_id: ONCE } }),
];
export const callOf = (method: string, path: string): Call => CALLS.find((c) => c.key === `${method} ${BASE}${path}`)!;
export const ASKER = CALLS.filter((c) => c.who === 'asker');
export const ITEM = CALLS.filter((c) => c.fn === 'helpDeskMe' && c.id === 'item');
export const WITH_ID = CALLS.filter((c) => c.id);
