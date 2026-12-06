import { DOCUMENT, NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, OnInit, WritableSignal, computed, inject, input, signal } from '@angular/core';
import { PpIcon } from '../../index';
import { PpSiteLearnLink } from '../learn/learn.link';
import { type ConsentPart, type FormField, type SiteFormPageContent, type SiteFormState, SAMPLE, SLOT_TIMES } from './forms.content';
import { SITE_FORM_SENDER, type SiteFormValues } from './site-form-sender';
import { isEmail, nextWorkingDays } from './slots';

/**
 * The card of a Get started or Book a demo page: the fields, the module chips, the day and time, the consent box, Send, and the
 * confirmation that replaces the form once it is sent. Checking, choosing and sending are what the kit's preview script shows (a missing
 * or wrong field shows its line and takes focus, a fix clears its line at once, a person's words are never cleared by a check).
 * Send goes through `SiteFormSender` and nothing else: no request, no storage. Spec: SITE-15 (NH-220), kit "Site form pages".
 */
@Component({
  selector: 'div[ppSiteFormCard]',
  imports: [NgTemplateOutlet, PpIcon, PpSiteLearnLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
<form class="pp-site-form-card__form" novalidate [attr.aria-labelledby]="id('H')" [hidden]="sent()" (submit)="submit($event)">
<h2 class="pp-site-form-card__title" [id]="id('H')">{{ c().form.title }}</h2>
@if (c().form.sub) {<p class="pp-site-form-card__sub">{{ c().form.sub }}</p>}
@for (b of c().form.blocks; track $index) {
@switch (b.block) {
@case ('row') {<div class="pp-site-form-card__row pp-site-form-card__row--two">@for (f of b.fields; track f.key) {<ng-container [ngTemplateOutlet]="fieldTpl" [ngTemplateOutletContext]="{ $implicit: f }" />}</div>}
@case ('field') {<ng-container [ngTemplateOutlet]="fieldTpl" [ngTemplateOutletContext]="{ $implicit: b.field }" />}
@case ('chips') {<fieldset class="pp-field"><legend class="pp-field__label">{{ b.legend }} <span class="pp-field__optional">(optional)</span></legend><div class="pp-site-chips">@for (chip of b.chips; track chip; let i = $index) {<button class="pp-site-chip" type="button" [attr.aria-pressed]="chipsOn().includes(i)" (click)="toggleChip(i)"><span class="pp-site-chip__label">{{ chip }}</span><span class="pp-site-chip__label pp-site-chip__label--on" aria-hidden="true">{{ chip }}</span></button>}</div></fieldset>}
@case ('slots') {<fieldset class="pp-field"><legend class="pp-field__label">{{ b.legend }}</legend><div class="pp-site-slots">
<div class="pp-site-slots__row" role="group" [attr.aria-labelledby]="uid() + '-day'"><span class="pp-visually-hidden" [id]="uid() + '-day'">Day</span>@for (d of days; track d; let i = $index) {<button class="pp-site-slot" type="button" [attr.aria-pressed]="day() === i" [attr.tabindex]="day() === i ? 0 : -1" (click)="choose(day, i)" (keydown)="arrow($event, day, days.length)"><span class="pp-site-slot__label">{{ d }}</span><span class="pp-site-slot__label pp-site-slot__label--on" aria-hidden="true">{{ d }}</span></button>}</div>
<div class="pp-site-slots__row" role="group" [attr.aria-labelledby]="uid() + '-time'"><span class="pp-visually-hidden" [id]="uid() + '-time'">Time</span>@for (t of times; track t; let i = $index) {<button class="pp-site-slot" type="button" [attr.aria-pressed]="time() === i" [attr.tabindex]="time() === i ? 0 : -1" (click)="choose(time, i)" (keydown)="arrow($event, time, times.length)"><span class="pp-site-slot__label">{{ t }}</span><span class="pp-site-slot__label pp-site-slot__label--on" aria-hidden="true">{{ t }}</span></button>}</div>
<small class="pp-site-slots__note">{{ b.note }}</small></div></fieldset>}
@case ('note') {<div class="pp-field"><label class="pp-field__label" [attr.for]="id('Note')">{{ b.label }} <span class="pp-field__optional">(optional)</span></label><textarea class="pp-textarea" [id]="id('Note')" [attr.name]="c().prefix + 'Note'" [value]="note()" (input)="note.set($any($event.target).value)"></textarea></div>}
}
}
<div class="pp-field"><div class="pp-checkbox" data-req><input class="pp-checkbox__input" type="checkbox" [id]="id('Agree')" [checked]="agree()" [attr.aria-invalid]="agreeBad() ? 'true' : null" [attr.aria-describedby]="id('Agree', 'e')" (change)="tick($any($event.target).checked)">@if (c().form.consent.links.length > 1) {<label class="pp-checkbox__label" [attr.for]="id('Agree')">{{ c().form.consent.before }}<a href="#" ppSiteLearnLink>{{ c().form.consent.links[0] }}</a>{{ c().form.consent.between }}<a href="#" ppSiteLearnLink>{{ c().form.consent.links[1] }}</a>{{ c().form.consent.after }}</label>} @else {<label class="pp-checkbox__label" [attr.for]="id('Agree')">{{ c().form.consent.before }}<a href="#" ppSiteLearnLink>{{ c().form.consent.links[0] }}</a>{{ c().form.consent.after }}</label>}</div>
<div class="pp-field__error" [id]="id('Agree', 'e')" [hidden]="!agreeBad()"><svg ppIcon="octagon-alert" /><span>{{ c().form.consentError }}</span></div></div>
<button class="pp-site-button pp-site-button--dark pp-site-form-card__submit" type="submit" [attr.aria-busy]="busy() ? 'true' : null"><span>{{ c().form.submit }}</span><svg ppIcon="arrow-right" /></button>
@if (c().form.fine) {<p class="pp-site-form-card__fine">{{ c().form.fine }}</p>}
</form>
<div class="pp-site-confirm" tabindex="-1" aria-live="polite" [hidden]="!sent()">
<span class="pp-site-confirm__badge" aria-hidden="true"><svg ppIcon="check" /></span>
<h2 class="pp-site-confirm__title">{{ c().confirm.title }}</h2>
<p class="pp-site-confirm__lead">{{ c().confirm.leadBefore }}<strong data-confirm-mail>{{ sentEmail() }}</strong>{{ c().confirm.leadAfter }}</p>
<div class="pp-site-confirm__call"><svg ppIcon="calendar-days" /><span><span class="pp-site-confirm__when">{{ c().confirm.when }}<span data-confirm-when>{{ sentWhen() }}</span></span><span class="pp-site-confirm__zone">{{ c().confirm.zone }}</span></span></div>
@if (c().confirm.steps; as steps) {<ol class="pp-site-confirm__steps" aria-label="Progress">@for (s of steps; track s.label) {<li class="pp-site-confirm__step" [class.pp-site-confirm__step--done]="s.mark === 'done'" [class.pp-site-confirm__step--now]="s.mark === 'now'"><span class="pp-site-confirm__mark" aria-hidden="true">@if (s.mark === 'done') {<svg ppIcon="check" />}</span><span>{{ s.label }}</span><span class="pp-site-confirm__status">{{ s.status }}</span></li>}</ol>}
@for (alt of c().confirm.alts; track $index) {<p class="pp-site-confirm__alt"><ng-container [ngTemplateOutlet]="parts" [ngTemplateOutletContext]="{ $implicit: alt }" /></p>}
</div>

<ng-template #fieldTpl let-f>
<div class="pp-field" data-req>
<label class="pp-field__label" [attr.for]="id(f.key)">{{ f.label }}</label>
@if (f.type === 'select') {<div class="pp-select"><select class="pp-select__input" [id]="id(f.key)" [attr.name]="c().prefix + f.name" required aria-required="true" [attr.aria-invalid]="bad().includes(f.key) ? 'true' : null" [attr.aria-describedby]="describedBy(f)" (change)="pick(f.key, $any($event.target).value)"><option value="" [selected]="!value(f.key)">{{ f.placeholder }}</option>@for (o of f.options; track o) {<option [selected]="value(f.key) === o">{{ o }}</option>}</select><svg ppIcon="chevron-down" /></div>}
@else {<input class="pp-text-field" [id]="id(f.key)" [attr.name]="c().prefix + f.name" [attr.type]="f.type" [attr.autocomplete]="f.autocomplete" [attr.inputmode]="f.type === 'email' ? 'email' : null" [value]="value(f.key)" required aria-required="true" [attr.aria-invalid]="bad().includes(f.key) ? 'true' : null" [attr.aria-describedby]="describedBy(f)" (input)="pick(f.key, $any($event.target).value)">}
@if (f.help) {<div class="pp-field__help" [id]="id(f.key, 'h')">{{ f.help }}</div>}
<div class="pp-field__error" [id]="id(f.key, 'e')" [hidden]="!bad().includes(f.key)"><svg ppIcon="octagon-alert" /><span>{{ f.error }}</span></div>
</div>
</ng-template>

<ng-template #parts let-list>@for (p of list; track $index) {@if (isLink(p)) {<a href="#" ppSiteLearnLink>{{ p.link }}</a>} @else {<ng-container>{{ p }}</ng-container>}}</ng-template>
  `,
  host: { class: 'pp-site-form-card' },
})
export class PpSiteFormCard implements OnInit {
  private readonly sender = inject(SITE_FORM_SENDER);
  private readonly doc = inject(DOCUMENT);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  /** The page's words. */
  readonly content = input.required<SiteFormPageContent>();
  /** Makes the ids of this card unique where more than one is shown (`f1`, `f2` ...). */
  readonly uid = input.required<string>();
  /** What the card starts as: empty, with its errors showing, filled in, or already sent (the kit's four pictures). */
  readonly state = input<SiteFormState>('empty');

  protected readonly c = computed(() => this.content());
  protected readonly days = nextWorkingDays();
  protected readonly times = SLOT_TIMES;

  protected readonly values = signal<Record<string, string>>({});
  protected readonly chipsOn = signal<readonly number[]>([]);
  protected readonly day = signal<number>(SAMPLE.day);
  protected readonly time = signal<number>(SAMPLE.time);
  protected readonly note = signal('');
  protected readonly agree = signal(false);
  protected readonly bad = signal<readonly string[]>([]);
  protected readonly agreeBad = signal(false);
  protected readonly busy = signal(false);
  protected readonly sent = signal(false);
  protected readonly sentEmail = signal('');
  protected readonly sentWhen = signal('');

  ngOnInit(): void {
    const state = this.state();
    if (state === 'errors') {
      this.bad.set(this.fields().map((f) => f.key));
      this.agreeBad.set(true);
    }
    if (state === 'filled' || state === 'sent') {
      this.values.set(Object.fromEntries(this.fields().map((f) => [f.key, SAMPLE[f.key]])));
      this.chipsOn.set(SAMPLE.chips[this.c().kind]);
      this.agree.set(true);
    }
    if (state === 'sent') {
      this.sentEmail.set(SAMPLE.Email);
      this.sentWhen.set(`${this.days[SAMPLE.day]}, ${this.times[SAMPLE.time]}`);
      this.sent.set(true);
    }
  }

  /** The required controls, in the order they sit on the page. */
  private fields(): FormField[] {
    return this.c().form.blocks.flatMap((b) => (b.block === 'row' ? [...b.fields] : b.block === 'field' ? [b.field] : []));
  }

  protected id(key: string, part?: 'e' | 'h'): string { return `${this.c().prefix}${key}${part ? '-' + part : ''}-${this.uid()}`; }
  protected value(key: string): string { return this.values()[key] ?? ''; }
  protected isLink(p: ConsentPart): p is { link: string } { return typeof p !== 'string'; }
  protected describedBy(f: FormField): string {
    return 'help' in f && f.help ? `${this.id(f.key, 'h')} ${this.id(f.key, 'e')}` : this.id(f.key, 'e');
  }

  /** A field changed: keep what was typed, and clear that field's line at once. */
  protected pick(key: string, v: string): void {
    this.values.update((all) => ({ ...all, [key]: v }));
    if (this.bad().includes(key)) this.bad.update((list) => list.filter((k) => k !== key));
    this.cdr.detectChanges();
  }
  protected tick(on: boolean): void { this.agree.set(on); this.agreeBad.set(false); this.cdr.detectChanges(); }
  protected toggleChip(i: number): void {
    this.chipsOn.update((on) => (on.includes(i) ? on.filter((x) => x !== i) : [...on, i].sort((a, b) => a - b)));
    this.cdr.detectChanges();
  }
  protected choose(pick: WritableSignal<number>, i: number): void { pick.set(i); this.cdr.detectChanges(); }

  /** Right and Down move to the next choice of a row, Left and Up to the one before; the choice and the focus move together. */
  protected arrow(e: KeyboardEvent, pick: WritableSignal<number>, count: number): void {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const here = e.currentTarget as HTMLElement;
    const buttons = Array.from(here.parentElement!.querySelectorAll<HTMLElement>('button'));
    const to = (buttons.indexOf(here) + step + count) % count;
    pick.set(to);
    this.cdr.detectChanges();
    buttons[to]?.focus();
  }

  protected async submit(e: Event): Promise<void> {
    e.preventDefault();
    if (this.busy()) return;
    const typed = (key: string) => this.value(key).trim();
    const bad = this.fields().filter((f) => !typed(f.key) || (f.type === 'email' && !isEmail(typed(f.key)))).map((f) => f.key);
    this.bad.set(bad);
    this.agreeBad.set(!this.agree());
    this.cdr.detectChanges();
    const first = bad.length ? this.id(bad[0]!) : !this.agree() ? this.id('Agree') : null;
    if (first) { this.host.querySelector<HTMLElement>(`[id="${first}"]`)?.focus(); return; }

    const values: SiteFormValues = { chips: this.c().form.blocks.flatMap((b) => (b.block === 'chips' ? b.chips.filter((_, i) => this.chipsOn().includes(i)) : [])), day: this.days[this.day()]!, time: this.times[this.time()]!, agreed: true };
    for (const f of this.fields()) values[f.key.toLowerCase()] = typed(f.key);
    if (this.c().form.blocks.some((b) => b.block === 'note')) values['note'] = this.note();
    this.busy.set(true);
    this.cdr.detectChanges();
    const answer = await this.sender.send(this.c().kind, values).catch((): 'failed' => 'failed');
    this.busy.set(false);
    this.cdr.detectChanges();
    if (answer !== 'sent') return;

    this.sentEmail.set(typed('Email'));
    this.sentWhen.set(`${this.days[this.day()]}, ${this.times[this.time()]}`);
    this.sent.set(true);
    this.cdr.detectChanges();
    this.host.querySelector<HTMLElement>('[aria-live]')?.focus();
    // As on the approved site, the page scrolls so the card sits just under the header.
    const win = this.doc.defaultView;
    win?.scrollTo({ top: this.host.getBoundingClientRect().top + win.scrollY - 110, behavior: 'smooth' });
  }
}
