/** NH-396 A: the email that tells Naleko a company signed up (D-396.12). Typed names are escaped and no link is built from them. Pure. */
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function noticeEmail({ company, country, adminName, adminEmail, tenantId, at }) {
  const subject = 'A company signed up';
  const rows = [['Company', company], ['Country', country], ['Administrator', adminName], ['Email', adminEmail], ['Company id', tenantId], ['Time', at]];
  const cells = rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('');
  return {
    subject,
    html: `<!DOCTYPE html><html><body><h1>${esc(subject)}</h1><table>${cells}</table></body></html>`,
    text: `${subject}\n\n${rows.map(([k, v]) => `${k}: ${v}`).join('\n')}\n`,
  };
}
