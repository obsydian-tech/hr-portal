import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { PpButton, PpCard, PpField, PpInlineMessage, PpPageHeader, PpSectionMessage, PpSectionMessageActions, PpTextField, PpToggle, formatDate, type Crumb, type Option } from '../../ds';
import { CompanyDetailsService } from '../../core/admin/company-details.service';
import { HelpDeskSettingsService, type Found, type Private, type Problem, type Setting } from '../../core/help-desk-settings.service';
import { D } from './desk-words';
import { PrivateNotices } from './private-notices';
import { PersonSearch } from './person-search';
import { show } from './topic-words';

type Slot = { id: string | null; name: string; job: string | null; phone: string; email?: string | null; who?: string; phoneError?: string };
const empty = (): Slot => ({ id: null, name: '', job: null, phone: '' });
/** NH-470. */
@Component({
  selector: 'app-hd-private',
  imports: [PersonSearch, PrivateNotices, PpButton, PpCard, PpField, PpInlineMessage, PpPageHeader, PpSectionMessage, PpSectionMessageActions, PpTextField, PpToggle],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="pp-stack pp-gap-300">
      <pp-page-header heading="Private matters" [breadcrumbs]="crumbs" description="Who employees can speak to when it is private, or about someone in HR." />
      @if (failed()) { <pp-section-message tone="danger">{{ w.wrong }}<pp-section-message-actions><button ppButton type="button" (click)="load()">{{ w.again }}</button></pp-section-message-actions></pp-section-message> }
      @if (note() === 'failed') { <pp-section-message data-note tone="danger">{{ w.failed }}</pp-section-message> }
      @if (note() === 'changed') { <pp-section-message data-note tone="warning">{{ w.changed }}</pp-section-message> }
      @if (now(); as n) {
        @if (n.notices?.length) { <app-hd-private-notices [notices]="n.notices!" [ccma]="za() && n.value.outside_route" /> }
        @if (n.value.people.length && !n.confirmed) {
          <pp-section-message tone="warning">{{ w.check }}<pp-section-message-actions><button ppButton type="button" [disabled]="dirty() || n.value.people.length < 2" [busy]="busy()" (click)="confirm()">Confirm</button></pp-section-message-actions></pp-section-message>
        }
        @if (n.confirmed && !dirty()) { <p class="pp-text">{{ confirmedBy(n) }}</p> }
        <pp-card heading="Two people" subheading="At least one must be outside HR." [level]="2"><div class="pp-stack pp-gap-200">
          @if (card()) { <pp-inline-message data-note tone="error" role="alert">{{ card() }}</pp-inline-message> }
          @for (s of slots(); track $index; let i = $index) {
            <app-hd-person-search [label]="i ? 'Second person' : 'First person'" [error]="s.who ?? null" [value]="opt(s)" (picked)="pick(i, $event)" />
            @if (s.id && s.email !== undefined) { <p class="pp-text pp-text--subtle">{{ s.email ?? w.noEmail }}</p> }
            <pp-field label="Phone" [error]="s.phoneError"><input ppTextField type="tel" autocomplete="off" [value]="s.phone" (input)="phone(i, val($event))" /></pp-field>
          }
          @if (outside()) { <pp-inline-message tone="success">{{ outside() }} is not in HR</pp-inline-message> }
          <p class="pp-text">{{ w.seen }}</p>
        </div></pp-card>
        @if (za()) {
          <pp-card heading="Someone outside the company" [level]="2"><div class="pp-stack pp-gap-150">
            <dl class="pp-stack pp-gap-100"><div class="pp-inline"><dt>Name</dt><dd>CCMA</dd></div><div class="pp-inline"><dt>Website</dt><dd>www.ccma.org.za</dd></div></dl>
            <pp-toggle label="Show this to employees" [value]="route()" (valueChange)="route.set(!!$event)" />
          </div></pp-card>
        }
        <div><button ppButton appearance="primary" type="button" [disabled]="!dirty()" [busy]="busy()" (click)="save()">Save changes</button></div>
      }
    </div>
  `,
})
export class PrivatePage implements OnInit {
  private readonly api = inject(HelpDeskSettingsService);
  private readonly company = inject(CompanyDetailsService);
  protected readonly w = D;
  protected readonly crumbs: Crumb[] = [{ label: 'Help desk', link: '/help-desk/settings/topics' }, { label: 'Private matters', link: '/help-desk/settings/private' }];
  protected readonly now = signal<Setting<Private> | null>(null);
  protected readonly slots = signal<Slot[]>([empty(), empty()]);
  protected readonly route = signal(false);
  protected readonly za = computed(() => this.company.answer()?.details.country === 'ZA');
  protected readonly failed = signal(false);
  protected readonly busy = signal(false);
  protected readonly note = signal<'failed' | 'changed' | null>(null);
  protected readonly card = signal<string | null>(null);
  protected readonly dirty = computed(() => { const n = this.now(); return !!n && JSON.stringify([this.sent(), this.route()]) !== JSON.stringify([n.value.people.map((p) => ({ person_id: p.person_id, phone: p.phone })), n.value.outside_route]); });
  protected readonly outside = computed(() => (this.dirty() ? null : this.now()?.value.people.find((p) => !p.in_hr)?.name ?? null));

  ngOnInit() { void this.load(); }
  protected async load() {
    const [n] = await Promise.all([this.api.read<Private>('private'), this.company.load()]);
    if (!n || this.company.state() === 'failed') return this.failed.set(true);
    this.failed.set(false); this.fill(n);
  }
  private fill(n: Setting<Private>) {
    this.now.set(n); this.route.set(n.value.outside_route); this.card.set(null);
    this.slots.set([0, 1].map((i) => { const p = n.value.people[i]; return p ? { id: p.person_id, name: p.name, job: p.job_title, phone: p.phone, email: p.email } : empty(); }));
  }
  protected val(e: Event) { return (e.target as HTMLInputElement).value; }
  protected opt(s: Slot): Option | null { return s.id ? { value: s.id, label: [s.name, s.job].filter(Boolean).join(', ') } : null; }
  private used() { return this.slots().map((s, i) => ({ s, i })).filter(({ s }) => s.id || s.phone.trim()); }
  private sent() { return this.used().map(({ s }) => ({ person_id: s.id, phone: s.phone.trim() })); }
  private change(i: number, v: Partial<Slot>) { this.slots.update((l) => l.map((s, n) => (n === i ? { ...s, ...v } : s))); }
  protected pick(i: number, p: Found | null) { this.change(i, { id: p?.person_id ?? null, name: p?.name ?? '', job: p?.job_title ?? null, email: undefined, who: undefined }); this.card.set(null); }
  protected phone(i: number, v: string) { this.change(i, { phone: v, phoneError: undefined }); }
  protected confirmedBy(n: Setting<Private>) {
    const [by, at] = [n.confirmed_by_name ?? n.saved_by_name, n.confirmed_at ?? n.saved_at];
    return by && at ? `Confirmed by ${by}, ${formatDate(at, { year: true })}` : '';
  }
  protected async save() {
    if (this.busy()) return;
    this.note.set(null); this.card.set(null);
    this.slots.update((l) => l.map((s, i) => {
      if (!s.id && !s.phone.trim()) return { ...s, who: undefined, phoneError: undefined };
      const p = s.phone.trim();
      return { ...s, who: !s.id ? D.required : i && s.id === l[0]!.id ? D.two : undefined, phoneError: !p ? D.required : /^\+?[\d ]+$/.test(p) && p.replace(/\D/g, '').length >= 9 && p.replace(/\D/g, '').length <= 15 ? undefined : D.phone };
    }));
    if (this.slots().some((s) => s.who || s.phoneError)) return;
    this.busy.set(true);
    const r = await this.api.save('private', this.now()!.version, { people: this.sent(), outside_route: this.route() });
    await this.after(r);
  }
  protected async confirm() {
    if (this.busy()) return;
    this.note.set(null); this.card.set(null); this.busy.set(true);
    await this.after(await this.api.confirm(this.now()!.version));
  }
  private async after(r: { ok: boolean; status?: number; problems?: Problem[] }) {
    const refused = !r.ok && r.problems?.length ? r.problems : null;
    if (r.ok || (r.status === 409 && !refused)) { const n = await this.api.read<Private>('private'); if (n) this.fill(n); this.note.set(!n ? 'failed' : r.ok ? null : 'changed'); }
    else if (!refused || !this.words(refused)) this.note.set('failed');
    this.busy.set(false);
    if (this.note() || this.card()) show();
  }
  private words(problems: Problem[]): boolean {
    let said = false;
    for (const p of problems) {
      const m = /^people\.(\d)/.exec(p.path);
      const at = m ? this.used()[Number(m[1])] : undefined;
      const words = p.code === 'ONE_OUTSIDE_HR' ? D.outside : p.code === 'TWO_NEEDED' ? D.needTwo : null;
      if (words) { this.card.set(words); said = true; }
      if (at && ['UNKNOWN_PERSON', 'NO_SIGN_IN', 'SAME_PERSON'].includes(p.code)) { this.change(at.i, { who: p.code === 'SAME_PERSON' ? D.two : p.code === 'NO_SIGN_IN' ? D.noSignIn : D.gone(at.s.name) }); said = true; }
      if (at && ['REQUIRED', 'BAD_PHONE'].includes(p.code)) { this.change(at.i, { phoneError: p.code === 'REQUIRED' ? D.required : D.phone }); said = true; }
    }
    return said;
  }
}
