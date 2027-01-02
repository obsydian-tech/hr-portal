import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { HelpDeskAnswersService, type ListedAnswer } from '../../core/help-desk-answers.service';
import { QuestionFilesService } from '../../core/question-files.service';
import { HelpDeskTodayService } from '../../core/help-desk-today.service';
import { HrQuestionsService, type HrOne } from '../../core/hr-questions.service';
import {
  PpButton, PpCard, PpCardFooter, PpDescriptionList, PpField, PpFlagGroup, PpFlags, PpInlineMessage, PpLink, PpModalDialog, PpModalFooter, PpPageHeader, PpPageHeaderActions, PpSectionMessage, PpSectionMessageActions, PpSkeleton,
  PpSkeletonGroup, PpTextarea, PpTimeline, type DlItem, type HeaderFact, type TimelineEvent,
} from '../../ds';
import { detailOf } from '../hr/requests/request-words';
import { Q, byWords, firstOf, joined } from './hr-question-words';
import { LimitDrawer } from './limit-drawer';
import { SaveAnswerDrawer } from './save-answer-drawer';
import { FileSet, HdAddFiles, HdFiles } from './question-files';
import { CHANGED, NOT_SENT, clean, closedDay, errorOf, grouped, newRequest, said, shortDay, shortMoment, wordsProblem } from './question-parts';
import { WhoAnswersDrawer } from './who-answers-drawer';

type Mode = 'reply' | 'ask' | 'note';
const EMPTY: Record<Mode, string> = { reply: '', ask: '', note: '' };
/** NH-466 (HD-09), one question. */
@Component({
  selector: 'app-hd-question',
  imports: [HdAddFiles, HdFiles, LimitDrawer, SaveAnswerDrawer, WhoAnswersDrawer, PpButton, PpCard, PpCardFooter, PpDescriptionList, PpField, PpFlagGroup, PpInlineMessage, PpLink, PpModalDialog, PpModalFooter, PpPageHeader, PpPageHeaderActions, PpSectionMessage, PpSectionMessageActions, PpSkeleton, PpSkeletonGroup, PpTextarea, PpTimeline, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <pp-flag-group />
    <div class="pp-stack pp-gap-300">
      @if (one(); as q) {
        <pp-page-header [heading]="q.title || w.title" [description]="q.topic?.name ?? w.noTopic" [breadcrumbs]="crumbs" [facts]="facts()">
          @if (q.can.limit) { <pp-page-header-actions><button ppButton icon="lock" type="button" (click)="drawer.set('limit')">{{ w.limit }}</button></pp-page-header-actions> }
        </pp-page-header>
        <div class="pp-columns">
          <div class="pp-stack pp-gap-300">
            <pp-card heading="Messages" [level]="2">@for (g of groups(); track $index) { <pp-timeline label="Messages" [events]="g.events" />@if (g.last?.files; as f) { <app-hd-files [question]="q.id" [files]="f" [from]="from(g.last!)" [hr]="true" (gone)="lost()" /> }@if ($first && q.added_by !== undefined) { <p class="pp-text">Added by {{ q.added_by || w.hr }}</p> } }
              @if (q.saved_answer && !q.limited) { <p class="pp-text">Saved as an answer</p> }
              @if (q.can.save_answer) { <div><button ppButton type="button" (click)="drawer.set('save')">Save this as a company answer</button></div> }
              @if (q.extra.length) { <pp-description-list [items]="extra()" /> }</pp-card>
            @if (unsent(); as u) {
              <pp-section-message data-unsent tabindex="-1" tone="warning" [heading]="w.isClosed" [level]="2"><div class="pp-stack pp-gap-200"><span>{{ w.wasNotSent }}</span>
                @for (b of u; track b.label) { <pp-field [label]="b.label"><textarea ppTextarea data-locked rows="4" [readOnly]="true" [value]="b.words"></textarea></pp-field> }
              </div></pp-section-message>
            }
            @if (reach(); as r) { <pp-inline-message tone="warning">{{ r }}</pp-inline-message> }
            @if (q.state !== 'CLOSED' || mode() === 'note') {
              <pp-card [heading]="cardTitle()" [level]="2"><div class="pp-stack pp-gap-200">
                <pp-field [label]="fieldName()" [error]="problem()"><textarea ppTextarea [readOnly]="busy()" rows="4" autocomplete="off" [value]="words()[mode()]" (input)="type($any($event.target).value)"></textarea></pp-field>
                @if (mode() !== 'note') { <app-hd-add-files [set]="set()" /> }
                @if (note(); as n) { <pp-inline-message tone="error" role="alert">{{ n }}</pp-inline-message> }
                <div class="pp-inline pp-gap-150">
                  @if (mode() === 'reply') {
                    <button ppButton appearance="primary" type="button" [busy]="busy()" (click)="send()">Send the reply</button>
                    <button ppButton type="button" (click)="to('ask')">{{ w.ask(first()) }}</button>
                    <button ppButton appearance="subtle" icon="notebook-pen" type="button" (click)="to('note')">{{ w.addNote }}</button>
                  } @else {
                    <button ppButton appearance="primary" type="button" [busy]="busy()" (click)="send()">{{ mode() === 'ask' ? w.send : w.save }}</button>
                    <button ppButton type="button" (click)="to('reply')">{{ w.cancel }}</button>
                  }
                </div>
              </div></pp-card>
            }
            @if (q.state === 'CLOSED') {
              <p class="pp-text">{{ w.opensAgain(first()) }}</p>
              @if (mode() !== 'note') { <div><button ppButton appearance="subtle" icon="notebook-pen" type="button" (click)="to('note')">{{ w.addNote }}</button></div> }
            } @else { <div><button ppButton type="button" [disabled]="!q.hr_last" (click)="ask()">{{ w.close }}</button></div> }
            @if (q.notes.length) { <pp-card [heading]="w.notes" [level]="2"><pp-timeline [label]="w.notes" [events]="notes()" /></pp-card> }
          </div>
          <div class="pp-stack pp-gap-300">
            @if (q.person.name?.trim()) {
              <pp-card [person]="q.person.name!" [heading]="q.person.name!" [subheading]="job()" [level]="2">
                @if (person().length || q.person.requests?.length) {
                  <pp-description-list layout="stacked" [items]="person()" />
                  @if (q.person.person_id && q.person.requests?.length) {
                    <p class="pp-text">Change request waiting</p>@for (r of q.person.requests; track r.id) { <div><a ppLink [routerLink]="['/hr/people', q.person.person_id, 'requests', r.id]">{{ detail(r.type) }}</a></div> }
                  }
                }
                @if (q.person.person_id) { <pp-card-footer><a ppButton [routerLink]="['/hr/people', q.person.person_id]">Open the full record</a></pp-card-footer> }
              </pp-card>
            }
            <pp-card [heading]="w.answeredBy" [level]="2"><div class="pp-stack pp-gap-100">
              <p class="pp-text">{{ by(q.answered_by) }}</p>
              @if (q.answered_by.members?.length) { <p class="pp-text">{{ names(q.answered_by.members!) }}</p> }
              @for (s of q.answered_by.stand_ins ?? []; track $index) { <p class="pp-text">{{ s.name }}@if (s.for) { ({{ s.for }})}</p> }
              @if (noList(); as n) { <pp-inline-message tone="warning" role="status">{{ w.noList(n) }}</pp-inline-message><div><button ppButton type="button" (click)="copy()">{{ copied() ? w.copied : w.copy }}</button></div> }
              @if (q.can.assign) { <div><button ppButton type="button" (click)="drawer.set('who')">{{ w.choose }}</button></div> }
            </div></pp-card>
            @if (help().length) { <pp-card heading="Answers that may help" [level]="2"><div class="pp-stack pp-gap-150">@for (a of help(); track a.id) { <a ppLink [routerLink]="['/help-desk/answers', a.id]">{{ a.title }}</a> }</div></pp-card> }
            @if (q.opened?.length) { <pp-card heading="Who opened this" [level]="2"><pp-timeline label="Who opened this" [compact]="true" [events]="opened()" /></pp-card> }
          </div>
        </div>
        @if (drawer() === 'who') { <app-hd-who-answers [q]="q" (closed)="drawer.set(null)" (changed)="show($event)" (gone)="lost()" (saved)="handed($event)" /> }
        @if (drawer() === 'limit') { <app-hd-limit [q]="q" (closed)="drawer.set(null)" (changed)="show($event)" (gone)="lost()" (saved)="limited($event)" /> }
        @if (drawer() === 'save') { <app-hd-save-answer [q]="q" (closed)="drawer.set(null)" (drafted)="saved(q.id)" /> }
        <pp-modal-dialog [(open)]="asking" [heading]="w.closeAsk" size="small">
          <p class="pp-text">{{ w.opensAgain(first()) }}</p>
          @if (closeNote(); as n) { <pp-inline-message tone="error" role="alert">{{ n }}</pp-inline-message> }
          <pp-modal-footer><button ppButton type="button" (click)="asking.set(false)">{{ w.cancel }}</button><button ppButton appearance="primary" type="button" [busy]="busy()" (click)="close()">{{ w.close }}</button></pp-modal-footer>
        </pp-modal-dialog>
      } @else {
        <pp-page-header [heading]="w.title" />
        @if (missing() || failed()) {
          <pp-section-message tone="danger" [heading]="w.wrong"><pp-section-message-actions>
            @if (missing()) { <a ppButton routerLink="/help-desk/questions">{{ w.title }}</a> } @else { <button ppButton type="button" (click)="load()">{{ w.again }}</button> }
          </pp-section-message-actions></pp-section-message>
        } @else { <pp-skeleton-group label="Loading" class="pp-stack pp-gap-150"><pp-skeleton shape="text" /><pp-skeleton shape="text" /></pp-skeleton-group> }
      }
    </div>
  `,
  styles: 'a.pp-button { box-sizing: border-box; } :host { overflow-wrap: anywhere; } .pp-stack > *, .pp-text { min-width: 0; } :host ::ng-deep .pp-button { white-space: normal; } :host ::ng-deep .pp-timeline__quote { white-space: pre-line; overflow-wrap: anywhere; }',
})
export class QuestionPage {
  private readonly api = inject(HrQuestionsService);
  private readonly answers = inject(HelpDeskAnswersService);
  private readonly flags = inject(PpFlags);
  private readonly router = inject(Router);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly today = inject(HelpDeskTodayService);
  /** The flag with "Reply sent" goes with the question it was about. */
  private flag: number | null = null;
  protected readonly w = Q;
  protected readonly by = byWords;
  protected readonly names = joined;
  protected readonly crumbs = [{ label: Q.title, link: '/help-desk/questions' }];
  protected readonly one = signal<HrOne | null>(null);
  protected readonly missing = signal(false);
  protected readonly failed = signal(false);
  protected readonly busy = signal(false);
  protected readonly mode = signal<Mode>('reply');
  protected readonly words = signal(EMPTY);
  protected readonly note = signal<string | null>(null);
  protected readonly problem = signal<string | null>(null);
  protected readonly closeNote = signal<string | null>(null);
  protected readonly asking = signal(false);
  protected readonly drawer = signal<'who' | 'limit' | 'save' | null>(null);
  protected readonly noList = signal<string | null>(null);
  protected readonly copied = signal(false);
  protected readonly help = signal<ListedAnswer[]>([]);
  private helpOf: string | null = null;
  private readonly store = inject(QuestionFilesService);
  private readonly part = viewChild(HdAddFiles);
  protected readonly files = { reply: this.fileSet(), ask: this.fileSet() };
  protected readonly set = computed(() => this.files[this.mode() === 'ask' ? 'ask' : 'reply']);
  private fileSet() { return new FileSet(this.store, () => ({ for: 'reply', question_id: this.id })); }
  protected from(m: HrOne['messages'][number]) { const n = firstOf(m.name); return m.side !== 'asker' ? 'From HR' : n ? `From ${n}` : ''; }
  protected readonly groups = computed(() => grouped(this.one()?.messages ?? [], this.messages(), this.one()?.added_by !== undefined));
  protected readonly reach = computed(() => {
    const why = this.one()?.cannot_reach;
    const first = this.first();
    // Nothing is said about somebody without a name: there are no agreed words for that.
    if (!why || !first) return null;
    return why === 'no_email' ? `${first} has no email address. Give them the answer yourself.` : `${first} cannot sign in yet. Give them the answer yourself.`;
  });
  /** One per box: a note in between must not make a lost reply go out a second time (NH-519). */
  private requests: Partial<Record<Mode, { of: string; id: string }>> = {};
  private id = '';
  private turn = 0;
  /** One stay on one question: an answer that comes after it changes nothing (NH-519). */
  private visit = 0;
  /** A send whose answer never came: what was sent, and the messages that stood on the screen when it was first pressed. */
  private lostSend: Partial<Record<'reply' | 'ask', { request: string; box: string; seen: Set<string> }>> = {};

  protected readonly first = computed(() => firstOf(this.one()?.person.name));
  protected readonly job = computed(() => { const p = this.one()?.person; return [p?.job_title, p?.department].filter(Boolean).join(', ') || undefined; });
  protected readonly facts = computed<HeaderFact[]>(() => {
    const q = this.one();
    if (!q) return [];
    const who: HeaderFact[] = q.limited ? [{ icon: 'lock', text: Q.only(joined(q.readers.names)) }] : [...(q.readers.hr ? [{ icon: 'eye' as const, text: Q.everyoneSees }] : []), ...q.readers.names.map((n) => ({ icon: 'eye' as const, text: Q.sees(n) }))];
    return [...(q.state === 'WAITING' && q.reply_by ? [{ icon: 'clock' as const, text: `Reply by ${shortDay(q.reply_by)}` }] : []), ...who];
  });
  protected readonly messages = computed<TimelineEvent[]>(() => (this.one()?.messages ?? []).map((m) => ({ actor: m.name?.trim() || (m.side === 'asker' ? undefined : Q.hr), icon: 'users' as const, summary: m.side === 'asker' && !m.name?.trim() ? Q.askedAlone : m.side === 'asker' || m.kind === 'ask' ? 'asked' : 'replied', quote: m.words, when: shortMoment(m.at), at: m.at ?? '', exact: shortMoment(m.at) })));
  protected readonly notes = computed<TimelineEvent[]>(() => (this.one()?.notes ?? []).map((n) => ({ actor: n.name?.trim() || Q.hr, icon: 'users' as const, summary: '', quote: n.words, when: shortMoment(n.at), at: n.at ?? '', exact: shortMoment(n.at) })));
  protected readonly opened = computed<TimelineEvent[]>(() => (this.one()?.opened ?? []).map((o) => ({ actor: o.name?.trim() || Q.hr, icon: 'users' as const, summary: 'opened it', when: shortMoment(o.at), at: o.at ?? '', exact: shortMoment(o.at) })));
  protected readonly extra = computed<DlItem[]>(() => (this.one()?.extra ?? []).map((e) => ({ term: e.label, value: said(e) })));
  protected readonly person = computed<DlItem[]>(() => { const p = this.one()?.person; return p ? ([['Manager', p.manager_name], ['Started', p.start_date ? closedDay(p.start_date) : null], ['Contract', p.work_type]] as [string, string | null | undefined][]).filter(([, v]) => v).map(([term, value]) => ({ term, value: value! })) : []; });
  protected readonly cardTitle = computed(() => (this.mode() === 'reply' ? Q.replyTo(this.first()) : this.mode() === 'ask' ? Q.ask(this.first()) : Q.addNote));
  protected readonly fieldName = computed(() => ({ reply: Q.yourReply, ask: Q.yourQuestion, note: Q.yourNote })[this.mode()]);

  /** Closed, with something that was not sent: the boxes that hold words (none when there are only files). */
  protected readonly unsent = computed(() => {
    if (this.one()?.state !== 'CLOSED') return null;
    const boxes = [{ label: Q.yourReply, words: this.words().reply }, { label: Q.yourQuestion, words: this.words().ask }].filter((b) => b.words.trim());
    return boxes.length || this.files.reply.any || this.files.ask.any ? boxes : null;
  });

  constructor() {
    const sub = inject(ActivatedRoute).paramMap.subscribe((m) => { this.id = m.get('id') ?? ''; this.clear(); void this.load(); });
    inject(DestroyRef).onDestroy(() => { sub.unsubscribe(); this.files.reply.clear(); this.files.ask.clear(); this.turn++; this.visit++; this.dropFlag(); });
  }
  private dropFlag() { if (this.flag !== null) this.flags.dismiss(this.flag); this.flag = null; }
  private clear() {
    this.dropFlag();
    this.visit++; this.lostSend = {};
    this.files.reply.clear(); this.files.ask.clear(); this.one.set(null); this.words.set(EMPTY); this.mode.set('reply'); this.note.set(null); this.problem.set(null); this.drawer.set(null); this.asking.set(false); this.noList.set(null); this.help.set([]); this.helpOf = null; this.requests = {}; this.busy.set(false);
  }
  protected detail(type: string) { const d = detailOf(type); return d.charAt(0).toUpperCase() + d.slice(1); }
  protected async load(): Promise<void> {
    const turn = ++this.turn;
    this.failed.set(false); this.missing.set(false);
    try { const q = await this.api.one(this.id); if (turn === this.turn) this.show(q); } catch (e) { if (turn === this.turn) { this.one.set(null); ([403, 404].includes(errorOf(e).status) ? this.missing : this.failed).set(true); } }
  }
  protected show(q: HrOne) {
    const closes = !!this.one() && this.one()!.state !== 'CLOSED' && q.state === 'CLOSED';
    if (q.state === 'CLOSED') this.savedAfterAll(q);
    this.one.set(q);
    if (closes && this.unsent()) { this.note.set(null); setTimeout(() => { if (!this.drawer()) this.host.nativeElement.querySelector<HTMLElement>('[data-unsent]')?.focus(); }); }
    const topic = q.can.limit ? q.topic?.id ?? null : null;
    if (topic === this.helpOf) return;
    this.helpOf = topic;
    this.help.set([]);
    if (topic) this.answers.list({ topic, state: 'published' }).then((l) => { if (this.helpOf === topic) this.help.set(l.items.slice(0, 3)); }).catch(() => undefined);
  }
  /** The answer to a send got lost, but the closed question holds the message: it was sent. */
  private savedAfterAll(q: HrOne) {
    for (const m of ['reply', 'ask'] as const) {
      const l = this.lostSend[m];
      if (!l || l.box !== this.words()[m]) continue;
      if (q.messages.some((x) => x.side !== 'asker' && (x.kind === 'ask' ? 'ask' : 'reply') === m && x.words.trim() === clean(l.box) && !l.seen.has(x.id))) this.empty(m);
    }
  }
  private empty(m: 'reply' | 'ask') { this.words.update((w) => ({ ...w, [m]: '' })); this.files[m].clear(); delete this.lostSend[m]; delete this.requests[m]; }
  private toBox() { setTimeout(() => this.host.nativeElement.querySelector<HTMLElement>('textarea:not([data-locked])')?.focus()); }
  /** Somebody limited it meanwhile: nothing of it stays, typed words neither. */
  protected lost() { this.clear(); this.missing.set(true); }
  protected to(m: Mode) { this.mode.set(m); this.note.set(null); this.problem.set(null); this.toBox(); }
  protected type(v: string) { const m = this.mode(); this.words.update((w) => ({ ...w, [m]: v })); }

  protected async send(): Promise<void> {
    const q = this.one();
    if (!q || this.busy()) return;
    const mode = this.mode();
    const words = clean(this.words()[mode]);
    const p = wordsProblem(words);
    this.problem.set(p); this.note.set(null);
    if (p) return this.toBox();
    const set = mode === 'note' ? null : this.files[mode];
    const visit = this.visit;
    this.busy.set(true);
    if (set && !(await set.done())) { if (visit === this.visit) { this.busy.set(false); this.part()?.focus(); } return; }
    if (visit !== this.visit || !this.one()) return;
    if (mode !== 'note' && this.one()!.state === 'CLOSED') { this.busy.set(false); return; } // closed while the files went up
    const files = set?.ids() ?? [];
    const of = JSON.stringify([mode, words, files]);
    const request = this.requests[mode]?.of === of ? this.requests[mode]! : (this.requests[mode] = { of, id: newRequest() });
    const seen = this.one()!.messages.map((m) => m.id);
    try {
      const next = (await this.api.act(q.id, mode === 'reply' ? 'reply' : mode === 'ask' ? 'ask-back' : 'notes', { request_id: request.id, ...(mode === 'note' ? {} : { version: q.version, files }), words })) as HrOne;
      if (visit !== this.visit) return;
      if (mode === 'note') this.words.update((w) => ({ ...w, note: '' })); else this.empty(mode);
      this.show(next);
      delete this.requests[mode];
      this.mode.set('reply');
      if (mode !== 'note') {
        this.dropFlag();
        const save = mode === 'reply' && next.can.save_answer ? { action: { label: 'Save this as a company answer', run: () => { if (visit === this.visit && this.one()?.can.save_answer) this.drawer.set('save'); } } } : {};
        this.flag = this.flags.show({ tone: 'success', title: mode === 'reply' ? Q.replySent : Q.questionSent, ...save });
        void this.today.refresh();
      }
    } catch (e) {
      if (visit !== this.visit) return;
      const { status, error, field } = errorOf(e);
      if (mode !== 'note') {
        const l = this.lostSend[mode];
        if (status && status < 500 && status !== 429) delete this.lostSend[mode];
        else if (l?.request !== request.id) this.lostSend[mode] = { request: request.id, box: this.words()[mode], seen: new Set(seen) };
      }
      if (status === 404 || status === 403) return this.lost();
      if (field === 'files' && set) { set.lost((e as { error?: { upload_id?: string } }).error?.upload_id); delete this.requests[mode]; this.part()?.focus(); this.busy.set(false); return; }
      if (error === 'REQUEST_USED') delete this.requests[mode];
      if (error === 'QUESTION_CLOSED') {
        try { const now = await this.api.one(q.id); if (visit !== this.visit) return; this.stale(q, now); } catch (e2) {
          if (visit !== this.visit) return;
          if ([403, 404].includes(errorOf(e2).status)) return this.lost();
          this.note.set(NOT_SENT);
        }
      } else if (error === 'STALE_VERSION') this.stale(q, (e as { error: { question: HrOne } }).error.question); else this.note.set(mode === 'note' ? Q.notSaved : NOT_SENT);
    }
    this.busy.set(false);
  }
  private stale(old: HrOne, next: HrOne) {
    this.show(next);
    if (next.state === 'CLOSED') return;
    this.note.set(CHANGED);
    const i = next.messages.findIndex((m) => !old.messages.some((o) => o.id === m.id));
    if (i >= 0) setTimeout(() => { const el = [...this.host.nativeElement.querySelectorAll<HTMLElement>('ol[aria-label="Messages"] .pp-timeline__event')][i]; el?.setAttribute('tabindex', '-1'); el?.focus(); });
  }
  protected ask() { this.closeNote.set(null); this.asking.set(true); }
  protected async close(): Promise<void> {
    const q = this.one();
    if (!q || this.busy()) return;
    const visit = this.visit;
    this.busy.set(true); this.closeNote.set(null);
    try {
      const next = (await this.api.act(q.id, 'close', { version: q.version })) as HrOne;
      if (visit !== this.visit) return;
      this.asking.set(false);
      this.show(next);
      void this.today.refresh();
      if (this.mode() !== 'note') this.mode.set('reply');
    } catch (e) {
      if (visit !== this.visit) return;
      const { status, error } = errorOf(e);
      if (status === 404 || status === 403) return this.lost();
      if (error === 'STALE_VERSION') { this.show((e as { error: { question: HrOne } }).error.question); this.closeNote.set(CHANGED); } else this.closeNote.set(Q.notSaved);
    }
    this.busy.set(false);
  }
  protected handed({ question, name }: { question: HrOne; name: string | null }) { this.drawer.set(null); this.copied.set(false); this.noList.set(question.has_list === false ? question.answered_by.name ?? name : null); this.show(question); void this.today.refresh(); }
  protected limited(q: HrOne | null) { this.drawer.set(null); void this.today.refresh(); if (q) this.show(q); else void this.router.navigateByUrl('/help-desk/questions'); }
  protected saved(id: string) { this.one.update((q) => (q?.id === id ? { ...q, saved_answer: true, can: { ...q.can, save_answer: false } } : q)); }
  protected async copy() { try { await navigator.clipboard.writeText(`${location.origin}/help-desk/questions/${encodeURIComponent(this.id)}`); this.copied.set(true); } catch { this.copied.set(false); } }
}
