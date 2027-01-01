import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { ROLE, rolesOf } from '../../core/roles';
import { HelpDeskSettingsService, type Private, type Ready, type Setting, type Topic } from '../../core/help-desk-settings.service';
import { PpButton, PpChecklist, PpChecklistRow, PpLink, PpModalDialog, PpModalFooter, PpPageHeader, PpSectionMessage, PpSectionMessageActions, formatDate } from '../../ds';
import { D } from './desk-words';
import { PrivateNotices } from './private-notices';
import { StuckQuestions } from './stuck-questions';
import { show } from './topic-words';

/** NH-470. */
@Component({
  selector: 'app-hd-open',
  imports: [PrivateNotices, StuckQuestions, RouterLink, PpButton, PpChecklist, PpChecklistRow, PpLink, PpModalDialog, PpModalFooter, PpPageHeader, PpSectionMessage, PpSectionMessageActions],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="pp-stack pp-gap-300">
      <pp-page-header heading="Open the help desk to staff" description="Employees see nothing until you do this." />
      @if (failed()) { <pp-section-message tone="danger">{{ w.wrong }}<pp-section-message-actions><button ppButton type="button" (click)="load()">{{ w.again }}</button></pp-section-message-actions></pp-section-message> }
      @if (note() === 'failed') { <pp-section-message data-note tone="danger">{{ w.failed }}</pp-section-message> }
      @if (note() === 'changed') { <pp-section-message data-note tone="warning">{{ w.changed }}</pp-section-message> }
      @if (ready(); as r) {
        @if (r.notices.length) { <app-hd-private-notices [notices]="r.notices" [ccma]="!!two()?.value?.outside_route" /> }
        @if (r.open) {
          @if (why(); as y) { <pp-section-message tone="warning">{{ y }}</pp-section-message> }
          <pp-section-message tone="success" heading="The help desk is open to staff" [level]="2">{{ openedBy() }}<pp-section-message-actions><button ppButton type="button" (click)="asking.set(true)">Close to staff</button></pp-section-message-actions></pp-section-message>
        } @else {
          <pp-checklist heading="Before you open it" [done]="done()" [total]="5">
            @for (x of rows(); track x.label) {
              @if (x.done) { <li ppChecklistRow [label]="x.label" [owner]="x.by ?? undefined" state="done"></li> }
              @else { <li ppChecklistRow label="" [flat]="true"><span class="pp-stack"><a ppLink [routerLink]="x.link">{{ x.label }}</a>@if (x.by) { <span class="pp-text pp-text--subtle">{{ x.by }}</span> }@if (x.why) { <span class="pp-text">{{ x.why }}</span> }</span>@if (x.right) { <button ppButton size="small" type="button" [busy]="busy()" (click)="right()">These are right</button> }</li> }
            }
          </pp-checklist>
          @if (r.people.with_email || r.people.without_email) {
            <pp-section-message>
              @if (r.people.with_email) { <p>{{ r.people.with_email === 1 ? '1 employee will see Ask HR' : r.people.with_email + ' employees will see Ask HR' }}</p> }
              @if (r.people.not_signed_in) { <p>{{ r.people.not_signed_in === 1 ? '1 of them has not signed in yet.' : r.people.not_signed_in + ' of them have not signed in yet.' }}</p> }
              @if (r.people.without_email) { <p>{{ r.people.without_email === 1 ? '1 has no email address, so they cannot sign in yet.' : r.people.without_email + ' have no email address, so they cannot sign in yet.' }}</p> }
            </pp-section-message>
          }
          <div class="pp-inline pp-gap-100"><button ppButton appearance="primary" type="button" [disabled]="done() < 5" [busy]="busy()" (click)="turn(true)">Open to all staff</button>
            @if (canAsk) { <button ppButton type="button" (click)="ask()">Send a test question</button> } @else { <p class="pp-text">Someone in HR can send it.</p> }</div>
        }
        <app-hd-stuck [stuck]="r.stuck" (saved)="load()" />
      }
    </div>
    <pp-modal-dialog [open]="asking()" (openChange)="asking.set($event)" heading="Close the help desk to staff?"><p class="pp-text">Employees will not see Ask HR or their questions until you open it again. Nothing is deleted.</p>
      <pp-modal-footer><button ppButton type="button" (click)="asking.set(false)">Cancel</button><button ppButton appearance="primary" type="button" [busy]="busy()" (click)="turn(false)">Close to staff</button></pp-modal-footer>
    </pp-modal-dialog>
  `,
})
export class OpenPage implements OnInit {
  private readonly api = inject(HelpDeskSettingsService);
  private readonly router = inject(Router);
  protected readonly w = D;
  protected readonly canAsk = rolesOf(inject(AuthService).user()?.groups).roles.some((r) => r !== ROLE.admin);
  protected readonly ready = signal<Ready | null>(null);
  private readonly opened = signal<Setting<{ open: boolean }> | null>(null);
  protected readonly two = signal<Setting<Private> | null>(null);
  protected readonly failed = signal(false);
  protected readonly note = signal<'failed' | 'changed' | null>(null);
  protected readonly busy = signal(false);
  protected readonly asking = signal(false);
  protected readonly openedBy = computed(() => { const o = this.opened(); return o?.saved_by_name && o.saved_at ? `Opened by ${o.saved_by_name}, ${formatDate(o.saved_at, { year: true })}` : ''; });
  protected readonly why = computed(() => {
    const [ps, two] = [this.ready()?.checks.private.problems ?? [], this.two()?.value.people ?? []];
    const lost = ps.find((p) => ['UNKNOWN_PERSON', 'NO_SIGN_IN'].includes(p.code));
    // NH-472: where a notice above says the same, it stands and this line is left out.
    const told = this.ready()?.notices ?? [];
    if (lost && told.some((n) => n.person_id === two[Number(lost.path.split('.')[1])]?.person_id)) return null;
    if (ps.some((p) => p.code === 'ONE_OUTSIDE_HR') && told.some((n) => n.code === 'JOINED_HR')) return null;
    const has = (c: string) => ps.some((p) => p.code === c);
    if (two.length < 2 && !this.ready()?.open) return null;
    return has('SAME_PERSON') ? D.two : lost ? D.gone(two[Number(lost.path.split('.')[1])]?.name ?? '') : has('ONE_OUTSIDE_HR') ? D.outside : has('TWO_NEEDED') ? D.needTwo : has('NOT_CONFIRMED') ? D.privateChanged : null;
  });
  protected readonly rows = computed(() => {
    const r = this.ready()!;
    const c = r.checks;
    return [
      { ...c.topics, label: `Check the ${r.topics} topics`, link: '/help-desk/settings/topics', why: null, right: true }, { ...c.answerers, label: 'Say who answers each topic', link: '/help-desk/settings/topics', why: null, right: false },
      { ...c.private, label: 'Name two people for private matters', link: '/help-desk/settings/private', why: this.why(), right: false }, { ...c.answer, label: 'Publish at least one company answer', link: '/help-desk/answers', why: null, right: false },
      { ...c.test, label: 'Send yourself a test question', link: '/ask-hr/new', why: null, right: false },
    ];
  });
  protected readonly done = computed(() => this.rows().filter((r) => r.done).length);
  ngOnInit() { void this.load(); }
  protected async load(): Promise<boolean> {
    const [r, o, p] = await Promise.all([this.api.ready(), this.api.read<{ open: boolean }>('open'), this.api.read<Private>('private')]);
    if (!r || !o || !p) { this.failed.set(true); this.ready.set(null); return false; }
    this.failed.set(false); this.ready.set(r); this.opened.set(o); this.two.set(p);
    return true;
  }
  protected ask() { void this.router.navigateByUrl('/ask-hr/new'); }
  private async run(one: () => Promise<{ ok: boolean; status?: number; problems?: { code: string }[] }>) {
    if (this.busy()) return;
    this.busy.set(true); this.note.set(null);
    const r = await one();
    if (r.ok || r.status === 409) await this.load();
    this.note.set(r.ok || (r.status === 409 && r.problems?.length) ? null : r.status === 409 ? 'changed' : 'failed');
    this.busy.set(false); this.asking.set(false);
    if (this.note()) show();
  }
  protected right() {
    return this.run(async () => {
      const t = await this.api.read<{ topics: Topic[] }>('topics');
      return t ? this.api.save('topics', t.version, t.value) : { ok: false };
    });
  }
  protected turn(open: boolean) { return this.run(() => this.api.open(this.ready()!.version, open)); }
}
