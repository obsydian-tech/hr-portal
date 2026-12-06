/**
 * ASK-REC-02 step A rule 7 (NH-303): the Recruitment views of an answer. Pure functions over
 * this turn's own tool results. Every word is copied from a Recruitment screen; each table names the file it copies.
 */
import { showRecordsTool, showChecker, assembleBlocks } from '../shared/answer-text.mjs';
import { SCREEN, SUMMARY } from './recruitment-reads.mjs';
import { writtenDate } from '../shared/due-date.mjs';

// Copied from pepla-web/src/app/features/recruitment/hire-format.ts (shortDate: the SAST day as "21 Nov 2026").
const shortDate = (iso) => { const t = Date.parse(iso ?? ''); return Number.isFinite(t) ? writtenDate(new Date(t + 2 * 3_600_000).toISOString().slice(0, 10)) : ''; };
const dayOf = (d) => (typeof d === 'string' ? writtenDate(d) : '');

export const VIEWS = ['candidates', 'roles', 'offers', 'interviews', 'flags'];
export const SHOW_RECORDS_TOOL = showRecordsTool(VIEWS);
export const checkShow = showChecker(VIEWS);

// Copied from pepla-web/src/app/features/recruitment/candidate-list.ts (STAGE, the table headers and stageTime()).
const STAGE = { APPLIED: 'Applied', SCREENING: 'Screening', INTERVIEW: 'Interview', OFFER: 'Offer', HIRED: 'Hired', NOT_HIRED: 'Not hired' };
const CANDIDATE_HEADERS = ['Candidate', 'Stage', 'Stage time', 'Applied'];
// Copied from pepla-web/src/app/features/recruitment/roles.page.ts (the table headers, without "Hiring manager", F-4).
const ROLE_HEADERS = ['Role', 'Candidates', 'Opened'];
// Copied from pepla-web/src/app/features/recruitment/offers.page.ts (the table headers) and offer-words.ts (OFFER_WORD).
const OFFER_HEADERS = ['Candidate', 'Role', 'State', 'Expires'];
const OFFER_WORD = { DRAFT: 'Draft', WAITING_APPROVAL: 'Waiting for approval', APPROVED: 'Approved', SENT: 'Sent', ACCEPTED: 'Accepted', DECLINED: 'Declined', EXPIRED: 'Expired', WITHDRAWN: 'Withdrawn' };
// Copied from pepla-web/src/app/features/recruitment/interviews/interview-words.ts (INTERVIEW_WORDS.types, .status, .summary.outOf).
const TYPES = { PHONE_SCREEN: 'Phone screen', TECHNICAL: 'Technical', BEHAVIORAL: 'Behavioral', CULTURE_FIT: 'Culture fit', FINAL: 'Final' };
const STATUS = { COMPLETED: 'Done', CANCELLED: 'Cancelled', DID_NOT_HAPPEN: 'Did not happen' };
const OUT_OF = 'out of 5';

const DAY = 86_400_000;
const sast = (ms) => { const d = new Date(ms + 2 * 3_600_000); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()); };
const days = (n) => `${n} day${n === 1 ? '' : 's'}`;
function stageTime(r, now = Date.now()) {
  if (!r.due_at || !r.sla_status) return '';
  const n = Math.round((sast(Date.parse(r.due_at)) - sast(now)) / DAY);
  if (r.sla_status === 'OVERDUE') return -n >= 1 ? `Overdue by ${days(-n)}` : 'Overdue';
  if (r.sla_status === 'DUE_SOON') return n >= 1 ? `Due in ${days(n)}` : 'Due today';
  return n >= 1 ? `On track, ${days(n)} left` : 'On track';
}

const ok = (calls, name) => calls.filter((c) => c.toolName === name && !c.isError && !c.result?.error_code);
const last = (a) => a[a.length - 1];
const table = (headers, rows) => ({
  kind: 'table',
  columns: headers.map((label, n) => ({ key: `c${n}`, label })),
  rows: rows.map((cells) => ({ cells: Object.fromEntries(cells.map((v, n) => [`c${n}`, String(v ?? '')])) })),
});

export function recordBlocks(toolCallsMade, show) {
  if (!show) return [];
  const calls = toolCallsMade ?? [];
  const limit = show.limit ?? 25;
  switch (show.view) {
    case 'candidates': {
      const r = last(ok(calls, 'list_candidates'))?.result;
      const list = (r?.candidates ?? []).slice(0, limit);
      return list.length ? [table(CANDIDATE_HEADERS, list.map((c) => [c.name, STAGE[c.stage] ?? '', stageTime(c), c.applied_at ? shortDate(c.applied_at) : '']))] : [];
    }
    case 'roles': {
      const r = last(ok(calls, 'list_roles'))?.result;
      const list = (r?.roles ?? []).slice(0, limit);
      return list.length ? [table(ROLE_HEADERS, list.map((x) => [x.job_title, x.candidate_count ?? 0, x.opened_at ? shortDate(x.opened_at) : '']))] : [];
    }
    case 'offers': {
      const r = last(ok(calls, 'list_offers'))?.result;
      const list = (r?.offers ?? []).slice(0, limit);
      return list.length ? [table(OFFER_HEADERS, list.map((o) => [o.candidate_name ?? '', o.role_title ?? '', OFFER_WORD[o.state] ?? '', o.expires_at ? dayOf(o.expires_at) : '']))] : [];
    }
    case 'interviews': {
      const r = last(ok(calls, 'candidate_interviews'))?.result;
      const items = (r?.interviews ?? []).map((iv) => ({
        label: TYPES[iv.type] ?? '',
        value: iv.vote_count >= 2 && typeof iv.overall === 'number' ? `${iv.overall.toFixed(1)} ${OUT_OF}` : STATUS[iv.status] ?? '',
      })).filter((i) => i.label && i.value);
      return items.length ? [{ kind: 'facts', items }] : [];
    }
    case 'flags': {
      const r = last(ok(calls, 'list_flags'))?.result;
      const items = (r?.[SCREEN] ?? []).filter(Boolean).slice(0, limit);
      return items.length ? [{ kind: 'list', ordered: false, items }] : [];
    }
    default: return [];
  }
}

/** Step B (rule 9): each notes summary of this turn as its own text block, exactly as the button answers it. The chat model never saw it. */
export const summaryBlocks = (toolCallsMade) => (toolCallsMade ?? [])
  .filter((c) => c.toolName === 'summarise_interview_notes' && !c.isError && typeof c.result?.[SUMMARY] === 'string')
  .map((c) => ({ kind: 'text', text: c.result[SUMMARY] }));

export const answerBlocks = (text, toolCallsMade, show) => assembleBlocks(text, [...recordBlocks(toolCallsMade, show), ...summaryBlocks(toolCallsMade)]);
