import { nh403Built } from './pinned';

/**
 * Child lock of NH-403 (27 Dec 2026) for nh-396-cap AC-B9, which compares the invitation emails of today's code with develop's. NH-403 changes
 * three things in an invitation, and nothing else: the sender is `"<company>" <address>`, the subject ends at "set your password", and the
 * line "<company> uses Naleko People for new employees." is gone (nh-403.spec.ts AC-1 and AC-3 judge them). This puts exactly those three into
 * develop's email, so every other word, address and email is still compared. Before NH-403 is built, or once develop has it, nothing changes.
 */
interface Invitation { To?: unknown; From?: unknown; Subject?: unknown; Text?: unknown }
const OLD_SUBJECT = /^(.+): set your password for Naleko People$/;
export function asNh403Invitation<M extends Invitation>(mail: M): M {
  const company = OLD_SUBJECT.exec(String(mail.Subject ?? ''))?.[1];
  if (!nh403Built() || company === undefined) return mail;
  return {
    ...mail,
    From: `"${company}" <${String(mail.From)}>`,
    Subject: `${company}: set your password`,
    Text: String(mail.Text).replace(` ${company} uses Naleko People for new employees.`, ''),
  };
}
