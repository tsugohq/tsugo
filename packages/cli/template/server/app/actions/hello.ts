import { type Action, redirect } from '@tsugo/core'
import { z } from 'zod'

export const schema = z.object({
  name: z.string().trim().min(1, 'Write your name').max(80),
})

export default function hello({ input, session }: Action<typeof schema>) {
  session.set('name', input.name)

  return redirect('/', 303)
}
