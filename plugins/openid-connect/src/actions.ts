import { type Action, type Context, redirect } from '@tsugo/core'
import { buildAuthorizationUrl, buildEndSessionUrl, calculatePKCECodeChallenge, randomNonce, randomPKCECodeVerifier, randomState } from 'openid-client'

import { discover } from '@tsugo/plugins/openid-connect/discover'
import { SignInError } from '@tsugo/plugins/openid-connect/error'
import { finishSignIn, ID_TOKEN, redirectUri } from '@tsugo/plugins/openid-connect/finish'
import { options } from '@tsugo/plugins/openid-connect/options'
import { currentUser } from '@tsugo/plugins/openid-connect/person'
import { chosenFor, cookieOf, nameIn, type Started } from '@tsugo/plugins/openid-connect/provider'
import type { OIDCUser } from '@tsugo/plugins/openid-connect/types'

/** Seconds. The time that a person has for the page of the provider. */
const TEN_MINUTES = 600

const LONGEST_PAGE = 1024

/** GET /auth/sign_in: sends the person to the provider. It accepts ?return_to=/orders and ?provider=staff. */
export async function signIn(ctx: Context): Promise<Response> {
  const { query, cookies, url } = ctx
  const chosen = chosenFor(ctx)
  const config = await discover(chosen)
  const [state, nonce, verifier] = [randomState(), randomNonce(), randomPKCECodeVerifier()]

  const started: Started = {
    state,
    nonce,
    verifier,
    returnTo: pageIn(query.get('return_to'), url) ?? options.afterSignIn,
    issuer: chosen.issuer,
    clientId: chosen.clientId,
    provider: nameIn(query),
  }

  cookies.encrypted.set(cookieOf(state), started, { path: options.path, maxAge: TEN_MINUTES })

  const address = buildAuthorizationUrl(config, {
    ...chosen.params,
    redirect_uri: redirectUri(chosen),
    response_type: 'code',
    scope: chosen.scopes.join(' '),
    state,
    nonce,
    code_challenge: await calculatePKCECodeChallenge(verifier),
    code_challenge_method: 'S256',
  })

  return redirect(address.href)
}

/** GET /auth/callback: the provider sends the person here. */
export async function callback(ctx: Action): Promise<Response> {
  try {
    const { returnTo } = await finishSignIn(ctx)

    return redirect(returnTo)
  } catch (error) {
    if (!(error instanceof SignInError)) throw error

    // The person went back in the browser after a correct sign-in.
    if (error.code === 'expired' && currentUser(ctx)) return redirect(options.afterSignIn)

    ctx.flash.error(error.message)

    return redirect(options.afterError)
  }
}

/** GET /auth/user: the person, for useOIDC(). */
export function user(ctx: Context): { user: OIDCUser | null } {
  ctx.response.headers.set('cache-control', 'private, no-store')

  return { user: currentUser(ctx) }
}

/** POST /auth/sign_out: ends the session of the app, and with "endSession" also the one of the provider. */
export async function signOut(ctx: Context): Promise<Response> {
  const { session, cookies } = ctx
  const isSignedIn = session.get('oidc') !== undefined
  const token = cookies.encrypted.get<string>(ID_TOKEN)

  session.clear()

  if (!options.endSession || !isSignedIn) return redirect(options.afterSignOut, 303)

  cookies.delete(ID_TOKEN, { path: options.path })

  try {
    const chosen = chosenFor(ctx)
    const config = await discover(chosen)

    if (!config.serverMetadata().end_session_endpoint) return redirect(options.afterSignOut, 303)

    return redirect(buildEndSessionUrl(config, { post_logout_redirect_uri: chosen.url + options.afterSignOut, ...(token && { id_token_hint: token }) }).href, 303)
  } catch (error) {
    // The person asked to leave the app, and that always works.
    console.warn('OpenID Connect: the session of the app ended, but not the one of the provider.', error)

    return redirect(options.afterSignOut, 303)
  }
}

/** Only a page of the app, so that a link cannot send the person to another site after the sign-in. */
function pageIn(text: string | null, url: string): string | undefined {
  if (!text?.startsWith('/') || text.length > LONGEST_PAGE || !URL.canParse(text, url)) return undefined

  const { origin, pathname, search, hash } = new URL(text, url)

  // With two slashes at the start, a browser would go to another site.
  return origin === new URL(url).origin && !pathname.startsWith('//') ? pathname + search + hash : undefined
}
