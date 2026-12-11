import { ChangeDetectionStrategy, Component, effect, inject, input, model, signal } from '@angular/core';
import { BreakpointObserver } from '@angular/cdk/layout';
import { toSignal } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { map } from 'rxjs';
import { PpButton, PpConfigVersion, PpDl, PpDrawer, PpDrawerFooter, PpPageHeader, PpSectionMessage, PpSkeleton, PpSkeletonGroup } from '../../ds';
import { FLAG_WORDS, FlagsApi, type Flag } from './flags';

/** At 390 wide the Why opens as its own page (F-5). The same width the record page uses. */
export function phoneWidth() {
  return toSignal(inject(BreakpointObserver).observe('(max-width: 767px)').pipe(map((r) => r.matches)), { initialValue: false });
}

/** Rule, What it saw and Settings version, from the tile's own `why` (rule 4). */
@Component({
  selector: 'app-why-content',
  imports: [PpConfigVersion, PpDl],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dl ppDl>
      @if (flag().facts) {
        @if (flag().saw) { <dt>{{ w.saw }}</dt><dd><div>{{ flag().saw }}</div>@if (flag().overdue) { <div>{{ flag().overdue }}</div> }</dd> }
        @if (flag().whyRule) { <dt>{{ w.rule }}</dt><dd>{{ flag().whyRule }}</dd> }
        @if (flag().limitVersion !== null) { <dt>{{ w.limits }}</dt><dd><pp-config-version [version]="flag().limitVersion!" [bare]="true" [boxed]="false" /></dd> }
      } @else {
        <dt>{{ w.rule }}</dt><dd>{{ flag().title }}</dd>
        @if (flag().saw) { <dt>{{ w.saw }}</dt><dd>{{ flag().saw }}</dd> }
        @if (flag().version !== null) { <dt>{{ w.settings }}</dt><dd><pp-config-version [version]="flag().version!" [prefix]="w.settings" [bare]="true" [boxed]="false" /></dd> }
      }
    </dl>
  `,
})
export class WhyContent {
  readonly flag = input.required<Flag>();
  protected readonly w = FLAG_WORDS;
}

/** The desktop drawer. Close and Escape give focus back to the link that opened it (the drawer does that). */
@Component({
  selector: 'app-why-drawer',
  imports: [PpButton, PpDrawer, PpDrawerFooter, WhyContent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (shown(); as f) {
      <pp-drawer #d [open]="!!flag()" (closed)="gone()" [heading]="w.why" [description]="f.title">
        <div class="pp-stack pp-gap-200"><app-why-content [flag]="f" /></div>
        <pp-drawer-footer><button ppButton type="button" (click)="d.close()">{{ w.close }}</button></pp-drawer-footer>
      </pp-drawer>
    }
  `,
})
export class WhyDrawer {
  readonly flag = model<Flag | null>(null);
  /** The flag shown. The drawer is on the page only while it is open, so a closed Why leaves no drawer in the page. */
  protected readonly shown = signal<Flag | null>(null);
  protected readonly w = FLAG_WORDS;
  private opener: HTMLElement | null = null;
  constructor() {
    effect(() => {
      const f = this.flag();
      if (f) { this.opener ??= document.activeElement as HTMLElement | null; this.shown.set(f); }
    });
  }
  /** Close and Escape: the drawer leaves the page and focus goes back to the link that opened it. */
  protected gone(): void {
    const back = this.opener;
    this.opener = null;
    this.flag.set(null);
    this.shown.set(null);
    setTimeout(() => back?.focus());
  }
}

/** A Why link's click: on a wide screen it opens the drawer; on a phone it goes to the page `{base}/{id}` (F-5). NH-346: a hiring manager's base is `/hire/mine/why`. */
export function whyOpener(open: (f: Flag) => void, base: () => string = () => '/hire/why') {
  const phone = phoneWidth();
  const router = inject(Router);
  return (e: Event, f: Flag) => {
    e.preventDefault();
    if (phone()) void router.navigate([base(), f.id]);
    else open(f);
  };
}

/** `/hire/why/:tileId`: the flag looked up in the caller's own tiles answer; anything else is the not-found state (D-RUI-05.12). */
@Component({
  selector: 'app-why-page',
  imports: [PpPageHeader, PpSectionMessage, PpSkeleton, PpSkeletonGroup, WhyContent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="pp-stack pp-gap-200">
      @switch (state()) {
        @case ('loading') {
          <pp-skeleton-group label="Loading" class="pp-stack pp-gap-200"><pp-skeleton shape="heading" width="40%" /><pp-skeleton shape="card" /></pp-skeleton-group>
        }
        @case ('ready') {
          @if (flag(); as f) {
            <pp-page-header [heading]="w.why" [description]="f.title" />
            <app-why-content [flag]="f" />
          }
        }
        @default { <pp-section-message tone="danger" [heading]="w.notFound" /> }
      }
    </div>
  `,
})
export class WhyPage {
  readonly tileId = input.required<string>();
  /** Route data on `/hire/mine/why/:tileId`: the manager's page uses the manager's cut (NH-346 rule 1a). */
  readonly manager = input(false);
  private readonly api = inject(FlagsApi);
  protected readonly w = FLAG_WORDS;
  protected readonly state = signal<'loading' | 'ready' | 'missing'>('loading');
  protected readonly flag = signal<Flag | null>(null);

  constructor() {
    effect(() => { void this.load(this.tileId()); });
  }

  private async load(id: string): Promise<void> {
    this.state.set('loading');
    this.flag.set(null);
    const flags = await this.api.flags(this.manager());
    if (id !== this.tileId()) return;
    const f = flags?.find((x) => x.id === id) ?? null;
    this.flag.set(f);
    this.state.set(f ? 'ready' : 'missing');
  }
}
