import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgTemplateOutlet } from '@angular/common';

/** NH-387: a company's logo in a fixed white box, or its name. Spec: core/company-logo.md */
@Component({
  selector: 'pp-company-logo',
  imports: [RouterLink, NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ng-template #inner>@if (src()) {<img class="pp-company-logo__image" [src]="src()" [alt]="name() + ' logo'">} @else {<span class="pp-company-logo__name">{{ name() }}</span>}</ng-template>
    @if (link()) {
      <a [class]="cls()" data-theme="light" [routerLink]="link()" [attr.aria-label]="name() + ' home'" [attr.title]="src() ? null : name()"><ng-container [ngTemplateOutlet]="inner" /></a>
    } @else {
      <span [class]="cls()" data-theme="light" [attr.title]="src() ? null : name()"><ng-container [ngTemplateOutlet]="inner" /></span>
    }
  `,
  host: { style: 'display: contents' },
})
export class PpCompanyLogo {
  readonly name = input.required<string>();
  readonly src = input<string>();
  readonly size = input<'header' | 'large'>('header');
  readonly link = input<string>();
  /** Extra classes on the box (the top bar's brand slot). */
  readonly extra = input('');
  protected cls(): string {
    return ['pp-company-logo', this.size() === 'large' ? 'pp-company-logo--large' : '', this.src() ? '' : 'pp-company-logo--text', this.extra()].filter(Boolean).join(' ');
  }
}
