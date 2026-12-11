import { Injectable, computed, inject } from '@angular/core';
import { AuthService } from '../../core/auth/auth.service';
import { ModulesService } from '../../core/modules.service';
import { allowed } from '../../core/nav';
import { HIRE_ACCESS } from '../../core/recruitment-nav';
import { PERM, rolesOf } from '../../core/roles';
import { STAGE } from './candidate-list';
import { asTime } from './settings/settings-base';
import { HireApi } from './hire-api';

/**
 * Batsi's flags (REC-UI-05 step A): one per rule tile of `GET /v1/intelligence/tiles`, for the 11 rules that have an approved title.
 * The title is the server's, never written here. A summary tile, a rule with no approved title and a retired rule are never shown.
 */
export const FLAG_RULES: ReadonlySet<string> = new Set([
  'RULE-SLA-002', 'RULE-SLA-001', 'RULE-FEEDBACK-001', 'RULE-MISSED-001', 'RULE-PANEL-001', 'RULE-STRONGNO-001', 'RULE-DECISION-001',
  'RULE-APPROVAL-001', 'RULE-OFFER-001', 'RULE-QUIET-001', 'RULE-QUIETSTRONG-001',
]);
const STAGE_TIME: ReadonlySet<string> = new Set(['RULE-SLA-001', 'RULE-SLA-002']);
const QUIET: ReadonlySet<string> = new Set(['RULE-QUIET-001', 'RULE-QUIETSTRONG-001']);

/** The kit's words for this card (DS 6f59033 Dashboard, Why this flag, Proposals waiting; Iggie's 28 Nov words). */
export const FLAG_WORDS = {
  noticed: 'Batsi noticed',
  why: 'Why Batsi flagged this',
  openCandidate: 'Open candidate',
  openOffer: 'Open offer',
  rule: 'Rule', saw: 'What it saw', settings: 'Settings version', limits: 'Time limits',
  close: 'Close',
  waiting: 'Waiting for you',
  suggested: 'Suggested by Batsi',
  note: 'Batsi changes nothing until you approve.',
  notFound: 'This candidate could not be found.',
  more: 'More actions', acknowledge: 'Acknowledge', snooze: 'Snooze', dismiss: 'Dismiss',
} as const;
/** NH-347: what each More actions item does (rule 3). */
export type FlagAction = 'acknowledge' | 'snooze' | 'dismiss';

export interface Flag {
  id: string;
  ruleId: string;
  title: string;
  candidateId: string;
  /** The row's meta line (rule 3). */
  meta: string;
  /** "What it saw" (rule 4), or null when the rule has no approved sentence or the number is missing. */
  saw: string | null;
  version: number | null;
  /** REC-UI-05.2: true when the tile carries facts (time rules only); then the rows below replace Rule = title and Settings version. */
  facts: boolean;
  whyRule: string | null;
  overdue: string | null;
  limitVersion: number | null;
  /** NH-345: the live offer the flag is about (Open offer), or null. */
  offerId: string | null;
  /** NH-345: the row's due words (rule 7), or null. */
  due: Due | null;
}
export interface Due { words: string; tone: 'danger' | 'warning'; icon: 'clock-alert' | 'clock'; }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);

/** A stage code as a label; an unknown value has none. Old snapshots send "Interview", so it is upper-cased first. */
export const stageLabel = (v: unknown): string | null => (typeof v === 'string' ? STAGE[v.trim().toUpperCase()] ?? null : null);

function numberSeen(why: Record<string, unknown> | null, signal: string): number | null {
  const seen = why && Array.isArray(why['signals_seen']) ? why['signals_seen'] : [];
  for (const s of seen) if (isObj(s) && s['signal'] === signal && typeof s['value'] === 'number' && Number.isFinite(s['value'])) return s['value'];
  return null;
}
const join = (...parts: Array<string | null>) => parts.filter((p): p is string => !!p).join(' · ');
const whole = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null);
const inStage = (n: number) => `${n} ${n === 1 ? 'day' : 'days'} in stage`;
const DAY = 86_400_000;
const sast = (ms: number) => { const d = new Date(ms + 2 * 3_600_000); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()); };
function overdueWords(v: unknown, now: number): string | null {
  const due = typeof v === 'string' ? Date.parse(v) : NaN;
  if (!Number.isFinite(due) || due > now) return null;
  const n = Math.round((sast(now) - sast(due)) / DAY);
  return n >= 1 ? `Overdue by ${n} ${n === 1 ? 'day' : 'days'}` : 'Overdue';
}

const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;
const timeOf = (v: unknown) => (typeof v === 'string' ? Date.parse(v) : NaN);
/** NH-345 rule 7: the row's due words from the rule's own due time. */
function dueOf(ruleId: string, t: Record<string, unknown>, why: Record<string, unknown> | null, now: number): Due | null {
  const late = (n: number): Due => ({ words: n >= 1 ? `Overdue by ${days(n)}` : 'Overdue', tone: 'danger', icon: 'clock-alert' });
  if (ruleId === 'RULE-SLA-001' || ruleId === 'RULE-SLA-002') {
    const f = why && isObj(why['facts']) ? why['facts'] : null;
    const due = f ? timeOf(f['dueAt']) : NaN;
    if (!Number.isFinite(due)) return null;
    if (ruleId === 'RULE-SLA-001') return due > now ? null : late(Math.round((sast(now) - sast(due)) / DAY));
    if (due <= now) return null;
    const n = Math.round((sast(due) - sast(now)) / DAY);
    return { words: n >= 1 ? `Due in ${days(n)}` : 'Due today', tone: 'warning', icon: 'clock' };
  }
  if (ruleId === 'RULE-FEEDBACK-001') {
    const due = timeOf(t['dueAt']);
    if (!Number.isFinite(due) || due > now) return null;
    const n = Math.round((sast(now) - sast(due)) / DAY);
    return n >= 1 ? late(n) : { words: 'Due today', tone: 'warning', icon: 'clock' };
  }
  return null;
}

/** One rule tile as a flag, or null when it is not one this card shows. `approver`: the person holds the Approve offers tick. */
export function flagOf(t: unknown, now = Date.now(), approver = false): Flag | null {
  if (!isObj(t) || t['mode'] !== 'per-entity') return null;
  const ruleId = str(t['ruleId']);
  const id = str(t['id']);
  const title = str(t['title']);
  const candidateId = str(t['entityId']);
  if (!ruleId || !FLAG_RULES.has(ruleId) || !id || !title || !candidateId) return null;
  const name = str(t['entityName']);
  const stage = stageLabel(t['currentStage']);
  const why = isObj(t['why']) ? t['why'] : null;
  const version = why && typeof why['rule_version'] === 'number' && Number.isFinite(why['rule_version']) ? why['rule_version'] : null;
  let meta = join(name, stage);
  let saw: string | null = null;
  let facts = false, whyRule: string | null = null, overdue: string | null = null, limitVersion: number | null = null;
  if (STAGE_TIME.has(ruleId)) {
    const f = why && isObj(why['facts']) ? why['facts'] : null;
    const n = f ? whole(f['daysInStage']) : null;
    if (n !== null) { meta = join(name, inStage(n)); saw = join(name, stage, inStage(n)); }
    if (f) {
      const fs = stageLabel(f['stage']);
      const h = typeof f['limitHours'] === 'number' && Number.isInteger(f['limitHours']) && f['limitHours'] > 0 ? f['limitHours'] : null;
      whyRule = fs && h ? (ruleId === 'RULE-SLA-001' ? `${fs} time limit: ${asTime(h)}` : `Flagged at three quarters of the ${fs} time limit (${asTime(h)})`) : null;
      limitVersion = typeof f['limitVersion'] === 'number' && Number.isFinite(f['limitVersion']) ? f['limitVersion'] : null;
      overdue = ruleId === 'RULE-SLA-001' && saw ? overdueWords(f['dueAt'], now) : null;
      facts = n !== null || whyRule !== null || limitVersion !== null || overdue !== null;
    }
  } else if (QUIET.has(ruleId)) {
    const n = numberSeen(why, 'DAYS_SINCE_HEARD_FROM');
    if (n !== null) { meta = join(stage, `No contact for ${n} days`); saw = join(name, stage, `No contact for ${n} days`); }
  }
  // NH-347 rule 1: the two offer flags' What it saw, a whole number of 1 or more only.
  if (ruleId === 'RULE-OFFER-001' || ruleId === 'RULE-APPROVAL-001') {
    const n = numberSeen(why, ruleId === 'RULE-OFFER-001' ? 'OFFER_DAYS_TO_EXPIRY' : 'APPROVAL_STEP_AGE');
    if (n !== null && Number.isInteger(n) && n >= 1) saw = join(name, 'Offer', ruleId === 'RULE-OFFER-001' ? `Offer ends in ${days(n)}` : `Waiting for approval for ${days(n)}`);
  }
  const o = isObj(t['offer']) ? t['offer'] : null;
  const offerId = (ruleId === 'RULE-APPROVAL-001' || ruleId === 'RULE-OFFER-001') && o ? str(o['id']) : null;
  if (ruleId === 'RULE-APPROVAL-001' && offerId && o) {
    const n = numberSeen(why, 'APPROVAL_STEP_AGE');
    const by = str(o['requestedBy']);
    meta = join(approver && o['draftedByMe'] === false && name ? `Approve offer: ${name}` : name, by ? `Requested by ${by}` : null, n !== null && n >= 1 ? `Waiting ${days(n)}` : null);
  }
  return { id, ruleId, title, candidateId, meta, saw, version, facts, whyRule, overdue, limitVersion, offerId, due: dueOf(ruleId, t, why, now) };
}

/** The flags of a tiles answer, in the server's order; null for no answer, a refusal or a wrong shape. */
export function flagsOf(body: unknown, approver = false): Flag[] | null {
  if (!isObj(body) || !Array.isArray(body['tiles'])) return null;
  const now = Date.now();
  return body['tiles'].map((t) => flagOf(t, now, approver)).filter((f): f is Flag => !!f);
}

/** NH-346 rule 1a: the two vote flags name a voter or give a vote result, so no hiring manager sees them (one cut for every manager page). */
const MANAGER_CUT: ReadonlySet<string> = new Set(['RULE-STRONGNO-001', 'RULE-PANEL-001']);
export function forManager(flags: Flag[]): Flag[] {
  return flags.filter((f) => !MANAGER_CUT.has(f.ruleId));
}

/** True for a Recruiter of a company with Recruitment on: the people this card is for (rule 9). */
export function hireAllowed() {
  const auth = inject(AuthService);
  const modules = inject(ModulesService);
  return computed(() => {
    const user = auth.user();
    if (!user) return false;
    const { roles, perms } = rolesOf(user.groups);
    return allowed(HIRE_ACCESS, { roles, perms, modules: modules.modules() });
  });
}

/** The reads of this card. Nothing is kept here: every page reads again, so nothing outlives a sign-out. */
@Injectable({ providedIn: 'root' })
export class FlagsApi {
  private readonly api = inject(HireApi);
  private readonly auth = inject(AuthService);

  /** The caller's own flags (no query: the server takes the company and the person from the sign-in). */
  async flags(manager = false): Promise<Flag[] | null> {
    const r = await this.api.call('GET', '/v1/intelligence/tiles');
    const user = this.auth.user();
    // A hiring manager's pages: meta as for a person without the Approve offers tick (D-346.4), vote flags cut (rule 1a).
    const approver = !manager && !!user && rolesOf(user.groups).perms.includes(PERM.approveOffers);
    const flags = r?.status === 200 ? flagsOf(r.body, approver) : null;
    return flags && manager ? forManager(flags) : flags;
  }

  /** NH-347: one More actions pick. True on 200 only. */
  async act(id: string, action: FlagAction): Promise<boolean> {
    const r = await this.api.call('POST', `/v1/intelligence/tiles/${encodeURIComponent(id)}/${action}`, action === 'snooze' ? { hours: 24 } : undefined);
    return r?.status === 200;
  }
}
