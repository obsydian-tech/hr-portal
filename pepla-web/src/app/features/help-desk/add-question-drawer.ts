import { ChangeDetectionStrategy, Component, OnInit, computed, inject, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { HelpDeskSettingsService, type Found, type Group, type Setting, type Topic } from '../../core/help-desk-settings.service';
import { HrQuestionsService } from '../../core/hr-questions.service';
import { PpButton, PpDrawer, PpDrawerFooter, PpField, PpInlineMessage, PpLink, PpSectionMessage, PpSectionMessageActions, PpSelect, PpSkeleton, PpSkeletonGroup, PpTextarea, type Option } from '../../ds';
import { Q, firstOf } from './hr-question-words';
import { PersonSearch } from './person-search';
import { NOT_SENT, clean, errorOf, newRequest, wordsProblem } from './question-parts';

/** NH-467: a question HR adds for somebody who phoned, walked in, or cannot sign in. */
@Component({
  selector: 'app-hd-add-question',
  imports: [PersonSearch, PpButton, PpDrawer, PpDrawerFooter, PpField, PpInlineMessage, PpLink, PpSectionMessage, PpSectionMessageActions, PpSelect, PpSkeleton, PpSkeletonGroup, PpTextarea, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <pp-drawer [open]="isOpen()" (closed)="closed.emit()" heading="Add a question for someone" description="For people who phoned, walked in, or cannot sign in.">
      <div class="pp-stack pp-gap-200">
        @if (state() === 'failed') { <pp-section-message tone="danger" [heading]="w.wrong"><pp-section-message-actions><button ppButton type="button" (click)="load()">{{ w.again }}</button></pp-section-message-actions></pp-section-message> }
        @else if (state() === 'loading') { <pp-skeleton-group label="Loading"><pp-skeleton shape="text" /></pp-skeleton-group> }
        @else if (noList(); as n) {
          <pp-inline-message tone="warning" role="status">{{ w.noList(n) }}</pp-inline-message>
          <div><button ppButton type="button" (click)="copy()">{{ copied() ? w.copied : w.copy }}</button></div>
        } @else {
          <app-hd-person-search data-asker label="Who is asking?" [anyone]="true" [error]="errors().person ?? null" [value]="askerOption()" (picked)="pickAsker($event)" />
          @if (reach(); as r) { <pp-inline-message tone="warning" role="status">{{ r }}</pp-inline-message> }
          @if (own_name()) { <pp-inline-message tone="error" role="alert">You cannot add a question for yourself. Use <a ppLink routerLink="/ask-hr">Ask HR</a>.</pp-inline-message> }
          <pp-field label="What did they ask?" [error]="errors().words"><textarea ppTextarea data-words rows="5" autocomplete="off" [readOnly]="saving()" [value]="words()" (input)="words.set($any($event.target).value)"></textarea></pp-field>
          <pp-field [label]="w.topic"><pp-select [options]="topicOptions()" [value]="topic()" (valueChange)="topic.set($event ?? '')" /></pp-field>
          <pp-field [label]="w.who"><pp-select [options]="whoOptions()" [value]="who()" (valueChange)="who.set($any($event) ?? 'own')" /></pp-field>
          @if (who() === 'search') { <app-hd-person-search [without]="asker()?.person_id ?? null" [error]="errors().answerer ?? null" [value]="answererOption()" (picked)="answerer.set($event)" /> }
          @if (note(); as n) { <pp-inline-message tone="error" role="alert">{{ n }}</pp-inline-message> }
        }
      </div>
      <pp-drawer-footer>
        @if (!noList()) {
          <button ppButton type="button" (click)="closed.emit()">{{ w.cancel }}</button>
          <button ppButton appearance="primary" type="button" [disabled]="state() !== 'ready'" [busy]="saving()" (click)="add()">Add the question</button>
        }
      </pp-drawer-footer>
    </pp-drawer>
  `,
  styles: ':host { overflow-wrap: anywhere; }',
})
export class AddQuestionDrawer implements OnInit {
  private readonly api = inject(HrQuestionsService);
  private readonly settings = inject(HelpDeskSettingsService);
  readonly closed = output<void>();
  /** The question is there: the list and the counts are read again. */
  readonly added = output<void>();
  protected readonly w = Q;
  protected readonly isOpen = signal(false);
  protected readonly state = signal<'loading' | 'ready' | 'failed'>('loading');
  protected readonly saving = signal(false);
  protected readonly asker = signal<Found | null>(null);
  protected readonly words = signal('');
  protected readonly topic = signal('');
  protected readonly who = signal<'own' | 'search'>('own');
  protected readonly answerer = signal<Found | null>(null);
  protected readonly errors = signal<Partial<Record<'person' | 'words' | 'answerer', string>>>({});
  protected readonly note = signal<string | null>(null);
  protected readonly own_name = signal(false);
  protected readonly noList = signal<string | null>(null);
  protected readonly copied = signal(false);
  private readonly setting = signal<Setting<{ topics: Topic[] }> | null>(null);
  private readonly groups = signal<Group[]>([]);
  private request = newRequest();
  private id = '';
  protected readonly askerOption = computed<Option | null>(() => { const p = this.asker(); return p ? { value: p.person_id, label: p.job_title ? `${p.name}, ${p.job_title}` : p.name } : null; });
  protected readonly answererOption = computed<Option | null>(() => { const p = this.answerer(); return p ? { value: p.person_id, label: p.name } : null; });
  /** They cannot be reached by HR's reply. Nothing is said about somebody without a name: there are no agreed words for that. */
  protected readonly reach = computed(() => {
    const p = this.asker();
    const first = firstOf(p?.name);
    if (!p || !first) return null;
    return p.has_email === false ? `${first} has no email address. Give them the answer yourself.` : !p.sign_in ? `${first} cannot sign in yet. Give them the answer yourself.` : null;
  });
  protected readonly topicOptions = computed<Option[]>(() => [{ value: '', label: Q.noTopic }, ...(this.setting()?.value.topics ?? []).filter((t) => t.shown && t.id !== 'private').map((t) => ({ value: t.id!, label: t.name }))]);
  /** The topic's own answerer, or everyone in HR: it follows the topic until HR chooses somebody. */
  protected readonly whoOptions = computed<Option[]>(() => {
    const a = this.setting()?.value.topics.find((t) => t.id === this.topic())?.answerers[0];
    const own = a ? (a.kind === 'person' ? this.setting()?.people?.[a.id]?.name : this.groups().find((g) => g.id === a.id)?.name) : null;
    return [{ value: 'own', label: own ?? Q.everyone }, { value: 'search', label: Q.aPerson }];
  });

  ngOnInit() { void this.load(); setTimeout(() => this.isOpen.set(true)); }
  protected async load(): Promise<void> {
    this.state.set('loading');
    const [t, g] = await Promise.all([this.settings.read<{ topics: Topic[] }>('topics'), this.settings.read<{ groups: Group[] }>('groups')]);
    if (!t || !g) return this.state.set('failed');
    this.setting.set(t);
    this.groups.set(g.value.groups);
    this.state.set('ready');
  }
  protected pickAsker(p: Found | null): void {
    this.asker.set(p);
    this.own_name.set(false);
    this.errors.update((e) => ({ ...e, person: undefined }));
    // The person who asks cannot also be the one who answers.
    if (p && this.answerer()?.person_id === p.person_id) this.answerer.set(null);
  }
  protected async add(): Promise<void> {
    if (this.saving()) return;
    const words = clean(this.words());
    const answerer = this.who() === 'search' ? this.answerer()?.person_id ?? null : null;
    const e = { person: this.asker() ? undefined : 'This is required', words: wordsProblem(words) ?? undefined, answerer: this.who() === 'search' && !answerer ? 'This is required' : undefined };
    this.errors.set(e);
    this.note.set(null);
    this.own_name.set(false);
    if (e.person || e.words || e.answerer) {
      const first = e.person ? '[data-asker] input' : e.words ? '[data-words]' : null;
      if (first) setTimeout(() => document.querySelector<HTMLElement>(`.pp-drawer ${first}`)?.focus());
      return;
    }
    this.saving.set(true);
    try {
      const r = await this.api.add({ request_id: this.request, person_id: this.asker()!.person_id, words, topic_id: this.topic() || null, answered_by: answerer });
      this.id = r.id;
      this.added.emit();
      if (r.has_list === false) { this.noList.set(this.answerer()?.name ?? ''); this.saving.set(false); } else this.closed.emit();
    } catch (err) {
      const { status, error } = errorOf(err);
      if (status === 400 && (err as { error?: { code?: string } }).error?.code === 'IS_YOU') this.own_name.set(true);
      else this.note.set(NOT_SENT);
      // Sent before with other words: what is there shows in the list, and the next press is a new one.
      if (status === 409 && error === 'REQUEST_USED') { this.request = newRequest(); this.added.emit(); }
      this.saving.set(false);
    }
  }
  protected async copy(): Promise<void> {
    try { await navigator.clipboard.writeText(`${location.origin}/help-desk/questions/${encodeURIComponent(this.id)}`); this.copied.set(true); } catch { this.copied.set(false); }
  }
}
