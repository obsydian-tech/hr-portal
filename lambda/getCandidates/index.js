/**
 * GET /v1/candidates: the company's candidate list (REC-15), with or without role_id. The query is read in
 * lambda/shared/recruitment-actions/candidate-list.mjs.
 *
 * NH-499: every module is imported at the top on purpose. What loads before the handler runs at full speed; what loads inside the
 * handler runs on this function's small share of a processor and cost the first list after a quiet spell 2 seconds or more.
 */
import { requireRecruiterOrManager, callerId, forbidden } from '../shared/recruitment-access.mjs';
import { requireTenant } from '../shared/tenant.mjs';
import { requireModule } from '../shared/modules.mjs';
import { listCandidates } from '../shared/recruitment-actions/candidate-list.mjs';

function respond(statusCode, body) {
  return {
    statusCode,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type,Authorization',
    },
    body: JSON.stringify(body),
  };
}

export const handler = async (event) => {
  // REC-01: a Recruiter lists every candidate of the company; a manager lists only the candidates they are hiring for;
  // everyone else gets 403. The role answer comes first, before any AWS call.
  const notAllowed = requireRecruiterOrManager(event);
  if (notAllowed) return notAllowed;
  // TEN-03: the company comes from the sign-in only. tenantId in the query string is not read.
  const { tenantId, refusal } = requireTenant(event);
  if (refusal) return refusal;
  // MOD-01: Recruitment must be on for the company (after the company check, before any other AWS call).
  const moduleOff = await requireModule(event, 'recruitment');
  if (moduleOff) return moduleOff;

  const personId = callerId(event);
  if (!personId) return forbidden();
  try {
    return await listCandidates({ tenantId, personId, event }, event.queryStringParameters || {});
  } catch (err) {
    console.error('getCandidates failed', { error: err?.name ?? 'Error' });
    return respond(500, { error: 'Something went wrong' });
  }
};
