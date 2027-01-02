/** NH-458 (HD-01): the employee side of the help desk (15 calls). Who may call what is in shared/help-desk/access.mjs; each call answers NOT_READY until its card is built. NH-462 built four (search.mjs), NH-465 seven (questions.mjs). */
import { requireTenant } from '../shared/tenant.mjs';
import { json } from '../shared/hr-group.mjs';
import { employee, isNamedAnywhere, serve } from '../shared/help-desk/access.mjs';
import { helped, home, openItem, search } from '../shared/help-desk/search.mjs';
import { startForQuestion } from '../shared/help-desk/question-files.mjs';
import * as questions from '../shared/help-desk/questions.mjs';
import { staffFile } from '../shared/help-desk/file-link.mjs';

/** Every menu asks this, so the plain answer reads no question. The first page asks `?with=replied` for HR's replies as well (NH-467). */
async function today(ctx) {
  const query = ctx.event.queryStringParameters ?? {};
  const withReplies = Object.hasOwn(query, 'with');
  if (withReplies && query.with !== 'replied') return questions.invalid('with');
  const answers = await isNamedAnywhere(ctx.tenantId, ctx.me.personId);
  return json(200, { answers, ...(withReplies ? { replied: await questions.replied(ctx) } : {}) });
}

const RULES = {
  'GET /v1/help-desk/home': { check: employee, work: home },
  'GET /v1/help-desk/search': { check: employee, work: search },
  'GET /v1/help-desk/items/{id}': { check: employee, row: 'item', work: openItem },
  'GET /v1/help-desk/items/{id}/file': { check: employee, row: 'item', work: staffFile },
  'POST /v1/help-desk/items/{id}/helped': { check: employee, row: 'item', work: helped },
  'GET /v1/help-desk/ask-form': { check: employee, work: questions.askForm },
  'GET /v1/help-desk/private-contacts': { check: employee, work: questions.privateContacts },
  'POST /v1/help-desk/questions': { check: employee, work: questions.send },
  'GET /v1/help-desk/questions': { check: employee, work: questions.mine },
  'GET /v1/help-desk/questions/{id}': { check: employee, row: 'question', work: questions.one },
  'POST /v1/help-desk/questions/{id}/reply': { check: employee, row: 'question', work: questions.reply },
  'POST /v1/help-desk/questions/{id}/outcome': { check: employee, row: 'question', work: questions.outcome },
  'POST /v1/help-desk/uploads': { check: employee, work: startForQuestion },
  'GET /v1/help-desk/questions/{id}/files/{fileId}': { check: employee, row: 'question', work: questions.file },
  'GET /v1/help-desk/today': { check: employee, work: today },
};

export const handler = async (event) => {
  if (event?.requestContext) {
    const { refusal } = requireTenant(event); // the company comes from the token only
    if (refusal) return { ...refusal, headers: { ...refusal.headers, 'Cache-Control': 'no-store' } };
  }
  return serve(event, RULES);
};
