import { SignInProblem } from './auth.messages';

/** The part of a Cognito or network error that decides what a person is told. */
export interface CognitoErrorLike { code?: string; name?: string; message?: string }

/**
 * Turns a Cognito error into one of the sign-in problems. A wrong password and an unknown email
 * are the same problem on purpose: the page never says which one it was.
 */
export function problemFor(error: CognitoErrorLike | null | undefined): SignInProblem {
  const code = error?.code ?? error?.name ?? '';
  const message = error?.message ?? '';
  if (code === 'NetworkError' || message === 'Network error') return 'offline';
  if (code === 'TooManyRequestsException' || code === 'LimitExceededException') return 'tooMany';
  if (code === 'NotAuthorizedException' && /attempts exceeded/i.test(message)) return 'tooMany';
  if (code === 'NotAuthorizedException' || code === 'UserNotFoundException') return 'wrong';
  if (code === 'PasswordResetRequiredException' || code === 'UserNotConfirmedException') return 'setPassword';
  return 'unknown';
}

/** A well-formed email address of any domain. No company-domain rule: Gmail and Outlook are fine. */
export function isEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(value.trim());
}

/**
 * Where to go after sign-in. Only a path inside this app counts, so a crafted link cannot send
 * a person to another site after they sign in.
 */
export function safeReturnUrl(value: string | null | undefined, fallback: string): string {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return fallback;
  if (/^\/sign-in(?:[?#]|$)/.test(value)) return fallback;
  return value;
}

/**
 * Where a signed-in person goes after sign-in (router only, never window.location): HR follows a returnUrl
 * only to an HR page; an employee always lands on /start.
 */
export function landingFor(isHr: boolean, returnUrl: string | null | undefined): string {
  if (feedbackReturn(returnUrl) || helpDeskReturn(returnUrl)) return returnUrl!;
  if (!isHr) return '/start';
  const url = safeReturnUrl(returnUrl, '/hr');
  return /^\/hr(?:[/?#]|$)/.test(url) && !/[\\\t]|%2f|%5c|\/\.\.?(\/|$)/i.test(url) ? url : '/hr';
}

/** REC-UI-03 step 4: the panel member's own feedback page is the one address every login comes back to after sign-in. */
export function feedbackReturn(returnUrl: string | null | undefined): boolean {
  return typeof returnUrl === 'string' && /^\/hire\/feedback\/[A-Za-z0-9_-]{1,100}$/.test(returnUrl);
}

/** NH-459 (D-459.10): the help desk's own addresses, exactly; every role comes back to them and the page's guard decides. */
export function helpDeskReturn(returnUrl: string | null | undefined): boolean {
  return typeof returnUrl === 'string' && HELP_DESK.test(returnUrl) && !returnUrl.endsWith('\n');
}
const ID = '[A-Za-z0-9_-]{1,100}';
const HELP_DESK = new RegExp(`^(?:/ask-hr(?:/(?:new|private|questions(?:/${ID})?|answers/${ID}))?|/help-desk/(?:questions(?:/${ID})?|numbers|answers(?:/(?:new/(?:article|question|link|document)|${ID}))?|settings/(?:topics(?:/${ID})?|times|private|open)))$`);
