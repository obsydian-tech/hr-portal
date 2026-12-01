import { Injectable, computed, inject } from '@angular/core';
import { AuthService } from '../../core/auth/auth.service';
import { ModulesService } from '../../core/modules.service';
import { allowed } from '../../core/nav';
import { HIRE_ACCESS } from '../../core/recruitment-nav';
import { rolesOf } from '../../core/roles';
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
  rule: 'Rule', saw: 'What it saw', settings: 'Settings version', limits: 'Time limits',
  close: 'Close',
  waiting: 'Waiting for you',
  suggested: 'Suggested by Batsi',
  note: 'Batsi changes nothing until you approve.',
  notFound: 'This candidate could not be found.',
} as const;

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
}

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

/** One rule tile as a flag, or null when it is not one this card shows. */
export function flagOf(t: unknown, now = Date.now()): Flag | null {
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
  return { id, ruleId, title, candidateId, meta, saw, version, facts, whyRule, overdue, limitVersion };
}

/** The flags of a tiles answer, in the server's order; null for no answer, a refusal or a wrong shape. */
export function flagsOf(body: unknown): Flag[] | null {
  if (!isObj(body) || !Array.isArray(body['tiles'])) return null;
  return body['tiles'].map((t) => flagOf(t)).filter((f): f is Flag => !!f);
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

  /** The caller's own flags (no query: the server takes the company and the person from the sign-in). */
  async flags(): Promise<Flag[] | null> {
    const r = await this.api.call('GET', '/v1/intelligence/tiles');
    return r?.status === 200 ? flagsOf(r.body) : null;
  }
}
