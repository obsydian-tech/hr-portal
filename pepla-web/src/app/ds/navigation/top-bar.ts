import { ChangeDetectionStrategy, Component, ViewEncapsulation, DestroyRef, ElementRef, HostListener, afterNextRender, afterRenderEffect, computed, effect, inject, input, model, output, signal, viewChild } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { cutGap, fitWords } from './fit-words';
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

/**
 * The top bar: the places as words, and the band under them. Spec: navigation/top-bar.md; NH-571, NH-574.
 * Computer (768 and wider): one line of words, and what does not fit goes into More. Phone: two lines that scroll sideways, and the top row slides away while the page is read.
 */
@Component({
  selector: 'pp-top-navigation[places]',
  imports: [PpCompanyLogo, PpIcon, RouterLink, NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.None,
  template: `
    <ng-template #one let-p>
      <a class="pp-top-bar__item" [routerLink]="p.link" [attr.aria-current]="p.current" [attr.aria-label]="p.word === p.label ? null : p.label" (click)="more.set(false)"><span class="pp-top-bar__word" [attr.data-word]="p.word">{{ p.word }}</span></a>
    </ng-template>
    <ng-template #askButton>@if (showAsk()) { <button class="pp-top-bar__search" type="button" aria-haspopup="dialog" [attr.aria-expanded]="askOpen()" [attr.aria-label]="waiting() ? 'Ask Batsi, ' + waiting() + ' waiting' : 'Ask Batsi'" (click)="ask.emit()"><span class="pp-top-bar__search-label">Ask Batsi</span>@if (waiting()) { <span class="pp-top-bar__count">{{ waiting() }}</span> }<kbd aria-hidden="true">/</kbd></button> }</ng-template>
    <ng-template #settings>@if (places().settings; as s) { <a class="pp-top-bar__item" [routerLink]="s.link" [attr.aria-current]="s.current"><span class="pp-top-bar__word" data-word="Settings">Settings</span></a> }</ng-template>
    <ng-template #end><div class="pp-top-bar__end">@if (phone()) { <ng-container [ngTemplateOutlet]="askButton" /> }<button class="pp-top-bar__account" type="button" aria-haspopup="menu" [attr.aria-expanded]="accountOpen()" [attr.aria-label]="'Your account, ' + userName()" (click)="account.emit()"><span data-account>{{ phone() ? userName().split(' ')[0] : userName() }}</span><svg ppIcon="chevron-down" /></button></div></ng-template>
    <div class="pp-top-bar__row" #row>
      <div class="pp-top-bar__brand">
        <pp-company-logo [name]="company()" [src]="logo()" [link]="home()" />
        @if (logo() && !phone() && beside()) { <span class="pp-top-bar__name" data-name [attr.title]="company()">{{ company() }}</span> }
      </div>
      @if (phone()) { <ng-container [ngTemplateOutlet]="end" /> }
      <nav class="pp-top-bar__nav" aria-label="Main" #nav>
        <ul class="pp-top-bar__list">
          @for (w of shown().words; track w.id) { <li><ng-container [ngTemplateOutlet]="one" [ngTemplateOutletContext]="{ $implicit: w }" /></li> }
          @if (!phone() && shown().more.length) {
            <li data-more>
              <button #moreButton class="pp-top-bar__item pp-top-bar__more" type="button" [attr.aria-expanded]="more()" [attr.aria-current]="moreCurrent()" (click)="more.set(!more())"><span class="pp-top-bar__word" data-word="More">More</span><svg ppIcon="chevron-down" /></button>
              @if (more()) { <ul data-list>@for (w of shown().more; track w.id) { <li><ng-container [ngTemplateOutlet]="one" [ngTemplateOutletContext]="{ $implicit: w }" /></li> }</ul> }
            </li>
          }
          @if (phone() && places().settings) { <li><ng-container [ngTemplateOutlet]="settings" /></li> }
        </ul>
        @if (!phone()) {
          @if (logo()) { <span data-measure data-copy aria-hidden="true"><span class="pp-top-bar__name pp-top-bar__name--out" [attr.data-word]="company()"></span></span> }
          <span data-measure aria-hidden="true" #measure>@for (w of all(); track w.id) { <span class="pp-top-bar__word" [attr.data-word]="w.word"></span> }</span>
          <ng-container [ngTemplateOutlet]="askButton" />
          @if (places().settings) { <ng-container [ngTemplateOutlet]="settings" /> }
        }
      </nav>
      @if (!phone()) { <ng-container [ngTemplateOutlet]="end" /> }
    </div>
    <div class="pp-top-bar__band">
      @if (places().band.places.length) {
        <nav class="pp-top-bar__places" [attr.aria-label]="places().band.name">@for (p of places().band.places; track p.id) { <ng-container [ngTemplateOutlet]="one" [ngTemplateOutletContext]="{ $implicit: p }" /> }</nav>
      } @else { <span class="pp-top-bar__page">{{ places().band.name }}</span> }
      @if (chats() && phone()) { <button #chatsButton class="pp-top-bar__item pp-top-bar__chats" data-chats type="button" aria-controls="pp-side-navigation" [attr.aria-expanded]="chatsOpen()" (click)="chatsOpen.set(!chatsOpen())"><span class="pp-top-bar__word" data-word="Chats">Chats</span></button> }
    </div>
  `,
  styles: `
    .pp-top-bar [data-more] { position: relative; }
    .pp-top-bar [data-measure] { position: absolute; visibility: hidden; display: flex; pointer-events: none; height: 0; overflow: hidden; font: var(--font-label); letter-spacing: var(--font-label-tracking); }
    .pp-top-bar [data-copy] > span::after { content: attr(data-word); }
    .pp-top-bar [data-list] { position: absolute; top: 100%; right: 0; margin: 0; padding: var(--space-100) var(--space-200); list-style: none; background: var(--elevation-surface-overlay); border: var(--border-width) solid var(--color-border); border-radius: var(--radius-medium); z-index: 1; }
    /* The logo sits inside pp-company-logo, so the design system's rule for the area to tap (brand > a) does not reach it: the same area, one level down */
    @media (max-width: 767px) {
      /* The bar is always in view: without this the page's scroll padding moves the page each time the focus lands on the bar */
      .pp-top-bar :is(a, button) { scroll-margin-top: calc(-1 * var(--_top-bar-height, 0px)); }
      .pp-top-bar .pp-top-bar__brand pp-company-logo { position: relative; min-width: 0; }
      .pp-top-bar .pp-top-bar__brand pp-company-logo > a { position: relative; }
      .pp-top-bar .pp-top-bar__brand pp-company-logo > a::after { content: ""; position: absolute; inset: 50% 0 auto; height: var(--size-touch-target); transform: translateY(-50%); }
    }
  `,
  host: { class: 'pp-top-bar', role: 'banner', '[attr.data-row-hidden]': 'phone() && away() ? "true" : null' },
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
  /** The Chats button, for the Ask Batsi page on a phone; `chatsOpen` is the chat list. */
  readonly chats = input(false);
  readonly chatsOpen = model(false);
  readonly ask = output<void>();
  readonly account = output<void>();
  protected readonly phone = toSignal(inject(BreakpointObserver).observe('(max-width: 767px)').pipe(map((r) => r.matches)), { initialValue: false });
  protected readonly more = signal(false);
  /** The top row is away (phone only). */
  protected readonly away = signal(false);
  /** The company's name stands beside its logo while every word fits with it there. */
  protected readonly beside = signal(true);
  private readonly moved = signal<ReadonlySet<string>>(new Set());
  protected readonly all = computed(() => [...this.places().words, ...this.places().more]);
  protected readonly shown = computed(() => this.phone()
    ? { words: this.all(), more: [] as BarWord[] }
    : { words: this.places().words.filter((w) => !this.moved().has(w.id)), more: [...this.places().words.filter((w) => this.moved().has(w.id)), ...this.places().more] });
  /** `"true"` while the open place is in More: a group is `"true"`, a place itself is `"page"` only where it stands. */
  protected readonly moreCurrent = computed(() => (this.shown().more.some((w) => w.current) ? 'true' : null));
  private readonly moreButton = viewChild<ElementRef<HTMLElement>>('moreButton');
  private readonly chatsButton = viewChild<ElementRef<HTMLElement>>('chatsButton');
  private readonly nav = viewChild<ElementRef<HTMLElement>>('nav');
  private readonly measure = viewChild<ElementRef<HTMLElement>>('measure');
  private readonly row = viewChild<ElementRef<HTMLElement>>('row');
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  /** The space between words on a phone: the right edge of the screen cuts a word. */
  private cut(): void {
    for (const box of this.host.querySelectorAll<HTMLElement>('.pp-top-bar__list, .pp-top-bar__places')) {
      box.style.columnGap = '';
      if (!this.phone()) continue;
      const pad = parseFloat(getComputedStyle(box).paddingLeft) || 0;
      const g = cutGap([...box.querySelectorAll('.pp-top-bar__item')].map((c) => c.getBoundingClientRect().width), box.clientWidth, pad);
      if (g !== 20) box.style.columnGap = `${g}px`;
    }
  }

  /** Which words go into More, and whether the name stays beside the logo. */
  private fit(): void {
    this.cut();
    this.below();
    const nav = this.nav()?.nativeElement, m = this.measure()?.nativeElement, row = this.row()?.nativeElement;
    if (!nav || !m || !row || this.phone() || this.more() || row.querySelector(':focus-visible')) return;
    const gap = parseFloat(getComputedStyle(nav).columnGap) || 0;
    const ask = nav.querySelector<HTMLElement>('.pp-top-bar__search');
    if (ask) ask.style.flexBasis = '0px'; // room is counted with Ask Batsi at its smallest
    const fixed = [...nav.children].filter((c) => !c.matches('[data-measure], .pp-top-bar__list')).reduce((t, c) => t + c.getBoundingClientRect().width + gap, 0);
    if (ask) ask.style.flexBasis = '';
    const words = this.places().words;
    const widths = [...m.children].map((c) => c.getBoundingClientRect().width).slice(0, words.length);
    const copy = nav.querySelector<HTMLElement>('[data-copy] > span');
    const nameW = copy ? copy.getBoundingClientRect().width + (parseFloat(getComputedStyle(copy).marginLeft) || 0) : 0;
    const bare = nav.clientWidth - fixed + (copy && this.beside() ? nameW : 0);
    // Numbers come with NAV-06a: until then no word carries one.
    const go = (room: number) => fitWords(widths, words.map(() => false), room, 60, gap, this.places().more.length > 0);
    const keep = !copy || !go(bare - nameW).length;
    if (this.beside() !== keep) this.beside.set(keep);
    const ids = new Set(go(keep ? bare - nameW : bare).map((i) => words[i].id));
    if (ids.size !== this.moved().size || [...ids].some((i) => !this.moved().has(i))) this.moved.set(ids);
  }

  /** Only the bar in the app's frame hides and tells the chat list where it ends: a sample on a page of examples does neither. */
  private framed = false;
  private inFrame(): boolean { return !!this.host.parentElement?.matches('.pp-app-shell:not(.pp-app-shell--inline)'); }

  /** Where the bar ends, for the chat list on a phone (the paused message can stand above the bar). */
  private below(): void {
    const root = document.documentElement.style;
    if (!this.inFrame()) return;
    this.framed = true;
    if (this.phone()) root.setProperty('--_bar-bottom', `${this.host.getBoundingClientRect().bottom}px`);
    else root.removeProperty('--_bar-bottom');
  }

  /** The open word slides into view in both rows: it stays where it is if the row at its start shows it whole. */
  private bring(): void {
    if (!this.phone()) return;
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    for (const box of this.host.querySelectorAll<HTMLElement>('.pp-top-bar__list, .pp-top-bar__places')) {
      const on = box.querySelector<HTMLElement>('[aria-current]');
      if (!on) continue;
      const b = box.getBoundingClientRect(), o = on.getBoundingClientRect();
      const atStart = o.left - b.left + box.scrollLeft, end = atStart + o.width;
      const left = end <= box.clientWidth ? 0 : Math.max(0, Math.min(box.scrollWidth - box.clientWidth, atStart - (b.width - o.width) / 2));
      box.scrollTo({ left, behavior: calm ? 'auto' : 'smooth' });
    }
  }

  constructor() {
    const win = window, router = inject(Router), gone = inject(DestroyRef);
    // Only the person's own scrolling hides the row: after a page change, movement only sets the new starting point until they touch, turn the wheel, press a key or tap.
    let last = win.scrollY, own = true;
    const mine = () => { if (!own) { own = true; last = win.scrollY; } };
    for (const e of ['touchstart', 'touchmove', 'wheel', 'keydown', 'pointerdown']) win.addEventListener(e, mine, { passive: true });
    const scroll = () => {
      if (!this.phone() || !this.inFrame()) return;
      const max = Math.max(0, document.documentElement.scrollHeight - win.innerHeight), y = Math.max(0, Math.min(win.scrollY, max));
      if (!own) { last = y; return; }
      if (y === 0) { last = 0; this.away.set(false); return; }
      if (Math.abs(y - last) < 8) return;
      const down = y > last;
      last = y;
      const row = this.row()?.nativeElement;
      // The bar's own place: under what stands above it (the paused message), which it never moves over.
      let start = 0;
      for (let p = this.host.previousElementSibling; p; p = p.previousElementSibling) start += (p as HTMLElement).offsetHeight || 0;
      this.away.set(down && !!row && y > start + row.offsetHeight && !this.accountOpen() && !this.chatsOpen() && !row.querySelector(':focus-visible'));
    };
    win.addEventListener('scroll', scroll, { passive: true });
    const sub = router.events.subscribe((e) => { if (e instanceof NavigationEnd) { this.away.set(false); last = win.scrollY; own = false; } });
    // Keyboard focus in the row shows it and holds it; a tapped word keeps the focus but does not count.
    const focus = (e: FocusEvent) => { if ((e.target as HTMLElement).matches(':focus-visible') && this.row()?.nativeElement.contains(e.target as Node)) this.away.set(false); };
    this.host.addEventListener('focusin', focus);
    // Measuring waits while the keyboard is in the row or More is open: it catches up when that ends.
    const left = () => setTimeout(() => this.fit());
    this.host.addEventListener('focusout', left);
    effect(() => { if (!this.more()) left(); });
    effect(() => { if (!this.phone() || this.accountOpen() || this.chatsOpen()) this.away.set(false); });
    // The bar may have been on its way back when it was last measured.
    effect(() => { if (this.chatsOpen()) this.below(); });
    // However the chat list was closed by Escape, the focus goes to the Chats button.
    let escapedAt = 0, wasOpen = false;
    const escaping = (e: KeyboardEvent) => { if (e.key === 'Escape' && !(e.target as HTMLElement | null)?.closest?.('input, textarea, [role="dialog"], [role="alertdialog"], dialog')) escapedAt = Date.now(); };
    document.addEventListener('keydown', escaping, true);
    effect(() => { const open = this.chatsOpen(); if (wasOpen && !open && Date.now() - escapedAt < 400) this.focusChats(); wasOpen = open; });
    afterRenderEffect(() => {
      this.places(); this.phone(); this.company(); this.logo(); this.userName(); this.waiting(); this.showAsk();
      setTimeout(() => { this.bring(); this.fit(); });
    });
    const seen = new ResizeObserver(() => this.fit());
    afterNextRender(() => { seen.observe(this.host); seen.observe(this.nav()!.nativeElement); const r = this.row(); if (r) for (const c of r.nativeElement.children) seen.observe(c); document.fonts?.ready.then(() => this.fit()); });
    win.addEventListener('resize', () => this.below());
    gone.onDestroy(() => {
      for (const e of ['touchstart', 'touchmove', 'wheel', 'keydown', 'pointerdown']) win.removeEventListener(e, mine);
      document.removeEventListener('keydown', escaping, true); win.removeEventListener('scroll', scroll); sub.unsubscribe(); seen.disconnect(); this.host.removeEventListener('focusin', focus); this.host.removeEventListener('focusout', left);
      if (this.framed) document.documentElement.style.removeProperty('--_bar-bottom');
    });
  }

  /** The focus goes back to the Chats button; a few tries, because the closing list and dialog still move the focus about. */
  private focusChats(): void {
    let tries = 0;
    const go = () => { const b = this.chatsButton()?.nativeElement; b?.focus(); if (b && document.activeElement !== b && ++tries < 6) setTimeout(go, 60); };
    setTimeout(go);
  }

  @HostListener('document:keydown.escape', ['$event']) protected escape(e: Event) {
    if (this.more()) { this.more.set(false); this.moreButton()?.nativeElement.focus(); return; }
    // The chat list closes only when Escape has nothing nearer to close: the search box and a dialog take it first.
    if (this.chatsOpen() && !(e.target as HTMLElement | null)?.closest('input, textarea, [role="dialog"], [role="alertdialog"], dialog')) { this.chatsOpen.set(false); this.focusChats(); }
  }
  @HostListener('document:click', ['$event']) protected outside(e: Event) { if (this.more() && !this.host.querySelector('[data-more]')?.contains(e.target as Node)) { this.more.set(false); this.moreButton()?.nativeElement.focus(); } }
  @HostListener('document:keydown', ['$event']) protected slash(e: KeyboardEvent) {
    if (!this.showAsk() || e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).closest('input, textarea, select, [contenteditable="true"]')) return;
    e.preventDefault();
    this.ask.emit();
  }
}
