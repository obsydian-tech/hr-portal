import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { PpButton, PpCheckbox, PpDrawer, PpDrawerFooter, PpField, PpInlineMessage, PpPageHeader, PpPerson, PpSearch, PpSectionMessage, PpSectionMessageActions, PpTableDirective, PpTableWrap, PpCell, type Crumb } from '../../ds';
import { OfferApproversService, type ApproverLine } from '../../core/admin/offer-approvers.service';
import { PERM, ROLE } from '../../core/roles';
import { ModulesService } from '../../core/modules.service';

const ROLE_NAMES: [string, string][] = [[ROLE.admin, 'Admin'], [ROLE.hrStaff, 'HR'], [ROLE.manager, 'Manager'], [ROLE.employee, 'Employee'], [ROLE.guest, 'Guest']];
const W = {
  title: 'Users and roles',
  search: 'Search users',
  searchHint: 'Search by name or email',
  caption: 'Users and their roles',
  tick: 'Approve offers',
  tickHelp: 'Approve an offer before it is sent',
  locked: 'Comes with an older role. It cannot be changed here.',
  loadFail: 'We could not load the users. Try again.',
  saveFail: 'We could not save your change. Try again.',
  saved: 'Saved.',
  lastHr: 'Give someone else HR access first.',
};

@Component({
  selector: 'app-users-page',
  imports: [PpButton, PpCheckbox, PpDrawer, PpDrawerFooter, PpField, PpInlineMessage, PpPageHeader, PpPerson, PpSearch, PpSectionMessage, PpSectionMessageActions, PpTableDirective, PpTableWrap, PpCell],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="pp-stack pp-gap-300">
      <pp-page-header [heading]="w.title" [description]="count()" [breadcrumbs]="crumbs" />
      @if (read() === 'failed') {
        <pp-section-message tone="danger">
          {{ w.loadFail }}
          <pp-section-message-actions><button ppButton type="button" (click)="load()">Try again</button></pp-section-message-actions>
        </pp-section-message>
      }
      @if (justSaved()) { <pp-section-message tone="success">{{ w.saved }}</pp-section-message> }
      @if (read() === 'ready' && people().length) {
        <pp-search [label]="w.search" [placeholder]="w.searchHint" [value]="query()" (valueChange)="query.set($event)" />
        <pp-table-wrap>
          <table ppTable [stack]="true">
            <caption class="pp-visually-hidden">{{ w.caption }}</caption>
            <thead><tr><th scope="col">User</th><th scope="col">Roles</th><th scope="col"><span class="pp-visually-hidden">Actions</span></th></tr></thead>
            <tbody>
              @for (p of shown(); track p.id) {
                <tr>
                  <td ppCell label="User"><pp-person [name]="p.name" [meta]="p.email" size="small" /></td>
                  <td ppCell label="Roles"><div>{{ rolesText(p) }}</div>@if (extra(p); as x) { <div>{{ x }}</div> }</td>
                  <td ppCell label=""><button ppButton appearance="subtle" icon="pencil" [iconOnly]="true" type="button" [attr.aria-label]="'Edit ' + p.name + '\\'s roles'" (click)="edit(p)"></button></td>
                </tr>
              }
            </tbody>
          </table>
        </pp-table-wrap>
      }
    </div>
    @if (editing(); as p) {
      <pp-drawer [open]="true" heading="Edit roles" [description]="p.name + ' · ' + p.email" (closed)="close()">
        <pp-field label="Extra access" group="checkbox">
          <pp-checkbox label="HR" [value]="draftHr()" (valueChange)="draftHr.set($event)" [disabled]="saving()" />
          @if (recruitment()) {
            <pp-checkbox [label]="w.tick" [description]="p.approve_offers_locked ? w.locked : w.tickHelp" [value]="p.approve_offers_locked ? true : draft()" (valueChange)="draft.set($event)" [disabled]="p.approve_offers_locked || saving()" />
          }
        </pp-field>
        @if (lastHr()) { <pp-inline-message tone="error">{{ w.lastHr }}</pp-inline-message> }
        @if (saveFailed()) { <pp-inline-message tone="error">{{ w.saveFail }}</pp-inline-message> }
        <pp-drawer-footer>
          <button ppButton type="button" (click)="close()">Cancel</button>
          <button ppButton appearance="primary" type="button" [busy]="saving()" [disabled]="!changed() || saving()" (click)="save()">Save roles</button>
        </pp-drawer-footer>
      </pp-drawer>
    }
  `,
})
export class UsersPage implements OnInit {
  private readonly api = inject(OfferApproversService);
  private readonly modulesService = inject(ModulesService);
  protected readonly recruitment = computed(() => this.modulesService.modules().has('recruitment'));
  protected readonly w = W;
  protected readonly crumbs: Crumb[] = [{ label: 'Workspace', link: '/admin/users' }, { label: W.title, link: '/admin/users' }];
  protected readonly read = signal<'loading' | 'ready' | 'failed'>('loading');
  protected readonly people = signal<ApproverLine[]>([]);
  protected readonly query = signal('');
  protected readonly editing = signal<ApproverLine | null>(null);
  protected readonly draft = signal(false);
  protected readonly draftHr = signal(false);
  protected readonly lastHr = signal(false);
  protected readonly saving = signal(false);
  protected readonly saveFailed = signal(false);
  protected readonly justSaved = signal(false);

  protected readonly count = computed(() => (this.read() !== 'ready' ? undefined : this.people().length === 1 ? '1 person.' : `${this.people().length} people.`));
  protected readonly shown = computed(() => {
    const q = this.query().trim().toLowerCase();
    return q ? this.people().filter((p) => p.name.toLowerCase().includes(q) || p.email.toLowerCase().includes(q)) : this.people();
  });
  protected readonly changed = computed(() => { const p = this.editing(); return !!p && (this.draftHr() !== p.roles.includes(ROLE.hrStaff) || (this.recruitment() && !p.approve_offers_locked && this.draft() !== p.approve_offers)); });

  ngOnInit(): void { void this.load(); }

  protected rolesText(p: ApproverLine): string { return ROLE_NAMES.filter(([k]) => p.roles.includes(k)).map(([, v]) => v).join(', '); }
  protected extra(p: ApproverLine): string | null {
    const t = [p.ticks.includes(PERM.recruitment) && 'Recruitment', (p.approve_offers || p.ticks.includes(PERM.approveOffers)) && 'Approve offers', p.ticks.includes(PERM.it) && 'Laptop and access'].filter(Boolean);
    return t.length ? `Extra access: ${t.join(', ')}` : null;
  }

  protected async load(): Promise<void> {
    this.read.set('loading');
    const people = await this.api.list();
    if (!people) return this.read.set('failed');
    this.people.set(people);
    this.read.set('ready');
  }

  protected edit(p: ApproverLine): void {
    this.saveFailed.set(false);
    this.justSaved.set(false);
    this.draft.set(p.approve_offers);
    this.draftHr.set(p.roles.includes(ROLE.hrStaff));
    this.lastHr.set(false);
    this.editing.set(p);
  }
  protected close(): void { if (!this.saving()) this.editing.set(null); }

  protected async save(): Promise<void> {
    const p = this.editing();
    if (!p || this.saving() || !this.changed()) return;
    this.saving.set(true);
    this.saveFailed.set(false);
    this.lastHr.set(false);
    let line = p;
    const calls: Array<{ hr: boolean } | { approve_offers: boolean }> = [];
    if (this.draftHr() !== p.roles.includes(ROLE.hrStaff)) calls.push({ hr: this.draftHr() });
    if (this.recruitment() && !p.approve_offers_locked && this.draft() !== p.approve_offers) calls.push({ approve_offers: this.draft() });
    for (const c of calls) {
      const r = await this.api.save(p.id, c);
      if (r.ok) { line = r.line; this.people.update((l) => l.map((x) => (x.id === r.line.id ? r.line : x))); continue; }
      this.saving.set(false);
      this.draft.set(line.approve_offers);
      this.draftHr.set(line.roles.includes(ROLE.hrStaff));
      if (r.error === 'LAST_HR') this.lastHr.set(true); else this.saveFailed.set(true);
      if (r.status === 404) { const people = await this.api.list(); if (people) this.people.set(people); }
      return;
    }
    this.saving.set(false);
    this.editing.set(null);
    this.justSaved.set(true);
  }
}
