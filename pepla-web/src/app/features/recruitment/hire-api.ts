import { Injectable, inject } from '@angular/core';
import { AuthService } from '../../core/auth/auth.service';
import { environment } from '../../../environments/environment';
import type { components } from '../../core/api/openapi';

/** The answer of a call. A dropped connection is `null`, so a page can tell "no answer" from "an error answer". */
export interface HireResponse<T = unknown> { status: number; body: T; }

/** A role, as `api/openapi.yaml` describes it (REC-14). The Roles list may still send the manager's name (follow-up F-3). */
export type HireRole = components['schemas']['Role'] & { hiring_manager_name?: string };

/** What the Open a role page offers and the board reads, from one answer (REC-14). */
export type RoleOptions = components['schemas']['RoleOptions'];

/** Who a pending Not hired answer waits on: a named hiring manager, or any HR person (`hr`). */
export interface HirePending { awaiting?: { name?: string; hr?: boolean }; }

export interface HireCandidate {
  id: string;
  name: string;
  stage: string;
  stage_entered_at?: string;
  due_at?: string;
  sla_status?: string;
  source?: string;
  interviews_done?: number | null;
  interviews_required?: number | null;
  /** NH-298: true when the live offer is sent (Recruiters only). */
  offer_sent?: boolean | null;
  offer_state?: string;
  pending?: HirePending;
  /** REC-UI-01.6: who a waiting Not hired decision waits on, as the list sends it (null when nothing waits). */
  not_hired_pending?: components['schemas']['CandidateRow']['not_hired_pending'];
}

/** One row of a candidate's history, as `api/openapi.yaml` describes it (REC-15 step D). */
export type CandidateEventRow = NonNullable<components['schemas']['CandidateEvents']['events']>[number];

/** The most history reads for one candidate: the server pages oldest first (REC-UI-02 step 4, D-RUI-02.25). */
export const MAX_HISTORY_READS = 10;

/** A candidate's interviews, as `api/openapi.yaml` describes them (INT-UI-01). */
export type InterviewListAnswer = components['schemas']['InterviewList'];

export interface HireCounts { all: number; mine: number; overdue: number; due_soon: number; not_hired: number; }

export interface OldSystemRow { candidate_id: string; name: string; role_title: string; rejected_at: string; }

const isList = (v: unknown, keys: string[]): boolean =>
  Array.isArray(v) && v.every((x) => !!x && typeof x === 'object' && keys.every((k) => typeof (x as Record<string, unknown>)[k] === (k === 'order' ? 'number' : 'string')));

/** A runtime check that an options answer has the shape of `RoleOptions`; anything else is treated as a failed call (REC-14 rule 21). */
export function isRoleOptions(v: unknown): v is RoleOptions {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return isList(o['departments'], ['id', 'name']) && isList(o['levels'], ['key', 'label', 'order']) && isList(o['criteria'], ['key', 'label'])
    && isList(o['hiring_managers'], ['id', 'name']) && typeof o['screening'] === 'boolean'
    && !!o['panel_size_by_level'] && typeof o['panel_size_by_level'] === 'object' && !Array.isArray(o['panel_size_by_level']);
}

/** The options out of an answer to `GET /v1/roles/options`: `null` for no answer, a refusal, an error or an answer that is not `RoleOptions`. */
export const optionsOf = (r: HireResponse | null): RoleOptions | null => (r?.status === 200 && isRoleOptions(r.body) ? r.body : null);

export const newKey = (): string => crypto.randomUUID();

/** One interview type of the options read (NH-348): `label` is the company's own name, or null (the page's own words). */
export interface InterviewTypeSetting { key: string; label: string | null; default_length_minutes?: number; }
/** The options the server checks a booking against (NH-348, `GET /v1/candidates/{id}/interview-options`). */
export interface InterviewOptions { types: InterviewTypeSetting[]; panel_size: number; guest_allowed: boolean; interview_emails: string; candidate_interview_emails: string; }
/** A person who can sit on a panel, as `GET /v1/panel-members` lists them (S-2): only `id` and `name` are kept. */
export interface PanelPerson { id: string; name: string; }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** The options out of an answer: `null` for no answer, a refusal or a wrong shape (P3); a type without a key is left out. */
export function interviewOptionsOf(r: HireResponse | null): InterviewOptions | null {
  if (r?.status !== 200 || !isObj(r.body)) return null;
  const b = r.body;
  if (!Array.isArray(b['types']) || !Number.isInteger(b['panel_size']) || (b['panel_size'] as number) < 1 || typeof b['guest_allowed'] !== 'boolean'
    || typeof b['interview_emails'] !== 'string' || typeof b['candidate_interview_emails'] !== 'string') return null;
  const types = (b['types'] as unknown[]).filter((t): t is Record<string, unknown> => isObj(t) && typeof t['key'] === 'string' && !!(t['key'] as string).trim())
    .map((t) => ({
      key: t['key'] as string, label: typeof t['label'] === 'string' && t['label'].trim() ? (t['label'] as string) : null,
      ...(typeof t['default_length_minutes'] === 'number' ? { default_length_minutes: t['default_length_minutes'] } : {}),
    }));
  return { types, panel_size: b['panel_size'] as number, guest_allowed: b['guest_allowed'] as boolean, interview_emails: b['interview_emails'] as string, candidate_interview_emails: b['candidate_interview_emails'] as string };
}
/** The people out of a people answer (S-2): `null` for no answer, a refusal or no list; a member without a string id or name is left out. */
export function peopleOf(r: HireResponse | null): PanelPerson[] | null {
  if (r?.status !== 200 || !isObj(r.body) || !Array.isArray(r.body['members'])) return null;
  return (r.body['members'] as unknown[]).filter((m): m is Record<string, unknown> => isObj(m) && typeof m['id'] === 'string' && typeof m['name'] === 'string')
    .map((m) => ({ id: m['id'] as string, name: m['name'] as string }));
}

/** The recruitment calls (REC-UI-01). The company is never sent: the token carries it. */
@Injectable({ providedIn: 'root' })
export class HireApi {
  private readonly auth = inject(AuthService);

  async call<T = unknown>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown, idempotencyKey?: string): Promise<HireResponse<T> | null> {
    try {
      const token = await this.auth.idToken();
      const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
      const res = await fetch(`${environment.talentFlowApiUrl}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
      let json: unknown = null;
      try { json = await res.json(); } catch { /* an answer with no body */ }
      return { status: res.status, body: json as T };
    } catch {
      return null;
    }
  }

  /**
   * A candidate's whole history (`GET /v1/candidates/{id}/events?limit=200`), page after page with the `nextToken` the last page gave,
   * encoded because it is base64 (it holds `+`, `/` and `=`), up to `MAX_HISTORY_READS` reads. `null` when any page fails: nothing
   * is kept from the pages that did load. The rows come back in the order they were read.
   */
  async candidateEvents(id: string): Promise<CandidateEventRow[] | null> {
    const rows: CandidateEventRow[] = [];
    let token: string | undefined;
    for (let read = 0; read < MAX_HISTORY_READS; read++) {
      const query = `limit=200${token ? `&nextToken=${encodeURIComponent(token)}` : ''}`;
      const r = await this.call<components['schemas']['CandidateEvents']>('GET', `/v1/candidates/${encodeURIComponent(id)}/events?${query}`);
      if (r?.status !== 200 || !r.body || !Array.isArray(r.body.events)) return null;
      rows.push(...r.body.events);
      token = typeof r.body.nextToken === 'string' && r.body.nextToken !== '' ? r.body.nextToken : undefined;
      if (!token) break;
    }
    return rows;
  }

  /**
   * INT-UI-07: Batsi's summary of one interview's notes. One POST with the person's token and nothing else (no body, no query, no key, no company).
   * `null` for a dropped connection; any answer is returned as it came, and the caller shows the one failure line for everything but a good 200.
   */
  async notesSummary(interviewId: string): Promise<HireResponse<{ status?: string; summary?: string }> | null> {
    try {
      const token = await this.auth.idToken();
      const res = await fetch(`${environment.agentApiUrl}/agent/v1/talentflow/interviews/${encodeURIComponent(interviewId)}/notes-summary`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
      let json: unknown = null;
      try { json = await res.json(); } catch { /* an answer with no body */ }
      return { status: res.status, body: (json && typeof json === 'object' ? json : {}) as { status?: string; summary?: string } };
    } catch {
      return null;
    }
  }

  /** A candidate's interviews (`GET /v1/candidates/{id}/interviews`): `null` for no answer, a refusal, an error or an answer with no list. Nothing but the id goes in the request. */
  async candidateInterviews(id: string): Promise<InterviewListAnswer | null> {
    const r = await this.call<InterviewListAnswer>('GET', `/v1/candidates/${encodeURIComponent(id)}/interviews`);
    return r?.status === 200 && r.body && Array.isArray(r.body.interviews) ? r.body : null;
  }
}
