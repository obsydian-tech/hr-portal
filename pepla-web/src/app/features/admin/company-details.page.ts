import { CompanyService } from '../../core/company.service';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import {
  PpAuditEvent, PpAuditLog, PpButton, PpCard, PpDescriptionList, PpField, PpFlags, PpPageHeader, PpSectionCard, PpSectionEdit, PpSectionMessage, PpSectionMessageActions,
  PpSectionView, PpSelect, PpSkeleton, PpSkeletonGroup, PpTextField, type DlItem, type Option,
} from '../../ds';
import { CompanyDetailsService, type CompanyDetails, type DetailsField, type DetailsHistory } from '../../core/admin/company-details.service';

/** Every sentence on this page is a word of the NH-391 Words table (W-391.1 to W-391.9); the server's own words (W-391.10) come with its answer. */
const W = {
  page: 'Company',
  card: 'Company details',
  cardNote: 'Your people see this name in the header and in every email.',
  changes: 'Changes',
  changesNote: 'Every change, who made it and when. Only Administrators see this.',
  saved: 'Company details saved',
  notAdded: 'Not added yet',
  noChanges: 'No changes yet',
  loadFail: 'Company details could not be loaded.',
  tryAgain: 'Try again',
  chooseRange: 'Choose a range.',
  unknownActor: 'An Administrator',
  created: 'Naleko',
} as const;

const LABEL: Record<DetailsField, string> = { name: 'Company name', country: 'Country', registration_number: 'Registration number', address: 'Address', size: 'Company size' };
const COUNTRIES: Option[] = [{ value: 'ZA', label: 'South Africa' }, { value: 'ZW', label: 'Zimbabwe' }, { value: 'ZM', label: 'Zambia' }];
const SIZES: Option[] = [
  { value: 'MICRO', label: 'Micro, 1 to 50 people' }, { value: 'SMALL', label: 'Small, 51 to 200 people' },
  { value: 'MEDIUM', label: 'Medium, 201 to 500 people' }, { value: 'LARGE', label: 'Large, over 500 people' },
];
const SAST_HOURS = 2;

/** A value in words (country and size), as it is drawn in the view and in the Changes lines. */
function words(field: DetailsField, value: string | null): string | null {
  if (value === null || value === '') return null;
  if (field === 'country') return COUNTRIES.find((o) => o.value === value)?.label ?? value;
  if (field === 'size') return SIZES.find((o) => o.value === value)?.label ?? value;
  return value;
}
/** The time as the audit row draws it, in South African time whatever the browser's: the same clock face, read as local. */
const sast = (iso: string): string => new Date(Date.parse(iso) + SAST_HOURS * 3600 * 1000).toISOString().slice(0, 19);

type Line = { key: string; actor: string; sentence: string; at: string };

/** NH-391 step B (MT-05): the Company page. The Administrator sees and changes the company's details, and reads the Changes list. */
@Component({
  selector: 'app-company-details',
  imports: [
    PpAuditEvent, PpAuditLog, PpButton, PpCard, PpDescriptionList, PpField, PpPageHeader, PpSectionCard, PpSectionEdit, PpSectionMessage, PpSectionMessageActions, PpSectionView,
    PpSelect, PpSkeleton, PpSkeletonGroup, PpTextField,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="pp-stack pp-gap-300">
      <pp-page-header [heading]="w.page" />
      @switch (svc.state()) {
        @case ('failed') {
          <pp-section-message tone="danger" [heading]="w.loadFail">
            <pp-section-message-actions><button ppButton type="button" (click)="load()">{{ w.tryAgain }}</button></pp-section-message-actions>
          </pp-section-message>
        }
        @case ('ready') {
          <div class="pp-columns pp-columns--even">
            <div class="pp-stack pp-gap-200">
              <pp-section-card [heading]="w.card" [note]="w.cardNote" [editable]="!paused()" (editing)="start()" (save)="save(card)" #card>
                <ng-template ppSectionView>
                  <pp-description-list [items]="items()" />
                </ng-template>
                <ng-template ppSectionEdit>
                  <pp-field [label]="label.name" [required]="true" [error]="problems()['name']">
                    <input ppTextField autocomplete="organization" [value]="dr.name" (input)="dr.name = val($event)" />
                  </pp-field>
                  <pp-field [label]="label.country" [error]="problems()['country']">
                    <pp-select [options]="countries" [value]="dr.country || null" (valueChange)="dr.country = $event ?? ''" />
                  </pp-field>
                  <pp-field [label]="label.registration_number" [error]="problems()['registration_number']">
                    <input ppTextField autocomplete="off" [value]="dr.registration_number" (input)="dr.registration_number = val($event)" />
                  </pp-field>
                  <pp-field [label]="label.address" [error]="problems()['address']">
                    <input ppTextField autocomplete="street-address" [value]="dr.address" (input)="dr.address = val($event)" />
                  </pp-field>
                  <pp-field [label]="label.size" [error]="problems()['size']">
                    <pp-select [options]="sizes" [placeholder]="noSize ? w.chooseRange : undefined" [value]="dr.size || null" (valueChange)="dr.size = $event ?? ''" />
                  </pp-field>
                </ng-template>
              </pp-section-card>
            </div>
            <div class="pp-stack pp-gap-200">
              <pp-card [heading]="w.changes" [subheading]="w.changesNote" [level]="2">
                @if (lines().length) {
                  <ul ppAuditLog label="Changes">
                    @for (l of lines(); track l.key) {
                      <li ppAuditEvent [actor]="l.actor" [sentence]="l.sentence" [at]="l.at" where="Company"></li>
                    }
                  </ul>
                } @else {
                  <p class="pp-text">{{ w.noChanges }}</p>
                }
              </pp-card>
            </div>
          </div>
        }
        @default {
          <pp-skeleton-group label="Loading the company details" class="pp-stack pp-gap-200">
            <pp-skeleton shape="heading" width="40%" /><pp-skeleton shape="text" width="60%" /><pp-skeleton shape="card" />
          </pp-skeleton-group>
        }
      }
    </div>
  `,
})
export class CompanyDetailsPage {
  protected readonly paused = inject(CompanyService).paused;
  protected readonly svc = inject(CompanyDetailsService);
  private readonly flags = inject(PpFlags);
  protected readonly w = W;
  protected readonly label = LABEL;
  protected readonly countries = COUNTRIES;
  protected readonly sizes = SIZES;
  protected readonly problems = signal<Partial<Record<DetailsField, string>>>({});
  /** The draft the open card holds: a plain object the fields write into, so a key press never rebuilds a field. */
  protected dr = { name: '', country: '', registration_number: '', address: '', size: '' };
  /** "Choose a range." is offered only while the card has no size. */
  protected noSize = false;

  protected readonly items = computed<DlItem[]>(() => {
    const d = this.svc.answer()?.details;
    return d ? (Object.keys(LABEL) as DetailsField[]).map((f) => ({ term: LABEL[f], value: words(f, d[f]) ?? W.notAdded })) : [];
  });

  protected readonly lines = computed<Line[]>(() => {
    const a = this.svc.answer();
    if (!a) return [];
    const company = a.details.name ?? '';
    return a.history.flatMap((h, i) => lineOf(h, i, company));
  });

  constructor() { void this.load(); }

  protected load(): Promise<void> { return this.svc.load(); }
  protected val(e: Event): string { return (e.target as HTMLInputElement).value; }

  protected start(): void {
    const d = this.svc.answer()!.details;
    this.dr = { name: d.name ?? '', country: d.country ?? '', registration_number: d.registration_number ?? '', address: d.address ?? '', size: d.size ?? '' };
    this.noSize = !d.size;
    this.problems.set({});
  }

  protected async save(card: PpSectionCard): Promise<void> {
    const a = this.svc.answer();
    if (!a) { card.failed(); return; }
    const r = await this.svc.save({
      version: a.version, name: this.dr.name, country: this.dr.country || null,
      registration_number: this.dr.registration_number, address: this.dr.address, size: this.dr.size || null,
    });
    switch (r.kind) {
      case 'saved':
        this.problems.set({});
        card.saved();
        this.flags.show({ tone: 'success', title: W.saved });
        break;
      case 'changed': this.problems.set({}); card.changedElsewhere(); break;
      case 'problems': this.problems.set(r.problems); card.failed(); break;
      case 'failed': card.failed(); break;
      case 'paused': this.paused.set(true); card.saved(); break;
      case 'dropped': break;
    }
  }
}

/** One line for each changed field of a save (journey 4 draws one change per line), in the sentences of W-391.5. */
function lineOf(h: DetailsHistory, i: number, company: string): Line[] {
  if (h.kind === 'CREATED') return [{ key: `${i}`, actor: W.created, sentence: `created ${company} after the onboarding call`, at: sast(h.at) }];
  return h.changes.map((c, j) => {
    // NH-393: the logo line never shows the stored ids (W-393.4); an added logo has no old id, a removed one no new id.
    if ((c.field as string) === 'logo') {
      const sentence = c.to === null ? 'removed the logo' : c.from === null ? 'added the logo' : 'replaced the logo';
      return { key: `${i}.${j}`, actor: h.who ?? W.unknownActor, sentence, at: sast(h.at) };
    }
    // NH-392: the colour is a change line too; the API types name five fields, the answer may also carry this one.
    const field = (c.field as string) === 'colour' ? 'colour' : LABEL[c.field].toLowerCase();
    const from = words(c.field, c.from);
    const to = words(c.field, c.to);
    const sentence = to === null ? `removed the ${field}` : from === null ? `set the ${field} to "${to}"` : `changed the ${field} from "${from}" to "${to}"`;
    return { key: `${i}.${j}`, actor: h.who ?? W.unknownActor, sentence, at: sast(h.at) };
  });
}
