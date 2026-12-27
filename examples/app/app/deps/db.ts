import { drizzle } from 'drizzle-orm/bun-sql'
import { migrate } from 'drizzle-orm/bun-sql/migrator'
import { dep } from '@tsugo/core'

export default dep({
  async start({ settings }) {
    const db = drizzle({ connection: settings.databaseUrl, casing: 'snake_case' })

    // Two servers can start at the same time. The second one waits for the migrations of the first.
    await db.$client.begin(async lock => {
      await lock`select pg_advisory_xact_lock(1)`
      await migrate(db, { migrationsFolder: 'db/migrations' })
    })

    return db
  },

  stop: db => db.$client.close(),
})
