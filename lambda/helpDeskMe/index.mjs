/** NH-458 (HD-01): the employee side of the help desk (15 calls). Who may call what is in shared/help-desk/access.mjs; each call answers NOT_READY until its card is built. NH-462 built four (search.mjs). */
import { requireTenant } from '../shared/tenant.mjs';
import { employee, serve } from '../shared/help-desk/access.mjs';
import { helped, home, openItem, search } from '../shared/help-desk/search.mjs';

const RULES = {
  'GET /v1/help-desk/home': { check: employee, work: home },
  'GET /v1/help-desk/search': { check: employee, work: search },
  'GET /v1/help-desk/items/{id}': { check: employee, row: 'item', work: openItem },
  'GET /v1/help-desk/items/{id}/file': { check: employee, row: 'item' },
  'POST /v1/help-desk/items/{id}/helped': { check: employee, row: 'item', work: helped },
  'GET /v1/help-desk/ask-form': { check: employee },
  'GET /v1/help-desk/private-contacts': { check: employee },
  'POST /v1/help-desk/questions': { check: employee },
  'GET /v1/help-desk/questions': { check: employee },
  'GET /v1/help-desk/questions/{id}': { check: employee, row: 'question' },
  'POST /v1/help-desk/questions/{id}/reply': { check: employee, row: 'question' },
  'POST /v1/help-desk/questions/{id}/outcome': { check: employee, row: 'question' },
  'POST /v1/help-desk/uploads': { check: employee },
  'GET /v1/help-desk/questions/{id}/files/{fileId}': { check: employee, row: 'question' },
  'GET /v1/help-desk/today': { check: employee },
};

export const handler = async (event) => {
  if (event?.requestContext) {
    const { refusal } = requireTenant(event); // the company comes from the token only
    if (refusal) return { ...refusal, headers: { ...refusal.headers, 'Cache-Control': 'no-store' } };
  }
  return serve(event, RULES);
};
