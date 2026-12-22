import { type Action, invalid, redirect } from '@tsugo/core'
import { z } from 'zod'

import { createUser } from '@/models/user'

export const schema = z.object({
  email: z.email('This is not an email').toLowerCase(),
  password: z.string().min(10, 'Use 10 characters or more').max(200),
})

export default async function signUp({ input, session, db }: Action<typeof schema>) {
  const user = await createUser(db, input.email, input.password)

  if (!user) return invalid({ email: ['This email has an account'] })

  session.set('userId', user.id)

  return redirect('/notes', 303)
}
