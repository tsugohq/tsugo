import { type Action, invalid, redirect } from '@tsugo/core'
import { z } from 'zod'

import { checkPassword } from '@/models/user'

export const schema = z.object({
  email: z.string().toLowerCase(),
  password: z.string().max(200),
})

export default async function signIn({ input, session, db }: Action<typeof schema>) {
  const user = await checkPassword(db, input.email, input.password)

  if (!user) return invalid({ password: ['The email or the password is not correct'] })

  session.set('userId', user.id)

  return redirect('/notes', 303)
}
