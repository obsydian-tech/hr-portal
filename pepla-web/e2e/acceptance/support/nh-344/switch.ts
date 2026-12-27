import { withSetting } from '../rec-15c/world';
import type { Tables } from '../rec-14/lambda-harness';

/**
 * NH-344: the reminder email switch, `PANEL_CONFIG.candidate_draft_emails` of a company's active setting (D-344.1). It can only be put on
 * in a stand-in's data: the settings check refuses the name, and no screen or seed sets it. Used by nh-344 and by the older tests that send
 * a draft (child locks rec-09.12, rec-17.4 and nh-343.1).
 */
export const SWITCH = 'candidate_draft_emails';
/** The same world with the company's switch set to `value` (undefined takes the name out). */
export const withDraftEmails = (t: Tables, company: string, value: unknown): Tables =>
  withSetting(t, company, 'PANEL_CONFIG', (d) => {
    const { [SWITCH]: _was, ...rest } = (d ?? {}) as Record<string, unknown>;
    return value === undefined ? rest : { ...rest, [SWITCH]: value };
  });
/** The same world with the switch on for each of these companies. */
export const draftEmailsOn = (t: Tables, ...companies: string[]): Tables => companies.reduce((w, c) => withDraftEmails(w, c, 'ON'), t);
