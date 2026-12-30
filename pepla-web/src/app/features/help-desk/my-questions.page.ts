import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { HelpDeskAskService, NO_RECORD_LINE, isNoRecord, type MyLine } from '../../core/help-desk-ask.service';
import { AuthService } from '../../core/auth/auth.service';
import { MyRequestsService, type MyRequest } from '../../core/people/my-requests.service';
import { PpButton, PpCard, PpCardAside, PpEmptyState, PpLozenge, PpPageHeader, PpRequestStatus, PpSectionMessage, PpSectionMessageActions, PpSkeleton, PpSkeletonGroup, type IconName, type Status } from '../../ds';
import { lineOf, titleOf } from '../me/request-words';
import { closedDay, longDay } from './question-parts';

type Look = { word: string; status: Status; icon: IconName; line: string };
type Card = { key: string; title: string; sub: string | null; link: string[]; look: Look | null; request?: MyRequest; line: string; open: boolean; at: string };
function lookOf(q: MyLine): Look {
  if (q.state === 'CLOSED') return { ...(q.closed_by === 'hr' ? { word: 'Closed', status: 'neutral' as Status } : { word: 'Sorted', status: 'success' as Status }), icon: 'circle-check', line: `Closed ${closedDay(q.changed_at)}` };
  if (q.state === 'EMPLOYEE') return q.hr_last === 'ask' ? { word: 'Waiting for you', status: 'warning', icon: 'clock', line: `HR asked on ${longDay(q.changed_at)}` } : { word: 'HR replied', status: 'information', icon: 'message-square', line: `Replied ${longDay(q.changed_at)}` };
  return { word: 'With HR', status: 'neutral', icon: 'circle-dashed', line: `Asked on ${longDay(q.asked_at)}` };
}

/** NH-465 (HD-08), practice build: what I asked HR, and the changes I asked for. */
@Component({
  selector: 'app-hd-my-questions',
  imports: [PpButton, PpCard, PpCardAside, PpEmptyState, PpLozenge, PpPageHeader, PpRequestStatus, PpSectionMessage, PpSectionMessageActions, PpSkeleton, PpSkeletonGroup, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="pp-stack pp-gap-300">
      <pp-page-header heading="My questions" description="What you asked HR, and changes you asked for." />
      @if (questions() === 'no-record') { <pp-empty-state [heading]="noRecordLine" /> } @else {
      @for (f of failures(); track f) {
        <pp-section-message tone="danger" heading="Something went wrong"><pp-section-message-actions><button ppButton type="button" (click)="again(f)">Try again</button></pp-section-message-actions></pp-section-message>
      }
      @if (waiting()) { <pp-skeleton-group label="Loading" class="pp-stack pp-gap-150"><pp-skeleton shape="text" /><pp-skeleton shape="text" /></pp-skeleton-group> }
      @if (cards().length) {
        <div class="pp-stack pp-gap-150">
          @for (c of cards(); track c.key) {
            <a ppCard [heading]="c.title" [subheading]="c.sub ?? undefined" [routerLink]="c.link">
              <pp-card-aside>@if (c.look; as l) { <pp-lozenge [status]="l.status" [icon]="l.icon">{{ l.word }}</pp-lozenge> } @else if (c.request) { <pp-request-status [status]="c.request.status" /> }</pp-card-aside>
              <span class="pp-text pp-text--small pp-text--subtle">{{ c.line }}</span>
            </a>
          }
        </div>
      } @else if (!waiting() && !failures().length) { <pp-empty-state heading="No questions yet" /> }
      <a ppButton appearance="primary" size="large" [block]="true" routerLink="/ask-hr/new">Ask HR a question</a>
      }
    </div>
  `,
  styles: '.pp-button { box-sizing: border-box; } :host { overflow-wrap: anywhere; } .pp-stack > *, .pp-text { overflow-wrap: anywhere; min-width: 0; }',
})
export class MyQuestionsPage {
  private readonly api = inject(HelpDeskAskService);
  private readonly changes = inject(MyRequestsService);
  private readonly mayAsk = inject(AuthService).isEmployee();
  protected readonly questions = signal<MyLine[] | null | 'failed' | 'no-record'>(null);
  protected readonly noRecordLine = NO_RECORD_LINE;
  private readonly requests = signal<MyRequest[] | null | 'failed'>(this.mayAsk ? null : []);
  protected readonly waiting = computed(() => this.questions() === null || this.requests() === null);
  protected readonly failures = computed(() => [...(this.questions() === 'failed' ? ['questions' as const] : []), ...(this.requests() === 'failed' ? ['requests' as const] : [])]);
  protected readonly cards = computed<Card[]>(() => {
    const [q, r] = [this.questions(), this.requests()];
    const mine = (Array.isArray(q) ? q : []).map((x): Card => { const look = lookOf(x); return { key: `q ${x.id}`, title: x.title || 'My questions', sub: x.topic, link: ['/ask-hr/questions', x.id], look, line: look.line, open: x.state !== 'CLOSED', at: x.changed_at ?? '' }; });
    const asked = (Array.isArray(r) ? r : []).filter((x) => x.status !== 'cancelled').map((x): Card => {
      const waits = x.status === 'waiting';
      const line = waits ? `Asked on ${longDay(x.created_at)}` : x.status === 'declined' ? (x.reason ? `Reason: ${x.reason}` : '') : lineOf(x) ?? '';
      return { key: `r ${x.request_id}`, title: titleOf(x.request_type), sub: 'Change to my details', link: ['/me/requests', x.request_id], look: waits ? { word: 'With HR', status: 'neutral', icon: 'circle-dashed', line } : null, request: x, line, open: waits, at: (waits ? x.created_at : x.decided_at) ?? '' };
    });
    return [...mine, ...asked].sort((a, b) => Number(b.open) - Number(a.open) || (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  });

  constructor() { void this.load(); if (this.mayAsk) void this.loadChanges(); }
  protected again(what: 'questions' | 'requests') { void (what === 'questions' ? this.load() : this.loadChanges()); }
  private async load() { this.questions.set(null); try { this.questions.set((await this.api.questions()).questions); } catch (e) { this.questions.set(isNoRecord(e) ? 'no-record' : 'failed'); } }
  private async loadChanges() { this.requests.set(null); try { this.requests.set(await this.changes.list()); } catch { this.requests.set('failed'); } }
}
