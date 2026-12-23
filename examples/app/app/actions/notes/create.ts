import type { Action } from '@tsugo/core'
import { z } from 'zod'

import { createNote } from '@/models/note'

export const schema = z.object({
  text: z.string().trim().min(1, 'Write something first').max(500, 'Use 500 characters or fewer'),
})

export default function addNote({ input, user, db }: Action<typeof schema, '/notes'>) {
  return createNote(db, user.id, input.text)
}
