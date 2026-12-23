import { type Action, notFound, redirect } from '@tsugo/core'
import { z } from 'zod'

import { deleteNote } from '@/models/note'

export default async function removeNote({ params, user, db }: Action<undefined, '/notes'>) {
  const { success, data: id } = z.uuid().safeParse(params.id)

  if (!success || !(await deleteNote(db, user.id, id))) return notFound()

  return redirect('/notes', 303)
}
