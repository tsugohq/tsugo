import type { Load, Page } from 'tsugo'

import NewNote from '@/lib/new_note.client'
import { listNotes } from '@/models/note'

export async function load({ user, db }: Load<'/notes'>) {
  return { email: user.email, notes: await listNotes(db, user.id) }
}

export default function NotesPage({ email, notes }: Page<typeof load>) {
  return (
    <>
      <title>My notes</title>

      <h1>My notes</h1>
      <p className="hint">{email}</p>

      <NewNote />

      {notes.length === 0 && <p className="empty">There are no notes yet.</p>}

      <ul className="notes">
        {notes.map(({ id, text }) => (
          <li key={id}>
            <p>{text}</p>

            <form method="post" action={`/notes/${id}/delete`}>
              <button className="quiet" aria-label={`Delete: ${text}`}>Delete</button>
            </form>
          </li>
        ))}
      </ul>
    </>
  )
}
