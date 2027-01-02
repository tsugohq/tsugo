import type { Action } from '@tsugo/core'
import { authorizationCodeGrant, AuthorizationResponseError, type Configuration, fetchUserInfo, type IDToken, ResponseBodyError, type TokenEndpointResponse } from 'openid-client'

import { discover } from '@tsugo/plugins/openid-connect/discover'
import { SignInError } from '@tsugo/plugins/openid-connect/error'
import { options } from '@tsugo/plugins/openid-connect/options'
import { type Chosen, chosenFor, cookieOf, isSameIssuer, startedOf } from '@tsugo/plugins/openid-connect/provider'
import type { OIDCUser } from '@tsugo/plugins/openid-connect/types'

/** All that the provider said about the person, for example "groups". */
export type Claims = IDToken & Record<string, unknown>

export type Finished = {
  user: OIDCUser
  claims: Claims

  /** They are only here. The session does not keep them. */
  tokens: TokenEndpointResponse

  /** The page that the person wanted. It is always a page of the app. */
  returnTo: string

  /** The name in /auth/sign_in?provider=staff. */
  provider?: string
}

/** The token for the sign-out at the provider. */
export const ID_TOKEN = 'oidc_id_token'

const TWO_WEEKS = 14 * 24 * 60 * 60

/** Characters. A browser drops a cookie of more than 4096, and the encryption makes a text a third longer. */
const LONGEST_TOKEN = 2900

/** The session has space for 4 KB, and some providers send the photo itself as the address. */
const LONGEST_PICTURE = 1024

/** The answers that come from the person or from the moment. All the others are a mistake in the configuration. */
const OF_PERSON = ['login_required', 'interaction_required', 'consent_required', 'account_selection_required', 'temporarily_unavailable', 'server_error']

/**
 * Ends the sign-in, and keeps the person in the session. Use it in your own callback, to save more.
 * It throws a SignInError if the person must try again.
 *
 * @example
 * // config/routes.ts: get('/auth/callback', 'auth/callback')
 * export async function callback(ctx: Action) {
 *   const { user, returnTo } = await finishSignIn(ctx)
 *   const account = await findOrCreateAccount(ctx.db, user)
 *
 *   ctx.session.set('accountId', account.id)
 *
 *   return redirect(returnTo)
 * }
 */
export async function finishSignIn(ctx: Action): Promise<Finished> {
  const { query, cookies, session } = ctx
  const started = startedOf(ctx)

  if (!started) throw new SignInError('expired')

  // One try for each sign-in.
  cookies.delete(cookieOf(started.state), { path: options.path })

  const chosen = chosenFor(ctx)

  if (!isSameIssuer(chosen.issuer, started.issuer) || chosen.clientId !== started.clientId) {
    throw new Error(`OpenID Connect: the sign-in started at ${started.issuer}, and the callback has the provider ${chosen.issuer}. The hook with setOIDCProvider() must give the same one for both. If it chooses by ?provider=, read the name with oidcProviderName(ctx).`)
  }

  const config = await discover(chosen)
  const address = new URL(redirectUri(chosen))

  address.search = query.toString()

  const tokens = await authorizationCodeGrant(config, address, { expectedState: started.state, expectedNonce: started.nonce, pkceCodeVerifier: started.verifier, idTokenExpected: true }).catch(error => {
    throw explain(error, chosen)
  })

  const claims = await complete(config, tokens.access_token, tokens.claims() as Claims, chosen)
  const user = userOf(claims)

  // Another person could use this browser before.
  session.clear()
  session.set('oidc', { user, issuer: chosen.issuer, clientId: chosen.clientId, ...(started.provider && { provider: started.provider }), ...(chosen.isChosen && { isChosen: true }) })

  if (options.endSession && tokens.id_token && tokens.id_token.length <= LONGEST_TOKEN) cookies.encrypted.set(ID_TOKEN, tokens.id_token, { path: options.path, maxAge: TWO_WEEKS })

  return { user, claims, tokens, returnTo: started.returnTo, provider: started.provider }
}

/** The address that the provider sends the person to. It must be in its list, letter for letter. */
export const redirectUri = ({ url }: Pick<Chosen, 'url'>) => `${url}${options.path}/callback`

function explain(error: unknown, { issuer }: Chosen): Error {
  if (error instanceof AuthorizationResponseError) {
    if (error.error === 'access_denied') return new SignInError('denied', error)

    if (OF_PERSON.includes(error.error)) return new SignInError('provider', error)
  }

  // The person opened the address of the callback a second time, or waited too long.
  if (error instanceof ResponseBodyError && error.error === 'invalid_grant') return new SignInError('expired', error)

  const { error: code, error_description: text } = error as { error?: string; error_description?: string }

  return new Error(`OpenID Connect: ${issuer} refused the sign-in${code ? `: ${code}` : ''}${text ? ` (${text})` : ''}`, { cause: error })
}

/** Some providers put only the ID in the token, and the rest in the address "userinfo". */
async function complete(config: Configuration, accessToken: string, claims: Claims, { scopes }: Chosen): Promise<Claims> {
  const { email, name, picture } = userOf(claims)
  const isComplete = (!scopes.includes('email') || email) && (!scopes.includes('profile') || (name && picture))

  if (isComplete || !config.serverMetadata().userinfo_endpoint) return claims

  try {
    // The token is signed, so its values win.
    return { ...(await fetchUserInfo(config, accessToken, claims.sub)), ...claims }
  } catch (error) {
    // A person without a photo must not lose the sign-in.
    console.warn('OpenID Connect: "userinfo" gave no answer, so the person can be without a name, an email or a photo.', error)

    return claims
  }
}

export function userOf({ sub, email, email_verified, name, given_name, family_name, preferred_username, nickname, picture }: Record<string, unknown> & { sub: string }): OIDCUser {
  const full = [textOf(given_name), textOf(family_name)].filter(Boolean).join(' ')
  const photo = textOf(picture)

  return {
    id: sub,
    email: textOf(email),

    // Amazon Cognito sends a text.
    email_verified: email_verified === true || email_verified === 'true',
    name: textOf(name) ?? (full || (textOf(preferred_username) ?? textOf(nickname))),
    picture: photo && /^https?:\/\//.test(photo) && photo.length <= LONGEST_PICTURE ? photo : null,
  }
}

const textOf = (value: unknown) => (typeof value === 'string' && value.trim() ? value : null)
