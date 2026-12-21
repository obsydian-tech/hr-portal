import { DestroyRef, Injectable, effect, inject, signal } from '@angular/core';
import { CompanyName, type CompanyColour } from './company-name';

const MARK = 'data-company-frame';
const ID = 'company-colour-style';

/**
 * The three rules, on the root element only (never a descendant, so the colour part's own dark preview pane keeps the standard
 * colour). Every value was checked as six hex characters by CompanyName.shown before it gets here.
 */
function rules(c: CompanyColour): string {
  const everywhere = c.use === 'everywhere';
  const body = (t: Record<string, string>, dark: boolean): string => {
    const out = [`--_company-header:#${t['header']}`, `--_company-header-text:#${t['header_text']}`];
    if (everywhere) {
      // Text and links follow the tokens' own pattern for each theme (D-392.15).
      const text = dark ? t['hovered'] : t['bold'];
      const pressed = dark ? t['pressed'] : t['hovered'];
      out.push(
        `--color-background-brand-bold:#${t['bold']}`, `--color-background-brand-bold-hovered:#${t['hovered']}`, `--color-background-brand-bold-pressed:#${t['pressed']}`,
        `--color-text-brand:#${text}`, `--color-link:#${text}`, `--color-link-pressed:#${pressed}`, `--color-link-visited:#${pressed}`,
      );
    }
    return out.join(';');
  };
  return [
    `html[${MARK}]{${body(c.light, false)}}`,
    `html[${MARK}][data-theme="dark"]{${body(c.dark, true)}}`,
    `@media (prefers-color-scheme: dark){html[${MARK}]:not([data-theme="light"]){${body(c.dark, true)}}}`,
  ].join('\n');
}

/**
 * NH-392 (MT-06): one style element in the page head, only while a signed-in company frame is on screen and the company has a
 * safe colour. The public site, the shared sign-in and every page outside the frames never carry it.
 */
@Injectable({ providedIn: 'root' })
export class CompanyColourStyle {
  private readonly held = inject(CompanyName);
  private readonly frames = signal(0);

  constructor() {
    effect(() => {
      const inFrame = this.frames() > 0;
      const colour = inFrame ? this.held.shown() : null;
      const root = document.documentElement;
      if (inFrame) root.setAttribute(MARK, ''); else root.removeAttribute(MARK);
      let el = document.getElementById(ID);
      if (!colour) { el?.remove(); return; }
      if (!el) { el = document.createElement('style'); el.id = ID; document.head.appendChild(el); }
      el.textContent = rules(colour);
    });
  }

  attach(): () => void {
    this.frames.update((n) => n + 1);
    return () => this.frames.update((n) => n - 1);
  }
}

/** For a signed-in frame: marks the page while the frame is shown, and gives back the colour its top bar may draw. */
export function useCompanyFrame() {
  const release = inject(CompanyColourStyle).attach();
  inject(DestroyRef).onDestroy(release);
  return inject(CompanyName).shown;
}
