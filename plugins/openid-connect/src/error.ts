/**
 * denied: the person said no, or the provider does not let them in.
 * expired: the sign-in took too long, started in another browser, or was already used.
 * provider: the provider cannot do the sign-in now, or needs something from the person.
 */
export type SignInCode = 'denied' | 'expired' | 'provider'

const TEXTS: Record<SignInCode, string> = {
  denied: 'The sign-in was not accepted.',
  expired: 'The sign-in expired. Try again.',
  provider: 'The sign-in did not finish. Try again.',
}

/** The sign-in did not finish, and the person can try again. A problem of the configuration is a normal Error, for the log. */
export class SignInError extends Error {
  override name = 'SignInError'

  constructor(readonly code: SignInCode, cause?: unknown) {
    super(TEXTS[code], { cause })
  }
}
