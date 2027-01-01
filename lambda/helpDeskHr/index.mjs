/** NH-458 (HD-01): HR's and the Administrator's side (33 calls), and the work with no caller. Who may call what is in shared/help-desk/access.mjs; each call answers NOT_READY until its card is built (the five settings calls of NH-460 are in shared/help-desk/settings-calls.mjs, the seven item calls of NH-461 in items-calls.mjs). */
import { requireTenant } from '../shared/tenant.mjs';
import { library, questionSide, serve, settings } from '../shared/help-desk/access.mjs';
// hr-questions comes straight after access: the permission check stops following files three deep, so the order decides which reads it sees.
import * as hr from '../shared/help-desk/hr-questions.mjs';
import { isItemsCall, serveItems } from '../shared/help-desk/items-calls.mjs';
import { isSettingsCall, serveSettings } from '../shared/help-desk/settings-calls.mjs';
import { dailyRun } from '../shared/help-desk/daily.mjs';
import { personLeft } from '../shared/help-desk/leavers.mjs';

const RULES = {
  'GET /v1/help-desk/hr/items': { check: library },
  'POST /v1/help-desk/hr/items': { check: library },
  'GET /v1/help-desk/hr/items/{id}': { check: library, row: 'item' },
  'PUT /v1/help-desk/hr/items/{id}': { check: library, row: 'item' },
  'POST /v1/help-desk/hr/items/{id}/publish': { check: library, row: 'item' },
  'POST /v1/help-desk/hr/items/{id}/unpublish': { check: library, row: 'item' },
  'POST /v1/help-desk/hr/items/{id}/reviewed': { check: library, row: 'item' },
  'GET /v1/help-desk/hr/items/{id}/versions': { check: library, row: 'item' },
  'GET /v1/help-desk/hr/items/{id}/file': { check: library, row: 'item' },
  'POST /v1/help-desk/hr/uploads': { check: questionSide, upload: true },
  'POST /v1/help-desk/hr/sheets/check': { check: library },
  'POST /v1/help-desk/hr/sheets/save': { check: library },
  'GET /v1/help-desk/hr/questions': { check: questionSide, work: hr.list },
  'POST /v1/help-desk/hr/questions': { check: questionSide, hrOnly: true },
  'GET /v1/help-desk/hr/questions/{id}': { check: questionSide, row: 'question', work: hr.one },
  'POST /v1/help-desk/hr/questions/{id}/reply': { check: questionSide, row: 'question', work: hr.reply },
  'POST /v1/help-desk/hr/questions/{id}/ask-back': { check: questionSide, row: 'question', work: hr.askBack },
  'POST /v1/help-desk/hr/questions/{id}/notes': { check: questionSide, row: 'question', work: hr.note },
  'POST /v1/help-desk/hr/questions/{id}/assign': { check: questionSide, row: 'question', hrOnly: true, work: hr.assign },
  'POST /v1/help-desk/hr/questions/{id}/limit': { check: questionSide, row: 'question', hrOnly: true, admin: true, work: hr.limit },
  'POST /v1/help-desk/hr/questions/{id}/close': { check: questionSide, row: 'question', work: hr.close },
  'GET /v1/help-desk/hr/questions/{id}/files/{fileId}': { check: questionSide, row: 'question', work: hr.file },
  'GET /v1/help-desk/hr/today': { check: questionSide },
  'GET /v1/help-desk/hr/numbers': { check: settings },
  'GET /v1/help-desk/people': { check: settings },
  'GET /v1/help-desk/settings': { check: settings },
  'GET /v1/help-desk/settings/{type}': { check: settings, type: true },
  'PUT /v1/help-desk/settings/{type}': { check: settings, adminOnly: true, type: true, saving: true },
  'GET /v1/help-desk/settings/{type}/versions': { check: settings, adminOnly: true, type: true },
  'POST /v1/help-desk/settings/{type}/standard': { check: settings, adminOnly: true, type: true, saving: true },
  'GET /v1/help-desk/settings/ready': { check: settings, adminOnly: true },
  'POST /v1/help-desk/settings/private/confirm': { check: settings, adminOnly: true },
  'POST /v1/help-desk/settings/open': { check: settings, adminOnly: true },
};

/** The change feed (one line with the kind only, until HD-14), person.left and the daily timer. Anything else is a fault. */
function kindOfWork(event) {
  if (Array.isArray(event?.Records) && event.Records.length > 0 && event.Records.every((r) => r?.eventSource === 'aws:dynamodb')) return 'change feed';
  if (event?.source === 'naleko.people' && event['detail-type'] === 'person.left') return 'person left';
  if (event?.source === 'aws.events' && event['detail-type'] === 'Scheduled Event') return 'daily timer';
  return null;
}

export const handler = async (event, context) => {
  const kind = kindOfWork(event);
  if (kind) {
    console.log(JSON.stringify({ level: 'INFO', message: 'HELP_DESK_WORK', kind }));
    if (kind === 'person left') await personLeft(event);
    if (kind === 'daily timer') await dailyRun(() => context?.getRemainingTimeInMillis?.() ?? Infinity);
    return kind === 'change feed' ? { batchItemFailures: [] } : undefined;
  }
  if (event?.requestContext) {
    const { refusal } = requireTenant(event); // the company comes from the token only
    if (refusal) return { ...refusal, headers: { ...refusal.headers, 'Cache-Control': 'no-store' } };
  }
  if (isItemsCall(event?.routeKey)) return serveItems(event, RULES[event.routeKey]);
  return isSettingsCall(event?.routeKey) ? serveSettings(event, RULES[event.routeKey]) : serve(event, RULES);
};
