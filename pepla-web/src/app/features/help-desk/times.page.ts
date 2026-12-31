import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { PpButton, PpCard, PpCheckbox, PpDrawer, PpField, PpLozenge, PpModalDialog, PpModalFooter, PpPageHeader, PpSectionMessage, PpSectionMessageActions, PpSelect, PpTextField, PpTextFieldGroup, PpTextarea, PpToggle, formatDate, type Crumb, type Option } from '../../ds';
import { HelpDeskSettingsService, type Emails, type Keep, type PageWords, type Private, type Setting, type StandIn, type Times, type Version } from '../../core/help-desk-settings.service';
import { D, DAYS, todayZa } from './desk-words';
import { StandInDrawer } from './stand-in-drawer';
import { show } from './topic-words';

type Values = { times: Times; emails: Emails; page: PageWords; keep: Keep };
type Word = keyof Values;
const WORDS: Word[] = ['times', 'emails', 'page', 'keep'];
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** NH-470 practice build. */
@Component({
  selector: 'app-hd-times',
  styles: 'ul .pp-button { white-space: normal; text-align: start; height: auto; overflow-wrap: anywhere; }',
  imports: [StandInDrawer, PpButton, PpCard, PpCheckbox, PpDrawer, PpField, PpLozenge, PpModalDialog, PpModalFooter, PpPageHeader, PpSectionMessage, PpSectionMessageActions, PpSelect, PpTextField, PpTextFieldGroup, PpTextarea, PpToggle],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="pp-stack pp-gap-300">
      <pp-page-header heading="Reply times and emails" [breadcrumbs]="crumbs" />
      @if (failed()) { <pp-section-message tone="danger">{{ w.wrong }}<pp-section-message-actions><button ppButton type="button" (click)="load()">{{ w.again }}</button></pp-section-message-actions></pp-section-message> }
      @if (note() === 'failed') { <pp-section-message data-note tone="danger">{{ w.failed }}</pp-section-message> }
      @if (note() === 'changed') { <pp-section-message data-note tone="warning">{{ w.changed }}</pp-section-message> }
      @if (toConfirm()) { <pp-section-message tone="warning">{{ w.privateChanged }}</pp-section-message> }
      @if (draft(); as d) {
        @if (latest(); as l) {
          <div class="pp-inline pp-gap-150"><pp-lozenge status="success" icon="circle-check">Live</pp-lozenge><span class="pp-text pp-text--subtle">{{ l }}</span><button ppButton size="small" type="button" (click)="older()">See older versions</button></div>
        }
        <pp-card heading="Reply time" subheading="Employees see this when they send a question." [level]="2"><div class="pp-stack pp-gap-200">
          <pp-field label="HR replies within"><pp-text-field-group suffix="working days" [numeric]="true" [fit]="true"><input ppTextField inputmode="numeric" [value]="days()" (input)="setDays(val($event))" [attr.aria-invalid]="daysOk() ? null : 'true'" /></pp-text-field-group></pp-field>
          <pp-field label="Working days" group="checkbox" [error]="d.times.working_days.length ? null : w.oneDay">
            @for (x of allDays; track x[0]) { <pp-checkbox [label]="x[1]" [value]="d.times.working_days.includes(x[0])" (valueChange)="day(x[0], $event)" /> }
          </pp-field>
          <pp-toggle label="Remind HR the day before a reply is due" [value]="d.times.remind_day_before" (valueChange)="set('times', { remind_day_before: !!$event })" />
        </div></pp-card>
        <pp-card heading="Emails to employees" subheading="An email never repeats the question or the answer. It links back here." [level]="2"><div class="pp-stack pp-gap-100">
          @for (x of mails; track x[0]) { <pp-toggle [label]="x[1]" [value]="d.emails[x[0]]" (valueChange)="mail(x[0], !!$event)" /> }
        </div></pp-card>
        <pp-card heading="Words employees see" [level]="2"><div class="pp-stack pp-gap-200">
          <pp-field label="Welcome line" [error]="wordError(d.page.welcome, 200)"><textarea ppTextarea [value]="d.page.welcome" (input)="set('page', { welcome: val($event) })"></textarea></pp-field>
          <pp-field label="Line after sending" [help]="w.bracesHint" [error]="wordError(d.page.after_send, 300, true)"><textarea ppTextarea [value]="d.page.after_send" (input)="set('page', { after_send: val($event) })"></textarea></pp-field>
        </div></pp-card>
        <pp-card heading="How long questions are kept" [level]="2">
          <pp-field label="Delete closed questions after" [help]="w.keepHint"><pp-select [fit]="true" [options]="years" [value]="'' + d.keep.closed_years" (valueChange)="set('keep', { closed_years: +$event! })" /></pp-field>
        </pp-card>
        <div class="pp-inline pp-gap-100"><button ppButton type="button" (click)="asking.set(true)">Go back to the standard settings</button><button ppButton appearance="primary" type="button" [disabled]="!changed().length || !valid()" [busy]="busy()" (click)="save()">Save changes</button></div>
        <pp-card heading="When HR is away" [level]="2"><div class="pp-stack pp-gap-150">
          @if (!live().length) { <p class="pp-text">{{ w.noStandIn }}</p> }
          <ul class="pp-stack pp-gap-100">@for (s of live(); track $index) {
            <li class="pp-inline pp-gap-150"><button ppButton appearance="link" type="button" (click)="edit(s)">{{ who(s.person_id) }} for {{ who(s.away_id) }}</button><span>{{ date(s.from) }} – {{ date(s.to) }}</span>@if (s.from <= today()) { <pp-lozenge status="success" icon="circle-check">On now</pp-lozenge> }</li>
          }</ul>
          <div><button ppButton icon="plus" type="button" (click)="edit(null)">Add a stand-in</button></div>
        </div></pp-card>
      }
    </div>
    <pp-modal-dialog [open]="asking()" (openChange)="asking.set($event)" heading="Go back to the standard settings"><p class="pp-text">{{ w.back }}</p>
      <pp-modal-footer><button ppButton type="button" (click)="asking.set(false)">Cancel</button><button ppButton appearance="primary" type="button" [busy]="busy()" (click)="standard()">Go back to the standard settings</button></pp-modal-footer>
    </pp-modal-dialog>
    <pp-drawer [open]="versionsOpen()" (openChange)="versionsOpen.set($event)" heading="See older versions"><div class="pp-stack pp-gap-200">
      @if (versionsFailed()) { <pp-section-message tone="danger">{{ w.wrong }}<pp-section-message-actions><button ppButton type="button" (click)="older()">{{ w.again }}</button></pp-section-message-actions></pp-section-message> }
      @else { @for (g of versions(); track g.heading) { @if (g.list.length) { <section class="pp-stack pp-gap-100"><h3 class="pp-heading">{{ g.heading }}</h3><ul>@for (v of g.list; track v.version) { <li>Version {{ v.version }}@if (savedBy(v); as s) {&ngsp;· {{ s }}}</li> }</ul></section> } } }
    </div></pp-drawer>
    @if (standIns(); as s) { <app-hd-stand-in-drawer [open]="drawer()" [entry]="editing()" [setting]="s" (closed)="drawer.set(false)" (saved)="drawer.set(false); readStandIns()" (reread)="readStandIns()" /> }
  `,
})
export class TimesPage implements OnInit {
  private readonly api = inject(HelpDeskSettingsService);
  protected readonly w = D;
  protected readonly allDays = DAYS;
  protected readonly mails: [keyof Emails, string][] = [['received', 'We received your question'], ['replied', 'HR replied'], ['ask_back', 'HR needs something from you'], ['closed', 'Your question was closed']];
  protected readonly years: Option[] = Array.from({ length: 10 }, (_x, i) => ({ value: String(i + 1), label: i ? `${i + 1} years` : '1 year' }));
  protected readonly crumbs: Crumb[] = [{ label: 'Help desk', link: '/help-desk/settings/topics' }, { label: 'Reply times and emails', link: '/help-desk/settings/times' }];
  protected readonly now = signal<{ [K in Word]: Setting<Values[K]> } | null>(null);
  protected readonly draft = signal<Values | null>(null);
  protected readonly days = signal('');
  protected readonly standIns = signal<Setting<{ stand_ins: StandIn[] }> | null>(null);
  protected readonly toConfirm = signal(false);
  protected readonly failed = signal(false);
  protected readonly note = signal<'failed' | 'changed' | null>(null);
  protected readonly busy = signal(false);
  protected readonly asking = signal(false);
  protected readonly drawer = signal(false);
  protected readonly editing = signal<StandIn | null>(null);
  protected readonly versionsOpen = signal(false);
  protected readonly versionsFailed = signal(false);
  protected readonly versions = signal<{ heading: string; list: Version[] }[]>([]);
  protected readonly today = signal(todayZa());
  protected readonly live = computed(() => (this.standIns()?.value.stand_ins ?? []).filter((s) => s.to >= this.today()));
  protected readonly daysOk = computed(() => /^\d+$/.test(this.days()) && +this.days() >= 1 && +this.days() <= 30);
  protected readonly changed = computed(() => { const [n, d] = [this.now(), this.draft()]; return n && d ? WORDS.filter((k) => !same(n[k].value, d[k]) || (k === 'times' && !this.daysOk())) : []; });
  protected readonly valid = computed(() => { const d = this.draft(); return !!d && this.daysOk() && d.times.working_days.length > 0 && !this.wordError(d.page.welcome, 200) && !this.wordError(d.page.after_send, 300, true); });
  protected readonly latest = computed(() => { const n = this.now(); const l = n && WORDS.map((k) => n[k]).filter((x) => x.version > 0).sort((a, b) => (a.saved_at! < b.saved_at! ? 1 : -1))[0]; return l ? this.savedBy(l) || ' ' : null; });

  ngOnInit() { void this.load(); }
  protected async load(): Promise<void> {
    const [times, emails, page, keep, standIns, priv, open] = await Promise.all([this.api.read<Times>('times'), this.api.read<Emails>('emails'), this.api.read<PageWords>('page'), this.api.read<Keep>('keep'), this.api.read<{ stand_ins: StandIn[] }>('stand-ins'), this.api.read<Private>('private'), this.api.read<{ open: boolean }>('open')]);
    if (!times || !emails || !page || !keep || !standIns || !priv || !open) return this.failed.set(true);
    this.failed.set(false); this.today.set(todayZa());
    this.now.set({ times, emails, page, keep }); this.standIns.set(standIns); this.toConfirm.set(open.value.open && !priv.confirmed);
    this.draft.set(structuredClone({ times: times.value, emails: emails.value, page: page.value, keep: keep.value })); this.days.set(String(times.value.reply_days));
  }
  protected async readStandIns() { const s = await this.api.read<{ stand_ins: StandIn[] }>('stand-ins'); if (s) this.standIns.set(s); else this.failed.set(true); }
  private async reread(k: Word, mine: boolean): Promise<boolean> {
    const s = await this.api.read<Values[Word]>(k);
    if (!s) return false;
    this.now.update((n) => ({ ...n!, [k]: s }));
    if (!mine) { this.draft.update((d) => ({ ...d!, [k]: structuredClone(s.value) })); if (k === 'times') this.days.set(String((s.value as Times).reply_days)); }
    return true;
  }
  protected val(e: Event) { return (e.target as HTMLInputElement).value; }
  protected set<K extends Word>(k: K, v: Partial<Values[K]>) { this.draft.update((d) => ({ ...d!, [k]: { ...d![k], ...v } })); }
  protected mail(k: keyof Emails, on: boolean) { this.set('emails', { [k]: on }); }
  protected setDays(v: string) { this.days.set(v.trim()); if (this.daysOk()) this.set('times', { reply_days: +v }); }
  protected day(k: string, on: boolean | null) { const l = this.draft()!.times.working_days; this.set('times', { working_days: DAYS.map((d) => d[0]).filter((d) => (d === k ? !!on : l.includes(d))) }); }
  protected wordError(v: string, max: number, braces = false): string | null {
    if (!v.trim()) return D.required;
    if (v.trim().length > max) return D.tooLong;
    return braces && [...v.matchAll(/\{([^}]*)\}/g)].some((m) => !['days', 'date'].includes(m[1]!)) ? D.braces : null;
  }
  protected savedBy(v: { saved_by_name: string | null; saved_at: string | null }): string { return v.saved_by_name && v.saved_at ? `Saved by ${v.saved_by_name}, ${formatDate(v.saved_at, { year: true })}` : ''; }
  protected date(d: string) { return formatDate(new Date(`${d}T00:00:00`), { year: true }); }
  protected who(id: string) { return this.standIns()?.people?.[id]?.name ?? ''; }

  private async run(list: Word[], one: (k: Word) => Promise<{ ok: boolean; status?: number }>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true); this.note.set(null);
    let note: 'failed' | 'changed' | null = null;
    for (const k of list) {
      const r = await one(k);
      if (!r.ok && r.status !== 409) { note = 'failed'; break; }
      if (!r.ok) note = 'changed';
      if (!(await this.reread(k, false))) { note = 'failed'; break; }
    }
    this.busy.set(false); this.note.set(note);
    if (note) show();
  }
  protected save() { return this.run(this.changed(), (k) => this.api.save(k, this.now()![k].version, k === 'page' ? { welcome: this.draft()!.page.welcome.trim(), after_send: this.draft()!.page.after_send.trim() } : this.draft()![k])); }
  protected async standard() { await this.run(WORDS.filter((k) => this.now()![k].version > 0 && !(this.now()![k] as { standard?: boolean }).standard), (k) => this.api.reset(k, this.now()![k].version)); this.asking.set(false); }
  protected edit(s: StandIn | null) { this.editing.set(s); this.drawer.set(true); }
  protected async older() {
    this.versionsOpen.set(true); this.versionsFailed.set(false); this.versions.set([]);
    const heads: Record<Word, string> = { times: 'Reply time', emails: 'Emails to employees', page: 'Words employees see', keep: 'How long questions are kept' };
    const all: { heading: string; list: Version[] }[] = [];
    for (const k of WORDS) {
      let next: string | undefined; const list: Version[] = [];
      do { const p = await this.api.versions(k, next); if (!p) return this.versionsFailed.set(true); list.push(...p.versions); next = p.next; } while (next);
      all.push({ heading: heads[k], list });
    }
    this.versions.set(all);
  }
}
