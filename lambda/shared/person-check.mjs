/** NH-396 A: the person check, asked on the server. Only this file changes if Iggie picks another provider (Q-396.5). */
import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';

export const MAX_CHECK_LENGTH = 2048;
const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export function personCheckMode() {
  const mode = process.env.PERSON_CHECK_MODE;
  if (mode !== 'TEST' && mode !== 'TURNSTILE') throw new Error('Setting PERSON_CHECK_MODE must be TEST or TURNSTILE');
  if (mode === 'TEST' && process.env.ENVIRONMENT === 'prod') throw new Error('PERSON_CHECK_MODE TEST is not allowed in prod');
  return mode;
}

/** Thrown when the provider's secret cannot be read: our fault, answered 500 (NH-441 D-441.3). */
export class SecretUnreadable extends Error {
  constructor(errorName) { super('Person check secret unreadable'); this.name = 'SecretUnreadable'; this.errorName = errorName; }
}

let sm;
let secret; // kept only after a good read, for the life of the warm function
async function providerSecret() {
  if (secret) return secret;
  sm ??= new SecretsManagerClient({});
  let value;
  try {
    const out = await sm.send(new GetSecretValueCommand({ SecretId: process.env.TURNSTILE_SECRET_ARN }));
    value = typeof out?.SecretString === 'string' ? out.SecretString.trim() : '';
  } catch (e) {
    throw new SecretUnreadable(e?.name ?? 'Error');
  }
  if (!value) throw new SecretUnreadable('EmptySecret');
  secret = value;
  return secret;
}

/** True only when the check's answer is right. Any doubt (no answer, provider down, odd reply) is false. A secret it cannot read throws. */
export async function personPasses(mode, checkAnswer) {
  if (typeof checkAnswer !== 'string' || !checkAnswer || checkAnswer.length > MAX_CHECK_LENGTH) return false;
  if (mode === 'TEST') return checkAnswer === 'test-pass';
  const key = await providerSecret();
  try {
    const res = await fetch(VERIFY_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret: key, response: checkAnswer }),
      signal: AbortSignal.timeout(3000),
    });
    if (res.status !== 200) return false;
    return (await res.json())?.success === true;
  } catch {
    return false;
  }
}
