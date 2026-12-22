import { and, desc, eq } from 'drizzle-orm'

import { notes } from '@/models/schema'

type Db = Tsugo.Deps['db']

export function listNotes(db: Db, userId: string) {
  return db.select({ id: notes.id, text: notes.text }).from(notes).where(eq(notes.userId, userId)).orderBy(desc(notes.createdAt)).limit(100)
}

export async function createNote(db: Db, userId: string, text: string) {
  const [note] = await db.insert(notes).values({ userId, text }).returning({ id: notes.id })

  return note!
}

/** A user can delete only their own notes. */
export async function deleteNote(db: Db, userId: string, id: string): Promise<boolean> {
  const deleted = await db.delete(notes).where(and(eq(notes.id, id), eq(notes.userId, userId))).returning({ id: notes.id })

  return deleted.length > 0
}
