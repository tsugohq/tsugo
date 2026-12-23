import type { Load, Page } from '@tsugo/core'

import NewNote from '@/lib/new_note.client'
import { listNotes } from '@/models/note'

export async function load({ user, db, http }: Load<'/notes'>) {
  // This action is in Go, but the page does not know it.
  const [notes, stats] = await Promise.all([listNotes(db, user.id), http.get('/notes/stats')])

  return { email: user.email, notes, words: stats.ok ? stats.data.words : null }
}

export default function NotesPage({ email, notes, words }: Page<typeof load>) {
  return (
    <>
      <title>My notes</title>

      <h1>My notes</h1>
      <p className="hint">{words === null ? email : `${email} · ${words} words`}</p>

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
