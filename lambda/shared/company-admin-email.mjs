/**
 * NH-390 (MT-04): the first Administrator's email. Words W-390.1 to W-390.4 (journey 1, to confirm by Iggie).
 * No "Naleko" and no "Powered by" anywhere in it. Imports no AWS package.
 */
import { saDate } from './invite-email.mjs';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function companyAdminEmail({ company, firstName, link, expiresAt }) {
  const subject = `${company}: set your password`;
  const heading = `Get ready to set up ${company}`;
  const lead = `Hi ${firstName}. You are the Administrator of ${company}. Set your password to get started.`;
  const footer = `The link works once and expires on ${saDate(expiresAt)}.`;
  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" /><title>${esc(company)}</title></head>
<body style="margin:0;padding:0;background:#f7f3ec;font-family:Arial,sans-serif;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:24px 12px;"><tr><td align="center">
<table role="presentation" cellspacing="0" cellpadding="0" style="max-width:560px;width:100%;background:#ffffff;border-radius:12px;"><tr><td style="padding:24px;">
<h1 style="margin:0 0 12px;font-size:24px;color:#1a1a2e;">${esc(heading)}</h1>
<p style="margin:0 0 20px;font-size:15px;line-height:1.5;color:#333;">${esc(lead)}</p>
<p style="margin:0 0 24px;"><a href="${esc(link)}" style="display:inline-block;background:#6d4aff;color:#fff;font-size:16px;font-weight:700;text-decoration:none;padding:14px 28px;line-height:20px;border-radius:8px;">Set your password</a></p>
<p style="margin:0;font-size:13px;line-height:1.5;color:#666;">${esc(footer)}</p>
</td></tr></table></td></tr></table></body></html>`;
  const text = `${heading}\n\n${lead}\n\nSet your password:\n${link}\n\n${footer}\n`;
  return { subject, html, text };
}
