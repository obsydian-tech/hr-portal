import { CompanyService } from '../../core/company.service';
import { pausedRefusal } from '../../core/paused';
import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, computed, effect, inject, signal } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import {
  PpBreadcrumbs, PpButton, PpCard, PpDatedHistory, PpDescriptionList, PpDocumentChecklist, PpDocumentRow, PpDrawer, PpEmptyState, PpEmptyStateActions, PpLink, PpLozenge, PpMaskedField,
  PpPersonHeader, PpPersonHeaderActions, PpPersonStatus, PpRevealLog, PpSectionMessage, PpSectionMessageActions, PpSkeleton, PpSkeletonGroup, PpTabs,
  PpSectionCard, PpSectionView, PpSectionEdit, PpField, PpTextField, PpRepeatGroup, PpRepeatItem, PpDatePicker, PpSelect, PpCheckbox, PpAutocomplete,
  PpDrawerFooter, PpInlineMessage, PpFormSection, PpRequestCard, isoDate, type Option,
  type Crumb, type DatedLine, type DlItem, type PersonFact, type PersonStatusKey, type Reveal, type Status, type Tab,
} from '../../ds';
import { RecordError, RecordService, SaveError, type JobChange, type PersonEdit, type PersonRecord, type RevealAnswer, type ShowField } from '../../core/people/record.service';
import { PeopleService } from '../../core/people/people.service';
import { AuthService } from '../../core/auth/auth.service';
import { PERIOD, day, revealText, sign } from '../../core/people/reveal-format';
import { EmployeeDetailService } from '../../core/employees/employee-detail.service';
import { CHECK_WORD, DECISION_WORD, type EmployeeDetail, type EmployeeDocument } from '../../core/employees/employee-detail';
import { CHECK_LOZENGE, DOC_ICON } from './document-look';
import { RISK_HEADING, RISK_NONE, RISK_WORD } from '../../core/employees/risk-words';
import { detailOf } from './requests/request-words';

const KEY: Record<string, PersonStatusKey> = { NEW: 'new', ACTIVE: 'active', ON_NOTICE: 'on-notice', LEFT: 'left', WITHDRAWN: 'withdrawn' };
const NOT_HELD = 'Not on the record yet';
const SAST = 'Africa/Johannesburg';
const LABEL: Record<string, string> = {
  work_email: 'Email', phone: 'Mobile', personal_email: 'Personal email', address: 'Home address', emergency_contact: 'Emergency contacts', first_name: 'Legal name', last_name: 'Legal name', preferred_name: 'Preferred name',
  date_of_birth: 'Date of birth', job_title: 'Job title', department: 'Department', manager: 'Manager', manager_name: 'Manager', location: 'Location', work_type: 'Work type',
  staff_number: 'Staff number', status: 'Status', last_day: 'Last working day', leave_reason: 'Reason for leaving', start_date: 'Start date', id_number: 'ID number', tax_number: 'Tax number', bank_account: 'Bank account', salary: 'Salary',
};
const REASONS = ['Hire', 'Promotion', 'Transfer', 'Pay change', 'Other'];
const CHANGE_REASONS = ['Promotion', 'Transfer', 'Pay change', 'Other'];
const CURRENCIES = ['ZAR', 'ZMW', 'ZWG', 'USD'];
const OWN = "You can't change your own record here. Ask the owner.";
const FIELD_LINE: Record<string, string> = {
  phone: 'Use numbers and spaces only, like 081 234 5678.', personal_email: 'Check the email address', date_of_birth: 'Enter a real date', amounts: 'Enter an amount, for example 32000.00',
};
const JOB_ERROR: Record<string, string> = {
  NEEDS_OWNER: 'Changes older than 3 months need the owner.', OWN_RECORD: OWN,
  MANAGER_NOT_FOUND: 'That person could not be found.', MANAGER_NOT_ACTIVE: 'That person has left.',
  MANAGER_LOOP: "A person can't be their own manager, or report to someone who reports to them.",
};
const FAILED = 'This could not be saved. Your changes are still here. Try again.';
const LEAVE_REASONS: Option[] = [['RESIGNATION', 'Resignation'], ['DISMISSAL', 'Dismissal'], ['CONTRACT_END', 'Contract ended'], ['RETIREMENT', 'Retirement'], ['DEATH', 'Death']].map(([value, label]) => ({ value: value!, label: label! }));
const LEAVE_WORD: Record<string, string> = Object.fromEntries(LEAVE_REASONS.map((o) => [o.value, o.label]));
const CHANGED_WORDS = 'Someone else changed this. Here is the latest.';
const nextDay = (iso: string) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };
type IdDraft = { first_name: string; last_name: string; preferred_name: string; date_of_birth: Date | null; staff_number: string };
type ContactDraft = { name: string; relationship: string; phone: string };
type JobDraft = { job_title: string; department: string; location: string; work_type: string };
const local = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y!, m! - 1, d!); };
const shift = (iso: string, months: number) => {
  const [y, m, d] = iso.split('-').map(Number);
  const t = new Date(Date.UTC(y!, m! - 1 + months, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(t.getUTCFullYear(), t.getUTCMonth(), Math.min(d!, last));
};
const STEP_STATUS: Record<string, Status> = { Invited: 'neutral', Documents: 'information', 'In review': 'warning', Verified: 'success' };
const TAB_IDS = ['overview', 'personal', 'job', 'documents'];

const WHEN = new Intl.DateTimeFormat('en-GB', { timeZone: SAST, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
function when(iso: string): string {
  const p = Object.fromEntries(WHEN.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p['day']} ${String(p['month']).replace('Sept', 'Sep')} ${p['year']}, ${p['hour']}:${p['minute']}`;
}
const sastToday = () => new Date(Date.now() + 2 * 3600 * 1000).toISOString().slice(0, 10);

class RecordRevealLog extends PpRevealLog {
  constructor(private readonly svc: RecordService) { super(); }
  override async log(r: Reveal): Promise<string> {
    const ref = r.ref as { id: string; field: ShowField; currency: string | null; after: (f: ShowField) => void };
    const a: RevealAnswer = await this.svc.reveal(ref.id, ref.field);
    ref.after(ref.field);
    return revealText({ ...a, field: ref.field }, ref.currency);
  }
}

/** NH-370: one person's record. Overview, Personal, Job and pay, Documents. */
@Component({
  selector: 'app-person-record',
  imports: [
    RouterLink, PpBreadcrumbs, PpButton, PpCard, PpDatedHistory, PpDescriptionList, PpDocumentChecklist, PpDocumentRow, PpDrawer, PpEmptyState, PpEmptyStateActions, PpLink, PpLozenge, PpMaskedField,
    PpPersonHeader, PpPersonHeaderActions, PpPersonStatus, PpSectionMessage, PpSectionMessageActions, PpSkeleton, PpSkeletonGroup, PpTabs,
    PpSectionCard, PpSectionView, PpSectionEdit, PpField, PpTextField, PpRepeatGroup, PpRepeatItem, PpDatePicker, PpSelect, PpCheckbox, PpAutocomplete,
    PpDrawerFooter, PpInlineMessage, PpFormSection, PpRequestCard,
  ],
  providers: [{ provide: PpRevealLog, useFactory: () => new RecordRevealLog(inject(RecordService)) }],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="pp-stack pp-gap-300">
      <pp-breadcrumbs [items]="crumbs()" />
      @switch (state()) {
        @case ('loading') {
          <pp-skeleton-group label="Loading this record" class="pp-stack pp-gap-200">
            <pp-skeleton shape="avatar" /><pp-skeleton shape="heading" width="40%" /><pp-skeleton shape="text" width="60%" /><pp-skeleton shape="card" />
          </pp-skeleton-group>
        }
        @case ('not-found') {
          <pp-empty-state heading="This person could not be found.">
            <pp-empty-state-actions><a ppLink [href]="listUrl()" (click)="back($event)">Back to People</a></pp-empty-state-actions>
          </pp-empty-state>
        }
        @case ('failed') {
          <pp-section-message tone="danger" heading="The record could not be loaded.">
            <pp-section-message-actions><button ppButton type="button" (click)="load()">Try again</button></pp-section-message-actions>
          </pp-section-message>
        }
        @default {
          @if (rec(); as r) {
            <pp-person-header [name]="name()" [role]="role()" [facts]="facts()">
              <pp-person-status ngProjectAs="pp-lozenge" [status]="key()" [large]="true" />
              @if (canLeave()) {
                <pp-person-header-actions>
                  @switch (r.person.status) {
                    @case ('ACTIVE') { <button ppButton size="small" type="button" (click)="openNotice()">Record notice</button> }
                    @case ('ON_NOTICE') {
                      <button ppButton size="small" type="button" (click)="openNotice()">Change notice</button>
                      <button ppButton size="small" type="button" (click)="withdrawOpen.set(true); leaveError.set(null)">Withdraw notice</button>
                    }
                    @case ('LEFT') { <button ppButton size="small" type="button" (click)="openRehire()">Rehire</button> }
                  }
                </pp-person-header-actions>
              }
            </pp-person-header>
            @if (pageNote(); as n) { <pp-inline-message tone="information">{{ n }}</pp-inline-message> }
            <pp-tabs [label]="name()" [tabs]="tabs" [(selected)]="tab" urlParam="tab">
              @switch (tab()) {
                @case ('personal') {
                  <div class="pp-stack pp-gap-300">
                    <pp-section-card heading="Contact" [editable]="canEdit()" [note]="ownNote()" (editing)="startContact()" (save)="saveContact(contactCard)" #contactCard>
                      <ng-template ppSectionView><pp-description-list [items]="contact()" /></ng-template>
                      <ng-template ppSectionEdit>
                        <p class="pp-text pp-text--small pp-text--subtle">Email can't be changed here. It is how they sign in.</p>
                        <pp-field label="Mobile" [error]="problems()['phone']"><input ppTextField type="tel" autocomplete="off" [value]="cd.phone" (input)="cd.phone = val($event)" /></pp-field>
                        <pp-field label="Personal email" [error]="problems()['personal_email']"><input ppTextField type="email" autocomplete="off" [value]="cd.personal_email" (input)="cd.personal_email = val($event)" /></pp-field>
                        <pp-field label="Home address" [error]="problems()['address']"><input ppTextField autocomplete="off" [value]="cd.address" (input)="cd.address = val($event)" /></pp-field>
                      </ng-template>
                    </pp-section-card>
                    <pp-section-card heading="Emergency contacts" [editable]="canEdit()" [note]="ownNote()" (editing)="startContacts()" (save)="saveContacts(contactsCard)" #contactsCard>
                      <ng-template ppSectionView>
                        @if (r.emergency_contacts?.length) { <pp-description-list [items]="contacts()" /> } @else { <p class="pp-text">No emergency contacts yet</p> }
                      </ng-template>
                      <ng-template ppSectionEdit>
                        <pp-repeat-group item="emergency contact" label="Emergency contacts" [(items)]="ec" [create]="blank" [max]="2">
                          <ng-template ppRepeatItem let-c let-i="index">
                            <pp-field label="Name" [error]="problems()['emergency_contact']"><input ppTextField autocomplete="off" [value]="c.name" (input)="c.name = val($event)" /></pp-field>
                            <pp-field label="Relationship"><input ppTextField autocomplete="off" [value]="c.relationship" (input)="c.relationship = val($event)" /></pp-field>
                            <pp-field label="Phone"><input ppTextField type="tel" autocomplete="off" [value]="c.phone" (input)="c.phone = val($event)" /></pp-field>
                          </ng-template>
                        </pp-repeat-group>
                      </ng-template>
                    </pp-section-card>
                    <pp-section-card heading="Identity" [editable]="canEdit()" [note]="ownNote()" (editing)="startIdentity()" (save)="saveIdentity(idCard)" #idCard>
                      <ng-template ppSectionView>
                        <pp-description-list>
                          @for (i of identity(); track i.term) {
                            <dt>{{ i.term }}</dt>
                            <dd>
                              @if (i.hidden) { @if (i.held) { <pp-masked-field [field]="i.term" [record]="name()" [masked]="i.masked" [ref]="i.ref" [notice]="i.notice" /> } @else { <span>{{ notHeld }}</span> } }
                              @else if (i.value) { {{ i.value }} } @else { <span>{{ notHeld }}</span> }
                            </dd>
                          }
                        </pp-description-list>
                      </ng-template>
                      <ng-template ppSectionEdit>
                        <pp-field label="First name" [error]="problems()['first_name']"><input ppTextField autocomplete="off" [value]="idd.first_name" (input)="idd.first_name = val($event)" /></pp-field>
                        <pp-field label="Last name" [error]="problems()['last_name']"><input ppTextField autocomplete="off" [value]="idd.last_name" (input)="idd.last_name = val($event)" /></pp-field>
                        <pp-field label="Preferred name" [error]="problems()['preferred_name']"><input ppTextField autocomplete="off" [value]="idd.preferred_name" (input)="idd.preferred_name = val($event)" /></pp-field>
                        <pp-field label="Date of birth" [error]="problems()['date_of_birth']"><pp-date-picker [value]="idd.date_of_birth" (valueChange)="idd.date_of_birth = $event" /></pp-field>
                        <pp-field label="Staff number" [error]="problems()['staff_number']"><input ppTextField autocomplete="off" [value]="idd.staff_number" (input)="idd.staff_number = val($event)" /></pp-field>
                      </ng-template>
                    </pp-section-card>
                    <pp-card heading="Bank account" [level]="2">
                      <pp-description-list>
                        <dt>Account</dt>
                        <dd>@if (r.hidden.bank_account.held) { <pp-masked-field field="Bank account" [record]="name()" [masked]="'•••• ' + r.hidden.bank_account.last4" [ref]="ref('bank_account')" [notice]="true" /> } @else { <span>{{ notHeld }}</span> }</dd>
                      </pp-description-list>
                    </pp-card>
                  </div>
                }
                @case ('job') {
                  <div class="pp-stack pp-gap-300">
                    @if (canEdit()) { <div><button ppButton size="small" type="button" icon="pencil" (click)="openJob()">Change job</button></div> }
                    @else if (own()) { <p class="pp-text pp-text--small pp-text--subtle">{{ own() }}</p> }
                    <pp-card heading="Current job" [level]="2"><pp-description-list [items]="jobItems()" /></pp-card>
                    <pp-card heading="Pay" [level]="2">
                      <pp-description-list><dt>Salary</dt>
                        <dd>@if (r.hidden.salary.held) { <pp-masked-field field="Salary" noun="salary" [record]="name()" [masked]="sign(r.hidden.salary.currency) + ' •• •••'" [ref]="ref('salary')" [notice]="true" /> } @else { <span>{{ notHeld }}</span> }</dd>
                      </pp-description-list>
                    </pp-card>
                    <pp-card heading="Job history" [level]="2"><pp-dated-history label="Job history" [today]="today" [lines]="history()" /></pp-card>
                  </div>
                }
                @case ('documents') {
                  <div class="pp-stack pp-gap-200">
                    @switch (docs()) {
                      @case ('none') { <pp-empty-state [compact]="true" heading="No documents yet" /> }
                      @case ('loading') { <pp-skeleton-group label="Loading documents"><pp-skeleton shape="card" /></pp-skeleton-group> }
                      @case ('failed') {
                        <pp-section-message tone="danger" heading="Documents could not be loaded.">
                          <pp-section-message-actions><button ppButton type="button" (click)="loadDocs(true)">Try again</button></pp-section-message-actions>
                        </pp-section-message>
                      }
                      @default {
                        <pp-document-checklist heading="Documents" [review]="true">
                          @for (g of detail()?.byType ?? []; track g.type) {
                            @for (d of g.documents; track d.id) {
                              <li ppDocumentRow [name]="g.name" [icon]="docIcon[g.type]" [meta]="d.fileName + ' · Uploaded ' + dayOf(d.uploadedAt)" [note]="'HR decision: ' + decisionText(d)"
                                [status]="checkLozenge[d.check].status" [statusIcon]="checkLozenge[d.check].icon" [statusText]="checkWord[d.check]" [hasActions]="true">
                                <a ppButton size="small" [routerLink]="['/hr/documents', d.id]">Open<span class="pp-visually-hidden"> {{ g.name }}</span></a>
                              </li>
                            } @empty { <li ppDocumentRow [name]="g.name" [icon]="docIcon[g.type]" status="neutral" statusIcon="circle-dashed" statusText="Not uploaded yet"></li> }
                          }
                        </pp-document-checklist>
                      }
                    }
                  </div>
                }
                @default {
                  <div class="pp-columns pp-columns--even pp-gap-200">
<div class="pp-stack pp-gap-200">
                    @if (r.open_requests?.length) {
                      <pp-card heading="Waiting for you" [level]="2">
                        <div class="pp-stack pp-gap-150">
                          @for (q of r.open_requests; track q.request_id) {
                            <pp-request-card [compact]="true" [title]="firstName() + ' asked to change the ' + detailOf(q.request_type)" status="waiting" [asked]="q.created_at" source="My details" [actions]="['Open']" (action)="openRequest(q.request_id)" />
                          }
                        </div>
                      </pp-card>
                    }
                    @if (r.person.status === 'NEW' && r.person.employee_id && detail(); as d) {
                      <pp-card heading="Onboarding" [level]="2">
                        <div class="pp-stack pp-gap-100">
                          @if (d.step; as s) { <div><pp-lozenge [status]="stepStatus[s]">{{ s }}</pp-lozenge></div> }
                          @if (d.risk; as k) { <p class="pp-text">{{ k.band ? riskWord[k.band].text : riskNone }}</p> }
                          <a ppLink [routerLink]="['/hr/employees', r.person.employee_id]">Open onboarding</a>
                        </div>
                      </pp-card>
                    }
                    <pp-card heading="Recent changes" [level]="2">
                      @if (changes().length) { <ul class="pp-stack pp-gap-100">@for (c of changes(); track $index) { <li>{{ c }}</li> }</ul> } @else { <p class="pp-text">No changes yet</p> }
                      <div><button ppButton appearance="link" type="button" (click)="drawer.set(true)">Who pressed Show</button></div>
                    </pp-card>
</div>
<div class="pp-stack pp-gap-200">
                    <pp-card heading="Key facts" [level]="2"><pp-description-list layout="stacked" [items]="keyFacts()" /></pp-card>
</div>
                  </div>
                }
              }
            </pp-tabs>
            <pp-drawer [open]="jobOpen()" (openChange)="jobOpen.set($event)" heading="Change job">
              <div class="pp-stack pp-gap-200">
                @if (jobError(); as e) { <pp-inline-message tone="error" role="alert">{{ e }}</pp-inline-message> }
                @if (sameDate(); as d) {
                  <pp-inline-message tone="warning" role="alert">There is already a change on {{ dayText(d) }}. Replace it?</pp-inline-message>
                  <div class="pp-inline"><button ppButton appearance="primary" size="small" type="button" (click)="replace()">Replace</button><button ppButton size="small" type="button" (click)="sameDate.set(null)">Cancel</button></div>
                }
                <fieldset ppFormSection heading="What changes">
                  <pp-field label="Job title"><input ppTextField autocomplete="off" [value]="jd.job_title" (input)="jd.job_title = val($event); bump()" /></pp-field>
                  <pp-field label="Department"><input ppTextField autocomplete="off" [value]="jd.department" (input)="jd.department = val($event); bump()" /></pp-field>
                  <pp-field label="Manager">
                    <pp-autocomplete placeholder="Search for a person" [suggestions]="found()" (query)="find($event)" [value]="manager()" (valueChange)="pickManager($event)" />
                  </pp-field>
                  <div><button ppButton appearance="link" type="button" (click)="noManager()">No manager</button></div>
                  <pp-field label="Location"><input ppTextField autocomplete="off" [value]="jd.location" (input)="jd.location = val($event); bump()" /></pp-field>
                  <pp-field label="Work type"><input ppTextField autocomplete="off" [value]="jd.work_type" (input)="jd.work_type = val($event); bump()" /></pp-field>
                  <pp-checkbox label="Salary" [value]="salaryOn()" (valueChange)="salaryOn.set($event)" />
                  @if (salaryOn()) {
                    <pp-field label="Currency"><pp-select [options]="currencies" [value]="currency()" (valueChange)="currency.set($event ?? 'ZAR')" /></pp-field>
                    <pp-field [label]="period['month']!" [error]="jobProblems()['amounts']"><input ppTextField inputmode="decimal" autocomplete="off" [value]="month()" (input)="month.set(val($event))" /></pp-field>
                    <pp-field [label]="period['annum']!"><input ppTextField inputmode="decimal" autocomplete="off" [value]="annum()" (input)="annum.set(val($event))" /></pp-field>
                  }
                </fieldset>
                <pp-field label="Takes effect"><pp-date-picker [value]="when()" (valueChange)="when.set($event)" [min]="minDate()" [max]="maxDate()" /></pp-field>
                <pp-field label="Reason"><pp-select [options]="reasons" [value]="reason()" (valueChange)="reason.set($event ?? 'Promotion')" /></pp-field>
                @if (past()) { <p class="pp-text pp-text--small">This change is dated in the past. Lines after it keep their own details.</p> }
              </div>
              <pp-drawer-footer>
                <button ppButton type="button" (click)="jobOpen.set(false)">Cancel</button>
                <button ppButton appearance="primary" type="button" [busy]="jobSaving()" [disabled]="!jobReady()" (click)="saveJob()">Save</button>
              </pp-drawer-footer>
            </pp-drawer>
            <pp-drawer [open]="noticeOpen()" (openChange)="noticeOpen.set($event)" [heading]="(r.person.status === 'ON_NOTICE' ? 'Change' : 'Record') + ' notice for ' + name()">
              <div class="pp-stack pp-gap-200">
                @if (leaveError(); as e) { <pp-inline-message tone="error" role="alert">{{ e }}</pp-inline-message> }
                <pp-field label="Reason for leaving"><pp-select [options]="leaveReasons" placeholder="Choose a reason" [value]="leaveReason()" (valueChange)="leaveReason.set($event)" /></pp-field>
                <pp-field label="Last working day" [error]="lastDayError() ?? undefined"><pp-date-picker [value]="lastDay()" (valueChange)="lastDay.set($event)" /></pp-field>
                @if (lastDayIso(); as l) { <p class="pp-text pp-text--small">Their last day at work is {{ dayText(l) }}. On {{ dayText(nextDay(l)) }} they are marked Left and their sign-in is switched off.</p> }
              </div>
              <pp-drawer-footer>
                <button ppButton type="button" (click)="noticeOpen.set(false)">Cancel</button>
                <button ppButton appearance="primary" type="button" [busy]="leaveSaving()" [disabled]="!leaveReason() || !lastDay() || noticeSame()" (click)="saveNotice()">Save notice</button>
              </pp-drawer-footer>
            </pp-drawer>
            <pp-drawer [open]="withdrawOpen()" (openChange)="withdrawOpen.set($event)" [heading]="'Withdraw notice for ' + name()">
              <div class="pp-stack pp-gap-200">
                @if (leaveError(); as e) { <pp-inline-message tone="error" role="alert">{{ e }}</pp-inline-message> }
                <p class="pp-text">Withdraw {{ name() }}'s notice? Their last working day was going to be {{ dayText(r.employment?.end_date ?? '') }}. They will be Active again.</p>
              </div>
              <pp-drawer-footer>
                <button ppButton type="button" (click)="withdrawOpen.set(false)">Keep notice</button>
                <button ppButton appearance="primary" type="button" [busy]="leaveSaving()" (click)="saveWithdraw()">Withdraw notice</button>
              </pp-drawer-footer>
            </pp-drawer>
            <pp-drawer [open]="rehireOpen()" (openChange)="rehireOpen.set($event)" [heading]="'Rehire ' + name()">
              <div class="pp-stack pp-gap-200">
                @if (leaveError(); as e) { <pp-inline-message tone="error" role="alert">{{ e }}</pp-inline-message> }
                <pp-checkbox label="This is the same person" [value]="samePerson()" (valueChange)="samePerson.set($event)" />
                <pp-field label="Start date" [error]="startError() ?? undefined"><pp-date-picker [value]="rehireStart()" (valueChange)="rehireStart.set($event)" /></pp-field>
                <fieldset ppFormSection heading="Their new job">
                  <pp-field label="Job title"><input ppTextField autocomplete="off" [value]="rj.job_title" (input)="rj.job_title = val($event)" /></pp-field>
                  <pp-field label="Department"><input ppTextField autocomplete="off" [value]="rj.department" (input)="rj.department = val($event)" /></pp-field>
                  <pp-field label="Manager" [error]="managerError() ?? undefined">
                    <pp-autocomplete placeholder="Search for a person" [suggestions]="found()" (query)="find($event)" [value]="rehireManager()" (valueChange)="rehireManager.set($event)" />
                  </pp-field>
                  <pp-field label="Location"><input ppTextField autocomplete="off" [value]="rj.location" (input)="rj.location = val($event)" /></pp-field>
                  <pp-field label="Work type"><input ppTextField autocomplete="off" [value]="rj.work_type" (input)="rj.work_type = val($event)" /></pp-field>
                </fieldset>
                <p class="pp-text pp-text--small">This opens a new employment on the same record. Their earlier history stays.</p>
                <p class="pp-text pp-text--small">Their sign-in stays switched off. Add their pay with Change job once they are rehired.</p>
              </div>
              <pp-drawer-footer>
                <button ppButton type="button" (click)="rehireOpen.set(false)">Cancel</button>
                <button ppButton appearance="primary" type="button" [busy]="leaveSaving()" [disabled]="!samePerson()" (click)="saveRehire()">Rehire</button>
              </pp-drawer-footer>
            </pp-drawer>
            <pp-drawer [(open)]="drawer" heading="Who pressed Show">
              @if (shows().length) { <ul class="pp-stack pp-gap-100">@for (s of shows(); track $index) { <li>{{ s }}</li> }</ul> } @else { <p class="pp-text">No one has pressed Show yet</p> }
            </pp-drawer>
          }
        }
      }
    </div>
  `,
})
export class PersonRecordPage {
  private readonly svc = inject(RecordService);
  private readonly peopleSvc = inject(PeopleService);
  private readonly auth = inject(AuthService);
  private readonly detailSvc = inject(EmployeeDetailService);
  private readonly title = inject(Title);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly id = toSignal(this.route.paramMap.pipe(map((m) => m.get('id') ?? '')), { initialValue: '' });
  private readonly query = toSignal(this.route.queryParamMap);
  private from: string | null = null;
  private readonly fromSet = signal<string | null>(null);

  protected readonly notHeld = NOT_HELD;
  protected readonly detailOf = detailOf;
  protected readonly firstName = computed(() => { const p = this.rec()?.person; return (p?.preferred_name || p?.first_name || '').trim(); });
  protected openRequest(requestId: string): void { void this.router.navigate(['/hr/people', this.id(), 'requests', requestId]); }
  protected readonly period = PERIOD;
  protected readonly today = sastToday();
  protected readonly sign = sign;
  protected readonly riskWord = RISK_WORD;
  protected readonly riskNone = RISK_NONE;
  protected readonly checkWord = CHECK_WORD;
  protected readonly docIcon = DOC_ICON;
  protected readonly checkLozenge = CHECK_LOZENGE;
  protected readonly dayOf = (iso: string) => (iso ? day(new Intl.DateTimeFormat('en-CA', { timeZone: SAST }).format(new Date(iso))) : 'date not known');
  protected readonly stepStatus = STEP_STATUS;
  protected readonly tabs: Tab[] = [{ id: 'overview', label: 'Overview' }, { id: 'personal', label: 'Personal' }, { id: 'job', label: 'Job and pay' }, { id: 'documents', label: 'Documents' }];
  protected readonly tab = signal('overview');
  protected readonly state = signal<'loading' | 'ready' | 'not-found' | 'failed'>('loading');
  protected readonly rec = signal<PersonRecord | null>(null);
  protected readonly detail = signal<EmployeeDetail | null>(null);
  protected readonly docs = signal<'idle' | 'loading' | 'ready' | 'failed' | 'none'>('idle');
  protected readonly drawer = signal(false);
  private readonly local = signal<{ field: ShowField; at: string }[]>([]);
  private asked = '';

  protected readonly listUrl = computed(() => this.fromSet() ?? '/hr/people');
  protected readonly crumbs = computed<Crumb[]>(() => [{ label: 'People', link: this.listUrl().split('?')[0]! }, { label: this.name() || 'Record', link: `/hr/people/${this.id()}` }]);
  protected readonly name = computed(() => { const p = this.rec()?.person; return p ? `${p.preferred_name || p.first_name || ''} ${p.last_name ?? ''}`.trim() : ''; });
  protected readonly key = computed(() => KEY[this.rec()?.person.status ?? 'ACTIVE'] ?? 'active');
  protected readonly role = computed(() => { const p = this.rec()?.person; return [p?.job_title, p?.department].filter(Boolean).join(' · '); });
  protected readonly facts = computed<PersonFact[]>(() => {
    const p = this.rec()?.person; if (!p) return [];
    const f: PersonFact[] = [];
    if (p.manager_name) f.push({ icon: 'user-round', text: p.manager_name, hiddenLabel: 'Manager:' });
    if (p.start_date) f.push({ icon: 'calendar-days', text: `${p.start_date > this.today ? 'Starts' : 'Started'} ${day(p.start_date)}`, hiddenLabel: 'Start date:' });
    if (p.staff_number) f.push({ icon: 'hash', text: p.staff_number, hiddenLabel: 'Staff number:' });
    const e = this.rec()?.employment;
    if (p.status === 'ON_NOTICE' && e?.end_date) f.push({ icon: 'calendar-days', text: `Last day ${day(e.end_date)}${e.leave_reason && LEAVE_WORD[e.leave_reason] ? ` · ${LEAVE_WORD[e.leave_reason]}` : ''}` });
    if (p.status === 'LEFT' && e?.end_date) f.push({ icon: 'calendar-days', text: `Left ${day(e.end_date)}` });
    return f;
  });
  protected readonly keyFacts = computed<DlItem[]>(() => {
    const p = this.rec()?.person; if (!p) return [];
    return ([['Email', p.work_email], ['Location', p.location], ['Work type', p.work_type]] as [string, string | null][]).filter(([, v]) => v).map(([term, value]) => ({ term, value }));
  });
  protected readonly changes = computed(() => (this.rec()?.recent_changes ?? []).filter((c) => LABEL[c.field]).map((c) => `${when(c.at)} · ${LABEL[c.field]} changed${c.by ? ` by ${c.by}` : ''}`));
  protected readonly shows = computed(() => [
    ...this.local().map((s) => `${when(s.at)} · You showed the ${LABEL[s.field]}`),
    ...(this.rec()?.shows ?? []).map((s) => `${when(s.at)} · ${s.by} showed the ${LABEL[s.field] ?? s.field}`),
  ]);
  protected readonly contact = computed<DlItem[]>(() => {
    const p = this.rec()?.person; if (!p) return [];
    return [['Email', p.work_email], ['Mobile', p.phone], ['Personal email', p.personal_email], ['Home address', p.address]].map(([term, v]) => ({ term: term!, value: v ?? NOT_HELD }));
  });
  protected readonly contacts = computed<DlItem[]>(() => (this.rec()?.emergency_contacts ?? []).map((c) => ({ term: c.name ?? '', value: [c.relationship, c.phone].filter(Boolean).join(' · ') })));
  protected readonly identity = computed(() => {
    const r = this.rec(); if (!r) return [];
    const p = r.person; const h = r.hidden;
    return [
      { term: 'Legal name', value: `${p.first_name ?? ''} ${p.last_name ?? ''}`.trim() },
      { term: 'Preferred name', value: p.preferred_name ?? '' },
      { term: 'ID number', hidden: true, held: h.id_number.held, masked: `••••••••• ${h.id_number.last4}`, ref: this.ref('id_number'), notice: true },
      { term: 'Tax number', hidden: true, held: h.tax_number.held, masked: `•••••• ${h.tax_number.last4}`, ref: this.ref('tax_number'), notice: false },
      { term: 'Date of birth', value: p.date_of_birth ? day(p.date_of_birth) : '' },
    ] as { term: string; value?: string; hidden?: boolean; held?: boolean; masked: string; ref: unknown; notice: boolean }[];
  });
  protected readonly jobItems = computed<DlItem[]>(() => {
    const p = this.rec()?.person; if (!p) return [];
    return ([['Job title', p.job_title], ['Department', p.department], ['Manager', p.manager_name], ['Location', p.location], ['Work type', p.work_type]] as [string, string | null][]).filter(([, v]) => v).map(([term, value]) => ({ term, value }));
  });
  protected readonly history = computed<DatedLine[]>(() => (this.rec()?.jobs ?? []).map((j) => ({
    start: j.effective_from, end: j.effective_to ?? undefined, title: j.job_title ?? '',
    meta: [j.department, j.reason && REASONS.includes(j.reason) ? j.reason : null].filter(Boolean).join(' · '),
  })));

  // ---- NH-371: edits and Change job
  protected readonly problems = signal<Record<string, string>>({});
  protected cd = { phone: '', personal_email: '', address: '' };
  protected idd: IdDraft = { first_name: '', last_name: '', preferred_name: '', date_of_birth: null, staff_number: '' };
  protected readonly ec = signal<ContactDraft[]>([]);
  protected readonly blank = (): ContactDraft => ({ name: '', relationship: '', phone: '' });
  protected readonly own = computed(() => {
    const e = this.rec()?.person.work_email?.toLowerCase(); const me = this.auth.user()?.email?.toLowerCase();
    return e && me && e === me ? OWN : '';
  });
  protected readonly ownNote = computed(() => this.own() || undefined);
  protected readonly paused = inject(CompanyService).paused;
  protected readonly canEdit = computed(() => { const s = this.rec()?.person.status; return !this.paused() && !!s && s !== 'LEFT' && s !== 'WITHDRAWN' && !this.own(); });
  // ---- NH-376: leaving and rehire
  protected readonly canLeave = computed(() => { const s = this.rec()?.person.status; return !this.paused() && !this.own() && (s === 'ACTIVE' || s === 'ON_NOTICE' || s === 'LEFT'); });
  protected readonly leaveReasons = LEAVE_REASONS;
  protected readonly nextDay = nextDay;
  protected readonly noticeOpen = signal(false);
  protected readonly withdrawOpen = signal(false);
  protected readonly rehireOpen = signal(false);
  protected readonly leaveSaving = signal(false);
  protected readonly leaveError = signal<string | null>(null);
  protected readonly lastDayError = signal<string | null>(null);
  protected readonly startError = signal<string | null>(null);
  protected readonly managerError = signal<string | null>(null);
  protected readonly pageNote = signal<string | null>(null);
  protected readonly leaveReason = signal<string | null>(null);
  protected readonly lastDay = signal<Date | null>(null);
  protected readonly lastDayIso = computed(() => { const d = this.lastDay(); return d ? isoDate(d) : null; });
  protected readonly noticeSame = computed(() => { const r = this.rec(); if (r?.person.status !== 'ON_NOTICE') return false; return this.leaveReason() === (r.employment?.leave_reason ?? null) && this.lastDayIso() === (r.employment?.end_date ?? null); });
  protected readonly samePerson = signal(false);
  protected readonly rehireStart = signal<Date | null>(null);
  protected readonly rehireManager = signal<Option | null>(null);
  protected rj: JobDraft = { job_title: '', department: '', location: '', work_type: '' };
  private clearLeave() { this.leaveError.set(null); this.lastDayError.set(null); this.startError.set(null); this.managerError.set(null); }
  protected openNotice() {
    const r = this.rec()!; const on = r.person.status === 'ON_NOTICE';
    this.leaveReason.set(on ? r.employment?.leave_reason ?? null : null);
    this.lastDay.set(on && r.employment?.end_date ? local(r.employment.end_date) : null);
    this.clearLeave(); this.noticeOpen.set(true);
  }
  protected openRehire() {
    this.rj = { job_title: '', department: '', location: '', work_type: '' };
    this.samePerson.set(false); this.rehireStart.set(null); this.rehireManager.set(null); this.found.set([]);
    this.clearLeave(); this.rehireOpen.set(true);
  }
  private async leaveFailed(e: unknown, where: 'notice' | 'withdraw' | 'rehire'): Promise<void> {
    const err = e instanceof SaveError ? e : new SaveError(0, {});
    if (pausedRefusal(err.status, err.body)) { this.paused.set(true); this.noticeOpen.set(false); this.withdrawOpen.set(false); this.rehireOpen.set(false); return; }
    const code = String(err.body['error'] ?? '');
    const r = this.rec();
    if (code === 'CHANGED' || code === 'WRONG_STATUS') {
      this.noticeOpen.set(false); this.withdrawOpen.set(false); this.rehireOpen.set(false);
      if (code === 'CHANGED') this.pageNote.set(CHANGED_WORDS);
      await this.reread(); return;
    }
    const dateLine: Record<string, string> = {
      TOO_FAR: 'Choose a date within the next year.', NEEDS_OWNER: 'A date more than 3 months back needs the company owner.',
      BEFORE_START: `Choose a date on or after their start date, ${day(r?.employment?.start_date ?? '')}.`,
      START_BEFORE_LEFT: `Choose a start date after their last working day, ${day(r?.employment?.end_date ?? '')}.`,
    };
    if (where === 'notice' && dateLine[code] && code !== 'START_BEFORE_LEFT') { this.lastDayError.set(dateLine[code]!); return; }
    if (where === 'rehire' && dateLine[code] && code !== 'BEFORE_START') { this.startError.set(dateLine[code]!); return; }
    if (where === 'rehire' && code.startsWith('MANAGER_') && JOB_ERROR[code]) { this.managerError.set(JOB_ERROR[code]!); return; }
    if (code === 'LINE_AFTER_START') { this.leaveError.set(`A planned job or pay change is dated ${day(String(err.body['effective_from']))}. Choose a start date after it.`); return; }
    if (code === 'OWN_RECORD') { this.leaveError.set('Another HR person must do this on your own record.'); return; }
    this.leaveError.set(FAILED);
  }
  protected async saveNotice(): Promise<void> {
    if (this.leaveSaving()) return;
    const reason = this.leaveReason(); const d = this.lastDay(); if (!reason || !d) return;
    this.leaveSaving.set(true); this.clearLeave(); this.pageNote.set(null);
    const id = this.id();
    try { await this.svc.notice(id, { expected_version: this.person().version, reason, last_day: isoDate(d) }); if (id !== this.id()) return; this.noticeOpen.set(false); await this.reread(); }
    catch (e) { if (id === this.id()) await this.leaveFailed(e, 'notice'); }
    finally { this.leaveSaving.set(false); }
  }
  protected async saveWithdraw(): Promise<void> {
    if (this.leaveSaving()) return;
    this.leaveSaving.set(true); this.clearLeave(); this.pageNote.set(null);
    const id = this.id();
    try { await this.svc.withdrawNotice(id, this.person().version); if (id !== this.id()) return; this.withdrawOpen.set(false); await this.reread(); }
    catch (e) { if (id === this.id()) await this.leaveFailed(e, 'withdraw'); }
    finally { this.leaveSaving.set(false); }
  }
  protected async saveRehire(): Promise<void> {
    if (this.leaveSaving() || !this.samePerson()) return;
    const s = this.rehireStart(); if (!s) return;
    const job: Record<string, string> = {};
    for (const k of ['job_title', 'department'] as const) { const v = this.rj[k].trim(); if (v) job[k] = v; }
    const m = this.rehireManager(); if (m) job['manager_id'] = m.value;
    for (const k of ['location', 'work_type'] as const) { const v = this.rj[k].trim(); if (v) job[k] = v; }
    this.leaveSaving.set(true); this.clearLeave(); this.pageNote.set(null);
    const id = this.id();
    try {
      const a = await this.svc.rehire(id, { expected_version: this.person().version, start_date: isoDate(s), same_person: true, job });
      if (id !== this.id()) return;
      this.rehireOpen.set(false);
      if (a?.waiting_for_documents) this.pageNote.set('Their documents were never checked, so they stay a New employee until HR checks them.');
      await this.reread();
    } catch (e) { if (id === this.id()) await this.leaveFailed(e, 'rehire'); }
    finally { this.leaveSaving.set(false); }
  }

  protected readonly jobOpen = signal(false);
  protected readonly jobSaving = signal(false);
  protected readonly jobError = signal<string | null>(null);
  protected readonly jobProblems = signal<Record<string, string>>({});
  protected readonly sameDate = signal<string | null>(null);
  protected jd: JobDraft = { job_title: '', department: '', location: '', work_type: '' };
  private readonly edits = signal(0);
  protected readonly manager = signal<Option | null>(null);
  private managerChanged = false;
  protected readonly found = signal<Option[]>([]);
  protected readonly salaryOn = signal(false);
  protected readonly currency = signal('ZAR');
  protected readonly month = signal('');
  protected readonly annum = signal('');
  protected readonly when = signal<Date | null>(null);
  protected readonly reason = signal('Promotion');
  protected readonly reasons: Option[] = CHANGE_REASONS.map((r) => ({ value: r, label: r }));
  protected readonly currencies: Option[] = CURRENCIES.map((c) => ({ value: c, label: c }));
  protected readonly minDate = computed(() => shift(sastToday(), -3));
  protected readonly maxDate = computed(() => shift(sastToday(), 12));
  protected readonly past = computed(() => { const w = this.when(); return !!w && isoDate(w) < sastToday(); });
  protected readonly jobReady = computed(() => {
    this.edits();
    if (this.jobSaving()) return true;
    if (this.salaryOn()) return this.month().trim() !== '' || this.annum().trim() !== '';
    return this.jobDiff() !== null;
  });
  private findTimer?: ReturnType<typeof setTimeout>;

  constructor() {
    effect(() => { this.id(); void this.load(); });
    effect(() => { const t = this.query()?.get('tab'); this.tab.set(t && TAB_IDS.includes(t) ? t : 'overview'); });
    effect(() => { if (this.tab() === 'documents') void this.loadDocs(false); });
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    afterNextRender(() => host.addEventListener('click', (e) => this.crumbClick(e as MouseEvent), true));
  }

  protected ref(field: ShowField) {
    const r = this.rec();
    return { id: this.id(), field, currency: r?.hidden.salary.currency ?? null, after: (f: ShowField) => this.local.update((l) => [{ field: f, at: new Date().toISOString() }, ...l]) };
  }
  protected async load(): Promise<void> {
    const id = this.id();
    if (this.from === null) { this.from = (history.state as { from?: string } | null)?.from ?? ''; this.fromSet.set(this.from || null); }
    this.jobOpen.set(false); this.noticeOpen.set(false); this.withdrawOpen.set(false); this.rehireOpen.set(false); this.drawer.set(false);
    this.state.set('loading'); this.rec.set(null); this.detail.set(null); this.docs.set('idle'); this.asked = ''; this.local.set([]); this.pageNote.set(null);
    try {
      const r = await this.svc.load(id);
      if (id !== this.id()) return;
      this.rec.set(r);
      this.title.setTitle('Record · Naleko People');
      this.state.set('ready');
      if (r.person.status === 'NEW' && r.person.employee_id) void this.loadDocs(false);
    } catch (e) {
      if (id !== this.id()) return;
      this.title.setTitle('Record · Naleko People');
      this.state.set(e instanceof RecordError && e.reason === 'not-found' ? 'not-found' : 'failed');
    }
  }
  protected async loadDocs(again: boolean): Promise<void> {
    const eid = this.rec()?.person.employee_id;
    if (!this.rec()) return;
    if (!eid) { this.docs.set('none'); return; }
    if (!again && this.asked === eid) return;
    this.asked = eid;
    this.docs.set('loading');
    const id = this.id();
    try { const d = await this.detailSvc.load(eid); if (id !== this.id()) return; this.detail.set(d); this.docs.set('ready'); }
    catch { if (id !== this.id()) return; this.docs.set('failed'); this.asked = ''; }
  }
  protected decisionText(d: EmployeeDocument): string {
    if (!d.decision) return 'Not decided';
    return d.decidedAt ? `${DECISION_WORD[d.decision]}, ${this.dayOf(d.decidedAt)}` : DECISION_WORD[d.decision];
  }
  protected val(e: Event): string { return (e.target as HTMLInputElement).value; }
  protected dayText(iso: string) { return day(iso); }
  protected bump() { this.edits.update((n) => n + 1); }
  private person() { return this.rec()!.person; }
  private async reread(): Promise<void> {
    const id = this.id();
    try { const r = await this.svc.load(id); if (id === this.id()) this.rec.set(r); } catch { /* the page keeps what it shows */ }
  }
  private begin() { this.problems.set({}); }

  protected startContact() { const p = this.person(); this.cd = { phone: p.phone ?? '', personal_email: p.personal_email ?? '', address: p.address ?? '' }; this.begin(); }
  protected saveContact(card: PpSectionCard) {
    const p = this.person(); const set: PersonEdit = {};
    for (const k of ['phone', 'personal_email', 'address'] as const) { const v = this.cd[k].trim(); if (v !== (p[k] ?? '')) set[k] = v === '' ? null : v; }
    void this.sendEdit(card, set);
  }
  protected startContacts() {
    const list = (this.rec()!.emergency_contacts ?? []).map((c) => ({ name: c.name ?? '', relationship: c.relationship ?? '', phone: c.phone ?? '' }));
    this.ec.set(list.length ? list : [this.blank()]); this.begin();
  }
  protected saveContacts(card: PpSectionCard) {
    const now = this.ec().filter((c) => c.name.trim() || c.relationship.trim() || c.phone.trim()).map((c) => ({ name: c.name.trim(), ...(c.relationship.trim() ? { relationship: c.relationship.trim() } : {}), phone: c.phone.trim() }));
    const before = (this.rec()!.emergency_contacts ?? []).map((c) => ({ name: c.name ?? '', ...(c.relationship ? { relationship: c.relationship } : {}), phone: c.phone ?? '' }));
    void this.sendEdit(card, JSON.stringify(now) === JSON.stringify(before) ? {} : { emergency_contact: now });
  }
  protected startIdentity() {
    const p = this.person();
    this.idd = { first_name: p.first_name ?? '', last_name: p.last_name ?? '', preferred_name: p.preferred_name ?? '', date_of_birth: p.date_of_birth ? local(p.date_of_birth) : null, staff_number: p.staff_number ?? '' };
    this.begin();
  }
  protected saveIdentity(card: PpSectionCard) {
    const p = this.person(); const set: PersonEdit = {};
    for (const k of ['first_name', 'last_name', 'preferred_name', 'staff_number'] as const) { const v = this.idd[k].trim(); if (v !== (p[k] ?? '')) set[k] = v === '' ? null : v; }
    const dob = this.idd.date_of_birth ? isoDate(this.idd.date_of_birth) : null;
    if (dob !== (p.date_of_birth ?? null)) set.date_of_birth = dob;
    void this.sendEdit(card, set);
  }
  private async sendEdit(card: PpSectionCard, set: PersonEdit): Promise<void> {
    if (Object.keys(set).length === 0) { card.saved(); return; }
    const id = this.id();
    try {
      const a = await this.svc.update(id, this.person().version, set);
      if (id !== this.id()) return;
      this.rec.update((r) => r ? { ...r, person: { ...r.person, version: a.version } } : r);
      this.problems.set({});
      await this.reread();
      card.saved();
    } catch (e) {
      if (id !== this.id()) return;
      const err = e instanceof SaveError ? e : new SaveError(0, {});
      if (pausedRefusal(err.status, err.body)) { this.paused.set(true); card.saved(); return; }
      if (err.status === 409 && err.body['error'] === 'CHANGED') { await this.reread(); this.problems.set({}); card.changedElsewhere(); return; }
      if (err.status === 400 && err.body['error'] === 'BAD_VALUE' && typeof err.body['field'] === 'string') {
        const f = err.body['field'] as string;
        this.problems.set({ [f]: FIELD_LINE[f] ?? FAILED });
      }
      card.failed();
    }
  }

  protected openJob() {
    const p = this.person();
    this.jd = { job_title: p.job_title ?? '', department: p.department ?? '', location: p.location ?? '', work_type: p.work_type ?? '' };
    this.manager.set(p.manager_name ? { value: '__current', label: p.manager_name } : null); this.managerChanged = false;
    this.found.set([]); this.salaryOn.set(false); this.month.set(''); this.annum.set('');
    this.currency.set(this.rec()!.hidden.salary.currency && CURRENCIES.includes(this.rec()!.hidden.salary.currency!) ? this.rec()!.hidden.salary.currency! : 'ZAR');
    this.when.set(local(sastToday())); this.reason.set('Promotion');
    this.jobError.set(null); this.jobProblems.set({}); this.sameDate.set(null); this.jobSaving.set(false); this.bump();
    this.jobOpen.set(true);
  }
  protected find(q: string) {
    clearTimeout(this.findTimer);
    const t = q.trim(); if (!t) { this.found.set([]); return; }
    this.findTimer = setTimeout(async () => {
      try {
        const a = await this.peopleSvc.list({ q: t, status: 'all' });
        this.found.set(a.people.filter((x) => x.person_id !== this.id() && (x.status === 'ACTIVE' || x.status === 'ON_NOTICE'))
          .map((x) => ({ value: x.person_id, label: `${x.preferred_name || x.first_name} ${x.last_name}`.trim(), description: x.job_title ?? undefined })));
      } catch { this.found.set([]); }
    }, 300);
  }
  protected pickManager(o: Option | null) { this.manager.set(o); this.managerChanged = true; this.bump(); }
  protected noManager() { this.manager.set(null); this.managerChanged = true; this.bump(); }
  private jobDiff(): JobChange['job'] | null {
    const p = this.rec()?.person; if (!p) return null;
    const job: NonNullable<JobChange['job']> = {};
    for (const k of ['job_title', 'department', 'location', 'work_type'] as const) { const v = this.jd[k].trim(); if (v !== (p[k] ?? '')) job[k] = v === '' ? null : v; }
    if (this.managerChanged) {
      const m = this.manager();
      if (!m && p.manager_name) job.manager_id = null;
      else if (m && m.value !== '__current') job.manager_id = m.value;
    }
    return Object.keys(job).length ? job : null;
  }
  protected replace() { void this.saveJob(true); }
  protected async saveJob(replace = false): Promise<void> {
    if (this.jobSaving() || !this.jobReady()) return;
    const w = this.when(); if (!w) return;
    const body: JobChange = { expected_version: this.person().version, effective_from: isoDate(w), reason: this.reason() };
    if (replace) body.replace = true;
    const job = this.jobDiff(); if (job) body.job = job;
    if (this.salaryOn()) {
      const amounts: { period: 'month' | 'annum'; value: string }[] = [];
      if (this.month().trim()) amounts.push({ period: 'month', value: this.month().trim() });
      if (this.annum().trim()) amounts.push({ period: 'annum', value: this.annum().trim() });
      body.salary = { currency: this.currency(), amounts };
    }
    this.jobSaving.set(true); this.jobError.set(null); this.jobProblems.set({}); this.sameDate.set(null);
    const id = this.id();
    try {
      await this.svc.changeJob(id, body);
      this.jobSaving.set(false); if (id !== this.id()) return; this.jobOpen.set(false);
      await this.reread();
    } catch (e) {
      this.jobSaving.set(false);
      if (id !== this.id()) return;
      const err = e instanceof SaveError ? e : new SaveError(0, {});
      if (pausedRefusal(err.status, err.body)) { this.paused.set(true); this.jobOpen.set(false); return; }
      const code = String(err.body['error'] ?? '');
      if (code === 'SAME_DATE') { this.sameDate.set(body.effective_from); return; }
      if (code === 'FUTURE_LINE_EXISTS') { this.jobError.set(`There is already a planned change on ${day(String(err.body['effective_from']))}. You can change it by choosing that date, or add another once it has taken effect.`); return; }
      if (code === 'CHANGED') { await this.reread(); return; }
      if (code === 'BAD_VALUE' && err.body['field'] === 'amounts') { this.jobProblems.set({ amounts: FIELD_LINE['amounts']! }); return; }
      this.jobError.set(JOB_ERROR[code] ?? FAILED);
    }
  }

  protected crumbClick(e: MouseEvent) {
    const a = (e.target as HTMLElement).closest('a');
    if (a && a.closest('nav[aria-label="Breadcrumb"]') && a.textContent?.trim() === 'People' && this.fromSet()) { e.preventDefault(); e.stopPropagation(); void this.router.navigateByUrl(this.fromSet()!); }
  }
  protected back(e: Event) { e.preventDefault(); void this.router.navigateByUrl(this.listUrl()); }
}
