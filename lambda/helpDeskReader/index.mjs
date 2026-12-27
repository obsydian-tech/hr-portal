/** NH-458 (HD-01): checks one uploaded file (1 call). Who may call what is in shared/help-desk/access.mjs; each call answers NOT_READY until its card is built. */
import { requireTenant } from '../shared/tenant.mjs';
import { maker, serve } from '../shared/help-desk/access.mjs';

const RULES = {
  'POST /v1/help-desk/uploads/{id}/check': { check: maker, row: 'upload' },
};

export const handler = async (event) => {
  if (event?.requestContext) {
    const { refusal } = requireTenant(event); // the company comes from the token only
    if (refusal) return { ...refusal, headers: { ...refusal.headers, 'Cache-Control': 'no-store' } };
  }
  return serve(event, RULES);
};
