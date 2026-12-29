/** NH-494: every word below (subject, labels) waits for Q-494.1 (W-494.1, W-494.2); the mailbox is the test one until then. Pure: no AWS, no Postmark. */
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export function renameNoticeEmail({ oldName, newName, tenantId, at }) {
  const subject = 'PLACEHOLDER rename subject';
  const rows = [['Old', oldName], ['New', newName], ['Id', tenantId], ['At', at]];
  const cells = rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('');
  return {
    subject,
    html: `<!DOCTYPE html><html><body><h1>${esc(subject)}</h1><table>${cells}</table></body></html>`,
    text: `${subject}\n\n${rows.map(([k, v]) => `${k}: ${v}`).join('\n')}\n`,
  };
}
