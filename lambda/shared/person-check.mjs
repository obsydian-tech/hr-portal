/** NH-396 A: the person check, asked on the server. Only this file changes if Iggie picks another provider (Q-396.5). */
export function personCheckMode() {
  const mode = process.env.PERSON_CHECK_MODE;
  if (mode !== 'TEST' && mode !== 'TURNSTILE') throw new Error('Setting PERSON_CHECK_MODE must be TEST or TURNSTILE');
  if (mode === 'TEST' && process.env.ENVIRONMENT === 'prod') throw new Error('PERSON_CHECK_MODE TEST is not allowed in prod');
  return mode;
}

/** True only when the check's answer is right. Any doubt (no answer, provider down, odd reply) is false. */
export async function personPasses(mode, checkAnswer, secret) {
  if (typeof checkAnswer !== 'string' || !checkAnswer) return false;
  if (mode === 'TEST') return checkAnswer === 'test-pass';
  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret, response: checkAnswer }),
      signal: AbortSignal.timeout(5000),
    });
    return (await res.json())?.success === true;
  } catch {
    return false;
  }
}
