/**
 * NH-558: a sign-in token says when the password was typed (`auth_time`, whole seconds, handed over as text by the gateway). Sending a bank
 * change and approving one need it within 5 minutes. Older tests are about other things, so a signed-in caller that says nothing about it
 * typed the password 30 seconds before the handler's clock. A test about the password sets `auth_time` itself; `auth_time: undefined`
 * means a token without it.
 */
export function freshSignIn<T>(event: T, now: string): T {
  const claims = (event as any)?.requestContext?.authorizer?.jwt?.claims as Record<string, unknown> | undefined;
  if (!claims || 'auth_time' in claims) return event;
  const copy = structuredClone(event) as any;
  copy.requestContext.authorizer.jwt.claims.auth_time = String(Math.floor(Date.parse(now) / 1000) - 30);
  return copy as T;
}
