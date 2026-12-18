import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { PpButton, PpCard, PpCompanyLogo, PpField, PpFileUpload, PpFlags, PpSectionMessage } from '../../ds';
import { CompanyLogoService } from '../../core/admin/company-logo.service';
import { CompanyName } from '../../core/company-name';

const MB = 1_048_576;

/** NH-393: the Logo card. Empty, then "Check your logo" (nothing sent), then saved. */
@Component({
  selector: 'app-logo-card',
  imports: [PpButton, PpCard, PpCompanyLogo, PpField, PpFileUpload, PpSectionMessage],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display: contents' },
  template: `
    <pp-card [heading]="mode() === 'preview' ? 'Check your logo' : 'Logo'" [level]="2">
      @if (mode() === 'empty') {
        @if (changed()) { <pp-section-message tone="warning" heading="Someone else changed this. Here is the latest." /> }
        <p>Shown in the header of every page and at the top of every email.</p>
        <pp-field label="Logo" [error]="error()">
          <pp-file-upload dropText="Drag your logo here, or " hint="PNG or JPG, up to 1 MB. Square or wide both fit." accept="image/png,image/jpeg" (files)="pick($event)" />
        </pp-field>
      }
      @if (mode() === 'preview') {
        <div class="pp-stack pp-gap-200">
          @for (theme of ['light', 'dark']; track theme) {
            <pp-card [attr.data-theme]="theme" [level]="3"><div class="pp-inline">
              <pp-company-logo [name]="name()" [src]="preview()!" />
              <pp-company-logo [name]="name()" [src]="preview()!" size="large" />
            </div></pp-card>
          }
          @if (error()) { <p role="alert">{{ error() }}</p> }
          @if (failed()) { <pp-section-message tone="danger" heading="The logo could not be saved. Try again." /> }
          <div class="pp-inline">
            <button ppButton type="button" appearance="subtle" [disabled]="busy()" (click)="choose()">Choose another file</button>
            <button ppButton type="button" appearance="primary" [busy]="busy()" (click)="save()">Save logo</button>
          </div>
        </div>
      }
      @if (mode() === 'saved') {
        <div class="pp-stack pp-gap-200">
          @if (changed()) { <pp-section-message tone="warning" heading="Someone else changed this. Here is the latest." /> }
          <pp-company-logo [name]="name()" [src]="logo()!.large" size="large" />
          <p>Anyone with the exact picture address can open it, so it can show inside emails.</p>
          @if (error()) { <p role="alert">{{ error() }}</p> }
          @if (failed()) { <pp-section-message tone="danger" heading="The logo could not be saved. Try again." /> }
          <div class="pp-inline">
            <button ppButton type="button" (click)="choose()">Replace logo</button>
            <button ppButton type="button" appearance="subtle" [busy]="busy()" (click)="remove()">Remove logo</button>
          </div>
        </div>
      }
    </pp-card>
  `,
})
export class LogoCard {
  private readonly svc = inject(CompanyLogoService);
  private readonly held = inject(CompanyName);
  private readonly flags = inject(PpFlags);
  protected readonly name = this.held.name;
  protected readonly logo = this.held.shownLogo;
  protected readonly file = signal<File | null>(null);
  protected readonly preview = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly failed = signal(false);
  protected readonly changed = signal(false);
  protected readonly busy = signal(false);
  protected readonly mode = computed<'empty' | 'preview' | 'saved'>(() => (this.file() ? 'preview' : this.logo() ? 'saved' : 'empty'));

  protected pick(files: File[]): void {
    const f = files[0];
    if (!f) return;
    this.error.set(null); this.failed.set(false); this.changed.set(false);
    if (f.size > MB) { this.error.set(`This file is ${(Math.ceil((f.size / MB) * 10) / 10).toFixed(1)} MB. Choose a file up to 1 MB.`); return; }
    if (f.type === 'image/svg+xml' || /\.svg$/i.test(f.name)) { this.error.set('This is an SVG file. Choose a PNG or JPG.'); return; }
    if (f.type !== 'image/png' && f.type !== 'image/jpeg') { this.error.set('This is not a PNG or JPG file. Choose a PNG or JPG.'); return; }
    this.drop();
    this.preview.set(URL.createObjectURL(f));
    this.file.set(f);
  }
  private drop(): void { const p = this.preview(); if (p) URL.revokeObjectURL(p); this.preview.set(null); this.file.set(null); }
  protected choose(): void {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = 'image/png,image/jpeg';
    i.onchange = () => this.pick([...(i.files ?? [])]);
    i.click();
  }
  protected async save(): Promise<void> {
    const f = this.file(); if (!f || this.busy()) return;
    this.busy.set(true); this.error.set(null); this.failed.set(false);
    const out = await this.svc.save(f);
    this.busy.set(false);
    if (out.kind === 'stale') return;
    if (out.kind === 'saved') { this.drop(); this.flags.show({ tone: 'success', title: 'Logo saved' }); return; }
    if (out.kind === 'problem') { this.error.set(out.words); return; }
    if (out.kind === 'changed') { this.drop(); this.held.logo.set(out.logo); this.changed.set(true); return; }
    this.failed.set(true);
  }
  protected async remove(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true); this.failed.set(false); this.changed.set(false);
    const out = await this.svc.remove();
    this.busy.set(false);
    if (out.kind === 'saved') { this.flags.show({ tone: 'success', title: 'Logo removed' }); return; }
    if (out.kind !== 'stale') this.failed.set(true);
  }
}
