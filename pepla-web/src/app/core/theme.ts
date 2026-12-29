import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import { Injectable, PLATFORM_ID, inject, signal } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { siteStyles } from '../ds/site/site-styles';

export type ThemeChoice = 'light' | 'dark' | 'device';

/** The account menu's words for the choice, kept here so a change is one edit. */
export const APPEARANCE_HEADING = 'Appearance';
export const THEME_CHOICES: readonly { value: ThemeChoice; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'device', label: 'Same as device' },
];

/** The same name is read by the early script in index.html. */
const KEY = 'naleko-theme';

/**
 * Light, Dark or Same as device, kept on this device only (NH-502). This service alone sets `data-theme` on the root
 * element: a public site page (its route carries `siteStyles`) is always light (NH-501), any other page gets the saved
 * choice, and "Same as device" leaves no mark so the stylesheet follows the device.
 */
@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly root = inject(DOCUMENT).documentElement;
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly picked = signal<ThemeChoice>(this.read());
  readonly choice = this.picked.asReadonly();
  /** Unknown until the first page has loaded; nothing is marked before then, so a public page cannot turn dark. */
  private site: boolean | null = null;

  constructor() {
    const router = inject(Router);
    router.events.subscribe((e) => {
      if (!(e instanceof NavigationEnd)) return;
      let r = router.routerState.snapshot.root;
      while (r.firstChild) r = r.firstChild;
      this.site = !!r.routeConfig?.canActivate?.includes(siteStyles);
      this.apply();
    });
    if (!this.browser) return;
    // A pick, or a full clear, in another open tab.
    addEventListener('storage', (e) => {
      if (e.key !== KEY && e.key !== null) return;
      this.picked.set(this.read());
      this.apply();
    });
  }

  choose(choice: ThemeChoice): void {
    this.picked.set(choice);
    try {
      if (choice === 'device') localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, choice);
    } catch {
      // Storage is blocked: the pick lasts until the page is reloaded.
    }
    this.apply();
  }

  private apply(): void {
    if (this.site === null) return;
    const theme = this.site ? 'light' : this.picked();
    if (theme === 'device') this.root.removeAttribute('data-theme');
    else this.root.setAttribute('data-theme', theme);
  }

  private read(): ThemeChoice {
    if (!this.browser) return 'device';
    try {
      const saved = localStorage.getItem(KEY);
      return saved === 'light' || saved === 'dark' ? saved : 'device';
    } catch {
      return 'device';
    }
  }
}
