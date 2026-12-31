import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal, type OnInit } from '@angular/core';
import { HrQuestionsService, type HrOne } from '../../core/hr-questions.service';
import { PpButton, PpCheckbox, PpDrawer, PpDrawerFooter, PpInlineMessage, PpRadioGroup, PpSectionMessage, PpSectionMessageActions, PpSkeleton, PpSkeletonGroup, type Option } from '../../ds';
import { Q } from './hr-question-words';
import { CHANGED, errorOf } from './question-parts';

/** NH-466, who can see it. */
@Component({
  selector: 'app-hd-limit', imports: [PpButton, PpCheckbox, PpDrawer, PpDrawerFooter, PpInlineMessage, PpRadioGroup, PpSectionMessage, PpSectionMessageActions, PpSkeleton, PpSkeletonGroup], changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <pp-drawer [open]="isOpen()" (closed)="closed.emit()" [heading]="w.limit">
      <div class="pp-stack pp-gap-200">
        @if (state() === 'failed') { <pp-section-message tone="danger" [heading]="w.wrong"><pp-section-message-actions><button ppButton type="button" (click)="load()">{{ w.again }}</button></pp-section-message-actions></pp-section-message> }
        @else if (state() === 'loading') { <pp-skeleton-group label="Loading"><pp-skeleton shape="text" /></pp-skeleton-group> }
        @else {
          <pp-radio-group [attr.aria-label]="w.limit" [options]="ways" [value]="way()" (valueChange)="wayPick.set($event ?? 'all')" />
          @if (way() === 'only') {
            <div role="group" [attr.aria-label]="w.onlyThese" class="pp-stack pp-gap-100">
              @for (c of people(); track c.person_id) { <pp-checkbox [label]="c.name" [description]="c.job_title ?? undefined" [value]="ticked().has(c.person_id)" (valueChange)="tick(c.person_id, !!$event)" /> }
            </div>
            <pp-inline-message>{{ w.already }}</pp-inline-message>
            @if (offMe()) { <pp-inline-message tone="warning" role="status">{{ w.notYou }}</pp-inline-message> }
          }
          @if (note(); as n) { <pp-inline-message tone="error" role="alert">{{ n }}</pp-inline-message> }
        }
      </div>
      <pp-drawer-footer>
        <button ppButton type="button" (click)="closed.emit()">{{ w.cancel }}</button>
        <button ppButton appearance="primary" type="button" [disabled]="state() !== 'ready' || (way() === 'only' && !ticked().size)" [busy]="saving()" (click)="save()">{{ w.save }}</button>
      </pp-drawer-footer>
    </pp-drawer>
  `,
  styles: ':host { overflow-wrap: anywhere; }',
})
export class LimitDrawer implements OnInit {
  private readonly api = inject(HrQuestionsService);
  readonly q = input.required<HrOne>();
  readonly closed = output<void>();
  readonly saved = output<HrOne | null>();
  readonly changed = output<HrOne>();
  readonly gone = output<void>();
  protected readonly w = Q;
  protected readonly ways: Option[] = [{ value: 'all', label: Q.everyone }, { value: 'only', label: Q.onlyThese }];
  protected readonly isOpen = signal(false);
  protected readonly state = signal<'loading' | 'ready' | 'failed'>('loading');
  protected readonly saving = signal(false);
  protected readonly note = signal<string | null>(null);
  /** The question as the server has it now; what the person did not touch follows it, also after a 409. */
  private readonly base = signal<HrOne | null>(null);
  protected readonly wayPick = signal<string | null>(null);
  /** Only the boxes the person changed; every other box follows the question. */
  private readonly tickPick = signal<ReadonlyMap<string, boolean>>(new Map());
  protected readonly way = computed(() => this.wayPick() ?? (this.base()?.limited ? 'only' : 'all'));
  protected readonly people = computed<NonNullable<HrOne['choose']>>(() => this.base()?.choose ?? []);
  private readonly onLimit = computed<ReadonlySet<string>>(() => new Set(this.people().filter((c) => c.on_limit).map((c) => c.person_id)));
  protected readonly ticked = computed<ReadonlySet<string>>(() => new Set(this.people().map((p) => p.person_id).filter((id) => this.tickPick().get(id) ?? this.onLimit().has(id))));
  protected readonly offMe = computed(() => this.ticked().size > 0 && !this.people().some((p) => p.you && this.ticked().has(p.person_id)));

  ngOnInit() { void this.load(); setTimeout(() => this.isOpen.set(true)); }
  protected async load() {
    this.state.set('loading');
    try {
      this.base.set(await this.api.one(this.q().id, true));
      this.state.set('ready');
    } catch (e) { if ([403, 404].includes(errorOf(e).status)) this.gone.emit(); else this.state.set('failed'); }
  }
  protected tick(id: string, on: boolean) { this.tickPick.update((m) => new Map(m).set(id, on)); }
  protected async save() {
    if (this.saving()) return;
    this.note.set(null);
    if (this.way() === 'only' && !this.ticked().size) return;
    const people = this.way() === 'all' ? null : [...this.ticked()];
    const was = this.base()?.limited ? [...this.onLimit()] : null;
    const same = people === null ? was === null : was !== null && people.length === was.length && people.every((p) => was.includes(p));
    if (same) return this.closed.emit();
    this.saving.set(true);
    try {
      const next = await this.api.act(this.q().id, 'limit', { version: this.q().version, people });
      this.saved.emit('id' in next ? (next as HrOne) : null);
    } catch (e) {
      const { status, error } = errorOf(e);
      if (status === 404 || status === 403) return this.gone.emit();
      if (error === 'STALE_VERSION') {
        this.changed.emit((e as { error: { question: HrOne } }).error.question);
        this.note.set(CHANGED);
        try { this.base.set(await this.api.one(this.q().id, true)); } catch (e2) { if ([403, 404].includes(errorOf(e2).status)) return this.gone.emit(); this.state.set('failed'); }
      } else this.note.set(Q.notSaved);
    }
    this.saving.set(false);
  }
}
