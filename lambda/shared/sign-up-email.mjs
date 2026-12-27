/** NH-396 A: the code email (W-396.8) and the "already have an account" email (W-396.15). Words to confirm by Iggie. Pure. */
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function codeEmail({ code }) {
  const subject = 'Your code to create your company account';
  const lead = `Your code is ${code}`;
  const foot = 'It works for 15 minutes. If you did not ask for this, ignore this email.';
  return { subject, html: `<!DOCTYPE html><html><body><h1>${esc(lead)}</h1><p>${esc(foot)}</p></body></html>`, text: `${lead}\n\n${foot}\n` };
}

export function alreadyEmail({ signInUrl }) {
  const subject = 'You already have an account';
  const lead = 'Someone asked to create a company account with this email. You already have an account, so we did not make a new one. Sign in, or reset your password if you have forgotten it.';
  return {
    subject,
    html: `<!DOCTYPE html><html><body><h1>${esc(subject)}</h1><p>${esc(lead)}</p><p><a href="${esc(signInUrl)}">Sign in</a></p></body></html>`,
    text: `${subject}\n\n${lead}\n\nSign in: ${signInUrl}\n`,
  };
}
