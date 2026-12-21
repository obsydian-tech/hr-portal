import { PpInlineMessage } from '../../ds';
import { HttpErrorResponse } from '@angular/common/http';
import { PAUSED, pausedRefusal } from '../../core/paused';
import { CompanyService } from '../../core/company.service';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import {
  PpButton, PpCard, PpModalDialog, PpModalFooter, PpRequestCard, PpDescriptionList, PpField, PpMaskedField, PpPersonHeader, PpRepeatGroup, PpRepeatItem, PpRevealLog, PpSectionCard, PpSectionEdit,
  PpSectionMessage, PpSectionMessageActions, PpSkeleton, PpSkeletonGroup, PpSectionView, PpTextField, PpEmptyState,
  type DlItem, type Reveal,
} from '../../ds';
import { MyDetailsError, MyDetailsService, type MyChanges, type MyDetails } from '../../core/people/my-details.service';
import type { RevealAnswer, ShowField } from '../../core/people/record.service';
import { day, revealText, sign } from '../../core/people/reveal-format';
import { DOCUMENT_TYPES, MyDocumentsService } from '../../core/start/my-documents.service';
import { DOCUMENT_INFO, STATE_WORDS } from '../start/document-types';
import { MyRequestsService, type MyRequest } from '../../core/people/my-requests.service';
import { W, lineOf, onMyDetails, titleOf } from './request-words';

const NOT_HELD = 'Not on the record yet';
const NOT_FOUND = "We can't find your record. Ask your HR team.";
const sastToday = () => new Date(Date.now() + 2 * 3600 * 1000).toISOString().slice(0, 10);

type ContactDraft = { name: string; relationship: string; phone: string };
type ContactFields = { phone: string; personal_email: string; address: string };

/** A Show on the employee's own record: the call goes to their own route and the answer is shown in the same words as HR's record. */
class MyRevealLog extends PpRevealLog {
  constructor(private readonly svc: MyDetailsService) { super(); }
  override async log(r: Reveal): Promise<string> {
    const ref = r.ref as { field: ShowField; currency: string | null };
    const a: RevealAnswer = await this.svc.reveal(ref.field);
    return revealText({ ...a, field: ref.field }, ref.currency);
  }
}

/** NH-372: My details. An employee's own record on one page, with their own contact details and emergency contacts open to change. */
@Component({
  selector: 'app-my-details',
  imports: [
    PpInlineMessage, PpButton, PpCard, PpDescriptionList, PpEmptyState, PpField, PpMaskedField, PpPersonHeader, PpRepeatGroup, PpRepeatItem, PpSectionCard, PpSectionEdit, PpSectionMessage,
    PpSectionMessageActions, PpSectionView, PpSkeleton, PpSkeletonGroup, PpTextField, PpRequestCard, PpModalDialog, PpModalFooter, RouterLink,
  ],
  providers: [{ provide: PpRevealLog, useFactory: () => new MyRevealLog(inject(MyDetailsService)) }],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="pp-stack pp-gap-300">
      @if (paused()) { <pp-inline-message tone="warning">{{ pausedLine }}</pp-inline-message> }
      @switch (state()) {
        @case ('loading') {
          <pp-skeleton-group label="Loading your details" class="pp-stack pp-gap-200">
            <pp-skeleton shape="avatar" /><pp-skeleton shape="heading" width="40%" /><pp-skeleton shape="text" width="60%" /><pp-skeleton shape="card" />
          </pp-skeleton-group>
        }
        @case ('not-found') { <pp-empty-state [heading]="notFound" /> }
        @case ('failed') {
          <pp-section-message tone="danger" heading="Your details could not be loaded.">
            <pp-section-message-actions><button ppButton type="button" (click)="load()">Try again</button></pp-section-message-actions>
          </pp-section-message>
        }
        @default {
          @if (d(); as r) {
            <pp-person-header [name]="name()" [role]="role()" [facts]="[]" />
            @if (saved()) { <p class="pp-text pp-text--small" role="status">Saved</p> }
            @for (q of shown(); track q.request_id) {
              <pp-request-card [compact]="true" [title]="titleOf(q.request_type)" [status]="q.status" [line]="lineOf(q)" [reason]="q.reason ?? undefined"
                [actions]="q.status === 'waiting' && !paused() ? [w.view, w.cancel] : [w.view]" (action)="act(q, $event, rc)" #rc />
            }
            <pp-modal-dialog [open]="!!asking()" [heading]="w.cancelAsk" (closed)="keep()">
              <pp-modal-footer>
                <button ppButton type="button" (click)="keep()">{{ w.keep }}</button>
                <button ppButton appearance="primary" type="button" (click)="cancelIt()">{{ w.cancel }}</button>
              </pp-modal-footer>
            </pp-modal-dialog>
            <div class="pp-columns pp-columns--even">
              <div class="pp-stack pp-gap-200">
                <pp-section-card heading="Contact" [editable]="canEdit()" note="You can change these yourself. HR sees each change." (editing)="startContact()" (save)="saveContact(contactCard)" #contactCard>
                  <ng-template ppSectionView>
                    <pp-description-list [items]="contactItems()">
                      <dt>Sign-in email</dt>
                      <dd>{{ r.me.signin_email }}<br /><span class="pp-text pp-text--small pp-text--subtle">Ask HR to change this</span></dd>
                    </pp-description-list>
                  </ng-template>
                  <ng-template ppSectionEdit>
                    <pp-field label="Mobile" [error]="problems()['phone']">
                      <input ppTextField type="tel" autocomplete="tel" [value]="cd.phone" (input)="cd.phone = val($event)" />
                    </pp-field>
                    <pp-field label="Personal email" [error]="problems()['personal_email']">
                      <input ppTextField type="email" autocomplete="email" [value]="cd.personal_email" (input)="cd.personal_email = val($event)" />
                    </pp-field>
                    <pp-field label="Home address" [error]="problems()['address']">
                      <input ppTextField autocomplete="street-address" [value]="cd.address" (input)="cd.address = val($event)" />
                    </pp-field>
                  </ng-template>
                </pp-section-card>

                <pp-section-card heading="Emergency contacts" [editable]="canEdit()" (editing)="startContacts()" (save)="saveContacts(contactsCard)" #contactsCard>
                  <ng-template ppSectionView>
                    @if (r.emergency_contacts.length) { <pp-description-list [items]="contactLines()" /> } @else { <p class="pp-text">No emergency contacts yet</p> }
                  </ng-template>
                  <ng-template ppSectionEdit>
                    <pp-repeat-group item="emergency contact" label="Emergency contacts" [(items)]="contacts" [create]="blank" [max]="2">
                      <ng-template ppRepeatItem let-c let-i="index">
                        <pp-field label="Name" [error]="problems()['emergency_contacts.' + i + '.name']">
                          <input ppTextField autocomplete="off" [value]="c.name" (input)="c.name = val($event)" />
                        </pp-field>
                        <pp-field label="Relationship" [error]="problems()['emergency_contacts.' + i + '.relationship']">
                          <input ppTextField autocomplete="off" [value]="c.relationship" (input)="c.relationship = val($event)" />
                        </pp-field>
                        <pp-field label="Phone" [error]="problems()['emergency_contacts.' + i + '.phone']">
                          <input ppTextField type="tel" autocomplete="tel" [value]="c.phone" (input)="c.phone = val($event)" />
                        </pp-field>
                      </ng-template>
                    </pp-repeat-group>
                  </ng-template>
                </pp-section-card>

                <pp-card heading="Bank account" [level]="2">
                  <pp-description-list>
                    <dt>Account</dt>
                    <dd>@if (r.hidden.bank_account.held) { <pp-masked-field field="Bank account" [record]="name()" [masked]="'•••• ' + r.hidden.bank_account.last4" [ref]="ref('bank_account')" [notice]="true" /> } @else { <span>{{ notHeld }}</span> }</dd>
                  </pp-description-list>
                  @if (canEdit() && !bankWaiting()) { <div><a ppButton size="large" routerLink="/me/bank">Change bank account</a></div> }
                </pp-card>
              </div>

              <div class="pp-stack pp-gap-200">
                <pp-card heading="Identity" [level]="2">
                  <pp-description-list>
                    <dt>Legal name</dt><dd>{{ legalName() }}</dd>
                    <dt>ID number</dt>
                    <dd>@if (r.hidden.id_number.held) { <pp-masked-field field="ID number" [record]="name()" [masked]="'••••••••• ' + r.hidden.id_number.last4" [ref]="ref('id_number')" [notice]="true" /> } @else { <span>{{ notHeld }}</span> }</dd>
                    <dt>Tax number</dt>
                    <dd>@if (r.hidden.tax_number.held) { <pp-masked-field field="Tax number" [record]="name()" [masked]="'•••••• ' + r.hidden.tax_number.last4" [ref]="ref('tax_number')" [notice]="true" /> } @else { <span>{{ notHeld }}</span> }</dd>
                    <dt>Date of birth</dt><dd>{{ r.me.date_of_birth ? dayOf(r.me.date_of_birth) : notHeld }}</dd>
                  </pp-description-list>
                  @if (canEdit()) { <div><a ppButton size="large" routerLink="/me/requests/new">Request a change</a></div> }
                </pp-card>

                <pp-card heading="Job" [level]="2">
                  <div class="pp-stack pp-gap-100">
                    <pp-description-list>
                      <dt>Job title</dt><dd>{{ r.job.job_title || notHeld }}</dd>
                      @if (r.job.since) { <dt>Since</dt><dd>{{ dayOf(r.job.since) }}</dd> }
                      @if (r.me.start_date) { <dt>{{ r.me.start_date > today ? 'Starts' : 'Started' }}</dt><dd>{{ dayOf(r.me.start_date) }}</dd> }
                      <dt>Salary</dt>
                      <dd>@if (r.hidden.salary.held) { <pp-masked-field field="Salary" noun="salary" [record]="name()" [masked]="sign(r.hidden.salary.currency) + ' •• •••'" [ref]="ref('salary')" [notice]="true" /> } @else { <span>{{ notHeld }}</span> }</dd>
                    </pp-description-list>
                    <p class="pp-text pp-text--small pp-text--subtle">To change your job or pay, ask HR.</p>
                  </div>
                </pp-card>

                <pp-card heading="Documents" [level]="2">
                  @switch (docsState()) {
                    @case ('loading') { <pp-skeleton-group label="Loading your documents"><pp-skeleton shape="text" width="60%" /></pp-skeleton-group> }
                    @case ('offline') {
                      <pp-section-message tone="danger" heading="Documents could not be loaded.">
                        <pp-section-message-actions><button ppButton type="button" (click)="loadDocs(true)">Try again</button></pp-section-message-actions>
                      </pp-section-message>
                    }
                    @default {
                      @if (docLines().length) { <ul class="pp-stack pp-gap-100">@for (l of docLines(); track l) { <li>{{ l }}</li> }</ul> } @else { <p class="pp-text">No documents yet</p> }
                    }
                  }
                </pp-card>
              </div>
            </div>
          }
        }
      }
    </div>
  `,
})
export class MyDetailsPage {
  protected readonly paused = inject(CompanyService).paused;
  protected readonly pausedLine = PAUSED.employee;
  private readonly svc = inject(MyDetailsService);
  private readonly documents = inject(MyDocumentsService);
  private readonly requests = inject(MyRequestsService);
  private readonly router = inject(Router);
  protected readonly w = W;
  protected readonly titleOf = titleOf;
  protected readonly lineOf = lineOf;
  protected readonly mine = signal<MyRequest[]>([]);
  protected readonly shown = computed(() => onMyDetails(this.mine()));
  protected readonly bankWaiting = computed(() => this.mine().some((q) => q.request_type === 'bank_account' && q.status === 'waiting'));
  protected readonly asking = signal<MyRequest | null>(null);

  protected readonly notHeld = NOT_HELD;
  protected readonly notFound = NOT_FOUND;
  protected readonly sign = sign;
  protected readonly dayOf = day;
  protected readonly today = sastToday();
  protected readonly state = signal<'loading' | 'ready' | 'not-found' | 'failed'>('loading');
  protected readonly d = signal<MyDetails | null>(null);
  protected readonly problems = signal<Record<string, string>>({});
  protected readonly saved = signal(false);
  /** The drafts the open section holds; they are plain objects the fields write into, so a key press never rebuilds a field. */
  protected cd: ContactFields = { phone: '', personal_email: '', address: '' };
  protected readonly contacts = signal<ContactDraft[]>([]);
  protected readonly blank = (): ContactDraft => ({ name: '', relationship: '', phone: '' });

  protected readonly name = computed(() => { const m = this.d()?.me; return m ? `${m.preferred_name || m.first_name || ''} ${m.last_name ?? ''}`.trim() : ''; });
  protected readonly legalName = computed(() => { const m = this.d()?.me; return m ? `${m.first_name ?? ''} ${m.last_name ?? ''}`.trim() : ''; });
  protected readonly role = computed(() => {
    const m = this.d()?.me;
    return [m?.job_title, m?.department, m?.manager_name ? `Manager ${m.manager_name}` : null].filter(Boolean).join(' · ');
  });
  protected readonly canEdit = computed(() => { const s = this.d()?.me.status; return !this.paused() && s !== 'LEFT' && s !== 'WITHDRAWN'; });
  protected readonly contactItems = computed<DlItem[]>(() => {
    const m = this.d()?.me; if (!m) return [];
    return [['Mobile', m.phone], ['Personal email', m.personal_email], ['Home address', m.address]].map(([term, v]) => ({ term: term!, value: v ?? NOT_HELD }));
  });
  protected readonly contactLines = computed<DlItem[]>(() => (this.d()?.emergency_contacts ?? []).map((c) => ({ term: c.name ?? '', value: [c.relationship, c.phone].filter(Boolean).join(' · ') })));
  protected readonly docsState = computed(() => { const k = this.documents.state().kind; return k === 'loading' ? 'loading' : k === 'offline' ? 'offline' : 'ready'; });
  protected readonly docLines = computed(() => {
    const byType = new Map(this.documents.documents().map((x) => [x.type, x]));
    return DOCUMENT_TYPES.filter((t) => (byType.get(t)?.state ?? 'NOT_UPLOADED') !== 'NOT_UPLOADED').map((t) => `${DOCUMENT_INFO[t].name} · ${STATE_WORDS[byType.get(t)!.state].text}`);
  });

  constructor() { void this.load(); }

  protected val(e: Event): string { return (e.target as HTMLInputElement).value; }
  protected ref(field: ShowField) { return { field, currency: this.d()?.hidden.salary.currency ?? null }; }

  protected async load(): Promise<void> {
    this.state.set('loading');
    try {
      this.d.set(await this.svc.load());
      this.state.set('ready');
      void this.loadDocs(false);
      void this.loadRequests();
    } catch (e) {
      this.state.set(e instanceof MyDetailsError && e.reason === 'not-found' ? 'not-found' : 'failed');
    }
  }
  protected async loadDocs(again: boolean): Promise<void> { await this.documents.load(again); }
  private async loadRequests(): Promise<void> { try { this.mine.set(await this.requests.list()); } catch { this.mine.set([]); } }
  private card: PpRequestCard | null = null;
  protected act(q: MyRequest, a: string, card: PpRequestCard): void {
    if (a === W.view) { void this.router.navigate(['/me/requests', q.request_id]); return; }
    this.card = card;
    this.asking.set(q);
  }
  protected keep(): void { this.asking.set(null); this.card?.done(); this.card = null; }
  private cancelling = false;
  protected async cancelIt(): Promise<void> {
    const q = this.asking();
    if (!q || this.cancelling) return;
    this.cancelling = true;
    try { this.mine.set(await this.requests.cancel(q.request_id)); } catch (e) { if (e instanceof HttpErrorResponse && pausedRefusal(e.status, e.error)) this.paused.set(true); /* otherwise the card stays as it was */ } finally { this.cancelling = false; this.keep(); }
  }

  // ---- Contact
  protected startContact(): void {
    const m = this.d()!.me;
    this.cd = { phone: m.phone ?? '', personal_email: m.personal_email ?? '', address: m.address ?? '' };
    this.begin();
  }
  protected saveContact(card: PpSectionCard): void {
    const m = this.d()!.me;
    const body: MyChanges = { version: m.version, phone: this.cd.phone, personal_email: this.cd.personal_email };
    if (this.cd.address !== '' || m.address) body.address = this.cd.address;
    void this.send(card, body);
  }

  // ---- Emergency contacts
  protected startContacts(): void {
    const list = this.d()!.emergency_contacts.map((c) => ({ name: c.name ?? '', relationship: c.relationship ?? '', phone: c.phone ?? '' }));
    this.contacts.set(list.length ? list : [this.blank()]);
    this.begin();
  }
  protected saveContacts(card: PpSectionCard): void {
    // A contact with nothing in it is not a contact. The server counts from the list it is sent, so a problem is mapped back to the row on screen.
    const rows = this.contacts().map((c, row) => ({ c, row })).filter(({ c }) => c.name.trim() !== '' || c.relationship.trim() !== '' || c.phone.trim() !== '');
    const emergency_contacts = rows.map(({ c }) => ({ name: c.name, ...(c.relationship.trim() !== '' ? { relationship: c.relationship } : {}), phone: c.phone }));
    void this.send(card, { version: this.d()!.me.version, emergency_contacts }, rows.map(({ row }) => row));
  }

  private begin(): void { this.problems.set({}); this.saved.set(false); }

  private async send(card: PpSectionCard, body: MyChanges, rows?: number[]): Promise<void> {
    try {
      this.d.set(await this.svc.save(body));
      this.problems.set({});
      this.saved.set(true);
      card.saved();
    } catch (e) {
      const err = e instanceof MyDetailsError ? e : new MyDetailsError('failed');
      if (err.reason === 'changed' && err.latest) { this.d.set(err.latest); this.problems.set({}); card.changedElsewhere(); return; }
      if (err.reason === 'paused') { this.paused.set(true); card.saved(); return; }
      if (err.reason === 'problems') this.problems.set(rows ? remap(err.problems, rows) : err.problems);
      card.failed();
    }
  }
}

/** The server numbers contacts from the list it was sent; the screen numbers them from the rows it shows. */
function remap(problems: Record<string, string>, rows: number[]): Record<string, string> {
  return Object.fromEntries(Object.entries(problems).map(([k, v]) => [k.replace(/^emergency_contacts\.(\d+)\./, (_m, i) => `emergency_contacts.${rows[Number(i)] ?? i}.`), v]));
}
