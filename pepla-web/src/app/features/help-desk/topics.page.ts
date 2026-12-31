import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { CdkDrag, CdkDragDrop, CdkDragHandle, CdkDropList, moveItemInArray } from '@angular/cdk/drag-drop';
import { ActivatedRoute, Router } from '@angular/router';
import { PpButton, PpCell, PpConfigVersion, PpConfigVersionActions, PpDrawer, PpField, PpLink, PpModalDialog, PpModalFooter, PpPageHeader, PpPageHeaderActions, PpSectionMessage, PpSectionMessageActions, PpSelect, PpTableDirective, PpTableWrap, PpToggle, formatDate, type Crumb } from '../../ds';
import { HelpDeskSettingsService, type Group, type Saved, type Setting, type Topic, type Version } from '../../core/help-desk-settings.service';
import { GroupsDrawer } from './groups-drawer';
import { TopicDrawer } from './topic-drawer';
import { W, show } from './topic-words';

@Component({
  selector: 'app-hd-topics',
  imports: [CdkDrag, CdkDragHandle, CdkDropList, GroupsDrawer, TopicDrawer, PpButton, PpCell, PpConfigVersion, PpConfigVersionActions, PpDrawer, PpField, PpLink, PpModalDialog, PpModalFooter, PpPageHeader, PpPageHeaderActions, PpSectionMessage, PpSectionMessageActions, PpSelect, PpTableDirective, PpTableWrap, PpToggle],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="pp-stack pp-gap-300">
      <pp-page-header heading="Topics" [breadcrumbs]="crumbs" [description]="line()">
        @if (topics()) {
          <pp-page-header-actions>
            <button ppButton type="button" (click)="groupsOpen.set(true)">{{ w.groups }}</button>
            <button ppButton appearance="primary" type="button" [disabled]="full()" (click)="adding.set(true)">Add a topic</button>
          </pp-page-header-actions>
        }
      </pp-page-header>
      @if (failed()) {
        <pp-section-message tone="danger">Something went wrong<pp-section-message-actions><button ppButton type="button" (click)="load()">Try again</button></pp-section-message-actions></pp-section-message>
      }
      @if (note() === 'failed') { <pp-section-message data-note tone="danger">{{ w.failed }}</pp-section-message> }
      @if (note() === 'changed') { <pp-section-message data-note tone="warning">{{ w.changed }}</pp-section-message> }
      @if (topics(); as t) {
        @if (t.version > 0) {
          <pp-config-version [version]="t.version" [meta]="savedBy(t)"><pp-config-version-actions><button ppButton size="small" type="button" (click)="older()">See older versions</button></pp-config-version-actions></pp-config-version>
        }
        <pp-table-wrap>
          <table ppTable [stack]="true">
            <caption class="pp-visually-hidden">Topics</caption>
            <thead><tr><th scope="col">Topic</th><th scope="col">Who answers</th><th scope="col">Extra questions</th><th scope="col">Reply within</th><th scope="col">Shown</th></tr></thead>
            <tbody cdkDropList (cdkDropListDropped)="dropped($event)">
              @for (x of list(); track x.id; let i = $index) {
                <tr cdkDrag>
                  <td ppCell><span class="pp-inline pp-inline--nowrap pp-gap-150"><button ppButton cdkDragHandle appearance="subtle" size="small" icon="grip-vertical" [iconOnly]="true" type="button" [attr.aria-label]="'Move ' + x.name" (click)="startMove(i)"></button><a ppLink [attr.data-topic]="x.id" [href]="'/help-desk/settings/topics/' + x.id" (click)="open($event, x)">{{ x.name }}</a></span></td>
                  <td ppCell label="Who answers">{{ who(x) }}</td>
                  <td ppCell label="Extra questions">{{ x.extra_questions.length || 'None' }}</td>
                  <td ppCell label="Reply within">{{ days(x) }}</td>
                  <td ppCell label="Shown"><pp-toggle [label]="x.name" [stateWord]="true" [value]="x.shown" [disabled]="busy() || (x.shown && shownCount() === 1)" (valueChange)="show(x, $event)" /></td>
                </tr>
              }
              <tr>
                <td ppCell>Something private</td>
                <td ppCell label="Who answers">{{ privatePeople() === 2 ? 'Two named people' : 'Nobody yet' }}</td>
                <td ppCell label="Extra questions">None</td>
                <td ppCell label="Reply within">Not sent to HR</td>
                <td ppCell label="Shown"><pp-toggle label="Something private" [stateWord]="true" [value]="true" [disabled]="true" /></td>
              </tr>
            </tbody>
          </table>
        </pp-table-wrap>
      }
    </div>
    <pp-modal-dialog [open]="moving() !== null" (openChange)="$event ? null : moving.set(null)" [heading]="'Move ' + (movingName())">
      <pp-field label="Move to"><pp-select [options]="places()" [value]="place()" (valueChange)="place.set($event)" /></pp-field>
      <pp-modal-footer><button ppButton type="button" (click)="moving.set(null)">Cancel</button><button ppButton appearance="primary" type="button" (click)="move()">Move</button></pp-modal-footer>
    </pp-modal-dialog>
    <pp-drawer [open]="versionsOpen()" (openChange)="versionsOpen.set($event)" heading="See older versions">
      <div class="pp-stack pp-gap-200">
        @if (versionsFailed()) { <pp-section-message tone="danger">Something went wrong<pp-section-message-actions><button ppButton type="button" (click)="older()">Try again</button></pp-section-message-actions></pp-section-message> }
        <ul class="pp-stack pp-gap-100">@for (v of versions(); track v.version) { <li>Version {{ v.version }}@if (savedBy(v); as s) {&ngsp;· {{ s }}}</li> }</ul>
      </div>
    </pp-drawer>
    @if (topics(); as t) {
      <app-hd-groups-drawer [open]="groupsOpen()" [groups]="groups()!" (closed)="groupsOpen.set(false)" (saved)="groupsOpen.set(false); load()" (reread)="load()" />
      @if (adding() || editing()) {
        <app-hd-topic-drawer [topic]="editing()" [setting]="t" [groups]="groups()!.value.groups" [days]="standardDays()" [note]="savedBy(t, 'Last changed by ')" (closed)="closeTopic()" (saved)="savedTopic()" (reread)="load()" />
      }
    }
  `,
})
export class TopicsPage implements OnInit {
  private readonly api = inject(HelpDeskSettingsService);
  private readonly router = inject(Router);
  private readonly routeId = inject(ActivatedRoute).snapshot.paramMap.get('id');
  protected readonly w = W;
  protected readonly crumbs: Crumb[] = [{ label: 'Help desk', link: '/help-desk/settings/topics' }, { label: 'Topics', link: '/help-desk/settings/topics' }];
  protected readonly topics = signal<Setting<{ topics: Topic[] }> | null>(null);
  protected readonly groups = signal<Setting<{ groups: Group[] }> | null>(null);
  protected readonly standardDays = signal(2);
  protected readonly privatePeople = signal(0);
  protected readonly failed = signal(false);
  protected readonly note = signal<'failed' | 'changed' | null>(null);
  protected readonly busy = signal(false);
  /** The order on the screen while a move is saved. */
  protected readonly draft = signal<Topic[] | null>(null);
  protected readonly list = computed(() => this.draft() ?? this.topics()?.value.topics ?? []);
  protected readonly shownCount = computed(() => this.list().filter((t) => t.shown).length);
  protected readonly full = computed(() => this.list().length >= 29);
  protected readonly line = computed(() => (this.topics() ? `What employees can ask about, and who answers. ${this.shownCount() + 1} on, up to 30.` : undefined));
  protected readonly moving = signal<number | null>(null);
  protected readonly movingName = computed(() => this.list()[this.moving() ?? -1]?.name ?? '');
  protected readonly place = signal<string | null>(null);
  protected readonly places = computed(() => this.list().map((_t, i) => ({ value: String(i + 1), label: String(i + 1) })));
  protected readonly groupsOpen = signal(false);
  protected readonly adding = signal(false);
  protected readonly closedId = signal(false);
  protected readonly editing = computed(() => (this.closedId() || !this.routeId ? null : this.topics()?.value.topics.find((t) => t.id === this.routeId) ?? null));
  protected readonly versionsOpen = signal(false);
  protected readonly versionsFailed = signal(false);
  protected readonly versions = signal<Version[]>([]);

  async ngOnInit() {
    const back = history.state?.back as string | undefined;
    await this.load();
    if (back) setTimeout(() => document.querySelector<HTMLElement>(`[data-topic="${back}"]`)?.focus());
  }
  protected async load(): Promise<void> {
    const [topics, groups, times, priv] = await Promise.all([
      this.api.read<{ topics: Topic[] }>('topics'), this.api.read<{ groups: Group[] }>('groups'), this.api.read<{ reply_days: number }>('times'), this.api.read<{ people: unknown[] }>('private'),
    ]);
    this.draft.set(null);
    if (!topics || !groups || !times || !priv) { this.failed.set(true); this.topics.set(null); return; }
    this.failed.set(false);
    this.groups.set(groups); this.standardDays.set(times.value.reply_days); this.privatePeople.set(priv.value.people.length); this.topics.set(topics);
  }
  protected savedBy(v: { saved_by_name: string | null; saved_at: string | null }, words = 'Saved by '): string { return v.saved_by_name && v.saved_at ? `${words}${v.saved_by_name}, ${formatDate(v.saved_at, { year: true })}` : ''; }
  protected who(t: Topic): string {
    const a = t.answerers[0];
    if (!a) return W.everyone;
    return (a.kind === 'group' ? this.groups()?.value.groups.find((g) => g.id === a.id)?.name : this.topics()?.people?.[a.id]?.name) ?? W.everyone;
  }
  protected days(t: Topic): string { const n = t.reply_days ?? this.standardDays(); return n === 1 ? '1 working day' : `${n} working days`; }

  private async put(topics: Topic[]): Promise<void> {
    const now = this.topics();
    if (!now || this.busy()) return;
    this.busy.set(true); this.note.set(null); this.draft.set(topics);
    const r: Saved = await this.api.save('topics', now.version, { topics });
    if (r.ok || r.status === 409) await this.load(); else this.draft.set(null);
    this.note.set(r.ok ? null : r.status === 409 ? 'changed' : 'failed');
    this.busy.set(false);
    if (this.note()) show();
  }
  protected show(t: Topic, shown: boolean) { void this.put(this.list().map((x) => (x.id === t.id ? { ...x, shown } : x))); }
  protected startMove(i: number) { this.place.set(String(i + 1)); this.moving.set(i); }
  protected move() { const from = this.moving(); const to = Number(this.place()) - 1; this.moving.set(null); if (from !== null) this.reorder(from, to); }
  protected dropped(e: CdkDragDrop<unknown>) { this.reorder(e.previousIndex, e.currentIndex); }
  private reorder(from: number, to: number) { const l = [...this.list()]; if (from === to || to >= l.length) return; moveItemInArray(l, from, to); void this.put(l); }

  protected async older() {
    this.versionsOpen.set(true); this.versionsFailed.set(false); this.versions.set([]);
    let next: string | undefined;
    do {
      const page = await this.api.versions('topics', next);
      if (!page) return this.versionsFailed.set(true);
      this.versions.update((l) => [...l, ...page.versions]);
      next = page.next;
    } while (next && this.versionsOpen());
  }
  protected open(e: Event, t: Topic) { e.preventDefault(); this.note.set(null); void this.router.navigate(['/help-desk/settings/topics', t.id]); }
  protected closeTopic() { if (this.adding()) return this.adding.set(false); this.closedId.set(true); void this.router.navigate(['/help-desk/settings/topics'], { state: { back: this.routeId } }); }
  protected savedTopic() { const added = this.adding(); this.closeTopic(); if (added) void this.load(); }
}
