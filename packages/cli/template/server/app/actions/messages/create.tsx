import { type Action, redirect } from '@tsugo/core'
import Turbo from '@tsugo/plugins/turbo'
import { z } from 'zod'

import { createMessage } from '@/models/message'

export const schema = z.object({
  text: z.string().trim().min(1, 'Write a message').max(200),
})

export default async function create({ input }: Action<typeof schema>) {
  await createMessage(input.text)

  // All the open pages load their data again, and only the different parts change.
  Turbo.broadcast('messages', <turbo-stream action="refresh" />)

  return redirect('/messages', 303)
}
