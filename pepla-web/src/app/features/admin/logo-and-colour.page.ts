import { CompanyService } from '../../core/company.service';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { PpBrandPreview, PpButton, PpCard, PpFlags, PpPageHeader, PpSectionMessage, PpSectionMessageActions, PpSkeleton, PpSkeletonGroup } from '../../ds';
import { CompanyColourService, type ColourAnswer } from '../../core/admin/company-colour.service';
import { CompanyName } from '../../core/company-name';
import { LogoCard } from './logo-card';

/** Words of NH-392: W-392.1 (heading, card), W-392.2 (flag), W-392.4 (could not load), W-392.5 (design system words). */
const W = {
  page: 'Logo and colour',
  card: 'Colour',
  saved: 'Accent colour saved',
  loadFail: 'Logo and colour could not be loaded.',
  tryAgain: 'Try again',
  changed: 'Someone else changed this. Here is the latest.',
  failed: 'This could not be saved. Your changes are still here. Try again.',
} as const;

/** NH-392 (MT-06): Logo and colour (/admin/logo-and-colour). One card, Colour: the colour part, and a save that sends a hex or nothing. */
@Component({
  selector: 'app-logo-and-colour',
  imports: [LogoCard, PpBrandPreview, PpButton, PpCard, PpPageHeader, PpSectionMessage, PpSectionMessageActions, PpSkeleton, PpSkeletonGroup],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="pp-stack pp-gap-300">
      <pp-page-header [heading]="w.page" />
      @switch (state()) {
        @case ('ready') {
          <app-logo-card />
          <pp-card [heading]="w.card" [level]="2">
            @if (message(); as m) { <pp-section-message [tone]="m.tone" [heading]="m.text" /> }
            <pp-brand-preview [company]="company()" [(value)]="value" [busy]="busy()" [disabled]="paused()" (save)="save()" />
          </pp-card>
        }
        @case ('failed') {
          <pp-section-message tone="danger" [heading]="w.loadFail">
            <pp-section-message-actions><button ppButton type="button" (click)="load()">{{ w.tryAgain }}</button></pp-section-message-actions>
          </pp-section-message>
        }
        @default {
          <pp-skeleton-group label="Loading logo and colour" class="pp-stack pp-gap-200">
            <pp-skeleton shape="heading" width="40%" /><pp-skeleton shape="card" />
          </pp-skeleton-group>
        }
      }
    </div>
  `,
})
export class LogoAndColourPage {
  protected readonly paused = inject(CompanyService).paused;
  private readonly svc = inject(CompanyColourService);
  private readonly held = inject(CompanyName);
  private readonly flags = inject(PpFlags);
  protected readonly w = W;
  protected readonly company = this.held.name;
  protected readonly state = signal<'loading' | 'ready' | 'failed'>('loading');
  protected readonly value = signal('');
  protected readonly busy = signal(false);
  protected readonly message = signal<{ tone: 'warning' | 'danger'; text: string } | null>(null);
  private version = 0;

  constructor() { void this.load(); }

  protected async load(): Promise<void> {
    this.state.set('loading');
    const a = await this.svc.load();
    if (!a) { this.state.set('failed'); return; }
    this.take(a);
    this.state.set('ready');
  }

  private take(a: ColourAnswer): void {
    this.version = a.version;
    this.value.set(a.colour?.hex ?? '');
  }

  /**
   * The part emits '' for an empty field and for a half-typed one, so the value is read here (D-392.14): empty means the standard
   * colour (null), exactly six hex characters is sent upper-cased, and 1 to 5 characters send nothing.
   */
  protected async save(): Promise<void> {
    const typed = this.value().replace(/\s/g, '').replace(/^#/, '');
    if (typed !== '' && !/^[0-9a-f]{6}$/i.test(typed)) return;
    this.busy.set(true);
    this.message.set(null);
    const out = await this.svc.save(this.version, typed === '' ? null : typed.toUpperCase());
    if (out.kind === 'dropped') return;
    this.busy.set(false);
    if (out.kind === 'saved') {
      this.take(out.answer);
      const c = out.answer.colour;
      this.held.colour.set(c ? { use: c.use, light: c.light, dark: c.dark } : null);
      this.flags.show({ tone: 'success', title: W.saved });
    } else if (out.kind === 'changed') {
      this.take(out.latest);
      this.message.set({ tone: 'warning', text: W.changed });
    } else if (out.kind === 'paused') {
      this.paused.set(true);
    } else {
      this.message.set({ tone: 'danger', text: W.failed });
    }
  }
}
