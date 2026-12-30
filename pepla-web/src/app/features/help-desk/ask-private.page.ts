import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { HelpDeskAskService, NO_RECORD_LINE, isNoRecord, type PrivatePeople } from '../../core/help-desk-ask.service';
import { PpButton, PpCard, PpCardBody, PpEmptyState, PpIcon, PpLink, PpPageHeader, PpSectionMessage, PpSectionMessageActions, PpSkeleton, PpSkeletonGroup } from '../../ds';

/** NH-465 (HD-08), practice build: who to speak to about something private. Nothing can be typed here. */
@Component({
  selector: 'app-hd-ask-private',
  imports: [PpButton, PpCard, PpCardBody, PpEmptyState, PpIcon, PpLink, PpPageHeader, PpSectionMessage, PpSectionMessageActions, PpSkeleton, PpSkeletonGroup],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="pp-stack pp-gap-300">
      <pp-page-header heading="Something private" [description]="who()?.people?.length ? 'Speak to one of these people. You do not have to type anything here.' : undefined" [breadcrumbs]="crumbs" />
      @if (noRecord()) { <pp-empty-state [heading]="noRecordLine" /> } @else if (failed()) {
        <pp-section-message tone="danger" heading="Something went wrong"><pp-section-message-actions><button ppButton type="button" (click)="load()">Try again</button></pp-section-message-actions></pp-section-message>
      } @else if (who(); as w) {
        @for (p of w.people; track $index) {
          <pp-card [person]="p.name" [heading]="p.name" [subheading]="under(p)" [level]="2"><div class="pp-stack pp-gap-150">
            @if (p.phone) { <span class="pp-inline pp-gap-100"><svg ppIcon="phone" /><a ppLink [href]="'tel:' + p.phone.replace(spaces, '')">{{ p.phone }}</a></span> }
            @if (p.email) { <a ppButton size="large" icon="mail" [block]="true" [href]="'mailto:' + p.email">Email {{ first(p.name) }}</a> }
          </div></pp-card>
        } @empty { <p class="pp-text">Nobody yet</p> }
        @if (w.outside?.kind === 'ccma') {
          <pp-card heading="Someone outside the company" icon="scale" iconTone="neutral" [level]="2"><div ppCardBody>The CCMA gives free advice on problems at work.</div>
            <a ppLink [external]="true" href="https://www.ccma.org.za" target="_blank" rel="noopener noreferrer">Go to the CCMA website</a></pp-card>
        }
      } @else {
        <pp-skeleton-group label="Loading" class="pp-stack pp-gap-150"><pp-skeleton shape="text" /><pp-skeleton shape="text" /></pp-skeleton-group>
      }
    </div>
  `,
  styles: '.pp-button { box-sizing: border-box; } :host { overflow-wrap: anywhere; } .pp-stack > *, .pp-text { overflow-wrap: anywhere; min-width: 0; }',
})
export class AskPrivatePage {
  private readonly api = inject(HelpDeskAskService);
  protected readonly crumbs = [{ label: 'Ask HR', link: '/ask-hr' }];
  protected readonly spaces = /\s+/g;
  protected readonly who = signal<PrivatePeople | null>(null);
  protected readonly failed = signal(false);
  protected readonly noRecord = signal(false);
  protected readonly noRecordLine = NO_RECORD_LINE;
  constructor() { void this.load(); }
  protected async load(): Promise<void> { this.failed.set(false); try { this.who.set(await this.api.privatePeople()); } catch (e) { (isNoRecord(e) ? this.noRecord : this.failed).set(true); } }
  protected under(p: PrivatePeople['people'][number]) { return [p.job_title, p.in_hr ? null : 'not in HR'].filter(Boolean).join(', ') || undefined; }
  protected first(name: string) { return name.trim().split(/\s+/)[0]; }
}
