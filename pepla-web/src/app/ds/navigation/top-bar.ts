import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { BreakpointObserver } from '@angular/cdk/layout';
import { RouterLink } from '@angular/router';
import { NgTemplateOutlet } from '@angular/common';
import { map } from 'rxjs';
import { PpCompanyLogo } from '../core/company-logo';
import { PpIcon } from '../core/icon';

export interface BarPlace { id: string; label: string; word: string; link: string; current: 'page' | 'true' | null; }
/** A word of the top row. A group holds its places; a place on its own holds none. */
export interface BarWord extends BarPlace { places: BarPlace[]; }
export interface BarPlaces {
  words: BarWord[];
  more: BarWord[];
  settings: { link: string; current: 'page' | 'true' | null; places: (BarPlace & { section: string })[] } | null;
  band: { name: string; places: BarPlace[] };
}

/** The top bar: the places as words, and the band under them. Spec: navigation/top-bar.md */
@Component({
  selector: 'pp-top-navigation[places]',
  imports: [PpCompanyLogo, PpIcon, RouterLink, NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ng-template #one let-p>
      <a class="pp-top-bar__item" [routerLink]="p.link" [attr.aria-current]="p.current" [attr.aria-label]="p.word === p.label ? null : p.label" (click)="more.set(false)"><span class="pp-top-bar__word" [attr.data-word]="p.word">{{ p.word }}</span></a>
    </ng-template>
    <div class="pp-top-bar__row">
      <div class="pp-top-bar__brand">
        <pp-company-logo [name]="company()" [src]="logo()" [link]="home()" />
        @if (logo() && !phone()) { <span data-name [attr.title]="company()">{{ company() }}</span> }
      </div>
      <nav class="pp-top-bar__nav" aria-label="Main">
        <ul class="pp-top-bar__list">
          @for (w of places().words; track w.id) { <li><ng-container [ngTemplateOutlet]="one" [ngTemplateOutletContext]="{ $implicit: w }" /></li> }
          @if (places().more.length) {
            <li data-more>
              <button #moreButton class="pp-top-bar__item pp-top-bar__more" type="button" [attr.aria-expanded]="more()" [attr.aria-current]="moreCurrent() ? 'true' : null" (click)="more.set(!more())"><span class="pp-top-bar__word" data-word="More">More</span><svg ppIcon="chevron-down" /></button>
              @if (more()) { <ul data-list>@for (w of places().more; track w.id) { <li><ng-container [ngTemplateOutlet]="one" [ngTemplateOutletContext]="{ $implicit: w }" /></li> }</ul> }
            </li>
          }
        </ul>
        @if (showAsk()) {
          <button class="pp-top-bar__search" type="button" aria-haspopup="dialog" [attr.aria-expanded]="askOpen()" [attr.aria-label]="waiting() ? 'Ask Batsi, ' + waiting() + ' waiting' : 'Ask Batsi'" (click)="ask.emit()"><span class="pp-top-bar__search-label">Ask Batsi</span>@if (waiting()) { <span class="pp-top-bar__count">{{ waiting() }}</span> }<kbd aria-hidden="true">/</kbd></button>
        }
        @if (places().settings; as s) { <a class="pp-top-bar__item" [routerLink]="s.link" [attr.aria-current]="s.current"><span class="pp-top-bar__word" data-word="Settings">Settings</span></a> }
      </nav>
      <div class="pp-top-bar__end">
        <button class="pp-top-bar__account" type="button" aria-haspopup="menu" [attr.aria-expanded]="accountOpen()" [attr.aria-label]="'Your account, ' + userName()" (click)="account.emit()"><span>{{ userName() }}</span><svg ppIcon="chevron-down" /></button>
      </div>
    </div>
    <div class="pp-top-bar__band">
      @if (places().band.places.length) {
        <nav class="pp-top-bar__places" [attr.aria-label]="places().band.name">@for (p of places().band.places; track p.id) { <ng-container [ngTemplateOutlet]="one" [ngTemplateOutletContext]="{ $implicit: p }" /> }</nav>
      } @else { <span class="pp-top-bar__page">{{ places().band.name }}</span> }
    </div>
  `,
  styles: `
    [data-more] { position: relative; }
    [data-list] { position: absolute; top: 100%; right: 0; margin: 0; padding: var(--space-100) var(--space-200); list-style: none; background: var(--elevation-surface-overlay); border: var(--border-width) solid var(--color-border); border-radius: var(--radius-medium); z-index: 1; }
    [data-name] { max-width: 180px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-left: var(--space-100); }
  `,
  host: { class: 'pp-top-bar', role: 'banner' },
})
export class PpTopBar {
  readonly places = input.required<BarPlaces>();
  readonly userName = input.required<string>();
  readonly company = input('');
  readonly logo = input<string>();
  readonly home = input('/');
  readonly showAsk = input(false);
  readonly waiting = input(0);
  readonly askOpen = input(false);
  readonly accountOpen = input(false);
  readonly ask = output<void>();
  readonly account = output<void>();
  protected readonly phone = toSignal(inject(BreakpointObserver).observe('(max-width: 767px)').pipe(map((r) => r.matches)), { initialValue: false });
  protected readonly more = signal(false);
  protected readonly moreCurrent = computed(() => this.places().more.some((w) => w.current));
  private readonly moreButton = viewChild<ElementRef<HTMLElement>>('moreButton');
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  @HostListener('document:keydown.escape') protected escape() { if (this.more()) { this.more.set(false); this.moreButton()?.nativeElement.focus(); } }
  @HostListener('document:click', ['$event']) protected outside(e: Event) { if (this.more() && !this.host.querySelector('[data-more]')?.contains(e.target as Node)) { this.more.set(false); this.moreButton()?.nativeElement.focus(); } }
  @HostListener('document:keydown', ['$event']) protected slash(e: KeyboardEvent) {
    if (!this.showAsk() || e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).closest('input, textarea, select, [contenteditable="true"]')) return;
    e.preventDefault();
    this.ask.emit();
  }
}
