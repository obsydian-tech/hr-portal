/**
 * NH-394 (MT-08) step A: the reply address confirmation email. Words W-394.7 (journey 10 step 2, to confirm by Iggie; sent only
 * to test addresses until he says yes). Pure: imports nothing from AWS, has no clock of its own.
 */
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function replyAddressEmail({ name, company, link }) {
  const subject = 'Confirm your reply address';
  const heading = 'Confirm your reply address';
  const lead = `${name} asked for replies to ${company} emails to come to this address. If that is right, confirm it. If not, ignore this email and nothing changes.`;
  const button = 'Confirm this address';
  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" /><title>${esc(company)}</title></head>
<body style="margin:0;padding:0;background:#f7f3ec;font-family:Arial,sans-serif;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:24px 12px;"><tr><td align="center">
<table role="presentation" cellspacing="0" cellpadding="0" style="max-width:560px;width:100%;background:#ffffff;border-radius:12px;"><tr><td style="padding:24px;">
<h1 style="margin:0 0 12px;font-size:24px;color:#1a1a2e;">${esc(heading)}</h1>
<p style="margin:0 0 20px;font-size:15px;line-height:1.5;color:#333;">${esc(lead)}</p>
<p style="margin:0;"><a href="${esc(link)}" style="display:inline-block;background:#6d4aff;color:#fff;font-size:16px;font-weight:700;text-decoration:none;padding:14px 28px;line-height:20px;border-radius:8px;">${esc(button)}</a></p>
</td></tr></table></td></tr></table></body></html>`;
  const text = `${heading}\n\n${lead}\n\n${button}:\n${link}\n`;
  return { subject, html, text };
}
