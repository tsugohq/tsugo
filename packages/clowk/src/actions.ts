import { type Context, redirect } from 'tsugo'

import type { Clowk } from '@tsugo/clowk/client'

type Ctx = Pick<Context, 'request' | 'session' | 'url'> & { clowk: Clowk }

const CALLBACK = '/clowk/oauth/callback'

/** GET /clowk/sign-in */
export function signIn(ctx: Ctx): Promise<Response> {
  return goToClowk(ctx, 'sign-in')
}

/** GET /clowk/sign-up */
export function signUp(ctx: Ctx): Promise<Response> {
  return goToClowk(ctx, 'sign-up')
}

/** GET /clowk/oauth/callback. Allow this address in the Clowk instance. */
export async function callback({ request, session, clowk, url }: Ctx): Promise<Response> {
  const query = new URL(request.url).searchParams
  const flow = session.get('clowkFlow')
  const token = query.get('token')

  session.delete('clowkFlow')

  // Without this, another person could sign the user in to an account that is not theirs.
  const isOurs = flow !== undefined && query.get('state') === flow.state
  const first = isOurs && token ? await clowk.verify(token) : null

  if (!first) {
    session.keepErrors({ signIn: ['The sign-in did not work. Try again.'] })

    return redirect(clowk.afterSignOut, 303)
  }

  // If the exchange does not work, the user stays signed in for the life of the first token.
  const full = await clowk.exchange(token!).catch(error => {
    console.warn(error)

    return null
  })

  session.clear()
  session.set('clowk', full ?? first)

  return redirect(safePath(flow!.returnTo, url) ?? clowk.afterSignIn, 303)
}

/** POST, for a form with a button. It also ends the session in Clowk. */
export async function signOut({ session, clowk }: Pick<Ctx, 'session' | 'clowk'>): Promise<Response> {
  const refresh = session.get('clowk')?.refresh

  session.clear()

  // The user leaves this app also when Clowk does not answer.
  if (refresh) await clowk.revoke(refresh).catch(error => console.warn(error))

  return redirect(clowk.afterSignOut, 303)
}

async function goToClowk({ request, session, clowk, url }: Ctx, page: string): Promise<Response> {
  const state = crypto.randomUUID()
  const returnTo = safePath(new URL(request.url).searchParams.get('return_to'), url) ?? clowk.afterSignIn
  const instance = await clowk.instance()

  session.set('clowkFlow', { state, returnTo })

  return redirect(`${instance}/${page}?${new URLSearchParams({ redirect_uri: `${url}${CALLBACK}?state=${state}` })}`, 303)
}

/** Only an address of this app, so that a link cannot send the user to another site after the sign-in. */
function safePath(value: string | null, url: string): string | undefined {
  if (!value || !URL.canParse(value, url)) return undefined

  const { origin, pathname, search } = new URL(value, url)

  return origin === new URL(url).origin && !pathname.startsWith('//') ? pathname + search : undefined
}
