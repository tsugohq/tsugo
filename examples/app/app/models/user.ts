import { eq } from 'drizzle-orm'

import { users } from '@/models/schema'

type Db = Tsugo.Deps['db']

export type User = { id: string; email: string }

const publicFields = { id: users.id, email: users.email }

export async function findUser(db: Db, id: string): Promise<User | undefined> {
  const [user] = await db.select(publicFields).from(users).where(eq(users.id, id))

  return user
}

/** Gives nothing if another user has this email. */
export async function createUser(db: Db, email: string, password: string): Promise<User | undefined> {
  const [user] = await db
    .insert(users)
    .values({ email, password: await Bun.password.hash(password) })
    .onConflictDoNothing()
    .returning(publicFields)

  return user
}

export async function checkPassword(db: Db, email: string, password: string): Promise<User | undefined> {
  const [user] = await db.select().from(users).where(eq(users.email, email))

  if (!user) {
    // The same work as for a real user, so that the time does not show which emails exist.
    await Bun.password.hash(password)

    return undefined
  }

  return (await Bun.password.verify(password, user.password)) ? { id: user.id, email: user.email } : undefined
}
