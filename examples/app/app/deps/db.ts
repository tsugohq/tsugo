import { drizzle } from 'drizzle-orm/bun-sql'
import { migrate } from 'drizzle-orm/bun-sql/migrator'
import { dep } from '@tsugo/core'

export default dep({
  async start({ settings }) {
    const db = drizzle({ connection: settings.databaseUrl, casing: 'snake_case' })

    await migrate(db, { migrationsFolder: 'db/migrations' })

    return db
  },

  stop: db => db.$client.close(),
})
