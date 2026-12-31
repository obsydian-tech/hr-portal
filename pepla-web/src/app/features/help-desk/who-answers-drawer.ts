import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal, type OnInit } from '@angular/core';
import { HelpDeskSettingsService, type Found, type Group, type Setting, type Topic } from '../../core/help-desk-settings.service';
import { HrQuestionsService, type HrOne } from '../../core/hr-questions.service';
import { PpButton, PpDrawer, PpDrawerFooter, PpField, PpInlineMessage, PpSectionMessage, PpSectionMessageActions, PpSelect, PpSkeleton, PpSkeletonGroup, type Option } from '../../ds';
import { Q } from './hr-question-words';
import { PersonSearch } from './person-search';
import { CHANGED, errorOf } from './question-parts';

/** NH-466, the topic, and who answers. */
@Component({
  selector: 'app-hd-who-answers', imports: [PersonSearch, PpButton, PpDrawer, PpDrawerFooter, PpField, PpInlineMessage, PpSectionMessage, PpSectionMessageActions, PpSelect, PpSkeleton, PpSkeletonGroup], changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <pp-drawer [open]="isOpen()" (closed)="closed.emit()" [heading]="w.choose" [description]="w.canRead">
      <div class="pp-stack pp-gap-200">
        @if (state() === 'failed') { <pp-section-message tone="danger" [heading]="w.wrong"><pp-section-message-actions><button ppButton type="button" (click)="load()">{{ w.again }}</button></pp-section-message-actions></pp-section-message> }
        @else if (state() === 'loading') { <pp-skeleton-group label="Loading"><pp-skeleton shape="text" /></pp-skeleton-group> }
        @else {
          <pp-field [label]="w.topic"><pp-select [options]="topicOptions()" [value]="topic()" (valueChange)="pickTopic($event)" /></pp-field>
          <pp-field [label]="w.who"><pp-select [options]="whoOptions()" [value]="who()" (valueChange)="whoPick.set($event ?? 'own')" /></pp-field>
          @if (who() === 'search') {
            @if (q().limited) { <pp-field [label]="w.aPerson" [error]="problem()"><pp-select placeholder=" " [options]="onLimit()" [value]="chosen()" (valueChange)="chosen.set($event)" /></pp-field> }
            @else { <app-hd-person-search [without]="q().person.person_id ?? null" [error]="problem()" [value]="option()" (picked)="found.set($event)" /> }
          }
          @if (note(); as n) { <pp-inline-message tone="error" role="alert">{{ n }}</pp-inline-message> }
        }
      </div>
      <pp-drawer-footer>
        <button ppButton type="button" (click)="closed.emit()">{{ w.cancel }}</button>
        <button ppButton appearance="primary" type="button" [disabled]="state() !== 'ready'" [busy]="saving()" (click)="save()">{{ w.save }}</button>
      </pp-drawer-footer>
    </pp-drawer>
  `,
  styles: ':host { overflow-wrap: anywhere; }',
})
export class WhoAnswersDrawer implements OnInit {
  private readonly api = inject(HrQuestionsService);
  private readonly settings = inject(HelpDeskSettingsService);
  readonly q = input.required<HrOne>();
  readonly closed = output<void>();
  readonly saved = output<{ question: HrOne; name: string | null }>();
  readonly changed = output<HrOne>();
  readonly gone = output<void>();
  protected readonly w = Q;
  protected readonly isOpen = signal(false);
  protected readonly state = signal<'loading' | 'ready' | 'failed'>('loading');
  protected readonly saving = signal(false);
  protected readonly note = signal<string | null>(null);
  protected readonly problem = signal<string | null>(null);
  /** Only what the person changed is sent; whatever they did not touch follows the question as it is now, also after a 409. */
  private readonly topicPick = signal<string | null>(null);
  protected readonly whoPick = signal<string | null>(null);
  protected readonly topic = computed(() => this.topicPick() ?? this.q().topic?.id ?? '');
  protected readonly who = computed(() => this.whoPick() ?? (this.handed() && this.topic() === (this.q().topic?.id ?? '') ? 'now' : 'own'));
  protected readonly found = signal<Found | null>(null);
  protected readonly chosen = signal<string | null>(null);
  protected readonly onLimit = signal<Option[]>([]);
  private readonly setting = signal<Setting<{ topics: Topic[] }> | null>(null);
  private readonly groups = signal<Group[]>([]);
  protected readonly option = computed<Option | null>(() => { const p = this.found(); return p ? { value: p.person_id, label: p.name } : null; });
  protected readonly topicOptions = computed<Option[]>(() => {
    const now = this.q().topic;
    const all = (this.setting()?.value.topics ?? []).filter((t) => t.shown && t.id !== 'private').map((t) => ({ value: t.id!, label: t.name }));
    return [...(now ? (all.some((t) => t.value === now.id) ? [] : [{ value: now.id, label: now.name ?? Q.noTopic }]) : [{ value: '', label: Q.noTopic }]), ...all];
  });
  /** The topic's own answerer; who the question is with already, when that is somebody else. */
  private readonly own = computed(() => {
    const a = this.setting()?.value.topics.find((t) => t.id === this.topic())?.answerers[0];
    return a ? { id: a.id, name: a.kind === 'person' ? this.setting()?.people?.[a.id]?.name : this.groups().find((g) => g.id === a.id)?.name } : null;
  });
  /** Who the question is with when that is not the answerer of the topic it is under now. */
  private readonly handed = computed(() => {
    const a = this.q().answered_by;
    const own = this.setting()?.value.topics.find((t) => t.id === (this.q().topic?.id ?? ''))?.answerers[0];
    return a.kind === 'person' && a.id && a.id !== own?.id ? a : null;
  });
  protected readonly whoOptions = computed<Option[]>(() => {
    const same = this.topic() === (this.q().topic?.id ?? '');
    const h = this.handed();
    const label = same && this.q().answered_by.kind === 'hr' ? Q.everyone : this.own()?.name ?? Q.everyone;
    return [{ value: 'own', label }, ...(same && h ? [{ value: 'now', label: h.name! }] : []), { value: 'search', label: Q.aPerson }];
  });

  ngOnInit() { void this.load(); setTimeout(() => this.isOpen.set(true)); }
  protected async load() {
    this.state.set('loading');
    const [t, g, full] = await Promise.all([this.settings.read<{ topics: Topic[] }>('topics'), this.settings.read<{ groups: Group[] }>('groups'), this.q().limited ? this.api.one(this.q().id, true).catch(() => null) : this.q()]);
    if (!t || !g || !full) return this.state.set('failed');
    this.setting.set(t); this.groups.set(g.value.groups);
    this.onLimit.set((full.choose ?? []).filter((c) => c.on_limit).map((c) => ({ value: c.person_id, label: c.name, description: c.job_title ?? undefined })));
    this.state.set('ready');
  }
  protected pickTopic(v: string | null) { if (this.who() === 'now') this.whoPick.set('own'); this.topicPick.set(v ?? ''); }
  protected async save() {
    if (this.saving()) return;
    this.note.set(null); this.problem.set(null);
    const q = this.q();
    const person = this.who() === 'search' ? (q.limited ? this.chosen() : this.found()?.person_id ?? null) : this.who() === 'now' ? this.handed()?.id ?? null : null;
    if (this.who() === 'search' && !person) return this.problem.set('This is required');
    const moved = this.topicPick() !== null && this.topicPick() !== (q.topic?.id ?? '');
    const other = moved || this.whoPick() !== null;
    if (!other) return this.closed.emit();
    this.saving.set(true);
    try {
      const next = (await this.api.act(q.id, 'assign', { version: q.version, person_id: person, ...(moved ? { topic_id: this.topic() } : {}) })) as HrOne;
      this.saved.emit({ question: next, name: this.found()?.name ?? this.onLimit().find((o) => o.value === person)?.label ?? null });
    } catch (e) {
      const { status, error } = errorOf(e);
      if (status === 404 || status === 403) return this.gone.emit();
      if (error === 'STALE_VERSION') { this.changed.emit((e as { error: { question: HrOne } }).error.question); this.note.set(CHANGED); } else this.note.set(Q.notSaved);
    }
    this.saving.set(false);
  }
}
