import { type Context, redirect } from '@tsugo/core'
import { pageOf } from '@tsugo/core/runtime/visit'

import { options } from '@tsugo/plugins/openid-connect/options'
import { configured, givenTo, isSameIssuer } from '@tsugo/plugins/openid-connect/provider'
import type { OIDCUser } from '@tsugo/plugins/openid-connect/types'

/**
 * The person who signed in, or null. It reads only the session, so it costs nothing.
 *
 * A person of one provider is nobody for another one. So the same cookie does not open the site of another customer.
 */
export function currentUser({ session, request }: Pick<Context, 'session' | 'request'>): OIDCUser | null {
  const stored = session.get('oidc')

  if (!stored) return null

  const given = givenTo(request)

  if (stored.isChosen && !given) throw new Error(`The person signed in with a provider of setOIDCProvider(), and no hook gave one for ${new URL(request.url).pathname}. So the app cannot know if the person belongs here. Put the hook in app/hooks/index.ts, and it runs for all the addresses.`)

  const { issuer, clientId } = given ?? configured()

  return issuer && isSameIssuer(issuer, stored.issuer) && clientId === stored.clientId ? stored.user : null
}

/**
 * A "before" hook: it gives `user`, or sends the person to the sign-in and then back to the same page. A program gets the status 401.
 *
 * @example
 * // app/hooks/account.ts
 * export const before = [{ action: signedIn }]
 */
export function signedIn(ctx: Context): { user: OIDCUser } | Response {
  const user = currentUser(ctx)

  if (user) return { user }

  const { request, fullUrl } = ctx

  if (!request.headers.get('accept')?.includes('text/html')) return Response.json({ ok: false, errors: {} }, { status: 401 })

  const isRead = request.method === 'GET' || request.method === 'HEAD'
  const { pathname, search } = new URL(fullUrl)

  // A form cannot be sent again after the sign-in, so the person goes back to its page.
  const page = isRead ? pathname + search : pageOf(request)

  return redirect(`${options.path}/sign_in${page ? `?${new URLSearchParams({ return_to: page })}` : ''}`, 303)
}
