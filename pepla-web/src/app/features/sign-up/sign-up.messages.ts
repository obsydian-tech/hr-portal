/** NH-396 section 7: what the sign-up screens say. One place, so the words match the card and its tests. */
export const SIGN_UP_ERRORS = {
  companyName: 'Enter the company name.',
  name: 'Enter a full name.',
  email: 'Enter an email address, such as name@example.com.',
  terms: 'Agree to continue.',
} as const;

export const SIGN_UP_MESSAGES = {
  reserved: "This company name can't be used to sign up. If it is your registered name, please contact Naleko.",
  wrong: (left: number) => `That code is not right. ${left} ${left === 1 ? 'try' : 'tries'} left.`,
  locked: 'Too many tries. Please wait, then send a new code.',
  expired: 'This code has expired.',
  closed: 'Sign-up is full for today. Please try again tomorrow.',
  tooMany: 'Too many attempts. Please wait an hour, then try again.',
  check: "We couldn't confirm you're a person. Please try the check again.",
  failed: 'Something went wrong. Please try again.',
  inUse: 'You already have an account. Sign in, or reset your password.',
} as const;
