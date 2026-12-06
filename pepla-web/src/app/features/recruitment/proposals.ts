import { Injectable, inject } from '@angular/core';
import { AuthService } from '../../core/auth/auth.service';
import { environment } from '../../../environments/environment';
import { STAGE } from './candidate-list';
import { HireApi } from './hire-api';
import { REASONS } from './not-hired-dialog';
import { dayOf, money } from './offer-words';

/** REC-UI-05 step B words (spec section 4; U-20 to U-23 taken 6 Dec). */
export const PROPOSAL_WORDS = {
  approved: 'Approved', expired: 'Expired', notThrough: 'Did not go through',
  approvedBy: (name: string) => `Approved by ${name}.`,
  nothingChanged: 'It did not go through. Nothing was changed.',
  mayNotHaveFinished: (name: string) => `This may not have finished. Check ${name}'s record before you try again.`,
  ownCard: 'You asked for this. Another Recruiter must approve it.',
} as const;

const TYPES = ['MOVE_STAGE', 'NOT_HIRED', 'DRAFT_OFFER', 'ADD_CANDIDATE'] as const;
type Kind = (typeof TYPES)[number];
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null);

export interface ProposalView { id: string; createdAt: string; title: string; name: string; facts: Array<[string, string]>; mine: boolean; roleId: string | null; }
export type ProposalOutcome = 'approved' | 'refused' | 'expired' | 'unknown';

/** One item of GET /agent/v1/actions, when it is an open Batsi proposal of the four Recruitment types (rule 1). */
export function proposalOf(item: unknown): ProposalView | null {
  if (!isObj(item) || typeof item['action_id'] !== 'string' || !TYPES.includes(item['type'] as Kind)) return null;
  if (item['status'] !== 'PENDING_APPROVAL' || !isObj(item['source']) || item['source']['kind'] !== 'BATSI') return null;
  const p = isObj(item['params']) ? item['params'] : {};
  const type = item['type'] as Kind;
  const facts: Array<[string, string]> = [];
  const add = (k: string, v: string | null) => { if (v !== null) facts.push([k, v]); };
  let name = str(item['candidate_name']) ?? '';
  let title = '';
  let roleId: string | null = null;
  if (type === 'MOVE_STAGE') {
    const stage = STAGE[String(p['to'])] ?? null;
    title = `Move ${name} to ${stage ?? ''}`.trim();
    add('Stage', stage); add('Reason', str(p['reason']));
  } else if (type === 'NOT_HIRED') {
    title = `${name} not hired`;
    add('Reason', REASONS.find(([k]) => k === p['reason'])?.[1] ?? null); add('Note', str(p['note']));
  } else if (type === 'DRAFT_OFFER') {
    title = `Draft offer for ${name}`;
    if (typeof p['salary'] === 'number' && str(p['currency'])) add('Salary', `${p['currency']} ${money(p['salary'])}`);
    add('Start date', str(p['start_date']) ? dayOf(p['start_date'] as string) : null);
    add('Offer expires', str(p['expiry_date']) ? dayOf(p['expiry_date'] as string) : null);
    add('Benefits', str(p['benefits']));
  } else {
    name = [str(p['first_name']), str(p['last_name'])].filter(Boolean).join(' ');
    title = `Add ${name} as a candidate`;
    add('First name', str(p['first_name'])); add('Last name', str(p['last_name'])); add('Email address', str(p['email']));
    roleId = str(p['role_id']);
    add('Phone', str(p['phone'])); add('Source', str(p['source']));
  }
  return { id: item['action_id'], createdAt: typeof item['created_at'] === 'string' ? item['created_at'] : '', title, name, facts, mine: item['proposed_by_me'] === true, roleId };
}

/** The agent API's proposal calls (REC-10 rule 9). No company, no Idempotency-Key (D-RUI-05B.3). */
@Injectable({ providedIn: 'root' })
export class ProposalsApi {
  private readonly auth = inject(AuthService);
  private readonly hire = inject(HireApi);

  private async call(method: 'GET' | 'POST', path: string): Promise<{ status: number; body: unknown } | null> {
    try {
      const token = await this.auth.idToken();
      const res = await fetch(`${environment.agentApiUrl}/agent/v1/actions${path}`, { method, headers: { Authorization: `Bearer ${token}` } });
      let json: unknown = null;
      try { json = await res.json(); } catch { /* no body */ }
      return { status: res.status, body: json };
    } catch {
      return null;
    }
  }

  /** The open Batsi proposals, or null when the read fails. The role of an add is read by id; none found leaves the line out. */
  async list(withRoles = true): Promise<ProposalView[] | null> {
    const r = await this.call('GET', '');
    if (r?.status !== 200 || !isObj(r.body) || !Array.isArray(r.body['items'])) return null;
    const list = (r.body['items'] as unknown[]).map(proposalOf).filter((p): p is ProposalView => !!p);
    if (withRoles) await Promise.all(list.filter((p) => p.roleId).map(async (p) => {
      const role = await this.hire.call<{ job_title?: string }>('GET', `/v1/roles/${encodeURIComponent(p.roleId!)}`);
      const title = role?.status === 200 ? str(role.body?.job_title) : null;
      if (title) {
        const at = p.facts.findIndex(([k]) => k === 'Email address');
        p.facts.splice(at + 1, 0, ['Role', title]);
      }
    }));
    return list;
  }

  async decide(id: string, action: 'approve' | 'reject'): Promise<ProposalOutcome | 'declined'> {
    const r = await this.call('POST', `/${encodeURIComponent(id)}/${action}`);
    if (!r || r.status >= 500) return 'unknown';
    const b = isObj(r.body) ? r.body : {};
    if (r.status === 200) {
      if (action === 'reject') return 'declined';
      if (b['run_status'] === 'RAN') return 'approved';
      if (b['run_status'] === 'REFUSED') return 'refused';
      return 'unknown';
    }
    if (r.status === 409 && b['status'] === 'EXPIRED') return 'expired';
    return 'refused';
  }
}
