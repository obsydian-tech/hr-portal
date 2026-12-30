import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, afterNextRender, inject, output } from '@angular/core';
import { environment } from '../../../environments/environment';
import { ThemeService } from '../../core/theme';

const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
interface Turnstile {
  render(el: HTMLElement, options: Record<string, unknown>): string;
  reset(id: string): void;
  remove(id: string): void;
}
const turnstile = () => (window as unknown as { turnstile?: Turnstile }).turnstile;
let loading: Promise<void> | null = null;

function load(): Promise<void> {
  if (turnstile()) return Promise.resolve();
  loading ??= new Promise<void>((done, fail) => {
    const s = document.createElement('script');
    s.src = SCRIPT;
    s.async = true;
    s.onload = () => done();
    s.onerror = () => { loading = null; s.remove(); fail(new Error('The person check did not load')); };
    document.head.appendChild(s);
  });
  return loading;
}

/** NH-396: the person check (Cloudflare Turnstile). Gives one answer at a time; each answer works once, so `again()` after every use. */
@Component({
  selector: 'app-person-check',
  template: '',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { role: 'group', 'aria-label': 'Person check' },
})
export class PersonCheck implements OnDestroy {
  readonly answer = output<string>();
  private readonly theme = inject(ThemeService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private id: string | null = null;
  private gone = false;

  constructor() {
    afterNextRender(() => void this.draw());
  }

  private async draw(): Promise<void> {
    try { await load(); } catch { return; }
    if (this.gone || this.id !== null) return;
    this.id = turnstile()!.render(this.host, {
      sitekey: environment.turnstileSiteKey,
      // Cloudflare's flexible box is never under 300 wide, so a narrower holder takes the small one.
      size: this.host.clientWidth < 300 ? 'compact' : 'flexible',
      // The box is drawn outside our page, so it must be told a Light or Dark pick; on its own it follows only the device.
      theme: this.theme.choice() === 'device' ? 'auto' : this.theme.choice(),
      callback: (t: string) => this.answer.emit(t),
      'expired-callback': () => this.answer.emit(''),
      'error-callback': () => { this.answer.emit(''); return true; },
    });
  }

  again(): void {
    this.answer.emit('');
    if (this.id !== null) turnstile()?.reset(this.id);
    else void this.draw();
  }

  /** Draw the check if its script never loaded; leave one that is still working alone. */
  ensure(): void {
    if (this.id === null) void this.draw();
  }

  ngOnDestroy(): void {
    this.gone = true;
    if (this.id !== null) turnstile()?.remove(this.id);
  }
}
