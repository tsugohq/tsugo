import { type Context, redirect } from 'tsugo'

import { type Clowk, ClowkUnavailable, type ClowkUser } from '@tsugo/clowk/client'

/** The dep of the app must have the name "clowk": app/deps/clowk.ts. */
export type ClowkContext = Pick<Context, 'request' | 'session'> & { clowk: Clowk }

/** Asks Clowk again one minute before the access token ends. */
const MARGIN = 60_000

/** For a "before" list: gives `user`, or stops the request. */
export async function signedIn(ctx: ClowkContext): Promise<{ user: ClowkUser } | Response> {
  const { request } = ctx

  try {
    const user = await readUser(ctx)

    if (user) return { user }
  } catch (error) {
    if (!(error instanceof ClowkUnavailable)) throw error

    console.error(error)

    return Response.json({ ok: false, errors: {} }, { status: 503, headers: { 'retry-after': '10' } })
  }

  const isPage = request.headers.get('accept')?.includes('text/html')

  if (!isPage) return Response.json({ ok: false, errors: {} }, { status: 401 })

  const { pathname, search } = new URL(request.url)
  const query = request.method === 'GET' ? `?${new URLSearchParams({ return_to: pathname + search })}` : ''

  return redirect(`/clowk/sign-in${query}`, 303)
}

/** For a page that everybody can open, and that shows more to a user. */
export async function findUser(ctx: ClowkContext): Promise<ClowkUser | undefined> {
  try {
    return await readUser(ctx)
  } catch (error) {
    if (!(error instanceof ClowkUnavailable)) throw error

    return undefined
  }
}

async function readUser({ request, session, clowk }: ClowkContext): Promise<ClowkUser | undefined> {
  // A mobile app or another program sends the token itself.
  const token = /^Bearer (\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1]

  if (token) return (await clowk.verify(token))?.user

  const kept = session.get('clowk')

  if (!kept) return undefined

  if (kept.expires - MARGIN > Date.now()) return kept.user

  const next = kept.refresh ? await clowk.refresh(kept.refresh) : null

  if (!next) {
    session.delete('clowk')

    return undefined
  }

  session.set('clowk', next)

  return next.user
}
