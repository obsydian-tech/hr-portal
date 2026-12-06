/**
 * ASK-REC-02 step B (NH-303): the four Recruitment propose tools, written once. Both Ask Batsi assistants (nalekoAiChat and
 * talentFlowAiChat) offer exactly these definitions, so the two cannot drift. A propose tool only writes a waiting proposal
 * (shared/proposals.mjs); a different Recruiter approves it on the app's approve screen and nothing changes before that.
 */
export const PROPOSE_TOOL_DEFINITIONS = [
  {
    name: 'propose_move_stage',
    description: 'Propose moving one candidate one step along the stages (Applied, Screening, Interview, Offer), forward or back. This only writes a proposal: nothing changes until a different Recruiter approves it.',
    input_schema: {
      type: 'object',
      properties: {
        candidate_id: { type: 'string', description: 'The candidate id from list_candidates' },
        to: { type: 'string', enum: ['APPLIED', 'SCREENING', 'INTERVIEW', 'OFFER'] },
        reason: { type: 'string', description: 'Why, in one or two sentences' },
      },
      required: ['candidate_id', 'to', 'reason'],
    },
  },
  {
    name: 'propose_not_hired',
    description: 'Propose recording a Not hired decision for one candidate, with a reason. This only writes a proposal: nothing changes until a different Recruiter approves it, and a second person still confirms the decision on screen if the company\'s rules ask for it.',
    input_schema: {
      type: 'object',
      properties: {
        candidate_id: { type: 'string', description: 'The candidate id from list_candidates' },
        reason: { type: 'string', enum: ['NOT_RIGHT_SKILLS', 'NOT_RIGHT_EXPERIENCE', 'CHOSE_ANOTHER', 'WITHDREW', 'SALARY_MISMATCH', 'DID_NOT_ATTEND', 'ROLE_CLOSED', 'OTHER'] },
        note: { type: 'string', description: 'An optional note, at most 1000 characters' },
      },
      required: ['candidate_id', 'reason'],
    },
  },
  {
    name: 'propose_draft_offer',
    description: 'Propose drafting an offer for one candidate who is in the Offer stage. This only writes a proposal: when a different Recruiter approves it, a draft offer is made. Nothing is sent to the candidate.',
    input_schema: {
      type: 'object',
      properties: {
        candidate_id: { type: 'string', description: 'The candidate id from list_candidates' },
        salary: { type: 'number', description: 'Yearly salary as a number' },
        currency: { type: 'string', description: 'Three capital letters, for example ZAR' },
        start_date: { type: 'string', description: 'YYYY-MM-DD, in the future' },
        expiry_date: { type: 'string', description: 'YYYY-MM-DD, in the future and not after the start date' },
        benefits: { type: 'string' },
      },
      required: ['candidate_id', 'salary', 'start_date', 'expiry_date'],
    },
  },
  {
    name: 'propose_add_candidate',
    description: 'Propose adding a new candidate to an open role, who starts in Applied. This only writes a proposal: nothing is added until a different Recruiter approves it.',
    input_schema: {
      type: 'object',
      properties: {
        first_name: { type: 'string' },
        last_name: { type: 'string' },
        email: { type: 'string' },
        role_id: { type: 'string', description: 'The role id from list_roles' },
        phone: { type: 'string' },
        source: { type: 'string' },
      },
      required: ['first_name', 'last_name', 'email', 'role_id'],
    },
  },
];
