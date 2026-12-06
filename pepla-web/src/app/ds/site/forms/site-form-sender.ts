import { InjectionToken } from '@angular/core';
import type { SiteFormKind } from './forms.content';

/** What a form hands over on Send: what was typed, and which form it is. */
export type SiteFormValues = Record<string, string | readonly string[] | boolean>;

/**
 * How a form page sends what a person typed. Nothing real sends yet (where the details go is not decided), so the pages in this card
 * only ever get the stand-in below, which sends nothing anywhere. The real sender is a later card's.
 */
export interface SiteFormSender {
  send(kind: SiteFormKind, values: SiteFormValues): Promise<'sent' | 'failed'>;
}

export const SITE_FORM_SENDER = new InjectionToken<SiteFormSender>('SITE_FORM_SENDER');

/** The test hook the stand-in reads at each send: the tests set it before the page runs and read `calls` afterwards. */
interface StandInHook { answer?: 'sent' | 'failed'; delayMs?: number; calls: Array<{ kind: string; values: unknown }> }

/** Answers 'sent' and makes no request. With the hook `window.__ppSiteFormStandIn` set, it records each send, waits `delayMs` and answers `answer`. */
export class StandInSiteFormSender implements SiteFormSender {
  async send(kind: SiteFormKind, values: SiteFormValues): Promise<'sent' | 'failed'> {
    const hook = (globalThis as { __ppSiteFormStandIn?: StandInHook }).__ppSiteFormStandIn;
    if (!hook) return 'sent';
    hook.calls.push({ kind, values });
    if (hook.delayMs) await new Promise<void>((done) => setTimeout(done, hook.delayMs));
    return hook.answer ?? 'sent';
  }
}
