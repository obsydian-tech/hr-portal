/**
 * NH-403: the sender line of a company email, `"<company name>" <address>`. Imports no AWS package.
 *
 * Control and invisible characters, `"`, `\\`, `<` and `>` are taken out of the name, so a name can never add an address. Commas and
 * accents stay. A name with nothing left counts as no name: the caller sends nothing, logs NO_COMPANY_NAME with ids only and, on the
 * event and queue paths, throws CompanyNameMissing so the run is tried again.
 */
const REMOVED = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}"\\<>]/gu;

export const senderName = (name) => String(name ?? '').replace(/\s+/g, ' ').replace(REMOVED, '').replace(/ {2,}/g, ' ').trim();

/** '' when the name has nothing left to show. */
export function senderLine(name, address) {
  const shown = senderName(name);
  return shown ? `"${shown}" <${address}>` : '';
}

/** Its message never holds NO_COMPANY_NAME, so a run that catches and logs it adds no second NO_COMPANY_NAME line. */
export class CompanyNameMissing extends Error {
  constructor() {
    super('Company name missing');
    this.name = 'CompanyNameMissing';
  }
}
