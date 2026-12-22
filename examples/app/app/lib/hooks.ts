import { type Context, redirect } from '@tsugo/core'

import { findUser } from '@/models/user'

export async function signedIn({ request, session, db }: Context) {
  const id = session.get('userId')
  const user = id ? await findUser(db, id) : undefined

  if (user) return { user }

  const isPage = request.headers.get('accept')?.includes('text/html')

  return isPage ? redirect('/sign-in', 303) : Response.json({ ok: false, errors: {} }, { status: 401 })
}
